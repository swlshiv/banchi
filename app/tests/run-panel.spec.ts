// Protects: The pipeline (identify, join, emit, reconcile) is reachable from a screen, and the button that spends money does not exist until the free preview answers.
// Governs: D32, D33, D36, D56, D65, D174, D180, D291
import { readFileSync } from 'node:fs'
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { revealServerSaid, sealEveryTest, stubStore, expectSizedPhoto, stubSignIn, undoSignIn, signInThenTriedAgain, SIGN_IN_PRESS, offerReload, offered, openScreen, PLAIN_SCREEN, pageBuiltFrom, serverNames, SERVER_STATUS } from './shell'
import { NAMED_RUNS, NO_FREE_FIELDS, cropPreviewPayload, matchState, runRow, stubMatchState } from './routeFixtures'
import { HAIKU_NAME_TOOLTIP, MATCHER_NAME_TOOLTIP } from '../src/engines'
import type { MatchState } from '../src/types'
import { expectOneStagger } from './staggerCheck'
import { afterPaint, settleMotion } from './motionSettled'
import { boxTitle } from '../src/kit/dataRules'
import { readAfterPost, recordSent } from './wireOrder'
import { setViewport } from './phoneSwitch'
import { expectPressesReach } from './noticePresses'

/* THE PIPELINE IS REACHABLE FROM A SCREEN, ASSERTED WHERE NOTHING ELSE CAN SEE IT.
 *
 * `CLAUDE.md`'s hard rule — "A ROUTE IS NOT A FEATURE. Nothing is built until it is reachable
 * from a screen" — was written after three tested routes turned out to have no control
 * anywhere. The pipeline was the larger instance of the same thing and nobody had counted it:
 * `./banchi identify | join | emit | reconcile` has existed since step 4, has been through a
 * real 53-card run and a real 544-card run, and until now could only be reached by somebody
 * typing at a terminal. `docs/GATES.md` records what that cost — "the owner had no visibility
 * into emitted import files; their names exist only in CLI output the owner never sees when
 * someone else drives the commands."
 *
 * THE MONEY GATE IS WHAT THIS FILE MOSTLY ASSERTS, and the strongest assertion in it is a
 * NEGATIVE one: before the free preflight has answered, the control that spends does not
 * exist. Not disabled — absent. A disabled button is one attribute away from being pressable
 * and it is the kind of attribute a later refactor removes without noticing; an element that
 * is not rendered has to be deliberately re-added.
 *
 * NO REAL REQUEST IS EVER MADE, which matters more here than on any other screen in the
 * product: one of these routes spends money. Every route is intercepted, the spend route is
 * intercepted with a body assertion rather than a call, and the test would fail at the fetch
 * if the screen reached a route this file does not name.
 *
 * OWNER-SIDE, so no floor from `docs/DESIGN.md`'s Fulfillment table is asserted — that table
 * governs `#/fulfillment` and `app/tests/fulfillment.spec.ts` is its instrument.
 *
 * NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is seven Python tests
 * at the Stop hook; this starts a browser. `make design-check` runs it.
 */

/* `#/runs` SINCE 2026-08-29, AND IT WAS `#/inventory` FOR EVERY ASSERTION IN THIS FILE BEFORE
 * THAT. The owner gave the pipeline a route of its own between Capture and the review queue;
 * `Runs.tsx` is the screen and `RunPanel` is unchanged inside it. What moved in this file is
 * two constants and one new step in `open` — the box is picked from a strip here instead of
 * being whatever shelf the walk happened to land on, which is the visible half of the trade
 * D33 argued against and the owner accepted. */
const VIEW_ROUTE = '/#/runs'
/* D291: this content is a Sheet's body now, not a route's own <main>. */
const VIEW = '.review-runs-sheet .runs'

/** What `identify --dry-run` prints, cut to the lines the panel parses out of it.
 *
 *  THE REAL SHAPE, because the parse is `server/pipeline_routes.py`'s and it is a regex over
 *  this exact layout. A fixture that invented a friendlier format would assert that the panel
 *  can render numbers, which was never in doubt, instead of that it can read the ones the
 *  command actually prints. */
const PREFLIGHT_CONSOLE = [
  'capture dir     /tmp/box9',
  'photographs     40',
  'cache hits      4',
  'to send         36',
  'payload         12.1 MB in 1 batch chunk(s)',
  'estimated cost  $0.42',
  'prompt          1ef974bf511d',
  '',
  '--dry-run: nothing submitted, nothing written.',
].join('\n')

type Wire = { method: string; path: string; body: unknown }

/** One card, in the shape `GET /inventory` answers with — every field, not the handful this
 *  file reads.
 *
 *  A PARTIAL FIXTURE HERE DOES NOT FAIL PARTIALLY, it crashes the screen: `BoxOps` reads
 *  `sections_detail.length` and the walk reads `set_hint.trim()`, so a record missing either
 *  takes the whole route down and every assertion below fails with "element not found" —
 *  which reads exactly like an unregistered route and sent this file's first draft looking in
 *  the wrong place. `app/tests/inventory.spec.ts:card` is the reference shape. */
function inventoryPayload() {
  const box = 9
  return {
    cards: {
      '9/1': {
        box,
        index: 1,
        label: `Box ${box} · Section 1 · Card 1`,
        section: 1,
        card: 1,
        place: {
          located: true,
          label: `Box ${box} · Section 1 · Card 1`,
          box,
          index: 1,
          section: 1,
          card: 1,
          box_name: null,
          section_start: 1,
          section_end: 1,
          box_total: 1,
          box_closed: false,
          fraction: 0,
          neighbors: null,
          section_gaps: 0,
        },
        photo: `photos/${box}/1.jpg`,
        set_hint: 'ME01',
        metadata_finish: 'normal',
        game: 'pokemon',
        rarity_claim: null,
        note: null,
        captured_at: '2026-08-24T01:00:00+00:00',
        capture_id: 'cap-1',
        name: 'Thievul',
        number: '090',
        printed_total: '132',
        confidence: null,
        sku: null,
        condition: null,
        state: 'captured',
        state_at: '2026-08-24T01:00:00+00:00',
        retire_reason: null,
        run: null,
      },
    },
  }
}

/** Stub the whole server and open the screen.
 *
 *  `to_send` and `estimate_usd` are parameters because the two most interesting states of this
 *  panel are "there is something to spend on" and "everything is cached, so there is nothing to
 *  spend" — and the second is the one a screen gets wrong by drawing a confirm anyway. */
/** WHAT THE TWO MONEY ROUTES RECEIVE — the selection itself, flat on the body, with the
 *  reading beside it. It was `{ scopes: [{box, indices?, crop?, max_edge?}] }`; a send is one
 *  selection now, and `box` is a term that is an array even for one drawer so a reader never
 *  has to ask which shape it got. */
type SelectionBody = {
  engine?: string
  reread_matcher?: boolean
  confirm?: unknown
  box?: number[]
  keys?: string[]
  state?: string
  crop?: boolean
  max_edge?: number
}

/** The position keys a quote names (`keys` on `POST /pipeline/preflight`): the cards the server resolved for the selection,
 *  and the ones the Start must send. A `keys` selection echoes its own list. */
const quotedKeys = (body: SelectionBody): string[] => body.keys ?? (body.box ?? [9]).flatMap((box) => [`${box}/1`, `${box}/3`])

async function open(
  page: Page,
  options: {
    toSend?: number
    estimate?: number
    /** How many of the box's cards the cache already owns. Its own option because the sentence
     *  about the cache is drawn ONLY above zero, and a fixture that could not say zero could
     *  only ever assert the visible half of that. */
    cacheHits?: number
    /** Text ahead of the preflight's own report, to make its log taller than its well. */
    consoleLead?: string
    /** Fields to override on the OPEN run's detail. Passed through here rather than by
     *  registering a competing `page.route` before the call — Playwright matches handlers in
     *  reverse registration order, so a route set up first is the one that loses, which made a
     *  test that looked correct silently assert against this function's fixture. */
    detail?: Record<string, unknown>
    /** The run list reports a live run, which is the one state that opens the fold by itself. */
    live?: boolean
    /** The game the previewed card claims. `riftbound` is the state where the registry
     *  refuses a band — a cut with no strip, and a sentence saying why. */
    previewGame?: string
    /** An EMPTY run list, which is the state the panel could not draw its own steps in until
     *  2026-08-25. Distinct from omitting the option: `[]` means "no runs on disk", where
     *  `undefined` means "the ordinary one-run fixture". */
    runs?: unknown[]
    /** Boxes whose child could not be spawned, in the shape `POST /pipeline/identify` answers
     *  with. A partial send is the one failure no validation can pre-empt (D180), so it is the
     *  one the screen has to draw rather than swallow. */
    failed?: { code: string; message: string }[]
    /** A live submission already holding cards in this press (D174). Null by default: it is
     *  the courtesy half of the money guard and the WHOLE of it since the box-level `busy_run`
     *  went, so the case that used to set `busyRun` sets this instead. */
    claimed?: {
      cards: number
      receipts: string[]
      runs: string[]
      sentence: string
      /** The box numbers of the held cards. */
      boxes?: number[]
      /** How many of the cards no run goes on with. */
      stopped_cards?: number
      /** No holder of these cards runs any more. */
      stopped?: boolean
      /** When the holder started, as the claim row has it. */
      started_at?: string
    } | null
    /** Live submission claims, in the shape `GET /pipeline/submissions` answers with
     *  (D174). Empty by default: nothing in this file is about a claim, and
     *  a healthy store holds none. It is an option rather than a constant so the one case
     *  below that needs the panel drawn can have it. */
    claims?: {
      receipt: string
      run: string | null
      pid: number
      started_at: string
      cards: number
      sample: string[]
      capture_dir: string | null
      holder_alive: boolean
    }[]
    /** Where to open. `VIEW_ROUTE` (`#/runs`) by default; `#/runs?state=captured` is
     *  `standing.ts`'s own link and is what a case bookmarking the composer's default scope
     *  passes here. */
    at?: string
    /** What `POST /pipeline/runs/<name>/match` answers (flow interview, Q4). Recorded into the
     *  wire either way, so a case can assert that the match ran with nobody pressing — or that
     *  it did not. Default: not waiting, which changes nothing on screen. */
    match?: (body: Record<string, unknown>) => unknown
    /** Answers `POST /pipeline/runs/<name>/match` with a refusal or a 5xx instead of `match`'s answer, so a case can press
     *  Try again against a failure. The press is still recorded into the wire. */
    matchFailure?: { status: number; code: string }
    /** Answers a CONFIRMED `POST /pipeline/identify` (the composer's Start) with a refusal or a 5xx, in place of the started run.
     *  The preflight's own unconfirmed press is untouched. The press is still recorded into the wire. */
    startFailure?: { status: number; code: string }
    /** `GET /pipeline/match`: the free reader's state. PREPARED by default, which is what a free
     *  quote needs; a case about the not-prepared state passes `{ ready: false, ... }`. */
    matchState?: Partial<MatchState>
    /** What a FREE quote answers (the matcher-first press): cards the free reader takes and cards
     *  that go to the paid second look, per drawer, and whether the pass was measured. A paid quote
     *  carries none of them. */
    free?: {
      freeRead?: number
      secondLook?: number
      measured?: boolean
      unread?: Record<string, number>
      /** A dry run over a long selection: the matcher does not run, so the quote states no count and no cost. */
      uncounted?: boolean
      /** The most a long free quote can cost (every card a second look), named when no count is. */
      ceiling?: number
    }
    /** Cards the free reader already answered in this selection: the paid press's ask. */
    matcherRead?: number
    /** What `POST /pipeline/match/prepare` answers. Recorded into the wire, never started. */
    prepare?: unknown
    /** The card count the started run answers with: the SERVER's own count of what it took. */
    sentCards?: number
  } = {},
): Promise<Wire[]> {
  const wire: Wire[] = []
  const record = (method: string, url: string, body: unknown) =>
    wire.push({ method, path: new URL(url).pathname, body })

  await stubMatchState(page, matchState(options.matchState))
  await page.route(/\/pipeline\/match\/prepare$/, async (route) => {
    record('POST', route.request().url(), route.request().postDataJSON())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options.prepare ?? { started: true, pid: 4242 }),
    })
  })

  await page.route(/\/pipeline\/runs\/[^/]+\/match$/, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
    record('POST', route.request().url(), body)
    if (options.matchFailure !== undefined) {
      await route.fulfill({
        status: options.matchFailure.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: options.matchFailure.code, message: 'The server said no.' } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify((await options.match?.(body)) ?? { ran: false, reason: 'not_waiting', summary: runRow() }),
    })
  })

  /* THE SPEND ROUTE, INTERCEPTED AND NEVER CALLED. The body is recorded so the assertion can
     read what the screen would have sent — the strongest thing a browser test can say about a
     route it must not actually reach. */
  await page.route(/\/pipeline\/identify$/, async (route) => {
    const body = route.request().postDataJSON() as SelectionBody
    record('POST', route.request().url(), body)
    if (body.confirm === true && options.startFailure !== undefined) {
      await route.fulfill({
        status: options.startFailure.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: options.startFailure.code, message: 'The server said no.' } }),
      })
      return
    }
    /* ONE RUN, WHERE IT USED TO ECHO ONE PER LEG. A send is one selection, so one child
       starts and `failed` is empty on every success — it is kept because the screen's
       partial-send notice is one length check.
       THE RUN IS STILL DERIVED FROM THE REQUEST rather than fixed: a constant would pass
       whether the screen sent the drawers it was showing or something else entirely. */
    const drawers = body.box ?? []
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        started: [
          {
            run: `2026-08-24-${drawers.length === 1 ? `box${drawers[0]}` : 'store'}-02`,
            path: '/tmp/runs/2026-08-24-store-02',
            pid: 4242,
            selection: body,
            scope: drawers.length === 1 ? { box: drawers[0], whole_box: true, cards: null } : null,
            cards: options.sentCards ?? 40,
            argv: [],
          },
        ],
        failed: options.failed ?? [],
      }),
    })
  })

  /* THE PREVIEW, WHICH IS FREE AND IS FIRED ON EVERY CHIP PRESS. Recorded like the rest so an
     assertion can read WHICH reading the picture was drawn for — the failure worth forbidding
     is a strip that keeps describing the previous pair, which is the estimate's stale-figure
     defect one control higher up. */
  await page.route(/\/pipeline\/crop-preview$/, async (route) => {
    const body = route.request().postDataJSON()
    record('POST', route.request().url(), body)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        cropPreviewPayload(
          Boolean(body?.crop),
          Number(body?.max_edge),
          Number(body?.offset ?? 0),
          options.previewGame ?? 'pokemon',
        ),
      ),
    })
  })

  /* ONE QUOTE, AND THE TOTAL IS THE SERVER'S. The response was a LIST of legs with a summed
     total; a send is one selection now, so there is one thing being quoted and the figures live
     only in `total` — one place for the numbers, which is what stops a screen reading the first
     leg and calling it the total.
     THE FIGURES SCALE WITH THE DRAWERS ASKED FOR, so a fixture cannot pass a screen that sent
     something other than what it was showing. */
  /* REVIEW'S IDENTIFY STRIP (D291) asks which cards a spend would buy, on arrival, whenever a
     tick list was handed over. Answered with the keys it was asked about: this file is about
     the Runs sheet, and `review.spec.ts` owns the strip. */
  await page.route(/\/pipeline\/waiting$/, async (route) => {
    const body = route.request().postDataJSON() as { keys?: string[] }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ keys: body.keys ?? [], claimed: 0 }),
    })
  })

  await page.route(/\/pipeline\/preflight$/, async (route) => {
    const body = route.request().postDataJSON() as SelectionBody
    record('POST', route.request().url(), body)
    const drawers = body.box ?? []
    const legs = Math.max(1, drawers.length)
    const perBox = options.toSend ?? 36
    const perBoxMoney = options.estimate ?? 0.42
    /* A FREE QUOTE IS THE ONE THE BODY ASKS FOR: `engine` is on the wire, so the fixture answers the
       way the server would and a screen that sent the wrong engine reads the wrong figures. */
    const free = body.engine === 'marqo-b'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        exit_code: 0,
        selection: body,
        keys: quotedKeys(body),
        sentence: drawers.length > 0 ? `box ${drawers.join(', ')}` : 'captured',
        scope: drawers.length === 1 ? { box: drawers[0], whole_box: true, cards: null } : null,
        capture_dirs: ['/tmp/captures/cards'],
        console: (options.consoleLead ?? '') + PREFLIGHT_CONSOLE,
        claimed: options.claimed ?? null,
        total: {
          photographs: 40 * legs,
          cache_hits: (options.cacheHits ?? 4) * legs,
          to_send: perBox * legs,
          estimate_usd: options.free?.uncounted ? null : Number((perBoxMoney * legs).toFixed(2)),
          cards: 40 * legs,
          ...NO_FREE_FIELDS,
          matcher_read: free ? null : options.matcherRead ? options.matcherRead * legs : null,
          ...(free
            ? {
                can_read: perBox * legs,
                free_read: options.free?.uncounted ? null : (options.free?.freeRead ?? 30) * legs,
                second_look: options.free?.uncounted
                  ? null
                  : (options.free?.secondLook ?? perBox - (options.free?.freeRead ?? 30)) * legs,
                second_look_measured: options.free?.uncounted ? null : (options.free?.measured ?? true),
                unread: options.free?.unread ?? {},
                ceiling_usd: options.free?.uncounted ? (options.free?.ceiling ?? null) : null,
              }
            : {}),
        },
      }),
    })
  })

  await page.route(/\/pipeline\/runs\/[^/]+\/(join|emit|reconcile)$/, async (route) => {
    record('POST', route.request().url(), route.request().postDataJSON())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        exit_code: 0,
        step: 'join',
        run: '2026-08-24-box9-01',
        console: 'would queue      3 card(s)',
        dry_run: true,
        files: [],
        summary: runRow(),
      }),
    })
  })

  await page.route(/\/pipeline\/runs\/[^/]+$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...runRow(),
        console: 'identified      40/40',
        files: [
          { name: 'import-listed.csv', bytes: 2048, modified: 0, is_import: true },
          // A NON-IMPORT ARTEFACT, so the absence asserted above is not vacuous: the
          // list still renders here, it just does not carry the CSVs any more.
          { name: 'reconcile.txt', bytes: 900, modified: 0, is_import: false },
        ],
        manifest: {},
        ...(options.detail ?? {}),
      }),
    })
  })

  await page.route(/\/pipeline\/runs$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        runs:
          options.runs ??
          [runRow(options.live ? { live: true, pid: 999, phase: 'identifying' } : {})],
      }),
    })
  })

  /* THE CLAIMS PANEL'S OWN READ (D174). `#/runs` draws
     `SubmissionClaims`, which reads this on mount — and the spec seal means an unstubbed read
     is a FAILURE rather than a missing panel, which is how every case in this file went red
     the first time the panel landed. An EMPTY list is the right default here: nothing in this
     file is about a live claim, and a panel that draws nothing is the state a healthy store is
     in. `claims-panel.spec.ts` is where the panel itself is asserted. */
  await page.route(/\/pipeline\/submissions$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        claims: options.claims ?? [],
        counts: {
          claims: (options.claims ?? []).length,
          keys: (options.claims ?? []).reduce((sum, claim) => sum + claim.cards, 0),
          stale: (options.claims ?? []).filter((claim) => !claim.holder_alive).length,
        },
      }),
    })
  })

  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        boxes: [
          {
            box: 9,
            name: null,
            /* THE FULL `BoxRecord`, including `sections_detail`. A fixture missing it crashes
               `BoxOps` on `.length` and takes the whole screen down — which is what happened
               while this file was being written, and is a fair warning that a partial fixture
               tests the gap panel rather than the screen. */
            sections: [],
            state: 'open',
            capacity: null,
            fill: 1,
            next_index: 2,
            cards: 1,
            sold: 0,
            retired: 0,
            listed: 0,
            sections_detail: [{ section: 1, start: 1, end: 1, count: 1 }],
          },
          {
            /* A SECOND BOX, so a cart can be a cart of more than one. NAMED WHERE BOX 9
               IS NOT, which is what makes this fixture cover both arms of `boxLabel` (D259):
               a named box draws its name alone, `codes`, everywhere it appears and an
               unnamed one draws `Box 9` with no separator and no placeholder — D20 leaves a
               name optional, so unnamed is an ordinary box rather than a fault to mark. */
            box: 12,
            name: 'codes',
            sections: [],
            state: 'open',
            capacity: null,
            fill: 4,
            next_index: 5,
            cards: 4,
            sold: 0,
            retired: 0,
            listed: 0,
            sections_detail: [{ section: 1, start: 1, end: 4, count: 4 }],
          },
        ],
      }),
    })
  })

  await page.route(/\/games$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"games": []}' })
  })

  /* D76's scope preview. Registered panel-wide because EVERY case that opens a run now draws
     it, and a case that wanted a different scope re-registers over this one — AFTER calling
     `open`, because Playwright's LAST matching route wins and one declared above this is
     silently shadowed by it. */
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        run: '2026-08-30-box3-01',
        games: [
          {
            game: 'riftbound',
            display: 'Riftbound',
            category_id: 89,
            cards: 200,
            hinted: 1,
            unhinted: 199,
            hints: ['OGN'],
            policy: 'category',
          },
        ],
        scopes: ['category', 'sets'],
        asked: {
          game: 'riftbound',
          category_id: 89,
          hints: ['OGN'],
          set_ids: [],
          unresolved_hints: [],
          sets: [],
          widened: true,
          scope: 'category',
          policy: 'category',
          chosen_by: 'policy',
          reason: 'game_policy',
          cards: 200,
          hinted: 1,
          unhinted: 199,
        },
        reason: null,
        message: null,
      }),
    })
  })

  await page.route(/\/search\?/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"groups": []}' })
  })

  await page.route(/\/inventory$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(inventoryPayload()),
    })
  })

  await page.route(/\/photo\/\d+\/\d+/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"/>',
    })
  })

  /* D291: this screen now mounts inside Review's own sheet, so
     Review's OWN read (GET /queues) reaches the capture port too — empty, since nothing in
     this file is about the review queue. */
  await page.route(/\/queues$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: [], parked: [] }) })
  })

  await page.goto(options.at ?? VIEW_ROUTE)
  await expect(page.locator(VIEW)).toBeVisible()
  await expect(page.locator('.runs-master')).toBeVisible()
  return wire
}

/* WHERE THE MONEY GATE LIVES NOW. The screen is master-detail — every run on the left, the
 * picked run's four steps on the right — and the paid press moved into a staged dialog off
 * the header: which boxes, how each is read, what it costs, a receipt. Every step of that is
 * still one press with no typing, which is what D33 asked for; what changed is that the
 * stages are a sequence rather than a column, so the helpers below name the stage they leave
 * the screen on and each case says which one it needs. */

/** The header's primary, which opens the identify dialog.
 *
 *  SCOPED TO THE PAGE HEADER, because the empty run list draws an `Identify a box` button of
 *  its own — two controls doing the same job is not an ambiguity to route around with a
 *  looser locator, it is two call sites this helper must not confuse. */
async function openComposer(page: Page) {
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await expect(page.locator('.runs-composer')).toBeVisible()
  /* OPEN, THEN SPEND (the owner's Q5 ruling). The free cost check runs the moment the sheet
     opens over the default start, so the sheet lands on Cost. Most cases here build a selection
     of their own, so the helper waits for that first answer — a quote or a refusal — and steps
     back to Cards, which is where every case below was written to begin. */
  await expect(page.locator('.run-quote, .runs-composer .bn-notice-danger').first()).toBeVisible()
  const cards = page.locator('.runs-stages').getByRole('button', { name: 'Cards' })
  await cards.click()
  await expect(page.locator('.runs-starts')).toBeVisible()
}

/** The `/boxes` fixture's own names (`open`'s stub, below), read back here so this helper
 *  clicks the label the chip actually carries rather than a stale `Box N`. D259: the chip's
 *  accessible name is `boxTitle`'s single name-or-number answer — box 9 has no name and
 *  reads `Box 9`, box 12 is named `codes` and reads `codes` alone. */
const BOX_NAMES: Record<number, string | null> = { 9: null, 12: 'codes' }

/** Ticks a box on the dialog's first stage.
 *
 *  SCOPED TO `.runs-boxes`, AND THE FIRST DRAFT WAS NOT — `getByRole('button', {name: 'Box 9'})`
 *  matched the chip AND a run row whose accessible name ends `box 9`, and Playwright's strict
 *  mode caught it as an ambiguity rather than clicking the wrong one. */
async function pickBox(page: Page, box = 9) {
  /* THE DRAWER GRID LIVES UNDER THE `Drawers` START and is not the stage's only option any
     more: a selection can begin from a STATE, from the cards handed over, or from a previous
     run. Choosing the start first is idempotent — `Segmented` re-presses without toggling —
     so every existing caller of this helper keeps meaning what it meant. */
  /* THE PRESS WAITS FOR THE SHEET TO FINISH ARRIVING. A case that pressed `Identify` and went
     straight to this helper (the two Prepare cases, which have no quote to wait for) pressed
     `Boxes` while `bn-dialog-in` was still running. Playwright's stability check read the rect
     before the starved page painted its first frame, so the mouse went down on the button and came
     up with the dialog still moving: CI's trace has focus on `Boxes` and `aria-pressed` false
     through to the 15s timeout. The cases that open through `openComposer` never met it, because
     they wait out the first quote. */
  await expect(page.locator('.runs-composer')).toBeVisible()
  await settleMotion(page)
  const drawers = page.locator('.runs-starts').getByRole('button', { name: 'Boxes' })
  await drawers.click()
  /* THE PRESS IS THE ASSERTION: a lost press fails here, by name, and not 15s later on a box chip. */
  await expect(drawers).toHaveAttribute('aria-pressed', 'true')
  const label = boxTitle(BOX_NAMES[box] ?? null, box)
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await page.locator('.runs-boxes').getByRole('button', { name: new RegExp(`^${escaped}\\b`) }).click()
}

/** A press held through the dialog's entry still takes. The entry once moved and scaled the panel,
 *  so the pointer-up landed on its parent and no `click` fired: `Boxes` stayed unpressed. */
test('Boxes takes a press held 200ms while the dialog is still entering', async ({ page }) => {
  await open(page, { runs: [runRow({})] })
  await openComposer(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('.runs-composer')).toBeHidden()
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  /* THE FIRST FRAME THE BUTTON EXISTS IN, polled on rAF: any slower and the entry is over before
     the press starts, and the case passes on code it should fail. */
  const at = await (await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('.runs-starts button')].find((e) => e.textContent?.trim() === 'Boxes')
    if (!b || b.getAttribute('aria-pressed') !== 'false') return null
    const r = b.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, undefined, { polling: 'raf' })).jsonValue()
  const boxes = page.locator('.runs-starts').getByRole('button', { name: 'Boxes' })
  await page.mouse.move(at!.x, at!.y)
  await page.mouse.down()
  await page.waitForTimeout(200) // keep: the held press under test
  await page.mouse.up()
  await expect(boxes).toHaveAttribute('aria-pressed', 'true')
})

/** Forward from the boxes stage to the reading stage. */
async function toReading(page: Page, reader: 'paid' | 'free' = 'paid') {
  await page.getByRole('button', { name: /^Next: photos$/ }).click()
  await expect(page.locator('.run-engine')).toBeVisible()
  /* THE FREE READ IS THE DEFAULT PICK EVERY TIME THE SHEET OPENS (`engines.ts`), and every case in this
     file that predates the picker was written about the PAID reading: its crop and edge controls, its
     `Check cost`, its confirm. Those cases press the paid pick here, once, so they still test what
     they meant. A case about the picker itself passes `'free'` and finds the sheet as the owner does. */
  if (reader === 'paid') {
    await page.locator('.run-engines').getByRole('button', { name: 'Read from the photo' }).click()
  }
  if (reader === 'paid') await expect(page.locator('.run-readings').first()).toBeVisible()
}

/** Back to the reading stage from the cost stage, by the footer's own way back. */
async function backToReading(page: Page) {
  await page.locator('.runs-composer-foot').getByRole('button', { name: 'Photos' }).click()
  await expect(page.locator('.run-readings').first()).toBeVisible()
}

/** The state most of this file's cases start from: the dialog open on box 9's reading, one
 *  press from the free preflight. This is what `openPanel` used to mean before the panel
 *  became a dialog — a scoped screen with `Check cost` on it. */
async function atReading(page: Page, box = 9, reader: 'paid' | 'free' = 'paid') {
  await openComposer(page)
  await pickBox(page, box)
  await toReading(page, reader)
}

/** The free preflight — step one of the two-press money gate. */
async function checkCost(page: Page) {
  await page.getByRole('button', { name: /^Check cost/ }).click()
  await expect(page.locator('.run-quote')).toBeVisible()
}

/** Opens the first run in the list and waits for its detail panel. */
async function openRun(page: Page) {
  await page.locator('.run-row').first().click()
  await expect(page.locator('.runs-detail-panel')).toBeVisible()
}

/** Opens the Join step's options well, where the routing lever and the export scope live.
 *
 *  BEHIND A PRESS BY THE OWNER'S RULING for this rebuild — "disclosures stay collapsed,
 *  including the Runs scope options that hold a refusal". So the cases below press it rather
 *  than asserting it should not be there. */
async function openJoinOptions(page: Page) {
  await page.getByRole('button', { name: 'Options' }).click()
  await expect(page.locator('.runs-options')).toBeVisible()
}

// -------------------------------------------------------------- present, not disclosed

/* NOTHING HERE MAY REACH THE CAPTURE SERVER, AND THE SHELL'S OWN READ IS NOT THIS SCREEN'S.
   `app/tests/shell.ts` carries the argument; the call has to sit above every hook and every
   case in the file, which is what `make docs-audit`'s `spec seal` row checks. */
sealEveryTest()

test('the panel is open on arrival, with all four commands named and reachable', async ({
  page,
}) => {
  await open(page)

  /* THIS ASSERTION IS THE REVERSE OF THE ONE IT REPLACES, AND THE REVERSAL IS THE OWNER'S.
     It read "the panel is shut on arrival" and argued the trade D33 made: ~250px, reached
     once a box, so drawn open it spends a quarter of the viewport on every arrival.

     The owner overruled it. The counter-argument, now in D33: reached once a box IS every
     box, which is the definition of the primary task rather than an exception to it, and a
     collapsed panel costs five accumulating substeps — scroll, scan, decide, target, wait —
     before the first click of real work.

     WHAT REPLACES THE FOLD'S SAVING HAS BEEN REWRITTEN THREE TIMES AND THIS IS THE THIRD: a
     shared grid ROW with BoxOps, then a COLUMN of its own, and since 2026-08-26 the panel's own
     MEASURE. Given the content column's full width it draws 799px rather than 1461px with a run
     open, because 1024px unwraps its head, its step notes and its free steps — no code change,
     no disclosure, no cap. The column went because its HEIGHT set the grid row that positioned
     the card's copies; `BoxBrowse.css` carries that measurement.

     ASSERTED AS AN ABSENCE, WHICH IS THE ONE FORM NO RELOCATION CAN FALSIFY. `toBeVisible` on a
     control is a claim about this arrangement; `<details>`/`<summary>` at zero is D33's actual
     ruling — nothing is behind a press — and it stays true wherever the panel is put next. */
  /* THE FOLD ARGUMENT IS SETTLED THE OTHER WAY NOW, BY THE OWNER, AND THIS CASE STOPS MAKING
     IT. It used to assert `details, summary` at zero across the panel — "nothing is behind a
     press". The owner's ruling on this rebuild is that the disclosures stay collapsed, the
     Runs scope options included, and they will say so if it proves subpar in use. Asserting
     the absence of a disclosure would be this file overruling that.

     WHAT SURVIVES IS THE HALF THE RULE ACTUALLY PROTECTS: the four commands are named where a
     person arrives, and the press that reaches them is on the screen rather than behind
     anything. That is `CLAUDE.md`'s route-is-not-a-feature test, and it is what the fold
     assertion was ever standing in for. */
  await expect(page.locator('.runs-lede')).toHaveCount(0)

  const identify = page.locator('.runs-actions').getByRole('button', { name: /^Identify/ })
  await expect(identify).toBeVisible()
  await identify.click()
  /* THE SHEET OPENS ON ITS OWN COST CHECK (Q5), so its heading is the cost's: 'What it will read' for
     the free default, which is the heading it settles on once the quote answers. It passes through
     'Which cards' on the way, so the name is a race unless every settled heading is accepted. */
  await expect(page.getByRole('dialog', { name: /Which cards|What it costs|What it will read/ })).toBeVisible()
})

test('a live run is announced where the panel already is', async ({ page }) => {
  await open(page, { live: true })

  /* This used to assert that a live run OPENS the panel — the one thing that opened it
     without being asked. With nothing to open, what survives is the half that mattered: a
     batch takes minutes to hours and the operator did not necessarily start it in this tab
     (D13 puts one truth on one Mac, so a run started from a terminal is this screen's
     business too), and the screen has to say so on arrival. */
  await expect(page.locator('.run-list-head')).toContainText('1 running')
  /* AND ON THE RUN ITSELF, not only in the list's tally: `RunsStage.stageOf` gives a live run
     a pill of its own that says how long it has been going. The class it used to be found by
     was named after the phase; the pill is found by what it says, which is the thing an
     operator reads. */
  await expect(page.locator('.run-row .runs-pill-live').first()).toContainText('Running')
})

// ------------------------------------------------------------------- reachable at all

test('the pipeline is on its own screen, with all four steps named', async ({ page }) => {
  await open(page)

  /* THE ASSERTION THE HARD RULE ASKS FOR. Four commands have existed since step 4; this is the
     first thing in the repo that says a person can reach them. */
  await expect(page.locator('.runs-actions').getByRole('button', { name: /^Identify/ })).toBeVisible()

  /* THE FOUR STEPS BELONG TO A RUN NOW, AND THE SCREEN IS MASTER-DETAIL, so they are drawn
     against the run they would act on rather than standing empty beside a list. The old form
     of this case asserted the four titles on ARRIVAL; the property under it — that an operator
     can see the pipeline has four parts, and that a step's controls do not exist until there
     is something for them to act on — is asserted in both states instead, here and in the case
     below for a store with no runs at all. */
  await expect(page.getByRole('button', { name: 'Preview' })).toHaveCount(0)
  await expect(page.locator('.runs-detail-empty')).toContainText('Pick a run')

  await openRun(page)
  /* COUNTED BEFORE IT IS READ. `allInnerTexts` auto-waits for nothing, so read against a panel
     that has only just mounted it answers `[]` and the failure reads as four missing steps. */
  await expect(page.locator('.run-step-title')).toHaveCount(4)
  const titles = await page.locator('.run-step-title').allInnerTexts()
  expect(titles).toEqual(['Identify', 'Match', 'Price and send', 'Compare'])
  await expect(page.getByRole('button', { name: 'Preview' })).toHaveCount(1)
})

test('the four steps are named before any run exists', async ({ page }) => {
  /* THE STATE THE OLD ARRANGEMENT COULD NOT DRAW AT ALL. With no runs on disk, join, emit and
     reconcile were not merely un-pressable — they were absent from the document, so a first-time
     operator could not learn the pipeline had four parts until after they had paid for one.

     RE-POINTED AT THE WORDS RATHER THAN AT FOUR STEP CARDS, because that is where the four
     names live in this arrangement: the page's lede and the empty detail both name them, and
     the empty detail also says which of them has to happen first. A screen that stopped naming
     them fails this exactly as it failed the old form. */
  await open(page, { runs: [] })

  await expect(page.locator('.run-empty')).toContainText('No runs yet')
  await expect(page.locator('.runs-lede')).toHaveCount(0)
  const empty = page.locator('.runs-detail-empty')
  await expect(empty).toContainText('Identify a box first')
  await expect(empty).toContainText('Matching and pricing do not')
})

test('which steps cost money is on the heading line, not buried in the prose', async ({
  page,
}) => {
  await open(page)
  await openRun(page)

  /* AND THE FIGURE IS THE LABEL, which is this case's amendment rather than a second assertion
     beside it. docs/DESIGN.md's register — "money moments are deliberate and carry the figure in
     the label" — was satisfied by `Costs money` only for as long as there was no figure to
     carry. The fixture's run is a collected, recorded one, so there is. */
  await expect(page.locator('.run-step-money')).toHaveText('Cost $0.15')

  /* `allTextContents` and not `allInnerTexts`: the stylesheet uppercases these labels, and
     `innerText` returns what is PAINTED while `textContent` returns what is written. The
     authored string is the claim worth asserting — a casing rule is a design choice this file
     has no business freezing, and `toHaveText` above reads textContent for the same reason. */
  await expect(page.locator('.runs-step .runs-step-cost')).toHaveCount(4)
  const costs = await page.locator('.runs-step .runs-step-cost').allTextContents()
  expect(costs).toEqual([
    'Cost $0.15',
    'Free',
    'Free',
    'Free',
  ])
})

/* THE MONEY PILL SETTLES, AND UNTIL 2026-09-11 IT NEVER DID.
 *
 * `Costs money` was hardcoded on the Identify step in every state, which is a warning about a
 * decision this screen does not offer: a run directory exists only because the spend route
 * already spawned a child (D33 — the preflight creates none), so the money on this card is
 * always already spent, in flight, or dead in the water. The owner read it on a FINISHED run
 * beside `290,470 tokens in · 3,761 out` and no dollar figure at all, while the console inside
 * the same card said `estimated cost $0.14`. The run cost $0.15 and had finished four minutes
 * earlier.
 *
 * ONE CASE PER STATE, AND NOT ONE CASE WITH FOUR `open()` CALLS IN IT. Every route in this file
 * is registered inside `open`, and a second call would register a competing handler that
 * Playwright resolves in reverse order — the exact trap `open`'s own `detail` option exists to
 * keep a test out of.
 *
 * OBSERVED FAILING FIRST. Four mutations of `RunPanel.tsx`, all red:
 *
 *   the pill reverts to a hardcoded `Costs money`   3 red — and NOT the fourth case below,
 *                                                     which is the one that expects it
 *   the body figure dropped                         1 red, the beside-the-tokens case
 *   the live state loses its tone                   1 red, the in-flight case
 *   `Already paid` falls back to the warning        1 red, the predates-the-figure case
 */

test('the cost is beside the tokens too, which is where a phone still sees it', async ({
  page,
}) => {
  await open(page)
  await openRun(page)

  /* THE IDENTIFY STEP HAS TO BE OPENED FIRST, and which one is open is derived rather than
     fixed: `setOpenStep(COMMANDS[min(stageOf(detail).step, 3)])`, so the fixture's `phase:
     'join'` opens JOIN and the identify body is not in the document at all. A test that read
     `.runs-kv-row` without this click was asserting against an element that had never been
     rendered — which is the shape that makes a new sweep go green for the wrong reason. */
  await page.locator('.runs-step').first().locator('.runs-step-head').click()

  /* NOT A DUPLICATE OF THE PILL — the narrow-width copy of it. `.runs-step-cost` is
     `display: none` below a 640px container (RunPanel.css), and the same rule drops the head
     from four grid columns to three, so the head's figure is gone on a phone and this row is
     what remains. */
  const row = page.locator('.runs-step').first().locator('.runs-kv-row')
  await expect(row).toContainText('290,470 tokens in and 3,761 out')
  await expect(row).toContainText('Cost $0.15')
})

/* A refused copy's words share the head of the log with its label. A label that gives up any of its width is cut, and
   scrollWidth rounds a third of a pixel away, so the text itself is measured. */
test('a refused copy leaves the label of the run log whole, and Copy inside its head', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }))
  await setViewport(page, { width: 820, height: 1180 })
  await open(page)
  await openRun(page)
  await page.locator('.runs-step').first().locator('.runs-step-head').click()
  await revealServerSaid(page.locator('.runs-detail-panel'))
  await page.getByRole('button', { name: 'Copy what identify printed' }).click()
  const head = page.locator('.runslog-head').filter({ has: page.getByRole('alert') })
  await expect(head).toContainText('Not copied. Select the text by hand.')
  const short = await head.evaluate((el) => {
    const label = el.querySelector('.runslog-label')!
    const text = document.createRange()
    text.selectNodeContents(label)
    const copy = el.querySelector(':scope > .bn-btn')!.getBoundingClientRect()
    return {
      label: Math.max(0, text.getBoundingClientRect().width - label.getBoundingClientRect().width),
      copyOutside: Math.max(0, copy.right - el.getBoundingClientRect().right),
    }
  })
  expect(short, "the log's label is cut, or Copy stands outside the head").toEqual({ label: 0, copyOutside: 0 })
})

test('a run still in flight says the money is moving, in the live register', async ({ page }) => {
  /* `live` ON THE LIST ROW IS NOT ENOUGH — the steps are drawn against the DETAIL, so this
     passes `detail` rather than the `live` option, which is a different fixture. */
  await open(page, {
    /* The send in flight marks its own cards unconfirmed, which "Spending now" already says. */
    detail: { live: true, pid: 999, phase: 'identifying', collected: false, unconfirmed: 2, usage: {} },
  })
  await openRun(page)
  await expect(page.locator('.run-step-money')).toHaveText('Spending now')
  await expect(page.locator('.run-step-money')).toHaveClass(/bn-pill-live/)
})

test('a run that predates the recorded figure does not warn about money already spent', async ({
  page,
}) => {
  /* THE STATE EVERY RUN ON THE OWNER'S MACHINE WAS IN: collected, with no usable `usage` block.
     The server fills the figure in from the token counts where it has them (`_usage`) and
     cannot where it does not — and a finished run with nothing to report must still not claim
     the spend is ahead of it. */
  await open(page, { detail: { usage: {} } })
  await openRun(page)
  await expect(page.locator('.run-step-money')).toHaveText('Already paid')
  await expect(page.locator('.run-step-money')).not.toHaveClass(/bn-pill-warn/)
})

test('the free reader’s own background run does not say it was paid for', async ({ page }) => {
  /* A RUN THE BACKGROUND READER MADE (`cli/cmd_match.py` `_write_chunk`): joined, no batch, never
     `collected`, no usage, and a manifest that names no engine. */
  await open(page, { detail: { phase: 'emit', collected: false, joined: true, batch_ids: [], usage: {}, manifest: { joined: true } } })
  await openRun(page)
  await expect(page.locator('.run-step-money')).toHaveText(/free|nothing spent/i)
  await expect(page.locator('.run-step-money')).not.toHaveText(/already paid/i)
})

/* A RESCUE RUN holds its source's answers and none of its batches, so what was spent is the source's. */
for (const [title, engine, secondLook, says] of [
  ['a rescue run of a paid read does not say nothing was spent', 'claude-haiku', [], 'Already paid'],
  ['a rescue run of a free read with a paid second look does not say nothing was spent', 'marqo-b', ['3/1'], 'Already paid'],
  ['a rescue run of a free read alone says nothing was spent', 'marqo-b', [], 'Nothing spent'],
] as const) {
  test(title, async ({ page }) => {
    const manifest = { rescued_from: '2026-08-23-box3', flags: { engine }, second_look: secondLook }
    await open(page, { detail: { phase: 'join', collected: false, joined: false, batch_ids: [], usage: {}, manifest } })
    await openRun(page)
    await expect(page.locator('.run-step-money')).toHaveText(says)
  })
}

test('the warning survives for the one state that has not spent anything', async ({ page }) => {
  /* A CHILD THAT DIED BEFORE IT SUBMITTED — `phase: 'ready'` is a manifest with no batch ids
     (server/pipeline_routes.py:_phase) — is the only state this card can be drawn in where
     nothing has been bought. Deleting the warning outright would have been the easy repair and
     the wrong one: the pill is not noise, it was lit in the wrong three states out of four. */
  await open(page, { detail: { collected: false, batch_ids: [], phase: 'ready', usage: {} } })
  await openRun(page)
  await expect(page.locator('.run-step-money')).toHaveText('Costs money')
  await expect(page.locator('.run-step-money')).toHaveClass(/bn-pill-warn/)
})

test('a send with no confirmed reply reads Not confirmed, and only its pill says May be billed', async ({ page }) => {
  /* The service may have taken the batch, so neither the list nor the step may read as not yet spent. */
  const unsure = { collected: false, batch_ids: [], phase: 'ready', unconfirmed: 2, usage: {} }
  await open(page, { runs: [runRow(unsure)], detail: unsure })
  await expect(page.locator('.run-row')).toContainText('Not confirmed')
  await openRun(page)
  await expect(page.locator('.run-step-money')).toHaveText('May be billed')
  /* At 820 the head's pill is hidden, and the step's own sentence says it, with no grey line beside it. */
  await setViewport(page, { width: 820, height: 1180 })
  const step = await identifyStep(page)
  await expect(step).toContainText('The send was not confirmed.', { useInnerText: true })
  await expect(step.getByText('May be billed', { exact: true }).filter({ visible: true })).toHaveCount(0)
})

/** The Identify step, opened: a finished step draws folded and its body is not in the page. */
async function identifyStep(page: Page) {
  const step = page.locator('.runs-step').first()
  const head = step.locator('.runs-step-head')
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  return step
}

/** The Identify step, head and body, says once that it may be billed, open or closed: at 1440 the head's pill alone says
 *  it, and at 820, where the pill is hidden, what stands in the step says it. `innerText` leaves out what is not shown.
 *  `openAt820` is 0 where the open step says instead that the send was not confirmed. */
async function expectSaysBilledOnce(page: Page, pill: string, openAt820 = 1) {
  const step = page.locator('.runs-step').first()
  const head = step.locator('.runs-step-head')
  for (const size of [{ width: 1440, height: 900 }, { width: 820, height: 1180 }]) {
    await setViewport(page, size)
    for (const open of [true, false]) {
      if ((await head.getAttribute('aria-expanded')) !== String(open)) await head.click()
      await expect(head).toHaveAttribute('aria-expanded', String(open))
      const where = `at ${size.width} with the step ${open ? 'open' : 'closed'}`
      await expect
        .configure({ soft: true })
        .poll(async () => (await step.innerText()).match(/may be billed/gi)?.length ?? 0, { message: `how often the step says it may be billed ${where}` })
        .toBe(size.width === 820 && open ? openAt820 : 1)
      if (size.width === 1440) await expect.soft(head.locator('.run-step-money'), `the head's pill ${where}`).toHaveText(pill)
    }
  }
}

test('an unconfirmed send beside a counted cost says at 820 that more may be billed', async ({ page }) => {
  test.slow() // each soft check that fails waits out its whole cap
  const unsure = { collected: false, phase: 'identify', unconfirmed: 1, usage: { cost_usd: 0.15 } }
  await open(page, { runs: [runRow(unsure)], detail: unsure })
  await openRun(page)
  await expectSaysBilledOnce(page, 'More may be billed')
})

/* The body's sentence says it where the head's pill is hidden, so no grey line says it too: while answers are
 * collected, and before the press that collects them. */
for (const at of [
  {
    when: 'while answers are collected',
    fields: { phase: 'identifying', collected: false, live: true, pid: 999, batch_ids: ['msgbatch_a'], collecting_since: '2000-01-01T00:00:00+00:00', unconfirmed: 3, usage: {} },
  },
  {
    when: 'before they are collected',
    fields: { phase: 'identify', collected: false, live: false, pid: null, batch_ids: ['msgbatch_a'], batched: 1, unsent: 1, billed_waiting: 3, answers_pending: true, collectable: true, usage: {} },
  },
]) {
  test(`a send with no reply, ${at.when}, is called billed by its sentence alone`, async ({ page }) => {
    await open(page, { runs: [runRow(at.fields)], detail: at.fields })
    await openRun(page)
    const step = await identifyStep(page)
    await expect(step.locator('.run-step-money'), 'at 1440 the head’s pill does not say it').toHaveText('May be billed')
    await expect(step, 'at 1440 the sentence says it a second time').toContainText('The send for 3 cards got no reply.', { useInnerText: true })
    await setViewport(page, { width: 820, height: 1180 })
    await expect.soft(step, 'at 820 the sentence does not say it as one run of text').toContainText('The send for 3 cards got no reply and may be billed.', { useInnerText: true })
    await expect.soft(step.getByText('May be billed', { exact: true }).filter({ visible: true }), 'at 820 a second line says it').toHaveCount(0)
  })
}

for (const at of [
  { when: 'before the join', fields: { phase: 'join', joined: false } },
  { when: 'after the join', fields: { phase: 'emit', joined: true } },
]) {
  test(`a lost retry on answered cards still says ${at.when} that more may be billed`, async ({ page }) => {
    test.slow() // each soft check that fails waits out its whole cap
    const billed = { ...at.fields, may_be_billed: 1, counts: { cards_in: 2 }, usage: { cost_usd: 0.15 } }
    await open(page, { runs: [runRow(billed)], detail: billed })
    await openRun(page)
    const step = await identifyStep(page)
    await expect.soft(step.locator('.runs-step-summary')).toHaveText('2 cards read')
    await expectSaysBilledOnce(page, 'More may be billed')
  })
}

/* The line stands beside the run's cost, so a card answered before the run is never counted as one it read. */
for (const run of [
  { name: 'some cards were answered before it', sent: 2, before: 3, said: '2 cards sent to be read, 3 already answered' },
  /* With nothing spent, only a run with no batch and every card answered before it says "cached". */
  { name: 'every card was answered before it', sent: 0, before: 5, answered: 5, said: '5 cards already answered', money: 'Nothing spent — every card was already cached' },
  /* A saved record beside the cached ones is an empty slot, and a card queued unread is on no record. */
  { name: 'cards were answered before it beside an empty slot', sent: 0, before: 5, answered: 6, said: '5 cards already answered', money: 'Nothing spent — 5 cards were already cached' },
  { name: 'a card was answered before it beside one queued unread', sent: 0, before: 1, answered: 1, unread: 1, said: '1 card already answered', money: 'Nothing spent — 1 card was already cached' },
  { name: 'no card was answered before it', sent: 5, before: 0, said: '5 cards read', money: 'Nothing spent' },
  /* The last match leaves a card whose game was corrected out of `cards_in`. The run still read it. One of the six
     sent came back with no answer. */
  { name: 'a game was corrected after the run read the card', sent: 6, before: 0, answered: 6, noAnswer: ['9/6'], cardsIn: 4, said: '5 cards read' },
  /* No batch is on record, but the run submitted cards, so not every card was cached. */
  { name: 'it submitted cards beside answered ones and no batch went out', sent: 2, before: 3, said: '2 cards sent to be read, 3 already answered', money: 'Nothing spent' },
  /* Three cards: one answered before, and one of the two the run was over was never sent. */
  { name: 'one card was answered before it and one was never sent', sent: 2, batched: 1, before: 1, said: '1 card sent to be read, 1 already answered' },
  { name: 'the free reader matched cards and one was answered before it', sent: 4, matched: 4, before: 1, said: '4 cards matched free, 1 already answered' },
]) {
  test(`a finished read where ${run.name} counts what it sent`, async ({ page }) => {
    const joined = run.cardsIn !== undefined
    const done = { phase: 'join', joined, counts: { cards_in: run.cardsIn ?? 5 }, photographed: run.sent, batched: run.batched }
    const free = run.matched === undefined ? {} : { manifest: { flags: { engine: 'marqo-b' }, matched: run.matched } }
    const queued = run.unread === undefined ? {} : { manifest: { held_for_review: run.unread } }
    const unpaid = run.money === undefined ? {} : { batch_ids: [], usage: { cost_usd: 0 } }
    const kept = { answered: run.answered, no_answer: run.noAnswer }
    await open(page, { runs: [runRow({ ...done, ...kept })], detail: { ...done, ...free, ...queued, ...unpaid, ...kept, already_answered: run.before } })
    if (joined) await expect.soft(page.locator('.run-row-meta'), 'the row counts other cards than the run’s own page').toContainText(/(?<!\d)5 Cards/)
    await openRun(page)
    const step = await identifyStep(page)
    await expect(step.locator('.runs-step-summary')).toHaveText(run.said)
    if (joined) await expect(page.locator('.runs-figures > *').filter({ hasText: 'Cards in' }), 'and the figure counts the same cards').toContainText('5')
    if (run.money !== undefined) {
      await expect(step.locator('.runs-kv-row').getByText(/^Nothing spent/)).toHaveText(run.money)
    }
  })
}

/* A row of the list carries no count of the cards that wait in Review now, so it says what the last match did. The
   open run does carry it. The pill holds the room of both, so opening the row moves nothing. */
for (const [sent, now, closed] of [
  [12, 3, '12 sent to Review'],
  [1, 1, '1 sent to Review'],
] as const) {
  test(`a closed run row says ${closed}, and opening it says ${now} to review with the pill where it was`, async ({ page }) => {
    const done = { phase: 'emit', joined: true, counts: { cards_in: 40, skus: 9, queued_main: sent, queued_parked: 0 } }
    await open(page, { runs: [runRow(done)], detail: { ...done, in_review: now } })
    const row = page.locator('.run-row').first()
    const pill = row.locator('.bn-pill')
    await expect(pill).toHaveText(closed)
    await expect.soft(pill, 'a count the last match left is not drawn as waiting now').not.toHaveClass(/bn-pill-warn/)
    /* The pill's size and its place in its row. */
    const place = async () => {
      await settleMotion(page)
      const [at, within] = [await pill.boundingBox(), await row.boundingBox()]
      if (at === null || within === null) throw new Error('the row or its pill is not drawn')
      return [at.width, at.height, within.x + within.width - (at.x + at.width), at.y - within.y].map(Math.round)
    }
    const before = await place()
    await openRun(page)
    await expect(pill).toHaveText(`${now} to review`)
    await expect(pill, 'the count of what waits now is drawn as waiting').toHaveClass(/bn-pill-warn/)
    expect(await place(), 'the width, height, right edge and top of the pill').toEqual(before)
  })
}

test('an open run with one answer saved says how many cards are read and how many are out', async ({ page }) => {
  const partly = {
    collected: false,
    phase: 'identify',
    batch_ids: ['msgbatch_a', 'msgbatch_b'],
    counts: { cards_read: 1, cards_out: 1 },
  }
  await open(page, { runs: [runRow(partly)], detail: partly })
  await expect.soft(page.locator('.run-row')).toContainText('1 of 2 read')
  await openRun(page)
  await expect.soft(page.locator('.runs-step').first().locator('.runs-step-summary')).toHaveText('1 card read, 1 still out')
})

const FIVE_OF_EIGHT = { cards_read: 5, cards_out: 3 }
for (const line of [
  { run: 'past the keeping time with cards out', over: { answers_expired: true, counts: FIVE_OF_EIGHT }, says: '5 cards read, 3 never collected' },
  { run: 'past the keeping time with no counts', over: { answers_expired: true }, says: 'Submitted, never collected' },
  { run: 'with no card list and cards out', over: { no_card_list: true, counts: FIVE_OF_EIGHT }, says: '5 cards read, 3 not collected' },
  { run: 'with no card list and no counts', over: { no_card_list: true }, says: 'Submitted, not collected' },
  {
    run: 'with an unconfirmed send released',
    over: { counts: { cards_read: 5 }, unconfirmed: 3, claim_held: false },
    says: '5 cards read. The send for 3 was not confirmed',
  },
  {
    run: 'with an unconfirmed send still held',
    over: { counts: { cards_read: 5 }, unconfirmed: 3, claim_held: true },
    says: '5 cards read. The send for 3 was not confirmed',
  },
  {
    run: 'with cards out and others in a send with no reply',
    over: { counts: { cards_out: 5 }, unconfirmed: 3, claim_held: true },
    says: '5 cards still out. The send for 3 was not confirmed',
  },
  {
    run: 'with a card whose read failed',
    over: { counts: { cards_read: 2, cards_failed: 1, cards_out: 1 }, photographed: null },
    says: '2 cards read, 1 with no usable answer, 1 still out',
    row: '2 of 4 read',
  },
]) {
  test(`the step line of an open run ${line.run} says what still comes`, async ({ page }) => {
    const fields = { collected: false, phase: 'identify', batch_ids: ['msgbatch_a'], usage: {}, ...line.over }
    await open(page, { runs: [runRow(fields)], detail: fields })
    await openRun(page)
    await expect.soft(page.locator('.runs-step').first().locator('.runs-step-summary')).toHaveText(line.says)
    if ('row' in line) await expect.soft(page.locator('.run-row'), 'the failed card is one of the run’s').toContainText(line.row ?? '')
  })
}

/* The service took a batch whose answers are not in, so the cost counted so far is not the whole bill. */
for (const left of [
  { what: 'a card still out', counts: { cards_read: 1, cards_out: 1 } },
  { what: 'every card read and a batch not collected', counts: { cards_read: 2 } },
]) {
  test(`an open run with ${left.what} says beside its cost that more may be billed`, async ({ page }) => {
    test.slow() // each soft check that fails waits out its whole cap
    const partly = { collected: false, phase: 'identify', batch_ids: ['msgbatch_a', 'msgbatch_b'], counts: left.counts, usage: { cost_usd: 0.004 } }
    await open(page, { runs: [runRow(partly)], detail: partly })
    await openRun(page)
    await expectSaysBilledOnce(page, 'More may be billed')
    /* At 820 the head's pill is hidden, so the body has to say it. */
    const step = await identifyStep(page)
    await expect.soft(step.locator('.runs-kv-row').getByText(/more may be billed/).filter({ visible: true })).toHaveCount(1)
  })
}

/* Every batch this run took is in, so the counted cost is the whole bill. A run with no counts cannot say. */
for (const at of [
  { what: 'one card read and one never sent', counts: { cards_read: 1, cards_unsent: 1 }, more: false },
  { what: 'no counts of its own', counts: {}, more: true },
  /* A card that a later press read is counted neither as out nor as never sent. */
  { what: 'one card read and no answer pending', counts: { cards_read: 1 }, over: { answers_pending: false }, more: false },
]) {
  test(`an open run with ${at.what} ${at.more ? 'says' : 'does not say'} that more may be billed`, async ({ page }) => {
    const partly = { collected: false, phase: 'identify', batch_ids: ['msgbatch_a'], counts: at.counts, usage: { cost_usd: 0.15 }, ...at.over }
    await open(page, { runs: [runRow(partly)], detail: partly })
    await openRun(page)
    await expect.soft(page.locator('.run-step-money')).toContainText(at.more ? 'More may be billed' : 'Cost')
    await setViewport(page, { width: 820, height: 1180 })
    const step = await identifyStep(page)
    await expect.soft(step.locator('.runs-kv-row').getByText(/Cost/).filter({ visible: true })).toHaveCount(1)
    await expect.soft(step.getByText(/ore may be billed/).filter({ visible: true })).toHaveCount(at.more ? 1 : 0)
  })
}

for (const at of [
  { name: '', usage: {}, pill: 'May be billed' },
  { name: ', with a counted cost', usage: { cost_usd: 0.15 }, pill: 'More may be billed' },
]) {
  test(`a failed run that may be billed does not say that nothing was spent${at.name}`, async ({ page }) => {
    test.slow() // each soft check that fails waits out its whole cap
    const died = { phase: 'failed', collected: false, batch_ids: [], may_be_billed: 1, counts: {}, usage: at.usage }
    await open(page, { runs: [runRow(died)], detail: died })
    await openRun(page)
    await expectSaysBilledOnce(page, at.pill)
  })
}

/* A card with no reply that waits again may be billed, with no other sign of it; and a run with nothing to count yet
 * still says so while its step is closed. */
for (const at of [
  {
    name: 'a card with no reply that waits again',
    fields: { phase: 'identify', collected: false, batch_ids: ['msgbatch_a'], billed_waiting: 1, counts: { cards_read: 1, cards_unsent: 1 }, usage: { cost_usd: 0.15 } },
    pill: 'More may be billed',
  },
  {
    name: 'no line of its own yet',
    fields: { phase: 'ready', collected: false, batch_ids: [], may_be_billed: 1, counts: {}, usage: {} },
    pill: 'May be billed',
  },
  {
    name: 'an unconfirmed send while a Collect runs',
    fields: { phase: 'identify', collected: false, live: true, pid: 999, collecting_since: '2000-01-01T00:00:00+00:00', batch_ids: ['msgbatch_a'], unconfirmed: 1, usage: {} },
    pill: 'May be billed',
  },
  {
    name: 'an earlier send’s bill while a read runs',
    fields: { phase: 'identifying', collected: false, live: true, pid: 999, batch_ids: ['msgbatch_a'], may_be_billed: 1, usage: {} },
    pill: 'May be billed',
  },
]) {
  test(`a run with ${at.name} says once that it may be billed, open and closed`, async ({ page }) => {
    test.slow() // each soft check that fails waits out its whole cap
    await open(page, { runs: [runRow(at.fields)], detail: at.fields })
    await openRun(page)
    await expectSaysBilledOnce(page, at.pill)
  })
}

test('the Identify step says once that more may be billed', async ({ page }) => {
  const collected = { phase: 'join', collected: true, may_be_billed: 1, counts: {}, usage: { cost_usd: 0.15 } }
  await open(page, { runs: [runRow(collected)], detail: collected })
  await openRun(page)
  const head = page.locator('.runs-step').first().locator('.runs-step-head')
  await expect(head).toContainText(/may be billed/i)
  const text = await head.innerText()
  expect(text.match(/may be billed/gi)?.length, `the heading says it twice: ${text}`).toBe(1)
})

test('a run over one ticked card counts it in the singular, in its row and its head', async ({ page }) => {
  const one = { scope: { box: 9, whole_box: false, cards: 1 }, photographed: 1 }
  await open(page, { runs: [runRow(one)], detail: one })
  await expect.soft(page.locator('.run-row'), 'the row says (1 cards)').not.toContainText(/\b1 cards\b/i)
  await openRun(page)
  const head = page.locator('.runs-detail-head')
  /* The head's text runs on from the button beside it, so no word boundary stands before the count. */
  await expect(head).toContainText(/(?<!\d)1 ticked card/i)
  await expect.soft(head, 'the head says 1 ticked cards').not.toContainText(/(?<!\d)1 ticked cards/i)
})

/* A longer age wraps inside the title's column, so the stage pill stays beside the title. */
test('a long line over the run’s title leaves the stage pill beside it at 820', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-26T18:00:00-05:00'))
  await setViewport(page, { width: 820, height: 1180 })
  const long = { run: '2026-08-20-box9-01', created_at: '2026-08-20T12:00:00-05:00', scope: { box: 9, whole_box: false, cards: 128 }, started_by: 'terminal' }
  await open(page, { runs: [runRow(long)], detail: long })
  await openRun(page)
  await expect(page.locator('.runs-detail-title')).toContainText(/started from a terminal/i)
  await settleMotion(page)
  const title = (await page.locator('.runs-detail-title').boundingBox())!
  const pill = (await page.locator('.runs-detail-side .bn-pill').boundingBox())!
  expect(pill.y, 'the stage pill dropped under the title').toBeLessThan(title.y + title.height)
})

/* A run's day is the US Central day of its own stamp, the day a refused answer in Review names. Its name may hold
 * another one (a UTC day), which does not stand over the stamp. The age is counted from the day said.
 * The head reads the day, then the clock time, then the age.
 * Each `said` is the whole line in the suite's zone, at 18:00 on Aug 26 unless `now` says otherwise. */
for (const at of [
  { when: 'on the stamp’s own day', day: '2026-08-24', stamp: '2026-08-24T12:00:00-05:00', said: 'Aug 24, 12:00 PM, 2 days ago', named: 'Aug 24', time: /12:00\s?PM/ },
  { when: 'a day after its stamp', day: '2026-08-24', stamp: '2026-08-23T12:00:00-05:00', said: 'Aug 23, 12:00 PM, 3 days ago', named: 'Aug 23', time: /12:00\s?PM/ },
  { when: 'tomorrow, as a UTC day is in the evening', day: '2026-08-27', stamp: '2026-08-26T17:00:00-05:00', said: 'Aug 26, 5:00 PM, 1 hour ago', named: 'Aug 26', time: /(?<!\d)5:00\s?PM/ },
  { when: 'six days back and its stamp seven', day: '2026-08-20', stamp: '2026-08-19T12:00:00-05:00', said: 'Aug 19, 2026, 12:00 PM', named: 'Aug 19', time: /12:00\s?PM/ },
  { when: 'seven days back and its stamp six', day: '2026-08-19', stamp: '2026-08-20T12:00:00-05:00', said: 'Aug 20, 12:00 PM, 6 days ago', named: 'Aug 20', time: /12:00\s?PM/ },
  { when: 'Dec 15 and its stamp 6:16 PM Central on Dec 14', day: '2026-12-15', stamp: '2026-12-15T00:16:00+00:00', said: 'Dec 14, 2026, 6:16 PM', named: 'Dec 14', time: /(?<!\d)6:16\s?PM/, now: '2026-12-26T12:00:00-06:00' },
]) {
  test(`a row and a head of Past Runs say the run’s Central day, the name ${at.when}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(at.now ?? '2026-08-26T18:00:00-05:00'))
    const late = { run: `${at.day}-box9-01`, created_at: at.stamp }
    await open(page, { runs: [runRow(late)], detail: late })
    const row = page.locator('.run-row')
    await expect(row, 'the row says another day than the run’s Central day').toContainText(at.named)
    await expect(row, 'the row does not say the clock time').toContainText(at.time)
    await openRun(page)
    await expect(page.locator('.runs-detail-title'), 'the head says another day than the row').toContainText(at.said)
    await expect(page.locator('.runs-detail-title'), 'the head does not say the clock time').toContainText(at.time)
  })
}

/* A refused answer in Review names a run in the words of its row. `run_names.json` holds the rows and the
 * words, and `harness/tests/t7/cli_identify.py` holds the server to the same file. */
const RUN_NAMES = JSON.parse(readFileSync(new URL('../../harness/tests/t7/run_names.json', import.meta.url), 'utf8')) as {
  runs: { run: string; created_at: string; said: string; row: Record<string, unknown> }[]
}

test('Past Runs rows that read alike each show the time the run started', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00-06:00'))
  await open(page, { runs: RUN_NAMES.runs.map(({ run, created_at, row }) => runRow({ run, created_at, ...row })) })
  await expect(page.locator('.run-row')).toHaveCount(RUN_NAMES.runs.length)
  for (const { run, said } of RUN_NAMES.runs) {
    const row = page.locator(`.run-row[title="${run}"]`)
    const place = await row.locator('.run-row-scope').textContent()
    const [cards, day, time, ...free] = await row.locator('.run-row-meta > span').allTextContents()
    const drawn = [place, cards, `${day} at ${time}`, ...free].join(', ').replace(/\s+/g, ' ')
    expect.soft(drawn, `the row of ${run} does not say the words of the refusal`).toBe(said)
  }
})

/* `photographed` is how many cards the run was sent over. A card whose read failed is one of them. */
/* The age is one character longer at 2 minutes than at 1. The sweep widens the fact before it a pixel at a time, so
 * every place where that character could move the line onto another one is tried. */
test('the head of a run is as tall at 2 minutes ago as at 1 minute ago, at 820', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-26T18:00:00-05:00'))
  await setViewport(page, { width: 820, height: 1180 })
  const fresh = { run: '2026-08-26-box9-01', created_at: '2026-08-26T17:59:00-05:00', scope: { box: 9, whole_box: false, cards: 128 }, started_by: 'terminal' }
  await open(page, { runs: [runRow(fresh)], detail: fresh })
  await openRun(page)
  const head = page.locator('.runs-detail-head')
  await expect(head).toContainText('1 minute ago')
  const swept = await head.evaluate((node) => {
    const facts = [...node.querySelector('.runs-detail-title .bn-eyebrow')!.children] as HTMLElement[]
    const when = facts.find((fact) => fact.textContent!.includes('1 minute ago'))!
    const atOne = when.textContent!
    const heights = new Set<number>()
    const differ: number[] = []
    for (let pad = 0; pad <= 600; pad++) {
      facts[0]!.style.paddingRight = `${pad}px`
      when.textContent = atOne
      const one = node.getBoundingClientRect().height
      when.textContent = atOne.replace('1 minute ago', '2 minutes ago')
      const two = node.getBoundingClientRect().height
      heights.add(one)
      if (one !== two) differ.push(pad)
    }
    return { heights: heights.size, differ }
  })
  expect(swept.heights, 'control: the sweep never wrapped the line').toBeGreaterThan(1)
  expect(swept.differ, 'the padding at which the older age changes the height of the head').toEqual([])
})

test('the list counts a card whose read failed among the cards to read', async ({ page }) => {
  const partly = {
    collected: false,
    phase: 'identify',
    batch_ids: ['msgbatch_a', 'msgbatch_b', 'msgbatch_c'],
    photographed: 3,
    counts: { cards_read: 1, cards_out: 1 },
  }
  await open(page, { runs: [runRow(partly)], detail: partly })
  await expect(page.locator('.run-row')).toContainText('1 of 3 read')
})

/* A released send has no answer and may be billed: the run says so, and is not waiting to start. */
test('a run whose lost send was released says so, and does not read as Pending', async ({ page }) => {
  test.slow() // each soft check that fails waits out its whole cap
  const freed = { collected: false, phase: 'ready', batch_ids: [], released: 1, may_be_billed: 1, counts: {}, usage: {} }
  await open(page, { runs: [runRow(freed)], detail: freed })
  await openRun(page)
  await expect.soft(page.locator('.runs-step').first().locator('.runs-step-summary')).toHaveText('1 card unlocked with no answer')
  await expect.soft(page.locator('.run-row')).toContainText('Not read')
  await expectSaysBilledOnce(page, 'May be billed', 0)
})

test('a refused send says the cards were not sent', async ({ page }) => {
  /* A refused create takes no batch, so the run reads ready. */
  const refused = { collected: false, phase: 'ready', batch_ids: [], counts: { cards_unsent: 2 }, usage: {} }
  await open(page, { runs: [runRow(refused)], detail: refused })
  await expect.soft(page.locator('.run-row')).toContainText('Not sent')
  await openRun(page)
  await expect.soft(page.locator('.runs-step').first().locator('.runs-step-summary')).toHaveText('2 cards not sent')
  const panel = page.locator('.runs-detail-panel')
  await expect.soft(
    panel.getByText('Nothing was sent, so nothing was spent. Press Identify Again.').filter({ visible: true }),
    'the run gives no reason and no way on',
  ).toHaveCount(1)
  await expect.soft(panel.getByRole('button', { name: 'Identify Again' })).toBeEnabled()
  await expect.soft(page.locator('.run-step-money')).toHaveText('Nothing spent')
})

// --------------------------------------------------------------------------- the reading

/* WHAT THE OPERATOR IS ACTUALLY DECIDING WHEN THEY DECIDE THE CROP.
 *
 * The owner's question was "walk me through how im supposed to understand crop with just this
 * dialog box", and the honest answer was that they could not: the step drew a checkbox reading
 * `Crop to the card` and a number reading `Max edge`, and every other user-visible string in
 * the block was one of those two labels. D32's whole argument — that the two are ONE decision,
 * and that cropping at an unchanged max edge sends MORE pixels rather than fewer — lived in a
 * decision entry and a code comment.
 *
 * These cases assert the repair where it matters: the pair cannot be split, and the sentence
 * is on screen BEFORE the press rather than inside the console the press produces. */

test('the reading is explained before Check cost is pressed, not after', async ({ page }) => {
  await open(page)
  await atReading(page)

  /* Nothing has been pressed, so there is no preflight and no console — and the explanation is
     already there. That ordering is the point: the console's own crop line is a receipt, and a
     receipt arrives after the decision. */
  await expect(page.locator('.run-quote')).toHaveCount(0)

  /* One box, so the three legs share a reading and the sentence is said once for the cart
     rather than once per row — the sentence is the same either way, and it is the sentence
     that is under test. */
  const says = page.locator('.runs-reading-says')
  /* ONE SHORT LINE PER READING (UX-153): what it does, never one box's measured cost. */
  await expect(says).toHaveText('Crops to the card, 1200px.')
})

test('each reading sends the pair it names, never half of one', async ({ page }) => {
  const wire = await open(page)
  await atReading(page)

  /* THE FAILURE THIS FORBIDS is the one D32 says it got wrong in public first: a crop at an
     unchanged 1568, which costs 26% MORE for asking for less. A preset sets both values or it
     is not a preset, so the assertion reads both out of one body. */
  await page.getByRole('button', { name: /^Cheapest/ }).click()
  await checkCost(page)

  const cheap = wire.filter((row) => row.path === '/pipeline/preflight').pop()
  expect(cheap?.body).toMatchObject({ crop: true, max_edge: 900 })

  await backToReading(page)
  await page.getByRole('button', { name: /^Whole frame/ }).click()
  await checkCost(page)

  const whole = wire.filter((row) => row.path === '/pipeline/preflight').pop()
  expect(whole?.body).toMatchObject({ crop: false, max_edge: 1568 })
})

test('the crop is drawn before it is paid for, and the cut is where the route put it', async ({
  page,
}) => {
  await open(page)
  await atReading(page)

  /* D32's amendment answered "walk me through how im supposed to understand crop with just
     this dialog box" with three named pairs and a sentence each. The sentences are prose about
     pixels; this is the same answer as a picture, and it has to be on screen while the pair is
     being CHOSEN — which is why it is asserted beside the chips rather than beside a run. */
  await expect(page.locator('.run-preview-card')).toHaveCount(1)
  await expect(page.locator('.run-preview-cut')).toHaveCount(1)

  /* THE OVERLAY IS THE ROUTE'S RECTANGLE, MAPPED — not decoration. 216 of 2160 is 10% and
     1728 of 2160 is 80%, so reading the style back out asserts the arithmetic that makes the
     picture true rather than that a blue box exists. */
  const cut = page.locator('.run-preview-cut')
  await expect(cut).toHaveAttribute('style', /left:\s*10%/)
  await expect(cut).toHaveAttribute('style', /width:\s*80%/)

  /* THE PICTURE IS THE PAYLOAD, WHICH IS THE HALF THAT MAKES ANY OF IT VISIBLE. The frame
     drew the stored photograph until 2026-08-29 — the same bytes at every reading, so the one
     thing being changed was the one thing it could not show. */
  const sent = page.locator('.run-preview-sent')
  await expect(sent).toHaveAttribute('src', /crop-1200$/)
  await expectSizedPhoto(page.locator('.run-preview-ghost'), 'the sample photo of a run')

  /* AND THE 1:1 WINDOW READS THE SAME FILE, which is why the two can never disagree about
     what is being sent: there is no second file to disagree with. */
  const detail = page.locator('.run-preview-detail')
  await expect(detail).toHaveAttribute('style', /crop-1200/)
  await expect(page.locator('.run-preview')).toContainText('1:1')
})

test('the picture follows the reading, and a whole-frame run draws no cut at all', async ({
  page,
}) => {
  const wire = await open(page)
  await atReading(page)
  await expect(page.locator('.run-preview-cut')).toHaveCount(1)

  /* ASSERTED AS AN ABSENCE, the same shape as the spend button's own case. A picture that kept
     drawing a rectangle after `Whole frame` was chosen would be a picture of a send that is
     not the one about to happen — D32's stale-estimate defect, in the medium the operator
     actually believes. */
  await page.getByRole('button', { name: /^Whole frame/ }).click()
  await expect(page.locator('.run-preview-cut')).toHaveCount(0)
  await expect(page.locator('.run-preview-card')).toHaveCount(1)

  const whole = wire.filter((row) => row.path === '/pipeline/crop-preview').pop()
  expect(whole?.body).toMatchObject({ crop: false, max_edge: 1568 })

  await page.getByRole('button', { name: /^Cheapest/ }).click()
  await expect(page.locator('.run-preview-cut')).toHaveCount(1)
  const cheap = wire.filter((row) => row.path === '/pipeline/crop-preview').pop()
  expect(cheap?.body).toMatchObject({ crop: true, max_edge: 900 })

  /* THE PICTURE ITSELF CHANGED, not just the figures under it. This is the assertion the
     owner's report earns: "the crop preview should also show the depixelation reflected as
     you change the options". */
  await expect(page.locator('.run-preview-sent')).toHaveAttribute('src', /crop-900$/)
})

test('arrow keys walk the box, and a text field keeps its own caret keys', async ({ page }) => {
  const wire = await open(page)
  await atReading(page)
  await expect(page.locator('.run-preview-count')).toContainText('card 1 of 543')

  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.run-preview-count')).toContainText('card 2 of 543')
  expect(wire.filter((row) => row.path === '/pipeline/crop-preview').pop()?.body).toMatchObject({
    offset: 1,
  })

  /* THE GUARD IS THE HALF WORTH ASSERTING. This panel holds a number input, and an unguarded
     window listener would steal the caret keys from it — the operator would be unable to move
     through a value they were editing. Reveal `Custom`, put the caret in its number field, and
     the walk must not move.

     WAITED FOR RATHER THAN ASSERTED IMMEDIATELY, and the first draft of this case got that
     wrong in a way worth recording: `toContainText` passes the instant the text matches, so
     "still card 2" was true a millisecond after the keypress whatever the guard did — the
     fetch is debounced at 140ms. The case passed against a build with the guard deleted. It
     waits past the debounce now, and then asserts BOTH the caption and the wire, because the
     wire is the half that cannot be true by accident. */
  await page.getByRole('button', { name: 'Custom' }).click()
  const edge = page.getByRole('spinbutton', { name: 'Max edge' })
  await edge.click()
  const before = wire.filter((row) => row.path === '/pipeline/crop-preview').length
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(500) // keep: asserts the arrow key sends no extra crop-preview
  await expect(page.locator('.run-preview-count')).toContainText('card 2 of 543')
  expect(wire.filter((row) => row.path === '/pipeline/crop-preview').length).toBe(before)
})

test('a game that claims no number band gets the cut and a reason, never a wrong strip', async ({
  page,
}) => {
  /* THE DEFECT THIS ROUTE SHIPPED WITH, found by the owner on box 1. It cut `geometry/crop.py`'s
     number band over every game, and `pipeline/games.py` refuses that in writing — the bands are
     fractions measured on a Pokemon card. The strip drew a Riftbound card's RULES TEXT as though
     it were a collector number. */
  await open(page, { previewGame: 'riftbound' })
  await atReading(page)

  /* THE FACT, NOT THE SERVER'S SENTENCE. The route answers with a paragraph naming
     `pipeline/games.py` and `geometry/crop.py`; the screen says the thing that is true about
     the card in front of the operator and what to do about it, which is this rebuild's rule
     for a raw string with a person on the other end. The refusal is still stated. */
  await expect(page.locator('.run-preview')).toContainText('No number band on this game')
  await expect(page.locator('.run-preview')).toContainText('point at the card')

  /* AND THE 1:1 VIEW STILL WORKS. The registry cannot say where a Riftbound card prints its
     identifier and it does not have to — the operator points at it. A refusal that took the
     magnifier away with it would have made this game strictly worse off than before. */
  await expect(page.locator('.run-preview-detail')).toHaveCount(1)

  /* AND THE CUT IS UNAFFECTED. A card is 63x88mm whatever is printed on it, so the crop is
     right for every game even where no band has ever been measured. */
  await expect(page.locator('.run-preview-cut')).toHaveCount(1)
})

test('the raw controls are behind Custom, and that is where the mistake is named', async ({
  page,
}) => {
  await open(page)
  await atReading(page)

  const box = page.getByRole('checkbox', { name: 'Crop to the card' })
  await expect(box).toHaveCount(0)

  await page.getByRole('button', { name: 'Custom' }).click()
  await expect(box).toBeVisible()
  await expect(page.getByRole('spinbutton', { name: 'Max edge' })).toBeVisible()

  /* DEMOTED, NOT DELETED — every pairing the three chips refuse to offer is reachable here,
     including the wrong one, so the sentence that replaces them has to name it. The wrong
     pairing is named by its measurement rather than by a shouted word now, which is the same
     claim: a crop at an unchanged 1568 cost 26% MORE. */
  const says = page.locator('.runs-reading-says')
  /* THE RANGE THAT WORKS, IN ONE LINE (UX-153), rather than the measurement behind it. */
  await expect(says).toContainText('Between 900 and 1400px works best')
})

test('changing the reading voids the estimate, because it changes what would be sent', async ({
  page,
}) => {
  const wire = await open(page)
  await atReading(page)
  await checkCost(page)
  await expect(page.locator('.run-button-money')).toHaveCount(1)

  /* THE MONEY GATE'S OWN RULE, APPLIED TO THE BYTES RATHER THAN TO THE CARDS. `scopeKey` was
     `box:indices` alone, so unticking the crop after Check cost left a stale figure standing
     above a live confirm — an estimate for a send that was no longer the one about to happen.

     RE-POINTED FROM "THE BUTTON GOES" TO "THE COST STAGE CANNOT BE GOT BACK TO", because the
     dialog reaches the confirm through a sequence: the reading is changed on the stage before
     the cost, so the confirm is already off screen while it is being changed and its absence
     there would prove nothing. What has to hold is that the walk back does not carry the old
     figure with it — the Cost stage is not a place the operator can return to, and the confirm
     they eventually press was quoted for the reading now chosen. A dialog that let the stages
     be walked freely over a stale quote fails this. */
  await backToReading(page)
  await page.getByRole('button', { name: /^Cheapest/ }).click()

  await expect(page.locator('.runs-stages').getByRole('button', { name: 'Cost' })).toHaveCount(0)
  await expect(page.locator('.run-button-money')).toHaveCount(0)

  await checkCost(page)
  /* THREE: the one the sheet ran by itself on opening (Q5), then the two pressed here. */
  expect(wire.filter((row) => row.path === '/pipeline/preflight')).toHaveLength(3)
  expect(wire.filter((row) => row.path === '/pipeline/preflight').pop()?.body).toMatchObject({
    crop: true,
    max_edge: 900,
  })
})

test('the cache line is drawn only where cards are already answered', async ({ page }) => {
  await open(page)
  await atReading(page)
  await checkCost(page)

  /* D32's known cache gap, said as what it means rather than as a fact about a hash: the crop
     and the max edge are not part of the cache identity, so a box re-read at a different
     reading serves the answers it was first read with and reports them as hits. */
  await expect(page.locator('.runs-quote-cache')).toContainText(
    'keep their first reading',
  )
})

test('nothing was cached, so the cache line says nothing', async ({ page }) => {
  await open(page, { cacheHits: 0 })
  await atReading(page)
  await checkCost(page)

  /* THE NEGATIVE HALF, and it is the half worth having. A sentence about answers that already
     exist, drawn over a box where none do, is a warning that trains the operator to skip it. */
  await expect(page.locator('.runs-quote-cache')).toHaveCount(0)
})

// ------------------------------------------------------------------------- the money gate

test('the control that spends does not exist until the free preflight has answered', async ({
  page,
}) => {
  await open(page)
  await atReading(page)

  /* ABSENT, NOT DISABLED. A disabled button is one attribute away from being pressable, and
     that attribute is exactly what a later refactor drops without noticing. */
  await expect(page.locator('.run-button-money')).toHaveCount(0)

  await checkCost(page)
  await expect(page.locator('.run-button-money')).toHaveCount(1)
})

test('the estimate and the card count are on screen before the confirm is', async ({ page }) => {
  /* Lines ahead of the report, so the log is taller than its well. */
  await open(page, { consoleLead: `${'scanned         one photograph\n'.repeat(60)}${'a sentence too long for one line of the log '.repeat(8)}\n` })
  await atReading(page)
  await checkCost(page)

  /* The numbers are the COMMAND'S, lifted out of its own preflight stdout — so this asserts
     the parse as well as the render. A panel that recomputed them could show a figure the log
     disagrees with, and the operator would have no way to tell which had drifted. The four
     used to be a definition list; they are the money figure and the line under it now, and
     every one of them is still on screen before the confirm is. */
  await expect(page.locator('.runs-quote-money')).toHaveText('$0.42')
  const line = page.locator('.runs-quote-line').first()
  await expect(line).toContainText('36 cards')
  await expect(line).toContainText('4 already answered')
  await expect(line).toContainText('40 photographs')
  /* AND THE SECOND LINE IS THE SELECTION'S OWN COUNT, which is the noun D33 changed: `cards`
     replaced `boxes` on the total, and it is not the same figure as `to_send` beside it — one
     is what the press is over and the other is what will be paid for. The two differing is the
     cache doing its job, and on this store it is the ordinary case. */
  await expect(page.locator('.runs-quote-line').nth(1)).toContainText('40 cards in the selection')

  /* And the command's own words, verbatim — docs/DESIGN.md's copy rule for the owner's
     screens. Behind a press since the rebuild, which the owner ruled on: the disclosures stay
     collapsed. What this asserts is that it is REACHABLE and unedited, which is the half D33
     was ever about. */
  await revealServerSaid(page.locator('.runs-composer'))
  await expect(page.locator('.run-console').first()).toContainText('estimated cost  $0.42')
  /* A long line wraps: nothing of it is cut off at the side. */
  await expect
    .poll(() => page.locator('.run-console').first().evaluate((el) => el.scrollWidth - el.clientWidth), { message: 'the log scrolls sideways' })
    .toBeLessThanOrEqual(0)
  /* It follows its tail, where this command's figures are. Only the live check's report opens at its top. */
  await expect
    .poll(() => page.locator('.run-console').first().evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollHeight - el.clientHeight - el.scrollTop <= 1), {
      message: 'the preflight log did not open at its last line',
    })
    .toBe(true)

  const confirm = page.locator('.run-button-money')
  await expect(confirm).toContainText('$0.42')
  await expect(confirm).toContainText('36')
})

/* The open sheet raises no start message, because its own Started stage says it. So the Start is held, the sheet is
 * shut, and the answer then raises the message. The sheet keeps the receipt for its next opening (`openAgain`). */
async function confirmAndShut(page: Page): Promise<void> {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/pipeline\/identify$/, async (route) => {
    await held
    await route.fallback()
  })
  const sent = page.waitForRequest(/\/pipeline\/identify$/)
  await page.locator('.run-button-money').click()
  await sent
  await page.locator('.runs-composer').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('.runs-composer')).toHaveCount(0)
  release()
}

async function openAgain(page: Page): Promise<void> {
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
}

/* THE PRESS BUYS THE CARDS THE QUOTE NAMED. A selection by box or state is re-read when the run starts, so a card
 * photographed after the quote would be bought with no figure for it. The Start sends the quote's own `keys`. */
test('the confirm sends exactly the cards the quote named, and the start message counts the cards to send', async ({ page }) => {
  const wire = await open(page)
  await atReading(page)
  await checkCost(page)
  await confirmAndShut(page)

  /* THE PRICE IS FOR THE CARDS TO SEND. The quote counted 36 of 40 cards, and the server took all 40: the toast and
   * the receipt put the money beside 36. Short waits, because the toast leaves by itself. */
  const brief = { timeout: 2000 }
  const toastBody = page.locator('.bn-toast', { hasText: 'started' })
  await expect.soft(toastBody, 'the toast counts the cards to send').toContainText('(36 cards)', brief)

  /* The cost stage is left behind by the press, and what replaces it is the receipt. */
  await openAgain(page)
  await expect(page.locator('.runs-receipt')).toBeVisible()
  await expect(page.locator('.run-quote')).toHaveCount(0)
  const line = page.locator('.runs-receipt-line')
  await expect.soft(line, 'the receipt counts the cards to send').toContainText('36 cards sent to be read', brief)
  await expect.soft(line, 'an exact count is not called a ceiling').not.toContainText(/at most/i, brief)

  const spend = wire.find((row) => row.path === '/pipeline/identify')
  expect(spend).toBeTruthy()
  const body = spend?.body as Record<string, unknown>
  expect(body.confirm).toBe(true)
  expect(body.keys, 'the Start sends the cards the quote named').toEqual(['9/1', '9/3'])
  expect(body.box, 'the Start does not name a box, which a later photograph joins').toBeUndefined()
  expect(body.state).toBeUndefined()
  expect(body.section).toBeUndefined()
  /* The reading travels with the keys. */
  expect(body.engine).toBe('haiku')
  expect(body.crop).toBe(true)
  expect(body.max_edge).toBe(1200)
  /* NO `indices` AND NO `scopes`, ASSERTED AS ABSENCES. Both are refused BY NAME server-side
     rather than ignored — a term the route quietly dropped would be a press over the whole
     drawer reported as a press over one card — so a screen that still sent either would earn a
     400 in front of the operator at the one moment that costs money. */
  expect(body.indices).toBeUndefined()
  expect(body.scopes).toBeUndefined()
})

test('the estimate is spent by the confirm, and the start message gives the server’s own count', async ({
  page,
}) => {
  /* The quote counted 36 to send. The server answers 34: two cards left the box before the Start. */
  await open(page, { sentCards: 34 })
  await atReading(page)
  await checkCost(page)
  await confirmAndShut(page)

  /* Short waits: the toast leaves by itself, and each claim must be read while it is up. */
  const brief = { timeout: 2000 }
  const toastBody = page.locator('.bn-toast', { hasText: 'started' })
  await expect.soft(toastBody, 'the start toast gives the server’s count').toContainText(/\b34 cards\b/, brief)
  await expect.soft(toastBody).not.toContainText(/\b36 cards\b/, brief)
  /* The quote held answered cards and the server took fewer than it, so 34 is only a ceiling. */
  await expect.soft(toastBody, 'the toast calls the count a ceiling').toContainText('(at most 34 cards)', brief)

  await openAgain(page)
  const receipt = page.locator('.runs-receipt')
  await expect(receipt).toBeVisible()
  const line = receipt.locator('.runs-receipt-line')
  await expect.soft(line, 'the receipt gives the server’s count').toContainText(/\b34 cards\b/, brief)
  await expect.soft(line).not.toContainText(/\b36 cards\b/, brief)
  await expect.soft(line, 'the receipt calls the count a ceiling').toContainText('At most 34 cards sent to be read', brief)

  /* The quote is cleared on success rather than left standing. Without this, pressing the
     confirm twice would start two runs on one estimate — and the second would be a second
     invoice for a number the operator only agreed to once. */
  await expect(page.locator('.run-button-money')).toHaveCount(0)
  await expect(page.locator('.runs-composer-foot')).toContainText('The quote is spent')
})

test('nothing to send draws no confirm at all, and says why', async ({ page }) => {
  await open(page, { toSend: 0, estimate: 0 })
  await atReading(page)
  await checkCost(page)

  await expect(page.locator('.run-button-money')).toHaveCount(0)
  const quote = page.locator('.run-quote')
  await expect(quote).toContainText('Nothing to send')
  await expect(quote).toContainText('nothing to spend')
  /* 4 of 40 are answered, so the rest are not sent for some other reason. */
  await expect(quote).toContainText('No card in this selection will be sent to be read')
  await expect(quote).not.toContainText('are already answered')
})

test('a live claim on these cards blocks the confirm rather than racing it', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-24T12:00:00-05:00'))
  await open(page, {
    claimed: {
      cards: 3,
      receipts: ['sub-7f3a'],
      runs: ['2026-08-24-box9-01'],
      sentence: 'Run 2026-08-24-box9-01 (receipt sub-7f3a) already claimed 3 of these card(s) (9/1, 9/2, 9/3) at 2026-08-24T09:00:00+00:00',
      boxes: [9],
      stopped_cards: 0,
      stopped: false,
      started_at: '2026-08-24T09:00:00+00:00',
    },
  })
  await atReading(page)
  await checkCost(page)

  /* Two live batches over one CARD is two invoices for one answer. The route refuses it as
     `cards_already_claimed`; the screen refuses to draw the button, so the operator never
     presses something that is going to fail.

     IT IS A CLAIM AND NO LONGER A BOX. `busy_run` compared BOX numbers and is deleted with the
     box this route no longer takes: it could not see a live run over a pile spanning two
     drawers in either direction, and it refused two disjoint selections in one drawer for no
     reason. The screen says the count, the box and the clock time. The run folder, the receipt
     and the raw time are machine names, so they are not in plain view. */
  await expect(page.locator('.run-button-money')).toHaveCount(0)
  const notice = page.locator('.run-quote .bn-notice', { hasText: 'already being paid for' })
  const seen = { useInnerText: true }
  /* AND THE COUNT IS ON THE LINE, because two cards is a double-click and four hundred is a
     different mistake — which is the figure D174 put on the row for exactly this reason. */
  await expect(notice).toContainText('3 cards')
  await expect.soft(notice, 'the box is not named').toContainText('Box 9', seen)
  await expect.soft(notice, 'the start is not said as a clock time').toContainText(/4:00\s*AM/i, seen)
  await expect.soft(notice, 'a receipt id is in plain view').not.toContainText('sub-', seen)
  await expect.soft(notice, 'a run folder name is in plain view').not.toContainText('2026-08-24-box9-01', seen)
  await expect.soft(notice, 'a raw time is in plain view').not.toContainText('T09:00', seen)
  await revealServerSaid(page.locator('.runs-composer'))
  await expect(notice, 'the run is named behind the fold').toContainText('2026-08-24-box9-01')
})

test('cards locked by a stopped run are not said to be being paid for', async ({ page }) => {
  await open(page, {
    claimed: {
      cards: 3,
      receipts: ['sub-7f3a'],
      runs: ['2026-08-24-box9-01'],
      sentence: 'Run 2026-08-24-box9-01 (receipt sub-7f3a) already claimed 3 of these card(s) (9/1, 9/2, 9/3) at 2026-08-24T09:00:00+00:00 — its holder is gone; unlock it to press again',
      stopped: true,
      started_at: '2026-08-24T09:00:00+00:00',
    },
  })
  await atReading(page)
  await checkCost(page)

  await expect(page.locator('.run-button-money'), 'a press is offered that can only be refused').toHaveCount(0)
  const notice = page.locator('.run-quote .bn-notice', { hasText: '3 cards' })
  await expect(notice).toContainText(/stopped/i, { useInnerText: true })
  await expect(notice, 'the way out is not named').toContainText(/unlock/i, { useInnerText: true })
  await expect.soft(notice).not.toContainText('already being paid for')
  await expect.soft(notice, 'a stopped run is offered to be watched').not.toContainText(/watch that run/i)
  await expect.soft(notice, 'a receipt id is in plain view').not.toContainText('sub-', { useInnerText: true })
})

test('a running and a stopped holder are counted apart', async ({ page }) => {
  await open(page, {
    claimed: {
      cards: 3,
      receipts: ['sub-7f3a', 'sub-9c1b'],
      runs: ['2026-08-24-box9-01', '2026-08-24-box9-02'],
      sentence: 'Run 2026-08-24-box9-01 (receipt sub-7f3a) already claimed 2 of these card(s)',
      boxes: [9],
      stopped_cards: 1,
      stopped: false,
      started_at: '2026-08-24T09:00:00+00:00',
    },
  })
  await atReading(page)
  await checkCost(page)

  const notice = page.locator('.run-quote .bn-notice', { hasText: 'already being paid for' })
  const seen = { useInnerText: true }
  await expect.soft(notice, 'the stopped card is counted as being paid for').toContainText('2 cards already being paid for, 1 locked by a stopped run', seen)
  await expect.soft(notice, 'the way to free the stopped card is not named').toContainText('To free the stopped card, close this, press Unlock', seen)
})

/* A SMALL PAID READ COSTS MONEY THAT ROUNDS TO NOTHING. The route rounds the estimate to cents, so it answers 0 for one
 * card: a press that sends a card to be paid for never shows $0.00. */
for (const press of [
  { name: 'the paid reading', reader: 'paid' as const, estimate: 0.003, free: undefined },
  { name: 'the second look', reader: 'free' as const, estimate: 0.003, free: { freeRead: 0, secondLook: 1 } },
]) {
  test(`a paid press under half a cent on ${press.name} is not priced at nothing`, async ({ page }) => {
    await open(page, { toSend: 1, estimate: press.estimate, free: press.free })
    await atReading(page, 9, press.reader)
    await page.getByRole('button', { name: press.reader === 'paid' ? /^Check cost/ : 'Check what it will read' }).click()
    const spend = page.locator('.run-button-money')
    await expect(spend).toContainText(/under a cent/i)
    await expect.soft(spend, 'the press is priced at nothing').not.toContainText('$0.00')
    await expect.soft(page.locator('.runs-quote-money'), 'the figure above the press says nothing').not.toContainText('$0.00')
  })
}

/* A CHECK STARTS ON OPENING ON CARDS, NEVER ON A PRESS OF "Cards". A sheet shut on Photos opens there again. */
test('pressing Cards on a sheet opened again starts no check and stays on Cards', async ({ page }) => {
  const wire = await open(page)
  await openComposer(page)
  await toReading(page, 'paid')
  await page.keyboard.press('Escape')
  await expect(page.locator('.runs-composer')).toHaveCount(0)
  await openAgain(page)
  await expect(page.locator('.run-quote, .run-engine').first()).toBeVisible()
  await settleMotion(page)
  const before = preflights(wire).length
  await page.locator('.runs-stages').getByRole('button', { name: 'Cards' }).click()
  await settleMotion(page)
  await afterPaint(page)
  await expect(page.locator('.runs-starts'), 'the sheet moved off Cards by itself').toBeVisible()
  await expect(page.locator('.run-quote')).toHaveCount(0)
  expect(preflights(wire), 'pressing Cards started a check').toHaveLength(before)
})

test('a read that is only starting is not called paid for, and names no release', async ({ page }) => {
  await open(page, {
    claimed: {
      cards: 3,
      receipts: [],
      runs: ['2026-08-24-box9-01'],
      sentence: '3 of these cards are in a read that is starting',
    },
  })
  await atReading(page)
  await checkCost(page)
  const quote = page.locator('.run-quote')
  await expect(quote).toContainText('3 cards in a read that is starting')
  /* The title counts the cards, so the body does not count them again. */
  await expect(quote).toContainText('Watch that run.')
  await expect(quote).not.toContainText('of these cards')
  await expect(quote).not.toContainText('already being paid for')
  await expect(quote).not.toContainText(/release|unlock/i)
})

// ------------------------------------------------------------------------- the free steps

test('join offers a preview that writes nothing', async ({ page }) => {
  const wire = await open(page)
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    const counts = { cards_in: 12, skus: 9, queued_main: 2, queued_parked: 1 }
    return route.fulfill({ status: 200, contentType: 'application/json', body: stepBody({ ok: true, exit_code: 0, dry_run: true, counts }) })
  })
  await openRun(page)


  /* THE TRUST SWITCH IS GONE, ASSERTED AS AN ABSENCE. "Trust my finish claim over the photo"
     was a checkbox here until D3's amendment of 2026-09-02 made its rule the ladder's own;
     a body carrying `bypass` again would mean the choice had come back. */
  await expect(
    page.getByRole('checkbox', { name: 'Trust my finish claim over the photo' }),
  ).toHaveCount(0)

  /* THE TRUST SWITCH IS GONE AND SO IS THE HALF OF THIS CASE THAT PRESSED IT. The finish-claim
     bypass was deleted from the screen on the owner's ruling for this rebuild, and `bypass` is
     no longer sent from anywhere in `app/src`. Asserting it here would be asserting a control
     the owner removed; asserting its absence would be a claim about a control rather than
     about behaviour. What is left is the property the case was named for. */
  await page.getByRole('button', { name: 'Preview' }).click()
  const join = wire.find((row) => row.path.endsWith('/join'))
  const body = join?.body as Record<string, unknown>
  expect(body.dry_run).toBe(true)
  expect(body.bypass).toBeUndefined()
  /* The route answers `dry_run: true`. A preview writes nothing, so its toast never names a match. */
  const toasts = page.locator('.bn-toast')
  await expect(toasts.filter({ hasText: 'Preview finished' })).toBeVisible()
  await expect(toasts.filter({ hasText: /Match (finished|refused)/ })).toHaveCount(0)
  await expect(page.locator('.run-result .runs-step-lede'), 'the preview gives no figures').toContainText(
    'A match would show 12 cards in, 9 products, 2 to review and 1 parked.',
  )
})

test('this run\'s own receipts download here; the import CSVs do not', async ({ page }) => {
  await open(page)
  await openRun(page)

  /* THE FILES WRITTEN BY THE COMMANDS PRESSED ON THIS SCREEN. `report.txt` and
     `pricing.json` come from join, `reconcile.txt` from reconcile — each one screen-inch
     from the button that produced it, which is docs/GATES.md's gap answered for the half of
     the artefacts that stayed. */
  /* BEHIND A CLOSED "Files" (UX-020): the record, one press away from the run. */
  await page.locator('.runs-detail-files > summary').click()
  const file = page.locator('.run-file').filter({ hasText: 'reconcile.txt' })
  await expect(file).toBeVisible()
  await expect(file).toHaveAttribute('download', 'reconcile.txt')
  expect(await file.getAttribute('href')).toContain('/pipeline/runs/')

  /* AND THE IMPORT CSVs ARE NOT HERE, ASSERTED AS AN ABSENCE (D54). They went to
     `#/pricing` with the press that writes them; `app/tests/pricing.spec.ts` carries the
     Gate B case verbatim at its new address. A deliberate removal that a later edit must
     not quietly undo — which is what an absence is for, and why this is not a weakening of
     the case it replaces. */
  await expect(page.locator('.run-file-import')).toHaveCount(0)
})

/* THE BYPASSED-RUN CASE IS DELETED WITH THE FEATURE IT COVERED. It asserted `.run-flagged`
   reading "209 cards resolved by your finish claim" on a run started with the finish-claim
   bypass; the owner deleted the bypass control from this rebuild, nothing in `app/src` sends
   `bypass` any more, and no screen draws the count. Rewriting it to assert something else
   would have been a case about a feature this branch does not have. */

// ------------------------------------------------------------- which drawer a run was over

/* A row leads with its box, then its count of cards, its day and its clock time. A free run says so at the end. */
const NEVER_SAID = /[Ff]ree [Rr]eader|no box on record|\(deleted\)|\b1 [Cc]ards\b/

/* A run that waits for its match has no counts yet. Its cards are those it sent and those answered from the store. */
const UNMATCHED_RUNS = [
  { what: 'with every card answered from the store', photographed: 0, already_answered: 5 },
  { what: 'with some cards answered from the store', photographed: 2, already_answered: 3 },
  /* A free read is sent nothing: its record's cards are its only count. */
  { what: 'by the free reader', run: '2026-08-24-match-sweep-03', batch_ids: [], recorded_cards: 5 },
].map(({ what, ...sent }) => ({
  kind: `not matched yet ${what}`,
  row: runRow({ created_at: '2026-08-24T14:05:00Z', scope: null, box_name: 'WB1 R2', box_former: false, answered: 5, no_answer: [], ...sent }),
  name: 'WB1 R2',
  count: /(?<!\d)5 Cards\b/i,
  boxes: ['WB1 R2'],
  free: sent.recorded_cards !== undefined,
}))

for (const kind of [...NAMED_RUNS, ...UNMATCHED_RUNS]) {
  test(`a row and the head of Past Runs name a run ${kind.kind}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-26T18:00:00-05:00'))
    await open(page, { runs: [kind.row], detail: kind.row })
    const row = page.locator('.run-row')
    await expect(row).toBeVisible()
    const text = await row.innerText()
    expect.soft(text.trim().startsWith(kind.name), `the row does not lead with "${kind.name}": ${text}`).toBe(true)
    const count = text.search(kind.count)
    const day = text.search(/Aug 24\b/)
    const time = text.search(/(?<!\d)9:05\s?AM/)
    expect.soft(count, `the row has no card count: ${text}`).toBeGreaterThan(-1)
    expect.soft(day, `the row has no day: ${text}`).toBeGreaterThan(-1)
    expect.soft(time, `the row has no clock time: ${text}`).toBeGreaterThan(-1)
    expect.soft(count < day && day < time, `the row’s order is not cards, day, time: ${text}`).toBe(true)
    if (kind.free) expect.soft(text.search(/Free Read(?!er)/), `the row does not end with the free note: ${text}`).toBeGreaterThan(time)
    else expect.soft(text, 'a paid run is said to be free').not.toMatch(/Free Read/)
    expect.soft(text, 'the row says words it must not').not.toMatch(NEVER_SAID)
    await openRun(page)
    await expect.soft(page.locator('.runs-detail-h'), 'the head names the run another way than its row').toHaveText(kind.name)
    for (const box of kind.boxes) {
      await expect.soft(page.locator('.runs-detail-panel'), `the open run does not list the box ${box}`).toContainText(box)
    }
    await expect.soft(page.locator('.runs-detail-head'), 'the head says words it must not').not.toContainText(NEVER_SAID)
    /* A run over a whole box or ticked cards heads with those words, and a free read's head states no count. Any
     * other head's first words are its row's count. */
    if (kind.row.scope === null && !kind.free) await expect.soft(page.locator('.runs-detail-eyebrow > span').first(), 'the head says another count than its row').toHaveText(kind.count)
  })
}

test('the title of an open run over several boxes breaks outside the first box name at 820', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1180 })
  const name = 'BOX 2 ROW 1'
  const many = runRow({
    box: null, box_name: null, scope: null, boxes: 8, photographed: 2376,
    box_names: [name, 'BOX 2 ROW 2', 'BOX 2 ROW 3', 'BOX 2 ROW 4', 'BOX 2 ROW 5', 'BOX 3 ROW 1', 'BOX 3 ROW 2', 'BOX 3 ROW 3'],
  })
  await open(page, { runs: [many], detail: many })
  await openRun(page)
  const title = page.locator('.runs-detail-h')
  await expect(title).toContainText('7 More Boxes')
  await afterPaint(page)
  /* The line tops of the box name's letters, and of the title's first and last letters. */
  const tops = await title.evaluate((head, lead) => {
    const texts: Text[] = []
    const walk = document.createTreeWalker(head, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) if ((walk.currentNode as Text).data.trim() !== '') texts.push(walk.currentNode as Text)
    const topsOf = (node: Text, from: number, to: number) => {
      const range = document.createRange()
      range.setStart(node, from)
      range.setEnd(node, to)
      return [...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.top))
    }
    const holds = texts.find((node) => node.data.includes(lead))!
    const first = texts[0]!
    const last = texts[texts.length - 1]!
    return {
      name: [...new Set(topsOf(holds, holds.data.indexOf(lead), holds.data.indexOf(lead) + lead.length))],
      first: topsOf(first, 0, 1)[0]!,
      last: topsOf(last, last.data.length - 1, last.data.length)[0]!,
    }
  }, name)
  expect(tops.last, 'control: the title takes more than one line, so it has a break to place').toBeGreaterThan(tops.first)
  expect(tops.name, 'the box name is split over two lines').toHaveLength(1)
})

/* The server lists the run made last first. */
test('two runs of one box on one day never read alike in Past Runs', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-26T18:00:00-05:00'))
  const later = runRow({ run: '2026-08-24-box9-02', box_name: 'WB1 R2', photographed: 40, created_at: '2026-08-24T19:30:00Z' })
  const earlier = runRow({ run: '2026-08-24-box9-01', box_name: 'WB1 R2', photographed: 40, created_at: '2026-08-24T14:05:00Z' })
  await open(page, { runs: [later, earlier] })
  const rows = page.locator('.run-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.first(), 'control: the run made last stands first').toHaveAttribute('title', later.run)
  await expect.soft(rows.first(), 'the later run does not say its time').toContainText(/(?<!\d)2:30\s?PM/)
  await expect.soft(rows.nth(1), 'the earlier run does not say its time').toContainText(/(?<!\d)9:05\s?AM/)
})

test('a row of Past Runs says on hover that its date is when the run was made', async ({ page }) => {
  await open(page, { runs: [runRow({ created_at: '2026-08-24T14:05:00Z' })] })
  const when = page.locator('.run-row-when')
  await expect(when).toBeVisible()
  const hover = await when.evaluate((el) => el.closest('[title]')?.getAttribute('title') ?? '')
  expect(hover, 'the hover over the date does not say what the date is').toMatch(/\b(made|started|created)\b/i)
})

test('a run row names the drawer, and takes the name from the server', async ({ page }) => {
  const own = runRow({ run: '2026-08-24-match-sweep-01', box: null, box_name: null, scope: null })
  /* The free reader's run whose cards all stand in one box now: the server names that box on it. */
  const inOneBox = runRow({ run: '2026-08-24-match-sweep-02', box: 12, box_name: 'codes', scope: null })
  await open(page, {
    runs: [
      runRow({ run: '2026-08-24-box12-01', box: 12, box_name: 'codes', phase: 'emit' }),
      runRow(),
      own,
      inOneBox,
    ],
  })

  /* D56. The list drew `box 9` — a digit, on a screen whose whole question is which box you
     are about to spend money on. The name comes off `GET /pipeline/runs`, joined against the
     registry at read time, so it is current rather than whatever the manifest happened to
     record. D259 OVERRIDES D56's OWN NUMBER-BESIDE-NAME ARGUMENT: the name alone is drawn
     where there is one, off `boxTitle`'s single name-or-number answer, never `Box N · Name`.

     BOTH ARMS, and the second one is the assertion that matters: an unnamed box draws the
     number ALONE. D20 leaves a name optional, so `Box 9 · —` would draw a fault where there
     is none. */
  const rowScope = (run: string) => page.locator(`.run-row[title="${run}"] .run-row-scope`)

  /* SELECTED BY RUN NAME AND NOT BY INDEX, because this list is PARTITIONED: box 9 is the
     picked box, so its run sorts above box 12's whatever order the server sent them in. An
     index here would be asserting the grouping by accident and would move the day either
     fixture's box changed. */
  /* D259: the box's own NAME, never `Box N · Name` — `runScope.ts:runBoxLabel` falls to
     `boxTitle`'s single name-or-number answer. */
  await expect(rowScope('2026-08-24-box12-01')).toContainText(/^codes\b/)
  await expect(rowScope('2026-08-24-box9-01')).toContainText(/^Box 9\b/)

  /* The free reader's own run is named by where its cards stand, as any run is, and says it was free. */
  await page.route(/\/pipeline\/runs\/2026-08-24-match-sweep-01$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...own, console: '', files: [], manifest: {} }) }),
  )
  await expect.soft(rowScope(own.run), 'a free run with no box').toContainText(/^No Box\b/)
  await expect.soft(rowScope(inOneBox.run), 'a free run is not named for the box its cards stand in').toContainText(/^codes\b/)
  await expect.soft(page.locator(`.run-row[title="${inOneBox.run}"]`), 'a free run does not say it was free').toContainText(/Free Read(?!er)/)
  await expect.soft(page.locator('.run-row[title="2026-08-24-box12-01"]'), 'a paid run is said to be free').not.toContainText('Free Read')
  await page.locator(`.run-row[title="${own.run}"]`).click()
  await expect(page.locator('.runs-detail-title')).toContainText(/\S/)
  await expect(page.locator('.runs-detail-title')).not.toContainText('Whole box')
})

test('a run over a deleted drawer says so, and the drawer on the shelf does not', async ({
  page,
}) => {
  /* D145. THE OWNER'S REPORT: *"i deleted an old box 1, started writing into a new
     box (now new box 1) and if i go on say my runs tab it shows that i'd run a 'Box 1' run a
     long time ago etc. it's confusing."*

     The store could already tell — D36 refuses the join and D56 withholds the name, both on
     `box_disowns_run` — and withholding a name is not a sentence: the departed drawer drew
     `Box 1`, which on this screen is indistinguishable from a live box nobody named. The
     server decides it (`box_former`, off the run's own `box_bid` where it has one) and this is
     the half a person reads.

     BOTH ROWS, AND THE SECOND IS THE ONE THAT WOULD HAVE CAUGHT A BLUNT FIX. Marking every run
     over a reused number would have traded one confusing row for two; the drawer on the shelf
     is an ordinary row with an ordinary name.

     THE MARKER SURVIVES D259. `Pokemon shakedown (Deleted)` and never a bare id: `boxTitle`'s
     name-or-number answer is what `(Deleted)` is appended to (`runScope.ts:runBoxLabel`), so a
     departed drawer with a name still gives its name, never `Box 1 (Deleted)` beside it. And
     the TRUE INDEX is drawn nowhere, which is the owner's ruling in their own words: *"an
     index # not visible anywhere in the app"*. */
  await open(page, {
    runs: [
      runRow({
        run: '2026-08-22-box1-03',
        box: 1,
        box_bid: 1,
        box_former: true,
        box_name: 'Pokemon shakedown',
      }),
      runRow({ run: '2026-08-29-box1-01', box: 1, box_bid: 2, box_former: false, box_name: 'RB Epics' }),
    ],
  })

  const rowScope = (run: string) => page.locator(`.run-row[title="${run}"] .run-row-scope`)

  await expect(rowScope('2026-08-22-box1-03')).toContainText('Pokemon shakedown (Deleted)')
  await expect(rowScope('2026-08-29-box1-01')).toContainText(/^RB Epics\b/)
  await expect(rowScope('2026-08-29-box1-01'), 'the box on the shelf is said to be deleted').not.toContainText(/deleted/i)

  /* AND THE TRUE INDEX IS DRAWN NOWHERE. The names lead their rows, so these assertions ARE
     that proof for this row: both runs carry a `box_bid` and neither label contains it. A
     separate sweep over the page for the word would pass whether or not the id were rendered
     as a bare number, which is the shape it would actually take. */
})

test('a run that predates the true index is still marked, and has no name to recover', async ({
  page,
}) => {
  /* THE ARM THE OWNER'S OWN MACHINE TAKES, and it needs its own `test` rather than a second
     `open` inside the one above: `open` re-stubs the wire, and the list the first fixture
     already painted is what `.first()` would read. That is the click-then-mutate race
     DEBT23 names, one register up — and it cost this case a red on its first
     run, which is the guard working.

     Every run on the owner's machine predates `box_bid`, so the server answers by the older
     rule (`box_disowns_run`, D36/D56). It can say THAT the drawer departed and not WHICH, so
     there is no name to recover — and `(deleted)` alone is already the whole of what the
     complaint asked for. A placeholder in the name's place would draw a fault where there is
     none (D56). */
  await open(page, {
    runs: [runRow({ run: '2026-08-22-box1-03', box: 1, box_bid: null, box_former: true, box_name: null })],
  })

  await expect(page.locator('.run-row-scope').first()).toContainText('Box 1 (Deleted)')
})

test('a run predating the box field still finds its box from its scope, and is grouped by it', async ({
  page,
}) => {
  /* THE FALLBACK, NARROWED TO THE ONE ARM THAT IS NOT A GUESS. `boxOf` read three sources in
     order: the server's `box`, the manifest's `scope.box`, and — last — `/box(\d+)/` over the
     capture directory. THE PATH ARM IS DELETED on both sides of the wire
     (D180), because it is confidently WRONG on two of the operator's own
     runs: `2026-09-02-box6-01`'s 65 cards are all in box 3 today and `2026-08-29-box1-01`'s 99
     are too, while the regex answers 6 and 1. A number read off a folder is a guess that
     RESOLVES, which is the one kind of wrong nothing downstream can catch.

     WHAT IS KEPT IS THE `scope` ARM, and it is not dead code: this payload is CAST rather than
     validated, so a client talking to a server that predates the `box` field must not silently
     lose which drawer every run was over.

     GROUPING IS WHAT THIS ACTUALLY GUARDS. `boxOf` decides which runs are filed under the
     drawers the selection names, and a null there would push a run about the drawer you are
     standing in down into `Other drawers`. */
  await open(page, {
    runs: [runRow({ box: undefined, box_name: undefined, scope: { box: 9, whole_box: true, cards: null } })],
  })

  await expect(page.locator('.run-row-scope').first()).toContainText(/^Box 9\b/)

  await openComposer(page)
  await pickBox(page, 9)
  await page.keyboard.press('Escape')
  await expect(page.locator('.runs-composer')).toHaveCount(0)

  await expect(page.locator('.run-group')).toHaveText(/Picked drawers/)
})

test('a run that names no drawer at all draws none, rather than a number off a folder', async ({
  page,
}) => {
  /* THE DELETION, ASSERTED (D180). A run whose manifest carries neither a
     `box` on the wire nor a `scope` block used to be placed by parsing its capture directory's
     name. It draws NO drawer now.

     NULL IS WHAT EVERY READER WANTED. `runBoxLabel` returns null and the row says nothing;
     `refuse_reallocated` (D36) has nothing to compare and reports the run unverified rather
     than passing it onto another drawer's records. What it costs is the label on a pre-D145
     terminal run that has never been re-joined — two on the operator's store, and it was
     answering WRONGLY for both. */
  await open(page, {
    runs: [
      runRow({
        box: undefined,
        box_name: undefined,
        scope: null,
        capture_dir: '/tmp/captures/cards/box6',
      }),
    ],
  })

  /* WORDS, NOT A BLANK AND NOT A NUMBER: it is the honest rendering of a manifest that names no
     drawer. The capture directory in this fixture is `.../box6`, which is exactly the string the
     deleted regex would have read `6` out of. */
  await expect(page.locator('.run-row-scope')).toContainText(/^No Box\b/)
  await expect(page.locator('.run-row')).not.toContainText(/Box 6|no box on record/)
})

/* A claim correction on Inventory leaves cards waiting for Join Again, and its receipt sends the person here. */
test('a run with cards that wait for Join Again says so, stands first, and keeps its place after Join Again', async ({ page }) => {
  const other = runRow({ run: '2026-08-25-box9-01' })
  const waiting = runRow({ box: 12, box_name: 'codes', scope: { box: 12, whole_box: true, cards: null }, join_again: 2 })
  await open(page, { runs: [other, waiting], detail: waiting })
  const rows = page.locator('.run-row')
  await expect(rows.first(), 'the run with waiting cards does not stand first').toHaveAttribute('title', waiting.run)
  await expect.soft(rows.first(), 'its row does not say what waits').toContainText('2 cards wait for Join Again')
  await expect.soft(rows.nth(1), 'a run with nothing waiting says Join Again').not.toContainText('Join Again')

  /* With a drawer picked the list is grouped, and the waiting run still stands above every group. */
  await openComposer(page)
  await pickBox(page, 9)
  await page.keyboard.press('Escape')
  await expect(page.locator('.run-group')).toHaveText([/Picked drawers/])
  await expect(rows.first(), 'a picked drawer’s run stands above the waiting one').toHaveAttribute('title', waiting.run)

  /* The press matches the cards, so every read of the list after it counts none. */
  await page.route(/\/pipeline\/runs$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [other, { ...waiting, join_again: 0 }] }) }),
  )
  await rows.first().click()
  await page.getByRole('button', { name: 'Join Again', exact: true }).click()
  await expect(rows.first(), 'the list was not read again').not.toContainText('Join Again')
  await expect(rows.first(), 'the row moved under the person').toHaveAttribute('title', waiting.run)
})

// ------------------------------------------------------------------- several drawers
//
// THE CART IS GONE AND THE CAPABILITY IS NOT (D180). That
// entry made a send a cart of boxes, one detached child per drawer, each with its own reading.
// It also named its own reopening condition — *"a cart that is never used with more than one
// box"* — and the measurement does NOT meet it: on 2026-09-01 the operator sent boxes 3, 4 and
// 5 in ONE press, three run directories created in the same second.
//
// SO `box` IS A LIST-VALUED TERM AND THAT PRESS IS ONE SELECTION. What went is the per-drawer
// READING, which is the argument D180 actually rested on and which no press has ever used: all
// three legs of that press carried `max_edge` 1200, and 12 of 15 runs on this store share it.
// These cases hold that the screen sends what it drew, that the confirm is gated on the TOTAL,
// and that one reading reaches the whole selection.

test('several drawers are one selection, one estimate and one confirm', async ({ page }) => {
  const wire = await open(page)
  await openComposer(page)
  await pickBox(page, 9)
  await pickBox(page, 12)
  await toReading(page)

  /* ONE READING PICKER FOR THE PRESS, where there was one row per box. */
  await expect(page.locator('.run-leg')).toHaveCount(0)
  /* The header behind the dialog carries the same selection, which is what the operator is
     left looking at when the dialog closes. */
  await expect(page.locator('.runs-scope')).toContainText('2 boxes')

  await checkCost(page)

  const asked = wire.filter((row) => row.path === '/pipeline/preflight').pop()
  const body = asked?.body as { box?: number[] }
  expect(body.box).toEqual([9, 12])

  /* THE CONFIRM QUOTES THE TOTAL. Two drawers at 36 each is 72 cards and $0.84 — a screen that
     read one figure and called it the total would say 36 and $0.42 here, which is the one
     number the operator is agreeing to and the one that must not be understated. */
  const confirm = page.locator('.run-button-money')
  await expect(confirm).toContainText('72')
  await expect(confirm).toContainText('$0.84')
  /* AND IT COUNTS CARDS, NOT BOXES. It said `in 2 boxes`; D33's rule is that the total is
     "the number the operator agrees to spend", and boxes are not what is being bought. */
  await expect(confirm).not.toContainText('boxes')

  await confirm.click()
  const spend = wire.find((row) => row.path === '/pipeline/identify')
  const sent = spend?.body as { confirm?: unknown; box?: number[]; keys?: string[] }
  expect(sent.confirm).toBe(true)
  expect(sent.keys, 'the Start sends the cards the quote named, from both boxes').toEqual(['9/1', '9/3', '12/1', '12/3'])
  expect(sent.box).toBeUndefined()
})

/* A CHECK THAT FAILED IS NOT A QUOTE. The route answers 200 with `ok: false`, a non-zero exit, no figure, and the
 * command's own refusal as the last line of its console. */
/* The reason on screen is the refusal line, without its prefix. A line that names a path or a flag stays behind
 * "What the server said". */
const NO_REASON = 'The check stopped before it counted the cards.'
/* The held box keeps an empty line for saved answers, except over what still needs reading, which commonly holds none. */
for (const [name, reason, said, selection, cacheLines] of [
  ['says why', 'Nothing to identify: box 9 names no photograph, out of 40 scanned', 'Nothing to identify', { box: [9] }, 1],
  ['drops the refusal prefix', 'refused: another send holds 3 of these cards', 'Another send holds 3 of these cards.', { box: [9] }, 1],
  ['keeps a path off the screen', 'refused: cannot read /tmp/box9/manifest', NO_REASON, { box: [9] }, 1],
  ['keeps a flag off the screen', 'stopped: pass --reidentify-stale to read them again', NO_REASON, { box: [9] }, 1],
  ['over what still needs reading keeps no empty saved-answers line', 'refused: another send holds 3 of these cards', 'Another send holds 3 of these cards.', { state: 'captured' }, 0],
] as const) test(`a failed cost check ${name}, and offers no figure and no spend`, async ({ page }) => {
  await open(page)
  await atReading(page)
  await page.route(/\/pipeline\/preflight$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        exit_code: 1,
        selection,
        keys: ['9/1'],
        sentence: 'box 9',
        scope: null,
        capture_dirs: ['/tmp/captures/cards'],
        console: `capture dir     /tmp/box9\n${reason}\n`,
        claimed: null,
        total: { photographs: null, cache_hits: null, to_send: null, estimate_usd: null, cards: 1, ...NO_FREE_FIELDS },
      }),
    }),
  )
  const answered = page.waitForResponse(/\/pipeline\/preflight$/)
  await page.getByRole('button', { name: /^Check cost/ }).click()
  await answered

  const composer = page.locator('.runs-composer')
  await afterPaint(page)
  /* Each claim soft and short, so one failure neither hides the others nor runs the case out of time. */
  const brief = { timeout: 2000 }
  const notice = page.locator('.runs-check-failed')
  await expect.soft(notice, 'the reason is on screen with no disclosure opened').toContainText(said, { ...brief, useInnerText: true })
  await expect.soft(notice, 'no prefix, path or flag on screen').not.toContainText(/refused:|stopped:|\/tmp|--/, { ...brief, useInnerText: true })
  await expect.soft(page.locator('.run-button-money'), 'no spend button').toHaveCount(0, brief)
  await expect.soft(page.locator('.runs-quote-money'), 'no figure').toHaveCount(0, brief)
  await expect.soft(composer).not.toContainText(/\b0 cards to (send|match)/, brief)
  await expect.soft(composer, 'no claim of a quote').not.toContainText('quoted for exactly these cards', brief)
  await expect.soft(composer.locator('.runs-quote-sizer .runs-quote-cache'), 'the lines held for saved answers').toHaveCount(cacheLines, brief)
})

/* TWO RUNS OF ONE BOX ON ONE DAY CAN BE TOLD APART: each row carries its card count and its clock time. */
test('the run picker’s rows carry each run’s card count and time', async ({ page }) => {
  /* `photographed` counts what was SENT: a run answered wholly from the store sent 0 cards and still holds 37. */
  const row = (run: string, created_at: string, sent: number, cards: number, answered?: number) =>
    runRow({ run, created_at, photographed: sent, counts: { cards_in: cards }, answered })
  /* The first run answered 40 cards and 3 failed before the join, so picking it takes 40. The second has no
     `answered`, and states the join's count. The third sent nothing: picking it takes the cards of its press.
     The fourth holds no answers yet. The fifth sent nothing and recorded no cards. */
  await open(page, {
    runs: [
      row('2026-08-24-box9-01', '2026-08-24T18:12:00+00:00', 0, 37, 40),
      row('2026-08-24-box9-02', '2026-08-24T18:45:00+00:00', 58, 58),
      runRow({ run: '2026-08-24-box9-03', created_at: '2026-08-24T19:05:00+00:00', counts: {}, nothing_sent: 7, answers_not_in: false }),
      runRow({ run: '2026-08-24-box9-04', created_at: '2026-08-24T19:20:00+00:00', counts: {}, answers_not_in: true }),
      runRow({ run: '2026-08-24-box9-05', created_at: '2026-08-24T19:35:00+00:00', counts: {}, phase: 'failed', nothing_sent: null, answers_not_in: false }),
    ],
  })
  await openComposer(page)
  await page.locator('.runs-starts').getByRole('button', { name: 'A previous run’s cards' }).click()
  await page.locator('.runs-composer').getByRole('button', { name: /Pick one/ }).click()
  const options = page.getByRole('listbox').getByRole('option')
  await expect(options).toHaveCount(5)
  const [first = '', second = '', unsent = '', notIn = '', unnamed = ''] = await options.allInnerTexts()
  expect.soft(unnamed, 'a run that sent nothing and recorded no cards says so').toContain('nothing sent')
  expect.soft(unsent, 'a run that sent nothing counts its press and says so').toMatch(/\b7 cards\b[\s\S]*nothing sent/)
  expect.soft(notIn, 'a run with no answers yet says so').toContain('answers not in')
  expect.soft(first, 'control: an answered run says neither').not.toMatch(/nothing sent|answers not in/)
  expect(first, 'the first run’s row counts the cards picking it takes').toMatch(/\b40 cards\b/)
  expect(second, 'the second run’s row carries its card count').toMatch(/\b58\b/)
  const clock = /\b\d{1,2}:\d{2}\b/
  expect(first, 'the first run’s row carries its time').toMatch(clock)
  expect(second, 'the second run’s row carries its time').toMatch(clock)
  expect(first.match(clock)?.[0]).not.toBe(second.match(clock)?.[0])

  /* The line about a picked run says the count its row says, and none where the row states none. */
  const line = page.locator('.runs-composer-note')
  const trigger = page.locator('.runs-composer .runs-run-pick')
  await options.nth(0).click()
  await expect.soft(line, 'the line states another count than the picked row').toContainText(/the cards of Box 9, 40 Cards, Aug 24/)
  await trigger.click()
  await options.nth(2).click()
  await expect.soft(line, 'the line states another count than the row of a run that sent nothing').toContainText(/the cards of Box 9, 7 Cards, Aug 24/)
  await trigger.click()
  await options.nth(3).click()
  await expect.soft(line, 'the line states a count its picker row does not').toContainText('the cards of Box 9, Aug 24')
})

const NOT_IN = 'Its answers are not in. Its Identify step shows how far the read got.'

/** Picks a run whose answers are not in as the selection and checks its cost: the server refuses it. */
async function refusedRunCheck(page: Page) {
  const runs = ['2026-08-24-box9-01', '2026-08-24-box9-02'].map((run, at) =>
    runRow({ run, created_at: `2026-08-24T18:${at}5:00+00:00`, answered: 40, answers_not_in: at === 1 }),
  )
  await open(page, { runs })
  await page.route(/\/pipeline\/preflight$/, async (route) => {
    const body = route.request().postDataJSON() as { run?: string }
    if (body.run !== '2026-08-24-box9-02') return route.fallback()
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'run_answers_not_in', message: NOT_IN } }),
    })
  })
  await openComposer(page)
  await page.locator('.runs-starts').getByRole('button', { name: 'A previous run’s cards' }).click()
  await page.locator('.runs-composer').getByRole('button', { name: /Pick one/ }).click()
  /* By its place, so the case reaches the check whatever words the row carries. */
  await page.getByRole('listbox').getByRole('option').nth(1).click()
  await toReading(page)
  await page.getByRole('button', { name: /^Check cost/ }).click()
  await expect(page.locator('.runs-composer .bn-notice').filter({ hasText: NOT_IN })).toBeVisible()
}

test('a run whose answers are not in is refused in its own words, with a press that opens that run', async ({ page }) => {
  const detailReads: string[] = []
  page.on('request', (request) => {
    const found = /\/pipeline\/runs\/([^/]+)$/.exec(new URL(request.url()).pathname)
    if (found !== null) detailReads.push(found[1] ?? '')
  })
  await refusedRunCheck(page)
  const way = page.locator('.runs-composer').getByRole('button', { name: 'Open That Run' })
  await expect(way, 'the refusal carries a way to the run').toBeVisible()
  await way.click()
  await expect(page.locator('.runs-composer')).toBeHidden()
  await expect(page.locator('.runs-detail-panel')).toBeVisible()
  await expect.poll(() => detailReads.at(-1), { message: 'the run opened is the refused one' }).toBe('2026-08-24-box9-02')

  /* The answers come in while the sheet is shut: the next opening reads the runs again and repeats no refusal. */
  await page.route(/\/pipeline\/runs$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const runs = ['2026-08-24-box9-01', '2026-08-24-box9-02'].map((run, at) =>
      runRow({ run, created_at: `2026-08-24T18:${at}5:00+00:00`, answered: at === 1 ? 33 : 40, answers_not_in: false }),
    )
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ runs }) })
  })
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await expect(page.locator('.runs-composer')).toBeVisible()
  await expect.soft(page.locator('.runs-composer .bn-notice').filter({ hasText: NOT_IN }), 'the shut sheet’s refusal is not repeated').toHaveCount(0)
  await page.locator('.runs-stages').getByRole('button', { name: 'Cards' }).click()
  await expect(page.locator('.runs-composer .runs-pick-said'), 'the picked run’s row is read again').toContainText('33 cards')
})

test('a refusal about one run is not said of the next run picked', async ({ page }) => {
  await refusedRunCheck(page)
  await page.locator('.runs-stages').getByRole('button', { name: 'Cards' }).click()
  await page.locator('.runs-composer .runs-pick-said').getByRole('button', { name: /40 cards/ }).click()
  await page.getByRole('listbox').getByRole('option').nth(0).click()
  await expect(page.locator('.runs-composer .bn-notice').filter({ hasText: NOT_IN })).toHaveCount(0)
})

/** Holds preflight number `n` (from 1) until the case releases it, and answers it as `answers[n]` says: a quote whose
 *  sentence names it, or a 500. Registered after `open`, so it wins. */
async function heldChecks(page: Page, hold: number[], fail: number[] = []) {
  const bodies: SelectionBody[] = []
  const release: Record<number, () => void> = {}
  const gates = new Map(hold.map((n) => [n, new Promise<void>((done) => (release[n] = done))]))
  await page.route(/\/pipeline\/preflight$/, async (route) => {
    const body = route.request().postDataJSON() as SelectionBody
    const n = bodies.push(body)
    await gates.get(n)
    /* A screen that cancels the old check leaves nothing to answer. */
    const answer = (reply: { status: number; contentType: string; body: string }) => route.fulfill(reply).catch(() => null)
    if (fail.includes(n)) {
      await answer({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'preflight_failed', message: `Check number ${n} broke.` } }),
      })
      return
    }
    await answer({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        exit_code: 0,
        selection: body,
        keys: quotedKeys(body),
        sentence: `check number ${n}`,
        scope: null,
        capture_dirs: ['/tmp/captures/cards'],
        console: PREFLIGHT_CONSOLE,
        claimed: null,
        total: { photographs: 40, cache_hits: 0, to_send: 40, estimate_usd: 0.42, cards: 40, ...NO_FREE_FIELDS },
      }),
    })
  })
  return { bodies, release }
}

/** Opens the sheet with its own first check held, changes the choice to box 9, and goes to the second stage. */
async function changeChoiceWhileChecking(page: Page, checks: { bodies: SelectionBody[] }) {
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await expect.poll(() => checks.bodies.length, { message: 'the sheet checks the default choice by itself' }).toBe(1)
  await pickBox(page, 9)
  await toReading(page)
}

/** Lets a released reply land: the request ends (answered, or canceled by the screen), then two painted frames. */
async function land(page: Page, release: () => void) {
  const isCheck = (request: { url(): string }) => request.url().endsWith('/pipeline/preflight')
  const ended = Promise.race(
    (['requestfinished', 'requestfailed'] as const).map((event) =>
      page.waitForEvent(event as 'requestfinished', isCheck).catch(() => null),
    ),
  )
  release()
  await ended
  await afterPaint(page)
}

test('a changed choice can be checked at once, and the old check’s late answer changes nothing', async ({ page }) => {
  await open(page)
  const checks = await heldChecks(page, [1, 2])
  await changeChoiceWhileChecking(page, checks)

  const check = page.getByRole('button', { name: /^Check cost/ })
  await expect(check, 'the check for the new choice is not blocked by the old one').toBeEnabled()
  await check.click()
  await expect.poll(() => checks.bodies.length).toBe(2)
  expect(checks.bodies[1]?.box).toEqual([9])

  await land(page, checks.release[1]!)
  await expect(check, 'the old answer does not end the new check’s wait').toBeDisabled()
  await expect(page.locator('.runs-composer')).not.toContainText('check number 1')

  await land(page, checks.release[2]!)
  await expect(page.locator('.runs-quote-sentence')).toHaveText('check number 2')
})

test('an old check that answers after the choice changed, with no new check, is dropped', async ({ page }) => {
  await open(page)
  const checks = await heldChecks(page, [1])
  await changeChoiceWhileChecking(page, checks)

  /* NOTHING CHANGES ON A DROPPED ANSWER, so the case waits until the screen has read its body: a frame asked for after
     the read runs once the screen's own continuation has. */
  await page.evaluate(() => {
    const read = Response.prototype.text
    const seen = window as unknown as { answerRead: Promise<void> }
    seen.answerRead = new Promise((done) => {
      Response.prototype.text = function () {
        const body = read.call(this)
        if (this.url.endsWith('/pipeline/preflight')) void body.then(() => requestAnimationFrame(() => done()))
        return body
      }
    })
  })
  await land(page, checks.release[1]!)
  await page.evaluate(() => (window as unknown as { answerRead: Promise<void> }).answerRead)
  await afterPaint(page)
  /* ONE COUNT, NOT A RETRIED ONE: the toast expires by itself, so an assert that waits for none passes on the defect. */
  expect(await page.locator('.bn-toast', { hasText: 'Estimate retired' }).count(), 'no quote was shown, so none is retired').toBe(0)
  await expect(page.locator('.runs-quote-sentence')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Check cost/ })).toBeEnabled()
})

test('an old check that fails late puts no error over the new quote', async ({ page }) => {
  await open(page)
  const checks = await heldChecks(page, [1], [1])
  await changeChoiceWhileChecking(page, checks)

  const check = page.getByRole('button', { name: /^Check cost/ })
  await expect(check, 'the check for the new choice is not blocked by the old one').toBeEnabled()
  await check.click()
  await expect(page.locator('.runs-quote-sentence')).toHaveText('check number 2')

  await land(page, checks.release[1]!)
  await expect(page.locator('.runs-composer')).not.toContainText('Check number 1 broke')
  await expect(page.locator('.runs-quote-sentence')).toHaveText('check number 2')
})

test('one reading reaches the whole selection, and there is not one per drawer', async ({
  page,
}) => {
  const wire = await open(page)
  await openComposer(page)
  await pickBox(page, 9)
  await pickBox(page, 12)
  await toReading(page)

  /* THE CONTROL IS UNAMBIGUOUS NOW, WHICH IS THE ASSERTION. `Cheapest` appeared once per box
     under the cart and an unscoped locator was ambiguous — that ambiguity was the proof the
     control was per box. One match is the proof it is per press. */
  await expect(page.getByRole('button', { name: /^Cheapest/ })).toHaveCount(1)
  await page.getByRole('button', { name: /^Cheapest/ }).click()
  await checkCost(page)

  const asked = wire.filter((row) => row.path === '/pipeline/preflight').pop()
  const body = asked?.body as { box?: number[]; crop?: boolean; max_edge?: number }
  /* ONE PAIR ON THE PAYLOAD, BESIDE THE SELECTION RATHER THAN INSIDE A LEG OF IT. An operator
     who wants box 9 at 1200 and box 12 at 900 presses twice — two selections, two runs, two
     receipts — which is the trade this entry makes and no press on this store has needed. */
  expect(body.box).toEqual([9, 12])
  expect(body.crop).toBe(true)
  expect(body.max_edge).toBe(900)
})

test('adding a drawer voids the estimate, exactly as changing a reading does', async ({
  page,
}) => {
  const wire = await open(page)
  await atReading(page)
  await checkCost(page)
  const spend = page.locator('.run-button-money')
  await expect(spend).toHaveCount(1)
  const oldTotal = (await spend.innerText()).trim()

  /* THE MONEY GATE'S RULE, APPLIED TO THE SELECTION. "A confirm whose first step described a
     different set of cards is not a confirm at all" — and a second drawer is a different set of
     cards by the widest possible margin.

     THE SELECTION STAGE IS WALKED BACK TO, a second drawer is ticked, and the cost stage cannot
     be returned to: the operator has to buy a new estimate for the cards they have now got, and
     it is quoted for both drawers. */
  await page.locator('.runs-stages').getByRole('button', { name: 'Cards' }).click()
  await pickBox(page, 12)
  await expect(page.locator('.runs-stages').getByRole('button', { name: 'Cost' })).toHaveCount(0)

  await toReading(page)
  await checkCost(page)
  /* THE OLD TOTAL NEVER SHOWS ON THE COST STAGE: the button there is the new quote's, for two
     drawers. A count of 0 on the stage before the quote proves nothing, since the button cannot
     draw there at all. */
  await expect(spend).toHaveCount(1)
  expect((await spend.innerText()).trim()).not.toBe(oldTotal)
  await expect(page.getByText(oldTotal, { exact: true })).toHaveCount(0)
  const asked = wire.filter((row) => row.path === '/pipeline/preflight').pop()
  expect((asked?.body as { box?: number[] }).box).toEqual([9, 12])
})

test('a drawer is untickable, and the last one out leaves nothing to price', async ({ page }) => {
  await open(page)
  await openComposer(page)
  await pickBox(page, 9)
  await pickBox(page, 12)
  /* THE SELECTION LINE IS WHAT SAYS WHICH DRAWERS, where the cart had one `.run-leg` row per
     drawer on the reading stage. There is one reading now, so there are no rows to count and
     the footer's own sentence is the thing that has to stay true. */
  await expect(page.locator('.runs-composer-note')).toContainText('2 boxes')

  await pickBox(page, 12)
  await expect(page.locator('.runs-composer-note')).toContainText('Box 9')
  await expect(page.locator('.runs-composer-note')).not.toContainText('2 boxes')

  /* THE LAST DRAWER OUT LEAVES THE `Drawers` START ANSWERING NOTHING, and the way forward is
     disabled rather than absent — the one control here that gets to be disabled, because it is
     free, it is the next thing to press, and a control that vanishes until an unrelated press
     brings it back is a screen that looks broken. The COMMITTING control is the one that must
     be absent, and it is two stages away and asserted above.

     IT IS NOT THE DIALOG'S OPENING STATE ANY MORE, which is the one thing that changed here:
     the dialog opens on `Everything that needs it`, which IS answered. An empty `Drawers` is
     reached by unticking, and is the state this asserts. */
  /* Box 9 is still ticked at this point — the untick above took 12 out — so the way forward is
     enabled, and taking the LAST drawer out is what disables it. */
  await expect(page.getByRole('button', { name: /^Next: photos$/ })).toBeEnabled()
  await pickBox(page, 9)
  await expect(page.getByRole('button', { name: /^Next: photos$/ })).toBeDisabled()
})

test('a box the send could not start is named, not swallowed', async ({ page }) => {
  await open(page, {
    failed: [{ code: 'spawn_failed', message: 'Could not start `banchi identify`' }],
  })
  await openComposer(page)
  await pickBox(page, 9)
  await pickBox(page, 12)
  await toReading(page)
  await checkCost(page)
  await page.locator('.run-button-money').click()

  /* THE FAILURE THAT IS NOW UNREACHABLE, DRAWN ANYWAY. Under the cart `Popen` could fail on the
     fourth leg after three had started, so the route answered with both halves; one child
     cannot half-start, so `failed` is empty on every success and this shape arrives from a
     server only. It is asserted because the KEY is kept deliberately — the notice is one length
     check, and a response shape that changed under it would be a reader asking which one it
     got — and a notice nothing can reach is a notice nobody would notice rotting. */
  const note = page.locator('.runs-composer')
  await expect(note).toContainText('did not start')
  await expect(note).toContainText('spawn_failed')
})

// ------------------------------------------------------ a paid read that was cut off can be finished here

const CUT_OFF = { phase: 'identify', collected: false, batch_ids: ['msgbatch_x'], live: false, pid: null, usage: {} }

/* `press` is the line right after the Collect press, and `later` the one on a later visit. A collect that saved no
 * answer names none as saved or cached, and says what to press while a card still waits. */
for (const { saved, left, over, press, later, named = '' } of [
  {
    saved: 1,
    left: 1,
    over: {},
    press: 'The answers for 1 card are saved. Nothing new was sent. 1 card of this run was not read and went back to waiting.',
    later: '1 card of this run was not read and went back to waiting.',
  },
  {
    saved: 1,
    left: 3,
    over: {},
    press: 'The answers for 1 card are saved. Nothing new was sent. 3 cards of this run were not read and went back to waiting.',
    later: '3 cards of this run were not read and went back to waiting.',
  },
  /* `already_answered` beside a batch: the run was sent, so the money line cannot say every card was cached. */
  {
    saved: 0,
    left: 2,
    over: { usage: { cost_usd: 0 }, already_answered: 1 },
    press: 'No answer came back for these cards. Nothing new was sent. 2 cards of this run were not read and went back to waiting. Press Identify to read what still waits.',
    later: 'No answer came back for these cards. 2 cards of this run were not read and went back to waiting. Press Identify to read what still waits.',
  },
  {
    saved: 0,
    left: 1,
    over: { usage: { cost_usd: 0 }, batched: 1 },
    press: 'No answer came back for this card. Nothing new was sent. 1 card of this run was not read and went back to waiting. Press Identify to read what still waits.',
    later: 'No answer came back for this card. 1 card of this run was not read and went back to waiting. Press Identify to read what still waits.',
  },
  /* Output tokens show that an answer did come back, and none of it was saved. */
  {
    saved: 0,
    left: 1,
    named: ', the answer not usable',
    over: { usage: { cost_usd: 0.01, output_tokens: 40 }, batched: 1 },
    press: 'No usable answer came back for this card. Nothing new was sent. 1 card of this run was not read and went back to waiting. Press Identify to read what still waits.',
    later: 'No usable answer came back for this card. 1 card of this run was not read and went back to waiting. Press Identify to read what still waits.',
  },
  /* A later read took the run's cards, so no press is named. */
  {
    saved: 0,
    left: 2,
    named: ', none still waiting',
    over: { usage: { cost_usd: 0 }, to_identify: [] },
    press: 'No answer came back for these cards. Nothing new was sent. 2 cards of this run were not read and went back to waiting. None of this run’s cards waits for a read now.',
    later: 'No answer came back for these cards. 2 cards of this run were not read and went back to waiting. None of this run’s cards waits for a read now.',
  },
]) test(`a run sent and not collected offers Collect, which never presses a new read, ${left} left unread${saved === 0 ? ', none answered' : ''}${named}`, async ({ page }) => {
  const wire = await open(page, { runs: [runRow(CUT_OFF)], detail: CUT_OFF })
  const asked: string[] = []
  await page.route(/\/pipeline\/runs\/[^/]+\/collect$/, (route) => {
    asked.push(route.request().method())
    const run = runRow().run
    const child = { run, path: `/tmp/runs/${run}`, pid: 999, selection: {}, scope: null, cards: 2, argv: [] }
    return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ started: [child], failed: [] }) })
  })
  /* The collect saves `saved` answers and gives the other cards back with none. */
  await liveDetail(page, () =>
    asked.length === 0 ? CUT_OFF : { collected: true, phase: 'join', saved_answers: saved, left_waiting: left, ...over },
  )
  /* What a collect with no answer must not say, on either visit. */
  const claimsNothingSaved = async () => {
    await expect.soft(panel.getByText(/(is|are) saved/).filter({ visible: true })).toHaveCount(0)
    await expect.soft(panel.getByText('Answers saved', { exact: true }).filter({ visible: true })).toHaveCount(0)
    await expect.soft(panel.getByText(/already cached/).filter({ visible: true })).toHaveCount(0)
    if (((over as { usage?: { cost_usd: number } }).usage?.cost_usd ?? 0) === 0) {
      await expect.soft(panel.locator('.runs-kv-row').getByText('Nothing spent', { exact: true }).filter({ visible: true })).toHaveCount(1)
    }
  }
  await openRun(page)
  const panel = page.locator('.runs-detail-panel')
  const collect = panel.getByRole('button', { name: /^Collect/ })
  await expect(collect).toBeVisible()
  await collect.click()
  await expect.poll(() => asked, { message: 'Collect asks for this run to be collected' }).toEqual(['POST'])
  expect(wire.filter((row) => row.path === '/pipeline/identify' && row.method === 'POST')).toEqual([])
  await expect(panel.getByText(press, { exact: true }).filter({ visible: true })).toHaveCount(1)
  if (saved === 0) await claimsNothingSaved()
  await page.reload()
  await openRun(page)
  const step = await identifyStep(page)
  await expect(step.getByText(later, { exact: true }).filter({ visible: true })).toHaveCount(1)
  if (saved === 0) await claimsNothingSaved()
})

for (const [name, state] of [
  ['still running', { ...CUT_OFF, phase: 'identifying', live: true, pid: 999 }],
  ['already collected', { phase: 'join', collected: true }],
  ['never given a batch', { ...CUT_OFF, phase: 'ready', batch_ids: [] }],
] as const) {
  test(`a run ${name} offers no Collect`, async ({ page }) => {
    await open(page, { runs: [runRow(state)], detail: state })
    await openRun(page)
    await expect(page.locator('.runs-detail-panel')).toBeVisible()
    await expect(page.locator('.runs-detail-panel').getByRole('button', { name: /^Collect/ })).toHaveCount(0)
  })
}

for (const at of [
  { waiting: 'not known', to_identify: null },
  { waiting: 'two', to_identify: ['9/1', '9/2'] },
  { waiting: 'none', to_identify: [] },
]) {
  test(`a press that died before sending reads failed, never waiting, with cards waiting ${at.waiting}`, async ({ page }) => {
    const why = 'No key is set on this Mac.'
    const died = { phase: 'failed', failed_reason: why, collected: false, batch_ids: [], live: false, pid: null, usage: {}, to_identify: at.to_identify, nothing_sent: 2 }
    const wire = await open(page, { runs: [runRow(died)], detail: died })
    const row = page.locator('.run-row').first()
    await expect(row).toContainText(/failed/i)
    /* A press that sent nothing has no join and no `submitted`: its count is `nothing_sent`. */
    await expect.soft(row, 'the row does not count the cards of the press that sent nothing').toContainText('2 Cards')
    await expect(row).not.toContainText(/pending|unknown|matching/i)
    await openRun(page)
    const panel = page.locator('.runs-detail-panel')
    const again = panel.getByRole('button', { name: 'Identify Again' })
    if (at.to_identify === null) {
      await expect(panel).toContainText(why)
      await expect(again).toHaveCount(1)
    } else if (at.to_identify.length === 0) {
      await expect.soft(panel).toContainText('None of this run’s cards waits for a read now. There is nothing to identify again.')
      await expect(again).toHaveCount(0)
    } else {
      await again.click()
      await expect(page.locator('.runs-composer-note'), 'the composer opens on everything').toContainText('2 cards of this run in Box 9')
      await expect(page.locator('.run-quote')).toBeVisible()
      await page.locator('.run-button-money').click()
      await expect.poll(() => wire.some((call) => call.path === '/pipeline/identify')).toBe(true)
      expect((wire.find((call) => call.path === '/pipeline/identify')?.body as Record<string, unknown>).keys).toEqual(at.to_identify)
    }
  })
}

/* Every state a sent, unfinished run draws. `collect` is what its one button does there. */
const WAITING = { ...CUT_OFF, batched: 2, unsent: 0, answers_pending: true, collectable: true }
for (const state of [
  {
    name: 'held',
    over: { collectable: false, unconfirmed: 1, answers_pending: false },
    says: /was not confirmed\. Check the Anthropic console, then [Uu]nlock .* above and collect here to finish this run\. If the batch is there, do not identify this card again\./,
    collect: 'hidden',
  },
  {
    name: 'offer',
    over: { batched: 1, unsent: 1, billed_waiting: 1 },
    says: /1 card was sent, and their answers are not saved yet\. 1 more was never sent\. The send for 1 card got no reply and may be billed\. Collecting sends nothing new and costs nothing more\. After that, those 2 cards wait for a read\./,
    collect: 'ready',
  },
  {
    name: 'offer with cards never sent',
    over: { batched: 1, unsent: 2 },
    says: /2 more were never sent\. Collecting sends nothing new and costs nothing more\. After that, those 2 cards wait for a read\./,
    collect: 'ready',
  },
  { name: 'finish', over: { answers_pending: false }, says: /Collect Answers finishes this run/, collect: 'ready' },
  { name: 'stopped', over: { collect_stopped: true }, says: /Collecting stopped before the answers were saved/, collect: 'ready' },
  {
    name: 'long',
    over: { phase: 'identifying', live: true, pid: 999, collecting_since: '2000-01-01T00:00:00+00:00', billed_waiting: 1 },
    says: /Still waiting after .* you can close this tab\. The send for 1 card got no reply and may be billed\.$/,
    collect: 'busy',
  },
  {
    name: 'offer with a released unconfirmed card',
    over: { unconfirmed: 1, claim_held: false },
    says: /costs nothing more\. The send for 1 card was not confirmed\. It is waiting again\./,
    collect: 'ready',
  },
  {
    name: 'offer with an unconfirmed card still held',
    over: { unconfirmed: 3, claim_held: true },
    says: /costs nothing more\. The send for 3 cards was not confirmed\./,
    collect: 'ready',
  },
  {
    name: 'finish with three released cards',
    over: { answers_pending: false, unconfirmed: 3, claim_held: false },
    says: /Collect Answers finishes this run\. .*The send for 3 cards was not confirmed\. They are waiting again\./,
    collect: 'ready',
  },
  {
    name: 'stopped with a released card',
    over: { collect_stopped: true, unconfirmed: 1, claim_held: false },
    says: /Press Collect Answers again\. The send for 1 card was not confirmed\. It is waiting again\./,
    collect: 'ready',
  },
  {
    name: 'expired with cards held',
    over: { answers_expired: true, claim_held: true },
    says: /^These cards were sent more than 29 days ago, and the answers are no longer kept\. [Uu]nlock them above, then identify them again\.$/,
    collect: 'hidden',
    again: 'disabled',
  },
  {
    name: 'expired with nothing held',
    over: { answers_expired: true, claim_held: false },
    says: /^These cards were sent more than 29 days ago, and the answers are no longer kept\. Identify them again\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  {
    name: 'expired with one card held',
    over: { answers_expired: true, batched: 1, claim_held: true },
    says: /^This card was sent more than 29 days ago, and its answer is no longer kept\. [Uu]nlock it above, then identify it again\.$/,
    collect: 'hidden',
    again: 'disabled',
  },
  {
    name: 'expired with one card and nothing held',
    over: { answers_expired: true, batched: 1, claim_held: false },
    says: /^This card was sent more than 29 days ago, and its answer is no longer kept\. Identify it again\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  {
    name: 'no card list with cards held',
    over: { no_card_list: true, claim_held: true, collectable: false },
    says: /^This run did not record which cards it sent, so its answers cannot be collected here\. [Uu]nlock them above, then identify them again\.$/,
    collect: 'hidden',
    again: 'disabled',
  },
  {
    name: 'no card list with nothing held',
    over: { no_card_list: true, claim_held: false, collectable: false },
    says: /^This run did not record which cards it sent, so its answers cannot be collected here\. Identify them again\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  /* An answer already saved stays saved in what an ended run says, and only the cards with none are named. */
  {
    name: 'expired with saved answers and an unconfirmed send held',
    over: { answers_expired: true, answers_pending: false, saved_answers: 5, unconfirmed: 3, claim_held: true, collectable: false },
    says: /^The answers for 5 cards are saved\. The send for 3 cards was not confirmed\. Answers are kept for 29 days, so none can be collected for them now\. [Uu]nlock them above, then identify those 3 again\.$/,
    collect: 'hidden',
    again: 'disabled',
  },
  {
    name: 'expired with saved answers and an unconfirmed send released',
    over: { answers_expired: true, answers_pending: false, saved_answers: 5, unconfirmed: 3, claim_held: false, collectable: false },
    says: /^The answers for 5 cards are saved\. The send for 3 cards was not confirmed\. Answers are kept for 29 days, so none can be collected for them now\. Identify those 3 again\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  {
    name: 'expired with one batch saved and another never collected',
    over: { answers_expired: true, answers_pending: true, saved_answers: 5, counts: { cards_read: 5, cards_out: 3 }, claim_held: false, collectable: false },
    says: /^The answers for 5 cards are saved\. 3 cards were sent more than 29 days ago, and their answers are no longer kept\. Identify those 3 again\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  {
    name: 'no card list with one answer saved and one out',
    over: { no_card_list: true, answers_pending: true, saved_answers: 1, counts: { cards_read: 1, cards_out: 1 }, claim_held: true, collectable: false },
    says: /^The answer for 1 card is saved\. 1 card was sent, and its answer cannot be collected here\. [Uu]nlock it above, then identify that card again\.$/,
    collect: 'hidden',
    again: 'disabled',
  },
  {
    name: 'expired with saved answers and a card never sent',
    over: { answers_expired: true, answers_pending: false, saved_answers: 5, unsent: 1, claim_held: false, collectable: false },
    says: /^The answers for 5 cards are saved\. 1 card was never sent\. Identify that card\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  {
    name: 'expired with every answer saved',
    over: { answers_expired: true, answers_pending: false, saved_answers: 5, claim_held: false, collectable: false },
    says: /^The answers for 5 cards are saved\.$/,
    collect: 'hidden',
    again: 'none',
  },
  /* Past the keeping time with answers saved, the server offers a finish, which fetches nothing. */
  {
    name: 'expired with saved answers that can be finished',
    over: { answers_expired: true, answers_pending: true, saved_answers: 5, counts: { cards_read: 5, cards_out: 3 }, claim_held: false, collectable: true },
    says: /^The answers for 5 cards are saved\. 3 cards were sent more than 29 days ago, and their answers are no longer kept\. Finish This Run keeps the saved answers\. It sends nothing new and costs nothing\. After that, the other 3 cards wait for a read\.$/,
    collect: 'hidden',
    again: 'none',
    finish: true,
  },
  /* A later read took every card of the run, so nothing asks to identify them again. */
  {
    name: 'expired with every card read since',
    over: { answers_expired: true, claim_held: false, to_identify: [] },
    says: /^These cards were sent more than 29 days ago, and the answers are no longer kept\. None of this run’s cards waits for a read now\.$/,
    collect: 'hidden',
    again: 'none',
  },
  {
    name: 'expired with saved answers and the other cards read since',
    over: { answers_expired: true, answers_pending: false, saved_answers: 5, unsent: 1, claim_held: false, collectable: false, to_identify: [] },
    says: /^The answers for 5 cards are saved\. 1 card was never sent\. None of this run’s cards waits for a read now\.$/,
    collect: 'hidden',
    again: 'none',
  },
  { name: 'elsewhere', over: { collectable: false, read_elsewhere: true }, says: /A read started on the Mac itself is still going/, collect: 'hidden' },
  /* With no answer saved, none of these states claims one. */
  {
    name: 'held with no answer back',
    over: { saved_answers: 0, unconfirmed: 3, claim_held: true, collectable: false },
    says: /^No answer came back for these cards\. The send for 3 cards was not confirmed\. Check the Anthropic console, then unlock these cards above and collect here to finish this run\. If the batch is there, do not identify these cards again\.$/,
    collect: 'hidden',
  },
  {
    name: 'ready to finish with no answer back',
    over: { saved_answers: 0, answers_pending: false },
    says: /^No answer came back for these cards\. Collect Answers finishes this run\. It sends nothing new and costs nothing more\.$/,
    collect: 'ready',
  },
  {
    name: 'expired with no answer back and a card never sent',
    over: { answers_expired: true, answers_pending: false, saved_answers: 0, unsent: 1, claim_held: false, collectable: false },
    says: /^No answer came back for these cards\. 1 card was never sent\. Identify that card\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  /* A run that counted no batch does not know which of its cards were sent. */
  {
    name: 'offer with no batched count',
    over: { batched: null, unsent: null, photographed: 3 },
    says: /Collecting sends nothing new and costs nothing more/,
    never: /3 cards were sent/,
    collect: 'ready',
  },
  {
    name: 'expired with no answer saved and most cards never sent',
    over: { answers_expired: true, batched: 2, unsent: 6, photographed: 8, claim_held: false, collectable: false },
    says: /\b6 cards were never sent\. Identify these cards\.$/,
    never: /These cards were sent more than 29 days ago/,
    collect: 'hidden',
  },
  /* A later press may have read some of the run's cards, so the Identify sentence counts those that wait. */
  {
    name: 'expired with no answer saved and one card left to identify',
    over: { answers_expired: true, unsent: 1, claim_held: false, collectable: false, to_identify: ['9/3'] },
    says: /^2 cards were sent more than 29 days ago, and their answers are no longer kept\. 1 card was never sent\. 2 of them no longer wait for a read\. Identify that card\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  {
    name: 'expired with no answer saved and one card left to identify, held',
    over: { answers_expired: true, unsent: 1, claim_held: true, collectable: false, to_identify: ['9/3'] },
    says: /1 card was never sent\. 2 of them no longer wait for a read\. Unlock it above, then identify that card\.$/,
    collect: 'hidden',
    again: 'disabled',
  },
  {
    name: 'expired with no answer saved and some cards left to identify',
    over: { answers_expired: true, unsent: 6, photographed: 8, claim_held: false, collectable: false, to_identify: ['9/3', '9/4', '9/5'] },
    says: /6 cards were never sent\. 5 of them no longer wait for a read\. Identify those 3\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  {
    name: 'expired with no answer saved, every card sent and one left to identify',
    over: { answers_expired: true, batched: 3, claim_held: false, collectable: false, to_identify: ['9/3'] },
    says: /^These cards were sent more than 29 days ago, and the answers are no longer kept\. 2 of them no longer wait for a read\. Identify that card again\.$/,
    collect: 'hidden',
    again: 'enabled',
  },
  /* One of the cards waits already, after an unlock. The sentence says how the cards stand after the press. */
  {
    name: 'expired that can be finished, with an unlocked card that got no reply',
    over: { answers_expired: true, answers_pending: true, saved_answers: 5, counts: { cards_read: 5, cards_out: 2 }, billed_waiting: 1, claim_held: false, collectable: true },
    says: /It sends nothing new and costs nothing\. After that, the other 3 cards wait for a read\.$/,
    collect: 'hidden',
    again: 'none',
    finish: true,
  },
  {
    name: 'offer with saved answers and one batch of several not in',
    over: { batched: 8, saved_answers: 5, counts: { cards_out: 3 } },
    says: /Collecting sends nothing new and costs nothing more/,
    never: /their answers are not saved/,
    collect: 'ready',
  },
  {
    name: 'expired that can be finished, with the other cards read since',
    over: { answers_expired: true, answers_pending: true, saved_answers: 5, counts: { cards_read: 5, cards_out: 3 }, claim_held: false, collectable: true, to_identify: [] },
    says: /Finish This Run keeps the saved answers/,
    never: /After that|go(es)? back to waiting/,
    collect: 'hidden',
    again: 'none',
    finish: true,
  },
] as const) {
  test(`a sent run in the ${state.name} state says what became of it`, async ({ page }) => {
    const fields = { ...WAITING, ...state.over }
    await open(page, { runs: [runRow(fields)], detail: fields })
    await openRun(page)
    const panel = page.locator('.runs-detail-panel')
    await expect(panel.getByText(state.says).filter({ visible: true })).toHaveCount(1)
    if ('never' in state && state.never) await expect(panel.getByText(state.never).filter({ visible: true }), 'the run says what is not so').toHaveCount(0)
    /* A send with no reply and no billed card: at 820, where the head's pill is hidden, the sentence says that it was
       not confirmed, and no grey line says May be billed beside it. */
    if ('unconfirmed' in state.over) {
      const wide = page.viewportSize()!
      await setViewport(page, { width: 820, height: 1180 })
      const step = await identifyStep(page)
      await expect(step).toContainText('was not confirmed', { useInnerText: true })
      await expect.soft(step.getByText('May be billed', { exact: true }).filter({ visible: true }), 'a lone money line stands beside the sentence').toHaveCount(0)
      await setViewport(page, wide)
    }
    await expect(
      panel.locator('.runs-became').getByText(/releas|\bheld\b|the claim/i).filter({ visible: true }),
      'the run uses a retired word for a lock',
    ).toHaveCount(0)
    const collect = panel.getByRole('button', { name: /^Collect/ })
    if (state.collect === 'hidden') await expect(collect).toHaveCount(0)
    else if (state.collect === 'busy') await expect(collect).toBeDisabled()
    else await expect(collect).toBeEnabled()
    if ('finish' in state) {
      await page.route(/\/pipeline\/runs\/[^/]+\/collect$/, (route) =>
        route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify(runRow(fields)) }),
      )
      const asked = page.waitForRequest(/\/collect$/)
      await panel.getByRole('button', { name: 'Finish This Run' }).click()
      expect((await asked).postDataJSON()).toEqual({ confirm: true })
    }
    if (!('again' in state)) return
    const again = panel.getByRole('button', { name: 'Identify Again' })
    if (state.again === 'none') {
      await expect(again).toHaveCount(0)
    } else if (state.again === 'disabled') {
      await expect(again).toBeDisabled()
    } else {
      await expect(panel.getByText(/[Uu]nlock (it|them) above/).filter({ visible: true })).toHaveCount(0)
      await again.click()
      await expect(page.locator('.runs-composer')).toBeVisible()
    }
  })
}

/** Answers the open run's read with whatever `fields` returns at that moment. */
async function liveDetail(page: Page, fields: () => Record<string, unknown> | Promise<Record<string, unknown>>) {
  await page.route(/\/pipeline\/runs\/[^/]+$/, async (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...runRow(), console: '', files: [], manifest: {}, ...(await fields()) }),
    }),
  )
}

test('a read started on the Mac is watched until it ends, with no press', async ({ page }) => {
  const busy = { ...WAITING, collectable: false, read_elsewhere: true }
  await open(page, { runs: [runRow(busy)], detail: busy })
  let reads = 0
  await liveDetail(page, () => (++reads > 1 ? WAITING : busy))
  await openRun(page)
  await expect(page.locator('.runs-detail-panel').getByRole('button', { name: /^Collect/ })).toBeVisible({ timeout: 15_000 })
})

test('releasing a held claim brings up Collect Answers with no reload', async ({ page }) => {
  const held = { ...WAITING, collectable: false, unconfirmed: 1, answers_pending: false }
  await open(page, { runs: [runRow(held)], claims: [claimRow({ run: runRow().run, cards: 1, holder_alive: false })] })
  let released = false
  await liveDetail(page, () => (released ? { ...held, collectable: true } : held))
  await page.route(/\/pipeline\/submissions\/[^/]+\/release$/, (route) => {
    released = true
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ receipt: 'sub-one', run: runRow().run, released: true, cards: 1, claims: [] }),
    })
  })
  await openRun(page)
  const collect = page.locator('.runs-detail-panel').getByRole('button', { name: /^Collect/ })
  await expect(page.locator('.runs-detail-panel').getByText(/then [Uu]nlock .* above/).filter({ visible: true })).toHaveCount(1)
  await expect(collect).toHaveCount(0)
  await page.locator('.claims').getByRole('button', { name: /^Unlock 1 card/i }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: /^Unlock/ }).click()
  await expect(collect).toBeVisible()
})

const UNSURE = 'The send was not confirmed. Check the Anthropic console for the batch. If it is not there, '

for (const at of [
  {
    name: 'while a claim holds the cards',
    held: true,
    cards: 2,
    says: `${UNSURE}unlock these cards above, then press Identify Again. If it is there, do not identify these cards again.`,
  },
  {
    name: 'while a claim holds one card',
    held: true,
    cards: 1,
    says: `${UNSURE}unlock this card above, then press Identify Again. If it is there, do not identify this card again.`,
  },
  {
    name: 'once no claim holds one card',
    held: false,
    cards: 1,
    says: `${UNSURE}press Identify Again. If it is there, do not identify this card again.`,
  },
  {
    name: 'once a later read took the card',
    held: false,
    cards: 1,
    to_identify: [] as string[],
    says: 'The send was not confirmed. None of this run’s cards waits for a read now. The Anthropic console shows whether that send was billed.',
  },
]) {
  test(`an unconfirmed send draws the Identify Again button that its sentence names, ${at.name}`, async ({ page }) => {
    const unsure = { collected: false, batch_ids: [], phase: 'ready', unconfirmed: at.cards, claim_held: at.held, usage: {}, to_identify: at.to_identify }
    await open(page, { runs: [runRow(unsure)], detail: unsure })
    await openRun(page)
    const panel = page.locator('.runs-detail-panel')
    await expect(panel.getByText(at.says, { exact: true }).filter({ visible: true })).toHaveCount(1)
    const again = panel.getByRole('button', { name: 'Identify Again' })
    if ('to_identify' in at) {
      await expect(again).toHaveCount(0)
    } else if (at.held) {
      await expect(again).toBeDisabled()
    } else {
      await again.click()
      await expect(page.locator('.runs-composer')).toBeVisible()
    }
  })
}

test('a send still going on the Mac is not called unconfirmed, and Identify Again waits', async ({ page }) => {
  const busy = { collected: false, batch_ids: [], phase: 'ready', unconfirmed: 2, claim_held: true, read_elsewhere: true, usage: {} }
  await open(page, { runs: [runRow(busy)], detail: busy })
  await openRun(page)
  const panel = page.locator('.runs-detail-panel')
  const step = await identifyStep(page)
  await expect.soft(step.locator('.runs-step-summary')).toHaveText('Being read on the Mac')
  await expect.soft(panel.getByText(/A read started on the Mac itself is still going/).filter({ visible: true })).toHaveCount(1)
  await expect.soft(panel.getByText(/The send was not confirmed/).filter({ visible: true })).toHaveCount(0)
  await expect.soft(panel.getByRole('button', { name: 'Identify Again' })).toBeDisabled()
})

/* A Collect starts its child before that child takes the claim over, so the claim still names the first holder. */
test('a send being collected under a holder that is gone offers no unlock', async ({ page }) => {
  await open(page, { claims: [claimRow({ run: runRow().run, cards: 8, holder_alive: false, nothing_bought: false, collecting: true })] })
  const panel = page.locator('.claims')
  await expect(panel.locator('.claims-row')).toContainText('8 cards')
  await expect.soft(panel.getByRole('button', { name: /Unlock/ }), 'an unlock is offered for the run being collected').toHaveCount(0)
  await expect.soft(panel.getByText('Holder gone')).toHaveCount(0)
  await expect.soft(panel.locator('.bn-notice')).toContainText('This send is being collected.')
  await expect.soft(panel, 'the panel says the send has ended').not.toContainText(/no longer running|unlock/i)
})

for (const at of [
  { cards: 1, saved: 1, row: '1 card', during: 'Its card stays', after: 'this card is' },
  { cards: 3, saved: 2, row: '3 cards', during: 'Its cards stay', after: 'these cards are' },
]) test(`the Collected row counts the answers saved, not the cards claimed, ${at.row} claimed`, async ({ page }) => {
  const claim = { ...claimRow({ run: runRow().run, cards: at.cards, holder_alive: true }), collecting: true }
  /* The run's name states the run's own count, here 40. The line under it states what was claimed, then what was saved. */
  await open(page, { claims: [claim], runs: [runRow({ scope: { box: 9, whole_box: true, cards: 40 } })] })
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await liveDetail(page, async () => {
    await held
    return { collected: true, phase: 'join', saved_answers: at.saved }
  })
  const row = page.locator('.claims-row')
  const meta = row.locator('.claims-meta')
  const notice = page.locator('.claims .bn-notice')
  await expect(meta).toContainText(at.row)
  await expect.soft(notice).toContainText(`This send is being collected. ${at.during} locked until collecting is done.`)
  const places = /3\/[123]\b/
  await expect(row, 'a send that is still held lists its places').toContainText(places)
  await page.route(/\/pipeline\/submissions$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ claims: [], counts: { claims: 0, keys: 0, stale: 0 } }),
    }),
  )
  /* The claims poll is eight seconds apart. */
  await expect(row).toContainText('Collected', { timeout: 20_000 })
  await expect.soft(notice).toContainText(`Collecting is done, so ${at.after} no longer locked.`)
  await expect.soft(page.locator('#claims-heading'), 'headed locked after every send was collected').toHaveText('Cards unlocked')
  await expect.soft(page.locator('.claims-head .bn-pill'), 'the pill counts locks after every send was collected').toHaveText('Cards unlocked')
  await expect
    .poll(async () => (await row.textContent())?.match(/\d+\s+cards?\b/gi), {
      message: 'before the saved count is read, the row states a count besides the one in the run’s name',
    })
    .toEqual(['40 Cards'])
  /* A claim can hold places that got no answer, so a collected row names none. */
  await expect(row).not.toContainText(places)
  answer()
  await expect(meta).toContainText(`${at.saved} card`)
  await expect(row).not.toContainText(places)
})

// ------------------------------------------------------ no spend notice, no threshold setting

const SPEND_KEY = 'banchi.runs.spend-notice'

/** Records every localStorage key read or written, so "never touched" is asserted, not inferred. */
async function watchStorage(page: Page, seed?: Record<string, string>) {
  await page.addInitScript((seeded) => {
    const touched: string[] = []
    ;(window as unknown as { __touched: string[] }).__touched = touched
    const get = Storage.prototype.getItem
    const set = Storage.prototype.setItem
    Storage.prototype.getItem = function (k: string) {
      touched.push(`get:${k}`)
      return get.call(this, k)
    }
    Storage.prototype.setItem = function (k: string, v: string) {
      touched.push(`set:${k}`)
      return set.call(this, k, v)
    }
    // eslint-disable-next-line no-restricted-syntax -- seeds a retired device key to prove nothing reads it
    for (const [k, v] of Object.entries(seeded ?? {})) set.call(window.localStorage, k, v)
  }, seed)
}

test('a large paid quote draws no spend notice, no raise button and no threshold field', async ({ page }) => {
  // The old stored figure is seeded low on purpose: a build that still read it would warn on $0.42.
  await watchStorage(page, { [SPEND_KEY]: '0.01' })
  await open(page, { toSend: 5000, estimate: 250 })
  await atReading(page)
  await checkCost(page)

  await expect(page.locator('.run-button-money')).toBeVisible()
  await expect(page.locator('.runs-composer')).not.toContainText('this device asks about')
  await expect(page.locator('.runs-composer')).not.toContainText('Stop asking')
  await expect(page.locator('.runs-composer')).not.toContainText('Ask me above')
  await expect(page.locator('.runs-spend-set, .runs-spend-row, .runs-spend-input')).toHaveCount(0)
})

test('the spend-notice device key is neither read nor written, before or after a paid confirm', async ({ page }) => {
  await watchStorage(page, { [SPEND_KEY]: '0.01' })
  await open(page, { toSend: 5000, estimate: 250 })
  await atReading(page)
  await checkCost(page)
  await page.locator('.run-button-money').click()
  await expect(page.locator('.runs-composer')).not.toContainText('Ask me above')

  const touched = await page.evaluate(() => (window as unknown as { __touched: string[] }).__touched)
  expect(touched.filter((t) => t.endsWith(SPEND_KEY))).toEqual([])
  // The key was only seeded; a build that still owned it would have rewritten or kept using it.
  // A fresh store (no seed) must also end with no such key after a paid confirm.
})

test('a paid confirm on a fresh device leaves no spend-notice key behind', async ({ page }) => {
  await open(page, { toSend: 5000, estimate: 250 })
  await atReading(page)
  await checkCost(page)
  await page.locator('.run-button-money').click()
  await expect(page.locator('.runs-composer')).not.toContainText('Ask me above')
  // eslint-disable-next-line no-restricted-syntax -- proves the retired device key is absent
  expect(await page.evaluate((k) => window.localStorage.getItem(k), SPEND_KEY)).toBeNull()
})

// ------------------------------------------------------ the state the old address never had

test('no DRAWER is picked for the operator, and the default start is a state rather than a shelf', async ({
  page,
}) => {
  await open(page)

  /* "NOTHING IS SCOPED ON ARRIVAL" IS RETIRED, AND THIS IS WHAT REPLACED IT. That rule was
     right about the thing it was protecting and wrong about the shape: a BOX chosen for the
     operator is a box they did not read, and the next press after it spends money. So the
     dialog opened with nothing picked and refused to go forward until a shelf was.

     WHAT CHANGED IS THAT A SELECTION NO LONGER HAS TO BE A SHELF. The default start is
     `Everything that needs it` — a STATE, which is the same thing `#/`'s standing line already
     put in front of the operator — and it is answered on arrival because it names every card
     waiting to be identified rather than a drawer somebody guessed at. The protection is
     unchanged and is asserted below: no drawer is ticked, and choosing `Drawers` without
     ticking one cannot go forward.

     THE MONEY GATE IS UNTOUCHED EITHER WAY. Going forward here is the FREE preflight; the
     control that spends still does not exist until that has answered, which is asserted in its
     own case above. */
  await openComposer(page)
  await expect(page.locator('.runs-composer-note')).toContainText('Everything that still needs reading')
  const next = page.getByRole('button', { name: /^Next: photos$/ })
  await expect(next).toBeEnabled()

  /* AND NO DRAWER IS TICKED — the half of the old rule that still binds. Choosing `Drawers`
     shows a grid with nothing picked, and the way forward is disabled rather than absent: it
     is free, it is the next thing to press, and a control that vanishes until an unrelated
     press brings it back is a screen that looks broken. */
  await page.locator('.runs-starts').getByRole('button', { name: 'Boxes' }).click()
  await expect(page.locator('.runs-boxes button[aria-pressed="true"]')).toHaveCount(0)
  await expect(next).toBeDisabled()
  await expect(page.locator('.runs-scope')).toHaveCount(0)

  // And it is one press away, with the selection said out loud before anything can be spent.
  await pickBox(page)
  await expect(page.locator('.runs-composer-note')).toContainText('Box 9')
  await expect(page.locator('.runs-scope')).toContainText('Box 9')
  await expect(next).toBeEnabled()
})

/* ----------------------------------------- the handoff from `#/inventory`, and the bookmark
 * from `#/` (D180's screen; `standing.ts` is where the link lives)
 *
 * `CarriedScope` MOVED FROM `{box, indices}` TO A FLAT LIST OF `box/index` KEYS
 * (`runHandoff.ts`), which is what lets a tick list from `#/inventory`'s mass-select span
 * drawers — the receiving end here had never been asserted before this pair of cases.
 *
 * THE SECOND HALF IS `standing.ts`'s OWN LINK: `#/runs?state=captured` now opens the composer
 * on arrival, on its default scope, rather than leaving the operator to press the header
 * button themselves. It is read once, the way `?run=` already opens a run's own detail —
 * there is no write-back of a narrowing into the address.
 */

/** Seeds the handoff the way `#/inventory` writes it. Before `open`, because `addInitScript`
 *  applies to the navigation `open` performs. */
async function carry(page: Page, keys: string[]) {
  await page.addInitScript(
    (payload) => window.sessionStorage.setItem('banchi.run-scope', payload),
    JSON.stringify({ keys }),
  )
}

test('a ticked handoff opens the dialog on exactly those cards, and sends keys rather than a box', async ({
  page,
}) => {
  await carry(page, ['9/2', '9/1'])
  const wire = await open(page)

  /* The handoff opens the dialog by itself, on the ticked start, with nothing further to
     press — unchanged from the box-and-indices shape this replaced. */
  await expect(page.locator('.runs-composer')).toBeVisible()
  await expect(page.locator('.runs-composer-note')).toContainText('2 ticked cards in Box 9')

  /* OPEN, THEN SPEND (Q5): the free check ran by itself over the handed-over cards. */
  await expect(page.locator('.run-quote')).toBeVisible()
  await page.locator('.run-button-money').click()

  const spend = wire.find((row) => row.path === '/pipeline/identify')
  const body = spend?.body as Record<string, unknown>
  /* SORTED BY POSITION, AND NEVER `box`/`indices`/`scopes` — the last two are refused BY NAME
     server-side (`pipeline/selection.py:parse`), so a screen that still sent either would earn
     a 400 in front of the operator at the one moment that costs money. */
  expect(body.keys).toEqual(['9/1', '9/2'])
  expect(body.box).toBeUndefined()
  expect(body.indices).toBeUndefined()
  expect(body.scopes).toBeUndefined()
})

test('a handoff spans drawers, and every key it carries goes on one flat list', async ({ page }) => {
  /* THE CASE `{box, indices}` COULD NOT HOLD: `#/inventory`'s mass-select walks whatever the
     search narrowed it to, which is not a drawer, and the RECEIVING end was what made it one —
     so a cross-drawer tick had nowhere to go and was never offered. */
  await carry(page, ['9/2', '9/3', '12/1'])
  const wire = await open(page)

  await expect(page.locator('.runs-composer')).toBeVisible()
  /* box 12 is named `codes` in this fixture and box 9 is not (D56) — `boxesLabel` drops both
     names once there is more than one drawer, because `·` is the name separator and would
     read as a second list separator. */
  await expect(page.locator('.runs-composer-note')).toContainText(
    '3 ticked cards in 2 drawers · boxes 9 and 12',
  )

  await expect(page.locator('.run-quote')).toBeVisible()
  await page.locator('.run-button-money').click()

  const spend = wire.find((row) => row.path === '/pipeline/identify')
  const body = spend?.body as Record<string, unknown>
  expect(body.keys).toEqual(['9/2', '9/3', '12/1'])
  expect(body.box).toBeUndefined()
})

test('a handoff loses only the keys whose drawer is gone, not the whole list', async ({ page }) => {
  /* PER KEY RATHER THAN WHOLE. A carried box the registry no longer holds used to drop the
     handoff entirely, which was right while a handoff WAS one box; dropping two cards in box 9
     because box 4 was deleted underneath them is a narrowing in the one direction that costs
     the operator work. Box 4 does not exist in this fixture's `/boxes` payload. */
  await carry(page, ['9/2', '9/3', '4/1'])
  await open(page)

  await expect(page.locator('.runs-composer')).toBeVisible()
  await expect(page.locator('.runs-composer-note')).toContainText('2 ticked cards in Box 9')
})

test('#/runs?state=captured opens the composer on its default scope, the way standing.ts links to it', async ({
  page,
}) => {
  const wire = await open(page, { at: '/#/runs?state=captured' })

  /* THE DIALOG IS ALREADY OPEN, on the default `needed` start — every card waiting to be
     identified — with nothing pressed. This is a READ and not a bookmark of a narrowing: there
     is no `&box=` term and no write-back of a chip press into the address. */
  await expect(page.locator('.runs-composer')).toBeVisible()
  /* OPEN, THEN SPEND (Q5): the free check ran by itself, once, and the figure is on screen
     with no press. The spend is the second press. */
  await expect(page.locator('.run-quote')).toBeVisible()
  expect(wire.filter((row) => row.path === '/pipeline/preflight')).toHaveLength(1)
  expect(wire.filter((row) => row.path === '/pipeline/identify')).toHaveLength(0)
  await page.locator('.run-button-money').click()

  const spend = wire.find((row) => row.path === '/pipeline/identify')
  const body = spend?.body as Record<string, unknown>
  /* The quote was over the state `captured`; the Start names the cards it quoted, never the state. */
  expect(body.keys).toEqual(['9/1', '9/3'])
  expect(body.state).toBeUndefined()
  expect(body.box).toBeUndefined()
})

// ----------------------------------------- the export, fetched rather than downloaded (D65)

/** The control that fetches. A helper because several cases press it. */
function fetchButton(page: Page) {
  return page.getByRole('button', { name: 'Fetch from TCGplayer' })
}

/** A receipt in the shape `POST /pipeline/runs/<name>/export` answers with. */
function fetchedBody(over: Record<string, unknown> = {}) {
  return {
    ok: true,
    run: '2026-08-24-box9-01',
    file: 'export-tcgplayer-20260830-121500-a1b2c3d4.csv',
    bytes: 26192,
    rows: 153,
    skus: 153,
    games: ['riftbound'],
    sets: ['Origins', 'Unleashed'],
    conditions: ['Near Mint', 'Near Mint Foil'],
    product_lines: ['Riftbound League of Legends Trading Card Game'],
    previous: {
      riftbound: { file: 'export-tcgplayer-20260829-100000-9f9f9f9f.csv', rows: 2008, skus: 1900 },
    },
    source: 'https://store.tcgplayer.com/admin/pricing/downloadexportcsv',
    asked: {
      game: 'riftbound',
      category_id: 89,
      hints: ['UNL'],
      set_ids: [24560],
      unresolved_hints: [],
      sets: ['Unleashed'],
      widened: false,
      scope: 'sets',
      policy: 'sets',
      chosen_by: 'cards',
      reason: null,
      cards: 40,
      hinted: 40,
      unhinted: 0,
    },
    ...over,
  }
}

/** Register the fetch route for one case. Not in `open()`: every case here wants a different
 *  answer from it, and registering per case avoids depending on Playwright's precedence
 *  between two patterns that could both match. Pushes into `wire` so an assertion can read
 *  what the screen SENT, which is what the join-by-name case reads. */
async function routeFetch(
  page: Page,
  wire: { method: string; path: string; body: unknown }[],
  answer: { status: number; body: unknown },
) {
  await page.route(/\/pipeline\/runs\/[^/]+\/export$/, async (route) => {
    wire.push({
      method: 'POST',
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    })
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body),
    })
  })
}

test('the export is fetched, and the join is handed the file rather than the bytes', async ({
  page,
}) => {
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  await fetchButton(page).click()

  /* The receipt names the file, because that name is what the join is then handed and what
     `GET .../file` will serve if the operator wants to read the bytes themselves. */
  await expect(page.locator('.run-receipt')).toContainText(
    'export-tcgplayer-20260830-121500-a1b2c3d4.csv',
  )
  await expect(page.locator('.run-receipt')).toContainText('153')

  /* ONE PRESS IS TWO CALLS, and the join must take the file BY NAME. Sending `exports` here
     would mean the browser had read a megabyte back off the server and posted it again to
     arrive at bytes the server already had. */
  const join = wire.filter((row) => row.path.endsWith('/join')).pop()
  expect(join?.body).toMatchObject({
    fetched: ['export-tcgplayer-20260830-121500-a1b2c3d4.csv'],
  })
  expect((join?.body as { exports?: unknown }).exports).toBeUndefined()
})

/* BOTH "Fetch anyway" CASES ARE GONE WITH THE BUTTON. The export delta guard is retired on
   this branch — `RunPanel.tsx` says so by name — so a fetch no longer asks a question the
   operator has to press past; it answers both acknowledgements up front and draws a receipt.
   The case that asserted the control's absence before a refusal is deleted rather than kept:
   an absence that can no longer be earned is an assertion that cannot fail. What the
   acknowledgement now does instead is asserted on the wire, in the fetch case above, and the
   refusal cases below keep every half of themselves that is still about behaviour. */

test('a refusal says why, in the server\'s own words, and never joins', async ({ page }) => {
  const wire = await open(page)
  await routeFetch(page, wire, {
    status: 409,
    body: {
      error: {
        code: 'export_unverified',
        message:
          'This run has never been joined against a riftbound export, so there is nothing '
          + 'to check this one against.',
      },
    },
  })
  await openRun(page)
  await fetchButton(page).click()

  /* The server's sentence verbatim, which is `docs/DESIGN.md`'s copy rule for owner screens,
     with the machine string beneath it so what was seen can be grepped. */
  await expect(page.locator('.run-result-refused')).toContainText('nothing to check this one')
  await expect(page.locator('.run-result-refused')).toContainText('export_unverified')

  /* A REFUSED FETCH MUST NOT JOIN. It wrote nothing, so joining after one would silently
     re-use the previous export and look exactly like the fetch had worked. */
  expect(wire.filter((row) => row.path.endsWith('/join'))).toHaveLength(0)

  /* AND NO RECEIPT FOR A FETCH THAT DID NOT HAPPEN, which is the other half of the same
     property: the receipt is the evidence the join is about to read. */
  await expect(page.locator('.run-receipt')).toHaveCount(0)
})

test('a refusal an operator cannot answer draws a sentence and nothing to press', async ({
  page,
}) => {
  const wire = await open(page)
  await routeFetch(page, wire, {
    status: 502,
    body: {
      error: {
        code: 'tcg_session_expired',
        message:
          'TCGplayer redirected the download to its login page, which means the session in '
          + 'TCGPLAYER_STORE_COOKIE has expired.',
      },
    },
  })
  await openRun(page)
  await fetchButton(page).click()

  await expect(page.locator('.run-result-refused')).toContainText('has expired')
  await expect(page.locator('.run-result-refused')).toContainText('tcg_session_expired')

  /* An expired session, a WAF block and an export for the wrong product line are all fixed
     somewhere other than this screen, so there is nothing here to press past it — and, as
     above, no receipt for an export that never arrived. */
  expect(wire.filter((row) => row.path.endsWith('/join'))).toHaveLength(0)
  await expect(page.locator('.run-receipt')).toHaveCount(0)
})


/* PORTED FROM MAIN, AGAINST THIS BRANCH'S RECEIPT. D65's delta guard is retired on both
   branches — a fetch no longer asks a question the operator has to press past — and what the
   guard used to compare is drawn as a receipt instead. Main asserted it against `.run-fetched`
   and raw digits; this branch draws it in `.run-receipt-was` and formats row counts with
   `toLocaleString`, so the figures carry a separator. The FILE NAME is asserted because the
   owner's ruling was that the receipt NAMES the previous export: a figure with no file beside
   it says a number changed and not which export to go and look at. */
test('the receipt says what the last export held beside what this one holds', async ({
  page,
}) => {
  const wire = await open(page)
  await openRun(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await fetchButton(page).click()

  const was = page.locator('.run-receipt-was')
  await expect(was).toContainText('2,008')
  await expect(was).toContainText('1,900')
  await expect(was).toContainText('153')
  await expect(was).toContainText('export-tcgplayer-20260829-100000-9f9f9f9f.csv')
  /* AND THERE IS NOTHING TO PRESS. Nothing refused, so the receipt carries no control — the
     absence is the whole of what the retirement bought. */
  await expect(page.locator('.run-receipt-said button')).toHaveCount(0)
})

test('a first fetch says there is nothing earlier to set beside it', async ({ page }) => {
  const wire = await open(page)
  await openRun(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody({ previous: {} }) })
  await fetchButton(page).click()

  /* A run directory is new per run, so every run's first fetch has no previous export. That
     used to be `export_unverified`, a refusal the operator answered with a press and a second
     download of the same file; it is a sentence on the receipt now. */
  await expect(page.locator('.run-receipt-was')).toContainText('The first export this run has fetched')
  await expect(page.locator('.run-result-refused')).toHaveCount(0)
})

/* EVERY FETCH REFUSAL IS A SENTENCE WITH NOTHING TO PRESS. An expired session is fixed in
 * `.env`; a set that was asked for and did not arrive is fixed in the capture claims or the
 * registry. Neither is fixed on this screen, so a button here would be offering to wave
 * through a refusal the screen does not understand. The two refusals that once drew one —
 * `export_unverified` and `export_narrower` — are gone with the delta guard they answered
 * (D65, amended 2026-09-02), so the absence is asserted over EVERY refusal rather than over
 * the ones a list happened to omit. */
for (const refusal of [
  {
    status: 502,
    code: 'tcg_session_expired',
    message:
      'TCGplayer redirected the download to its login page, which means the session in '
      + 'TCGPLAYER_STORE_COOKIE has expired.',
    shown: 'has expired',
  },
  {
    status: 409,
    code: 'export_scope_incomplete',
    message:
      'This export was asked for Unleashed and came back without Unleashed. Every card of a '
      + 'missing set would queue as no_catalog_row. Nothing was kept.',
    shown: 'came back without',
  },
]) {
  test(`a refusal draws a sentence and nothing to press: ${refusal.code}`, async ({ page }) => {
    const wire = await open(page)
    await openRun(page)
    await routeFetch(page, wire, {
      status: refusal.status,
      body: { error: { code: refusal.code, message: refusal.message } },
    })
    await fetchButton(page).click()

    /* The server's sentence verbatim, which is `docs/DESIGN.md`'s copy rule for owner
       screens, with the machine string beneath it so what was seen can be grepped. */
    await expect(page.locator('.run-result-refused')).toContainText(refusal.shown)
    await expect(page.locator('.run-result-refused')).toContainText(refusal.code)

    /* A REFUSED FETCH MUST NOT JOIN. It wrote nothing, so joining after one would silently
       re-use the previous export and look exactly like the fetch had worked. */
    expect(wire.filter((row) => row.path.endsWith('/join'))).toHaveLength(0)

    /* An expired sign-in draws Use Chrome's Sign-in beside the refusal (`app/src/SignIn.tsx`); no other refusal does. */
    await expect(page.locator('.run-result-refused button')).toHaveCount(refusal.code === 'tcg_session_expired' ? 1 : 0)
    await expect(page.getByRole('button', { name: /Fetch anyway/ })).toHaveCount(0)

    if (refusal.code !== 'tcg_session_expired') return
    /* Outside the Add Orders sheet the notice holds the only press, so a profile choice keeps it. The choice also wraps
       inside its notice at 820, so no press is cut. */
    await setViewport(page, { width: 820, height: 1180 })
    const notice = page.locator('.run-result-refused')
    for (const [what, profiles] of [
      ['one profile', [{ label: 'Personal (Profile 2)', folder: 'Profile 2' }]],
      [
        'two profiles of one name',
        [
          { label: 'Work (Profile 4)', folder: 'Profile 4' },
          { label: 'Work (Profile 5)', folder: 'Profile 5' },
        ],
      ],
    ] as const) {
      await page.route(/\/session\/save$/, (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'needs_profile', message: 'Choose the Chrome profile of the store.', data: { state: 'profiles', profiles } } }),
        }),
      )
      await notice.getByRole('button', { name: /Use Chrome.s Sign-in/i }).click()
      await expect(notice.getByRole('button', { name: profiles[0].label, exact: true }), `${what}: the choice is offered`).toBeVisible()
      await expect.soft(notice.getByRole('button', { name: /Use Chrome.s Sign-in/i }), 'the choice keeps Use Chrome’s Sign-in').toBeVisible()
      await expect.soft(notice.getByRole('button', { name: 'Use a Copied Header' }), 'the choice keeps Use a Copied Header').toBeVisible()
      await expectPressesReach(
        page,
        notice.locator('.bn-notice'),
        [...profiles.map((one) => one.label), /Use Chrome.s Sign-in/i, 'Use a Copied Header'],
        `${what} at 820`,
      )
    }
  })
}

test('the receipt says what was asked for, not only what arrived', async ({ page }) => {
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)
  await fetchButton(page).click()

  /* THE SCOPE IS THE OPERATOR'S OWN CAPTURE CLAIMS READ BACK (D65). A receipt showing only
     the result cannot be read for whether the request was right, and the request is the half
     they can correct — a set hint that resolved to the wrong set is invisible otherwise. The
     game is drawn by its display name rather than its machine string, which is this rebuild's
     rule everywhere and does not change what the line says. */
  const receipt = page.locator('.run-receipt')
  await expect(receipt).toContainText('Riftbound')
  await expect(receipt).toContainText('Unleashed')

  /* AND THE EXPORT THIS RUN HELD BEFORE THIS ONE, which is what makes the row count above
     readable: 153 rows is only reassuring beside the number it replaced. */
  await expect(page.locator('.run-receipt-was')).toContainText('Last time:')
})

/* TWO CASES DELETED HERE, BOTH WITH THE THING THEY ASSERTED.

   `the fetch answers both acknowledgements itself rather than asking` sent `accept_unverified`
   and `accept_narrower` on every fetch, because the server refused without them. D65's
   amendment RETIRED the delta guard and deleted both fields from the wire, so the case now
   asserts a request shape no route reads — and the workaround it was defending (answering the
   two questions up front so the operator never sees them) has nothing left to answer.

   `the receipt names the export this run held before it` is covered by the ported case above,
   against the REAL payload. This one built `previous` as `{rows, fetched_at}`, a shape this
   branch guessed before the merge brought main's `Record<game, {file, rows, skus}>`; asserting
   a stub nothing sends proves the stub. */

test('a hint that resolved to nothing says so, because the export silently widened', async ({
  page,
}) => {
  const wire = await open(page)
  await routeFetch(page, wire, {
    status: 200,
    body: fetchedBody({
      asked: {
        game: 'riftbound', category_id: 89, hints: ['OGN'], set_ids: [],
        unresolved_hints: ['OGN'], sets: [], widened: true,
      },
    }),
  })
  await openRun(page)
  await fetchButton(page).click()

  /* WIDENING IS SAFE AND SILENT, WHICH IS EXACTLY WHY IT IS DRAWN. `OGN` is a community set
     code and TCGplayer calls that set `Origins`, so it resolves to nothing and the fetch
     takes the whole category — correct, larger, and indistinguishable from a hint that
     worked unless the screen says which happened. */
  await expect(page.locator('.run-receipt')).toContainText('OGN')
  await expect(page.locator('.run-receipt')).toContainText('covered by the wider ask')
})

/* ------------------------------------------------------------------ D76: the scope as a lever
 *
 * THE PROPERTY IS THAT A HUMAN CAN SEE AND CHANGE THE SCOPE BEFORE PRESSING. `CLAUDE.md`'s
 * route-is-not-a-feature rule is the whole reason these three exist rather than the server
 * tests alone: `_scope_for_run` can be perfect and the operator still unable to reach it. */

test('the scope panel draws what the fetch will ask for, and why', async ({ page }) => {
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  /* THE EVIDENCE THE RULE READS, WHICH IS THE FACT THAT WAS INVISIBLE. `1 of 200 carry a set
     hint` is what decides whether a set filter is safe, and while it could not be seen, one
     hinted card scoped a whole box's export and the receipt reported success. */
  await openJoinOptions(page)
  await expect(page.locator('.run-scope')).toContainText('1 of 200 cards carry a set hint')
  await expect(page.locator('.run-scope')).toContainText('category')

  /* AND THE REASON IN A SENTENCE, not the machine string. A scope is only correctable by
     somebody who can see which of the three voices chose it. */
  await expect(page.locator('.run-scope-says')).toContainText(
    'whole catalogue comes down in one file',
  )
})

test('choosing the whole category sends it, rather than only redrawing the sentence', async ({
  page,
}) => {
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  await openJoinOptions(page)
  /* A BUTTON GROUP RATHER THAN RADIOS, which is a widget choice and not a behaviour: one of
     three is chosen, the choice is announced (`aria-pressed`), and what it changes is the
     request below. */
  await page.getByRole('button', { name: 'Every set in the category' }).click()
  await expect(page.locator('.run-scope-says')).toContainText('you asked for the whole category')

  await fetchButton(page).click()

  /* THE CONTROL AND THE REQUEST ARE ONE DECISION READ TWICE. A panel that drew a scope the
     button did not send would be worse than no panel — it would be a lie the operator acts on,
     which is exactly the failure D65's after-the-fact receipt made possible. */
  const sent = wire.filter((row) => row.path.endsWith('/export')).pop()
  expect(sent?.body).toMatchObject({ scope: 'category' })
})

/* `GET /tcg/sets` answers 200 with no set and a reason when TCGplayer cannot be read, and a request can get no
 * answer at all. Neither is a game with no sets. */
const SETS_ANSWER = { game: 'riftbound', sets: [{ name: 'Origins', id: '24344' }], aliases: {}, reason: null, message: null }

async function openTickedSets(page: Page, first: (route: Route) => Promise<void>): Promise<{ recover: () => void }> {
  let down = true
  await open(page)
  await page.route(/\/tcg\/sets\?/, (route) =>
    down ? first(route) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SETS_ANSWER) }),
  )
  await openRun(page)
  await openJoinOptions(page)
  await page.getByRole('button', { name: 'Only the sets you tick' }).click()
  return { recover: () => void (down = false) }
}

for (const failure of [
  {
    name: 'TCGplayer could not be reached',
    answer: (route: Route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ game: 'riftbound', sets: [], reason: 'tcg_unreachable', message: 'TCGplayer could not be reached.' }) }),
  },
  { name: 'the request got no answer', answer: (route: Route) => route.abort('failed') },
]) {
  test(`a set list that could not be read is said, with Try Again: ${failure.name}`, async ({ page }) => {
    const sets = await openTickedSets(page, failure.answer)
    const options = page.locator('.runs-options')
    const retry = options.getByRole('button', { name: /try again/i })
    await expect(retry, 'a set list that was not read offers no Try Again').toBeVisible()
    await expect(options, 'a set list that was not read blames the sign-in').not.toContainText(/sign in/i)
    sets.recover()
    await retry.click()
    await expect(options.getByRole('checkbox', { name: 'Origins' }), 'Try Again did not draw the sets').toBeVisible()
  })
}

test('a set list that answers with no set is not called unread', async ({ page }) => {
  const answered = page.waitForResponse(/\/tcg\/sets\?/)
  await openTickedSets(page, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...SETS_ANSWER, sets: [] }) }),
  )
  await answered
  const options = page.locator('.runs-options')
  await expect(options.locator('.run-scope-sets')).toBeVisible()
  await expect(options.getByRole('button', { name: /try again/i }), 'an answered list of no set offers a retry').toHaveCount(0)
  await expect(options, 'an answered list of no set is called unread').not.toContainText(/could not/i)
})

test('the routing lever reaches join', async ({ page }) => {
  const wire = await open(page)
  await openRun(page)
  await openJoinOptions(page)

  /* The kit's own pick list (D275), never a native <select>. */
  await page.locator('.bn-pick', { hasText: 'Send to review at or below' }).click()
  await page.getByRole('listbox', { name: 'Send to review at or below' }).getByRole('option', { name: /Medium/ }).click()
  /* The pick has landed before Join is pressed: the list is closed and the trigger shows it.
     Pressing Join while the kit's panel was still closing raced the pick once in a full run. */
  await expect(page.getByRole('listbox', { name: 'Send to review at or below' })).toHaveCount(0)
  await expect(page.locator('.bn-pick', { hasText: 'Send to review at or below' }).locator('.bn-pick-value')).toHaveText(/Medium/)
  await page.getByRole('button', { name: 'Join Again', exact: true }).click()

  /* `--review-below-confidence` was reachable only from a terminal. `--rule` and `--basis`
     are deliberately NOT here: D86 makes `inventory/prices.json` the one place a pricing answer is
     written, and a second place to say `rule` already cost 48 cards a price nobody chose. */
  const join = wire.filter((row) => row.path.endsWith('/join')).pop()
  expect(join?.body).toMatchObject({ review_below_confidence: 'medium' })
  expect((join?.body as { rule?: unknown }).rule).toBeUndefined()
})

/* ---------------------------------------- the open run after a step

   `settle` re-reads the open run after a step settles. A step the server fails with a 5xx, or refuses, never reaches
   `settle`, so the screen keeps its picture of the run from before the press. Each case counts the GETs of the open
   run's own path (`/pipeline/runs/<run>`) sent after the step's POST. The list's own poll is not counted: it runs on a
   20s timer and would make the count depend on the clock. */

/** The GETs of the open run's own detail the page has sent since this was called. */
function countRunDetailReads(page: Page): () => number {
  let reads = 0
  page.on('request', (request) => {
    if (request.method() === 'GET' && /^\/pipeline\/runs\/[^/]+$/.test(new URL(request.url()).pathname)) reads += 1
  })
  return () => reads
}

test('a Preview the server fails with a 5xx re-reads the open run', async ({ page }) => {
  await open(page)
  await openRun(page)
  let posts = 0
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, async (route) => {
    posts += 1
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer. Try again.' } }),
    })
  })
  const detailReads = countRunDetailReads(page)
  const before = detailReads()
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect.poll(() => posts, 'the Preview reached the server').toBe(1)
  await expect.poll(detailReads, {
    message: 'the Preview that failed with a 5xx is followed by a read of the open run: no GET /pipeline/runs/<run> reached the server after it',
  }).toBeGreaterThan(before)
})

test('a refused Preview re-reads the open run', async ({ page }) => {
  await open(page)
  await openRun(page)
  let posts = 0
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, async (route) => {
    posts += 1
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'run_busy', message: 'This run is busy with another step. Wait for it to finish.' } }),
    })
  })
  const detailReads = countRunDetailReads(page)
  const before = detailReads()
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect.poll(() => posts, 'the Preview reached the server').toBe(1)
  await expect.poll(detailReads, {
    message: 'the refused Preview is followed by a read of the open run: no GET /pipeline/runs/<run> reached the server after it',
  }).toBeGreaterThan(before)
})

test('a Preview that succeeds re-reads the open run', async ({ page }) => {
  await open(page)
  await openRun(page)
  const detailReads = countRunDetailReads(page)
  const before = detailReads()
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect.poll(detailReads, { message: 'a successful Preview is followed by a read of the open run' }).toBeGreaterThan(before)
})

/* ---------------------------------------- the rarity correction, and why it needs two steps */

test('a joined run says how to correct a whole stack, and that the box alone is not enough', async ({
  page,
}) => {
  /* THE STEP THAT MAKES THE PRESS REAL, and the one an operator cannot guess. `#/inventory`'s
     Manage box → Rarity rewrites a whole box's claim and its capture sidecars, and on its own
     it changes nothing on this run: the run's rows and queue are what the last Join wrote. A
     Join reads each card's claims as the card makes them now (`current_claims` in
     `cli/resolve.py`), so pressing Join Again is enough, and it is free. A correction drops the
     SKU a join bound (`server/capture_server.py` `_unbind_join_match`), but not one a person
     chose, nor one whose copy may be at TCGplayer, and the sentence says so. Without this
     sentence the operator corrects the box, sees the same questions, and concludes the
     correction did not work. */
  await open(page, { detail: { phase: 'emit', joined: true, join_again: 1, counts: { cards_in: 40, skus: 30, queued_main: 12, queued_parked: 3 } } })
  await openRun(page)
  await expect
    .soft(page.locator('.runs-step', { hasText: 'Match' }).locator('.runs-step-head'), 'the closed Match line does not say what waits')
    .toContainText('1 card waits for Join Again')

  /* IT NO LONGER SITS ON EVERY RUN (UX-122): one line inside the Match step, which is the
     step it tells the owner to run again. */
  await expect(page.locator('.runs-correction')).toHaveCount(0)
  const head = page.locator('.runs-step', { hasText: 'Match' }).locator('.runs-step-head')
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
  await expectCorrectionLine(page)
})

/** The line names every claim a join reads, a set and a game too, and the press that reads them. */
async function expectCorrectionLine(page: Page) {
  const line = page.locator('.runs-step', { hasText: 'Match' }).locator('.runs-step-body p').filter({ hasText: 'Inventory' })
  await expect(line, 'the Match step says nothing about a correction').toHaveCount(1)
  await expect.soft(line).toContainText(/Join Again/)
  await expect.soft(line, 'the line leaves out a set').toContainText(/\bset\b/i)
  await expect.soft(line, 'the line leaves out a game').toContainText(/\bgame\b/i)
}

for (const [what, over] of [
  ['waiting to be compared', { phase: 'reconcile', joined: true }],
  ['done', { phase: 'done', joined: true }],
] as const) {
  test(`and it still stands on a joined run that is ${what}`, async ({ page }) => {
    const run = { ...over, counts: { cards_in: 40, skus: 30, queued_main: 0, queued_parked: 0 } }
    await open(page, { runs: [runRow(run)], detail: run })
    await openRun(page)
    const head = page.locator('.runs-step', { hasText: 'Match' }).locator('.runs-step-head')
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
    await expectCorrectionLine(page)
  })
}

for (const phase of ['failed', 'ready', 'identify']) {
  test(`and it is not drawn on a run that has never been joined, in the ${phase} phase`, async ({ page }) => {
    /* The note is about a queue this run produced. A run with no saved answers has none, so the
       sentence would be advice about nothing, which is how standing advice becomes furniture. */
    const unread = { phase, collected: false, batch_ids: phase === 'identify' ? ['msgbatch_x'] : [], usage: {} }
    await open(page, { runs: [runRow(unread)], detail: unread })
    await openRun(page)
    const head = page.locator('.runs-step', { hasText: 'Match' }).locator('.runs-step-head')
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
    await expect(head).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText(/Changed a set, game, rarity or finish on Inventory/)).toHaveCount(0)
  })
}

/* ===================== THE EXPORT IS THE GAME'S, AND THE PRESS MAY NOT LIE ABOUT IT
   (D166)

   THE WHOLE POINT OF THESE FIVE IS THAT THE RECEIPT'S OTHER FIGURES CANNOT CARRY THEM. A
   reuse and a fetch answer with the same file, the same rows, the same SKUs and the same
   sets — so `Export reused` and the width line are the only places the difference exists on
   screen. T7 proves the server skipped the request; these prove a human is told. */

test('a reused export says so, because every other figure on the receipt is identical', async ({
  page,
}) => {
  const wire = await open(page)
  await routeFetch(page, wire, {
    status: 200,
    body: fetchedBody({ reused: true, age_s: 240, store: '/x/inventory/.exports/riftbound' }),
  })
  await openRun(page)
  await fetchButton(page).click()

  const receipt = page.locator('.run-receipt')
  await expect(receipt).toContainText('Export reused')
  await expect(receipt).not.toContainText('Export fetched')
  /* THE AGE IS THE ACTIONABLE HALF. "Reused" alone does not say whether the reading is four
     minutes or four hours old, and the operator's next decision is whether to refresh. */
  await expect(receipt).toContainText('taken 4 minutes ago')
  await expect(receipt).toContainText('nothing was downloaded')
})

test('a reuse seconds old reads as a sentence, not as a missing figure', async ({ page }) => {
  /* THE BRANCH THE FIRST BUILD OF THIS GOT WRONG, and no assertion here read it: with the
     helper returning a bare duration, `age_s: 12` rendered "Read just taken ago" on the
     receipt and "just taken old" on the scope line. Both went past a green spec, because
     every case above uses a minutes-old fixture. Found by rendering the screen and looking
     at it, which is why the round number is not the only age tested. */
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody({ reused: true, age_s: 12 }) })
  await openRun(page)
  await fetchButton(page).click()

  const receipt = page.locator('.run-receipt')
  await expect(receipt).toContainText('taken just now')
  await expect(receipt).not.toContainText('ago and already')
  await expect(receipt).not.toContainText('old —')
  await expect(receipt).not.toContainText('0 minutes')
})

test('and an hours-old reuse says hours, because minutes stop being readable', async ({
  page,
}) => {
  /* A WHOLE NUMBER OF HOURS, because the first version of this asserted `2 hours` against
     9000s and the screen correctly said 3 — `Math.round(2.5)` is 3. The fixture was wrong
     and the code was right, which is the only kind of red worth having. */
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody({ reused: true, age_s: 7200 }) })
  await openRun(page)
  await fetchButton(page).click()

  await expect(page.locator('.run-receipt')).toContainText('taken 2 hours ago')
})

test('and a real fetch still says fetched, so the word is not decoration', async ({ page }) => {
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody({ reused: false, age_s: 0 }) })
  await openRun(page)
  await fetchButton(page).click()

  const receipt = page.locator('.run-receipt')
  await expect(receipt).toContainText('Export fetched')
  await expect(receipt).not.toContainText('Export reused')
  await expect(receipt).not.toContainText('nothing was downloaded')
})

test('a widened scope carries its measured width against the cap, before the press', async ({
  page,
}) => {
  /* MEASURED 2026-09-12, AND THESE ARE THE REAL FIGURES: one fetch of the whole Pokemon
     category is 32,629,598 B against a 33,554,432 B ceiling — 97% — while the one set the
     owner's 543 Pokemon cards name is 238,482 B. A widening is 137x and lands two per cent
     short of a refusal, which is not a figure to meet by pressing. */
  const wire = await open(page)
  /* REGISTERED AFTER `open`, AND THE ORDER IS THE ASSERTION'S WHOLE VALIDITY.
     Playwright's LAST matching route wins and `open()` registers the panel-wide scope stub,
     so a stub declared above it is silently shadowed. Both of the cases that read a figure
     were doing that and failed on the panel's own riftbound payload; the one that asserts an
     ABSENCE was doing it too and PASSED, which is a green tick over the wrong page. */
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        run: '2026-08-30-box3-01',
        games: [
          {
            game: 'pokemon',
            display: 'Pokemon',
            category_id: 3,
            cards: 200,
            hinted: 1,
            unhinted: 199,
            hints: ['ME01'],
            policy: 'sets',
          },
        ],
        scopes: ['category', 'sets'],
        asked: {
          game: 'pokemon',
          category_id: 3,
          hints: ['ME01'],
          set_ids: [],
          unresolved_hints: [],
          sets: [],
          widened: true,
          scope: 'category',
          policy: 'sets',
          chosen_by: 'cards',
          reason: 'partial_hints',
          cards: 200,
          hinted: 1,
          unhinted: 199,
        },
        reason: null,
        message: null,
        width: {
          bytes: 32629598,
          max_bytes: 33554432,
          headroom: 924834,
          of_max: 0.9724,
          near_cap: true,
          measured: '2026-09-12T07:00:00Z',
          from: 'export-tcgplayer-20260912-070000-deadbeef.csv',
          widened: true,
        },
        reusable: null,
      }),
    })
  })
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  const says = page.locator('.run-scope-says')
  /* 32,629,598 B in 1024 units, as the server counts its cap (33,554,432 B is "32 MB"). */
  await expect(says).toContainText('31.1 MB')
  await expect(says).toContainText(/of the 32(\.0)? MB/)
  await expect(says).toContainText('97%')
  /* AND THE REMEDY, not just the alarm. A figure with nothing to do about it is a figure an
     operator learns to skip. */
  await expect(says).toContainText('Hint the cards')
})

/** The scope route's answer when `_scope_for_run` refused it: `asked` is null, the code and
 *  the sentence are data, and the counts on the game row still draw. `do_pipeline_scope`
 *  reads a `PipelineRefusal` this way on purpose (D76) — the preview is the one place an
 *  operator can correct a scope before spending anything. */
const REFUSED_SCOPE = {
  run: '2026-08-30-box3-01',
  games: [
    {
      game: 'pokemon',
      display: 'Pokemon',
      category_id: 3,
      cards: 200,
      hinted: 153,
      unhinted: 47,
      hints: ['ME01'],
      policy: 'sets',
    },
  ],
  scopes: ['category', 'sets'],
  asked: null,
  reason: 'export_needs_set_hint',
  /* VERBATIM FROM THE SERVER, INCLUDING THE DISPLAY NAME. `Pokémon` and not `pokemon`: the
     refusal is rendered as-is on this screen, and CLAUDE.md's register rule is that an enum
     value is labelled rather than printed raw — so the sentence reads the game's own display
     name off the registry. A stub carrying the key would be asserting the defect. */
  message:
    'Every Pokémon card in a run has to name its set, and 47 of its 200 do not. Without one '
    + 'the export asks for the whole Pokémon category — about 32.6 MB, 97% of the 32 MB this '
    + 'download is refused past. Set the hint on the cards that lack one on Inventory — '
    + 'open the box, press Manage, then Set Claims — or tick the sets in Past Runs on Review '
    + 'to ask for them anyway.',
  width: null,
  reusable: null,
}

test('a scope that could not be decided is drawn beside the press, not inside the well', async ({
  page,
}) => {
  /* THE REFUSAL THIS EXISTS FOR. A Pokemon run whose own cards widened the scope is refused
     rather than fetched — its whole category is 97% of the download's ceiling — and the
     operator meets that on this screen. It used to be drawn ONLY inside the Options well,
     which is shut by default: a refusal nobody can see reads as a broken button.

     THE OWNER'S RULING THAT DISCLOSURES STAY COLLAPSED IS NOT REVERSED BY THIS, and the
     distinction is worth stating because the well's own docstring names it. What stays
     collapsed is a complaint ABOUT the options that well holds — a tick the portal does not
     know, a vocabulary that would not load, all of which arrive with `asked` still answered.
     What moves out is the case where there is no scope AT ALL, which blocks the primary
     press; `asked === null` is exactly that partition. */
  const wire = await open(page)
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(REFUSED_SCOPE),
    })
  })
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  /* VISIBLE WITH NOTHING PRESSED. The well is shut, so a locator that only resolves after
     `openJoinOptions` would pass over a refusal the operator cannot read. */
  await expect(page.locator('.runs-options')).toHaveCount(0)
  const notice = page.locator('.bn-notice').filter({ hasText: 'has to name its set' })
  await expect(notice).toBeVisible()

  /* THE COUNTS AND THE WIDTH, because "refused" on its own is not actionable — 47 of 200 is
     what sends somebody looking, and 32.6 MB is why it matters. */
  await expect(notice).toContainText('47 of its 200')
  await expect(notice).toContainText('32.6 MB')

  /* AND THE WAY FORWARD. The retroactive claim editor is where a hint is set after the fact,
     and a refusal that named no screen would strand the cards it protects. */
  await expect(notice).toContainText('press Manage, then Set Claims')

  /* THE SCOPE SENTENCE IS ABSENT RATHER THAN GUESSING. `asked` is null, so there is no width
     to describe, and a "Will ask TCGplayer for…" line here would be describing a request
     that is not going to be made. */
  await expect(page.locator('.run-scope-says')).toHaveCount(0)

  /* AND IT IS NOT DRAWN TWICE. Opening the well must not repeat the same sentence — the two
     places partition on `asked`, they do not both render it. */
  await openJoinOptions(page)
  await expect(page.locator('.bn-notice').filter({ hasText: 'has to name its set' })).toHaveCount(1)
})

test('a scope an expired sign-in stopped offers the sign-in press, and is asked again after a save', async ({ page }) => {
  let saves = () => 0
  let asked = 0
  await open(page)
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, async (route) => {
    asked += 1
    const body = { ...REFUSED_SCOPE, reason: 'tcg_session_expired', message: 'The saved session has expired.' }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  saves = await stubSignIn(page)
  await openRun(page)
  const panel = page.locator('.bn-notice').filter({ hasText: 'the sets for this run could not be checked' })
  await expect(panel, 'the refusal says the sign-in expired').toContainText('The TCGplayer sign-in has expired')
  await expect(panel.getByRole('button', { name: SIGN_IN_PRESS }), 'and offers the sign-in press').toBeVisible()
  const before = asked
  await panel.getByRole('button', { name: SIGN_IN_PRESS }).click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await expect.poll(() => asked, { message: 'after the save the set check is not asked again by itself' }).toBeGreaterThan(before)
})

test('a scope that WAS decided keeps its complaint inside the well', async ({ page }) => {
  /* THE OTHER SIDE OF THE PARTITION, and the arm that keeps the one above honest: a notice
     hoisted for every message would have emptied the well and reversed the owner's ruling by
     accident. Here `asked` is answered and a message rides beside it, so the sentence stays
     where the control it is about lives. */
  const wire = await open(page)
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...REFUSED_SCOPE,
        asked: {
          game: 'pokemon',
          category_id: 3,
          hints: ['ME01'],
          set_ids: [4242],
          unresolved_hints: [],
          sets: ['SV09: Journey Together'],
          widened: false,
          scope: 'sets',
          policy: 'sets',
          chosen_by: 'cards',
          reason: null,
          cards: 200,
          hinted: 200,
          unhinted: 0,
        },
        reason: 'set_ids_unknown',
        message: 'TCGplayer’s pokemon category has no set with id 9999.',
      }),
    })
  })
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  await expect(page.locator('.bn-notice').filter({ hasText: 'no set with id' })).toHaveCount(0)
  await openJoinOptions(page)
  await expect(page.locator('.bn-notice').filter({ hasText: 'no set with id' })).toBeVisible()
})

test('a narrow measurement is NOT drawn beside a widened scope', async ({ page }) => {
  /* IT WOULD DESCRIBE A DIFFERENT REQUEST. 238 KB is the truth about one set and a lie about
     the whole category, and drawing it under a `widened` scope reassures about the ask that
     is not being made. `width.widened` is the field that separates them, and without this
     case nothing reads it. */
  const wire = await open(page)
  /* REGISTERED AFTER `open`, AND THE ORDER IS THE ASSERTION'S WHOLE VALIDITY.
     Playwright's LAST matching route wins and `open()` registers the panel-wide scope
     stub, so a stub declared above it is silently shadowed — two of these read the
     panel's own riftbound payload, and the one that asserts an ABSENCE passed while
     doing it, which is a green tick over the wrong page. */
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        run: '2026-08-30-box3-01',
        games: [
          {
            game: 'pokemon',
            display: 'Pokemon',
            category_id: 3,
            cards: 200,
            hinted: 1,
            unhinted: 199,
            hints: ['ME01'],
            policy: 'sets',
          },
        ],
        scopes: ['category', 'sets'],
        asked: {
          game: 'pokemon',
          category_id: 3,
          hints: ['ME01'],
          set_ids: [],
          unresolved_hints: [],
          sets: [],
          widened: true,
          scope: 'category',
          policy: 'sets',
          chosen_by: 'cards',
          reason: 'partial_hints',
          cards: 200,
          hinted: 1,
          unhinted: 199,
        },
        reason: null,
        message: null,
        width: {
          bytes: 238482,
          max_bytes: 33554432,
          headroom: 33315950,
          of_max: 0.0071,
          near_cap: false,
          measured: '2026-09-12T07:00:00Z',
          from: 'export-tcgplayer-20260912-070000-cafef00d.csv',
          widened: false,
        },
        reusable: null,
      }),
    })
  })
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  const says = page.locator('.run-scope-says')
  await expect(says).toContainText('Will ask TCGplayer for')
  await expect(says).not.toContainText('0.2 MB')
  await expect(says).not.toContainText('refused past')
})

test('a scope already on disk says the press will not ask TCGplayer at all', async ({ page }) => {
  const wire = await open(page)
  /* REGISTERED AFTER `open`, AND THE ORDER IS THE ASSERTION'S WHOLE VALIDITY.
     Playwright's LAST matching route wins and `open()` registers the panel-wide scope
     stub, so a stub declared above it is silently shadowed — two of these read the
     panel's own riftbound payload, and the one that asserts an ABSENCE passed while
     doing it, which is a green tick over the wrong page. */
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        run: '2026-08-30-box3-01',
        games: [
          {
            game: 'riftbound',
            display: 'Riftbound',
            category_id: 89,
            cards: 200,
            hinted: 1,
            unhinted: 199,
            hints: ['OGN'],
            policy: 'category',
          },
        ],
        scopes: ['category', 'sets'],
        asked: {
          game: 'riftbound',
          category_id: 89,
          hints: ['OGN'],
          set_ids: [],
          unresolved_hints: [],
          sets: [],
          widened: true,
          scope: 'category',
          policy: 'category',
          chosen_by: 'policy',
          reason: 'game_policy',
          cards: 200,
          hinted: 1,
          unhinted: 199,
        },
        reason: null,
        message: null,
        /* NO WIDTH, so the width line is absent and the reuse line is what is being read.
           A case that drew both would pass on either. */
        width: null,
        reusable: {
          file: 'export-tcgplayer-20260912-070000-deadbeef.csv',
          age_s: 120,
        },
      }),
    })
  })
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  const says = page.locator('.run-scope-says')
  await expect(says).toContainText('Already have this one')
  await expect(says).toContainText('taken 2 minutes ago')
  await expect(says).toContainText('reuses it')
  /* The width half is genuinely not drawn here — measured nothing, said nothing. */
  await expect(says).not.toContainText('refused past')
})

test('and a scope with nothing on disk promises neither', async ({ page }) => {
  const wire = await open(page)
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)

  /* THE PANEL-WIDE STUB CARRIES NEITHER FIELD, which is also every client written before
     this landed: the guards must read a missing field as "say nothing" rather than crash.
     `undefined !== null` is true, and that is exactly how this would have thrown. */
  const says = page.locator('.run-scope-says')
  await expect(says).toContainText('Will ask TCGplayer for')
  await expect(says).not.toContainText('Already have this one')
  await expect(says).not.toContainText('refused past')
})

/* ------------------------------------------------------------------ the claims panel
 *
 * WHAT A LIVE SEND IS HOLDING, AND THE ONE WAY OUT OF A STUCK CLAIM
 * (D174). The guard itself is proved by `make submission-selftest`, which
 * races two real processes over one card; what these cases are for is the half that suite
 * cannot see — whether a human can reach any of it, which is the failure `docs/GATES.md`
 * step 7 records at length and which nothing on the commit path can tell.
 *
 * THE FIXTURE IS `open`'s `claims` OPTION, so the panel is drawn from the wire rather than
 * from a hand-built DOM: a spec that mounted the component directly would pass over a route
 * the screen never calls, which is exactly the shape of the 7b defect.
 */

/** One live claim, in the shape `GET /pipeline/submissions` answers with — EVERY FIELD.
 *
 *  A PARTIAL FIXTURE HERE DOES NOT FAIL PARTIALLY, IT CRASHES THE SCREEN, which is the rule
 *  `card()` at the top of this file already states and which this function had to learn: it
 *  omitted `sample`, the panel does `claim.sample.join(', ')`, and all three cases below died
 *  in `open()` on `main.runs` never becoming visible — the route's error boundary doing its
 *  job, and nothing at all about the panel. The failure named the wrong subject, which is the
 *  whole cost of a fixture that is not the wire's real shape. */
function claimRow(
  over: Partial<{
    receipt: string
    run: string | null
    pid: number
    started_at: string
    cards: number
    sample: string[]
    capture_dir: string | null
    holder_alive: boolean
    nothing_bought: boolean
    collectable: boolean
    collecting: boolean
  }> = {},
) {
  return {
    receipt: 'sub-20260912T090000-aaaaaa',
    run: '2026-09-12-box3-01',
    pid: 4242,
    started_at: '2026-09-12T09:00:00+00:00',
    cards: 14,
    sample: ['3/1', '3/2', '3/3'],
    capture_dir: 'captures/cards/box3',
    holder_alive: true,
    ...over,
  }
}

test('no claim draws no panel at all, which is what a healthy store looks like', async ({ page }) => {
  await open(page)
  /* NOT "hidden" — NOT RENDERED. A claim exists only between a press and the collection it
     paid for, so this is the state the screen is in almost always, and a panel that took
     height to say nothing would be on this screen forever. */
  await expect(page.locator('.claims')).toHaveCount(0)
})

for (const width of [1440, 820]) {
  test(`the claims panel keeps its title, rows and buttons inside its border, at ${width} wide`, async ({ page }) => {
    await setViewport(page, { width, height: 1180 })
    await open(page, { claims: [claimRow({ holder_alive: false, cards: 3 })] })
    const panel = page.locator('.claims')
    await expect(panel.locator('.claims-row')).toBeVisible()
    const gaps = await panel.evaluate((box) => {
      const edge = box.getBoundingClientRect()
      const gap = (selector: string) => {
        const at = (box.querySelector(selector) as HTMLElement).getBoundingClientRect()
        return Math.min(at.left - edge.left, edge.right - at.right, at.top - edge.top, edge.bottom - at.bottom)
      }
      return { title: gap('.claims-title'), words: gap('.claims-who'), button: gap('.claims-act button') }
    })
    expect.soft(gaps.title, 'the title touches the border').toBeGreaterThanOrEqual(8)
    expect.soft(gaps.words, 'the row touches the border').toBeGreaterThanOrEqual(8)
    expect.soft(gaps.button, 'the button touches the border').toBeGreaterThanOrEqual(8)
  })
}

test('a live send says what it is holding, and is NOT offered a release', async ({ page }) => {
  /* The day after the claim's own, which started at 4:00 AM Central. */
  await page.clock.setFixedTime(new Date('2026-09-13T12:00:00-05:00'))
  const run = '2026-09-12-box12-01'
  /* The run holds 40 cards and the claim 14: the name counts the run, the line under it counts the claim. */
  const held = { run, box: 12, box_name: 'codes', scope: { box: 12, whole_box: true, cards: 40 }, created_at: '2026-09-12T09:00:07+00:00' }
  /* A second run of the same box and count, made in the same minute, so the two names need their seconds. */
  const alike = { ...held, run: '2026-09-12-box12-02', created_at: '2026-09-12T09:00:41+00:00' }
  await open(page, {
    claims: [claimRow({ run, sample: ['12/1', '12/2', '12/3'], capture_dir: 'captures/cards/box12' })],
    runs: [runRow({ ...held, live: true, pid: 4242, phase: 'identifying', collected: false }), runRow(alike)],
  })
  const panel = page.locator('.claims')
  await expect(panel).toBeVisible()
  /* THE FIGURE IS THE CARDS, NOT THE ROWS. One claim over fourteen cards and fourteen claims
     over one card each are the same row count and completely different situations. */
  await expect(panel).toContainText(/14 cards locked by 1 send/i)
  await expect(panel).toContainText('Cards locked by a running send')
  /* The row is named by the run's one name: its box, its cards, its day and time. The folder name stays in the tooltip. */
  const title = panel.locator('.claims-who')
  await expect.soft(title, 'the row does not say the run’s name in full').toHaveText('codes, 40 Cards, Sep 12, 2026 at 4:00:07 AM')
  await expect.soft(title, 'the row is named by its folder').not.toContainText(run)
  await expect.soft(panel.locator(`[title*="${run}"]`), 'the folder name is in no tooltip').not.toHaveCount(0)
  await expect.soft(panel, 'a send of an earlier day reads as today’s').toContainText(/started at 4:00\s+AM yesterday/i)
  /* The row's own pill: the heading says "a running send" too. */
  await expect(panel.getByText('Running', { exact: true })).toBeVisible()
  /* THE SAFETY PROPERTY, AND THE REASON THIS CASE EXISTS. Releasing a claim whose run is
     still submitting re-opens those cards to a second press — the double invoice the claim
     was written to prevent — so the control is NOT DRAWN, rather than drawn and disabled. */
  await expect(panel.getByRole('button', { name: /Release|Unlock/ })).toHaveCount(0)
  /* And no warning: nothing here is stuck. */
  await expect(panel.locator('.bn-notice')).toHaveCount(0)
})

test('a send whose holder is gone keeps its cards, says so, and offers the way out', async ({ page }) => {
  await open(page, { claims: [claimRow({ holder_alive: false, cards: 3, run: '2026-09-12-box7-01' })] })
  const panel = page.locator('.claims')
  await expect(panel).toContainText(/3 cards locked by 1 send/i)
  await expect(panel.getByText('Holder gone')).toBeVisible()
  /* THE SENTENCE HAS TO SAY WHY THE CARDS ARE STILL HELD, because a dead holder looks like a
     bug until you know a killed send has already been billed. */
  await expect(panel.locator('.bn-notice')).toContainText('already been billed')
  /* A send with no confirmed reply is settled in the console, not here. */
  await expect(panel.locator('.bn-notice')).toContainText(/Look in the Anthropic console before (an unlock|you unlock)/i)
  await expect(panel.getByRole('button', { name: /^Unlock 3 cards/i })).toBeVisible()
  await expect.soft(panel.getByRole('button', { name: 'Unlock 3 Cards', exact: true }), 'the press is not in Title Case').toHaveCount(1)
  /* A send that the card calls ended is not a live one, and it has no finish to wait for. */
  await expect.soft(panel).not.toContainText(/(live|running) send/i)
  await expect.soft(panel, 'the panel still uses the retired words').not.toContainText(/releas|\bheld\b/i)
  await expect.soft(panel).not.toContainText('Clears when the run finishes')
})

test('a claim with no send says a release is safe, in singular words for one card', async ({ page }) => {
  await open(page, { claims: [claimRow({ holder_alive: false, cards: 1, sample: ['3/1'], nothing_bought: true })] })
  await page.route(/\/pipeline\/submissions\/[^/]+\/release$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ receipt: 'sub-one', run: '2026-09-12-box3-01', released: true, cards: 1, claims: [] }),
    })
  })
  const panel = page.locator('.claims')
  const notice = panel.locator('.bn-notice')
  const heading = panel.locator('#claims-heading')
  const pill = panel.locator('.claims-head .bn-pill')
  await expect.soft(heading, 'a send that stands (control)').toHaveText('Cards locked by a send')
  await expect.soft(pill, 'a send that stands is counted (control)').toHaveText('1 card locked by 1 send')
  await expect.soft(notice).toContainText(/its card stays locked\. Nothing was bought for it, so (an unlock|unlocking it) is safe\./i)
  await expect.soft(notice).not.toContainText('billed')
  await expect.soft(notice).not.toContainText('Collect')
  await panel.getByRole('button', { name: /^Unlock 1 card/i }).click()
  const ask = page.getByRole('alertdialog')
  await expect.soft(ask.getByRole('button', { name: 'Unlock 1 Card', exact: true }), 'the confirm press is not in Title Case').toHaveCount(1)
  await expect(ask, 'Release acts on one click with no question').toBeVisible()
  await expect.soft(ask, 'the question uses a retired word').not.toContainText(/releas|\bheld\b/i)
  /* Nothing was bought for this claim, so the question names no bill. */
  await expect.soft(ask).not.toContainText(/billed/i)
  await ask.getByRole('button', { name: /^Unlock/ }).click()
  await expect.soft(page.getByText(/Another send may buy it now\./)).toBeVisible()
  await expect.soft(page.locator('.bn-toast', { hasText: 'Unlocked 1 card' }), 'the receipt names the run by its folder').not.toContainText('2026-09-12-box3-01')
  await expect.soft(heading, 'headed locked after the only send was unlocked').toHaveText('Cards unlocked')
  await expect.soft(pill, 'the pill still counts locks after the only send was unlocked').toHaveText('Cards unlocked')
  /* The list is read again only at the next poll, so the warning is written from the claims still held. */
  await expect.soft(notice, 'the warning does not say the unlocked card is free').toContainText('That card is unlocked, so a new send may read it.')
  await expect.soft(notice, 'the warning still calls the unlocked card locked').not.toContainText('stays locked')
})

test('with both kinds of claim stuck, the notice and the row say which one is safe', async ({ page }) => {
  await open(page, {
    claims: [
      claimRow({ receipt: 'sub-unsent', run: '2026-09-12-box3-01', cards: 3, holder_alive: false, nothing_bought: true, collectable: true }),
      claimRow({ receipt: 'sub-unsure', run: '2026-09-12-box7-01', cards: 1, sample: ['7/1'], holder_alive: false, nothing_bought: false }),
    ],
  })
  const panel = page.locator('.claims')
  const notice = panel.locator('.bn-notice')
  await expect.soft(notice).toContainText('1 card may have already been billed')
  await expect.soft(notice).toContainText('Nothing was bought for the other 3 cards, so unlocking them is safe.')
  /* The other send has nothing to collect, so the warning speaks of the run that offers it alone. */
  await expect.soft(notice).toContainText("If a run offers Collect Answers, press it before you unlock that run's cards.")
  await expect.soft(panel.locator('.claims-row').filter({ hasText: '3/1' })).toContainText('nothing bought')
  await expect.soft(panel.locator('.claims-row').filter({ hasText: '7/1' })).not.toContainText('nothing bought')
  /* The run of this claim offers Collect Answers, so the question itself says to collect first. */
  const ask = page.getByRole('alertdialog')
  await panel.getByRole('button', { name: /^Unlock 3 cards/i }).click()
  await expect.soft(ask, 'the question of a collectable claim does not say to collect first').toContainText('Collect Answers')
  await ask.getByRole('button', { name: /^Cancel/ }).click()
  await expect(ask).toHaveCount(0)
  await panel.getByRole('button', { name: /^Unlock 1 card/i }).click()
  await expect(ask).toBeVisible()
  await expect.soft(ask, 'a claim with nothing to collect is told to collect (control)').not.toContainText('Collect Answers')
})

test('the release names its receipt and confirms, and the page does not move under the press', async ({ page }) => {
  const wire = await open(page, {
    claims: [
      claimRow({ receipt: 'sub-live-1', run: '2026-09-12-box3-01', cards: 14, holder_alive: true }),
      claimRow({ receipt: 'sub-dead-1', run: '2026-09-12-box7-01', cards: 3, holder_alive: false }),
    ],
  })
  await page.route(/\/pipeline\/submissions\/[^/]+\/release$/, async (route) => {
    wire.push({
      method: 'POST',
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ receipt: 'sub-dead-1', run: '2026-09-12-box7-01', released: true, cards: 3, claims: [] }),
    })
  })

  const panel = page.locator('.claims')
  /* THE THREE THINGS D313 ACTUALLY FLOORS, measured the way `inventory.spec.ts` measures them
     for `Mark sold`: the panel does not change height, the page does not change height, and
     the page does not scroll. Those are the three whose violation moved 25 elements 156px, and
     they are the three this panel's shape controls.

     WHAT IS DELIBERATELY NOT ASSERTED IS A SIBLING'S OWN OFFSET, and that is a measurement
     rather than a shrug. The first version of this case compared `.runs-body`'s viewport `y`
     and saw a stable -4px — with the panel's height unchanged, the page height unchanged and
     the scroll unchanged, all three verified in the same assertion. The run list beside it
     re-reads on its own tick, so a sibling's top moves for reasons that are not this press,
     and a floor that fails on that is a floor people delete. Measured in a real browser at
     1440 and 1280 against the real server: 0 elements moved anywhere, page height unchanged.
     `cursor.spec.ts` holds the CSS half of this floor, which is the part a fixture cannot
     drift out from under. */
  const panelHeight = () =>
    page.evaluate(() => Math.round(document.querySelector('.claims')?.getBoundingClientRect().height ?? -1))
  const pageShape = () =>
    page.evaluate(() => ({ height: document.documentElement.scrollHeight, scroll: window.scrollY }))
  const rowCount = () => page.locator('.claims-row').count()

  /* SAMPLED ONLY ONCE THE PAGE HAS STOPPED SETTLING, and that is not a sleep — it is a wait
     on a condition (D136). `open()` returns as soon as the panel is visible, and the run list
     beside it is still finishing its own first paint: sampled immediately, the page measured
     1033px and had settled to 1029px by the time the release landed, so the case failed on
     4px that no press caused. This is the click-then-mutate race in its other direction —
     the BEFORE sample racing something that had not finished. */
  const settled = async () => {
    let last = -1
    for (let i = 0; i < 40; i += 1) {
      const now = await page.evaluate(() => document.documentElement.scrollHeight)
      if (now === last) return now
      last = now
      await page.waitForTimeout(50)
    }
    return last
  }
  await settled()
  /* THE CONTROL IS BROUGHT INTO VIEW BEFORE THE BEFORE-SAMPLE, because `click()` scrolls it
     into view ITSELF — measured at 309px of scroll, attributed to the press by a case that
     sampled first and clicked second. That is the test's own mechanics, not the panel's, and
     a floor that cannot tell them apart is measuring Playwright. */
  await expect(panel.getByRole('button', { name: /^Unlock 3 cards/i }), 'the control does not say Unlock').toBeVisible()
  await panel.getByRole('button', { name: /^Unlock 3 cards/i }).scrollIntoViewIfNeeded()
  await settled()

  /* IT ASKS FIRST, because a release can buy the same cards again. One press writes nothing, and
     Cancel writes nothing. */
  const releases = () => wire.filter((call) => call.path.endsWith('/release'))
  const ask = page.getByRole('alertdialog')
  await panel.getByRole('button', { name: /^Unlock 3 cards/i }).click()
  await expect(ask, 'Release acts on one click with no question').toBeVisible()
  expect(releases(), 'the release was sent before the person answered').toHaveLength(0)
  await expect(ask, 'the question does not say the cards can be bought again').toContainText(/again/i)
  await expect(ask, 'the question does not say that it can cost money').toContainText(
    /\b(pay|paid|bill|billed|cost|costs|buy|buys|bought|money)\b/i,
  )
  await expect(ask).not.toContainText(/\bsafe\b/i)
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  expect(releases(), 'Cancel sent the release').toHaveLength(0)
  await settled()

  const beforePanel = await panelHeight()
  const beforeShape = await pageShape()
  const beforeRows = await rowCount()

  await panel.getByRole('button', { name: /^Unlock 3 cards/i }).click()
  await ask.getByRole('button', { name: /^Unlock/ }).click()
  await expect(ask).toHaveCount(0)

  /* THE CONTROL BECOMES ITS OWN RESULT, IN THE SLOT IT STOOD IN (D57). */
  await expect(panel.getByText('Unlocked 3 cards')).toBeVisible()
  await expect.soft(panel.locator('.bn-notice'), 'the notice still says the unlocked cards stay locked').not.toContainText(
    /stays? (held|locked)|Anthropic console/i,
  )

  expect({
    panel: await panelHeight(),
    shape: await pageShape(),
    rows: await rowCount(),
  }).toEqual({ panel: beforePanel, shape: beforeShape, rows: beforeRows })

  /* THE HEADLINE COUNTS WHAT IS STILL HELD, never the rows on screen — a row kept for its
     receipt is holding nothing, and counting it would overstate what is held at the one moment
     the operator is watching it fall. */
  await expect(panel).toContainText(/14 cards locked by 1 send/i)

  const release = wire.filter((call) => call.path.endsWith('/release'))
  expect(release).toHaveLength(1)
  /* THE RECEIPT IS IN THE PATH and the confirm is in the body: the route refuses without it,
     because releasing a claim whose holder is still submitting is the second invoice. */
  expect(release.map((call) => [call.path, call.body])).toEqual([
    ['/pipeline/submissions/sub-dead-1/release', { confirm: true }],
  ])

  /* A SECOND ENTER CLOSES NOTHING. The Release button that asked is gone, so the focus goes back to the Runs sheet that
     holds the panel, and never to its Close. */
  const sheet = page.locator('.review-runs-sheet')
  const close = sheet.getByRole('button', { name: 'Close', exact: true })
  await expect(close).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body), 'the focus went nowhere').toBe(true)
  await expect.soft(close, 'after the release the focus stands on the Runs sheet’s Close').not.toBeFocused()
  await page.keyboard.press('Enter')
  await afterPaint(page)
  await expect(page.locator('.review-runs-sheet:not([data-leaving])'), 'a second Enter after the release closed the Runs sheet').toHaveCount(1)
})

/* THE OFFLINE BANNER LIES FOR UP TO FIFTEEN SECONDS, AND THE FIX IS NOT IN THE BANNER (D207).
 *
 * `useServerPresence` used to learn the server was gone ONLY from its own `GET /status` —
 * on mount, on a 15s interval, on window focus. Every other request in the app could fail
 * without touching that state, so the shell went on showing no banner while a poll
 * elsewhere on the very same screen was failing outright. This is the six-second case from
 * one instance: the run detail poll fails while `/status` keeps answering, and the banner must
 * appear within ONE REQUEST rather than wait out the interval.
 *
 * RED, BEFORE THE FIX: the banner never appeared, because nothing but `/status` could tell the shell the server had gone, and the fake
 * clock had advanced only 4.5s of the 15s the shell was willing to wait. */
test('a failed poll elsewhere flips the offline banner before the next status check', async ({ page }) => {
  await page.clock.install()
  await open(page, { live: true })
  await openRun(page)
  await expect(page.locator('.bn-banner[role="alert"]')).toHaveCount(0)

  /* Overrides the routes `open()` and `sealEveryTest()` registered — Playwright matches the
     LAST route added, so these win for every request from here on. BOTH have to go dark:
     the detail poll, which is the ordinary request that is actually failing, and `/status`,
     because `server.ts:request()` probes it on any fetch failure to tell "this address is
     refused" apart from "the server is gone" (D43) — a `/status` that still answered would
     correctly read as the FORMER, not the latter, and this case is about the latter. */
  await page.route(/\/pipeline\/runs\/[^/]+$/, (route) => route.abort('addressunreachable'))
  await page.route(/\/status$/, (route) => route.abort('addressunreachable'))

  // The detail poll's own cadence (`RunPanel.tsx`'s `POLL_MS`) — well under the 15s the
  // shell's own `/status` interval waits before it would notice on its own.
  await page.clock.fastForward(4500)

  await expect(page.locator('.bn-banner[role="alert"]')).toBeVisible()

  /* Bring `/status` back before the case ends — `sealEveryTest`'s own teardown refuses a
     screen left showing the offline banner, which is the correct floor for every OTHER case
     in this file and would otherwise turn this one legitimate reproduction into a permanent
     red. The interval this restores is the shell's own 15s poll, which the fix does not
     touch and does not need to for the assertion above to have already held. */
  await page.route(/\/status$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        captures_root: 'captures',
        store: 'inventory/store.sqlite',
        store_exists: true,
        cards: 0,
        states: {},
        queues: { review: 0, parked: 0 },
        next_index: {},
      }),
    }),
  )
  await page.clock.fastForward(15500)
  await expect(page.locator('.bn-banner[role="alert"]')).toHaveCount(0)
})

// ------------------------------------------------------------------------- D145's rescue

/* THE REPAIR, REACHED FROM THE ROW IT STRANDS (D210). `box_former` is the same
 * flag `runBoxLabel` already draws `Box 1 (deleted)` off — this asserts the control that sits
 * beside that label, and the sheet it opens.
 *
 * NO RAW MACHINE TEXT ANYWHERE IN THIS FILE'S ASSERTIONS, on the owner's 2026-09-13 ruling:
 * `rescueRun`'s response carries no `console` field, and every sentence the sheet draws is
 * asserted by its OWN words, never by a substring of a stub's `log`/`reason` value.
 */

/** A request that fails: `lost` is a reply that never arrives, a number is the server's error status. */
type Fault = { readonly fault: 'lost' | number }

async function answerFault(route: Route, { fault }: Fault): Promise<void> {
  if (fault === 'lost') return route.abort('connectionreset')
  await route.fulfill({
    status: fault,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: fault < 500 ? 'run_busy' : 'internal', message: 'The server said no.' } }),
  })
}

async function rescueStub(page: Page, wire: Wire[], answers: unknown[], holdWrite?: Promise<void>): Promise<void> {
  let call = 0
  await page.route(/\/pipeline\/runs\/[^/]+\/rescue$/, async (route) => {
    const body = route.request().postDataJSON()
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body })
    const answer = answers[Math.min(call, answers.length - 1)]
    call += 1
    if (holdWrite !== undefined && (body as { write?: boolean }).write === true) await holdWrite
    if (typeof answer === 'object' && answer !== null && 'fault' in answer) return answerFault(route, answer as Fault)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })
}

/** What a free check of the deleted drawer's run answers when two of its cards are in Box 3. */
const RESCUE_CHECK = {
  ok: true,
  exit_code: 0,
  wrote: false,
  run: '2026-08-24-box9-01',
  reason: null,
  counts: { records: 2, rebound: 2, not_on_shelf: 0, ambiguous: 0 },
  destination: { box: 3, box_name: 'RB Epics' },
  already_rescued: null,
  new_run: null,
  log: '2026-08-24-box9-01/logs/rescue-20260913-000000.log',
}

/* WHAT THE SHEET SAYS AFTER A WRITE THAT FAILED. A refusal wrote nothing. A lost reply or a 500 may have
   written, so the sheet does not say that nothing was, and a second press finds the run. */
for (const failed of [
  { how: 'a lost reply', fault: 'lost' as const, mayHaveWritten: true },
  { how: 'a 500', fault: 500, mayHaveWritten: true },
  { how: 'a 409', fault: 409, mayHaveWritten: false },
  { how: 'a command that stopped with no reason', answer: { ...RESCUE_CHECK, ok: false, exit_code: 1, reason: null }, mayHaveWritten: true },
]) {
  test(`rebind: after ${failed.how}, the notice says only what is known about the write`, async ({ page }) => {
    const wire: Wire[] = []
    await open(page, { detail: { box_former: true, box_bid: 1 } })
    const second = 'answer' in failed ? failed.answer : { fault: failed.fault }
    await rescueStub(page, wire, [RESCUE_CHECK, second, { ...RESCUE_CHECK, already_rescued: 'box3-rescue-01' }])
    await openRun(page)
    await page.getByRole('button', { name: 'Rebind' }).click()

    const sheet = page.locator('.rescue-sheet')
    const rebind = sheet.getByRole('button', { name: 'Rebind these cards' })
    await rebind.click()
    const notice = sheet.locator('.bn-notice')
    if (!failed.mayHaveWritten) {
      await expect(notice, 'a refused write is not said to have written nothing').toContainText(
        'The rebind did not run, and nothing was written',
      )
      return
    }
    await expect(notice).toBeVisible()
    await expect.soft(notice, 'a write with no answer is said to have written nothing').not.toContainText('nothing was written')
    await expect.soft(notice, 'a write that may have landed is said not to have run').not.toContainText('did not run')
    await expect.soft(notice).toContainText('The store did not confirm the rebind')
    if ('answer' in failed) await expect.soft(notice).toContainText('Look for a new run in the list before you press Rebind these cards again.')
    await rebind.click()
    await expect(sheet.getByText(/Already rebound —/), 'the second press does not find the run that was written').toBeVisible()
  })
}

/* The free check writes nothing and knows nothing of an earlier rebind, which may have landed. */
for (const check of [
  { how: 'fails', answer: { fault: 500 }, says: 'The check did not run' },
  { how: 'stops with no reason', answer: { ...RESCUE_CHECK, ok: false, exit_code: 1, reason: null }, says: 'The check did not finish' },
]) {
  test(`rebind: a check that ${check.how} speaks of the check, and nothing about a rebind`, async ({ page }) => {
    const wire: Wire[] = []
    await open(page, { detail: { box_former: true, box_bid: 1 } })
    await rescueStub(page, wire, [check.answer])
    await openRun(page)
    await page.getByRole('button', { name: 'Rebind' }).click()

    const notice = page.locator('.rescue-sheet .bn-notice')
    await expect(notice).toBeVisible()
    await expect.soft(notice, 'a failed check speaks of a rebind that did not run').not.toContainText(/rebind did not run|nothing was written/i)
    await expect(notice).toContainText(check.says)
  })
}

/* THE SAME FOR A RELEASE: only a refusal says that the claim was not released. */
for (const failed of [
  { how: 'a lost reply', fault: 'lost' as const, mayHaveReleased: true },
  { how: 'a 500', fault: 500, mayHaveReleased: true },
  { how: 'a 409', fault: 409, mayHaveReleased: false },
  { how: 'a lost reply over a run that names no box', fault: 'lost' as const, mayHaveReleased: true, run: runRow({ box: null, box_name: null, scope: null }) },
]) {
  test(`release: after ${failed.how}, the toast says only what is known about the claim`, async ({ page }) => {
    /* A claim with no run, or whose run names no box, has no box to be called by: the message names it by the card
       count and the start time. */
    await open(page, {
      claims: [claimRow({ holder_alive: false, cards: 3, run: failed.run?.run ?? null })],
      runs: failed.run && [failed.run],
    })
    await page.route(/\/pipeline\/submissions\/[^/]+\/release$/, (route) => answerFault(route, { fault: failed.fault }))
    /* The run list is read before the press, so the message is worded from the run and not from its absence. */
    if (failed.run) await expect(page.locator('.claims-who'), 'the run of the claim was not read (control)').toContainText('No Box')
    await expect(page.locator('.claims').getByRole('button', { name: /^Unlock 3 cards/i }), 'the control does not say Unlock').toBeVisible()
    await page.locator('.claims').getByRole('button', { name: /^Unlock 3 cards/i }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: /^Unlock/ }).click()

    const said = page.locator('.bn-toast')
    if (!failed.mayHaveReleased) {
      await expect(said, 'a refused release is not said to be refused').toContainText(/was not unlocked/)
      return
    }
    await expect(said).toBeVisible()
    await expect.soft(said, 'a release with no answer is said not to have happened').not.toContainText(
      /was not (released|unlocked)|nothing was written/,
    )
    await expect(said).toContainText(/The store did not confirm the unlock/)
    const named = /[Tt]he send of 3 cards \(started [^)]+\)/
    await expect.soft(said, 'the message does not name the send as its row does').toContainText(named)
    await expect.soft(said, 'the message names a receipt the row never shows').not.toContainText('sub-')
    await expect.soft(said).toContainText(/If its row is gone, those cards are no longer locked\./)

    /* A SECOND PRESS MAY GET NO ANSWER TOO, and the press that is answered takes both messages away. */
    if (failed.fault === 'lost') {
      await page.locator('.claims').getByRole('button', { name: /^Unlock 3 cards/i }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: /^Unlock/ }).click()
      await expect(said.filter({ hasText: 'did not confirm the unlock' })).toHaveCount(2)
    }
    /* THE SECOND PRESS IS ANSWERED: released by it, or already released by the first. */
    const released = failed.fault === 'lost'
    await page.route(/\/pipeline\/submissions\/[^/]+\/release$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ receipt: 'sub-20260912T090000-aaaaaa', run: null, released, cards: released ? 3 : 0, claims: [] }),
      }),
    )
    await page.locator('.claims').getByRole('button', { name: /^Unlock 3 cards/i }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: /^Unlock/ }).click()
    const answered = said.filter({ hasText: released ? 'Unlocked 3 cards' : 'was already unlocked' })
    await expect.soft(answered, 'the answered press does not name the send').toContainText(named)
    /* A dismissed toast keeps its box, marked as leaving, while a newer one stands. */
    const standing = page.locator('.bn-toast:not([data-leaving])').filter({ hasText: 'did not confirm the unlock' })
    await expect(standing, 'the old message stays beside the answer').toHaveCount(0)
  })
}

for (const none of [
  { name: 'a drawer on the shelf', detail: { box_former: false } },
  { name: 'a deleted drawer it still follows', detail: { box_former: true, followed: true } },
]) {
  test(`the rebind control appears only on a run over a deleted drawer, not on ${none.name}`, async ({ page }) => {
    await open(page, { detail: none.detail })
    await openRun(page)
    await expect(page.locator('.runs-step').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Rebind' })).toHaveCount(0)
  })
}

/* On a switch from an open run, the next run's row stands in until its own answer lands, and only that answer says
   `followed`. */
test('rebind cannot be pressed before the run has answered', async ({ page }) => {
  const shelf = runRow()
  const gone = runRow({ run: '2026-08-22-box1-03', box_former: true })
  await open(page, { runs: [shelf, gone] })
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/pipeline\/runs\/[^/]+$/, async (route) => {
    const followed = route.request().url().endsWith(gone.run)
    if (followed) await held
    const run = followed ? { ...gone, followed: true } : shelf
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...run, console: '', files: [], manifest: {} }) })
  })
  await page.locator(`.run-row[title="${shelf.run}"]`).click()
  await expect(page.locator('.runs-detail-panel:not([data-loading])')).toBeVisible()
  await page.locator(`.run-row[title="${gone.run}"]`).click()
  const rebind = page.getByRole('button', { name: 'Rebind' })
  await expect(rebind, 'Rebind is open while only the row stands in').toBeDisabled()
  release()
  await expect(rebind, 'a followed run keeps its Rebind').toHaveCount(0)
})

test('rebind: the sheet previews on open, and Apply is absent until it answers', async ({ page }) => {
  const wire: Wire[] = []
  await open(page, { detail: { box_former: true, box_bid: 1 } })
  await rescueStub(page, wire, [
    {
      ok: true,
      exit_code: 0,
      wrote: false,
      run: '2026-08-24-box9-01',
      reason: null,
      counts: { records: 2, rebound: 2, not_on_shelf: 0, ambiguous: 0 },
      destination: { box: 3, box_name: 'RB Epics' },
      already_rescued: null,
      new_run: null,
      log: '2026-08-24-box9-01/logs/rescue-20260913-000000.log',
    },
  ])
  await openRun(page)

  await page.getByRole('button', { name: 'Rebind' }).click()
  const sheet = page.locator('.rescue-sheet')
  await expect(sheet).toBeVisible()

  /* NO APPLY UNTIL THE PREVIEW HAS ANSWERED — the same rule `QueueRefresh`'s `applyable`
     encodes, asserted here rather than assumed because a sheet that opens with the write
     button already drawn is one press from spending nothing on a stale reading. */
  await expect(sheet.getByRole('button', { name: 'Rebind these cards' })).toBeVisible()
  await expect(sheet).toContainText('RB Epics')
  await expect(sheet).toContainText('2')

  /* NOTHING ON SCREEN NAMES A COMMAND, A PATH OR A DECISION NUMBER (D196/no mechanism on
     screen) — the owner's 2026-09-13 ruling widened to this sheet specifically. */
  const text = (await sheet.innerText()).toLowerCase()
  expect(text).not.toContain('banchi')
  expect(text).not.toContain('d165')
  expect(text).not.toContain('/logs/')

  expect(wire.filter((call) => call.path.endsWith('/rescue'))).toHaveLength(1)
})

test('rebind: the write lands a receipt with a way back to the new run, never console', async ({ page }) => {
  const wire: Wire[] = []
  let answer = () => {}
  const held = new Promise<void>((done) => {
    answer = done
  })
  await open(page, { detail: { box_former: true, box_bid: 1 } })
  await rescueStub(
    page,
    wire,
    [
      {
        ok: true,
        exit_code: 0,
        wrote: false,
        run: '2026-08-24-box9-01',
        reason: null,
        counts: { records: 2, rebound: 2, not_on_shelf: 0, ambiguous: 0 },
        destination: { box: 3, box_name: 'RB Epics' },
        already_rescued: null,
        new_run: null,
        log: '2026-08-24-box9-01/logs/rescue-20260913-000000.log',
      },
      {
        ok: true,
        exit_code: 0,
        wrote: true,
        run: '2026-08-24-box9-01',
        reason: null,
        counts: { records: 2, rebound: 2, not_on_shelf: 0, ambiguous: 0 },
        destination: { box: 3, box_name: 'RB Epics' },
        already_rescued: null,
        new_run: 'box3-rescue-01',
        log: '2026-08-24-box9-01/logs/rescue-20260913-000000.log',
      },
    ],
    held,
  )
  await openRun(page)
  await page.getByRole('button', { name: 'Rebind' }).click()

  const sheet = page.locator('.rescue-sheet')
  const rebind = sheet.getByRole('button', { name: 'Rebind these cards' })
  const sentWrites = () =>
    wire.filter((call) => call.path.endsWith('/rescue') && (call.body as { write?: boolean }).write === true)
  await rebind.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => sentWrites().length, 'the first Enter sends the write').toBe(1)
  await expect(rebind, 'the button keeps the focus while the write is out').toBeFocused()
  /* THE SECOND ENTER, with the first write still unanswered. */
  await page.keyboard.press('Enter')
  answer()
  await expect(sheet.getByText(/rebound into/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Open the new run' })).toBeVisible()
  expect(sentWrites(), 'a second Enter while the write is out sends no second write').toHaveLength(1)

  const writes = wire.filter((call) => call.path.endsWith('/rescue'))
  expect(writes.map((call) => call.body)).toEqual([{ write: false }, { write: true }])
})

// ---------------------------------------------------- the match runs by itself (Q4)

const matchPosts = (wire: Wire[]) => wire.filter((call) => call.method === 'POST' && call.path.endsWith('/match'))

test('a finished reading is matched with nobody pressing anything, and one slow match holds no other', async ({ page }) => {
  /* THE DEFAULT RUN HAS READ ITS CARDS AND WAITS FOR ITS MATCH: collected, not joined. The owner's
     ruling (flow interview, Q4) is that this step runs by itself, so arriving is the cue. */
  let asked = 0
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  const wire = await open(page, {
    runs: [runRow(), runRow({ run: '2026-09-02-box9-01' })],
    /* The first match does not answer until the case ends. */
    match: async () => {
      asked += 1
      if (asked === 1) await held
      return { ran: true, ok: true, summary: runRow({ phase: 'emit' }) }
    },
  })
  await expect.poll(() => matchPosts(wire).length).toBeGreaterThan(0)
  expect(matchPosts(wire)[0]?.body).toEqual({})
  await expect(page.locator('.run-row').first()).toContainText('Matching')
  await expect.poll(() => matchPosts(wire).length, 'the second run waits for the first match to answer').toBe(2)
  release()
})

test('a Try again answered that the match is already going says so, and never Matched', async ({ page }) => {
  const { wire } = await openStoppedMatch(page, { match: () => ({ ran: false, reason: 'running', summary: runRow() }) })
  await page.locator('.run-match-problem').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length, 'the Try again reached the server').toBe(1)
  /* Each element on its own: the text of `body` glues neighbors together, and a word boundary is lost. */
  await expect(
    page.getByText(/\balready\b[^.]*\b(match|matching|matched|going|running|under way)\b|\bmatch(ing)?\b[^.]*\balready\b|still (being )?match/i).first(),
    'nothing says a match is already going',
  ).toBeVisible()
  await expect(page.getByText('Matched', { exact: true }), 'a match that is still going is called Matched').toHaveCount(0)
})

for (const at of [
  { read: 'finished', over: {} },
  { read: 'still open', over: { phase: 'identify', collected: false, batch_ids: ['msgbatch_a'], counts: { cards_read: 1, cards_out: 1 }, usage: {} } },
]) {
test(`a match that stopped is the run's next step, with one door, and is not asked again by itself, its read ${at.read}`, async ({
  page,
}) => {
  const problem = {
    code: 'export_needs_set_hint',
    message: 'Every Pokémon card in a run has to name its set, and 3 of 40 do not.',
    step: 'fetch',
  }
  const wire = await open(page, {
    runs: [runRow({ ...at.over, match_problem: problem })],
    detail: { ...at.over, match_problem: problem },
    match: () => ({ ran: true, ok: true, summary: runRow({ phase: 'emit' }) }),
  })
  /* THE PILL SAYS WHAT IS IN THE WAY, in two words. An open read's pill counts its cards instead. */
  if (at.read === 'finished') await expect(page.locator('.run-row').first()).toContainText('Needs sets')
  await openRun(page)
  if (at.read !== 'finished') await identifyStep(page)
  const notice = page.locator('.run-match-problem')
  await expect(notice).toContainText('Some cards need a set before they can be matched.')
  /* A PROBLEM THAT STANDS IS NOT ASKED AGAIN WITHOUT A PRESS: TCGplayer is asked nothing. */
  expect(matchPosts(wire)).toHaveLength(0)
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length).toBe(1)
  expect(matchPosts(wire)[0]?.body).toEqual({ retry: true })
})
}

test('the sign-in choice on a stopped match starts its presses at the notice edge at 1440', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const problem = { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch' }
  const profiles = [
    { label: 'Work (Profile 4)', folder: 'Profile 4' },
    { label: 'Work (Profile 5)', folder: 'Profile 5' },
  ]
  await open(page, { runs: [runRow({ match_problem: problem })], detail: { match_problem: problem } })
  await page.route(/\/session\/save$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'needs_profile', message: 'Choose the Chrome profile of the store.', data: { state: 'profiles', profiles } } }),
    }),
  )
  await openRun(page)
  const notice = page.locator('.run-match-problem')
  await notice.getByRole('button', { name: /Use Chrome.s Sign-in/i }).click()
  await expect(notice.getByRole('group', { name: 'Chrome profile' }), 'control: the choice is drawn').toBeVisible()
  await expectPressesReach(
    page,
    notice,
    [...profiles.map((one) => one.label), 'Use Chrome’s Sign-in', 'Use a Copied Header'],
    'the stopped match at 1440',
  )
  const icon = (await notice.locator('> .bn-icon').boundingBox())!
  const first = (await notice.getByRole('button', { name: profiles[0]!.label, exact: true }).boundingBox())!
  expect.soft(Math.round(first.x - icon.x), 'the first press starts under the icon, with no indent (px past it)').toBe(0)
})

test('a Try again on a stopped match counts as a match that is out, on Home too', async ({ page }) => {
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  /* Home's own reads; `open` registers after it, so the run routes stay this file's. */
  await stubStore(page)
  const { wire } = await openStoppedMatch(page, {
    match: async () => {
      await held
      return { ran: true, ok: true, summary: runRow({ phase: 'emit' }) }
    },
  })
  await page.locator('.run-match-problem').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length, 'the Try again reached the server').toBe(1)
  await page.evaluate(() => (window.location.hash = '#/'))
  const note = page.locator('a.home-stage[href="#/pricing"] .home-stage-note')
  await expect(note, 'Home does not count the Try again as a match that is out').toHaveText('matching cards…')
  release()
  await expect(note).not.toHaveText('matching cards…')
})

/* ---------------------------------------- the open run after Try again on a stopped match

   `retryMatch` in `RunPanel.tsx` reads the open run and the list only after `matchRun(run, true)` answers. A Try again the
   server fails with a 5xx, or refuses, throws before either read, so the screen keeps the problem it drew before the press.
   Each case counts the GETs of the open run's own path sent after the POST of `/match`. The detail poll is not counted from
   before the press: it runs on a 20s timer, and the snapshot is taken once the problem is on screen, so its first read is behind it. */

const STOPPED_MATCH = {
  code: 'export_needs_set_hint',
  message: 'Every Pokémon card in a run has to name its set, and 3 of 40 do not.',
  step: 'fetch',
}

/** Opens a run whose match stopped, and returns the wire and the count of its detail reads taken with the problem on screen. */
async function openStoppedMatch(page: Page, options: Parameters<typeof open>[1] = {}) {
  const wire = await open(page, {
    runs: [runRow({ match_problem: STOPPED_MATCH })],
    detail: { match_problem: STOPPED_MATCH },
    ...options,
  })
  await openRun(page)
  await expect(page.locator('.run-match-problem')).toBeVisible()
  const detailReads = countRunDetailReads(page)
  return { wire, detailReads, before: detailReads() }
}

test('a Try again on a stopped match that the server fails with a 5xx re-reads the open run', async ({ page }) => {
  const { wire, detailReads, before } = await openStoppedMatch(page, { matchFailure: { status: 503, code: 'store_unavailable' } })
  await page.locator('.run-match-problem').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length, 'the Try again reached the server').toBe(1)
  await expect.poll(detailReads, {
    message: 'the Try again on a stopped match that failed with a 5xx is followed by a read of the open run: no GET /pipeline/runs/<run> reached the server after it',
  }).toBeGreaterThan(before)
})

test('a refused Try again on a stopped match re-reads the open run', async ({ page }) => {
  const { wire, detailReads, before } = await openStoppedMatch(page, { matchFailure: { status: 409, code: 'run_busy' } })
  await page.locator('.run-match-problem').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length, 'the Try again reached the server').toBe(1)
  await expect.poll(detailReads, {
    message: 'the refused Try again on a stopped match is followed by a read of the open run: no GET /pipeline/runs/<run> reached the server after it',
  }).toBeGreaterThan(before)
})

test('a Try again on a stopped match that succeeds re-reads the open run', async ({ page }) => {
  const { wire, detailReads, before } = await openStoppedMatch(page, {
    match: () => ({ ran: true, ok: true, summary: runRow({ phase: 'emit' }) }),
  })
  await page.locator('.run-match-problem').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length, 'the Try again reached the server').toBe(1)
  await expect.poll(detailReads, { message: 'a successful Try again on a stopped match is followed by a read of the open run' }).toBeGreaterThan(before)
})

test('a Try again that the server refuses is said on a run whose read is still open', async ({ page }) => {
  const open_ = { phase: 'identify', collected: false, match_problem: STOPPED_MATCH, counts: { cards_read: 1, cards_out: 1 } }
  await open(page, { runs: [runRow(open_)], detail: open_, matchFailure: { status: 409, code: 'run_busy' } })
  await openRun(page)
  const step = await identifyStep(page)
  await step.locator('.run-match-problem').getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.runs-detail-panel').getByText('The server said no.').filter({ visible: true }).first()).toBeVisible()
})

/* The route's answer while the first press still holds the run's match lock. */
test('Try again pressed twice on a match already going leaves one toast', async ({ page }) => {
  const { wire } = await openStoppedMatch(page, {
    match: () => ({ ran: false, reason: 'running', summary: runRow({ match_problem: STOPPED_MATCH }) }),
  })
  const again = page.locator('.run-match-problem').getByRole('button', { name: 'Try again' })
  const said = page.locator('.bn-toast', { hasText: 'already being matched' })
  await again.click()
  await expect(said).toHaveCount(1)
  await again.click()
  await expect.poll(() => matchPosts(wire).length, 'both presses reached the server').toBe(2)
  await expect(again, 'the second answer has landed').toBeEnabled()
  await afterPaint(page)
  /* A cap well under the toast's life, so two copies that leave together never pass as one on their way out. */
  await expect(said, 'the same toast stands twice').toHaveCount(1, { timeout: 1500 })
})

test('a run opened from far down the list shows its head without a scroll', async ({ page }) => {
  const runs = Array.from({ length: 40 }, (_, i) => runRow({ run: `2026-08-24-box9-${String(i + 1).padStart(2, '0')}` }))
  await open(page, { runs })
  const last = runs[runs.length - 1]!
  await answerRuns(page, { [last.run]: detailOf(last) }, () => undefined)
  await page.locator(`.run-row[title="${last.run}"]`).click()
  await expectLive(page, 'Box 9')
  await expect(page.locator('.runs-detail-h'), 'the run opened out of view').toBeInViewport()
})

const BATCH_ID = 'msgbatch_01PlainView'
for (const at of [
  { run: 'collected', fields: { batch_ids: [BATCH_ID] } },
  { run: 'still waiting for its answers', fields: { ...CUT_OFF, batch_ids: [BATCH_ID], answers_pending: true, collectable: true } },
  { run: 'that printed no log', fields: { batch_ids: [BATCH_ID], console: '' } },
]) {
  test(`the batch id of a run ${at.run} is out of plain view and still reachable`, async ({ page }) => {
    const fields = { console: 'THE PRINTED LOG', ...at.fields }
    await open(page, { runs: [runRow(at.fields)], detail: fields })
    await openRun(page)
    const step = await identifyStep(page)
    const id = step.getByText(BATCH_ID).filter({ visible: true })
    await expect(step.locator('.runs-step-body'), 'the step is open').toBeVisible()
    await expect(id, 'the batch id is in plain view').toHaveCount(0)
    /* One disclosure holds all the machine text, so the person knows which one to open for the id. */
    const said = step.locator('summary').filter({ hasText: 'What the server said' })
    await expect(said, 'the step does not have exactly one "What the server said"').toHaveCount(1)
    await said.click()
    await expect(id, 'the id can no longer be read and copied').toBeVisible()
    if (fields.console !== '') await expect(step.getByText(fields.console), 'the printed log is in the same disclosure').toBeVisible()
  })
}

/* One outage is one sentence. A press it refuses says it beside that press, also with the list's banner scrolled out of
 * view, and the banner is the copy that goes. It keeps its room, so no row of the list moves. */
for (const press of [
  { name: 'Preview', what: 'that gets no answer', route: /\/pipeline\/runs\/[^/]+\/join$/, drawn: '.runs-step .runs-trouble', said: 'once' },
  { name: 'Fetch from TCGplayer', what: 'that gets no answer', route: /\/pipeline\/runs\/[^/]+\/export$/, drawn: '.runs-step .run-result-refused', said: 'once' },
  { name: 'Preview', what: 'refused for another reason', route: /\/pipeline\/runs\/[^/]+\/join$/, drawn: '.runs-step .runs-trouble', said: 'itself' },
]) {
  test(`with the server down, a ${press.name} ${press.what} is said ${press.said === 'once' ? 'once, beside the press' : 'beside the list banner'}`, async ({ page }) => {
    await page.clock.install()
    await setViewport(page, { width: 1440, height: 900 })
    await open(page)
    await openRun(page)
    const server = await restartable(page)
    server.meanwhile('down')
    await page.route(press.route, (route) =>
      press.said === 'once'
        ? route.abort('connectionrefused')
        : route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'run_busy', message: 'This run is busy with another step.' } }) }),
    )
    const listBanner = page.locator('.runs-master .runs-trouble')
    await page.clock.fastForward(21_000)
    await expect(listBanner, 'the list says the outage').toBeVisible()

    /* Room under the steps, as a long run has, so the press can stand at the top with the head of the list off the screen.
       The window stays tall, so no toast reaches the press and scrolls it. */
    await page.addStyleTag({ content: '.review-runs-sheet .bn-overlay-body > * { margin-bottom: 900px; }' })
    const button = page.getByRole('button', { name: press.name })
    await button.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await expect(listBanner, 'control: the list banner is scrolled out of view').not.toBeInViewport()
    const rowInList = () =>
      page.locator('.runs-master').evaluate((list) => list.querySelector('.run-row')!.getBoundingClientRect().top - list.getBoundingClientRect().top)
    const rowAt = await rowInList()

    const probe = () => button.evaluate((el) => {
      const box = (n: Element | null) => (n === null ? null : [Math.round(n.getBoundingClientRect().top), Math.round(n.getBoundingClientRect().bottom)])
      const s = el.closest('.bn-overlay-body')
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return JSON.stringify({ hit: hit === el || el.contains(hit) ? 'self' : hit?.className, body: box(s), button: box(el), list: box(document.querySelector('.runs-master .runs-trouble')), answer: box(document.querySelector('.runs-step .runs-trouble, .runs-step .run-result-refused')), top: s?.scrollTop, max: s === null ? null : s.scrollHeight - s.clientHeight, toasts: [...document.querySelectorAll('.bn-toast')].map((t) => [t.textContent, box(t)]), active: document.activeElement?.textContent?.slice(0, 30) })
    })
    const before = await probe()
    await page.evaluate(() => {
      const w = window as unknown as { seen: string[] }
      w.seen = []
      const say = (what: string) => {
        const s = document.querySelector('.review-runs-sheet .bn-overlay-body')
        w.seen.push(`${what}@${Math.round(performance.now())} top=${s?.scrollTop} max=${s === null ? '' : s.scrollHeight - s.clientHeight} steps=${document.querySelectorAll('.runs-step').length} open=${document.querySelectorAll('.runs-step-body').length} panel=${document.querySelector('.runs-detail-panel')?.getBoundingClientRect().height} loading=${document.querySelector('.runs-detail-panel')?.getAttribute('data-loading')} body=${document.querySelector('.runs-step-body')?.getBoundingClientRect().height}`)
      }
      document.addEventListener('scroll', () => say('scroll'), true)
      const into = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
        say(`into:${this.className}:${new Error().stack?.split('\n').slice(2, 4).join('|')}`)
        into.call(this, arg)
      }
      const to = Element.prototype.scrollTo
      Element.prototype.scrollTo = function (this: Element, ...args: unknown[]) {
        say(`to:${this.className}`)
        ;(to as (...a: unknown[]) => void).apply(this, args)
      } as typeof to
      const focus = HTMLElement.prototype.focus
      HTMLElement.prototype.focus = function (this: HTMLElement, o?: FocusOptions) {
        say(`focus:${this.className}:${o?.preventScroll}`)
        focus.call(this, o)
      }
      new MutationObserver(() => say('dom')).observe(document.querySelector('.runs-detail')!, { childList: true, subtree: true })
      say('armed')
    })
    await button.evaluate((el) => (el as HTMLButtonElement).click())
    const inStep = page.locator(press.drawn)
    await expect(inStep).toHaveCount(1)
    await page.waitForTimeout(2500)
    expect(before + ' AFTER ' + (await probe()) + ' SEEN ' + (await page.evaluate(() => (window as unknown as { seen: string[] }).seen.join(' ; ')))).toBe('')
    await expect(inStep, 'the step holds its refusal').toHaveCount(1)
    await expect(inStep, 'the press shows no answer beside it').toBeVisible()
    await expect(inStep, 'the answer is out of view').toBeInViewport()
    if (press.said === 'itself') {
      await expect(listBanner, 'the list stopped saying its own sentence').toBeVisible()
    } else {
      await expect(listBanner, 'one sentence is on screen twice').toBeHidden()
      expect(await rowInList(), 'the banner left no room, so the rows of the list moved').toBe(rowAt)

      /* Under 700px of sheet the open run covers the list, so the step's copy is the only one there. */
      const narrow = await page.addStyleTag({ content: '.review-runs-sheet { width: 640px !important; }' })
      await expect(listBanner).toBeHidden()
      await expect(inStep, 'a run that covers the list does not say what became of the press').toBeVisible()
      await narrow.evaluate((style) => (style as unknown as Element).remove())

      /* A fetch's answer has no Dismiss of its own. */
      if (press.name === 'Preview') {
        await inStep.getByRole('button', { name: 'Dismiss' }).click()
        await expect(inStep).toHaveCount(0)
        await expect(listBanner, 'dismissing the sentence left its copy on the list').toHaveCount(0)
      }
    }

    /* The server is back before the case ends, so the shell's own offline banner is gone too. */
    server.meanwhile('up')
    await page.clock.fastForward(21_000)
  })
}

/* `POST .../export` when TCGplayer cannot be reached: `server/tcg_export.py`'s own refusal. */
/* The match step says once that TCGplayer did not answer, with one next step, however many of its asks failed. */
for (const at of [
  { under: '', match: false, sets: false, step: /press Fetch from TCGplayer/ },
  { under: ' under a stopped match', match: true, sets: true, step: /press Try again/ },
  { under: ' under a set check that got no answer', match: false, sets: true, step: /press Fetch from TCGplayer/ },
]) {
  test(`a fetch that cannot reach TCGplayer keeps the network error behind What the server said${at.under}`, async ({ page }) => {
    const raw = 'Could not reach store.tcgplayer.com: [Errno 8] nodename nor servname provided, or not known.'
    const stopped = at.match ? { match_problem: { code: 'tcg_unreachable', message: raw, step: 'fetch' } } : {}
    const wire = await open(page, { runs: [runRow(stopped)], detail: stopped })
    if (at.sets) {
      await page.route(/\/pipeline\/runs\/[^/]+\/scope/, (route) =>
        route.fulfill({ json: { run: '2026-08-24-box9-01', games: [], scopes: ['category', 'sets'], asked: null, reason: 'tcg_unreachable', message: raw } }),
      )
    }
    await routeFetch(page, wire, { status: 502, body: { error: { code: 'tcg_unreachable', message: raw } } })
    const scoped = page.waitForResponse(/\/pipeline\/runs\/[^/]+\/scope/)
    await openRun(page)
    await scoped
    const panel = page.locator('.runs-detail-panel')
    const outage = panel.getByText(/TCGplayer (could not be reached|did not answer)/i).filter({ visible: true })
    if (at.sets) await expect(outage, 'before any press, the outage is not said exactly once').toHaveCount(1)
    await fetchButton(page).click()
    const refused = panel.locator('.run-result-refused')
    await expect(refused, 'the refusal is drawn').toContainText(/the export was not fetched/i)
    await expect(panel.getByText(raw).filter({ visible: true }), 'the network error is in plain view').toHaveCount(0)
    await expect(outage, 'the step does not say the outage exactly once').toHaveCount(1)
    const next = panel.getByText(/Check the connection, then press/).filter({ visible: true })
    await expect(next, 'the step does not give exactly one next step').toHaveCount(1)
    await expect(next).toContainText(at.step)
    await expectRawBehindFold(page, '.runs-detail-panel', raw)
  })
}

/* ---------------------------------------- the runs list after the composer's Start

   `doStart` in `RunsComposer.tsx` hands the started run to the screen only when `startRun` answers. A Start the server fails
   with a 5xx, or refuses, throws first, so the list keeps the runs it drew before the press. Each failure case asserts that a
   GET of the list (`/pipeline/runs`) was sent after the confirmed POST of `/pipeline/identify`. The preflight is another path
   (`/pipeline/preflight`), so the first POST of identify is the Start. The list's own poll can land anywhere, so the order is
   what is asserted, never a count. */

test('a Start from the composer that the server fails with a 5xx re-reads the runs list', async ({ page }) => {
  const wire = await open(page, { startFailure: { status: 503, code: 'store_unavailable' } })
  const sent = recordSent(page)
  await atReading(page)
  const quoted = page.waitForResponse(/\/pipeline\/preflight$/)
  await checkCost(page)
  const quote = (await (await quoted).json()) as Record<string, unknown>
  await page.locator('.run-button-money').click()
  await expect.poll(() => wire.filter((row) => row.path === '/pipeline/identify' && (row.body as { confirm?: unknown }).confirm === true).length, {
    message: 'the Start reached the server',
  }).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pipeline/identify', '/pipeline/runs'), {
    message: 'the Start that failed with a 5xx is followed by a read of the runs list: no GET /pipeline/runs reached the server after it',
  }).toBe(true)

  /* The reply was lost, so the screen does not say that nothing was paid for, and the way on is a new check. */
  const composer = page.locator('.runs-composer')
  await expect(composer.getByText('The cards may have been sent and billed.').filter({ visible: true })).toHaveCount(1)
  const claimed = {
    cards: 3,
    receipts: ['sub-7f3a'],
    runs: ['2026-08-24-box9-01'],
    sentence: 'Run 2026-08-24-box9-01 is already paying to read 3 of these cards',
  }
  await page.route(/\/pipeline\/preflight$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quote, claimed }) }),
  )
  await composer.getByRole('button', { name: 'Check Cost Again' }).click()
  await expect(page.locator('.run-quote')).toContainText('3 cards already being paid for')
})

test('a refused Start from the composer re-reads the runs list', async ({ page }) => {
  const wire = await open(page, { startFailure: { status: 409, code: 'quote_moved' } })
  const sent = recordSent(page)
  await atReading(page)
  await checkCost(page)
  await page.locator('.run-button-money').click()
  await expect.poll(() => wire.filter((row) => row.path === '/pipeline/identify' && (row.body as { confirm?: unknown }).confirm === true).length, {
    message: 'the Start reached the server',
  }).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pipeline/identify', '/pipeline/runs'), {
    message: 'the refused Start is followed by a read of the runs list: no GET /pipeline/runs reached the server after it',
  }).toBe(true)
})

test('a Start from the composer that succeeds re-reads the runs list', async ({ page }) => {
  const wire = await open(page)
  const sent = recordSent(page)
  await atReading(page)
  await checkCost(page)
  await page.locator('.run-button-money').click()
  await expect.poll(() => wire.filter((row) => row.path === '/pipeline/identify' && (row.body as { confirm?: unknown }).confirm === true).length, {
    message: 'the Start reached the server',
  }).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pipeline/identify', '/pipeline/runs'), {
    message: 'a Start that succeeds is followed by a read of the runs list',
  }).toBe(true)
})

test('rebind: a refusal draws a sentence, never the CLI reason code', async ({ page }) => {
  const wire: Wire[] = []
  await open(page, { detail: { box_former: true, box_bid: 1 } })
  await rescueStub(page, wire, [
    {
      ok: false,
      exit_code: 1,
      wrote: false,
      run: '2026-08-24-box9-01',
      reason: 'none_on_shelf',
      counts: { records: 2, rebound: 0, not_on_shelf: 2, ambiguous: 0 },
      destination: null,
      already_rescued: null,
      new_run: null,
      log: '2026-08-24-box9-01/logs/rescue-20260913-000000.log',
    },
  ])
  await openRun(page)
  await page.getByRole('button', { name: 'Rebind' }).click()

  const sheet = page.locator('.rescue-sheet')
  await expect(sheet).toContainText('They have left the store')
  const text = (await sheet.innerText()).toLowerCase()
  expect(text).not.toContain('none_on_shelf')
  expect(sheet.getByRole('button', { name: 'Rebind these cards' })).toHaveCount(0)
})

// ------------------------------------------------------------------ no typed interpunct (D218)

/** NO TYPED MIDDLE DOT OR BULLET ANYWHERE ON `#/runs`, across the states most likely to carry
 *  one: the run panel's eyebrow, its tokens/batch/cost figures and files list, a fetched
 *  export's receipt, the rescue sheet, and the composer's own eyebrow, quote line and claim
 *  notice. A CSS-drawn separator (`::before`/`::after`) never reaches `innerText`, so this
 *  proves the string itself carries none — never that a dot is merely invisible.
 *
 *  PROVED RED: copying the pre-sweep `RunPanel.tsx`, `RunsComposer.tsx` and `runScope.ts`'s
 *  `destinationLabel`/eyebrow markup back in over this file failed this assertion, over
 *  `290,470 tokens in · 3,761 out`, `Free · re-runnable` and `Box 3 · RB Epics` alike. */
test('no typed interpunct reaches the runs screen', async ({ page }) => {
  const wire = await open(page, {
    detail: { box_former: true, box_bid: 1 },
    claimed: {
      cards: 3,
      receipts: ['sub-7f3a'],
      runs: ['2026-08-24-box9-01'],
      sentence: 'Run 2026-08-24-box9-01 is already paying to read 3 of these cards (9/1, 9/2, 9/3)',
    },
  })
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await openRun(page)
  await fetchButton(page).click()
  await expect(page.locator('.run-receipt')).toContainText('153')

  await rescueStub(page, wire, [
    {
      ok: true,
      exit_code: 0,
      wrote: false,
      run: '2026-08-24-box9-01',
      reason: null,
      counts: { records: 2, rebound: 2, not_on_shelf: 0, ambiguous: 0 },
      destination: { box: 3, box_name: 'RB Epics' },
      already_rescued: null,
      new_run: null,
      log: '2026-08-24-box9-01/logs/rescue-20260913-000000.log',
    },
  ])
  await page.getByRole('button', { name: 'Rebind' }).click()
  const sheet = page.locator('.rescue-sheet')
  await expect(sheet).toContainText('RB Epics')
  const sheetText = await sheet.innerText()
  expect(sheetText).not.toMatch(/[·•]/)
  await page.keyboard.press('Escape')
  /* The rescue sheet's own leave transition (140ms, `useLeave`) still paints a scrim a beat
     after Escape. Waited for rather than raced: nested one layer deeper now (Review's own
     Sheet outside this one), the leaving scrim's position can overlap the Identify button the
     next step presses, where it did not on the standalone `#/runs` route. */
  await expect(page.locator('.rescue-sheet')).toHaveCount(0)

  await atReading(page)
  await checkCost(page)
  await expect(page.locator('.run-quote')).toContainText('already paying to read 3 of these cards')

  const text = await page.locator(VIEW).innerText()
  expect(text).not.toMatch(/[·•]/)
})

/* A POLL THAT MOVES NOTHING MOVES NO STEP (found at the PR 2 integration). Each poll hands the
 * panel a new `detail` object, and the panel used to re-open the run's own step on every one of
 * them. A step the owner had just opened snapped shut four seconds later, while the run's phase
 * had not moved at all. The "joined run" case above caught it only under load. This case holds
 * the clock and makes a poll land on purpose. RED before the fix: Match closes on the poll. */
test('a poll that moves no phase leaves the step the owner opened open', async ({ page }) => {
  await page.clock.install()
  await open(page, {
    detail: { live: true, pid: 999, phase: 'identifying', collected: false, usage: {} },
  })
  let polls = 0
  page.on('request', (request) => {
    if (/\/pipeline\/runs\/[^/]+$/.test(new URL(request.url()).pathname)) polls += 1
  })
  await openRun(page)

  const head = page.locator('.runs-step', { hasText: 'Match' }).locator('.runs-step-head')
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'true')

  const before = polls
  await page.clock.fastForward(4500)
  await expect.poll(() => polls).toBeGreaterThan(before)
  await expect(head).toHaveAttribute('aria-expanded', 'true')
})

/* THE RUN SWITCH CASES BELOW SHARE TWO TOOLS. `gate` is an answer held until the case lets it go,
 * so a stale window is as long as the assertion needs and not one request on a fast loopback.
 * `answerRuns` answers `GET /pipeline/runs/<name>` per run, after `open` (the last matching route
 * wins), and waits out `hold(run)` first when it returns a gate's promise. */
function gate() {
  let open!: () => void
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { wait, open }
}

async function answerRuns(page: Page, bodies: Record<string, unknown>, hold: (run: string) => Promise<void> | undefined) {
  await page.route(/\/pipeline\/runs\/[^/]+$/, async (route) => {
    const run = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() ?? '')
    await hold(run)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bodies[run]) })
  })
}

/** The detail the server answers for a run row: the row plus its console, files and manifest. */
const detailOf = (row: ReturnType<typeof runRow>, more: Record<string, unknown> = {}) => ({
  ...row,
  console: '',
  files: [],
  manifest: {},
  ...more,
})

/** The open run's panel answers presses: its header and body are not inert, not dimmed, and the
 *  panel is not marked busy. The panel itself is never inert or dimmed: the loading state sets
 *  `inert` on the header and the body, and dims their children (RunPanel.css, "The dim sits on the
 *  children"), so those are the parts read. Read off the DOM's own standard states so any way of
 *  drawing a loading panel is judged the same. */
async function expectLive(page: Page, heading: string) {
  await expect(page.locator('.runs-detail-h')).toHaveText(heading)
  await settleMotion(page)
  const panel = page.locator('.runs-detail-panel')
  const head = panel.locator('.runs-detail-head')
  const body = panel.locator('.runs-detail-body')
  await expect.poll(() => head.evaluate((el) => (el as HTMLElement).inert), 'the header is not inert').toBe(false)
  await expect.poll(() => body.evaluate((el) => (el as HTMLElement).inert), 'the body is not inert').toBe(false)
  await expect(panel).not.toHaveAttribute('aria-busy', 'true')
  await expect(head).toHaveCSS('opacity', '1')
  /* The body is `display: contents`, so its own opacity paints nothing: the dim is on its children. */
  await expect
    .poll(() => body.evaluate((el) => [...el.children].every((c) => getComputedStyle(c).opacity === '1')), 'no body child is dimmed')
    .toBe(true)
}

/** The stand-in panel for a run whose answer is still on its way: header and body inert, panel
 *  marked busy. The counterpart of `expectLive`; without it a deleted `inert` reads as live. */
async function expectHeld(page: Page) {
  const panel = page.locator('.runs-detail-panel')
  await expect(panel).toHaveAttribute('aria-busy', 'true')
  await expect
    .poll(() => panel.locator('.runs-detail-head').evaluate((el) => (el as HTMLElement).inert), 'the header is inert')
    .toBe(true)
  await expect
    .poll(() => panel.locator('.runs-detail-body').evaluate((el) => (el as HTMLElement).inert), 'the body is inert')
    .toBe(true)
}

/* A SWITCH FROM ONE RUN TO ANOTHER, WITH NO "All runs" PRESS BETWEEN. The panel kept the old
 * run's answer until the new one landed, so the old run's heading and figures stayed drawn under
 * the new run's highlighted row. The positive end (the new heading arrives) proves the case drove
 * the real switch and was not passing on an empty panel. */
test('switching straight to another run draws nothing of the old one and holds the loaded size while the new one loads', async ({
  page,
}) => {
  const first = runRow({ run: '2026-08-24-box9-01' })
  const second = runRow({
    run: '2026-08-24-box12-01',
    box: 12,
    box_name: 'codes',
    path: '/tmp/runs/2026-08-24-box12-01',
    capture_dir: '/tmp/captures/cards/box12',
    scope: { box: 12, whole_box: true, cards: null },
  })
  await open(page, { runs: [first, second] })

  const held = gate()
  await answerRuns(page, { [first.run]: detailOf(first), [second.run]: detailOf(second) }, (run) =>
    run === second.run ? held.wait : undefined,
  )

  const panelHeight = () => page.locator('.runs-detail-panel').evaluate((el) => el.getBoundingClientRect().height)
  let loadingHeight = 0

  try {
    await page.locator(`.run-row[title="${first.run}"]`).click()
    await expect(page.locator('.runs-detail-h')).toHaveText('Box 9')

    const asked = page.waitForRequest((request) => request.url().endsWith(`/pipeline/runs/${second.run}`))
    await page.locator(`.run-row[title="${second.run}"]`).click()
    await asked

    /* THE LOADING PANEL HAS NO HEADING, so the old run's identity is asserted ABSENT. A negated
       text match fails on a missing element, and `.runs-detail-panel` cannot be the probe: the
       loading panel wears that class too. */
    await expect(page.locator('.runs-detail-h', { hasText: 'Box 9' })).toHaveCount(0)
    await settleMotion(page)
    await expectHeld(page)
    loadingHeight = await panelHeight()
  } finally {
    held.open()
  }
  await expectLive(page, 'codes')

  /* NOTHING ON SCREEN MOVES UNLESS THE PERSON MOVED IT: A LOADING AREA HOLDS ITS LOADED SIZE FROM
     THE FIRST PAINT (CLAUDE.md, "The design system"). The panel that stands in for
     the run while it loads must be the height the run's own panel then takes, or the column under
     it jumps when the answer lands. */
  expect(Math.round(loadingHeight), 'the loading panel is the size of the loaded one').toBe(
    Math.round(await panelHeight()),
  )
})

/* THE PANEL STANDS WHILE ANOTHER RUN IS PICKED, so the options chosen for one run are never sent for the next. */
test('the sets ticked and the review level picked on one run are not sent for the next run', async ({ page }) => {
  const first = runRow({ run: '2026-08-24-box9-01' })
  const second = runRow({
    run: '2026-08-24-box12-01',
    box: 12,
    box_name: 'codes',
    path: '/tmp/runs/2026-08-24-box12-01',
    capture_dir: '/tmp/captures/cards/box12',
    scope: { box: 12, whole_box: true, cards: null },
  })
  const wire = await open(page, { runs: [first, second] })
  await answerRuns(page, { [first.run]: detailOf(first), [second.run]: detailOf(second) }, () => undefined)
  await routeFetch(page, wire, { status: 200, body: fetchedBody() })
  await page.route(/\/tcg\/sets\?/, (route) => route.fulfill({ json: SETS_ANSWER }))
  /* Two games on each run. The scope is answered for the game that was asked, and riftbound when none was. */
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, (route) => {
    const game = new URL(route.request().url()).searchParams.get('game') ?? 'riftbound'
    const row = (key: string, display: string, category_id: number) => ({ game: key, display, category_id, cards: 100, hinted: 1, unhinted: 99, hints: ['OGN'], policy: 'category' })
    return route.fulfill({
      json: {
        run: first.run,
        games: [row('riftbound', 'Riftbound', 89), row('pokemon', 'Pokemon', 3)],
        scopes: ['category', 'sets'],
        asked: { game, category_id: game === 'pokemon' ? 3 : 89, hints: ['OGN'], set_ids: [], unresolved_hints: [], sets: [], widened: true, scope: 'category', policy: 'category', chosen_by: 'policy', reason: 'game_policy', cards: 100, hinted: 1, unhinted: 99 },
        reason: null,
        message: null,
      },
    })
  })
  const category = page.locator('.run-scope .bn-pick')
  /* The picker also holds every label, hidden, for its width: only its value element says what stands picked. */
  const picked = category.locator('.bn-pick-value')
  const sent = (run: string, step: 'export' | 'join') => wire.filter((row) => row.path === `/pipeline/runs/${run}/${step}`)

  await page.locator(`.run-row[title="${first.run}"]`).click()
  await expectLive(page, 'Box 9')
  await openJoinOptions(page)
  await category.click()
  await page.getByRole('listbox', { name: 'Category' }).getByRole('option', { name: /Pokemon/ }).click()
  await expect(picked).toContainText('Pokemon')
  await page.getByRole('button', { name: 'Only the sets you tick' }).click()
  await page.getByRole('checkbox', { name: 'Origins' }).check()
  await page.locator('.bn-pick', { hasText: 'Send to review at or below' }).click()
  await page.getByRole('listbox', { name: 'Send to review at or below' }).getByRole('option', { name: /Medium/ }).click()
  await expect(page.getByRole('listbox', { name: 'Send to review at or below' })).toHaveCount(0)
  await fetchButton(page).click()
  await expect.poll(() => sent(first.run, 'join').length).toBe(1)
  expect(sent(first.run, 'export')[0]?.body, 'the run that was ticked does not send its sets').toMatchObject({ game: 'pokemon', set_ids: [24344] })
  expect(sent(first.run, 'join')[0]?.body).toMatchObject({ review_below_confidence: 'medium' })

  await page.locator(`.run-row[title="${second.run}"]`).click()
  await expectLive(page, 'codes')
  await openJoinOptions(page)
  await expect.soft(picked, 'the game picked on the other run stands picked').toContainText('Riftbound')
  await fetchButton(page).click()
  await expect.poll(() => sent(second.run, 'join').length).toBe(1)

  expect.soft(sent(second.run, 'export')[0]?.body, 'the game picked on the other run is asked for').toMatchObject({ game: 'riftbound' })
  expect.soft((sent(second.run, 'export')[0]?.body as { set_ids?: number[] }).set_ids, 'the sets ticked on the other run are asked for').toBeUndefined()
  expect.soft(sent(second.run, 'join')[0]?.body, 'the review level of the other run is sent').toMatchObject({ review_below_confidence: 'low' })

  if ((await page.locator('.runs-options').count()) === 0) await openJoinOptions(page)
  await page.getByRole('button', { name: 'Only the sets you tick' }).click()
  await expect(page.getByRole('checkbox', { name: 'Origins' }), 'the set ticked on the other run stands ticked').not.toBeChecked()
})

/* A LATE ANSWER FOR THE RUN JUST LEFT. A step press on run A reads A back when it finishes. If the
 * person has moved to run B by then and B's own answer has already landed, A's late read must not
 * take B's panel away: B stays live, with B's heading. The order is the point: B's answer first,
 * then A's. */
test('a late answer for the run just left does not freeze the run now open', async ({ page }) => {
  const first = runRow({ run: '2026-08-24-box9-01' })
  const second = runRow({
    run: '2026-08-24-box12-01',
    box: 12,
    box_name: 'codes',
    path: '/tmp/runs/2026-08-24-box12-01',
    capture_dir: '/tmp/captures/cards/box12',
    scope: { box: 12, whole_box: true, cards: null },
  })
  await open(page, { runs: [first, second] })

  const slowSecond = gate()
  const lateFirst = gate()
  let holdFirst = false
  await answerRuns(page, { [first.run]: detailOf(first), [second.run]: detailOf(second) }, (run) => {
    if (run === second.run) return slowSecond.wait
    return run === first.run && holdFirst ? lateFirst.wait : undefined
  })

  try {
    await page.locator(`.run-row[title="${first.run}"]`).click()
    await expect(page.locator('.runs-detail-h')).toHaveText('Box 9')

    /* The Preview press reads run A back, and that read is held. */
    holdFirst = true
    const readBack = page.waitForRequest(
      (request) => request.method() === 'GET' && request.url().endsWith(`/pipeline/runs/${first.run}`),
    )
    /* The held read's own response: every GET of run A is held from here, so the first response for A is the one that lands late. */
    const lateRead = page.waitForResponse(
      (response) => response.request().method() === 'GET' && response.url().endsWith(`/pipeline/runs/${first.run}`),
    )
    await page.getByRole('button', { name: 'Preview' }).click()
    await readBack

    const asked = page.waitForRequest((request) => request.url().endsWith(`/pipeline/runs/${second.run}`))
    const answered = page.waitForResponse((response) => response.url().endsWith(`/pipeline/runs/${second.run}`))
    answered.catch(() => undefined)
    await page.locator(`.run-row[title="${second.run}"]`).click()
    await asked

    slowSecond.open()
    await answered
    await expectLive(page, 'codes')

    lateFirst.open()
    /* THE HELD READ'S OWN RESPONSE, NOT A TOAST. Under `afterWrite` the toast comes before the re-read it would have followed, so
       a toast proves nothing about the late read. `finished()` waits until the body has come in. */
    await (await lateRead).finished()
    await expectLive(page, 'codes')
  } finally {
    slowSecond.open()
    lateFirst.open()
  }
})

/* SWITCHING BETWEEN RUNS AT DIFFERENT STAGES, the new one with a log. The panel on screen while the
 * new run loads may say nothing the new run would not say once loaded: "No log for this run." is
 * false over a run that has one, and "Nothing spent, every card cached" is false over a free run,
 * which says "Free". And it holds the loaded size. Run A sits at the Identify step, so that step is
 * the open one when run B (at Match) is chosen. */
test('switching between runs at different stages draws no false line and holds the loaded size', async ({
  page,
}) => {
  const first = runRow({ run: '2026-08-24-box9-01', phase: 'identify', collected: false })
  const second = runRow({
    run: '2026-08-24-box12-01',
    box: 12,
    box_name: 'codes',
    path: '/tmp/runs/2026-08-24-box12-01',
    capture_dir: '/tmp/captures/cards/box12',
    scope: { box: 12, whole_box: true, cards: null },
    phase: 'join',
    usage: { cost_usd: 0 },
  })
  await open(page, { runs: [first, second] })

  const held = gate()
  await answerRuns(
    page,
    {
      [first.run]: detailOf(first, { console: 'submitted 36 cards' }),
      [second.run]: detailOf(second, {
        console: 'matched 30 of 36 cards',
        manifest: { flags: { engine: 'marqo-b' }, matched: 30 },
      }),
    },
    (run) => (run === second.run ? held.wait : undefined),
  )

  const panelHeight = () => page.locator('.runs-detail-panel').evaluate((el) => el.getBoundingClientRect().height)
  let loadingHeight = 0
  const step = (name: string) =>
    page
      .locator('.runs-step')
      .filter({ has: page.locator('.run-step-title', { hasText: new RegExp(`^${name}$`) }) })
      .locator('.runs-step-head')
  const answer = page.waitForResponse((response) => response.url().endsWith(`/pipeline/runs/${second.run}`))
  answer.catch(() => undefined)

  try {
    await page.locator(`.run-row[title="${first.run}"]`).click()
    await expect(page.locator('.runs-detail-h')).toHaveText('Box 9')
    await expect(step('Identify')).toHaveAttribute('aria-expanded', 'true')

    const asked = page.waitForRequest((request) => request.url().endsWith(`/pipeline/runs/${second.run}`))
    await page.locator(`.run-row[title="${second.run}"]`).click()
    await asked

    /* SOFT, so one red run reports every false line and the size together. The loading panel is
       drawn the moment the row is pressed, so a short timeout judges a state already on screen. */
    await expect.soft(page.getByText('No log for this run.')).toHaveCount(0, { timeout: 1000 })
    await expect.soft(page.getByText(/every card was already cached/)).toHaveCount(0, { timeout: 1000 })
    await settleMotion(page)
    loadingHeight = await panelHeight()
  } finally {
    held.open()
  }
  await answer
  await expectLive(page, 'codes')
  await expect(step('Match')).toHaveAttribute('aria-expanded', 'true')
  expect.soft(Math.round(loadingHeight), 'the loading panel is the size of the loaded one').toBe(
    Math.round(await panelHeight()),
  )
})

test('every run row waits min(i, cap) * the one shared stagger', async ({ page }) => {
  const runs = Array.from({ length: 15 }, (_, i) => runRow({ run: `2026-08-24-box9-${String(i + 1).padStart(2, '0')}` }))
  await open(page, { runs })
  await expect(page.locator('.run-row').first()).toBeVisible()
  await expectOneStagger(page, '.run-row', 15)
})

/* ===================================================================== who reads the cards
 *
 * THE FREE READER, PHASE 1 (`docs/specs/identify-engine-pick.md`). The sheet's second stage asks
 * who reads first. The free read (match to stock photos) is the default pick each time the sheet
 * opens, it needs a one-time Prepare, and its quote says whether its second-look count was counted or
 * estimated. The paid read is one press away and asks nothing of the free reader unless the owner
 * asks to buy the matched cards again. Every route is intercepted: Prepare is recorded and never
 * started, and no spend route is reached except to record its body. */

const picked = (page: Page, name: string) => page.locator('.run-engines').getByRole('button', { name })

const identifyBody = (wire: Wire[]) =>
  wire.find((row) => row.path === '/pipeline/identify')?.body as Record<string, unknown> | undefined

const preflights = (wire: Wire[]) => wire.filter((row) => row.path === '/pipeline/preflight')

const NOT_PREPARED = {
  ready: false,
  index_present: false,
  index_current: false,
  model_present: false,
  model_ok: false,
}

test('the free read is the default pick, and the paid read is one press away', async ({ page }) => {
  await open(page)
  await atReading(page, 9, 'free')

  await expect(picked(page, 'Match to stock photos')).toHaveAttribute('aria-pressed', 'true')
  await expect(picked(page, 'Read from the photo')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.runs-engine-says')).toContainText('Reads every card for free first')
  /* NO CROP OR EDGE CONTROLS: the free reader cuts its own photograph, so the reading means nothing to it. */
  await expect(page.locator('.run-readings')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Check what it will read' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Check cost/ })).toHaveCount(0)

  await picked(page, 'Read from the photo').click()
  await expect(picked(page, 'Read from the photo')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.runs-engine-says')).toContainText('Costs money, quoted before anything is spent')
  await expect(page.locator('.run-readings').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Check cost/ })).toBeVisible()

  await picked(page, 'Match to stock photos').click()
  await expect(page.locator('.run-readings')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Check what it will read' })).toBeVisible()
})

test('a fresh opening is the free read again, whatever was picked last time', async ({ page }) => {
  await open(page)
  await atReading(page, 9, 'paid')
  await expect(picked(page, 'Read from the photo')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.runs-composer').getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('.runs-composer')).toHaveCount(0)

  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await expect(page.locator('.runs-composer')).toBeVisible()
  /* THE SHEET REOPENS ON THE SECOND STAGE WITH THE BOX KEPT, and the pick is not what it keeps. */
  await expect(page.locator('.run-engine')).toBeVisible()
  await expect(picked(page, 'Match to stock photos')).toHaveAttribute('aria-pressed', 'true')
})

/** THE PREVIEW LANDING MOVES THE SHEET, AND THAT LOST A CLOSE PRESS ON CI (run 37854850654, shard 6,
 *  the case above: `.runs-composer` count Expected 0, Received 1, then green on re-run). The paid pick
 *  fetches `/pipeline/crop-preview` after a 140ms debounce. The loading frame is shorter than the card
 *  that replaces it, so the dialog grows and re-centres and `Close` moves up. A press whose down and up
 *  straddle that frame ends on the panel, `click` fires on the common ancestor, and the sheet stays.
 *  Measured on the rig: panel height 452 to 672, `Close` y 155.6 to 45.6, 171ms after the pick.
 *  THE ROUTE IS HELD, NOT THROTTLED: the preview lands exactly when the case releases it (a late
 *  read moves nothing; D313, the frame holds the box). */
async function holdPreview(page: Page) {
  let release!: () => void
  const held = new Promise<void>((done) => {
    release = done
  })
  await page.route(/\/pipeline\/crop-preview$/, async (route) => {
    await held
    await route.fallback()
  })
  return release
}

test('the preview landing moves nothing: the sheet keeps its box and Close stays put', async ({ page }) => {
  await open(page)
  const release = await holdPreview(page)
  await atReading(page, 9, 'paid')
  await expect(page.locator('.run-preview-frame[aria-busy="true"]')).toBeVisible()
  await settleMotion(page)
  const close = page.locator('.runs-composer').getByRole('button', { name: 'Close' })
  const panel = page.locator('.runs-composer')
  const before = { close: await close.boundingBox(), panel: await panel.boundingBox() }

  release()
  await expect(page.locator('.run-preview-card')).toBeVisible()
  await afterPaint(page)
  expect({ close: await close.boundingBox(), panel: await panel.boundingBox() }).toEqual(before)
})

test('a Close press that straddles the preview landing still closes the sheet', async ({ page }) => {
  await open(page)
  const release = await holdPreview(page)
  await atReading(page, 9, 'paid')
  await expect(page.locator('.run-preview-frame[aria-busy="true"]')).toBeVisible()
  await settleMotion(page)
  const at = (await page.locator('.runs-composer').getByRole('button', { name: 'Close' }).boundingBox())!

  /* DOWN ON CLOSE, THE PREVIEW LANDS, UP: the press the CI run made by luck, made on purpose. */
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  release()
  await expect(page.locator('.run-preview-card')).toBeVisible()
  await afterPaint(page)
  await page.mouse.up()
  await expect(page.locator('.runs-composer')).toHaveCount(0)
})

test("the free pick's tooltip names its model, the paid pick's names none, and nothing else on the sheet does", async ({
  page,
}) => {
  await open(page)
  await atReading(page, 9, 'free')

  await expect(picked(page, 'Match to stock photos')).toHaveAttribute('title', MATCHER_NAME_TOOLTIP)
  await expect(picked(page, 'Read from the photo')).toHaveAttribute('title', HAIKU_NAME_TOOLTIP)
  expect(MATCHER_NAME_TOOLTIP).toContain('Marqo ecommerce-B')
  expect(HAIKU_NAME_TOOLTIP).toContain('Banchi AI')
  expect(HAIKU_NAME_TOOLTIP).not.toContain('Claude')
  expect(HAIKU_NAME_TOOLTIP).not.toContain('Haiku')
  /* THE ONE NAMED EXCEPTION (D196): every other word on the sheet leaves the models unnamed. */
  const text = (await page.locator('.runs-composer').innerText()).toLowerCase()
  expect(text).not.toMatch(/marqo|haiku|claude|onnx/)
})

test('not prepared: the sheet says so, offers Prepare, and the quote waits', async ({ page }) => {
  const wire = await open(page, { matchState: NOT_PREPARED })
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await expect(page.locator('.runs-composer')).toBeVisible()
  await pickBox(page, 9)
  await toReading(page, 'free')

  await expect(page.locator('.runs-composer .bn-notice')).toContainText('Matching needs a one-time setup')
  await expect(page.locator('.runs-composer .bn-notice')).toContainText('354.5 MB download')
  await expect(page.getByRole('button', { name: 'Prepare matching' })).toBeEnabled()
  /* THE PRESS THAT WOULD READ IS DISABLED, AND NO QUOTE WAS ASKED FOR: a free quote over an
     unprepared reader would be a guess. */
  await expect(page.getByRole('button', { name: 'Check what it will read' })).toBeDisabled()
  await expect(page.locator('.run-quote')).toHaveCount(0)
  await expect(page.locator('.run-button-money')).toHaveCount(0)
  expect(preflights(wire)).toEqual([])
  expect(wire.filter((row) => row.path === '/pipeline/identify')).toEqual([])
  /* AND NOTHING WAS DOWNLOADED UNASKED: opening the sheet did not reach the Prepare route. */
  expect(wire.filter((row) => row.path === '/pipeline/match/prepare')).toEqual([])
})

test('the Prepare press starts the setup once, with its confirm, and nothing else does', async ({ page }) => {
  const wire = await open(page, { matchState: NOT_PREPARED })
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await pickBox(page, 9)
  await toReading(page, 'free')
  expect(wire.filter((row) => row.path === '/pipeline/match/prepare')).toEqual([])

  await page.getByRole('button', { name: 'Prepare matching' }).click()
  await expect
    .poll(() => wire.filter((row) => row.path === '/pipeline/match/prepare'))
    .toEqual([{ method: 'POST', path: '/pipeline/match/prepare', body: { confirm: true } }])
  expect(wire.filter((row) => row.path === '/pipeline/identify')).toEqual([])
})

/* THE MATCHING RUNTIME CANNOT LOAD, so the server refuses Prepare and no read can match. The sheet says so. */
for (const ready of [true, false]) {
  test(`with the matching runtime missing and ready ${ready}, the sheet says so and offers no press`, async ({ page }) => {
    await open(page, { matchState: { ready, runtime_missing: true } })
    await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
    /* The sheet may open on Cards or land on Cost: either way, walk to Photos. */
    const engine = page.locator('.run-engine')
    await expect(async () => {
      const photos = page.locator('.runs-stages').getByRole('button', { name: 'Photos' })
      if (await photos.isVisible()) await photos.click()
      else if (!(await engine.isVisible())) await page.getByRole('button', { name: /^Next: photos$/ }).click({ timeout: 2000 })
      await expect(engine).toBeVisible({ timeout: 2000 })
    }).toPass()
    const composer = page.locator('.runs-composer')
    await expect(composer).toContainText(/out of date|update/i)
    await expect.soft(composer, 'a reader that cannot load is called ready').not.toContainText('Ready.')
    await expect.soft(composer.getByRole('button', { name: /Prepare matching|Refresh stock photos/ }), 'a press the server refuses is offered').toHaveCount(0)
  })
}

test('while a Prepare runs the line says how far, and the press cannot be made twice', async ({ page }) => {
  await open(page, {
    matchState: {
      ...NOT_PREPARED,
      running: true,
      progress: { state: 'running', phase: 'model', done: 50, total: 100, message: '' },
    },
  })
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await pickBox(page, 9)
  await toReading(page, 'free')
  await expect(page.locator('.runs-composer .bn-notice')).toContainText('Downloading, 50%')
  await expect(page.getByRole('button', { name: 'Prepare matching' })).toBeDisabled()
})

for (const [title, state, said] of [
  ['many printings with none', {}, /Ready\. 52,?000 stock photos read, 120 printings have none/],
  ['one of each', { no_image: 1, unreadable: 1 }, /, 1 printing has none\. 1 stock photo could not be read yet and is asked again\./],
  ['several unread', { unreadable: 3 }, /3 stock photos could not be read yet and are asked again\./],
] as const) {
  test(`a prepared reader says how many stock photos it holds, and the quote is open to ask: ${title}`, async ({ page }) => {
    await open(page, { matchState: state })
    await atReading(page, 9, 'free')
    await expect(page.locator('.runs-match-ready')).toContainText(said)
    await expect(page.getByRole('button', { name: 'Check what it will read' })).toBeEnabled()
  })
}

for (const [unresolved, said] of [
  [1, 'The card list for 1 set could not be read. Press Refresh stock photos to try again.'],
  [3, 'The card lists for 3 sets could not be read. Press Refresh stock photos to try again.'],
  [0, null],
] as const) {
  test(`the sets line after a Prepare that could not read ${unresolved} of the card lists`, async ({ page }) => {
    await open(page, {
      matchState: { progress: { state: 'done', phase: 'fingerprints', done: 3, total: 3, message: '', unresolved } },
    })
    await atReading(page, 9, 'free')
    const line = page.locator('.runs-match-ready')
    await expect(line).toContainText('stock photos read')
    if (said === null) await expect(line).not.toContainText('could not be read')
    else await expect(line).toContainText(said)
  })
}

test('the sets line names the sets not found in the card catalog, with no press for them, before the failed read', async ({ page }) => {
  await open(page, {
    matchState: { progress: { state: 'done', phase: 'fingerprints', done: 3, total: 3, message: '', unresolved: 1, absent: ['Jumbo Cards', 'Trick or Trade'] } },
  })
  await atReading(page, 9, 'free')
  await expect(page.locator('.runs-match-ready')).toContainText(
    '2 sets were not found by name in the card catalog, so their cards are not matched for free: Jumbo Cards, Trick or Trade. The card list for 1 set could not be read. Press Refresh stock photos to try again.',
  )
})

test('a ready reader that is refreshing shows no one-time setup', async ({ page }) => {
  await open(page, {
    matchState: { running: true, progress: { state: 'running', phase: 'fingerprints', done: 1, total: 3, message: '' } },
  })
  await atReading(page, 9, 'free')
  await expect(page.locator('.runs-match-ready')).toContainText(/Ready\. 52,?000 stock photos read/)
  await expect(page.locator('.runs-match-ready')).toContainText('Reading stock photos, 1 of 3 sets')
  await expect(page.locator('.runs-composer')).not.toContainText('one-time setup')
  await expect(page.getByRole('button', { name: 'Refresh stock photos' })).toBeDisabled()
})

test('a counted free quote says it was counted, and gives the free read and the second look', async ({
  page,
}) => {
  const wire = await open(page, { free: { freeRead: 30, secondLook: 6, measured: true } })
  await atReading(page, 9, 'free')
  await page.getByRole('button', { name: 'Check what it will read' }).click()
  await expect(page.locator('.run-quote')).toBeVisible()

  /* THE ASK ITSELF: the free quote is asked for with the free engine, never the paid one. */
  const asked = preflights(wire).at(-1)?.body as SelectionBody
  expect(asked.engine).toBe('marqo-b')
  expect(asked.crop).toBeUndefined()
  expect(asked.max_edge).toBeUndefined()

  await expect(page.locator('.run-quote .bn-label').first()).toHaveText('Second look, estimated cost')
  await expect(page.locator('.runs-quote-money')).toHaveText('$0.42')
  const quote = page.locator('.run-quote')
  await expect(quote).toContainText('36 cards to match')
  await expect(quote).toContainText('30 read free')
  await expect(quote).toContainText('6 get a second look from the paid read')
  await expect(quote).toContainText('Counted by reading them now')
  await expect(quote).not.toContainText(/counted when the run starts/i)
  await expect(quote).not.toContainText('About 30')
})

test('a free quote over a long selection says its count waits for the run', async ({ page }) => {
  await open(page, { free: { uncounted: true } })
  await atReading(page, 9, 'free')
  await page.getByRole('button', { name: 'Check what it will read' }).click()
  const quote = page.locator('.run-quote')
  await expect(quote).toBeVisible()

  await expect(quote).toContainText('Counted when the run starts.')
  await expect(quote).not.toContainText('read free')
  await expect(quote).not.toContainText('get a second look')
  await expect(quote).not.toContainText('Counted by reading them now')
  await expect(page.locator('.run-button-money')).toHaveText('Match 36 cards, then pay for the second look')
})

test('a free quote over a long selection with a ceiling names the most it can cost', async ({ page }) => {
  await open(page, { free: { uncounted: true, ceiling: 0.52 } })
  await atReading(page, 9, 'free')
  await page.getByRole('button', { name: 'Check what it will read' }).click()
  const quote = page.locator('.run-quote')
  await expect(quote).toBeVisible()

  await expect(page.locator('.run-quote .bn-label').first()).toHaveText('Second look, at most')
  await expect(page.locator('.runs-quote-money')).toHaveText('$0.52')
  await expect(quote).toContainText('Counted when the run starts.')
  await expect(quote).not.toContainText('read free')
  await expect(page.locator('.run-button-money')).toHaveText('Match 36 cards, then spend up to $0.52 on the second look')
})

test('a counted free quote with no index says the free read is not set up', async ({ page }) => {
  await open(page, { free: { freeRead: 0, secondLook: 36, measured: false } })
  await atReading(page, 9, 'free')
  await page.getByRole('button', { name: 'Check what it will read' }).click()
  const quote = page.locator('.run-quote')
  await expect(quote).toBeVisible()

  await expect(quote).toContainText('36 get a second look from the paid read')
  await expect(quote).toContainText('The free read is not set up, so every card goes to the second look.')
  await expect(quote).not.toContainText('Counted by reading them now')
})

/* THE WIRE IS WHAT `cli/cmd_identify.run` PRINTS WHEN EVERY CARD IS ANSWERED: nothing to send, so it
   never measures the free read and prints "free read 0 of 0 certain", which the server parses as
   `second_look_measured: false`. The reader here is PREPARED (the default `matchState`), so a setup
   sentence is a false one. */
test('a free quote with every card already answered does not say the free read is not set up', async ({
  page,
}) => {
  await open(page, {
    toSend: 0,
    estimate: 0,
    cacheHits: 40,
    free: { freeRead: 0, secondLook: 0, measured: false },
  })
  await atReading(page, 9, 'free')
  await page.getByRole('button', { name: 'Check what it will read' }).click()
  const quote = page.locator('.run-quote')
  await expect(quote).toBeVisible()

  await expect(quote).toContainText('Nothing to send')
  await expect(quote).toContainText('All 40 cards in this selection are already answered')
  await expect(quote).not.toContainText(/not set up/i)
})

test('cards the free reader cannot take are named in sentences, never by their code', async ({ page }) => {
  await open(page, {
    free: {
      unread: { pokemon_needs_a_set: 2, set_not_resolved: 3, promo_set: 4, game_not_served: 5, set_not_indexed: 6 },
    },
  })
  await atReading(page, 9, 'free')
  await page.getByRole('button', { name: 'Check what it will read' }).click()
  const quote = page.locator('.run-quote')
  await expect(quote).toBeVisible()

  await expect(quote).toContainText('2 cards are Pokemon with no set named')
  await expect(quote).toContainText('3 cards have a set hint that does not name one set')
  await expect(quote).toContainText('4 cards are in a promo set')
  await expect(quote).toContainText('5 cards are a game the free read does not cover')
  await expect(quote).toContainText('6 cards are in a set that has no stock photos read yet')
  await expect(quote).not.toContainText(/pokemon_needs_a_set|set_not_resolved|promo_set|game_not_served|set_not_indexed/)
})

test('the free confirm names the second look as the only spend, and sends the free engine', async ({ page }) => {
  const wire = await open(page)
  await atReading(page, 9, 'free')
  await page.getByRole('button', { name: 'Check what it will read' }).click()
  const confirm = page.locator('.run-button-money')
  await expect(confirm).toHaveText('Match 36 cards, then spend $0.42 on the second look')
  await expect(page.locator('.runs-quote-fine')).toContainText('The free read costs nothing. The second look is paid')

  await confirm.click()
  await expect(page.locator('.runs-receipt')).toBeVisible()
  const body = identifyBody(wire)
  expect(body?.confirm).toBe(true)
  expect(body?.engine).toBe('marqo-b')
  expect(body?.keys, 'the free Start sends the quoted cards too').toEqual(['9/1', '9/3'])
  expect(body?.box).toBeUndefined()
  /* THE FREE READER CUTS ITS OWN PHOTOGRAPH, so the reading never rides along, and it never asks to re-buy. */
  expect(body?.crop).toBeUndefined()
  expect(body?.max_edge).toBeUndefined()
  expect(body?.reread_matcher).toBeUndefined()
})

test('the paid confirm sends the paid engine with the reading it names, and no re-read', async ({ page }) => {
  const wire = await open(page)
  await atReading(page)
  await checkCost(page)
  await expect(page.locator('.runs-quote .bn-label').first()).toHaveText('Estimated cost')
  await expect(page.locator('.run-button-money')).toHaveText('Spend $0.42 and identify 36 cards')
  await page.locator('.run-button-money').click()
  await expect(page.locator('.runs-receipt')).toBeVisible()

  const body = identifyBody(wire)
  expect(body?.confirm).toBe(true)
  expect(body?.engine).toBe('haiku')
  expect(typeof body?.crop).toBe('boolean')
  expect(body?.max_edge).toBeDefined()
  expect(body?.reread_matcher).toBeUndefined()
})

test('cards the free reader answered are skipped by a paid press, and buying them again is a tick on the quote', async ({
  page,
}) => {
  const wire = await open(page, { matcherRead: 5 })
  await atReading(page)
  await checkCost(page)

  const ask = page.locator('.runs-quote-ask')
  await expect(ask).toContainText('Also read again the 5 cards that matching decided')
  await expect(ask.getByRole('checkbox')).not.toBeChecked()
  await expect(ask.locator('.run-step-fine')).toContainText('Reading them again would add about $0.06')
  /* THE DEFAULT IS SKIP: a press with the box untouched asks for no re-read. */
  const first = preflights(wire).at(-1)?.body as SelectionBody
  expect(first.reread_matcher).toBeUndefined()

  const before = preflights(wire).length
  await ask.getByRole('checkbox').check()
  /* TICKING RE-QUOTES AT ONCE, with the ask on the wire. */
  await expect.poll(() => preflights(wire).length).toBe(before + 1)
  const again = preflights(wire).at(-1)?.body as SelectionBody
  expect(again.reread_matcher).toBe(true)
  await expect(page.locator('.runs-quote-ask .run-step-fine')).toContainText('These are in the figure above')

  await page.locator('.run-button-money').click()
  await expect(page.locator('.runs-receipt')).toBeVisible()
  expect(identifyBody(wire)?.reread_matcher).toBe(true)
})

test('a paid quote with nothing the free reader answered draws no re-read ask at all', async ({ page }) => {
  await open(page)
  await atReading(page)
  await checkCost(page)
  await expect(page.locator('.runs-quote-ask')).toHaveCount(0)
})

/** The second-look rows a free run's manifest names: one per key, `9/1`, `9/2`, and so on. */
function secondLookRows(count: number) {
  return Array.from({ length: count }, (_, i) => ({ key: `9/${i + 1}`, code: 'margin_too_small', name: 'Raichu' }))
}

/** A joined run's counts with the join's own second-look figures. Omit `look` for a join that wrote none. */
function joinedCounts(look?: { held: number; main: number; parked: number; out?: number }) {
  return {
    cards_in: 30,
    skus: 20,
    queued_main: 1,
    queued_parked: 0,
    ...(look ? { second_look_held: look.held, second_look_main: look.main, second_look_parked: look.parked } : {}),
    ...(look?.out ? { paid_read_out: look.out } : {}),
  }
}

/** Opens the first run and expands its match step, so the receipt line is on screen. */
async function openFreeRun(page: Page) {
  await openRun(page)
  const head = page.locator('.runs-detail-panel .runs-step-head').first()
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
}

test('a free run says what it matched and how many went to the second look', async ({ page }) => {
  await open(page, {
    detail: {
      manifest: {
        flags: { engine: 'marqo-b' },
        matched: 30,
        second_look: [
          { key: '9/1', code: 'margin_too_small', name: 'Raichu' },
          { key: '9/2', code: 'lookalike_guard', name: 'Pikachu' },
        ],
      },
    },
  })
  await openFreeRun(page)
  await expect(page.locator('.runs-detail-panel')).toContainText(
    'Matched 30 cards free. 2 cards got a second look from the paid read, waiting to be matched.',
  )
  /* A CODE IS THE RUN RECORD'S, never the screen's. */
  await expect(page.locator('.runs-detail-panel')).not.toContainText(/margin_too_small|lookalike_guard/)
})

test('a joined free run says how its second-look cards split: to review, settled', async ({ page }) => {
  await open(page, {
    detail: {
      joined: true,
      counts: joinedCounts({ held: 1, main: 1, parked: 0 }),
      manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3) },
    },
  })
  await openFreeRun(page)
  await expect(page.locator('.runs-detail-panel')).toContainText(
    'Matched 30 cards free. 3 cards got a second look from the paid read: 2 to review, 1 settled.',
  )
})

test('a joined free run with parked cards says so: to review, under the threshold, settled', async ({ page }) => {
  await open(page, {
    detail: {
      joined: true,
      counts: joinedCounts({ held: 1, main: 0, parked: 1 }),
      manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3) },
    },
  })
  await openFreeRun(page)
  await expect(page.locator('.runs-detail-panel')).toContainText(
    'Matched 30 cards free. 3 cards got a second look from the paid read: 1 to review, 1 under the threshold, 1 settled.',
  )
})

test('a joined free run settles what neither queue holds: second-look total less held, main, parked and unanswered', async ({ page }) => {
  await open(page, {
    detail: {
      joined: true,
      counts: joinedCounts({ held: 2, main: 1, parked: 1, out: 2 }),
      /* 9/7 was never sent and 9/8 was given back, so neither got a second look. The join's `paid_read_out`
         counts 9/7 and not 9/8. */
      manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(8), not_sent: ['9/7'], left_waiting: ['9/8'] },
    },
  })
  await openFreeRun(page)
  await expect(page.locator('.runs-detail-panel')).toContainText(
    'Matched 30 cards free. 6 cards got a second look from the paid read: 3 to review, 1 under the threshold, 1 settled, 1 with no answer yet.',
  )
})

for (const at of [
  {
    name: 'one card never sent',
    over: { manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3), not_sent: ['9/3'] } },
    says: 'Matched 30 cards free. 2 cards got a second look from the paid read, waiting to be matched. 1 more has no second look yet.',
  },
  {
    name: 'every card given back unanswered',
    over: { manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(2), left_waiting: ['9/1', '9/2'] } },
    says: 'Matched 30 cards free. 2 cards have no second look yet.',
  },
  {
    name: 'a held card never sent, once joined',
    over: {
      joined: true,
      counts: joinedCounts({ held: 1, main: 1, parked: 0, out: 1 }),
      manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3), not_sent: ['9/3'] },
    },
    says: 'Matched 30 cards free. 2 cards got a second look from the paid read: 2 to review. 1 more has no second look yet.',
  },
  {
    name: 'one read came back with no answer',
    over: { no_answer: ['9/3'], manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3) } },
    says: 'Matched 30 cards free. 2 cards got a second look from the paid read, waiting to be matched. 1 more has no second look yet.',
  },
  {
    /* The join counts the card with no answer in the main queue, so it leaves "to review" too. */
    name: 'a read with no answer, once joined',
    over: {
      joined: true,
      no_answer: ['9/3'],
      counts: joinedCounts({ held: 1, main: 1, parked: 0 }),
      manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3) },
    },
    says: 'Matched 30 cards free. 2 cards got a second look from the paid read: 1 to review, 1 settled. 1 more has no second look yet.',
  },
]) {
  test(`a free run counts apart the cards with no second look, ${at.name}`, async ({ page }) => {
    await open(page, { detail: at.over })
    await openFreeRun(page)
    await expect(page.locator('.runs-detail-panel span.bn-muted', { hasText: 'no second look' })).toHaveText(at.says)
  })
}

test('a joined free run whose join wrote no second-look counts ends at the paid read', async ({ page }) => {
  await open(page, {
    detail: {
      joined: true,
      counts: joinedCounts(),
      manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3) },
    },
  })
  await openFreeRun(page)
  /* The receipt line alone: the panel also draws other figures that may say "parked". */
  const receipt = page.locator('.runs-detail-panel span.bn-muted', { hasText: 'got a second look from the paid read' })
  await expect(receipt).toHaveText('Matched 30 cards free. 3 cards got a second look from the paid read.')
  await expect(receipt).not.toContainText(/main queue|held until join|parked/)
})

test('opening a joined free run reads no queue: its receipt is the join record', async ({ page }) => {
  const queueReads: string[] = []
  page.on('request', (request) => {
    if (/\/queues$/.test(request.url())) queueReads.push(request.url())
  })
  await open(page, {
    detail: {
      joined: true,
      counts: joinedCounts({ held: 1, main: 1, parked: 0 }),
      manifest: { flags: { engine: 'marqo-b' }, matched: 30, second_look: secondLookRows(3) },
    },
  })
  /* The screen mounts Review, which reads the queues at load (D291). Only a read the press starts counts here. */
  queueReads.length = 0
  await openFreeRun(page)
  /* The receipt's read, if it made one, has landed by the time the page is idle. */
  await page.waitForLoadState('networkidle')
  expect(queueReads, 'the receipt reads the run record, not GET /queues').toEqual([])
  await expect(page.locator('.runs-detail-panel')).toContainText('2 to review')
})

/* A RUN WHOSE EVERY CARD WAS AN EMPTY SLOT IS FINISHED. It has nothing to join, no file to write and nothing to
   compare, so the panel draws one sentence where the steps would be and the pill names the state. The sentence is
   awaited first: the negatives below also hold on the loading panel, which draws no steps either. */
test('a run of only empty slots says so in one sentence, with no join, file or compare', async ({ page }) => {
  const finished = { phase: 'done', nothing_to_join: true, joined: false, counts: {} }
  await open(page, { runs: [runRow(finished)], detail: finished })
  await openRun(page)

  const panel = page.locator('.runs-detail-panel')
  await expect(panel).toContainText('Every card was an empty slot, so there was nothing to join.')
  await expect(panel).not.toContainText('File written')
  await expect(panel).not.toContainText('to review')
  await expect(panel).not.toContainText('Compared')
  await expect(page.locator('.runs-detail-head')).toContainText('Empty slots')
  await expect(page.locator('.run-row').first()).toContainText('Empty slots')

  /* FINISHED, NOT ON THE WAY: the row's bar is full and drawn done, and the head's pill carries the check a
     finished state carries. The check is found by its drawn path (the kit's `check`), since the icon has no name in the DOM. */
  const bar = page.locator('.run-row').first().locator('.runs-stagebar')
  await expect(bar).toHaveAttribute('aria-label', 'Empty slots (6 of 6 stages done)')
  await expect(bar).toHaveClass(/\bruns-stagebar-done\b/)
  await expect(bar.locator(':scope > [data-state="done"]')).toHaveCount(6)
  await expect(page.locator('.runs-detail-side .bn-pill .bn-icon path[d="M5 12l5 5 9-10"]')).toHaveCount(1)
})

test('a run where no answer came back says so, and claims no answer was refused a card', async ({ page }) => {
  const finished = { phase: 'done', nothing_to_join: true, nothing_written: true, nothing_answered: true, joined: false, counts: {} }
  await open(page, { runs: [runRow(finished)], detail: finished })
  await openRun(page)

  const panel = page.locator('.runs-detail-panel')
  await expect(panel).toContainText(/No (usable )?answer came back for [^.]+\. There is nothing to match\./)
  await expect(panel).not.toContainText('No answer was written to a card')
})

/* NO CARD TO JOIN IS NOT AN EMPTY SLOT. Every answer of this run was for a card it could not be written to. */
test('a run that wrote its answers to no card says so, and names no empty slot', async ({ page }) => {
  const finished = { phase: 'done', nothing_to_join: true, nothing_written: true, joined: false, counts: {} }
  await open(page, { runs: [runRow(finished)], detail: finished })
  await openRun(page)

  const panel = page.locator('.runs-detail-panel')
  await expect(panel).toContainText(
    'No answer was written to a card. At each place, the card is gone, or Banchi could not confirm that its photograph is the one this batch sent. A card still in its box can be read again from Review.',
  )
  await expect(panel).not.toContainText('empty slot')
  await expect(panel.getByRole('button', { name: /Join Again|Try again/i })).toHaveCount(0)
  await expect(page.locator('.runs-detail-head')).toContainText('No card written')
  await expect(page.locator('.run-row').first()).toContainText('No card written')

  /* THE BAR AND THE STEP MARK WEAR THE TONE OF THE PILL: the run is over, and it wrote nothing. */
  const pill = page.locator('.runs-detail-side .bn-pill-warn')
  await expect(pill).toHaveText('No card written')
  const bar = page.locator('.run-row').first().locator('.runs-stagebar')
  await expect.soft(bar).toHaveClass(/\bruns-stagebar-warn\b/)
  await expect.soft(bar).not.toHaveClass(/\bruns-stagebar-done\b/)
  await expect.soft(bar, 'no stage ran, so the bar claims no count of stages').toHaveAttribute('aria-label', 'Finished with no card written')
  const step = panel.locator('.runs-step').first()
  await expect(step).toHaveClass(/\bruns-step-done\b/)
  const mark = step.locator('.runs-step-mark')
  /* The pill lays its tint as a flat gradient over the surface, so the tint is in the image layer. */
  const tint = await pill.evaluate((el) => /linear-gradient\((rgba?\([^)]*\))/.exec(getComputedStyle(el).backgroundImage)?.[1] ?? '')
  expect.soft(tint, 'the pill lays a tint over its ground').not.toBe('')
  await expect.soft(mark, 'the step mark sits on the tint of the pill').toHaveCSS('background-color', tint)
  const ink = await mark.evaluate((el) => getComputedStyle(el).color)
  await expect.soft(bar.locator(':scope > [data-state="done"]').first(), 'the bar and the mark share one color').toHaveCSS('background-color', ink)
})

test('a collect that wrote no card claims no saved answer', async ({ page }) => {
  await open(page, { runs: [runRow(CUT_OFF)], detail: CUT_OFF })
  let collected = false
  await page.route(/\/pipeline\/runs\/[^/]+\/collect$/, (route) => {
    collected = true
    const run = runRow().run
    const child = { run, path: `/tmp/runs/${run}`, pid: 999, selection: {}, scope: null, cards: 2, argv: [] }
    return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ started: [child], failed: [] }) })
  })
  await liveDetail(page, () =>
    collected ? { phase: 'done', collected: true, saved_answers: 0, nothing_to_join: true, nothing_written: true, joined: false, counts: {} } : CUT_OFF,
  )
  await openRun(page)
  const panel = page.locator('.runs-detail-panel')
  await panel.getByRole('button', { name: /^Collect/ }).click()
  await expect(panel.getByText('Nothing new was sent.', { exact: true }).filter({ visible: true })).toHaveCount(1)
  await expect(panel.getByText(/are saved/).filter({ visible: true })).toHaveCount(0)
  await expect(panel.getByText('Answers saved', { exact: true }).filter({ visible: true })).toHaveCount(0)
})

test('a run whose cards stand outside the open sitting does not send the person to Review', async ({ page }) => {
  const finished = { phase: 'done', nothing_to_join: true, nothing_written: true, joined: false, counts: {} }
  await open(page, { runs: [runRow(finished)], detail: { ...finished, outside_sitting: true } })
  await openRun(page)

  const panel = page.locator('.runs-detail-panel')
  await expect(panel).toContainText('that its photograph is the one this batch sent.')
  await expect(panel).not.toContainText('read again from Review')
})

/* ---------------------------------------- every control does what it says, and a run says what it did */

/** A raw line no sentence of the screen would hold, so where it shows says where the raw text is. */
const RAW = 'batch msgbatch_01RawLine  290470 tokens'

/** The raw text is not on screen until "What the server said" is pressed, and is there once it is. */
async function expectRawBehindFold(page: Page, scope: string, raw: string) {
  const shown = page.locator(scope).getByText(raw).locator('visible=true')
  const fold = page.locator(scope).locator('summary').filter({ hasText: 'What the server said' }).locator('visible=true')
  await expect(fold.first(), 'there is a closed "What the server said" to open').toBeVisible()
  await expect(shown, 'the raw text is in plain view').toHaveCount(0)
  await revealServerSaid(page.locator(scope))
  await expect(shown.first(), 'the raw text is reachable behind the fold').toBeVisible()
}

test('the Identify log sits behind What the server said', async ({ page }) => {
  await open(page, { detail: { console: RAW } })
  await openFreeRun(page)
  await expectRawBehindFold(page, '.runs-detail-panel', RAW)
})

test('what a step printed sits behind What the server said, and a refusal is not explained only by it', async ({ page }) => {
  await open(page, { detail: { console: '' } })
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, exit_code: 1, step: 'join', run: runRow().run, console: RAW, dry_run: true, files: [], summary: runRow() }),
    }),
  )
  await openRun(page)
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect(page.locator('.run-result')).toBeVisible()
  await expect.soft(page.getByText('read it in the step'), 'the toast sends the person to raw output').toHaveCount(0)
  await expectRawBehindFold(page, '.run-result', RAW)
})

test('what the preflight printed sits behind What the server said', async ({ page }) => {
  await open(page, { consoleLead: `${RAW}\n` })
  await atReading(page)
  await checkCost(page)
  await expectRawBehindFold(page, '.runs-composer', RAW)
})

/* The last join queued 3 and Review holds 1 now. The list's answer carries no count of Review. */
test('a joined run counts the cards Review holds now, on its page and on its open row', async ({ page }) => {
  const joined = { phase: 'emit', joined: true, counts: { cards_in: 40, skus: 30, queued_main: 3, queued_parked: 0 } }
  await open(page, { runs: [runRow(joined)], detail: { ...joined, in_review: 1 } })
  await openRun(page)
  await expect(page.getByRole('link', { name: 'Answer 1 in the review queue' })).toBeVisible()
  await expect.soft(page.locator('.runs-detail-panel')).toContainText('30 products, 1 to review')
  await expect.soft(page.locator('.run-row').first()).toContainText('1 to review')
})

test('a claim receipt id sits behind What the server said', async ({ page }) => {
  await open(page, { claims: [claimRow({ holder_alive: false })] })
  await expect(page.locator('.claims-row')).toHaveCount(1)
  await expectRawBehindFold(page, '.claims', 'sub-20260912T090000-aaaaaa')
})

test('a Review count on a joined run closes the Runs sheet over the queue', async ({ page }) => {
  await open(page, { detail: { joined: true, counts: { cards_in: 40, skus: 30, queued_main: 3, queued_parked: 1 } } })
  await openRun(page)
  await page.getByRole('link', { name: 'Answer 3 in the review queue' }).click()
  await expect(page.locator('.review-runs-sheet'), 'the Runs sheet still covers the queue').toBeHidden()
})

test('the preview arrows wrap, and never ask for a card before the first', async ({ page }) => {
  const wire = await open(page)
  await atReading(page)
  const offsets = () => wire.filter((row) => row.path === '/pipeline/crop-preview').map((row) => (row.body as { offset?: number }).offset ?? 0)
  await expect(page.locator('.run-preview-count')).toHaveText(/card 1 of 543/)
  const asked = offsets().length
  await page.getByRole('button', { name: 'The card before this one' }).click()
  await expect.poll(() => offsets().length, 'the press asked for a preview').toBeGreaterThan(asked)
  /* The last ask is polled: an ask for the card already shown can still arrive after the press. */
  await expect.poll(() => offsets().at(-1), 'left of the first card is the last card').toBe(542)
  await page.getByRole('button', { name: 'The card after this one' }).click()
  await expect(page.locator('.run-preview-count')).toHaveText(/card 1 of 543/)
})

test('a half-typed Max edge is not sent, and the range is said in plain words', async ({ page }) => {
  await page.clock.install()
  const wire = await open(page)
  await atReading(page)
  await page.getByRole('button', { name: 'Custom' }).click()
  const edge = page.getByRole('spinbutton', { name: 'Max edge' })
  await edge.fill('9')
  await page.clock.runFor(1000)
  const composer = page.locator('.runs-composer')
  await expect(composer, 'the low end of the range is not said').toContainText(/\b256\b/)
  await expect(composer, 'the high end of the range is not said').toContainText(/\b4,?096\b/)
  await edge.fill('900')
  const edges = () => wire.filter((row) => row.path === '/pipeline/crop-preview').map((row) => (row.body as { max_edge: number }).max_edge)
  await expect.poll(() => edges().at(-1)).toBe(900)
  expect(edges().filter((value) => value < 256 || value > 4096), 'a Max edge outside 256 to 4096 was sent').toEqual([])
  /* Typed key by key, so 500 is in the box on the way to 5000. */
  await edge.fill('')
  await edge.pressSequentially('5000')
  await page.clock.runFor(1000)
  await expect.soft(page.getByRole('button', { name: 'Check cost' }), 'Check cost is offered over 5000').toBeDisabled()
  const sent = wire.map((row) => (row.body as { max_edge?: number } | null)?.max_edge)
  expect.soft(sent.filter((value) => value === 500), 'a prefix of the typed number was sent').toEqual([])
})

test('Join again does not spin the Preview button, and its answer does not claim every card matched', async ({ page }) => {
  const wire = await open(page)
  const held = gate()
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, async (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: null })
    await held.wait
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, exit_code: 0, step: 'join', run: runRow().run, console: 'joined', dry_run: false, files: [], summary: runRow() }),
    })
  })
  await openRun(page)
  await page.getByRole('button', { name: 'Join Again', exact: true }).click()
  await expect.poll(() => wire.filter((row) => row.path.endsWith('/join')).length).toBe(1)
  try {
    await expect(page.getByRole('button', { name: 'Preview' }), 'Preview spins for another button').not.toHaveAttribute('data-busy', 'true')
  } finally {
    held.open()
  }
  /* A match that sent cards to Review or parked them still ends ok. */
  await expect(page.locator('.run-result .runs-step-lede'), 'the sentence after a match').toHaveText('The match finished. Any card it sent to Review or parked is counted above.')
  await expectGround(page, 'ok')
})

test('a run with no files draws no Files disclosure', async ({ page }) => {
  await open(page, { detail: { files: [] } })
  await openRun(page)
  await expect(page.locator('.runs-steps')).toBeVisible()
  await expect(page.locator('.runs-detail-files'), 'Files opens to nothing').toHaveCount(0)
})

/* The server sends `scope: null` and `box: null` for a run over more than one box. */
test('a run over no single box is never headed Whole box, and says its card count', async ({ page }) => {
  const several = { scope: null, box: null, photographed: 12 }
  await open(page, { runs: [runRow(several)], detail: several })
  await openRun(page)
  const head = page.locator('.runs-detail-head')
  await expect(head).toBeVisible()
  await expect.soft(head, 'headed Whole box with no scope').not.toContainText('Whole box')
  /* By element: the head's parts sit side by side, so its joined text puts no space between them. */
  await expect.soft(head.locator('.bn-eyebrow > span').first(), 'the card count is not said').toHaveText(/^12 cards$/)
})

/* INTERFACE ASSUMED for the server's answer to a run with no scope box: `boxes`, the number of boxes its cards
   stand in now, sent where that is more than one, and `box_names`, their names.
   `harness/tests/t7/emit_pricing.py` pins the same names. */
test('a run whose cards stand in two boxes names the first and counts the other, in the list and the panel', async ({ page }) => {
  const spread = { scope: null, box: null, boxes: 2, box_names: ['WB1 R2', 'WB2 R1'], photographed: 12 }
  await open(page, { runs: [runRow(spread)], detail: spread })
  await expect.soft(page.locator('.run-row').first(), 'the list row').toContainText(/WB1 R2 and 1 More Box(?!es)/)
  await expect.soft(page.locator('.run-row').first()).not.toContainText('no box on record')
  await openRun(page)
  await expect.soft(page.locator('.runs-detail-h'), 'the panel head').toHaveText('WB1 R2 and 1 More Box')
  await expect.soft(page.locator('.runs-detail-panel'), 'the open run does not list its second box').toContainText('WB2 R1')
  await expect.soft(page.locator('.runs-detail-head')).not.toContainText('no box on record')
})

/* INTERFACE ASSUMED: `retired_empty`, the position keys this run's read retired as empty slots.
   `harness/tests/t7/empty_slot.py` pins the same name. */
test('a run that retired empty slots says how many and links each to its card on Inventory', async ({ page }) => {
  await open(page, { detail: { retired_empty: ['9/1', '9/3'] } })
  await openRun(page)
  const panel = page.locator('.runs-detail-panel')
  await expect(panel.locator('.runs-steps')).toBeVisible()
  await expect.soft(panel, 'the panel does not say the cards were retired').toContainText(/\b2\b[^.]*\bretired\b|\bretired\b[^.]*\b2\b/i)
  await expect(panel.locator('a[href^="#/inventory?box=9"]').locator('visible=true'), 'one link for each retired card').toHaveCount(2)
  expect(await shortestRetiredLink(page), 'a retired card’s link is too short to hit').toBeGreaterThanOrEqual(24)
})

/** The height of the shortest link to a retired card. */
async function shortestRetiredLink(page: Page) {
  const links = page.locator('.run-retired a')
  await expect(links.first()).toBeVisible()
  await settleMotion(page)
  return Math.min(...(await links.evaluateAll((all) => all.map((a) => a.getBoundingClientRect().height))))
}

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } })
  test('the links to retired cards are a thumb tall', async ({ page }) => {
    await open(page, { detail: { retired_empty: ['9/1', '9/3'] } })
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the pointer is coarse').toBe(true)
    await openRun(page)
    expect(await shortestRetiredLink(page)).toBeGreaterThanOrEqual(44)
  })
})

test('control: a run that retired nothing says nothing about retired cards', async ({ page }) => {
  await open(page, { detail: { retired_empty: [] } })
  await openRun(page)
  const panel = page.locator('.runs-detail-panel')
  await expect(panel.locator('.runs-steps')).toBeVisible()
  await expect(panel).not.toContainText(/retired/i)
  await expect(panel.locator('a[href^="#/inventory?box="]')).toHaveCount(0)
})

test('the line over the run list names a picked run and game in words, never by id or key', async ({ page }) => {
  await open(page)
  await page.route(/\/games$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ games: [{ key: 'riftbound', display: 'Riftbound' }] }) }),
  )
  await openComposer(page)
  await page.locator('.runs-starts').getByRole('button', { name: /previous run/i }).click()
  await page.locator('.bn-pick', { hasText: 'Run' }).first().click()
  await page.getByRole('listbox', { name: 'Run' }).getByRole('option', { name: /Box 9/ }).click()
  await page.locator('.bn-pick', { hasText: 'Game' }).click()
  await page.getByRole('listbox', { name: 'Game' }).getByRole('option', { name: 'Riftbound' }).click()
  const line = page.locator('.runs-scope')
  await expect(line).toContainText(/the cards of/i)
  await expect.soft(line, 'the raw run id').not.toContainText('2026-08-24-box9-01')
  await expect.soft(line, 'the box of the picked run').toContainText('Box 9')
  await expect.soft(line, 'the raw game key').not.toContainText('riftbound')
  await expect.soft(line, 'the game by its name').toContainText('Riftbound')
})

test('a games read that failed is said, or asked again when the dialog opens again', async ({ page }) => {
  await open(page)
  let asked = 0
  await page.route(/\/games$/, (route) => {
    asked += 1
    return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'The server said no.' } }) })
  })
  await openComposer(page)
  await expect.poll(() => asked).toBeGreaterThan(0)
  const before = asked
  const said = page.locator('.runs-composer').getByText(/games?\b[^.]*(could not|did not|not be read)/i)
  if ((await said.count()) > 0) return
  await page.keyboard.press('Escape')
  await expect(page.locator('.runs-composer')).toBeHidden()
  /* Not `openComposer`: a reopened dialog keeps its quote's stage, so that helper's wait does not apply. */
  await page.locator('.runs-actions').getByRole('button', { name: /^Identify/ }).click()
  await expect(page.locator('.runs-composer')).toBeVisible()
  await expect.poll(() => asked, 'no word of the failed games read, and it is not asked again').toBeGreaterThan(before)
})

test('a scope that could not be read says so beside Fetch, with Try again', async ({ page }) => {
  await open(page)
  let fail = true
  await page.route(/\/pipeline\/runs\/[^/]+\/scope/, (route) =>
    fail
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'The server said no.' } }) })
      : route.fallback(),
  )
  await openRun(page)
  await expect(fetchButton(page)).toBeVisible()
  const again = page.locator('.runs-detail-panel').getByRole('button', { name: /try again/i })
  await expect(again, 'the sentence vanished with no word and no way to ask again').toBeVisible()
  fail = false
  await again.click()
  await expect(page.locator('.run-scope-says')).toContainText('Will ask TCGplayer for')
})

test('a Copy the clipboard refuses says so', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('refused')) }, configurable: true })
  })
  await open(page, { detail: { console: RAW } })
  await openFreeRun(page)
  await revealServerSaid(page.locator('.runs-detail-panel'))
  const well = page.locator('.runs-detail-panel .runslog').first()
  await well.getByRole('button', { name: /^Copy/ }).click()
  await expect
    .poll(() => well.evaluate((el) => el.outerHTML), { message: 'the refused Copy says nothing' })
    .toMatch(/could ?n[o']t|not copied|copy failed|refused/i)
})

test('a step answered after the person moved on draws nothing on the run now open', async ({ page }) => {
  const first = runRow({ run: '2026-08-24-box9-01' })
  const second = runRow({ run: '2026-08-24-box12-01', box: 12, box_name: 'codes', scope: { box: 12, whole_box: true, cards: null } })
  await open(page, { runs: [first, second] })
  await answerRuns(page, { [first.run]: detailOf(first), [second.run]: detailOf(second) }, () => undefined)
  const held = gate()
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, async (route) => {
    await held.wait
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, exit_code: 0, step: 'join', run: first.run, console: RAW, dry_run: true, files: [], summary: first }),
    })
  })
  await page.locator(`.run-row[title="${first.run}"]`).click()
  await expectLive(page, 'Box 9')
  const asked = page.waitForRequest(/\/join$/)
  await page.getByRole('button', { name: 'Preview' }).click()
  await asked
  await page.locator(`.run-row[title="${second.run}"]`).click()
  await expectLive(page, 'codes')
  held.open()
  await expect(page.getByText(/Preview finished/).first(), 'the answer landed').toBeVisible()
  await expect(page.locator('.run-result'), 'the other run’s result is drawn on this run').toHaveCount(0)
})

/* The route's own answer while another caller holds the run's match lock (`do_run_match`). */
test('a Try again while that match is already running says so', async ({ page }) => {
  const { wire } = await openStoppedMatch(page, {
    match: () => ({ ran: false, reason: 'running', summary: runRow({ match_problem: STOPPED_MATCH }) }),
  })
  await page.locator('.run-match-problem').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length).toBe(1)
  await expect(page.getByText(/already|still (running|matching|being matched)/i).first(), 'the press did nothing and said nothing').toBeVisible()
  await expect(page.getByText('The next step is on the run.')).toHaveCount(0)
})

const NOT_RECORDED_ANSWER = {
  ran: true,
  ok: false,
  reason: 'not_recorded',
  problem: { code: 'match_not_recorded', message: 'Cards were added while this matched.', step: 'join' },
}

for (const first of [
  { name: 'got no answer', body: null },
  { name: 'recorded nothing', body: NOT_RECORDED_ANSWER },
]) {
test(`an automatic match that ${first.name} never reads Matching, and is asked again`, async ({ page }) => {
  await page.clock.install()
  let answers = false
  await open(page)
  let posts = 0
  await page.route(/\/pipeline\/runs\/[^/]+\/match$/, (route) => {
    posts += 1
    if (answers) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ran: true, ok: true, summary: runRow({ phase: 'emit' }) }) })
    if (first.body === null) return route.abort()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...first.body, summary: runRow() }) })
  })
  /* The route above is newer than the page's first ask, so load again with it in place. */
  await page.reload()
  await expect.poll(() => posts, 'the match was asked with nobody pressing').toBeGreaterThan(0)
  const row = page.locator('.run-row').first()
  await expect(row, 'the row reads Matching while nothing runs').not.toContainText('Matching')
  const before = posts
  answers = true
  await page.clock.runFor(65_000)
  await expect.poll(() => posts, `the match that ${first.name} was never asked again`).toBeGreaterThan(before)
})
}

/* ---------------------------------------------------- a run says what a press came to */

const stepBody = (over: Record<string, unknown>) =>
  JSON.stringify({ ok: false, exit_code: 1, step: 'join', run: runRow().run, console: 'the report', dry_run: false, files: [], summary: runRow(), ...over })

test('a compare that ran and found differences is not said to have failed', async ({ page }) => {
  await open(page)
  await page.route(/\/pipeline\/runs\/[^/]+\/reconcile$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: stepBody({ step: 'reconcile', differences: true, sentence: null }) }),
  )
  await openRun(page)
  await page.locator('.runs-step-head', { hasText: 'Compare' }).click()
  await page
    .locator('.runs-step', { hasText: 'For a file you uploaded by hand' })
    .locator('input[type=file]')
    .setInputFiles({ name: 'staged.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') })
  const result = page.locator('.run-result')
  await expect(result).toBeVisible()
  await expect.soft(result.locator('.runs-step-lede'), 'the sentence').toContainText(/ran and found differences/)
  await expect.soft(result, 'a compare that ran reads as one that did not').not.toContainText(/did not finish|refused/)
  await expect.soft(page.getByText('Compare found differences').last(), 'the toast').toBeVisible()
  await expect.soft(page.getByText('Compare refused'), 'the toast calls it refused').toHaveCount(0)
  await expectGround(page, 'warn')
})

/* A join that ran but recorded nothing answers `ok` with its own `sentence`, the field the route already sends. */
test('a match that was not recorded says its own sentence, and counts nothing above', async ({ page }) => {
  const sentence = '1 card was added while this matched, so match this run again.'
  await open(page)
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: stepBody({ ok: true, exit_code: 0, sentence }) }),
  )
  await openRun(page)
  await page.getByRole('button', { name: 'Join Again' }).click()
  const said = page.locator('.run-result .runs-step-lede')
  await expect(said).toContainText(sentence)
  await expect(said, 'it says cards are counted that were not recorded').not.toContainText(/counted above/i)
  await expect.soft(page.locator('.run-result .bn-pill-warn'), 'the pill of an unrecorded match').toHaveText('Match not recorded')
  await expect.soft(page.locator('.bn-toast', { hasText: 'Match not recorded' }), 'the toast of an unrecorded match').toBeVisible()
  await expect.soft(page.getByText('Match finished'), 'a match that was not recorded is called finished').toHaveCount(0)
  await expectGround(page, 'warn')
})

/** The ground the result card draws is the tint of one tone, read through the token so it holds in every theme.
 *  The tint may be the ground itself, or a layer over the surface. */
async function expectGround(page: Page, tone: 'ok' | 'warn' | 'danger') {
  const onTint = () =>
    page.locator('.run-result').evaluate((el, name) => {
      const probe = el.appendChild(document.createElement('i'))
      probe.style.background = `var(--bn-${name}-tint)`
      const tint = getComputedStyle(probe).backgroundColor
      probe.remove()
      const ground = getComputedStyle(el)
      return ground.backgroundColor === tint || ground.backgroundImage.includes(tint)
    }, tone)
  await expect.soft.poll(onTint, { message: `the result card does not stand on the ${tone} tint` }).toBe(true)
}

const PRICES_SENTENCE = 'Typed prices are missing. See Pricing.'

for (const press of [
  { name: 'Match', said: /Match did not finish\./ },
  { name: 'Preview', said: /The preview did not run\./ },
]) {
  test(`a refused ${press.name} says the server's own sentence in plain view`, async ({ page }) => {
    const wire = await open(page)
    await routeFetch(page, wire, { status: 200, body: fetchedBody() })
    await page.route(/\/pipeline\/runs\/[^/]+\/join$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: stepBody({ sentence: PRICES_SENTENCE, dry_run: press.name === 'Preview' }) }),
    )
    await openRun(page)
    await (press.name === 'Preview' ? page.getByRole('button', { name: 'Preview' }) : fetchButton(page)).click()
    const said = page.locator('.run-result .runs-step-lede')
    await expect(said).toContainText(press.said)
    await expect.soft(said, 'the sentence that names Pricing is hidden').toContainText(PRICES_SENTENCE)
    await expect.soft(said, 'a press that refuses the same way again is asked for').not.toContainText(/press it again/i)
    await expectGround(page, 'danger')
    if (press.name !== 'Preview') return
    const toast = page.locator('.bn-toast', { hasText: /refused/ })
    await expect.soft(toast, 'the toast of a refused preview names a match').toContainText('Preview refused')
    await expect.soft(toast, 'the toast promises a remedy the step may not name').not.toContainText(/what to do/i)
  })
}

for (const end of [
  { name: 'refused', status: 409, body: { error: { code: 'run_busy', message: 'The server said no.' } } },
  { name: 'cut off by a restart', status: 200, body: { ran: false, reason: 'cut_off' } },
  { name: 'not recorded', status: 200, body: NOT_RECORDED_ANSWER },
  { name: 'failed by the server', status: 503, body: { error: { code: 'store_unavailable', message: 'The server said no.' } } },
]) {
  test(`a Try again that is ${end.name} leaves the run reading Not matched`, async ({ page }) => {
    await open(page)
    let posts = 0
    await page.route(/\/pipeline\/runs\/[^/]+\/match$/, (route) => {
      posts += 1
      /* The first ask is the one with nobody pressing, and it gets no answer. */
      const answer = posts === 1 ? { status: 503, body: { error: { code: 'store_unavailable', message: 'The server said no.' } } } : end
      return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    })
    await page.reload()
    const row = page.locator('.run-row').first()
    await expect(row).toContainText('Not matched')
    await openRun(page)
    const notice = page.locator('.run-match-problem')
    const before = posts
    await notice.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => posts, 'the press reached the server').toBeGreaterThan(before)
    await expect(row, 'the row reads Matching while nothing runs').toContainText('Not matched')
    await expect.soft(notice, 'the notice that says it was not matched is gone').toContainText('not matched')
    if (end.name === 'cut off by a restart') {
      await expect.soft(page.getByText('The match stopped before it finished').first(), 'the press said nothing').toBeVisible()
    }
    if (end.name === 'not recorded') {
      const toast = page.locator('.bn-toast', { hasText: 'Match not recorded' })
      await expect.soft(toast, 'the toast does not say why').toContainText(NOT_RECORDED_ANSWER.problem.message)
      await expect.soft(page.getByText('Matched', { exact: true }), 'an unrecorded match is called Matched').toHaveCount(0)
    }
  })
}

const SAID_NO = { error: { code: 'run_busy', message: 'The server said no.' } }

for (const late of [
  /* Each press is made on a run of another kind, because the toast names each kind its own way. */
  {
    press: 'Preview',
    path: 'join',
    status: 409,
    said: /The preview did not run/,
    /* 15 answers saved, one card with no answer, and the last match took 12: the run read 14. */
    ran: { run: '2026-08-24-match-sweep-1', box_name: 'WB4 R1', scope: null, counts: { cards_in: 12 }, answered: 15, no_answer: ['9/14'] },
    heading: 'WB4 R1',
    cards: '14 Cards',
  },
  {
    press: 'fetch',
    path: 'export',
    status: 409,
    said: /The fetch did not run/,
    ran: { run: '2026-08-24-box9-01', box: null, scope: null, boxes: 2, box_names: ['WB1 R2', 'WB2 R1'] },
    heading: 'WB1 R2 and 1 More Box',
  },
  {
    press: 'match after its fetch',
    path: 'join',
    status: 503,
    said: /did not confirm the match/,
    /* Not matched yet, and every card was answered from the store: none was sent. */
    ran: { run: '2026-08-24-box9-01', photographed: 0, already_answered: 5, answered: 5, no_answer: [] },
    heading: 'Box 9',
    cards: '5 Cards',
  },
]) {
  test(`a ${late.press} that fails after another run is opened is said, and names its run`, async ({ page }) => {
    const first = runRow({ ...late.ran, created_at: '2026-08-24T14:05:00Z' })
    const second = runRow({ run: '2026-08-24-box12-01', box: 12, box_name: 'codes', scope: { box: 12, whole_box: true, cards: null } })
    const wire = await open(page, { runs: [first, second] })
    await routeFetch(page, wire, { status: 200, body: fetchedBody() })
    await answerRuns(page, { [first.run]: detailOf(first), [second.run]: detailOf(second) }, () => undefined)
    const held = gate()
    await page.route(new RegExp(`/pipeline/runs/[^/]+/${late.path}$`), async (route) => {
      await held.wait
      await route.fulfill({ status: late.status, contentType: 'application/json', body: JSON.stringify(SAID_NO) })
    })
    await page.locator(`.run-row[title="${first.run}"]`).click()
    await expectLive(page, late.heading)
    const asked = page.waitForRequest(new RegExp(`/${late.path}$`))
    await (late.press === 'Preview' ? page.getByRole('button', { name: 'Preview' }) : fetchButton(page)).click()
    await asked
    await page.locator(`.run-row[title="${second.run}"]`).click()
    await expectLive(page, 'codes')
    held.open()
    await expect(page.getByText(late.said).first(), 'the failure is said nowhere').toBeVisible()
    const toast = page.locator('.bn-toast', { hasText: late.said })
    await expect.soft(toast, 'the toast does not name the run as its row does').toContainText(late.heading)
    await expect.soft(toast, 'the toast names the run another way').not.toContainText(/free reader|a run over/i)
    /* Read once: a toast leaves by itself, so a wait on a wrong count would end on no toast and not say the count. */
    if (late.cards !== undefined) expect.soft(await toast.innerText(), 'the sentence counts other cards than the run read').toContain(late.cards)
    /* The browser runs in America/Chicago (playwright.config.ts), so 14:05 UTC reads 9:05 AM. */
    await expect.soft(toast, 'the toast does not say which day the run was').toContainText(/Aug 24\b/)
    await expect.soft(toast, 'the toast does not say what time the run was').toContainText(/9:05\s?AM/)
    await expect.soft(page.locator('.run-result'), 'the other run’s failure is drawn on this run').toHaveCount(0)
  })
}

/** Submission records the store cannot read, answered as the server answers them: a release takes the row off the
 *  list and a restore puts it back. -> the writes the page sent. */
async function stuckRecords(page: Page, holders: boolean[], lost: readonly string[] = [], unlanded: readonly string[] = [], claims: readonly ReturnType<typeof claimRow>[] = []) {
  const rows = holders.map((holder_alive, at) => ({ key: `bad-${at + 1}`, run: null, started_at: '2026-09-12T09:00:00+00:00', holder_alive }))
  const gone = new Set<string>()
  const writes: { path: string; body: unknown }[] = []
  await open(page)
  const answer = () =>
    JSON.stringify({ claims, counts: { claims: claims.length, keys: claims.length, stale: claims.length }, unreadable: rows.filter((row) => !gone.has(row.key)) })
  await page.route(/\/pipeline\/submissions$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: answer() }))
  await page.route(/\/pipeline\/submissions\/unreadable\/[^/]+\/(release|restore)$/, (route) => {
    const [, key, verb] = new URL(route.request().url()).pathname.match(/unreadable\/([^/]+)\/(release|restore)$/) ?? []
    writes.push({ path: `${key}/${verb}`, body: route.request().postDataJSON() })
    /* A press that never reached the store: nothing is written and no answer comes. */
    if (unlanded.includes(`${key}/${verb}`)) return route.abort('connectionreset')
    if (verb === 'release') gone.add(key ?? '')
    else gone.delete(key ?? '')
    /* A lost reply: the write landed, and its answer never arrives. */
    if (lost.includes(verb ?? '')) return route.abort('connectionreset')
    return route.fulfill({ status: 200, contentType: 'application/json', body: answer() })
  })
  await page.reload()
  await expect(page.locator('.claims')).toBeVisible()
  return writes
}

async function releaseFirstRecord(page: Page) {
  await page.locator('.claims').getByRole('button', { name: 'Release This Record', exact: true }).first().click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Release This Record', exact: true }).click()
  await expect(page.locator('.claims').getByText('Record released')).toBeVisible()
}

test('an unreadable send record is released on a confirm, put back by Undo, and not called stuck between', async ({ page }) => {
  const writes = await stuckRecords(page, [false])
  const panel = page.locator('.claims')
  const heading = panel.locator('#claims-heading')
  await expect(heading).toHaveText('A send is stuck')
  await releaseFirstRecord(page)
  expect(writes).toEqual([{ path: 'bad-1/release', body: { confirm: true } }])
  await expect.soft(heading, 'headed stuck after the only record was released').toHaveText('No send is stuck')
  await expect.soft(panel).toContainText('Sending is open again.')
  /* The Undo outlives the sheet: closed and opened again, with no reload of the page. */
  await page.keyboard.press('Escape')
  await expect(page.locator('.review-runs-sheet')).toHaveCount(0)
  await page.evaluate(() => (window.location.hash = '#/runs'))
  await expect(page.locator('.runs-master')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Undo' }), 'the Undo went with the closed sheet').toBeVisible()
  await panel.getByRole('button', { name: 'Undo' }).click()
  await expect.soft(panel.getByRole('button', { name: 'Release This Record', exact: true }), 'the record is back').toHaveCount(1)
  await expect.soft(heading).toHaveText('A send is stuck')
  expect(writes.map((write) => write.path), 'Undo restores the record').toEqual(['bad-1/release', 'bad-1/restore'])
})

test('a release with no answer that landed still offers Undo', async ({ page }) => {
  const writes = await stuckRecords(page, [false], ['release'])
  const panel = page.locator('.claims')
  await panel.getByRole('button', { name: 'Release This Record', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Release This Record', exact: true }).click()
  await expect(page.locator('.bn-toast').filter({ hasText: 'did not confirm' })).toBeVisible()
  await panel.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => writes.map((write) => write.path)).toEqual(['bad-1/release', 'bad-1/restore'])
})

test('an Undo with no answer that landed shows the record it put back', async ({ page }) => {
  await stuckRecords(page, [false], ['restore'])
  const panel = page.locator('.claims')
  await releaseFirstRecord(page)
  await panel.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.bn-toast').filter({ hasText: 'did not confirm' })).toBeVisible()
  await expect.soft(panel.getByRole('button', { name: 'Release This Record', exact: true }), 'the restored record is hidden').toHaveCount(1)
  await expect.soft(panel.locator('#claims-heading'), 'sending is called open while it is refused').toHaveText('A send is stuck')
  await expect.soft(panel.getByRole('button', { name: 'Undo' }), 'Undo stays for a record that is listed').toHaveCount(0)
})

test('releasing one of two unreadable records does not say sending is open', async ({ page }) => {
  await stuckRecords(page, [false, false])
  const panel = page.locator('.claims')
  await releaseFirstRecord(page)
  await expect.soft(panel, 'sending is called open with a record still unreadable').not.toContainText('Sending is open again')
  await expect.soft(panel).toContainText('sending stays stopped')
  await expect.soft(panel.locator('#claims-heading')).toHaveText('A send is stuck')
})

test('a second record’s release with no answer keeps the first record’s Undo', async ({ page }) => {
  const writes = await stuckRecords(page, [false, false], [], ['bad-2/release'])
  const panel = page.locator('.claims')
  await releaseFirstRecord(page)
  await panel.getByRole('button', { name: 'Release This Record', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Release This Record', exact: true }).click()
  await expect(page.locator('.bn-toast').filter({ hasText: 'did not confirm' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Undo' }), 'the first record’s Undo is gone').toHaveCount(1)
  await panel.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => writes.map((write) => write.path).at(-1)).toBe('bad-1/restore')
})

/* A record the store cannot read locks cards that no screen can name. So unlocking the last send beside it does not
 * head the panel unlocked, and nothing says a new send may read the cards. */
test('beside an unreadable record, unlocking the last send leaves a send stuck', async ({ page }) => {
  await stuckRecords(page, [false], [], [], [claimRow({ holder_alive: false, cards: 1, sample: ['3/1'], nothing_bought: true })])
  await page.route(/\/pipeline\/submissions\/[^/]+\/release$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ receipt: 'sub-one', run: '2026-09-12-box3-01', released: true, cards: 1, claims: [] }),
    }),
  )
  const panel = page.locator('.claims')
  await panel.getByRole('button', { name: /^Unlock 1 card/i }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: /^Unlock/ }).click()
  const notice = panel.locator('.bn-notice', { hasText: 'That card is unlocked' })
  await expect(notice, 'the unlocked card is not named').toBeVisible()
  await expect.soft(panel.locator('#claims-heading'), 'headed unlocked beside a record that still locks cards').toHaveText('A send is stuck')
  await expect.soft(panel.locator('.claims-head .bn-pill'), 'the pill calls the cards unlocked').toHaveText('Locked cards unknown')
  await expect.soft(panel, 'the notice says a new send may read the card').not.toContainText('a new send may read')
  const toast = page.locator('.bn-toast', { hasText: 'Unlocked 1 card' })
  await expect.soft(toast, 'the receipt does not say that the card is unlocked').toContainText('no longer locks it.')
  await expect.soft(toast, 'the receipt promises a send beside a record that stops every send').not.toContainText('Another send may buy')
})

test('an unreadable record whose send still runs is offered no release', async ({ page }) => {
  await stuckRecords(page, [true])
  const panel = page.locator('.claims')
  await expect(panel).toContainText('cannot be read')
  await expect.soft(panel.getByRole('button', { name: /Release/ }), 'a running send is offered a release').toHaveCount(0)
  await expect.soft(panel).toContainText('It is still running, so wait for it to stop.')
})

/* THE LIST'S OWN ERROR BANNER BELONGS TO THE OUTAGE: a good read takes it down, and the next outage puts it
   back. A refused press is a different banner, and a good read of the list leaves it. */
/** A server restart under an open live run: the list read, the run's own read and `/status` all get no answer.
 *  `meanwhile('ended')` answers the next reads with the run finished. Register after `open`. */
async function restartable(page: Page) {
  type Server = 'up' | 'down' | 'ended'
  let state = 'up' as Server
  const reads = { list: 0, run: 0 }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  let listGate: Promise<void> | null = null
  await page.route(/\/status$/, (route) => (state === 'down' ? route.abort('connectionrefused') : route.fallback()))
  await page.route(/\/pipeline\/runs$/, async (route) => {
    reads.list += 1
    await listGate
    if (state === 'down') return route.abort('connectionrefused')
    if (state === 'ended') return route.fulfill(json({ runs: [runRow()] }))
    return route.fallback()
  })
  await page.route(/\/pipeline\/runs\/[^/]+$/, async (route) => {
    reads.run += 1
    if (state === 'down') return route.abort('connectionrefused')
    if (state === 'ended') return route.fulfill(json({ ...runRow(), console: '', files: [], manifest: {} }))
    return route.fallback()
  })
  return {
    meanwhile(next: Server) {
      state = next
    },
    /** Every list read waits until the answer of this is called. */
    holdList() {
      let open = () => {}
      listGate = new Promise<void>((resolve) => {
        open = resolve
      })
      return () => open()
    },
    /** Both polls fire once more: past the list's cadence and the run's. */
    async nextReads() {
      const before = { ...reads }
      await page.clock.fastForward(21_000)
      await expect.poll(() => reads.list).toBeGreaterThan(before.list)
      await expect.poll(() => reads.run).toBeGreaterThan(before.run)
    },
    /** The list's next timer stands only once its last good answer is handled, and a banner can go before
     *  that. So one forward can come too soon: this forwards until one more list read is out. */
    async nextListRead() {
      const before = reads.list
      await expect
        .poll(
          async () => {
            await page.clock.fastForward(21_000)
            return reads.list
          },
          { message: 'the list was never read again' },
        )
        .toBeGreaterThan(before)
    },
  }
}

const LIVE_RUN = { live: true, detail: { live: true, pid: 999, phase: 'identifying', collected: false, usage: {} } }

for (const after of ['up', 'ended'] as const) {
  const run = after === 'up' ? 'still live' : 'finished meanwhile'
  test(`the error banners go when the server is back under an open run that is ${run}, and return at the next outage`, async ({ page }) => {
    await page.clock.install()
    await open(page, LIVE_RUN)
    await openRun(page)
    const server = await restartable(page)
    const banners = page.locator('.runs-trouble')
    await expect(page.locator('.run-step-money')).toHaveText('Spending now')
    await expect(banners).toHaveCount(0)

    server.meanwhile('down')
    await server.nextReads()
    await expect(page.locator('.runs-trouble:visible')).not.toHaveCount(0)

    server.meanwhile(after)
    await server.nextReads()
    await expect(banners, 'the server answered and a banner stayed').toHaveCount(0)

    server.meanwhile('down')
    await server.nextListRead()
    await expect(page.locator('.runs-master .runs-trouble'), 'a later outage was not announced').toBeVisible()

    /* The server is back before the case ends, so the shell's own offline banner is gone too. */
    server.meanwhile(after)
    await page.clock.fastForward(21_000)
  })
}

test('a failed read of the open run leaves the list banner: side by side one says it, and a run that covers the list says it itself', async ({ page }) => {
  await page.clock.install()
  await open(page, LIVE_RUN)
  await openRun(page)
  const server = await restartable(page)
  const listBanner = page.locator('.runs-master .runs-trouble')
  const runBanner = page.locator('.runs-detail-panel .runs-trouble')
  await expect(page.locator('.run-step-money')).toHaveText('Spending now')

  /* The run's read fails while the list's is still out: one outage draws no banner until both have been
     asked, so none draws in the run column and then moves. */
  server.meanwhile('down')
  const release = server.holdList()
  const runFailed = page.waitForEvent('requestfailed', (request) => /\/pipeline\/runs\/[^/]+$/.test(request.url()))
  await page.clock.fastForward(21_000)
  await runFailed
  await afterPaint(page)
  await expect(page.locator('.runs-trouble'), 'the run\'s banner drew before the list was answered').toHaveCount(0)
  release()
  await expect(runBanner, 'the run\'s own read failed').toHaveCount(1)
  await expect(listBanner, 'the run\'s failure took the list banner').toBeVisible()
  await expect(runBanner, 'one sentence is on screen twice').toBeHidden()

  /* Under 700px of sheet the open run covers the list. The sheet is narrowed rather than the window, since a
     window that narrow is a phone width. */
  const narrow = await page.addStyleTag({ content: '.review-runs-sheet { width: 640px !important; }' })
  await expect(listBanner).toBeHidden()
  await expect(runBanner).toBeVisible()
  await narrow.evaluate((style) => (style as unknown as Element).remove())

  /* Dismissing the sentence dismisses both copies of it. */
  await listBanner.getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.locator('.runs-trouble')).toHaveCount(0)

  /* The server is back before the case ends, so the shell's own offline banner is gone too. */
  server.meanwhile('up')
  await page.clock.fastForward(21_000)
})

test('Runs opened during an outage drops the box read\'s banner by itself when the server is back', async ({ page }) => {
  await page.clock.install()
  await open(page)
  let down = true
  let boxReads = 0
  await page.route(/\/(boxes|pipeline\/runs)$/, async (route) => {
    if (route.request().url().endsWith('/boxes')) boxReads += 1
    if (!down) return route.fallback()
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server could not read the store.' } }),
    })
  })
  await page.reload()
  const banner = page.locator('.runs-master .runs-trouble')
  await expect(banner).toContainText('could not read the store')

  down = false
  await page.clock.fastForward(21_000)
  await expect(banner, 'the server answered and the banner stayed').toHaveCount(0)

  /* A good answer ends the asking. */
  const settled = boxReads
  await page.clock.fastForward(60_000)
  await afterPaint(page)
  expect(boxReads).toBe(settled)
})

test('a good read of the run list leaves a refused press on screen', async ({ page }) => {
  await page.clock.install()
  await open(page)
  await openRun(page)
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'run_busy', message: 'This run is busy with another step. Wait for it to finish.' } }),
    })
  })
  let reads = 0
  page.on('response', (response) => {
    if (/\/pipeline\/runs$/.test(new URL(response.url()).pathname)) reads += 1
  })
  await page.getByRole('button', { name: 'Preview' }).click()
  const refusal = page.locator('.runs-trouble', { hasText: 'busy with another step' })
  await expect(refusal).toBeVisible()
  const before = reads
  await page.clock.fastForward(21_000)
  await expect.poll(() => reads).toBeGreaterThan(before)
  await afterPaint(page)
  await expect(refusal).toBeVisible()
})

/* THE ROW'S "SIGN IN AGAIN" ENDS WITH THE SAVE. The server keeps a stopped match's problem until the match is asked again,
   so the runs here drop it only on a match, as the store does. */
test('a run row stops saying Sign in again once a sign-in is saved', async ({ page }) => {
  const stopped: { match_problem: unknown } = { match_problem: { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch' } }
  const row = runRow(stopped)
  const detail: Record<string, unknown> = { ...stopped }
  await open(page, {
    runs: [row],
    detail,
    match: () => {
      Object.assign(row, { match_problem: null })
      detail.match_problem = null
      return { ran: true, ok: true, summary: runRow({ phase: 'emit' }) }
    },
  })
  const saves = await stubSignIn(page)
  const pill = page.locator('.run-row').first()
  await expect(pill, 'control: before the save the row says to sign in again').toContainText('Sign in again')
  await openRun(page)
  await page.locator('.run-match-problem').getByRole('button', { name: SIGN_IN_PRESS }).click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await expect(pill, 'the row no longer asks for the sign-in that was saved').not.toContainText(/sign in again/i)
})

/* UNDO TAKES THE SAVE BACK, so the stop that it answered is said again. The match is held open, so the run keeps its problem. */
test('Undo of a saved sign-in says the stopped match again, with its press', async ({ page }) => {
  const problem = { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch' }
  await open(page, { runs: [runRow({ match_problem: problem })], detail: { match_problem: problem }, match: () => new Promise(() => {}) })
  const saves = await stubSignIn(page)
  await openRun(page)
  const notice = page.locator('.run-match-problem')
  await notice.getByRole('button', { name: SIGN_IN_PRESS }).click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await undoSignIn(page)
  await expect(notice, 'after Undo the panel does not say the stop again').toContainText('The TCGplayer sign-in has expired')
  await expect(notice.getByRole('button', { name: SIGN_IN_PRESS }), 'and offers no press').toBeVisible()
})

/* A STOP THAT THE SERVER NAMES NO LATER SAVE FOR IS NEWER THAN THE SAVE, so a switch of runs and back says it. */
test('a match refusal with no later save is said again after a switch to another run and back', async ({ page }) => {
  const problem = { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch' }
  const first = runRow({ match_problem: problem })
  const other = runRow({ run: '2026-08-24-box8-01', box: 8, phase: 'emit' })
  await open(page, { runs: [first, other], detail: { match_problem: problem }, match: () => new Promise(() => {}) })
  await page.route(/\/pipeline\/runs\/2026-08-24-box8-01$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...other, console: '', files: [], manifest: {} }) }),
  )
  const saves = await stubSignIn(page)
  await openRun(page)
  const notice = page.locator('.run-match-problem')
  await notice.getByRole('button', { name: SIGN_IN_PRESS }).click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await page.locator(`.run-row[title="${other.run}"]`).click()
  await expect(notice, 'control: the other run holds no stop').toHaveCount(0)
  await page.locator(`.run-row[title="${first.run}"]`).click()
  await expect(notice, 'the stop is not said after the switch').toContainText('The TCGplayer sign-in has expired')
})

const OPEN_READ = { phase: 'identify', collected: false, batch_ids: ['msgbatch_a'], counts: { cards_read: 1, cards_out: 1 }, usage: {} }

/* A SAVE MADE BEFORE A RELOAD, OR OUTSIDE THE PAGE. The server names it on the stopped match (`signed_in_at`), so the run
   is asked again and its old refusal is not said. The match is held open, so the run still carries the problem. A run whose
   read is still open can carry such a stop too, about the cards that it has saved. */
for (const [saved, over] of [[true, {}], [false, {}], [true, OPEN_READ], [false, OPEN_READ]] as const) {
  const what = saved ? 'a later save answers is asked again and not said as expired' : 'no save answers stays said and is not asked'
  const openRead = 'phase' in over
  test(`a match problem that ${what}, on a fresh page${openRead ? ', its read still open' : ''}`, async ({ page }) => {
    const problem = { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch', ...(saved ? { signed_in_at: 1790000000 } : {}) }
    const wire = await open(page, {
      runs: [runRow({ ...over, match_problem: problem })],
      detail: { ...over, match_problem: problem },
      match: () => new Promise(() => {}),
    })
    const asked = () => wire.filter((one) => one.path.endsWith('/match') && one.method === 'POST')
    const pill = page.locator('.run-row').first()
    await openRun(page)
    if (openRead) await identifyStep(page)
    if (!saved) {
      /* An open read's pill counts its cards instead. */
      if (!openRead) await expect(pill, 'the row does not say the sign-in that stopped it').toContainText('Sign in again')
      await expect(page.locator('.run-match-problem'), 'the panel does not say the problem').toBeVisible()
      expect(asked(), 'a problem that stands was asked again').toHaveLength(0)
      return
    }
    await expect.poll(() => asked().length, { message: 'the match is not asked again after the later save' }).toBe(1)
    expect(asked()[0]?.body, 'the ask does not say it is asked over the recorded problem').toMatchObject({ retry: true })
    await expect(pill, 'the row still says to sign in again').not.toContainText(/sign in again/i)
    await expect(page.locator('.run-match-problem'), 'the panel still says the old refusal').toHaveCount(0)
  })
}

/* THAT ASK CAN GET NO ANSWER. The stop is hidden then, since a save answers it, so what went wrong is said in its place. */
test('an open read whose saved cards are asked for again with no answer says they were not matched, with a press', async ({ page }) => {
  const problem = { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch', signed_in_at: 1790000000 }
  const wire = await open(page, {
    runs: [runRow({ ...OPEN_READ, match_problem: problem })],
    detail: { ...OPEN_READ, match_problem: problem },
    matchFailure: { status: 503, code: 'store_unavailable' },
  })
  await expect.poll(() => matchPosts(wire).length, 'control: the match is asked again').toBeGreaterThan(0)
  await openRun(page)
  await identifyStep(page)
  const notice = page.locator('.run-match-problem')
  await expect(notice, 'nothing says that the saved cards are not matched').toContainText('The cards were not matched yet.')
  const before = matchPosts(wire).length
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => matchPosts(wire).length, 'the press reached the server').toBeGreaterThan(before)
})

/* THE SET LIST. `GET /tcg/sets` (`do_tcg_sets`) answers 200 with an empty list and the fetch's own code as `reason`. */
async function openSetList(page: Page, answer: () => Promise<unknown>): Promise<Locator> {
  await open(page)
  await page.route(/\/tcg\/sets\?/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(await answer()) }),
  )
  await openRun(page)
  await openJoinOptions(page)
  await page.locator('.run-scope-choices').getByText('Only the sets you tick').click()
  const box = page.locator('.run-scope-sets')
  await expect(box, 'control: the set list is drawn').toBeVisible()
  return box
}

const noSets = (reason: string, message: string) => ({ game: 'riftbound', sets: [], reason, message })

test('a set list that is still being read says nothing about signing in', async ({ page }) => {
  let asked = 0
  const box = await openSetList(page, () => {
    asked += 1
    return new Promise(() => {})
  })
  await expect.poll(() => asked, { message: 'control: the list was asked for' }).toBe(1)
  await expect(box).not.toContainText(/sign[- ]?in/i)
})

test('a set list TCGplayer did not answer for does not blame the sign-in', async ({ page }) => {
  let asked = 0
  const box = await openSetList(page, async () => {
    asked += 1
    return noSets('tcg_unreachable', 'Could not reach store.tcgplayer.com. Nothing was read.')
  })
  await expect.poll(() => asked, { message: 'control: the list was asked for' }).toBe(1)
  await expect(box, 'the box says why there is no list').toContainText(/\w/)
  await expect(box).not.toContainText(/sign[- ]?in/i)
})

/* THE MATCH STEP HOLDS ONE SIGN-IN PRESS. A stopped match's notice has it, so a set list that the same sign-in stopped sends
   him there, and keeps a press to read the list again. A save settles it, so the list is then read by itself. */
test('a set list that the sign-in of a stopped match stopped too offers no second sign-in press', async ({ page }) => {
  const problem = { code: 'tcg_session_expired', message: 'The sign-in has expired.', step: 'fetch' }
  let saves = () => 0
  let asked = 0
  await open(page, { runs: [runRow({ match_problem: problem })], detail: { match_problem: problem }, match: () => new Promise(() => {}) })
  await page.route(/\/tcg\/sets\?/, async (route) => {
    asked += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        saves() > 0 ? { game: 'riftbound', sets: [{ name: 'Origins', id: '24344' }], reason: null, message: null } : noSets('tcg_session_expired', 'The saved session has expired.'),
      ),
    })
  })
  saves = await stubSignIn(page)
  await openRun(page)
  await openJoinOptions(page)
  await page.locator('.run-scope-choices').getByText('Only the sets you tick').click()
  const box = page.locator('.run-scope-sets')
  await expect(box, 'control: the box says that there is no list').toContainText('The set list was not read')
  const panel = page.locator('.runs-detail-panel')
  await expect(panel.getByRole('button', { name: SIGN_IN_PRESS }), 'the step offers one sign-in twice').toHaveCount(1)
  const press = page.locator('.run-match-problem').getByRole('button', { name: SIGN_IN_PRESS })
  await expect(press, 'the match keeps its press').toBeVisible()
  const before = asked
  await box.getByRole('button', { name: 'Try Again' }).click()
  await expect.poll(() => asked, { message: 'the press does not read the list again' }).toBeGreaterThan(before)
  await press.click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await expect(box, 'after the save the set list is not read again by itself').toContainText('Origins')
  await expect(box, 'and still says the list was not read').not.toContainText('The set list was not read')
})

test('a set list an expired sign-in stopped offers the sign-in press, and is read again after the save', async ({ page }) => {
  let asked = 0
  let saves = () => 0
  const box = await openSetList(page, async () => {
    asked += 1
    return saves() === 0
      ? noSets('tcg_session_expired', "TCGplayer sent the download to its sign-in page, so the saved session has expired.")
      : { game: 'riftbound', sets: [{ name: 'Origins', id: '24344' }], reason: null, message: null }
  })
  saves = await stubSignIn(page)
  const scope = page.locator('.run-scope')
  await expect(scope.getByRole('button', { name: SIGN_IN_PRESS }), 'the set list offers the sign-in press').toBeVisible()
  await signInThenTriedAgain(scope, saves, () => asked, /try again|read/i)
  await expect(box, 'and the sets are listed').toContainText('Origins')
})

/* `#/runs` opens Review with the Runs sheet over it, and nothing is offered under an open layer. */
test('a newer build is not offered on the Runs sheet, and the next plain screen offers it', async ({ page }) => {
  await pageBuiltFrom(page, () => 'build-1')
  await open(page)
  await openScreen(page, PLAIN_SCREEN)
  const poll = await serverNames(page, { boot: 'boot-1', build: 'build-2' }, SERVER_STATUS)
  await poll()

  await openScreen(page, VIEW_ROUTE.slice(1))
  await expect(page.locator(VIEW)).toBeVisible()
  await afterPaint(page)
  await expect(offerReload(page), 'the offer was posted under the open Runs sheet').toHaveCount(0)

  await offered(page, poll, 'the plain screen after the Runs sheet has no offer', PLAIN_SCREEN)
})
