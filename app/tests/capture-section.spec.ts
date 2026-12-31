// Protects: The Capture section picker fills its row, steps with the bracket keys, sends S with the right section, falls back plainly on a stale pick, and never moves the shutter.
// Governs: D313, D128, D164, D260, D264
import { expect, test, type Locator, type Route } from '@playwright/test'
import { expectRetrySavingFirst, sealEveryTest, unloadPrevented } from './shell'
import { stubMatched } from './routeFixtures'
import { settleFonts } from './fontsReady'
import type { Page } from '@playwright/test'
import type { GameRegistry } from '../src/types'
import { setViewport } from './phoneSwitch'
import { afterPaint, settleMotion } from './motionSettled'
import { connectCanvasCamera, linesSaying } from './canvasCamera'
import { armMotion, CARD, GAP_LUMA, injectScene } from './dispenserRig'

/* SUB-BOX CAPTURE, LANE B — the Capture screen's own section picker
 * (docs/specs/subbox-capture.md §5). Lane A (the store, the server, the harness) is proved by
 * `harness/tests/t7_box_map.py:check_capture_into_section`; this file proves the SCREEN: the
 * picked section fills the Section row, `[`/`]` step it, S sends `after` and moves the pick,
 * a stale pick falls back with a plain sentence, and D313 holds (a pick or an S never moves
 * the shutter below it).
 *
 * THE CAMERA IS A CANVAS, exactly as `capture-undo.spec.ts` does it — `useCamera` needs to
 * reach `ready`, which is what the shutter gates on, and nothing here can be a real device.
 */

const GAMES: GameRegistry = {
  default: 'pokemon',
  products: [],
  product_game: 'pokemon_code',
  games: [
    {
      key: 'pokemon',
      display: 'Pokémon',
      product_line: 'Pokemon',
      rarities: ['Common', 'Uncommon', 'Rare'],
      finishes: ['normal', 'holo', 'reverse_holo'],
      condition_by_finish: {
        normal: 'Near Mint',
        holo: 'Near Mint Holofoil',
        reverse_holo: 'Near Mint Reverse Holofoil',
      },
      finish_by_rarity: {
        Common: ['normal'],
        Uncommon: ['normal', 'reverse_holo'],
        Rare: ['normal', 'holo', 'reverse_holo'],
      },
      located: true,
      join_key: 'number_over_printed_total',
      prompt: 'pokemon',
      crop_bands: ['title', 'number'],
      card_aspect: 0.716,
      unverified: false,
      catalogued: true,
    },
  ],
}

type Span = {
  section: number
  start: number
  end: number | null
  count: number
  name: string | null
  div: string
}

/** THREE SECTIONS: 1 (cards 1-5), 2 (cards 6-10), 3 (empty, from card 11). Section 1's own
 *  div is "1" (the box's front, `store/master.py:front_of_box`); section 2's is "6", the key
 *  D260 gives its own first card; section 3's is "11". */
function threeSections(): Span[] {
  return [
    { section: 1, start: 1, end: 5, count: 5, name: null, div: '1' },
    { section: 2, start: 6, end: 10, count: 5, name: 'Rares', div: '6' },
    { section: 3, start: 11, end: null, count: 0, name: null, div: '11' },
  ]
}

/** Box 5 with `counts[i]` cards in section i + 1. Each section's divider is keyed as `threeSections` keys it:
 *  "1" at the front, then the card number that starts the section. Section 2 keeps the name "Rares". */
function sectionsHolding(counts: readonly number[]): Span[] {
  let start = 1
  return counts.map((count, i) => {
    const span: Span = {
      section: i + 1,
      start,
      end: i === counts.length - 1 ? null : start + count - 1,
      count,
      name: i === 1 ? 'Rares' : null,
      div: i === 0 ? '1' : String(start),
    }
    start += count
    return span
  })
}

const BOX = {
  box: 5,
  bid: 15,
  name: 'Sub-box test',
  sections: [1, 6, 11],
  state: 'open',
  capacity: null,
  fill: 10,
  next_index: 11,
  cards: 10,
  sold: 0,
  retired: 0,
  listed: 0,
  on_hand: 10,
  sections_detail: threeSections(),
  layout_token: 'tok1',
}

/** Box 6, the second drawer the leave-box cases move to. `undeclared`: three cards and no
 *  dividers, so one implicit section. `empty-last`: a divider at card 4 that no card is behind,
 *  the state S leaves. */
function sixRow(state: 'undeclared' | 'empty-last') {
  const detail: Span[] =
    state === 'undeclared'
      ? [{ section: 1, start: 1, end: null, count: 3, name: null, div: '1' }]
      : [
          { section: 1, start: 1, end: 3, count: 3, name: null, div: '1' },
          { section: 2, start: 4, end: null, count: 0, name: null, div: '4' },
        ]
  return {
    box: 6,
    bid: 16,
    name: 'Second drawer',
    sections: state === 'undeclared' ? [] : [1, 4],
    state: 'open',
    capacity: null,
    fill: 3,
    next_index: 4,
    cards: 3,
    sold: 0,
    retired: 0,
    listed: 0,
    on_hand: 3,
    sections_detail: detail,
    layout_token: state === 'undeclared' ? 'six1' : 'six2',
  }
}

/** Box 5's three sections with the last one named: a named empty section is the operator's own. */
function lastNamed(name: string): Span[] {
  return threeSections().map((s) => (s.section === 3 ? { ...s, name } : s))
}

/** The same sections with no name on any, or with "Rares" on section `at`. */
const namedAt = (spans: Span[], at?: number): Span[] => spans.map((s) => ({ ...s, name: s.section === at ? 'Rares' : null }))

/** The bracket-free way to change box on this screen: `b`, the number, Enter. */
async function pickBox(page: Page, box: number): Promise<void> {
  await page.keyboard.press('b')
  await page.keyboard.type(String(box))
  await page.keyboard.press('Enter')
}

async function open(
  page: Page,
  options: {
    spans?: Span[]
    boxes?: readonly unknown[]
    holdSweep?: boolean
    bare?: boolean
    sectionBumpsToken?: boolean
    /** Lists box 6 in `GET /boxes`, in this state, for the leave-box cases. */
    six?: 'undeclared' | 'empty-last'
    /** Answers every divider DELETE with 409 `divider_built_on`, as the store does for a divider
     *  a card was ever behind. */
    closeRefusal?: boolean
    /** Holds the first frame grab of a capture (`createImageBitmap`, the first await of
     *  `doCapture`) until `releaseGrab` is called. `grabHeld` says whether it is holding. */
    holdGrab?: boolean
    /** Holds the grab of the Nth capture of this page (1-based) instead of the first. */
    holdGrabAt?: number
  } = {},
): Promise<{
  opens: { box: string; after?: string }[]
  closes: { box: string; div?: string; leaving?: string }[]
  /** The background reader's switch: the bodies `PUT /pipeline/match/sweep` carried, and the
   *  release for its `GET`, which is held from the first request when `holdSweep` is set. */
  sweepPuts: unknown[]
  releaseSweep: () => void
  /** Simulates a re-space this browser never saw — another device's own S or capture.
   *  The next aim at this box that carries the OLD token is refused `section_gone`, exactly
   *  as a real one would be (subbox-capture.md 1). */
  bumpToken: () => void
  /** With `holdGrab`: whether the held grab has begun, and the release that lets it go on. */
  grabHeld: () => Promise<boolean>
  releaseGrab: () => Promise<void>
  /** The next capture re-spaces the box, as the store does when a section is full: every divider key and
   *  the token move, and the answer names the card's section under them. */
  respaceOnCapture: () => void
  /** From here every `GET /boxes` waits, or the next `only` of them. Each one carries the box as it was when it was ASKED, so a read
   *  released late is an old list. The returned releases are in the order asked: `true` answers a 500. */
  holdReads: (only?: number) => ((fail?: boolean) => Promise<void>)[]
  /** Another device takes the divider keyed `div` out: every later `GET /boxes` is without that section. */
  removeSection: (div: string) => void
  /** Another window changes the dividers: the store holds `next` from here, under a new layout token. */
  otherWindow: (next: Span[]) => void
  /** Another device feeds a card into the section keyed `div`. The dividers and the token stay. */
  otherDeviceCard: (div: string) => void
}> {
  let releaseSweep: () => void = () => undefined
  const sweepGate = options.holdSweep === true ? new Promise<void>((resolve) => (releaseSweep = resolve)) : null
  let sweepOn = false
  const wire: {
    opens: { box: string; after?: string }[]
    closes: { box: string; div?: string; leaving?: string }[]
    sweepPuts: unknown[]
    releaseSweep: () => void
    bumpToken: () => void
    grabHeld: () => Promise<boolean>
    releaseGrab: () => Promise<void>
    respaceOnCapture: () => void
    holdReads: (only?: number) => ((fail?: boolean) => Promise<void>)[]
    removeSection: (div: string) => void
    otherWindow: (next: Span[]) => void
    otherDeviceCard: (div: string) => void
  } = {
    otherWindow: (next) => {
      spans = next
      token = `tok${++tokenGen}`
    },
    otherDeviceCard: (div) => {
      spans = spans.map((s) => (s.div === div ? { ...s, count: s.count + 1 } : s))
    },
    removeSection: (div) => {
      spans = spans.filter((s) => s.div !== div)
    },
    respaceOnCapture: () => {
      respace = true
    },
    holdReads: (only = Infinity) => {
      holdLimit = only
      return (heldReads = [])
    },
    opens: [],
    closes: [],
    sweepPuts: [],
    releaseSweep: () => releaseSweep(),
    bumpToken: () => {
      token = `tok${++tokenGen}`
    },
    grabHeld: () =>
      page.evaluate(() => (window as unknown as { __grab?: { held: boolean } }).__grab?.held === true),
    releaseGrab: () =>
      page.evaluate(() => (window as unknown as { __grab?: { release: () => void } }).__grab?.release()),
  }
  let spans = options.spans ?? threeSections()
  // The box's card totals come from its sections, so a fixture with 13 cards in its last section reads as one.
  const held = spans.reduce((n, s) => n + s.count, 0)
  let tokenGen = 1
  let token = 'tok1'
  let respace = false
  let respaced = false
  let heldReads: ((fail?: boolean) => Promise<void>)[] | null = null
  let holdLimit = Infinity
  let six: 'undeclared' | 'empty-last' | null = options.six ?? null

  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const context = canvas.getContext('2d')
    if (context !== null) {
      context.fillStyle = 'rgb(180,180,180)'
      context.fillRect(0, 0, 640, 360)
    }
    const stream = canvas.captureStream(30)
    const media = navigator.mediaDevices as unknown as {
      enumerateDevices: () => Promise<unknown[]>
      getUserMedia: () => Promise<MediaStream>
    }
    media.enumerateDevices = async () => [
      { deviceId: 'canvas', kind: 'videoinput', label: 'Canvas Cam Link', groupId: 'g' },
    ]
    media.getUserMedia = async () => stream
  })

  // THE FIRST FRAME GRAB, HELD ON REQUEST. `doCapture` awaits `camera.grabFrameJpeg()` before it
  // counts a save out, and the grab's first await is `createImageBitmap(video)` (useCamera.ts).
  // Wrapping it here holds that await without touching the camera: the first capture waits for
  // `releaseGrab`, and every later one passes straight through. Only a call whose source is the video
  // counts, so a capture is counted once however many bitmaps its encode makes.
  const holdAt = options.holdGrabAt ?? (options.holdGrab === true ? 1 : 0)
  if (holdAt > 0) {
    await page.addInitScript((nth: number) => {
      const real = window.createImageBitmap.bind(window)
      const grab: { held: boolean; release: () => void } = { held: false, release: () => undefined }
      ;(window as unknown as { __grab: typeof grab }).__grab = grab
      let calls = 0
      window.createImageBitmap = (async (...args: Parameters<typeof real>) => {
        if (args[0] instanceof HTMLVideoElement) calls += 1
        if (args[0] instanceof HTMLVideoElement && calls === nth) {
          grab.held = true
          await new Promise<void>((resolve) => {
            grab.release = resolve
          })
        }
        return real(...args)
      }) as typeof window.createImageBitmap
    }, holdAt)
  }

  await page.route(/\/games$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GAMES) }),
  )
  await page.route(/\/status$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cards: 0, next_index: { '5': held + 1 } }),
    }),
  )
  const boxRow = () => ({
    ...BOX,
    cards: held,
    fill: held,
    on_hand: held,
    next_index: held + 1,
    sections_detail: spans,
    layout_token: token,
  })
  await page.route(/\/boxes$/, async (route) => {
    const body = JSON.stringify({ boxes: options.boxes ?? [boxRow(), ...(six === null ? [] : [sixRow(six)])] })
    let fail = false
    if (heldReads !== null && heldReads.length < holdLimit && route.request().method() === 'GET') {
      let go!: (failed: boolean) => void
      const gate = new Promise<boolean>((resolve) => (go = resolve))
      heldReads.push(async (failed = false) => {
        const done = page.waitForEvent('requestfinished', (r) => r === route.request())
        go(failed)
        await done
        await afterPaint(page)
      })
      fail = await gate
    }
    return route.fulfill(
      fail
        ? { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }) }
        : { status: 200, contentType: 'application/json', body },
    )
  })
  await page.route(/\/pipeline\/match\/sweep$/, async (route) => {
    const request = route.request()
    if (request.method() === 'PUT') {
      const asked = request.postDataJSON() as { on: boolean }
      wire.sweepPuts.push(asked)
      sweepOn = asked.on
    } else if (sweepGate !== null) await sweepGate
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ on: sweepOn, running: sweepOn, matched: 0 }),
    })
  })
  await page.route(/\/capture\/sitting$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ open: true, gap_minutes: 30, cards: [] }),
    }),
  )

  let nextIndex = held + 1
  await page.route(/\/capture$/, (route) => {
    const asked = route.request().postDataJSON() as { section?: string; layout_token?: string }
    // Whatever section the request named, or the last one — read here, never composed
    // twice (subbox-capture.md 1, "never compose a divider key").
    const named = asked.section
    // THE RE-SPACE GUARD (subbox-capture.md 1, the Opus review's first finding): a token
    // that no longer matches the box's own refuses exactly like a key the box does not have,
    // whether or not the key itself would still resolve to a real section.
    const target =
      named === undefined
        ? spans[spans.length - 1]!
        : asked.layout_token !== token
          ? undefined
          : spans.find((s) => s.div === named)
    if (target === undefined) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'section_gone', message: 'That section is gone. Read the box again.' } }),
      })
    }
    // ALLOCATED ONLY ON A SUCCESS — a refused aim burns no index (the wire contract's own
    // promise), and a mismatch test that retried after Keep would otherwise skip one.
    const index = nextIndex
    nextIndex += 1
    spans = spans.map((s) => (s.section === target.section ? { ...s, count: s.count + 1 } : s))
    let spaced: { layout_token: string; section_div: string } | null = null
    if (respace) {
      respace = false
      respaced = true
      spans = spans.map((s) => ({ ...s, div: `${s.div}r` }))
      token = `tok${++tokenGen}`
      spaced = { layout_token: token, section_div: `${target.div}r` }
    }
    // Once the box is spaced anew, each answer says where its card is, as the store's `place` does.
    // `slot` is counted through the box and `card` within the section (D58, D260): `target` is the section before this card.
    const counted = target.count + 1
    const where = respaced ? { section: target.section, section_name: target.name, slot: target.start + target.count, card: counted } : {}
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 5,
        index,
        key: `5/${index}`,
        label: `Box 5, Section ${target.section}, Card ${target.start + target.count}`,
        section: target.section,
        card: target.start + target.count,
        section_div: spaced?.section_div ?? target.div,
        ...(spaced === null ? {} : { layout_token: spaced.layout_token }),
        new_box: false,
        created: true,
        photo: `/tmp/5-${index}.jpg`,
        capture_id: null,
        place: { box_total: 11, located: true, label: `Box 5, Section ${target.section}, Card ${target.start + target.count}`, ...where },
      }),
    })
  })

  await page.route(/\/boxes\/\d+\/sections/, (route) => {
    const method = route.request().method()
    const url = new URL(route.request().url())
    const boxNo = Number(url.pathname.split('/')[2])
    if (method === 'DELETE') {
      const div = url.searchParams.get('div') ?? undefined
      wire.closes.push({ box: String(boxNo), div, leaving: url.searchParams.get('leaving') ?? undefined })
      // THE SERVER'S REFUSAL: it keeps the divider and says why. The screen keeps its section
      // and shows nothing.
      if (options.closeRefusal === true)
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'divider_built_on', message: 'The divider stays. Edit the dividers instead.' } }),
        })
      if (boxNo === 6) {
        six = 'undeclared'
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sixRow('undeclared')) })
      }
      // The sections after a closed one count one down, as the store numbers them.
      spans = spans.filter((s) => s.div !== div).map((s, i) => ({ ...s, section: i + 1 }))
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(boxRow()),
      })
    }
    if (method !== 'POST') return route.fallback()
    const body = route.request().postDataJSON() as { after?: string; layout_token?: string }
    wire.opens.push({ box: String(boxNo), after: body.after })
    if (boxNo === 6) {
      // S on the undeclared box writes its one divider at card 4.
      six = 'empty-last'
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sixRow('empty-last')) })
    }
    // A real server refuses an S aimed with a token the box has moved past.
    if (options.sectionBumpsToken === true && body.after !== undefined && body.layout_token !== token)
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'section_gone', message: 'That section is gone. Read the box again.' } }) })
    const afterOrdinal = body.after === undefined ? spans.length : (spans.find((s) => s.div === body.after)?.section ?? spans.length)
    const next: Span[] = []
    for (const s of spans) {
      if (s.section <= afterOrdinal) {
        next.push(s)
        continue
      }
      next.push({ ...s, section: s.section + 1 })
    }
    // The new divider's own key: the card number right after the picked section's last one —
    // a whole number while there is room, exactly `section_tail_key`'s own rule. A divider
    // inserted right where an already-empty later section starts lands on that section's OWN
    // number — divs are opaque strings (subbox-capture.md 1), never required to be numerically
    // distinct, so a real server would still hand back two different strings for two different
    // sections. This mock's `-2`/`-3`/… suffix is that same "make it distinct" step, nothing
    // this fixture would otherwise need to model.
    const picked = next.find((s) => s.section === afterOrdinal)!
    const wanted = String(picked.start + picked.count)
    const newDiv = next.some((s) => s.div === wanted) ? `${wanted}-${afterOrdinal}` : wanted
    next.push({ section: afterOrdinal + 1, start: picked.start + picked.count, end: null, count: 0, name: null, div: newDiv })
    next.sort((a, b) => a.section - b.section)
    spans = next
    // A real server re-spaces the box on S: the layout token changes with the new divider.
    if (options.sectionBumpsToken === true) token = `tok${++tokenGen}`
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(boxRow()) })
  })

  await page.route(/\/photo\/\d+\/\d+/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/gif',
      body: Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'),
    }),
  )

  await page.goto('/#/capture')
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  if (options.bare === true) return wire

  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({
      timeout: 1_000,
    })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  await connectCanvasCamera(page)

  return wire
}

function sectionRow(page: Page) {
  return page.locator('.capture-section-slot .capture-row').first()
}

/** The card number a place gives, counted within its section (D260). */
const cardN = (n: number) => new RegExp(`\\bcard ${n}(?!\\d)`, 'i')
const headerNext = (page: Page) =>
  page.locator('.capture-odo .bn-stat').filter({ hasText: /next/i }).locator('.bn-stat-value')

/** While a stop asks which section to use, the Section row shows the section that stands now, asks no second
 *  question and draws no next number. */
async function expectRowUnderStop(page: Page, stands: string): Promise<void> {
  await expect.soft(sectionRow(page), 'the Section row asks the question a second time').not.toContainText('Choose a section')
  await expect.soft(sectionRow(page), 'the Section row does not show the section that stands now').toContainText(stands)
  await expect.soft(sectionRow(page), 'the Section row does not read the next card as unknown').toContainText('next card ?')
  await expect.soft(sectionRow(page), 'the Section row draws a next card number').not.toContainText(/next card \d/)
}

/** Every capture POST this page sends, in order. Registered before the press under test, so a
 *  capture that goes out is seen, and the array stays empty when none does. */
function capturePosts(page: Page): unknown[] {
  const posts: unknown[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/capture$/.test(r.url())) posts.push(r.postDataJSON())
  })
  return posts
}

/** Box 5 with section 2 (Rares) picked, then the sitting ends with the page still open. Nothing
 *  navigates after this, so only Capture's own live check can see that the pick has expired. */
async function pickRaresThenExpire(page: Page, options: { holdGrab?: boolean } = {}) {
  await page.clock.install()
  const wire = await open(page, options)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  await expect(sectionRow(page)).toContainText('Rares')
  await page.clock.runFor(31 * 60_000)
  return wire
}

/** Document-relative, never `boundingBox()` — D313's own measure (`capture-undo.spec.ts`
 *  carries the argument: viewport coordinates move with the scroll a field's opening causes,
 *  document coordinates do not). */
async function place(page: Page, selector: string): Promise<{ top: number; height: number }> {
  return page.locator(selector).evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { top: Math.round(rect.top + window.scrollY), height: Math.round(rect.height) }
  })
}

/** The sizes a dropped-pick warning must fit at: 1280 and 1440, the desktop widths, and 820, the
 *  tablet width the Section row is cut for. */
const WARNING_SIZES = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 820, height: 1180 },
] as const

/** A dropped-pick warning takes the Section row's second line, so it may cover nothing the
 *  operator presses and may not run past its own box. The points are a grid over the Capture
 *  button's middle three columns and its top, middle and bottom rows, inset 3px: the corners
 *  stay out, because a rounded border can hand a corner hit to the parent. */
async function expectWarningClearOfCapture(page: Page, sentence: string): Promise<void> {
  const at = `at ${page.viewportSize()?.width}px`
  const warning = page.locator('.capture-refused').filter({ hasText: sentence })
  await expect(warning, `"${sentence}" is not shown ${at}`).toBeVisible()
  const capture = page.getByRole('button', { name: 'Capture', exact: true })
  await expect(capture).toBeVisible()
  await capture.scrollIntoViewIfNeeded()

  const hits = await capture.evaluate((btn) => {
    const r = btn.getBoundingClientRect()
    const out: string[] = []
    for (const y of [r.top + 3, r.top + r.height / 2, r.bottom - 3]) {
      for (const f of [0.25, 0.5, 0.75]) {
        const hit = document.elementFromPoint(r.left + r.width * f, y)
        out.push(
          hit === null
            ? 'nothing'
            : btn.contains(hit)
              ? 'Capture'
              : `${hit.tagName.toLowerCase()}.${hit.getAttribute('class') ?? ''}`,
        )
      }
    }
    return out
  })
  expect(
    hits.filter((hit) => hit !== 'Capture'),
    `a point on the Capture button hits something else ${at}`,
  ).toEqual([])

  const fit = await warning.evaluate((el) => ({ box: el.clientWidth, text: el.scrollWidth }))
  expect(fit.box, `the warning has no box to measure ${at}`).toBeGreaterThan(0)
  expect(fit.text, `the warning runs past its own box ${at}`).toBeLessThanOrEqual(fit.box)
}

/* LEAVING A BOX (D010, "Leaving a box drops an empty last section no card was ever in"). The
 * drop fires only when Capture changes box, through the DELETE that U uses, with `leaving=1`.
 * Each case reads `wire.closes` as a whole array: a DELETE that fired early would sit in front
 * of the expected one, so an exact array also proves that nothing else fired. The server is the
 * one that decides whether a divider goes (a card ever behind it keeps it); the screen only asks.
 */

test('leaving a box drops an empty last section no card was ever in, and says S there puts it back', async ({ page }) => {
  const wire = await open(page, { six: 'undeclared' })
  // A DIVIDER FROM AN EARLIER SITTING: the empty section is in the store, not in this screen's
  // memory, so the drop cannot come from something this sitting did.
  await page.reload()
  // The restored box is on screen before `b` is pressed, so the key reaches the box picker.
  await expect(page.locator('.capture-box-val')).toContainText('Sub-box test')
  await pickBox(page, 6)
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '11', leaving: '1' }])
  // The note names the box by its name. A box number is never shown on this screen.
  const note = page.locator('.capture-section-note')
  await expect(note).toContainText('Sub-box test')
  await expect(note).toContainText('Press Section there to put it back')
})

test('leaving a box whose new last section is empty too does not say S there puts it back', async ({ page }) => {
  // Sales emptied box 5's section 2, so once section 3 goes, section 2 is the last and empty.
  // S refuses on an empty last section, so the note must not promise it.
  const spans: Span[] = [
    { section: 1, start: 1, end: 5, count: 5, name: null, div: '1' },
    { section: 2, start: 6, end: 10, count: 0, name: null, div: '6' },
    { section: 3, start: 11, end: null, count: 0, name: null, div: '11' },
  ]
  const wire = await open(page, { spans, six: 'undeclared' })
  const answered = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/boxes\/5\/sections/.test(r.url()))
  await pickBox(page, 6)
  await answered
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '11', leaving: '1' }])
  const note = page.locator('.capture-section-note')
  await expect(note).toContainText('Sub-box test')
  await afterPaint(page)
  await expect(note).not.toContainText('Press Section there to put it back')
})

test('leaving a box keeps a named last section, and drops an unnamed one', async ({ page }) => {
  const wire = await open(page, { spans: lastNamed('Overflow'), six: 'empty-last' })
  // Box 5's last section is named, so leaving it sends nothing. Box 6's is not, so leaving
  // it sends one DELETE, and that is the only one in the array.
  await pickBox(page, 6)
  await pickBox(page, 5)
  await expect.poll(() => wire.closes).toEqual([{ box: '6', div: '4', leaving: '1' }])
})

test('leaving a box keeps the section when the server answers 409, and shows no error', async ({ page }) => {
  const wire = await open(page, { closeRefusal: true, six: 'undeclared' })
  const answered = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/boxes\/5\/sections/.test(r.url()))
  await pickBox(page, 6)
  // The assert below runs after the 409 has come back, so an error shown for it would be on screen.
  await answered
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '11', leaving: '1' }])
  await afterPaint(page)
  await expect(page.locator('.capture-refused')).toHaveCount(0)
  // The section is still there when the operator returns to box 5.
  await pickBox(page, 5)
  await sectionRow(page).click()
  await expect(page.locator('.capture-opt').filter({ hasText: /Section 3 of 3/ })).toBeVisible()
})

test('leaving a box after Clear and Undo: Clear sends no DELETE, the box change after Undo does', async ({ page }) => {
  const wire = await open(page, { six: 'undeclared' })
  const clear = page.getByRole('button', { name: 'Clear' })
  await expect(clear).toBeEnabled()
  await clear.click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()
  const receipt = page.locator('.bn-toast').filter({ hasText: 'Setup cleared' })
  await expect(receipt).toBeVisible()
  // At rest before the press. A press on a moving button is retried with a page scroll, and this toast, anchored to
  // the last-capture photo, reports its old position until the next frame: the click then lands where it was.
  await settleMotion(page)
  await receipt.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.capture-box-val')).toContainText('Sub-box test')
  await pickBox(page, 6)
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '11', leaving: '1' }])
})

test('leaving a box after S on an undeclared box takes the S divider back, and the box holds no declared section', async ({ page }) => {
  // Box 5's last section is named, so leaving box 5 sends nothing and only box 6's divider goes.
  const wire = await open(page, { spans: lastNamed('Overflow'), six: 'undeclared' })
  const posts: { section?: string }[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/capture$/.test(r.url())) posts.push(r.postDataJSON() as { section?: string })
  })
  await pickBox(page, 6)
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens).toEqual([{ box: '6' }])
  await expect(sectionRow(page)).toContainText('Section 2 of 2')
  await pickBox(page, 5)
  await expect.poll(() => wire.closes).toEqual([{ box: '6', div: '4', leaving: '1' }])
  // Back on box 6, nothing is declared any more, so a capture names no section.
  await pickBox(page, 6)
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]?.section).toBeUndefined()
})

// Box 5 with four sections, where the operator picks `section` and then leaves the box for box 6.
// The last section (4) is empty and goes, so the note must not promise S for the picked section.
async function leaveWithSectionPicked(page: Page, section: 1 | 2): Promise<void> {
  const spans: Span[] = [
    { section: 1, start: 1, end: 5, count: 5, name: null, div: '1' },
    { section: 2, start: 6, end: 10, count: 0, name: null, div: '6' },
    { section: 3, start: 11, end: 12, count: 2, name: null, div: '11' },
    { section: 4, start: 13, end: null, count: 0, name: null, div: '13' },
  ]
  const wire = await open(page, { spans, six: 'undeclared' })
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: new RegExp(`Section ${section} of 4`) }).click()
  await expect(sectionRow(page)).toContainText(`Section ${section} of 4`)
  const answered = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/boxes\/5\/sections/.test(r.url()))
  await pickBox(page, 6)
  await answered
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '13', leaving: '1' }])
  const note = page.locator('.capture-section-note')
  await expect(note).toContainText('Sub-box test')
  await afterPaint(page)
  await expect(note).not.toContainText('Press Section there to put it back')
  // The pick is still good: it stays the same section of the three that remain.
  await pickBox(page, 5)
  await expect(sectionRow(page)).toContainText(`Section ${section} of 3`)
}

test('leaving a box whose last section goes, with an empty middle section picked, does not say S there puts it back', async ({
  page,
}) => {
  // Box 5's section 2 is empty, between sections that hold cards, and the operator picked it.
  // S after an empty section refuses (`SectionEmpty`), so the pick must not make the note promise
  // S. Section 3 still holds cards once section 4 goes, so the note's last-section check alone
  // would say S works there, and it does not.
  await leaveWithSectionPicked(page, 2)
})

test('leaving a box whose last section goes, with a filled earlier section picked, does not say S there puts it back', async ({
  page,
}) => {
  // Box 5's section 1 holds five cards and is the one the operator picked. It is filled, so the
  // note's check on the picked section is the empty-section check, not the pick's own count.
  await leaveWithSectionPicked(page, 1)
})

// Leaving box 5 for box 6 sends the DELETE, and the test holds it. Then the screen moves to `to`
// (box `to` shows the name `shown`) before the held answer lands. `extra` adds that box to the list.
// A null `to` picks no second box, so no later box change holds the removal note back.
// `meanwhile` acts on that screen while the answer is still held.
async function changeWhileDeleteInFlight(
  page: Page,
  extra: object[],
  to: number | null,
  shown: string,
  meanwhile: () => Promise<void> = async () => undefined,
): Promise<void> {
  const wire = await open(page, { boxes: [BOX, sixRow('undeclared'), ...extra], six: 'undeclared' })
  let markInFlight: () => void = () => undefined
  const inFlight = new Promise<void>((resolve) => {
    markInFlight = resolve
  })
  let releaseAnswer: () => void = () => undefined
  const release = new Promise<void>((resolve) => {
    releaseAnswer = resolve
  })
  await page.route(/\/boxes\/5\/sections/, async (route: Route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    markInFlight()
    await release
    // The route `open()` registered answers it, and records the request.
    return route.fallback()
  })
  await pickBox(page, 6)
  await inFlight
  if (to !== null) await pickBox(page, to)
  await expect(page.locator('.capture-box-val')).toContainText(shown)
  await meanwhile()
  const answered = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/boxes\/5\/sections/.test(r.url()))
  releaseAnswer()
  await answered
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '11', leaving: '1' }])
  await afterPaint(page)
  await expect(page.locator('.capture-section-note')).not.toContainText('Removed empty')
}

test('a second box change while the divider DELETE is in flight does not show the first box\'s removal note on the new box', async ({
  page,
}) => {
  // Box 2 is the second change, so the note that the held answer brings belongs to box 5, which
  // is no longer on screen.
  const second = { ...sixRow('undeclared'), box: 2, bid: 12, name: 'SV commons' }
  await changeWhileDeleteInFlight(page, [second], 2, 'SV commons')
})

test('a change to box 6 and back to box 5 while the divider DELETE is in flight shows no late removal note', async ({
  page,
}) => {
  // The screen is back on box 5, the box that is leaving, when the held answer lands. A note
  // that the answer brings must not show on it.
  await changeWhileDeleteInFlight(page, [], 5, 'Sub-box test')
})

test('an S on the new box keeps its note when the divider DELETE of the box left answers after it', async ({ page }) => {
  // Box 6 is picked once, so only the S's own note can hold the removal note back.
  await changeWhileDeleteInFlight(page, [], null, 'Second drawer', async () => {
    await page.keyboard.press('s')
    await expect(page.locator('.capture-section-note')).toContainText('from card')
  })
  await expect(page.locator('.capture-section-note'), 'the late removal answer took the place of the S note').toContainText('from card')
})

test('a box pick while the frame is still being grabbed sends no leaving DELETE', async ({ page }) => {
  // Box 5 ends with an empty section no card is behind, the one a leave would drop. The capture
  // in flight is the card that may land in it, so the leave must wait for that card, not run now.
  const wire = await open(page, { six: 'undeclared', holdGrab: true })
  await page.keyboard.press('c')
  await expect.poll(() => wire.grabHeld()).toBe(true)
  await pickBox(page, 6)
  // Scope: the pick took effect while the grab was held, so the box really changed under the capture.
  await expect(page.locator('.capture-box-val')).toContainText('Second drawer')
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/capture$/.test(r.url()))
  await wire.releaseGrab()
  await saved
  await afterPaint(page)
  expect(wire.closes, 'a box pick during the frame grab sends no leaving DELETE').toEqual([])
})

test('Clear setup removes a removal note already on screen', async ({ page }) => {
  const wire = await open(page, { six: 'undeclared' })
  const answered = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/boxes\/5\/sections/.test(r.url()))
  await pickBox(page, 6)
  await answered
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '11', leaving: '1' }])
  // Scope: the note is on screen before Clear is pressed, so a note gone afterwards is Clear's doing.
  const note = page.locator('.capture-section-note')
  await expect(note).toContainText('Removed empty')
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()
  await expect(page.locator('.bn-toast').filter({ hasText: 'Setup cleared' })).toBeVisible()
  await afterPaint(page)
  expect(await note.innerText(), 'Clear setup takes the removal note off the screen').not.toContain('Removed empty')
})

sealEveryTest()

test('the Section row names the pick, its count and where it physically goes', async ({ page }) => {
  await open(page)

  // The default is the last section — nothing picked yet. It is empty, so its next card is its first (D260).
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
  await expect(sectionRow(page)).toContainText(cardN(1))

  // Open the list and pick section 2 — its own count and name are on the row.
  await sectionRow(page).click()
  await expect(page.locator('.capture-opt').filter({ hasText: 'Rares' })).toContainText('5 cards')
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await expect(sectionRow(page)).toContainText('Rares')
  await expect(sectionRow(page)).toContainText(cardN(6))
  await expect(sectionRow(page), 'a number counted through the box is shown as a card number').not.toContainText(cardN(11))
  // Every place that shows the next number shows the section's own, and says which section.
  await expect(headerNext(page), 'the header counts through the box').toHaveText(/(^|\D)6$/)
  await expect(page.locator('.capture-box-slot'), 'the Box row counts through the box').toContainText(cardN(6))
  await expect(page.locator('.capture-box-slot'), 'the Box row gives a card number with no section').toContainText(/section 2(?!\d)/i)
  await expect(page.locator('.capture-odo'), 'the header gives a card number with no section').toContainText(/section 2(?!\d)/i)
  // NOT THE LAST SECTION: the row says where the card physically goes. Cut from "behind the
  // section N divider" (owner: "over verbiage", it truncated at 390) to "before section N".
  await expect(sectionRow(page)).toContainText('before section 3')
})

/* A card removed after S leaves its place counted: the store's start for the empty last section is then one past
 * the box's count. The next card is still the section's first (D260). */
test('an empty last section that starts past a removed place names its next card as card 1', async ({ page }) => {
  await open(page, { spans: sectionsHolding([5, 5, 0]).map((s) => (s.section === 3 ? { ...s, start: 12 } : s)) })
  await expect(sectionRow(page), 'control: the empty last section is the pick').toContainText('Section 3 of 3')
  await expect.soft(sectionRow(page), 'the Section row counts through the box').toContainText(cardN(1))
  await expect.soft(headerNext(page), 'the header counts through the box').toHaveText(/(^|\D)1$/)

  await captureLands(page, capturePosts(page))
  await expect(sectionRow(page), 'the next card after the first one is not card 2').toContainText(cardN(2))
})

test('every capture sends the picked section, and the placed label reads it back', async ({ page }) => {
  await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  await page.keyboard.press('c')

  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute(
    'aria-label',
    /Box 5, Section 2, Card 11$/,
  )
  // The section's own count moved, off the response — no re-fetch needed for it to show.
  await expect(sectionRow(page)).toContainText(cardN(7))
})

/* REVIEWER'S FINDING (Lane J, item 2 follow-up): `patchSectionCount` moved the Section row's
 * own count up on every capture (the test above) but nothing ever moved it back down on an
 * undo — `undoBack` called `patchOnHand` alone. The Section row stayed at the count from a
 * card that no longer existed until the next `GET /boxes`, and D313's own "one number
 * everywhere" ruling (item 2 of this same batch) then fanned that stale number out to the
 * header stat, the Box row and the stage foot too. Fixed by decrementing `patchSectionCount`
 * from the `UndoTarget`'s own `sectionDiv`, the same field the capture handler reads to
 * increment it. */
test('an undo into a picked, non-last section decrements that section too, not only the box (D260)', async ({
  page,
}) => {
  await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  await expect(sectionRow(page)).toContainText(cardN(6))

  await page.keyboard.press('c')
  await expect(sectionRow(page)).toContainText(cardN(7))
  // THE SAME NUMBER, EVERYWHERE — item 2's own fix: the odometer's "next card" stat now
  // follows the PICKED section, not the box's bare on-hand count.
  await expect(headerNext(page)).toHaveText(/(^|\D)7$/)

  // `undoCapture`'s own route — this file's fixture never captures a real photo, so the DELETE
  // it sends is stubbed here rather than in `open()`, which no other case in this file needs.
  await page.route(/\/inventory\/\d+\/\d+(\?.*)?$/, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ deleted: '5/11', on_hand: 10 }),
    })
  })

  await page.keyboard.press('u')

  // BOTH READ 6 AGAIN — the defect's own shape was these two DISAGREEING: the section stuck
  // one high (nothing had ever decremented it) while the box-derived stat already moved back.
  await expect(sectionRow(page)).toContainText(cardN(6))
  await expect(headerNext(page)).toHaveText(/(^|\D)6$/)
})

/* ANOTHER WINDOW PUTS A DIVIDER IN FRONT OF HIS SECTION. The refused card stops the run. "Keep" follows the
 * divider he picked, by its key, and names it by the number that it has now. */
test('a divider put in front by another window: Keep follows the divider he picked, under its number now', async ({ page }) => {
  const wire = await open(page, { spans: namedAt(threeSections()) })
  const posts = capturePosts(page) as Posted[]
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  await expect(sectionRow(page)).toContainText('Section 2 of 3')

  wire.otherWindow(namedAt(sectionsHolding([2, 3, 5, 0])))
  await page.keyboard.press('c')

  // NOTHING WAS WRITTEN, and there is no bare "Resume captures" for this halt.
  await expect(halted(page)).toContainText('Nothing was written')
  await expect(page.getByRole('button', { name: 'Resume captures' })).toHaveCount(0)
  await expectRowUnderStop(page, 'Section 4 of 4')
  const keep = halted(page).getByRole('button', { name: /^Keep / })
  await expect(keep).toBeEnabled()
  await expect.soft(keep, 'the press names the section by the number it had before').toHaveText('Keep section 3')
  await keep.click()

  await expect(halted(page)).toHaveCount(0)
  await expect.soft(sectionRow(page), 'Keep took the section that stands at the old number').toContainText('Section 3 of 4')
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(2)
  expect(posts[1], 'the next card goes into another section than the one he picked').toMatchObject({
    section: '6',
    layout_token: 'tok2',
  })
})

test('a picked divider that another window took out: no Keep is offered, and the stop says the section is gone', async ({ page }) => {
  const wire = await open(page, { spans: namedAt(threeSections()) })
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  // The divider keyed "6" is gone, and another section stands at number 2.
  wire.otherWindow(namedAt(sectionsHolding([10, 0])))
  await page.keyboard.press('c')

  await expect(halted(page)).toContainText('Nothing was written')
  await expect(useLast(page)).toBeVisible()
  // The read after the refusal has answered once no button says that it is still checking.
  await expect(halted(page).getByRole('button', { name: 'Checking the box' })).toHaveCount(0)
  await expect.soft(halted(page).getByRole('button', { name: /^Keep / }), 'Keep is offered for a section he never picked').toHaveCount(0)
  // Outside "What the server said", which holds the server's own words.
  const own = halted(page).locator('.capture-halt-text')
  await expect(own, 'the stop does not say that the section is gone').toContainText(/\bis gone\b/)
  await expect.soft(own, 'the stop does not say that it is the picked section that is gone').toContainText(/your picked section\b[^.]*\bis gone\b/i)
  await expect.soft(own, 'the stop can be read as naming the section shown near it').not.toContainText(/\bthat section\b/i)
  await expect(halted(page).getByText('What the server said'), 'control: the server refused this one, so its words are kept').toHaveCount(1)
})

/* A LATER READ CALLS THE SECTION GONE ONLY WHERE HIS DIVIDER WAS TAKEN OUT. A moved divider has another key, also
 * when another divider was taken out. The stop keeps the number that the first read found. */
test('a later read that moves the divider Keep offered does not call the section gone, and one that takes it out does', async ({
  page,
}) => {
  const wire = await open(page, { spans: namedAt(threeSections()) })
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  // Another window put a divider in front, so his section, keyed "6", is number 3 of four.
  wire.otherWindow(namedAt(sectionsHolding([2, 3, 5, 0])))
  await page.keyboard.press('c')
  const keep = halted(page).getByRole('button', { name: /^Keep / })
  await expect(keep, 'control: the stop offers the picked section under its number now').toHaveText('Keep section 3')
  const said = halted(page).locator('.capture-halt-text')
  // A read still out from before the change is joined and carries the old box, so ask until a request sent
  // after the change is answered. `landsLate` lets such a read land once both presses have joined it.
  const readAgain = async (spans: Span[], landsLate?: () => Promise<void>) => {
    wire.otherWindow(spans)
    let late = landsLate
    await expect(async () => {
      const asked = page.waitForRequest(/\/boxes$/, { timeout: 1000 })
      await page.keyboard.press('b')
      await page.keyboard.press('Escape')
      await late?.()
      late = undefined
      await (await asked).response()
    }, 'no read was asked after the other window changed the box').toPass({ timeout: 15_000 })
  }

  // Four sections still, and no divider is keyed "6": it moved one card toward the front.
  await readAgain(namedAt(sectionsHolding([2, 2, 6, 0])))
  await expect(keep, 'control: the read shows that the offered key is not there').toHaveCount(0)
  await expect.soft(said, 'a moved divider is called gone').not.toContainText(/\bis gone\b/)
  await expect.soft(said, 'the stop goes back to the number from before').toContainText('section 3 changed after a re-space')

  // The divider keyed "3" is taken out, and his has moved: one divider fewer, and his under another key.
  await readAgain(namedAt(sectionsHolding([4, 6, 0])))
  await sectionRow(page).click()
  await expect(
    page.locator('.capture-opt').filter({ hasText: /Section 1 of 3/ }),
    'control: the screen shows the read with one divider fewer',
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.soft(said, 'a section that only moved is called gone').not.toContainText(/\bis gone\b/)
  await expect.soft(said, 'the stop does not say that the section changed').toContainText('section 3 changed after a re-space')

  // Only his divider is taken out. The read that closing the Section field starts is still out when the box changes.
  await sectionRow(page).click()
  const reads = wire.holdReads(1)
  await page.keyboard.press('Escape')
  await expect.poll(() => reads.length, { message: 'control: closing the Section field reads the boxes' }).toBe(1)
  await readAgain(namedAt(sectionsHolding([2, 8, 0])), () => reads[0]!())
  await expect(said, 'the stop does not say that the section is gone').toContainText(/\bis gone\b/)
})

/* A RE-SPACE GIVES EVERY DIVIDER A NEW KEY, and an old key can then name another section. */
const respacedTo = (spans: Span[], keys: readonly string[]): Span[] => spans.map((s, i) => ({ ...s, div: keys[i]! }))

test('a re-space that moves only the keys: Keep stays on the section he picked, though its old key now names another', async ({ page }) => {
  const wire = await open(page, { spans: namedAt(threeSections()) })
  const posts = capturePosts(page) as Posted[]
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  // The picked key "6" is now the key of section 1.
  wire.otherWindow(respacedTo(namedAt(threeSections()), ['6', '12', '22']))
  await page.keyboard.press('c')

  const keep = halted(page).getByRole('button', { name: /^Keep / })
  await expect(keep, 'Keep names another section than the one he picked').toHaveText('Keep section 2')
  await keep.click()
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(2)
  expect(posts[1], 'the next card goes into another section than the one he picked').toMatchObject({
    section: '12',
    layout_token: 'tok2',
  })
})

test('a re-space with other counts in the sections: no Keep is offered, and the stop does not say the section is gone', async ({ page }) => {
  const wire = await open(page, { spans: namedAt(threeSections()) })
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  // Every key is new, and a card has moved from section 1 to section 2: nothing says which section is which.
  wire.otherWindow(respacedTo(namedAt(sectionsHolding([4, 6, 0])), ['2', '14', '24']))
  await page.keyboard.press('c')

  await expect(halted(page)).toContainText('Nothing was written')
  await expect(useLast(page)).toBeVisible()
  await expect(halted(page).getByRole('button', { name: 'Checking the box' })).toHaveCount(0)
  await expect.soft(halted(page).getByRole('button', { name: /^Keep / }), 'Keep is offered for a section the screen cannot tell').toHaveCount(0)
  await expect(halted(page).locator('.capture-halt-text'), 'the stop says a section that stands is gone').not.toContainText(/\bis gone\b/)
})

/* A CARD IN AN EARLIER SECTION MOVES EVERY LATER SECTION'S START, and no later section's own numbers (D260). */
test('a card saved into an earlier section and removed again leaves the next card of the last section', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 5, 3]) })
  await mockRemovals(page)
  const posts = capturePosts(page)
  const next = headerNext(page)
  await expect(next).toHaveText(/(^|\D)4$/)
  await page.keyboard.press('[')
  await captureLands(page, posts)
  await page.keyboard.press(']')
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
  await expect.soft(next, 'a card saved in front moved the number at the back').toHaveText(/(^|\D)4$/)
  // The box read brings the store's own starts. No key changes.
  wire.otherWindow(sectionsHolding([5, 6, 3]).map((s) => (s.section === 3 ? { ...s, div: '11' } : s)))
  const read = page.waitForResponse(/\/boxes$/)
  await page.keyboard.press('b')
  await read
  await page.keyboard.press('Escape')
  await expect(next, 'the read of 14 cards moved the number of a section of 3').toHaveText(/(^|\D)4$/)

  await page.getByRole('button', { name: /^Remove just this card/ }).first().click()
  await page.getByRole('button', { name: 'Remove this card' }).click()
  await expect(page.locator('.capture-undo-row')).toHaveCount(0)
  await expect(next, 'a card removed in front moved the number at the back').toHaveText(/(^|\D)4$/)
})

test('a re-space under the pick with "Use the last section" falls back, and the halt names no fate for the card', async ({
  page,
}) => {
  const wire = await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  wire.bumpToken()
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toContainText('section 2 (Rares) changed after a re-space')

  await page.getByRole('button', { name: 'Use the last section' }).click()
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
})

test('[ and ] step the pick toward the back and the front', async ({ page }) => {
  await open(page)
  await expect(sectionRow(page)).toContainText('Section 3 of 3')

  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 1 of 3')
  // Nothing before the back.
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 1 of 3')

  await page.keyboard.press(']')
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await page.keyboard.press(']')
  await page.keyboard.press(']')
  // Nothing past the front.
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
})

test('S in the middle inserts after the pick, renumbers later sections, and counts the section it closed', async ({ page }) => {
  const wire = await open(page)
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await mockRemovals(page)
  await captureLands(page, capturePosts(page))
  // The store holds one card more in that section than this screen has read.
  wire.otherDeviceCard('6')

  await page.keyboard.press('s')

  await expect.poll(() => wire.opens).toEqual([{ box: '5', after: '6' }])
  // The section just closed, with the store's own count, to hold against the pile in the hand.
  await expect
    .soft(page.locator('.capture-section-note'), 'the note does not say how many cards the closed section holds')
    .toContainText('Section 2 has 7 cards.')
  await expect(page.locator('.capture-refused, .capture-note-ok').first()).toContainText('Section')
  await expect(page.locator('.capture-quiet').filter({ hasText: 'Section 3 is now 4' })).toBeVisible()
  // The note says the word once: the place already names the section.
  await expect(page.locator('.capture-section-note')).not.toContainText(/Section\s*Section/)
  // The screen picks the new section.
  await expect(sectionRow(page)).toContainText('Section 3 of 4')
  await expect(sectionNoteLine(page), 'control: the note names the new section at the press').toContainText(/Section 3(?!\d)/)
  // A new section's first card is its card 1 (D260), never its place counted through the box.
  await expect.soft(sectionNoteLine(page), 'the note gives a number counted through the box as a card number').not.toContainText(cardN(13))
  const success = page.locator('.capture-section-note .capture-note-ok')
  await expect(success.locator('svg'), 'control: the note of a landed S draws its check in the success style').toHaveCount(1)

  // A card removed from the closed section, which is what its count is there to prompt.
  await page.getByRole('button', { name: /^Remove just this card/ }).first().click()
  await page.getByRole('button', { name: 'Remove this card' }).click()
  await expect(page.locator('.capture-undo-row')).toHaveCount(0)
  await expect.soft(sectionNoteLine(page), 'the note still reads the count from the time of the S').toContainText('Section 2 has 6 cards.')

  // Another window puts a divider in front, so the closed section is number 3 now.
  const front = sectionsHolding([2, 3, 6, 0, 0])
  const keys = ['1', '3', '6', '13', '11']
  wire.otherWindow(front.map((s, i) => ({ ...s, div: keys[i]! })))
  const read = page.waitForResponse(/\/boxes$/)
  await page.keyboard.press('b')
  await read
  await page.keyboard.press('Escape')
  await expect(sectionRow(page), 'control: the read shows the five sections').toContainText('of 5')
  await expect(sectionNoteLine(page), 'the note names the closed section by its old number').toContainText('Section 3 has 6 cards.')
  await expect
    .soft(sectionNoteLine(page), 'the note names the new section by its old number')
    .toContainText(/Section 4(?!\d)/)
  await expect.soft(sectionNoteLine(page), 'the note gives a number counted through the box as a card number').not.toContainText(cardN(12))
  await expect
    .soft(page.locator('.capture-quiet').filter({ hasText: /is now/ }), 'the later sections are named by their old numbers')
    .toHaveText('Section 4 is now 5.')

  // That window takes the new divider out again, and its own one in front, so the closed section can still be told.
  wire.otherWindow(respacedTo(sectionsHolding([5, 6, 0]), ['1', '6', '11']))
  const again = page.waitForResponse(/\/boxes$/)
  await page.keyboard.press('b')
  await again
  await page.keyboard.press('Escape')
  await expect(sectionRow(page), 'control: the read shows the picked divider gone').toContainText('Your pick is gone.')
  await expect.soft(sectionNoteLine(page), 'the note still numbers a section that is gone').not.toContainText('from card')
  await expect
    .soft(sectionNoteLine(page), 'the note says more, or less, than that the new section is gone')
    .toHaveText('The new section is gone.')
  await expect
    .soft(page.locator('.capture-section-note svg, .capture-section-note .capture-note-ok'), 'the note about a section that is gone draws a check or is in the success style')
    .toHaveCount(0)
  await expect
    .soft(page.locator('.capture-quiet').filter({ hasText: /is now/ }), 'the note still renumbers around a section that is gone')
    .toHaveCount(0)
})

test('S at the back is the ordinary S, and sends no `after`', async ({ page }) => {
  const wire = await open(page)
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens).toEqual([{ box: '5', after: undefined }])
  // The ordinary case renumbers nothing.
  await expect(page.locator('.capture-refused, .capture-note-ok').first()).toContainText('Section')
  await expect(page.locator('.capture-quiet').filter({ hasText: /is now/ })).toHaveCount(0)

  // Every divider gets a new key and the sections other counts, so the screen cannot tell which section is new.
  wire.otherWindow(respacedTo(sectionsHolding([4, 6, 0, 0]), ['2', '14', '24', '28']))
  const read = page.waitForResponse(/\/boxes$/)
  await page.keyboard.press('b')
  await read
  await page.keyboard.press('Escape')
  await expect(sectionRow(page), 'control: the read shows the new keys, so the pick is gone').toContainText('Your pick is gone.')
  await expect.soft(sectionNoteLine(page), 'the note does not say that a section was started').toContainText('A section was started.')
  await expect.soft(sectionNoteLine(page), 'the note names a number it cannot tell').not.toContainText(/\d/)
  await expect(sectionNoteLine(page), 'the note says that a section is gone').not.toContainText(/\bgone\b/)
})

test('another window moves only the new divider: the note says a section was started, and never that it is gone', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 5, 3]) })
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page), 'control: the note names the new section at the press').toContainText(/Section 4(?!\d)/)
  await expect.soft(sectionNoteLine(page), 'the note gives a number counted through the box as a card number').not.toContainText(cardN(14))

  // Four sections still: the new divider now stands one card toward the back, under another key.
  wire.otherWindow(sectionsHolding([5, 5, 2, 1]))
  const read = page.waitForResponse(/\/boxes$/)
  await page.keyboard.press('b')
  await read
  await page.keyboard.press('Escape')

  await expect(sectionRow(page), 'control: the read shows that the new key is not there').toContainText('Your pick is gone.')
  await expect.soft(sectionNoteLine(page), 'the note does not say that a section was started').toContainText('A section was started.')
  await expect(sectionNoteLine(page), 'the note calls a moved section gone').not.toContainText(/\bgone\b/)
})

test('a stale pick on page load stops Capture at the section halt, and a press under it sends no capture', async ({ page }) => {
  await page.clock.install()
  await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  await expect(sectionRow(page)).toContainText('Section 2 of 3')

  // Switch away and back to this box on a fresh mount — the effect that restores a pick
  // reads `boxesSeen` and the box change, so reload is the cleanest way to force it.
  await page.reload()
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  // WITHIN THE SITTING: the pick survives a reload.
  await expect(sectionRow(page)).toContainText('Section 2 of 3')

  // PAST THE SITTING (GAP_MINUTES, D164) — the fake clock is only ever advanced.
  await page.clock.runFor(31 * 60_000)
  await page.reload()
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')

  // THE RESTORE RAISES THE SECTION HALT ON THE LOAD, before any press: the pick is not dropped to
  // the last section behind a note. Nothing is taken until one of the halt's two buttons is pressed.
  await expect(page.locator('.capture-halt')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Keep Rares' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use the last section' })).toBeVisible()
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toBeVisible()
  expect(posts).toEqual([])

  await page.getByRole('button', { name: 'Use the last section' }).click()
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
})

test('a press after the pick expires stops Capture at the section halt, and takes no photo', async ({ page }) => {
  const wire = await pickRaresThenExpire(page, { holdGrab: true })
  const posts = capturePosts(page)

  await page.keyboard.press('c')

  await expect(page.locator('.capture-halt')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Keep Rares' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use the last section' })).toBeVisible()
  // The halt is raised before the frame is grabbed: no grab began and no capture was sent.
  expect(await wire.grabHeld()).toBe(false)
  expect(posts).toEqual([])
  expect(await unloadPrevented(page), 'a stop that refused no card holds the page').toBe(false)
})

test('S after an expired pick raises the same halt and opens no section, and a press after Keep does', async ({ page }) => {
  const wire = await pickRaresThenExpire(page)
  await page.keyboard.press('s')
  await expect(page.locator('.capture-halt')).toBeVisible()
  expect(wire.opens, 'the stopped S sent nothing').toEqual([])
  await expect(sectionNoteLine(page), 'the S that raised the stop was not recorded').toContainText(
    'No section was started. Choose a section above, then press Section.',
  )
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page), 'S during the stop got no answer').toContainText(
    'No section was started. Choose a section above, then press Section.',
  )

  await page.getByRole('button', { name: 'Keep Rares' }).click()
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(sectionNoteLine(page), 'the answered stop took down the word that S is still owed').toContainText(
    'No section was started. Press Section again.',
  )
  expect(wire.opens, 'Keep does not re-run the stopped S').toEqual([])

  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && /\/boxes\/5\/sections/.test(r.url()))
  await page.keyboard.press('s')
  await answered
  expect(wire.opens, 'a new press opens the section after the kept pick').toHaveLength(1)
  await expect(sectionNoteLine(page).filter({ hasText: 'No section was started' }), 'an S that worked left the old note up').toHaveCount(0)
})

test('Keep after an expired pick restores that section, and the next capture sends it', async ({ page }) => {
  await pickRaresThenExpire(page)
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toBeVisible()
  /* The screen raised this stop by itself, so the server said nothing. */
  await expect(page.locator('.capture-halt').getByText('What the server said'), 'the app’s own words stand as the server’s').toHaveCount(0)

  await page.getByRole('button', { name: 'Keep Rares' }).click()
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(sectionRow(page)).toContainText('Section 2 of 3')

  // KEEP STARTS THE PICK'S CLOCK AGAIN, so this capture is not expired a second time.
  await page.keyboard.press('c')
  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute(
    'aria-label',
    /Box 5, Section 2, Card 11$/,
  )
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toMatchObject({ section: '6', layout_token: 'tok1' })
})

test('Use the last section after an expired pick sends the last section', async ({ page }) => {
  await pickRaresThenExpire(page)
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toBeVisible()

  await page.getByRole('button', { name: 'Use the last section' }).click()
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(sectionRow(page)).toContainText('Section 3 of 3')

  await page.keyboard.press('c')
  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute(
    'aria-label',
    /Box 5, Section 3, Card 11$/,
  )
  await expect.poll(() => posts.length).toBe(1)
  // The default sends no `section` field at all (I1).
  expect(posts[0]).not.toHaveProperty('section')
})

test('an expired pick from an older layout offers only the last section, never Keep', async ({ page }) => {
  await open(page)
  // Old token AND past the sitting: the key `6` may now name another section, so Keep is not offered.
  await page.evaluate(() => {
    // eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST.
    localStorage.setItem(
      'banchi.capture.sections',
      JSON.stringify({ 'bid:15': { div: '6', at: Date.now() - 31 * 60_000, token: 'tok-old' } }),
    )
  })
  await page.reload()
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')

  await expect(page.locator('.capture-halt')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use the last section' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Keep/ })).toHaveCount(0)
})

test('a saved capture clears the dropped-pick warning from the Section row', async ({ page }) => {
  await open(page)
  // A PICK MADE AGAINST AN OLDER LAYOUT TOKEN, seeded as the token case further down seeds it: the
  // restore reads it as gone, a key a re-space took away. That keeps its own sentence and never halts.
  await page.evaluate(() => {
    // eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST (finding 1's own token field).
    localStorage.setItem(
      'banchi.capture.sections',
      JSON.stringify({ 'bid:15': { div: '6', at: Date.now(), token: 'tok-old' } }),
    )
  })
  await page.reload()
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  await expect(page.locator('.capture-section-slot .capture-refused')).toContainText('Your pick is gone')
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await connectCanvasCamera(page)

  // THE FIRST PRESS IS A SAVED CAPTURE into the last section, which is the only thing that clears
  // the warning here. The label proves the write landed, so the clear is not vacuous.
  await page.keyboard.press('c')
  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute(
    'aria-label',
    /Box 5, Section 3, Card 11$/,
  )
  await expect(page.locator('.capture-section-slot .capture-refused')).toHaveCount(0)
})

test('a divider undo after an expired pick is answered restores the prior pick, with no halt left', async ({
  page,
}) => {
  await page.clock.install()
  const wire = await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  // S OPENS A DIVIDER AFTER THE PICKED SECTION AND MOVES THE PICK ONTO IT. Wait for the round
  // trip before the clock moves, so the new pick is the one that goes stale.
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens).toHaveLength(1)
  await expect(sectionRow(page)).toContainText('Section 3 of 4')

  // PAST THE SITTING: the press raises the section halt over the pick S just made.
  await page.clock.runFor(31 * 60_000)
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toBeVisible()
  await page.getByRole('button', { name: 'Use the last section' }).click()
  await expect(page.locator('.capture-halt')).toHaveCount(0)

  // U CLOSES THE DIVIDER S OPENED and restores the pick the owner had before it. The row's own
  // pick proves the undo landed, and no halt or note is left on the screen.
  await page.keyboard.press('u')
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(page.locator('.capture-section-slot .capture-refused')).toHaveCount(0)
})

test('the row does not move the shutter below it, on a pick or an S (D313)', async ({ page }) => {
  await open(page)
  const atRest = await place(page, '.capture-shutter')

  await sectionRow(page).click()
  const withListOpen = await place(page, '.capture-shutter')
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  const afterPick = await place(page, '.capture-shutter')
  // THE POSITION IS D313'S OWN CONCERN, never the shutter's own rendered height — a longer
  // label on the row above it (a section's name, or "before section N") can shift Chromium's
  // own sub-pixel text rounding by a hair without moving anything at all.
  expect(afterPick.top).toBe(withListOpen.top)
  expect(afterPick.top).toBe(atRest.top)

  await page.keyboard.press('s')
  await expect(page.locator('.capture-refused, .capture-note-ok').first()).toBeVisible()
  const afterS = await place(page, '.capture-shutter')
  expect(afterS.top).toBe(afterPick.top)
})

test('at 390, the row stacks, every target is 40px or more, and nothing scrolls sideways', async ({
  page,
}) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page)

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  const clientWidth = await page.evaluate(() => document.documentElement.clientWidth)
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)

  const row = sectionRow(page)
  await expect(row).toBeVisible()
  const box = await row.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(40)

  await row.click()
  const options = page.locator('.capture-opt')
  const count = await options.count()
  for (let i = 0; i < count; i += 1) {
    const optBox = await options.nth(i).boundingBox()
    expect(optBox?.height ?? 0).toBeGreaterThanOrEqual(40)
  }
})

/* THE ONE REAL CLIENT THAT CAN STILL HIT A DIV-LESS RESPONSE: an older capture server —
 * `sections_detail[].div` is a field this feature's server-side patch added, so a browser
 * tab whose bundle is current while the Python process behind it has not yet restarted onto
 * that patch (a deploy in flight, `capture_server.py` not yet reloaded) reads exactly this
 * shape. `GET /status`'s `boot_id`/`started_at` fields exist for the same class of skew. This
 * is the fallback's own case — `doSection`'s `record.sections` read — and every other test in
 * this file and in capture-undo.spec.ts now carries `div`, so this is the ONLY one exercising
 * it. */
test('an older server with no sections_detail[].div still lets U reach the divider', async ({
  page,
}) => {
  const wire = { closes: [] as { div: string | null }[] }
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const context = canvas.getContext('2d')
    if (context !== null) {
      context.fillStyle = 'rgb(180,180,180)'
      context.fillRect(0, 0, 640, 360)
    }
    const stream = canvas.captureStream(30)
    const media = navigator.mediaDevices as unknown as {
      enumerateDevices: () => Promise<unknown[]>
      getUserMedia: () => Promise<MediaStream>
    }
    media.enumerateDevices = async () => [
      { deviceId: 'canvas', kind: 'videoinput', label: 'Canvas Cam Link', groupId: 'g' },
    ]
    media.getUserMedia = async () => stream
  })
  await page.route(/\/games$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GAMES) }),
  )
  await page.route(/\/status$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cards: 0, next_index: { '9': 4 } }),
    }),
  )
  // An undeclared box, on an older server: `sections` (the raw list) is the ONLY thing that
  // has ever been on this wire — `sections_detail` itself, and its own `div`, are both this
  // feature's additions. `sections: []` is deliberate: it is what an undeclared box always
  // sent, on every server this repo has shipped.
  let sections: number[] = []
  const boxRow = () => ({
    box: 9,
    bid: 19,
    name: 'Legacy box',
    sections,
    fill: 3,
    next_index: 4,
    cards: 3,
    sold: 0,
    retired: 0,
    listed: 0,
    on_hand: 3,
    sections_detail: [{ section: 1, start: 1, end: null, count: 3, name: null }],
  })
  await page.route(/\/boxes$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ boxes: [boxRow()] }),
    }),
  )
  await page.route(/\/boxes\/9\/sections/, (route) => {
    const method = route.request().method()
    if (method === 'DELETE') {
      const div = new URL(route.request().url()).searchParams.get('div')
      wire.closes.push({ div })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(boxRow()) })
    }
    if (method !== 'POST') return route.fallback()
    sections = [4]
    // THE OLDER SERVER'S OWN SHAPE: `sections_detail` still answers (it existed for D264's
    // box map before this feature), but neither of its two entries carries `div`.
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...boxRow(),
        sections_detail: [
          { section: 1, start: 1, end: 3, count: 3, name: null },
          { section: 2, start: 4, end: null, count: 0, name: null },
        ],
      }),
    })
  })
  await page.route(/\/photo\/\d+\/\d+/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAAAAACw=', 'base64') }),
  )

  await page.goto('/#/capture')
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Legacy box/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('9')
  await page.keyboard.press('Enter')

  await page.keyboard.press('s')
  await expect(page.locator('.capture-refused, .capture-note-ok').first()).toContainText('Section')
  // THE SECTION ROW'S OWN RE-RENDER, waited on before `U` — `pendingDivider` and the trigger
  // seam's own ref both move in the same commit as this text, so this is what makes the
  // press land on the ref the S just re-armed rather than a passive effect still in flight
  // (the same category of gap D128 names for the field-key listener elsewhere in this file).
  await expect(sectionRow(page)).toContainText('Section 2 of 2')

  await page.keyboard.press('u')

  // The fallback read `record.sections`' own last entry — "4" — and named it, exactly as a
  // current server's own `div` would have.
  await expect.poll(() => wire.closes).toEqual([{ div: '4' }])
})

/* THE SIX SPECS THE OPUS REVIEW ASKED FOR, 2026-09-26 (findings 1, 2, 3, 4, 5). */

test('S then U then capture: the prior pick is restored, not the removed divider (finding 3)', async ({
  page,
}) => {
  const wire = await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  await expect(sectionRow(page)).toContainText('Rares')

  await page.keyboard.press('s')
  await expect.poll(() => wire.opens).toEqual([{ box: '5', after: '6' }])
  await expect(sectionRow(page)).toContainText('Section 3 of 4')

  await page.keyboard.press('u')
  await expect.poll(() => wire.closes).toHaveLength(1)

  // NOT THE STALE KEY U JUST REMOVED, AND NOT THE LAST SECTION — the pick the operator had
  // BEFORE the S, restored exactly.
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await expect(sectionRow(page)).toContainText('Rares')

  // The very next capture lands cleanly — a stale key here would halt it on `section_gone`.
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute(
    'aria-label',
    /Box 5, Section 2, Card 11$/,
  )
})

test('a capture that changes the token and section_div takes the response as the new pick (finding 1)', async ({
  page,
}) => {
  await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  await expect(sectionRow(page)).toContainText('Rares')

  // THE CAPTURE ITSELF RE-SPACED THE BOX (another writer landed between the pick and this
  // press) — the response's own `layout_token`/`section_div` say so, and neither matches
  // what the screen sent. An incremental patch of `layout_token` alone would leave
  // `selectedDiv` naming "6", a key `sectionsDetail` may now resolve to a DIFFERENT section.
  let sawSecondCapture: { section?: string; layout_token?: string } | null = null
  await page.route(/\/capture$/, async (route, request) => {
    const asked = request.postDataJSON() as { section?: string; layout_token?: string }
    if (sawSecondCapture === null && asked.section === '6') {
      sawSecondCapture = asked
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          box: 5,
          index: 11,
          key: '5/11',
          label: 'Box 5, Section 2, Card 6',
          section: 2,
          card: 6,
          // THE RE-SPACED KEY AND TOKEN — not "6" and not "tok1".
          section_div: '7',
          layout_token: 'tok-respaced',
          new_box: false,
          created: true,
          photo: '/tmp/5-11.jpg',
          capture_id: null,
          place: { box_total: 11, located: true, label: 'Box 5, Section 2, Card 6' },
        }),
      })
    }
    return route.fallback()
  })
  await page.route(/\/boxes$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        boxes: [{ ...BOX, sections_detail: threeSections().map((s) => (s.div === '6' ? { ...s, div: '7' } : s)), layout_token: 'tok-respaced' }],
      }),
    }),
  )

  await page.keyboard.press('c')
  await expect.poll(() => sawSecondCapture).not.toBeNull()

  // THE PICK MOVED TO THE RESPONSE'S OWN `section_div` — "7", never the stale "6" the
  // request went out with — and the STORED pick carries the fresh token beside it, so a
  // restore later requires THAT token, not the one the pick was originally made against
  // (finding 1's own restore half, proved separately below).
  await expect.poll(() =>
    page.evaluate(() => {
      // eslint-disable-next-line no-restricted-syntax -- READING THE KEY UNDER TEST (finding 1's own token field).
      return JSON.parse(localStorage.getItem('banchi.capture.sections') ?? '{}') as Record<string, unknown>
    }),
  ).toMatchObject({ 'bid:15': { div: '7', token: 'tok-respaced' } })
})

test('S then a capture sends the new section and the new token, and never says the section is gone', async ({ page }) => {
  const wire = await open(page, { sectionBumpsToken: true })
  const posts: { section?: string; layout_token?: string }[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/capture$/.test(r.url())) posts.push(r.postDataJSON() as { section?: string; layout_token?: string })
  })
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens.length).toBe(1)
  await expect(sectionRow(page)).toContainText('Section 4 of 4')
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toMatchObject({ section: '11-3', layout_token: 'tok2' })
  await expect(page.locator('.capture-refused').filter({ hasText: 'Your pick is gone' })).toHaveCount(0)
  await expect(sectionRow(page)).toContainText('Section 4 of 4')
})

/* S ON AN EMPTY SECTION IS REFUSED. The second press gets the same answer, and the screen must still show
 * that it was heard. */
test('a refused S pressed again changes what the screen says', async ({ page }) => {
  await open(page)
  let asked = 0
  await page.route(/\/boxes\/5\/sections/, (route) => {
    asked += 1
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'section_empty', message: 'Section 3 of Sub-box test holds nothing yet. Capture a card into it before starting another.' },
      }),
    })
  })
  const button = page.getByRole('button', { name: 'Section', exact: true })
  const said = () => page.locator('body').innerText()
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('is still empty')
  await expect(button).toBeEnabled()
  await afterPaint(page)
  const first = await said()
  await afterPaint(page)
  expect(await said(), 'control: the screen is still with no press').toBe(first)

  const answered = page.waitForResponse(/\/boxes\/5\/sections/)
  await page.keyboard.press('s')
  await answered
  await expect(button).toBeEnabled()
  await afterPaint(page)
  expect(asked).toBe(2)
  await expect.poll(said, { message: 'the second press changed nothing on screen' }).not.toBe(first)
  await expect(sectionNoteLine(page)).toContainText('empty')
})

test('S twice in a row while the new section is empty stays quiet', async ({ page }) => {
  const wire = await open(page, { sectionBumpsToken: true })
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens.length).toBe(1)
  await expect(sectionRow(page)).toContainText('Section 4 of 4')
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens.length).toBe(2)
  await expect(sectionRow(page)).toContainText('Section 5 of 5')
  await expect(page.locator('.capture-refused').filter({ hasText: 'Your pick is gone' })).toHaveCount(0)
  await expect(page.getByText('Your pick is gone')).toHaveCount(0)
})

test('a restore after a re-space requires the stored token to still match (finding 1)', async ({ page }) => {
  await open(page)
  // A PICK STORED BEFORE THE BOX WAS RE-SPACED: the key "6" is still a real
  // `sections_detail[].div` on THIS box (membership alone would pass), but the token it was
  // made against is not the box's current one — a re-space can leave a key resolving to a
  // DIFFERENT section, which membership can never see.
  await page.evaluate(() => {
    // eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST (finding 1's own token field).
    localStorage.setItem(
      'banchi.capture.sections',
      JSON.stringify({ 'bid:15': { div: '6', at: Date.now(), token: 'tok-old' } }),
    )
  })
  await page.reload()
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')

  // THE TOKEN MISMATCH IS TREATED LIKE A GONE KEY, never silently adopted — the box's own
  // token is "tok1" (the fixture's default), not "tok-old".
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
  for (const { width, height } of WARNING_SIZES) {
    await setViewport(page, { width, height })
    await expectWarningClearOfCapture(page, 'Your pick is gone')
  }
  await expect(page.locator('.capture-section-slot .capture-refused')).toContainText('Your pick is gone')
})

test('a capture refreshes the pick\'s clock, so 30+ minutes since the PICK does not expire it (finding 5)', async ({
  page,
}) => {
  await page.clock.install()
  await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  await expect(sectionRow(page)).toContainText('Rares')

  // 25 minutes in — still fresh — a capture lands and touches the pick's own clock.
  await page.clock.runFor(25 * 60_000)
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute(
    'aria-label',
    /Box 5, Section 2, Card 11$/,
  )

  // 25 MORE MINUTES (50 since the pick, but 25 since the capture that touched it) — a
  // reload restores the SAME pick, because the capture reset its clock. Without finding 5's
  // fix this would have expired at the 30-minute mark from the ORIGINAL pick.
  await page.clock.runFor(25 * 60_000)
  await page.reload()
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await expect(sectionRow(page)).toContainText('Rares')
})

test('U right after S, with no settle time beyond the S round trip, undoes the divider it just made (finding 4, D128)', async ({
  page,
}) => {
  const wire = await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()

  // WAIT ONLY FOR S'S OWN ROUND TRIP TO LAND (the request the mock answers), NEVER FOR A
  // SETTLED DOM TEXT OR AN ARBITRARY PAUSE — `expect.poll` on `wire.opens` resolves the
  // moment the response is back and `doSection`'s state updates are queued, which is the
  // EARLIEST point 'u' can mean anything. From there to `pendingDivider` actually being set
  // and `fireUndoRef` actually being re-armed is exactly the gap a passive `useEffect` leaves
  // open — the same gap this file's "older server" test names as "about one run in five"
  // without it. A layout effect closes that gap; a passive one does not.
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens).toHaveLength(1)
  await page.keyboard.press('u')

  // THE DIVIDER S JUST OPENED IS THE ONE U JUST CLOSED — not a plain capture-undo (there is
  // no capture yet to undo), and not a no-op.
  // THE NEW DIVIDER'S OWN KEY, not the picked div "6" that named where it went — the fixture's
  // own S handler suffixes it ("11-2") only because it would otherwise collide with the
  // already-empty section 3's div in this exact fixture; a real server's opaque key would
  // simply differ (subbox-capture.md 1).
  await expect.poll(() => wire.closes).toEqual([{ box: '5', div: '11-2' }])
  await expect.poll(() => wire.opens).toEqual([{ box: '5', after: '6' }])
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await expect(sectionRow(page)).toContainText('Rares')
})

test('a capture after a 409 with Keep unanswered does not fire — nothing was written stays true (finding 2)', async ({
  page,
}) => {
  const wire = await open(page)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  wire.bumpToken()

  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toContainText('Nothing was written')

  // THE HALT SITS UNANSWERED — no Keep, no "Use the last section", no Resume (there is
  // none for this halt). A second press must not reach the server at all.
  let capturesSinceHalt = 0
  await page.route(/\/capture$/, (route) => {
    capturesSinceHalt += 1
    return route.fallback()
  })
  await page.keyboard.press('c')
  await page.keyboard.press('c')
  await expect(page.locator('.capture-halt')).toBeVisible()
  // THE DEFINITIVE PROOF: no request reached the server for either press — not merely that
  // the undo strip looks unchanged, which it would anyway (it falls back to the box's own
  // pre-existing newest card whenever this sitting has captured nothing, with or without a
  // halt in the way).
  expect(capturesSinceHalt).toBe(0)

  // Answering it is still the only way through, and it works.
  await page.getByRole('button', { name: 'Use the last section' }).click()
  await expect(page.locator('.capture-halt')).toHaveCount(0)
  await page.keyboard.press('c')
  await expect(page.locator('.capture-undo-row').first()).toBeVisible()
})

/* OWNER'S RULING, 2026-09-28: the open Section list goes in FRONT of the RECENT footer and
 * scrolls. `.capture-open-pinned` is z-indexed inside `.capture-card`'s own stacking context,
 * so the later footer painted over rows 8-11 of an 11-section box and they could not be
 * reached. The last option must take a real (never forced) click, at every width. */
function manySections(n: number): Span[] {
  return Array.from({ length: n }, (_, at) => ({
    section: at + 1,
    start: at * 5 + 1,
    end: at === n - 1 ? null : at * 5 + 5,
    count: at === n - 1 ? 0 : 5,
    name: null,
    div: String(at * 5 + 1),
  }))
}

for (const [width, height] of [
  [1440, 900],
  [550, 800],
  [390, 844],
] as const) {
  test(`the last of 12 sections scrolls into view and takes a real click at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height })
    await open(page, {
      spans: manySections(12),
      boxes: [
        {
          ...BOX,
          sections: manySections(12).map((s) => s.start),
          sections_detail: manySections(12),
        },
      ],
    })
    await sectionRow(page).click()
    await expect(page.locator('.capture-open-pinned')).toBeVisible()
    const last = page.locator('.capture-opt').filter({ hasText: /Section 12 of 12/ })
    // A real click: Playwright scrolls the list, then refuses if anything else covers the row.
    await last.click({ timeout: 5_000 })
    await expect(sectionRow(page)).toContainText('Section 12 of 12')
  })
}

/* KEYBOARD AT 390. Capture's open list has no arrow-key handler (`[` and `]` step the pick and
 * never open the list), so the keyboard path is the native one: focus starts on the picked
 * option, here the last row, and Shift+Tab and Tab walk the rest. Each focused option must stay
 * inside the list and above the tab bar, up to the first row and down to the last. */
test('walking the open list by keyboard keeps the focused option in view to the last row at 390', async ({
  page,
}) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page, {
    spans: manySections(12),
    boxes: [
      { ...BOX, sections: manySections(12).map((s) => s.start), sections_detail: manySections(12) },
    ],
  })
  await sectionRow(page).click()
  await expect(page.locator('.capture-open-pinned')).toBeVisible()
  const tabTop = (await page.locator('.bn-tabbar').boundingBox())!.y
  // From the picked last row up to the first, then down to the last again.
  const up = Array.from({ length: 12 }, (_, step) => 11 - step)
  const down = Array.from({ length: 11 }, (_, step) => step + 1)
  for (const [step, at] of [...up, ...down].entries()) {
    if (step > 0) await page.keyboard.press(step < up.length ? 'Shift+Tab' : 'Tab')
    const focused = page.locator('.capture-open-pinned .capture-opt:focus')
    await expect(focused).toContainText(`Section ${at + 1} of 12`)
    await afterPaint(page)
    const list = (await page.locator('.capture-open-pinned').boundingBox())!
    const opt = (await focused.boundingBox())!
    expect(opt.y).toBeGreaterThanOrEqual(list.y)
    expect(opt.y + opt.height).toBeLessThanOrEqual(list.y + list.height + 1)
    expect(opt.y + opt.height).toBeLessThanOrEqual(tabTop)
  }
})

/* PHONE CASE (coordinator, 2026-09-28): on opening, the whole list, its own header row
 * included, sits between the top bar and the tab bar. Measured right after the open, before
 * any scroll of the list. */
for (const [width, height] of [
  [550, 800],
  [390, 844],
] as const) {
  test(`the open list fits between the top bar and the tab bar at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height })
    await open(page, {
      spans: manySections(12),
      boxes: [
        {
          ...BOX,
          sections: manySections(12).map((s) => s.start),
          sections_detail: manySections(12),
        },
      ],
    })
    await sectionRow(page).click()
    const pinned = page.locator('.capture-open-pinned')
    await expect(pinned).toBeVisible()
    await page.evaluate(() => new Promise<void>((done) => {
  const top = () => document.querySelector('.capture-open-pinned')!.getBoundingClientRect().top
  let last = top()
  let still = 0
  const tick = () => {
    const now = top()
    still = now === last ? still + 1 : 0
    last = now
    if (still >= 5) done()
    else requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}))
    const tabTop = (await page.locator('.bn-tabbar').boundingBox())!.y
    const topBarBottom = (await page.locator('.bn-topbar').boundingBox())!.y +
      (await page.locator('.bn-topbar').boundingBox())!.height
    const list = (await pinned.boundingBox())!
    expect(list.y + list.height).toBeLessThanOrEqual(tabTop)
    expect(list.y).toBeGreaterThanOrEqual(topBarBottom)
    const header = (await pinned.locator('> .capture-row').boundingBox())!
    expect(header.y).toBeGreaterThanOrEqual(list.y)
    expect(header.y + header.height).toBeLessThanOrEqual(list.y + list.height)
  })
}

/* CAPTURE ASKS ABOUT A NEW SECTION AFTER A PAUSE (D010; the notes and mockup are docs/design/capture-section-ask/).
 * After more than 10 cards in the section the next card goes to, and 10 seconds with no capture, the note line under
 * the Section button asks "Start a new section?". It never presses S. Every number below is read off the clock or the
 * fixture, never off a product constant. */
test.describe('Capture asks about a new section after a pause', () => {
  const ask = (page: Page) => page.getByText('Start a new section?')
  const askFor = (page: Page, cards: number, section = 3) =>
    page.getByText(`Start a new section? Section ${section} has ${cards} cards.`)
  const newSection = (page: Page) => page.getByRole('button', { name: 'New Section' })
  const notNow = (page: Page) => page.getByRole('button', { name: 'Not Now' })
  const startsSection = (page: Page) =>
    page.waitForResponse((r) => r.request().method() === 'POST' && /\/boxes\/5\/sections/.test(r.url()))

  /** One Capture press, awaited to the card it lands as: `Card N` is the number the server gave it. */
  async function captureAs(page: Page, card: number): Promise<void> {
    await page.keyboard.press('c')
    await expect(page.locator('.capture-undo-row').first()).toHaveAttribute('aria-label', new RegExp(`Card ${card}$`))
  }

  test('after 10 seconds with no capture, asks for a new section once the section holds more than 10 cards', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 5, 13]) })
    // No capture yet this sitting: a long pause asks nothing.
    await page.clock.runFor(60_000)
    await expect(ask(page), 'no ask before a capture this sitting').not.toBeVisible()

    await captureAs(page, 24)
    await page.clock.runFor(9_000)
    await expect(ask(page), 'no ask 9 seconds after the capture').not.toBeVisible()
    await page.clock.runFor(1_000)
    await expect(askFor(page, 14), 'the ask 10 seconds after the capture, with section 3 at 14 cards').toBeVisible()
    await expect(newSection(page), 'the ask offers New Section').toBeVisible()
    await expect(notNow(page), 'the ask offers Not Now').toBeVisible()
  })

  test('New Section starts a section as S does, and the ask sends nothing until it is pressed', async ({ page }) => {
    await page.clock.install()
    const wire = await open(page, { spans: sectionsHolding([5, 5, 13]) })
    await captureAs(page, 24)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 14)).toBeVisible()
    expect(wire.opens, 'the ask presses nothing by itself').toEqual([])

    const answered = startsSection(page)
    await newSection(page).click()
    await answered
    expect(wire.opens, 'New Section sends the POST that S sends at the back').toEqual([{ box: '5', after: undefined }])
    await expect(ask(page), 'the ask goes once the section is started').not.toBeVisible()
  })

  test('S answers the ask the way New Section does', async ({ page }) => {
    await page.clock.install()
    const wire = await open(page, { spans: sectionsHolding([5, 5, 13]) })
    await captureAs(page, 24)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 14)).toBeVisible()

    const answered = startsSection(page)
    await page.keyboard.press('s')
    await answered
    expect(wire.opens, 'S on the ask sends the POST that S sends at the back').toEqual([{ box: '5', after: undefined }])
    await expect(ask(page), 'the ask goes once the section is started').not.toBeVisible()
  })

  test('the ask is text in its own polite live region, with the buttons outside it, and takes no focus', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 5, 13]) })
    await captureAs(page, 24)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 14)).toBeVisible()

    const region = page.getByRole('status').filter({ hasText: 'Start a new section?' }).last()
    await expect(region, 'the sentence sits in a live region').toContainText('Start a new section? Section 3 has 14 cards.')
    await expect(region.getByRole('button'), 'the two buttons are not read out with the sentence').toHaveCount(0)
    await expect(newSection(page), 'the ask takes no focus').not.toBeFocused()
    await expect(notNow(page), 'the ask takes no focus').not.toBeFocused()
  })

  test('a capture while the ask shows removes it, and it returns at the next 10-second pause', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 5, 13]) })
    await captureAs(page, 24)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 14)).toBeVisible()

    await captureAs(page, 25)
    await expect(ask(page), 'a capture takes the ask off the line').not.toBeVisible()
    await page.clock.runFor(9_000)
    await expect(ask(page), 'the ask does not return before the next 10-second pause').not.toBeVisible()
    await page.clock.runFor(1_000)
    await expect(askFor(page, 15), 'the ask returns at the next pause, with the count moved on').toBeVisible()
  })

  test('Not Now hides the ask until 10 more cards are in the section', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 5, 13]) })
    await captureAs(page, 24)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 14)).toBeVisible()

    await notNow(page).click()
    await expect(ask(page), 'Not Now takes the ask off the line').not.toBeVisible()
    for (let card = 25; card <= 33; card += 1) await captureAs(page, card)
    await page.clock.runFor(10_000)
    await expect(ask(page), 'nine cards after Not Now, 23 in the section, keep the ask hidden').not.toBeVisible()
    await captureAs(page, 34)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 24), 'the tenth card after Not Now brings the ask back at the next pause').toBeVisible()
  })

  test('a box change clears Not Now, so the ask comes back at the next pause', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 5, 13]), six: 'undeclared' })
    await captureAs(page, 24)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 14)).toBeVisible()

    await notNow(page).click()
    await expect(ask(page), 'Not Now takes the ask off the line').not.toBeVisible()
    await pickBox(page, 6)
    await pickBox(page, 5)
    await captureAs(page, 25)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 15), 'a box change clears Not Now, so 15 cards asks again').toBeVisible()
  })

  /** Presses Capture `n` times, each awaited to the card it lands as, `first` onward. A request on the
   *  wire is not enough: Capture swallows a press while the save before it is still out. */
  async function captureMany(page: Page, first: number, n: number): Promise<void> {
    for (let card = first; card < first + n; card += 1) await captureAs(page, card)
  }

  test('a new section after Not Now is a fresh count: the ask comes back at 11 cards in it', async ({ page }) => {
    await page.clock.install()
    const wire = await open(page, { spans: sectionsHolding([5, 5, 13]) })
    await captureAs(page, 24)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 14)).toBeVisible()
    await notNow(page).click()

    // Pick section 2 and start a section after it: the new divider reuses ordinal 3.
    await page.keyboard.press('[')
    await expect(sectionRow(page)).toContainText('Rares')
    const answered = startsSection(page)
    await page.evaluate(() => {
      const w = window as unknown as { __drawNow: () => void }
      const real = MessagePort.prototype.postMessage
      MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown) {
        setTimeout(() => real.call(this, message), 300) // keep: React draws the answer late on purpose
      }
      w.__drawNow = () => (MessagePort.prototype.postMessage = real)
    })
    await page.keyboard.press('s')
    await answered
    expect(wire.opens).toHaveLength(1)
    // The answer is in and not yet drawn: a press now still goes into the new section.
    await captureAs(page, 11)
    await page.evaluate(() => (window as unknown as { __drawNow: () => void }).__drawNow())
    await captureMany(page, 12, 10)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 11), 'the new section 3 holds 11 cards, and Not Now was for the old one').toBeVisible()
  })

  test('Not Now leaves the note line empty, and the old receipt does not come back', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 5, 13]) })
    const answered = startsSection(page)
    await page.keyboard.press('s')
    await answered
    await expect(page.locator('.capture-section-note')).toContainText('from card')
    await captureMany(page, 24, 11)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 11, 4)).toBeVisible()

    await notNow(page).click()
    await expect(ask(page)).not.toBeVisible()
    await expect(page.locator('.capture-section-note'), 'the line stays empty').not.toContainText('from card')
  })

  test('at 10 cards the section does not ask, and the 11th card does', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 5, 9]) })
    await captureAs(page, 20)
    await page.clock.runFor(10_000)
    await expect(ask(page), 'ten cards is not more than 10').not.toBeVisible()

    await captureAs(page, 21)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 11), 'the 11th card asks at the pause').toBeVisible()
  })

  test('no ask while the section halt is up, and the capture after Keep asks at its own pause', async ({ page }) => {
    await page.clock.install()
    await open(page, { spans: sectionsHolding([5, 13, 0]) })
    await sectionRow(page).click()
    await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
    await expect(sectionRow(page)).toContainText('Rares')
    await captureAs(page, 19)

    // The pick expires, and a press under the halt takes no photo.
    await page.clock.runFor(31 * 60_000)
    await page.keyboard.press('c')
    await expect(page.locator('.capture-halt')).toBeVisible()
    await page.clock.runFor(10_000)
    await expect(ask(page), 'no ask while the section halt is up').not.toBeVisible()

    await page.getByRole('button', { name: 'Keep Rares' }).click()
    await expect(page.locator('.capture-halt')).toHaveCount(0)
    await captureAs(page, 20)
    await page.clock.runFor(10_000)
    await expect(askFor(page, 15, 2), 'the capture after Keep asks at its own pause, for section 2').toBeVisible()
  })

  test('no ask while a photo is still saving, and the ask waits for that capture to land', async ({ page }) => {
    await page.clock.install()
    const wire = await open(page, { spans: sectionsHolding([5, 5, 13]), holdGrabAt: 2 })
    await captureAs(page, 24)
    await page.clock.runFor(5_000)
    // The second capture's photo is held mid-save, so the Section button is off.
    await page.keyboard.press('c')
    await expect.poll(() => wire.grabHeld(), 'the second photo is held mid-save').toBe(true)
    await page.clock.runFor(5_000)
    await expect(ask(page), 'no ask while the photo is still saving').not.toBeVisible()

    await wire.releaseGrab()
    await expect(page.locator('.capture-undo-row').first()).toHaveAttribute('aria-label', /Card 25$/)
    await page.clock.runFor(9_000)
    await expect(ask(page), 'no ask 9 seconds after the photo landed').not.toBeVisible()
    await page.clock.runFor(1_000)
    await expect(askFor(page, 15), 'the ask 10 seconds after the photo landed').toBeVisible()
  })
})

/* THE BACKGROUND READER'S SWITCH (docs/specs/identify-engine-pick.md, section 8), a row on the Rig
 * panel. No box is open, so the panel is shown on arrival. */
test.describe('Background Match', () => {
  const row = (page: Page) => page.getByRole('switch', { name: /Background Match/ })

  test('holds its height while the switch state loads, and reads Off by default', async ({ page }) => {
    const wire = await open(page, { boxes: [], holdSweep: true, bare: true })
    await expect(row(page)).toBeVisible()
    await expect(row(page)).toBeDisabled()
    await settleMotion(page) // the Rig panel rises as it mounts, and a box read on a moving row is off by a float step
    const before = await boxOf(row(page))
    wire.releaseSweep()
    await expect(row(page)).toBeEnabled()
    await expect(row(page)).toContainText('Off')
    await expect(row(page)).toHaveAttribute('aria-checked', 'false')
    await settleMotion(page)
    expect((await boxOf(row(page))).height, 'the row changed height when the state arrived').toBe(before.height)
    /* the free reader files the cards it matches, so the hover text says so */
    await expect(row(page)).toHaveAttribute('title', /\bfiles?\b|identif/i)
    await expect(row(page)).not.toHaveAttribute('title', /never changes a card/i)
  })

  test('a press calls PUT with the flipped state and shows it', async ({ page }) => {
    const wire = await open(page, { boxes: [], bare: true })
    await expect(row(page)).toBeEnabled()
    expect(wire.sweepPuts, 'nothing is written before a press').toEqual([])
    await row(page).click()
    await expect(row(page)).toContainText('On')
    await expect(row(page)).toHaveAttribute('aria-checked', 'true')
    await row(page).click()
    await expect(row(page)).toContainText('Off')
    expect(wire.sweepPuts).toEqual([{ on: true }, { on: false }])
  })
})

/* THE CAPTURE HEAD'S THIRD COUNTER, "matched" (owner ruling: fixed width, one word, no mechanism noun). */
const matchedStat = (page: Page, label: string): Locator => page.locator('.capture-odo .bn-stat').filter({ hasText: label })
const bgSwitch = (page: Page) => page.getByRole('switch', { name: /Background Match/ })
/** Document-relative: a real click scrolls the window, and a viewport box would read that as a move. */
const boxOf = async (l: Locator) =>
  l.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height }
  })

/* 1. WITH THE SWITCH ON: the number is the route's `matched_here`, it follows the route without a reload,
   the read names this sitting's keys, and 9 -> 10 does not change the box. */
test('matched: the head shows the sitting\'s matched count live, in a box of fixed width', async ({ page }) => {
  const sweep = await stubMatched(page, 12, { matchedHere: 9 })
  await page.goto('/#/capture')
  await settleFonts(page)
  const matched = matchedStat(page, 'matched')
  await expect(matched).toHaveCount(1)
  await expect(matched.locator('.bn-stat-value')).toHaveText('9')
  expect(sweep.asked.at(-1), 'the read is scoped to this sitting\'s keys').toBe(Array.from({ length: 12 }, (_, i) => `3/${i + 1}`).join(','))
  const before = await boxOf(matched)
  sweep.matchedHere = 10
  await expect(matched.locator('.bn-stat-value')).toHaveText('10', { timeout: 8_000 }) // keep: waits one 3s poll tick, no reload
  const after = await boxOf(matched)
  expect(after.width, 'the counter grew a digit and its box changed width').toBe(before.width)
  expect(after.x).toBe(before.x)
  expect(await matched.locator('.bn-stat-value').evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toContain('tabular-nums')
})

/* 2. WITH THE SWITCH OFF: no counter, and flipping the switch moves neither of the other two. */
test('matched: absent while the switch is off, and the flip moves neither other counter', async ({ page }) => {
  await stubMatched(page, 12, { on: false, matchedHere: 4 })
  await page.goto('/#/capture')
  await settleFonts(page)
  await expect(bgSwitch(page)).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('.capture-odo .bn-stat')).toHaveCount(2)
  await expect(page.locator('.capture-odo')).not.toContainText('matched')
  await settleMotion(page)
  const [cap0, next0] = [await boxOf(matchedStat(page, 'captured')), await boxOf(matchedStat(page, 'next card'))]
  await bgSwitch(page).click()
  await expect(matchedStat(page, 'matched')).toHaveCount(1)
  await settleMotion(page)
  const [cap1, next1] = [await boxOf(matchedStat(page, 'captured')), await boxOf(matchedStat(page, 'next card'))]
  expect(cap1, 'captured moved when the matched counter appeared').toEqual(cap0)
  expect(next1, 'next card moved when the matched counter appeared').toEqual(next0)
  await bgSwitch(page).click()
  await expect(page.locator('.capture-odo .bn-stat')).toHaveCount(2)
})

/* No mechanism words: the label is the one word, a number over it, no mechanism noun beside it. */
test('matched: the counter reads a number over "matched" and nothing else', async ({ page }) => {
  await stubMatched(page, 3, { matchedHere: 2 })
  await page.goto('/#/capture')
  await expect(matchedStat(page, 'matched')).toHaveCount(1)
  await expect(matchedStat(page, 'matched')).toHaveText(/^\s*2\s*matched\s*$/)
})

/* A FAILED FIRST READ OF THE SWITCH RECOVERS. The row says "Unavailable" and is pressable; the press reads
   again at once, and once a read lands the switch works and the matched counter appears. */
test('Background Match: a failed first read shows Unavailable, a press re-reads, then the switch works', async ({ page }) => {
  const sweep = await stubMatched(page, 5, { on: false, matchedHere: 3 })
  let reads = 0
  let failing = true // every read of the switch fails until the test lets one through
  await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, (route) => {
    /* the switch's own read carries no `keys`; the counter's poll does, and is not the read under test */
    if (route.request().method() !== 'GET' || new URL(route.request().url()).searchParams.has('keys')) return route.fallback()
    reads += 1
    if (failing) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"boom","message":"no"}}' })
    return route.fallback()
  })
  /* The narrow rig card, where the word has the least room. */
  await setViewport(page, { width: 820, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/#/capture')
  const row = page.getByRole('switch', { name: /Background Match/ })
  await expect(row).toContainText('Unavailable')
  await expect(row).toBeEnabled()
  /* A desk browser that draws its scrollbars takes about 15px from the row, and this headless one draws none. */
  await page.addStyleTag({ content: '.capture-row-switch { width: 280px !important; }' })
  await settleFonts(page)
  /* The word is end-aligned, so a clip takes its START, which no scroll width counts. */
  const cut = await row.locator('.capture-val').evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const word = range.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return Math.max(box.left - word.left, word.right - box.right)
  })
  expect(cut, 'pixels of "Unavailable" cut off').toBeLessThanOrEqual(0.5)
  failing = false
  const before = reads
  await row.click()
  await expect(row).toContainText('Off')
  expect(reads, 'the press read again').toBeGreaterThan(before)
  await row.click()
  await expect(row).toContainText('On')
  expect(sweep.on).toBe(true)
  await expect(page.locator('.capture-odo .bn-stat').filter({ hasText: 'matched' }).locator('.bn-stat-value')).toHaveText('3')
})

/* S UNDER A CAPTURE DIALOG STARTS NO SECTION: the person is answering a question about something else. */
for (const dialog of ['Remove', 'Clear'] as const) {
  async function dialogUp(page: Page) {
    if (dialog === 'Remove') {
      await page.getByRole('button', { name: 'Capture', exact: true }).click()
      await page.getByRole('button', { name: /^Remove just this card/ }).first().click()
    } else {
      await page.getByRole('button', { name: /^Clear( Setup)?$/ }).click()
    }
    const up = page.getByRole('heading', { name: dialog === 'Remove' ? 'Remove just this card?' : 'Clear the setup?' })
    await expect(up).toBeVisible()
    return up
  }

  test(`with the ${dialog} dialog open, S starts no new section`, async ({ page }) => {
    const wire = await open(page)
    const up = await dialogUp(page)
    await page.keyboard.press('s')
    await afterPaint(page)
    await page.keyboard.press('Escape')
    await expect(up).toBeHidden()
    expect(wire.opens, `s started a new section behind the ${dialog} dialog`).toEqual([])
  })

  test(`control: once the ${dialog} dialog closes, S starts a section again`, async ({ page }) => {
    const wire = await open(page)
    const up = await dialogUp(page)
    await page.keyboard.press('Escape')
    await expect(up).toBeHidden()
    await page.keyboard.press('s')
    await expect.poll(() => wire.opens.length).toBe(1)
  })
}

/* S AND C WAIT FOR EACH OTHER. A card sent while the divider is still being written, or a divider written
 * while the card before it is still being saved, lands on the wrong side of it, and every later card is off. */
test('C pressed while S is still being written sends the card into the new section', async ({ page }) => {
  await open(page, { spans: sectionsHolding([3, 5, 2]) })
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Rares')
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/boxes\/5\/sections/, async (route) => {
    await gate
    return route.fallback()
  })
  const posts = capturePosts(page) as { section?: string }[]
  const asked = page.waitForRequest((r) => r.method() === 'POST' && /\/boxes\/5\/sections/.test(r.url()))
  await page.keyboard.press('s')
  await asked
  await page.keyboard.press('c')
  await afterPaint(page)
  release()
  await expect.poll(() => posts.length).toBe(1)
  // The mock keys the divider after Rares "9-2" (card 9 already starts the last section).
  expect(posts[0]?.section, 'the card was not sent into the section S made').toBe('9-2')
})

test('S pressed while a card is still being captured writes the divider after that card', async ({ page }) => {
  const wire = await open(page, { holdGrab: true })
  const order: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'POST') return
    if (/\/capture$/.test(r.url())) order.push('card')
    if (/\/boxes\/5\/sections/.test(r.url())) order.push('divider')
  })
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Rares')
  await page.keyboard.press('c')
  await expect.poll(wire.grabHeld).toBe(true)
  await page.keyboard.press('s')
  await afterPaint(page)
  await wire.releaseGrab()
  await expect.poll(() => order.length).toBe(2)
  expect(order, 'the divider went to the store before the card in front of it').toEqual(['card', 'divider'])
})

/* A SAVE ANSWER IS ABOUT ITS OWN BOX. A card of box 5 landing late says nothing about box 6's dropped pick. */
test('a card of one box landing late leaves the other box\'s dropped-pick warning on screen', async ({ page }) => {
  const six = {
    ...sixRow('empty-last'),
    cards: 5,
    fill: 5,
    on_hand: 5,
    next_index: 6,
    sections_detail: [
      { section: 1, start: 1, end: 3, count: 3, name: null, div: '1' },
      { section: 2, start: 4, end: null, count: 2, name: null, div: '4' },
    ] as Span[],
  }
  await open(page, { boxes: [BOX, six] })
  await pickBox(page, 6)
  await expect(page.locator('.capture-box-val')).toContainText('Second drawer')
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 1 of 2')
  await pickBox(page, 5)
  await expect(page.locator('.capture-box-val')).toContainText('Sub-box test')
  // Box 6 was spaced anew elsewhere: its stored pick names a layout the box no longer has. The second pick of
  // box 6 reads that from the row already held, so no box read has to answer first.
  await storePick(page, { bid: 16, token: 'six0' })
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/capture$/, async (route) => {
    await gate
    return route.fallback()
  })
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  /* `b` asks for the boxes again, and Enter before that answer picks off the old row. */
  const boxesRead = page.waitForResponse((r) => r.request().method() === 'GET' && /\/boxes$/.test(r.url()))
  await page.keyboard.press('b')
  await boxesRead
  await afterPaint(page)
  await page.keyboard.type('6')
  await page.keyboard.press('Enter')
  const warning = page.locator('.capture-refused').filter({ hasText: 'Your pick is gone.' })
  await expect(warning).toBeVisible()
  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && /\/capture$/.test(r.url()))
  release()
  await answered
  await afterPaint(page)
  await expect(warning, "box 5's saved card cleared box 6's warning").toBeVisible()
})

/* ANOTHER WINDOW PUTS A DIVIDER IN FRONT, THE PICKED KEY STAYS, AND A BOX FIELD OPENED AND CLOSED READS IT.
 * No card and no S has been pressed since. */
test('S on a pick from before another window changed the dividers writes no divider, and says the pick is gone', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page)
  wire.otherWindow(namedAt(sectionsHolding([2, 3, 5, 0]), 3))
  const read = page.waitForResponse(/\/boxes$/)
  await page.keyboard.press('b')
  await read
  await page.keyboard.press('Escape')
  await expect(sectionRow(page), 'control: the row follows the picked divider as soon as it is read').toContainText('Section 3 of 4')
  await expect(sectionRow(page)).toContainText(cardN(6))
  await page.keyboard.press('s')
  await expect.soft(sectionRow(page), 'S does not say that the pick is gone').toContainText('Your pick is gone.')
  expect(wire.opens, 'S sent the old pick under the new layout token').toEqual([])
  await expect
    .soft(sectionNoteLine(page), 'the note does not say to choose a section before the next S')
    .toContainText('No section was started. Choose a section in the Section row, then press Section.')
  // The row has fallen back to the last section, so the next card fed must take no photo.
  await feed(page, CARD)
  await expect.soft(stageWarn(page), 'the first card after that S was photographed into the last section').toContainText('1 card passed')
  expect(posts).toEqual([])
  // A section is chosen, so the note has nothing left to ask for but the S.
  await page.keyboard.press('[')
  await expect(sectionRow(page), 'control: a section is chosen').toContainText('Section 3 of 4')
  await expect.soft(sectionNoteLine(page), 'the note still asks for a section').not.toContainText('Choose a section')
  await expect
    .soft(sectionNoteLine(page), 'the note does not ask for the S alone')
    .toContainText('No section was started. Press Section again.')
  // Declined once: the card after it is photographed.
  await feed(page, CARD - 40)
  await expect.poll(() => posts.length, 'every later card is declined too').toBe(1)
})

/* A HELD PHOTO IS NAMED BY THE BOX'S NAME AND THE CARD NUMBER THE SCREEN SHOWED. */
test('a photo that is not saved names the box by name and the picked section\'s next card', async ({ page }) => {
  await open(page, { spans: sectionsHolding([3, 5, 2]) })
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Rares')
  // Rares holds 5 cards, so the next card there is its card 6 (D260). Counted through the box it would be 9.
  await expect(headerNext(page)).toHaveText(/(^|\D)6$/)
  await page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    }),
  )
  await page.keyboard.press('c')
  const held = page.locator('.capture-unsaved')
  await expect(held).toContainText('was not saved')
  await expect.soft(held, 'the notice does not name the section').toContainText(/Section 2(?!\d)/)
  await expect.soft(held, 'the notice names another card number than the screen did').toContainText(cardN(6))
  await expect.soft(held, 'the notice counts through the box').not.toContainText(cardN(9))
  await expect(held).toContainText('Sub-box test')
  await expect(held).not.toContainText(/Box 5\b/)
})

/* A PRESS WITH THE CAMERA OFF ANSWERS. No standing line comes back (capture-app.md): the answer is to the press. */
test('C with a box picked and the camera off says the camera is why, and sends nothing', async ({ page }) => {
  await open(page, { bare: true })
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /Sub-box test/ })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  await expect(page.locator('.capture-box-val')).toContainText('Sub-box test')
  const posts = capturePosts(page)
  const before = await linesSaying(page, /camera/i)
  await page.keyboard.press('c')
  await expect.poll(() => linesSaying(page, /camera/i), { message: 'the press got no answer about the camera' }).toBeGreaterThan(before)
  expect(posts).toEqual([])
})

/** Box 5's newest card, as the box read gives it after a reload with no sitting: what a U that forgot its divider
 *  would delete. Returns the card deletes sent. */
async function headCard(page: Page, index: number): Promise<string[]> {
  const deletes: string[] = []
  await page.route(/\/inventory\/5$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards: { [`5/${index}`]: { box: 5, index, cid: 'ab'.repeat(32), capture_id: null, state: 'captured' } }, listings: {} }),
    }),
  )
  await page.route(/\/inventory\/5\/\d+(\?.*)?$/, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    deletes.push(new URL(route.request().url()).pathname)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ deleted: `5/${index}`, box: 5, index, on_hand: index - 1 }),
    })
  })
  return deletes
}

test('after a reload U still takes back the divider S just added, and no card', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 3, 2]) })
  const deletes = await headCard(page, 10)
  await page.keyboard.press('s')
  await expect(sectionRow(page)).toContainText('Section 4 of 4')
  await page.reload()
  await expect(page.locator('.capture-undo-row')).toHaveCount(1)
  await page.keyboard.press('u')
  await expect.poll(() => wire.closes.length + deletes.length).toBe(1)
  expect(deletes, 'U deleted a card and its photo in place of the divider').toEqual([])
  expect(wire.closes).toEqual([{ box: '5', div: '11', leaving: undefined }])
})

test('control: a divider with a card behind it is not taken back by U after a reload', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 3, 2]) })
  const deletes = await headCard(page, 10)
  await page.keyboard.press('s')
  await expect(sectionRow(page)).toContainText('Section 4 of 4')
  await page.keyboard.press('c')
  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute('aria-label', /Card 11$/)
  await page.reload()
  await expect(page.locator('.capture-undo-row')).toHaveCount(1)
  await page.keyboard.press('u')
  await expect.poll(() => wire.closes.length + deletes.length).toBe(1)
  expect(wire.closes, 'a divider a card is behind was taken out').toEqual([])
})

test('Background Match: a press whose answer is lost says so and shows what the store holds', async ({ page }) => {
  await open(page)
  let on = false
  await page.route(/\/pipeline\/match\/sweep$/, (route) => {
    if (route.request().method() === 'PUT') {
      on = true // the server took it, and the answer never came back
      return route.abort('connectionreset')
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on, running: on, matched: 0 }) })
  })
  const rig = page.locator('.capture-rig-summary')
  if ((await rig.getAttribute('aria-expanded')) === 'false') await rig.click()
  const toggle = bgSwitch(page)
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  const words = /could ?n[o\u2019']t|did ?n[o\u2019']t|no answer|not reach|lost|failed/i
  const before = await linesSaying(page, words)
  await toggle.click()
  await expect.poll(() => linesSaying(page, words), { message: 'the failed press said nothing' }).toBeGreaterThan(before)
  await expect(toggle, 'the switch shows the old state').toHaveAttribute('aria-checked', 'true')

  // The same press again, and now the re-read fails too: nothing the toast says may rest on that read.
  await page.route(/\/pipeline\/match\/sweep$/, (route) => route.abort('connectionreset'))
  await toggle.click()
  await expect(toggle, 'a switch nothing could read still shows a state').toContainText('Unavailable')
  await expect(
    page.getByText('The switch now shows what the store holds'),
    'the toast claims what the switch shows',
  ).toHaveCount(0)
})

/* ---- A CARD IS PHOTOGRAPHED INTO THE RIGHT PLACE, OR THE SCREEN STOPS AND SAYS WHY ---- */

const PICKS_KEY = 'banchi.capture.sections'
const HALF_AN_HOUR_AND_MORE = 31 * 60_000

/** Rewrites a stored pick under the live screen, box 5's unless `bid` names another: `ageMs` puts its clock
 *  back, as a pause would, and `token` names another layout, as a re-space elsewhere would. With no entry it
 *  writes one, as a second tab. */
async function storePick(page: Page, patch: { ageMs?: number; token?: string; div?: string; bid?: number }): Promise<void> {
  await page.evaluate(
    ({ key, entry, ageMs, token, div }) => {
      // eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST.
      const all = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, { div: string; at: number; token: string }>
      const held = all[entry] ?? { div: '6', at: 0, token: 'tok1' }
      all[entry] = { div: div ?? held.div, at: Date.now() - ageMs, token: token ?? held.token }
      // eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST.
      localStorage.setItem(key, JSON.stringify(all))
    },
    { key: PICKS_KEY, entry: `bid:${patch.bid ?? BOX.bid}`, ageMs: patch.ageMs ?? 0, token: patch.token, div: patch.div },
  )
}

const storedPick = (page: Page, box: string) =>
  page.evaluate(
    // eslint-disable-next-line no-restricted-syntax -- READING THE KEY UNDER TEST.
    ([store, at]) => (JSON.parse(localStorage.getItem(store!) ?? '{}') as Record<string, { div: string; token: string }>)[at!],
    [PICKS_KEY, box],
  )

async function pickRares(page: Page): Promise<void> {
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
  await expect(sectionRow(page)).toContainText('Rares')
}

/** Keeps every request that matches back until the returned release, then hands it to the handler below. */
async function holdRoute(page: Page, url: RegExp, method = 'POST'): Promise<() => void> {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback()
    await gate
    return route.fallback()
  })
  return release
}

/** Motion armed on an empty stand, its baseline taken. */
async function motionOn(page: Page): Promise<void> {
  await armMotion(page)
  await injectScene(page)
  const hud = page.locator('.capture-motion-hud')
  await expect(hud).toContainText('fires 0')
  await expect(hud).not.toContainText('baseline pending')
}

/** Puts a picture in front of the lens: a new one is a new card to the motion machine. */
const feed = (page: Page, level: number) =>
  page.evaluate((base) => {
    ;(window as unknown as { __scene: { base: number } }).__scene.base = base
  }, level)

const halted = (page: Page) => page.locator('.capture-halt')
const passedLine = (page: Page) => page.locator('.capture-halt-count')
const useLast = (page: Page) => page.getByRole('button', { name: 'Use the last section' })

type Posted = { section?: string; layout_token?: string; capture_id?: string }

test('a card whose answer re-keys the box leaves an expired pick expired, and the next press stops', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/capture$/, async (route) => {
    await gate
    wire.bumpToken()
    const label = 'Box 5, Section 2, Card 11'
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 5, index: 11, key: '5/11', label, section: 2, card: 11, section_div: '6', layout_token: 'tok2',
        new_box: false, created: true, photo: '/tmp/5-11.jpg', capture_id: null,
        place: { box_total: 11, located: true, label },
      }),
    })
  })
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  // The sitting ends while the save is out.
  await storePick(page, { ageMs: HALF_AN_HOUR_AND_MORE })
  release()
  await expect.poll(async () => (await storedPick(page, 'bid:15'))?.token, { message: 'the answer did not re-key the pick' }).toBe('tok2')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await page.keyboard.press('c')
  await expect(halted(page), 'a re-keyed pick was stamped fresh').toContainText('your section pick expired')
  expect(posts).toHaveLength(1)
})

test('a press before the box list answers sends the stored pick and its token', async ({ page }) => {
  await open(page)
  await pickRares(page)
  const release = await holdRoute(page, /\/boxes$/, 'GET')
  await page.reload()
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()
  await connectCanvasCamera(page)
  const posts = capturePosts(page) as Posted[]
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  release()
  expect(posts[0], 'the card was sent with no section, so it files last').toMatchObject({ section: '6', layout_token: 'tok1' })
})

test('a stored pick written by another tab is not sent once the sections are on screen', async ({ page }) => {
  await open(page)
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
  await storePick(page, { div: '6' })
  const posts = capturePosts(page) as Posted[]
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]?.section, 'the card went to a section this screen does not show').toBeUndefined()
})

test('U on an S whose pick has since expired brings no pick back without the stop', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await page.keyboard.press('s')
  await expect(sectionRow(page)).toContainText('Section 3 of 4')
  await storePick(page, { ageMs: HALF_AN_HOUR_AND_MORE })
  await page.keyboard.press('u')
  await expect.poll(() => wire.closes.length).toBe(1)
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect(halted(page), 'U stamped the old pick fresh').toContainText('your section pick expired')
  await expectRowUnderStop(page, 'Section 3 of 3')
  expect(posts).toEqual([])
})

test('the motion fire that trips the expired-pick stop is counted at the stop', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  await storePick(page, { ageMs: HALF_AN_HOUR_AND_MORE })
  await feed(page, CARD)
  await expect(halted(page)).toContainText('your section pick expired')
  await expect(passedLine(page), 'the card that tripped the stop is not counted').toContainText('1 card')
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page), 'S is asked for in front of the card set aside').toContainText(
    'No section was started. Choose a section above, capture the card from before you pressed Section, then press Section.',
  )
})

test('a motion card refused section_gone is photographed again, under a new id, once the section is chosen', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  wire.bumpToken()
  const posts = capturePosts(page) as Posted[]
  expect(await unloadPrevented(page), 'control: with nothing owed the page asks nothing').toBe(false)
  await feed(page, CARD)
  await expect(halted(page)).toContainText('Nothing was written')
  await expect.poll(() => unloadPrevented(page), { message: 'the stop holds a refused card, and a reload does not ask' }).toBe(true)
  await useLast(page).click()
  await expect.poll(() => posts.length, { message: 'the card at the lens was never taken again' }).toBe(2)
  expect(posts[1]?.section).toBeUndefined()
  expect(posts[1]?.capture_id, 'the refused id was reused').not.toBe(posts[0]?.capture_id)
  await expect.poll(() => unloadPrevented(page), { message: 'the card is taken again, and the page still asks' }).toBe(false)
})

test('a held photo refused section_gone on Retry saving is re-aimed by the answer and saves', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  let first = true
  await page.route(/\/capture$/, (route) => {
    if (!first) return route.fallback()
    first = false
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    })
  })
  const posts = capturePosts(page) as Posted[]
  await page.keyboard.press('c')
  const retry = page.getByRole('button', { name: 'Retry saving' })
  await expect(retry).toBeVisible()
  wire.bumpToken()
  await retry.click()
  await expect(useLast(page), 'the refused held photo is offered no section to go to').toBeVisible()
  await useLast(page).click()
  await retry.click()
  await expect(page.locator('.capture-unsaved'), 'the held photo is refused for good').toHaveCount(0)
  expect(posts.at(-1)?.section).toBeUndefined()
})

/* The stop is answered three ways: its own Keep, or a section picked in the Section list by press or by option key. */
for (const by of ['', ', and a press in the Section list answers it', ', and an option key in the Section list answers it'] as const) test(`under a section stop a held photo waits for the section, and the words and the press say so${by}`, async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  let first = true
  await page.route(/\/capture$/, (route) => {
    if (!first) return route.fallback()
    first = false
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    })
  })
  const posts = capturePosts(page) as Posted[]
  await page.keyboard.press('c')
  const retry = page.getByRole('button', { name: 'Retry saving' })
  const notice = page.locator('.capture-unsaved')
  // The server's stop names the press and holds it, so the notice only says which photo is not saved.
  await expect(halted(page).locator('.capture-halt-text')).toContainText('then press Retry saving')
  await expect(notice).toContainText('Nothing after it was sent.')
  await expect.soft(notice, 'the notice says the press a second time').not.toContainText('Press Retry saving.')
  const undoNote = page.locator('.capture-undo-note')
  // With no section stop, U waits on the save and says so.
  await page.keyboard.press('u')
  await expect(undoNote).toContainText('Retry saving first')
  wire.bumpToken()
  await retry.click()
  await expect(halted(page)).toContainText('changed after a re-space')
  await expect.soft(page.getByText('Retry saving first', { exact: true }), 'the line under Section names a press that is off').toHaveCount(0)
  await page.keyboard.press('u')
  await expect.soft(undoNote, 'U names a press that is off').not.toContainText('Retry saving first')
  await expect.soft(undoNote, 'U does not say that a section comes first').toContainText(/choose a section/i)
  const steps = 'Choose a section, then press Retry saving.'
  await expect.soft(notice, 'the notice names a press that is refused again').toContainText(steps)
  await expect.soft(page.locator('.capture-block'), 'a Setup block repeats the stop').toHaveCount(0)
  await expect.soft(retry, 'a press that is refused again is offered').toBeDisabled()
  if (by === '') await page.getByRole('button', { name: 'Keep Rares' }).click()
  else {
    await sectionRow(page).click()
    const first = page.locator('.capture-opt').filter({ hasText: /Section 1 of 3/ })
    await expect(first, 'the Section list does not open over the held photo').toBeVisible()
    await expect(first, 'the section cannot be picked over the held photo').toBeEnabled()
    if (by.includes('option key')) await page.keyboard.press('1')
    else await first.click()
  }
  await expect(halted(page), 'the answer did not take the stop down').toHaveCount(0)
  await expect(notice).toContainText('Press Retry saving.')
  await expect(page.getByText('Choose a section first.', { exact: true }), 'a chosen section is still asked for').toHaveCount(0)
  await retry.click()
  await expect(notice, 'the held photo is refused for good').toHaveCount(0)
  // Keep sends the photo to Rares, and the list's pick to the front section.
  expect(posts.at(-1), 'the held photo does not go to the section chosen').toMatchObject({ section: by === '' ? '6' : '1', layout_token: 'tok2' })
})

test('a photo the store already holds leaves a section stop up, and the stop counts that card', async ({ page }) => {
  await open(page)
  await pickRares(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  let first = true
  await page.route(/\/capture$/, async (route) => {
    if (!first) return route.fallback()
    first = false
    await gate
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'photo_already_stored', message: 'That photo is stored already.' } }),
    })
  })
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  await storePick(page, { ageMs: HALF_AN_HOUR_AND_MORE })
  await page.keyboard.press('s')
  await expect(halted(page)).toContainText('your section pick expired')
  release()
  await expect(halted(page).locator('.capture-inline-count'), 'the card that was not recorded is in no count').toHaveText('1 card')
  await expect(halted(page), 'the answer took the section stop down').toContainText('your section pick expired')
  await page.getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await captureLands(page, posts)
})

test('under a section stop a photo held for a full disk still names the full disk', async ({ page }) => {
  await open(page)
  await pickRares(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/capture$/, async (route) => {
    await gate
    return route.fulfill({
      status: 507,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'disk_full', message: "The Mac's disk is full. Free some space, then check what was saved and try again." } }),
    })
  })
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  await storePick(page, { ageMs: HALF_AN_HOUR_AND_MORE })
  await page.keyboard.press('s')
  await expect(halted(page)).toContainText('your section pick expired')
  release()
  const notice = page.locator('.capture-unsaved')
  await expect(notice).toContainText(/choose a section/i)
  await expect.soft(notice, 'the full disk is not named').toContainText(/disk .*full/i)
  await expect.soft(notice, 'nothing says to free space').toContainText(/free .*space/i)
})

test('key mode: a card refused at a section stop is asked for in front of the S pressed under that stop', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  wire.bumpToken()
  await page.keyboard.press('c')
  await expect(halted(page)).toContainText('Nothing was written')
  await page.keyboard.press('s')
  const note = sectionNoteLine(page)
  await expect.soft(note, 'the note under the stop does not ask for the refused card').toContainText('card from before you pressed Section')
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(note, 'after Keep the note does not ask for the refused card').toContainText(/card from before you pressed Section|passed before you pressed Section/)
})

test('a fire declined while the refused card was saving means that card is counted, not taken again', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  const release = await holdRoute(page, /\/capture$/)
  wire.bumpToken()
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await feed(page, CARD - 40)
  await expect(page.locator('.capture-motion-hud')).toContainText('dropped 1')
  release()
  await expect(halted(page)).toContainText('Nothing was written')
  await expect(halted(page), 'another card is at the lens').not.toContainText('photographed again')
  await expect(passedLine(page), 'the stop does not state the one total').toContainText(
    '2 cards passed and were not saved. Set them aside and re-feed them after you choose a section.',
  )
  await expect(stageWarn(page), 'a second warning is drawn under the stop').toHaveCount(0)
  await useLast(page).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(stageWarn(page), "the answered stop dropped its own card from the count").toContainText('2 cards passed and were not saved')
  await afterPaint(page)
  expect(posts).toHaveLength(1)
})

/** The next photo is refused for its Finish claim, which no second send can mend. */
const refuseClaim = (page: Page, code = 'variant_invalid') =>
  page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code, message: 'The photo was refused.' } }),
    }),
  )

for (const [name, code, way, when] of [
  ['offers Close and names no resume', 'variant_invalid', 'Reload the page', 'after you reload'],
  [
    'on the wrong address names the address, not a reload',
    'origin_not_allowed',
    'Open the page at the address the server expects',
    'after you open the page at the address the server expects',
  ],
] as const) {
  test(`a lost camera over a photo that cannot be sent ${name}`, async ({ page }) => {
    await open(page)
    await refuseClaim(page, code)
    await page.keyboard.press('c')
    await expect(halted(page)).toContainText(way)
    // Takes the server's banner down, so the lost camera can raise its own.
    await halted(page).locator('.capture-resume').click()
    await expect(halted(page)).toHaveCount(0)
    await motionOn(page)
    await page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true })
      stream.getVideoTracks()[0]!.dispatchEvent(new Event('ended'))
    })
    await expect(halted(page)).toContainText('the camera stopped sending video')
    await expect.soft(halted(page).getByRole('button', { name: 'Close', exact: true }), 'Close waits for a camera it does not need').toBeEnabled()
    const middle = async (name: string) => {
      const box = (await halted(page).getByRole('button', { name, exact: true }).boundingBox())!
      return box.x + box.width / 2
    }
    expect.soft(Math.abs((await middle('Close')) - (await middle('Reopen the camera'))), 'Close is off center under Reopen').toBeLessThan(1)
    await halted(page).getByRole('button', { name: 'Reopen the camera' }).click()
    await expect(halted(page).locator('.capture-resume-go')).toBeEnabled()
    await injectScene(page)
    await expect(page.locator('.capture-motion-hud')).not.toContainText('baseline pending')
    await feed(page, CARD)
    await expect.soft(passedLine(page).filter({ hasText: 'may have passed' }), 'the count line names a resume there is none of').toContainText(
      `Set it aside and re-feed it ${when}.`,
    )
    await expect.soft(halted(page).getByRole('button', { name: /^Resume captures/ }), 'a Resume that resumes nothing').toHaveCount(0)
    await halted(page).getByRole('button', { name: 'Close', exact: true }).click()
    await expect(halted(page)).toHaveCount(0)
  })
}

test('a lost camera over a held photo that can be sent holds Retry saving first, before and after the reopen', async ({ page }) => {
  await open(page)
  await page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    }),
  )
  await page.keyboard.press('c')
  // Takes the server's banner down, so the lost camera can raise its own.
  await halted(page).getByRole('button', { name: 'Resume captures' }).click()
  await expect(halted(page)).toHaveCount(0)
  await motionOn(page)
  await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true })
    stream.getVideoTracks()[0]!.dispatchEvent(new Event('ended'))
  })
  await expect(halted(page)).toContainText('the camera stopped sending video')
  await expect.soft(halted(page).locator('.capture-halt-text'), 'the words do not name Retry saving first').toContainText('Press Retry saving first.')
  const reopen = halted(page).getByRole('button', { name: 'Reopen the camera' })
  await expectRetrySavingFirst(halted(page), reopen)
  await reopen.click()
  await expect(halted(page).locator('.capture-resume-go'), 'scope: the camera is back').toBeEnabled()
  await expect(halted(page).getByRole('button', { name: 'Retry saving' }), 'the camera is back and the keyboard left Retry saving').toBeFocused()
})

/* A held photo that only a reload clears drops the line, so the other box's card is put by first. */
for (const [name, code, apart, when] of [
  ['is kept apart before the reload', 'variant_invalid', 'Keep the card for Section 2 of Sub-box test apart before you reload. ', 'after you reload'],
  [
    'gets no word to keep it apart where no reload is due',
    'origin_not_allowed',
    '',
    'after you open the page at the address the server expects',
  ],
] as const) {
  test(`beside a held photo that cannot be sent, another box's counted card ${name}`, async ({ page }) => {
    await open(page, { six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    await stallOne(page)
    await pickBox(page, 6)
    await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
    await refuseClaim(page, code)
    await feed(page, CARD)
    await expect(page.locator('.capture-unsaved')).toBeVisible()
    await expect(stageWarn(page).locator('.capture-refused')).toHaveText(
      '1 card never settled at the lens and was not photographed. ' +
        `${apart}It passed in Section 2 of Sub-box test, so pick that box and section before you feed it. Set it aside and feed it again ${when}.`,
    )
  })
}

test('a change of trigger with the section stop up keeps the count of cards that passed', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  wire.bumpToken()
  await feed(page, CARD)
  await expect(halted(page)).toContainText('Nothing was written')
  // The card at the lens is taken again by the answer, so nothing is set aside yet.
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('No section was started. Choose a section above, then press Section.')
  await feed(page, CARD - 40)
  // No card stands on the viewfinder, and the refused card passed before the stop: neither is "while stopped".
  await expect(passedLine(page), 'the stop names a resume it does not have, or leaves out the card from before you pressed Section').toContainText(
    '2 cards were not saved. Set them aside and choose a section. 1 of them passed before you pressed Section. Feed that one first, then do what the note under Section says for the rest.',
  )
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page), 'S is asked for in front of the cards set aside').toContainText(
    'No section was started. Choose a section above, capture the card from before you pressed Section, then press Section. The next card was not saved. Capture it after you press Section.',
  )
  await page.getByRole('button', { name: /Trigger/ }).click()
  await page.getByRole('button', { name: /^(key|manual)$/i }).click()
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'manual:c')
  await expect(passedLine(page), 'the count went with the mode').toContainText('2 cards')
})

/** Answers every removal of a card, U's and Remove's, as the store does for the newest card. */
/** `moved` makes the store's change to the dividers that a delete brings, and answers the keys that moved. */
async function mockRemovals(page: Page, moved?: () => { from: string; to: string }[]): Promise<void> {
  await page.route(/\/inventory\/\d+\/\d+(\/remove)?(\?.*)?$/, (route) => {
    const method = route.request().method()
    if (method !== 'DELETE' && method !== 'POST') return route.fallback()
    const index = Number(/\/inventory\/5\/(\d+)/.exec(route.request().url())?.[1])
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ deleted: `5/${index}`, box: 5, index, shifted: 0, next_index: index, on_hand: index - 1, dividers_moved: moved?.() }),
    })
  })
}

/* The newest card is removed after S, so the store moves the new divider down one. `U` then takes that divider out,
 * and no line may still send a card to the section it started. */
for (const step of ['landed', 'kept'] as const) {
  test(`after a delete moves the new divider, U on it leaves no ${step} step that names its section`, async ({ page }) => {
    const wire = await open(page, { spans: sectionsHolding([5, 5]), six: 'undeclared' })
    await motionOn(page)
    const posts = capturePosts(page)
    await feed(page, CARD)
    await expect.poll(() => posts.length).toBe(1)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await stallOne(page, 1, 1)
    // The pick is the last section, so the S takes the row to the section it starts.
    await page.keyboard.press('s')
    await expect(sectionRow(page)).toContainText('Section 3 of 3')
    await expect(sectionNoteLine(page)).toContainText('from card')
    if (step === 'landed') await stallOne(page, 2, 1)
    else {
      await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
      await expect(stageWarn(page)).toHaveCount(0)
    }
    const names = /Section 3|new section|before you pressed Section/
    await expect.poll(() => owedSays(page), { message: 'control: a step names the new section' }).toMatch(names)
    await mockRemovals(page, () => {
      wire.otherWindow(sectionsHolding([5, 5, 0]))
      return [{ from: '12', to: '11' }]
    })
    await page.getByRole('button', { name: /^Remove just this card/ }).first().click()
    await page.getByRole('button', { name: 'Remove this card' }).click()
    await expect(page.getByText('Removed. It was the last card in its box')).toBeVisible()
    await page.keyboard.press('u')
    await expect.poll(() => wire.closes.map((close) => close.div), { message: 'U aims at the key the divider had before the delete' }).toEqual(['11'])
    await expect(sectionRow(page)).toContainText('of 2')
    await afterPaint(page)
    expect(await owedSays(page), 'a step still sends a card to the section that U took out').not.toMatch(names)
  })
}

/** Picks section `n` of the three on the Section row. */
async function pickSectionOfThree(page: Page, n: 1 | 2): Promise<void> {
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: new RegExp(`Section ${n} of 3`) }).click()
  await expect(sectionRow(page)).toContainText(`Section ${n} of 3`)
}

/** Three sections of five, with the divider keyed `from` now keyed `to`. */
const keyMoved = (spans: Span[], from: string, to: string): Span[] => spans.map((s) => (s.div === from ? { ...s, div: to } : s))

/* A delete of the newest card can move a divider. The store's layout token changes with it, and the pick follows. */
for (const { name, picked, sent, also } of [
  { name: 'a section whose divider stays keeps the pick', picked: 1, sent: '1', also: false },
  { name: 'the section whose divider moved keeps the pick, under its new key', picked: 2, sent: '5', also: false },
  { name: 'with another divider changed too, the next press finds the pick gone', picked: 1, sent: null, also: true },
] as const) {
  test(`after Remove moves a divider, ${name}`, async ({ page }) => {
    const wire = await open(page, { spans: sectionsHolding([5, 5, 5]) })
    await pickRares(page)
    const posts = capturePosts(page)
    const capture = page.getByRole('button', { name: 'Capture', exact: true })
    await pickSectionOfThree(page, 1)
    await capture.click()
    await expect.poll(() => posts.length).toBe(1)
    await expect(capture).toBeEnabled()
    await pickSectionOfThree(page, picked)
    await mockRemovals(page, () => {
      const moved = keyMoved(sectionsHolding([5, 5, 5]), '6', '5')
      wire.otherWindow(also ? keyMoved(moved, '11', '12') : moved)
      return [{ from: '6', to: '5' }]
    })
    await page.getByRole('button', { name: /^Remove just this card/ }).first().click()
    await page.getByRole('button', { name: 'Remove this card' }).click()
    await expect(page.getByText('Removed. It was the last card in its box')).toBeVisible()
    await expect(capture).toBeEnabled()
    await capture.click()
    if (sent === null) {
      await expect(sectionRow(page), 'a pick from before another change is still aimed').toContainText('Your pick is gone.')
      expect(posts, 'a card was sent under a pick the box had moved past').toHaveLength(1)
      return
    }
    await expect.poll(() => posts.length, { message: 'the press after Remove sends no card' }).toBe(2)
    expect(posts[1], 'the card left the picked section').toMatchObject({ section: sent, layout_token: 'tok2' })
  })
}

/* Until the box is read, the pick is under the old token, so no card may be sent. */
for (const how of ['U', 'Remove'] as const) {
  test(`after ${how} moves a divider, a Capture press sends no card until the box is read`, async ({ page }) => {
    const wire = await open(page, { spans: sectionsHolding([5, 5, 5]) })
    await pickRares(page)
    const posts = capturePosts(page)
    const capture = page.getByRole('button', { name: 'Capture', exact: true })
    await pickSectionOfThree(page, 1)
    await capture.click()
    await expect.poll(() => posts.length).toBe(1)
    await expect(capture).toBeEnabled()
    // The button itself is held: a dialog that is still open hides it from the roles, and covers it.
    const button = (await capture.elementHandle())!
    const press = () => button.evaluate((el) => (el as HTMLElement).click())
    await mockRemovals(page, () => {
      wire.otherWindow(keyMoved(sectionsHolding([5, 5, 5]), '6', '5'))
      return [{ from: '6', to: '5' }]
    })
    const held = wire.holdReads()
    if (how === 'U') await page.keyboard.press('u')
    else {
      await page.getByRole('button', { name: /^Remove just this card/ }).first().click()
      await page.getByRole('button', { name: 'Remove this card' }).click()
    }
    await expect.poll(() => held.length, { message: 'scope: the box is read after the delete' }).toBeGreaterThan(0)
    await afterPaint(page)
    await press()
    for (let i = 0; i < held.length; i++) await held[i]!()
    // Pressed again until the screen takes a press. A press taken during the read is the second card sent.
    await expect
      .poll(async () => {
        await press()
        return posts.length
      }, { message: 'no press after the read sends a card' })
      .toBeGreaterThan(1)
    expect(posts[1], 'a card was sent before the pick had followed its box').toMatchObject({ section: '1', layout_token: 'tok2' })
  })
}

test('the cards set aside before a stopped S are asked for first, and one taken back is asked for again', async ({ page }) => {
  const failGrab = await breakableGrab(page)
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  await mockRemovals(page)
  const posts = capturePosts(page)
  const note = sectionNoteLine(page)
  const asksTwo = 'No section was started. Capture the cards from before you pressed Section, then press Section.'
  // After a saved card the screen cannot name a number, so the ask holds for either card.
  const asksEither = 'No section was started. If a card that passed before you pressed Section is not captured yet, capture it first. Then press Section.'
  wire.bumpToken()
  await feed(page, CARD)
  await expect(halted(page)).toContainText('Nothing was written')
  // Another card reaches the lens, so the answer does not take the refused one again: both are set aside.
  await feed(page, CARD - 40)
  await expect(passedLine(page)).toContainText('2 cards')
  await page.keyboard.press('s')
  await expect(note).toContainText('No section was started. Choose a section above, capture the cards from before you pressed Section, then press Section.')
  // One more passes, behind the S. The refused card is in the stop's count at the press already.
  await feed(page, CARD - 80)
  await expect(passedLine(page)).toContainText('3 cards')
  await expect(note, 'the card fed after S is not counted behind it').toContainText('The next card was not saved. Capture it after you press Section.')
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(note, 'the answered stop forgot the cards set aside').toContainText(asksTwo)
  const line = stageWarn(page)
  const counted = '3 cards passed and were not saved. Set them aside. 2 of them passed before you pressed Section.'
  const unfed = `${counted} Feed those first if you have not`
  await expect(line).toContainText(counted)

  const captured = async (level: number, total: number) => {
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await feed(page, level)
    await expect.poll(() => posts.length).toBe(total)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  }
  const sent = posts.length
  await captured(CARD + 40, sent + 1)
  await expect(note, 'the screen cannot know which card it saved, and does not say so').toContainText(asksEither)
  await expect.soft(line, 'a card the screen cannot name left the counts').toContainText(unfed)
  await captured(CARD, sent + 2)
  await expect(note, 'the card from before you pressed Section is not named ahead of the press').toContainText(asksEither)
  await expect.soft(line, 'a saved card left the counts, or the line asks for cards that may be fed').toContainText(unfed)
  // A stop's banner states the same count.
  await failGrab(true)
  await feed(page, CARD - 80)
  await expect(halted(page)).toContainText('no frame came from the camera')
  await failGrab(false)
  await expect.soft(passedLine(page), 'the banner and the line do not agree').toContainText(
    `${counted} After you resume, feed those first if you have not`,
  )
  await page.getByRole('button', { name: /^Resume captures/ }).click()
  await expect(halted(page)).toHaveCount(0)
  await page.keyboard.press('u')
  await expect(note, 'U took the card back and the note does not ask for it').toContainText(asksEither)
  await expect(line, 'U changed a count that no saved card had changed').toContainText(unfed)
  await captured(CARD - 40, sent + 3)
  await expect(note).toContainText(asksEither)
  await page.getByRole('button', { name: /^Remove just this card/ }).first().click()
  await page.getByRole('button', { name: 'Remove this card' }).click()
  await expect(note, 'Remove took the card back and the note does not ask for it').toContainText(asksEither)
})

/** An S pressed under a section stop with two cards set aside, one card passed behind it, and the stop answered. */
async function twoSetAsideAtStoppedS(page: Page, behind = true): Promise<Awaited<ReturnType<typeof open>>> {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  wire.bumpToken()
  await feed(page, CARD)
  await expect(halted(page)).toContainText('Nothing was written')
  await feed(page, CARD - 40)
  await expect(passedLine(page)).toContainText('2 cards')
  await page.keyboard.press('s')
  if (behind) {
    await feed(page, CARD - 80)
    await expect(passedLine(page)).toContainText('3 cards')
  }
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(stageWarn(page)).toContainText(behind ? '2 of them passed before you pressed Section.' : '2 cards passed')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  return wire
}

test('a second stop with both set-aside cards still out takes no photo, and the banner and the note agree', async ({ page }) => {
  const wire = await twoSetAsideAtStoppedS(page)
  const posts = capturePosts(page)
  wire.bumpToken()
  await feed(page, CARD + 40)
  await expect(halted(page)).toContainText('Nothing was written')
  await expect.soft(halted(page), 'a card pressed after the S would be photographed in front of it').not.toContainText('photographed again')
  await expect.soft(passedLine(page), 'the banner does not count the card').toContainText('4 cards')
  await expect.soft(passedLine(page), 'the banner lost the cards from before you pressed Section').toContainText('2 of them passed before you pressed Section')
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await afterPaint(page)
  expect(posts, 'a photo was taken of the card at the lens').toHaveLength(1)
  await expect.soft(sectionNoteLine(page), 'the note asks for fewer cards than the banner').toContainText(
    'Capture the cards from before you pressed Section, then press Section.',
  )
  await expect.soft(stageWarn(page)).toContainText('4 cards passed and were not saved. Set them aside. 2 of them passed before you pressed Section.')
})

test('two cards saved with no card behind the S: the note names the card from before S ahead of the press', async ({ page }) => {
  await twoSetAsideAtStoppedS(page, false)
  const posts = capturePosts(page)
  for (const [level, saved] of [[CARD + 40, 1], [CARD, 2]] as const) {
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await feed(page, level)
    await expect.poll(() => posts.length).toBe(saved)
  }
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(sectionNoteLine(page), 'the press is read before the condition that changes it').toContainText(
    'No section was started. If a card that passed before you pressed Section is not captured yet, capture it first. Then press Section.',
  )
})

test('a card of the stack saved before the set-aside ones leaves no sentence that is untrue', async ({ page }) => {
  await twoSetAsideAtStoppedS(page)
  const posts = capturePosts(page)
  // The next card of the stack, not one of the three set aside: both cards from before S are still not saved.
  await feed(page, CARD + 40)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(sectionNoteLine(page)).toContainText('If a card that passed before you pressed Section is not captured yet, capture it first.')
  await expect(stageWarn(page), 'the line states one card from before you pressed Section, and two are not saved').toContainText(
    /2 of them passed before you pressed Section|not captured yet/,
  )
})

test('a refusal that lands after a box change leaves that box\'s pick, counts the card and takes no other', async ({ page }) => {
  const six = {
    ...sixRow('empty-last'),
    cards: 5,
    fill: 5,
    on_hand: 5,
    next_index: 6,
    sections_detail: [
      { section: 1, start: 1, end: 3, count: 3, name: null, div: '1' },
      { section: 2, start: 4, end: null, count: 2, name: null, div: '4' },
    ] as Span[],
  }
  const wire = await open(page, { boxes: [BOX, six] })
  await pickBox(page, 6)
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 1 of 2')
  await pickBox(page, 5)
  await pickRares(page)
  await motionOn(page)
  const release = await holdRoute(page, /\/capture$/)
  wire.bumpToken()
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await pickBox(page, 6)
  await expect(sectionRow(page)).toContainText('Section 1 of 2')
  release()
  await expect(halted(page)).toContainText('Nothing was written')
  await expect(halted(page), 'the stop is for a box that is not on screen, and does not name it').toContainText(/of Sub-box test/)
  await expect(sectionRow(page), "box 5's refusal cleared box 6's pick").toContainText('Section 1 of 2')
  expect((await storedPick(page, 'bid:16'))?.div).toBe('1')
  await expect(passedLine(page), 'the refused card is not counted').toContainText('1 card')
  await useLast(page).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(sectionRow(page)).toContainText('Section 1 of 2')
  await expect(stageWarn(page), 'the refused card is filed under the box on screen').toContainText(
    'It passed in Sub-box test, so pick that box before you feed it.',
  )
  await afterPaint(page)
  expect(posts).toHaveLength(1)
})

test('Keep, pressed with another box on screen, holds for the stopped box when he is back on it', async ({ page }) => {
  const wire = await open(page, { six: 'empty-last' })
  await pickRares(page)
  const release = await holdRoute(page, /\/capture$/)
  wire.bumpToken()
  const posts = capturePosts(page) as Posted[]
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  await pickBox(page, 6)
  release()
  await expect(halted(page)).toContainText(/of Sub-box test/)
  await page.getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await pickBox(page, 5)
  await expect(sectionRow(page), 'Keep did nothing for the box the stop named').toContainText('Rares')
  await captureLands(page, posts)
  expect(posts[1], 'the card went into the last section').toMatchObject({ section: '6', layout_token: 'tok2' })
})

test('the section stop is up, and says it is checking, before the box has been read again', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  wire.bumpToken()
  const release = await holdRoute(page, /\/boxes$/, 'GET')
  await page.keyboard.press('c')
  await expect(page.getByRole('button', { name: 'Checking the box' }), 'no stop until the box read answers').toBeVisible()
  release()
  await expect(page.getByRole('button', { name: 'Keep Rares' })).toBeVisible()
})

/** The card pressed before S is refused, so S writes no divider. `u` presses U while S waits on that card. */
async function dropS(page: Page, wire: Awaited<ReturnType<typeof open>>, u = false): Promise<void> {
  await page.keyboard.press('c')
  await expect.poll(wire.grabHeld).toBe(true)
  await page.keyboard.press('s')
  if (u) await page.keyboard.press('u')
  wire.bumpToken()
  await wire.releaseGrab()
  await expect(halted(page)).toContainText('Nothing was written')
}

test('an S behind a card that was not recorded says that no section was started', async ({ page }) => {
  const wire = await open(page, { holdGrab: true })
  await pickRares(page)
  await dropS(page, wire)
  await expect(page.locator('.capture-section-note'), 'S was dropped with no word').toContainText('No section was started')
  expect(wire.opens).toEqual([])
  // No card stands behind that S: the card the note asks for, then one that goes on without the S.
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  const posts = capturePosts(page)
  await captureLands(page, posts)
  await expect(sectionNoteLine(page), 'the card from before you pressed Section is not named ahead of the press').toContainText(
    'No section was started. If a card that passed before you pressed Section is not captured yet, capture it first. Then press Section.',
  )
  await expect.soft(sectionNoteLine(page), 'the note asks for the card that was just captured').not.toContainText('Capture that card')
  await captureLands(page, posts)
  // With no card counted behind that S, the note is all that says no section was started.
  await expect(sectionNoteLine(page), 'the word about the S went with a saved card').toContainText(SINCE_REFUSED)
})

test('a U pressed while such an S waits deletes nothing', async ({ page }) => {
  const wire = await open(page, { holdGrabAt: 2 })
  const deletes = await headCard(page, 11)
  await pickRares(page)
  await page.keyboard.press('c')
  await expect(page.locator('.capture-undo-row').first()).toHaveAttribute('aria-label', /Card 11$/)
  await dropS(page, wire, true)
  await afterPaint(page)
  expect(deletes, 'U deleted the card before the divider that was never written').toEqual([])
})

test('a motion fire that finds the pick gone takes no photo, and the viewfinder says a card passed', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  await storePick(page, { token: 'tok-old' })
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect(page.locator('.capture-stage-warn'), 'the card passed with no word').toContainText('1 card passed')
  await expect(page.locator('.capture-stage-warn'), 'the frame shows through the warning').toHaveCSS('background-color', /^rgb\(/)
  expect(posts).toEqual([])
  // He works looking at the photo, so the warning there says that his pick is gone, while the Section row says it.
  await expect(sectionRow(page), 'control: the Section row says the pick is gone').toContainText('Your pick is gone.')
  await expect.soft(stageWarn(page), 'the warning at the photo does not say that the pick is gone').toContainText(/\bgone\b/i)
  // He chooses a section, so the warning no longer says it.
  await page.keyboard.press('[')
  await expect(sectionRow(page), 'control: a section is chosen').not.toContainText('Your pick is gone.')
  await expect(stageWarn(page), 'the warning says gone after he chose a section').not.toContainText(/\bgone\b/i)
})

test('a press that finds the pick gone takes no photo and says so', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await storePick(page, { token: 'tok-old' })
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect.poll(() => linesSaying(page, /No photo taken/), { message: 'the press got no answer' }).toBeGreaterThan(0)
  expect(posts).toEqual([])
})

test('leaving the page while an S is still out asks first', async ({ page }) => {
  await open(page)
  const asks = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    })
  expect(await asks(), 'an idle screen asks before it is left').toBe(false)
  const release = await holdRoute(page, /\/boxes\/5\/sections/)
  const sent = page.waitForRequest((r) => r.method() === 'POST' && /\/boxes\/5\/sections/.test(r.url()))
  await page.keyboard.press('s')
  await sent
  await expect.poll(asks, { message: 'a reload during S loses the divider it cannot undo' }).toBe(true)
  release()
  await expect.poll(asks).toBe(false)
})

/* ---- a box spaced anew, with the box list behind the answer that says so ---- */

/** One press, awaited to the card it lands as. */
async function captureLands(page: Page, posts: unknown[]): Promise<void> {
  const before = posts.length
  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && /\/capture$/.test(r.url()))
  await page.keyboard.press('c')
  await answered
  await expect.poll(() => posts.length).toBe(before + 1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await afterPaint(page)
}

test('two spacings with the older box list landing last keep the pick, and the next card goes to it', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const posts = capturePosts(page) as Posted[]
  const reads = wire.holdReads()
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(1)
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(2)
  await reads[1]!()
  await reads[0]!()
  await page.keyboard.press('c')
  await expect.poll(() => posts.length, { message: 'the older list made the press take no photo' }).toBe(3)
  expect(posts[2], 'the older list made the pick read as gone').toMatchObject({ section: '6rr', layout_token: 'tok3' })
  await expect(sectionRow(page)).toContainText('Rares')
  await expect(sectionRow(page)).not.toContainText('Your pick is gone')
})

test('a spacing then a failed box read: the Section row names the picked section, and the next card goes there', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const posts = capturePosts(page) as Posted[]
  const reads = wire.holdReads()
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(1)
  await reads[0]!(true)
  await expect(sectionRow(page), 'the row names a section the card will not go to').not.toContainText('Section 3')
  await expect(sectionRow(page)).toContainText('Section 2')
  await expect(sectionRow(page)).toContainText('Rares')
  await expect(sectionRow(page)).toContainText('Box not read yet')
  await expect(sectionRow(page), 'the unread line carries a second part, which is cut at this width').not.toContainText('next card')
  await expect(page.locator('.capture-box-slot'), 'the next card is nowhere, or is counted through the box').toContainText(cardN(7))
  await captureLands(page, posts)
  expect(posts[1]).toMatchObject({ section: '6r', layout_token: 'tok2' })
  await expect(page.locator('.capture-box-slot')).toContainText(cardN(8))
  const again = page.getByRole('button', { name: 'Ask again' })
  await expect(again, 'an unread box offers no way to ask for it').toBeVisible()
  await expect(sectionRow(page)).toContainText('Box not read yet')
  const unread = await place(page, '.capture-section-slot')
  await again.click()
  await expect.poll(() => reads.length, { message: 'Ask again read nothing' }).toBe(2)
  await afterPaint(page)
  await expect.soft(again, 'Ask again leaves the row while its read is out').toBeVisible()
  if ((await again.count()) === 1) {
    await expect.soft(again, 'Ask again does not say it is busy').toHaveAttribute('data-busy', 'true')
    await expect.soft(again, 'the focus dropped off Ask again').toBeFocused()
  }
  await reads[1]!()
  await expect(again).toHaveCount(0)
  await expect(sectionRow(page)).not.toContainText('Box not read yet')
  expect((await place(page, '.capture-section-slot')).height, 'the row changed height').toBe(unread.height)
})

for (const [press, move] of [
  ['[', async (page: Page) => page.keyboard.press('[')],
  [
    'a pick off the Section list',
    async (page: Page) => {
      await sectionRow(page).click()
      await page.locator('.capture-opt').filter({ hasText: /Section 1 of 3/ }).click()
      await page.keyboard.press('Escape')
    },
  ],
] as const) {
  for (const lands of [true, false]) {
    test(`${press} while the box list lags the pick moves nothing and says why, the read ${lands ? 'landing' : 'failing'}`, async ({ page }) => {
      const wire = await open(page)
      await pickRares(page)
      const posts = capturePosts(page) as Posted[]
      const reads = wire.holdReads()
      wire.respaceOnCapture()
      await captureLands(page, posts)
      await expect.poll(() => reads.length).toBe(1)
      await move(page)
      const word = sectionRow(page).locator('.capture-refused')
      await expect.soft(sectionRow(page), 'the press is not told the section stayed').toContainText('Not changed')
      await expect(sectionRow(page)).toContainText('Section 2')
      await expect(sectionRow(page)).toContainText('Rares')
      // Every read asked so far, and each one the list's closing asks, gets the same end.
      for (let i = 0; i < reads.length; i += 1) await reads[i]!(!lands)
      await expect(word, `the word left the row when the read ${lands ? 'landed' : 'failed'}`).toHaveCount(1)
      await expect.soft(sectionRow(page)).toContainText('Not changed')
      if (!lands) {
        // At 820 Ask again narrows the row, and this is the one sentence that says the press did nothing.
        await setViewport(page, { width: 820, height: 1180 })
        await expect(page.getByRole('button', { name: 'Ask again' })).toBeVisible()
        await settleFonts(page)
        const cut = await word.evaluate((el) => {
          const out: string[] = []
          for (let at: Element | null = el; at !== null && at.closest('.capture-section-slot') !== null; at = at.parentElement) {
            if (getComputedStyle(at).overflowX !== 'visible' && at.scrollWidth > at.clientWidth)
              out.push(`${at.className}: ${at.scrollWidth} wide in ${at.clientWidth}`)
          }
          return out
        })
        expect.soft(cut, 'the word is cut at 820 beside Ask again').toEqual([])
      }
      await captureLands(page, posts)
      expect(posts[1], 'the card left the picked section').toMatchObject({ section: '6r', layout_token: 'tok2' })
      await expect(word, 'the word outlived the next capture').toHaveCount(0)
    })
  }
}

test('[ on an older row that shows one section says the section stayed', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([13]) })
  const posts = capturePosts(page)
  const reads = wire.holdReads()
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(1)
  await page.keyboard.press('[')
  await expect(sectionRow(page).locator('.capture-refused'), 'the press returned with no word').toHaveText('Not changed')
})

test('the word about a pick pressed while a card is saving stays after that save answers', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const posts = capturePosts(page)
  const reads = wire.holdReads()
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(1)
  const release = await holdRoute(page, /\/capture$/)
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(2)
  await page.keyboard.press('[')
  const word = sectionRow(page).locator('.capture-refused')
  await expect(word).toHaveCount(1)
  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && /\/capture$/.test(r.url()))
  release()
  await answered
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await afterPaint(page)
  await expect(word, 'the save that was already out took the word away').toHaveCount(1)
})

test('[ with the Section list open while the box list lags the pick asks for the box itself', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const posts = capturePosts(page)
  const reads = wire.holdReads()
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(1)
  // With no read left out, the press has to ask for one itself: a read still out would be shared.
  await reads[0]!(true)
  await expect(page.getByRole('button', { name: 'Ask again' })).toBeVisible()
  // The mouse, not the row's own click: whatever is drawn over the middle takes the press, as under a finger.
  await sectionRow(page).scrollIntoViewIfNeeded()
  const row = (await sectionRow(page).boundingBox())!
  await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2)
  await expect(page.locator('.capture-opt').first(), 'the middle of the row does not open the list').toBeVisible()
  await page.keyboard.press('[')
  await expect.poll(() => reads.length, { message: 'the press asked for no read' }).toBe(2)
  await reads[1]!()
  await expect(sectionRow(page), 'the line stays once the box is read').not.toContainText('Box not read yet')
})

/* ---- a card pressed behind an S that started no section ---- */

/** The note once a card has saved without the S that started no section. */
const SINCE_REFUSED = 'No section was started. Cards saved since are in an old section. Press Section before you feed cards for the new one.'
const SINCE_UNANSWERED =
  'Cards saved since may be in the old section. Reload the page. Pick the new section if it is there. ' +
  'If it is not, press Section before you feed cards for the new one.'

/** Keeps the S out until the returned release, then ends it: refused with `code`, or with no answer. */
async function failS(page: Page, how: 'refused' | 'unanswered', box = 5): Promise<() => Promise<void>> {
  const sections = new RegExp(`/boxes/${box}/sections`)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  let out = false
  await page.route(sections, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    out = true
    await gate
    await page.unroute(sections)
    if (how === 'unanswered') return route.abort('connectionreset')
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'store_busy', message: 'The store is busy. Try again.' } }),
    })
  })
  await page.keyboard.press('s')
  await expect.poll(() => out).toBe(true)
  return async () => release()
}

const stageWarn = (page: Page) => page.locator('.capture-stage-warn')
const sectionNoteLine = (page: Page) => page.locator('.capture-section-note')

test('an S with no answer and a card behind it, in a section of twelve cards: the note stays in view over the question', async ({ page }) => {
  await page.clock.install()
  await open(page, { spans: sectionsHolding([5, 5, 11]) })
  const posts = capturePosts(page)
  await captureLands(page, posts)
  const release = await failS(page, 'unanswered')
  await page.keyboard.press('c')
  await release()
  await page.clock.runFor(10_000)
  await afterPaint(page) // the question the pause brings is drawn by now
  await expect(page.getByText('Start a new section?'), 'the question covers the note about the S').toBeHidden()
  await expect(sectionNoteLine(page)).toBeVisible()
  await expect(sectionNoteLine(page)).toContainText('The store did not confirm the new section')
  await expect(stageWarn(page)).toContainText('Do what the note under Section says')
  await expect(stageWarn(page), 'an S that may have written is asked for again').not.toContainText('Press Section again first')
  expect(posts, 'the card behind the S was sent').toHaveLength(1)
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await page.keyboard.press('[')
  await expect(page.getByText('Start a new section?'), 'the question never comes back once the S has landed').toBeVisible()
})

for (const act of [
  'the same box chosen again',
  'a divider undo',
  'a held photo',
  'a saved card and a held photo',
  'a second S the store calls empty',
] as const) {
  test(`an S with no answer keeps its note through ${act}`, async ({ page }) => {
    const wire = await open(page)
    await pickRares(page)
    const posts = capturePosts(page)
    if (act === 'a divider undo') {
      await page.keyboard.press('s')
      await expect(sectionNoteLine(page)).toContainText('from card')
    }
    const release = await failS(page, 'unanswered')
    await release()
    await expect(sectionNoteLine(page)).toContainText('did not confirm the new section')
    if (act === 'a divider undo') {
      await page.keyboard.press('u')
      await expect.poll(() => wire.closes.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    } else if (act === 'the same box chosen again') await pickBox(page, 5)
    else if (act === 'a second S the store calls empty') {
      // The first S was written, so the store finds its section empty.
      await page.route(/\/boxes\/5\/sections/, (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'section_empty', message: 'That section holds nothing yet.' } }),
        }),
      )
      const answered = page.waitForResponse(/\/boxes\/5\/sections/)
      await page.keyboard.press('s')
      await answered
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await afterPaint(page)
      await expect.soft(sectionNoteLine(page), 'the note does not say that the section was started').toContainText(
        'The section was started already. Reload the page, then pick the new section.',
      )
      await expect.soft(page.locator('.capture-section'), 'a section is called empty').not.toContainText('is still empty')
    } else {
      if (act === 'a saved card and a held photo') await captureLands(page, posts)
      await page.route(/\/capture$/, (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
        }),
      )
      await page.keyboard.press('c')
      await expect(page.getByRole('button', { name: 'Retry saving' })).toBeVisible()
    }
    await afterPaint(page)
    await expect(sectionNoteLine(page), 'the note about the S with no answer is gone').toContainText('Reload the page')
    // A reload loses a held photo, so the note asks for it to be sent first.
    const before = act === 'a saved card and a held photo' ? 'Cards saved since may be in the old section. ' : ''
    if (act === 'a held photo' || act === 'a saved card and a held photo')
      await expect(sectionNoteLine(page), 'the reload comes before the held photo is sent').toContainText(
        `${before}Press Retry saving first. Reload the page.`,
      )
  })
}

test('a card behind a refused S is told to wait for S, and lands in the new section after it', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 5, 3]), six: 'undeclared' })
  const posts = capturePosts(page) as Posted[]
  const release = await failS(page, 'refused')
  await page.keyboard.press('c')
  await release()
  await expect(stageWarn(page), 'the card can be fed before the S').toContainText('Press Section again first')
  expect(posts).toEqual([])
  await page.keyboard.press('s')
  await expect.poll(() => wire.opens.length).toBe(1)
  await expect(sectionNoteLine(page)).toContainText(/Section \d/)
  await expect.soft(sectionNoteLine(page), 'the note gives a number counted through the box as a card number').not.toContainText(cardN(14))
  await expect(stageWarn(page), 'a card fed again already is told to be fed again').toContainText('Feed it again if you have not, then press Set aside.')
  await captureLands(page, posts)
  expect(posts[0]?.section, 'the card went in front of the divider').toBe('14')
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await expect.soft(stageWarn(page), 'the warning names no box').toContainText('passed in Section 4 of Sub-box test')
  await expect.soft(stageWarn(page), 'the box sentence took the place of the steps, so a saved card is fed twice').toContainText(
    'Feed it again if you have not, then press Set aside.',
  )
  await page.getByRole('button', { name: 'Set aside', exact: true }).click()
  await expect(stageWarn(page)).toHaveCount(0)
})

for (const second of ['saves', 'is refused again'] as const) {
  test(`a motion card behind the dropped-S note whose second photo ${second} is saved once, and the note then asks for S alone`, async ({ page }) => {
    const wire = await open(page)
    await pickRares(page)
    await motionOn(page)
    const release = await holdRoute(page, /\/capture$/)
    const posts = capturePosts(page) as Posted[]
    await feed(page, CARD)
    await expect.poll(() => posts.length).toBe(1)
    await page.keyboard.press('s')
    wire.bumpToken()
    release()
    await expect(halted(page)).toContainText('Nothing was written')
    await expect(sectionNoteLine(page)).toContainText('It is photographed again after you choose a section')
    let sent = 2
    if (second === 'saves') await useLast(page).click()
    else {
      // The second photo is of the same card, though it is pressed after the S.
      const again = await holdRoute(page, /\/capture$/)
      await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
      await expect.poll(() => posts.length).toBe(2)
      wire.bumpToken()
      again()
      await expect(halted(page)).toContainText('Nothing was written')
      await expect(halted(page), 'the stop will not photograph its own card again').toContainText('photographed again')
      await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
      sent = 3
    }
    await expect.poll(() => posts.length).toBe(sent)
    await expect(sectionNoteLine(page), 'the note asks for a second photo of that card').toContainText('not recorded at first. Press Section again.')
    await expect(sectionNoteLine(page)).not.toContainText('Capture that card')
    await expect(sectionNoteLine(page), 'the screen doubts the card it took again itself').not.toContainText('not captured yet')
    await page.keyboard.press('s')
    await expect.poll(() => wire.opens.length).toBe(1)
    await afterPaint(page)
    expect(posts, 'the card was saved twice').toHaveLength(sent)
  })
}

for (const how of ['refused', 'unanswered'] as const) {
  test(`a second S that is ${how} still asks for the card behind the first one after S`, async ({ page }) => {
    await open(page, { spans: sectionsHolding([5, 5, 3]) })
    const posts = capturePosts(page)
    const first = await failS(page, 'refused')
    await page.keyboard.press('c')
    await first()
    await expect(sectionNoteLine(page)).toContainText('The next card was not saved')
    // The card is dropped before the next S: an S pressed while it is still in flight waits on it instead.
    await expect(stageWarn(page)).toContainText('1 card passed')
    const second = await failS(page, how)
    await second()
    if (how === 'unanswered') await expect(sectionNoteLine(page)).toContainText('The store did not confirm the new section')
    await expect(sectionNoteLine(page), 'the second S forgot the card').toContainText('The next card was not saved')
    await expect(stageWarn(page), 'the line under the camera forgot the order').toContainText(
      how === 'refused' ? 'Press Section again first' : 'Do what the note under Section says',
    )
    expect(posts).toEqual([])
  })
}

for (const since of ['no card', 'one card', 'a refused S'] as const) {
  test(`an S with no answer, ${since} saved since, then a stop and Keep: no photo at the lens, and the reload comes first`, async ({ page }) => {
    const wire = await open(page)
    await pickRares(page)
    await motionOn(page)
    const posts = capturePosts(page)
    const release = await failS(page, 'unanswered')
    await release()
    await expect(sectionNoteLine(page)).toContainText('The store did not confirm the new section')
    if (since === 'one card') {
      await feed(page, CARD - 40)
      await expect.poll(() => posts.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await expect(sectionNoteLine(page)).toContainText(SINCE_UNANSWERED)
    }
    // A later S that the server refuses does not settle the first one.
    if (since === 'a refused S') {
      const second = await failS(page, 'refused')
      await second()
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await afterPaint(page)
      await expect.soft(sectionNoteLine(page), 'the refused S took down the reload').toContainText('did not confirm the new section')
    }
    const sent = since === 'one card' ? 2 : 1
    wire.bumpToken()
    await feed(page, CARD)
    await expect(halted(page)).toContainText('Nothing was written')
    expect(posts).toHaveLength(sent)
    await expect.soft(halted(page), 'the stop offers to photograph a card the S may be behind').not.toContainText('photographed again')
    await expect.soft(passedLine(page), 'the stop does not count the card').toContainText('1 card')
    // With a card saved since, none is counted behind the S: the stop sends the person to the note before any feed.
    const noteFirst = 'Set it aside. Do what the note under Section says first, then feed it again.'
    if (since === 'one card') await expect.soft(passedLine(page), 'the stop offers a feed before the reload').toContainText(noteFirst)
    // An S pressed under that stop does not settle the one that got no answer.
    if (since === 'one card') {
      await page.keyboard.press('s')
      await afterPaint(page)
      await expect.soft(passedLine(page), 'after a second S the stop offers a feed before the reload').toContainText(noteFirst)
    }
    await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
    await expect(halted(page)).toHaveCount(0)
    await expect(stageWarn(page), 'the card was taken again, or dropped from the count').toContainText('1 card passed')
    if (since === 'one card') await expect.soft(stageWarn(page), 'the viewfinder offers a feed before the reload').toContainText(noteFirst)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await afterPaint(page)
    expect(posts, 'a photo was taken of the card at the lens').toHaveLength(sent)
    await expect.soft(sectionNoteLine(page), 'the note does not send the person to the reload first').toContainText('Reload the page')
    await expect(sectionNoteLine(page), 'the S may have written, and the note says it did not').not.toContainText('No section was started')
  })
}

test('a refused card that cannot be taken again is counted before the S that was dropped behind it', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  const release = await holdRoute(page, /\/capture$/)
  const posts = capturePosts(page)
  wire.bumpToken()
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await page.keyboard.press('s')
  await feed(page, CARD - 40)
  await expect(page.locator('.capture-motion-hud')).toContainText('dropped 1')
  release()
  await expect(halted(page)).toContainText('Nothing was written')
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(stageWarn(page), 'the refused card is not asked for before S').toContainText(
    '2 cards passed and were not saved. Set them aside. 1 of them passed before you pressed Section.',
  )
  // A card is saved. The screen cannot know that it is that one, so both numbers stay.
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await feed(page, CARD - 80)
  await expect.poll(() => posts.length).toBe(2)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(stageWarn(page), 'a card the screen cannot name left the counts').toContainText(
    '2 cards passed and were not saved. Set them aside. 1 of them passed before you pressed Section. Feed that one first if you have not',
  )
})

test('two cards behind one refused S are both counted by the note and the viewfinder', async ({ page }) => {
  await open(page, { spans: sectionsHolding([5, 5, 3]) })
  await motionOn(page)
  const posts = capturePosts(page)
  const release = await failS(page, 'refused')
  // The first card is photographed and waits on the S, so the second is declined while that save is out.
  await feed(page, CARD)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
  await feed(page, CARD - 40)
  await expect(page.locator('.capture-motion-hud')).toContainText('dropped 1')
  await release()
  await expect(sectionNoteLine(page)).toContainText('2 cards were not saved. Press Section, then capture those cards.')
  await expect(stageWarn(page)).toContainText('2 cards passed and were not saved. Set them aside. Press Section again first')
  expect(posts).toEqual([])
  await page.keyboard.press('s')
  await expect.soft(stageWarn(page), 'the words do not name the press that ends the warning').toContainText(
    'Feed them again if you have not, then press Set aside.',
  )
  for (const [level, saved] of [[CARD - 80, 1], [CARD + 40, 2]] as const) {
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await feed(page, level)
    await expect.poll(() => posts.length).toBe(saved)
  }
  // Another S, with a card behind it, that fails: the first two may be saved already.
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const again = await failS(page, 'refused')
  await feed(page, CARD)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 5')
  await again()
  await expect(stageWarn(page), 'cards fed again already are asked for first').toContainText(
    '2 of them passed before you pressed Section. Feed those first if you have not, then press Section again and feed the rest.',
  )
  await page.getByRole('button', { name: 'Set aside', exact: true }).click()
  await expect(stageWarn(page)).toHaveCount(0)
})

test('motion cards declined before an S, behind it and after it failed are told apart', async ({ page }) => {
  await mockRemovals(page)
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const release = await holdRoute(page, /\/capture$/)
  const posts = capturePosts(page)
  const hud = page.locator('.capture-motion-hud')
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await feed(page, CARD - 40)
  await expect(hud).toContainText('dropped 1')
  await page.route(/\/boxes\/5\/sections/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'store_busy', message: 'The store is busy. Try again.' } }),
    }),
  )
  await page.keyboard.press('s')
  await feed(page, CARD - 80)
  await expect(hud).toContainText('dropped 2')
  await expect(stageWarn(page)).toContainText('wait for the new section to save')
  release()
  await expect(sectionNoteLine(page)).toContainText('The next card was not saved. Press Section, then capture that card.')
  await expect(stageWarn(page), 'both cards are asked for on one side of the divider').toContainText(
    '1 of them passed before you pressed Section. Feed that one first, then press Section again and feed the rest.',
  )
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  // A fire declined after the failed S is behind the divider too.
  await storePick(page, { token: 'tok-old' })
  await feed(page, CARD)
  await expect(stageWarn(page)).toContainText('3 cards passed')
  await expect(sectionNoteLine(page), 'a card declined after the failed S is not counted behind it').toContainText(
    '2 cards were not saved',
  )
  expect(posts).toHaveLength(1)
  // A card is fed and saved. The screen cannot know which, so no count drops.
  await storePick(page, { token: 'tok1' })
  await feed(page, CARD - 40)
  await expect.poll(() => posts.length).toBe(2)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(sectionNoteLine(page)).toContainText(SINCE_REFUSED)
  const counted = '3 cards passed and were not saved. Set them aside. 1 of them passed before you pressed Section.'
  await expect.soft(stageWarn(page), 'a card the screen cannot name left the counts').toContainText(
    `${counted} Feed that one first if you have not`,
  )
  await page.keyboard.press('u')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(stageWarn(page), 'U changed a count that no saved card had changed').toContainText(counted)
})

test('a second S refused because the section moved stops for the card behind the first one', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const release = await failS(page, 'refused')
  await feed(page, CARD)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
  await release()
  await expect(sectionNoteLine(page)).toContainText('The next card was not saved')
  await expect(stageWarn(page)).toContainText('1 card passed')
  await page.route(/\/boxes\/5\/sections/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'section_gone', message: 'That section is gone. Read the box again.' } }),
    }),
  )
  await page.keyboard.press('s')
  await expect(halted(page), 'S can be pressed for ever against a section that is gone').toBeVisible()
  await expect(sectionNoteLine(page)).toContainText(
    'No section was started, and the next card was not saved. Choose a section, press Section, then capture that card.',
  )
  // A card that passes during the stop goes behind the S too, so the stop does not say to feed it on resume.
  await feed(page, CARD - 40)
  await expect(passedLine(page), 'the stop and the note ask for two orders').toContainText(
    '2 cards passed and were not saved. Set them aside. After you choose a section, do what the note under Section says.',
  )
  await expect(sectionNoteLine(page), 'the note counts fewer cards than the stop over it').toContainText('2 cards were not saved')
  // At 820 the banner lies over the viewfinder's warning, so it is the only count he can read.
  await setViewport(page, { width: 820, height: 1180 })
  await expect.soft(stageWarn(page), 'a second warning is drawn under the stop').toHaveCount(0)
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(stageWarn(page), "the answered stop dropped its own card from the count").toContainText('2 cards passed and were not saved')
  await expect(sectionNoteLine(page), 'the note asks for a section that is chosen already').toContainText(
    '2 cards were not saved. Press Section, then capture those cards.',
  )
  await expect(sectionNoteLine(page)).not.toContainText('Choose a section')
})

test('a card of another box, pressed while an S is still out, is saved there when the S fails', async ({ page }) => {
  const six = { ...sixRow('empty-last'), sections_detail: [{ section: 1, start: 1, end: null, count: 3, name: null, div: '1' }] }
  await open(page, { spans: sectionsHolding([5, 5, 3]), boxes: [BOX, six] })
  const sent: { box?: number }[] = []
  await page.route(/\/capture$/, (route) => {
    sent.push(route.request().postDataJSON() as { box?: number })
    const label = 'Box 6, Section 1, Card 4'
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 6, index: 4, key: '6/4', label, section: 1, card: 4, section_div: '1',
        new_box: false, created: true, photo: '/tmp/6-4.jpg', capture_id: null,
        place: { box_total: 4, located: true, label },
      }),
    })
  })
  const release = await failS(page, 'refused')
  await pickBox(page, 6)
  await expect(page.locator('.capture-box-val')).toContainText('Second drawer')
  await page.keyboard.press('c')
  await release()
  await expect.poll(() => sent.length, { message: "box 5's failed S dropped box 6's card" }).toBe(1)
  expect(sent[0]?.box).toBe(6)
})

for (const ends of ['fails', 'lands'] as const) {
  test(`a section picked after S wins: the card goes there when the S ${ends}`, async ({ page }) => {
    await open(page, { spans: sectionsHolding([5, 5, 3]), sectionBumpsToken: true })
    await pickRares(page)
    const posts = capturePosts(page) as Posted[]
    let release: () => unknown
    if (ends === 'fails') release = await failS(page, 'refused')
    else {
      release = await holdRoute(page, /\/boxes\/5\/sections/)
      const asked = page.waitForRequest((r) => r.method() === 'POST' && /\/boxes\/5\/sections/.test(r.url()))
      await page.keyboard.press('s')
      await asked
    }
    await page.keyboard.press('[')
    await expect(sectionRow(page)).toContainText('Section 1 of 3')
    await page.keyboard.press('c')
    await release()
    await expect.poll(() => posts.length, { message: 'the card pressed after the pick was not saved' }).toBe(1)
    expect(posts[0]?.section, 'the card left the section the screen named at the press').toBe('1')
    if (ends === 'lands') {
      expect(posts[0]?.layout_token).toBe('tok2')
      await expect(sectionRow(page), "the S's answer moved the pick back").toContainText('Section 1 of 4')
    }
  })
}

for (const [how, order, since] of [
  ['refused', 'Press Section again first', SINCE_REFUSED],
  ['unanswered', 'Do what the note under Section says', SINCE_UNANSWERED],
] as const) {
  test(`a card saved after a ${how} S, with no new S, keeps the order for the card behind it and the word about S`, async ({ page }) => {
    const failGrab = await breakableGrab(page)
    await open(page)
    await pickRares(page)
    await motionOn(page)
    const posts = capturePosts(page)
    const release = await failS(page, how)
    await feed(page, CARD)
    await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
    await release()
    await expect(stageWarn(page)).toContainText(order)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await feed(page, CARD - 40)
    await expect.poll(() => posts.length, { message: 'the next card was not saved' }).toBe(1)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await expect(sectionNoteLine(page), 'a saved card took the word about the S down').toContainText(since)
    // The card behind that S still goes after its divider, under the camera and under a stop.
    await expect(stageWarn(page), 'the saved card dropped the order for the card behind the S').toContainText(
      'Set it aside. Do what the note under Section says, then feed it again.',
    )
    // A fire the screen declines: the stored pick names a layout that is gone.
    await storePick(page, { token: 'tok-old' })
    await feed(page, CARD - 80)
    await expect(stageWarn(page)).toContainText('2 cards passed')
    await expect(stageWarn(page)).toContainText('Set them aside. Do what the note under Section says, then feed them again.')
    await storePick(page, { token: 'tok1' })
    await failGrab(true)
    await feed(page, CARD)
    await expect(halted(page)).toContainText('no frame came from the camera')
    await failGrab(false)
    await expect(passedLine(page), 'the stop does not send the person to the note').toContainText(
      'Set them aside. After you resume, do what the note under Section says, then feed them again.',
    )
    await page.getByRole('button', { name: /^Resume captures/ }).click()
    await expect(halted(page)).toHaveCount(0)
    await page.keyboard.press('s')
    await expect(sectionNoteLine(page)).toContainText('from card')
    await expect(sectionNoteLine(page), 'an S that worked left the old note up').not.toContainText('Cards saved since')
  })
}

/** A scene that never comes still, then the empty stand again: one stall, and no photo. One level per drawn
 * frame (`scene.path`): a timer can leave two frames alike, and one still frame late in the episode takes a
 * photo. The page ends the churn itself as the stall is said, so no second stall starts behind a round trip. */
async function stallOne(page: Page, stalls = 1, fires = 0): Promise<void> {
  const said = `${stalls} card${stalls === 1 ? '' : 's'} never settled`
  await page.evaluate(({ gap, said }) => {
    const scene = (window as unknown as { __scene: { base: number; path: number[] } }).__scene
    scene.path = Array.from({ length: 3000 }, (_, i) => 40 + ((i * 3) % 7) * 30)
    const seen = new MutationObserver(() => {
      if (!document.querySelector('.capture-stage-warn')?.textContent?.includes(said)) return
      seen.disconnect()
      scene.path = []
      scene.base = gap
    })
    seen.observe(document.body, { childList: true, subtree: true, characterData: true })
  }, { gap: GAP_LUMA, said })
  await expect(stageWarn(page)).toContainText(said)
  await expect(page.locator('.capture-motion-hud')).toContainText('watching')
  await expect(page.locator('.capture-motion-hud'), 'the churn took a photo').toContainText(`fires ${fires}`)
}

test('a card that stalled before the S is counted in front of its divider', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  const release = await failS(page, 'refused')
  await feed(page, CARD)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
  await release()
  await expect(stageWarn(page), 'the stalled card is asked for behind the divider').toContainText(
    '1 of them passed before you pressed Section. Feed that one first, then press Section again and feed the rest.',
  )
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(page.locator('.capture-section'), 'Set aside dropped the step for the card from before the S').toContainText(
    'Feed the card from before you pressed Section if you have not, before you press Section again.',
  )
})

test('a card counted in one box is not asked for in another without naming its box', async ({ page }) => {
  const wire = await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await expect(stageWarn(page), 'the box on screen is the one, so no box is to be picked').not.toContainText(/pick/i)
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await expect.soft(stageWarn(page), 'the warning names no box').toContainText(/Box 5|Sub-box test/)
  await expect.soft(stageWarn(page), 'the warning does not say to pick that box first').toContainText(/pick/i)
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  await expect(stageWarn(page), 'back on its box the warning still asks for a box').not.toContainText(/pick/i)
  // A stop's banner covers that warning and counts the same cards, so it names their box too.
  wire.bumpToken()
  await feed(page, CARD)
  await expect(halted(page)).toContainText('Nothing was written')
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await expect(passedLine(page)).toContainText('2 cards')
  await expect(passedLine(page), 'the banner does not name the box of the counted cards').toContainText(
    // The stop's own card was refused before a section was known, so its box alone is named.
    '1 of them passed in Section 2 of Sub-box test, so pick that box and section before you feed that one. ' +
      '1 of them passed in Sub-box test, so pick that box before you feed that one.',
  )
  // An S under that stop, on box 6, is owed by no card of box 5.
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('No section was started. Choose a section above, then press Section.')
  await expect(sectionNoteLine(page), 'the S on box 6 asks for the cards of box 5').not.toContainText('from before you pressed Section')
})

const NEW_AFTER = 'Then pick the new section if it is there, or press Section if it is not'

/** The words that a line which leads to a reload opens with, for one counted card of box 5. */
const APART_SUB_BOX = 'Keep the card for Section 2 of Sub-box test apart before you reload. '

/* A box change drops the S owed on the box left, so an S pressed on the box on screen is about its own cards. */
for (const how of ['gets no answer', 'lands'] as const) {
  /** Presses S on box 6, and returns once it has ended as `how` says. */
  const pressS = async (page: Page): Promise<void> => {
    if (how === 'lands') {
      await page.keyboard.press('s')
      await expect(sectionNoteLine(page)).toContainText('from card')
      return
    }
    const release = await failS(page, 'unanswered', 6)
    await release()
    await expect(sectionNoteLine(page)).toContainText('Reload the page')
  }

  test(`an S that ${how} takes no step from a card counted in another box`, async ({ page }) => {
    await open(page, { six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    await stallOne(page)
    await pickBox(page, 6)
    await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
    await pressS(page)
    await expect(stageWarn(page).locator('.capture-refused'), 'the card of box 5 is given the steps of this S').toHaveText(
      '1 card never settled at the lens and was not photographed. ' +
        (how === 'lands' ? '' : APART_SUB_BOX) +
        'It passed in Section 2 of Sub-box test, so pick that box and section before you feed it. Set it aside and feed it again.',
    )
    await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
    await expect(stageWarn(page)).toHaveCount(0)
    await expect(page.locator('.capture-section'), 'the note asks box 6 for the card of box 5').not.toContainText('from before you pressed Section')
  })

  test(`an S that ${how} asks for its own box's card alone when another box's card is counted too`, async ({ page }) => {
    await open(page, { six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    await stallOne(page)
    await pickBox(page, 6)
    await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
    // A card saved on box 6 ends the run of empty-stand reads, which would else take the warning's place.
    const posts = capturePosts(page)
    await feed(page, CARD)
    await expect.poll(() => posts.length).toBe(1)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await stallOne(page, 2, 1)
    await pressS(page)
    const line = stageWarn(page).locator('.capture-refused')
    // Two cards of two boxes: `that one` can name only one of them.
    const twoCardsOneName = /that one[\s\S]*that one/i
    await expect(line).toContainText('2 cards never settled')
    await expect.soft(line, 'the card of box 5 is among the cards this S asks for').toContainText('1 of them passed before you pressed Section')
    await expect.soft(line, 'the card of box 5 is not named by its box and section').toContainText('Section 2 of Sub-box test')
    await expect.soft(line, 'one warning says `that one` of two cards in two boxes').not.toHaveText(twoCardsOneName)
    await expect.soft(line, 'the steps of the two cards are out of order').toHaveText(
      how === 'lands'
        ? /passed before you pressed Section[\s\S]*feed that one first[\s\S]*Then pick the new section[\s\S]*Section 2 of Sub-box test/
        : /before you reload[\s\S]*passed before you pressed Section[\s\S]*Reload the page[\s\S]*feed that one[\s\S]*Then pick the new section[\s\S]*passed in Section 2 of Sub-box test/,
    )
    // One more card of box 6 passes behind that S. The words to feed after it name box 6's cards alone.
    await stallOne(page, 3, 1)
    await expect(line).toContainText('3 cards never settled')
    await expect.soft(line, 'the card of box 5 is among the rest fed after this S').toContainText('1 of them passed before you pressed Section')
    await expect.soft(line, 'the rest to feed after this S are not named by their box').toContainText('Second drawer')
    await expect.soft(line).toContainText('Section 2 of Sub-box test')
    await expect.soft(line, 'one warning says `that one` of two cards in two boxes').not.toHaveText(twoCardsOneName)
    await expect.soft(line, 'the steps of the three cards are out of order').toHaveText(
      how === 'lands'
        ? /passed before you pressed Section[\s\S]*feed that one first[\s\S]*Then pick the new section and feed the rest[\s\S]*Second drawer[\s\S]*Section 2 of Sub-box test/
        : /before you reload[\s\S]*passed before you pressed Section[\s\S]*Reload the page[\s\S]*feed that one[\s\S]*Then pick the new section[\s\S]*press Section in Second drawer[\s\S]*feed the rest[\s\S]*passed in Section 2 of Sub-box test/,
    )
  })
}

/* A card of box 5 is counted, then a refused S on box 6 has a card of box 6 behind it. `before`: the cards of
 * box 6 counted ahead of that S. */
for (const before of [0, 1] as const) {
  test(`a card behind a refused S is asked for by its box beside another box's card, ${before} counted before the S`, async ({ page }) => {
    const failGrab = await breakableGrab(page)
    await open(page, { six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    await stallOne(page)
    await pickBox(page, 6)
    await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
    // A card saved on box 6 ends the run of empty-stand reads, which would else take the warning's place.
    const posts = capturePosts(page)
    await feed(page, CARD)
    await expect.poll(() => posts.length).toBe(1)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    if (before === 1) await stallOne(page, 2, 1)
    const release = await failS(page, 'refused', 6)
    await release()
    await expect(sectionNoteLine(page)).toContainText('The store is busy')
    await stallOne(page, 2 + before, 1)
    const line = stageWarn(page).locator('.capture-refused')
    await expect(line).toContainText(`${2 + before} cards never settled`)
    await expect.soft(line, 'the card of box 6 is not asked for after the S on box 6').toContainText(/press Section again in Second drawer/i)
    await expect.soft(line, 'the card of box 5 is not named by its box and section').toContainText('Section 2 of Sub-box test')
    await expect.soft(line, 'one warning says `that one` of two cards in two boxes').not.toHaveText(/that one[\s\S]*that one/i)
    await expect.soft(line, 'the steps of the cards are out of order').toHaveText(
      before === 0
        ? /Press Section again in Second drawer first, then feed[\s\S]*Second drawer[\s\S]*Section 2 of Sub-box test/
        : /passed before you pressed Section[\s\S]*Feed that one first[\s\S]*press Section again in Second drawer[\s\S]*feed the rest[\s\S]*Section 2 of Sub-box test/,
    )
    // A stop's banner covers that warning and counts the same cards.
    await failGrab(true)
    await feed(page, CARD - 40)
    await expect(halted(page)).toContainText('no frame came from the camera')
    await expect(passedLine(page), 'the banner gives the card of box 5 the steps of the S on box 6').toContainText(
      before === 0
        ? /then feed the cards? that passed in Second drawer again\./
        : 'press Section again in Second drawer and feed the rest that passed there.',
    )
  })
}

/* An S still out is about the box it was pressed in alone. */
test('a card counted on another box while an S is out is not filed under the box of that S', async ({ page }) => {
  const wire = await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  const release = await holdRoute(page, /\/boxes\/5\/sections/)
  await page.keyboard.press('s')
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await stallOne(page)
  const line = stageWarn(page).locator('.capture-refused')
  const own = '1 card never settled at the lens and was not photographed. Set it aside and feed it again.'
  await expect(line, 'control: before the S lands the card is one of the box on screen').toHaveText(own)
  release()
  await expect.poll(() => wire.opens.length).toBe(1)
  await afterPaint(page)
  await expect(line, 'the S on box 5 took the card of box 6').toHaveText(own)
})

/* A box opens on its newest pick, which is the new section once an S has landed there. */
for (const lands of ['before the box changes', 'after the box changes'] as const) {
  test(`a card from before an S that lands ${lands} is sent back to its own section of that box`, async ({ page }) => {
    const wire = await open(page, { six: 'undeclared' })
    const posts = capturePosts(page) as Posted[]
    await pickRares(page)
    await motionOn(page)
    await stallOne(page)
    const release = await holdRoute(page, /\/boxes\/5\/sections/)
    await page.keyboard.press('s')
    if (lands === 'before the box changes') {
      release()
      await expect(sectionNoteLine(page)).toContainText('from card')
    }
    await pickBox(page, 6)
    await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
    release()
    await expect.poll(() => wire.opens.length).toBe(1)
    const line = stageWarn(page).locator('.capture-refused')
    await expect.soft(line, 'the line sends him to a box that opens on another section').toHaveText(
      '1 card never settled at the lens and was not photographed. ' +
        'It passed in Section 2 of Sub-box test, so pick that box and section before you feed it. Set it aside and feed it again.',
    )
    await pickBox(page, 5)
    await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
    await expect.soft(line, 'back on its box, the card is fed into the new section').toHaveText(
      '1 card never settled at the lens and was not photographed. ' +
        'Set it aside. It passed before you pressed Section. Pick Section 2 and feed it. Then pick Section 3.',
    )
    // The steps as worded. The store receives the card in the section they name. The box change took its empty last section out.
    await sectionRow(page).click()
    await page.locator('.capture-opt').filter({ hasText: /Section 2 of 3/ }).click()
    await feed(page, CARD)
    await expect.poll(() => posts.length).toBe(1)
    expect(posts[0]?.section, 'the card did not go to the section it passed in').toBe('6')
    await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
    await expect(sectionNoteLine(page), 'the kept step names a section that he was not in last').toContainText(
      'Pick Section 2 and feed the card from before you pressed Section if you have not. Then pick Section 3.',
    )
  })
}

/* A BOX CHANGE TAKES AN EMPTY LAST SECTION OUT, one that an S has just made too. No step names it after that: the card's
 * section is the one before, where the box opens again. */
for (const passed of ['before', 'after'] as const) {
  test(`a card that stalled ${passed} an S is asked for in the section that is left once the box change takes the new one out`, async ({ page }) => {
    const wire = await open(page, { spans: sectionsHolding([5, 5]), six: 'undeclared' })
    await motionOn(page)
    if (passed === 'before') await stallOne(page)
    await page.keyboard.press('s')
    await expect(sectionNoteLine(page)).toContainText('from card')
    await expect(sectionRow(page), 'control: the S made a third section').toContainText('Section 3 of 3')
    if (passed === 'after') await stallOne(page)
    await pickBox(page, 6)
    await expect.poll(() => wire.closes, 'control: the box change takes the empty section out').toEqual([{ box: '5', div: '11', leaving: '1' }])
    await expect(sectionNoteLine(page)).toContainText('Removed empty')
    const line = stageWarn(page).locator('.capture-refused')
    if (passed === 'before') {
      await expect.soft(line, 'the line names a section that is gone').toHaveText(
        '1 card never settled at the lens and was not photographed. ' +
          'It passed in Section 2 of Sub-box test, so pick that box and section before you feed it. Set it aside and feed it again.',
      )
    } else {
      // It passed behind the divider that the box change took out: fed before S, it files in front of it.
      await expect.soft(line, 'the card behind S is told into the section before, with no word of Section').toContainText(/press Section\b/i)
    }
    await pickBox(page, 5)
    await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
    if (passed === 'before') {
      await expect.soft(line, 'the step goes on to a section that is gone').toHaveText(
        '1 card never settled at the lens and was not photographed. Set it aside and feed it again.',
      )
    } else {
      await expect.soft(line, 'back on its box the card behind S is fed with no new S').toContainText(/press Section\b/i)
      // One more stalls after it. It passed after that S too, so no line says it is from before.
      const posts = capturePosts(page)
      await feed(page, CARD)
      await expect.poll(() => posts.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await stallOne(page, 2, 1)
      await expect(line, 'scope: both cards are counted').toContainText('2 cards never settled')
      await expect.soft(line, 'a card that passed after the S is called one from before it').not.toContainText('from before you pressed Section')
      await expect.soft(line, 'the two cards are not told to wait for Section').toContainText(/press Section\b/i)
    }
  })
}

/* A card is stranded behind the divider that leaving box 5 took out, and a card then stalls on box 6. */
test('an S after a stall on another box does not count that card as behind it', async ({ page }) => {
  await open(page, { spans: sectionsHolding([5, 5]), six: 'undeclared' })
  await motionOn(page)
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await stallOne(page)
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await expect(sectionNoteLine(page)).toContainText('Removed empty')
  // A card saved on box 6 ends the run of empty-stand reads, which would else take the warning's place.
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await stallOne(page, 2, 1)
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  const release = await failS(page, 'refused')
  await release()
  await expect(sectionNoteLine(page), 'scope: the S was refused').toContainText('The store is busy')
  await expect.soft(sectionNoteLine(page), 'the card of box 5 behind the S is not counted').toContainText('The next card was not saved')
  await expect.soft(sectionNoteLine(page), 'the card of box 6 is counted behind the S of box 5').not.toContainText('2 cards were not saved')
})

/* TWO S, THE SECOND ONE EMPTY. The box change takes its section out, and the step of the first S stands again: the box was
 * left since, so that step names its sections by number too. */
test('a box change that takes the newest of two new sections out leaves the step of the older S by number', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 5]), six: 'undeclared' })
  const posts = capturePosts(page) as Posted[]
  await motionOn(page)
  await stallOne(page)
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: the first S made a third section').toContainText('Section 3 of 3')
  await feed(page, CARD)
  await expect.poll(() => posts.length, 'control: a card is in it').toBe(1)
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: the second S made a fourth one').toContainText('Section 4 of 4')
  await pickBox(page, 6)
  await expect.poll(() => wire.closes, 'control: the box change takes the empty section out').toEqual([{ box: '5', div: '12', leaving: '1' }])
  await expect(sectionNoteLine(page)).toContainText('Removed empty')
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  await expect.soft(stageWarn(page).locator('.capture-refused'), 'the box opens on Section 3, so the section he was in is not that of the card').toHaveText(
    '1 card never settled at the lens and was not photographed. ' +
      'Set it aside. It passed before you pressed Section. Pick Section 2 and feed it. Then pick Section 3.',
  )
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(sectionNoteLine(page), 'the kept step names them by number too').toContainText(
    'Pick Section 2 and feed the card from before you pressed Section if you have not. Then pick Section 3.',
  )
})

/* THE SECOND S IS IN THE MIDDLE, so the section the box change takes out has been renumbered since the card passed. */
test('a card that stalled in the last section keeps to the section before it after an S farther back renumbers it', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 5]), six: 'undeclared' })
  await motionOn(page)
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: the first S made a third section').toContainText('Section 3 of 3')
  await stallOne(page)
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: the second S made a section in the middle').toContainText('Section 3 of 4')
  await pickBox(page, 6)
  await expect.poll(() => wire.closes, 'control: the box change takes the empty last section out').toEqual([{ box: '5', div: '11', leaving: '1' }])
  await expect(sectionNoteLine(page)).toContainText('Removed empty')
  await expect(stageWarn(page).locator('.capture-refused'), 'the card is sent to a section that is not before the removed one').toHaveText(
    '1 card never settled at the lens and was not photographed. ' +
      'It passed in Section 3 of Sub-box test, so pick that box and section before you feed it. Set it aside and feed it again.',
  )
})

/* THE BOX WAS LEFT WHILE THE S WAS OUT, so "the section you were in" no longer says which. */
test('an S with no answer after the box was left and picked again names the section by its number', async ({ page }) => {
  await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  const release = await failS(page, 'unanswered')
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  await release()
  await expect(sectionNoteLine(page)).toContainText('did not confirm the new section')
  const line = stageWarn(page).locator('.capture-refused')
  await expect.soft(line, 'the line names no section after the box change').not.toContainText('the section you were in')
  await expect.soft(line).toContainText(/pick Section 2\b/i)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect.soft(sectionNoteLine(page), 'the note names no section after the box change').not.toContainText('the section you were in')
  await expect.soft(sectionNoteLine(page)).toContainText(/pick Section 2\b/i)
})

/* TWO S, AND THE OLDER ONE'S SECTION IS THE EMPTY LAST ONE that the box change takes out. U then takes the newer
 * divider out, and the older step must not send him to the removed section. */
test('U after a box change took an older new section out names no section that is gone', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 5]), six: 'undeclared' })
  await motionOn(page)
  await stallOne(page)
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: the first S made a third section at the back').toContainText('Section 3 of 3')
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 2 of 3')
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: the second S made a section in the middle').toContainText('Section 3 of 4')
  await pickBox(page, 6)
  await expect.poll(() => wire.closes, 'control: the box change takes the empty last section out').toEqual([{ box: '5', div: '11', leaving: '1' }])
  await expect(sectionNoteLine(page)).toContainText('Removed empty')
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  await page.keyboard.press('u')
  await expect.poll(() => wire.closes.length, 'control: U takes the newer divider out').toBe(2)
  await expect(sectionRow(page), 'control: two sections are left').toContainText('of 2')
  const line = stageWarn(page).locator('.capture-refused')
  await expect.soft(line).toContainText('feed it')
  await expect.soft(line, 'the line names a section that is gone').not.toContainText(/Section 3\b|the new section/)
})

/* Two boxes can hold a divider under one key. */
test('a step kept on this box stands when the box left before it drops a section of the same key', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([3]), six: 'undeclared' })
  await motionOn(page)
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: box 5 has an empty second section').toContainText('Section 2 of 2')
  const release = await holdRoute(page, /\/boxes\/5\/sections/, 'DELETE')
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await stallOne(page)
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  const step = 'feed the card from before you pressed Section if you have not'
  await expect(sectionNoteLine(page), 'control: the note keeps the step').toContainText(step)
  release()
  await expect.poll(() => wire.closes, 'control: box 5 drops its section of the same key').toEqual([{ box: '5', div: '4', leaving: '1' }])
  await afterPaint(page)
  await expect(sectionNoteLine(page), 'the section of box 5 took the step of box 6 with it').toContainText(step)
})

test('Clear keeps the step of a card from before an S for when its box is picked again', async ({ page }) => {
  await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()
  await expect(page.locator('.bn-toast').filter({ hasText: 'Setup cleared' })).toBeVisible()
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  await expect(stageWarn(page).locator('.capture-refused'), 'back on its box, the card is fed into the new section').toHaveText(
    '1 card never settled at the lens and was not photographed. ' +
      'Set it aside. It passed before you pressed Section. Pick Section 2 and feed it. Then pick Section 3.',
  )
})

/* A person acts in reading order: this box's card is fed first, and the box change comes last. */
test('with no S, a line that counts cards of two boxes names this box\'s card to feed, and the other box last', async ({ page }) => {
  const failGrab = await breakableGrab(page)
  await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  // A card saved on box 6 ends the run of empty-stand reads, which would else take the warning's place.
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await stallOne(page, 2, 1)
  const other = ' 1 of them passed in Section 2 of Sub-box test, so pick that box and section before you feed that one.'
  await expect.soft(stageWarn(page).locator('.capture-refused'), 'the warning reads the box change ahead of this box\'s card').toHaveText(
    '2 cards never settled at the lens and were not photographed. ' +
      `Set them aside and feed the card that passed in Second drawer again.${other}`,
  )
  await failGrab(true)
  await feed(page, CARD - 40)
  await expect(halted(page)).toContainText('no frame came from the camera')
  await expect(passedLine(page), 'the banner reads the box change ahead of this box\'s card').toContainText(
    `Set them aside and re-feed the card that passed in Second drawer after you resume.${other}`,
  )
})

/* Set aside takes the whole line away, so pressed first it would take the words about the other box's card too. */
test('a line that ends in Set aside names the other box\'s card before that press', async ({ page }) => {
  await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  // A card saved on box 6 ends the run of empty-stand reads, which would else take the warning's place.
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const release = await failS(page, 'refused', 6)
  await feed(page, CARD - 40)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 2')
  await release()
  await expect(stageWarn(page)).toContainText('2 cards passed')
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await expect(stageWarn(page).locator('.capture-refused'), 'the press that ends the line is read before the card of the other box').toHaveText(
    '2 cards passed and were not saved. ' +
      'Feed the card that passed in Second drawer again if you have not. ' +
      '1 of them passed in Section 2 of Sub-box test, so pick that box and section before you feed that one. Then press Set aside.',
  )
  // While a photo is held no card can be fed yet, and the press that ends the line still comes last.
  await page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    }),
  )
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await feed(page, CARD - 80)
  await expect(page.getByRole('button', { name: 'Retry saving' })).toBeVisible()
  await expect(stageWarn(page).locator('.capture-refused'), 'with a photo held, the press that ends the line comes first').toHaveText(
    '2 cards passed and were not saved. ' +
      'If you have not fed the card that passed in Second drawer again, feed it after the held photo is saved. ' +
      '1 of them passed in Section 2 of Sub-box test, so pick that box and section before you feed that one. Then press Set aside.',
  )
})

/* A box change drops an S that is owed, and no other words name one with no card behind it. */
test('an S with no card behind it is pressed, or its note is done, before another box is picked', async ({ page }) => {
  await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await stallOne(page)
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const release = await failS(page, 'refused')
  await release()
  await expect(sectionNoteLine(page)).toContainText('The store is busy')
  const other = 'It passed in Second drawer, so pick that box before you feed it.'
  await expect.soft(stageWarn(page), 'the warning sends him to the other box with the S still owed').toContainText(
    `Press Section again in Sub-box test before you pick another box. ${other} Set it aside and feed it again.`,
  )
  // Under a section stop no S can be pressed until a section is chosen, so the note holds the order. The pick
  // expires, so the next S raises that stop with no photo: no card goes behind it.
  await storePick(page, { ageMs: 31 * 60_000 })
  await page.keyboard.press('s')
  await expect(page.getByRole('button', { name: 'Keep Rares' })).toBeVisible()
  await expect(passedLine(page), 'the stop asks for S with no section chosen, or forgets the S').toContainText(
    `Do what the note under Section says before you pick another box. ${other}`,
  )
})

/* An S with no answer may have written its divider, and a reload drops the screen's lines. So each line gives
 * every step, with the card from before S fed in the old section before the new one is picked. */
const OLD_FIRST = `Reload the page. Pick the section you were in and feed the card from before you pressed Section. ${NEW_AFTER}.`
const ONE_OF_SEVERAL =
  `Set them aside. 1 of them passed before you pressed Section. Reload the page, pick the section you were in, and feed that one. ${NEW_AFTER}, and feed the rest.`

test('an S with no answer after a stall, with a card behind it: the lines feed the card from before S in the old section', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  const release = await failS(page, 'unanswered')
  await feed(page, CARD)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
  await release()
  await expect.soft(stageWarn(page), 'the viewfinder feeds the card from before you pressed Section after the new section').toContainText(ONE_OF_SEVERAL)
  await expect.soft(sectionNoteLine(page), 'the note takes the new section before the card from before you pressed Section').toContainText(
    `The next card was not saved. ${OLD_FIRST} Then capture the card that passed after you pressed Section.`,
  )
  wire.bumpToken()
  await feed(page, CARD - 40)
  await expect(halted(page)).toContainText('Nothing was written')
  await expect(passedLine(page), 'the stop feeds the card from before you pressed Section after the new section').toContainText(ONE_OF_SEVERAL)
})

test('an S with no answer after a stall, with no card behind it: the old section comes first, and Set aside keeps the step', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page)
  await stallOne(page)
  const release = await failS(page, 'unanswered')
  await release()
  await expect.soft(stageWarn(page), 'the viewfinder does not give the old section first').toContainText(
    `Set it aside. It passed before you pressed Section. Reload the page, pick the section you were in, and feed it. ${NEW_AFTER}.`,
  )
  await expect.soft(sectionNoteLine(page), 'the note takes the new section before the card from before you pressed Section').toContainText(OLD_FIRST)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  // The saved card may be the one from before S or another, so the ask holds for either.
  const kept =
    'Cards saved since may be in the old section. Reload the page. ' +
    `Pick the section you were in and feed the card from before you pressed Section if you have not. ${NEW_AFTER}.`
  await expect.soft(sectionNoteLine(page), 'after a saved card the note drops the card from before you pressed Section').toContainText(kept)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(sectionNoteLine(page), 'Set aside dropped the step for the card from before you pressed Section').toContainText(kept)
})

test('an S that lands after a stall does not say to feed the stalled card behind its divider', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page) as Posted[]
  await stallOne(page)
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await expect(stageWarn(page), 'the card from before you pressed Section is fed into the new section').toContainText(
    'Set it aside. It passed before you pressed Section. Pick the section you were in and feed it. Then pick the new section.',
  )
  const under = await stageWarn(page).evaluate(
    (warn) => warn.querySelector('button')!.getBoundingClientRect().top - warn.querySelector('p')!.getBoundingClientRect().bottom,
  )
  expect.soft(under, 'Set aside stands beside the sentence, not under it').toBeGreaterThanOrEqual(-1)
  // The steps as worded. The store receives each card in the section they name.
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect.soft(sectionNoteLine(page), 'Set aside dropped the step for the card from before you pressed Section').toContainText(
    'Pick the section you were in and feed the card from before you pressed Section if you have not. Then pick the new section.',
  )
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 4/ }).click()
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]?.section, 'the card from before you pressed Section did not go to the section it passed in').toBe('6')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 3 of 4/ }).click()
  await feed(page, CARD - 40)
  await expect.poll(() => posts.length).toBe(2)
  expect(posts[1]?.section, 'the next card did not go to the new section').toBe('11-2')
})

for (const [which, said] of [
  [
    'one of two cards',
    '1 of them passed before you pressed Section. Pick the section you were in and feed that one first. Then pick the new section and feed the rest.',
  ],
  ['both cards', 'They passed before you pressed Section. Pick the section you were in and feed them. Then pick the new section.'],
] as const) {
  test(`an S that lands with ${which} from before it says which section each is fed in`, async ({ page }) => {
    await open(page)
    await pickRares(page)
    await motionOn(page)
    const posts = capturePosts(page)
    await stallOne(page)
    const press = async () => {
      await page.keyboard.press('s')
    }
    if (which === 'one of two cards') {
      await press()
      await expect(sectionNoteLine(page)).toContainText('from card')
    }
    // A second card passes while the first is still saving, so it is counted and not photographed.
    const release = await holdRoute(page, /\/capture$/)
    await feed(page, CARD)
    await expect.poll(() => posts.length).toBe(1)
    await feed(page, CARD - 40)
    await expect(page.locator('.capture-motion-hud')).toContainText('dropped 1')
    if (which === 'both cards') await press()
    release()
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await expect(sectionNoteLine(page)).toContainText('from card')
    await expect(stageWarn(page)).toContainText(`2 cards passed and were not saved. Set them aside. ${said}`)
  })
}

test('a second S with no answer after a landed one names the section the stalled card passed in', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  const release = await failS(page, 'unanswered')
  await release()
  // Section 3 is the one the first S opened, so `the section you were in` would name it.
  const after = 'Then pick the new section if it is there, or pick Section 3 and press Section if it is not.'
  await expect.soft(stageWarn(page), 'the viewfinder does not name the section before the first S').toContainText(
    `Set it aside. It passed before you pressed Section. Reload the page, pick Section 2, and feed it. ${after}`,
  )
  await expect.soft(sectionNoteLine(page), 'the note does not name the section before the first S').toContainText(
    `Reload the page. Pick Section 2 and feed the card from before you pressed Section. ${after}`,
  )
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(sectionNoteLine(page), 'Set aside before the feed dropped the old section').toContainText(
    `Reload the page. Pick Section 2 and feed the card from before you pressed Section if you have not. ${after}`,
  )
})

/* ---- a card set aside stays tied to the section it passed in, through a later S ---- */

const KEPT_OLD = 'Pick Section 2 and feed the card from before you pressed Section if you have not.'
const KEPT_PASSED = 'Then pick Section 3 and feed the card that passed there, if you have not.'

/** S on a box that holds `of - 1` sections, up to the new section being on the row. */
async function sLands(page: Page, of: number): Promise<void> {
  await page.keyboard.press('s')
  await expect(sectionRow(page)).toContainText(`Section ${of - 1} of ${of}`)
  await expect(sectionNoteLine(page)).toContainText('from card')
}

/** A card fed while the card before it is still saving: the first is saved, and the second is counted, not photographed. */
async function oneSavedOneDropped(page: Page, posts: unknown[]): Promise<void> {
  const before = posts.length
  const release = await holdRoute(page, /\/capture$/)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(before + 1)
  await feed(page, CARD - 40)
  await expect(page.locator('.capture-motion-hud')).toContainText('dropped 1')
  release()
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
}

/** A stall in front of an S that lands, a card saved and one dropped behind it, `Set aside`, and one more saved. */
async function keptAfterLandedS(page: Page): Promise<void> {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page)
  await stallOne(page)
  await sLands(page, 4)
  await oneSavedOneDropped(page, posts)
  await expect(stageWarn(page)).toContainText('2 cards passed and were not saved. Set them aside. 1 of them passed before you pressed Section.')
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await feed(page, CARD - 80)
  await expect.poll(() => posts.length).toBe(2)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
}

/* The step sends the person back to the full section, which is where the pause brings the question. */
test('a card set aside keeps its step in view when the pause would ask for a new section', async ({ page }) => {
  test.setTimeout(60_000) // thirteen cards are saved one after the other
  await page.clock.install()
  await open(page, { spans: sectionsHolding([5, 5, 12]) })
  await motionOn(page)
  const posts = capturePosts(page)
  // Two cards are set aside and one is fed back, so the step still asks for a card when the newest section fills.
  await stallOne(page)
  await oneSavedOneDropped(page, posts)
  await page.keyboard.press('s')
  await expect(sectionRow(page)).toContainText('Section 4 of 4')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await page.keyboard.press('[')
  await expect(sectionRow(page)).toContainText('Section 3 of 4')
  await page.clock.runFor(10_000)
  await afterPaint(page) // the question the pause brings is drawn by now
  await expect(page.getByText('Start a new section?'), 'the question covers the step for the card set aside').toBeHidden()
  await expect(sectionNoteLine(page)).toBeVisible()
  await expect(sectionNoteLine(page)).toContainText('the cards from before you pressed Section if you have not')
  // The card is fed, and the last step is still to do: to pick the new section.
  await feed(page, CARD - 80)
  await expect.poll(() => posts.length).toBe(2)
  const capture = page.getByRole('button', { name: 'Capture', exact: true })
  await expect(capture).toBeEnabled()
  await page.clock.runFor(10_000)
  await afterPaint(page)
  await expect(page.getByText('Start a new section?'), 'the question covers the last step, and would split the old section').toBeHidden()
  await expect(sectionNoteLine(page)).toContainText('Then pick the new section')
  await page.keyboard.press(']')
  await expect(sectionRow(page)).toContainText('Section 4 of 4')
  for (let n = 3; n <= 13; n += 1) {
    await capture.click()
    await expect.poll(() => posts.length).toBe(n)
    await expect(capture).toBeEnabled()
  }
  await page.clock.runFor(10_000)
  await afterPaint(page)
  await expect.soft(page.getByText('Start a new section?'), 'in the newest section the question covers a step that still stands').toBeHidden()
  await expect.soft(sectionNoteLine(page), 'the step for the card set aside is covered').toBeVisible()
  // The person says the steps are done, and the question comes back.
  const done = page.locator('.capture-section-cell').getByRole('button', { name: 'Done', exact: true })
  await expect(done, 'the kept step has no press that ends it').toBeVisible()
  await done.click()
  await expect(page.getByText('Start a new section?'), 'the question stays away for the rest of the box').toBeVisible()
})

test('a later S leaves each set-aside card its own section, and U on that divider keeps them', async ({ page }) => {
  await keptAfterLandedS(page)
  await expect.soft(sectionNoteLine(page), 'the kept line does not hold the ask for the card after S to a card not fed').toContainText(
    'Then pick the new section and feed the card that passed after you pressed Section, if you have not.',
  )
  await sLands(page, 5)
  await expect.soft(sectionNoteLine(page), 'a later S moved a set-aside card to another section').toContainText(
    `${KEPT_OLD} ${KEPT_PASSED} Then pick Section 4.`,
  )
  await page.keyboard.press('u')
  await expect(sectionRow(page)).toContainText('of 4')
  await expect.soft(sectionNoteLine(page), 'U on the later divider dropped the kept step').toContainText(`${KEPT_OLD} ${KEPT_PASSED}`)
  await expect(sectionNoteLine(page), 'the kept line still names the removed section').not.toContainText('Then pick Section 4')
})

test('a later S with no answer sends the set-aside card that passed to the section it passed in', async ({ page }) => {
  await keptAfterLandedS(page)
  const release = await failS(page, 'unanswered')
  await release()
  await expect(sectionNoteLine(page)).toContainText(
    `Reload the page. ${KEPT_OLD} ${KEPT_PASSED} Then pick the new section if it is there, or press Section if it is not.`,
  )
})

test('with a card already set aside, an unanswered S puts every step in the note and the lines send the person there', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await sLands(page, 4)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await oneSavedOneDropped(page, capturePosts(page))
  await expect(stageWarn(page)).toContainText('1 card passed and was not saved.')
  const release = await failS(page, 'unanswered')
  await release()
  await expect.soft(stageWarn(page), 'the viewfinder gives steps that leave out the card set aside').toContainText(
    'Set it aside. It passed before you pressed Section. Do what the note under Section says.',
  )
  await expect.soft(sectionNoteLine(page), 'the note leaves out one of the two cards from before you pressed Section').toContainText(
    'Reload the page. Pick Section 2 and feed the card that passed there if you have not, ' +
      'then pick Section 3 and feed the card that passed there if you have not. ' +
      'Then pick the new section if it is there, or press Section if it is not.',
  )
  wire.bumpToken()
  await feed(page, CARD)
  await expect(halted(page)).toContainText('Nothing was written')
  await expect(passedLine(page), 'the stop gives steps that leave out the card set aside').toContainText(
    'Do what the note under Section says first, then feed the rest.',
  )
})

test('U on a second divider brings back the section a card from before the first S is fed in', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page)
  await stallOne(page)
  await sLands(page, 4)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await sLands(page, 5)
  await page.keyboard.press('u')
  await expect(sectionRow(page)).toContainText('of 4')
  await expect(stageWarn(page), 'the viewfinder forgot the S before the one U took out').toContainText(
    'Set it aside. It passed before you pressed Section. Pick the section you were in and feed it. Then pick the new section.',
  )
})

test('Set aside after a refused S, with no card behind it, keeps the step for the card from before S', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  const release = await failS(page, 'refused')
  await release()
  await expect(sectionNoteLine(page)).toContainText('The store is busy')
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(sectionNoteLine(page), 'Set aside dropped the step for the card in front of the S').toContainText(
    'Feed the card from before you pressed Section if you have not, before you press Section again.',
  )
  // The card is fed. The screen cannot know that it is the one asked for, so only the person's press ends the step.
  const posts = capturePosts(page)
  await feed(page, CARD - 40)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(sectionNoteLine(page)).toContainText('card from before you pressed Section')
  const done = page.locator('.capture-section-cell').getByRole('button', { name: 'Done', exact: true })
  await expect(done, 'the kept step has no press that ends it').toBeVisible()
  await done.click()
  await expect(sectionNoteLine(page), 'the finished step stays on screen').not.toContainText('card from before you pressed Section')
})

/** A card stalled on each side of a refused S, then `Set aside`. */
async function setAsideBothSidesOfRefusedS(page: Page, six?: 'undeclared', how: 'refused' | 'unanswered' = 'refused'): Promise<void> {
  await open(page, { six })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  // A card saved before the S ends the run of empty-stand reads, which would else take the warning's place.
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const release = await failS(page, how)
  await release()
  await expect(sectionNoteLine(page)).toContainText(how === 'refused' ? 'The store is busy' : 'Reload the page')
  await stallOne(page, 2, 1)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
}

const sectionCell = (page: Page) => page.locator('.capture-section-cell')
const keptDone = (page: Page) => sectionCell(page).getByRole('button', { name: 'Done', exact: true })
const heightOf = async (l: Locator): Promise<number> => (await boxOf(l)).height

/** How much taller the note's cell stands than its own content needs. */
const blankUnderNote = (page: Page): Promise<number> =>
  sectionCell(page).evaluate((el: HTMLElement) => {
    const drawn = el.getBoundingClientRect().height
    const held = el.style.minBlockSize
    el.style.minBlockSize = ''
    const own = el.getBoundingClientRect().height
    el.style.minBlockSize = held
    return Math.round(drawn - own)
  })

/** The height the note's cell keeps with all that it draws taken out: a held height alone, whatever the note's length. */
const heldRoom = (page: Page): Promise<number> =>
  sectionCell(page).evaluate((el: HTMLElement) => {
    const drawn = Array.from(el.children) as HTMLElement[]
    const was = drawn.map((child) => child.style.display)
    drawn.forEach((child) => (child.style.display = 'none'))
    const kept = el.getBoundingClientRect().height
    drawn.forEach((child, at) => (child.style.display = was[at]!))
    return Math.round(kept)
  })

test('after Set aside with a card stalled on each side of a refused S, the kept step is read before Press S', async ({ page }) => {
  await setAsideBothSidesOfRefusedS(page)
  const note = sectionNoteLine(page)
  await expect(note, 'the kept step is gone').toContainText('Feed the card from before you pressed Section if you have not')
  await expect(note, 'the note no longer asks for S, or asks for a counted card that may be the set-aside one').toContainText(
    'Press Section, then capture any card that passed after you pressed Section.',
  )
  await expect(note, 'S is asked for ahead of the card that is to be fed before it').toContainText(
    /Feed the card from before you pressed Section if you have not, before you press Section again\.[\s\S]*Press Section, then capture any card that passed after you pressed Section\./,
  )
  // One more card is counted behind the S. It may be the set-aside one, fed as asked, so the note gives the order.
  await stallOne(page, 1, 1)
  await expect(stageWarn(page), 'the viewfinder asks for S first for a card that may be the set-aside one').toContainText(
    'Set it aside. Do what the note under Section says, then feed it again.',
  )
})

/* A card behind a divider not yet written has no section to name. The note counts it, and the kept step asks for it
 * once the note no longer does. */
const FEED_BEHIND = 'then feed the card that passed after you pressed Section, if you have not.'
for (const leave of ['a box change', 'Clear'] as const) {
  test(`a card behind a refused S is still asked for by the kept step after ${leave}`, async ({ page }) => {
    await setAsideBothSidesOfRefusedS(page, 'undeclared')
    const note = sectionNoteLine(page)
    await expect(note, 'control: the note counts the card behind S').toContainText('any card that passed after you pressed Section')
    await expect(note, 'the card behind S is asked for twice while the note counts it').not.toContainText(NEW_AFTER)
    if (leave === 'a box change') {
      await leaveAndReturn(page)
    } else {
      await page.getByRole('button', { name: 'Clear' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()
      await expect(page.locator('.bn-toast').filter({ hasText: 'Setup cleared' })).toBeVisible()
      await pickBox(page, 5)
      await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
    }
    await expect(note, 'scope: the kept step is back with its box').toContainText('from before you pressed Section')
    await expect(note, 'no line asks for the card behind S').toContainText(`${NEW_AFTER}, ${FEED_BEHIND}`)
  })
}

test('after an S with no answer and a saved card, the note still asks for the card behind that S', async ({ page }) => {
  await setAsideBothSidesOfRefusedS(page, undefined, 'unanswered')
  const posts = capturePosts(page)
  await feed(page, CARD - 80)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  const note = sectionNoteLine(page)
  await expect(note, 'scope: the note knows a card was saved since').toContainText('Cards saved since')
  await expect(note, 'the note drops the card behind S once a card is saved').toContainText(FEED_BEHIND)
})

for (const { width, height, touch } of [
  { width: 1440, height: 900, touch: false },
  { width: 820, height: 1180, touch: true },
]) {
  test.describe(`the Done press of the kept step at ${width}`, () => {
    test.use({ hasTouch: touch })

    test('leaves Review where it stood, and a second press on that point stays on Capture', async ({ page }) => {
      await setViewport(page, { width, height })
      await setAsideBothSidesOfRefusedS(page)
      const review = page.locator('.capture-onward').getByRole('button', { name: 'Review' })
      await expect(review).toBeVisible()
      await keptDone(page).scrollIntoViewIfNeeded()
      await settleFonts(page)
      await afterPaint(page)
      const words = await boxOf(sectionCell(page).locator('.capture-section-note'))
      expect.soft((await boxOf(keptDone(page))).y - (words.y + words.height), 'Done touches the words over it').toBeGreaterThanOrEqual(4)
      const before = await review.boundingBox()
      const done = (await keptDone(page).boundingBox())!
      const at = { x: done.x + done.width / 2, y: done.y + done.height / 2 }
      const press = () => (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y))
      await press()
      await expect(keptDone(page), 'the first press did not end the kept step').toHaveCount(0)
      await afterPaint(page)
      expect.soft(await review.boundingBox(), 'the Done press moved Review').toEqual(before)
      await press()
      await afterPaint(page)
      expect(page.url(), 'a second press on the same point left Capture').toContain('#/capture')
    })
  })
}

test('the height that Done holds goes when he picks another box', async ({ page }) => {
  await setAsideBothSidesOfRefusedS(page, 'undeclared')
  const tall = await heightOf(sectionCell(page))
  await keptDone(page).click()
  await expect(keptDone(page)).toHaveCount(0)
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await expect.poll(() => blankUnderNote(page), { message: 'blank room is left under the note of the other box' }).toBe(0)
  expect(await heightOf(sectionCell(page)), 'the other box keeps the height of the note that was ended').toBeLessThan(tall)
})

test('the height that Done holds goes when the setup is cleared', async ({ page }) => {
  await setAsideBothSidesOfRefusedS(page)
  const tall = await heightOf(sectionCell(page))
  await keptDone(page).click()
  await expect(keptDone(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()
  await expect(page.locator('.bn-toast').filter({ hasText: 'Setup cleared' })).toBeVisible()
  await expect.poll(() => blankUnderNote(page), { message: 'blank room is left under the note of no box' }).toBe(0)
  expect(await heightOf(sectionCell(page)), 'the cleared screen keeps the height of the note that was ended').toBeLessThan(tall)
})

test('the height that Done holds goes when Set aside makes a new kept step', async ({ page }) => {
  await setAsideBothSidesOfRefusedS(page)
  const tall = await heightOf(sectionCell(page))
  await keptDone(page).click()
  await expect(keptDone(page)).toHaveCount(0)
  await expect.poll(() => heldRoom(page), { message: 'the Done press holds no height' }).toBe(Math.round(tall))
  // The refused S is pressed again and lands, so the next stall and S are a step of their own.
  await sLands(page, 4)
  await stallOne(page, 1, 1)
  await sLands(page, 5)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(keptDone(page), 'Set aside made no new kept step').toBeVisible()
  await expect.poll(() => heldRoom(page), { message: 'the new step keeps the height of the note that was ended' }).toBe(0)
})

test('once a card saves in the old section, the line asks for the card from before S only if it was not fed', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page) as Posted[]
  await stallOne(page)
  await sLands(page, 4)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 4/ }).click()
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]?.section).toBe('6')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(stageWarn(page), 'the line asks again for a card that may be saved').toContainText(
    'Pick the section you were in and feed it if you have not. Then pick the new section.',
  )
})

/* ---- the row says what is true of a box it could not read ---- */

test('a read that shows the pick is gone takes the unread word down', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const posts = capturePosts(page)
  const reads = wire.holdReads()
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(1)
  await page.keyboard.press('[')
  await reads[0]!(true)
  await expect(sectionRow(page)).toContainText('Not changed')
  wire.removeSection('6r')
  await page.getByRole('button', { name: 'Ask again' }).click()
  await expect.poll(() => reads.length).toBe(2)
  await reads[1]!()
  await expect(sectionRow(page)).toContainText('Your pick is gone')
  await expect.soft(sectionRow(page), 'the unread word stands over a box that was read').not.toContainText('Not changed')
  await expect(sectionRow(page), 'the row does not say what to do').toContainText('Choose a section')
})

test('the last section picked while the box is unread shows no next card number', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const posts = capturePosts(page) as Posted[]
  const reads = wire.holdReads()
  wire.respaceOnCapture()
  await captureLands(page, posts)
  await expect.poll(() => reads.length).toBe(1)
  await reads[0]!(true)
  await expect(sectionRow(page)).toContainText('Box not read yet')
  await sectionRow(page).click()
  // The list's opening may ask for the box again; that read fails too.
  await page.locator('.capture-opt').filter({ hasText: /Section 3 of 3/ }).click()
  for (let i = 1; i < reads.length; i += 1) await reads[i]!(true)
  await expect.soft(page.locator('.capture-box-slot'), 'the Box row states a number the list cannot know').toContainText('next card ?')
  await expect.soft(page.locator('.capture-stage-foot'), 'the foot says a next card').not.toContainText(/next card/i)
  await expect.soft(sectionRow(page), 'the row no longer says the box is unread').toContainText('Box not read yet')
  await expect.soft(page.getByRole('button', { name: 'Ask again' }), 'the way to ask again is gone').toBeVisible()
  await captureLands(page, posts)
  expect(posts[1]?.section, 'the card did not go to the last section').toBeUndefined()
})

test('a saved card takes down the word that a section is still empty', async ({ page }) => {
  await open(page)
  await page.route(/\/boxes\/5\/sections/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'section_empty', message: 'That section holds nothing yet.' } }),
    }),
  )
  const posts = capturePosts(page)
  await page.keyboard.press('s')
  const empty = page.locator('.capture-section').getByText('is still empty')
  await expect(empty).toBeVisible()
  await captureLands(page, posts)
  await expect(empty, 'the section holds a card and is still called empty').toHaveCount(0)
})

/* ---- Space presses what the person moved to, and is the pause key everywhere else ---- */

test('Space on the focused Reload Page presses it, and turns no motion on', async ({ page }) => {
  await open(page)
  await refuseClaim(page)
  await page.keyboard.press('c')
  await halted(page).locator('.capture-resume').click()
  await expect(halted(page)).toHaveCount(0)
  page.on('dialog', (dialog) => void dialog.accept())
  await page.evaluate(() => {
    ;(window as unknown as { __old: boolean }).__old = true
  })
  await page.getByRole('button', { name: /^Reload (Page|and Drop Photo)$/ }).focus()
  await page.keyboard.press(' ')
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __old?: boolean }).__old === true).catch(() => true), {
      message: 'Space did not press Reload Page',
    })
    .toBe(false)
})

/** A section stop raised by a motion card, with the screen's own focus on Keep. */
async function stopWithKeepFocused(page: Page): Promise<Posted[]> {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  wire.bumpToken()
  const posts = capturePosts(page) as Posted[]
  await feed(page, CARD)
  await expect(page.getByRole('button', { name: 'Keep Rares' })).toBeFocused()
  return posts
}

test('Space does not answer a stop the screen raised, and presses a button reached with Tab', async ({ page }) => {
  const posts = await stopWithKeepFocused(page)
  await page.keyboard.press(' ')
  await afterPaint(page)
  await expect(halted(page), 'Space answered a stop nobody read').toBeVisible()
  await expect(page.locator('.capture-trigger'), 'Space paused motion under the stop').toHaveAttribute('data-trigger', 'motion')
  expect(posts).toHaveLength(1)
  await page.keyboard.press('Tab')
  await expect(useLast(page)).toBeFocused()
  await page.keyboard.press(' ')
  await expect(halted(page), 'Space did not press the button reached with Tab').toHaveCount(0)
  await expect.poll(() => posts.length).toBe(2)
  expect(posts[1]?.section).toBeUndefined()
})

test('Enter on the focused Keep still answers the stop', async ({ page }) => {
  const posts = await stopWithKeepFocused(page)
  await page.keyboard.press('Enter')
  await expect(halted(page)).toHaveCount(0)
  await expect.poll(() => posts.length).toBe(2)
  expect(posts[1]?.section).toBe('6')
})

test('a mouse click on Capture and then Space still pauses motion', async ({ page }) => {
  await open(page)
  await motionOn(page)
  const posts = capturePosts(page)
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await page.keyboard.press(' ')
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'manual:c')
})

/* ---- the server went down before the first capture ---- */

test('a server that drops the first capture and its encoder is named at the save, not the camera', async ({ page }) => {
  const wire = await open(page, { holdGrab: true })
  let workerLost = false
  page.on('requestfailed', (r) => {
    if (/encode-worker/.test(r.url())) workerLost = true
  })
  await page.route(/encode-worker/, (route) => route.abort('connectionrefused'))
  // `/status` still answers: with it down too the shell's own offline banner goes up, which every case refuses.
  await page.route(/\/capture$/, (route) => route.abort('connectionrefused'))
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect.poll(() => wire.grabHeld()).toBe(true)
  // The worker's failure is in before the frame is: the order that loses an error no one listens for.
  await expect.poll(() => workerLost, { message: 'the encode worker was never refused, so this case proves nothing' }).toBe(true)
  await afterPaint(page)
  await wire.releaseGrab()
  await expect.poll(() => posts.length, { message: 'the capture never ended, or blamed the encode' }).toBe(1)
  await expect(page.locator('.capture-unsaved')).toContainText('was not saved')
  await expect(halted(page)).not.toContainText(/camera|frame/i)
})

test('an S that started no section, with no card behind it, keeps its note after the next card is saved', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const posts = capturePosts(page)
  for (const [how, said, since] of [
    ['refused', 'The store is busy', SINCE_REFUSED],
    ['unanswered', 'The store did not confirm the new section', SINCE_UNANSWERED],
  ] as const) {
    const release = await failS(page, how)
    await release()
    await expect(sectionNoteLine(page)).toContainText(said)
    await captureLands(page, posts)
    await expect.soft(sectionNoteLine(page), `after a saved card the ${how} S note does not say where the cards are`).toContainText(since)
  }
  // Neither an S pressed under a section stop nor its answer settles the S that got no answer.
  wire.bumpToken()
  await page.keyboard.press('c')
  await expect(halted(page)).toContainText('Nothing was written')
  await page.keyboard.press('s')
  await expect.soft(sectionNoteLine(page), 'the S under the stop took down the reload').toContainText('Reload the page')
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect.soft(sectionNoteLine(page), 'the answered stop took down the reload').toContainText('did not confirm the new section')
  await expect.soft(sectionNoteLine(page)).not.toContainText('No section was started')
  await page.keyboard.press('s')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await expect(sectionNoteLine(page), 'an S that worked left the old note up').not.toContainText('Cards saved since')
})

test('a held card ahead of an S keeps the word that no section was started after the next card is saved', async ({ page }) => {
  await open(page)
  await pickRares(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  let first = true
  await page.route(/\/capture$/, async (route) => {
    if (!first) return route.fallback()
    first = false
    await gate
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    })
  })
  const posts = capturePosts(page)
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  await page.keyboard.press('s')
  release()
  await expect(sectionNoteLine(page)).toContainText('No section was started')
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect(page.locator('.capture-unsaved')).toHaveCount(0)
  await expect(halted(page)).toHaveCount(0)
  await expect.soft(sectionNoteLine(page), 'the saved card leaves the note with no reason').toContainText(
    'No section was started, because a card before it was still unsaved when you pressed Section. Press Section again.',
  )
  await captureLands(page, posts)
  await expect(sectionNoteLine(page), 'the word about the S went with a saved card').toContainText(SINCE_REFUSED)
})

test('cards passed on both sides of an S wait for the held photo to be saved, under the viewfinder and under a stop', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/capture$/, async (route) => {
    await gate
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    })
  })
  const posts = capturePosts(page)
  const hud = page.locator('.capture-motion-hud')
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await feed(page, CARD - 40)
  await expect(hud).toContainText('dropped 1')
  await page.keyboard.press('s')
  await feed(page, CARD - 80)
  await expect(hud).toContainText('dropped 2')
  release()
  await expect(page.getByRole('button', { name: 'Retry saving' })).toBeVisible()
  const lines =
    'Set them aside. 1 of them passed before you pressed Section. After the held photo is saved, feed that one first, then do what the note under Section says for the rest.'
  await expect(stageWarn(page), 'the line asks for a card that cannot be taken yet').toContainText(lines)
  // In Motion the server's stop draws no banner over a held photo. By key it does, over the same cards.
  await page.getByRole('button', { name: /Trigger/ }).click()
  await page.getByRole('button', { name: /^(key|manual)$/i }).click()
  await expect(passedLine(page), 'the stop asks for a card that cannot be taken yet').toContainText(lines)
})

/** Call before `open`. While the returned switch is on, a frame grab fails, so a capture raises the camera stop. */
async function breakableGrab(page: Page): Promise<(on: boolean) => Promise<void>> {
  await page.addInitScript(() => {
    const real = window.createImageBitmap.bind(window)
    window.createImageBitmap = (async (...args: Parameters<typeof real>) => {
      if ((window as unknown as { __failGrab?: boolean }).__failGrab === true) throw new Error('no frame')
      return real(...args)
    }) as typeof window.createImageBitmap
  })
  return (on) =>
    page.evaluate((value) => {
      ;(window as unknown as { __failGrab: boolean }).__failGrab = value
    }, on)
}

test('an S pressed under a camera stop does not put the cards that stop holds after it', async ({ page }) => {
  const failGrab = await breakableGrab(page)
  await open(page)
  await pickRares(page)
  await motionOn(page)
  await failGrab(true)
  await feed(page, CARD)
  await expect(halted(page)).toContainText('no frame came from the camera')
  await failGrab(false)
  await feed(page, CARD - 40)
  await expect(passedLine(page)).toContainText('1 card')
  const release = await failS(page, 'refused')
  await release()
  await expect(sectionNoteLine(page)).toContainText('The store is busy')
  await expect.soft(passedLine(page), 'the stop sends a card from before the S to the note').toContainText(
    'Set it aside and re-feed it after you resume.',
  )
  await expect.soft(sectionNoteLine(page), 'the note puts a card from before the S after it').not.toContainText('not saved')
  // One more passes, behind the S: the two are told apart.
  await feed(page, CARD - 80)
  await expect(passedLine(page)).toContainText(
    'Set them aside. 1 of them passed before you pressed Section. After you resume, feed that one first, then press Section again and feed the rest.',
  )
  await expect(sectionNoteLine(page)).toContainText('The next card was not saved')
  await page.getByRole('button', { name: /^Resume captures/ }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(stageWarn(page), 'the answered stop forgot which card passed first').toContainText(
    '2 cards passed and were not saved. Set them aside. 1 of them passed before you pressed Section.',
  )
  await expect(sectionNoteLine(page)).toContainText('The next card was not saved')
})

for (const act of ['a change of trigger', 'Set aside'] as const) {
  test(`a card that stalls while an S is owed is asked for after S, through ${act}`, async ({ page }) => {
    await open(page)
    await pickRares(page)
    await motionOn(page)
    const release = await failS(page, 'refused')
    await release()
    await expect(sectionNoteLine(page)).toContainText('The store is busy')
    await stallOne(page)
    await expect.soft(stageWarn(page), 'the stalled card can be fed before the S').toContainText(
      'Set it aside. Press Section again first, then feed it again.',
    )
    await expect.soft(sectionNoteLine(page), 'the note counts no stall').not.toContainText('not saved')
    if (act === 'Set aside') {
      await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
      await expect(stageWarn(page)).toHaveCount(0)
      await expect(sectionNoteLine(page), 'Set aside forgot the card that stalled behind the S').toContainText(
        'Press Section, then capture that card.',
      )
      return
    }
    await page.getByRole('button', { name: /Trigger/ }).click()
    await page.getByRole('button', { name: /^(key|manual)$/i }).click()
    await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'manual:c')
    await expect(stageWarn(page), 'the carried stall moved in front of the S').toContainText(
      '1 card passed and was not saved. Set it aside. Press Section again first, then feed it again.',
    )
    await expect(sectionNoteLine(page), 'the note does not count the carried stall').toContainText(
      'The next card was not saved. Press Section, then capture that card.',
    )
  })
}

/* A PRESS THAT FAILS SAYS SO. The switch writes one store row, so a refused write changed nothing and a lost
   reply may have changed it: the row then shows what the store holds. */
const toldAt = (page: Page) => page.locator('.bn-toast:visible, .bn-notice:visible, [role="alert"]:visible')

test('Background Match: a refused press says so, and the switch keeps the stored state', async ({ page }) => {
  await open(page, { boxes: [], bare: true })
  await expect(bgSwitch(page)).toContainText('Off')
  await page.route(/\/pipeline\/match\/sweep$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'store_busy', message: 'The inventory is being used by another job. Wait for it to finish, then try again.' } }),
    })
  })
  const before = await toldAt(page).count()
  await bgSwitch(page).click()

  await expect.poll(() => toldAt(page).count(), { message: 'the press failed and nothing on screen says so' }).toBeGreaterThan(before)
  await expect(bgSwitch(page)).toContainText('Off')
  await expect(bgSwitch(page)).toBeEnabled()
})

test('Background Match: a press whose reply is lost shows the stored state and says it is unconfirmed', async ({ page }) => {
  await open(page, { boxes: [], bare: true })
  await expect(bgSwitch(page)).toContainText('Off')
  let stored = false
  await page.route(/\/pipeline\/match\/sweep$/, async (route) => {
    const request = route.request()
    if (request.method() === 'PUT') {
      stored = (request.postDataJSON() as { on: boolean }).on
      return route.abort('connectionreset')
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on: stored, running: stored, matched: 0 }) })
  })
  const before = await toldAt(page).count()
  await bgSwitch(page).click()

  await expect(bgSwitch(page), 'the store switched on and the row still reads Off').toContainText('On')
  await expect.poll(() => toldAt(page).count(), { message: 'the reply was lost and nothing on screen says so' }).toBeGreaterThan(before)
  await expect(page.locator('body')).not.toContainText(/nothing was (saved|changed|written)|was not (saved|changed)/i)
})

/* THE CAMERA'S OWN INSTRUCTION. A preview with no frame yet refuses the photo in the camera's words, which say
   what to do. No request reaches the server, so no word of the halt may blame the app. */
test('a capture with no camera frame shows the camera\'s own instruction', async ({ page }) => {
  await open(page)
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await page.locator('video').evaluate((video) => {
    Object.defineProperty(video, 'videoWidth', { configurable: true, get: () => 0 })
  })
  await page.getByRole('button', { name: 'Capture', exact: true }).click()

  const halt = page.locator('.capture-halt')
  await expect(halt).toContainText('no frame came from the camera')
  await expect(halt).toContainText('Wait for the preview, then capture.')
  await expect(halt).not.toContainText(/hit a problem|client_bug|Reload the page/)
})

/* ONLY THE CAMERA'S OWN REFUSALS ARE WRITTEN FOR THE PERSON. What the encode worker or the browser throws is
   for the console, and the halt says its own sentence. */
const RAW = 'rotation must be a quarter turn in degrees, not 45.'

for (const from of ['the encode worker', 'the browser', 'a missing canvas'] as const) {
  test(`a capture that ${from} fails shows a sentence for the person, and logs the raw text`, async ({ page }) => {
    const logged: string[] = []
    page.on('console', (message) => logged.push(message.text()))
    await open(page)
    await expect(sectionRow(page)).toContainText('Section 3 of 3')
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await page.evaluate(
      ({ from, raw }) => {
        if (from === 'the browser') {
          window.createImageBitmap = () => Promise.reject(new DOMException(raw, 'InvalidStateError'))
          return
        }
        if (from === 'a missing canvas') {
          /* No OffscreenCanvas, so the page encodes it, on a canvas that gives no context. */
          Object.defineProperty(window, 'OffscreenCanvas', { configurable: true, value: undefined })
          HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
          return
        }
        /* The answer `encode-worker.ts` posts when its own code threw. */
        window.Worker = class {
          onmessage: ((event: { data: unknown }) => void) | null = null
          onerror: (() => void) | null = null
          postMessage() {
            queueMicrotask(() => this.onmessage?.({ data: { ok: false, message: raw } }))
          }
          terminate() {}
        } as unknown as typeof Worker
      },
      { from, raw: RAW },
    )
    await page.getByRole('button', { name: 'Capture', exact: true }).click()

    const halt = page.locator('.capture-halt')
    await expect(halt).toContainText(
      {
        'the browser': 'The camera gave no photo. Resume captures and capture again. If it repeats, reload the page.',
        'the encode worker': /reload the page/i,
        'a missing canvas': 'This browser gave no canvas to capture into.',
      }[from],
    )
    // A frame that came was not made into a photo: the words say what to do with the card, not to look at the camera.
    if (from !== 'the browser') {
      await expect.soft(halt, 'the halt says nothing of the card').toContainText(/\bcard\b/i)
      await expect.soft(halt, 'the halt sends him to the camera').not.toContainText(/check the camera/i)
      await expect.soft(halt, 'the halt says `encoded`').not.toContainText(/encoded/i)
      const said = (await halt.innerText()).match(/could not be/gi) ?? []
      expect.soft(said.length, 'the halt says its heading twice').toBeLessThanOrEqual(1)
    }
    // A stop that says to reload the page holds the press that does it.
    if (from === 'the encode worker') {
      await expect.soft(halt.getByRole('button', { name: 'Reload Page' }), 'the stop says to reload and offers no press').toBeVisible()
    }
    await expect(halt).not.toContainText(RAW)
    if (from !== 'a missing canvas') expect(logged.join('\n')).toContain(RAW)
    // A frame that came and could not be made into a photo is never headed as a camera that sent none.
    if (from !== 'the browser') {
      await expect(halt.locator('.capture-halt-title')).toContainText('Captures stopped')
      await expect(halt.locator('.capture-halt-title'), 'the heading blames the camera').not.toContainText('no frame came')
      // The card at the lens is put aside before the reload that any line asks for.
      const words = (await halt.innerText()).toLowerCase()
      const aside = words.search(/set[^.]*aside/)
      const reload = words.indexOf('reload the page')
      expect.soft(aside, 'the halt does not say to set the card aside').toBeGreaterThanOrEqual(0)
      expect.soft(reload === -1 || aside < reload, 'the halt says to reload and capture again before the card is set aside').toBe(true)
      expect.soft(words.match(/set[^.]*aside/g)?.length ?? 0, 'the halt does not ask exactly once to set the card aside').toBe(1)
    }
  })
}

/* ---- what is owed: a card that passed the camera and is not in the store ---- */

/** Every line that asks for an owed card: the viewfinder's warning, a stop's count and the note under Section. */
const owedSays = async (page: Page): Promise<string> =>
  (await page.locator('.capture-stage-warn .capture-refused, .capture-halt-count, .capture-section-note').allInnerTexts())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

const leaveAndReturn = async (page: Page): Promise<void> => {
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
}

/** A card of box 5 stalls in section 2 and is owed. Each row then plays its events and ends on box 5.
 *  `also` names the section of a second card that the row leaves owed. */
const OWED_ORDERS: readonly { order: string; events: (page: Page, posts: unknown[]) => Promise<void>; also?: RegExp; spans?: Span[] }[] = [
  {
    order: 'S, a card saved, S, Clear',
    events: async (page, posts) => {
      await sLands(page, 4)
      await feed(page, CARD)
      await expect.poll(() => posts.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await sLands(page, 5)
      await page.getByRole('button', { name: 'Clear' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()
      await expect(page.locator('.bn-toast').filter({ hasText: 'Setup cleared' })).toBeVisible()
      await pickBox(page, 5)
      await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
    },
  },
  {
    order: 'S, box change, Set aside on the other box, back',
    events: async (page) => {
      await sLands(page, 4)
      await setAsideOnBoxSix(page)
    },
  },
  {
    // No S came before `Set aside`, so the kept step holds no card from before one.
    order: 'box change, Set aside on the other box, back, S with no answer, a card saved',
    events: async (page, posts) => {
      await setAsideOnBoxSix(page)
      const release = await failS(page, 'unanswered')
      await release()
      await expect(sectionNoteLine(page), 'the reload note drops the kept card').toContainText(
        'Reload the page. Then pick Section 2 and feed the card that passed there, if you have not.',
      )
      await feed(page, CARD)
      await expect.poll(() => posts.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await expect(sectionNoteLine(page), 'scope: the note knows a card was saved since').toContainText('Cards saved since')
    },
  },
  {
    order: 'S with no answer, box change, back',
    events: async (page) => {
      const release = await failS(page, 'unanswered')
      await release()
      await expect(sectionNoteLine(page)).toContainText('Reload the page')
      await leaveAndReturn(page)
    },
  },
  {
    order: 'S at the back, Set aside, a box change that takes the new section out, back',
    events: async (page) => {
      await setAsideAtTheBackThenLeave(page)
    },
  },
  {
    order: 'S at the back, Set aside, a box change that takes the new section out, back, S, U',
    events: async (page) => {
      await setAsideAtTheBackThenLeave(page)
      await page.keyboard.press('s')
      await expect(sectionRow(page), 'control: S made a section again').toContainText('of 4')
      await page.keyboard.press('u')
      await expect(sectionRow(page), 'control: U took that divider out').toContainText('of 3')
    },
  },
  {
    // A second card is set aside before the later S, so `U` on that divider leaves both owed.
    order: 'S at the back, Set aside, a box change that takes the new section out, back, a card saved, a card stalled, S, Set aside, U',
    also: /\bSection 3\b/,
    events: async (page, posts) => {
      await setAsideAtTheBackThenLeave(page)
      // A card saved ends the run of empty-stand reads, which would else take the warning's place.
      await feed(page, CARD)
      await expect.poll(() => posts.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await stallOne(page, 1, 1)
      await page.keyboard.press('s')
      await expect(sectionRow(page), 'control: S made a section again').toContainText('of 4')
      await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
      await expect(stageWarn(page)).toHaveCount(0)
      await page.keyboard.press('u')
      await expect(sectionRow(page), 'control: U took that divider out').toContainText('of 3')
    },
  },
  {
    // The second card is from before an S that did not land, so its step also has to keep the first one.
    order: 'box change, Set aside on the other box, back, a card saved in Section 3, a card stalled, S refused, Set aside',
    also: /\bSection 2\b[\s\S]*Then pick Section 3 and feed the card from before you pressed Section/,
    // The last section holds cards, so the box change leaves all three.
    spans: sectionsHolding([5, 5, 3]),
    events: async (page, posts) => {
      await setAsideOnBoxSix(page)
      await page.keyboard.press(']')
      await expect(sectionRow(page)).toContainText('Section 3 of 3')
      // A card saved ends the run of empty-stand reads, which would else take the warning's place.
      await feed(page, CARD)
      await expect.poll(() => posts.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
      await stallOne(page, 1, 1)
      const release = await failS(page, 'refused')
      await release()
      await expect(sectionNoteLine(page), 'scope: the S was refused').toContainText('The store is busy')
      await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
      await expect(stageWarn(page)).toHaveCount(0)
    },
  },
]

/** `Set aside` pressed with box 6 on screen, over a card of box 5, and back to box 5. */
async function setAsideOnBoxSix(page: Page): Promise<void> {
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
}

/** S from the last section, so the box change takes the new, empty one out. */
async function setAsideAtTheBackThenLeave(page: Page): Promise<void> {
  await page.keyboard.press(']')
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
  await page.keyboard.press('s')
  await expect(sectionRow(page), 'control: S made a section at the back').toContainText('Section 4 of 4')
  await expect(sectionNoteLine(page)).toContainText('from card')
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await pickBox(page, 6)
  await expect(sectionNoteLine(page), 'control: the box change takes the empty section out').toContainText('Removed empty')
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
}

for (const { order, events, also, spans } of OWED_ORDERS) {
  test(`an owed card is asked for once, with its section: ${order}`, async ({ page }) => {
    await open(page, { spans, six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    const posts = capturePosts(page)
    await stallOne(page)
    await events(page, posts)
    await expect
      .poll(async () => (await owedSays(page)).match(/\bSection 2\b/g)?.length ?? 0, { message: 'the owed card is not asked for once in its section' })
      .toBe(1)
    if (also) expect(await owedSays(page), 'the second owed card is not asked for in its section').toMatch(also)
    expect(await owedSays(page), 'a stored card is counted as owed').not.toMatch(/\b([2-9]|\d\d) cards\b/)
    expect(await unloadPrevented(page), 'a card is owed, and a reload does not ask').toBe(true)
  })
}

/* One card was fed before the box change and one after it, in another section: one section name for both would
 * send the second card into the first one's section. */
test('after an S with no answer and a box change, each card of the warning is named with its own section', async ({ page }) => {
  // The last section holds cards, so the box change leaves all three.
  await open(page, { spans: sectionsHolding([5, 5, 3]), six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page)
  await stallOne(page)
  const release = await failS(page, 'unanswered')
  await release()
  await expect(sectionNoteLine(page)).toContainText('Reload the page')
  await leaveAndReturn(page)
  await page.keyboard.press(']')
  await expect(sectionRow(page)).toContainText('Section 3 of 3')
  // A card saved ends the run of empty-stand reads, which would else take the warning's place.
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await stallOne(page, 2, 1)
  await expect(stageWarn(page).locator('.capture-refused'), 'the second card is sent to the section of the first').toContainText(
    'pick Section 2 and feed the card that passed there again, then pick Section 3 and feed the card that passed there again.',
  )
})

/* The first stop is answered from box 6, so its cards have no known section. A later stop, answered on its own
 * box, gives a section to its own cards alone. */
test('a later stop answered on screen leaves the cards of an earlier one with no known section', async ({ page }) => {
  const wire = await open(page, { spans: sectionsHolding([5, 5, 5]), six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  wire.bumpToken()
  await feed(page, CARD)
  await expect(halted(page)).toContainText('Nothing was written')
  await feed(page, CARD - 40)
  await expect(passedLine(page)).toContainText('2 cards')
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()

  wire.bumpToken()
  await feed(page, CARD - 80)
  await expect(halted(page)).toContainText('Nothing was written')
  await feed(page, CARD - 40)
  await expect(passedLine(page), 'scope: the second stop holds two more cards').toContainText('4 cards')
  await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
  await expect(halted(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await sLands(page, 4)
  await leaveAndReturn(page)
  await expect.poll(() => owedSays(page), { message: 'scope: the four cards are asked for' }).toContain('4 cards')
  expect(await owedSays(page), 'the later answer gave a section to the earlier cards').toMatch(/not known|cannot tell/i)
})

/* A card that passed behind an S with no answer is not one of the section it was pressed in. */
test('after an S with no answer and a box change, the card behind S is not named with the old section', async ({ page }) => {
  await open(page, { spans: sectionsHolding([5, 5, 3]), six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  const release = await failS(page, 'unanswered')
  await feed(page, CARD)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
  await release()
  await expect(sectionNoteLine(page)).toContainText('Reload the page')
  await leaveAndReturn(page)
  const line = stageWarn(page).locator('.capture-refused')
  await expect(line, 'scope: both cards are counted').toContainText('2 cards')
  await expect(line, 'control: the card from before S keeps its section').toContainText('Section 2')
  await expect.soft(line, 'both cards are sent to the old section').not.toHaveText(/Section 2 and feed (them|both|(the )?(2 )?cards)/i)
  await expect.soft(line, 'the card behind S is not told apart').toHaveText(/after you pressed Section|new section/i)
  // No word follows `before you pressed Section`, where it would read as part of that.
  await expect.soft(line, 'the step for the card from before S reads two ways').toContainText(
    'Pick Section 2 and feed the card from before you pressed Section. Then pick the new section',
  )
  // A held photo stops the feeding, so the line says what the feed waits for, ahead of the step.
  await page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }),
    }),
  )
  await feed(page, CARD - 80)
  await expect(page.getByRole('button', { name: 'Retry saving' }), 'scope: a photo is held').toBeVisible()
  await expect(line, 'the wait for the held photo is read as part of `before you pressed Section`').toContainText(
    'After the held photo is saved, pick Section 2 and feed the card from before you pressed Section. Then pick the new section',
  )
})

/* An S that was refused, with no card from before it: the card behind it is still owed after a box change. */
for (const order of ['Set aside, then a box change', 'a box change, then Set aside'] as const) {
  test(`a card behind a refused S is still asked for after ${order}`, async ({ page }) => {
    await open(page, { six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    const release = await failS(page, 'refused')
    await feed(page, CARD)
    await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
    await release()
    await expect(sectionNoteLine(page), 'scope: the note asks for the card').toContainText('The next card was not saved')
    const setAside = async () => {
      await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
      await expect(stageWarn(page)).toHaveCount(0)
    }
    if (order === 'Set aside, then a box change') {
      await setAside()
      await leaveAndReturn(page)
    } else {
      await leaveAndReturn(page)
      await setAside()
    }
    await afterPaint(page)
    expect.soft(await owedSays(page), 'no line asks for the card behind S').toMatch(/\bcard\b/i)
    expect.soft(await unloadPrevented(page), 'the card is owed, and a reload does not ask').toBe(true)
  })
}

/* A card set aside and still asked for, then an S with no answer with a second card behind it: both are behind an S. */
test('a kept card behind S stays in the ask when a later S gets no answer', async ({ page }) => {
  await setAsideBothSidesOfRefusedS(page)
  const posts = capturePosts(page)
  const release = await failS(page, 'unanswered')
  const hud = page.locator('.capture-motion-hud')
  const fires = async () => Number(/fires (\d+)/.exec((await hud.textContent()) ?? '')?.[1])
  await expect(hud, 'scope: the motion line counts the fires').toContainText(/fires \d+/)
  const fired = await fires()
  await feed(page, CARD - 80)
  await expect.poll(fires, { message: 'scope: the second card is fed while S is out' }).toBe(fired + 1)
  await release()
  const note = sectionNoteLine(page)
  await expect(note, 'scope: the note counts the second card with the kept one').toContainText('2 cards were not saved')
  await afterPaint(page)
  expect(posts, 'scope: the card behind the later S is not sent').toEqual([])
  // One read: a later change of the note must not answer for this one.
  expect(await note.innerText(), 'the ask to feed leaves out one of the two cards behind S').toContain(
    'feed the cards that passed after you pressed Section',
  )
})

/* The move to another screen drops the lines, as a reload does. */
test('a move to another screen with a card owed asks first, and with none owed it does not', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.message())
    void dialog.dismiss()
  })
  const go = (hash: string) => page.evaluate((to) => { window.location.hash = to }, hash)
  await go('#/gallery')
  await expect.poll(() => page.url(), { message: 'control: with nothing owed the screen is left' }).toContain('#/gallery')
  expect(asked, 'control: with nothing owed the page asks nothing').toEqual([])
  await go('#/capture')
  await expect(sectionRow(page)).toBeVisible()
  await connectCanvasCamera(page)
  await motionOn(page)
  await stallOne(page)
  await sLands(page, 4)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(sectionNoteLine(page), 'scope: the step stands').toContainText('Section 2')
  await go('#/gallery')
  await afterPaint(page)
  expect(asked.join(' '), 'the owed card is dropped with no question').toMatch(/\bcards?\b/i)
  // A card asked for here may be saved by now, and there may be more than one.
  expect.soft(asked.join(' '), 'the question states that a card is not saved').toContain('may not be saved')
  expect.soft(asked.join(' '), 'the question speaks of one card alone').toContain('One or more cards')
  expect(page.url(), 'a dismissed question left the screen').toContain('#/capture')
  await expect(sectionNoteLine(page)).toContainText('Section 2')
})

/* A kept card has no photo, so a save in the older section the step names is that card. */
test('a saved kept card ends its ask, and U on that save brings the ask back', async ({ page }) => {
  await open(page)
  await mockRemovals(page)
  await pickRares(page)
  await motionOn(page)
  const posts = capturePosts(page)
  await stallOne(page)
  await sLands(page, 4)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  const ask = 'feed the card from before you pressed Section'
  await expect(sectionNoteLine(page), 'control: the step stands').toContainText(ask)
  expect(await unloadPrevented(page), 'control: the card is owed, and a reload asks').toBe(true)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 4/ }).click()
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await expect(sectionNoteLine(page), 'the saved card does not lead back to the new section').toContainText('Pick Section 3.')
  await expect(sectionNoteLine(page), 'the line asks for a card that is saved').not.toContainText(ask)
  await expect.poll(() => unloadPrevented(page), { message: 'the new section is not picked, and a reload does not ask' }).toBe(true)
  // The next card goes to the newest section, so nothing is left to say.
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 3 of 4/ }).click()
  await expect(keptDone(page), 'the step with no card left stays on screen').toHaveCount(0)
  await expect.poll(() => unloadPrevented(page), { message: 'the pick is made, and a reload still asks' }).toBe(false)
  await page.keyboard.press('u')
  await expect(sectionNoteLine(page), 'U took the save back, and no line asks for the card').toContainText(ask)
  await expect.poll(() => unloadPrevented(page), { message: 'the card is owed again, and a reload does not ask' }).toBe(true)
})

/* After a later S, a card that passed behind the first one is in an older section too. */
test('a save settles the kept card of its own section, and U gives that card back', async ({ page }) => {
  await keptAfterLandedS(page)
  await mockRemovals(page)
  await sLands(page, 5)
  const both = `${KEPT_OLD} ${KEPT_PASSED} Then pick Section 4.`
  await expect(sectionNoteLine(page), 'control: two cards are asked for').toContainText(both)
  const posts = capturePosts(page)
  const fedIn = async (section: number, level: number, total: number) => {
    await sectionRow(page).click()
    await page.locator('.capture-opt').filter({ hasText: new RegExp(`Section ${section} of 5`) }).click()
    await feed(page, level)
    await expect.poll(() => posts.length).toBe(total)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  }
  await fedIn(3, CARD, 1)
  await expect(sectionNoteLine(page), 'the card saved in Section 3 is still asked for').toContainText(`${KEPT_OLD} Then pick Section 4.`)
  await page.keyboard.press('u')
  await expect(sectionNoteLine(page), 'U did not give the card of Section 3 back').toContainText(both)
  await fedIn(3, CARD - 40, 2)
  await fedIn(2, CARD - 80, 3)
  await expect(sectionNoteLine(page), 'with both cards saved the line still asks').toContainText('Pick Section 4.')
  await expect(sectionNoteLine(page)).not.toContainText(/feed the card/)
  await expect.poll(() => unloadPrevented(page), { message: 'the new section is not picked, and a reload does not ask' }).toBe(true)
  // A move to another screen asks by the same count.
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.message())
    void dialog.dismiss()
  })
  await page.evaluate(() => {
    window.location.hash = '#/gallery'
  })
  await expect.poll(() => page.url(), { message: 'the saved cards still hold the screen' }).toContain('#/gallery')
  expect(asked, 'the move asks about cards that are saved').toEqual([])
})

/* The word about a refused card agrees with the number of cards it names. */
test('a kept step of two cards, one of them fed and refused, does not call them `it`', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  const posts = capturePosts(page)
  await feed(page, CARD)
  await expect.poll(() => posts.length).toBe(1)
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  await stallOne(page, 2, 1)
  await sLands(page, 4)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 4/ }).click()
  await expect(sectionRow(page)).toContainText('Section 2 of 4')
  const answers: number[] = []
  page.on('response', (r) => {
    if (/\/capture$/.test(r.url())) answers.push(r.status())
  })
  wire.bumpToken()
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  await expect(halted(page)).toContainText('Nothing was written')
  // Another card reaches the lens, so the answer does not take the refused one again.
  await feed(page, CARD - 40)
  await expect(passedLine(page)).toContainText('2 cards')
  await halted(page).getByRole('button', { name: /^Keep / }).click()
  await expect(halted(page)).toHaveCount(0)
  await afterPaint(page)
  expect(answers, 'scope: the refused card was taken again, so it may be saved').toEqual([409])
  await expect(sectionNoteLine(page), 'scope: the note names the two cards').toContainText('cards from before you pressed Section')
  await expect(sectionNoteLine(page), 'two cards are called `it`').not.toHaveText(/\bcards\b[^.]*\bif it is not\b/i)
})

for (const answeredOn of [5, 6] as const) {
  const where = answeredOn === 5 ? '' : ', with Keep pressed while box 6 is on screen'
  test(`a card refused at a section stop is not asked for in \`the section you were in\` after S and a box change${where}`, async ({ page }) => {
    const wire = await open(page, { spans: sectionsHolding([5, 5, 5]), six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    wire.bumpToken()
    await feed(page, CARD)
    await expect(halted(page)).toContainText('Nothing was written')
    // Another card reaches the lens, so the answer does not take the refused one again.
    await feed(page, CARD - 40)
    await expect(passedLine(page)).toContainText('2 cards')
    if (answeredOn === 6) {
      await pickBox(page, 6)
      await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
    }
    await halted(page).getByRole('button', { name: 'Keep Rares' }).click()
    await expect(halted(page)).toHaveCount(0)
    if (answeredOn === 6) {
      await pickBox(page, 5)
      await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
    }
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    await sLands(page, 4)
    await expect.poll(() => owedSays(page), { message: 'scope: the two cards are asked for' }).toContain('2 cards')
    await leaveAndReturn(page)
    await expect.poll(() => owedSays(page), { message: 'scope: the two cards are still asked for' }).toContain('2 cards')
    const told = await owedSays(page)
    expect.soft(told, 'the section he was in is another one by now').not.toMatch(/the section you were in/i)
    // Answered away from its box, the stop gave these cards no section, so the line says that it cannot tell.
    expect.soft(told, 'the line gives no section and does not say that it is not known').toMatch(
      answeredOn === 5 ? /\bSection 2\b|not known|cannot tell/i : /the right section \(this screen cannot tell which\)/,
    )
  })
}

/* No S came before `Set aside`, so the kept step sends him to an old section. It also sends him back to where the next
 * card goes. */
for (const how of ['lands', 'is refused'] as const) {
  test(`a card set aside with another box on screen leads back to the newest section when S ${how}`, async ({ page }) => {
    await open(page, { spans: sectionsHolding([5, 5, 5]), six: 'undeclared' })
    await pickRares(page)
    await motionOn(page)
    await stallOne(page)
    await setAsideOnBoxSix(page)
    const step = 'Pick Section 2 and feed the card that passed there, if you have not'
    await expect(sectionNoteLine(page), 'control: the kept step stands').toContainText(step)
    if (how === 'lands') {
      await sLands(page, 4)
      await expect(sectionNoteLine(page), 'the step does not lead back to the new section').toContainText(`${step}. Then pick Section 3.`)
      return
    }
    await page.keyboard.press(']')
    await expect(sectionRow(page)).toContainText('Section 3 of 3')
    // A card saved ends the run of empty-stand reads, which would else take the next warning's place.
    const posts = capturePosts(page)
    await feed(page, CARD)
    await expect.poll(() => posts.length).toBe(1)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
    const release = await failS(page, 'refused')
    await release()
    await expect(sectionNoteLine(page), 'scope: the S was refused').toContainText('The store is busy')
    const back = `${step}, then pick Section 3, before you press Section again.`
    await expect(sectionNoteLine(page), 'the step does not lead back to the section S was pressed in').toContainText(back)
    // `Set aside` on a later card keeps the section that the owed S was pressed in.
    await stallOne(page, 1, 1)
    await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
    await expect(stageWarn(page)).toHaveCount(0)
    await expect(sectionNoteLine(page), '`Set aside` lost the section of the owed S').toContainText(back)
  })
}

test('a card set aside from before S, then fed and refused, is no longer asked for only if it was not fed', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await sLands(page, 4)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  const hedged = /from before you pressed Section if you have not/
  await expect(sectionNoteLine(page), 'control: before it is fed, the line cannot know').toContainText(hedged)
  await sectionRow(page).click()
  await page.locator('.capture-opt').filter({ hasText: /Section 2 of 4/ }).click()
  await expect(sectionRow(page)).toContainText('Section 2 of 4')
  const answers: number[] = []
  page.on('response', (r) => {
    if (/\/capture$/.test(r.url())) answers.push(r.status())
  })
  wire.bumpToken()
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  await expect(halted(page)).toContainText('Nothing was written')
  // Another card reaches the lens, so the answer does not take the refused one again.
  await feed(page, CARD - 40)
  await expect(passedLine(page)).toContainText('2 cards')
  await halted(page).getByRole('button', { name: /^Keep / }).click()
  await expect(halted(page)).toHaveCount(0)
  await afterPaint(page)
  expect(answers, 'scope: the refused card was taken again, so it may be saved').toEqual([409])
  const told = await owedSays(page)
  expect.soft(told, 'the refused card is still asked for only if he has not fed it').not.toMatch(hedged)
  expect.soft(told, 'the step for the refused card is dropped').toMatch(/(feed|capture) the card|refused/i)
})

test('after he feeds the second box\'s card, the first box does not ask for it again as not stored', async ({ page }) => {
  await open(page, { six: 'undeclared' })
  await pickRares(page)
  await motionOn(page)
  await stallOne(page)
  await pickBox(page, 6)
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  const posts = capturePosts(page)
  const fed = async (level: number, total: number) => {
    await feed(page, level)
    await expect.poll(() => posts.length).toBe(total)
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
  }
  // A card saved on box 6 ends the run of empty-stand reads, which would else take the warning's place.
  await fed(CARD, 1)
  await stallOne(page, 2, 1)
  // He feeds box 6's card as the line asks, and it is stored.
  await fed(CARD - 40, 2)
  await pickBox(page, 5)
  await expect(page.locator('.capture-foot-box')).toContainText('Sub-box test')
  await afterPaint(page)
  const told = await owedSays(page)
  expect(
    !/Second drawer/.test(told) || /if you have not|may be (saved|stored)|may already be/i.test(told),
    `box 6's card may be stored, and the line asks for it again as if it were not: ${told}`,
  ).toBe(true)
})

/* Set aside takes the counts, and a card behind a refused S is in no kept step: only the note asks for it. */
test('a card that only the note asks for, behind a refused S, holds the page after Set aside', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const alone = await failS(page, 'refused')
  await alone()
  await expect(sectionNoteLine(page)).toContainText('The store is busy')
  expect(await unloadPrevented(page), 'control: an S with no card behind it owes nothing, and the page asks').toBe(false)

  const release = await failS(page, 'refused')
  await feed(page, CARD)
  await expect(page.locator('.capture-motion-hud')).toContainText('fires 1')
  await release()
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(sectionNoteLine(page), 'scope: the note still asks for the card').toContainText('The next card was not saved')
  expect(await unloadPrevented(page), 'the note asks for a card, and a reload does not ask').toBe(true)
})

/* A reload drops the lines. The page asks first, or the step is there after it. */
test('a card still owed holds the page, or its step is there after the reload', async ({ page }) => {
  await open(page)
  await pickRares(page)
  await motionOn(page)
  const asks = () => unloadPrevented(page)
  expect(await asks(), 'control: with nothing owed the page asks nothing').toBe(false)
  await stallOne(page)
  await sLands(page, 4)
  await stageWarn(page).getByRole('button', { name: 'Set aside' }).click()
  await expect(stageWarn(page)).toHaveCount(0)
  await expect(sectionNoteLine(page), 'scope: the step stands').toContainText('Section 2')
  if (await asks()) {
    await keptDone(page).click()
    await expect.poll(asks, { message: 'he has ended the step, and the page still asks' }).toBe(false)
    return
  }
  await page.reload()
  await expect(sectionRow(page)).toBeVisible()
  await expect.poll(() => owedSays(page), { message: 'the reload dropped the card that is owed, with no question' }).toMatch(/\bSection 2\b/)
})

/* ---- what a stop and an open list show ---- */

const RAIL_SIZES = [
  { width: 1440, height: 900 },
  { width: 820, height: 1180 },
] as const

/** The parts of `over` that lie on `under`, in pixels of area. */
async function overlap(page: Page, over: string, under: string): Promise<number> {
  const a = (await page.locator(over).boundingBox())!
  const b = (await page.locator(under).boundingBox())!
  const wide = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const tall = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return Math.round(Math.max(0, wide) * Math.max(0, tall))
}

for (const size of RAIL_SIZES) {
  test(`a section stop covers neither the Box tile nor the Section tile (${size.width})`, async ({ page }) => {
    await setViewport(page, size)
    await pickRaresThenExpire(page)
    await page.keyboard.press('c')
    await expect(halted(page), 'scope: the stop is up').toBeVisible()
    await halted(page).locator('summary').click()
    await settleMotion(page)
    await page.evaluate(() => window.scrollTo(0, 0))
    await afterPaint(page)
    expect.soft(await overlap(page, '.capture-halt', '.capture-box-slot'), 'the stop covers the Box tile').toBe(0)
    expect.soft(await overlap(page, '.capture-halt', '.capture-section-slot'), 'the stop covers the Section tile').toBe(0)
  })
}

for (const by of ['', ', and an option key in its list answers it'] as const) test(`a section stop says once that captures stopped, and holds its presses itself${by}`, async ({ page }) => {
  await pickRaresThenExpire(page)
  const posts = capturePosts(page) as Posted[]
  await page.keyboard.press('c')
  await expect(halted(page).getByRole('button', { name: 'Keep Rares' }), 'scope: the stop holds its first press').toBeVisible()
  await expect(halted(page).getByRole('button', { name: 'Use the last section' })).toBeVisible()
  await expect(page.locator('.capture-block'), 'a Setup block repeats the stop').toHaveCount(0)
  const said = await page.evaluate(() => document.body.innerText.match(/captures stopped/gi)?.length ?? 0)
  expect(said, '"Captures stopped" is said more than once').toBe(1)
  await expect(sectionRow(page), 'the Section row is not live under the stop').toBeEnabled()
  await expectRowUnderStop(page, 'Section 3 of 3')

  // A step is no answer. The stored pick shows a move that the row would not.
  const stored = await storedPick(page, 'bid:15')
  expect(stored, 'scope: the expired pick is still stored').toMatchObject({ div: '6' })
  await page.keyboard.press('[')
  await afterPaint(page)
  expect.soft(await storedPick(page, 'bid:15'), '`[` picked a section under the stop').toEqual(stored)
  await page.keyboard.press(']')
  await afterPaint(page)
  expect.soft(await storedPick(page, 'bid:15'), '`]` picked a section under the stop').toEqual(stored)
  await expect(halted(page), 'a step took the stop down').toBeVisible()

  await sectionRow(page).click()
  const first = page.locator('.capture-opt').filter({ hasText: /Section 1 of 3/ })
  await expect(first, 'the Section list does not open under the stop').toBeVisible()
  await expect.soft(page.locator('.capture-opt[aria-pressed="true"]'), 'the list marks a section as chosen').toHaveCount(0)
  if (by === '') await first.click()
  else await page.keyboard.press('1')
  await expect(halted(page), 'the pick did not answer the stop').toHaveCount(0)
  await expect(sectionRow(page)).toContainText('Section 1 of 3')
  await page.keyboard.press('c')
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0], 'the next card does not go to the section picked').toMatchObject({ section: '1' })
})

test('an open Section list closes when a section stop comes', async ({ page }) => {
  const wire = await open(page)
  await pickRares(page)
  const release = await holdRoute(page, /\/capture$/)
  wire.bumpToken()
  await page.keyboard.press('c')
  await sectionRow(page).click()
  const choices = page.locator('.capture-opt').filter({ hasText: /Section \d of 3/ })
  await expect(choices.first(), 'scope: the Section list is open before the stop').toBeVisible()
  release()
  await expect(page.getByRole('button', { name: 'Keep Rares' }), 'scope: the stop is up').toBeVisible()
  await expect(choices, 'the Section list stays open over the stop that now asks').toHaveCount(0)
})

for (const size of RAIL_SIZES) {
  test(`the Section list opens with the picked section in view (${size.width})`, async ({ page }) => {
    await setViewport(page, size)
    await open(page, { spans: sectionsHolding(new Array<number>(30).fill(2)) })
    await expect(sectionRow(page), 'scope: the last section is the pick').toContainText('Section 30 of 30')
    await sectionRow(page).click()
    const picked = page.locator('.capture-opt[aria-pressed="true"]')
    await expect(picked, 'scope: the open list marks the pick').toContainText(/Section 30\b/)
    await expect(picked, 'the list opens with the pick out of view').toBeInViewport({ ratio: 1 })
  })
}

test('a capture carried over a reload is named by its box, section and card', async ({ page }) => {
  await open(page, { spans: sectionsHolding([3, 5, 2]) })
  await page.keyboard.press('[')
  await expect(sectionRow(page), 'scope: Rares is the pick').toContainText('Rares')
  let sent = 0
  // The save is never answered, so the page leaves while it is out.
  await page.route(/\/capture$/, () => {
    sent += 1
  })
  await page.keyboard.press('c')
  await expect.poll(() => sent).toBe(1)
  await page.reload()
  const carried = page.locator('.capture-carried')
  await expect(carried, 'scope: the reload reports the capture').toBeVisible()
  await expect.soft(carried, 'the box is not named').toContainText('Sub-box test')
  await expect.soft(carried, 'the section is not named').toContainText(/Section 2(?!\d)/)
  await expect.soft(carried, 'the card is not named by its number in the section').toContainText(cardN(6))
})

/** Box 5 with Rares picked and the camera up, then box 6 picked by keys. `key` follows the Enter at once: in
 *  the same task as the screen's first draw of box 6, or (`settled`) after the screen has come to rest. */
async function pickSixThenPress(page: Page, key: string, when: 'at once' | 'settled'): Promise<void> {
  await page.keyboard.press('b')
  await page.keyboard.type('6')
  if (when === 'at once')
    await page.evaluate((pressed) => {
      const seen = new MutationObserver(() => {
        if (!document.querySelector('.capture-foot-box')?.textContent?.includes('Second drawer')) return
        seen.disconnect()
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: pressed, bubbles: true }))
      })
      seen.observe(document.body, { childList: true, subtree: true, characterData: true })
    }, key)
  await page.keyboard.press('Enter')
  await expect(page.locator('.capture-foot-box')).toContainText('Second drawer')
  if (when === 'at once') return
  await afterPaint(page)
  await page.keyboard.press(key)
}

for (const when of ['at once', 'settled'] as const) {
  test(`S pressed ${when} after a box pick starts a section in the box picked`, async ({ page }) => {
    const wire = await open(page, { six: 'undeclared' })
    await pickRares(page)
    await pickSixThenPress(page, 's', when)
    await expect.poll(() => wire.opens.map((o) => o.box), { message: 'S started no section in the box on screen' }).toEqual(['6'])
    await expect(page.locator('body'), 'S was answered as if the box had no section').not.toContainText('No section was started')
  })

  test(`a capture pressed ${when} after a box pick sends the card to the box picked`, async ({ page }) => {
    await open(page, { six: 'undeclared' })
    // Box 6's own answer: the shared mock places every card in box 5.
    await page.route(/\/capture$/, (route) => {
      if ((route.request().postDataJSON() as { box: number }).box !== 6) return route.fallback()
      const label = 'Box 6, Section 1, Card 4'
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ box: 6, index: 4, key: '6/4', label, section: 1, card: 4, section_div: '1', new_box: false, created: true, photo: '/tmp/6-4.jpg', capture_id: null, place: { box_total: 4, located: true, label } }),
      })
    })
    await pickRares(page)
    const posts = capturePosts(page) as { box: number }[]
    await pickSixThenPress(page, 'c', when)
    await expect.poll(() => posts.map((p) => p.box), { message: 'the press sent no photo to the box on screen' }).toEqual([6])
    await expect(page.locator('body'), 'the press was answered as if the box had lost its section').not.toContainText('pick is gone')
  })
}

const boxEntry = (page: Page) => page.getByLabel(/^Type a box/)

/** A section stop on box 5, up and still waiting on its read of the box; `reads[0]` lets that read land. */
async function stopStillReading(page: Page) {
  const wire = await open(page, { six: 'undeclared' })
  await pickRares(page)
  const reads = wire.holdReads()
  wire.bumpToken()
  await page.keyboard.press('c')
  await expect(halted(page)).toContainText('Nothing was written')
  await expect.poll(() => reads.length).toBe(1)
  return reads
}

/** Enter in the Box field picks the box typed. */
async function enterPicksBoxSix(page: Page): Promise<void> {
  await expect.soft(boxEntry(page), 'the stop took the keyboard out of the Box field').toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.capture-foot-box'), 'Enter did not pick the box typed').toContainText('Second drawer')
}

for (const lands of ['before the Box field opens', 'between the number and Enter'] as const) {
  test(`a box is picked by keys under a stop whose box read lands ${lands}`, async ({ page }) => {
    const reads = await stopStillReading(page)
    if (lands === 'before the Box field opens') await reads[0]!()
    await page.keyboard.press('b')
    await page.keyboard.type('6')
    if (lands === 'between the number and Enter') await reads[0]!()
    await enterPicksBoxSix(page)
  })
}

test('a stop that comes while a box number is being typed leaves the keyboard in the Box field', async ({ page }) => {
  const wire = await open(page, { six: 'undeclared' })
  await pickRares(page)
  const release = await holdRoute(page, /\/capture$/)
  wire.bumpToken()
  await page.keyboard.press('c')
  await page.keyboard.press('b')
  await page.keyboard.type('6')
  await expect(boxEntry(page)).toBeFocused()
  await expect(halted(page)).toHaveCount(0)
  release()
  await expect(page.getByRole('button', { name: 'Keep Rares' })).toBeVisible()
  await afterPaint(page)
  await enterPicksBoxSix(page)
})

test('a button reached by hand under a stop keeps the keyboard when the box read lands', async ({ page }) => {
  const reads = await stopStillReading(page)
  await useLast(page).focus()
  await expect(useLast(page)).toBeFocused()
  await reads[0]!()
  await expect(page.getByRole('button', { name: 'Keep Rares' })).toBeVisible()
  await afterPaint(page)
  await expect(useLast(page), 'the read moved the keyboard to another button, so Enter answers the stop another way').toBeFocused()
})
