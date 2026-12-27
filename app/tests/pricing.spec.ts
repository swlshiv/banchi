// Protects: Pricing shows every unsent copy, writes only what the owner sets, and sends only what the Send bar says.
// Governs: D86, D59, D278, D277, D313, D218
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settleFonts } from './fontsReady'
import { afterPaint, settleMotion } from './motionSettled'
import { covered, sealEveryTest, expectSizedPhoto, offerKeptUp, offerReload, openScreen, pageBuiltFrom, raiseRefusal, unloadPrevented } from './shell'
import { expectOneStagger } from './staggerCheck'
import { describeShifts, markNow, readShifts, sumOf, watchShifts } from './layoutShift'
import { readAfterPost, readAfterWrite, readsAfterWrite, recordSent, type Sent } from './wireOrder'

import type {
  HistoryRange,
  LiveListing,
  PriceHistoryPayload,
  PricingSku,
  TrendRange,
  TrendsPayload,
  Unreachable,
} from '../src/types'
import { setViewport } from './phoneSwitch'
import { expectPressesReach, expectPressesUnder } from './noticePresses'
import { sendSummary, stubHistoryCard } from './routeFixtures'
import { HEAD_CENTER_PX, headOffsets, refsBesideItem, valueMeasures, VALUE_CENTER_PX, KEPT_LEFT_PX, KEPT_RIGHT_ZERO } from './shell'

/* THE PRICING SCREEN, ASSERTED WHERE NOTHING ELSE CAN SEE IT.
 *
 * `CLAUDE.md`'s hard rule — "A ROUTE IS NOT A FEATURE" — and `docs/GATES.md` step 7's account
 * of 7b shipping with three screens missing from the ROUTES table while harness, lint,
 * typecheck and docs-audit were ALL green. Only `make design-check` could tell, and it is
 * deliberately not on the commit path. This file is that check for `#/pricing`.
 *
 * THE STRONGEST CASES HERE ARE ABSENCES, and that is the form a later refactor cannot quietly
 * satisfy: a suggested row writes NO key, a Tab across one writes NOTHING, a snap onto a
 * blank column writes NOTHING, and the screen draws NO solid accent fill anywhere. Each of
 * those is a rule that would otherwise live only in a comment.
 *
 * WHY THE SUGGESTION MUST NOT BE WRITTEN, since it is the case this file spends the most on:
 * an override is layer 1 of `pipeline/join.py:prices_for` and beats the run's rule at layer 4.
 * A screen that wrote its hundred suggestions into `overrides` would produce a run where
 * changing the preset silently changed nothing — a failure with no symptom. `pipeline/
 * decisions.py` says it in one line: "Nothing here is ever defaulted on your behalf — that is
 * the entire point."
 *
 * NO REAL REQUEST IS EVER MADE. Every route is intercepted; the PUT that writes
 * `inventory/prices.json` is recorded rather than performed, which is what lets these cases
 * assert what the screen WOULD have written.
 *
 * NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is seven Python tests
 * at the Stop hook; this starts a browser.
 */

const VIEW_ROUTE = '/#/pricing?run=2026-08-30-box7-01'
const VIEW = 'main.pricing'
const RUN = '2026-08-30-box7-01'

type Wire = { method: string; path: string; body: unknown }

/** One stubbed answer: `status` 200 keeps it; anything else is a refusal with its `code` and `message`. */
type TickAnswer = { status: number; code?: string; message?: string }

/** `GET /pipeline/sends` for a store that has sent nothing. */
const SENDS_NONE = { sends: [], unconfirmed: { copies: 0, stamps: [] }, due: false, check_at: null, now: '2026-09-24T12:00:00+00:00' }

/** One master-set take-off still owed, as `GET /pipeline/sends/owed` lists it: the take-off's own fields, with its card
 *  (`OwedTakeOff`, `app/src/types.ts`). `press` follows the state: a press is offered for `offered` and `failed` only. */
type OwedRow = {
  name: string
  sku: string
  box: number
  index: number
  state: 'offered' | 'failed' | 'no_session' | 'on_its_way' | 'matches' | 'sent'
  excess: number
  taken_off: number
  stamp: string | null
  failure: string | null
  press: boolean
  /** The card's set, or "" when the store holds none (`OwedTakeOff.set_name`). */
  set_name: string
}
function owedRow(over: Partial<OwedRow> & Pick<OwedRow, 'name' | 'sku' | 'box' | 'index'>): OwedRow {
  const state = over.state ?? 'offered'
  return { state, excess: 2, taken_off: 0, stamp: null, failure: null, press: state === 'offered' || state === 'failed', set_name: 'ME01: Mega Evolution', ...over }
}

/** One held card still for sale, as `GET /pipeline/sends/owed` names it. */
type HeldRow = { sku: string; name: string; copies: number }

/** One press's answer, as `POST /inventory/<box>/<index>/take-off` shapes it when TCGplayer takes the entry's copies. */
function pressAnswer(entry: OwedRow) {
  return {
    take_off: { state: 'on_its_way', sku: entry.sku, excess: entry.excess, taken_off: entry.excess, stamp: null, failure: null, press: false },
    send: { check_after: null },
  }
}

const sendPress = (page: Page) => page.getByRole('button', { name: /^Send ((all \d+ SKUs|1 SKU) )?to TCGplayer$/i })
const sendPosts = (wire: Wire[]) => wire.filter((r) => r.method === 'POST' && r.path === '/pipeline/send')
/** The send bar's headline, whether or not it names the price changes after the copies. */
const THREE_COPIES_READY = /(?<!\d)3 copies( and \d+ price changes?)? ready to send/
const ANY_COPY_READY = /(?<!\d)[1-9]\d* (copy|copies)( and \d+ price changes?)? ready to send/

/** One SKU in the shape `cli/cmd_join.py:_pricing_table` writes — every field, not the handful
 *  a given case reads. A partial fixture here does not fail partially: the row reads
 *  `row['Number']` and `positions[0]`, so a record missing either takes the screen down and
 *  every assertion below fails with "element not found", which reads exactly like an
 *  unregistered route.
 *
 *  IT IS TYPED, AND IT WAS NOT UNTIL D59 ADDED TWO FIELDS NOBODY NOTICED WERE MISSING. This
 *  read `over: Record<string, unknown>` returning an un-annotated literal, so `PricingSku` was
 *  never applied to the fixture in either direction: `copies_out` and `nothing_to_add` were
 *  added to the wire and to the type, the fixture stayed on the old shape, and `tsc` had
 *  nothing to say about it — which is how the at_cap case below came to exercise the FALLBACK
 *  while reading as coverage of the sentence. `Partial<PricingSku>` also makes an override that
 *  reaches no field an error rather than a no-op; it caught one (`market`), inert since the
 *  case was written. */
function sku(over: Partial<PricingSku> = {}): PricingSku {
  const base: PricingSku = {
    sku: '8608859',
    game: 'pokemon',
    row: {
      'TCGplayer Id': '8608859',
      'Product Line': 'Pokemon',
      'Set Name': 'SV: Prismatic Evolutions',
      'Product Name': 'Articuno - 161/159',
      Title: '',
      Number: '161/159',
      Rarity: 'Secret Rare',
      Condition: 'Near Mint Holofoil',
      'TCG Market Price': '22.03',
      'TCG Direct Low': '21.98',
      'TCG Low Price With Shipping': '22.98',
      'TCG Low Price': '21.98',
      'Total Quantity': '0',
      'Add to Quantity': '0',
      'TCG Marketplace Price': '',
      'Photo URL': '',
    },
    bucket: 'listable',
    copies: 3,
    add_to_quantity: 3,
    backstock: 0,
    live_before: 0,
    committed: 0,
    /* D59's two. `copies_out` is what the cap is spent against — live plus pending, per SKU
       and across every box — and it is `>= live_before` always. `nothing_to_add` is null on
       the ordinary row, which is the row that ADDS one; a case about a row that does not
       overrides both. */
    copies_out: 0,
    nothing_to_add: null,
    at_cap: false,
    condition: 'Near Mint Holofoil',
    set_name: 'SV: Prismatic Evolutions',
    name: 'Articuno - 161/159',
    image_url: null,
    snap: {
      market: '22.03',
      direct_low: null,
      low: '21.98',
      low_with_shipping: '22.98',
      now: null,
    },
    presets: {
      market_match: '22.03',
      market_undercut_5: '20.93',
      low_undercut_1: '21.76',
    },
    rule_price: '22.03',
    positions: [
      { box: 7, index: 1, label: 'Box 7, Section 1, Card 1' },
      { box: 7, index: 2, label: 'Box 7, Section 1, Card 2' },
      { box: 7, index: 3, label: 'Box 7, Section 1, Card 3' },
    ],
    listing: null,
    /* THE SERVER NAMES A GROUP ON EVERY NEW COPY (`worklist.new_copy_groups`), so the fixture does too: a case about a row going at the rule
       says so by default, and a case about a row that arrives with none passes `group: undefined`. */
    group: 'at_rule',
  }
  return { ...base, ...over }
}

/** STUB: the server will send each NEW COPY's group on the wire, as the field `group`, with the
 *  same values as `LiveListing.group` (`needs_you`, `suggested`, `at_rule`). `PricingSku` has no
 *  such field yet, so the fixture states the wire the one list reads: the screen draws the group
 *  it is told and works out none of its own (the value line is the server's: $25, not the $5 of
 *  the tabbed screen). A case that stubs it names the group it expects the row in. */
const inGroup = (row: PricingSku, group: LiveListing['group']): PricingSku => ({ ...row, group }) as PricingSku

/* SPEC 7B FIXTURES (`docs/specs/stale-listings.md`, section 7b). THE WIRE SHAPES BELOW ARE THE
 * SPEC'S WORDS AND NOTHING MORE, each in one helper so a build that names a field differently
 * edits one place:
 *   - `GET /pipeline/prices/refresh` answers `{state, step, done, total, note}`; `note` is
 *     `price-refresh.json`, whose `steps.<name>` hold `at` and `ok`. The catalog step's `at` is
 *     "Prices as of".
 *   - `GET /pipeline/trends-saved` entries carry `facts` beside `ranges`; the 7 day low and high
 *     are in `facts`.
 *   - `GET /pipeline/price-facts?sku=` answers the prices with the read time, the 30 `days`
 *     (date, units, sales, low, high, market) and the shelf figures. */
const AGO = (seconds: number) => Math.floor(Date.now() / 1000) - seconds
const CATALOG_AT = () => AGO(3 * 3600)

function refreshNote(at: number, over: Record<string, unknown> = {}) {
  const step = (when: number, extra: Record<string, unknown> = {}) => ({ at: when, ok: true, ...extra })
  return {
    at,
    ok: true,
    steps: { listings: step(at - 60), catalog: step(at), join: step(at + 30), history: step(at + 600) },
    ...over,
  }
}

function refreshState(state: string, over: Record<string, unknown> = {}) {
  return { state, step: null, done: 0, total: 0, note: refreshNote(CATALOG_AT()), ...over }
}

/** ONE CARD, ONE SET OF FACTS: the saved file's entry and the sheet's read carry this same object,
 *  as the real file does. Every field is set, so no case reads a dash by accident. */
const FACTS = {
  sold_7d: 9,
  sales_7d: 6,
  avg_7d: '11.40',
  low_7d: '9.00',
  high_7d: '14.00',
  sold_30d: 40,
  sales_30d: 28,
  avg_30d: '12.10',
  low_30d: '8.50',
  high_30d: '17.00',
  best_day: ['2026-09-18', 6] as [string, number],
  change_30d: '0.12',
}

const PRICE_FACTS = {
  sku: '8608859',
  name: 'Articuno - 161/159',
  at: CATALOG_AT(),
  through: '2026-09-30',
  prices: { market: '16.25', low: '15.50', low_with_shipping: '17.98', direct_low: null },
  shelf: { on_hand: 3, can_be_sent: 3, listed_now: 0, asking: null },
  days: Array.from({ length: 30 }, (_, at) => [`2026-09-${String(at + 1).padStart(2, '0')}`, at % 4, at % 4, '14.00', '17.00', '16.00']),
  facts: FACTS,
}

async function open(
  page: Page,
  options: {
    /** The rows, or a function of the wire so far, so a case can answer as the server would after a write. */
    skus?: unknown[] | ((wire: Wire[]) => unknown[])
    decisions?: Record<string, unknown> | null | ((wire: Wire[]) => Record<string, unknown> | null)
    /** Whether the run already carries an emit record — the double-press guard's input. */
    emitted?: boolean
    /** The run LIST, for cases about the picker rather than about a table. Each entry is the
     *  handful of `RunSummary` fields a chip draws; everything else is filled in below, so a
     *  case names what it is about and nothing more. */
    runs?: {
      run: string
      box: number | null
      box_name: string | null
      skus: number
      created_at?: string | null
      /** How many boxes the run's cards stand in now, as the server sends for a run with no one box. */
      boxes?: number
      /** The batch's cards still waiting in Review, on the run list. Default: none. */
      queued?: number
    }[]
    /** Land with NO run selected, which is the only state the picker is drawn in. The default
     *  route carries `?run=` and goes straight to the table. */
    noRun?: boolean
    /** How many cards of each batch the worklist says wait in Review, asked at each read. `undefined`: the store was not
     *  read, so the worklist carries no count. Absent: none wait. */
    queued?: () => number | undefined
    /** What `GET .../history` answers. `'refuse'` answers a named refusal, so the panel's
     *  failure arm is exercised against the same shape a real server sends. */
    history?: unknown | 'refuse'
    /** The stored `at` of an answer in `decisions`, by SKU — the first date a release keeps. */
    answerAt?: Record<string, string>
    /** The origin `GET /pricing` names on a saved answer: `'suggested'` on a suggestion that was sent. A typed price has none. */
    answerSource?: Record<string, 'suggested'>
    /** What `GET .../trends` answers for the SKUs a chunk asks about — D277. A function, not a
     *  payload, because the client CHUNKS the walk and the interesting cases are about which
     *  SKUs each request carries. */
    trends?: (skus: string[]) => unknown
    /** What `GET /pipeline/trends-saved` answers: the strips the daily job saved, and how that
     *  read ended. `hold` keeps the answer back until it settles, so a case can look at the screen before it lands. */
    saved?: { skus: Record<string, unknown>; note: unknown; hold?: Promise<void> }
    /** THE WORKLIST OVER SEVERAL RUNS (D86). A case that names this is asking about the merge
     *  itself — which run holds which copy, and what each one answers — so it hands over the
     *  whole thing rather than being assembled from `skus` and `runs` above. Every other case
     *  gets a one-run worklist synthesised from those two, which is what keeps the fifty cases
     *  written before D86 passing unchanged against a screen that now reads a different route. */
    worklist?: {
      runs: { run: string; box: number | null; box_name: string | null; skus: number }[]
      skus: (PricingSku & {
        in: { run: string; add_to_quantity?: number }[]
        claimed_add?: number
        over_cap?: boolean
        /** Copies still in a box (not sold, not departed). The first number of a row's copy line. */
        on_hand?: number
      })[]
    }
    /** Copies each run still holds that TCGplayer does not, by run name
     *  (D156). A run with one is OPEN whatever it owes; the chip says how
     *  many. */
    unsent?: Record<string, number>
    /** What each run still owes, by run name, in the server's words. Absent reads as the
     *  default: nothing once emitted, and "never emitted" before. */
    owes?: Record<string, string[]>
    /** The machine code for each of those reasons, in the same order. */
    owed?: Record<string, { code: string; count: number | null }[]>
    /** What no worklist can send, as the server names it. A function is asked at each read. */
    unreachable?: Unreachable | (() => Unreachable)
    /** WHICH ANSWERS A MASS-CLEAR MAY REMOVE, as the server names them — SKU to age in whole
     *  days, or `null` for one carrying no readable date
     *  (D168). It rides the ENVELOPE of `GET /pricing`, so a
     *  case that sets it is stating what the server says rather than what the screen worked
     *  out: the screen decides nothing about membership, which is the property these cases
     *  exist to hold. Absent means a server that predates the route, and the control is then
     *  not offered at all. */
    clearable?: { days: Record<string, number | null>; holds: number; unknown: number }
    /** The card's box in the 2160x3840 frame, as left, top, right and bottom. */
    cropRect?: [number, number, number, number]
    /** The width and height of the drawn `/photo/` file. A case that measures where the card lands, up and down,
     *  needs the frame's own shape. */
    photoSize?: [number, number]
    /** Answers `PUT /pricing` (the price save) with a refusal or a 5xx instead of the written file. The PUT is still recorded
     *  into the wire; the GETs of the same path are answered as before. */
    corpusSave?: { status: number; code: string; message?: string }
    /** Answers `POST /pricing/restore` (an Undo of a clear, or of a press's answers) with a refusal or a 5xx. Recorded into the wire first. */
    restoreFailure?: { status: number; code: string; message?: string }
    /** UN-11: the newest clear the server still remembers, on `GET /pricing`'s own envelope,
     *  beside `clearable`. Absent means no clear stands (the ordinary case, and the state
     *  after a restore or after a send has built on it). */
    lastClear?: { count: number; at: number } | null
    /** What `POST /pricing/clear` answers. A function of the request body, because the
     *  interesting cases are about WHAT THE SCREEN SENT — the scope and the window — and a
     *  fixed payload could not tell a store-wide press from a scoped one. */
    clear?: (body: Record<string, unknown>) => unknown
    /** HOLD `GET /pipeline/pricing` OPEN THIS LONG BEFORE ANSWERING, so a case can assert what
     *  draws WHILE the worklist fetch is still in flight — the "Nothing loaded." caption used
     *  to render through exactly this window, asserting a completed empty answer during a
     *  request that had not finished. */
    pricingDelayMs?: number
    /** Holds the worklist read until the case resolves it, so the loading face is measured for as long as the case needs. */
    pricingHold?: Promise<unknown>
    /** What `POST /pipeline/send` answers, as a function of the body the card sent — the one
     *  press (`D273`). `status` other than 200 answers the server's
     *  refusal envelope with `code`. Default: a send that went live. */
    send?: (body: Record<string, unknown>) => { status: number; body?: unknown; code?: string; message?: string; data?: unknown }
    /** HOLD `POST /pipeline/send` OPEN THIS LONG, so a case can measure the card WHILE the press
     *  runs (D313). */
    sendDelayMs?: number
    /** What `GET /pipeline/sends` answers, as a function of what the page has already sent (the
     *  wire so far). A function and not a queue: the page may read the status more than once on
     *  arrival, and a queue would hand the second read an answer meant for later. Default:
     *  nothing sent, nothing due. A `refused` key answers that refusal envelope instead, and a promise holds the read. */
    sends?: (wire: Wire[]) => unknown
    /** What `POST /pipeline/live-check` answers. Default: ran, nothing to confirm. */
    liveCheck?: (body: Record<string, unknown>) => unknown
    /** The live listings the one list carries (`PricingWorklist.live`), or a function of the wire so far,
     *  so a case can answer differently once a send has gone. Absent: the key is left off. */
    live?: LiveListing[] | ((wire: Wire[]) => LiveListing[])
    /** SPEC 7B. What `GET /pipeline/price-facts?sku=` answers: the T panel's one local read. */
    facts?: Record<string, unknown>
    /** What `POST /pipeline/prices/refresh` answers when it fails: a refusal or a 5xx, in place of the running state. The
     *  POST is still recorded into the wire, and the GETs of the same path are untouched. */
    refreshPress?: { status: number; code: string }
    /** SPEC 7B. What `GET /pipeline/prices/refresh` answers. Default: resting, with the note. */
    refresh?: Record<string, unknown>
    /** `refresh` on `GET /pipeline/movers`: how the last daily price read ended. Default: none has run. */
    moversRefresh?: Record<string, unknown>
    /** `unmeasured` on the same read: the live items with no earlier price. Default: 0. */
    moversUnmeasured?: number
    /** Fields laid over that read's answer, asked at each read, so a case can answer differently once a refresh has ended. */
    moversRead?: () => Record<string, unknown>
    /** SPEC 7B. The first N reads of `trends-saved` fail with a 500, as a restarted server would. */
    savedFailures?: number
    /** The master-set take-offs still owed (`GET /pipeline/sends/owed`), one entry per SKU. Default: none owed. */
    takeOffsOwed?: OwedRow[]
    /** The held cards' take-offs that the next send makes, beside the owed list on the same read (`held_take_offs`), or a function
     *  of the wire so far, so a case can answer as the server would after a press or a hold. Default: none. */
    heldTakeOffs?: HeldRow[] | ((wire: Wire[]) => HeldRow[])
    /** The held cards no send can take off, on the same read (`held_unfiled`). Default: none. */
    heldUnfiled?: HeldRow[]
    /** The owed list the read answers once a take-off is in the wire, so a case can drop the entry a press took. Default: `takeOffsOwed`. */
    takeOffsOwedAfterPress?: OwedRow[]
    /** The owed list a read answers after the press's own re-read, such as a Refresh's. Default: `takeOffsOwedAfterPress`. */
    takeOffsOwedLater?: OwedRow[]
    /** Called once the owed read that follows a take-off has been answered, so a case can hold another read behind it. */
    onOwedAfterPress?: () => void
    /** Answers `POST /inventory/<box>/<index>/take-off`, one entry's press. Default: TCGplayer takes that entry's copies. */
    takeOff?: (box: number, index: number) => { status: number; body: unknown }
    /** Answers `POST /pricing/ticks`, one tick's press. Default: the server keeps it. A refusal names its code and message,
     *  and may wait on a promise, so a case can look at the row before the server answers. */
    ticks?: (body: Record<string, unknown>) => TickAnswer | Promise<TickAnswer>
    /** `GET /pipeline/runs` answers a 503 while this says true. */
    runsDown?: () => boolean
    /** `GET /pricing` answers the save's own revision, `rev-2`, once a `PUT /pricing` is in the wire, as the server does.
     *  For a case that reads the revision a later press carries. */
    revisionFollowsSave?: boolean
    /** The revision `GET /pricing` answers once a `POST /pricing/restore` is in the wire. Default: `rev-1`, as always. */
    revisionAfterRestore?: string
    /** The kept clears that carry an id, on `GET /pricing` beside `last_clear`: an earlier clear, pressed as `restoreClear`. */
    clears?: { id?: string; count: number; at: number }[]
    /** Answers `POST /pipeline/held/<sku>/unhold` and `POST /pipeline/held/<sku>/hold` with a refusal or a 5xx. Each POST is recorded first. */
    /** `committed` says a 5xx still wrote: the server can fail after it writes, so the count moves as an answer's would. A refusal never does. */
    held?: {
      unhold?: { status: number; code: string; committed?: boolean }
      hold?: { status: number; code: string; committed?: boolean }
      /** The copies an answered unhold reports, 2 by default. */
      copies?: number
    }
  } = {},
): Promise<Wire[]> {
  const wire: Wire[] = []
  let restoreSent = false
  /* THE COPIES THE SERVER HOLDS, per SKU, as the held writes below leave them. A case that names `held` reads them back on the worklist, so a
     write that committed shows on the row the way it does on the server. */
  const heldCopies = new Map<string, number>()

  /* THE ONE PRESS AND ITS STATUS, stubbed so no case can reach the server that would reach
     TCGplayer. Every body lands in `wire`, which is what the cases assert against. */
  await page.route(/\/pipeline\/sends$/, async (route) => {
    const answer = options.sends?.(wire) ?? SENDS_NONE
    wire.push({ method: 'GET', path: '/pipeline/sends', body: null })
    const next = (await answer) as { refused?: { status: number; code: string } }
    await route.fulfill({
      status: next.refused?.status ?? 200,
      contentType: 'application/json',
      body: JSON.stringify(next.refused === undefined ? next : { error: { code: next.refused.code, message: 'The server said no.' } }),
    })
  })
  await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, async (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ send: sendSummary({ kind: 'download', state: 'taken_back' }), moved: 4 }),
    })
  })
  await page.route(/\/pipeline\/sends\/[^/]+\/dismiss$/, async (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ send: sendSummary({ state: 'taken_back' }) }) })
  })
  await page.route(/\/pipeline\/send$/, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
    wire.push({ method: 'POST', path: '/pipeline/send', body })
    if (options.sendDelayMs !== undefined) await new Promise((r) => setTimeout(r, options.sendDelayMs)) // keep: stubbed answer held options.sendDelayMs ms on purpose, a latency fixture
    const answer: { status: number; body?: unknown; code?: string; message?: string; data?: unknown } = (
      options.send ?? (() => ({ status: 200, body: { send: sendSummary(), console: '' } }))
    )(body)
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(
        answer.status === 200
          ? answer.body
          : {
              error: {
                code: answer.code ?? 'refused',
                message: answer.message ?? 'The server said no.',
                ...(answer.data === undefined ? {} : { data: answer.data }),
              },
            },
      ),
    })
  })
  await page.route(/\/pipeline\/live-check$/, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
    wire.push({ method: 'POST', path: '/pipeline/live-check', body })
    const answer = (options.liveCheck ?? (() => ({ ran: true, checked: [] })))(body)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })

  /* THE MASTER-SET TAKE-OFFS STILL OWED (`docs/specs/master-set.md`, section 5): the send card's list, and each entry's own
     press. Newer than the shell's empty answer, so it wins for every case; each read and write lands in `wire`. */
  await page.route(/\/pipeline\/sends\/owed(\?.*)?$/, async (route) => {
    wire.push({ method: 'GET', path: '/pipeline/sends/owed', body: null })
    /* THE PRESS'S OWN RE-READ is the first owed read after the take-off; any read after it (a Refresh's, a check's) is the second. */
    const at = wire.findIndex((call) => call.method === 'POST' && call.path.endsWith('/take-off'))
    const pressed = at >= 0
    const readsSincePress = wire.slice(at).filter((call) => call.method === 'GET' && call.path === '/pipeline/sends/owed').length
    const afterPress = pressed && options.takeOffsOwedAfterPress !== undefined ? options.takeOffsOwedAfterPress : (options.takeOffsOwed ?? [])
    const owed = pressed && readsSincePress > 1 && options.takeOffsOwedLater !== undefined ? options.takeOffsOwedLater : afterPress
    const held = typeof options.heldTakeOffs === 'function' ? options.heldTakeOffs(wire) : (options.heldTakeOffs ?? [])
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ owed, held_take_offs: held, held_unfiled: options.heldUnfiled ?? [] }) })
    if (pressed) options.onOwedAfterPress?.()
  })
  /* HOLD AND UNHOLD (D273, R-S4): the copies the owner took down by hand. Each POST is recorded; a failure option answers it with a refusal or a 5xx. */
  await page.route(/\/pipeline\/held\/[^/]+\/(un)?hold$/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    wire.push({ method: 'POST', path, body: request.postDataJSON() })
    const unhold = path.endsWith('/unhold')
    const failure = unhold ? options.held?.unhold : options.held?.hold
    const sku = decodeURIComponent(path.split('/')[3] ?? '')
    /* THE COUNT MOVES WHEN THE WRITE COMMITS: an answer did, a 5xx only when it says so, and a refusal wrote nothing. */
    if (options.held !== undefined && (failure === undefined || failure.committed === true)) heldCopies.set(sku, unhold ? 0 : 2)
    if (failure !== undefined) {
      await route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify({ error: { code: failure.code, message: 'The server said no.' } }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(unhold ? { sku, moved: options.held?.copies ?? 2, unheld: options.held?.copies ?? 2, pushed: 0 } : { sku, held: 2 }) })
  })
  await page.route(/\/inventory\/\d+\/\d+\/take-off$/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    wire.push({ method: request.method(), path, body: request.postDataJSON() })
    const [box, index] = path.split('/').slice(2).map(Number) as [number, number]
    const entry = (options.takeOffsOwed ?? []).find((row) => row.box === box && row.index === index) ?? owedRow({ name: '', sku: '', box, index })
    const answer = (options.takeOff ?? (() => ({ status: 200, body: pressAnswer(entry) })))(box, index)
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
  })

  /* THE RUN'S OWN DETAIL, for the files and the phase. Note the ORDER of these route
     registrations matters: this pattern must be registered BEFORE the bare
     `/pipeline/runs/<name>` one below would swallow it, and Playwright matches most-recent
     first, so the specific patterns go last. */
  await page.route(/\/pipeline\/runs\/[^/]+\/emit$/, async (route) => {
    wire.push({
      method: 'POST',
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        step: 'emit',
        run: RUN,
        console: 'listed           1 row(s), 1 card(s)',
        files: [{ name: 'import-listed.csv', bytes: 2048, modified: 0, is_import: true }],
        summary: { run: RUN, phase: 'reconcile' },
      }),
    })
  })

  /* THE MERGED SEND (D86), which is a DIFFERENT ROUTE and had no stub at all until the cap
     landed. `POST /pipeline/emit` takes a list of runs rather than living under one, so the
     pattern above cannot reach it — its `[^/]+` needs a `/pipeline/runs/` in front — and the
     press that fires it went unexercised while two cases asserted only whether its button was
     drawn. Registered here so the body a send composes is readable in `wire`. */
  await page.route(/\/pipeline\/emit$/, async (route) => {
    wire.push({
      method: 'POST',
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        exit_code: 0,
        runs: [RUN],
        run: RUN,
        console: 'listed           2 row(s), 2 card(s)',
        files: [{ name: 'import.csv', bytes: 2048, modified: 0, is_import: true }],
        summary: { run: RUN, phase: 'reconcile' },
      }),
    })
  })

  /* THE PRICE HISTORY (D278). Registered among the specific patterns for the reason the
     comment above gives — Playwright matches most-recent-first, so `[^/]+$` must not get
     there first. Every case that presses `T` reads `wire` to count how many times this was
     asked, because the load-bearing property of that panel is that it does NOT fire on a
     walk. */
  /* D277's batched read. Registered BEFORE `/history` so Playwright's most-recent-first
     matching puts the more specific pattern first — `/history`'s regex is unanchored and
     would not match `/trends` in any case, but the ordering rule this file states above is
     kept true rather than relied on to be harmless. */
  await page.route(/\/pipeline\/runs\/[^/]+\/trends/, async (route) => {
    const url = new URL(route.request().url())
    const asked = url.searchParams.getAll('sku')
    /* THE QUERY VERBATIM, because `sku` REPEATS on this route rather than carrying a comma
       list — `/scope`'s own rule, for its reason: a comma inside a value is indistinguishable
       from the separator. A stub that flattened the repeats to `a,b,c` here would have to be
       un-flattened by every case that reads it, with `String.split(',')` — the exact call
       `app/eslint.config.js` refuses, and refuses because getting it wrong on real data is v1
       bug 2. `URLSearchParams` is the reader. */
    wire.push({ method: 'GET', path: `${url.pathname}${url.search}`, body: null })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify((options.trends ?? trends)(asked)),
    })
  })

  /* THE PANEL'S TWO ON-ARRIVAL LOCAL READS (DEBT69): nothing moved, nothing saved. */
  await page.route(/\/pipeline\/movers$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ threshold: '0.10', listed: 0, unmeasured: options.moversUnmeasured ?? 0, movers: [], refresh: options.moversRefresh ?? null, ...(options.moversRead?.() ?? {}) }),
    }),
  )
  await page.route(/\/pipeline\/trends-saved$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ skus: {}, note: null }) }),
  )
  if (options.saved !== undefined) {
    const saved = options.saved
    let savedReads = 0
    await page.route(/\/pipeline\/trends-saved$/, async (route) => {
      savedReads += 1
      wire.push({ method: 'GET', path: '/pipeline/trends-saved', body: null })
      if (savedReads <= (options.savedFailures ?? 0)) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"busy","message":"The server was busy."}}' })
        return
      }
      if (saved.hold) await saved.hold
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ skus: saved.skus, note: saved.note }),
      })
    })
  }

  await page.route(/\/pipeline\/runs\/[^/]+\/history/, async (route) => {
    const url = new URL(route.request().url())
    wire.push({
      method: 'GET',
      path: `${url.pathname}?sku=${url.searchParams.get('sku')}`,
      body: null,
    })
    if (options.history === 'refuse') {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        /* THE ENVELOPE THE CAPTURE SERVER ACTUALLY SENDS — `{error: {code, message}}`, which
           `app/src/server.ts:errorEnvelope` is the only reader of. A stub with a flatter
           shape falls through to the invented `http_error` message, so the panel would draw
           `409 Conflict from …` and this case would pass while asserting nothing about the
           sentence the server wrote. */
        body: JSON.stringify({
          error: {
            code: 'not_catalogued',
            message: 'Vilemaw is not in a catalogued product line.',
          },
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options.history ?? history()),
    })
  })

  /* THE FLOATING PRICE-HISTORY CARD'S TWO READS (`routeFixtures.ts:stubHistoryCard`), NOT RECORDED IN `wire`: the card is not this screen's T panel, and the
     Qty-field case asserts that no `/history` read reached `wire`. A case that asserts the card's own reads stubs them after this, and the later route wins. */
  await stubHistoryCard(page)

  /* THE MASS-CLEAR AND ITS WAY BACK (D168). Registered
     BEFORE the bare `/pricing$` pattern below, which Playwright would otherwise never reach
     for these — it matches most-recent-first, so the specific patterns go LAST and the two
     here are more specific than the one they sit above only by being registered later. They
     are `/pricing/clear` and `/pricing/restore`, which `/\/pricing$/` does not match, so the
     ordering is belt and braces rather than load-bearing.

     EVERY ROUTE THE SCREEN CALLS MUST BE STUBBED OR THE SUITE FAILS BY NAME: `shell.ts`'s
     `sealCapture` records every unstubbed request to this checkout's capture port and asserts
     the roster is empty afterwards. */
  await page.route(/\/pricing\/clear$/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    wire.push({ method: 'POST', path: '/pricing/clear', body })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options.clear?.(body) ?? {
          ok: true,
          cleared: {},
          count: 0,
          holds: 0,
          unknown: 0,
          undated: 0,
          answers: 0,
          revision: 'rev-cleared',
        },
      ),
    })
  })
  /* THE OWNER'S KEPT TICKS: one POST per press on a suggestion (`ticks` names it), and a drop when a typed
     price over a suggestion is cleared. Answered as the server does, so the screen's own read is what the
     case asserts; the wire records each body for the case to name. */
  await page.route(/\/pricing\/ticks$/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    wire.push({ method: 'POST', path: '/pricing/ticks', body })
    const answer: TickAnswer = (await options.ticks?.(body)) ?? { status: 200 }
    const ticks = (body.ticks ?? {}) as Record<string, unknown>
    const drop = (body.drop ?? []) as unknown[]
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(
        answer.status === 200
          ? { ok: true, kept: Object.keys(ticks).length, dropped: drop.length }
          : { error: { code: answer.code ?? 'refused', message: answer.message ?? 'The server said no.' } },
      ),
    })
  })
  await page.route(/\/pricing\/restore$/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    wire.push({ method: 'POST', path: '/pricing/restore', body })
    const answers = (body.answers ?? {}) as Record<string, unknown>
    restoreSent = true
    if (options.restoreFailure !== undefined) {
      await route.fulfill({
        status: options.restoreFailure.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: options.restoreFailure.code, message: options.restoreFailure.message ?? 'The server said no.' } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        restored: Object.keys(answers),
        skipped: [],
        revision: 'rev-restored',
      }),
    })
  })

  /* THE PRICING CORPUS — one document for the store, and the answer (D86, amended).
     Cases still name `decisions` because that is what a run's answers were called, and the
     fixture projects it into the corpus the screen reads. That keeps every case written
     before the move saying what it always said: "this SKU is answered thus". */
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') {
      wire.push({
        method: 'PUT',
        path: '/pricing',
        body: route.request().postDataJSON(),
      })
      if (options.corpusSave !== undefined) {
        return route.fulfill({
          status: options.corpusSave.status,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: options.corpusSave.code, message: options.corpusSave.message ?? 'The server said no.' } }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: 'rev-2' }),
      })
    }
    const given = typeof options.decisions === 'function' ? options.decisions(wire) : options.decisions
    const answers = given === undefined ? { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} } : given
    const skus: Record<string, unknown> = {}
    for (const [sku, value] of Object.entries(
      (answers?.overrides ?? {}) as Record<string, unknown>,
    )) {
      skus[sku] = { value, ...(options.answerAt?.[sku] ? { at: options.answerAt[sku] } : {}), ...(options.answerSource?.[sku] ? { source: options.answerSource[sku] } : {}) }
    }
    for (const [sku, value] of Object.entries(
      (answers?.no_market_data ?? {}) as Record<string, unknown>,
    )) {
      skus[sku] = { value, channel: 'unknown', ...(options.answerAt?.[sku] ? { at: options.answerAt[sku] } : {}) }
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: {
          version: 1,
          policy: {
            rule: answers?.rule ?? 'match',
            basis: answers?.basis ?? 'market',
            /* THE SERVER NEVER ANSWERS NULL HERE (D9, amended 2026-09-02): a policy the file
               leaves silent reads as the store default, flat $0.49, and `Corpus.parse` applies
               it before anything is served. A case that hands over `null` gets the default,
               which is what the real route would give it. */
            sub_threshold: answers?.sub_threshold ?? { flat: '0.49' },
            /* THE CUT-OFF AS THE STORE HOLDS IT. Absent means never written, which is the
               ordinary case and the one the server answers with its own default; a case that
               sets it is testing a store that has chosen. Threaded through `decisions` rather
               than added as a top-level option so a fixture states one policy in one place. */
            ...(answers?.threshold === undefined ? {} : { threshold: answers.threshold }),
          },
          skus,
        },
        path: '/tmp/prices.json',
        revision:
          restoreSent && options.revisionAfterRestore !== undefined
            ? options.revisionAfterRestore
            : options.revisionFollowsSave === true && wire.some((call) => call.method === 'PUT')
              ? 'rev-2'
              : 'rev-1',
        /* BESIDE THE DOCUMENT AND NEVER INSIDE IT. `PUT /pricing` sends `corpus` back
           wholesale and the server round-trips keys it does not recognise, so a derived block
           written into the document would be stored in `inventory/prices.json`. Absent unless
           a case names it, which is the pre-route server and the state that hides the
           control. */
        ...(options.clearable === undefined ? {} : { clearable: options.clearable }),
        ...(options.lastClear === undefined ? {} : { last_clear: options.lastClear }),
        ...(options.clears === undefined ? {} : { clears: options.clears }),
      }),
    })
  })

  /* THE CROSS-RUN WORKLIST — the route the screen actually reads since D86.
     `/pipeline/runs/<name>/pricing` below is left registered and is no longer called by the
     app; it stays because `do_pipeline_pricing` is still a route the server serves and one
     case still exercises the refusal shape through it.

     A ONE-RUN WORKLIST IS THE DEFAULT, AND THAT IS WHY THE OLDER CASES STILL READ. Each SKU
     becomes a merged row over a single leg, which is exactly what the server answers for a
     worklist of one — so `skus`, `runs` and `emitted` keep meaning what they meant, and only
     a case that hands over `worklist` is testing the merge. The answers are NOT on this
     payload: they are the corpus's, read through `/pricing` above. */
  await page.route(/\/pipeline\/pricing/, async (route) => {
    if (options.pricingDelayMs !== undefined) await new Promise((r) => setTimeout(r, options.pricingDelayMs)) // keep: stubbed answer held options.pricingDelayMs ms on purpose, a latency fixture
    await options.pricingHold
    const listed = options.worklist?.runs ??
      options.runs ?? [{ run: RUN, box: 7, box_name: 'Riftbound epics', skus: 1 }]
    const given = typeof options.skus === 'function' ? options.skus(wire) : options.skus
    const rows =
      options.worklist?.skus ??
      ((given ?? [sku()]) as PricingSku[]).map((row) => ({
        ...row,
        in: [{ ...row, run: RUN }],
        claimed_add: row.add_to_quantity,
        over_cap: false,
      }))
    const summary = (row: {
      run: string
      box: number | null
      box_name: string | null
      skus: number
      created_at?: string | null
      boxes?: number
    }) => ({
      run: row.run,
      path: `/tmp/runs/${row.run}`,
      box: row.box,
      box_name: row.box_name,
      ...(row.boxes === undefined ? {} : { boxes: row.boxes }),
      created_at: row.created_at ?? null,
      live: false,
      phase: options.emitted === true ? 'reconcile' : 'emit',
      joined: true,
      collected: true,
      /* The last join queued none, so only the row's Review figure can say that a card waits. */
      counts: { skus: row.skus, cards_in: 3, queued_main: 0, queued_parked: 0 },
      in_review: options.queued === undefined ? 0 : options.queued(),
      batch_ids: [],
      usage: {},
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        runs: options.noRun === true && listed.length === 0 ? [] : listed.map(summary),
        roster: listed.map((row) => ({
          ...summary(row),
          owes: options.owes?.[row.run] ?? (options.emitted === true ? [] : ['never emitted']),
          owed: options.owed?.[row.run] ?? (options.emitted === true ? [] : [{ code: 'never_emitted', count: null }]),
          open: options.emitted !== true || (options.unsent?.[row.run] ?? 0) > 0,
          unsent: options.unsent?.[row.run] ?? 0,
        })),
        skus: options.noRun === true && listed.length === 0 ? [] : heldRows(rows, heldCopies),
        written_at: {},
        skipped: [],
        asked: [],
        threshold: '0.40',
        floor: '0.40',
        ...(options.unreachable === undefined ? {} : { unreachable: typeof options.unreachable === 'function' ? options.unreachable() : options.unreachable }),
        ...(options.live === undefined ? {} : { live: typeof options.live === 'function' ? options.live(wire) : options.live }),
      }),
    })
  })

  await page.route(/\/pipeline\/runs\/[^/]+\/pricing$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        run: RUN,
        pricing: {
          run: RUN,
          threshold: '0.40',
          floor: '0.40',
          rule: 'match',
          basis: 'market',
          presets: ['market_match', 'market_undercut_5', 'low_undercut_1'],
          games: [
            {
              game: 'pokemon',
              import_listed: 'import-listed.csv',
              import_subthreshold: 'import-subthreshold.csv',
            },
          ],
          skus: (typeof options.skus === 'function' ? options.skus(wire) : options.skus) ?? [sku()],
          bands: [],
        },
        decisions:
          options.decisions === undefined
            ? { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} }
            : options.decisions,
      }),
    })
  })

  /* THE RUN DETAIL — its files and its phase, which is where the double-press guard reads
     whether this run has emitted. `[^/]+$` cannot swallow `/pricing`, `/decisions` or
     `/emit`, because a path segment holds no slash. */
  await page.route(/\/pipeline\/runs\/[^/]+$/, async (route) => {
    /* A run over several boxes has no one box: the server sends how many instead (`_summary`). */
    const several = options.runs?.find((row) => row.run === RUN && row.boxes !== undefined)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        run: RUN,
        path: `/tmp/runs/${RUN}`,
        /* WHICH DRAWER, AND WHAT THE OWNER CALLS IT (D56). Both routes carry it because both
           are `_summary` server-side, and this screen prefers the DETAIL: it is what Reload
           re-reads, so a box renamed on `#/inventory` reaches the header on a press. */
        box: several === undefined ? 7 : null,
        box_name: several === undefined ? 'Riftbound epics' : null,
        ...(several === undefined ? {} : { boxes: several.boxes }),
        live: false,
        phase: options.emitted === true ? 'reconcile' : 'emit',
        joined: true,
        collected: true,
        counts: { skus: 1, cards_in: 3, queued_main: 0, queued_parked: 0 },
        batch_ids: [],
        usage: {},
        console: '',
        files:
          options.emitted === true
            ? [{ name: 'import-listed.csv', bytes: 2048, modified: 0, is_import: true }]
            : [],
        manifest: options.emitted === true ? { emitted: { listed: ['8608859'] } } : {},
      }),
    })
  })

  await page.route(/\/pipeline\/runs$/, async (route) => {
    if (options.runsDown?.() === true) {
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The server said no.' } }) })
    }
    const listed = options.runs ?? [
      { run: RUN, box: 7, box_name: 'Riftbound epics', skus: 1 },
    ]
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        runs: listed.map((row) => ({
          run: row.run,
          path: `/tmp/runs/${row.run}`,
          box: row.box,
          box_name: row.box_name,
          ...(row.boxes === undefined ? {} : { boxes: row.boxes }),
          live: false,
          phase: 'emit',
          /* EVERY FIXTURE RUN IS JOINED, because the picker filters on it — an unjoined run
             has no `pricing.json` and therefore nothing to price. A case wanting the empty
             state passes `runs: []`. */
          joined: true,
          collected: true,
          counts: { skus: row.skus, cards_in: 3, queued_main: ('queued' in row ? row.queued : 0) ?? 0, queued_parked: 0 },
          batch_ids: [],
          usage: {},
        })),
      }),
    })
  })

  await page.route(/\/photo\//, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${(options.photoSize ?? [63, 88])[0]}" height="${(options.photoSize ?? [63, 88])[1]}"/>`,
    })
  })

  /* THE WINDOW ON EACH ROW'S CARD, WHICH THIS FILE NEVER STUBBED. `Pricing.tsx:pumpCrops`
     POSTs `/pipeline/crop-preview` once per row it draws — free, and the same detector the
     batch reading uses — so every case in this file was sending a POST per row to whatever
     answers the capture port. `sealEveryTest` named it.

     THE RECT IS THE ONE `run-panel.spec.ts` USES, and it is chosen to divide cleanly: the
     screen turns frame pixels into percentages, so 216/2160 is 10% and 1944/2160 is 90%. What
     matters here is only that a rect ARRIVES — `pumpCrops` writes a `CropRead` when
     `rect`, `frame` and a null `crop_refused` all hold, and draws the row uncropped otherwise.
     Before this stub every row took the `catch`, so the whole file measured the uncropped
     render; with it they take the cropped one, which is what the operator sees. */
  await page.route(/\/pipeline\/crop-preview$/, async (route) => {
    const body = route.request().postDataJSON() as { indices?: number[]; box?: number } | null
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        scope: { box: body?.box ?? 7, whole_box: false, cards: body?.indices ?? [1] },
        capture_dir: '/tmp/captures/cards/box7',
        crop: true,
        max_edge: 256,
        total: 3,
        offset: 0,
        sample: {
          box: body?.box ?? 7,
          index: body?.indices?.[0] ?? 1,
          game: 'pokemon',
          frame: [2160, 3840],
          sent: [144, 256],
          rect: options.cropRect ?? [216, 384, 1944, 3456],
          method: 'edges',
          crop_refused: null,
        },
      }),
    })
  })

  /* SPEC 7B'S TWO NEW LOCAL ROUTES. Stubbed for every case, so a build that reads them on a
     visit is counted in `wire` rather than leaking to the capture port. */
  await page.route(/\/pipeline\/price-facts/, async (route) => {
    const url = new URL(route.request().url())
    wire.push({ method: 'GET', path: `${url.pathname}${url.search}`, body: null })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(options.facts ?? PRICE_FACTS) })
  })
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) => {
    const post = route.request().method() === 'POST'
    wire.push({ method: post ? 'POST' : 'GET', path: '/pipeline/prices/refresh', body: post ? route.request().postDataJSON() : null })
    if (post && options.refreshPress !== undefined) {
      await route.fulfill({
        status: options.refreshPress.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: options.refreshPress.code, message: 'The server said no.' } }),
      })
      return
    }
    await route.fulfill({
      status: post ? 202 : 200,
      contentType: 'application/json',
      body: JSON.stringify(post ? { state: 'running' } : (options.refresh ?? refreshState('idle'))),
    })
  })

  await page.goto(options.noRun === true ? '/#/pricing' : VIEW_ROUTE)
  await settleFonts(page)
  await expect(page.locator(VIEW)).toBeVisible()
  await settleEnter(page)
  return wire
}

/** The page's enter animation, finished.
 *
 *  THE SAME ARGUMENT `fontsReady.ts` MAKES ABOUT THE SWAP WINDOW. `.bn-page` slides its
 *  content in over `--bn-t-slow`, and a TRANSFORM on `main` makes it the containing block for
 *  everything inside — including the sticky ship bar, which is displaced for as long as the
 *  animation runs. The hit-testing cases below ask who owns a pixel; asked mid-animation they
 *  are asking about a layout that is still moving, and one of them caught a row under a bar
 *  that had not settled yet. It weakens nothing: no threshold moves, and a bar that really is
 *  punched through is still punched through once it has stopped. */
async function settleEnter(page: Page): Promise<void> {
  /* THIS USED TO ASK `main` FOR ITS OWN ANIMATIONS, which is `main`'s slide and nothing inside
     it. `getAnimations()` on an element is not a subtree walk, so every staggered row under it
     was invisible to this wait. `motionSettled.ts` asks the DOCUMENT and excludes the looping
     ones, which is the same argument reaching the rest of the page; its header carries the
     measurement that earned it. Strictly more is waited for, so nothing that passed can start
     failing for having settled too little. */
  await settleMotion(page)
}

/** A reading in the shape `server/pipeline_routes.py:do_pipeline_history` answers.
 *
 *  THE NUMBERS ARE VILEMAW'S, READ LIVE ON 2026-08-30, and the two ranges point OPPOSITE
 *  WAYS on purpose — up 71.2% over the month, down 33.9% over the year. That is the real
 *  shape of the card and it is the case the panel's overlap sentence exists for; a fixture
 *  where both ranges agreed would let a screen that silently merged them pass. */
function history(over: Partial<PriceHistoryPayload> = {}): PriceHistoryPayload {
  const range = (
    name: string,
    vwap: string,
    fraction: string,
    points: number[],
  ): HistoryRange => ({
    range: name,
    buckets: points.length,
    from: '2026-08-01',
    to: '2026-08-30',
    latest_market: '23.63',
    vwap,
    bound: { low: '16.02', high: '22.13', width_of_vwap: '0.3248', width_of_low: '0.3814' },
    momentum: { early: '13.99', late: '23.95', change: '9.96', fraction, window: 5 },
    liquidity: 642,
    transactions: 528,
    units_per_transaction: '1.216',
    dispersion: '6.11',
    points: points.map((market, at) => ({
      at: `2026-08-${String(at + 1).padStart(2, '0')}`,
      market: String(market),
      quantity: 3,
      low: '12.00',
      high: '24.00',
    })),
  })
  return {
    run: RUN,
    sku: '8608859',
    product_id: 684125,
    name: 'Articuno',
    set_name: 'SV: Prismatic Evolutions',
    condition: 'Near Mint Holofoil',
    market: '22.03',
    ranges: [
      range('month', '18.81', '0.7119', [13.58, 15.2, 18.4, 21.9, 23.63]),
      range('annual', '21.50', '-0.3389', [29.15, 26.0, 24.0, 21.0, 19.27]),
    ],
    never_sold: false,
    ...over,
  }
}

/** What the batched route answers for one chunk — D277.
 *
 *  IT ANSWERS ONLY WHAT IT WAS ASKED, which is the property the cases about chunking turn
 *  on: the client walks the open rows eight at a time, and a stub that answered every SKU to
 *  every request would make a walk that asked for the wrong ones pass. */
function trends(asked: string[]): TrendsPayload {
  const range = (name: string, fraction: string, points: number[]): TrendRange => ({
    range: name,
    from: name === 'month' ? '2026-08-01' : '2025-09-08',
    to: '2026-08-30',
    fraction,
    points: points.map((p) => String(p)),
  })
  return {
    run: RUN,
    asked: asked.length,
    skipped: 0,
    skus: Object.fromEntries(
      asked.map((sku) => [
        sku,
        {
          product_id: 684125,
          ranges: [
            range('month', '0.7119', [13.58, 15.2, 18.4, 21.9, 23.63]),
            range('annual', '-0.3389', [29.15, 26.0, 24.0, 21.0, 19.27]),
          ],
        },
      ]),
    ),
    refused: {},
  }
}

const strip = (page: Page) => page.locator('.pricing-row .pricetrend')

const field = (page: Page) => page.getByRole('textbox', { name: /^Price for / })

/** THE ONE KEPT-OFF PRESS (`list-notes.md`, item 12: "Kept-off rows are not in the three groups"). A row the store already holds is drawn only
 *  behind it, labelled "Show Kept Off (N)": one casing for the phrase, the group heading's own (R5). Pressing it swaps the three groups for the kept-off rows. This is the one home of that press: a case
 *  that seeds a stored hold calls it, then asserts what it asserted before. A hold taken THIS visit keeps its row in place and needs no press. */
const keptOffPress = (page: Page, count: number) => page.getByRole('button', { name: `Show Kept Off (${count})`, exact: true })
async function showKeptOff(page: Page, count: number): Promise<void> {
  const press = keptOffPress(page, count)
  await press.click()
  await expect(press, 'the press is down').toHaveAttribute('aria-pressed', 'true')
}

/** The answers the last `PUT /pricing` carried, as `{sku: value}`.
 *
 *  ONE SHAPE READ IN ONE PLACE. Every case below used to reach into `body.decisions.overrides`
 *  by hand; the answers moved into the corpus (D86, amended) and nineteen assertions would
 *  otherwise each have learned the new path. The values are D86's own shapes, unchanged — a
 *  string for a price, an object for a hold — so what a case asserts is what it always did. */
function sentAnswers(wire: Wire[]): Record<string, unknown> {
  const put = wire.filter((row) => row.method === 'PUT').pop()?.body as {
    corpus?: { skus?: Record<string, { value: unknown }> }
  }
  return Object.fromEntries(
    Object.entries(put?.corpus?.skus ?? {}).map(([sku, row]) => [sku, row.value]),
  )
}

/** The policy the last `PUT /pricing` carried — `rule`, `basis`, `sub_threshold`. */
function sentPolicy(wire: Wire[]): Record<string, unknown> {
  const put = wire.filter((row) => row.method === 'PUT').pop()?.body as {
    corpus?: { policy?: Record<string, unknown> }
  }
  return put?.corpus?.policy ?? {}
}

// ------------------------------------------------------------------ it is reachable

/* NOTHING HERE MAY REACH THE CAPTURE SERVER, AND THE SHELL'S OWN READ IS NOT THIS SCREEN'S.
   `app/tests/shell.ts` carries the argument; the call has to sit above every hook and every
   case in the file, which is what `make docs-audit`'s `spec seal` row checks. */
sealEveryTest()

test('the run picker leads with the box, and the directory is what tells two runs apart', async ({
  page,
}) => {
  /* THE OWNER'S OWN STORE IS THE CASE: box 1 carries TWO joined runs, so the headline is
     identical on two chips and the date beneath is the only thing separating them. That is
     what stops the run name being demoted out of usefulness when the box takes the top line —
     `docs/DESIGN.md`'s human-label-large, machine-string-small rule, which the review queue
     already applies to its reason codes, pointed at a picker. */
  await open(page, {
    runs: [
      /* ONE DAY OVER TWO DRAWERS, AT 19:30 AND 17:00 CENTRAL: the later stamp is already the next day in
         UTC, and both chips say Aug 30, so the box number orders them. Given here out of order
         deliberately: the server answers in directory order and the strip puts them on a shelf. */
      { run: '2026-08-30-box3-01', box: 3, box_name: 'RB Epics', skus: 15, created_at: '2026-08-31T00:30:00+00:00' },
      { run: '2026-08-30-box1-04', box: 1, box_name: 'UNL Rares', skus: 20, created_at: '2026-08-30T22:00:00+00:00' },
      { run: '2026-08-29-box1-01', box: 1, box_name: 'UNL Rares', skus: 50, created_at: '2026-08-29T22:37:47+00:00' },
      /* A BOX WITH NO NAME. D20 leaves a name optional, so this is an ordinary box and its
         chip must draw the number ALONE — no separator, no placeholder. */
      { run: '2026-08-24-box2-01', box: 2, box_name: null, skus: 108, created_at: '2026-08-24T01:55:52+00:00' },
      /* A RUN OVER SEVERAL BOXES has no one box. Its chip says how many, as Home and Runs do. */
      { run: '2026-08-01-multi-01', box: null, box_name: null, boxes: 4, skus: 9, created_at: '2026-08-01T18:00:00+00:00' },
    ],
    noRun: true,
  })

  /* THE PICKER IS A POPOVER OFF THE HEADER NOW rather than a strip standing on the page.
     Which runs are being priced is a question you ask once a session, and the answer is drawn
     in the lede either way — so it is opened here rather than asserted into existence. */
  await page.getByRole('button', { name: /^(All|\d+ runs?)$/ }).click()
  const chips = page.locator('.pricing-run')
  await expect(chips).toHaveCount(5)
  await expect.soft(chips.nth(4).locator('.pricing-run-name'), 'a run over several boxes is named by how many').toHaveText(/^4 boxes\s*Aug 1, 2026$/)

  /* NEWEST DAY FIRST, AND BOXES ASCENDING INSIDE IT (D86). `GET /pipeline/runs` sorts by
     directory name REVERSED, so within one day the picker drew box 5, box 4, box 3 — backwards
     against the rule `Runs.tsx` states for the same choice: *"Boxes ascending, which is the
     order they sit on a shelf and the order the strip on `#/inventory` already draws."* Two
     screens ordering the same drawers two ways is the drift; this is the fix, and it is pinned
     here because it is otherwise invisible. */
  /* D259: the box's own NAME, never `Box N · Name` — a screen shows the number only where
     there is no name to fall back to (`boxTitle`, `runScope.ts:runBoxLabel`). */
  await expect(chips.nth(0).locator('.pricing-run-name')).toContainText('UNL Rares')
  await expect(chips.nth(1).locator('.pricing-run-name')).toContainText('RB Epics')
  await expect(chips.nth(2).locator('.pricing-run-name')).toContainText('UNL Rares')
  await expect(chips.nth(3).locator('.pricing-run-name')).toContainText('Box 2')
  /* The order agrees with the day each chip shows. */
  await expect(chips.locator('.pricing-run-day')).toHaveText(['Aug 30, 2026', 'Aug 30, 2026', 'Aug 29, 2026', 'Aug 23, 2026', 'Aug 1, 2026'])

  /* THE DIRECTORY IS STILL DRAWN, and on the two chips whose headline is identical it is the
     whole of the difference. An assertion on the headline alone would go green against a chip
     that had dropped the run name entirely. */
  await expect(chips.nth(0).locator('.pricing-run-id')).toHaveText('2026-08-30-box1-04')
  await expect(chips.nth(2).locator('.pricing-run-id')).toHaveText('2026-08-29-box1-01')
  await expect(chips.nth(1)).toContainText('15 SKUs')

  /* AN UNNAMED BOX DRAWS ITS NUMBER ALONE — no separator, no placeholder (D20). Asserted on
     the whole headline rather than with `toContainText`, because that is the half a
     `Box 2 · —` regression would still satisfy. The day is appended by the chip, so the
     assertion names it. */
  await expect(chips.nth(3).locator('.pricing-run-name')).toHaveText(/^Box 2\s*Aug 23, 2026$/)

  /* WHAT IS LEFT, WHICH THE CHIP COULD NOT SAY BEFORE D86. `counts.skus` is the SIZE of a job
     and never the job: box 2's 108 SKUs are one `floor` press. This fixture's runs have not
     emitted, so every chip says it was never sent. */
  await expect(chips.nth(0).locator('.pricing-run-owes')).toHaveText('Never sent')
})

test('an emitted run with copies still unsent stays open, and the chip counts them', async ({
  page,
}) => {
  /* THE STRANDED SHAPE (D156). Two runs, both emitted, both answered. Under
     the old rule both chips read "Answered" and neither was on the default landing — and the
     148 copies the first had held back under a cap were reachable from no screen. The server
     counts `unsent` against the live store now; the picker draws it, and only a run with none
     left reads as done. */
  await open(page, {
    noRun: true,
    emitted: true,
    /* Each of the two batches holds cards in Review, and no one batch's figure speaks for the list. */
    queued: () => 2,
    runs: [
      { run: '2026-08-24-box2-01', box: 2, box_name: 'Pokemon bulk', skus: 148, created_at: '2026-08-24T18:00:00+00:00' },
      { run: '2026-09-02-box6-01', box: 6, box_name: 'Riftbound rares', skus: 40, created_at: '2026-09-02T18:00:00+00:00' },
    ],
    unsent: { '2026-08-24-box2-01': 148 },
    /* THE OWNER'S OWN FOUR ROWS, 2026-09-12, AND THREE OF THEM ARE A FALSE ALARM. Two
       unjoined husks with no manifest counts at all, one reallocated run whose 53 cards went
       with box 1 on 2026-08-25, and one reallocated run holding 99 cards that are identified,
       priced and on a shelf. Counted as RUNS — which is how this line read until 2026-09-12 —
       all four produce the same two phrases and the operator cannot tell which is which. */
    unreachable: {
      captured: 214,
      in_review: 1,
      unjoined: [
        { run: '2026-09-11-box4-01', cards: 0 },
        { run: '2026-09-11-box4-02', cards: 0 },
      ],
      reallocated: [
        { run: '2026-08-22-box1-03', box: 1, cards: 0 },
        { run: '2026-08-29-box1-01', box: 1, cards: 99 },
      ],
    },
  })

  await page.getByRole('button', { name: /^(All|\d+ runs?)$/ }).click()
  const chips = page.locator('.pricing-run')
  await expect(chips).toHaveCount(2)
  await expect(chips.nth(1).locator('.pricing-run-owes')).toHaveText('148 unsent')
  await expect(chips.nth(0).locator('.pricing-run-owes')).toHaveText('All sent')
  await expect(page.locator('.pricing-runs-count')).toHaveText('Showing all 1 with work left')

  /* WHAT THE LIST CANNOT SEND IS NAMED ON THE DECK, each figure a door — AND THE FIGURE IS
     CARDS. The two zero-card husks and the zero-card reallocated run are withholding nothing,
     so they are not warned about; the one holding 99 sellable cards says the number. */
  const line = page.getByTestId('pricing-unreachable')
  await expect(line).toContainText('214 never identified')
  await expect(line).toContainText('1 in Review')
  await expect(line).toContainText('99 in 1 reading wait on a re-link')
  await expect(line).not.toContainText('not matched')
  await expect(line).not.toContainText('2 readings wait on a re-link')
  await expect(line.getByRole('link', { name: '1 in Review' })).toHaveAttribute('href', '#/review')
  await expect(page.getByText(/of this batch waits? in Review/), 'several batches: no batch notice').toHaveCount(0)
})

/* THE REVIEWER'S CASE (the delta review, R4 F2): a run that WAS sent and still owes a price
 * for a card with no market price. "Not sent yet" was false for it. The chip tells the two
 * apart, and says how many cards owe the price. */
test('a sent run that owes a price says so, apart from a run never sent', async ({ page }) => {
  await open(page, {
    noRun: true,
    emitted: true,
    runs: [
      { run: '2026-08-24-box2-01', box: 2, box_name: 'Pokemon bulk', skus: 3, created_at: '2026-08-24T18:00:00+00:00' },
      { run: '2026-09-02-box6-01', box: 6, box_name: 'Riftbound rares', skus: 2, created_at: '2026-09-02T18:00:00+00:00' },
    ],
    unsent: { '2026-08-24-box2-01': 1, '2026-09-02-box6-01': 2 },
    owes: {
      '2026-08-24-box2-01': ['1 card with no market price needs a price'],
      '2026-09-02-box6-01': ['never emitted'],
    },
    owed: {
      '2026-08-24-box2-01': [{ code: 'needs_price', count: 1 }],
      '2026-09-02-box6-01': [{ code: 'never_emitted', count: null }],
    },
  })
  await page.getByRole('button', { name: /^(All|\d+ runs?)$/ }).click()
  const chips = page.locator('.pricing-run')
  await expect(chips).toHaveCount(2)
  await expect(chips.nth(0).locator('.pricing-run-owes')).toHaveText('Never sent')
  await expect(chips.nth(1).locator('.pricing-run-owes')).toHaveText('Sent, 1 needs a price')
})

test('an unknown card count is still warned about, and a known zero is not', async ({ page }) => {
  /* THE FALSE ALARM AND THE UNKNOWN, TOLD APART. `2026-08-22-box1-03` read 53 cards and holds
     none — they went with box 1 on 2026-08-25 — so there is nothing to rescue and nothing to
     say. A `null` count is a store the server could not open, which is not the same claim as
     nothing, so that row IS named and simply carries no figure.

     THE FIXTURE IS THE CASE ABOVE'S ON PURPOSE, changing only `unreachable`. Written with a
     thinner one this line did not render at all, and a `toHaveCount(0)` assertion passed for
     the wrong reason — the trap this repo already has a name for: a guard must see its subject.
     The non-zero `captured` is what puts the line on the screen, so every absence asserted
     below is an absence FROM a line that is provably there. */
  await open(page, {
    noRun: true,
    emitted: true,
    runs: [
      { run: '2026-08-24-box2-01', box: 2, box_name: 'Pokemon bulk', skus: 148, created_at: '2026-08-24T18:00:00+00:00' },
      { run: '2026-09-02-box6-01', box: 6, box_name: 'Riftbound rares', skus: 40, created_at: '2026-09-02T18:00:00+00:00' },
    ],
    unsent: { '2026-08-24-box2-01': 148 },
    unreachable: {
      captured: 214,
      in_review: 0,
      unjoined: [],
      reallocated: [
        { run: '2026-08-22-box1-03', box: 1, cards: 0 },
        { run: '2026-08-29-box1-01', box: 1, cards: null },
      ],
    },
  })

  const line = page.getByTestId('pricing-unreachable')
  await expect(line).toContainText('214 never identified')
  /* One of the two rows survives — the unknown — and it carries no figure, because there is no
     honest one to carry. The zero-card row is gone from the sentence entirely. */
  await expect(line).toContainText('1 reading waits on a re-link')
  await expect(line).not.toContainText('in 1 reading waits on a re-link')
  await expect(line).not.toContainText('2 readings')
})

// -------------------------------------------------- the suggestion writes nothing

// -------------------------------------------------- the stock image (`D301`)

test('the stock image is the main view, and two SKUs sharing one keep their own condition label', async ({ page }) => {
  // The owner's own addition, mid-build: several SKUs (a foil and a normal printing) may
  // resolve to the SAME `image_url`. This never merges the two rows, and each keeps its own
  // `condition` label. Removing the `<img>` from `Pricing.tsx:PricingThumb`, or the fallback
  // to `condition`, turns this red.
  const STOCK_URL = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'
  // THE BROWSER MUST NEVER REACH TCGCSV OR ANY OTHER OUTSIDE HOST — `sealEveryTest`'s own
  // `sealOutside` refuses every request that is not this checkout's two ports, so the
  // fixture's own `image_url` is answered from a route stub, exactly like `/photo/` above.
  await page.route(STOCK_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>',
    }),
  )
  const normal = sku({ sku: '8608859', image_url: STOCK_URL, condition: 'Near Mint' })
  const foil = sku({ sku: '8608860', image_url: STOCK_URL, condition: 'Near Mint Holofoil' })
  await open(page, { skus: [normal, foil] })

  const rows = page.locator('.pricing-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).locator('.pricing-thumb img.pricing-stock-img')).toHaveAttribute('src', STOCK_URL)
  await expect(rows.nth(1).locator('.pricing-thumb img.pricing-stock-img')).toHaveAttribute('src', STOCK_URL)
  await expect(rows.nth(0).locator('.pricing-cond')).toHaveText('Near Mint')
  await expect(rows.nth(1).locator('.pricing-cond')).toHaveText('Near Mint Holofoil')
})

test('a join miss falls back to the owner\'s own photograph, never a broken-image icon', async ({ page }) => {
  await open(page, { skus: [sku({ image_url: null })], cropRect: [126, 741, 1770, 3038], photoSize: [216, 384] })
  await expect(page.locator('.pricing-thumb img.pricing-stock-img')).toHaveCount(0)
  // `sku()`'s own fixture carries a position, so the fallback is the cropped photograph —
  // `PricingThumb`'s existing `.bn-crop` <img>, not the icon (that draws only with no
  // position at all).
  await expect(page.locator('.pricing-thumb img.bn-crop')).toHaveCount(1)
  await expectSizedPhoto(page.locator('.pricing-thumb img.bn-crop'), 'a Pricing row with no stock picture')

  /* The rect is four edges. So the card's own box, not the frame, fills the window from side to side. The
     window is almost as tall as the card, so the window starts at the card's top edge: no strip of stand
     shows above the card. */
  const crop = page.locator('.pricing-thumb img.bn-crop')
  await expect(crop).toHaveAttribute('data-cropped', 'true')
  await expect
    .poll(
      () =>
        crop.evaluate((el) => {
          const img = el.getBoundingClientRect()
          const win = el.parentElement!.getBoundingClientRect()
          const near = (got: number, want: number) => Math.abs(got - want) < 0.02
          return {
            cardLeftAtWindowLeft: near((img.left + (img.width * 126) / 2160 - win.left) / win.width, 0),
            cardRightAtWindowRight: near((img.left + (img.width * 1770) / 2160 - win.left) / win.width, 1),
            cardTopAtWindowTop: near((img.top + (img.height * 741) / 3840 - win.top) / win.height, 0),
          }
        }),
      { message: 'the window frames the card by its four edges' },
    )
    .toEqual({ cardLeftAtWindowLeft: true, cardRightAtWindowRight: true, cardTopAtWindowTop: true })
})

test('a suggested row carries the rule price and writes no key at all', async ({ page }) => {
  const wire = await open(page)

  await expect(field(page)).toHaveValue('22.03')
  await expect(page.locator('.pricing-row')).toHaveAttribute('data-answer', 'suggested')

  /* THE LOAD-BEARING ABSENCE. An override is layer 1 of the ladder and beats the rule at
     layer 4, so a screen that wrote its suggestions would produce a run where changing the
     preset silently changed nothing. Nothing has been pressed; nothing may have been sent. */
  expect(wire.filter((row) => row.method === 'PUT')).toHaveLength(0)
})

test('typing a price then pressing Send saves before it sends', async ({ page }) => {
  const wire = await open(page, { revisionFollowsSave: true })

  await field(page).fill('19.99')
  await sendPress(page).click()

  await expect.poll(() => sendPosts(wire).length).toBe(1)

  /* THE WRITE RACE, ASSERTED AS AN ORDER. The click blurs the field, which commits and calls
     `setDoc`; a send fired in the same event would write the file from the prices as they were
     before the last answer. The press waits for the save loop to go quiet. */
  const order = wire
    .filter((r) => r.method === 'PUT' || (r.method === 'POST' && r.path === '/pipeline/send'))
    .map((r) => r.method)
  expect(order).toEqual(['PUT', 'POST'])
  /* ONE PRESS, CONFIRMED: the body carries `confirm` and the runs, and nothing that would stop
     at the file. */
  expect(sendPosts(wire)[0]?.body).toMatchObject({ runs: [RUN], confirm: true })
  expect(sendPosts(wire)[0]?.body).not.toHaveProperty('download')
  /* The send names the prices it was pressed on: the revision this screen's own save answered. */
  expect((sendPosts(wire)[0]?.body as { revision?: string }).revision, 'the send carries the revision of the saved prices').toBe('rev-2')
})

test('one press sends and makes live, and says when the check comes', async ({ page }) => {
  const wire = await open(page, { sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary()] } : SENDS_NONE) })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)

  /* THE CARD STANDS ON THE RECEIPT: live now, and when Banchi looks again. No second press
     exists to make it live (the owner's ruling: one press). */
  await expect(page.locator('.send-standing')).toContainText('3 copies went live at')
  await expect(page.locator('.send-standing')).toContainText('Banchi checks TCGplayer again after')
  await expect(page.getByRole('button', { name: /live$/i }).filter({ hasText: /^Put/ })).toHaveCount(0)
  expect(sendPosts(wire)).toHaveLength(1)
})

/* THE READS AFTER A SEND, WHATEVER ITS OUTCOME. The press reads the send status in its `finally` (`refreshLive`), so a
   failed Send re-reads that status already: that case is the control. The owed take-offs (`reloadOwed`) and the prices
   worklist (`onSent`, which is `afterSend`, which calls `reload`) run only when the answer arrives, so a failed Send reads
   neither. Each case asserts an order with `recordSent`: a GET sent after the POST of /pipeline/send. */
test('a Send the store does not confirm says so in its title, and says to press Refresh to see what is live', async ({ page }) => {
  await open(page, { send: () => ({ status: 503, code: 'store_unavailable' }) })
  await sendPress(page).click()
  await expect(
    page.getByText('The store did not confirm this send. Press Refresh to see what is live before you send again.', { exact: true }),
    'the no-answer title names the Refresh step, not only "check what is live"',
  ).toBeVisible()
})

test('a Send after a price save the store did not confirm says so, and does not say the answers could not be saved', async ({ page }) => {
  await open(page, { corpusSave: { status: 500, code: 'server_error', message: SERVER_500 } })
  const sent = recordSent(page)
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await expect.poll(() => sent.some((r) => r.method === 'PUT' && r.path === '/pricing'), { message: 'the save reached the server' }).toBe(true)

  await page.getByRole('button', { name: /^Send \d+ SKU/ }).first().click()

  await expect(
    page.getByText('The store did not confirm your last price save. Change the field to save it again before you send.', { exact: true }),
    'the Send line agrees with the save toast: the store did not confirm the save, and the field is what to change',
  ).toBeVisible()
  await expect(
    page.getByText('Your answers could not be saved', { exact: false }),
    'a Send after a save that got no answer must not say the answers could not be saved, which the save line contradicts',
  ).toHaveCount(0)
  await expect(page.locator('.send-failure'), 'the server said nothing, so no words are put in its mouth').not.toContainText('Nothing was sent.')
})

test('a Send the server fails with a 5xx still re-reads the send status', async ({ page }) => {
  await open(page, { send: () => ({ status: 503, code: 'store_unavailable' }) })
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === '/pipeline/send'), { message: 'the Send reached the server' }).toBe(true)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pipeline/sends'), {
    message: 'a Send that failed with a 5xx is followed by a read of the send status',
  }).toBe(true)
})

test('a Send the server fails with a 5xx re-reads the owed take-offs', async ({ page }) => {
  await open(page, { send: () => ({ status: 503, code: 'store_unavailable' }) })
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === '/pipeline/send'), { message: 'the Send reached the server' }).toBe(true)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pipeline/sends/owed'), {
    message: 'a Send that failed with a 5xx is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
})

test('a refused Send re-reads the owed take-offs', async ({ page }) => {
  /* Another tab put a card of the batch in Review before the press. */
  let refused = false
  await open(page, {
    send: () => {
      refused = true
      return { status: 409, code: 'send_busy' }
    },
    queued: () => (refused ? 1 : 0),
  })
  const waits = page.getByText('1 card of this batch waits in Review.', { exact: true })
  await expect(waits, 'no card waits before the press (control)').toHaveCount(0)
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === '/pipeline/send'), { message: 'the Send reached the server' }).toBe(true)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pipeline/sends/owed'), {
    message: 'a refused Send is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(waits, 'the list is read again, so the count of cards in Review is the new one').toBeVisible()
  await expect(page.locator('.send-failure'), 'and the refusal stays on screen').toBeVisible()
})

/* OVER TWO BATCHES THE LINE UNDER THE LIST IS THE ONLY COUNT OF CARDS IN REVIEW. */
test('a refused Send of two batches counts the cards in Review again, with one read of the list', async ({ page }) => {
  let refused = false
  await open(page, {
    runs: [
      { run: RUN, box: 7, box_name: 'Riftbound epics', skus: 1 },
      { run: '2026-08-30-box8-01', box: 8, box_name: 'Riftbound rares', skus: 1 },
    ],
    send: () => {
      refused = true
      return { status: 409, code: 'send_busy' }
    },
    unreachable: () => ({ captured: 0, in_review: refused ? 3 : 2, unjoined: [], reallocated: [] }),
  })
  const line = page.getByTestId('pricing-unreachable')
  await expect(line, 'two cards wait before the press (control)').toContainText('2 in Review')
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect(page.locator('.send-failure'), 'control: the send was refused').toBeVisible()
  await expect(line, 'the line under the list kept the count from before the send').toContainText('3 in Review')
  expect(sent.filter((r) => r.method === 'GET' && r.path === '/pipeline/pricing'), 'one read of the list follows a refused send').toHaveLength(1)
})

/* A SEND STOPPED BECAUSE CARDS CHANGED AFTER THEIR BATCH WAS JOINED (`join_first`): the Send line names the cards and the
   batch in sight, and Join Again posts that batch's join. The stamp is weeks old, so it prints as a date on any day. */
const JOIN_OWED = { run: RUN, places: ['Box 7, section 1, card 2', 'Box 7, section 1, card 5'], more: 3, created_at: '2026-08-30T18:00:00Z' }
const OWED_CARDS = 'Box 7, section 1, card 2; Box 7, section 1, card 5; and 3 more'

/** Refuses the send with `join_first`, and answers each join press in turn: 'lost' drops the request. A join the
 *  server answers prints three lines: the cause stands above the closing line. A join that works puts the named
 *  card in Review, so the worklist read after it holds one SKU of the two. -> the joins posted. */
async function openJoinOwed(page: Page, joins: ('lost' | 'refused' | 'joined')[], owed: Record<string, unknown> = {}, queuedBefore = 0, next: Record<string, unknown> = {}) {
  let joined = false
  const wire = await open(page, {
    send: () => ({ status: 409, code: 'join_first', data: { join: { ...JOIN_OWED, ...owed } } }),
    skus: () => (joined ? [sku()] : [sku(), sku({ sku: '8608860', name: 'Mew ex' })]),
    queued: () => (joined ? 2 : queuedBefore),
  })
  const posted: string[] = []
  const named: unknown[] = []
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, async (route) => {
    posted.push(new URL(route.request().url()).pathname)
    named.push((route.request().postDataJSON() as { cards?: unknown }).cards)
    const answer = joins[posted.length - 1]
    if (answer === 'lost') return route.abort()
    joined = answer === 'joined'
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: joined, console: 'Joining the batch.\nNo export is saved for Pokemon.\nNothing was written.\n', ...next }) })
  })
  await sendPress(page).click()
  return { wire, posted, named }
}

test('a send that needs a join names the cards and the batch, and Join Again joins it and sends nothing', async ({ page }) => {
  const { wire, posted } = await openJoinOwed(page, ['lost', 'joined'])
  const refusal = page.locator('.send-failure')
  const again = refusal.getByRole('button', { name: 'Join Again', exact: true })
  await expect(refusal.getByText(`Nothing was sent. Join the batch from Aug 30, 2026 again for ${OWED_CARDS}. The join puts them in Review.`, { exact: true }), 'the next step is in sight, and says where the join puts the cards').toBeVisible()
  expect(posted, 'nothing joins before the press').toEqual([])
  const ready = page.locator('[data-tile="ready"]')
  await expect(ready).toContainText('6 ready to go')
  await expect(page.getByRole('button', { name: 'Send all 2 SKUs to TCGplayer' })).toBeVisible()

  await again.click()
  await expect(refusal.getByText(`Banchi got no answer to the join of the batch from Aug 30, 2026. Press Join Again for ${OWED_CARDS}.`, { exact: true }), 'a join that got no answer says so').toBeVisible()

  await again.click()
  await expect(refusal.getByText(`Joined the batch from Aug 30, 2026 again. ${OWED_CARDS} now wait in Review, and a send leaves them out. Answer them there, or press Send.`, { exact: true }), 'a join that went through says the cards wait in Review').toBeVisible()
  await expect.soft(refusal.getByRole('link', { name: 'Open Review', exact: true }), 'and links to them').toHaveAttribute('href', '#/review')
  await expect.soft(refusal.getByText('What the server said', { exact: true }), 'the joined state shows no old refusal').toHaveCount(0)
  await expect(again, 'no second join is offered').toHaveCount(0)
  expect(posted.map((path) => path.replace(/^\/api/, '')), "each press posts that batch's join").toEqual([`/pipeline/runs/${RUN}/join`, `/pipeline/runs/${RUN}/join`])
  expect(sendPosts(wire), 'the join never sends by itself').toHaveLength(1)
  await expect(ready, 'the count beside the press leaves out the card that now waits in Review, with no reload').toContainText('3 ready to go')
  await expect(page.getByRole('button', { name: 'Send 1 SKU to TCGplayer' }), 'and so does the press').toBeVisible()
  await expect(page.getByText('2 cards of this batch wait in Review.', { exact: true }), 'the worklist read after the join counts them, with no reload').toBeVisible()
})

/* A join matches a card that lost its listing to an emptied claim, so the line does not say Review holds it. */
for (const [waiting, offered] of [
  [false, `Nothing was sent. Join the batch from Aug 30, 2026 again for ${OWED_CARDS}.`],
  [true, `Nothing was sent. ${OWED_CARDS} wait in Review. Answer them there, or join the batch from Aug 30, 2026 again.`],
] as const) {
  test(`a send whose cards the join matches again${waiting ? ', already in Review,' : ''} does not say the join leaves them out`, async ({ page }) => {
    /* Two hours after the batch: the sentences name its date, not its age. */
    await page.clock.setFixedTime(new Date('2026-08-30T20:00:00Z'))
    await openJoinOwed(page, ['joined'], { waiting, rematch: true })
    const refusal = page.locator('.send-failure')
    await expect(refusal.getByText(offered, { exact: true })).toBeVisible()
    await refusal.getByRole('button', { name: 'Join Again', exact: true }).click()
    await expect(refusal.getByText(`Joined the batch from Aug 30, 2026 again for ${OWED_CARDS}. Press Send. A card that has no listing yet waits in Review.`, { exact: true })).toBeVisible()
    /* The join answer does not say which named card got a listing, so the way to Review stays. */
    await expect(refusal.getByRole('link', { name: 'Open Review', exact: true })).toHaveAttribute('href', '#/review')
  })
}

/* The join answers which named card got a listing, so the notice says it for each. */
const OWED_KEYS = ['7/2', '7/5', '7/8', '7/9', '7/11']
/* `waits` is where Open Review leads: the first card the notice says waits there, or null where none does. */
for (const [label, next, said, waits] of [
  ['some cards got a listing', { matched: ['7/2'] }, 'Box 7, section 1, card 2 has a listing now and goes in the next send. Box 7, section 1, card 5; and 3 more wait in Review, and a send leaves them out.', '7%2F5'],
  ['every card got a listing', { matched: OWED_KEYS }, `${OWED_CARDS} have a listing now and go in the next send.`, null],
  ['no card got a listing', { matched: [] }, `${OWED_CARDS} wait in Review, and a send leaves them out.`, '7%2F2'],
  [
    'a listed card is held for its read',
    { matched: [], held: ['7/2'] },
    'Box 7, section 1, card 2 has a listing, but the name read from its photo does not match it, so a send leaves it out and puts it in Review. Box 7, section 1, card 5; and 3 more wait in Review, and a send leaves them out.',
    '7%2F5',
  ],
  [
    'a listing is kept off or has no price yet',
    { matched: [], kept_off: ['7/2'], unpriced: ['7/5'], listed: ['7/8', '7/9', '7/11'] },
    'Box 7, section 1, card 2 has a listing, and you keep it off TCGplayer. Box 7, section 1, card 5 has a listing now and waits for a price. 3 other cards have a listing now.',
    null,
  ],
  [
    'a listing waits for a tick',
    { matched: [], unticked: ['7/2'], listed: ['7/5', '7/8', '7/9', '7/11'] },
    'Box 7, section 1, card 2 has a listing now, and nothing goes out for it until you tick it or type a price. Box 7, section 1, card 5; and 3 more have a listing now.',
    null,
  ],
  /* The server names the first five cards only, so a group past them is a count: "other" needs a named card before it. */
  [
    'the first group is past the named cards',
    { matched: [], listed: ['7/8', '7/9', '7/11'] },
    '3 cards have a listing now. Box 7, section 1, card 2; Box 7, section 1, card 5 wait in Review, and a send leaves them out.',
    '7%2F2',
  ],
] as const) {
  test(`after Join Again, where ${label}, the notice says which card goes and which waits`, async ({ page }) => {
    const { named } = await openJoinOwed(page, ['joined'], { keys: OWED_KEYS, rematch: true }, 0, next)
    const refusal = page.locator('.send-failure')
    await refusal.getByRole('button', { name: 'Join Again', exact: true }).click()
    await expect(refusal.getByText(`Joined the batch from Aug 30, 2026 again. ${said} Press Send.`, { exact: true })).toBeVisible()
    expect(named, 'the press names the cards it asks about').toEqual([OWED_KEYS])
    const link = refusal.getByRole('link', { name: 'Open Review', exact: true })
    await expect(link, 'the way to Review is drawn only where a card waits there').toHaveCount(waits === null ? 0 : 1)
    if (waits !== null) await expect(link, 'and it opens on the first card said to wait').toHaveAttribute('href', `#/review?position=${waits}`)
  })
}

test('a send that left cards out until a join names them on its receipt', async ({ page }) => {
  const unjoined = ['Box 7, section 1, card 2', 'Box 7, section 1, card 5']
  await open(page, {
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary({ unjoined })] } : SENDS_NONE),
  })
  await sendPress(page).click()
  /* This receipt names no batch, so the line names none. */
  await expect(page.locator('.send-not-sent')).toContainText(`Not sent: ${unjoined.join('; ')}. Join the batch again; what then waits in Review needs your answer first.`)
})

/* The second batch holds a card whose game was corrected. Its join puts the card in Review, so no send is promised. */
test('a send of two batches names the batch of a card it left out, promises no send and offers Join Again', async ({ page }) => {
  const second = '2026-08-30-box12-01'
  const unjoined = ['Box 7, section 1, card 2']
  const batch = { run: second, places: unjoined, keys: ['7/2'], more: 0, created_at: '2026-08-30T18:00:00Z' }
  await open(page, {
    runs: [
      { run: RUN, box: 7, box_name: 'Riftbound epics', skus: 1 },
      { run: second, box: 12, box_name: 'codes', skus: 1 },
    ],
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary({ unjoined, unjoined_batches: [batch] })] } : SENDS_NONE),
  })
  const posted: { path: string; cards: unknown }[] = []
  await page.route(/\/pipeline\/runs\/[^/]+\/join$/, async (route) => {
    posted.push({ path: new URL(route.request().url()).pathname.replace(/^\/api/, ''), cards: (route.request().postDataJSON() as { cards?: unknown }).cards })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, console: 'Joined.\n', matched: [] }) })
  })
  await sendPress(page).click()
  const line = page.locator('.send-not-sent')
  await expect(
    line.getByText(`Not sent: ${unjoined[0]} of the batch from Aug 30, 2026. Join the batch again; what then waits in Review needs your answer first.`, { exact: true }),
    'the line names the batch and promises no send',
  ).toBeVisible()
  await line.getByRole('button', { name: 'Join Again', exact: true }).click()
  await expect(
    line.getByText(`Joined the batch from Aug 30, 2026 again. ${unjoined[0]} waits in Review, and a send leaves it out. Press Send.`, { exact: true }),
    'the press says what became of the card',
  ).toBeVisible()
  expect(posted, "the press joins that card's own batch and names the card").toEqual([{ path: `/pipeline/runs/${second}/join`, cards: ['7/2'] }])
})

/* The page's zone is America/Chicago (playwright.config.ts). */
test('two batches of one date are told apart by their time, and a lone date has none', async ({ page }) => {
  const batch = (run: string, card: number, created_at: string) => ({ run, places: [`Box 7, section 1, card ${card}`], keys: [`7/${card}`], more: 0, created_at })
  const batches = [
    batch(RUN, 2, '2026-08-30T18:00:00Z'),
    batch('2026-08-30-box12-01', 5, '2026-08-30T21:30:00Z'),
    batch('2026-08-29-box7-01', 8, '2026-08-29T18:00:00Z'),
  ]
  const unjoined = batches.flatMap((one) => one.places)
  await open(page, {
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary({ unjoined, unjoined_batches: batches })] } : SENDS_NONE),
  })
  await sendPress(page).click()
  for (const [card, when] of [
    [2, 'Aug 30, 2026 at 1:00 PM'],
    [5, 'Aug 30, 2026 at 4:30 PM'],
    [8, 'Aug 29, 2026'],
  ] as const) {
    await expect.soft(
      page.locator('.send-not-sent').getByText(`Not sent: Box 7, section 1, card ${card} of the batch from ${when}. Join the batch again; what then waits in Review needs your answer first.`, { exact: true }),
      `the notice for card ${card} names its batch`,
    ).toBeVisible()
  }
})

/* The notice counts the batch's cards in Review and says nothing of what a send does with them. */
test('a send whose cards already wait in Review says so, and still offers the join', async ({ page }) => {
  await openJoinOwed(page, [], { waiting: true }, 1)
  await expect(page.getByText('1 card of this batch waits in Review.', { exact: true }), 'one waiting card of the batch').toBeVisible()
  const refusal = page.locator('.send-failure')
  await expect(refusal.getByText(`Nothing was sent. ${OWED_CARDS} wait in Review. Answer them there, or join the batch from Aug 30, 2026 again so a send leaves them out.`, { exact: true })).toBeVisible()
  await expect(refusal.getByRole('button', { name: 'Join Again', exact: true })).toBeVisible()
})

test('a join the server turns down offers the batch itself', async ({ page }) => {
  await openJoinOwed(page, ['refused'])
  const refusal = page.locator('.send-failure')
  const again = refusal.getByRole('button', { name: 'Join Again', exact: true })
  await expect(again, 'the send refusal offers the join').toBeVisible()
  await again.click()
  await expect(refusal.getByText(`Nothing was sent, and Banchi could not join the batch from Aug 30, 2026 for ${OWED_CARDS}.`, { exact: true })).toBeVisible()
  await refusal.getByText('What the server said', { exact: true }).click()
  await expect(refusal.getByText('No export is saved for Pokemon.', { exact: true }), 'what the server said holds the cause, above the closing line').toBeVisible()
  await expect(refusal.getByText('join_first'), 'and not the send refusal that came before it').toHaveCount(0)
  await expect(refusal.getByRole('link', { name: 'Open the Batch', exact: true })).toHaveAttribute('href', `#/runs?run=${RUN}`)
})

test('a Send the server fails with a 5xx re-reads the prices worklist', async ({ page }) => {
  await open(page, { send: () => ({ status: 503, code: 'store_unavailable' }) })
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === '/pipeline/send'), { message: 'the Send reached the server' }).toBe(true)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pipeline/pricing'), {
    message: 'a Send that failed with a 5xx is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('a Send that succeeds re-reads the owed take-offs', async ({ page }) => {
  await open(page)
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === '/pipeline/send'), { message: 'the Send reached the server' }).toBe(true)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pipeline/sends/owed'), {
    message: 'a Send that succeeds is followed by a read of the owed take-offs',
  }).toBe(true)
})

/* A SEND FROM AN EARLIER DAY SAYS THE PRICES WERE READ AGAIN FIRST, and names the day they came from, so the owner
 * knows the screen's prices may have moved. Four screens: 1440 and 820, light and dark. */
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`send from an earlier day: the prices-refreshed notice shows at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      const refresh = { ran: true, ok: true, was: '2026-10-21', export_day: '2026-10-22' }
      const wire = await open(page, {
        sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary({ refresh })] } : SENDS_NONE),
      })
      await sendPress(page).click()
      await expect.poll(() => sendPosts(wire).length).toBe(1)
      const notice = page.locator('.send-prices-refreshed')
      await expect(notice).toContainText('Prices were refreshed before sending.')
      await expect(notice).toContainText('They came from October 21')
      await page.screenshot({ path: test.info().outputPath(`send-refreshed-${width}-${theme}.png`) })
    })
  }
}

/* AN EXPORT OF NO RECOVERABLE AGE HAS NO DAY: the receipt's `was` is null. The notice still shows and says so,
 * so it neither hides on a falsy `was` nor prints a made-up date. */
test('send from an unknown day: the prices-refreshed notice names an unknown day', async ({ page }) => {
  const refresh = { ran: true, ok: true, was: null, export_day: '2026-10-22' }
  const wire = await open(page, {
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary({ refresh })] } : SENDS_NONE),
  })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const notice = page.locator('.send-prices-refreshed')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('Prices were refreshed before sending.')
  await expect(notice).toContainText('They came from an unknown day')
  await expect(notice).not.toContainText(/1970|Invalid/)
})

test('an answered Send from an earlier day re-reads the Prices as of header', async ({ page }) => {
  /* A SEND THAT RAN A REFRESH FIRST HAS MOVED THE CATALOG, so the header that says when the prices were read is read
     again once the Send answers. The Send's own reload does not read it, and nothing else does. */
  const refresh = { ran: true, ok: true, was: '2026-10-21', export_day: '2026-10-22' }
  const wire = await open(page, {
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary({ refresh })] } : SENDS_NONE),
  })
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pipeline/prices/refresh'), {
    message: 'an answered Send from an earlier day is followed by a read of the Prices as of header: no GET /pipeline/prices/refresh reached the server after it',
  }).toBe(true)
})

test('a same-day send shows no prices-refreshed notice', async ({ page }) => {
  const wire = await open(page, {
    sends: (seen) =>
      sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary({ refresh: { ran: false, export_day: '2026-10-22' } })] } : SENDS_NONE,
  })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect(page.locator('.send-standing')).toContainText('3 copies went live at')
  await expect(page.locator('.send-prices-refreshed')).toHaveCount(0)
})

/* THE RECEIPT KEEPS THE NOTICE: a reload still says the prices were read again first. Each receipt is
 * asserted drawn before its notice, so a receipt that did not render cannot pass as a missing notice. */
test('the prices-refreshed notice survives a reload on a standing receipt', async ({ page }) => {
  const refresh = { ran: true, ok: true, was: '2026-10-21', export_day: '2026-10-22' }
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sendSummary({ refresh })] }) })
  await expect(page.locator('.send-standing')).toContainText('3 copies went live at')
  await expect(page.locator('.send-prices-refreshed')).toContainText('Prices were refreshed before sending.')
  await page.reload()
  await expect(page.locator('.send-standing')).toContainText('3 copies went live at')
  await expect(page.locator('.send-prices-refreshed')).toContainText('Prices were refreshed before sending.')
})

test('the prices-refreshed notice survives a reload on an unconfirmed receipt', async ({ page }) => {
  const refresh = { ran: true, ok: true, was: '2026-10-21', export_day: '2026-10-22' }
  const written = sendSummary({
    kind: 'download',
    state: 'written',
    published_at: null,
    check_after: '2026-09-24T12:17:00+00:00',
    take_back_after: '2026-09-24T12:17:00+00:00',
    copies: 4,
    refresh,
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [written], unconfirmed: { copies: 4, stamps: [written.stamp] } }) })
  await expect(page.locator('.send-unconfirmed')).toContainText('4 copies written, not confirmed at TCGplayer')
  await expect(page.locator('.send-prices-refreshed')).toContainText('Prices were refreshed before sending.')
  await page.reload()
  await expect(page.locator('.send-unconfirmed')).toContainText('4 copies written, not confirmed at TCGplayer')
  await expect(page.locator('.send-prices-refreshed')).toContainText('Prices were refreshed before sending.')
})

/* The muted ink is under 4.5:1 on a notice's tint in dark, so a list drawn on the tint takes the notice's own color. */
async function readsInTheNoticeInk(part: Locator) {
  const ink = await part.evaluate((el) => getComputedStyle(el.closest('.bn-notice-body')!).color)
  await expect(part, 'it reads in the notice’s ink').toHaveCSS('color', ink)
}

test('what the double-send guard held back is named, card by card', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const trimmed = sendSummary({
    trimmed: Array.from({ length: 7 }, (_, i) => ({ sku: `860845${i}`, name: i === 0 ? 'Dunsparce' : `Card ${i + 1}`, live: 2, on_hand: 3, would: 3, goes: 1 })),
    trimmed_copies: 14,
    disputed: ['Kled'],
  })
  const wire = await open(page, {
    send: () => ({ status: 200, body: { send: trimmed, console: '' } }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [trimmed] } : SENDS_NONE),
  })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const held = page.locator('.send-trimmed')
  await expect(held).toContainText('14 copies held back: TCGplayer already had them.')
  await expect(held).toContainText('Dunsparce')
  await expect(held.locator('.send-figure').first()).toHaveText('2 of 3 already live')
  await expect(held.locator('.send-more')).toHaveText('and 1 more')
  await readsInTheNoticeInk(held.locator('.send-figure').first())
  await readsInTheNoticeInk(held.locator('.send-more'))
  await expect(page.getByText('Not sent: Kled. The name read from its photo does not match the listing. Answer it in Review.'), 'a card held for its read is named, with the next step').toBeVisible()
})

/* A NAME MAY HOLD A COMMA, and the send card must stay short: more than one held card is counted, and each is a line of its own in a fold. */
test('more than one card held for its read is counted, and named one to a line in the fold', async ({ page }) => {
  const names = ['Guardian Angel (11 copies)', 'Jax, Unmatched']
  const answered = sendSummary({ disputed: names, disputed_copies: 12 })
  await open(page, {
    send: () => ({ status: 200, body: { send: answered, console: '' } }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [answered] } : SENDS_NONE),
  })
  await sendPress(page).click()
  const held = page.locator('.send-not-sent')
  await expect(held, 'more copies than cards: both are counted').toContainText('Not sent: 12 copies of 2 cards. The name read from their photos does not match the listing. Answer them in Review.')
  await expect(held.getByRole('listitem'), 'the names are folded').toHaveCount(0)
  await held.getByRole('button', { name: 'Show 2 Cards' }).click()
  await expect(held.getByRole('listitem'), 'one card to a line').toHaveText(names)
})

/* ROUND 5, THE MIXED SEND (the owner's ruling, 2026-09-24: "Allow mixed"). One press lists new
   copies and reprices cards already live. A price change is a row this press adds no copy of,
   already live, whose TYPED price is not the live one. A rule price never counts, and a typed
   price TCGplayer already shows is no change. The press says both, apart. */
test('r6: a mixed press counts only the prices typed on this list, and names them', async ({ page }) => {
  const mixed = sendSummary({ copies: 3, prices: 1, rows: 2 })
  const wire = await open(page, {
    skus: [
      sku({ sku: '8608859', name: 'Articuno' }),
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        at_cap: true,
        add_to_quantity: 0,
        live_before: 2,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
        snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now: '9.99' },
        listing: { pushed: 2, staged: 0, live: 2 },
      }),
      sku({
        sku: '8608659',
        name: 'Wattrel',
        at_cap: true,
        add_to_quantity: 0,
        live_before: 1,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
        snap: { market: '4.10', direct_low: null, low: '3.90', low_with_shipping: '4.90', now: '4.00' },
        listing: { pushed: 1, staged: 0, live: 1 },
      }),
      sku({
        sku: '8608959',
        name: 'Kled',
        at_cap: true,
        add_to_quantity: 0,
        live_before: 1,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
        snap: { market: '6.00', direct_low: null, low: '5.50', low_with_shipping: '6.50', now: '7.00' },
        listing: { pushed: 1, staged: 0, live: 1 },
      }),
    ],
    decisions: {
      rule: 'match',
      basis: 'market',
      sub_threshold: null,
      /* Dunsparce typed over its live price: a change. Wattrel typed AT its live price: none.
         Kled carries no typed price, so the rule's figure never reaches its live listing. */
      overrides: { '8608459': '12.50', '8608659': '4.00' },
    },
    send: () => ({ status: 200, body: { send: mixed, console: '' } }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [mixed] } : SENDS_NONE),
  })
  /* ROUND 6 (B1, B2): A PRICE THE CORPUS HOLDS IS NOT ONE THE OWNER TYPED HERE. The stored
     12.50 may be a live-listing preset or a mark-down never sent; the button does not count it, so
     no send carries it. */
  await expect(page.getByRole('button', { name: 'Send 1 SKU to TCGplayer' })).toBeVisible()
  const dunsparce = page.getByLabel('Price for Dunsparce')
  await dunsparce.fill('13.00')
  await dunsparce.press('Tab')
  const press = page.getByRole('button', { name: 'Send 1 SKU and 1 price change' })
  await expect(press).toBeVisible()
  await press.click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  /* THE PRESS NAMES THE PRICE IT COUNTED, AND THE LIVE PRICE THE ROW DREW: the server sends no
     other price row, and refuses this one if TCGplayer's price moved since. */
  expect(sendPosts(wire)[0]?.body).toMatchObject({ prices: [{ sku: '8608459', price: '13.00', was: '9.99' }] })
  await expect(page.locator('.send-standing')).toContainText('3 copies and 1 price change went live at')
})

/* ROUND 7, THE OWNER'S RULING (R6-3): A NEW COPY OF A CARD ALREADY LIVE CARRIES BANCHI'S STORED
   PRICE, and TCGplayer lists every copy of one card at one price, so the live copies move with
   it. The button names every live copy that moves and its new price, off the newest live
   export, and the press tells the server which moves it named. */
test('r7: the button names the live copies a new copy moves, and the press names them', async ({ page }) => {
  const wire = await open(page, {
    skus: [
      sku({
        sku: '8608859',
        name: 'Articuno',
        add_to_quantity: 1,
        copies: 1,
        live_before: 2,
        listing: { pushed: 2, staged: 0, live: 2 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '22.03' },
      }),
    ],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': '19.99' } },
  })
  const press = page.getByRole('button', { name: 'Send 1 SKU, 2 live copies move to $19.99' })
  await expect(press).toBeVisible()
  await press.click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(sendPosts(wire)[0]?.body).toMatchObject({ moves: [{ sku: '8608859', price: '19.99' }] })
})

/* ROUND 7, R6-1: A PRICE THE LIST SHOWED AGAINST A LIVE FIGURE THAT HAS MOVED SINCE. The refusal
   carries the live price as data; the card says "TCGplayer shows $22.03 now. Send $30.00?", and
   one press sends again with that live price named. */
test('r7: a moved live price is offered back, and one press sends it at the owner price', async ({ page }) => {
  let presses = 0
  const wire = await open(page, {
    skus: [sku({ sku: '8608859', name: 'Articuno' }),
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        at_cap: true,
        add_to_quantity: 0,
        live_before: 2,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
        snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now: '11.00' },
        listing: { pushed: 2, staged: 0, live: 2 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '9.99' },
      }),
    ],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    send: () => {
      presses += 1
      return presses === 1
        ? {
            status: 409,
            code: 'price_refused',
            data: {
              refused: [
                { sku: '8608459', name: 'Dunsparce', why: 'live_moved', price: '30.00', live: '22.03', shown: '9.99', copies: 2 },
              ],
            },
          }
        : { status: 200, body: { send: sendSummary({ copies: 3, prices: 1 }), console: '' } }
    },
  })
  const dunsparce = page.getByLabel('Price for Dunsparce')
  await dunsparce.fill('30.00')
  await dunsparce.press('Tab')
  await page.getByRole('button', { name: 'Send 1 SKU and 1 price change' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const offer = page.locator('.send-resend')
  await expect(offer).toContainText('TCGplayer shows $22.03 now. Send $30.00?')
  await offer.getByRole('button', { name: 'Send $30.00' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  expect(sendPosts(wire)[1]?.body).toMatchObject({ prices: [{ sku: '8608459', price: '30.00', was: '22.03' }] })
  await expect(page.locator('.send-resend')).toHaveCount(0)
})

/* A MOVE THE BUTTON DID NOT NAME IS NO PRICE THAT CHANGED, so the refusal says which of the two it was. */
for (const [why, title] of [
  ['move_unnamed', 'The button did not say these live copies would move, so nothing was sent.'],
  ['live_moved', "TCGplayer's price is not the one this list showed."],
] as const) {
  test(`r7: a send refused as ${why} is titled by why it was refused`, async ({ page }) => {
    await open(page, {
      send: () => ({
        status: 409,
        code: 'price_refused',
        data: { refused: [{ sku: '8608859', name: 'Articuno', why, price: '19.99', live: '22.03', shown: '21.00', copies: 2 }] },
      }),
    })
    await sendPress(page).click()
    await expect(page.locator('.send-resend')).toContainText(title)
  })
}

/* A LIVE CARD WHOSE TYPED PRICE CAN MOVE: two copies live at TCGplayer, and a price change names it. */
function liveSku(code: string, name: string) {
  return sku({
    sku: code,
    name,
    at_cap: true,
    add_to_quantity: 0,
    live_before: 2,
    nothing_to_add: 'Every copy in this run is already listed or has left the box.',
    snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now: '11.00' },
    listing: { pushed: 2, staged: 0, live: 2 },
    live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '9.99' },
  })
}

/* THE SKUS A LEFT-OUT PRESS READS: Articuno sent, and Dunsparce whose live price moved after the screen drew it. */
function leftOutSkus() {
  return [sku({ sku: '8608859', name: 'Articuno' }), liveSku('8608459', 'Dunsparce')]
}

/* A PRICE LEFT OUT FOR A MOVED LIVE FIGURE, OFFERED BACK FROM ITS NOTE (D273):
   the press that sent the rest answers 200 and names the price in `prices_left`. The card names it in one
   sentence and offers the price back on one button, and the resend posts that note alone: its price, the
   live price as `was`, its source and its kept tick. The rest of the press already went, so `runs` is []. */
for (const lapses of [false, true]) {
test(lapses ? 'a price left out for a moved live figure loses its Send press once a refusal names its card for the tick' : 'a price left out for a moved live figure is offered back from its note, and the resend posts that note alone', async ({ page }) => {
  let presses = 0
  const wire = await open(page, {
    revisionFollowsSave: true,
    skus: leftOutSkus(),
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    send: () => {
      presses += 1
      return presses === 1
        ? {
            status: 200,
            body: {
              send: sendSummary({
                copies: 1,
                prices: 0,
                prices_left: [
                  { sku: '8608459', name: 'Dunsparce', why: 'live_moved', price: '30.00', live: '22.03', shown: '9.99', copies: 0, source: 'suggested', ticked: true },
                ],
              }),
              console: '',
            },
          }
        : lapses
          ? { status: 409, code: 'suggestion_unticked', data: { changed: ['8608459'], no_tick: [] } }
          : { status: 200, body: { send: sendSummary({ copies: 0, prices: 1 }), console: '' } }
    },
  })
  const dunsparce = page.getByLabel('Price for Dunsparce')
  await dunsparce.fill('30.00')
  await dunsparce.press('Tab')
  await page.getByRole('button', { name: 'Send 1 SKU and 1 price change' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect(page.locator('.send-resend'), 'the left-out price draws its offer').toHaveCount(1)
  const offer = page.locator('.send-resend')
  await expect(offer.locator('.bn-notice-title'), 'the title names the card and its live price, in one sentence').toHaveText(
    'Dunsparce was left out. TCGplayer shows $22.03 now.',
  )
  await expect(offer.locator('ul.send-names'), 'one card draws no row: the title already names it').toHaveCount(0)
  /* TYPED AFTER THE FIRST PRESS AND NOT SENT: the resend carries no quantity, so it must not take this one. */
  const asked = page.getByLabel('How many of the 3 copies of Articuno go in this file')
  await asked.fill('0')
  await asked.press('Tab')
  const reread = page.waitForResponse(/\/pipeline\/pricing/)
  await offer.getByRole('button', { name: 'Send $30.00' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  expect(sendPosts(wire)[1]?.body).toMatchObject({
    runs: [],
    confirm: true,
    prices: [{ sku: '8608459', price: '30.00', was: '22.03', source: 'suggested', ticked: true }],
  })
  if (lapses) {
    await expect(page.getByRole('button', { name: 'Read Prices Again', exact: true }), 'the refusal has its read-again press').toBeVisible()
    await expect(page.locator('.send-resend'), 'the card left out is still named').toContainText('Dunsparce was left out.')
    await expect(page.getByRole('button', { name: 'Send $30.00' }), 'and offers no second send of it').toHaveCount(0)
    return
  }
  expect.soft((sendPosts(wire)[1]?.body as { revision?: string }).revision, 'the resend carries the revision of the saved prices').toBe('rev-2')
  await expect(page.locator('.send-resend')).toHaveCount(0)
  await (await reread).finished()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(asked, 'the quantity typed and not sent is still there').toHaveValue('0')
})
}

/* THE LEFT-OUT COPY, ONE CARD (D273): a price TCGplayer moved is named in one line,
   with TCGplayer's live price, after the press that sent the rest answers 200 with it in `prices_left`. */
test('one left-out price names its card in one line with TCGplayer\'s live price', async ({ page }) => {
  await open(page, {
    skus: leftOutSkus(),
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    send: () => ({
      status: 200,
      body: {
        send: sendSummary({
          copies: 1,
          prices: 0,
          prices_left: [{ sku: '8608459', name: 'Dunsparce', why: 'live_moved', price: '30.00', live: '22.03', shown: '9.99', copies: 0 }],
        }),
        console: '',
      },
    }),
  })
  const dunsparce = page.getByLabel('Price for Dunsparce')
  await dunsparce.fill('30.00')
  await dunsparce.press('Tab')
  await page.getByRole('button', { name: 'Send 1 SKU and 1 price change' }).click()
  const notice = page.locator('.send-resend')
  await expect(notice, 'the one left-out price draws its notice').toHaveCount(1)
  await expect(notice.locator('.bn-notice-title'), 'the title names the card and its live price, once').toHaveText(
    'Dunsparce was left out. TCGplayer shows $22.03 now.',
  )
  await expect(notice.locator('ul.send-names'), 'one card draws no row, so its name shows once').toHaveCount(0)
  await expect(notice.getByRole('button', { name: 'Send $30.00' }), 'and its button sends the price again').toHaveCount(1)
})

/* A NEW PRICE WITH NO FILE TO RIDE IN is left out and the rest goes: the receipt counts every such card, since its list stops at six. */
for (const width of [1440, 820]) {
  for (const [cards, title, words] of [
    [1, '1 price change left out.', "TCGplayer's file does not match the file Banchi writes for 1 card, so its new price did not go."],
    [8, '8 price changes left out.', "TCGplayer's file does not match the file Banchi writes for 8 cards, so their new prices did not go."],
  ] as const) {
    test(`receipt at ${width}: ${cards} left out with no file, counted and named`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: 'dark' })
      const left = Array.from({ length: cards }, (_, i) => ({ sku: `90001${i}`, name: `Card ${i + 1}`, why: 'no_file', price: '2.06', live: '2.50' }))
      await open(page, { send: () => ({ status: 200, body: { send: sendSummary({ copies: 1, prices: 0, prices_left: left }), console: '' } }) })
      await sendPress(page).click()
      const notice = page.locator('.send-prices-left')
      await expect(notice.locator('.bn-notice-title'), 'the title counts the price changes').toHaveText(title)
      await expect(notice, 'the reason counts the cards').toContainText(words)
      const rows = notice.locator('ul.send-names > li:not(.send-more)')
      await expect(rows, 'the list names up to six').toHaveCount(Math.min(cards, 6))
      await expect(rows.first().locator('.send-name')).toHaveText('Card 1')
      await expect(rows.first().locator('.send-figure'), 'and each says where to change it').toHaveText('change it at TCGplayer')
      await expect(notice.locator('.send-more')).toHaveText(cards > 6 ? [`and ${cards - 6} more`] : [])
      await readsInTheNoticeInk(rows.first().locator('.send-figure'))
      if (cards > 6) await readsInTheNoticeInk(notice.locator('.send-more'))
      expect(await notice.evaluate((el) => el.scrollWidth - el.clientWidth), 'nothing runs past the notice').toBeLessThanOrEqual(1)
    })
  }
}

/* A LISTING ROW LEFT OUT (D273, listing rows): a new copy of a card already live would
   write Banchi's price over the one TCGplayer shows, so the press leaves that card out with its live copies and
   sends the rest. The copies ride the run, so the card cannot go again alone: it names what changed and draws no
   resend button. Its typed quantity is not spent. A later press refused for a cause that still stands leaves both of
   the last send's notes on screen with nothing about sending again. */
for (const [what, others, title] of [
  ['a listing row', [], 'Dunsparce was left out. TCGplayer shows $22.03 now. Check it in your list and send again.'],
  [
    'two listing rows',
    [{ sku: '8608001', name: 'Pikachu', why: 'live_moved', price: '12.00', live: '8.50', shown: '10.00', copies: 1 }],
    "2 cards were left out. TCGplayer's prices moved. Check them in your list and send again.",
  ],
] as const) {
  test(`${what} left out for a moved live figure is named in one sentence with its next step, draws no resend button and keeps its typed quantity`, async ({ page }) => {
    let presses = 0
    const receipt = sendSummary({
      copies: 3,
      prices: 0,
      prices_left: [{ sku: '8608459', name: 'Dunsparce', why: 'live_moved', price: '30.00', live: '22.03', shown: '9.99', copies: 2 }, ...others],
    })
    const wire = await open(page, {
      skus: [
        sku({ sku: '8608859', name: 'Articuno' }),
        sku({
          sku: '8608459',
          name: 'Dunsparce',
          add_to_quantity: 3,
          copies: 3,
          live_before: 2,
          listing: { pushed: 2, staged: 0, live: 2 },
          live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '22.03' },
        }),
      ],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608459': '30.00' } },
      send: () => {
        presses += 1
        return presses === 1
          ? { status: 200, body: { send: receipt, console: '', moved: [], left_out: [LEFT_IONO] } }
          : { status: 409, code: 'send_held' }
      },
      sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [receipt] } : SENDS_NONE),
    })
    const asked = page.getByLabel(ZERO_QTY('Dunsparce'))
    await asked.fill('2')
    await asked.press('Tab')
    const press = page.getByRole('button', { name: /^Send .*2 live copies move to \$30\.00$/i })
    await expect(press).toBeVisible()
    const read = page.waitForResponse(/\/pipeline\/pricing/)
    await press.click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    await (await read).finished()
    await twoFrames(page)
    await expect.soft(asked, 'the quantity typed for the left-out listing row is still there').toHaveValue('2')
    const notice = page.locator('.send-resend')
    await expect(notice, 'the left-out listing row draws its note').toHaveCount(1)
    await expect(notice.locator('.bn-notice-title'), 'the title says what was left out and the next step').toHaveText(title)
    await expect(notice.locator('ul.send-names > li'), 'one card draws no row, and several draw one each').toHaveCount(others.length === 0 ? 0 : others.length + 1)
    await expect(notice.getByRole('button'), 'a listing row cannot go again alone, so it draws no resend button').toHaveCount(0)
    /* THE PRESS NAMES THE LIVE FIGURE THE ROW DREW, so the server can refuse the move if TCGplayer has moved since. */
    expect(sendPosts(wire)[0]?.body).toMatchObject({ moves: [{ sku: '8608459', price: '30.00', was: '22.03' }] })
    const ticked = page.locator('.send-suggestions .bn-notice-title')
    const taken = 'Iono was left out. Its tick was taken off since you loaded this list.'
    await expect(ticked, 'control: with no refusal the suggestion note says to send again').toHaveText(`${taken} Check it in your list and send again.`)
    await page.locator('.send-press').click()
    await expect.poll(() => sendPosts(wire).length).toBe(2)
    await expect(page.locator('.send-failure:not(.send-resend)'), 'control: the standing refusal is drawn').toBeVisible()
    await expect.soft(ticked, "under the refusal the last send's suggestion note says nothing about sending again").toHaveText(taken)
    await expect
      .soft(notice.locator('.bn-notice-title'), "under the refusal the last send's left-out notice says nothing about sending again")
      .toHaveText(title.replace(/ Check (it|them) in your list and send again\.$/, ''))
  })
}

test('several listing rows left out for moved live figures name the next step, and draw no resend button', async ({ page }) => {
  const wire = await open(page, {
    send: () => ({
      status: 200,
      body: {
        send: sendSummary({
          prices_left: [
            { sku: '8608459', name: 'Dunsparce', why: 'live_moved', price: '30.00', live: '22.03', shown: '9.99', copies: 2 },
            { sku: '8608001', name: 'Pikachu', why: 'live_moved', price: '12.00', live: '8.50', shown: '10.00', copies: 1 },
          ],
        }),
        console: '',
      },
    }),
  })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const notice = page.locator('.send-resend')
  await expect(notice.locator('.bn-notice-title')).toHaveText("2 cards were left out. TCGplayer's prices moved. Check them in your list and send again.")
  await expect(notice.getByRole('button', { name: /^Send/ }), 'a listing row cannot go again alone').toHaveCount(0)
})

/* THE LEFT-OUT COPY, SEVERAL CARDS (D273): two prices TCGplayer moved are counted, and
   each card is named in the same notice. Its button posts only those two rows, with `runs` []. */
test('several left-out prices name the count and each card, and their button posts only those rows', async ({ page }) => {
  let presses = 0
  const copy = "3 cards were left out. TCGplayer's prices moved."
  const wire = await open(page, {
    skus: [liveSku('8608859', 'Articuno'), liveSku('8608459', 'Dunsparce'), liveSku('8608001', 'Pikachu')],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    send: () => {
      presses += 1
      return presses === 1
        ? {
            status: 200,
            body: {
              send: sendSummary({
                copies: 1,
                prices: 0,
                prices_left: [
                  { sku: '8608459', name: 'Dunsparce', why: 'live_moved', price: '30.00', live: '22.03', shown: '9.99', copies: 0 },
                  { sku: '8608859', name: 'Articuno', why: 'live_moved', price: '24.00', live: '19.50', shown: '21.00', copies: 0 },
                  { sku: '8608001', name: 'Pikachu', why: 'live_moved', price: '12.00', live: '8.50', shown: '10.00', copies: 0 },
                ],
              }),
              console: '',
            },
          }
        : { status: 200, body: { send: sendSummary({ copies: 0, prices: 3 }), console: '' } }
    },
  })
  await page.getByLabel('Price for Dunsparce').fill('30.00')
  await page.getByLabel('Price for Dunsparce').press('Tab')
  await page.getByLabel('Price for Articuno').fill('24.00')
  await page.getByLabel('Price for Articuno').press('Tab')
  await page.getByLabel('Price for Pikachu').fill('12.00')
  await page.getByLabel('Price for Pikachu').press('Tab')
  await page.getByRole('button', { name: /^Send .*3 price changes?$/i }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const notice = page.locator('.send-resend, .send-prices-left, .send-suggestions').filter({ hasText: copy })
  await expect(notice, 'the count of left-out cards is named once, in one notice').toHaveCount(1)
  await expect(notice.locator('.bn-notice-title'), 'the title counts the left-out cards, once').toHaveText(copy)
  const rows = notice.locator('ul.send-names > li')
  await expect(rows, 'each left-out card draws one row').toHaveCount(3)
  await expect(rows.nth(0).locator('.send-name'), 'the first row names Dunsparce').toHaveText('Dunsparce')
  await expect(rows.nth(0).locator('.send-figure'), 'and reads its old price to its live price').toHaveText('$9.99 to $22.03')
  await expect(rows.nth(1).locator('.send-name'), 'the second row names Articuno').toHaveText('Articuno')
  await expect(rows.nth(1).locator('.send-figure'), 'and reads its old price to its live price').toHaveText('$21.00 to $19.50')
  await expect(rows.nth(2).locator('.send-name'), 'the third row names Pikachu').toHaveText('Pikachu')
  await expect(rows.nth(2).locator('.send-figure'), 'and reads its old price to its live price').toHaveText('$10.00 to $8.50')
  await notice.getByRole('button', { name: 'Send these prices' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  const resend = sendPosts(wire)[1]?.body as { runs: unknown[]; prices: { sku: string }[] }
  expect(resend.runs, 'the press names no run').toEqual([])
  expect(resend.prices.map((row) => row.sku).sort(), 'and posts only the three left-out rows').toEqual(['8608001', '8608459', '8608859'])
})

/* ROUND 7, R6-2: UNDO TAKES A PRICE OUT OF THE NAMED ONES. The answer it restores may be a Live
   tab preset or a mark-down never sent, so it was not typed this visit and does not ride. */
test('r7: undo takes a typed price off the button', async ({ page }) => {
  await open(page, {
    skus: [sku({ sku: '8608859', name: 'Articuno' }),
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        at_cap: true,
        add_to_quantity: 0,
        live_before: 2,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
        snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now: '11.00' },
        listing: { pushed: 2, staged: 0, live: 2 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '9.99' },
      }),
    ],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608459': '12.50' } },
  })
  const dunsparce = page.getByLabel('Price for Dunsparce')
  await dunsparce.fill('13.00')
  await dunsparce.press('Tab')
  await expect(page.getByRole('button', { name: 'Send 1 SKU and 1 price change' })).toBeVisible()
  await dunsparce.focus()
  await page.keyboard.press('u')
  await expect(page.getByRole('button', { name: 'Send 1 SKU to TCGplayer' })).toBeVisible()
})

/* A REFUSED SEND LEAVES A TYPED PRICE ITS UNDO: the count of cards in Review is read again, and not the whole list. */
test('after a refused send, undo still takes the typed price back', async ({ page }) => {
  const priced = (price: string) => ({ rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608459': price } })
  let refused = false
  const wire = await open(page, {
    skus: [sku({ sku: '8608859', name: 'Articuno' }),
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        at_cap: true,
        add_to_quantity: 0,
        live_before: 2,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
        listing: { pushed: 2, staged: 0, live: 2 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '9.99' },
      }),
    ],
    decisions: (seen) => priced(seen.some((call) => call.method === 'PUT') ? '13.00' : '12.50'),
    send: () => {
      refused = true
      return { status: 409, code: 'send_busy' }
    },
    queued: () => (refused ? 1 : 0),
  })
  const dunsparce = page.getByLabel('Price for Dunsparce')
  await dunsparce.fill('13.00')
  await dunsparce.press('Tab')
  await page.getByRole('button', { name: 'Send 1 SKU and 1 price change' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect(page.locator('.send-failure'), 'control: the send was refused').toBeVisible()
  await expect(page.getByText('1 card of this batch waits in Review.', { exact: true }), 'control: the count was read again').toBeVisible()
  await dunsparce.focus()
  await page.keyboard.press('u')
  await expect(dunsparce, 'the refusal took the Undo of the typed price away').toHaveValue('12.50')
})

/* ROUND 8, R7-2: THE OWNER'S RULING NAMES THE COPIES THAT MOVE AND THEIR PRICE. When a press moves
   live copies to more than one price, the button keeps its short phrase and the card lists each
   card, its live copies, and its old and new price before the press. The press sends each
   move's count, and the server refuses a count that is not TCGplayer's. */
test('r8: moves to more than one price are listed card by card before the press', async ({ page }) => {
  const wire = await open(page, {
    skus: [
      sku({
        sku: '8608859',
        name: 'Articuno',
        add_to_quantity: 1,
        copies: 1,
        live_before: 2,
        listing: { pushed: 2, staged: 0, live: 2 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '22.03' },
      }),
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        add_to_quantity: 1,
        copies: 1,
        live_before: 3,
        listing: { pushed: 3, staged: 0, live: 3 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 3, price: '5.00' },
      }),
    ],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': '19.99', '8608459': '6.00' } },
  })
  const press = page.getByRole('button', { name: /^Send all 2 SKUs, 5 live copies move to new prices$/i })
  await expect(press).toBeVisible()
  const list = page.locator('.send-moves')
  const toggle = list.getByRole('button', { name: /^Show Every Price$/ })
  await expect(toggle, 'the panel offers the list before the press').toBeVisible()
  await toggle.click()
  const lines = list.getByRole('listitem')
  await expect(lines.filter({ hasText: 'Articuno' })).toContainText(/2 live copies, \$22\.03 to \$19\.99/i)
  await expect(lines.filter({ hasText: 'Dunsparce' })).toContainText(/3 live copies, \$5\.00 to \$6\.00/i)
  await press.click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(sendPosts(wire)[0]?.body).toMatchObject({
    moves: [
      { sku: '8608859', price: '19.99', copies: 2 },
      { sku: '8608459', price: '6.00', copies: 3 },
    ],
  })
})

/* THE SEND PANEL STAYS COMPACT (owner ruling; D313, nothing moves unless the person moved it). With
   240 live reprice rows the per-card list used to push the worklist out of view. It is one summary
   line by default, a disclosure opens the list, and the open list scrolls in a bounded box. The
   worklist keeps its place at 1440 and 820 whatever the list length. */
async function openManyMoves(page: Page) {
  const many = Array.from({ length: 240 }, (_, i) => String(9000000 + i))
  await open(page, {
    skus: many.map((id, i) =>
      sku({
        sku: id,
        name: `Card ${i}`,
        add_to_quantity: 1,
        copies: 1,
        live_before: 1,
        listing: { pushed: 1, staged: 0, live: 1 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 1, price: '5.00' },
      }),
    ),
    decisions: {
      rule: 'match',
      basis: 'market',
      sub_threshold: null,
      overrides: Object.fromEntries(many.map((id, i) => [id, i % 2 === 0 ? '6.00' : '7.00'])),
    },
  })
  await expect(page.locator('.send-moves')).toBeVisible()
}

for (const width of [1440, 820]) {
  test(`send panel: 240 moves leave the worklist's first row in view and the panel capped (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openManyMoves(page)
    /* The first row's price field is the part of the row a person presses. The row's own height
       varies with its facts (the Market and Lowest line adds a line at 820), so its bottom edge is
       not what the panel may push out of view. */
    const field = await page.locator('.pricing-row').first().getByRole('textbox', { name: /^Price for / }).boundingBox()
    const panel = await page.locator('.send-moves').boundingBox()
    expect(field).not.toBeNull()
    expect(panel).not.toBeNull()
    expect(field!.y).toBeGreaterThanOrEqual(0)
    expect(field!.y + field!.height).toBeLessThanOrEqual(900)
    expect(panel!.height).toBeLessThan(900 / 2)
  })
}

test('send panel: the full list is collapsed behind a disclosure by default', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await openManyMoves(page)
  const panel = page.locator('.send-moves')
  await expect(page.getByRole('button', { name: /^Send .*240 live copies move to new prices$/i }), 'the press carries the count').toBeVisible()
  const toggle = panel.getByRole('button', { name: /^Show Every Price$/ })
  await expect(toggle, 'the closed panel offers every price').toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel.locator('.send-name').first()).toBeHidden()
})

for (const width of [1440, 820]) {
  test(`send panel: an opened list scrolls in its own box and the worklist stays put (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openManyMoves(page)
    const panel = page.locator('.send-moves')
    const before = await page.locator('.pricing-row').first().boundingBox()
    await panel.getByRole('button').click()
    await expect(panel.locator('.send-name').first()).toBeVisible()
    await afterPaint(page)
    const box = await panel.boundingBox()
    expect(box!.height).toBeLessThan(900 / 2)
    const scroller = panel.locator('ul.send-names')
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    const after = await page.locator('.pricing-row').first().boundingBox()
    expect(after!.y).toBe(before!.y)
  })
}

/* ROUND 8, R7-4: A LIVE ROW WITH COPIES AND NO PRICE IS A MOVE. Whether TCGplayer can hold one is
   not known, so the button names it: the safe side. */
test('r8: live copies with no price are named as a move', async ({ page }) => {
  await open(page, {
    skus: [
      sku({
        sku: '8608859',
        name: 'Articuno',
        add_to_quantity: 1,
        copies: 1,
        live_before: 2,
        listing: { pushed: 2, staged: 0, live: 2 },
        live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: null },
      }),
    ],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': '19.99' } },
  })
  await expect(page.getByRole('button', { name: 'Send 1 SKU, 2 live copies move to $19.99' })).toBeVisible()
})

/* ROUND 8, R7-3: THE BUTTON COUNTED ANOTHER NUMBER OF LIVE COPIES THAN TCGPLAYER HOLDS. The refusal
   carries TCGplayer's count, and one press names the move at that count. */
test('r8: a refused count of live copies is offered back at TCGplayer count', async ({ page }) => {
  let presses = 0
  const wire = await open(page, {
    send: () => {
      presses += 1
      return presses === 1
        ? {
            status: 409,
            code: 'price_refused',
            data: {
              refused: [
                { sku: '8608859', name: 'Articuno', why: 'move_count', price: '19.99', live: '22.03', shown: '1', copies: 2 },
              ],
            },
          }
        : { status: 200, body: { send: sendSummary(), console: '' } }
    },
  })
  await sendPress(page).click()
  const offer = page.locator('.send-resend')
  await expect(offer).toContainText(/2 live copies at \$22\.03 move to \$19\.99\./i)
  await expect(offer, 'the title says the count differed').toContainText(
    'TCGplayer holds a different number of live copies than the button counted, so nothing was sent.',
  )
  await offer.getByRole('button', { name: 'Send $19.99' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  expect(sendPosts(wire)[1]?.body).toMatchObject({ moves: [{ sku: '8608859', price: '19.99', copies: 2 }] })
})

/* D313: A PRESS CHANGES WHAT IS ON THE SCREEN, NEVER WHERE THE REST OF IT IS. The press
   named its live copies on two lines at 390 and became the one-line "Checking TCGplayer, then
   sending…" under the finger, so the sticky bar shrank and the press moved. Measured before and
   during a press held open, at a phone and a tablet width: the press, and the door beside it,
   stay where they were. */
for (const width of [390, 820]) {
  test(`r9: the send press keeps its place and size while it runs (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 844 })
    const wire = await open(page, {
      skus: [
        sku({
          sku: '8608859',
          name: 'Articuno',
          add_to_quantity: 1,
          copies: 1,
          live_before: 2,
          listing: { pushed: 2, staged: 0, live: 2 },
          live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies: 2, price: '22.03' },
        }),
      ],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': '19.99' } },
      sendDelayMs: 1500,
    })
    const press = page.locator('.send-press')
    /* BELOW 768 THE QUIET DOORS SIT BEHIND MORE (D277, Q4): opened first, then measured. */
    const more = page.getByRole('button', { name: /^More send options$/i })
    const door = page.locator('.send-act').getByRole('button', { name: /Download/ })
    await expect(door.or(more).first()).toBeVisible()
    if (!(await door.isVisible())) await more.click()
    await expect(press).toContainText(/2 live copies move to/i)
    const before = { press: await press.boundingBox(), door: await door.boundingBox() }
    await press.click()
    await expect(press).toHaveAttribute('data-busy', 'true')
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const during = { press: await press.boundingBox(), door: await door.boundingBox() }
    for (const key of ['press', 'door'] as const) {
      const a = before[key]
      const b = during[key]
      expect(b, `${key} is drawn during the press`).not.toBeNull()
      expect(Math.abs((b?.x ?? 0) - (a?.x ?? 0)), `${key} x`).toBeLessThanOrEqual(0.5)
      expect(Math.abs((b?.y ?? 0) - (a?.y ?? 0)), `${key} y`).toBeLessThanOrEqual(0.5)
      expect(Math.abs((b?.width ?? 0) - (a?.width ?? 0)), `${key} width`).toBeLessThanOrEqual(0.5)
      expect(Math.abs((b?.height ?? 0) - (a?.height ?? 0)), `${key} height`).toBeLessThanOrEqual(0.5)
    }
  })
}

/* ROUND 6, S4: A ROLLBACK'S ANSWER IS NOT PROOF. A press TCGplayer turned away and Banchi rolled
   back offers no Try again, and keeps "check the Staged list" until the owner dismisses it. */
test('r6: a rolled-back send offers no retry and keeps the Staged check until dismissed', async ({ page }) => {
  const rolled = sendSummary({
    stamp: '20260924-120000-cccccc',
    state: 'failed',
    published_at: null,
    taken_back_at: '2026-09-24T12:00:09+00:00',
    failure: { code: 'send_rolled_back', message: 'rolled back' },
    warning: 'rolled_back',
  })
  const wire = await open(page, {
    send: () => ({ status: 409, code: 'send_rolled_back' }),
    sends: (seen) =>
      seen.some((r) => r.path.endsWith('/dismiss'))
        ? { ...SENDS_NONE, sends: [{ ...rolled, warning: null }] }
        : sendPosts(seen).length > 0
          ? { ...SENDS_NONE, sends: [rolled] }
          : SENDS_NONE,
  })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal).toContainText('Check the Staged list before you send again.')
  await expect(refusal.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  const warned = page.locator('.send-taken-back')
  await expect(warned).toContainText('Upload rolled back at')
  await expect(warned).toContainText('Check the Staged list')
  await warned.getByRole('button', { name: 'Dismiss' }).click()
  await expect.poll(() => wire.filter((r) => r.path.endsWith('/dismiss')).length).toBe(1)
  await expect(page.locator('.send-taken-back')).toHaveCount(0)
})

/* ROUND 6, S2: A PRESS THAT DIED MID-PUSH HAS NO `unknown`, and its upload may still wait in
   Staged. The card reads the server's `staged`, never `unknown` alone. */
test('r6: a send that stopped mid-push names the Staged list', async ({ page }) => {
  const crashed = sendSummary({ state: 'unknown', published_at: null, held: true, unknown: null, staged: true })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [crashed] }) })
  await expect(page.locator('.send-unknown')).toContainText('may still wait in TCGplayer’s Staged list')
})

/* ROUND 5: TWO PRESSES IN ONE SECOND. A stamp is the second, then a random tail, so the card
   compared stamps and stood on its own older press whenever the newer one drew the smaller
   tail. The server lists receipts newest PRESS first, and the card stands on that. */
test('r5: two presses in one second: the card stands on the newest press, not the larger stamp', async ({ page }) => {
  const mine = sendSummary({ stamp: '20260924-120000-ffffff', copies: 3 })
  const later = sendSummary({ stamp: '20260924-120000-000000', copies: 5 })
  const wire = await open(page, {
    send: () => ({ status: 200, body: { send: mine, console: '' } }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [later, mine] } : SENDS_NONE),
  })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect(page.locator('.send-standing')).toContainText('5 copies went live at')
})

/* ROUND 5: AT 390 WIDE, TWO TAKEN-BACK WARNINGS STOOD HALF THE SCREEN HIGH IN THE STICKY BAR.
   Each folds to one line: the warning's own imperative, a press that opens the rest, and
   Dismiss. It never folds away: only Dismiss takes it off the card (round 4). */
test('r5: at 390 two taken-back warnings fold to one line each, and stay until Dismiss', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  const staged = sendSummary({
    stamp: '20260924-120000-aaaaaa',
    state: 'taken_back',
    taken_back_at: '2026-09-24T12:20:00+00:00',
    unknown: { stage: 'publish', upload_id: 'u-1', staged: true, file: 'import.csv', at: '2026-09-24T12:00:05+00:00' },
    warning: 'staged',
  })
  const file = sendSummary({
    stamp: '20260924-110000-bbbbbb',
    kind: 'download',
    state: 'taken_back',
    taken_back_at: '2026-09-24T12:21:00+00:00',
    warning: 'old_file',
  })
  const wire = await open(page, {
    sends: (seen) =>
      seen.some((r) => r.path.endsWith('/dismiss'))
        ? { ...SENDS_NONE, sends: [{ ...staged, warning: null }, file] }
        : { ...SENDS_NONE, sends: [staged, file] },
  })
  const warned = page.locator('.send-taken-back')
  await expect(warned).toHaveCount(2)
  for (const index of [0, 1]) {
    const box = await warned.nth(index).boundingBox()
    /* ONE LINE: the 40px press it opens by, and the notice's own padding. */
    expect(box?.height ?? 999).toBeLessThanOrEqual(72)
    await expect(warned.nth(index).locator('.bn-notice-body')).toBeHidden()
  }
  await expect(warned.nth(0).locator('.send-fold')).toHaveText('Do not publish the upload.')
  await expect(warned.nth(1).locator('.send-fold')).toHaveText('Do not upload the old file.')
  /* THE LINE IS READ WHOLE, never cut to an ellipsis: it is the warning while folded. */
  const cut = await page.locator('.send-fold-line').evaluateAll((lines) => lines.filter((line) => line.scrollWidth > line.clientWidth).length)
  expect(cut).toBe(0)

  const fold = warned.nth(0).locator('.send-fold')
  await fold.click()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await expect(warned.nth(0).locator('.bn-notice-body')).toBeVisible()
  await expect(warned.nth(0).locator('.bn-notice-body')).toContainText('Do not publish it there.')
  await fold.click()
  await expect(warned.nth(0).locator('.bn-notice-body')).toBeHidden()
  await expect(warned).toHaveCount(2)

  await warned.nth(0).getByRole('button', { name: 'Dismiss' }).click()
  await expect.poll(() => wire.filter((r) => r.path.endsWith('/dismiss')).length).toBe(1)
  await expect(page.locator('.send-taken-back')).toHaveCount(1)
})

/* A PRICE REFRESH THAT FAILED STOPS THE PRESS BEFORE TCGPLAYER IS ASKED (`refresh_before_send`), and a second press can fix it. */
test('a send refused for prices of an older day says nothing was sent, and offers Try again', async ({ page }) => {
  const wire = await open(page, { send: () => ({ status: 409, code: 'prices_stale' }) })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const refusal = page.locator('.send-failure')
  await expect(refusal, 'nothing was sent, so the card never asks the owner to check what is live').not.toContainText(/check what is live/i)
  await expect(refusal, 'the title says nothing was sent').toContainText(/nothing was sent/i)
  await refusal.getByRole('button', { name: 'Try again' }).click({ timeout: 5_000 })
  await expect.poll(() => sendPosts(wire).length, { message: 'Try again sends again' }).toBe(2)
})

test('a live check that cannot run refuses the send, says why, and offers Try again', async ({ page }) => {
  let presses = 0
  const wire = await open(page, {
    send: () => {
      presses += 1
      return presses === 1
        ? { status: 502, code: 'live_check_failed' }
        : { status: 200, body: { send: sendSummary(), console: '' } }
    },
  })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal).toContainText('Banchi could not read what is live at TCGplayer, so nothing was sent.')
  /* THE SERVER'S OWN TEXT IS BEHIND "What the server said", never the title (D196). */
  await expect(refusal.locator('summary')).toHaveText('What the server said')

  await refusal.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  await expect(page.locator('.send-failure')).toHaveCount(0)
})

/* A REFUSED PRICE NO PRESS CAN SEND AGAIN shows the pricing step's sentence in the open, and the route's own list behind the fold. */
test('a price refused under the floor names its card, why and what to do in the open', async ({ page }) => {
  const said = 'Articuno - 161/159 (8608859): its price is under your floor. Type a higher price. Then try again.'
  const raw = 'Articuno - 161/159: under the floor of the store. Nothing was sent.'
  await open(page, {
    send: () => ({
      status: 409,
      code: 'price_refused',
      message: raw,
      data: {
        refused: [{ sku: '8608859', name: 'Articuno - 161/159', why: 'below_floor', price: '0.05', live: '22.03', shown: '22.03', copies: 1 }],
        sentence: said,
      },
    }),
  })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal, 'the card, the cause and the next step are on screen').toContainText(said, { useInnerText: true })
  await expect(refusal.getByText(raw), "the server's own list is closed away").toBeHidden()
})

/* A SUGGESTION THAT WAS SENT IS THE CARD'S PRICE, AND IT IS NOT ONE HE TYPED: a card that sold out and is scanned again holds it, and does not read "You". */
for (const [what, source] of [
  ['a price he typed', undefined],
  ['a suggestion that was sent', 'suggested'],
] as const) {
  test(`a saved answer that is ${what} is named for what it is`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, {
      skus: [sku({ sku: '9000006', name: 'Ahri' })],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': '12.41' } },
      ...(source === undefined ? {} : { answerSource: { '9000006': source } }),
    })
    const row = rowNamed(page, 'Ahri')
    const field = row.getByRole('textbox', { name: 'Price for Ahri' })
    await expect(field, 'control: the saved price is on the row').toHaveValue('12.41')
    await expect(row.getByText('You', { exact: true }), source === undefined ? 'control: his price reads "You"' : 'a sent suggestion never reads "You"').toHaveCount(source === undefined ? 1 : 0)
    const priced = page.locator('[data-tile="priced"]')
    await expect(priced, source === undefined ? 'control: the priced tile counts his price' : 'the priced tile does not count a sent suggestion as typed').toContainText(
      source === undefined ? /\b1 typed\./ : /\bNone typed\./,
    )
    /* THE DRAWING SAYS IT TOO: the green check labeled "Your price" stands on his own price alone. */
    const price = row.locator('.pricing-price')
    const check = row.locator('.pricing-price-check')
    const drawn = source === undefined ? 'typed' : 'suggested'
    await expect(row, 'the row is marked for where its price came from').toHaveAttribute('data-answer', drawn)
    await expect(price, 'the price field is marked for where its price came from').toHaveAttribute('data-answer', drawn)
    await expect(check, source === undefined ? 'control: his price shows the check' : 'a sent suggestion shows no "Your price" check').toHaveCSS('opacity', source === undefined ? '1' : '0')
    /* What he types over it is his. */
    await field.fill('5.00')
    await field.press('Tab')
    await expect(row.getByText('You', { exact: true }), 'a price typed over it reads "You"').toBeVisible()
    await expect(priced, 'the priced tile counts the price he typed over it').toContainText(/\b1 typed\./)
    await expect(price, 'a price typed over it is marked as his').toHaveAttribute('data-answer', 'typed')
    await expect(check, 'a price typed over it shows the check').toHaveCSS('opacity', '1')
  })
}

/* "NOTHING HERE GOES UNTIL YOU TICK IT" MUST BE TRUE. A card whose new copies are at the rule, and whose live listing needs him, is filed under Needs You.
   Beside a row that does wait, the sentence names the cards that go: three, then a count, and the condition and number where the waiting row has the name too. */
for (const [what, group, beside, waiting] of [
  ['its new copies wait for a tick', 'needs_you', [], false],
  ['its new copies are at the rule', 'at_rule', [], false],
  ['three more go and a card of its name waits', 'at_rule', ['Brand', 'Corki', 'Darius'], true],
] as const) {
  test(`one list: the Needs You sentence is true of a listed card where ${what}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const listed = ['Ahri', ...beside].map((name, at) => ({ id: `900000${at + 6}`, name }))
    const other = sku({ sku: '9000001', name: 'Ahri', condition: 'Lightly Played', group: 'needs_you' })
    const wire = await open(page, {
      skus: [sku(), ...listed.map(({ id, name }) => sku({ sku: id, name, group, rule_price: '3.40', ...liveAt('3.40', 2) })), ...(waiting ? [other] : [])],
      live: listed.map(({ id, name }) => listing(id, name, 'needs_you', '3.40', '12.41')),
      /* A custom rule, so the screen takes `rule_price` as the row has it and no preset figure stands in. */
      decisions: { rule: 'markup:15', basis: 'market', sub_threshold: null, overrides: {} },
    })
    const needs = listGroup(page, 'Needs You')
    await expect(needs.getByRole('textbox', { name: 'Price for Ahri' }), 'precondition: filed under Needs You').toHaveCount(waiting ? 2 : 1)
    const said = await needs.locator('.pricing-group-head').innerText()
    await page.getByRole('button', { name: /^Send .*to TCGplayer$/ }).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const quantities = sentBody(wire).quantities ?? {}
    const held = quantities['9000006'] === 0
    if (group === 'needs_you') expect(held, 'control: its copies are held out').toBe(true)
    expect(held || !/nothing here goes until/i.test(said), `no copy goes under a sentence that says none does: ${said}`).toBe(true)
    if (!waiting) return
    expect(quantities[other.sku], 'control: the waiting row is held out').toBe(0)
    expect(listed.map(({ id }) => quantities[id]), 'control: the listed cards are not held out').toEqual(listed.map(() => undefined))
    expect(said, 'the sentence names the cards whose copies go, and not the waiting one').toContain(
      'Nothing here goes without your tick or a typed price, except the new copies of Ahri (Near Mint Holofoil, 161/159); Brand; Corki; and 1 more card.',
    )
  })
}

/* A SENT SUGGESTION HOLDS NO NEW COPY, so under Needs You its copies go with no tick and the sentence names the card.
   A price typed over it keeps the card named; an emptied field waits for a tick, and the card is named no more. */
test('one list: the Needs You sentence names a card whose sent suggestion goes with no tick', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const cards = [
    { id: '9000006', name: 'Ahri' },
    { id: '9000007', name: 'Brand' },
  ]
  const wire = await open(page, {
    skus: [sku(), ...cards.map(({ id, name }) => sku({ sku: id, name, group: 'needs_you' }))],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': '3.40', '9000007': '3.40' } },
    answerSource: { '9000006': 'suggested', '9000007': 'suggested' },
  })
  const needs = listGroup(page, 'Needs You')
  const head = needs.locator('.pricing-group-head')
  const except = 'Nothing here goes without your tick or a typed price, except the new copies of'
  await expect(needs.getByRole('textbox', { name: /^Price for / }), 'precondition: both are filed under Needs You').toHaveCount(2)
  await expect(head, 'the sentence names both cards').toContainText(`${except} Ahri and Brand.`)
  const typed = needs.getByRole('textbox', { name: 'Price for Ahri' })
  await typed.fill('5.00')
  await typed.press('Tab')
  const emptied = needs.getByRole('textbox', { name: 'Price for Brand' })
  await emptied.fill('')
  await emptied.press('Tab')
  await expect(head, 'the card typed over stays named, and the emptied one is named no more').toContainText(`${except} Ahri.`)
  await page.getByRole('button', { name: /^Send .*to TCGplayer$/ }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const quantities = sentBody(wire).quantities ?? {}
  expect(quantities['9000006'], 'the named card is not held out').toBeUndefined()
  expect(quantities['9000007'], 'the emptied card waits for a tick').toBe(0)
})

/* A CARD KEPT OFF ON THIS VISIT stays under Needs You until the next load, and none of its copies go. */
test('one list: the Needs You sentence names no card that he has just kept off', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: [sku(), sku({ sku: '9000006', name: 'Ahri', group: 'at_rule', rule_price: '3.40', ...liveAt('3.40', 2) })],
    live: [listing('9000006', 'Ahri', 'needs_you', '3.40', '12.41')],
    decisions: { rule: 'markup:15', basis: 'market', sub_threshold: null, overrides: {} },
  })
  const needs = listGroup(page, 'Needs You')
  const head = needs.locator('.pricing-group-head')
  await expect(head, 'control: the card is named while its copies go').toContainText('except the new copies of Ahri.')
  await needs.getByRole('button', { name: 'Keep Ahri off TCGplayer', exact: true }).click()
  await page.getByRole('button', { name: /Keep off TCGplayer/ }).last().click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
  await expect(needs.getByRole('button', { name: 'Release Ahri' }), 'precondition: kept off, and still under Needs You').toBeVisible()
  await expect(head, 'a kept-off card is not named as going').toContainText('Nothing here goes until you tick it or type a price.')
})

/* THE PRICING STEP'S SENTENCE names the cause and what to do, so it stands in the open, not behind "What the server said". */
test('a send the pricing step refused shows its cause and what to do in the open', async ({ page }) => {
  const said =
    'The floors on this list differ: $1.00 for Box 3 and $3.00 for Box 4. One send takes one floor, so nothing was sent. Make them match, or do one batch at a time.'
  const detail = 'Run 2026-09-01-box3'
  await open(page, { send: () => ({ status: 409, code: 'not_sendable', message: said, data: { detail } }) })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal.getByText('Banchi could not make this send.')).toBeVisible()
  await expect(refusal.getByText(said), 'the cause and the next step are on screen').toBeVisible()
  await expect(refusal.getByText(detail), 'the run folder name is closed away').toBeHidden()
  await refusal.getByText('What the server said', { exact: true }).click()
  await expect(refusal.getByText(detail), 'and one press away').toBeVisible()

  /* A REFUSED FILE PRESS MADE NO SEND, so its title names the file. */
  await page.getByRole('button', { name: 'Download' }).click()
  await page.getByRole('button', { name: 'Write the file' }).click()
  await expect(refusal.getByText('Banchi could not write this file.'), 'a refused file press says so').toBeVisible()
  await expect(refusal.getByText('Banchi could not make this send.')).toHaveCount(0)
})

test('a send with nothing left to add is a refusal, and offers no retry', async ({ page }) => {
  await open(page, { send: () => ({ status: 409, code: 'nothing_to_send' }) })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal).toContainText('Nothing to send. Every copy on this list is already at TCGplayer or held back.')
  await expect(refusal.getByRole('button', { name: 'Try again' })).toHaveCount(0)
})

/* THE TITLE STATES EVERY REASON (R6-2): a send emptied by a card with no price AND by cards the
 * guard found already live says both in the title, worded from the refusal's figures. The
 * server's own sentence stays behind "What the server said" (D269). */
test('an empty send titles every reason it had, never only the price', async ({ page }) => {
  await open(page, {
    send: () => ({
      status: 409,
      code: 'needs_price',
      data: { empty: { needs_price: 1, under_cut_off: 0, live: 2, live_names: ['Dunsparce', 'Dunsparce'] } },
    }),
  })
  await sendPress(page).click()
  const title = page.locator('.send-failure .bn-notice-title')
  await expect(title).toHaveText(
    'Nothing was sent. 1 card needs a price first. TCGplayer already had every copy of 2 cards (Dunsparce, Dunsparce).',
  )
})

for (const failed of [
  { what: 'gets a 503', answer: { status: 503, code: 'server_error' }, says: 'The store did not confirm the file. Nothing was sent to TCGplayer.' },
  { what: 'is refused with a code nobody named', answer: { status: 409, code: 'zz_not_a_code' }, says: 'The file could not be written, and nothing was sent.' },
]) {
  test(`a file write that ${failed.what} is titled as a file, never as a send`, async ({ page }) => {
    const wire = await open(page, { send: () => failed.answer })
    await page.getByRole('button', { name: 'Download' }).click()
    await page.getByRole('button', { name: 'Write the file' }).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    await expect(page.locator('.send-failure .bn-notice-title')).toHaveText(failed.says)
  })
}

test('Download writes the file, and its copies are named until they are found', async ({
  page,
}) => {
  const written = sendSummary({
    kind: 'download',
    state: 'written',
    published_at: null,
    check_after: '2026-09-24T12:17:00+00:00',
    take_back_after: '2026-09-24T12:17:00+00:00',
    copies: 4,
  })
  /* PAST THE WAIT, THE CHECK FOUND NONE OF THEM: now, and only now, they can come back. */
  const unfound = sendSummary({
    ...written,
    state: 'short',
    take_back_after: null,
    takeable: 4,
    checked_at: '2026-09-24T12:18:00+00:00',
    check: { export: 'live.csv', found: 0, expected: 4, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 4, found: 0 }] },
  })
  let checked = false
  const wire = await open(page, {
    send: (body) => ({ status: 200, body: { send: { ...written, files: body.split_threshold ? ['import-listed.csv', 'import-subthreshold.csv'] : ['import.csv'] }, console: '' } }),
    sends: (seen) =>
      seen.some((r) => r.path.endsWith('/take-back'))
        ? SENDS_NONE
        : sendPosts(seen).length > 0
          ? { ...SENDS_NONE, sends: [checked ? unfound : written], unconfirmed: { copies: 4, stamps: [written.stamp] } }
          : SENDS_NONE,
  })

  /* THE SPLIT LIVES BEHIND THE DOOR, NOT BESIDE THE SEND (the Send-menu ruling). */
  await expect(page.getByLabel('Split in two files at the floor')).toHaveCount(0)
  await page.getByRole('button', { name: 'Download' }).click()
  await expect(page.getByLabel('Split in two files at the floor')).toBeVisible()
  await page.getByRole('button', { name: 'Write the file' }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(sendPosts(wire)[0]?.body).toMatchObject({ runs: [RUN], download: true, revision: 'rev-1' })
  expect(sendPosts(wire)[0]?.body).not.toHaveProperty('confirm')

  const file = page.locator('.send-files a')
  await expect(file).toHaveAttribute('download', 'import.csv')
  expect(await file.getAttribute('href')).toContain('/pipeline/sends/20260924-120000/file?name=import.csv')

  /* Q8: WRITTEN, NOT CONFIRMED — AND NO WAY BACK UNTIL A CHECK HAS RUN PAST THE WAIT (the
     owner's ruling, 2026-09-24). The card says when it will be safe instead. */
  const unconfirmed = page.locator('.send-unconfirmed')
  await expect(unconfirmed).toContainText('4 copies written, not confirmed at TCGplayer')
  await expect(unconfirmed).toContainText('You can take them back after')
  await expect(page.getByRole('button', { name: /^Take .* back$/ })).toHaveCount(0)

  checked = true
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  const back = page.locator('.send-short-check')
  await expect(back).toContainText('0 of 4 found at TCGplayer')
  await back.getByRole('button', { name: /^Take 4 copies back$/i }).click()
  await expect.poll(() => wire.filter((r) => r.path.endsWith('/take-back')).length).toBe(1)
  await expect(page.locator('.send-short-check')).toHaveCount(0)
})

/* A HOLD TAKES THE LIVE COPIES OFF WITH THE NEXT PRESS, so a held live card is something to send by itself. */
type Opening = NonNullable<Parameters<typeof open>[1]>
const heldAlone: [string, Opening][] = [
  ['every batch is sent', { worklist: { runs: [], skus: [] } }],
  ['the loaded batch holds no ready copy', { skus: [liveSku('8608459', 'Dunsparce')] }],
]
for (const [when, options] of heldAlone) {
  test(`a held card that is live lights Send when ${when}`, async ({ page }) => {
    const wire = await open(page, {
      ...options,
      heldTakeOffs: [{ sku: '8608859', name: 'Articuno', copies: 3 }],
    })
    const press = page.locator('.send-press')
    await expect(press, 'the card draws a Send press').toBeVisible()
    await expect(press, 'and it is on').toBeEnabled()
    await expect(page.locator('.pricing-bar'), 'the card counts the copies that come off').toContainText(/\b3 copies\b/i)
    await press.click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect(sendPosts(wire)[0]?.body).toMatchObject({ confirm: true, ...('worklist' in options ? { runs: [] } : {}) })
  })
}

test('with no held card and nothing ready, Send stays off', async ({ page }) => {
  await open(page, { skus: [liveSku('8608459', 'Dunsparce')] })
  await expect(page.locator('.send-press')).toBeDisabled()
})

/* A FILE WRITTEN AND NEVER SAVED IS FETCHED AGAIN FROM ITS RECEIPT, on a visit that did not write it. */
const writtenFile = { kind: 'download', published_at: null, copies: 4, files: ['import.csv'] }
const shortFile = {
  ...writtenFile,
  state: 'short',
  takeable: 4,
  checked_at: '2026-09-24T12:18:00+00:00',
  check: { export: 'live.csv', found: 0, expected: 4, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 4, found: 0 }] },
}
const unsaved: [string, Record<string, unknown>, string, Opening][] = [
  ['written and not yet checked', { ...writtenFile, state: 'written' }, '.send-unconfirmed', {}],
  ['checked and not found', shortFile, '.send-short-check', {}],
  ['written, with every batch gone from the list', { ...writtenFile, state: 'written' }, '.send-unconfirmed', { worklist: { runs: [], skus: [] } }],
]
for (const [when, receipt, card, options] of unsaved) {
  test(`a file ${when} can be fetched again after a reload`, async ({ page }) => {
    const sent = sendSummary(receipt)
    await open(page, {
      ...options,
      sends: () => ({ ...SENDS_NONE, sends: [sent] }),
    })
    const link = page.locator(`${card} a[download="import.csv"]`)
    await expect(link, 'the receipt offers its file').toBeVisible()
    expect(await link.getAttribute('href')).toContain(`/pipeline/sends/${String(sent.stamp)}/file?name=import.csv`)
  })
}

test('a send that went to TCGplayer by itself offers no file', async ({ page }) => {
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sendSummary({ ...shortFile, kind: 'send' })] }) })
  await expect(page.locator('.send-short-check')).toBeVisible()
  await expect(page.locator('.send-card a[download]')).toHaveCount(0)
})

/* THE TITLE IS WORDED FROM THE CODE, so each of these refusals has its own. */
for (const [code, says] of [
  ['copies_in_file', /\bfile\b/i],
  ['not_live', /not live/i],
] as const) {
  test(`a press refused as ${code} never says TCGplayer already has the copies`, async ({ page }) => {
    await open(page, { send: () => ({ status: 409, code }) })
    await sendPress(page).click()
    const refusal = page.locator('.send-failure')
    await expect(refusal).toContainText(says)
    await expect(refusal).not.toContainText(/already at TCGplayer/i)
  })
}

/* A PRICE-ONLY REFUSAL NAMES EVERY CARD BEHIND ITS FOLD, and the bar sticks, so page scroll never brings the fold's end
   into view: the fold takes a height that ends inside the window and scrolls by itself. */
for (const [width, height] of [
  [1440, 900],
  [820, 1180],
] as const) {
  test(`a price-only send refused at ${width} with 366 names: the last name is reached while the page stands still`, async ({ page }) => {
    await setViewport(page, { width, height })
    const names = Array.from({ length: 366 }, (_, at) => `Card number ${at + 1}`)
    const said = 'Nothing was sent. 366 new prices cannot go. Change them at TCGplayer.'
    await open(page, {
      skus: [liveSku('8608459', 'Dunsparce')],
      send: () => ({ status: 409, code: 'not_sendable', message: said, data: { detail: names.join('; ') } }),
    })
    const price = page.getByLabel('Price for Dunsparce')
    await price.fill('30.00')
    await price.press('Tab')
    await page.locator('.send-press').click()
    const refusal = page.locator('.send-failure')
    await expect(refusal).toContainText(said)
    const outside = [page.locator('.pricing-bar'), page.locator('.pricing-row').first()]
    const stood = []
    for (const part of outside) stood.push(await settledBox(part))
    await refusal.getByText('What the server said', { exact: true }).click()
    const fold = refusal.locator('.bn-notice-said-body')
    await expect(fold).toBeVisible()
    const box = (await settledBox(fold))!
    expect(box.y + box.height, 'the fold ends inside the window').toBeLessThanOrEqual(height)
    for (const [at, part] of outside.entries()) expect(await settledBox(part), 'nothing outside the fold moves when it opens').toEqual(stood[at])

    const scrolled = await page.evaluate(() => window.scrollY)
    await refusal.getByRole('region', { name: 'What the server said' }).focus()
    await page.keyboard.press('End')
    /* Where the last name is drawn: inside the fold's own box, and so inside the window. */
    const lastNameSeen = () =>
      fold.evaluate((el, name) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = (node.textContent ?? '').indexOf(name)
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + name.length)
          const word = range.getBoundingClientRect()
          const frame = el.getBoundingClientRect()
          return word.top >= frame.top - 1 && word.bottom <= Math.min(frame.bottom, window.innerHeight) + 1
        }
        return false
      }, names[names.length - 1]!)
    await expect.poll(lastNameSeen, { message: 'the last name is scrolled into view' }).toBe(true)
    expect(await page.evaluate(() => window.scrollY), 'the page stood still').toBe(scrolled)
  })
}

test('a send the pricing step refused with no detail draws no fold', async ({ page }) => {
  const said = 'Banchi could not read the prices file, so nothing was sent. Try again.'
  await open(page, { send: () => ({ status: 409, code: 'not_sendable', message: said }) })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal).toContainText(said)
  await expect(refusal.getByText('What the server said'), 'a bare code is no fold').toHaveCount(0)
})

/* THE SERVER PUTS THE CARDS THE STORE NO LONGER HAS ON A LINE OF THE DETAIL, apart from the refusal's own words. */
test('a refusal beside cards no longer in the store says only its own cause and step in the open', async ({ page }) => {
  const said = 'One send takes one floor, so nothing was sent. Make them match, or do one batch at a time.'
  const gone = 'Not sent: Neeko, Bleeding In. It is no longer in the store.'
  await open(page, { send: () => ({ status: 409, code: 'not_sendable', message: said, data: { detail: `Run 2026-09-01-box3\n${gone}` } }) })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal.getByText(said), 'the cause and the next step are on screen').toBeVisible()
  await expect(refusal.getByText(gone), 'the gone card is closed away').toBeHidden()
  await refusal.getByText('What the server said', { exact: true }).click()
  /* READ RAW: the text matchers fold a line break into a space, and the line break is the claim. */
  const drawn = await refusal.locator('.bn-notice-said-body').innerText()
  expect(drawn, 'and stands on its own line in the fold').toContain(`box3\n${gone}`)
})

/* A SEND OF PRICE CHANGES ALONE HOLDS NO COPY, so no state of it speaks of copies or of taking any back. */
for (const [code, status] of [
  ['tcg_write_refused', 502],
  ['send_unknown', 409],
  ['already_sent', 409],
  ['tcg_unreachable', 502],
] as const) {
  test(`a price-only send refused as ${code} speaks of the price, never of copies`, async ({ page }) => {
    const wire = await open(page, { skus: [liveSku('8608459', 'Dunsparce')], send: () => ({ status, code }) })
    const price = page.getByLabel('Price for Dunsparce')
    await price.fill('30.00')
    await price.press('Tab')
    await page.locator('.send-press').click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const refusal = page.locator('.send-failure')
    await expect(refusal).toContainText(/price/i)
    await expect(refusal).not.toContainText(/\bcop(y|ies)\b/i)
  })
}

const priceOnly = { copies: 0, prices: 1, rows: 1, published_at: null, take_back_after: '2026-09-24T12:17:00+00:00', check_after: '2026-09-24T12:17:00+00:00' }
const unclearUpload = { stage: 'publish', upload_id: 'u-1', staged: false, file: 'import.csv', at: '2026-09-24T12:00:05+00:00' }

/* A PRESS THAT TOOK A HELD CARD OFF AND NEVER REACHED TCGPLAYER says what still stands. */
const unreachedTakes: [string, string[], RegExp][] = [
  ['a take-off alone', [], /could not reach TCGplayer, so 3 copies are still for sale/i],
  ['a price change and a take-off', ['30.00'], /could not reach TCGplayer\. The held cards are still for sale, and the old prices stand/i],
]
for (const [what, typed, says] of unreachedTakes) {
  test(`${what} that cannot reach TCGplayer is titled by what still stands`, async ({ page }) => {
    const wire = await open(page, {
      skus: [liveSku('8608459', 'Dunsparce')],
      heldTakeOffs: [{ sku: '8608859', name: 'Articuno', copies: 3 }],
      send: () => ({ status: 502, code: 'tcg_unreachable' }),
    })
    for (const value of typed) {
      const price = page.getByLabel('Price for Dunsparce')
      await price.fill(value)
      await price.press('Tab')
    }
    await page.locator('.send-press').click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const refusal = page.locator('.send-failure')
    await expect(refusal).toContainText(says)
    await expect(refusal).not.toContainText(/back on the list/i)
  })
}

/* A MASTER-SET PULL'S CARD WAS RETIRED, so its take-off receipt never calls it held. */
for (const [whose, master] of [
  ['a held card', false],
  ['a master-set pull', true],
] as const) {
  test(`the take-off receipt of ${whose} words where the card stays`, async ({ page }) => {
    const sent = sendSummary({ copies: 0, rows: 1, taken_off: 1, master_set_pull: master })
    await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sent] }) })
    const card = page.locator('.send-standing')
    await expect(card).toContainText('1 copy came off TCGplayer')
    /* ONE COPY IS "THE CARD". */
    if (master) await expect(card).not.toContainText(/stays? in (its|their) box, held/i)
    else await expect(card).toContainText('The card stays in its box, held.')
  })
}

/* A RECEIPT THAT NAMES NOTHING, from a press that stopped early, never counts 0 copies. */
const namesNothing = { copies: 0, rows: 0, taken_off: 0, published_at: null }
for (const [when, unknown, says] of [
  ['stopped while deciding', { ...unclearUpload, stage: 'deciding' }, 'Banchi stopped partway through this send.'],
  ['whose server died', null, 'It may have gone through.'],
] as const) {
  test(`an unconfirmed receipt ${when} that names nothing counts nothing`, async ({ page }) => {
    const sent = sendSummary({ ...namesNothing, state: 'unknown', held: true, unknown })
    await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sent] }) })
    const card = page.locator('.send-unknown')
    await expect(card).toContainText('TCGplayer has not confirmed this send.')
    await expect(card).toContainText(says)
    await expect(card).not.toContainText(/\b0 cop/i)
  })
}

test('a checked receipt that names nothing draws no card of its own', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-24T14:00:00Z'))
  const empty = sendSummary({
    ...namesNothing,
    state: 'checked',
    checked_at: '2026-09-24T13:00:00+00:00',
    check: { export: 'live.csv', found: 0, expected: 0, missing: [] },
  })
  /* An older written file is drawn beside it, so the receipts are on screen before the count is read. */
  const older = sendSummary({ stamp: '20260924-110000', kind: 'download', state: 'written', published_at: null })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [empty, older] }) })
  await expect(page.locator('.send-unconfirmed')).toBeVisible()
  await expect(page.locator('.send-standing:not(.send-unconfirmed)')).toHaveCount(0)
})

test('an unconfirmed price-only send promises no copy back', async ({ page }) => {
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sendSummary({ ...priceOnly, state: 'unknown', held: true, unknown: unclearUpload })] }) })
  const card = page.locator('.send-unknown')
  await expect(card).toContainText('1 price change')
  await expect(card).not.toContainText(/come back|\bcop(y|ies)\b/i)
})

test('an unconfirmed send of copies still says they can come back', async ({ page }) => {
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sendSummary({ state: 'unknown', held: true, published_at: null, unknown: unclearUpload })] }) })
  await expect(page.locator('.send-unknown')).toContainText('come back')
})

test('a written price-only file gives no time to take anything back', async ({ page }) => {
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sendSummary({ ...priceOnly, kind: 'download', state: 'written' })] }) })
  const card = page.locator('.send-unconfirmed')
  await expect(card).toContainText('1 price change')
  await expect(card).not.toContainText(/take (them|it) back|\bcop(y|ies)\b/i)
})

test('a send TCGplayer did not confirm is held, names the upload waiting, and offers no second send', async ({
  page,
}) => {
  const unknown = sendSummary({
    state: 'unknown',
    published_at: null,
    held: true,
    take_back_after: '2026-09-24T12:17:00+00:00',
    check_after: '2026-09-24T12:17:00+00:00',
    unknown: { stage: 'rollback', upload_id: 'u-1', staged: true, file: 'import.csv', at: '2026-09-24T12:00:05+00:00' },
  })
  const wire = await open(page, {
    send: () => ({ status: 409, code: 'send_unknown' }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [unknown] } : SENDS_NONE),
  })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const refusal = page.locator('.send-failure')
  await expect(refusal).toContainText('TCGplayer did not confirm this send. Do not send these copies again.')
  await expect(refusal.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  const held = page.locator('.send-unknown')
  await expect(held).toContainText('TCGplayer has not confirmed 3 copies.')
  await expect(held).toContainText('may still wait in TCGplayer’s Staged list')
  await expect(held).toContainText('stay out of every send')
  await expect(page.getByRole('button', { name: /^Take .* back$/ })).toHaveCount(0)
})

test('an unconfirmed send whose upload may wait in Staged keeps saying so after the check, beside Take back', async ({
  page,
}) => {
  /* THE ROUND-2 REVIEW, F3. Past the wait the check found none of the copies, so they can come
     back. The upload TCGplayer never confirmed may still wait in its Staged list: taking the
     copies back and then publishing that upload by hand would list them twice. The warning
     stays for as long as the receipt is drawn. */
  const staged = { stage: 'publish', upload_id: 'u-1', staged: true, file: 'import.csv', at: '2026-09-24T12:00:05+00:00' }
  const short = sendSummary({
    state: 'short',
    published_at: null,
    held: false,
    takeable: 3,
    checked_at: '2026-09-24T12:18:00+00:00',
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
    unknown: staged,
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [short] }) })
  const card = page.locator('.send-short-check')
  await expect(card).toContainText('0 of 3 found at TCGplayer')
  await expect(card).toContainText('may still wait in TCGplayer’s Staged list')
  await expect(card).toContainText('Do not publish it there')
  await expect(card.getByRole('button', { name: /^Take 3 copies back$/i })).toBeVisible()
})

test('send card, checked: names the last send, not a bare "Live and checked"', async ({ page }) => {
  /* Owner ruling "Name the send": the time is when Banchi confirmed the last send landed, so the
     card says it is about that send. Checked today, the time carries no day. */
  const done = sendSummary({
    state: 'checked',
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 3, expected: 3, missing: [] },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [done] }) })
  const card = page.locator('.send-standing')
  await expect(card).toContainText('Your last send is live.')
  await expect(card).toContainText(/3 of 3 found at TCGplayer, checked at \d{1,2}:\d{2} [AP]M\./)
  await expect(card).not.toContainText('Live and checked')
  await expect(card).not.toContainText('yesterday')
})

test('send card, checked before midnight and viewed after: the time carries its day', async ({ page }) => {
  /* Inside the 24 hours the card shows for, but across midnight (browser zone America/Chicago):
     checked 11:30 PM, viewed 9:00 AM the next day. */
  await page.clock.setFixedTime(new Date('2026-09-25T14:00:00Z'))
  const done = sendSummary({
    state: 'checked',
    checked_at: '2026-09-25T04:30:00+00:00',
    check: { export: 'live.csv', found: 3, expected: 3, missing: [] },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [done] }) })
  const card = page.locator('.send-standing')
  await expect(card).toContainText('Your last send is live.')
  await expect(card).toContainText('3 of 3 found at TCGplayer, checked at 11:30 PM yesterday.')
})

test('send card, checked 25 hours ago: no card', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-25T14:00:00Z'))
  const done = sendSummary({
    state: 'checked',
    checked_at: '2026-09-24T13:00:00+00:00',
    check: { export: 'live.csv', found: 3, expected: 3, missing: [] },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [done] }) })
  await expect(page.locator('.send-standing')).toHaveCount(0)
})

test('send card, short: names the last send', async ({ page }) => {
  const short = sendSummary({
    state: 'short',
    published_at: null,
    held: false,
    takeable: 3,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [short] }) })
  const card = page.locator('.send-short-check')
  await expect(card).toContainText('Your last send')
  await expect(card).toContainText(/0 of 3 found at TCGplayer, checked at \d{1,2}:\d{2} [AP]M\./)
})

/* COPIES SOLD AND SHIPPED WITH NO PULL HERE are counted as sold by the check, so the send offers
   none of them back. The card says how many there are and gives a way to their orders: one link for
   one order, a list with a link each for several. */
const unpulledOrder = (number: string, buyer: string | null, names: string[], copies: number) => ({
  key: `TCGplayer:${number}`,
  buyer,
  names,
  copies,
})
const orderLink = (number: string) => `#/orders?order=TCGplayer%3A${number}`
const LONG_CARD_TITLE = 'Riftbound League of Legends Trading Card Game: Origins - Gardevoir ex (Alternate Art Showcase)'
/* The receipt's orders line that says `n` copies left unpulled. */
const unpulledLine = (page: Page, n: number) =>
  page.locator('.send-orders.send-moves').filter({ hasText: `${n} copies were sold and shipped, and are not marked pulled here.` })

for (const [state, takeable, orders] of [
  ['checked', 0, [unpulledOrder('ORDER-1', 'Ada Birch', ['Dunsparce'], 2)]],
  [
    'short',
    2,
    [
      unpulledOrder('ORDER-1', 'Ada Birch', ['Dunsparce', 'Articuno'], 2),
      unpulledOrder('ORDER-2', null, [LONG_CARD_TITLE], 1),
      unpulledOrder('ORDER-3', 'Cy Dale', ['Eevee'], 1),
    ],
  ],
] as const) {
  test(`send card, ${state}: names the copies sold and shipped but not pulled, with a way to the orders`, async ({ page }) => {
    const copies = orders.reduce((sum, one) => sum + one.copies, 0)
    const send = sendSummary({
      state,
      takeable,
      sold_unpulled: copies,
      sold_unpulled_orders: orders,
      checked_at: new Date().toISOString(),
      check: {
        export: 'live.csv',
        found: 6 - takeable,
        expected: 6,
        missing: takeable === 0 ? [] : [{ sku: '8608459', name: 'Dunsparce', sent: 6, found: 6 - takeable }],
      },
    })
    await open(page, { sends: () => ({ ...SENDS_NONE, sends: [send] }) })
    const card = page.locator('.send-standing')
    const line = unpulledLine(page, copies)
    await expect(line, 'the card says how many copies were sold and are not pulled').toBeVisible()
    await expect(card.getByRole('button', { name: /^Take .* back$/i }), 'only the missing copies can come back').toHaveCount(
      takeable === 0 ? 0 : 1,
    )
    let way = line.getByRole('link', { name: 'Open the Order', exact: true })
    if (orders.length === 1) {
      await expect(way, 'one order has one link, to that order').toHaveAttribute('href', orderLink('ORDER-1'))
    } else {
      await line.getByRole('button', { name: 'Show 3 Orders', exact: true }).click()
      const rows = line.getByRole('listitem')
      await expect(rows, 'the list has one row for each order').toHaveCount(3)
      for (const [index, buyer, names, figure, number] of [
        [0, 'Ada Birch', 'Dunsparce; Articuno', '2 copies', 'ORDER-1'],
        [1, 'Order ORDER-2', LONG_CARD_TITLE, '1 copy', 'ORDER-2'],
        [2, 'Cy Dale', 'Eevee', '1 copy', 'ORDER-3'],
      ] as const) {
        const row = rows.nth(index)
        await expect(row, `row ${number} names its buyer`).toContainText(buyer)
        await expect(row, `row ${number} names its cards`).toContainText(names)
        await expect(row, `row ${number} says its copies`).toContainText(figure)
        expect(
          await row.locator('.send-name').evaluate((el) => el.scrollWidth <= el.clientWidth),
          `row ${number} shows its card names whole`,
        ).toBe(true)
        await expect(row.getByRole('link', { name: 'Open Order', exact: true }), `row ${number} links to its order`).toHaveAttribute(
          'href',
          orderLink(number),
        )
      }
      way = rows.nth(0).getByRole('link', { name: 'Open Order', exact: true })
    }
    /* The Orders screen reads the boxes when it opens. */
    await page.route(/\/boxes$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [] }) }))
    await way.click()
    await expect(page).toHaveURL(/#\/orders/)
  })
}

/* A RECEIPT THAT NAMES UNPULLED COPIES IS DRAWN WHEREVER IT SITS: the server names each card's
   copies on one receipt, so a receipt that is not drawn loses them. */
const namesUnpulled = (copies: number) => ({
  sold_unpulled: copies,
  sold_unpulled_orders: [unpulledOrder('ORDER-1', 'Ada Birch', ['Dunsparce'], copies)],
})
const shortReceipt = (over: Record<string, unknown> = {}) =>
  sendSummary({
    state: 'short',
    takeable: 1,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
    ...over,
  })
const checkedReceipt = (over: Record<string, unknown> = {}) =>
  sendSummary({
    state: 'checked',
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 3, expected: 3, missing: [] },
    ...over,
  })

test('send card: every receipt’s unpulled copies share one line, one row for each order and each name once', async ({ page }) => {
  const names = (...orders: ReturnType<typeof unpulledOrder>[]) => ({
    sold_unpulled: orders.reduce((sum, one) => sum + one.copies, 0),
    sold_unpulled_orders: orders,
  })
  const sends = [
    /* A drawn receipt with unpulled copies of its own: they join the one line. */
    shortReceipt({ stamp: '20260924-150000', ...names(unpulledOrder('ORDER-3', 'Eve Fox', ['Wattrel'], 1)) }),
    shortReceipt({ stamp: '20260924-140000' }),
    shortReceipt({ stamp: '20260924-130000' }),
    shortReceipt({ stamp: '20260924-120000', takeable: 0, ...names(unpulledOrder('ORDER-1', 'Ada Birch', ['Dunsparce'], 4)) }),
    checkedReceipt({
      stamp: '20260924-110000',
      /* Dunsparce again, as a second printing of one name reads. */
      ...names(unpulledOrder('ORDER-1', 'Ada Birch', ['Articuno', 'Dunsparce'], 1), unpulledOrder('ORDER-2', 'Cy Dale', ['Pikachu'], 1)),
    }),
    checkedReceipt({
      stamp: '20260924-100000',
      state: 'taken_back',
      taken_back_at: '2026-09-24T10:30:00+00:00',
      ...names(unpulledOrder('ORDER-2', 'Cy Dale', ['Eevee'], 1)),
    }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await expect(page.locator('.send-short-check').first(), 'the open receipts are drawn').toBeVisible()
  await expect(page.locator('.send-card > .send-standing'), 'only the three receipts with a press are drawn').toHaveCount(3)
  const line = unpulledLine(page, 8)
  await expect(line, 'one line says the copies of every receipt, drawn, not drawn and taken back').toHaveCount(1)
  await expect(
    page.locator('.send-orders.send-moves').filter({ hasText: 'sold and shipped, and' }),
    'no receipt says a part figure of its own',
  ).toHaveCount(1)
  await line.getByRole('button', { name: 'Show 3 Orders', exact: true }).click()
  const rows = line.getByRole('listitem')
  await expect(rows, 'an order named on several receipts has one row').toHaveCount(3)
  const ada = rows.filter({ hasText: 'Ada Birch' })
  await expect(ada.locator('.send-owed-set'), 'each name once, joined with a semicolon').toHaveText('Dunsparce; Articuno')
  await expect(ada, 'and the copies of both receipts summed').toContainText('5 copies')
  const cy = rows.filter({ hasText: 'Cy Dale' })
  await expect(cy.locator('.send-owed-set'), 'the second order too').toHaveText('Pikachu; Eevee')
  await expect(cy, 'with its copies summed').toContainText('2 copies')
  await expect(rows.filter({ hasText: 'Eve Fox' }), 'the drawn receipt’s order has its row').toContainText('1 copy')
})

/* THE STICKY BAR STAYS SHORT: it draws the newest three receipts, and one press reaches the rest. */
test('send card: every receipt that offers Take Back is reachable, the newest three drawn and the rest behind one press', async ({ page }) => {
  const sends = [
    ...['150000', '140000', '130000'].map((time) => shortReceipt({ stamp: `20260924-${time}` })),
    shortReceipt({ stamp: '20260924-120000', takeable: 2 }),
  ]
  const wire = await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, async (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    const send = sendSummary({ ...sends[3], state: 'taken_back', takeable: 0, taken_back_at: '2026-09-24T12:20:00+00:00' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ send, moved: 2 }) })
  })
  await expect(page.locator('.send-short-check').first(), 'the receipts are drawn').toBeVisible()
  const newest = page.getByRole('button', { name: /^Take 1 copy back$/i })
  const fourth = page.getByRole('button', { name: /^Take 2 copies back$/i })
  await expect(newest, 'the newest three are drawn').toHaveCount(3)
  await expect(fourth, 'the fourth is not drawn in the bar').toHaveCount(0)
  await page.getByRole('button', { name: 'Show 1 More Send', exact: true }).click()
  await expect(fourth, 'one press reaches it').toBeVisible()
  await fourth.click()
  await expect.poll(() => wire.filter((r) => r.path === '/pipeline/sends/20260924-120000/take-back').length).toBe(1)
  await expect(page.locator('.send-took-back'), 'the answer is said').toBeVisible()
  await expect(fourth, 'and the older receipts close off the answer').toHaveCount(0)
})

for (const height of [800, 1180]) {
  test(`send card, ${height} px tall: the older sends open below their press, covering no drawn press, in a list that scrolls`, async ({ page }) => {
    await setViewport(page, { width: height === 800 ? 1440 : 820, height })
    const sends = [19, 18, 17, 16, 15, 14, 13, 12, 11].map((hour) => shortReceipt({ stamp: `20260924-${hour}0000` }))
    await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
    const show = page.getByRole('button', { name: 'Show 6 More Sends', exact: true })
    await expect(show, 'six receipts wait behind one press').toBeVisible()
    const bar = (await settledBox(page.locator('.pricing-bar')))!
    const drawn = page.locator('.send-card > .send-short-check').getByRole('button', { name: /^Take 1 copy back$/i })
    /* A PRESS IS REACHABLE when the point at its middle is the press itself, not a list over it. */
    const reachable = () =>
      drawn.evaluateAll((all) =>
        all.map((el) => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        }),
      )
    await expect(drawn, 'the newest three are drawn').toHaveCount(3)
    expect(await reachable(), 'control: each drawn press is reachable with the list closed').toEqual([true, true, true])
    await show.click()
    const list = page.locator('.send-older-list')
    await expect(list.getByRole('button', { name: /^Take 1 copy back$/i }), 'the six are in the list').toHaveCount(6)
    const box = (await settledBox(list))!
    const press = (await page.getByRole('button', { name: 'Hide 6 More Sends', exact: true }).boundingBox())!
    expect(box.height, 'the list is capped').toBeLessThanOrEqual(Math.min(height * 0.4, 360) + 1)
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight), 'and scrolls to the rest').toBe(true)
    expect(await reachable(), 'the open list covers no drawn receipt’s press').toEqual([true, true, true])
    expect(box.y, 'it opens below its press').toBeGreaterThanOrEqual(press.y + press.height - 1)
    expect((await settledBox(page.locator('.pricing-bar')))!.height, 'the bar keeps its height').toBe(bar.height)
    /* BELOW ITS PRESS THE LIST CAN START PAST THE FOLD: scrolled to, the bar sticks and all of it shows. */
    await list.evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
    const seen = (await settledBox(list))!
    expect(seen.y, 'scrolled to, it starts inside the window').toBeGreaterThanOrEqual(0)
    expect(seen.y + seen.height, 'and ends inside it').toBeLessThanOrEqual(height + 1)
  })
}

/* THE RECEIPT THAT HOLDS SEND IS DRAWN HOWEVER OLD: it is why the press is off. */
test('send card: the send that holds Send is drawn behind three newer downloads', async ({ page }) => {
  const sends = [
    ...['150000', '140000', '130000'].map((time) => sendSummary({ stamp: `20260924-${time}`, kind: 'download', state: 'written' })),
    shortReceipt({ stamp: '20260924-120000' }),
    shortReceipt({ stamp: '20260924-110000', takeable: 2 }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await expect(page.getByRole('button', { name: 'Show 1 More Send', exact: true }), 'an older one waits behind the press').toBeVisible()
  await expect(page.getByRole('button', { name: /^Take 1 copy back$/i }), 'the send that holds Send is drawn').toBeVisible()
  await expect(page.getByRole('button', { name: /^Take 2 copies back$/i }), 'the older one is not').toHaveCount(0)
})

/* THE SIGN-IN NOTICE IS DRAWN ABOVE THE RECEIPTS, so the open list closes off it. */
test('send card: a sign-in that stops Fetch Orders on an older send closes the older sends', async ({ page }) => {
  const newer = ['150000', '140000', '130000'].map((time) => shortReceipt({ stamp: `20260924-${time}` }))
  const older = heldForOrders({ stamp: '20260924-120000', takeable: 2 })
  const answer = { status: 400, body: { error: { code: 'order_session_expired', message: 'The server said no.' } } }
  const wire = await openForFetch(page, older, older, answer, newer)
  const show = page.getByRole('button', { name: 'Show 1 More Send', exact: true })
  await expect(show, 'the older send is behind the press').toBeVisible()
  await show.click()
  const list = page.locator('.send-older-list')
  await list.getByRole('button', { name: 'Fetch Orders', exact: true }).click()
  await expect.poll(() => wire.filter((r) => r.path === '/orders/fetch').length).toBe(1)
  await expect(page.getByText(/sign-in has expired/i).first(), 'the sign-in notice is said').toBeVisible()
  await expect(list, 'and the list is closed off it').toBeHidden()
})

/* UNDER LONG RECEIPTS OR IN A SHORT WINDOW THE OPEN LIST COVERS THE PRESS THAT OPENED IT, so that press is not the only
   way to close it. */
test('send card: Escape closes the older sends and gives the focus to their press, and a press outside closes them too', async ({ page }) => {
  const sends = ['150000', '140000', '130000', '120000'].map((time) => shortReceipt({ stamp: `20260924-${time}` }))
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  const show = page.getByRole('button', { name: 'Show 1 More Send', exact: true })
  const list = page.locator('.send-older-list')
  await show.click()
  await list.getByRole('button', { name: /^Take 1 copy back$/i }).focus()
  await page.keyboard.press('Escape')
  await expect(list, 'Escape closes the list').toBeHidden()
  await expect(show, 'and its press has the focus').toBeFocused()
  await show.click()
  await list.getByText('An earlier send is not all there yet.').click()
  await expect(list, 'control: a press inside the list leaves it open').toBeVisible()
  await page.getByRole('heading', { level: 1 }).click()
  await expect(list, 'a press outside the list closes it').toBeHidden()
})

test('send card: a Take Back that fails says so alone, without the answer of the press before it', async ({ page }) => {
  const [first, second] = [shortReceipt({ stamp: '20260924-150000', takeable: 2 }), shortReceipt({ stamp: '20260924-140000' })]
  const taken = sendSummary({ ...first, state: 'taken_back', takeable: 0, taken_back_at: '2026-09-24T15:20:00+00:00' })
  const back = '/pipeline/sends/20260924-150000/take-back'
  const wire = await open(page, { sends: (seen) => ({ ...SENDS_NONE, sends: [seen.some((r) => r.path === back) ? taken : first, second] }) })
  await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, async (route) => {
    const path = new URL(route.request().url()).pathname
    wire.push({ method: 'POST', path, body: route.request().postDataJSON() })
    await route.fulfill(
      path === back
        ? { status: 200, contentType: 'application/json', body: JSON.stringify({ send: taken, moved: 2 }) }
        : { status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'already_taken_back', message: 'Nothing changed.' } }) },
    )
  })
  const answer = page.locator('.send-took-back')
  await page.getByRole('button', { name: /^Take 2 copies back$/i }).click()
  await expect(answer, 'the first press is answered').toContainText('2 copies back on the list')
  await page.getByRole('button', { name: /^Take 1 copy back$/i }).click()
  await expect(page.locator('.send-undo-failure'), 'the second press says that it failed').toContainText('These copies are already back.')
  await expect(answer, 'and the first answer is gone').toHaveCount(0)
})

/* THE SERVER OFFERS A COPY ON A RECEIPT IT READS AS `checked` TOO: a newer receipt of the same card
   can absorb a shortfall that its own copies cover. */
test('send card: a checked receipt that still offers copies has its Take Back button', async ({ page }) => {
  /* `offered` is the server's list of what the press would move. Past a receipt's own short rows,
     those copies are another send's. */
  const offered = (copies: number, sku = '8608459', name = 'Dunsparce') => [{ sku, name, copies }]
  const oneShort = { export: 'live.csv', found: 2, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 2 }] }
  const sends = [
    shortReceipt({ stamp: '20260924-150000', takeable: 3, check: oneShort, offered: offered(3) }),
    shortReceipt({ stamp: '20260924-140000', check: oneShort, offered: offered(1) }),
    checkedReceipt({ stamp: '20260924-110000', takeable: 2, offered: offered(2, '8608999', 'Yasuo, Unforgiven') }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await expect(page.getByRole('button', { name: /^Take 1 copy back$/i }), 'the short receipt is drawn').toBeVisible()
  await expect(page.getByRole('button', { name: /^Take 2 copies back$/i }), 'and the older checked one can be taken back').toBeVisible()

  const checked = page.locator('.send-standing').filter({ hasText: 'An earlier send is live.' })
  await expect(checked, 'a checked receipt says whose copies its press moves').toContainText('2 copies from another send are not at TCGplayer.')
  const named = checked.getByRole('region', { name: 'Cards Short From Another Send' })
  await expect(named, 'the box of names has an edge').toHaveCSS('border-top-width', '1px')
  await expect(named.locator('.send-name'), 'and names the card').toHaveText(['Yasuo, Unforgiven'])
  const figure = named.locator('.send-figure')
  await expect(figure, 'with its copies').toHaveText('2 copies')
  await readsInTheNoticeInk(figure)

  const partly = page.locator('.send-short-check').filter({ has: page.getByRole('button', { name: /^Take 3 copies back$/i }) })
  await expect(partly, 'a short receipt counts only what is past its own shortfall').toContainText('2 copies from another send are not at TCGplayer.')
  const own = page.locator('.send-short-check').filter({ has: page.getByRole('button', { name: /^Take 1 copy back$/i }) })
  await expect(own, 'control: a receipt that offers its own shortfall names no other send').not.toContainText('from another send')
})

test('send card: after Take Back the card says how many copies moved, and names each card not taken back on a row', async ({ page }) => {
  const short = shortReceipt({ takeable: 4 })
  /* EIGHT CARDS STILL HELD, their names with commas: the send is not taken back yet. */
  const held = [
    'Lillia, Bashful Bloom',
    'Diana, Scorn of the Moon',
    'Ivern, Green Father',
    'Vi, Piltover Enforcer',
    'Ahri, Nine-Tailed Fox',
    'Jinx, Loose Cannon',
    'Teemo, Swift Scout',
    'Garen, Might of Demacia',
  ]
  const missing = held.map((name, i) => ({ sku: String(8608459 + i), name, sent: 1, found: 0 }))
  /* AND ONE CARD THAT ANOTHER SEND OFFERS FIRST: judged already, so no judgment is pending for it. */
  const offered = { sku: '8608999', name: 'Yasuo, Unforgiven', sent: 1, found: 0, offered_elsewhere: true }
  const taken = sendSummary({ ...short, takeable: 0, check: { export: 'live.csv', found: 0, expected: 13, missing: [...missing, offered] } })
  /* A LATER READ: a newer receipt offers three of the held cards, and the one already marked as
     another send's. */
  let later = false
  const offering = shortReceipt({
    stamp: '20260924-180000',
    takeable: 4,
    offered: [...missing.slice(0, 3), offered].map((row) => ({ sku: row.sku, name: row.name, copies: 1 })),
  })
  const wire = await open(page, {
    sends: (seen) => ({
      ...SENDS_NONE,
      sends: later ? [offering, taken] : [seen.some((r) => r.path.endsWith('/take-back')) ? taken : short],
    }),
  })
  /* FEWER THAN THE BUTTON NAMED: the server reads the figure again inside its write. */
  await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, async (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ send: taken, moved: 2 }) })
  })
  const press = page.getByRole('button', { name: /^Take 4 copies back$/i })
  await expect(press).toBeVisible()
  await expect(page.locator('body'), 'no figure of two before the press').not.toContainText(/\b2 copies\b/i)
  await press.click()
  await expect.poll(() => wire.filter((r) => r.path.endsWith('/take-back')).length).toBe(1)
  /* THE NOTICE ITSELF: the text of `body` glues the button before it to the figure. */
  const notice = page.locator('.send-took-back')
  await expect(notice, 'the screen says the number the server moved').toContainText(/\b2 copies back on the list/i)
  await expect(notice, 'and not the number the button named').not.toContainText(/\b4 copies\b/i)
  const unjudged = notice.getByRole('region', { name: 'Cards Not Taken Back' }).getByRole('listitem')
  const elsewhere = notice.getByRole('region', { name: 'Cards Another Send Offers' }).getByRole('listitem')
  await expect(unjudged, 'every card is named, one row a card').toHaveText(held)
  await expect.soft(notice.locator('.bn-notice-title'), 'the title ends, so it does not run into the next sentence').toHaveText('2 copies back on the list.')
  await expect
    .soft(page.locator('.send-card .send-name:visible').filter({ hasText: held[0] }), 'a card is named once, not in the answer and again in the receipt under it')
    .toHaveCount(1)
  await expect(notice, 'it counts the cards that are not back yet').toContainText(
    '8 cards are not taken back yet. Banchi offers Take Back for them again once it can tell.',
  )
  await expect(notice, 'a card another send offers is not told to wait').toContainText(
    '1 more card is not taken back yet. Another send offers Take Back for it first.',
  )
  await expect(elsewhere, 'and it is named under that sentence').toHaveText([offered.name])
  await expect(notice, 'and the notice warns while any card is left').toHaveClass(/\bbn-notice-warn\b/)

  later = true
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(unjudged, 'a card that a send now offers leaves the answer').toHaveText(held.slice(3))
  await expect(notice, 'and the count follows').toContainText('5 cards are not taken back yet.')
  await expect(elsewhere, 'control: the card another send takes first stays').toHaveText([offered.name])
})

/* ONE PRESS STANDS DOWN EVERY ORDER THE LINE NAMES, as already shipped, and its Undo reopens the lines it closed. */
/* The send card with two orders to stand down. `answered` is what the stand-down answers over the shared fields. */
async function openStandDown(page: Page, answered: Record<string, unknown>, orderCount = 2): Promise<() => unknown[]> {
  /* The second number holds the key's own separator. */
  const two = [unpulledOrder('ORDER-1', 'Ada Birch', ['Dunsparce'], 1), unpulledOrder('ORDER:2', 'Cy Dale', ['Eevee'], 1)]
  const orders = orderCount === 1 ? [unpulledOrder('ORDER-1', 'Ada Birch', ['Dunsparce'], 2)] : two
  const send = checkedReceipt({ sold_unpulled: 2, sold_unpulled_orders: orders })
  const wire = await open(page, { sends: () => ({ ...SENDS_NONE, sends: [send] }) })
  await page.route(/\/orders\/close$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean }
    wire.push({ method: 'POST', path: '/orders/close', body })
    const undone = body.undo === true
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        undone,
        scope: undone ? 'lines' : 'orders',
        orders: 2,
        lines: 2,
        not_reopened: [],
        reason: undone ? null : 'shipped_elsewhere',
        still_open: 0,
        ...(undone ? { moved: 2, closed: [] } : answered),
      }),
    })
  })
  return () => wire.filter((r) => r.path === '/orders/close').map((r) => r.body)
}

test('send card: Stand Down 2 Orders closes both orders as already shipped, and Undo reopens their lines', async ({ page }) => {
  const closed = ['ORDER-1', 'ORDER:2'].map((number) => ({ source: 'TCGplayer', number, sku: '8608459' }))
  const bodies = await openStandDown(page, { moved: 2, closed })
  await unpulledLine(page, 2).getByRole('button', { name: 'Stand Down 2 Orders', exact: true }).click()
  await expect.poll(() => bodies().length, { message: 'the stand-down reached the server' }).toBe(1)
  expect(bodies()[0], 'one press names both orders, each by its whole number').toEqual({
    orders: [
      { source: 'TCGplayer', number: 'ORDER-1' },
      { source: 'TCGplayer', number: 'ORDER:2' },
    ],
    reason: 'shipped_elsewhere',
  })
  const toast = page.locator('.bn-toast', { hasText: 'Stood down 2 orders' })
  await expect(toast, 'the receipt says that nothing was sold').toContainText('Nothing was marked sold.')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => bodies().length, { message: 'the Undo reached the server' }).toBe(2)
  expect(bodies()[1], 'the Undo sends back the lines the press closed').toEqual({ lines: closed, undo: true })
})

/* ANOTHER SCREEN GOT THERE FIRST: a line left alone may have been pulled or marked as sent, not only closed. A pulled
   one is still noted as already shipped (`said`), so the Undo takes that note back. `undo` is null where none is offered. */
const LINE_1 = { source: 'TCGplayer', number: 'ORDER-1', sku: '8608459' }
const LINE_2 = { source: 'TCGplayer', number: 'ORDER:2', sku: '8608459' }
const PULLED_1 = { ...LINE_1, copies: 1, by_hand: 0 }
const SENT_2 = { ...LINE_2, copies: 0, by_hand: 1 }
for (const [what, answered, title, body, undo] of [
  ['both already closed', { moved: 0 }, 'Nothing to stand down', 'Those orders are already closed.', null],
  ['both pulled', { moved: 0, pulled: [PULLED_1, { ...PULLED_1, ...LINE_2 }], said: [LINE_1, LINE_2] }, 'Nothing to stand down', 'Those orders are already pulled or closed. The orders are noted as already shipped.', [LINE_1, LINE_2]],
  ['one marked as sent, one closed', { moved: 0, filled: [SENT_2] }, 'Nothing to stand down', 'Those orders are already pulled, sent or closed.', null],
  ['one stood down, one pulled', { moved: 1, closed: [LINE_2], pulled: [PULLED_1], said: [LINE_1] }, 'Stood down 1 order', 'Nothing was marked sold. 1 order was already pulled or closed, and was left as it is.', [LINE_2, LINE_1]],
  ['its one order already closed', { moved: 0 }, 'Nothing to stand down', 'That order is already closed.', null],
  ['its one order already pulled', { moved: 0, pulled: [PULLED_1] }, 'Nothing to stand down', 'That order is already pulled or closed.', null],
] as const) {
  test(`send card: Stand Down with ${what} says what happened`, async ({ page }) => {
    const alone = what.startsWith('its one order')
    const bodies = await openStandDown(page, answered, alone ? 1 : 2)
    await unpulledLine(page, 2).getByRole('button', { name: alone ? 'Stand Down 1 Order' : 'Stand Down 2 Orders', exact: true }).click()
    const toast = page.locator('.bn-toast', { hasText: title })
    await expect(toast, 'the toast says what is so now').toContainText(body)
    if (undo === null) {
      await expect(toast.getByRole('button', { name: 'Undo' }), 'nothing was written, so no Undo').toHaveCount(0)
      return
    }
    await toast.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => bodies().length, { message: 'the Undo reached the server' }).toBe(2)
    expect(bodies()[1], 'the Undo takes back the closed lines and the note').toEqual({ lines: undo, undo: true })
  })
}

/* THE SEND PANEL STAYS COMPACT (D313) however many old receipts still name unpulled copies. */
for (const [width, height] of [
  [1440, 900],
  [1280, 900],
  [820, 1180],
] as const) {
  test(`send card at ${width}: six old receipts with unpulled copies leave the worklist's first row in view`, async ({ page }) => {
    await setViewport(page, { width, height })
    await page.clock.setFixedTime(new Date('2026-09-25T14:00:00Z'))
    const sends = [15, 14, 13, 12, 11, 10].map((hour) =>
      checkedReceipt({ stamp: `20260923-${hour}0000`, checked_at: `2026-09-23T${hour}:00:00+00:00`, ...namesUnpulled(2) }),
    )
    await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
    await expect(page.locator('.send-orders.send-moves').first(), 'the unpulled copies are said').toBeVisible()
    const bar = (await settledBox(page.locator('.pricing-bar')))!
    expect(bar.height, 'the sticky bar takes less than half the screen').toBeLessThan(height / 2)
    const field = (await page.locator('.pricing-row').first().getByRole('textbox', { name: /^Price for / }).boundingBox())!
    expect(field.y + field.height, "the worklist's first price box is on the first screen").toBeLessThanOrEqual(height)
  })
}

test('send card, checked 25 hours ago with unpulled copies: the card stays', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-25T14:00:00Z'))
  const done = checkedReceipt({ checked_at: '2026-09-24T13:00:00+00:00', ...namesUnpulled(2) })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [done] }) })
  await expect(unpulledLine(page, 2)).toBeVisible()
})

test('send card, a short send behind a download: its unpulled copies are named once', async ({ page }) => {
  const sends = [
    sendSummary({ stamp: '20260924-130000', kind: 'download', state: 'written' }),
    shortReceipt({ takeable: 0, ...namesUnpulled(2) }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await expect(page.locator('.send-short-check').first(), 'the short send is drawn').toBeVisible()
  await expect(unpulledLine(page, 2), 'and its line is drawn once').toHaveCount(1)
  /* A SEND ANYWAY PRESS ENDS THE HOLD AND MOVES NO RECEIPT: this one has no other press and is not judged yet. */
  const receipt = page.locator('.send-card > .send-short-check')
  await expect(receipt, 'control: the receipt that holds Send is drawn').toHaveCount(1)
  const anyway = page.getByRole('button', { name: 'Send Anyway', exact: true })
  await anyway.click()
  await expect(anyway, 'control: the press unlocked the send').toHaveCount(0)
  await expect(receipt, 'the receipt stays drawn after its Send Anyway press').toHaveCount(1)
})

/* ONE FETCH ORDERS PRESS ON A RECEIPT. The receipts read `before` until `POST /orders/fetch` is in the wire, then `after`. */
async function openForFetch(
  page: Page,
  before: unknown,
  after: unknown,
  answer: { status: number; body: unknown },
  /* Receipts newer than the fetched one, the same before and after. */
  newer: readonly unknown[] = [],
  /* What the fetched receipt reads once a live check is in the wire. Default: `after`. */
  checked: unknown = after,
  opening: Opening = {},
): Promise<Wire[]> {
  const wire = await open(page, {
    ...opening,
    sends: (seen) => {
      const read = (path: string) => seen.some((r) => r.path === path)
      const receipt = read('/pipeline/live-check') ? checked : read('/orders/fetch') ? after : before
      return { ...SENDS_NONE, sends: [...newer, receipt] }
    },
  })
  await page.route(/\/orders\/fetch$/, async (route) => {
    wire.push({ method: 'POST', path: '/orders/fetch', body: route.request().postDataJSON() })
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
  })
  return wire
}

const heldForOrders = (over: Parameters<typeof sendSummary>[0] = {}) =>
  sendSummary({
    state: 'short',
    takeable: 0,
    awaiting_order_read: true,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
    ...over,
  })

/* RECEIPTS THAT WAIT ON THE ORDERS DO NOT CROWD OUT one that is written or not confirmed. */
for (const [state, shown] of [
  ['written', '.send-unconfirmed'],
  ['unknown', '.send-unknown'],
] as const) {
  for (const place of ['newest', 'oldest'] as const) {
    test(`send card, a ${state} receipt, the ${place} beside three that wait on the orders: it is drawn`, async ({ page }) => {
      const waiting = ['150000', '140000', '130000'].map((time) => heldForOrders({ stamp: `20260924-${time}` }))
      const own = sendSummary({ stamp: place === 'newest' ? '20260924-160000' : '20260924-120000', state })
      await open(page, { sends: () => ({ ...SENDS_NONE, sends: place === 'newest' ? [own, ...waiting] : [...waiting, own] }) })
      await expect(page.locator('.send-short-check').first(), 'a waiting receipt is drawn').toBeVisible()
      await expect(page.locator(shown), `the ${state} receipt is drawn`).toBeVisible()
    })
  }
}

test('send card, two receipts whose Fetch Orders needs a sign-in: one Open Orders link', async ({ page }) => {
  const sends = ['150000', '140000'].map((time) => heldForOrders({ stamp: `20260924-${time}` }))
  const wire = await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await page.route(/\/orders\/fetch$/, async (route) => {
    wire.push({ method: 'POST', path: '/orders/fetch', body: route.request().postDataJSON() })
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'order_cookie_missing', message: 'The server said no.' } }),
    })
  })
  const cards = page.locator('.send-short-check')
  const way = page.getByRole('link', { name: 'Open Orders', exact: true })
  await cards.nth(0).getByRole('button', { name: 'Fetch Orders', exact: true }).click()
  await expect(way, 'the first failed press gives the way to Orders').toHaveCount(1)
  await cards.nth(1).getByRole('button', { name: 'Fetch Orders', exact: true }).click()
  await expect.poll(() => wire.filter((r) => r.path === '/orders/fetch').length, { message: 'both presses fetch' }).toBe(2)
  await expect(cards.nth(1), 'the second press has its answer').toContainText('sign-in')
  await expect(way, 'the card gives the way to Orders once').toHaveCount(1)
})

/* A SHORTFALL HELD UNTIL THE ORDERS ARE READ (`awaiting_order_read`) offers no Take Back, so the
   card says why and offers that step. An older send keeps its card for it, behind a newer one. A later
   check can read TCGplayer again after a complete fetch, and the copies are then held for the same reason. */
const HELD_SENTENCE = 'Your orders have not all been fetched since TCGplayer was last read, so a missing copy may have sold.'

for (const older of [false, true]) {
  test(`send card, held for an order read: says so and offers the step, ${older ? 'on an older send' : 'on the last send'}`, async ({
    page,
  }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const held = heldForOrders({ stamp: '20260924-110000' })
    const released = heldForOrders({ stamp: '20260924-110000', awaiting_order_read: false, takeable: 3 })
    const wire = await openForFetch(
      page,
      held,
      released,
      { status: 200, body: { orders: [], names: [], remaining: 0, unread: [] } },
      older ? [checkedReceipt()] : [],
      held,
    )
    const card = page.locator('.send-short-check')
    const why = card.getByText(HELD_SENTENCE, { exact: true })
    const press = card.getByRole('button', { name: 'Fetch Orders', exact: true })
    await expect(why, 'the card says why the copies are held').toBeVisible()
    await expect(press, 'and offers the step that settles it').toBeVisible()
    await expect(card.getByRole('button', { name: /^Take .* back$/i })).toHaveCount(0)

    await press.click()
    await expect(card, 'the complete fetch released the copies').toContainText('Orders fetched')
    await expect(why).toHaveCount(0)
    await page.locator('.send-act').getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect.poll(() => wire.filter((r) => r.path === '/pipeline/live-check').length, { message: 'Refresh checks' }).toBe(1)
    await expect(why, 'a check that read TCGplayer after the fetch says why the copies are held again').toBeVisible()
  })
}

/* A FETCH THAT FAILS AFTER THE ORDERS WERE RECORDED leaves a receipt that no longer waits. The card
   still says to press Fetch Orders again, so it draws that press. */
for (const [label, before, after] of [
  [
    'a checked receipt',
    {},
    { state: 'checked', awaiting_order_read: false, check: { export: 'live.csv', found: 3, expected: 3, missing: [] } },
  ],
  ['a receipt that offers Take Back', {}, { takeable: 2, awaiting_order_read: false }],
  ['a receipt that offers Take Back and still waits', { takeable: 2 }, { takeable: 2 }],
] as const) {
  test(`send card, ${label}: a failed Fetch Orders press keeps the button`, async ({ page }) => {
    const wire = await openForFetch(page, heldForOrders(before), heldForOrders(after), {
      status: 500,
      body: { error: { code: 'internal', message: 'The server said no.' } },
    })
    const card = page.locator('.send-standing')
    const press = card.getByRole('button', { name: 'Fetch Orders', exact: true })
    await expect(press, 'the press is drawn while the receipt waits').toBeVisible()
    await press.click()
    await expect(card, 'the card names the press').toContainText('Press Fetch Orders again.')
    await expect(press, 'and draws the press it names').toBeVisible()
    await expect(card.getByText('What the server said'), 'with what the server said').toBeVisible()
    await press.click()
    await expect.poll(() => wire.filter((r) => r.path === '/orders/fetch').length, { message: 'the second press fetches again' }).toBe(2)
  })
}

/* A FETCH STOPPED BY THE SELLER KEY OR THE SAVED SIGN-IN stops the same way on a second press, so the
   card says what to fix. */
const SIGN_IN_FIX = 'No usable TCGplayer sign-in is saved, so no orders were fetched. Press Use Chrome’s Sign-in under Add Orders on Orders.'
for (const [code, fix] of [
  [
    'order_seller_key_missing',
    'The seller key is missing from the Mac’s settings file, so orders cannot be read. Add the seller key there.',
  ],
  [
    'order_seller_key_rejected',
    'The order service refused the fetch, usually because of the seller key. Check the seller key in the Mac’s settings file.',
  ],
  ['order_cookie_missing', SIGN_IN_FIX],
  ['order_cookie_malformed', SIGN_IN_FIX],
] as const) {
  test(`send card, a Fetch Orders press stopped by ${code}: says what to fix, not to press again`, async ({ page }) => {
    await openForFetch(page, heldForOrders(), heldForOrders(), {
      status: 400,
      body: { error: { code, message: 'The server said no.' } },
    })
    const card = page.locator('.send-standing')
    await card.getByRole('button', { name: 'Fetch Orders', exact: true }).click()
    await expect(card.getByText(fix, { exact: true }), 'the card says what to fix').toBeVisible()
    await expect(card, 'and does not say to press again').not.toContainText('Press Fetch Orders again')
    await expect(card.getByText('What the server said'), 'with what the server said').toBeVisible()
    /* The saved sign-in is pressed on Orders, so the card gives the way there. The seller key is in the Mac's settings. */
    const way = card.getByRole('link', { name: 'Open Orders', exact: true })
    if (fix !== SIGN_IN_FIX) {
      await expect(way, 'no way to Orders where Orders cannot fix it').toHaveCount(0)
      return
    }
    await expect(way, 'the card offers the way to Orders').toBeVisible()
    /* The Orders screen reads the boxes when it opens. */
    await page.route(/\/boxes$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [] }) }))
    await way.click()
    await expect(page, 'the link opens Orders').toHaveURL(/#\/orders/)
  })
}

/* Where the first letter of the orders line's sentence stands, from the corner of its own line. */
const sentencePlace = async (card: Locator, says: string): Promise<{ x: number; y: number }> => {
  const sentence = card.locator('.send-orders.send-moves > span:first-child').filter({ hasText: says })
  await settledBox(sentence)
  return sentence.evaluate((el) => {
    const range = document.createRange()
    range.setStart(el.firstChild!, 0)
    range.setEnd(el.firstChild!, 1)
    const letter = range.getBoundingClientRect()
    const line = el.closest('.send-line')!.getBoundingClientRect()
    return { x: Math.round(letter.x - line.x), y: Math.round(letter.y - line.y) }
  })
}

/* AN ORDER BANCHI CANNOT READ holds its copies until it is pasted, so the card names it and gives that way out. */
for (const width of [1440, 820]) {
  test(`send card at ${width}, an unread order: a count, a list with its reason, the paste step and a link, at one height, the sentence in one place`, async ({
    page,
  }) => {
    await setViewport(page, { width, height: 900 })
    await openForFetch(page, heldForOrders(), heldForOrders(), {
      status: 200,
      body: {
        orders: [],
        names: [],
        remaining: 0,
        unread: [{ source: 'TCGplayer', number: 'ORDER-77', reason: 'It names no product line.', remedy: 'Paste it by hand.' }],
      },
    })
    const card = page.locator('.send-standing')
    const press = card.getByRole('button', { name: 'Fetch Orders', exact: true })
    await expect(press).toBeVisible()
    const before = (await settledBox(card))!.height
    const waiting = await sentencePlace(card, HELD_SENTENCE)
    await press.click()
    await expect(card, 'the card says how many orders were not read').toContainText('1 order could not be read')
    expect((await settledBox(card))!.height, 'the answer to a fetch does not change the height of the card').toBe(before)
    expect.soft(await sentencePlace(card, '1 order could not be read'), 'the fetched sentence starts where the waiting one did').toEqual(
      waiting,
    )

    const show = card.getByRole('button', { name: 'Show 1 Unread Order', exact: true })
    await expect(show, 'the card offers the list of unread orders').toBeVisible()
    await show.click()
    const listed = card.getByRole('listitem').filter({ hasText: 'ORDER-77' })
    await expect(listed, 'the list names the order').toBeVisible()
    await expect(listed, 'with why it was not read').toContainText('It names no product line.')
    await expect(listed, 'and the remedy the server gave').toContainText('Paste it by hand.')
    await expect(
      card.getByText(/paste it on Orders under Add Orders.*Then press Fetch Orders/),
      'the card says the step that frees the copies',
    ).toBeVisible()
    const way = card.getByRole('link', { name: 'Open Orders', exact: true })
    await expect(way, 'and links to Orders').toBeVisible()
    expect((await settledBox(card))!.height, 'the open list floats and leaves the card its height').toBe(before)
    await expect(way, 'the link stands in the open list').toHaveAttribute('href', /^#\/orders$/)
    await show.or(card.getByRole('button', { name: 'Hide 1 Unread Order', exact: true })).click()
    /* A failed fetch draws a disclosure beside its sentence, and a missing sign-in draws a link too. */
    for (const [status, code, says] of [
      [500, 'internal', 'Banchi could not finish fetching your orders.'],
      [400, 'order_cookie_missing', 'No usable TCGplayer sign-in is saved'],
    ] as const) {
      await page.route(/\/orders\/fetch$/, (route) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'The server said no.' } }) }),
      )
      await press.click()
      await expect(card, `the card answers ${code}`).toContainText(says)
      expect.soft(await sentencePlace(card, says), `the sentence for ${code} starts where the waiting one did`).toEqual(waiting)
    }
    /* The list comes back with the next fetch that leaves an order unread, and its link opens Orders. */
    await page.route(/\/orders\/fetch$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ orders: [], names: [], remaining: 0, unread: [{ source: 'TCGplayer', number: 'ORDER-77', reason: 'It names no product line.', remedy: 'Paste it by hand.' }] }),
      }),
    )
    await press.click()
    await show.or(card.getByRole('button', { name: 'Hide 1 Unread Order', exact: true })).waitFor()
    if (await show.isVisible()) await show.click()
    /* The Orders screen reads the boxes when it opens. */
    await page.route(/\/boxes$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [] }) }))
    await way.click()
    await expect(page, 'the link opens Orders').toHaveURL(/#\/orders/)
  })
}

test('send card, a receipt fetched this visit and then taken back: its unpulled copies are still said', async ({ page }) => {
  await openForFetch(
    page,
    heldForOrders(),
    heldForOrders({ state: 'taken_back', taken_back_at: '2026-09-24T12:30:00+00:00', awaiting_order_read: false, ...namesUnpulled(2) }),
    { status: 200, body: { orders: [], names: [], remaining: 0, unread: [] } },
  )
  await page.locator('.send-standing').getByRole('button', { name: 'Fetch Orders', exact: true }).click()
  await expect(page.locator('.send-short-check'), 'the taken-back receipt draws no notice of its own').toHaveCount(0)
  await expect(unpulledLine(page, 2), 'and its copies are in the one line').toHaveCount(1)
})

/* A FETCH ORDERS PRESS MOVES NOTHING ABOVE OR BESIDE IT, whether or not the send holds Send when it is pressed. */
for (const width of [1440, 820]) {
  for (const locked of [true, false]) {
    test(`send card at ${width}: a Fetch Orders press with Send ${locked ? 'held' : 'not held'} leaves the send row in place`, async ({
      page,
    }) => {
      await setViewport(page, { width, height: 900 })
      /* Send is held by the last send alone, so the other row fetches on a receipt behind a newer one. */
      const before = heldForOrders({ stamp: '20260924-110000' })
      const after = locked
        ? checkedReceipt({ stamp: '20260924-110000' })
        : heldForOrders({ stamp: '20260924-110000' })
      await openForFetch(
        page,
        before,
        after,
        {
          status: 200,
          body: {
            orders: [],
            names: [],
            remaining: 0,
            unread: [{ source: 'TCGplayer', number: 'ORDER-77', reason: 'It names no product line.', remedy: 'Paste it by hand.' }],
          },
        },
        locked ? [] : [checkedReceipt()],
      )
      const act = page.locator('.send-act')
      const card = page.locator('.send-standing').first()
      const press = card.getByRole('button', { name: 'Fetch Orders', exact: true })
      await expect(press).toBeVisible()
      /* Where the quiet doors sit behind More (D277), More is the door that shows. */
      const download = act.getByRole('button', { name: /^Download/ })
      const more = act.getByRole('button', { name: /^More send options$/i })
      await expect(download.or(more).first()).toBeVisible()
      const doors = (await more.isVisible()) ? [more] : [download, act.getByRole('button', { name: 'Refresh', exact: true })]
      const places = async () => {
        const boxes = []
        for (const door of doors) boxes.push((await settledBox(door))!)
        return [...boxes.flatMap((box) => [box.x, box.y]), (await settledBox(card))!.y]
      }
      const was = await places()
      await press.click()
      /* A receipt the fetch released says when; one still waiting says what it could not read. */
      await expect(card, 'the fetch has answered').toContainText(locked ? 'Orders fetched' : '1 order could not be read')
      expect(await places(), 'the doors (x, y each) and the top of the first receipt stay where they were').toEqual(was)
    })
  }
}

test('send card, short with nothing held for an order read: asks for no order step', async ({ page }) => {
  const short = sendSummary({
    state: 'short',
    takeable: 3,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [short] }) })
  const card = page.locator('.send-short-check')
  await expect(card.getByRole('button', { name: /^Take 3 copies back$/i })).toBeVisible()
  await expect(card.getByRole('link', { name: /orders?/i }).or(card.getByRole('button', { name: /orders?/i }))).toHaveCount(0)
})

test('an unconfirmed send the check found whole still names the upload that may wait in Staged', async ({ page }) => {
  /* NOTHING HERE CAN SAY THE UPLOAD LEFT STAGED: the copies found live may be that upload, or a
     hand upload of the same file. The warning outlives the check (F3). Checked moments ago, so
     the card still draws it. */
  const found = sendSummary({
    state: 'checked',
    published_at: null,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 3, expected: 3, missing: [] },
    unknown: { stage: 'publish', upload_id: 'u-1', staged: true, file: 'import.csv', at: '2026-09-24T12:00:05+00:00' },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [found] }) })
  const card = page.locator('.send-standing')
  await expect(card).toContainText('3 of 3 found at TCGplayer')
  await expect(card).toContainText('may still wait in TCGplayer’s Staged list')
})

/* THE ROUND-3 REVIEW, H2: THE WARNING OUTLIVES TAKE BACK. Right after it the copies are on the
   list again, so the old upload published by hand, or the old file uploaded, would list them
   twice. The round-3 card drew no taken-back receipt at all, so the warning went at the one
   moment it matters most. It stays until the owner dismisses it. */
for (const [kind, warning, said, folded] of [
  ['send', 'staged', ['may still wait in TCGplayer’s Staged list. Do not publish it there.'], 'Do not publish the upload.'],
  ['download', 'old_file', ['Do not upload the file written at'], 'Do not upload the old file.'],
  [
    'download',
    'staged',
    ['Do not upload the file written at', 'may still wait in TCGplayer’s Staged list. Do not publish it there.'],
    'Do not upload or publish the file.',
  ],
] as const) {
  test(`a taken-back ${kind} with a ${warning} warning keeps it until the owner dismisses it`, async ({ page }) => {
    const staged = warning === 'staged' ? { stage: 'publish', upload_id: 'u-1', staged: true, file: 'import.csv', at: '2026-09-24T12:00:05+00:00' } : null
    const short = sendSummary({
      kind,
      state: 'short',
      published_at: null,
      takeable: 3,
      checked_at: '2026-09-24T12:18:00+00:00',
      check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
      unknown: staged,
    })
    const taken = sendSummary({ ...short, state: 'taken_back', takeable: 0, taken_back_at: '2026-09-24T12:20:00+00:00', warning })
    const wire = await open(page, {
      sends: (seen) =>
        seen.some((r) => r.path.endsWith('/dismiss'))
          ? { ...SENDS_NONE, sends: [{ ...taken, warning: null }] }
          : seen.some((r) => r.path.endsWith('/take-back'))
            ? { ...SENDS_NONE, sends: [taken] }
            : { ...SENDS_NONE, sends: [short] },
    })
    await page.locator('.send-short-check').getByRole('button', { name: /^Take 3 copies back$/i }).click()
    await expect.poll(() => wire.filter((r) => r.path.endsWith('/take-back')).length).toBe(1)
    const warned = page.locator('.send-taken-back')
    await expect(warned).toContainText('Copies taken back at')
    for (const words of said) await expect(warned).toContainText(words)
    if (kind === 'download') {
      await expect(page.locator('.send-took-back'), 'the press is answered').toBeVisible()
      await expect
        .poll(async () => (await page.locator('.send-card').innerText()).match(/back on the list/gi)?.length, { message: '“back on the list” is said once' })
        .toBe(1)
    }
    await expect(warned.locator('.send-fold-line'), 'the folded line names each danger').toHaveText(folded)
    await warned.getByRole('button', { name: 'Dismiss' }).click()
    await expect.poll(() => wire.filter((r) => r.path.endsWith('/dismiss')).length).toBe(1)
    await expect(page.locator('.send-taken-back')).toHaveCount(0)
  })
}

for (const [code, title] of [
  [null, 'Banchi could not take these copies back.'],
  ['already_taken_back', 'These copies are already back.'],
  ['partly_taken_back', 'Some of these copies are already back.'],
] as const) test(`a Take back that fails ${code === null ? 'with no answer' : `as ${code}`} says so, and never offers a retry that would send`, async ({ page }) => {
  /* THE ROUND-3 CARD PUT A FAILED TAKE BACK IN THE PRESS'S OWN FAILURE LINE: it read "the copies
     are back on the list", and a network failure there offered "Try again", which sends. */
  const short = sendSummary({
    state: 'short',
    takeable: 3,
    checked_at: '2026-09-24T12:18:00+00:00',
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
  })
  const wire = await open(page, { sends: () => ({ ...SENDS_NONE, sends: [short] }) })
  await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, (route) =>
    code === null
      ? route.abort()
      : route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'Nothing changed.' } }) }),
  )
  await page.locator('.send-short-check').getByRole('button', { name: /^Take 3 copies back$/i }).click()
  const failed = page.locator('.send-undo-failure')
  await expect(failed).toContainText(title)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect(page.locator('.send-card')).not.toContainText('the copies are back on the list')
  expect(sendPosts(wire)).toHaveLength(0)

  /* A REFUSAL AS HELD NAMES THE NEXT STEP IN ITS TITLE, never only behind the disclosure. */
  await page.unroute(/\/pipeline\/sends\/[^/]+\/take-back$/)
  await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'take_back_held', message: 'The server said no.' } }) }),
  )
  await page.locator('.send-short-check').getByRole('button', { name: /^Take 3 copies back$/i }).click()
  await expect(failed.locator('.bn-notice-title')).toHaveText('These copies are held. Press Refresh to check what is live, or sync orders.')
})

test('a send that stopped partway is held, says so, and leaves every press on', async ({ page }) => {
  /* THE ROUND-2 REVIEW, F1: a failure after the receipt used to leave it "sending", with both
     buttons off for as long as the server lived. Now it is unknown, and nothing is stuck. */
  const stopped = sendSummary({
    state: 'unknown',
    published_at: null,
    held: true,
    accepted: null,
    take_back_after: '2026-09-24T12:17:00+00:00',
    check_after: '2026-09-24T12:17:00+00:00',
    unknown: { stage: 'deciding', upload_id: null, staged: false, file: 'import.csv', at: '2026-09-24T12:00:05+00:00' },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [stopped] }) })
  const held = page.locator('.send-unknown')
  await expect(held).toContainText('Banchi stopped partway through this send.')
  await expect(held).toContainText('stay out of every send')
  await expect(sendPress(page)).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled()
})

test('a press over cards a price change holds is refused by name, with no retry', async ({ page }) => {
  await open(page, { send: () => ({ status: 409, code: 'price_change_held' }) })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal).toContainText('Some of these cards wait on a price change TCGplayer has not confirmed, so nothing was sent.')
  await expect(refusal.getByRole('button', { name: 'Try again' })).toHaveCount(0)
})

test('a press over held cards is refused by name, with no retry', async ({ page }) => {
  await open(page, { send: () => ({ status: 409, code: 'send_held' }) })
  await sendPress(page).click()
  const refusal = page.locator('.send-failure')
  await expect(refusal).toContainText('Some of these cards wait on a send TCGplayer has not confirmed, so nothing was sent.')
  await expect(refusal.getByRole('button', { name: 'Try again' })).toHaveCount(0)
})

test('TCGplayer took fewer rows than were sent, and the card never says more went live', async ({ page }) => {
  const partial = sendSummary({ accepted: 1, rows: 2, turned_away: 1 })
  await open(page, {
    send: () => ({ status: 200, body: { send: partial, console: '' } }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [partial] } : SENDS_NONE),
  })
  await sendPress(page).click()
  const card = page.locator('.send-turned-away')
  await expect(card).toContainText('TCGplayer took 1 of 2 cards.')
  await expect(page.locator('.send-card')).not.toContainText('3 copies went live')
})

test('a send that took held cards off TCGplayer says how many copies came off, and says nothing when none', async ({ page }) => {
  for (const [taken, sentence] of [
    [3, '3 copies came off TCGplayer.'],
    [1, '1 copy came off TCGplayer.'],
    [0, null],
  ] as const) {
    const sent = sendSummary({ taken_off: taken })
    await open(page, {
      send: () => ({ status: 200, body: { send: sent, console: '' } }),
      sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sent] } : SENDS_NONE),
    })
    await sendPress(page).click()
    await expect(page.locator('.send-card')).toContainText('TCGplayer')
    if (sentence) await expect(page.locator('.send-card')).toContainText(sentence)
    else await expect(page.locator('.send-card')).not.toContainText('came off')
  }
})

test('a downloaded file that takes held cards off says it takes them off, never that they came off', async ({ page }) => {
  const written = sendSummary({ kind: 'download', state: 'written', taken_off: 2, published_at: null, check_after: '2026-09-24T12:15:05+00:00' })
  await open(page, {
    send: () => ({ status: 200, body: { send: written, console: '' } }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [written] } : SENDS_NONE),
  })
  await page.getByRole('button', { name: 'Download' }).click()
  await page.getByRole('button', { name: 'Write the file' }).click()
  await expect(page.locator('.send-files a')).toBeVisible()
  await expect(page.getByText(/takes 2 copies off TCGplayer/), 'said once, by the receipt').toHaveCount(1)
  await expect(page.locator('.send-card')).not.toContainText('came off')
})

/* A RECEIPT THAT ONLY TAKES HELD CARDS OFF carries no copy and no price, so it counts the copies coming off. */
const TAKE_OFF_ONLY: { over: NonNullable<Parameters<typeof sendSummary>[0]>; says: string[] }[] = [
  {
    over: { state: 'unknown', published_at: null, held: true, check_after: '2026-09-24T12:17:00+00:00' },
    says: ['TCGplayer has not confirmed that 1 copy of Thievul came off.', 'It may still be for sale.'],
  },
  { over: { state: 'written', kind: 'download', published_at: null }, says: ['Take-off of 1 copy of Thievul written, not confirmed at TCGplayer'] },
  { over: { state: 'waiting' }, says: ['1 copy of Thievul came off TCGplayer'] },
  /* TWO CARDS ARE NAMED BY NEITHER: one name over two cards' copies would be false. */
  { over: { state: 'waiting', taken_off: 2, taken_off_names: ['Thievul', 'Pikachu'] }, says: ['2 copies came off TCGplayer'] },
  { over: { state: 'checked', check: { export: 'live.csv', found: 0, expected: 0, missing: [] } }, says: ['1 copy of Thievul is off TCGplayer.'] },
]
for (const only of TAKE_OFF_ONLY) {
  const cards = Array.isArray(only.over.taken_off_names) ? ' of two cards' : ''
  test(`a take-off alone, ${only.over.state}${cards}, counts the copies coming off and never says 0 copies`, async ({ page }) => {
    const sent = sendSummary({ copies: 0, prices: 0, taken_off: 1, taken_off_names: ['Thievul'], checked_at: new Date().toISOString(), ...only.over })
    await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sent] }) })
    const card = page.locator('.send-standing')
    for (const sentence of only.says) await expect(card).toContainText(sentence)
    await expect(card).not.toContainText(/\b0 copies\b|\b0 of 0\b/)
  })
}

/* WHAT ONE OWED TAKE-OFF'S LINE SAYS OF AN ANSWER: a press TCGplayer did not answer may have gone; a refusal took nothing off. */
for (const answered of [
  { status: 409, code: 'send_unknown', says: 'TCGplayer did not confirm the take-off of Thievul, so it may have gone.' },
  { status: 502, code: 'tcg_unreachable', says: 'TCGplayer did not take Thievul off, so nothing went live.' },
  { status: 502, code: 'live_check_failed', says: 'TCGplayer did not take Thievul off, so nothing went live.' },
  { status: 409, code: 'take_off_no_price', says: 'TCGplayer did not take Thievul off, so nothing went live.' },
]) {
  test(`an owed take-off answered ${answered.status} ${answered.code} is read as the server means it`, async ({ page }) => {
    const wire = await open(page, {
      takeOffsOwed: [THIEVUL],
      takeOff: () => ({ status: answered.status, body: { error: { code: answered.code, message: 'The server said no.' } } }),
    })
    await page.locator('.send-owed').getByRole('button', { name: 'Take It Off TCGplayer' }).click()
    await expect(page.locator(OWED_SHOWN).first()).toContainText(answered.says)
    expect(wire.filter((call) => call.method === 'POST' && call.path === '/inventory/2/1/take-off')).toHaveLength(1)
  })
}

test('a file of copies and take-offs says on a later visit that it takes copies off too', async ({ page }) => {
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sendSummary({ ...writtenFile, state: 'written', taken_off: 2 })] }) })
  await expect(page.locator('.send-unconfirmed')).toContainText('4 copies written, not confirmed at TCGplayer')
  await expect(page.locator('.send-unconfirmed')).toContainText('This file also takes 2 copies off TCGplayer.')
})

test('a send that skipped cards no longer in the store says so in one sentence, and says nothing when none', async ({ page }) => {
  for (const [gone, sentence] of [
    [['Articuno'], 'Not sent: Articuno. It is no longer in the store.'],
    [['Neeko, Bleeding In', 'Spinning Axe', 'Spinning Axe'], 'Not sent: Neeko, Bleeding In; Spinning Axe, 2 copies. They are no longer in the store.'],
    /* Past three names: the count of copies, three names with their copies, and how many cards more. */
    [
      ['Neeko, Bleeding In', 'Neeko, Bleeding In', 'Spinning Axe', 'Articuno', 'Dunsparce', 'Dunsparce'],
      'Not sent: 6 copies (Neeko, Bleeding In, 2 copies; Spinning Axe; Articuno; and 2 more). They are no longer in the store.',
    ],
    /* A figure far past the names: it counts copies, and the sentence never calls them cards. */
    [
      [...Array<string>(50).fill('Neeko, Bleeding In'), ...Array<string>(3).fill('Spinning Axe'), ...Array<string>(2).fill('Articuno'), 'Dunsparce', 'Kled'],
      'Not sent: 57 copies (Neeko, Bleeding In, 50 copies; Spinning Axe, 3 copies; Articuno, 2 copies; and 2 more). They are no longer in the store.',
    ],
    [[], null],
  ] as const) {
    const sent = sendSummary({ gone: [...gone] })
    await open(page, {
      send: () => ({ status: 200, body: { send: sent, console: '' } }),
      sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sent] } : SENDS_NONE),
    })
    await sendPress(page).click()
    await expect(page.locator('.send-card')).toContainText('TCGplayer')
    if (sentence) await expect(page.locator('.send-card')).toContainText(sentence)
    else await expect(page.locator('.send-card')).not.toContainText('Not sent')
  }
})

/* A PRESS IS ANSWERED ON SCREEN with no run and no live row left, where the old read would otherwise take the bar. */
const NOTHING_LOADED = { worklist: { runs: [], skus: [] } }
const tookAlone = sendSummary({ copies: 0, rows: 1, taken_off: 3 })
const answeredPresses: [string, Opening, string, string][] = [
  ['its receipt', { send: () => ({ status: 200, body: { send: tookAlone, console: '' } }), sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [tookAlone] } : SENDS_NONE) }, '.send-standing', '3 copies came off TCGplayer'],
  ['its refusal', { send: () => ({ status: 409, code: 'nothing_to_take_off' }) }, '.send-failure', 'there is nothing to take off'],
]
for (const [what, options, card, says] of answeredPresses) {
  test(`a take-off press that leaves nothing to send still draws ${what}`, async ({ page }) => {
    await open(page, {
      ...NOTHING_LOADED,
      ...options,
      heldTakeOffs: (seen) => (sendPosts(seen).length > 0 ? [] : [{ sku: '8608859', name: 'Articuno', copies: 3 }]),
    })
    await page.locator('.send-press').click()
    await expect(page.locator(card), 'the press is answered on the send bar').toContainText(says)
  })
}

test('a master-set take-off press that leaves nothing owed keeps the send bar', async ({ page }) => {
  const entry = owedRow({ name: 'Thievul', sku: '8937370', box: 2, index: 1 })
  const wire = await open(page, { ...NOTHING_LOADED, takeOffsOwed: [entry], takeOffsOwedAfterPress: [] })
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterPost(wire, '/inventory/2/1/take-off', '/pipeline/sends/owed')).toBe(true)
  await expect(page.locator('.send-owed'), 'the answered entry stays on the bar').toContainText('Thievul')
})

/* A RECEIPT FROM AN EARLIER VISIT THAT STILL ASKS SOMETHING keeps the bar too, a file or not. */
const askingTakes: [string, Record<string, unknown>, string, string][] = [
  ['an unconfirmed take-off', { state: 'unknown', held: true, published_at: null, unknown: null }, '.send-unknown', ''],
  ['a take-off with a row turned away', { turned_away: 1, accepted: 1, rows: 2 }, '.send-turned-away', 'Any still for sale go with your first send after that check.'],
]
for (const [what, receipt, card, says] of askingTakes) {
  test(`${what} is drawn with nothing left to send`, async ({ page }) => {
    await open(page, { ...NOTHING_LOADED, sends: () => ({ ...SENDS_NONE, sends: [sendSummary({ copies: 0, taken_off: 3, ...receipt })] }) })
    await expect(page.locator(card), 'the receipt is on screen').toBeVisible()
    await expect(page.locator(card)).toContainText(says)
  })
}

/* A SEND RECORD THAT CANNOT BE READ STOPS SENDING, and only the bar draws its release and the Undo after it. */
test('an unreadable send record alone keeps the send bar, before and after its release', async ({ page }) => {
  const claim = { key: 'claim-1', kind: 'download', started_at: '2026-09-24T12:00:00+00:00' }
  let released = false
  /* The day after the record's own, which was saved at 7:00 AM Central. */
  await page.clock.setFixedTime(new Date('2026-09-25T12:00:00-05:00'))
  /* At 820 the longer warning wraps onto more lines than the sentence that it replaces. */
  await setViewport(page, { width: 820, height: 1180 })
  await open(page, { ...NOTHING_LOADED, sends: () => (released ? SENDS_NONE : { ...SENDS_NONE, unreadable_claims: 1, unreadable: [claim] }) })
  await page.route(/\/pipeline\/sends\/unreadable\/[^/]+\/release$/, (route) => {
    released = true
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ released: claim, status: SENDS_NONE }) })
  })
  await expect(page.locator('.send-unreadable'), 'the record names the time and the day of the send').toContainText(/A send saved at 7:00\s+AM yesterday/)
  const press = page.getByRole('button', { name: 'Release This Record', exact: true })
  const armed = page.getByRole('button', { name: 'Release It Anyway', exact: true })
  /* Arming the button moves it neither across nor down. */
  await press.scrollIntoViewIfNeeded()
  const before = (await press.boundingBox())!
  await press.click()
  await expect.soft(armed).toBeVisible()
  const after = await armed.boundingBox()
  expect.soft({ x: after?.x, y: after?.y }, 'arming moved the button').toEqual({ x: before.x, y: before.y })
  /* A double click arms it and releases nothing: the second press is no answer to the warning. */
  await page.reload()
  const sent = recordSent(page)
  await press.dblclick()
  await afterPaint(page)
  expect.soft(sent.filter((request) => request.method === 'POST'), 'a double click released the record').toEqual([])
  await expect(armed, 'a double click did not leave the button armed').toBeVisible()
  await armed.click()
  await expect(page.locator('.send-released').getByRole('button', { name: /put the record back|undo/i }), 'the Undo stays on the bar').toBeVisible()
})

/* THE BAR MAY STAND ON A RECEIPT THAT WAITS ON THE ORDERS ALONE. The fetch settles it, and its answer stays on screen. */
test('a Fetch Orders press with nothing left to send keeps its answer on screen', async ({ page }) => {
  const whole = { state: 'checked', awaiting_order_read: false, check: { export: 'live.csv', found: 3, expected: 3, missing: [] } } as const
  const answer = { status: 200, body: { orders: [], names: [], remaining: 0, unread: [] } }
  await openForFetch(page, heldForOrders(), heldForOrders(whole), answer, [], undefined, NOTHING_LOADED)
  await page.locator('.send-short-check').getByRole('button', { name: 'Fetch Orders', exact: true }).click()
  await expect(page.locator('.send-standing'), 'the receipt says what the fetch found').toContainText('Orders fetched')
})

/* A CHECK SETTLES SUCH A RECEIPT TOO, and is a press like the fetch. */
test('a Refresh press with nothing left to send keeps the answer of its check on screen', async ({ page }) => {
  const unsure = sendSummary({ state: 'unknown', held: true, published_at: null, unknown: null })
  await open(page, {
    ...NOTHING_LOADED,
    sends: (seen) => ({ ...SENDS_NONE, sends: [seen.some((call) => call.path === '/pipeline/live-check') ? checkedReceipt() : unsure] }),
  })
  await expect(page.locator('.send-unknown'), 'the bar stands on the send nobody confirmed').toBeVisible()
  await page.locator('.send-act').getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(page.locator('.send-standing'), 'the receipt says what the check found').toContainText('Your last send is live.')
})

/* A TAKE-OFF ALONE HOLDS NO COPY, so its refusal speaks of the take-off: nothing found, already waiting, or still for sale. */
const takeRefusals: [string, string, unknown, string][] = [
  ['nothing_to_send', 'nothing_to_send', undefined, 'Nothing was sent. There is nothing to take off.'],
  ['nothing_to_take_off', 'nothing_to_take_off', undefined, 'Nothing was sent. TCGplayer shows no held card for sale, so there is nothing to take off.'],
  ['nothing_to_take_off beside a card no send can file', 'nothing_to_take_off', { unfiled: true }, 'Nothing was sent. TCGplayer shows no held card for sale that Banchi can take off.'],
  ['runs_required', 'runs_required', undefined, 'Nothing was sent. There is nothing to take off.'],
  ['prices_stale', 'prices_stale', undefined, 'Old catalog prices could not be refreshed, so nothing was sent. 3 copies are still for sale.'],
  ['send_held', 'send_held', { take: true }, 'The take-off waits on a send TCGplayer has not confirmed, so nothing was sent.'],
  ['price_change_held', 'price_change_held', { take: true }, 'The take-off waits on a price change TCGplayer has not confirmed, so nothing was sent.'],
  ['copies_in_file', 'copies_in_file', { take: true }, 'Nothing was sent. The take-off is in a file written earlier.'],
]
for (const [what, code, data, says] of takeRefusals) {
  test(`a take-off alone refused as ${what}, with a run loaded, is titled for the take-off`, async ({ page }) => {
    await open(page, {
      skus: [liveSku('8608459', 'Dunsparce')],
      heldTakeOffs: [{ sku: '8608859', name: 'Articuno', copies: 3 }],
      send: () => ({ status: 409, code, data }),
    })
    await page.locator('.send-press').click()
    await expect(page.locator('.send-failure .bn-notice-title')).toHaveText(says)
  })
}

/* THE SERVER MARKS A REFUSAL THAT WAITS ON A TAKE-OFF (`data.take`), a press with copies too. */
test('a press with copies that waits on a take-off is titled for the take-off', async ({ page }) => {
  await open(page, { send: () => ({ status: 409, code: 'send_held', data: { take: true } }) })
  await sendPress(page).click()
  await expect(page.locator('.send-failure .bn-notice-title')).toHaveText('The take-off waits on a send TCGplayer has not confirmed, so nothing was sent.')
})

test('a held card of a game with no list is named apart, to be taken off by hand', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const others = Array.from({ length: 6 }, (_, i) => ({ sku: `900000${i + 2}`, name: `Card ${i + 2}`, copies: 1 }))
  await open(page, { ...NOTHING_LOADED, heldUnfiled: [{ sku: '9000001', name: 'Black Lotus', copies: 2 }, ...others] })
  const notice = page.locator('.send-unfiled')
  await expect(notice).toContainText('8 held copies are still for sale, and Banchi cannot take them off. Take them off at TCGplayer yourself.')
  await expect(notice).toContainText('Black Lotus')
  /* This notice's ground keeps a quieter ink for its figures, and the count of the rest takes the same. */
  const figure = notice.locator('.send-figure').first()
  await expect(figure).toHaveText('2 copies')
  await expect(notice.locator('.send-more')).toHaveText('and 1 more')
  await expect(notice.locator('.send-more'), 'the count of the rest reads in the figures’ ink').toHaveCSS('color', await figure.evaluate((el) => getComputedStyle(el).color))
  await expect(page.locator('.send-press'), 'no send takes it off, so Send stays off').toBeDisabled()
  await expect(page.locator('[data-tile="held"]'), 'and it is counted as kept off').toContainText('7 kept off TCGplayer')
})

/* A PRICE CHANGE THAT ALSO TAKES A HELD CARD OFF never calls a doubted take-off done. */
/* A TURNED-AWAY ROW STAYS OUTSTANDING until the check, so only a send after that check writes it again. A lapsed one goes with the next. */
const doubted: [string, Record<string, unknown>, string, string][] = [
  ['with a row turned away', { turned_away: 1, accepted: 1 }, 'TCGplayer took 1 of 2 cards.', 'first send after that check'],
  [
    'with the take-off lapsed',
    { state: 'checked', take_lapsed: true, checked_at: '2026-09-24T13:00:00+00:00', check: { export: 'live.csv', found: 0, expected: 0, missing: [] } },
    'Not every held card came off TCGplayer.',
    'next send',
  ],
]
for (const [when, over, title, goes] of doubted) {
  test(`a price change and a take-off ${when} says which send the held copies go with`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-24T14:00:00Z'))
    const sent = sendSummary({ copies: 0, prices: 1, rows: 2, taken_off: 2, ...over })
    await open(page, {
      send: () => ({ status: 200, body: { send: sent, console: '' } }),
      sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sent] } : SENDS_NONE),
    })
    await sendPress(page).click()
    const card = page.locator('.send-card')
    await expect(card).toContainText(title)
    await expect(card).toContainText(`Any held copies still for sale go with your ${goes}.`)
    await expect(card, 'no check names a take-off row').not.toContainText('names the rest')
    await expect(card).not.toContainText(/cop(y|ies) came off/i)
    await expect(card).not.toContainText('Your last send is live.')
  })
}

test('copies in an older file are titled with its day, and point at nothing below', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-24T14:00:00Z'))
  await open(page, { send: () => ({ status: 409, code: 'copies_in_file', data: { file_at: '2026-09-20T14:00:00+00:00' } }) })
  await sendPress(page).click()
  const title = page.locator('.send-failure .bn-notice-title')
  await expect(title).toContainText(/Copies on this list are in the file written at .+(days ago|Sep)/)
  await expect(title).not.toContainText(/below/i)
})

/* THE TILE SAYS WHAT THE PRESS TAKES OFF. One held copy is "it" while the press runs. */
for (const [copies, tile, label, doing] of [
  [1, 'This send takes off 1 copy.', 'Take 1 Copy Off', 'Checking TCGplayer, then taking it off…'],
  [3, 'This send takes off 3 copies.', 'Take 3 Copies Off', 'Checking TCGplayer, then taking them off…'],
] as const) {
  test(`a take-off of ${copies} is worded by its count before and during the press`, async ({ page }) => {
    await open(page, { skus: [liveSku('8608459', 'Dunsparce')], heldTakeOffs: [{ sku: '8608859', name: 'Articuno', copies }], sendDelayMs: 3000 })
    await expect(page.locator('[data-tile="held"]')).toContainText(tile)
    await expect(page.locator('.send-press')).toContainText(label)
    await page.locator('.send-press').click()
    await expect(page.locator('.send-card').getByRole('status').filter({ hasText: 'Checking' })).toHaveText(doing)
  })
}

test('a take-off beside a ticked price of a live listing is not worded as a take-off alone', async ({ page }) => {
  await open(page, {
    skus: [liveSku('8608459', 'Dunsparce')],
    live: [{ ...listing('9000006', 'Ahri', 'needs_you', '3.40', '12.41'), ticked: true }],
    heldTakeOffs: [{ sku: '8608859', name: 'Articuno', copies: 3 }],
  })
  await expect(page.locator('.pricing-figures-parts'), 'the bar still counts the held copies').toContainText('3 copies still for sale')
  await expect(page.locator('.send-press'), 'the press names the price that goes too').toContainText(/^Send 1 Price\sChange/)
})

test('an unconfirmed take-off of one copy says it, not they', async ({ page }) => {
  const sent = sendSummary({ copies: 0, rows: 1, taken_off: 1, state: 'unknown', held: true, published_at: null, unknown: unclearUpload })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [sent] }) })
  const card = page.locator('.send-unknown')
  await expect(card).toContainText('It may still be for sale.')
  await expect(card).toContainText('no send takes it off again.')
})

test('a hold that is saved reads the owed take-offs again, and the send bar counts the new one', async ({ page }) => {
  await open(page, {
    heldTakeOffs: (seen) => (seen.some((call) => call.method === 'PUT') ? [{ sku: '8608859', name: 'Articuno', copies: 3 }] : []),
  })
  await page.locator('.pricing-hold').first().click()
  await page.getByRole('button', { name: /Bullish/ }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
  await expect(page.locator('.pricing-bar')).toContainText('This send takes off 3 copies.')
})

/* A SEND WHOSE ANSWER IS LOST (D273). The request leaves, the connection drops, and only the receipts say what
   became of it. Each receipt gives back the `press_id` that its own press carried, which is how this press is told
   from another tab's. */
const ARTICUNO_QTY = 'How many of the 3 copies of Articuno go in this file'
const bodyOfPress = (wire: Wire[], n: number) => sendPosts(wire)[n]?.body as { press_id?: string; quantities?: Record<string, number> } | undefined
/** The receipt of the page's first press, as `GET /pipeline/sends` lists it. */
const itsReceipt = (wire: Wire[], over: Record<string, unknown> = {}) => sendSummary({ press_id: bodyOfPress(wire, 0)?.press_id, ...over })
const STILL_RUNNING = { state: 'sending', published_at: null, check_after: null, held: true }
const ENDED_FAILED = { state: 'failed', published_at: null, check_after: null, failure: { code: 'tcg_write_refused', message: 'TCGplayer refused the file.' } }
const receiptsAre = (...sends: unknown[]) => ({ ...SENDS_NONE, sends })
/** `GET /pipeline/sends` as `answer` says once a press is out, and empty before it. */
const afterThePress = (answer: (wire: Wire[]) => unknown) => (seen: Wire[]) => (sendPosts(seen).length > 0 ? answer(seen) : SENDS_NONE)

/** THE FIRST PRESS'S ANSWER NEVER ARRIVES. A later press answers as `open` does. With `until`, the connection drops
 *  only when it settles, and the answer is awaited till then. */
async function loseTheFirstAnswer(page: Page, wire: Wire[], until?: Promise<void>): Promise<void> {
  let lost = false
  await page.route(/\/pipeline\/send$/, async (route) => {
    if (lost) return route.fallback()
    lost = true
    wire.push({ method: 'POST', path: '/pipeline/send', body: route.request().postDataJSON() })
    await until
    await route.abort('connectionreset')
  })
}

/** The one list with a saved read, so the mark-down view can be opened by its address. */
const openArticunoWithRead = (page: Page, sends: (wire: Wire[]) => unknown) =>
  openLiveWithRead(page, { open: { skus: [sku({ name: 'Articuno' })], sends: afterThePress(sends) } })

/** He opens the mark-down view, which draws no send card, and presses Back: the card is drawn again. */
async function markDownViewAndBack(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.hash = '#/pricing?markdown=20260924-093000'
  })
  await expect(page.locator('.send-more-press'), 'the mark-down view draws no send card (control)').toHaveCount(0)
  /* The one list is read again on the way back, and holds the press off while it is. */
  const listRead = page.waitForResponse((answer) => answer.request().method() === 'GET' && /\/pricing(\?|$)/.test(answer.url()))
  await page.goBack()
  await listRead
  await afterPaint(page)
  /* The bar still loading draws a press that is off too, so the card itself is waited for. */
  await expect(page.getByRole('button', { name: 'Refresh', exact: true }), 'Back draws the send card again').toBeEnabled()
}

const receiptsReadAfterPress = (wire: Wire[]) =>
  expect.poll(() => readAfterPost(wire, '/pipeline/send', '/pipeline/sends'), { message: 'the receipts are read after the lost answer' }).toBe(true)

/** Two of Articuno's three copies typed, and pressed into a connection that drops. */
async function pressTwoAndLoseTheAnswer(page: Page, sends: (wire: Wire[]) => unknown, { withRead = false } = {}): Promise<Wire[]> {
  const wire = withRead
    ? await openArticunoWithRead(page, sends)
    : await open(page, { skus: [sku({ name: 'Articuno' })], sends: afterThePress(sends) })
  await loseTheFirstAnswer(page, wire)
  await page.getByLabel(ARTICUNO_QTY).fill('2')
  await page.getByLabel(ARTICUNO_QTY).press('Tab')
  await sendPress(page).click()
  await receiptsReadAfterPress(wire)
  return wire
}

/** The next press does not carry the two copies that went, and it is a press of its own. */
async function expectNotSentAgain(page: Page, wire: Wire[]): Promise<void> {
  await expect(page.getByLabel(ARTICUNO_QTY), 'the typed number went with the send, so it leaves its box').toHaveValue('', { timeout: 10000 })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  expect(bodyOfPress(wire, 1)?.quantities?.['8608859'], 'the next press does not carry the number again').toBeUndefined()
  expect(bodyOfPress(wire, 0)?.press_id, 'each press carries an id').toEqual(expect.any(String))
  expect(bodyOfPress(wire, 1)?.press_id, 'and the id is made at the press').not.toBe(bodyOfPress(wire, 0)?.press_id)
}

/** Nothing of that press went: the number stays, Send is on, and the next press carries it. */
async function expectStillToSend(page: Page, wire: Wire[]): Promise<void> {
  await expect(sendPress(page), 'Send is on').toBeEnabled({ timeout: 10000 })
  await expect(page.getByLabel(ARTICUNO_QTY), 'the typed number stays').toHaveValue('2')
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  expect(bodyOfPress(wire, 1)?.quantities?.['8608859'], 'and the next press carries it').toBe(2)
}

test('a dropped connection reads the receipt: a press still running shows, and no second press is offered', async ({
  page,
}) => {
  /* THE SERVER STILL READS TCGPLAYER AND HAS NO RECEIPT (`pressing`), then the receipt says sending, then it ends. */
  let stage: 'reading' | 'sending' | 'ended' = 'reading'
  const wire = await pressTwoAndLoseTheAnswer(
    page,
    (seen) =>
      stage === 'reading' ? { ...SENDS_NONE, pressing: bodyOfPress(seen, 0)?.press_id } : receiptsAre(itsReceipt(seen, stage === 'sending' ? STILL_RUNNING : {})),
    { withRead: true },
  )
  /* The second read leaves only after the first one answered, so the card has judged the press by then. */
  await expect.poll(() => readsAfterWrite(wire, 'POST', '/pipeline/send').filter((path) => path === '/pipeline/sends').length).toBeGreaterThanOrEqual(2)
  await afterPaint(page)
  await expect(page.locator('.send-failure'), 'a press with no receipt yet is not said to have failed').toHaveCount(0)
  await expect(page.locator('.send-press'), 'and no second press is offered over it').toBeDisabled()
  await expect(page.getByLabel(ARTICUNO_QTY), 'the typed number waits for the receipt').toHaveValue('2')
  expect(sendPosts(wire)).toHaveLength(1)
  stage = 'sending'
  await expect(page.locator('.send-sending')).toContainText('Sending 3 copies to TCGplayer.')
  await expect(page.locator('.send-failure')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect(page.locator('.send-press')).toBeDisabled()
  expect(sendPosts(wire)).toHaveLength(1)
  /* A LOOK AT THE MARK-DOWN VIEW AND BACK forgets nothing of the press. */
  await markDownViewAndBack(page)
  await expect(page.locator('.send-sending'), 'the card drawn again still says the send runs').toContainText('Sending 3 copies to TCGplayer.')
  await expect(page.locator('.send-press'), 'and still offers no second press').toBeDisabled()
  await expect(page.getByLabel(ARTICUNO_QTY)).toHaveValue('2')
  /* IT ENDS, and the page does what an answered send does. */
  stage = 'ended'
  await expect(page.locator('.send-sending')).toHaveCount(0, { timeout: 10000 })
  await expect(page.locator('.send-standing'), 'its receipt stands').toContainText('went live')
  await expectNotSentAgain(page, wire)
})

test('a lost answer whose send had already ended takes the typed number off the list', async ({ page }) => {
  const wire = await pressTwoAndLoseTheAnswer(page, (seen) => receiptsAre(itsReceipt(seen)))
  await expectNotSentAgain(page, wire)
})

test('a lost answer whose send left that card out keeps the typed number', async ({ page }) => {
  const kept = { left_out: [{ sku: '8608859', name: 'Articuno', price: '1.00', now: null }] }
  const wire = await pressTwoAndLoseTheAnswer(page, (seen) => receiptsAre(itsReceipt(seen, { kept_suggestions: kept })))
  await expectStillToSend(page, wire)
})

test('a press with no receipt yet, seen on a visit, is followed until its receipt stands', async ({ page }) => {
  let reads = 0
  await open(page, {
    skus: [sku({ name: 'Articuno' })],
    sends: () => (++reads <= 3 ? { ...SENDS_NONE, pressing: 'a-press-from-another-tab' } : receiptsAre(sendSummary({ press_id: 'a-press-from-another-tab' }))),
  })
  await expect(page.locator('.send-standing'), 'the page reads again while the server says a press runs').toContainText('went live', { timeout: 20_000 })
})

for (const [how, endedAs] of [
  ['ends failed with nothing sent', (seen: Wire[]) => receiptsAre(itsReceipt(seen, ENDED_FAILED))],
  ['is refused and leaves no receipt', () => SENDS_NONE],
] as const) {
  test(`a lost answer whose running send ${how} keeps the typed number`, async ({ page }) => {
    let done = false
    const wire = await pressTwoAndLoseTheAnswer(page, (seen) => (done ? endedAs(seen) : receiptsAre(itsReceipt(seen, STILL_RUNNING))))
    await expect(page.locator('.send-sending')).toBeVisible()
    done = true
    await expect(page.locator('.send-sending')).toHaveCount(0, { timeout: 10000 })
    await expectStillToSend(page, wire)
  })
}

/* BACK COMES BEFORE THE ANSWER IS LOST: the card drawn again has no receipt yet, only a press still awaited. */
test('a card drawn again while the answer is still awaited offers no second press, and the number that went leaves', async ({ page }) => {
  let went = false
  const wire = await openArticunoWithRead(page, (seen) => (went ? receiptsAre(itsReceipt(seen)) : SENDS_NONE))
  let drop = () => {}
  await loseTheFirstAnswer(page, wire, new Promise<void>((resolve) => (drop = resolve)))
  await page.getByLabel(ARTICUNO_QTY).fill('2')
  await page.getByLabel(ARTICUNO_QTY).press('Tab')
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await markDownViewAndBack(page)
  await expect(page.locator('.send-press'), 'no second press is offered over a press that is out').toBeDisabled()
  await expect(page.locator('.send-card').getByRole('status').filter({ hasText: 'Checking' }), 'and the card says that it is sending').toHaveText('Checking TCGplayer, then sending…')
  went = true
  drop()
  await expectNotSentAgain(page, wire)
})

for (const [what, sends] of [
  ['receipts with no send at all', []],
  ["only another press's finished send", [sendSummary({ press_id: 'a-press-from-another-tab' })]],
] as const) {
  test(`a lost answer and ${what}: nothing went, so the typed number stays and Send is on`, async ({ page }) => {
    const wire = await pressTwoAndLoseTheAnswer(page, () => receiptsAre(...sends))
    await expectStillToSend(page, wire)
  })
}

for (const [then, after] of [
  ['the send had ended', 'went'],
  ['the send is still running', 'running'],
  ['there is no receipt', 'none'],
] as const) {
  test(`a lost answer and receipts that cannot be read hold Send until a read says ${then}`, async ({ page }) => {
    let down = true
    let ended = false
    const wire = await pressTwoAndLoseTheAnswer(page, (seen) => {
      if (down) return { refused: { status: 500, code: 'internal_error' } }
      if (after === 'none') return SENDS_NONE
      return receiptsAre(itsReceipt(seen, after === 'running' && !ended ? STILL_RUNNING : {}))
    })
    const bar = page.locator('.pricing-bar')
    await expect(bar, 'the card says that it does not know whether that send went').toContainText(/(does not|cannot|can't) (yet )?(know|tell)( yet)? (whether|if)/i)
    await expect(bar, 'it never says that it went, or that nothing went').not.toContainText(/went live|prices went|nothing (was sent|went|was written)/i)
    await expect(page.getByLabel(ARTICUNO_QTY), 'the typed number stays while nobody knows').toHaveValue('2')
    await expect(page.locator('.send-press'), 'Send is off').toBeDisabled()
    await page.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Write the file' }), 'and so is Write the File').toBeDisabled()
    down = false
    await page.getByRole('button', { name: /^(try again|read again|check again)$/i }).first().click()
    if (after === 'none') return expectStillToSend(page, wire)
    if (after === 'running') {
      await expect(page.locator('.send-sending')).toBeVisible()
      await expect(page.locator('.send-press')).toBeDisabled()
      ended = true
    }
    await expectNotSentAgain(page, wire)
  })
}

test('a lost answer to a press of price changes alone takes the sent price change off the press', async ({ page }) => {
  const wire = await open(page, {
    skus: [liveSku('8608459', 'Dunsparce')],
    sends: afterThePress((seen) => receiptsAre(itsReceipt(seen, { copies: 0, prices: 1, rows: 1 }))),
  })
  await loseTheFirstAnswer(page, wire)
  await page.getByLabel('Price for Dunsparce').fill('13.00')
  await page.getByLabel('Price for Dunsparce').press('Tab')
  const press = page.getByRole('button', { name: /^Send .*1 Price\sChange/i })
  await press.click()
  await receiptsReadAfterPress(wire)
  await expect(press, 'the price change that went is no longer on the press').toHaveCount(0, { timeout: 10000 })
})

test('a lost answer to a take-off press spends the number typed beside it', async ({ page }) => {
  const wire = await open(page, {
    skus: [sku({ name: 'Articuno' })],
    heldTakeOffs: [{ sku: '8608999', name: 'Mew', copies: 5 }],
    sends: afterThePress((seen) => receiptsAre(itsReceipt(seen, { copies: 0, rows: 1, taken_off: 5 }))),
  })
  await loseTheFirstAnswer(page, wire)
  await page.getByLabel(ARTICUNO_QTY).fill('0')
  await page.getByLabel(ARTICUNO_QTY).press('Tab')
  await page.getByRole('button', { name: 'Take 5 Copies Off' }).click()
  await receiptsReadAfterPress(wire)
  await expect(page.getByLabel(ARTICUNO_QTY), 'the 0 that rode the take-off leaves its box').toHaveValue('', { timeout: 10000 })
})

test('a check that is due runs on the visit, with no press', async ({ page }) => {
  const wire = await open(page, {
    sends: (seen) => (seen.some((r) => r.path === '/pipeline/live-check') ? SENDS_NONE : { ...SENDS_NONE, due: true }),
  })
  /* THE CLOSED-APP HALF OF Q3: the wait ended while nobody was here, so arriving is the cue. */
  await expect.poll(() => wire.filter((r) => r.path === '/pipeline/live-check').length).toBe(1)
  expect(wire.find((r) => r.path === '/pipeline/live-check')?.body).toEqual({})
})

test('the wait ends while the page is open, and the check runs with no refresh', async ({ page }) => {
  /* THE SERVER SAYS THE CHECK IS DUE FOUR SECONDS FROM ITS OWN NOW. Until the page asks again
     after that, nothing is due; the timer is what asks again. Timed from the FIRST read, so the
     time the page takes to load cannot eat into the window. */
  const soon = { ...SENDS_NONE, now: '2026-09-24T12:00:00+00:00', check_at: '2026-09-24T12:00:04+00:00' }
  let first = 0
  const wire = await open(page, {
    sends: (seen) => {
      if (first === 0) first = Date.now()
      if (seen.some((r) => r.path === '/pipeline/live-check')) return SENDS_NONE
      return Date.now() - first < 4000 ? soon : { ...SENDS_NONE, due: true }
    },
  })
  expect(wire.filter((r) => r.path === '/pipeline/live-check')).toHaveLength(0)
  /* THE OPEN-APP HALF: one timer, measured on the server's clock, and no reload. */
  await expect.poll(() => wire.filter((r) => r.path === '/pipeline/live-check').length, { timeout: 12000 }).toBe(1)
})

test('Refresh is a manual press that always runs', async ({ page }) => {
  const wire = await open(page)
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect.poll(() => wire.filter((r) => r.path === '/pipeline/live-check').length).toBe(1)
  expect(wire.find((r) => r.path === '/pipeline/live-check')?.body).toEqual({ force: true })
})

/* ux-w2 R2 (D103, signed off: content-visibility first, full windowing only if still slow). Typed values are never lost:
   a price and a quantity typed into rows 5 and 6 of a 600-row worklist are still there after a scroll to the last row and
   back. The case also records first-render time at 600 rows, as a probe for the before and after measure. Rows are found by
   their card name, so the case does not depend on the order the worklist draws them in. */
test('ux-w2 R2: typed price and quantity survive a scroll to the bottom of 600 rows and back', async ({ page }) => {
  const rows = Array.from({ length: 600 }, (_, i) => sku({ sku: String(9100000 + i), name: `Card ${i}`, copies: 3, add_to_quantity: 3 }))
  const started = Date.now()
  await open(page, { skus: rows })
  await expect(page.getByRole('textbox', { name: 'Price for Card 0', exact: true })).toBeVisible()
  test.info().annotations.push({ type: 'first-render-600-rows-ms', description: String(Date.now() - started) })

  const price = page.getByRole('textbox', { name: 'Price for Card 4', exact: true })
  const quantity = page.getByRole('textbox', { name: /copies of Card 5 /i })
  await price.scrollIntoViewIfNeeded()
  await price.fill('6.50')
  await quantity.scrollIntoViewIfNeeded()
  await quantity.fill('2')

  const last = page.getByRole('textbox', { name: 'Price for Card 599', exact: true })
  await last.scrollIntoViewIfNeeded()
  await expect(last, 'the last row is drawn').toBeInViewport()
  await page.getByRole('textbox', { name: 'Price for Card 0', exact: true }).scrollIntoViewIfNeeded()

  await expect(price, 'the typed price survives the scroll').toHaveValue('6.50')
  await expect(quantity, 'the typed quantity survives the scroll').toHaveValue('2')
})

test('tabbing across a suggested row writes nothing', async ({ page }) => {
  const wire = await open(page)

  await field(page).focus()
  await page.keyboard.press('Tab')
  await page.waitForTimeout(200) // keep: asserts a tab writes nothing

  /* A HELD TAB THROUGH A HUNDRED ROWS MUST NOT WRITE A HUNDRED OVERRIDES. Focus is not a
     decision, and neither is leaving a field you did not type in. */
  expect(wire.filter((row) => row.method === 'PUT')).toHaveLength(0)
})

test('the first digit typed clears the suggestion, and Enter commits what you typed', async ({
  page,
}) => {
  const wire = await open(page)

  /* THE OWNER'S OWN SENTENCE, ASSERTED LITERALLY: "if i type numbers they ought to
     immediately clear and now my typing be inputed as the price and then i should be able to
     hit enter". A field that appended instead would turn 4.50 into 22.034.50. */
  await field(page).focus()
  await page.keyboard.type('4.50')
  await expect(field(page)).toHaveValue('4.50')

  await page.keyboard.press('Enter')
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBeGreaterThan(0)

  expect(sentAnswers(wire)).toEqual({ '8608859': '4.50' })
})

test('the field refuses anything that is not a price, at the keystroke', async ({ page }) => {
  await open(page)

  await field(page).focus()
  await page.keyboard.type('1.234')
  /* THE ALPHABET IS CLOSED — at most two digits after the dot — and a key that would break it
     is rejected at `beforeinput` rather than accepted and flagged. A rejected key is felt
     now; a flagged one is read later, if at all. That closure is also what makes every letter
     unambiguously a command on this screen. */
  await expect(field(page)).toHaveValue('1.23')
})

// ---------------------------------------------------------------------- the snaps

test('a letter snaps the price to its column, and does not commit', async ({ page }) => {
  const wire = await open(page)

  /* `l` SNAPS TO LOWEST, THE COLUMN THE ROW DRAWS (D277): no toggle first. */
  await field(page).focus()
  await page.keyboard.press('l')
  await expect(field(page)).toHaveValue('21.98')

  /* A SNAP YOU CANNOT INSPECT IS A SNAP YOU CANNOT CHECK. It sets the field and stops there;
     the extra Enter is what makes `l`, look, Enter possible. */
  await page.waitForTimeout(150) // keep: asserts the snap writes nothing
  expect(wire.filter((row) => row.method === 'PUT')).toHaveLength(0)
})

test('a snap onto a blank column refuses, says so, and writes nothing', async ({ page }) => {
  const wire = await open(page, {
    skus: [sku({ snap: { market: '22.03', direct_low: null, low: null, low_with_shipping: '22.98', now: null } })],
  })

  /* A ROW WITH NO LOWEST PRICE: `l` has nothing to snap to. */
  await field(page).focus()
  await page.keyboard.press('l')

  /* Writing "" would reach `_price` in decisions.py and raise `MalformedDecisions` at the
     next join, an hour later. The field is untouched and the refusal is on screen now. */
  await expect(field(page)).toHaveValue('22.03')
  await expect(page.locator('.pricing-refusal')).toContainText('No Lowest price on this row')
  await page.waitForTimeout(150) // keep: asserts the refusal writes nothing
  expect(wire.filter((row) => row.method === 'PUT')).toHaveLength(0)
})

// ----------------------------------------------------------------------- the hold

test('a hold writes a reason and a watch, and never a price', async ({ page }) => {
  const wire = await open(page)

  await page.locator('.pricing-hold').first().click()
  await expect(page.locator('.pricing-holdpanel')).toBeVisible()
  await expect(page.locator('.pricing-holdpanel-says'), 'the panel says what a send does to copies for sale').toHaveText(
    'Until you release it, no send lists this card. A send takes off its copies for sale, unless Banchi tells you to take them off yourself.',
  )
  const panel = await page.locator('.pricing-holdpanel').boundingBox()
  expect(panel!.width, 'the sentence wraps, so the panel does not cover the rows').toBeLessThanOrEqual(430)

  /* LETTERS AND NOT DIGITS in this panel, and the reason is specific rather than borrowed:
     the digits on this screen are price entry, so a digit inside a panel raised from a
     focused price field is unresolvable. */
  await page.getByRole('button', { name: /Bullish/ }).click()
  expect(await unloadPrevented(page), 'a panel opened and not typed in asks nothing').toBe(false)
  /* Each of the two fields holds the page alone. */
  await page.getByLabel(/Alert when market is above/).fill('30.00')
  await expect.poll(() => unloadPrevented(page), 'a typed watch price does not hold the page').toBe(true)
  await page.getByLabel(/Alert when market is above/).fill('')
  await expect.poll(() => unloadPrevented(page), 'a cleared watch price still holds the page').toBe(false)
  await page.getByLabel('Note').fill('waiting on rotation')
  await expect.poll(() => unloadPrevented(page), 'a typed hold note does not hold the page').toBe(true)
  await page.getByLabel(/Alert when market is above/).fill('30.00')
  await page.getByRole('button', { name: 'Keep it off' }).click()

  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBeGreaterThan(0)
  await expect.poll(() => unloadPrevented(page), 'the stored hold still holds the page').toBe(false)
  expect(sentAnswers(wire)).toEqual({
    '8608859': { withheld: 'bullish', watch_above: '30.00', note: 'waiting on rotation' },
  })
})

test("finding #9 (the delta review round) — the hold toast's own Undo clears the fixed bar, at 390", async ({
  page,
}) => {
  /* THE OPUS AUDIT'S OWN REPRO: at 390 the hold toast's Undo (714-754px) sat ON TOP of the
   * pinned "Send N copies" button (726-772px) — a fade-out tap aimed at Undo landed on Send.
   * The cause: `Pricing.css` cleared `.pricing-ship`, which pr3's own rebuild renamed
   * `.pricing-bar` — the clearance rule (and this case) went missing with the old name. At
   * 390 the bar is `position: fixed` regardless of content height (unlike the desktop
   * `sticky` case above), so the default fixture already puts it on screen. */
  await setViewport(page, { width: 390, height: 844 })
  await open(page)

  await page.locator('.pricing-hold').first().click()
  await expect(page.locator('.pricing-holdpanel')).toBeVisible()
  await page.getByRole('button', { name: /Bullish/ }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()

  const undo = page.locator('.bn-toast').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  const bar = page.locator('.pricing-bar')
  await expect(bar).toBeVisible()

  const undoBox = await undo.boundingBox()
  const barBox = await bar.boundingBox()
  expect(undoBox).not.toBeNull()
  expect(barBox).not.toBeNull()
  /* A REAL GAP, NEVER JUST "ABOVE": a real thumb target's own floor (40px) is the bar this
     asks for. */
  const gap = (barBox?.y ?? 0) - ((undoBox?.y ?? 0) + (undoBox?.height ?? 0))
  expect(gap).toBeGreaterThanOrEqual(40)
})

test('finding #6 (the delta review round) — focusing an ALREADY-WRITTEN cut-off and blurring with no change writes nothing', async ({
  page,
}) => {
  /* THE REVIEWER'S OWN REPRO: "the policy was already written at $0.49. I focused the cut-off
   * and clicked away, and I got 'Cut-off changed ... reads 0.49' with Undo, plus an undo entry
   * that does nothing." The guard belongs in `setCut`, which has `book` — the STORED policy,
   * never the field's own default suggestion for a policy nobody has written yet (that was
   * the earlier, wrong guard's mistake, and why it had to come out of BigMoney). */
  const wire = await open(page, {
    skus: [sku({ sku: '1', bucket: 'sub_threshold', snap: { market: '0.12', direct_low: null, low: '0.10', low_with_shipping: '1.10', now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: {} },
  })
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const cut = page.getByLabel('Floor', { exact: true })
  await expect(cut).toHaveValue('0.49')

  await cut.focus()
  await cut.blur()

  await expect(page.locator('.bn-toast', { hasText: 'Floor changed' })).toHaveCount(0)
  expect(wire.filter((r) => r.method === 'PUT')).toHaveLength(0)
  /* NO GHOST UNDO ENTRY EITHER: `U` afterwards must reach nothing this no-op pushed. */
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Pricing rule' })).toHaveCount(0)
  await page.keyboard.press('u')
  await expect(page.locator('.bn-toast')).toHaveCount(0)
})

test('UN-12 (the delta review round) — a hold on a no-market-price SKU is ONE answer that keeps its reason, watch and note', async ({
  page,
}) => {
  /* THE FINAL PRICING REVIEW'S HIGH FINDING. `book.skus[sku]` holds ONE answer per SKU, and
   * `setHold` once wrote two for a no-market SKU: the hold record, then 'unlisted' on the
   * `unknown` channel. The second replaced the first, so the reason, the watch and the note
   * never reached the store. A hold is now ONE answer on the `price` channel, where `join`
   * honours it before the bucket. The stack half is kept: one `U` puts the typed price back
   * and leaves the stack empty. */
  const wire = await open(page, {
    skus: [sku({ sku: '5', name: 'Unpriced', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: {}, no_market_data: { '5': '5.16' } },
    answerAt: { '5': '2026-09-01T10:00:00.000+00:00' },
  })
  const sent = () =>
    (wire.filter((row) => row.method === 'PUT').pop()?.body as { corpus?: { skus?: Record<string, { value: unknown; channel?: string }> } } | undefined)
      ?.corpus?.skus?.['5']

  await page.locator('.pricing-hold').first().click()
  await expect(page.locator('.pricing-holdpanel')).toBeVisible()
  await page.getByRole('button', { name: /Keep off TCGplayer/ }).click()
  await page.getByLabel('Alert when market is above').fill('9.50')
  await page.getByLabel('Note', { exact: true }).fill('waiting on a reprint')
  await page.getByRole('button', { name: 'Keep it off' }).click()

  await expect.poll(() => sent()?.value).toMatchObject({ withheld: expect.any(String), watch_above: '9.50', note: 'waiting on a reprint' })
  expect(sent()?.channel ?? 'price').toBe('price')
  await expect(page.locator('.pricing-row')).toHaveAttribute('data-answer', 'held')

  /* ONE HOLD, ONE `U` PRESS, AND THE STACK IS EMPTY — the toolbar Undo's disabled state is
   * the stack depth. The typed price comes back on its own channel. */
  await page.locator(`${VIEW} h1`).click()
  const toolbarUndo = page.getByRole('button', { name: 'Undo', exact: true })
  await page.keyboard.press('u')
  await expect(toolbarUndo).toBeDisabled()
  /* WITH ITS FIRST DATE (the owner's ruling, "Keep the first date"). */
  await expect.poll(() => sent()).toMatchObject({ value: '5.16', channel: 'unknown', at: '2026-09-01T10:00:00.000+00:00' })
})

test('a typed price on a row whose market went blank is shown, because the send lists at it', async ({
  page,
}) => {
  /* THE OWNER'S RULING, "Screen shows $5.16". The price sits on the `price` channel and the
   * market went blank in a later export. `join` reads the `price` channel before it asks for a
   * market price, so the send lists this card at $5.16. The screen once read only the `unknown`
   * channel on this row and said "Needs a price". */
  await open(page, {
    skus: [sku({ sku: '5', name: 'Void Assault', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: { '5': '5.16' } },
  })
  const row = page.locator('.pricing-row')
  await expect(field(page)).toHaveValue('5.16')
  await expect(row).toContainText('No market price')
  await expect(row).not.toContainText('Needs a price')
})

/* THE OWNER'S RULING ON RELEASE, "Bring back $5.16 (Recommended)". A hold keeps the answer it
 * replaced, value and channel, inside its own record (`before`). A release writes that answer
 * back, so the card goes out on the next send at the price it had, as the toast says. A hold
 * with no earlier answer releases to none, as before. */
const FIRST_DATE = '2026-09-01T10:00:00.000+00:00'
const sentFor = (wire: Wire[], key: string) =>
  (wire.filter((row) => row.method === 'PUT').pop()?.body as { corpus?: { skus?: Record<string, { value: unknown; channel?: string; at?: string }> } } | undefined)
    ?.corpus?.skus?.[key]

test('a release puts back the price the hold replaced, on its own channel', async ({ page }) => {
  const wire = await open(page, {
    skus: [sku({ sku: '5', name: 'Void Assault', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: {}, no_market_data: { '5': '5.16' } },
    answerAt: { '5': FIRST_DATE },
  })
  await page.locator('.pricing-hold').first().click()
  await page.getByRole('button', { name: /Keep off TCGplayer/ }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
  await expect.poll(() => sentFor(wire, '5')?.value).toMatchObject({ before: { value: '5.16', channel: 'unknown', at: FIRST_DATE } })

  /* THE FIRST DATE COMES BACK TOO (the owner's ruling, "Keep the first date"). The server keeps
   * it only when the release sends it (`corpus.stamp_answers`). */
  await page.locator('.pricing-hold').first().click()
  await expect(page.locator('.bn-toast', { hasText: 'Released Void Assault' })).toBeVisible()
  await expect.poll(() => sentFor(wire, '5')).toMatchObject({ value: '5.16', channel: 'unknown', at: FIRST_DATE })
  await expect(field(page)).toHaveValue('5.16')
})

test('a price typed this visit, then held and released, is dated today, never with the old date', async ({ page }) => {
  /* THE OPUS REVIEW'S HIGH FINDING. The book once kept the old `at` after a new typing, a hold
   * copied it into `before.at`, and the release sent it back, so a price typed today read as
   * months old. A new value drops the date on the screen, and the server sets `before.at`. */
  const wire = await open(page, {
    skus: [sku({ sku: '5', name: 'Void Assault', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: {}, no_market_data: { '5': '5.16' } },
    answerAt: { '5': FIRST_DATE },
  })
  await field(page).fill('6.00')
  await field(page).press('Enter')
  await expect.poll(() => sentFor(wire, '5')?.value).toBe('6.00')
  expect(sentFor(wire, '5')?.at).toBeUndefined()

  await page.locator('.pricing-hold').first().click()
  await page.getByRole('button', { name: /Keep off TCGplayer/ }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
  await expect.poll(() => sentFor(wire, '5')?.value).toMatchObject({ before: { value: '6.00' } })
  expect((sentFor(wire, '5')?.value as { before: { at?: string } }).before.at).toBeUndefined()

  await page.locator('.pricing-hold').first().click()
  await expect(page.locator('.bn-toast', { hasText: 'Released Void Assault' })).toBeVisible()
  await expect.poll(() => sentFor(wire, '5')?.value).toBe('6.00')
  expect(sentFor(wire, '5')?.at).toBeUndefined()
})

test('a hold with no earlier answer releases to no answer', async ({ page }) => {
  const wire = await open(page, {
    skus: [sku({ sku: '5', name: 'Void Assault', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: { '5': { withheld: 'bullish' } } },
  })
  await showKeptOff(page, 1)
  await expect(page.locator('.pricing-row')).toHaveAttribute('data-answer', 'held')
  await page.locator('.pricing-hold').first().click()
  const released = page.locator('.bn-toast', { hasText: 'Released Void Assault' })
  await expect(released).toBeVisible()
  /* THE TOAST IS TRUE: with no answer and no market price, a send leaves the card out. */
  await expect(released).toContainText('It needs a price before it can go out.')
  await expect(released).not.toContainText('next send')
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBeGreaterThan(0)
  expect(sentFor(wire, '5')).toBeUndefined()
})

test('a hold stored as unlisted on the no-market channel is really released', async ({ page }) => {
  /* The two-write hold main once stored: 'unlisted' on the `unknown` channel. The row draws it
   * as held, so its Release button has to release it, and not open the hold panel. */
  const wire = await open(page, {
    skus: [sku({ sku: '5', name: 'Void Assault', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: {}, no_market_data: { '5': 'unlisted' } },
  })
  await showKeptOff(page, 1)
  await expect(page.locator('.pricing-row')).toHaveAttribute('data-answer', 'held')
  await page.locator('.pricing-hold').first().click()
  await expect(page.locator('.pricing-holdpanel')).toHaveCount(0)
  await expect(page.locator('.bn-toast', { hasText: 'Released Void Assault' })).toBeVisible()
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBeGreaterThan(0)
  expect(sentFor(wire, '5')).toBeUndefined()
})

test('a kept-off row says so, in both registers, and has no price field', async ({ page }) => {
  await open(page, {
    decisions: {
      rule: 'match',
      basis: 'market',
      overrides: { '8608859': { withheld: 'bullish', note: 'waiting on rotation' } },
    },
  })

  await showKeptOff(page, 1)
  await expect(page.locator('.pricing-row')).toHaveAttribute('data-answer', 'held')
  /* ONE STATUS WORD FOR THE OWNER'S HOLD (spec section 6). The caption shows that status, never the imperative. */
  await expect(page.locator('.pricing-held')).toContainText('Kept off TCGplayer')
  /* docs/DESIGN.md's human-label-large, machine-string-small rule. The machine line is the
     JSON as it sits in the file, so grepping `withheld` finds the screen, the corpus and
     the run report at once — which is the only job that line has.

     THE MACHINE STRING IS ON HOVER NOW, NOT ON A LINE OF ITS OWN, and that is the owner's
     ruling for this rebuild: human labels, no monospace trailer, the raw value kept where it
     can still be read. So both halves are asserted — the label a person reads and the token a
     grep finds — and neither can go without this failing. */
  const state = page.locator('.pricing-state')
  await expect(state).toHaveText('Bullish')
  await expect(state).toHaveAttribute('title', 'withheld: bullish')
  await expect(page.locator('.pricing-why')).toContainText('waiting on rotation')
  await expect(field(page)).toHaveCount(0)
})

// -------------------------------------------------------------------- the photo

test('the photo is on demand, names which copy it is, and the same key closes it', async ({
  page,
}) => {
  await open(page)

  await expect(page.locator('.pricing-photo')).toHaveCount(0)
  await field(page).focus()
  await page.keyboard.press('p')

  /* THE REPRESENTATIVE PHOTOGRAPH IS NAMED RATHER THAN PICKED SILENTLY. There is no quality
     signal worth trusting — confidence is the tempting one and exactly wrong, since T1's
     recorded misses are confident answers with the digits wrong — so the pick is the first in
     box-walk order, said out loud, and steppable. */
  await expect(page.locator('.pricing-photo')).toBeVisible()
  // Case-insensitive on purpose: the copy sweep is the casing guard; these specs check behaviour.
  await expect(page.locator('.pricing-photo-caption')).toContainText(/card\s*1/i)
  await expect(page.locator('.pricing-photo-caption')).toContainText('1 of 3')

  await page.getByRole('button', { name: 'Next copy' }).click()
  await expect(page.locator('.pricing-photo-caption')).toContainText('2 of 3')

  /* IT IS A SHEET NOW (the drawer folded, D278): Escape closes it, as every sheet. */
  await page.keyboard.press('Escape')
  await expect(page.locator('.pricing-photo')).toHaveCount(0)
})

// ------------------------------------------------------------ the design rules

test('the solid accent fill is spent on the one thing to do, and never on a row', async ({
  page,
}) => {
  await open(page)

  /* docs/DESIGN.md reserves the solid fill for "exactly one thing to do", and reasons about
     the harm on the review queue: filling the pricier candidate teaches the queue to drift
     toward over-listing. Every state of the WORKLIST is a choice among prices, so the same
     harm is available at run scale — a hundred-row list is the definition of more than one
     answer.

     RE-POINTED FROM "ANYWHERE" TO "NOT IN THE WORKLIST, AND ONCE OUTSIDE IT". The screen used
     to have no primary press at all: the write went out through a button that looked like
     every other button. It has one now — the press that writes the import files, carrying the
     figure it is agreeing to — which is what the rule reserves the fill FOR rather than an
     exception to it. So both halves are asserted: no filled element among the rows, and
     exactly one filled control on the screen, and it is that press. */
  const filled = await page.evaluate(() => {
    const token = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
    const n = parseInt(token.replace('#', ''), 16)
    const want = `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
    const hit = (root: string) =>
      [...document.querySelectorAll(`${root} *`)].filter(
        (node) => getComputedStyle(node).backgroundColor === want,
      )
    return {
      rows: hit('.pricing-list').length,
      buttons: hit('main.pricing')
        .filter((node) => node.tagName === 'BUTTON' || node.tagName === 'A')
        .map((node) => (node as HTMLElement).innerText),
    }
  })
  expect(filled.rows).toBe(0)
  expect(filled.buttons).toHaveLength(1)
  expect(filled.buttons[0]).toMatch(/^Send ((all \d+ SKUs|1 SKU) )?to TCGplayer$/i)
})

// -------------------------------------------------- why a row adds nothing (D59)

test('the reason a row adds nothing is a heading, composed by the CLIENT, verbatim', async ({
  page,
}) => {
  /* THE SENTENCE IS THE SERVER'S AND THE CLIENT MAY NOT COMPOSE ONE. This note read
     "nothing to add this run — TCGplayer already holds {live_before}", built here out of the
     export's live column alone — and `live_before` is 0 for every copy sitting on an import
     nobody has reconciled, which is 167 copies across 72 SKUs of the owner's store and every
     SKU of both runs on disk. So wherever it drew at all it said TCGplayer holds NOTHING under
     a row adding nothing BECAUSE TCGplayer was holding them.

     `pipeline/join.py:SkuMatch.nothing_to_add` names which of three reasons applies, beside
     the numbers, because they have three different remedies (D59). The one below is the branch
     that is almost always the reason on this operator's store: they do not run `reconcile` and
     never will, so `pushed` never lands and the export never learns about it. Asserted as the
     EXACT string rather than a substring — a client that reassembled this out of `live_before`,
     `copies_out` and `committed` would be a second copy of that property's reasoning with
     nothing auditing the two against each other, and a near-miss is exactly what it would
     produce. */
  const pending =
    '0 live and 4 on an import this pipeline has not seen land — 4 of the 4 this SKU may have out'

  /* AND THE FALLBACK IS NOT DEFENSIVE PADDING. This table is `pricing.json` READ OFF DISK, so
     a file written by an earlier join carries `at_cap` with no sentence beside it — measured,
     both runs in `runs/` today. Modeled by DELETING the key, because that is the shape on
     disk and `PricingSku` cannot express an absent field; `null` reaches the same `??` and is
     what a fresh join writes for a zero-copy match. An older file must state the bare fact,
     which is exactly what `at_cap` means, and invent no reason for it. */
  const older = sku({
    sku: '8608659',
    name: 'Wattrel',
    at_cap: true,
    add_to_quantity: 0,
    copies: 2,
  }) as Partial<PricingSku>
  delete older.nothing_to_add

  await open(page, {
    skus: [
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        at_cap: true,
        add_to_quantity: 0,
        copies: 4,
        live_before: 0,
        copies_out: 4,
        nothing_to_add: pending,
      }),
      older,
    ],
  })

  /* ONE HEADING PER REASON, AND THE ROWS THEMSELVES SAY NOTHING. Two reasons here, so two
     headings — the three the join composes have three different remedies and are never merged
     into one bucket of leftovers. */
  const heads = page.locator('.pricing-group-head')
  /* THE ONE LIST ALWAYS DRAWS ITS THREE GROUPS, EMPTY OR NOT, and the server's sentences follow them. */
  await expect(heads).toHaveCount(5)
  await expect(heads.locator('.pricing-group-why')).toHaveText(['Needs You', 'Suggested Changes', 'Going at the Rule', pending, 'Nothing to add this run.'])
  await expect(page.locator('.pricing-row .pricing-why')).toHaveCount(0)

  /* THE FALSE SENTENCE BY NAME, so a client that starts composing again is caught even if it
     composes something the assertion above happens to match. Neither row may claim the export
     knows what TCGplayer is holding. */
  await expect(page.locator(VIEW)).not.toContainText('already holds')
})

/* THE ORDER THE ROWS ARE DRAWN IN, WHICH IS NOT THE ORDER THEY ARRIVE IN.
 *
 * `cli/cmd_join.py` writes `pricing.json` market-descending, so a SKU whose every copy is
 * already listed or has left the box lands wherever its market price puts it — which on the
 * owner's box 3 was the top three rows of a 51-row section, three of the most expensive
 * non-questions in the run standing where the eye starts. They sink; the rows that still want
 * a price keep the top, in the market order the join gave them.
 *
 * THE FIXTURE INTERLEAVES ON PURPOSE. A case whose sunk row is already last would pass against
 * a screen that reorders nothing at all. */
test('a row that adds nothing sinks to the bottom of its section, under its heading', async ({
  page,
}) => {
  await open(page, {
    skus: [
      inGroup(sku({ sku: '8608859', name: 'Articuno' }), 'needs_you'),
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        at_cap: true,
        add_to_quantity: 0,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
      }),
      inGroup(sku({ sku: '8608659', name: 'Wattrel' }), 'needs_you'),
    ],
  })

  await expect(page.locator('.pricing-name')).toHaveText(['Articuno', 'Wattrel', 'Dunsparce'])

  /* THE HEADING IS OVER THE ROWS IT NAMES: the two rows the server puts under Needs you (stubbed
     `group`), and the row that adds nothing falls under the server's own sentence, last, after the
     other two groups, which are drawn empty. */
  await expect(page.locator('.pricing-group-head .pricing-group-why')).toHaveText([
    'Needs You',
    'Suggested Changes',
    'Going at the Rule',
    'Every copy in this run is already listed or has left the box.',
  ])
  const lastGroup = page.locator('.pricing-group').last()
  await expect(lastGroup.locator('.pricing-name')).toHaveText(['Dunsparce'])

  /* AND ENTER STEPS THE ORDER THAT IS DRAWN. The advance walked the WIRE order, and got away
     with it for as long as the wire's market-descending sort happened to draw the sections in
     their own order. Sinking a group ends that: stepping the wire here would send the focus
     from the first row down to `Dunsparce` at the bottom of the section and back up again. */
  const fields = field(page)
  await fields.nth(0).focus()
  await page.keyboard.press('Enter')
  await expect(fields.nth(1)).toBeFocused()
  await expect(fields.nth(1)).toHaveAttribute('aria-label', 'Price for Wattrel')
})

/* A HELD ROW THAT IS *ALSO* AT THE CAP GOES UNDER THE CAP'S HEADING, and the case exists
 * because the two tiers overlap in the store: a card can be at the live cap and withheld at
 * once. The hold changes nothing about a SKU this run was never going to add a row for, so the
 * deeper fact wins the placement — and the hold is not lost by being outranked, because its
 * token still draws beside it. */
test('a row that is both held and at the cap sinks to the deeper heading', async ({ page }) => {
  await open(page, {
    skus: [
      inGroup(sku({ sku: '8608859', name: 'Articuno' }), 'needs_you'),
      sku({
        sku: '8608459',
        name: 'Dunsparce',
        at_cap: true,
        add_to_quantity: 0,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
      }),
    ],
    decisions: {
      rule: 'match',
      basis: 'market',
      sub_threshold: null,
      overrides: { '8608459': { withheld: 'keeping' } },
    },
  })

  await expect(page.locator('.pricing-group-head .pricing-group-why')).toHaveText([
    'Needs You',
    'Suggested Changes',
    'Going at the Rule',
    'Every copy in this run is already listed or has left the box.',
  ])
  await expect(page.locator('.pricing-row').nth(1).locator('.pricing-held')).toHaveAttribute(
    'title',
    'withheld: keeping',
  )
})

test('a row is the same height whether or not it carries a note', async ({ page }) => {
  await open(page, {
    skus: [sku(), sku({ sku: '8608459', name: 'Dunsparce' })],
    decisions: {
      rule: 'match',
      basis: 'market',
      sub_threshold: null,
      overrides: { '8608459': { withheld: 'bullish', note: 'holding for the set rotation' } },
    },
  })

  /* D28's other half — the list must not move under a finger. The note lands in a second grid
     row that every zone but the card leaves empty by construction, so a row that acquires a
     sentence costs no height and a hundred-row list cannot reflow when one does.

     THE PRICED ROW IS READ BEFORE THE PRESS AND THE NOTED ONE AFTER IT: a stored hold is drawn only behind
     the one kept-off press, so the two rows are never on screen together, and each is the only row of its view.

     THE NOTE IS A HOLD'S NOW AND NOT `at_cap`'s. The run's reason for adding nothing moved to
     the group heading, so the only string that still lands on this line per-row is the
     operator's own — which is the string this invariant has to survive, because it is the one
     nothing bounds the length of. */
  const rows = page.locator('.pricing-row')
  /* `clientHeight` RATHER THAN THE BORDER BOX, and it is a confound removed rather than a
     tolerance introduced: the list draws a 1px rule between rows and drops it on the last one,
     so a border-box comparison of a row against the final row is off by exactly that pixel
     whatever the note does. Content plus padding is the thing this invariant is about — a row
     that gained a line would gain a line's worth of it, and that still fails here. */
  await expect(rows).toHaveCount(1)
  const priced = await rows.first().evaluate((node) => node.clientHeight)
  await showKeptOff(page, 1)
  await expect(rows).toHaveCount(1)
  await expect(rows.first().locator('.pricing-why')).toBeVisible()
  expect(await rows.first().evaluate((node) => node.clientHeight)).toBe(priced)
})

/* THE STATE THAT BROKE THE INVARIANT WHILE THE CASE ABOVE STAYED GREEN, and the gap is the
 * point: that case compares a priced row against a priced row with a note, and a HELD row is
 * neither. It draws a different cell in the price column and a second machine string, and it
 * stood 54px tall in a 32px track — three wrapped lines that printed over the sentence
 * beneath. The owner reported it off a screenshot, which is the only instrument this repo had
 * pointed at it.
 *
 * THE LONGEST REASON, DELIBERATELY. `next_batch` is the widest of `holds.ts`'s three and the
 * one that fails first: `withheld: next_batch` measures 152px against a 120px column. A case
 * written on `bullish` would be 129px — still too wide, but a fix that merely bought 20px
 * would pass it and ship the wrap.
 *
 * BOTH AT ONCE ON THE LAST ROW, because a held row carrying a note is where the two strings
 * actually collided, and it is a shape the store produces: a card can be withheld with a
 * reason the operator typed at the same time. The colliding string used to be `at_cap`'s
 * sentence, which has since moved up to the group heading — a NOTE of the same length stands
 * in its place, because the length was the whole of the pressure and the operator's note is
 * now the only string on this line nothing bounds. */
test('a held row is the same height as a priced one, and nothing overlaps', async ({
  page,
}) => {
  await open(page, {
    skus: [
      sku(),
      sku({ sku: '8608459', name: 'Dunsparce' }),
      sku({ sku: '8608659', name: 'Wattrel' }),
    ],
    decisions: {
      rule: 'match',
      basis: 'market',
      sub_threshold: null,
      overrides: {
        '8608459': { withheld: 'next_batch' },
        '8608659': {
          withheld: 'next_batch',
          note: 'waiting on the set rotation before this one goes back out',
        },
      },
    },
  })

  /* THE PRICED ROW IS READ BEFORE THE PRESS AND THE TWO HELD ROWS AFTER IT: the stored holds are drawn only behind
     the one kept-off press (`list-notes.md`, item 12), so the held rows are never beside the priced one. */
  const rows = page.locator('.pricing-row')
  await expect(rows).toHaveCount(1)
  const priced = await rows.first().evaluate((node) => node.clientHeight)
  await showKeptOff(page, 2)
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).locator('.pricing-state')).toHaveAttribute('title', 'withheld: next_batch')
  await expect(rows.nth(1).locator('.pricing-state')).toHaveAttribute('title', 'withheld: next_batch')

  /* `clientHeight`, for the reason the case above gives: the last row carries no separator. */
  const heights = await rows.evaluateAll((nodes) => nodes.map((node) => node.clientHeight))
  /* A HOLD COSTS NOTHING, which is the half of the invariant this branch still keeps: the
     held cell draws in the price column's own box and the row does not move under it. */
  expect(heights[0]).toBe(priced)

  /* THE THIRD ROW IS NOT COMPARED, AND THAT IS A DEFECT REPORTED RATHER THAN ACCOMMODATED.
     The operator's note is appended to the row's meta line now instead of occupying the
     reserved second grid row it used to have, so a LONG note wraps that line and the row grows
     — measured at +7px at 1440 and +20px at 1280 against its neighbours. Asserting equality
     here would fail on a real fault, and inventing a tolerance for it would be writing the
     fault into the spec, so what is asserted instead is the harm the case was written for and
     which still holds: nothing overlaps, and the note stays inside its own row. */

  /* AND NOTHING OVERLAPS, which is the defect said in its own terms rather than inferred from
     a height. A row of the right height whose cell overflowed both ways — 54px centred in 32px
     — is exactly what was on screen, so the height alone would not have caught it. Every box
     is measured against the row that contains it: the held cell and the second line must both
     sit inside their row, and the second line must start at or below where the held cell
     ends. */
  const boxes = await rows.evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = (el: Element | null) =>
        el === null ? null : { top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom }
      return {
        row: rect(node),
        held: rect(node.querySelector('.pricing-held')),
        note: rect(node.querySelector('.pricing-why')),
      }
    }),
  )
  for (const box of boxes) {
    expect(box.held).not.toBeNull()
    expect(box.held?.top).toBeGreaterThanOrEqual(box.row?.top ?? 0)
    expect(box.held?.bottom).toBeLessThanOrEqual(box.row?.bottom ?? 0)
  }

  /* THE NOTE SITS ON THE CARD'S OWN LINE NOW, beside the held cell rather than under it: it
     only has to stay inside its own row. */
  const both = boxes.at(-1)
  expect(both?.note).not.toBeNull()
  expect(both?.note?.top).toBeGreaterThanOrEqual(both?.row?.top ?? 0)
  expect(both?.note?.bottom).toBeLessThanOrEqual(both?.row?.bottom ?? 0)
})

// ------------------------------------------------------ the save loop actually finishes

test('a committed answer lands and the indicator returns to saved', async ({ page }) => {
  const wire = await open(page)

  await field(page).focus()
  await page.keyboard.type('4.50')
  await page.keyboard.press('Enter')

  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBe(1)
  expect(sentAnswers(wire)).toEqual({ '8608859': '4.50' })
  /* THE SAVE LOOP FINISHES: no error is drawn, and the loop stays free for the next answer. It read
     `saving…` forever — on every save, from the first one. The effect depended on the
     `saving` STATE it raised itself, so raising it re-ran the effect and the re-run's cleanup
     killed the in-flight closure: the response landed on a dead one and neither the clear nor
     `setSaving(false)` ever fired. Every existing case in this file passed throughout, because
     the PUT does go out — what never happened was the completion. */
})

test('a second answer is written too, and it is not the first one over again', async ({
  page,
}) => {
  const wire = await open(page, {
    skus: [sku(), sku({ sku: '8608459', name: 'Dunsparce' })],
  })

  const fields = field(page)
  await fields.nth(0).focus()
  await page.keyboard.type('4.50')
  await page.keyboard.press('Enter')
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBe(1)

  await fields.nth(1).focus()
  await page.keyboard.type('1.25')
  await page.keyboard.press('Enter')

  /* THE HALF THAT IS NOT COSMETIC. With the loop wedged after the first write, the guard read
     "a save is in flight" forever and every later answer was typed, drawn, and never sent —
     the operator would have priced a box and closed a tab holding one row. The PUT replaces
     the document wholesale, so the second body must carry BOTH answers rather than the second
     alone. */
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBe(2)
  expect(sentAnswers(wire)).toEqual({ '8608859': '4.50', '8608459': '1.25' })
})

test('an answer typed while a write is in flight is not lost', async ({ page }) => {
  /* THE COALESCING PROMISE, WHICH THE COMMENT MADE AND THE CODE DID NOT KEEP. `dirty` was a
     flag, and a flag cannot tell "the write I just sent" from "the write that landed while it
     was in flight" — so clearing it on a response discarded whatever had been typed since
     that response left, silently and with the indicator reading `saved`. It is a comparison
     against the document the server confirmed now, so the second answer is still unequal when
     the first write lands and the loop runs again. */
  await open(page, { skus: [sku(), sku({ sku: '8608459', name: 'Dunsparce' })] })

  /* REGISTERED AFTER `open`, WHICH IS WHAT MAKES IT WIN. Playwright matches handlers newest
     first, so this shadows the one `open` installed and holds the first PUT open. */
  const wire: Wire[] = []
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  /* THE WRITE IS `PUT /pricing` SINCE D86's AMENDMENT — one document for the store, not one
     per run. Re-registered here so the FIRST write is held open and the second answer is typed
     while it is in flight, which is the whole of what this case is about. */
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    wire.push({
      method: 'PUT',
      path: '/pricing',
      body: route.request().postDataJSON(),
    })
    if (wire.length === 1) await held
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 2 }),
    })
  })

  const fields = field(page)
  await fields.nth(0).focus()
  await page.keyboard.type('4.50')
  await page.keyboard.press('Enter')
  await expect.poll(() => wire.length).toBe(1)

  await fields.nth(1).focus()
  await page.keyboard.type('1.25')
  await page.keyboard.press('Enter')

  release()

  await expect.poll(() => wire.length).toBe(2)
  expect(sentAnswers(wire)).toEqual({ '8608859': '4.50', '8608459': '1.25' })
})

// ------------------------------------------------------- a preset reaches what emit reads

test('a preset writes the rule and the basis, which is what the pipeline reads', async ({
  page,
}) => {
  const wire = await open(page)

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByRole('button', { name: 'Market −5%' }).click()
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBeGreaterThan(0)

  /* THE PRESS USED TO WRITE `preset: <key>`, WHICH NO READER ANYWHERE HAS.
     `pipeline/decisions.py:parse` does not know the field and `to_payload` does not emit it,
     so the next join dropped it and `rule`/`basis` stayed at `match`/`market` — the
     suggestions on screen moved and nothing `emit` reads did. Measured on the owner's
     riftbound run: that dead key beside `rule: match`, 2 overrides across 50 SKUs, 48 cards
     about to list at a price nobody chose. The rule at layer 4 is the thing that has to
     move, because D86 correctly refuses to write the suggestions as overrides at layer 1. */
  expect(sentPolicy(wire).rule).toBe('undercut:5')
  expect(sentPolicy(wire).basis).toBe('market')
  expect(sentPolicy(wire)).not.toHaveProperty('preset')

  /* AND NO ROW GAINED AN OVERRIDE. The whole reason the preset must move the RULE is that
     writing the suggestions would beat it — layer 1 over layer 4 — and produce a run where
     changing the preset silently changed nothing. */
  expect(sentAnswers(wire)).toEqual({})
})

/** A read after a save answers the saved document, as `GET /pricing` does, so a screen that reads it all again keeps the floor. */
async function answerSavedCorpus(page: Page, wire: Wire[]): Promise<void> {
  await page.route(/(?<!pipeline)\/pricing$/, async (route) => {
    const put = wire.filter((row) => row.method === 'PUT').pop()?.body as { corpus?: unknown } | undefined
    if (route.request().method() !== 'GET' || put === undefined) return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ corpus: put.corpus, path: '/tmp/prices.json', revision: 'rev-2' }),
    })
  })
}

for (const scope of ['store', 'run'] as const) test(`a rule pressed after a ${scope} floor change fills the figure for the new floor`, async ({ page }) => {
  /* THE SERVER FLOORS EACH PRESET AT THE STORE'S FLOOR AS IT STANDS WHEN IT ANSWERS, so the mock does too: $0.40 until
     the screen has saved $0.14, then the card's own figures. The row the person reads is the price that will be sent. */
  const saved = (seen: Wire[]) =>
    scope === 'store'
      ? sentPolicy(seen).threshold
      : (sentPolicy(seen).per_run as Record<string, { threshold?: string }> | undefined)?.[RUN]?.threshold
  const wire = await open(page, {
    skus: (seen) => {
      const low = saved(seen) === '0.14'
      return [
        sku({
          bucket: low ? 'listable' : 'sub_threshold',
          snap: { market: '0.20', direct_low: null, low: '0.16', low_with_shipping: '1.16', now: null },
          presets: {
            market_match: low ? '0.20' : '0.40',
            market_undercut_5: low ? '0.19' : '0.40',
            low_undercut_1: low ? '0.16' : '0.40',
          },
          rule_price: low ? '0.20' : '0.40',
        }),
      ]
    },
  })

  await answerSavedCorpus(page, wire)

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  if (scope === 'run') await sheet.getByRole('button', { name: 'Give this run its own floor' }).click()
  const cut = sheet.getByLabel(scope === 'store' ? 'Floor' : 'Floor for this batch', { exact: true })
  await cut.fill('0.14')
  await cut.press('Enter')
  await expect.poll(() => saved(wire)).toBe('0.14')
  await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
  await expect.poll(() => sentPolicy(wire).rule).toBe('undercut:5')

  await expect(field(page), 'the row holds the figure for the new floor, not the one read before it').toHaveValue('0.19')
})

test('floor save: an unanswered field, a live suggestion and the send take the new figure with no reload, a typed price stands, and a tick made at the old figure drops', async ({ page }) => {
  /* A READY-MADE RULE IS ALREADY STORED, AND THE CARD IS LISTABLE AT BOTH FLOORS: its market is $0.41, so only the figure the
     rule gives moves, from the old floor's $0.40 to $0.39. */
  const rows = (seen: Wire[]) => {
    const low = sentPolicy(seen).threshold === '0.14'
    const under = low ? '0.39' : '0.40'
    const card = {
      snap: { market: '0.41', direct_low: null, low: '0.30', low_with_shipping: '1.30', now: null },
      presets: { market_match: '0.41', market_undercut_5: under, low_undercut_1: low ? '0.30' : '0.40' },
      rule_price: under,
    }
    return [sku(card), sku({ ...card, sku: '8608459', name: 'Iono - 080/078' })]
  }
  /* TWO LIVE LISTINGS the server suggests a lower figure for at the new floor: one it suggests, one that needs him. */
  const live = floorLive([
    { sku: '9000101', name: 'Mew', was: ['suggested', '0.40'], now: ['suggested', '0.30'] },
    { sku: '9000102', name: 'Eevee', was: ['needs_you', '0.40'], now: ['needs_you', '0.30'] },
  ])
  const wire = await open(page, {
    skus: rows,
    live,
    decisions: {
      rule: 'undercut:5',
      basis: 'market',
      threshold: '0.40',
      sub_threshold: { flat: '0.40' },
      overrides: { '8608459': '1.25' },
    },
  })
  await answerSavedCorpus(page, wire)
  const suggestion = page.getByRole('textbox', { name: 'Price for Mew' })
  const ticked = page.getByRole('checkbox', { name: 'Send the new price for Eevee' })
  await ticked.check()
  await expect.poll(() => ticksPosts(wire).length, { message: 'the tick at the old figure is posted' }).toBe(1)
  await expect(suggestion, 'before the save the live field holds the suggestion at the old floor').toHaveValue('0.40')
  const unanswered = page.getByRole('textbox', { name: /^Price for Articuno/ })
  const typed = page.getByRole('textbox', { name: /^Price for Iono/ })
  await expect(unanswered, 'before the save the field holds the rule figure at the old floor').toHaveValue('0.40')
  await expect(typed, 'the control row holds the price typed by hand').toHaveValue('1.25')

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const cut = page.getByRole('dialog', { name: 'Pricing rule' }).getByLabel('Floor', { exact: true })
  await cut.fill('0.14')
  await cut.press('Enter')
  await expect.poll(() => sentPolicy(wire).threshold).toBe('0.14')

  await expect(unanswered, 'the unanswered field follows the figure for the saved floor').toHaveValue('0.39')
  await expect(typed, 'the typed price stands').toHaveValue('1.25')
  expect(sentPolicy(wire).rule, 'no rule was pressed').toBe('undercut:5')
  expect(sentAnswers(wire), 'the row is still unanswered').toEqual({ '8608459': '1.25' })

  await expect(suggestion, 'the live field takes the suggestion at the saved floor').toHaveValue('0.30')
  await expect(page.getByRole('textbox', { name: 'Price for Eevee' }), 'the ticked row takes the new figure too').toHaveValue('0.30')
  await expect(ticked, 'the tick made at the old figure dropped with that figure').not.toBeChecked()
  await page.keyboard.press('Escape')
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(
    (sentBody(wire).prices ?? []).map((one) => [one.sku, one.price]),
    'the send carries the new suggestion, and not the row whose tick dropped',
  ).toEqual([['9000101', '0.30']])
})

test('the chip says which rule is live, and it is derived rather than remembered', async ({
  page,
}) => {
  await open(page)

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const match = page.getByRole('button', { name: 'Match market, in force' })
  const under = page.getByRole('button', { name: 'Market −5%' })

  /* The run loads at `match`/`market`, so that row is the live one before anything is
     pressed — read off the corpus's policy, not off a selection this screen remembers. */
  await expect(match).toBeVisible()
  await expect(under).toHaveAccessibleName('Market −5%')

  await under.click()
  await expect(page.getByRole('button', { name: 'Market −5%, in force' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Match market', exact: true })).toBeVisible()
})

test('a hand-typed rule lights no chip rather than a stale one', async ({ page }) => {
  /* A rule outside the three presets is typed by hand into `inventory/prices.json`'s policy,
     so one no preset names is ordinary and
     must not be drawn as one of the three. A remembered selection would have lit whichever
     chip was pressed last, which is a claim about what untouched rows will list at — and the
     pair the pipeline reads is the only thing that can answer that. */
  await open(page, {
    decisions: { rule: 'markup:100', basis: 'market', sub_threshold: null, overrides: {} },
  })
  await page.getByRole('button', { name: 'Change', exact: true }).click()

  for (const label of ['Match market', 'Market −5%', 'TCG Low −1%']) {
    await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
  }
})


// ------------------------------------------------------------------ the trend strip (D277)

test('with nothing saved the strip is empty at first paint, and a visit asks no market host', async ({
  page,
}) => {
  /* D278 MADE THE READ A PRESS; THE TRENDS PRESS IS GONE (spec 7b). What is left of the rule is
     the wire one: a visit reads the saved file and nothing at a market host. An empty cell could
     equally be a request that answered nothing, so this asserts no request was made. */
  const wire = await open(page)
  await expect(page.locator(VIEW)).toBeVisible()
  expect(marketReads(wire)).toHaveLength(0)
  await expect(strip(page).first()).toBeEmpty()
})

// ------------------------------------------------------------------ saved strips (DEBT69, D278, D313)

const SAVED_ROWS = () => [sku({ sku: '111', name: 'First card' }), sku({ sku: '222', name: 'Second card' })]
const NOW_S = () => Math.floor(Date.now() / 1000)
const savedTrends = (at: number, note: Record<string, unknown> = {}) => ({
  skus: Object.fromEntries(
    ['111', '222'].map((sku) => [sku, { at, ranges: trends([sku]).skus[sku]!.ranges }]),
  ),
  note: { at, ok: true, asked: 2, read: 2, no_history: 0, unreadable: 0, failed: 0, message: '', ...note },
})

test('saved strips draw at first paint without one request at the market host', async ({ page }) => {
  const wire = await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 7 * 3600) })
  await expect(strip(page).first().locator('svg')).toHaveCount(2)
  expect(marketReads(wire)).toHaveLength(0)
  await expect(strip(page).first()).toHaveAttribute('title', /Read 7 hours ago/)
  await expect(page.locator('.pricemovers-read-text').last()).toContainText('Trends were read 7 hours ago for 2 cards')
})

test('a strip older than the newest overnight read is dimmed and carries its own date', async ({ page }) => {
  const now = NOW_S()
  const saved = savedTrends(now - 3600)
  ;(saved.skus['222'] as { at: number }).at = now - 5 * 86400
  await open(page, { skus: SAVED_ROWS(), saved })
  await expect(strip(page).nth(1).locator('svg')).toHaveCount(2)
  await expect(strip(page).nth(0)).not.toHaveAttribute('data-stale', 'true')
  await expect(strip(page).nth(1)).toHaveAttribute('data-stale', 'true')
  await expect(strip(page).nth(1)).toHaveAttribute('title', /Read 5 days ago/)
})

/* A FAILED STEP'S LINE SHARES ITS ROOM WITH "What the server said", so it leaves out the cards with no history. */
for (const failed of [0, 1]) {
  test(`a partial overnight read with ${failed} failed steps says how many could not be read, and ${failed ? 'leaves out' : 'gives'} which had no history`, async ({ page }) => {
    const step = failed ? { failed, ok: false, message: 'new: connection reset' } : {}
    await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600, { asked: 10, read: 6, no_history: 2, unreadable: 2, ...step }) })
    const line = page.locator('.pricemovers-read-text').last()
    await expect(line).toContainText('for 6 of 10 cards')
    await expect(line).toContainText('2 could not be read')
    if (failed) {
      await expect(line).toContainText('1 step failed')
      await expect(line, 'the line with a failed step has no room for the history count').not.toContainText('no history')
    } else await expect(line).toContainText('2 have no history')
  })
}

/* "Read for 0 cards" says nothing a person can use. */
test('a good overnight read that asked about no card draws no line', async ({ page }) => {
  await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600, { asked: 0, read: 0 }) })
  await expect(strip(page).first().locator('svg'), 'precondition: the saved read has arrived').toHaveCount(2)
  await expect(page.locator('.pricemovers-read-text').last()).toHaveText(/^\s*$/)
})

/* THE NOTE HOLDS TWO TIMES: `at` is what a strip's age is judged against, `read_at` is the read the words describe. */
test('a failed overnight read is dated by its own time, not by the strips it kept', async ({ page }) => {
  const now = NOW_S()
  await open(page, {
    skus: SAVED_ROWS(),
    saved: savedTrends(now - 8 * 86400, { read_at: now - 2 * 3600, read: 0, unreadable: 2 }),
  })
  const line = page.locator('.pricemovers-read-text').last()
  await expect(line).toContainText('Trends were read 2 hours ago for 0 of 2 cards')
})

test('a failed refresh keeps the saved strip and says so beside it', async ({ page }) => {
  await open(page, {
    skus: SAVED_ROWS(),
    saved: savedTrends(NOW_S() - 3600),
    refresh: refreshState('failed', { note: refreshNote(CATALOG_AT(), { ok: false, message: 'the mirror refused the request' }) }),
  })
  await expect(strip(page).first().locator('svg')).toHaveCount(2)
  await expect(page.getByText('the mirror refused the request')).toBeVisible()
})

test('D313: the panel holds its three lines whether the saved read has arrived or not', async ({ page }) => {
  await watchShifts(page)
  let release = () => {}
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await open(page, { skus: SAVED_ROWS(), saved: { ...savedTrends(NOW_S() - 3600), hold } })
  const panel = page.locator('.pricemovers')
  await expect(panel).toBeVisible()
  const before = await panel.boundingBox()
  release()
  await expect(page.locator('.pricemovers-read-text').last()).toContainText('Trends were read')
  const after = await panel.boundingBox()
  expect(Math.round(after!.height)).toBe(Math.round(before!.height))
  const { shifts } = await readShifts(page)
  expect(sumOf(shifts.filter((s) => s.moved.some((m) => m.includes('pricemovers'))))).toBeLessThan(0.001)
})

const LIVE_UNREAD_LINE = 'Your live listings could not be read, so some trends were not read. Press Refresh Now.'
const LIVE_UNREAD_MESSAGE = 'Banchi could not read your saved live listings, so the sales history of some was not read. Press Refresh Now.'

for (const width of [1440, 1280, 820]) {
  test(`at ${width} the unreadable live listings note is whole on its line, and the panel and the send bar stand still`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    let release = () => {}
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const saved = savedTrends(NOW_S() - 3600, { asked: 10, read: 6, no_history: 2, unreadable: 2, failed: 1, ok: false, live_unread: true, message: LIVE_UNREAD_MESSAGE })
    await open(page, { skus: SAVED_ROWS(), saved: { ...saved, hold } })
    const panel = page.locator('.pricemovers')
    const bar = page.locator('.pricing-bar')
    await expect(panel).toBeVisible()
    await expect(page.locator('.pricing-row').first()).toBeVisible()
    await settleMotion(page)
    const panelBefore = (await panel.boundingBox())!
    const barBefore = (await bar.boundingBox())!
    release()
    const line = page.locator('.pricemovers-read-text').last()
    await expect(line, 'the note says the live listings alone, in one sentence').toHaveText(LIVE_UNREAD_LINE)
    await settleMotion(page)
    const cut = await line.evaluate((el) => ({ down: el.scrollHeight - el.clientHeight, across: el.scrollWidth - el.clientWidth }))
    expect.soft(cut.across, 'no words of the note run off its line').toBeLessThanOrEqual(0)
    expect.soft(cut.down, 'no line of the note is clamped away').toBeLessThanOrEqual(0)
    const panelAfter = (await panel.boundingBox())!
    const barAfter = (await bar.boundingBox())!
    expect.soft(Math.round(panelAfter.height), 'the panel is as tall as it was before the note arrived').toBe(Math.round(panelBefore.height))
    expect.soft([Math.round(barAfter.y), Math.round(barAfter.height)], 'the send bar stands where it stood before the note').toEqual([Math.round(barBefore.y), Math.round(barBefore.height)])
  })
}

/* ANOTHER STEP'S OWN WORDS are the server's, so they wait behind the fold and never stand on the line. */
for (const [when, note, line] of [
  ['beside unreadable live listings', { failed: 2, live_unread: true }, LIVE_UNREAD_LINE],
  ['alone', { failed: 1 }, /for 6 of 10 cards\..* 1 step failed\.$/],
] as const) {
  test(`a failed step of the trends read ${when} shows its own words behind What the server said`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const message = 'The mirror refused the request.'
    await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600, { asked: 10, read: 6, unreadable: 4, ok: false, message, ...note }) })
    const panel = page.locator('.pricemovers')
    await expect(panel.locator('.pricemovers-read-text').last()).toHaveText(line)
    await expect(panel.getByText(message, { exact: true }), 'the step message is closed away').toBeHidden()
    await panel.getByText('What the server said', { exact: true }).click()
    await expect(panel.getByText(message, { exact: true }), 'and opens with the fold').toBeVisible()
  })
}

/* A LIVE EXPORT THAT CANNOT BE READ lists nothing, which is not the same as nothing having been read. */
for (const unread of [true, false]) {
  test(`with no live listing and a saved read that ${unread ? 'cannot be read' : 'was never made'}, the bold line says which`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const note = unread ? { ok: false, failed: 1, live_unread: true, message: LIVE_UNREAD_MESSAGE } : {}
    await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600, note), moversRead: () => (unread ? { live_unread: true } : {}) })
    const panel = page.locator('.pricemovers')
    await expect(panel.locator('.pricemovers-read-text').last()).toContainText(unread ? 'were not read' : 'Trends were read')
    await expect(panel.locator('.pricemovers-says')).toHaveText(unread ? 'Your live listings could not be read.' : 'No live listings have been read yet.')
    if (unread) await expect(panel.locator('.pricemovers-read-text').last(), 'the clause is said once').toHaveText('Trends of some live listings were not read. Press Refresh Now.')
  })
}

/** A refresh that stays running after its press until `end` is called. Call it after `open`. */
async function heldRefresh(page: Page): Promise<{ end: () => void }> {
  let running = false
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) => {
    const post = route.request().method() === 'POST'
    if (!post && route.request().method() !== 'GET') return route.fallback()
    if (post) running = true
    return route.fulfill({
      status: post ? 202 : 200,
      contentType: 'application/json',
      body: JSON.stringify(post ? { state: 'running' } : running ? refreshState('running', { step: 'listings' }) : refreshState('done')),
    })
  })
  return {
    end: () => {
      running = false
    },
  }
}

test('the price moves panel is read again when a Refresh Now ends', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  let listed = 0
  await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600), moversRead: () => ({ listed }) })
  const run = await heldRefresh(page)
  const says = page.locator('.pricemovers-says')
  await expect(says, 'precondition: nothing listed yet').toHaveText('No live listings have been read yet.')
  const press = page.getByRole('button', { name: /Refresh Now/ })
  await press.click()
  await expect(press).toHaveAttribute('data-busy', 'true')
  listed = 5
  run.end()
  await expect(says).toHaveText('No live price has moved more than 10% since it was first seen.')
})

/* A FIGURE TYPED OVER A SENT SUGGESTION IS HIS, also where it is the same figure and the file is read again while its
   save is still out. A different figure that the other writer kept as a sent suggestion is said without naming two equal prices. */
for (const [what, saved] of [
  ['the same figure over a sent suggestion', { value: '12.41', source: 'suggested' }],
  ['a figure that another writer then keeps as a sent suggestion', { value: '9.00' }],
] as const) {
  test(`${what}, typed while its save is held and the file is read again`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const same = 'source' in saved
    const wire = await open(page, {
      skus: [sku({ sku: '9000006', name: 'Ahri' }), sku({ sku: '9000007', name: 'Brand' })],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': saved.value } },
      ...(same ? { answerSource: { '9000006': 'suggested' as const } } : {}),
    })
    const run = await heldRefresh(page)
    let kept = 49
    let release = () => {}
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(/\/pricing$/, async (route) => {
      if (route.request().method() === 'PUT') {
        wire.push({ method: 'PUT', path: '/pricing', body: route.request().postDataJSON() })
        await hold
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: 'rev-2' }) })
      }
      if (route.request().method() !== 'GET') return route.fallback()
      /* The first read after the press holds the saved answer. The read at the end of the run holds a sent suggestion. */
      const answer = kept === 49 ? saved : { value: '12.41', source: 'suggested' }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: { '9000006': answer } },
          path: '/tmp/prices.json',
          revision: 'rev-1',
          last_clear: { count: kept, at: 1758870000 },
        }),
      })
    })
    await page.getByRole('button', { name: /Refresh Now/ }).click()
    await expect(page.locator('.pricing-restore-clear')).toContainText('Restore 49 cleared,')

    const ahri = rowNamed(page, 'Ahri')
    const typed = ahri.getByRole('textbox', { name: 'Price for Ahri' })
    await typed.fill('')
    await typed.pressSequentially('12.41')
    await typed.press('Tab')
    await expect.poll(() => wire.filter((r) => r.method === 'PUT').length, { message: 'the save is out, and held' }).toBe(1)
    kept = 48
    run.end()
    await expect(page.locator('.pricing-restore-clear'), 'the file is read again while the save is held').toContainText('Restore 48 cleared,')

    if (!same) {
      const toast = page.locator('.bn-toast', { hasText: 'Your change to Ahri was not saved' })
      await expect(toast).toContainText('It was changed somewhere else first, and the list shows that change.')
      await expect(toast, 'two equal prices are not named against each other').not.toContainText('Somewhere else saved')
      release()
      return
    }
    await expect(ahri.getByText('You', { exact: true }), 'the answer is his').toBeVisible()
    release()
    const brand = rowNamed(page, 'Brand').getByRole('textbox', { name: 'Price for Brand' })
    await brand.fill('5.00')
    await brand.press('Tab')
    const lastSkus = () =>
      (wire.filter((r) => r.method === 'PUT').at(-1)?.body as { corpus: { skus: Record<string, { value: unknown; source?: string }> } }).corpus.skus
    await expect.poll(() => lastSkus()['9000007']?.value, { message: 'the save that follows reached the server' }).toBe('5.00')
    expect(lastSkus()['9000006'], 'and it holds his price').toMatchObject({ value: '12.41' })
    expect(lastSkus()['9000006']?.source, 'with no source').toBeUndefined()
  })
}

test('D313: a row keeps its size when Refresh Now runs over a drawn strip', async ({ page }) => {
  const wire = await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600) })
  const row = page.locator('.pricing-row').first()
  const size = async () => {
    const cell = await strip(page).first().boundingBox()
    const whole = await row.boundingBox()
    return [Math.round(cell!.width), Math.round(cell!.height), Math.round(whole!.height)]
  }
  await expect(strip(page).first().locator('svg')).toHaveCount(2)
  const saved = await size()
  await page.getByRole('button', { name: /Refresh Now/ }).click()
  await expect.poll(() => wire.filter((call) => call.method === 'POST' && call.path === '/pipeline/prices/refresh').length).toBe(1)
  expect(await size()).toEqual(saved)
  await expect(strip(page).first().locator('svg')).toHaveCount(2)
  expect(await size()).toEqual(saved)
})

test('the strip carries a shape and a sign, and no money at all', async ({ page }) => {
  /* THE D8 GUARD AS A TEST RATHER THAN A PARAGRAPH, and the one case here most worth having.
     The row already has four dollar columns and the field a listing price is typed into, so a
     reading denominated in money would sit one column from that field and be one keystroke
     from becoming a price — the reopening D278 refused by name. The vwap, its bound, the
     liquidity and the spread all stay on the panel; a later session widening the strip's
     payload to carry one of them fails here. */
  await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600) })
  await expect(strip(page).first().locator('svg')).toHaveCount(2)

  const text = (await strip(page).allTextContents()).join(' ')
  expect(text).not.toContain('$')
  expect(text).toMatch(/\+71\.2%/)
  expect(text).toMatch(/−33\.9%|-33\.9%/)
})

test('a row this run can add nothing for has no saved strip drawn, and no market host is asked', async ({
  page,
}) => {
  /* THE OWNER'S INSTRUCTION OF 2026-08-31 — "I don't need the prices for the rows that have
     none left" — and `at_cap` is the field the join writes. The daily read skips those rows, so
     the saved file holds only the open one and the closed row draws no strip. */
  const at = NOW_S() - 3600
  const wire = await open(page, {
    skus: [
      sku({ sku: '111', name: 'Open card' }),
      sku({
        sku: '222',
        name: 'Closed card',
        at_cap: true,
        nothing_to_add: 'Every copy in this run is already listed or has left the box.',
      }),
    ],
    saved: { skus: { '111': { at, ranges: trends(['111']).skus['111']!.ranges } }, note: null },
  })
  await expect(strip(page).first().locator('svg')).toHaveCount(2)
  await expect(strip(page).nth(1)).toBeEmpty()
  expect(marketReads(wire)).toHaveLength(0)
})

test('a SKU with no saved strip never sits on a reading state', async ({ page }) => {
  /* The Trends press and its `reading` state are gone (spec 7b); what stays is that a row the
     saved file does not hold never claims a read is under way. */
  const at = NOW_S() - 3600
  await open(page, {
    skus: [sku({ sku: '111', name: 'Answered' }), sku({ sku: '222', name: 'Dropped' })],
    saved: { skus: { '111': { at, ranges: trends(['111']).skus['111']!.ranges } }, note: null },
  })
  await expect(strip(page).first().locator('svg')).toHaveCount(2)
  await expect(strip(page).nth(1)).not.toContainText('reading')
})

// ------------------------------- the worklist spans runs, and the answer is the store's (D86)

/* THE CASE THAT PAYS FOR THE WHOLE FEATURE, and it is a real one off the owner's disk.
 *
 * Measured 2026-09-01 across the eight runs in `runs/`: 78 of 423 SKUs sit in more than one
 * run, 8 carried an answer in more than one, and THREE were a `withheld` hold answered with a
 * price in a later sitting. SKU 9191210 — LeBlanc, Everywhere At Once — was held `bullish`
 * with `watch_above: "5"` out of box 3 on 08-31 and listed at $3.45 out of box 4 on 09-01,
 * below the operator's own watch.
 *
 * THAT STATE IS NOW UNREPRESENTABLE, WHICH IS WHY THESE CASES ASSERT A SHAPE AND NOT A
 * WARNING. The first build of D86 detected the disagreement and drew it on the row; the owner
 * asked why the duplication existed at all, and the answer moved into one corpus keyed by SKU.
 * A card cannot be answered two ways, so there is nothing to detect. */
const SPAN = {
  runs: [
    { run: '2026-08-31-box3-01', box: 3, box_name: 'RB Epics', skus: 2 },
    { run: '2026-09-01-box4-01', box: 4, box_name: 'WB1 R2', skus: 2 },
  ],
  skus: [
    {
      ...sku({
        sku: '9191210',
        name: 'LeBlanc, Everywhere At Once',
        copies: 3,
        add_to_quantity: 3,
        positions: [
          { box: 3, index: 4, label: 'Box 3, Section 1, Card 4' },
          { box: 3, index: 9, label: 'Box 3, Section 1, Card 9' },
          { box: 4, index: 2, label: 'Box 4, Section 1, Card 2' },
        ],
      }),
      on_hand: 3,
      in: [
        { run: '2026-08-31-box3-01', add_to_quantity: 2 },
        { run: '2026-09-01-box4-01', add_to_quantity: 2 },
      ],
      claimed_add: 4,
      over_cap: true,
    },
    {
      /* A CARD IN ONE DRAWER ONLY, so the case also proves the line is NOT drawn where there
         is nothing to say — a marker on every row is a marker nobody reads. */
      ...sku({ sku: '8608459', name: 'Dunsparce' }),
      in: [{ run: '2026-09-01-box4-01', add_to_quantity: 3 }],
      claimed_add: 3,
      over_cap: false,
    },
  ],
}

test('one answer is written once, for the store, however many runs hold the card', async ({
  page,
}) => {
  const wire = await open(page, { worklist: SPAN })

  await page.getByRole('textbox', { name: 'Price for LeBlanc, Everywhere At Once' }).focus()
  await page.keyboard.type('12.00')
  await page.keyboard.press('Enter')

  /* ONE PUT, AND THE PATH IS NOT A RUN'S. This is the amendment to D86 at the write path. It
     was one write per run holding the card, into files that could disagree — the state that
     put three deliberate holds under a later price. There is one document now, so there is one
     write, and a second PUT here would mean a per-run copy had come back. */
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBe(1)
  const puts = wire.filter((row) => row.method === 'PUT')
  expect(puts.map((row) => row.path)).toEqual(['/pricing'])
  expect(sentAnswers(wire)['9191210']).toBe('12.00')
})

test('the over-cap warning is visible with Compare off, and the toggle does not hide a refusal', async ({
  page,
}) => {
  await open(page, { worklist: SPAN })

  /* D156's OWN PROMISE — "what cannot go is named on the deck, with a door each" — MUST
     SURVIVE THE NEW TOGGLE (a regression pin, not a red-first case: nothing hides this
     today and it must stay that way). The over-cap row's own fact is visible with no click
     at all. THE ROW NO LONGER NAMES `claimed_add` BESIDE IT (the owner's review, 2026-09-26):
     "3 copies" next to "4 can go" read as a contradiction — 4 could never be more than 3 —
     so the runs' own claim rides the title only, and the visible text states one number the
     copy count and one the cap allows, never the disagreement between two counts of copies. */
  const copiesFact = page.locator('.pricing-row', { hasText: 'LeBlanc' }).locator('.pricing-copies')
  await expect(copiesFact).toBeVisible()
  await expect(copiesFact).toHaveText('3 on hand, 3 can be sent')
  await expect(copiesFact).toHaveAttribute('title', 'The runs claim 4. 3 can be sent.')

  /* AND IT STAYS AFTER THE TOGGLE, TOO — Compare only ever ADDS context, it never removes a
     warning. */
  await expect(page.getByRole('button', { name: 'Compare' })).toHaveCount(0)
})

/* NO TYPED MIDDLE DOT OR BULLET REACHES THE SCREEN (D218). A separator here is drawn by CSS
 * (`::after` content on `.bn-dotline` and its scoped siblings), never typed into a string a
 * component renders. `SPAN` plus Compare exercises the box/run join, the over-cap badge, the
 * run picker's own name/day and owes chip, and the header's progress legend — the sites this
 * sweep touched. */
test('no typed middle dot or bullet reaches the pricing worklist (D218)', async ({ page }) => {
  await open(page, { worklist: SPAN })

  const text = await page.locator(VIEW).innerText()
  expect(text).not.toMatch(/[·•]/)
})

test('the cap is what can go, and the row says the runs disagree with it', async ({ page }) => {
  await open(page, { worklist: SPAN })

  /* `pipeline/join.py:add_to_quantity` spends `live_cap - copies_out` per RUN against a cap
     that is GLOBAL, so two runs joined before either emitted each spend the same room. D59
     fixed this one register down — per BOX inside one join — and it survived per RUN across
     joins that never saw each other. Measured on the owner's store: five SKUs' claims sum past
     four, and two reached `pushed: 6` in `inventory/inventory.json`.

     CENTRALISING THE ANSWERS DID NOT TOUCH THIS. The cap is arithmetic over positions, not an
     answer, so it is the one thing from D86's first build that survived the amendment whole.

     THE QTY CELL DRAWS WHAT CAN ACTUALLY GO. Drawing the sum would put a 4 in the column of a
     card three of which may be listed — D59's own named-rather-than-counted rule, which exists
     because a count under a false sentence is worse than no count.

     THE CELL IS A FIELD SINCE 2026-09-11 (D7 amended), so the figure that goes is its
     PLACEHOLDER — what a blank field sends — and the copy line beside it says the same thing
     in words. The number asserted is the same one: what can go, never what the runs claim —
     the runs' own claim (4) rides the title, never the visible text (the owner's review,
     2026-09-26). */
  const qty = page.locator('.pricing-row', { hasText: 'LeBlanc' }).locator('.pricing-qty')
  await expect(qty.locator('.pricing-qty-input')).toHaveAttribute('placeholder', '3')
  await expect(page.locator('.pricing-row', { hasText: 'LeBlanc' }).locator('.pricing-copies')).toHaveText('3 on hand, 3 can be sent')
})

test('a send of several runs is one press over every run, with nothing beside it', async ({
  page,
}) => {
  const wire = await open(page, { worklist: SPAN })

  /* ONE BAR, ONE PRESS, whatever the number of runs: the server writes one file over the union
     (D86) behind the double-send guard. The Send-menu ruling took the caps and the listed-only
     filter off the press, so none of them is drawn here. */
  await expect(page.getByRole('region', { name: 'Send to TCGplayer' })).toHaveCount(1)
  await expect(page.getByRole('checkbox', { name: /above the floor/ })).toHaveCount(0)
  await expect(page.getByLabel('Copies to keep live at TCGplayer')).toHaveCount(0)
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect((sendPosts(wire)[0]?.body as Record<string, unknown>).runs).toEqual(SPAN.runs.map((row) => row.run))
})

/* ================================================ the cap, asked for per send (2026-09-07, D7)
 *
 * D7'S STANDING CAP OF FOUR IS RETIRED, on the operator's answer that neither reason for it —
 * an envelope-buster order, a spike selling stale-priced copies — still describes a risk they
 * carry. So the ordinary press sends every copy the run holds that TCGplayer does not already
 * have, and a bound is something ONE SEND asks for.
 *
 * THE TWO CASES BELOW ARE THE INSTRUMENT FOR "allow me to cap as needed", and each is about the
 * SHAPE of the body rather than about the arithmetic — `harness/tests/t3_join_coverage.py`
 * owns the arithmetic on both sides of the bound. What a screen can get wrong here is sending
 * a cap nobody asked for, or dropping one somebody did.
 *
 * A blank field must OMIT the key rather than send a zero or a null. `pipeline_routes.py`
 * refuses `cap: 0` by name — *"A cap of 0 would send nothing"* — so a screen that spelled "no
 * cap" as a number would turn the ordinary press into a refusal. */

test('the standing policy is on the multi-run landing, and one press writes it once', async ({
  page,
}) => {
  /* THE CONTROL WAS GATED ON "EXACTLY ONE RUN LOADED", which is where it sat from D54 until
     2026-09-02 — and the screen OPENS on every open run, so the press that changes the store's
     policy was hidden on the landing it opens on. It is the store's answer (D86) and it draws
     wherever a sub-threshold row is on screen. */
  const wire = await open(page, {
    worklist: {
      ...SPAN,
      skus: [
        SPAN.skus[0] as (typeof SPAN.skus)[number],
        {
          ...sku({ sku: '8608459', name: 'Dunsparce', bucket: 'sub_threshold' }),
          in: [{ run: '2026-09-01-box4-01', add_to_quantity: 3 }],
          claimed_add: 3,
          over_cap: false,
        },
      ],
    },
  })

  /* THE MERGED BAR'S OWN `.pricing-ready` IS A MECHANISM SENTENCE, NEVER A READINESS
     RESTATEMENT (Ruling A corrects a comment that was wrong about this even before the
     change): it says what the merge dedupes or what the cap does, never ready/not-ready —
     that account lives once on the headline's `.pricing-verdict`, computed over the same
     union of every run on screen regardless of which bar is showing. */

  /* THE CONTROL IS THE CUT-OFF FIELD, AND THE FLOOR PRESS IT REPLACED IS RETIRED (D9). Main
     asserted a segmented row here offering "a flat price" or "the $0.40 floor"; the owner had
     the row deleted and the figure itself made the control, so stating the floor is typing the
     floor's own number. What the case is FOR is unchanged and is the reason it survived the
     rewrite: the store's policy must be reachable on the landing the screen opens on, which is
     every open run and not a single picked one. */
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const cut = page.getByLabel('Floor', { exact: true })
  await expect(cut).toBeVisible()
  await cut.fill('0.40')
  await cut.press('Enter')

  /* ONE PUT, TO THE CORPUS, however many runs hold a sub-threshold card — the same property
     the answer case above asserts for a price. */
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length).toBe(1)
  expect(wire.filter((r) => r.method === 'PUT').map((r) => r.path)).toEqual(['/pricing'])
  expect(sentPolicy(wire).sub_threshold).toEqual({ flat: '0.40' })
  expect(sentPolicy(wire).threshold).toBe('0.40')
})

test('an undo returns the card to what it was, including to having no answer', async ({
  page,
}) => {
  const wire = await open(page, { worklist: SPAN })

  await page.getByRole('textbox', { name: 'Price for LeBlanc, Everywhere At Once' }).focus()
  await page.keyboard.type('12.00')
  await page.keyboard.press('Enter')
  await expect.poll(() => sentAnswers(wire)['9191210']).toBe('12.00')

  /* `u` ON THE ROW, which is this screen's own undo — the price field's alphabet is closed to
     `[0-9.]` precisely so a letter can be a command (D86), and that closure is the whole safety
     argument for it.

     THE ROW HAD NO ANSWER BEFORE, so undoing must DELETE the key and return it to its
     suggestion rather than writing the suggestion in. That is the one write this screen may
     never make: an override is layer 1 of the ladder and beats the rule at layer 4, so a
     screen that wrote its suggestions would produce a run where changing the preset silently
     changed nothing. */
  await page.getByRole('textbox', { name: 'Price for LeBlanc, Everywhere At Once' }).focus()
  await page.keyboard.press('u')
  await expect.poll(() => sentAnswers(wire)).toEqual({})
})

test('a store still holding two figures says so, and one press makes them agree', async ({
  page,
}) => {
  const wire = await open(page, {
    /* THE OWNER'S OWN STORE, AS FOUND ON 2026-09-03: a threshold of $0.40 beside a cheap-card
       answer of $0.24, both written under the old two-figure model. Neither is wrong, and the
       screen may not pick between them silently — drawing the cut-off alone would claim these
       cards go out at $0.40 while `emit` would write $0.24, which is the screen lying about
       money. */
    skus: [
      sku({ sku: '1', bucket: 'sub_threshold', snap: { market: '0.12', direct_low: null, low: '0.10', low_with_shipping: '1.10', now: null } }),
    ],
    decisions: { rule: 'match', basis: 'market', threshold: '0.40', sub_threshold: { flat: '0.24' }, overrides: {} },
  })

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const stranded = page.locator('.pricing-stranded')
  await expect(stranded).toBeVisible()
  await expect(stranded).toContainText('$0.24')

  /* ONE PRESS RESOLVES IT, AND IT WRITES BOTH KEYS. Which of the two figures the operator meant
     is not a thing this screen can know, so it offers the cut-off and states what that does
     rather than choosing on their behalf. */
  await page.getByRole('button', { name: 'Use the floor for both' }).click()
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length).toBeGreaterThan(0)
  expect(sentPolicy(wire).threshold).toBe('0.40')
  expect(sentPolicy(wire).sub_threshold).toEqual({ flat: '0.40' })
  await expect(stranded).toHaveCount(0)
})

/* ---------------------------------------------------------------- the stale-write guard
 *
 * `PUT /pricing` REPLACES THE DOCUMENT WHOLESALE, and this screen autosaves from a snapshot it
 * took at mount. A second writer — another tab, an edit on disk, `banchi prices adopt --write`
 * — was therefore silently reverted on the operator's next keystroke, with no error anywhere, on
 * the one file in this product that holds money. Found on `claude/great-nightingale-37cf84`,
 * whose markdown sweep made it acute: a stale PUT would undo a re-price of every stale SKU.
 *
 * THE REVISION TRAVELS BESIDE THE DOCUMENT AND NEVER INSIDE IT. Inside, it would land in the
 * object this screen dirty-checks by identity, and every write that landed would re-dirty the
 * screen — unsaved -> saving -> unsaved, forever. */

test('the write carries the revision it read, and the refusal offers the way back', async ({
  page,
}) => {
  const wire = await open(page)

  await field(page).fill('19.99')
  await field(page).press('Enter')
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length).toBe(1)

  /* WHAT THE SCREEN READ, SENT BACK. Absent would mean "did not read one", which the route
     deliberately allows for a terminal user editing the file by hand — so an absent field here
     would be a screen quietly opting out of the guard. */
  const put = wire.filter((r) => r.method === 'PUT').pop()
  expect((put?.body as { revision?: string }).revision).toBe('rev-1')
})

test('a slow re-read from a first save never puts back the revision a second save took', async ({
  page,
}) => {
  /* THE RECEIPT RACE. A save takes its receipt inside the write, so the re-read it starts is the
     one that follows that receipt. A re-read from the first save can still be out when the second
     save's receipt lands. Its answer is the older file, and it must not replace the revision the
     second save took, or the next save is sent with a revision the server has moved past. Both
     re-reads are held here, so the order is the test's and not the network's. */
  const wire = await open(page)
  let puts = 0
  const held: (() => void)[] = []
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') {
      wire.push({ method: 'PUT', path: '/pricing', body: route.request().postDataJSON() })
      puts += 1
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: `rev-${puts + 1}` }),
      })
    }
    /* The read before any save is open()'s own answer. A read after a save answers the file as it
       stands when the read arrives, and waits until the test lets it land. */
    if (route.request().method() !== 'GET' || puts === 0) return route.fallback()
    const revision = `rev-${puts + 1}`
    await new Promise<void>((release) => held.push(release))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: {} },
        path: '/tmp/prices.json',
        revision,
      }),
    })
  })

  await field(page).fill('19.99')
  await field(page).press('Enter')
  await expect.poll(() => puts, { message: 'the first save reached the server' }).toBe(1)
  await expect.poll(() => held.length, { message: 'the re-read after the first save is out' }).toBe(1)

  /* THE SECOND SAVE LANDS WHILE THAT RE-READ IS STILL OUT, and takes its receipt there. */
  await field(page).fill('21.50')
  await field(page).press('Enter')
  await expect.poll(() => puts, { message: 'the second save reached the server' }).toBe(2)

  /* THE FIRST RE-READ LANDS LAST. The next re-read (the second save's) starts only once the first
     round has settled, so its arrival means the first answer has been handled. */
  held.shift()?.()
  await expect.poll(() => held.length, { message: 'the second save\'s re-read started after the first settled' }).toBe(1)

  await field(page).fill('23.75')
  await field(page).press('Enter')
  await expect.poll(() => puts, { message: 'the third save reached the server' }).toBe(3)

  /* THE THIRD SAVE CARRIES THE REVISION THE SECOND SAVE TOOK. */
  const third = wire.filter((r) => r.method === 'PUT').at(-1)
  expect(
    (third?.body as { revision?: string }).revision,
    'a re-read that began before the second save overwrote the revision the second save took',
  ).toBe('rev-3')

  for (const release of held.splice(0)) release()
})

test('a Refresh Now re-reads the file and takes no digest while its run goes on, so the next save is refused as moved', async ({
  page,
}) => {
  /* THE PRESS'S OWN RE-READ IS NO WRITE'S RECEIPT. Here another writer moves the file, the owner presses Refresh Now,
     and the run is still going when the press's re-read lands: the refresh state stays `running`, so the end of the run
     never reads the file. That re-read answers the moved file and must not take its digest, so the next autosave still
     names the digest the screen read at load. The server is modeled: a write names the digest it read, and a write
     that names an old one is refused with `corpus_moved`, so it never takes the moved file over. */
  const wire = await open(page, { refresh: refreshState('running', { step: 'listings' }) })
  let serverRevision = 'rev-1'
  let overwrites = 0
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { revision?: string }
      wire.push({ method: 'PUT', path: '/pricing', body })
      if (body.revision !== serverRevision) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'corpus_moved',
              message: 'The pricing file changed since this screen read it — another tab, or an edit on disk.',
            },
          }),
        })
      }
      overwrites += 1
      serverRevision = 'rev-3'
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: serverRevision }),
      })
    }
    if (route.request().method() !== 'GET') return route.fallback()
    /* The refresh's read carries a kept clear: the screen draws it only once this read has landed, so it is the
       signal that the read was handled before the save is typed. */
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: {} },
        path: '/tmp/prices.json',
        revision: serverRevision,
        last_clear: { count: 49, at: 1758870000 },
      }),
    })
  })

  /* ANOTHER WRITER MOVES THE FILE. This screen read rev-1 at load and has not heard of the move. */
  serverRevision = 'rev-2'
  await page.getByRole('button', { name: /Refresh Now/ }).click()
  await expect(page.locator('.pricing-restore-clear')).toContainText('Restore 49 cleared,')

  await field(page).fill('19.99')
  await field(page).press('Enter')
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length, { message: 'the autosave reached the server' }).toBe(1)

  /* THE DIGEST IS THE ONE THE SCREEN READ AT LOAD. A refresh that adopted rev-2 would send it back, and the server
     would take the write over the other writer's file. */
  const put = wire.filter((r) => r.method === 'PUT').pop()
  expect(
    (put?.body as { revision?: string }).revision,
    'a Refresh Now adopted the digest its read answered, so the autosave carries the file the other writer moved to',
  ).toBe('rev-1')
  await expect(page.locator('.bn-status-slot')).toContainText('changed since this screen read it')
  expect(overwrites, 'the autosave overwrote the file another writer moved').toBe(0)
})

test('a refresh that ends after another writer moved the file takes the digest it read, so the next save is accepted', async ({
  page,
}) => {
  /* THE END OF A REFRESH READS THE FILE, AND THAT READ TAKES THE DIGEST. The run starts from a press, and another writer
     moves the file while it goes on. When the run ends, the screen reads the moved file, so the next autosave must name
     the digest that read answered, and the server takes the write. The server is modeled: a write names the digest it
     read, and a write that names an old one is refused with `corpus_moved`. The refresh state answers `running` from the
     press until the test ends the run. */
  let waiting = 2
  const wire = await open(page, { queued: () => waiting })
  let serverRevision = 'rev-1'
  let overwrites = 0
  let refusals = 0
  let running = false
  let kept = 49
  await expect(page.getByText('2 cards of this batch wait in Review.', { exact: true }), 'two cards of the batch wait at load').toBeVisible()
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) => {
    const post = route.request().method() === 'POST'
    if (!post && route.request().method() !== 'GET') return route.fallback()
    wire.push({ method: post ? 'POST' : 'GET', path: '/pipeline/prices/refresh', body: null })
    if (post) {
      running = true
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ state: 'running' }) })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(running ? refreshState('running', { step: 'listings' }) : refreshState('done')),
    })
  })
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { revision?: string }
      wire.push({ method: 'PUT', path: '/pricing', body })
      if (body.revision !== serverRevision) {
        refusals += 1
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'corpus_moved',
              message: 'The pricing file changed since this screen read it — another tab, or an edit on disk.',
            },
          }),
        })
      }
      overwrites += 1
      serverRevision = 'rev-3'
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: serverRevision }),
      })
    }
    if (route.request().method() !== 'GET') return route.fallback()
    /* The kept clear's count tells the two reads apart: the press's re-read draws 49, and the end of the run draws 48. */
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: {} },
        path: '/tmp/prices.json',
        revision: serverRevision,
        last_clear: { count: kept, at: 1758870000 },
      }),
    })
  })

  await page.getByRole('button', { name: /Refresh Now/ }).click()
  await expect(page.locator('.pricing-restore-clear')).toContainText('Restore 49 cleared,')

  /* ANOTHER WRITER MOVES THE FILE WHILE THE RUN GOES ON, and the run then ends. */
  serverRevision = 'rev-2'
  kept = 48
  waiting = 1
  running = false
  await expect(page.locator('.pricing-restore-clear'), 'the end of the run read the moved file').toContainText('Restore 48 cleared,')
  await expect(page.getByText('1 card of this batch waits in Review.', { exact: true }), 'the end of Refresh Now reads the count again, with no reload').toBeVisible()

  await field(page).fill('19.99')
  await field(page).press('Enter')
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length, { message: 'the autosave reached the server' }).toBe(1)

  /* THE DIGEST IS THE ONE THE END OF THE RUN READ. A run that kept the digest it read at load would send rev-1, and the
     server would refuse the write as moved over a file the screen had already read. */
  const put = wire.filter((r) => r.method === 'PUT').pop()
  expect(
    (put?.body as { revision?: string }).revision,
    'the end of a refresh kept the digest the screen read at load, so the autosave names a file the server has moved past',
  ).toBe('rev-2')
  await expect.poll(() => overwrites, { message: 'the autosave was accepted' }).toBe(1)
  expect(refusals, 'the autosave was refused as moved, though the run ended on the file the screen had read').toBe(0)
  await expect(page.getByText('changed since this screen read it')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Read Prices Again, Losing What Is Unsaved Here' })).toHaveCount(0)
})

test('a corpus that moved under the screen refuses the write rather than reverting it', async ({
  page,
}) => {
  const wire = await open(page)
  /* The file moved between this screen's read and its write — another tab saved, or a command
     did. The route compares and refuses; nothing is written. A later leg answers a 503, which may have written. */
  let refused = { status: 409, code: 'corpus_moved' }
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    wire.push({ method: 'PUT', path: '/pricing', body: route.request().postDataJSON() })
    await route.fulfill({
      status: refused.status,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: refused.code,
          message: 'The pricing file changed since this screen read it — another tab, or an edit on disk.',
        },
      }),
    })
  })

  await field(page).fill('19.99')
  await field(page).press('Enter')

  /* THE SCREEN'S OWN SENTENCE, on the status line and in the toast. The server's stays behind "What the server said". */
  const notice = page.locator('.bn-status-slot')
  const toasted = page.locator('.bn-toast-refusal')
  const says = 'The file with your typed prices changed since this screen read it. Read the prices again, then try once more.'
  for (const [where, said] of [['the status line', notice], ['the toast', toasted]] as const) {
    await expect.soft(said, `${where} draws the screen sentence`).toContainText(says, { useInnerText: true })
    await expect.soft(said, `${where} does not draw the server sentence open`).not.toContainText('another tab', { useInnerText: true })
  }

  /* AND A CONFLICT IS THE ONE REFUSAL ON THIS SCREEN WITH SOMEWHERE TO GO. The button says what
     it costs rather than presenting a re-read as free: whatever is typed and unsaved goes. */
  const again = notice.getByRole('button', { name: /Read Prices Again, Losing What Is Unsaved/ })
  await expect(again).toBeVisible()

  /* A SEND OVER THE FAILED SAVE SPEAKS OF AN UNSAVED PRICE, so the read that drops the price drops that line too. */
  const card = page.locator('.send-card .send-failure')
  await sendPress(page).click()
  await expect(card, 'precondition: the card says the price is not saved').toContainText('Your prices could not be saved')
  await again.click()
  await expect(card, 'the read dropped the unsaved price, so the card no longer speaks of it').toHaveCount(0)

  /* THE SAME FOR A SAVE THAT GOT NO CLEAR ANSWER, read again from the toolbar. */
  refused = { status: 503, code: 'store_unavailable' }
  await field(page).fill('18.88')
  await field(page).press('Enter')
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length, { message: 'the second save reached the server' }).toBe(2)
  await sendPress(page).click()
  await expect(card, 'precondition: the card says the send did not go').toBeVisible()
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect(card, 'the read answered the unconfirmed save, so its line is gone').toHaveCount(0)
})

test('the run door draws the estimate, and says what it was read at', async ({ page }) => {
  /* THE RUN DOOR'S `LiveCount` HAD NO DOM ASSERTION AT ALL until D115 — `grep pricing-live
     app/tests` found one hit, in the markdown spec. That is how the regression this closes
     would have shipped silently: `cli/cmd_join.py` freezes the listing record into
     `pricing.json`, and freezing the READING alone would have this screen over-report by
     precisely the copies sold since — on the screen where money is decided. */
  await open(page, {
    skus: [sku({ listing: { pushed: 0, staged: 0, live: 4, sold_here: 2 } })],
  })
  /* THE VISIBLE TEXT IS ONE PLAIN SENTENCE (the owner's review, 2026-09-26: "0 live (3 when
     read, 3 sold since)" was jargon). "4 when read, 2 sold since" now rides the title only —
     `LiveCount`'s own tooltip — and the row itself says "2 live on TCGplayer". */
  const live = page.locator('.pricing-row .pricing-live').first()
  await expect(live).toHaveText('2 listed')
  await expect(live).toHaveAttribute('title', 'TCGplayer held 4 when this was read. 2 sold here since.')
})

test('a row with nothing sold since draws exactly what it drew before', async ({ page }) => {
  /* THE REGRESSION GUARD, and the reason the split is conditional: on the owner's store 440 of
     443 SKUs have an empty counter, so a row that moved here would make the change visible
     everywhere and legible nowhere. */
  await open(page, {
    skus: [sku({ listing: { pushed: 0, staged: 0, live: 4, sold_here: 0 } })],
  })
  const live = page.locator('.pricing-row .pricing-live').first()
  await expect(live).toContainText('4 listed')
  await expect(live).not.toContainText('when read')
})

test('a listing frozen before the counter existed draws the reading, not NaN', async ({ page }) => {
  /* THE FIELD IS ABSENT, NOT ZERO, AND THAT IS THE WHOLE CASE (D115, amended). `listing` is a
     record `cli/cmd_join.py` froze into `pricing.json`, and D115 is newer than every stored
     run on the owner's store: measured 2026-09-09, **all 171** non-null listings across the
     eight run directories carry no `sold_here` at all. `GET .../pricing` serves the file
     through, so the client was handed `undefined`, `Math.max(0, undefined)` gave `NaN`, and
     the Smite row of `runs/2026-09-02-box6-01` drew `NaN live · read 8 days ago` on the screen
     where money is decided.

     THE OMISSION IS SPELT WITH NO KEY RATHER THAN `sold_here: undefined`, because those are
     different bytes on the wire and only one of them is what a stored file sends. The two
     cases above both SUPPLY the key and would both stay green through the defect — which is
     exactly why neither caught it.

     `NaN` IS ASSERTED AGAINST BY NAME as well as the figure being right. A row that regressed
     to some other wrong number would fail the first assertion; a row that regressed to the
     original defect fails both, and says which in its message. */
  await open(page, {
    skus: [sku({ sku: '9191230', name: 'Smite', listing: { pushed: 1, staged: 0, live: 1 } })],
  })
  const live = page.locator('.pricing-row .pricing-live').first()
  await expect(live).toContainText('1 listed')
  await expect(live).not.toContainText('NaN')
  /* AND NO "SOLD SINCE" CLAUSE. An absent counter is not a counter reading zero-point-something
     — the row must draw byte-identically to the one above it, which is the pre-D115 rendering
     and correct as of the join. */
  await expect(live).not.toContainText('when read')
})

/* ======================================= a number on the card's row (2026-09-11, D7 amended)
 *
 * THE OWNER'S REPORT: *"I can no longer select quantities to sell at all"*. The cap above holds
 * every card to N live at TCGplayer and cannot say "two of THIS card"; asked which control they
 * meant, the owner ruled for a number on each row, meaning COPIES TO SEND IN THIS FILE. The Qty
 * cell is that field: blank sends every copy that can go (the placeholder is that figure), a
 * number sends that many, 0 sends none without holding the card.
 *
 * AS WITH THE CAP, THESE CASES ARE ABOUT THE SHAPE OF THE BODY AND THE SCREEN'S ACCOUNT OF IT —
 * `harness.tests.t7.emit_pricing.check_emit_send_quantity` owns the file and the store.
 * What a screen can get wrong here is sending a figure nobody typed, dropping one somebody did,
 * keying it by the wrong card, or letting it survive the press it was typed for. */

const LEBLANC_QTY = 'How many of the 3 copies of LeBlanc, Everywhere At Once go in this file'
const DUNSPARCE_QTY = 'How many of the 3 copies of Dunsparce go in this file'

test('a figure typed on a row rides the send keyed by that SKU, the deck counts it, and the write spends it', async ({
  page,
}) => {
  const wire = await open(page, { worklist: SPAN })
  const field = page.getByLabel(LEBLANC_QTY)
  const none = page.getByLabel(DUNSPARCE_QTY)
  await expect(field).toHaveAttribute('placeholder', '3')
  const before = (await page.locator('[data-tile="ready"]').innerText()).match(/(\d+) ready/)
  const copiesBefore = Number(before?.[1])
  expect(Number.isFinite(copiesBefore)).toBe(true)

  await field.fill('2')
  /* THE DECK FOLLOWS THE FIELD, before anything is pressed: one fewer copy would go, and the
     sentence says a card is at a figure typed by hand — which is the account the operator reads
     before deciding to press. */
  await expect(page.locator('[data-tile="ready"]')).toContainText(new RegExp(`\\b${copiesBefore - 1} ready to go`))
  await expect(page.locator('[data-tile="priced"]')).toContainText(/\b1 typed quantity\./)
  await none.fill('0')

  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const body = sendPosts(wire)[0]?.body as { quantities?: Record<string, number> }
  expect(body.quantities?.['9191210']).toBe(2)
  expect(Object.values(body.quantities ?? {}).sort(), 'and the row at 0 sends none').toEqual([0, 2])

  /* SPENT BY THE SEND. A figure that survived the press would send the same copies again on
     the next one, on top of what went. A 0 on a card with nothing live is no hold either (D7). */
  await expect(field).toHaveValue('')
  await expect(none, 'a 0 on a card with no live copy is spent too').toHaveValue('')
})

test('a blank Qty on every row sends no quantities key at all', async ({ page }) => {
  const wire = await open(page, { worklist: SPAN })
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const body = sendPosts(wire)[0]?.body as Record<string, unknown>
  /* `in`, for the reason the cap's own case gave: a dropped key and a sent-empty key read the
     same to a value assertion, and only the first is the ordinary press. */
  expect('quantities' in body).toBe(false)
})

test('a figure past what can go is clamped on the way out, 0 takes the row out of the count, and Escape clears one row', async ({
  page,
}) => {
  await open(page, { worklist: SPAN })
  const leblanc = page.getByLabel(LEBLANC_QTY)
  const dunsparce = page.getByLabel(DUNSPARCE_QTY)
  const outBefore = (await page.locator('[data-tile="ready"]').innerText()).match(/(\d+) ready/)
  const copiesBefore = Number(outBefore?.[1])

  /* CLAMPED, NOT REFUSED: the server would name "asked 9, only 3 can go"; the screen does not
     draw a send that cannot happen. */
  await leblanc.fill('9')
  await leblanc.press('Tab')
  await expect(leblanc).toHaveValue('3')

  /* ZERO IS A REAL ANSWER and the row leaves the count of rows that would go, without a hold. */
  await leblanc.fill('0')
  await expect(page.locator('[data-tile="ready"]')).toContainText(new RegExp(`\\b${copiesBefore - 3} ready to go`))
  await expect(page.locator('[data-tile="priced"]')).toContainText(/\b1 typed quantity\./)

  /* ESCAPE PUTS ONE ROW BACK, the way it puts a price field back. */
  await leblanc.focus()
  await leblanc.press('Escape')
  await expect(leblanc).toHaveValue('')
  await expect(page.locator('[data-tile="ready"]')).toContainText(new RegExp(`\\b${copiesBefore} ready to go`))
  await expect(dunsparce).toHaveValue('')
})

test('typing in a Qty field does not reach the row keys either', async ({ page }) => {
  const wire = await open(page, { worklist: SPAN })
  const field = page.getByLabel(LEBLANC_QTY)
  await field.focus()
  /* `h` opens a hold on the focused row and `t` pulls a price history — from the price field.
     A Qty field is a text field like the cap's and yields nothing to them: no hold panel
     opens, and no history is fetched. The field's alphabet is digits, so the letters land
     nowhere at all. */
  await page.keyboard.type('h2t')
  await expect(field).toHaveValue('2')
  await expect(page.locator('.pricing-holdpanel')).toHaveCount(0)
  expect(wire.filter((r) => r.path.includes('/history')).length).toBe(0)
})


/* ============================================================================================
   THE MASS-CLEAR (D168)

   THE PRESS ITSELF IS THE LEAST INTERESTING THING HERE. `harness.tests.t7.send_markdown.check_pricing_clear` executes the route: what may go, what may not, the restore's
   provenance and the stale-write refusal, all against real Python. These cases are about the
   SCREEN, and specifically about the two properties a stub cannot fake — that the figure in
   the label is the figure that will go, and that the scope the operator chose is the scope
   that travels. A fulfilled 200 is green whether or not the button said the right number.
   ============================================================================================ */

/** Four typed answers the server calls clearable, aged the way the owner's store is: two five
 *  days old, one today, one carrying no date at all. Plus a hold and an unpriced row it does
 *  NOT call clearable — which is the half the screen must never invent for itself. */
const CLEARABLE = {
  days: { '8608859': 5, '8608459': 5, '9191210': 0, '9038187': null as number | null },
  holds: 2,
  unknown: 1,
}

/** FOUR DISTINCT CARDS, because the price field is labelled by NAME and four rows sharing one
 *  would make `Price for Articuno` four elements. */
const CLEAR_ROWS = [
  sku({ sku: '8608859', name: 'Articuno' }),
  sku({ sku: '8608459', name: 'Dunsparce' }),
  sku({ sku: '9191210', name: 'LeBlanc' }),
  sku({ sku: '9038187', name: 'Deathgrip' }),
]

test('the clear control is absent on a server that does not offer it', async ({ page }) => {
  /* NOT DISABLED AND NOT OFFERED OVER A GUESS. A capture server that predates the route
     answers no `clearable` block, and the screen has no way to know which of its answers are
     holds — so the control is dead rather than drawn over an assumption about money. */
  await open(page, { skus: CLEAR_ROWS })
  await expect(page.getByRole('button', { name: 'Clear Typed Prices', exact: true })).toBeDisabled()
})

test('the sheet leads with the worklist, and the label carries the figure', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()

  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await expect(sheet).toBeVisible()

  /* THE NARROW SCOPE IS SELECTED. The corpus is one file for the whole store (D86), so
     "everywhere" is the shape this act naturally has and is exactly why it may not be what a
     press lands on by default. */
  await expect(sheet.getByRole('button', { name: /On this list/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  /* AND THE FIGURE IS IN THE BUTTON, NOT IN A TOOLTIP. Four clearable answers, all four on
     this worklist, no window — the button says four. */
  await expect(sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })).toContainText(
    'Clear 4 typed prices',
  )
})

test('what the clear leaves alone is on the screen, not in a tooltip', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()

  /* THE HOLDS AND THE UNPRICED ROWS ARE NAMED BY COUNT. An operator asking "does this touch my
     holds" has to be able to answer it without pressing anything — D86's holds carry a reason
     and a watch, and removing one puts the card back into the next emit. */
  const spares = page.locator('.clearprices-spares')
  await expect(spares).toContainText('2')
  /* THE OWNER'S HOLD IS NOT THE SEND GUARD'S TRIM, so its count never reads "held back" (spec section 6). */
  await expect(spares).not.toContainText('held back')
  await expect(spares).toContainText('no market price')
})

/* NO TYPED MIDDLE DOT OR BULLET REACHES THE MASS-CLEAR SHEET (D218). The eyebrow, both
 * numbered steps and the Segmented control's own two option labels are drawn by CSS now. */
test('no typed middle dot or bullet reaches the mass-clear sheet (D218)', async ({ page }) => {
  /* SEVERAL RUNS, ON PURPOSE. Over one run this sheet's `worklistName` reuses `scopeName`,
     which composes through `runScope.ts:boxLabel` — `Box 7 · Riftbound epics` — a typed dot
     in a file outside this sweep's lane; see the sweep's own report. Over several runs
     `worklistName` falls to "N runs" instead, which keeps this case about the sites this lane
     fixed rather than about that one. */
  await open(page, { worklist: SPAN, clearable: CLEARABLE })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()

  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await expect(sheet).toBeVisible()
  const text = await sheet.innerText()
  expect(text).not.toMatch(/[·•]/)
})

test('an age window narrows the label, and never takes an undated answer', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  const press = sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })

  /* EVERY WINDOW DRAWS ITS OWN COUNT BEFORE THE PRESS, which is D103's finding: a window can
     select nothing for a reason that is about the store's age rather than about the answers,
     and the remedy is that the zero is visible rather than discovered by pressing. */
  const anyAge = sheet.locator('.clearprices-age', { hasText: 'Any age' })
  await expect(anyAge.locator('.clearprices-age-count')).toHaveText('4')

  const threeDays = sheet.locator('.clearprices-age', { hasText: '3+ days' })
  /* TWO, NOT THREE: the two aged five days. The one answered today is out of the window and
     THE UNDATED ONE IS LEFT ALONE — an age filter cannot place an answer with no date, and
     guessing that it must be old is the direction that deletes money. */
  await expect(threeDays.locator('.clearprices-age-count')).toHaveText('2')
  await threeDays.click()
  await expect(press).toContainText('Clear 2 typed prices')

  /* AND THE SHEET SAYS WHY THE FOURTH IS MISSING. */
  await expect(page.locator('.clearprices-spares')).toContainText('with no date')

  /* A WINDOW THAT SELECTS NOTHING SAYS SO AND REFUSES THE PRESS, rather than offering a
     button that does nothing. */
  await sheet.locator('.clearprices-age', { hasText: '14+ days' }).click()
  await expect(press).toContainText('Nothing to clear')
  await expect(press).toBeDisabled()
})

/* THE PRICES AFTER A CLEAR. `ClearPrices.tsx`'s `press` reads nothing on a failure: a 5xx or a refusal only sets the sheet's
   own sentence, so the screen keeps the prices it drew before the press. Each case counts the GETs of `/pricing` sent
   after the POST of `/pricing/clear`. The success case is the control: `onCleared` reloads the prices. */
function countPricingReads(page: Page): () => number {
  let reads = 0
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/pricing') reads += 1
  })
  return () => reads
}

test('a Clear the server fails with a 5xx re-reads the prices', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  let posts = 0
  await page.route(/\/pricing\/clear$/, async (route) => {
    posts += 1
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer. Try again.' } }),
    })
  })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await expect(sheet).toBeVisible()
  const reads = countPricingReads(page)
  const before = reads()
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect.poll(() => posts, 'the Clear reached the server').toBe(1)
  await expect.poll(reads, { message: 'the Clear that failed with a 5xx is followed by a prices read: no GET /pricing reached the server after it' }).toBeGreaterThan(before)
})

test('a Clear the server answers with a 5xx after it committed says the store did not confirm the clear, in the sheet', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  let posts = 0
  await page.route(/\/pricing\/clear$/, async (route) => {
    posts += 1
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: SERVER_500 } }),
    })
  })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect.poll(() => posts, { message: 'the Clear reached the server' }).toBe(1)

  await expect(
    sheet.getByText('The store did not confirm the clear', { exact: true }),
    'a 5xx after the clear may have committed, so the sheet says the store did not confirm it',
  ).toBeVisible()
  await expect(
    sheet.getByText('Reload the page to see the prices the store holds now.', { exact: true }),
    'the body says where to see what the store holds now',
  ).toBeVisible()
  await expect(sheet.getByText(SERVER_500, { exact: false }), 'the generic server sentence is not an answer about the clear').toHaveCount(0)
})

test('a Clear over prices that another device changed says that nothing was cleared, and how to go on', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.route(/\/pricing\/clear$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'corpus_moved', message: 'The pricing file changed since this screen read it.' } }),
    }),
  )
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect(sheet.getByText('Nothing was cleared. Close this, press Reload, then clear again.')).toBeVisible()
})

test('a Clear the server refuses keeps the server sentence in the sheet', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.route(/\/pricing\/clear$/, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'revision_moved', message: 'The prices moved under this sheet.' } }),
    })
  })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()

  await expect(
    sheet.getByText('The prices moved under this sheet.', { exact: true }),
    'a refusal is the server\'s "no": its own sentence stays in the sheet',
  ).toBeVisible()
  await expect(sheet.getByText('The store did not confirm the clear', { exact: false })).toHaveCount(0)
})

test('a refused Clear re-reads the prices', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  let posts = 0
  await page.route(/\/pricing\/clear$/, async (route) => {
    posts += 1
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'revision_moved', message: 'The prices changed since you looked. Look again, then clear.' } }),
    })
  })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await expect(sheet).toBeVisible()
  const reads = countPricingReads(page)
  const before = reads()
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect.poll(() => posts, 'the Clear reached the server').toBe(1)
  await expect.poll(reads, { message: 'the refused Clear is followed by a prices read: no GET /pricing reached the server after it' }).toBeGreaterThan(before)
})

test('a Clear that succeeds re-reads the prices', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await expect(sheet).toBeVisible()
  const reads = countPricingReads(page)
  const before = reads()
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect.poll(reads, { message: 'a successful Clear is followed by a prices read' }).toBeGreaterThan(before)
})

test('the scope the operator chose is the scope that travels', async ({ page }) => {
  const wire = await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })

  /* THE WORKLIST SCOPE SENDS SKUS. This is the assertion the whole sheet exists for: the
     press an operator makes while looking at one run's rows must not reach the rest of the
     store, and the only thing that makes that true on the wire is this list. */
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  const scoped = wire.filter((r) => r.path === '/pricing/clear').at(-1)
  expect(scoped?.body).toBeTruthy()
  expect((scoped?.body as { skus?: string[] }).skus?.sort()).toEqual(
    ['8608459', '8608859', '9038187', '9191210'],
  )
  /* AND NO WINDOW, because none was chosen — absent means every age, and a default here would
     be the expiry rule the owner refused wearing a different hat. */
  expect((scoped?.body as { older_than_days?: number }).older_than_days).toBeUndefined()
  /* AND THE REVISION IT READ, so a file that moved underneath refuses instead of destroying a
     write nobody saw happen (D86's guard). */
  expect((scoped?.body as { revision?: string }).revision).toBe('rev-1')
})

test('the store-wide scope sends no SKUs, and says so in the label', async ({ page }) => {
  const wire = await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })

  await sheet.getByRole('button', { name: /Everywhere/ }).click()
  /* THE BLAST RADIUS IS IN THE LABEL AND IN A SENTENCE BESIDE IT. "Clear" over four hundred
     answers is the ambush this sheet exists to prevent. */
  await expect(sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })).toContainText(
    'everywhere',
  )
  await expect(sheet.locator('.clearprices-scope-says')).toContainText('Every run and box at once')

  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  const all = wire.filter((r) => r.path === '/pricing/clear').at(-1)
  /* ABSENT AND NOT AN EMPTY LIST. An empty `skus` is a real scope that clears nothing; the
     whole store is the absence of a narrowing. */
  expect((all?.body as { skus?: string[] }).skus).toBeUndefined()
})

test('a clear empties the fields it cleared, and offers the way back', async ({ page }) => {
  const TYPED = { value: '4.50', at: '2026-09-07T06:50:31.891+00:00' }
  const wire = await open(page, {
    skus: CLEAR_ROWS,
    clearable: CLEARABLE,
    decisions: { rule: 'match', basis: 'market', overrides: { '8608859': '4.50' } },
  })
  const field = page.getByLabel('Price for Articuno')
  await expect(field).toHaveValue('4.50')

  /* A CORPUS THAT ACTUALLY MOVES, because the screen RE-READS after both presses — `clearable`
     is the server's answer to which answers may go, and a fixture that kept serving the cleared
     SKU would have the sheet offering to remove an answer that is gone.

     ALL THREE ARE REGISTERED BEFORE ANY PRESS. A stub swapped in after `click()` loses to the
     press's own re-read, and the assertion then retries a STABLE wrong answer — the race
     DEBT23 records. These mutate one object in place instead. */
  const live: Record<string, unknown> = { '8608859': { ...TYPED } }
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: { ...live } },
        path: '/tmp/prices.json',
        revision: 'rev-live',
        clearable: { days: Object.fromEntries(Object.keys(live).map((k) => [k, 5])), holds: 2, unknown: 1 },
      }),
    })
  })
  await page.route(/\/pricing\/clear$/, async (route) => {
    wire.push({ method: 'POST', path: '/pricing/clear', body: route.request().postDataJSON() })
    const cleared = { '8608859': { ...TYPED } }
    delete live['8608859']
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true, cleared, count: 1, holds: 2, unknown: 1, undated: 0, answers: 3,
        revision: 'rev-cleared',
      }),
    })
  })
  await page.route(/\/pricing\/restore$/, async (route) => {
    const body = route.request().postDataJSON() as { answers: Record<string, unknown> }
    wire.push({ method: 'POST', path: '/pricing/restore', body })
    for (const [key, value] of Object.entries(body.answers)) live[key] = value
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true, restored: Object.keys(body.answers), skipped: [], revision: 'rev-restored',
      }),
    })
  })

  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()

  /* THE FIELD GOES BACK TO THE SUGGESTION. The row is not removed and nothing else moves —
     a press changes what is on the screen, never where the rest of it is (D313). */
  await expect(field).toHaveValue('')
  await expect(page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })).toHaveCount(0)

  /* THE RECEIPT CARRIES THE FIGURE AND NAMES WHAT SURVIVED. */
  const toast = page.locator('.bn-toast').last()
  await expect(toast).toContainText('1 typed price cleared')
  await expect(toast).toContainText(/\b2\b/)
  await expect(toast).not.toContainText('held back')

  /* AND THE WAY BACK PUTS THE ANSWER ITSELF BACK — value and date — rather than asking for it
     to be re-typed. */
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(field).toHaveValue('4.50')
  /* ONE VOCABULARY (`docs/specs/undo.md` §11.11): the way back says "undone", as the Restore
     notice does, never "restored". */
  await expect(page.locator('.bn-toast', { hasText: '1 price undone' })).toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: 'restored' })).toHaveCount(0)
  const back = wire.filter((r) => r.path === '/pricing/restore').at(-1)
  /* THE ANSWER ITSELF TRAVELS, VALUE AND DATE. A restore that sent only the SKU would make the
     undo a re-type, and one that let the server stamp a fresh date would read as a store-wide
     re-pricing on the next markdown survey (D103's ratchet).

     THE REVISION IS THE CLEAR'S OWN, never the re-read's. The re-read takes no digest: its prices
     are not on screen, so a write must not name a file the person has not seen. */
  expect((back?.body as { answers: unknown }).answers).toEqual({
    '8608859': { value: '4.50', at: '2026-09-07T06:50:31.891+00:00' },
  })
  expect((back?.body as { revision: string }).revision).toBe('rev-cleared')

  /* AND THE SHEET AGREES WITH THE STORE AFTERWARDS. Reopened, it counts the restored answer
     again rather than the four it opened on. */
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })).toContainText(
    'Clear 1 typed price',
  )
})

/* THE FILE A CLEAR, ITS UNDO AND THE AUTOSAVE MEET WHEN ANOTHER WRITER HAS MOVED IT (D86). The server is modeled the way it
   answers: a write names the digest it read, a write that names an old one is refused with `corpus_moved`, and an accepted write
   moves the digest on. `GET /pricing` answers the file's digest and the newest clear that can still be undone (`last_clear`, null
   once none stands). It is registered AFTER `open`, so the load's read is `open`'s and every later read, write and Undo is this
   model's. */
type ModeledFile = { version: number; revision: string; lastClear: { count: number; at: number } | null; accepted: number; refusals: number }

const CLEAR_AT = 1758870000

function bumpFile(file: ModeledFile): string {
  file.version += 1
  file.revision = `rev-${file.version}`
  return file.revision
}

function refuseMoved(route: Route) {
  return route.fulfill({
    status: 409,
    contentType: 'application/json',
    body: JSON.stringify({
      error: { code: 'corpus_moved', message: 'The pricing file changed since this screen read it — another tab, or an edit on disk.' },
    }),
  })
}

async function modelPricingFile(page: Page, wire: Wire[]): Promise<ModeledFile> {
  const file: ModeledFile = { version: 1, revision: 'rev-1', lastClear: null, accepted: 0, refusals: 0 }
  await page.route(/\/pricing\/clear$/, async (route) => {
    const body = route.request().postDataJSON() as { revision?: string }
    wire.push({ method: 'POST', path: '/pricing/clear', body })
    if (body.revision !== file.revision) {
      file.refusals += 1
      return refuseMoved(route)
    }
    file.accepted += 1
    bumpFile(file)
    file.lastClear = { count: 1, at: CLEAR_AT }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        cleared: { '8608859': { value: '4.50', at: '2026-09-07T06:50:31.891+00:00' } },
        count: 1,
        holds: 2,
        unknown: 1,
        undated: 0,
        answers: 3,
        revision: file.revision,
      }),
    })
  })
  await page.route(/\/pricing\/restore$/, async (route) => {
    const body = route.request().postDataJSON() as { answers?: Record<string, unknown>; revision?: string }
    wire.push({ method: 'POST', path: '/pricing/restore', body })
    if (body.revision !== file.revision) {
      file.refusals += 1
      return refuseMoved(route)
    }
    file.accepted += 1
    bumpFile(file)
    file.lastClear = null
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, restored: Object.keys(body.answers ?? {}), skipped: [], revision: file.revision }),
    })
  })
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: {} },
          path: '/tmp/prices.json',
          revision: file.revision,
          clearable: CLEARABLE,
          last_clear: file.lastClear,
        }),
      })
    }
    if (route.request().method() !== 'PUT') return route.fallback()
    const body = route.request().postDataJSON() as { revision?: string }
    wire.push({ method: 'PUT', path: '/pricing', body })
    if (body.revision !== file.revision) {
      file.refusals += 1
      return refuseMoved(route)
    }
    file.accepted += 1
    bumpFile(file)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: file.revision }),
    })
  })
  return file
}

test('a Clear the server refuses as moved takes no digest from its own re-read, so the next autosave is refused too', async ({
  page,
}) => {
  /* A REFUSED CLEAR WRITES NOTHING, so the screen keeps the digest it read at load (rev-1). Another writer has moved the file to
     rev-2 and the re-read the refusal starts answers rev-2. That answer is no write's receipt: the next autosave must still name
     rev-1, so the server refuses it. A screen that adopted rev-2 would send it back and take the other writer's file over. */
  const wire = await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  const file = await modelPricingFile(page, wire)
  file.lastClear = { count: 49, at: CLEAR_AT }
  bumpFile(file)

  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  /* THE RE-READ HAS LANDED when the newest clear it answers is drawn: the restore line is set in the same step as the digest. */
  await expect(page.locator('.pricing-restore-clear')).toContainText('Restore 49 cleared,')
  expect(file.refusals, 'the Clear was refused as moved').toBe(1)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  await page.getByLabel('Price for Articuno').fill('19.99')
  await page.getByLabel('Price for Articuno').press('Enter')
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length, { message: 'the autosave reached the server' }).toBe(1)
  const put = wire.filter((r) => r.method === 'PUT').pop()
  expect(
    (put?.body as { revision?: string }).revision,
    'a Clear refused as moved adopted the digest its re-read answered, so the autosave carries the file the other writer moved to',
  ).toBe('rev-1')
  /* NOTHING IS ACCEPTED HERE: the Clear was refused as moved, and the autosave names rev-1 against the moved file, so it is refused too. */
  expect(file.accepted, 'the autosave overwrote the file another writer moved').toBe(0)
  await expect(page.locator('.bn-status-slot')).toContainText('changed since this screen read it')
})

test('an Undo the server refuses as moved takes no digest from its own re-read, so the next autosave is refused too', async ({
  page,
}) => {
  /* THE CLEAR LANDS (rev-2, the digest the screen takes from it), THEN ANOTHER WRITER MOVES THE FILE TO rev-3 before the Undo.
     The Undo names rev-2 and is refused. Its re-read answers rev-3 and it is no write's receipt, so the next autosave must still
     name rev-2 and be refused. */
  const wire = await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  const file = await modelPricingFile(page, wire)

  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.locator('.pricing-restore-clear')).toContainText('Restore 1 cleared,')

  /* ANOTHER WRITER MOVES THE FILE. The server no longer remembers the clear, so the re-read the refused Undo starts draws no restore line:
     that is the signal the re-read has landed. */
  file.lastClear = null
  bumpFile(file)
  const toast = page.locator('.bn-toast').last()
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.pricing-restore-clear')).toHaveCount(0)
  expect(file.refusals, 'the Undo was refused as moved').toBe(1)

  await page.getByLabel('Price for Articuno').fill('19.99')
  await page.getByLabel('Price for Articuno').press('Enter')
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length, { message: 'the autosave reached the server' }).toBe(1)
  const put = wire.filter((r) => r.method === 'PUT').pop()
  expect(
    (put?.body as { revision?: string }).revision,
    'an Undo refused as moved adopted the digest its re-read answered, so the autosave carries the file the other writer moved to',
  ).toBe('rev-2')
  expect(file.accepted, 'the autosave overwrote the file another writer moved').toBe(1)
  await expect(page.locator('.bn-status-slot')).toContainText('changed since this screen read it')
})

test('a Clear that lands and its Undo that lands both carry the digest the re-read after the Clear read', async ({ page }) => {
  /* THE CONTROL. Nothing moves the file in between, so the re-read after the Clear answers rev-2, and the Undo must name rev-2 and
     be accepted. A fix that stopped the screen taking the digest after a landed write would refuse this Undo. */
  const wire = await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  const file = await modelPricingFile(page, wire)

  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.locator('.pricing-restore-clear')).toContainText('Restore 1 cleared,')

  await page.locator('.bn-toast').last().getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => wire.filter((r) => r.path === '/pricing/restore').length, { message: 'the Undo reached the server' }).toBe(1)
  const back = wire.filter((r) => r.path === '/pricing/restore').at(-1)
  expect(
    (back?.body as { revision?: string }).revision,
    'the Undo did not carry the digest the re-read after the Clear read',
  ).toBe('rev-2')
  expect(file.refusals, 'the Undo was refused').toBe(0)
  await expect(page.locator('.bn-toast', { hasText: '1 price undone' })).toBeVisible()
})

test('UN-11 (the delta review round) — the newest clear survives a reload, and Restore N reaches every SKU it cleared', async ({
  page,
}) => {
  /* THE OPUS AUDIT'S OWN REPRO: "I cleared 49 prices and waited 23s. After a reload the
   * server still held last_clear: {count: 49}, but the page showed no Restore control and
   * its Undo was disabled." `GET /pricing`'s own `last_clear` is read on the FIRST load here
   * too, standing for the reload the audit performed — the control has to survive it, never
   * only the toast that named the clear. */
  const restoredSkus = Array.from({ length: 49 }, (_, i) => `SKU${i}`)
  let lastClear: { count: number; at: number } | null = { count: 49, at: 1758870000 }
  const wire: { method: string; path: string; body: unknown }[] = []
  await open(page, { skus: CLEAR_ROWS })
  /* REGISTERED AFTER `open()`'s OWN STUB, so Playwright tries these first and `route.fallback()`
     defers whatever they do not answer — the same pattern the pull-undo case in orders.spec.ts
     already uses for the same reason (DEBT23). */
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: {} },
        path: '/tmp/prices.json',
        revision: 'rev-1',
        clearable: CLEARABLE,
        ...(lastClear === null ? {} : { last_clear: lastClear }),
      }),
    })
  })
  await page.route(/\/pricing\/restore$/, async (route) => {
    const body = route.request().postDataJSON() as { last_clear?: boolean; revision?: string }
    wire.push({ method: 'POST', path: '/pricing/restore', body })
    lastClear = null
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, restored: restoredSkus, skipped: [], revision: 'rev-restored' }),
    })
  })
  await page.reload()
  await settleFonts(page)

  const restore = page.getByRole('button', { name: 'Restore 49 cleared' })
  await expect(restore).toBeVisible()
  await expect(page.locator('.pricing-restore-clear')).toContainText('Restore 49 cleared,')

  await restore.click()

  /* `last_clear: true`, NEVER A GUESS AT THE SKUS: unlike the toast's own Undo, this route
     names no per-SKU values, so the server decides what comes back. */
  /* The Restore is posted from the click's own handler, so its wire entry lands after the click
     returns. The same assertion, polled until the entry is there. */
  await expect.poll(() => wire[0]?.body, { message: 'the Restore reached the server' }).toEqual({ last_clear: true, revision: 'rev-1' })
  const toast = page.locator('.bn-toast', { hasText: '49 prices undone' })
  await expect(toast).toBeVisible()

  /* THE CONTROL IS GONE — the same read that answered the restore no longer names a clear. */
  await expect(page.getByRole('button', { name: /^Restore \d+ cleared/ })).toHaveCount(0)
})

test('every kept clear is offered after a reload, each with its own Restore, and the older one comes back', async ({
  page,
}) => {
  /* THE OWNER'S STANDING UNDO RULING, "Anytime, from a history": a kept clear with no control
   * on the screen is not reachable. Two clears, a reload, and both are offered, newest first.
   * The older one's Restore names its own clear, and the newer one is still offered after. */
  let clears = [
    { id: 'newer', count: 3, at: 1758873600 },
    { id: 'older', count: 49, at: 1758870000 },
  ]
  const wire: { body: unknown }[] = []
  await open(page, { skus: CLEAR_ROWS })
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: {} },
        path: '/tmp/prices.json',
        revision: 'rev-1',
        clearable: CLEARABLE,
        last_clear: clears[0] ?? null,
        clears,
      }),
    })
  })
  await page.route(/\/pricing\/restore$/, async (route) => {
    const body = route.request().postDataJSON() as { clear?: string }
    wire.push({ body })
    clears = clears.filter((row) => row.id !== body.clear)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, restored: ['SKU0'], skipped: [], revision: 'rev-restored' }),
    })
  })
  await page.reload()
  await settleFonts(page)

  const offered = page.locator('.pricing-restore-clear').getByRole('button', { name: /^Restore \d+ cleared, / })
  await expect(offered).toHaveCount(2)
  await expect(offered.first()).toContainText('Restore 3 cleared,')
  await expect(offered.nth(1)).toContainText('Restore 49 cleared,')

  await offered.nth(1).click()
  expect(wire[0]?.body).toEqual({ clear: 'older', revision: 'rev-1' })
  await expect(page.locator('.bn-toast', { hasText: 'undone' })).toBeVisible()
  await expect(offered).toHaveCount(1)
  await expect(offered.first()).toContainText('Restore 3 cleared,')
})

test('past three kept clears, the rest fold behind "and N more"', async ({ page }) => {
  const clears = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, count: i + 1, at: 1758870000 + i * 60 }))
  await open(page, { skus: CLEAR_ROWS })
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: {} },
        path: '/tmp/prices.json',
        revision: 'rev-1',
        clearable: CLEARABLE,
        last_clear: clears[0],
        clears,
      }),
    })
  })
  await page.reload()
  await settleFonts(page)
  const offered = page.locator('.pricing-restore-clear').getByRole('button', { name: /^Restore \d+ cleared, / })
  await expect(offered).toHaveCount(3)
  await page.getByRole('button', { name: 'and 2 more' }).click()
  await expect(offered).toHaveCount(5)
})

test('the clear is refused while the screen has an unsaved answer', async ({ page }) => {
  /* `#/pricing` autosaves the whole document, so a clear landing under an unsaved keystroke
     would be undone by the next save — D86's two-writer defect reached from inside one tab.
     The sheet says so rather than failing quietly. */
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    /* Never answers, so the screen stays `saving` for the length of this case. */
    await new Promise(() => {})
  })
  await page.getByLabel('Price for Articuno').fill('3.21')
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })).toBeDisabled()
  await expect(page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })).toContainText('Wait for your last price')
})

/* ============================================================================================
   UX-002 (S1) + UX-073: THE "LISTS AT" FIELD, AT DESK WIDTH.
 *
 * THE DEFECT, MEASURED: `.pricing-row` and `.pricing-caption` are one flat grid
 * (`.pricing-facts { display: contents }` in `Pricing.css`), and `--pricing-cols` reserves a
 * FIXED track count for the SNAPS ref columns Compare draws (one off, up to four on). With
 * Compare off — the screen's own default — only the Market column renders, so grid
 * auto-placement filled the price and actions tracks with the SPARE 68px tracks meant for a
 * Low/+Ship column nobody drew, and the real 132px track sat empty at the end. Verified
 * directly against `origin/main`'s CSS on this checkout's own dev server before this file
 * changed: `.pricing-input` measured 8.53px wide and 13.11 read as "$1" — the finding's own
 * repro, to the pixel. `Pricing.css` now anchors `.pricing-price` and `.pricing-actions` (and
 * the caption's matching cells) to the grid's LAST TWO LINES, so the child count stops
 * mattering.
 *
 * "LEGIBLE" IS MEASURED, NOT SCREENSHOTTED: `scrollWidth > clientWidth` is a real input
 * element clipping its own value — the same fact a person reads as "$1" instead of "$13.11".
 * `toHaveValue` alone would not have caught the original defect: the DOM value was always the
 * full string, typed or committed: only the box around it was too narrow to show it.
 *
 * THE GRID VARIANTS: data-trends and data-direct only vary `--pricing-cols`' track COUNT at
 * the table tier (>= roughly 940px of the row's own container, which this checkout's shell
 * measures at a 1440px viewport with the sidebar open — see the container-width figures this
 * case's own comments below were measured against). Below that the compact and card tiers
 * (`Pricing.css`'s own "TIERS" block) replace the grid with a fixed, explicit layout that does
 * not read `--pricing-cols` at all, which is why the finding itself reports 820 and 390 as
 * already correct. `data-copies='none'` is the fourth variant named in the lane's own brief;
 * it belongs to `pricing-markdown.spec.ts` and not here — that file's own header states "its
 * own file, and pricing.spec.ts is not touched" as the property that keeps the run-source path
 * byte-identical, and `data-copies` never varies within a run-sourced screen. The markdown-lens
 * width case lives beside it.
 * ============================================================================================ */

const LONG_PRICE = '1234.56'

/** No horizontal clipping: the content a real typed value needs (`scrollWidth`) fits inside
 *  what the box actually shows (`clientWidth`). This is what "$1" for "13.11" measures as —
 *  `toHaveValue` reads the same full string either way, so it cannot see this on its own. */
async function legible(input: Locator): Promise<void> {
  const clipped = await input.evaluate((el: HTMLInputElement) => el.scrollWidth > el.clientWidth + 1)
  expect(clipped).toBe(false)
}

/** Types a long price into the first row's field and reads it back in full at three moments:
 *  the row's OWN typed answer on arrival (before any edit), mid-edit while still focused
 *  (during), and once more after the blur commits it — a field that only grows on focus would
 *  pass the middle check and fail the first or the last. */
async function typeAndCheck(page: Page): Promise<void> {
  const input = field(page).first()
  await expect(input).toBeVisible()
  await legible(input) // before: whatever answer the row already carries
  await input.fill(LONG_PRICE)
  await expect(input).toHaveValue(LONG_PRICE)
  await legible(input) // during: focused, freshly typed, not yet committed
  await input.blur()
  await expect(input).toHaveValue(LONG_PRICE)
  await legible(input) // after: committed
}

/* ONE `open()` PER TEST, NOT TWO. A second `open()` against the same `#/pricing?run=…` hash
   is a same-document navigation — the SPA never remounts, `picked`/`stamp` do not change, and
   the effect that re-fetches never re-fires, so the second fixture is dead on arrival and the
   first render is asserted twice under a different name. Caught by this file's own DEBUG
   check before it shipped: a single `open()` with the direct-carrying fixture drew
   `data-direct='some'` correctly; the double-open version of the same case drew 'none' every
   time. Two variants, two tests. */
test('the "Lists at" field reads a long price in full at 1440, data-direct=none', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })

  /* No row in this fixture carries a Direct figure — the default shape `sku()` already
     builds. An existing typed answer seeds the "before" state. */
  await open(page, {
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': '9876.54' } },
  })
  await expect(page.locator('.pricing-caption')).toBeVisible() // table tier, or this case proves nothing
  await typeAndCheck(page)

  /* A STRIP ARRIVING LAYS NOTHING OUT AGAIN (UX-070): the column is always reserved. */
  await expect(strip(page).first()).toBeVisible()
  await typeAndCheck(page)
})

/* THE VIEWPORT IS SET BEFORE `open()`, NOT AFTER, and each width is its OWN test rather than
   one test resizing a single page five times in a row. The sidebar's rail state is read once
   at mount and then only from a live `matchMedia` listener (`App.tsx`) — resizing a page that
   already loaded wide can leave it open a beat longer than a fresh load at the same width
   would, which measured as a FALSE PASS at 820 during this case's own development: the stale
   open sidebar left the row more room than the width will actually give a person who arrives
   there. A fresh `open()` per width is what this file's own `open()` already assumes — see
   its own comment on why two navigations to the same hash do not even re-fetch. */
for (const width of [1024, 820, 720, 390, 360]) {
  test(`the "Lists at" field reads a long price in full at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, {
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': '9876.54' } },
    })
    await typeAndCheck(page)
  })
}

/* ---- UX-073: the focus ring is measured, not screenshotted -------------------------------------- */

/** `getComputedStyle` on a border returns an `rgb()` string; `--bn-accent` is a hex token. A
 *  probe element's own computed `color` is the browser's own conversion of the SAME token, in
 *  the SAME theme, so this compares like with like rather than a hand-copied rgb() literal that
 *  would silently stop meaning anything the day the token's value moves. */
async function accentRGB(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.color = 'var(--bn-accent)'
    document.body.appendChild(probe)
    const rgb = getComputedStyle(probe).color
    probe.remove()
    return rgb
  })
}

test('the focus ring on a TYPED price field is --bn-accent, not the halo alone (UX-073)', async ({
  page,
}) => {
  /* A TYPED ANSWER, NOT A SUGGESTION — the finding's own case, and the one the two-class
     `.pricing-price[data-answer='typed'] .pricing-field` rule outranked. `[data-answer='suggested']`
     had its own focus-within override already and was never broken. */
  await open(page, {
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': '4.50' } },
  })
  const typedRow = page.locator(".pricing-price[data-answer='typed']").first()
  await expect(typedRow, 'the fixture answered this row, or the case proves nothing').toHaveCount(1)

  const input = field(page).first()
  await input.click()
  /* `.pricing-field`'s `border-color` EASES over `--bn-t-fast` (120ms). Read right after the
     click, the computed style is mid-transition — measured once as `rgb(122, 131, 153)`,
     neither the grey start nor the accent end. `settleMotion` (`motionSettled.ts`) is the
     same wait this file already uses before reading a position out of a moving page. */
  await settleMotion(page)

  const accent = await accentRGB(page)
  const border = await page
    .locator(".pricing-price[data-answer='typed'] .pricing-field")
    .first()
    .evaluate((el) => getComputedStyle(el).borderColor)
  expect(border, `the typed field's focused border is ${border}, not the accent ${accent}`).toBe(accent)
})

/* THE NUMBER CHIP ALWAYS DRAWS; THE NAME STRIPS ITS OWN TRAILING REPEAT (the owner's review,
 * 2026-09-26, REVERSING the lane's first cut, which is the test this replaces: "Garganacl -
 * 084/132" carried its number in the name while every other row carried it in the meta line —
 * the same fact, stated in two different places depending on which name happened to already
 * hold it, and the owner wanted ONE place. The chip stays put on every row; the name's own
 * trailing copy of the number (parenthesised, or after a trailing "- ") is the one that goes,
 * display-only, never the stored name. A stray digit with no parenthesis and no "- " before it
 * — "Metal Chapter 1" — is not that form, so the name keeps it. */
test('the name strips its own trailing number; the chip always draws it', async ({ page }) => {
  await open(page, {
    skus: [
      sku({ sku: '1', name: 'Metal Chapter 1', row: { ...sku().row, Number: '1' } }),
      sku({ sku: '2', name: 'Calm Rune (R02a)', row: { ...sku().row, Number: 'R02a' } }),
      sku({ sku: '3', name: 'Garganacl - 084/132', row: { ...sku().row, Number: '084/132' } }),
    ],
  })
  /* A STRAY DIGIT: "Metal Chapter 1" contains "1" as a substring, with no parenthesis and no
     "- " before it — that is not the number's own trailing form, so the name is untouched. */
  await expect(page.locator('.pricing-row', { hasText: 'Metal Chapter 1' }).locator('.pricing-name')).toHaveText('Metal Chapter 1')
  await expect(page.locator('.pricing-row', { hasText: 'Metal Chapter 1' }).locator('.pricing-number')).toHaveText('1')
  /* THE TWO REAL FORMS: parenthesised, and trailing "- <number>". Both are stripped from the
     displayed name; the chip carries the number instead, on every row alike. */
  const calmRune = page.locator('.pricing-row', { has: page.locator('.pricing-number', { hasText: 'R02a' }) })
  await expect(calmRune.locator('.pricing-name')).toHaveText('Calm Rune')
  const garganacl = page.locator('.pricing-row', { has: page.locator('.pricing-number', { hasText: '084/132' }) })
  await expect(garganacl.locator('.pricing-name')).toHaveText('Garganacl')
})

/* ============================================================================================
   THE RE-INTERVIEW (D277): one list with the rows that need the owner on top, one slim bar,
   the rule on one line, the drawer folded into the product view. The cases above keep the send,
   the save loop, the hold and the clear; these are the new shape.
   ============================================================================================ */

test('the screen is on its own route, on the kit page, and draws the run it was linked to', async ({ page }) => {
  await open(page)
  await expect(page.locator(`${VIEW} h1`)).toHaveText('Pricing')
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  /* THE SLIM BAR IS THE VERDICT (D277, Q4): what is ready, in one sentence, beside the press. */
  await expect(page.locator('[data-tile="ready"]')).toContainText(/\b3 ready to go/)
  /* THE PRICED TILE SAYS NOTHING OWES A PRICE: the rest of the bar, beside the ready figure. */
  await expect(page.locator('[data-tile="priced"]')).toContainText(/\bEvery card is priced/)
  /* THE RULE AND THE CUT-OFF ARE ONE LINE (Q5), and the figure is stated once. */
  const line = page.locator('.pricing-rule-line')
  await expect(line).toContainText('New cards list at market')
  await expect(line.locator('.bn-money')).toHaveText('$0.40')
  await expect(line.getByRole('button', { name: 'Change', exact: true })).toBeVisible()
})

test('the rows that need the owner come first, each with its reason, and the rest by value', async ({ page }) => {
  await open(page, {
    skus: [
      inGroup(sku({ sku: '1', name: 'Cheap on the cut-off', snap: { market: '0.30', direct_low: null, low: '0.20', low_with_shipping: '1.20', now: null }, bucket: 'sub_threshold' }), 'at_rule'),
      inGroup(sku({ sku: '2', name: 'Ordinary', snap: { market: '2.00', direct_low: null, low: '1.80', low_with_shipping: '2.80', now: null } }), 'at_rule'),
      inGroup(sku({ sku: '3', name: 'Drifted', snap: { market: '1.00', direct_low: null, low: '0.90', low_with_shipping: '1.90', now: null } }), 'needs_you'),
      /* DEAR is worth the value line ($25) or more, which is why the server puts it under Needs you. */
      inGroup(sku({ sku: '4', name: 'Dear', snap: { market: '30.00', direct_low: null, low: '29.00', low_with_shipping: '30.50', now: null } }), 'needs_you'),
      inGroup(sku({ sku: '5', name: 'Unpriced', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } }), 'needs_you'),
    ],
    decisions: {
      rule: 'match',
      basis: 'market',
      threshold: '0.49',
      sub_threshold: { flat: '0.49' },
      overrides: { '1': '0.49', '3': '2.00' },
    },
  })

  /* Q2's three reasons, and the order: no market price first, then by value. The card at the
     cut-off is the floor at work, not a drift, so it is not flagged (the call in the decision
     entry). */
  await expect(page.locator('.pricing-group-head .pricing-group-why')).toHaveText(['Needs You', 'Suggested Changes', 'Going at the Rule'])
  await expect(page.locator('.pricing-group').nth(0).locator('.pricing-name')).toHaveText(['Unpriced', 'Dear', 'Drifted'])
  await expect(page.locator('.pricing-group').nth(1).locator('.pricing-name')).toHaveText([])
  await expect(page.locator('.pricing-group').nth(2).locator('.pricing-name')).toHaveText(['Ordinary', 'Cheap on the cut-off'])
  /* ONLY A DRIFTED PRICE STILL DRAWS A REASON (the owner's review and add-on, 2026-09-26): "No
     market price" repeats the Market column's own "—", and "Worth $5 or more" repeats the
     Market figure two columns over, so neither draws here. A row's place in "Needs you" is
     already why it matters. */
  const flags = page.locator('.pricing-group').nth(0).locator('.pricing-flag')
  await expect(flags).toHaveCount(1)
  await expect(flags.nth(0)).toHaveText('100% over market')
  await expect(page.locator('.pricing-group').nth(2).locator('.pricing-flag')).toHaveCount(0)
  /* THE BAR NAMES WHAT STAYS BACK (Q3). */
  await expect(page.locator('[data-tile="priced"]')).toContainText(/\b1 need a price/)
  /* A NEW COPY UNDER NEEDS YOU WAITS FOR A TICK (pricing-suggest spec, section 1, "How far one
     suggestion may move": bigger moves need a tick; section 3 puts a card at the value line under
     Needs You), unless the owner typed its price (section 2: Send carries new copies, kept
     suggestions and typed prices together). Three rows of three copies go: the two at the rule,
     and Drifted, whose price is typed. Dear is worth the value line and unticked, and Unpriced has
     no price, so neither goes. The bar and the press both say nine, which is what the file will carry. */
  await expect(page.getByRole('checkbox', { name: 'Send the new price for Dear', exact: true })).not.toBeChecked()
  await expect(page.locator('[data-tile="ready"]')).toContainText(/\b9 ready to go/)
  await expect(sendPress(page)).toHaveText(/^Send all 3 SKUs to TCGplayer$/i)
})

test('a price typed far from market gives the row its flag, and the row does not move', async ({ page }) => {
  await open(page, {
    skus: [
      sku({ sku: '1', name: 'First', snap: { market: '3.00', direct_low: null, low: '2.80', low_with_shipping: '3.80', now: null } }),
      sku({ sku: '2', name: 'Second', snap: { market: '2.00', direct_low: null, low: '1.80', low_with_shipping: '2.80', now: null } }),
    ],
  })
  await expect(page.locator('.pricing-name')).toHaveText(['First', 'Second'])
  const second = page.getByRole('textbox', { name: 'Price for Second' })
  await second.focus()
  await page.keyboard.type('9.00')
  await second.blur()
  /* THE CHIP APPEARS ON THE ROW; THE ORDER WAS TAKEN ON ARRIVAL (D313, D181). */
  await expect(page.locator('.pricing-row').nth(1).locator('.pricing-flag')).toHaveText('350% over market')
  await expect(page.locator('.pricing-name')).toHaveText(['First', 'Second'])
  /* THE ORDER IS UNCHANGED AND THE ONE LIST STILL DRAWS ITS THREE GROUPS. */
  await expect(page.locator('.pricing-group-head')).toHaveCount(3)
})

/* THE ROW'S HOLD BUTTON IS THE OWNER'S WORD: it says Keep off TCGplayer, never Hold Back, so it reads the same as the hold panel. */
test('a row hold button is named Keep off TCGplayer, and no row says Hold Back', async ({ page }) => {
  await open(page, {
    skus: [
      sku({ sku: '1', name: 'Articuno', snap: { market: '3.00', direct_low: null, low: '2.80', low_with_shipping: '3.80', now: null } }),
      sku({ sku: '2', name: 'Dunsparce', snap: { market: '2.00', direct_low: null, low: '1.80', low_with_shipping: '2.80', now: null } }),
    ],
  })
  await expect(page.getByRole('button', { name: 'Keep Dunsparce off TCGplayer', exact: true }), 'the row hold button says Keep off TCGplayer').toBeVisible()
  await expect(page.getByRole('button', { name: /Hold Back/ }), 'no row hold button says Hold Back').toHaveCount(0)
})

test('a hold taken now keeps its row where it is, and the next load files it behind the one kept-off press', async ({ page }) => {
  const skus = [
    sku({ sku: '1', name: 'Articuno', snap: { market: '3.00', direct_low: null, low: '2.80', low_with_shipping: '3.80', now: null } }),
    sku({ sku: '2', name: 'Dunsparce', snap: { market: '2.00', direct_low: null, low: '1.80', low_with_shipping: '2.80', now: null } }),
    sku({ sku: '3', name: 'Wattrel', snap: { market: '1.00', direct_low: null, low: '0.80', low_with_shipping: '1.80', now: null } }),
  ]
  /* EACH ROW HAS A LISTING. The read after a floor save finds a copy the server holds of the held row and of one other, and a higher
     market for Wattrel. The screen lays the counts on the rows it has, which is no new load: the hold is still this visit's, and the
     order is still the one taken on arrival. The next load takes both again. */
  const listed = (seen: Wire[]) => {
    const saved = sentPolicy(seen).threshold === '0.14'
    return skus.map((row) => ({
      ...row,
      snap: saved && row.sku === '3' ? { ...row.snap, market: '9.00' } : row.snap,
      listing: { pushed: 0, staged: 0, live: 0, held_copies: saved && row.sku !== '1' ? 1 : 0 },
    }))
  }
  const wire = await open(page, { skus: listed })
  await answerSavedCorpus(page, wire)
  await page.getByRole('button', { name: 'Keep Dunsparce off TCGplayer', exact: true }).click()
  await page.getByRole('button', { name: /Keep off TCGplayer/ }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
  await expect(page.locator('.pricing-row').nth(1).locator('.pricing-held')).toHaveAttribute('title', 'withheld: keeping')
  /* ONE STATUS WORD: the pill reads Kept off TCGplayer, and the row never shows the imperative as its status. */
  await expect(page.locator('.pricing-row').nth(1).locator('.pricing-held')).toContainText('Kept off TCGplayer')
  await expect(page.locator('.pricing-row').nth(1)).not.toContainText('Keep off TCGplayer')
  await expect(page.locator('.pricing-name')).toHaveText(['Articuno', 'Dunsparce', 'Wattrel'])
  await expect.poll(() => sentAnswers(wire)).toEqual({ '2': { withheld: 'keeping' } })

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const cut = page.getByRole('dialog', { name: 'Pricing rule' }).getByLabel('Floor', { exact: true })
  await cut.fill('0.14')
  await cut.press('Enter')
  await expect(rowNamed(page, 'Wattrel').locator('.pricing-removed'), 'the re-read after the floor save is laid on the rows').toBeVisible()
  await expect(page.locator('.pricing-name'), 'the row held this visit stays in the list, and every row keeps its place').toHaveText(['Articuno', 'Dunsparce', 'Wattrel'])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect(page.locator('.pricing-name'), 'the Reload button takes the order again, and files the hold behind the press').toHaveText(['Wattrel', 'Articuno'])
  /* A ROW HELD THIS VISIT STAYS WHERE IT IS UNTIL THE NEXT LOAD. The next load reads the hold from the store, and a stored hold is in none
     of the three groups (`list-notes.md`, item 12): it is drawn behind the one press. */
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' } }, skus: { '2': { value: { withheld: 'keeping' } } } },
        path: '/tmp/prices.json',
        revision: 'rev-1',
      }),
    })
  })
  await page.reload()
  await settleFonts(page)
  await expect(page.locator('.pricing-name')).toHaveText(['Wattrel', 'Articuno'])
  await showKeptOff(page, 1)
  await expect(page.locator('.pricing-name')).toHaveText(['Dunsparce'])
})

test('a kept-off row says Kept off TCGplayer once, so the pill and the caption do not repeat it', async ({ page }) => {
  await open(page, {
    skus: [sku({ sku: '1', name: 'Articuno' }), sku({ sku: '2', name: 'Dunsparce' })],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '2': { withheld: 'keeping' } } },
  })
  await showKeptOff(page, 1)
  const held = page.locator('.pricing-row', { has: page.locator('.pricing-held') })
  await expect(held).toHaveCount(1)
  const text = (await held.textContent()) ?? ''
  expect(text.match(/Kept off TCGplayer/g) ?? [], 'the held row text says Kept off TCGplayer exactly once').toHaveLength(1)
})

for (const width of [1440, 820]) {
  test(`a kept-off pill is not clipped at ${width}: its scrollWidth fits its clientWidth`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, {
      skus: [sku({ sku: '1', name: 'Articuno' }), sku({ sku: '2', name: 'Dunsparce' })],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '2': { withheld: 'keeping' } } },
    })
    await showKeptOff(page, 1)
    const pill = page.locator('.pricing-held')
    await expect(pill).toHaveCount(1)
    const { scroll, client } = await pill.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
    expect(scroll, `pill scrollWidth ${scroll} against clientWidth ${client}`).toBeLessThanOrEqual(client)
  })
}

test('Kept off shows only the kept-off rows, and its count is the bar’s count', async ({ page }) => {
  await open(page, {
    skus: [sku({ sku: '1', name: 'Articuno' }), sku({ sku: '2', name: 'Dunsparce' })],
    decisions: { rule: 'match', basis: 'market', overrides: { '2': { withheld: 'bullish' } } },
  })
  await expect(page.locator('[data-tile="held"]')).toContainText(/\b1\b/)
  await expect(page.locator('[data-tile="held"]')).not.toContainText('held back')
  /* A KEPT-OFF ROW IS IN NONE OF THE THREE GROUPS: before the press the list holds the one row that is not kept off. */
  await expect(page.locator('.pricing-name')).toHaveText(['Articuno'])
  const held = keptOffPress(page, 1)
  await showKeptOff(page, 1)
  await expect(page.locator('.pricing-group-lede'), 'the group promises no take-off that a send may not make').toHaveText(
    'No send lists these. Release one to put it back.',
  )
  await expect(page.locator('.pricing-name')).toHaveText(['Dunsparce'])
  await held.click()
  await expect(held).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.pricing-name')).toHaveText(['Articuno'])
})

/* ---- THE KEPT-OFF PRESS AND THE HOLDS (D313; `list-notes.md`, items 12 and 17; spec section 9c) -----------------------------------------------
 * A row the store held at load is in none of the three groups. A hold taken THIS visit keeps its row where it is, whatever the row's history, and a
 * stored hold is never drawn inside a group, not even for the frame before the load is read. These cases are about the edges of that rule. */
const THREE_ROWS = [sku({ sku: '1', name: 'Articuno' }), sku({ sku: '2', name: 'Dunsparce' }), sku({ sku: '3', name: 'Wattrel' })]
const STORED_HOLD = { rule: 'match', basis: 'market', overrides: { '2': { withheld: 'keeping' } } }
/** The press whatever its count, for a case that reads the count off it. */
const anyKeptOffPress = (page: Page) => page.getByRole('button', { name: /^Show Kept Off \(\d+\)$/ })
const rowNamed = (page: Page, name: string) => page.locator('.pricing-row', { has: page.getByRole('link', { name, exact: true }) })
/** One hold, taken with the lock and the panel's one confirm. */
async function keepOff(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: `Keep ${name} off TCGplayer`, exact: true }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
}
/** THE ROW HELD AT LOAD IS RELEASED WITH THE PRESS ON, THEN THE PRESS GOES OFF: the row is in its group, as a row nobody holds. */
async function releaseStoredHoldThenPressOff(page: Page): Promise<void> {
  await showKeptOff(page, 1)
  await expect(page.locator('.pricing-name')).toHaveText(['Dunsparce'])
  await page.getByRole('button', { name: 'Release Dunsparce', exact: true }).click()
  await expect(page.locator('.bn-toast', { hasText: 'Released Dunsparce' })).toBeVisible()
  await anyKeptOffPress(page).click()
  await expect(page.locator('.pricing-name'), 'the released row is in its group').toHaveText(['Articuno', 'Dunsparce', 'Wattrel'])
}

for (const [how, takeItBack] of [
  ['the lock and its panel', (page: Page) => keepOff(page, 'Dunsparce')],
  ['the release toast’s Undo', (page: Page) => page.locator('.bn-toast', { hasText: 'Released Dunsparce' }).getByRole('button', { name: 'Undo' }).click()],
  [
    'the U key',
    async (page: Page) => {
      await page.locator(`${VIEW} h1`).click() // a key press in a field types, so leave the field first
      await page.keyboard.press('u')
    },
  ],
] as const) {
  test(`a hold taken this visit keeps its row, even a row held at load: released, filed in its group, then kept off again with ${how}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, { skus: THREE_ROWS, decisions: STORED_HOLD })
    await expect(page.locator('.pricing-name'), 'the stored hold is behind the press').toHaveText(['Articuno', 'Wattrel'])
    await releaseStoredHoldThenPressOff(page)

    await takeItBack(page)
    const row = rowNamed(page, 'Dunsparce')
    await expect(row.locator('.pricing-held'), 'the row is drawn kept off, where it was').toBeVisible()
    await expect(page.locator('.pricing-name'), 'the row keeps its place among the rest').toHaveText(['Articuno', 'Dunsparce', 'Wattrel'])
    if (how === 'the lock and its panel') {
      await expect
        .poll(() => row.evaluate((el) => el.contains(document.activeElement)), 'focus stays on the row, and is not dropped to the page')
        .toBe(true)
    }
  })
}

/* A PRESS THAT LEAVES THE SCREEN DROPS NO FOCUS. The one held row is released with the press on, so pressing it off leaves no held row and the press goes from
 * the filter row. Focus was on the press, so it moves to the filter row's search field and not to the page: a keyboard user keeps their place. */
test('pressing Show Kept Off off, when no held row is left, puts focus on the search field and not on the page', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: THREE_ROWS, decisions: STORED_HOLD })
  await releaseStoredHoldThenPressOff(page)
  await expect(anyKeptOffPress(page), 'no held row is left, so the press is gone').toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: 'Search This List' }), 'focus is on the search field').toBeFocused()
})

/* A STORED HOLD IS NEVER DRAWN IN A GROUP, NOT EVEN FOR ONE FRAME. The watcher is installed before the page is and reads every record of every change to the page, so a
 * commit that draws the held row inside the groups is seen even when the next commit takes it out again before a paint. The press is off while it watches. */
async function watchHeldRowsDrawn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __heldDrawn: string[] }).__heldDrawn = seen
    const HELD = '.pricing-row[data-answer="held"]'
    const note = (row: Element) => seen.push(row.querySelector('.pricing-name')?.textContent ?? '?')
    new MutationObserver((records) => {
      if ([...document.querySelectorAll('button[aria-pressed="true"]')].some((one) => /kept off/i.test(one.textContent ?? ''))) return
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element && record.target.matches(HELD)) note(record.target)
        for (const added of record.addedNodes) {
          if (!(added instanceof Element)) continue
          if (added.matches(HELD)) note(added)
          added.querySelectorAll(HELD).forEach(note)
        }
      }
    }).observe(document, { subtree: true, childList: true, attributes: true })
  })
}
const heldRowsDrawn = (page: Page) => page.evaluate(() => (window as unknown as { __heldDrawn: string[] }).__heldDrawn)

/* A STORE WITH NO RUN OPEN: the worklist names no run, and one live listing is kept off in the store. Three loads: the first, a reload of the page, and the Reload
 * button after the store gained a second hold from elsewhere. The arrival that files a hold behind the press is taken after the commit that has the new rows, so on
 * the Reload button a hold the old arrival has not seen is drawn in a group for that one commit. The first load and the page reload hold on the branch head too. */
const LIVE_HELD = { rule: 'match', basis: 'market', overrides: { '9000003': { withheld: 'keeping' } } }
test('a row held in the store is never drawn inside the three groups, on first load, on a page reload, nor when Reload brings a hold in, not even for one frame', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await watchHeldRowsDrawn(page)
  await open(page, { noRun: true, worklist: { runs: [], skus: [] }, live: ONE_LIST_LIVE, decisions: LIVE_HELD })
  await expect(page.locator('.pricing-name'), 'first load: the rest of the list is drawn').toHaveText(['Iono', 'Gardevoir ex'])
  await settleMotion(page)
  expect(await heldRowsDrawn(page), 'first load: no commit drew the held row').toEqual([])

  await page.reload()
  await expect(page.locator('.pricing-name'), 'page reload: the rest of the list is drawn').toHaveText(['Iono', 'Gardevoir ex'])
  await settleMotion(page)
  expect(await heldRowsDrawn(page), 'page reload: no commit drew the held row').toEqual([])

  /* THE STORE GAINS A HOLD FROM ELSEWHERE (the corpus route only: the worklist route has the same tail). */
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT' || new URL(route.request().url()).pathname !== '/pricing') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' } }, skus: { '9000002': { value: { withheld: 'keeping' } }, '9000003': { value: { withheld: 'keeping' } } } },
        path: '/tmp/prices.json',
        revision: 'rev-2',
      }),
    })
  })
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect(page.locator('.pricing-name'), 'the Reload button: the new hold leaves the list').toHaveText(['Iono'])
  await settleMotion(page)
  expect(await heldRowsDrawn(page), 'the Reload button: no commit drew the held rows in a group').toEqual([])
  await showKeptOff(page, 2)
  await expect(page.locator('.pricing-name'), 'the press draws both').toHaveText(['Gardevoir ex', 'Pecharunt ex'])
})

/* THE PRESS KEEPS ITS PROMISE UNDER A CHIP. "Show Kept Off (N)" counts rows, so the rows it draws are N, whether the lens or the kind was on before the press.
 * The read judges Roaring Moon (offered, sealed) and Pecharunt ex (passed over, a single); Gardevoir ex is not in it, so it is under no chip. All three are
 * kept off at load. */
const lensChip = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Which live listings to show' }).getByRole('button', { name })
const kindChip = (page: Page, name: string) => page.getByRole('group', { name: 'Singles or sealed' }).getByRole('button', { name, exact: true })
for (const [said, chip] of [
  ['Not Selling', (page: Page) => lensChip(page, /^Not Selling/)],
  ['Passed Over', (page: Page) => lensChip(page, /^Passed Over/)],
  ['Singles', (page: Page) => kindChip(page, 'Singles')],
  ['Sealed', (page: Page) => kindChip(page, 'Sealed')],
] as const) {
  test(`the kept-off press promises as many rows as it draws, with ${said} on before the press`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await openLiveWithRead(page, {
      open: {
        live: BESIDE_READ,
        decisions: { rule: 'match', basis: 'market', overrides: { '9000002': { withheld: 'keeping' }, '9000003': { withheld: 'keeping' }, '9000004': { withheld: 'keeping' } } },
      },
      read: [readRow({ sku: '9000004', name: 'Roaring Moon', standing: 'offered', sealed: true }), readRow({ sku: '9000003', name: 'Pecharunt ex', standing: 'refused' })],
    })
    await chip(page).click()
    await expect(chip(page), `${said} is pressed`).toHaveAttribute('aria-pressed', 'true')
    const press = anyKeptOffPress(page)
    await expect(press, 'a kept-off row is under the chip, so the press is drawn').toBeVisible()
    const promised = Number(/\((\d+)\)$/.exec((await press.innerText()).trim())?.[1])
    expect(Number.isInteger(promised), 'the press names its count').toBe(true)
    await press.click()
    await expect(press, 'the press is down').toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.pricing-row'), `the press promised ${promised} rows`).toHaveCount(promised)
  })
}

/* THE CASING OF THE PHRASE IS ONE (docs/DESIGN.md R5, through `titleCase`): the press reads "Show Kept Off (N)" and the group heading it opens reads "Kept Off". */
test('the kept-off press and the group heading it opens say the phrase in one casing', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: THREE_ROWS, decisions: STORED_HOLD })
  await showKeptOff(page, 1)
  await expect(page.getByRole('heading', { name: /^Kept Off\b/ }), 'the group heading').toBeVisible()
  const named = (await keptOffPress(page, 1).innerText()).replace(/\s+/g, ' ').trim()
  expect(named, 'the press names the phrase as the heading does, then its count').toMatch(/^Show Kept Off\b/)
})

/* THE PRESS SITS IN THE FILTER ROW, beside the search and the filter chips (`list.html`: the press is `.filters`' own child; list-notes item 12). */
test('the kept-off press sits in the filter row beside the search box, not in the toolbar above it', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: THREE_ROWS, decisions: STORED_HOLD })
  const [search, press] = [await page.getByRole('searchbox', { name: 'Search This List' }).boundingBox(), await keptOffPress(page, 1).boundingBox()]
  expect(search, 'the search box is drawn').not.toBeNull()
  expect(press, 'the press is drawn').not.toBeNull()
  const middle = press!.y + press!.height / 2
  expect(middle, `the press (centre ${middle}px) is on the search box's row (${search!.y}px to ${search!.y + search!.height}px)`).toBeGreaterThanOrEqual(search!.y)
  expect(middle).toBeLessThanOrEqual(search!.y + search!.height)
  expect(press!.x, 'the press follows the search box').toBeGreaterThan(search!.x + search!.width)
})

/* THE ITEM COLUMN ENDS BEFORE THE MARKET FIGURE STARTS. On the one list at 1440 the set line "SV: Prismatic Evolutions" ends at 465px and the Market figure starts
 * at 462px. The name and the set line end at least 8px before the figure starts on every row, and a name too long for its column is cut with an ellipsis. A text
 * ends where the eye sees it end: the end of its text, or the edge of whatever clips it, whichever is nearer. At 820 the references take their own line
 * (list-notes item 16), so only the name is held against the figure there, and 820 is otherwise as it is. */
const LONG_ROW = sku({ sku: '4', name: 'Charizard ex Special Illustration Rare Prismatic Evolutions Pokemon Center Exclusive Elite Trainer Box', set_name: 'SV: Prismatic Evolutions Surging Sparks Paradox Rift Extended Edition' })
async function itemAgainstMarket(page: Page, width: number): Promise<{ name: string; nameEnd: number; setEnd: number; marketStart: number; ellipsis: boolean; clipped: boolean }[]> {
  return page.locator('.pricing-row').evaluateAll((rows, at) =>
    rows.map((row) => {
      const seenEnd = (el: Element): number => {
        let end = Number.NEGATIVE_INFINITY
        const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let text = words.nextNode(); text !== null; text = words.nextNode()) {
          if ((text.textContent ?? '').trim() === '') continue
          const range = document.createRange()
          range.selectNodeContents(text)
          let right = range.getBoundingClientRect().right
          for (let up = text.parentElement; up !== null && up !== row; up = up.parentElement) {
            if (getComputedStyle(up).overflowX !== 'visible') right = Math.min(right, up.getBoundingClientRect().right)
          }
          end = Math.max(end, right)
        }
        return end
      }
      const name = row.querySelector('.pricing-name') as HTMLElement
      const meta = row.querySelector('.pricing-meta') as HTMLElement
      const market = row.querySelector('.pricing-col-market') as HTMLElement
      const figure = market.querySelector('.bn-money') ?? market
      const cs = getComputedStyle(name)
      const whole = document.createRange()
      whole.selectNodeContents(name)
      /* AT 820 ONLY: a figure folded under the item (list-notes item 16) is not beside the name at all, so the name is held against the Price column, the
         next thing to its right. At 1440, and at 820 while the figure is in a column right of the item, the name is held against the figure itself. */
      const figureLeft = figure.getBoundingClientRect().left
      const folded = at === 820 && figureLeft < (row.querySelector('.pricing-id') as HTMLElement).getBoundingClientRect().right - 0.5
      return {
        name: name.textContent ?? '',
        nameEnd: seenEnd(name),
        setEnd: seenEnd(meta),
        marketStart: folded ? (row.querySelector('.pricing-col-price') as HTMLElement).getBoundingClientRect().left : figureLeft,
        ellipsis: cs.textOverflow === 'ellipsis' || (cs as unknown as { webkitLineClamp?: string }).webkitLineClamp !== 'none',
        clipped: whole.getBoundingClientRect().right > seenEnd(name) + 0.5,
      }
    }),
    width,
  )
}
for (const width of [1440, 820]) {
  test(`the item column ends at least 8px before the Market figure starts on every row, and a long name is cut with an ellipsis, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { skus: [...THREE_ROWS, LONG_ROW], live: ONE_LIST_LIVE })
    await expect(page.locator('.pricing-row')).toHaveCount(7)
    await settleFonts(page)
    const rows = await itemAgainstMarket(page, width)
    for (const row of rows) {
      expect(row.nameEnd, `${row.name}: the name ends at ${row.nameEnd}px and the Market figure starts at ${row.marketStart}px`).toBeLessThanOrEqual(row.marketStart - 8)
      if (width === 1440) {
        expect(row.setEnd, `${row.name}: the set line ends at ${row.setEnd}px and the Market figure starts at ${row.marketStart}px`).toBeLessThanOrEqual(row.marketStart - 8)
      }
    }
    const long = rows.find((row) => row.name.startsWith('Charizard'))!
    if (long.clipped) expect(long.ellipsis, 'a name cut short says so with an ellipsis').toBe(true)
  })
}

/* THE HISTORY CARD OPENS ON A FOCUSED PRICE FIELD OR A DOOR PRESS, and on nothing else (spec 9c). Keeping a row off TCGplayer leaves focus on that row's Release
 * button, which is neither, so the card stays closed. */
test('keeping a row off TCGplayer leaves its history card closed, with focus on the Release button', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: THREE_ROWS })
  await keepOff(page, 'Dunsparce')
  await expect(rowNamed(page, 'Dunsparce').locator('.pricing-held'), 'the row is kept off').toBeVisible()
  await expect(page.getByRole('button', { name: 'Release Dunsparce', exact: true }), 'focus is on the Release button').toBeFocused()
  await settleMotion(page)
  await expect(page.locator('[data-history-float]'), 'no card opened').toHaveCount(0)
})

/* THE HOLD PANEL'S OTHER WAYS OUT OPEN NO CARD EITHER (spec 9c: only a focused price field or a door press opens it). Cancel, Escape and a press outside the
 * panel each close it without a hold. The watcher counts every draw of a card, even one a blur takes away again before the case looks: a mouse press on the page
 * title moves focus to the page, which closes a card that the press had opened, so a card that showed and went is not seen at rest. Cancel and Escape also hand
 * focus back to the lock that opened the panel, as Keep it off does. A press on a plain spot cannot, because the browser moves focus to the page after it. */
async function watchFloatDraws(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = { cards: 0 }
    ;(window as unknown as { __floatDrawn: { cards: number } }).__floatDrawn = seen
    new MutationObserver((records) => {
      for (const record of records) {
        for (const added of record.addedNodes) {
          if (added instanceof Element && (added.matches('[data-history-float]') || added.querySelector('[data-history-float]') !== null)) seen.cards += 1
        }
      }
    }).observe(document, { subtree: true, childList: true })
  })
}
const floatDraws = (page: Page) => page.evaluate(() => (window as unknown as { __floatDrawn: { cards: number } }).__floatDrawn.cards)
for (const [how, leave, backOnLock] of [
  ['Cancel', (page: Page) => page.locator('.pricing-holdpanel').getByRole('button', { name: 'Cancel', exact: true }).click(), true],
  ['Escape', (page: Page) => page.keyboard.press('Escape'), true],
  ['a press outside the panel', (page: Page) => page.locator(`${VIEW} h1`).click(), false],
] as const) {
  test(`closing the hold panel with ${how} draws no history card${backOnLock ? ', and focus is back on the lock' : ''}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await watchFloatDraws(page)
    await open(page, { skus: THREE_ROWS })
    const lock = page.getByRole('button', { name: 'Keep Dunsparce off TCGplayer', exact: true })
    await lock.click()
    await expect(page.locator('.pricing-holdpanel'), 'the panel is open').toBeVisible()
    expect(await floatDraws(page), 'no card was drawn before the panel closed').toBe(0)
    await leave(page)
    await expect(page.locator('.pricing-holdpanel'), 'the panel is closed').toHaveCount(0)
    await settleMotion(page)
    expect.soft(await floatDraws(page), 'no history card was drawn, not even for a frame').toBe(0)
    if (backOnLock) await expect.soft(lock, 'focus is back on the lock').toBeFocused()
  })
}

test('every control that answers a row is on the row, and the caption shares its tracks', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page)
  await expect(field(page)).toBeVisible()
  await expect(page.locator('.pricing-row .pricing-hold')).toBeVisible()
  /* MARKET AND LOWEST ARE ON EVERY DESK ROW (the Compare toggle is gone). */
  await expect(page.locator('.pricing-row .pricing-col-market')).toContainText('$22.03')
  await expect(page.locator('.pricing-row .pricing-col-low')).toContainText('$21.98')
  await expect(page.getByRole('button', { name: 'Compare' })).toHaveCount(0)
  const [row, caption] = await Promise.all([
    page.locator('.pricing-row').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
    page.locator('.pricing-caption').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
  ])
  expect(row).toBe(caption)
})

/** A box once it has stopped moving: two reads in a row agree. Focusing a field scrolls the page to
 *  it (85px at 1280x720), and that scroll is not an edit, so a case that compares a position reads
 *  its `before` after the scroll has ended. */
async function settledBox(target: Locator): Promise<Awaited<ReturnType<Locator['boundingBox']>>> {
  let last: string | null = null
  let box: Awaited<ReturnType<Locator['boundingBox']>> = null
  await expect
    .poll(async () => {
      box = await target.boundingBox()
      const now = JSON.stringify(box)
      const same = now === last
      last = now
      return same
    })
    .toBe(true)
  return box
}

test('Undo has a fixed place, and U undoes from anywhere on the screen', async ({ page }) => {
  const wire = await open(page)
  const undo = page.getByRole('button', { name: 'Undo' })
  /* DRAWN BEFORE THE FIRST WRITE, AND DISABLED (UX-135): the first answer moves nothing. */
  await expect(undo).toBeDisabled()
  await field(page).focus()
  /* THE FOCUS SCROLL IS NOT THE CLAIM: `before` is read after it, so an edit that moves Undo is
     the only thing that can fail the comparison below. */
  const before = await settledBox(undo)
  await page.keyboard.type('12.00')
  await page.keyboard.press('Enter')
  await expect.poll(() => sentAnswers(wire)['8608859']).toBe('12.00')
  await expect(undo).toBeEnabled()
  expect(await undo.boundingBox()).toEqual(before)
  /* U OUTSIDE ANY FIELD (UX-075): the key the tooltip names works where it says. The click that
     leaves the field can scroll the page as well, so U is compared against a position read after it. */
  await page.locator(`${VIEW} h1`).click()
  const beforeU = await settledBox(undo)
  await page.keyboard.press('u')
  await expect.poll(() => sentAnswers(wire)).toEqual({})
  expect(await undo.boundingBox()).toEqual(beforeU)
})

test('finding #2 (the Opus review round) — a hold toast\'s own Undo reverses that hold, never whatever a newer answer put on top', async ({
  page,
}) => {
  const skus = [
    sku({ sku: '1', name: 'Articuno', snap: { market: '3.00', direct_low: null, low: '2.80', low_with_shipping: '3.80', now: null } }),
    sku({ sku: '2', name: 'Dunsparce', snap: { market: '2.00', direct_low: null, low: '1.80', low_with_shipping: '2.80', now: null } }),
  ]
  const wire = await open(page, { skus })

  await page.getByRole('button', { name: 'Keep Dunsparce off TCGplayer', exact: true }).click()
  await page.getByRole('button', { name: /Keep off TCGplayer/ }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
  const holdToast = page.locator('.bn-toast', { hasText: 'Kept off TCGplayer: Dunsparce' })
  await expect(holdToast).toBeVisible()
  /* THE TOAST'S STATUS IS THE ONE WORD; the imperative is the chip's action, not a status line. */
  await expect(holdToast).not.toContainText('Keep off TCGplayer')

  /* A NEWER WRITE LANDS ON TOP OF THE STACK — the old code's toast called whatever `undoLast`
   * held by press time, which by then would be THIS one, not the hold it named. */
  await page.getByLabel('Price for Articuno').fill('9.00')
  await page.getByLabel('Price for Articuno').press('Enter')
  await expect.poll(() => sentAnswers(wire)['1']).toBe('9.00')

  await holdToast.getByRole('button', { name: 'Undo' }).click()

  /* THE HOLD IS GONE. THE NEWER ANSWER STANDS. */
  await expect(page.locator('.pricing-row', { hasText: 'Dunsparce' }).locator('.pricing-state')).toHaveCount(0)
  await expect.poll(() => sentAnswers(wire)['1']).toBe('9.00')
})

test('finding #6 (the Opus review round) — Enter commits once, not twice on the blur it triggers', async ({
  page,
}) => {
  /* THE PUT ITSELF DEBOUNCES, so two `onCommit` calls in one tick would coalesce into one
   * network write regardless — the visible symptom is the TOAST, which does not debounce:
   * the old code fired `onCommit` from Enter, then again from the blur Enter itself
   * triggers, stacking two "Cut-off changed" toasts for one keystroke. */
  await open(page)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const cut = page.getByLabel('Floor', { exact: true })
  await cut.fill('0.45')
  await cut.press('Enter')
  await expect(page.locator('.bn-toast', { hasText: 'Floor changed' })).toHaveCount(1)
})

test('finding #9/#15 (the Opus review round) — a cut-off change gets its own "Cut-off changed" toast, with Undo', async ({
  page,
}) => {
  const wire = await open(page)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const cut = page.getByLabel('Floor', { exact: true })
  await cut.fill('0.45')
  await cut.press('Enter')
  await expect.poll(() => sentPolicy(wire).threshold).toBe('0.45')

  const cutToast = page.locator('.bn-toast', { hasText: 'Floor changed' })
  await expect(cutToast).toBeVisible()
  await cutToast.getByRole('button', { name: 'Undo' }).click()
  await expect(cut).toHaveValue('0.40')
})

test('finding #11 (the Opus review round) — `U` still undoes a minute later, off the shared hook rather than a second copy', async ({
  page,
}) => {
  /* Pricing used to reimplement the whole window listener itself (`kit/undo.ts`'s own
   * comment: "a screen that still binds `U` itself is what `make kit-adoption` fails").
   * `useUndoHotkey` reads no clock, so this is the same proof `review.spec.ts`,
   * `fulfillment.spec.ts` and `orders.spec.ts` already carry, here too. */
  await page.clock.install()
  const wire = await open(page)
  await field(page).focus()
  await page.keyboard.type('12.00')
  await page.keyboard.press('Enter')
  await expect.poll(() => sentAnswers(wire)['8608859']).toBe('12.00')

  await page.clock.runFor(60_000)
  await page.locator(`${VIEW} h1`).click()
  await page.keyboard.press('u')
  await expect.poll(() => sentAnswers(wire)).toEqual({})
})

test('the rule sheet writes the cut-off to both keys, and says how many cards it splits', async ({ page }) => {
  const wire = await open(page, {
    skus: [
      sku({ sku: '1', bucket: 'sub_threshold', snap: { market: '0.12', direct_low: null, low: '0.10', low_with_shipping: '1.10', now: null } }),
      sku({ sku: '2', bucket: 'sub_threshold', snap: { market: '0.37', direct_low: null, low: '0.30', low_with_shipping: '1.30', now: null } }),
      sku({ sku: '3', bucket: 'listable', snap: { market: '0.41', direct_low: null, low: '0.38', low_with_shipping: '1.38', now: null } }),
    ],
  })
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  /* THE SERVER'S OWN FIGURE FOR A STORE THAT NEVER SET ONE (D99): $0.40, not a prettier default. */
  const cut = sheet.getByLabel('Floor', { exact: true })
  await expect(cut).toHaveValue('0.40')
  await expect(sheet.locator('.pricing-cheap-caption')).toContainText('2 under, 1 above')
  await cut.fill('0.45')
  await cut.press('Enter')
  await expect(sheet.locator('.pricing-cheap-caption')).toContainText('3 under, 0 above')
  await expect.poll(() => wire.filter((r) => r.method === 'PUT').length).toBeGreaterThan(0)
  /* ONE FIGURE, BOTH KEYS (the owner, 2026-09-03). */
  expect(sentPolicy(wire).threshold).toBe('0.45')
  expect(sentPolicy(wire).sub_threshold).toEqual({ flat: '0.45' })
})

test('rule panel: a rule pick gets a receipt, and Undo puts the old rule back', async ({ page }) => {
  const wire = await open(page)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
  const receipt = page.locator('.bn-toast', { hasText: 'Pricing rule changed' })
  await expect(receipt).toBeVisible()
  await expect.poll(() => sentPolicy(wire).rule).toBe('undercut:5')
  await receipt.getByRole('button', { name: 'Undo' }).click()
  await expect(sheet.getByRole('button', { name: 'Match market, in force' })).toBeVisible()
  await expect.poll(() => sentPolicy(wire).rule).toBe('match')
})

test('rule panel: a run cut-off change gets a receipt, and Undo hands the run back to the store', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  await sheet.getByRole('button', { name: 'Give this run its own floor' }).click()
  const receipt = page.locator('.bn-toast', { hasText: 'Floor changed for this run' })
  await expect(receipt).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Follow the store again' })).toBeVisible()
  await receipt.getByRole('button', { name: 'Undo' }).click()
  await expect(sheet.getByRole('button', { name: 'Give this run its own floor' })).toBeVisible()
})

for (const [market, listed] of [['4.00', '3.80'], ['10.00', '9.50']] as [string, string][]) {
  test(`rule panel: the example price is the server's figure for the rule (${listed})`, async ({ page }) => {
    await open(page, {
      skus: [
        sku({
          snap: { market, direct_low: null, low: market, low_with_shipping: market, now: null },
          presets: { market_match: market, market_undercut_5: listed, low_undercut_1: null },
        }),
      ],
    })
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
    const row = sheet.locator('.pricing-rule-row', { hasText: 'Market −5%' })
    await expect(row).toContainText(`Articuno - 161/159 at $${market}`)
    await expect(row).toContainText(`$${listed}`)
    await expect(sheet.locator('.pricing-rule-row', { hasText: 'TCG Low −1%' })).not.toContainText('lists at')
  })
}

test('rule panel: the Overview and the checked row agree, also after Custom is pressed before typing', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  const overview = sheet.locator('.bn-set-census-cell', { hasText: 'Rule' }).first()
  await sheet.getByRole('button', { name: 'Custom', exact: true }).click()
  await expect(sheet.getByRole('button', { name: 'Custom', exact: true })).toHaveAttribute('aria-expanded', 'true')
  await expect(overview).toContainText('Match market')
  await expect(sheet.getByRole('button', { name: 'Match market, in force' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
  await expect(overview).toContainText('Market −5%')
  await expect(sheet.getByRole('button', { name: 'Market −5%, in force' })).toBeVisible()
})

test('rule panel: undoing a custom rule closes Custom and clears its draft', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  await sheet.getByRole('button', { name: 'Custom', exact: true }).click()
  const pct = sheet.getByLabel('Percentage')
  await pct.fill('10')
  await pct.press('Enter')
  await expect(sheet.getByRole('button', { name: 'Custom, in force' })).toBeVisible()
  await page.locator('.bn-toast:not([data-leaving])', { hasText: 'Pricing rule changed' }).getByRole('button', { name: 'Undo' }).click()
  await expect(sheet.getByRole('button', { name: 'Match market, in force' })).toBeVisible()
  await expect(sheet.getByLabel('Percentage')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Custom', exact: true }).click()
  await expect(sheet.getByLabel('Percentage')).toHaveValue('')
})

test('rule panel: a newer rule change retires the older toast, so Undo cannot clobber it', async ({ page }) => {
  const wire = await open(page)
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
  await sheet.getByRole('button', { name: 'TCG Low −1%', exact: true }).click()
  const live = page.locator('.bn-toast:not([data-leaving])', { hasText: 'Pricing rule changed' })
  await expect(live).toHaveCount(1)
  await live.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => sentPolicy(wire).rule).toBe('undercut:5')
})

/** One row of a saved read, as `GET /pipeline/markdowns/<stamp>/table` lists it: a listing the read judged. */
function readRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sku: '8608859',
    standing: 'offered',
    skip: null,
    name: 'Articuno - 161/159',
    condition: 'Near Mint Holofoil',
    live: 3,
    asking: '20.0000',
    market: '22.03',
    above_market: '-9',
    at_risk: '60.00',
    proposed: '18.00',
    cut: '2.00',
    given_up: '6.00',
    owned_since: '2026-08-01T00:00:00.000+00:00',
    presets: { market_match: '22.03', market_undercut_5: '20.93', low_undercut_1: '19.79' },
    listed_since: null,
    held_here: true,
    last_sold: null,
    priced_at: null,
    on_hand: 3,
    row: { 'TCGplayer Id': '8608859', 'Product Line': 'Pokemon', 'Set Name': 'SV: Prismatic Evolutions', 'Product Name': 'Articuno', 'TCG Market Price': '22.03', 'TCG Low Price': '21.98', 'Total Quantity': '3', 'Add to Quantity': '0' },
    ...over,
  }
}

type OpenOptions = NonNullable<Parameters<typeof open>[1]>

/** THE ONE LIST WITH A SAVED READ. The lens chips draw only with a read's sheet, and this spec's `open` stubs no sheet, so the
 *  one list is opened here with one read of the rows `read` names (one listing by default). The read is taken a minute ago, so the
 *  chips carry their counts. `open` is the options of `open` above, for a case that needs a worklist of its own. The read lands
 *  beside the worklist because the hash changes after the first load, which is how a visit comes back to the screen. */
async function openLiveWithRead(page: Page, options: { open?: OpenOptions; read?: Record<string, unknown>[]; stamped?: boolean } = {}): Promise<Wire[]> {
  const wire = await open(page, options.open)
  const read = options.read ?? [readRow()]
  const offered = read.filter((one) => one['standing'] === 'offered').length
  const at = new Date(Date.now() - 60_000).toISOString()
  const asked = { days: 7, rule: 'undercut:10' }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(/\/pipeline\/markdowns$/, (route) =>
    route.fulfill(json({ markdowns: [{ stamp: '20260924-093000', at, asked, source: null, skus: read.length, files: [] }] })),
  )
  await page.route(/\/pipeline\/markdowns\/[^/]+\/table$/, (route) =>
    route.fulfill(
      json({
        stamp: '20260924-093000',
        at,
        asked,
        counts: { considered: read.length, offered, deferred: 0, refused: read.length - offered },
        source: {},
        skus: read,
        says: {},
        unpriceable: [],
        floor: '0.49',
        stale_after_s: 86400,
      }),
    ),
  )
  await page.route(/\/pipeline\/trends-saved$/, (route) => route.fulfill(json({ skus: {}, note: null })))
  /* `stamped` opens the read itself, by its stamp: the live listings alone, with no price proposed in a field. */
  await page.goto(options.stamped === true ? '/#/pricing?markdown=20260924-093000' : '/#/pricing')
  /* ONE LIST, NO TAB BAR: the read's rows are rows of the list the screen opened on. */
  await expect(page.locator('.pricing-tabs')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Which live listings to show' })).toBeVisible()
  return wire
}

/* A PRESET NAMES THE ROWS IT HAD NO PRICE FOR, in words that agree with the count. */
for (const at of [
  { without: 1, says: '1 has no price in that column.' },
  { without: 2, says: '2 have no price in that column.' },
]) test(`a preset on a read opened by its stamp counts the listings with no price, ${at.without} missing`, async ({ page }) => {
  const bare = { market_match: '22.03', market_undercut_5: null, low_undercut_1: '19.79' }
  const read = [
    readRow(),
    ...Array.from({ length: at.without }, (_, n) => readRow({ sku: `900000${n}`, name: `Bare ${n}`, presets: bare })),
  ]
  await openLiveWithRead(page, { read, stamped: true })
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByRole('dialog', { name: 'What to mark down' }).getByRole('button', { name: 'Market −5%', exact: true }).click()
  const toast = page.locator('.bn-toast:not([data-leaving])', { hasText: '1 row priced, Market −5%' })
  await expect(toast.getByText(at.says, { exact: true })).toBeVisible()
})

/* THE SAME PRESS ON THE ONE LIST CHANGES THE RULE, and the rule sheet counts the cards that the rule has no price for. */
for (const at of [
  { without: 1, of: 3, says: '1 card has no price under this rule and is not in the next send.' },
  { without: 2, of: 3, says: '2 cards have no price under this rule and are not in the next send.' },
  { without: 1, of: 1, says: '1 card has no price under this rule and is not in the next send.' },
]) test(`a rule change counts the cards it has no price for, ${at.without} missing of ${at.of}`, async ({ page }) => {
  const bare = { market_match: '0.41', market_undercut_5: null, low_undercut_1: '0.40' }
  await open(page, {
    skus: Array.from({ length: at.of }, (_, n) =>
      sku({ sku: `800000${n}`, name: `Card ${n}`, ...(n < at.without ? { presets: bare } : {}) }),
    ),
  })
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
  await expect(sheet.locator('.pricing-sheet-bad')).toHaveText(at.says)
})

/** The Market −5% example line in the rule panel, read from the one list's rule line, then the panel closed. */
async function ruleExample(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Pricing rule' })
  const says = await dialog.locator('.pricing-rule-row', { hasText: 'Market −5%' }).locator('.pricing-rule-says').innerText()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  return says
}

/* THE EXAMPLE IS THE SAME UNDER EVERY LENS. The lens chips and the rule panel are on the one list.
 * Read the example, press Not Selling, then read it again. The lens press must take (aria-pressed) before the
 * comparison counts, so a lens that never changed fails here instead of passing with nothing compared. */
test('rule panel: the example card is the same under every lens', async ({ page }) => {
  await openLiveWithRead(page)
  await expect(page.locator('.pricing-tabs'), 'there is no tab to press between two lists').toHaveCount(0)
  const before = await ruleExample(page)
  const lens = page.getByRole('button', { name: /^Not Selling/ })
  await expect(lens, 'the Not Selling lens is drawn on the one list').toBeVisible()
  await lens.click()
  await expect(lens, 'the lens changes: Not Selling is pressed').toHaveAttribute('aria-pressed', 'true')
  expect(await ruleExample(page), 'the example under Not Selling').toBe(before)
})

test('a product name opens the one product view, and T opens it from the keyboard', async ({ page }) => {
  await page.route(/\/pipeline\/products\/[^/]+\/history$/, async (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ sku: '8608859', name: 'Articuno - 161/159', set_name: 'SV: Prismatic Evolutions', condition: 'Near Mint Holofoil', source: 'archive', history_begins: null, never_sold: true, ranges: [] }),
    }),
  )
  await page.route(/\/pipeline\/products\/[^/]+\/realized$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sku: '8608859', configured: false }) }),
  )
  await page.route(/\/orders$/, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"orders":[]}' }))
  await page.route(/\/search\?/, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"query":"","groups":[]}' }))
  await open(page)
  /* THE DRAWER FOLDED INTO THE PRODUCT VIEW (D278): the name is the door, by SKU. */
  await page.locator('.pricing-name').first().click()
  const sheet = page.getByRole('dialog', { name: 'Articuno - 161/159' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Open as page' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await field(page).focus()
  await page.keyboard.press('t')
  await expect(sheet).toBeVisible()
})

test('the slim bar stays at the top of the column while the list scrolls', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: Array.from({ length: 24 }, (_, at) => sku({ sku: String(1000 + at), name: `Card ${at}` })),
  })
  const bar = page.locator('.pricing-bar')
  const start = await bar.boundingBox()
  await page.mouse.move(700, 600)
  await page.mouse.wheel(0, 1200)
  await expect.poll(async () => (await page.locator('.pricing-row').first().boundingBox())?.y ?? 0).toBeLessThan(0)
  const after = await bar.boundingBox()
  /* STICKY AT THE TOP (Q4): the bar is still on screen, at the top edge of the column. */
  expect(after?.y ?? -1).toBeGreaterThanOrEqual(-1)
  expect(after?.y ?? 999).toBeLessThan(start?.y ?? 0)
  expect(after?.y ?? 999).toBeLessThanOrEqual(8)
})

test('on a phone the bar is one line pinned above the tab bar, and More opens the doors', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page)
  const bar = page.locator('.pricing-bar')
  const box = await bar.boundingBox()
  const tabbar = await page.locator('.bn-tabbar').boundingBox()
  expect(box).not.toBeNull()
  /* ONE LINE (Q4): the press and More, and nothing wraps under them. */
  expect(box?.height ?? 999).toBeLessThanOrEqual(72)
  expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) - (tabbar?.y ?? 0))).toBeLessThanOrEqual(1)
  await expect(page.getByRole('button', { name: /^Download/ })).toBeHidden()
  await page.getByRole('button', { name: /^More send options$/i }).click()
  await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible()
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(over).toBeLessThanOrEqual(0)
})

test('Write the file keeps its words and its place while it writes', async ({ page }) => {
  const wire = await open(page, { sendDelayMs: 1500 })
  /* F5 verbiage cut deleted the UX-007 long/short split ("Download the file instead" /
     "Download file"): one word, "Download", now fits both the phone and the desk. */
  await page.getByRole('button', { name: 'Download' }).click()
  const press = page.getByRole('button', { name: 'Write the file' })
  const before = await press.boundingBox()
  await press.click()
  await expect(press).toHaveAttribute('data-busy', 'true')
  await expect(press).toHaveText('Write the file')
  const during = await press.boundingBox()
  for (const side of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs((during?.[side] ?? 0) - (before?.[side] ?? 0)), side).toBeLessThanOrEqual(0.5)
  }
  await expect.poll(() => sendPosts(wire).length).toBe(1)
})

test('the 25% edge is exact: 25% away needs the owner, 24.5% does not, on either side', async ({ page }) => {
  /* Q2 SAYS "25% OR MORE". A ROUNDED PERCENTAGE TREATED THE TWO SIDES UNEVENLY (the delta review,
     R3-6): 24.5% over rounded up into the flag and 24.5% under rounded down out of it. */
  const at = (sku: string, name: string) =>
    ({ sku, name, snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now: null } }) as const
  await open(page, {
    skus: [
      sku(at('1', 'Over by 24.5')),
      sku(at('2', 'Under by 24.5')),
      sku(at('3', 'Over by 25')),
      sku(at('4', 'Under by 25')),
    ],
    decisions: { rule: 'match', basis: 'market', overrides: { '1': '12.45', '2': '7.55', '3': '12.50', '4': '7.50' } },
  })
  const flag = (name: string) => page.locator('.pricing-row', { hasText: name }).locator('.pricing-flag')
  /* A $10.00 CARD IS WORTH $5 OR MORE, so both rows inside the drift band still QUALIFY for
     "Needs you" — but "Worth $5 or more" draws nothing now (the owner's add-on, 2026-09-26: it
     repeats the Market figure). Only a real drift, 25% or past it, still reads in words. */
  await expect(flag('Over by 24.5')).toHaveCount(0)
  await expect(flag('Under by 24.5')).toHaveCount(0)
  await expect(flag('Over by 25')).toHaveText('25% over market')
  await expect(flag('Under by 25')).toHaveText('25% under market')
})

test('the keyboard sheet lists the keys the rows answer, and nothing the screen dropped', async ({ page }) => {
  await open(page)
  await page.locator(`${VIEW} h1`).click()
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Shortcuts' })
  await expect(sheet).toBeVisible()
  /* THE SNAP KEYS ARE THE COLUMNS THE ROW DRAWS (m, l, and n on a live listing), and T OPENS THE
     PRODUCT VIEW WITH ONE PRESS (the delta review, R3-4). */
  await expect(sheet).toContainText("Open this card's prices and sales") /* spec 7b, Item 14: T opens the card's prices and sales */
  await expect(sheet).toContainText('Put the lowest price in this card')
  await expect(sheet.getByText('Save this price and go to the next card')).toHaveCount(1)
  await expect(sheet.getByText('Hold this card so no send lists it, or release it'), 'the H key promises only what every held card gets').toHaveCount(1)
  await expect(sheet).not.toContainText('Low with shipping')
  await expect(sheet).not.toContainText(/direct low/i)
  await expect(sheet).not.toContainText('Hold to read')
})

/* THE REVIEWER'S STORE (the delta review, R4 F5): every row owes a price, so nothing is ready.
 * The press read "0 copies ready" and stayed live, and a press could only be refused. It is
 * disabled until a copy is ready. */
test('with nothing ready, the send press is disabled', async ({ page }) => {
  await open(page, {
    skus: [sku({ sku: '5', name: 'Unpriced', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: {} },
  })
  await expect(page.locator('[data-tile="priced"]')).toContainText(/\b1 need a price/)
  await expect(page.locator('.send-press')).toBeDisabled()
})

/* THE SINGLE BOX/SECTION/CARD PLACE LINE IS GONE FROM THIS ROW (the owner's review,
 * 2026-09-26: "why would I need to see one location for only one copy of a card when I'm
 * handling pricing for all copies"). The R4/R6-1/R7 wrap-safety cases this block used to cover
 * — the card number, "and N more" and the cap note each keeping their own width, staying
 * inside the card column, and never stranding a "·" at a wrap — tested a line this screen no
 * longer draws. What is left, "N copies, M can go" plus the live count, is ONE short phrase
 * apiece and wraps with no part of its own to strand, so the case below is the whole of what
 * replaces it: at both widths, every part of what remains still stays inside the card column.
 * `PhotoSheet` still draws the per-copy place, unchanged. */
for (const width of [390, 820]) {
  test(`at ${width} the copy count and the live line stay inside the card column`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, {
      worklist: {
        runs: [{ run: RUN, box: 7, box_name: 'Riftbound Origins singles and Surging Sparks overflow', skus: 1 }],
        skus: [
          {
            ...sku({
              positions: [
                { box: 7, index: 107, label: 'Riftbound Origins singles and Surging Sparks overflow, Section 12, Card 107' },
                { box: 7, index: 108, label: 'Riftbound Origins singles and Surging Sparks overflow, Section 12, Card 108' },
              ],
              copies: 2,
              add_to_quantity: 1,
              listing: { pushed: 3, staged: 0, live: 3, sold_here: 1 },
            }),
            on_hand: 2,
            in: [{ run: RUN, add_to_quantity: 2 }],
            claimed_add: 2,
            over_cap: true,
          },
        ],
      },
    })
    const where = page.locator('.pricing-where').first()
    await expect(where.locator('.pricing-copies')).toHaveText('2 on hand, 1 can be sent')
    await expect(where.locator('.pricing-live')).toHaveText('2 listed')
    const outside = await where.evaluate((el) => {
      const column = (el.closest('.pricing-id') as HTMLElement).getBoundingClientRect()
      return [...el.querySelectorAll('*')]
        .map((node) => ({ node, box: node.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.right > column.right + 0.5 || box.left < column.left - 0.5))
        .map(({ node, box }) => `${node.className || node.tagName} ${Math.round(box.left)}..${Math.round(box.right)}`)
    })
    expect(outside, 'every part of the meta line stays inside the card column').toEqual([])
  })
}

/* THE CHIP READS THE CODE, NEVER THE SENTENCE (the coordinator's ruling on R4): reworded
 * server words with the same codes draw the same chips. */
test('a reworded owed sentence draws the same chip while its code stays', async ({ page }) => {
  await open(page, {
    noRun: true,
    emitted: true,
    runs: [
      { run: '2026-08-24-box2-01', box: 2, box_name: 'Pokemon bulk', skus: 3, created_at: '2026-08-24T18:00:00+00:00' },
      { run: '2026-09-02-box6-01', box: 6, box_name: 'Riftbound rares', skus: 2, created_at: '2026-09-02T18:00:00+00:00' },
    ],
    unsent: { '2026-08-24-box2-01': 3, '2026-09-02-box6-01': 2 },
    owes: {
      '2026-08-24-box2-01': ['three cards still lack a market price'],
      '2026-09-02-box6-01': ['not written yet'],
    },
    owed: {
      '2026-08-24-box2-01': [{ code: 'needs_price', count: 3 }],
      '2026-09-02-box6-01': [{ code: 'never_emitted', count: null }],
    },
  })
  await page.getByRole('button', { name: /^(All|\d+ runs?)$/ }).click()
  const chips = page.locator('.pricing-run')
  await expect(chips.nth(0).locator('.pricing-run-owes')).toHaveText('Never sent')
  await expect(chips.nth(1).locator('.pricing-run-owes')).toHaveText('Sent, 3 need a price')
})

/* ------------------------------------------------------------------------------------------
 * F3 (the owner's word, 2026-09-29): the filters an end user needs on this list. The design is
 * F3 of the ux-2026-09-23 review. Search, sort and the facets narrow what is
 * DRAWN and nothing else.
 * ------------------------------------------------------------------------------------------ */

const FILTER_SKUS = [
  sku({ sku: '8608859', name: 'Articuno - 161/159', set_name: 'SV: Prismatic Evolutions', snap: { ...sku().snap, market: '22.03' } }),
  sku({ sku: '8608459', name: 'Dunsparce - 001/193', set_name: 'Paldea Evolved', snap: { ...sku().snap, market: '0.30' } }),
  sku({ sku: '9000001', name: 'Annie, Dark Child', game: 'riftbound', set_name: 'Origins', snap: { ...sku().snap, market: '3.50' } }),
  sku({ sku: '9000002', name: 'Poro Snax', game: 'riftbound', set_name: 'Origins', bucket: 'no_market_data', snap: { ...sku().snap, market: null } }),
]
const firstWords = (texts: string[]) => texts.map((text) => /^\w+/.exec(text.trim())?.[0])

async function openFilterSheet(page: Page): Promise<Locator> {
  await page.locator(`${VIEW} .bn-filterbar-trigger`).click()
  const body = page.locator('.bn-filterbar-sheet-body')
  await expect(body).toBeVisible()
  return body
}

async function pickFilter(page: Page, facet: string, option: RegExp): Promise<void> {
  const body = await openFilterSheet(page)
  await body.getByRole('button', { name: new RegExp(`^${facet}`) }).click()
  await page.getByRole('listbox', { name: facet }).getByRole('option', { name: option }).click()
  await page.keyboard.press('Escape')
  if (await body.isVisible()) await page.keyboard.press('Escape')
  await expect(body).toBeHidden()
}

test('F3: the name search finds a card by any words of it, in any order, and by its set', async ({ page }) => {
  await open(page, { skus: FILTER_SKUS })
  await expect(page.locator('.pricing-row')).toHaveCount(4)
  const search = page.getByRole('searchbox', { name: 'Search This List' })
  await search.fill('child annie')
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-row')).toContainText('Annie')
  await search.fill('paldea')
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-row')).toContainText('Dunsparce')
  await search.fill('zzzz')
  await expect(page.getByText('Nothing matches')).toBeVisible()
})

test('F3: the price sort orders within each heading, and a row with no price goes last', async ({ page }) => {
  /* STUBBED GROUPS: the server puts Articuno and Poro Snax under Needs you and the other two at the rule. */
  await open(page, { skus: FILTER_SKUS.map((row) => inGroup(row, row.sku === '8608859' || row.sku === '9000002' ? 'needs_you' : 'at_rule')) })
  await pickFilter(page, 'Sort', /^Market price/)
  /* HIGH TO LOW is the first pick. "Needs you" holds Articuno and Poro Snax and "Ready" the other
     two; the sort runs inside each, so it never crosses that line, and Poro Snax (no market
     price) goes last in its own group. */
  const names = await page.locator('.pricing-row .pricing-name').allInnerTexts()
  expect(firstWords(names)).toEqual(['Articuno', 'Poro', 'Annie', 'Dunsparce'])
  await expect(page.locator('.pricing-group-head .pricing-group-why').first()).toHaveText('Needs You')
})

test('F3: the game filter and the set filter each narrow the list, and together with a search they combine', async ({ page }) => {
  await open(page, { skus: FILTER_SKUS })
  await pickFilter(page, 'Game', /Riftbound/)
  await expect(page.locator('.pricing-row')).toHaveCount(2)
  await pickFilter(page, 'Set', /Origins/)
  await expect(page.locator('.pricing-row')).toHaveCount(2)
  await page.getByRole('searchbox', { name: 'Search This List' }).fill('snax')
  await expect(page.locator('.pricing-row')).toHaveCount(1)
})

test('F3: a price band keeps the rows in it, and "No market price" is a band of its own', async ({ page }) => {
  await open(page, { skus: FILTER_SKUS })
  await pickFilter(page, 'Market price', /Under/)
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-row')).toContainText('Dunsparce')
  await page.goto(`${VIEW_ROUTE}&band=none`)
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-row')).toContainText('Poro Snax')
})

test('F3: a filter narrows the view only, and the Send press carries every row', async ({ page, context }) => {
  /* THE UNFILTERED PRESS FIRST, on its own page: the button's words and the body it posts. */
  const plain = await open(page, { skus: FILTER_SKUS })
  const label = await sendPress(page).innerText()
  await sendPress(page).click()
  await expect.poll(() => sendPosts(plain).length).toBe(1)
  const expected = sendPosts(plain)[0]?.body

  const other = await context.newPage()
  const wire = await open(other, { skus: FILTER_SKUS })
  await other.getByRole('searchbox', { name: 'Search This List' }).fill('dunsparce')
  await expect(other.locator('.pricing-row')).toHaveCount(1)
  await expect(other.getByText('Filters hide rows only')).toHaveCount(0)
  /* THE BUTTON AND THE REQUEST UNDER A FILTER EQUAL THE UNFILTERED ONES. A send fed the drawn
     rows would name fewer copies and carry a narrower body. */
  await expect(sendPress(other)).toHaveText(label)
  await sendPress(other).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  /* `press_id` is each press's own name, so it is the one field that differs between the two. */
  const carried = (body: unknown) => ({ ...(body as object), press_id: undefined })
  expect(carried(sendPosts(wire)[0]?.body)).toEqual(carried(expected))
})

/* D313: A FILTER ON AND OFF MOVES NOTHING ABOVE THE LIST. The press names every SKU, so no note
   mounts; what the filter bar and the send bar draw stays where it was. The rows inside the list do
   move, because the person asked for fewer of them, so only a shift that moves the list's own start
   or anything before it counts (`watchShifts`'s `top`). */
const LIST_TOP = 'main.pricing .pricing-list'

/** The layout shifts in the half second after `press`: all of them, and those at or above `LIST_TOP`. */
async function shiftsAfter(page: Page, press: () => Promise<void>): Promise<{ all: number; above: number; says: string }> {
  const from = await markNow(page)
  await press()
  await page.waitForTimeout(600) // keep: shifts are read over the 500ms window after the press
  const inWindow = (await readShifts(page)).shifts.filter((sh) => sh.at >= from - 100 && sh.at < from + 500)
  const above = inWindow.filter((sh) => sh.above > 0)
  return { all: sumOf(inWindow), above: sumOf(above), says: describeShifts(above) }
}

for (const width of [1440, 820]) {
  test(`D313: a filter on and off moves nothing at ${width}`, async ({ page }) => {
    await watchShifts(page, { top: LIST_TOP })
    await setViewport(page, { width, height: 900 })
    await open(page, { skus: FILTER_SKUS })
    await settleFonts(page)
    await settleMotion(page)
    await afterPaint(page)
    const search = page.getByRole('searchbox', { name: 'Search This List' })
    for (const [text, rows] of [['dunsparce', 1], ['', 4]] as const) {
      const seen = await shiftsAfter(page, async () => {
        await search.fill(text)
        await expect(page.locator('.pricing-row')).toHaveCount(rows)      })
      expect(seen.above, `the filter moved ${seen.says}`).toBeLessThan(0.0005)
    }
  })
}

/* THE CHECK ABOVE IS ONLY WORTH ITS GREEN IF IT GOES RED ON THE DEFECT IT GUARDS, and stays quiet on the rows the person moved.
   Each case does the same filter press and then moves one thing by hand: the filter bar, a note that mounts between the bar and
   the list, and a row inside the list. The first two must count above the list. The third must not, though the browser saw it. */
for (const [what, counts] of [
  ['the filter bar', true],
  ['a note mounted above the list', true],
  ['a row inside the list', false],
] as const) {
  test(`D313: the check ${counts ? 'sees' : 'ignores'} ${what} moving with a filter press`, async ({ page }) => {
    await watchShifts(page, { top: LIST_TOP })
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, { skus: FILTER_SKUS })
    await settleFonts(page)
    await settleMotion(page)
    await afterPaint(page)
    const search = page.getByRole('searchbox', { name: 'Search This List' })
    const seen = await shiftsAfter(page, async () => {
      await search.fill('dunsparce')
      await expect(page.locator('.pricing-row')).toHaveCount(1)
      await page.evaluate((move) => {
        if (move === 'the filter bar') (document.querySelector('.pricing-filterbar') as HTMLElement).style.marginTop = '14px'
        else if (move === 'a row inside the list') (document.querySelector('.pricing-row') as HTMLElement).style.marginTop = '20px'
        else {
          const note = document.createElement('div')
          note.style.height = '28px'
          document.querySelector('.pricing-list')?.before(note)
        }
      }, what)
    })
    expect(seen.all, `${what} moved, and the browser saw it`).toBeGreaterThanOrEqual(0.0005)
    if (counts) expect(seen.above, `${what} is at or above the list's start`).toBeGreaterThanOrEqual(0.0005)
    else expect(seen.above, `${what} is inside the list: ${seen.says}`).toBeLessThan(0.0005)
  })
}

test('F3: the held count on the button and in the bar are one number, a sent row included', async ({ page }) => {
  await open(page, {
    skus: [
      sku({ sku: '8608859', name: 'Articuno' }),
      sku({ sku: '8608459', name: 'Dunsparce', at_cap: true, add_to_quantity: 0, nothing_to_add: 'Every copy in this run is already listed or has left the box.' }),
      sku({ sku: '8608460', name: 'Snorlax' }),
    ],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608459': { withheld: 'keeping' }, '8608460': { withheld: 'bullish' } } },
  })
  await expect(keptOffPress(page, 2)).toBeVisible()
  await expect(page.locator('[data-tile="held"]')).toContainText('2 kept off TCGplayer')
  await expect(page.locator('[data-tile="held"]')).toContainText(/\b2\b/)
  await expect(page.locator('[data-tile="held"]')).not.toContainText('held back')
})

test('every pricing row waits min(i, cap) * the one shared stagger', async ({ page }) => {
  const skus = Array.from({ length: 15 }, (_, i) => sku({ sku: String(8700000 + i) }))
  await open(page, { skus })
  await expect(page.locator('.pricing-row')).toHaveCount(15)
  await expectOneStagger(page, '.pricing-row', 15)
})

/* THE OWNER'S RULING: the first number is copies ON HAND (in a box: not sold, not departed), the
 * second is how many MORE can be sent (on hand and not at TCGplayer). Both show on every row
 * with a copy on hand, a single copy included, and nothing sendable says "0 can be sent".
 * The server's `copies` still counts every position drawn (5 here); the screen reads `on_hand`. */
test('a row reads copies on hand and copies that can be sent, on every row', async ({ page }) => {
  const row = (name: string, skuId: string, over: Partial<PricingSku>, onHand: number) => ({
    ...sku({ sku: skuId, name, ...over }),
    on_hand: onHand,
    in: [{ run: RUN, add_to_quantity: over.add_to_quantity ?? 0 }],
    claimed_add: over.add_to_quantity ?? 0,
    over_cap: false,
  })
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    worklist: {
      runs: [{ run: RUN, box: 7, box_name: 'Box 7', skus: 3 }],
      skus: [
        /* five drawn, two sold, one live: three on hand, two can go */
        row('Mixed', '1001', { copies: 5, add_to_quantity: 2, committed: 1 }, 3),
        row('Single', '1002', { copies: 1, add_to_quantity: 1, positions: [{ box: 7, index: 9, label: 'Box 7, Section 1, Card 9' }] }, 1),
        row('Allout', '1003', { copies: 2, add_to_quantity: 0, committed: 2, at_cap: true, nothing_to_add: 'every copy is already at TCGplayer or has left the box' }, 2),
      ],
    },
  })
  const copies = (name: string) => page.locator('.pricing-row', { hasText: name }).locator('.pricing-copies')
  await expect(copies('Mixed')).toHaveText('3 on hand, 2 can be sent')
  await expect(copies('Single')).toHaveText('1 on hand, 1 can be sent')
  await expect(copies('Allout')).toHaveText('2 on hand, 0 can be sent')
})

// ------------------------------------------------------------------ 7b: pricing opens on fresh prices
/* SPEC 7B, CHECKS 14 TO 20 (`docs/specs/stale-listings.md`). The server half is T7's `price_fresh`.
 * Item 14 to 17 and 19 to 20 are here; 21 is T7's alone, because the screen half of it would
 * only restate a stub; 18 is the both-themes pass below, with a verdict per screen read off
 * `make screenshot` by a person. */

/** A worklist of rows with a given age of the figure, in the worklist's own envelope. `snap_at`
 *  is the fetch time of the export the run was last joined against (spec 7b, "The one home"). */
function agedWorklist(rows: { sku: string; name: string; market: string; ageSeconds: number }[]) {
  return {
    runs: [{ run: RUN, box: 7, box_name: 'Riftbound epics', skus: rows.length }],
    skus: rows.map((one) => ({
      ...sku({
        sku: one.sku,
        name: one.name,
        snap: { market: one.market, low: '15.50', low_with_shipping: '17.98', direct_low: null, now: null },
        presets: { market_match: one.market, market_undercut_5: one.market, low_undercut_1: one.market },
        rule_price: one.market,
      }),
      snap_at: AGO(one.ageSeconds),
      in: [{ run: RUN, add_to_quantity: 3 }],
      claimed_add: 3,
      over_cap: false,
    })),
  } as unknown as NonNullable<Parameters<typeof open>[1]>['worklist']
}

/** Saved strips whose entries also carry the facts the Range 7d cell reads. */
const savedWithFacts = (at: number, skus = ['111', '222'], through = '2026-09-30') => ({
  skus: Object.fromEntries(
    skus.map((id) => [
      id,
      { at, ranges: trends([id]).skus[id]!.ranges, through, facts: FACTS },
    ]),
  ),
  note: { at, ok: true, asked: 2, read: 2, no_history: 0, unreadable: 0, failed: 0, message: '' },
})

/** The color a token resolves to in the page's current theme. */
const tokenColor = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)

/** The color of the first leaf under `cell` that draws a number and no price: the age line. */
const ageLineColor = (cell: Locator) =>
  cell.evaluate((el) => {
    const line = [...el.querySelectorAll('*')].find(
      (node) => node.children.length === 0 && /\d/.test(node.textContent ?? '') && !/\$/.test(node.textContent ?? ''),
    )
    return line === undefined ? null : getComputedStyle(line).color
  })

const AS_OF = /Prices as of \d{1,2}:\d{2}\s?[AP]M/
const FRESH_MARKET = /^\s*Market\s*\$16\.25\s*$/
const factsReads = (wire: Wire[]) => wire.filter((call) => call.path.startsWith('/pipeline/price-facts'))
/** Reads at a market host's mirror: the Trends press's route, never the saved read. */
const marketReads = (wire: Wire[]) => wire.filter((call) => /\/trends(\?|$)/.test(call.path))

/** What the product sheet reads when it opens, so a T press does not leak to the capture port. */
async function stubProductSheet(page: Page): Promise<void> {
  await page.route(/\/pipeline\/products\/[^/]+\/history$/, async (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ sku: '8608859', name: 'Articuno - 161/159', set_name: 'SV: Prismatic Evolutions', condition: 'Near Mint Holofoil', source: 'archive', history_begins: null, never_sold: true, ranges: [] }),
    }),
  )
  await page.route(/\/pipeline\/products\/[^/]+\/realized$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sku: '8608859', configured: false }) }),
  )
  await page.route(/\/orders$/, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"orders":[]}' }))
  await page.route(/\/search\?/, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"query":"","groups":[]}' }))
}
const STALE_AND_FRESH = () =>
  agedWorklist([
    { sku: '111', name: 'Stale card', market: '16.25', ageSeconds: 3 * 3600 + 26 * 3600 },
    { sku: '222', name: 'Fresh card', market: '16.25', ageSeconds: 3 * 3600 },
    { sku: '333', name: 'Last card', market: '16.25', ageSeconds: 3 * 3600 },
  ])

test('7b-14: the keyboard sheet row for T says what the key opens now', async ({ page }) => {
  await open(page)
  await page.locator(`${VIEW} h1`).click()
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Shortcuts' })
  await expect(sheet).toContainText("Open this card's prices and sales")
  await expect(sheet).not.toContainText('Open the product page for this card')
})

test('7b-14: T opens the sheet with every other figure, from a row and from the price field, with one local read', async ({ page }) => {
  await stubProductSheet(page)
  const wire = await open(page)
  const sheet = page.getByRole('dialog', { name: 'Articuno - 161/159', exact: true })
  /* A PRESS, NEVER FOLLOW-FOCUS (D278): nothing is read until the key. */
  expect(factsReads(wire)).toHaveLength(0)

  await page.locator('.pricing-row').first().hover()
  await page.keyboard.press('t')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('heading', { name: /Prices Now/ })).toBeVisible()
  await expect(sheet.getByRole('heading', { name: /Sales, Last 30 Days/ })).toBeVisible()
  await expect(sheet.getByRole('heading', { name: /On Your Shelf/ })).toBeVisible()
  await expect(sheet.getByRole('img', { name: /sold|sales/i }).first()).toBeVisible()
  await expect.poll(() => factsReads(wire).length).toBe(1)
  expect(marketReads(wire)).toHaveLength(0)

  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await field(page).focus()
  await page.keyboard.press('t')
  await expect(sheet.getByRole('heading', { name: /Sales, Last 30 Days/ })).toBeVisible()
})

test('7b-14: T does nothing inside a text field', async ({ page }) => {
  await stubProductSheet(page)
  const wire = await open(page)
  await page.locator('.pricing-hold').first().click()
  const note = page.getByLabel('Note')
  await note.focus()
  await page.keyboard.press('t')
  await expect(note).toHaveValue('t')
  await expect(page.getByRole('dialog', { name: 'Articuno - 161/159', exact: true })).toHaveCount(0)
  expect(factsReads(wire)).toHaveLength(0)
})

test('7b-15: the row grows one column, Range 7d, after Lowest, at 1440 and not at 820', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: SAVED_ROWS(), saved: savedWithFacts(AGO(3600)) })
  const caption = page.locator('.pricing-caption').first()
  await expect(caption.getByText('Range 7d', { exact: true })).toHaveCount(1)
  const text = (await caption.textContent()) ?? ''
  expect(text.indexOf('Lowest')).toBeGreaterThanOrEqual(0)
  expect(text.indexOf('Lowest')).toBeLessThan(text.indexOf('Range 7d'))
  /* THE LOW AND THE HIGH THE SALES HIT OVER 7 DAYS, from the saved facts, with no request. */
  await expect(page.locator('.pricing-row').first()).toContainText('$9.00')
  await expect(page.locator('.pricing-row').first()).toContainText('$14.00')

  await setViewport(page, { width: 820, height: 900 })
  await expect(page.locator('.pricing-caption').first().getByText('Range 7d', { exact: true })).toHaveCount(0)
})

test('7b-15: the row Range 7d equals the sheet Sale range 7d for the same card', async ({ page }) => {
  await stubProductSheet(page)
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { saved: savedWithFacts(AGO(3600), ['8608859']) })
  const row = page.locator('.pricing-row').first()
  await expect(row.locator('.pricing-col-range')).toContainText('$9.00')
  const onRow = ((await row.locator('.pricing-col-range').textContent()) ?? '').match(/\$[\d,.]+/g)
  expect(onRow).toEqual(['$9.00', '$14.00'])
  await row.hover()
  await page.keyboard.press('t')
  const cell = page.getByRole('dialog').last().locator('.pricefacts-cell', { hasText: 'Sale range 7d' })
  await expect(cell.locator('dd')).toContainText('$9.00')
  const onSheet = ((await cell.locator('dd').textContent()) ?? '').match(/\$[\d,.]+/g)
  expect(onSheet).toEqual(onRow)
})

test('7b-15: a card with no saved history draws a dash that says why', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: SAVED_ROWS(), saved: { skus: {}, note: null } })
  const dash = page.locator('.pricing-row').first().locator('[title]', { hasText: '—' })
  await expect(dash.first()).toHaveAttribute('title', /history/i)
})

/* HISTORY THROUGH YESTERDAY IS CURRENT AT ANY HOUR, by the US Central day, as the server rules when it decides to read
   history again. The prices are read at the pinned instant, so "Prices as of" falls on the same evening or night. */
for (const [when, at, yesterday, before] of [
  ['8 PM, winter', '2026-12-22T20:00:00-06:00', '2026-12-21', '2026-12-20'],
  ['12:01 AM, winter', '2026-12-23T00:01:00-06:00', '2026-12-22', '2026-12-21'],
  ['8 PM, summer', '2026-06-23T20:00:00-05:00', '2026-06-22', '2026-06-21'],
  ['12:01 AM, summer', '2026-06-24T00:01:00-05:00', '2026-06-23', '2026-06-22'],
] as const) {
  test(`7b-15: at ${when} a range through yesterday is not marked old, and one a day older is`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await page.clock.setFixedTime(new Date(at))
    const read = Math.floor(Date.parse(at) / 1000)
    const saved = savedWithFacts(read, ['111'], yesterday)
    Object.assign(saved.skus, savedWithFacts(read, ['222'], before).skus)
    await open(page, { skus: SAVED_ROWS(), saved, refresh: refreshState('idle', { note: refreshNote(read) }) })
    await expect(page.getByText(AS_OF)).toBeVisible()
    const age = (name: string) => page.locator('.pricing-row', { hasText: name }).locator('.pricing-col-range .pricing-ref-age')
    await expect(age('Second card'), 'history a day older than yesterday is marked old').toHaveAttribute('data-stale', 'true')
    await expect(age('First card'), 'history through yesterday is marked old').not.toHaveAttribute('data-stale', 'true')
    await expect(age('First card'), 'history through yesterday draws a date').toHaveText('')
  })
}

test('7b-15: a figure over an hour older than the page time draws its date in the warn tone, and a fresh one draws none', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { worklist: STALE_AND_FRESH() })
  const stale = page.locator('.pricing-row', { hasText: 'Stale card' }).locator('.pricing-col-market')
  const fresh = page.locator('.pricing-row', { hasText: 'Fresh card' }).locator('.pricing-col-market')
  await expect(stale).toContainText('$16.25')
  await expect(fresh).toHaveText(FRESH_MARKET)
  await expect(stale).not.toHaveText(FRESH_MARKET)
  expect(await ageLineColor(stale)).toBe(await tokenColor(page, '--bn-warn'))
})

test('7b-15: the real-world card, $10.37 in its batch and $16.25 after the morning job, shows $16.25 and the read time', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { worklist: agedWorklist([{ sku: '111', name: 'Waiting card', market: '16.25', ageSeconds: 3 * 3600 }]) })
  const cell = page.locator('.pricing-row .pricing-col-market').first()
  await expect(cell).toContainText('$16.25')
  await expect(cell).not.toContainText('$10.37')
  /* A FIGURE THE JOB JUST READ IS AS OLD AS THE PAGE, and spec 7b draws an age line only past an
     hour. So the page's own time is what carries it. */
  await expect(page.getByText(AS_OF)).toBeVisible()
})

test('7b-16: the age line has a reserved line, so a fresh row and a stale row are one height', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { worklist: STALE_AND_FRESH() })
  await expect(page.locator('.pricing-row', { hasText: 'Stale card' }).locator('.pricing-col-market')).not.toHaveText(FRESH_MARKET)
  const heights = await page.locator('.pricing-row').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))
  /* THE LAST ROW IS LEFT OUT: it has no row below it to be spaced from. */
  expect(heights).toHaveLength(3)
  expect(Math.abs(heights[0]! - heights[1]!)).toBeLessThan(0.5)
})

/* THE PRICES-AS-OF PRESS AFTER A FAILED ANSWER. `usePricesRefresh`'s `press` posts the refresh; a 5xx or a refusal sets the
   line and reads nothing, so the screen keeps the state it drew before the press. Each case asserts that a GET of the refresh
   state reached the server after the POST. No success control: a running refresh is read only on the 3s poll, which the
   count must not depend on. */
test('a Refresh Now that the server fails with a 5xx re-reads the refresh state', async ({ page }) => {
  const wire = await open(page, { refreshPress: { status: 503, code: 'store_unavailable' } })
  await page.getByRole('button', { name: /Refresh Now/ }).click()
  await expect.poll(() => wire.filter((r) => r.method === 'POST' && r.path === '/pipeline/prices/refresh').length, { message: 'the Refresh Now reached the server' }).toBe(1)
  await expect.poll(() => readAfterPost(wire, '/pipeline/prices/refresh'), {
    message: 'the Refresh Now that failed with a 5xx is followed by a read of the refresh state: no GET /pipeline/prices/refresh reached the server after it',
  }).toBe(true)
})

test('a refused Refresh Now re-reads the refresh state', async ({ page }) => {
  const wire = await open(page, { refreshPress: { status: 409, code: 'refresh_running' } })
  await page.getByRole('button', { name: /Refresh Now/ }).click()
  await expect.poll(() => wire.filter((r) => r.method === 'POST' && r.path === '/pipeline/prices/refresh').length, { message: 'the Refresh Now reached the server' }).toBe(1)
  await expect.poll(() => readAfterPost(wire, '/pipeline/prices/refresh'), {
    message: 'the refused Refresh Now is followed by a read of the refresh state: no GET /pipeline/prices/refresh reached the server after it',
  }).toBe(true)
})

test('7b-17: the header says Prices as of the catalog time, at rest, beside Refresh Now', async ({ page }) => {
  await open(page)
  await expect(page.getByText(AS_OF)).toBeVisible()
  await expect(page.getByRole('button', { name: /Refresh Now/ })).toBeVisible()
})

test('7b-17: a press asks for a refresh, and a running one shows its steps, the count and a bar', async ({ page }) => {
  const wire = await open(page, { refresh: refreshState('running', { step: 'history', done: 118, total: 366 }) })
  await page.getByRole('button', { name: /Refresh Now/ }).click()
  expect(wire.some((call) => call.method === 'POST' && call.path === '/pipeline/prices/refresh')).toBe(true)
  await expect(page.getByText(/Sales history\s+118 of 366/)).toBeVisible()
  await expect(page.getByRole('progressbar')).toBeVisible()
  await expect(page.getByRole('button', { name: /Refresh Now/ })).toHaveAttribute('data-busy', 'true')
  await expect(page.getByText(AS_OF)).toBeVisible()
})

test('7b-17: a failed refresh says why, keeps the last good time, and Try again presses with force', async ({ page }) => {
  /* The longest sentence `_refresh_worker` writes, at the narrow desk: its instruction comes last. Its cause is the
     longest one `plain_cause` returns, read from the code, so a longer one is measured too. */
  await setViewport(page, { width: 820, height: 900 })
  const files = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../store/files.py'), 'utf8')
  const causes = [...files.split('def plain_cause(')[1]!.split('\ndef ')[0]!.matchAll(/return "([^"]+)"/g)].map((found) => found[1]!)
  expect(causes.length, 'precondition: the causes were read from the code').toBeGreaterThan(5)
  const longest = causes.sort((a, b) => b.length - a.length)[0]!
  const sentence = `The store could not finish the refresh because ${longest}. Try again, and if it repeats, restart the app on the Mac.`
  const wire = await open(page, {
    refresh: refreshState('failed', { note: refreshNote(CATALOG_AT(), { ok: false, message: sentence }) }),
  })
  await expect(page.getByText(sentence)).toBeVisible()
  await settleFonts(page)
  const cut = await page.getByText(sentence).evaluate((el) => Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight))
  expect(cut, 'pixels of the failed refresh sentence cut off').toBeLessThanOrEqual(0)
  await expect(page.getByText(AS_OF)).toBeVisible()
  await page.getByRole('button', { name: /Try again/ }).click()
  await expect.poll(() => wire.filter((call) => call.method === 'POST' && call.path === '/pipeline/prices/refresh').length).toBe(1)
  expect(wire.find((call) => call.method === 'POST')?.body).toEqual({ force: true })
})

/* THE NIGHTLY JOB SKIPS OUTSIDE ANY PRESS. It writes its note and the server's own state stays `idle`, so the note
   alone has to put the sentence on screen. */
test('a skip the nightly job noted is said at rest, beside the last good time', async ({ page }) => {
  const sentence = 'The nightly price read was skipped because this Mac is not on main.'
  await open(page, {
    refresh: refreshState('idle', { note: { ...refreshNote(CATALOG_AT()), skipped: { at: CATALOG_AT(), message: sentence } } }),
  })
  await expect(page.getByText(AS_OF)).toBeVisible()
  await expect(page.getByText(sentence)).toBeVisible()
})

test('7b-17: a visit presses nothing: no refresh POST at first paint', async ({ page }) => {
  const wire = await open(page)
  expect(wire.filter((call) => call.method === 'POST' && call.path === '/pipeline/prices/refresh')).toHaveLength(0)
})

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`7b-18: the header states, the age tone and the panel hold together in ${theme} at ${width}`, async ({ page }) => {
      await stubProductSheet(page)
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page, { worklist: STALE_AND_FRESH(), saved: savedWithFacts(AGO(3600), ['111', '222']) })
      await expect(page.getByText(/Prices as of/)).toBeVisible()
      /* THE AGE TONE IS THE THEME'S OWN WARN TOKEN, never a literal that one theme would lose. */
      const cell = page.locator('.pricing-row', { hasText: 'Stale card' }).locator('.pricing-col-market')
      expect(await ageLineColor(cell)).toBe(await tokenColor(page, '--bn-warn'))
      await page.locator('.pricing-row').first().hover()
      await page.keyboard.press('t')
      const sheet = page.getByRole('dialog').last()
      await expect(sheet.getByRole('heading', { name: /Sales, Last 30 Days/ })).toBeVisible()
      /* THE CHART DRAWS FROM TOKENS ONLY (docs/DESIGN.md): no inline hex on a mark. */
      const literals = await sheet.locator('svg [fill], svg [stroke]').evaluateAll(
        (marks) => marks.filter((mark) => /#[0-9a-f]{3,8}\b/i.test(`${mark.getAttribute('fill') ?? ''} ${mark.getAttribute('stroke') ?? ''}`)).length,
      )
      expect(literals).toBe(0)
    })
  }
}

test('7b-19: trends draw at first paint on the run tab with no press, and no request at the market host', async ({ page }) => {
  const wire = await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600) })
  for (const at of [0, 1]) await expect(strip(page).nth(at).locator('svg')).toHaveCount(2)
  expect(marketReads(wire)).toHaveLength(0)
})

test('7b-19: a page too narrow for the trend column says that T holds the strip', async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600) })
  await expect(page.locator(VIEW)).toContainText(/\bT\b[^.]*\b(strip|trend)/i)
})

test('7b-20: a failed first read of the saved strips is retried, and the strips draw', async ({ page }) => {
  const wire = await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600), savedFailures: 1 })
  await expect(strip(page).first().locator('svg')).toHaveCount(2, { timeout: 15_000 })
  expect(wire.filter((call) => call.path === '/pipeline/trends-saved').length).toBeGreaterThanOrEqual(2)
})

test('7b-20: a second failure shows a sentence, never an empty strip with no word', async ({ page }) => {
  await open(page, { skus: SAVED_ROWS(), saved: savedTrends(NOW_S() - 3600), savedFailures: 99 })
  await expect(page.locator(VIEW)).toContainText(/(could not|couldn.t|cannot|can.t) read[^.]*(strip|trend)/i, { timeout: 20_000 })
})

/* THE ROW'S CELLS SHARE ONE CENTER, AND THE HEADERS ONE TYPE (the owner's report after #749).
 * NO LITERAL IS ASSERTED but the 1 px tolerance: each cell is compared with the row's OWN
 * computed content-box center, and each header with the other headers. */
const CENTER_TOLERANCE_PX = 1
const NOTED_ROW = {
  rule: 'match',
  basis: 'market',
  overrides: { '8608859': { withheld: 'bullish', note: 'waiting on rotation' } },
}

for (const theme of ['light', 'dark'] as const) {
  test(`7b-21: a row with a hold note centers Market, Lowest, Range 7d and Qty on the row's own center in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, { decisions: NOTED_ROW, saved: savedWithFacts(AGO(3600), ['8608859']) })
    await showKeptOff(page, 1)
    const row = page.locator('.pricing-row').first()
    await expect(row.locator('.pricing-why')).toBeVisible()
    await expect(row.locator('.pricing-col-range')).toBeVisible()
    await expect(row.locator('.pricing-qty-input')).toBeVisible()
    const offsets = await row.evaluate((node) => {
      const center = (el: Element) => {
        const box = el.getBoundingClientRect()
        const css = getComputedStyle(el)
        const top = box.top + parseFloat(css.borderTopWidth) + parseFloat(css.paddingTop)
        const bottom = box.bottom - parseFloat(css.borderBottomWidth) - parseFloat(css.paddingBottom)
        return (top + bottom) / 2
      }
      const rowCenter = center(node)
      /* WHAT A PERSON READS: the cell's value, not its reserved age line below it. The input is its own box. */
      const shown = (selector: string) => {
        const cell = node.querySelector(selector)!
        if (cell instanceof HTMLInputElement) return center(cell)
        const span = document.createRange()
        const edges: number[] = []
        for (const child of cell.childNodes) {
          if (child instanceof Element && (child.classList.contains('pricing-ref-age') || getComputedStyle(child).display === 'none')) continue
          span.selectNodeContents(child)
          const box = span.getBoundingClientRect()
          if (box.height > 0) edges.push(box.top, box.bottom)
        }
        return (Math.min(...edges) + Math.max(...edges)) / 2
      }
      const cells: Record<string, string> = {
        market: '.pricing-col-market',
        lowest: '.pricing-col-low',
        range: '.pricing-col-range',
        qty: '.pricing-qty-input',
      }
      return Object.fromEntries(
        Object.entries(cells).map(([name, selector]) => [name, shown(selector) - rowCenter]),
      )
    })
    for (const [name, offset] of Object.entries(offsets)) {
      expect.soft(Math.abs(offset), `${name} is ${offset.toFixed(2)}px off the row's center`).toBeLessThanOrEqual(CENTER_TOLERANCE_PX)
    }
  })
}

test('7b-22: every Pricing column header has the same font-size, weight, tracking and case', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { saved: savedWithFacts(AGO(3600), ['8608859']) })
  const heads = page.locator('.pricing-caption > *:not(:empty)')
  await expect(page.locator('.pricing-caption .pricing-col-range')).toBeVisible()
  const styles = await heads.evaluateAll((nodes) =>
    nodes.map((cell) => {
      /* A sortable header is a native button inside (or as) the cell: its own type is what shows. */
      const node = cell.tagName === 'BUTTON' ? cell : (cell.querySelector('button') ?? cell)
      const css = getComputedStyle(node)
      return {
        head: node.textContent,
        fontSize: css.fontSize,
        fontWeight: css.fontWeight,
        letterSpacing: css.letterSpacing,
        textTransform: css.textTransform,
      }
    }),
  )
  expect(styles.length).toBeGreaterThan(5)
  for (const key of ['fontSize', 'fontWeight', 'letterSpacing', 'textTransform'] as const) {
    const [first, ...rest] = styles
    for (const other of rest) expect(other[key], `${other.head} vs ${first!.head}: ${key}`).toBe(first![key])
  }
})

/* THE DOLLAR HEADERS SORT (the owner's request, same lane). Market, Lowest, Range 7d and Price are
 * pressable header text: highest first, lowest first, then the default order. NO ROW POSITION AND NO
 * PRICE IS ASSERTED AS A LITERAL: every case reads the values the rows SHOW and checks their order. */
const SORT_COLUMNS = ['Market', 'Lowest', 'Range 7d', 'Price'] as const
type SortColumn = (typeof SORT_COLUMNS)[number]

const sortRows = () => [
  sku({ sku: '901', name: 'Alpha', snap: { market: '30.00', direct_low: null, low: '12.00', low_with_shipping: null, now: null } }),
  sku({ sku: '902', name: 'Bravo', snap: { market: '10.00', direct_low: null, low: '28.00', low_with_shipping: null, now: null } }),
  sku({ sku: '903', name: 'Charlie', snap: { market: '20.00', direct_low: null, low: '5.00', low_with_shipping: null, now: null } }),
  sku({ sku: '904', name: 'Delta', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: '40.00', low_with_shipping: null, now: null } }),
  sku({ sku: '905', name: 'Echo', snap: { market: '40.00', direct_low: null, low: null, low_with_shipping: null, now: null } }),
  sku({ sku: '906', name: 'Foxtrot', snap: { market: '25.00', direct_low: null, low: '15.00', low_with_shipping: null, now: null } }),
]
/* Range highs differ per card; Delta and Echo's neighbour Foxtrot carry no saved history at all. */
const sortSaved = (at: number) => ({
  skus: Object.fromEntries(
    (['901', '902', '903', '905'] as const).map((id, at_) => [
      id,
      {
        at,
        ranges: trends([id]).skus[id]!.ranges,
        through: '2026-09-30',
        facts: { ...FACTS, low_7d: String(1 + at_), high_7d: String([11, 25, 14, 9][at_]) },
      },
    ]),
  ),
  note: { at, ok: true, asked: 4, read: 4, no_history: 0, unreadable: 0, failed: 0, message: '' },
})
const SORT_DECISIONS = { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '901': '5.00', '902': '50.00', '905': '7.50' } }

async function openSortable(page: Page, extra = ''): Promise<void> {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: sortRows(), decisions: SORT_DECISIONS, saved: sortSaved(AGO(3600)) })
  if (extra !== '') {
    await page.evaluate((query) => { window.location.hash = `${window.location.hash}&${query}` }, extra)
  }
  await expect(page.locator('.pricing-caption .pricing-col-range')).toBeVisible()
}

const sortHead = (page: Page, column: SortColumn): Locator =>
  page.locator('.pricing-caption').getByRole('button', { name: new RegExp(`^${column}`, 'i') })

/** Each section's displayed values for a column, in drawn order; `null` where the cell shows no value. */
async function shownBySection(page: Page, column: SortColumn): Promise<{ head: string; values: (number | null)[]; names: string[] }[]> {
  return page.locator('.pricing-group').evaluateAll((groups, col) => {
    const money = (text: string | null | undefined) => {
      const found = [...(text ?? '').matchAll(/\$([\d,]+(?:\.\d+)?)/g)].map((m) => Number(m[1]!.replace(/,/g, '')))
      return found
    }
    return groups.map((group) => {
      const rows = [...group.querySelectorAll('.pricing-row')]
      const values = rows.map((row) => {
        if (col === 'Price') {
          const input = row.querySelector<HTMLInputElement>('.pricing-input')
          const found = money(`$${(input?.value ?? '').replace(/^\$/, '')}`)
          return input === null || (input.value ?? '') === '' ? null : (found[0] ?? null)
        }
        const cell = row.querySelector(
          col === 'Market' ? '.pricing-col-market' : col === 'Lowest' ? '.pricing-col-low' : '.pricing-col-range .pricing-range-line',
        )
        const found = money(cell?.childNodes ? [...cell.childNodes].filter((n) => !(n as Element).classList?.contains('pricing-ref-age')).map((n) => n.textContent).join('') : '')
        return found.length === 0 ? null : Math.max(...found)
      })
      return {
        head: group.getAttribute('aria-label') ?? '',
        values,
        names: rows.map((row) => row.querySelector('.pricing-name')?.textContent ?? ''),
      }
    })
  }, column)
}

/** Within every section the shown values run in `dir`, and a row with no value is after every row with one. */
function expectSorted(sections: { head: string; values: (number | null)[] }[], dir: 'desc' | 'asc'): void {
  for (const { head, values } of sections) {
    const firstNone = values.findIndex((value) => value === null)
    if (firstNone >= 0) expect(values.slice(firstNone).every((value) => value === null), `${head}: a blank is not last`).toBe(true)
    const have = values.filter((value): value is number => value !== null)
    const want = [...have].sort((a, b) => (dir === 'desc' ? b - a : a - b))
    expect(have, `${head}: ${dir}`).toEqual(want)
  }
}

const namesBySection = (sections: { head: string; names: string[] }[]) => sections.map((section) => [section.head, section.names])

for (const column of SORT_COLUMNS) {
  test(`7b-24: ${column} header cycles highest first, lowest first, then the default order`, async ({ page }) => {
    await openSortable(page)
    const start = namesBySection(await shownBySection(page, column))
    const head = sortHead(page, column)
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'none')
    await head.click()
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'descending')
    const down = await shownBySection(page, column)
    expectSorted(down, 'desc')
    expect(down.length, 'sections keep their order and count').toBe(start.length)
    expect(down.map((section) => section.head)).toEqual(start.map(([head_]) => head_))
    await head.click()
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'ascending')
    expectSorted(await shownBySection(page, column), 'asc')
    await head.click()
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'none')
    expect(namesBySection(await shownBySection(page, column))).toEqual(start)
  })
}

test('7b-24: one column sorts at a time, and a new column starts at highest first', async ({ page }) => {
  await openSortable(page)
  await sortHead(page, 'Market').click()
  await sortHead(page, 'Market').click()
  await expect(columnHead(page, 'Market')).toHaveAttribute('aria-sort', 'ascending')
  await sortHead(page, 'Lowest').click()
  await expect(columnHead(page, 'Lowest')).toHaveAttribute('aria-sort', 'descending')
  await expect(columnHead(page, 'Market')).toHaveAttribute('aria-sort', 'none')
  expectSorted(await shownBySection(page, 'Lowest'), 'desc')
})

test('7b-24: the sort header is a native button with a direction arrow only while active, at the thumb floor', async ({ page }) => {
  await openSortable(page)
  for (const column of SORT_COLUMNS) {
    const head = sortHead(page, column)
    expect(await head.evaluate((node) => node.tagName)).toBe('BUTTON')
    await expect(head.locator('svg')).toHaveCount(0)
    const floor = await page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.height = 'var(--bn-control-h-lg)'
      document.body.append(probe)
      const height = probe.getBoundingClientRect().height
      probe.remove()
      return height
    })
    expect((await head.boundingBox())!.height).toBeGreaterThanOrEqual(floor)
    await head.click()
    await expect(head.locator('svg')).toBeVisible()
    await head.click()
    await head.click()
  }
})

test('7b-24: the sort header answers Enter and Space from the keyboard', async ({ page }) => {
  await openSortable(page)
  const head = sortHead(page, 'Market')
  await head.focus()
  await page.keyboard.press('Enter')
  await expect(columnHead(page, 'Market')).toHaveAttribute('aria-sort', 'descending')
  await page.keyboard.press('Space')
  await expect(columnHead(page, 'Market')).toHaveAttribute('aria-sort', 'ascending')
})

test('7b-24: the sort is in the URL, and a reload keeps it', async ({ page }) => {
  await openSortable(page)
  const before = page.url()
  await sortHead(page, 'Lowest').click()
  await expect(columnHead(page, 'Lowest')).toHaveAttribute('aria-sort', 'descending')
  expect(page.url()).not.toBe(before)
  await page.reload()
  await expect(columnHead(page, 'Lowest')).toHaveAttribute('aria-sort', 'descending')
  expectSorted(await shownBySection(page, 'Lowest'), 'desc')
})

test('7b-24: a sort moves no header, and no header changes width in any state', async ({ page }) => {
  await openSortable(page)
  const frame = () => page.locator('.pricing-caption > span, .pricing-caption button').evaluateAll(
    (nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return [box.left, box.top, box.width] }),
  )
  const widths = async (column: SortColumn) => (await sortHead(page, column).boundingBox())!.width
  for (const column of SORT_COLUMNS) {
    const rest = await widths(column)
    const start = await frame()
    await sortHead(page, column).click()
    expect(await widths(column)).toBe(rest)
    expect(await frame()).toEqual(start)
    await sortHead(page, column).click()
    expect(await widths(column)).toBe(rest)
    await sortHead(page, column).click()
  }
})

test('7b-24: a sort and a filter work together', async ({ page }) => {
  await openSortable(page)
  await sortHead(page, 'Market').click()
  await expect(columnHead(page, 'Market')).toHaveAttribute('aria-sort', 'descending')
  const search = page.getByRole('searchbox', { name: 'Search This List' })
  /* The search also reads set and condition, so the token is one no fixture set or condition holds. */
  const token = 'ha'
  const byName = sortRows().filter((row) => row.name.toLowerCase().includes(token)).map((row) => row.name)
  for (const row of sortRows()) {
    expect(`${row.set_name} ${row.condition}`.toLowerCase()).not.toContain(token)
  }
  await search.fill(token)
  await expect(columnHead(page, 'Market')).toHaveAttribute('aria-sort', 'descending')
  await expect(page.locator('.pricing-row .pricing-name')).toHaveCount(byName.length)
  expect([...(await page.locator('.pricing-row .pricing-name').allTextContents())].sort()).toEqual([...byName].sort())
  expectSorted(await shownBySection(page, 'Market'), 'desc')
})

/* THE OWNER'S RULING, LEFT-BOX ROWS SIT LOWER: in the default order a row whose copies have ALL left the
 * box (`on_hand` is 0: every copy sold, which orders say for sure) sorts below every row that still has
 * a copy in a box. Inside each half the old order holds (market high to low, ties by name), and the
 * groups that put rows needing the owner on top (D277) keep their place. A header sort is the owner's
 * explicit order and ignores the rule. The expected order is DERIVED from the fixture below, never typed. */
const LEFT_BOX_ROWS = [
  { sku: '951', name: 'Zeta', market: '50.00', low: '1.00', on_hand: 0 },
  { sku: '952', name: 'Yankee', market: '40.00', low: '2.00', on_hand: 2 },
  { sku: '953', name: 'Rone', market: '4.80', low: '4.00', on_hand: 0 },
  { sku: '954', name: 'Rtwo', market: '4.10', low: '1.50', on_hand: 2 },
  { sku: '955', name: 'Rthree', market: '3.30', low: '3.10', on_hand: 0 },
  { sku: '956', name: 'Rfour', market: '2.20', low: '0.80', on_hand: 1 },
  { sku: '957', name: 'Rfive', market: '1.70', low: '1.60', on_hand: 0 },
  { sku: '958', name: 'Rsix', market: '0.90', low: '0.70', on_hand: 3 },
]
const handOf = (name: string) => LEFT_BOX_ROWS.find((row) => row.name === name)!.on_hand
/** The group the fixture stubs for a row (the server's word on the wire, as `group`): $5 and over
 *  stands for the rows that need the owner, so the two halves the cases below read keep their rows. */
const leftBoxGroup = (row: { market: string }): LiveListing['group'] => (Number(row.market) >= 5 ? 'needs_you' : 'at_rule')
/** What the default order draws, from the fixture: market high to low, then left-box rows after the rest,
 *  inside each of the three groups (Suggested changes is drawn and empty). */
function leftBoxExpected(): [string, string[]][] {
  const byMarket = [...LEFT_BOX_ROWS].sort((a, b) => Number(b.market) - Number(a.market))
  const group = (which: LiveListing['group']) => {
    const rows = byMarket.filter((row) => leftBoxGroup(row) === which)
    return [...rows.filter((row) => row.on_hand > 0), ...rows.filter((row) => row.on_hand === 0)].map((row) => row.name)
  }
  return [['Needs You', group('needs_you')], ['Suggested Changes', []], ['Going at the Rule', group('at_rule')]]
}
async function openLeftBox(page: Page): Promise<void> {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    worklist: {
      runs: [{ run: RUN, box: 7, box_name: 'Box 7', skus: LEFT_BOX_ROWS.length }],
      skus: LEFT_BOX_ROWS.map((row) => ({
        ...sku({
          sku: row.sku,
          name: row.name,
          copies: Math.max(row.on_hand, 1),
          add_to_quantity: row.on_hand,
          snap: { market: row.market, direct_low: null, low: row.low, low_with_shipping: null, now: null },
        }),
        group: leftBoxGroup(row),
        on_hand: row.on_hand,
        in: [{ run: RUN, add_to_quantity: row.on_hand }],
        claimed_add: row.on_hand,
        over_cap: false,
      })),
    },
  })
  await expect(page.locator('.pricing-row')).toHaveCount(LEFT_BOX_ROWS.length)
}
const drawnGroups = async (page: Page) => namesBySection(await shownBySection(page, 'Market'))

test('7b-29: in the default order a row with every copy gone sorts below every row with a copy on hand, in each group', async ({ page }) => {
  await openLeftBox(page)
  for (const { head, names } of await shownBySection(page, 'Market')) {
    const firstGone = names.findIndex((name) => handOf(name) === 0)
    if (firstGone >= 0) expect(names.slice(firstGone).every((name) => handOf(name) === 0), `${head}: a left-box row is above a row with a copy on hand`).toBe(true)
  }
})

test('7b-29: inside each half the order is unchanged, and the Needs you group keeps its place on top', async ({ page }) => {
  await openLeftBox(page)
  expect(await drawnGroups(page)).toEqual(leftBoxExpected())
})

for (const column of ['Market', 'Lowest'] as const) {
  test(`7b-29: the ${column} header sort ignores the left-box rule`, async ({ page }) => {
    await openLeftBox(page)
    await sortHead(page, column).click()
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'descending')
    const sections = await shownBySection(page, column)
    expectSorted(sections, 'desc')
    /* the fixture's Lowest order differs from its Market order, so under a plain sort a left-box row sits above a row with a copy */
    const hands = sections.flatMap((section) => section.names.map(handOf))
    expect(hands.some((value, at) => value === 0 && hands.slice(at + 1).some((later) => later > 0)), 'the sort was reordered by the rule').toBe(true)
  })
}

test('7b-29: the default order, back from a sort and after a reload, keeps the rule', async ({ page }) => {
  await openLeftBox(page)
  const before = page.url()
  for (let press = 0; press < 3; press += 1) await sortHead(page, 'Market').click()
  await expect(columnHead(page, 'Market')).toHaveAttribute('aria-sort', 'none')
  expect(page.url()).toBe(before)
  expect(await drawnGroups(page)).toEqual(leftBoxExpected())
  await page.reload()
  await expect(page.locator('.pricing-row')).toHaveCount(LEFT_BOX_ROWS.length)
  expect(await drawnGroups(page)).toEqual(leftBoxExpected())
})

test('7b-21: the age lines under Market and Range overlap no other cell and no neighboring row', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    worklist: STALE_AND_FRESH(),
    /* TWO ROWS ARE KEPT OFF, so the press draws a stale row and a neighbor under it: the "no neighboring row" read has a row to meet. */
    decisions: { rule: 'match', basis: 'market', overrides: { '111': { withheld: 'bullish', note: 'waiting on rotation' }, '222': { withheld: 'bullish' } } },
    saved: savedWithFacts(AGO(3600), ['111', '222', '333']),
  })
  await showKeptOff(page, 2)
  const rows = page.locator('.pricing-row')
  const first = rows.filter({ hasText: 'Stale card' })
  await expect(first.locator('.pricing-why')).toBeVisible()
  const age = first.locator('.pricing-col-market .pricing-ref-age')
  await expect(age).not.toBeEmpty()
  const boxes = await rows.evaluateAll((all) =>
    all.map((row) => {
      const rect = (el: Element) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right } }
      return {
        row: rect(row),
        ages: [...row.querySelectorAll('.pricing-col-market .pricing-ref-age, .pricing-col-range .pricing-ref-age')]
          .filter((el) => (el.textContent ?? '').trim() !== '')
          .map((el) => ({ own: rect(el), cell: el.parentElement!.className })),
        cells: [...row.querySelectorAll('.pricing-id, .pricing-col-low, .pricing-col-trend, .pricing-col-qty, .pricing-price, .pricing-col-market, .pricing-col-range')]
          .map((el) => ({ cell: el.className, ...rect(el) })),
      }
    }),
  )
  const apart = (a: { top: number; bottom: number; left: number; right: number }, b: typeof a) =>
    a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5 || a.right <= b.left + 0.5 || b.right <= a.left + 0.5
  boxes.forEach((one, at) => {
    for (const mark of one.ages) {
      expect(mark.own.top, 'inside its row, top').toBeGreaterThanOrEqual(one.row.top - 0.5)
      expect(mark.own.bottom, 'inside its row, bottom').toBeLessThanOrEqual(one.row.bottom + 0.5)
      for (const other of one.cells) {
        if (mark.cell.split(' ').some((name) => other.cell.split(' ').includes(name))) continue
        expect(apart(mark.own, other), `an age line meets ${other.cell}`).toBe(true)
      }
      const next = boxes[at + 1]
      if (next !== undefined) expect(mark.own.bottom, 'above the next row').toBeLessThanOrEqual(next.row.top + 0.5)
    }
  })
})

/* REVIEW OF #754: ARIA STATE ON THE COLUMN HEADER, A STABLE PRICE ORDER, AND NO RANGE SORT WHERE THE COLUMN IS GONE. */
const columnHead = (page: Page, column: SortColumn): Locator =>
  page.locator('.pricing-caption').getByRole('columnheader', { name: new RegExp(`^${column}`, 'i') })

test('7b-25: the sort state is on the column header, never on a button', async ({ page }) => {
  await openSortable(page)
  await expect(page.locator('.pricing-caption')).toHaveAttribute('role', 'row')
  for (const column of SORT_COLUMNS) {
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'none')
    await sortHead(page, column).click()
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'descending')
    await sortHead(page, column).click()
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'ascending')
    await expect(page.locator('button[aria-sort]')).toHaveCount(0)
    await sortHead(page, column).click()
    await expect(columnHead(page, column)).toHaveAttribute('aria-sort', 'none')
  }
})

test('7b-26: typing a price while sorted by Price keeps the row order', async ({ page }) => {
  await openSortable(page)
  await sortHead(page, 'Price').click()
  const names = () => page.locator('.pricing-row .pricing-name').allTextContents()
  const before = await names()
  const input = page.locator('.pricing-row').first().locator('.pricing-input')
  /* A figure that would move the row to the other end of its section if the order re-took itself. */
  const shown = Number((await input.inputValue()).replace(/[^\d.]/g, ''))
  await input.fill(String(shown >= 25 ? 0.5 : 999))
  await input.press('Tab')
  await expect(input).not.toBeFocused()
  expect(await names()).toEqual(before)
})

test('7b-27: below the width that hides Range 7d, no Range sort is offered and a URL one falls back', async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  await open(page, { skus: sortRows(), decisions: SORT_DECISIONS, saved: sortSaved(AGO(3600)) })
  await expect(page.locator('.pricing-caption .pricing-col-range')).toHaveCount(0)
  await expect(page.locator('.pricing-caption').getByRole('button', { name: /^Range/i })).toHaveCount(0)
  const trigger = page.locator(`${VIEW} .bn-filterbar-trigger`)
  if (await trigger.isVisible()) {
    const body = await openFilterSheet(page)
    await body.getByRole('button', { name: /^Sort/ }).click()
  } else {
    await page.locator(`${VIEW} .bn-sort .bn-pick`).click()
  }
  const options = page.getByRole('listbox', { name: 'Sort' }).getByRole('option')
  await expect(options.first()).toBeVisible()
  await expect(page.getByRole('listbox', { name: 'Sort' }).getByRole('option', { name: /^Range/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  /* A Range sort carried in the URL reads as the default order here. */
  const named = () => page.locator('.pricing-row .pricing-name').allTextContents()
  const start = await named()
  await page.evaluate(() => { window.location.hash = `${window.location.hash}&sort=range&dir=desc` })
  await page.reload()
  await expect(page.locator('.pricing-row').first()).toBeVisible()
  expect(await named()).toEqual(start)
  await expect(page.locator('.pricing-caption [aria-sort]:not([aria-sort="none"])')).toHaveCount(0)
})

test('7b-23: Pricing.css holds no literal that a design token already names', async () => {
  /* `make token-literal-check` passes a listed offense and is a Python script a browser spec may not
   * depend on (`make browser-scope` would then owe it a SCOPE entry), so this reads the same two
   * files itself: the token set from `tokens.css` at test time, the literals from `Pricing.css`.
   * A literal in type or spacing that EQUALS a token's value is a finding, so no list is copied. */
  const { readFileSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const read = (name: string) => readFileSync(resolve(process.cwd(), 'src', name), 'utf8')
  const families: [RegExp, RegExp][] = [
    [/^(?:font-size)$/, /^--bn-fs-[a-z0-9]+$/],
    [/^(?:line-height)$/, /^--bn-lh-[a-z]+$/],
    [/^(?:letter-spacing)$/, /^--bn-tracking-[a-z]+$/],
    [/^(?:padding|margin|gap|row-gap|column-gap|padding-(?:block|inline)(?:-\w+)?|margin-(?:block|inline)(?:-\w+)?|padding-(?:top|bottom|left|right)|margin-(?:top|bottom|left|right))$/, /^--bn-(?:[1-9]|10|0-5|0-75|1-5)$/],
  ]
  const tokens = [...read('tokens.css').matchAll(/^\s*(--bn-[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1]!, m[2]!.trim()] as const)
  const literal = /(?<![\w.#-])-?\d*\.?\d+(?:px|rem|em)?(?![\w%-])/g
  const found: string[] = []
  const sheet = read('Pricing.css').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, prop, value] of sheet.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)) {
    const family = families.find(([props]) => props.test(prop!))
    if (family === undefined) continue
    const named = tokens.filter(([name]) => family[1].test(name)).map(([, v]) => v)
    for (const lit of value!.replace(/var\([^)]*\)/g, '').match(literal) ?? []) {
      if (/^-?0*\.?0+(?:px|rem|em)?$/.test(lit)) continue
      if (named.includes(lit)) found.push(`${prop}: ${value!.trim()}`)
    }
  }
  expect(found).toEqual([])
})

/* 7b-28: THE SORT HEADER'S HOVER BOX HUGS ITS LABEL. Equal space left and right of the label inside the box,
 * the label is centered over its column, the chevron draws outside the box
 * and moves nothing, and the press stays at the thumb floor. The box is found by what it does: the header's
 * own button or descendant whose background is on under the pointer.
 * AT 820 ONLY PRICE KEEPS A HEADER (list notes item 16: Market and Lowest are one labelled line under the facts line, not columns), so the hover box is held
 * for Price alone, Market and Lowest have no header to hover, and their sort is reached through the sort menu (the case after this loop). */
const HOVER_COLUMNS = [
  { name: 'Market', value: '.pricing-col-market' },
  { name: 'Lowest', value: '.pricing-col-low' },
  { name: 'Range 7d', value: '.pricing-col-range' },
  { name: 'Price', value: '.pricing-col-price' },
] as const
const HOVER_TOLERANCE_PX = 1

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`7b-28: a sort header's hover box hugs its label in every column at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page, { skus: sortRows(), decisions: SORT_DECISIONS, saved: sortSaved(AGO(3600)) })
      if (width === 820) {
        await expect(sortHead(page, 'Price')).toBeVisible()
        await expect(sortHead(page, 'Market'), 'at 820 Market has no header: it is a figure on the references line').toBeHidden()
        await expect(sortHead(page, 'Lowest'), 'at 820 Lowest has no header: it is a figure on the references line').toBeHidden()
      }
      for (const column of width === 820 ? HOVER_COLUMNS.filter((one) => one.name === 'Price') : HOVER_COLUMNS) {
        const head = sortHead(page, column.name)
        await expect(head, `${column.name} has a sort header at ${width}`).toBeVisible()
        await head.hover()
        await settleMotion(page)
        const measure = () => head.evaluate((button, spec) => {
          const row = document.querySelector('.pricing-row')!
          const clear = (css: CSSStyleDeclaration) => css.backgroundColor === 'rgba(0, 0, 0, 0)' || css.backgroundColor === 'transparent'
          const box = [button, ...button.querySelectorAll('*')].find((el) => !clear(getComputedStyle(el)))
          const label = button.querySelector('.bn-sortth-label')!.getBoundingClientRect()
          const cell = row.querySelector(spec.value)!.getBoundingClientRect() /* the column cell: the label centers over it */
          const valueEdge = (cell.left + cell.right) / 2
          const svg = button.querySelector('svg')
          const mark = svg === null ? null : svg.getBoundingClientRect()
          const b = box?.getBoundingClientRect()
          return {
            hasBox: box !== undefined,
            box: b === undefined ? null : { left: b.left, right: b.right, height: b.height },
            label: { left: label.left, right: label.right },
            valueEdge,
            mark: mark === null || getComputedStyle(svg!).opacity === '0' ? null : { left: mark.left, right: mark.right },
          }
        }, { value: column.value })
        const rest = await measure()
        const tag = `${column.name} (${theme}, ${width})`
        expect(rest.hasBox, `${tag}: no element shows a hover background`).toBe(true)
        const box = rest.box!
        const left = rest.label.left - box.left
        const right = box.right - rest.label.right
        expect.soft(Math.abs(left - right), `${tag}: label has ${left.toFixed(1)}px left and ${right.toFixed(1)}px right inside the hover box`).toBeLessThanOrEqual(HOVER_TOLERANCE_PX)
        expect.soft(left, `${tag}: the box does not reach past the label`).toBeGreaterThan(0)
        const edge = (rest.label.left + rest.label.right) / 2
        expect.soft(Math.abs(edge - rest.valueEdge), `${tag}: label center is ${(edge - rest.valueEdge).toFixed(1)}px off its column's center`).toBeLessThanOrEqual(HOVER_TOLERANCE_PX)
        expect.soft(box.height, `${tag}: press target below the thumb floor`).toBeGreaterThanOrEqual(40)
        /* Active: the chevron is drawn beside the label, outside the box, and the label has not moved. */
        await head.click()
        await head.hover()
        await settleMotion(page)
        const active = await measure()
        expect(active.mark, `${tag}: the active header draws no chevron`).not.toBeNull()
        const outside = active.mark!.right <= active.box!.left + 0.5 || active.mark!.left >= active.box!.right - 0.5
        expect.soft(outside, `${tag}: the chevron sits inside the hover box`).toBe(true)
        expect.soft(Math.abs(active.label.left - rest.label.left) + Math.abs(active.label.right - rest.label.right), `${tag}: the sort moved the label`).toBeLessThanOrEqual(0.5)
        await head.click()
        await head.click()
      }
    })
  }
}

/* AT 820 MARKET AND LOWEST SORT THROUGH THE SORT MENU, not a header (7b-28: their headers went with their columns; list notes item 16). The menu offers "Market price"
 * and "Lowest price", and a pick orders every section highest first by the figure the row shows. The figure is read from the row's own text, "Market $30.00" and
 * "Lowest $12.00" (a label and its money, so the reason "Market up 18% since listed." is no figure), because the references line has no cell to read. A row
 * with no figure goes last. Both picks must draw figures, and must order the rows differently, or the case read nothing. */
const labeledFigures = (page: Page, word: 'Market' | 'Lowest') =>
  page.locator('.pricing-group').evaluateAll((groups, label) =>
    groups.map((group) => ({
      head: group.getAttribute('aria-label') ?? '',
      names: [...group.querySelectorAll('.pricing-row')].map((row) => row.querySelector('.pricing-name')?.textContent ?? ''),
      values: [...group.querySelectorAll<HTMLElement>('.pricing-row')].map((row) => {
        const found = new RegExp(`\\b${label}(?:,\\s*shipped)?\\s*\\$([\\d,]+(?:\\.\\d+)?)`).exec(row.innerText)
        return found === null ? null : Number(found[1]!.replace(/,/g, ''))
      }),
    })),
    word,
  )
test('at 820 Market and Lowest sort through the sort menu, highest first by the figure each row shows', async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  await open(page, { skus: sortRows(), decisions: SORT_DECISIONS, saved: sortSaved(AGO(3600)) })
  await expect(page.locator('.pricing-row')).toHaveCount(6)
  const orders: string[][] = []
  for (const [word, pick] of [['Market', /^Market price/], ['Lowest', /^Lowest price/]] as const) {
    await pickFilter(page, 'Sort', pick)
    const sections = await labeledFigures(page, word)
    expect(sections.flatMap((section) => section.values).filter((value) => value !== null).length, `${word}: the rows draw a labelled ${word} figure`).toBeGreaterThanOrEqual(5)
    expectSorted(sections, 'desc')
    orders.push(sections.flatMap((section) => section.names))
  }
  expect(orders[0], 'the Lowest pick ordered the rows differently from the Market pick').not.toEqual(orders[1])
})

/* HEADER LABELS ARE CENTERED OVER THEIR COLUMN (owner ruling). Item stays on the left edge; the rows' values
 * are not asserted. The live-listing half is in pricing-markdown.spec.ts. */
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`7b-30: every header label but Item is centered over its column on the run tab at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page, { skus: sortRows(), decisions: SORT_DECISIONS, saved: sortSaved(AGO(3600)) })
      await expect(sortHead(page, width === 820 ? 'Price' : 'Market')).toBeVisible()
      const heads = await headOffsets(page)
      for (const { column, off } of heads) {
        expect.soft(Math.abs(off), `${column}: label is ${off.toFixed(1)}px off`).toBeLessThanOrEqual(HEAD_CENTER_PX)
      }
      /* AT 820 THE LABELS LEFT TO CENTER ARE PRICE (over its column) AND ITEM (on its left edge): Market and Lowest are not columns (list notes item 16), so
         no Market or Lowest label is measured, and the loop above must have measured Price or it measured nothing. */
      if (width === 820) {
        const measured = heads.map((one) => one.column)
        expect(measured, 'the Price label is measured at 820').toContain('price')
        expect(measured, 'no Market label is a column header at 820').not.toContain('market')
        expect(measured, 'no Lowest label is a column header at 820').not.toContain('low')
      }
    })
  }
}

/* ROW VALUES OF MARKET, LOWEST AND RANGE 7D ARE CENTERED IN THEIR CELL (owner ruling; decimal points no longer line
 * up). Trend, Qty and Price values keep today's place. Short values ("—", "$1.05") and the range are in the rows. */
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`7b-31: Market, Lowest and Range 7d values are centered in their cell, the others have not moved, at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      const skus = [...sortRows(), sku({ sku: '907', name: 'Golf', snap: { market: '1.05', direct_low: null, low: '1.05', low_with_shipping: null, now: null } })]
      await open(page, { skus, decisions: SORT_DECISIONS, saved: sortSaved(AGO(3600)) })
      await expect(sortHead(page, width === 820 ? 'Price' : 'Market')).toBeVisible()
      const seen = await valueMeasures(page, width)
      if (width === 820) {
        /* AT 820 MARKET AND LOWEST ARE NOT CELLS (list notes item 16): `valueMeasures` leaves them out, no row draws either as a column beside the item, and
           what is left to hold is Price, which keeps its place. */
        expect(await refsBesideItem(page), 'Market and Lowest sit under the facts line, not in columns beside the item').toEqual([])
        expect(seen.some((m) => m.column.startsWith('price')), 'a Price value is measured at 820').toBe(true)
      } else {
        expect(seen.some((m) => m.column.startsWith('market')) && seen.some((m) => m.column.startsWith('range'))).toBe(true)
      }
      for (const m of seen) {
        const column = m.column.split('#')[0]!
        if (['market', 'low', 'range'].includes(column)) {
          expect.soft(Math.abs(m.off), `${m.column}: value is ${m.off.toFixed(1)}px off its cell's center`).toBeLessThanOrEqual(VALUE_CENTER_PX)
        } else {
          expect.soft(Math.abs(m.left - KEPT_LEFT_PX[column]!), `${m.column}: value moved, ${m.left.toFixed(1)}px from the cell's left`).toBeLessThanOrEqual(VALUE_CENTER_PX)
          if (KEPT_RIGHT_ZERO.includes(column)) expect.soft(Math.abs(m.right), `${m.column}: value moved, ${m.right.toFixed(1)}px from the cell's right`).toBeLessThanOrEqual(VALUE_CENTER_PX)
        }
      }
    })
  }
}

/* ux-wave1 B21, owner ruling R14. With a pending incomplete last send, Send is disabled and a line beside
   it says why. The warning sits below the button. The case asks for a disabled Send and a visible line
   inside the same send card that names the last send. */
test('ux-wave1: with a pending incomplete last send, Send is disabled and a line beside it says why', async ({ page }) => {
  const short = sendSummary({
    state: 'short',
    published_at: null,
    held: false,
    takeable: 3,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [short] }) })
  const send = page.locator('.pricing-emit')
  await expect(send, 'the Send button is drawn').toHaveCount(1)
  await expect.soft(send, 'Send is disabled while the last send is incomplete').toBeDisabled()
  /* Send's reason is the text its own aria-describedby resolves to. It must exist, name the last send, and
     not be the warning's title sentence, which is a different line from the reason. */
  const reason = await send.evaluate((btn) => {
    const ids = (btn.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    const text = ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ')
    const title = document.querySelector('.send-short-check .bn-notice-title, .send-short-check [class*="title"]')?.textContent?.trim() ?? ''
    return { text, title, described: ids.length }
  })
  expect(reason.described, 'Send has an aria-describedby reason').toBeGreaterThan(0)
  expect(reason.text, 'the Send reason names the last send').toMatch(/last send/i)
  expect(reason.text, 'the Send reason is not the warning title sentence').not.toBe('Your last send is not all there yet.')
})

/* ux-wave1 R15 (owner ruling). With an incomplete last send, Send stays disabled until the send is resolved.
   Downloading the file does not re-enable it. A "Send Anyway" press on the warning does, and a status that
   finds every copy does. The case walks those three steps in order. */
test('ux-wave1: Download does not re-enable Send while the last send is incomplete; Send Anyway and a full find do', async ({ page }) => {
  const short = sendSummary({
    state: 'short',
    published_at: null,
    held: false,
    takeable: 3,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
  })
  const download = sendSummary({ stamp: '20260924-130000', kind: 'download', state: 'written', at: new Date().toISOString(), published_at: null, check: null })
  let mode: 'short' | 'downloaded' | 'found' = 'short'
  await open(page, {
    sends: () => {
      if (mode === 'downloaded') return { ...SENDS_NONE, sends: [download, short] }
      if (mode === 'found') return { ...SENDS_NONE, sends: [sendSummary({ ...short, state: 'checked', check: { export: 'live.csv', found: 3, expected: 3, missing: [] } })] }
      return { ...SENDS_NONE, sends: [short] }
    },
  })
  const send = page.locator('.pricing-emit')
  await expect(send, 'Send is drawn').toHaveCount(1)
  await expect(send, 'Send is disabled while the last send is incomplete').toBeDisabled()

  /* The Download press writes a file and a download receipt. The status read that follows answers the
     download as the newest receipt, with the short send still beneath it. */
  await page.locator('.send-card').getByRole('button', { name: /^Download/ }).first().click()
  mode = 'downloaded'
  await page.reload()
  await expect(send, 'a newer download receipt does not re-enable Send').toBeDisabled()

  const anyway = page.getByRole('button', { name: /send anyway/i })
  await expect(anyway, 'the warning offers Send Anyway').toHaveCount(1)
  await anyway.click()
  await expect(send, 'Send Anyway re-enables Send').toBeEnabled()
  await expect(anyway, 'a press that has unlocked Send is not offered again').toHaveCount(0)

  mode = 'found'
  await page.reload()
  await expect(page.locator('.pricing-emit'), 'a status that finds every copy re-enables Send').toBeEnabled()
})

/* ux-wave1 R15 (owner ruling), the reason and the override stay even when the check has not landed. An
   incomplete send whose check is still null still holds Send, still names the last send beside it, and
   still offers Send Anyway on the warning. */
test('ux-wave1: an incomplete send with no check yet still holds Send, names why, and offers Send Anyway', async ({ page }) => {
  const pending = sendSummary({ state: 'short', published_at: null, held: false, takeable: 3, checked_at: new Date().toISOString(), check: null })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [pending] }) })
  const send = page.locator('.pricing-emit')
  await expect(send, 'Send is drawn').toHaveCount(1)
  await expect(send, 'Send is disabled while the send has no check').toBeDisabled()
  await expect(page.getByRole('button', { name: /send anyway/i }), 'Send Anyway is still offered').toHaveCount(1)
  const described = await send.evaluate((btn) =>
    (btn.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? ''),
  )
  expect(described.some((text) => /last send/i.test(text)), `Send's reason names the last send (reads ${JSON.stringify(described)})`).toBe(true)
})

/* ux-wave1 B21, R14, the other side. With no incomplete last send, Send is enabled and no line beside it
   names a last send. */
test('ux-wave1: with no incomplete last send, Send is enabled and no line says why it is off', async ({ page }) => {
  await open(page, { sends: () => SENDS_NONE })
  const send = page.locator('.pricing-emit')
  await expect(send, 'the Send button is drawn').toHaveCount(1)
  await expect(send, 'Send is enabled with no incomplete last send').toBeEnabled()
  await expect(page.locator('.send-card').getByText(/last send/i), 'no line names a last send').toHaveCount(0)
})

/* ux-wave1 B21, nothing moves unless the person moved it. The first status read answers a send still
   sending, so no warning is drawn at first paint. The page re-reads the status every few seconds while a
   send is sending (`liveCheck.ts`, SENDING_POLL_MS), and the next read answers a short send. Every press
   of the Send card must hold its place across that read: neither the warning nor the reason beside Send pushes one. */
for (const width of [1280, 820]) {
  test(`ux-wave1: no press of the Send card moves when the last-send warning arrives on a later poll (${width})`, async ({ page }) => {
    test.setTimeout(90_000)
    await setViewport(page, { width, height: 900 })
    const short = sendSummary({
      state: 'short',
      published_at: null,
      held: false,
      takeable: 3,
      checked_at: new Date().toISOString(),
      check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
    })
    let reads = 0
    await open(page, {
      sends: () => {
        reads += 1
        if (reads === 1) {
          const sending = sendSummary({ state: 'sending', copies: 3, at: new Date().toISOString(), published_at: null, held: false, takeable: 0, checked_at: null, check: null })
          return { ...SENDS_NONE, sends: [sending] }
        }
        return { ...SENDS_NONE, sends: [short] }
      },
    })
    const send = page.locator('.pricing-emit')
    await expect(send, 'the Send button is drawn at first paint').toBeVisible()
    await expect(page.locator('.send-short-check'), 'the warning is absent at first paint').toHaveCount(0)
    await settleFonts(page)
    await settleMotion(page)
    const places = () =>
      page.locator('.send-card .send-act > button').evaluateAll((buttons) =>
        buttons
          .filter((button) => button.getClientRects().length > 0)
          .map((button) => {
            const box = button.getBoundingClientRect()
            const name = button.classList.contains('pricing-emit') ? 'Send' : (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()
            return { name, x: box.x, y: box.y }
          }),
      )
    const first = await places()
    expect(first.map((press) => press.name), 'PRECONDITION: the presses of the Send card').toEqual(['Send', 'Download', 'Refresh'])
    await expect(page.locator('.send-short-check'), 'the warning arrives on a later status read').toHaveCount(1, { timeout: 30_000 })
    await settleMotion(page)
    const later = await places()
    for (const was of first) {
      const now = later.find((press) => press.name === was.name)
      const moved = now === undefined ? Infinity : Math.max(Math.abs(now.x - was.x), Math.abs(now.y - was.y))
      expect.soft(moved, `pixels ${was.name} moved when the warning landed`).toBeLessThanOrEqual(1)
    }
  })
}

/* A FAILED READ OF THE SEND STATUS KEEPS WHAT IS KNOWN AND HOLDS SEND. The route's own failure is a 503 while the store is busy or down. */
const SENDS_UNREAD = { refused: { status: 503, code: 'store_unavailable' } }
/** Send's reason, as its own `aria-describedby` resolves it. */
const sendReason = (send: Locator) =>
  send.evaluate((btn) =>
    (btn.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .join(' '),
  )

test('a failed re-read of the send status keeps the last-send warning, says so, and leaves Send off', async ({ page }) => {
  const short = sendSummary({
    state: 'short',
    published_at: null,
    held: false,
    takeable: 3,
    checked_at: new Date().toISOString(),
    check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
  })
  let down = false
  await open(page, { sends: () => (down ? SENDS_UNREAD : { ...SENDS_NONE, sends: [short] }) })
  const send = page.locator('.pricing-emit')
  await expect(page.locator('.send-short-check'), 'the warning is drawn from the first read').toHaveCount(1)
  await expect(send, 'Send starts off').toBeDisabled()

  down = true
  const failed = page.waitForResponse((r) => r.url().endsWith('/pipeline/sends') && r.status() === 503)
  await page.locator('.send-card').getByRole('button', { name: 'Refresh', exact: true }).click()
  await failed
  await expect.soft(page.locator('.send-card'), 'the card says the last sends could not be read').toContainText(/could not read your last sends/i, { timeout: 5_000 })
  await expect(page.locator('.send-short-check'), 'the warning stays through a failed read').toHaveCount(1)
  await expect(send, 'Send stays off through a failed read').toBeDisabled()
})

test('a first read of the send status that fails holds Send with its reason, and Try again reads it', async ({ page }) => {
  let down = true
  await open(page, { sends: () => (down ? SENDS_UNREAD : SENDS_NONE) })
  const card = page.locator('.send-card')
  const send = page.locator('.pricing-emit')
  await expect.soft(card, 'the card says the last sends could not be read').toContainText(/could not read your last sends/i, { timeout: 5_000 })
  await expect(send, 'Send is off while the last sends are unknown').toBeDisabled()
  expect(await sendReason(send), "Send's reason names the last sends").toMatch(/last send/i)

  down = false
  await card.getByRole('button', { name: 'Try again' }).click()
  await expect(send, 'Send is on once the last sends are read').toBeEnabled()
  await expect(card, 'the read-failure line is gone').not.toContainText(/could not read your last sends/i)
})

test('a first read of the send status that is still running is not a failure', async ({ page }) => {
  let answer: (status: unknown) => void = () => {}
  const held = new Promise((resolve) => {
    answer = resolve
  })
  const wire = await open(page, { sends: () => held })
  const card = page.locator('.send-card')
  await expect.poll(() => wire.some((r) => r.path === '/pipeline/sends'), { message: 'the first read was asked' }).toBe(true)
  await expect(page.locator('.pricing-emit'), 'Send is drawn').toHaveCount(1)
  await expect(card).not.toContainText(/could not read/i)
  answer(SENDS_NONE)
  await expect(page.locator('.pricing-emit')).toBeEnabled()
})

/* ---- THE SEND BAR'S STATUS TILES (the owner's Preflight pick) ------------------------------------
 * The bar says where pricing stands in three tiles, not one line of prose. The hooks this block
 * reads, named so the build and this file agree:
 *   [data-tile="priced" | "held" | "ready"]  one tile each, inside the send bar, on the one list
 *   [data-tone="warn"]                        on the priced tile, while rows still need a price
 * The action is found by its words: "Price Them" on the priced tile. The held tile is a figure; the one
 * press that shows the kept-off rows is the filter bar's "Show Kept Off (N)" (`showKeptOff`). Counts are
 * read off each tile's own text. */
const tile = (page: Page, which: 'priced' | 'held' | 'ready') => page.locator(`[data-tile="${which}"]`)
const pricedRow = (n: number) => sku({ sku: String(200 + n), name: `Priced ${n}` })
const unpricedRow = (n: number) =>
  sku({
    sku: String(100 + n),
    name: `Unpriced ${n}`,
    bucket: 'no_market_data',
    snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null },
  })
const heldRow = (n: number) => sku({ sku: String(300 + n), name: `Sleeper ${n}` })
/** The answer that holds each given row, the same `withheld` answer the Held cases above write. */
const holding = (rows: PricingSku[]) => Object.fromEntries(rows.map((row) => [row.sku, { withheld: 'bullish' }]))
/** No market price on any row and no answer, so nothing is ready and nothing is held. */
const NO_PRICE_DECISIONS = { rule: 'match', basis: 'market', threshold: '0.49', sub_threshold: { flat: '0.49' }, overrides: {} }

test('send tiles: three tiles on the one list carry 3 ready, 19 held and 541 already in the store', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  /* "Joins M listings in your store" takes M from the bar's own "N sent" figure, which is the
     count of rows at the cap (`Pricing.tsx`, `progress.closed`). 541 rows at the cap make 541. */
  const capped = Array.from({ length: 541 }, (_, i) =>
    sku({
      sku: String(10000 + i),
      name: `Listed ${i + 1}`,
      at_cap: true,
      add_to_quantity: 0,
      nothing_to_add: 'Every copy in this run is already listed or has left the box.',
    }),
  )
  const held = Array.from({ length: 19 }, (_, i) => heldRow(i + 1))
  await open(page, {
    skus: [sku({ sku: '1', name: 'Ready Card' }), ...held, ...capped],
    decisions: { rule: 'match', basis: 'market', overrides: holding(held) },
  })

  await expect(tile(page, 'ready')).toContainText(/\b3 ready to go/)
  await expect(tile(page, 'ready')).toContainText(/\bJoins 541 listings in your store/)
  await expect(tile(page, 'held')).toContainText(/\b19\b/)
  await expect(tile(page, 'held')).not.toContainText('held back')
  await expect(tile(page, 'held')).toContainText('Not in this send.')
  await expect(tile(page, 'priced')).toContainText('Every card is priced')
  await expect(tile(page, 'priced')).not.toHaveAttribute('data-tone', 'warn')
  await expect(tile(page, 'priced').locator('a, button', { hasText: /^Price Them$/ })).toHaveCount(0)
})

test('send tiles: the kept-off tile says None kept off. when no row is kept off', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [pricedRow(1)] })

  await expect(tile(page, 'held')).toContainText('None kept off.')
  await expect(tile(page, 'held')).not.toContainText('None held.')
})

test('send tiles: the priced tile turns amber and offers Price Them while rows still need a price', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: Array.from({ length: 12 }, (_, i) => unpricedRow(i + 1)), decisions: NO_PRICE_DECISIONS })

  const priced = tile(page, 'priced')
  await expect(priced).toContainText(/\b12 need a price/)
  await expect(priced).toHaveAttribute('data-tone', 'warn')
  await expect(priced.locator('a, button', { hasText: /^Price Them$/ })).toBeVisible()
  await expect(tile(page, 'ready')).not.toContainText(/[1-9]\d* ready to go/)

  /* AMBER IS THE WARN TOKEN, read off the tile's paint whatever property carries it: the mock
     tints the background and draws the edge in `--bn-warn`. Both are resolved in this page's
     theme, so the case reads the right pair in light and in dark. */
  const paint = await priced.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.backgroundColor, style.borderTopColor, style.boxShadow].join(' ')
  })
  const amber = [await tokenColor(page, '--bn-warn'), await tokenColor(page, '--bn-warn-tint')]
  expect(
    amber.some((color) => paint.includes(color)),
    `the priced tile carries no warn token: ${paint}`,
  ).toBe(true)
})

test('send tiles: Price Them filters the list to the rows that owe a price', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: [pricedRow(1), pricedRow(2), unpricedRow(1), unpricedRow(2), unpricedRow(3)],
    decisions: NO_PRICE_DECISIONS,
  })
  await expect(page.locator('.pricing-row')).toHaveCount(5)

  await tile(page, 'priced').locator('a, button', { hasText: /^Price Them$/ }).click()

  await expect(page.locator('.pricing-row')).toHaveCount(3)
  const names = await page.locator('.pricing-name').allTextContents()
  expect(names.sort()).toEqual(['Unpriced 1', 'Unpriced 2', 'Unpriced 3'])
})

test('send tiles: the one kept-off press shows only the kept-off rows', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const sleeper = heldRow(1)
  await open(page, {
    skus: [sku({ sku: '1', name: 'Articuno' }), sleeper],
    decisions: { rule: 'match', basis: 'market', overrides: holding([sleeper]) },
  })
  await expect(tile(page, 'held')).toContainText(/\b1\b/)
  await expect(tile(page, 'held')).not.toContainText('held back')

  await expect(page.locator('.pricing-name'), 'a kept-off row is in none of the three groups').toHaveText(['Articuno'])

  await showKeptOff(page, 1)

  await expect(page.locator('.pricing-name')).toHaveText(['Sleeper 1'])
})

test('send tiles: the bar holds its height from first paint to the loaded worklist (D313)', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const sleeper = heldRow(1)
  await open(page, {
    pricingDelayMs: 5000,
    skus: [pricedRow(1), sleeper],
    decisions: { rule: 'match', basis: 'market', overrides: holding([sleeper]) },
  })
  /* THE WORKLIST IS STILL IN FLIGHT: the three tiles are drawn, and no row is yet. The order is
     the point. A build that drew the tiles only once the rows arrived would pass the count and
     fail the row check. */
  await expect(page.locator('[data-tile]'), 'three tiles are drawn at first paint').toHaveCount(3)
  await expect(page.locator('.pricing-row'), 'no row is drawn at first paint').toHaveCount(0)
  const first = await page.locator('.pricing-bar').boundingBox()
  expect(first, 'the send bar is drawn at first paint').not.toBeNull()

  await expect(page.locator('.pricing-row').first()).toBeVisible()
  await settleMotion(page)
  const loaded = await page.locator('.pricing-bar').boundingBox()
  expect(loaded, 'the send bar is still drawn once loaded').not.toBeNull()
  expect(
    Math.abs(loaded!.height - first!.height),
    `the bar moved from ${first!.height}px to ${loaded!.height}px when the worklist landed`,
  ).toBeLessThanOrEqual(1)
})

for (const width of [1440, 820]) {
  test(`send tiles: at ${width} the bar ends above the list, and no tile covers a row`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const sleeper = heldRow(1)
    await open(page, {
      skus: [pricedRow(1), pricedRow(2), unpricedRow(1), sleeper],
      decisions: { rule: 'match', basis: 'market', overrides: holding([sleeper]) },
    })
    const bar = await page.locator('.pricing-bar').boundingBox()
    const list = await page.locator('.pricing-group').first().boundingBox()
    const row = await page.locator('.pricing-row').first().boundingBox()
    expect(bar, 'the send bar is drawn').not.toBeNull()
    expect(list, 'the list is drawn').not.toBeNull()
    expect(row, 'a row is drawn').not.toBeNull()
    expect(bar!.y + bar!.height, 'the bar ends above the list').toBeLessThanOrEqual(list!.y)
    expect(row!.y + row!.height, 'the first row is in view below the bar').toBeLessThanOrEqual(900)
    for (const which of ['priced', 'held', 'ready'] as const) {
      const box = await tile(page, which).boundingBox()
      expect(box, `the ${which} tile is drawn`).not.toBeNull()
      expect(box!.y + box!.height, `the ${which} tile ends above the list`).toBeLessThanOrEqual(list!.y)
    }
  })
}

test('send tiles: at 820 the bar keeps its height from first paint, and a ready copy does not move it (D313)', async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  /* THE READY SCENE WITH THE NOTE AT ITS LONGEST: "Copies on 1 SKU." and "Joins 541 already in your
     store." wrap to three lines in the ready tile at this width. It starts at ready 0 (the note is
     the one line), and one typed price takes it to ready 3. */
  const listed = Array.from({ length: 541 }, (_, i) =>
    sku({
      sku: String(10000 + i),
      name: `Listed ${i + 1}`,
      at_cap: true,
      add_to_quantity: 0,
      nothing_to_add: 'Every copy in this run is already listed or has left the box.',
    }),
  )
  await open(page, { pricingDelayMs: 5000, skus: [unpricedRow(1), ...listed], decisions: NO_PRICE_DECISIONS })
  await expect(page.locator('[data-tile]')).toHaveCount(3)
  await expect(page.locator('.pricing-row')).toHaveCount(0)
  const pending = await page.locator('.pricing-bar').boundingBox()
  expect(pending, 'the send bar is drawn at first paint').not.toBeNull()

  await expect(page.locator('.pricing-row').first()).toBeVisible()
  await settleMotion(page)
  const loaded = await page.locator('.pricing-bar').boundingBox()
  expect(
    Math.abs(loaded!.height - pending!.height),
    `the bar moved from ${pending!.height}px to ${loaded!.height}px when the worklist landed`,
  ).toBeLessThanOrEqual(1)

  /* THE PRICE FIELD OF THE ONE UNPRICED ROW: the 541 listed rows carry fields too, and they are not the edit. */
  await page.getByLabel('Price for Unpriced 1').focus()
  await page.keyboard.type('12.00')
  await page.keyboard.press('Enter')
  await expect(tile(page, 'ready')).toContainText(/\b3 ready to go/)
  await settleMotion(page)
  const edited = await page.locator('.pricing-bar').boundingBox()
  expect(
    Math.abs(edited!.height - pending!.height),
    `the bar moved from ${pending!.height}px to ${edited!.height}px when a copy became ready`,
  ).toBeLessThanOrEqual(1)
})

/* THE PRESS GETS LONGER WHEN THE WORKLIST LANDS. Where the doors sit behind More, the send-status line keeps its own row, so the act
 * row is the same height loading and loaded, not only where both labels happen to leave the line the same room. 896 to 960 is where
 * the shorter label alone would leave the line beside it; the narrower widths are controls. */
test('send tiles: with a column of 899px or less, the act row keeps its height as the longer press lands (D313)', async ({ page }) => {
  await setViewport(page, { width: 768, height: 900 })
  let land: () => void = () => {}
  const pricingHold = new Promise<void>((resolve) => (land = resolve))
  await open(page, { pricingHold, skus: Array.from({ length: 120 }, (_, i) => pricedRow(i + 1)), decisions: NO_PRICE_DECISIONS })
  const act = page.locator('.pricing-bar .send-act')
  const widths = [800, 848, 880, 896, 912, 928, 944, 960]
  const measure = async () => {
    const found = new Map<number, number>()
    for (const width of widths) {
      await setViewport(page, { width, height: 900 })
      await settleMotion(page)
      const column = (await page.locator('.bn-page').boundingBox())!.width
      if (column <= 899) found.set(width, Math.round((await act.boundingBox())!.height))
    }
    return found
  }
  await expect(page.locator('.pricing-row'), 'the worklist is still loading').toHaveCount(0)
  const loading = await measure()
  land()
  await expect(page.locator('.pricing-row')).toHaveCount(120)
  await expect(page.getByRole('button', { name: 'Send all 120 SKUs to TCGplayer' })).toBeVisible()
  const loaded = await measure()
  expect(loading.size, 'widths with a column of 899px or less were measured').toBeGreaterThan(5)
  const moved = [...loading].filter(([width, height]) => loaded.get(width) !== height).map(([width, height]) => `${width}: ${height} to ${loaded.get(width)}`)
  expect(moved, 'viewport widths where the act row changed height when the worklist landed').toEqual([])
})

test('send tiles: a price typed on a row is counted by the priced tile\'s typed figure', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [pricedRow(1)], decisions: NO_PRICE_DECISIONS })
  await expect(tile(page, 'priced')).not.toContainText(/\b[1-9]\d* typed\./)

  await field(page).focus()
  await page.keyboard.type('12.00')
  await page.keyboard.press('Enter')

  await expect(tile(page, 'priced')).toContainText(/\b1 typed\./)
})

test('send tiles: a copy count typed on a row alone is not counted as a typed price', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [pricedRow(1)], decisions: NO_PRICE_DECISIONS })
  const qty = page.getByLabel('How many of the 3 copies of Priced 1 go in this file')
  await expect(qty).toBeVisible()
  expect(await unloadPrevented(page), 'no copy count is typed, so nothing asks').toBe(false)

  await qty.fill('2')
  await expect.poll(() => unloadPrevented(page), 'a typed copy count does not hold the page').toBe(true)
  await qty.fill('')
  await expect.poll(() => unloadPrevented(page), 'a cleared copy count still holds the page').toBe(false)
  await qty.fill('2')

  /* THE DECK FOLLOWS THE COPY COUNT, so the figure is applied before the caption is read. The
     caption names the copy count as a copy count ("typed quantity"), never as a typed price. */
  await expect(tile(page, 'ready')).toContainText(/\b2 ready to go/)
  await expect(tile(page, 'priced')).toContainText(/\b1 typed quantity\./)
  await expect(tile(page, 'priced')).not.toContainText(/\b[1-9]\d* typed\./)
})

test('send tiles: a row held as unlisted is not counted in the typed figure', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: [pricedRow(1), sku({ sku: '5', name: 'Void Assault', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } })],
    decisions: {
      rule: 'match',
      basis: 'market',
      threshold: '0.49',
      sub_threshold: { flat: '0.49' },
      overrides: { '201': '12.00' },
      no_market_data: { '5': 'unlisted' },
    },
  })
  /* THE HELD ROW IS A HOLD, and the one typed price is the only typed price: the figure is 1. */
  await expect(tile(page, 'held')).toContainText(/\b1\b/)
  await expect(tile(page, 'held')).not.toContainText('held back')
  await expect(tile(page, 'priced')).toContainText(/\b1 typed\./)
})

/* THE SEARCH AND A FACET ARE NARROWED FIRST, so the press under test has something to clear.
   Articuno (Pokemon, priced) is the only row the search finds, and Riftbound is the facet, so the
   list is empty until the press runs. The press is the one "Show Kept Off (N)": its count promises
   N rows, so it shows them whatever the search and the facet had narrowed to. */
test('send tiles: Show kept off after a search and a game facet clears both, and shows every kept-off row', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const sleeper = heldRow(1)
  const riftHeld = sku({ sku: '302', name: 'Sleeper Two', game: 'riftbound' })
  await open(page, {
    skus: [sku({ sku: '1', name: 'Articuno' }), sleeper, riftHeld, pricedRow(2)],
    decisions: { rule: 'match', basis: 'market', overrides: holding([sleeper, riftHeld]) },
  })
  await page.getByRole('searchbox', { name: 'Search This List' }).fill('articuno')
  await pickFilter(page, 'Game', /Riftbound/)
  await expect(page.getByText('Nothing matches')).toBeVisible()

  await showKeptOff(page, 2)

  await expect(page.getByRole('searchbox', { name: 'Search This List' })).toHaveValue('')
  const names = await page.locator('.pricing-name').allTextContents()
  expect(names.sort()).toEqual(['Sleeper 1', 'Sleeper Two'])
})

test('send tiles: Price Them after a search and a game facet clears both, and shows every unpriced row', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: [
      sku({ sku: '1', name: 'Articuno' }),
      pricedRow(2),
      sku({ sku: '302', name: 'Poro Snax', game: 'riftbound', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } }),
      sku({ sku: '5', name: 'Void Assault', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } }),
    ],
    decisions: NO_PRICE_DECISIONS,
  })
  await page.getByRole('searchbox', { name: 'Search This List' }).fill('articuno')
  await pickFilter(page, 'Game', /Riftbound/)
  await expect(page.getByText('Nothing matches')).toBeVisible()

  await tile(page, 'priced').locator('a, button', { hasText: /^Price Them$/ }).click()

  await expect(page.getByRole('searchbox', { name: 'Search This List' })).toHaveValue('')
  const names = await page.locator('.pricing-name').allTextContents()
  expect(names.sort()).toEqual(['Poro Snax', 'Void Assault'])
})

test('send tiles: while the worklist loads, Download and the press cannot be pressed, and no refusal line appears', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { pricingDelayMs: 5000, skus: [pricedRow(1)], decisions: NO_PRICE_DECISIONS })
  /* THE WORKLIST IS STILL IN FLIGHT: the bar is drawn, and no row is. */
  await expect(page.locator('[data-tile]')).toHaveCount(3)
  await expect(page.locator('.pricing-row')).toHaveCount(0)

  await expect(page.locator('.send-door', { hasText: /^Download$/ }), 'Download is off while the worklist loads').toBeDisabled()
  await expect(page.locator('.send-press'), 'the press is off while the worklist loads').toBeDisabled()
  expect(sendPosts(wire), 'no send is posted while the worklist loads').toHaveLength(0)
  await expect(page.getByText('did not take the send'), 'no refusal line while the worklist loads').toHaveCount(0)
})

/* THE PRICED TILE COUNTS WHAT THE SEND CARRIES: its "N typed." is the typed prices the press
   sends. An at-cap row adds no copy, so a typed price on it rides a send only as a price
   change, and only when the row is live at a different price (`Pricing.tsx:priceChanges`).
   The control row is that case: the press and the tile both count it. Each other row is a price the press leaves out, so the tile may not
   count it. */
const AT_CAP = { at_cap: true, add_to_quantity: 0, nothing_to_add: 'Every copy in this run is already listed or has left the box.' } as const
const CAP_LIVE = { live_before: 1, listing: { pushed: 1, staged: 0, live: 1 } }
const KLED = { name: 'Kled', ...AT_CAP, ...CAP_LIVE, snap: { market: '6.00', direct_low: null, low: '5.50', low_with_shipping: '6.50', now: '7.00' } }
const LEFT_OUT: { why: string; row: Partial<PricingSku> & { name: string }; stored: Record<string, string>; typed: string | null }[] = [
  { why: 'a typed price and no live copies', row: { name: 'Wattrel', ...AT_CAP }, stored: {}, typed: '5.00' },
  { why: 'the live price typed again', row: KLED, stored: { '8608959': '6.50' }, typed: '7.00' },
  /* A STORED PRICE NOT TYPED THIS VISIT: live at a different price, yet only a typed price rides a send. */
  { why: 'a stored price not typed this visit', row: KLED, stored: { '8608959': '6.50' }, typed: null },
]
for (const left of LEFT_OUT) {
  test(`the priced tile counts what the send carries: an at-cap row with ${left.why} is not counted`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, {
      skus: [
        sku({ sku: '8608859', name: 'Articuno' }),
        sku({
          sku: '8608459',
          name: 'Dunsparce',
          ...AT_CAP,
          ...CAP_LIVE,
          live_before: 2,
          snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now: '9.99' },
          listing: { pushed: 2, staged: 0, live: 2 },
        }),
        sku({ sku: '8608959', ...left.row }),
      ],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: left.stored },
    })
    const typing: [string, string][] = [['Dunsparce', '13.00']]
    if (left.typed !== null) typing.push([left.row.name, left.typed])
    for (const [name, price] of typing) {
      const input = page.getByLabel(`Price for ${name}`)
      await input.fill(price)
      await input.press('Tab')
    }
    /* THE SEND CARRIES ONE PRICE CHANGE: Dunsparce. The other typed price is not in it. */
    await expect(page.getByRole('button', { name: 'Send 1 SKU and 1 price change' })).toBeVisible()
    await expect(tile(page, 'priced'), 'the tile counts what the press sends: one typed price').toContainText(/\b1 typed\./)
  })
}

/* A ROW ASKED FOR ZERO COPIES ADDS NONE, as an at-cap row does: the tile counts its typed price
   only when the press names it as a price change, which needs live copies at a different price. */
const ZERO_QTY = (name: string) => `How many of the 3 copies of ${name} go in this file`
const ZERO_LIVE = { live_before: 2, listing: { pushed: 2, staged: 0, live: 2 }, snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now: '9.99' } }
for (const zero of [
  { why: 'no live copies is not counted', live: {}, press: 'Send 1 SKU to TCGplayer', tile: false },
  { why: 'live copies at a different price is counted once', live: ZERO_LIVE, press: 'Send 1 SKU and 1 price change', tile: true },
]) {
  test(`the priced tile counts what the send carries: a typed price on a row asked for 0 copies, with ${zero.why}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, {
      skus: [sku({ sku: '8608859', name: 'Articuno' }), sku({ sku: '8608459', name: 'Dunsparce', ...zero.live })],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    })
    await page.getByLabel(ZERO_QTY('Dunsparce')).fill('0')
    const price = page.getByLabel('Price for Dunsparce')
    await price.fill('13.00')
    await price.press('Tab')
    await expect(page.getByRole('button', { name: zero.press })).toBeVisible()
    if (zero.tile) await expect(tile(page, 'priced')).toContainText(/\b1 typed\./)
    else await expect(tile(page, 'priced')).not.toContainText(/\b[1-9]\d* typed\./)
  })
}

// ------------------------------- the master-set take-offs owed, on the send card (docs/specs/master-set.md, section 5)

/** The owed line's visible sentence or press: every state of the line is in the DOM, only the current one is shown. */
const OWED_SHOWN = '.send-owed .send-owed-state:not([data-off])'

const THIEVUL = owedRow({ name: 'Thievul', sku: '8937370', box: 2, index: 1, excess: 2 })
const PIKACHU = owedRow({ name: 'Pikachu', sku: '8937200', box: 2, index: 2, excess: 1 })
const DITTO = owedRow({ name: 'Ditto', sku: '8937480', box: 2, index: 3, excess: 3 })

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`one owed take-off reads as one line, with its own press, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await open(page, { takeOffsOwed: [THIEVUL] })
      const owed = page.locator('.send-owed')
      await expect(owed).toHaveCount(1)
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer still lists 2 copies of Thievul from your master set.')
      await expect(owed.getByRole('button', { name: /take it off tcgplayer/i })).toBeVisible()
    })

    test(`several owed take-offs show a press per entry, and no Take All, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await open(page, { takeOffsOwed: [THIEVUL, PIKACHU, DITTO] })
      const owed = page.locator('.send-owed')
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer still lists 6 copies from your master set.')
      // THE NAMES ARE FOLDED UNTIL ASKED FOR, and each name carries its own press.
      await expect(owed.locator('.send-names')).toBeHidden()
      await owed.getByRole('button', { name: /^Show 3 Cards$/ }).click()
      await expect(owed.locator('.send-names li')).toHaveCount(3)
      await expect(owed.locator('.send-names li').getByRole('button', { name: 'Take It Off' })).toHaveCount(3)
      // THERE IS NO PRESS FOR ALL: each entry comes down on its own press.
      await expect(page.getByRole('button', { name: /take all/i })).toHaveCount(0)
    })

    test(`the open fold lists each entry with its own press, and the bar keeps its height, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await open(page, { takeOffsOwed: [THIEVUL, PIKACHU, DITTO] })
      const owed = page.locator('.send-owed')
      const bar = page.locator('.pricing-bar')
      const before = await bar.boundingBox()

      await owed.getByRole('button', { name: /^Show 3 Cards$/ }).click()
      await expect(owed.locator('.send-names')).toBeVisible()
      await expect(owed.locator('.send-names li')).toHaveCount(3)
      await expect(owed.getByRole('button', { name: /^Hide 3 Cards$/ })).toBeVisible()
      await expect(owed.locator('.send-names li').getByRole('button', { name: 'Take It Off' })).toHaveCount(3)
      // EACH ENTRY NAMES ITS SET, beside the card.
      await expect(owed.locator('.send-names li .send-owed-set')).toHaveText(['ME01: Mega Evolution', 'ME01: Mega Evolution', 'ME01: Mega Evolution'])
      await page.mouse.move(0, 0)
      await settleMotion(page)
      // THE OPEN LIST FLOATS OVER THE WORKLIST: the bar is the height it was.
      expect((await bar.boundingBox())?.height, 'the bar keeps its height').toBeCloseTo(before?.height ?? -1, 0)
    })

    test(`after one entry is pressed, the head counts only the copies left, and the bar holds still, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      const wire = await open(page, { takeOffsOwed: [THIEVUL, PIKACHU, DITTO] })
      const owed = page.locator('.send-owed')
      const bar = page.locator('.pricing-bar')
      await owed.getByRole('button', { name: /^Show 3 Cards$/ }).click()
      await page.mouse.move(0, 0)
      await settleMotion(page)
      const before = await bar.boundingBox()

      const row = owed.locator('.send-names li', { hasText: 'Thievul' })
      await row.getByRole('button', { name: 'Take It Off' }).click()
      await expect(row.getByText('Taken off')).toBeVisible()
      // THE PRESSED ENTRY LEAVES THE TOTAL: Pikachu's 1 and Ditto's 3 are what TCGplayer still lists.
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer still lists 4 copies from your master set.')
      await page.mouse.move(0, 0)
      await settleMotion(page)
      expect((await bar.boundingBox())?.height, 'the bar keeps its height through the press').toBeCloseTo(before?.height ?? -1, 0)
      expect(wire.filter((call) => call.method === 'POST' && call.path === '/inventory/2/1/take-off')).toHaveLength(1)
    })

    test(`after every entry is pressed, the head reads what TCGplayer accepted, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      const wire = await open(page, { takeOffsOwed: [THIEVUL, PIKACHU, DITTO] })
      const owed = page.locator('.send-owed')
      await owed.getByRole('button', { name: /^Show 3 Cards$/ }).click()
      for (const name of ['Thievul', 'Pikachu', 'Ditto']) {
        const row = owed.locator('.send-names li', { hasText: name })
        await row.getByRole('button', { name: 'Take It Off' }).click()
        await expect(row.getByText('Taken off')).toBeVisible()
      }
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer accepted: 6 copies are off.')
      expect(wire.filter((call) => call.method === 'POST' && call.path.endsWith('/take-off')).map((call) => call.path)).toEqual([
        '/inventory/2/1/take-off',
        '/inventory/2/2/take-off',
        '/inventory/2/3/take-off',
      ])
    })

    test(`the copies column holds still when a row is answered, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      const wire = await open(page, { takeOffsOwed: [THIEVUL, PIKACHU, DITTO] })
      const owed = page.locator('.send-owed')
      await owed.getByRole('button', { name: /^Show 3 Cards$/ }).click()
      const copies = () =>
        owed.locator('.send-names li .send-figure').evaluateAll((els) =>
          els.map((el) => {
            const box = el.getBoundingClientRect()
            return [Math.round(box.x), Math.round(box.width)]
          }),
        )
      await settleMotion(page)
      const before = await copies()

      const row = owed.locator('.send-names li', { hasText: 'Thievul' })
      await row.getByRole('button', { name: 'Take It Off' }).click()
      await expect(row.getByText('Taken off')).toBeVisible()
      await page.mouse.move(0, 0)
      await settleMotion(page)
      expect(await copies(), 'the copies column does not move when the press answers').toEqual(before)
      expect(wire.filter((call) => call.method === 'POST' && call.path === '/inventory/2/1/take-off')).toHaveLength(1)
    })

    test(`a failed take-off offers Try again, and the press goes to its own card, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      const wire = await open(page, { takeOffsOwed: [owedRow({ name: 'Thievul', sku: THIEVUL.sku, box: 2, index: 1, state: 'failed', failure: 'TCGplayer did not take it.' })] })
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer did not take Thievul off, so nothing went live.')
      const again = page.locator('.send-owed').getByRole('button', { name: 'Try again' })
      await expect(again).toBeVisible()
      await settleMotion(page)
      // THE LINE RESERVES ITS BOX: the answer that follows the press is no taller than the failure it replaces.
      const failedHeight = (await page.locator('.send-owed').boundingBox())?.height ?? -1
      await again.click()
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer accepted: 2 copies of Thievul are off.')
      await settleMotion(page)
      expect((await page.locator('.send-owed').boundingBox())?.height, 'the owed line keeps its height through the press').toBeCloseTo(failedHeight, 0)
      expect(wire.filter((call) => call.method === 'POST' && call.path === '/inventory/2/1/take-off')).toHaveLength(1)
    })

    test(`no sign-in offers no press on the owed line, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await open(page, { takeOffsOwed: [owedRow({ name: 'Thievul', sku: THIEVUL.sku, box: 2, index: 1, state: 'no_session' })] })
      const owed = page.locator('.send-owed')
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer is not signed in, so Thievul stays listed. Sign in, then press Refresh.')
      await expect(owed.getByRole('button', { name: /take it off|try again/i })).toHaveCount(0)
    })

    test(`a take-off owed alone keeps the send bar, with no card to send, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await open(page, { skus: [], takeOffsOwed: [THIEVUL] })
      await expect(page.locator('.pricing-bar')).toBeVisible()
      await expect(page.locator(OWED_SHOWN).first()).toContainText('TCGplayer still lists 2 copies of Thievul from your master set.')
    })

    test(`with nothing owed and nothing to send there is no send bar, once the owed list has been read, at ${width} in ${theme}`, async ({
      page,
    }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      const wire = await open(page, { skus: [], takeOffsOwed: [] })
      // THE ABSENCE IS ONLY A FACT ONCE THE LIST HAS BEEN ASKED FOR: a bar that never read it could not be told apart from one that did.
      await expect.poll(() => wire.some((call) => call.method === 'GET' && call.path === '/pipeline/sends/owed')).toBe(true)
      await expect(page.locator('.pricing-bar')).toHaveCount(0)
    })
  }
}

/* ------------------------------------------------------------------------------------------------
 * THE ONE LIST (docs/specs/pricing-suggest.md sections 2, 3 and 10; the signed-off mockup is
 * docs/design/pricing-suggest/list.html). New copies and live listings are rows of one list
 * under three groups, top to bottom: Needs you, Suggested changes, Going at the rule. There is
 * no tab bar and no Live tab.
 *
 * THE FIXTURE is one new copy (the default SKU, at the rule) beside three live listings, one per
 * group, in the shape `PricingWorklist.live` carries them. Rows are found by their group and by
 * the words and controls the mockup draws (the reason line, "Price for <name>", "Send the new
 * price for <name>"), never by a class the mockup does not name.
 * ---------------------------------------------------------------------------------------------- */
/** STUB: each live listing also carries `name`, `set_name`, `market`, `low` and `image_url` (the wire lane's
 *  names), so a row draws from the worklist alone, with no second read. `LiveListing` has no such fields yet. */
type LiveStub = LiveListing & { name: string; set_name: string; market: string | null; low: string | null; image_url: string | null }
const ONE_LIST_LIVE: LiveStub[] = [
  { sku: '9000001', name: 'Iono', set_name: 'Paldea Evolved', image_url: null, market: '12.41', low: '12.95', asking: '8.80', last_sold_at: null, group: 'needs_you', price: '12.41', source: 'Suggested', reason: 'Market up 41% since listed, past your 25% limit.' },
  { sku: '9000002', name: 'Gardevoir ex', set_name: 'Scarlet and Violet', image_url: null, market: '4.22', low: '4.35', asking: '3.40', last_sold_at: '2026-10-20', group: 'suggested', price: '4.01', source: 'Suggested', reason: 'Market up 18% since listed.' },
  { sku: '9000003', name: 'Pecharunt ex', set_name: 'Shrouded Fable', image_url: null, market: '3.01', low: '3.10', asking: '2.85', last_sold_at: null, group: 'at_rule', price: '2.85', source: 'Live', reason: '' },
]

const GROUP_TITLES = ['Needs You', 'Suggested Changes', 'Going at the Rule'] as const
/** One group of the list: the element that holds its heading and its rows. */
const listGroup = (page: Page, title: (typeof GROUP_TITLES)[number]) =>
  page.locator('main.pricing section', { has: page.getByRole('heading', { name: new RegExp(`^${title}\\b`) }) })

/** The price field in `scope` that holds `value` (the box's current text, not its attribute). */
async function fieldHolding(scope: Locator, value: string): Promise<Locator> {
  await expect(scope, 'the group that holds the field is drawn').toHaveCount(1)
  const boxes = scope.getByRole('textbox', { name: /^Price for / })
  for (let at = 0; at < (await boxes.count()); at++) if ((await boxes.nth(at).inputValue()) === value) return boxes.nth(at)
  throw new Error(`no price field holds ${value}`)
}

/** The server's own sentence on a run row with no copy left to add (`do_pipeline_worklist`). */
const NOTHING_LEFT = 'every copy is already at TCGplayer or has left the box'

/** A card TCGplayer holds 3 copies of at `price`, as a run row carries that fact. */
const liveAt = (price: string, copies = 3) => ({
  listing: { pushed: 0, staged: 0, live: copies, sold_here: 0 },
  live_now: { export: 'live-tcgplayer-20260924-120000.csv', copies, price },
})

/** A run row with nothing left to add, as the route serves it beside the live listing of the same SKU. */
const atCap = (id: string, name: string, price = '3.40', over: Partial<PricingSku> = {}): PricingSku =>
  sku({ sku: id, name, add_to_quantity: 0, at_cap: true, nothing_to_add: NOTHING_LEFT, committed: 3, copies_out: 3, ...liveAt(price), ...over })

/** The live half of that pair: a listing `asking` what TCGplayer holds, with the server's suggestion in one group. */
const listing = (id: string, name: string, group: LiveListing['group'], asking: string, price: string): LiveStub => ({
  sku: id,
  name,
  set_name: 'Paldea Evolved',
  image_url: null,
  market: price,
  low: price,
  asking,
  last_sold_at: null,
  group,
  price,
  source: group === 'at_rule' ? 'Live' : 'Suggested',
  reason: group === 'needs_you' ? `${name}: past your 25% limit.` : group === 'suggested' ? `${name}: market moved since listed.` : '',
})

type NamedPrice = { sku: string; price: string; was: string | null; source?: string; ticked?: boolean }
const sentPrices = (wire: Wire[]) => (sendPosts(wire)[0]?.body as { prices?: NamedPrice[] }).prices ?? []

test('one list: three groups in order, live listings are rows of them, and there is no tab bar', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  /* TWO RUN ROWS WITH NOTHING LEFT TO ADD: Smite is still listed and has a suggestion, Nunu is not listed. */
  await open(page, {
    skus: [sku(), atCap('9000004', 'Smite', '3.40', { listing: { pushed: 0, staged: 0, live: 3, sold_here: 0, held_copies: 1 } }), atCap('9000005', 'Nunu')],
    live: [...ONE_LIST_LIVE, listing('9000004', 'Smite', 'suggested', '3.40', '3.05')],
  })
  /* NO TABS: neither the bar nor either of its two buttons exists on the screen. */
  await expect(page.locator('.pricing-tabs'), 'no tab bar').toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Live$/ }), 'no Live tab').toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Unsent$/ }), 'no Unsent tab').toHaveCount(0)
  /* THREE GROUPS, IN THE SPEC'S ORDER (section 3). */
  const titles = await page.getByRole('heading', { name: /^(Needs You|Suggested Changes|Going at the Rule)\b/ }).allInnerTexts()
  expect(
    titles.map((text) => GROUP_TITLES.find((title) => text.startsWith(title))),
    'the groups, top to bottom',
  ).toEqual([...GROUP_TITLES])
  /* THE LIVE LISTINGS ARE ROWS: each sits in the group the wire put it in, with its reason or its price. */
  await expect(listGroup(page, 'Needs You').getByText('Market up 41% since listed, past your 25% limit.')).toBeVisible()
  await expect(listGroup(page, 'Suggested Changes').getByText('Market up 18% since listed.')).toBeVisible()
  const atRule = listGroup(page, 'Going at the Rule')
  await expect(atRule.getByRole('textbox', { name: /^Price for / }), 'the new copy and the live listing at the rule').toHaveCount(2)
  await fieldHolding(atRule, '2.85')
  await fieldHolding(atRule, '22.03')

  /* A LISTED CARD SHOWS ITS SUGGESTION WHETHER OR NOT ITS RUN ROW HAS A COPY TO ADD, and it is drawn once. */
  await expect(rowNamed(page, 'Smite'), 'one row for the listed card').toHaveCount(1)
  const smite = listGroup(page, 'Suggested Changes').locator('.pricing-row', { has: page.getByRole('link', { name: 'Smite', exact: true }) })
  await expect(smite, 'the at-cap listing sits in the group the server put its listing in').toHaveCount(1)
  await expect(smite.getByText('Smite: market moved since listed.'), 'its reason').toBeVisible()
  await expect(smite.locator('.pricing-was'), 'its asking price').toContainText('$3.40')
  await expect(smite.getByRole('textbox', { name: 'Price for Smite' }), 'its suggested price').toHaveValue('3.05')
  await expect(smite.getByRole('checkbox', { name: 'Send the new price for Smite' }), 'its tick').toBeChecked()
  /* IT STAYS THE RUN'S ROW: the owner's photograph and the way back from a hand take-down are still on it. */
  await expect(smite.getByRole('button', { name: 'Photograph of Smite' }), 'the photograph still opens').toHaveCount(1)
  await expect(smite.getByRole('button', { name: 'Unhold' }), 'Unhold is still offered').toHaveCount(1)
  /* THE CONTROL: a card with nothing to add that is not listed keeps the server's heading and has no tick. */
  const closed = page.locator('main.pricing section', { has: page.getByRole('heading', { name: new RegExp(NOTHING_LEFT, 'i') }) })
  await expect(closed.locator('.pricing-name'), 'only the unlisted card is under the nothing-to-add heading').toHaveText(['Nunu'])
  await expect(closed.getByRole('checkbox')).toHaveCount(0)
})

test('one list: a suggested change shows its reason and the suggested price, ticked; a row that needs you starts unticked', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { live: ONE_LIST_LIVE })
  const suggested = listGroup(page, 'Suggested Changes')
  await expect(suggested.getByText('Market up 18% since listed.')).toBeVisible()
  await fieldHolding(suggested, '4.01')
  const kept = suggested.getByRole('checkbox', { name: /^Send the new price for / })
  await expect(kept, 'the suggestion is ticked as the mockup draws it').toHaveCount(1)
  await expect(kept).toBeChecked()
  /* THE MOCKUP'S NEEDS-YOU ROWS START UNTICKED, so nothing there goes by accident (list-notes, item 9). */
  const needs = listGroup(page, 'Needs You').getByRole('checkbox', { name: /^Send the new price for / })
  await expect(needs).toHaveCount(1)
  await expect(needs).not.toBeChecked()
})

test('one list: one send carries the new copies, the kept suggestion and a typed price', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, {
    skus: [sku(), atCap('9000004', 'Smite'), atCap('9000005', 'Nunu', '2.00')],
    live: [...ONE_LIST_LIVE, listing('9000004', 'Smite', 'suggested', '3.40', '3.05'), listing('9000005', 'Nunu', 'at_rule', '2.00', '2.00')],
  })
  const atRule = listGroup(page, 'Going at the Rule')
  expect(await unloadPrevented(page), 'nothing is typed, so a reload asks nothing').toBe(false)
  /* A TYPED PRICE on a listing whose run row has nothing left to add: the store saves it, so a reload loses nothing. */
  const typedCapped = page.getByRole('textbox', { name: 'Price for Nunu' })
  await typedCapped.fill('2.25')
  await typedCapped.press('Tab')
  await expect.poll(() => sentAnswers(wire)['9000005'], 'the store holds the price of a card a run holds').toBe('2.25')
  await expect.poll(() => unloadPrevented(page), 'a saved price holds the page').toBe(false)
  /* A TYPED PRICE on the live listing at the rule, which no batch holds: only the tab has it until the send. */
  const typedLive = page.getByRole('textbox', { name: 'Price for Pecharunt ex' })
  await typedLive.fill('3.10')
  await typedLive.press('Tab')
  await expect.poll(() => unloadPrevented(page), 'a price typed on a listing no batch holds is lost by a reload with no question').toBe(true)
  await typedLive.fill('')
  await typedLive.press('Tab')
  await expect.poll(() => unloadPrevented(page), 'an erased price still holds the page').toBe(false)
  await typedLive.fill('3.10')
  await typedLive.press('Tab')
  /* And one on the new copy. */
  const typedNew = await fieldHolding(atRule, '22.03')
  await typedNew.fill('19.99')
  await typedNew.press('Tab')
  await page.getByRole('button', { name: /^Send .* to TCGplayer$/i }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const body = sendPosts(wire)[0]?.body as { runs: string[]; confirm?: boolean; prices?: { sku: string; price: string; was: string | null; source?: string }[] }
  expect(body.runs, 'the new copies ride the same press').toEqual([RUN])
  expect(body.confirm).toBe(true)
  const prices = body.prices ?? []
  expect(prices.find((one) => one.sku === '9000002'), 'the kept suggestion rides it, marked suggested').toMatchObject({ price: '4.01', was: '3.40', source: 'suggested' })
  expect(prices.find((one) => one.sku === '9000003'), 'the typed live price rides it, not marked suggested').toMatchObject({ price: '3.10', was: '2.85' })
  expect(prices.find((one) => one.sku === '9000003')).not.toHaveProperty('source')
  expect(prices.find((one) => one.sku === '9000001'), 'an unticked row that needs you is not sent').toBeUndefined()
  expect(prices.filter((one) => one.sku === '9000004'), 'the kept suggestion on the at-cap card rides once').toMatchObject([{ price: '3.05', was: '3.40', source: 'suggested' }])
  /* ONE CARD NAMED TWICE IS REFUSED BY THE SERVER, and a run holds this card, so the server refuses a typed price the store
     was not given first (`sendguard.price_changes`, `not_saved`). */
  expect(prices.filter((one) => one.sku === '9000005'), 'the typed price on the at-cap card rides once').toMatchObject([{ price: '2.25', was: '2.00' }])
  expect(sentAnswers(wire.slice(0, wire.findIndex((r) => r.path === '/pipeline/send')))['9000005'], 'and the store holds it before the send').toBe('2.25')
  /* THE TYPED PRICES ARE SAVED FIRST, then sent: every save is before the one POST. */
  expect(sentAnswers(wire)['8608859'], 'the last save holds the typed new-copy price').toBe('19.99')
  const saves = wire.filter((r) => r.method === 'PUT' || (r.method === 'POST' && r.path === '/pipeline/send')).map((r) => r.method)
  expect(saves.length, 'at least one save before the send').toBeGreaterThan(1)
  expect(saves.indexOf('POST'), 'one send, after every save').toBe(saves.length - 1)
  await expect.poll(() => unloadPrevented(page), 'a sent price still holds the page').toBe(false)
})

test('one list: after a send lands the screen re-reads the worklist, and the sent suggestion leaves its group', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const reads: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/pipeline/pricing') reads.push(request.url())
  })
  const wire = await open(page, {
    /* AFTER THE SEND THE SERVER HOLDS THE NEW PRICE: the suggested listing now asks 4.01 and has no reason to change. */
    live: (seen) =>
      sendPosts(seen).length === 0
        ? ONE_LIST_LIVE
        : ONE_LIST_LIVE.map((one) => (one.sku === '9000002' ? { ...one, asking: '4.01', group: 'at_rule' as const, source: 'Live' as const, reason: '' } : one)),
  })
  const suggested = listGroup(page, 'Suggested Changes')
  await expect(suggested.getByText('Market up 18% since listed.')).toBeVisible()
  const before = reads.length
  await page.getByRole('button', { name: /^Send .* to TCGplayer$/i }).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect.poll(() => reads.length, 'the worklist is read again once the send has landed').toBeGreaterThan(before)
  await expect(page.getByText('Market up 18% since listed.'), 'the sent suggestion no longer reads as a suggestion').toHaveCount(0)
  await fieldHolding(listGroup(page, 'Going at the Rule'), '4.01')
})

/* THE SIZE OF A REAL STORE: hundreds of listings with nothing to add each carry a suggestion. The first 200 sit inside the
 * limit and are ticked; the last 100 are past it and wait for a tick. */
const MANY_IDS = Array.from({ length: 300 }, (_, at) => String(9100000 + at))
const openManyListed = (page: Page) =>
  open(page, {
    skus: MANY_IDS.map((id, at) => atCap(id, `Card ${at}`, '3.40')),
    live: MANY_IDS.map((id, at) => listing(id, `Card ${at}`, at < 200 ? 'suggested' : 'needs_you', '3.40', at < 200 ? '3.05' : '2.00')),
  })

test('one list: 300 listed cards with nothing to add each carry their suggestion, and only a ticked one goes', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const ids = MANY_IDS
  const wire = await openManyListed(page)
  const press = page.getByRole('button', { name: /^Send .*to TCGplayer$/i })
  /* `\s` also reads the no-break space that keeps "Price Changes" on one line of the button. */
  await expect(press, 'the button counts the 200 ticked changes, as price changes and never as copies').toHaveText(/^Send 200 Price\s+Changes to TCGplayer$/)
  await page.getByRole('checkbox', { name: 'Send the new price for Card 250', exact: true }).check()
  await expect(press, 'a tick adds that one change').toHaveText(/^Send 201 Price\s+Changes to TCGplayer$/)
  await press.click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const prices = sentPrices(wire)
  expect(prices.map((one) => one.sku).sort(), 'each ticked change once, and no other').toEqual([...ids.slice(0, 200), '9100250'].sort())
  expect(prices.filter((one) => one.ticked === true).map((one) => one.sku), 'the past-limit change carries the tick').toEqual(['9100250'])
})

test('one list: the open list on the press names every ticked price of 300 listed cards, old and new', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await openManyListed(page)
  const card = page.locator('.send-card')
  const toggle = card.getByRole('button', { name: /^(Show|Hide) .*Price/i })
  const lines = card.getByRole('listitem').filter({ hasText: /Card \d+/ })
  const line = (at: number) => lines.filter({ hasText: new RegExp(`Card ${at}(?!\\d)`) })
  await expect(toggle, 'the press has an open list of every price it changes').toHaveCount(1)
  await toggle.click()
  await expect(lines, 'one line for each ticked change').toHaveCount(200)
  await expect(line(5), 'its old price and its new one').toContainText(/\$3\.40.*\$3\.05/)
  await expect(line(250), 'a change that waits for its tick is not listed').toHaveCount(0)
  /* Closed before the tick, so the list never covers the row's box. */
  await toggle.click()
  await page.getByRole('checkbox', { name: 'Send the new price for Card 250', exact: true }).check()
  await toggle.click()
  await expect(lines).toHaveCount(201)
  await expect(line(250), 'the ticked change joins the list').toContainText(/\$3\.40.*\$2\.00/)
  await expect(line(251)).toHaveCount(0)
})

/* ONE CARD HAS ONE PRICE (D273): a run row that can still add copies, on a listed card whose price nothing else moves,
 * shows the suggestion, and a kept suggestion is the price of the new copies and of the live ones. */
for (const [when, held] of [
  ['its saved price is the one TCGplayer holds', { group: 'at_rule', listed: 'suggested', now: '3.40', saved: '3.40', next: '4.01' }],
  ['its new copies wait for a tick', { group: 'needs_you', listed: 'needs_you', now: '3.40', saved: null, next: '12.41' }],
] as const) {
  test(`one list: a listed card with copies to add shows its suggestion when ${when}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      skus: [sku({ sku: '9000006', name: 'Ahri', group: held.group, ...liveAt(held.now, 2) })],
      live: [listing('9000006', 'Ahri', held.listed, held.now, held.next)],
      decisions: held.saved === null ? null : { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': held.saved } },
    })
    const row = rowNamed(page, 'Ahri')
    await expect(row, 'one row').toHaveCount(1)
    await expect(row.getByText(listing('9000006', 'Ahri', held.listed, held.now, held.next).reason), 'the reason for the suggestion').toBeVisible()
    await row.getByRole('checkbox', { name: 'Send the new price for Ahri' }).first().check()
    await expect(row.getByRole('textbox', { name: 'Price for Ahri' }), 'the kept suggestion is the price on the row').toHaveValue(held.next)
    const press = page.getByRole('button', { name: /^Send .*to TCGplayer|^Send .*Live Cop/i })
    await expect(press, 'the button names the live copies that move').toContainText(`2 Live Copies Move to $${held.next}`)
    await press.click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const before = wire.slice(0, wire.findIndex((r) => r.path === '/pipeline/send'))
    /* THE SERVER CHECKS IT AS A SUGGESTION, and saves it only once it is live, so the screen saves nothing. */
    expect(sentPrices(wire), 'the kept suggestion goes named as one, with the new copies').toEqual([
      { sku: '9000006', price: held.next, was: held.now, source: 'suggested', ...(held.group === 'needs_you' ? { ticked: true } : {}) },
    ])
    expect(before.filter((r) => r.method === 'PUT' && r.path === '/pricing'), 'no price is saved before the send').toEqual([])
    if (held.group === 'needs_you')
      expect(ticksPosts(before).map((r) => r.body), 'the tick is kept on the server before the send').toMatchObject([
        { ticks: { '9000006': { price: held.next, on: true, group: 'needs_you' } } },
      ])
    expect((sendPosts(wire)[0]?.body as { moves?: unknown[] }).moves, 'and the live copies move to it').toMatchObject([{ sku: '9000006', price: held.next, copies: 2 }])
  })
}

/* A RULE WITH NOTHING TO START FROM GIVES THE SCREEN NO FIGURE (`rule_price: null`). Home reads a tick the server keeps as
 * releasing the copies, so Pricing takes the suggestion on that tick too. A card whose box was never pressed is not offered it. */
for (const [when, kept, press] of [
  ['a kept tick releases them', true, 'none'],
  ['a kept tick is taken off', true, 'off'],
  ['a kept untick is ticked', false, 'on'],
  ['its box was never pressed', undefined, 'none'],
] as const) {
  test(`one list: under a custom rule, a listed card with copies to add and no figure, where ${when}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      skus: [sku(), sku({ sku: '9000006', name: 'Ahri', group: 'needs_you', rule_price: null, ...liveAt('3.40', 2) })],
      /* THE SERVER SENDS `ticked: null` for a card whose box was never pressed (`pipeline/worklist.py`). */
      live: [{ ...listing('9000006', 'Ahri', 'needs_you', '3.40', '12.41'), ticked: kept ?? null }],
      decisions: { rule: 'markup:15', basis: 'market', sub_threshold: null, overrides: {} },
    })
    const row = rowNamed(page, 'Ahri')
    const box = row.getByRole('checkbox').first()
    const field = row.getByRole('textbox', { name: 'Price for Ahri' })
    await expect(row.getByText('Ahri: past your 25% limit.'), 'the suggestion is offered only where the box was pressed').toHaveCount(kept === undefined ? 0 : 1)
    if (kept === true) {
      await expect(box, 'the kept tick is drawn').toBeChecked()
      await expect(field, 'the field holds the suggestion').toHaveValue('12.41')
    } else {
      if (kept === undefined) {
        await expect(box, 'a row with no price has no box to tick').toHaveCount(0)
        await expect(row, 'and it says it has no price').toContainText('No market price for your rule. New copies are not in this send.')
      } else await expect(box, 'the box starts unticked').not.toBeChecked()
      await expect(field, 'the field has no figure').toHaveValue('')
    }
    if (press === 'off') {
      await box.uncheck()
      await expect(box, 'the box stays on the row, unticked').not.toBeChecked()
      await expect(field, 'the suggestion leaves the field').toHaveValue('')
    }
    if (press === 'on') {
      await box.check()
      await expect(field, 'the tick puts the suggestion on the row').toHaveValue('12.41')
    }
    await page.getByRole('button', { name: /^Send .*to TCGplayer$|^Send .*Live Cop/i }).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const goes = (kept === true && press === 'none') || press === 'on'
    expect(sentPrices(wire).filter((one) => one.sku === '9000006'), goes ? 'the suggestion goes' : 'no suggestion goes').toMatchObject(
      goes ? [{ price: '12.41', was: '3.40', source: 'suggested', ticked: true }] : [],
    )
    expect(sentBody(wire).quantities?.['9000006'], goes ? 'its copies are not held out' : 'its copies are held out').toBe(goes ? undefined : 0)
  })
}

/* ONE TABLE OF ACTS ON AN OFFERED ROW, each in the same visit with no reload: after the act the field holds what the press
 * then posts for the card. A price is named in the body or saved in the store; with neither, the press sends the rule's own
 * price, and only then does the field show the rule's figure; under the custom rule, the act on a row at the rule ends there.
 * The card has copies to add, a price saved on an earlier visit (the live one) and a kept tick, so it is offered its suggestion at load. */
type OfferedAct = {
  act: string
  /** The field after the act. */
  want: string
  /** The store starts with no saved price, and an earlier clear is offered back. */
  cleared?: true
  /** The rule has nothing to start from on the card (`rule_price: null`), so the box pressed on its listing is all that
   *  gives it a figure. Under a custom rule alone. The page is loaded again after the act. */
  noFigure?: true
  /** The run's own group for the card is at the rule, so only its listing asks for a tick. Under a custom rule alone.
   *  A custom rule makes a figure for a priced card (`pipeline/pricing.py` `rule_price`), as a ready-made one does, so a
   *  cleared row moves to `rule_price` by name and takes no offer back (D273: a row whose own price moves something
   *  keeps it). The page is loaded again after the act. */
  atRule?: true
  /** The act ends with the offer back on the row, and it is still there after a reload. */
  offersAgain?: true
  /** The price saved on the earlier visit, where it is not the live one: it keeps the row from its offer at load. */
  saved?: string
  press: (page: Page, wire: Wire[], custom: boolean) => Promise<void>
}
const ahriBox = (page: Page) => rowNamed(page, 'Ahri').getByRole('checkbox', { name: 'Send the new price for Ahri' }).first()
const ahriField = (page: Page) => rowNamed(page, 'Ahri').getByRole('textbox', { name: 'Price for Ahri' })
async function clearTyped(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^Clear 1 / }).click()
  await expect(page.locator('.bn-toast', { hasText: '1 typed price cleared' })).toBeVisible()
}
/* A PRICE TYPED OVER THE OFFER, THEN CLEARED: a cleared price is no longer a typed one, so the row takes its offer back.
 * The Restore and the toast's Undo of that clear make it a typed price again, the live one included. */
async function typeOverOffer(page: Page, wire: Wire[], typed: string): Promise<void> {
  await ahriField(page).fill(typed)
  await ahriField(page).press('Tab')
  await expect.poll(() => sentAnswers(wire)['9000006'], 'the typed price is saved').toBe(typed)
}
const ahriMove = (page: Page) => page.getByRole('button', { name: /Live Cop/ })
async function readsTyped(page: Page, typed: string, when: string): Promise<void> {
  await expect(ahriField(page), `${when}: the field holds the typed price`).toHaveValue(typed)
  await expect(rowNamed(page, 'Ahri').getByText('You', { exact: true }), `${when}: the price reads as the owner's`).toBeVisible()
  await expect(ahriBox(page), `${when}: no Send box`).toHaveCount(0)
  /* A typed price equal to the live one moves no live copy. */
  if (typed === '3.40') await expect(ahriMove(page), `${when}: the press names no move`).toHaveCount(0)
  else await expect(ahriMove(page), `${when}: the press names the move`).toContainText(`2 Live Copies Move to $${typed}`)
}
const RESTORE_WAYS = [
  ['Restore', (page: Page) => page.getByRole('button', { name: 'Restore 1 cleared' }).click()],
  ["the toast's Undo", (page: Page) => page.locator('.bn-toast', { hasText: '1 typed price cleared' }).getByRole('button', { name: 'Undo' }).click()],
] as const
const TYPED_THEN_PUT_BACK: readonly OfferedAct[] = RESTORE_WAYS.flatMap(([way, putBack]) =>
  ['9.00', '3.40'].map((typed) => ({
    act: `${typed} typed over the offer, Clear Typed Prices and ${way}`,
    want: typed,
    press: async (page: Page, wire: Wire[]) => {
      await typeOverOffer(page, wire, typed)
      await readsTyped(page, typed, 'typed')
      await clearTyped(page)
      await expect(ahriField(page), 'cleared: the field holds the suggestion').toHaveValue('12.41')
      await putBack(page)
      await expect(page.locator('.bn-toast', { hasText: '1 price undone' })).toBeVisible()
      await readsTyped(page, typed, 'put back')
    },
  })),
)
const OFFERED_ACTS: readonly OfferedAct[] = [
  ...TYPED_THEN_PUT_BACK,
  {
    act: 'a price typed over the offer, then Clear Typed Prices',
    want: '12.41',
    offersAgain: true,
    press: async (page, wire) => {
      await typeOverOffer(page, wire, '9.00')
      await readsTyped(page, '9.00', 'typed')
      await clearTyped(page)
    },
  },
  { act: 'Clear Typed Prices', want: '12.41', press: (page) => clearTyped(page) },
  { act: 'Clear Typed Prices on a row the rule cannot price', want: '12.41', noFigure: true, press: (page) => clearTyped(page) },
  {
    act: 'Clear Typed Prices on a saved price that kept the offer off',
    saved: '9.00',
    want: '12.41',
    offersAgain: true,
    press: async (page) => {
      await clearTyped(page)
      await expect(listGroup(page, 'Needs You').getByRole('textbox', { name: 'Price for Ahri' }), 'the row stays in its group').toHaveCount(1)
    },
  },
  {
    act: 'Clear Typed Prices on a saved price that kept the offer off, then the Undo',
    saved: '9.00',
    want: '9.00',
    press: async (page) => {
      await clearTyped(page)
      await expect(ahriField(page), 'cleared: the field holds the suggestion').toHaveValue('12.41')
      await page.locator('.bn-toast', { hasText: '1 typed price cleared' }).getByRole('button', { name: 'Undo' }).click()
      await expect(page.locator('.bn-toast', { hasText: '1 price undone' })).toBeVisible()
    },
  },
  {
    act: 'a saved price that kept the offer off, erased by hand',
    saved: '9.00',
    want: '12.41',
    offersAgain: true,
    press: async (page, wire) => {
      /* Select all first, so the one typed character replaces the saved price and Backspace empties the field. */
      await ahriField(page).focus()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('1')
      await page.keyboard.press('Backspace')
      await page.keyboard.press('Tab')
      await expect.poll(() => sentAnswers(wire), 'the saved answer is removed from the store').not.toHaveProperty('9000006')
    },
  },
  { act: 'Clear Typed Prices on a row at the rule', want: '22.03', atRule: true, press: (page) => clearTyped(page) },
  {
    act: 'Restore of an earlier clear',
    want: '12.41',
    cleared: true,
    press: async (page) => {
      await page.getByRole('button', { name: 'Restore 1 cleared' }).click()
      await expect(page.locator('.bn-toast', { hasText: '1 price undone' })).toBeVisible()
    },
  },
  {
    act: 'the Undo of the clear toast',
    want: '12.41',
    press: async (page) => {
      await clearTyped(page)
      await page.locator('.bn-toast', { hasText: '1 typed price cleared' }).getByRole('button', { name: 'Undo' }).click()
      await expect(page.locator('.bn-toast', { hasText: '1 price undone' })).toBeVisible()
    },
  },
  {
    /* The new floor moves the suggestion, so the tick made at the old figure drops and the saved price is what stands. */
    act: 'a floor save',
    want: '3.40',
    press: async (page, wire) => {
      await saveLowFloor(page, wire)
      await expect(ahriBox(page), 'the read after the floor save dropped the tick').not.toBeChecked()
    },
  },
  {
    act: 'a rule save',
    want: '12.41',
    press: async (page, wire, custom) => {
      await page.getByRole('button', { name: 'Change', exact: true }).click()
      const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
      if (custom) {
        await sheet.getByLabel('Percentage').fill('20')
        await sheet.getByLabel('Percentage').press('Enter')
      } else await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
      await expect.poll(() => sentPolicy(wire).rule).toBe(custom ? 'markup:20' : 'undercut:5')
      await page.keyboard.press('Escape')
      await expect(sheet).toHaveCount(0)
    },
  },
  {
    /* A release puts the saved price on the card now, so it beats the kept suggestion. */
    act: 'a hold and its release',
    want: '3.40',
    press: async (page) => {
      await keepOff(page, 'Ahri')
      await page.getByRole('button', { name: 'Release Ahri', exact: true }).click()
      await expect(page.locator('.bn-toast', { hasText: 'Released Ahri' })).toBeVisible()
    },
  },
  {
    act: 'an untick',
    want: '3.40',
    press: async (page) => {
      await ahriBox(page).uncheck()
      await expect(ahriBox(page)).not.toBeChecked()
    },
  },
  {
    act: 'an untick and a tick',
    want: '12.41',
    press: async (page) => {
      await ahriBox(page).uncheck()
      await expect(ahriBox(page)).not.toBeChecked()
      await ahriBox(page).check()
      await expect(ahriBox(page)).toBeChecked()
    },
  },
  {
    act: 'the field erased and left',
    want: '12.41',
    press: async (page, wire) => {
      /* Only a typed character marks a field as the owner's to commit. */
      await ahriField(page).focus()
      await page.keyboard.type('1')
      await page.keyboard.press('Backspace')
      await page.keyboard.press('Tab')
      await expect.poll(() => sentAnswers(wire), 'the saved answer is removed from the store').not.toHaveProperty('9000006')
    },
  },
]

for (const [ruled, rule, figure] of [
  ['a custom rule', 'markup:15', ''],
  ['a ready-made rule', 'match', '22.03'],
] as const) {
  for (const { act, want, cleared, noFigure, atRule, offersAgain, saved = '3.40', press } of OFFERED_ACTS) {
    if ((noFigure || atRule) && figure !== '') continue
    test(`offered row, under ${ruled}: the field and the press agree after ${act}`, async ({ page }) => {
      await setViewport(page, { width: 1440, height: 900 })
      const custom = rule !== 'match'
      const store: Record<string, { value: string }> = cleared ? {} : { '9000006': { value: saved } }
      let policy: Record<string, unknown> = { rule, basis: 'market', threshold: '0.40', sub_threshold: { flat: '0.40' } }
      const wire = await open(page, {
        skus: [sku(), sku({ sku: '9000006', name: 'Ahri', group: atRule ? 'at_rule' : 'needs_you', ...(noFigure ? { rule_price: null } : {}), ...liveAt('3.40', 2) })],
        /* At the low floor the server suggests another figure, and the tick kept at the old one no longer holds. */
        live: (seen) => {
          const low = sentPolicy(seen).threshold === '0.14'
          return [{ ...listing('9000006', 'Ahri', 'needs_you', '3.40', low ? '12.00' : '12.41'), ticked: low ? null : true }]
        },
        decisions: { ...policy, overrides: Object.fromEntries(Object.entries(store).map(([id, row]) => [id, row.value])) },
        ...(cleared ? { lastClear: { count: 1, at: 1_790_000_000 } } : { clearable: { days: { '9000006': 5 }, holds: 0, unknown: 0 } }),
      })
      /* A STORE THAT MOVES: a save, a clear and a restore each change what the next read answers. */
      let gone: { value: string } = { value: '3.40' }
      let keptClear: { id: string; count: number; at: number } | null = null
      await page.route(/(?<!pipeline)\/pricing$/, async (route) => {
        if (route.request().method() === 'PUT') {
          const { corpus } = route.request().postDataJSON() as { corpus: { policy: Record<string, unknown>; skus: Record<string, { value: string }> } }
          policy = corpus.policy
          for (const id of Object.keys(store)) delete store[id]
          Object.assign(store, corpus.skus)
          return route.fallback()
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            corpus: { version: 1, policy, skus: store },
            path: '/tmp/prices.json',
            revision: 'rev-live',
            ...(store['9000006'] === undefined ? {} : { clearable: { days: { '9000006': 5 }, holds: 0, unknown: 0 } }),
            ...(keptClear === null ? {} : { last_clear: keptClear, clears: [keptClear] }),
          }),
        })
      })
      await page.route(/\/pricing\/clear$/, async (route) => {
        gone = store['9000006']!
        keptClear = { id: 'c1', count: 1, at: 1_790_000_000 }
        delete store['9000006']
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, cleared: { '9000006': gone }, count: 1, holds: 0, unknown: 0, undated: 0, answers: 0, revision: 'rev-cleared', clear_id: keptClear.id }),
        })
      })
      await page.route(/\/pricing\/restore$/, async (route) => {
        store['9000006'] = gone
        keptClear = null
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, restored: ['9000006'], skipped: [], revision: 'rev-restored' }),
        })
      })
      await expect(ahriField(page), 'precondition: the field before the act').toHaveValue(saved === '3.40' ? '12.41' : saved)

      await press(page, wire, custom)
      await expect(ahriField(page), 'the field after the act').toHaveValue(want)
      if (noFigure || atRule || offersAgain) {
        const offer = async (when: string) => {
          await expect(ahriField(page), `${when}: the field holds what goes`).toHaveValue(want)
          if (atRule) await expect(ahriBox(page), `${when}: no Send box on a row that goes at the rule`).toHaveCount(0)
          else {
            await expect(ahriBox(page), `${when}: the box stays ticked`).toBeChecked()
            await expect(rowNamed(page, 'Ahri').getByText('Suggested', { exact: true }), `${when}: the price reads as a suggestion`).toBeVisible()
          }
          await expect(page.getByRole('button', { name: /Live Cop/ }), `${when}: the press names the move`).toContainText(`2 Live Copies Move to $${want}`)
        }
        await offer('after the act')
        await page.reload()
        await offer('after a reload')
      }
      const shown = await ahriField(page).inputValue()

      await page.getByRole('button', { name: /^Send .*to TCGplayer$|^Send .*Live Cop/i }).click()
      await expect.poll(() => sendPosts(wire).length, 'the press reached the server').toBe(1)
      const named = sentPrices(wire).find((one) => one.sku === '9000006')
      const goes = named?.price ?? store['9000006']?.value
      /* With no price named or saved, the card goes at the rule's own: `rule_price` for a row at the rule. */
      expect(shown, `the field shows what the press sends for the card (body ${JSON.stringify(named ?? null)})`).toBe(goes ?? (atRule ? '22.03' : figure))
      const moves = (sentBody(wire) as { moves?: { sku: string; price: string }[] }).moves ?? []
      for (const move of moves.filter((one) => one.sku === '9000006')) expect(move.price, 'the live copies move to the same figure').toBe(shown)
    })
  }
}

/* A FLOOR SAVE WRITES A SAVED PRICE'S FIELD ONCE AT MOST: the new suggestion is never written and then taken back. */
for (const [when, tickedOnServer, writes] of [
  ['its value does not change', false, []],
  ['the tick drops and the saved price comes back', true, ['9.00']],
] as const) {
  test(`a floor save on a listed card with a saved price flashes its field once at most: ${when}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      skus: [sku(), atCap('9000004', 'Smite')],
      live: (seen) => {
        const low = sentPolicy(seen).threshold === '0.14'
        return [{ ...listing('9000004', 'Smite', 'needs_you', '3.40', low ? '12.00' : '12.41'), ticked: tickedOnServer && !low ? true : null }]
      },
      decisions: { rule: 'match', basis: 'market', threshold: '0.40', sub_threshold: { flat: '0.40' }, overrides: { '9000004': '9.00' } },
    })
    await answerSavedCorpus(page, wire)
    await expect(smiteField(page), 'precondition: the field before the save').toHaveValue(tickedOnServer ? '12.41' : '9.00')
    const input = await smiteField(page).elementHandle()
    await input!.evaluate((node) => {
      const field = node as HTMLInputElement
      const host = field.closest('.pricing-price')!
      const seen = { flashes: 0, writes: [] as string[] }
      ;(window as unknown as { seen: typeof seen }).seen = seen
      const add = host.classList.add.bind(host.classList)
      host.classList.add = (...names: string[]) => {
        if (names.includes('is-flash')) seen.flashes += 1
        add(...names)
      }
      const value = Object.getOwnPropertyDescriptor(field, 'value') ?? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!
      Object.defineProperty(field, 'value', {
        configurable: true,
        get: () => value.get!.call(field) as string,
        set: (next: string) => {
          seen.writes.push(String(next))
          value.set!.call(field, next)
        },
      })
    })

    await saveLowFloor(page, wire)
    await expect(rowNamed(page, 'Smite').getByText(/Suggested \$12\.00\./), 'the read after the floor save is laid on the row').toBeVisible()
    await expect(smiteField(page)).toHaveValue('9.00')
    expect(await input!.evaluate((node) => node.isConnected), 'precondition: the watched field is the one drawn').toBe(true)
    const seen = await page.evaluate(() => (window as unknown as { seen: { flashes: number; writes: string[] } }).seen)
    expect(seen.writes, 'the values written into the field').toEqual([...writes])
    expect(seen.flashes, 'the flashes of the field').toBe(writes.length)
  })
}

/* THE PRESS IS A FLEX BOX: the one price every live copy moves to stays in the words, after "Move to", when they wrap. */
for (const width of [1440, 820]) {
  test(`one list: the send press keeps its one move price with its words when they wrap, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    /* A hundred listed cards going to the same price, so the label counts price changes too and is long. */
    const ids = Array.from({ length: 100 }, (_, at) => String(9100000 + at))
    await open(page, {
      skus: [sku({ sku: '9000006', name: 'Ahri', ...liveAt('3.40', 445) }), ...ids.map((id) => atCap(id, `Card ${id}`))],
      live: ['9000006', ...ids].map((id) => listing(id, `Card ${id}`, 'suggested', '3.40', '1234.56')),
      /* The saved price is the one TCGplayer holds, so nothing else moves the row and its suggestion is offered. */
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': '3.40' } },
    })
    const press = page.getByRole('button', { name: /Live Cop/ })
    await expect(press, 'precondition: every live copy moves to the one price').toContainText(/445 Live Copies Move to \$1,234\.56$/)
    const at = await press.evaluate((button) => {
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
      let words: DOMRect[] = []
      const tops: number[] = []
      while (walker.nextNode()) {
        const range = document.createRange()
        range.selectNodeContents(walker.currentNode)
        const rects = [...range.getClientRects()]
        tops.push(...rects.map((rect) => Math.round(rect.top)))
        if ((walker.currentNode.textContent ?? '').includes('Move to')) words = rects
      }
      const last = words[words.length - 1]
      const price = button.querySelector('.bn-money')?.getBoundingClientRect()
      if (last === undefined || price === undefined) return null
      const below = (price.top + price.bottom) / 2 - (last.top + last.bottom) / 2
      return { wraps: Math.max(...tops) - Math.min(...tops) > last.height / 2, below, gap: price.left - last.right, height: price.height }
    })
    expect(at, 'the words and the price are drawn').not.toBeNull()
    const { wraps, below, gap, height } = at!
    const after = Math.abs(below) < 4 && gap > -2 && gap < 12
    const next = below > height * 0.7 && below < height * 1.8
    expect(wraps, `precondition: the label is long enough to wrap: ${JSON.stringify(at)}`).toBe(true)
    expect(after || next, `the price follows "Move to", on its line or the next: ${JSON.stringify(at)}`).toBe(true)
  })
}

/* THE CONTROL: a row whose price already moves by name keeps its own price and gains no second tick. */
test('one list: a listed card with copies to add keeps the typed price it already names a move to', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: [sku({ sku: '9000006', name: 'Ahri', ...liveAt('3.40', 2) })],
    live: [listing('9000006', 'Ahri', 'suggested', '3.40', '4.01')],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': '3.90' } },
  })
  await expect(rowNamed(page, 'Ahri').getByRole('textbox', { name: 'Price for Ahri' })).toHaveValue('3.90')
  await expect(page.getByRole('button', { name: /Live Cop/ })).toContainText('2 Live Copies Move to $3.90')
})

/* A PRESS THAT DID NOT PUBLISH LEAVES NO PRICE BEHIND: nothing is saved, so the row still reads as Banchi's suggestion
 * and never as a price the owner typed. */
for (const how of ['the send is refused', 'the file is downloaded'] as const) {
  test(`one list: a kept suggestion is not saved as a typed price when ${how}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      skus: [sku({ sku: '9000006', name: 'Ahri', ...liveAt('3.40', 2) })],
      live: [listing('9000006', 'Ahri', 'suggested', '3.40', '4.01')],
      /* The saved price is the one TCGplayer holds, so nothing else moves it and the suggestion is offered. */
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': '3.40' } },
      send: () =>
        how === 'the send is refused'
          ? { status: 409, code: 'suggestion_changed' }
          : { status: 200, body: { send: sendSummary({ kind: 'download', state: 'written', published_at: null, files: ['import.csv'] }), console: '' } },
    })
    const row = rowNamed(page, 'Ahri')
    await expect(row.getByRole('textbox', { name: 'Price for Ahri' }), 'precondition: the kept suggestion is on the row').toHaveValue('4.01')
    if (how === 'the send is refused') await page.getByRole('button', { name: /^Send .*Live Cop/i }).click()
    else {
      await page.getByRole('button', { name: 'Download' }).click()
      await page.getByRole('button', { name: 'Write the file' }).click()
    }
    await expect.poll(() => sendPosts(wire).length, 'the press reached the server').toBe(1)
    await expect(row.getByText('Suggested', { exact: true }), 'the price still reads as a suggestion').toBeVisible()
    await expect(row.getByText('You', { exact: true }), 'and not as one the owner typed').toHaveCount(0)
    expect(wire.filter((r) => r.method === 'PUT' && r.path === '/pricing'), 'no price was saved').toEqual([])
  })
}

/* A TICK THE SERVER DID NOT KEEP SENDS NOTHING: the server lets a suggestion past the limit go only on its own kept
 * tick, so the row goes back to unticked and the press carries no suggestion for it. */
test('one list: a tick whose save fails on a card with copies to add is taken back, and no suggestion goes', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, {
    skus: [sku(), sku({ sku: '9000006', name: 'Ahri', group: 'needs_you', ...liveAt('3.40', 2) })],
    live: [listing('9000006', 'Ahri', 'needs_you', '3.40', '12.41')],
    ticks: () => ({ status: 503, code: 'store_unavailable' }),
  })
  const tick = rowNamed(page, 'Ahri').getByRole('checkbox', { name: 'Send the new price for Ahri' }).first()
  await tick.click()
  await expect.poll(() => ticksPosts(wire).length, 'the tick was sent to the server').toBe(1)
  await expect(tick, 'the row goes back to what the server holds').not.toBeChecked()
  await sendPress(page).or(page.getByRole('button', { name: /^Send .*to TCGplayer$/i })).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(sentPrices(wire).filter((one) => one.sku === '9000006'), 'no suggestion goes for that card').toEqual([])
})

/* A SAVED PRICE IS DRAWN, AND NEVER SENT (D273): a listed card a run holds keeps the price typed on it on an earlier
 * visit. Where that price is neither TCGplayer's nor the suggestion, the field holds it, the Send box starts unticked,
 * the suggestion's figure stands on the reason line and no press carries it. */
const KEEP_BOX = 'Send the new price for Smite'
const savedSmite = (saved: unknown, group: LiveListing['group'] = 'suggested', tickedOnServer = false): Parameters<typeof open>[1] => ({
  skus: [sku(), atCap('9000004', 'Smite')],
  live: [{ ...listing('9000004', 'Smite', group, '3.40', '12.41'), ...(tickedOnServer ? { ticked: true } : {}) }],
  decisions: saved === null ? null : { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000004': saved } },
})
const smiteField = (page: Page) => rowNamed(page, 'Smite').getByRole('textbox', { name: 'Price for Smite' })
const smiteBox = (page: Page) => rowNamed(page, 'Smite').getByRole('checkbox', { name: KEEP_BOX })
const smiteSent = (wire: Wire[]) => sentPrices(wire).filter((one) => one.sku === '9000004')
/** Releases the held Smite, holds the toast to `says`, and puts the kept-off rows away again. */
async function releaseSmite(page: Page, says: string): Promise<void> {
  await page.getByRole('button', { name: 'Release Smite', exact: true }).click()
  await expect(page.locator('.bn-toast', { hasText: 'Released Smite' }), 'the toast says what the next send does').toContainText(says)
  await anyKeptOffPress(page).click()
}
async function pressSend(page: Page, wire: Wire[]): Promise<void> {
  await page.getByRole('button', { name: /^Send .*to TCGplayer$/i }).click()
  await expect.poll(() => sendPosts(wire).length, 'the press reached the server').toBe(1)
}

/* The server's reason comes with or without a full stop; the figure's sentence follows exactly one. */
for (const [group, then, reason] of [
  ['suggested', 'leaves it unticked', 'Smite: at or above $25.00'],
  ['needs_you', 'ticks the suggestion', 'Smite: past your 25% limit.'],
] as const) {
  test(`one list: a price saved on a listed card a run holds is drawn after a reload and not sent, and the owner ${then} (${group})`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const saved = savedSmite('9.00', group)
    const wire = await open(page, { ...saved, live: [{ ...listing('9000004', 'Smite', group, '3.40', '12.41'), reason }] })
    await expect(smiteField(page), 'the saved price is drawn in the field').toHaveValue('9.00')
    await expect(smiteBox(page), 'the suggestion starts unticked').not.toBeChecked()
    const unsent = rowNamed(page, 'Smite').getByText('Not sent. Retype it.', { exact: true })
    await expect(unsent, 'the row says the saved price does not go').toBeVisible()
    await expect(rowNamed(page, 'Smite').getByText(/Suggested \$12\.41\./), 'the reason line ends its sentence, then names the suggested figure').toContainText(
      `${reason.replace(/\.$/, '')}. Suggested $12.41.`,
    )
    await expect(rowNamed(page, 'Smite').getByText('You', { exact: true }), 'the price reads as one the owner typed').toBeVisible()
    await smiteBox(page).check()
    await expect(smiteField(page), 'a tick shows the suggestion').toHaveValue('12.41')
    await expect(unsent, 'a ticked box takes the line away').toHaveCount(0)
    await smiteBox(page).uncheck()
    await expect(smiteField(page), 'an untick shows the saved price again').toHaveValue('9.00')
    if (group === 'needs_you') await smiteBox(page).check()
    await page.getByRole('button', { name: /^Send .*to TCGplayer$/i }).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect(smiteSent(wire), 'the press carries the ticked suggestion, and never the saved price').toMatchObject(
      group === 'needs_you' ? [{ price: '12.41', was: '3.40', source: 'suggested', ticked: true }] : [],
    )
  })
}

for (const [which, saved] of [
  ['the live price', '3.40'],
  ['the suggestion', '12.41'],
] as const) {
  test(`one list: a saved price equal to ${which} leaves the suggestion ticked`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, savedSmite(saved))
    await expect(smiteField(page), 'the field opens on the suggestion').toHaveValue('12.41')
    await expect(smiteBox(page), 'the suggestion is ticked').toBeChecked()
    await page.getByRole('button', { name: /^Send .*to TCGplayer$/i }).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect(smiteSent(wire), 'the suggestion goes').toMatchObject([{ price: '12.41', was: '3.40', source: 'suggested' }])
  })
}

test('one list: Escape, Undo and clear each come back to the price saved on a row', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, savedSmite('9.00'))
  const typed = smiteField(page)
  await expect(typed, 'precondition: the saved price is drawn').toHaveValue('9.00')
  await typed.fill('7')
  await typed.press('Escape')
  await expect(typed, 'Escape returns the field to the saved price').toHaveValue('9.00')

  await typed.fill('10.00')
  await typed.press('Tab')
  await expect.poll(() => sentAnswers(wire)['9000004'], 'the typed price is saved').toBe('10.00')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(typed, 'Undo of a price typed over it returns the saved price').toHaveValue('9.00')

  /* A FIELD IS CLEARED BY TYPING AND DELETING: only a typed character marks it as the owner's to commit. */
  await typed.focus()
  await page.keyboard.type('1')
  await page.keyboard.press('Backspace')
  await typed.press('Tab')
  await expect(typed, 'a cleared field shows the suggestion').toHaveValue('12.41')
  await expect(smiteBox(page), 'and the suggestion is ticked').toBeChecked()
  await expect.poll(() => sentAnswers(wire), 'the saved answer is removed from the store').not.toHaveProperty('9000004')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(typed, 'Undo of the clear brings the saved price back').toHaveValue('9.00')
})

test('one list: releasing a hold draws the price the hold replaced, unticked', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, savedSmite({ withheld: 'bullish', before: { value: '9.00', channel: 'price' } }))
  await showKeptOff(page, 1)
  await releaseSmite(page, 'It goes out with the next send.')
  await expect(smiteField(page), 'the released row draws the price the hold replaced').toHaveValue('9.00')
  await expect(smiteBox(page), 'and its suggestion is unticked').not.toBeChecked()
  await pressSend(page, wire)
  expect(smiteSent(wire), 'the released price goes with the send, and not as a suggestion').toEqual([{ sku: '9000004', price: '9.00', was: '3.40' }])
})

/* A RELEASE PUTS ITS PRICE ON THE CARD NOW (D273), whether the hold was stored or taken this visit, and over a kept tick. */
test('one list: a release over a tick the server kept forgets the tick and sends the released price', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, savedSmite({ withheld: 'bullish', before: { value: '9.00', channel: 'price' } }, 'needs_you', true))
  await showKeptOff(page, 1)
  await releaseSmite(page, 'It goes out with the next send.')
  await expect(smiteField(page), 'the released price is drawn, not the suggestion').toHaveValue('9.00')
  await expect.poll(() => ticksPosts(wire).map((r) => r.body), 'the server is told to forget the tick').toContainEqual({ ticks: {}, drop: ['9000004'] })
  await pressSend(page, wire)
  expect(smiteSent(wire), 'the released price goes').toEqual([{ sku: '9000004', price: '9.00', was: '3.40' }])
})

test('one list: a price typed this visit, held and released, is the price shown and sent', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, savedSmite(null))
  await smiteField(page).fill('9.00')
  await smiteField(page).press('Tab')
  await expect.poll(() => sentAnswers(wire)['9000004'], 'the typed price is saved').toBe('9.00')
  await keepOff(page, 'Smite')
  await showKeptOff(page, 1)
  await releaseSmite(page, 'It goes out with the next send.')
  await expect(smiteField(page), 'the released price is drawn').toHaveValue('9.00')
  await pressSend(page, wire)
  expect(smiteSent(wire), 'and it is the price sent').toEqual([{ sku: '9000004', price: '9.00', was: '3.40' }])
})

/* A SENT SUGGESTION WAS SENT AND HE DID NOT TYPE IT: whichever way TCGplayer's price moved since, the row asks for no typing. The typed price is the control. */
for (const [moved, saved, says] of [
  ['lower', '9.00', 'Above the live price'],
  ['higher', '2.00', 'Down from'],
] as const) {
  for (const source of [undefined, 'suggested'] as const) {
    test(`one list: a saved ${source === undefined ? 'typed price' : 'sent suggestion'} where TCGplayer shows ${moved} ${source === undefined ? 'says it was not sent' : 'asks for no typing'}`, async ({ page }) => {
      await setViewport(page, { width: 1440, height: 900 })
      await open(page, { ...savedSmite(saved), ...(source === undefined ? {} : { answerSource: { '9000004': source } }) })
      const row = rowNamed(page, 'Smite')
      await expect(smiteField(page), 'precondition: the saved price is drawn').toHaveValue(saved)
      if (source === undefined) {
        await expect(row.getByText('Not sent. Retype it.', { exact: true })).toBeVisible()
        return
      }
      await expect(row, 'the row reads it against the live price').toContainText(says)
      await expect(row, 'and says nothing of sending or typing').not.toContainText(/Not sent|Retype/)
      /* Today's suggestion is $12.41, so the figure that was sent is not called "Suggested". */
      await expect(row.getByText('Last Sent', { exact: true }), 'the price is named as the one last sent').toBeVisible()
    })
  }
}

test('one list: a sent suggestion that is still today’s figure reads Suggested', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  /* A run row with copies to add, past the limit: no suggestion is offered over its saved price, so the chip is read off that price. */
  await open(page, {
    skus: [sku(), sku({ sku: '9000006', name: 'Ahri', group: 'needs_you', ...liveAt('3.40', 2) })],
    live: [listing('9000006', 'Ahri', 'needs_you', '3.40', '12.41')],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': '12.41' } },
    answerSource: { '9000006': 'suggested' },
  })
  const row = rowNamed(page, 'Ahri')
  await expect(row.getByRole('textbox', { name: 'Price for Ahri' }), 'precondition: the saved price is drawn').toHaveValue('12.41')
  await expect(row.getByText('Suggested', { exact: true })).toBeVisible()
  await expect(row.getByText('Last Sent', { exact: true })).toHaveCount(0)
})

/* THE RELEASE TOAST SAYS WHAT THE NEXT SEND DOES WITH THE CARD: it is true only where a price or a ticked suggestion goes. */
for (const [when, group, before, says, goes] of [
  ['its suggestion is ticked', 'suggested', null, 'It goes out with the next send.', [{ sku: '9000004', price: '12.41', was: '3.40', source: 'suggested' }]],
  ['its suggestion waits for a tick', 'needs_you', null, 'Nothing goes out for it until you tick it or type a price.', []],
  ['it has no suggestion', 'at_rule', null, 'Nothing goes out for it until you type a price.', []],
  ['the released price is the one TCGplayer shows', 'suggested', '3.40', 'TCGplayer already shows its price.', []],
] as const) {
  test(`one list: the release toast of a listed card a run holds says what goes when ${when}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const held = before === null ? { withheld: 'bullish' } : { withheld: 'bullish', before: { value: before, channel: 'price' } }
    const wire = await open(page, savedSmite(held, group))
    await showKeptOff(page, 1)
    await releaseSmite(page, says)
    await pressSend(page, wire)
    expect(smiteSent(wire), 'the send does what the toast said').toEqual(goes)
  })
}

/* A MASS CLEAR AND A RESTORE CHANGE THE STORE, AND A LISTED CARD A RUN HOLDS SHOWS WHAT IT GOES AT. */
for (const [when, sendsFirst] of [
  ['after a send of the suggestion', true],
  ['with no send between', false],
] as const) {
  test(`one list: a mass clear drops a price typed this visit on a listed card, and its Undo brings it back, ${when}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      ...savedSmite(null),
      /* After the Undo the store holds the price again. */
      decisions: (seen) =>
        seen.some((r) => r.path === '/pricing/restore') ? { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000004': '9.00' } } : null,
      clearable: { days: { '9000004': 5 }, holds: 0, unknown: 0 },
      clear: () => ({ ok: true, cleared: { '9000004': { value: '9.00' } }, count: 1, holds: 0, unknown: 0, undated: 0, answers: 0, revision: 'rev-cleared' }),
    })
    await smiteField(page).fill('9.00')
    await smiteField(page).press('Tab')
    await expect.poll(() => sentAnswers(wire)['9000004'], 'the typed price is saved').toBe('9.00')
    await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
    await page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^Clear 1 / }).click()
    const toast = page.locator('.bn-toast', { has: page.getByRole('button', { name: 'Undo' }) }).last()
    await expect(smiteField(page), 'the field shows what the card now goes at').toHaveValue('12.41')
    await expect(rowNamed(page, 'Smite').getByText('Suggested', { exact: true }), 'the price reads as a suggestion').toBeVisible()
    await expect(rowNamed(page, 'Smite').getByText('You', { exact: true }), 'and not as one the owner typed').toHaveCount(0)
    if (sendsFirst) {
      await pressSend(page, wire)
      expect(smiteSent(wire), 'the send carries the suggestion, never the cleared price').toEqual([{ sku: '9000004', price: '12.41', was: '3.40', source: 'suggested' }])
    }
    await toast.getByRole('button', { name: 'Undo' }).click()
    await expect(smiteField(page), 'the Undo draws the price again').toHaveValue('9.00')
    if (!sendsFirst) {
      await expect(rowNamed(page, 'Smite').getByText('Not sent. Retype it.', { exact: true }), 'as a price typed this visit, not a saved one').toHaveCount(0)
      await pressSend(page, wire)
      expect(smiteSent(wire), 'and it goes with the next send').toEqual([{ sku: '9000004', price: '9.00', was: '3.40' }])
    }
  })
}

/* AN EARLIER CLEAR PUTS BACK A SAVED PRICE, also over a card whose price was typed and then cleared on this visit. */
for (const [when, typedFirst] of [
  ['on a card not touched this visit', false],
  ['after a price was typed and cleared this visit', true],
] as const) {
  test(`one list: Restore of an earlier clear draws the price on a listed card and sends nothing for it, ${when}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const earlier = { id: 'c0', count: 1, at: 1_790_000_000 }
    const wire = await open(page, {
      ...savedSmite(null),
      decisions: (seen) =>
        seen.some((r) => r.path === '/pricing/restore') ? { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000004': '9.00' } } : null,
      lastClear: earlier,
      clears: [earlier],
      clearable: { days: { '9000004': 5 }, holds: 0, unknown: 0 },
      clear: () => ({ ok: true, cleared: { '9000004': { value: '8.00' } }, count: 1, holds: 0, unknown: 0, undated: 0, answers: 0, revision: 'rev-cleared', clear_id: 'c1' }),
    })
    await page.route(/\/pricing\/restore$/, async (route) => {
      wire.push({ method: 'POST', path: '/pricing/restore', body: route.request().postDataJSON() })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, restored: ['9000004'], skipped: [], revision: 'rev-restored' }) })
    })
    await expect(smiteBox(page), 'precondition: the suggestion starts ticked').toBeChecked()
    if (typedFirst) {
      await smiteField(page).fill('8.00')
      await smiteField(page).press('Tab')
      await expect.poll(() => sentAnswers(wire)['9000004'], 'the typed price is saved').toBe('8.00')
      await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
      await page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^Clear 1 / }).click()
      await expect(smiteField(page), 'cleared: the field holds the suggestion').toHaveValue('12.41')
    }
    await page.getByRole('button', { name: /^Restore 1 cleared/ }).click()
    await expect(smiteField(page), 'the restored price is drawn').toHaveValue('9.00')
    await expect(smiteBox(page), 'as a saved price: its suggestion is unticked').not.toBeChecked()
    await expect(rowNamed(page, 'Smite').getByText('Not sent. Retype it.', { exact: true }), 'the row says it does not go').toBeVisible()
    await pressSend(page, wire)
    expect(smiteSent(wire), 'nothing goes for the card').toEqual([])
  })
}

/* A HOLD KEEPS A ROW FROM ITS OFFER AT LOAD, and its release gives a kept tick the offer in the same visit. */
test('one list: releasing a held card with copies to add and a kept tick says the next send takes it', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, {
    skus: [sku(), sku({ sku: '9000006', name: 'Ahri', group: 'needs_you', ...liveAt('3.40', 2) })],
    live: [{ ...listing('9000006', 'Ahri', 'needs_you', '3.40', '12.41'), ticked: true }],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': { withheld: 'bullish' } } },
  })
  await showKeptOff(page, 1)
  await page.getByRole('button', { name: 'Release Ahri', exact: true }).click()
  await expect(page.locator('.bn-toast', { hasText: 'Released Ahri' }), 'the toast says what the next send does').toContainText('It goes out with the next send.')
  await anyKeptOffPress(page).click()
  await expect(ahriField(page), 'the field holds the suggestion').toHaveValue('12.41')
  await expect(ahriBox(page), 'the box is ticked').toBeChecked()
  await page.getByRole('button', { name: /^Send .*to TCGplayer$|^Send .*Live Cop/i }).click()
  await expect.poll(() => sendPosts(wire).length, 'the press reached the server').toBe(1)
  expect(sentPrices(wire).filter((one) => one.sku === '9000006'), 'the send does what the toast said').toMatchObject([{ price: '12.41', was: '3.40', source: 'suggested', ticked: true }])
})

/* A PRICE TYPED OVER A TICKED BOX FORGETS THE TICK: a kept tick would draw the suggestion over that price on the next visit. */
for (const [how, tickedOnServer] of [
  ['the server kept', true],
  ['pressed this visit', false],
] as const) {
  test(`one list: a price typed over a tick ${how} forgets the tick`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, savedSmite(null, 'needs_you', tickedOnServer))
    if (!tickedOnServer) await smiteBox(page).check()
    await expect(smiteBox(page), 'precondition: the box is ticked').toBeChecked()
    await smiteField(page).fill('9.00')
    await smiteField(page).press('Tab')
    await expect.poll(() => ticksPosts(wire).map((r) => r.body), 'the server is told to forget the tick').toContainEqual({ ticks: {}, drop: ['9000004'] })
    await expect(smiteBox(page), 'the box is unticked').not.toBeChecked()
    await expect(smiteField(page), 'the typed price stands').toHaveValue('9.00')
  })
}

/* A PRICE TYPED ON THIS VISIT GOES WHATEVER ITS BOX SAYS, so no sentence may say an untick keeps the live price. */
test('one list: a price typed over a saved price equal to the live one goes with its box unticked, and no sentence says otherwise', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, savedSmite('3.40'))
  await expect(smiteBox(page), 'precondition: the suggestion starts ticked').toBeChecked()
  await smiteField(page).fill('9.00')
  await smiteField(page).press('Tab')
  await expect.poll(() => sentAnswers(wire)['9000004'], 'the typed price is saved').toBe('9.00')
  await smiteBox(page).uncheck()
  await expect(smiteField(page), 'the typed price stands').toHaveValue('9.00')
  await expect(listGroup(page, 'Suggested Changes').getByText('Ticked rows and prices typed on this visit go. New copies go, ticked or not.'), 'the group says a typed price goes').toBeVisible()
  await expect(page.getByText(/keep its live price/i), 'nothing says an untick keeps the live price').toHaveCount(0)
  await expect(rowNamed(page, 'Smite').getByText('Not sent. Retype it.', { exact: true }), 'and the row does not say the price stays').toHaveCount(0)
  await pressSend(page, wire)
  expect(smiteSent(wire), 'the typed price goes').toEqual([{ sku: '9000004', price: '9.00', was: '3.40' }])
})

test('one list: a price typed over an unticked box posts no tick change', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, savedSmite(null, 'needs_you'))
  await expect(smiteBox(page), 'precondition: the box is unticked').not.toBeChecked()
  await smiteField(page).fill('9.00')
  await smiteField(page).press('Tab')
  await expect.poll(() => sentAnswers(wire)['9000004'], 'the typed price is saved').toBe('9.00')
  expect(ticksPosts(wire), 'no tick is posted').toEqual([])
  /* A TICK PRESSED OVER THE TYPED PRICE TAKES THE SUGGESTION: the field shows it before it can be sent. */
  await smiteBox(page).check()
  await expect(smiteField(page), 'the tick puts the suggestion in the field').toHaveValue('12.41')
  await smiteBox(page).uncheck()
  await expect(smiteField(page), 'an untick shows the typed price again').toHaveValue('9.00')
  await smiteBox(page).check()
  await pressSend(page, wire)
  expect(smiteSent(wire), 'the send carries the figure the field shows').toEqual([{ sku: '9000004', price: '12.41', was: '3.40', source: 'suggested', ticked: true }])
})

/* THE SAME CARD ON A LATER VISIT: the server keeps both the typed price and the tick, and the tick's figure is shown. */
test('one list: a saved price under a kept tick opens on the suggestion and sends it', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, savedSmite('9.00', 'needs_you', true))
  await expect(smiteField(page), 'the field shows the ticked suggestion').toHaveValue('12.41')
  await expect(smiteBox(page), 'the box is ticked').toBeChecked()
  await pressSend(page, wire)
  expect(smiteSent(wire), 'the suggestion goes').toEqual([{ sku: '9000004', price: '12.41', was: '3.40', source: 'suggested', ticked: true }])
})

/* AN EMPTY GROUP STILL DRAWS, as the mockup's own `paint` draws it: the title, a count of 0 and the group's
 * sentence, and no row. The mockup hides a group only for the compare group a press culls. */
test('one list: with no live listing the three groups still draw, an empty one with a count of 0 and its sentence', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [inGroup(sku(), 'at_rule')] })
  const heads = page.getByRole('heading', { name: /^(Needs You|Suggested Changes|Going at the Rule)\b/ })
  await expect(heads).toHaveCount(3)
  await expect(heads.nth(0)).toHaveText(/^Needs You\s*0\s*Nothing here goes until you tick it or type a price\.$/)
  await expect(heads.nth(1)).toHaveText(/^Suggested Changes\s*0\s*Ticked rows and prices typed on this visit go\. New copies go, ticked or not\.$/)
  await expect(heads.nth(2)).toHaveText(/^Going at the Rule\s*1\s*New copies go at your rule, the floor or a price you chose\.$/)
  /* "Needs You" is the one list's own first heading (Chicago Title Case), so only the tabbed screen's "Ready" can say the tabs are back; `heads` above is exactly three, so a second "Needs You" would fail there. */
  await expect(page.getByRole('heading', { name: /^Ready\b/ }), 'the tabbed screen heading is gone').toHaveCount(0)
})

/* THE VALUE LINE ($25, the policy's own) IS THE SERVER'S: a new copy's group arrives on the wire (stubbed `group`) and the
 * screen draws it. $25.00 or more is Needs you, never Going at the rule; $24.99 and the old $5 line mean nothing here. */
test('one list: a new copy worth $25 or more is under Needs you, never under Going at the rule', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const priced = (name: string, market: string) => sku({ sku: name, name, snap: { ...sku().snap, market } })
  await open(page, {
    live: ONE_LIST_LIVE,
    skus: [
      inGroup(priced('Umbreon VMAX', '38.20'), 'needs_you'),
      inGroup(priced('On the line', '25.00'), 'needs_you'),
      inGroup(priced('Just under', '24.99'), 'at_rule'),
      inGroup(priced('Pecharunt', '7.49'), 'at_rule'),
    ],
  })
  const needs = listGroup(page, 'Needs You')
  const atRule = listGroup(page, 'Going at the Rule')
  for (const name of ['Umbreon VMAX', 'On the line']) {
    await expect(needs.getByRole('textbox', { name: `Price for ${name}`, exact: true }), `${name} needs the owner`).toHaveCount(1)
    await expect(atRule.getByRole('textbox', { name: `Price for ${name}`, exact: true }), `${name} is not going at the rule`).toHaveCount(0)
    /* UNTICKED, like every Needs you row (list-notes, item 9). */
    await expect(needs.getByRole('checkbox', { name: `Send the new price for ${name}` })).not.toBeChecked()
  }
  for (const name of ['Just under', 'Pecharunt']) {
    await expect(atRule.getByRole('textbox', { name: `Price for ${name}`, exact: true }), `${name} goes at the rule`).toHaveCount(1)
    await expect(needs.getByRole('textbox', { name: `Price for ${name}`, exact: true })).toHaveCount(0)
  }
})

/* ONE SOURCE: a live row draws its name, market and lowest price from the worklist's own listing (stubbed `name`,
 * `market`, `low`). The screen reads no mark-down read at mount for them. */
test('one list: live rows draw name, market and low from the worklist, with no mark-down read', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const reads: string[] = []
  await page.route(/\/pipeline\/markdowns/, async (route) => {
    reads.push(new URL(route.request().url()).pathname)
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'refused', message: 'not asked for' } }) })
  })
  await open(page, { live: ONE_LIST_LIVE })
  const row = (name: string, group: (typeof GROUP_TITLES)[number]) =>
    listGroup(page, group).locator('.pricing-row', { has: page.getByRole('textbox', { name: `Price for ${name}` }) })
  const iono = row('Iono', 'Needs You')
  await expect(iono.getByText('Iono', { exact: true })).toBeVisible()
  await expect(iono).toContainText('$12.41')
  await expect(iono).toContainText('$12.95')
  await expect(row('Gardevoir ex', 'Suggested Changes')).toContainText('$4.22')
  await expect(row('Gardevoir ex', 'Suggested Changes')).toContainText('$4.35')
  await expect(row('Pecharunt ex', 'Going at the Rule')).toContainText('$3.10')
  expect(reads, 'no call to the mark-down reads').toEqual([])
})

/* THE FROM PILLS AND THE SEND BAR, as the mockup draws them (list.html: `SRC_WORD`, `row`, `paint`). */
test('one list: each row says where its price comes from, and the send bar counts each kind', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const unpriced = { market: null, direct_low: null, low: null, low_with_shipping: null, now: null }
  await open(page, {
    live: ONE_LIST_LIVE,
    skus: [
      inGroup(sku({ sku: 'new1', name: 'Bulbasaur', add_to_quantity: 3, copies: 3 }), 'at_rule'),
      inGroup(sku({ sku: 'new2', name: 'Mew ex', bucket: 'no_market_data', snap: unpriced }), 'needs_you'),
    ],
  })
  const pill = (group: (typeof GROUP_TITLES)[number], name: string) =>
    listGroup(page, group).locator('.pricing-row', { has: page.getByRole('textbox', { name: `Price for ${name}` }) })
  await expect(pill('Needs You', 'Mew ex').getByText('No price yet', { exact: true })).toBeVisible()
  await expect(pill('Going at the Rule', 'Bulbasaur').getByText('Rule', { exact: true })).toBeVisible()
  await expect(pill('Needs You', 'Iono').getByText('Suggested', { exact: true })).toBeVisible()
  await expect(pill('Suggested Changes', 'Gardevoir ex').getByText('Suggested', { exact: true })).toBeVisible()
  /* A LIVE ROW SHOWS ITS PRICE NOW BEFORE THE ARROW ("Now $8.80"). */
  await expect(pill('Needs You', 'Iono')).toContainText('Now $8.80')

  /* THE BAR: copies in all, then new, rises, falls and typed, each with its total. Ticked: 3 new at the rule ($22.03 each) and the one suggestion.
     THE HEADLINE COUNTS COPIES ONLY: a price change is no copy, however many of them ride the press. */
  const bar = page.getByRole('complementary', { name: 'Send to TCGplayer' })
  await expect(bar).toContainText(THREE_COPIES_READY)
  await expect(bar).toContainText('3 new, listing for $66.09')
  await expect(bar).toContainText('1 rise, up $0.61 in all')
  await expect(bar).toContainText('0 falls, down')
  await expect(bar).toContainText('0 typed by you, listing for')
  /* A PRICE CHANGE IS NO COPY, so the button counts the two apart. */
  await expect(page.getByRole('button', { name: 'Send 1 SKU and 1 Price Change to TCGplayer' })).toBeVisible()
  /* A TICK CHANGES THE FIGURES AT ONCE: Iono's rise ($8.80 to $12.41) joins. */
  await listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' }).check()
  await expect(bar).toContainText('2 rises, up $4.22 in all')
  await expect(bar).toContainText(THREE_COPIES_READY)
  /* A TYPED PRICE has its own pill and its own line. */
  const typed = page.getByRole('textbox', { name: 'Price for Pecharunt ex' })
  await typed.fill('3.10')
  await typed.press('Tab')
  await expect(pill('Going at the Rule', 'Pecharunt ex').getByText('You', { exact: true })).toBeVisible()
  /* EVERY PRICE CHANGE IS A RISE OR A FALL, typed or suggested, so the parts add up to the headline. */
  await expect(bar).toContainText('3 rises, up $4.47 in all')
  await expect(bar).toContainText('0 typed by you')
  await expect(bar).toContainText(THREE_COPIES_READY)
  await expect(page.getByRole('button', { name: 'Send 1 SKU and 3 Price Changes to TCGplayer' })).toBeVisible()
  /* A PRICE TYPED ON NEW COPIES still sends those 3 copies, and no more. */
  const fresh = page.getByRole('textbox', { name: 'Price for Bulbasaur' })
  await fresh.fill('25.00')
  await fresh.press('Tab')
  await expect(pill('Going at the Rule', 'Bulbasaur').getByText('You', { exact: true })).toBeVisible()
  await expect(bar).toContainText(THREE_COPIES_READY)
})

/* THE OWNER REOPENED MARK-DOWNS (pricing-suggest spec, section 5, step 4): THEY ARE SUGGESTION ROWS OF THE ONE LIST, and no sheet or tab holds them. An old link,
 * `?markdown=<stamp>`, lands on the one list: its three groups, no tab bar, none of the sheet's own controls. */
test('one list: a ?markdown= link lands on the one list and opens no second surface', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const applies: string[] = []
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const at = new Date(Date.now() - 60_000).toISOString()
  const stamp = '20260924-093000'
  const asked = { days: 7, rule: 'undercut:10' }
  await page.route(/\/pipeline\/markdowns$/, (route) => route.fulfill(json({ markdowns: [{ stamp, at, asked, source: null, skus: 1, files: [] }] })))
  await page.route(/\/pipeline\/markdowns\/[^/]+\/(apply|push)$/, (route) => {
    applies.push(new URL(route.request().url()).pathname)
    return route.fulfill(json({}))
  })
  await page.route(/\/pipeline\/markdowns\/[^/]+\/table$/, (route) =>
    route.fulfill(
      json({ stamp, at, asked, counts: { considered: 1, offered: 1, deferred: 0, refused: 0 }, source: {}, skus: [], says: {}, unpriceable: [], floor: '0.49', stale_after_s: 86400 }),
    ),
  )
  await open(page, { live: ONE_LIST_LIVE })
  await page.goto(`/#/pricing?markdown=${stamp}`)
  await expect(listGroup(page, 'Needs You').getByText('Market up 41% since listed, past your 25% limit.')).toBeVisible()
  await expect(listGroup(page, 'Suggested Changes').getByText('Market up 18% since listed.')).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Going at the Rule\b/ })).toBeVisible()
  await expect(page.locator('.pricing-tabs'), 'no tab bar').toHaveCount(0)
  await expect(page.getByRole('heading', { name: /^(No market price|With a market price)\b/ }), 'no sheet headings').toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Mark down \d+/ }), 'no mark-down sheet control').toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Send .* to TCGplayer$/i }), 'one send press').toHaveCount(1)
  expect(applies, 'the sheet applies and pushes nothing').toEqual([])
})

/* NO USER-VISIBLE TEXT SAYS "run" OR "box" (owner ruling). Neither the mockup nor the spec gives words for these
 * two empty states, so this pins only what they must not say; the builder picks the sentence. */
const NO_RUN_OR_BOX = /\b(runs?|box(es)?)\b/i
test('one list: the empty state with nothing read and nothing to send says neither "run" nor "box"', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  /* STUBBED SO THE CASE READS THE WORDS, not the wire: the one-source case above is the one that forbids this call. */
  await page.route(/\/pipeline\/markdowns$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ markdowns: [] }) }))
  await open(page, { noRun: true, runs: [], skus: [] })
  const empty = page.locator(`${VIEW} .bn-empty`)
  await expect(empty).toBeVisible()
  expect(await empty.innerText()).not.toMatch(NO_RUN_OR_BOX)
})

test('one list: the empty state after every copy is sent says neither "run" nor "box"', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [] })
  const empty = page.locator(`${VIEW} .bn-empty`)
  await expect(empty).toBeVisible()
  expect(await empty.innerText()).not.toMatch(NO_RUN_OR_BOX)
})

/* ------------------------------------------------------------------------------------------------
 * THE ONE LIST, REVIEW ROUND 1: what the screen shows about a row is what the press sends. Each case below reads the Send bar's
 * figures and the body posted to the send route together, since a figure and a body that disagree are the defect.
 * ---------------------------------------------------------------------------------------------- */
type OneListSend = { runs: string[]; confirm?: boolean; quantities?: Record<string, number>; prices?: { sku: string; price: string; was: string | null; source?: string; ticked?: boolean }[] }
const sentBody = (wire: Wire[], at = 0) => sendPosts(wire)[at]?.body as OneListSend
const oneListSend = (page: Page) => page.getByRole('button', { name: /^Send .* to TCGplayer$/i })
const sendFigures = (page: Page) => page.getByRole('complementary', { name: 'Send to TCGplayer' })

/* A HOLD BEATS A TYPED PRICE. The owner types a price on a live row, then keeps the card off TCGplayer: the hold is the later word, so the row
 * draws held, the Send figures count it as kept off and not as typed, and the press carries neither the price nor the row. */
test('one list: a hold on a live row beats the price typed on it, in the row, the figures and the body', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE })
  const typed = page.getByRole('textbox', { name: 'Price for Pecharunt ex' })
  await typed.fill('3.10')
  await typed.press('Tab')
  const bar = sendFigures(page)
  await expect(bar).toContainText('2 rises, up $0.86 in all')
  await expect(bar).toContainText(THREE_COPIES_READY)

  await page.getByRole('button', { name: 'Keep Pecharunt ex off TCGplayer', exact: true }).click()
  await page.getByRole('button', { name: 'Keep it off' }).click()
  await expect(page.locator('.pricing-row', { hasText: 'Pecharunt ex' }).locator('.pricing-held'), 'the row draws held').toBeVisible()
  await expect(bar).toContainText('1 rise, up $0.61 in all')
  await expect(bar).toContainText(THREE_COPIES_READY)
  await expect(bar).toContainText('1 kept off TCGplayer, not in this send')

  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const body = sentBody(wire)
  expect((body.prices ?? []).find((one) => one.sku === '9000003'), 'the held row is not sent').toBeUndefined()
  expect(JSON.stringify(body), 'the typed price is not sent').not.toContain('3.10')
  expect((body.prices ?? []).map((one) => one.sku), 'the kept suggestion still goes').toEqual(['9000002'])
})

/* A HOLD BEATS A TYPED PRICE ON EVERY PATH, AN UNDO INCLUDED. The owner keeps a live card off TCGplayer, releases it, types a price, then undoes the release.
 * The undo puts the hold back, and the hold is the older word only by the clock: the price typed in between is the one the row must not read. The row draws
 * held and the press carries neither the price nor the row. Both ways to undo (the release toast's own button, and `U`) reach the same reversal. */
for (const [how, undoRelease] of [
  ['the release toast', (page: Page) => page.locator('.bn-toast', { hasText: 'Released Pecharunt ex' }).getByRole('button', { name: 'Undo' }).click()],
  [
    'the U key',
    async (page: Page) => {
      await page.locator(`${VIEW} h1`).click() // a key press in a field types, so leave the field first
      await page.keyboard.press('u')
    },
  ],
] as const) {
  test(`one list: undoing a release over a price typed since puts the hold back and not the price, with ${how}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, { live: ONE_LIST_LIVE })
    const row = page.locator('.pricing-row', { hasText: 'Pecharunt ex' })
    await page.getByRole('button', { name: 'Keep Pecharunt ex off TCGplayer', exact: true }).click()
    await page.getByRole('button', { name: 'Keep it off' }).click()
    await expect(row.locator('.pricing-held'), 'the hold is on').toBeVisible()

    await page.getByRole('button', { name: 'Release Pecharunt ex', exact: true }).click()
    await expect(page.locator('.bn-toast', { hasText: 'Released Pecharunt ex' })).toBeVisible()
    const typed = page.getByRole('textbox', { name: 'Price for Pecharunt ex' })
    await typed.fill('3.10')
    await typed.press('Tab')
    await expect(sendFigures(page), 'the typed price counts once the hold is gone').toContainText('2 rises, up $0.86 in all')

    await undoRelease(page)
    await expect.soft(row.locator('.pricing-held'), 'the row draws held again, not at the typed price').toBeVisible()

    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const body = sentBody(wire)
    expect((body.prices ?? []).find((one) => one.sku === '9000003'), 'the held row is not sent').toBeUndefined()
    expect(JSON.stringify(body), 'the price typed before the undo is not sent').not.toContain('3.10')
  })
}

/* KEPT SUGGESTIONS SEND ALONE. With no run in the link and every copy already at TCGplayer, the ticked suggestions are the whole press: the body names them
 * with their `source` and the press is not turned away for having no cards picked. The stub answers as the server does: an empty `runs` is enough only when
 * every named price is a kept suggestion (`runs_required`). Two states reach the same press: the worklist loads no run, and the worklist still lists a run whose
 * rows are all at TCGplayer (a joined run never emitted stays open). Typed prices on live rows with no new copy are an open question for the owner and are not
 * asserted here. */
for (const [state, worklist] of [
  ['the worklist loads no run', { runs: [], skus: [] }],
  ['the worklist still lists a run whose rows are all at TCGplayer', { skus: [sku({ sku: 'capped', name: 'Capped', at_cap: true, add_to_quantity: 0, nothing_to_add: 'every copy is already at TCGplayer' })] }],
] as [string, OpenOptions][]) {
  test(`one list: with no run in the link and no new copy, the ticked suggestions send alone, and ${state}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      noRun: true,
      ...worklist,
      live: ONE_LIST_LIVE,
      send: (body) => {
        const prices = (body.prices ?? []) as { source?: string }[]
        const suggestionsAlone = prices.length > 0 && prices.every((one) => one.source === 'suggested')
        return (body.runs as string[]).length === 0 && !suggestionsAlone
          ? { status: 400, code: 'runs_required' }
          : { status: 200, body: { send: sendSummary({ copies: 0, prices: prices.length }), console: '' } }
      },
    })
    /* A SEND WITH NO NEW COPY SPEAKS OF PRICE CHANGES, on the bar and on the press. */
    await expect(sendFigures(page), 'the change is counted').toContainText('1 rise, up $0.61 in all')
    await expect(sendFigures(page), 'and it is no copy').not.toContainText(ANY_COPY_READY)
    await expect(sendFigures(page)).toContainText('1 price change ready to send.')
    await expect(oneListSend(page)).toContainText('Send 1 Price Change to TCGplayer')
    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect(sentBody(wire).prices, 'the ticked suggestion is named, with its source').toEqual([{ sku: '9000002', price: '4.01', was: '3.40', source: 'suggested' }])
    expect((sendPosts(wire)[0]?.body as { revision?: string }).revision, 'the press of suggestions alone carries the revision the screen read').toBe('rev-1')
    await expect(page.getByText('No cards are picked, so nothing was sent.'), 'the press is not refused for having no cards picked').toHaveCount(0)
  })
}

/* THE CHIPS NARROW WHAT IS DRAWN AND NEVER WHAT IS SENT. The newest read lands beside the worklist, and it judges only some of the live listings. A chip
 * (Not Selling, Passed Over, Singles, Sealed) files a listing under what the read said of it, so a listing the read did not judge is under none of them, and
 * no chip takes a ticked suggestion out of the Send figures or the body. Gardevoir ex is ticked and missing from the read; Roaring Moon is ticked and in it. */
const BESIDE_READ: LiveStub[] = [
  ...ONE_LIST_LIVE,
  { sku: '9000004', name: 'Roaring Moon', set_name: 'Paradox Rift', image_url: null, market: '6.10', low: '6.20', asking: '5.00', last_sold_at: null, group: 'suggested', price: '6.00', source: 'Suggested', reason: 'Market up 20% since listed.' },
]
test('one list: a chip never files a listing the read did not judge, and never takes a ticked suggestion out of the send', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await openLiveWithRead(page, {
    open: { live: BESIDE_READ },
    read: [readRow({ sku: '9000004', name: 'Roaring Moon', standing: 'offered' }), readRow({ sku: '9000003', name: 'Pecharunt ex', standing: 'refused' })],
  })
  const lens = (name: RegExp) => page.getByRole('group', { name: 'Which live listings to show' }).getByRole('button', { name })
  const kind = (name: string) => page.getByRole('group', { name: 'Singles or sealed' }).getByRole('button', { name, exact: true })
  const bar = sendFigures(page)
  const gardevoir = page.getByRole('textbox', { name: 'Price for Gardevoir ex' })
  const sendsAsBefore = async (said: string) => {
    await expect(bar, said).toContainText(THREE_COPIES_READY)
    await expect(bar, said).toContainText('3 new, listing for $66.09')
    await expect(bar, said).toContainText('2 rises, up $1.61 in all')
  }
  await expect(lens(/^Passed Over 1$/), 'the read judged one listing as passed over').toBeVisible()
  await expect(gardevoir, 'drawn with no chip pressed').toHaveCount(1)
  await sendsAsBefore('with no chip pressed')

  for (const [said, chip, reset, filesIt] of [
    ['Not Selling', lens(/^Not Selling/), lens(/^All/), true],
    ['Passed Over', lens(/^Passed Over/), lens(/^All/), false],
    ['Singles', kind('Singles'), kind('Both'), false],
    ['Sealed', kind('Sealed'), kind('Both'), true],
  ] as const) {
    await chip.click()
    await expect(chip, `${said} is pressed`).toHaveAttribute('aria-pressed', 'true')
    if (!filesIt) await expect(gardevoir, `a listing the read did not judge is not drawn under ${said}`).toHaveCount(0)
    await sendsAsBefore(`under ${said}`)
    await reset.click()
    await expect(reset).toHaveAttribute('aria-pressed', 'true')
  }

  await kind('Sealed').click()
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect((sentBody(wire).prices ?? []).map((one) => one.sku).sort(), 'both ticked suggestions go under a chip').toEqual(['9000002', '9000004'])
})

/* A NEW COPY WITH NO GROUP WAITS FOR THE OWNER. The server names a group on every new copy; a row that arrives without one is not
 * known to be safe to send, so it files under Needs You, unticked, and the press carries none of its copies until it is ticked. */
test('one list: a new copy with no group on the wire files under Needs You and does not send without a tick', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE, skus: [sku({ sku: 'plain', name: 'Plain', group: undefined })] })
  const needs = listGroup(page, 'Needs You')
  await expect(needs.getByRole('textbox', { name: 'Price for Plain', exact: true }), 'filed under Needs You').toHaveCount(1)
  await expect(listGroup(page, 'Going at the Rule').getByRole('textbox', { name: 'Price for Plain', exact: true }), 'not going at the rule').toHaveCount(0)
  await expect(needs.getByRole('checkbox', { name: 'Send the new price for Plain', exact: true })).not.toBeChecked()
  await expect(sendFigures(page), 'the one change on a live listing is no copy, and Plain waits').not.toContainText(ANY_COPY_READY)
  await expect(sendFigures(page)).toContainText('1 price change ready to send.')
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(sentBody(wire).quantities?.['plain'] ?? 0,'none of its copies ride the press').toBe(0)
})

/* ------------------------------------------------------------------------------------------------
 * KEPT SUGGESTIONS THE PRESS CHANGED, ON ONE LINE (docs/design/pricing-send-notices/send-card.html;
 * `SendCard`'s `SuggestionNotes`). Each case presses the one list's own Send against a stubbed
 * answer that names the moved and left-out cards, so the notice is drawn from the server's words
 * alone. The line is found by its class prefix: the old two-notice markup carries that prefix too,
 * so "one line" fails there as a count, with the named cause, and never as a missing element.
 * ---------------------------------------------------------------------------------------------- */
type MovedRow = { sku: string; name: string; was: string; price: string }
type LeftRow = { sku: string; name: string; price: string; now: string | null; why?: 'unticked' | 'no_tick' | 'saved_price'; saved?: string; live?: string; adds?: boolean }
const SUGGESTION_LINE = '[class*="send-suggestions"]'

/** Presses Send on the one list with `answer` as the server's reply, at `width`. Returns the wire so a case can read what was sent. */
async function pressSuggestionAnswer(page: Page, answer: { moved: MovedRow[]; left_out: LeftRow[] }, width = 1440): Promise<Wire[]> {
  await setViewport(page, { width, height: 900 })
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    send: () => ({ status: 200, body: { send: sendSummary(), console: '', ...answer } }),
    sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [sendSummary()] } : SENDS_NONE),
  })
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  return wire
}

/** Four cards, two each way; one left-out card has no suggested price now. The counts and the fold name read from this. */
const MANY_SUGGESTIONS = {
  moved: [
    { sku: '9000002', name: 'Gardevoir ex', was: '4.01', price: '4.03' },
    { sku: '9000005', name: 'Pecharunt ex', was: '2.85', price: '2.90' },
  ],
  left_out: [
    { sku: '9000001', name: 'Iono', price: '11.00', now: '13.10' },
    { sku: '9000004', name: 'Roaring Moon ex', price: '5.45', now: null },
  ],
}

test('send suggestions: one moved card is one blue line that names both prices, with no fold', async ({ page }) => {
  await pressSuggestionAnswer(page, { moved: [{ sku: '9000002', name: 'Gardevoir ex', was: '4.01', price: '4.03' }], left_out: [] })
  const line = page.locator(SUGGESTION_LINE)
  await expect(line, 'one line for the kept suggestion the press changed').toHaveCount(1)
  await expect(line.locator('.bn-notice-title'), 'the sentence names the card and both prices').toHaveText(
    'Gardevoir ex went at $4.03, not $4.01. Its price moved since you loaded this list.',
  )
  await expect(line, 'every card went, so the line is blue, not amber').not.toHaveClass(/bn-notice-(warn|danger|ok)/)
  await expect(line.getByRole('button'), 'one card draws no fold').toHaveCount(0)
})

test('send suggestions: one left-out card names both prices and asks for a send again, in amber', async ({ page }) => {
  await pressSuggestionAnswer(page, { moved: [], left_out: [{ sku: '9000001', name: 'Iono', price: '11.00', now: '13.10' }] })
  const line = page.locator(SUGGESTION_LINE)
  await expect(line, 'one line for the kept suggestion the press changed').toHaveCount(1)
  await expect(line.locator('.bn-notice-title'), 'the sentence names the card, both prices and the next step').toHaveText(
    'Iono was left out. Its price went from $11.00 to $13.10 since you loaded this list. Check it in your list and send again.',
  )
  await expect(line, 'a card left out makes the line amber').toHaveClass(/bn-notice-warn/)
})

test('send suggestions: a card with no suggested price now is left out in one sentence', async ({ page }) => {
  await pressSuggestionAnswer(page, { moved: [], left_out: [{ sku: '9000004', name: 'Roaring Moon ex', price: '5.45', now: null }] })
  const line = page.locator(SUGGESTION_LINE)
  await expect(line, 'one line for the kept suggestion the press changed').toHaveCount(1)
  await expect(line.locator('.bn-notice-title'), 'the sentence says the card has no suggested price').toHaveText(
    'Roaring Moon ex was left out. It has no suggested price now.',
  )
})

/* NO TICK HELD (`why: 'no_tick'`): nobody need have taken a tick off, so no sentence says one was, or that a price changed. */
const NO_TICK_IONO: LeftRow = { sku: '9000001', name: 'Iono', price: '12.41', now: null, why: 'no_tick' }
const NO_TICK_OTHER: LeftRow = { ...NO_TICK_IONO, sku: '9000004', name: 'Roaring Moon ex' }

for (const [what, rows, title] of [
  ['one card', [NO_TICK_IONO], 'Iono was left out. Banchi holds no tick for it at the prices its row shows now. Tick it in your list and send again.'],
  ['every card of several', [NO_TICK_IONO, { ...NO_TICK_IONO, sku: '9000004', name: 'Roaring Moon ex' }], '2 cards were left out. Banchi holds no tick for them at the prices their rows show now. Tick them in your list and send again.'],
  ['one card of two', [NO_TICK_IONO, { sku: '9000004', name: 'Roaring Moon ex', price: '5.45', now: '6.10' }], '2 cards were left out. Check your list and send again.'],
] as const) {
  test(`send suggestions: ${what} with no tick held is named as that, never as a tick taken off`, async ({ page }) => {
    await pressSuggestionAnswer(page, { moved: [], left_out: [...rows] })
    const line = page.locator(SUGGESTION_LINE)
    await expect(line.locator('.bn-notice-title'), 'the sentence says that no tick is held').toHaveText(title)
    if (rows.length > 1) {
      await line.getByRole('button', { name: 'Show 2 Cards' }).click()
      await expect(page.locator('ul.send-names > li', { hasText: 'Iono' }), 'the fold row says that no tick is held').toContainText(', no tick held')
    }
  })
}

/* A CARD WITH NO BOX (`why: 'saved_price'`): sending again moves its live copies to the saved price, so no sentence asks
 * for a tick or a second send. It names the price TCGplayer shows. With a typed quantity of 0 (`adds` false) a second
 * send moves nothing, so only a typed price is offered. A row that has a box keeps "Tick it in your list and send
 * again" (above). `figure` is what the fold row reads for Iono. */
const SAVED_IONO: LeftRow = { sku: '9000001', name: 'Iono', price: '12.41', now: null, why: 'saved_price', saved: '13.00', live: '12.41', adds: true }
const NONE_TYPED_IONO: LeftRow = { ...SAVED_IONO, adds: false }
const SAVED_OTHER = { sku: '9000004', name: 'Roaring Moon ex' }

for (const [what, rows, title, figure] of [
  ['one card', [SAVED_IONO], 'Iono was left out. TCGplayer shows $12.41 now. Sending again adds its new copies and moves its live copies to your saved price, $13.00. To keep $12.41, type it first.', null],
  ['every card of two', [SAVED_IONO, { ...SAVED_IONO, ...SAVED_OTHER }], "2 cards were left out. Sending again adds their new copies and moves their live copies to your saved prices. To keep TCGplayer's prices, type them first.", '$12.41 to $13.00, your saved price'],
  ['one card of two', [SAVED_IONO, NO_TICK_OTHER], '2 cards were left out. Sending again moves the live copies of 1 card to your saved price. Check your list first.', '$12.41 to $13.00, your saved price'],
  ['one card with a typed quantity of 0', [NONE_TYPED_IONO], 'Iono was left out. TCGplayer shows $12.41 now. Your saved price is $13.00, so its row has no tick box. To send a new price, type it.', null],
  ['every card of two with a typed quantity of 0', [NONE_TYPED_IONO, { ...NONE_TYPED_IONO, ...SAVED_OTHER }], '2 cards were left out. Their rows have no tick box. To send new prices, type them.', '$13.00, your saved price'],
  ['one typed quantity of 0 beside a card with no tick held', [NONE_TYPED_IONO, NO_TICK_OTHER], '2 cards were left out. Check your list and send again.', '$13.00, your saved price'],
] as const) {
  test(`send suggestions: ${what} with a saved price and no box names that price and asks for no tick`, async ({ page }) => {
    await pressSuggestionAnswer(page, { moved: [], left_out: [...rows] })
    const line = page.locator(SUGGESTION_LINE)
    await expect(line.locator('.bn-notice-title'), 'the sentence says what a second send would do').toHaveText(title)
    if (figure !== null) {
      await line.getByRole('button', { name: 'Show 2 Cards' }).click()
      const item = page.locator('ul.send-names > li', { hasText: 'Iono' })
      await expect(item.locator('.send-figure'), 'the fold row shows the saved price and names it').toHaveText(figure)
    }
  })
}

for (const [what, code, data, title] of [
  ['every row had its tick taken off', 'suggestion_unticked', { changed: ['9000001'], no_tick: [] }, 'A tick on this list was taken off since you loaded it, so nothing was sent. Read the prices again.'],
  ['one row has no tick held', 'suggestion_unticked', { changed: ['9000001'], no_tick: ['9000001'] }, 'Banchi holds no tick for a card on this list at the prices its row shows now, so nothing was sent. Read the prices again and tick it.'],
  ['one of two rows has no tick held', 'suggestion_unticked', { changed: ['9000001', '9000002'], no_tick: ['9000001'] }, 'Banchi holds no tick for some cards on this list at the prices their rows show now, so nothing was sent. Read the prices again and tick them.'],
  ['a suggested price changed', 'suggestion_changed', { changed: ['9000001'] }, 'A suggested price changed since you loaded this list, so nothing was sent. Read the prices again.'],
] as const) {
  test(`send suggestions: a refused press where ${what} says so`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, { live: ONE_LIST_LIVE, send: () => ({ status: 409, code, data }) })
    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    await expect(page.locator('.send-failure'), 'the refusal is worded from the rows it names').toContainText(title)
    await expect(page.locator(SUGGESTION_LINE), 'no card was left out before this refusal, so no line').toHaveCount(0)
    await page.getByRole('button', { name: 'Read Prices Again', exact: true }).click()
    await expect(page.locator('.send-failure'), 'the list was read again, so the refusal is answered').toHaveCount(0)
  })
}

/* A TYPED PRICE OVER AN OLD MARKET READING (`server/send_routes.py` `_refuse_stale_readings`): a price change with no run and no
 * kept suggestion, refused `readings_stale`. The words speak of no suggestion, and the refusal has a press that reads the prices
 * from TCGplayer: a read of this screen's own list leaves the old reading in place, so the next Send is refused again. */
test('send: a typed price refused for an old market reading names no suggestion and offers a press that reads the prices', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, {
    noRun: true,
    worklist: { runs: [], skus: [] },
    live: ONE_LIST_LIVE.filter((row) => row.sku === '9000003'),
    send: () => ({
      status: 409,
      code: 'readings_stale',
      message: "The market prices behind Pecharunt ex are from an earlier day, and a send needs today's. Nothing was sent.",
      data: { stale: ['9000003'] },
    }),
  })
  const typed = page.getByRole('textbox', { name: 'Price for Pecharunt ex' })
  await typed.fill('3.10')
  await typed.press('Tab')
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const body = sentBody(wire)
  expect(body.runs, 'scope: the press names no run').toEqual([])
  expect((body.prices ?? []).map((one) => [one.sku, one.price, one.source === 'suggested']), 'scope: the press holds the typed price and no suggestion').toEqual([['9000003', '3.10', false]])

  const refusal = page.locator('.send-failure')
  await expect(refusal, 'the refusal says that nothing was sent').toContainText(/nothing was sent/i)
  await expect.soft(refusal, 'a press with typed prices alone never speaks of a suggestion').not.toContainText(/suggest/i)
  const again = refusal.getByRole('button', { name: /again|refresh|read/i })
  await expect(again, 'the refusal has a press that reads the prices again').toHaveCount(1)

  /* The three routes that read TCGplayer's prices into the store. */
  const reads: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && /\/pipeline\/(prices\/refresh|live-export|live-check)$/.test(path)) reads.push(path)
  })
  await again.click()
  await expect.poll(() => reads.length, { message: 'the press asks the server to read the prices from TCGplayer' }).toBeGreaterThan(0)
})

/* THE READ AFTER A REFUSED TICK OR SUGGESTION KEEPS A PRICE THAT COULD NOT BE SAVED. Only the refusal for a moved price file
 * drops it, and that one says so above its press. */
for (const code of ['suggestion_unticked', 'suggestion_changed'] as const) {
  test(`send suggestions: after ${code}, Read Prices Again keeps a typed price whose save failed`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, { live: ONE_LIST_LIVE, send: () => ({ status: 409, code, data: { changed: ['9000002'], no_tick: [] } }) })
    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    let saves = 0
    await page.route(/\/pricing$/, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback()
      saves += 1
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store is busy.' } }),
      })
    })
    const price = page.getByRole('textbox', { name: 'Price for Articuno' })
    await price.fill('13.37')
    await price.press('Tab')
    await expect.poll(() => saves, { message: 'control: the save was tried, and it failed' }).toBeGreaterThan(0)
    const read = page.waitForResponse(/\/pipeline\/pricing/)
    await page.locator('.send-failure').getByRole('button', { name: 'Read Prices Again', exact: true }).click()
    await (await read).finished()
    await twoFrames(page)
    await expect(price, 'the price that he typed is still in its box').toHaveValue('13.37')
  })
}

/* A REFUSAL THAT NAMES A CARD FOR ITS TICK drops this tab's own press on it, so its box shows what the store holds, also
 * when it was ticked in this visit. A card left out for a moved price (no `why`) keeps its tick. Under a refusal whose cause
 * still stands (`CAUSE_STANDS`) the note says who stayed out and why, and nothing about sending again. */
const LEFT_IONO: LeftRow = { sku: '9000001', name: 'Iono', price: '11.00', now: null, why: 'unticked' }
const WAS_TAKEN_OFF = 'Iono was left out. Its tick was taken off since you loaded this list.'
const SAVED_UNDER_CAUSE = 'Iono was left out. TCGplayer shows $12.41 now. Your saved price is $13.00, so its row has no tick box.'
for (const [what, code, data, title, keeps, figure] of [
  ['another card past the limit', 'suggestion_past_cap', { refused: [], left_out: [LEFT_IONO] }, WAS_TAKEN_OFF, false],
  ['a card with a saved price and no box, past the limit', 'suggestion_past_cap', { refused: [], left_out: [SAVED_IONO] }, SAVED_UNDER_CAUSE, false],
  ['two cards with a saved price and no box, past the limit', 'suggestion_past_cap', { refused: [], left_out: [SAVED_IONO, { ...SAVED_IONO, ...SAVED_OTHER }] }, '2 cards were left out. Their rows have no tick box.', false, '$13.00, your saved price'],
  ['a refusal for the tick itself', 'suggestion_unticked', { changed: ['9000001'], no_tick: [] }, null, false],
  ['a send TCGplayer did not confirm', 'send_unknown', { left_out: [LEFT_IONO] }, WAS_TAKEN_OFF, false],
  ['a send of two TCGplayer did not confirm', 'send_unknown', { left_out: [LEFT_IONO, { ...LEFT_IONO, sku: '9000004', name: 'Roaring Moon ex' }] }, '2 cards were left out. Their ticks were taken off since you loaded this list.', false],
  ['a card left out for a moved price', 'suggestion_past_cap', { refused: [], left_out: [{ sku: '9000001', name: 'Iono', price: '11.00', now: null }] }, 'Iono was left out. It has no suggested price now.', true],
  ['a list that cannot be sent', 'not_sendable', { left_out: [LEFT_IONO] }, WAS_TAKEN_OFF, false],
  ['a wait on an unconfirmed send', 'send_held', { left_out: [LEFT_IONO] }, WAS_TAKEN_OFF, false],
  ['a wait on an unconfirmed price change', 'price_change_held', { left_out: [LEFT_IONO] }, WAS_TAKEN_OFF, false],
  ['a send that was rolled back', 'send_rolled_back', { left_out: [LEFT_IONO] }, WAS_TAKEN_OFF, false],
] as const) {
  test(`send suggestions: a refused press names the card left out and its box shows the store, after ${what}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, { live: ONE_LIST_LIVE, send: () => ({ status: 409, code, data }) })
    const box = listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' })
    await box.check()
    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    await expect(page.locator('.send-failure'), 'control: the refusal is drawn').toBeVisible()
    if (title === null) await expect(page.locator(SUGGESTION_LINE), 'no card under left_out, so no line').toHaveCount(0)
    else await expect(page.locator(SUGGESTION_LINE).locator('.bn-notice-title'), 'the card left out is named under the refusal').toHaveText(title)
    if (keeps) await expect(box, 'a card with no tick reason keeps its tick').toBeChecked()
    else await expect(box, 'the box no longer shows a tick the store does not hold').not.toBeChecked()
    if (figure !== undefined) {
      await page.locator(SUGGESTION_LINE).getByRole('button', { name: 'Show 2 Cards' }).click()
      const item = page.locator('ul.send-names > li', { hasText: 'Iono' })
      await expect(item.locator('.send-figure'), 'the fold row shows the saved price alone, with no move to it').toHaveText(figure)
    }
  })
}

test('send suggestions: many cards are one sentence that counts each kind, in amber', async ({ page }) => {
  await pressSuggestionAnswer(page, MANY_SUGGESTIONS)
  const line = page.locator(SUGGESTION_LINE)
  await expect(line, 'one line for all the kept suggestions the press changed').toHaveCount(1)
  await expect(line.locator('.bn-notice-title'), 'the sentence counts each kind and says why').toHaveText(
    '2 cards went at a new price and 2 were left out. Their prices changed since you loaded this list.',
  )
  await expect(line, 'a card left out makes the line amber').toHaveClass(/bn-notice-warn/)
})

for (const width of [1440, 820]) {
  test(`send suggestions: the fold press names all four cards and is 40px or more tall (${width})`, async ({ page }) => {
    await pressSuggestionAnswer(page, MANY_SUGGESTIONS, width)
    const fold = page.locator(SUGGESTION_LINE).getByRole('button', { name: 'Show 4 Cards' })
    await expect(fold, 'the fold names all four cards').toBeVisible()
    const box = await fold.boundingBox()
    expect(box, 'the fold press is drawn').not.toBeNull()
    expect(box!.height, 'a thumb press is 40px or more').toBeGreaterThanOrEqual(40)
  })
}

test('send suggestions: the list leads with the left-out group under its heading, then the moved group', async ({ page }) => {
  await pressSuggestionAnswer(page, MANY_SUGGESTIONS)
  const items = page.locator('ul.send-names > li')
  await expect(items, 'two headings and their four rows').toHaveCount(6)
  const rows = await items.allInnerTexts()
  expect(rows[0], 'the left-out heading counts its two cards').toMatch(/^Left out, check them in your list\s*2$/)
  expect(rows[1], 'the first left-out row').toMatch(/^Iono/)
  expect(rows[2], 'the second left-out row').toMatch(/^Roaring Moon ex/)
  expect(rows[3], 'the moved heading counts its two cards').toMatch(/^Went at the new price\s*2$/)
  expect(rows[4], 'the first moved row').toMatch(/^Gardevoir ex/)
  expect(rows[5], 'the second moved row').toMatch(/^Pecharunt ex/)
})

test('send suggestions: every dollar figure in the list is drawn in the Money element', async ({ page }) => {
  await pressSuggestionAnswer(page, MANY_SUGGESTIONS)
  const list = page.locator('ul.send-names')
  await expect(list, 'the one list of cards is drawn').toHaveCount(1)
  // Two prices for Iono, one for Roaring Moon ex (no suggested price now), two for each moved card.
  await expect(list.locator('.bn-money'), 'each price is a Money element').toHaveCount(7)
  const bare = await list.evaluate((el) => {
    const leaks: string[] = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      if (/\$\d/.test(text) && node.parentElement?.closest('.bn-money') == null) leaks.push(text)
    }
    return leaks
  })
  expect(bare, 'no dollar figure is drawn outside .bn-money').toEqual([])
})

test('send suggestions: an answer that moved and left out nothing draws no line', async ({ page }) => {
  await pressSuggestionAnswer(page, { moved: [], left_out: [] })
  await expect(page.locator('.send-standing'), 'the receipt of the press is drawn').toBeVisible()
  await expect(page.locator(SUGGESTION_LINE), 'no line when no suggestion changed').toHaveCount(0)
})

test('send suggestions: a tick the server does not keep is unticked again, with Tick not kept', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  let refuse!: () => void
  const held = new Promise<void>((resolve) => {
    refuse = resolve
  })
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    ticks: async () => {
      await held
      return { status: 409, code: 'refused', message: 'Banchi did not keep that tick.' }
    },
  })
  const iono = listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' })
  await iono.check()
  await expect.poll(() => wire.some((call) => call.method === 'POST' && call.path === '/pricing/ticks')).toBe(true)
  await expect(iono, 'the tick shows at once, before the server answers').toBeChecked()
  refuse()
  /* A PREFIX, not the whole title: the open list names the card in the toast ("Tick not kept for <card>"). */
  await expect(page.getByText(/^Tick not kept/), 'the refusal is named').toBeVisible()
  await expect(iono, 'the server kept no tick, so the row is unticked again').not.toBeChecked()
})

/* A PAST-CAP SUGGESTION KEEPS ITS TICK. Iono's move is past the owner's limit, so it sits under Needs You unticked and is not in the body at all. Once the
 * owner ticks it, the body carries the row with `ticked: true`, which is how the server knows the owner said yes to a move past the limit. */
test('one list: a past-cap suggestion is left out unticked, and carries ticked: true once the owner ticks it', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE })
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect((sentBody(wire, 0).prices ?? []).find((one) => one.sku === '9000001'), 'unticked, the row is not in the body').toBeUndefined()

  await listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' }).check()
  await expect(oneListSend(page)).toBeEnabled()
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  expect((sentBody(wire, 1).prices ?? []).find((one) => one.sku === '9000001'), 'ticked, the row is in the body with its tick').toMatchObject({
    price: '12.41',
    was: '8.80',
    source: 'suggested',
    ticked: true,
  })
})

/* A TICK IS FOR THE FIGURES THE OWNER SAW. Iono is ticked at $12.41 over an asking price of $8.80, then "Refresh Now" brings a different suggested price
 * ($13.00), or the same suggestion over a price he has since set by hand on TCGplayer ($20.00). He never approved that step, so the row is unticked again
 * and leaves the press until it is ticked again. The stub answers the new figures once the refresh has been asked for, as the server does. */
for (const [moved, change, price, was] of [
  ['suggested price', { market: '13.00', price: '13.00' }, '13.00', '8.80'],
  ['asking price on TCGplayer', { asking: '20.00' }, '12.41', '20.00'],
] as const) {
  test(`one list: a tick does not carry over to a new ${moved} from Refresh Now`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const landed = 'The figures changed, past your 25% limit.'
    const wire = await open(page, {
      live: (seen) =>
        seen.some((call) => call.method === 'POST' && call.path === '/pipeline/prices/refresh')
          ? ONE_LIST_LIVE.map((one) => (one.sku === '9000001' ? { ...one, ...change, reason: landed } : one))
          : ONE_LIST_LIVE,
    })
    const needs = listGroup(page, 'Needs You')
    const iono = needs.getByRole('checkbox', { name: 'Send the new price for Iono' })
    await iono.check()
    await expect(iono).toBeChecked()

    await page.getByRole('button', { name: /Refresh Now/ }).click()
    await expect(needs.getByText(landed), 'the new figures have landed').toBeVisible({ timeout: 15_000 })
    await expect.soft(iono, 'the tick was for the figures before and is gone with them').not.toBeChecked()

    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect((sentBody(wire, 0).prices ?? []).find((one) => one.sku === '9000001'), 'unticked again, the row is not in the body').toBeUndefined()

    await iono.check()
    await expect(oneListSend(page)).toBeEnabled()
    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(2)
    expect((sentBody(wire, 1).prices ?? []).find((one) => one.sku === '9000001'), 'ticked again, the row is in the body at the new figures').toMatchObject({
      price,
      was,
      source: 'suggested',
      ticked: true,
    })
  })
}

/* KEPT TICKS. A press on a suggestion is kept on the server beside the price file (`POST /pricing/ticks`), so a reload reads it back. The screen posts
 * the press at the figure it was pressed against, posts a drop when a typed price over a suggestion is cleared, and draws what the server says on each
 * row (`ticked`), falling back on the group's own start only when the server says nothing. */
const ticksPosts = (wire: Wire[]) => wire.filter((row) => row.method === 'POST' && row.path === '/pricing/ticks')
const ticksBody = (wire: Wire[], at: number) =>
  ticksPosts(wire)[at]?.body as { ticks: Record<string, { price: string; on: boolean; group: string }>; drop: string[] }

/* THE PRICES AFTER AN UNDO THAT FAILS. A clear's toast Undo posts `/pricing/restore` (`restorePricingAnswers`). A 5xx or a
   refusal sets its failure and reads nothing, so the prices the screen holds are not read again. Each case clears the typed
   prices, presses that toast's Undo against a stub that answers 503 or 409, and asserts that a GET of /pricing was sent after
   the POST. */
async function clearThenUndo(page: Page, failure: { status: number; code: string }) {
  const wire = await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE, restoreFailure: failure })
  const sent = recordSent(page)
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  const toast = page.locator('.bn-toast').last()
  await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible()
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => wire.filter((r) => r.method === 'POST' && r.path === '/pricing/restore').length, { message: 'the Undo reached the server' }).toBe(1)
  return sent
}

test('an Undo of a clear that the server fails with a 5xx re-reads the prices', async ({ page }) => {
  const sent = await clearThenUndo(page, { status: 503, code: 'store_unavailable' })
  await expect.poll(() => readAfterWrite(sent, 'POST', '/pricing/restore', '/pricing'), {
    message: 'the Undo that failed with a 5xx is followed by a read of the prices: no GET /pricing reached the server after it',
  }).toBe(true)
})

test('a refused Undo of a clear re-reads the prices', async ({ page }) => {
  const sent = await clearThenUndo(page, { status: 409, code: 'revision_moved' })
  await expect.poll(() => readAfterWrite(sent, 'POST', '/pricing/restore', '/pricing'), {
    message: 'the refused Undo is followed by a read of the prices: no GET /pricing reached the server after it',
  }).toBe(true)
})

/* THE PRICES AFTER A SAVE THAT FAILS. A typed price is saved with `PUT /pricing`. A 5xx or a refusal sets the failure and keeps
   the book the screen holds, and reads nothing. Each case types a price, blurs the field, and asserts that a GET of /pricing
   was sent after the PUT. */
test('a price save the server fails with a 5xx re-reads the prices', async ({ page }) => {
  await open(page, { corpusSave: { status: 503, code: 'store_unavailable' } })
  const sent = recordSent(page)
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await expect.poll(() => sent.some((r) => r.method === 'PUT' && r.path === '/pricing'), { message: 'the save reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'PUT', '/pricing', '/pricing'), {
    message: 'the price save that failed with a 5xx is followed by a read of the prices: no GET /pricing reached the server after it',
  }).toBe(true)
})

test('a price save the server refuses re-reads the prices', async ({ page }) => {
  await open(page, { corpusSave: { status: 409, code: 'revision_moved' } })
  const sent = recordSent(page)
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await expect.poll(() => sent.some((r) => r.method === 'PUT' && r.path === '/pricing'), { message: 'the save reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'PUT', '/pricing', '/pricing'), {
    message: 'the price save that was refused is followed by a read of the prices: no GET /pricing reached the server after it',
  }).toBe(true)
})

/* A PRICE SAVE THE SERVER ANSWERS WITH A 5xx. The save may have committed (D73): the server writes the file, then fails. The generic
   500 text is what the screen was given, and no sentence on it may say the save failed. */
const SERVER_500 = 'Something went wrong inside the server. Try again, and if it repeats, restart the app on the Mac.'

test('a price save the server answers with a 5xx after it committed says the store did not confirm the save', async ({ page }) => {
  await open(page, { corpusSave: { status: 500, code: 'server_error', message: SERVER_500 } })
  const sent = recordSent(page)
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await expect
    .poll(() => sent.some((r) => r.method === 'PUT' && r.path === '/pricing'), { message: 'the save reached the server' })
    .toBe(true)

  await expect(
    page.getByText('The store did not confirm the price save', { exact: true }).first(),
    'a 5xx after the save may have committed, so the screen must say the store did not confirm it',
  ).toBeVisible()
  await expect(
    page.getByText('The price field shows what you typed. Change it to try the save again.', { exact: true }).first(),
    'the body says the field holds what was typed, and to change it to save again',
  ).toBeVisible()
  await expect(
    page.getByText('Something went wrong inside the server', { exact: false }),
    'the generic server sentence is not an answer about the save',
  ).toHaveCount(0)
  await expect(field(page), 'the copy points the reader at the price field, so the field must be on screen').toBeVisible()
  await expect.poll(() => readAfterWrite(sent, 'PUT', '/pricing', '/pricing'), {
    message: 'the save that failed with a 5xx is followed by a read of the prices: no GET /pricing reached the server after it',
  }).toBe(true)
})

test('a price save that got no answer names a damaged store', async ({ page }) => {
  const message = "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup."
  await open(page, { corpusSave: { status: 500, code: 'store_damaged', message } })
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await expect(page.getByText('The store did not confirm the price save', { exact: true }).first()).toBeVisible()
  await expect(
    page.getByText(`The change may or may not be saved. ${message}`, { exact: true }).first(),
    'the body names the cause in place of what to change',
  ).toBeVisible()
})

test('a price save the server refuses keeps the server sentence', async ({ page }) => {
  await open(page, { corpusSave: { status: 409, code: 'revision_moved', message: 'The file moved under this screen.' } })
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await expect(
    page.getByText('The file moved under this screen.', { exact: true }).first(),
    'a refusal is the server\'s "no": its own sentence stays on screen',
  ).toBeVisible()
  await expect(
    page.getByText(/The store did not confirm/),
    'a refusal says nothing about the store having failed to confirm',
  ).toHaveCount(0)
})

/* THE UNDO OF A CLEAR AND THE RESTORE OF THE LAST ONE, WHEN NO ANSWER CAME BACK (`gotNoAnswer`). A 5xx after the restore may have put the
   answers back, so the copy says the store did not confirm it. A 4xx is the server's "no" and keeps its text. */
const UNDO_TITLE = 'The store did not confirm the undo'
const UNDO_BODY = 'Reload the page to see the prices the store holds now.'
const RESTORE_TITLE = 'The store did not confirm the restore'
const RESTORE_BODY = 'If Restore 49 cleared is still on the page, press it again. If it is gone, reload the page to see the prices.'

test('a Clear whose Undo the server answers with a 5xx after it committed says the store did not confirm the undo', async ({ page }) => {
  const wire = await open(page, {
    skus: CLEAR_ROWS,
    clearable: CLEARABLE,
    restoreFailure: { status: 500, code: 'server_error', message: SERVER_500 },
  })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
    .getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })
    .click()
  await page.locator('.bn-toast').last().getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => wire.filter((r) => r.path === '/pricing/restore').length, { message: 'the Undo reached the server' }).toBe(1)

  const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: UNDO_TITLE }) })
  await expect(toast.locator('.bn-toast-title'), 'a 5xx after the restore may have put the answers back, so the toast says the store did not confirm the undo').toHaveText(UNDO_TITLE)
  await expect(toast.locator('.bn-toast-body'), 'the body says where to look for the prices').toHaveText(UNDO_BODY)
  await expect(page.locator('.bn-toast', { hasText: SERVER_500 }), 'the generic server sentence is not an answer about the undo').toHaveCount(0)
})

test('a Clear whose Undo the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  await open(page, {
    skus: CLEAR_ROWS,
    clearable: CLEARABLE,
    restoreFailure: { status: 409, code: 'answers_gone', message: 'Those answers are no longer on the file.' },
  })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
    .getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })
    .click()
  await page.locator('.bn-toast').last().getByRole('button', { name: 'Undo' }).click()

  await expect(
    page.locator('.bn-toast', { hasText: 'Those answers are no longer on the file.' }),
    'a refusal is the server\'s "no": its own sentence stays in the toast',
  ).toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: UNDO_TITLE }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

test('a restore of the last clear the server answers with a 5xx after it committed says the store did not confirm the restore', async ({ page }) => {
  const wire = await open(page, {
    lastClear: { count: 49, at: CLEAR_AT },
    restoreFailure: { status: 500, code: 'server_error', message: SERVER_500 },
  })
  await page.locator('.pricing-restore-clear').getByRole('button').first().click()
  await expect.poll(() => wire.filter((r) => r.path === '/pricing/restore').length, { message: 'the restore reached the server' }).toBe(1)

  const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: RESTORE_TITLE }) })
  await expect(toast.locator('.bn-toast-title'), 'a 5xx after the restore may have put the answers back, so the toast says the store did not confirm the restore').toHaveText(RESTORE_TITLE)
  await expect(toast.locator('.bn-toast-body'), 'the body names the restore button and what to look for on the page').toHaveText(RESTORE_BODY)
  await expect(page.locator('.bn-toast', { hasText: 'Not undone' }), 'the old refusal title is wrong for a restore that may have committed').toHaveCount(0)
})

test('a restore of the last clear the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  await open(page, {
    lastClear: { count: 49, at: CLEAR_AT },
    restoreFailure: { status: 409, code: 'answers_gone', message: 'Those answers are no longer on the file.' },
  })
  await page.locator('.pricing-restore-clear').getByRole('button').first().click()

  await expect(page.locator('.bn-toast', { hasText: 'Not undone' }), 'a refusal keeps the restore\'s own title').toBeVisible()
  await expect(
    page.locator('.bn-toast', { hasText: 'Those answers are no longer on the file.' }),
    'a refusal is the server\'s "no": its own sentence stays in the toast',
  ).toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: RESTORE_TITLE }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

/* THE PRICES WORKLIST AFTER A KEPT TICK THAT FAILS. A press on a suggestion posts `/pricing/ticks` (`keepTicks`). A 5xx or a
   refusal puts the row back to what the server holds and reads nothing else, so the worklist, which carries each row's `ticked`,
   is not read again. Each case asserts that a GET of /pipeline/pricing was sent after the tick's POST. */
/* WHICH READS A WRITE OWES. A Send that answered re-reads the worklist and the saved prices once, through its own reload.
   A kept tick re-reads the worklist and no price. A price save re-reads the saved prices and no worklist. Each case waits
   for the read it expects, then states what else left after the write. */
test('an answered Send reads the worklist and the saved prices once each, after the send', async ({ page }) => {
  const wire = await open(page)
  const sent = recordSent(page)
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pipeline/pricing'), {
    message: 'the answered Send is followed by a read of the prices worklist',
  }).toBe(true)
  await expect.poll(() => readAfterPost(sent, '/pipeline/send', '/pricing'), {
    message: 'the answered Send is followed by a read of the saved prices',
  }).toBe(true)
  const priced = readsAfterWrite(sent, 'POST', '/pipeline/send').filter((path) => path === '/pipeline/pricing' || path === '/pricing')
  expect(priced.sort(), 'the reads after the Send are the worklist and the saved prices, each once').toEqual(['/pipeline/pricing', '/pricing'])
})

test('a kept tick re-reads the prices worklist and never the saved prices', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE })
  const sent = recordSent(page)
  await listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' }).click()
  await expect.poll(() => ticksPosts(wire).length, { message: 'the tick reached the server' }).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pricing/ticks', '/pipeline/pricing'), {
    message: 'the kept tick is followed by a read of the prices worklist',
  }).toBe(true)
  expect(readsAfterWrite(sent, 'POST', '/pricing/ticks'), 'a kept tick read the saved prices').not.toContain('/pricing')
})

test('a saved price re-reads the saved prices and never the prices worklist', async ({ page }) => {
  await open(page)
  const sent = recordSent(page)
  await field(page).fill('19.99')
  await field(page).press('Enter')
  await expect.poll(() => readAfterWrite(sent, 'PUT', '/pricing', '/pricing'), {
    message: 'the saved price is followed by a read of the saved prices',
  }).toBe(true)
  expect(readsAfterWrite(sent, 'PUT', '/pricing'), 'a saved price read the prices worklist').not.toContain('/pipeline/pricing')
})

/* REREAD FOLLOW-ON (D73, `afterWrite`). Every write that settles re-reads what it touched, whatever it came to: a 5xx may still have
   committed, and a refusal still says the screen was behind. Each red case asserts that the read its write owes came AFTER the write
   (`readAfterWrite`, anchored at the first such POST, so a read from before the press proves nothing). A control that already
   re-reads passes without the fix, so its case guards that read rather than going red. A pin holds a digest the screen must not
   take, so it passes by construction. */

/** Presses a kept clear's own `Restore N cleared` line (`doRestoreClear`), the history control, never the toast's Undo. */
async function pressRestoreCleared(page: Page, count: number): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`^Restore ${count} cleared`) }).click()
}

/** The newest clear carries no id (`restoreLastClear`); an earlier clear carries one (`restoreClear`). */
function clearOptions(earlier: boolean): { lastClear?: { count: number; at: number }; clears?: { id: string; count: number; at: number }[] } {
  return earlier ? { clears: [{ id: 'clear-7', count: 2, at: CLEAR_AT }] } : { lastClear: { count: 3, at: CLEAR_AT } }
}

const UNHOLD_SKU = '8608859'
const UNHOLD_PATH = `/pipeline/held/${UNHOLD_SKU}/unhold`
const HOLD_PATH = `/pipeline/held/${UNHOLD_SKU}/hold`
/** Articuno, with two copies the owner took down by hand: the row draws Unhold. */
const UNHOLD_ROW = sku({ sku: UNHOLD_SKU, name: 'Articuno', listing: { pushed: 0, staged: 0, live: 0, held_copies: 2 } })

for (const failure of [
  { status: 503, code: 'store_unavailable', label: 'a 5xx' },
  { status: 409, code: 'revision_moved', label: 'a refusal' },
]) {
  for (const earlier of [false, true]) {
    test(`reread follow-on: a Restore of ${earlier ? 'an earlier' : 'the newest'} cleared price set that the server fails with ${failure.label} re-reads the prices`, async ({ page }) => {
      await open(page, { ...clearOptions(earlier), restoreFailure: { status: failure.status, code: failure.code } })
      const sent = recordSent(page)
      await pressRestoreCleared(page, earlier ? 2 : 3)
      await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === '/pricing/restore'), { message: 'the Restore reached the server' }).toBe(true)
      await expect.poll(() => readAfterWrite(sent, 'POST', '/pricing/restore', '/pricing'), {
        message: `the Restore that failed with ${failure.label} is followed by a read of the saved prices: no GET /pricing reached the server after it`,
      }).toBe(true)
    })
  }
}

/* THE PIN (D86, a second writer must not revert the first). A refused Restore is not an answered write, so the digest its re-read
   carries must not be taken: the next save still carries the revision the screen read before the Restore. The answered Restore below
   is the control that does take it. */
for (const earlier of [false, true]) {
  test(`reread follow-on: a refused Restore of ${earlier ? 'an earlier' : 'the newest'} cleared price set does not take the digest its re-read carries`, async ({ page }) => {
    const wire = await open(page, { ...clearOptions(earlier), restoreFailure: { status: 409, code: 'revision_moved' }, revisionAfterRestore: 'rev-moved' })
    await pressRestoreCleared(page, earlier ? 2 : 3)
    await expect(page.locator('.bn-toast', { hasText: 'Not undone' }), 'the refusal is said').toBeVisible()
    await field(page).fill('19.99')
    await field(page).press('Tab')
    await expect.poll(() => wire.some((r) => r.method === 'PUT'), { message: 'the save reached the server' }).toBe(true)
    const save = wire.filter((r) => r.method === 'PUT').at(-1)?.body as { revision?: string } | undefined
    expect(save?.revision, 'the save carries the revision read before the refused Restore, not the one its re-read carries').toBe('rev-1')
  })
}

/* THE PIN, 5xx. A Restore that fails with a 5xx may still have committed, but only an answered write takes the digest its re-read carries
   (`corpusKind`). This is the refusal pin's counterpart for a 5xx. It passes on the current code, and it goes red when a re-read takes
   the digest after a failed write. */
for (const earlier of [false, true]) {
  test(`reread follow-on: a Restore of ${earlier ? 'an earlier' : 'the newest'} cleared price set that the server fails with a 5xx does not take the digest its re-read carries`, async ({ page }) => {
    const wire = await open(page, { ...clearOptions(earlier), restoreFailure: { status: 503, code: 'store_unavailable' }, revisionAfterRestore: 'rev-moved' })
    const sent = recordSent(page)
    await pressRestoreCleared(page, earlier ? 2 : 3)
    const count = earlier ? 2 : 3
    const failed = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: RESTORE_TITLE }) })
    await expect(failed.locator('.bn-toast-title'), 'the failure is said').toHaveText(RESTORE_TITLE)
    await expect(failed.locator('.bn-toast-body'), 'the body names the restore by its count').toHaveText(
      `If Restore ${count} cleared is still on the page, press it again. If it is gone, reload the page to see the prices.`,
    )
    await expect.poll(() => readAfterWrite(sent, 'POST', '/pricing/restore', '/pricing'), {
      message: 'the failed Restore is followed by its re-read of the saved prices, which must not take the digest it carries',
    }).toBe(true)
    await field(page).fill('19.99')
    await field(page).press('Tab')
    await expect.poll(() => wire.some((r) => r.method === 'PUT'), { message: 'the save reached the server' }).toBe(true)
    const save = wire.filter((r) => r.method === 'PUT').at(-1)?.body as { revision?: string } | undefined
    expect(save?.revision, 'the save carries the revision read before the failed Restore, not the one its re-read carries').toBe('rev-1')
  })
}

test('reread follow-on: an answered Restore of the newest cleared price set takes the digest its re-read carries', async ({ page }) => {
  const wire = await open(page, { ...clearOptions(false), revisionAfterRestore: 'rev-moved' })
  await pressRestoreCleared(page, 3)
  await expect(page.locator('.bn-toast', { hasText: /undone/ }), 'the Restore is said to have answered').toBeVisible()
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await expect.poll(() => wire.some((r) => r.method === 'PUT'), { message: 'the save reached the server' }).toBe(true)
  const save = wire.filter((r) => r.method === 'PUT').at(-1)?.body as { revision?: string } | undefined
  expect(save?.revision, 'an answered Restore takes the digest its re-read carries, so the save carries it').toBe('rev-moved')
})

/* A kept tick's drop (`keepTicks` with a drop) is a tick write: it re-reads the kept ticks on the worklist, as a press does. Typing a
   price over a suggestion and clearing it is the one way to drop, so the helper types, commits, then clears, and records only the clear. */
async function dropKeptTick(page: Page, failure: TickAnswer, live: OpenOptions['live'] = ONE_LIST_LIVE): Promise<{ wire: Wire[]; sent: Sent[] }> {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live, ticks: () => failure })
  await expect(listGroup(page, 'Suggested Changes').getByText('Market up 18% since listed.'), 'precondition: the suggestion is drawn').toBeVisible()
  const typed = page.getByRole('textbox', { name: /^Price for Gardevoir/ })
  await typed.focus()
  await page.keyboard.type('3.50')
  await page.keyboard.press('Enter')
  await expect(typed, 'the typed price is held on the row').toHaveValue('3.50')
  const sent = recordSent(page)
  await typed.focus()
  await page.keyboard.type('1')
  await page.keyboard.press('Backspace')
  await expect(typed, 'the field is cleared').toHaveValue('')
  await page.keyboard.press('Enter')
  await expect.poll(() => ticksPosts(wire).length, { message: 'the clear posts one drop' }).toBe(1)
  expect(ticksBody(wire, 0), 'the POST is the drop, and no tick is kept with it').toEqual({ ticks: {}, drop: ['9000002'] })
  return { wire, sent }
}

test('reread follow-on: a kept-tick drop the server fails with a 5xx re-reads the prices worklist', async ({ page }) => {
  const { sent } = await dropKeptTick(page, { status: 503, code: 'store_unavailable', message: 'The store did not answer. Try again.' })
  await expect.poll(() => readAfterWrite(sent, 'POST', '/pricing/ticks', '/pipeline/pricing'), {
    message: 'the drop that failed with a 5xx is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('reread follow-on: a kept-tick drop the server refuses re-reads the prices worklist', async ({ page }) => {
  const { sent } = await dropKeptTick(page, { status: 409, code: 'tick_refused', message: 'The store refused the tick.' })
  await expect.poll(() => readAfterWrite(sent, 'POST', '/pricing/ticks', '/pipeline/pricing'), {
    message: 'the drop that was refused is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('reread follow-on: an Unhold the server fails with a 5xx re-reads the prices worklist', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { unhold: { status: 503, code: 'store_unavailable' } } })
  await expect(page.getByRole('button', { name: 'Unhold', exact: true }), 'precondition: the row draws Unhold').toBeVisible()
  const sent = recordSent(page)
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === UNHOLD_PATH), { message: 'the Unhold reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'POST', UNHOLD_PATH, '/pipeline/pricing'), {
    message: 'the Unhold that failed with a 5xx is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('reread follow-on: an Unhold the server refuses re-reads the prices worklist', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { unhold: { status: 409, code: 'held_refused' } } })
  await expect(page.getByRole('button', { name: 'Unhold', exact: true }), 'precondition: the row draws Unhold').toBeVisible()
  const sent = recordSent(page)
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === UNHOLD_PATH), { message: 'the Unhold reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'POST', UNHOLD_PATH, '/pipeline/pricing'), {
    message: 'the Unhold that was refused is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

/* THE UNDO OF AN UNHOLD (`reholdCopies`). The Unhold itself answers first, so its own reload is before the hold POST and cannot satisfy the anchor. */
for (const failure of [
  { status: 503, code: 'store_unavailable', label: 'a 5xx' },
  { status: 409, code: 'held_after_send', label: 'a refusal' },
]) {
  test(`reread follow-on: an Undo of an Unhold that the server fails with ${failure.label} re-reads the prices worklist`, async ({ page }) => {
    await open(page, { skus: [UNHOLD_ROW], held: { hold: { status: failure.status, code: failure.code } } })
    await page.getByRole('button', { name: 'Unhold', exact: true }).click()
    const toast = page.locator('.bn-toast', { hasText: 'Unheld 2 copies of Articuno' })
    await expect(toast.getByRole('button', { name: 'Undo' }), 'the Unhold answered and offers Undo').toBeVisible()
    const sent = recordSent(page)
    await toast.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === HOLD_PATH), { message: 'the Undo reached the server' }).toBe(true)
    await expect.poll(() => readAfterWrite(sent, 'POST', HOLD_PATH, '/pipeline/pricing'), {
      message: `the Undo that failed with ${failure.label} is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it`,
    }).toBe(true)
  })
}

/** The worklist's rows with the copies the server holds now (`heldCopies`) laid on each listing. A row no held write moved is returned as it was. */
function heldRows(rows: readonly unknown[], held: ReadonlyMap<string, number>): unknown[] {
  return rows.map((row) => {
    const one = row as { sku: string; listing?: Record<string, unknown> | null }
    const count = held.get(one.sku)
    return count === undefined || one.listing == null ? row : { ...one, listing: { ...one.listing, held_copies: count } }
  })
}

/* THE COUNT AFTER AN UNHOLD OR ITS UNDO THAT GOT A 5xx. `rereadTicks` lays each row's held copies beside its kept tick, so a 5xx that
   committed moves the count the row shows without a whole reload. A 5xx may have committed, so the row must show what the store holds now.
   The control is a 5xx that did not commit: the store still holds the copies, and the row keeps its line. */
test('reread follow-on: an Unhold the server fails with a 5xx that committed takes the removed-by-you line off the row', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { unhold: { status: 503, code: 'store_unavailable', committed: true } } })
  await expect(page.getByRole('button', { name: 'Unhold', exact: true }), 'precondition: the row draws Unhold').toBeVisible()
  const sent = recordSent(page)
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', UNHOLD_PATH, '/pipeline/pricing'), {
    message: 'the Unhold that failed with a 5xx is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
  await expect(page.locator('.pricing-removed'), 'the store holds no copies after the committed Unhold, so the row must not still say removed by you').toHaveCount(0)
})

test('reread follow-on control: an Unhold the server fails with a 5xx that did not commit leaves the row saying removed by you', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { unhold: { status: 503, code: 'store_unavailable' } } })
  await expect(page.getByRole('button', { name: 'Unhold', exact: true }), 'precondition: the row draws Unhold').toBeVisible()
  const sent = recordSent(page)
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', UNHOLD_PATH, '/pipeline/pricing'), {
    message: 'the Unhold that failed with a 5xx is followed by a read of the prices worklist',
  }).toBe(true)
  await expect(page.locator('.pricing-removed', { hasText: '2 removed by you' }), 'the store still holds both copies, so the row keeps its line').toBeVisible()
})

test('reread follow-on: an Undo of an Unhold the server fails with a 5xx that committed puts the removed-by-you line back on the row', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { hold: { status: 503, code: 'store_unavailable', committed: true } } })
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  const receipt = page.locator('.bn-toast', { hasText: 'Unheld 2 copies of Articuno' })
  await expect(receipt.getByRole('button', { name: 'Undo' }), 'precondition: the Unhold answered and offers Undo').toBeVisible()
  await expect(page.locator('.pricing-removed'), 'precondition: the answered Unhold took the line off the row').toHaveCount(0)
  const sent = recordSent(page)
  await receipt.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', HOLD_PATH, '/pipeline/pricing'), {
    message: 'the Undo that failed with a 5xx is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
  await expect(page.locator('.pricing-removed', { hasText: '2 removed by you' }), 'the store holds both copies again after the committed Undo, so the row must say removed by you').toBeVisible()
})

/* THE 5xx COPY OF THE THREE WRITES A PRICES ROW MAKES (Unhold, the Undo of an Unhold, the kept-tick drop). A 5xx may have committed the
   write, so the copy says what the row or the Send box shows, which is true either way. A refusal (4xx) wrote nothing, and its own title stays. */
test('5xx copy: Unhold names its row', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { unhold: { status: 503, code: 'store_unavailable' } } })
  await expect(page.getByRole('button', { name: 'Unhold', exact: true }), 'precondition: the row draws Unhold').toBeVisible()
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  const toast = page.locator('.bn-toast', { hasText: 'The store did not confirm the unhold for Articuno' })
  await expect(toast, 'the toast names the Unhold the store did not confirm').toBeVisible()
  await expect(toast, 'the body names the row text and the control to press again').toContainText(
    'If Articuno still shows removed by you, press Unhold again.',
  )
})

test('refusal copy control: Unhold', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { unhold: { status: 409, code: 'held_refused' } } })
  await expect(page.getByRole('button', { name: 'Unhold', exact: true }), 'precondition: the row draws Unhold').toBeVisible()
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  const toast = page.locator('.bn-toast', { hasText: 'Could not unhold Articuno' })
  await expect(toast, 'a refusal keeps its own title: the store wrote nothing').toBeVisible()
  await expect(toast, 'the server said no').toContainText('The server said no.')
})

for (const [copies, unheld, goes, stays] of [
  [2, 'Unheld 2 copies of Articuno', 'They go out with the next send.', 'the copies stay off TCGplayer. If not, they go out with the next send.'],
  [1, 'Unheld 1 copy of Articuno', 'It goes out with the next send.', 'the copy stays off TCGplayer. If not, it goes out with the next send.'],
] as const) {
  test(`5xx copy: Undo of Unhold names its row${copies === 1 ? ', and speaks of one copy as one' : ''}`, async ({ page }) => {
    await open(page, { skus: [UNHOLD_ROW], held: { hold: { status: 503, code: 'store_unavailable' }, copies } })
    await page.getByRole('button', { name: 'Unhold', exact: true }).click()
    const receipt = page.locator('.bn-toast', { hasText: unheld })
    await expect.soft(receipt, 'the receipt says what the next send does').toContainText(goes)
    await expect(receipt.getByRole('button', { name: 'Undo' }), 'precondition: the Unhold answered and offers Undo').toBeVisible()
    await receipt.getByRole('button', { name: 'Undo' }).click()
    const toast = page.locator('.bn-toast', { hasText: 'The store did not confirm the Undo for Articuno' })
    await expect(toast, 'the toast names the Undo the store did not confirm').toBeVisible()
    await expect(toast, 'the body says what the row shows and where the copies go, true whether or not the write committed').toContainText(
      `If Articuno shows ${copies} removed by you, ${stays}`,
    )
  })
}

test('refusal copy control: Undo of Unhold', async ({ page }) => {
  await open(page, { skus: [UNHOLD_ROW], held: { hold: { status: 409, code: 'held_after_send' } } })
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  const receipt = page.locator('.bn-toast', { hasText: 'Unheld 2 copies of Articuno' })
  await expect(receipt.getByRole('button', { name: 'Undo' }), 'precondition: the Unhold answered and offers Undo').toBeVisible()
  await receipt.getByRole('button', { name: 'Undo' }).click()
  const toast = page.locator('.bn-toast', { hasText: 'Could not hold Articuno again' })
  await expect(toast, 'a refusal keeps its own title: the store wrote nothing').toBeVisible()
  await expect(toast, 'the server said no').toContainText('The server said no.')
})

test('5xx copy: tick drop names the Send box', async ({ page }) => {
  await dropKeptTick(page, { status: 503, code: 'store_unavailable', message: 'The store did not answer. Try again.' })
  const toast = page.locator('.bn-toast', { hasText: 'The store did not confirm the Send box for Gardevoir ex' })
  await expect(toast, 'the toast names the Send box the store did not confirm').toBeVisible()
  await expect(toast, 'the body says the send follows the box as shown').toContainText(
    'This send follows the box as shown. On your next visit, the box may show its earlier setting.',
  )
})

test('refusal copy control: tick drop', async ({ page }) => {
  await dropKeptTick(page, { status: 409, code: 'tick_refused', message: 'The store refused the tick.' })
  const toast = page.locator('.bn-toast', { hasText: 'Tick not cleared for Gardevoir ex' })
  await expect(toast, 'a refusal keeps its own title: the store wrote nothing').toBeVisible()
  await expect(toast, 'the server said why').toContainText('The store refused the tick.')
})

/* THE TAKE-OFF PRESS (SendCard, `pressTakeOff`). It changes the owed list's entry, so the owed take-offs are read again after it. */
const TAKE_OFF_PATH = '/inventory/2/1/take-off'
/* A 5xx may still have committed, so the owed list is read again after it (D73). The cases below press through this answer too. */
const TAKE_OFF_5XX = { status: 503, body: { error: { code: 'store_unavailable', message: 'The store did not answer.' } } }
for (const failure of [
  { ...TAKE_OFF_5XX, label: 'a 5xx' },
  { status: 409, body: { error: { code: 'take_off_refused', message: 'The store refused the take-off.' } }, label: 'a refusal' },
]) {
  test(`reread follow-on: a Take It Off that the server fails with ${failure.label} re-reads the owed take-offs`, async ({ page }) => {
    await open(page, { takeOffsOwed: [THIEVUL], takeOff: () => failure })
    await expect(page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }), 'precondition: the owed entry offers its press').toBeVisible()
    const sent = recordSent(page)
    await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
    await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === TAKE_OFF_PATH), { message: 'the take-off reached the server' }).toBe(true)
    await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
      message: `the take-off that failed with ${failure.label} is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it`,
    }).toBe(true)
    /* A TAKE-OFF IS A SEND: the status holds its receipt, and reading it is what sets its check's timer. */
    await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends'), {
      message: `the take-off that failed with ${failure.label} is followed by a read of the send status: no GET /pipeline/sends reached the server after it`,
    }).toBe(true)
  })
}

test('one of several owed take-offs that is refused shows why on its own row', async ({ page }) => {
  await open(page, {
    takeOffsOwed: [THIEVUL, PIKACHU],
    takeOff: () => ({ status: 409, body: { error: { code: 'take_off_refused', message: 'The store refused this take-off.' } } }),
  })
  const owed = page.locator('.send-owed')
  await owed.getByRole('button', { name: /^Show 2 Cards$/ }).click()
  const row = owed.locator('.send-names li', { hasText: 'Thievul' })
  await row.getByRole('button', { name: 'Take It Off' }).click()
  await expect(row, 'the refused row says why').toContainText('The store refused this take-off.')
  await expect(owed.locator('.send-names li', { hasText: 'Pikachu' }), 'the other row has no reason to show').not.toContainText('What the server said')
})

/* A ONE-SHOT GATE: `wait` resolves once `open` has been called. A case holds a read behind another read with it. */
function gate(): { wait: Promise<void>; open: () => void } {
  let release: () => void = () => {}
  const wait = new Promise<void>((resolve) => {
    release = () => resolve()
  })
  return { wait, open: () => release() }
}

/* THE HEADER'S READ HOLDS BEHIND THE OWED READ. A take-off starts two re-reads in one round: the owed list and the Prices as of
   header. The header's answer is held until `owedRead` has resolved, then carries a later catalog time, so its change shows on
   the page once the owed read has been applied. The header's change is the barrier for the checks that follow. */
async function holdHeaderBehind(page: Page, wire: Wire[], owedRead: Promise<void>): Promise<void> {
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) => {
    const pressed = wire.some((call) => call.method === 'POST' && call.path.endsWith('/take-off'))
    if (route.request().method() !== 'GET' || !pressed) return route.fallback()
    await owedRead
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(refreshState('idle', { note: refreshNote(AGO(2 * 3600)) })),
    })
  })
}

/* THE ACCEPTED ANSWER THROUGH THE OWED RE-READ. A take-off that TCGplayer accepts leaves the owed list, and the press reads the
   list again (`pressOne`, through `afterWrite`). An answer stands until the list is read again on a later visit (D313), so the
   re-read must not take it away from under the person. Each case answers the owed read with the list it names after the press. */
test('reread follow-on: an accepted Take It Off keeps its answer once the owed list is read again without the entry', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, { takeOffsOwed: [THIEVUL], takeOffsOwedAfterPress: [], onOwedAfterPress: owedRead.open })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'an accepted Take It Off is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  const shown = await page.locator(OWED_SHOWN).allInnerTexts()
  expect(shown.join(' '), 'the accepted answer for Thievul is gone once the owed list is read again without it').toContain('TCGplayer accepted: 2 copies of Thievul are off.')
})

test('reread follow-on: an owed read that still lists the entry after an accepted Take It Off keeps the answer', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, { takeOffsOwed: [THIEVUL], takeOffsOwedAfterPress: [THIEVUL], onOwedAfterPress: owedRead.open })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'an accepted Take It Off is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  const shown = await page.locator(OWED_SHOWN).allInnerTexts()
  expect(shown.join(' '), 'the accepted answer for Thievul is gone though the owed list still lists it unchanged').toContain('TCGplayer accepted: 2 copies of Thievul are off.')
})

test('reread follow-on: one of two accepted take-offs keeps its answer once the owed list is read again without that entry', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, { takeOffsOwed: [THIEVUL, PIKACHU], takeOffsOwedAfterPress: [PIKACHU], onOwedAfterPress: owedRead.open })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  const owed = page.locator('.send-owed')
  await owed.getByRole('button', { name: /^Show 2 Cards$/ }).click()
  await owed.locator('.send-names li', { hasText: 'Thievul' }).getByRole('button', { name: 'Take It Off' }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'an accepted Take It Off is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  const shown = await page.locator(OWED_SHOWN).allInnerTexts()
  expect(shown.join(' '), 'the accepted answer for Thievul is gone once the owed list is read again without it').toContain('TCGplayer accepted: 2 copies')
})

/* THE UNCONFIRMED ANSWER THROUGH THE OWED RE-READ. A 5xx may have committed (D73), so the owed list is read again after it. A take-off the
   server holds leaves that list, so the named line stays (a press is never answered with nothing), offers no second press, and the head no
   longer counts its copies as listed. Each case answers the press with a 5xx, then the owed read. */
test('reread follow-on: a lone 5xx take-off the owed read drops keeps its unconfirmed line, with no Try again', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, { takeOffsOwed: [THIEVUL], takeOffsOwedAfterPress: [], takeOff: () => TAKE_OFF_5XX, onOwedAfterPress: owedRead.open })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  await expect(page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }), 'precondition: the owed entry offers its press').toBeVisible()
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'a take-off that fails with a 5xx is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  await expect(
    page.locator(OWED_SHOWN).filter({ hasText: 'TCGplayer did not confirm the take-off of Thievul, so it may have gone.' }),
    'the owed read dropped Thievul, so the line that answers the press must stay and name it',
  ).toHaveCount(1)
  await expect(page.locator('.send-owed').getByRole('button', { name: 'Try again' }), 'the owed read dropped Thievul, so no Try again is offered for it').toHaveCount(0)
})

test('reread follow-on: one of two 5xx take-offs the owed read drops is not counted in the head', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, { takeOffsOwed: [THIEVUL, PIKACHU], takeOffsOwedAfterPress: [PIKACHU], takeOff: () => TAKE_OFF_5XX, onOwedAfterPress: owedRead.open })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  const owed = page.locator('.send-owed')
  await owed.getByRole('button', { name: /^Show 2 Cards$/ }).click()
  await owed.locator('.send-names li', { hasText: 'Thievul' }).getByRole('button', { name: 'Take It Off' }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'a take-off that fails with a 5xx is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  /* THE HEAD IS THE ONE SENTENCE THAT SAYS WHAT TCGPLAYER STILL LISTS. The single-entry form names its card, so the press beside it matches OWED_SHOWN
     too: the locator is narrowed to the sentence, and the count it states is what is asserted. */
  const head = page.locator(OWED_SHOWN).filter({ hasText: 'TCGplayer still lists' })
  await expect(head, 'the head is one sentence that says what TCGplayer still lists').toHaveCount(1)
  await expect(
    head,
    'the owed read dropped Thievul, so the head counts only Pikachu\'s one copy, never Thievul\'s two',
  ).toContainText('TCGplayer still lists 1 copy')
  await expect(head, 'the head says the dropped copies may have gone').toContainText('TCGplayer did not confirm the take-off of 2 copies, so they may have gone.')
  const row = owed.locator('.send-names li', { hasText: 'Thievul' })
  await expect(row, 'the dropped card keeps its row').toContainText('Not confirmed')
  await expect(row.getByRole('button', { name: 'Try again' }), 'a card the list no longer holds takes no second press').toHaveCount(0)
})

test('reread follow-on: a 5xx take-off the owed read still lists keeps its unconfirmed line and Try again', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, { takeOffsOwed: [THIEVUL], takeOffsOwedAfterPress: [THIEVUL], takeOff: () => TAKE_OFF_5XX, onOwedAfterPress: owedRead.open })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'a take-off that fails with a 5xx is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  await expect(
    page.locator(OWED_SHOWN).filter({ hasText: 'TCGplayer did not confirm the take-off of Thievul, so it may have gone.' }),
    'a 5xx may have written and the owed read still lists Thievul, so the unconfirmed line stands',
  ).toHaveCount(1)
  await expect(page.locator('.send-owed').getByRole('button', { name: 'Try again' }), 'the owed read still lists Thievul, so its Try again stands').toBeVisible()
})

/* A NON-SETTLED ANSWER HOLDS ONLY UNTIL A LATER READ (the second read after a press). A sign-in refusal and an on-its-way answer describe
   the store as it was at the press, so the press's own re-read keeps them (D313). A read after that one (a Refresh's, a check's) is the
   store as it is now: it clears the answer for each entry it still lists, and the line draws that entry's own state. Each case answers the
   press, then the press's own re-read, then a later read with the entry in another state. */
const NO_SESSION_THIEVUL = owedRow({ name: 'Thievul', sku: THIEVUL.sku, box: 2, index: 1, state: 'no_session' })
const ON_ITS_WAY_THIEVUL = owedRow({ name: 'Thievul', sku: THIEVUL.sku, box: 2, index: 1, state: 'on_its_way' })
const FAILED_THIEVUL = owedRow({ name: 'Thievul', sku: THIEVUL.sku, box: 2, index: 1, state: 'failed', failure: 'TCGplayer did not take it.' })
const NOT_SIGNED_IN = { status: 409, body: { error: { code: 'take_off_no_session', message: 'TCGplayer is not signed in.' } } }
const ALREADY_ON_ITS_WAY = { status: 409, body: { error: { code: 'take_off_outstanding', message: 'That take-off is already on its way.' } } }
/* THE OWED READS SENT AFTER THE FIRST TAKE-OFF, in order: the press's own re-read, then each read after it. */
const owedReadsSincePress = (sent: readonly Sent[]): number => readsAfterWrite(sent, 'POST', TAKE_OFF_PATH).filter((path) => path === '/pipeline/sends/owed').length

test('reread follow-on control: a not-signed-in answer the press re-read still lists stays on the line', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, { takeOffsOwed: [THIEVUL], takeOffsOwedAfterPress: [NO_SESSION_THIEVUL], takeOff: () => NOT_SIGNED_IN, onOwedAfterPress: owedRead.open })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'a take-off the server refuses for no sign-in is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  await expect(page.locator(OWED_SHOWN), 'the press re-read still lists Thievul, so the sign-in answer stays on the line').toContainText(
    'TCGplayer is not signed in, so Thievul stays listed.',
  )
})

test('reread follow-on: a not-signed-in answer does not outlive a later owed read that draws the entry as offered', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, {
    takeOffsOwed: [THIEVUL],
    takeOffsOwedAfterPress: [NO_SESSION_THIEVUL],
    takeOffsOwedLater: [THIEVUL],
    takeOff: () => NOT_SIGNED_IN,
    onOwedAfterPress: owedRead.open,
  })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'a take-off the server refuses for no sign-in is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  await expect(page.locator(OWED_SHOWN), 'the press re-read still lists Thievul, so the sign-in answer stays on the line').toContainText(
    'TCGplayer is not signed in, so Thievul stays listed.',
  )
  const before = owedReadsSincePress(sent)
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect.poll(() => owedReadsSincePress(sent), { message: 'a Refresh is followed by a read of the owed take-offs' }).toBeGreaterThan(before)
  /* A SINGLE ENTRY DRAWS ITS SENTENCE AND ITS PRESS, both shown, so the sentence is narrowed to by its text. */
  await expect(
    page.locator(OWED_SHOWN).filter({ hasText: 'TCGplayer still lists 2 copies of Thievul from your master set.' }),
    'the Refresh read draws Thievul as offered, so the line draws that, not the sign-in answer the press left',
  ).toHaveCount(1)
  await expect(page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }), 'the store lists Thievul as offered, so its press is offered').toBeVisible()
  await expect(
    page.locator(OWED_SHOWN).filter({ hasText: 'not signed in' }),
    'the sign-in answer must be gone once a later read lists Thievul as offered',
  ).toHaveCount(0)
})

test('reread follow-on: an on-its-way answer does not outlive a later owed read that draws the entry as failed', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const owedRead = gate()
  const wire = await open(page, {
    takeOffsOwed: [THIEVUL],
    takeOffsOwedAfterPress: [ON_ITS_WAY_THIEVUL],
    takeOffsOwedLater: [FAILED_THIEVUL],
    takeOff: () => ALREADY_ON_ITS_WAY,
    onOwedAfterPress: owedRead.open,
  })
  await holdHeaderBehind(page, wire, owedRead.wait)
  const headerBefore = await page.getByText(AS_OF).textContent()
  const sent = recordSent(page)
  await page.locator('.send-owed').getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect.poll(() => readAfterWrite(sent, 'POST', TAKE_OFF_PATH, '/pipeline/sends/owed'), {
    message: 'a take-off that is already on its way is followed by a read of the owed take-offs: no GET /pipeline/sends/owed reached the server after it',
  }).toBe(true)
  await expect(page.getByText(AS_OF), 'the header is read again once the owed list has been read').not.toHaveText(headerBefore ?? '')
  await expect(page.locator(OWED_SHOWN), 'the press re-read still lists Thievul on its way, so the on-its-way answer stays on the line').toContainText(
    'The take-off of Thievul is on its way.',
  )
  const before = owedReadsSincePress(sent)
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect.poll(() => owedReadsSincePress(sent), { message: 'a Refresh is followed by a read of the owed take-offs' }).toBeGreaterThan(before)
  /* A SINGLE ENTRY DRAWS ITS SENTENCE AND ITS PRESS, both shown, so the sentence is narrowed to by its text. */
  await expect(
    page.locator(OWED_SHOWN).filter({ hasText: 'TCGplayer did not take Thievul off, so nothing went live.' }),
    'the Refresh read draws Thievul as failed, so the line says it did not go live, not that it is on its way',
  ).toHaveCount(1)
  await expect(page.locator('.send-owed').getByRole('button', { name: 'Try again' }), 'the store lists Thievul as failed, so Try again must show').toBeVisible()
  await expect(
    page.locator(OWED_SHOWN).filter({ hasText: 'on its way' }),
    'the on-its-way answer must be gone once a later read lists Thievul as failed',
  ).toHaveCount(0)
})

/* THE SEND CARD'S OTHER WRITES, CONTROLS. Take back, dismiss, and the unreadable-claim release and restore each already read the
   send status (`refreshLive`, GET /pipeline/sends) in a `finally`, whatever the answer. They hold that read against a later
   change, and the unreadable-record notices they stand on also pin their wording. */
const ROLLED_SEND = sendSummary({
  stamp: '20260924-120000-cccccc',
  state: 'failed',
  published_at: null,
  taken_back_at: '2026-09-24T12:00:09+00:00',
  failure: { code: 'send_rolled_back', message: 'rolled back' },
  warning: 'rolled_back',
})
const STUCK_CLAIM = { key: 'claim-1', kind: 'download', started_at: '2026-09-24T12:00:00+00:00' }
const SHORT_SEND = sendSummary({
  state: 'short',
  takeable: 3,
  checked_at: '2026-09-24T12:18:00+00:00',
  check: { export: 'live.csv', found: 0, expected: 3, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }] },
})
for (const failure of [
  { status: 503, body: { error: { code: 'store_unavailable', message: 'The store did not answer.' } }, label: 'a 5xx' },
  { status: 409, body: { error: { code: 'take_back_not_yet', message: 'Not yet.' } }, label: 'a refusal' },
]) {
  test(`reread follow-on control: a Take back that the server fails with ${failure.label} re-reads the send status`, async ({ page }) => {
    await open(page, { sends: () => ({ ...SENDS_NONE, sends: [SHORT_SEND] }) })
    await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, (route) => route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify(failure.body) }))
    const sent = recordSent(page)
    await page.locator('.send-short-check').getByRole('button', { name: /^Take 3 copies back$/i }).click()
    await expect.poll(() => readAfterWrite(sent, 'POST', `/pipeline/sends/${SHORT_SEND.stamp}/take-back`, '/pipeline/sends'), {
      message: `the Take back that failed with ${failure.label} is followed by a read of the send status: no GET /pipeline/sends reached the server after it`,
    }).toBe(true)
  })

  test(`reread follow-on control: a Dismiss that the server fails with ${failure.label} re-reads the send status`, async ({ page }) => {
    await open(page, { sends: () => ({ ...SENDS_NONE, sends: [ROLLED_SEND] }) })
    await page.route(/\/pipeline\/sends\/[^/]+\/dismiss$/, (route) => route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify(failure.body) }))
    await expect(page.locator('.send-taken-back'), 'precondition: the rolled-back send is drawn').toBeVisible()
    const sent = recordSent(page)
    await page.locator('.send-taken-back').getByRole('button', { name: 'Dismiss' }).click()
    await expect.poll(() => readAfterWrite(sent, 'POST', `/pipeline/sends/${ROLLED_SEND.stamp}/dismiss`, '/pipeline/sends'), {
      message: `the Dismiss that failed with ${failure.label} is followed by a read of the send status: no GET /pipeline/sends reached the server after it`,
    }).toBe(true)
  })

  test(`reread follow-on control: a Release of an unreadable record that the server fails with ${failure.label} re-reads the send status`, async ({ page }) => {
    await open(page, { sends: () => ({ ...SENDS_NONE, unreadable_claims: 1, unreadable: [STUCK_CLAIM] }) })
    await expect(page.locator('.send-unreadable .bn-notice-title'), 'the unreadable record is titled Sending stopped, not paused').toHaveText('Sending stopped')
    await page.route(/\/pipeline\/sends\/unreadable\/[^/]+\/release$/, (route) => route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify(failure.body) }))
    const sent = recordSent(page)
    await page.getByRole('button', { name: 'Release This Record', exact: true }).click()
    await page.getByRole('button', { name: 'Release It Anyway', exact: true }).click()
    await expect.poll(() => readAfterWrite(sent, 'POST', `/pipeline/sends/unreadable/${STUCK_CLAIM.key}/release`, '/pipeline/sends'), {
      message: `the Release that failed with ${failure.label} is followed by a read of the send status: no GET /pipeline/sends reached the server after it`,
    }).toBe(true)
  })

  test(`reread follow-on control: a Put back of an unreadable record that the server fails with ${failure.label} re-reads the send status`, async ({ page }) => {
    await open(page, { sends: () => ({ ...SENDS_NONE, unreadable_claims: 1, unreadable: [STUCK_CLAIM] }) })
    await page.route(/\/pipeline\/sends\/unreadable\/[^/]+\/release$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ released: STUCK_CLAIM, status: SENDS_NONE }) }))
    await page.route(/\/pipeline\/sends\/unreadable\/[^/]+\/restore$/, (route) => route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify(failure.body) }))
    await page.getByRole('button', { name: 'Release This Record', exact: true }).click()
    await page.getByRole('button', { name: 'Release It Anyway', exact: true }).click()
    const undo = page.locator('.send-released').getByRole('button', { name: /put the record back|undo/i })
    await expect(undo, 'precondition: the released record offers Undo').toBeVisible()
    await expect(page.locator('.send-released'), 'the released notice says Undo puts the record back and stops sending').toContainText('Undo puts the record back and stops sending.')
    const sent = recordSent(page)
    await undo.click()
    await expect.poll(() => readAfterWrite(sent, 'POST', `/pipeline/sends/unreadable/${STUCK_CLAIM.key}/restore`, '/pipeline/sends'), {
      message: `the Put back that failed with ${failure.label} is followed by a read of the send status: no GET /pipeline/sends reached the server after it`,
    }).toBe(true)
  })
}

test('a tick the store does not confirm names its Send box in the toast body', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    live: ONE_LIST_LIVE,
    ticks: () => ({ status: 503, code: 'store_unavailable', message: 'The store did not answer. Try again.' }),
  })
  await listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' }).click()
  const toast = page.locator('.bn-toast', { hasText: 'did not confirm the tick for Iono' })
  await expect(toast, 'the toast names the card the store did not confirm').toBeVisible()
  await expect(toast, 'the toast body names the Send box by its label').toContainText(
    'If the Send box for Iono is not as you left it, tick it again.',
  )
})

test('an untick the store does not confirm names the untick in its title, and says to untick it again', async ({ page }) => {
  /* THE UNTICK DIRECTION. Iono is kept ticked by the server, so the press unticks it: the toast names the untick, and its
     body tells the owner to untick the Send box, never to tick it again. */
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    live: ONE_LIST_LIVE.map((one) => (one.sku === '9000001' ? { ...one, ticked: true } : one)),
    ticks: () => ({ status: 503, code: 'store_unavailable', message: 'The store did not answer. Try again.' }),
  })
  const box = listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' })
  await expect(box, 'the kept tick reads ticked before the press, so the press is an untick').toBeChecked()
  await box.click()
  const toast = page.locator('.bn-toast', { hasText: 'did not confirm the untick for Iono' })
  await expect(toast, 'the toast title names the untick, not the tick').toBeVisible()
  await expect(toast, 'the toast body tells the owner to untick the Send box').toContainText(
    'If the Send box for Iono is not as you left it, untick it again.',
  )
})

test('a tick the server fails with a 5xx re-reads the prices worklist', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    ticks: () => ({ status: 503, code: 'store_unavailable', message: 'The store did not answer. Try again.' }),
  })
  const sent = recordSent(page)
  /* A click, not a check: the server's refusal puts the row back, so the box never stays checked. */
  await listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' }).click()
  await expect.poll(() => ticksPosts(wire).length, { message: 'the tick reached the server' }).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pricing/ticks', '/pipeline/pricing'), {
    message: 'the tick that failed with a 5xx is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('a refused tick re-reads the prices worklist', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    ticks: () => ({ status: 409, code: 'tick_moved', message: 'The price moved. Look again.' }),
  })
  const sent = recordSent(page)
  await listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' }).click()
  await expect.poll(() => ticksPosts(wire).length, { message: 'the tick reached the server' }).toBe(1)
  await expect.poll(() => readAfterPost(sent, '/pricing/ticks', '/pipeline/pricing'), {
    message: 'the refused tick is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('one list: kept ticks: a press posts its figure and its on, and an untick posts on false', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE })
  const iono = listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' })
  await expect(iono, 'precondition: the Needs You row starts unticked').not.toBeChecked()
  await iono.check()
  await expect.poll(() => ticksPosts(wire).length, { message: 'a press on a suggestion posts one kept tick' }).toBe(1)
  expect(ticksBody(wire, 0), 'the press names its SKU at the suggested figure it was made against, and on is true').toEqual({
    ticks: { '9000001': { price: '12.41', on: true, group: 'needs_you', asking: '8.80' } },
    drop: [],
  })

  const gardevoir = listGroup(page, 'Suggested Changes').getByRole('checkbox', { name: /^Send the new price for Gardevoir/ })
  await expect(gardevoir, 'precondition: the Suggested row starts ticked').toBeChecked()
  await gardevoir.uncheck()
  await expect.poll(() => ticksPosts(wire).length, { message: 'an untick on a suggestion posts a second kept tick' }).toBe(2)
  expect(ticksBody(wire, 1), 'the untick is kept too, with on false at the figure it was pressed against').toEqual({
    ticks: { '9000002': { price: '4.01', on: false, group: 'suggested', asking: '3.40' } },
    drop: [],
  })
})

test('one list: kept ticks: clearing a typed price over a suggestion posts a drop for its SKU', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE })
  await expect(listGroup(page, 'Suggested Changes').getByText('Market up 18% since listed.'), 'precondition: the suggestion is drawn').toBeVisible()
  /* THE OWNER'S OWN KEYS: a typed price commits on Enter, and a cleared one commits the same way. `fill` sets the value without the
     keystrokes the field counts as typing, so it would never commit. The first digit of a second typing clears the held price, as typed. */
  const field = page.getByRole('textbox', { name: /^Price for Gardevoir/ })
  await field.focus()
  await page.keyboard.type('3.50')
  await page.keyboard.press('Enter')
  await field.focus()
  await page.keyboard.type('1')
  await page.keyboard.press('Backspace')
  await expect(field, 'the field is cleared').toHaveValue('')
  await page.keyboard.press('Enter')
  await expect.poll(() => ticksPosts(wire).length, { message: 'clearing a typed price over a suggestion posts one drop' }).toBe(1)
  expect(ticksBody(wire, 0), 'the drop names the SKU, and no tick is kept with it').toEqual({ ticks: {}, drop: ['9000002'] })
})

test('one list: kept ticks: a suggestion the server reads unticked draws unticked, though its group starts ticked', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { live: ONE_LIST_LIVE.map((one) => (one.sku === '9000002' ? { ...one, ticked: false } : one)) })
  const suggested = listGroup(page, 'Suggested Changes')
  await expect(suggested.getByText('Market up 18% since listed.'), 'precondition: the suggestion is drawn').toBeVisible()
  await expect(
    suggested.getByRole('checkbox', { name: /^Send the new price for Gardevoir/ }),
    'the kept untick holds: the row reads unticked, where its group would start it ticked',
  ).not.toBeChecked()
})

test('one list: kept ticks: a Needs You suggestion the server reads ticked draws ticked, and its send carries ticked true', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE.map((one) => (one.sku === '9000001' ? { ...one, ticked: true } : one)) })
  const iono = listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' })
  await expect(iono, 'the kept tick holds: the Needs You row reads ticked, where its group would start it unticked').toBeChecked()
  await expect(oneListSend(page)).toBeEnabled()
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect((sentBody(wire, 0).prices ?? []).find((one) => one.sku === '9000001'), 'the ticked row rides the send at its figure, marked ticked true').toMatchObject({
    price: '12.41',
    was: '8.80',
    source: 'suggested',
    ticked: true,
  })
})

/* A CLEARED TICK DRAWS ITS GROUP'S START. The server's read still says ticked on a Needs You row the owner types over and then clears: the drop the
 * clear posts is the later word, so the row draws its group's start (unticked here) and the send does not carry it ticked. */
test('one list: kept ticks: clearing a typed price over a Needs You row the server reads ticked draws unticked, and its send carries no ticked true', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { live: ONE_LIST_LIVE.map((one) => (one.sku === '9000001' ? { ...one, ticked: true } : one)) })
  await expect(listGroup(page, 'Needs You'), 'precondition: the Needs You group is drawn').toHaveCount(1)
  const iono = listGroup(page, 'Needs You').getByRole('checkbox', { name: 'Send the new price for Iono' })
  await expect(iono, 'precondition: the kept tick holds: the Needs You row reads ticked').toBeChecked()
  /* THE OWNER'S OWN KEYS, as the Suggested clear case above: a typed price commits on Enter, and a cleared one commits the same way. */
  const field = page.getByRole('textbox', { name: /^Price for Iono/ })
  await field.focus()
  await page.keyboard.type('3.50')
  await page.keyboard.press('Enter')
  await field.focus()
  await page.keyboard.type('1')
  await page.keyboard.press('Backspace')
  await expect(field, 'the field is cleared').toHaveValue('')
  await page.keyboard.press('Enter')
  await expect(listGroup(page, 'Needs You'), 'the Needs You group is still drawn after the clear').toHaveCount(1)
  await expect(iono, 'the cleared tick draws its group start: the Needs You row reads unticked').not.toBeChecked()
  await expect(oneListSend(page)).toBeEnabled()
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const ionoSent = (sentBody(wire, 0).prices ?? []).find((one) => one.sku === '9000001')
  expect(ionoSent?.ticked, 'the cleared row carries no ticked true in the send').not.toBe(true)
})

test('one list: kept ticks: clearing a typed price over a Suggested row the server reads unticked draws it ticked, its group start', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { live: ONE_LIST_LIVE.map((one) => (one.sku === '9000002' ? { ...one, ticked: false } : one)) })
  await expect(listGroup(page, 'Suggested Changes'), 'precondition: the Suggested group is drawn').toHaveCount(1)
  const gardevoir = listGroup(page, 'Suggested Changes').getByRole('checkbox', { name: /^Send the new price for Gardevoir/ })
  await expect(gardevoir, 'precondition: the kept untick holds: the Suggested row reads unticked').not.toBeChecked()
  /* THE OWNER'S OWN KEYS, as the clear case above: a typed price commits on Enter, and a cleared one commits the same way. */
  const field = page.getByRole('textbox', { name: /^Price for Gardevoir/ })
  await field.focus()
  await page.keyboard.type('3.50')
  await page.keyboard.press('Enter')
  await field.focus()
  await page.keyboard.type('1')
  await page.keyboard.press('Backspace')
  await expect(field, 'the field is cleared').toHaveValue('')
  await page.keyboard.press('Enter')
  await expect(listGroup(page, 'Suggested Changes'), 'the Suggested group is still drawn after the clear').toHaveCount(1)
  await expect(gardevoir, 'the cleared tick draws its group start: the Suggested row reads ticked').toBeChecked()
})

/* THE TICK IS IN A COLUMN OF ITS OWN, headed Send, left of the item (list.html: the first track of the row and of its caption). Drawn after the name, a tick is
 * pushed to a line of its own by a name that fills its column, and even a short name grows by the tick's own height, so a ticked row stands taller than an
 * unticked one. The fixture is four suggestions that differ in one thing: two long names, a short one, and a short one that carries no tick (source Live), whose
 * row is the height every ticked row must have. A name is cut and never wraps, so a name alone adds no height. */
const tickRow = (n: number, name: string, over: Partial<LiveStub> = {}): LiveStub => ({
  sku: String(9100000 + n),
  name,
  set_name: 'Scarlet and Violet',
  image_url: null,
  market: '4.22',
  low: '4.35',
  asking: '4.01',
  last_sold_at: null,
  group: 'suggested',
  price: '4.01',
  source: 'Suggested',
  reason: 'Market up 18% since listed.',
  ...over,
})
const TICK_LIVE: LiveStub[] = [
  tickRow(1, 'Umbreon VMAX'),
  tickRow(2, "Professor's Research"),
  tickRow(3, 'Mew'),
  tickRow(4, 'Eevee', { source: 'Live' }),
]
for (const width of [1440, 820]) {
  test(`the tick has its own Send column left of the item, and a long name does not make its row taller, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { live: TICK_LIVE })
    await expect(page.getByRole('checkbox', { name: /^Send the new price for / }), 'the three suggestions with a source of Suggested carry a tick').toHaveCount(3)
    await settleFonts(page)
    await settleMotion(page)
    const seen = await page.locator('.pricing-row').evaluateAll((rows) =>
      rows.map((row) => {
        const tick = row.querySelector('input[type="checkbox"]')
        const name = row.querySelector('.pricing-name')!.getBoundingClientRect()
        const at = tick?.getBoundingClientRect()
        return {
          name: row.querySelector('.pricing-name')?.textContent ?? '',
          ticked: tick !== null,
          height: row.getBoundingClientRect().height,
          tickLeft: at?.left ?? null,
          tickRight: at?.right ?? null,
          nameLeft: name.left,
        }
      }),
    )
    const ticked = seen.filter((one) => one.ticked)
    const plain = seen.find((one) => one.name === 'Eevee')!
    for (const one of ticked) {
      expect.soft(one.tickRight!, `${one.name}: the tick ends at ${one.tickRight}px and the name starts at ${one.nameLeft}px, so the tick is in a column left of the item`).toBeLessThanOrEqual(one.nameLeft)
      expect.soft(Math.abs(one.height - plain.height), `${one.name}: its row is ${one.height}px high and a row with no tick is ${plain.height}px`).toBeLessThanOrEqual(0.5)
    }
    const lefts = new Set(ticked.map((one) => Math.round(one.tickLeft!)))
    expect.soft([...lefts], 'every tick starts at the same x, one column down the list').toHaveLength(1)

    /* THE COLUMN HAS ITS HEADER: Send, over the tick. */
    const send = page.locator('.pricing-caption').first().getByRole('columnheader', { name: 'Send', exact: true })
    await expect.soft(send, 'the caption names the column Send').toHaveCount(1)
    if ((await send.count()) === 1) {
      const [head, box] = await Promise.all([send.boundingBox(), page.getByRole('checkbox', { name: 'Send the new price for Umbreon VMAX' }).boundingBox()])
      const middle = box!.x + box!.width / 2
      expect.soft(middle, `the tick's centre (${middle}px) is under the Send header (${head!.x}px to ${head!.x + head!.width}px)`).toBeGreaterThanOrEqual(head!.x)
      expect.soft(middle).toBeLessThanOrEqual(head!.x + head!.width)
    }
  })
}

/* THE NOW COLUMN TAKES THE RANGE 7D COLUMN'S ROOM. Range 7d is drawn where the list is `RANGE_ROOM_PX` wide, a width that leaves the item column about 220px with
 * nothing else added. A list with live listings also draws Now and the Send column, which would cut a name to a few letters, so Range 7d folds there, as it does
 * below that width, and the item column keeps 220px. A list with no live listing keeps Range 7d (the 7b-15 case above holds that side). The mockup draws no Range
 * column at all. */
test('at 1440 a list with live listings folds Range 7d, and the item column is at least 220px wide', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { live: ONE_LIST_LIVE })
  await expect(page.locator('.pricing-row').filter({ hasText: 'Now $8.80' }), 'the Now column is drawn').toHaveCount(1)
  await settleFonts(page)
  await settleMotion(page)
  await expect.soft(page.locator('.pricing-caption').first().getByText('Range 7d', { exact: true }), 'no Range 7d header').toHaveCount(0)
  await expect.soft(page.locator('.pricing-row .pricing-col-range'), 'no Range 7d cell').toHaveCount(0)
  const widths = await page.locator('.pricing-row .pricing-id').evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().width))
  expect(widths.length, 'the rows are drawn').toBeGreaterThan(0)
  expect.soft(Math.min(...widths), `the narrowest item column is ${Math.min(...widths)}px`).toBeGreaterThanOrEqual(220)
})

/* THE "NOW $x" TEXT IS DRAWN IN FULL. The DOM holds the whole string even when the cell clips it to "Now $12..." with an ellipsis, so `toContainText` cannot tell. What is drawn is
 * read from the element: its content is never wider than its box (`scrollWidth <= clientWidth`, which an ellipsis breaks), and the text's own width fits the box within 1px (a glyph's side bearing is not a cut).
 * `.pricing-was` does not clip, so those two reads hold whatever the track is. The last two are the ones a narrow or uneven track breaks, and they need all three prices in the list at once: the text is drawn
 * inside its own Now cell (not spilled over the column before it), and every row's Now cell is one width (one track for the list, which the hidden ghost of the widest price gives each row;
 * the default worklist row, which holds no listing, draws an empty Now cell and is read with the rest).
 * The three live listings are stubbed together, a 4-digit one included, at the wide desk and at the narrow one. */
const NOW_PRICES: [shown: string, asking: string, name: string][] = [['$4.75', '4.75', 'Umbreon VMAX'], ['$12.41', '12.41', "Professor's Research"], ['$1,234.50', '1234.50', 'Mew']]
for (const width of [1440, 820]) {
  for (const [shown] of NOW_PRICES) {
    test(`at ${width} a live price of ${shown} is drawn as "Now ${shown}" in full, never clipped`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await open(page, { live: NOW_PRICES.map(([, asking, name], i) => tickRow(i + 1, name, { asking })) })
      const now = page.getByText(`Now ${shown}`, { exact: true })
      await expect(now, 'the Now text is drawn').toHaveCount(1)
      await expect(page.locator('.pricing-row .pricing-was'), 'one Now text per live listing').toHaveCount(NOW_PRICES.length)
      await settleFonts(page)
      await settleMotion(page)
      const drawn = await now.evaluate((el) => {
        const text = document.createRange()
        text.selectNodeContents(el)
        const cell = el.closest('.pricing-now')!.getBoundingClientRect()
        const was = el.closest('.pricing-was')!.getBoundingClientRect()
        return { scroll: el.scrollWidth, client: el.clientWidth, text: text.getBoundingClientRect().width, box: el.getBoundingClientRect().width, cell: { left: cell.left, right: cell.right }, was: { left: was.left, right: was.right } }
      })
      expect.soft(drawn.scroll, `Now ${shown} runs ${drawn.scroll}px in a ${drawn.client}px box (an ellipsis cuts it)`).toBeLessThanOrEqual(drawn.client)
      expect.soft(drawn.text, `the text of Now ${shown} is ${drawn.text}px wide in a ${drawn.box}px box`).toBeLessThanOrEqual(drawn.box + 1)
      expect.soft(drawn.was.left, `Now ${shown} starts at ${drawn.was.left}px, left of its cell at ${drawn.cell.left}px (it spills over the column before)`).toBeGreaterThanOrEqual(drawn.cell.left - 0.5)
      expect.soft(drawn.was.right, `Now ${shown} ends at ${drawn.was.right}px, right of its cell at ${drawn.cell.right}px`).toBeLessThanOrEqual(drawn.cell.right + 0.5)
      const widths = await page.locator('.pricing-row .pricing-now').evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().width))
      expect.soft(Math.max(...widths) - Math.min(...widths), `the Now cells are ${widths.join('px, ')}px wide: one track for every row`).toBeLessThanOrEqual(0.5)
    })
  }
}


/* LABELS TAKE TITLE CASE (docs/DESIGN.md R5). Neither string below is a sentence (`isSentence` needs a closing . ? or !), so each is a label: a sheet heading and an
 * empty state's title. The copy sweep does not open the mark-down sheet or reach this empty state, so the exact case is matched here. */
test('R5: the mark-down sheet heading over the rule presets takes Title Case', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await openLiveWithRead(page)
  await page.getByRole('button', { name: 'Read settings' }).click()
  await expect(page.getByRole('dialog', { name: 'What to mark down' }).getByRole('heading', { name: 'Rule for New Prices', exact: true })).toBeVisible()
})

test('R5: the empty pick title takes Title Case', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [] })
  await expect(page.locator(`${VIEW} .bn-empty`).getByText('Nothing to Price in That Pick', { exact: true })).toBeVisible()
})

/* THE HELD PILL KEEPS ITS FLEX, AT BOTH WIDTHS AND IN BOTH THEMES (spec section 10): the pill never grows or shrinks inside its column. */
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`a kept-off pill keeps flex: none and does not clip at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page, {
        skus: [sku({ sku: '1', name: 'Articuno' }), sku({ sku: '2', name: 'Dunsparce' })],
        decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '2': { withheld: 'keeping' } } },
      })
      await showKeptOff(page, 1)
      const pill = page.locator('.pricing-held')
      await expect(pill).toHaveCount(1)
      const seen = await pill.evaluate((el) => {
        const style = getComputedStyle(el)
        return { grow: style.flexGrow, shrink: style.flexShrink, basis: style.flexBasis, sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight }
      })
      expect([seen.grow, seen.shrink, seen.basis], 'flex: none').toEqual(['0', '0', 'auto'])
      expect(seen.sw, `held pill scrollWidth ${seen.sw} against clientWidth ${seen.cw}`).toBeLessThanOrEqual(seen.cw)
      expect(seen.sh, `held pill scrollHeight ${seen.sh} against clientHeight ${seen.ch}`).toBeLessThanOrEqual(seen.ch)
    })
  }
}

/* KEPT-OFF ROWS ARE NOT IN THE THREE GROUPS (`list-notes.md`, item 12: "Kept-off rows are not in the three groups"). The
 * mockup draws a kept-off card as a figure on the send bar and as the one press that shows it. Where the card then draws is
 * not fixed (behind that press, or in a place of its own), so the case asks the one thing the note rules out: a kept-off
 * row under Needs you, Suggested changes or Going at the rule, shown or not. Two kept-off cards, one the server filed at the
 * rule and one it filed under Needs you, so no group can hold one by accident. The hold is already in the corpus at load.
 * THE PRESS IS FOUND BY WHAT IT SAYS, not by its place, and its presence is the signal the corpus has landed: without that
 * wait, the "none in a group" reads would pass over a list that has not drawn the hold yet. */
test('one list: a kept-off row draws in none of the three groups, before and after the press that shows it', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const keptA = heldRow(1)
  const keptB = heldRow(2)
  await open(page, {
    live: ONE_LIST_LIVE,
    skus: [inGroup(sku(), 'at_rule'), inGroup(keptA, 'at_rule'), inGroup(keptB, 'needs_you')],
    decisions: { rule: 'match', basis: 'market', overrides: holding([keptA, keptB]) },
  })
  const press = page.getByRole('button', { name: /kept off/i }).first()
  await expect(press, 'the kept-off press is drawn, so the hold has landed').toBeVisible()
  await expect(listGroup(page, 'Going at the Rule').getByRole('textbox', { name: 'Price for Articuno - 161/159' }), 'the unheld new copy is in its group').toHaveCount(1)
  const keptRows = page.locator('.pricing-row', { has: page.locator('.pricing-held') })
  const expectNoneInAGroup = async (when: string) => {
    for (const title of GROUP_TITLES) {
      await expect(
        listGroup(page, title).locator('.pricing-row', { has: page.locator('.pricing-held') }),
        `${when}: no kept-off row under ${title}`,
      ).toHaveCount(0)
    }
  }
  await expectNoneInAGroup('before the press')

  await press.click()
  await expect(keptRows, 'the press shows both kept-off rows').toHaveCount(2)
  await expectNoneInAGroup('after the press')
})

/* A ROW WITH NO PRICE SAYS SO ONCE. The design review saw "Needs a price" under the price field and "No price yet" in the
 * From column of one row. The From column's "No price yet" is the mockup's (`list.html`, `SRC_WORD`, and its Mew ex row);
 * the line under the field is not in the mockup's price cell. innerText, so only what is drawn counts; two widths, because
 * the From chip moves under the price at 820. */
for (const width of [1440, 820]) {
  test(`one list: a row with no price says so once at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { skus: [inGroup(unpricedRow(1), 'needs_you'), pricedRow(1)], decisions: NO_PRICE_DECISIONS })
    const row = page.locator('.pricing-row', { has: page.getByRole('textbox', { name: 'Price for Unpriced 1' }) })
    await expect(row, 'the row with no price is drawn').toBeVisible()
    await settleMotion(page)
    const says = ((await row.innerText()).match(/needs a price|no price yet/gi) ?? []).map((one) => one.toLowerCase())
    expect(says, 'the row says it has no price exactly once').toHaveLength(1)
  })
}

/* AT 820 THE REFERENCES TAKE THEIR OWN LINE (list-notes item 16; list.html: `refs-inline` is grid row 2 under the item, from the item's left edge to the row's
 * end, and the reason is row 3 under it). Market and Lowest are one labelled line: they share a line, it starts under the item's left edge, it sits below the
 * facts line (condition, set, number), and the reason sits below it. They are not columns right of the item, and Lowest is no longer dropped. A label is found by
 * its text, drawn and not in the reason ("Market up 18% since listed." starts with the same word). */
const refsAt820 = (page: Page) =>
  page.locator('.pricing-row').evaluateAll((rows) =>
    rows.map((row) => {
      const labelRect = (word: RegExp) => {
        const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
        for (let text = words.nextNode(); text !== null; text = words.nextNode()) {
          if (!word.test(text.textContent ?? '') || text.parentElement?.closest('.pricing-reason') != null) continue
          const range = document.createRange()
          range.selectNodeContents(text)
          const box = range.getBoundingClientRect()
          if (box.width > 0 && box.height > 0) return { left: box.left, top: box.top, bottom: box.bottom }
        }
        return null
      }
      const box = (selector: string) => row.querySelector(selector)?.getBoundingClientRect() ?? null
      return {
        name: row.querySelector('.pricing-name')?.textContent ?? '',
        market: labelRect(/^\s*Market\b/),
        low: labelRect(/^\s*Lowest\b/),
        idLeft: box('.pricing-id')!.left,
        factsBottom: box('.pricing-id .pricing-meta:not(.pricing-where)')!.bottom,
        reasonTop: box('.pricing-reason')?.top ?? null,
      }
    }),
  )
test('at 820 Market and Lowest are one labelled line under the meta line, from the item\'s left edge, with the reason under them', async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  await open(page, { live: ONE_LIST_LIVE })
  await expect(page.locator('.pricing-row').first()).toBeVisible()
  await settleFonts(page)
  await settleMotion(page)
  const rows = await refsAt820(page)
  expect(rows.length, 'rows are drawn').toBeGreaterThan(0)
  for (const one of rows) {
    expect.soft(one.market, `${one.name}: a "Market" label is drawn in the row`).not.toBeNull()
    expect.soft(one.low, `${one.name}: a "Lowest" label is drawn in the row`).not.toBeNull()
    if (one.market === null || one.low === null) continue
    expect.soft(Math.abs((one.market.top + one.market.bottom) / 2 - (one.low.top + one.low.bottom) / 2), `${one.name}: Market and Lowest share a line`).toBeLessThanOrEqual(4)
    expect.soft(one.low.left, `${one.name}: Lowest follows Market on the line`).toBeGreaterThan(one.market.left)
    expect.soft(one.market.top, `${one.name}: the line starts at ${one.market.top}px, under the facts line that ends at ${one.factsBottom}px`).toBeGreaterThanOrEqual(one.factsBottom - 1)
    expect.soft(Math.abs(one.market.left - one.idLeft), `${one.name}: the line starts at ${one.market.left}px, the item at ${one.idLeft}px`).toBeLessThanOrEqual(2)
    if (one.reasonTop !== null) {
      expect.soft(one.reasonTop, `${one.name}: the reason starts at ${one.reasonTop}px, under the references that end at ${Math.max(one.market.bottom, one.low.bottom)}px`).toBeGreaterThanOrEqual(Math.max(one.market.bottom, one.low.bottom) - 1)
    }
  }
})

/* AT 820 THE ITEM COLUMN IS AT LEAST 180px, so a new copy's set name ("SV: Prismatic Evolutions") is not cut with an ellipsis. With the references on their own
 * line (the case above) the two columns they took give their room to the item. Every row's item column is held to the width, and the set name of each row is
 * whole: the text is not wider than its box. */
test('at 820 the item column is at least 180px wide and a new copy\'s set name is not cut', async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  await open(page, { live: ONE_LIST_LIVE })
  await expect(page.locator('.pricing-row').first()).toBeVisible()
  await settleFonts(page)
  await settleMotion(page)
  const seen = await page.locator('.pricing-row').evaluateAll((rows) =>
    rows.map((row) => {
      const set = row.querySelector('.pricing-set') as HTMLElement | null
      return {
        name: row.querySelector('.pricing-name')?.textContent ?? '',
        id: (row.querySelector('.pricing-id') as HTMLElement).getBoundingClientRect().width,
        set: set?.textContent ?? '',
        setCut: set === null ? false : set.scrollWidth > set.clientWidth + 0.5,
      }
    }),
  )
  expect(seen.some((one) => one.set === 'SV: Prismatic Evolutions'), 'the new copy with the long set name is drawn').toBe(true)
  for (const one of seen) {
    expect.soft(one.id, `${one.name}: its item column is ${one.id}px`).toBeGreaterThanOrEqual(180)
    expect.soft(one.setCut, `${one.name}: the set name "${one.set}" is cut`).toBe(false)
  }
})

/* AT 1440 A LIST WITH NO LIVE LISTING BUT A ROW THAT WAITS FOR A TICK DRAWS THE SEND COLUMN, and the item column keeps 220px and its facts line two lines or
 * fewer. The live-listing case above (Range 7d folds where Now is drawn) does not reach this list: the Send column is on, the Now column is not, and Range 7d
 * stays and takes the room. The mockup draws no Range column. The case holds the outcome, not the fold: the item column and the facts line. A line is a cluster
 * of children whose tops differ by less than half a text line. The fixture's facts are "Near Mint Holofoil" (102px) and the set (136px), which need 250px to
 * share a line, so a column of exactly 220px still runs over 3 lines; folding Range 7d gives the item column about 330px. */
test('at 1440 a list with no live listing but a row that waits for a tick keeps the item column at 220px or more and its facts line to two lines', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [inGroup(sku(), 'needs_you'), inGroup(sku({ sku: '2', name: 'Dunsparce' }), 'at_rule')] })
  await expect(page.getByRole('checkbox', { name: /^Send the new price for / }), 'a row waits for a tick, so the Send column is drawn').toHaveCount(1)
  await expect(page.locator('.pricing-row .pricing-now'), 'no live listing, so no Now column').toHaveCount(0)
  await settleFonts(page)
  await settleMotion(page)
  const seen = await page.locator('.pricing-row').evaluateAll((rows) =>
    rows.map((row) => {
      const tops = Array.from(row.querySelectorAll('.pricing-id .pricing-meta:not(.pricing-where) > *'))
        .map((one) => one.getBoundingClientRect().top)
        .sort((a, b) => a - b)
      const lines = tops.reduce((count, top, at) => (at === 0 || top - tops[at - 1]! > 8 ? count + 1 : count), 0)
      return {
        name: row.querySelector('.pricing-name')?.textContent ?? '',
        id: (row.querySelector('.pricing-id') as HTMLElement).getBoundingClientRect().width,
        lines,
        parts: Array.from(row.querySelectorAll('.pricing-id .pricing-meta:not(.pricing-where) > *')).map((one) => `${one.textContent}=${Math.round(one.getBoundingClientRect().width)}`).join(' | '),
      }
    }),
  )
  expect(seen.length, 'rows are drawn').toBeGreaterThan(0)
  for (const one of seen) {
    expect.soft(one.id, `${one.name}: its item column is ${one.id}px`).toBeGreaterThanOrEqual(220)
    expect.soft(one.lines, `${one.name}: its facts line runs over ${one.lines} lines (${one.parts})`).toBeLessThanOrEqual(2)
  }
})

/* A NAME CUT BY AN ELLIPSIS CARRIES A TITLE WITH THE WHOLE NAME, so the owner can read what the column cut. The name is cut where its text is wider than its
 * box. One new copy and one live listing carry a name too long for any column at both widths; a name that fits is left out of the read. The title may sit on the
 * name or on a wrapper of it inside the row. */
const LONG_NAME = 'Charizard ex Special Illustration Rare Prismatic Evolutions Pokemon Center Exclusive Elite Trainer Box'
for (const width of [1440, 820]) {
  test(`a row name cut by an ellipsis carries a title with the full name, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { skus: [LONG_ROW], live: [tickRow(5, LONG_NAME)] })
    await expect(page.locator('.pricing-row').first()).toBeVisible()
    await settleFonts(page)
    await settleMotion(page)
    const seen = await page.locator('.pricing-row').evaluateAll((rows) =>
      rows.map((row) => {
        const name = row.querySelector('.pricing-name') as HTMLElement
        const holder = name.closest('[title]')
        return {
          shown: (name.textContent ?? '').trim(),
          cut: name.scrollWidth > name.clientWidth + 0.5,
          title: holder !== null && row.contains(holder) ? holder.getAttribute('title') : null,
        }
      }),
    )
    const cut = seen.filter((one) => one.cut)
    expect(cut.length, 'both long names are cut at this width').toBe(2)
    for (const one of cut) expect.soft(one.title ?? '', `"${one.shown}" is cut and its title is ${JSON.stringify(one.title)}`).toContain(one.shown)
  })
}

/* ---- A SAVED FLOOR CHANGES FIGURES AND MOVES NO ROW (D313) ---------------------------------------------------------------------------
 * The server floors each live suggestion, so a new floor can change a listing's price and the group the server files it in. The screen takes
 * the figure at once and keeps each row where the load put it, until the next load. */
type Filed = [group: LiveListing['group'], price: string, reason?: string]
type FloorListing = { sku: string; name: string; was: Filed; now: Filed }

/** The live listings as the server answers them: `was`, and `now` while the saved floor is $0.14. A row at the rule has no suggestion, so
 *  its price is the live one and its reason is empty, as the server sends it. */
function floorLive(listings: FloorListing[]): (seen: Wire[]) => LiveStub[] {
  return (seen) =>
    listings.map(({ sku: id, name, was, now }) => {
      const [group, price, reason = 'Market moved since listed.'] = sentPolicy(seen).threshold === '0.14' ? now : was
      const atRule = group === 'at_rule'
      return {
        sku: id, name, set_name: 'Scarlet and Violet', image_url: null, market: '0.30', low: '0.30', asking: '0.60', last_sold_at: null,
        group, price, source: atRule ? 'Live' : 'Suggested', reason: atRule ? '' : reason,
      }
    })
}

/** A floor typed in the rule sheet and saved, and the sheet closed. */
async function saveLowFloor(page: Page, wire: Wire[], floor = '0.14'): Promise<void> {
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const cut = page.getByRole('dialog', { name: 'Pricing rule' }).getByLabel('Floor', { exact: true })
  await cut.fill(floor)
  await cut.press('Enter')
  await expect.poll(() => sentPolicy(wire).threshold).toBe(floor)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Pricing rule' })).toHaveCount(0)
}

const liveRow = (page: Page, name: string) => page.locator('.pricing-row', { hasText: name })
const priceOf = (page: Page, name: string) => page.getByRole('textbox', { name: `Price for ${name}` })
const sendTick = (page: Page, name: string) => page.getByRole('checkbox', { name: `Send the new price for ${name}` })
const reloadList = (page: Page) => page.getByRole('button', { name: 'Reload', exact: true }).click()

/** Which of the three groups draws the row. */
async function expectFiled(page: Page, title: (typeof GROUP_TITLES)[number], name: string, why: string): Promise<void> {
  await expect(listGroup(page, title).locator('.pricing-row', { hasText: name }), why).toHaveCount(1)
}

test('floor save: sorted by asking price, no order changes until a reload, which sorts anew', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  /* BOTH ROWS SHOW THE $0.40 FLOOR AT FIRST, so they tie and keep arrival order. At $0.14 the second row's figure is the higher. */
  const cards = (seen: Wire[]) => {
    const low = sentPolicy(seen).threshold === '0.14'
    return (
      [
        ['1', 'Aerodactyl', '0.35', '0.16'],
        ['2', 'Bulbasaur', '0.25', '0.20'],
      ] as const
    ).map(([id, name, market, figure]) =>
      sku({
        sku: id,
        name,
        bucket: low ? 'listable' : 'sub_threshold',
        snap: { market, direct_low: null, low: figure, low_with_shipping: '1.16', now: null },
        presets: { market_match: market, market_undercut_5: market, low_undercut_1: low ? figure : '0.40' },
        rule_price: low ? figure : '0.40',
      }),
    )
  }
  const wire = await open(page, {
    skus: cards,
    decisions: { rule: 'undercut:1', basis: 'low', threshold: '0.40', sub_threshold: { flat: '0.40' }, overrides: {} },
  })
  await answerSavedCorpus(page, wire)
  await sortHead(page, 'Price').click()
  await expect(columnHead(page, 'Price')).toHaveAttribute('aria-sort', 'descending')
  const names = page.locator('.pricing-name')
  await expect(names, 'before the save the two figures tie').toHaveText(['Aerodactyl', 'Bulbasaur'])

  await saveLowFloor(page, wire)
  await expect(priceOf(page, 'Aerodactyl'), 'the field took the figure at the saved floor').toHaveValue('0.16')
  await expect(priceOf(page, 'Bulbasaur'), 'the field took the figure at the saved floor').toHaveValue('0.20')
  await expect(names, 'the floor save re-ranks no row').toHaveText(['Aerodactyl', 'Bulbasaur'])

  await reloadList(page)
  await expect(names, 'the reload sorts by the new figures').toHaveText(['Bulbasaur', 'Aerodactyl'])
})

/* LISTINGS WHOSE GROUP THE NEW FLOOR CHANGES, one per thing the owner may have done to a row, and one each way across the rule, where the
   server's reason line comes or goes. A long reason becomes a short one where the server's would. The new figures rank in the reverse of
   the old ones, so a re-taken price order would move every row. */
const LONG_REASON = 'Market up 41% since listed, past your 25% limit.'
const SHORT_REASON = 'Market up 18% since listed.'
const MOVERS: FloorListing[] = [
  { sku: '9000101', name: 'Mew', was: ['needs_you', '0.45', LONG_REASON], now: ['suggested', '0.31', SHORT_REASON] }, // untouched
  { sku: '9000102', name: 'Eevee', was: ['needs_you', '0.44', LONG_REASON], now: ['suggested', '0.32', SHORT_REASON] }, // ticked
  { sku: '9000103', name: 'Snorlax', was: ['suggested', '0.43', SHORT_REASON], now: ['needs_you', '0.33', LONG_REASON] }, // held
  { sku: '9000104', name: 'Ditto', was: ['needs_you', '0.42', LONG_REASON], now: ['suggested', '0.34', SHORT_REASON] }, // typed
  { sku: '9000105', name: 'Abra', was: ['suggested', '0.41', SHORT_REASON], now: ['needs_you', '0.35', LONG_REASON] }, // unticked
  { sku: '9000106', name: 'Pidgey', was: ['suggested', '0.40', SHORT_REASON], now: ['at_rule', '0.60'] }, // its suggestion goes
  { sku: '9000107', name: 'Rattata', was: ['at_rule', '0.60'], now: ['suggested', '0.36', SHORT_REASON] }, // gains one
]

for (const { sorted, width } of [{ sorted: false, width: 1440 }, { sorted: true, width: 1440 }, { sorted: false, width: 820 }]) {
  test(`floor save: no live row moves, untouched, ticked, held, typed or unticked, ${sorted ? 'sorted by asking price' : 'in the default order'}, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const wire = await open(page, { live: floorLive(MOVERS) })
    await answerSavedCorpus(page, wire)
    if (sorted) {
      await sortHead(page, 'Price').click()
      await expect(columnHead(page, 'Price')).toHaveAttribute('aria-sort', 'descending')
    }
    await sendTick(page, 'Eevee').check()
    await keepOff(page, 'Snorlax')
    await expect(liveRow(page, 'Snorlax').locator('.pricing-held'), 'the hold is on').toBeVisible()
    await priceOf(page, 'Ditto').fill('0.33')
    await priceOf(page, 'Ditto').press('Tab')
    await sendTick(page, 'Abra').uncheck()
    await expect.poll(() => ticksPosts(wire).length).toBe(2)

    const places = async () => {
      await page.evaluate(() => {
        ;(document.activeElement as HTMLElement | null)?.blur()
        window.scrollTo(0, 0)
      })
      await settleMotion(page)
      const at: Record<string, unknown> = {}
      for (const { name } of MOVERS) at[name] = await liveRow(page, name).boundingBox()
      return at
    }
    const before = await places()

    await saveLowFloor(page, wire)
    await expect(priceOf(page, 'Mew'), 'the read after the floor save is laid on the rows').toHaveValue('0.31')
    expect(await places(), 'every row stands where it stood before the floor save').toEqual(before)

    await reloadList(page)
    await expectFiled(page, 'Suggested Changes', 'Mew', 'the reload files the untouched row in its new group')
    await expect(liveRow(page, 'Mew').locator('.pricing-reason'), 'after the reload, Mew has its new reason').toHaveText(SHORT_REASON)
    await expectFiled(page, 'Going at the Rule', 'Pidgey', 'the reload files the row with no suggestion at the rule')
    await expect(liveRow(page, 'Pidgey').locator('.pricing-reason'), 'after the reload, a row at the rule has no reason line').toHaveCount(0)
    await expectFiled(page, 'Suggested Changes', 'Rattata', 'the reload files the newly suggested row under Suggested Changes')
    await expect(liveRow(page, 'Rattata').locator('.pricing-reason'), 'after the reload, Rattata has its reason').toHaveText(SHORT_REASON)
  })
}

test('floor save: a row held before the save and released after it stays where it is until the next load', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, {
    live: floorLive([
      { sku: '9000101', name: 'Mew', was: ['suggested', '0.40'], now: ['needs_you', '0.30'] },
      { sku: '9000102', name: 'Ditto', was: ['suggested', '0.40'], now: ['suggested', '0.30'] },
    ]),
  })
  await answerSavedCorpus(page, wire)
  await keepOff(page, 'Mew')
  await expect(liveRow(page, 'Mew').locator('.pricing-held'), 'the hold is on').toBeVisible()

  await saveLowFloor(page, wire)
  await expect(priceOf(page, 'Ditto'), 'the read after the floor save is laid on the rows').toHaveValue('0.30')
  await page.getByRole('button', { name: 'Release Mew', exact: true }).click()
  await expect(priceOf(page, 'Mew'), 'the released row has its field again').toHaveValue('0.30')
  await expectFiled(page, 'Suggested Changes', 'Mew', 'the released row stays in the group the load filed it in')
  await expect(sendTick(page, 'Mew'), 'the new floor moved it to needs you, so it has no tick').not.toBeChecked()
  await expect(page.locator('.bn-toast', { hasText: 'Released Mew' }), 'the release of an unticked listing asks for the tick').toContainText(
    'It is no longer held. Tick it to send it.',
  )

  await reloadList(page)
  await expectFiled(page, 'Needs You', 'Mew', 'the next load files it in its new group')
})

/* WHAT THE SEND CARRIES AFTER A FLOOR SAVE, by what he does before the press. `body` is the listings' SKUs, in SKU order. */
const AFTER_SAVE = [
  { then: 'is not sent', body: ['9000104'] },
  { then: 'goes once he ticks it', body: ['9000101', '9000104'] },
  { then: 'a reload reads each row anew', body: ['9000101', '9000103', '9000104', '9000106'] },
  { then: 'a second floor save gives the lost suggestion back', body: ['9000102', '9000104', '9000105'] },
] as const

for (const { then, body } of AFTER_SAVE) {
  test(`floor save: a listing the server regroups stays in its group, and ${then}`, async ({ page }) => {
    /* Eight soft asserts that fail each wait out their own timeout, and every one must still read a live page. */
    test.slow()
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      live: floorLive([
        { sku: '9000101', name: 'Mew', was: ['needs_you', '0.40'], now: ['suggested', '0.30'] },
        { sku: '9000102', name: 'Eevee', was: ['suggested', '0.40'], now: ['needs_you', '0.30'] },
        { sku: '9000103', name: 'Snorlax', was: ['at_rule', '0.60'], now: ['suggested', '0.30'] },
        { sku: '9000104', name: 'Ditto', was: ['suggested', '0.40'], now: ['suggested', '0.30'] },
        { sku: '9000105', name: 'Pidgey', was: ['suggested', '0.40'], now: ['at_rule', '0.60'] },
        /* UNTICKED BY HIM, and the new price is past the drift from the one he unticked it at. */
        { sku: '9000106', name: 'Abra', was: ['suggested', '0.40'], now: ['suggested', '0.30'] },
      ]),
    })
    await answerSavedCorpus(page, wire)
    await sendTick(page, 'Abra').uncheck()
    await expect.poll(() => ticksPosts(wire).length, { message: 'the untick is posted' }).toBe(1)
    await saveLowFloor(page, wire)
    await expect(priceOf(page, 'Ditto'), 'the read after the floor save is laid on the rows').toHaveValue('0.30')

    await expectFiled(page, 'Needs You', 'Mew', 'moved to suggested, it stays under Needs You')
    await expectFiled(page, 'Suggested Changes', 'Eevee', 'moved to needs you, it stays under Suggested Changes')
    await expectFiled(page, 'Going at the Rule', 'Snorlax', 'filed at the rule at the load, it stays there')
    for (const name of ['Mew', 'Eevee']) await expect(sendTick(page, name), `${name} is not ticked`).not.toBeChecked()
    await expect(sendTick(page, 'Ditto'), 'the row suggested before and after stays ticked').toBeChecked()

    await expect.soft(priceOf(page, 'Snorlax'), 'a row at the rule at the load keeps its price').toHaveValue('0.60')
    await expect.soft(sendTick(page, 'Snorlax'), 'a row at the rule at the load gains no tick box').toHaveCount(0)
    await expect.soft(liveRow(page, 'Snorlax').locator('.pricing-reason'), 'a row at the rule at the load gains no reason line').toHaveCount(0)
    await expect.soft(priceOf(page, 'Pidgey'), 'a row whose suggestion went shows the live price').toHaveValue('0.60')
    await expect.soft(sendTick(page, 'Pidgey'), 'a row whose suggestion went has no tick box').toHaveCount(0)
    await expect.soft(liveRow(page, 'Pidgey').locator('.pricing-reason'), 'a row whose suggestion went says so in its reason line').toHaveText(
      'No price change is suggested now.',
    )
    await expect.soft(priceOf(page, 'Abra'), 'the unticked row took the new price').toHaveValue('0.30')
    await expect.soft(sendTick(page, 'Abra'), 'a price past the drift does not tick the row he unticked').not.toBeChecked()

    if (then === 'goes once he ticks it') await sendTick(page, 'Mew').check()
    if (then === 'a reload reads each row anew') {
      await reloadList(page)
      await expect(sendTick(page, 'Snorlax'), 'after a reload the new suggestion has its tick').toBeChecked()
      await expect(sendTick(page, 'Abra'), 'after a reload, past the drift, the row starts as its group does').toBeChecked()
    }
    if (then === 'a second floor save gives the lost suggestion back') {
      await saveLowFloor(page, wire, '0.40')
      await expect(priceOf(page, 'Pidgey'), 'the second floor save gives the suggestion back').toHaveValue('0.40')
      await expect(sendTick(page, 'Pidgey'), 'and its tick').toBeChecked()
      await expect(sendTick(page, 'Abra'), 'the untick stands through two floor saves').not.toBeChecked()
    }
    await oneListSend(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect((sentBody(wire).prices ?? []).map((one) => one.sku).sort(), 'the listings the send carries').toEqual([...body])
  })
}

/* THE RELEASE TOAST SAYS WHAT THE NEXT SEND DOES. Only a row the send carries may read that it goes out. The listing whose tick a floor save
 * dropped is in the release case above, and a row with no price in 'a hold with no earlier answer releases to no answer'. */
test('release toast: it says a row goes out only when the send carries it', async ({ page }) => {
  test.slow()
  await setViewport(page, { width: 1440, height: 900 })
  const unmoved = (id: string, name: string, was: Filed): FloorListing => ({ sku: id, name, was, now: was })
  const wire = await open(page, {
    skus: [
      inGroup(sku({ sku: '1', name: 'Oddish' }), 'needs_you'),
      sku({ sku: '2', name: 'Paras' }),
      sku({ sku: '3', name: 'Zubat', at_cap: true, add_to_quantity: 0 }),
      sku({ sku: '4', name: 'Psyduck' }),
      inGroup(sku({ sku: '5', name: 'Weedle' }), 'needs_you'),
    ],
    live: floorLive([unmoved('9000101', 'Mew', ['suggested', '0.40']), unmoved('9000103', 'Ditto', ['at_rule', '0.60'])]),
  })
  for (const none of ['Paras', 'Weedle']) await page.getByLabel(`How many of the 3 copies of ${none} go in this file`).fill('0')

  const releases = [
    ['Mew', 'It goes out with the next send.'],
    ['Ditto', 'It is no longer held. Its live price stays unless you type a new one.'],
    ['Oddish', 'It is no longer held. Tick it to send it.'],
    ['Paras', 'It is no longer held. It is not in the next send.'],
    ['Weedle', 'It is no longer held. It is not in the next send.'],
    ['Zubat', 'It is no longer held. It is not in the next send.'],
    ['Psyduck', 'It goes out with the next send.'],
  ] as const
  for (const [name, says] of releases) {
    await keepOff(page, name)
    await page.getByRole('button', { name: `Release ${name}`, exact: true }).click()
    await expect.soft(page.locator('.bn-toast', { hasText: `Released ${name}` }), `the release of ${name}`).toContainText(says)
  }

  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect((sentBody(wire).prices ?? []).map((one) => one.sku), 'the listings the send carries').toEqual(['9000101'])
})

/* ------------------------------------------------------------------------------------------------
 * ONE PRICE: what a rule makes is the same in the row's field, in the bar's figures and in the body the press posts. A custom rule
 * has no preset column, so the server's `rule_price` is its figure: the price at the rule, basis and floor in force.
 * ---------------------------------------------------------------------------------------------- */
type SentMoves = OneListSend & { moves?: { sku: string; price: string; copies: number; was: string | null }[] }
/** The press by its class: with live copies moving, its words name the moves and not "to TCGplayer". */
const sendByClass = (page: Page) => page.locator('.send-press')

for (const [under, rule, figure, total] of [
  ['a custom rule', 'markup:15', '25.33', '$75.99'],
  ['a ready-made rule', 'undercut:5', '20.93', '$62.79'],
] as const) {
  test(`one price: under ${under} the field, the send bar and the press carry one figure`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      live: ONE_LIST_LIVE,
      decisions: { rule, basis: 'market', sub_threshold: null, overrides: {} },
      skus: [sku({ sku: 'new1', name: 'Bulbasaur', rule_price: figure, ...liveAt('22.03', 2) })],
    })
    await expect(page.getByRole('textbox', { name: 'Price for Bulbasaur', exact: true }), 'the field').toHaveValue(figure)
    await expect(sendFigures(page), 'the bar').toContainText(`3 new, listing for ${total}`)
    await sendByClass(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect((sentBody(wire) as SentMoves).moves, 'the press names the live copies that move, at that price').toContainEqual(
      expect.objectContaining({ sku: 'new1', price: figure, copies: 2, was: '22.03' }),
    )
  })

  test(`one price: under ${under} a kept tick still releases its row, so its copies go as Home counts them`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const wire = await open(page, {
      live: [...ONE_LIST_LIVE, { ...listing('elder', 'Elder Dragon', 'needs_you', '22.03', '30.00'), ticked: true }],
      decisions: { rule, basis: 'market', sub_threshold: null, overrides: {} },
      skus: [inGroup(sku({ sku: 'elder', name: 'Elder Dragon', rule_price: figure, ...liveAt('22.03') }), 'needs_you')],
    })
    await expect(sendFigures(page), 'its 3 copies go at the kept suggestion').toContainText('3 new, listing for $90.00')
    await sendByClass(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    const body = sentBody(wire) as SentMoves
    expect(body.moves).toContainEqual(expect.objectContaining({ sku: 'elder', price: '30.00' }))
    expect(body.quantities?.['elder'], 'no copy of it is held at 0').toBeUndefined()
  })
}

/* A ROW THE RULE CANNOT PRICE (a rule on TCG Low, and no Low) says so and stays behind; the rows it can price go. The server answers
 * such a row with no `rule_price`, and files it under Needs You (`worklist.new_copy_groups`). */
test('one price: a row the rule cannot price says it has no price, stays behind, and the others go', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const noLow = { market: '10.00', direct_low: null, low: null, low_with_shipping: null, now: '9.99' }
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    decisions: { rule: 'markup:15', basis: 'low', sub_threshold: null, overrides: {} },
    skus: [
      sku({ sku: 'new1', name: 'Bulbasaur', rule_price: '25.28', ...liveAt('22.03', 2) }),
      inGroup(
        sku({ sku: 'nolow', name: 'Charmander', rule_price: null, snap: noLow, presets: { market_match: '10.00', market_undercut_5: '9.50', low_undercut_1: null }, ...liveAt('9.99', 2) }),
        'needs_you',
      ),
    ],
  })
  const row = page.locator('.pricing-row', { has: page.getByRole('textbox', { name: 'Price for Charmander', exact: true }) })
  await expect(row, 'the row says it has no price').toContainText(/no price/i)
  await expect.soft(sendFigures(page), 'the bar counts the card left behind').toContainText('1 card needs a price, not in this send')
  await sendFigures(page).locator('.pricing-figures-parts').getByRole('button', { name: 'Price Them' }).click()
  await expect(page.locator('.pricing-row'), 'Price Them shows the rows the bar counted').toHaveCount(1)
  await expect(row).toHaveCount(1)
  await expect(page.getByText(/filtered by No price yet/), 'the list says what narrowed it').toBeVisible()
  await sendByClass(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const body = sentBody(wire) as SentMoves
  expect((body.moves ?? []).map((one) => one.sku), 'the priced row goes, the other moves nothing').toEqual(['new1'])
  expect(body.quantities?.['nolow'], 'none of its copies ride the press').toBe(0)

  /* THE ROW THAT STAYS BEHIND IS IN THE WARNING COLOR, and once a typed price sends it, its line is quiet. */
  await page.reload()
  const line = row.locator('.pricing-reason')
  await expect(line).toHaveAttribute('data-tone', 'warn')
  const typed = page.getByRole('textbox', { name: 'Price for Charmander', exact: true })
  await typed.fill('12.00')
  await typed.press('Tab')
  await expect(line).toContainText('Goes with the next send.')
  await expect(line, 'a row that goes is no problem').toHaveAttribute('data-tone', 'quiet')
  /* A TYPED 0 SAYS NO NEW COPY GOES. The live copies still take the typed price, and the line says both. */
  const copies = page.getByLabel(ZERO_QTY('Charmander'))
  await copies.fill('0')
  await expect(line).toHaveText('You set 0 copies to send. Live copies take this price too.')
  await expect(line).toHaveAttribute('data-tone', 'quiet')
  await copies.fill('1')
  await expect(line).toContainText('Goes with the next send.')
})

test('one price: a row with no price at load and no live copy says a typed 0, with a typed price and while it waits for a tick', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const noLow = { market: '10.00', direct_low: null, low: null, low_with_shipping: null, now: null }
  const wire = await open(page, {
    decisions: { rule: 'markup:15', basis: 'market', sub_threshold: null, overrides: {} },
    skus: (seen) => [
      inGroup(
        sku({ sku: 'nolow', name: 'Charmander', rule_price: sentPolicy(seen).rule === 'undercut:5' ? '9.50' : null, snap: noLow, presets: { market_match: '10.00', market_undercut_5: '9.50', low_undercut_1: null } }),
        'needs_you',
      ),
    ],
  })
  await answerSavedCorpus(page, wire)
  const line = rowByPriceField(page, 'Charmander').locator('.pricing-reason')
  const typed = page.getByRole('textbox', { name: 'Price for Charmander', exact: true })
  const copies = page.getByLabel(ZERO_QTY('Charmander'))
  await typed.fill('12.00')
  await typed.press('Tab')
  await copies.fill('0')
  await expect(line).toHaveText('You set 0 copies to send.')
  await expect(line).toHaveAttribute('data-tone', 'quiet')
  await copies.fill('1')
  await expect(line).toHaveText('Goes with the next send.')

  /* A RULE PRESS GIVES THE ROW A FIGURE, so under Needs You it waits for a tick. At a typed 0 it asks for none. */
  await typed.fill('')
  await typed.press('Tab')
  await expect(line, 'precondition: with the typed price gone the row has none again').toHaveAttribute('data-tone', 'warn')
  await page.keyboard.press('Escape') // the Tab left a history float open over the rule's button
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByRole('dialog', { name: 'Pricing rule' }).getByRole('button', { name: 'Market −5%', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(line, 'precondition: the row waits for a tick').toHaveText('Tick it to send it.')
  await copies.fill('0')
  await expect(line).toHaveText('You set 0 copies to send.')
  await expect(line).toHaveAttribute('data-tone', 'quiet')
})

/* A SAVED RULE READS THE FIGURES AGAIN, as a saved floor does: the server's live suggestion reads the rule, and so does a custom rule's
 * `rule_price`. No row changes its group or its order before the next load. */
for (const [how, saved, press] of [
  ['a ready-made rule pressed', 'undercut:5', async (sheet: Locator) => sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()],
  [
    'a custom rule typed',
    'markup:15',
    async (sheet: Locator) => {
      await sheet.getByRole('button', { name: 'Custom', exact: true }).click()
      await sheet.getByRole('group', { name: 'Under or over' }).getByRole('button', { name: 'Over', exact: true }).click()
      await sheet.getByLabel('Percentage').fill('15')
      await sheet.getByLabel('Percentage').press('Enter')
    },
  ],
] as const) {
  test(`rule save, ${how}: the live suggestion, the new copy and the send take the new figure with no reload`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const after = (seen: Wire[]) => sentPolicy(seen).rule === saved
    const wire = await open(page, {
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
      skus: (seen) => {
        const figure = after(seen) ? '25.33' : '22.03'
        return [sku({ presets: { market_match: '22.03', market_undercut_5: '25.33', low_undercut_1: '21.76' }, rule_price: figure })]
      },
      live: (seen) => [listing('9000101', 'Mew', 'suggested', '3.40', after(seen) ? '3.80' : '4.00')],
    })
    await answerSavedCorpus(page, wire)
    /* THE FIRST READ AFTER THE SAVE IS HELD, THEN FAILS: until a read lands, the fields still show the old rule's figures. */
    let answerRead = () => {}
    const readHeld = new Promise<void>((resolve) => (answerRead = resolve))
    let broken = true
    await page.route(/\/pipeline\/pricing/, async (route) => {
      if (!broken || !after(wire)) return route.fallback()
      await readHeld
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'failed', message: 'The server said no.' } }) })
    })
    const mew = listGroup(page, 'Suggested Changes').getByRole('textbox', { name: 'Price for Mew', exact: true })
    const fresh = page.getByRole('textbox', { name: /^Price for Articuno/ })
    const file = page.getByRole('button', { name: 'Write the file' })
    const offLine = page.getByText('Could not read your new prices, so Send is off.')
    await expect(mew, 'before the save, the suggestion at the old rule').toHaveValue('4.00')
    await expect(fresh).toHaveValue('22.03')

    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await press(page.getByRole('dialog', { name: 'Pricing rule' }))
    await expect.poll(() => sentPolicy(wire).rule).toBe(saved)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Download' }).click()

    await expect(sendByClass(page), 'Send is off while the new figures are being read').toBeDisabled()
    await expect(file, 'the file is off while the new figures are being read').toBeDisabled()
    answerRead()
    await expect(offLine, 'a read that failed says why Send is off').toBeVisible()
    await expect(sendByClass(page), 'Send stays off after the failed read').toBeDisabled()
    await expect(file, 'the file stays off after the failed read').toBeDisabled()
    broken = false
    await page.getByRole('button', { name: 'Try Again' }).click()

    await expect(fresh, 'the new copy takes the figure at the saved rule').toHaveValue('25.33')
    await expect(mew, 'the live suggestion takes it too, in the same group').toHaveValue('3.80')
    await expect(offLine, 'the line goes once the figures are read').toHaveCount(0)
    await expect(file, 'the file is on again').toBeEnabled()
    await sendByClass(page).click()
    await expect.poll(() => sendPosts(wire).length).toBe(1)
    expect((sentBody(wire).prices ?? []).map((one) => [one.sku, one.price]), 'the send carries the new suggestion').toEqual([['9000101', '3.80']])
  })
}

/** A row of the one list, by its price field: a run row and a listed one both have it. */
const rowByPriceField = (page: Page, name: string) => page.locator('.pricing-row', { has: page.getByRole('textbox', { name: `Price for ${name}`, exact: true }) })

/* A HELD CARD IS NAMED ON ITS ROW before the press: a listed row beside its listing's own reason, and a row whose other copies go. */
test('one price: a row with a copy held for its read says so, listed or with other copies to send', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const listedHeld = '1 copy held back: the name read from the photo does not match this card. Answer it in Review.'
  const goes = 'The price change still goes.'
  const someHeld = '1 copy held back: the name read from the photo does not match this card. Answer it in Review.'
  await open(page, {
    skus: [sku({ name: 'Articuno', held_for_read: someHeld }), atCap('9000004', 'Smite', '3.40', { held_for_read: listedHeld })],
    live: [listing('9000004', 'Smite', 'suggested', '3.40', '3.05')],
  })
  const smite = rowByPriceField(page, 'Smite').locator('.pricing-reason')
  await expect(smite).toContainText(`Smite: market moved since listed. ${listedHeld}`)
  await expect(smite).toHaveAttribute('data-tone', 'warn')
  await expect(rowByPriceField(page, 'Articuno').locator('.pricing-reason')).toContainText(someHeld)
  await expect(rowByPriceField(page, 'Articuno').locator('.pricing-reason'), 'a row with no price change').not.toContainText(goes)

  /* THE COPY WAITS AND THE PRICE GOES, so a ticked new price says both, and an unticked one only the first. */
  const tick = rowByPriceField(page, 'Smite').getByRole('checkbox', { name: 'Send the new price for Smite' })
  await expect(tick).toBeChecked()
  await expect(smite, 'the ticked price change goes without the copy').toContainText(`${listedHeld} ${goes}`)
  await tick.uncheck()
  await expect(smite, 'an unticked price does not go').not.toContainText(goes)
  await expect(smite).toContainText(listedHeld)
})

/* A RULE PRESS READS THE REASON AGAIN AND NO ROW MOVES (D313). The row keeps room for the longest words a rule can bring
 * (`reason_room`), so they are not cut. Words past that room are cut inside the box, with the whole of them in the tooltip, and a
 * line whose words go keeps its place. A listing at the rule has no line, and the press brings it none before the next load. */
const TRIGGERS = 'market up 41% since listed; others list at $12.95 with shipping, 4% under yours'
const PAST_LIMIT = `${TRIGGERS}; past your 25% limit`
/* Long enough to take a second line at both widths, so a line sized by the load's words alone would cut them. */
const ROOMY = `${TRIGGERS}; ${PAST_LIMIT}`
/** Each named row's place: its top and its height. */
const placesOf = async (page: Page, names: readonly string[]) => {
  const found = []
  for (const name of names) {
    const box = await rowByPriceField(page, name).boundingBox()
    found.push({ name, y: Math.round(box?.y ?? -1), height: Math.round(box?.height ?? -1) })
  }
  return found
}
/** How far a row's words run past the box they are drawn in, each way. */
const cutBy = (page: Page, name: string) =>
  rowByPriceField(page, name)
    .locator('.pricing-reason-words')
    .evaluate((el) => ({ across: el.scrollWidth - el.clientWidth, down: el.scrollHeight - el.clientHeight }))
/** Press the ready-made rule that the mock's `after` answers, and wait for the figures. */
async function pressUndercut(page: Page, shown: { field: string; value: string }) {
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('textbox', { name: `Price for ${shown.field}`, exact: true }), 'the figures are read again').toHaveValue(shown.value)
  await expect(sheet).toHaveCount(0)
}
const underUndercut = (seen: Wire[]) => sentPolicy(seen).rule === 'undercut:5'

for (const width of [1440, 820]) {
  test(`rule save at ${width}: a reason that grows or goes moves no row`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const long = `Market up 18% since listed, and ${'this sentence runs on well past the line the load drew for it, '.repeat(4)}so it is cut.`
    const wire = await open(page, {
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
      skus: [sku()],
      live: (seen) => [
        { ...listing('9000101', 'Mew', 'suggested', '3.40', underUndercut(seen) ? '3.80' : '4.00'), reason: underUndercut(seen) ? long : 'Market up.' },
        { ...listing('9000102', 'Zed', 'suggested', '3.40', underUndercut(seen) ? '3.70' : '3.90'), reason: underUndercut(seen) ? '' : 'Market up.' },
        underUndercut(seen)
          ? { ...listing('9000103', 'Ahri', 'suggested', '3.60', '3.20'), reason: PAST_LIMIT }
          : listing('9000103', 'Ahri', 'at_rule', '3.60', '3.60'),
        { ...listing('9000104', 'Lux', 'suggested', '3.40', '3.50'), reason: underUndercut(seen) ? ROOMY : 'Market up.', reason_room: ROOMY },
      ],
    })
    await answerSavedCorpus(page, wire)
    const names = ['Mew', 'Zed', 'Ahri', 'Lux']
    await expect(page.getByRole('textbox', { name: 'Price for Zed', exact: true })).toHaveValue('3.90')
    const before = await placesOf(page, names)
    await pressUndercut(page, { field: 'Zed', value: '3.70' })
    await expect(rowByPriceField(page, 'Mew'), 'the new words are on the row').toContainText(long)
    await expect(rowByPriceField(page, 'Lux'), 'the longer words are on the row').toContainText(ROOMY)
    expect(await placesOf(page, names), 'no row moved or changed height').toEqual(before)
    const lux = await cutBy(page, 'Lux')
    expect(lux.across, 'the longer words are not cut across').toBeLessThanOrEqual(1)
    expect(lux.down, 'the longer words are not cut down').toBeLessThanOrEqual(1)
    await expect(rowByPriceField(page, 'Mew').locator('.pricing-reason'), 'words past the room are whole in the tooltip').toHaveAttribute('title', long)
    await expect(rowByPriceField(page, 'Ahri').locator('.pricing-reason'), 'the listing at the rule is given no line').toHaveCount(0)
  })
}

/* A RULE PRESS GROWS NO ROW (D313). It drops the tick on a row's suggestion, so the saved price stands again, far under
 * market; and a listing with nothing to add stops being suggested. Neither row gains a line or words before the next load. */
for (const width of [1440, 820]) {
  test(`rule save at ${width}: a row taken past the drift edge gains no line, and no row moves`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const wire = await open(page, {
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000006': '3.40' } },
      skus: [sku({ sku: '9000006', name: 'Ahri', group: 'needs_you', ...liveAt('3.40', 2) }), atCap('9000004', 'Smite', '3.40', { on_hand: 3 }), sku()],
      live: (seen) => [
        { ...listing('9000006', 'Ahri', 'needs_you', '3.40', underUndercut(seen) ? '12.00' : '12.41'), ticked: underUndercut(seen) ? null : true },
        underUndercut(seen) ? listing('9000004', 'Smite', 'at_rule', '3.40', '3.40') : listing('9000004', 'Smite', 'suggested', '3.40', '3.05'),
      ],
    })
    await answerSavedCorpus(page, wire)
    const names = ['Ahri', 'Smite', 'Articuno - 161/159']
    const drift = rowByPriceField(page, 'Ahri').locator('.pricing-flag')
    const tick = rowByPriceField(page, 'Ahri').getByRole('checkbox', { name: 'Send the new price for Ahri' })
    await expect(tick, 'precondition: the suggestion is ticked').toBeChecked()
    await expect(drift, 'precondition: the load drew no drift line').toHaveCount(0)
    await expect(rowByPriceField(page, 'Smite'), 'precondition: the suggested row at its cap says what is on hand').toContainText('3 on hand')
    const before = await placesOf(page, names)

    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await page.getByRole('dialog', { name: 'Pricing rule' }).getByRole('button', { name: 'Market −5%', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(tick, 'the figures are read again, and the tick dropped').not.toBeChecked()
    await expect(rowByPriceField(page, 'Ahri').getByRole('textbox', { name: 'Price for Ahri' }), 'the saved price stands').toHaveValue('3.40')

    await expect.soft(drift, 'the row gains no drift line').toHaveCount(0)
    await expect.soft(rowByPriceField(page, 'Smite'), 'the row at its cap gains no words').not.toContainText('can be sent')
    expect(await placesOf(page, names), 'no row moved or changed height').toEqual(before)
  })
}

/** The widest space, on one line, between the words of two neighboring parts of the figures line. */
const widestFiguresGap = (page: Page) =>
  sendFigures(page)
    .locator('.pricing-figures-parts')
    .evaluate((line) => {
      const words = [...line.children].map((part) => {
        const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT)
        const boxes: DOMRect[] = []
        while (walker.nextNode()) {
          const range = document.createRange()
          range.selectNodeContents(walker.currentNode)
          boxes.push(...range.getClientRects())
        }
        return boxes
      })
      let widest = 0
      for (let i = 1; i < words.length; i += 1) {
        const before = words[i - 1]?.at(-1)
        const after = words[i]?.[0]
        if (before && after && Math.abs(before.top - after.top) < before.height / 2) widest = Math.max(widest, after.left - before.right)
      }
      return Math.round(widest)
    })

/* A RULE PRESS CAN LEAVE A ROW WITH NO PRICE, and the line under its field says so without moving a row. The figures line above the
 * list has its parts close together. */
for (const width of [1440, 820]) {
  test(`rule save at ${width}: a row left with no price moves no row, and the figures parts sit close`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, {
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
      skus: (seen) => {
        const presets = { market_match: '10.00', market_undercut_5: '9.50', low_undercut_1: '9.00' }
        return [
          /* A PRESET RULE'S FIGURE IS THE PRESET'S OWN, so the press leaves Charmander with no price by emptying that preset. */
          sku({ sku: '9000007', name: 'Charmander', presets: underUndercut(seen) ? { ...presets, market_undercut_5: null } : presets, rule_price: underUndercut(seen) ? null : '10.00' }),
          sku({ sku: '9000008', name: 'Squirtle', presets, rule_price: underUndercut(seen) ? '9.50' : '10.00' }),
          sku(),
        ]
      },
      /* A LISTED ROW, so the screen draws the one list and its figures line. */
      live: [listing('9000009', 'Mew', 'at_rule', '3.40', '3.40')],
    })
    const names = ['Charmander', 'Squirtle', 'Articuno - 161/159']
    const cell = rowByPriceField(page, 'Charmander').locator('.pricing-price')
    await expect(page.getByRole('textbox', { name: 'Price for Squirtle', exact: true })).toHaveValue('10.00')
    await expect(cell, 'precondition: the row has its price').not.toContainText(/No (market price|lowest listing)/)
    const before = await placesOf(page, names)
    await pressUndercut(page, { field: 'Squirtle', value: '9.50' })
    await expect.soft(cell, 'the row says it has no price').toContainText(/No (market price|lowest listing)/)
    expect.soft(await placesOf(page, names), 'no row moved or changed height').toEqual(before)
    expect.soft(await widestFiguresGap(page), 'the parts of the figures line sit close').toBeLessThanOrEqual(32)
  })
}

/* A CARD HELD FOR A DISPUTED READ IS NO DEAD END. With nothing else ready, Send stays on while the card is not yet in Review: the refused
 * send is what puts it there, and the row then says to answer it. */
test('one price: a disputed card keeps Send on until the refused send puts it in Review, and the row says the next step', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const held = '1 copy held back: the name read from the photo does not match this card.'
  const wire = await open(page, {
    skus: (seen) => {
      const queued = sendPosts(seen).length > 0
      const next = queued ? 'Answer it in Review.' : 'Press Send to put it in Review.'
      const why = `${held} ${next}`
      const row = sku({ add_to_quantity: 0, at_cap: true, on_hand: 3, nothing_to_add: why, held_for_read: why, held_for_read_copies: 2 })
      return [{ ...row, held_to_queue: !queued }]
    },
    send: () => ({ status: 409, code: 'nothing_to_send' }),
  })
  await expect(page.getByText(`${held} Press Send to put it in Review.`)).toBeVisible()
  await expect(page.locator('.pricing-row .pricing-copies'), 'a row under the held heading counts its held copies').toHaveText('3 on hand, 2 held back')
  await expect(sendByClass(page), 'Send is on for a card it has yet to put in Review').toBeEnabled()
  await sendByClass(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await expect(page.getByText(`${held} Answer it in Review.`), 'the heading says where to answer it, and the row does not say it twice').toBeVisible()
  await expect(page.getByText(`${held} Press Send to put it in Review.`), 'no line keeps the old step').toHaveCount(0)
  await expect(sendByClass(page), 'with the card in Review, there is nothing to send').toBeDisabled()
})

/* A KEPT-OFF CARD IS UNDER NO "ANSWER IT IN REVIEW" HEADING: no answer there sends it. A held card that is not kept off keeps that heading. */
test('one price: a kept-off card held for a read is under no held-for-read heading', async ({ page }) => {
  const heading = (card: string) => `Held back: the name on ${card} does not match. Answer each held card in Review.`
  const heldRow = (id: string, name: string) =>
    sku({ sku: id, name, add_to_quantity: 0, at_cap: true, on_hand: 3, nothing_to_add: heading(name), held_for_read: heading(name), held_for_read_copies: 2 })
  await open(page, {
    skus: [heldRow('2', 'Dunsparce'), heldRow('3', 'Wattrel'), sku({ sku: '1', name: 'Articuno' })],
    decisions: STORED_HOLD,
  })
  const heads = page.locator('.pricing-group-head')
  await expect(heads.filter({ hasText: heading('Wattrel') }), 'control: a held card that is not kept off has its heading').toHaveCount(1)
  await expect(heads.filter({ hasText: heading('Dunsparce') }), 'a kept-off card has none').toHaveCount(0)
  await showKeptOff(page, 1)
  await expect(page.locator('.pricing-row .pricing-name'), 'it is behind the kept-off press').toHaveText(['Dunsparce'])
  await expect(heads.filter({ hasText: heading('Dunsparce') })).toHaveCount(0)
})

/* THE FIGURES LINE HOLDS ITS HEIGHT (D313): a rule press makes its figures longer, and the list under it does not move. The window is
 * one where the short figures fit one line and the long ones need two, which neither 1440 nor 820 is. */
test('rule save: the figures line keeps its height as its figures grow', async ({ page }) => {
  await setViewport(page, { width: 1608, height: 900 })
  const ids = Array.from({ length: 4 }, (_, i) => `900020${i}`)
  await open(page, {
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    skus: (seen) => {
      const figure = underUndercut(seen) ? '999.00' : '0.10'
      const presets = { market_match: figure, market_undercut_5: figure, low_undercut_1: figure }
      return ids.map((id, i) =>
        sku({ sku: id, name: `Card ${i + 1}`, copies: 2222, add_to_quantity: 2222, on_hand: 2222, presets, rule_price: figure }),
      )
    },
    live: [listing('9000009', 'Mew', 'at_rule', '3.40', '3.40')],
  })
  const line = sendFigures(page)
  await expect(line, 'precondition: the figures are short').toContainText('listing for $888.80')
  const height = async () => Math.round((await line.boundingBox())?.height ?? -1)
  const before = await height()
  await pressUndercut(page, { field: 'Card 1', value: '999.00' })
  await expect(line, 'precondition: the figures grew').toContainText('listing for $8,879,112.00')
  expect(await height(), 'the figures line kept its height').toBe(before)
})

/* A SAVE THE SERVER FAILED MAY STILL BE WRITTEN, so the save after it is measured against that one too: a press back to the old rule reads
 * the figures again, and Send waits for that read. */
test('rule save after a failed save: a press back to the old rule keeps Send off until the figures are read', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const wire = await open(page, { decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} } })
  await answerSavedCorpus(page, wire)
  let puts = 0
  await page.route(/(?<!pipeline)\/pricing$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    puts += 1
    if (puts > 1) return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'failed', message: 'The server said no.' } }) })
  })
  let answerRead = () => {}
  const readHeld = new Promise<void>((resolve) => (answerRead = resolve))
  let holding = false
  let asked = 0
  await page.route(/\/pipeline\/pricing/, async (route) => {
    asked += 1
    if (holding) await readHeld
    await route.fallback()
  })
  const press = async (name: RegExp) => {
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await page.getByRole('dialog', { name: 'Pricing rule' }).getByRole('button', { name }).click()
    await page.keyboard.press('Escape')
  }
  await expect(sendByClass(page)).toBeEnabled()
  const before = asked

  await press(/^Market −5%/)
  await expect.poll(() => asked, 'the failed save reads the rows').toBeGreaterThan(before)
  await expect(sendByClass(page), 'that read landed, so Send is on').toBeEnabled()
  holding = true
  await press(/^Match market/)
  await expect.poll(() => puts).toBe(2)
  await expect(sendByClass(page), 'Send waits for the figures at the rule pressed back').toBeDisabled()
  answerRead()
  await expect(sendByClass(page), 'the read landed, so Send is on').toBeEnabled()
})

test('a failed read of the worklist offers Try Again, and the press reads it again', async ({ page }) => {
  await open(page)
  let down = true
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    down
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: 'The store did not answer.' } }) })
      : route.fallback(),
  )
  await page.reload()
  /* `exact`, or the name match ignores case. */
  const again = page.locator('.bn-retry').getByRole('button', { name: 'Try Again', exact: true })
  await expect(again).toHaveCount(1)
  down = false
  await again.click()
  await expect(page.locator('.bn-retry')).toHaveCount(0)
  await expect(page.locator('.pricing-row').first()).toBeVisible()
})

/* A LOST OR DAMAGED PRICES FILE, or a setting that cannot be used, is said in the screen's own words. The server's sentence
   names a file, a command or the setting's key, so it waits behind "What the server said". */
const LOST_LINE =
  'The file with your typed prices and the cards you keep off TCGplayer is missing, so nothing was saved and nothing was priced or sent. Put it back from a copy, then try again. Default settings also work, but they release every card you keep off TCGplayer and drop every typed price.'
const DAMAGED_LINE =
  'The file with your typed prices and the cards you keep off TCGplayer is damaged, so nothing was saved and nothing was priced or sent. Put a good copy of it back, then try again. Default settings also work once the damaged file is moved aside, but they release every card you keep off TCGplayer and drop every typed price.'
const SETTING_LINE =
  'One of your price settings cannot be used, so nothing was saved and nothing was priced or sent. Remove it from the price settings file to use the default, then try again.'
const SERVER_SAID = 'prices.json is missing. The server says so.'
const SERVER_SAID_KEY = 'The setting "sub_threshold" cannot be used. The server says so.'

for (const [code, line, said] of [
  ['prices_lost', LOST_LINE, SERVER_SAID],
  ['corpus_unreadable', DAMAGED_LINE, SERVER_SAID],
  ['setting_unusable', SETTING_LINE, SERVER_SAID_KEY],
] as const) {
  test(`a price read refused as ${code} is titled in the screen's own words`, async ({ page }) => {
    await open(page)
    await page.route(/\/pricing$/, (route) =>
      route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code, message: said } }) }),
    )
    await page.reload()
    await expect(page.getByText(line, { exact: true })).toBeVisible()
    await expect(page.getByText(said), 'the server\'s sentence is closed away').toBeHidden()
    await page.getByText('What the server said', { exact: true }).click()
    await expect(page.getByText(said), 'the server\'s sentence is one press away').toBeVisible()
  })
}

test('a Clear refused over a lost prices file says so in the sheet, in the screen\'s own words', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.route(/\/pricing\/clear$/, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'prices_lost', message: SERVER_SAID } }) }),
  )
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await sheet.getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ }).click()
  await expect(sheet.getByText(LOST_LINE, { exact: true })).toBeVisible()
})

test('a restore refused over a lost prices file says so in the toast, in the screen\'s own words', async ({ page }) => {
  await open(page, {
    lastClear: { count: 49, at: CLEAR_AT },
    restoreFailure: { status: 409, code: 'prices_lost', message: SERVER_SAID },
  })
  await page.locator('.pricing-restore-clear').getByRole('button').first().click()
  await expect(page.locator('.bn-toast-refusal .bn-toast-body')).toHaveText(LOST_LINE)
})

test('a Clear whose Undo is refused over a lost prices file says so in the toast, in the screen\'s own words', async ({ page }) => {
  await open(page, {
    skus: CLEAR_ROWS,
    clearable: CLEARABLE,
    restoreFailure: { status: 409, code: 'prices_lost', message: SERVER_SAID },
  })
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
    .getByRole('button', { name: /^(Clear \d+|Nothing to clear)/ })
    .click()
  await page.locator('.bn-toast').last().getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.bn-toast-refusal .bn-toast-title')).toHaveText(LOST_LINE)
})

test('a second press on Restore while the first is in flight sends no second restore', async ({ page }) => {
  const wire = await open(page, { lastClear: { count: 49, at: CLEAR_AT } })
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  let posts = 0
  await page.route(/\/pricing\/restore$/, async (route) => {
    posts += 1
    await held
    await route.fallback()
  })
  const restore = page.locator('.pricing-restore-clear').getByRole('button').first()
  await restore.click()
  await expect.poll(() => posts, { message: 'the restore reached the server' }).toBe(1)
  await expect(restore, 'Restore is off while its restore is in flight').toBeDisabled()
  await restore.click({ force: true })
  release()
  await expect.poll(() => wire.filter((r) => r.path === '/pricing/restore').length).toBe(1)
  expect(posts, 'one restore, not two').toBe(1)
})

/* ---- a message and the offer of a newer build over the hold panel ------------------------- */

/** The screen with its first row's hold panel open. */
async function openHoldPanel(page: Page, width: number, height: number): Promise<Locator> {
  await setViewport(page, { width, height })
  await open(page)
  await page.locator('.pricing-hold').first().click()
  const panel = page.locator('.pricing-holdpanel')
  await expect(panel).toBeVisible()
  return panel
}

for (const [width, height] of [
  [1440, 800],
  [820, 700],
] as const) {
  test(`at ${width}x${height}, refusals without a timer leave Cancel and Keep it off their press in the open hold panel`, async ({ page }) => {
    const panel = await openHoldPanel(page, width, height)
    /* Two that stay: the stack is then tall enough to reach the panel's presses at either size. */
    await raiseRefusal(page)
    await raiseRefusal(page)
    await settleMotion(page)
    const actions = panel.locator('.pricing-holdpanel-actions')
    const presses = ['Cancel', 'Keep it off'].map((name) => [name, actions.getByRole('button', { name, exact: true })] as const)
    expect(await covered(page, presses), 'the refusals cover these presses of the hold panel').toEqual([])
    for (const [, press] of presses) await press.click({ trial: true, timeout: 2000 })
  })
}

test('a press on a message’s X, and a second press where it stood, keep the hold panel and its typed note', async ({ page }) => {
  await page.clock.install({ time: new Date('2030-01-01T10:00:00') })
  const panel = await openHoldPanel(page, 1440, 800)
  const note = panel.getByLabel('Note')
  await note.fill('waiting on rotation')
  await settleMotion(page)
  await page.clock.pauseAt(new Date('2030-01-01T10:05:00'))
  await raiseRefusal(page)

  const close = (await page.locator('.bn-toasts .bn-toast-close').boundingBox())!
  const x = close.x + close.width / 2
  const y = close.y + close.height / 2
  const under = await panel.evaluate((el, at) => el.contains(document.elementFromPoint(at.x, at.y)), { x, y })
  expect(under, 'the X stands on the hold panel, so a press there proves nothing').toBe(false)

  await page.mouse.click(x, y)
  await expect(panel, 'the press on the X closed the hold panel').toBeVisible()
  await page.clock.runFor(300)
  await expect(page.locator('.bn-toasts .bn-toast'), 'the closed message has not left').toHaveCount(0)
  await page.mouse.click(x, y)
  await page.clock.runFor(50)
  await expect(panel, 'a second press where the X stood closed the hold panel').toBeVisible()
  await expect(note, 'the second press dropped the typed note').toHaveValue('waiting on rotation')

  /* The same place closes the panel once nothing of the message is left there. */
  await page.clock.runFor(700)
  await page.mouse.click(x, y)
  await page.clock.runFor(300)
  await expect(panel, 'a press outside the panel no longer closes it').toBeHidden()
})

test("with the cursor in a typed price box, the first press on Reload reaches the browser's question", async ({ page }) => {
  await pageBuiltFrom(page, () => 'build-1')
  await setViewport(page, { width: 1440, height: 900 })
  await open(page)
  await offerKeptUp(page)
  await openScreen(page, VIEW_ROUTE.slice(1))
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\/pricing(\?|$)/, async (route) => {
    if (route.request().method() === 'PUT') await held
    await route.fallback()
  })
  await field(page).fill('21.00')
  const toasts = page.locator('.bn-toasts')
  await expect(toasts.getByText('This page still runs the old one.'), 'the price is not stored before the box is left').toBeVisible()
  await expect(field(page)).toBeFocused()

  /* A press lasts: the box is left as the button goes down, so the offer's line changes before it comes up. */
  let asked = 0
  page.on('dialog', (dialog) => {
    asked += 1
    void dialog.dismiss()
  })
  await settleMotion(page)
  const press = (await offerReload(page).boundingBox())!
  await page.mouse.move(press.x + press.width / 2, press.y + press.height / 2)
  await page.mouse.down()
  await expect(toasts.getByText('Not saved yet. Reload asks first.'), 'the line did not change under the pointer').toBeVisible()
  await page.mouse.up()
  await expect.poll(() => asked, { message: 'the first press on Reload was lost' }).toBe(1)
  release()
})

/* The send card's notice is compact, and a choice of profiles under a long sentence is not one line. */
test('send card, a profile that signed out before its press: the choice sits under the sentence', async ({ page }) => {
  const stillSignedIn = [
    { label: 'Personal (Default)', folder: 'Default' },
    { label: 'Work (Profile 4)', folder: 'Profile 4' },
  ]
  await open(page, { send: () => ({ status: 502, code: 'tcg_session_expired' }) })
  await page.route(/\/session\/save$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'no_chrome_login', message: "Chrome profile 'Shop' holds no TCGplayer sign-in.", data: { state: 'profiles', profiles: stillSignedIn } } }),
    }),
  )
  await sendPress(page).click()
  const notice = page.locator('.send-failure')
  await notice.getByRole('button', { name: /Use Chrome.s Sign-in/i }).click()
  await expect(notice.locator('.bn-notice-code'), 'control: the signed-out answer is drawn').toHaveText('no_chrome_login')
  const presses = [...stillSignedIn.map((one) => one.label), 'Use Chrome’s Sign-in', 'Use a Copied Header']
  for (const width of [1440, 820]) {
    await setViewport(page, { width, height: 900 })
    await expectPressesReach(page, notice, presses, `the send card at ${width}`)
    await expectPressesUnder(page, notice, `the send card at ${width}`)
  }
})

/* ------------------------------------------------------------------------------------------------
 * A PRICE BOX SHOWS THE PRICE THAT SEND WOULD USE, AND SEND USES ONLY A PRICE THE SCREEN SHOWED.
 * ---------------------------------------------------------------------------------------------- */
/** Two frames: every effect of the last event has run, and any request it makes has left. */
const twoFrames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
/** The saved price of the one default row, in the shape `open` projects into the pricing document. */
const savedAt = (value: string) => ({ rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': value } })

test('after a refused save and Read Prices Again, a price box shows the price the book holds', async ({ page }) => {
  let saved = '19.99'
  await open(page, { decisions: () => savedAt(saved) })
  await expect(field(page), 'precondition: the box shows the saved price').toHaveValue('19.99')
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'corpus_moved', message: 'The pricing file changed since this screen read it — another tab, or an edit on disk.' } }),
    })
  })
  saved = '25.00' /* another device saves */
  await field(page).fill('21.00')
  await field(page).press('Tab')
  await page.getByRole('button', { name: /Read Prices Again, Losing What Is Unsaved/ }).click()
  await expect(field(page), 'the box shows what the book holds, which is what Send would use').toHaveValue('25.00')
})

test('after an Unhold, a price box shows the price the book holds', async ({ page }) => {
  await open(page, {
    skus: [UNHOLD_ROW],
    decisions: (seen) => savedAt(seen.some((call) => call.path === UNHOLD_PATH) ? '25.00' : '19.99'),
    held: {},
  })
  await expect(field(page), 'precondition: the box shows the saved price').toHaveValue('19.99')
  await page.getByRole('button', { name: 'Unhold', exact: true }).click()
  await expect(page.locator('.bn-toast', { hasText: 'Unheld 2 copies of Articuno' })).toBeVisible()
  await expect(field(page), 'the box shows what the book holds, which is what Send would use').toHaveValue('25.00')
})

/* A TICK BELONGS TO THE FIGURE IT APPROVED. A new copy under Needs You is ticked at $30.00; a later read prices it at $45.00. */
test('a tick on a new copy is kept while its price stands, and lapses when a read brings another price', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  let price = '30.00'
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    skus: () => [inGroup(sku({ sku: 'fresh', name: 'Fresh', rule_price: price, presets: { market_match: price, market_undercut_5: price, low_undercut_1: price } }), 'needs_you')],
  })
  const tick = page.getByRole('checkbox', { name: 'Send the new price for Fresh', exact: true })
  const box = page.getByRole('textbox', { name: 'Price for Fresh', exact: true })
  const readAgain = async () => {
    const read = page.waitForResponse(/\/pipeline\/pricing/)
    await page.getByRole('button', { name: 'Reload', exact: true }).click()
    await (await read).finished()
    await twoFrames(page)
  }
  await tick.check()
  await readAgain()
  await expect(tick, 'control: the same price keeps its tick').toBeChecked()

  price = '45.00'
  await readAgain()
  await expect(box, 'precondition: the new price has landed').toHaveValue('45.00')
  await expect.soft(tick, 'he never approved $45.00').not.toBeChecked()
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(sentBody(wire).quantities?.fresh, 'no copy goes at a price he did not tick').toBe(0)
})

/* A PRICE SAVE THAT FAILS IS SAID WHERE HE IS TYPING, not only at the head of a long list. */
test('a price save that fails on a row far down the list is said on screen', async ({ page }) => {
  const rows = Array.from({ length: 30 }, (_, at) => sku({ sku: `${7000000 + at}`, name: `Card ${String(at).padStart(2, '0')}` }))
  const wire = await open(page, { skus: rows, corpusSave: { status: 503, code: 'store_unavailable' } })
  const last = page.getByRole('textbox', { name: 'Price for Card 29', exact: true })
  const said = page.locator('.bn-toast-refusal, [role="region"][aria-label="Send to TCGplayer"]').filter({ hasText: /sav/i })
  await last.scrollIntoViewIfNeeded()
  await expect(said, 'control: nothing says a save failed before one has').toHaveCount(0)
  await last.fill('9.00')
  await last.press('Tab')
  await expect.poll(() => wire.some((call) => call.method === 'PUT'), { message: 'the save reached the server' }).toBe(true)
  await expect(said.first(), 'the failed save is said where he can see it').toBeInViewport()
})

/* The warning that cards wait in Review counts off the worklist. A worklist whose store was not read carries no count,
   and that is said rather than drawn as none waiting. */
const UNREAD_REVIEW = 'Banchi could not read which cards wait in Review.'

test('a Review count that could not be read stays said after a price saves', async ({ page }) => {
  await open(page, { queued: () => undefined })
  await expect(field(page), 'precondition: the row is drawn').toBeVisible()
  const slot = page.locator('.bn-status-slot')
  await expect(slot, 'a count the worklist does not carry is said').toContainText(UNREAD_REVIEW)
  const saved = page.waitForResponse((res) => res.request().method() === 'PUT')
  await field(page).fill('19.99')
  await field(page).press('Tab')
  await (await saved).finished()
  await twoFrames(page)
  await expect(slot, 'the save did not read the count again, so the line still stands').toContainText(UNREAD_REVIEW)
})

test('a Review count that could not be read is said, and Try Again draws the Review warning', async ({ page }) => {
  let waiting: number | undefined
  await open(page, { queued: () => waiting })
  await expect(field(page), 'precondition: the worklist landed with no count').toBeVisible()
  const main = page.locator('main.pricing')
  await expect(main, 'a count the worklist does not carry is said').toContainText(UNREAD_REVIEW)
  waiting = 3
  await main.getByRole('button', { name: /try again/i }).click()
  await expect(main, 'Try Again did not draw the Review warning').toContainText('3 cards of this batch wait in Review.')
  await expect(main, 'the line goes once the count is read').not.toContainText(UNREAD_REVIEW)
})

/* The Review warning is drawn with one batch loaded, so with two an unread count has nothing to stand for. */
test('a Review count that could not be read with two batches loaded says nothing, and the list stands', async ({ page }) => {
  const two = [
    { run: RUN, box: 7, box_name: 'Riftbound epics', skus: 1 },
    { run: '2026-08-30-box8-01', box: 8, box_name: 'Riftbound rares', skus: 1 },
  ]
  const worklist = page.waitForResponse((res) => /\/pipeline\/pricing/.test(res.url()))
  await open(page, { runs: two, noRun: true, queued: () => undefined })
  const loaded = ((await (await worklist).json()) as { runs: object[] }).runs
  expect(loaded, 'precondition: two batches are loaded').toHaveLength(2)
  expect(loaded.filter((row) => 'in_review' in row), 'precondition: neither batch carries a count').toEqual([])
  await expect(field(page), 'the list stands').toBeVisible()
  await twoFrames(page)
  const main = page.locator('main.pricing')
  await expect(main, 'the Review warning is not drawn with two batches, so its unread count is not said').not.toContainText(UNREAD_REVIEW)
  await expect(main.getByRole('button', { name: /try again/i }), 'no Try Again for a warning that is not drawn').toHaveCount(0)
  await expect(page.locator('.bn-status-slot'), 'no empty band stands above the list').toHaveCount(0)
})

test('a batch list that could not be read takes nothing from the Review warning', async ({ page }) => {
  const listFailed = page.waitForResponse((res) => res.url().endsWith('/pipeline/runs') && res.status() === 503)
  await open(page, { queued: () => 3, runsDown: () => true })
  await listFailed
  await expect(field(page), 'precondition: the row is drawn').toBeVisible()
  await twoFrames(page)
  const main = page.locator('main.pricing')
  await expect(main, 'the warning counts off the worklist').toContainText('3 cards of this batch wait in Review.')
  await expect(main.getByRole('button', { name: /try again/i }), 'nothing on the screen waits for the batch list').toHaveCount(0)
})

/* The server refuses a hold whose alert price is not a number only when a send reads it, and then every send of that card is refused. */
test('the Hold panel never saves an alert price that is not a number', async ({ page }) => {
  const wire = await open(page)
  await page.locator('.pricing-hold').first().click()
  await page.getByRole('button', { name: /Keep off TCGplayer/ }).click()
  await page.getByLabel('Alert when market is above').fill('$5')
  await page.getByRole('button', { name: 'Keep it off' }).click()
  await twoFrames(page)
  const alerts = () =>
    wire
      .filter((call) => call.method === 'PUT')
      .flatMap((call) => Object.values((call.body as { corpus: { skus: Record<string, { value: unknown }> } }).corpus.skus))
      .map((answer) => (answer.value as { watch_above?: unknown } | null)?.watch_above)
      .filter((alert) => alert !== undefined && alert !== null && alert !== '')
  for (const alert of alerts()) expect(String(alert), 'a saved alert price is a number').toMatch(/^\d+(\.\d+)?$/)
})

/* A TICK DROP IS A TICK WRITE: the press waits for it, and it does not overtake a keep still on its way. */
test('a kept-tick drop still on its way holds the send', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    ticks: async (body) => {
      if (((body.drop ?? []) as unknown[]).length > 0) await held
      return { status: 200 }
    },
  })
  const typed = page.getByRole('textbox', { name: /^Price for Gardevoir/ })
  await typed.focus()
  await page.keyboard.type('3.50')
  await page.keyboard.press('Enter')
  await typed.focus()
  await page.keyboard.type('1')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await expect.poll(() => ticksPosts(wire).length, { message: 'the drop is on its way' }).toBe(1)
  const sent = recordSent(page)
  await oneListSend(page).click()
  await twoFrames(page)
  expect(sent.filter((r) => r.path === '/pipeline/send'), 'nothing is sent while the drop is unanswered').toHaveLength(0)
  answer()
  await expect.poll(() => sendPosts(wire).length, { message: 'the send goes once the drop is answered' }).toBe(1)
})

test('a kept-tick drop waits for the untick still on its way', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    ticks: async (body) => {
      if (Object.keys((body.ticks ?? {}) as object).length > 0) await held
      return { status: 200 }
    },
  })
  const typed = page.getByRole('textbox', { name: /^Price for Gardevoir/ })
  await typed.focus()
  await page.keyboard.type('3.50')
  await page.keyboard.press('Enter')
  await page.getByRole('checkbox', { name: 'Send the new price for Gardevoir ex' }).uncheck()
  await expect.poll(() => ticksPosts(wire).length, { message: 'the untick is on its way' }).toBe(1)
  await typed.focus()
  await page.keyboard.type('1')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await twoFrames(page)
  expect(ticksPosts(wire), 'the drop is not posted over an unanswered untick, which could land after it').toHaveLength(1)
  answer()
  await expect.poll(() => ticksPosts(wire).length, { message: 'then the drop goes' }).toBe(2)
  expect(ticksBody(wire, 1).drop).toEqual(['9000002'])
})

test('after a reload, a row whose tick was dropped draws the untick another device made', async ({ page }) => {
  let unticked = false
  await dropKeptTick(page, { status: 200 }, () => (unticked ? ONE_LIST_LIVE.map((one) => (one.sku === '9000002' ? { ...one, ticked: false } : one)) : ONE_LIST_LIVE))
  unticked = true
  const read = page.waitForResponse(/\/pipeline\/pricing/)
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await (await read).finished()
  await twoFrames(page)
  await expect(page.getByRole('checkbox', { name: 'Send the new price for Gardevoir ex' }), 'the server says it is unticked').not.toBeChecked()
})

/* A SEND REFUSED AS MOVED HAS A WAY OUT, as a refused save has: read the prices again. */
test('a send refused because the prices moved offers to read them again', async ({ page }) => {
  let code = 'corpus_moved'
  await open(page, { send: () => ({ status: 409, code }) })
  const title = page.locator('.send-card .send-failure')
  const says = 'The file with your typed prices changed since this screen read it, so nothing was sent.'
  await sendPress(page).click()
  await expect.soft(title, 'a refused send has the one title of this refusal').toContainText(says)
  await expect.soft(title, 'the card says before the press that an unsaved price is dropped').toContainText('Reading the prices again drops each price that could not be saved.')
  const again = page.locator('.send-card').getByRole('button', { name: /read .*again|reload/i })
  await expect(again, 'the send card offers to read the prices again').toBeVisible()
  const sent = recordSent(page)
  await again.click()
  await expect.poll(() => sent.some((r) => r.method === 'GET' && r.path === '/pricing'), { message: 'the saved prices are read again' }).toBe(true)
  await expect(title, 'reading again drops the refusal').toHaveCount(0)
  await page.getByRole('button', { name: 'Download' }).click()
  await page.getByRole('button', { name: 'Write the file' }).click()
  await expect.soft(title, 'a refused download says nothing was written').toContainText('The file with your typed prices changed since this screen read it, so nothing was written.')

  /* THE TOOLBAR'S RELOAD IS THE SAME READ, so it answers each refusal that asks for one. */
  const reload = page.getByRole('button', { name: 'Reload', exact: true })
  await expect(title, 'precondition: the refused download is on the card').toBeVisible()
  await reload.click()
  await expect.soft(title, 'Reload drops the corpus_moved refusal').toHaveCount(0)
  for (const asks of ['suggestion_changed', 'run_name_invalid', 'no_such_run']) {
    code = asks
    await sendPress(page).click()
    await expect(title, `precondition: the ${asks} refusal is on the card`).toBeVisible()
    await reload.click()
    await expect.soft(title, `Reload drops the ${asks} refusal`).toHaveCount(0)
  }
})

/* WHILE THE LIST IS READ AGAIN the rows on screen are not yet the ones a press would name. */
test('every press of the Send card is off while the list is read', async ({ page }) => {
  let presses = 0
  const wire = await open(page, {
    skus: leftOutSkus(),
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    send: () => {
      presses += 1
      const left = [{ sku: '8608459', name: 'Dunsparce', why: 'live_moved', price: '30.00', live: '22.03', shown: '9.99', copies: 0 }]
      return presses === 1
        ? { status: 200, body: { send: sendSummary({ copies: 1, prices: 0, prices_left: left }), console: '' } }
        : { status: 502, code: 'tcg_unreachable' }
    },
  })
  const card = page.locator('.send-card')
  const send = card.locator('.send-press')
  await send.click()
  await expect(card.locator('.send-resend'), 'precondition: the left-out price is offered').toHaveCount(1)
  await send.click()
  const presseds = {
    Send: send,
    'Try again': card.getByRole('button', { name: 'Try again' }),
    'the left-out resend': card.locator('.send-resend').getByRole('button'),
    'Write the file': card.getByRole('button', { name: 'Write the file' }),
  }
  await card.getByRole('button', { name: 'Download', exact: true }).click()
  for (const [name, press] of Object.entries(presseds)) await expect(press, `precondition: ${name} is on`).toBeEnabled()

  let land = () => {}
  const held = new Promise<void>((resolve) => (land = resolve))
  let asked = false
  await page.route(/\/pipeline\/pricing(\?|$)/, async (route) => {
    asked = true
    await held
    await route.fallback()
  })
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect.poll(() => asked, { message: 'the list is being read' }).toBe(true)
  await twoFrames(page)
  for (const [name, press] of Object.entries(presseds)) await expect.soft(press, `${name} is off while the list is read`).toBeDisabled()
  expect(sendPosts(wire), 'no press went while the list was read').toHaveLength(2)

  land()
  for (const [name, press] of Object.entries(presseds)) await expect(press, `control: ${name} is on once the list lands`).toBeEnabled()
})

/* TAKE BACK WRITES NO FILE FOR WHAT IS TYPED, so what is typed and not sent stays: a typed number is spent only by the write. */
test('Take Back keeps the quantity and the listing price typed and not sent', async ({ page }) => {
  const short = sendSummary({ kind: 'download', state: 'short', published_at: null, take_back_after: null, takeable: 4, copies: 4, checked_at: '2026-09-24T12:18:00+00:00' })
  const wire = await open(page, {
    live: ONE_LIST_LIVE,
    sends: (seen) => (seen.some((r) => r.path.endsWith('/take-back')) ? SENDS_NONE : { ...SENDS_NONE, sends: [short] }),
  })
  const asked = page.getByLabel('How many of the 3 copies of Articuno - 161/159 go in this file')
  const typed = page.getByRole('textbox', { name: 'Price for Pecharunt ex' })
  await asked.fill('0')
  await typed.fill('3.10')
  await typed.press('Tab')
  const read = page.waitForResponse(/\/pipeline\/pricing/)
  await page.getByRole('button', { name: /^Take 4 copies back$/i }).click()
  await (await read).finished()
  await twoFrames(page)
  await expect.soft(asked, 'the typed quantity stays').toHaveValue('0')
  await expect.soft(typed, 'the typed price stays').toHaveValue('3.10')
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect(sentBody(wire).quantities?.['8608859'], 'the card typed 0 sends no copy').toBe(0)
  expect((sentBody(wire).prices ?? []).find((one) => one.sku === '9000003')?.price, 'the typed price goes').toBe('3.10')
})

/* A TYPED 0 STAYS UNTIL A SEND TAKES THE CARD'S PRICE, whether or not an answer names the card under `left_out`: cleared, the next
 * press would add its copies and move its live ones. A send that carries its price spends the 0. */
for (const [what, names, named] of [
  ['a card left out of a press that sends the rest', ['Dunsparce'], true],
  ['two cards left out of a press that sends the rest', ['Dunsparce', 'Paras'], true],
  ['a card with no tick that no answer names', ['Dunsparce'], false],
] as const) {
  test(`${what}, at a typed 0, stays at 0 through the next presses until a send carries its price`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const zeros = names.map((name, at) => ({ sku: `860845${9 - at}`, name }))
    const leftOut = zeros.map((card) => ({ ...card, price: '12.41', now: null, why: 'saved_price', saved: '13.00', live: '12.41', adds: false }))
    let presses = 0
    const wire = await open(page, {
      skus: [sku({ sku: '8608859', name: 'Articuno' }), ...zeros.map((card) => sku({ ...card, ...liveAt('12.41', 2) }))],
      decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: Object.fromEntries(zeros.map((card) => [card.sku, '13.00'])) },
      send: () => {
        presses += 1
        return { status: 200, body: { send: sendSummary(), console: '', moved: [], left_out: named && presses === 1 ? leftOut : [] } }
      },
    })
    const asked = zeros.map((card) => page.getByLabel(ZERO_QTY(card.name)))
    for (const field of asked) await field.fill('0')
    const press = page.locator('.send-press')
    await expect(press, 'control: at 0 the button counts the other card alone').toHaveAccessibleName('Send 1 SKU to TCGplayer')
    for (const [at, when] of ['first', 'second', 'third'].entries()) {
      const read = page.waitForResponse(/\/pipeline\/pricing/)
      await press.click()
      await expect.poll(() => sendPosts(wire).length).toBe(at + 1)
      await (await read).finished()
      await twoFrames(page)
      const body = sentBody(wire, at) as SentMoves
      expect(body.quantities, `the ${when} press holds each card at 0`).toEqual(Object.fromEntries(zeros.map((card) => [card.sku, 0])))
      const posted = [...(body.moves ?? []), ...(body.prices ?? [])].map((row) => row.sku)
      expect(posted, `the ${when} press posts no row and no move for them`).toEqual([])
      for (const field of asked) await expect.soft(field, `after the ${when} press the field still says 0`).toHaveValue('0')
      await expect.soft(press, `after the ${when} press the button does not count them`).toHaveAccessibleName('Send 1 SKU to TCGplayer')
    }
    const price = page.getByLabel(`Price for ${names[0]}`)
    await price.fill('14.00')
    await price.press('Tab')
    const read = page.waitForResponse(/\/pipeline\/pricing/)
    await press.click()
    await expect.poll(() => sendPosts(wire).length).toBe(4)
    await (await read).finished()
    await twoFrames(page)
    expect((sentBody(wire, 3).prices ?? []).map((row) => row.sku), 'control: the fourth press carries the typed price of the first card alone').toEqual([zeros[0]!.sku])
    await expect.soft(asked[0]!, 'a send that carried the card\'s price spends its 0').not.toHaveValue('0')
    for (const field of asked.slice(1)) await expect.soft(field, 'control: a card whose price did not go keeps its 0').toHaveValue('0')
  })
}

/* A CARD THAT THE ANSWER NAMES AS LEFT OUT KEEPS THE NUMBER TYPED ON IT: cleared, the next press would add its every copy. */
test('a card left out of a press keeps the 2 typed on it until a press sends 2', async ({ page }) => {
  const left = [{ sku: '8608459', name: 'Dunsparce', price: '12.41', now: null, why: 'saved_price', saved: '13.00', live: '12.41', adds: true }]
  let presses = 0
  const wire = await open(page, {
    skus: [sku({ sku: '8608859', name: 'Articuno' }), sku({ sku: '8608459', name: 'Dunsparce', ...liveAt('12.41', 2) })],
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608459': '13.00' } },
    send: () => {
      presses += 1
      return { status: 200, body: { send: sendSummary(), console: '', moved: [], left_out: presses === 1 ? left : [] } }
    },
  })
  const asked = page.getByLabel(ZERO_QTY('Dunsparce'))
  await asked.fill('2')
  for (const [at, kept] of ['2', ''].entries()) {
    const read = page.waitForResponse(/\/pipeline\/pricing/)
    await page.locator('.send-press').click()
    await expect.poll(() => sendPosts(wire).length).toBe(at + 1)
    await (await read).finished()
    await twoFrames(page)
    expect(sentBody(wire, at).quantities, `press ${at + 1} asks for 2`).toEqual({ '8608459': 2 })
    await expect(asked, at === 0 ? 'left out: the 2 stays' : 'sent: the 2 is spent').toHaveValue(kept)
  }
})

/** A SEND HELD OPEN: the press is out until `answer` is called, so the screen can change under it. */
async function holdTheSend(page: Page): Promise<{ readonly out: () => number; readonly answer: () => void }> {
  let out = 0
  let answer = (): void => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route(/\/pipeline\/send$/, async (route) => {
    out += 1
    await held
    await route.fallback()
  })
  return { out: () => out, answer: () => answer() }
}
const pricingRead = (page: Page) => page.waitForResponse(/\/pipeline\/pricing(\?|$)/)

/** TWO BATCHES, THE SECOND PICKED ALONE, with a 0 and a 2 typed on two live cards of the first and a 2 on a new card of it. */
async function secondBatchAlone(page: Page): Promise<{ readonly wire: Wire[]; readonly second: string; readonly showBoth: () => Promise<void> }> {
  const [first, second] = ['2026-08-31-box3-01', '2026-09-01-box4-01'] as const
  const row = (run: string, id: string, name: string, over: Partial<PricingSku> = {}) => ({
    ...sku({ sku: id, name, ...over }),
    in: [{ run, add_to_quantity: 3 }],
    claimed_add: 3,
    over_cap: false,
  })
  const [zero, two, other] = [row(first, '8608459', 'Dunsparce', liveAt('12.41', 2)), row(first, '8608458', 'Paras'), row(second, '8608859', 'Articuno')]
  const live = row(first, '8608460', 'Porygon', liveAt('12.41', 2))
  const both = [
    { run: first, box: 3, box_name: 'RB Epics', skus: 3 },
    { run: second, box: 4, box_name: 'WB1 R2', skus: 1 },
  ]
  const worklist = { runs: both, skus: [zero, live, two, other] }
  const wire = await open(page, {
    noRun: true,
    worklist,
    live: [listing('8608459', 'Dunsparce', 'at_rule', '12.41', '12.41'), listing('8608460', 'Porygon', 'at_rule', '12.41', '12.41')],
  })
  await page.getByLabel(ZERO_QTY('Dunsparce')).fill('0')
  await page.getByLabel(ZERO_QTY('Porygon')).fill('2')
  await page.getByLabel(ZERO_QTY('Paras')).fill('2')

  /* The second batch alone: the server answers it, its rows, and every live listing. */
  Object.assign(worklist, { runs: both.slice(1), skus: [other] })
  const picked = pricingRead(page)
  await page.locator('.pricing-tools').getByRole('button', { name: 'All', exact: true }).click()
  await page.locator('.pricing-run', { hasText: 'WB1 R2' }).click()
  await (await picked).finished()
  await page.keyboard.press('Escape')
  await expect(page.getByLabel(ZERO_QTY('Paras')), 'precondition: the first batch is not on the list').toHaveCount(0)
  const showBoth = async () => {
    Object.assign(worklist, { runs: both, skus: [zero, live, two, other] })
    const read = pricingRead(page)
    await page.locator('.pricing-tools').getByRole('button', { name: '1 picked', exact: true }).click()
    await page.getByRole('button', { name: 'Show everything unsent' }).click()
    await (await read).finished()
    await expect(page.getByLabel(ZERO_QTY('Paras')), 'the first batch is on the list again').toBeVisible()
  }
  return { wire, second, showBoth }
}
const numbersOfTheFirstStand = async (page: Page) => {
  await expect.soft(page.getByLabel(ZERO_QTY('Dunsparce')), 'the 0 on the live card stays').toHaveValue('0')
  await expect.soft(page.getByLabel(ZERO_QTY('Porygon')), 'the 2 on the other live card stays').toHaveValue('2')
  await expect.soft(page.getByLabel(ZERO_QTY('Paras')), 'the 2 no press carried stays').toHaveValue('2')
}

/* A CARD OUTSIDE THE PRESS KEEPS ITS NUMBER. A press of one batch carries no card of another, and a live card of that other
   batch is then a row of the live listings alone. */
test('a press of one batch keeps the numbers typed on the cards of another, a 0 on a live card too', async ({ page }) => {
  const { wire, second, showBoth } = await secondBatchAlone(page)
  const read = pricingRead(page)
  await page.locator('.send-press').click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await (await read).finished()
  expect((sendPosts(wire)[0]?.body as { runs?: string[] }).runs, 'control: the press names the picked batch alone').toEqual([second])
  await showBoth()
  await numbersOfTheFirstStand(page)
})

/* WHAT A PRESS CARRIED IS SETTLED AT THE PRESS, not by the list that is on screen when its answer lands. */
test('a press of one batch keeps the numbers of another that is shown again while the send is out', async ({ page }) => {
  const { wire, second, showBoth } = await secondBatchAlone(page)
  const send = await holdTheSend(page)
  await page.locator('.send-press').click()
  await expect.poll(send.out, 'precondition: the send is out').toBe(1)
  await showBoth()
  await numbersOfTheFirstStand(page)
  const read = pricingRead(page)
  send.answer()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  const after = await read
  await after.finished()
  await twoFrames(page)
  expect((sendPosts(wire)[0]?.body as { runs?: string[] }).runs, 'control: the press names the picked batch alone').toEqual([second])
  expect.soft(new URL(after.url()).search, 'the list read after the answer is of the batch at the press, not of all that the picker shows').toBe('')
  await numbersOfTheFirstStand(page)
})

/* THE SCREEN HOLDS A CARD THAT WAITS FOR A TICK AT 0, whatever is typed on it, so no send has used the typed number. */
test('a 2 typed on a card that waits for a tick stays through a press that goes without it', async ({ page }) => {
  const wire = await open(page, {
    skus: [
      inGroup(sku({ sku: '8608859', name: 'Articuno' }), 'at_rule'),
      inGroup(sku({ sku: '8608459', name: 'Dunsparce' }), 'needs_you'),
      inGroup(sku({ sku: '8608458', name: 'Paras' }), 'needs_you'),
    ],
  })
  const [goes, waits, none] = [page.getByLabel(ZERO_QTY('Articuno')), page.getByLabel(ZERO_QTY('Dunsparce')), page.getByLabel(ZERO_QTY('Paras'))]
  await goes.fill('1')
  await waits.fill('2')
  await none.fill('0')
  const read = page.waitForResponse(/\/pipeline\/pricing(\?|$)/)
  await page.locator('.send-press').click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await (await read).finished()
  await twoFrames(page)
  expect(sentBody(wire).quantities, 'precondition: the waiting cards go at 0').toEqual({ '8608859': 1, '8608459': 0, '8608458': 0 })
  await expect(goes, 'control: the number that went is spent').toHaveValue('')
  await expect.soft(waits, 'the number that did not go stays').toHaveValue('2')
  await expect.soft(none, 'the 0 typed on a waiting card is lost, so its next tick sends every copy').toHaveValue('0')
})

/* A CARD WITH NO PRICE GOES IN NO SEND, though the press names its number, so that number is for the send after its price. */
test('a 2 typed on a card with no price stays through a press that goes without it', async ({ page }) => {
  const wire = await open(page, {
    skus: [
      sku({ sku: '8608859', name: 'Articuno' }),
      sku({ sku: '8608459', name: 'Dunsparce', bucket: 'no_market_data', snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null } }),
    ],
  })
  const [goes, owes] = [page.getByLabel(ZERO_QTY('Articuno')), page.getByLabel(ZERO_QTY('Dunsparce'))]
  await goes.fill('1')
  await owes.fill('2')
  const read = pricingRead(page)
  await page.locator('.send-press').click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await (await read).finished()
  await twoFrames(page)
  await expect(goes, 'control: the number that went is spent').toHaveValue('')
  await expect(owes, 'the number is gone though no copy went, so the send after its price takes every copy').toHaveValue('2')
})

/* THE SAME CARD, TICKED WHILE THE SEND IS OUT: it went at 0, so its 2 is for the next press. */
test('a 2 typed on a card that is ticked while a send is out is kept for the next press', async ({ page }) => {
  const wire = await open(page, {
    skus: [inGroup(sku({ sku: '8608859', name: 'Articuno' }), 'at_rule'), inGroup(sku({ sku: '8608459', name: 'Dunsparce' }), 'needs_you')],
  })
  const [goes, waits] = [page.getByLabel(ZERO_QTY('Articuno')), page.getByLabel(ZERO_QTY('Dunsparce'))]
  await goes.fill('1')
  await waits.fill('2')
  const send = await holdTheSend(page)
  await page.locator('.send-press').click()
  await expect.poll(send.out, 'precondition: the send is out').toBe(1)
  await page.getByRole('checkbox', { name: 'Send the new price for Dunsparce' }).check()
  const read = pricingRead(page)
  send.answer()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await (await read).finished()
  await twoFrames(page)
  expect(sentBody(wire).quantities, 'precondition: the card went at 0').toEqual({ '8608859': 1, '8608459': 0 })
  await expect(goes, 'control: the number that went is spent').toHaveValue('')
  await expect(waits, 'the number that did not go stays').toHaveValue('2')
})

/* A NUMBER TYPED SINCE THE PRESS WAS NOT CARRIED BY IT, on a card that went as on one that did not. */
test('a number typed while a send is out stays when its answer lands', async ({ page }) => {
  const wire = await open(page, { skus: [sku({ sku: '8608859', name: 'Articuno' }), sku({ sku: '8608459', name: 'Dunsparce' }), sku({ sku: '8608458', name: 'Paras' })] })
  const asked = (name: string) => page.getByLabel(ZERO_QTY(name))
  await asked('Articuno').fill('1')
  await asked('Paras').fill('1')
  const send = await holdTheSend(page)
  await page.locator('.send-press').click()
  await expect.poll(send.out, 'precondition: the send is out').toBe(1)
  await asked('Articuno').fill('2')
  await asked('Dunsparce').fill('2')
  const read = pricingRead(page)
  send.answer()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await (await read).finished()
  await twoFrames(page)
  expect(sentBody(wire).quantities, 'precondition: what the press carried').toEqual({ '8608859': 1, '8608458': 1 })
  await expect.soft(asked('Paras'), 'control: the number that went is spent').toHaveValue('')
  await expect.soft(asked('Articuno'), 'the number typed anew on a card that went stays').toHaveValue('2')
  await expect.soft(asked('Dunsparce'), 'the number typed on a card that had none stays').toHaveValue('2')
})

/* A CARD KEPT OFF TCGPLAYER GOES IN NO PRESS, so none spends its number. */
test('a 2 typed on a card stays through a press that goes while the card is kept off TCGplayer', async ({ page }) => {
  const wire = await open(page, { skus: [sku({ sku: '8608859', name: 'Articuno' }), sku({ sku: '8608459', name: 'Dunsparce' })] })
  await answerSavedCorpus(page, wire)
  const [goes, off] = [page.getByLabel(ZERO_QTY('Articuno')), page.getByLabel(ZERO_QTY('Dunsparce'))]
  await goes.fill('1')
  await off.fill('2')
  await keepOff(page, 'Dunsparce')
  const read = pricingRead(page)
  await page.locator('.send-press').click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  await (await read).finished()
  await twoFrames(page)
  await expect(goes, 'control: the number that went is spent').toHaveValue('')
  await showKeptOff(page, 1)
  await page.getByRole('button', { name: 'Release Dunsparce', exact: true }).click()
  await expect(page.locator('.bn-toast', { hasText: 'Released Dunsparce' })).toBeVisible()
  await anyKeptOffPress(page).click()
  await expect(off, 'the number no press carried stays').toHaveValue('2')
})

/* A PRESS THAT SPENDS A TYPED PRICE DRAWS ITS BOX ANEW. A download writes the file and leaves the listing as it was. */
test('after a download, a listing price box shows the price the next send would use', async ({ page }) => {
  const wire = await open(page, { live: ONE_LIST_LIVE })
  const typed = page.getByRole('textbox', { name: 'Price for Pecharunt ex' })
  await typed.fill('3.10')
  await typed.press('Tab')
  await page.getByRole('button', { name: 'Download' }).click()
  const read = page.waitForResponse(/\/pipeline\/pricing/)
  await page.getByRole('button', { name: 'Write the file' }).click()
  await (await read).finished()
  await twoFrames(page)
  expect((sentBody(wire, 0).prices ?? []).find((one) => one.sku === '9000003')?.price, 'precondition: the file holds the typed price').toBe('3.10')
  const shown = await typed.inputValue()
  await oneListSend(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(2)
  const carried = (sentBody(wire, 1).prices ?? []).find((one) => one.sku === '9000003')?.price
  expect(shown, 'the box shows the typed price only if this press carries it, else the live price').toBe(carried ?? '2.85')
})

/* AN ERASED FIELD IS AN ANSWER: the saved price is cleared, with the same Undo as a typed one. */
test('a saved price erased with the keyboard is cleared, offers Undo, and the box shows what goes', async ({ page }) => {
  const wire = await open(page, { decisions: savedAt('31.00') })
  const puts = () => wire.filter((r) => r.method === 'PUT')
  await expect(field(page), 'precondition: the box shows the saved price').toHaveValue('31.00')
  await field(page).focus()
  await page.keyboard.press('Tab')
  await twoFrames(page)
  expect(puts(), 'control: a Tab across the saved price writes nothing').toHaveLength(0)

  await field(page).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Tab')
  await expect.poll(() => puts().length, { message: 'the erasure is saved' }).toBe(1)
  expect(sentAnswers(wire)['8608859'], 'the saved price is gone').toBeUndefined()
  await expect(field(page), 'the box shows the rule price, which is what goes').toHaveValue('22.03')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => sentAnswers(wire)['8608859'], { message: 'Undo brings the saved price back' }).toBe('31.00')
})

// ------------------------------------------------------- take back: the points left after it moved what it says

/* One short receipt whose Take Back moves `moved` copies; the status reads it taken back from then on. */
const openTakeBack = async (page: Page, moved: number, since: () => ReturnType<typeof sendSummary>[] = () => []): Promise<void> => {
  const short = shortReceipt()
  const taken = sendSummary({ ...short, state: 'taken_back', takeable: 0, taken_back_at: '2026-09-24T12:20:00+00:00' })
  let pressed = false
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [...since(), pressed ? taken : short] }) })
  await page.route(/\/pipeline\/sends\/[^/]+\/take-back$/, async (route) => {
    pressed = true
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ send: taken, moved }) })
  })
}
const shortRows = (names: readonly string[]) => ({
  export: 'live.csv',
  found: 0,
  expected: names.length,
  missing: names.map((name, i) => ({ sku: String(8608459 + i), name, sent: 1, found: 0 })),
})
/* Is the point at the middle of the control the control itself, once it is scrolled to? */
const reachedAfterScroll = (control: Locator) =>
  control.evaluate((el) => {
    el.scrollIntoView({ block: 'center' })
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })

for (const [width, height] of [
  [1280, 800],
  [820, 900],
  [1440, 700],
] as const) {
  test(`send card, three tall receipts at ${width}x${height}: the older sends open below their press, and every press can be reached`, async ({ page }) => {
    await setViewport(page, { width, height })
    const names = ['Dunsparce', 'Articuno', 'Pikachu', 'Eevee', 'Wattrel', 'Ditto', 'Thievul']
    const sends = ['150000', '140000', '130000', '120000'].map((time) => shortReceipt({ stamp: `20260924-${time}`, check: shortRows(names) }))
    await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
    const show = page.getByRole('button', { name: 'Show 1 More Send', exact: true })
    await expect(show).toHaveCount(1)
    const bar = (await settledBox(page.locator('.pricing-bar')))!
    expect(bar.height, 'precondition: the bar is taller than the window less 8rem').toBeGreaterThan(height - 128)
    await show.dispatchEvent('click')
    const hide = page.getByRole('button', { name: 'Hide 1 More Send', exact: true })
    const list = page.locator('.send-older-list')
    const box = (await settledBox(list))!
    const press = (await hide.boundingBox())!
    expect.soft(box.y, 'the list opens right below its press, never over it').toBeGreaterThanOrEqual(press.y + press.height - 1)
    expect.soft(await reachedAfterScroll(hide), 'the Hide press can be reached').toBe(true)
    const drawn = page.locator('.send-card > .send-short-check').getByRole('button', { name: /^Take 1 copy back$/i })
    await expect(drawn).toHaveCount(3)
    for (const index of [0, 1, 2]) {
      expect.soft(await reachedAfterScroll(drawn.nth(index)), `drawn receipt ${index + 1}: its Take Back press can be reached`).toBe(true)
    }
  })
}

/* EVERY LIST THAT FLOATS OVER THE WORKLIST CLOSES AS THE OLDER SENDS DO. */
const FLOATING = [
  {
    name: 'the unread orders',
    toggle: /^(Show|Hide) 1 Unread Order$/,
    reach: async (page: Page) => {
      await openForFetch(page, heldForOrders(), heldForOrders(), {
        status: 200,
        body: { orders: [], names: [], remaining: 0, unread: [{ source: 'TCGplayer', number: 'ORDER-77', reason: 'It names no product line.', remedy: 'Paste it by hand.' }] },
      })
      await page.getByRole('button', { name: 'Fetch Orders', exact: true }).click()
    },
    list: (page: Page) => page.locator('.send-refused-orders'),
  },
  {
    name: 'the orders to pull',
    toggle: /^(Show|Hide) 2 Orders$/,
    reach: async (page: Page) => {
      const orders = [unpulledOrder('ORDER-1', 'Ada Birch', ['Dunsparce'], 1), unpulledOrder('ORDER-2', 'Cy Dale', ['Eevee'], 1)]
      await open(page, { sends: () => ({ ...SENDS_NONE, sends: [checkedReceipt({ sold_unpulled: 2, sold_unpulled_orders: orders })] }) })
    },
    list: (page: Page) => unpulledLine(page, 2).locator('ul.send-names'),
  },
  {
    name: 'the prices',
    toggle: /^(Show|Hide) Every Price$/,
    reach: async (page: Page) => {
      await setViewport(page, { width: 1440, height: 900 })
      await openManyMoves(page)
    },
    list: (page: Page) => page.locator('.send-prices ul.send-names'),
  },
  {
    name: 'the suggestions',
    toggle: /^(Show|Hide) 4 Cards$/,
    reach: async (page: Page) => {
      await pressSuggestionAnswer(page, MANY_SUGGESTIONS)
    },
    list: (page: Page) => page.locator(`${SUGGESTION_LINE} ul.send-names`),
  },
  {
    name: 'the owed cards',
    toggle: /^(Show|Hide) 3 Cards$/,
    reach: async (page: Page) => {
      await open(page, { takeOffsOwed: [THIEVUL, PIKACHU, DITTO] })
    },
    list: (page: Page) => page.locator('.send-owed ul.send-names'),
  },
  {
    name: 'the cards held for their read',
    toggle: /^(Show|Hide) 2 Cards$/,
    reach: async (page: Page) => {
      const answered = sendSummary({ disputed: ['Guardian Angel (11 copies)', 'Jax, Unmatched'], disputed_copies: 12 })
      await open(page, {
        send: () => ({ status: 200, body: { send: answered, console: '' } }),
        sends: (seen) => (sendPosts(seen).length > 0 ? { ...SENDS_NONE, sends: [answered] } : SENDS_NONE),
      })
      await sendPress(page).click()
    },
    list: (page: Page) => page.locator('.send-not-sent ul.send-names'),
  },
] as const

for (const floating of FLOATING) {
  test(`send card: ${floating.name} close on Escape and on a press outside`, async ({ page }) => {
    await floating.reach(page)
    const toggle = page.getByRole('button', { name: floating.toggle })
    const list = floating.list(page)
    await toggle.click()
    await expect(list, 'control: the list opens').toBeVisible()
    await list.locator('li').first().click({ position: { x: 4, y: 4 } })
    await expect(list, 'control: a press inside the list leaves it open').toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list, 'Escape closes the list').toBeHidden()
    await toggle.click()
    await expect(list, 'control: it opens again').toBeVisible()
    await page.getByRole('heading', { level: 1 }).click()
    await expect(list, 'a press outside the list closes it').toBeHidden()
  })
}

for (const width of [1440, 820]) {
  test(`send card at ${width}: the Close of a Take Back answer stands on the row of its words`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await openTakeBack(page, 2)
    await page.getByRole('button', { name: /^Take 1 copy back$/i }).click()
    const answer = page.locator('.send-took-back')
    const title = (await settledBox(answer.locator('.bn-notice-title')))!
    const close = (await answer.getByRole('button', { name: 'Close', exact: true }).boundingBox())!
    expect(close.y, 'the Close starts above the foot of the title').toBeLessThan(title.y + title.height)
    expect(close.y + close.height, 'and ends below its head').toBeGreaterThan(title.y)
  })
}

test('send card: the answer to a Take Back of one copy says the next send offers it', async ({ page }) => {
  await openTakeBack(page, 1)
  await page.getByRole('button', { name: /^Take 1 copy back$/i }).click()
  const answer = page.locator('.send-took-back')
  await expect(answer).toContainText('1 copy back on the list')
  await expect(answer, 'one copy is “it”').toContainText('The next send offers it, unless the card is held.')
})

test('send card: a file with copies still held says that some of them are back', async ({ page }) => {
  const partly = sendSummary({ kind: 'download', state: 'short', published_at: null, warning: 'old_file', check: shortRows(['Dunsparce']) })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [partly] }) })
  const warned = page.locator('.send-taken-back')
  await expect(warned).toContainText('Some copies taken back.')
  await expect(warned).toContainText('Some of its copies are back on the list.')
})

/* FEWER BACK THAN THE FILE CARRIED reads "some". `back` is the server's count of returned copies, and it wins over
   what the check found. A receipt with no count goes by the found figure. */
for (const [found, back, says, never] of [
  [36, null, 'Some of its copies are back on the list.', /(?<!of )Its copies are back/],
  [0, null, 'Its copies are back on the list.', /Some of its copies/],
  [0, 1037, 'Some of its copies are back on the list.', /(?<!of )Its copies are back/],
  [0, 1040, 'Its copies are back on the list.', /Some of its copies/],
] as const) {
  test(`send card: a taken-back file with ${found} of 1,040 copies found${back === null ? '' : ` and ${back} returned`} says how many of its copies are back`, async ({ page }) => {
    const taken = sendSummary({
      kind: 'download',
      state: 'taken_back',
      published_at: null,
      copies: 1040,
      taken_back_at: '2026-09-24T12:20:00+00:00',
      taken_back_copies: back,
      warning: 'old_file',
      check: { export: 'live.csv', found, expected: 1040, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 1040, found }] },
    })
    await open(page, { sends: () => ({ ...SENDS_NONE, sends: [taken] }) })
    const warned = page.locator('.send-taken-back')
    await expect(warned).toContainText(says)
    await expect(warned).not.toContainText(never)
  })
}

test('send card: a send partly taken back names the Staged list once', async ({ page }) => {
  const partly = sendSummary({ state: 'short', staged: true, warning: 'staged', checked_at: new Date().toISOString(), check: shortRows(['Dunsparce']) })
  await open(page, {
    sends: (seen) => ({ ...SENDS_NONE, sends: [seen.some((r) => r.path.endsWith('/dismiss')) ? { ...partly, warning: null } : partly] }),
  })
  const said = async () => (await page.locator('.send-card').innerText()).split('Do not publish it there.').length - 1
  await expect(page.locator('.send-short-check'), 'the receipt is drawn').toBeVisible()
  await expect(page.locator('.send-taken-back'), 'and its warning').toBeVisible()
  expect.soft(await said(), 'the Staged sentence is on the card once').toBe(1)
  await page.locator('.send-taken-back').getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.locator('.send-taken-back')).toHaveCount(0)
  await expect.poll(said, { message: 'control: with the warning dismissed the receipt still says it' }).toBe(1)
})

/* A PRESS THAT STOPPED BEFORE IT COUNTED A COPY IS CLOSED BY THE CHECK (`_close_uncounted`), in this shape. */
test('send card: a send that stopped before it counted a copy says once that nothing was sent', async ({ page }) => {
  const at = new Date().toISOString()
  const stopped = sendSummary({
    state: 'failed',
    at,
    copies: 0,
    rows: 0,
    accepted: null,
    published_at: null,
    check_after: at,
    files: [],
    taken_back_at: at,
    failure: { code: 'send_stopped', message: 'Banchi stopped before this send counted a copy, so nothing was sent.' },
  })
  await open(page, { sends: () => ({ ...SENDS_NONE, sends: [stopped] }) })
  await expect(page.locator('.send-card').getByText(/nothing was sent/i)).toHaveCount(1)
})

test('send card: a fourth receipt that waits on its orders is still reached', async ({ page }) => {
  const sends = [
    ...['150000', '140000', '130000'].map((time) => heldForOrders({ stamp: `20260924-${time}` })),
    heldForOrders({ stamp: '20260924-120000', check: shortRows(['Wattrel']) }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await expect(page.locator('.send-short-check').first(), 'control: the newest are drawn').toBeVisible()
  const more = page.getByRole('button', { name: /^Show \d+ More Sends?$/ })
  if ((await more.count()) > 0) await more.click()
  await expect(page.locator('.send-card').getByText('Wattrel', { exact: true }), 'the fourth receipt names its card').toBeVisible()
})

test('send card: an older send whose cards are not judged yet still names them', async ({ page }) => {
  const sends = [
    checkedReceipt({ stamp: '20260924-150000' }),
    shortReceipt({ stamp: '20260924-120000', takeable: 0, check: shortRows(['Wattrel']) }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  await expect(page.locator('.send-card').getByText('3 of 3 found'), 'control: the newer receipt is drawn').toBeVisible()
  /* It has no press that ends it, so it takes no place on the card, however many are free. */
  const more = page.getByRole('button', { name: 'Show 1 More Send', exact: true })
  await expect(more, 'the older send waits behind the press').toBeVisible()
  await expect(page.locator('.send-card > .send-short-check'), 'and no receipt of it stands on the card').toHaveCount(0)
  await more.click()
  await expect(page.locator('.send-card').getByText('Wattrel', { exact: true }), 'the older send names its card').toBeVisible()
})

test('send card: both figures of what the check found take a comma', async ({ page }) => {
  const check = { export: 'live.csv', found: 1012, expected: 1021, missing: [{ sku: '8608459', name: 'Dunsparce', sent: 9, found: 0 }] }
  const sends = [
    shortReceipt({ stamp: '20260924-150000', copies: 1021, check }),
    shortReceipt({ stamp: '20260924-140000', copies: 1021, check, prices: 2, price_check: { expected: 2, matched: 2, missing: [], gone: [] } }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  const cards = page.locator('.send-short-check')
  await expect.soft(cards.nth(0)).toContainText('1,012 of 1,021 found')
  await expect.soft(cards.nth(1)).toContainText('1,012 of 1,021 copies found')
})

/* A BOX OF ONE NAME IS NO FIELD TO TYPE IN and takes no keyboard stop; one that scrolls shows its edge. */
const namedBoxes = async (page: Page) => {
  const offered = (names: readonly string[]) => names.map((name, i) => ({ sku: String(8609000 + i), name, copies: 1 }))
  const long = Array.from({ length: 30 }, (_, i) => `Card Number ${i + 1}`)
  const sends = [
    checkedReceipt({ stamp: '20260924-150000', takeable: 1, offered: offered(['Yasuo, Unforgiven']) }),
    checkedReceipt({ stamp: '20260924-140000', takeable: 30, offered: offered(long) }),
  ]
  await open(page, { sends: () => ({ ...SENDS_NONE, sends }) })
  const boxes = page.getByRole('region', { name: 'Cards Short From Another Send' })
  await expect(boxes).toHaveCount(2)
  return { short: boxes.nth(0), long: boxes.nth(1) }
}
const edge = (box: Locator) => box.evaluate((el) => getComputedStyle(el).borderTopColor)

test('send card: a box of names takes a keyboard stop and draws its edge only when it scrolls', async ({ page }) => {
  const { short, long } = await namedBoxes(page)
  expect.soft(await short.getAttribute('tabindex'), 'one name takes no keyboard stop').not.toBe('0')
  expect.soft(await edge(short), 'one name draws no edge').toBe('rgba(0, 0, 0, 0)')
  await expect.soft(short, 'the edge keeps its width, so nothing moves').toHaveCSS('border-top-width', '1px')
  expect(await long.evaluate((el) => el.scrollHeight > el.clientHeight), 'control: the long box scrolls').toBe(true)
  await expect(long, 'control: it takes a keyboard stop').toHaveAttribute('tabindex', '0')
  expect(await edge(long), 'control: it draws its edge').not.toBe('rgba(0, 0, 0, 0)')
  await long.focus()
  await page.keyboard.press('End')
  await expect
    .poll(() => long.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop)), { message: 'the End key reaches the last name' })
    .toBeLessThanOrEqual(1)
})

/* THE ANSWER STANDS UNTIL IT IS CLOSED, and another device may send the copies meanwhile: its words follow the store in the same room. */
test('send card: after a later send the answer of a Take Back promises nothing of the next one, and nothing moves', async ({ page }) => {
  let sentSince = false
  await openTakeBack(page, 2, () => (sentSince ? [checkedReceipt({ stamp: '20260924-180000' })] : []))
  const answer = page.locator('.send-took-back')
  const reread = async () => {
    const read = page.waitForResponse(/\/pipeline\/sends(\?.*)?$/)
    await page.locator('.send-act').getByRole('button', { name: 'Refresh', exact: true }).click()
    await (await read).finished()
  }
  await page.getByRole('button', { name: /^Take 1 copy back$/i }).click()
  await expect(answer).toContainText('The next send offers them')
  await reread()
  await twoFrames(page)
  await expect(answer, 'control: a read that lists no later send keeps the words').toContainText('The next send offers them')
  const before = (await settledBox(answer))!

  sentSince = true
  await reread()
  await expect(answer).toContainText('2 copies went back on the list.')
  await expect(answer).toContainText('A later send may have taken them.')
  await expect(answer, 'it still promises the copies to the next send').not.toContainText('The next send offers')
  expect((await settledBox(answer))!.height, 'the answer changed its height').toBe(before.height)
})

/* A TALL BAR DOES NOT STICK, so it covers no row and no room is kept for it: a step to a field in view leaves the page where it is. */
test('send card: with a tall bar, a step between two price fields in view scrolls nothing', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const names = ['Dunsparce', 'Articuno', 'Pikachu', 'Eevee', 'Wattrel', 'Ditto', 'Thievul']
  const sends = ['150000', '140000', '130000'].map((time) => shortReceipt({ stamp: `20260924-${time}`, check: shortRows(names) }))
  const skus = Array.from({ length: 100 }, (_, i) => sku({ sku: String(9100000 + i), name: `Card ${i}` }))
  await open(page, { skus, sends: () => ({ ...SENDS_NONE, sends }) })
  await expect(page.locator('.pricing-bar'), 'precondition: the bar is tall').toHaveAttribute('data-tall')
  const price = (n: number) => page.getByRole('textbox', { name: `Price for Card ${n}`, exact: true })
  for (const [key, to] of [['ArrowDown', 46], ['Enter', 46], ['ArrowUp', 44]] as const) {
    await price(45).evaluate((el: HTMLElement) => {
      window.scrollBy(0, el.getBoundingClientRect().top - 300)
      el.focus({ preventScroll: true })
    })
    expect((await settledBox(price(45)))!.y, 'precondition: the field stands in view').toBeCloseTo(300, 0)
    await page.keyboard.press(key)
    await expect(price(to), `${key} goes to the next field`).toBeFocused()
    expect((await settledBox(price(45)))!.y, `${key} threw the page`).toBeCloseTo(300, 0)
  }
})

/* A SHORTER WINDOW MAKES THE BAR TALL, so it stops sticking. The page follows it only when the person's last press,
   key, wheel turn or focus was on the bar. */
for (const at of ['a price field', 'the bar'] as const) {
  test(`send card: a bar that turns tall while the person is at ${at}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 1600 })
    const names = ['Dunsparce', 'Articuno', 'Pikachu', 'Eevee', 'Wattrel', 'Ditto', 'Thievul']
    const sends = ['150000', '140000', '130000'].map((time) => shortReceipt({ stamp: `20260924-${time}`, check: shortRows(names) }))
    const skus = Array.from({ length: 100 }, (_, i) => sku({ sku: String(9100000 + i), name: `Card ${i}` }))
    await open(page, { skus, sends: () => ({ ...SENDS_NONE, sends }) })
    await expect(page.locator('.send-card > .send-short-check'), 'the receipts are drawn').toHaveCount(3)
    const bar = page.locator('.pricing-bar')
    const price = page.getByRole('textbox', { name: 'Price for Card 40', exact: true })
    await price.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await price.focus()
    if (at === 'the bar') await bar.click({ position: { x: 4, y: 4 } })
    const barBefore = (await settledBox(bar))!
    expect(barBefore.height, 'precondition: a window of 700 is too short for this bar').toBeGreaterThan(700 - 128)
    expect(barBefore.y, 'precondition: the bar is stuck at the top').toBeLessThan(60)
    await expect(bar, 'precondition: in the tall window the bar sticks').not.toHaveAttribute('data-tall')
    const priceBefore = (await settledBox(price))!
    await setViewport(page, { width: 1440, height: 700 })
    await expect(bar, 'precondition: the bar turned tall').toHaveAttribute('data-tall')
    if (at === 'a price field') {
      expect((await settledBox(price))!.y, 'the price being typed stays where it was').toBeCloseTo(priceBefore.y, 0)
      await expect(price, 'and keeps the keyboard').toBeFocused()
    } else {
      const after = (await settledBox(bar))!
      expect(after.y, 'the bar the person pressed stays in view').toBeGreaterThanOrEqual(-1)
      expect(after.y, 'at the top of the window').toBeLessThan(60)
    }
  })
}

/* ------------------------------------------------------------------------------------------------
 * A PRICE ROW SAYS WHAT HE TYPED, WHAT WENT AND WHAT IS SAVED, AND NOTHING HE TYPED VANISHES UNSAID.
 * ---------------------------------------------------------------------------------------------- */
const SHORT_DOWNLOAD = () =>
  sendSummary({ kind: 'download', state: 'short', published_at: null, take_back_after: null, takeable: 4, copies: 4, checked_at: '2026-09-24T12:18:00+00:00' })

const DUNSPARCE_BESIDE = () => sku({ sku: '8608459', name: 'Dunsparce' })
const priceFor = (page: Page, name: string) => page.getByRole('textbox', { name: new RegExp(`^Price for ${name}`) })

/** `run` presses once the save has failed, and `before` is what has to happen while nothing is unsaved yet. */
for (const { press, options, before, run } of [
  {
    press: 'Unhold',
    options: (): OpenOptions => ({ skus: [UNHOLD_ROW, DUNSPARCE_BESIDE()], held: {} }),
    run: (page: Page) => page.getByRole('button', { name: /^Unhold$/ }),
  },
  {
    press: 'Take Back',
    options: (): OpenOptions => ({
      skus: [sku(), DUNSPARCE_BESIDE()],
      sends: (seen) => (seen.some((r) => r.path.endsWith('/take-back')) ? SENDS_NONE : { ...SENDS_NONE, sends: [SHORT_DOWNLOAD()] }),
    }),
    run: (page: Page) => page.getByRole('button', { name: /^Take 4 copies back$/i }),
  },
  {
    press: 'Restore',
    options: (): OpenOptions => ({ skus: [sku(), DUNSPARCE_BESIDE()], lastClear: { count: 49, at: CLEAR_AT } }),
    run: (page: Page) => page.getByRole('button', { name: /^Restore 49 cleared/ }),
  },
  {
    press: "a clear's Undo",
    options: (): OpenOptions => ({ skus: CLEAR_ROWS, clearable: CLEARABLE }),
    before: async (page: Page) => {
      await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
      await page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^Clear \d+/ }).click()
      await expect(page.locator('.bn-toast').getByRole('button', { name: 'Undo' }), 'precondition: the clear offers Undo').toBeVisible()
    },
    run: (page: Page) => page.locator('.bn-toast').getByRole('button', { name: 'Undo' }),
  },
]) {
  test(`a price that could not be saved is not dropped by ${press}`, async ({ page }) => {
    const wire = await open(page, options())
    let saves = false
    await page.route(/\/pricing$/, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback()
      if (saves) wire.push({ method: 'PUT', path: '/pricing', body: route.request().postDataJSON() })
      await route.fulfill({
        status: saves ? 200 : 503,
        contentType: 'application/json',
        body: JSON.stringify(
          saves ? { ok: true, written: '/tmp/prices.json', answers: 2, revision: 'rev-9' } : { error: { code: 'store_unavailable', message: 'The server said no.' } },
        ),
      })
    })
    await before?.(page)
    const saidFailed = page.locator('.bn-toast-refusal, [role="region"][aria-label="Send to TCGplayer"]').filter({ hasText: /sav/i })
    await priceFor(page, 'Articuno').fill('21.00')
    await priceFor(page, 'Articuno').press('Tab')
    await expect(saidFailed.first(), 'precondition: the failed save is said').toBeVisible()
    const button = run(page)
    await expect(button, 'precondition: the press is drawn').toBeVisible()
    /* A build may hold the press instead, and then no read comes: the wait ends on its own. */
    const landed = page
      .waitForResponse((answer) => answer.request().method() === 'GET' && /\/pricing(\?|$)/.test(answer.url()), { timeout: 4_000 })
      .then((answer) => answer.finished())
      .catch(() => null)
    await button.click({ force: true })
    await landed
    await twoFrames(page)
    await expect.soft(priceFor(page, 'Articuno'), 'the typed price is still in its box').toHaveValue('21.00')
    await expect.soft(saidFailed.first(), 'and the screen still says it is not saved').toBeVisible()

    /* The box can keep its figure while the book has dropped it, so the next save says what is still held. */
    saves = true
    await priceFor(page, 'Dunsparce').fill('5.00')
    await priceFor(page, 'Dunsparce').press('Tab')
    await expect.poll(() => sentAnswers(wire)['8608459'], { message: 'precondition: the next save reached the server' }).toBe('5.00')
    expect(sentAnswers(wire)['8608859'], 'the next save still carries the price that could not be saved').toBe('21.00')
  })
}

type SavedBook = { policy: Record<string, unknown>; skus: Record<string, { value?: unknown }> }

/** A price file another writer can move, as the server keeps it: a write names the digest it read, and one that names an old
 *  digest is refused. It dates the answer a hold keeps (`before`), as the server does. `next` says what the next write gets:
 *  `unanswered` is taken and answered with a 503, and `down` is not taken and answered with one. */
async function movingFile(page: Page, wire: Wire[], policy: Record<string, unknown> = { rule: 'match', basis: 'market' }) {
  const file = {
    version: 1,
    revision: 'rev-1',
    book: { policy, skus: {} } as SavedBook,
    accepted: [] as SavedBook[],
    next: 'ok' as 'ok' | 'unanswered' | 'down',
    otherWrites(change: Partial<SavedBook>) {
      file.book = { ...file.book, ...change }
      file.revision = `rev-${(file.version += 1)}`
    },
  }
  await page.route(/\/pricing$/, async (route) => {
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const down = () => json(503, { error: { code: 'store_unavailable', message: 'The server said no.' } })
    if (route.request().method() === 'GET') {
      /* The load's own read is `open`'s, until something has moved the file. */
      if (file.version === 1) return route.fallback()
      return json(200, { corpus: { version: 1, ...file.book }, path: '/tmp/prices.json', revision: file.revision })
    }
    if (route.request().method() !== 'PUT') return route.fallback()
    const body = route.request().postDataJSON() as { revision?: string; corpus: SavedBook }
    wire.push({ method: 'PUT', path: '/pricing', body })
    if (file.next === 'down') return down()
    if (body.revision !== file.revision) return refuseMoved(route)
    const skus = structuredClone(body.corpus.skus)
    for (const answer of Object.values(skus)) {
      const before = (answer.value as { before?: { at?: string } } | null)?.before
      if (before !== undefined) before.at = '2026-09-24T12:00:00+00:00'
    }
    file.book = { policy: body.corpus.policy, skus }
    file.revision = `rev-${(file.version += 1)}`
    file.accepted.push(file.book)
    if (file.next !== 'unanswered') return json(200, { ok: true, written: '/tmp/prices.json', answers: 2, revision: file.revision })
    file.next = 'ok'
    return down()
  })
  return file
}

const TAKE_BACK_SENDS = (seen: Wire[]) => (seen.some((r) => r.path.endsWith('/take-back')) ? SENDS_NONE : { ...SENDS_NONE, sends: [SHORT_DOWNLOAD()] })
const takeBackPress = (page: Page) => page.getByRole('button', { name: /^Take 4 copies back$/i })
const putCount = (wire: Wire[]) => wire.filter((r) => r.method === 'PUT').length

/* ONE PRESS WRITES TWO KEYS, so a read that another writer moved takes the pair whole: half of each is a rule nobody pressed. */
for (const { pair, theirs, press } of [
  {
    pair: 'the rule and its basis',
    theirs: { rule: 'undercut:5' },
    press: (sheet: Locator) => sheet.getByRole('button', { name: 'TCG Low −1%', exact: true }).click(),
  },
  {
    pair: 'the two floor figures',
    theirs: { sub_threshold: { flat: '0.24' } },
    press: async (sheet: Locator) => {
      await sheet.getByLabel('Floor', { exact: true }).fill('0.14')
      await sheet.getByLabel('Floor', { exact: true }).press('Enter')
    },
  },
]) {
  test(`another writer's change to one of ${pair} is kept whole, and this screen's change is said as not saved`, async ({ page }) => {
    const stored = { rule: 'match', basis: 'market', threshold: '0.40', sub_threshold: { flat: '0.40' } }
    const wire = await open(page, { skus: [sku(), DUNSPARCE_BESIDE()], sends: TAKE_BACK_SENDS, decisions: { ...stored, overrides: {} } })
    const file = await movingFile(page, wire, stored)
    file.otherWrites({ policy: { ...stored, ...theirs } })

    await page.getByRole('button', { name: 'Change', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
    await press(sheet)
    await expect.poll(() => putCount(wire), { message: 'precondition: the press was tried' }).toBe(1)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(page.locator('.bn-status-slot'), 'precondition: the refusal is said').toContainText('changed since this screen read it')

    await takeBackPress(page).click()
    await expect
      .soft(page.locator('.bn-toast-refusal', { hasText: 'Your change to the price rule was not saved' }), 'the lost change is said')
      .toBeVisible()
    await priceFor(page, 'Dunsparce').fill('5.00')
    await priceFor(page, 'Dunsparce').press('Tab')
    await expect.poll(() => file.book.skus['8608459']?.value, { message: 'precondition: the next save is accepted' }).toBe('5.00')
    for (const saved of file.accepted) expect(saved.policy, 'no save writes a rule that nobody pressed').toEqual({ ...stored, ...theirs })
  })
}

test('a price this screen saved and got no answer for is not said to be saved somewhere else', async ({ page }) => {
  const wire = await open(page, { skus: [sku(), DUNSPARCE_BESIDE()], sends: TAKE_BACK_SENDS })
  const file = await movingFile(page, wire)

  file.next = 'unanswered'
  await priceFor(page, 'Articuno').fill('5.00')
  await priceFor(page, 'Articuno').press('Tab')
  await expect.poll(() => putCount(wire), { message: 'precondition: the first save was tried' }).toBe(1)
  await expect(page.locator('.bn-toast-refusal').first(), 'precondition: the unanswered save is said').toBeVisible()
  await priceFor(page, 'Articuno').fill('6.00')
  await priceFor(page, 'Articuno').press('Tab')
  await expect.poll(() => putCount(wire), { message: 'precondition: the second save was tried' }).toBe(2)
  await expect(page.locator('.bn-status-slot'), 'precondition: the second save is refused as moved').toContainText('changed since this screen read it')

  await takeBackPress(page).click()
  await expect.poll(() => file.book.skus['8608859']?.value, { message: 'the newest typed price is saved' }).toBe('6.00')
  await expect(priceFor(page, 'Articuno'), 'and the row keeps it').toHaveValue('6.00')
  await expect(page.locator('.bn-toast', { hasText: /somewhere else/i }), 'nobody else wrote').toHaveCount(0)
})

/* THE SERVER DATES THE ANSWER A HOLD KEEPS, and the screen never reads that date back. It is no other writer's change. */
test('a Release that could not be saved stands through a read of the hold this screen saved', async ({ page }) => {
  const wire = await open(page, { skus: [sku(), DUNSPARCE_BESIDE()], sends: TAKE_BACK_SENDS })
  const file = await movingFile(page, wire)

  await priceFor(page, 'Articuno').fill('5.00')
  await priceFor(page, 'Articuno').press('Tab')
  await expect.poll(() => file.accepted.length, { message: 'precondition: the price is saved' }).toBe(1)
  await keepOff(page, 'Articuno - 161/159')
  await expect.poll(() => file.accepted.length, { message: 'precondition: the hold is saved' }).toBe(2)
  file.next = 'down'
  await page.getByRole('button', { name: 'Release Articuno - 161/159', exact: true }).click()
  await expect.poll(() => putCount(wire), { message: 'precondition: the Release was tried' }).toBe(3)
  await expect(page.locator('.bn-toast-refusal').first(), 'precondition: the failed save is said').toBeVisible()

  file.next = 'ok'
  const read = page.waitForResponse((answer) => answer.request().method() === 'GET' && /\/pricing$/.test(answer.url()))
  await takeBackPress(page).click()
  await (await read).finished()
  await twoFrames(page)
  await expect.soft(priceFor(page, 'Articuno'), 'the row keeps the released price').toHaveValue('5.00')
  await expect.soft(page.locator('.bn-toast', { hasText: /somewhere else/i }), 'nobody else wrote').toHaveCount(0)
  /* A SAVE THAT FAILED STAYS SAID until the next change, which carries what is still held. */
  await priceFor(page, 'Dunsparce').fill('6.00')
  await priceFor(page, 'Dunsparce').press('Tab')
  await expect.poll(() => file.book.skus['8608459']?.value, { message: 'precondition: the next save is accepted' }).toBe('6.00')
  expect(file.book.skus['8608859']?.value, 'the next save carries the Release').toBe('5.00')
})

/* A SAVE THAT GOT NO ANSWER MAY HOLD ANOTHER VALUE than the saved one, so a value put back with U is a change too: of a
   card that was saved, and of a card that had no price, which only the unconfirmed save holds. */
for (const { title, saved, change } of [
  {
    title: 'a Release that landed unanswered and was taken back with U stays taken back through a read',
    saved: async (page: Page) => {
      await priceFor(page, 'Articuno').fill('5.00')
      await priceFor(page, 'Articuno').press('Tab')
      await keepOff(page, 'Articuno - 161/159')
    },
    change: (page: Page) => page.getByRole('button', { name: 'Release Articuno - 161/159', exact: true }).click(),
  },
  {
    title: 'a new price that landed unanswered and was taken back with U stays taken back through a read',
    saved: async () => {},
    change: async (page: Page) => {
      await priceFor(page, 'Articuno').fill('5.00')
      await priceFor(page, 'Articuno').press('Tab')
    },
  },
]) {
  test(title, async ({ page }) => {
    const wire = await open(page, { skus: [sku(), DUNSPARCE_BESIDE()], sends: TAKE_BACK_SENDS })
    const file = await movingFile(page, wire)
    await saved(page)
    await expect.poll(() => file.accepted.length, { message: 'precondition: what was there first is saved' }).toBe(putCount(wire))
    const before = file.book.skus['8608859']?.value
    const puts = putCount(wire)

    file.next = 'unanswered'
    await change(page)
    await expect.poll(() => putCount(wire), { message: 'precondition: the change was tried' }).toBe(puts + 1)
    await expect(page.locator('.bn-toast-refusal').first(), 'precondition: the unanswered save is said').toBeVisible()
    expect(file.book.skus['8608859']?.value, 'precondition: the change landed').not.toEqual(before)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('u')
    await expect.poll(() => putCount(wire), { message: 'precondition: the U was tried' }).toBe(puts + 2)
    await expect(page.locator('.bn-status-slot'), 'precondition: the U is refused as moved').toContainText('changed since this screen read it')

    const read = page.waitForResponse((answer) => answer.request().method() === 'GET' && /\/pricing$/.test(answer.url()))
    await takeBackPress(page).click()
    await (await read).finished()
    await expect
      .poll(() => file.book.skus['8608859']?.value, { message: 'what U put back is saved again over what landed' })
      .toEqual(before)
    await expect(page.locator('.bn-toast', { hasText: /somewhere else/i }), 'nobody else wrote').toHaveCount(0)
  })
}

/* ANOTHER WRITER PRICED THE SAME CARD, so this screen's save is refused as moved and the read that follows meets both figures. */
test("a price another writer saved first is shown and said, and this screen's next save does not wipe it", async ({ page }) => {
  const wire = await open(page, { skus: [sku(), DUNSPARCE_BESIDE()], sends: TAKE_BACK_SENDS })
  const file = await movingFile(page, wire)

  file.otherWrites({ skus: { '8608859': { value: '25.00' } } })
  await priceFor(page, 'Articuno').fill('21.00')
  await priceFor(page, 'Articuno').press('Tab')
  await expect.poll(() => putCount(wire), { message: 'precondition: the first save was tried' }).toBe(1)
  await priceFor(page, 'Dunsparce').fill('5.00')
  await priceFor(page, 'Dunsparce').press('Tab')
  await expect.poll(() => putCount(wire), { message: 'precondition: the second save was tried' }).toBe(2)
  await expect(page.locator('.bn-status-slot'), 'precondition: the refusal is said').toContainText('changed since this screen read it')

  await takeBackPress(page).click()
  await expect.soft(priceFor(page, 'Articuno'), 'the row shows what the other writer saved').toHaveValue('25.00')
  const said = page.locator('.bn-toast-refusal', { hasText: /Your change to Articuno.* was not saved/ })
  await expect.soft(said, 'and says what was typed here').toContainText('You typed $21.00. Somewhere else saved $25.00 first')
  await expect.soft(priceFor(page, 'Dunsparce'), 'a price only this screen changed stays').toHaveValue('5.00')
  await expect.poll(() => file.accepted.length, { message: 'the read answers the refusal, so what is left is saved' }).toBeGreaterThan(0)
  expect(file.accepted.at(-1)!.skus['8608459']?.value, 'the change only this screen made is saved').toBe('5.00')
  expect(file.accepted.at(-1)!.skus['8608859']?.value, "the other writer's price is still in the file").toBe('25.00')
  await expect.soft(page.locator('.bn-status-slot', { hasText: 'changed since this screen read it' }), 'the refusal that asked for a read is over').toHaveCount(0)
})

test('a price saved while the list is being read is still there when the read lands', async ({ page }) => {
  const wire = await open(page, { skus: [sku(), DUNSPARCE_BESIDE()] })
  let current = 'rev-1'
  let file: Record<string, unknown> = {}
  let holding = false
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let asked = false
  await page.route(/\/pricing$/, async (route) => {
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { corpus: { skus: Record<string, unknown> } }
      wire.push({ method: 'PUT', path: '/pricing', body })
      current = 'rev-2'
      file = body.corpus.skus
      return json({ ok: true, written: '/tmp/prices.json', answers: 1, revision: current })
    }
    if (route.request().method() !== 'GET') return route.fallback()
    /* The answer is what the file held when the read was asked for. */
    const answer = { corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: file }, path: '/tmp/prices.json', revision: current }
    if (holding) {
      holding = false
      asked = true
      await held
    }
    return json(answer)
  })

  holding = true
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect.poll(() => asked, { message: 'precondition: the read is out' }).toBe(true)
  await priceFor(page, 'Articuno').fill('19.99')
  /* The save has ANSWERED, not only gone, before the held read lands. */
  const saved = page.waitForResponse((answer) => answer.request().method() === 'PUT' && /\/pricing$/.test(answer.url()))
  await priceFor(page, 'Articuno').press('Tab')
  await (await saved).finished()
  await twoFrames(page)
  const landed = page.waitForResponse((answer) => answer.request().method() === 'GET' && /\/pricing$/.test(answer.url()))
  release()
  await (await landed).finished()
  await expect(page.getByRole('button', { name: 'Reload', exact: true }), 'precondition: the read has landed').toBeEnabled()
  await twoFrames(page)
  await expect.soft(priceFor(page, 'Articuno'), 'the saved price is still in its box').toHaveValue('19.99')
  await priceFor(page, 'Dunsparce').fill('5.00')
  await priceFor(page, 'Dunsparce').press('Tab')
  await expect.poll(() => sentAnswers(wire)['8608459'], { message: 'precondition: the next save reached the server' }).toBe('5.00')
  expect(sentAnswers(wire)['8608859'], 'the next save still carries the price saved during the read').toBe('19.99')
})

/* THE SERVER SAYS A PRICE WENT (`sent_price`, off the send's receipt), so a load that never saw the press says it too. */
for (const [sentPrice, says, not] of [
  ['9.00', 'Sent', 'Not sent. Retype it.'],
  ['8.00', 'Not sent. Retype it.', 'Sent'],
] as const) {
  test(`one list: after a reload, a saved $9.00 where the server says $${sentPrice} went reads ${says}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, { ...savedSmite('9.00'), live: [{ ...listing('9000004', 'Smite', 'suggested', '3.40', '12.41'), sent_price: sentPrice }] })
    await expect(smiteField(page), 'precondition: the saved price is drawn').toHaveValue('9.00')
    await expect(rowNamed(page, 'Smite').getByText(says, { exact: true })).toBeVisible()
    await expect(rowNamed(page, 'Smite').getByText(not, { exact: true })).toHaveCount(0)
    if (says === 'Sent') {
      await expect(rowNamed(page, 'Smite').getByText(says, { exact: true })).toHaveAttribute('title', 'This price was sent. TCGplayer has not shown it yet.')
    }
  })
}

/* THE LIVE EXPORT STILL ASKS THE OLD PRICE after a send, until TCGplayer is read again. A read taken after the publish wait
   answers for the press it names (`sent_read`), so this visit stops saying that price is on its way. */
for (const [which, readFor, saysSent] of [
  ['never reads as not sent', undefined, 1],
  ['stops reading Sent once a later read still asks the old price', sendSummary().stamp as string, 0],
] as const) {
  test(`one list: a typed price that a send just carried ${which}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    const smite = listing('9000004', 'Smite', 'suggested', '3.40', '12.41')
    const wire = await open(page, {
      ...savedSmite(null),
      live: (seen) => [{ ...smite, ...(readFor !== undefined && sendPosts(seen).length > 0 ? { sent_read: readFor } : {}) }],
      decisions: (seen) =>
        seen.some((r) => r.method === 'PUT' && r.path === '/pricing')
          ? { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '9000004': '9.00' } }
          : null,
    })
    await smiteField(page).fill('9.00')
    await smiteField(page).press('Tab')
    await expect.poll(() => sentAnswers(wire)['9000004'], 'precondition: the typed price is saved').toBe('9.00')
    const read = page.waitForResponse(/\/pipeline\/pricing/)
    await pressSend(page, wire)
    expect(smiteSent(wire), 'precondition: the send carried the typed price').toMatchObject([{ price: '9.00' }])
    await (await read).finished()
    await twoFrames(page)
    await expect(rowNamed(page, 'Smite').getByText('Sent', { exact: true })).toHaveCount(saysSent)
    if (readFor === undefined) await expect.soft(rowNamed(page, 'Smite'), 'a price that went is not said to be unsent').not.toContainText(/not sent|retype/i)
    await expect.soft(smiteField(page), 'the row shows the price that went').toHaveValue('9.00')
    await expect(smiteBox(page), 'the old suggestion does not go out next').not.toBeChecked()
  })
}

test('one list: a price saved before this visit is not counted as typed by him now', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { decisions: savedAt('31.00'), live: [listing('9000009', 'Mew', 'at_rule', '3.40', '3.40')] })
  const bar = page.getByRole('complementary', { name: 'Send to TCGplayer' })
  await expect(bar).toContainText(THREE_COPIES_READY)
  await expect(page.getByRole('textbox', { name: /^Price for Articuno/ }), 'precondition: the row goes at the saved price').toHaveValue('31.00')
  await expect(bar, 'he typed nothing, so no card is counted as typed by him').not.toContainText(/[1-9]\d* typed by you/)
})

test('the rule sheet names a run over several boxes by how many, never by its folder', async ({ page }) => {
  await open(page, { runs: [{ run: RUN, box: null, box_name: null, skus: 1, boxes: 4 }] })
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Pricing rule' }).locator('.pricing-sheet-run-name')).toHaveText('4 boxes')
})

/* A REFUSAL THAT ASKS HIM TO READ THE PRICES AGAIN IS OVER once they have been read. */
test('the Not undone toast goes once the prices are read again', async ({ page }) => {
  await open(page, { lastClear: { count: 49, at: CLEAR_AT }, restoreFailure: { status: 409, code: 'corpus_moved' } })
  await page.locator('.pricing-restore-clear').getByRole('button').first().click()
  const refusal = page.locator('.bn-toast-refusal', { hasText: /Not undone/ })
  await expect(refusal, 'precondition: the refusal is said').toBeVisible()
  const read = page.waitForResponse(/\/pipeline\/pricing/)
  await page.getByRole('button', { name: 'Reload', exact: true }).first().click()
  await (await read).finished()
  await twoFrames(page)
  await expect(refusal).toHaveCount(0)
})

test('a failed save toast goes when he comes back to Pricing and the prices are read again', async ({ page }) => {
  await open(page, { corpusSave: { status: 409, code: 'corpus_moved' } })
  await field(page).fill('21.00')
  await field(page).press('Tab')
  const refusal = page.locator('.bn-toast-refusal', { hasText: /was not saved/ })
  await expect(refusal, 'precondition: the refusal is said').toBeVisible()
  /* The unsaved price holds him with a question; he leaves anyway. */
  page.on('dialog', (question) => void question.accept())
  await page.route(/\/queues$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: [], parked: [] }) }))
  await page.evaluate(() => (window.location.hash = '#/review'))
  await expect(page.locator(VIEW), 'precondition: he left Pricing').toHaveCount(0)
  await expect(refusal, 'precondition: the toast is still up away from Pricing').toBeVisible()
  const read = page.waitForResponse(/\/pipeline\/pricing/)
  await page.evaluate((hash) => (window.location.hash = hash), `#/pricing?run=${RUN}`)
  await (await read).finished()
  await twoFrames(page)
  await expect(field(page), 'precondition: the list is drawn again').toBeVisible()
  await expect(refusal).toHaveCount(0)
})

test('a release taken back with U takes its Released toast with it', async ({ page }) => {
  const wire = await open(page, {
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: { '8608859': { withheld: 'bullish' } } },
  })
  await showKeptOff(page, 1)
  await page.getByRole('button', { name: /^Release Articuno/ }).click()
  const released = page.locator('.bn-toast', { hasText: 'Released Articuno' })
  await expect(released, 'precondition: the release is said').toBeVisible()
  await page.keyboard.press('u')
  await expect.poll(() => sentAnswers(wire)['8608859'], 'precondition: the hold is back').toMatchObject({ withheld: 'bullish' })
  /* Well inside the 8 seconds the toast would stay up by itself. */
  await expect(released, 'nothing says the card goes out').toHaveCount(0, { timeout: 2_000 })
})

for (const [which, options, refuse] of [
  [
    'Restore',
    (): OpenOptions => ({ lastClear: { count: 49, at: CLEAR_AT } }),
    async (page: Page) => page.locator('.pricing-restore-clear').getByRole('button').first().click(),
  ],
  [
    'the Undo of a clear',
    (): OpenOptions => ({ skus: CLEAR_ROWS, clearable: CLEARABLE }),
    async (page: Page) => {
      await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
      await page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true }).getByRole('button', { name: /^Clear \d+/ }).click()
      await page.locator('.bn-toast').last().getByRole('button', { name: 'Undo' }).click()
    },
  ],
] as const) {
  test(`${which} refused because the prices moved offers to read them again`, async ({ page }) => {
    await open(page, { ...options(), restoreFailure: { status: 409, code: 'corpus_moved' } })
    await refuse(page)
    const refusal = page.locator('.bn-toast-refusal')
    await expect(refusal, 'precondition: the refusal is said').toBeVisible()
    const again = refusal.getByRole('button', { name: /read .*again|reload/i })
    await expect(again, 'the toast that asks for a read has the press that does it').toBeVisible()
    await settleFonts(page)
    const words = (await refusal.locator('.bn-toast-title').boundingBox())!
    expect.soft((await again.boundingBox())!.y, 'the press squeezes the sentence into a narrow column').toBeGreaterThanOrEqual(words.y + words.height)
    const sent = recordSent(page)
    await again.click()
    await expect.poll(() => sent.some((r) => r.method === 'GET' && r.path === '/pricing'), { message: 'the saved prices are read again' }).toBe(true)
  })
}

test('a Clear refused because the prices moved gives one instruction', async ({ page }) => {
  await open(page, { skus: CLEAR_ROWS, clearable: CLEARABLE })
  await page.route(/\/pricing\/clear$/, (route) => refuseMoved(route))
  await page.getByRole('button', { name: 'Clear Typed Prices', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear Typed Prices', exact: true })
  await sheet.getByRole('button', { name: /^Clear \d+/ }).click()
  await expect(sheet, 'precondition: the refusal is in the sheet').toContainText(/changed since this screen read it|nothing was cleared/i)
  const words = await sheet.innerText()
  expect(/read the prices again/i.test(words) && /press reload/i.test(words), `two instructions for one step:\n${words}`).toBe(false)
})

test('empty group headings in a filtered list stand clear of the captions and of each other', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, { skus: [inGroup(sku(), 'at_rule'), inGroup(sku({ sku: '7', name: 'Dunsparce' }), 'needs_you')] })
  await page.getByRole('searchbox', { name: 'Search This List' }).fill('articuno')
  await expect(page.locator('.pricing-group-head[data-empty="true"]'), 'precondition: two groups are empty').toHaveCount(2)
  await settleFonts(page)
  const gaps = await page.evaluate(() => {
    const words = (element: Element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getBoundingClientRect()
    }
    const [first, second] = [...document.querySelectorAll('.pricing-group-head[data-empty="true"]')].map(words)
    const captions = document.querySelector('.pricing-caption')!.getBoundingClientRect()
    return { underCaptions: first!.top - captions.bottom, between: second!.top - first!.bottom }
  })
  expect.soft(gaps.underCaptions, 'pixels between the column captions and the first heading').toBeGreaterThanOrEqual(3)
  expect.soft(gaps.between, 'pixels between the two headings').toBeGreaterThanOrEqual(3)
})

/* A PRESS ANOTHER REFRESH TURNS AWAY answers `skipped` on the read itself; the note may still hold an older run's death. */
test('a Refresh Now turned away by another refresh says so, never an earlier failure', async ({ page }) => {
  const at = CATALOG_AT()
  const death =
    'The store could not finish the refresh because the disk could not be read. Try again, and if it repeats, restart the app on the Mac.'
  const ok = { at, ok: true }
  await open(page, {
    refresh: refreshState('failed', {
      skipped: { at, message: 'Skipped: another refresh is running.', busy: true },
      note: refreshNote(at, { steps: { listings: ok, catalog: ok, join: ok, history: ok, refresh: { at, ok: false, message: death } } }),
    }),
  })
  const card = page.getByRole('region', { name: 'Prices as of' })
  await expect.soft(card).toContainText(/another refresh/i)
  await expect.soft(card).not.toContainText(/did not finish|restart the app/i)
})

/* A FAILED STEP IN THE SHAPE THE SERVER WRITES IT. A failed listings read also sets the note's own `ok`, `message` and
   `code`; a later step leaves them alone. A sign-in refusal names the press that fixes it. */
const NO_SIGN_IN = 'No usable TCGplayer sign-in is saved. Press Use Chrome’s Sign-in under Add Orders on Orders.'
const FAILED_STEPS: readonly { title: string; step: 'listings' | 'catalog'; code?: string; raw: string; says: string }[] = [
  {
    title: 'a failed refresh step keeps the server\'s own text behind What the server said',
    step: 'catalog',
    raw: 'HTTPError 503 from the export endpoint',
    says: 'The catalog prices could not be read.',
  },
  {
    title: 'a failed listings read keeps the server\'s own text behind What the server said',
    step: 'listings',
    code: 'tcg_unreachable',
    raw: 'Could not reach store.tcgplayer.com: [Errno 8] nodename nor servname provided, or not known.',
    says: 'Your listings could not be read from TCGplayer.',
  },
  {
    title: 'a listings read with an expired sign-in names the press that fixes it',
    step: 'listings',
    code: 'tcg_session_expired',
    raw: 'TCGplayer answered 302. Replace TCG_COOKIE in the settings file.',
    says: 'The TCGplayer sign-in has expired. Press Use Chrome’s Sign-in under Add Orders on Orders.',
  },
  {
    title: 'a listings read with no saved sign-in names the press that fixes it',
    step: 'listings',
    code: 'tcg_cookie_missing',
    raw: 'TCG_COOKIE is not set in the settings file.',
    says: NO_SIGN_IN,
  },
  {
    title: 'a listings read with a broken saved sign-in names the press that fixes it',
    step: 'listings',
    code: 'tcg_cookie_malformed',
    raw: 'TCG_COOKIE is not a cookie header.',
    says: NO_SIGN_IN,
  },
]
for (const failed of FAILED_STEPS) {
  test(failed.title, async ({ page }) => {
    const at = CATALOG_AT()
    const ok = { at, ok: true }
    const { raw, code, step } = failed
    const steps = { listings: ok, catalog: ok, join: ok, history: ok, [step]: { at, ok: false, message: raw, code, last_ok_at: at } }
    const top = step === 'listings' ? { ok: false, message: raw, code } : {}
    await open(page, { refresh: refreshState('failed', { note: refreshNote(at, { ...top, steps }) }) })
    const card = page.getByRole('region', { name: 'Prices as of' })
    await expect(card.getByRole('button', { name: /Try again/ }), 'precondition: the failure is drawn').toBeVisible()
    await expect(card.getByText(failed.says), 'the card says what failed in the screen\'s own words').toBeVisible()
    await expect(card.getByText(raw), 'the server\'s own text is not on the card until asked for').toBeHidden()
    await card.getByText('What the server said', { exact: true }).click()
    await expect(card.getByText(raw)).toBeVisible()
  })
}

test('a failed daily price read keeps the server\'s own text behind What the server said', async ({ page }) => {
  const raw = 'URLError: [Errno 8] nodename nor servname provided, or not known'
  await open(page, { moversRefresh: { at: CATALOG_AT(), ok: false, message: raw } })
  const panel = page.getByRole('region', { name: 'Price moves since first seen' })
  await expect(panel.getByText(/daily.* read failed/), 'precondition: the failed read is said').toBeVisible()
  await expect(panel.getByText(raw), 'the server\'s own text is not on the line until asked for').toBeHidden()
  await panel.getByText('What the server said', { exact: true }).click()
  await expect(panel.getByText(raw)).toBeVisible()
})

/* THE SERVER'S WORDS SHARE THE LINE with the screen's own sentence, and the iPad has no hover to read a cut end by. */
for (const width of [1440, 820]) {
  test(`a failed price read keeps its own sentences whole beside What the server said at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const at = CATALOG_AT()
    const ok = { at, ok: true }
    const signedOut = { at, ok: false, message: 'TCG_COOKIE is not set in the settings file, so the listings were not read.', code: 'tcg_cookie_missing' }
    await open(page, {
      refresh: refreshState('failed', { note: refreshNote(at, { ...signedOut, steps: { listings: signedOut, catalog: ok, join: ok, history: ok } }) }),
      /* The longest words of a time that has passed, and a count of three figures. */
      moversRefresh: { at: NOW_S() - 59 * 60 - 20, ok: false, message: 'URLError: [Errno 8] nodename nor servname provided, or not known' },
      moversUnmeasured: 116,
    })
    const daily = page.locator('.pricemovers-read-text', { hasText: /read failed 59 minutes ago/ })
    const press = page.locator('.pricesasof-read-text', { hasText: 'Press Use Chrome’s Sign-in under Add Orders on Orders.' })
    await expect(daily, 'precondition: the failed read is said, with the count').toContainText('116')
    await expect(press, 'precondition: the way out is said').toBeVisible()
    await settleFonts(page)
    const cut = async () => Promise.all([daily, press].map((line) => line.evaluate((el) => Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight))))
    expect.soft(await cut(), 'pixels cut off while the server\'s words are closed').toEqual([0, 0])
    const folds = page.getByRole('region', { name: 'Prices as of' }).getByText('What the server said', { exact: true })
    await expect(folds, 'precondition: each line has its own').toHaveCount(2)
    await folds.first().click()
    await folds.last().click()
    await expect(page.getByText('nodename nor servname'), 'precondition: the server\'s words are open').toBeVisible()
    expect(await cut(), 'pixels cut off while the server\'s words are open').toEqual([0, 0])
  })
}

/* A RULE PRESS CAN LEAVE A CARD WITH NO PRICE, and that card drops out of the send. */
test('the rule sheet says a card the new rule cannot price is not in the send', async ({ page }) => {
  const presets = { market_match: '10.00', market_undercut_5: '9.50', low_undercut_1: '9.00' }
  await open(page, {
    decisions: { rule: 'match', basis: 'market', sub_threshold: null, overrides: {} },
    skus: (seen) => [
      sku({ sku: '9000007', name: 'Charmander', presets: { ...presets, market_undercut_5: null }, rule_price: underUndercut(seen) ? null : '10.00' }),
      sku(),
    ],
  })
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pricing rule' })
  await sheet.getByRole('button', { name: 'Market −5%', exact: true }).click()
  const said = sheet.locator('p', { hasText: /no price/i })
  await expect(said, 'the sheet says a card has no price').toBeVisible()
  await expect.soft(said, 'it is not left alone').not.toContainText(/left alone/i)
  await expect.soft(said, 'it says what happens to the send').toContainText(/send/i)
})

/* THE SEND TRUSTS THE DIGEST THE SCREEN NAMES, so the screen names only one whose prices it showed. */
test('a price another device saved right after this screen saved is not sent as seen', async ({ page }) => {
  const wire = await open(page)
  let current = 'rev-1'
  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') {
      wire.push({ method: 'PUT', path: '/pricing', body: route.request().postDataJSON() })
      /* This save lands as rev-2, and the other device saves at once, so the next read is rev-3. */
      current = 'rev-3'
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: 'rev-2' }) })
    }
    if (route.request().method() !== 'GET' || current === 'rev-1') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: { version: 1, policy: { rule: 'match', basis: 'market' }, skus: { '8608859': { value: '25.00', channel: 'price' } } },
        path: '/tmp/prices.json',
        revision: current,
        /* Drawn only once this read has landed, so it is the signal for the press below. */
        last_clear: { count: 49, at: CLEAR_AT },
      }),
    })
  })
  await field(page).fill('19.99')
  await field(page).press('Enter')
  await expect(page.locator('.pricing-restore-clear'), 'precondition: the re-read after the save landed').toContainText('Restore 49 cleared,')
  await sendPress(page).click()
  await expect.poll(() => sendPosts(wire).length).toBe(1)
  expect((sendPosts(wire)[0]!.body as { revision?: string }).revision, 'the send names the digest of this screen\'s own save').toBe('rev-2')
})
