// Protects: The Capture screen stays responsive as a sitting grows: while the dispenser deals, the Recent rail pauses and the Last capture panel stays live, and a hand-fed sitting never stalls.
// Governs: D10, D164, D313, D316
import { expect, test } from '@playwright/test'
import { sealEveryTest, settleAnimations, expectSizedPhoto } from './shell'
import { CARD, GAP_LUMA, armMotion, cardLanded, control, fakeBluetooth, injectScene, writes } from './dispenserRig'
import type { CDPSession, Page } from '@playwright/test'
import { setViewport } from './phoneSwitch'
import { DEALING_RAIL_TILES, SAVE_WAIT_MS } from '../src/dealer'

/* A LONG SITTING MUST NOT FREEZE THE MAIN THREAD. A `longtask` observer reports only tasks of
 * 50 ms or more, so "no entry" is the bar. Three cases:
 *  1. DEALING, 300 captures, monthly and on demand (BANCHI_LONG_SITTING=1): the rail
 *     (`footer.capture-undo`) stays live but draws only the newest DEALING_RAIL_TILES tiles, first
 *     tile the latest card, the Last capture panel (`aside.capture-last`) shows each new photo, no
 *     growth in blocked time, and after Stop the rail catches up to all of them. That
 *     one catch-up render may be long and is not barred. This run is what catches growth. The
 *     owner's longest sitting is 555 cards. No per-PR case in this file deals cards, by the owner's word.
 *  2. HAND FEED, 60 captures with the shutter: the old bar, so hand feeding cannot regress.
 *  3. HAND FEED, the layout objects each tile added costs between captures 21 to 30 and 51 to 60, read from
 *     the Chromium trace: no clock, so the same count on every runner.
 * Photos are distinct 1920x1080 JPEGs, so image decode is in the measurement. The dealer is the
 * fake Bluetooth device of `dispenser.spec.ts` (shared in `dispenserRig.ts`). Nothing reaches a
 * store: `POST /capture` is answered here. */

const GAME = {
  key: 'pokemon', display: 'Pokémon', product_line: 'Pokemon', rarities: ['Common', 'Uncommon', 'Rare'],
  finishes: ['normal', 'holo', 'reverse_holo'],
  condition_by_finish: { normal: 'Near Mint', holo: 'Near Mint Holofoil', reverse_holo: 'Near Mint Reverse Holofoil' },
  finish_by_rarity: { Common: ['normal'], Uncommon: ['normal', 'reverse_holo'], Rare: ['normal', 'holo', 'reverse_holo'] },
  located: true, join_key: 'number_over_printed_total', prompt: 'pokemon', crop_bands: ['title', 'number'],
  card_aspect: 0.716, unverified: false, catalogued: true,
}
const BOX = {
  box: 5, bid: 15, name: 'Freeze test', sections: [1], state: 'open', capacity: null, fill: 0, next_index: 1,
  cards: 0, sold: 0, retired: 0, listed: 0, on_hand: 0,
  sections_detail: [{ section: 1, start: 1, end: null, count: 0, name: null, div: '1' }], layout_token: 'tok1',
}
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

sealEveryTest()

/** The long-task observer and a blocked-time probe, installed before the app runs, and the CPU
 *  throttled 4x over CDP so every machine measures the same regime. The probe is a 10 ms timer: how
 *  late it fires is how long the main thread was blocked, summed into `__jank`, which sees the cost
 *  that stays under the 50 ms long-task line. */
/* The CPU rate over the measured span, and over the drive around it. `FREEZE_THROTTLE=6` runs both at 6x,
 * to prove the drive does not depend on runner speed. */
const STRESS = Number(process.env.FREEZE_THROTTLE ?? 0)
const MEASURED_RATE = STRESS > 0 ? STRESS : 4
const DRIVE_RATE = STRESS > 0 ? STRESS : 1
const sessions = new WeakMap<Page, CDPSession>()
const throttle = (page: Page, rate: number) => sessions.get(page)?.send('Emulation.setCPUThrottlingRate', { rate })
async function observeLongTasks(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  sessions.set(page, cdp)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.addInitScript(() => {
    const long: number[] = []
    const w = window as unknown as { __long: number[]; __jank: { ms: number } }
    w.__long = long
    w.__jank = { ms: 0 }
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) long.push(Math.round(entry.duration))
    }).observe({ entryTypes: ['longtask'] })
    let last = performance.now()
    setInterval(() => {
      const now = performance.now()
      w.__jank.ms += Math.max(0, now - last - 10)
      last = now
    }, 10)
  })
}
const longTasks = (page: Page) => page.evaluate(() => (window as unknown as { __long: number[] }).__long.slice())
const clearLong = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __long: number[]; __jank: { ms: number } }
    w.__long.length = 0
    w.__jank.ms = 0
  })
const blockedMs = (page: Page) => page.evaluate(() => Math.round((window as unknown as { __jank: { ms: number } }).__jank.ms))

/** The wire, and one distinct real-size JPEG per photo index, made once in a scratch page so the encode never
 *  lands in the page under test. `seeded` cards are already in the store's open sitting (box 4, so none collides
 *  with a deal into box 5): what a reload brings back, and what makes a sitting long without dealing every card.
 *  `opts.sitting` holds the sitting's answer until it resolves. `opts.highWater` is box 5's `next_index`; a value
 *  of 2 or more gives the reload's synthetic row, the one the rail shows while the sitting is still out.
 *  That row is the box's head card: the screen reads `GET /inventory/5` and offers the card at the
 *  high-water mark less one, so the read answers with that card. */
async function stubWire(
  page: Page,
  count: number,
  seeded = 0,
  opts: { sitting?: Promise<void>; highWater?: number } = {},
): Promise<{ undone: string[] }> {
  const undone: string[] = []
  const scratch = await page.context().newPage()
  const photos = await scratch.evaluate((n) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1920
    canvas.height = 1080
    const c = canvas.getContext('2d')
    if (c === null) throw new Error('no 2d context')
    const out: string[] = []
    for (let i = 1; i <= n; i += 1) {
      const g = c.createLinearGradient(0, 0, 1920, 1080)
      g.addColorStop(0, `hsl(${(i * 37) % 360},60%,45%)`)
      g.addColorStop(1, `hsl(${(i * 91) % 360},50%,25%)`)
      c.fillStyle = g
      c.fillRect(0, 0, 1920, 1080)
      for (let k = 0; k < 40; k += 1) {
        c.fillStyle = `rgb(${(i * 7 + k * 31) % 256},${(i * 13 + k * 17) % 256},${(i * 29 + k * 5) % 256})`
        c.fillRect((k * 97 + i * 11) % 1800, (k * 53 + i * 7) % 1000, 120, 80)
      }
      out.push(canvas.toDataURL('image/jpeg', 0.9).replace(/^data:[^;]*;base64,/, ''))
    }
    return out
  }, count)
  await scratch.close()
  await page.route(/\/games$/, (r) => r.fulfill(json({ default: 'pokemon', products: [], product_game: 'pokemon_code', games: [GAME] })))
  await page.route(/\/status$/, (r) => r.fulfill(json({ cards: 0, next_index: { '5': opts.highWater ?? 1 } })))
  const headIndex = (opts.highWater ?? 1) - 1
  await page.route(/\/inventory\/5$/, (r) =>
    r.fulfill(
      json({
        version: 2,
        cards: headIndex < 1 ? {} : { [`5/${headIndex}`]: { box: 5, index: headIndex, cid: 'b5'.repeat(32), capture_id: null, state: 'captured' } },
        listings: {},
      }),
    ),
  )
  await page.route(/\/boxes$/, (r) => r.fulfill(json({ boxes: [BOX] })))
  await page.route(/\/pipeline\/match\/sweep$/, (r) => r.fulfill(json({ on: false, running: false, matched: 0 })))
  const seed = (index: number) => ({
    box: 4, index, key: `4/${index}`, label: `Box 4, Card ${index}`, section: 1, card: index, new_box: false, created: true,
    photo: `/tmp/4-${index}.jpg`, capture_id: null, place: { box_total: index, located: true, label: `Box 4, Card ${index}` },
    captured_at: new Date(Date.now() - (seeded - index) * 1000).toISOString(), set_hint: null, metadata_finish: null, game: 'pokemon', state: 'captured',
  })
  await page.route(/\/capture\/sitting$/, async (r) => {
    await opts.sitting
    await r.fulfill(json({ open: true, gap_minutes: 30, cards: Array.from({ length: seeded }, (_, i) => seed(i + 1)) }))
  })
  let next = 1
  await page.route(/\/capture$/, (r) => {
    const index = next++
    return r.fulfill(json({
      box: 5, index, key: `5/${index}`, label: `Box 5, Card ${index}`, section: 1, card: index, section_div: '1',
      new_box: false, created: true, photo: `/tmp/5-${index}.jpg`, capture_id: null,
      place: { box_total: index, located: true, label: `Box 5, Card ${index}` },
    }, 201))
  })
  await page.route(/\/inventory\/\d+\/\d+(\/remove)?(\?.*)?$/, (r) => {
    const path = new URL(r.request().url()).pathname
    undone.push(`${r.request().method()} ${path}`)
    const index = Number(/\/inventory\/\d+\/(\d+)/.exec(path)?.[1] ?? 0)
    return r.fulfill(json({
      deleted: `5/${index}`, box: 5, index, photo_deleted: true, sidecar_deleted: true, review_deleted: false,
      parked_deleted: false, cache_deleted: true, shifted: 0, next_index: index - 1, on_hand: index - 1,
    }))
  })
  await page.route(/\/photo\/\d+\/\d+/, (r) => {
    const at = Number(/\/photo\/\d+\/(\d+)/.exec(r.request().url())?.[1] ?? 1)
    return r.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.from(photos[(at - 1) % count] ?? '', 'base64') })
  })
  return { undone }
}

/** A canvas camera at 1920x1080, for the hand-fed cases. */
async function handCamera(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1920
    canvas.height = 1080
    const context = canvas.getContext('2d')
    if (context !== null) {
      context.fillStyle = 'rgb(180,180,180)'
      context.fillRect(0, 0, 1920, 1080)
    }
    const stream = canvas.captureStream(30)
    const media = navigator.mediaDevices as unknown as {
      enumerateDevices: () => Promise<unknown[]>
      getUserMedia: () => Promise<MediaStream>
    }
    media.enumerateDevices = async () => [{ deviceId: 'canvas', kind: 'videoinput', label: 'Canvas Cam Link', groupId: 'g' }]
    media.getUserMedia = async () => stream
  })
}

/** Camera chosen on the rig, then the box. Pressed until it lands: the key listener is a passive
 *  effect that can follow the paint. */
async function pickCameraAndBox(page: Page): Promise<void> {
  await page.goto('/#/capture')
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await page.keyboard.press('v')
  await page.getByLabel('Rig').getByRole('button', { name: 'Connect' }).click()
  await page.locator('.capture-opt').filter({ hasText: /Canvas Cam Link/ }).click()
  await page.keyboard.press('Escape')
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Freeze test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
}

const rail = (page: Page) => page.locator('footer.capture-undo')
const tiles = (page: Page) => rail(page).locator('.capture-undo-row')
const lastPanel = (page: Page) => page.locator('aside.capture-last')

/* THE RAIL'S BACKFILL STEP. `BACKFILL_TILES` in `app/src/CaptureScreen.tsx` is not exported, so this is the value
 * the product names (`RAIL_COLUMNS * 5`); a change there changes this too. */
const BACKFILL_STEP = 25
/** How many tiles of backfill the cases wait for and check: a slow runner reaches it, and it holds steps drawn at 300 tiles. */
const BACKFILL_WINDOW = 300
/* THE CLOCK IS NOT THE BAR: a task's length moves with the runner's speed as much as with the product's, so a millisecond bound fails a slow CI runner on a correct build, and the clock-free asserts catch the defects instead: the first-batch assert fails all 801 tiles drawn at once, and the shrink assert (`SHRUNK_FROM`) fails a fixed 25-tile step. */

/* THE TILES THE RAIL DRAWS, BATCH BY BATCH. `recordRail` installs a MutationObserver on the rail's footer, so a list
 * that React replaces is still watched. It keeps one entry per batch that changes what the rail draws: the tile
 * count, and each tile's label in order. The first entry is the rail as it stood at install. */
type RailBatch = { count: number; labels: string[] }
async function recordRail(page: Page): Promise<void> {
  await page.evaluate(() => {
    const footer = document.querySelector('footer.capture-undo') as HTMLElement
    const batches: { count: number; labels: string[] }[] = []
    let last = ''
    const sample = () => {
      const labels = [...footer.querySelectorAll('.capture-undo-row')].map((row) => row.getAttribute('aria-label') ?? '')
      const key = labels.join('\n')
      if (key === last) return
      last = key
      batches.push({ count: labels.length, labels })
    }
    ;(window as unknown as { __rail: { batches: unknown[] } }).__rail = { batches }
    sample()
    new MutationObserver(sample).observe(footer, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] })
  })
}
const railBatches = (page: Page): Promise<RailBatch[]> =>
  page.evaluate(() => (window as unknown as { __rail: { batches: RailBatch[] } }).__rail.batches.slice())

/** The first drawn tile that is not the label `want(rank)` names for its rank, named by batch and tile, or '' when every
 *  batch from `skip` on holds the wanted prefix. `want` is per sitting: see `dealtThenSeeded` and `seededOnly`. */
function prefixFault(batches: RailBatch[], want: (rank: number) => string, skip = 0): string {
  for (const [batch, drawn] of batches.entries()) {
    if (batch < skip) continue
    const at = drawn.labels.findIndex((label, rank) => !label.endsWith(want(rank)))
    if (at !== -1) return `batch ${batch} (${drawn.count} tiles): tile ${at} reads "${drawn.labels[at]}", want one ending "${want(at)}"`
  }
  return ''
}
/** The tiles each step drew, for the steps taken from `from` tiles or more. The product's step shrinks as the rail grows
 *  (its cost over the tiles drawn), so a step taken from enough tiles is under a full step, and a step read here must be. */
const stepsFrom = (batches: RailBatch[], from: number): number[] =>
  batches.slice(1).flatMap((drawn, i) => ((batches[i]?.count ?? 0) >= from ? [drawn.count - (batches[i]?.count ?? 0)] : []))
/** The tile count from which a backfill step must be under `BACKFILL_STEP`. The product draws 9 there and 6 at 300; a fixed
 *  step draws 25 at every size, and this assert is what fails it. This holds only while `BACKFILL_COST` in
 *  `app/src/CaptureScreen.tsx` is under 4900: at 4900 or more, a step from 200 tiles rounds to 25 and this assert fails on a legitimate tune. */
const SHRUNK_FROM = 200
/** A dealing run's rail: tile 0 is the card dealt into box 5, then the `seeded` box-4 cards from the newest down. */
const dealtThenSeeded = (seeded: number) => (rank: number) => (rank === 0 ? 'Box 5, Card 1' : `Box 4, Card ${seeded - rank + 1}`)
/** A reload's rail: no card dealt, so tile 0 is the newest of the `seeded` box-4 cards, then down. */
const seededOnly = (seeded: number) => (rank: number) => `Box 4, Card ${seeded - rank}`

/** A promise the test opens, for an answer the page must wait on. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined
  const promise = new Promise<void>((resolve) => { open = () => resolve() })
  return { promise, open: () => open() }
}

/* THE CHECK IS A GROWTH CHECK, MEASURED IN ONE REGIME. Every case runs with the CPU throttled 4x
 * (`observeLongTasks`), so a fast Mac and a slow runner see the same slowdown and a fixed number
 * means the same thing on both. Each capture's cost is the main-thread blocked time in its window
 * (`blockedMs`); a window of captures is judged by the MEDIAN of its captures, so one noisy capture
 * cannot decide the run. The last 10 captures may cost at most `GROWTH` times the first 10 plus
 * `NOISE_MS`: a cost that grows with the sitting shows on any machine, and a constant cost passes
 * on any machine. Long tasks are reported in the message and are not the bar. */
const GROWTH = 1.4
const NOISE_MS = 30
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0
/** Why a run fails the growth check, or '' when it holds. */
function judge(cost: number[], long: number[][], window: number, firstAt = 0): string {
  const early = median(cost.slice(firstAt, firstAt + window))
  const late = median(cost.slice(-window))
  console.log(`GROWTH median blocked ms per capture: first ${window} (from capture ${firstAt + 1}) ${early}, last ${window} ${late}`)
  if (late <= GROWTH * early + NOISE_MS) return ''
  const flagged = long.map((t, i) => (t.length > 0 ? `#${i + 1}:${t.join('+')}` : '')).filter(Boolean).slice(-12).join(' ')
  return `median blocked time per capture grew from ${early} ms (captures ${firstAt + 1} to ${firstAt + window}) to ${late} ms (the last ${window}), over ${GROWTH}x plus ${NOISE_MS} ms; last long tasks: ${flagged || 'none'}`
}

/** The dispenser connected and dealing into box 5. `dealOne(n)` waits for the machine to settle
 *  on the empty stand, lands card n in front of the lens, and resolves once the Last capture
 *  panel shows it at full size. */
async function startDealing(page: Page, count: number, seeded = 0) {
  await observeLongTasks(page)
  await throttle(page, DRIVE_RATE)
  /* THE DEALER'S NO-PHOTO WAIT IS A WALL-CLOCK WINDOW, AND A SLOW RUNNER CAN LAND A CARD AFTER IT. These
   * cases assert the rail and its cost, not that the dealer stops when no photo comes (dispenser.spec.ts
   * and the dealer's unit tests own that), so the page's one timer of exactly `SAVE_WAIT_MS` is stretched
   * tenfold here: the drive then waits on events, never on a clock. Every other timer is untouched. */
  await page.addInitScript((save) => {
    const real = window.setTimeout.bind(window) as (fn: TimerHandler, ms?: number, ...args: unknown[]) => number
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
      real(fn, ms === save ? save * 10 : ms, ...args)) as typeof window.setTimeout
  }, SAVE_WAIT_MS)
  await fakeBluetooth(page)
  const wire = await stubWire(page, count, seeded)
  await pickCameraAndBox(page)
  /* A seeded sitting is drawn in idle batches after the load. The rig's presses below time out at 1 s each, so
   * they wait for the rail to finish and arm on a quiet page, as the owner does after a reload. */
  if (seeded > 0) await expect(tiles(page)).toHaveCount(seeded, { timeout: 120_000 })
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await settleAnimations(page)
  await armMotion(page)
  await injectScene(page)
  await expect(page.locator('.capture-motion-hud')).toBeAttached({ timeout: 5_000 })
  await control(page, 'Connect Dispenser').click()
  const start = control(page, 'Start dispenser')
  await expect(start).toBeEnabled({ timeout: 5_000 })
  await start.click()
  await expect(control(page, 'Stop dispenser')).toBeVisible()
  const setScene = (base: number) =>
    page.evaluate((b) => { (window as unknown as { __scene: { base: number } }).__scene.base = b }, base)
  const starts = async () => (await writes(page)).filter((w) => w === 'MOTOR:START').length
  const emptyStands = async () => {
    const spans = await page.locator('.capture-motion-hud span').allTextContents()
    return Number(spans.map((t) => /^empty\s+(\d+)$/.exec(t.trim())?.[1]).find((v) => v !== undefined) ?? 0)
  }
  let gaps = 0
  let cost = 0
  let longs: number[] = []
  /* THE DEALER'S CLOCK DOES NOT THROTTLE. It stops with "no photo" if a card's save has not come
   * `SAVE_WAIT_MS` after COMPLETE, so the drive (waiting for START and for the machine's empty-stand
   * settle) runs at full speed, and only the span from the card landing to its photo on screen runs at
   * 4x, which is the span the cost is measured over. A slow runner that took its settle under the
   * throttle landed the card after the dealer had given up, and the second START never came. */
  const dealOne = async (n: number) => {
    await expect.poll(starts, { timeout: 15_000 }).toBeGreaterThanOrEqual(n)
    // the machine fires on a card only after it has settled on the empty stand, so wait on its own count
    await expect.poll(emptyStands, { timeout: 15_000 }).toBeGreaterThan(gaps)
    gaps = await emptyStands()
    await cardLanded(page, n) // the screen photographs a card only once the dispenser says it has landed
    await clearLong(page)
    await throttle(page, MEASURED_RATE)
    await setScene(n % 2 === 1 ? CARD : CARD - 50) // the card lands in front of the lens; each differs from the last fired
    const img = lastPanel(page).locator('img.capture-media')
    await expect(img).toHaveAttribute('alt', `Capture at Box 5, Card ${n}`, { timeout: 15_000 })
    await setScene(GAP_LUMA)
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 15_000 }).toBe(1920)
    cost = await blockedMs(page)
    longs = await longTasks(page)
    await throttle(page, DRIVE_RATE)
  }
  const stop = async () => {
    await setScene(GAP_LUMA)
    await control(page, 'Stop dispenser').click()
    await expect(control(page, 'Start dispenser')).toBeVisible({ timeout: 10_000 })
  }
  return { wire, dealOne, stop, measured: () => ({ cost, longs }) }
}

async function dealing(page: Page, CAPTURES: number): Promise<void> {
  const { dealOne, stop, measured } = await startDealing(page, CAPTURES)
  const perCapture: number[][] = []
  const cost: number[] = []
  let railMoved = ''
  for (let n = 1; n <= CAPTURES; n += 1) {
    await dealOne(n)
    perCapture.push(measured().longs)
    cost.push(measured().cost)
    const count = await tiles(page).count()
    const top = (await tiles(page).first().getAttribute('aria-label')) ?? ''
    if (railMoved === '' && (count !== Math.min(n, DEALING_RAIL_TILES) || !top.endsWith(`Card ${n}`)))
      railMoved = `at capture ${n} the rail shows ${count} tiles, first "${top}"; want ${Math.min(n, DEALING_RAIL_TILES)}, first Card ${n}`
  }
  const verdict = judge(cost, perCapture, 10)

  await stop()
  // the catch-up render may be long and is not barred
  await expect(tiles(page)).toHaveCount(CAPTURES, { timeout: 30_000 })

  expect.soft(railMoved, 'while dealing the rail shows exactly the newest tiles, newest first').toBe('')
  expect(verdict, `blocked time over ${CAPTURES} dealt captures`).toBe('')
}

// Runs monthly and on demand: BANCHI_LONG_SITTING=1. About 16 minutes.
test('300 captures while the dispenser deals: no growth in cost, the rail paused, the last capture live', async ({ page }) => {
  test.skip(process.env.BANCHI_LONG_SITTING !== '1', 'runs monthly or on demand: set BANCHI_LONG_SITTING=1')
  test.setTimeout(1_500_000)
  await dealing(page, 300)
})

test('hand-fed, captures 51 to 60 cost no more than captures 21 to 30', async ({ page }) => {
  const CAPTURES = 60
  test.setTimeout(300_000)
  await observeLongTasks(page)
  await handCamera(page)
  await stubWire(page, CAPTURES)
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const perCapture: number[][] = []
  const cost: number[] = []
  for (let n = 1; n <= CAPTURES; n += 1) {
    await clearLong(page)
    await page.keyboard.press('c')
    await expect(page.locator('.capture-undo-row').first()).toHaveAttribute('aria-label', new RegExp(`Card ${n}$`), { timeout: 15_000 })
    await page.waitForTimeout(400) // keep: 400 ms render settle window
    perCapture.push(await longTasks(page))
    cost.push(await blockedMs(page))
  }
  /* The window starts at capture 21 to leave out the first 20 captures. Cost does not stop growing there:
   * on today's rail each capture adds one tile's layout objects to the tree, so cost keeps rising past
   * capture 21. The layout case below measures that growth directly. */
  expect(judge(cost, perCapture, 10, 20), `blocked time over ${CAPTURES} hand-fed captures`).toBe('')
})

/* EACH TILE A SITTING ADDS COSTS A BOUNDED NUMBER OF LAYOUT OBJECTS. Chromium's `devtools.timeline` trace reports
 * the size of each layout: a `Layout` event's `totalObjects` is the layout objects in the document. Every tile
 * stays in the rail, and each one stays in every later layout, so the count rises with each tile added.
 * That count does not depend on runner speed. Two other trace counts do not grow past capture 21 on this rail,
 * so they cannot show this growth: `UpdateLayoutTree`'s `elementCount` and `Layout`'s `dirtyObjects` stay in a
 * band of about 280 to 450 across captures 21 to 60, and they swing from one capture to the next.
 * THE BOUND. A kept tile still costs its own box, one layout object, so a correct fix adds about 1 per tile.
 * The bound is 3: that box plus a wrapper or two still pass. Today's rail adds about 20 per tile (1002 at
 * captures 21 to 30, 1602 at captures 51 to 60, 30 tiles between the window medians), far past it. */
const OBJECTS_PER_TILE_BOUND = 3

type TraceEvent = { name: string; ts: number; args?: Record<string, unknown> }

/** Records the page's `devtools.timeline` trace. `mark(label)` puts a labelled stamp into it. The stamp
 *  forces the style and layout of whatever the capture just changed, so that work lands inside the window. */
async function recordTimeline(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  const events: TraceEvent[] = []
  cdp.on('Tracing.dataCollected', (e) => { events.push(...(e.value as unknown as TraceEvent[])) })
  const complete = new Promise<void>((resolve) => cdp.once('Tracing.tracingComplete', () => resolve()))
  await cdp.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' })
  return {
    mark: (label: string) => page.evaluate((text) => {
      void document.body.offsetHeight
      console.timeStamp(text)
    }, label),
    stop: async (): Promise<TraceEvent[]> => {
      await cdp.send('Tracing.end')
      await complete
      return events
    },
  }
}

/** Per capture, the largest layout tree among the layouts between its `start n` and `end n` marks, and
 *  how many layouts there were. The largest is taken so a frame that paints mid-window cannot change it. */
function layoutWindows(events: TraceEvent[]): Map<number, { objects: number; layouts: number }> {
  const out = new Map<number, { objects: number; layouts: number }>()
  let open = 0
  for (const e of [...events].sort((a, b) => a.ts - b.ts)) {
    if (e.name === 'TimeStamp') {
      const message = String((e.args?.data as { message?: unknown } | undefined)?.message ?? '')
      const m = /^(start|end) (\d+)$/.exec(message)
      if (m !== null) open = m[1] === 'start' ? Number(m[2]) : 0
      continue
    }
    if (e.name !== 'Layout' || open === 0) continue
    const objects = Number((e.args?.beginData as { totalObjects?: unknown } | undefined)?.totalObjects ?? 0)
    const seen = out.get(open) ?? { objects: 0, layouts: 0 }
    out.set(open, { objects: Math.max(seen.objects, objects), layouts: seen.layouts + 1 })
  }
  return out
}

test('hand-fed, each tile a capture adds costs a bounded number of layout objects, captures 21 to 60', async ({ page }) => {
  const CAPTURES = 60
  test.setTimeout(300_000)
  await handCamera(page)
  await stubWire(page, CAPTURES)
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const timeline = await recordTimeline(page)
  for (let n = 1; n <= CAPTURES; n += 1) {
    await timeline.mark(`start ${n}`)
    await page.keyboard.press('c')
    await expect(page.locator('.capture-undo-row').first()).toHaveAttribute('aria-label', new RegExp(`Card ${n}$`), { timeout: 15_000 })
    await timeline.mark(`end ${n}`)
  }
  const windows = layoutWindows(await timeline.stop())
  const captures = Array.from({ length: CAPTURES }, (_, i) => i + 1)
  // The scope first: a window with no layout measures nothing, so it must not read as a flat tree.
  expect(captures.filter((n) => (windows.get(n)?.layouts ?? 0) === 0), 'every capture window holds a layout').toEqual([])
  const early = median(captures.slice(20, 30).map((n) => windows.get(n)?.objects ?? 0))
  const late = median(captures.slice(50, 60).map((n) => windows.get(n)?.objects ?? 0))
  // The window medians sit at captures 25.5 and 55.5, so 30 tiles separate them.
  const addedTiles = 30
  const perTile = (late - early) / addedTiles
  console.log(`LAYOUT OBJECTS median per capture: captures 21 to 30 ${early}, captures 51 to 60 ${late}, per added tile ${perTile}`)
  const verdict = perTile <= OBJECTS_PER_TILE_BOUND
    ? ''
    : `layout objects per added tile: ${perTile} (median ${early} at captures 21 to 30, ${late} at captures 51 to 60), over ${OBJECTS_PER_TILE_BOUND}`
  expect(verdict, `layout objects each added tile costs over ${CAPTURES} hand-fed captures`).toBe('')
})

test('a tile press undoes exactly the depth its label shows, even from a handler painted before more captures landed', async ({ page }) => {
  /* WHY THE OLD RACE IS GONE. A tile no longer carries its rank: the press reads its depth from the
   * tile's place in the live list, and a layout effect rewrites every label before paint on each
   * capture. So a handler painted as "Undo 3" cannot undo 5: it is called here after two more
   * captures landed, and must undo the depth the label shows at that moment, never the old one. */
  await observeLongTasks(page)
  await handCamera(page)
  const wire = await stubWire(page, 8)
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const shoot = async (n: number) => {
    await page.keyboard.press('c')
    await expect(tiles(page).first()).toHaveAttribute('aria-label', new RegExp(`Card ${n}$`), { timeout: 15_000 })
  }
  for (const n of [1, 2, 3]) await shoot(n)
  // Hold the press handler of the Card 1 tile as it was painted (labelled "Undo 3 captures").
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('footer.capture-undo .capture-undo-row')].at(-1) as HTMLElement
    const key = Object.keys(row).find((k) => k.startsWith('__reactProps$'))
    const props = key === undefined ? undefined : (row as unknown as Record<string, { onClick?: (e: unknown) => void }>)[key]
    if (props?.onClick === undefined) throw new Error('no React press handler on the oldest tile')
    ;(window as unknown as { __stale: (e: unknown) => void }).__stale = props.onClick
  })
  await expect(tiles(page).last()).toHaveAttribute('aria-label', /^Undo 3 captures, back to .*Card 1$/)
  for (const n of [4, 5]) await shoot(n)
  // U still undoes the newest, alone.
  await page.keyboard.press('u')
  await expect(tiles(page)).toHaveCount(4)
  expect(wire.undone).toEqual(['DELETE /inventory/5/5'])
  // The label of the oldest tile has already moved on to its live depth: 4, not 3.
  const label = (await tiles(page).last().getAttribute('aria-label')) ?? ''
  expect(label).toMatch(/^Undo 4 captures, back to .*Card 1$/)
  // The stale handler is pressed now: it must undo the four cards the label names, newest first.
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('footer.capture-undo .capture-undo-row')].at(-1) as HTMLElement
    ;(window as unknown as { __stale: (e: unknown) => void }).__stale({ currentTarget: row })
  })
  await expect(tiles(page)).toHaveCount(0)
  expect(wire.undone, 'the press undid the depth its label showed, not the depth it was painted with').toEqual([
    'DELETE /inventory/5/5', 'DELETE /inventory/5/4', 'DELETE /inventory/5/3', 'DELETE /inventory/5/2', 'DELETE /inventory/5/1',
  ])
  await expect(page.locator('.bn-toast', { hasText: 'New cards arrived' })).toHaveCount(0)
})

test('past 15 cards the rail keeps its height across Stop and nothing below it moves', async ({ page }) => {
  const CARDS = DEALING_RAIL_TILES + 5
  test.setTimeout(300_000)
  const { dealOne, stop } = await startDealing(page, CARDS)
  for (let n = 1; n <= CARDS; n += 1) await dealOne(n)
  const geometry = () =>
    page.evaluate(() => {
      const footer = document.querySelector('footer.capture-undo') as HTMLElement
      const list = footer.querySelector('.capture-undo-list') as HTMLElement
      const below = [...document.querySelectorAll('footer.capture-undo ~ *')].map((el) => Math.round(el.getBoundingClientRect().top))
      return { list: Math.round(list.getBoundingClientRect().height), footerTop: Math.round(footer.getBoundingClientRect().top), below }
    })
  await expect(page.locator('footer.capture-undo .capture-undo-spacer').first()).toBeAttached()
  const dealing = await geometry()
  await stop()
  await expect(tiles(page)).toHaveCount(CARDS, { timeout: 30_000 })
  await expect(page.locator('footer.capture-undo .capture-undo-spacer')).toHaveCount(0)
  const stopped = await geometry()
  expect(stopped.list, 'the rail list holds its height across Stop').toBe(dealing.list)
  expect(stopped.footerTop, 'the rail does not move').toBe(dealing.footerTop)
  expect(stopped.below, 'nothing below the rail moves').toEqual(dealing.below)
})

test('Stop over an 800-card sitting draws the newest 15 first and backfills in shrinking steps', async ({ page }) => {
  const SEEDED = 800
  test.setTimeout(300_000)
  const { dealOne } = await startDealing(page, 1, SEEDED)
  await dealOne(1)
  await clearLong(page)
  await throttle(page, MEASURED_RATE)
  await recordRail(page) // installed before the press, so every batch after it is the Stop's own or a backfill step
  /* `noWaitAfter`: the press itself is what this times, and Playwright's own wait for the page to settle
   * after a click runs out at 15 s when the page is the thing that is stalled. */
  await control(page, 'Stop dispenser').click({ noWaitAfter: true })
  await expect(control(page, 'Start dispenser')).toBeVisible({ timeout: 120_000 })
  /* The older tiles arrive in idle steps after the press. A CI runner is several times slower than a Mac at the
   * same throttle, so the asserts read the first `BACKFILL_WINDOW` tiles of backfill, and that the backfill
   * reaches the last tile is the next case's claim, over a sitting small enough to finish on any runner. */
  await expect(tiles(page)).not.toHaveCount(DEALING_RAIL_TILES, { timeout: 60_000 })
  await expect.poll(() => tiles(page).count(), { timeout: 120_000 }).toBeGreaterThanOrEqual(BACKFILL_WINDOW)
  const batches = await railBatches(page)
  const longs = await longTasks(page)
  const blocked = await blockedMs(page)
  const steps = batches.slice(1).map((drawn, i) => drawn.count - (batches[i]?.count ?? 0))
  console.log(`PAUSE over ${SEEDED + 1} cards: batches ${batches.length}, first after Stop ${batches[1]?.count ?? 'none'} tiles, largest step ${Math.max(0, ...steps)}, longest task ${Math.max(0, ...longs)} ms, blocked ${blocked} ms, long tasks ${longs.join('+') || 'none'}`)
  expect(batches[0]?.count, 'while dealing the rail draws the newest tiles only').toBe(DEALING_RAIL_TILES)
  expect(batches.length, 'the rail changed after Stop').toBeGreaterThan(1)
  expect(batches.at(-1)?.count ?? 0, 'the backfill is running').toBeGreaterThanOrEqual(BACKFILL_WINDOW)
  expect(batches[1]?.count ?? 0, 'the first batch after Stop adds at most one backfill step to the newest tiles').toBeLessThanOrEqual(DEALING_RAIL_TILES + BACKFILL_STEP)
  expect(Math.max(0, ...steps), 'no backfill step adds more than one step of tiles').toBeLessThanOrEqual(BACKFILL_STEP)
  expect(Math.max(0, ...stepsFrom(batches, SHRUNK_FROM)), 'a step from 200 tiles or more is under one full step: the steps shrink as the rail grows').toBeLessThan(BACKFILL_STEP)
  expect(prefixFault(batches, dealtThenSeeded(SEEDED)), 'the drawn tiles are the newest prefix of the sitting, newest first, in every batch').toBe('')
})

test('a reload that hydrates an 800-card sitting draws the rail in backfill steps, not all at once', async ({ page }) => {
  const SEEDED = 800
  test.setTimeout(300_000)
  await observeLongTasks(page)
  await handCamera(page)
  /* A reload's status answers before its sitting does, so the rail holds one synthetic row (box 5's high-water
   * mark) until `/capture/sitting` lands. The answer is held until the page shows that row: an event, not a clock. */
  const sitting = gate()
  await stubWire(page, 1, SEEDED, { sitting: sitting.promise, highWater: SEEDED + 1 })
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(tiles(page), 'while the sitting is out the rail is the one synthetic row').toHaveCount(1)
  await recordRail(page)
  await clearLong(page)
  await throttle(page, MEASURED_RATE)
  sitting.open()
  await expect.poll(() => tiles(page).count(), { timeout: 120_000 }).toBeGreaterThanOrEqual(BACKFILL_WINDOW)
  const batches = await railBatches(page)
  const longs = await longTasks(page)
  const blocked = await blockedMs(page)
  const steps = batches.slice(1).map((drawn, i) => drawn.count - (batches[i]?.count ?? 0))
  console.log(`HYDRATE ${SEEDED} cards: batches ${batches.length}, first after the cards land ${batches[1]?.count ?? 'none'} tiles, largest step ${Math.max(0, ...steps)}, longest task ${Math.max(0, ...longs)} ms, blocked ${blocked} ms, long tasks ${longs.join('+') || 'none'}`)
  expect(batches.at(-1)?.count ?? 0, 'the backfill is running').toBeGreaterThanOrEqual(BACKFILL_WINDOW)
  expect(batches[1]?.count ?? 0, 'right after the cards land the rail draws at most the newest tiles plus one backfill step').toBeLessThanOrEqual(DEALING_RAIL_TILES + BACKFILL_STEP)
  expect(Math.max(0, ...steps), 'no mutation batch adds more than one backfill step of tiles').toBeLessThanOrEqual(BACKFILL_STEP)
  expect(Math.max(0, ...stepsFrom(batches, SHRUNK_FROM)), 'a step from 200 tiles or more is under one full step: the steps shrink as the rail grows').toBeLessThan(BACKFILL_STEP)
  /* Batch 0 is the synthetic row (no card, so no label): the sitting's own batches are the ones that hold the prefix. */
  expect(prefixFault(batches, seededOnly(SEEDED), 1), 'the drawn tiles are the newest prefix of the sitting, newest first, in every batch after the synthetic row').toBe('')
})

test('Stop over a 120-card sitting backfills to the last tile, newest first, in steps of at most one step', async ({ page }) => {
  const SEEDED = 120
  test.setTimeout(300_000)
  const { dealOne } = await startDealing(page, 1, SEEDED)
  await dealOne(1)
  await recordRail(page)
  await control(page, 'Stop dispenser').click({ noWaitAfter: true })
  await expect(tiles(page)).toHaveCount(SEEDED + 1, { timeout: 120_000 })
  const batches = await railBatches(page)
  const steps = batches.slice(1).map((drawn, i) => drawn.count - (batches[i]?.count ?? 0))
  expect(batches[0]?.count, 'while dealing the rail draws the newest tiles only').toBe(DEALING_RAIL_TILES)
  expect(Math.max(0, ...steps), 'no backfill step adds more than one step of tiles').toBeLessThanOrEqual(BACKFILL_STEP)
  expect(prefixFault(batches, dealtThenSeeded(SEEDED)), 'the drawn tiles are the newest prefix of the sitting, newest first, in every batch').toBe('')
})

/** The rail's shape: tile count, distinct tile rows, and the list's height. */
const railShape = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector('footer.capture-undo .capture-undo-list') as HTMLElement
    const tops = [...list.querySelectorAll('.capture-undo-row')].map((el) => Math.round(el.getBoundingClientRect().top))
    return { tiles: tops.length, rows: new Set(tops).size, height: Math.round(list.getBoundingClientRect().height) }
  })

test('dealing with fewer than 15 cards after an undo leaves the rail as it was at Start and at Stop', async ({ page }) => {
  test.setTimeout(600_000)
  const { dealOne, stop, wire } = await startDealing(page, 15)
  for (let n = 1; n <= 15; n += 1) await dealOne(n)
  await stop()
  // Undo down to 7 cards with U, one press at a time.
  for (let left = 14; left >= 7; left -= 1) {
    await page.keyboard.press('u')
    await expect(tiles(page)).toHaveCount(left, { timeout: 15_000 })
  }
  expect(wire.undone).toHaveLength(8)
  for (const width of [1440, 820]) {
    await setViewport(page, { width, height: 900 })
    await expect(control(page, 'Start dispenser')).toBeVisible()
    const before = await railShape(page)
    await control(page, 'Start dispenser').click()
    await expect(control(page, 'Stop dispenser')).toBeVisible()
    await page.waitForTimeout(500) // keep: half a second of dealing with no card in the lens
    const dealing = await railShape(page)
    await control(page, 'Stop dispenser').click()
    await expect(control(page, 'Start dispenser')).toBeVisible({ timeout: 10_000 })
    const after = await railShape(page)
    expect(dealing, `rail at Start, ${width}px`).toEqual(before)
    expect(after, `rail at Stop, ${width}px`).toEqual(before)
  }
})

test('a tile far down the rail carries its live Undo label when it scrolls in or takes focus, and its press undoes that depth', async ({ page }) => {
  test.setTimeout(300_000)
  await observeLongTasks(page)
  await handCamera(page)
  const wire = await stubWire(page, 40)
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const shoot = async (n: number) => {
    await page.keyboard.press('c')
    await expect(tiles(page).first()).toHaveAttribute('aria-label', new RegExp(`Card ${n}$`), { timeout: 15_000 })
  }
  const RANK = 20
  for (let n = 1; n <= 26; n += 1) await shoot(n)
  // Rank 20 is Card 6 now. Scroll it into view: its label is its live one.
  await tiles(page).nth(RANK).scrollIntoViewIfNeeded()
  await expect(tiles(page).nth(RANK)).toHaveAttribute('aria-label', new RegExp(`^Undo ${RANK + 1} captures, back to .*Card 6$`))
  // Two more captures, with the rail scrolled back to the newest, then focus the tile by keyboard.
  await tiles(page).first().scrollIntoViewIfNeeded()
  for (const n of [27, 28]) await shoot(n)
  await tiles(page).nth(RANK).focus()
  await expect(tiles(page).nth(RANK)).toHaveAttribute('aria-label', new RegExp(`^Undo ${RANK + 1} captures, back to .*Card 8$`))
  await page.keyboard.press('Enter')
  await expect(tiles(page)).toHaveCount(28 - (RANK + 1), { timeout: 30_000 })
  expect(wire.undone, 'the press undid the depth its label showed').toEqual(
    Array.from({ length: RANK + 1 }, (_, i) => `DELETE /inventory/5/${28 - i}`),
  )
})

/* TILES DRAW FROM THE PHOTO JUST SENT. Ten captures in one sitting ask `/photo` for none, and each
 * tile's image is the frame that capture uploaded (matched by capture_id), not a neighbour's. The
 * camera repaints every 15 ms in a new colour, so two captures never share bytes. */
test('10 captures in one sitting fetch no /photo, and each tile shows its own capture', async ({ page }) => {
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const c = canvas.getContext('2d')
    let n = 0
    setInterval(() => {
      n += 1
      if (c === null) return
      c.fillStyle = `hsl(${(n * 23) % 360},70%,50%)`
      c.fillRect(0, 0, 640, 360)
      c.fillStyle = '#fff'
      c.fillText(String(n * 7919), 20 + (n % 500), 40 + (n % 300))
    }, 15)
    const media = navigator.mediaDevices as unknown as { enumerateDevices: () => Promise<unknown[]>; getUserMedia: () => Promise<MediaStream> }
    const stream = canvas.captureStream(30)
    media.enumerateDevices = async () => [{ deviceId: 'canvas', kind: 'videoinput', label: 'Canvas Cam Link', groupId: 'g' }]
    media.getUserMedia = async () => stream
  })
  await stubWire(page, 1)
  const photoGets: string[] = []
  page.on('request', (r) => { if (/\/photo\//.test(r.url())) photoGets.push(r.url()) })
  const sent = new Map<string, string>() // capture_id -> uploaded base64, in capture order
  let next = 1
  await page.route(/\/capture$/, (r) => {
    const body = JSON.parse(r.request().postData() ?? '{}') as { image: string; capture_id: string }
    const index = next++
    sent.set(body.capture_id, body.image)
    return r.fulfill(json({
      box: 5, index, key: `5/${index}`, label: `Box 5, Card ${index}`, section: 1, card: index, section_div: '1',
      new_box: false, created: true, photo: `/tmp/5-${index}.jpg`, capture_id: body.capture_id,
      place: { box_total: index, located: true, label: `Box 5, Card ${index}` },
    }, 201))
  })
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  for (let n = 1; n <= 10; n += 1) {
    await page.keyboard.press('c')
    await expect(tiles(page).first()).toHaveAttribute('aria-label', new RegExp(`Card ${n}$`), { timeout: 15_000 })
  }
  expect(sent.size, 'ten distinct uploads').toBe(10)
  expect(new Set(sent.values()).size, 'the stub camera gave ten distinct frames').toBe(10)
  expect(photoGets, 'GET /photo for tiles taken in this page').toEqual([])
  const shown = await tiles(page).evaluateAll(async (rows) => Promise.all(rows.map(async (row) => {
    const src = row.querySelector('img.capture-undo-thumb')?.getAttribute('src') ?? ''
    const bytes = new Uint8Array(await (await fetch(src)).arrayBuffer())
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    return { label: row.getAttribute('aria-label') ?? '', src, b64: btoa(bin) }
  })))
  const frames = [...sent.values()]
  expect(shown.length, 'the rail holds the ten tiles').toBeGreaterThanOrEqual(10)
  for (const t of shown) {
    const n = Number(/Card (\d+)$/.exec(t.label)?.[1])
    expect(t.src.startsWith('blob:'), `${t.label} draws a local blob`).toBe(true)
    expect(t.b64 === frames[n - 1], `${t.label} shows the frame it uploaded`).toBe(true)
  }
})

/* A REPLAYED capture_id SAVED NOTHING. After a reload the next capture can reuse a restored id; the
 * server returns the card it already holds with `created: false` and drops the new bytes. The tile
 * must then show the server's photo (a GET /photo), never the frame just sent. */
test('a capture answered created:false shows the server photo, not the frame just sent', async ({ page }) => {
  await handCamera(page)
  await stubWire(page, 1)
  const photoGets: string[] = []
  page.on('request', (r) => { if (/\/photo\//.test(r.url())) photoGets.push(r.url()) })
  let sentFrame = ''
  await page.route(/\/capture$/, (r) => {
    const body = JSON.parse(r.request().postData() ?? '{}') as { image: string; capture_id: string }
    sentFrame = body.image
    return r.fulfill(json({
      box: 5, index: 1, key: '5/1', label: 'Box 5, Card 1', section: 1, card: 1, section_div: '1',
      new_box: false, created: false, photo: '/tmp/5-1.jpg', capture_id: body.capture_id,
      place: { box_total: 1, located: true, label: 'Box 5, Card 1' },
    }, 201))
  })
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await page.keyboard.press('c')
  await expect(tiles(page).first()).toHaveAttribute('aria-label', /Card 1$/, { timeout: 15_000 })
  expect(sentFrame, 'a frame was uploaded').not.toBe('')
  await expect(page.locator('.capture-written'), 'a real replay does not say so').toContainText('Already recorded')
  const thumb = tiles(page).first().locator('img.capture-undo-thumb')
  await expect(thumb).toHaveAttribute('src', /\/photo\//)
  expect(await thumb.getAttribute('src'), 'the tile does not draw the unsaved frame').not.toMatch(/^blob:/)
  await expectSizedPhoto(thumb, 'a tile of the capture rail')
  expect(photoGets.length, 'the tile asked the server for its photo').toBeGreaterThan(0)
})

/* THE RAIL'S FACES, READ IN THE PAGE (D313, a far tile). `installRailProbe` runs before the app and reads only:
 *  - `__railCheck()`: `inView`, the tiles whose row crosses the rail's visible box, and for each cause the first of
 *    those tiles that has it, '' when none. `far`: the tile is in its far state. `number`: its key is not drawn.
 *    `photo`: its thumbnail is not drawn. `stale`: its key is not its live rank, the digit rank + 1, or a letter for
 *    the newest. A far tile reports `far` alone, since its key and photo are hidden by that same state.
 *  - `__sampleStart()`, `__sampleStop()`, `__sampleFrames()`: `__railCheck` on every animation frame in between,
 *    with the first tile and the frame count for each cause.
 *  - `__ends` and `__endPos`: how many scrolls of the rail have ended, and where it stood at the last one. */
function installRailProbe(list: string): void {
  const CAUSES = ['far', 'number', 'photo', 'stale'] as const
  type Cause = (typeof CAUSES)[number]
  type Check = Record<Cause, string> & { inView: number }
  const none = (): Record<Cause, string> => ({ far: '', number: '', photo: '', stale: '' })
  const shown = (el: Element | null): boolean => el !== null && el.getClientRects().length > 0
  const check = (): Check => {
    const out: Check = { ...none(), inView: 0 }
    const rail = document.querySelector(list)
    if (rail === null) return out
    const view = rail.getBoundingClientRect()
    Array.from(rail.children).forEach((item, rank) => {
      const row = item.querySelector('.capture-undo-row')
      if (row === null) return
      const box = row.getBoundingClientRect()
      if (!(box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom)) return
      out.inView += 1
      const where = `rank ${rank} (${row.getAttribute('aria-label') ?? 'no label'})`
      if (item.classList.contains('capture-undo-far')) {
        if (out.far === '') out.far = `${where} is far`
        return
      }
      const key = row.querySelector('.capture-key')
      if (!shown(key)) {
        if (out.number === '') out.number = `${where} shows no number`
      } else {
        const text = (key?.textContent ?? '').trim()
        const live = rank === 0 ? !/^\d+$/.test(text) : text === String(rank + 1)
        if (!live && out.stale === '') out.stale = `${where} shows "${text}", its live rank is ${rank + 1}`
      }
      if (!shown(row.querySelector('img.capture-undo-thumb')) && out.photo === '') out.photo = `${where} shows no photo`
    })
    return out
  }
  const zero = (): Record<Cause, number> => ({ far: 0, number: 0, photo: 0, stale: 0 })
  let first = none()
  let count = zero()
  let frames = 0
  let run = 0
  const w = window as unknown as {
    __railCheck: () => Check
    __sampleStart: () => void
    __sampleStop: () => { frames: number; first: Record<Cause, string>; count: Record<Cause, number> }
    __sampleFrames: () => number
    __ends: number
    __endPos: number
  }
  w.__railCheck = check
  w.__sampleStart = () => {
    run += 1
    const id = run
    frames = 0
    first = none()
    count = zero()
    const tick = () => {
      if (id !== run) return
      frames += 1
      const now = check()
      for (const cause of CAUSES) {
        if (now[cause] === '') continue
        count[cause] += 1
        if (first[cause] === '') first[cause] = `frame ${frames}: ${now[cause]}`
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  w.__sampleStop = () => {
    run += 1
    return { frames, first, count }
  }
  w.__sampleFrames = () => frames
  w.__ends = 0
  w.__endPos = -1
  document.addEventListener('scrollend', (event) => {
    const rail = document.querySelector(list)
    if (rail === null || event.target !== rail) return
    w.__ends += 1
    w.__endPos = rail.scrollTop + rail.scrollLeft
  }, true)
}

type RailCause = 'far' | 'number' | 'photo' | 'stale'
type Probe = { frames: number; first: Record<RailCause, string>; count: Record<RailCause, number> }
const RAIL = 'footer.capture-undo .capture-undo-list'
const WHEEL_STEPS = 20

const railInView = (page: Page) =>
  page.evaluate(() => (window as unknown as { __railCheck: () => { inView: number } }).__railCheck().inView)
const railEnds = (page: Page) => page.evaluate(() => (window as unknown as { __ends: number }).__ends)
const railPos = (page: Page) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement
    return el.scrollTop + el.scrollLeft
  }, RAIL)
/** The first tile in view that fails a cause, named in words, or '' when every tile in view has its face and its live number. */
const faceFault = (page: Page) =>
  page.evaluate(() => {
    const c = (window as unknown as { __railCheck: () => Record<RailCause, string> }).__railCheck()
    return c.far || c.number || c.photo || c.stale
  })
const sampleStart = (page: Page) => page.evaluate(() => (window as unknown as { __sampleStart: () => void }).__sampleStart())
const sampleStop = (page: Page): Promise<Probe> =>
  page.evaluate(() => (window as unknown as { __sampleStop: () => Probe }).__sampleStop())
const sampleFrames = (page: Page) => page.evaluate(() => (window as unknown as { __sampleFrames: () => number }).__sampleFrames())

/** One cause from a probe, with its first tile and how many frames held it, or '' when no frame did. */
const report = (p: Probe, cause: RailCause): string =>
  p.first[cause] === '' ? '' : `${p.first[cause]} (${p.count[cause]} of ${p.frames} frames)`

/** The rail scrolls down at 1440 and along at 820. The axis is the one with more to scroll: a computed
 *  `overflow-y` reads `auto` beside an `overflow-x: auto` even when nothing scrolls on that axis. */
async function railAxis(page: Page): Promise<{ axis: 'x' | 'y'; range: number }> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement
    const down = el.scrollHeight - el.clientHeight
    const along = el.scrollWidth - el.clientWidth
    return down >= along ? { axis: 'y' as const, range: down } : { axis: 'x' as const, range: along }
  }, RAIL)
}

/** A wheel scroll of `WHEEL_STEPS` steps over the rail. The steps cover 80% of its range, so none reaches the end. */
async function wheelScroll(page: Page): Promise<number> {
  const { axis, range } = await railAxis(page)
  const step = Math.floor((range * 0.8) / WHEEL_STEPS)
  await page.locator(RAIL).hover({ position: { x: 24, y: 24 } })
  for (let i = 0; i < WHEEL_STEPS; i += 1) {
    await page.mouse.wheel(axis === 'x' ? step : 0, axis === 'y' ? step : 0)
  }
  return range
}

/** Waits until the rail has ended a scroll after `before` scrolls had ended, and sits where that last one ended. */
async function settleRail(page: Page, before: number): Promise<void> {
  await expect.poll(
    () => page.evaluate((args) => {
      const w = window as unknown as { __ends: number; __endPos: number }
      const el = document.querySelector(args.sel) as HTMLElement
      return w.__ends > args.before && el.scrollTop + el.scrollLeft === w.__endPos
    }, { sel: RAIL, before }),
    { message: 'the rail has ended its scroll', timeout: 10_000 },
  ).toBe(true)
}

/** Scrolls the rail to its middle in one scroll, on the axis `railAxis` names. Returns the range it could scroll. */
async function railToMiddle(page: Page): Promise<number> {
  const { axis, range } = await railAxis(page)
  await page.evaluate(
    ({ sel, axis, half }) => {
      const el = document.querySelector(sel) as HTMLElement
      el.scrollTo(axis === 'y' ? { top: half } : { left: half })
    },
    { sel: RAIL, axis, half: range / 2 },
  )
  return range
}

/** Hand-fed at `width`: the probe is installed first, then the camera and box, then `captures` captures, each waited for. */
async function handFedSitting(page: Page, width: number, captures: number): Promise<void> {
  await page.addInitScript(installRailProbe, RAIL)
  await setViewport(page, { width, height: 900 })
  await handCamera(page)
  await stubWire(page, captures + 1)
  await pickCameraAndBox(page)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  for (let n = 1; n <= captures; n += 1) {
    await page.keyboard.press('c')
    await expect(tiles(page).first()).toHaveAttribute('aria-label', new RegExp(`Card ${n}$`), { timeout: 15_000 })
  }
}

for (const width of [1440, 820]) {
  test(`hand-fed at ${width}px, scroll: every frame, each tile in the rail's view is live with its face and its number`, async ({ page }) => {
    test.setTimeout(300_000)
    await handFedSitting(page, width, 60)
    const before = await railEnds(page)
    expect(await railInView(page), 'tiles in the rail\'s view before the scroll').toBeGreaterThan(0)
    const start = await railPos(page)
    await sampleStart(page)
    const range = await wheelScroll(page)
    await settleRail(page, before)
    const probe = await sampleStop(page)
    expect(range, 'the rail can scroll').toBeGreaterThan(0)
    expect((await railPos(page)) - start, 'the 20 wheel steps moved the rail').toBeGreaterThan(0)
    expect(probe.frames, 'animation frames sampled during the scroll').toBeGreaterThan(0)
    expect.soft(report(probe, 'far'), 'a tile in the rail\'s view is far during the scroll').toBe('')
    expect.soft(report(probe, 'number'), 'a tile in the rail\'s view shows no number during the scroll').toBe('')
    expect.soft(report(probe, 'photo'), 'a tile in the rail\'s view shows no photo during the scroll').toBe('')
    expect.soft(report(probe, 'stale'), 'a tile in the rail\'s view shows a stale number during the scroll').toBe('')
  })

  test(`hand-fed at ${width}px, after scroll: once the scroll ends, each tile in the rail's view has its face`, async ({ page }) => {
    test.setTimeout(300_000)
    await handFedSitting(page, width, 60)
    const before = await railEnds(page)
    expect(await railInView(page), 'tiles in the rail\'s view before the scroll').toBeGreaterThan(0)
    expect(await wheelScroll(page), 'the rail can scroll').toBeGreaterThan(0)
    await settleRail(page, before)
    expect(await railInView(page), 'tiles in the rail\'s view after the scroll').toBeGreaterThan(0)
    await expect.poll(() => faceFault(page), { message: 'every tile in view has its face and its live number', timeout: 10_000 }).toBe('')
  })

  test(`hand-fed at ${width}px, middle capture: one capture keeps each tile in view with its face, on the next frame and after`, async ({ page }) => {
    test.setTimeout(300_000)
    await handFedSitting(page, width, 60)
    const before = await railEnds(page)
    expect(await railToMiddle(page), 'the rail can scroll').toBeGreaterThan(0)
    await settleRail(page, before)
    expect(await railInView(page), 'tiles in the rail\'s view at the middle').toBeGreaterThan(0)
    await expect.poll(() => faceFault(page), { message: 'every tile in view has its face before the capture', timeout: 10_000 }).toBe('')
    await sampleStart(page)
    await page.keyboard.press('c')
    await expect(tiles(page).first()).toHaveAttribute('aria-label', /Card 61$/, { timeout: 15_000 })
    const landed = await sampleFrames(page)
    await expect.poll(() => sampleFrames(page), { message: 'three frames after the capture landed', timeout: 10_000 }).toBeGreaterThanOrEqual(landed + 3)
    const probe = await sampleStop(page)
    expect.soft(report(probe, 'far'), 'a tile in the rail\'s view is far after one capture').toBe('')
    expect.soft(report(probe, 'number'), 'a tile in the rail\'s view shows no number after one capture').toBe('')
    expect.soft(report(probe, 'photo'), 'a tile in the rail\'s view shows no photo after one capture').toBe('')
    expect.soft(report(probe, 'stale'), 'a tile in the rail\'s view shows a stale number after one capture').toBe('')
    await expect.poll(() => faceFault(page), { message: 'every tile in view has its face after the capture', timeout: 10_000 }).toBe('')
  })
}
