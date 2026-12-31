// Protects: A press, a slow screen, a freeze and an error in the owner's browser reach the Mac's log, and a password never does.
// Governs: D334
import { test, expect, type Page } from '@playwright/test'
import { PLAIN_SCREEN, SERVER_STATUS, pageBuiltFrom, sealEveryTest, serverNames } from './shell'
import { RENGAR_BOXES, RENGAR_CARDS, openInventory } from './inventoryWire'
import { POPULATED_ROUTE_SEEDS, payloadOf, seedPopulatedOrders, seedPopulatedPricing } from './routeFixtures'

/* THE CONTRACT THESE CASES HOLD. Lines go to `POST /app-log` as `{"lines": [{kind, age, ...fields}]}` every
 * 10 s, or by `navigator.sendBeacon` when the page hides. A browser under automation sends nothing unless
 * `window.__bnPressLog` is true before the app loads. A press is a `click`, or a screen's own key. */

sealEveryTest({ store: true })

type Line = { kind: string; age: number } & Record<string, unknown>
type Sent = { how: 'post' | 'beacon'; type: string; text: string }

const bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

/** Records every batch the page posts or hands to `sendBeacon`. Call before the first `goto`. */
async function watch(page: Page, { optedIn = true } = {}) {
  const posts: Sent[] = []
  await page.route(/\/app-log$/, async (route) => {
    posts.push({ how: 'post', type: route.request().headers()['content-type'] ?? '', text: route.request().postData() ?? '' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  await page.addInitScript((on) => {
    const w = window as unknown as { __bnPressLog?: boolean; __beacons: Promise<{ url: string; type: string; text: string }>[] }
    if (on) w.__bnPressLog = true
    w.__beacons = []
    navigator.sendBeacon = (url, data) => {
      const blob = data instanceof Blob ? data : new Blob([String(data ?? '')])
      w.__beacons.push(blob.text().then((text) => ({ url: String(url), type: blob.type, text })))
      return true
    }
  }, optedIn)

  const sent = async (): Promise<Sent[]> => {
    const beacons = await page.evaluate(() => Promise.all((window as unknown as { __beacons: Promise<{ url: string; type: string; text: string }>[] }).__beacons))
    return [...posts, ...beacons.filter((b) => b.url.endsWith('/app-log')).map((b): Sent => ({ how: 'beacon', type: b.type, text: b.text }))]
  }
  const lines = async (): Promise<Line[]> => (await sent()).flatMap((one) => (JSON.parse(one.text) as { lines: Line[] }).lines)
  return { posts, sent, lines }
}

/** The page is hidden, as when the person switches away, then shown again. */
async function hide(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

/** The page goes out of sight and stays loaded, or comes back. `hide` also leaves it (`pagehide`). */
async function visibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((next) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
}

/** Holds Revenue's second read, so a press on Try Again waits until `release`. Answers with the page on that button. */
async function heldPress(page: Page) {
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  let asked = 0
  await page.route(/\/orders$/, async (route) => {
    asked += 1
    if (asked === 1) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: 'planted' } }) })
    await held
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadOf([], [])) })
  })
  await page.goto('/#/revenue')
  const again = page.getByRole('button', { name: 'Try Again' })
  const press = async () => {
    await again.click()
    await expect.poll(() => asked, { message: 'the press asked again' }).toBeGreaterThan(1)
  }
  return { again, press, release: () => release() }
}

/** `#/inventory` with one box of three cards, its first section opened: the walk arrives shut. */
async function openBox(page: Page): Promise<void> {
  await openInventory(page, { boxes: RENGAR_BOXES, cards: RENGAR_CARDS, search: (query) => ({ query, groups: [] }) })
  await page.locator('.browse-sectfold[aria-expanded="false"]').first().click()
  await expect(page.locator('.browse-row').first()).toBeVisible()
}

/** Two frames: one React commit and one paint of what the last act set. */
const frames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** Hides the page until the lines of `kind` satisfy `ready`. Answers them. */
async function flushed(page: Page, log: Awaited<ReturnType<typeof watch>>, kind: string, ready: (got: Line[]) => boolean, why: string): Promise<Line[]> {
  let got: Line[] = []
  await expect
    .poll(async () => {
      await frames(page)
      await hide(page)
      got = (await log.lines()).filter((line) => line.kind === kind)
      return ready(got)
    }, { message: why, timeout: 8_000 })
    .toBe(true)
  return got
}

async function openPlain(page: Page): Promise<void> {
  await page.goto(`/${PLAIN_SCREEN}`)
  await expect(page.locator('.bn-view')).toBeVisible()
  await frames(page)
}

/** Puts `html` at the top of the document, above the app. */
async function plant(page: Page, html: string): Promise<void> {
  await page.evaluate((markup) => {
    const host = document.createElement('div')
    host.id = 't-planted'
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:Canvas'
    host.innerHTML = markup
    document.body.append(host)
  }, html)
}

test('a press logs the control’s name, its screen and how long it took', async ({ page }) => {
  const log = await watch(page)
  await openPlain(page)
  const long = 'Long name '.repeat(20)
  await plant(
    page,
    `<button id="t-aria" aria-label="Aria Name">seen text</button>
     <button id="t-text">Visible Words</button>
     <button id="t-title" title="Title Words" style="width:20px;height:20px"></button>
     <button id="t-bare" class="t7-bare" style="width:20px;height:20px"></button>
     <button id="t-long" aria-label="${long}">x</button>`,
  )
  for (const id of ['t-aria', 't-text', 't-title', 't-bare', 't-long']) await page.locator(`#${id}`).click()
  const presses = await flushed(page, log, 'press', (got) => got.length >= 5, 'five presses reached the log')
  const names = presses.map((line) => String(line.control))
  expect(names.slice(0, 3), 'the aria-label, else the visible text, else the title').toEqual(['Aria Name', 'Visible Words', 'Title Words'])
  expect(names[3], 'with none of those, the tag and the CSS classes').toMatch(/button.*t7-bare/i)
  expect(names[4]?.length, 'a name is 80 characters at most').toBeLessThanOrEqual(80)
  expect(long.startsWith(names[4] ?? 'none')).toBe(true)
  for (const line of presses) {
    expect(line.screen, 'the screen it was on').toBe('gallery')
    for (const field of ['paint', 'done', 'age']) expect(line[field], `${field} is a time in ms`).toEqual(expect.any(Number))
  }
  const beacons = (await log.sent()).filter((one) => one.how === 'beacon')
  expect(beacons.length, 'a hidden page sends what waits, by beacon').toBeGreaterThan(0)
  for (const one of beacons) {
    expect(one.type, 'a beacon of another content type is refused by the browser across origins').toMatch(/^(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data|$)/)
  }
})

test('a browser under automation sends nothing unless a spec turns the log on', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page, { optedIn: false })
  await openPlain(page)
  await plant(page, '<button id="t-press">Quiet Press</button>')
  await page.locator('#t-press').click()
  await page.clock.runFor(30_000)
  await hide(page)
  await frames(page)
  expect(await log.sent()).toEqual([])
})

test('typing logs a field’s value once, on commit, with its keys, and never a password', async ({ page }) => {
  const log = await watch(page)
  await openPlain(page)
  await plant(page, '<input id="t-field" aria-label="Card search"><input id="t-pass" type="password" aria-label="Password"><button id="t-end">End</button>')
  const secret = 'hunterQz'
  await page.locator('#t-pass').click()
  await page.keyboard.type(secret)
  await page.keyboard.press('Enter')
  await page.locator('#t-field').click()
  await page.keyboard.type('Charizard ex')
  await page.keyboard.press('Enter')
  await page.keyboard.type(' 4')
  await page.locator('#t-end').click() // leaves the field: the second commit, on blur
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  const presses = await flushed(page, log, 'press', (got) => JSON.stringify(got).includes('Escape'), 'Escape reached the log')
  const texts = presses.map((line) => JSON.stringify(line))
  expect(texts.filter((t) => t.includes('Charizard ex"')), 'the value, once on Enter').toHaveLength(1)
  expect(texts.filter((t) => t.includes('Charizard ex 4"')), 'the value, once on blur').toHaveLength(1)
  expect(texts.filter((t) => t.includes('"Char')).length, 'and no line for a part of it').toBe(2)
  expect(texts.some((t) => t.includes('Enter')), 'Enter is a press').toBe(true)
  expect(texts.some((t) => t.includes('ArrowDown')), 'an arrow is a press').toBe(true)
  expect(texts.filter((t) => /"control":"[A-Za-z0-9]"/.test(t)), 'no line for a character typed into a field').toEqual([])
  const everything = (await log.sent()).map((one) => one.text).join('\n')
  expect(everything, 'nothing of a password field').not.toContain(secret)
  expect(everything).not.toContain('hunter')
})

test('a press’s done time runs until its request is answered and painted', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  const { again, press: pressAgain, release } = await heldPress(page)
  await pressAgain()
  await page.clock.runFor(3_000)
  release()
  await expect(again).toHaveCount(0)
  await page.clock.runFor(500)
  const presses = await flushed(page, log, 'press', (got) => got.some((l) => l.control === 'Try Again'), 'the Try Again press reached the log')
  const press = presses.find((line) => line.control === 'Try Again')!
  expect(press.done, 'the answer was held for 3 s').toBeGreaterThanOrEqual(3_000)
  expect(press.paint, 'the next frame did not wait for it').toBeLessThan(1_000)
  expect(press.screen).toBe('revenue')
})

const tryAgains = async (log: Awaited<ReturnType<typeof watch>>) => (await log.lines()).filter((line) => line.control === 'Try Again')

test('a hidden page keeps a waiting press, and a page that is left sends it as waiting, then its end', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  const { again, press, release } = await heldPress(page)
  await press()
  await page.clock.runFor(1_000)
  await visibility(page, 'hidden')
  expect(await tryAgains(log), 'a page that is only hidden keeps the press it still waits on').toEqual([])
  await visibility(page, 'visible')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  const left = await tryAgains(log)
  expect(left, 'a page that is left sends it').toHaveLength(1)
  expect(left[0]?.waiting, 'and says how long it has waited').toBeGreaterThanOrEqual(1_000)
  expect(left[0]?.done, 'with no end yet').toBeUndefined()
  await page.clock.runFor(3_000)
  release()
  await expect(again).toHaveCount(0)
  await page.clock.runFor(500)
  const both = await flushed(page, log, 'press', (got) => got.filter((l) => l.control === 'Try Again').length >= 2, 'its end follows as a second line')
  const end = both.filter((line) => line.control === 'Try Again')[1]!
  expect(end.done, 'timed from the press').toBeGreaterThanOrEqual(4_000)
  expect(end.waiting).toBeUndefined()
})

test('a press that waits past a minute is sent as waiting, then again with its done', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  const { again, press, release } = await heldPress(page)
  await press()
  await page.clock.runFor(75_000)
  await expect.poll(async () => (await tryAgains(log)).length, { message: 'it is sent while it waits' }).toBe(1)
  const [open] = await tryAgains(log)
  expect(open?.waiting, 'it says it still waits, and for how long').toBeGreaterThanOrEqual(60_000)
  expect(open?.done).toBeUndefined()
  release()
  await expect(again).toHaveCount(0)
  await page.clock.runFor(11_000)
  await expect.poll(async () => (await tryAgains(log)).length, { message: 'its end follows as a second line' }).toBe(2)
  expect((await tryAgains(log))[1]?.done, 'timed from the press').toBeGreaterThanOrEqual(75_000)
})

test('a queued or debounced write counts from the press, and a much later one does not', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  await openPlain(page)
  await plant(page, '<button id="t-queued">Queued Press</button><button id="t-later">Debounced Press</button><button id="t-past">Past Press</button>')
  // The app's own write line. `__write` queues one write, and `__answer` answers it.
  await page.evaluate(async () => {
    const url = '/src/writeLine.ts'
    const { queueWrite } = (await import(/* @vite-ignore */ url)) as { queueWrite: (run: () => Promise<void>) => unknown }
    const w = window as unknown as { __write: () => void; __answer: () => void }
    w.__write = () => void queueWrite(() => new Promise<void>((done) => (w.__answer = done)))
    document.getElementById('t-queued')!.addEventListener('click', () => w.__write())
  })
  const write = () => page.evaluate(() => (window as unknown as { __write: () => void }).__write())
  const answer = async () => {
    await page.evaluate(() => (window as unknown as { __answer: () => void }).__answer())
    await page.clock.runFor(500)
  }
  await page.locator('#t-queued').click()
  await page.clock.runFor(3_000)
  await answer()
  await page.locator('#t-later').click()
  await page.clock.runFor(3_000)
  await write()
  await page.clock.runFor(2_000)
  await answer()
  await page.locator('#t-past').click()
  await page.clock.runFor(6_000)
  await write()
  await page.clock.runFor(2_000)
  await answer()
  const presses = await flushed(page, log, 'press', (got) => got.length >= 3, 'three presses reached the log')
  const done = (control: string) => presses.find((line) => line.control === control)?.done as number
  expect.soft(done('Queued Press'), 'a write queued by the press holds it open until it answers').toBeGreaterThanOrEqual(3_000)
  expect.soft(done('Debounced Press'), 'a write asked 3 s after the press is still that press’s').toBeGreaterThanOrEqual(5_000)
  expect.soft(done('Past Press'), 'a write asked 6 s after it is not').toBeLessThan(1_000)
})

test('a press on a card row of the box browse carries the card’s position', async ({ page }) => {
  const log = await watch(page)
  await openBox(page)
  await page.locator('.browse-rowline > .browse-row').first().click()
  const rowPress = (line: Line) => String(line.control).includes('Rengar')
  const presses = await flushed(page, log, 'press', (got) => got.some(rowPress), 'the row press reached the log')
  expect(presses.find(rowPress)?.position, 'the row’s card position').toEqual(expect.stringMatching(/^\d+\/\d+$/))
})

test('a route’s own keys are presses, a mapped cap too, and another key is not', async ({ page }) => {
  const log = await watch(page)
  await openBox(page)
  await page.keyboard.press('q')
  await page.keyboard.press('PageDown')
  await page.keyboard.press('u')
  const inventory = await flushed(page, log, 'press', (got) => got.some((l) => l.control === 'u'), 'the own letter reached the log')
  const keys = inventory.map((line) => line.control)
  expect.soft(keys, 'the cap PgDn is the PageDown key').toContain('PageDown')
  expect.soft(keys, 'a key that is not the screen’s own').not.toContain('q')
  await page.goto('/#/capture')
  await expect(page.locator('.bn-view')).toBeVisible()
  await frames(page)
  await page.keyboard.press('Space')
  await flushed(page, log, 'press', (got) => got.some((l) => l.control === 'Space' && l.screen === 'capture'), 'the cap Space is the space bar')
})

/* ---- loads ------------------------------------------------------------------------------ */

/** The screens with a list on them, by `screenKey`, which is also each one's path. Not every route. */
const LIST_SCREENS = ['pricing', 'inventory', 'review', 'orders', 'fulfillment', 'shipping', 'revenue', 'codes', 'slabs', 'capture'] as const

for (const screen of LIST_SCREENS) {
  test(`the ${screen} list logs its load, with its rows and its two times`, async ({ page }) => {
    const log = await watch(page)
    const hash = `#/${screen}`
    await (screen === 'fulfillment' ? seedPopulatedOrders : POPULATED_ROUTE_SEEDS[hash])?.(page)
    await page.goto(`/${hash}`)
    const loads = await flushed(page, log, 'load', (got) => got.some((l) => l.screen === screen), `a load line for ${screen}`)
    const load = loads.find((line) => line.screen === screen)!
    for (const field of ['rows', 'net', 'draw']) {
      expect(load[field], `${field} is a number`).toEqual(expect.any(Number))
      expect(load[field] as number).toBeGreaterThanOrEqual(0)
    }
  })
}

test('a load counts every row, and times the server apart from the drawing', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  await seedPopulatedPricing(page, 40)
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  let asked = false
  await page.route(/\/pipeline\/pricing(\?|$)/, async (route) => {
    asked = true
    await held
    await route.fallback()
  })
  await page.goto('/#/pricing')
  await expect.poll(() => asked, { message: 'the rows were asked for' }).toBe(true)
  await page.clock.runFor(3_000)
  release()
  await expect(page.getByText('Articuno').first()).toBeVisible()
  await page.clock.runFor(500)
  const loads = await flushed(page, log, 'load', (got) => got.some((l) => l.screen === 'pricing'), 'a load line for pricing')
  const load = loads.find((line) => line.screen === 'pricing')!
  expect(load.rows, 'all the rows, not the ones drawn').toBe(42)
  expect(load.net, 'the server held the answer 3 s').toBeGreaterThanOrEqual(3_000)
  expect(load.draw, 'and that is not drawing time').toBeLessThan(3_000)
})

test('a page hidden before the paint gives a load no draw and a press no paint', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  await seedPopulatedPricing(page, 40)
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  let asked = false
  await page.route(/\/pipeline\/pricing(\?|$)/, async (route) => {
    asked = true
    await held
    await route.fallback()
  })
  await page.goto('/#/pricing')
  await expect.poll(() => asked, { message: 'the rows were asked for' }).toBe(true)
  await plant(page, '<button id="t-away">Away Press</button>')
  // The press, and the switch away before its frame.
  await page.evaluate(() => {
    document.getElementById('t-away')!.click()
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(3_000)
  release()
  await expect(page.getByText('Articuno').first()).toBeAttached()
  await page.clock.runFor(30_000)
  await visibility(page, 'visible')
  const loads = await flushed(page, log, 'load', (got) => got.some((l) => l.screen === 'pricing'), 'a load line for pricing')
  const load = loads.find((line) => line.screen === 'pricing')!
  expect(load.net, 'the server’s time is still told').toBeGreaterThanOrEqual(3_000)
  expect.soft(load.draw, 'a hidden page drew nothing').toBeUndefined()
  const press = (await log.lines()).find((line) => line.control === 'Away Press')
  expect.soft(press, 'the press is logged').toBeDefined()
  expect.soft(press?.paint, 'and no frame of it was painted').toBeUndefined()
})

/* ---- slow input and freezes ------------------------------------------------------------- */

test('a keystroke that takes long is a slow input, and a quick one is not', async ({ page }) => {
  const log = await watch(page)
  await openPlain(page)
  await plant(page, '<input id="t-quick" aria-label="Quick field"><input id="t-slow" aria-label="Slow field">')
  await page.evaluate(() => {
    document.getElementById('t-slow')!.addEventListener('keydown', () => {
      const end = performance.now() + 300
      while (performance.now() < end);
    })
  })
  await page.locator('#t-quick').focus()
  await page.keyboard.press('a')
  await frames(page)
  await page.locator('#t-slow').focus()
  await page.keyboard.press('b')
  const slow = await flushed(page, log, 'slow-input', (got) => got.length > 0, 'the slow keystroke reached the log')
  for (const line of slow) {
    expect(line.field, 'the field is named, and the quick one is not there').toBe('Slow field')
    expect(line.screen).toBe('gallery')
    expect(line.ms).toBeGreaterThanOrEqual(200)
  }
})

test('a 300 ms freeze is one line, and a 150 ms one is none', async ({ page }) => {
  const log = await watch(page)
  await openPlain(page)
  await hide(page)
  const freezes = async () => (await log.lines()).filter((line) => line.kind === 'freeze')
  const before = (await freezes()).length
  const stall = (ms: number) =>
    page.evaluate(
      (length) =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => {
            const end = performance.now() + length
            while (performance.now() < end);
            requestAnimationFrame(() => requestAnimationFrame(() => done()))
          }),
        ),
      ms,
    )
  await stall(150)
  await stall(300)
  await flushed(page, log, 'freeze', (got) => got.length > before, 'the long freeze reached the log')
  const got = (await freezes()).slice(before)
  expect(got, 'one freeze, not two').toHaveLength(1)
  expect(got[0]?.ms).toBeGreaterThanOrEqual(200)
  expect(got[0]?.screen).toBe('gallery')
})

test('a browser that cannot report freezes or slow input says so in the tab’s first line', async ({ page }) => {
  const log = await watch(page)
  await page.addInitScript(() => {
    const kept = PerformanceObserver.supportedEntryTypes.filter((t) => !['long-animation-frame', 'longtask', 'event', 'first-input'].includes(t))
    Object.defineProperty(PerformanceObserver, 'supportedEntryTypes', { configurable: true, get: () => kept })
  })
  await openPlain(page)
  await plant(page, '<button id="t-press">A Press</button>')
  await page.locator('#t-press').click()
  await flushed(page, log, 'press', (got) => got.length > 0, 'the press reached the log')
  const first = JSON.stringify((await log.lines())[0])
  expect(first).toMatch(/freeze/i)
  expect(first).toMatch(/slow/i)
})

/* ---- cut text ---------------------------------------------------------------------------- */

test('a cut name, position, value, message, path or stack holds no part of a code-card code', async ({ page }) => {
  const log = await watch(page)
  await openPlain(page)
  // Built from parts, so this file holds no string of the shape.
  const codes = Array.from({ length: 40 }, (_, i) => ['Z9Q', `K${String(i).padStart(3, '0')}`, 'X7T', `M${String(i).padStart(2, '0')}`].join('-'))
  const all = codes.join(' ')
  await plant(page, `<ul id="t-codes" data-position="${all}">${codes.map((code) => `<li>${code}</li>`).join('')}</ul><textarea id="t-area" aria-label="Codes field"></textarea>`)
  await page.evaluate(() => document.getElementById('t-codes')!.click())
  await page.locator('#t-area').fill(all)
  await page.locator('#t-area').blur()
  await page.evaluate((list) => {
    window.history.replaceState(null, '', `#/gallery?${list.join('&')}`)
    const report = (message: string, stack: string) => {
      const fault = new Error(message)
      fault.stack = stack
      reportError(fault)
    }
    report(`cut ${list.join(' ')}`, Array.from({ length: 5 }, () => `    at ${list.join(' ')}`).join('\n'))
    // Wide characters, so that the line passes 2 KB and the longest field is halved.
    const wide = list.map((code) => `${code} ${'漢'.repeat(18)}`).join(' ')
    report(`halved ${wide}`, `    at ${wide}`)
  }, codes)
  const has = (got: Line[], start: string) => got.some((l) => String(l.message).startsWith(start))
  const errors = await flushed(page, log, 'error', (got) => has(got, 'Error: cut') && has(got, 'Error: halved'), 'both errors reached the log')
  const lines = await log.lines()
  const clicked = lines.find((line) => line.kind === 'press' && line.value === undefined)
  const typed = lines.find((line) => line.value !== undefined)
  const cut = errors.find((line) => String(line.message).startsWith('Error: cut'))
  const halved = errors.find((line) => String(line.message).startsWith('Error: halved'))
  expect(String(halved?.stack).length, '(scope) the 2 KB halving ran on the stack').toBeLessThanOrEqual(300)
  const cuts = {
    'the control name': clicked?.control,
    'the position': clicked?.position,
    'the value': typed?.value,
    'the message': cut?.message,
    'the path': cut?.path,
    'the stack': cut?.stack,
    'the halved stack': halved?.stack,
  }
  for (const [what, text] of Object.entries(cuts)) {
    const words = String(text).match(/Z[A-Za-z0-9-]*/g) ?? []
    expect.soft(words.length, `(scope) ${what} holds codes`).toBeGreaterThan(0)
    expect.soft(words.filter((word) => !codes.includes(word)), `${what} holds part of a code`).toEqual([])
  }
})

/* ---- errors ----------------------------------------------------------------------------- */

test('an uncaught error, a rejection and a request with no answer are lines, and a refusal is not', async ({ page }) => {
  const log = await watch(page)
  await pageBuiltFrom(page, () => 'build-t7')
  await serverNames(page, { boot: 'boot-t7', build: 'build-t7' }, SERVER_STATUS)
  let answer: 'refused' | 'none' = 'refused'
  await page.route(/\/orders$/, (route) =>
    answer === 'none'
      ? route.abort()
      : route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'refused_t7', message: 'planted refusal' } }) }),
  )
  await page.goto('/#/revenue')
  await expect(page.getByRole('button', { name: 'Try Again' })).toBeVisible()
  await hide(page)
  const refused = JSON.stringify((await log.lines()).filter((l) => l.kind === 'error'))
  expect(refused, 'a refusal is an answer').not.toContain('/orders')
  answer = 'none'
  await page.getByRole('button', { name: 'Try Again' }).click()
  await page.evaluate(() => {
    setTimeout(() => { // keep: zero delay, thrown outside evaluate
      throw new Error('planted-uncaught')
    }, 0)
    void Promise.reject(new Error('planted-rejection'))
  })
  const has = (got: Line[], text: string) => got.some((l) => JSON.stringify(l).includes(text))
  const errors = await flushed(
    page,
    log,
    'error',
    (got) => has(got, 'planted-uncaught') && has(got, 'planted-rejection') && has(got, '/orders'),
    'the three faults reached the log',
  )
  const uncaught = errors.find((line) => String(line.message).includes('planted-uncaught'))!
  expect(uncaught.stack, 'the top of its stack').toEqual(expect.stringMatching(/\S/))
  expect(uncaught.path, 'where it happened').toEqual(expect.stringMatching(/\S/))
  expect(uncaught.build, 'which build').toBe('build-t7')
  expect(uncaught.screen).toBe('revenue')
})

test('a screen that crashes is a line', async ({ page }) => {
  const log = await watch(page)
  await page.route(/\/orders$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"orders":{}}' }))
  await page.goto('/#/revenue')
  await expect(page.getByRole('heading', { name: 'This screen stopped.' }), '(scope) the planted answer crashes the screen').toBeVisible()
  const errors = await flushed(page, log, 'error', (got) => got.some((l) => l.screen === 'revenue'), 'the crash reached the log')
  expect(String(errors.find((line) => line.screen === 'revenue')!.message)).toMatch(/\S/)
  await page.goto(`/${PLAIN_SCREEN}`)
  await expect(page.getByRole('heading', { name: 'This screen stopped.' })).toHaveCount(0)
})

/* ---- what it costs ---------------------------------------------------------------------- */

test('a runaway keeps 100 errors and counts the other 900', async ({ page }) => {
  const log = await watch(page)
  await openPlain(page)
  await page.evaluate(() => {
    for (let i = 0; i < 1000; i += 1) reportError(new Error(`runaway ${i}`))
  })
  const dropped = await flushed(page, log, 'dropped', (got) => got.length > 0, 'the dropped count reached the log')
  const errors = (await log.lines()).filter((l) => l.kind === 'error' && String(l.message).includes('runaway'))
  expect(errors).toHaveLength(100)
  expect(dropped.reduce((sum, line) => sum + Number(line.dropped), 0)).toBe(900)
})

test('batches go at most 6 a minute, and none when nothing happened', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  await openPlain(page)
  await plant(page, '<button id="t-press">Steady Press</button>')
  await page.clock.runFor(20_000)
  const settled = log.posts.length
  await page.clock.runFor(60_000)
  expect(log.posts.length - settled, 'an idle minute').toBe(0)
  for (let second = 0; second < 60; second += 1) {
    await page.evaluate(() => document.getElementById('t-press')!.click())
    await page.clock.runFor(1_000)
  }
  await expect.poll(() => log.posts.length - settled, { message: 'a minute of presses is sent' }).toBeGreaterThanOrEqual(5)
  expect(log.posts.length - settled).toBeLessThanOrEqual(6)
  const ages = (await log.lines()).filter((l) => l.control === 'Steady Press').map((l) => l.age)
  expect(Math.max(...ages), 'a line waits 10 s at most').toBeLessThanOrEqual(10_100)
  expect(Math.max(...ages), 'and says how long it waited').toBeGreaterThanOrEqual(5_000)
})

test('many lines arrive in parts of 200 lines and 64 KB, and 500 at most are held', async ({ page }) => {
  await page.clock.install()
  const log = await watch(page)
  await openPlain(page)
  await plant(page, `<button id="t-bulk" aria-label="${'Bulk '.repeat(16)}">x</button>`)
  const burst = (presses: number) =>
    page.evaluate((count) => {
      for (let i = 0; i < count; i += 1) document.getElementById('t-bulk')!.click()
    }, presses)
  const arrived = async () => (await log.lines()).filter((l) => String(l.control).startsWith('Bulk')).length
  await burst(500)
  await page.clock.runFor(30_000)
  await expect.poll(arrived, { message: 'all 500 arrive' }).toBe(500)
  await page.evaluate(() => {
    for (let i = 0; i < 60; i += 1) {
      const fault = new Error(`${'long words '.repeat(300)}${i}`)
      fault.stack = `${fault.message}\n${'    at somewhere (planted.ts)\n'.repeat(100)}`
      reportError(fault)
    }
  })
  await page.clock.runFor(30_000)
  await expect.poll(async () => (await log.lines()).filter((l) => l.kind === 'error').length, { message: 'the long errors arrive' }).toBe(60)
  for (const one of await log.sent()) {
    const { lines } = JSON.parse(one.text) as { lines: Line[] }
    expect(lines.length).toBeLessThanOrEqual(200)
    expect(bytes(one.text)).toBeLessThanOrEqual(64 * 1024)
    for (const line of lines) expect(bytes(JSON.stringify(line)), 'a line is 2 KB at most, or the server refuses its batch').toBeLessThanOrEqual(2048)
  }
  await burst(700)
  await page.clock.runFor(60_000)
  const second = (await arrived()) - 500
  expect(second, 'at most 500 lines are held').toBeLessThanOrEqual(500)
  expect(second).toBeGreaterThanOrEqual(400)
})

test('1,000 presses cost under a second, with no request, storage or layout read', async ({ page }) => {
  const log = await watch(page)
  await openPlain(page)
  await plant(page, '<button id="t-fast">Fast Press</button>')
  const cost = await page.evaluate(() => {
    const reads: string[] = []
    const note = (what: string) => {
      if (new Error().stack?.includes('/src/pressLog')) reads.push(what)
    }
    const wrap = (on: object, name: string) => {
      const found = Object.getOwnPropertyDescriptor(on, name)
      if (found?.get) Object.defineProperty(on, name, { ...found, get() { note(name); return found.get!.call(this) } })
      else if (typeof found?.value === 'function') {
        const real = found.value as (...args: unknown[]) => unknown
        Object.defineProperty(on, name, { ...found, value(this: unknown, ...args: unknown[]) { note(name); return real.apply(this, args) } })
      }
    }
    for (const name of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft', 'innerText']) wrap(HTMLElement.prototype, name)
    for (const name of ['getBoundingClientRect', 'getClientRects', 'clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight']) wrap(Element.prototype, name)
    for (const name of ['getItem', 'setItem']) wrap(Storage.prototype, name)
    wrap(window, 'getComputedStyle')
    wrap(window, 'fetch')
    const button = document.getElementById('t-fast')!
    const began = performance.now()
    for (let i = 0; i < 1000; i += 1) button.click()
    return { ms: performance.now() - began, reads: [...new Set(reads)] }
  })
  await flushed(page, log, 'press', (got) => got.some((l) => l.control === 'Fast Press'), 'the presses were logged')
  expect(cost.reads, 'a press reads no layout and no storage, and sends nothing').toEqual([])
  expect(cost.ms).toBeLessThan(1_000)
})
