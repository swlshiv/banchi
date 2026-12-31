// Protects: Review shows the photograph beside the choices and lets the owner resolve each card in the queue.
// Governs: D23, D24, D28, D32, D77, D313, D218
import { test, expect, type Page, type Locator, type Route } from '@playwright/test'
import { settleFonts } from './fontsReady'
import { iconTip } from './iconTooltip'
import { revealServerSaid, sealEveryTest, settleAnimations, stubStore, canBeScrolledClear, covered, dismissToasts, everyStackHidesNothingItNeedNot, expectSealed, raiseRefusal, expectSizedPhoto, expectWidePhoto, placesOf, sealPage, toastsComeAndKeepClear, type Control } from './shell'
import { afterPaint, settleMotion } from './motionSettled'
import type { Place } from '../src/types'
import { NO_FREE_FIELDS, cropPreviewPayload, runRow, seedPopulatedReview, stubMatchState } from './routeFixtures'
import { describeShifts, markNow, readShifts, sumOf, watchShifts } from './layoutShift'
import { setViewport } from './phoneSwitch'

/* THE REVIEW QUEUE, ASSERTED — AND UNTIL THIS FILE EXISTED, NOTHING ASSERTED IT AT ALL.
 *
 * `docs/DESIGN.md` specifies this screen in more detail than any other in the product, and
 * `grep -rn '#/review' app/tests/` returned nothing before 2026-08-24. The screen that the
 * owner spends the most hours in was the one screen with no browser coverage: the Fulfilment
 * view has its nine-row table, the inventory screen has its reachability battery, step 6's
 * button has its own sheet, and this had prose.
 *
 * WHAT IT IS FOR, SPECIFICALLY. The split of 2026-08-24 moved the photograph beside the
 * choices and reversed a rule `docs/DESIGN.md` had stated by name. Reversing a settled rule
 * with nothing measuring the result is how it quietly drifts back — so the numbers that
 * justified the reversal are the numbers asserted here. If a later session re-stacks this
 * screen, these fail before anybody has to remember why it was split.
 *
 * EVERYTHING IS STUBBED AND THE REAL STORE IS NEVER TOUCHED, exactly as
 * `app/tests/inventory.spec.ts` argues: the writes are intercepted and read, never issued,
 * because a test's fixtures have no business in the owner's inventory.
 *
 * THE PHOTOGRAPH STUB IS 2160x3840 AND THAT IS LOAD-BEARING. The rig's Cam Link hands the
 * browser a landscape frame and the rotation is applied at encode time (D13), so the stored
 * file is 9:16. Every area assertion below is computed against that aspect; a square or 4:3
 * stand-in would make each one a confident lie about a shape the screen never sees.
 *
 * OWNER-SIDE, SO NO FLOOR FROM `docs/DESIGN.md`'s CONSTRAINTS TABLE IS ASSERTED HERE. That
 * table governs `#/fulfillment`. This is the dense end of the same system and borrowing his
 * numbers would quietly make it his screen.
 */

/* Hash form, verbatim — a path-style '/review' is served index.html by Vite, mounts the app
 * with an empty hash and renders the capture screen, which is a passing navigation to the
 * wrong view. Every test waits for `VIEW` before measuring, so an unregistered route fails
 * there and loudly rather than as a run of confusing assertions about whatever Vite served.
 * `docs/GATES.md` step 7 records what that cost when it was not done: 16 of 30 assertions
 * red, "every one of them reporting the unregistered route rather than a design defect". */
const VIEW_ROUTE = '/#/review'
const VIEW = 'main.review'

/** The measurement viewport. Every number in the split's own commit was taken here, so this is where they are checked. */
const DESK = { width: 1440, height: 900 }

/** Below `ReviewQueue.css`'s 900px breakpoint, where the screen returns to the single column
 *  it shipped with. The split is a desktop layout and the phone must keep the old one. */
const PHONE = { width: 375, height: 812 }

/** A 9:16 SVG, the rig's stored aspect. Serving something square would let a photograph that
 *  draws at the wrong shape pass every geometry assertion below. */
const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="2160" height="3840" viewBox="0 0 2160 3840">' +
  '<rect width="2160" height="3840" fill="#e6e7ea"/>' +
  '<rect x="240" y="760" width="1680" height="2320" fill="#6b7f9e"/></svg>'

type Candidate = {
  sku: string
  name: string
  set: string
  number: string
  condition: string
  market: string | null
  /* Half of what `rarity_claim_mismatch` means, on the wire since 2026-09-11 and absent on
     every entry queued before it — which is why the fixtures here carry both shapes. */
  rarity?: string
  /* Which reading found the row, where the two readings of a card disagree. */
  found_by?: 'name' | 'number'
}

const CONDITIONS = ['Near Mint', 'Near Mint Reverse Holofoil', 'Near Mint Holofoil'] as const

function candidate(at: number, market: string): Candidate {
  return {
    sku: `860${8000 + at}`,
    name: 'Snorlax',
    set: 'ME01',
    number: '014/132',
    condition: CONDITIONS[at % CONDITIONS.length] ?? 'Near Mint',
    market,
  }
}

/** The `_queue_row` shape the server answers with, narrowed to what this screen reads. Typed
 *  rather than `Record<string, unknown>` so an assertion can reach `candidates[0].sku` — an
 *  untyped fixture makes the test's own reads unprovable. */
type Entry = {
  position: string
  box: number
  index: number
  label: string
  photo: string | null
  reason: string
  candidates: Candidate[]
  market: string | null
  listing_off?: { name: string; number: string; set: string; rarity: string; condition: string }
  claim_beside_game?: boolean
  read: {
    name: string
    number: string
    set: string
    set_hint?: string
    rarity_claim?: string[]
    matcher_pick?: { name: string | null; number: string | null; set: string | null; reason: string } | null
    free_reader?: boolean
  }
  filed?: { name: string | null; number: string | null; printed_total: string | null } | null
  confidence: string
  first_seen: string
  age_days: number
  cleared_by_human: boolean
  /* Optional, like the wire's own field (`QueueEntryWire.place`): absent on every entry
     above, present on the F3 fixture below, which is the one place this file exercises
     `CaptionOrder` — the pill's "back … this card … front" line was otherwise never
     rendered by any test in this file at all. */
  place?: Place
}

function entry(
  index: number,
  reason: string,
  market: string | null,
  candidates: Candidate[],
): Entry {
  return {
    position: `2/${index}`,
    box: 2,
    index,
    label: `Box 2 · Section 1 · Card ${index}`,
    photo: `/tmp/box2/${index}.jpg`,
    reason,
    candidates,
    market,
    read: { name: 'Snorlax', number: '014/132', set: 'ME01' },
    confidence: 'high',
    first_seen: '2026-08-24',
    age_days: 0,
    cleared_by_human: false,
  }
}

/** A queue with two reasons and a real price spread, which is what `docs/DESIGN.md` says no
 *  run has ever produced: Gate B priced $0.04-$0.40 end to end, so every row landed in one
 *  band and no mixed-value lot has ever tested an edge. */
const REVIEW = [
  entry(14, 'set_ambiguous', '84.50', [candidate(0, '84.50'), candidate(1, '114.08'), candidate(2, '143.65')]),
  entry(2, 'set_ambiguous', '41.00', [candidate(0, '41.00'), candidate(1, '55.35'), candidate(2, '69.70')]),
  entry(3, 'low_confidence', '12.00', [candidate(0, '12.00'), candidate(1, '16.20')]),
  entry(4, 'no_catalog_row', '8.75', []),
  entry(5, 'low_confidence', '1.10', [candidate(0, '1.10')]),
]

/* D77 — the export rows a lookup offers for a card the pipeline found nothing for. Modelled
   on the real case: run 2026-08-29-box1-01 read `Master Yi, Wuju Master` as `Wuju Master`,
   dropping the champion, so an exact name match finds nothing and only a substring does. */
const CATALOG_ROWS: Candidate[] = [
  {
    sku: '9192027',
    name: 'Master Yi, Wuju Master',
    set: 'Unleashed',
    number: '191/219',
    condition: 'Near Mint Foil',
    market: '0.12',
  },
  {
    sku: '9197294',
    name: 'Master Yi, Wuju Master (Overnumbered)',
    set: 'Unleashed',
    number: '231/219',
    condition: 'Near Mint Foil',
    market: '51.52',
  },
]

/** A queue entry the pipeline offered NO rows for — `no_catalog_row` with zero candidates.
 *  Before D77 this was a dead end: the answer route refuses it as `no_candidates`, so the
 *  only moves were skip and stand-down. */
const NO_ROWS: Entry[] = [entry(14, 'no_catalog_row', null, [])]

/** The page's enter animation, finished.
 *
 *  THE SAME ARGUMENT `fontsReady.ts` MAKES ABOUT THE SWAP WINDOW, one branch over: `.bn-page`
 *  slides its content in over `--bn-t-slow`, so a rect read while it is still running is a
 *  measurement of a transform rather than of a layout — the frame reads 3.5px low and settles
 *  after. It cost the D28 case below a red that had nothing to do with the photograph. It
 *  weakens nothing: no threshold moves, and a page that really did shift is still shifted once
 *  the animation it was riding has ended. */
async function settleEnter(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const main = document.querySelector('main')
    return main !== null && main.getAnimations().every((one) => one.playState === 'finished')
  })
}

type Sent = { method: string; url: string; body: unknown }

/** Opens the screen with every route it calls intercepted. Returns the writes it attempted,
 *  which is the strongest thing a browser test can say about a route it must not call.
 *
 *  `catalogRows` defaults to `CATALOG_ROWS`, D77's own fixture — a fourth parameter rather
 *  than a second `page.route` call after this one returns, because the arrival fetch this
 *  screen makes on a zero-candidate entry has already gone through `open()`'s own `goto` by
 *  the time a caller could register anything after it (found running `openWide`'s first
 *  draft: a route added post-`open()` never won a single request, and every assertion read
 *  the two-row default instead). `truncated`/`found` are read off `catalogRows.length`
 *  rather than pinned at `false`, so a caller that wants to prove D23's own ceiling can pass
 *  a fixture the client should treat as cut off. */
/** THE SUMMARY BAND'S OWN READS (`GET /pipeline/match` and `GET /pipeline/match/sweep`, with and without `keys`), answered
 *  answered for every case by the file's `beforeEach`, so each one that opens Review is sealed. `/capture/sitting` is the
 *  shell's own stub. A case steers the answer through the returned object, or registers its own routes, which win.
 *  `paidKeys` are the cards waiting for a paid look; `paid` is their count. */
/* `scoped` answers only about the keys the band asked, as the server does; without it every read gets every key. */
type BandSweep = { paidKeys: string[]; unread: number; heldKeys: string[]; stuckKeys: string[]; scoped?: boolean; over?: Record<string, unknown> }

async function stubBandReads(page: Page): Promise<BandSweep> {
  await stubMatchState(page)
  const answer: BandSweep = { paidKeys: [], unread: 0, heldKeys: [], stuckKeys: [] }
  await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, (route) => {
    const query = new URL(route.request().url()).searchParams.get('keys') ?? ''
    const asked = new Set(Array.from(query.matchAll(/[^,]+/g), (found) => found[0]))
    const named = (keys: string[]) => (answer.scoped === true ? keys.filter((key) => asked.has(key)) : keys)
    const paid = named(answer.paidKeys)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ on: false, running: false, blocked: null, aside: 0, matched: 0, matched_here: 0, paid: paid.length, paid_keys: paid, held_keys: named(answer.heldKeys), stuck_keys: named(answer.stuckKeys), unread: answer.unread, ...answer.over }),
    })
  })
  return answer
}

/** Holds an answer or reversal write (`POST /review/<box>/<index>/answer`) until the promise it returns settles. The write is recorded
 *  before the hold, so a case can see it is in flight. `path` is the pathname; `body` is the JSON body (`undo` marks a reversal). */
type AnswerHold = (path: string, body: Record<string, unknown> | null) => Promise<void> | null

async function open(
  page: Page,
  review = REVIEW,
  parked: Entry[] = [],
  catalogRows: Candidate[] = CATALOG_ROWS,
  holdAnswers: AnswerHold = () => null,
  /* `true` is a server fault; an object is the refusal the route answers with. */
  catalogFails: () => boolean | { status: number; code: string; message: string } = () => false,
  /* What says the screen has drawn. A case with empty queues names what it draws in place of a card. */
  shows = '.review-card',
  route: string = VIEW_ROUTE,
): Promise<Sent[]> {
  const sent: Sent[] = []

  await page.route(/\/queues$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ review, parked }),
    })
  })

  await page.route(/\/photo\/\d+\/\d+/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG })
  })

  /* D77's catalog lookup. Fulfilled from `catalogRows`, which the zero-candidate test
     overrides; every other test in this file has candidates on every entry and so never
     reaches it. Recorded into `sent` as a GET so a test can assert it was asked at all —
     the suggest-on-arrival property is otherwise invisible. */
  await page.route(/\/catalog\?/, async (route) => {
    const request = route.request()
    sent.push({ method: request.method(), url: request.url(), body: null })
    const fails = catalogFails()
    if (fails) {
      const { status, code, message } = fails === true ? { status: 500, code: 'internal', message: 'The server said no.' } : fails
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) })
      return
    }
    const url = new URL(request.url())
    const q = url.searchParams.get('q') ?? ''
    const rows = q === '' || catalogRows.some((r) => r.name.toLowerCase().includes(q.toLowerCase()))
      ? catalogRows
      : []
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        index: 14,
        game: 'riftbound',
        query: q || 'Wuju Master',
        searched: q !== '',
        rows,
        found: rows.length,
        truncated: false,
      }),
    })
  })

  // Every write, recorded and never issued.
  await page.route(/\/(answer|group-answer)$/, async (route) => {
    const request = route.request()
    const body = request.postDataJSON() as Record<string, unknown> | null
    sent.push({ method: request.method(), url: request.url(), body })
    const held = holdAnswers(new URL(request.url()).pathname, body)
    if (held !== null) await held
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      /* `restores_to` IS AN OBJECT AND BOTH MEMBERS ARE NULL, which is the ordinary queued
         card: it has never carried a SKU — that is why it is in a queue. `canTakeBack` tests
         the OBJECT, never its members, so `null` here would mean "this answer cannot be
         reversed" and the receipt would correctly never appear. The first draft of this stub
         sent null and the undo assertion failed, which is the stub being wrong about the
         server rather than the screen being wrong about the undo. */
      body: JSON.stringify({
        position: '2/14',
        cleared: true,
        restores_to: { sku: null, condition: null },
      }),
    })
  })

  await setViewport(page, DESK)
  await page.goto(route)
  await expect(page.locator(VIEW)).toBeVisible()
  /* THE FACES BEFORE THE RULER. Every geometry case in this file measures type, and
     `index.html` fetches its faces with `display=swap` — so a rect read inside the swap window
     is a measurement of the fallback. It cost this file a real red: the frame's top was read
     4px apart either side of a Skip and the case that owns D28's no-movement property failed
     on a font arriving, not on the photograph moving. */
  await settleFonts(page)
  await settleEnter(page)
  /* Wait for the CARD, not for a photograph: a pooled entry has none by construction and the
     absent panel is the correct render for it. Waiting on `.review-photo` here would make the
     pooled test fail in the helper, several assertions before the thing it is about. */
  await expect(page.locator(shows)).toBeVisible()
  return sent
}

/* ---------------------------------------------------------------- the split, as numbers */

/* NOTHING HERE MAY REACH THE CAPTURE SERVER, AND THIS FILE PAID FOR THE RULE. Six cases below
   spent thirty seconds each on a detached switch, and two more failed as bare pixel counts,
   because the shell's `/status` went to whatever answers this checkout's capture port — the
   owner's real server in the main tree, nothing at all in a worktree, where the shell then drew
   its 44px offline banner above every measurement. Fixed by hand on 2026-09-05 and folded into
   the shared mechanism here, so there is one spelling of it rather than two.
   `app/tests/shell.ts` carries the argument, including the two invariants this call replaces:
   it asserts the banner is absent and that no route boundary is showing its crash page. */
sealEveryTest()
/* Every case opens Review, and the band reads the sweep and the free reader's state, so none may reach the real server. */
test.beforeEach(async ({ page }) => stubBandReads(page))

test('the photograph is the largest thing on the screen', async ({ page }) => {
  await open(page)
  /* 23%, NOT THE 25% FIRST WRITTEN, and the difference is an aspect ratio rather than a
     compromise. the first UI research pass computed its target from a bare card's 63:88;
     the served frame is 9:16, so the reachable ceiling with the header intact is 23.6%.
     Measured before the split: 244x432 = 8.1%.

     IT WENT RED ON THIS BRANCH AND THE FLOOR WAS NOT MOVED TO MEET THE BUILD. The rebuilt
     screen drew 692x389 at 1440x900 — 20.8% — and the whole shortfall was vertical chrome:
     24px page padding-top, 72px pagehead plus a 24px margin, 34px of filter strip plus 24px
     less an 8px pull-up, 24px of well padding, 64px page padding-bottom. 258px, of which the
     stylesheet counted 208 — a second, separate defect that ran the document 50px past a 900px
     viewport.

     The two pulled opposite ways, which is why the answer was not a number. Correcting the
     subtrahend alone would have fitted the document by taking the photograph DOWN to 642px
     (17.9%). So the chrome was cut to 172px instead, on D32's rule that the pixel budget is
     spent on the card and not on the desk — 86px off the page's own padding, the header's
     margin, the filter strip's margin and the well's — and the photograph is 728px, 23.0%.
     The arithmetic is written above `--rv-chrome` in `ReviewQueue.css`, where the pieces are. */
  /* THE BAND TAKES ITS HEIGHT FROM THE PHOTOGRAPH (the owner's ruling), so the 23% above is history. Measured with the band
     drawn: 1440 draws 338.6x602 = 0.157 and 820 draws 172.1x306 = 0.071 of the viewport. The floor is the lower, rounded
     down to two places, per width: 1440 holds 0.15 and a 600px long edge, 820 holds 0.07 and 300px, in place of 0.23 and 700. */
  for (const [width, floor, edge] of [[1440, 0.15, 600], [820, 0.07, 300]] as const) {
    await setViewport(page, { width, height: DESK.height })
    await settleAnimations(page)
    const box = await page.locator('.review-photo').boundingBox()
    expect(box).not.toBeNull()
    const share = (box!.width * box!.height) / (width * DESK.height)
    expect(share, `the photograph at ${width}`).toBeGreaterThanOrEqual(floor)
    expect(Math.max(box!.width, box!.height), `the long edge at ${width}`).toBeGreaterThanOrEqual(edge)
  }
})

test('answering a card costs no scrolling, and the page never scrolls sideways', async ({
  page,
}) => {
  await open(page)
  /* 2,356px before the split, 1,456 of it past the fold — and the 47-entry worklist was
     234px below it, so reading the queue meant taking the photograph off the screen.

     THE DOCUMENT-HEIGHT ASSERTION IS BACK, AND ITS ABSENCE WAS A REAL DEFECT RATHER THAN A
     threshold anybody chose. It was re-pointed to the surfaces below because
     `ReviewQueue.css`'s photo height under-counted the chrome around the well — 208px counted
     against 258px real — so at 1440x900 the document ran 50px past the viewport and the bottom
     of the photo WELL sat just off the fold. The chrome is 172px now, cut on D32's rule that the
     budget is spent on the card rather than the desk, and the document fits. Both instruments
     are kept: this one catches an overflow anywhere, the three below say WHICH surface left the
     screen, and a failure in one but not the other is the useful signal. */
  /* THE RULER AND THE TYPE HAVE TO AGREE ABOUT WHICH FACE IS ON SCREEN. This case takes four pixel
     measurements and was the only one in this directory that measured without settling the faces
     first. `app/index.html` fetches with `&display=swap`, which is a deliberate instruction to paint
     in the fallback and re-lay-out when the real face arrives — right for a reader, wrong for a
     ruler. Under `make design-check`'s parallel load the swap window is wide enough to be measured
     inside: observed at 88px over the viewport on a run where it passes alone every time.
     `fontsReady.ts` carries the whole argument. It weakens nothing — a false statement is still
     false, and the document either fits or it does not. */
  await settleFonts(page)

  const tall = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
  expect(tall).toBeLessThanOrEqual(0)

  const stage = await page.locator('.review-frame').boundingBox()
  expect(stage!.y).toBeGreaterThanOrEqual(0)

  const rows = page.locator('.review-candidate')
  const last = await rows.last().boundingBox()
  expect(last!.y + last!.height).toBeLessThanOrEqual(DESK.height)

  /* Skip, Search the export, Close — the three presses that move past a card. */
  const actions = await page.locator('.review-actions').boundingBox()
  expect(actions!.y + actions!.height).toBeLessThanOrEqual(DESK.height)

  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(sideways).toBeLessThanOrEqual(0)
})

test('every candidate row is on screen with the photograph', async ({ page }) => {
  await open(page)
  /* THE DEFECT THIS SCREEN WAS SPLIT FOR. Measured before: with three candidates the third
     row's bottom sat past a 900px fold, so the operator scrolled to read the choice and lost
     the photograph they were choosing against. */
  const rows = page.locator('.review-candidate')
  await expect(rows).toHaveCount(3)
  const last = await rows.last().boundingBox()
  expect(last!.y + last!.height).toBeLessThanOrEqual(DESK.height)

  const photo = await page.locator('.review-photo').boundingBox()
  expect(photo!.y).toBeLessThanOrEqual(DESK.height)
})

test('the page chrome does not push the card down the screen', async ({ page }) => {
  await open(page)
  /* `docs/DESIGN.md`'s page-chrome rule. It used to be asserted as `.review-frame` at y<=150,
     because the photograph WAS the first thing on the page — this screen now leads with a
     title, a progress reading and the reason filters, all of which are content rather than
     chrome, and the frame starts below them.

     SO IT IS ASSERTED IN TWO PARTS INSTEAD, neither of which is the old number moved: the
     page's own first content is still near the top, and everything above the card together
     costs less than 30% of the viewport, the band included. A re-added banner, a second toolbar or a
     restored lede block fails this exactly as it failed the old form. */
  const head = await page.locator('.review-pagehead').boundingBox()
  expect(head!.y).toBeLessThanOrEqual(150)

  for (const width of [1440, 820]) {
    await setViewport(page, { width, height: DESK.height })
    await settleFonts(page)
    await settleAnimations(page)
    const body = await page.locator('.review-body').boundingBox()
    /* THE BAND COUNTS AS CHROME (the owner's ruling: the photo shrinks by the band's height). Measured at 1440 and at 820,
       the card starts at 257.8px of 900 (the band is 114px of it, the rest 143.8px), so the floor is 30% of the viewport,
       270px, up from a quarter, 225px. Growing the band or the rest of the chrome past that fails here. */
    expect(body!.y).toBeLessThan(DESK.height * 0.3)
  }
})

/* ------------------------------------------------------------------------------- D28 */

/** The frame's place in the DOCUMENT, and its height, read in one go.
 *
 *  DOCUMENT COORDINATES RATHER THAN THE VIEWPORT, and the reason is a defect rather than a
 *  preference: this branch's page is 95px taller than the fold at 1440x900 (see the report on
 *  `--rv-photo-h`), so a click that Playwright has to scroll to reach moves the whole document
 *  under the sticky stage and a viewport `y` reads 92px lower for a layout that never changed.
 *  D28's claim is about the LAYOUT — the frame holds its box whether or not an image has
 *  arrived — and this is that claim measured where a scroll cannot forge it. Both reads happen
 *  inside one `evaluate`, for the reason `fontsReady.ts` gives about splitting a measurement. */
async function framePlace(page: Page): Promise<{ y: number; height: number }> {
  return page.locator('.review-frame').evaluate((el) => {
    const box = el.getBoundingClientRect()
    return { y: box.y + window.scrollY, height: box.height }
  })
}

test('the photograph does not move between cards', async ({ page }) => {
  await open(page)
  const before = await framePlace(page)

  await page.locator('.review-action', { hasText: 'Skip' }).click()
  /* AGAINST THE `aria-label`, NOT THE RENDERED TEXT, because the rendered text no longer contains
     the string this was matching. `.review-position`'s innerText is now `BOX 2SECTION 1CARD14` —
     de-dotted and uppercased by `PositionLabel` — so `/Card 14$/` can never match for ANY card and
     the assertion would go on passing while detecting nothing. That is the silently-weakened shape
     D16 forbids, and this case's whole job is to prove the Skip actually advanced. The server
     string survives verbatim on `aria-label`, which is what makes it the right thing to match.

     `.position-run`, NOT `.position-parts`: the caption sits inside the photo well now and
     `PositionLabel` is asked for its one-dimensional `flow="run"` form there. Both forms carry
     the server's string verbatim on `aria-label` — that is the component's stated contract and
     the reason the selector can move without the assertion changing meaning. */
  await expect(page.locator('.review-position .position-run')).not.toHaveAttribute(
    'aria-label',
    /Card 14$/,
  )

  const after = await framePlace(page)
  /* D28: the frame reserves its height whether or not an image has loaded, so the rows below
     sit at one y for every card. The 538px round-trip this prevents was measured on the Gate
     B captures; nothing else in the repo checks that it is still prevented. */
  expect(after.y).toBe(before.y)
  expect(after.height).toBe(before.height)
})

/* -------------------------------------------------------------------- the 1:1 loupe */

/* THE LOUPE MOVES, AS OF 2026-08-24, AND THESE CASES WERE REWRITTEN WITH IT. It used to be a
   fixed inset pinned to the frame and painting the CENTRE of the stored photograph, so this
   file asserted `background-position: 50% 50%` and that the element was on screen the moment
   the card was. Both are now wrong by design: the owner reported the fixed aim as confusing
   ("i'm kinda confused as to what i'm supposed to be looking at"), and the centre of a
   2160x3840 frame is the Pokedex data strip — which decides nothing, and whose National
   Pokedex number is the exact string D35 records the model misreading as a collector number.

   What replaced it is hidden at rest and aimed by the pointer. So the assertions move from
   "it is there, showing the middle" to the three properties the new design actually rests on:
   it is ABSENT until the pointer is over the photograph, it paints at 1:1 wherever it is
   aimed, and NOTHING survives the pointer leaving. The 1:1 assertion is the one carried over
   unchanged, because it is the reason the element exists — FADGI and Metamorfoze both require
   this class of judgement at 100%, and a magnifier that is itself a downscale is worse than no
   magnifier because it looks like evidence. */

test('the sheen loupe is absent until the pointer is on the photograph', async ({ page }) => {
  await open(page)
  await expect(page.locator('.review-photo')).toBeVisible()

  /* HIDDEN AT REST is the fix for what the owner reported, so it is asserted before anything
     else: an unexplained crop sitting on the card at all times is the confusion itself. */
  await expect(page.locator('.review-inset')).toHaveCount(0)
})

const TALL = { width: 2560, height: 1440 }

test('the Review card in a tall window keeps the whole file', async ({ page }) => {
  await open(page)
  const photo = page.locator('.review-photo')
  await expectSizedPhoto(photo, 'the Review card at the desk')
  await setViewport(page, TALL)
  await expectWidePhoto(photo, 'the Review card in a tall window')
})

test('the next two cards are fetched ahead at the size the tall window draws', async ({ page }) => {
  const asked: URL[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/photo/')) asked.push(url)
  })
  const paths = (width: string | null) =>
    [...new Set(asked.filter((url) => url.searchParams.get('width') === width).map((url) => url.pathname))].sort()
  await open(page)
  await expect.poll(() => paths('960').length, { message: 'at the desk the card and the next two are fetched' }).toBe(3)
  await afterPaint(page)
  const all = paths('960')
  expect(all, 'the fetch ahead is held to two cards, never the whole queue').toHaveLength(3)
  await setViewport(page, TALL)
  await expect.poll(() => paths(null), { message: 'in a tall window all three are fetched whole' }).toEqual(all)
})

/* The rows a card with none offered is answered from come out of the export (`GET /review/<box>/<index>/catalog`). */
test('the catalog rows of the next two cards are asked for before he gets there', async ({ page }) => {
  const sent = await open(page, [REVIEW[0] as Entry, entry(2, 'no_catalog_row', null, []), entry(3, 'no_catalog_row', null, []), entry(4, 'no_catalog_row', null, [])])
  const asked = () => [...new Set(sent.flatMap((one) => /\/review\/2\/(\d+)\/catalog/.exec(one.url)?.[1] ?? []))].sort()

  await expect.poll(asked, { message: 'the export rows of the next two cards are not asked for ahead' }).toEqual(['2', '3'])
  await afterPaint(page)
  expect(asked(), 'the fetch ahead is held to two cards').toEqual(['2', '3'])

  const never = gate()
  await page.route(/\/catalog\?/, async (route) => {
    await never.promise
    await route.fallback()
  })
  await page.keyboard.press('1')
  await expect(page.locator('.review-candidate').first(), 'the next card is not drawn whole: its rows wait for a second read').toBeVisible()
  never.release()
})

/** Takes over the requests for a whole photograph. A sized one goes to the stub under it. */
async function onWholePhoto(page: Page, answer: (route: Route) => Promise<void>): Promise<void> {
  await page.route(/\/photo\//, (route) =>
    new URL(route.request().url()).searchParams.has('width') ? route.fallback() : answer(route),
  )
}

const glassImage = (page: Page) => page.locator('.review-inset').evaluate((el) => getComputedStyle(el).backgroundImage)

test('the sheen loupe paints native pixels, not a downscale', async ({ page }) => {
  await open(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await onWholePhoto(page, async (route) => {
    await held
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG })
  })
  const photo = page.locator('.review-photo')
  await expect(photo).toBeVisible()

  await photo.hover({ position: { x: 120, y: 200 } })
  const inset = page.locator('.review-inset')
  await expect(inset, 'the glass stands before the whole file has come').toBeVisible()
  expect(await glassImage(page), 'until then it shows the picture on screen').toMatch(/[?&]width=960/)

  /* `background-size: auto` paints the file at its natural size — that is the whole of the
     1:1 guarantee, and any other value is a second downscale wearing a magnifier. The
     POSITION is no longer a constant to assert: it is the natural pixel under the pointer,
     which the next case checks by moving the pointer rather than by naming a number here. */
  const size = await inset.evaluate((el) => getComputedStyle(el).backgroundSize)
  expect(size).toBe('auto')

  /* The card on screen is a small file; the glass, where he reads small print, is the whole one. */
  await expectSizedPhoto(photo, 'the Review card')
  release()
  await expect.poll(() => glassImage(page), { message: 'the zoom swaps in the whole file' }).not.toMatch(/[?&]width=/)
  expect(await glassImage(page), 'the zoom asks for the whole file').toContain('/photo/')

  /* Centred on the pointer, which is what makes it a loupe rather than a fixed inset. Within
     a few px rather than exactly: the element is positioned by its 220px content box while
     `boundingBox()` reports the 224px border box, so the two centres differ by the border and
     asserting an exact number would be asserting that border width. What is being checked is
     that the glass sits where the pointer is — a fixed inset would be out by hundreds. */
  const box = await inset.boundingBox()
  const frame = await photo.boundingBox()
  expect(Math.abs(box!.x + box!.width / 2 - (frame!.x + 120))).toBeLessThanOrEqual(4)
  expect(Math.abs(box!.y + box!.height / 2 - (frame!.y + 200))).toBeLessThanOrEqual(4)
})

test('a whole photograph that fails to load leaves the first picture in the loupe', async ({ page }) => {
  await open(page)
  let asked = 0
  await onWholePhoto(page, async (route) => {
    asked += 1
    await route.fulfill({ status: 500, body: '' })
  })
  const photo = page.locator('.review-photo')
  await expectSizedPhoto(photo, 'the Review card')

  const failed = page.waitForResponse((response) => response.status() === 500)
  await photo.hover({ position: { x: 120, y: 200 } })
  await failed
  await afterPaint(page)
  await expect(page.locator('.review-inset'), 'the glass stands after the whole file failed').toBeVisible()
  expect(await glassImage(page), 'it keeps the first picture').toMatch(/[?&]width=960/)

  await page.mouse.move(2, 2)
  await expect(page.locator('.review-inset')).toHaveCount(0)
  await photo.hover({ position: { x: 120, y: 200 } })
  await expect.poll(() => asked, { message: 'the next hover asks for the whole file again' }).toBeGreaterThan(1)
})

test('the loupe aims where the pointer is, so the aim is never a constant', async ({ page }) => {
  await open(page)
  const photo = page.locator('.review-photo')
  await expect(photo).toBeVisible()
  const inset = page.locator('.review-inset')

  const offsetAt = async (x: number, y: number) => {
    await photo.hover({ position: { x, y } })
    await expect(inset).toBeVisible()
    return inset.evaluate((el) => getComputedStyle(el).backgroundPosition)
  }

  /* D32's argument, applied to the glass: the card fills 39% to 81% of the frame across one
     box because cards move on the tray, so ANY constant offset is a guess that is wrong per
     frame. Two aims that produced the same background offset would mean the pointer is not
     reaching the arithmetic — the defect this whole redesign exists to remove. */
  const near = await offsetAt(80, 120)
  const far = await offsetAt(300, 520)
  expect(near).not.toBe(far)
})

test('nothing the loupe did survives the pointer leaving', async ({ page }) => {
  await open(page)
  const photo = page.locator('.review-photo')
  await photo.hover({ position: { x: 120, y: 200 } })
  await expect(page.locator('.review-inset')).toBeVisible()

  /* `onPointerLeave` clears the aim, and the design comment leans on that to argue the loupe
     is not the list -> detail -> back loop docs/DESIGN.md bans on this screen: no state
     survives the pointer leaving. Asserted rather than trusted, because it is the sentence
     that makes the ban compatible with a mouse gesture at all. */
  await page.mouse.move(2, 2)
  await expect(page.locator('.review-inset')).toHaveCount(0)
})

/* ---------------------------------------------------------------- answering, and undo */

test('a digit answers the card and the answer stays reversible', async ({ page }) => {
  await page.clock.install()   // D136: the two seconds below are jumped, not slept
  const sent = await open(page)

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => sent.length).toBeGreaterThan(0)

  const write = sent[0]
  expect(write).toBeDefined()
  const body = write!.body as Record<string, unknown>
  expect(write!.method).toBe('POST')
  expect(body.sku).toBe(REVIEW[0]?.candidates[0]?.sku)

  /* D28's undo, now bounded by COUNT rather than by a clock — see `UNDO_DEPTH`. The receipt
     must still be standing well past the twenty seconds the old window allowed, which is the
     whole of that change and the one thing a timer regression would silently undo. */
  const receipt = page.locator('.review-note[role="status"]')
  await expect(receipt.first()).toBeVisible()
  // A fake clock advanced two seconds fires every timer due in them; a receipt that a timer
  // would have taken away is gone by the second read. Mutation-tested against exactly that.
  await page.clock.runFor(2000)
  await expect(receipt.first()).toBeVisible()
})

/* UX-205: a write the server cannot restore (`restores_to: null`, never an object) used to
 * write NO receipt at all — `remember` ran only when `canTakeBack` was true. Six of nine
 * answers in one real session drew nothing on screen. The receipt is unconditional now; only
 * its Undo control depends on `restores_to`. */
test('a write with no restores_to still gets a receipt, with no Undo on it', async ({ page }) => {
  const sent = await open(page)
  await page.route(/\/answer$/, async (route) => {
    const request = route.request()
    sent.push({ method: request.method(), url: request.url(), body: request.postDataJSON() })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ position: '2/14', cleared: true, restores_to: null }),
    })
  })

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBe(1)

  const receipt = page.locator('.review-note[role="status"]')
  await expect(receipt.first()).toBeVisible()
  await expect(receipt.first()).toContainText('Answered as')
  await expect(receipt.getByRole('button', { name: 'Undo' })).toHaveCount(0)

  // The session list carries the same receipt, and the same absence of Undo.
  await page.locator('.review-queue-toggle').click()
  await expect(page.locator('.review-session-row')).toHaveCount(1)
  await expect(page.locator('.review-session-row').getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

/* A CARD THAT HAS LEFT TAKES NO ANSWER AND NO UNDO. The server refuses both with `card_departed`, and its sentence is what the
 * screen says. Neither refusal is one a second press can change, so the card is not offered again and the Undo comes down. */
const DEPARTED = {
  status: 409,
  contentType: 'application/json',
  body: JSON.stringify({
    error: {
      code: 'card_departed',
      /* The sentence the server's confirm route gives today. The answer routes have no refusal of their own yet. */
      message:
        'Box 2, Section 1, Card 14 has left the inventory (sold), so its identity can no longer change. Only cards on hand can have a listing confirmed.',
    },
  }),
}

/* A notice that names a card links to it: `#/review?position=<card>`. */
test('a link that names a card opens Review on it, and the queue goes on in its own order', async ({ page }) => {
  const named = REVIEW.map((one) => ({ ...one, cid: `cid-${one.index}` }))
  const sent = await open(page, named, [], CATALOG_ROWS, () => null, () => false, '.review-card', `${VIEW_ROUTE}?position=2%2F3`)
  const writes = () => sent.filter((s) => s.method === 'POST')

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => writes().length).toBe(1)
  expect(writes()[0]?.url, 'the first answer is for the card the link named').toContain('/review/2/3/answer')
  expect(writes()[0]?.body, 'the answer names the card it is about').toMatchObject({ cid: 'cid-3' })

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => writes().length).toBe(2)
  expect(writes()[1]?.url, 'the next is the card the queue had first').toContain('/review/2/14/answer')
})

test('an answer refused because the card has left says so, and the card is not offered again', async ({ page }) => {
  const sent = await open(page)
  await page.route(/\/review\/2\/14\/answer$/, async (route) => {
    const request = route.request()
    sent.push({ method: request.method(), url: request.url(), body: request.postDataJSON() })
    await route.fulfill(DEPARTED)
  })
  const writes = () => sent.filter((s) => s.method === 'POST')

  await page.locator('.review-candidate').first().click()
  await expect(page.locator('.review-refusal')).toContainText('has left the inventory')

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => writes().length).toBe(2)
  expect(writes()[1]?.url, 'the next answer is for the next card, never the one that left').toContain('/review/2/2/answer')
  await expect(page.locator('.review-receipt'), 'the next answer has no recent answer').toContainText(/Card 2(?!\d)/)
  await expect(page.locator('.review-refusal'), 'the next answer erased the only record of the card that left').toContainText('has left the inventory')
})

test('an Undo refused because the card has left says so, and the Undo comes down', async ({ page }) => {
  const sent = await open(page)
  await page.route(/\/answer$/, async (route) => {
    const request = route.request()
    const body = request.postDataJSON() as { undo?: boolean }
    if (body.undo !== true) return route.fallback()
    sent.push({ method: request.method(), url: request.url(), body })
    await route.fulfill(DEPARTED)
  })

  await page.locator('.review-candidate').first().click()
  const undo = page.locator('.review-note[role="status"]').getByRole('button', { name: 'Undo' })
  await expect(undo).toHaveCount(1)
  await undo.click()

  await expect(page.locator('.review-refusal')).toContainText('has left the inventory')
  await expect(undo).toHaveCount(0)
})

type Reply = { status: number; contentType: string; body: string }

/** A group of `cards` answered, and its Undo pressed. `reply` gives each card's reversal: a refusal, `lost` for a request
 *  that gets no answer, or nothing to let it through. */
async function undoGroup(page: Page, cards: Entry[], reply: (index: number) => Reply | 'lost' | undefined, beforeUndo?: () => Promise<void>): Promise<Sent[]> {
  const sent = await open(page, [...cards, TWO_ROW_ODD_ONE])
  await page.route(/\/group-answer$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        answered: cards.map((card) => card.position),
        count: cards.length,
        reason: 'rarity_claim_mismatch',
        results: cards.map(({ position, index }) => ({
          position,
          box: 2,
          index,
          review_cleared: true,
          parked_cleared: false,
          restores_to: { sku: null, condition: null },
        })),
      }),
    }),
  )
  await page.route(/\/review\/2\/\d+\/answer$/, async (route) => {
    const given = reply(Number(/\/review\/2\/(\d+)\//.exec(route.request().url())?.[1]))
    if (given === undefined) return route.fallback()
    if (given === 'lost') return route.abort()
    await route.fulfill(given)
  })

  await page.getByRole('button', { name: new RegExp(`Answer all ${cards.length} together`, 'i') }).click()
  await page.locator('.review-group-confirm').click()
  await beforeUndo?.()
  await page.locator('.review-receipt').getByRole('button', { name: 'Undo' }).click()
  return sent
}

const departedSentence = (index: number) => `Box 2, Section 1, Card ${index} has left the inventory (sold). Nothing was written.`
const departedReply = (index: number): Reply => ({
  ...DEPARTED,
  body: JSON.stringify({ error: { code: 'card_departed', message: departedSentence(index) } }),
})

/* The closing words of an aim refusal, worded unlike the server's own: the screen reads them from `data.remedy`, so a
 * copy of the server's words in the screen leaves these on it. */
const AIM_REMEDY = 'Load the screen afresh and choose that card again.'
/* The words that point at the screen, in `data.on_screen`, also unlike the server's own. */
const AIM_ON_SCREEN = 'than the one you are looking at'

/** The server's aim refusal. */
function aimRefusal(code: 'card_changed' | 'card_not_found', said: string): Reply {
  return {
    status: code === 'card_changed' ? 409 : 404,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code, message: `${said} Nothing was changed. ${AIM_REMEDY}`, data: { remedy: AIM_REMEDY, on_screen: AIM_ON_SCREEN } } }),
  }
}

const changedSaid = (index: number) => `Box 2, Section 1, Card ${index} holds a different card ${AIM_ON_SCREEN}.`
/* The server's sentence for a card with no record names the box and no card. */
const NO_CARD_SAID = 'No card at that place in Box 2.'

/** A group of three answered, and its Undo refused for each card in `left` as a card that has gone, and for card `missing`
 *  as a card with no record. */
async function undoGroupWithDeparted(page: Page, left: number[], missing?: number): Promise<Sent[]> {
  return undoGroup(page, [uniform(1), uniform(2), uniform(3)], (index) => {
    if (index === missing) return aimRefusal('card_not_found', NO_CARD_SAID)
    return left.includes(index) ? departedReply(index) : undefined
  })
}

/** Three cards of one group, each with its own name, so a sentence that names cards says which. */
const namedCards = (): Entry[] =>
  ['Alpha', 'Bravo', 'Charlie'].map((name, at) => {
    const card = uniform(at + 1)
    return { ...card, candidates: card.candidates.map((row) => ({ ...row, name })), read: { ...card.read, name } }
  })

test('a group Undo with one card that has left says how many answers were undone', async ({ page }) => {
  await undoGroupWithDeparted(page, [2])

  const refusal = page.locator('.review-refusal')
  await expect(refusal).toContainText('2 answers were undone.')
  await expect(refusal).toContainText('Nothing was written for that card.')
})

test('a group Undo with two refusals puts the row label in front of the one that names no card', async ({ page }) => {
  /* Card 2 is refused first: the walk goes on past a card that has left. */
  await undoGroupWithDeparted(page, [2], 3)

  const refusal = page.locator('.review-refusal')
  const departed = departedSentence(2).replace('Nothing was written.', 'Nothing was written for that card.')
  const title = refusal.locator('.bn-notice-title')
  await expect.soft(title).toContainText('Not undone: 2 cards named Ezreal, Dashing.')
  await expect(title).toContainText(`1 answer was undone. Ezreal, Dashing: ${departed} Ezreal, Dashing: ${uniform(3).label}: No card at that place in Box 2.`)
  await expect(title).toContainText('Nothing was changed for that card.')
  await expect(title, 'the notice names a control the screen does not have').not.toContainText(AIM_REMEDY)
  await expect(title).toContainText('Reload the queue.')
  await expect(refusal.getByRole('button', { name: /Reload the Queue/ })).toBeVisible()
})

/** The reversals that reached the server, in the order sent. */
const reversals = (sent: Sent[]) => sent.filter((s) => (s.body as { undo?: boolean } | null)?.undo === true).map((s) => new URL(s.url).pathname)

test('a group Undo goes past a card that changed and a card that was sold, and each gets words it can act on', async ({ page }) => {
  const sent = await undoGroup(page, namedCards(), (index) => {
    if (index === 1) return aimRefusal('card_changed', changedSaid(1))
    return index === 2 ? departedReply(2) : undefined
  })

  await expect.poll(() => reversals(sent), 'the card behind the refused ones was never tried').toEqual(['/review/2/3/answer'])
  const title = page.locator('.review-refusal .bn-notice-title')
  await expect.soft(title, 'an Undo points at a screen that shows none of its cards').toContainText('holds a different card now.')
  await expect(title).toContainText('1 answer was undone.')
  await expect(title).toContainText('Nothing was changed for that card.')
  await expect(title, 'the notice does not name the cards that were not undone').toContainText('Not undone: Alpha and Bravo.')
  await expect(title, 'the correction is not offered for the changed card alone').toContainText(
    'If the answer for Alpha is wrong and the card is still in Inventory, search for its name there and correct it.',
  )
  await expect(title, 'the notice names a control the screen does not have').not.toContainText(AIM_REMEDY)
  await expect(title).toContainText('Reload the queue.')
  await expect(title, 'no card is left for Undo').not.toContainText('press Undo')
  await expect(page.locator('.review-refusal').getByRole('button', { name: /Reload the Queue/ })).toBeVisible()
  await expect(page.locator('.review-receipt', { hasText: 'all 3' }), 'the receipt still counts the undone cards').toHaveCount(0)
})

test('a group Undo that stops in the middle keeps the cards it can still try, and names every answer that stands', async ({ page }) => {
  const icon = page.locator('.review-receipt .review-receipt-icon path')
  let completed: string | null = null
  const sent = await undoGroup(
    page,
    namedCards(),
    (index) => {
      if (index === 1) return aimRefusal('card_changed', changedSaid(1))
      return index === 2 ? 'lost' : undefined
    },
    async () => {
      completed = await icon.getAttribute('d')
    },
  )
  expect(completed, 'no icon was read off the completed receipt').not.toBeNull()

  const title = page.locator('.review-refusal .bn-notice-title')
  await expect(page.locator('.review-receipt.is-stopped')).toBeVisible()
  await expect.soft(icon, 'a stopped Undo wears the mark of a completed act').not.toHaveAttribute('d', completed!)
  await expect(title, 'the card never tried is not named as answered').toContainText('Not undone: Alpha and Charlie.')
  await expect(title, 'the card whose request got no answer is not said to be in doubt').toContainText('Bravo may still be answered.')
  await expect(title).toContainText('To undo Bravo and Charlie, press Undo.')
  const receipt = page.locator('.review-receipt.is-stopped')
  await expect(receipt).toContainText('Undo stopped')
  await expect(receipt).toContainText('2 cards')
  await expect(receipt.getByRole('button', { name: 'Undo' })).toBeVisible()
  expect(reversals(sent), 'the walk went on past a request that got no answer').toEqual([])
})

test('a group Undo that stops with one card left shows that card by its place', async ({ page }) => {
  await undoGroup(page, namedCards(), (index) => {
    if (index === 1) return aimRefusal('card_changed', changedSaid(1))
    return index === 3 ? 'lost' : undefined
  })

  const receipt = page.locator('.review-receipt.is-stopped')
  await expect(receipt).toContainText('Undo stopped')
  await expect(receipt.locator('.review-receipt-label')).toHaveText(uniform(3).label)
  /* The card to press Undo for is named last, so "that answer" would read as it and not as the card that stands. */
  await expect(page.locator('.review-refusal .bn-notice-title')).toContainText(
    'To undo Charlie, press Undo. If the answer for Alpha is wrong and the card is still in Inventory, search for its name there and correct it.',
  )
})

test('a group Undo says a name that several cards share once, with their count', async ({ page }) => {
  const named = (index: number, name: string): Entry => {
    const card = uniform(index)
    return { ...card, candidates: card.candidates.map((row) => ({ ...row, name })), read: { ...card.read, name } }
  }
  const cards = [...[1, 2, 3, 4, 5].map((index) => uniform(index)), named(6, 'Poro Herder'), named(7, 'Calm Rune')]
  await undoGroup(page, cards, (index) => (index === 7 ? 'lost' : aimRefusal('card_changed', changedSaid(index))))

  const title = page.locator('.review-refusal .bn-notice-title')
  /* One name holds a comma, so a semicolon parts the two. */
  await expect(title).toContainText('Not undone: 5 cards named Ezreal, Dashing; and Poro Herder.')
  await expect(title).toContainText('If an answer for one of the 5 cards named Ezreal, Dashing; or Poro Herder is wrong')
})

/* A listing that is in no export is not a queue that has moved on, so only the server's `data.stale` can say. */
test('a refused group offers the reload only when a reload can help it', async ({ page }) => {
  await open(page, [uniform(1), uniform(2)])
  let stale = true
  await page.route(/\/group-answer$/, (route) =>
    route.fulfill({
      ...DEPARTED,
      body: JSON.stringify({ error: { code: 'group_entry_refused', message: `Refused while stale is ${stale}.`, data: { stale } } }),
    }),
  )
  await page.getByRole('button', { name: /Answer all 2 together/i }).click()
  const refusal = page.locator('.review-refusal')
  const reload = refusal.getByRole('button', { name: /Reload the Queue/ })

  await page.locator('.review-group-confirm').click()
  await expect(refusal).toContainText('stale is true')
  await expect(reload).toBeVisible()

  stale = false
  await page.locator('.review-group-confirm').click()
  await expect(refusal).toContainText('stale is false')
  await expect(reload, 'a reload is offered that cannot help').toHaveCount(0)
})

test('a refusal with no card on screen stands above the panel and covers none of it', async ({ page }) => {
  await open(page, [uniform(1)])
  await page.route(/\/review\/2\/1\/answer$/, (route) => route.fulfill(aimRefusal('card_not_found', NO_CARD_SAID)))

  await page.locator('.review-candidate').first().click()
  const refusal = page.locator('.review-refusal')
  const panel = page.locator('.review-done')
  await expect(refusal).toBeVisible()
  await expect(panel).toBeVisible()
  await settleAnimations(page)

  const notice = (await refusal.boundingBox())!
  const under = (await panel.boundingBox())!
  expect(notice.y + notice.height, 'the refusal lies over the panel').toBeLessThanOrEqual(under.y)
})

/* One card's Undo refused as another card, or as none: the same lines as a group, with the remedy that its own act has.
 * `close` is the key in the close panel. `stored` is the name that the act's reply sends, which is not the name the
 * photo was read as; null is a card that Inventory holds no name for, which no name search can find. */
const SINGLE_UNDOS = [
  {
    act: 'an answer',
    close: null,
    url: /\/review\/2\/14\/answer$/,
    stored: 'Munchlax',
    refused: aimRefusal('card_changed', changedSaid(14)),
    stands: 'Not undone: Munchlax.',
    remedy: 'If that answer is wrong and the card is still in Inventory, search for its name there and correct it.',
  },
  {
    act: 'a stand-down',
    close: '1',
    url: /\/review\/2\/14\/stand-down$/,
    stored: 'Munchlax',
    refused: aimRefusal('card_not_found', NO_CARD_SAID),
    stands: 'Not undone: Munchlax.',
    remedy: 'If the card should come back and is still in Inventory, search for its name there and press Bring Back to Review.',
  },
  {
    act: 'a retirement',
    close: '4',
    url: /\/inventory\/2\/14\/retire$/,
    stored: 'Munchlax',
    refused: aimRefusal('card_changed', changedSaid(14)),
    stands: 'Not undone: Munchlax.',
    remedy: 'If the card should come back and is still in Inventory, turn off In stock only there, search for its name, and press Bring this card back under Actions.',
  },
  {
    act: 'a stand-down on a card with no name',
    close: '1',
    url: /\/review\/2\/14\/stand-down$/,
    stored: null,
    refused: aimRefusal('card_not_found', NO_CARD_SAID),
    stands: 'Not undone: Box 2 · Section 1 · Card 14.',
    remedy: 'If the card should come back and is still in Inventory, find it in its box there and press Bring Back to Review.',
  },
] as const

for (const single of SINGLE_UNDOS) {
  test(`the Undo of ${single.act} refused for a lost card says what still stands and what to press`, async ({ page }) => {
    await open(page)
    await page.route(single.url, async (route) => {
      const body = route.request().postDataJSON() as { undo?: boolean }
      if (body.undo === true) return route.fulfill(single.refused)
      const restores_to = single.close === null ? { sku: null, condition: null } : { state: 'identified' }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ restores_to, name: single.stored }) })
    })

    if (single.close === null) await page.locator('.review-candidate').first().click()
    else {
      await page.keyboard.press('x')
      await expect(page.locator('.review-close')).toBeVisible()
      await page.keyboard.press(single.close)
    }
    await page.locator('.review-receipt').getByRole('button', { name: 'Undo' }).click()

    const title = page.locator('.review-refusal .bn-notice-title')
    await expect(title).toContainText(single.stands)
    await expect(title).toContainText(`Reload the queue. ${single.remedy}`)
    await expect(title, 'the notice names a control the screen does not have').not.toContainText(AIM_REMEDY)
    await expect(page.locator('.review-refusal').getByRole('button', { name: /Reload the Queue/ })).toBeVisible()
    await expect(page.locator('.review-receipt').getByRole('button', { name: 'Undo' }), 'the Undo stayed up').toHaveCount(0)
  })
}

/* A card with no record cannot be undone by a second press, and the screen is behind the store. */
test('a group Undo that finds no record of a card offers the reload and takes its Undo down', async ({ page }) => {
  await undoGroupWithDeparted(page, [], 3)

  await expect(page.locator('.review-refusal')).toContainText('No card at that place')
  await expect(page.locator('.review-refusal').getByRole('button', { name: /Reload the Queue/ }), 'no Reload the Queue button').toBeVisible()
  await expect(page.locator('.review-receipt').getByRole('button', { name: 'Undo' }), 'the Undo stayed up').toHaveCount(0)
  await expect(page.locator('.review-receipt', { hasText: 'all 3' }), 'the receipt still counts the undone cards').toHaveCount(0)
})

test('a refused answer is in view at 820 wide, where the card is one column', async ({ page }) => {
  await openWide(page)
  await setViewport(page, { width: 820, height: DESK.height })
  /* A refusal that leaves the card on screen, so its nine rows still stand above the tray. */
  const error = { code: 'sku_unknown', message: 'That row is not in the SKU list yet. Nothing was written.' }
  await page.route(/\/review\/\d+\/\d+\/answer$/, (route) => route.fulfill({ ...DEPARTED, body: JSON.stringify({ error }) }))
  const rows = page.locator('.review-catalog .review-candidate')

  await rows.first().click()

  const refusal = page.locator('.review-refusal')
  await expect(refusal).toContainText('not in the SKU list')
  await expect(rows).toHaveCount(9)
  await expect(refusal).toBeInViewport({ ratio: 1 })

  /* And it lies over no control: each one, brought to the window's foot, is what a press on it hits. */
  /* A card with no candidate rows draws no Search press: its search is the field over the catalog rows. */
  for (const [words, control] of [
    ['Skip', page.locator('.review-action', { hasText: 'Skip' })],
    ['the search field', page.locator('.review-catalog .search-field-input')],
    ['Close', page.locator('.review-action', { hasText: 'Close' })],
  ] as const) {
    await control.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await expect(control).toBeInViewport({ ratio: 1 })
    const hit = await control.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })
    expect(hit, `something lies over ${words}`).toBe(true)
  }
})

test('a refusal does not lie over Clear skips', async ({ page }) => {
  await open(page, [uniform(1)])
  const error = { code: 'sku_unknown', message: 'That listing is in no export on this Mac. Nothing was written.' }
  await page.route(/\/review\/2\/1\/answer$/, (route) => route.fulfill({ ...DEPARTED, body: JSON.stringify({ error }) }))
  await page.keyboard.press('s')
  await expect(page.locator('.review-tray-notice')).toContainText('Every waiting card has been skipped')
  await page.locator('.review-candidate').first().click()
  await expect(page.locator('.review-refusal')).toContainText('in no export')

  const clear = page.getByRole('button', { name: /Clear skips/ })
  for (const width of [820, DESK.width]) {
    await setViewport(page, { width, height: DESK.height })
    await settleAnimations(page)
    await clear.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const hit = await clear.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })
    expect(hit, `something lies over Clear skips at ${width} wide`).toBe(true)
  }
})

test('only the newest answer keeps a tray, and the rest are a rail three deep', async ({
  page,
}) => {
  const sent = await open(page)

  /* THE UNDO IS A DEPTH, NOT A CLOCK, AND THE RAIL IS WHERE THE DEPTH LIVES. One answer at a
     time is the whole shape of this screen, so a stack of receipts in the flow would push the
     next card down the page by however many cards the operator had just answered. The newest
     stays beside the card it undoes; the older ones become rows in the queue rail. */
  for (let at = 0; at < 4; at += 1) {
    await page.locator('.review-candidate').first().click()
    await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBe(at + 1)
  }

  await expect(page.locator('.review-receipt')).toHaveCount(1)

  /* THE REST ARE IN THE QUEUE, WHICH AT THIS WIDTH IS A DRAWER — the third column does not fit
     beside the sidebar until 1500px, so the rail is opened by the Queue button rather than
     standing open. Opening it is how the operator reaches the older answers, so it is how this
     case reaches them too. */
  await page.locator('.review-queue-toggle').click()
  await expect(page.locator('.review-session-tally')).toContainText('4 answered')

  /* THREE DEEP, AND THE FOURTH IS NOT DROPPED. A rail that silently forgot the oldest answer
     would be an undo the operator cannot reach for a write that already happened, so the cap
     is a fold rather than a discard. */
  await expect(page.locator('.review-session-row')).toHaveCount(3)
  const more = page.getByRole('button', { name: /more$/ })
  await expect(more).toBeVisible()
  await more.click()
  await expect(page.locator('.review-session-row')).toHaveCount(4)

  // Every one of them is still reversible — the rail is the undo, not a log of it.
  await expect(
    page.locator('.review-session-row').last().getByRole('button', { name: 'Undo' }),
  ).toBeVisible()
})

test('finding #14 (the Opus review round) — the tray has no clock: a faked minute later, the newest receipt still stands, no drain bar', async ({
  page,
}) => {
  /* THE OLD BUILD DRAINED THE TRAY OFF SCREEN AFTER TWENTY SECONDS, with a bar counting down
   * the wait — the one remaining clock on this screen. `docs/specs/undo.md` §11.1 (UN-5):
   * rank replaces the clock everywhere else on this product; this proves it here too. */
  await page.clock.install()
  const sent = await open(page)

  await page.locator('.review-candidate').first().click()
  await expect(page.locator('.review-receipt')).toHaveCount(1)
  await expect(page.locator('.review-receipt .bn-receipt-bar')).toHaveCount(0)

  /* PAST THE OLD TWENTY-SECOND WINDOW, WHICH IS NO LONGER A DEADLINE. */
  await page.clock.runFor(60_000)
  await expect(page.locator('.review-receipt')).toHaveCount(1)
  await expect(page.locator('.review-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()

  /* FINDING #11 (the Opus review round) — not only the visible control: `U` itself still
   * fires a minute later, because `useUndoHotkey` reads nothing off a clock either. */
  await page.keyboard.press('u')
  await expect
    .poll(() => sent.filter((s) => s.method === 'POST' && (s.body as { undo?: boolean } | null)?.undo === true).length)
    .toBe(1)
})

/** A gate a case holds open: `open` waits on it, the case lets it through by calling `release`. */
function gate(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

/* `docs/specs/undo.md` §10 and D329: U takes a press while an answer is out, instead of dropping it. The newest press is the
 * answer still on its way, so the reversal is of that one, and it goes out once that answer has saved. */
test('U during a held answer waits for it: the receipt reads queued, and one reversal of that receipt goes out on release', async ({ page }) => {
  const held = gate()
  const sent = await open(page, REVIEW, [], CATALOG_ROWS, (path) => (path === '/review/2/2/answer' ? held.promise : null))
  const posts = () => sent.filter((s) => s.method === 'POST')
  const undos = () => posts().filter((s) => (s.body as { undo?: boolean } | null)?.undo === true)

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => posts().length, 'the first answer is sent').toBe(1)
  const receipt = page.locator('.review-receipt').getByRole('button', { name: 'Undo' })
  await expect(receipt, 'the first answer stands as a receipt with its Undo').toBeVisible()

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => posts().length, 'the second answer is out and held').toBe(2)
  await expect(page.locator('.review-receipt'), 'the answer on its way is not the newest recent answer').toContainText(/Card 2(?!\d)/)

  await page.keyboard.press('u')
  await expect(receipt, 'the receipt U will reverse reads queued, not dropped').toHaveAttribute('data-busy', 'queued')
  await expect(receipt, 'a queued press is taken, so the disabled attribute stays off (the kit marks it aria-disabled)').not.toHaveAttribute('disabled')
  expect(undos(), 'no reversal goes out while the answer ahead is still out').toEqual([])

  held.release()
  await expect.poll(() => undos().length, 'the queued U sends its reversal once the answer ahead has saved').toBe(1)
  expect(undos()[0]?.url, 'the reversal is of the newest press, the answer that was on its way when U was pressed').toContain('/review/2/2/answer')
  await expect(page.locator('.review-photo'), 'the card whose answer was taken back is not on screen again').toHaveAttribute('alt', /Card 2$/)
})

test('control: a U pressed while a reversal is out sends nothing, and the next answer goes out alone', async ({ page }) => {
  const held = gate()
  const sent = await open(page, REVIEW, [], CATALOG_ROWS, (_path, body) => (body?.undo === true ? held.promise : null))
  const posts = () => sent.filter((s) => s.method === 'POST')

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => posts().length, 'the first answer is sent').toBe(1)
  const receipt = page.locator('.review-receipt').getByRole('button', { name: 'Undo' })
  await expect(receipt).toBeVisible()

  await page.keyboard.press('u')
  await expect.poll(() => posts().length, 'the reversal is out and held').toBe(2)
  await page.keyboard.press('u')

  held.release()
  await expect(page.locator('.review-photo'), 'the reversal did not land, so the card is not back').toHaveAttribute('alt', /Card 14$/)
  await page.locator('.review-candidate').first().click()
  await expect.poll(() => posts().length, 'the next answer is the third write on the wire').toBe(3)
  expect(
    posts().map((s) => (s.body as { undo?: boolean } | null)?.undo === true),
    'the second U reversed nothing: answer, reversal, then the next answer alone',
  ).toEqual([false, true, false])
})

/* U takes a press while an answer is out, and the receipt it reverses must not move for it. The
 * queued words draw where they take no row space (D329, D313), so the Undo keeps its x from the
 * press to the queued state. The box is read after the entry motion has settled, so a reading is
 * a position and not a frame of a transition. */
test('U during a held answer leaves the receipt Undo where it was', async ({ page }) => {
  const held = gate()
  const sent = await open(page, REVIEW, [], CATALOG_ROWS, (path) => (path === '/review/2/2/answer' ? held.promise : null))
  const posts = () => sent.filter((s) => s.method === 'POST')

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => posts().length, 'the first answer is sent').toBe(1)
  const undo = page.locator('.review-receipt').getByRole('button', { name: 'Undo' })
  await expect(undo, 'the first answer stands as a receipt with its Undo').toBeVisible()

  await page.locator('.review-candidate').first().click()
  await expect.poll(() => posts().length, 'the second answer is out and held').toBe(2)

  await settleMotion(page)
  const before = await undo.boundingBox()
  await page.keyboard.press('u')
  await expect(undo, 'the receipt U will reverse reads queued').toHaveAttribute('data-busy', 'queued')
  await settleMotion(page)
  const queued = await undo.boundingBox()

  expect(before, 'the receipt Undo has a box before U is pressed').not.toBeNull()
  expect(queued, 'the receipt Undo has a box while its reversal is queued').not.toBeNull()
  expect(queued?.x, 'U during a held answer moves the receipt Undo sideways').toBe(before?.x)

  held.release()
  await expect.poll(() => posts().filter((s) => (s.body as { undo?: boolean } | null)?.undo === true).length, 'the queued U sends its reversal on release').toBe(1)
})

/* -------------------------------------------- the next card never waits for the save (D004, D028, D029, D167, D329) */

/** A card of its own, at its own place, with two listings of its own. */
const queued = (at: number): Entry => entry(at, 'set_ambiguous', '10.00', [candidate(at * 2, '10.00'), candidate(at * 2 + 1, '12.00')])
const TWELVE = Array.from({ length: 12 }, (_, at) => queued(at + 1))
const skuOf = (at: number, listing: 1 | 2 = 1) => queued(at).candidates[listing - 1]?.sku ?? ''
const answered = (at: number, listing: 1 | 2 = 1) => `answer ${at} ${skuOf(at, listing)}`

const refusedWith = (code: string, message: string): Reply => ({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) })

/** What one request does: wait, then take the write (nothing named), refuse it (`reply`), or give no answer, with the
 *  write made (`wrote`) or not (`lost`). `attempt` counts the requests with the same words. */
type Fate = { hold?: Promise<void>; reply?: Reply; lost?: true; wrote?: true }

/** The store behind the answer, close and group routes, in the shapes the server replies with. `wire` is what reached it,
 *  in order; `held` is what it ends up holding, by card number; `most()` is the most requests that were out at once. */
async function answerStore(page: Page, fate: (words: string, attempt: number) => Fate | undefined = () => undefined) {
  const wire: string[] = []
  const held = new Map<number, string>()
  let out = 0
  let most = 0
  await page.route(/\/(answer|group-answer|stand-down|retire)$/, async (route) => {
    const path = new URL(route.request().url()).pathname
    const body = route.request().postDataJSON() as { sku?: string; condition?: string; undo?: boolean; reason?: string; answers?: { box: number; index: number; sku: string; condition: string }[] }
    const at = Number(/\/(\d+)\/[a-z-]+$/.exec(path)?.[1] ?? 0)
    const act = path.endsWith('/group-answer') ? 'group' : path.endsWith('/stand-down') ? 'stand_down' : path.endsWith('/retire') ? 'retire' : 'answer'
    const words = act === 'group' ? `group ${body.answers?.map((one) => one.index).join(',')}` : body.undo === true ? `undo ${at}` : act === 'answer' ? `answer ${at} ${body.sku}` : `${act} ${at}`
    wire.push(words)
    out += 1
    most = Math.max(most, out)
    const does = fate(words, wire.filter((one) => one === words).length) ?? {}
    if (does.hold !== undefined) await does.hold
    out -= 1
    if (does.reply !== undefined) return route.fulfill(does.reply)
    if (does.lost === true) return route.abort('connectionreset')
    if (body.undo === true) held.delete(at)
    else if (act === 'group') for (const one of body.answers ?? []) held.set(one.index, one.sku)
    else held.set(at, act === 'answer' ? (body.sku ?? '') : act)
    if (does.wrote === true) return route.abort('connectionreset')
    const restores_to = { sku: null, condition: null, set_name: null, rarity: null }
    const one = { position: `2/${at}`, box: 2, index: at, name: null }
    const reply =
      act === 'group'
        ? {
            answered: body.answers?.map(({ box, index }) => `${box}/${index}`),
            count: body.answers?.length,
            reason: 'rarity_claim_mismatch',
            results: body.answers?.map(({ box, index, sku, condition }) => ({ position: `${box}/${index}`, box, index, sku, condition, restores_to, review_cleared: true, parked_cleared: false, name: null })),
          }
        : act === 'stand_down'
          ? { ...one, stood_down: true, undone: false, reason: body.reason, queue_reason: 'set_ambiguous', queues_cleared: ['review'], reversible: true }
          : act === 'retire'
            ? { ...one, undone: false, state: 'retired', previous_state: 'identified', restores_to: 'identified', reason: body.reason }
            : body.undo === true
              ? { ...one, undone: true, sku: null, condition: null, restores_to: null, review_reopened: true, parked_reopened: false }
              : { ...one, answered: `2/${at}`, undone: false, sku: body.sku, condition: body.condition, restores_to, review_cleared: true, parked_cleared: false }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply) })
  })
  return { wire, held, most: () => most }
}

const onCard = (page: Page, at: number, why: string) =>
  expect(page.locator('.review-photo'), why).toHaveAttribute('alt', `The card photographed at Box 2 · Section 1 · Card ${at}`)

/** Presses a listing's key on card `at`, and waits for the card after it. */
async function pressOn(page: Page, at: number, listing: 1 | 2 = 1): Promise<void> {
  await page.keyboard.press(String(listing))
  await onCard(page, at + 1, `the press on card ${at} was not taken while a save was out`)
}

const progress = (page: Page) => page.locator('.review-progress-text')
const sessionRows = (page: Page) => page.locator('.review-session-row')

/** Opens the queue rail and its fold: past three recent answers, the rest stand behind "N more". */
async function openAllAnswers(page: Page): Promise<void> {
  await page.locator('.review-queue-toggle').click()
  await page.getByRole('button', { name: /more$/ }).click()
}

test('ten answers in a row with slow saves are all taken, and the store gets them one at a time in the order pressed', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, () => ({ hold: slow.promise }))
  const presses = Array.from({ length: 10 }, (_, at) => [at + 1, at % 2 === 0 ? 1 : 2] as const)

  await onCard(page, 1, 'the queue does not open on its first card')
  for (const [at, listing] of presses) await pressOn(page, at, listing)
  await expect(progress(page), 'the count does not follow the presses').toContainText('Progress 10 of 12')
  expect(store.wire, 'only the first save is out while it has not answered').toEqual([answered(1)])
  await openAllAnswers(page)
  await expect(sessionRows(page), 'a pressed card is not held in the recent answers').toHaveCount(10)
  await expect(sessionRows(page).filter({ hasText: 'Saving' }), 'a card the store does not have is not shown as Saving').toHaveCount(10)

  slow.release()
  await expect.poll(() => store.wire.length, 'a press never reached the store').toBe(10)
  await expect(sessionRows(page).filter({ hasText: 'Answered as' }), 'a saved card is not shown as answered').toHaveCount(10)
  expect(store.wire, 'the saves are not in the order of the presses').toEqual(presses.map(([at, listing]) => answered(at, listing)))
  expect([...store.held], 'the store does not end up holding what was pressed').toEqual(presses.map(([at, listing]) => [at, skuOf(at, listing)]))
  expect(store.most(), 'two saves were out at once').toBe(1)
})

test('a recent answer reads Saving until the store has it, then as answered', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  await answerStore(page, () => ({ hold: slow.promise }))

  await pressOn(page, 1)
  const receipt = page.locator('.review-receipt')
  await expect(receipt, 'a card on its way has no row in the recent answers').toContainText('Saving')
  await expect(receipt, 'the row says it is done before the store has it').not.toContainText(/answered|saved/i)

  slow.release()
  await expect(receipt, 'a saved card does not read as answered').toContainText('Answered as')
  await expect(receipt, 'a saved card still reads Saving').not.toContainText('Saving')
})

test('a save refused in the middle brings that card back with the reason, and the others are saved', async ({ page }) => {
  const slow = gate()
  const why = 'Box 2, Section 1, Card 3 still has a copy live on TCGplayer under its current listing. Take that listing down on TCGplayer. Then on the Runs screen press Refresh, and in the sheet that opens press Match the store. Then answer again.'
  await open(page, TWELVE)
  const store = await answerStore(page, (words) => ({ hold: slow.promise, ...(words === answered(3) ? { reply: refusedWith('old_sku_still_live', why) } : {}) }))

  for (const at of [1, 2, 3, 4, 5]) await pressOn(page, at)
  await expect(progress(page)).toContainText('Progress 5 of 12')
  slow.release()

  await expect.poll(() => store.wire.length, 'a refusal stopped the saves behind it').toBe(5)
  await onCard(page, 3, 'the refused card is not at the front of what is left')
  await expect(page.locator('.review-card'), 'the card does not say why it came back').toContainText('still has a copy live on TCGplayer')
  await expect(progress(page), 'the count did not go back').toContainText('Progress 4 of 12')
  await openAllAnswers(page)
  await expect(sessionRows(page)).toHaveCount(4)
  await expect(sessionRows(page).filter({ hasText: /Card 3(?!\d)/ }), 'a refused card still stands as a recent answer').toHaveCount(0)
  expect([...store.held.keys()]).toEqual([1, 2, 4, 5])
})

test('a save with no answer is sent once more, before the saves behind it', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, (words, attempt) => (words !== answered(1) ? undefined : attempt === 1 ? { lost: true } : { hold: slow.promise }))

  await pressOn(page, 1)
  await expect.poll(() => store.wire, 'a save with no answer was not sent again').toEqual([answered(1), answered(1)])
  await pressOn(page, 2)
  expect(store.wire, 'a later save did not wait behind the second send').toEqual([answered(1), answered(1)])

  slow.release()
  await expect.poll(() => store.wire).toEqual([answered(1), answered(1), answered(2)])
  await expect.poll(() => [...store.held.keys()]).toEqual([1, 2])
  await expect(page.locator('.review-refusal'), 'a save that went through the second time is reported as trouble').toHaveCount(0)
  await onCard(page, 3, 'a saved card came back')
})

test('a save with no answer twice says so on its card, is not sent a third time, and stops nothing else', async ({ page }) => {
  await open(page, TWELVE)
  const store = await answerStore(page, (words) => (words === answered(1) ? { lost: true } : undefined))

  await page.keyboard.press('1')
  await expect.poll(() => store.wire, 'a save with no answer was not sent once more').toEqual([answered(1), answered(1)])
  await onCard(page, 1, 'the card with no answer is not back to be seen')
  const card = page.locator('.review-card')
  await expect(card, 'the card does not say that the save got no answer').toContainText(/did not confirm|no answer|may or may not/i)
  await expect(card, 'a lost save may have written').not.toContainText('Nothing was written')
  await expect(page.locator('.review-receipt').filter({ hasText: 'Answered' }), 'the card reads as answered with no answer from the store').toHaveCount(0)

  await page.keyboard.press('s')
  await onCard(page, 2, 'the card with no answer holds the queue')
  await pressOn(page, 2)
  await expect.poll(() => store.wire).toEqual([answered(1), answered(1), answered(2)])
})

/* The second send's "already" refusal may be another device's act, so it proves no write of this screen's. */
for (const lostOne of [
  { what: 'answer', keys: ['1'], words: answered(1), code: 'already_answered', said: 'Box 2, Section 1, Card 1 has already been answered. Nothing was written. It may have come from the other device.' },
  { what: 'close', keys: ['x', '1'], words: 'stand_down 1', code: 'already_cleared', said: 'Box 2, Section 1, Card 1 has already been answered or stood down. Nothing was written.' },
  { what: 'retirement', keys: ['x', '4'], words: 'retire 1', code: 'already_retired', said: 'Box 2, Section 1, Card 1 is already retired, by the other device. Nothing was written.' },
]) {
  test(`a second send that finds the card no longer waiting claims no ${lostOne.what} and offers no Undo`, async ({ page }) => {
    await open(page, TWELVE)
    const store = await answerStore(page, (words, attempt) => (words !== lostOne.words ? undefined : attempt === 1 ? { lost: true } : { reply: refusedWith(lostOne.code, lostOne.said) }))
    const notice = page.locator('.review-refusal')
    const gone = 'Box 2 · Section 1 · Card 1 is no longer waiting, so it did not come back. Check it in Inventory.'

    for (const key of lostOne.keys) await page.keyboard.press(key)
    await expect.poll(() => store.wire, 'a save with no answer was not sent once more').toEqual([lostOne.words, lostOne.words])
    await expect(notice, 'the card that no longer waits is not named').toContainText(gone)
    await expect(page.locator('.review-receipt'), 'another act is claimed as this one, with its Undo').toHaveCount(0)
    await expect(progress(page), 'the card still counts as done here').toContainText('Progress 0 of 11')
    await expect(page.locator(VIEW), 'the screen says more than it knows').not.toContainText(/other device|nothing was written/i)
    await onCard(page, 2, 'the card that no longer waits came back')

    await pressOn(page, 2)
    await expect(notice, 'the next press took the notice off unread').toContainText(gone)
  })
}

test('U takes back an answer still waiting to be sent, and nothing is sent for it', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, (words) => (words === answered(1) ? { hold: slow.promise } : undefined))

  await pressOn(page, 1)
  await pressOn(page, 2)
  await page.keyboard.press('u')
  await onCard(page, 2, 'the card whose waiting answer was taken back is not on screen at once')
  await expect(progress(page)).toContainText('Progress 1 of 12')

  slow.release()
  await pressOn(page, 2, 2)
  await expect.poll(() => store.wire, 'the answer taken back before it was sent reached the store').toEqual([answered(1), answered(2, 2)])
})

/* The older answer's Undo draws where the pressed one stood, in the tray and in the recent answers. */
for (const place of [
  { where: 'in the tray', undo: async (page: Page) => page.locator('.review-receipt').getByRole('button', { name: 'Undo' }) },
  {
    where: 'in the recent answers',
    undo: async (page: Page) => {
      await page.locator('.review-queue-toggle').click()
      return sessionRows(page).filter({ hasText: /Card 2(?!\d)/ }).getByRole('button', { name: 'Undo' })
    },
  },
]) {
  test(`a double press on the Undo of a waiting answer ${place.where} takes back that answer alone`, async ({ page }) => {
    const slow = gate()
    await open(page, TWELVE)
    const store = await answerStore(page, (words) => (words === answered(1) ? { hold: slow.promise } : undefined))

    await pressOn(page, 1)
    await pressOn(page, 2)
    await (await place.undo(page)).dblclick()
    await onCard(page, 2, 'the card whose waiting answer was taken back is not on screen')
    /* The drawer takes the screen's keys, so it is closed before the next digit. */
    if (place.where === 'in the recent answers') await page.keyboard.press('Escape')

    slow.release()
    await page.keyboard.press('2')
    await expect.poll(() => store.wire, 'the second click took back the older answer too').toEqual([answered(1), answered(2, 2)])
  })
}

test('the Undo of a saved answer is taken while a later save is out, and runs behind it', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, (words) => (words === answered(2) ? { hold: slow.promise } : undefined))

  await pressOn(page, 1)
  await expect.poll(() => store.held.size).toBe(1)
  await pressOn(page, 2)
  await page.locator('.review-queue-toggle').click()
  const undo = sessionRows(page).filter({ hasText: /Card 1(?!\d)/ }).getByRole('button', { name: 'Undo' })
  await expect(undo, 'the Undo of a saved answer is locked by the save that is out').toBeEnabled()
  await undo.click()
  expect(store.wire, 'the reversal did not wait its turn').toEqual([answered(1), answered(2)])

  slow.release()
  await expect.poll(() => store.wire).toEqual([answered(1), answered(2), 'undo 1'])
  await expect.poll(() => [...store.held.keys()]).toEqual([2])
})

test('a group answer pressed while one of its cards is saving waits for it, says so, and leaves that card out', async ({ page }) => {
  const slow = gate()
  await open(page, [uniform(1), uniform(2), uniform(3), TWO_ROW_ODD_ONE])
  const store = await answerStore(page, (words) => (words === 'answer 1 9100001' ? { hold: slow.promise } : undefined))

  await pressOn(page, 1)
  await page.keyboard.press('g')
  await expect(page.locator('.review-group'), 'G is not taken while a save is out').toContainText('Answer all 2 together')
  await page.keyboard.press('Enter')
  await expect(page.locator(VIEW), 'the group answer does not say that it waits').toContainText(/Waits for .* to save/)
  expect(store.wire, 'the group answer did not wait for the save before it').toEqual(['answer 1 9100001'])

  slow.release()
  await expect.poll(() => store.wire, 'the waiting group answer was dropped').toEqual(['answer 1 9100001', 'group 2,3'])
  await expect.poll(() => [...store.held.keys()]).toEqual([1, 2, 3])
})

test('a reload pressed while a save is out waits for it and says so', async ({ page }) => {
  const slow = gate()
  let reads = 0
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/queues')) reads += 1
  })
  await open(page, TWELVE)
  await answerStore(page, () => ({ hold: slow.promise }))
  await pressOn(page, 1)
  const before = reads

  await page.keyboard.press('r')
  await expect.soft(page.locator(VIEW), 'the reload does not say that it waits').toContainText(/Waits for .* to save/)
  expect(reads, 'the queues were read before the store had the answer').toBe(before)

  slow.release()
  await expect.poll(() => reads, 'the waiting reload was dropped').toBe(before + 1)
})

test('a paid read pressed while a save is out waits for it and says so', async ({ page }) => {
  const slow = gate()
  await waiting(page, 12)
  await runsReads(page, PAST, keysOf(12))
  await paidWait(page, keysOf(12))
  const spends = await spendRoute(page, { cards: 12 })
  await open(page, TWELVE)
  await answerStore(page, () => ({ hold: slow.promise }))
  await pressOn(page, 1)

  await press(page).click()
  await expect.soft(page.locator(VIEW), 'the paid read does not say that it waits').toContainText(/Waits for .* to save/)
  expect(spends.length, 'the paid read went out while an answer was still out').toBe(0)

  slow.release()
  await expect.poll(() => spends.length, 'the waiting paid read was dropped').toBe(1)
})

/* The line holds the page until each write is answered (`holdUnload`), and a move to another screen asks nothing,
 * because the write goes on there (`useLeaveWarning.ts`). */
test('leaving the screen with a save out keeps the save, and coming back does not ask that card again', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, () => ({ hold: slow.promise }))
  await pressOn(page, 1)

  const asks = await page.evaluate(() => {
    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)
    return leaving.defaultPrevented
  })
  expect(asks, 'a reload with a save out does not ask first').toBe(true)

  await leaveReview(page)
  await backToReview(page)
  await expect(page.locator('.review-card')).toBeVisible()
  /* The server still lists card 1: it does not have the answer yet. */
  await onCard(page, 2, 'a card whose answer is still saving is asked again')
  await pressOn(page, 2)

  slow.release()
  await expect.poll(() => store.wire, 'a save was lost on the way out and back').toEqual([answered(1), answered(2)])
})

test('a close and a retirement leave the next card ready at once', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, () => ({ hold: slow.promise }))

  await page.keyboard.press('x')
  await page.keyboard.press('1')
  await onCard(page, 2, 'the closed card stays until the store answers')
  await page.keyboard.press('x')
  await page.keyboard.press('4')
  await onCard(page, 3, 'the retired card stays until the store answers')
  await pressOn(page, 3)

  slow.release()
  await expect.poll(() => store.wire).toEqual(['stand_down 1', 'retire 2', answered(3)])
})

test('a skip, the search and a listing from it are taken while a save is out', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, () => ({ hold: slow.promise }))
  await pressOn(page, 1)

  await page.keyboard.press('s')
  await onCard(page, 3, 'S is not taken while a save is out')
  await page.keyboard.press('l')
  const found = page.locator('.review-candidate[data-from="catalog"]').first()
  await expect(found, 'the search does not open while a save is out').toBeVisible()
  await found.click()
  await onCard(page, 4, 'a listing from the search is not taken while a save is out')

  slow.release()
  await expect.poll(() => store.wire).toEqual([answered(1), `answer 3 ${CATALOG_ROWS[0]?.sku}`])
})

/* -------------------------------------------- a save that fails: what he reads, and what his next press can do */

const notice = (page: Page) => page.locator('.review-refusal')

/** Stops the page's clock, so the hold on a returned card ends only when the case says. Needs `page.clock.install()`. */
async function freezeClock(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000)
}

/** Ends the hold on a card that came back, and lets the clock run again: the write line waits a turn between two writes. */
async function endTheHold(page: Page): Promise<void> {
  await page.clock.runFor(701)
  await page.clock.resume()
}

test('two refusals with nothing behind the second keep both lines, each naming its card', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  await answerStore(page, (words) =>
    words === answered(1)
      ? { hold: slow.promise, reply: refusedWith('already_answered', 'That card was already answered. Nothing was written.') }
      : words === answered(2)
        ? { reply: refusedWith('already_answered', 'Box 2, Section 1, Card 2 has already been answered. Nothing was written.') }
        : undefined,
  )
  await pressOn(page, 1)
  await pressOn(page, 2)
  slow.release()

  await expect(notice(page)).toContainText('Card 2 has already been answered')
  await expect(notice(page), 'the first refusal was replaced, or does not name its card').toContainText('Box 2 · Section 1 · Card 1: That card was already answered')
})

test('an Undo that runs after a held refusal keeps its line and adds to it', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, (words) =>
    words === answered(2)
      ? { hold: slow.promise, reply: refusedWith('already_answered', 'Box 2, Section 1, Card 2 has already been answered. Nothing was written.') }
      : words === 'undo 1'
        ? { reply: refusedWith('not_answered', 'Box 2, Section 1, Card 1 has no answer to take back.') }
        : undefined,
  )
  await pressOn(page, 1)
  await expect.poll(() => store.held.size).toBe(1)
  await pressOn(page, 2)
  await page.locator('.review-queue-toggle').click()
  await sessionRows(page).filter({ hasText: /Card 1(?!\d)/ }).getByRole('button', { name: 'Undo' }).click()
  slow.release()

  await expect(notice(page)).toContainText('has no answer to take back')
  await expect(notice(page), 'the Undo took off the refusal that was not read').toContainText('Card 2 has already been answered')
})

/* A failed Undo can answer long after its press, and nothing else records it, so no later press takes it off. */
const TOO_LATE = 'Box 2, Section 1, Card 1 is listed, and deleting the card does not undo that. Undo it on the card itself.'
/* How a dropped write reads while the server still answers reads: the start of it, which claims nothing about the write. */
const NO_REPLY = 'The server is running, but'

/** What the screen says while an Undo holds the answers. */
const UNDO_WAITS = 'Waits for the undo to save.'

/** Card 1 answered and saved, then U with a reversal that fails as `fate` says, then card 2 answered once `said` is up. */
async function undoFailsThenAnswer(page: Page, fate: Fate, said: string) {
  await open(page, TWELVE)
  const store = await answerStore(page, (words) => (words === 'undo 1' ? fate : undefined))
  await pressOn(page, 1)
  await expect.poll(() => store.held.size).toBe(1)
  await page.keyboard.press('u')
  await expect(notice(page), 'the failed Undo is not said').toContainText(said)
  await expect(page.locator(VIEW), 'the failed Undo still holds the answers').not.toContainText(UNDO_WAITS)
  await pressOn(page, 2)
  await expect(notice(page), 'the next answer erased the failed Undo').toContainText(said)
  return store
}

test('a final refusal of an Undo stays on screen after the next answer and another Undo', async ({ page }) => {
  const store = await undoFailsThenAnswer(page, { reply: refusedWith('undo_too_late', TOO_LATE) }, 'is listed, and deleting')
  await page.locator('.review-queue-toggle').click()
  await expect(sessionRows(page).filter({ hasText: /Card 2(?!\d)/ })).toHaveCount(1)
  await expect(sessionRows(page).filter({ hasText: /Card 1(?!\d)/ }), 'a finally refused Undo keeps its recent answer').toHaveCount(0)
  await page.keyboard.press('Escape')

  await pressOn(page, 3)
  await expect(notice(page), 'the next answer erased the only record that the answer still stands').toContainText('is listed, and deleting')

  await expect.poll(() => store.held.has(3)).toBe(true)
  await expect(page.locator('.review-receipt')).toContainText('Answered as')
  await page.keyboard.press('u')
  await onCard(page, 3, 'the Undo of the later answer did not bring its card back')
  await expect(notice(page), 'another Undo erased the refused one').toContainText('is listed, and deleting')
})

test('a lost-connection Undo notice stays on screen after the next answer', async ({ page }) => {
  await undoFailsThenAnswer(page, { lost: true }, NO_REPLY)

  await pressOn(page, 3)
  await expect(notice(page), 'the next answer erased the lost Undo').toContainText(NO_REPLY)
})

test('pressing a failed Undo again replaces its own notice and keeps the other held lines', async ({ page }) => {
  const again = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, (words, attempt) =>
    words === answered(2)
      ? { reply: refusedWith('already_answered', 'Box 2, Section 1, Card 2 has already been answered. Nothing was written.') }
      : words === 'undo 1' && attempt < 3
        ? { lost: true, hold: attempt === 2 ? again.promise : undefined }
        : undefined,
  )
  const saidTimes = async () => ((await notice(page).textContent()) ?? '').split(NO_REPLY).length - 1
  const reversalsOut = () => store.wire.filter((words) => words === 'undo 1').length
  await pressOn(page, 1)
  await expect.poll(() => store.held.size).toBe(1)
  await pressOn(page, 2)
  await expect(notice(page)).toContainText('Card 2 has already been answered')

  await page.keyboard.press('u')
  await expect.poll(saidTimes, 'the lost Undo is not said').toBe(1)
  await page.keyboard.press('u')
  await expect.poll(reversalsOut).toBe(2)
  await expect.poll(saidTimes, 'the line of the first Undo stays while it is pressed again').toBe(0)
  again.release()
  await expect.poll(saidTimes, 'a second failure is not said once').toBe(1)
  await expect(notice(page), 'the second Undo took off the refused save').toContainText('Card 2 has already been answered')

  await page.keyboard.press('u')
  await onCard(page, 1, 'the third Undo did not bring the card back')
  await expect.poll(saidTimes, 'an Undo that worked still says it got no answer').toBe(0)
  await expect(notice(page), 'the Undo that worked took off the refused save').toContainText('Card 2 has already been answered')
})

for (const many of [
  { what: 'two cards that had left', left: [1, 2], missing: undefined, said: departedSentence(2).replace('Nothing was written.', '') },
  { what: 'a card with no record', left: [2], missing: 3, said: 'No card at that place' },
]) {
  test(`a group Undo refused for ${many.what} stays on screen after the next answer`, async ({ page }) => {
    const sent = await undoGroupWithDeparted(page, many.left, many.missing)
    const answers = () => sent.filter((s) => s.url.endsWith('/answer') && (s.body as { undo?: boolean }).undo !== true)
    await expect(notice(page)).toContainText(many.said)

    await page.keyboard.press('1')
    await expect.poll(() => answers().length, 'the next digit was not taken').toBe(1)
    await expect(page.locator('.review-receipt')).toContainText('Answered as')
    await expect(notice(page), 'the next answer erased the refused group Undo').toContainText(many.said)
  })
}

test('a group refused after he left its check keeps its reason on the next answer', async ({ page }) => {
  await page.clock.install()
  const slow = gate()
  await open(page, [uniform(1), uniform(2), uniform(3), TWO_ROW_ODD_ONE])
  const store = await answerStore(page, (words) => (words === 'group 1,2,3' ? { hold: slow.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : undefined))
  await page.keyboard.press('g')
  await page.keyboard.press('Enter')
  await expect.poll(() => store.wire).toEqual(['group 1,2,3'])
  await page.keyboard.press('Escape')
  await onCard(page, 9, 'Escape did not leave the check with the group on its way')
  await freezeClock(page)
  slow.release()
  await onCard(page, 1, 'the refused cards did not come back')
  await expect(notice(page)).toContainText('in no export')

  await endTheHold(page)
  await pressOn(page, 1)
  await expect(notice(page), 'the next answer took the reason off the returned cards').toContainText('in no export')
})

test('a card that a refusal brings back takes no digit, click, Enter or close choice at first', async ({ page }) => {
  await page.clock.install()
  const slow = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, (words, attempt) =>
    words === answered(1) && attempt === 1 ? { hold: slow.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : undefined,
  )
  await pressOn(page, 1)
  await freezeClock(page)
  slow.release()
  await onCard(page, 1, 'the refused card did not come back')

  const second = page.locator('.review-candidate').nth(1)
  await page.keyboard.press('2')
  await second.click()
  await second.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('x')
  await page.keyboard.press('1')
  await onCard(page, 1, 'a press meant for another card was taken on the returned one')

  await endTheHold(page)
  await page.keyboard.press('4')
  await onCard(page, 2, 'the close choice is not taken once the card has been seen')
  await expect.poll(() => store.wire, 'a press meant for another card wrote on the returned one').toEqual([answered(1), 'retire 1'])
})

test('the group check takes no Enter at once after a card came back', async ({ page }) => {
  await page.clock.install()
  const slow = gate()
  await open(page, [uniform(1), uniform(2), uniform(3)])
  const store = await answerStore(page, (words) => (words === 'answer 1 9100001' ? { hold: slow.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : undefined))
  await pressOn(page, 1)
  await freezeClock(page)
  slow.release()
  await onCard(page, 1, 'the refused card did not come back')

  await page.keyboard.press('g')
  await expect(page.locator('.review-group')).toContainText('Answer all 3 together')
  await page.keyboard.press('Enter')
  await expect(progress(page), 'the Enter answered a card that had only just come back').toContainText('Progress 0 of 3')

  await endTheHold(page)
  await page.keyboard.press('Enter')
  await expect.poll(() => store.wire, 'the group is not answered once the card has been seen').toEqual(['answer 1 9100001', 'group 1,2,3'])
})

test('a card that a late reversal brings back takes no digit at first, after a wait in line or a press past it', async ({ page }) => {
  await page.clock.install()
  let slow = gate()
  let holds = answered(1)
  await open(page, TWELVE)
  const store = await answerStore(page, (words, attempt) => (words === holds && attempt === 1 ? { hold: slow.promise } : undefined))

  /* U while the answer is still out, so the reversal waits its turn. */
  await pressOn(page, 1)
  await page.keyboard.press('u')
  await freezeClock(page)
  slow.release()
  /* The line waits a timer turn between two writes, and the clock is frozen, so it is ticked until the reversal is out. */
  await expect
    .poll(async () => {
      await page.clock.runFor(1)
      return store.wire.at(-1)
    }, 'the reversal was not sent')
    .toBe('undo 1')
  await onCard(page, 1, 'the reversal did not bring the card back')
  await page.keyboard.press('2')
  await onCard(page, 1, 'a digit answered a card that a waiting reversal had only just brought back')
  await endTheHold(page)
  await pressOn(page, 1)
  await expect.poll(() => store.wire, 'a digit wrote on a card that a waiting reversal brought back').toEqual([answered(1), 'undo 1', answered(1)])

  /* U with nothing ahead, then a skip of the next card while the reversal is out: no answer is taken then. */
  await expect(page.locator('.review-receipt')).toContainText('Answered as')
  slow = gate()
  holds = 'undo 2'
  await pressOn(page, 2)
  await expect(page.locator('.review-receipt')).toContainText('Answered as')
  await page.keyboard.press('u')
  await expect.poll(() => store.wire.at(-1)).toBe('undo 2')
  await page.keyboard.press('s')
  await onCard(page, 4, 'the skip was not taken while the reversal was out')
  await freezeClock(page)
  slow.release()
  await onCard(page, 2, 'the reversal did not bring the card back')
  /* The answers are open again, so only the short hold on a card that came back unasked can refuse the digit. */
  await expect(page.locator(VIEW), 'the reversal still holds the answers').not.toContainText(UNDO_WAITS)
  await page.keyboard.press('2')
  await onCard(page, 2, 'a digit answered a card that came back past a later press')
  await endTheHold(page)
  await page.keyboard.press('1')
  await expect.poll(() => store.wire.slice(3), 'a digit wrote on a card that came back past a later press').toEqual([answered(2), 'undo 2', answered(2)])
})

test('control: a card that his own U brings straight back takes the next digit at once', async ({ page }) => {
  await page.clock.install()
  await open(page, TWELVE)
  const store = await answerStore(page)
  await pressOn(page, 1)
  await expect(page.locator('.review-receipt')).toContainText('Answered as')
  await freezeClock(page)
  await page.keyboard.press('u')
  await onCard(page, 1, 'the reversal did not bring the card back')
  await page.keyboard.press('2')
  await expect.poll(() => store.wire, 'the card he asked back is held from him').toEqual([answered(1), 'undo 1', answered(1, 2)])
})

/* The card up while an Undo is out is not the one it brings back, so a press on it would write on the wrong card. */
test('while the Undo of a saved answer is out, no digit, close choice or group Enter writes, and the screen says what they wait for', async ({ page }) => {
  const held = gate()
  await open(page, [uniform(1), uniform(2), uniform(3)])
  const store = await answerStore(page, (words) => (words === 'undo 1' ? { hold: held.promise } : undefined))
  const first = 'answer 1 9100001'
  await pressOn(page, 1)
  await expect.poll(() => store.held.size).toBe(1)
  /* The store holds it before the screen has the reply. A U in that gap waits in line, and its card comes back held. */
  await expect(page.locator('.review-receipt')).toContainText('Answered as')

  await page.keyboard.press('u')
  await expect.poll(() => store.wire).toEqual([first, 'undo 1'])

  await page.keyboard.press('1')
  await onCard(page, 2, 'a digit was taken while an Undo is out')
  await page.locator('.review-candidate').first().click()
  await onCard(page, 2, 'a click on a listing was taken while an Undo is out')

  /* A close choice is taken only from its panel, so the panel does not open, by its key or by its press. */
  const panel = page.locator('.review-close')
  await page.keyboard.press('x')
  await expect(panel, 'X opens the close panel over the words that say what its choices wait for').toHaveCount(0)
  await page.keyboard.press('1')
  await onCard(page, 2, 'X and a choice closed the card while an Undo is out')
  await page.locator('.review-action', { hasText: 'Close' }).click()
  await expect(panel, 'the Close press opens its panel while an Undo is out').toHaveCount(0)
  await expect(page.locator(VIEW), 'the screen does not say what a press waits for').toContainText(UNDO_WAITS)

  await page.keyboard.press('g')
  const group = page.locator('.review-group')
  await expect(group).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(progress(page), 'the group answer was taken while an Undo is out').toContainText('Progress 1 of 3')
  await expect(group, 'the group check does not say what it waits for').toContainText(UNDO_WAITS)
  await page.keyboard.press('Escape')
  await onCard(page, 2, 'Escape did not leave the group check')

  held.release()
  await onCard(page, 1, 'the card he meant did not come back')
  await expect(page.locator(VIEW), 'the answers are still held').not.toContainText(UNDO_WAITS)
  await pressOn(page, 1)
  await expect.poll(() => store.wire, 'a press made while the Undo was out reached the store').toEqual([first, 'undo 1', first])
})

/* The second Undo tries the cards it can, so what the first said about the card it will not try has to outlive it. */
for (const final of [
  { what: 'a card that has left', reply: departedReply(1), said: departedSentence(1) },
  { what: 'an Undo that came too late', reply: refusedWith('undo_too_late', 'Box 2, Section 1, Card 1 is listed, and deleting the card does not undo that.'), said: 'Card 1 is listed, and deleting' },
]) {
  test(`a second group Undo after ${final.what} and a lost reply keeps the line about the card it will not try again`, async ({ page }) => {
    let lose = true
    const sent = await undoGroup(page, namedCards(), (index) => {
      if (index === 1) return final.reply
      if (index !== 2 || !lose) return undefined
      lose = false
      return 'lost'
    })
    await expect(notice(page)).toContainText(final.said)
    await expect(notice(page), 'the card with no reply is not named').toContainText(/Bravo|Card 2(?!\d)/)
    await expect(page.locator(VIEW)).not.toContainText(UNDO_WAITS)

    await page.keyboard.press('u')
    await expect.poll(() => reversals(sent), 'the second Undo did not reverse the cards it could').toEqual(['/review/2/2/answer', '/review/2/3/answer'])
    await expect(page.locator('.review-receipt', { hasText: 'Undo stopped' })).toHaveCount(0)
    await expect(notice(page), 'the second Undo took off the line about the card it did not try').toContainText(final.said)
    await expect(notice(page), 'a line about a card that was undone still stands').not.toContainText(/Bravo|Card 2(?!\d)/)
  })
}

/** A card with nine listings: its rows push the tray below the foot of an 820 wide window. */
const tall = (at: number): Entry => entry(at, 'set_ambiguous', '10.00', Array.from({ length: 9 }, (_, n) => candidate(at * 10 + n, '10.00')))

/* The last-card cases, `a refused answer is in view at 820 wide` above, are the control: there the refusal does scroll. */
test('a save refused while a later card is up does not scroll the page at 820 wide', async ({ page }) => {
  const slow = gate()
  await open(page, [tall(1), tall(2), tall(3)])
  await setViewport(page, { width: 820, height: DESK.height })
  await answerStore(page, (words) => (words.startsWith('answer 1 ') ? { hold: slow.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : undefined))
  await pressOn(page, 1)
  await settleMotion(page)
  const before = await page.evaluate(() => window.scrollY)

  slow.release()
  await expect(notice(page), 'the refusal is not said').toContainText('in no export')
  await afterPaint(page)
  await settleMotion(page)
  expect(await page.evaluate(() => window.scrollY), 'the page scrolled by itself under him').toBe(before)
  await expect(notice(page), 'the notice is on screen at rest, so this page had nothing to scroll').not.toBeInViewport()
})

/* Each place an Undo is pressed shows the wait, not only the tray. */
for (const place of [
  { where: 'in the Up Next drawer', done: false, key: false },
  { where: 'on the done screen', done: true, key: false },
  { where: 'by U on the done screen', done: true, key: true },
]) {
  test(`an Undo pressed ${place.where} while that save is out reads queued on its row`, async ({ page }) => {
    const slow = gate()
    await open(page, place.done ? [queued(1)] : TWELVE)
    const store = await answerStore(page, (words) => (words === answered(1) ? { hold: slow.promise } : undefined))
    await page.keyboard.press('1')
    await expect.poll(() => store.wire).toEqual([answered(1)])
    if (place.done) await expect(page.locator('.review-done')).toBeVisible()
    else await page.locator('.review-queue-toggle').click()
    const row = sessionRows(page).filter({ hasText: /Card 1(?!\d)/ })
    const undo = row.getByRole('button', { name: 'Undo' })
    await expect(undo).toBeVisible()

    if (place.key) await page.keyboard.press('u')
    else await undo.click()
    await expect(undo, 'the pressed row only turns gray').toHaveAttribute('data-busy', 'queued')
    await expect(row, 'the row does not say what it waits for').toContainText('Waits for the answer to save.')
    expect(store.wire, 'the reversal did not wait its turn').toEqual([answered(1)])

    slow.release()
    await expect.poll(() => store.wire, 'the queued Undo was not sent').toEqual([answered(1), 'undo 1'])
  })
}

/* A card the reason filter hides cannot show its own refusal. */
test('a save refused on a card the reason filter now hides is said over the screen, naming the card', async ({ page }) => {
  const slow = gate()
  await open(page)
  const store = await answerStore(page, (words) => (words.startsWith('answer 14 ') ? { hold: slow.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : undefined))
  const photo = page.locator('.review-photo')
  await page.keyboard.press('1')
  await expect.poll(() => store.wire.length).toBe(1)

  await page.locator('.review-filters .bn-filterbar-trigger').click()
  await page.locator('.bn-filterbar-popover .bn-fchip > .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'Low confidence read' }).click()
  await expect(photo, 'the filter did not take the screen to its reason').toHaveAttribute('alt', /Card [35]$/)

  slow.release()
  await expect(notice(page), 'the refusal of a hidden card is not said').toContainText('Box 2 · Section 1 · Card 14: That listing is in no export')
  await expect(photo, 'the refused card came up past the filter').toHaveAttribute('alt', /Card [35]$/)
})

/* One reason under two labels is two choices: a card of the same reason may be hidden, and a card of the chosen one is not. */
for (const [title, choice, hidden] of [
  ['a save refused on a card hidden under another label of the same reason is said over the screen', 'No listing on TCGplayer', true],
  ['a save refused on a card that its own reason filter choice holds comes back on the card', 'Listing not matched', false],
] as const) {
  test(title, async ({ page }) => {
    const slow = gate()
    await open(page, [entry(14, 'no_catalog_row', '8.75', [candidate(0, '8.75')]), entry(2, 'no_catalog_row', '8.75', [candidate(1, '8.75')]), entry(4, 'no_catalog_row', '8.75', []), entry(5, 'low_confidence', '1.10', [candidate(0, '1.10')])])
    const store = await answerStore(page, (words) => (words.startsWith('answer 14 ') ? { hold: slow.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : undefined))
    const photo = page.locator('.review-photo')
    await page.keyboard.press('1')
    await expect.poll(() => store.wire.length).toBe(1)

    await page.locator('.review-filters .bn-filterbar-trigger').click()
    await page.locator('.bn-filterbar-popover .bn-fchip > .bn-pick').click()
    const option = page.locator('.bn-pick-opt', { hasText: choice })
    await expect(option, 'one reason under two labels is not two choices').toHaveCount(1)
    await option.click()
    await expect(photo, 'the filter did not take the screen to its choice').toHaveAttribute('alt', hidden ? /Card 4$/ : /Card 2$/)

    slow.release()
    await expect(notice(page), 'the refusal is not said').toContainText('That listing is in no export')
    if (hidden) {
      await expect(notice(page), 'the notice does not name the hidden card').toContainText('Box 2 · Section 1 · Card 14: That listing is in no export')
      await expect(photo, 'the refused card came up past the filter').toHaveAttribute('alt', /Card 4$/)
    } else {
      await expect(photo, 'the refused card did not come back under its own choice').toHaveAttribute('alt', /Card 14$/)
      await expect(notice(page), 'the card was treated as hidden by the filter').not.toContainText('Card 14: That listing')
    }
  })
}

/** To Capture and back. Capture reads the boxes and the games as it opens. */
async function leaveReview(page: Page): Promise<void> {
  await page.route(/\/boxes$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [] }) }))
  await page.route(/\/games$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ games: [] }) }))
  await page.evaluate(() => (window.location.hash = '#/capture'))
  await expect(page.locator(VIEW)).toHaveCount(0)
}

const backToReview = (page: Page) => page.evaluate(() => (window.location.hash = '#/review'))

test('a save that fails while Review is closed is named in the toast and again on return', async ({ page }) => {
  const slow = gate()
  const reading = gate()
  let held = false
  await open(page, TWELVE)
  const store = await answerStore(page, (words, attempt) => (words !== answered(1) ? undefined : attempt === 1 ? { hold: slow.promise, lost: true } : { wrote: true }))
  /* The store did write, so its queue no longer lists the card. */
  await page.route(/\/queues$/, async (route) => {
    if (held) await reading.promise
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: store.held.has(1) ? TWELVE.slice(1) : TWELVE, parked: [] }) })
  })
  await pressOn(page, 1)
  await leaveReview(page)
  slow.release()

  const said = page.locator('.bn-toast').filter({ hasText: 'did not confirm the answer' })
  await expect(said, 'the toast names no card').toContainText('Box 2 · Section 1 · Card 1')
  await expect(said).toContainText('Open Review to see whether it saved.')
  await expect(said, 'the toast names a press that is not on this screen').not.toContainText('Reload the Queue')

  held = true
  await backToReview(page)
  await expect(page.locator('.review-card.is-loading'), 'the notice took the place of the loading card').toBeVisible()
  reading.release()
  await onCard(page, 2, 'the written card is listed again')
  await expect(notice(page), 'the return does not say the failed save').toContainText('did not confirm the answer')
  await expect(notice(page), 'the notice names no card').toContainText('Box 2 · Section 1 · Card 1')
})

test('a save refused after he left and came back is held over the screen, naming its card', async ({ page }) => {
  const slow = gate()
  await open(page, TWELVE)
  await answerStore(page, (words) => (words === answered(1) ? { hold: slow.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : undefined))
  await pressOn(page, 1)
  await leaveReview(page)
  await backToReview(page)
  await onCard(page, 2, 'a card whose answer is still saving is asked again')
  slow.release()

  await onCard(page, 1, 'the refused card did not come back')
  await expect(notice(page)).toContainText('Box 2 · Section 1 · Card 1: That listing is in no export')
  await page.keyboard.press('s')
  await onCard(page, 2, 'the returned card holds the queue')
  await expect(notice(page), 'the refusal from the earlier visit is only on its card').toContainText('Card 1: That listing is in no export')
})

test('U on an answer on its way says it was not sent when the save is not confirmed, and nothing when it is refused', async ({ page }) => {
  const first = gate()
  const second = gate()
  await open(page, TWELVE)
  const store = await answerStore(page, (words, attempt) =>
    words === answered(1)
      ? { hold: first.promise, reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') }
      : words === answered(2)
        ? { hold: attempt === 1 ? second.promise : undefined, lost: true }
        : undefined,
  )
  const unsent = page.locator('.bn-toast').filter({ hasText: 'The Undo was not sent' })

  await pressOn(page, 1)
  await page.keyboard.press('u')
  first.release()
  await expect(page.locator('.review-card'), 'the refusal is not said').toContainText('in no export')
  await page.keyboard.press('s')
  await pressOn(page, 2)
  await page.keyboard.press('u')
  second.release()

  await expect(unsent, 'the dropped Undo is not said, or a refused one is said too').toHaveCount(1)
  await expect(unsent).toContainText('If it saved, it still stands. Check Box 2 · Section 1 · Card 2 in Inventory.')
  expect(store.wire, 'an Undo was sent for an answer the store did not confirm').toEqual([answered(1), answered(2), answered(2)])
})

test('a double press on an answer row answers one card', async ({ page }) => {
  await open(page, TWELVE)
  const store = await answerStore(page)
  await page.locator('.review-candidate').first().dblclick()
  await onCard(page, 2, 'the second click of a double press answered the next card')
  await pressOn(page, 2, 2)
  await expect.poll(() => store.wire).toEqual([answered(1), answered(2, 2)])
})

test('a held digit answers one card, and closes none', async ({ page }) => {
  await open(page, TWELVE)
  const store = await answerStore(page)

  await page.keyboard.down('1')
  await onCard(page, 2, 'the digit did not answer')
  await page.keyboard.down('1')
  await onCard(page, 2, 'a held digit answered the next card')
  /* The close panel opens under the digit that is still down. */
  await page.keyboard.press('x')
  await page.keyboard.down('1')
  await onCard(page, 2, 'a held digit chose a close')
  await page.keyboard.up('1')
  await page.keyboard.press('2')
  await onCard(page, 3, 'a fresh digit does not choose a close')
  await expect.poll(() => store.wire).toEqual([answered(1), 'stand_down 2'])
})

test('a close or a retirement that is refused or not confirmed brings its card back and says which', async ({ page }) => {
  await open(page, TWELVE)
  const refused = refusedWith('sku_unknown', 'That card cannot be closed now. Nothing was written.')
  const store = await answerStore(page, (words) =>
    words === 'stand_down 1' || words === 'retire 2' ? { reply: refused } : words === 'stand_down 3' || words === 'retire 4' ? { lost: true } : undefined,
  )
  const card = page.locator('.review-card')
  const cases = [
    { at: 1, choice: '1', said: 'That card cannot be closed now' },
    { at: 2, choice: '4', said: 'That card cannot be closed now' },
    { at: 3, choice: '1', said: 'The store did not confirm the close. Press Reload the Queue to see whether it saved, or close the card again.' },
    { at: 4, choice: '4', said: 'The store did not confirm the retirement.' },
  ]

  for (const one of cases) {
    await onCard(page, one.at, `card ${one.at} is not up`)
    await page.keyboard.press('x')
    await page.keyboard.press(one.choice)
    await expect(card, `card ${one.at} did not come back with what happened`).toContainText(one.said)
    await onCard(page, one.at, `card ${one.at} did not come back to the front`)
    await expect(progress(page), 'the count did not go back').toContainText('Progress 0 of 12')
    await expect(page.locator('.review-receipt'), 'a close that did not save stands as a recent answer').toHaveCount(0)
    await page.keyboard.press('s')
  }
  expect(store.wire).toEqual(['stand_down 1', 'retire 2', 'stand_down 3', 'stand_down 3', 'retire 4', 'retire 4'])
})

test('a group answer that is refused or not confirmed keeps every card and says which', async ({ page }) => {
  await open(page, [uniform(1), uniform(2), uniform(3)])
  const store = await answerStore(page, (words, attempt) =>
    words !== 'group 1,2,3' ? undefined : attempt === 1 ? { reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') } : { lost: true },
  )
  await page.keyboard.press('g')
  await page.keyboard.press('Enter')
  await expect(notice(page), 'a refused group is not said').toContainText('in no export')
  await expect(page.locator('.review-group'), 'a refused group lost its cards').toContainText('Answer all 3 together')
  await expect(progress(page), 'the count did not go back').toContainText('Progress 0 of 3')

  await page.keyboard.press('Enter')
  await expect(notice(page), 'a group with no answer is not said').toContainText('The store did not confirm the group answer.')
  await expect(page.locator('.review-group'), 'a group with no answer lost its cards').toContainText('Answer all 3 together')
  await expect(progress(page)).toContainText('Progress 0 of 3')
  expect(store.wire).toEqual(['group 1,2,3', 'group 1,2,3', 'group 1,2,3'])
})

test('the Re-Check sheet waits for the saves before it, and says so', async ({ page }) => {
  const slow = gate()
  let checks = 0
  await page.route(/\/queues\/refresh$/, (route) => {
    checks += 1
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, exit_code: 0, wrote: false, console: 'nothing to write' }) })
  })
  await open(page, TWELVE)
  await answerStore(page, () => ({ hold: slow.promise }))
  await pressOn(page, 1)

  await page.locator('.review-recheck-open').click()
  const sheet = page.getByRole('dialog', { name: 'Re-Check Every Waiting Card' })
  await expect(sheet, 'the sheet does not say that it waits').toContainText(/Waits for .* to save/)
  expect(checks, 'the re-check went out while an answer was still out').toBe(0)

  slow.release()
  await expect.poll(() => checks, 'the waiting re-check was dropped').toBeGreaterThan(0)
})

test('finding #10 (the Opus review round) — the receipt reserves its own row, and nothing else moves (D313)', async ({
  page,
}) => {
  /* Review used to draw the same receipt twice: `.review-tray`'s own reserved row in the
   * body, and a second, UNRESERVED `PageUndo` in the page header (`docs/specs/undo.md`
   * §11.10's own UN-9/UN-10 entry). The header copy's mount is what pushed everything below
   * it down 56px on the first answer of a session — orchestrator's call (§11.12): drop the
   * header copy, keep only the reserved one. */
  await open(page)
  await expect(page.locator('.review-receipt')).toHaveCount(0)

  const before = await settled(page)
  await page.locator('.review-candidate').first().click()
  await expect(page.locator('.review-receipt')).toHaveCount(1)
  await expect(page.locator('.review-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()
  const after = await settled(page)

  const moved = whatMoved(before, after)
  expect(
    moved,
    `${moved.length} element(s) outside the card panel moved when the receipt arrived:\n${moved.slice(0, 12).join('\n')}`,
  ).toHaveLength(0)
})

/* ------------------------------------------------------------------------- the phone */

test('below 900px the screen is the single column it shipped with', async ({ page }) => {
  await open(page)
  await setViewport(page, PHONE)
  await expect(page.locator(VIEW)).toBeVisible()

  /* The split is a desktop layout, and below 900px the card is one column with the
     photograph first — which is the half of the reversed rule that was ever about the phone.

     THE TWO PINS THAT WENT ARE PINS ON A STYLESHEET, NOT ON BEHAVIOUR. `main.review` no longer
     sets its own `max-width: 688px` or a `--photo-cap`; the page frame carries the width and
     the photo well sizes itself from `--rv-photo-h`. Neither number is reachable from a phone
     viewport anyway — at 375px the cap that decides the layout is the viewport. What the case
     is about is the shape the operator gets, so that is what is left: one column, the
     photograph above the rows, and nothing off the side. */
  const columns = await page
    .locator('.review-card')
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  expect(columns).toBe(1)

  const stage = await page.locator('.review-stage').boundingBox()
  const verdict = await page.locator('.review-verdict').boundingBox()
  expect(stage!.y).toBeLessThan(verdict!.y)

  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(sideways).toBeLessThanOrEqual(0)
})

/* --------------------------------------------------------------------- D24's opsec row */

test('a pooled card never draws a photograph here', async ({ page }) => {
  /* `scripts/docs-audit.py`'s `views exposure` row asks this of every screen that renders a
     stored capture photo, because a pooled `pokemon_code` card's photograph IS a live code
     (D24) and `scripts/views.txt` renders `#/review` to disk. The Fulfilment spec answers the
     same question for his view; this answers it for this one.
     A pooled entry has no position — box 0 — and `PhotoContent` returns the absent panel for
     it before any <img> or loupe exists. */
  await open(page, [
    {
      ...entry(0, 'no_catalog_row', null, []),
      position: '0/1',
      box: 0,
      index: 1,
      label: 'Pokémon code cards · pooled',
      photo: '/tmp/pooled/1.jpg',
    },
  ])

  await expect(page.locator('.review-absent')).toBeVisible()
  await expect(page.locator('.review-photo')).toHaveCount(0)
  await expect(page.locator('.review-inset')).toHaveCount(0)
})

/* ---------------------------------------------------------- D77: the card with no rows */

/* Before this, the zero-candidate arm drew one paragraph of prose saying the only move was
   to skip and pointing at a command in a terminal. Both halves were stale: D37 had put a
   stand-down on this very screen, and the row the pipeline missed was usually sitting in the
   export the whole time. These four cases are the properties that repair depends on. */

test('a card the pipeline found nothing for is offered rows out of the export', async ({
  page,
}) => {
  const sent = await open(page, NO_ROWS)

  // Asked on ARRIVAL, with no query — the owner's ask was that the screen suggest rather
  // than wait to be asked. This is the only assertion that can see that it was asked at all.
  await expect.poll(() => sent.filter((s) => s.url.includes('/catalog?')).length).toBe(1)
  expect(sent[0]!.url).toContain('q=')
  expect(sent[0]!.method).toBe('GET')

  const rows = page.locator('.review-catalog .review-candidate')
  await expect(rows).toHaveCount(CATALOG_ROWS.length)
  await expect(rows.first()).toContainText('Master Yi, Wuju Master')
  // The digits mean these rows, exactly as they mean the pipeline's own.
  await expect(rows.first().locator('.review-key')).toHaveText('1')
})

test('choosing a suggested row answers the card and says the row came from the catalog', async ({
  page,
}) => {
  const sent = await open(page, NO_ROWS)
  await page.locator('.review-catalog .review-candidate').first().click()

  await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBeGreaterThan(0)
  const write = sent.find((s) => s.method === 'POST')!
  const body = write.body as { sku: string; condition: string; from_catalog?: boolean }
  expect(body.sku).toBe(CATALOG_ROWS[0]!.sku)
  expect(body.condition).toBe(CATALOG_ROWS[0]!.condition)
  /* THE FLAG IS THE WHOLE POINT OF THE ROUTE CHANGE. Without it the server refuses this
     write as `no_candidates`, which is the guard D77 deliberately left standing for every
     answer that does not come from the catalog. */
  expect(body.from_catalog).toBe(true)
})

test('an ordinary answer carries no catalog flag at all', async ({ page }) => {
  const sent = await open(page)
  await page.locator('.review-candidate').first().click()

  await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBeGreaterThan(0)
  const body = sent.find((s) => s.method === 'POST')!.body as { from_catalog?: boolean }
  /* Absent, not false. Every answer this screen has ever written goes through one call, and
     a flag about D77 riding on all of them would put a claim about how the row was found
     onto thousands of answers that have nothing to do with it. */
  expect(body.from_catalog).toBeUndefined()
})

test('the search box does not answer the card when a digit is typed into it', async ({
  page,
}) => {
  const sent = await open(page, NO_ROWS)
  /* `.search-field-input`, not `.review-catalog-input`: the catalog's own search box moved
     onto the kit's `SearchField` (R2-search, 2026-09-27), which owns its own input class. */
  const box = page.locator('.review-catalog .search-field-input')
  await box.click()
  await box.fill('1')

  /* THE NEGATIVE CASE, and it is the one that matters. The digits on this screen answer the
     card; an input that swallowed one would be fine, but an input that did NOT would write a
     SKU onto a real card while the operator was typing a collector number. `isEditableTarget`
     is what stops it, and nothing in the type system says so. */
  await page.waitForTimeout(150) // keep: asserts the digit typed into the box sends nothing
  expect(sent.filter((s) => s.method === 'POST')).toHaveLength(0)
  await expect(box).toHaveValue('1')
})

/* ---------------------------------- D23 amendment: no cutoff, and "Show N more" */

/* `4/383` on the owner's real store: `GET /review/4/383/catalog?q=Calm%20Rune` found 16
   rows and the server used to send 9. This fixture is that shape — sixteen rows, one
   query — over `pipeline/join.py:rank_by_claims`'s own real Riftbound fixture data
   (`fixtures/riftbound_export_untouched.csv`), so the SKUs and names here are the real
   ones T3's and T7's own harness tests assert against, not invented. */
const WIDE_CATALOG_ROWS: Candidate[] = [
  { sku: '8925762', name: 'Calm Rune (R02a)', set: 'Origins', number: '042a/298', condition: 'Near Mint Foil', market: '3.10', rarity: 'Showcase' },
  { sku: '9139842', name: 'Calm Rune (R02a)', set: 'Spiritforged', number: 'R02a', condition: 'Near Mint Foil', market: '2.85', rarity: 'Showcase' },
  { sku: '9277737', name: 'Calm Rune (R02a)', set: 'Unleashed', number: 'R02a', condition: 'Near Mint Foil', market: '2.40', rarity: 'Showcase' },
  { sku: '9436656', name: 'Calm Rune (R02a)', set: 'Vendetta', number: 'R02a', condition: 'Near Mint Foil', market: '2.55', rarity: 'Showcase' },
  { sku: '8925752', name: 'Calm Rune', set: 'Origins', number: '042/298', condition: 'Near Mint', market: '0.12', rarity: 'Common' },
  { sku: '8925757', name: 'Calm Rune', set: 'Origins', number: '042/298', condition: 'Near Mint Foil', market: '0.20', rarity: 'Common' },
  { sku: '9011917', name: 'Calm Rune (R02b)', set: 'Riftbound Organized Play Promotional Cards', number: '042b/298', condition: 'Near Mint Foil', market: '0.30', rarity: 'Promo' },
  { sku: '9139616', name: 'Calm Rune', set: 'Spiritforged', number: 'R02', condition: 'Near Mint', market: '0.10', rarity: 'Common' },
  { sku: '9314061', name: 'Calm Rune', set: 'Unleashed', number: 'R02', condition: 'Near Mint', market: '0.10', rarity: 'Common' },
  { sku: '9314066', name: 'Calm Rune', set: 'Unleashed', number: 'R02', condition: 'Near Mint Foil', market: '0.18', rarity: 'Common' },
  { sku: '9405193', name: 'Calm Rune', set: 'Vendetta', number: 'R02', condition: 'Near Mint', market: '0.10', rarity: 'Common' },
  { sku: '9445915', name: 'Calm Rune', set: 'Vendetta', number: 'R02', condition: 'Near Mint Foil', market: '0.18', rarity: 'Common' },
  { sku: '9012001', name: 'Calm Rune (R02c)', set: 'Riftbound Organized Play Promotional Cards', number: 'R02c', condition: 'Near Mint', market: '0.25', rarity: 'Promo' },
  { sku: '9012002', name: 'Calm Rune (R02b)', set: 'Riftbound Organized Play Promotional Cards', number: 'R02b', condition: 'Near Mint Foil', market: '0.30', rarity: 'Promo' },
  { sku: '9012003', name: 'Calm Rune', set: 'Origins', number: '042/298', condition: 'Near Mint', market: '0.12', rarity: 'Common' },
  { sku: '9012004', name: 'Calm Rune', set: 'Origins', number: '042/298', condition: 'Near Mint Foil', market: '0.20', rarity: 'Common' },
]

const WIDE_ROWS: Entry[] = [
  { ...entry(383, 'set_ambiguous', null, []), read: { name: 'Calm Rune', number: 'R02', set: '', rarity_claim: ['Showcase'] } },
]

async function openWide(page: Page): Promise<Sent[]> {
  return open(page, WIDE_ROWS, [], WIDE_CATALOG_ROWS)
}

test('nine rows are keyed, and the rest wait behind "Show N More"', async ({ page }) => {
  await openWide(page)

  const rows = page.locator('.review-catalog .review-candidate')
  await expect(rows).toHaveCount(9)
  await expect(rows.nth(3).locator('.review-key')).toHaveText('4')
  // The claim-agreeing rows lead, so the ninth key still belongs to a row the number's own
  // five Commons never offered — the whole point of the widen this amendment builds.
  await expect(rows.first()).toContainText('Calm Rune')

  const more = page.getByRole('button', { name: /Show \d+ More/ })
  await expect(more).toBeVisible()
  await expect(more).toHaveText('Show 7 More')

  await more.click()
  await expect(rows).toHaveCount(16)
  await expect(more).toHaveCount(0)
  // Past the ninth, a row is mouse-only — the same floor `CandidateButton` has always held
  // for a row past `MAX_KEYED_CANDIDATES`, unchanged by where the cutoff used to sit.
  await expect(rows.nth(9).locator('.review-key-blank')).toBeVisible()
})

test('"Show N More" reveals rows already on the wire, never a second fetch', async ({ page }) => {
  const sent = await openWide(page)
  await page.getByRole('button', { name: /Show \d+ More/ }).click()
  await expect(page.locator('.review-catalog .review-candidate')).toHaveCount(16)

  // One GET on arrival, none from the press — the wire already carried all 16.
  await expect
    .poll(() => sent.filter((s) => s.url.includes('/catalog?')).length)
    .toBe(1)
})

/** `.review-card`'s own bounding shape, sampled the way `confirm-identity.spec.ts`'s own
 *  `outsideThePanel` samples `.browse-card`'s: everything on the page OUTSIDE the panel a
 *  press lands in, keyed by a stamped id so a re-render of the SAME element is still the
 *  same row here. NOT AN IMPORT of that file's own helper — importing a spec file re-runs
 *  every `test()` it registers as a module side effect, so each file keeps its own copy. */
type Placed = { label: string; x: number; y: number }

/** POSITION ONLY, NOT HEIGHT — the one deliberate difference from
 *  `confirm-identity.spec.ts`'s own `outsideThePanel`. That press never changes the
 *  page's height at all, so comparing height caught a real move there. This press adds
 *  rows BELOW the panel BY DESIGN, so every block ancestor of `.review-card` legitimately
 *  grows taller (`div.review-body`, `main.review`, `.bn-shell`, …) without their own
 *  top-left corner ever moving — measured: every ancestor's `x,y` held exactly still
 *  while its height grew from 1,177px to 1,621px. Comparing height here would fail on the
 *  feature working as designed, not on a defect. */
async function outsideThePanel(page: Page): Promise<Record<string, Placed>> {
  return await page.evaluate(() => {
    const out: Record<string, Placed> = {}
    const stamp = () => `n${Math.random().toString(36).slice(2)}`
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      if (el.closest('.review-card') !== null) continue
      let fixed = false
      for (let a: HTMLElement | null = el; a !== null && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).position === 'fixed') {
          fixed = true
          break
        }
      }
      if (fixed) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      if (el.dataset.stableId === undefined) el.dataset.stableId = stamp()
      const cls =
        typeof el.className === 'string' && el.className !== '' ? `.${el.className.trim().split(/\s+/)[0]}` : ''
      out[el.dataset.stableId] = { label: `${el.tagName.toLowerCase()}${cls}`, x: r.x, y: r.y }
    }
    return out
  })
}

// A ONE-PIXEL ROUNDING FLOOR, MEASURED RATHER THAN GUESSED AT. Over the same page growth
// (1,177px to 1,621px) three sidebar/header icons — nowhere near `.review-catalog` — read
// one device pixel off between two independently `settled()` samples, both stable across
// 40 re-reads each. That is sub-pixel layout rounding from the taller document, not a
// human-visible shift; a threshold above 1px would start hiding the moves this sweep
// exists to catch.
const ROUNDING_FLOOR_PX = 1

function whatMoved(before: Record<string, Placed>, after: Record<string, Placed>): string[] {
  const moved: string[] = []
  for (const [id, was] of Object.entries(before)) {
    const now = after[id]
    if (now === undefined) continue
    if (Math.abs(now.x - was.x) <= ROUNDING_FLOOR_PX && Math.abs(now.y - was.y) <= ROUNDING_FLOOR_PX) continue
    moved.push(
      `${was.label} @ ${Math.round(was.x)},${Math.round(was.y)}   ->   ${now.label} @ ${Math.round(now.x)},${Math.round(now.y)}`,
    )
  }
  return moved
}

/** Sampled twice, 75ms apart, until two reads agree — `confirm-identity.spec.ts`'s own
 *  `settled()`, read for the before and after samples the D313 sweep below takes. */
async function settled(page: Page, tries = 40): Promise<Record<string, Placed>> {
  let last = await outsideThePanel(page)
  for (let i = 0; i < tries; i += 1) {
    await page.waitForTimeout(75) // keep: the poll interval of a loop that compares two reads apart in time
    const next = await outsideThePanel(page)
    if (JSON.stringify(next) === JSON.stringify(last)) return next
    last = next
  }
  return last
}

test('"Show N More" adds rows below and moves nothing outside the card panel (D313)', async ({
  page,
}) => {
  await openWide(page)
  const more = page.getByRole('button', { name: /Show \d+ More/ })
  await expect(more).toBeVisible()
  // `confirm-identity.spec.ts`'s own precedent: scrolled into view BEFORE the "before"
  // sample, so the click's own actionability scroll is not read as something the PRESS
  // moved — the sweep is about what the press's EFFECT moves, not what reaching the
  // button on a tall panel costs.
  await more.scrollIntoViewIfNeeded()

  const before = await settled(page)
  await more.click()
  await expect(page.locator('.review-catalog .review-candidate')).toHaveCount(16)
  const after = await settled(page)

  const moved = whatMoved(before, after)
  expect(
    moved,
    `${moved.length} element(s) outside the card panel moved on the press:\n${moved.slice(0, 12).join('\n')}`,
  ).toHaveLength(0)
})

/* ------------------------------------- D77: the rows are there and they are the wrong card */

/* THE CASE D77 COULD NOT REACH, and it is not hypothetical: box 3 card 66 in the owner's own
   store, and the only open entry in it. `Nasus, Ascended` was read with its number misread as
   `8/298` — a REAL key in that export, belonging to `Get Excited!` — so the entry carries two
   confident candidate rows for a different card at $0.07 and $0.29, while the card's own row
   (`046/166`, Near Mint Foil, $0.74) sits in the same file. D77 offered the export only where
   the pipeline offered nothing, so the only moves here were to answer with a wrong row, skip
   forever, or close the card.

   The fixture keeps the real shape rather than the real strings' spirit only: the candidates
   are a DIFFERENT NAME from the read, which is the whole diagnostic. */
const WRONG_ROWS: Entry[] = [
  {
    ...entry(66, 'rarity_claim_mismatch', '0.07', [
      {
        sku: '8925477',
        name: 'Get Excited!',
        set: 'Origins',
        number: '008/298',
        condition: 'Near Mint',
        market: '0.07',
      },
      {
        sku: '8925482',
        name: 'Get Excited!',
        set: 'Origins',
        number: '008/298',
        condition: 'Near Mint Foil',
        market: '0.29',
      },
    ]),
    read: { name: 'Nasus, Ascended', number: '8/298', set: '' },
  },
]

test('an entry with rows is not offered the export unasked', async ({ page }) => {
  const sent = await open(page, WRONG_ROWS)
  await expect(page.locator('.review-candidate').first()).toContainText('Get Excited!')

  /* D77'S SECOND ARGUMENT, KEPT. It refused to fetch a catalog beside a good list of rows —
     "a second, looser list beside a good one is how a screen teaches you to stop reading the
     first" — and that is an argument about what appears UNASKED, which D77 does not touch.
     The timeout is the assertion: an arrival fetch would already have been sent. */
  await page.waitForTimeout(200) // keep: asserts no catalog fetch is sent unasked
  expect(sent.filter((s) => s.url.includes('/catalog?'))).toHaveLength(0)
  await expect(page.locator('.review-catalog')).toHaveCount(0)
})

test('the operator can overrule the pipeline rows and search the export instead', async ({
  page,
}) => {
  const sent = await open(page, WRONG_ROWS)
  await page.locator('.review-actions').getByRole('button', { name: 'Search' }).click()

  await expect.poll(() => sent.filter((s) => s.url.includes('/catalog?')).length).toBe(1)

  /* ONE LIST, NOT TWO. Both are answered on digits, so a screen showing both would make `1`
     mean two different rows — which is the mis-write this swap exists to make impossible
     rather than merely unlikely. */
  const rows = page.locator('.review-candidate')
  await expect(rows).toHaveCount(CATALOG_ROWS.length)
  await expect(rows.first()).toContainText('Master Yi, Wuju Master')
  await expect(page.locator('.review-choice')).not.toContainText('Get Excited!')
})

test('a digit answers the row that is on screen, not the row the entry holds', async ({
  page,
}) => {
  const sent = await open(page, WRONG_ROWS)
  await page.locator('.review-actions').getByRole('button', { name: 'Search' }).click()
  await expect(page.locator('.review-candidate').first()).toContainText('Master Yi')

  /* ONE FRAME AFTER THE ROWS PAINT, and it is a synchronisation rather than a sleep. The digit
     handler is a window listener re-registered by an effect keyed on `lookup`/`showCatalog`,
     so it is the PREVIOUS closure — the one that still reads the pipeline's rows — until the
     effect has run. A key pressed inside that window is dropped, which is a real race and is
     reported as one; what this wait removes is the test asking a question of a screen that has
     painted an answer it cannot yet act on. */
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))))
  await page.keyboard.press('1')

  await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBeGreaterThan(0)
  const body = sent.find((s) => s.method === 'POST')!.body as {
    sku: string
    from_catalog?: boolean
  }
  /* THE SILENT MIS-WRITE THIS FILE EXISTS TO CATCH. The keyboard handler picked its list by
     `candidates.length > 0` for as long as the two lists could not both exist — so the first
     build of D77 would have seen the export's first row, been pressed `1`, and written the
     ENTRY's first row: `Get Excited!`, a different card, onto a real position, with no
     refusal because that SKU is a perfectly good candidate. */
  expect(body.sku).toBe(CATALOG_ROWS[0]!.sku)
  expect(body.sku).not.toBe(WRONG_ROWS[0]!.candidates[0]!.sku)
  expect(body.from_catalog).toBe(true)
})

test('escape comes back to the pipeline rows and writes nothing', async ({ page }) => {
  const sent = await open(page, WRONG_ROWS)
  await page.locator('.review-actions').getByRole('button', { name: 'Search' }).click()
  await expect(page.locator('.review-candidate').first()).toContainText('Master Yi')

  await page.keyboard.press('Escape')

  await expect(page.locator('.review-candidate').first()).toContainText('Get Excited!')
  await expect(page.locator('.review-catalog')).toHaveCount(0)
  /* Leaving a list is not an answer. The card is still queued and still unanswered — which is
     what makes this a way back rather than a third way past a card. */
  expect(sent.filter((s) => s.method === 'POST')).toHaveLength(0)
})

test('a zero-candidate card is not offered a control that would toggle one list for itself', async ({
  page,
}) => {
  await open(page, NO_ROWS)
  await expect(page.locator('.review-catalog')).toBeVisible()

  /* It is already showing the export, so the control has nothing to swap to. Drawing it
     would be a button whose two states are identical — the shape `CLEAR_KEY` states the rule
     for: a control that is drawn while it does nothing is the opposite of what showing it is
     for. */
  await expect(page.locator('.review-actions').getByRole('button', { name: 'Search' })).toHaveCount(0)
})

test('the reason the pipeline gave has a sentence, and it says the rows may be another card', async ({
  page,
}) => {
  await open(page, WRONG_ROWS)

  /* `rarity_claim_mismatch` had a chip label and no sentence from the day the reason shipped,
     so this screen drew "a reason this screen has no sentence for" over the one open entry in
     the owner's store. It is the ONLY reason the pipeline emits that can mean the candidate
     rows themselves are the wrong card, and nothing else on screen says so. */
  const sentence = page.locator('.review-sentence')
  await expect(sentence).not.toContainText('no sentence for')
  await expect(sentence).toContainText('rarities claimed at capture')
  await expect(sentence).toContainText('different card')
})

/* The set hint names one of the sets on offer: the card asks because the hint did not settle it, not because it names none. */
const HINT_NAMES_AN_OFFERED_SET: Entry[] = [
  {
    ...entry(52, 'set_ambiguous', null, ['Spiritforged', 'Unleashed', 'Vendetta'].map((set, at) => ({
      sku: `910001${at}`,
      name: 'Calm Rune',
      set,
      number: 'R02a',
      condition: 'Near Mint Foil',
      market: '0.18',
    }))),
    read: { name: 'Calm Rune', number: 'R02a', set: '', set_hint: 'Unleashed' },
  },
]

test('the set question does not deny a set hint that names one of the offered sets', async ({ page }) => {
  await open(page, HINT_NAMES_AN_OFFERED_SET)

  const sentence = page.locator('.review-sentence')
  await expect(sentence).toContainText('matches listings in more than one set')
  await expect(sentence).toContainText('the set hint Unleashed does not settle which one.')
  await expect(sentence).not.toContainText('names none of them')
})

/* ---------------------- the two words on screen, and the cross-check run backwards */

/* THE CONTRADICTION, WITH BOTH HALVES ON THE WIRE. `rarity_claim_mismatch` is the one reason
   whose meaning is "A contradicts B" and it could name neither A nor B until 2026-09-11: the
   owner read 141 of these and had to work out for themselves which word disagreed with which.
   The fixture is box 1's real shape that day — a stack claimed `Epic`, rows the catalogue
   calls `Rare`. */
const NAMED_CONTRADICTION: Entry[] = [
  {
    ...entry(51, 'rarity_claim_mismatch', '3.00', [
      {
        sku: '9100001',
        name: 'Ezreal, Dashing',
        set: 'Origins',
        number: '082/221',
        condition: 'Near Mint Foil',
        market: '3.00',
        rarity: 'Rare',
      },
    ]),
    read: {
      name: 'Ezreal, Dashing',
      number: '082/221',
      set: '',
      rarity_claim: ['Epic'],
    },
  },
]

test('the contradiction names both words, not just that there was one', async ({ page }) => {
  await open(page, NAMED_CONTRADICTION)

  const sentence = page.locator('.review-sentence')
  await expect(sentence).toContainText('You claimed this stack holds')
  await expect(sentence).toContainText('Epic')
  await expect(sentence).toContainText('Rare')
  /* The old wording is GONE for an entry that carries both, rather than sitting beside the
     new one — two sentences saying the same thing differently is how a screen stops being
     read. */
  await expect(sentence).not.toContainText('rarities claimed at capture')
  await expect(sentence).toContainText('A confident misread number')

  /* A row that the name added is not one that the number found: its rarity is not said of the number. */
  const added = NAMED_CONTRADICTION.map((one) => ({
    ...one,
    candidates: [
      { ...one.candidates[0]!, found_by: 'number' as const },
      { ...one.candidates[0]!, sku: '9100003', number: '083/221', rarity: 'Uncommon', found_by: 'name' as const },
    ],
  }))
  await open(page, added) // a later route for /queues wins over the earlier one
  await page.reload()
  await expect(page.locator('.review-candidate')).toHaveCount(2)
  await expect.soft(sentence, "the number's own rarity is not said").toContainText('082/221 found is Rare.')
  await expect.soft(sentence, "a name row's rarity is said of the number").not.toContainText('Uncommon')
  const label = page.locator('.review-question-sub')
  await expect.soft(label, 'no offered row is of the claimed rarity, so the label stands').toHaveText('Claimed rarities match no listing')

  /* A row of the claimed rarity is offered, so the label may not say that no listing matches. */
  const claimedRow = added.map((one) => ({ ...one, candidates: [one.candidates[0]!, { ...one.candidates[1]!, rarity: 'Epic' }] }))
  await open(page, claimedRow)
  await page.reload()
  await expect(page.locator('.review-candidate')).toHaveCount(2)
  await expect.soft(label, 'the card says no listing matches above one that does').toHaveText('Claimed rarities not matched')
  await page.getByRole('button', { name: /Queue, 1/i }).click()
  await expect.soft(page.locator('.review-row-reason[title="rarity_claim_mismatch"]'), 'the Queue row says no listing matches').toHaveText('Claimed rarities not matched')
  await page.keyboard.press('Escape')

  /* The free reader matched a picture and read no number, so nothing was misread. */
  const free = NAMED_CONTRADICTION.map((one) => ({ ...one, read: { ...one.read, free_reader: true } }))
  await open(page, free) // a later route for /queues wins over the earlier one
  await page.reload()
  await expect(sentence).toContainText('The free reader matched the picture to this listing.')
  await expect(sentence).not.toContainText('misread')
})

test('the claim is a chip, so it is on screen before the sentence is read', async ({ page }) => {
  await open(page, NAMED_CONTRADICTION)
  /* "Claimed" alone did not say claimed WHAT — renamed to "Rarity" to match "Sorted as" and
     "Photo" beside it, at the same word count (D284's ratchet). */
  const chip = page.locator('.review-chip', { hasText: 'Rarity' })
  await expect(chip).toContainText('Epic')
})

/* THE FREE READER'S TOP PICK, on a card it did not accept and whose paid answer is held here
   (`docs/specs/identify-engine-pick.md` section 2). The fact is the pick beside the paid answer, so
   the person sees both readings of one photograph. An entry the free reader never saw carries no
   `matcher_pick` at all, and draws no fact. */
const SECOND_LOOK_ENTRY: Entry = {
    ...entry(61, 'low_confidence', '1.20', [
      {
        sku: '9100002',
        name: 'Raichu',
        set: 'Base Set',
        number: '014/102',
        condition: 'Near Mint',
        market: '1.20',
        rarity: 'Rare',
      },
    ]),
    read: {
      name: 'Raichu',
      number: '014/102',
      set: 'Base Set',
      matcher_pick: { name: 'Pikachu', number: '058', set: 'Base Set', reason: 'margin_too_small' },
    },
}
const SECOND_LOOK: Entry[] = [SECOND_LOOK_ENTRY]

test('a second-look card shows the free reader pick in its details, and not its reason code', async ({ page }) => {
  await open(page, SECOND_LOOK)
  await page.locator('.review-details-summary').click()
  const fact = page.locator('.review-fact', { hasText: 'Free reader' })
  await expect(fact).toHaveCount(1)
  await expect(fact.locator('dt')).toHaveText('Free reader')
  await expect(fact.locator('dd')).toHaveText('Pikachu 058')
  await expect(page.locator('.review-card')).not.toContainText('margin_too_small')
})

test('the queue never says "Low confidence read" over a High confidence read', async ({ page }) => {
  await open(page, SECOND_LOOK)
  const card = page.locator('.review-card')
  await expect(card.locator('.review-chip', { hasText: 'Confidence' })).toContainText('High')
  await expect(card).not.toContainText('Low confidence read')
  await expect(page.locator('.review-sentence')).not.toContainText('with high confidence, which is not enough')
  await expect(page.locator('body')).not.toContainText('Low confidence read')
})

/* WHEN THE READERS DISAGREE the entry's candidates hold BOTH printings, so one numbered press
   answers "which reader is right". The free pick's row is the second choice here. */
const DISAGREE_ENTRY: Entry = {
  ...entry(62, 'readers_disagree', '1.20', [
    { ...candidate(0, '1.20'), name: 'Dunsparce', set: 'SV09', number: '120/159', sku: '8608459' },
    { ...candidate(1, '0.65'), name: 'Dudunsparce ex', set: 'SV09', number: '121/159', sku: '8608469' },
  ]),
  read: {
    name: 'Dunsparce', number: '120/159', set: 'SV09',
    matcher_pick: { name: 'Dudunsparce ex', number: '121', set: 'SV09: Journey Together', reason: 'margin_too_small' },
  },
}

test('a disagree card shows both readers as numbered choices, and 2 answers with the free pick', async ({ page }) => {
  const sent = await open(page, [DISAGREE_ENTRY])
  const rows = page.locator('.review-candidates .review-candidate')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).locator('.review-key')).toHaveText('1')
  await expect(rows.nth(1).locator('.review-key')).toHaveText('2')
  await expect(rows.nth(1)).toContainText('Dudunsparce ex')
  const family = (selector: string) => rows.nth(1).locator(selector).first().evaluate((el) => getComputedStyle(el).fontFamily)
  expect(await family('.review-candidate-name')).not.toContain('JetBrains')
  expect(await family('.review-candidate-meta span:last-child')).toContain('JetBrains')

  await page.keyboard.press('2')
  await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBe(1)
  expect((sent.find((s) => s.method === 'POST')!.body as { sku: string }).sku).toBe('8608469')
})

test('a print disagreement asks which card it is, naming the printed card first and then the read one', async ({ page }) => {
  const printed: Entry = {
    ...entry(64, 'print_disagrees', '1.20', [
      { ...candidate(0, '1.20'), name: 'Moonfall', set: 'Unleashed', number: '198/219', sku: '9191486' },
      { ...candidate(1, '0.65'), name: 'Mirror Image', set: 'Unleashed', number: '200/219', sku: '9189757' },
    ]),
    read: { name: 'Mirror Image', number: '200/219', set: '' },
  }
  await open(page, [printed])
  await expect(page.locator('.review-question-title')).toHaveText('Which card is this?')
  await expect(page.locator('.review-question-sub')).toContainText('The card prints another card')
  await expect(page.locator('.review-sentence')).toContainText(
    'The card is printed as Moonfall 198/219, Unleashed. It was read as Mirror Image 200/219. Pick the card that is right.',
  )

  /* A reprint differs from the stored card by its set alone, so both sets are said. The stored row is the first one
     offered of another set, past a second condition of the printed one. A rune's catalog name ends in its own number,
     which each half says once. */
  const rune = { name: 'Body Rune (R04a)', number: 'R04a' }
  const reprint: Entry = {
    ...entry(65, 'print_disagrees', '1.20', [
      { ...candidate(0, '1.20'), ...rune, set: 'Spiritforged', sku: '9139850' },
      { ...candidate(1, '1.10'), ...rune, set: 'Spiritforged', sku: '9139851' },
      { ...candidate(0, '0.65'), ...rune, set: 'Unleashed', sku: '9277750' },
    ]),
    read: { ...rune, set: '' },
  }
  await open(page, [reprint])
  await page.reload()
  await expect(page.locator('.review-sentence')).toContainText(
    'The card is printed as Body Rune R04a, Spiritforged. It was read as Body Rune R04a, Unleashed. Pick the card that is right.',
  )
})

test('an old low_confidence entry whose pick AGREES is never shown as the readers disagreeing', async ({ page }) => {
  const agreeing: Entry = {
    ...entry(63, 'low_confidence', '1.20', [
      { ...candidate(0, '1.20'), name: 'Raichu', set: 'Base Set', number: '014/102', sku: '9100002' },
    ]),
    read: {
      name: 'Raichu', number: '014/102', set: 'Base Set',
      matcher_pick: { name: 'Raichu', number: '014/102', set: 'Base Set', reason: 'margin_too_small' },
    },
  }
  await open(page, [agreeing])
  const card = page.locator('.review-card')
  await expect(card).not.toContainText('name different cards')
  await expect(card).not.toContainText('not in the catalog')
  await expect(card).not.toContainText('Low confidence read')
})

test('a free pick that resolves to no catalog row is said so, and Search stays', async ({ page }) => {
  const gone: Entry = {
    ...DISAGREE_ENTRY,
    candidates: [DISAGREE_ENTRY.candidates[0]!],
    read: { ...DISAGREE_ENTRY.read, matcher_pick: { name: 'Raichu', number: '999', set: 'Nowhere', reason: 'margin_too_small' } },
  }
  await open(page, [gone])
  // Case-insensitive on purpose: the copy sweep is the casing guard; these specs check behaviour.
  await expect(page.locator('.review-sentence')).toContainText(/not in the catalog|no catalog row|could not find/i)
  await expect(page.getByRole('button', { name: /^Search/ }).first()).toBeVisible()
})

test('a card the free reader never saw draws no Free reader fact', async ({ page }) => {
  await open(page, NAMED_CONTRADICTION)
  await page.locator('.review-details-summary').click()
  await expect(page.locator('.review-fact', { hasText: 'Photo read' })).toHaveCount(1)
  await expect(page.locator('.review-fact', { hasText: 'Free reader' })).toHaveCount(0)
})

test('a pick with no name says there was none, rather than drawing an empty fact', async ({ page }) => {
  const bare: Entry[] = [
    {
      ...SECOND_LOOK_ENTRY,
      read: { ...SECOND_LOOK_ENTRY.read, matcher_pick: { name: null, number: null, set: null, reason: 'no_card_found' } },
    },
  ]
  await open(page, bare)
  await page.locator('.review-details-summary').click()
  await expect(page.locator('.review-fact', { hasText: 'Free reader' }).locator('dd')).toHaveText('no pick')
})

test('an entry queued before the fields existed keeps the wording it had', async ({ page }) => {
  /* A queue file outlives the run that wrote it, so this is an ordinary case and not a
     migration. The fallback is asserted because a screen that drew "You claimed this stack
     holds " with nothing after it would be worse than the sentence it replaced. */
  await open(page, WRONG_ROWS)
  const sentence = page.locator('.review-sentence')
  await expect(sentence).toContainText('rarities claimed at capture')
  await expect(sentence).not.toContainText('You claimed this stack holds')
  await expect(page.locator('.review-chip', { hasText: 'Rarity' })).toHaveCount(0)
})

/* THE MIRROR. `1/51` on the owner's store: read `Irelia, Blade Dancer`, number `190/221`,
   which that export calls `Forgefire Cape` — `Epic`, which is exactly what was claimed, so
   D23's cross-check AGREED and the card was listed with no question asked. This reason is
   what asks it. */
const NAME_DISPUTED: Entry[] = [
  {
    ...entry(51, 'name_disputed', '0.31', [
      {
        sku: '9038408',
        name: 'Forgefire Cape',
        set: 'Origins',
        number: '190/221',
        condition: 'Near Mint Foil',
        market: '0.31',
        rarity: 'Epic',
      },
    ]),
    read: { name: 'Irelia, Blade Dancer', number: '190/221', set: '', rarity_claim: ['Epic'] },
  },
]

test('a disputed name says which two readings disagree', async ({ page }) => {
  await open(page, NAME_DISPUTED)

  /* F5 verbiage cut, the owner's ruling on the held mismatch paragraph: the sentence is now
     "Mismatch: <read> / <listing>" — the two names are the whole of it, and the "may be
     another card" chip and the trailing "came off the same card" sentence are both cut, since
     "Mismatch?" is now the headline itself. */
  const sentence = page.locator('.review-sentence')
  await expect(sentence).not.toContainText('no sentence for')
  await expect(sentence).toContainText('Mismatch:')
  await expect(sentence).toContainText('Irelia, Blade Dancer')
  await expect(sentence).toContainText('Forgefire Cape')
  await expect(page.locator('.review-question-title')).toContainText('Mismatch?')

  /* The card draws no label for this reason, so the Queue list shows it. */
  const row = page.locator('.review-row-reason[title="name_disputed"]')
  await page.getByRole('button', { name: /Queue, 1/i }).click()
  await expect.soft(row, 'no offered row holds the read name, so the label stands').toHaveText('The read name matches no listing')

  const named = NAME_DISPUTED.map((one) => ({ ...one, candidates: [...one.candidates, { ...one.candidates[0]!, sku: '9038409', name: 'Irelia, Blade Dancer', number: '195/221' }] }))
  await open(page, named) // a later route for /queues wins over the earlier one
  await page.reload()
  await expect(page.locator('.review-candidate')).toHaveCount(2)
  await page.getByRole('button', { name: /Queue, 1/i }).click()
  await expect.soft(row, 'the label says the read name matches no listing above one that holds it').toHaveText('Name and number disagree')
})

test('a card whose game changed after its read says so, not that the read returned nothing', async ({ page }) => {
  await open(page, [entry(14, 'game_changed', null, [])], [], [])

  await expect(page.locator('.review-sentence')).toContainText(
    'The game on this card changed after it was read, so that answer is not used. Search for its listing here.',
  )
  await expect(page.locator('.review-question-title')).toHaveText('What is this card?')
  await expect(page.locator('.review-question-sub')).toHaveText('The game changed after the read')
})

/* The game is the card's own question, so only another claim is said to have changed too. */
for (const [beside, also] of [
  [false, ''],
  [true, 'A claim on this card also changed. '],
] as const) {
  test(`a game-changed card names the listing that came off${beside ? ', and that another claim changed' : ''}`, async ({ page }) => {
    const off = { name: 'Dunsparce', number: '120/159', set: 'SV09: Journey Together', rarity: 'Common', condition: 'Near Mint' }
    await open(page, [{ ...entry(14, 'game_changed', null, []), listing_off: off, ...(beside ? { claim_beside_game: true } : {}) }], [], [])

    await expect(page.locator('.review-sentence')).toContainText(
      `The game on this card changed after it was read, so that answer is not used and its listing came off: Dunsparce 120/159, SV09: Journey Together, Common, Near Mint. ${also}Search for its listing here.`,
    )
    if (!beside) await expect(page.locator('.review-sentence')).not.toContainText('also changed')
  })
}

test('a card whose claim took its listing off says so, and names the press that ends it', async ({ page }) => {
  await open(page, [entry(14, 'claim_changed', null, [])])

  await expect.soft(page.locator('.review-sentence')).toContainText(
    'A claim on this card changed, so its listing came off. Pick the listing here.',
  )
  await expect.soft(page.locator('.review-sentence')).not.toContainText('Join Again')
  await expect(page.locator('.review-question-title')).toHaveText('Which listing is this card?')
  await expect(page.locator('.review-question-sub')).toHaveText('A claim changed')
  /* The card came with no rows by design, so the search rows do not say that none matched. */
  await expect(page.locator('.review-catalog')).toContainText('Export rows matched on what was read.')
  await expect(page.locator('.review-catalog')).not.toContainText('No matching row')
  await expect(page.locator('.review-catalog-mode'), 'over rows, the line that speaks of them is drawn').toBeVisible()
})

test('a card with no rows by design says nothing of rows over an empty search', async ({ page }) => {
  const sent = await open(page, [entry(14, 'claim_changed', null, [])], [], [])

  await expect.poll(() => sent.filter((s) => s.url.includes('/catalog?')).length, { message: 'the search ran' }).toBeGreaterThan(0)
  await expect(page.locator('.review-catalog-mode')).toBeHidden()
})

test('a card the export holds no row for, with an empty search, claims no rows', async ({ page }) => {
  await open(page, [entry(14, 'no_catalog_row', null, [])], [], [])

  await expect(page.locator('.review-catalog-mode')).toHaveText('No matching row.')
  /* No head line names an export here, so the empty search does not point back at one. */
  await expect(page.locator('.review-catalog-empty')).toContainText('Nothing in the export matches')
})

test('a card whose claim took its listing off names that listing, with its rarity', async ({ page }) => {
  const off = { name: 'Dunsparce', number: '120/159', set: 'SV09: Journey Together', rarity: 'Common', condition: 'Near Mint' }
  await open(page, [{ ...entry(14, 'claim_changed', null, []), listing_off: off }])

  await expect(page.locator('.review-sentence')).toContainText(
    'A claim on this card changed, so its listing came off: Dunsparce 120/159, SV09: Journey Together, Common, Near Mint. Pick the listing here.',
  )
})

/* A claim can take the listing off a card that already waits for a warning, and that question stays. */
for (const reason of ['free_reader_disagrees', 'listing_disputed']) {
  test(`a ${reason} card whose claim took its listing off says that too`, async ({ page }) => {
    const off = { name: 'Dunsparce', number: '120/159', set: 'SV09: Journey Together', rarity: 'Common', condition: 'Near Mint' }
    await open(page, [{ ...entry(14, reason, '0.31', []), listing_off: off }])

    await expect(page.locator('.review-sentence')).toContainText('A claim on this card also changed, so its listing came off.')
  })
}

test('a card the export holds no row for says that none matched', async ({ page }) => {
  await open(page, [entry(14, 'no_catalog_row', null, [])])

  await expect(page.locator('.review-catalog')).toContainText('No matching row. These are export rows matched on what was read.')
})

/* ------------------------------------------------- the group press, and what suppresses it */

/* BOX 1'S PARKED QUEUE, IN MINIATURE: entries that share one reason, one row and one
   condition, plus the two that do not. On the owner's store that was 99 and 2, and the two
   returned null for the other ninety-nine. */
function uniform(index: number): Entry {
  return {
    ...entry(index, 'rarity_claim_mismatch', '3.00', [
      {
        sku: `910000${index}`,
        name: 'Ezreal, Dashing',
        set: 'Origins',
        number: '082/221',
        condition: 'Near Mint Foil',
        market: '3.00',
        rarity: 'Rare',
      },
    ]),
    read: { name: 'Ezreal, Dashing', number: '082/221', set: '', rarity_claim: ['Epic'] },
  }
}

const TWO_ROW_ODD_ONE: Entry = {
  ...entry(9, 'rarity_claim_mismatch', '3.00', [
    { sku: '9200001', name: 'Poro Herder', set: 'Origins', number: '061/298',
      condition: 'Near Mint', market: '1.00', rarity: 'Rare' },
    { sku: '9200002', name: 'Poro Herder', set: 'Origins', number: '061/298',
      condition: 'Near Mint Foil', market: '2.00', rarity: 'Rare' },
  ]),
  read: { name: 'Leona, Radiant Dawn', number: '61/298', set: '', rarity_claim: ['Epic'] },
}

/* A notice taller than all that lies under the tray. It must add to the page's height: one that only hangs past the
 * shell's end scrolls the page further than the shell reaches, and the nav rail leaves with the shell. */
test('a tall refusal at 820 wide is held by the page, and the nav rail stays', async ({ page }) => {
  await openWide(page)
  await setViewport(page, { width: 820, height: DESK.height })
  const error = { code: 'sku_unknown', message: 'That row is not in the SKU list yet. Nothing was written. '.repeat(150) }
  await page.route(/\/review\/\d+\/\d+\/answer$/, (route) => route.fulfill({ ...DEPARTED, body: JSON.stringify({ error }) }))

  await page.locator('.review-catalog .review-candidate').first().click()
  const refusal = page.locator('.review-refusal')
  await expect(refusal).toContainText('not in the SKU list')
  await settleAnimations(page)
  expect((await refusal.boundingBox())!.height, 'the notice is too short to reach past the card').toBeGreaterThan(DESK.height)

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const rail = (await page.locator('.bn-side').boundingBox())!
  /* A scroll to a fraction of a pixel leaves the rail a fraction above the window's head. */
  expect(rail.y, 'the nav rail scrolled off with the end of the page').toBeGreaterThan(-1)
  const shell = (await page.locator('.bn-shell').boundingBox())!
  const notice = (await refusal.boundingBox())!
  expect(notice.y + notice.height, 'the notice hangs past the shell').toBeLessThanOrEqual(shell.y + shell.height)
})

test('one two-row entry no longer suppresses the group press for every other card', async ({
  page,
}) => {
  /* THE REGRESSION THIS IS FOR, measured: `groupOffer` required the WHOLE worklist to be
     uniform, so the last entry here used to return null for the three above it. The anchor
     is the card on screen, which is the first. */
  await open(page, [uniform(1), uniform(2), uniform(3), TWO_ROW_ODD_ONE])
  await expect(page.getByRole('button', { name: /Answer all 3 together/i })).toBeVisible()
})

test('the group press says what it is leaving behind', async ({ page }) => {
  await open(page, [uniform(1), uniform(2), uniform(3), TWO_ROW_ODD_ONE])
  await page.getByRole('button', { name: /Answer all 3 together/i }).click()

  /* An unstated remainder reads as "the queue is done", which is the one way this control
     can mislead now that it answers a subset. */
  await expect(page.locator('.review-group-left')).toContainText('1 more card is still in this list')
  await expectSizedPhoto(page.locator('.review-group-photo').first(), 'the strip of Review')
  await expect(page.locator('.review-group'), 'the panel spells it the British way').not.toContainText(/catalogue/i)
})

/* Two cards of one group with different listings: the press answers each with its own row, so each cell names it. */
const OTHER_LISTING: Entry = {
  ...entry(2, 'rarity_claim_mismatch', '1.00', [
    { sku: '9200005', name: 'Poro Herder', set: 'Origins', number: '061/298', condition: 'Near Mint', market: '1.00', rarity: 'Rare' },
  ]),
  read: { name: 'Poro Herder', number: '061/298', set: '', rarity_claim: ['Epic'] },
}

test('the group panel shows each card the listing it will be answered with', async ({ page }) => {
  await open(page, [uniform(1), OTHER_LISTING])
  await page.getByRole('button', { name: /Answer all 2 together/i }).click()
  const cells = page.locator('.review-group-cell')

  await expect(cells.nth(0)).toContainText('Ezreal, Dashing')
  await expect(cells.nth(0)).toContainText('082/221')
  await expect(cells.nth(0)).toContainText('Foil')
  await expect(cells.nth(1)).toContainText('Poro Herder')
  await expect(cells.nth(1)).toContainText('061/298')
  await expect(cells.nth(1), 'the non-foil listing reads as the foil one').not.toContainText('Foil')
})

test('a disputed name is never swept into a group, even a uniform one', async ({ page }) => {
  /* D29's eligibility is a claim about cards nobody is looking at individually, and this
     reason exists because two readings of one photograph disagree — exactly the card that
     must not be answered without being looked at. The anchor is disputed, so no group at
     all is offered. */
  const disputed = (index: number): Entry => ({ ...NAME_DISPUTED[0]!, position: `2/${index}`, index })
  await open(page, [disputed(1), disputed(2), disputed(3)])
  await expect(page.getByRole('button', { name: /Answer all/i })).toHaveCount(0)
})

/* A `match audit` warning asks whether one filed card is the card in one photograph. */
test('the free reader’s audit rows are never offered as a group', async ({ page }) => {
  const audit = (index: number): Entry => ({ ...uniform(index), reason: 'free_reader_disagrees' })
  await open(page, [audit(1), audit(2), audit(3)])
  await expect(page.locator('.review-card')).toBeVisible()
  await expect(page.getByRole('button', { name: /Answer all/i })).toHaveCount(0)
})

test('an old audit row with no listing to choose says what the free reader saw and opens the search', async ({ page }) => {
  /* The server serves no candidate without a SKU, so such a row arrives with none. */
  const old: Entry = {
    ...entry(61, 'free_reader_disagrees', '0.31', []),
    read: { name: 'Death from Below', number: '186', set: '' },
    filed: { name: 'Articuno', number: '161', printed_total: '159' },
  }
  await open(page, [old, uniform(2)])
  const sentence = page.locator('.review-sentence')
  await expect(sentence).toContainText('It is filed as Articuno 161/159.')
  await expect(sentence).toContainText('The free reader sees')
  await expect(sentence).toContainText('Death from Below')
  await expect(sentence).toContainText('which is not the card it is filed as')
  await expect(page.locator('.review-catalog')).toBeVisible()
})

/* ------------------------------------------------------------- D218: no typed interpunct */

/* THE DOT SWEEP (D218), MUTATION-PROVED. `scripts/user-strings.mjs` cannot see a component's
 * own render decisions — it reads literals, not what `ReviewQueue.tsx` decides to draw from
 * them — so these three read `.bn-view`'s own rendered text and assert directly against the
 * two characters a screen may never type. Each covers a state the sweep actually touched:
 * a card with a question (the "Next" preview, the shared-candidate meta, the rarity chip),
 * the parked rail (the divider label that used to be one CSS string, `'Parked · under the
 * threshold'`, now two elements), and the group-answer confirmation (the session tally). */
test('a card with a question types no interpunct anywhere on the view', async ({ page }) => {
  await open(page, REVIEW)
  const text = await page.locator('.bn-view').innerText()
  expect(text).not.toMatch(/[·•]/)
})

test('the parked rail types no interpunct, including its own divider label', async ({ page }) => {
  const parkedEntry = entry(30, 'low_confidence', '0.30', [candidate(0, '0.30')])
  await open(page, REVIEW, [parkedEntry])
  await page.getByRole('button', { name: /^Queue/ }).click()
  await expect(page.locator('.review-row-parked-label')).toBeVisible()
  const text = await page.locator('.bn-view').innerText()
  expect(text).not.toMatch(/[·•]/)
})

test('the group-answer confirmation types no interpunct', async ({ page }) => {
  await open(page, [uniform(1), uniform(2), uniform(3)])
  await page.getByRole('button', { name: /Answer all 3 together/i }).click()
  await expect(page.locator('.review-group')).toBeVisible()
  const text = await page.locator('.bn-view').innerText()
  expect(text).not.toMatch(/[·•]/)
})

/* --------------------------------------------------------- F3: the order line's contrast */

/* THE PILL SITS ON `--bn-surface-glass` OVER `--rv-well`, NEVER OVER `--bn-bg` — the ground
 * every `--bn-*` ink token's documented ratio in `tokens.css` is measured against. `--bn-ink-3`
 * reads 4.85:1 there and only 2.8:1 here in light, which is how `back`, `front`, the arrows
 * and an unread neighbour's name went under the 4.5:1 floor (found in the locating review,
 * round 3). This fixture is the ONLY place in this file `CaptionOrder` renders at all — every
 * other entry above carries no `place`, so the pill's order line has never been on screen for
 * any other test here.
 *
 * `PlaceNeighbor` per `app/src/types.ts`: `prev` (toward the back) named, `next` (toward the
 * front) unread, so both `.review-caption-nb` states are on screen at once. */
const ORDER_LINE_PLACE: Place = {
  label: 'Rares, Section 1, Card 14',
  located: true,
  box: 2,
  index: 14,
  slot: 14,
  section: 1,
  card: 14,
  box_name: 'Rares',
  section_start: 1,
  section_end: null,
  box_total: 20,
  fraction: 0.7,
  neighbors: {
    prev: { slot: 13, index: 13, name: 'Charmander' },
    next: { slot: 15, index: 15, name: null, unread: 1 },
  },
}

/** The WCAG contrast of an element's text against the ground under it, both read from the
 *  computed style of the element and its painted ancestors, alpha composited in order —
 *  `app/tests/kit-data.spec.ts:contrastOf`'s own method, duplicated rather than imported
 *  (every spec file in this repo carries its own contrast helper; `fulfillment.spec.ts`
 *  does too). This one is the right shape for a TRANSLUCENT
 *  ground — `noThinContrast` in `fulfillment.spec.ts` refuses one by design (`docs/DESIGN.md`'s
 *  floor is for an opaque owner-facing panel), and this pill is glass over a photograph. */
async function contrastOf(page: Page, selector: string): Promise<number> {
  await settleAnimations(page)
  return page.locator(selector).first().evaluate((el) => {
    const parse = (value: string): number[] => {
      const m = value.match(/rgba?\(([^)]+)\)/)
      if (m === null) return [0, 0, 0, 0]
      const parts = (m[1] ?? '').match(/[\d.]+/g)?.map(Number) ?? []
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1]
    }
    const over = (top: number[], under: number[]): number[] => {
      const a = top[3] ?? 1
      return [0, 1, 2].map((i) => (top[i] ?? 0) * a + (under[i] ?? 0) * (1 - a)).concat(1)
    }
    const layers: number[][] = []
    for (let node: Element | null = el; node !== null; node = node.parentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor)
      if ((bg[3] ?? 0) > 0) layers.push(bg)
      if ((bg[3] ?? 0) >= 1) break
    }
    let ground = [255, 255, 255, 1]
    for (const layer of layers.reverse()) ground = over(layer, ground)
    const ink = over(parse(getComputedStyle(el).color), ground)
    const lum = (c: number[]) => {
      const [r, g, b] = [0, 1, 2].map((i) => {
        const v = (c[i] ?? 0) / 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
    }
    const [hi, lo] = [lum(ink), lum(ground)].sort((x, y) => y - x)
    return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
  })
}

const ORDER_LINE_FLOOR = 4.5

/* Every piece of text in a group cell, its place and whatever names its listing, against the ground under it. */
/* A clarified check, so the first cell, the dearest copy, carries the warning pill on the photograph panel. */
for (const theme of ['light', 'dark', 'abyssal-bloom', 'carnival-midway'] as const) {
  test(`the group panel's cells read ${ORDER_LINE_FLOOR}:1 in ${theme}`, async ({ page }) => {
    await open(page, TIES)
    await page.evaluate((name) => document.documentElement.setAttribute('data-theme', name), theme)
    await clarify(page, 'Promo')
    await groupPress(page, 4).click()
    await expect(page.locator('.review-group-cell')).toHaveCount(4)
    await expect(page.locator('.review-group-cell').first(), 'the first cell draws no warning pill').toContainText('Ruled out')
    const words = await page.locator('.review-group-cell').first().evaluate((cell) =>
      [...cell.querySelectorAll('*')]
        .filter((el) => [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== ''))
        .map((el, at) => {
          el.setAttribute('data-probe', String(at))
          return (el.textContent ?? '').trim()
        }),
    )
    const slot = page.locator('.review-group-cell').first().locator('.review-group-pos .position-run-num')
    await expect(slot, 'the cell draws no place').toHaveText('1')

    const thin: string[] = []
    for (const [at, word] of words.entries()) {
      const ratio = await contrastOf(page, `[data-probe="${at}"]`)
      if (ratio < ORDER_LINE_FLOOR) thin.push(`${word} ${ratio.toFixed(2)}`)
    }
    expect(thin, 'words under the contrast floor').toEqual([])
  })
}

for (const theme of ['light', 'dark'] as const) {
  test(`the pill's order line reads ${ORDER_LINE_FLOOR}:1 in ${theme}: back, the neighbours, front`, async ({
    page,
  }) => {
    const withPlace: Entry = { ...entry(14, 'set_ambiguous', '84.50', [candidate(0, '84.50')]), place: ORDER_LINE_PLACE }
    await open(page, [withPlace])
    if (theme === 'dark') {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
    }
    await expect(page.locator('.review-caption-order')).toBeVisible()

    // `back` and `front`, `.review-caption-end` — the low-contrast pair the finding named.
    const ends = page.locator('.review-caption-end')
    await expect(ends).toHaveCount(2)
    for (let i = 0; i < 2; i += 1) {
      const c = await contrastOf(page, `.review-caption-end >> nth=${i}`)
      expect(c, `.review-caption-end[${i}] in ${theme}`).toBeGreaterThanOrEqual(ORDER_LINE_FLOOR)
    }

    // The two arrows between `back`/`this card`/`front`.
    const arrows = page.locator('.review-caption-arrow')
    await expect(arrows).toHaveCount(2)
    for (let i = 0; i < 2; i += 1) {
      const c = await contrastOf(page, `.review-caption-arrow >> nth=${i}`)
      expect(c, `.review-caption-arrow[${i}] in ${theme}`).toBeGreaterThanOrEqual(ORDER_LINE_FLOOR)
    }

    // The unread neighbour toward the front — the dimmer, italic state.
    const unread = await contrastOf(page, '.review-caption-nb.is-unread')
    expect(unread, `.review-caption-nb.is-unread in ${theme}`).toBeGreaterThanOrEqual(ORDER_LINE_FLOOR)

    // The named neighbour toward the back, for completeness — never regressed by this fix.
    const named = await contrastOf(page, '.review-caption-nb:not(.is-unread)')
    expect(named, `.review-caption-nb (named) in ${theme}`).toBeGreaterThanOrEqual(ORDER_LINE_FLOOR)
  })
}

/* ------------------------------------------------------------ the Identify strip (D291) */

/** `GET /status` with `n` cards in the `captured` state. Registered after the shell's own stub,
 *  so it wins (Playwright tries the newest route first). It is only the strip's cheap gate:
 *  the count the strip draws is `/pipeline/waiting`'s. */
async function waiting(page: Page, n: number): Promise<void> {
  await page.route(/\/status$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        captures_root: 'captures',
        store: 'inventory/store.sqlite',
        store_exists: true,
        cards: 40,
        states: { captured: n },
        queues: { review: 0, parked: 0 },
        next_index: {},
      }),
    }),
  )
}

/** `n` position keys in box 9, the shape `/pipeline/waiting` answers. */
function keysOf(n: number, box = 9): string[] {
  return Array.from({ length: n }, (_, at) => `${box}/${at + 1}`)
}

type Asked = { path: string; body: Record<string, unknown> | null }

/** Every read the strip, the Runs sheet and its composer make, stubbed and recorded. The
 *  strip's list answers `keys`, and `later` replaces it once the case says so. A key in `held`
 *  is left out of `keys` and named in `held`, as the server answers a claimed card. The spend
 *  route is a 500 here, and a case that spends registers `spendRoute` over it. */
async function runsReads(page: Page, runs: unknown[], keys: string[] = [], held: string[] = []): Promise<{ asked: Asked[]; answer: (next: string[]) => void }> {
  const asked: Asked[] = []
  let current = keys
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  /* THE FREE READER, PREPARED: it is the Identify sheet's default pick and the sheet reads its state on opening. */
  await stubMatchState(page)
  const record = (path: string, route: { request(): { postDataJSON(): unknown; method(): string } }) =>
    asked.push({ path, body: route.request().method() === 'POST' ? (route.request().postDataJSON() as Record<string, unknown>) : null })
  await page.route(/\/pipeline\/waiting$/, (route) => {
    record('/pipeline/waiting', route)
    const locked = current.filter((key) => held.includes(key))
    const free = current.filter((key) => !held.includes(key))
    return route.fulfill(json({ keys: free, claimed: locked.length, ...(locked.length > 0 ? { held: locked } : {}) }))
  })
  await page.route(/\/pipeline\/runs$/, (route) => {
    record('/pipeline/runs', route)
    return route.fulfill(json({ runs }))
  })
  await page.route(/\/boxes$/, (route) => route.fulfill(json({ boxes: [] })))
  await page.route(/\/inventory$/, (route) => route.fulfill(json({ version: 2, cards: {} })))
  await page.route(/\/games$/, (route) => route.fulfill(json({ games: [] })))
  await page.route(/\/pipeline\/submissions$/, (route) =>
    route.fulfill(json({ claims: [], counts: { claims: 0, keys: 0, stale: 0 } })),
  )
  await page.route(/\/pipeline\/preflight$/, (route) => {
    record('/pipeline/preflight', route)
    return route.fulfill(
      json({
        ok: true,
        exit_code: 0,
        selection: { state: 'captured' },
        keys: current,
        sentence: 'captured',
        scope: null,
        capture_dirs: ['/tmp/captures/cards'],
        console: 'estimated cost $0.04\n',
        claimed: null,
        total: { photographs: 12, cache_hits: 0, to_send: 12, estimate_usd: 0.04, cards: 12, ...NO_FREE_FIELDS },
      }),
    )
  })
  await page.route(/\/pipeline\/identify$/, (route) => {
    record('/pipeline/identify', route)
    return route.fulfill({ status: 500, body: 'this case never spends' })
  })
  /* The run a started spend opens in the sheet, and its export scope (D76), in run-panel's
     own shape: registered first, so the more general run route below cannot shadow it. */
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, (route) =>
    route.fulfill(
      json({
        run: '2026-09-25-box9-01',
        games: [],
        scopes: ['category', 'sets'],
        asked: null,
        reason: null,
        message: null,
      }),
    ),
  )
  await page.route(/\/pipeline\/runs\/[^/]+$/, (route) =>
    route.fulfill(json({ ...runRow({ live: true, pid: 999, phase: 'identifying', collected: false }), console: '', files: [], manifest: {} })),
  )
  return {
    asked,
    answer: (next) => {
      current = next
    },
  }
}

type Spend = { body: Record<string, unknown> }

/** The spend route, STUBBED: nothing here reaches a paid service. Registered after `runsReads`,
 *  so it wins. `cards` is what the SERVER says it sent, which the receipt must quote. `hold`
 *  keeps the answer back until the case releases it. `refuse` answers D174's 409 instead. */
async function spendRoute(
  page: Page,
  opts: { cards?: number; hold?: Promise<void>; refuse?: boolean; after?: () => void; lost?: 'dropped' | 500 } = {},
): Promise<Spend[]> {
  const spends: Spend[] = []
  await page.route(/\/pipeline\/identify$/, async (route) => {
    spends.push({ body: route.request().postDataJSON() as Record<string, unknown> })
    if (opts.hold !== undefined) await opts.hold
    opts.after?.()
    /* THE REPLY IS LOST after the server had the press: a dropped connection, or a 5xx. */
    if (opts.lost === 'dropped') {
      await route.abort('connectionreset')
      return
    }
    if (opts.lost === 500) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'server_error',
            message: 'Something went wrong inside the server. Try again, and if it repeats, restart the app on the Mac.',
          },
        }),
      })
      return
    }
    if (opts.refuse === true) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'cards_already_claimed',
            message: 'Run 2026-09-25-box9-01 is already paying to read 3 of these cards. Nothing in this send was started.',
          },
        }),
      })
      return
    }
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        started: [
          {
            run: '2026-09-25-box9-01',
            path: '/tmp/runs/2026-09-25-box9-01',
            pid: 999,
            selection: { keys: [] },
            scope: null,
            cards: opts.cards ?? 12,
            argv: [],
          },
        ],
        failed: [],
      }),
    })
  })
  return spends
}

const PAST = [runRow({ counts: { cards_in: 100 }, photographed: 100, usage: { cost_usd: 0.3 } })]

/** The paid reading's photo preview, which the composer draws once that pick is made. */
async function cropPreview(page: Page): Promise<void> {
  await page.route(/\/pipeline\/crop-preview$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cropPreviewPayload(true, 1200, 0)) }),
  )
}

/* The Identify dialog is the large one: it reaches the corner the toast stack stands in, in front of the press that spends. */
async function openIdentify(page: Page, size: { width: number; height: number }): Promise<Locator> {
  await waiting(page, 12)
  await runsReads(page, PAST, keysOf(12))
  await paidWait(page, keysOf(12))
  await cropPreview(page)
  await open(page)
  /* `open` sets its own desk size, so the case's size goes on after it. */
  await setViewport(page, size)
  await page.getByRole('button', { name: 'Past Runs' }).click()
  await page.locator('.review-runs-sheet .runs-actions').getByRole('button', { name: /^Identify/ }).click()
  return page.locator('.runs-composer')
}

/** The free check runs as the dialog opens and lands on Cost. This steps back and picks the paid reading. */
async function paidReading(composer: Locator): Promise<void> {
  await expect(composer.locator('.run-quote')).toBeVisible()
  await composer.locator('.runs-composer-foot').getByRole('button', { name: 'Photos' }).click()
  await composer.locator('.run-engines').getByRole('button', { name: 'Read from the photo' }).click()
  await expect(composer.locator('.run-preview-slot')).toBeVisible()
}

const composerHead = (composer: Locator): Control[] => [
  ['the eyebrow', composer.locator('.runs-composer-head .bn-eyebrow')],
  ['the title', composer.locator('.runs-composer-title')],
  ['Close', composer.getByRole('button', { name: 'Close', exact: true })],
  ['the stage button Cards', composer.locator('.runs-stages li').nth(0)],
]

for (const size of [
  { width: 1440, height: 900 },
  { width: 1440, height: 800 },
  { width: 1180, height: 820 },
  { width: 820, height: 1180 },
  { width: 820, height: 800 },
]) {
  test(`refusal toasts that stay neither cover nor move the Identify dialog’s controls, at ${size.width}x${size.height}`, async ({ page }) => {
    const composer = await openIdentify(page, size)
    expect(page.viewportSize(), 'the case does not run at the size it names').toEqual(size)
    const body = composer.locator('.runs-composer-body')
    const foot = composer.locator('.runs-composer-foot')
    await paidReading(composer)

    /* The photos stage. The dialog itself is measured for movement only: a toast may stand over its body. */
    const dialog: Control[] = [['the dialog', composer]]
    const atRead: Control[] = [
      ...composerHead(composer),
      ['the foot button Cards', foot.getByRole('button', { name: 'Cards', exact: true })],
      ['the foot button Check cost', foot.getByRole('button', { name: /^Check cost/ })],
    ]
    await settleAnimations(page)
    const readDialog = await placesOf(dialog)
    await toastsComeAndKeepClear(page, atRead)
    expect.soft(await placesOf(dialog), 'standing toasts moved or resized the dialog on the photos stage').toEqual(readDialog)
    for (const [name, target] of [
      ['the free reading choice', composer.locator('.run-engines').getByRole('button', { name: 'Match to stock photos' })],
      ['the first paid reading choice', composer.locator('.run-readings').getByRole('button').first()],
      ['the Custom reading choice', composer.locator('.run-readings').getByRole('button', { name: 'Custom' })],
    ] as const) {
      expect.soft(await canBeScrolledClear(body, target), `no scroll of the body gets ${name} out from under a toast`).toBe(true)
    }

    /* Toasts that go, with the body scrolled to its end. */
    await body.evaluate((el) => (el.scrollTop = el.scrollHeight))
    const inBody: Control[] = [...dialog, ...atRead, ['the paid reading choices', composer.locator('.run-readings')]]
    const scrolled = await placesOf(inBody)
    await dismissToasts(page)
    expect.soft(await placesOf(inBody), 'dismissing the toasts moved a control of the dialog').toEqual(scrolled)
    await body.evaluate((el) => (el.scrollTop = 0))
    await everyStackHidesNothingItNeedNot(page, composer)

    /* The Cost stage, where the press that spends stands. */
    await body.evaluate((el) => (el.scrollTop = 0))
    await foot.getByRole('button', { name: /^Check cost/ }).click()
    const spend = composer.locator('.run-button-money')
    await expect(spend).toBeVisible()
    await settleAnimations(page)
    const money: Control[] = [...dialog, ['the Spend button', spend]]
    const moneyBefore = await placesOf(money)
    await toastsComeAndKeepClear(page, [
      ...composerHead(composer),
      ['the foot button Photos', foot.getByRole('button', { name: 'Photos', exact: true })],
      ['the foot button Not now', foot.getByRole('button', { name: 'Not now' })],
    ])
    expect.soft(await placesOf(money), 'standing toasts moved the Spend button or resized the dialog').toEqual(moneyBefore)
    expect.soft(await canBeScrolledClear(body, spend), 'no scroll of the body gets the Spend button out from under a toast').toBe(true)
    await everyStackHidesNothingItNeedNot(page, composer)
  })
}

/* "Close without answering" is a short dialog of seven choices, centered, so its foot reaches the toast corner. */
for (const size of [
  { width: 1440, height: 900 },
  { width: 1440, height: 800 },
  { width: 1180, height: 820 },
  { width: 820, height: 1180 },
  { width: 820, height: 800 },
]) {
  test(`toasts hide nothing they need not of the Close without answering dialog, at ${size.width}x${size.height}`, async ({ page }) => {
    await open(page)
    await setViewport(page, size)
    await page.keyboard.press('x')
    const dialog = page.locator('.review-close')
    await expect(dialog).toBeVisible()
    await settleAnimations(page)
    if (size.height <= 820 && size.width < 1440) {
      const choices = await dialog.locator('.review-close-choice').all()
      expect(choices, 'the dialog does not list its seven choices').toHaveLength(7)
      await raiseRefusal(page)
      expect.soft(await covered(page, choices.map((at, i): Control => [`choice ${i + 1}`, at])), 'one toast covers these choices').toEqual([])
      await dialog.getByRole('button', { name: /Given away/ }).click({ trial: true, timeout: 3000 })
    }
    /* The last line says what cannot be undone. Where a standing refusal is over it, a scroll must free it. */
    await dismissToasts(page)
    const whole = await placesOf([['the dialog', dialog]])
    await raiseRefusal(page)
    expect
      .soft(await canBeScrolledClear(dialog.locator('.bn-overlay-body'), dialog.locator('.review-close-foot')), 'no scroll of the body gets the line about deleting a capture out from under a toast')
      .toBe(true)
    expect.soft(await placesOf([['the dialog', dialog]]), 'a standing toast moved or resized the dialog').toEqual(whole)
    await dismissToasts(page)
    await everyStackHidesNothingItNeedNot(page, dialog)
    /* At this width the window has room beside the dialog, so three toasts cover none of it. */
    if (size.width === 1180) {
      for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
      expect.soft(await covered(page, [['the dialog', dialog]]), 'standing toasts cover the dialog with room free beside it').toEqual([])
    }
  })
}

/* Headless Chromium starts with `--hide-scrollbars`, so a scrollbar there takes no width and no case above can see one
 * arrive. This one launches its own browser without the flag, and lets the app's own wide bar draw. Chromium ignores
 * `::-webkit-scrollbar` while either standard scrollbar property is set, and a standard bar takes no width on a Mac that
 * overlays them, so both are reset. */
test('where scrollbars take width, standing toasts move no control of the Identify dialog', async ({ playwright, baseURL }) => {
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago', locale: 'en-US' })
    await sealPage(page)
    const composer = await openIdentify(page, { width: 1440, height: 900 })
    await page.addStyleTag({ content: '* { scrollbar-width: auto !important; scrollbar-color: auto !important }' })
    const barWidth = await page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.cssText = 'position: fixed; width: 100px; height: 100px; overflow: scroll'
      document.body.append(probe)
      const width = probe.offsetWidth - probe.clientWidth
      probe.remove()
      return width
    })
    expect(barWidth, 'this browser draws scrollbars that take no width, so the case can see nothing').toBeGreaterThan(0)
    await paidReading(composer)
    const foot = composer.locator('.runs-composer-foot')
    await foot.getByRole('button', { name: /^Check cost/ }).click()
    const spend = composer.locator('.run-button-money')
    await expect(spend).toBeVisible()
    await settleAnimations(page)
    const money: Control[] = [['the dialog', composer], ['the Spend button', spend]]
    const before = await placesOf(money)
    await toastsComeAndKeepClear(page, [
      ...composerHead(composer),
      ['the foot button Photos', foot.getByRole('button', { name: 'Photos', exact: true })],
      ['the foot button Not now', foot.getByRole('button', { name: 'Not now' })],
    ])
    expect.soft(await placesOf(money), 'standing toasts moved the Spend button or resized the dialog').toEqual(before)
    await dismissToasts(page)
    expect.soft(await placesOf(money), 'dismissing the toasts moved the Spend button or resized the dialog').toEqual(before)
    await expectSealed(page)
    /* The app is torn down while the seal still stands (`sealEveryTest`). */
    await page.goto('about:blank')
  } finally {
    await browser.close()
  }
})

test('a press that starts a run says so in the Identify dialog, and raises no toast that says it again', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const composer = await openIdentify(page, { width: 1440, height: 900 })
  const spends = await spendRoute(page)
  await paidReading(composer)
  await composer.locator('.runs-composer-foot').getByRole('button', { name: /^Check cost/ }).click()
  await composer.locator('.run-button-money').click()
  await expect(composer.locator('.runs-receipt-title')).toHaveText(/started/i)
  await expect(composer.locator('.runs-composer-foot').getByRole('button', { name: 'Watch the run' })).toBeVisible()
  expect(spends).toHaveLength(1)
  /* An absence read at once passes before the stack has painted: two frames first. */
  await afterPaint(page)
  const said = await page.locator('.bn-toasts .bn-toast').allTextContents()
  expect(said.filter((text) => /started/i.test(text)), 'a toast repeats what the dialog already says').toEqual([])
  /* The receipt's own press takes a single press, not the second press of a double press. */
  const watch = composer.locator('.runs-composer-foot').getByRole('button', { name: 'Watch the run' })
  await settleAnimations(page)
  const at = (await watch.boundingBox())!
  const x = at.x + at.width / 2
  const y = at.y + at.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await afterPaint(page)
  await expect(composer, 'the second press of a double press closed the receipt').toHaveCount(1)
  await page.mouse.click(x, y)
  await expect(composer, 'a single press on Watch the run no longer closes the sheet').toHaveCount(0)
})

/* A refused check draws a notice, and the next press takes it off, so the dialog shrinks under the pointer. The second
 * press of a double press then lands outside it, on the scrim. */
test('a double press on Check cost while a refusal shows leaves the Identify dialog open', async ({ page }) => {
  await page.clock.install()
  const composer = await openIdentify(page, { width: 1440, height: 900 })
  await paidReading(composer)
  let asked = 0
  await page.route(/\/pipeline\/preflight$/, async (route) => {
    asked += 1
    /* The later check gets no answer while the case runs. */
    if (asked > 1) return
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'claim_unreadable', message: 'A claim on these cards could not be read. Nothing was started.' } }),
    })
  })
  const check = composer.locator('.runs-composer-foot').getByRole('button', { name: /^Check cost/ })
  await check.click()
  const refusal = composer.locator('.runs-composer-body .bn-notice', { hasText: 'A claim on these cards' })
  await expect(refusal).toBeVisible()
  await expect(check).toBeEnabled()
  await settleAnimations(page)
  const at = (await check.boundingBox())!
  const x = at.x + at.width / 2
  const y = at.y + at.height - 3
  await page.mouse.click(x, y)
  await expect(refusal, 'the press did not take the refusal off, so the dialog does not shrink').toHaveCount(0)
  const shrunk = (await composer.boundingBox())!
  expect(y, 'the dialog did not shrink away from the pointer, so nothing is tested').toBeGreaterThan(shrunk.y + shrunk.height)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await afterPaint(page)
  await expect(composer, 'the second press of a double press closed the dialog').toHaveCount(1)
  /* A press of its own on the scrim still closes it. */
  await page.clock.fastForward(5_000)
  await page.mouse.click(x, y)
  await expect(composer, 'a single press outside the dialog no longer closes it').toHaveCount(0)
})

test('a start that answers after the Identify dialog closed raises the “started” toast', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const composer = await openIdentify(page, { width: 1440, height: 900 })
  let release = () => {}
  const hold = new Promise<void>((resolve) => (release = resolve))
  const spends = await spendRoute(page, { hold })
  await paidReading(composer)
  await composer.locator('.runs-composer-foot').getByRole('button', { name: /^Check cost/ }).click()
  await composer.locator('.run-button-money').click()
  await expect.poll(() => spends.length).toBe(1)
  await composer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(composer).toHaveCount(0)
  release()
  await expect(
    page.locator('.bn-toasts .bn-toast').filter({ hasText: /started/i }),
    'the dialog is gone and no toast says the paid run started',
  ).toHaveCount(1)
})

/* THE BAND REPLACED THE IDENTIFY STRIP (identify-engine-pick.md section 8). Its one press reads "Read the N left, about $X",
 * N is the cards waiting for a paid look (the sweep's `paid`), and the press spends at once. The cases below are the
 * strip's own, re-pointed at the band. "Check first" and the ticked-handoff scope have no band equal and are gone. */

/** The sweep says these keys wait for a paid look. Registered after the file's `beforeEach`, so it wins. */
async function paidWait(page: Page, keys: string[]): Promise<BandSweep> {
  const sweep = await stubBandReads(page)
  sweep.paidKeys = keys
  return sweep
}

const press = (page: Page) => page.locator('.review-band-read')

test('the band shows no press while no card waits for a paid look', async ({ page }) => {
  await runsReads(page, [])
  await open(page)
  await expect(page.locator('.review-band')).toBeVisible()
  await expect(page.locator('.review-identify-strip')).toHaveCount(0)
  await expect(press(page)).toHaveCount(0)
  /* A count that was answered as none is not a failed read. */
  await expect(page.getByRole('button', { name: /try again/i }), 'an answered store of nothing offers a retry').toHaveCount(0)
})

/* EMPTY QUEUES ARE NOT THE END OF THE WORK while cards wait for a paid look, or while the count of them was not read. */
for (const [what, cards, countFails, held] of [
  ['3 cards wait for a paid look', 3, false, 0],
  ['the count of the waiting cards was not read', 3, true, 0],
  ['nothing waits', 0, false, 0],
  ['every waiting card is held by a read', 3, false, 3],
  ['a read holds one of the waiting cards', 3, false, 1],
] as const) {
  test(`with both queues empty, Review says it is done only when no card waits: ${what}`, async ({ page }) => {
    await waiting(page, cards)
    const { asked } = await runsReads(page, [], keysOf(cards), keysOf(held))
    const sweep = await paidWait(page, keysOf(cards))
    sweep.heldKeys = keysOf(held)
    const spends = await spendRoute(page)
    if (countFails) {
      await page.route(/\/pipeline\/waiting$/, (route) =>
        route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store could not be read.' } }) }),
      )
    }
    const drawn = countFails ? '.review-identify-refusal' : cards > 0 && held === 0 ? '.review-band-read' : '.review-done'
    await open(page, [], [], CATALOG_ROWS, () => null, () => false, drawn)

    const screen = page.locator('main.review')
    const price = screen.locator('.bn-btn-primary', { hasText: 'Price the Answers' })
    if (cards === 0) {
      await expect(screen).toContainText('All caught up.')
      await expect(screen.locator('.review-progress-text')).toContainText('Nothing is waiting.')
      await expect(price).toBeVisible()
      await expect(screen.locator('.review-done').getByRole('button', { name: 'Run Another Box' }), 'no way to read another box when nothing waits').toBeVisible()
      return
    }
    if (!countFails) {
      await expect(screen.locator('.review-progress-text'), 'the header does not say how many cards wait, and what for').toContainText(/\b3\b.*(paid|to be read|to read)/i)
      await expect(screen.locator('.review-done'), 'the empty state does not say how many cards wait, and what for').toContainText(/\b3\b.*(paid|to be read|to read)/i)
    }
    await expect(screen, 'the screen says the work is done').not.toContainText(/all caught up/i)
    await expect(screen, 'the screen says that nothing waits').not.toContainText(/nothing is waiting/i)
    await expect(price, 'pricing is the primary press while cards are not read').toHaveCount(0)
    expect(spends, 'cards were sent to a paid look with no press').toHaveLength(0)
    if (held === 0) return

    /* THE START REFUSES A HELD CARD, so no press may offer to read one. */
    const card = screen.locator('.review-done')
    const primary = card.locator('.bn-btn-primary')
    const holds = held === cards ? 'They are' : '1 of them is'
    await expect(card, 'the card does not say how many waiting cards a read holds').toContainText(`${holds} in a read that has not ended.`)
    /* ONE PRESS TO THE RUNS SHEET, named as the body names it. */
    const toRuns = card.getByRole('button', { name: 'Past Runs' })
    await expect(toRuns, 'the card has no press named Past Runs, the name its body uses').toHaveCount(1)
    await expect(card.getByRole('button', { name: 'Run Another Box' }), 'the card has a second name for the runs sheet').toHaveCount(0)
    const sheet = page.locator('.review-runs-sheet')
    if (held === cards) {
      await expect(card.getByRole('button', { name: 'Check the Cost to Read' }), 'a read is offered that the start refuses').toHaveCount(0)
      await expect(primary, 'the press does not lead to the runs').toHaveText(/Past Runs/)
      await primary.click()
      await expect(sheet, 'Past Runs opens no runs sheet').toBeVisible()
      return
    }
    await expect(primary).toHaveText(/Check the Cost to Read/)
    await expect(toRuns, 'Past Runs stands as a second primary press').not.toHaveClass(/bn-btn-primary/)
    await toRuns.click()
    await expect(sheet, 'Past Runs opens no runs sheet').toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await primary.click()
    const quoted = () => asked.filter((row) => row.path === '/pipeline/preflight').at(-1)?.body?.keys
    await expect.poll(quoted, { message: 'the cost check is not over the free cards alone' }).toEqual(keysOf(cards).slice(held))
    const composer = page.locator('.runs-composer')
    await composer.locator('.runs-stages li').nth(0).click()
    await expect(composer, 'the composer does not say which cards it holds').toContainText('2 cards not in a read, in')
    await expect(composer, 'the free cards are offered as ticked cards').toContainText('Cards not in a read')
  })
}

/* A READ STARTS AND ENDS WITH NO PRESS ON THE EMPTY SCREEN, and its count follows both. */
test('the empty screen’s count follows a read that starts and ends', async ({ page }) => {
  await page.clock.install()
  const review: typeof REVIEW = []
  const held: string[] = []
  await waiting(page, 3)
  const reads = await runsReads(page, [], keysOf(3), held)
  const sweep = await paidWait(page, keysOf(3))
  await cropPreview(page)
  const spends = await spendRoute(page, {
    after: () => {
      held.push(...keysOf(3))
      sweep.heldKeys = keysOf(3)
    },
  })
  await open(page, review, [], CATALOG_ROWS, () => null, () => false, '.review-band-read')

  const screen = page.locator('main.review')
  const card = screen.locator('.review-done')
  await card.getByRole('button', { name: 'Check the Cost to Read' }).click()
  const composer = page.locator('.runs-composer')
  await paidReading(composer)
  await composer.locator('.runs-composer-foot').getByRole('button', { name: /^Check cost/ }).click()
  await composer.locator('.run-button-money').click()
  await expect.poll(() => spends.length).toBe(1)
  /* Well inside the slow cadence, so only the re-read after the write can bring this. */
  await expect(card, 'the card does not follow a read that this app started').toContainText('They are in a read that has not ended.', { timeout: 5_000 })

  /* The read ends and leaves one card in doubt. No press says so. */
  held.length = 0
  sweep.heldKeys = []
  sweep.paidKeys = []
  reads.answer([])
  review.push(REVIEW[0]!)
  await waiting(page, 0)
  await page.clock.runFor(25_000)
  await expect(page.locator('.review-card'), 'the card that the ended read left in doubt is not drawn').toBeVisible()
  await expect(screen, 'the screen still counts cards that are read').not.toContainText(/still to be read|all caught up/i)
})

test('a status read that failed is not drawn as nothing waiting, and Try Again draws the count', async ({ page }) => {
  let down = true
  await waiting(page, 2)
  await page.route(/\/status$/, (route) =>
    down
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store could not be read.' } }) })
      : route.fallback(),
  )
  await runsReads(page, [], keysOf(2))
  const sweep = await paidWait(page, keysOf(2))
  sweep.scoped = true
  await open(page)
  const retry = page.locator('main.review').getByRole('button', { name: /try again/i })
  await expect(retry, 'a failed count of the waiting cards offers no Try Again').toBeVisible()
  await expect(
    page.locator('.review-band-count', { hasText: 'Waiting for a Paid Look' }),
    'a failed read is drawn as no card waiting for a paid look',
  ).not.toContainText('0')
  down = false
  await retry.click()
  await expect(press(page), 'Try Again did not draw the waiting cards').toHaveText(/Read the 2 left/i)
})

test('a past-runs read that failed is said, and Try Again draws the cost on the paid press', async ({ page }) => {
  let down = true
  await waiting(page, 12)
  await runsReads(page, [runRow({ counts: { cards_in: 200 }, photographed: 200, batched: 200, usage: { cost_usd: 0.6 } })], keysOf(12))
  await page.route(/\/pipeline\/runs$/, (route) =>
    down
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store could not be read.' } }) })
      : route.fallback(),
  )
  await paidWait(page, keysOf(12))
  await open(page)
  const retry = page.locator('main.review').getByRole('button', { name: /try again/i })
  await expect(retry, 'the cost of the paid press is left off with nothing said').toBeVisible()
  down = false
  await retry.click()
  await expect(press(page), 'Try Again did not draw the cost').toHaveText(/about \$0\.04$/i)
})

test('the press names the waiting count and this store’s own past cost per card', async ({ page }) => {
  await waiting(page, 12)
  /* The rate is spend over the cards SENT: $0.60 over 200 is $0.003 a card, so 12 cards is about $0.036.
     The first run held 250 cards and sent 100: the rest were answered already, or did not go. The second
     does not record what its batch held, so its 150 photographed stand in, less the 30 never sent, the 10 whose
     send may be billed and the 10 unconfirmed. */
  await runsReads(
    page,
    [
      runRow({ counts: { cards_in: 250 }, photographed: 200, batched: 100, usage: { cost_usd: 0.2 } }),
      runRow({ run: 'g', counts: { cards_in: 150 }, photographed: 150, unsent: 30, billed_waiting: 10, unconfirmed: 10, usage: { cost_usd: 0.4 } }),
      /* None of the rest may move the rate: no spend, no record of a send, nothing sent, an unfinished
         run whose spend covers only part of its send, and a run a press would not read with today. */
      runRow({ run: 'b', counts: { cards_in: 50 }, photographed: 50, usage: { cost_usd: 0 } }),
      runRow({ run: 'c', counts: { cards_in: 50 }, usage: { cost_usd: 9 } }),
      runRow({ run: 'e', counts: { cards_in: 30 }, photographed: 0, usage: { cost_usd: 9 } }),
      runRow({ run: 'f', collected: false, counts: { cards_in: 100 }, photographed: 100, usage: { cost_usd: 3 } }),
      runRow({ run: 'd', current_model: false, counts: { cards_in: 100 }, photographed: 100, usage: { cost_usd: 3 } }),
    ],
    keysOf(12),
  )
  await paidWait(page, keysOf(12))
  await open(page)
  await expect(press(page)).toHaveText(/^Read the 12 left, about \$0\.04$/i)
  /* D221: the dollar figure is the mono face's own span, never typed into the label. */
  await expect(press(page).locator('.bn-money')).toHaveText('$0.04')
})

/* NO RUN OF THE MODEL IN USE HAS A RECORDED SPEND, as after a change of model. The press still names its cost:
 * the free check's figure over the same cards the press then sends (`identify/cost.py`, the model's own rates). */
test('with no recorded spend on the model in use, the press takes the free check’s figure', async ({ page }) => {
  await waiting(page, 12)
  const { asked } = await runsReads(
    page,
    [runRow({ photographed: 100, usage: {} }), runRow({ run: 'old', current_model: false, photographed: 100, usage: { cost_usd: 3 } })],
    keysOf(12),
  )
  let release = () => {}
  const held = new Promise<void>((done) => {
    release = done
  })
  await page.route(/\/pipeline\/preflight$/, async (route) => {
    asked.push({ path: '/pipeline/preflight', body: route.request().postDataJSON() as Record<string, unknown> })
    await held
    return route.fulfill(
      routeJson({
        ok: true,
        exit_code: 0,
        selection: { keys: keysOf(12) },
        sentence: '12 cards',
        scope: null,
        capture_dirs: ['/tmp/captures/cards'],
        console: 'estimated cost $0.07\n',
        claimed: null,
        total: { photographs: 12, cache_hits: 0, to_send: 12, estimate_usd: 0.07, cards: 12, ...NO_FREE_FIELDS },
      }),
    )
  })
  const spends = await spendRoute(page, { cards: 12 })
  await paidWait(page, keysOf(12))
  await open(page)
  /* While the figure is out, the band says so in words and draws no spend press. */
  await expect.soft(page.locator('.review-band-slot')).toHaveText('Reading the cost of the 12 left')
  await expect.soft(press(page)).toHaveCount(0)
  release()
  await expect(press(page), 'the press names a price, and says it is an estimate').toHaveText(/^Read the 12 left, about \$0\.07$/i)
  await expect(press(page).locator('.bn-money')).toHaveText('$0.07')
  await expect(page.getByRole('button', { name: /try again/i }), 'an answered run list with no rate offers a retry').toHaveCount(0)
  expect(spends, 'a price is read with no spend').toHaveLength(0)
  const checked = asked.filter((call) => call.path === '/pipeline/preflight').at(-1)
  await press(page).click()
  await expect.poll(() => spends.length).toBe(1)
  expect(checked?.body?.keys, 'the figure is for the cards the press sends').toEqual(spends[0]?.body.keys)
})

/* THE CARDS TO READ CHANGE WHILE THE PRESS STANDS, as when a card is captured. The last figure stays until the next one
 * is there, and one check is out at a time, so the press never goes away while the free reader works. */
test('with no recorded spend, a change of the cards keeps the last figure and starts one check at a time', async ({ page }) => {
  await page.clock.install()
  await waiting(page, 12)
  await runsReads(page, [runRow({ photographed: 100, usage: {} })], keysOf(12))
  const checks: { keys: number; answer: (usd: number) => void }[] = []
  await page.route(/\/pipeline\/preflight$/, async (route) => {
    const keys = (route.request().postDataJSON() as { keys: string[] }).keys.length
    let answer: (usd: number) => void = () => {}
    const figure = new Promise<number>((done) => (answer = done))
    checks.push({ keys, answer })
    if (checks.length === 1) answer(0.07)
    const usd = await figure
    await route.fulfill(
      routeJson({
        ok: true,
        exit_code: 0,
        selection: { keys: keysOf(keys) },
        sentence: `${keys} cards`,
        scope: null,
        capture_dirs: ['/tmp/captures/cards'],
        console: `estimated cost $${usd.toFixed(2)}\n`,
        claimed: null,
        total: { photographs: keys, cache_hits: 0, to_send: keys, estimate_usd: usd, cards: keys, ...NO_FREE_FIELDS },
      }),
    )
  })
  const spends = await spendRoute(page, { cards: 14 })
  const sweep = await paidWait(page, keysOf(12))
  await open(page)
  await expect(press(page)).toHaveText(/^Read the 12 left, about \$0\.07$/i)

  /* The band's idle poll finds one more card. */
  const nextSweep = async (cards: number) => {
    sweep.paidKeys = keysOf(cards)
    const read = page.waitForResponse(/\/pipeline\/match\/sweep/)
    await page.clock.fastForward(21_000)
    await read
    await afterPaint(page)
  }
  await nextSweep(13)
  await expect.poll(() => checks.length, { message: 'the changed cards were not checked (control)' }).toBe(2)
  await expect
    .soft(press(page), 'while the next figure is out, the press does not keep the last figure and its own count')
    .toHaveText(/^Read the 12 left, about \$0\.07$/i, { timeout: 2000 })
  await nextSweep(14)
  expect.soft(checks.length, 'a second check started while one was still out').toBe(2)

  checks[1]!.answer(0.08)
  await expect.poll(() => checks.at(-1)?.keys, { message: 'the newest cards are never checked' }).toBe(14)
  checks.at(-1)!.answer(0.09)
  await expect(press(page), 'the press does not end on the newest cards’ figure').toHaveText(/^Read the 14 left, about \$0\.09$/i)

  /* A press while a figure is out spends on the cards that the figure on it was read for, and no other. */
  await nextSweep(15)
  await expect.poll(() => checks.at(-1)?.keys, { message: 'the fifteenth card is not being checked (control)' }).toBe(15)
  await expect(press(page), 'the press counts a card that no figure was read for').toHaveText(/^Read the 14 left, about \$0\.09$/i)
  expect(spends, 'nothing is spent before the press (control)').toHaveLength(0)
  await press(page).click()
  await expect.poll(() => spends.length, { message: 'the press sent nothing (control)' }).toBe(1)
  expect(spends[0]!.body.keys, 'the press sends a card that no figure was read for').toEqual(keysOf(14))
})

/* NEITHER FIGURE CAN BE READ: the run list fails, then the free check, by a refusal and then by an answer with no
 * total. No press spends with no named cost, and each failed check can be asked again. */
test('a run list and a cost check that fail leave a press that checks again and spends nothing', async ({ page }) => {
  await waiting(page, 12)
  await runsReads(page, [], keysOf(12))
  await page.route(/\/pipeline\/runs$/, (route) => route.fulfill({ status: 500, body: 'no run list' }))
  let checks = 0
  await page.route(/\/pipeline\/preflight$/, (route) => {
    checks += 1
    if (checks === 1) return route.fulfill({ status: 500, body: 'no check' })
    if (checks === 2) return route.fulfill(routeJson({ ok: true, exit_code: 0 }))
    return route.fulfill(
      routeJson({
        ok: true,
        exit_code: 0,
        selection: { keys: keysOf(12) },
        sentence: '12 cards',
        scope: null,
        capture_dirs: ['/tmp/captures/cards'],
        console: 'estimated cost $0.07\n',
        claimed: null,
        total: { photographs: 12, cache_hits: 0, to_send: 12, estimate_usd: 0.07, cards: 12, ...NO_FREE_FIELDS },
      }),
    )
  })
  const spends = await spendRoute(page, { cards: 12 })
  await paidWait(page, keysOf(12))
  await open(page)
  await expect(press(page), 'with no cost, the press offers the check again').toHaveText(/^Check the Cost Again$/i)
  await expect(page.locator('.review-band-health'), 'and the health line says that the read failed').toContainText('The cost could not be read')
  await press(page).click()
  await expect.poll(() => checks, { message: 'the press did not check again (control)' }).toBe(2)
  await expect(press(page), 'an answer that cannot be read leaves the check out for good').toHaveText(/^Check the Cost Again$/i)
  await press(page).click()
  await expect(press(page), 'a later check prices the press').toHaveText(/^Read the 12 left, about \$0\.07$/i)
  expect(spends, 'checking the cost spends nothing').toHaveLength(0)
})

/* A REFUSED COUNT IS SAID, NOT SWALLOWED. The server refuses `/pipeline/waiting` over a claim it
 * cannot read; the band's place shows that sentence, and offers no press. The band's own counts say
 * they are unknown, and its Try Again stays live across the reloads that follow. */
test('the band says why when the server refuses to count', async ({ page }) => {
  let down = false
  let refused = 0
  await waiting(page, 3)
  await runsReads(page, PAST, keysOf(3))
  await page.route(/\/pipeline\/waiting$/, (route) => {
    if (!down) return route.fallback()
    refused += 1
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'claim_unreadable',
          message: 'The waiting cards were not counted because one saved record cannot be read.',
        },
      }),
    })
  })
  await paidWait(page, keysOf(3))
  await open(page)
  await expect(press(page), 'the fixture never counted the waiting cards').toHaveText(/Read the 3 left/i)

  down = true
  const reload = page.getByRole('button', { name: 'Reload the Queue' })
  for (const asks of [1, 2]) {
    await reload.click()
    await expect.poll(() => refused, { message: 'a reload did not ask for the waiting list again' }).toBeGreaterThanOrEqual(asks)
    await expect(reload).toBeEnabled()
  }
  const notice = page.locator('.review-identify-refusal')
  await expect(notice).toContainText('The waiting cards were not counted because one saved record cannot be read.')
  await expect(press(page)).toHaveCount(0)
  const band = page.locator('.review-band')
  await expect(band, 'the band does not say its counts were not read').toContainText('The waiting cards were not counted.')
  await expect(
    band.locator('.review-band-count', { hasText: 'Waiting for a Paid Look' }),
    'a waiting list that was not read is drawn as a count',
  ).toContainText('?')
  const retry = band.getByRole('button', { name: /try again/i })
  await expect(retry, 'Try Again stays disabled after the reloads').toBeEnabled()

  down = false
  await retry.click()
  await expect(press(page), 'Try Again did not count the waiting cards again').toHaveText(/Read the 3 left/i)
})

/* THE PRESS COUNTS WHAT THE SPEND COUNTS. `/status` says 14 cards are in the captured state, but
 * none waits for a paid look, so there is no press rather than one the server would refuse. */
test('the press counts the cards waiting for a paid look, not the captured state', async ({ page }) => {
  await waiting(page, 14)
  const { asked } = await runsReads(page, PAST, [])
  await open(page)
  await expect.poll(() => asked.filter((row) => row.path === '/pipeline/waiting').length).toBe(1)
  await expect(page.locator('.review-band')).toBeVisible()
  await expect(press(page)).toHaveCount(0)
})

/* THE OWNER'S RULING: the press spends at once, with no pre-check and no confirm. IT SPENDS EXACTLY THE CARDS THE SWEEP
 * SAID WAIT FOR A PAID LOOK: the whole send body is those keys and the composer's default reading. A capture in another
 * tab after the band read its list (the waiting answer grows to 30 here) cannot grow the spend. The receipt quotes the
 * SERVER'S count. PROVED RED: sending `{state: 'captured'}` in place of the keys fails the body assertion. */
test('the press spends exactly the cards it named, with no pre-check', async ({ page }) => {
  await waiting(page, 12)
  const { asked, answer } = await runsReads(page, PAST, keysOf(12))
  await paidWait(page, keysOf(12))
  const spends = await spendRoute(page, { cards: 11 })
  await open(page)
  await expect(press(page)).toContainText(/Read the 12 left/i)

  answer(keysOf(30))
  await waiting(page, 30)
  await press(page).click()

  await expect.poll(() => spends.length).toBe(1)
  expect(spends[0]?.body).toEqual({ confirm: true, keys: keysOf(12), crop: true, max_edge: 1200, engine: 'marqo-b' })
  expect(asked.map((row) => row.path)).not.toContain('/pipeline/preflight')
  await expect(page.locator('.bn-toast', { hasText: 'Identify started' })).toContainText('11 cards sent to be read.')
  await expect(page.locator('.runs-composer')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

/* THE PRESS SENDS ONLY THE CARDS WAITING FOR A PAID LOOK. Twelve cards wait in scope, but the sweep says only
 * 9/4 and 9/5 wait for a paid look (`paid_keys`, beside `paid`); the rest the free reader has not looked at yet, and a paid
 * read of those would spend money the free reader may save. */
test('the press sends only the paid-look keys, never the unread ones', async ({ page }) => {
  await waiting(page, 12)
  await runsReads(page, PAST, keysOf(12))
  await paidWait(page, ['9/4', '9/5'])
  const spends = await spendRoute(page, { cards: 2 })
  await open(page)
  await expect(press(page)).toContainText(/Read the 2 left/i)
  await expect(page.locator('.review-band-health'), 'no run holds a card, so the line claims none').not.toContainText(/being read now|locked by a stopped run/)
  await press(page).click()
  await expect.poll(() => spends.length).toBe(1)
  expect(spends[0]?.body.keys, 'only the cards the sweep named as waiting for a paid look').toEqual(['9/4', '9/5'])
})

/* WHILE A PAID RUN IS OUT, ITS CARDS ARE NOT OFFERED AGAIN. The sweep names the cards a run holds (`held_keys`) beside the
 * cards that wait for a paid look. The figure keeps every waiting card; the press counts and sends only the free ones. */
test('the press counts and sends only the cards no run holds', async ({ page }) => {
  await waiting(page, 5)
  await runsReads(page, PAST, keysOf(5), keysOf(3))
  const sweep = await paidWait(page, keysOf(5))
  sweep.scoped = true
  sweep.heldKeys = keysOf(3)
  const spends = await spendRoute(page, { cards: 2 })
  await open(page)

  await expect(press(page)).toContainText(/Read the 2 left/i)
  await expect(page.locator('.review-band-count', { hasText: 'Waiting for a Paid Look' })).toContainText('5')
  await expect(page.locator('.review-band-health'), 'the line says why the press counts fewer than the figure').toContainText('3 being read now')
  await press(page).click()
  await expect.poll(() => spends.length).toBe(1)
  expect(spends[0]?.body.keys, 'the held cards are not sent').toEqual(['9/4', '9/5'])
})

test('while a run holds every waiting card, the band offers no press that sends one', async ({ page }) => {
  await waiting(page, 3)
  await runsReads(page, PAST, keysOf(3), keysOf(3))
  const sweep = await paidWait(page, keysOf(3))
  sweep.scoped = true
  sweep.heldKeys = keysOf(3)
  await open(page)

  await expect(page.locator('.review-band-count', { hasText: 'Waiting for a Paid Look' })).toContainText('3')
  await expect(page.locator('.review-band-read:enabled')).toHaveCount(0)
  await expect(page.locator('.review-band-health'), 'the line says why there is no press').toContainText('3 being read now')
})

/* A STOPPED RUN'S CARDS ARE NOT "BEING READ". The sweep names them (`stuck_keys`): the line says they are locked, and is the
 * way to the unlock. The band reads again at the release itself, well inside its 20 s idle poll. */
test('a stopped run’s held cards lead to the release, and the press comes back', async ({ page }) => {
  await waiting(page, 5)
  await runsReads(page, PAST, keysOf(5))
  const sweep = await paidWait(page, keysOf(5))
  sweep.heldKeys = ['9/1', '9/2', '9/3']
  sweep.stuckKeys = ['9/3']
  const claim = { receipt: 'sub-dead-1', run: '2026-09-25-box9-01', pid: 4242, started_at: '2026-09-25T09:00:00+00:00', cards: 1, sample: ['9/3'], capture_dir: null, holder_alive: false, nothing_bought: true }
  await page.route(/\/pipeline\/submissions$/, (route) => route.fulfill(routeJson({ claims: [claim], counts: { claims: 1, keys: 1, stale: 1 } })))
  await page.route(/\/pipeline\/submissions\/[^/]+\/release$/, (route) => {
    sweep.heldKeys = ['9/1', '9/2']
    sweep.stuckKeys = []
    return route.fulfill(routeJson({ receipt: claim.receipt, run: claim.run, released: true, cards: 1, claims: [] }))
  })
  await open(page)

  const health = page.locator('.review-band-health')
  await expect(health, 'only the cards of a live run are being read').toContainText('2 being read now')
  await expect(press(page)).toContainText(/Read the 2 left/i)
  await health.getByRole('button', { name: '1 locked by a stopped run' }).click()
  const panel = page.locator('.claims')
  await expect(panel, 'the locked line opens the sheet where the unlock is').toBeVisible()
  await panel.getByRole('button', { name: /^Unlock 1 Card/ }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: /^Unlock/ }).click()

  await expect(press(page), 'the released card is offered without waiting for the idle poll').toContainText(/Read the 3 left/i, { timeout: 5000 })
  await expect(health).not.toContainText('locked by a stopped run')
})

/* A READ STARTED ELSEWHERE takes every waiting card. The list of waiting cards the screen reads again holds them, and
 * the band reads again with it, inside its 20 s idle poll: no press stays that the server can only refuse. */
test('when the waiting list moves every card into a read, the band drops its press', async ({ page }) => {
  await waiting(page, 3)
  const held: string[] = []
  await runsReads(page, PAST, keysOf(3), held)
  const sweep = await paidWait(page, keysOf(3))
  await open(page, [], [], CATALOG_ROWS, () => null, () => false, '.review-band-read')
  await expect(press(page), 'the three cards are offered before the read (control)').toContainText(/Read the 3 left/i)

  held.push(...keysOf(3))
  sweep.heldKeys = keysOf(3)
  const recounted = page.waitForResponse(/\/pipeline\/waiting$/)
  await page.getByRole('button', { name: 'Reload the Queue' }).click()
  await recounted

  await expect(press(page), 'the band still offers cards that are in a read').toHaveCount(0, { timeout: 5000 })
  await expect(page.locator('.review-band-health')).toContainText('3 being read now')
})

/* THE HEALTH LINE IS ONE LIST IN READING ORDER, joined by one comma. A press stands right behind its own words, so
 * "Why It Stopped" follows the stop and never the count of cards being read. */
for (const line of [
  {
    name: 'a stopped reader, a run’s cards, a stopped run’s hold and cards set aside',
    held: ['9/1', '9/2', '9/3'],
    over: { on: true, fault: 'it was busy for too long', aside: 2 },
    says: 'Stopped, trying again, Why It Stopped, 2 being read now, 1 locked by a stopped run, 2 Set Aside',
  },
  {
    name: 'no health words, a stopped run’s hold and cards set aside',
    held: ['9/3'],
    over: { aside: 2 },
    says: '1 locked by a stopped run, 2 Set Aside',
  },
]) {
  test(`the health line reads in order with ${line.name}`, async ({ page }) => {
    await waiting(page, 5)
    await runsReads(page, PAST, keysOf(5))
    const sweep = await paidWait(page, keysOf(5))
    sweep.heldKeys = line.held
    sweep.stuckKeys = ['9/3']
    sweep.over = line.over
    await open(page)
    await expect(page.locator('.review-band-health')).toHaveText(line.says)
  })
}

/* AFTER A SPEND THE BAND STOPS OFFERING THOSE CARDS. The run claimed them, so the server's
 * list no longer holds them, and the band reads again once the press answers. */
test('after a spend the band reads again and stops offering the claimed cards', async ({ page }) => {
  await waiting(page, 12)
  const reads = await runsReads(page, PAST, keysOf(12))
  const sweep = await paidWait(page, keysOf(12))
  await spendRoute(page, {
    after: () => {
      reads.answer([])
      sweep.paidKeys = []
    },
  })
  await open(page)
  await press(page).click()
  await expect.poll(() => reads.asked.filter((row) => row.path === '/pipeline/waiting').length).toBe(2)
  await expect(press(page)).toHaveCount(0)
})

/* A REFUSED PRESS MOVES NOTHING (D313). The refusal is a toast, never a notice that grows the
 * band, so the card under review stays where it was. */
test('a refused press says so in a toast and moves nothing', async ({ page }) => {
  await waiting(page, 12)
  await runsReads(page, PAST, keysOf(12))
  await paidWait(page, keysOf(12))
  await spendRoute(page, { refuse: true })
  await open(page)
  const card = page.locator('.review-card')
  const before = await card.boundingBox()
  await press(page).click()
  await expect(page.locator('.bn-toast', { hasText: 'Nothing was paid for' })).toContainText('already paying to read 3')
  const after = await card.boundingBox()
  expect(after?.y).toBe(before?.y)
  expect(after?.x).toBe(before?.x)
})

/* A LOST REPLY IS NOT A REFUSAL. The run may have started and be spending, so nothing on screen says that it did not. */
for (const lost of ['dropped', 500] as const) {
  test(`a paid press whose reply is lost (${lost}) never says nothing was paid for`, async ({ page }) => {
    await waiting(page, 12)
    await runsReads(page, PAST, keysOf(12))
    await paidWait(page, keysOf(12))
    const spends = await spendRoute(page, { lost })
    await open(page)
    await press(page).click()
    const said = page.locator('.bn-toast')
    await expect(said.first()).toBeVisible()
    expect(spends.length, 'the press reached the server').toBe(1)
    await expect(said.first()).not.toContainText(/nothing was (paid|saved|sent|started)|did not start|was not started/i)
  })
}

/* THE BAND'S 3 s POLL ENDS WHEN A PRESS CHANGES NOTHING. A refused press leaves `paid + unread` as it was, so after
 * two answers alike the band is back on its slow pace; it must not poll at 3 s for as long as Review is open. */
test('a refused press does not leave the band polling at the live pace', async ({ page }) => {
  test.setTimeout(30_000)
  await waiting(page, 12)
  await runsReads(page, PAST, keysOf(12))
  await paidWait(page, keysOf(12))
  await spendRoute(page, { refuse: true })
  let sweeps = 0
  await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, (route) => {
    sweeps++
    return route.fallback()
  })
  await open(page)
  await press(page).click()
  await expect(page.locator('.bn-toast', { hasText: 'Nothing was paid for' })).toBeVisible()
  await page.waitForTimeout(4_000) // keep: press read plus one live tick
  const settled = sweeps
  await page.waitForTimeout(8_000) // keep: two live ticks, slow pace is 20 s
  expect(sweeps, 'sweep reads in 8 s once the press changed nothing').toBe(settled)
})

/* THE BAND STAYS LIVE WHILE A PAID RUN IS IN FLIGHT. The in-flight signal is `GET /pipeline/runs` answering a row with
 * `live: true`. The counts do not move for 10 s (a paid look is slow), yet the band keeps the 3 s pace; once the run ends
 * and two answers are alike it slows. */
test('a press that starts a long run keeps the band live until the run ends', async ({ page }) => {
  test.setTimeout(45_000)
  await waiting(page, 12)
  await runsReads(page, PAST, keysOf(12))
  await paidWait(page, keysOf(12))
  await spendRoute(page)
  let inFlight = false
  await page.route(/\/pipeline\/runs$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [runRow({ live: inFlight, pid: 999 }), ...PAST] }) }),
  )
  let sweeps = 0
  await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, (route) => {
    sweeps++
    return route.fallback()
  })
  await open(page)
  const base = sweeps
  inFlight = true
  await press(page).click()
  setTimeout(() => { inFlight = false }, 10_000) // keep: run lasts ten seconds
  await page.waitForTimeout(8_000) // keep: run in flight, counts frozen
  expect(sweeps - base, 'sweep reads in 8 s while the run is in flight, counts unchanged').toBeGreaterThanOrEqual(3)
  await page.waitForTimeout(8_000) // keep: run ends, two alike answers
  const settled = sweeps
  await page.waitForTimeout(8_000) // keep: slow pace is 20 s
  expect(sweeps, 'sweep reads once the run ended and counts stopped changing').toBe(settled)
})

/* A DOUBLE PRESS BUYS ONCE. Two clicks land in one task, before React can draw the busy state,
 * so the only thing that can stop the second is the screen's own in-flight guard. The server's
 * claim (D174) still refuses a second tab; that half is `make submission-selftest`'s.
 * PROVED RED: deleting the `spending` ref's early return sends two spends. */
test('a double press spends once', async ({ page }) => {
  await waiting(page, 12)
  await runsReads(page, [], keysOf(12))
  await paidWait(page, keysOf(12))
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const spends = await spendRoute(page, { hold: held })
  await open(page)
  await press(page).evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect.poll(() => spends.length).toBe(1)
  await expect(press(page)).toBeDisabled()
  release()
  await expect(page.locator('.bn-toast', { hasText: 'Identify started' })).toBeVisible()
  expect(spends).toHaveLength(1)
})

test('the reason lens stays usable while an answer is out', async ({ page }) => {
  await open(page)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\/answer$/, async (route) => {
    await held
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ position: '2/14', cleared: true, restores_to: null }),
    })
  })
  const trigger = page.locator('.review-filters .bn-filterbar-trigger')
  await expect(trigger).toBeEnabled()
  await page.locator('.review-candidate').first().click()
  await expect(page.locator('.review-photo')).toHaveAttribute('alt', /Card 2$/)
  await expect(trigger, 'a save that is out locks the screen').toBeEnabled()
  release()
})

/* ------------------------------------------------------------ the route from Capture to Review (D291)
 * Three defects and one rename found by a walk of the app. Every read is stubbed. */

const routeJson = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** The reads Review, its Runs sheet and the composer make, with 12 cards waiting in box 5. */
async function stubRouteReads(page: Page): Promise<void> {
  const keys = Array.from({ length: 12 }, (_, at) => `5/${at + 1}`)
  await stubMatchState(page)
  await page.route(/\/status$/, (route) =>
    route.fulfill(routeJson({ captures_root: 'captures', store: 'inventory/store.sqlite', store_exists: true, cards: 12, states: { captured: 12 }, queues: { review: 1, parked: 0 }, next_index: { '5': 13 } })),
  )
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="16"/>' }))
  await page.route(/\/queues$/, (route) => route.fulfill(routeJson({ review: [], parked: [] })))
  await page.route(/\/pipeline\/waiting$/, (route) => route.fulfill(routeJson({ keys, claimed: 0 })))
  await page.route(/\/pipeline\/runs$/, (route) => route.fulfill(routeJson({ runs: [] })))
  await page.route(/\/boxes$/, (route) => route.fulfill(routeJson({ boxes: [] })))
  await page.route(/\/inventory$/, (route) => route.fulfill(routeJson({ version: 2, cards: {} })))
  await page.route(/\/games$/, (route) => route.fulfill(routeJson({ games: [] })))
  await page.route(/\/pipeline\/submissions$/, (route) => route.fulfill(routeJson({ claims: [], counts: { claims: 0, keys: 0, stale: 0 } })))
  await page.route(/\/pipeline\/preflight$/, (route) =>
    route.fulfill(routeJson({ ok: true, exit_code: 0, selection: { state: 'captured' }, sentence: 'captured', scope: null, capture_dirs: [], console: '', claimed: null, total: { photographs: 12, cache_hits: 0, to_send: 12, estimate_usd: 0.04, cards: 12, ...NO_FREE_FIELDS } })),
  )
}

/** Capture with box 5 holding cards, so the Shooting panel's onward button shows. */
async function stubRouteCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    canvas.getContext('2d')?.fillRect(0, 0, 640, 360)
    const stream = canvas.captureStream(30)
    const media = navigator.mediaDevices as unknown as { enumerateDevices: () => Promise<unknown[]>; getUserMedia: () => Promise<MediaStream> }
    media.enumerateDevices = async () => [{ deviceId: 'canvas', kind: 'videoinput', label: 'Canvas Cam Link', groupId: 'g' }]
    media.getUserMedia = async () => stream
  })
  await page.addInitScript(() => {
    /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE VERY KEY UNDER TEST; the same disable capture-claims.spec.ts carries. */
    window.localStorage.setItem('banchi.capture.setup', JSON.stringify({ box: 5, bid: 15, game: 'pokemon', setHint: '', finish: [], rarityClaim: [], product: null }))
  })
  const game = { key: 'pokemon', display: 'Pokémon', product_line: 'Pokemon', rarities: ['Common'], finishes: ['normal'], condition_by_finish: { normal: 'Near Mint' }, finish_by_rarity: { Common: ['normal'] }, located: true, join_key: 'number_over_printed_total', prompt: 'pokemon', crop_bands: ['title', 'number'], card_aspect: 0.716, unverified: false, catalogued: true }
  await page.route(/\/games$/, (route) => route.fulfill(routeJson({ default: 'pokemon', products: [], product_game: 'pokemon_code', games: [game] })))
  const box = { box: 5, bid: 15, name: 'Test box', sections: [1], state: 'open', capacity: null, fill: 12, next_index: 13, cards: 12, sold: 0, retired: 0, listed: 0, on_hand: 12, sections_detail: [{ section: 1, start: 1, end: null, count: 12, name: null, div: '1' }], layout_token: 'tok1' }
  await page.route(/\/boxes$/, (route) => route.fulfill(routeJson({ boxes: [box] })))
  await page.route(/\/capture\/sitting$/, (route) => route.fulfill(routeJson({ open: true, gap_minutes: 30, cards: [] })))
  await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, (route) => route.fulfill(routeJson({ on: false, running: false, matched: 0, aside: 0, blocked: null, matched_here: 0, paid: 0, unread: 0, paid_keys: [] })))
}

/* NO SCREEN LIST IS TYPED HERE: Review's route is `VIEW_ROUTE`, Runs' is derived from it, and
   Capture's is read off the sidebar link the shell draws from `ROUTES`. Hashes only, no slash. */
const REVIEW_HASH = VIEW_ROUTE.replace('/', '')
const RUNS_HASH = REVIEW_HASH.replace('review', 'runs')

/** The hash of Capture's own sidebar link, read from the page. */
async function captureHash(page: Page): Promise<string> {
  await page.goto(VIEW_ROUTE)
  await expect(page.locator(VIEW)).toBeVisible()
  const href = await page.locator('.bn-side a.bn-nav-link', { hasText: /capture/i }).first().getAttribute('href')
  expect(href, 'the sidebar names Capture').not.toBeNull()
  return href ?? ''
}

async function arriveFromRouteCapture(page: Page): Promise<string> {
  await stubRouteReads(page)
  await stubRouteCapture(page)
  await setViewport(page, { width: 1440, height: 900 })
  const capture = await captureHash(page)
  await page.goto(`/${capture}`)
  await settleFonts(page)
  await expect(page.locator('.capture-onward button')).toBeVisible()
  return capture
}

test('a typed #/runs leaves one history entry, so one Back returns', async ({ page }) => {
  await stubRouteReads(page)
  await setViewport(page, { width: 1440, height: 900 })
  const capture = await captureHash(page)
  await page.goto(`/${capture}`)
  await page.evaluate((hash) => (window.location.hash = hash), RUNS_HASH)
  await expect.poll(() => new URL(page.url()).hash).toContain(REVIEW_HASH)
  await page.waitForTimeout(300) // keep: a redirect that pushes lands a tick after the first URL change
  await page.goBack()
  await expect.poll(() => new URL(page.url()).hash).toBe(capture)
})

test('the onward button then one Back returns to Capture', async ({ page }) => {
  const capture = await arriveFromRouteCapture(page)
  await page.locator('.capture-onward button').click()
  await expect.poll(() => new URL(page.url()).hash).toContain(REVIEW_HASH)
  await page.waitForTimeout(300) // keep: a redirect that pushes lands a tick after the first URL change
  await page.goBack()
  await expect.poll(() => new URL(page.url()).hash).toBe(capture)
})

test('the onward button lands on Review with no composer open', async ({ page }) => {
  await arriveFromRouteCapture(page)
  await page.locator('.capture-onward button').click()
  await expect(page.locator('main.review')).toBeVisible()
  await page.waitForTimeout(500) // keep: the composer opens a beat after arrival, so absence needs the beat
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('the onward button reads just Review', async ({ page }) => {
  await arriveFromRouteCapture(page)
  await expect(page.locator('.capture-onward button')).toHaveText('Review')
})

test('arriving at Review, the band moves nothing', async ({ page }) => {
  await stubRouteReads(page)
  await seedPopulatedReview(page)
  await watchShifts(page)
  await setViewport(page, { width: 1440, height: 900 })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(page.locator('.review-band')).toBeVisible()
  await page.waitForTimeout(800) // keep: the window is the measurement
  const { shifts } = await readShifts(page)
  expect(sumOf(shifts), describeShifts(shifts)).toBe(0)
})

/* ------------------------------------------------------------ the band and Queue button hold their frames (D291) */

/** Holds every `/queues` read until `release()`, registered after `open`'s own so it wins. */
async function holdQueues(page: Page): Promise<() => void> {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/queues$/, async (route) => {
    await gate
    await route.fallback()
  })
  return () => release()
}

/* THE QUEUE BUTTON IS HELD ON THE FIRST LOAD ONLY. A reload and an Identify now each
 * read the queues again; none may hide the button or take focus off it. */
test('the Queue button keeps focus and stays visible across a reload', async ({ page }) => {
  await open(page)
  const toggle = page.locator('.review-queue-toggle')
  await toggle.focus()
  const release = await holdQueues(page)
  await page.keyboard.press('r')
  await page.waitForTimeout(300) // keep: the read is held, so the loading state is what is measured
  await expect(toggle).toBeVisible()
  await expect(toggle).toBeFocused()
  release()
  await page.waitForTimeout(300) // keep: the answer lands after the gate opens
  await expect(toggle).toBeVisible()
  await expect(toggle).toBeFocused()
})

test('the Queue button stays visible across the press', async ({ page }) => {
  await waiting(page, 12)
  const reads = await runsReads(page, PAST, keysOf(12))
  await paidWait(page, keysOf(12))
  await spendRoute(page, { after: () => reads.answer([]) })
  await open(page)
  await expect(press(page)).toBeVisible()
  const release = await holdQueues(page)
  await press(page).click()
  await page.waitForTimeout(300) // keep: the read is held, so the loading state is what is measured
  const toggle = page.locator('.review-queue-toggle')
  await expect(toggle).toBeVisible()
  await expect(toggle).not.toHaveAttribute('inert', /.*/)
  release()
})

/* ------------------------------------------------------------ the summary band (identify-engine-pick.md section 8) */

test.describe('the Review summary band', () => {
  /* THE REVIEW SUMMARY BAND (`docs/specs/identify-engine-pick.md`, section 8). It replaces `.review-identify-strip`
   * in the same slot. These cases are written RED against the strip and go green when the band is built.
   *
   * WHAT THE BUILDER MUST ADD, NAMED SO THE FIXTURE AND THE CODE AGREE:
   *   - the band's root is `.review-band`; each count is a `.review-band-count`; the health line is `.review-band-health`;
   *     the paid press is a button named "Read the N left, about $X"; the way back is a button or link "Back to Capture".
   *   - `GET /pipeline/match/sweep?keys=<csv>` adds two fields beside `matched_here`:
   *       `paid`   how many named keys wait for a paid look (captured, no identification, tried by the free reader and not accepted)
   *       `unread` how many named keys the free reader has not looked at yet (captured, no identification, not tried, not set aside)
   *     "waiting for you" is read client-side from `/queues` (review rows whose `box/index` is in the scope).
   *   - the scope's keys are `GET /capture/sitting`'s `cards[].key` when `open`; otherwise `GET /pipeline/waiting`'s `keys`.
   *   The stub below answers each count from the keys it was ASKED, so a band that scopes wrongly reads wrong numbers.
   */

  const SIZES = [
    { width: 1440, height: 900 },
    { width: 820, height: 1000 },
  ] as const

  /** Per position key, what the pipeline knows. The sweep stub counts over whatever keys it is asked. */
  type Fate = 'matched' | 'paid' | 'unread' | 'review' | 'done'

  const keyOf = (n: number): string => `3/${n}`

  /** IN THE SITTING: 3/1-3/10. matched 3, paid 2, unread 2, waiting for you 2, one already answered.
   *  OUTSIDE IT: 3/11 matched, 3/12 waits for the owner, 3/13 waits for a paid look, 3/14 unread. A band scoped to
   *  every card would read matched 4, paid 3, unread 3, you 3. */
  const FATES: Record<string, Fate> = {
    '3/1': 'matched', '3/2': 'matched', '3/3': 'matched',
    '3/4': 'paid', '3/5': 'paid',
    '3/6': 'unread', '3/7': 'unread',
    '3/8': 'review', '3/9': 'review',
    '3/10': 'done',
    '3/11': 'matched', '3/12': 'review', '3/13': 'paid', '3/14': 'unread',
  }
  const SITTING = Array.from({ length: 10 }, (_, i) => keyOf(i + 1))
  const EVERY_OPEN = Object.keys(FATES).filter((key) => FATES[key] !== 'done')

  type Wire = {
    on: boolean
    running: boolean
    blocked: null | 'runtime_missing'
    aside: number
    fates: Record<string, Fate>
    sittingOpen: boolean
    /** the keys each `?keys=` read named, newest last */
    asked: string[][]
    spends: { body: Record<string, unknown> }[]
    /** hold the first keys-scoped answer back until released */
    hold: Promise<void> | null
    /** Pokemon cards in scope with no set hint: the free reader never queues them (`unhinted` on the wire) */
    unhinted: number
    /** keys that carry a free-reader row AND an open review row */
    alsoReview: string[]
    /** what stopped the last read, when it was not a photograph */
    fault?: string
    /** the games whose cards alone the fault stops; absent where it stops the reader */
    fault_games?: string
    /** matched cards that are not identified yet */
    unadopted?: number
    /** runs when a spend lands, so a case can move the cards the way the server would */
    onSpend: (() => void) | null
  }

  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

  function reviewEntry(key: string) {
    const [box, index] = key.split('/').map(Number) as [number, number]
    return {
      position: `Box ${box}, Section 1, Card ${index}`,
      box,
      index,
      label: `Box ${box}, Section 1, Card ${index}`,
      photo: `photos/${box}/${index}.jpg`,
      read: { name: 'Snorlax', number: '051', printed_total: '132', set_hint: 'ME01' },
      confidence: null,
      reason: 'no_catalog_row',
      candidates: [],
      first_seen: '2026-09-01T12:00:00+00:00',
      market: null,
      cleared_by_human: false,
    }
  }

  function sittingCard(key: string) {
    const [box, index] = key.split('/').map(Number) as [number, number]
    return {
      box, index, key, label: `Box ${box}, Section 1, Card ${index}`, section: 1, card: index,
      new_box: index === 1, created: true, photo: `/tmp/${key.replace('/', '-')}.jpg`, capture_id: null,
      place: { box_total: index }, captured_at: '2026-09-25T12:00:00+00:00', set_hint: null,
      metadata_finish: null, game: 'pokemon', state: 'captured',
    }
  }

  async function seed(page: Page, over: Partial<Wire> = {}): Promise<Wire> {
    const wire: Wire = {
      on: true, running: false, blocked: null, aside: 0, fates: { ...FATES },
      sittingOpen: true, asked: [], spends: [], hold: null, unhinted: 0, alsoReview: [], onSpend: null, ...over,
    }
    await page.route(/\/capture\/sitting$/, (route) =>
      route.fulfill(json({ open: wire.sittingOpen, gap_minutes: 30, cards: wire.sittingOpen ? SITTING.map(sittingCard) : [] })),
    )
    await page.route(/\/boxes$/, (route) =>
      route.fulfill(json({ boxes: [{ box: 3, bid: 13, name: 'Band box', sections: [1], state: 'open', capacity: null, fill: 14, next_index: 15, cards: 14, sold: 0, retired: 0, listed: 0, on_hand: 14, sections_detail: [{ section: 1, start: 1, end: null, count: 14, name: null, div: '1' }], layout_token: 't' }] })),
    )
    await page.route(/\/status$/, (route) =>
      route.fulfill(json({ captures_root: 'captures', store: 'inventory/store.sqlite', store_exists: true, cards: 14, states: { captured: 8 }, queues: { review: 3, parked: 0 }, next_index: { '3': 15 } })),
    )
    await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, async (route) => {
      const asked = new URL(route.request().url()).searchParams.get('keys')
      if (asked === null) return route.fulfill(json({ on: wire.on, running: wire.running, blocked: wire.blocked, aside: wire.aside, matched: 500 }))
      const keys = (asked.match(/[^,]+/g) ?? [])
      wire.asked.push(keys)
      if (wire.hold !== null) await wire.hold
      const count = (fate: Fate) => keys.filter((key) => wire.fates[key] === fate).length
      return route.fulfill(
        json({ on: wire.on, running: wire.on && wire.running, worker: wire.running, blocked: wire.blocked, aside: wire.aside, matched_here: count('matched'), paid: count('paid'), matched_keys: keys.filter((key) => wire.fates[key] === 'matched'), unhinted: wire.unhinted, paid_keys: keys.filter((key) => wire.fates[key] === 'paid'), unread: count('unread'), fault: wire.fault, fault_games: wire.fault_games, unadopted: wire.unadopted }),
      )
    })
    await page.route(/\/queues$/, (route) =>
      route.fulfill(json({ review: [...Object.keys(wire.fates).filter((key) => wire.fates[key] === 'review'), ...wire.alsoReview].map(reviewEntry), parked: [] })),
    )
    await page.route(/\/pipeline\/waiting$/, (route) =>
      route.fulfill(json({ keys: Object.keys(wire.fates).filter((key) => ['matched', 'paid', 'unread'].includes(wire.fates[key] ?? '')), claimed: 0 })),
    )
    /* $0.30 over 10 cards: $0.03 a card, so two paid cards read "about $0.06". */
    await page.route(/\/pipeline\/runs$/, (route) => route.fulfill(json({ runs: [runRow({ counts: { cards_in: 30 }, photographed: 10, usage: { cost_usd: 0.3 } })] })))
    await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAAAAACw=', 'base64') }))
    await page.route(/\/review\/\d+\/\d+\/catalog/, (route) => route.fulfill(json({ box: 3, index: 8, game: 'pokemon', query: '', searched: false, rows: [], found: 0, truncated: false })))
    await page.route(/\/pipeline\/identify$/, (route) => {
      wire.spends.push({ body: route.request().postDataJSON() as Record<string, unknown> })
      wire.onSpend?.()
      return route.fulfill(
        json({ started: [{ run: '2026-09-25-box3-01', path: '/tmp/runs/x', pid: 999, selection: { keys: [] }, scope: null, cards: 2, argv: [] }], failed: [] }),
      )
    })
    await page.route(/\/pipeline\/runs\/[^/]+\/scope/, (route) => route.fulfill(json({ run: 'x', games: [], scopes: [], asked: null, reason: null, message: null })))
    await page.route(/\/pipeline\/runs\/[^/]+$/, (route) => route.fulfill(json({ ...runRow({ live: true, pid: 999, phase: 'identifying', collected: false }), console: '', files: [], manifest: {} })))
    return wire
  }

  const band = (page: Page): Locator => page.locator('.review-band')
  const count = (page: Page, label: string): Locator => band(page).locator('.review-band-count').filter({ hasText: new RegExp(label, 'i') })
  const health = (page: Page): Locator => band(page).locator('.review-band-health')
  const press = (page: Page): Locator => band(page).getByRole('button', { name: /^Read the \d+ left/i })

  /** Capture's "Review" button shows once a box with cards is picked: the Box field, `3`, Enter. */
  async function pickBox(page: Page): Promise<void> {
    await expect(async () => {
      await page.keyboard.press('b')
      await expect(page.locator('.capture-opt').filter({ hasText: /Band box/ })).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    await page.keyboard.type('3')
    await page.keyboard.press('Enter')
  }

  async function openReview(page: Page): Promise<void> {
    await page.goto('/#/review')
    await expect(page.locator('main.review')).toBeVisible()
    await settleFonts(page)
  }

  test.beforeEach(async ({ page }) => stubStore(page))

  const storeDown = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store could not be read.' } }) }

  test('a capture sitting that was not read draws no count and no paid press, and Try Again draws the sitting’s cards', async ({ page }) => {
    await seed(page)
    let down = true
    let captured = 8
    await page.route(/\/capture\/sitting$/, (route) => (down ? route.fulfill(storeDown) : route.fallback()))
    await page.route(/\/status$/, (route) =>
      route.fulfill(json({ captures_root: 'captures', store: 'inventory/store.sqlite', store_exists: true, cards: 14, states: { captured }, queues: { review: 3, parked: 0 }, next_index: { '3': 15 } })),
    )
    const runsAsked = page.waitForResponse(/\/pipeline\/runs$/)
    await openReview(page)
    await expect(band(page), 'a sitting that was not read is not said').toContainText('The capture sitting was not read.')
    for (const label of ['Matched Free', 'Waiting for a Paid Look', 'Not Looked at Yet', 'Waiting for You']) {
      await expect(count(page, label), `${label} is drawn as a count with the sitting unread`).toContainText('?')
    }
    await expect(band(page).locator('.review-band-read'), 'a paid press is offered over cards no sitting named').toHaveCount(0)
    await runsAsked

    /* A reload that finds nothing captured holds the past-runs read back. That must not leave Try Again busy. */
    captured = 0
    const reload = page.getByRole('button', { name: 'Reload the Queue' })
    for (let turn = 0; turn < 2; turn += 1) {
      const reread = page.waitForResponse(/\/status$/)
      await reload.click()
      await reread
      await expect(reload).toBeEnabled()
    }
    const retry = band(page).getByRole('button', { name: /try again/i })
    await expect(retry, 'Try Again is held busy by a read that was never asked').toBeEnabled()

    down = false
    await retry.click()
    await expect(press(page), 'Try Again did not draw the sitting’s own cards').toHaveText(/Read the 2 left/i)
  })

  test('with a sitting open and the status unread, the counts and cost are drawn and nothing says they were not counted', async ({ page }) => {
    await seed(page)
    await page.route(/\/status$/, (route) => route.fulfill(storeDown))
    await openReview(page)
    await expect(press(page), 'the sitting’s press is drawn with no past cost').toHaveText(/^Read the 2 left, about \$0\.06$/i)
    await expect(count(page, 'Waiting for a Paid Look')).toContainText('2')
    await expect(band(page), 'cards that were counted are called not counted').not.toContainText('not counted')
    await expect(band(page), 'a cost that was read is called unread').not.toContainText('was not read')
  })

  for (const [what, read] of [
    ['count', /\/pipeline\/match\/sweep\?/],
    ['queue', /\/queues$/],
  ] as const) {
    test(`when the ${what} read fails, the band’s own line says that the counts did not load`, async ({ page }) => {
      await seed(page)
      let retried: ReturnType<typeof gate> | null = null
      await page.route(read, async (route) => {
        await retried?.promise
        await route.fulfill(storeDown)
      })
      const failed = page.waitForResponse(read)
      await openReview(page)
      await failed
      await expect(health(page), 'the figures are blank and the band says nothing about why').toContainText(
        /did not load|not (be )?(counted|read|loaded)|could not (load|read|count)/i,
      )

      /* A retry that fails again changes no words, so the button itself shows the press: busy while the read is out. */
      const retry = health(page).getByRole('button', { name: 'Try Again' })
      await expect(retry, 'Try Again is not ready before the press (control)').toBeEnabled()
      retried = gate()
      const asked = page.waitForRequest(read)
      await retry.click()
      await asked
      await expect(retry, 'Try Again shows no busy mark while its read is out').toHaveAttribute('aria-busy', 'true')
      await expect(retry, 'Try Again takes a second press while its read is out').toBeDisabled()
      retried.release()
      await expect(retry, 'Try Again stays busy after its read failed again').toBeEnabled()
    })
  }

  /* THE NOTICE NAMES ONLY WHAT IT STOPS: a sitting names its own cards, so its paid press still works. */
  test('with a sitting open and the waiting list unread, nothing says identifying is stopped beside the paid press', async ({ page }) => {
    await seed(page)
    await page.route(/\/pipeline\/waiting$/, (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'claim_unreadable', message: 'The waiting cards were not counted because one saved record cannot be read.' } }),
      }),
    )
    await openReview(page)
    const notice = page.locator('.review-identify-refusal')
    await expect(notice, 'the failed read is not said (control)').toContainText('one saved record cannot be read')
    await expect(press(page), 'the sitting’s paid press stands (control)').toHaveText(/^Read the 2 left, about \$0\.06$/i)
    await expect(notice, 'the notice says that nothing can be identified beside a press that identifies').not.toContainText(/nothing can be identified/i)
  })

  /* THE CARD UNDER THE BAND COUNTS THE WHOLE STORE, so a band that counts one sitting says so in words on screen. */
  for (const sittingOpen of [true, false]) {
    test(`the band ${sittingOpen ? 'names the sitting it counts' : 'names no sitting when none is open'}, with cards waiting outside it`, async ({ page }) => {
      await seed(page, { sittingOpen, fates: Object.fromEntries(SITTING.map((key) => [key, 'done' as const])) })
      const outside = keysOf(58)
      await page.route(/\/pipeline\/waiting$/, (route) => route.fulfill(json({ keys: outside, claimed: 0 })))
      await page.route(/\/status$/, (route) =>
        route.fulfill(json({ captures_root: 'captures', store: 'inventory/store.sqlite', store_exists: true, cards: 72, states: { captured: 58 }, queues: { review: 0, parked: 0 }, next_index: { '3': 15 } })),
      )
      await page.route(/\/queues$/, (route) => route.fulfill(json({ review: [], parked: [] })))
      await page.route(/\/pipeline\/runs$/, (route) => route.fulfill(storeDown))
      await openReview(page)
      await expect(page.locator('.review-done'), 'the card under the band counts the store (control)').toContainText('58 cards are still to be read')
      await expect(count(page, 'Waiting for a Paid Look')).toContainText('0')
      await expect(band(page), 'the unread past cost is not said (control)').toContainText('The past cost was not read.', { useInnerText: true })
      if (sittingOpen) {
        await expect(band(page), 'the band’s zeros name no scope').toContainText(/this sitting/i, { useInnerText: true })
        await expect(band(page), 'the scope runs into the next sentence with no punctuation').not.toContainText(/this sitting\s+the /i, { useInnerText: true })
      } else await expect(band(page), 'no sitting is open (control)').not.toContainText(/sitting/i, { useInnerText: true })
    })
  }

  for (const size of SIZES) {
    test.describe(`${size.width}`, () => {
      test(`opening Review from Capture shows the band in the strip's slot, and Back to Capture returns`, async ({ page }) => {
        await seed(page)
        await setViewport(page, size)
        await page.goto('/#/capture')
        await expect(page.locator('.capture-odo')).toBeVisible()
        await pickBox(page)
        await page.getByRole('button', { name: 'Review', exact: true }).click()
        await expect(page.locator('main.review')).toBeVisible()
        await expect(band(page)).toBeVisible()
        await expect(page.locator('.review-identify-strip')).toHaveCount(0)
        /* the strip's slot: the first thing in the view, above the filters and the card being judged */
        const slot = await band(page).evaluate((el) => {
          const view = el.closest('main.review')!
          const rect = (node: Element) => node.getBoundingClientRect().top
          const others = Array.from(view.querySelectorAll('.review-filters, .review-card, .review-lone, .review-catalog'))
          return { bandTop: rect(el), firstOther: others.length === 0 ? Infinity : Math.min(...others.map(rect)) }
        })
        expect(slot.bandTop, 'the band sits above the work').toBeLessThanOrEqual(slot.firstOther)
        await band(page).getByRole('button', { name: 'Back to Capture' }).or(band(page).getByRole('link', { name: 'Back to Capture' })).first().click()
        await expect(page).toHaveURL(/#\/capture/)
        await expect(page.locator('.capture-odo')).toBeVisible()
      })

      test('four labeled counts are scoped to the sitting, and matched free equals the Capture counter', async ({ page }) => {
        const wire = await seed(page)
        await setViewport(page, size)
        await openReview(page)
        await expect(count(page, 'matched free')).toHaveText(/3\s+matched free/i)
        await expect(count(page, 'waiting for a paid look')).toHaveText(/2\s+waiting for a paid look/i)
        await expect(count(page, 'not (?:yet )?looked at(?: yet)?')).toHaveText(/2\s+not (?:yet )?looked at(?: yet)?/i)
        await expect(count(page, 'waiting for you')).toHaveText(/2\s+waiting for you/i)
        expect(wire.asked.at(-1), 'the band reads the sitting\'s keys, the same a Capture counter sends').toEqual(SITTING)
        /* the Capture counter, same keys, same stub: the two numbers must agree */
        await page.goto('/#/capture')
        await expect(page.locator('.capture-odo')).toBeVisible()
        const matched = page.locator('.capture-odo .bn-stat').filter({ hasText: 'matched' }).locator('.bn-stat-value')
        await expect(matched).toHaveText('3')
      })

      test('the press names its count and cost, spends at once with no confirm, and is absent at zero', async ({ page }) => {
        const wire = await seed(page)
        await setViewport(page, size)
        await openReview(page)
        const go = press(page)
        await expect(go).toHaveText(/^\s*Read the 2 left, about \$0\.06\s*$/i)
        await go.click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect.poll(() => wire.spends.length).toBe(1)
        const sent = JSON.stringify(wire.spends[0]!.body)
        expect(sent).toContain('3/4')
        expect(sent).toContain('3/5')
        expect(sent, 'only the paid cards in the sitting, never 3/13').not.toContain('3/13')
      })

      test('a stop that is not the store’s fault does not blame the store', async ({ page }) => {
        /* the server's words for an error it cannot name (`store/files.py` `plain_cause`) */
        await seed(page, { fault: 'something unexpected went wrong' })
        await setViewport(page, size)
        await openReview(page)
        /* a fault says stopped; only a pause the owner asks for says paused */
        await expect(health(page)).toHaveText(/stopped, trying again/i)
        await expect(health(page)).not.toHaveText(/paused/i)
        await health(page).getByRole('button', { name: 'Why It Stopped' }).click()
        await expect(page.getByRole('dialog')).toContainText('something unexpected went wrong')
        await expect(page.getByRole('dialog')).toContainText('tries again by itself')
        await expect(page.getByRole('dialog')).not.toContainText(/store could not be used/i)
      })

      const longLine = async (page: Page, thumb: boolean): Promise<void> => {
        /* the longest line the band can say: one game's fault beside the run, cards not filed, set aside and with no set */
        const wire = await seed(page, { running: true, aside: 2, unhinted: 2, fault: 'the Pokémon price list on this Mac could not be read', fault_games: 'Pokémon', unadopted: 128 })
        await setViewport(page, size)
        await openReview(page)
        /* the band's height follows the press's, which the POINTER sets and not the width (`tokens.css`) */
        expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the pointer this case measures under').toBe(thumb)
        /* one game's fault does not say the reader stopped: it goes on with the other games */
        await expect(health(page)).toHaveText(/matching now, Pokémon matching stopped, trying again/i)
        await expect(health(page)).not.toHaveText(/paused/i)
        await expect(health(page)).toHaveText(/128 matched but not filed/i)
        await expect(health(page)).toHaveText(/2 set aside/i)
        await expect(health(page)).toHaveText(/2 need a set named/i)
        await expect(press(page)).toBeVisible()
        await health(page).getByRole('button', { name: 'Why It Stopped' }).click()
        await expect(page.getByRole('dialog')).toContainText('stopped matching Pokémon cards because the Pokémon price list on this Mac could not be read')
        await expect(page.getByRole('dialog')).toContainText('matches the other cards')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await settleMotion(page)
        const boxes = () =>
          page.evaluate(() => {
            const rect = (sel: string) => {
              const r = document.querySelector(sel)?.getBoundingClientRect()
              return r === undefined ? null : { x: r.x, y: r.y, right: r.right, bottom: r.bottom, height: r.height }
            }
            const line = document.querySelector('.review-band-health') as HTMLElement | null
            const clipped = line === null ? true : [line, ...Array.from(line.querySelectorAll('*'))].some((el) => el.scrollWidth > el.clientWidth + 1 || getComputedStyle(el).textOverflow === 'ellipsis')
            return { band: rect('.review-band'), press: rect('.review-band-read'), back: rect('.review-band-back'), health: rect('.review-band-health'), photo: rect('.review-photo'), clipped }
          })
        const long = await boxes()
        const inside = (part: { x: number; y: number; right: number; bottom: number } | null) =>
          part !== null && long.band !== null && part.x >= long.band.x - 1 && part.right <= long.band.right + 1 && part.y >= long.band.y - 1 && part.bottom <= long.band.bottom + 1
        expect(inside(long.press), 'the press sits inside the band').toBe(true)
        expect(inside(long.back), 'Back to Capture sits inside the band').toBe(true)
        expect(inside(long.health), 'the health line sits inside the band').toBe(true)
        /* inside the edge is not enough: a band too short for its press lets the press run into the band's own padding */
        const under = await page.locator('.review-band').evaluate((el) => {
          const style = getComputedStyle(el)
          const floor = el.getBoundingClientRect().bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom)
          return floor - el.querySelector('.review-band-read')!.getBoundingClientRect().bottom
        })
        expect(under, 'the press runs into the padding under it: the band is too short').toBeGreaterThanOrEqual(-0.5)
        expect(long.clipped, 'no part of the health line is clipped or ellipsised').toBe(false)
        if (long.band !== null && long.photo !== null) {
          expect(long.band.bottom, 'nothing in the band reaches the photo').toBeLessThanOrEqual(long.photo.y + 0.5)
          for (const part of [long.press, long.back, long.health]) expect(part!.bottom).toBeLessThanOrEqual(long.photo.y + 0.5)
        }
        /* the same band with a short health line: nothing running, nothing set aside, nothing unhinted */
        wire.running = false
        wire.aside = 0
        wire.unhinted = 0
        wire.fault = undefined
        wire.fault_games = undefined
        wire.unadopted = 0
        await expect(health(page)).not.toHaveText(/set aside/i, { timeout: 8_000 }) // keep: waits one 3s poll tick
        await settleMotion(page)
        const short = await boxes()
        expect(short.band!.height, 'the band changed height with a shorter health line').toBe(long.band!.height)
      }

      test('a long health line keeps the presses inside the band, clear of the photo, and the band the same height', async ({ page }) => {
        await longLine(page, false)
      })

      /* an iPad in portrait is 820 wide and all thumb: the press is taller there, so the band has to be too */
      if (size.width === 820) {
        test.describe('under a thumb', () => {
          test.use({ hasTouch: true })
          test('a long health line keeps the presses inside the band under a thumb', async ({ page }) => {
            await longLine(page, true)
          })
        })
      }

      test('the band holds its loaded size from first paint, and a count change moves nothing below it', async ({ page }) => {
        let release: () => void = () => undefined
        const wire = await seed(page, { running: true, hold: new Promise<void>((done) => (release = done)) })
        await watchShifts(page)
        await setViewport(page, size)
        await openReview(page)
        await expect(band(page)).toBeVisible()
        const below = () =>
          band(page).evaluate((el) => {
            const r = el.getBoundingClientRect()
            const next = el.nextElementSibling?.getBoundingClientRect()
            return { top: r.top + scrollY, width: r.width, height: r.height, nextTop: next === undefined ? null : next.top + scrollY }
          })
        const first = await below()
        release()
        await expect(count(page, 'matched free')).toHaveText(/3\s+matched free/i)
        await settleMotion(page)
        expect(await below(), 'the band changed size when its counts arrived').toEqual(first)
        const mark = await markNow(page)
        const loaded = await below()
        for (const [matched, paid] of [[10, 2], [100, 1], [1000, 0]] as const) {
          for (let at = 1; at <= 10; at += 1) wire.fates[keyOf(at)] = 'done'
          for (let at = 1; at <= Math.min(matched, 10); at += 1) wire.fates[keyOf(at)] = at <= paid ? 'paid' : 'matched'
          await expect(count(page, 'matched free')).toHaveText(new RegExp(`\\b${Math.min(matched, 10) - paid}\\s+matched free`, 'i'), { timeout: 8_000 }) // keep: waits one 3s poll tick per step
          expect(await below(), `a count change moved the band or what is under it (${matched})`).toEqual(loaded)
        }
        await expect(press(page)).toHaveCount(0)
        expect(await below(), 'the press leaving moved what is under the band').toEqual(loaded)
        const shifts = (await readShifts(page)).shifts.filter((s) => s.at >= mark)
        expect(sumOf(shifts), describeShifts(shifts)).toBe(0)
      })
    })
  }

  test.describe('1440', () => {
    test.beforeEach(async ({ page }) => setViewport(page, SIZES[0]))

    test('with no sitting on this device the scope is every captured card with no identification', async ({ page }) => {
      const wire = await seed(page, { sittingOpen: false })
      await openReview(page)
      await expect(count(page, 'matched free')).toHaveText(/4\s+matched free/i)
      await expect(count(page, 'waiting for a paid look')).toHaveText(/3\s+waiting for a paid look/i)
      await expect(count(page, 'not (?:yet )?looked at(?: yet)?')).toHaveText(/3\s+not (?:yet )?looked at(?: yet)?/i)
      expect(new Set(wire.asked.at(-1)), 'the keys are the unidentified captured cards').toEqual(new Set(EVERY_OPEN.filter((key) => FATES[key] !== 'review')))
    })

    for (const [left, after] of [
      [3, ' Each now has its product.'],
      [0, ''],
    ] as const) {
      test(`Re-Check Every Waiting Card says which press prices what left Review, with ${left} gone`, async ({ page }) => {
        await seed(page)
        /* made on one day and written again on another: both are old enough to be said as a date */
        const dated = { created_at: '2025-01-05T12:00:00+00:00', updated_at: '2025-03-20T12:00:00+00:00' }
        const held = [
          { ...runRow({ run: '2026-09-25-box3-01', box: 3, box_name: 'Band box', ...dated }), left: 2 },
          { ...runRow({ run: '2026-09-25-box4-01', box: 4, box_name: 'Starter', ...dated }), left: 1 },
        ]
        await page.route(/\/queues\/refresh$/, (route) => {
          const write = (route.request().postDataJSON() as { write: boolean }).write
          const moved = write ? { left, runs: left === 0 ? [] : held } : {}
          return route.fulfill(json({ ok: true, exit_code: 0, wrote: write, console: 'what would change', ...moved }))
        })
        await openReview(page)
        await page.getByRole('button', { name: 'Re-Check Every Waiting Card' }).click()
        const recheck = page.getByRole('dialog', { name: 'Re-Check Every Waiting Card' })
        const steps = 'To price it, open Runs, open its run, open its Match step and press Fetch from TCGplayer.'
        await expect(recheck).toContainText(steps)
        await expect(recheck.getByRole('link'), 'before any write the sheet links no run').toHaveCount(0)
        const dots = await recheck.locator('.review-recheck-body .bn-eyebrow').evaluate((el) =>
          Array.from(el.children)
            .flatMap((child) => ['::before', '::after'].map((part) => getComputedStyle(child, part).content))
            .filter((content) => content !== 'none' && content !== 'normal'),
        )
        expect(dots, 'the eyebrow draws one separator between its two words').toHaveLength(1)
        await recheck.getByRole('button', { name: 'Apply the refresh' }).click()
        const toast = page.locator('.bn-toast', { hasText: 'The queues were re-checked' })
        if (left === 0) {
          await expect.soft(toast, 'no card moved, so the toast never says that cards left').not.toContainText(/has left Review/i)
          await expect.soft(toast.locator('.bn-toast-body'), 'the toast says that no card moved').toContainText(/\bno (waiting )?cards?\b|\bnothing\b|\bnone\b/i)
        } else {
          await expect(toast).toContainText(`Every card that could be placed has left Review.${after}`)
        }
        await expect(toast, 'the toast names no run').not.toContainText(/Band box|Starter/)
        if (left === 0) {
          await expect(toast).not.toContainText('Fetch from TCGplayer')
          await expect(recheck.getByRole('link')).toHaveCount(0)
          await expect(recheck, 'with no run link, the sheet still says the steps').toContainText(steps)
          return
        }
        await expect(recheck).toContainText(`To price them, open each of the ${held.length} runs below, open its Match step and press Fetch from TCGplayer.`)
        await expect.soft(recheck, 'the line above the links holds the steps alone').not.toContainText('To price it, open Runs')
        const links = recheck.getByRole('link')
        await expect(links).toHaveCount(2)
        await expect.soft(links.nth(0), 'the run is dated by when it was made').toContainText('Jan 5')
        await expect(links.nth(0)).toContainText('Band box')
        await expect(links.nth(0)).toContainText('2 cards')
        await expect(links.nth(0)).toHaveAttribute('href', '#/runs?run=2026-09-25-box3-01')
        await expect(links.nth(1)).toContainText('Starter')
        await expect(links.nth(1)).toContainText('1 card')
        const opened = page.waitForRequest(/\/pipeline\/runs\/2026-09-25-box4-01$/)
        await links.nth(1).click()
        await opened
        await expect(page.getByRole('dialog', { name: 'Runs', exact: true })).toBeVisible()
        await expect(page, 'the press opened the run over Review, without leaving it').toHaveURL(/#\/review$/)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog', { name: 'Runs', exact: true })).toHaveCount(0)
        await expect(links, 'the other run is still there to open').toHaveCount(2)

        /* closed and opened again: the last Re-Check's links are kept, over a fresh preview */
        await recheck.getByRole('button', { name: 'Close' }).click()
        await expect(recheck).toHaveCount(0)
        await page.getByRole('button', { name: 'Re-Check Every Waiting Card' }).click()
        await expect(recheck.getByRole('button', { name: 'Apply the refresh' })).toBeVisible()
        await expect(links, 'reopened, the sheet still links the runs of the cards that moved').toHaveCount(2)
        await expect.soft(recheck).not.toContainText('To price it, open Runs')
      })
    }

    test('Re-Check links tell two runs of one day apart and count a moved card that no run holds', async ({ page }) => {
      await seed(page)
      /* one box, one day, five hours apart, one card each; the other two moved cards are in no run */
      const at = (run: string, when: string) => ({ ...runRow({ run, box: 3, box_name: 'Band box', created_at: when, updated_at: when }), left: 1 })
      const first = [at('2025-01-05-box3-01', '2025-01-05T10:00:00+00:00'), at('2025-01-05-box3-02', '2025-01-05T15:00:00+00:00')]
      const second = [{ ...runRow({ run: '2025-01-06-box4-01', box: 4, box_name: 'Starter' }), left: 1 }]
      let writes = 0
      await page.route(/\/queues\/refresh$/, (route) => {
        const write = (route.request().postDataJSON() as { write: boolean }).write
        if (write) writes += 1
        const moved = !write ? {} : writes === 1 ? { left: 4, runs: first } : { left: 1, runs: writes === 2 ? second : [] }
        return route.fulfill(json({ ok: true, exit_code: 0, wrote: write, console: 'what would change', ...moved }))
      })
      await openReview(page)
      const open = page.getByRole('button', { name: 'Re-Check Every Waiting Card' })
      const recheck = page.getByRole('dialog', { name: 'Re-Check Every Waiting Card' })
      await open.click()
      await recheck.getByRole('button', { name: 'Apply the refresh' }).click()
      const links = recheck.getByRole('link')
      await expect(links).toHaveCount(2)
      const names = await links.allInnerTexts()
      expect.soft(names[0], 'two runs of one day read differently').not.toBe(names[1])
      for (const name of names) expect.soft(name, 'a run link says the hour').toMatch(/\b\d{1,2}(:\d{2})?\s?[ap]\.?m\b|\b\d{1,2}:\d{2}\b/i)
      await expect.soft(recheck, 'the sheet gives the total that moved, the cards in no run included').toContainText(/\b4 cards\b/)

      /* the next Re-Check's answer replaces the kept links */
      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await recheck.getByRole('button', { name: 'Apply the refresh' }).click()
      await expect(recheck.getByRole('link', { name: /Starter/ })).toHaveCount(1)
      await expect(links, 'the older links are gone').toHaveCount(1)
      await expect.soft(recheck, 'one moved card in one run').toContainText('To price it, open the run below, open its Match step')

      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await recheck.getByRole('button', { name: 'Apply the refresh' }).click()
      await expect.soft(recheck, 'one moved card that no run holds').toContainText('moved 1 card out of Review. It is in no run.')
    })

    test('a Re-Check link names a run over several boxes as Past Runs does, never No box', async ({ page }) => {
      await seed(page)
      /* A run over several boxes has no one box: the server sends how many and (INTERFACE ASSUMED) their names. */
      const held = [{ ...runRow({ run: '2026-09-25-multi-01', scope: null }), box: null, box_name: null, boxes: 4, box_names: ['WB1 R2', 'WB2 R1', 'WB3 R4', 'WB4 R1'], left: 2 }]
      await page.route(/\/queues\/refresh$/, (route) => {
        const write = (route.request().postDataJSON() as { write: boolean }).write
        return route.fulfill(json({ ok: true, exit_code: 0, wrote: write, console: 'what would change', ...(write ? { left: 2, runs: held } : {}) }))
      })
      await openReview(page)
      await page.getByRole('button', { name: 'Re-Check Every Waiting Card' }).click()
      const recheck = page.getByRole('dialog', { name: 'Re-Check Every Waiting Card' })
      await recheck.getByRole('button', { name: 'Apply the refresh' }).click()
      const link = recheck.getByRole('link')
      await expect(link).toHaveCount(1)
      await expect(link).toContainText('WB1 R2 and 3 More Boxes')
      await expect(link).not.toContainText(/No box/i)
    })

    test('over a lost price file, Re-Check says how many cards stay in Review and offers Try Again', async ({ page }) => {
      await seed(page)
      const message = 'prices.json is missing. If your backup holds it, make restore puts it back, or run prices defaults --write.'
      const lost = { ok: false, exit_code: 1, wrote: false, console: 'THE PRINTED LOG', lost: { held: 6, message } }
      const sent: boolean[] = []
      /* the file goes missing after the first preview: the write and every later press are refused */
      await page.route(/\/queues\/refresh$/, (route) => {
        sent.push((route.request().postDataJSON() as { write: boolean }).write)
        return route.fulfill(json(sent.length === 1 ? { ok: true, exit_code: 0, wrote: false, console: 'what would change' } : lost))
      })
      await openReview(page)
      await page.getByRole('button', { name: 'Re-Check Every Waiting Card' }).click()
      const recheck = page.getByRole('dialog', { name: 'Re-Check Every Waiting Card' })
      await expect.soft(recheck, 'the opening sentence does not promise that a placed card always leaves').toContainText('unless something it needs is missing')
      await recheck.getByRole('button', { name: 'Apply the refresh' }).click()
      const notice = recheck.locator('.bn-notice').filter({ hasText: '6 cards could be settled and stay in Review' })
      await expect(notice, 'the sheet itself says how many cards could be settled and stay').toBeVisible()
      await expect.soft(notice, 'and what happened to the price file, in plain words').toContainText('The file with your typed prices and the cards you keep off TCGplayer is missing')
      await expect.soft(notice, 'it says what to do with what this sheet offers').toContainText('Put it back from a copy, then try again.')
      await expect.soft(notice, 'it names no default settings, which this sheet has no press for').not.toContainText('Default settings')
      await expect.soft(recheck.getByText('The re-check refused'), 'the generic refusal is not drawn beside it').toHaveCount(0)
      await expect.soft(recheck.getByText('THE PRINTED LOG').filter({ visible: true }), 'the printed log is not drawn').toHaveCount(0)
      await expect.soft(recheck.getByRole('button', { name: 'Apply the refresh' }), 'a refused write offers no second Apply').toHaveCount(0)
      await expect.soft(recheck.getByText(message), 'the command and file names wait behind the disclosure').toBeHidden()
      await notice.locator('summary', { hasText: 'What the server said' }).click()
      await expect.soft(notice.getByText(message), 'the server text is one press away').toBeVisible()
      await notice.getByRole('button', { name: 'Try Again' }).click()
      await expect.poll(() => sent, 'Try Again asks for a preview, never a write').toEqual([false, true, false])
    })

    test('with no export for a game, Re-Check says how many cards stay in Review and links their runs', async ({ page }) => {
      await seed(page)
      const runs = [
        { ...runRow({ run: '2026-09-25-box3-01', box: 3, box_name: 'Band box' }), game_display: 'Pokémon', left: 20 },
        { ...runRow({ run: '2026-09-25-box4-01', box: 4, box_name: 'Starter' }), game_display: 'Riftbound', left: 15 },
      ]
      /* one card, in no run and then in one: the sentences speak of one */
      const one = (held: typeof runs) => ({ ok: false, exit_code: 1, wrote: false, console: 'ONE CARD', no_export: { total: 1, runs: held, stopped: true } })
      const answers = [
        { ok: true, exit_code: 0, wrote: false, console: 'THE PRINTED PREVIEW', no_export: { total: 37, runs, stopped: false } },
        { ok: false, exit_code: 1, wrote: false, console: 'THE STOPPED LOG', no_export: { total: 37, runs, stopped: true } },
        { ok: false, exit_code: 1, wrote: false, console: 'ANOTHER REFUSAL', no_export: { total: 37, runs, stopped: false } },
        one([]),
        one([{ ...runs[0]!, left: 1 }]),
        /* two runs of one game, each for its own sets */
        { ok: false, exit_code: 1, wrote: false, console: 'ONE GAME', no_export: { total: 37, runs: runs.map((row) => ({ ...row, game_display: 'Pokémon' })), stopped: true } },
        /* some of the cards sit in other runs than the linked ones */
        { ok: false, exit_code: 1, wrote: false, console: 'OTHER RUNS', no_export: { total: 37, runs, stopped: true, again: true, games: ['Pokémon', 'Riftbound'] } },
        /* one run that holds cards of two games, then no run at all */
        { ok: false, exit_code: 1, wrote: false, console: 'MIXED RUN', no_export: { total: 37, runs: [{ ...runs[0]!, game_display: 'Pokémon and Riftbound', left: 37 }], stopped: true, again: false, games: ['Pokémon', 'Riftbound'] } },
        { ok: false, exit_code: 1, wrote: false, console: 'NO RUN', no_export: { total: 37, runs: [], stopped: true, again: false, games: ['Pokémon', 'Riftbound'] } },
      ]
      let asked = 0
      await page.route(/\/queues\/refresh$/, (route) => route.fulfill(json(answers[Math.min(asked++, answers.length - 1)])))
      await openReview(page)
      const open = page.getByRole('button', { name: 'Re-Check Every Waiting Card' })
      const recheck = page.getByRole('dialog', { name: 'Re-Check Every Waiting Card' })
      const notice = recheck.locator('.bn-notice').filter({ hasText: '37 cards stay in Review' })
      const links = recheck.getByRole('link')

      await open.click()
      await expect(notice, 'the sheet itself says how many cards have no export and stay').toBeVisible()
      await expect.soft(recheck.locator('.review-recheck-says'), 'the lead says that every saved list is read').toContainText('every waiting card against every saved Product List.')
      await expect.soft(recheck, 'the sheet has one name for that list').not.toContainText(/card list|current export/i)
      await expect.soft(notice, 'and what to press').toContainText(`open each of the ${runs.length} runs below, open its Match step and press Fetch from TCGplayer.`)
      await expect.soft(notice, 'the cards that no run holds are counted').toContainText('2 of them are in no run.')
      await expect.soft(links, 'each run that holds those cards is linked').toHaveCount(2)
      await expect.soft(links.nth(0)).toHaveAttribute('href', '#/runs?run=2026-09-25-box3-01')
      await expect.soft(links.nth(0)).toContainText('20 cards')
      await expect.soft(links.nth(0), 'a link names the game it fetches for').toContainText('Pokémon, 20 cards')
      await expect.soft(links.nth(1), 'a link names the game it fetches for').toContainText('Riftbound, 15 cards')
      await expect.soft(notice, 'two games are said as two').toContainText('no TCGplayer Product List for their games, so it could not check them. To get them,')
      await expect.soft(notice, 'no second re-check is asked for unless a card sits in another run').not.toContainText('re-check again')
      await revealServerSaid(recheck)
      await expect.soft(recheck.getByText('THE PRINTED PREVIEW'), 'a pass that ran still prints its preview').toBeVisible()

      /* no export at all can be read: the command stops, and the notice says it all */
      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await expect(notice.getByRole('button', { name: 'Try Again' })).toBeVisible()
      await expect.soft(recheck.getByText('The re-check refused'), 'no generic refusal beside a notice that explains it').toHaveCount(0)
      await expect.soft(recheck.getByText('THE STOPPED LOG').filter({ visible: true }), 'its printed log waits behind the disclosure').toHaveCount(0)
      await notice.locator('summary', { hasText: 'What the server said' }).click()
      await expect.soft(notice.getByText('THE STOPPED LOG')).toBeVisible()

      /* a refusal for another reason still says that it refused */
      await notice.getByRole('button', { name: 'Try Again' }).click()
      await expect(recheck.getByText('The re-check refused'), 'another refusal is still said').toBeVisible()
      await revealServerSaid(recheck)
      await expect.soft(recheck.getByText('ANOTHER REFUSAL'), 'with what it printed').toBeVisible()

      const single = recheck.locator('.bn-notice').filter({ hasText: '1 card stays in Review' })
      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await expect.soft(single, 'one card in no run').toContainText(
        'Product List for its game, so it could not check it. To get one, open Runs, open a run of its game, open its Match step and press Fetch from TCGplayer. It is in no run.',
      )
      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await expect.soft(single, 'one card in one run').toContainText('To get one, open the run below, open its Match step')

      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await expect.soft(notice, 'two runs of one game are said as one game').toContainText(
        `Product List for their game, so it could not check them. To get them, open each of the ${runs.length} runs below`,
      )

      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await expect.soft(notice, 'cards in other runs need a second re-check').toContainText(
        'press Fetch from TCGplayer. Then re-check again, because some of these cards are in other runs.',
      )

      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await expect.soft(notice, 'one run of two games is said as two games').toContainText(
        'Product List for their games, so it could not check them. To get one, open the run below',
      )
      await expect.soft(links).toHaveCount(1)
      await expect.soft(notice, 'its cards are its own, so one re-check prices them').not.toContainText('re-check again')

      await recheck.getByRole('button', { name: 'Close' }).click()
      await open.click()
      await expect.soft(notice, 'with no run to link, both games are still said').toContainText(
        'To get one, open Runs, open a run of their games, open its Match step',
      )
    })

    test('the health line says matching now while a worker runs', async ({ page }) => {
      await seed(page, { running: true })
      await openReview(page)
      await expect(health(page)).toHaveText(/matching now/i)
    })

    test('the health line says needs setup when blocked', async ({ page }) => {
      await seed(page, { blocked: 'runtime_missing' })
      await openReview(page)
      await expect(health(page)).toHaveText(/needs setup/i)
    })

    test('the health line says needs setup when the model is missing', async ({ page }) => {
      await seed(page)
      await page.route(/\/pipeline\/match$/, (route) =>
        route.fulfill(json({ model_present: false, model_ok: false, model_bytes: 0, index_present: false, ready: false })),
      )
      await openReview(page)
      await expect(health(page)).toHaveText(/needs setup/i)
    })

    test('the health line says how many were set aside', async ({ page }) => {
      await seed(page, { aside: 3 })
      await openReview(page)
      await expect(health(page)).toHaveText(/3 set aside/i)
    })

    test('after a press with the sitting open, the band reads again and does not offer the same cards twice', async ({ page }) => {
      const wire = await seed(page)
      wire.onSpend = () => {
        wire.fates['3/4'] = 'done'
        wire.fates['3/5'] = 'done'
      }
      await openReview(page)
      await expect(press(page)).toContainText(/Read the 2 left/i)
      await press(page).click()
      await expect.poll(() => wire.spends.length).toBe(1)
      const reads = wire.asked.length
      await expect.poll(() => wire.asked.length, { timeout: 6_000 }).toBeGreaterThan(reads) // keep: one poll tick, never the 20s idle one
      await expect(press(page)).toHaveCount(0)
    })

    test('a card with an open review row counts only in waiting for you, never also in matched free', async ({ page }) => {
      await seed(page, { alsoReview: ['3/1'] })
      await openReview(page)
      await expect(count(page, 'waiting for you')).toHaveText(/3\s+waiting for you/i)
      await expect(count(page, 'matched free')).toHaveText(/2\s+matched free/i)
    })

    test('the health line shows set aside beside matching now', async ({ page }) => {
      await seed(page, { running: true, aside: 2 })
      await openReview(page)
      await expect(health(page)).toHaveText(/matching now/i)
      await expect(health(page)).toHaveText(/2 set aside/i)
    })

    test('the health line names the cards that need a set named', async ({ page }) => {
      await seed(page, { unhinted: 2 })
      await openReview(page)
      await expect(health(page)).toHaveText(/2 need a set named/i)
    })

    test('a carried scope wins over the open sitting', async ({ page }) => {
      const carried = ['3/2', '3/3', '3/4']
      await page.addInitScript((keys) => window.sessionStorage.setItem('banchi.run-scope', JSON.stringify({ keys })), carried)
      const wire = await seed(page)
      await openReview(page)
      await expect(count(page, 'matched free')).toHaveText(/2\s+matched free/i)
      expect(wire.asked.at(-1), 'the band reads the handed-off cards, not the sitting').toEqual(carried)
    })

    test('the band names no mechanism', async ({ page }) => {
      for (const over of [{ running: true }, { blocked: 'runtime_missing' as const }, { aside: 2 }]) {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await seed(page, over)
        await openReview(page)
        await expect(band(page)).toBeVisible()
        const said = await band(page).innerText()
        expect(said, 'the band is empty').not.toBe('')
        expect(said).not.toMatch(/\b(runs?|readers?|models?|sweep|marqo|haiku|engine|pipeline)\b/i)
      }
    })
  })
})

/* ------------------------------------------------------- the lookahead chip, never clipped */

/* PR #694 shrank the photograph by the summary band's height, and at 820 the "Next" chip on it
   then clipped its own price ("no market pric"). No word in the chip may be cut by its own box,
   the chip stays inside the photograph, and its height is one number whether the next card's
   name is short or long (nothing on screen moves unless the person moved it). The name span ellipsizes by design and is exempt from the clip check. */
const nextOf = (name: string): Entry[] => [
  entry(14, 'set_ambiguous', '84.50', [candidate(0, '84.50'), candidate(1, '114.08')]),
  { ...entry(2, 'set_ambiguous', null, [candidate(0, '41.00')]), read: { name, number: '014/132', set: 'ME01' } },
]

for (const width of [820, 1440]) {
  test(`the next-card chip is not clipped and keeps one height at ${width} wide, light`, async ({ page }) => {
    await page.addInitScript(() => {
      // eslint-disable-next-line no-restricted-syntax -- SEEDING THE VERY KEY UNDER TEST (the theme); the same disable themes.spec.ts carries.
      window.localStorage.setItem('banchi.theme', 'light')
    })
    const heights: number[] = []
    for (const name of ['Mew', 'Snorlax, Sleeping Giant']) {
      await open(page, nextOf(name)) // a later route for /queues wins over the earlier one
      await setViewport(page, { width, height: DESK.height })
      await settleFonts(page)
      await settleEnter(page)
      const chip = page.locator('.review-next')
      await expect(chip).toContainText('no market price')
      const read = await chip.evaluate((el) => {
        const photo = el.parentElement!.querySelector('.review-frame')!.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const kids = [el, ...Array.from(el.children)] as HTMLElement[]
        return {
          clipped: kids.filter((k) => !k.classList.contains('review-next-name') && k.scrollWidth > k.clientWidth).map((k) => `${k.className}: ${k.scrollWidth}>${k.clientWidth}`),
          inside: box.left >= photo.left && box.right <= photo.right && box.top >= photo.top && box.bottom <= photo.bottom,
          height: box.height,
          nameWidth: el.querySelector('.review-next-name')!.getBoundingClientRect().width,
        }
      })
      expect(read.clipped, `${name}: text cut by its own box`).toEqual([])
      expect(read.inside, `${name}: chip box leaves the photograph`).toBe(true)
      /* The chip exists to say WHICH card is next: at 820 the name keeps room to be read (it may end in an ellipsis). */
      if (width === 820) expect(read.nameWidth, `${name}: the name collapses`).toBeGreaterThanOrEqual(60)
      heights.push(read.height)
    }
    expect(heights[1], 'chip height changes with its text').toBe(heights[0])
  })
}

/* ------------------------------------------------------------ the band sheets (identify-engine-pick.md section 10) */

test.describe('the Review band sheets', () => {
  /* THE BAND'S SHEETS, ASSERTED (`docs/specs/identify-engine-pick.md`, section 10; checks 9 to 14 and 16 to 19).
   * These cases are written RED against the band as it stands (four plain `div` figures) and go green when the sheets are built.
   *
   * WHAT THE BUILDER MUST ADD, NAMED SO THE FIXTURE AND THE CODE AGREE (the spec fixes the behaviour, not the markup):
   *   - the three counts (matched free, waiting for a paid look, not yet looked at) are each ONE real `button` inside
   *     `.review-band-count`, named "<n> <label>". "Waiting for you" stays a `div`. The "N need a set named" part of
   *     `.review-band-health` is a `button` of its own, shown only above 0.
   *   - a press opens the kit's `Sheet`: `role="dialog"` named by the count's own words ("2 waiting for a paid look").
   *   - inside it every group is `role="group"` named by its group title (the paid sheet: 10.3's titles; the matched sheet: the
   *     set; the not-yet-looked-at and set-named sheets: the box name). A group holds a list, one `li` per card. A row's press
   *     is a link or a button inside its `li`. A group's first 50 rows show, then a button "Show 50 more".
   *   - "The count has moved" is text in the dialog, with a button "Show it again". "Back to Capture" is a button in the dialog
   *     on an empty sheet.
   *   - `GET /pipeline/match/sweep?keys=<csv>&detail=paid|unread|matched|unhinted` adds `cards`, one row per card of that count:
   *     `{key, box_name, index, cid, code, candidates:[{name, set, number}]}`; a matched row adds `name, set, number, accept`.
   *     The same shape the harness cases (`harness/tests/t7/engine_sweep.py`) assume.
   *   Not asserted here, on purpose: the card panel opening on Inventory (the deep link's own specs hold it), and a claims write
   *   moving a card out of a sheet (checks 15 and 21, proved over the real route in the harness). */


  const SIZES = [
    { width: 1440, height: 900 },
    { width: 820, height: 1000 },
  ] as const

  type Fate = 'matched' | 'paid' | 'unread' | 'review' | 'done' | 'unhinted' | 'unadopted' | 'aside'
  type Why = { code: string | null; candidates?: { name: string; set: string; number: string }[] }

  const keyOf = (n: number): string => `3/${n}`
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

  const FATES: Record<string, Fate> = {
    '3/1': 'matched', '3/2': 'matched', '3/3': 'matched',
    '3/4': 'paid', '3/5': 'paid',
    '3/6': 'unread', '3/7': 'unread',
    '3/8': 'review', '3/9': 'review',
    '3/10': 'done',
  }
  const WHY: Record<string, Why> = {
    '3/4': { code: 'margin_too_small' },
    '3/5': { code: 'lookalike_guard' },
  }
  const CANDIDATES = [
    { name: 'Snorlax', set: 'Mega Evolution', number: '051' },
    { name: 'Snorlax', set: 'Paldea Evolved', number: '143' },
  ]

  type Wire = {
    fates: Record<string, Fate>
    why: Record<string, Why>
    /** the sitting's keys, in order */
    sitting: string[]
    /** box names by box number */
    boxes: Record<number, string>
    asked: string[][]
    details: string[]
    hold: Promise<void> | null
    on: boolean
    running: boolean
    blocked: null | 'runtime_missing'
    /** the game of a not-filed card, as `[id, name on screen]`; Pokemon where none is given */
    games: Record<string, [string, string]>
    /** the games whose whole list was downloaded today: `list_here` on each of their not-filed rows */
    listsHere: string[]
  }

  function reviewEntry(key: string) {
    const [box, index] = key.split('/').map(Number) as [number, number]
    return {
      position: `Box ${box}, Section 1, Card ${index}`, box, index, label: `Box ${box}, Section 1, Card ${index}`,
      photo: `photos/${box}/${index}.jpg`, read: { name: 'Snorlax', number: '051', printed_total: '132', set_hint: 'ME01' },
      confidence: null, reason: 'no_catalog_row', candidates: [], first_seen: '2026-09-01T12:00:00+00:00', market: null, cleared_by_human: false,
    }
  }

  function sittingCard(key: string) {
    const [box, index] = key.split('/').map(Number) as [number, number]
    return {
      box, index, key, label: `Box ${box}, Section 1, Card ${index}`, section: 1, card: index, new_box: index === 1, created: true,
      photo: `/tmp/${key.replace('/', '-')}.jpg`, capture_id: null, place: { box_total: index }, captured_at: '2026-09-25T12:00:00+00:00',
      set_hint: null, metadata_finish: null, game: 'pokemon', state: 'captured',
    }
  }

  /** A card name shaped as the server mints it (64 hex), so the screen builds a photo address from it. */
  const cidOf = (box: number, index: number) => `${box}${String(index).padStart(3, '0')}`.padStart(64, 'a')

  async function seed(page: Page, over: Partial<Wire> = {}): Promise<Wire> {
    const wire: Wire = { fates: { ...FATES }, why: { ...WHY }, sitting: Object.keys(FATES), boxes: { 3: 'Band box', 4: 'Starter' }, asked: [], details: [], hold: null, on: true, running: false, blocked: null, games: {}, listsHere: [], ...over }
    const keysOf = (fate: Fate, keys: string[]) => keys.filter((key) => wire.fates[key] === fate)
    const rowOf = (key: string, fate: Fate) => {
      const [box, index] = key.split('/').map(Number) as [number, number]
      const why = wire.why[key]
      /* A card number that is not the slot, so no screen can pass the slot off as one. */
      const place = { section: 2, card: index + 40 }
      const base = { key, box_name: wire.boxes[box] ?? `Box ${box}`, index, cid: cidOf(box, index), ...place, place }
      if (fate === 'paid') return { ...base, code: why?.code ?? null, candidates: why?.candidates ?? (why?.code ? CANDIDATES : []) }
      if (fate === 'matched' || fate === 'unadopted') {
        const said = { ...base, name: 'Snorlax', set: 'Mega Evolution', number: '051', accept: 'baseline' }
        const [game_id, game] = wire.games[key] ?? ['pokemon', 'Pokémon']
        return fate === 'unadopted' ? { ...said, game, game_id, list_here: wire.listsHere.includes(game_id) } : said
      }
      /* the first card has no product and a kept cause; any other keeps its product */
      if (fate === 'aside') return index === 1
        ? { ...base, name: '', set: '', number: '', has_product: false, cause: 'ValueError: bad claim' }
        : { ...base, name: 'Snorlax', set: 'Mega Evolution', number: '051', has_product: true, cause: '' }
      return base
    }
    await page.route(/\/capture\/sitting$/, (route) =>
      route.fulfill(json({ open: true, gap_minutes: 30, cards: wire.sitting.map(sittingCard) })),
    )
    await page.route(/\/boxes$/, (route) =>
      route.fulfill(json({ boxes: [{ box: 3, bid: 13, name: 'Band box', sections: [1], state: 'open', capacity: null, fill: 14, next_index: 15, cards: 14, sold: 0, retired: 0, listed: 0, on_hand: 14, sections_detail: [{ section: 1, start: 1, end: null, count: 14, name: null, div: '1' }], layout_token: 't' }] })),
    )
    await page.route(/\/status$/, (route) =>
      route.fulfill(json({ captures_root: 'captures', store: 'inventory/store.sqlite', store_exists: true, cards: 14, states: { captured: 8 }, queues: { review: 3, parked: 0 }, next_index: { '3': 15 } })),
    )
    await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, async (route) => {
      const params = new URL(route.request().url()).searchParams
      const asked = params.get('keys')
      if (asked === null) return route.fulfill(json({ on: wire.on, running: wire.running, blocked: wire.blocked, aside: 0, matched: 500 }))
      const keys = asked.match(/[^,]+/g) ?? []
      const detail = params.get('detail')
      if (detail === null) {
        wire.asked.push(keys)
        if (wire.hold !== null) await wire.hold
      } else wire.details.push(detail)
      const body: Record<string, unknown> = {
        on: wire.on, running: wire.on && wire.running, worker: wire.running, blocked: wire.blocked, aside: keysOf('aside', keys).length,
        matched_here: keysOf('matched', keys).length, matched_keys: keysOf('matched', keys),
        paid: keysOf('paid', keys).length, paid_keys: keysOf('paid', keys),
        unread: keysOf('unread', keys).length, unhinted: keysOf('unhinted', keys).length,
        unadopted: keysOf('unadopted', keys).length,
      }
      if (detail !== null) {
        const fate = detail as Fate
        body.cards = keysOf(fate, keys).map((key) => rowOf(key, fate))
      }
      return route.fulfill(json(body))
    })
    await page.route(/\/queues$/, (route) =>
      route.fulfill(json({ review: Object.keys(wire.fates).filter((key) => wire.fates[key] === 'review').map(reviewEntry), parked: [] })),
    )
    await page.route(/\/pipeline\/waiting$/, (route) => route.fulfill(json({ keys: [], claimed: 0 })))
    await page.route(/\/pipeline\/runs$/, (route) => route.fulfill(json({ runs: [runRow({ counts: { cards_in: 30 }, photographed: 10, usage: { cost_usd: 0.3 } })] })))
    await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAAAAACw=', 'base64') }))
    return wire
  }

  const band = (page: Page): Locator => page.locator('.review-band')
  const count = (page: Page, label: string): Locator => band(page).locator('.review-band-count').filter({ hasText: new RegExp(label, 'i') })
  const countButton = (page: Page, name: RegExp): Locator => band(page).getByRole('button', { name })
  /** Press a count, saying so as an assertion when it is not a button yet. */
  async function openCount(page: Page, name: RegExp): Promise<void> {
    const button = countButton(page, name)
    await expect(button, ` is a button`).toBeVisible()
    await button.click()
  }
  const sheet = (page: Page): Locator => page.getByRole('dialog')

  async function openReview(page: Page): Promise<void> {
    await page.goto('/#/review')
    await expect(page.locator('main.review')).toBeVisible()
    await settleFonts(page)
  }

  /** Every case starts from the band loaded: the counts have answered. */
  async function loaded(page: Page): Promise<void> {
    await expect(count(page, 'matched free')).toContainText(/\d/)
    await expect(count(page, 'waiting for you')).toContainText(/\d/)
  }

  test.beforeEach(async ({ page }) => stubStore(page))

  /* The row's section and card are what `_sweep_rows` must send (`check_read_sweep_rows_name_section_and_card`). */
  test('a sheet row says a card’s place as Section and Card, never as a slot', async ({ page }) => {
    await seed(page)
    await openReview(page)
    await loaded(page)
    await openCount(page, /not (?:yet )?looked at(?: yet)?$/i)
    const rows = sheet(page).locator('.rbs-row')
    await expect(rows, 'the sheet lists both cards (control)').toHaveCount(2)
    const row = rows.first()
    await expect(row).toContainText('Band box')
    await expect.soft(row, 'the place is said as a slot').not.toContainText(/\bslot\b/i)
    await expect.soft(row, 'the place names no section').toContainText('Section 2')
    await expect.soft(row, 'the place names no card number').toContainText('Card 46')
  })

  for (const size of SIZES) {
    test.describe(`${size.width}`, () => {
      test.beforeEach(async ({ page }) => setViewport(page, size))

      test('10. matched free, waiting for a paid look and not yet looked at are each a button that names its count and holds its size', async ({ page }) => {
        let release: () => void = () => undefined
        await seed(page, { hold: new Promise<void>((done) => (release = done)) })
        await openReview(page)
        const names = [/^3 matched free$/i, /^2 waiting for a paid look$/i, /^2 not (?:yet )?looked at(?: yet)?$/i]
        const labels = ['matched free', 'waiting for a paid look', 'not (?:yet )?looked at(?: yet)?']
        const before = await Promise.all(labels.map((label) => count(page, label).boundingBox()))
        for (const label of labels) {
          await expect(count(page, label).getByRole('button'), `${label} is a button while the band loads`).toBeDisabled()
        }
        release()
        await loaded(page)
        for (const [at, name] of names.entries()) {
          const button = countButton(page, name)
          await expect(button).toBeEnabled()
          await expect(button).toHaveAttribute('aria-haspopup', 'dialog')
          await expect(button).toHaveAttribute('aria-expanded', 'false')
          const after = await count(page, labels[at]!).boundingBox()
          expect(after, `${labels[at]} changed size when its figure arrived`).toEqual(before[at])
          expect(after!.height, 'a thumb press is 40px or more').toBeGreaterThanOrEqual(40)
          await button.focus()
          await page.keyboard.press('Shift+Tab')
          await page.keyboard.press('Tab')
          const ring = await button.evaluate((el) => {
            const style = getComputedStyle(el)
            return { focusVisible: el.matches(':focus-visible'), outline: style.outlineStyle, shadow: style.boxShadow }
          })
          expect(ring.focusVisible, `${labels[at]} takes keyboard focus`).toBe(true)
          expect(ring.outline !== 'none' || ring.shadow !== 'none', `${labels[at]} shows a focus ring`).toBe(true)
        }
      })

      test('11. Enter and Space open the sheet, Escape closes it, and focus returns to the same count', async ({ page }) => {
        await seed(page)
        await openReview(page)
        await loaded(page)
        for (const key of ['Enter', 'Space']) {
          const button = countButton(page, /waiting for a paid look$/i)
          await expect(button).toBeVisible()
          await button.focus()
          await page.keyboard.press(key)
          await expect(sheet(page)).toBeVisible()
          await expect(sheet(page)).toHaveAccessibleName(/^2 waiting for a paid look$/i)
          await expect(button).toHaveAttribute('aria-expanded', 'true')
          await page.keyboard.press('Escape')
          await expect(sheet(page)).toHaveCount(0)
          await expect(button, `focus returns to the count after ${key}`).toBeFocused()
        }
      })

      test('12. the paid sheet groups by reason, largest first, shows two candidates with the box, section and card, and pages a group at 50', async ({ page }) => {
        const fates: Record<string, Fate> = {}
        const why: Record<string, Why> = {}
        const sitting: string[] = []
        for (let n = 1; n <= 64; n += 1) {
          const key = keyOf(n)
          sitting.push(key)
          fates[key] = 'paid'
          why[key] = n <= 60 ? { code: 'margin_too_small' } : n <= 63 ? { code: 'match_too_weak' } : { code: 'lookalike_guard' }
        }
        await seed(page, { fates, why, sitting })
        await openReview(page)
        await loaded(page)
        await openCount(page, /waiting for a paid look$/i)
        await expect(sheet(page)).toHaveAccessibleName(/^64 waiting for a paid look$/i)
        const groups = sheet(page).getByRole('group')
        await expect(groups).toHaveCount(3)
        await expect(groups.nth(0)).toHaveAccessibleName('Two printings too close to call')
        await expect(groups.nth(1)).toHaveAccessibleName('A weak match')
        await expect(groups.nth(2)).toHaveAccessibleName('A look-alike with no photo of its own')
        await expect(groups.nth(0).getByRole('listitem')).toHaveCount(50)
        await groups.nth(0).getByRole('button', { name: 'Show 50 More', exact: true }).click()
        await expect(groups.nth(0).getByRole('listitem')).toHaveCount(60)
        await expect(groups.nth(0).getByRole('button', { name: /Show .* more/i })).toHaveCount(0)
        const first = groups.nth(0).getByRole('listitem').first()
        await expect(first).toContainText('Band box, Section 2, Card 41')
        await expect(first).toContainText('Snorlax')
        await expect(first).toContainText('Mega Evolution')
        await expect(first).toContainText('Paldea Evolved')
        await expect(first.locator('img')).toHaveCount(1)
      })

      test('13. a row press goes to the card on Inventory, and a group with no free fix shows no pointer line', async ({ page }) => {
        await seed(page)
        await openReview(page)
        await loaded(page)
        await openCount(page, /waiting for a paid look$/i)
        const lookalike = sheet(page).getByRole('group', { name: 'A look-alike with no photo of its own' })
        await expect(lookalike).toBeVisible()
        await expect(lookalike, 'no pointer line when there is no free fix').not.toContainText(/Name the|Shoot the card|Correct the set|Prepare matching/)
        const margin = sheet(page).getByRole('group', { name: 'Two printings too close to call' })
        await expect(margin).toContainText('Name the rarity on the card. A claim settles the printing.')
        const row = margin.getByRole('listitem').first()
        await row.getByRole('link').or(row.getByRole('button')).first().click()
        await expect(page).toHaveURL(new RegExp(`#\\/inventory\\?box=3&card=${cidOf(3, 4)}`))
      })

      test('14. the sheet holds its rows while the count moves behind it, says so, and reads once on "Show it again"', async ({ page }) => {
        const wire = await seed(page)
        await openReview(page)
        await loaded(page)
        await openCount(page, /waiting for a paid look$/i)
        await expect(sheet(page).getByRole('listitem')).toHaveCount(2)
        wire.fates['3/6'] = 'paid'
        wire.why['3/6'] = { code: 'match_too_weak' }
        await expect(sheet(page)).toContainText('The count has moved', { timeout: 8_000 }) // keep: waits one 3s poll tick
        await expect(sheet(page), 'the title follows the live count, the rows do not').toHaveAccessibleName(/^3 waiting for a paid look$/i)
        await expect(sheet(page).getByRole('listitem'), 'the rows did not move under the person').toHaveCount(2)
        const reads = wire.details.length
        await sheet(page).getByRole('button', { name: 'Show it again' }).click()
        await expect(sheet(page).getByRole('listitem')).toHaveCount(3)
        await expect(sheet(page)).not.toContainText('The count has moved')
        expect(wire.details.length - reads, 'one read, no more').toBe(1)
      })

      test('16. waiting for you is a plain figure: not a button, no popup, opens nothing', async ({ page }) => {
        await seed(page)
        await openReview(page)
        await loaded(page)
        const you = count(page, 'waiting for you')
        await expect(you).toHaveText(/2\s+waiting for you/i)
        await expect(you.getByRole('button')).toHaveCount(0)
        await expect(you.locator('[aria-haspopup], [role="button"], button, a')).toHaveCount(0)
        await you.click()
        await expect(sheet(page)).toHaveCount(0)
      })

      test('18. the set-named line is a button only above 0, opens its sheet, and returns focus to the line', async ({ page }) => {
        const wire = await seed(page)
        await openReview(page)
        await loaded(page)
        await expect(band(page).getByRole('button', { name: /need a set named|needs a set named/i }), 'no line at 0').toHaveCount(0)
        wire.fates['3/10'] = 'unhinted'
        wire.fates['3/9'] = 'unhinted'
        const line = band(page).locator('.review-band-health').getByRole('button', { name: /^2 need a set named$/i })
        await expect(line).toBeVisible({ timeout: 8_000 }) // keep: waits one 3s poll tick
        await line.focus()
        await page.keyboard.press('Enter')
        await expect(sheet(page)).toHaveAccessibleName(/^2 need a set named$/i)
        await page.keyboard.press('Escape')
        await expect(sheet(page)).toHaveCount(0)
        await expect(line).toBeFocused()
      })

      for (const [on, needs, next] of [
        [true, '', 'The free reader then files each card by itself.'],
        [false, ', and the free reader on', 'Turn on the free reader (Background Match, under Rig on Capture) to file each card.'],
      ] as const) {
        test(`22. the not-filed sheet lists its cards and says what files them, with the reader ${on ? 'on' : 'off'}`, async ({ page }) => {
          await seed(page, { on, fates: { '3/1': 'unadopted', '3/2': 'unadopted', '3/3': 'matched' }, sitting: ['3/1', '3/2', '3/3'], why: {} })
          await openReview(page)
          await loaded(page)
          await openCount(page, /2 matched but not filed$/i)
          await expect(sheet(page)).toHaveAccessibleName(/^2 matched but not filed$/i)
          await expect(sheet(page).getByRole('listitem')).toHaveCount(2)
          await expect(sheet(page).getByRole('listitem').first()).toContainText('Snorlax')
          await expect(sheet(page).getByRole('group'), 'the group names the game that needs a price list').toHaveAccessibleName('Mega Evolution (Pokémon)')
          await expect(sheet(page).locator('.rbs-pointer')).toHaveText(
            `Each needs a TCGplayer price list of its whole game${needs}. Fetch a game’s list below if it is not here yet. ${next} If the set named on a card is wrong, press its row to correct it.`,
          )
          await expect(sheet(page).getByRole('button', { name: 'Fetch Pokémon Price List', exact: true })).toBeEnabled()
        })
      }

      /* the not-filed sheet's own press: two Pokemon cards and one Riftbound card wait for a price list */
      /* built for each case: a case moves a card out of the fates it was given */
      const waitingForLists = () => ({
        fates: { '3/1': 'unadopted', '3/2': 'unadopted', '3/3': 'unadopted' } as Record<string, Fate>,
        games: { '3/3': ['riftbound', 'Riftbound'] } as Record<string, [string, string]>,
        sitting: ['3/1', '3/2', '3/3'],
        why: {},
      })

      test('the not-filed sheet fetches one price list per game, says when it was not fetched, and reads the cards again', async ({ page }) => {
        const wire = await seed(page, waitingForLists())
        const sent: string[] = []
        const refusal = (status: number, code: string, message: string) => ({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) })
        await page.route(/\/pipeline\/games\/[^/]+\/export$/, (route) => {
          sent.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`)
          if (sent.length === 1) return route.fulfill(refusal(502, 'tcg_export_rejected', 'TCGplayer refused that download.'))
          if (sent.length === 2) return route.abort()
          if (sent.length === 3) return route.fulfill(refusal(502, 'tcg_session_expired', 'The sign-in has expired.'))
          wire.fates['3/1'] = 'matched'
          return route.fulfill(json({ ok: true, game: 'pokemon', rows: 10, reused: false }))
        })
        await openReview(page)
        await loaded(page)
        await openCount(page, /3 matched but not filed$/i)
        const pokemon = sheet(page).getByRole('button', { name: 'Fetch Pokémon Price List', exact: true })
        const riftbound = sheet(page).getByRole('button', { name: 'Fetch Riftbound Price List', exact: true })
        await expect(riftbound).toBeEnabled()
        await pokemon.click()
        await expect(sheet(page)).toContainText('The Pokémon price list was not fetched.')
        await expect(sheet(page)).toContainText('Press Fetch Pokémon Price List to try again.')
        await pokemon.click()
        await expect(sheet(page)).toContainText('The app got no answer about the Pokémon price list.')
        await pokemon.click()
        await expect(sheet(page)).toContainText('The TCGplayer sign-in has expired, so the Pokémon price list was not fetched.')
        const reads = wire.details.length
        await pokemon.click()
        await expect(sheet(page)).toContainText('The Pokémon price list is here.')
        await expect(sheet(page).getByRole('listitem'), 'the filed card left the sheet').toHaveCount(2)
        await expect(sheet(page)).not.toContainText('price list was not fetched.')
        await expect(pokemon).toHaveCount(0)
        await expect(riftbound).toBeEnabled()
        expect(sent).toEqual(Array<string>(4).fill('POST /pipeline/games/pokemon/export'))
        expect(wire.details.length - reads, 'one read of the sheet after the fetch').toBe(1)
      })

      test('the not-filed sheet offers the sign-in press where a price list fetch met no saved sign-in', async ({ page }) => {
        await seed(page, waitingForLists())
        await page.route(/\/pipeline\/games\/[^/]+\/export$/, (route) =>
          route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_cookie_missing', message: 'TCGplayer is not signed in on this Mac.' } }) }),
        )
        await openReview(page)
        await loaded(page)
        await openCount(page, /3 matched but not filed$/i)
        await sheet(page).getByRole('button', { name: 'Fetch Pokémon Price List', exact: true }).click()
        await expect(sheet(page)).toContainText('No usable TCGplayer sign-in is saved, so the Pokémon price list was not fetched.')
        await expect(sheet(page).getByRole('button', { name: /Use Chrome.s Sign-in/i })).toBeVisible()
      })

      test('closing the not-filed sheet keeps a price list press and its failure, and the answer does not open it again', async ({ page }) => {
        await seed(page, waitingForLists())
        const release: Record<string, () => void> = {}
        await page.route(/\/pipeline\/games\/[^/]+\/export$/, async (route) => {
          const game = new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
          await new Promise<void>((done) => (release[game] = done))
          if (game === 'pokemon') return route.fulfill(json({ ok: true, game, rows: 10, reused: false }))
          return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_export_rejected', message: 'TCGplayer refused that download.' } }) })
        })
        await openReview(page)
        await loaded(page)
        const pokemon = sheet(page).getByRole('button', { name: 'Fetch Pokémon Price List', exact: true })
        const riftbound = sheet(page).getByRole('button', { name: 'Fetch Riftbound Price List', exact: true })
        const open = () => openCount(page, /3 matched but not filed$/i)
        const close = async () => {
          await page.keyboard.press('Escape')
          await expect(sheet(page)).toHaveCount(0)
        }
        /** Press one list's button, then close the sheet and open it again while the answer is still out. */
        async function leaveAndReturn(button: Locator, game: string, held: Locator[]): Promise<void> {
          await button.click()
          await expect.poll(() => release[game]).toBeDefined()
          await close()
          await open()
          for (const each of held) await expect(each, 'the press that is still out holds the buttons').toBeDisabled()
          await close()
        }

        await open()
        await leaveAndReturn(pokemon, 'pokemon', [pokemon, riftbound])
        const read = page.waitForResponse(/detail=unadopted/)
        release.pokemon!()
        await (await read).finished()
        await afterPaint(page)
        await expect(sheet(page)).toHaveCount(0)
        await open()
        await expect(sheet(page)).toContainText('The Pokémon price list is here.')

        /* Pokemon's list is here now, so its button is gone */
        await leaveAndReturn(riftbound, 'riftbound', [riftbound])
        const answered = page.waitForResponse(/\/pipeline\/games\/riftbound\/export$/)
        release.riftbound!()
        await (await answered).finished()
        await afterPaint(page)
        await expect(sheet(page)).toHaveCount(0)
        await open()
        await expect(sheet(page)).toContainText('The Riftbound price list was not fetched.')
      })

      test('a price list that was fetched before a reload is not offered again', async ({ page }) => {
        await seed(page, { ...waitingForLists(), listsHere: ['pokemon'] })
        await openReview(page)
        await loaded(page)
        await openCount(page, /3 matched but not filed$/i)
        await expect(sheet(page).getByRole('button', { name: 'Fetch Riftbound Price List', exact: true }), 'control: a list that is not here').toBeEnabled()
        await expect(sheet(page)).toContainText('The Pokémon price list is here.')
        await expect(sheet(page).getByRole('button', { name: 'Fetch Pokémon Price List', exact: true })).toHaveCount(0)
      })

      test('a whole-game list over the download limit is not offered another press', async ({ page }) => {
        await seed(page, waitingForLists())
        await page.route(/\/pipeline\/games\/[^/]+\/export$/, (route) =>
          route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_export_too_large', message: 'The download passed 32 MB and was abandoned.' } }) }),
        )
        await openReview(page)
        await loaded(page)
        await openCount(page, /3 matched but not filed$/i)
        await sheet(page).getByRole('button', { name: 'Fetch Pokémon Price List', exact: true }).click()
        await expect(sheet(page)).toContainText('It is larger than this app downloads, so pressing again will not help.')
        await expect(sheet(page)).not.toContainText('to try again')
        /* and the sheet names a next step: something to do beyond the press that will not help */
        const said = await sheet(page).locator('.rbs-lists .bn-notice-body').innerText()
        const rest = said.replace('It is larger than this app downloads, so pressing again will not help.', '')
        expect(rest, `no next step is named: ${said}`).toMatch(/\b(press|open|download|add|upload|fetch|go|choose|turn|join|name|set)\b/i)
      })

      test('the set-aside count opens a sheet with each card, by whether it keeps a product, and the cause behind a press', async ({ page }) => {
        await seed(page, { fates: { '3/1': 'aside', '3/2': 'aside', '3/3': 'matched' }, sitting: ['3/1', '3/2', '3/3'], why: {} })
        await openReview(page)
        await loaded(page)
        const line = band(page).locator('.review-band-health').getByRole('button', { name: /^2 set aside$/i })
        await expect(line).toBeVisible()
        await line.click()
        await expect(sheet(page)).toHaveAccessibleName(/^2 set aside$/i)
        const held = sheet(page).getByRole('group', { name: 'Stopped the free reader' })
        const kept = sheet(page).getByRole('group', { name: 'Has a product, left its run' })
        await expect(held.getByRole('listitem')).toHaveCount(1)
        await expect(held).toContainText('The free reader leaves it until then.')
        await expect(kept.getByRole('listitem')).toHaveCount(1)
        await expect(kept).toContainText('Snorlax')
        /* a corrected card whose product only a join gave stays set aside, and no row says which card that is */
        await expect(kept.locator('.rbs-pointer')).toContainText(/\S/)
        await expect(kept).not.toContainText(/It then leaves this list/i)
        const said = held.locator('summary', { hasText: 'What the server said' })
        await expect(said, 'the summary reads as a press').toHaveCSS('text-decoration-line', 'underline')
        await expect(said).toHaveCSS('text-decoration-style', 'dotted')
        await expect(held.getByText('ValueError: bad claim')).toBeHidden()
        await held.getByText('What the server said').click()
        await expect(held.getByText('ValueError: bad claim')).toBeVisible()
        await expect(kept.getByText('What the server said')).toHaveCount(0)
      })

      test('19. the set-named sheet groups by box, shows photo, box and slot, points to the fix, and a row goes to the card', async ({ page }) => {
        await seed(page, {
          fates: { '3/1': 'unhinted', '3/2': 'unhinted', '4/1': 'unhinted', '3/3': 'matched' },
          sitting: ['3/1', '3/2', '4/1', '3/3'],
          why: {},
        })
        await openReview(page)
        await loaded(page)
        const named = band(page).locator('.review-band-health').getByRole('button', { name: /^3 need a set named$/i })
        await expect(named).toBeVisible()
        await named.click()
        const groups = sheet(page).getByRole('group')
        await expect(groups).toHaveCount(2)
        await expect(groups.nth(0)).toHaveAccessibleName('Band box')
        await expect(groups.nth(1)).toHaveAccessibleName('Starter')
        await expect(groups.nth(0).getByRole('listitem')).toHaveCount(2)
        await expect(sheet(page)).toContainText('Name the set on the card.')
        const row = groups.nth(1).getByRole('listitem').first()
        await expect(row).toContainText('Starter')
        await expect(row.locator('img')).toHaveCount(1)
        await expectSizedPhoto(row.locator('img'), 'a row of the sheet')
        await row.getByRole('link').or(row.getByRole('button')).first().click()
        await expect(page).toHaveURL(new RegExp(`#\\/inventory\\?box=4&card=${cidOf(4, 1)}`))
      })
    })
  }

  test.describe('9. reason titles', () => {
    test.beforeEach(async ({ page }) => setViewport(page, SIZES[0]))

    test('each code maps to its group title, an unknown code reads Another reason, and no title names a mechanism or types a dot', async ({ page }) => {
      const table: [string | null, string][] = [
        ['margin_too_small', 'Two printings too close to call'],
        ['match_too_weak', 'A weak match'],
        ['lookalike_guard', 'A look-alike with no photo of its own'],
        ['photo_unreadable', 'A photo problem'],
        ['no_card_found', 'A photo problem'],
        ['set_not_resolved', 'The set named matches no set, or more than one'],
        ['promo_set', 'The set cannot be read free'],
        ['promo_held', 'The set cannot be read free'],
        ['set_not_indexed', 'The set cannot be read free'],
        ['no_index', 'The set cannot be read free'],
        ['game_not_served', 'This game is not read free'],
        ['index_stale', "The free reader's data is out of date"],
        [null, 'No reason kept'],
        ['some_new_code', 'Another reason'],
      ]
      const fates: Record<string, Fate> = {}
      const why: Record<string, Why> = {}
      const sitting: string[] = []
      table.forEach(([code], at) => {
        const key = keyOf(at + 1)
        sitting.push(key)
        fates[key] = 'paid'
        why[key] = { code }
      })
      await seed(page, { fates, why, sitting })
      await openReview(page)
      await loaded(page)
      await openCount(page, /waiting for a paid look$/i)
      for (const [code, title] of table) {
        await expect(sheet(page).getByRole('group', { name: title }), `${code ?? 'no code'} reads as "${title}"`).toBeVisible()
      }
      const titles = await sheet(page).getByRole('group').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? el.querySelector('h3, h4, [role="heading"]')?.textContent ?? ''))
      for (const title of titles) {
        expect(title, 'a raw reason code').not.toMatch(/[a-z]+_[a-z_]+/)
        expect(title, 'a typed dot').not.toMatch(/[·•]/)
        expect(title, 'a mechanism word').not.toMatch(/\b(runs?|models?|sweep|marqo|haiku|engine|pipeline|index|fingerprint|cosine|margin)\b/i)
      }
      const hovers = await sheet(page).locator('.rbs-group-title, [role="group"] h3').evaluateAll((els) => els.map((el) => el.getAttribute('title') ?? ''))
      for (const hover of hovers) expect(hover, 'a group hover shows a raw reason code (no screen string names a mechanism)').not.toMatch(/[a-z]+_[a-z_]+/)
    })

    test('3. the no-reason pointer says a free read fills it in only while the reader is on', async ({ page }) => {
      for (const [on, sentence] of [[true, 'A free read will fill it in.'], [false, 'Turn on the free reader (Background Match, under Rig on Capture) to fill it in.']] as const) {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await seed(page, { on, fates: { '3/1': 'paid' }, sitting: ['3/1'], why: { '3/1': { code: null } } })
        await openReview(page)
        await loaded(page)
        await openCount(page, /waiting for a paid look$/i)
        const group = sheet(page).getByRole('group', { name: 'No reason kept' })
        await expect(group, `reader ${on ? 'on' : 'off'}`).toContainText(sentence)
        await page.keyboard.press('Escape')
      }
    })

    test('1. needs setup with unread cards polls at the slow pace, not every 3 s', async ({ page }) => {
      await page.clock.install()
      const wire = await seed(page, { on: true, running: false, blocked: null })
      await page.route(/\/pipeline\/match$/, (route) =>
        route.fulfill(json({ model_present: false, model_ok: false, model_bytes: 0, index_present: false, ready: false })),
      )
      await openReview(page)
      await expect(count(page, 'not (?:yet )?looked at(?: yet)?')).toHaveText(/2\s+not (?:yet )?looked at(?: yet)?/i)
      await expect(band(page).locator('.review-band-health')).toHaveText(/needs setup/i)
      const before = wire.asked.length
      for (let step = 0; step < 10; step += 1) {
        await page.clock.runFor(3_000) // a faked 30 s in 3 s steps; each answer needs a real moment to land before the next timer is set
        await new Promise((done) => setTimeout(done, 150)) // keep: real time for the stubbed answer, not a wait on the app
      }
      expect(wire.asked.length - before, 'polls in a faked 30 s').toBeLessThanOrEqual(2)
    })
  })

  /* ux-w2 B13 (identify-engine-pick.md 10.4). Asserts the "All caught up" card spans the band's width, edge for edge. */
  test('ux-w2 B13: the empty "All caught up" card spans the band\'s width, left and right edges equal', async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await seed(page, { fates: {}, sitting: [] })
    await openReview(page)
    const done = page.locator('.review-done')
    await expect(done).toBeVisible()
    const band = await page.locator('.review-band').boundingBox()
    const card = await done.boundingBox()
    expect(band, 'the band is drawn').not.toBeNull()
    expect(card, 'the empty card is drawn').not.toBeNull()
    expect(Math.abs(card!.x - band!.x), 'left edges match within 1px').toBeLessThanOrEqual(1)
    expect(Math.abs(card!.x + card!.width - (band!.x + band!.width)), 'right edges match within 1px').toBeLessThanOrEqual(1)
  })

  /* ux-w2 B14 (identify-engine-pick.md 10.4). Asserts a zero count is a plain figure: no button role,
     no chevron. A live count keeps both. The tile holds the same box either way (D313). */
  test('ux-w2 B14: a zero count is a plain figure with no button and no chevron, and holds the box of a live count', async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await seed(page, { fates: { '3/1': 'matched', '3/4': 'paid' } })
    await openReview(page)
    await loaded(page)
    const zero = count(page, 'not (?:yet )?looked at(?: yet)?')
    await expect(zero, 'the zero tile is drawn').toContainText('0')
    await expect(zero.getByRole('button'), 'a zero count has no button role').toHaveCount(0)
    await expect(zero.getByRole('link'), 'a zero count has no link role').toHaveCount(0)
    await expect(zero.locator('.bn-stat-go'), 'a zero count has no chevron').toHaveCount(0)
    const live = count(page, 'matched free')
    await expect(live.getByRole('button'), 'a live count keeps its button').toHaveCount(1)
    await expect(live.locator('.bn-stat-go'), 'a live count keeps its chevron').toHaveCount(1)

    const zeroBox = await zero.boundingBox()
    await seed(page)
    await page.reload()
    await expect(page.locator('main.review')).toBeVisible()
    await loaded(page)
    const liveTile = await count(page, 'not (?:yet )?looked at(?: yet)?').boundingBox()
    expect(zeroBox, 'the zero tile is measured').not.toBeNull()
    expect(liveTile, 'the live tile is measured').not.toBeNull()
    expect(Math.abs(zeroBox!.width - liveTile!.width), 'the tile keeps its width either way').toBeLessThanOrEqual(1)
    expect(Math.abs(zeroBox!.height - liveTile!.height), 'the tile keeps its height either way').toBeLessThanOrEqual(1)
  })

  /* ux-w2 B14 re-point (identify-engine-pick.md 10.4, signed off). A zero count is a plain figure and opens nothing:
     no button, no sheet, and no "Back to Capture" sentence, because the at-zero empty states are retired with it. */
  test.describe('17. zero counts open nothing', () => {
    for (const size of SIZES) {
      for (const scheme of ['light', 'dark'] as const) {
        test(`a zero count is a plain figure that opens no sheet at ${size.width}, ${scheme}`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: scheme })
          await setViewport(page, size)
          await seed(page, { fates: { '3/1': 'done' }, sitting: ['3/1'] })
          await openReview(page)
          await loaded(page)
          for (const label of ['waiting for a paid look', 'not (?:yet )?looked at(?: yet)?', 'matched free']) {
            const tile = count(page, label)
            await expect(tile, `the ${label} tile reads zero`).toContainText('0')
            await expect(tile.getByRole('button'), `a zero ${label} count has no button`).toHaveCount(0)
            await tile.click({ force: true })
            await expect(sheet(page), `a zero ${label} count opens no sheet`).toHaveCount(0)
          }
        })
      }
    }
  })
})

/* A KEY PRESSED UNDER THE RUNS SHEET NEVER ACTS ON THE CARD BEHIND IT: the person cannot see the card it would answer. */

/** One card answered, so `U` has something to reverse, and the next card on screen. */
async function answeredOne(page: Page, review: Entry[] = REVIEW) {
  const sent = await open(page, review)
  const position = page.locator('.review-position')
  const first = await position.innerText()
  await page.locator('.review-candidate').first().click()
  await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBe(1)
  await expect(page.locator('.review-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(position).not.toHaveText(first, { useInnerText: true })
  const behind = await position.innerText()
  return { writes: () => sent.filter((s) => s.method === 'POST'), position, behind }
}

/** `answeredOne`, then the Runs sheet open over the next card. */
async function runsSheetUp(page: Page) {
  await runsReads(page, [])
  const { writes, position, behind } = await answeredOne(page)
  await page.locator('.review-runs-open').click()
  const sheet = page.locator('.review-runs-sheet')
  await expect(sheet).toBeVisible()
  await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  expect(await page.evaluate(() => document.activeElement?.matches('input, textarea, select') ?? false)).toBe(false)
  return { writes, position, behind, sheet }
}

for (const [key, harm] of [
  ['1', 'answered the card'],
  ['s', 'skipped the card'],
  ['x', 'opened the close panel on the card'],
  ['u', 'reversed the last answer'],
] as const) {
  test(`with the Runs sheet open, ${key.toUpperCase()} does nothing to the card behind it`, async ({ page }) => {
    const { writes, position, behind, sheet } = await runsSheetUp(page)

    await page.keyboard.press(key)
    await afterPaint(page)
    await expect(page.locator('.review-close'), `${key} ${harm} behind the Runs sheet`).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    await expect(position, `${key} ${harm} behind the Runs sheet`).toHaveText(behind, { useInnerText: true })
    expect(writes(), `${key} ${harm} behind the Runs sheet`).toHaveLength(1)
  })
}

test('control: once the Runs sheet closes, X, S, 1 and U act on the card again', async ({ page }) => {
  const { writes, position, behind, sheet } = await runsSheetUp(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()

  await page.keyboard.press('x')
  await expect(page.locator('.review-close')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.review-close')).toHaveCount(0)
  await page.keyboard.press('s')
  await expect(position).not.toHaveText(behind, { useInnerText: true })
  await page.keyboard.press('1')
  await expect.poll(() => writes().length).toBe(2)
  await expect(page.locator('.review-candidate').first()).toBeEnabled()
  await page.keyboard.press('u')
  await expect.poll(() => writes().length).toBe(3)
})

/* THE QUEUE DRAWER IS A SHEET OVER THE CARD TOO: below the three-column width the queue opens over a scrim. */

/** `answeredOne` over a queue that still has a group to offer, then the queue drawer open at 1440 beside the unfolded sidebar. */
async function queueDrawerUp(page: Page) {
  const state = await answeredOne(page, [uniform(1), uniform(2), uniform(3), uniform(4)])
  await expect(page.getByRole('button', { name: /Answer all 3 together/i }), 'the fixture offers no group, so G proves nothing').toBeVisible()
  const toggle = page.locator('.review-queue-toggle')
  const rail = page.locator('.review-rail')
  await expect(rail, 'the queue is a column here, not a drawer').toBeHidden()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(rail).toBeVisible()
  await settleMotion(page)
  return { ...state, toggle, rail }
}

test('with the queue drawer open, 1, S, X, R and G do nothing to the card behind it', async ({ page }) => {
  const { writes, position, behind, toggle, rail } = await queueDrawerUp(page)
  let reads = 0
  page.on('request', (request) => {
    if (/\/queues$/.test(request.url())) reads += 1
  })

  await page.keyboard.press('1')
  await afterPaint(page)
  expect(writes(), '1 answered the card behind the queue drawer').toHaveLength(1)
  await page.keyboard.press('s')
  await afterPaint(page)
  await expect(position, 'S skipped the card behind the queue drawer').toHaveText(behind, { useInnerText: true })
  await page.keyboard.press('x')
  await afterPaint(page)
  await expect(page.locator('.review-close'), 'X opened the close panel behind the queue drawer').toHaveCount(0)
  await page.keyboard.press('r')
  await afterPaint(page)
  expect(reads, 'R read the queues again behind the queue drawer').toBe(0)
  await page.keyboard.press('g')
  await afterPaint(page)
  await expect(page.locator('.review-group'), 'G opened the group behind the queue drawer').toHaveCount(0)
  await expect(toggle, 'a silent key closed the queue drawer').toHaveAttribute('aria-expanded', 'true')
  await expect(rail).toBeVisible()
})

test('with the queue drawer open, U takes back the last answer', async ({ page }) => {
  const { writes, rail } = await queueDrawerUp(page)

  await page.keyboard.press('u')
  await expect.poll(() => writes().length, { message: 'U took nothing back with the queue drawer open' }).toBe(2)
  expect((writes()[1]?.body as { undo?: boolean } | null | undefined)?.undo, 'U sent a write that is not a reversal').toBeTruthy()
  await expect(rail).toBeVisible()
})

test('control: Escape closes the queue drawer, and S acts on the card again', async ({ page }) => {
  const { position, behind, toggle, rail } = await queueDrawerUp(page)

  await page.keyboard.press('Escape')
  await expect(rail, 'Escape left the queue drawer open').toBeHidden()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('s')
  await expect(position, 'S stayed silent after the queue drawer closed').not.toHaveText(behind, { useInnerText: true })
})

test('widening the window closes the queue drawer, and the screen keys work again', async ({ page }) => {
  const { position, behind, toggle, rail } = await queueDrawerUp(page)

  await setViewport(page, { width: 1600, height: DESK.height })
  await expect(toggle, 'the drawer stayed open behind the queue column').toHaveAttribute('aria-expanded', 'false')
  await expect(rail, 'the queue is not drawn as a column at this width').toBeVisible()
  await page.keyboard.press('s')
  await expect(position, 'S stayed silent after the window widened').not.toHaveText(behind, { useInnerText: true })
})

test('the Close the Queue tooltip goes when Escape closes the drawer under the pointer', async ({ page }) => {
  const { rail } = await queueDrawerUp(page)
  const close = page.locator('.review-rail-close')
  await close.hover()
  const tip = await iconTip(close)
  await expect(tip).toHaveAttribute('data-tip-visible', 'true')

  await page.keyboard.press('Escape')
  await expect(rail, 'Escape left the queue drawer open').toBeHidden()
  await expect(tip, 'the Close the Queue tooltip stayed on screen with no button under it').not.toHaveAttribute('data-tip-visible', /.*/)
})

/* ---------------------------------------- words and states that were false or led nowhere */

test('progress counts the cards done out of all the cards, not out of those left', async ({ page }) => {
  await open(page)
  const progress = page.getByText(/^Progress \d+ of \d+/).first()
  await expect(progress).toContainText(`Progress 0 of ${REVIEW.length}`)
  await page.keyboard.press('1')
  await expect(progress).toContainText(`Progress 1 of ${REVIEW.length}`)
})

test('a queue that did not load offers Try again, and no dismiss that leaves it loading', async ({ page }) => {
  let fail = true
  await page.route(/\/queues$/, (route) =>
    route.fulfill(
      fail
        ? { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'The server said no.' } }) }
        : { status: 200, contentType: 'application/json', body: JSON.stringify({ review: REVIEW, parked: [] }) },
    ),
  )
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }))
  await page.goto(VIEW_ROUTE)
  const notice = page.locator('.review-refusal')
  await expect(notice).toBeVisible()
  await expect.soft(notice.getByRole('button', { name: 'Dismiss' }), 'Dismiss leaves an endless skeleton').toHaveCount(0)
  const again = notice.getByRole('button', { name: /try again|reload the queue/i })
  await expect(again, 'no way to ask again from the notice').toBeVisible()
  fail = false
  await again.click()
  await expect(page.locator('.review-card')).toBeVisible()
})

test('a catalog lookup that failed offers Try again, and the press asks again', async ({ page }) => {
  let fail = true
  const sent = await open(page, NO_ROWS, [], CATALOG_ROWS, () => null, () => fail)
  const lookups = () => sent.filter((call) => call.url.includes('/catalog?')).length
  await expect(page.getByText('The server said no.').first()).toBeAttached()
  const again = page.locator('main.review').getByRole('button', { name: /try again/i }).first()
  await expect(again, 'the failed lookup has no retry').toBeVisible()
  const before = lookups()
  fail = false
  await again.click()
  await expect.poll(lookups).toBeGreaterThan(before)
  await expect(page.getByText('Master Yi, Wuju Master (Overnumbered)')).toBeVisible()
})

test('a catalog search refused for want of an export says its remedy in plain view, with no Try again', async ({ page }) => {
  const remedy = 'No export for this card’s game is saved on this Mac, so there is no catalog to search. Match a run of this game, then search again.'
  await open(page, NO_ROWS, [], CATALOG_ROWS, () => null, () => ({ status: 409, code: 'no_export_for_game', message: remedy }))
  const panel = page.locator('.review-catalog')
  await expect(panel.getByText(remedy).locator('visible=true'), 'the remedy is not in plain view').toHaveCount(1)
  await expect.soft(panel.getByRole('button', { name: /try again/i }), 'trying again cannot answer this refusal').toHaveCount(0)
})

test('Needs setup leads to the sheet that holds Prepare', async ({ page }) => {
  await page.route(/\/pipeline\/match\/sweep(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ on: true, running: false, blocked: 'runtime_missing', aside: 0, matched: 0, matched_here: 0, paid: 0, paid_keys: [], unread: 2 }),
    }),
  )
  await stubStore(page)
  await page.route(/\/pipeline\/runs$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"runs":[]}' }))
  await page.route(/\/pipeline\/submissions$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"claims":[],"counts":{"claims":0,"keys":0,"stale":0}}' }),
  )
  await open(page)
  const band = page.locator('.review-band')
  await expect(band).toContainText(/needs setup/i)
  const way = band.getByRole('button', { name: /set ?up|prepare/i }).or(band.getByRole('link', { name: /set ?up|prepare/i }))
  await expect(way, '"Needs setup" leads nowhere').toBeVisible()
  await way.click()
  await expect(page.locator('.review-runs-sheet')).toBeVisible()
})

test('the shortcuts sheet does not say G needs every card left to ask one question', async ({ page }) => {
  await open(page)
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('Answer the whole group at once')
  await expect(sheet).not.toContainText('every card left')
})

/** Re-Check, with the command's answer for a preview and for a write. `wrote` is the server's: true only
 *  where the store changed. */
async function openRecheck(page: Page, over: RecheckAnswer) {
  await stubRecheck(page, over)
  await open(page)
  return openRecheckSheet(page)
}

type RecheckAnswer = { ok?: boolean; wroteOnWrite?: boolean; console: string; unread?: number }

async function stubRecheck(page: Page, over: RecheckAnswer): Promise<void> {
  await page.route(/\/queues\/refresh$/, (route) => {
    const write = Boolean((route.request().postDataJSON() as { write?: boolean }).write)
    const ok = over.ok ?? true
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok,
        exit_code: ok ? 0 : 1,
        wrote: write && ok && (over.wroteOnWrite ?? true),
        console: over.console,
        ...(over.unread === undefined ? {} : { no_export: { total: over.unread, runs: [], stopped: false } }),
      }),
    })
  })
}

async function openRecheckSheet(page: Page) {
  await page.locator('.review-recheck-open').click()
  const sheet = page.getByRole('dialog', { name: 'Re-Check Every Waiting Card' })
  await expect(sheet).toBeVisible()
  return sheet
}

const WOULD = 'DRY RUN — nothing written. 2 entry(ies) would change.'

for (const answer of [
  { what: 'a preview', ok: true, console: WOULD },
  { what: 'a refusal', ok: false, console: 'no export to resolve against.' },
]) test(`what Re-Check printed for ${answer.what} sits behind What the server said`, async ({ page }) => {
  const sheet = await openRecheck(page, answer)
  const raw = sheet.getByText(answer.console).locator('visible=true')
  await expect(sheet.locator('summary').filter({ hasText: 'What the server said' }).locator('visible=true').first()).toBeVisible()
  await expect(raw, 'the raw output is in plain view').toHaveCount(0)
  await expect(sheet).not.toContainText('Output is below')
  await revealServerSaid(sheet)
  await expect(raw.first()).toBeVisible()
})

test('the Re-Check eyebrow draws one separator between its two words', async ({ page }) => {
  const sheet = await openRecheck(page, { console: WOULD })
  const drawn = await sheet.locator('.bn-eyebrow').first().evaluate((el) =>
    [el, ...el.querySelectorAll('*')].flatMap((node) => ['::before', '::after'].map((at) => getComputedStyle(node, at).content)).filter((content) => content.includes('·')).length,
  )
  expect(drawn, 'separators between Store-wide and free').toBe(1)
})

for (const at of [
  { cards: 'every card checked', unread: undefined, says: 'Every waiting card already reads this way' },
  { cards: 'some cards with no Product List', unread: 2, says: 'Every other waiting card already reads this way' },
]) test(`an Apply that wrote nothing never says the queues were written, with ${at.cards}`, async ({ page }) => {
  const sheet = await openRecheck(page, { wroteOnWrite: false, unread: at.unread, console: 'nothing to write — every open entry already reads the way this pass resolves it.' })
  const apply = sheet.getByRole('button', { name: 'Apply the refresh' })
  await apply.click()
  await expect(apply, 'the sheet still offers the Apply that was pressed').toHaveCount(0)
  await expect(sheet).not.toContainText('Queues written')
  await expect(sheet).not.toContainText('Preview — nothing written yet')
  await expect(sheet).toContainText('Nothing to change')
  await expect(sheet).toContainText(at.says)
})

/* The Apply reads the queues again by itself, so only his own Reload takes the notices off. */
test('a re-check that writes leaves the held notice and the card reason up, and R takes both off', async ({ page }) => {
  const slow = gate()
  let reads = 0
  await stubRecheck(page, { console: WOULD })
  await open(page, TWELVE)
  /* Card 1 was answered elsewhere, so the store no longer lists it after the first read. */
  await page.route(/\/queues$/, (route) => {
    reads += 1
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: TWELVE.slice(1), parked: [] }) })
  })
  await answerStore(page, (words) =>
    words === answered(1)
      ? { hold: slow.promise, reply: refusedWith('already_answered', 'That card was already answered. Nothing was written.') }
      : words === answered(2)
        ? { reply: refusedWith('sku_unknown', 'That listing is in no export. Nothing was written.') }
        : undefined,
  )
  await pressOn(page, 1)
  await pressOn(page, 2)
  slow.release()
  await onCard(page, 2, 'the refused card did not come back')
  await expect(notice(page)).toContainText('in no export')

  const sheet = await openRecheckSheet(page)
  await sheet.getByRole('button', { name: 'Apply the refresh' }).click()
  await expect.poll(() => reads, 'the Apply wrote and the queues were not read again').toBe(1)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  await expect(notice(page), 'the re-check took off the card reason').toContainText('in no export')
  await onCard(page, 2, 'the re-check moved him off the returned card')
  await page.keyboard.press('s')
  await onCard(page, 3, 'the returned card holds the queue')
  await expect(notice(page), 'the re-check took off the held notice').toContainText('Card 1: That card was already answered')

  await page.keyboard.press('r')
  await expect.poll(() => reads, 'R did not read the queues').toBe(2)
  await onCard(page, 2, 'the reload did not put the queue back in its own order')
  await expect(notice(page), 'R left a notice or the card reason up').toHaveCount(0)
})

/* TWO ANSWERS WITH ONE NAME: each answer leads with what differs, and the shared name is said once above them. */

const SHARED = 'Snorlax'
const row = (at: number, market: string, over: Partial<Candidate> = {}): Candidate => ({
  ...candidate(0, market), sku: `871000${at}`, condition: 'Near Mint', ...over,
})
const sharing = (index: number, rows: Candidate[]): Entry => entry(index, 'low_confidence', '7.72', rows)

const TWO_SETS = sharing(70, [
  row(1, '7.72', { set: 'Base Set', number: '011/102' }),
  row(2, '195.21', { set: 'Jungle', number: '027/064' }),
])
const TWO_FINISHES = sharing(71, [row(3, '7.72'), row(4, '195.21', { condition: 'Near Mint Holofoil' })])
/* The listing names carry the row's own number, as TCGplayer writes two cards of one name in one set. */
const TWO_NUMBERS = sharing(72, [
  row(5, '7.72', { name: 'Articuno - 032/159', number: '032/159' }),
  row(6, '195.21', { name: 'Articuno - 161/159', number: '161/159' }),
])
const TWO_SHORT_NUMBERS = sharing(77, [
  row(22, '7.72', { name: 'Luxio (41)', number: '041/132' }),
  row(23, '195.21', { name: 'Luxio (42)', number: '042/132' }),
])
/* A bracket that is not the row's own number is part of the name. */
const OTHER_BRACKET = sharing(78, [row(24, '7.72', { name: 'Luxio', number: '041/132' }), row(25, '195.21', { name: 'Luxio (25)', number: '042/132' })])
const LONG_SET = 'Scarlet and Violet Black Star Promotional Cards Special Illustration Collection Anniversary Celebration Gallery'
/* One set too long for a line of facts, with the price-only note after it. */
const LONG_SHARED = sharing(79, [row(26, '7.72', { set: LONG_SET }), row(27, '195.21', { set: LONG_SET })])
const PRICE_ALONE = sharing(73, [row(7, '7.72'), row(8, '195.21')])
const TWO_NAMES = sharing(74, [row(9, '7.72', { name: 'Dunsparce' }), row(10, '195.21', { name: 'Dudunsparce ex' })])

/** The words a person sees on each answer, in reading order, and what they see above the first answer. The key cap,
 *  the price, the tags and the words for a screen reader alone are left out of an answer. */
async function seen(page: Page): Promise<{ answers: string[]; above: string }> {
  await expect(page.locator('.review-candidate').first()).toBeVisible()
  await settleAnimations(page)
  return page.evaluate(() => {
    const words = (root: Element, skip: string, below: number) => {
      const found: { text: string; top: number; left: number }[] = []
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
        const text = (node.textContent ?? '').trim()
        const parent = node.parentElement
        if (text === '' || parent === null || parent.closest(skip) !== null || !parent.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const box = range.getBoundingClientRect()
        if (box.width === 0 || box.bottom > below) continue
        found.push({ text, top: box.top, left: box.left })
      }
      found.sort((a, b) => (Math.abs(a.top - b.top) > 6 ? a.top - b.top : a.left - b.left))
      return found.map((one) => one.text).join(' ')
    }
    const answers = [...document.querySelectorAll('.review-candidate')]
    const top = answers[0]!.getBoundingClientRect().top
    return {
      answers: answers.map((one) => words(one, '.review-key, .bn-sr, .review-candidate-price, .review-candidate-tags', Infinity)),
      above: words(document.querySelector('.review-verdict')!, '.bn-sr, .review-question, .review-sentence, .review-claims', top + 1),
    }
  })
}

const times = (text: string, word: string) => text.split(word).length - 1

test('two answers with one name and two sets each lead with the set and its number, and 2 still picks the second', async ({ page }) => {
  const sent = await open(page, [TWO_SETS])
  const { answers, above } = await seen(page)
  for (const [at, set, number] of [[0, 'Base Set', '011/102'], [1, 'Jungle', '027/064']] as const) {
    expect(answers[at], `answer ${at + 1} leads with its set`).toMatch(new RegExp(`^${set}`))
    expect(answers[at], `answer ${at + 1} carries its number`).toContain(number)
    expect(answers[at], `answer ${at + 1} repeats the shared name`).not.toContain(SHARED)
    expect(answers[at], `answer ${at + 1} repeats the shared finish`).not.toContain('Near Mint')
  }
  expect(times(above, SHARED), 'the shared name is said once above the answers').toBe(1)

  await page.keyboard.press('2')
  await expect.poll(() => sent.filter((s) => s.method === 'POST').length).toBe(1)
  expect((sent.find((s) => s.method === 'POST')!.body as { sku: string }).sku).toBe('8710002')
})

/* Held already: this is the green control for the cases around it. */
test('two answers with one name and two finishes each lead with the finish, and the name is said once above', async ({ page }) => {
  await open(page, [TWO_FINISHES])
  const { answers, above } = await seen(page)
  expect(answers[0], 'answer 1 leads with its finish').toMatch(/^Near Mint/)
  expect(answers[1], 'answer 2 leads with its finish').toMatch(/^Near Mint Holofoil/)
  for (const answer of answers) {
    expect(answer, 'an answer repeats the shared name').not.toContain(SHARED)
    expect(answer, 'an answer repeats the shared set').not.toContain('ME01')
    expect(answer, 'an answer repeats the shared number').not.toContain('014/132')
  }
  expect(times(above, SHARED), 'the shared name is said once above the answers').toBe(1)
})

test('two answers with one name, one set and two numbers each lead with the number', async ({ page }) => {
  await open(page, [TWO_NUMBERS, TWO_SHORT_NUMBERS])
  for (const [name, sku, numbers] of [['Articuno', '8710005', ['032/159', '161/159']], ['Luxio', '87100022', ['041/132', '042/132']]] as const) {
    await expect(page.locator(`.review-candidate[title="SKU ${sku}"]`)).toBeVisible()
    const { answers, above } = await seen(page)
    for (const [at, number] of numbers.entries()) {
      expect(answers[at], `${name} answer ${at + 1} leads with its number`).toMatch(new RegExp(`^(#|No\\.? ?|Number )?${number}`))
      expect(answers[at], `${name} answer ${at + 1} repeats the shared name`).not.toContain(name)
      expect(answers[at], `${name} answer ${at + 1} repeats the shared set`).not.toContain('ME01')
    }
    expect(times(above, name), `${name} is said once above the answers`).toBe(1)
    expect(above, `the name above the ${name} answers still carries one row's number`).not.toMatch(/ - \d|\(\d/)
    await page.locator('.review-action', { hasText: 'Skip' }).click()
  }
})

test('two answers with one name beside a third card each lead with what differs, and the third leads with its name', async ({ page }) => {
  await open(page, [sharing(76, [
    row(15, '7.72', { set: 'Base Set', number: '011/102' }),
    row(16, '195.21', { set: 'Jungle', number: '027/064' }),
    row(17, '3.00', { name: 'Dunsparce' }),
  ])])
  const { answers } = await seen(page)
  for (const [at, set, number] of [[0, 'Base Set', '011/102'], [1, 'Jungle', '027/064']] as const) {
    expect(answers[at], `answer ${at + 1} of the pair leads with its set`).toMatch(new RegExp(`^${set}`))
    expect(answers[at], `answer ${at + 1} of the pair carries its number`).toContain(number)
    expect(answers[at], `answer ${at + 1} of the pair carries its own name, which no line above can say`).toContain(SHARED)
  }
  expect(answers[2], 'the third answer leads with its name').toMatch(/^Dunsparce\b/)
})

test('in a longer list, a pair that no card fact tells apart says so on its answers', async ({ page }) => {
  await open(page, [sharing(80, [
    row(18, '7.72'),
    row(19, '195.21'),
    row(20, '3.00', { name: 'Dunsparce' }),
    row(21, '3.00', { name: 'Dunsparce' }),
  ])])
  const { answers } = await seen(page)
  for (const at of [0, 1]) expect(answers[at], `answer ${at + 1} does not say the price is the one difference`).toContain(`Only the price differs between the ${SHARED} answers.`)
  for (const at of [2, 3]) expect(answers[at], `answer ${at + 1} does not say nothing on file differs`).toContain('Nothing on file tells the Dunsparce answers apart.')
})

test('two answers that differ in price alone say so in words', async ({ page }) => {
  await open(page, [PRICE_ALONE])
  await seen(page)
  const choice = (await page.locator('.review-verdict').innerText()).replace(/\s+/g, ' ')
  expect(choice, 'nothing says the price is the one difference').toMatch(
    /\b(only|except)\b[^.]{0,60}\bprices?\b|\bprices?\b[^.]{0,60}\b(only|differ)|\bsame\b[^.]{0,60}\bprices?\b|\bdiffer[^.]{0,60}\bprices?\b/i,
  )
})

test('where only the rarity differs, the row with none on file says so, and no other row does', async ({ page }) => {
  const missing = 'No rarity on file'
  await open(page, [
    sharing(81, [row(28, '7.72', { rarity: 'Rare' }), row(29, '195.21')]),
    sharing(82, [row(30, '7.72', { rarity: 'Rare' }), row(31, '195.21'), row(32, '3.00', { name: 'Dunsparce' })]),
    sharing(83, [row(33, '7.72', { rarity: 'Rare', number: '011/102' }), row(34, '195.21', { number: '027/064' })]),
    sharing(84, [row(35, '7.72', { rarity: 'Rare' }), row(36, '195.21', { condition: 'Near Mint Holofoil' })]),
  ])
  const shown = async (sku: string) => {
    await expect(page.locator(`.review-candidate[title="SKU ${sku}"]`)).toBeVisible()
    return (await seen(page)).answers
  }
  const skip = () => page.locator('.review-action', { hasText: 'Skip' }).click()

  const two = await shown('87100028')
  expect.soft(two[0], 'under a shared name, the row with a rarity does not lead with it').toBe('Rare')
  expect.soft(two[1], 'under a shared name, the row with no rarity does not say so').toBe(missing)
  await skip()

  const pair = await shown('87100030')
  expect.soft(pair[1], 'in a longer list, the row with no rarity does not lead with that').toMatch(new RegExp(`^${missing}`))
  await skip()

  for (const [sku, told] of [['87100033', 'number'], ['87100035', 'finish']] as const) {
    const answers = await shown(sku)
    expect(answers.join(' | '), `the ${told} tells the rows apart, yet a row speaks of its missing rarity`).not.toContain(missing)
    await skip()
  }
})

test('control: two answers with two names still lead with the name', async ({ page }) => {
  await open(page, [TWO_NAMES, OTHER_BRACKET])
  const { answers } = await seen(page)
  expect(answers[0]).toMatch(/^Dunsparce\b/)
  expect(answers[1]).toMatch(/^Dudunsparce ex\b/)

  await page.locator('.review-action', { hasText: 'Skip' }).click()
  await expect(page.locator('.review-candidate[title="SKU 87100024"]')).toBeVisible()
  const bracket = (await seen(page)).answers
  expect(bracket[0]).toMatch(/^Luxio\b/)
  expect(bracket[1], 'a bracket that is not the row\'s own number was cut from the name').toMatch(/^Luxio \(25\)/)
})

test('the word Market is said once beside two prices, and on neither answer', async ({ page }) => {
  await open(page, [TWO_SETS])
  const { answers } = await seen(page)
  const choice = await page.locator('.review-verdict').innerText()
  expect(choice.match(/\bmarket\b/gi)?.length ?? 0, 'which price the two figures are').toBe(1)
  for (const answer of await page.locator('.review-candidate').allInnerTexts()) expect(answer, 'Market is repeated on an answer').not.toMatch(/\bmarket\b/i)
  expect(answers).toHaveLength(2)
})

test('the first answer starts at the same height on each card, whatever the answers share', async ({ page }) => {
  await open(page, [TWO_NAMES, TWO_SETS, TWO_FINISHES, TWO_NUMBERS, PRICE_ALONE, LONG_SHARED])
  for (const width of [1440, 820]) {
    await setViewport(page, { width, height: DESK.height })
    await page.reload()
    await settleFonts(page)
    const tops: number[] = []
    for (const sku of ['8710009', '8710001', '8710003', '8710005', '8710007', '87100026']) {
      const first = page.locator(`.review-candidate[title="SKU ${sku}"]`)
      await expect(first).toBeVisible()
      await settleAnimations(page)
      tops.push(await first.evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY)))
      if (sku === '87100026') {
        const lines = await page.locator('.review-shared-meta').evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
        expect(lines, `the long set name's facts are not two lines at ${width}, so this case no longer proves the wrap`).toBe(2)
      }
      await page.locator('.review-action', { hasText: 'Skip' }).click()
    }
    expect(tops, `the first answer moved between cards at ${width} (two names, two sets, two finishes, two numbers, price alone, wrapped facts)`).toEqual(tops.map(() => tops[0]))
  }
})


test('a long set name wraps in its answer and is never cut at 1440, 820 and 720', async ({ page }) => {
  await open(page, [sharing(75, [row(11, '7.72', { set: `${LONG_SET} One`, number: '011/102' }), row(12, '195.21', { set: `${LONG_SET} Two`, number: '027/064' })])])
  for (const width of [1440, 820, 720]) {
    await setViewport(page, { width, height: DESK.height })
    await settleFonts(page)
    await settleAnimations(page)
    const cut = await page.locator('.review-candidate').evaluateAll((answers, long) =>
      answers.map((answer) => {
        const walk = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT)
        for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
          if (!(node.textContent ?? '').includes(long)) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          /* Each line of the name must sit inside the answer and inside each box above it that clips. */
          for (const line of range.getClientRects()) {
            for (let box: Element | null = node.parentElement; box !== null; box = box === answer ? null : box.parentElement) {
              const style = getComputedStyle(box)
              if (box !== answer && style.overflowX === 'visible' && style.overflowY === 'visible') continue
              const edge = box.getBoundingClientRect()
              if (line.right > edge.right + 1 || line.bottom > edge.bottom + 1) return 'cut'
            }
          }
          return 'whole'
        }
        return 'absent'
      }), LONG_SET)
    expect(cut, `the set names at ${width}`).toEqual(['whole', 'whole'])
  }
})

/* CLARIFY. A fact rules listings out on every waiting card. It writes nothing; the group press answers the cards it leaves
 * one listing, after a check. On the wire the group route takes `facts`, each `{ field: 'rarity' | 'set' | 'condition', value }`
 * and meaning "not this value", beside each card's kept row. */
const ORGANIZED = 'Riftbound Organized Play Promotional Cards'
const JUDGE = 'Riftbound Judge Promotional Cards'

const tieRow = (sku: string, name: string, number: string, set: string, rarity: string, market: string, condition = 'Near Mint Foil'): Candidate =>
  ({ sku, name, number, set, rarity, market, condition })

const tie = (index: number, rows: Candidate[]): Entry => ({
  ...entry(index, 'set_ambiguous', rows[0]!.market, rows),
  read: { name: rows[0]!.name, number: rows[0]!.number, set: '' },
})

const ahri = (index: number) => tie(index, [
  tieRow('9300011', 'Ahri, Nine-Tailed Fox', '255/298', 'Origins', 'Rare', '0.68'),
  tieRow('9300012', 'Ahri, Nine-Tailed Fox', '255/298', ORGANIZED, 'Promo', '10000.00'),
])
const blue = (index: number) => tie(index, [
  tieRow('9300021', 'Blue Sentinel', '087/219', 'Unleashed', 'Epic', '1.89'),
  tieRow('9300022', 'Blue Sentinel', '087/219', JUDGE, 'Promo', '314.30'),
])
const lillia = (index: number) => tie(index, [
  tieRow('9300031', 'Lillia, Protector of Dreams', '058/219', 'Unleashed', 'Epic', '0.52'),
  tieRow('9300032', 'Lillia, Protector of Dreams', '058/219', ORGANIZED, 'Promo', '90.36'),
  tieRow('9300033', 'Lillia, Protector of Dreams', '058/219', JUDGE, 'Promo', '1.27'),
])
/* Differs on condition alone, so "Not Near Mint Foil" would leave every other card with no listing. */
const svell = (index: number) => tie(index, [
  tieRow('9300041', 'Svellsongur', '059/221', 'Spiritforged', 'Uncommon', '0.10', 'Near Mint'),
  tieRow('9300042', 'Svellsongur', '059/221', 'Spiritforged', 'Uncommon', '0.40'),
])

/* Two copies of one card. The queue's own order is not the order of risk. */
const TIES: Entry[] = [blue(2), lillia(3), ahri(1), svell(4), blue(6)]
const WITH_UNLISTED: Entry[] = [...TIES, entry(5, 'no_catalog_row', null, [])]

const literal = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A choice of the Clarify list by its exact words: "Not Near Mint" is never "Not Near Mint Foil". */
const fact = (value: string) => new RegExp(`Not ${literal(value)}(?! Foil)`)

const clarifyTrigger = (page: Page) => page.getByRole('button', { name: /^Clarify/ })
const clarifyList = (page: Page) => page.getByRole('dialog', { name: 'Clarify' })
const choice = (page: Page, value: string) =>
  clarifyList(page).locator('button, label, [role="checkbox"], [role="switch"], [role="option"]').filter({ hasText: fact(value) })

async function openClarify(page: Page): Promise<void> {
  await expect(clarifyTrigger(page), 'Review has no Clarify control').toBeVisible()
  if (!(await clarifyList(page).isVisible())) await clarifyTrigger(page).click()
  await expect(clarifyList(page), 'Clarify opens no list').toBeVisible()
}

async function clarify(page: Page, ...values: string[]): Promise<void> {
  for (const value of values) {
    await openClarify(page)
    await expect(choice(page, value), `Clarify does not offer Not ${value}`).toHaveCount(1)
    await choice(page, value).click()
  }
  if (await clarifyList(page).isVisible()) await page.keyboard.press('Escape')
  await expect(clarifyList(page)).toBeHidden()
}

const writes = (sent: Sent[]) => sent.filter((one) => one.method !== 'GET')
const groupPress = (page: Page, count: number) => page.getByRole('button', { name: new RegExp(`Answer all ${count} together`, 'i') })

/** The group route's own reply shape, built from what was sent. */
async function stubGroupAnswer(page: Page, sent: Sent[]): Promise<void> {
  await page.route(/\/group-answer$/, (route) => {
    const request = route.request()
    const body = request.postDataJSON() as { answers: { box: number; index: number; sku: string; condition: string }[] }
    sent.push({ method: request.method(), url: request.url(), body })
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        answered: body.answers.map(({ box, index }) => `${box}/${index}`),
        count: body.answers.length,
        reason: 'set_ambiguous',
        grade: 'near mint',
        results: body.answers.map(({ box, index, sku, condition }) => ({
          position: `${box}/${index}`, box, index, sku, condition,
          restores_to: { sku: null, condition: null, set_name: null, rarity: null },
          review_cleared: true, parked_cleared: false, name: null,
        })),
      }),
    })
  })
}

test('Clarify offers each fact with what it settles and narrows, and none that would empty a card', async ({ page }) => {
  const sent = await open(page, WITH_UNLISTED)
  await openClarify(page)

  await expect.soft(clarifyList(page), 'the list claims a fact reaches every waiting card').toContainText(
    'Each choice rules out listings on cards that wait for review and whose readings agree.',
  )
  await expect(choice(page, 'Promo')).toContainText(/4 ready/)
  await expect(choice(page, 'Rare')).toContainText(/1 ready/)
  await expect(choice(page, 'Epic')).toContainText(/2 ready/)
  await expect(choice(page, 'Epic')).toContainText(/1 narrowed/)
  await expect(choice(page, ORGANIZED)).toContainText(/1 ready/)
  await expect(choice(page, ORGANIZED)).toContainText(/1 narrowed/)
  await expect(choice(page, 'Near Mint')).toContainText(/1 ready/)
  await expect(choice(page, 'Near Mint Foil'), 'a fact that leaves a card with no listing is offered').toHaveCount(0)
  await expect(choice(page, 'Spiritforged'), 'a fact on which no card differs is offered').toHaveCount(0)
  await expect(choice(page, 'Uncommon'), 'a fact on which no card differs is offered').toHaveCount(0)
  expect(writes(sent), 'opening the list wrote').toEqual([])
})

test('two clarifications combine, count what each adds, and one comes off', async ({ page }) => {
  /* One reason waits, so the bar stands for the tie alone. */
  const sent = await open(page, TIES)
  await clarify(page, ORGANIZED)
  await openClarify(page)

  await expect(choice(page, JUDGE), 'the count is not what the fact adds').toContainText(/\+\s*3 ready/)
  await expect(choice(page, 'Rare'), 'a fact that would now empty a card is offered').toHaveCount(0)
  await expect(choice(page, 'Origins'), 'a fact that would now empty a card is offered').toHaveCount(0)
  await choice(page, JUDGE).click()
  await page.keyboard.press('Escape')

  await expect(page.locator(VIEW)).toContainText(/(^|\D)4( of \d+)? cards? ready to answer/)
  await expect(groupPress(page, 4)).toBeVisible()

  await page.getByRole('button', { name: new RegExp(`Remove.*Not ${literal(ORGANIZED)}`, 'i') }).click()
  await expect(page.locator(VIEW), 'the fact taken off still counts').toContainText(/(^|\D)2( of \d+)? cards? ready to answer/)
  await expect(groupPress(page, 2)).toBeVisible()
  await expect(page.getByRole('button', { name: new RegExp(`Remove.*Not ${literal(JUDGE)}`, 'i') })).toBeVisible()
  expect(writes(sent), 'a clarification wrote').toEqual([])
})

test('a ruled-out listing stays on the card with no key, and neither a press nor its digit answers it', async ({ page }) => {
  const sent = await open(page, TIES)
  await clarify(page, 'Promo')

  const rows = page.locator('.review-candidate')
  await expect(rows, 'a ruled-out listing left the card').toHaveCount(2)
  await expect(rows.nth(1)).toContainText('Ruled out')
  await expect(rows.nth(1).locator('kbd'), 'a ruled-out listing still has a key').toHaveCount(0)
  await expect(rows.nth(0)).not.toContainText('Ruled out')

  await rows.nth(1).click({ force: true })
  await page.keyboard.press('2')
  await afterPaint(page)
  expect(writes(sent), 'a ruled-out listing was answered').toEqual([])

  await page.keyboard.press('1')
  await expect.poll(() => writes(sent).map((one) => (one.body as { sku?: string }).sku)).toEqual(['9300021'])
})

test('the check before a clarified answer shows each card once, the dearest ruled-out listing first', async ({ page }) => {
  /* One ruled-out listing has no market price and another name, beside a cheap priced one. */
  const kaisa = tie(7, [
    tieRow('9300051', "Kai'Sa, Survivor", '039/298', 'Origins', 'Rare', '0.50'),
    { ...tieRow('9300052', 'Kai\'Sa, Daughter of the Void', '039/298', ORGANIZED, 'Promo', '0'), market: null },
    tieRow('9300053', "Kai'Sa, Survivor", '039/298', JUDGE, 'Promo', '1.27'),
  ])
  await open(page, [...WITH_UNLISTED, kaisa])
  await clarify(page, 'Promo')
  await groupPress(page, 5).click()

  const check = page.locator('.review-group')
  await expect(check, 'the check does not name the fact').toContainText('Not Promo')
  const lines = check.getByRole('row').filter({ hasText: /Ahri|Blue Sentinel|Lillia|Kai'Sa/ })
  await expect(lines, 'one line for each distinct card').toHaveCount(4)
  await expect.soft(lines.nth(0), 'an unpriced ruled-out listing is not the riskiest line').toContainText("Kai'Sa")
  const unpriced = lines.filter({ hasText: "Kai'Sa" })
  await expect.soft(unpriced, 'the line does not say the listing is unpriced').toContainText('no market price')
  await expect.soft(unpriced, 'the dearest priced listing given up is not said').toContainText(/and 1 more, up to \$1\.27/)
  await expect.soft(unpriced, '"no market price" stands after the count, so it reads as part of that figure').toContainText(
    /no market price[\s\S]*and 1 more, up to \$1\.27/,
  )
  await expect.soft(unpriced, 'a ruled-out listing of another name is not named').toContainText('Daughter of the Void')
  const ahriLine = lines.filter({ hasText: 'Ahri' })
  await expect(ahriLine).toContainText('Origins')
  await expect(ahriLine).toContainText(/\$10,?000\.00/)
  await expect.soft(lines.nth(1), 'the dearest priced line does not follow the unpriced one').toContainText('Ahri')
  const blueLine = lines.filter({ hasText: 'Blue Sentinel' })
  await expect(blueLine).toContainText(/2 (cards|copies)/)
  await expect(blueLine).toContainText('Unleashed')
  await expect(blueLine).toContainText('$314.30')
  await expect.soft(lines.nth(2)).toContainText('Blue Sentinel')
  await expect(lines.filter({ hasText: 'Lillia' })).toContainText('$90.36')
  await expect.soft(lines.filter({ hasText: 'Lillia' }), 'the named listing\'s price does not stand before the count of the others').toContainText(
    /\$90\.36[\s\S]*and 1 more/,
  )
  await expect.soft(lines.nth(3)).toContainText('Lillia')
  /* Only what a warned line gives up is amber: what it becomes keeps the ink of a plain line. */
  const ink = (line: Locator, cell: number) =>
    line.getByRole('cell').nth(cell).locator('.bn-money').first().evaluate((el) => getComputedStyle(el).color)
  await expect.soft(ahriLine, 'the Ahri line is not warned').toHaveAttribute('data-flag', 'warn')
  expect.soft(await ink(ahriLine, 2), 'the amount a warned line becomes is amber').toBe(await ink(blueLine, 2))
  expect.soft(await ink(ahriLine, 3), 'the amount a warned line gives up is not amber').not.toBe(await ink(blueLine, 3))
  await expect(check).toContainText('$5.48')
  await expect.soft(check, 'the summary does not count the unpriced listing').toContainText(
    /, 1 with no market price, the dearest of the rest \$10,?000\.00/,
  )

  const cells = page.locator('.review-group-cell')
  await expect(cells).toHaveCount(5)
  await expect.soft(cells.nth(0), 'the unpriced copy is not first').toContainText("Kai'Sa")
  await expect.soft(cells.nth(0), 'the unpriced copy takes no warning').toHaveAttribute('data-flag', 'warn')
  await expect.soft(cells.nth(0)).toContainText('Ruled out, no price')
  await expect.soft(cells.nth(1)).toContainText('Ahri')
  await expect.soft(cells.nth(2)).toContainText('Blue Sentinel')
  await expect.soft(cells.nth(3)).toContainText('Blue Sentinel')
  await expect.soft(cells.nth(4)).toContainText('Lillia')
})

test('a copy that gives up an unpriced listing and a dear priced one shows the dear figure', async ({ page }) => {
  const unpriced = { ...tieRow('9300013', 'Ahri, Nine-Tailed Fox', '255/298', JUDGE, 'Promo', '0'), market: null }
  await open(page, [tie(1, [...ahri(1).candidates, unpriced]), blue(2)])
  await clarify(page, 'Promo')
  await groupPress(page, 2).click()

  const cell = page.locator('.review-group-cell').filter({ hasText: 'Ahri' })
  await expect.soft(cell, 'the photograph does not show the dear figure').toContainText(/Ruled out\s*\$10,?000\.00/)
  await expect.soft(cell.getByTitle('The dearest priced listing ruled out for this copy. Another has no market price')).toBeVisible()
  /* At 820 the cell is narrow: the pill keeps its icon, and it stays inside the cell with its words whole. */
  await setViewport(page, { width: 820, height: DESK.height })
  await settleFonts(page)
  await settleAnimations(page)
  const fit = await cell.evaluate((el) => {
    const pill = el.querySelector('.bn-pill')!
    const [outer, inner, icon] = [el, pill, pill.querySelector('.bn-icon')!].map((one) => one.getBoundingClientRect())
    return {
      icon: Math.round(icon!.width),
      outside: Math.max(0, Math.round(outer!.left - inner!.left), Math.round(inner!.right - outer!.right)),
      cut: Math.max(0, pill.scrollWidth - pill.clientWidth),
    }
  })
  expect.soft(fit, 'the pill at 820 lost its icon, left its cell or cut its words').toEqual({ icon: 10, outside: 0, cut: 0 })
  await expect(page.locator('.review-group').getByRole('row').filter({ hasText: 'Ahri' })).toContainText(
    /no market price[\s\S]*and 1 more, up to \$10,?000\.00/,
  )
})

test('G then Enter answers the group although the focus was left on Clarify', async ({ page }) => {
  const sent = await open(page, TIES)
  await stubGroupAnswer(page, sent)
  await clarify(page, 'Promo')
  await openClarify(page)
  await page.keyboard.press('Escape')
  await expect(clarifyTrigger(page), 'the closed list did not give the focus back to Clarify').toBeFocused()

  await page.keyboard.press('g')
  await expect(page.locator('.review-group')).toBeVisible()
  await page.keyboard.press('Enter')

  await expect.poll(() => writes(sent).length, 'Enter on the check did not answer the group').toBe(1)
  await expect(clarifyList(page), 'Enter reopened the Clarify list').toBeHidden()
})

/* A second press at the same spot must reach the same button, so a Leave Out moves nothing. The window is tall
 * enough to hold the whole check: a scrolled page is held in place by the browser and would hide a move. */
for (const width of [1440, 820]) {
  test(`no Leave Out moves a photograph or a Leave Out button at ${width}`, async ({ page }) => {
    await open(page, TIES)
    await setViewport(page, { width, height: 2000 })
    await clarify(page, 'Promo')
    await groupPress(page, 4).click()
    const cells = page.locator('.review-group-cell')
    await expect(cells).toHaveCount(4)
    const button = (at: number) => cells.nth(at).getByRole('button', { name: /Leave out|Left out/i })
    /* Each photograph's corner and each button's center, in the window: a button's word may change its width. */
    const places = async () => {
      await settleFonts(page)
      await settleAnimations(page)
      await afterPaint(page)
      return cells.evaluateAll((all) =>
        all.map((cell) => {
          const photo = cell.querySelector('.review-group-photo, .review-group-absent')!.getBoundingClientRect()
          const press = cell.querySelector('button')!.getBoundingClientRect()
          return [photo.x, photo.y, press.x + press.width / 2, press.y].map(Math.round)
        }),
      )
    }
    const pointOf = async (at: number) => {
      const box = (await button(at).boundingBox())!
      return [box.x + box.width / 2, box.y + box.height / 2] as const
    }

    for (let at = 0; at < 4; at += 1) {
      const before = await places()
      expect(await page.evaluate(() => window.scrollY), 'the check scrolled, so a move could be hidden').toBe(0)
      await page.mouse.click(...(await pointOf(at)))
      await expect(button(at)).toHaveText(/Left out/i)
      const after = await places()
      expect(after, `leaving out copy ${at + 1} moved a photograph or a button: ${JSON.stringify(before)} to ${JSON.stringify(after)}`).toEqual(before)
    }

    const point = await pointOf(0)
    await page.mouse.click(...point)
    await expect(button(0)).toHaveText(/Leave out/i)
    await page.mouse.click(...point)
    await expect(button(0), 'the second press at the same spot did not reach the same button').toHaveText(/Left out/i)
  })
}

test('a wrapped set name on a card line ends on its dot', async ({ page }) => {
  /* Twice the long name: the check's line is wide, and once is not sure to wrap in it. */
  const long = (index: number) => tie(index, [
    tieRow('9300061', 'Ahri, Nine-Tailed Fox', '255/298', `${LONG_SET} ${LONG_SET}`, 'Rare', '0.68'),
    tieRow('9300062', 'Ahri, Nine-Tailed Fox', '255/298', ORGANIZED, 'Promo', '90.36'),
  ])
  await open(page, [long(1), long(2)])
  await setViewport(page, { width: 820, height: DESK.height })
  await clarify(page, 'Promo')
  await groupPress(page, 2).click()
  await settleFonts(page)
  await settleAnimations(page)

  const dots = await page.locator('.review-group .bn-cardline-set').evaluateAll((sets) =>
    sets.flatMap((set) => {
      const dot = set.parentElement!.querySelector('.bn-sep')
      const range = document.createRange()
      range.selectNodeContents(set)
      const lines = [...range.getClientRects()]
      if (dot === null || lines.length < 2) return []
      const last = lines[lines.length - 1]!
      const at = dot.getBoundingClientRect()
      const middle = at.top + at.height / 2
      return [middle > last.top && middle < last.bottom && at.left >= last.right - 1 && at.left - last.right < 12]
    }),
  )
  expect(dots.length, 'no set name wraps here, so this case proves nothing').toBeGreaterThan(0)
  expect(dots, 'a wrapped set name\'s dot does not follow its last word').toEqual(dots.map(() => true))
})

/* Over the check, the header's lists close on nothing: Enter is the answer's, and does not open the list again. */
for (const [list, trigger] of [['Clarify', /^Clarify/], ['Work one reason at a time', /^Work one reason at a time/]] as const) {
  test(`the ${list} list closed over the check keeps no focus, and Enter answers the group`, async ({ page }) => {
    const sent = await open(page, WITH_UNLISTED)
    await stubGroupAnswer(page, sent)
    await clarify(page, 'Promo')
    await page.keyboard.press('g')
    await expect(page.locator('.review-group')).toBeVisible()

    const press = page.getByRole('button', { name: trigger })
    await press.click()
    await expect(page.getByRole('dialog', { name: list })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: list })).toBeHidden()
    await afterPaint(page)
    await expect.soft(press, 'the closed list gave the focus back to its control').not.toBeFocused()

    await page.keyboard.press('Enter')
    await expect.poll(() => writes(sent).length, 'Enter on the check did not answer the group').toBe(1)
    await expect(page.getByRole('dialog', { name: list }), 'Enter opened the list again').toBeHidden()
  })
}

test('no double press and no doubled key writes a clarified group past its check', async ({ page }) => {
  const sent = await open(page, TIES)
  await stubGroupAnswer(page, sent)
  await clarify(page, 'Promo')

  await expect(groupPress(page, 4)).toBeVisible()
  await groupPress(page, 4).dblclick()
  await expect(page.locator('.review-group')).toBeVisible()
  await afterPaint(page)
  expect(writes(sent), 'a double press wrote past the check').toEqual([])

  await page.keyboard.press('Escape')
  await expect(page.locator('.review-group')).toHaveCount(0)
  await page.keyboard.press('g')
  await page.keyboard.press('g')
  await expect(page.locator('.review-group')).toBeVisible()
  await afterPaint(page)
  expect(writes(sent), 'a doubled key wrote past the check').toEqual([])

  /* Enter on a button of the check that is not the answer does that button's own act. */
  const leaveOut = page.locator('.review-group-cell').first().getByRole('button', { name: /Leave out/i })
  await leaveOut.focus()
  await page.keyboard.press('Enter')
  await afterPaint(page)
  expect(writes(sent), 'Enter on Leave Out answered the group').toEqual([])
  await expect(page.locator('.review-group-cell').first().getByRole('button', { name: /Left out/i })).toBeVisible()
  await expect(
    page.locator('.review-group-cell').first().getByRole('button', { name: /Left out/i }),
    'a keyboard press on Leave Out lost its place',
  ).toBeFocused()

  await page.getByRole('button', { name: /One at a time/ }).focus()
  await page.keyboard.press('Enter')
  await afterPaint(page)
  expect(writes(sent), 'Enter on One at a time answered the group').toEqual([])
  await expect(page.locator('.review-group')).toHaveCount(0)
})

/* The second click of a double press must not put the copy back, or the next answer takes it. */
for (const hand of [{ name: 'by mouse', width: 1440, touch: false }, { name: 'by two taps', width: 820, touch: true }]) {
  test.describe(`a double press on Leave Out ${hand.name}`, () => {
    test.use({ hasTouch: hand.touch })

    test(`a double press ${hand.name} at ${hand.width} leaves the copy out, and the next Enter answers without it`, async ({ page }) => {
      const sent = await open(page, TIES)
      await stubGroupAnswer(page, sent)
      await setViewport(page, { width: hand.width, height: DESK.height })
      await clarify(page, 'Promo')
      await groupPress(page, 4).click()

      const cell = page.locator('.review-group-cell').filter({ hasText: 'Ahri' })
      const button = cell.getByRole('button', { name: /Leave out|Left out/i })
      /* The locator's own press checks that nothing covers the button, and scrolls until nothing does. */
      if (hand.touch) {
        await button.tap()
        await button.tap()
      } else {
        await button.dblclick()
      }
      await afterPaint(page)
      await expect.soft(button, 'the second press of a double press put the copy back').toHaveText(/Left out/i)

      await page.keyboard.press('Enter')
      await expect.poll(() => writes(sent).length, 'Enter after a double press on Leave Out did not answer the group').toBe(1)
      const body = writes(sent)[0]!.body as { answers: { index: number; sku: string }[] }
      expect(body.answers.map((one) => `${one.index}:${one.sku}`).sort(), 'the answer took the left-out copy').toEqual([
        '2:9300021',
        '3:9300031',
        '6:9300021',
      ])
    })
  })
}

test('an Enter held from the press that opened the check does not answer the group, and a fresh Enter does', async ({ page }) => {
  const sent = await open(page, TIES)
  await stubGroupAnswer(page, sent)
  await clarify(page, 'Promo')

  await groupPress(page, 4).focus()
  await page.keyboard.down('Enter')
  await expect(page.locator('.review-group')).toBeVisible()
  /* A second keydown with no keyup between is the repeat of a held key. */
  await page.keyboard.down('Enter')
  await afterPaint(page)
  expect(writes(sent), 'a held Enter wrote past the check').toEqual([])
  await page.keyboard.up('Enter')

  await page.keyboard.press('Enter')
  await expect.poll(() => writes(sent).length, 'a fresh Enter on the check answers it').toBe(1)
})

test('Leave out takes a copy out of the answer, and the write carries the kept listings and the facts', async ({ page }) => {
  const sent = await open(page, WITH_UNLISTED)
  await stubGroupAnswer(page, sent)
  await clarify(page, 'Promo')
  await groupPress(page, 4).click()

  const check = page.locator('.review-group')
  const cells = page.locator('.review-group-cell')

  /* With every copy left out, the check says so and counts no zero. */
  await expect(cells).toHaveCount(4)
  for (let at = 0; at < 4; at += 1) await cells.nth(at).getByRole('button', { name: /Leave out/i }).click()
  await expect.soft(check.getByRole('heading', { level: 2 }), 'the title of an empty answer').toHaveText('Every Card Is Left Out')
  await expect.soft(page.locator('.review-group-confirm'), 'the button of an empty answer').toContainText('No Card to Answer')
  await expect(page.locator('.review-group-confirm')).toBeDisabled()
  await expect.soft(check, 'the check counts zero cards').not.toContainText(/all 0/i)
  /* The words that keep a room unseen stay in the text, so these read what is drawn. */
  const drawn = { useInnerText: true }
  const stays = 'Every card stays in the queue, with every listing it had.'
  await expect.soft(check, 'a sentence still says that a press answers').not.toContainText(/press answers/i, drawn)
  await expect.soft(check).toContainText('No card is answered', drawn)
  await expect.soft(check.getByText(stays), 'the bar does not say that every card stays').toBeVisible()
  await expect.soft(page.locator('.review-group-confirm'), 'the off button does not say why').toHaveAccessibleDescription(stays)
  for (let at = 0; at < 4; at += 1) {
    await expect.soft(cells.nth(at), 'a left-out photograph still says a listing is ruled out').not.toContainText('Ruled out', drawn)
  }
  for (const name of ['Ahri', 'Blue Sentinel', 'Lillia']) {
    await expect.soft(check.getByRole('row').filter({ hasText: name }), `the left-out ${name} line still shows an amount`).not.toContainText('$', drawn)
  }
  for (let at = 0; at < 4; at += 1) await cells.nth(at).getByRole('button', { name: /Left out/i }).click()

  await cells.filter({ hasText: 'Ahri' }).getByRole('button', { name: /Leave out/i }).click()

  await expect(check).toContainText('Answer all 3 together?')
  await expect(page.locator('.review-group-confirm')).toContainText('Answer all 3 together')
  await expect(check.getByRole('row').filter({ hasText: 'Ahri' })).toContainText(/left out/i)
  await expect(check).toContainText('$4.30')
  await expect(check, 'the sum still counts the left-out copy').not.toContainText('$4.98')

  /* Enter after a pointer press on Leave Out is the answer's, not a second press that puts the copy back. */
  await page.keyboard.press('Enter')
  await expect.poll(() => writes(sent).length, 'Enter after a click on Leave Out did not answer the kept cards').toBe(1)
  const body = writes(sent)[0]!.body as { answers: { index: number; sku: string }[]; facts?: unknown }
  expect(body.answers.map((one) => `${one.index}:${one.sku}`).sort()).toEqual(['2:9300021', '3:9300031', '6:9300021'])
  expect(body.facts, 'the route is not told which facts chose the listings').toEqual([{ field: 'rarity', value: 'Promo' }])
})

test('the receipt of a clarified group says the count and the clarification, and Undo takes every card back', async ({ page }) => {
  const sent = await open(page, TIES)
  await stubGroupAnswer(page, sent)
  await clarify(page, 'Promo')
  await groupPress(page, 4).click()
  await page.locator('.review-group-cell').filter({ hasText: 'Lillia' }).getByRole('button', { name: /Leave out/i }).click()
  await page.locator('.review-group-confirm').click()

  const receipt = page.locator('.review-receipt')
  await expect(receipt).toContainText('Answered all 3 together')
  await expect(receipt).toContainText(/Not Promo|1 clarification/i)
  await expect(receipt, 'the receipt shows a reason code').not.toContainText('set_ambiguous')

  await receipt.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => reversals(sent).sort()).toEqual(['/review/2/1/answer', '/review/2/2/answer', '/review/2/6/answer'])

  /* The copy that was left out is under the facts again, so the header offers every copy and rules its listings out. */
  await expect(groupPress(page, 4), 'the left-out copy stayed outside the facts after Undo').toBeVisible()
  await groupPress(page, 4).click()
  const lillia = page.locator('.review-group').getByRole('row').filter({ hasText: 'Lillia' })
  await expect(lillia).toContainText('$90.36')
  await expect(lillia).not.toContainText(/left out/i)
})

test('a refused clarified group says what the server said, keeps the check, and offers the reload', async ({ page }) => {
  await open(page, TIES)
  const place = 'Box 2, Section 1, Card 1'
  const message =
    '1 of 4 cards refused, so the whole group is refused and nothing was written. Reload the queue and filter again — the store has ' +
    `moved past the screen that drew this group. ${place} has already been answered and is no longer in a queue. Reload the queue — ` +
    'the answer may have come from the other device.'
  await page.route(/\/group-answer$/, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'group_entry_refused', message, data: { stale: true } } }) }),
  )
  await clarify(page, 'Promo')
  await groupPress(page, 4).click()
  await page.locator('.review-group-confirm').click()

  const refusal = page.locator('.review-refusal')
  await expect(refusal).toContainText(place)
  await expect(refusal.getByRole('button', { name: /Reload the Queue/ })).toBeVisible()
  await expect(page.locator('.review-group-cell'), 'a refused group dropped a card').toHaveCount(4)
  await expect(page.locator('.review-receipt'), 'a refused group drew a receipt').toHaveCount(0)
})

test('a clarification lasts for this sitting only, and a card that comes later is not swept up', async ({ page }) => {
  await open(page, TIES)
  const later = [...TIES, ahri(7)]
  let queue: Entry[] = TIES
  await page.route(/\/queues$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: queue, parked: [] }) }),
  )
  const stored = async () =>
    JSON.stringify([(await page.context().storageState()).origins, await page.evaluate(() => Object.entries(sessionStorage).sort())])
  await expect(clarifyTrigger(page), 'Review has no Clarify control').toBeVisible()
  const before = await stored()

  await clarify(page, 'Promo')
  await expect(groupPress(page, 4)).toBeVisible()
  expect(await stored(), 'a fact was stored on the device').toBe(before)

  queue = later
  await page.keyboard.press('r')
  await expect(page.getByRole('button', { name: /Queue, 6/i })).toBeVisible()
  await expect(groupPress(page, 5), 'a card that came later was swept up by an old fact').toHaveCount(0)

  await page.reload()
  await expect(page.locator('.review-card')).toBeVisible()
  await expect(page.locator(VIEW), 'a fact outlived a reload').not.toContainText('Ruled out')
  await expect(groupPress(page, 5)).toHaveCount(0)
  await expect(groupPress(page, 4)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Remove.*Not Promo/i })).toHaveCount(0)
})

test('a parked card, or a card whose two readings disagree, is never counted by a fact and never answered with the group', async ({ page }) => {
  const pick = { name: 'Ahri, Alluring', number: '066/298', set: 'Origins', reason: 'the name differs' }
  /* Each held card has the same two rows as `ahri`, so only its hold keeps the fact off it. */
  const found = ahri(14)
  const held: Entry[] = [
    { ...ahri(10), reason: 'name_disputed' },
    { ...ahri(11), reason: 'free_reader_disagrees' },
    { ...ahri(12), reason: 'readers_disagree' },
    { ...ahri(13), reason: 'low_confidence', read: { ...ahri(13).read, matcher_pick: pick } },
    { ...found, candidates: found.candidates.map((row, at) => ({ ...row, found_by: at === 0 ? ('number' as const) : ('name' as const) })) },
    /* A card with no listing: its rows are guesses. */
    { ...ahri(15), reason: 'no_catalog_row' },
  ]
  /* `low_confidence` with no second reader's pick is an ordinary tie, and a fact does answer it. */
  const unsure: Entry = { ...ahri(9), reason: 'low_confidence' }
  /* A held card heads the queue, so it is the card on the screen. */
  const sent = await open(page, [...held, ...TIES, unsure], [ahri(8)])
  await stubGroupAnswer(page, sent)
  await openClarify(page)
  await expect.soft(choice(page, 'Promo'), 'a parked card or a card with two readings is counted').toContainText(/5 ready/)
  await choice(page, 'Promo').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.review-candidate')).toHaveCount(2)
  await expect.soft(page.locator('.review-candidate').filter({ hasText: 'Ruled out' }), 'a card with two readings has a listing ruled out').toHaveCount(0)

  await page.getByRole('button', { name: /Answer all \d+ together/i }).click()
  await page.locator('.review-group-confirm').click()
  await expect.poll(() => writes(sent).length).toBe(1)
  const answered = (writes(sent)[0]!.body as { answers: { index: number }[] }).answers.map((one) => one.index)
  expect(answered.sort((a, b) => a - b), 'the group holds a card that a fact must not answer').toEqual([1, 2, 3, 6, 9])
})

/* A card whose number has no listing, offered the cards it may be. */
const guessed = (at: number, rows: number, read: Partial<Record<'name' | 'number', string | null>> = {}): Entry => {
  const base = entry(at, 'no_catalog_row', '8.75', Array.from({ length: rows }, (_, n) => candidate(at * 3 + n * 3, '8.75')))
  return { ...base, read: { ...base.read, ...read } as Entry['read'] }
}

test('a card with no listing that offers cards says they carry the name, and the search stays one press away', async ({ page }) => {
  const sent = await open(page, [guessed(1, 2)])
  const card = page.locator('.review-card')
  const sentence = page.locator('.review-sentence')

  await expect(page.locator('.review-candidate')).toHaveCount(2)
  await expect.soft(sentence, 'the number that has no listing is not said').toContainText('014/132')
  await expect.soft(sentence, 'two finishes of one card are not said as one card').toContainText('This card carries the name Snorlax.')
  await expect.soft(sentence, 'two finishes of one card are said as more cards').not.toContainText(/these cards/i)
  await expect.soft(card, 'it says there is no listing above the cards it offers').not.toContainText(/no listing (on TCGplayer|for this card)/i)
  await expect.soft(sentence, 'cards found by name are said to be found by the picture').not.toContainText(/picture|photo|image|looks? (like|alike)/i)
  await expect(card.getByRole('button', { name: /Search/ }), 'the search is not named beside the cards').toBeVisible()
  expect(sent.filter((one) => one.url.includes('/catalog?')), 'the search opened itself over offered cards').toEqual([])
  await page.keyboard.press('l')
  await expect.poll(() => sent.filter((one) => one.url.includes('/catalog?')).length, 'L does not open the search').toBe(1)
})

test('a card with no listing and no number read offers cards without saying there is no listing', async ({ page }) => {
  await open(page, [guessed(1, 2, { number: null }), guessed(2, 2, { number: null }), entry(5, 'low_confidence', '1.10', [candidate(0, '1.10')])])
  await expect(page.locator('.review-candidate')).toHaveCount(2)
  await expect(page.locator('.review-card'), 'it says there is no listing above the cards it offers').not.toContainText(/no listing (on TCGplayer|for this card)/i)

  /* The reason's short label stands in the Next tooltip, the Queue list and the reason filter too. */
  await expect.soft(page.locator('.review-next'), 'the Next tooltip says there is no listing').toHaveAttribute('title', /Listing not matched$/)
  await page.getByRole('button', { name: /Queue, 3/i }).click()
  await expect.soft(page.locator('.review-row-reason[title="no_catalog_row"]'), 'a Queue row says there is no listing').toHaveText(['Listing not matched', 'Listing not matched'])
  await page.keyboard.press('Escape')
  await page.locator('.review-filters .bn-filterbar-trigger').click()
  await page.locator('.bn-filterbar-popover .bn-fchip > .bn-pick').click()
  /* The reasons stand in the order of the words they show. */
  await expect.soft(page.locator('.bn-pick-opt'), 'the reason filter says there is no listing, or sorts by other words').toContainText(['Listing not matched', 'Low confidence read'])

  /* One reason whose cards show two labels is two choices, each with its own count, and each works only its cards. */
  await open(page, [guessed(1, 2), entry(4, 'no_catalog_row', '8.75', []), guessed(2, 2), entry(5, 'low_confidence', '1.10', [candidate(0, '1.10')])]) // a later route for /queues wins over the earlier one
  await page.reload()
  await page.locator('.review-filters .bn-filterbar-trigger').click()
  await page.locator('.bn-filterbar-popover .bn-fchip > .bn-pick').click()
  await expect(page.locator('.bn-pick-opt'), 'one choice holds two labels, or a count is wrong').toHaveText([/^Listing not matched\D*2$/, /^Low confidence read\D*1$/, /^No listing on TCGplayer\D*1$/])
  await page.locator('.bn-pick-opt', { hasText: 'No listing on TCGplayer' }).click()
  await expect(page.locator('.review-photo'), 'the choice did not take the screen to its own card').toHaveAttribute('alt', /Card 4$/)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Queue, /i }).click()
  await expect(page.locator('.review-row[data-filtered-out="true"]'), 'the Queue list does not dim the cards of the other choices').toHaveCount(3)
})

test('offered cards are said to carry the name only when every card on screen holds it', async ({ page }) => {
  const sentence = page.locator('.review-sentence')
  const pick = { name: 'Quillon Drake', number: '003/298', set: 'Origins', reason: 'the name differs' }
  /* A card with no listing that the free reader also picked for, offered rows of these names. */
  let numbers: string[] = []
  const show = async (name: string | null, ...rows: string[]): Promise<void> => {
    const base = guessed(1, rows.length, { name })
    const candidates = base.candidates.map((row, at) => ({ ...row, name: rows[at]!, number: numbers[at] ?? row.number }))
    await open(page, [{ ...base, candidates, read: { ...base.read, matcher_pick: pick } }]) // a later route for /queues wins over the earlier one
    await page.reload()
    await expect(page.locator('.review-candidate')).toHaveCount(rows.length)
  }
  const carries = /(carry|carries|share|match(es)?|with) (the|this|that) name/i

  await show(null, 'Snorlax', 'Snorlax')
  await expect.soft(sentence, 'a blank read name is said to be carried').not.toContainText(carries)
  await expect.soft(sentence, 'one card is said as more cards').toContainText('Check the card below against the photograph.')

  for (const [name, what, check, ...rows] of [
    ['Zorblat Keepr', 'a near spelling', 'the card below', 'Zorblat Keeper'],
    ['Zorblat Keeper', 'one row of another name', 'each card', 'Zorblat Keeper', 'Quillon Drake'],
    ['Zorblat Keeper', 'the name inside a longer word', 'the card below', 'Zorblat Keepers'],
  ] as [string, string, string, ...string[]][]) {
    await show(name, ...rows)
    await expect.soft(sentence, `${what}: the read name is not told apart from the rows`).toContainText(`The name read is ${name}. Check ${check} against the photograph.`)
    await expect.soft(sentence, `${what}: the rows are said to carry the name`).not.toContainText(carries)
    await expect.soft(sentence, `${what}: the rows are said to look like the photograph`).not.toContainText(/looks? (like|alike)/i)
  }

  /* A half of a name after its comma holds it, and so does another case or an accent. */
  await show('Keeper of Storms', 'Zorblatimus, Keeper of Storms', 'Vex, KEEPER OF STÓRMS')
  await expect.soft(sentence, 'rows that hold the name are not said to carry it').toContainText('These cards carry the name Keeper of Storms.')
  await expect.soft(sentence, 'the rows are said to look like the photograph').not.toContainText(/looks? (like|alike)/i)

  /* One name under two numbers is two cards. */
  numbers = ['014/132', '015/132']
  await show('Snorlax', 'Snorlax', 'Snorlax')
  await expect.soft(sentence, 'two cards of one name are said as one card').toContainText('These cards carry the name Snorlax.')
})

test('cards with no listing are never offered as a group, though each shows one card', async ({ page }) => {
  await open(page, [guessed(1, 1), guessed(2, 1)])
  await expect(page.locator('.review-candidate')).toHaveCount(1)
  await expect(groupPress(page, 2), 'a guessed row made a group').toHaveCount(0)
})
