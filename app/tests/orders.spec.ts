// Protects: Orders groups by buyer, walks each order, sends a pull with the pressed row's capture id, and shows all six unfillable reasons.
// Governs: D91, D97, D113, D313, D132, D193, D203
import { test, expect, type Locator, type Page, type Request, type Route } from '@playwright/test'
import { sealEveryTest, covered, raiseRefusal, settleAnimations, stubStore, stubSignIn, signInThenTriedAgain, SIGN_IN_PRESS, unloadPrevented } from './shell'
import { line, order, payloadOf, pick, place, progressOf, severalOrders } from './routeFixtures'
import { afterPaint, settleMotion } from './motionSettled'
import { closeFilters, expectFilterRowsLineUp, openFilters, pickFacet, showDoneOnly } from './ordersFilterSheet'
import { recordSent } from './wireOrder'

/** A real, tiny image `route.fulfill` can hand back for a photo read — `inventory.spec.ts`'s
 *  own constant, copied rather than imported (that file's is private): a PNG would need a
 *  Buffer, and this only has to load. */
const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>'

import type {
  InventoryCard,
  Listing,
  OrderLineProgress,
  OrderRow,
  OrdersPayload,
  Place,
  PlaceNeighbor,
  ResolvedLine,
  ResolvedOrder,
  WalkPlan,
  WalkPlanCopy,
  WalkPlanRef,
  WalkPlanShort,
  WalkPlanStop,
  WalkPlanTake,
} from '../src/types'
import { phoneOff, setViewport } from './phoneSwitch'
import { expectPressesReach, expectPressesUnder } from './noticePresses'

/* THE ORDER SCREEN, ASSERTED WHERE NOTHING ELSE CAN SEE IT.
 *
 * `make design-check` ONLY, AND NOT A HARNESS TEST — it must never become one. `docs/GATES.md`'s
 * harness contract is seven Python tests run at the Stop hook, and this starts a browser.
 *
 * WHY IT EXISTS AT ALL. `CLAUDE.md`'s hard rule is "A ROUTE IS NOT A FEATURE", and step 7's own
 * record is 7b shipping with three screens missing from `App.tsx`'s ROUTES table while harness,
 * lint, typecheck and docs-audit were ALL green. Nothing on the path that decides whether a
 * commit proceeds can tell whether a human can open a screen. This file is that check for
 * `#/orders`, which is why its first case is the dullest one in it: does the hash resolve, and
 * does the nav offer the chord.
 *
 * THE FOUR CASES THAT ARE NOT DULL, and each of them is a rule that would otherwise live only in
 * a comment:
 *
 *   ALL SIX REASONS RENDER, INCLUDING THE ZEROS. `Resolution.counts` returns every one and the
 *   route filters none, because reporting only what fired makes "nothing was short" and "nothing
 *   was checked" the same screen. `sku_unknown` is structurally unreachable from this route and
 *   is ALWAYS a zero — case 2 asserts it is drawn anyway, which is the assertion a later "hide
 *   the empties" tidy-up would fail.
 *
 *   A COPY ALREADY SPOKEN FOR IS NOT OFFERED TWICE. `held_by` is the request's own reverse index
 *   over `capture_id`; a screen that ignored it would walk the picker to one drawer for two
 *   envelopes and the second buyer would get a short envelope. Case 3 asserts the row draws the
 *   holder and offers no Pull.
 *
 *   THE PULL SENDS THE ROW'S OWN `cid`. That is the aim check the server refuses on
 *   (`card_changed`), and it is what makes the press safe across a mid-box delete or a
 *   re-shoot. Case 4 reads the POST body and asserts the id came from the row that was pressed
 *   rather than from the first pick on the line.
 *
 *   THE RECEIPT READS THE PRE-WRITE PLACE. `places[]` comes back as it was BEFORE the write; a
 *   sale moves the box's occupancy (D58), so `sales[0].card.place.label` is already
 *   `Box 3 · departed` by the time the answer is composed. Case 5 answers with both and asserts
 *   the receipt shows the one the operator just walked to. This is the case that fails if
 *   somebody "simplifies" the receipt to read the sale.
 *
 * NO REAL REQUEST IS EVER MADE. Every route is intercepted and the POST is RECORDED rather than
 * performed, which is what lets case 4 assert the exact shape the screen would have sent.
 *
 * §13 REPLACES SECTIONS 8, 9, 9a AND 12'S OWN BUILD WHOLE (`docs/specs/order-walk-plan.md`,
 * ruled 2026-09-19): "Orders is inventory's screen with orders in the rail." The cases for
 * `OrdersWalk.tsx`'s `.walkplan-*` markup, the `Tick all` → `Walk N orders` two-press flow and
 * the merged `By buyer` walk are replaced, not adapted — see the banner above that block, deep
 * in this file, for exactly which claims were superseded and why. There is no
 * `order-walk.spec.ts`: an earlier draft of this file's own header named one that was never
 * built; the walk's own cases live in this file, beside the rest of the screen.
 */

const VIEW_ROUTE = '/#/orders'
const VIEW = 'main.orders'

const ORDER_NUMBER = 'A2FFC195-0000F4-006AC'
const OTHER_ORDER = 'B31A0C7D-0001A2-00311'
const SKU = '9191486'

type Wire = { method: string; path: string; body: unknown }

/* `place`, `pick`, `line`, `order` and `payloadOf` live in `./routeFixtures`, so the route sweep
 * builds the same `#/orders` shapes without a second, drifting copy. `ORDER_NUMBER`/`SKU` above
 * match the values baked into those builders' defaults. */

/* ---- `WalkPlan` fixtures, for `OrdersWalk.tsx`'s own `POST /orders/walk-plan` (§7-8) ---------
 *
 * `Orders.tsx`'s client-side `buildWalk` never left the browser, so no case above ever needed a
 * route for it. `OrdersWalk.tsx` fetches the solver's plan from the server (§8, "no `Re-plan`
 * control" — one fetch per pass), so a case that presses "Walk N orders" now needs this stubbed
 * or the request reaches `sealEveryTest`'s own refusal. Shapes echo `pick`/`line`/`order`'s
 * defaults above so a case can mix the two without two different Volcanions. */

/** The convenience shape every case in this file already writes — the flat fields the FIRST
 *  build's `WalkPlanCopy` carried, kept here as the FIXTURE's own vocabulary even though the
 *  real wire type dropped them 2026-09-19 (§8, "the stop, rebuilt"): every one of them now
 *  lives inside `place`, the same block `place()` below already builds for `pick()`. Composing
 *  it here, once, is what let every existing `walkPlanCopy({ box: 5, index: 50, slot: 1, ... })`
 *  call in this file go on reading exactly as it did rather than rewriting ~30 call sites by
 *  hand for a shape the tests never needed to see. `over.place` is the escape hatch for a case
 *  that needs a field this convenience shape does not name. */
type WalkPlanCopyInput = {
  box?: number
  index?: number
  slot?: number | null
  capture_id?: string | null
  cid?: string | null
  card?: number | null
  label?: string | null
  neighbors?: { prev: PlaceNeighbor | null; next: PlaceNeighbor | null } | null
  box_total?: number
  box_closed?: boolean
  fraction?: number | null
  state?: string
  has_photo?: boolean
  here?: boolean
  key?: string
  place?: Partial<Place>
}

function walkPlanCopy(over: WalkPlanCopyInput = {}): WalkPlanCopy {
  const box = over.box ?? 3
  const index = over.index ?? 21
  const builtPlace = place({
    box,
    index,
    slot: over.slot === undefined ? 17 : over.slot,
    card: over.card === undefined ? 17 : over.card,
    label: over.label === undefined ? 'Box 3, Section 2, Card 17' : over.label,
    section: 2,
    box_name: 'RB Epics',
    section_start: 12,
    section_end: null,
    /* THE BOX'S OWN THREE, real since 2026-09-19 (§8's ruling). A copy used to carry none of
       them and `PositionBar` drew its "a box the server could not size" blank track on every
       row for ever (§9a finding 4). A fixture that kept sending 0 would make that defect
       untestable, so the default is a real drawer. */
    box_total: over.box_total ?? 133,
    fraction: over.fraction === undefined ? 0.12 : over.fraction,
    neighbors: over.neighbors === undefined ? null : over.neighbors,
    ...over.place,
  })
  return {
    key: over.key ?? `${box}/${index}`,
    state: over.state ?? 'identified',
    has_photo: over.has_photo ?? false,
    capture_id: over.capture_id === undefined ? 'cap-a' : over.capture_id,
    cid: over.cid === undefined ? (over.capture_id === undefined ? 'cap-a' : over.capture_id) : over.cid,
    place: builtPlace,
    here: over.here ?? true,
  }
}

/** One `GET /inventory`-shaped card — `options.inventoryCards`' own value type. Defaults to
 *  box 3 / index 21 / cap-a, matching `walkPlanCopy()`'s own default, so a case that walks to
 *  the default row and wants the REUSED pane (`CardHeroHead`/`PhotoPanel`/`CardDetailsSection`,
 *  §13) to actually resolve — rather than fall back to the pre-`rawCards` synthesised header —
 *  can pass `{ [\`${box}/${index}\`]: inventoryCard() }` as `inventoryCards` with no further
 *  argument. Every field `InventoryCard` requires is here; only the few a case actually reads
 *  ever need overriding. */
function inventoryCard(over: Partial<InventoryCard> = {}): InventoryCard {
  const base: InventoryCard = {
    box: 3,
    index: 21,
    label: 'Box 3, Section 2, Card 17',
    section: 2,
    card: 17,
    number_display: '025',
    place: place(),
    photo: '/photo/3/21',
    photo_sha256: null,
    set_hint: null,
    moved_from: null,
    set_name: null,
    rarity: 'Rare',
    metadata_finish: 'Normal',
    game: 'pokemon',
    rarity_claim: null,
    note: null,
    captured_at: '2026-08-29T10:00:00+00:00',
    capture_id: 'cap-a',
    cid: null,
    photo_reclaimed_at: null,
    name: 'Volcanion',
    number: '025',
    printed_total: '219',
    confidence: 'high',
    sku: SKU,
    condition: 'Near Mint',
    state: 'listed',
    state_at: null,
    retire_reason: null,
    run: null,
  }
  return { ...base, ...over }
}

function walkPlanTake(over: Partial<WalkPlanTake> = {}): WalkPlanTake {
  // The default ref's `owed` tracks THIS take's own `wanted` (post-override), not a fixed 1 —
  // `order-walk.spec.ts`'s own `walkPlanTake` restates the same reason.
  const forRef: WalkPlanRef = {
    key: `TCGplayer:${ORDER_NUMBER}`,
    number: ORDER_NUMBER,
    buyer: 'Ada Lovelace',
    owed: over.wanted ?? 1,
  }
  return {
    sku: SKU,
    name: 'Volcanion',
    number_display: '025',
    set: null,
    rarity: null,
    condition: 'Near Mint',
    wanted: 1,
    for: [forRef],
    copies: [walkPlanCopy()],
    ...over,
  }
}

function walkPlanStop(over: Partial<WalkPlanStop> = {}): WalkPlanStop {
  return {
    key: 'box/3/section/2',
    box: 3,
    box_name: 'RB Epics',
    section: 2,
    section_name: null,
    pooled: false,
    game: null,
    game_display: null,
    order: 1,
    span: { start: 12, end: 30 },
    takes: [walkPlanTake()],
    ...over,
  }
}

/** The whole plan, `counts` derived from `stops` unless overridden. */
function walkPlanOf(stops: readonly WalkPlanStop[], shortfall: readonly WalkPlanShort[] = []): WalkPlan {
  const copies = stops.reduce((sum, stop) => sum + stop.takes.reduce((s, take) => s + take.copies.length, 0), 0)
  return {
    cost: 'default',
    stops: [...stops],
    shortfall: [...shortfall],
    counts: {
      stops: stops.length,
      boxes: new Set(stops.filter((s) => !s.pooled).map((s) => s.box)).size,
      copies,
      sections_considered: stops.length,
      sections_candidate: stops.length,
      exact: true,
      solve_ms: 4,
    },
  }
}

/** Answers every `POST /orders/walk-plan` with the same plan — one call per pass (§8), so one
 *  stub per case is enough.
 *
 *  IT COUNTS THE CALLS, because "the plan is fetched once per pass" is a rule and not a habit:
 *  a press that re-solved would still LOOK right in a stub that answers the same plan twice. */
async function stubWalkPlan(page: Page, plan: WalkPlan): Promise<{ readonly calls: () => number }> {
  let calls = 0
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    calls += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plan) })
  })
  return { calls: () => calls }
}

/** SELECT THE FIRST BUYER ROW — §13 supersedes §12's own "Tick all, then Start": there is no
 *  Start button and no frozen pass any more. Clicking a buyer selects it and its walk starts
 *  at once, the same as clicking a box opens it (`useOrderWalk`'s `walkedKeys`). "Tick shown"
 *  still exists (it JOINS every walkable buyer's orders in view into the live walk, "Untick
 *  shown" drops them), which is a different thing from starting one. */
async function startWalk(page: Page): Promise<void> {
  await page.locator('.orders-index-row').first().click()
}

/** OPEN THE SELECTED BUYER'S `Manage` SHEET: that buyer's own orders, per order (stand-down,
 *  close-line, declare-kind, hand-fill). Needs a selected buyer on screen already. */
async function openManage(page: Page, at: 'order' | 'overview' = 'order'): Promise<void> {
  await page.locator('main.orders .orders-manage').first().click()
  /* THE SHEET OPENS ON THE BUYER'S OVERVIEW, one row per order. `order` (the default) also opens
     the first order's editor, which is where the lines and the stand-down live. */
  if (at === 'order') await page.locator('.orders-manage-sheet .bn-set-op').first().click()
}

/** OPEN THE STORE'S OWN SHEET from the page header (UX-165, UX-193): the fetch/paste well, the
 *  receipt, the status picker and both backlog stand-downs. They act on every buyer, so they are
 *  never inside one buyer's sheet. */
async function openStore(page: Page): Promise<void> {
  await page.locator('main.orders .orders-filterbar').getByRole('button', { name: 'Add Orders', exact: true }).click()
}

/** One order whose line no pull can reach (`sku_unseen`): the two presses that can close it are the only ones on screen. */
function unseenLineOrder(): OrdersPayload {
  const unseen = line({ reason: 'sku_unseen', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [] })
  return payloadOf(
    [order()],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [unseen] }],
  )
}

/** One order whose line is `no_copies_on_hand`: the one line the "It isn't shipping" press is drawn for. `beside` adds a
 *  second card with copies on hand, for a case that needs a walk: a plan that lists the gone card finds it again. */
function noCopiesLineOrder(beside = false): OrdersPayload {
  const gone = line({ reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, sold: 3, picks: [] })
  const sunrise = { ...line().line, sku: SIBLING_SKU, name: 'Sunrise' }
  const row = order().progress[0]!
  return payloadOf(
    [beside ? order({ wanted: 2, lines: [gone.line, sunrise], progress: [row, { ...row, sku: SIBLING_SKU }] }) : order()],
    [
      {
        key: `TCGplayer:${ORDER_NUMBER}`,
        number: ORDER_NUMBER,
        complete: false,
        outstanding: beside ? 2 : 1,
        lines: beside ? [gone, line({ sku: SIBLING_SKU, fulfilled: 0, outstanding: 1, on_hand: 3, line: sunrise })] : [gone],
      },
    ],
  )
}

/* A card with no copy on hand is titled from the feed's product name, which may carry no card number. The control is the
 * same name with a number. */
for (const [how, number] of [['no card number', ''], ['a card number', ' - #005/298']] as const) {
  test(`the order sheet titles a line with no copy by the card's name, from a product name with ${how}`, async ({ page }) => {
    const payload = noCopiesLineOrder()
    const answer = payload.resolution.orders[0]!
    const gone = answer.lines[0]!
    const named = { ...gone, line: { ...gone.line, number: null, name: `Riftbound League of Legends Trading Card Game - Origins: Cithria of Cloudfield${number} - Near Mint` } }
    await open(page, { orders: { ...payload, resolution: { ...payload.resolution, orders: [{ ...answer, lines: [named] }] } } })

    await openManage(page)
    const title = page.locator('.orders-line-name')
    await expect(title, 'control: the sheet draws the one line').toHaveCount(1)
    await expect(title, 'the line is titled by the card\'s name').toHaveText('Cithria of Cloudfield')
  })
}

/** The walk beside the gone line: copies of the second card alone. */
const besideGonePlan = () => threeCopyPlan(3, { sku: SIBLING_SKU, name: 'Sunrise', wanted: 1 })

/** Two orders the marketplace already settled and one still to ship: the backlog panel's cutoff starts on the live one.
 *  Each is placed at 8 or 9 PM Central, when UTC is already on the next day, so a date cut from the UTC stamp differs.
 *  A shipped `settled` status draws the already-shipped panel in the sheet as well as the old-orders one. */
function backlogOrders(settled = 'Completed - Paid'): OrdersPayload {
  return payloadOf(
    [
      order({ key: 'TCGplayer:A-1', number: 'A-1', buyer: 'Old Buyer', status: settled, recorded: 0, placed_at: '2020-01-02T02:00:00+00:00' }),
      order({ key: 'TCGplayer:A-3', number: 'A-3', buyer: 'Older Buyer', status: settled, recorded: 0, placed_at: '2019-06-02T02:00:00+00:00' }),
      order({ key: 'TCGplayer:A-2', number: 'A-2', buyer: 'Live Buyer', status: 'Ready to Ship', recorded: 0, placed_at: '2020-03-02T02:00:00+00:00' }),
    ],
    [
      { key: 'TCGplayer:A-1', number: 'A-1', complete: false, outstanding: 1, lines: [line()] },
      { key: 'TCGplayer:A-2', number: 'A-2', complete: false, outstanding: 1, lines: [line()] },
      { key: 'TCGplayer:A-3', number: 'A-3', complete: false, outstanding: 1, lines: [line()] },
    ],
  )
}

/**
 * ONE WRITE'S ANSWER, FOR THE REQUESTS A CASE NAMES. Registered after `open()`, so Playwright tries it first: a request whose body
 * passes `applies` is answered with `answer` and recorded into `wire`; every other request falls through to `open()`'s own stub.
 */
async function answerWhen(
  page: Page,
  wire: Wire[],
  path: RegExp,
  applies: (body: { undo?: boolean; preview?: boolean } | null) => boolean,
  answer: { status: number; code: string; message: string },
): Promise<void> {
  await page.route(path, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean; preview?: boolean } | null
    if (!applies(body)) {
      await route.fallback()
      return
    }
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: answer.code, message: answer.message } }),
    })
  })
}

/** The default world: one open order, one resolved line, one copy in box 3. */
function oneOpenOrder(): OrdersPayload {
  return payloadOf(
    [order()],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
  )
}

/**
 * Land on the screen with every route it can reach intercepted, and return the log of what it
 * sent. The order screen DOES read on mount — one call answers the list and the resolution out
 * of one snapshot — so `orders` is the payload that read answers with.
 */
async function open(
  page: Page,
  options: {
    orders?: OrdersPayload | (() => OrdersPayload)
    /* A FUNCTION SEES THE REQUEST, WHICH IS WHAT `refreshed` NEEDS. The pull's post-write
       blocks are an answer to the body's own `refresh` list, so a case proving the walk
       re-describes its other rows has to compose the answer from what was asked. A static
       object still works and is what every older case passes.
       Mutating a stub AFTER the click is the race this repo has recorded (DEBTS 23) — this
       is the stub answering the press it is handed, which is not that. */
    pull?: unknown | ((body: unknown, call: number) => unknown)
    /* Answers every `POST /orders/pull` with this refusal or 5xx instead of `pull`. The write is still recorded into `wire`:
       a 5xx after a commit is a sale the store holds with an answer that says it does not. */
    pullFailure?: { status: number; code: string; message: string }
    preview?: unknown
    fetched?: unknown
    /* THE ALL-STATUSES, SKIP-KNOWN BODY (`D193`) — the ordinary press on
       a device that has never narrowed the picker. A function so a case can answer differently
       across the loop's batches (`remaining > 0` then `0`); the argument is which call this is,
       0-indexed. Defaults to one batch, nothing left, no names — the steady-state append. */
    allStatuses?: unknown | ((call: number) => unknown)
    /* `POST /orders/names` — never sent by the narrowed path, only by the all-statuses loop when
       a batch's `names` is non-empty. */
    names?: unknown
    /* THE CAPTURE SERVER'S BOOT ID, for the one case that is about a restart. A function so a case
       can change it between reads. See the route below for why it has to be every GET. */
    boot?: () => string
    /* `POST /orders/reconcile-backlog` (D203), `{preview: true}` half.
       Defaults to nothing to reconcile, so every case that does not ask for this stays exactly
       as it was before the route existed. */
    reconcilePreview?: unknown
    /* The same route's press half. */
    reconcile?: unknown
    /* `POST /orders/walk-plan`'s INITIAL answer — see the route below, registered
       unconditionally, for why this exists at all. Omit it for a case that does not care about
       the walk (an empty plan, the honest default); pass it for a case that presses `Mark sold`
       on landing, which `stubWalkPlan` called AFTER `open()` cannot reliably reach — see that
       comment for the race this closes. A function answers each read, for a case whose store changes under a sale. */
    walkPlan?: WalkPlan | (() => WalkPlan)
    /* `POST /inventory/copies`'s answer — see the route below for why this exists. Keyed
       `box/index`, matching `getInventoryCopies`'s own wire shape. */
    inventoryCards?: Record<string, InventoryCard>
    /* THE SAME ROUTE'S THIRD FACE (the market-and-listings parity task) — `listings`, keyed
       by SKU, exactly `do_inventory_copies`'s own narrowed shape. Empty by default, matching
       every case that never asks — the honest "no import row yet" `listingFact` already
       draws for a SKU with no entry. */
    inventoryListings?: Record<string, Listing>
    /* `GET /pipeline/runs/<name>/pricing` — `WalkMainPane`'s own per-run market cache (copied
       from `BoxBrowse.tsx`). A function sees the run name asked for, so one case can answer
       two different runs differently; a static object answers every run the same way. Every
       call is logged into `wire` (`path` carries the run name), which is what the "fires
       once"/"fires twice"/"never fires" cases assert on — a call COUNT, not a screen text,
       is the only thing that tells "asked the SAME run twice" apart from "asked once". */
    pricing?: unknown | ((name: string) => unknown)
    /* Land with no query at all: the default view. */
    landing?: boolean
    /* Land with the "Hide unpullable" toggle on (`?pullable=1`), for a case about what that toggle holds. */
    hideUnpullable?: boolean
    /* Land by a link that names the Open view (`?show=open`), which holds no buyer back: for a case about an open
       buyer whose orders all shipped, which the rest view does not list. */
    openByLink?: boolean
    /* `POST /orders/close`'s answer, for a press over more than the default's one order. */
    close?: unknown
  } = {},
): Promise<Wire[]> {
  const wire: Wire[] = []

  let pullCalls = 0
  await page.route(/\/orders\/pull$/, async (route) => {
    const body = route.request().postDataJSON()
    wire.push({
      method: route.request().method(),
      path: new URL(route.request().url()).pathname,
      body,
    })
    if (options.pullFailure !== undefined) {
      await route.fulfill({
        status: options.pullFailure.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: options.pullFailure.code, message: options.pullFailure.message } }),
      })
      return
    }
    const answer =
      typeof options.pull === 'function'
        ? (options.pull as (body: unknown, call: number) => unknown)(body, pullCalls++)
        : (options.pull ?? { undone: false, order_key: '', sku: '', newly: 1, recorded: 1, outstanding: 0, places: [], sales: [] })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })

  /* THE FETCH ROUTE, IN THREE BODIES (D91, and `all_statuses` since `D193`).
     Registered before `/orders$` like every write-shaped route here: the read regex is
     the looser one. A preview body answers the window by status; a `statuses` body answers the
     ingest-shaped orders plus the four counts (the narrowed path); an `all_statuses` body is the
     ordinary press's own loop and answers the same shape plus `names`. Recorded, not performed —
     nothing here reaches TCGplayer, and nothing may: this file runs against whatever real server
     is listening on this checkout's port. */
  let allStatusesCalls = 0
  await page.route(/\/orders\/fetch$/, async (route) => {
    const body = route.request().postDataJSON() as { preview?: boolean; all_statuses?: boolean }
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    const answer =
      body.preview === true
        ? (options.preview ?? {
            range: 'LastThreeMonths',
            total: 370,
            by_status: [
              { status: 'Shipped', count: 280, known: 0 },
              { status: 'Cancelled', count: 88, known: 0 },
              { status: 'Ready to Ship', count: 2, known: 0 },
            ],
            writes_nothing: true,
          })
        : body.all_statuses === true
          ? (typeof options.allStatuses === 'function'
              ? (options.allStatuses as (call: number) => unknown)(allStatusesCalls++)
              : (options.allStatuses ?? { orders: [], matched: 0, skipped_known: 0, detailed: 0, remaining: 0, names: [] }))
          : (options.fetched ?? {
              orders: [
                {
                  source: 'TCGplayer',
                  number: ORDER_NUMBER,
                  placed_at: '2026-08-30',
                  status: 'Ready to Ship',
                  lines: [{ sku: SKU, quantity: 1, name: 'Volcanion', unit_price: '11.88' }],
                },
              ],
              matched: 2,
              skipped_known: 0,
              detailed: 2,
              remaining: 0,
            })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })

  await page.route(/\/orders\/names$/, async (route) => {
    wire.push({
      method: route.request().method(),
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    })
    const body = route.request().postDataJSON() as { names?: unknown[] }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options.names ?? {
          named: body.names?.length ?? 0,
          unchanged: 0,
          unknown: 0,
          total: body.names?.length ?? 0,
          summary: '',
        },
      ),
    })
  })

  await page.route(/\/orders\/ingest$/, async (route) => {
    wire.push({
      method: route.request().method(),
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        added: 1,
        changed: 0,
        unchanged: 0,
        total: 1,
        wrote_nothing: false,
        summary: '1 order added.',
        keys: [`TCGplayer:${ORDER_NUMBER}`],
      }),
    })
  })

  /* ONE BOOT ID ACROSS EVERY READ, WITHOUT TOUCHING THE LIVE SERVER, and only for the case that
   * asks for one.
   *
   * `noteBoot` fires `onServerBoot` when the header CHANGES between two non-empty values. An absent
   * header is a no-op by design, so every other case here is unaffected. But a case stubbing
   * `/orders` with an id of its own, while the routes it does NOT stub reach the real capture server
   * with a different one, makes the value alternate and fires the listener on nearly every read.
   *
   * `/status` AND `/inventory` ARE THE ROUTES THIS FILE DOES NOT OTHERWISE CLAIM, and `/inventory`
   * is not optional: `onPull` re-reads BOTH the ledger and the store
   * (`Orders.tsx`: `await Promise.all([reread(), rereadStore()])`), so stubbing only `/orders` still
   * lets the real server answer with its own id on the same press.
   *
   * STUBBED RATHER THAN FORWARDED, AND THE FIRST DRAFT FORWARDED. A catch-all matched by PORT that
   * called `route.fetch()` also caught `POST /orders/pull` — Playwright matches the most recent
   * route first, so it shadowed the stub `open()` had installed — and sent the write to the real
   * capture server. It was refused there, a fixture's order not existing in a real store, so
   * `pullCopy` threw; `onPull` re-reads only on its success path, so nothing re-read and the payload
   * never moved. The case failed for a reason unrelated to what it tested, and a write came one
   * refusal from a live store. These stubs reach nothing. */
  /* THE HUB'S OTHER READ, UNCONDITIONALLY. `OrdersHub` asks `POST /inventory/copies` after
     every `GET /orders` lands — it needs the cards to resolve a line to copies, scoped to the
     SKUs the ledger just named (DEBT27, site 1) — and this file stubbed the old
     whole-store `GET /inventory` only inside the `boot` branch below, so every case that did
     not ask for a boot header sent that read to the capture port. `sealEveryTest` named it.
     Registered BEFORE the branch, so the boot variant is the newer handler and still wins
     where it is asked for.

     A WRITE-SHAPED ROUTE, REGISTERED BEFORE THE LOOSER READ REGEXES — `/orders$/`'s own rule
     one register down. `/inventory\/copies$/` is a POST and could not collide with `/orders$/`
     regardless, but the ordering is kept uniform with every other route in this file rather
     than argued case by case.

     `options.inventoryCards`, keyed `box/index`, FOR A CASE THAT NEEDS `rawCards` TO RESOLVE —
     `OrdersWalkPane.tsx`'s `currentCard`, which is what turns on the REUSED pane
     (`CardHeroHead`/`PhotoPanel`/`CardDetailsSection`, §13) rather than the synthesised
     fallback header it draws before this read answers. Empty by default, matching every case
     that never asks. */
  await page.route(/\/inventory\/copies$/, async (route) => {
    /* As the server does: a sold card is answered only when the body's `captures` names it. */
    const named = (route.request().postDataJSON() as { captures?: string[] }).captures ?? []
    const cards = Object.entries(options.inventoryCards ?? {}).filter(([, card]) => card.state !== 'sold' || named.includes(card.capture_id ?? ''))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cards: Object.fromEntries(cards), listings: options.inventoryListings ?? {} }),
    })
  })

  /* THE WALK PANE'S OWN PER-RUN MARKET CACHE (`WalkMainPane`, copied from `BoxBrowse.tsx`) —
   *  `GET /pipeline/runs/<name>/pricing`. Every call is pushed into `wire` so a case can count
   *  them: "fires once", "fires twice", "never fires" are all about how many requests this
   *  route saw, never about what the screen drew. Answers nothing by default (an empty
   *  `PricingPayload`), matching every case that never asks. */
  await page.route(/\/pipeline\/runs\/[^/]+\/pricing$/, async (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3] ?? '')
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body: null })
    const answer = typeof options.pricing === 'function' ? (options.pricing as (n: string) => unknown)(name) : (options.pricing ?? { pricing: null, decisions: null, written_at: null })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })

  /* THE WALK'S OWN READ, ALSO UNCONDITIONALLY (§13): selecting a buyer starts their walk at
   * once, so `POST /orders/walk-plan` now fires on ordinary mount, for any fixture that carries
   * a walkable order — not only for a case that presses "Walk N orders", which no longer
   * exists. An EMPTY plan by default, so a case that does not care about the walk never leaks
   * this read to the capture server.
   *
   * `options.walkPlan`, NOT `stubWalkPlan(page, …)` CALLED AFTER `open()`, FOR A CASE THAT
   * WALKS ON LANDING. The sole buyer a single-order fixture draws is auto-selected the moment
   * `GET /orders` answers — `selectedKey`'s own fallback to `shownGroups[0]`, §13's "clicking a
   * buyer selects it and its walk starts at once" applied to the buyer the page lands on
   * already — so the FIRST `walk-plan` request fires from inside `open()`'s own render, before
   * a case's own `await` returns control to it. A `stubWalkPlan` call made after that has
   * already lost the race: Playwright's routes still register in the order added, but the
   * request this file's browser needs answered has often already been sent and fulfilled by
   * this default by the time the call lands, and `useOrderWalk`'s fetch effect is keyed on the
   * WALKED SET, not on time — an unchanged set never asks again. Measured, not assumed: three
   * cases (`the receipt names…`, `Mark sold records…`, `a pooled copy…`, this file's own
   * history) hung 15s on a `Mark sold` button that a stubbed-after plan never populated.
   * `stubWalkPlan` stays correct for a case that changes the SET after landing (ticking a
   * second buyer, replacing the selection) — it is only the FIRST fetch this cannot reach. */
  const planNow = () => (typeof options.walkPlan === 'function' ? options.walkPlan() : options.walkPlan) ?? walkPlanOf([])
  openedPlans.set(page, planNow)
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(planNow()) })
  })

  if (options.boot !== undefined) {
    const withBoot = (body: string) => async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        /* Cross-origin, so the browser hides the id from JS without the second header. The real
           server sends both; sending only the value reproduces a server that never announced its
           restart. */
        headers: {
          'X-Banchi-Boot': options.boot!(),
          'Access-Control-Expose-Headers': 'X-Banchi-Boot',
        },
        body,
      })
    }
    await page.route(/\/status$/, withBoot(JSON.stringify({ cards: 0, next_index: {} })))
    await page.route(/\/inventory\/copies$/, withBoot(JSON.stringify({ cards: {} })))
  }

  /* D113's three writes. Registered BEFORE `/orders$` like every other write-shaped route here,
     because the read regex is the looser one and would otherwise swallow them. */
  for (const [pattern, answer] of [
    [/\/orders\/fill$/, { undone: false, order_key: '', sku: '', moved: 1, recorded: 1, by_hand: 1, outstanding: 0, reason: 'sealed' }],
    [/\/orders\/line-kind$/, { order_key: '', sku: '', kind: 'sealed' }],
    [/\/orders\/close$/, options.close ?? { undone: false, orders: 1, moved: 1, lines: 1, reason: 'shipped_elsewhere', still_open: 0 }],
  ] as const) {
    await page.route(pattern, async (route) => {
      wire.push({
        method: route.request().method(),
        path: new URL(route.request().url()).pathname,
        body: route.request().postDataJSON(),
      })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
    })
  }

  /* D203: registered BEFORE `/orders$`, `/orders/fetch$`'s own rule —
     the read regex is the looser one. Defaults to nothing to reconcile so `ReconcileBacklogPanel`
     draws nothing, keeping every case that does not ask for this one exactly as it was. */
  await page.route(/\/orders\/reconcile-backlog$/, async (route) => {
    const body = route.request().postDataJSON() as { preview?: boolean; cutoff?: string }
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    const answer =
      body.preview === true
        ? (options.reconcilePreview ?? { cutoff: '2026-01-01', total: 0, breakdown: [], writes_nothing: true })
        : (options.reconcile ?? {
            cutoff: '2026-01-01',
            orders: 0,
            moved: 0,
            lines: 0,
            closed: [],
            reason: 'shipped_elsewhere',
            still_open: 0,
          })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })

  await page.route(/\/orders$/, async (route) => {
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body: null })
    const chosen = typeof options.orders === 'function' ? options.orders() : options.orders
    const boot = options.boot?.()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers:
        boot === undefined
          ? undefined
          : { 'X-Banchi-Boot': boot, 'Access-Control-Expose-Headers': 'X-Banchi-Boot' },
      body: JSON.stringify(chosen ?? oneOpenOrder()),
    })
  })

  /* `POST /orders/picks` — the real-picks tier `Orders.tsx` fetches for the buyer or order
   *  actually open, and once for the whole walk. EVERY CASE IN THIS FILE ALREADY WRITES ITS
   *  `picks` INTO THE `/orders` FIXTURE ABOVE, so this stub answers from that SAME payload
   *  rather than needing a second one per case: it echoes back exactly the resolved orders
   *  whose key was asked for. A case testing the split itself stubs this route by hand,
   *  after `open()`, the same way any other default here is overridden. */
  await page.route(/\/orders\/picks$/, async (route) => {
    const body = route.request().postDataJSON() as { keys?: string[] }
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    const chosen = typeof options.orders === 'function' ? options.orders() : options.orders
    const source = (chosen ?? oneOpenOrder()).resolution.orders
    const wanted = new Set(body.keys ?? [])
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ orders: source.filter((one) => wanted.has(one.key)) }),
    })
  })

  /* THE BOX REGISTRY (lane A3): the pick pane's own copies list reads it for the section strip
   *  and the ruler, the way `Inventory.tsx` does — never stubbed here before this lane's
   *  `getBoxes()` read. Empty is honest: `PositionBar` draws without a layout, and no case in
   *  this file needs a real one. */
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [], facet_cells: [] }) })
  })

  /* `landing` opens the bare route, the rest view. Every other case names "Hide unpullable" off, or on with
     `hideUnpullable`, so a fixture's buyer is never hidden by a toggle the case is not about. */
  const toggled = `${VIEW_ROUTE}?pullable=${options.hideUnpullable === true ? '1' : '0'}${options.openByLink === true ? '&show=open' : ''}`
  await page.goto(options.landing === true ? VIEW_ROUTE : toggled)
  await expect(page.locator(VIEW)).toBeVisible()
  return wire
}

/* `open()` RETURNS ON `main.orders`, WHICH DRAWS BEFORE THE ORDERS READ LANDS. A case that asserts
   something is ABSENT (`toHaveCount(0)`) right after it reads the loading shape, where the thing
   can never be, and passes whatever the rule does. Call this first: it waits for `GET /orders` to
   be asked and for the loading shape to go, so the absence is read off the loaded rows. */
async function ordersLoaded(page: Page, wire: Wire[]): Promise<void> {
  await expect.poll(() => wire.some((one) => one.method === 'GET' && one.path.endsWith('/orders'))).toBe(true)
  await expect(page.locator('.orders-stage')).toBeVisible()
  await expect(page.locator('.orders-stage .bn-loading')).toHaveCount(0)
}

/* -------------------------------------------------------------------------------------- 1 */

/* NOTHING HERE MAY REACH THE CAPTURE SERVER — `app/tests/shell.ts` carries the argument. This
   file already stubbed the shell's own `/status` by hand; the shared call replaces it so there
   is one spelling of the rule, and adds what a hand-written stub could not: a catch-all that
   REFUSES and names anything else that gets out. The call has to sit above the file's first
   `test.beforeEach`, which is what `make docs-audit`'s `spec seal` row checks. */
/* The pick the walk stands on: its copies' rows and their presses are in the card pane, beside the
   photograph. The rail's line carries the card and its count only. */
const CURRENT_PICK = '.orders-cardcol'

sealEveryTest()

/* THE DESK THESE CASES ARE ABOUT: the three columns (1000px of column and wider). Choosing a
   buyer enters walk mode, which folds the list and the order header under 1000px, so a case
   about the list or the panel reads them where they stay. Cases about narrower widths set their
   own viewport. */
test.use({ viewport: { width: 1440, height: 900 } })

test('the route resolves, and the nav offers it under its own chord', async ({ page }) => {
  await open(page)

  /* THE DULLEST ASSERTION IN THE FILE AND THE ONE THAT PAYS FOR IT. A screen absent from
     `App.tsx`'s ROUTES table renders the unresolved-hash page instead, which nothing else in
     this repo can tell — harness, lint, typecheck and docs-audit all stay green over it. */
  await expect(page.locator(VIEW)).toBeVisible()

  /* The chord is still `,O`, and it is still printed on the nav link — the keycap's own class
     went with the rebuild, so this reads the `kbd` inside the link for this route. */
  await expect(page.locator('a.app-nav-link[href="#/orders"] kbd')).toHaveText(',O')
})

/* -------------------------------------------------------------------------------------- 2 */

/* ============================================================== D113: the three closes ==== */

test('a line no pull can reach offers the two presses that can, and each sends its own body', async ({
  page,
}) => {
  /* THE CASE THE WHOLE ENTRY IS ABOUT. A `sku_unseen` line has no card in the store and never
     will, so `POST /orders/pull` — which needs a capture_id — can never close it. Before D113
     the remedy row was the end of the road and three real orders sat open behind it. */
  /* A second line whose one copy left through a sale on Inventory, for the third press: Already Sent It. */
  const unseen = unseenLineOrder()
  const other = '9197754'
  const gone = line({ sku: other, reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, sold: 1, picks: [], line: { ...line().line, sku: other, name: 'Sunrise' } })
  unseen.resolution.orders[0]!.lines.push(gone)
  const wire = await open(page, { orders: unseen })
  // `do_order_fill` answers with the SKU and the reason it was sent.
  await page.route(/\/orders\/fill$/, async (route) => {
    const body = route.request().postDataJSON() as { reason: string; sku: string }
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: body.sku, moved: 1, recorded: 1, by_hand: 1, outstanding: 0, reason: body.reason }),
    })
  })

  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()

  /* THE CLASSIFICATION IS A SEPARATE PRESS FROM THE FILL, and the shipping lane is why: a sealed
     product must be classifiable BEFORE it ships, or the routing answer arrives after it stopped
     mattering. Two controls here is the assertion, not an accident of layout. */
  await stand.getByRole('button', { name: 'Sealed Product' }).click()
  await expect
    .poll(() => wire.filter((one) => one.path === '/orders/line-kind').length)
    .toBe(1)
  expect(wire.find((one) => one.path === '/orders/line-kind')?.body).toEqual({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    kind: 'sealed',
  })

  /* The fill names a COUNT and a REASON and no copy at all — there is no capture id to send,
     which is the entire reason this route exists beside `/orders/pull`. */
  await stand.getByRole('button', { name: /shipped/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/fill').length).toBe(1)
  const fill = wire.find((one) => one.path === '/orders/fill')?.body as Record<string, unknown>
  expect(fill).toEqual({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    count: 1,
    reason: 'off_system',
  })
  /* NO capture_id, NO targets, NO box, NO index. A hand-fill that carried a position would be
     claiming to know which physical card went, which is exactly what it does not know. */
  expect(Object.keys(fill)).not.toContain('targets')
  expect(Object.keys(fill)).not.toContain('capture_id')
  await expect(page.locator('.bn-toast-receipt', { hasText: 'Volcanion' }), 'control: a card from outside this store keeps its own words').toContainText('not photographed here')

  /* THE RECEIPT FOR ALREADY SENT IT: that copy was on hand and photographed, and left through a sale. */
  await page.locator('.orders-manage-sheet').getByRole('button', { name: /^Already Sent It$/ }).click()
  const receipt = page.locator('.bn-toast-receipt', { hasText: 'Sunrise' })
  await expect(receipt).toContainText(ORDER_NUMBER)
  const said = await receipt.innerText() // read once: the toast leaves on its own clock
  expect.soft(said, 'the receipt says the card was never photographed, and it was').not.toMatch(/not photographed/i)
  expect.soft(said, 'the receipt calls a single card not a single').not.toMatch(/not a single/i)
  expect(said, 'the receipt says nothing of the card having gone already').toMatch(/sent|sold/i)
})

test('a refused Undo on a hand fill’s toast re-reads the store, as every other refused write does', async ({ page }) => {
  /* D73 as the owner ruled it: a screen re-reads after every write the server answers, a refusal included. The toast's Undo
     of a hand fill calls `undoFill` outside `afterWrite` (`Orders.tsx`, the receipt's `onPress`), so a refusal it gets back
     re-reads nothing and the screen keeps the figure the refused write was meant to move. */
  const wire = await open(page, { orders: unseenLineOrder() })
  /* Registered after `open`, so it answers the reversal, and passes the fill itself on to `open`'s own stub. */
  await page.route(/\/orders\/fill$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean }
    if (body.undo !== true) return route.fallback()
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'count_too_large', message: 'That fill cannot be reversed: the line no longer holds it.' } }),
    })
  })
  const getsOf = () => wire.filter((one) => one.path === '/orders' && one.method === 'GET').length
  const fillsOf = (undo: boolean) =>
    wire.filter((one) => one.path === '/orders/fill' && ((one.body as { undo?: boolean }).undo === true) === undo).length
  /* The walk beside the sheet draws from its own read, so a hand fill, and its Undo, read that again too. */
  let planReads = 0
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    planReads += 1
    await route.fallback()
  })

  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  const beforeKind = getsOf()
  await stand.getByRole('button', { name: 'Sealed Product' }).click()
  await expect.poll(getsOf, 'the classification re-reads the store').toBeGreaterThan(beforeKind)

  const beforeFill = getsOf()
  const plansBeforeFill = planReads
  await stand.getByRole('button', { name: /shipped/i }).click()
  await expect.poll(() => fillsOf(false), 'the hand fill reaches the server').toBe(1)
  await expect.poll(getsOf, 'the fill’s own answer re-reads the store').toBeGreaterThan(beforeFill)
  await expect.soft.poll(() => planReads, { message: 'the fill reads the walk’s plan again', timeout: 3000 }).toBeGreaterThan(plansBeforeFill)
  const settled = getsOf()
  const plansSettled = planReads

  const undo = page.locator('.bn-toast-receipt button.bn-toast-action')
  await expect(undo, 'the fill’s toast offers its Undo').toHaveCount(1)
  await undo.click()
  await expect.poll(() => fillsOf(true), 'the toast’s Undo reaches the server').toBe(1)
  await expect(page.locator('.bn-toast', { hasText: 'That fill cannot be reversed' }), 'the refusal says why in its own words').toBeVisible()
  await expect.poll(getsOf, 'the refused Undo re-reads the store, as every other refused write does').toBeGreaterThan(settled)
  await expect.soft.poll(() => planReads, { message: 'the fill’s Undo reads the walk’s plan again', timeout: 3000 }).toBeGreaterThan(plansSettled)
})

test('a copy that left by the sale door can be recorded, and a line that will not ship can be closed', async ({
  page,
}) => {
  /* THE WALK'S OWN EDGE CASE, reproduced against the real store on 2026-09-06: mark one copy
     sold on `#/inventory` while an order wants three, pull the other two through the walk, and
     the line lands at `no_copies_on_hand` with `outstanding` 1 and no copy any pull can reach.
     `#/inventory`'s sale never touches the ledger (D63), so nothing counted the first copy.

     `no_copies_on_hand` carries THREE truths — this order's copy went out by the sale, another
     buyer took the last one, or it was retired damaged — so both answers are offered and
     neither is assumed. */
  const wire = await open(page, { orders: noCopiesLineOrder() })

  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()

  await stand.getByRole('button', { name: /already sent/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/fill').length).toBe(1)
  expect(wire.find((one) => one.path === '/orders/fill')?.body).toEqual({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    count: 1,
    /* NOT `off_system`. That means this store never photographed the card; this one it did, and
       the row has to say which so the next reader can tell a bookkeeping gap from a blind spot. */
    reason: 'sold_separately',
  })
  /* A retired card has no copy on hand either, so the receipt says only what is true of each. */
  const receipt = page.locator('.bn-toast-receipt')
  await expect(receipt, 'the receipt says the copy was already sent').toContainText('already sent')
  await expect(receipt, 'a retired card was not sold on Inventory').not.toContainText(/sold on Inventory/i)

  /* THE ONLY PLACE `not_shipping` IS REACHABLE. Without this press it is a server capability no
     screen can reach, which is the rule this whole change cites — broken by the change itself.

     IT SENDS `lines`, NOT `orders`, and that is the assertion rather than a detail: the
     order-shaped scope stands EVERY line of the order down, which on a multi-line order would
     close lines nobody answered for. */
  await stand.getByRole('button', { name: /isn.t shipping/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length).toBe(1)
  await expect(page.locator('.bn-toast-receipt', { hasText: 'Closed Volcanion' }), 'the receipt of one closed line says its hold ended').toContainText('Its copies are no longer held for this order.')
  expect(wire.find((one) => one.path === '/orders/close')?.body).toEqual({
    lines: [{ source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU }],
    reason: 'not_shipping',
  })
})

test('a refunded line on a multi-line order is closed alone, and the siblings are not named', async ({
  page,
}) => {
  /* THE CASE THE FIRST BUILD HAD NO PRESS FOR. It drew "It isn't shipping" only where the order
     had ONE line, because the wire was order-shaped and closing a three-line order to answer for
     one refunded line is worse than offering nothing. Both scopes exist now, so the button is
     unconditional and the BODY is what keeps the siblings safe. */
  const gone = line({ reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, sold: 2, picks: [] })
  const sibling = { ...line().line, sku: '9197754', name: 'Sunrise' }
  const wire = await open(page, {
    orders: payloadOf(
      [order({ lines: [gone.line, sibling] })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [gone] }],
    ),
  })

  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /isn.t shipping/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length).toBe(1)

  const body = wire.find((one) => one.path === '/orders/close')?.body as { lines: { sku: string }[] }
  expect(body.lines).toHaveLength(1)
  expect(body.lines[0]?.sku).toBe(SKU)
  /* THE SIBLING IS NOT IN THE BODY AT ALL — not sent and refused, simply never named. */
  expect(JSON.stringify(body)).not.toContain('9197754')
  expect(Object.keys(body)).not.toContain('orders')
})

test('a short line offers no hand-fill, because its copies are still in the boxes', async ({ page }) => {
  /* THE BOUNDARY. `short` means copies are on hand or spoken for, and the remedy really is to
     pull them — a fill button here would invite closing a line whose cards are sitting in box 3,
     and `fulfilled` would then count a copy still on the shelf. */
  const short = line({ reason: 'short', fulfilled: 0, outstanding: 2, on_hand: 1 })
  await open(page, {
    orders: payloadOf(
      [order()],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 2, lines: [short] }],
    ),
  })
  await expect(page.locator(VIEW)).toBeVisible()
  await expect(page.locator('.orders-standdown')).toHaveCount(0)
})

test('a resolved line offers no stand-down, because its remedy is the pick rows', async ({ page }) => {
  /* THE OTHER HALF OF THE RULE. The presses are drawn ONLY where the remedy is a dead end;
     offering "I shipped this by hand" beside a line whose copies are sitting in box 3 is an
     invitation to close it without the walk, and `fulfilled` would then count a copy that is
     still on the shelf. */
  await open(page)
  await expect(page.locator('.orders-standdown')).toHaveCount(0)
})

test('three standing toasts cover nothing of the Add Orders sheet with room beside it, at 1180x820', async ({ page }) => {
  await open(page)
  await setViewport(page, { width: 1180, height: 820 })
  await openStore(page)
  const sheet = page.locator('.orders-store-sheet')
  await expect(sheet).toBeVisible()
  await settleAnimations(page)
  for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
  expect(await covered(page, [['the Add Orders sheet', sheet]]), 'standing toasts cover the sheet').toEqual([])
})

test('an order the marketplace already shipped is proposed for stand-down, and the status only proposes', async ({
  page,
}) => {
  /* MEASURED 2026-09-06: 69 of the owner's 83 open orders were ones TCGplayer had already
     shipped, and because `resolve_all` walks oldest-first they were holding 31 physical copies
     away from the orders that still needed picking. */
  const shipped = order({ status: 'Shipped - In Transit' })
  /* A completed word the server does not close by itself arrives open, and is gone all the same. */
  const completed = order({ key: `TCGplayer:${OTHER_ORDER}`, number: OTHER_ORDER, status: 'Completed - Payment Pending' })
  const wire = await open(page, {
    orders: payloadOf(
      [shipped, completed],
      [
        { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
        { key: `TCGplayer:${OTHER_ORDER}`, number: OTHER_ORDER, complete: false, outstanding: 1, lines: [line({ order: OTHER_ORDER, order_key: `TCGplayer:${OTHER_ORDER}` })] },
      ],
    ),
    /* Two orders stood down, as the server counts them: the receipt reads `moved`. */
    close: { undone: false, orders: 2, moved: 2, lines: 2, reason: 'shipped_elsewhere', still_open: 0 },
  })
  await openStore(page)

  const prompt = page.locator('.orders-backlog')
  await expect(prompt).toBeVisible()
  /* THE STATUS IS NAMED IN THE SENTENCE RATHER THAN ASSERTED AS A CATEGORY. The vocabulary was
     never published, so a screen that said "shipped orders" while matching something else would
     be the guess `order_transport.py` refuses to make, one layer up. */
  await expect(prompt).toContainText('Shipped - In Transit')
  /* What sets this press apart from the by-date one below it: it also takes orders of which part is sold, at any date. */
  await expect.soft(prompt, 'the panel says what its press takes').toContainText('takes part-sold orders too, whatever their date')
  await expect(prompt, 'the panel does not name the completed order it should take').toContainText('Completed - Payment Pending')
  await expect.soft(prompt, 'the panel says what the press will do').toContainText('Ends the hold on their copies.')
  await expect.soft(prompt, 'a shipped order says when to use it').toContainText('Use this only if the cards are still in the box.')
  /* One of the two is completed and not shipped, so the heading and the press say both words. */
  await expect.soft(prompt, 'the heading calls a completed order shipped').toContainText('2 open orders are already shipped or completed')

  await prompt.getByRole('button', { name: 'Stand Down 2 Shipped or Completed Orders' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length).toBe(1)
  await expect.soft(page.locator('.bn-toast-receipt'), 'the receipt says what the press freed').toContainText('Their copies are no longer held for these orders.')
  expect(wire.find((one) => one.path === '/orders/close')?.body).toEqual({
    orders: [
      { source: 'TCGplayer', number: ORDER_NUMBER },
      { source: 'TCGplayer', number: OTHER_ORDER },
    ],
    reason: 'shipped_elsewhere',
  })
})

test('a Ready to Ship order is never proposed for stand-down', async ({ page }) => {
  /* THE PRESS MAY NOT REACH LIVE WORK. `open()`'s default order is Ready to ship, so the prompt
     must not draw at all — a bulk control that swept in the orders you still have to pick would
     be worse than the backlog it exists to clear. */
  const wire = await open(page)
  await ordersLoaded(page, wire)
  await expect(page.locator('.orders-backlog')).toHaveCount(0)
})

test('a status this rule does not recognise is left open rather than swept in', async ({ page }) => {
  /* THE FAIL-CLOSED PROPERTY, AND IT IS THE ONE THIS CONTROL LIVES OR DIES BY. The first build
     matched the NEGATIVE — `status !== 'Ready to Ship'` — which is the open-ended set D113
     refuses on the server, written by hand one layer up. It proposed a live order the moment a
     fixture spelled the status `Ready to ship` with a lower-case s.

     A word the marketplace has not used yet must land on the SAFE side by construction. The two
     directions are not symmetric: a shipped order left open is the status quo and is visible on
     screen, while a live order swept into a bulk close is a card that never gets picked. */
  for (const status of ['Cancelled', 'Pending', 'Awaiting Payment', 'ready to ship', '']) {
    const wire = await open(page, {
      orders: payloadOf(
        [order({ status })],
        [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
      ),
    })
    /* THE SAME URL IS NOT A NAVIGATION, so `open()` on the second status draws the first one's
       rows. Reload, so each status is read and drawn on its own. */
    await page.reload()
    await ordersLoaded(page, wire)
    await expect(page.locator('.orders-backlog')).toHaveCount(0)
    expect(wire.filter((one) => one.path === '/orders/close')).toEqual([])
  }
})

test('the Show facet lists a buyer only in its own state, and each count is the rows it shows (UX-171, UX-172)', async ({
  page,
}) => {
  /* Alice's one line resolved, Bob's is short, Carol's names a card the store has never seen. */
  await open(page, { orders: threeBuyerPayload() })
  await expect(page.locator('.orders-index-row')).toHaveCount(3)

  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const list = page.getByRole('listbox', { name: 'Show' })
  await list.getByRole('option', { name: /^Open/ }).click() // re-pointed: Open is picked at rest, cleared before a narrowing pick
  /* EACH COUNT IS BUYERS, THE ROWS THE LIST WILL DRAW, never lines. */
  await expect(list.getByRole('option', { name: /^Partly picked/ })).toContainText('1')
  await expect(list.getByRole('option', { name: /^Ready/ })).toContainText('1')
  await expect(list.getByRole('option', { name: /^Check/ })).toContainText('1')
  await list.getByRole('option', { name: /^Partly picked/ }).click()
  await closeFilters(page)

  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Bob')
  /* THE ROW CARRIES NO STATUS CHIP: the Show facet says the state (D304, Q2b). */
  await expect(page.locator('.orders-index-row .bn-pill')).toHaveCount(0)
  await expect(page.locator(`${VIEW} .bn-filtercount`)).toContainText('1 of 3 buyers')
  /* No legend of machine codes anywhere on the screen (UX-238, UX-239). */
  await expect(page.locator(VIEW)).not.toContainText('sku_unseen')
})

/** A buyer's one state says what is wrong in words (UX-200), and a pulled-out short line stays
 *  Short (UX-196). */
test('Check names what to look at, in cards', async ({ page }) => {
  const base = threeBuyerPayload()
  /* Carol also has a missing line that is stood down: it owes nothing, so her chip names one reason, not two. */
  const carolRow = base.orders.find((one) => one.buyer === 'Carol')!
  const stoodDown = line({ order: carolRow.number, order_key: carolRow.key, sku: 'SKU-STOOD-DOWN', reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [], line: { ...line().line, sku: 'SKU-STOOD-DOWN' } })
  const closed = { ...carolRow.progress[0]!, sku: stoodDown.sku, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'not_shipping' as const }
  await open(page, {
    orders: {
      ...base,
      orders: base.orders.map((one) => (one === carolRow ? { ...one, wanted: one.wanted + 1, lines: [...one.lines, stoodDown.line], progress: [...one.progress, closed] } : one)),
      resolution: { ...base.resolution, orders: base.resolution.orders.map((one) => (one.key === carolRow.key ? { ...one, lines: [...one.lines, stoodDown] } : one)) },
    },
  })
  /* THE ROW CARRIES NO CHIP (D304, Q2b): the state reads in the walk's head once the buyer is open. */
  const carol = page.locator('.orders-index-row', { hasText: 'Carol' })
  await carol.click()
  await expect(carol).not.toContainText('missing')
  await expect(carol, 'a buyer with every owed copy flagged and none on hand does not read Flagged on the row').toContainText('1 Flagged')
  await expect(page.locator('.orders-panel')).toContainText('1 flagged')
})

/* -------------------------------------------------------------------------------------- 3 */

/* THE FOUR CASES BELOW (this one plus the pull-body, the receipt and the two undo cases) ALL
 * PRESSED `button.orders-pull` DIRECTLY, WHICH NO LONGER EXISTS TO PRESS. `OrderDetail` inside
 * the Manage sheet passes `hidePicks` UNCONDITIONALLY (§13: "the walk beside this sheet is the
 * one place to Mark sold from"), and `hidePicks` filters out every TAKEABLE copy — exactly the
 * ones a `.orders-pull`/`Mark sold` button would ever appear on (`copiesOf`'s own `takeable`,
 * `aimOf(line, pick) !== null && pick.held_by === null`). A copy nobody holds can now be pressed
 * in exactly one place: the walk's own `CardLocations` (`OrdersWalkPane.tsx`), which is
 * `#/inventory`'s own card pane and draws the identical `Mark sold` button
 * (`CardLocations.tsx`'s `renderAction`/`RowAction`) over the SAME write (`onWalkPull` calls the
 * same `pullCopy`, so the wire body these cases assert is unchanged). This is a real change to
 * WHERE the product draws a pressable copy, not a test bug to paper over — the PRODUCT decided
 * it (§13's own ruling), so every case below is re-aimed at the walk rather than at Manage. A
 * copy already spoken for is the opposite case: NOT takeable, so `hidePicks` leaves it alone and
 * it is still exactly where it always was, in `OrderDetail`'s own list. */

test('a copy another line already holds is drawn as spoken for, and is not offered', async ({
  page,
}) => {
  const held = line({
    wanted: 2,
    fulfilled: 2,
    outstanding: 0,
    on_hand: 2,
    picks: [
      pick({ capture_id: 'cap-a' }),
      pick({
        capture_id: 'cap-b',
        index: 22,
        place: place({ index: 22, slot: 18, card: 18, label: 'Box 3, Section 2, Card 18' }),
        held_by: { order: OTHER_ORDER, sku: SKU },
      }),
    ],
  })
  await open(page, {
    orders: payloadOf(
      [order({ wanted: 2 })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 0, lines: [held] }],
    ),
    /* THE FREE COPY, OFFERED — IN THE WALK, the one place a takeable copy is drawn now. The
       sole buyer selects itself on landing (§13), so this is `open()`'s own `walkPlan` rather
       than a `stubWalkPlan` call after — see that option's comment for the race it closes. */
    walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ copies: [walkPlanCopy({ capture_id: 'cap-a' })] })] })]),
  })
  await expect(page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()

  /* THE PROMISED ONE IS NOT — it is not takeable, so `hidePicks` never touches it, and it is
     right where `OrderDetail`'s own list always drew it. ONE ROW, not two: the free copy above
     is gone from this list entirely now, which is the change from the deleted `By order` fold
     this case used to open — hidePicks removes exactly what the walk now offers instead. */
  await openManage(page)
  const rows = page.locator('.orders-pick')
  await expect(rows).toHaveCount(1)
  await expect(rows.first().locator('button.orders-pull')).toHaveCount(0)
  await expect(rows.first().locator('.orders-pick-held')).toContainText(OTHER_ORDER)
})

/* -------------------------------------------------------------------------------------- 4 */

test('the pull sends the capture_id of the row that was pressed, and its own position', async ({
  page,
}) => {
  /* TWO COPIES IN DIFFERENT BOXES, DELIBERATELY — same reason the old fixture used two picks:
     pressing the first would pass against a screen that sent the wrong row's capture_id, and
     the one a mid-box delete turns into a sale of the wrong card. Different boxes (rather than
     two slots of the same box, the old shape) keep the assertion below reading exactly the old
     body: same-box, `onWalkPull`'s own `refresh` list would name the OTHER row's own box/index
     too (D58 — the walk tells the server about every other card whose number the write is about
     to move), which is a real and separate claim this case is not about.

     `open()`'s own `walkPlan`, not `stubWalkPlan` after it — the sole buyer selects itself on
     landing (§13), so the plan has to be this screen's FIRST answer (see that option's comment
     for the race a later stub loses). */
  const wire = await open(page, {
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [
          walkPlanTake({
            copies: [
              walkPlanCopy({ capture_id: 'cap-a' }),
              walkPlanCopy({ box: 5, index: 22, slot: 18, card: 18, label: 'Box 5, Section 2, Card 18', capture_id: 'cap-b' }),
            ],
          }),
        ],
      }),
    ]),
  })

  /* THE SECOND ROW, DELIBERATELY. Pressing the first would pass against a screen that sent
     `picks[0]` for every row — the exact bug this case exists to catch. */
  await page.locator(`${CURRENT_PICK} .card-locations-row`).nth(1).getByRole('button', { name: /^Mark Sold/ }).click()

  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBeGreaterThan(0)
  const sent = wire.find((one) => one.path.endsWith('/orders/pull'))
  expect(sent?.body).toEqual({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    targets: [{ box: 5, index: 22, cid: 'cap-b' }],
  })
})

test('UN-6 — a sale changes nothing but its own row, at 390 (D313, the Opus review round)', async ({
  page,
}) => {
  /* THE BLIND AUDIT'S OWN WORDS: "Orders on phone: after tapping $, the next card (Tricksy
   * Tentacles) slid in with its $ button exactly where I had just tapped." The FIRST build here
   * kept the auto-advance and only disabled the new card's button for a beat (`ADVANCE_GUARD_MS`)
   * — a timing bandaid the Opus review caught with a slower second tap. THE REBUILD DELETES THE
   * ADVANCE: `OrdersWalkPane.tsx`'s `onSell` no longer calls anything that changes `current`.
   * `RowAction` already reads `receipts` fresh every render, so the SAME row's own button turns
   * into `Undo` in place (D57) and nothing else on the pane is re-mounted. This is a REAL D313
   * rect-diff: every other measured box on the pane is asserted equal before and after the
   * press, not just the one button's own coordinate. */
  await setViewport(page, { width: 390, height: 844 })
  const SKU_B = '9191487'
  const lineB = line({
    sku: SKU_B,
    wanted: 1,
    owed: 1,
    fulfilled: 0,
    outstanding: 1,
    on_hand: 1,
    line: { sku: SKU_B, quantity: 1, name: 'Tricksy Tentacles', number: '008', printing: 'Normal', condition: 'Near Mint', rarity: 'Rare', unit_price: '1.24', kind: 'single' },
    picks: [
      pick({
        card_name: 'Tricksy Tentacles',
        card_number: '008',
        box: 3,
        index: 22,
        capture_id: 'cap-b',
        place: place({ box: 3, index: 22, slot: 18, card: 18, label: 'Box 3, Section 2, Card 18' }),
      }),
    ],
  })
  await open(page, {
    orders: payloadOf(
      [
        order({
          wanted: 2,
          lines: [line().line, lineB.line],
          progress: [
            ...order().progress,
            { sku: SKU_B, wanted: 1, recorded: 0, outstanding: 1, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null },
          ],
        }),
      ],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 2, lines: [line(), lineB] }],
    ),
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [
          walkPlanTake({ wanted: 1, copies: [walkPlanCopy({ capture_id: 'cap-a' })] }),
          walkPlanTake({
            sku: SKU_B,
            name: 'Tricksy Tentacles',
            wanted: 1,
            copies: [
              walkPlanCopy({
                box: 3,
                index: 22,
                slot: 18,
                card: 18,
                label: 'Box 3, Section 2, Card 18',
                capture_id: 'cap-b',
              }),
            ],
          }),
        ],
      }),
    ]),
  })

  /* AT 390, THE LIST AND THE CARD PANE ARE TWO STOPS, not one screen: `.orders-walk-press`
     opens the row in a sheet (Q4, D304) — a
     phone never draws the pane inline. Desktop draws both at once, which is why the older
     case here never had to do this. THE SHEET MOUNTS ON THE NEXT TICK (`useLeave`'s own
     `useEffect`, kit/index.tsx), so `.browse-card` is awaited rather than read the instant
     the click's promise resolves — reading it too early once measured an empty pane (zero
     rects) as this press's own "before". */
  await page.getByRole('button', { name: /Volcanion/ }).click()
  await expect(page.locator('.browse-card')).toBeVisible()
  /* THE SHEET'S OWN ROWS ENTER WITH `bn-stagger` (`kit.css`'s `bn-page-in`), the same entrance
     `motionSettled.ts` exists for — freshly mounted here, where the pane used to sit still on
     the page from the very first render. `before` read mid-animation once moved every row up
     ~5px against a `before` that settled by the time `after` was read a whole click later. */
  await settleMotion(page)

  /* THE PRESSED BUTTON'S OWN SUBTREE IS EXEMPT (its icon and label are meant to change, from
     `Mark sold` to `Undo` — D313 is about the REST of the page, never the control itself).
     Every other geometry on the pane, including every OTHER copy's row, is measured.

     NO scrollTo PIN HERE ANY MORE (D263, ported to the walk): PR 3's pin only existed
     because marking the row sold used to remove it from `.orders-walk-list` AT ONCE under
     `hideSold`, shrinking the page and making the browser clamp an out-of-range scroll
     position — a real symptom of a real D313 violation, papered over rather than fixed.
     `OrdersWalkPane.tsx` now keeps a sold line drawn, in place, for the rest of this plan's
     load (D263's own rule, ported from Inventory's box walk) — the document never gets
     shorter, so there is nothing left for a browser's scroll clamp to react to, and nothing
     left for this pin to hide. */
  /* PANE-RELATIVE, NOT PAGE-ABSOLUTE (lane A5: the pane moved off the page, into a sheet). The
     old compensation folded out `window.scrollY` alone, on the premise that `.browse-card` sat
     inline on the page and only the WINDOW's own scroll position ever moved under it (A4's own
     finding: a click far down the walk list makes Chromium scroll the target toward the middle
     of the viewport before dispatching the synthetic click). A `Sheet` is fixed to the viewport
     and scrolls ITS OWN content instead, so `window.scrollY` no longer answers for the pane's
     own coordinate space at all — every rect read a ~300px jump on the very same press this
     comment used to wave through. Subtracting `.browse-card`'s OWN top/left, rather than adding
     back a page scroll, answers the real question either way: does anything move RELATIVE TO
     THE PANE ITSELF (D313), regardless of whether the pane's ancestor is the page or a sheet. */
  const rectsOf = () =>
    page.locator('.browse-card').evaluate((el) => {
      const base = el.getBoundingClientRect()
      const controls = [...el.querySelectorAll('.card-locations-action')]
      return [...el.querySelectorAll('*')]
        .filter((node) => !controls.some((control) => control === node || control.contains(node)))
        .map((node) => node.getBoundingClientRect())
        /* A ZERO-AREA NODE PAINTS NOTHING, so comparing it against the pane's own origin would
           read it as having moved when nothing did (found alongside the scroll fix above: one
           such node reads a bare `0:0` on purpose, at both polls). */
        .filter((r) => r.width > 0 || r.height > 0)
        /* ROUNDED, the convention this suite already reads rects by (`brand.spec.ts`,
           `gallery.spec.ts`, `filters.spec.ts`) — one icon glyph on the pane settles a
           hairline (~0.00001px) off its first paint, floating-point noise from the browser's
           own sub-pixel layout, never a real D313 shift. */
        .map((r) => `${Math.round(r.top - base.top)}:${Math.round(r.left - base.left)}:${Math.round(r.width)}:${Math.round(r.height)}`)
    })
  const before = await rectsOf()
  /* THE WALK LIST'S OWN JUMP (the plan's own repro: "the page shrinks and the view jumps
     about 48px" — one row's height). The card pane's rects, checked below, sit ABOVE the
     walk list, so that check alone can pass even on the old, buggy code (measured: it does).
     Tricksy Tentacles' own row, the row BELOW Volcanion's in the list, is the one a real fold
     moves — this is the direct, environment-independent measurement of the same defect.
     Document-absolute for the same reason `rectsOf` is, above. */
  const nextRowTop = () =>
    page.locator('.orders-walk-line', { hasText: 'Tricksy Tentacles' }).evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY))
  const nextRowTopBefore = await nextRowTop()

  /* THE SHEET NO LONGER HOLDS THE COPIES (the owner's redesign): the press is in the walk column
     under the scrim, so it is made by its key, the same press with the sheet still open. */
  await page.keyboard.press('1')
  await expect
    .poll(async () => (await page.getByRole('button', { name: /^Undo/ }).count()) > 0)
    .toBe(true)
  /* SETTLED, NOT JUST LANDED: the pane's own Undo appears before the walk LIST'S count badge
     re-renders (two different consumers of the same `walk`), so waiting on Undo alone reads
     `.browse-card` a beat before the list has caught up. A done line in the walk list is its own
     proof that it has re-rendered off the sale — the real state D263 asks this row to sit
     through, not a fixed pause. The toggle counts the rows it hides, and a sale hides none. */
  await expect(page.locator('.orders-walk-line.is-done')).toHaveCount(1)

  /* THE CARD DID NOT ADVANCE (the rebuilt fix): Volcanion is still what the pane shows, its own
     row now reading Undo. Tricksy Tentacles stays in the walk list (it was always the next
     row) but never becomes the pane's own card. */
  await expect(page.locator('.browse-hero-name')).toHaveText('Volcanion')
  await expect(page.locator('.browse-card').getByText('Tricksy Tentacles')).toHaveCount(0)

  /* NO ROW MOVES UNDER THE FINGER (D313): every box on the pane, not only the pressed button's
     own, is unchanged — a real rect-diff, not a same-spot check on one element. */
  const after = await rectsOf()
  expect(after).toEqual(before)

  /* NOR DOES THE NEXT WALK-LIST ROW (D263): Volcanion's own row stays drawn, marked sold, so
     Tricksy Tentacles never slides up to take its place. */
  expect(await nextRowTop()).toBe(nextRowTopBefore)
})

test('Hide picked folds at the PRESS, not the sale (owner ruling, 2026-09-27)', async ({ page }) => {
  /* UN-6 above fixed the jump by never folding on a sale. The review round then found the
   * fix had gone too far: `hideSold` could no longer fold anything at all, because the same
   * event that lets a row go sold (a Mark sold press) is the only event the old code folded
   * on. The owner's ruling restores a real fold, moved to a different press: turning Hide
   * picked ON folds every row picked SO FAR, right then — D313 allows this, because the fold
   * is the toggle's own result. A sale recorded while it is already on stays put until the
   * NEXT press or the walk's own next load (D263 ruling 2, unchanged). */
  const SKU_B = '9191487'
  const lineB = line({
    sku: SKU_B,
    wanted: 1,
    owed: 1,
    fulfilled: 0,
    outstanding: 1,
    on_hand: 1,
    line: { sku: SKU_B, quantity: 1, name: 'Tricksy Tentacles', number: '008', printing: 'Normal', condition: 'Near Mint', rarity: 'Rare', unit_price: '1.24', kind: 'single' },
    picks: [
      pick({
        card_name: 'Tricksy Tentacles',
        card_number: '008',
        box: 3,
        index: 22,
        capture_id: 'cap-b',
        place: place({ box: 3, index: 22, slot: 18, card: 18, label: 'Box 3, Section 2, Card 18' }),
      }),
    ],
  })
  await open(page, {
    orders: payloadOf(
      [
        order({
          wanted: 2,
          lines: [line().line, lineB.line],
          progress: [
            ...order().progress,
            { sku: SKU_B, wanted: 1, recorded: 0, outstanding: 1, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null },
          ],
        }),
      ],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 2, lines: [line(), lineB] }],
    ),
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [
          walkPlanTake({ wanted: 1, copies: [walkPlanCopy({ capture_id: 'cap-a' })] }),
          walkPlanTake({
            sku: SKU_B,
            name: 'Tricksy Tentacles',
            wanted: 1,
            copies: [
              walkPlanCopy({
                box: 3,
                index: 22,
                slot: 18,
                card: 18,
                label: 'Box 3, Section 2, Card 18',
                capture_id: 'cap-b',
              }),
            ],
          }),
        ],
      }),
    ]),
  })

  // Hide picked defaults ON (D132). Nothing sold yet, so both rows show.
  await expect(page.locator('.orders-walk-line')).toHaveCount(2)

  // Sell Volcanion (the default landing card). The row must NOT fold at once (UN-6's own fix).
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeVisible()
  await expect(page.locator('.orders-walk-line.is-done')).toHaveCount(1)
  // The toggle counts the rows it hides, and the sale hid none.
  await expect(page.locator('.orders-walk-tools .bn-hidetoggle-count')).toHaveText('0')
  await expect(page.locator('.orders-walk-line')).toHaveCount(2)

  // Toggle Hide picked off, then on: the ON press is what folds Volcanion's row, right now.
  const hideToggle = page.getByRole('button', { name: /^Picked/ })
  await hideToggle.click()
  await expect(page.locator('.orders-walk-line')).toHaveCount(2)
  await expect(page.locator('.orders-walk-tools .bn-hidetoggle-count')).toHaveText('1')
  await hideToggle.click()
  await expect(page.locator('.orders-walk-line')).toHaveCount(1)
  await expect(page.locator('.orders-walk-line')).toHaveText(/Tricksy Tentacles/)

  // Sell Tricksy Tentacles while Hide picked is already on: it stays in place, this time.
  await page.locator('.orders-walk-press', { hasText: 'Tricksy Tentacles' }).click()
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeVisible()
  await expect(page.locator('.orders-walk-line.is-done')).toHaveCount(1)
  // One row is still hidden: the one just picked stays drawn, so it is not counted.
  await expect(page.locator('.orders-walk-tools .bn-hidetoggle-count')).toHaveText('1')
  await expect(page.locator('.orders-walk-line')).toHaveCount(1)
  await expect(page.locator('.orders-walk-line')).toHaveText(/Tricksy Tentacles/)
})

test('finding #16 (the Opus review round) — the struck-out row in the walk list, at 390, carries its own Undo', async ({
  page,
}) => {
  /* THE REVIEW'S OWN REPRO: reaching Undo for a sale meant re-opening the card pane — the
   * walk list's own row, once struck through, offered nothing back. `newestUndoKey` already
   * names the one reversible copy; this proves the list itself now draws it, never only the
   * pane above. */
  await setViewport(page, { width: 390, height: 844 })
  await open(page, { walkPlan: walkPlanOf([walkPlanStop()]) })

  /* HIDE SOLD DEFAULTS ON (D132), so a done line leaves `.orders-walk-list` entirely unless
   * turned off — the same thing `UN-6`'s own D313 case above turns off for the same reason:
   * this case is about the row's OWN control, not about what stays visible once it is done. */
  await page.getByRole('button', { name: /^Picked/ }).click()

  const walkLine = page.locator('.orders-walk-line', { hasText: 'Volcanion' })
  await expect(walkLine).not.toHaveClass(/is-done/)
  await expect(walkLine.getByRole('button', { name: /^Undo/ })).toHaveCount(0)

  /* Q4: on a phone the card is a sheet, opened by a tap on the row — never drawn inline. */
  await page.getByRole('button', { name: /Volcanion/ }).click()
  await expect(page.locator('.browse-card')).toBeVisible()
  await page.keyboard.press('1')
  await expect(walkLine).toHaveClass(/is-done/)

  /* THE SHEET'S OWN SCRIM SITS OVER THE LIST WHILE IT IS OPEN (the kit's one overlay contract,
   * `kit/overlay.tsx`) — closing it first is what proves the finding: the list's row answers
   * for itself, with no pane open over it at all, not merely a second Undo drawn inside one. */
  await page.keyboard.press('Escape')
  await expect(page.locator('.orders-card-sheet')).toBeHidden()

  const undo = walkLine.getByRole('button', { name: /^Undo/ })
  await expect(undo).toBeVisible()
  await undo.click()

  await expect(walkLine).not.toHaveClass(/is-done/)

  /* THE PANE AGREES, reopened the same way (Q4): still the same one row, not a second story. */
  await page.getByRole('button', { name: /Volcanion/ }).click()
  await expect(page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
})

/* -------------------------------------------------------------------------------------- 5 */

test('the receipt names where the card just was, never the departed label the sale answers with', async ({
  page,
}) => {
  await open(page, {
    pull: {
      undone: false,
      order_key: `TCGplayer:${ORDER_NUMBER}`,
      sku: SKU,
      newly: 1,
      recorded: 1,
      outstanding: 0,
      /* THE PRE-WRITE PLACE — where the operator just walked to. */
      places: [place()],
      /* AND THE POST-WRITE ONE BESIDE IT. A sale moves the box's occupancy (D58), so the card
         is departed by the time the answer is composed. A receipt reading this is a receipt
         telling the operator to walk to a slot that now holds a different card. */
      sales: [
        {
          card: { place: place({ label: 'Box 3 · departed', slot: null, section: null, card: null }) },
        },
      ],
    },
    /* THE SOLE BUYER SELECTS ITSELF ON LANDING (§13's fallback), so the plan has to be this
       screen's FIRST answer — see `open()`'s own comment on `options.walkPlan` for the race a
       `stubWalkPlan` call made after `open()` loses here. */
    walkPlan: walkPlanOf([walkPlanStop()]),
  })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()

  /* THE RECEIPT IS A TOAST NOW, which is the owner's ruling and changes nothing this case is
     about: it is still composed at the moment of the press, it still has to name the place the
     operator just walked to, and the way back still has to be on it. */
  const receipt = page.locator('.bn-toast-receipt')
  /* D218: the toast body is plain text, so `place` reads through `sayPlace` (`Orders.tsx`'s
     `onPull`) before it lands here — the server's own `' · '` never reaches this sentence. */
  await expect(receipt).toContainText('Box 3, Section 2, Card 17')
  await expect(receipt).not.toContainText('departed')
  expect(await receipt.innerText()).not.toMatch(/[·•]/)

  /* THE WAY BACK IS ON THE RECEIPT AND NOT IN THE ROW, and that is forced rather than chosen: a
     successful pull marks the copy sold, the resolver stops offering it, and an Undo drawn
     inside the row would unmount with it. */
  await expect(receipt.locator('button.bn-toast-action')).toHaveText('Undo')
})

/* `docs/specs/undo.md` §3: `U` IS THE ONE KEY FOR THE NEWEST REVERSIBLE WRITE — here, the
 * newest pull this screen made, held in `OrdersHubStore.pulls` and reached by
 * `undoFromToast`, the same function the toast's own Undo button calls. `page.keyboard.press`
 * is what dispatches a real `keydown` a window listener can see; `.fill()` elsewhere in this
 * file does not. */
test('U undoes the newest pull, on the Pull stage', async ({ page }) => {
  const wire = await open(page, {
    pull: {
      undone: false,
      order_key: `TCGplayer:${ORDER_NUMBER}`,
      sku: SKU,
      newly: 1,
      recorded: 1,
      outstanding: 0,
      places: [place()],
      sales: [{ card: { state_at: '2026-09-20T10:00:01.000+00:00', place: place({ label: 'Box 3 · departed', slot: null, section: null, card: null }) } }],
    },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBe(1)

  // Wait for the receipt: Orders ignores `U` while the pull is still in flight.
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  // The hand is on the page heading, not in any field.
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')

  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBe(2)
  const pulls = wire.filter((one) => one.path.endsWith('/orders/pull'))
  expect(pulls[1]?.body, 'the undo names the sale it takes back, and asks for the place of the card coming back').toEqual({
    undo: true,
    targets: [{ box: 3, index: 21, cid: 'cap-a', state_at: '2026-09-20T10:00:01.000+00:00' }],
    refresh: [{ box: 3, index: 21 }],
  })
  await expect(page.locator('.bn-toast', { hasText: 'Pull undone' })).toBeVisible()
})

test('finding #11 (the Opus review round) — `U` still undoes the newest pull a faked minute later', async ({
  page,
}) => {
  /* `useUndoHotkey` reads no clock (`kit/undo.ts`) — proof on Orders too, pressing the key
   * itself rather than only checking the toast's own button stayed on screen. */
  await page.clock.install()
  const wire = await open(page, {
    pull: {
      undone: false,
      order_key: `TCGplayer:${ORDER_NUMBER}`,
      sku: SKU,
      newly: 1,
      recorded: 1,
      outstanding: 0,
      places: [place()],
      sales: [{ card: { place: place({ label: 'Box 3 · departed', slot: null, section: null, card: null }) } }],
    },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBe(1)
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()

  await page.clock.runFor(60_000)
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')

  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBe(2)
})

test('finding #8 (the Opus review round) — a pull already reversed elsewhere reads as done, never a failure to retry', async ({
  page,
}) => {
  /* THE REVIEW'S OWN REPRO: "I undid a sale directly on the server, then pressed U on
   * Orders. It refused with the raw text... Also, after one U, U does nothing more, while
   * the card pane's Undo moves to the next sale." `pull_not_recorded` is the server's own
   * answer for exactly this — the ledger no longer holds the pull, because it was already
   * reversed some other way. The old build showed a REFUSAL ("The card was not put back")
   * for a card that was, in fact, already back. */
  const wire = await open(page, {
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [{ card: { place: place({ label: 'Box 3 · departed', slot: null, section: null, card: null }) } }] },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })
  /* THE UNDO CALL ONLY: registered AFTER `open()`'s own stub, so Playwright tries this one
     first and `route.fallback()` defers the ordinary pull to `open()`'s own handler. */
  await page.route(/\/orders\/pull$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean } | null
    if (body?.undo !== true) {
      await route.fallback()
      return
    }
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'pull_not_recorded',
          message: 'The ledger has no record of this copy being pulled for an order. If it was marked sold on #/inventory, reverse it there.',
        },
      }),
    })
  })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBe(1)

  // Wait for the receipt: Orders ignores `U` while the pull is still in flight.
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')

  /* NEVER "THE CARD WAS NOT PUT BACK" — it reads as settled, the same register `not_sold`
     and `not_retired` already answer with elsewhere in this product. */
  await expect(page.locator('.bn-toast', { hasText: 'Already undone' })).toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: 'The card was not put back' })).toHaveCount(0)

  /* AND THE TARGET IS GONE: a second `U` reaches nothing, because there is nothing left to
     undo — not a stuck target repeating the same refused request forever. */
  await page.keyboard.press('u')
  expect(wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(2)
})

test('u typed into the buyer search field does not undo the pull', async ({ page }) => {
  const wire = await open(page, {
    pull: {
      undone: false,
      order_key: `TCGplayer:${ORDER_NUMBER}`,
      sku: SKU,
      newly: 1,
      recorded: 1,
      outstanding: 0,
      places: [place()],
      sales: [{ card: { place: place({ label: 'Box 3 · departed', slot: null, section: null, card: null }) } }],
    },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBe(1)

  await page.getByRole('searchbox', { name: 'Search Buyers' }).click()
  await page.keyboard.press('u')

  // No second `/orders/pull` call — the field ate the key.
  await expect(page.locator('.bn-toast', { hasText: 'Pull undone' })).toHaveCount(0)
  expect(wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  await expect(page.getByRole('searchbox', { name: 'Search Buyers' })).toHaveValue('u')
})

/* A SALE THE SERVER ANSWERS WITH A 5xx. The sale may have committed (D73): the server writes, then fails. The generic 500 text
   is what the screen was given, and no sentence on it may say the sale failed. Each case presses the card pane's own Mark Sold. */
const SERVER_500 = 'Something went wrong inside the server. Try again, and if it repeats, restart the app on the Mac.'

test('a sale the server answers with a 5xx after it committed says the store did not confirm it', async ({ page }) => {
  await page.route(/\/photo\/(by-card\/[0-9a-f]+|\d+\/\d+)/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }))
  const wire = await open(page, {
    pullFailure: { status: 500, code: 'server_error', message: SERVER_500 },
    walkPlan: walkPlanOf([walkPlanStop()]),
    inventoryCards: { '3/21': inventoryCard() },
  })
  /* The sale committed, so the read that follows leaves the copy out, as the store does with a sold card. */
  let leftOut = 0
  await page.route(/\/inventory\/copies$/, async (route) => {
    if (!wire.some((one) => one.path.endsWith('/orders/pull'))) return route.fallback()
    leftOut += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cards: {}, listings: {} }) })
  })
  const panel = page.locator(`${CURRENT_PICK} .bn-photo`)
  const identity = page.locator(`${CURRENT_PICK} .browse-hero-sub`)
  await expect(panel.locator('img').first(), 'control: the photo is drawn before the press').toBeVisible()
  await expect(identity, 'control: the game is named before the press').toContainText('Pokémon')
  const reread = page.waitForResponse((response) => /\/inventory\/copies$/.test(response.url()))
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length, { message: 'the sale reached the server' })
    .toBe(1)

  const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: SALE_TITLE }) })
  await expect(toast.locator('.bn-toast-title'), 'a 5xx after the sale may have committed, so the toast must say the store did not confirm it').toHaveText(SALE_TITLE)
  await expect(toast.locator('.bn-toast-body'), 'the body names the card and its place, and what to press again').toHaveText(SALE_BODY)
  await expect(
    page.getByText('Not marked sold', { exact: false }),
    'the store may hold this sale, so "Not marked sold" is a false sentence',
  ).toHaveCount(0)
  await expect(
    page.getByText(SERVER_500, { exact: true }),
    'the generic server sentence is not an answer about a sale',
  ).toHaveCount(0)
  await expect(
    page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }),
    'the copy points the reader at Mark Sold, so that control must be on screen',
  ).toBeVisible()

  /* The pressed card keeps its photo and game once that read has landed. */
  await reread
  await afterPaint(page)
  expect(leftOut, 'control: the read after the sale left the copy out').toBeGreaterThan(0)
  await expect.soft(panel.locator('img').first(), 'the card pane keeps the photo of a copy the read left out').toBeVisible()
  await expect.soft(identity, 'the card pane keeps the game of a copy the read left out').toContainText('Pokémon')
  await expect.soft(panel.getByText('This card is being read.'), 'an answered read is not said to be still running').toHaveCount(0)
})

test('a sale the server answers with a 5xx is followed by a read of the orders', async ({ page }) => {
  const wire = await open(page, {
    pullFailure: { status: 500, code: 'server_error', message: SERVER_500 },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })
  const sent = recordSent(page)
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length, { message: 'the sale reached the server' })
    .toBe(1)
  await expect
    .poll(
      () => {
        const at = sent.findIndex((r) => r.method === 'POST' && r.path.endsWith('/orders/pull'))
        return at >= 0 && sent.slice(at + 1).some((r) => r.method === 'GET')
      },
      { message: 'the screen re-reads after every write, whatever its outcome (D73): no GET reached the server after the 5xx pull' },
    )
    .toBe(true)
})

test('a sale the server answers with a 4xx keeps the server sentence', async ({ page }) => {
  await open(page, {
    pullFailure: { status: 409, code: 'card_departed', message: 'That card left its box.' },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(
    page.getByRole('alert').getByText('Not marked sold: Volcanion', { exact: true }),
    'a refusal keeps the walk\'s own toast title: the server said no to this sale',
  ).toBeVisible()
  await expect(
    page.getByRole('alert').getByText('That card left its box.', { exact: true }),
    'a refusal is the server\'s "no": its own sentence stays in the toast',
  ).toBeVisible()
  await expect(
    page.getByText('That card left its box.', { exact: true }),
    'a refused walk sale is said once, by its toast, with no second line on the screen',
  ).toHaveCount(1)
  await expect(
    page.getByText(/The store did not confirm/),
    'a refusal says nothing about the store having failed to confirm',
  ).toHaveCount(0)
})

/* THE COPY ON A WRITE THAT GOT NO ANSWER (`gotNoAnswer`). A 5xx or a lost connection may follow a commit, so each says the store did
   not confirm the write and never carries the server's own sentence. A 4xx is the server's "no" and keeps its text. A toast's title
   and its body are two elements, so each is pinned on its own. The card is Volcanion, at Box 3, Section 2, Card 17. */
const PLACE = 'Box 3, Section 2, Card 17'
const SALE_TITLE = 'The store did not confirm the sale'
const SALE_BODY = `Volcanion, ${PLACE}. If the $ button is still on its row, press it again. If the sale went through, the second press says so.`
const UNDO_TITLE = 'The store did not confirm the undo'
const UNDO_BODY = `Volcanion, ${PLACE}. If the hooked arrow button is still on its row, press it again. If the undo went through, the second press says so.`
/* A LIST WRITE THAT GOT NO ANSWER: its notice draws the title and the body as two elements, as a toast does (`expectSaidInNotice`). */
type Said = { readonly title: string; readonly body: string }
const FILL_NOT_CONFIRMED: Said = {
  title: 'The store did not confirm Shipped This by Hand for Volcanion',
  body: 'If the button still says Shipped This by Hand, press it again.',
}
const KIND_NOT_CONFIRMED: Said = {
  title: 'The store did not confirm Sealed Product for Volcanion',
  body: 'If Sealed Product is still there, press it again.',
}
const CLOSE_NOT_CONFIRMED: Said = {
  title: "The store did not confirm It Isn't Shipping for Volcanion",
  body: "If It Isn't Shipping is still there, press it again.",
}
const STAND_DOWN_ORDER_NOT_CONFIRMED: Said = {
  title: 'The store did not confirm Canceled or Refunded for order B58DDD-24C44',
  body: 'If Stand down this order is still there, press it again.',
}
const STAND_DOWN_NOT_CONFIRMED: Said = {
  title: 'The store did not confirm that 1 shipped order stood down',
  body: 'If the button still says Stand Down 1 Shipped Order, press it again.',
}
const RECONCILE_NOT_CONFIRMED: Said = {
  title: 'The store did not confirm that 2 old orders stood down',
  body: 'If the button still says Stand Down 2 Orders, press it again.',
}
const LIST_UNDO_TITLE = 'The store did not confirm the undo'

/** A list write's title and its body, each on its own element of the notice. The title is exact, so it cannot carry the body sentence;
 *  the body is exact too. The first check finds the title on the page, so a page without it fails there and not on a missing element. */
async function expectSaidInNotice(page: Page, said: Said, why: string): Promise<void> {
  await expect(page.getByText(said.title, { exact: false }).first(), `${why}: the title is on the screen`).toBeVisible()
  const notice = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-title', { hasText: said.title }) }).first()
  await expect(
    notice.locator('.bn-notice-title'),
    `${why}: the notice's title names what the store did not confirm, and holds no body sentence`,
  ).toHaveText(said.title)
  await expect(notice.locator('.bn-notice-body'), `${why}: the body says what to press, in its own element`).toHaveText(said.body)
}
/** With the Add Orders sheet closed, nothing it holds is on the page: a sentence that names one of its presses says
 *  where it is, and the button that opens it is there. */
async function closeSheetToAddOrders(page: Page, said: Said, why: string): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.locator('.orders-store-sheet'), 'control: the sheet is closed').toBeHidden()
  await expect(
    page.locator('main.orders .orders-filterbar').getByRole('button', { name: 'Add Orders', exact: true }),
    'the button the sentence sends him to is on the page',
  ).toBeVisible()
  await expectSaidInNotice(page, { title: said.title, body: `Open Add Orders. ${said.body}` }, why)
}

/** The Add Orders sheet says a fetch's or a paste's failure directly after the paste well. */
const troubleUnder = (page: Page, pressed: string) => page.locator(`.orders-store-sheet ${pressed} + .orders-store-trouble`)

/** Settles when the next read of the list has been answered. The screen has handled it one `afterPaint` later. */
const nextListRead = (page: Page) =>
  page.waitForEvent('requestfinished', (request) => request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/orders'))

/** From here on every read of the list is refused, until the returned call ends that. Call it once the first read has landed. */
async function failListReads(page: Page, wire: Wire[]): Promise<() => void> {
  let failing = true
  await answerWhen(page, wire, /\/orders$/, () => failing, SERVER_500_ANSWER)
  return () => {
    failing = false
  }
}

/** A sale from the walk, answered and re-read, so its receipt's Undo is a later write that reads the list again. */
async function sellOneFirst(page: Page): Promise<void> {
  await walkTakesKeys(page)
  const read = nextListRead(page)
  await page.keyboard.press('1')
  await expect(page.locator('.bn-toast-receipt'), 'setup: a sale stands').toBeVisible()
  await read
  await afterPaint(page)
}

/** The list reads again: the sale's Undo is a write that leaves the failed press's answer in place, and its read lands. */
async function listReadsAgain(page: Page, heal: () => void): Promise<void> {
  heal()
  const read = nextListRead(page)
  await page.locator('.bn-toast-receipt button.bn-toast-action').click()
  await read
  await afterPaint(page)
}

/** What a sale needs before a press is lost: a walk to sell from and the pull's answer. */
const sellable = () => ({ walkPlan: threeCopyPlan(), pull: SPARE_PULL })

const LIST_NOT_READ = 'The list could not be read again. Reload the page to see what the store holds.'

/** A refused stand-down, read where the person looks: the whole answer and the button it is about are both in the window,
 *  and the answer stands inside the pressed panel, directly above that button. */
async function expectRefusalInView(page: Page, panel: string): Promise<void> {
  await settleMotion(page)
  await expect(
    page.locator('.orders-store-sheet .bn-notice', { hasText: REFUSED_ANSWER.message }),
    'the whole refusal is in the window after the press',
  ).toBeInViewport({ ratio: 1 })
  await expect(page.locator(`${panel} .orders-standdown-row button`), 'the pressed button is still in the window').toBeInViewport({ ratio: 1 })
  await expect(
    page.locator(`${panel} > .orders-store-trouble:has(+ .orders-standdown-row)`),
    'the refusal is said inside the pressed panel, above its button',
  ).toContainText(REFUSED_ANSWER.message)
}

const SERVER_500_ANSWER = { status: 500, code: 'server_error', message: SERVER_500 }
const REFUSED_ANSWER = { status: 409, code: 'refused', message: 'The store refused that write.' }

const undoCalls = (wire: Wire[]): number =>
  wire.filter((one) => one.path.endsWith('/orders/pull') && (one.body as { undo?: boolean } | null)?.undo === true).length

test('a sale reversed with U whose undo the server answers with a 5xx after it committed says the store did not confirm the undo', async ({
  page,
}) => {
  const wire = await open(page, { walkPlan: walkPlanOf([walkPlanStop()]) })
  await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undoCalls(wire), { message: 'the undo reached the server' }).toBe(1)

  const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: UNDO_TITLE }) })
  await expect(toast.locator('.bn-toast-title'), 'a 5xx after the undo may have reversed the sale, so the toast says the store did not confirm it').toHaveText(UNDO_TITLE)
  await expect(toast.locator('.bn-toast-body'), 'the body names the card and the control to press again').toHaveText(UNDO_BODY)
  await expect(
    page.locator('.bn-toast', { hasText: 'The card was not put back' }),
    'the old refusal title is wrong for a write that may have committed',
  ).toHaveCount(0)
})

test('a sale whose off-walk undo the server answers with a 5xx keeps an Undo on its toast, and a press sends the undo again', async ({
  page,
}) => {
  const wire = await open(page, { walkPlan: walkPlanOf([walkPlanStop()]) })
  await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => undoCalls(wire), { message: 'the undo reached the server' }).toBe(1)

  const action = page.locator('.bn-toast-refusal .bn-toast-action', { hasText: 'Undo' })
  await expect(action, 'the failure toast offers Undo, so a press that may have reversed nothing can try again').toHaveCount(1)
  await action.click()
  await expect.poll(() => undoCalls(wire), { message: 'the Undo on the failure toast reached the server' }).toBe(2)
})

test('a sale the server answers with a 5xx says the store did not confirm it once, in the toast alone', async ({ page }) => {
  await open(page, {
    pullFailure: { status: 500, code: 'server_error', message: SERVER_500 },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast-refusal .bn-toast-title', { hasText: SALE_TITLE })).toBeVisible()
  await expect(
    page.getByText(SALE_TITLE, { exact: false }),
    'the walk says the sale once: the toast title, with no second line on the screen repeating it',
  ).toHaveCount(1)
  await expect(
    page.getByText('If the $ button is still on its row', { exact: false }),
    'the press-again sentence is said once, in the toast body',
  ).toHaveCount(1)
})

/* A FULL DISK AND A DAMAGED STORE NAME THEIR CAUSE on a write that got no answer: the server's sentence stands where the body says
   what to press, after the card. The write may still have committed, so the body says that too. */
const DISK_FULL = { status: 507, code: 'disk_full', message: "The Mac's disk is full. Free some space, then check what was saved and try again." }
const STORE_DAMAGED = { status: 500, code: 'store_damaged', message: "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup." }
const faultBody = (fault: { message: string }, whose?: string): string =>
  `${whose === undefined ? '' : `${whose}. `}The change may or may not be saved. ${fault.message}`

for (const fault of [DISK_FULL, STORE_DAMAGED]) {
  test(`a sale that got no answer names the cause once, in the walk toast: ${fault.code}`, async ({ page }) => {
    await open(page, { pullFailure: fault, walkPlan: walkPlanOf([walkPlanStop()]) })
    await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
    const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: SALE_TITLE }) })
    await expect(toast.locator('.bn-toast-body'), 'the body names the card, says the sale may be saved, and names the cause').toHaveText(
      faultBody(fault, `Volcanion, ${PLACE}`),
    )
    await expect(page.getByText(fault.message, { exact: false }), 'the cause is said once').toHaveCount(1)
  })
}

test('a sale undo that got no answer names a damaged store', async ({ page }) => {
  const wire = await open(page, { walkPlan: walkPlanOf([walkPlanStop()]) })
  await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, STORE_DAMAGED)
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: UNDO_TITLE }) })
  await expect(toast.locator('.bn-toast-body'), 'the body names the card, says the undo may be saved, and names the cause').toHaveText(
    faultBody(STORE_DAMAGED, `Volcanion, ${PLACE}`),
  )
})

test('a list press that got no answer names a full disk', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/fill$/, (body) => body?.undo !== true, DISK_FULL)
  await openManage(page)
  await page.locator('.orders-standdown').first().getByRole('button', { name: /shipped/i }).click()
  await expectSaidInNotice(page, { title: FILL_NOT_CONFIRMED.title, body: faultBody(DISK_FULL) }, 'a full disk answered the hand shipment')
})

test('a sale whose walk Undo the server answers with a 5xx after it committed says the store did not confirm the undo', async ({
  page,
}) => {
  const wire = await open(page, { walkPlan: walkPlanOf([walkPlanStop()]) })
  await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  const undo = page.getByRole('button', { name: /^Undo/ }).first()
  await expect(undo).toBeVisible()
  await undo.click()
  await expect.poll(() => undoCalls(wire), { message: 'the walk Undo reached the server' }).toBe(1)

  const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: UNDO_TITLE }) })
  await expect(toast.locator('.bn-toast-title'), 'a 5xx after the walk Undo may have reversed the sale, so the toast says the store did not confirm it').toHaveText(UNDO_TITLE)
  await expect(toast.locator('.bn-toast-body'), 'the body names the card and the control to press again').toHaveText(UNDO_BODY)
  await expect(
    page.locator('.bn-toast', { hasText: 'The card was not put back' }),
    'the old refusal title is wrong for a write that may have committed',
  ).toHaveCount(0)
})

test('a sale whose walk Undo the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { walkPlan: walkPlanOf([walkPlanStop()]) })
  await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, REFUSED_ANSWER)
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  const undo = page.getByRole('button', { name: /^Undo/ }).first()
  await expect(undo).toBeVisible()
  await undo.click()
  await expect.poll(() => undoCalls(wire), { message: 'the walk Undo reached the server' }).toBe(1)

  await expect(
    page.locator('.bn-toast', { hasText: 'The card was not put back' }),
    'a refusal keeps the undo\'s own title',
  ).toBeVisible()
  await expect(
    page.locator('.bn-toast', { hasText: REFUSED_ANSWER.message }),
    'a refusal is the server\'s "no": its own sentence stays in the toast',
  ).toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: UNDO_TITLE })).toHaveCount(0)
})

for (const readFails of [false, true]) {
  const also = readFails ? ', and while the list cannot be read it says so instead of what to press' : ''
  test(`a hand shipment the server answers with a 5xx after it committed says the store did not confirm the hand shipment${also}`, async ({
    page,
  }) => {
    const wire = await open(page, { orders: unseenLineOrder(), ...(readFails ? sellable() : {}) })
    await answerWhen(page, wire, /\/orders\/fill$/, (body) => body?.undo !== true, SERVER_500_ANSWER)
    if (readFails) await sellOneFirst(page)
    await openManage(page)
    const stand = page.locator('.orders-standdown').first()
    await expect(stand).toBeVisible()
    const heal = readFails ? await failListReads(page, wire) : null
    const read = nextListRead(page)
    await stand.getByRole('button', { name: /shipped/i }).click()
    await expect.poll(() => wire.filter((one) => one.path === '/orders/fill').length, { message: 'the hand shipment reached the server' }).toBe(1)
    await read
    await afterPaint(page)

    const said = readFails ? { ...FILL_NOT_CONFIRMED, body: LIST_NOT_READ } : FILL_NOT_CONFIRMED
    await expectSaidInNotice(page, said, 'a 5xx after the hand shipment may have committed, so the list must say the store did not confirm it')
    if (heal === null) return
    await listReadsAgain(page, heal)
    await expectSaidInNotice(page, FILL_NOT_CONFIRMED, 'the list reads again, so the press says what to look for on it')
  })
}

test('a hand shipment the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/fill$/, (body) => body?.undo !== true, REFUSED_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /shipped/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/fill').length, { message: 'the hand shipment reached the server' }).toBe(1)

  await expect(page.getByText(REFUSED_ANSWER.message, { exact: true }).first(), 'a refusal is the server\'s "no": its own sentence stays on screen').toBeVisible()
  await expect(page.getByText(FILL_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

test('a sealed-product claim the server answers with a 5xx after it committed says the store did not confirm the sealed product', async ({
  page,
}) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/line-kind$/, () => true, SERVER_500_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: 'Sealed Product' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/line-kind').length, { message: 'the claim reached the server' }).toBe(1)

  await expectSaidInNotice(page, KIND_NOT_CONFIRMED, 'a 5xx after the claim may have committed, so the list must say the store did not confirm it')
})

test('a sealed-product claim the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/line-kind$/, () => true, REFUSED_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: 'Sealed Product' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/line-kind').length, { message: 'the claim reached the server' }).toBe(1)

  await expect(page.getByText(REFUSED_ANSWER.message, { exact: true }).first(), 'a refusal is the server\'s "no": its own sentence stays on screen').toBeVisible()
  await expect(page.getByText(KIND_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

/** One unseen line already claimed as sealed: the one line the "Undo: not sealed" press is drawn for. */
function sealedClaimOrder(): OrdersPayload {
  const unseen = line({ reason: 'sku_unseen', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [] })
  const claimed = [
    { sku: SKU, wanted: 1, recorded: 0, outstanding: 1, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: 'sealed' as const, closed_at: null, closed_reason: null },
  ]
  return payloadOf(
    [order({ progress: claimed })],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [unseen] }],
  )
}

const KIND_UNDO_NOT_CONFIRMED: Said = {
  title: 'The store did not confirm the undo for Volcanion',
  body: 'If Sealed Product is not back, press Undo again.',
}

test('an Undo of a sealed claim the server answers with a 5xx says the store did not confirm the undo, and what to press', async ({ page }) => {
  const wire = await open(page, { orders: sealedClaimOrder() })
  await answerWhen(page, wire, /\/orders\/line-kind$/, () => true, SERVER_500_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: 'Undo: not sealed' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/line-kind').length, { message: 'the undo of the claim reached the server' }).toBe(1)
  expect(
    (wire.find((one) => one.path === '/orders/line-kind')?.body as { kind?: unknown } | null)?.kind,
    'the undo of a claim sends no kind',
  ).toBeNull()

  await expectSaidInNotice(page, KIND_UNDO_NOT_CONFIRMED, 'a 5xx after the undo may have cleared the claim, so the list must say the store did not confirm it, and what to press')
})

test('an Undo of a sealed claim the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: sealedClaimOrder() })
  await answerWhen(page, wire, /\/orders\/line-kind$/, () => true, REFUSED_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: 'Undo: not sealed' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/line-kind').length, { message: 'the undo of the claim reached the server' }).toBe(1)

  await expect(page.getByText(REFUSED_ANSWER.message, { exact: true }).first(), 'a refusal is the server\'s "no": its own sentence stays on screen').toBeVisible()
  await expect(page.getByText(KIND_UNDO_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

for (const readFails of [false, true]) {
  const also = readFails ? ', and while the list cannot be read it says so instead of what to press' : ''
  test(`a line closed as not shipping the server answers with a 5xx after it committed says the store did not confirm the not-shipping close${also}`, async ({
    page,
  }) => {
    const walk = { walkPlan: besideGonePlan(), pull: { ...SPARE_PULL, sku: SIBLING_SKU } }
    const wire = await open(page, { orders: noCopiesLineOrder(readFails), ...(readFails ? walk : {}) })
    await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo !== true, SERVER_500_ANSWER)
    if (readFails) await sellOneFirst(page)
    await openManage(page)
    const stand = page.locator('.orders-standdown').first()
    await expect(stand).toBeVisible()
    const heal = readFails ? await failListReads(page, wire) : null
    const read = nextListRead(page)
    await stand.getByRole('button', { name: /It Isn.t Shipping/ }).click()
    await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length, { message: 'the close reached the server' }).toBe(1)
    await read
    await afterPaint(page)

    const said = readFails ? { ...CLOSE_NOT_CONFIRMED, body: LIST_NOT_READ } : CLOSE_NOT_CONFIRMED
    await expectSaidInNotice(page, said, 'a 5xx after the close may have committed, so the list must say the store did not confirm it')
    if (heal === null) return
    await listReadsAgain(page, heal)
    await expectSaidInNotice(page, CLOSE_NOT_CONFIRMED, 'the list reads again, so the press says what to look for on it')
  })
}

test('a line closed as not shipping the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: noCopiesLineOrder() })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo !== true, REFUSED_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /It Isn.t Shipping/ }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length, { message: 'the close reached the server' }).toBe(1)

  await expect(page.getByText(REFUSED_ANSWER.message, { exact: true }).first(), 'a refusal is the server\'s "no": its own sentence stays on screen').toBeVisible()
  await expect(page.getByText(CLOSE_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

for (const readFails of [false, true]) {
  const also = readFails ? ', and the list read after it fails too' : ''
  test(`the backlog stand-down the server answers with a 5xx after it committed says the store did not confirm the stand-down${also}`, async ({
    page,
  }) => {
    const shipped = order({ status: 'Shipped - In Transit' })
    const wire = await open(page, {
      orders: payloadOf(
        [shipped],
        [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
      ),
      ...(readFails ? sellable() : {}),
      openByLink: true,
    })
    await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo !== true, SERVER_500_ANSWER)
    if (readFails) await sellOneFirst(page)
    await openStore(page)
    const prompt = page.locator('.orders-backlog')
    await expect(prompt).toBeVisible()
    const heal = readFails ? await failListReads(page, wire) : null
    const read = nextListRead(page)
    await prompt.getByRole('button', { name: /Stand Down/ }).click()
    await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length, { message: 'the stand-down reached the server' }).toBe(1)
    await read
    await afterPaint(page)

    const said = readFails ? { ...STAND_DOWN_NOT_CONFIRMED, body: LIST_NOT_READ } : STAND_DOWN_NOT_CONFIRMED
    await expectSaidInNotice(page, said, 'a 5xx after the stand-down may have committed, so the list must say the store did not confirm it')
    if (heal === null) {
      await closeSheetToAddOrders(page, said, 'the stand-down button is in the closed sheet')
      return
    }
    await listReadsAgain(page, heal)
    await expectSaidInNotice(page, STAND_DOWN_NOT_CONFIRMED, 'the list reads again, so the press says what to look for on it')
  })
}

test('the backlog stand-down the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 800 })
  const wire = await open(page, { orders: backlogOrders('Shipped - In Transit') })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo !== true, REFUSED_ANSWER)
  await openStore(page)
  const prompt = page.locator('.orders-backlog')
  await expect(prompt).toBeVisible()
  await expect(page.locator('.orders-reconcile'), 'scope: a second panel sits below the pressed one').toBeVisible()
  await prompt.getByRole('button', { name: /Stand Down/ }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length, { message: 'the stand-down reached the server' }).toBe(1)

  await expect(page.getByText(REFUSED_ANSWER.message, { exact: true }).first(), 'a refusal is the server\'s "no": its own sentence stays on screen').toBeVisible()
  await expectRefusalInView(page, '.orders-backlog')
  await expect(page.getByText(STAND_DOWN_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

/* A SHIPPED STAND-DOWN REFUSED BECAUSE AN ORDER LEFT THE STORE. The server's sentence holds store keys; the screen's names
   the order number, from the key the sentence names or from what a fresh list no longer holds. */
const GONE_SENTENCE = '1 of 2 are not in this ledger, so the whole press is refused and nothing was written'
for (const { form, message, leaves, title, body } of [
  {
    form: 'the server names it',
    message: `${GONE_SENTENCE}: tcgplayer:a-3`,
    leaves: false,
    title: 'That order is no longer in the store',
    body: 'Nothing was written. Fetch or paste order A-3 again.',
  },
  {
    form: 'the server names none and the list read again no longer holds it',
    message: GONE_SENTENCE,
    leaves: true,
    title: 'That order is no longer in the store',
    body: 'Nothing was written. Fetch or paste order A-3 again.',
  },
  {
    form: 'neither can tell which',
    message: GONE_SENTENCE,
    leaves: false,
    title: 'One of those orders is no longer in the store',
    body: 'Nothing was written, and which one it is could not be told. Fetch or paste them again.',
  },
]) {
  test(`a shipped stand-down refused for a missing order, where ${form}, says so in the sheet and then where to fetch it`, async ({ page }) => {
    let refused = false
    const held = backlogOrders('Shipped - In Transit')
    const without = payloadOf(
      held.orders.filter((one) => one.number !== 'A-3'),
      held.resolution.orders.filter((one) => one.number !== 'A-3'),
    )
    const wire = await open(page, { orders: () => (refused && leaves ? without : held) })
    await answerWhen(page, wire, /\/orders\/close$/, () => (refused = true), { status: 409, code: 'order_not_ingested', message })
    await openStore(page)
    await page.locator('.orders-backlog').getByRole('button', { name: /Stand Down 2/ }).click()

    await expectSaidInNotice(page, { title, body }, 'the sheet says which order is gone')
    await closeSheetToAddOrders(page, { title, body }, 'fetching and pasting are in the closed sheet')
  })
}

test('the stand-down of one order the server answers with a 5xx after it committed says the store did not confirm the stand-down', async ({
  page,
}) => {
  const wire = await open(page, { orders: twoOrderBuyer() })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo !== true, SERVER_500_ANSWER)
  await openManage(page, 'overview')
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()
  await sheet.locator('.bn-set-group-danger').getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length, { message: 'the stand-down reached the server' }).toBe(1)

  await expectSaidInNotice(page, STAND_DOWN_ORDER_NOT_CONFIRMED, 'a 5xx after the stand-down may have committed, so the sheet must say the store did not confirm it')
})

test('the stand-down of one order the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: twoOrderBuyer() })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo !== true, REFUSED_ANSWER)
  await openManage(page, 'overview')
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()
  await sheet.locator('.bn-set-group-danger').getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length, { message: 'the stand-down reached the server' }).toBe(1)

  await expect(page.getByText(REFUSED_ANSWER.message, { exact: true }).first(), 'a refusal is the server\'s "no": its own sentence stays on screen').toBeVisible()
  await expect(page.getByText(STAND_DOWN_ORDER_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
  await expect(page.getByText(STAND_DOWN_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

test('the backlog reconcile the server answers with a 5xx after it committed says the store did not confirm the backlog stand-down', async ({
  page,
}) => {
  const wire = await open(page, { orders: backlogOrders() })
  await answerWhen(page, wire, /\/orders\/reconcile-backlog$/, (body) => body?.preview !== true, SERVER_500_ANSWER)
  await openStore(page)
  const panel = page.locator('.orders-reconcile')
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'Stand down 2 orders' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/reconcile-backlog' && (one.body as { preview?: boolean }).preview !== true).length, { message: 'the reconcile press reached the server' }).toBe(1)

  await expectSaidInNotice(page, RECONCILE_NOT_CONFIRMED, 'a 5xx after the reconcile may have committed, so the panel must say the store did not confirm it')
  await closeSheetToAddOrders(page, RECONCILE_NOT_CONFIRMED, 'the reconcile button is in the closed sheet')
})

test('the backlog reconcile the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 800 })
  const wire = await open(page, { orders: backlogOrders('Shipped - In Transit') })
  await answerWhen(page, wire, /\/orders\/reconcile-backlog$/, (body) => body?.preview !== true, REFUSED_ANSWER)
  await openStore(page)
  const panel = page.locator('.orders-reconcile')
  await expect(panel).toBeVisible()
  await expect(page.locator('.orders-backlog'), 'scope: the already-shipped panel is in the sheet too').toBeVisible()
  await panel.getByRole('button', { name: 'Stand down 2 orders' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/reconcile-backlog' && (one.body as { preview?: boolean }).preview !== true).length, { message: 'the reconcile press reached the server' }).toBe(1)

  await expect(page.getByText(REFUSED_ANSWER.message, { exact: true }).first(), 'a refusal is the server\'s "no": its own sentence stays on screen').toBeVisible()
  await expectRefusalInView(page, '.orders-reconcile')
  await expect(page.getByText(RECONCILE_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

/* THE RECEIPT'S UNDO OF A HAND FILL, OR OF A STAND-DOWN OR CLOSE (`undoFill`, `reopenOrders`, `reopenLines`, the toast's own press): a 5xx
   after the reversal may have taken the copies or the lines back out, so the toast says the store did not confirm the undo. */
/** Every reversal of a close: the Undo of a stand-down, of a line closed as not shipping, or of a reconcile. */
const closeUndoCalls = (wire: Wire[]): number =>
  wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean } | null)?.undo === true).length

/** The toast a list write's Undo gets when no answer came back: its own title, then a body that names the receipt it undoes
 *  and the control to look for. `receipt` is the receipt's title as it was drawn before the press. */
async function expectListUndoToast(page: Page, receipt: string, label: string): Promise<void> {
  const toast = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: LIST_UNDO_TITLE }) })
  await expect(toast.locator('.bn-toast-title'), 'a 5xx after the reversal may have taken the copies or the lines back out, so the toast says the store did not confirm the undo').toHaveText(LIST_UNDO_TITLE)
  await expect(toast.locator('.bn-toast-body'), 'the body names the receipt and the control to look for').toHaveText(`${receipt}. If ${label} is back, the undo went through.`)
}

/** Presses the receipt's own Undo, once the press that drew it has been answered. Returns the receipt's title as it was drawn. */
async function pressReceiptUndo(page: Page, wire: Wire[]): Promise<string> {
  const undo = page.locator('.bn-toast-receipt button.bn-toast-action')
  await expect(undo, 'the receipt offers its Undo').toHaveCount(1)
  const receipt = (await page.locator('.bn-toast-receipt .bn-toast-title').first().textContent())?.trim() ?? ''
  await undo.click()
  await expect.poll(() => closeUndoCalls(wire), { message: 'the receipt\'s Undo reached the server' }).toBe(1)
  return receipt
}

/** Presses the hand fill and its receipt's Undo, after the fill has been answered and the receipt is on screen. Returns the receipt's title. */
async function fillThenUndoFromReceipt(page: Page, wire: Wire[]): Promise<string> {
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /shipped/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/fill' && (one.body as { undo?: boolean }).undo !== true).length, { message: 'the hand fill reached the server' }).toBe(1)
  const undo = page.locator('.bn-toast-receipt button.bn-toast-action')
  await expect(undo, 'the fill\'s toast offers its Undo').toHaveCount(1)
  const receipt = (await page.locator('.bn-toast-receipt .bn-toast-title').first().textContent())?.trim() ?? ''
  await undo.click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/fill' && (one.body as { undo?: boolean }).undo === true).length, { message: 'the receipt\'s Undo reached the server' }).toBe(1)
  return receipt
}

test('a hand fill undone from its receipt, which the server answers with a 5xx after it committed, says the store did not confirm the undo', async ({
  page,
}) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/fill$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  const receipt = await fillThenUndoFromReceipt(page, wire)
  await expectListUndoToast(page, receipt, 'Shipped This by Hand')
  await expect(page.getByText(SERVER_500, { exact: true }), 'the generic server sentence is not an answer about the undo').toHaveCount(0)
})

test('a hand fill undone from its receipt, which the server refuses with a 4xx, keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/fill$/, (body) => body?.undo === true, REFUSED_ANSWER)
  await fillThenUndoFromReceipt(page, wire)

  await expect(
    page.locator('.bn-toast', { hasText: REFUSED_ANSWER.message }),
    'a refusal is the server\'s "no": its own sentence stays in the toast',
  ).toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: LIST_UNDO_TITLE }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

/* THE RECEIPT'S UNDO OF EACH CLOSE (`onStandDown`, `onStandDownOrder`, `onReconcileBacklog`, `onCloseLine`). Each press is answered
   by the stub; only the reversal the receipt sends is answered by the case. */
test('a backlog stand-down whose receipt\'s Undo the server answers with a 5xx after it committed says the store did not confirm the undo', async ({
  page,
}) => {
  const shipped = order({ status: 'Shipped - In Transit' })
  const wire = await open(page, {
    orders: payloadOf(
      [shipped],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
    ),
  })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  await openStore(page)
  const prompt = page.locator('.orders-backlog')
  await expect(prompt).toBeVisible()
  await prompt.getByRole('button', { name: /Stand Down/ }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo !== true).length, { message: 'the stand-down reached the server' }).toBe(1)
  const receipt = await pressReceiptUndo(page, wire)
  await expectListUndoToast(page, receipt, 'Stand Down 1 Shipped Order')
})

test('a backlog stand-down whose receipt\'s Undo the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const shipped = order({ status: 'Shipped - In Transit' })
  const wire = await open(page, {
    orders: payloadOf(
      [shipped],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
    ),
  })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, REFUSED_ANSWER)
  await openStore(page)
  const prompt = page.locator('.orders-backlog')
  await expect(prompt).toBeVisible()
  await prompt.getByRole('button', { name: /Stand Down/ }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo !== true).length, { message: 'the stand-down reached the server' }).toBe(1)
  await pressReceiptUndo(page, wire)

  await expect(page.locator('.bn-toast', { hasText: REFUSED_ANSWER.message }), 'a refusal is the server\'s "no": its own sentence stays in the toast').toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: LIST_UNDO_TITLE }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

test('a stand-down of one order whose receipt\'s Undo the server answers with a 5xx after it committed says the store did not confirm the undo', async ({
  page,
}) => {
  const wire = await open(page, { orders: twoOrderBuyer() })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  await openManage(page, 'overview')
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()
  await sheet.locator('.bn-set-group-danger').getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo !== true).length, { message: 'the stand-down reached the server' }).toBe(1)
  const receipt = await pressReceiptUndo(page, wire)
  await expectListUndoToast(page, receipt, 'Stand down this order')
})

test('a stand-down of one order whose receipt\'s Undo the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: twoOrderBuyer() })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, REFUSED_ANSWER)
  await openManage(page, 'overview')
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()
  await sheet.locator('.bn-set-group-danger').getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo !== true).length, { message: 'the stand-down reached the server' }).toBe(1)
  await pressReceiptUndo(page, wire)

  await expect(page.locator('.bn-toast', { hasText: REFUSED_ANSWER.message }), 'a refusal is the server\'s "no": its own sentence stays in the toast').toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: LIST_UNDO_TITLE }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

test('a backlog reconcile whose receipt\'s Undo the server answers with a 5xx after it committed says the store did not confirm the undo', async ({
  page,
}) => {
  const closed = [
    { source: 'TCGplayer', number: 'A-1' },
    { source: 'TCGplayer', number: 'A-3' },
  ]
  const wire = await open(page, {
    orders: backlogOrders(),
    reconcile: { cutoff: '2020-03-01', orders: 2, moved: 2, lines: 2, closed, reason: 'shipped_elsewhere', still_open: 1 },
  })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  await openStore(page)
  const panel = page.locator('.orders-reconcile')
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'Stand down 2 orders' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/reconcile-backlog' && (one.body as { preview?: boolean }).preview !== true).length, { message: 'the reconcile press reached the server' }).toBe(1)
  const receipt = await pressReceiptUndo(page, wire)
  await expectListUndoToast(page, receipt, 'Stand Down 2 Orders')
})

test('a backlog reconcile whose receipt\'s Undo the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const closed = [
    { source: 'TCGplayer', number: 'A-1' },
    { source: 'TCGplayer', number: 'A-3' },
  ]
  const wire = await open(page, {
    orders: backlogOrders(),
    reconcile: { cutoff: '2020-03-01', orders: 2, moved: 2, lines: 2, closed, reason: 'shipped_elsewhere', still_open: 1 },
  })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, REFUSED_ANSWER)
  await openStore(page)
  const panel = page.locator('.orders-reconcile')
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'Stand down 2 orders' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/reconcile-backlog' && (one.body as { preview?: boolean }).preview !== true).length, { message: 'the reconcile press reached the server' }).toBe(1)
  await pressReceiptUndo(page, wire)

  await expect(page.locator('.bn-toast', { hasText: REFUSED_ANSWER.message }), 'a refusal is the server\'s "no": its own sentence stays in the toast').toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: LIST_UNDO_TITLE }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

/* A BULK STAND-DOWN'S UNDO NAMES EXACTLY THE LINES IT CLOSED. The close answers `closed` as
 * `[{source, number, sku}]`, and the Undo sends those lines back, never whole orders. */
type ClosedLine = { source: string; number: string; sku: string }

/** Every line the receipt's Undo has named, across however many calls it takes. */
const undoneLines = (wire: Wire[]): string[] =>
  wire
    .filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo === true)
    .flatMap((one) => (one.body as { lines?: ClosedLine[] }).lines ?? [])
    .map((one) => `${one.number} ${one.sku}`)
    .sort()

const namesOf = (closed: ClosedLine[]): string[] => closed.map((one) => `${one.number} ${one.sku}`).sort()

test('the backlog reconcile\'s Undo names every line the press closed, past 200, and no other', async ({ page }) => {
  const closed = Array.from({ length: 250 }, (_, at) => ({ source: 'TCGplayer', number: `MANY-${at}`, sku: SKU }))
  const wire = await open(page, {
    orders: backlogOrders(),
    reconcile: { cutoff: '2020-03-01', orders: 250, moved: 250, lines: 250, closed, reason: 'shipped_elsewhere', still_open: 0 },
  })
  await openStore(page)
  await page.locator('.orders-reconcile').getByRole('button', { name: 'Stand down 2 orders' }).click()
  await page.locator('.bn-toast-receipt button.bn-toast-action').click()

  await expect.poll(() => undoneLines(wire), { message: 'the Undo names exactly the closed lines' }).toEqual(namesOf(closed))
})

test('the shipped backlog stand-down\'s Undo leaves a line closed earlier alone', async ({ page }) => {
  const EARLIER = '9197754'
  const row = (sku: string, over: Partial<OrderLineProgress> = {}): OrderLineProgress => ({ ...twoOrderProgress(sku, 1), ...over })
  const shipped = order({
    status: 'Shipped - In Transit',
    wanted: 2,
    recorded: 0,
    progress: [row(SKU), row(EARLIER, { closed_at: '2026-08-29T11:00:00+00:00', closed_reason: 'not_shipping' })],
  })
  const closed = [{ source: shipped.source, number: shipped.number, sku: SKU }]
  /* A pulled line the press noted as already shipped is the Undo's to take back too. */
  const said = [{ source: shipped.source, number: shipped.number, sku: '9199579' }]
  const wire = await open(page, {
    orders: payloadOf(
      [shipped],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
    ),
  })
  await page.route(/\/orders\/close$/, async (route) => {
    wire.push({ method: 'POST', path: '/orders/close', body: route.request().postDataJSON() })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ undone: false, scope: 'orders', orders: 1, moved: 1, lines: 1, reason: 'shipped_elsewhere', still_open: 0, closed, said }),
    })
  })
  await openStore(page)
  await page.locator('.orders-backlog').getByRole('button', { name: /Stand Down/ }).click()
  await page.locator('.bn-toast-receipt button.bn-toast-action').click()

  await expect.poll(() => undoneLines(wire), { message: 'the Undo names only what this press closed or noted' }).toEqual(namesOf([...closed, ...said]))
})

test('a shipped backlog stand-down that only noted a pulled line offers its Undo, and Try Again where the Undo got no answer', async ({ page }) => {
  const shipped = order({ status: 'Shipped - In Transit' })
  const said = [{ source: shipped.source, number: shipped.number, sku: SKU }]
  const wire = await open(page, {
    orders: payloadOf([shipped], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
  })
  await page.route(/\/orders\/close$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean }
    wire.push({ method: 'POST', path: '/orders/close', body })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ undone: body.undo === true, scope: 'orders', orders: 1, moved: 0, lines: 0, reason: 'shipped_elsewhere', still_open: 0, closed: [], pulled: said, said: body.undo === true ? [] : said }),
    })
  })
  let undos = 0
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true && ++undos === 1, SERVER_500_ANSWER)
  const undone = () => wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo === true).map((one) => one.body)
  await openStore(page)
  await page.locator('.orders-backlog').getByRole('button', { name: /Stand Down/ }).click()

  const receipt = page.locator('.bn-toast', { hasText: 'Nothing to stand down' })
  await expect(receipt, 'the press says what it noted').toContainText('The order is noted as already shipped.')
  await receipt.getByRole('button', { name: 'Undo' }).click()

  const trouble = page.locator('.bn-toast', { hasText: 'Press Try Again to take the note back.' })
  await expect(trouble, 'an Undo with no answer says how to take the note back').toBeVisible()
  await trouble.getByRole('button', { name: 'Try Again' }).click()
  await expect.poll(undone, { message: 'both presses of the Undo name the noted line' }).toEqual([
    { lines: said, undo: true },
    { lines: said, undo: true },
  ])
})

test('a line closed as not shipping whose receipt\'s Undo the server answers with a 5xx after it committed says the store did not confirm the undo', async ({
  page,
}) => {
  const wire = await open(page, { orders: noCopiesLineOrder() })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, SERVER_500_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /It Isn.t Shipping/ }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo !== true).length, { message: 'the close reached the server' }).toBe(1)
  const receipt = await pressReceiptUndo(page, wire)
  await expectListUndoToast(page, receipt, "It Isn't Shipping")
})

test('a line closed as not shipping whose receipt\'s Undo the server refuses with a 4xx keeps the server sentence', async ({ page }) => {
  const wire = await open(page, { orders: noCopiesLineOrder() })
  await answerWhen(page, wire, /\/orders\/close$/, (body) => body?.undo === true, REFUSED_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /It Isn.t Shipping/ }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close' && (one.body as { undo?: boolean }).undo !== true).length, { message: 'the close reached the server' }).toBe(1)
  await pressReceiptUndo(page, wire)

  await expect(page.locator('.bn-toast', { hasText: REFUSED_ANSWER.message }), 'a refusal is the server\'s "no": its own sentence stays in the toast').toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: LIST_UNDO_TITLE }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)
})

/* A HAND FILL THAT GOT NO ANSWER, IN ITS TWO STATES. While the line is still open, the button is still there and the line says to press it
   again. When the fill committed, the next read takes the button away, and the line still says what the store did not confirm. */
test('a hand fill the server answers with a 5xx on an open line keeps its button, and the line says to press it again', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/fill$/, (body) => body?.undo !== true, SERVER_500_ANSWER)
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /shipped/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/fill').length, { message: 'the hand fill reached the server' }).toBe(1)

  await expectSaidInNotice(page, FILL_NOT_CONFIRMED, 'the line names the button and the card, so the reader knows what to press again')
  await expect(
    stand.getByRole('button', { name: 'Shipped This by Hand' }),
    'the line says press it again if the button still says so, so the button must still be on screen',
  ).toBeVisible()
})

test('a hand fill the server answers with a 5xx after it committed takes its button away, and the line still says so', async ({ page }) => {
  let committed = false
  const closed = payloadOf(
    [order()],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line({ reason: 'sku_unseen', fulfilled: 1, outstanding: 0, on_hand: 0, picks: [] })] }],
  )
  const wire = await open(page, { orders: () => (committed ? closed : unseenLineOrder()) })
  await page.route(/\/orders\/fill$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean } | null
    if (body?.undo === true) {
      await route.fallback()
      return
    }
    committed = true
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body })
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: SERVER_500 } }) })
  })
  await openManage(page)
  const stand = page.locator('.orders-standdown').first()
  await expect(stand).toBeVisible()
  await stand.getByRole('button', { name: /shipped/i }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/fill').length, { message: 'the hand fill reached the server' }).toBe(1)

  await expectSaidInNotice(page, FILL_NOT_CONFIRMED, 'a fill that committed still leaves the line saying the store did not confirm it')
  await expect(
    page.getByRole('button', { name: 'Shipped This by Hand' }),
    'the read after the write found nothing left to ship, so the button is gone and cannot be pressed a second time',
  ).toHaveCount(0)
})

const PASTE_NOT_CONFIRMED: Said = { title: 'The store did not confirm the paste', body: 'The list shows what the store holds now.' }
const FETCH_NOT_CONFIRMED: Said = {
  title: 'The store did not confirm the fetch',
  body: 'The list shows what the store holds now. Pressing Fetch from TCGplayer again adds no order twice.',
}

/** The one paste every case here sends: one order, one line, the SKU the default world holds. */
const PASTE_TEXT = JSON.stringify({
  source: 'TCGplayer',
  number: ORDER_NUMBER,
  buyerName: 'Ada Lovelace',
  lines: [{ sku: SKU, quantity: 1, name: 'Volcanion' }],
})

/** Types the paste and presses its Read button, then waits until the write reached the server. The caller opens the sheet first
 *  when the list has orders in it; an empty store draws the paste well in place. */
async function readPaste(page: Page, wire: Wire[]): Promise<void> {
  await page.locator('textarea.orders-paste-box').fill(PASTE_TEXT)
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/ingest')).length, { message: 'the paste reached the server' }).toBe(1)
}

for (const readFails of [false, true]) {
  const also = readFails ? ', and the list read after it fails too' : ''

  test(`a paste the server answers with a 5xx says the store did not confirm the paste, and what the list holds now${also}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 800 })
    const wire = await open(page, { orders: backlogOrders('Shipped - In Transit') })
    await answerWhen(page, wire, /\/orders\/ingest$/, () => true, SERVER_500_ANSWER)
    await openStore(page)
    await expect(page.locator('.orders-backlog'), 'scope: the already-shipped panel is in the sheet too').toBeVisible()
    if (readFails) await failListReads(page, wire)
    const read = nextListRead(page)
    await readPaste(page, wire)
    await read
    await afterPaint(page)

    const said = readFails ? { ...PASTE_NOT_CONFIRMED, body: LIST_NOT_READ } : PASTE_NOT_CONFIRMED
    await expectSaidInNotice(page, said, 'a 5xx after the paste may have written the orders, so the list is the place to look')
    await expect(troubleUnder(page, '.orders-paste'), 'the failed paste is said directly under the paste well').toContainText(said.title)
    await expect(troubleUnder(page, '.orders-paste').locator('.bn-notice'), 'the whole notice is in an 800 px tall window').toBeInViewport({ ratio: 0.99 })
    await expect(page.getByText(SERVER_500, { exact: true }), 'the generic server sentence is not an answer about the paste').toHaveCount(0)
  })

  test(`a fetch the server answers with a 5xx says the store did not confirm the fetch, and what the list holds now${also}`, async ({ page }) => {
    const wire = await open(page, { orders: unseenLineOrder() })
    await answerWhen(page, wire, /\/orders\/fetch$/, () => true, SERVER_500_ANSWER)
    await openStore(page)
    if (readFails) await failListReads(page, wire)
    const read = nextListRead(page)
    await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()
    await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length, { message: 'the fetch reached the server' }).toBe(1)
    await read
    await afterPaint(page)

    const said = readFails ? { ...FETCH_NOT_CONFIRMED, body: LIST_NOT_READ } : FETCH_NOT_CONFIRMED
    await expectSaidInNotice(page, said, 'a 5xx after the fetch may have written the orders, so the list is the place to look')
    await expect(page.getByText(SERVER_500, { exact: true }), 'the generic server sentence is not an answer about the fetch').toHaveCount(0)
    if (!readFails) return closeSheetToAddOrders(page, said, 'the fetch button is in the closed sheet')
    /* This sentence names no press, so the page says it as the sheet did. */
    await page.keyboard.press('Escape')
    await expect(page.locator('.orders-store-sheet'), 'control: the sheet is closed').toBeHidden()
    await expectSaidInNotice(page, said, 'a sentence that names no press does not send him to the sheet')
  })
}

/* AN EMPTY STORE'S FIRST PASTE OR FETCH. The list is the empty state, and its notice is drawn on that branch, so the title and
   the body must be two elements there too. The paste well is drawn in place; the fetch is the empty state's own action. */
test('a paste the server answers with a 5xx on an empty store says the store did not confirm the paste, in its title and its body', async ({ page }) => {
  const wire = await open(page, { orders: payloadOf([], []) })
  await answerWhen(page, wire, /\/orders\/ingest$/, () => true, SERVER_500_ANSWER)
  await readPaste(page, wire)

  await expectSaidInNotice(page, PASTE_NOT_CONFIRMED, 'a 5xx after the first paste on an empty store may have written the orders, so the empty state must say the store did not confirm it')
  await expect(page.getByText(SERVER_500, { exact: true }), 'the generic server sentence is not an answer about the paste').toHaveCount(0)
})

test('a fetch the server answers with a 5xx on an empty store says the store did not confirm the fetch, in its title and its body', async ({ page }) => {
  const wire = await open(page, { orders: payloadOf([], []) })
  await answerWhen(page, wire, /\/orders\/fetch$/, () => true, SERVER_500_ANSWER)
  await page.locator('.orders-stage').getByRole('button', { name: 'Fetch from TCGplayer', exact: true }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length, { message: 'the fetch reached the server' }).toBe(1)

  await expectSaidInNotice(page, FETCH_NOT_CONFIRMED, 'a 5xx after the first fetch on an empty store may have written the orders, so the empty state must say the store did not confirm it')
  await expect(page.getByText(SERVER_500, { exact: true }), 'the generic server sentence is not an answer about the fetch').toHaveCount(0)
})

/* ONE ANSWER STANDS. A later paste that nothing is sent for drops the refused one's answer. A read of the list that still
   fails answered no press, so it is said again. */
for (const readFails of [false, true]) {
  const also = readFails ? ', and a list read that still fails is said after it' : ''
  test(`a paste the server refuses with a 4xx on an empty store keeps the server sentence${also}`, async ({ page }) => {
    const wire = await open(page, { orders: payloadOf([], []) })
    await answerWhen(page, wire, /\/orders\/ingest$/, () => true, REFUSED_ANSWER)
    await ordersLoaded(page, wire)
    if (readFails) await failListReads(page, wire)
    const read = nextListRead(page)
    await readPaste(page, wire)
    await read
    await afterPaint(page)

    const refusal = page.getByText(REFUSED_ANSWER.message, { exact: true })
    const notRead = page.locator('.bn-notice-code', { hasText: SERVER_500_ANSWER.code })
    await expect(refusal.first(), 'a refusal is the server\'s "no": its own sentence stays on the empty state').toBeVisible()
    await expect(page.getByText(PASTE_NOT_CONFIRMED.title, { exact: false }), 'a refusal says nothing about the store having failed to confirm').toHaveCount(0)

    const box = page.locator('textarea.orders-paste-box')
    const press = page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' })
    await box.fill('not json')
    await press.click()
    await expect(page.locator('.orders-paste-note'), 'control: the unreadable paste is answered').toContainText('That is not JSON')
    await expect(refusal, 'the refused paste\'s answer is gone: one answer stands').toHaveCount(0)
    await expect(notRead, 'the list read is said only where it still fails').toHaveCount(readFails ? 1 : 0)

    await box.fill(JSON.stringify([{ number: 'BAD-FIRST', lines: [] }]))
    await press.click()
    await expect(page.locator('.orders-unread'), 'control: the wholly refused paste names its order').toContainText('BAD-FIRST')
    await expect(notRead, 'a paste with every order refused leaves the failed read said').toHaveCount(readFails ? 1 : 0)
    await expect(page.locator('.orders-paste-note'), 'a paste with every order refused says no order was added').toContainText('No order added.')
  })
}

/* The server's refusal of a source with a colon is written about the store's key. The headline is for the person. */
for (const listed of [false, true]) {
  const also = listed ? ', and once the sheet closes says where the paste box is' : ''
  test(`a paste refused for a colon in the order source says so plainly, with the server\u2019s words behind What the server said${also}`, async ({ page }) => {
    const server =
      "Source 'eBay:US' contains ':', which is the key separator \u2014 the key is split on the FIRST one, so a source " +
      'carrying it makes two different orders share a record. An order NUMBER may contain it.'
    const wire = await open(page, { orders: listed ? unseenLineOrder() : payloadOf([], []) })
    await answerWhen(page, wire, /\/orders\/ingest$/, () => true, { status: 400, code: 'order_key_invalid', message: server })
    if (listed) await openStore(page)
    await readPaste(page, wire)
    if (listed) {
      await expect(page.locator('.orders-store-sheet .bn-notice'), 'control: the sheet says the refusal').toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('.orders-store-sheet'), 'control: the sheet is closed').toBeHidden()
    }

    const notice = page.locator('.bn-notice').filter({ hasText: 'What the server said' })
    await expect(notice, 'control: the refusal is on the screen').toBeVisible()
    const headline = await notice.locator('.bn-notice-title').innerText()
    expect.soft(headline, 'the headline says what is wrong').toContain('colon')
    /* A list with no order draws the paste box itself. */
    expect.soft(headline.startsWith('Open Add Orders. '), 'the headline names Add Orders only where the paste box is inside it').toBe(listed)
    expect.soft(headline, 'the headline is not the server\u2019s own words').not.toMatch(/separator|FIRST/)
    await notice.getByText('What the server said').click()
    await expect(notice.locator('.bn-notice-said-body'), 'the server\u2019s words are kept').toContainText('key separator')
  })
}

/* -------------------------------------------------------------------------------------- 6 */

test('a pooled copy is drawn as pooled rather than as a position (D24)', async ({ page }) => {
  /* `Place.label` IS NULL BY DESIGN FOR A POOLED CARD AND NEVER BY FAULT — `located: false` is
     what says so. A screen that fell back to `box/index` would print a slot number for a card
     that is in no slot, which is the one thing D24 rules out.

     RE-AIMED, THE SAME REASON AS THE BANNER ABOVE: a pooled copy with a capture id and no
     `held_by` is takeable, so `hidePicks` removes it from Manage's own list too — this is drawn
     in the walk's card pane now, as a pooled row that names its game and no place. `open()`'s own `walkPlan`, not `stubWalkPlan` after it — the sole buyer
     selects itself on landing (§13), so the plan has to be this screen's FIRST answer. */
  await open(page, {
    walkPlan: walkPlanOf([
      walkPlanStop({
        pooled: true,
        box: null,
        section: null,
        takes: [
          walkPlanTake({
            copies: [
              walkPlanCopy({
                capture_id: 'cap-p',
                place: {
                  label: null,
                  located: false,
                  game: 'pokemon_code',
                  game_display: 'Pokémon code cards',
                  slot: null,
                  section: null,
                  card: null,
                },
              }),
            ],
          }),
        ],
      }),
    ]),
  })

  /* `CardLocations.tsx:OwnerRows`'s own pooled row, reused whole (lane A3): the game's display
   *  name leads, and the literal word is lowercase `pooled` — this screen types no wording of
   *  its own for it any more. */
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`)).toContainText('Pokémon code cards')
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`)).toContainText('pooled')
  /* No read is made for a card with no place, so the panel says neither that it is being read nor that it has no photo stored. */
  await expect(page.locator(`${CURRENT_PICK} .bn-photo`), 'the panel says why no photo is shown').toHaveText('This card has no place in a box, so no photo is shown.')

  /* AND NO PHOTOGRAPH ANYWHERE ON THIS SCREEN. A pooled capture's photo is a live code and a
     bearer instrument (D24, CLAUDE.md's opsec rule), and this screen draws no `<img>` at all —
     which is why `scripts/views.txt` may name `#/orders` without the exposure question the
     photo-drawing routes raise. */
  await expect(page.locator('main.orders img')).toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- 7 */

test('a paste is projected before it is sent, and what was dropped is named', async ({ page }) => {
  const wire = await open(page)

  /* THE WAY IN IS SHUT WHILE THERE IS WORK ON SCREEN, AND ITS CONTROL IS THE PAGE HEADER'S
     "Add orders" (UX-193): fetch and paste act on the store, never on one buyer. */
  await expect(page.locator('.orders-paste')).toHaveCount(0)
  await openStore(page)
  await expect(page.locator('.orders-paste')).toHaveCount(1)

  /* AND THE FETCH IS INSIDE IT. It is the same errand with the copying
     done for you — `POST /orders/fetch` answers exactly the body the ingest accepts — so the
     screen has one way in and two sources rather than two ways in. */
  await expect(page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' })).toHaveCount(1)

  /* A BUYER, A STREET AND AN EMAIL AT THE TOP LEVEL — the shape a real console copy has.
     `D193` moved ONE of the three across the boundary: the display
     NAME may cross, verbatim off the console's own `buyerName` spelling; the street and the
     email may not, and the screen has to SAY it dropped THOSE: a silent strip is
     indistinguishable on screen from a feed that never carried the field. */
  await page.locator('textarea.orders-paste-box').fill(
    JSON.stringify({
      source: 'TCGplayer',
      number: ORDER_NUMBER,
      buyerName: 'Ada Lovelace',
      shippingAddress: '1 Analytical Way',
      email: 'ada@example.com',
      lines: [{ sku: SKU, quantity: 1, name: 'Volcanion' }],
    }),
  )
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()

  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/ingest')).length)
    .toBeGreaterThan(0)
  const sent = wire.find((one) => one.path.endsWith('/orders/ingest'))
  expect(sent?.body).toEqual({
    orders: [
      {
        source: 'TCGplayer',
        number: ORDER_NUMBER,
        buyer: 'Ada Lovelace',
        lines: [{ sku: SKU, quantity: 1, name: 'Volcanion' }],
      },
    ],
  })

  await expect(page.getByText('1 order added.').first(), 'control: the ingest answered').toBeVisible()
  await expect(page.locator('textarea.orders-paste-box'), 'every order was stored, so the box is cleared').toHaveValue('')

  /* THE NAME IS NOT DROPPED — ONLY THE STREET AND THE EMAIL ARE. */
  const dropped = page.locator('.orders-paste-dropped')
  await expect(dropped).not.toContainText('buyerName')
  await expect(dropped).toContainText('shippingAddress')
  await expect(dropped).toContainText('email')
  /* The name, the status, the date and the price are sent and stored too, so no line says three things are all. */
  await expect.soft(dropped, 'it does not say only three facts left the browser').not.toContainText(/only the sku/i)
  await expect.soft(page.locator('.orders-paste .bn-field-label'), 'nor does the box\u2019s own hint').not.toHaveAttribute('title', /only the sku/i)
  /* The ship-to name is a person's name and is sent, so the hint lists it with what is sent. */
  const hint = page.locator('.orders-paste .bn-field-label')
  await expect.soft(hint, 'the hint names the name on the parcel as sent').toHaveAttribute('title', /the name on the parcel[^.]* sent\./)
  await expect.soft(hint, 'the hint\u2019s two sentences stand apart').toHaveAttribute('title', /are sent\. Anything else/)

  /* TCGPLAYER'S OWN FIELD NAMES ARE OTHER NAMES FOR OURS, with the same list of what may cross. */
  await page.locator('textarea.orders-paste-box').fill(
    JSON.stringify([
      {
        orderNumber: 'TCG-1',
        createdAt: '2026-12-22T15:04:05Z',
        status: 'Ready to Ship',
        buyerName: 'Ada Lovelace',
        shippingAddress: { addressOne: '1 Analytical Way' },
        products: [{ skuId: Number(SKU), quantity: 1, name: 'Volcanion', unitPrice: 11.88, url: 'x' }],
      },
      { orderNumber: 'TCG-2', orderDate: '2026-12-21T15:04:05Z', orderStatus: 'Processing', products: [{ skuId: SKU, quantity: 2 }] },
    ]),
  )
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  const ingests = () => wire.filter((one) => one.path.endsWith('/orders/ingest'))
  await expect.poll(() => ingests().length, { message: 'an order in TCGplayer\u2019s field names is sent' }).toBe(2)
  expect(ingests()[1]?.body).toEqual({
    orders: [
      {
        source: 'TCGplayer',
        number: 'TCG-1',
        placed_at: '2026-12-22T15:04:05Z',
        status: 'Ready to Ship',
        buyer: 'Ada Lovelace',
        lines: [{ sku: SKU, quantity: 1, name: 'Volcanion', unit_price: '11.88' }],
      },
      { source: 'TCGplayer', number: 'TCG-2', placed_at: '2026-12-21T15:04:05Z', status: 'Processing', lines: [{ sku: SKU, quantity: 2 }] },
    ],
  })
  await expect(dropped, 'control: the address is still named as dropped').toContainText('shippingAddress')
  for (const renamed of ['orderNumber', 'createdAt', 'orderDate', 'orderStatus', 'products']) {
    await expect(dropped, 'a field read under another name is not said to be dropped').not.toContainText(renamed)
  }

  /* One field left behind is "It", and two or more are "They". */
  await page.locator('textarea.orders-paste-box').fill(JSON.stringify({ source: 'TCGplayer', number: 'TCG-3', email: 'ada@example.com', lines: [{ sku: SKU, quantity: 1 }] }))
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  await expect(dropped, 'one dropped field is said in the singular').toContainText('email. It stayed in this browser.')
  await page.locator('textarea.orders-paste-box').fill(JSON.stringify({ source: 'TCGplayer', number: 'TCG-4', email: 'ada@example.com', shippingAddress: '1 Analytical Way', lines: [{ sku: SKU, quantity: 1 }] }))
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  await expect(dropped, 'control: two dropped fields are said in the plural').toContainText('They stayed in this browser.')
})

/* The screen refuses an unreadable order itself and never sends it, so only the ledger on screen says
 * whether the store holds it. The number is compared without case. */
test('a pasted order the screen cannot read says whether the store already holds it', async ({ page }) => {
  const held = ORDER_NUMBER.toLowerCase()
  const good = { source: 'TCGplayer', number: 'GOOD-1', lines: [{ sku: SKU, quantity: 1, name: 'Volcanion' }] }
  const wire = await open(page)
  await openStore(page)
  const box = page.locator('textarea.orders-paste-box')
  const pasted = JSON.stringify([good, { number: held, lines: [] }, { number: 'UNKNOWN-2' }])
  await box.fill(pasted)
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/ingest')).length, { message: 'control: the good order is sent' }).toBe(1)
  /* The ingest's summary is drawn when the answer has been handled, so the box is judged after it. */
  await expect(page.getByText('1 order added.').first(), 'control: the ingest answered').toBeVisible()

  const unread = page.locator('.orders-unread li')
  await expect(unread.filter({ hasText: held }), 'an order the store holds is still there as it was').toContainText(`Order ${held} was not updated.`)
  await expect(unread.filter({ hasText: 'UNKNOWN-2' }), 'control: an order the store does not hold').toContainText('Order UNKNOWN-2 was not stored.')
  await expect(unread.filter({ hasText: held }), 'the empty list is named').toContainText('empty lines list')
  for (const number of [held, 'UNKNOWN-2']) {
    const said = await unread.filter({ hasText: number }).innerText()
    expect.soft(said.split(number).length - 1, `one refused order says its number once: ${said}`).toBe(1)
  }
  await expect(unread.filter({ hasText: held }), 'a held order is not said to have nothing to pull').not.toContainText('nothing to pull')
  await expect(box, 'a refused order keeps the pasted text').toHaveValue(pasted)
  const [first, second] = await Promise.all([unread.nth(0).boundingBox(), unread.nth(1).boundingBox()])
  expect(second!.y - (first!.y + first!.height), 'two unread orders run together with no gap').toBeGreaterThanOrEqual(4)

  /* The same when the server is the one that cannot store an order. */
  await page.route(/\/orders\/ingest$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ added: 0, changed: 0, unchanged: 0, total: 0, wrote_nothing: true, summary: 'No order added.', keys: [], unread: [{ source: 'TCGplayer', number: 'GOOD-1', reason: 'The server could not store it.' }] }),
    }),
  )
  const sent = JSON.stringify([good])
  await box.fill(sent)
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  await expect(page.getByText('No order added.').first(), 'control: the second ingest answered').toBeVisible()
  await expect(box, 'an order the server left unread keeps the pasted text').toHaveValue(sent)

  /* Two bad orders and no good one: nothing is sent, and each is named. */
  const ingests = () => wire.filter((one) => one.path.endsWith('/orders/ingest')).length
  const before = ingests()
  const bad = JSON.stringify([{ number: 'BAD-FIRST', lines: [] }, { number: 'BAD-SECOND' }])
  await box.fill(bad)
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  /* The note and the list of refused orders, never the box, which holds both numbers already. */
  const said = async () => (await page.locator('.orders-paste-note, .orders-unread').allInnerTexts()).join(' ')
  await expect.poll(said, { message: 'control: the first bad order is named' }).toContain('BAD-FIRST')
  await expect.poll(said, { message: 'the second bad order is named too' }).toContain('BAD-SECOND')
  await expect(box, 'a refused paste keeps its text').toHaveValue(bad)
  expect(ingests(), 'a paste with no readable order sends nothing').toBe(before)
})

/* A buyer whose one open order shipped is held back at rest. Standing the order down closes it, and the Undo reopens it: the
   buyer is held back again. */
test('after Stand Down and its Undo the list counts the buyers it counted before', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  /* A shipped word the store does not count as finished: the server still answers it open, and the backlog press offers it. */
  const gone = order({ key: 'TCGplayer:B-1', number: 'B-1', buyer: 'Gone Buyer', status: 'Shipped - Awaiting Scan', placed_at: '2020-01-01T00:00:00+00:00' })
  const answer = (of: typeof gone, lines: ReturnType<typeof line>[]) => ({ key: of.key, number: of.number, complete: false, outstanding: 1, lines })
  const short = line({ order: 'B-1', order_key: 'TCGplayer:B-1', reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [] })
  /* A stood-down order is closed line by line, and the server resolves it no longer. */
  const stoodDown = { ...gone, open: false, progress: [{ ...gone.progress[0]!, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'shipped_elsewhere' as const }] }
  let closed = false
  const wire = await open(page, {
    landing: true,
    orders: () =>
      payloadOf(
        [order(), closed ? stoodDown : gone],
        closed ? [answer(order(), [line()])] : [answer(order(), [line()]), answer(gone, [short])],
      ),
  })
  await page.route(/\/orders\/close$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean }
    closed = body.undo !== true
    wire.push({ method: 'POST', path: '/orders/close', body })
    const lines = [{ source: gone.source, number: gone.number, sku: SKU }]
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ undone: body.undo === true, scope: 'orders', orders: 1, moved: 1, lines: 1, reason: 'shipped_elsewhere', still_open: 0, closed: lines }),
    })
  })
  const rows = page.locator('.orders-index-row')
  const count = page.locator(`${VIEW} .bn-filtercount`)
  const buyers = page.locator('.orders-headline .bn-stat').filter({ hasText: 'buyers' }).locator('.bn-stat-value')
  await expect(buyers, 'control: two buyers are open').toHaveText('2')
  await expect(rows, 'control: the buyer whose order shipped is held back').toHaveCount(1)
  await expect(count).toContainText('1 of 2 buyers')

  await openStore(page)
  await page.locator('.orders-backlog').getByRole('button', { name: /Stand Down/ }).click()
  await expect(buyers, 'the stood-down ledger is drawn before the Undo').toHaveText('1')
  await expect.soft(rows.filter({ hasText: 'Gone Buyer' }), 'a stood-down buyer is not under Open').toHaveCount(0)
  await expect.soft(count, 'the Open list counts the buyers the headline counts').toContainText('1 of 2 buyers')
  await page.locator('.bn-toast-receipt button.bn-toast-action').click()
  await expect(buyers, 'the reopened ledger is drawn').toHaveText('2')

  await expect(rows, 'the reopened buyer is held back again').toHaveCount(1)
  await expect(count).toContainText('1 of 2 buyers')
})

/* -------------------------------------------------------------------------------------- 8 */

/* THREE OF MAIN'S CASES ARE DELETED HERE, WITH THE FEATURES THEY COVERED (D97).

   `the fetch is two presses: the window by status, then only the ticked statuses (D91)` — the
   owner ruled the two-press flow out: the press asks and takes in the same gesture. D91's real
   requirement, that somebody NAME the statuses rather than the server guess them, is kept: the
   single press reads them off the preview and sends back exactly what came out. The case that
   survives is the one below, over the cap and what a press leaves behind.

   `every open order offers the walk, and the header offers all of them at once` and `a ledger
   with nothing open offers no walk at all` — both assert the entry points into D90's envelope
   walk on `#/inventory?order=`, a screen mode this product does not draw. They went with
   `order-walk.spec.ts` and for its reason: a spec that can never pass is not coverage.

   All three are in main's history and come back whole if the walk is ever built here. */



/* -------------------------------------------------------------------------------------- 9 */

/* THE ORDINARY PRESS IS NOW ALL-STATUSES, SKIP-KNOWN, AND IT LOOPS
 * (`D193`). A device whose `statuses` filter is `null` — every device
 * that has never opened "Only these statuses…" — no longer previews at all: the owner's ruling
 * was that a one-time full backfill is followed forever after by an all-statuses append, so
 * `runFetch` asks `POST /orders/fetch {all_statuses: true, skip_known: true}` straight away and
 * repeats it while the wire reports `remaining > 0`. */

test('the ordinary press is one fetch, one ingest and one names call, with no preview', async ({
  page,
}) => {
  const wire = await open(page, {
    allStatuses: {
      orders: [{ source: 'TCGplayer', number: ORDER_NUMBER, placed_at: '2026-08-30', status: 'Ready to Ship', buyer: 'Ada Lovelace', lines: [{ sku: SKU, quantity: 1, name: 'Volcanion', unit_price: '11.88' }] }],
      matched: 1,
      skipped_known: 0,
      detailed: 1,
      remaining: 0,
      names: [{ source: 'TCGplayer', number: ORDER_NUMBER, buyer: 'Ada Lovelace' }],
    },
  })
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(1)
  const sent = wire.find((one) => one.path.endsWith('/orders/fetch'))?.body as {
    all_statuses?: boolean
    skip_known?: boolean
    preview?: boolean
  }
  expect(sent.all_statuses).toBe(true)
  expect(sent.skip_known).toBe(true)
  expect(sent.preview).toBeUndefined()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/ingest')).length).toBe(1)
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/names')).length).toBe(1)
  expect(wire.find((one) => one.path.endsWith('/orders/names'))?.body).toEqual({
    names: [{ source: 'TCGplayer', number: ORDER_NUMBER, buyer: 'Ada Lovelace' }],
  })
})

test('a fetch the cap cut short loops, and the receipt names the batches and what is left', async ({
  page,
}) => {
  /* TWO BATCHES: the first reports `remaining: 2`, the second `remaining: 0` — the loop must
     fire a second call on its own rather than stopping at the first cap. */
  const wire = await open(page, {
    allStatuses: (call: number) =>
      call === 0
        ? { orders: [], matched: 25, skipped_known: 30, detailed: 0, remaining: 2, names: [] }
        : { orders: [], matched: 25, skipped_known: 30, detailed: 0, remaining: 0, names: [] },
  })
  const reads = () => wire.filter((one) => one.path.endsWith('/orders') && one.method === 'GET').length
  const mounted = reads()
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(2)
  for (const call of wire.filter((one) => one.path.endsWith('/orders/fetch'))) {
    expect((call.body as { all_statuses?: boolean }).all_statuses).toBe(true)
  }

  /* THE RECEIPT NAMES THE BATCHES, AND SETTLES AT 0 REMAINING. */
  await expect(page.locator('.orders-receipt')).toContainText('2 batches')
  /* THE FIRST BATCH'S FIGURE ALONE: the second batch counts the same 30 held orders again. */
  await expect(page.locator('.orders-receipt')).toContainText('30 already known')
  await settleMotion(page)
  const [signIn, receipt] = await Promise.all([page.locator('.orders-signin').boundingBox(), page.locator('.orders-receipt').boundingBox()])
  expect(receipt!.y - (signIn!.y + signIn!.height), 'the receipt touches the sign-in above it').toBeGreaterThanOrEqual(8)
  expect(wire.filter((one) => one.path.endsWith('/orders/ingest'))).toHaveLength(0)
  await expect.poll(reads).toBe(mounted + 1)
})

/* A REFUSAL'S "NOTHING WAS READ" IS TRUE OF ITS OWN CALL ALONE, so the body drops it and keeps the server's remedy. The
   title says what happened: no orders on the first batch, the earlier orders came in on a later one. */
const KEY_REMEDY =
  "The order service refused the request as forbidden. This is usually a missing or wrong seller key, not the session. Check the seller key in the Mac's settings file (the .env file in the app's folder). Only if that is right has the account lost its seller permissions."
const KEY_REFUSED = { status: 400, code: 'order_seller_key_rejected', message: `${KEY_REMEDY} Nothing was read.` }
for (const later of [false, true]) {
  const batch = later ? 'a later batch' : 'the first batch'
  const said = { title: later ? 'The earlier orders came in' : 'No orders were fetched', body: [KEY_REMEDY] }
  test(`a seller key refused on ${batch} of a fetch keeps the server's remedy, and says only what is true`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 800 })
    const wire = await open(page, {
      orders: backlogOrders('Shipped - In Transit'),
      allStatuses: { orders: [], matched: 1, skipped_known: 0, detailed: 0, remaining: 2, names: [] },
    })
    let asked = 0
    await answerWhen(page, wire, /\/orders\/fetch$/, () => ++asked > (later ? 1 : 0), KEY_REFUSED)
    await openStore(page)
    await expect(page.locator('.orders-backlog'), 'scope: the already-shipped panel is in the sheet too').toBeVisible()
    await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

    const notice = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-code', { hasText: KEY_REFUSED.code }) })
    await expect(notice, 'the refusal is on the screen').toHaveCount(1)
    await expect(page.locator('.orders-receipt'), 'a receipt stands only over a batch that was read').toHaveCount(later ? 1 : 0)
    await expect(notice.locator('.bn-notice-title'), `${batch}: the title`).toHaveText(said.title)
    await expect(notice.locator('.bn-notice-body'), `${batch}: the body`).toHaveText(said.body)
    await expect(troubleUnder(page, '.orders-paste'), `${batch}: the refusal is said directly under the fetch buttons`).toContainText(said.title)
    await expect(notice, `${batch}: the whole notice is in an 800 px tall window`).toBeInViewport({ ratio: 0.99 })
  })
}

/* The server's sentence for a missing key names the settings file, so the screen's own words stand in front of it. */
const KEY_MISSING = {
  status: 400,
  code: 'order_seller_key_missing',
  message:
    "The seller key is missing from the Mac's settings file (the .env file in the app's folder). Without it the order service refuses every request. Nothing was fetched.",
}
for (const where of ['a fetch in the sheet', 'the status count', "an empty store's fetch", 'a fetch with no buyer listed'] as const) {
  test(`a missing seller key met by ${where} is said without a file name, with the server's sentence behind What the server said`, async ({
    page,
  }) => {
    const empty = where === "an empty store's fetch"
    const counted = where === 'the status count'
    const unlisted = where === 'a fetch with no buyer listed'
    const done = order({ open: false, wanted: 1, recorded: 1, status: 'Shipped', terminal: true, progress: progressOf({ wanted: 1, recorded: 1 }) })
    const wire = await open(page, { orders: empty ? payloadOf([], []) : unlisted ? payloadOf([done], []) : unseenLineOrder() })
    await answerWhen(page, wire, /\/orders\/fetch$/, (body) => (body?.preview === true) === counted, KEY_MISSING)
    if (empty) await page.locator('.orders-stage').getByRole('button', { name: 'Fetch from TCGplayer', exact: true }).click()
    else {
      await openStore(page)
      await page.locator('.orders-paste').getByRole('button', { name: counted ? /statuses/i : 'Fetch from TCGplayer' }).click()
    }

    const notice = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-code', { hasText: KEY_MISSING.code }) })
    await expect(notice, 'the refusal is on the screen').toHaveCount(1)
    if (unlisted) {
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-bn-overlay="sheet"]'), 'scope: the sheet is closed, so the list says it').toHaveCount(0)
      await expect(notice, 'the list with no buyer on it still says the refusal').toBeVisible()
    }
    await expect(notice.locator('.bn-notice-title'), 'the screen says it in its own words').toHaveText(
      'The seller key is missing from the Mac’s settings file, so orders cannot be read. Add the seller key there.',
    )
    await expect(notice, 'no file name is on show').not.toContainText('.env', { useInnerText: true })
    await expect(notice.locator('.bn-notice-said-body'), "the server's sentence is kept").toContainText('.env file')
    const again = { name: 'Fetch from TCGplayer', exact: true } as const
    if (empty) {
      await expect(page.locator('.orders-empty').getByRole('button', again), "the page's own fetch button is there to press again").toBeEnabled()
      await expect(notice.getByRole('button', again), 'the notice draws no second fetch button').toHaveCount(0)
    }
    if (unlisted) await expect(notice.getByRole('button', again), 'the notice carries its own fetch button').toBeVisible()
  })
}

for (const narrowed of [false, true]) {
  const how = narrowed ? 'with the statuses narrowed' : 'with every status'
  test(`the two-years control sends the LastTwoYears range on every fetch call, ${how}`, async ({ page }) => {
    if (narrowed) await remember(page, ['Ready to Ship'])
    const wire = await open(page, {
      allStatuses: { orders: [], matched: 0, skipped_known: 0, detailed: 0, remaining: 0, names: [] },
    })
    await openStore(page)
    await page.locator('.orders-paste').getByRole('button', { name: 'Fetch two years' }).click()

    const calls = () => wire.filter((one) => one.path.endsWith('/orders/fetch'))
    await expect.poll(() => calls().length).toBe(narrowed ? 2 : 1)
    expect(
      calls().map((one) => (one.body as { range?: string }).range),
      'every call of a two-year press asks for two years',
    ).toEqual(narrowed ? ['LastTwoYears', 'LastTwoYears'] : ['LastTwoYears'])
  })
}

/* A held order can move to a status that is not ticked, and the preview cannot say it did: the
 * server holds the ledger, so the press asks it even when the window holds no ticked status. */
test('a narrowed press still asks the server when the window holds no ticked status', async ({ page }) => {
  await remember(page, ['Ready to Ship'])
  const moved = {
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    placed_at: '2026-08-30',
    status: 'Shipped - In Transit',
    buyer: 'Ada Lovelace',
    lines: [{ sku: SKU, quantity: 1, name: 'Volcanion', unit_price: '11.88' }],
  }
  const wire = await open(page, {
    preview: { range: 'LastThreeMonths', total: 1, by_status: [{ status: 'Shipped - In Transit', count: 1, known: 0 }], writes_nothing: true },
    fetched: { orders: [moved], matched: 1, skipped_known: 0, detailed: 1, remaining: 0, names: [], unread: [] },
  })
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/ingest')).length, {
    message: 'the held order that moved reaches the store',
  }).toBe(1)
  expect(wire.find((one) => one.path.endsWith('/orders/ingest'))?.body).toMatchObject({
    orders: [{ number: ORDER_NUMBER, status: 'Shipped - In Transit' }],
  })
  const asked = wire.filter((one) => one.path.endsWith('/orders/fetch') && (one.body as { preview?: boolean }).preview !== true)
  expect(
    asked.map((one) => (one.body as { statuses?: string[] }).statuses),
    'the fetch names the ticked statuses, as the route requires',
  ).toEqual([['Ready to Ship']])
})

/* ONE BAD ORDER IS NAMED ON THE RECEIPT. `unread` is `[{source, number, reason}]`, and the fetch
 * and the ingest may each answer it. */
const BAD_ORDER = 'A2FFC195-0000BD-00BAD'
const BAD_REASON = 'One line asks for no copies.'
const UNREAD = [{ source: 'TCGplayer', number: BAD_ORDER, reason: BAD_REASON }]

/* A fetch that ends early names every order it never asked, so a long list names three and counts the
 * rest on one press. Four or fewer are all drawn: a fold of one would save no room. */
for (const [from, many] of [['the fetch of every status', 100], ['the narrowed fetch', 4], ['the ingest', 1]] as const) {
  test(`an order that could not be read from ${from} is named on the receipt, with why`, async ({ page }) => {
    if (from === 'the narrowed fetch') await remember(page, ['Ready to Ship'])
    const good = {
      source: 'TCGplayer',
      number: ORDER_NUMBER,
      placed_at: '2026-08-30',
      status: 'Ready to Ship',
      buyer: 'Ada Lovelace',
      lines: [{ sku: SKU, quantity: 1, name: 'Volcanion', unit_price: '11.88' }],
    }
    /* The ingest can only refuse an order it was sent: this one carries one SKU on two lines. */
    const twice = { ...good, number: BAD_ORDER, lines: [good.lines[0], good.lines[0]] }
    const sent = from === 'the ingest' ? [good, twice] : [good]
    const unread = Array.from({ length: many }, (_, at) =>
      at === 0 ? UNREAD[0]! : { source: 'TCGplayer', number: `A2FFC195-${String(at).padStart(6, '0')}-00BAD`, reason: 'It was never asked for.' },
    )
    const reply = { orders: sent, matched: 2, skipped_known: 0, detailed: 2, remaining: 0, names: [], unread: from === 'the ingest' ? [] : unread }
    const wire = await open(page, { allStatuses: reply, fetched: reply })
    if (from === 'the ingest') {
      await page.route(/\/orders\/ingest$/, async (route) => {
        wire.push({ method: 'POST', path: '/orders/ingest', body: route.request().postDataJSON() })
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ added: 1, changed: 0, unchanged: 0, total: 1, wrote_nothing: false, summary: '1 order added.', keys: [`TCGplayer:${ORDER_NUMBER}`], unread: UNREAD }),
        })
      })
    }
    await openStore(page)
    await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

    const receipt = page.locator('.orders-receipt')
    await expect(receipt, 'control: the receipt draws').toBeVisible()
    expect(wire.filter((one) => one.path.endsWith('/orders/ingest')), 'control: the good order is stored').toHaveLength(1)
    await expect(receipt, 'the order that could not be read is named').toContainText(BAD_ORDER)
    await expect(receipt, 'and why it could not').toContainText(BAD_REASON)

    const box = receipt.locator('.orders-unread')
    const numbers = box.locator('li .bn-mono')
    const every = unread.map((one) => one.number)
    if (many <= 4) {
      await expect(numbers, 'a short list is drawn whole').toHaveText(every)
      await expect(box.getByRole('button'), 'and nothing is left to show').toHaveCount(0)
      return
    }
    await expect(numbers, 'a long list names the first three').toHaveText(every.slice(0, 3))
    const more = box.getByRole('button', { name: `Show ${many - 3} More Orders` })
    await expect(more, 'the rest are counted on one closed press').toHaveAttribute('aria-expanded', 'false')
    /* A status region is read out again whole when it changes, so the press and the rows stay outside one. */
    const live = 'xpath=ancestor-or-self::*[@role="status"]'
    await expect.soft(more.locator(live), 'the press stands outside every status region').toHaveCount(0)
    await expect.soft(numbers.first().locator(live), 'so do the rows it opens').toHaveCount(0)
    await expect.soft(receipt.getByRole('status').filter({ hasText: new RegExp(`\\b(${many}|${many - 3})\\b`) }).first(), 'a status region still says how many').toBeAttached()
    await more.click()
    await expect(numbers, 'the press shows every order, none dropped').toHaveText(every)
    const fewer = box.getByRole('button', { name: 'Show Fewer' })
    await expect(fewer, 'the press reads as open').toHaveAttribute('aria-expanded', 'true')
    await fewer.click()
    await expect(numbers, 'a second press folds the list again').toHaveText(every.slice(0, 3))
  })
}

/* The remedy asks him to fetch again, so it is left out while the app is about to fetch again itself. */
test('a rate limit with the next batch queued shows the cause and no remedy, and with nothing queued shows both', async ({ page }) => {
  const cause = 'TCGplayer asked for a slower pace.'
  const remedy = 'Wait a minute, then fetch again.'
  await open(page, {
    allStatuses: {
      orders: [{ source: 'TCGplayer', number: ORDER_NUMBER, placed_at: '2026-08-30', status: 'Ready to Ship', buyer: 'Ada Lovelace', lines: [{ sku: SKU, quantity: 1, name: 'Volcanion', unit_price: '11.88' }] }],
      matched: 2,
      skipped_known: 0,
      detailed: 1,
      remaining: 1,
      names: [],
      unread: [{ source: 'TCGplayer', number: BAD_ORDER, reason: cause, remedy, held: false }],
    },
  })
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  const queued = page.locator('.orders-receipt-continuing')
  const said = page.locator('.orders-receipt .orders-unread li')
  await expect(queued, 'control: the next batch is queued').toBeVisible()
  await expect(said, 'the cause is named while queued').toContainText(cause)
  await expect(said, 'no remedy while the app fetches again itself').not.toContainText(remedy)

  await queued.getByRole('button', { name: 'Stop' }).click()
  await expect(queued, 'control: nothing is queued').toHaveCount(0)
  await expect(said, 'with nothing queued, the cause and the remedy').toContainText(`${cause} ${remedy}`)
})

/* -------------------------------------------------------------------------------------- 10-11
 *
 * DELETED: `.orders-walk-figure`'s "N unfulfilled orders" head and its "N orders complete in
 * this pass" pill, and the capture-server-restart clear that reset it. `WalkView`/`buildWalk`'s
 * own head is gone with the component (`docs/specs/order-walk-plan.md` §9, "`buildWalk`'s
 * grouping goes"); `OrdersWalk.tsx`'s `WalkPass` fetches the solver's plan ONCE per pass and
 * never re-reads `/orders` while it runs (§8, "no `Re-plan` control"), so there is no live
 * `open`-vs-`walkKeys` comparison left to drive a pass-scoped completion count, and no boot
 * listener to clear one.
 *
 * THIS IS FLAGGED, NOT QUIETLY ACCEPTED. The figure was D97's own twice-amended, hard-won
 * result — a real defect (a lifetime total pretending to be a progress figure) measured on the
 * owner's own store, fixed twice, and reasoned through the ONE way it can be `true` (a count,
 * never a fraction; the pass's own frozen set, not `open`; no re-freeze on a mode toggle). None
 * of that argument is answered here — it just has nothing left to attach to. Reported under
 * "Input Needed" rather than rebuilt, because building it is a product change this brief's
 * fence puts out of reach (`OrdersWalk.tsx` may only gain a test hook), and deleting it without
 * saying so is exactly the "quiet regression" `make docs-audit`'s `recorded deletions` row
 * exists to catch.
 *
 * ONE PIECE OF D97 IS SUPERSEDED, NOT LOST: §8's "leaving the walk ends the pass" (the owner's
 * ruling, 2026-09-17 — tapping `By buyer` IS tapping another screen) directly reverses D97
 * amended's "a toggle is not the end of a pass, and freezing on every entry made it one." That
 * reversal is cited and deliberate; the rest of the figure's argument is not.
 */


/* -------------------------------------------- what a fetch says it read, and what is left ---- */

const LAST_CHECK_KEY = 'banchi.orders.last-check'
const EARLIER_CHECK = JSON.stringify({ at: 1700000000000, matched: 5, statuses: null })
const NEW_ORDER = { source: 'TCGplayer', number: ORDER_NUMBER, placed_at: '2026-08-30', status: 'Ready to Ship', buyer: 'Ada Lovelace', lines: [{ sku: SKU, quantity: 1, name: 'Volcanion', unit_price: '11.88' }] }
/* The orders a press asked and got no answer for, as `do_order_fetch` names them. */
const UNANSWERED = ['B1', 'B2', 'B3'].map((tail) => ({
  source: 'TCGplayer',
  number: `A2FFC195-0000${tail}-00BAD`,
  reason: 'TCGplayer did not answer for it.',
  remedy: 'Fetch again later.',
  held: false,
}))

/** A fetch's answer: the counts `do_order_fetch` sends beside the orders. */
function fetchAnswer(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { orders: [], matched: 5, skipped_known: 0, detailed: 0, remaining: 0, names: [], unread: [], ...over }
}

/** The fetch button in the Add Orders sheet, pressed, and the press waited out. */
async function pressFetch(page: Page): Promise<void> {
  await openStore(page)
  const button = page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' })
  await button.click()
  await expect(page.locator('.orders-receipt'), 'control: the press answered').toBeVisible()
  await expect(button, 'control: the press is over').toBeEnabled()
}

for (const narrowed of [false, true]) {
  const how = narrowed ? 'with the statuses narrowed' : 'with every status'
  for (const { what, answers, saved } of [
    { what: 'no order could be read', answers: [fetchAnswer({ remaining: 5, unread: UNANSWERED })], saved: false },
    { what: 'nothing was left to read', answers: [fetchAnswer()], saved: true },
    {
      what: 'one order was read and others were not',
      answers: [fetchAnswer({ orders: [NEW_ORDER], detailed: 1, remaining: 4, unread: UNANSWERED }), fetchAnswer({ remaining: 4, unread: UNANSWERED })],
      saved: true,
    },
  ]) {
    test(`where ${what} ${how}, this device's last check is ${saved ? 'saved' : 'left as it was'}`, async ({ page }) => {
      if (narrowed) await remember(page, ['Ready to Ship'])
      await page.addInitScript(
        /* eslint-disable-next-line no-restricted-syntax -- seeding the key under test, as `remember` does. */
        ([key, value]) => window.localStorage.setItem(key, value),
        [LAST_CHECK_KEY, EARLIER_CHECK] as [string, string],
      )
      await open(page, { allStatuses: (call: number) => answers[Math.min(call, answers.length - 1)], fetched: answers[0] })
      await openStore(page)
      const button = page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' })
      await button.click()
      await expect(page.locator('.orders-receipt'), 'control: the press answered').toBeVisible()
      /* A read order with more left queues a batch a minute off: Stop ends the press. */
      const stop = page.locator('.orders-receipt-continuing').getByRole('button', { name: 'Stop' })
      if (!narrowed && answers.length > 1) await stop.click()
      await expect(button, 'control: the press is over').toBeEnabled()

      /* eslint-disable-next-line no-restricted-syntax -- reading the key under test. */
      const held = await page.evaluate((key) => window.localStorage.getItem(key), LAST_CHECK_KEY)
      if (saved) expect(held, 'this check is remembered').not.toBe(EARLIER_CHECK)
      else expect(held, 'a check that read nothing is not remembered as a check').toBe(EARLIER_CHECK)
    })
  }
}

/* The two refusals an expired sign-in raises, word for word (`order_transport._check_status`). */
const EXPIRED = [
  {
    how: 'sent to the sign-in page',
    remedy: "press Use Chrome's Sign-in.",
    message: "TCGplayer sent the request to its sign-in page, so the saved session has expired. Sign in again in Chrome on the Mac, then press Use Chrome's Sign-in. Nothing was read.",
  },
  {
    how: 'refused as not authorised',
    remedy: "press Use Chrome's Sign-in.",
    message:
      "TCGplayer refused the saved session as not authorised. Sign in again in Chrome on the Mac, then press Use Chrome's Sign-in. The price export will have stopped working too. Nothing was read. (traceId 00-4f1c)",
  },
]

for (const { how, remedy, message } of EXPIRED) {
  for (const later of [false, true]) {
    const batch = later ? 'a later batch' : 'the first batch'
    test(`a sign-in ${how} on ${batch} of a fetch says only what is true of the whole press`, async ({ page }) => {
      const wire = await open(page, { allStatuses: fetchAnswer({ remaining: 2 }) })
      let asked = 0
      await answerWhen(page, wire, /\/orders\/fetch$/, () => ++asked > (later ? 1 : 0), { status: 400, code: 'order_session_expired', message })
      await openStore(page)
      await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

      const notice = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-code', { hasText: 'order_session_expired' }) })
      const says = async (where: Locator, place: string) => {
        await expect(where, `the refusal is ${place}`).toHaveCount(1)
        await expect(where, `what to do about it stays ${place}`).toContainText(remedy)
        if (later) {
          await expect(where.locator('.bn-notice-title'), `the title ${place} does not deny the earlier batch`).toContainText('no more orders were read')
          await expect(where, `no words ${place} deny the orders already read`).not.toContainText('Nothing was read')
        } else {
          await expect(where.locator('.bn-notice-title'), `control: nothing came before, ${place}`).toContainText('so no orders were read')
          await expect(where, `control: on the first batch the server's sentence is true and stays ${place}`).toContainText('Nothing was read')
        }
      }
      await says(page.locator('.orders-signin').locator(notice), 'in the Add Orders sheet')
      await page.keyboard.press('Escape')
      await expect(page.locator('.orders-store-sheet'), 'control: the sheet is closed').toBeHidden()
      await says(notice, 'on the page')
    })
  }
}

for (const { press, later, range } of [
  { press: 'Fetch two years', later: true, range: 'LastTwoYears' },
  { press: 'Fetch two years', later: false, range: 'LastTwoYears' },
  { press: 'Fetch from TCGplayer', later: true, range: undefined },
]) {
  const batch = later ? 'a later batch' : 'the first batch'
  test(`after ${press} stopped on an expired sign-in at ${batch}, the sign-in notice says and fetches the same range`, async ({ page }) => {
    const wire = await open(page, { allStatuses: (call: number) => fetchAnswer({ remaining: call === 0 ? 2 : 0 }) })
    await page.route(/\/session\/save$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state: 'saved', source: 'chrome', profile: null, checks: [], shadowed: false, saved_at: null, saved_days_ago: 0 }),
      }),
    )
    let asked = 0
    await answerWhen(page, wire, /\/orders\/fetch$/, () => ++asked === (later ? 2 : 1), { status: 400, code: 'order_session_expired', message: EXPIRED[0]!.message })
    await openStore(page)
    await page.locator('.orders-paste').getByRole('button', { name: press }).click()
    const notice = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-code', { hasText: 'order_session_expired' }) })
    await expect(page.locator('.orders-signin').locator(notice).first(), 'control: the press stopped on the sign-in').toBeVisible()
    await expect(notice, 'an expired sign-in is drawn once, in the open sheet').toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.locator('.orders-store-sheet'), 'control: the sheet is closed').toBeHidden()
    await notice.getByRole('button', { name: 'Use Chrome’s Sign-in' }).click()

    const calls = () => wire.filter((one) => one.path.endsWith('/orders/fetch'))
    const before = calls().length
    const saved = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-title', { hasText: 'Saved.' }) })
    const again = saved.getByRole('button', { name: press, exact: true })
    await expect(again, 'the button says the range it asks').toBeVisible()
    await again.click()
    await expect.poll(() => calls().length, { message: "control: the notice's button fetches" }).toBeGreaterThan(before)
    expect((calls()[before]!.body as { range?: string }).range, 'it asks the range the stopped press asked').toBe(range)
  })
}

for (const remaining of [150, 40]) {
  const more = remaining > 100
  test(`with ${remaining} orders left on a narrowed press, the next-batch button ${more ? 'says how many it takes' : 'may take them all'}`, async ({ page }) => {
    await remember(page, ['Ready to Ship'])
    await open(page, { fetched: fetchAnswer({ orders: [NEW_ORDER], matched: remaining + 100, detailed: 97, remaining, unread: UNANSWERED }) })
    await pressFetch(page)
    const button = page.locator('.orders-receipt-more').getByRole('button')
    await expect(button, 'control: a next batch is offered').toBeVisible()
    if (more) {
      await expect(button, 'one press takes a hundred at most, and it says so').toContainText('100')
      await expect(button, 'it does not claim to take them all').not.toContainText(/the rest/i)
    } else {
      await expect(button, 'no figure above what is left').not.toContainText('100')
    }
  })
}

test('the status picker says a changed held order comes in while a status is ticked, and that nothing is fetched with none', async ({ page }) => {
  await remember(page, ['Ready to Ship', 'Cancelled'])
  const wire = await open(page)
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: /statuses/i }).click()
  const head = page.locator('.orders-statuses-head')
  await expect(head, 'control: the picker counted the window').toContainText('of 370')
  await expect(head, 'the taking figure does not pass for the whole press').toContainText('comes in too, whatever is ticked')

  const ticked = page.locator('.orders-statuses-list .orders-status input[type=checkbox]:checked')
  await expect(ticked, 'control: two statuses are ticked').toHaveCount(2)
  await ticked.first().uncheck()
  await ticked.first().uncheck()
  await expect(head, 'control: nothing is ticked').toContainText('Taking 0 of 370')
  await expect(head, 'with nothing ticked no held order is claimed to come in').not.toContainText('comes in too')
  await expect(head, 'it says what the press will do').toContainText(/nothing is fetched/i)

  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()
  await expect(page.getByText('Nothing to fetch').first(), 'control: the press is answered').toBeVisible()
  const sent = wire.filter((one) => one.path.endsWith('/orders/fetch') && (one.body as { preview?: boolean }).preview !== true)
  expect(sent, 'and the press fetches nothing').toEqual([])
})

/** Whether `label` is drawn in ink on `button`: present, sized, and in a color that is not clear. */
async function inked(button: Locator, label: string): Promise<boolean> {
  return button.evaluate((el, words) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const host = node.parentElement
      if (host === null || !(node.textContent ?? '').includes(words)) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const style = getComputedStyle(host)
      const clear = style.color === 'transparent' || /(rgba\(.*,|\/)\s*0\)$/.test(style.color)
      return range.getBoundingClientRect().width > 1 && style.visibility === 'visible' && style.opacity !== '0' && !clear
    }
    return false
  }, label)
}

test('both fetch buttons keep their words while a fetch runs and while it waits for its next batch', async ({ page }) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await open(page, { allStatuses: fetchAnswer({ orders: [NEW_ORDER], detailed: 1, remaining: 4, unread: UNANSWERED }) })
  await page.route(/\/orders\/fetch$/, async (route) => {
    await held
    await route.fallback()
  })
  await openStore(page)
  const words = ['Fetch from TCGplayer', 'Fetch two years']
  const buttons = words.map((name) => page.locator('.orders-paste').getByRole('button', { name }))
  const read = async () => {
    await settleMotion(page)
    return Promise.all(buttons.map((button, at) => inked(button, words[at]!)))
  }
  expect(await read(), 'control: both read at rest').toEqual([true, true])
  await buttons[0]!.click()
  await expect(buttons[1]!, 'control: the fetch is running').toBeDisabled()
  expect(await read(), 'the words stay while the fetch runs').toEqual([true, true])
  release()
  await expect(page.locator('.orders-receipt-continuing'), 'control: the next batch is waiting').toBeVisible()
  await expect(buttons[1]!).toBeDisabled()
  expect(await read(), 'the words stay while the next batch waits').toEqual([true, true])
})

/* ------------------------------------------------------------------------------------- 12
 *
 * D91: THE STATUS REQUIREMENT IS ANSWERED BY A TICK, AND THE TICK IS THIS DEVICE'S.
 *
 * Case 9 above pins the unchosen press — every status the preview answered, handed straight
 * back — and that is the behaviour an operator who never opens the picker keeps. What follows
 * is the other half: a device that HAS chosen, and the three things that go wrong quietly if
 * the narrowing is written the obvious way.
 *
 * THE TICK IS SEEDED THROUGH `localStorage` RATHER THAN CLICKED, on purpose. What is under test
 * is the press, and a case that ticked its way there would fail for a layout reason on the day
 * somebody moves the panel. The clicking half is the last case here.
 */

const FILTER_KEY = 'banchi.orders.fetch-filter'

/** A device that has already ticked. `statuses` is written exactly as the wire spelled them —
 *  D91's comparison is verbatim, and a case that folded them would be testing a fold that must
 *  never exist. */
async function remember(page: Page, statuses: string[] | null, skipKnown = false): Promise<void> {
  /* `asked: true` on every one of these: what they are about is the press a SETTLED device
     makes. The unsettled one is its own case at the end of this file, and the whole point of
     that flag is that these two are different presses. */
  await page.addInitScript(
    ([key, value]) => {
      try {
        /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE VERY KEY UNDER TEST, in
           the one file whose subject it is. The rule bans the STORE so that a new device-local
           key lands in `app/src/deviceMemory.ts` in front of a reviewer, and this one did — see
           D91. Asserting how that key behaves means writing it, and a spec that reached it
           through the UI instead would be testing the panel's layout on the way past. One of
           a handful of `localStorage` calls in `app/tests`: `wide.spec.ts:withRail` seeds the
           shell's rail state before first paint (D123), and `inventory.spec.ts` seeds the
           walk's hide-sold chip and its box recency (D132). It said "the only" until
           2026-09-07 and "TWO" until 2026-09-10. */
        window.localStorage.setItem(key, value)
      } catch {
        /* a browser refusing storage reads as never chosen, which is the other case */
      }
    },
    [FILTER_KEY, JSON.stringify({ statuses, skipKnown, asked: true })] as [string, string],
  )
}

test('a remembered tick narrows the fetch, and the statuses go out as the wire spelled them', async ({
  page,
}) => {
  await remember(page, ['Cancelled', 'Ready to Ship'], true)
  const wire = await open(page)

  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(2)
  const asked = wire.filter((one) => one.path.endsWith('/orders/fetch'))
  expect((asked[0]?.body as { preview?: boolean }).preview).toBe(true)

  /* NARROWED, AND IN THE WINDOW'S OWN ORDER rather than the tick list's — the send is built by
     walking what the preview answered, which is the only thing that can be true about a window.
     `Shipped` is the window's largest status and is absent here, which is the whole point. */
  const sent = asked[1]?.body as { statuses?: string[]; skip_known?: boolean }
  expect(sent.statuses).toEqual(['Cancelled', 'Ready to Ship'])
  /* AND THE SECOND TOGGLE REACHES THE WIRE. `skip_known` has been on this route since D91 and
     nothing had ever sent it — a route no screen reached, which CLAUDE.md calls unfinished. */
  expect(sent.skip_known).toBe(true)
})

/* ------------------------------------------------------------------------------------- 13 */

test('a ticked status this window holds none of is named on screen, and is not sent', async ({ page }) => {
  /* `Awaiting Shipment` is not in the preview's three. The fetch cannot ask for it — a status no
     order carries matches nothing — so what is under test is that it is REPORTED rather than
     dropped on the floor, which is the same defect this entry exists to fix one register down. */
  await remember(page, ['Ready to Ship', 'Awaiting Shipment'])
  const wire = await open(page)

  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(2)
  const sent = wire.filter((one) => one.path.endsWith('/orders/fetch'))[1]?.body as { statuses?: string[] }
  expect(sent.statuses).toEqual(['Ready to Ship'])

  await expect(page.locator('.orders-receipt-absent')).toContainText('Awaiting Shipment')

  /* BOTH FIGURES, BECAUSE ONE OF THEM ALONE IS THE LIE. `matched` was drawn as "in the window"
     until D91, which is true only while a press takes the whole window; the preview's `total` is
     the denominator now and the filtered figure is a second clause beside it. */
  await expect(page.locator('.orders-receipt')).toContainText('370 in the window')
  await expect(page.locator('.orders-receipt')).toContainText('2 matched your statuses')
})

/* ------------------------------------------------------------------------------------- 14 */

test('every status ticked off refuses the press here, rather than letting the wire refuse it', async ({
  page,
}) => {
  /* An empty list is a real state and it is NOT the unchosen one. The wire answers it
     `statuses_required`, which is a true sentence about a body and a useless one about a choice
     somebody made on this screen — so the screen says what it is and points at the control. */
  await remember(page, [])
  const wire = await open(page)

  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  await expect(page.locator('.orders-paste-note')).toContainText('Nothing to fetch')
  /* THE PREVIEW HAPPENED AND THE FETCH DID NOT. One free call, no detail call, nothing ingested. */
  const asked = wire.filter((one) => one.path.endsWith('/orders/fetch'))
  expect(asked).toHaveLength(1)
  expect((asked[0]?.body as { preview?: boolean }).preview).toBe(true)
  expect(wire.filter((one) => one.path.endsWith('/orders/ingest'))).toHaveLength(0)
})

/* ------------------------------------------------------------------------------------- 15 */

test('the picker is built from the preview alone, and unticking one narrows the next press', async ({
  page,
}) => {
  await remember(page, null)
  const wire = await open(page)
  await openStore(page)

  /* UNCHOSEN SAYS SO. A device that has never opened this panel fetches everything, and the
     control names that rather than a count it would have to spend a call to know. */
  const control = page.locator('.orders-paste').getByRole('button', { name: /statuses/i })
  await expect(control).toHaveText(/All statuses/)
  await control.click()

  /* THREE ROWS AND NOT ONE MORE. Every string on this panel came off the preview; there is no
     status vocabulary anywhere in `app/`, and a row this test did not put on the wire would be
     one somebody coded here. */
  const rows = page.locator('.orders-statuses-list .orders-status')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Shipped')
  await expect(rows.nth(1)).toContainText('Cancelled')
  await expect(rows.nth(2)).toContainText('Ready to Ship')

  /* THE FIRST UNTICK MATERIALISES THE LIST OUT OF THIS WINDOW — there is nowhere else strings
     could come from — and the two figures move together. */
  await rows.nth(0).locator('input[type=checkbox]').uncheck()
  await expect(page.locator('.orders-statuses-head')).toContainText('Taking 90 of 370')
  await expect(control).toHaveText(/2 of 3 statuses/)

  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()
  /* THREE CALLS, NOT TWO, AND THAT IS THE PANEL PAYING ITS OWN WAY. Opening the picker counts the
     window once so the rows can be drawn; the press counts it again, because the send is built on
     the window as it stands at the moment of the press and never on what a panel saw earlier.
     Both are the free body — `writes_nothing: true`, no detail call — and the last of the three is
     the only one that details anything. */
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(3)
  const calls = wire.filter((one) => one.path.endsWith('/orders/fetch'))
  expect(calls.slice(0, 2).every((one) => (one.body as { preview?: boolean }).preview === true)).toBe(true)
  const sent = calls[2]?.body as { statuses?: string[] }
  expect(sent.statuses).toEqual(['Cancelled', 'Ready to Ship'])
})

/* ------------------------------------------------------------------------------------- 16
 *
 * THE UNASKED DEVICE NEVER STOPS (D91, `D193`). A one-time full history, then an
 * all-statuses append forever after, makes the picker's own ask moot for the ORDINARY press: an unasked
 * device gets exactly the same all-statuses, skip-known fetch an asked one gets, and the picker
 * is reached only by choice, from its own "Only these statuses…" control. */

test('an unasked device is never shown the picker on the ordinary press', async ({ page }) => {
  const wire = await open(page, {
    allStatuses: { orders: [], matched: 0, skipped_known: 0, detailed: 0, remaining: 0, names: [] },
  })
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()

  /* NO PANEL, NO PREVIEW. The picker is reached only by choosing to narrow, never by pressing
     the ordinary Fetch. */
  await expect(page.locator('.orders-statuses-ask')).toHaveCount(0)
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(1)
  const sent = wire.find((one) => one.path.endsWith('/orders/fetch'))?.body as { preview?: boolean; all_statuses?: boolean }
  expect(sent.preview).toBeUndefined()
  expect(sent.all_statuses).toBe(true)
})

/* ------------------------------------------------------------------------------------- 17 */

test('the narrowing picker opens from its own control, and the ask is shown once', async ({ page }) => {
  const wire = await open(page)
  await openStore(page)

  /* THE PICKER'S OWN CONTROL — separate from either fetch button. */
  const control = page.locator('.orders-paste').getByRole('button', { name: /statuses/i })
  await control.click()

  await expect(page.locator('.orders-statuses-ask')).toContainText('Which of these are worth fetching?')
  await expect(page.locator('.orders-statuses-list .orders-status')).toHaveCount(3)
  /* OPENING IT DID NOT FETCH ANYTHING — it is `previewOrders`, the free, write-nothing call. */
  expect(wire.filter((one) => one.path.endsWith('/orders/ingest'))).toHaveLength(0)

  /* THE ANSWER IS THE PRESS. Nothing was unticked, so `filter.statuses` is still `null` — the
     confirm only records that this device has been SHOWN the list (`asked: true`) — and the
     ordinary all-statuses press underneath fires exactly as it would have without ever opening
     the picker. */
  await page.locator('.orders-statuses-confirm').getByRole('button', { name: /Fetch these 370 orders/ }).click()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(2)
  const sent = wire.filter((one) => one.path.endsWith('/orders/fetch'))[1]?.body as { all_statuses?: boolean }
  expect(sent.all_statuses).toBe(true)
  /* AND THE NEXT ORDINARY PRESS DOES NOT REOPEN THE ASK — answering settles the device. */
  await expect(page.locator('.orders-statuses-ask')).toHaveCount(0)
})

/* ------------------------------------------------------------------------------------- 18 */

test('a tick IS an answer, so unticking one settles the device without pressing the confirm', async ({
  page,
}) => {
  /* The confirm exists for the person whose answer is "all of them". Somebody who reads the list
     and unticks a status has already done the thing the ask is for, and being asked again next
     time would be the recurring step that was ruled out. */
  const wire = await open(page)
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: /statuses/i }).click()
  await expect(page.locator('.orders-statuses-ask')).toBeVisible()

  await page.locator('.orders-statuses-list .orders-status').first().locator('input[type=checkbox]').uncheck()
  /* The ask and its confirm are gone the moment the tick lands; the panel is a setting now. */
  await expect(page.locator('.orders-statuses-ask')).toHaveCount(0)
  await expect(page.locator('.orders-statuses-confirm')).toHaveCount(0)

  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/fetch')).length).toBe(3)
  const sent = wire.filter((one) => one.path.endsWith('/orders/fetch'))[2]?.body as { statuses?: string[] }
  expect(sent.statuses).toEqual(['Cancelled', 'Ready to Ship'])
})

/* ------------------------------------------------------------------------------------- 19
 *
 * GROUPED BY BUYER, NOT BY ORDER NUMBER (`D193`). The index pane and the
 * detail panel both key on the buyer now, and a buyer with more than one open order carries two
 * signals of that fact: the `N orders` pill in the index, and a chip per order in the detail
 * header. `buildWalk` is called with the UNION of the buyer's open orders, so a merged walk
 * shows rows from both. */

const SECOND_ORDER = 'B58DDD-24C44'
const secondOrderKey = `TCGplayer:${SECOND_ORDER}`

test('the index lists buyers, and a two-order buyer carries the N-orders pill and the aggregated triad', async ({
  page,
}) => {
  const secondLine = () =>
    line({
      order: SECOND_ORDER,
      order_key: secondOrderKey,
      sku: '9197754',
      picks: [pick({ index: 30, capture_id: 'cap-second', card_name: 'Sunrise', card_number: '030' })],
      line: { ...line().line, sku: '9197754', name: 'Sunrise', number: '030' },
    })
  const both = payloadOf(
    [order(), order({ key: secondOrderKey, number: SECOND_ORDER })],
    [
      { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
      { key: secondOrderKey, number: SECOND_ORDER, complete: false, outstanding: 1, lines: [secondLine()] },
    ],
  )
  await open(page, { orders: both })

  /* ONE ROW FOR THE BUYER, NOT TWO — both orders carry the default fixture buyer. */
  const rows = page.locator('.orders-index-row')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Ada Lovelace')
  await expect(rows.first().locator('.orders-index-count')).toContainText('2 orders')

  await expect(rows.first()).toBeVisible()
  await rows.first().click()

  /* THE ORDER PANEL READS "2 ORDERS" AND AGGREGATES OWED/SOLD ACROSS BOTH (§13; RE-AIMED off
     the deleted `BuyerDetail`'s two order chips — one order-detail header is gone with it, see
     the banner deep in this file for the claims that replace it). */
  await expect(page.locator('.orders-panel-order')).toHaveText('2 orders')
  const stats = page.locator('.orders-panel-figures .bn-stat')
  await expect(stats.nth(0).locator('.bn-stat-value')).toHaveText('2')
})

test('an open order under Ready in the row draws its status LABEL, never the order id', async ({ page }) => {
  /* DEFECT 1: `BuyerRow`'s per-order pill (drawn only for a non-ready order) read
     `order.number` where `OrderPanel`'s own identical pill reads `pill.label`. A short line
     makes the second order draw its pill — before the fix this pill's text was the id
     `SECOND_ORDER`, not "Short". */
  const secondLine = () =>
    line({
      order: SECOND_ORDER,
      order_key: secondOrderKey,
      sku: '9197754',
      reason: 'short',
      picks: [pick({ index: 30, capture_id: 'cap-second', card_name: 'Sunrise', card_number: '030' })],
      line: { ...line().line, sku: '9197754', name: 'Sunrise', number: '030' },
    })
  const both = payloadOf(
    [order(), order({ key: secondOrderKey, number: SECOND_ORDER })],
    [
      { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
      { key: secondOrderKey, number: SECOND_ORDER, complete: false, outstanding: 1, lines: [secondLine()] },
    ],
  )
  await open(page, { orders: both })

  const row = page.locator('.orders-index-row').first()
  /* Nothing is picked for this buyer, so no word here says a part is. */
  await expect(page.locator('.orders-panel-facts .bn-pill'), 'the buyer is short, and nothing is picked').not.toHaveText(/Ready|Done|Partly picked/i)
  await expect(row).not.toContainText(SECOND_ORDER)
})

test('a nameless order groups on its own, as "Buyer on Order" and the tail of its id, never the full id (UX-268)', async ({ page }) => {
  const nameless = order({ buyer: null })
  await open(page, { orders: payloadOf([nameless], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]) })

  /* The fixture's id ends `006AC` (`routeFixtures.ts:order`). The label is words, in the UI face,
     so it never reads as an order id. */
  const row = page.locator('.orders-index-row').first()
  await expect(row.locator('.orders-index-number')).toHaveText('Buyer on Order …006AC')
  await expect(row).not.toContainText(ORDER_NUMBER)
  const face = await row.locator('.orders-index-number').evaluate((el) => getComputedStyle(el).fontFamily)
  expect(face).not.toContain('JetBrains')
})

test('two unnamed buyers draw two different labels, neither the full id', async ({ page }) => {
  const firstNumber = 'AAAA1111-0000F4-00001'
  const secondNumber = 'BBBB2222-0000F4-00002'
  const first = order({ key: `TCGplayer:${firstNumber}`, number: firstNumber, buyer: null, placed_at: '2026-07-01T00:00:00+00:00' })
  const second = order({ key: `TCGplayer:${secondNumber}`, number: secondNumber, buyer: null, placed_at: '2026-07-15T00:00:00+00:00' })
  await open(page, {
    orders: payloadOf(
      [first, second],
      [
        { key: first.key, number: firstNumber, complete: false, outstanding: 1, lines: [line()] },
        { key: second.key, number: secondNumber, complete: false, outstanding: 1, lines: [line()] },
      ],
    ),
  })
  /* Oldest first at rest (D296), so the 07-01 order leads. */
  const names = page.locator('.orders-index-number')
  await expect(names).toHaveText(['Buyer on Order …00001', 'Buyer on Order …00002'])
})

/* THE TAIL OF A NAMELESS LABEL NEVER BREAKS (review, round 3). At 1440 "Buyer on order …00099"
 * broke between the ellipsis and the digits: the no-break space holds "order" to the ellipsis,
 * but a line may still break after the ellipsis. The tail is its own no-wrap span, on the row
 * and on the panel's title. The fixture narrows the rail's name column, so the break has room to
 * happen where the defect was seen. */
for (const [width, height] of [
  [1440, 900],
  [820, 900],
  [390, 844],
] as const) {
  test(`at ${width}, a nameless buyer's "Order …006AC" tail stays on one line`, async ({ page }) => {
    await setViewport(page, { width, height })
    const nameless = order({ buyer: null })
    await open(page, { orders: payloadOf([nameless], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]) })
    if (width === 390) await page.locator('.orders-buyerchip').click()
    const scope = width === 390 ? page.locator('.orders-buyers-sheet') : page.locator(VIEW)
    const name = scope.locator('.orders-index-number').first()
    await expect(name).toHaveText('Buyer on Order …006AC')
    /* Squeeze the name to the width of "Buyer on order …" alone: without the no-wrap span the
       digits drop to a line of their own. */
    await name.evaluate((el) => {
      ;(el as HTMLElement).style.display = 'inline-block'
      ;(el as HTMLElement).style.width = '9ch'
    })
    const tail = name.locator('.orders-label-tail')
    await expect(tail).toHaveText('Order …006AC')
    const lines = await tail.evaluate((el) => new Set([...el.getClientRects()].map((rect) => Math.round(rect.top))).size)
    expect(lines, 'the label broke inside "Order …006AC"').toBe(1)
  })
}

test('a buyer with two open orders walks both at once — one selection, one plan, both cards', async ({ page }) => {
  /* RE-AIMED off the deleted `BuyerDetail`'s own merged walk (`buildWalk`): selecting a buyer
     now starts the SAME union directly (`useOrderWalk`'s `walkedKeys`, §13), which is why this
     needs its own `stubWalkPlan` — the default fixture answers an empty plan otherwise. */
  const secondLine = () =>
    line({
      order: SECOND_ORDER,
      order_key: secondOrderKey,
      sku: '9197754',
      picks: [pick({ index: 30, capture_id: 'cap-second', card_name: 'Sunrise', card_number: '030' })],
      line: { ...line().line, sku: '9197754', name: 'Sunrise', number: '030' },
    })
  const both = payloadOf(
    [order(), order({ key: secondOrderKey, number: SECOND_ORDER })],
    [
      { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
      { key: secondOrderKey, number: SECOND_ORDER, complete: false, outstanding: 1, lines: [secondLine()] },
    ],
  )
  /* `open()`'s OWN `walkPlan`, not `stubWalkPlan` after it: the sole buyer selects itself on
     landing (§13) and the plan is fetched before a later stub can register — CI lost that race
     on 2026-09-20 (`.browse-list` never drew), the same race `open()`'s option exists for. */
  await open(page, {
    orders: both,
    walkPlan: walkPlanOf([
      walkPlanStop(),
      walkPlanStop({
        key: 'box/5/section/1',
        box: 5,
        box_name: 'Box Five',
        section: 1,
        order: 2,
        span: { start: 1, end: 10 },
        takes: [
          walkPlanTake({
            sku: '9197754',
            name: 'Sunrise',
            number_display: '030',
            for: [{ key: secondOrderKey, number: SECOND_ORDER, buyer: 'Ada Lovelace', owed: 1 }],
            copies: [walkPlanCopy({ box: 5, index: 30, slot: 1, card: 1, capture_id: 'cap-second', label: 'Box 5, Section 1, Card 1' })],
          }),
        ],
      }),
    ]),
  })
  await page.locator('.orders-index-row').first().click()

  /* BOTH CARDS ARE IN ONE WALK LIST — the plan built from the union of the buyer's open
     orders, not from either order alone. */
  await expect(page.locator('.orders-walk-list')).toContainText('Volcanion')
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')

  /* AND EACH ORDER'S OWN STAND-DOWN/CLOSE-LINE/DECLARE-KIND/HAND-FILL STAYS REACHABLE — behind
     `Manage` now, not a "By order" fold (deleted with `BuyerDetail`). */
  await openManage(page, 'overview')
  await expect(page.locator('.orders-manage-orders')).toContainText(ORDER_NUMBER)
  await expect(page.locator('.orders-manage-orders')).toContainText(SECOND_ORDER)
})

test('selecting a two-order buyer sends exactly one batched POST /orders/picks, never one per key', async ({ page }) => {
  /* THE REGRESSION THIS CATCHES: `detail` (React state) does not settle inside one render
   *  pass, so a dedupe check reading only `detail` sees the SAME empty map across every
   *  render that happens before the first fetch resolves and fires a fresh identical POST
   *  each time. Measured against the seeded server on :8265 (2026-09-17): a fresh load with
   *  a four-order buyer selected by default sent SEVEN identical calls before the fix
   *  (`pendingPicks`, a ref marked synchronously before the fetch's own `await`); one after.
   *  This fixture's buyer holds two orders, which is enough to prove the batching — both
   *  keys travel in ONE call, never two single-key ones. RE-AIMED to wait on the order
   *  panel's own short figure settling (fed by `answers`, the same map `/orders/picks`
   *  answers into) rather than the deleted merged walk. */
  const secondLine = () =>
    line({
      order: SECOND_ORDER,
      order_key: secondOrderKey,
      sku: '9197754',
      reason: 'short',
      picks: [pick({ index: 30, capture_id: 'cap-second', card_name: 'Sunrise', card_number: '030' })],
      line: { ...line().line, sku: '9197754', name: 'Sunrise', number: '030' },
    })
  const both = payloadOf(
    [order(), order({ key: secondOrderKey, number: SECOND_ORDER })],
    [
      { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
      { key: secondOrderKey, number: SECOND_ORDER, complete: false, outstanding: 1, lines: [secondLine()] },
    ],
  )
  const wire = await open(page, { orders: both })
  await page.locator('.orders-index-row').first().click()

  /* Wait for the first answer, then give a second call the time it would need to be sent. */
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/picks')).length).toBe(1)
  await page.waitForTimeout(400) // keep: asserts no second picks call is sent

  const picksCalls = wire.filter((one) => one.path.endsWith('/orders/picks'))
  expect(picksCalls).toHaveLength(1)
  expect(new Set((picksCalls[0]?.body as { keys: string[] }).keys)).toEqual(
    new Set([`TCGplayer:${ORDER_NUMBER}`, secondOrderKey]),
  )
})


test('a picks answer that leaves a key out is not asked for again (the 4,934-request loop)', async ({ page }) => {
  /* THE DEFECT: `fetchMissingPicks` re-asked every key not in `detail`. An answer that left a
     key out still replaced `detail`, which re-ran the effect, which asked again: 4,934 requests
     in 10 s. A key is asked once per `payload`, answered or not. */
  const wire = await open(page)
  await page.route(/\/orders\/picks$/, async (route) => {
    wire.push({ method: 'POST', path: '/orders/picks', body: route.request().postDataJSON() })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orders: [] }) })
  })
  await page.locator('.orders-index-row').first().click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/picks')).length).toBeGreaterThan(0)
  /* A window long enough for the loop to have sent hundreds. */
  await page.waitForTimeout(1000) // keep: asserts the picks loop sends at most two calls
  expect(wire.filter((one) => one.path.endsWith('/orders/picks')).length).toBeLessThanOrEqual(2)
})

test('?order= resolves an old link to the buyer group that holds it', async ({ page }) => {
  const secondLine = () =>
    line({ order: SECOND_ORDER, order_key: secondOrderKey, sku: '9197754', picks: [pick({ index: 30, capture_id: 'cap-second' })] })
  const both = payloadOf(
    [order({ buyer: 'Ada Lovelace' }), order({ key: secondOrderKey, number: SECOND_ORDER, buyer: 'Someone Else' })],
    [
      { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
      { key: secondOrderKey, number: SECOND_ORDER, complete: false, outstanding: 1, lines: [secondLine()] },
    ],
  )
  const wire: Wire[] = []
  await page.route(/\/inventory\/copies$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"cards": {}}' })
  })
  await page.route(/\/orders$/, async (route) => {
    wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body: null })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(both) })
  })
  /* THE BUYER OPENED BY THE LINK FETCHES ITS REAL PICKS — `open()`'s own default stub, laid
   *  out by hand here because this case does not call `open()`. */
  await page.route(/\/orders\/picks$/, async (route) => {
    const body = route.request().postDataJSON() as { keys?: string[] }
    const wanted = new Set(body.keys ?? [])
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ orders: both.resolution.orders.filter((one) => wanted.has(one.key)) }),
    })
  })
  /* THE WALK'S OWN READ, ALSO HAND-LAID because this case does not call `open()` (see that
   *  helper's own comment on `options.walkPlan`): resolving `?order=` selects a buyer the same
   *  as a click does, and selecting a buyer starts their walk at once (§13) — an unstubbed
   *  `POST /orders/walk-plan` would otherwise reach the real capture server and trip
   *  `sealEveryTest`'s refusal. Empty is enough; this case is about which buyer resolves, not
   *  the walk itself. */
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walkPlanOf([])) })
  })
  /* THE BOX REGISTRY, ALSO HAND-LAID (lane A3): the pick pane's own `getBoxes()` read, same
   *  reason as the routes above — this case does not call `open()`. */
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [], facet_cells: [] }) })
  })
  await page.goto(`${VIEW_ROUTE}?order=${encodeURIComponent(secondOrderKey)}`)
  await expect(page.locator(VIEW)).toBeVisible()

  /* THE SECOND BUYER'S GROUP IS SELECTED, resolved through the order key the old link named —
   *  RE-AIMED off the deleted `BuyerDetail`'s own `.orders-buyer-detail` onto the order panel's
   *  own buyer name heading, `OrderPanel`'s `.orders-panel-name` (§13, the pane `#/inventory`
   *  already draws for a box). */
  await expect(page.locator('.orders-panel-name')).toContainText('Someone Else')
})

test('under Done, every done buyer is listed open, however long ago it closed (UX-235)', async ({ page }) => {
  const stale = order({
    buyer: 'Grace Hopper',
    open: false,
    recorded: 1,
    placed_at: '2020-01-01T00:00:00+00:00',
    progress: [{ sku: SKU, wanted: 1, recorded: 1, outstanding: 0, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null }],
  })
  await open(page, { orders: payloadOf([order(), stale], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]) })

  await pickFacet(page, 'Show', /^Open/) // re-pointed: Open is picked at rest, so Done alone needs it cleared
  await pickFacet(page, 'Show', /^Done/)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Grace Hopper')
  /* The panel names the buyer the list shows, and counts what was sold. */
  await expect(page.locator('.orders-panel-name')).toContainText('Grace Hopper')
  await expect(page.locator('.orders-index-row')).toContainText('1 sold')
})

/* ------------------------------------------------------------------------------------- 20
 *
 * SORT AND FILTER (`D296`). A buyer whose every owed copy is in the boxes leads, oldest order
 * first at rest, everything else stays reachable behind the status select — an ORDERING and
 * never a hiding.
 *
 * THREE BUYERS, ONE FIXTURE. Alice (every copy in the boxes, the NEWEST order), Bob (short, a
 * status this file never hardcodes, the oldest), Carol (a never-seen SKU, in the middle).
 * Default order is therefore Alice, Bob, Carol: the ready buyer leads although her order is the
 * newest, then the rest oldest first. Carol's own line answers `sku_unseen`, which is what "Hide
 * never-seen SKUs" narrows on.
 */

function seededOrder(seed: {
  number: string
  buyer: string
  status: string
  placedAt: string
  reason: ResolvedLine['reason']
  /* The card, where two orders want the same one. */
  sku?: string
}): { row: OrderRow; resolved: ResolvedOrder } {
  const key = `TCGplayer:${seed.number}`
  const sku = seed.sku ?? `SKU-${seed.number}`
  const theLine = line({
    order: seed.number,
    order_key: key,
    sku,
    reason: seed.reason,
    /* A non-`resolved` reason means the resolver could not offer this line, which the real
     * wire always states as `outstanding > 0` — `outstanding: 0` is the factory's `resolved`
     * default (`routeFixtures.ts`), so a reason override without this one reads as a resolved
     * line under a false label. `lookWords`/`verdictOf` read `outstanding`, not `owed`. */
    outstanding: seed.reason === 'resolved' ? 0 : 1,
    fulfilled: seed.reason === 'resolved' ? 1 : 0,
    picks: seed.reason === 'resolved' ? [pick({ capture_id: `cap-${seed.number}`, card_name: seed.buyer })] : [],
    line: { ...line().line, sku },
  })
  const row = order({
    key,
    number: seed.number,
    buyer: seed.buyer,
    status: seed.status,
    placed_at: seed.placedAt,
    lines: [theLine.line],
    progress: [
      {
        sku,
        wanted: 1,
        recorded: 0,
        outstanding: 1,
        over: 0,
        copies: [],
        at: null,
        by_hand: 0,
        reason: null,
        declared_kind: null,
        closed_at: null,
        closed_reason: null,
      },
    ],
  })
  const resolved: ResolvedOrder = { key, number: seed.number, complete: false, outstanding: 1, lines: [theLine] }
  return { row, resolved }
}

const ALICE = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-25T00:00:00+00:00', reason: 'resolved' })
const BOB = seededOrder({ number: 'B0002', buyer: 'Bob', status: 'Zorbo Pending', placedAt: '2026-08-15T00:00:00+00:00', reason: 'short' })
const CAROL = seededOrder({ number: 'C0003', buyer: 'Carol', status: 'Ready to Ship', placedAt: '2026-08-20T00:00:00+00:00', reason: 'sku_unseen' })

function threeBuyerPayload(): OrdersPayload {
  return payloadOf([ALICE.row, BOB.row, CAROL.row], [ALICE.resolved, BOB.resolved, CAROL.resolved])
}

/** Buyer names in the index pane, top to bottom. */
async function buyerOrder(page: Page): Promise<string[]> {
  return page.locator('.orders-index-row').allTextContents().then((rows) =>
    rows.map((text) => (text.includes('Alice') ? 'Alice' : text.includes('Bob') ? 'Bob' : text.includes('Carol') ? 'Carol' : text)),
  )
}

test('no row is unreachable at the default: every buyer is reachable with no control touched', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  await expect(page.locator('main.orders')).toContainText('Alice')
  await expect(page.locator('main.orders')).toContainText('Bob')
  await expect(page.locator('main.orders')).toContainText('Carol')
})

test('the default ordering puts a buyer whose copies are all in the boxes first, then the oldest order', async ({ page }) => {
  /* Dee has the two oldest orders, over one card with one copy: each line can be filled, and not both (D212). */
  const dee = ['D0001', 'D0002'].map((number, at) => {
    return seededOrder({ number, buyer: 'Dee', status: 'Ready to Ship', placedAt: `2026-08-0${at + 1}T00:00:00+00:00`, reason: 'resolved', sku: 'SKU-SHARED' })
  })
  const three = threeBuyerPayload()
  await open(page, { orders: payloadOf([...three.orders, ...dee.map((one) => one.row)], [...three.resolution.orders, ...dee.map((one) => one.resolved)]) })
  await expect(page.locator('.orders-index-row')).toHaveCount(4)
  await expect.soft(page.locator('.orders-index-number'), 'a buyer one copy short over two orders does not lead as ready').toHaveText(['Alice', 'Dee', 'Bob', 'Carol'], { timeout: 2000 })
  await page.locator('.orders-index-row', { hasText: 'Dee' }).click()
  await expect(page.locator('.orders-panel-name'), 'control: the panel is Dee\u2019s').toHaveText('Dee')
  await expect(page.locator('.orders-panel-facts .bn-pill'), 'her pill does not say Ready, nor that a part is picked').not.toHaveText(/Ready|Done|Partly picked/i)
})

/* THE OLDEST ORDER IS THE BUYER'S EARLIEST OPEN ONE (D296): who has waited longest. Ann holds an
 * Aug 1 and an Aug 30 order, Ben one Aug 15 order, both ready. Read by her newest order, Ann would
 * come second. */
test('at rest a buyer with two open orders sorts by the earlier one', async ({ page }) => {
  const annOld = seededOrder({ number: 'N0001', buyer: 'Ann', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const annNew = seededOrder({ number: 'N0002', buyer: 'Ann', status: 'Ready to Ship', placedAt: '2026-08-30T00:00:00+00:00', reason: 'resolved' })
  const ben = seededOrder({ number: 'N0003', buyer: 'Ben', status: 'Ready to Ship', placedAt: '2026-08-15T00:00:00+00:00', reason: 'resolved' })
  await open(page, { orders: payloadOf([annOld.row, annNew.row, ben.row], [annOld.resolved, annNew.resolved, ben.resolved]) })
  await expect(page.locator('.orders-index-row')).toHaveCount(2)
  await expect(page.locator('.orders-index-number')).toHaveText(['Ann', 'Ben'])
})

/** Enough buyers that `.orders-index` must scroll inside `.browse-boxes`'s own 264px band
 *  (`BoxBrowse.css`) rather than draw every row flat — the shape Task 2's own case needs. */
function manyBuyerPayload(n: number): OrdersPayload {
  const rows = Array.from({ length: n }, (_, i) => {
    const num = `BUYER-${String(i).padStart(3, '0')}`
    return order({
      key: `TCGplayer:${num}`,
      number: num,
      buyer: `Buyer ${i}`,
      lines: [line({ order: num, order_key: `TCGplayer:${num}` }).line],
    })
  })
  const resolved = rows.map((one) => ({
    key: one.key,
    number: one.number,
    complete: false,
    outstanding: 1,
    lines: [line({ order: one.number, order_key: one.key })],
  }))
  return payloadOf(rows, resolved)
}

/* ONE SCROLL FOR THE PAGE (UX-201). The buyer list used to be a 216px window with its own
 * scroll, over a 96px walk with another: a wheel moved a different thing per pixel. Now no
 * column scrolls on its own, and no keyboard hint is drawn over the rows (UX-231). */
test('the buyer list is not a scroll box of its own, and no hint sits on its rows', async ({ page }) => {
  await open(page, { orders: manyBuyerPayload(20) })
  await expect(page.locator('.orders-index-row')).toHaveCount(20)
  const list = page.locator('.orders-index').first()
  const { scroll, client, overflow } = await list.evaluate((el) => ({
    scroll: el.scrollHeight,
    client: el.clientHeight,
    overflow: getComputedStyle(el).overflowY,
  }))
  expect(overflow).toBe('visible')
  expect(client, 'the list is capped to a window').toBeGreaterThan(20 * 38)
  void scroll
  await expect(page.locator(VIEW)).not.toContainText('step through buyers')
})

/* THE LIST AND THE WALK ARE ON THE PAGE AT 1440, 820 AND 720 (UX-169, UX-194) — LAYOUT R
 * (D304, Q1), then Inventory's own skeleton at every width (section 18, design pass C), then the owner's
 * ruling that the WALK sits above the buyer list: a two-column desk at 1440 and the same skeleton at 820
 * and 720, with the walk over the buyers in the rail column and the card pane beside that column. */
for (const [width, height] of [
  [1440, 900],
  [820, 1180],
  [720, 900],
] as const) {
  test(`at ${width}, the walk sits above the buyer list, beside the card`, async ({ page }) => {
    await setViewport(page, { width, height })
    await open(page, { orders: threeBuyerPayload() })
    const buyers = await page.locator('.orders-buyers').boundingBox()
    const walk = await page.locator('.orders-walk').boundingBox()
    const card = await page.locator('.orders-cardcol').boundingBox()
    if (buyers === null || walk === null || card === null) throw new Error('the buyer list, the walk or the card did not lay out')
    expect(walk.x, 'the walk stays in the buyer rail column, not beside it').toBeLessThan(buyers.x + buyers.width)
    expect(buyers.y, 'the buyer list sits under the walk').toBeGreaterThan(walk.y + walk.height - 1)
    expect(card.x, 'the card sits beside the rail column').toBeGreaterThan(buyers.x + buyers.width - 1)
    await expect(page.locator('.orders-buyerchip')).toBeHidden()
  })
}

/* ON A PHONE THE BUYER LIST IS A SHEET, and the line that opens it says who, how many and what is
 * next (UX-194). */
test('at 390, the buyer picker is reachable through the chip and its bottom sheet', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page, { orders: threeBuyerPayload() })

  await expect(page.locator('.orders-buyers')).toBeHidden()
  const chip = page.locator('.orders-buyerchip')
  await expect(chip).toBeVisible()
  await expect(chip).toContainText('to pick')
  await expect(page.locator('.orders-buyers-sheet')).toHaveCount(0)

  await chip.click()
  const sheet = page.locator('.orders-buyers-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('.orders-index-row')).toHaveCount(3)

  await sheet.locator('.orders-index-row', { hasText: 'Bob' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.locator('.orders-buyerchip-text')).toContainText('Bob')
})

/* THE BUYER SHEET'S OVERLAY CONTRACT (inventory-r2's case, carried at the PR 2 integration).
 * The orders lane made this sheet the kit's own `Sheet` and its trigger `.orders-buyerchip`, so
 * the case now presses that chip. The contract it asserts is unchanged: the focus stays inside,
 * Escape closes, and focus returns to the chip that opened it. */
test('the buyer sheet traps focus, closes on Escape, and gives focus back to the chip', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page, { orders: threeBuyerPayload() })

  const chip = page.locator('.orders-buyerchip')
  await chip.focus()
  await chip.press('Enter')
  const sheet = page.locator('[data-bn-overlay].orders-buyers-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute('aria-modal', 'true')
  await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true)

  for (let i = 0; i < 6; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab')
    const inside = await sheet.evaluate((el) => el.contains(document.activeElement))
    expect(inside, `Tab ${i + 1} left the sheet`).toBe(true)
  }

  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(chip).toBeFocused()
})

/* AT 390 THE WALK IS ON THE PAGE, under the card, never only inside a sheet. Ticking a second buyer
 * from the sheet widens the walk the page draws. */
test('at 390, the walk rows are on the page, and a tick from the sheet widens them', async ({ page }) => {
  await setViewport(page, { width: 390, height: 900 })
  await open(page, { orders: secondBuyerPayload().payload })
  await stubWalkPlan(page, bothPlan())

  await page.locator('.orders-buyerchip').click()
  await page
    .locator('.orders-buyers-sheet .orders-index-item', { hasText: 'Nora Second' })
    .locator('.orders-index-tick input')
    .check()
  await page.keyboard.press('Escape')

  const walk = page.locator(`${VIEW} .orders-walk`)
  await expect(walk.locator('.orders-walk-press')).toHaveCount(2)
  await expect(walk).toContainText('Volcanion')
  await expect(walk).toContainText('Sunrise')
})

/* ONE CONTROL THAT SAYS WHAT IT DOES (UX-232), with the same verb the checkboxes carry.
 * PRESSED, IT NAMES THE UNDO (review finding 4): "Walk one buyer" read as a different
 * control, not this same toggle's own off state — fixed to "Stop walking all". */
test('"Start Walk" ticks every row, and "Stop" clears them', async ({ page }) => {
  /* Start Walk ticks only buyers with something to pick, so all three have a card on hand. */
  const inHand = (number: string, buyer: string) =>
    seededOrder({ number, buyer, status: 'Ready to Ship', placedAt: '2026-08-20T00:00:00+00:00', reason: 'resolved' })
  const three = [ALICE, inHand('B0002', 'Bob'), inHand('C0003', 'Carol')]
  await open(page, { orders: payloadOf(three.map((one) => one.row), three.map((one) => one.resolved)) })
  // ux-w2 B17: the walk control is a verb-led button, with its buyer count as a caption.
  const all = page.getByRole('button', { name: /^start walk/i })
  await expect(all).toBeVisible()
  await expect(page.locator('.orders-filterbar')).toContainText(/\b3\s+buyers?\b/i)
  await expect(page.getByRole('checkbox', { name: /^Walk / })).toHaveCount(3)
  await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(0)

  await all.click()
  await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(3)
  /* SEVERAL BUYERS: the head says so, never one buyer's name (UX-230). */
  await expect(page.locator('.orders-walk-title')).toHaveText('3 buyers')

  await page.getByRole('button', { name: /^stop\b/i }).click()
  await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(0)
})

test('the Status options are built from the payload, with buyer counts', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  await (await openFilters(page)).getByRole('button', { name: /^Status/ }).click()
  const list = page.getByRole('listbox', { name: 'Status' })
  await expect(list.getByRole('option', { name: /^Ready to Ship/ })).toContainText('2')
  await expect(list.getByRole('option', { name: /^Zorbo Pending/ })).toContainText('1')
})

test('each control narrows; they compose', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })

  /* STATUS ALONE. */
  await pickFacet(page, 'Status', /^Zorbo Pending/)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Bob')

  /* BACK TO ALL, THEN HIDE UNKNOWN CARDS: Carol's line names a card the store never saw. */
  const badge = page.locator(`${VIEW} .bn-filterbar-trigger .bn-icon-count`)
  const body = await openFilters(page)
  await body.getByRole('button', { name: 'Clear Status' }).click()
  await closeFilters(page)
  const badgeBefore = (await badge.count()) === 0 ? 0 : Number(await badge.textContent())
  await openFilters(page)
  await body.getByRole('button', { name: /^Hide unknown/ }).click()
  await closeFilters(page)
  await expect(page.locator('.orders-index-row')).toHaveCount(2)
  await expect(page.locator('.orders-buyers')).not.toContainText('Carol')
  /* A HIDE OFF REST, SWITCHED ON, IS NAMED AND BADGED: Hide unknown rests OFF, so on is a change. */
  await expect(page.locator(`${VIEW} .bn-filtercount`)).toContainText('Hide unknown')
  await expect(badge).toHaveText(String(badgeBefore + 1))

  /* COMPOSED: Ready to Ship AND hide-unknown leaves only Alice. */
  await pickFacet(page, 'Status', /^Ready to Ship/)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Alice')
})

for (const width of [1440, 820]) {
  test(`the rows of the Orders filter window line up, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    await open(page, { orders: threeBuyerPayload() })
    const trigger = page.locator(`${VIEW} .bn-filterbar-trigger`)
    const barHeight = await trigger.evaluate((el) => el.getBoundingClientRect().height)
    const body = await openFilters(page)
    await settleMotion(page)
    await expectFilterRowsLineUp(body, barHeight, 2)
  })
}

test('the filter bar clears the 40px thumb floor at phone width', async ({ page }) => {
  await setViewport(page, { width: 390, height: 900 })
  await open(page, { orders: threeBuyerPayload() })
  const trigger = page.locator(`${VIEW} .bn-filterbar-trigger`)
  await expect(trigger).toBeVisible()
  await settleMotion(page)
  expect((await trigger.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(40)
})

/* A SORT PRESS RE-SORTS AT ONCE (FLT-01, the owner's ruling, amending D296; UX-170). The ready
 * buyer still leads. */
test('the sort press re-orders the list at once, the ready buyer still leading, in one flat list', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  expect(await buyerOrder(page)).toEqual(['Alice', 'Bob', 'Carol'])
  await expect(page.locator('.orders-group-head')).toHaveCount(0)

  await (await openFilters(page)).getByRole('button', { name: /^Order: Oldest first/ }).click()
  await closeFilters(page)
  await expect.poll(() => buyerOrder(page)).toEqual(['Alice', 'Carol', 'Bob'])
})

/* THE VIEW LIVES IN THE URL (FLT-11, D285): a reload keeps it, and nothing about it
 * is written to the device. */
test('the filters, the search and the sort survive a reload through the URL', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })

  await pickFacet(page, 'Status', /^Ready to Ship/)
  await (await openFilters(page)).getByRole('button', { name: /^Order: Oldest first/ }).click()
  await closeFilters(page)
  await expect(page).toHaveURL(/status=Ready\+to\+Ship/)
  await expect(page).toHaveURL(/dir=desc/)

  await page.reload()
  await expect(page.locator(VIEW)).toBeVisible()
  await expect(page.locator('.orders-index-row')).toHaveCount(2)
  expect(await buyerOrder(page)).toEqual(['Alice', 'Carol'])
  await expect(page.locator(`${VIEW} .bn-filtercount`)).toContainText('Ready to Ship')
})

/* ---- FOUR MORE SORTS (`D296`, the owner's pick, 2026-09-25) -------------------------
 *
 * Dollar value, Card count, Buyer name, Fewest drawers to open. Three buyers, none Ready to
 * Ship (that bucket is already asserted above and stays orthogonal to every key here): Abel
 * owes 1 copy at $20 (one $20 card), Mona owes 3 at $1.67 each ($5.01), Zeta owes 2 at $25
 * each ($50) — three DIFFERENT orderings for value, cards and name, so a comparator that reads
 * the wrong field is caught rather than accidentally agreeing with the right one. */

function sortBuyer(over: { number: string; buyer: string; wanted: number; price: string; placedAt: string }) {
  const key = `TCGplayer:${over.number}`
  const sku = `SKU-${over.number}`
  const wire = { sku, quantity: over.wanted, name: over.buyer, number: null, printing: null, condition: null, rarity: null, unit_price: over.price, kind: 'single' }
  const resolvedLine = line({
    order: over.number,
    order_key: key,
    sku,
    reason: 'resolved' as const,
    wanted: over.wanted,
    owed: over.wanted,
    fulfilled: 0,
    outstanding: over.wanted,
    on_hand: over.wanted,
    picks: [],
    line: wire,
  })
  const row = order({
    key,
    number: over.number,
    buyer: over.buyer,
    status: 'Processing',
    placed_at: over.placedAt,
    wanted: over.wanted,
    recorded: 0,
    lines: [wire],
    progress: [
      { sku, wanted: over.wanted, recorded: 0, outstanding: over.wanted, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null },
    ],
  })
  const resolved: ResolvedOrder = { key, number: over.number, complete: false, outstanding: over.wanted, lines: [resolvedLine] }
  return { row, resolved }
}

const ABEL = sortBuyer({ number: 'ABEL1', buyer: 'Abel', wanted: 1, price: '20.00', placedAt: '2026-08-01T00:00:00+00:00' })
const MONA = sortBuyer({ number: 'MONA1', buyer: 'Mona', wanted: 3, price: '1.67', placedAt: '2026-08-15T00:00:00+00:00' })
const ZETA = sortBuyer({ number: 'ZETA1', buyer: 'Zeta', wanted: 2, price: '25.00', placedAt: '2026-08-20T00:00:00+00:00' })

function sortFixturePayload(): OrdersPayload {
  return payloadOf([ABEL.row, MONA.row, ZETA.row], [ABEL.resolved, MONA.resolved, ZETA.resolved])
}

/** The walk plan `#/orders/walk-plan` answers for the three buyers above: Abel's one card
 *  spans two boxes, Zeta's spans one, and Mona's is a store-wide shortfall — 0 copies
 *  anywhere. Reused as-is for BOTH the walk's own fetch (whichever buyer lands first) and the
 *  drawers sort's own fetch — the same plan answers every `/orders/walk-plan` call. */
function sortWalkPlan(): WalkPlan {
  // `owed` (walk-fix): what this order still owes of the take's card, the same figure the
  // fixture's own resolved line carries.
  const refOf = (b: { row: OrderRow; resolved: ResolvedOrder }): WalkPlanRef => ({
    key: b.row.key,
    number: b.row.number,
    buyer: b.row.buyer,
    owed: b.resolved.outstanding,
  })
  return walkPlanOf(
    [
      walkPlanStop({
        key: 'box/1/section/1',
        box: 1,
        box_name: 'Box 1',
        section: 1,
        span: { start: 1, end: 10 },
        takes: [walkPlanTake({ sku: 'SKU-ABEL1', name: 'Abel card', for: [refOf(ABEL)], wanted: 1, copies: [walkPlanCopy({ box: 1, index: 1 })] })],
      }),
      walkPlanStop({
        key: 'box/2/section/1',
        box: 2,
        box_name: 'Box 2',
        section: 1,
        span: { start: 1, end: 10 },
        takes: [walkPlanTake({ sku: 'SKU-ABEL1', name: 'Abel card', for: [refOf(ABEL)], wanted: 1, copies: [walkPlanCopy({ box: 2, index: 5 })] })],
      }),
      walkPlanStop({
        key: 'box/3/section/1',
        box: 3,
        box_name: 'Box 3',
        section: 1,
        span: { start: 1, end: 10 },
        takes: [walkPlanTake({ sku: 'SKU-ZETA1', name: 'Zeta card', for: [refOf(ZETA)], wanted: 2, copies: [walkPlanCopy({ box: 3, index: 9 })] })],
      }),
    ],
    [{ sku: 'SKU-MONA1', name: 'Mona card', wanted: 3, on_hand: 0, short: 3, for: [refOf(MONA)] }],
  )
}

/** Buyer names in the index pane, top to bottom — this fixture's own three. */
async function sortBuyerOrder(page: Page): Promise<string[]> {
  return page.locator('.orders-index-row').allTextContents().then((rows) =>
    rows.map((text) => (text.includes('Abel') ? 'Abel' : text.includes('Mona') ? 'Mona' : text.includes('Zeta') ? 'Zeta' : text)),
  )
}

async function pickSort(page: Page, label: RegExp): Promise<void> {
  await pickFacet(page, 'Sort', label)
}

async function reverseSort(page: Page): Promise<void> {
  await (await openFilters(page)).getByRole('button', { name: /^Order: /, exact: false }).click()
  await closeFilters(page)
}

test('Dollar value sorts buyers by their order total, high to low then low to high', async ({ page }) => {
  await open(page, { orders: sortFixturePayload(), walkPlan: sortWalkPlan() })
  await pickSort(page, /^Value/)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Zeta', 'Abel', 'Mona'])
  await reverseSort(page)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Mona', 'Abel', 'Zeta'])
})

test('Card count sorts buyers by copies still owed, most first then fewest first', async ({ page }) => {
  await open(page, { orders: sortFixturePayload(), walkPlan: sortWalkPlan() })
  await pickSort(page, /^Cards/)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Mona', 'Zeta', 'Abel'])
  await reverseSort(page)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Abel', 'Zeta', 'Mona'])
})

test('Buyer name sorts A to Z, then Z to A', async ({ page }) => {
  await open(page, { orders: sortFixturePayload(), walkPlan: sortWalkPlan() })
  await pickSort(page, /^Buyer/)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Abel', 'Mona', 'Zeta'])
  await reverseSort(page)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Zeta', 'Mona', 'Abel'])
})

/* FEWEST DRAWERS REUSES THE WALK PLANNER'S OWN SOLVE (the brief's own instruction): Mona's copy
 * is a store-wide shortfall (no box anywhere) so she ranks at 0, Zeta's one card sits in one
 * box, Abel's sits in two — 0, 1, 2 ascending, and unplaced never means "last". */
test('Fewest drawers to open reuses the walk plan: unplaced buyers rank first, ascending', async ({ page }) => {
  await open(page, { orders: sortFixturePayload(), walkPlan: sortWalkPlan() })
  await pickSort(page, /^Fewest drawers/)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Mona', 'Zeta', 'Abel'])
  await reverseSort(page)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Abel', 'Zeta', 'Mona'])
})

test('a new sort key survives a reload through the URL', async ({ page }) => {
  await open(page, { orders: sortFixturePayload(), walkPlan: sortWalkPlan() })
  await pickSort(page, /^Buyer/)
  await expect(page).toHaveURL(/sort=buyer/)
  await page.reload()
  await expect(page.locator(VIEW)).toBeVisible()
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Abel', 'Mona', 'Zeta'])
})

/* A PULL DOES NOT RE-RANK THE LIST UNDER THE HAND (D181, D313). Card count is the sort most
 * exposed to this: `recorded` is exactly the field a real Mark Sold changes. Picking the sort
 * takes a position snapshot; pressing Mark Sold on Zeta — which drops her own owed count from
 * 2 to 0 — must not move her, even though a FRESH sort of the post-pull numbers would read
 * Mona (3), Abel (1), Zeta (0). */
test('Mark sold does not re-rank the Card count sort under the hand', async ({ page }) => {
  /* `pulled` FLIPS FROM THE PULL ROUTE ITSELF, never from a read count — `GET /orders` can
     legitimately answer more than once before any press (a re-read this screen makes on its
     own), and counting reads would make the case flaky on exactly that. The one read that must
     answer "Zeta is filled" is the one the PULL's own `reread()` makes, so this reads whether
     the pull happened, not how many times the list was read. */
  let pulled = false
  await open(page, {
    orders: () => {
      if (!pulled) return sortFixturePayload()
      const after = sortFixturePayload()
      after.orders.find((one) => one.key === ZETA.row.key)!.recorded = 2
      return after
    },
    walkPlan: sortWalkPlan(),
    pull: () => {
      pulled = true
      return { undone: false, order_key: ZETA.row.key, sku: 'SKU-ZETA1', newly: 2, recorded: 2, outstanding: 0, places: [place({ box: 3, index: 9 })], sales: [] }
    },
  })
  await pickSort(page, /^Cards/)
  await expect.poll(() => sortBuyerOrder(page)).toEqual(['Mona', 'Zeta', 'Abel'])

  await page.locator('.orders-index-row', { hasText: 'Zeta' }).click()
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => pulled).toBe(true)
  /* THE POST-PULL READ HAS TO ACTUALLY LAND before the freeze can be asserted against it —
     otherwise a case whose re-read never arrived would pass by doing nothing. The panel's own
     `sold` stat is `group.recorded`, off the re-read `GET /orders` answers, not the walk's
     local tally, so it only reads 2 once the mutated payload above has actually landed. */
  await expect(page.locator('.orders-panel-figures .bn-stat').nth(2).locator('.bn-stat-value')).toHaveText('2')

  expect(await sortBuyerOrder(page)).toEqual(['Mona', 'Zeta', 'Abel'])
})

/* ============================================== D203 ==== */

/* THE PANEL COMPUTES ITS OWN CANDIDATES FROM `GET /orders`'S OWN ANSWER — `open`, `recorded`
   and `placed_at` are already on every `OrderRow`, so it asks the wire for nothing beyond what
   this screen already read. Only the PRESS reaches `/orders/reconcile-backlog`, so these cases
   drive the panel through the fixture's ORDER FIELDS rather than a canned preview body. */

test('the reconcile control is absent with nothing to reconcile', async ({ page }) => {
  /* PART-PULLED — `recorded: 1` on `oneOpenOrder()`'s own shape — is live work by the same
     test the route itself applies, so the screen is populated (one open order) and the panel
     still draws nothing. */
  const wire = await open(page, {
    orders: payloadOf(
      [order({ recorded: 1 })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
    ),
  })
  await expect(page.locator('.orders-reconcile')).toHaveCount(0)
  /* AND NOTHING WAS EVER ASKED OF THE ROUTE — the whole point of computing this client-side. */
  expect(wire.filter((one) => one.path === '/orders/reconcile-backlog')).toEqual([])
})

test('the stand-down names its cutoff, its span and every Ready-to-ship order, and starts safe (UX-165)', async ({
  page,
}) => {
  const wire = await open(page, {
    orders: backlogOrders(),
    reconcile: { cutoff: '2026-01-01', orders: 3, moved: 3, lines: 3, closed: [], reason: 'shipped_elsewhere', still_open: 0 },
  })
  await openStore(page)

  const panel = page.locator('.orders-reconcile')
  await expect(panel).toBeVisible()
  /* THE SAFE DEFAULT: the day the oldest live order was placed, so the first view closes none. */
  const cutoff = panel.getByLabel('Placed before')
  await expect(cutoff).toHaveValue('2020-03-01')
  await expect(panel).toContainText('2 orders, placed Jun 1, 2019 to Jan 1, 2020.')
  await expect(panel).toContainText('completed - paid')
  await expect(panel.locator('.orders-reconcile-live')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Stand down 2 orders' })).toBeEnabled()

  /* MOVED PAST IT, THE LIVE ORDER IS NAMED BEFORE THE PRESS, and the press turns red. */
  await cutoff.fill('2021-01-01')
  await expect(panel).toContainText('3 orders, placed Jun 1, 2019 to Mar 1, 2020.')
  await expect(panel.locator('.orders-reconcile-live')).toContainText('1 of them is still Ready to ship at TCGplayer')
  await expect(panel.locator('.orders-reconcile-live')).toContainText('Live Buyer, placed Mar 1, 2020')
  await expect(panel.getByRole('button', { name: 'Stand down 3 orders' })).toHaveClass(/bn-btn-danger/)

  /* THE PRESS SENDS THE CUTOFF DRAWN, and nothing else. */
  await panel.getByRole('button', { name: 'Stand down 3 orders' }).click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/reconcile-backlog').length).toBe(1)
  expect(wire.find((one) => one.path === '/orders/reconcile-backlog')?.body).toEqual({ cutoff: '2021-01-01' })
})

test('the reconcile press sends the cutoff shown on screen, and the receipt carries an undo', async ({ page }) => {
  const OLD = '2020-01-01T00:00:00+00:00'
  const both = payloadOf(
    [
      order({ key: 'TCGplayer:A-1', number: 'A-1', status: 'Completed - Paid', recorded: 0, placed_at: OLD }),
      order({ key: 'TCGplayer:A-2', number: 'A-2', status: 'Completed - Paid', recorded: 0, placed_at: OLD }),
    ],
    [
      { key: 'TCGplayer:A-1', number: 'A-1', complete: false, outstanding: 1, lines: [line()] },
      { key: 'TCGplayer:A-2', number: 'A-2', complete: false, outstanding: 1, lines: [line()] },
    ],
  )
  const wire = await open(page, {
    orders: both,
    reconcile: {
      cutoff: '2026-01-01',
      orders: 2,
      moved: 2,
      lines: 2,
      closed: [
        { source: 'TCGplayer', number: 'A-1', sku: SKU },
        { source: 'TCGplayer', number: 'A-2', sku: SKU },
      ],
      reason: 'shipped_elsewhere',
      still_open: 1,
    },
  })
  await openStore(page)

  const panel = page.locator('.orders-reconcile')
  await expect.soft(panel, 'the panel says what the press will do').toContainText('Ends the hold on their copies.')
  await expect.soft(panel, 'and when the press is safe').toContainText(/only if the cards are still in the box/i)
  await panel.getByRole('button', { name: /Stand Down 2 Orders/ }).click()

  await expect.poll(() => wire.filter((one) => one.path === '/orders/reconcile-backlog').length).toBe(1)
  const press = wire.find((one) => one.path === '/orders/reconcile-backlog')
  /* THE ONLY FIELD SENT IS `cutoff` — the server recomputes the whole candidate set itself
     rather than trusting whatever this screen displayed a moment before the press. */
  expect(Object.keys(press?.body as object)).toEqual(['cutoff'])

  /* THE RECEIPT, AND ITS UNDO. `reconcileBacklog`'s `closed` rides straight into `reopenLines`
     — the existing D113 reversal, which needed no new mechanism to put this route's writes
     back. */
  const receipt = page.locator('.bn-toast-receipt')
  await expect(receipt).toContainText('Stood down 2 orders')
  await expect.soft(receipt, 'the receipt says what the press freed').toContainText('Their copies are no longer held for these orders.')
  await expect(receipt.locator('button.bn-toast-action')).toHaveText('Undo')
  await receipt.locator('button.bn-toast-action').click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length).toBe(1)
  expect(wire.find((one) => one.path === '/orders/close')?.body).toEqual({
    lines: [
      { source: 'TCGplayer', number: 'A-1', sku: SKU },
      { source: 'TCGplayer', number: 'A-2', sku: SKU },
    ],
    undo: true,
  })
})

/* ------------------------------------------------------------------------------------- 21
 *
 * THE BUYER SEARCH. Filters `.orders-index-row` by name or order number, folded the same way
 * `orderBuyers.ts:buyerKeyOf` folds a group key, composes as an AND with every other control,
 * and reaches the Earlier fold — the one place a name search actually earns its keep, since a
 * Done buyer past the 7-day cut is otherwise unreachable except by scrolling every row.
 */

test('the search narrows the buyer list by name, case- and space-insensitively', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  await expect(page.locator('.orders-index-row')).toHaveCount(3)

  const search = page.locator('.bn-filterbar-search .search-field-input')
  await search.fill('  ALICE ')
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Alice')

  await search.fill('')
  await expect(page.locator('.orders-index-row')).toHaveCount(3)
})

test('the search matches an order number too', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  await page.locator('.bn-filterbar-search .search-field-input').fill('c0003')
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Carol')
})

test('the search composes with the status select — an AND, never a second gate', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  await pickFacet(page, 'Status', /^Ready to Ship/)
  await expect(page.locator('.orders-index-row')).toHaveCount(2) // Carol, Alice

  await page.locator('.bn-filterbar-search .search-field-input').fill('bob')
  await expect(page.locator('.orders-index-row')).toHaveCount(0)
})

test('the search reaches a Done buyer however long ago it closed, by name', async ({
  page,
}) => {
  const stale = order({
    buyer: 'Grace Hopper',
    open: false,
    recorded: 1,
    placed_at: '2020-01-01T00:00:00+00:00',
    progress: [{ sku: SKU, wanted: 1, recorded: 1, outstanding: 0, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null }],
  })
  await open(page, { orders: payloadOf([order(), stale], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]) })

  await pickFacet(page, 'Show', /^Done/)
  await page.locator('.bn-filterbar-search .search-field-input').fill('hopper')
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Grace Hopper')
})

test('a search with nothing left says so by name and offers to clear it', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  await page.locator('.bn-filterbar-search .search-field-input').fill('nobody named this')
  await expect(page.locator('main.orders')).toContainText('No buyer matches')
  await expect(page.locator('main.orders')).toContainText('nobody named this')

  const clear = page.locator('.bn-empty').getByRole('button', { name: 'Clear search' })
  await clear.click()
  await expect(page.locator('.bn-filterbar-search .search-field-input')).toHaveValue('')
  await expect(page.locator('.orders-index-row')).toHaveCount(3)
})

/* TYPING IS NEVER INTERRUPTED. The owner typed 2-3 letters and the box acted as if Enter was
   pressed. One real key at a time, at each width: the same input node stays in the DOM, keeps focus
   and its caret at the end, holds every key typed, and a letter fires no shortcut. A string that
   matches nothing swaps the list for the empty state, and the box must survive that too. */
for (const width of [1440, 820]) {
  for (const typed of ['alice', 'hopper', 'zzqxv']) {
    test(`the search keeps focus and every key while typing "${typed}" at ${width}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      const wire = await open(page, { orders: threeBuyerPayload() })
      const search = page.locator('.bn-filterbar-search .search-field-input')
      await search.click()
      await search.evaluate((node) => ((node as HTMLInputElement & { __same?: boolean }).__same = true))
      const calls = wire.length
      let sofar = ''
      for (const key of typed) {
        await page.keyboard.press(key, { delay: 120 })
        sofar += key
        await expect(search, `after "${sofar}"`).toBeFocused()
        await expect(search).toHaveValue(sofar)
        const caret = await search.evaluate((node) => (node as HTMLInputElement).selectionStart)
        expect(caret, `caret after "${sofar}"`).toBe(sofar.length)
        expect(await search.evaluate((node) => (node as HTMLInputElement & { __same?: boolean }).__same), `same node after "${sofar}"`).toBe(true)
      }
      await expect(page.locator('.bn-toast')).toHaveCount(0)
      expect(wire.length, 'no key reached the wire').toBe(calls)
    })
  }
}

/* WHAT THE ROW SHOWS IS WHAT THE SEARCH FINDS (UX-175): a nameless buyer's drawn label, its date
   part alone, and an order number typed with spaces for its hyphens all match. */
test('the search finds a nameless buyer by the label its row draws', async ({ page }) => {
  const nameless = order({ buyer: null, key: 'TCGplayer:A2FFC195-256158-00012', number: 'A2FFC195-256158-00012', placed_at: '2026-09-03T12:00:00+00:00' })
  await open(page, {
    orders: payloadOf(
      [order(), nameless],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
    ),
  })
  const label = (await page.locator('.orders-index-row', { hasNotText: 'Ada' }).locator('.orders-index-number').textContent()) ?? ''
  expect(label).not.toBe('')
  const search = page.locator('.bn-filterbar-search .search-field-input')
  for (const typed of [label, '00012', 'a2ffc195 256158']) {
    await search.fill(typed)
    await expect(page.locator('.orders-index-row'), typed).toHaveCount(1)
    await expect(page.locator('.orders-index-row')).not.toContainText('Ada')
  }
})

/* ------------------------------------------------------------------------------------- 22
 *
 * A DONE ORDER THAT STILL OWES COPIES OPENS BACK UP. `_order_row`'s `terminal` field, plus
 * what is still owed, is the discriminator — never the `status` string (D91). An order the
 * marketplace calls done because every copy already went stays exactly as closed as before.
 */

function terminalOwingOrder(over: Partial<OrderRow> = {}): OrderRow {
  return order({ open: false, wanted: 3, recorded: 1, status: 'Shipped', terminal: true, ...over })
}

test('a done order with nothing owed still draws nothing — unchanged from before this fix', async ({ page }) => {
  const closed = order({ open: false, wanted: 1, recorded: 1, status: 'Shipped', terminal: true, progress: progressOf({ wanted: 1, recorded: 1 }) })
  await open(page, { orders: payloadOf([closed], []) })
  /* NOTHING IS OWED, AND THE EMPTY STATE SAYS SO, with the one press that shows the done buyers. */
  await expect(page.locator('main.orders')).toContainText('Nothing is owed')
  await page.locator('.bn-empty').getByRole('button', { name: 'Show done buyers' }).click()
  await expect(page.locator('.orders-index-row')).toContainText('1 sold')
  await expect(page.locator('.orders-lines')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pull', exact: true })).toHaveCount(0)
})

test('a terminal order that still owes copies, with no answer yet, shows a way to try again rather than nothing', async ({
  page,
}) => {
  const owing = terminalOwingOrder()
  await open(page, { orders: payloadOf([owing], []) })
  await pickFacet(page, 'Show', /^Done/)
  /* RE-AIMED: `OrderDetail`'s own body — where this sentence lives — moved into the Manage
     sheet with the rest of the per-order controls (§13). */
  await openManage(page)
  await expect(page.locator('.orders-manage-sheet')).toContainText('Not resolved in this read.')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})


/* ======================================================================================
 * §13 — "ORDERS IS INVENTORY'S SCREEN WITH ORDERS IN THE RAIL", RULED 2026-09-19.
 *
 * EVERYTHING FROM HERE DOWN REPLACES THE CASES THIS FILE CARRIED FOR SECTIONS 8, 9, 9a AND
 * 12's OWN "Start"/tick/pass/stop/take BUILD, which §13 supersedes whole. `OrdersWalk.tsx`
 * and its `.walkplan-*` markup, the `Tick all` → `Walk N orders` two-press flow, the frozen
 * pass (`hub.walkKeys`), `End walk`, and the merged `.orders-buyer-walk` `By buyer` fold are
 * all DELETED, not adapted — this file's own cases for them go with them, named here rather
 * than left to rot quietly:
 *
 *   - "a terminal order that still owes copies, once resolved, draws its lines and a Pull
 *     button", "the walk includes a terminal-but-owing order once resolved", "a fully-pulled
 *     terminal order never enters the walk", "a terminal order sharing a buyer with nothing
 *     else draws exactly one Pull per copy" and every "By buyer" merged-walk case — the
 *     capability (a buyer's open+terminal-but-owing orders walked as one) is UNCHANGED and now
 *     proved by `useOrderWalk`'s own `walkedKeys` (a selected buyer's `ownsAWalkableBody`
 *     orders) rather than `buildWalk`.
 *   - every `.walkplan-stop` / `.walkplan-take` / `.walkplan-row` case (line header sentences,
 *     span bars, neighbour ladders, photo-once-per-take, re-description on a pull, gone-copy
 *     handling, the "no re-sort" fence) — the CLAIMS survive under `CardLocations`'s own
 *     `preserveOrder`, which is `#/inventory`'s own component and carries its own coverage in
 *     `app/tests/inventory.spec.ts`; the cases below prove `#/orders` reaches it correctly
 *     rather than re-proving `CardLocations` itself.
 *   - `Tick all`/`Untick all`/tick-survival-under-a-filter — UNCHANGED (the tick still selects
 *     which OTHER buyers join a walk); no case here repeats `app/tests/orders.spec.ts`'s own
 *     surviving assertions for them above this line.
 *
 * WHAT REPLACES THEM is organised the same way `useOrderWalk`/`OrdersWalkPane.tsx` is: the
 * walked set (select, tick, replace), the rail's own order panel and walk list, the pane
 * (inventory's, reused), the write (Mark sold), the no-re-sort fence, stepping, the word ban,
 * and one proof that `#/inventory` did not move under any of it.
 */

const SECOND_BUYER_ORDER = 'B31A0C7D-0001A2-00311'
const secondBuyerKey = `TCGplayer:${SECOND_BUYER_ORDER}`
const SECOND_SKU = '9197754'

/** A second buyer, own SKU, own box — so a case can tick or select them independently of the
 *  default fixture's Ada Lovelace / Volcanion / box 3. */
function secondBuyerPayload(): { payload: OrdersPayload; resolved: ResolvedOrder } {
  const theLine = line({
    order: SECOND_BUYER_ORDER,
    order_key: secondBuyerKey,
    sku: SECOND_SKU,
    line: { ...line().line, sku: SECOND_SKU, name: 'Sunrise' },
    picks: [pick({ box: 5, index: 9, capture_id: 'cap-second', card_name: 'Sunrise', card_number: '030', place: place({ box: 5, box_name: 'Box Five', section: 1, label: 'Box 5, Section 1, Card 9' }) })],
  })
  const row = order({ key: secondBuyerKey, number: SECOND_BUYER_ORDER, buyer: 'Nora Second', lines: [theLine.line] })
  const resolved: ResolvedOrder = { key: secondBuyerKey, number: SECOND_BUYER_ORDER, complete: false, outstanding: 1, lines: [theLine] }
  return {
    payload: payloadOf(
      [order(), row],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }, resolved],
    ),
    resolved,
  }
}

/** The default fixture's own plan: one stop, box 3, one take (Volcanion, wanted 1). */
function volcanionPlan(): WalkPlan {
  return walkPlanOf([walkPlanStop()])
}

/** The second buyer's own plan: one stop, box 5, one take (Sunrise, wanted 1). */
function sunrisePlan(): WalkPlan {
  return walkPlanOf([
    walkPlanStop({
      key: 'box/5/section/1',
      box: 5,
      box_name: 'Box Five',
      section: 1,
      span: { start: 1, end: 10 },
      takes: [
        walkPlanTake({
          sku: SECOND_SKU,
          name: 'Sunrise',
          number_display: '030',
          for: [{ key: secondBuyerKey, number: SECOND_BUYER_ORDER, buyer: 'Nora Second', owed: 1 }],
          copies: [walkPlanCopy({ box: 5, index: 9, slot: 1, card: 1, capture_id: 'cap-second', label: 'Box 5, Section 1, Card 1' })],
        }),
      ],
    }),
  ])
}

/** Both buyers' orders in one plan — what the walked union asks for once the second buyer is
 *  ticked alongside the first, which is already selected. */
function bothPlan(): WalkPlan {
  return walkPlanOf([volcanionPlan().stops[0]!, sunrisePlan().stops[0]!])
}

/* -------------------------------------------------------- selecting starts, ticking joins */

test('clicking a buyer selects it and its walk starts at once — no Start button', async ({ page }) => {
  /* RE-AIMED: the ORIGINAL premise here was that NOTHING is walked before a click —
     `.browse-walk` asserted `toHaveCount(0)` ahead of `startWalk`. That was never true once a
     buyer exists: `selectedKey`'s own fallback to `shownGroups[0]` (pre-dating this pass, D193's
     own reasoning — a status filter that hides the selected buyer must never leave the detail
     blank) selects the sole buyer on the very FIRST render, before any click, and selecting
     starts the walk at once (§13). It passed before only because `stubWalkPlan` called after
     `open()` loses the race for that first fetch (see `open()`'s own `walkPlan` comment) and the
     walk stayed empty for the wrong reason. The claim this case actually owns — there is no
     separate `Start`/`Walk N orders` control anywhere on the screen — is real and kept. */
  await open(page, { orders: oneOpenOrder(), walkPlan: volcanionPlan() })

  await expect(page.getByRole('button', { name: /walk \d+ (orders?|buyers?)$/i })).toHaveCount(0)
  await expect(page.locator('.orders-walk')).toContainText('Volcanion')
})

test('ticking a second buyer joins the walk live, and it re-plans with no press but the tick', async ({ page }) => {
  /* `open()`'s own `walkPlan`, not `stubWalkPlan` alone — the sole selected buyer (Ada) starts
     her walk on landing (§13), which raced the `stubWalkPlan` call below often enough to flake
     (see that option's own comment). `bothPlan()` up front, `stubWalkPlan` still registered
     after for its own `calls()` counter, which only needs to prove a SECOND fetch happens once
     the tick changes the walked set — a claim the initial fetch's own timing cannot affect. */
  const { payload } = secondBuyerPayload()
  await open(page, { orders: payload, walkPlan: bothPlan() })
  const planned = await stubWalkPlan(page, bothPlan())
  await expect(page.locator('.orders-walk')).toContainText('Volcanion')
  const callsAfterSelect = planned.calls()

  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()

  await expect(page.locator('.orders-walk')).toContainText('Sunrise')
  await expect(page.locator('.orders-walk')).toContainText('Volcanion')
  expect(planned.calls()).toBeGreaterThan(callsAfterSelect)
})

test('clicking buyer B while A is selected replaces A — the walk is over B alone', async ({ page }) => {
  /* `open()`'s own `walkPlan` for A's plan — A selects herself on landing (§13), which races a
     `stubWalkPlan` call made after `open()` (see that option's comment). B's own re-plan below,
     triggered by an explicit click that changes the walked set, is not raced the same way and
     keeps its `stubWalkPlan` call as before. */
  const { payload } = secondBuyerPayload()
  await open(page, { orders: payload, walkPlan: volcanionPlan() })
  await expect(page.locator('.orders-walk')).toContainText('Volcanion')

  await stubWalkPlan(page, sunrisePlan())
  await page.locator('.orders-index-row', { hasText: 'Nora Second' }).click()

  await expect(page.locator('.orders-walk')).toContainText('Sunrise')
  await expect(page.locator('.orders-walk')).not.toContainText('Volcanion')
})

/* ------------------------------------------------------------------------ the order panel */

test('the selected order\'s panel is mock A\'s shape: label, title, Manage, pill, the bn-stat triad', async ({ page }) => {
  const owing = order({ wanted: 4, recorded: 1, progress: progressOf({ wanted: 4, recorded: 1 }) })
  const resolvedLine = line({ reason: 'short', owed: 2, wanted: 2, outstanding: 2 })
  await open(page, {
    orders: payloadOf([owing], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 2, lines: [resolvedLine] }]),
  })
  await startWalk(page)

  const panel = page.locator('.orders-panel')
  await expect(panel.locator('.orders-panel-order')).toContainText(ORDER_NUMBER)
  await expect(panel.locator('.orders-panel-name')).toContainText('Ada Lovelace')
  await expect(panel.getByRole('button', { name: 'Manage' })).toBeVisible()
  await expect(panel.locator('.bn-pill')).toBeVisible()

  const stats = panel.locator('.orders-panel-figures .bn-stat')
  /* WHAT THE ROW CANNOT SAY (the owner's ruling): 3 owed split into 1 to pick and 2 not in the
     boxes, then 1 already sold. The row says the 3; the pane never repeats it. */
  await expect(stats).toHaveCount(3)
  await expect(stats.nth(0).locator('.bn-stat-label')).toHaveText('to pick')
  await expect(stats.nth(1).locator('.bn-stat-label')).toHaveText('not in boxes')
  await expect(stats.nth(2).locator('.bn-stat-label')).toHaveText('sold')
  await expect(stats.nth(0).locator('.bn-stat-value')).toHaveText('1')
  await expect(stats.nth(1).locator('.bn-stat-value')).toHaveText('2')
  await expect(stats.nth(2).locator('.bn-stat-value')).toHaveText('1')
  await expect(panel).not.toContainText('owed')

  /* NO TYPED MIDDLE DOT anywhere in the panel (§13, mock A). */
  await expect(panel).not.toContainText(' · ')
})

test('a buyer holding two orders reads N ORDERS in the label, aggregated across both', async ({ page }) => {
  const second = order({ key: secondBuyerKey, number: SECOND_BUYER_ORDER, buyer: 'Ada Lovelace', wanted: 1, recorded: 0 })
  await open(page, {
    orders: payloadOf(
      [order(), second],
      [
        { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
        { key: secondBuyerKey, number: SECOND_BUYER_ORDER, complete: false, outstanding: 1, lines: [line({ order: SECOND_BUYER_ORDER, order_key: secondBuyerKey })] },
      ],
    ),
  })
  await startWalk(page)
  await expect(page.locator('.orders-panel-order')).toHaveText('2 orders')
})

/* --------------------------------------------------------------------------- the Manage sheet */

test('Add orders opens the store sheet: the fetch/paste well, the status picker and both stand-down prompts', async ({ page }) => {
  const owing = terminalOwingOrder()
  await open(page, { orders: payloadOf([owing, order()], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]) })

  await expect(page.locator('.orders-paste')).toHaveCount(0)
  await openStore(page)

  const sheet = page.locator('.orders-store-sheet')
  await expect(sheet.locator('.orders-paste')).toHaveCount(1)
  await expect(sheet.getByRole('button', { name: /statuses/i })).toBeVisible()
  /* The backlog stand-down (D203) is inside this sheet, and its twin (D113) is too
     (`an order the marketplace already shipped is proposed for stand-down` presses it here). */
  await expect(sheet.locator('.orders-reconcile')).toBeVisible()

  /* AND ONE BUYER'S SHEET CARRIES NONE OF THEM (UX-165): a store-wide press never sits inside
     one buyer's sheet. */
  await page.keyboard.press('Escape')
  await startWalk(page)
  await openManage(page)
  const buyer = page.locator('.orders-manage-sheet')
  await expect(buyer.locator('.orders-manage-orders')).toBeVisible()
  await expect(buyer.locator('.orders-paste, .orders-backlog, .orders-reconcile')).toHaveCount(0)
})

/* THE MANAGE SHEET'S OVERLAY CONTRACT (inventory-r2's case, carried at the PR 2 integration).
 * The orders lane made this sheet the kit's own `Sheet` and its trigger the `.orders-manage`
 * icon button, so the case now presses that control. The contract it asserts is unchanged:
 * the focus stays inside, Escape closes, and focus returns to the control that opened it. */
test('the Manage sheet traps focus, closes on Escape, and gives focus back to the Manage control', async ({ page }) => {
  const owing = terminalOwingOrder()
  await open(page, { orders: payloadOf([owing, order()], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]) })

  const manage = page.locator('main.orders .orders-manage').first()
  await manage.focus()
  await manage.press('Enter')
  const sheet = page.locator('[data-bn-overlay="sheet"].orders-manage-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute('aria-modal', 'true')
  await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true)

  for (let i = 0; i < 6; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab')
    const inside = await sheet.evaluate((el) => el.contains(document.activeElement))
    expect(inside, `Tab ${i + 1} left the sheet`).toBe(true)
  }

  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(manage).toBeFocused()
})

/* THE MANAGE PANEL (the bar of Inventory's Manage box): an Overview, one row per order, and an
 * editor behind each row with a way back. Red on the old sheet, which drew every order's lines at
 * once and had no overview, no rows and no back link. */
function twoOrderBuyer(): OrdersPayload {
  const secondLine = () =>
    line({
      order: SECOND_ORDER,
      order_key: secondOrderKey,
      sku: '9197754',
      picks: [pick({ index: 30, capture_id: 'cap-second', card_name: 'Sunrise', card_number: '030' })],
      line: { ...line().line, sku: '9197754', name: 'Sunrise', number: '030' },
    })
  return payloadOf(
    [order(), order({ key: secondOrderKey, number: SECOND_ORDER })],
    [
      { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
      { key: secondOrderKey, number: SECOND_ORDER, complete: false, outstanding: 1, lines: [secondLine()] },
    ],
  )
}

test('Manage opens on an overview of the buyer, one row per order, and each row opens an editor with a way back', async ({ page }) => {
  await open(page, { orders: twoOrderBuyer() })
  await openManage(page, 'overview')

  const sheet = page.locator('.orders-manage-sheet')
  await expect(sheet.locator('.bn-set-group', { hasText: 'Overview' }).locator('.bn-set-census-cell')).toHaveCount(3)
  await expect(sheet.locator('.bn-set-census-cell', { hasText: 'Orders' })).toContainText('2')
  await expect(sheet.locator('.bn-set-census-cell', { hasText: 'Cards owed' })).toContainText('2')
  await expect(sheet.locator('.bn-set-census-cell', { hasText: 'Picked' })).toContainText('0')
  await expect(sheet.locator('.orders-manage-status')).toContainText('Ready')

  const rows = sheet.locator('.bn-set-group', { hasText: 'Open one to see its lines' }).locator('.bn-set-op')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText(ORDER_NUMBER)
  await expect(rows.nth(1)).toContainText(SECOND_ORDER)
  await expect(rows.nth(1)).toContainText('1 card owed')
  /* NO LINES UNTIL A ROW IS PRESSED: nothing on screen moves unless the person moved it. */
  await expect(sheet).not.toContainText('Sunrise')

  await rows.nth(1).click()
  await expect(sheet.getByRole('button', { name: 'All settings' })).toBeVisible()
  await expect(sheet).toContainText('Sunrise')
  await expect(sheet).not.toContainText('Volcanion')

  await sheet.getByRole('button', { name: 'All settings' }).click()
  await expect(sheet.locator('.bn-set-census-cell', { hasText: 'Cards owed' })).toBeVisible()
  await expect(sheet).not.toContainText('Sunrise')
})

test('Stand down this order stands down only that order, with a receipt and an Undo', async ({ page }) => {
  const wire = await open(page, { orders: twoOrderBuyer() })
  await openManage(page, 'overview')
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()

  const group = sheet.locator('.bn-set-group-danger')
  await expect(group).toContainText('Stand down this order')
  await expect(group).toContainText('Can be undone')
  await expect(group, 'an open order that owes a copy says that the press ends its hold').toContainText('Ends the hold on its copies.')
  await expect.soft(group, 'and when the press is safe').toContainText(/only if the card is still in the box/i)
  await group.getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()

  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length).toBe(1)
  /* ONE ORDER, NEVER THE BUYER'S WHOLE SET, AND THE REASON IS THE BUYER'S CANCEL. */
  expect(wire.find((one) => one.path === '/orders/close')?.body).toEqual({
    lines: [{ source: 'TCGplayer', number: SECOND_ORDER, sku: SKU }],
    reason: 'order_not_shipping',
  })

  const receipt = page.locator('.bn-toast-receipt')
  await expect(receipt).toContainText('Stood down 1 order')
  await expect(receipt).toContainText('Nothing was marked sold')
  await expect(receipt, 'the receipt of an open order that owed a copy says what the press freed').toContainText('Its copies are no longer held for this order.')
  await receipt.locator('button.bn-toast-action').click()
  await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length).toBe(2)
  expect(wire.filter((one) => one.path === '/orders/close')[1]?.body).toEqual({
    lines: [{ source: 'TCGplayer', number: SECOND_ORDER, sku: SKU }],
    undo: true,
  })
})

test('an open order with every copy pulled says nothing about copies held', async ({ page }) => {
  const base = order()
  const pulled = { ...base.progress[0]!, recorded: 1, outstanding: 0, copies: ['cap-pulled'] }
  await open(page, { orders: payloadOf([order({ recorded: 1, progress: [pulled] })], []) })
  await openManage(page)
  const group = page.locator('.orders-manage-sheet .bn-set-group-danger')
  await expect(group, 'precondition: the stand-down is offered').toContainText('Marks nothing sold')
  await expect(group, 'the note ends no hold').not.toContainText('Ends the hold')
  await expect(group, 'and warns of no card, since none is owed').not.toContainText('still in the box')
  await group.getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()
  const receipt = page.locator('.bn-toast-receipt')
  await expect(receipt).toContainText('Nothing was marked sold')
  await expect(receipt, 'the receipt ends no hold').not.toContainText('no longer held')
})

/* UNDO IS EXACT. A line closed earlier is not the stand-down's to reopen: `reopen_line` reopens every
 * closed line it is given, so the stand-down names only the lines open now, and Undo names that list. A whole order
 * that is not going out names its fully pulled lines too, so their cards are held back; one that shipped elsewhere
 * names only what is still owed. */
const SIBLING_SKU = '9197754'
const PULLED_SKU = '9199579'
function halfClosedOrder(closedBoth = false, withPulledLine = false): OrderRow {
  const base = order()
  const sibling = { ...line().line, sku: SIBLING_SKU, name: 'Sunrise', number: '030' }
  const pulled = { ...line().line, sku: PULLED_SKU, name: 'Dusk', number: '031' }
  const row = base.progress[0]!
  return order({
    wanted: withPulledLine ? 3 : 2,
    recorded: withPulledLine ? 1 : 0,
    lines: [base.lines[0]!, sibling, ...(withPulledLine ? [pulled] : [])],
    progress: [
      { ...row, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'shipped_elsewhere' },
      { ...row, sku: SIBLING_SKU, closed_at: closedBoth ? '2026-09-01T10:00:00+00:00' : null, closed_reason: closedBoth ? 'not_shipping' : null },
      ...(withPulledLine ? [{ ...row, sku: PULLED_SKU, recorded: 1, outstanding: 0, copies: ['cap-pulled'], closed_at: null, closed_reason: null }] : []),
    ],
  })
}

test('stand down plus Undo leaves a line closed earlier alone', async ({ page }) => {
  const wire = await open(page, { orders: payloadOf([halfClosedOrder(false, true)], []) })
  await openManage(page)
  const sheet = page.locator('.orders-manage-sheet')
  const closes = () => wire.filter((one) => one.path === '/orders/close')
  await sheet.getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()
  await expect.poll(() => closes().length).toBe(1)
  const owed = { source: 'TCGplayer', number: ORDER_NUMBER, sku: SIBLING_SKU }
  const aim = [owed, { source: 'TCGplayer', number: ORDER_NUMBER, sku: PULLED_SKU }]
  expect(closes()[0]?.body, 'the whole order names its open line and its fully pulled one').toEqual({ lines: aim, reason: 'order_not_shipping' })
  await page.locator('.bn-toast-receipt button.bn-toast-action').click()
  await expect.poll(() => closes().length).toBe(2)
  expect(closes()[1]?.body, 'Undo names the same lines').toEqual({ lines: aim, undo: true })
  await sheet.getByRole('button', { name: 'Stand down this order: already shipped' }).click()
  await expect.poll(() => closes().length).toBe(3)
  expect(closes()[2]?.body, 'an order shipped elsewhere names only the line still owed').toEqual({ lines: [owed], reason: 'shipped_elsewhere' })
})

/* A shipped order stays open. A completed one is closed, so only the copies it owes draw the group, and it is reached
 * through the Done filter. */
for (const { status, closed, title } of [
  { status: 'Shipped - In Transit', closed: false, title: 'a shipped order that still owes a copy takes Already Shipped under This Order, then Undo' },
  { status: 'Completed - Paid', closed: true, title: 'a completed order that still owes a copy takes Already Shipped under This Order, then Undo' },
]) {
  test(title, async ({ page }) => {
    const gone = order({ status, open: !closed, terminal: closed })
    /* The rest view holds back a buyer whose open orders all shipped, so the open one is reached by a link. */
    const wire = await open(page, { orders: payloadOf([gone], []), openByLink: !closed })
    if (closed) await showDoneOnly(page)
    await page.locator('.orders-index-row').first().click()
    await openManage(page)
    const sheet = page.locator('.orders-manage-sheet')
    const closes = () => wire.filter((one) => one.path === '/orders/close')
    const press = sheet.getByRole('button', { name: 'Stand down this order: already shipped' })
    await expect(press, 'an order that went out and owes a copy takes Already Shipped').toBeVisible()
    /* Read after the press is drawn, so an empty sheet cannot pass the count. Already Shipped stands alone, on the open order
       too. */
    await expect(sheet.getByRole('button', { name: 'Stand down this order: canceled or refunded' }), 'an order that went out is not canceled from here').toHaveCount(0)
    await expect
      .soft(sheet.locator('.bn-set-group-danger'), 'the note says what the press will do, and when to use it')
      .toContainText('Ends the hold on its copies. Use this only if the card is still in the box.')
    await press.click()
    await expect.poll(() => closes().length).toBe(1)
    await expect.soft(page.locator('.bn-toast-receipt'), 'the receipt says what the press freed').toContainText('Its copies are no longer held for this order.')
    const owed = [{ source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU }]
    expect(closes()[0]?.body).toEqual({ lines: owed, reason: 'shipped_elsewhere' })
    await page.locator('.bn-toast-receipt button.bn-toast-action').click()
    await expect.poll(() => closes().length).toBe(2)
    expect(closes()[1]?.body, 'Undo names the same line').toEqual({ lines: owed, undo: true })
  })
}

test('standing down an order with nothing open says so plainly, with no write and no Undo', async ({ page }) => {
  const wire = await open(page, { orders: payloadOf([halfClosedOrder(true)], []) })
  await openManage(page)
  await page.locator('.orders-manage-sheet').getByRole('button', { name: 'Stand down this order: already shipped' }).click()
  const toastEl = page.locator('.bn-toast').filter({ hasText: 'Nothing to stand down' })
  await expect(toastEl).toContainText('already closed')
  await expect(toastEl.locator('button.bn-toast-action')).toHaveCount(0)
  expect(wire.filter((one) => one.path === '/orders/close')).toEqual([])
})

/* ANOTHER SCREEN GOT TO A LINE THIS ONE STILL SHOWS AS OWED: it pulled it, marked it as sent, or stood it down. The
 * server skips it and names it under `pulled`, `filled` or `kept`. */
const SKIPPED_LINE = { source: 'TCGplayer', number: SECOND_ORDER, sku: SKU }
const STOOD_BESIDE = { source: 'TCGplayer', number: SECOND_ORDER, sku: '9197754' }
const closeAnswer = (moved: number, skip: Record<string, unknown>) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ undone: false, scope: 'lines', orders: 1, moved, lines: moved, closed: moved === 0 ? [] : [STOOD_BESIDE], not_reopened: [], reason: 'shipped_elsewhere', still_open: 1, ...skip }),
})
const SKIPS = [
  { was: 'a pulled line says it was pulled', skip: { pulled: [{ ...SKIPPED_LINE, copies: 1, by_hand: 0 }] }, says: /pulled/i, never: /already closed|marked as sent/i },
  { was: 'a pulled line it noted as already shipped offers its Undo', skip: { pulled: [SKIPPED_LINE], said: [SKIPPED_LINE] }, says: /pulled/i, never: /already closed/i },
  { was: 'a line marked as sent says so', skip: { filled: [SKIPPED_LINE] }, says: /marked as sent/i, never: /pulled|stays? sold|already closed/i },
  { was: 'a stood-down line says it was stood down', skip: { kept: [{ ...SKIPPED_LINE, reason: 'not_shipping' }] }, says: /already stood down/i, never: /pulled|stays? sold|already closed/i },
]
for (const moved of [0, 1]) {
  for (const { was, skip, says, never } of SKIPS) {
    test(`a stand-down that skips ${was}${moved === 0 ? ', and claims no stand-down' : ' beside the lines it stood down'}`, async ({ page }) => {
      await open(page, { orders: twoOrderBuyer() })
      const sent: unknown[] = []
      await page.route(/\/orders\/close$/, (route) => {
        sent.push(route.request().postDataJSON())
        return route.fulfill(closeAnswer(moved, skip))
      })
      let plans = 0
      await page.route(/\/orders\/walk-plan$/, async (route) => {
        plans += 1
        await route.fallback()
      })
      await openManage(page, 'overview')
      const sheet = page.locator('.orders-manage-sheet')
      await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()
      await afterPaint(page)
      const before = plans
      await sheet.getByRole('button', { name: 'Stand down this order: already shipped' }).click()

      await expect(page.locator('.bn-toast', { hasText: says }), 'the press says what the other screen did').toBeVisible()
      await expect(page.locator('.bn-toast', { hasText: never }), 'it never says what the other screen did not do').toHaveCount(0)
      if (moved === 0) await expect.poll(() => plans, 'the walk reads its plan again after a refused stand-down').toBeGreaterThan(before)
      const noted = 'said' in skip ? [SKIPPED_LINE] : []
      const undo = page.locator('.bn-toast button.bn-toast-action', { hasText: 'Undo' })
      if (moved === 0) {
        await expect(page.locator('.bn-toast', { hasText: 'Stood down 1' }), 'nothing was stood down').toHaveCount(0)
        if (noted.length === 0) {
          await expect(page.locator('.bn-toast button.bn-toast-action'), 'no press for a stand-down that wrote nothing').toHaveCount(0)
          return
        }
        await expect(page.locator('.bn-toast', { hasText: 'Nothing to stand down' }), 'the press says what it noted').toContainText('The order is noted as already shipped.')
      }
      await undo.click()
      await expect.poll(() => sent.length, { message: 'the Undo reached the server' }).toBe(2)
      expect(sent[1], 'the Undo names only what this press stood down or noted').toEqual({ lines: [...(moved === 0 ? [] : [STOOD_BESIDE]), ...noted], undo: true })
    })
  }
}

test('a stand-down receipt puts what it skipped on its own line, under the short card name', async ({ page }) => {
  const payload = twoOrderBuyer()
  const title = 'Riftbound: League of Legends Trading Card Game - Origins - Volcanion - #029 - Near Mint'
  const orders = payload.orders.map((one) => ({ ...one, lines: one.lines.map((of) => ({ ...of, name: title })) }))
  await open(page, { orders: { ...payload, orders }, inventoryCards: {} })
  await page.route(/\/orders\/close$/, (route) => route.fulfill(closeAnswer(1, { pulled: [{ ...SKIPPED_LINE, copies: 1, by_hand: 0 }] })))
  await openManage(page, 'overview')
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()
  await sheet.getByRole('button', { name: 'Stand down this order: already shipped' }).click()

  const receipt = page.locator('.bn-toast-receipt')
  await expect(receipt, 'control: the receipt says what it skipped').toContainText('was already pulled')
  await expect(receipt.locator('.bn-toast-line'), 'the skipped card stands on its own line, by its short name').toHaveText('Volcanion was already pulled, so it stays sold.')
})

/** A line of two copies as this screen read it, one of them pulled already. */
const PULLED_BEFORE = { ...order().progress[0]!, wanted: 2, recorded: 1, outstanding: 1, copies: ['cap-before'] }

/* `It Isn't Shipping` ON ONE LINE. A line this screen draws as stood down offers no such press. */
const KEPT_LINE = { kept: [{ source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU, reason: 'not_shipping' }] }
for (const { what, pulledBefore, skip, says, never } of [
  { what: 'a line this screen showed as open names the other window', skip: KEPT_LINE, says: /stood down in another window/i, never: /pulled|stays? sold/i },
  { what: 'a line another screen marked as sent never says it was pulled', skip: { filled: [{ source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU }] }, says: /marked as sent/i, never: /pulled|stays? sold/i },
  /* The server lists a line with any pulled copy under `pulled`. The counts say the other screen only sent the rest. */
  { what: 'a line pulled before this screen read it and then marked as sent never says it was pulled', pulledBefore: true, skip: { pulled: [{ source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU, copies: 1, by_hand: 1 }] }, says: /marked as sent/i, never: /pulled|stays? sold/i },
  { what: 'a line with one card pulled here and one elsewhere says the rest was pulled', pulledBefore: true, skip: { pulled: [{ source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU, copies: 2, by_hand: 0 }] }, says: 'The rest of this line was pulled in another window, so it stays sold.', never: /this card was pulled|marked as sent/i },
]) {
  test(`It Isn't Shipping on ${what}, with no Undo`, async ({ page }) => {
    const progress = [pulledBefore ? PULLED_BEFORE : order().progress[0]!]
    const gone = line({ reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, sold: 3, picks: [] })
    await open(page, { orders: payloadOf([order({ progress })], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [gone] }]) })
    await page.route(/\/orders\/close$/, (route) => route.fulfill(closeAnswer(0, skip)))
    await openManage(page)
    await page.locator('.orders-standdown').first().getByRole('button', { name: /It Isn.t Shipping/ }).click()

    await expect(page.locator('.bn-toast', { hasText: says }), 'the press says why nothing moved').toBeVisible()
    await expect(page.locator('.bn-toast', { hasText: never }), 'it never says what did not happen').toHaveCount(0)
    await expect(page.locator('.bn-toast button.bn-toast-action'), 'no press for a stand-down that moved nothing').toHaveCount(0)
  })
}

/* THE SAME LINE UNDER A WHOLE-ORDER PRESS AND A BACKLOG PRESS: the card was pulled before the read, so only the rest is news. */
const SENT_REST = closeAnswer(0, { pulled: [{ source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU, copies: 1, by_hand: 1 }] })

test('a whole-order stand-down of a part-pulled line marked as sent elsewhere says the rest was sent', async ({ page }) => {
  await open(page, { orders: payloadOf([order({ wanted: 2, recorded: 1, progress: [PULLED_BEFORE] })], []) })
  await page.route(/\/orders\/close$/, (route) => route.fulfill(SENT_REST))
  await openManage(page)
  await page.locator('.orders-manage-sheet').getByRole('button', { name: 'Stand down this order: already shipped' }).click()

  await expect(page.locator('.bn-toast', { hasText: 'Nothing to stand down' }), 'only the rest of the order was sent since the read').toContainText(
    'The rest of this order was marked as sent in another window.',
  )
})

/* THE OTHER WINDOW DID ALL OF THE ORDER only where nothing of it had gone, or been stood down, when this screen read it. */
const FIRST_LINE = { source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU }
const OTHER_LINE = { ...FIRST_LINE, sku: SIBLING_SKU }
const OPEN_LINE = order().progress[0]!
const ONE_PULLED = { ...OPEN_LINE, recorded: 1, outstanding: 0, copies: ['cap-here'] }
const ONE_SENT = { ...OPEN_LINE, recorded: 1, outstanding: 0, by_hand: 1 }
const ONE_STOOD = { ...OPEN_LINE, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'not_shipping' as const }
const gone = { copies: 1, by_hand: 0 }
const REST_PULLED = 'The rest of this order was pulled in another window. Those cards stay sold.'
for (const { what, first, skip, says } of [
  { what: 'every line pulled elsewhere says every copy was', first: OPEN_LINE, skip: { pulled: [{ ...FIRST_LINE, ...gone }, { ...OTHER_LINE, ...gone }] }, says: 'Every copy of this order was pulled in another window. Those cards stay sold.' },
  { what: 'one line pulled here and one elsewhere says the rest was pulled', first: ONE_PULLED, skip: { pulled: [{ ...OTHER_LINE, ...gone }] }, says: REST_PULLED },
  { what: 'one line sent here and one pulled elsewhere says the rest was pulled', first: ONE_SENT, skip: { pulled: [{ ...OTHER_LINE, ...gone }] }, says: REST_PULLED },
  { what: 'one line stood down here and one pulled elsewhere says the rest was pulled', first: ONE_STOOD, skip: { pulled: [{ ...OTHER_LINE, ...gone }] }, says: REST_PULLED },
  { what: 'one line pulled here and one sent elsewhere says the rest was sent', first: ONE_PULLED, skip: { filled: [{ ...OTHER_LINE, copies: 0, by_hand: 1 }] }, says: 'The rest of this order was marked as sent in another window.' },
  { what: 'one line pulled here and one stood down elsewhere says the rest was stood down', first: ONE_PULLED, skip: { kept: [{ ...OTHER_LINE, reason: 'not_shipping' }] }, says: 'The rest of this order was already stood down in another window as Canceled or Refunded. That reason stays.' },
  { what: 'every line stood down elsewhere says the order was', first: OPEN_LINE, skip: { kept: [{ ...FIRST_LINE, reason: 'not_shipping' }, { ...OTHER_LINE, reason: 'not_shipping' }] }, says: 'This order was already stood down in another window as Canceled or Refunded. That reason stays.' },
]) {
  test(`a whole-order stand-down of ${what}`, async ({ page }) => {
    const sibling = { ...line().line, sku: SIBLING_SKU, name: 'Sunrise', number: '030' }
    const two = order({ wanted: 2, lines: [order().lines[0]!, sibling], progress: [first, { ...OPEN_LINE, sku: SIBLING_SKU }] })
    await open(page, { orders: payloadOf([two], []) })
    await page.route(/\/orders\/close$/, (route) => route.fulfill(closeAnswer(0, skip)))
    await openManage(page)
    await page.locator('.orders-manage-sheet').getByRole('button', { name: 'Stand down this order: already shipped' }).click()

    await expect(page.locator('.bn-toast', { hasText: 'Nothing to stand down' }), 'the press says how much of the order the other window did').toContainText(says)
  })
}

test('a whole-order stand-down of a line of two, one pulled here and one elsewhere, says the rest was pulled', async ({ page }) => {
  await open(page, { orders: payloadOf([order({ wanted: 2, recorded: 1, progress: [PULLED_BEFORE] })], []) })
  await page.route(/\/orders\/close$/, (route) => route.fulfill(closeAnswer(0, { pulled: [{ ...FIRST_LINE, copies: 2, by_hand: 0 }] })))
  await openManage(page)
  await page.locator('.orders-manage-sheet').getByRole('button', { name: 'Stand down this order: already shipped' }).click()

  await expect(page.locator('.bn-toast', { hasText: 'Nothing to stand down' }), 'one copy was pulled on this screen').toContainText(REST_PULLED)
})

test('a backlog stand-down of a part-pulled order marked as sent elsewhere says sent, not only pulled', async ({ page }) => {
  const shipped = order({ status: 'Shipped - In Transit', wanted: 2, recorded: 1, progress: [PULLED_BEFORE] })
  await open(page, { orders: payloadOf([shipped], []) })
  await page.route(/\/orders\/close$/, (route) => route.fulfill(SENT_REST))
  await openStore(page)
  await page.locator('.orders-backlog').getByRole('button', { name: /Stand Down/ }).click()

  await expect(page.locator('.bn-toast', { hasText: 'already pulled' }), 'one order reads as one, and names what the other screen did').toContainText(
    'That order is already pulled, sent or closed.',
  )
})

/* A WHOLE ORDER THAT IS NOT SHIPPING HOLDS ITS PULLED CARDS BACK (`to_put_back`). The press names the cards pulled since
 * this screen read the order, and none that it already showed. */
const ONE_SINCE = 'Volcanion was already pulled. Put it back: it is listed under Put Back on this order.'
const TWO_SINCE = '2 cards were already pulled. Put them back: they are listed under Put Back on this order.'
for (const { what, shownPulled, copies, says } of [
  { what: 'one card pulled since the screen read it', shownPulled: 0, copies: 1, says: ONE_SINCE },
  { what: 'two cards pulled since the screen read it', shownPulled: 0, copies: 2, says: TWO_SINCE },
  { what: 'no card for a pull the screen already showed', shownPulled: 1, copies: 1, says: null },
]) {
  test(`Canceled or Refunded on a whole order says to put back ${what}`, async ({ page }) => {
    const row = { ...PULLED_BEFORE, recorded: shownPulled, outstanding: 2 - shownPulled, copies: shownPulled === 0 ? [] : ['cap-before'] }
    const at = { source: 'TCGplayer', number: ORDER_NUMBER, sku: SKU }
    await open(page, { orders: payloadOf([order({ wanted: 2, recorded: shownPulled, progress: [row] })], []) })
    await page.route(/\/orders\/close$/, (route) =>
      route.fulfill(closeAnswer(1, { reason: 'order_not_shipping', closed: [at], to_put_back: [{ ...at, copies }] })),
    )
    await openManage(page)
    await page.locator('.orders-manage-sheet').getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()

    const receipt = page.locator('.bn-toast-receipt')
    await expect(receipt, 'control: the order was stood down').toContainText('Nothing was marked sold.')
    if (says === null) await expect(receipt, 'a pull the screen showed is no news').not.toContainText('already pulled')
    else await expect(receipt, 'the receipt names the cards to put back').toContainText(says)
  })
}

/* A SALE UNDO REFUSED BECAUSE THE CARD WAS SOLD AGAIN is final. Its toast offers no press: the screen and the walk
 * read the store again by themselves. */
for (const by of ['its toast', 'the U key']) {
  test(`a sale Undo by ${by} that is refused as sold again offers no press, and the walk reads its plan again`, async ({ page }) => {
    const wire = await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan(), pull: SPARE_PULL })
    await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, { status: 409, code: 'sale_changed', message: 'The card was sold again.' })
    let plans = 0
    await page.route(/\/orders\/walk-plan$/, async (route) => {
      plans += 1
      await route.fallback()
    })
    await walkTakesKeys(page)
    await page.keyboard.press('1')
    await expect(page.locator('.bn-toast-receipt')).toBeVisible()
    await afterPaint(page)
    const before = plans
    if (by === 'the U key') {
      await page.getByRole('heading', { name: 'Orders' }).click()
      await page.keyboard.press('u')
    } else {
      await page.locator('.bn-toast-receipt button.bn-toast-action').click()
    }

    const refusal = page.locator('.bn-toast-refusal', { hasText: 'The card was not put back' })
    await expect(refusal, 'control: the refusal is said').toBeVisible()
    await expect.soft(refusal.locator('button.bn-toast-action'), 'no press that changes nothing').toHaveCount(0)
    await expect.poll(() => plans, 'the walk reads its places again').toBeGreaterThan(before)
  })
}

test('a stood-down order says "Stood down" in plain words, with the reason', async ({ page }) => {
  const done = order({ open: false, status: 'Cancelled', terminal: true })
  done.progress = [{ ...done.progress[0]!, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'not_shipping' }]
  await open(page, { orders: payloadOf([done], []) })
  await pickFacet(page, 'Show', /^Done/)
  await openManage(page)
  await expect(page.locator('.orders-manage-sheet .orders-order-stood')).toHaveText('Stood down, canceled or refunded')
})

test('a line already stood down in an open order says so, with nothing left to sell and no stand-down press', async ({ page }) => {
  /* The server still resolves a closed line with its outstanding count. */
  const gone = (sku: string, name: string) => line({ sku, reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, sold: 1, picks: [], line: { ...line().line, sku, name } })
  await open(page, {
    orders: payloadOf([halfClosedOrder()], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 2, lines: [gone(SKU, 'Volcanion'), gone(SIBLING_SKU, 'Sunrise')] }]),
  })
  await openManage(page)
  const lines = page.locator('.orders-manage-sheet .orders-line')
  const still = lines.filter({ hasText: 'Sunrise' })
  const closed = lines.filter({ hasText: 'Volcanion' })
  const presses = /Already Sent|Isn.t Shipping/
  await expect(still.getByRole('button', { name: presses }), 'control: the open line offers both presses').toHaveCount(2)
  await expect.soft(closed, 'the closed line is drawn and says it is stood down').toContainText(/stood down/i, { timeout: 2000 })
  await expect.soft(closed, 'the closed line has nothing remaining').not.toContainText(/[1-9]\d* remaining/i, { timeout: 2000 })
  await expect.soft(closed.getByRole('button', { name: presses }), 'the closed line offers no stand-down press').toHaveCount(0, { timeout: 2000 })
})

test('a refused stand-down says why inside the panel, with its code', async ({ page }) => {
  await open(page, { orders: twoOrderBuyer() })
  await page.route(/\/orders\/close$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'order_not_open', message: 'That order is already closed.' } }),
    }),
  )
  await openManage(page)
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.getByRole('button', { name: 'Stand down this order: already shipped' }).click()
  await expect(sheet.locator('.bn-notice')).toContainText('That order is already closed.')
  await expect(sheet.locator('.bn-notice')).toContainText('order_not_open')
  await expect(page.getByText('That order is already closed.', { exact: false }), 'said once, not also behind the sheet').toHaveCount(1)
})

test('the selected buyer\'s own orders stay reachable in Manage for stand-down, close-line and declare-kind', async ({ page }) => {
  const shortLine = line({ reason: 'no_copies_on_hand', owed: 1, wanted: 1, picks: [] })
  await open(page, { orders: payloadOf([order()], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [shortLine] }]) })
  await startWalk(page)
  await openManage(page)

  const sheet = page.locator('.orders-manage-sheet')
  await expect(sheet.locator('.orders-manage-orders')).toContainText(ORDER_NUMBER)
  await expect(sheet.locator('.orders-manage-orders')).toContainText('Volcanion')
})

/* --------------------------------------------------------------------------- the pane is inventory's */

test('the card pane is the photograph, the pick and every copy with its place and Mark sold (UX-169)', async ({ page }) => {
  /* THE PHOTOGRAPH DRAWS ONCE `rawCards` RESOLVES THE CURRENT ROW'S REAL `InventoryCard`, so the
     read is stubbed with a card at the plan's own box/index. */
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  await open(page, {
    orders: oneOpenOrder(),
    walkPlan: volcanionPlan(),
    inventoryCards: { '3/21': inventoryCard() },
  })

  const pane = page.locator('.browse-card')
  await expect(pane.locator('.browse-hero-name')).toContainText('Volcanion')
  await expect(pane.locator('.bn-photo')).toBeVisible()
  /* THE PHOTO DOES NOT LOAD, so the shared photo panel: one sentence, a Re-shoot link to the card
     on Inventory (no in-place control on this screen), and no address (`absent-photo.spec.ts`). */
  await expect(pane.locator('.bn-photo'), 'the pane does not say the photo did not load').toContainText(/did not load/i)
  await expect(pane.locator('.bn-photo'), 'a photo that did not load is called missing').not.toContainText(/missing/i)
  await expect(pane.locator('.bn-photo').getByRole('link', { name: /re-shoot/i })).toHaveAttribute('href', /#\/inventory\?box=3/)
  expect(await pane.locator('.bn-photo').innerText()).not.toMatch(/http|localhost|\/photo\//i)
  await expect(pane.locator('.orders-pick-chip')).toHaveText('Pick 1')
  /* THE COPIES ARE THE PANE'S, BESIDE THE PHOTOGRAPH, as Inventory's hero draws them (section 18): one row
     per copy at the stop, with Mark sold on it. */
  await expect(pane.locator('.card-locations-row')).toHaveCount(1)
  await expect(pane.getByRole('button', { name: /^Mark Sold/ }).first()).toBeVisible()

  /* THE REST IS `#/inventory`'s: no details table, no listing counts, and none of inventory's
     own editing actions (retire, move and re-shoot are Inventory-only, §13). */
  await expect(page.locator('.browse-details')).toHaveCount(0)
  await expect(pane).not.toContainText('Pushed')
  await expect(pane.getByRole('button', { name: 'Actions' })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'Retire' })).toHaveCount(0)
})

test("a departed card's head draws one separator between its facts", async ({ page }) => {
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  await open(page, {
    orders: oneOpenOrder(),
    walkPlan: volcanionPlan(),
    inventoryCards: { '3/21': inventoryCard({ photo: null, state: 'moved', set_name: 'Origins' }) },
  })

  const head = page.locator(`${CURRENT_PICK} .browse-hero-sub`)
  await expect(head, 'control: the card has left').toContainText('Moved')
  const facts = head.locator('.browse-hero-parts > span')
  await expect(facts, 'control: number, set and game').toHaveCount(3)
  const dots = await facts.evaluateAll((spans) => {
    const dot = (el: Element, at: '::before' | '::after') => (getComputedStyle(el, at).content.includes('·') ? 1 : 0)
    return spans.slice(1).map((span, i) => dot(spans[i]!, '::after') + dot(span, '::before'))
  })
  expect(dots, 'the separators drawn at each seam between two facts').toEqual([1, 1])
})

/** The walk card's On Hand figure: the lead figure beside Live and Market. The band draws no On Hand chip. */
function onHandFigureOf(card: Locator): Locator {
  return card.locator('.browse-hero-lead .browse-hero-fig').filter({ hasText: 'On Hand' })
}

/* THE WALK'S ON HAND IS ONE FIGURE, UNDER ONE NAME (.claude/rules/app.md, One count, one name). The plan carries only
   the copies still in the box, so a sold copy is never in a take. The lead figure says "On Hand"; the
   band's chip that repeated it is gone. Inventory's "Captured" for the same card counts the sold copy
   too (its own case). */
test('the walk card header shows one On Hand figure over the on-hand copies, and no Stored or Captured', async ({ page }) => {
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  const copies = [
    walkPlanCopy({ box: 3, index: 21, slot: 17, card: 17, capture_id: 'cap-a' }),
    walkPlanCopy({ box: 3, index: 22, slot: 18, card: 18, label: 'Box 3, Section 2, Card 18', capture_id: 'cap-b' }),
  ]
  await open(page, {
    orders: oneOpenOrder(),
    walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 2, copies })] })]),
  })

  const card = page.locator('.browse-card')
  await expect(card.locator('.browse-hero-side'), 'the walk draws one card figure band').toHaveCount(1)
  await expect(onHandFigureOf(card), 'the walk header draws exactly one On Hand figure').toHaveCount(1)
  await expect(onHandFigureOf(card).locator('.browse-hero-fig-value'), 'On Hand counts the two copies on hand').toHaveText('2')
  await expect(card.locator('.browse-hero-chip').filter({ hasText: 'On Hand' }), 'the band draws no On Hand chip beside the figure').toHaveCount(0)
  await expect(card.locator('.browse-hero-lead'), 'the walk header draws no Stored figure').not.toContainText('Stored')
  await expect(card.locator('.browse-hero-chip').filter({ hasText: 'Captured' }), 'the walk draws no Captured chip').toHaveCount(0)
})

/* A COPY THE WALK SELLS COMES OFF ITS ON HAND FIGURE AT ONCE. The walk re-reads its plan only when the
   window regains focus, so the figure must net out the copies this walk has recorded itself, and not
   wait for a read that may never come. No focus or visibility event is dispatched below. */
test('a copy the walk sells drops off the On Hand figure at once, with no focus or visibility re-read', async ({ page }) => {
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  const copies = [
    walkPlanCopy({ box: 3, index: 21, slot: 17, card: 17, capture_id: 'cap-a' }),
    walkPlanCopy({ box: 3, index: 22, slot: 18, card: 18, label: 'Box 3, Section 2, Card 18', capture_id: 'cap-b' }),
  ]
  const wire = await open(page, {
    orders: oneOpenOrder(),
    walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 2, copies })] })]),
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 1, places: [place()], sales: [] },
  })

  const onHand = onHandFigureOf(page.locator('.browse-card')).locator('.browse-hero-fig-value')
  await expect(onHand, 'the walk counts both copies on hand before any sale').toHaveText('2')

  /* THE WALK'S OWN CONTROL: the first copy row's Mark Sold in the pick pane sells the copy at box 3, index 21. */
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).first().click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length, 'the sale was not sent').toBe(1)
  expect(wire.find((one) => one.path.endsWith('/orders/pull'))?.body).toMatchObject({
    targets: [{ box: 3, index: 21, cid: 'cap-a' }],
  })

  await expect(onHand, 'the On Hand figure still counts the copy this walk just sold').toHaveText('1')
})

/* THE WORDING FIX (owner's ruling, 2026-09-25): "of Y" must never count a copy the store does
 * not have, and a short card says so in a few words rather than a sentence — "say what's
 * short but it's not intuitive to use so much verbiage." `wanted` is 3 across the walked
 * orders, ONE copy is on hand, so "of 3" would be the diagnosed lie (Rengar's own case). */
/** The plan's own shortage for a card three are owed of and one is in the boxes. */
const twoShortOf = (key: string, number: string): WalkPlanShort => ({ sku: SKU, name: 'Volcanion', wanted: 3, on_hand: 1, short: 2, for: [{ key, number, buyer: 'Ada Lovelace', owed: 3 }] })

test('a short card says "Pick 1" and "2 Short", never a wrong "of 3"', async ({ page }) => {
  const owing = order({
    wanted: 3,
    recorded: 0,
    progress: [
      {
        sku: SKU,
        wanted: 3,
        recorded: 0,
        outstanding: 3,
        over: 0,
        copies: [],
        at: null,
        by_hand: 0,
        reason: null,
        declared_kind: null,
        closed_at: null,
        closed_reason: null,
      },
    ],
  })
  await open(page, {
    orders: payloadOf(
      [owing],
      [{ key: owing.key, number: owing.number, complete: false, outstanding: 3, lines: [line({ wanted: 3, owed: 3, outstanding: 0, on_hand: 1 })] }],
    ),
    walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, for: [{ key: owing.key, number: owing.number, buyer: 'Ada Lovelace', owed: 3 }] })] })], [twoShortOf(owing.key, owing.number)]),
  })

  const pane = page.locator('.browse-card')
  await expect(pane.locator('.orders-pick-chip')).toContainText('Pick 1')
  await expect(pane.locator('.orders-pick-chip')).not.toContainText('of 3')
  await expect(pane.locator('.orders-pick-chip')).toContainText('2 Short', { ignoreCase: true })
  /* THE SECOND ROUND'S FINDING 7 — REAL SPACING, NEVER A CONCATENATED "Pick 12 short". A
   *  Pill sitting right after "Pick 1" with no text node between them reads as one run of
   *  characters to the accessibility tree exactly as it does on screen; `toHaveText` (whole
   *  string, not `toContainText`'s substring) is what would catch the missing space. */
  await expect(pane.locator('.orders-pick-chip')).toHaveText('Pick 1 2 Short', { ignoreCase: true })

  /* THE 390 HALF OF THIS CASE IS REMOVED, NOT ADAPTED (lane A3): it proved the walk-mode
   *  "thin" card row (`.orders-card-thin-meta` and siblings), which `WalkCardPane` drew and
   *  which is deleted with it (D304). The
   *  pane's own phone shape is lane A5's (Q4: the card in a sheet), which gets its own case. */
})

/* THE REVIEW ROUND'S FINDING 1, REPRODUCED AND GUARDED AT THE CLIENT. `types.ts` always
 * declared `closed_at`/`closed_reason` on `OrderLineProgress`, but the server's own builder
 * never sent them, so the real wire's progress row had NO such key at all — not `null`,
 * ABSENT. `row.closed_at !== null` then read `undefined !== null` as `true`, which is why
 * Rengar drew "Pick 1 of 1" with no short flag on the real store: every line looked stood
 * down. `server/capture_server.py:_order_progress` now always sends both keys (T11's own
 * `_progress_wire_carries_closed_fields` proves that half), and `owedBySku` here reads
 * `!= null` (loose) as a second, cheaper line of defence. This case builds the wire body BY
 * HAND, with the key left out entirely — `as unknown as OrdersPayload`, deliberately outside
 * `order()`'s own typed builder, which cannot express an absent required field — so a
 * regression in EITHER half turns this red. */
test('a progress row with no closed_at key at all is read as open, never as stood down', async ({ page }) => {
  const raw = {
    summary: '1 order',
    orders: [
      {
        key: `TCGplayer:${ORDER_NUMBER}`,
        source: 'TCGplayer',
        number: ORDER_NUMBER,
        placed_at: '2026-08-29T10:00:00+00:00',
        status: 'Ready to ship',
        first_seen: '2026-08-30T09:00:00+00:00',
        changed_at: null,
        buyer: 'Ada Lovelace',
        wanted: 3,
        recorded: 0,
        open: true,
        terminal: false,
        lines: [line().line],
        progress: [
          // NO `closed_at`, NO `closed_reason` — the real wire's own shape before the fix.
          { sku: SKU, wanted: 3, recorded: 0, outstanding: 3, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null },
        ],
      },
    ],
    resolution: {
      orders: [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 3, lines: [line({ wanted: 3, owed: 3, outstanding: 0, on_hand: 1 })] }],
      counts: { resolved: 1, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 },
    },
  }
  await open(page, {
    orders: raw as unknown as OrdersPayload,
    walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 1, for: [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed: 3 }] })] })], [twoShortOf(`TCGplayer:${ORDER_NUMBER}`, ORDER_NUMBER)]),
  })

  const pane = page.locator('.browse-card')
  await expect(pane.locator('.orders-pick-chip')).toContainText('2 Short', { ignoreCase: true })
})

/* THE REVIEW ROUND'S FINDING 3, THE REAL `pickOrderFor` DRIVEN THROUGH THE BROWSER — every
 * earlier fixture in this file put one order in a take's `for`, so the only proof that the
 * fewest-remaining-first rule works on more than one order was `harness/tests/t11_walk_plan.py`'s
 * OWN COPY of the rule in Python, which cannot exercise the TypeScript at all. Two orders, owing
 * 1 and 3 of one SKU, four copies on hand, four presses: the pull each press SENDS names the
 * order the rule picks, read off the wire body's `number` — never off a screen read, which
 * `pickOrderFor` itself could get wrong in a way nothing on screen would show. */
function twoOrderProgress(sku: string, wanted: number): OrderLineProgress {
  return { sku, wanted, recorded: 0, outstanding: wanted, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null }
}

test('four presses over two orders go to the order pickOrderFor names, smallest remaining first', async ({ page }) => {
  const orderA = order({ key: 'TCGplayer:A-1', number: 'A-1', buyer: 'Ada', placed_at: '2026-08-01T00:00:00+00:00', wanted: 1, recorded: 0, progress: [twoOrderProgress(SKU, 1)] })
  const orderB = order({ key: 'TCGplayer:B-2', number: 'B-2', buyer: 'Bea', placed_at: '2026-08-02T00:00:00+00:00', wanted: 3, recorded: 0, progress: [twoOrderProgress(SKU, 3)] })
  const copies = [0, 1, 2, 3].map((n) =>
    walkPlanCopy({ box: 3, index: 21 + n, capture_id: `cap-${n}`, key: `3/${21 + n}`, slot: 17 + n, card: 17 + n, label: `Box 3, Section 2, Card ${17 + n}` }),
  )
  const wire = await open(page, {
    orders: payloadOf(
      [orderA, orderB],
      [
        { key: orderA.key, number: orderA.number, complete: false, outstanding: 1, lines: [line({ order: orderA.number, order_key: orderA.key, wanted: 1, owed: 1, outstanding: 0, on_hand: 4 })] },
        { key: orderB.key, number: orderB.number, complete: false, outstanding: 3, lines: [line({ order: orderB.number, order_key: orderB.key, wanted: 3, owed: 3, outstanding: 0, on_hand: 4 })] },
      ],
    ),
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [
          walkPlanTake({
            wanted: 4,
            for: [
              { key: orderA.key, number: orderA.number, buyer: 'Ada', owed: 1 },
              { key: orderB.key, number: orderB.number, buyer: 'Bea', owed: 3 },
            ],
            copies,
          }),
        ],
      }),
    ]),
    pull: (body: unknown) => {
      const b = body as { source: string; number: string }
      return { undone: false, order_key: `${b.source}:${b.number}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
  })

  const markSold = page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ })
  for (let n = 0; n < 4; n++) {
    /* WAIT FOR THE BUTTON COUNT TO FALL, NOT ONLY FOR THE WIRE — the wire records a request
       the instant it fires, before the state update `onSell`'s own `then` makes lands, so a
       second `.first()` in the same tick could hit the SAME still-labelled copy twice. */
    await markSold.first().click()
    await expect.poll(() => markSold.count()).toBe(3 - n)
    await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(n + 1)
  }
  const numbers = wire.filter((one) => one.path.endsWith('/orders/pull')).map((one) => (one.body as { number: string }).number)
  expect(numbers).toEqual(['A-1', 'B-2', 'B-2', 'B-2'])
})

/* THE PLACED_AT TIE-BREAK — an order with NO `placed_at` must not win a tie against one that
 * has a real date. Two orders, both owing 1 (a genuine tie in remaining), one with no
 * `placed_at` at all: before this round's fix, `order.placed_at ?? ''` made the null order sort
 * as the "oldest" and win every time, since an empty string is lexically before any real
 * timestamp. */
test('a tie between two orders is not won by the one with no placed_at', async ({ page }) => {
  const dated = order({ key: 'TCGplayer:C-3', number: 'C-3', buyer: 'Cal', placed_at: '2026-08-01T00:00:00+00:00', wanted: 1, recorded: 0, progress: [twoOrderProgress(SKU, 1)] })
  const undated = order({ key: 'TCGplayer:D-4', number: 'D-4', buyer: 'Dee', placed_at: null, wanted: 1, recorded: 0, progress: [twoOrderProgress(SKU, 1)] })
  const wire = await open(page, {
    orders: payloadOf(
      [dated, undated],
      [
        { key: dated.key, number: dated.number, complete: false, outstanding: 1, lines: [line({ order: dated.number, order_key: dated.key, wanted: 1, owed: 1, outstanding: 0, on_hand: 2 })] },
        { key: undated.key, number: undated.number, complete: false, outstanding: 1, lines: [line({ order: undated.number, order_key: undated.key, wanted: 1, owed: 1, outstanding: 0, on_hand: 2 })] },
      ],
    ),
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [
          walkPlanTake({
            wanted: 2,
            for: [
              { key: undated.key, number: undated.number, buyer: 'Dee', owed: 1 },
              { key: dated.key, number: dated.number, buyer: 'Cal', owed: 1 },
            ],
            copies: [walkPlanCopy({ capture_id: 'cap-a' }), walkPlanCopy({ box: 5, index: 22, slot: 18, card: 18, label: 'Box 5, Section 2, Card 18', capture_id: 'cap-b', key: '5/22' })],
          }),
        ],
      }),
    ]),
    pull: (body: unknown) => {
      const b = body as { source: string; number: string }
      return { undone: false, order_key: `${b.source}:${b.number}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
  })

  await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).first().click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  const sent = wire.find((one) => one.path.endsWith('/orders/pull'))
  expect((sent?.body as { number: string }).number).toBe('C-3')
})

/* THE REVIEW ROUND'S FINDING 2, D171 — a toast/`U` undo must lower the walk's own tally, or a
 * LATER press against the same order can silently do nothing. One order wants 2, two copies:
 * sell the first, undo it with `U` (the toast's own fast path, never `undoCopy`), sell the
 * SAME copy again, then sell the second. Before this round's fix, the undone press's tally
 * entry was never removed, so by the fourth physical write the client believed 3 copies were
 * recorded against a line that wants 2 — one press too early — and `pickOrderFor` returned
 * `null` on the second copy's press. Nothing was sent and nothing was said. */
test('a toast/U undo lowers the walk tally, so a later press against the same order still lands', async ({ page }) => {
  /* The server lists no sold copy and asks for none of it: each read of the plan answers for the copies sold by then. */
  const sold = new Set<string>()
  const planNow = () => {
    const left = [
      walkPlanCopy({ capture_id: 'cap-a' }),
      walkPlanCopy({ box: 5, index: 22, slot: 18, card: 18, label: 'Box 5, Section 2, Card 18', capture_id: 'cap-b', key: '5/22' }),
    ].filter((copy) => !sold.has(copy.cid ?? ''))
    const owed = left.length
    return walkPlanOf([
      walkPlanStop({
        takes: [walkPlanTake({ wanted: owed, for: [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, buyer: 'Ada Lovelace', owed }], copies: left })],
      }),
    ])
  }
  const wire = await open(page, {
    pull: (body: unknown) => {
      const b = body as { undo?: boolean; targets: { cid: string }[] }
      for (const target of b.targets) {
        if (b.undo === true) sold.delete(target.cid)
        else sold.add(target.cid)
      }
      return b.undo === true
        ? { undone: true, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: -1, recorded: 0, outstanding: 2, places: [place()], sales: [] }
        : { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 1, places: [place()], sales: [] }
    },
    walkPlan: planNow,
  })
  const pulls = () => wire.filter((one) => one.path.endsWith('/orders/pull'))
  /* `markSold`'s OWN COUNT, NEVER THE WIRE ALONE, is what each step waits on: the wire records
     a request the instant it fires, before the state update the click's own `then` makes has
     landed, so polling `pulls().length` right after a click can race that update — exactly the
     trap `expect(locator).toHaveCount` (which retries) does not fall into. */
  const markSold = page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ })
  await expect(markSold).toHaveCount(2)

  // 1. Sell the first copy.
  await markSold.first().click()
  await expect(markSold).toHaveCount(1)
  await expect.poll(() => pulls().length).toBe(1)

  // 2. `U` undoes it — the toast's own fast path, never the row's own inline Undo. The copy
  // becomes sellable again, so the button count goes back up. Wait for the receipt first:
  // Orders ignores `U` while the pull is still in flight.
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect(markSold).toHaveCount(2)
  await expect.poll(() => pulls().length).toBe(2)
  expect(pulls()[1]?.body).toMatchObject({ undo: true })

  // 3. Sell the SAME copy again — accepted, same as before any of this.
  await markSold.first().click()
  await expect(markSold).toHaveCount(1)
  await expect.poll(() => pulls().length).toBe(3)

  // 4. Sell the second copy — THE PRESS THIS ROUND'S BUG SILENCED. If the tally never came
  // back down after step 2, the client believes 3 copies are already recorded against a line
  // that wants 2, `pickOrderFor` returns `null`, and this press sends nothing — the button
  // stays put and a toast names the refusal instead of the count reaching zero.
  await markSold.first().click()
  await expect(markSold).toHaveCount(0)
  await expect.poll(() => pulls().length).toBe(4)
  await expect(page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' })).toHaveCount(0)
})

/* THE SECOND ROUND'S FINDING 5, D171 AGAIN, OLDER THAN THIS BRANCH. The card pane offers Mark
 * sold on EVERY copy of the take (D212), not only the ones physically at this stop — but
 * `onSell` used to look the pressed copy up in `rows`, which flattens only `here: true` copies,
 * one per physical reach. A press on any OTHER copy (real, on hand, somewhere else in the
 * store) silently returned: no request, no toast. `currentRow.take` is now the anchor
 * regardless of which of its copies was pressed. */
test('a take holding a copy elsewhere still records the stop\'s own copy against the owing order', async ({ page }) => {
  const wire = await open(page, {
    orders: oneOpenOrder(),
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [
          walkPlanTake({
            wanted: 1,
            copies: [
              walkPlanCopy(), // the stop's own copy — box 3, index 21, here: true (default)
              walkPlanCopy({ box: 9, index: 99, capture_id: 'cap-elsewhere', key: '9/99', here: false }),
            ],
          }),
        ],
      }),
    ]),
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] },
  })

  /* THE WALK COLUMN DRAWS ONLY THE COPIES AT THE STOP (the owner's redesign: the card pane no longer
     lists every copy of the take), so the copy elsewhere has no row to press. The stop's own copy
     still records against the owing order. */
  const copies = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(copies).toHaveCount(1)
  await copies.nth(0).getByRole('button', { name: /^Mark Sold/ }).click()

  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  const sent = wire.find((one) => one.path.endsWith('/orders/pull'))
  expect(sent?.body).toMatchObject({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    targets: [{ box: 3, index: 21, cid: 'cap-a' }],
  })
})

/* THE SECOND ROUND'S FINDING 6 — the refusal sentence itself, on screen. `for: []` gives
 * `pickOrderFor` no ref to pick at all, so it returns `null` on the very first press: the case
 * this sentence exists for. */
test('pressing Mark sold with no order left to fill draws the refusal sentence, never nothing', async ({ page }) => {
  const wire = await open(page, {
    orders: oneOpenOrder(),
    walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ for: [] })] })]),
  })

  await page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ }).click()

  await expect(page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' })).toBeVisible()
  await expect(page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' }), 'no control is called Reload the walk').not.toContainText(/reload the walk/i)
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(0)
})

/* --------------------------------------------------------------------------------- Mark sold */

test('Mark sold records the copy against the owing order, and the order panel updates', async ({ page }) => {
  /* `open()`'s own `walkPlan`, not `stubWalkPlan` after it — the sole buyer selects itself on
     landing (§13), so the plan has to be this screen's FIRST answer (see that option's
     comment for the race a later stub loses).

     `orders` IS A FUNCTION, ANSWERING THE SOLD FIGURE ON THE SECOND READ. The order panel's own
     `sold` stat is `group.recorded`, off `GET /orders`'s own answer — not the walk's local
     tally — so `onWalkPull`'s post-write `Promise.all([reread(), rereadStore()])` has to see
     the copy recorded for the panel to move at all. A static payload here would leave `sold`
     at 0 forever, which is a fixture gap this case's own claim depends on closing, not a
     product one. */
  let readCalls = 0
  const wire = await open(page, {
    orders: () =>
      readCalls++ === 0
        ? oneOpenOrder()
        : payloadOf(
            [order({ recorded: 1 })],
            [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: true, outstanding: 0, lines: [line({ fulfilled: 1, outstanding: 0, sold: 1 })] }],
          ),
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] },
    walkPlan: volcanionPlan(),
  })

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()

  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBeGreaterThan(0)
  const sent = wire.find((one) => one.path.endsWith('/orders/pull'))
  expect(sent?.body).toMatchObject({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    targets: [{ box: 3, index: 21, cid: 'cap-a' }],
  })

  const stats = page.locator('.orders-panel-figures .bn-stat')
  await expect(stats.nth(2).locator('.bn-stat-label')).toHaveText('sold')
  await expect(stats.nth(2).locator('.bn-stat-value')).toHaveText('1')
})

/* ------------------------------------------------------------ a stop's title, one ruler */

test('a stop\'s title states the section\'s own count, never the box-wide span', async ({ page }) => {
  /* The rows under a stop read `#${place.card}`, the number WITHIN the section. The title used
     to draw the stop's `span`, `#12–#30`, counted across the whole BOX: two rulers on one
     screen, the defect `#/inventory`'s own section header had. This stop's section runs from
     box card 12 to 30 of a box of 133, closed, so it holds 19 cards, and its one row reads #7.
     Verified red first: on the old `stopTitle`, the title ends in the box-wide
     `#12–#30`. */
  await open(page, {
    walkPlan: walkPlanOf([
      walkPlanStop({
        section_name: 'Rares',
        span: { start: 12, end: 30 },
        takes: [walkPlanTake({ copies: [walkPlanCopy({ card: 7, place: { section_name: 'Rares', section_start: 12, section_end: 30 } })] })],
      }),
    ]),
  })
  await startWalk(page)

  const title = page.locator('.orders-walk-list .browse-secttitle').first()
  await expect(title).toHaveText('RB Epics, Section 2: Rares, 19 cards')
  await expect(page.locator('.orders-walk-list .orders-walk-slot').first()).toHaveText('#7')
})

/** WHERE A SECTION TITLE'S COUNT IS DRAWN, against the title's own box — the box that clips it.
 *  Measured off the TEXT with a Range, not off a count element, so the same probe reads a title
 *  drawn as one span (the old shape, where the ellipsis cut the count) and as two. `overflow` is
 *  how far the whole sentence runs past the box: above 0 means the name really was cut, so a
 *  green count is not a title that simply fit. */
async function sectionTitleFit(title: Locator, count: string): Promise<{ countInside: boolean; overflow: number; text: string }> {
  return title.evaluate((el, needle) => {
    const box = el.getBoundingClientRect()
    const all = document.createRange()
    all.selectNodeContents(el)
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let countInside = false
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = (node.textContent ?? '').indexOf(needle)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + needle.length)
      const r = range.getBoundingClientRect()
      countInside = r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5
    }
    return { countInside, overflow: all.getBoundingClientRect().width - box.width, text: el.textContent ?? '' }
  }, count)
}

test('a long section name is drawn whole, and its count is said once, at 820', async ({ page }) => {
  /* THE COUNT IS THE FACT A HAND CHECKS THE ROWS AGAINST, so a narrow rail cuts the NAME and
     keeps `19 cards` whole (`SectionTitle.tsx`). Verified red first: on the one-span title the
     ellipsis cut the END of the sentence, which is the count. */
  await setViewport(page, { width: 820, height: 1180 })
  await open(page, {
    walkPlan: walkPlanOf([
      walkPlanStop({
        section_name: 'Holographic promos from the vintage binder',
        takes: [walkPlanTake({ copies: [walkPlanCopy({ card: 7, place: { section_name: 'Holographic promos from the vintage binder', section_start: 12, section_end: 30 } })] })],
      }),
    ]),
  })
  await startWalk(page)

  const title = page.locator('.orders-walk-list .browse-secttitle').first()
  await expect(title).toHaveText('RB Epics, Section 2: Holographic promos from the vintage binder, 19 cards')
  /* THE OWNER'S RULING, LOC-21: the section's name is the label on its divider, so it is never cut;
     it wraps. The count is the pill's, and the title only speaks it (\`.bn-sr\`). */
  const fit = await sectionTitleFit(title.locator('.browse-secttitle-head'), 'vintage binder')
  expect(fit.overflow).toBeLessThanOrEqual(0.5)
  await expect(title.locator('.browse-secttitle-count')).toHaveClass(/bn-sr/)
})

test('the walk column keeps the box name readable beside the action cell, at 820', async ({ page }) => {
  /* SCREEN PASS F5: the action cell reserves 169px (D313) and the walk column is 220px, so the
     row's `1fr` track was 3px and "RB Epics" drew as one character. */
  await setViewport(page, { width: 820, height: 1180 })
  await open(page, { orders: threeBuyerPayload(), walkPlan: walkPlanOf([walkPlanStop({})]) })
  await page.locator('.orders-index-item').first().locator('.orders-index-tick input').check()
  const box = page.locator('.orders-cardcol .card-locations-row .card-locations-identity-box').first()
  await expect(box).toBeVisible()
  const full = await box.evaluate((el) => ({ shown: el.getBoundingClientRect().width, needed: el.scrollWidth }))
  expect(full.shown, 'the box name was cut to a sliver').toBeGreaterThanOrEqual(Math.min(full.needed, 60))
})

/* ------------------------------------------------------------------- the trap: no re-sort */

test('a sale does not re-sort the walk list, and this section leads', async ({ page }) => {
  /* THE TRAP THIS SCREEN'S OWN BRIEF NAMED FIRST: `CardLocations` re-sorts by fullest section
     on every render UNLESS `preserveOrder` is passed. This case builds a plan whose SECOND
     section (box 5) would sort ahead of the first (box 3) under that rule — box 5's take
     starts with more on-hand copies — then sells the first row's own copy and asserts the
     section order and the row order are both exactly as the plan sent them, before and after.
     Verified red first: dropping `preserveOrder` from `WalkMainPane`'s `CardLocations` call
     turns this case red, because the sale then sorts the just-sold copy's section behind the
     section that still has more on hand. */
  const denseSecondSection = walkPlanOf([
    walkPlanStop({ key: 'box/3/section/2', box: 3, box_name: 'RB Epics', section: 2 }),
    walkPlanStop({
      key: 'box/5/section/1',
      box: 5,
      box_name: 'Box Five',
      section: 1,
      order: 2,
      span: { start: 1, end: 10 },
      takes: [
        walkPlanTake({
          sku: SECOND_SKU,
          name: 'Sunrise',
          for: [{ key: secondBuyerKey, number: SECOND_BUYER_ORDER, buyer: 'Nora Second', owed: 1 }],
          copies: [walkPlanCopy({ box: 5, index: 9, slot: 1, card: 1, capture_id: 'cap-second', label: 'Box 5, Section 1, Card 1' })],
        }),
      ],
    }),
  ])
  const { payload } = secondBuyerPayload()
  await open(page, {
    orders: payload,
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] },
  })
  await stubWalkPlan(page, denseSecondSection)
  await startWalk(page)
  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')

  /* HIDE SOLD DEFAULTS ON (D132, reused for the walk by §13's override — no new key). Turned
     off here on purpose: this case is about ORDER, not visibility, and the sold row disappearing
     under the default is a second, true, and unrelated claim that would otherwise make `before`
     and `after` differ for a reason this case is not naming. */
  await page.getByRole('button', { name: /^Picked/ }).click()

  const order = page.locator('.orders-walk-list .browse-secttitle-head, .orders-walk-list .orders-walk-name')
  const counts = page.locator('.orders-walk-list .browse-secttitle-count')
  const before = await order.allTextContents()
  await expect(counts, 'before the sale both sections say their count').toHaveCount(2)

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  /* UN-6 REBUILD: the pane no longer advances itself. Wait for the sale to land (the row's
     own control reads Undo), then step forward on purpose — the same door the operator has. */
  await expect(page.locator(CURRENT_PICK).getByRole('button', { name: /^Undo/ })).toBeVisible()
  await page.keyboard.press('j')
  await expect
    .poll(async () => (await page.locator('.browse-card .browse-hero-name').textContent()) ?? '')
    .not.toBe('Volcanion')

  await expect(counts, 'the section with every copy sold says no count; the other keeps its own').toHaveCount(1)
  expect(await order.allTextContents()).toEqual(before)
})

/* ---------------------------------------------------------------- the sidebar-review "Should" pass */

test('the buyer search is the filter bar\'s SearchField, one height with its facets, and "/" jumps into it', async ({ page }) => {
  /* S1 — Orders' own search used to be a raw 28px input. `SearchField` is the shared
   *  component `#/inventory`, `#/revenue` and the Fulfiller's screen all reach for; this
   *  asserts the box itself clears the 40px floor and that the owner's "/" hotkey (off on
   *  every other input, per `SearchField`'s own guard) lands in it. */
  await open(page, { orders: threeBuyerPayload() })
  /* ONE ROW OF ONE HEIGHT (UX-217): the search and every facet trigger stand the same height. */
  const box = page.locator('.bn-filterbar-search .search-field-box')
  await expect(box).toBeVisible()
  const height = await box.evaluate((el) => el.getBoundingClientRect().height)
  const facet = page.locator(`${VIEW} .bn-filterbar-trigger`)
  const facetHeight = await facet.evaluate((el) => el.getBoundingClientRect().height)
  expect(Math.abs(height - facetHeight)).toBeLessThanOrEqual(1)

  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('/')
  await expect(page.locator('.bn-filterbar-search .search-field-input')).toBeFocused()
})

test('the selected buyer row draws a spine, not a ring', async ({ page }) => {
  /* S4, D50 — one grammar with `#/inventory`'s own `.orders-walk-press`/`.browse-boxcell`: a tint
   *  plus an accent spine (`::before`, opacity/scale toggled), never a `box-shadow` ring. */
  await open(page, { orders: threeBuyerPayload() })
  /* THE SELECTED UNIT IS THE WHOLE ITEM, checkbox included: the row is inside it, and it carries the spine. */
  await expect(page.locator('.orders-index-row[aria-current="true"]')).toHaveCount(1)
  const selected = page.locator('.orders-index-item.is-selected')
  await expect(selected).toHaveCount(1)
  await expect(selected.locator('.orders-index-row[aria-current="true"]')).toHaveCount(1)
  const before = await selected.evaluate((el) => {
    const style = getComputedStyle(el, '::before')
    return { opacity: style.opacity, background: style.backgroundColor, position: style.position }
  })
  expect(before.opacity).toBe('1')
  expect(before.position).toBe('absolute')
  expect(before.background).not.toBe('rgba(0, 0, 0, 0)')
  const ownStyle = await selected.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(ownStyle).toBe('none')
})

test('the walk folds every section at once, and Picked carries a count', async ({ page }) => {
  /* Owner ruling (walk above buyers): the fold-all press is back, as it was before the strip. Folded, every
   *  section header is in view at once; one header opens its cards; the press again opens them all.
   *  Contract for the builder: a button in `.orders-walk-tools` named /sections$/, "Fold 2 sections" then
   *  "Open 2 sections", and a press on a `.orders-walk-sect` header toggles that one section. */
  await setViewport(page, { width: 1440, height: 700 })
  await open(page, {
    orders: secondBuyerPayload().payload,
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] },
  })
  await stubWalkPlan(page, bothPlan())
  await startWalk(page)
  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')

  const tools = page.locator('.orders-walk-tools')
  const fold = tools.getByRole('button', { name: /Sections$/ })
  await expect(fold).toHaveText('Fold 2 Sections')
  await expect(page.locator('.orders-walk-rows')).toHaveCount(2)
  await fold.click()
  await expect(page.locator('.orders-walk-rows')).toHaveCount(0)
  await expect(page.locator('.orders-walk-press')).toHaveCount(0)
  await expect(fold).toHaveText('Open 2 Sections')
  await expect(page.locator('.orders-walk-sect')).toHaveCount(2)
  for (const head of await page.locator('.orders-walk-sect').all()) await expect(head).toBeInViewport()
  await expect(tools.getByRole('button', { name: /^Picked/ })).toContainText('0')

  await page.locator('.orders-walk-sect').first().click()
  await expect(page.locator('.orders-walk-rows')).toHaveCount(1)
  await expect(page.locator('.orders-walk-press')).toHaveCount(1)
  await expect(page.locator('.orders-walk-list')).toContainText('Volcanion')
  await expect(page.locator('.orders-walk-list')).not.toContainText('Sunrise')

  await fold.click()
  await expect(page.locator('.orders-walk-rows')).toHaveCount(2)

  const hide = tools.getByRole('button', { name: /^Picked/ })
  await expect(hide).toContainText('0')
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator(CURRENT_PICK).getByRole('button', { name: /^Undo/ })).toBeVisible()
  /* Hide picked is on: the sold row stays drawn, so the toggle hides none. Off, it says what a press would hide. */
  await expect(hide).toContainText('0')
  await hide.click()
  await expect(hide).toContainText('1')
})

test('the walk re-reads its plan once when the window regains focus, and the Live figure updates', async ({ page }) => {
  const at = new Date(Date.now() - 60_000).toISOString()
  await open(page, { orders: oneOpenOrder(), walkPlan: volcanionPlan() })
  const live = page.locator('.browse-card .browse-hero-fig-live')
  await expect(live).toContainText('not read')

  const read = walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ listed: { pushed: 0, staged: 0, live: 3 }, live_as_of: at })] })])
  const calls = await stubWalkPlan(page, read)
  await expect.poll(() => calls.calls()).toBe(0)

  /* One return: the window gains focus and the tab becomes visible, as a real return fires both. */
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => calls.calls(), 'the walk did not re-read on return').toBe(1)
  await expect(live.locator('.browse-hero-fig-value')).toHaveText('3')
  await expect(live).not.toContainText('not read')

  /* A read per return, never a poll: a second return reads once more, and the count is exact. */
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => calls.calls()).toBe(2)
})

test('a focus re-read with a changed plan keeps Hide picked and the folded section; a new buyer selection may reset them', async ({ page }) => {
  await open(page, {
    orders: secondBuyerPayload().payload,
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] },
  })
  await stubWalkPlan(page, bothPlan())
  await startWalk(page)
  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')

  const hide = page.locator('.orders-walk-tools').getByRole('button', { name: /^Picked/ })
  /* Hide picked folds at the PRESS: sell Volcanion with it off, then press it on, so that line is folded away. */
  if ((await hide.getAttribute('aria-pressed')) === 'true') await hide.click()
  await expect(hide).toHaveAttribute('aria-pressed', 'false')
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator(CURRENT_PICK).getByRole('button', { name: /^Undo/ })).toBeVisible()
  await hide.click()
  await expect(hide).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.orders-walk-line')).toHaveCount(1)
  await expect(page.locator('.orders-walk-list')).not.toContainText('Volcanion')
  await page.locator('.orders-walk-sect').first().click()
  await expect(page.locator('.orders-walk-rows')).toHaveCount(0)

  /* Same buyers, a Live figure changed elsewhere. */
  const at = new Date(Date.now() - 60_000).toISOString()
  const changed = bothPlan()
  const take = changed.stops[0]!.takes[0]!
  const calls = await stubWalkPlan(page, {
    ...changed,
    stops: [{ ...changed.stops[0]!, takes: [{ ...take, listed: { pushed: 0, staged: 0, live: 4 }, live_as_of: at }] }, ...changed.stops.slice(1)],
  })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => calls.calls(), 'the walk did not re-read on return').toBe(1)
  await expect(hide).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.orders-walk-rows')).toHaveCount(0)
  await page.locator('.orders-walk-sect').first().click()
  await expect(page.locator('.orders-walk-line')).toHaveCount(1)
  await expect(page.locator('.orders-walk-list'), 'the picked line came back after the re-read').not.toContainText('Volcanion')

  /* Guard: a new buyer selection may reset them, so it is only asserted that the walk follows the selection. */
  await page.locator('.orders-index-row', { hasText: 'Nora Second' }).click()
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')
})

test('the ORDER id stays on one line and in the mono face, however long it is', async ({ page }) => {
  /* S8, D221 — `.orders-panel-order` was built for "Box 3" and wrapped a real order id
   *  mid-identifier; the id now gets its own nowrap/ellipsis span in the mono face. */
  const longId = 'A2FFC195-0000F4-006AC'
  const rows = [
    order({
      key: `TCGplayer:${longId}`,
      number: longId,
      buyer: 'Alice',
      lines: [line({ order: longId, order_key: `TCGplayer:${longId}` }).line],
    }),
  ]
  const resolved = [
    { key: rows[0]!.key, number: longId, complete: false, outstanding: 1, lines: [line({ order: longId, order_key: rows[0]!.key })] },
  ]
  await open(page, { orders: payloadOf(rows, resolved) })
  const idSpan = page.locator('.orders-buyer-order-id')
  await expect(idSpan).toHaveText(longId)
  const box = await idSpan.evaluate((el) => el.getBoundingClientRect())
  expect(box.height).toBeLessThan(24)
  const style = await idSpan.evaluate((el) => getComputedStyle(el))
  expect(style.whiteSpace).toBe('nowrap')
  expect(style.fontFamily).toContain('JetBrains')
})


/* --------------------------------------------------------------------------- J/K, auto-advance */

test('J steps to the next card in the walk list, K steps back', async ({ page }) => {
  await open(page, { orders: secondBuyerPayload().payload })
  await stubWalkPlan(page, bothPlan())
  await startWalk(page)
  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')

  /* THE HAND IS ON THE PAGE HEADING, NOT ON THE TICK CHECKBOX — `check()` leaves focus on the
     checkbox `<input>` it clicked, and `J`/`K`'s own listener yields to ANY `INPUT`, checkbox
     included, the same guard `U`'s own case moves off a field for. */
  await page.getByRole('heading', { name: 'Orders' }).click()

  const first = await page.locator('.browse-card .browse-hero-name').textContent()
  await page.keyboard.press('j')
  await expect
    .poll(async () => page.locator('.browse-card .browse-hero-name').textContent())
    .not.toBe(first)
  const second = await page.locator('.browse-card .browse-hero-name').textContent()

  await page.keyboard.press('k')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText(first ?? '')
  expect(second).not.toBe(first)
})

test('a sale never advances the pane on its own (UN-6 rebuild): the operator steps to the next card with J', async ({ page }) => {
  /* THIS CASE USED TO ASSERT THE OPPOSITE — that Volcanion's own `wanted: 1` being satisfied
   * lit Sunrise "without a press beyond the sale itself." That auto-advance was UN-6's real
   * defect (the Opus review round, `docs/specs/undo.md` §11.3): the new card's own button
   * landed exactly where the finger had been. The rebuilt walk never changes `current` on a
   * sale — the sold row's own control turns into `Undo` in place (D57), and the operator steps
   * on their own, `J`/`K` (§13), the same door every other advance already used. */
  const wire = await open(page, {
    orders: secondBuyerPayload().payload,
    pull: { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] },
  })
  await stubWalkPlan(page, bothPlan())
  await startWalk(page)
  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')

  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect
    .poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length)
    .toBeGreaterThan(0)

  /* Volcanion stays, its own row now reading Undo — no auto-advance. */
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')
  await expect(page.locator(CURRENT_PICK).getByRole('button', { name: /^Undo/ })).toBeVisible()

  /* The operator's own press moves the walk on. */
  await page.keyboard.press('j')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Sunrise')
})

/* THE REVIEW ROUND'S FINDING 4 (LOW, older than this branch): `satisfied` in `onSell` compared
 * the WHOLE CARD's tally against ONE STOP's own `wanted` — `totalRecorded(take.sku)` summed
 * every order's recorded copies for the SKU across every stop, so a SKU split across two stops
 * (D212's own case: Mirror Image, one copy at the first section and three at the second) read
 * as satisfied after only 2 of the second stop's own 3 picks, because the first stop's already-
 * recorded copy was still in the sum. The walk pane then lit a THIRD card early, while the
 * second stop's own third copy sat unpicked. The fix scopes the count to THIS TAKE's own "here"
 * copies (this stop's physical reach) — never the sku-wide tally. */
test('a SKU split across two stops does not advance early — the second stop needs all its own picks', async ({ page }) => {
  const firstOrder = order({ key: 'TCGplayer:M-1', number: 'M-1', buyer: 'James', progress: [{ sku: SKU, wanted: 1, recorded: 0, outstanding: 1, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null }] })
  const secondOrder = order({ key: 'TCGplayer:M-2', number: 'M-2', buyer: 'Konstantinos', progress: [{ sku: SKU, wanted: 3, recorded: 0, outstanding: 3, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null }] })
  const thirdOrder = order({ key: 'TCGplayer:R-3', number: 'R-3', buyer: 'Eric', progress: [{ sku: SECOND_SKU, wanted: 1, recorded: 0, outstanding: 1, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null }] })
  const wire = await open(page, {
    orders: payloadOf(
      [firstOrder, secondOrder, thirdOrder],
      [
        { key: firstOrder.key, number: firstOrder.number, complete: false, outstanding: 1, lines: [line({ order: firstOrder.number, order_key: firstOrder.key, wanted: 1, owed: 1, outstanding: 0, on_hand: 4 })] },
        { key: secondOrder.key, number: secondOrder.number, complete: false, outstanding: 3, lines: [line({ order: secondOrder.number, order_key: secondOrder.key, wanted: 3, owed: 3, outstanding: 0, on_hand: 4 })] },
        { key: thirdOrder.key, number: thirdOrder.number, complete: false, outstanding: 1, lines: [line({ order: thirdOrder.number, order_key: thirdOrder.key, sku: SECOND_SKU, wanted: 1, owed: 1, outstanding: 0, on_hand: 1, line: { ...line().line, sku: SECOND_SKU, name: 'Riposte' } })] },
      ],
    ),
    walkPlan: walkPlanOf([
      walkPlanStop({
        key: 'box/3/section/6', box: 3, section: 6,
        takes: [walkPlanTake({ wanted: 1, for: [{ key: firstOrder.key, number: firstOrder.number, buyer: 'James', owed: 1 }], copies: [walkPlanCopy({ box: 3, index: 6, capture_id: 'cap-a', key: '3/6' })] })],
      }),
      walkPlanStop({
        key: 'box/4/section/1', box: 4, section: 1,
        takes: [walkPlanTake({
          wanted: 3,
          for: [{ key: secondOrder.key, number: secondOrder.number, buyer: 'Konstantinos', owed: 3 }],
          copies: [
            walkPlanCopy({ box: 4, index: 1, capture_id: 'cap-b', key: '4/1' }),
            walkPlanCopy({ box: 4, index: 2, capture_id: 'cap-c', key: '4/2' }),
            walkPlanCopy({ box: 4, index: 3, capture_id: 'cap-d', key: '4/3' }),
          ],
        })],
      }),
      walkPlanStop({
        key: 'box/4/section/2', box: 4, section: 2,
        takes: [walkPlanTake({
          sku: SECOND_SKU, name: 'Riposte', number_display: '030',
          wanted: 1, for: [{ key: thirdOrder.key, number: thirdOrder.number, buyer: 'Eric', owed: 1 }],
          copies: [walkPlanCopy({ box: 4, index: 4, capture_id: 'cap-e', key: '4/4' })],
        })],
      }),
    ]),
    pull: (body: unknown) => {
      const b = body as { source: string; number: string }
      return { undone: false, order_key: `${b.source}:${b.number}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
  })
  const pulls = () => wire.filter((one) => one.path.endsWith('/orders/pull'))
  /* UN-6 REBUILD (the Opus review round): the pane no longer advances itself between stops —
     the sold copy's own row turns into Undo in place, and the operator steps on their own
     press (J). This case used to assert the deleted auto-advance; it now asserts the per-stop
     `satisfied` calculation walk-fix built (finding 4: a SKU split across two stops is judged
     by THIS stop's own copies, never a store-wide tally) still holds, over the pull count and
     the row that reads Undo, without depending on the pane switching on its own. */
  const undoBtn = page.locator(CURRENT_PICK).getByRole('button', { name: /^Undo/ })
  const markSold = page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Mark Sold/ })
  await expect(markSold).toHaveCount(1)

  // James's own single copy — its own stop, fully satisfied on its own.
  await markSold.first().click()
  await expect(undoBtn).toBeVisible()
  await expect.poll(() => pulls().length).toBe(1)
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')

  // The operator steps to Konstantinos's own stop — all three copies still unsold.
  await page.keyboard.press('j')
  await expect(markSold).toHaveCount(3)
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')

  // Two of Konstantinos's own three sold, in place — the pane stays put either way.
  await markSold.first().click()
  await expect.poll(() => pulls().length).toBe(2)
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')
  await markSold.first().click()
  await expect.poll(() => pulls().length).toBe(3)
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')

  // The THIRD of Konstantinos's own three — the second stop is genuinely done now, its own
  // per-stop tally (finding 4) rather than a store-wide count of the SKU.
  await markSold.first().click()
  await expect.poll(() => pulls().length).toBe(4)
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')

  // The operator steps to Riposte's own stop, whose one copy is the only Mark-sold left.
  // `current` never moved off Konstantinos's FIRST row while the three sales landed (UN-6:
  // selling never touches it), so this steps past his own other two rows first.
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Riposte')
  await expect(markSold).toHaveCount(1)
})

/* --------------------------------------------------------------------------------- the words */

test('drawer, pull, stop and take do not appear anywhere on the screen — Mark sold and all pulled do', async ({ page }) => {
  const satisfied = order({ wanted: 2, recorded: 2 })
  await open(page, {
    orders: payloadOf([satisfied, order({ key: secondBuyerKey, number: SECOND_BUYER_ORDER })], [
      { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: true, outstanding: 0, lines: [line({ reason: 'resolved', owed: 0 })] },
      { key: secondBuyerKey, number: SECOND_BUYER_ORDER, complete: false, outstanding: 1, lines: [line({ order: SECOND_BUYER_ORDER, order_key: secondBuyerKey })] },
    ]),
  })
  await stubWalkPlan(page, volcanionPlan())
  await startWalk(page)

  const text = (await page.locator('main.orders').innerText()).toLowerCase()
  for (const banned of ['drawer', 'stop', 'take']) {
    expect(text, `"${banned}" must not appear on #/orders`).not.toMatch(new RegExp(`\\b${banned}\\b`))
  }
  /* "pull" survives only inside the Fulfiller hand-off's own name, "Cards to pull" — that
     screen's real title, quoted rather than reworded. Nowhere else. */
  const pullMatches = text.match(/\bpull\w*/g) ?? []
  for (const match of pullMatches) {
    expect(['pull'].includes(match) && text.includes('cards to pull'), `unexpected "${match}"`).toBe(true)
  }
  expect(text).not.toContain('all pulled')
})

test('a done buyer row counts what was sold, never "all pulled"', async ({ page }) => {
  const satisfied = order({ wanted: 2, recorded: 2, open: false })
  await open(page, { orders: payloadOf([satisfied], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: true, outstanding: 0, lines: [line({ reason: 'resolved', owed: 0 })] }]) })
  await pickFacet(page, 'Show', /^Done/)
  await expect(page.locator('.orders-index-row')).toContainText('2 sold')
  await expect(page.locator('.orders-index-row')).not.toContainText('all pulled')
})

/* ------------------------------------------------------------------------- #/inventory, unchanged */

test('#/inventory renders its own known shell unchanged by any of this', async ({ page }) => {
  /* NOT A FULL RE-PROOF OF #/inventory — `app/tests/inventory.spec.ts` is that, and it is
     asserted to pass UNCHANGED alongside this file (`make design-check`'s own report). This is
     the light DOM-signature this file owns: the route resolves, and the exact class names
     `CardHero.tsx`'s extraction reads back off `BoxBrowse.tsx` are still the ones on screen —
     proof the shared file did not change what `#/inventory` draws, only where the code that
     draws it lives. */
  /* THE SHELL'S OWN BACKGROUND READS, on every route — `/queues` and `/orders` feed the sidebar's
     own badges, unrelated to this screen, and a landed box fetches its own detail
     (`/inventory/<n>`). None of this is `open()`'s own helper (this case does not carry a
     fixture worth one route table), so they are stubbed by hand here, the same way `?order=`'s
     own case above does for `#/orders`. */
  // Inventory's Deleted boxes shelf reads the burial lines; this store has none.
  await page.route(/\/graveyard(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"departed":[]}' }))
  await page.route(/\/queues$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"review":[],"parked":[]}' }),
  )
  await page.route(/\/orders$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(oneOpenOrder()) }),
  )
  await page.route(/\/boxes(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        boxes: [{ box: 1, name: 'Box 1', state: 'open', cards: 1, sold: 0, retired: 0, moved: 0, sections_detail: [] }],
        facets: { games: [], sets: {}, rarities: {} },
      }),
    }),
  )
  /* ONE CARD, IN BOX 1 — `BoxBrowse.tsx` draws its own "No cards captured yet" empty state
     over zero cards, which is a real and different screen from the one this case checks. */
  const oneCard = inventoryCard({ box: 1, index: 1, label: 'Box 1, Section 1, Card 1', section: 1, card: 1 })
  await page.route(/\/inventory$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 2, cards: { '1/1': oneCard } }) }),
  )
  await page.route(/\/inventory\/\d+$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 2, cards: { '1/1': oneCard } }) }),
  )
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  await page.route(/\/pipeline\/runs$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"runs":[]}' }),
  )
  await page.goto('/#/inventory')
  await expect(page.locator('main.inventory')).toBeVisible()
  await expect(page.locator('.browse-body')).toHaveCount(1)
  await expect(page.locator('.browse-map')).toHaveCount(1)
  await expect(page.locator('.browse-boxes.bn-panel')).toHaveCount(1)
})


/* ------------------------------------------------------------------ the counts (UX-167, UX-168) */

/** Six open buyers owing 21 copies between them, and thirty done buyers: a long history. */
function historyPayload(): OrdersPayload {
  const owing = [2, 3, 4, 5, 3, 4] // 21 copies
  const openRows = owing.map((wanted, i) => {
    const num = `OPEN-${i}`
    return order({
      key: `TCGplayer:${num}`,
      number: num,
      buyer: `Open Buyer ${i}`,
      wanted,
      recorded: 0,
      progress: progressOf({ wanted, recorded: 0 }),
      lines: [line({ order: num, order_key: `TCGplayer:${num}` }).line],
    })
  })
  const doneRows = Array.from({ length: 30 }, (_, i) => {
    const num = `DONE-${i}`
    return order({
      key: `TCGplayer:${num}`,
      number: num,
      buyer: `Done Buyer ${i}`,
      wanted: 1,
      recorded: 1,
      open: false,
      placed_at: '2025-01-01T00:00:00+00:00',
      progress: progressOf({ wanted: 1, recorded: 1 }),
    })
  })
  const resolved = openRows.map((one, i) => ({
    key: one.key,
    number: one.number,
    complete: false,
    outstanding: 0,
    /* Every order wants the same card, and the boxes hold a copy for each of the 21 owed. */
    lines: [line({ order: one.number, order_key: one.key, owed: owing[i]!, wanted: owing[i]!, on_hand: 21 })],
  }))
  return payloadOf([...openRows, ...doneRows], resolved)
}

test('the verdict counts copies and buyers over the same open orders (UX-167)', async ({ page }) => {
  /* THE DEFECT: lines over the open orders, buyers over every order in the ledger, so a long
     history read "611 lines across 806 buyers". Thirty done buyers must not reach the count. */
  /* A SHIPPED ORDER THAT STILL OWES COPIES is not open (D063): it is under Done and counts in no figure. */
  const history = historyPayload()
  const shippedLine = line({ order: 'SHIPPED-1', order_key: 'TCGplayer:SHIPPED-1', reason: 'short', owed: 9, wanted: 9, on_hand: 4, outstanding: 5 })
  const shipped = order({ key: 'TCGplayer:SHIPPED-1', number: 'SHIPPED-1', buyer: 'Shipped Buyer', status: 'Shipped - In Transit', open: false, terminal: true, wanted: 9, recorded: 0, progress: progressOf({ wanted: 9, recorded: 0 }), lines: [shippedLine.line] })
  await open(page, {
    orders: payloadOf(
      [...history.orders, shipped],
      [...history.resolution.orders, { key: shipped.key, number: shipped.number, complete: false, outstanding: 5, lines: [shippedLine] }],
    ),
  })
  /* THE HEADLINE IS A STAT ROW (the owner's ruling): each figure over its own unit, all four
     always drawn, a zero included. */
  const stats = page.locator(`${VIEW} .bn-verdict .bn-stat`)
  await expect(stats.locator('.bn-stat-label')).toHaveText(['copies owed', 'buyers', 'to pick', 'not in boxes'])
  await expect(stats.locator('.bn-stat-value'), 'the headline counts the open orders only').toHaveText(['21', '6', '21', '0'])
  await expect(page.locator('.orders-index-row'), 'the list holds the buyers the headline counts').toHaveCount(6)
  /* THE UNIT IS SAID ONCE: a row carries the number only. */
  await expect(page.locator('.orders-index-figure').first()).toHaveText(/^\d+$/)
  await showDoneOnly(page)
  await expect(page.locator('.orders-index-row', { hasText: 'Shipped Buyer' }), 'the shipped order is under Done').toHaveCount(1)
})

test('not in boxes counts the copies that cannot be pulled, so to pick is the walk (UX-168)', async ({ page }) => {
  /* One line wants 2 and the store holds 1: one copy is missing, not two. */
  const shortLine = line({ reason: 'short', owed: 2, wanted: 2, on_hand: 1, fulfilled: 1, outstanding: 1 })
  await open(page, {
    orders: payloadOf(
      [order({ wanted: 2, recorded: 0, progress: progressOf({ wanted: 2, recorded: 0 }) })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [shortLine] }],
    ),
  })
  const stats = page.locator('.orders-panel-figures .bn-stat')
  await expect(stats.nth(0).locator('.bn-stat-label')).toHaveText('to pick')
  await expect(stats.nth(0).locator('.bn-stat-value')).toHaveText('1')
  await expect(stats.nth(1).locator('.bn-stat-label')).toHaveText('not in boxes')
  await expect(stats.nth(1).locator('.bn-stat-value')).toHaveText('1')
  /* The headline says the same split store-wide. */
  await expect(page.locator(`${VIEW} .bn-verdict .bn-stat-value`)).toHaveText(['2', '1', '1', '1'])
})

/* ------------------------------------------------------------ the Manage sheet's words (UX-238, UX-240) */

test('Manage says once what each stand-down press does, in words, with no code or path on show', async ({ page }) => {
  /* TWO STUCK LINES. Each used to carry its own 80-word paragraph, a machine code and a path. */
  const gone = (sku: string, name: string) =>
    line({ sku, reason: 'no_copies_on_hand', owed: 1, wanted: 1, on_hand: 0, fulfilled: 0, outstanding: 1, picks: [], line: { ...line().line, sku, name } })
  const lines = [gone(SKU, 'Volcanion'), gone('9197754', 'Sunrise')]
  await open(page, {
    orders: payloadOf(
      [order({ source: 'tcgplayer', wanted: 2, lines: lines.map((one) => one.line) })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 2, lines }],
    ),
  })
  await openManage(page)
  const sheet = page.locator('.orders-manage-sheet')
  await expect(sheet.getByRole('button', { name: /Already Sent/ })).toHaveCount(2)
  await expect(sheet.locator('.orders-manage-legend')).toHaveCount(1)
  const text = await sheet.innerText()
  expect(text).not.toContain('no_copies_on_hand')
  expect(text).not.toContain('#/inventory')
  expect(text).not.toContain('0 sold')
  /* THE BRAND AS TCGplayer, whatever case the feed sent it in. F5 verbiage cut (row 111): the
     per-order feed-word span no longer quotes the marketplace's own status beside its name
     (the status pill already carries that fact), so this only checks the brand name itself. */
  expect(text).toContain('TCGplayer')
})

/* ------------------------------------------------------------ a buyer finished (UX-197) */

test('the last sale leaves the buyer on screen, says all sold, and points to Shipping', async ({ page }) => {
  /* The second read answers the order closed: the ledger has every copy. The buyer must not
     vanish from under the hand (FLT-22), and the walk says what is next. */
  /* THE ANSWER CHANGES WITH THE PULL, not with the read count: the screen reads more than once on mount. */
  let pulled = false
  await open(page, {
    orders: () => (pulled ? payloadOf([order({ recorded: 1, open: false })], []) : oneOpenOrder()),
    pull: () => {
      pulled = true
      return { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
    walkPlan: volcanionPlan(),
  })
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()

  const done = page.locator('.orders-walk-done')
  await expect(done).toContainText('All 1 Sold')
  await expect(done.getByRole('link', { name: 'Go to Shipping' })).toHaveAttribute('href', /shipping$/)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Ada Lovelace')
})

/* A card's rarity pill in the pick header: the one catalogue word, never the operator's claim list. */
const RARITY_PILL = /^(Common|Uncommon|Rare)$/

test('the pick header draws the catalogue rarity once, before the copy has been read', async ({ page }) => {
  /* No `inventoryCards` answer, so the header is `syntheticCard` built from the take alone. */
  await open(page, {
    orders: oneOpenOrder(),
    /* A second card, so the strip of the order's cards is drawn. */
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [
          walkPlanTake({ rarity: 'Uncommon' }),
          walkPlanTake({ sku: '9191487', name: 'Sunrise', copies: [walkPlanCopy({ index: 30, slot: 26, card: 26, capture_id: 'cap-c', key: '3/30' })] }),
        ],
      }),
    ]),
  })
  await expect(page.locator(`${CURRENT_PICK} .browse-hero-sub .bn-pill`).filter({ hasText: RARITY_PILL })).toHaveText(['Uncommon'])

  /* Nor does the strip call a card photoless while no record of it is held. Each slot is blank and keeps its card's name. */
  const strip = page.locator('.orders-strip-card')
  const stripSaysNothingOfPhotos = async (when: string) => {
    await expect(strip, `${when}: the strip draws both cards`).toHaveCount(2)
    await expect.soft(strip.filter({ hasText: 'No photo found' }), `${when}: no strip slot says no photo was found`).toHaveCount(0)
    await expect.soft(page.locator('.orders-strip').getByRole('img', { name: /no photo/i }), `${when}: no strip slot is labeled as having no photo`).toHaveCount(0)
    await expect.soft(strip.locator('.bn-thumb[data-pending]'), `${when}: each strip slot is blank`).toHaveCount(2)
    await expect.soft(strip.nth(0), `${when}: the first slot keeps its card's name`).toHaveAccessibleName(/Volcanion/)
    await expect.soft(strip.nth(1), `${when}: the second slot keeps its card's name`).toHaveAccessibleName(/Sunrise/)
  }

  /* Until the copy is read nothing is known of its photograph. First the read is held open. */
  let storeRead: 'held' | 'answered' | 'refused' = 'held'
  await page.route(/\/inventory\/copies$/, async (route) => {
    if (storeRead === 'answered') await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cards: {}, listings: {} }) })
    if (storeRead === 'refused') await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: SERVER_500 } }) })
  })
  await page.reload()
  const panel = page.locator(`${CURRENT_PICK} .bn-photo`)
  await expect.soft(panel, 'a card not yet read is said to be being read').toHaveText('This card is being read.')
  await expect.soft(panel.getByRole('link', { name: /re-shoot/i }), 'no re-shoot is offered for a card not yet read').toHaveCount(0)
  await stripSaysNothingOfPhotos('not yet read')

  /* Then the read answers without the card, which no read has held. */
  storeRead = 'answered'
  await page.reload()
  await expect.soft(panel, 'a card the answered read left out is said to be missing from that read').toHaveText('This card was not in the last read of your cards, so no photo is shown.')
  await expect.soft(panel.getByRole('link', { name: /re-shoot/i }), 'no re-shoot is offered for a card the read left out').toHaveCount(0)

  /* Then the read fails, so the card is no longer being read. */
  storeRead = 'refused'
  await page.reload()
  await expect.soft(panel, 'after a failed read the pane says the card could not be read').toHaveText('This card could not be read.')
  await stripSaysNothingOfPhotos('after a failed read')
})

test('the pick header draws the catalogue rarity once, once the copy has been read', async ({ page }) => {
  /* The read card carries a claim of two rarities. The header still states the one catalogue word. */
  await open(page, {
    orders: oneOpenOrder(),
    walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ rarity: 'Uncommon' })] })]),
    /* No photograph: a photo address would be a read of the capture server, which this file seals. */
    inventoryCards: { '3/21': inventoryCard({ photo: null, rarity: 'Uncommon', rarity_claim: ['Common', 'Uncommon'] }) },
  })
  await expect(page.locator(`${CURRENT_PICK} .browse-hero-sub .bn-pill`).filter({ hasText: RARITY_PILL })).toHaveText(['Uncommon'])
})

/* A canceled order owes nothing: Manage says Canceled and asks for no sale, and a copy already pulled for it is still named. */
const CANCELED_CASES = [
  { title: 'a buyer whose one order was canceled reads "Order Canceled", never "All 0 Sold"', pulled: 0, byHand: 0, builtOn: false },
  { title: 'a canceled order with a pulled copy still names that copy, and names none to mark sold', pulled: 1, byHand: 0, builtOn: false },
  { title: 'a canceled order with two pulled copies lists both, set apart', pulled: 2, byHand: 0, builtOn: false },
  { title: 'a canceled order with a hand-filled copy reads "Closed by Hand", never "Already Sold"', pulled: 0, byHand: 1, builtOn: false },
  { title: 'Put Back refused as built on asks whether the card is here, and only that press says it is', pulled: 1, byHand: 0, builtOn: true },
]
for (const { title, pulled, byHand, builtOn } of CANCELED_CASES) {
  test(title, async ({ page }) => {
    test.slow() // each soft assert waits out its own timeout on a red run
    const recorded = pulled + byHand
    const wanted = recorded + 1
    /* A copy pulled for a canceled order sold nothing, so it is "Pulled". */
    const said = byHand > 0 ? 'Closed by Hand' : 'Pulled'
    const canceled = order({
      key: `TCGplayer:${OTHER_ORDER}`,
      number: OTHER_ORDER,
      buyer: 'Grace Hopper',
      status: 'Canceled',
      open: false,
      terminal: true,
      wanted,
      recorded,
      lines: [{ ...line().line, quantity: wanted }],
      progress: [{ ...order().progress[0]!, wanted, recorded, by_hand: byHand, outstanding: wanted - recorded, copies: ['cap-a', 'cap-b'].slice(0, pulled) }],
    })
    await open(page, {
      orders: payloadOf([order(), canceled], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
      /* The pulled copies as the store holds them: sold, found by the capture ids the order's progress names. */
      inventoryCards: Object.fromEntries(['cap-a', 'cap-b'].slice(0, pulled).map((capture, at) => [`3/${21 + at}`, inventoryCard({ photo: null, state: 'sold', capture_id: capture, cid: capture, name: 'Volcanion' })])),
    })
    await pickFacet(page, 'Show', /^Open/)
    await pickFacet(page, 'Show', /^Done/)
    await page.locator('.orders-index-row', { hasText: 'Grace Hopper' }).click()

    const done = page.locator('.orders-walk-done')
    await expect.soft(done.locator('p'), 'the walk head says canceled, and how many were sold').toHaveText(
      recorded === 0 ? 'Order Canceled' : `Order Canceled, ${recorded} ${said}`,
    )
    await expect.soft(done.locator('.bn-icon'), 'a canceled order wears no tick').toHaveCount(0)
    await expect.soft(done.getByRole('link', { name: 'Go to Shipping' }), 'there is nothing to ship').toHaveCount(0)
    await expect.soft(page.locator('.orders-panel .bn-pill'), 'the head pill says Canceled').toHaveText('Canceled')
    const chip = page.locator('.orders-buyerchip-text')
    await expect.soft(chip, 'the buyer chip names only the buyer: the banner says how it finished').toHaveText('Grace Hopper', { timeout: 2000 })

    await openManage(page, 'overview')
    const census = page.locator('.orders-manage-sheet .bn-set-census-cell', { hasText: 'Picked' })
    await expect.soft(census.locator('dd'), 'Picked counts no copy of a canceled order').toHaveText('0')
    await expect.soft(census, 'the Picked help says what the figure counts and what it leaves out').toHaveAttribute(
      'title',
      "Copies picked or filled by hand across this buyer's orders. Canceled orders and orders not shipping are left out.",
    )
    const row = page.locator('.orders-manage-sheet .bn-set-op').first()
    await expect(row.getByText('Canceled', { exact: true }), 'the order row says Canceled').toBeVisible()
    await row.click()
    const opened = page.locator('.orders-manage-sheet .orders-order')
    await expect(opened.locator('.orders-order-side').getByText('Canceled', { exact: true }), 'the opened order says Canceled').toBeVisible()
    await expect(opened, 'no copy is named to mark sold').not.toContainText(/not marked sold|remaining/)
    await expect.soft(opened.locator('.orders-order-figure'), 'the head names only what was recorded, and how').toHaveText(recorded === 0 ? [] : [`${recorded} ${said.toLowerCase()}`])
    /* The pill above already says Canceled, so the list says only what to do. */
    const list = opened.getByRole('region', { name: 'Cards to put back' })
    if (pulled > 0) await expect.soft(list, 'the list does not say again why').not.toContainText(/cancell?ed/i)
    if (pulled === 2) {
      await expect(list.getByRole('button', { name: 'Put Back: Volcanion' }), 'both cards have their press').toHaveCount(2)
      /* One card's press never reads as the next card's: the rows stand further apart than the parts of a row. */
      const gaps = await list.locator('.orders-putback-list').evaluate((el) => ({
        between: Number.parseFloat(getComputedStyle(el).rowGap),
        within: Number.parseFloat(getComputedStyle(el.firstElementChild!).rowGap),
      }))
      expect(gaps.between, 'the gap between two cards is larger than the gap inside one').toBeGreaterThan(gaps.within)
      return
    }
    await expect.soft(opened.getByRole('progressbar'), 'a canceled order draws no bar toward a count it will never reach').toHaveCount(0)
    const putBack = /put[^.]{0,40}back|still (here|in)/i
    if (pulled === 0) {
      await expect.soft(opened, 'nothing was pulled, so nothing is to be put back').not.toContainText(putBack)
      await expect.soft(opened.getByRole('button', { name: putBack }), 'and there is no press for it').toHaveCount(0)
    } else {
      await expect.soft(opened, 'the pulled card is named').toContainText('Volcanion')
      await expect.soft(opened, 'the pulled card is listed to put back').toContainText(putBack)
      /* The first press is the plain reversal of the pull (`/orders/pull` with `undo`). Only the press that follows a
         refusal says the card is still here (`/sold` with `still_here`). */
      const reversed: string[] = []
      await page.route(/\/orders\/pull$|\/inventory\/3\/21\/sold$/, async (route) => {
        const body = route.request().postDataJSON() as { undo?: boolean; still_here?: boolean; cid?: string; targets?: { box: number; index: number; cid: string }[] }
        const path = new URL(route.request().url()).pathname
        const pull = path.endsWith('/pull')
        if (!pull) reversed.push(body.still_here === true ? `still-here 3/21 ${body.cid}` : `not a still-here write to ${path}`)
        else reversed.push(body.undo === true ? `undo ${(body.targets ?? []).map((at) => `${at.box}/${at.index} ${at.cid}`).join(',')}` : `not an undo sent to ${path}`)
        if (pull && builtOn) {
          await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'sale_built_on', message: 'This order was shipped.' } }) })
          return
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ undone: true, sales: [], places: [], refreshed: [] }) })
      })
      const press = opened.getByRole('button', { name: putBack })
      await expect(press, 'there is a press that puts the pulled card back: the store read names its capture').toBeEnabled()
      await press.click()
      await expect.poll(() => reversed, { message: 'the first press reverses the pull of that one copy, and nothing else' }).toEqual(['undo 3/21 cap-a'])
      const stillHere = opened.getByRole('button', { name: /^This Card Is Still Here/ })
      if (!builtOn) {
        await expect(page.getByText('Card put back'), 'the receipt says the card went back').toBeVisible()
        await expect(stillHere, 'a plain reversal asks nothing').toHaveCount(0)
        return
      }
      await expect(stillHere, 'the refused row asks whether the card is here').toBeEnabled()
      await expect(opened, 'the row says why it asks').toContainText('may have left already')
      await expect(opened, 'the list asks for only the cards that are still here').toContainText('each card that is still here')
      expect(reversed, 'nothing says the card is here before that press').toEqual(['undo 3/21 cap-a'])
      await stillHere.click()
      await expect.poll(() => reversed, { message: 'the second press says the card is still here' }).toEqual(['undo 3/21 cap-a', 'still-here 3/21 cap-a'])
    }
  })
}

test('a buyer whose two orders were both canceled reads "Orders Canceled", never "All 0 Sold"', async ({ page }) => {
  const first = order({ buyer: 'Grace Hopper', status: 'Canceled', open: false, terminal: true, recorded: 0 })
  const second = order({ buyer: 'Grace Hopper', number: OTHER_ORDER, key: `TCGplayer:${OTHER_ORDER}`, status: 'Canceled', open: false, terminal: true, recorded: 0 })
  await open(page, {
    orders: payloadOf([order(), first, second], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
  })
  await pickFacet(page, 'Show', /^Open/)
  await pickFacet(page, 'Show', /^Done/)
  await page.locator('.orders-index-row', { hasText: 'Grace Hopper' }).click()

  const done = page.locator('.orders-walk-done')
  await expect(done).toContainText('Orders Canceled')
  await expect(done).not.toContainText('All 0 Sold')
  await expect(done.getByRole('link', { name: 'Go to Shipping' }), 'there is nothing to ship').toHaveCount(0)
})

/* `lines` is each closed line of the stood-down order as [wanted, pulled]. `order_not_shipping` is the whole-order
 * press; `not_shipping` is It Isn't Shipping on one line, whose pulled copies still ship. */
const STOOD_CASES: { title: string; besideCanceled: boolean; reason: 'not_shipping' | 'order_not_shipping' | 'shipped_elsewhere'; lines: [number, number][] }[] = [
  { title: 'a buyer stood down as already shipped, with nothing pulled, never reads "Not Shipping"', besideCanceled: false, reason: 'shipped_elsewhere', lines: [[1, 0]] },
  { title: 'a buyer whose one order was stood down as not shipping reads "Not Shipping", never "Shipped"', besideCanceled: false, reason: 'order_not_shipping', lines: [[1, 0]] },
  { title: 'a canceled order with a pulled copy beside a stood-down one never reads "All 1 Sold", and offers no Shipping', besideCanceled: true, reason: 'order_not_shipping', lines: [[1, 0]] },
  { title: 'a stood-down order with a pulled copy reads "Not Shipping", offers no Shipping, and lists the card to put back', besideCanceled: false, reason: 'order_not_shipping', lines: [[1, 1], [1, 0]] },
  { title: 'a line closed as not shipping with copies pulled still reads "All 2 Sold", offers Go to Shipping, and puts nothing back', besideCanceled: false, reason: 'not_shipping', lines: [[3, 2]] },
]
for (const { title, besideCanceled, reason, lines } of STOOD_CASES) {
  test(title, async ({ page }) => {
    /* Several soft asserts each wait out their own timeout on a red run. */
    test.slow()
    /* A stand-down writes the line's `closed_reason`, not the feed's status: the feed still says
       Ready to ship, and `open` and `terminal` stay false. The done line must read the operator's close. */
    const skus = [SKU, SIBLING_SKU]
    const captures = lines.map(([, taken], at) => Array.from({ length: taken }, (_, copy) => `cap-${at}-${copy}`))
    const pulled = captures.flat()
    const wanted = lines.reduce((sum, [asked]) => sum + asked, 0)
    const stood = order({ buyer: 'Grace Hopper', number: OTHER_ORDER, key: `TCGplayer:${OTHER_ORDER}`, open: false, terminal: false, wanted, recorded: pulled.length, lines: lines.map(([asked], at) => ({ ...line().line, sku: skus[at]!, quantity: asked })) })
    const row = stood.progress[0]!
    stood.progress = lines.map(([asked, taken], at) => ({ ...row, sku: skus[at]!, wanted: asked, recorded: taken, outstanding: asked - taken, copies: captures[at]!, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: reason }))
    const number = 'C52B1D8E-0002B3-00422'
    const canceled = order({
      buyer: 'Grace Hopper',
      number,
      key: `TCGplayer:${number}`,
      status: 'Canceled',
      open: false,
      terminal: true,
      recorded: 1,
      progress: progressOf({ wanted: 1, recorded: 1 }),
    })
    await open(page, {
      orders: payloadOf(
        besideCanceled ? [order(), stood, canceled] : [order(), stood],
        [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }],
      ),
      inventoryCards: Object.fromEntries(pulled.map((capture, at) => [`3/${21 + at}`, inventoryCard({ photo: null, state: 'sold', capture_id: capture, cid: capture, name: 'Volcanion' })])),
    })
    await pickFacet(page, 'Show', /^Open/)
    await pickFacet(page, 'Show', /^Done/)
    await page.locator('.orders-index-row', { hasText: 'Grace Hopper' }).click()

    const done = page.locator('.orders-walk-done')
    const ships = reason === 'not_shipping'
    /* Nothing here is left to pick, but nothing was done either: the head wears no "Done" tick. */
    if (!ships) await expect.soft(page.locator('.orders-panel .bn-pill'), 'a buyer all stood down is not "Done"').not.toHaveText('Done')
    if (reason === 'shipped_elsewhere') {
      await expect.soft(done, 'an order that already shipped is not said to be not shipping').not.toContainText(/not shipping/i)
      await expect.soft(done, 'it says the order shipped').toContainText(/shipped/i)
      return
    }
    if (ships) {
      await expect.soft(done.locator('p'), 'the pulled copies of a one-line close still ship').toHaveText('All 2 Sold')
    } else if (pulled.length > 0) {
      await expect.soft(done.locator('p'), 'the pulled copy is named apart, not counted as a sale to ship').toHaveText('Not Shipping, 1 Pulled')
    } else if (besideCanceled) {
      await expect.soft(done, 'the canceled order and its sold copy are named').toContainText(/cancel/i)
      await expect.soft(done, 'the canceled copy is not counted as a sale to ship').not.toContainText(/all 1 sold/i)
    } else {
      await expect(done).toContainText('Not Shipping')
      await expect(done).not.toContainText('Shipped')
    }
    /* The success ground is the kit's ok tint, laid over the surface as a flat gradient. */
    const grounds = await done.evaluate((el) => {
      const probe = document.createElement('div')
      probe.style.background = 'linear-gradient(var(--bn-ok-tint), var(--bn-ok-tint)), var(--bn-surface)'
      el.parentElement!.append(probe)
      const ok = getComputedStyle(probe).backgroundImage
      probe.remove()
      return { own: getComputedStyle(el).backgroundImage, ok }
    })
    expect(grounds.ok, 'control: the ok tint resolves to a layer').toContain('linear-gradient')
    if (ships) {
      expect.soft(grounds.own, 'a buyer with cards to ship stands on the ok ground').toBe(grounds.ok)
      await expect.soft(done.locator('p .bn-icon'), 'the sold copies carry the tick').toHaveCount(1)
      await expect.soft(done.getByRole('link', { name: 'Go to Shipping' }), 'the pulled copies are to ship').toBeVisible()
    } else {
      expect.soft(grounds.own, 'a buyer with nothing to ship stands on a plain ground').not.toBe(grounds.ok)
      await expect.soft(done.locator('.bn-icon'), 'nothing was sold to ship, so no tick').toHaveCount(0)
      await expect.soft(done.getByRole('link', { name: 'Go to Shipping' }), 'there is nothing to ship').toHaveCount(0)
    }
    if (pulled.length === 0) return
    await openManage(page, 'overview')
    const picked = page.locator('.orders-manage-sheet .bn-set-census-cell', { hasText: 'Picked' }).locator('dd')
    await expect.soft(picked, 'Picked counts the copies that still ship, and no copy of an order stood down').toHaveText(ships ? '2' : '0')
    await page.locator('.orders-manage-sheet .bn-set-op').first().click()
    const opened = page.locator('.orders-manage-sheet .orders-order')
    await expect.soft(opened.locator('.orders-order-stood'), 'the order says why it was stood down').toHaveText('Stood down, canceled or refunded')
    if (ships) {
      await expect(opened.getByRole('region', { name: 'Cards to put back' }), 'a card that ships is not listed to put back').toHaveCount(0)
      return
    }
    /* The line above the list already says the order was stood down, so the list says only what to do. */
    const list = opened.getByRole('region', { name: 'Cards to put back' })
    await expect(list, 'the list says what to do with the card').toContainText('Put each card that is still here back in its box.')
    await expect.soft(list, 'and does not say again why').not.toContainText(/stood down/i)
    await expect(opened.getByRole('button', { name: 'Put Back: Volcanion' }), 'the pulled card can be put back').toBeEnabled()
    await expect.soft(opened.getByRole('progressbar'), 'an order stood down whole draws no part-filled bar').toHaveCount(0)
  })
}

test('a buyer whose one order shipped in transit and still owes copies draws the walk, not a "Shipped" banner', async ({ page }) => {
  /* The feed's own word for a shipped order is terminal (`TERMINAL_STATUSES`), but a terminal order that
     still owes copies is the one `ownsAWalkableBody` opens back up: the walk and its Pull button draw,
     and the done line does not. */
  const key = `TCGplayer:${OTHER_ORDER}`
  const shipped = order({ key, number: OTHER_ORDER, buyer: 'Grace Hopper', status: 'Shipped - in transit', open: false, terminal: true, wanted: 1, recorded: 0 })
  /* A second walkable buyer under Done: Start Walk draws only with two to walk. */
  const also = 'C52B1D8E-0002B3-00422'
  const alsoKey = `TCGplayer:${also}`
  const second = order({ key: alsoKey, number: also, buyer: 'Alan Turing', status: 'Shipped - in transit', open: false, terminal: true, wanted: 1, recorded: 0 })
  await open(page, {
    orders: payloadOf(
      [order(), shipped, second],
      [
        { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
        { key, number: OTHER_ORDER, complete: false, outstanding: 0, lines: [line({ order: OTHER_ORDER, order_key: key })] },
        { key: alsoKey, number: also, complete: false, outstanding: 0, lines: [line({ order: also, order_key: alsoKey })] },
      ],
    ),
  })
  /* A shipped order that still owes copies is under Done, not under Open (D063), and is walkable
     from there. Judged at 820, where Start Walk stands beside the filter sentence. */
  await setViewport(page, { width: 820, height: 1000 })
  const row = page.locator('.orders-index-row', { hasText: 'Grace Hopper' })
  await expect(page.locator('.orders-index-row', { hasText: 'Ada Lovelace' }), 'control: the open buyer lists by default').toHaveCount(1)
  await expect(row, 'the shipped buyer is not under Open').toHaveCount(0)
  await showDoneOnly(page)
  await expect(row, 'the shipped buyer lists under Done').toHaveCount(1)

  /* Judged before the buyer is pressed: the press ticks him, and the walk button then reads Stop. */
  const bar = page.locator(`${VIEW} .orders-filterbar`)
  await expect(bar.getByRole('button', { name: /^start walk/i }), 'Start Walk is on screen').toBeInViewport({ ratio: 1 })
  await page.evaluate(() => document.fonts.ready)
  const sentence = bar.locator('.bn-filtercount-text')
  await expect(sentence, 'control: the sentence names the Done filter').toContainText('Done')
  expect.soft(
    await sentence.evaluate((el) => el.scrollWidth - el.clientWidth),
    'the filter sentence is cut at its end',
  ).toBeLessThanOrEqual(0)
  expect.soft(
    await bar.locator('.search-field-input').evaluate((el) => {
      const input = el as HTMLInputElement
      const style = getComputedStyle(input)
      const ink = document.createElement('canvas').getContext('2d')!
      ink.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return ink.measureText(input.placeholder).width - room
    }),
    'the search placeholder is cut',
  ).toBeLessThanOrEqual(0.5)

  await row.click()
  await expect(page.locator('.orders-walk-done')).toHaveCount(0)
  await expect(page.locator('.orders-walk'), 'the shipped order is still walkable').toBeVisible()
  await expect(page.locator('.orders-walk'), 'and its copies are not called to pick').not.toContainText(/\d+ to pick|owed/i)
})

test('a shipped order that is open says Shipped on its row and is owed, and a completed one is not', async ({ page }) => {
  const key = `TCGplayer:${OTHER_ORDER}`
  const shipped = order({ key, number: OTHER_ORDER, status: 'Shipped - In Transit', open: true, terminal: false, wanted: 1, recorded: 0 })
  const done = 'C52B1D8E-0002B3-00422'
  const doneKey = `TCGplayer:${done}`
  const completed = order({ key: doneKey, number: done, status: 'Completed - Paid', open: false, terminal: true, wanted: 1, recorded: 0 })
  await open(page, {
    orders: payloadOf(
      [order(), shipped, completed],
      [
        { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
        { key, number: OTHER_ORDER, complete: false, outstanding: 1, lines: [line({ order: OTHER_ORDER, order_key: key })] },
        { key: doneKey, number: done, complete: false, outstanding: 1, lines: [line({ order: done, order_key: doneKey })] },
      ],
    ),
  })
  await openManage(page, 'overview')

  const sheet = page.locator('.orders-manage-sheet')
  const rows = sheet.locator('.bn-set-group', { hasText: 'Open one to see its lines' }).locator('.bn-set-op')
  const ready = rows.filter({ hasText: ORDER_NUMBER })
  await expect(ready, 'control: the open order says what it owes').toContainText('1 card owed')
  await expect(rows.filter({ hasText: done }), 'control: the completed order stays listed').toHaveCount(1)
  await expect(rows.filter({ hasText: done }), 'a completed order is not called owed').not.toContainText('owed')
  await expect(rows.filter({ hasText: OTHER_ORDER }), 'the open shipped order is called owed').toContainText('1 card owed')
  await expect(sheet.locator('.bn-set-census-cell', { hasText: 'Cards owed' }), 'the buyer owes the ready and shipped cards').toContainText('2')
  /* The row joins the order number to its word with no space, so the word takes no leading boundary. */
  await expect(ready, 'an order that has not shipped does not say it has').not.toContainText(/Shipped\b/)
  await expect(rows.filter({ hasText: OTHER_ORDER }), 'the open shipped order says so on its row').toContainText(/Shipped\b/)
  await expect(page.locator('.orders-index-row .orders-index-count'), 'the buyer row counts the one shipped order among three').toHaveText(['3 orders', '1 shipped'])
})

test('a buyer whose open orders have all shipped reads Shipped in the buyer pane, and a buyer with a live order reads Ready', async ({ page }) => {
  const key = `TCGplayer:${OTHER_ORDER}`
  /* Placed first, so the list's own order (longest waited) would put her above the live buyer. */
  const shipped = order({ key, number: OTHER_ORDER, buyer: 'Grace Hopper', placed_at: '2026-07-01T10:00:00+00:00', status: 'Shipped - In Transit', open: true, terminal: false, wanted: 1, recorded: 0 })
  /* Two shipped orders that are not open: one with its copy sold, one stood down with it unsold. */
  const closed = (number: string, buyer: string, recorded: number) =>
    order({ key: `TCGplayer:${number}`, number, buyer, status: 'Shipped - In Transit', open: false, terminal: false, wanted: 1, recorded, progress: progressOf({ wanted: 1, recorded }) })
  await open(page, {
    orders: payloadOf(
      [order(), shipped, closed('ORD-SOLD', 'Sam Sold', 1), closed('ORD-STOOD', 'Tess Stood', 0)],
      [
        { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
        { key, number: OTHER_ORDER, complete: false, outstanding: 1, lines: [line({ order: OTHER_ORDER, order_key: key })] },
      ],
    ),
    openByLink: true,
  })
  const pill = page.locator('.orders-panel-facts .bn-pill')
  const buyerRows = page.locator('.orders-index-row')
  const word = (buyer: string) => buyerRows.filter({ hasText: buyer }).locator('.orders-index-count')
  await expect(buyerRows, 'control: the open buyers are listed').toHaveCount(2)
  await expect.soft(buyerRows, 'the ready buyer leads, and a shipped one is not ready').toContainText([order().buyer!, 'Grace Hopper'])
  await expect.soft(word('Grace Hopper'), 'the row of an open shipped buyer says Shipped').toHaveText(['Shipped'])
  await expect.soft(word(order().buyer!), 'the row of a buyer with a live order says nothing of shipping').toHaveCount(0)

  await page.locator('.orders-index-row', { hasText: order().buyer! }).click()
  await expect(pill, 'control: a buyer with an order still to send reads Ready').toHaveText('Ready')
  await page.locator('.orders-index-row', { hasText: 'Grace Hopper' }).click()
  await expect(pill, 'a buyer whose every open order has shipped reads Shipped in the pane').toHaveText('Shipped')

  await expect.soft(await showOption(page, /^Ready/), 'the Ready count leaves out the shipped buyer').toContainText('1')
  await page.getByRole('listbox', { name: 'Show' }).getByRole('option', { name: /^Done/ }).click()
  await closeFilters(page)
  await expect(buyerRows, 'control: the done buyers are listed beside the open ones').toHaveCount(4)
  await expect.soft(word('Sam Sold'), 'a shipped order keeps the word once its copy is sold').toHaveText(['Shipped'])
  await expect.soft(word('Tess Stood'), 'a stood-down order drops the word').toHaveCount(0)

  await toggleShow(page, /^Done/)
  await toggleShow(page, /^Open/)
  await toggleShow(page, /^Ready/)
  await expect(buyerRows, 'Show: Ready lists the live buyer alone').toHaveText([new RegExp(order().buyer!)])
})

/* A parcel that can go out is not hidden by an order that already went: while a buyer has an open order still to send,
   the pill, Show: Ready with its count and the ready lead read those orders alone. */
for (const { liveShort, said, title } of [
  { liveShort: 0, said: 'Ready', title: 'a buyer with a live order that can be filled reads Ready beside an older shipped order that is short' },
  { liveShort: 2, said: '2 short', title: 'a buyer whose live order is short beside a short shipped order is called short of the live copies alone' },
]) {
  test(title, async ({ page }) => {
    const shippedKey = `TCGplayer:${OTHER_ORDER}`
    const goneSku = 'SKU-GONE'
    const gone = line({ order: OTHER_ORDER, order_key: shippedKey, sku: goneSku, reason: 'short', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [], line: { ...line().line, sku: goneSku } })
    const [progress] = progressOf({ wanted: 1, recorded: 0 })
    const shipped = order({ key: shippedKey, number: OTHER_ORDER, placed_at: '2026-07-01T10:00:00+00:00', status: 'Shipped - In Transit', lines: [gone.line], progress: [{ ...progress!, sku: goneSku }] })
    /* A short live order still has one copy in a box, so the list keeps the buyer at rest. */
    const wanted = liveShort + 1
    const held = liveShort === 0 ? line() : line({ reason: 'short', wanted, owed: wanted, fulfilled: 1, outstanding: liveShort, on_hand: 1, line: { ...line().line, quantity: wanted } })
    const live = order({ wanted, progress: progressOf({ wanted, recorded: 0 }), lines: [held.line] })
    /* Placed after both of hers, with a card of its own: the ready lead alone could put it above her. */
    const beaNumber = 'ORD-BEA'
    const beaKey = `TCGplayer:${beaNumber}`
    const beaSku = 'SKU-BEA'
    const beaLine = line({ order: beaNumber, order_key: beaKey, sku: beaSku, line: { ...line().line, sku: beaSku } })
    const bea = order({ key: beaKey, number: beaNumber, buyer: 'Bea Ready', placed_at: '2026-09-15T10:00:00+00:00', lines: [beaLine.line], progress: [{ ...progress!, sku: beaSku }] })
    await open(page, {
      orders: payloadOf(
        [live, shipped, bea],
        [
          { key: live.key, number: live.number, complete: false, outstanding: liveShort, lines: [held] },
          { key: shippedKey, number: OTHER_ORDER, complete: false, outstanding: 1, lines: [gone] },
          { key: beaKey, number: beaNumber, complete: false, outstanding: 0, lines: [beaLine] },
        ],
      ),
    })
    const buyerRows = page.locator('.orders-index-row')
    const ready = liveShort === 0 ? [/Ada Lovelace/, /Bea Ready/] : [/Bea Ready/]
    await expect(buyerRows, 'control: both buyers are listed at rest').toHaveCount(2)
    await expect.soft(buyerRows, 'a ready buyer leads, and of two the oldest').toHaveText(liveShort === 0 ? ready : [/Bea Ready/, /Ada Lovelace/])

    await buyerRows.filter({ hasText: 'Ada Lovelace' }).click()
    await expect.soft(page.locator('.orders-panel-facts .bn-pill'), 'her pill speaks of the order still to send').toHaveText(said)

    await expect.soft(await showOption(page, /^Ready/), 'the Ready count').toContainText(String(ready.length))
    await closeFilters(page)
    await toggleShow(page, /^Ready/)
    await toggleShow(page, /^Open/)
    await expect.soft(buyerRows, 'Show: Ready lists the buyers whose parcel can go').toHaveText(ready)

    await toggleShow(page, /^Partly picked/)
    await toggleShow(page, /^Ready/)
    await expect.soft(buyerRows, 'Show: Partly picked still lists her, for a copy the store cannot give').toHaveText([/Ada Lovelace/])
  })
}

/* A buyer all of whose orders went out has no state of their own, so Show lists them by their copies, and the row says
   the word: "short" with nothing sold, and "still owed" once a part is. */
for (const { sold, figure, title } of [
  { sold: 0, figure: '1 short in 1 order', title: '"Partly picked" still lists a buyer whose only order shipped and has a copy the store cannot give' },
  { sold: 1, figure: '1 still owed in 1 order', title: 'under "Partly picked" a shipped buyer with a copy sold reads what is still owed' },
]) {
  test(title, async ({ page }) => {
    const key = `TCGplayer:${OTHER_ORDER}`
    /* A card of her own, so the shortage is hers alone and no other buyer shares it. */
    const sku = 'SKU-GONE'
    const gone = line({ order: OTHER_ORDER, order_key: key, sku, reason: 'short', wanted: 2, owed: 2 - sold, fulfilled: 1 - sold, outstanding: 1, on_hand: 1 - sold, picks: sold === 0 ? [pick({ index: 22 })] : [], line: { ...line().line, sku, quantity: 2 } })
    const [progress] = progressOf({ wanted: 2, recorded: sold })
    const shipped = order({ key, number: OTHER_ORDER, buyer: 'Grace Hopper', status: 'Shipped - In Transit', open: true, terminal: false, wanted: 2, recorded: sold, lines: [gone.line], progress: [{ ...progress!, sku }] })
    await open(page, {
      orders: payloadOf(
        [order(), shipped],
        [
          { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
          { key, number: OTHER_ORDER, complete: false, outstanding: 1, lines: [gone] },
        ],
      ),
      openByLink: true,
    })
    await expect(page.locator('.orders-index-row'), 'control: both buyers are listed by the link').toHaveCount(2)

    await toggleShow(page, /^Partly picked/)
    await toggleShow(page, /^Open/)
    await expect(page.locator('.orders-index-row'), 'the shipped buyer with a copy not in boxes is listed').toHaveText([/Grace Hopper/])
    await expect(page.locator('.orders-index-row .orders-index-figure'), 'the row says the copy in its word').toHaveText(figure)
  })
}

test('a buyer whose one order shipped in transit and owes nothing reads "Shipped", never "Not Shipping"', async ({ page }) => {
  /* The feed's own word for a shipped order is terminal (`TERMINAL_STATUSES`), so the order is done
     and nothing is recorded against it. With nothing owed the walk has no body, and the done line
     states the marketplace's fact, not a sale count. */
  const shipped = order({
    buyer: 'Grace Hopper',
    status: 'Shipped - in transit',
    open: false,
    terminal: true,
    wanted: 0,
    recorded: 0,
    progress: progressOf({ wanted: 0, recorded: 0 }),
  })
  await open(page, {
    orders: payloadOf([order(), shipped], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
  })
  await pickFacet(page, 'Show', /^Open/)
  await pickFacet(page, 'Show', /^Done/)
  await page.locator('.orders-index-row', { hasText: 'Grace Hopper' }).click()

  const done = page.locator('.orders-walk-done')
  await expect(done).toContainText('Shipped')
  await expect(done).not.toContainText('Not Shipping')
  await expect(done.getByRole('link', { name: 'Go to Shipping' }), 'no copy was sold here, so there is nothing to ship').toHaveCount(0)
})

test('a buyer whose copies all sold reads "All N Sold", with N the copies sold', async ({ page }) => {
  test.slow() // each soft assert waits out its own timeout on a red run
  const sold = order({ buyer: 'Grace Hopper', open: false, terminal: true, recorded: 2, wanted: 2, progress: progressOf({ wanted: 2, recorded: 2 }) })
  /* The same buyer also holds a canceled order with a pulled copy: the sold one still has to ship, and the canceled one never does. */
  const canceled = order({ buyer: 'Grace Hopper', number: OTHER_ORDER, key: `TCGplayer:${OTHER_ORDER}`, status: 'Canceled', open: false, terminal: true, recorded: 1, progress: progressOf({ wanted: 1, recorded: 1 }) })
  await open(page, {
    orders: payloadOf([order(), sold, canceled], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
  })
  await pickFacet(page, 'Show', /^Open/)
  await pickFacet(page, 'Show', /^Done/)

  const done = page.locator('.orders-walk-done')
  await expect.soft(done, 'N is the copies sold on orders that were not canceled').toContainText('All 2 Sold')
  await expect.soft(done, 'the canceled copy is named apart').toContainText(/cancel/i)
  await expect.soft(done.getByRole('link', { name: 'Go to Shipping' }), 'one canceled order does not take the press away').toHaveAttribute('href', /shipping$/)
  await expect.soft(page.locator('.orders-index-row', { hasText: 'Grace Hopper' }).locator('.orders-index-figure'), 'the row counts no canceled copy').toHaveText(/^\s*2\s*sold\s*$/)
  await expect.soft(page.locator('.orders-panel .bn-stat').filter({ hasText: 'sold' }).locator('.bn-stat-value'), 'the walk head counts no canceled copy').toHaveText('2')
})

/* ------------------------------------------------------------ the stand-down's own guard (UX-165, review) */

/* THE DAY IS THE US CENTRAL ONE, also at 8 PM when UTC is already on the next. */
test('a cutoff after today refuses the press, so an order placed today is never closed unnamed', async ({ page }) => {
  /* THE HOLE THE REVIEW FOUND: the preview dropped orders placed today, while a date typed past
     the field's max was still sent. The server takes any cutoff, so a same-day Ready to Ship
     order would have closed with no name drawn. */
  await page.clock.setFixedTime(new Date('2026-12-22T20:00:00-06:00'))
  const today = '2026-12-23T01:00:00+00:00' // Dec 22, 7 PM Central
  const both = payloadOf(
    [
      order({ key: 'TCGplayer:A-1', number: 'A-1', buyer: 'Old Buyer', status: 'Completed - Paid', recorded: 0, placed_at: '2020-01-01T00:00:00+00:00' }),
      order({ key: 'TCGplayer:A-2', number: 'A-2', buyer: 'Today Buyer', status: 'Ready to Ship', recorded: 0, placed_at: today }),
    ],
    [
      { key: 'TCGplayer:A-1', number: 'A-1', complete: false, outstanding: 1, lines: [line()] },
      { key: 'TCGplayer:A-2', number: 'A-2', complete: false, outstanding: 1, lines: [line()] },
    ],
  )
  const wire = await open(page, { orders: both })
  await openStore(page)
  const panel = page.locator('.orders-reconcile')
  await panel.getByLabel('Placed before').fill('2026-12-23')

  /* The preview counts from the cutoff alone, so the order placed today is named. */
  await expect(panel.locator('.orders-reconcile-live')).toContainText('Today Buyer')
  const press = panel.getByRole('button', { name: /^Stand Down/ })
  await expect(press).toBeDisabled()
  await expect(panel).toContainText('Pick a day on or before today.')
  await press.click({ force: true })
  expect(wire.filter((one) => one.path === '/orders/reconcile-backlog')).toEqual([])
})

/* AN ORDER'S ROW SHOWS ITS LOCAL DAY, so the panel dates it and cuts by that same day. */
for (const [when, at, today, tomorrow, placed, shown, nextDay, cutoff] of [
  ['8 PM, winter', '2026-12-22T20:00:00-06:00', '2026-12-22', '2026-12-23', '2025-12-23T02:00:00+00:00', 'Dec 22, 2025', 'Dec 23, 2025', '2025-12-23'],
  ['8 PM, summer', '2026-06-23T20:00:00-05:00', '2026-06-23', '2026-06-24', '2025-09-12T02:00:00+00:00', 'Sep 11, 2025', 'Sep 12, 2025', '2025-09-12'],
  ['12:01 AM, winter', '2026-12-23T00:01:00-06:00', '2026-12-23', '2026-12-24', '2025-12-23T06:01:00+00:00', 'Dec 23, 2025', 'Dec 22, 2025', '2025-12-24'],
  ['12:01 AM, summer', '2026-06-24T00:01:00-05:00', '2026-06-24', '2026-06-25', '2025-09-12T05:01:00+00:00', 'Sep 12, 2025', 'Sep 11, 2025', '2025-09-13'],
] as const) {
  test(`at ${when} the backlog panel dates and cuts an order by the day its row shows`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(at))
    await open(page, {
      orders: payloadOf(
        [order({ key: 'TCGplayer:A-1', number: 'A-1', buyer: 'Old Buyer', status: 'Completed - Paid', recorded: 0, placed_at: placed })],
        [{ key: 'TCGplayer:A-1', number: 'A-1', complete: false, outstanding: 1, lines: [line()] }],
      ),
    })
    await openStore(page)
    const panel = page.locator('.orders-reconcile')
    const field = panel.getByLabel('Placed before')
    await expect.soft(field, 'the cutoff nobody picked is today').toHaveValue(today)
    await expect.soft(field, `the field lets a person pick ${tomorrow}`).toHaveAttribute('max', today)
    await field.fill(cutoff)
    await expect(panel, `an order shown as ${shown} is before ${cutoff}`).toContainText(`placed ${shown}`)
    await expect(panel).not.toContainText(nextDay)
    await expect(panel.getByRole('button', { name: 'Stand down 1 order' })).toBeEnabled()
  })
}

/* "TODAY" AND "YESTERDAY" ARE CALENDAR DAYS on the sign-in line too. The answer is the server's (`GET /session`):
   `saved_days_ago` is whole 24-hour blocks, so it is 0 for a sign-in saved late last evening. */
for (const [when, at, savedAt, says, never] of [
  ['10 PM, saved 11 PM the night before, winter', '2026-12-22T22:00:00-06:00', '2026-12-22T05:00:00Z', /Saved (yesterday|1 day ago)/i, /Saved today/i],
  ['12:01 AM, saved 11 PM, summer', '2026-06-24T00:01:00-05:00', '2026-06-24T04:00:00Z', /Saved (yesterday|1 day ago)/i, /Saved today/i],
  ['10 PM, saved after midnight that day, winter', '2026-12-22T22:00:00-06:00', '2026-12-22T06:01:00Z', /Saved today/i, /yesterday|day ago|days ago/i],
] as const) {
  test(`the sign-in line counts calendar days at ${when}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(at))
    await open(page, {})
    const days = Math.floor((Date.parse(at) - Date.parse(savedAt)) / 86_400_000)
    await page.route(/\/session(\?.*)?$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on_mac: true, saved_at: savedAt, saved_days_ago: days }) }),
    )
    await openStore(page)
    const sheet = page.getByRole('dialog')
    await expect(sheet, `saved ${savedAt}, read at ${at}`).toContainText(says)
    await expect(sheet, `saved ${savedAt}, read at ${at}`).not.toContainText(never)
  })
}

/* THE PRESS'S OWN ANSWERS IN THE ADD ORDERS SHEET (`app/src/SignIn.tsx` `SignInNotice`). Each reply has the
   shape `server/session_routes.py` `do_save` sends. `sent` holds the body of every save the screen made. */
async function pressSignIn(page: Page, replies: { status: number; body: unknown }[]) {
  const sent: unknown[] = []
  await open(page, {})
  await page.route(/\/session\/save$/, (route) => {
    const reply = replies[Math.min(sent.length, replies.length - 1)]!
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) })
  })
  await openStore(page)
  await page.getByRole('dialog').getByRole('button', { name: /Use Chrome.s Sign-in/i }).click()
  return { notice: page.locator('.orders-signin'), sent }
}

function savedReply(profile: string, state: 'saved' | 'unverified', orderCode = '') {
  return {
    status: 200,
    body: {
      state,
      source: 'chrome',
      profile,
      checks: [
        { host: 'export host', verdict: 'ok', code: '' },
        { host: 'order host', verdict: orderCode === '' ? 'ok' : 'unknown', code: orderCode },
      ],
      shadowed: false,
      saved_at: '2026-09-24T12:00:00Z',
      saved_days_ago: 0,
    },
  }
}

function choiceReply(profiles: { label: string; folder: string }[]) {
  return {
    status: 409,
    body: { error: { code: 'needs_profile', message: 'Choose the Chrome profile of the store.', data: { state: 'profiles', profiles } } },
  }
}

/* The last profile of each list is the one pressed. */
const SIGN_IN_CHOICES: [string, { label: string; folder: string }[]][] = [
  [
    'two profiles of one name',
    [
      { label: 'Work (Profile 4)', folder: 'Profile 4' },
      { label: 'Work (Profile 5)', folder: 'Profile 5' },
    ],
  ],
  ['one profile', [{ label: 'Personal (Profile 2)', folder: 'Profile 2' }]],
]

for (const [what, profiles] of SIGN_IN_CHOICES) {
  test(`the sign-in choice of ${what} draws each label and sends its folder`, async ({ page }) => {
    const choice = choiceReply(profiles)
    /* `do_save` names the taken profile by the choice's label where two choices share a name, else by the name. */
    const taken = profiles.length === 1 ? 'Personal' : profiles.at(-1)!.label
    const saved = savedReply(taken, 'saved')
    const { notice, sent } = await pressSignIn(page, [choice, saved, choice, saved])
    for (const one of profiles) {
      await expect(notice.getByRole('button', { name: one.label, exact: true }), `a press labelled ${one.label}`).toBeVisible()
    }
    if (profiles.length === 1) {
      await expect(notice, 'one profile is offered, so the notice does not speak of several').not.toContainText(/more than one/i, {
        useInnerText: true,
      })
    }
    /* The sheet is narrow, so the choice wraps inside its notice and the sheet does not scroll sideways. */
    for (const size of [
      { width: 1440, height: 900 },
      { width: 820, height: 1180 },
    ]) {
      await setViewport(page, size)
      await expectPressesReach(
        page,
        notice.locator('.bn-notice'),
        [...profiles.map((one) => one.label), 'Use a Copied Header'],
        `${what} at ${size.width}`,
      )
      const sideways = await page.locator('.orders-store-sheet').evaluate((sheet) =>
        [sheet, ...sheet.querySelectorAll('*')]
          .filter((el) => el === sheet || /auto|scroll/.test(getComputedStyle(el).overflowX))
          .map((el) => el.scrollWidth - el.clientWidth)
          .reduce((most, past) => Math.max(most, past), 0),
      )
      expect.soft(sideways, `at ${size.width} the body of the sheet does not scroll sideways (px past it)`).toBe(0)
    }

    const pick = profiles.at(-1)!
    await notice.getByRole('button', { name: pick.label, exact: true }).click()
    await expect.poll(() => sent[1], 'the pick sends the folder, not the label').toEqual({ source: 'chrome', profile: pick.folder })
    await expect(notice, 'the notice says which profile was taken').toContainText(`Taken from the Chrome profile ${taken}.`)
    await expect(page.locator('.bn-toast-receipt'), 'the receipt says which profile was taken').toContainText(
      `Taken from the Chrome profile ${taken}.`,
    )

    /* The store's profile may not be among the choices, so the choice says and offers the other ways to its sign-in. */
    await page.getByRole('dialog').getByRole('button', { name: /Use Chrome.s Sign-in/i }).first().click()
    await expect.soft(notice, 'the body says when to press a profile').toContainText(
      profiles.length === 1 ? 'Press the profile only if it is. If it is not, sign in' : 'Press a profile only if it is the store’s. If none is, sign in',
    )
    await expect.soft(notice, 'the body says to sign in to Chrome as the store').toContainText(
      'sign in to TCGplayer in Chrome as the store, then press Use Chrome’s Sign-in.',
    )
    await expect.soft(notice, 'the body says what to do when the store is already signed in there').toContainText(
      'If the store is already signed in there, copy its header and press Use a Copied Header.',
    )
    await expect(notice.getByRole('button', { name: 'Use a Copied Header' }), 'the choice keeps Use a Copied Header').toBeVisible()
    await notice.getByRole('button', { name: 'Use a Copied Header' }).click()
    await expect.poll(() => sent[3], 'Use a Copied Header takes the clipboard').toEqual({ source: 'clipboard' })
  })
}

/* `server/session_routes.py` sends `no_chrome_login` for a pressed profile that holds no sign-in: with the choice of
   those still signed in (`state: profiles`), or with none (`state: no_login`, or `state: unreadable` where another
   profile's cookie file went unread). */
test('a profile that signed out before its press is said to be signed out, and the others are offered', async ({ page }) => {
  const others = [
    { label: 'Personal (Default)', folder: 'Default' },
    { label: 'Work (Profile 4)', folder: 'Profile 4' },
  ]
  const refusal = (message: string, data: unknown) => ({ status: 409, body: { error: { code: 'no_chrome_login', message, data } } })
  const signedOut = "Chrome profile 'Shop' holds no TCGplayer sign-in."
  const { notice, sent } = await pressSignIn(page, [
    choiceReply([...others, { label: 'Shop (Profile 2)', folder: 'Profile 2' }]),
    refusal(signedOut, { state: 'profiles', profiles: others }),
    refusal('No Chrome profile holds a TCGplayer sign-in.', { state: 'no_login' }),
    refusal(`${signedOut} Another profile's cookie file could not be read, and it may hold one.`, { state: 'unreadable' }),
    savedReply('Personal', 'saved'),
  ])
  await notice.getByRole('button', { name: 'Shop (Profile 2)', exact: true }).click()
  await expect(notice.locator('.bn-notice-code'), 'control: the second answer is drawn').toHaveText('no_chrome_login')
  await expect.soft(notice, 'the title names the pressed profile by its button’s label').toContainText(
    'The Chrome profile Shop (Profile 2) is signed out of TCGplayer. Nothing was saved.',
    { useInnerText: true },
  )
  await expect
    .soft(notice, 'the notice does not deny every sign-in in Chrome while others hold one')
    .not.toContainText('Chrome holds no TCGplayer sign-in', { useInnerText: true })
  for (const one of others) {
    await expect.soft(notice.getByRole('button', { name: one.label, exact: true }), `still signed in, so offered: ${one.label}`).toBeVisible()
  }
  await expect(notice.getByRole('button', { name: 'Shop (Profile 2)', exact: true }), 'the signed-out profile is not offered').toHaveCount(0)

  await notice.getByRole('button', { name: 'Personal (Default)', exact: true }).click()
  await expect.poll(() => sent[2], 'an offered profile is pressed by its folder').toEqual({ source: 'chrome', profile: 'Default' })
  await expect(notice, 'with no profile signed in, the notice says Chrome holds no sign-in').toContainText('Chrome holds no TCGplayer sign-in', {
    useInnerText: true,
  })

  await page.getByRole('dialog').getByRole('button', { name: /Use Chrome.s Sign-in/i }).first().click()
  await expect.poll(() => sent.length, 'control: the fourth press was sent').toBe(4)
  await expect.soft(notice, 'with a cookie file unread, the notice says the profile is signed out').toContainText('That Chrome profile is signed out', {
    useInnerText: true,
  })
  await expect
    .soft(notice, 'and that another profile could not be read')
    .toContainText('Another Chrome profile could not be read', { useInnerText: true })
  await expect
    .soft(notice, 'and does not say Chrome holds no sign-in')
    .not.toContainText('Chrome holds no TCGplayer sign-in', { useInnerText: true })
  await notice.getByRole('button', { name: 'Use a Copied Header' }).click()
  await expect.poll(() => sent[4], 'and it offers the copied header').toEqual({ source: 'clipboard' })
})

test('a profile that signed out with one other left says when to press that one', async ({ page }) => {
  const other = { label: 'Personal (Default)', folder: 'Default' }
  const { notice } = await pressSignIn(page, [
    choiceReply([other, { label: 'Shop (Profile 2)', folder: 'Profile 2' }]),
    {
      status: 409,
      body: { error: { code: 'no_chrome_login', message: "Chrome profile 'Shop' holds no TCGplayer sign-in.", data: { state: 'profiles', profiles: [other] } } },
    },
  ])
  await notice.getByRole('button', { name: 'Shop (Profile 2)', exact: true }).click()
  await expect(notice.locator('.bn-notice-code'), 'control: the second answer is drawn').toHaveText('no_chrome_login')
  await expect(notice.getByRole('button', { name: other.label, exact: true }), 'the one left is offered').toBeVisible()
  await expect.soft(notice, 'the one profile left is pressed only if it is the store’s').toContainText('Press the other profile only if it is the store’s')
  await expect.soft(notice, 'and the notice does not speak of several').not.toContainText('Press a profile only')
})

/* Answers whose presses take a row of their own, each with the buttons it draws. */
const UNDER_ANSWERS = [
  {
    what: 'the two-profile choice',
    reply: choiceReply(SIGN_IN_CHOICES[0]![1]),
    presses: [...SIGN_IN_CHOICES[0]![1].map((one) => one.label), 'Use Chrome’s Sign-in', 'Use a Copied Header'],
  },
  {
    what: 'a signed-out profile beside an unread one',
    reply: {
      status: 409,
      body: { error: { code: 'no_chrome_login', message: "Another profile's cookie file could not be read.", data: { state: 'unreadable' } } },
    },
    presses: ['Use Chrome’s Sign-in', 'Use a Copied Header'],
  },
  {
    what: 'no sign-in in Chrome at all',
    reply: { status: 409, body: { error: { code: 'no_chrome_login', message: 'No Chrome profile holds a TCGplayer sign-in.', data: { state: 'no_login' } } } },
    /* Open TCGplayer is a link, so the buttons are one. */
    presses: ['Use Chrome’s Sign-in'],
  },
  {
    what: 'a copied header that holds no sign-in',
    reply: {
      status: 409,
      body: { error: { code: 'clipboard_no_ticket', message: 'The copied header holds no sign-in.', data: { state: 'clipboard_refused' } } },
    },
    presses: ['Use Chrome’s Sign-in', 'Use a Copied Header'],
  },
  {
    what: 'a Chrome folder the Mac would not open',
    title: /could not read Chrome.s folder/i,
    reply: {
      status: 409,
      body: { error: { code: 'chrome_unreadable', message: 'Banchi may not read Chrome’s folder.', data: { state: 'unreadable' } } },
    },
    presses: ['Use Chrome’s Sign-in', 'Use a Copied Header'],
  },
  {
    what: 'a sign-in that could not be used',
    title: /could not use Chrome.s sign-in/i,
    reply: {
      status: 409,
      body: { error: { code: 'decrypt_failed', message: 'A Chrome cookie value did not decrypt with the Keychain key.', data: { state: 'unreadable' } } },
    },
    presses: ['Use Chrome’s Sign-in', 'Use a Copied Header'],
  },
]

for (const { what, title, reply, presses } of UNDER_ANSWERS) test(`on the page, ${what} wraps its presses under the text`, async ({ page }) => {
  const wire = await open(page, {})
  await answerWhen(page, wire, /\/orders\/fetch$/, () => true, { status: 400, code: 'order_session_expired', message: EXPIRED[0]!.message })
  await page.route(/\/session\/save$/, (route) =>
    route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) }),
  )
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()
  await expect(page.locator('.orders-signin .bn-notice'), 'control: the fetch stopped on the sign-in').toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.orders-store-sheet'), 'control: the sheet is closed').toBeHidden()
  await page.getByRole('button', { name: 'Use Chrome’s Sign-in' }).click()
  const notice = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-code', { hasText: reply.body.error.code }) })
  if (title !== undefined) await expect(notice, 'the refusal says what could not be done').toContainText(title)

  for (const size of [
    { width: 1440, height: 900 },
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
  ]) {
    if (phoneOff(size.width)) continue
    await setViewport(page, size)
    await expectPressesReach(page, notice, presses, `the page at ${size.width}`)
    await expectPressesUnder(page, notice, `the page at ${size.width}`)
  }
})

for (const code of ['order_seller_key_missing', 'order_seller_key_rejected']) {
  test(`a save the order service did not confirm for ${code} names the seller key`, async ({ page }) => {
    const { notice } = await pressSignIn(page, [savedReply('Person 1', 'unverified', code)])
    await expect(notice, 'the save is reported').toContainText('Saved')
    await expect(notice, 'what to fix is the seller key').toContainText(/seller key/i)
    await expect(notice, 'a new sign-in in Chrome does not fix a seller key').not.toContainText(/in Chrome again/i)
  })
}

test('a save the order service did not answer does not blame the seller key', async ({ page }) => {
  const { notice } = await pressSignIn(page, [savedReply('Person 1', 'unverified', 'order_unreachable')])
  await expect(notice, 'the save is reported').toContainText('Saved')
  await expect(notice).not.toContainText(/seller key/i)
})

test('an empty cutoff refuses the press', async ({ page }) => {
  const old = payloadOf(
    [order({ key: 'TCGplayer:A-1', number: 'A-1', status: 'Completed - Paid', recorded: 0, placed_at: '2020-01-01T00:00:00+00:00' })],
    [{ key: 'TCGplayer:A-1', number: 'A-1', complete: false, outstanding: 1, lines: [line()] }],
  )
  const wire = await open(page, { orders: old })
  await openStore(page)
  const panel = page.locator('.orders-reconcile')
  await panel.getByLabel('Placed before').fill('')
  const press = panel.getByRole('button', { name: /^Stand Down/ })
  await expect(press).toBeDisabled()
  await press.click({ force: true })
  expect(wire.filter((one) => one.path === '/orders/reconcile-backlog')).toEqual([])
})

test('a typed ?buyer= selects that buyer, and Back selects the one before (FLT-11)', async ({ page }) => {
  await open(page, { orders: threeBuyerPayload() })
  await page.evaluate(() => {
    window.location.hash = '#/orders?pullable=0&buyer=name%3Abob'
  })
  await expect(page.locator('.orders-panel-name')).toHaveText('Bob')
  await page.evaluate(() => {
    window.location.hash = '#/orders?pullable=0&buyer=name%3Aalice'
  })
  await expect(page.locator('.orders-panel-name')).toHaveText('Alice')
  await page.goBack()
  await expect(page.locator('.orders-panel-name')).toHaveText('Bob')
})

/* ------------------------------------------------------------ walk mode (the owner's ruling, 2026-09-24) */

test('at 390, choosing a buyer enters walk mode, and Back leaves', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page, { orders: secondBuyerPayload().payload, walkPlan: bothPlan() })
  await page.locator('.orders-buyerchip').click()
  await page.locator('.orders-buyers-sheet .orders-index-row', { hasText: 'Ada' }).click()

  await expect(page).toHaveURL(/walk=1/)
  const walkline = page.locator('.orders-walkchip')
  await expect(walkline).toBeVisible()
  await expect(walkline).toContainText('Ada Lovelace')
  await expect(page.locator(`${VIEW} .orders-filterbar`)).toBeHidden()
  /* THE "FIRST ROW IN THE TOP QUARTER" ASSERTION IS REMOVED, NOT ADAPTED (lane A3): it proved
   *  `WalkCardPane`'s own thin phone row (`.orders-card-thin`), which collapsed the pane to one
   *  line so the walk list started near the top. That collapse is deleted with the pane it
   *  belonged to (D304). The full pane now
   *  stands above the walk list at this width, until lane A5 gives it its own narrow shape
   *  (Q4: the card in a sheet). */
  await expect(page.locator('.orders-walk-press').first()).toBeVisible()

  /* ONE PRESS, OR BACK, LEAVES THE WALK. */
  await page.goBack()
  await expect(page).not.toHaveURL(/walk=1/)
  await expect(page.locator(`${VIEW} .orders-filterbar`)).toBeVisible()
})

test('the band holds the Market figure, and it opens the product view', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: volcanionPlan() })
  const fig = page.locator('.browse-card .browse-hero-fig', { hasText: 'Market' })
  await expect(fig).toBeVisible()
  /* No reading in this fixture: a quiet dash, never a made-up figure. */
  await expect(fig.locator('.bn-money')).toHaveText('—')
  await expect(fig.getByRole('link')).toHaveAttribute('href', /product/)
  await expect(page.locator('.browse-card .orders-card-market')).toHaveCount(0)
})

for (const [width, height] of [
  [1440, 900],
  [720, 900],
  [390, 844],
] as const) {
  test(`at ${width}, the filter bar is one line: the search and one Filters button`, async ({ page }) => {
    await setViewport(page, { width, height })
    await open(page, { orders: threeBuyerPayload() })
    /* Settle fonts before any measurement: a late swap shifts the row a fraction of a pixel,
       and the anchor and button forms of IconButton can settle on different frames. */
    await page.evaluate(() => document.fonts.ready)
    const bar = page.locator(`${VIEW} .orders-filterbar`)
    const box = await bar.boundingBox()
    expect(box?.height ?? 999, 'the filter bar takes more than one line').toBeLessThanOrEqual(48)
    await expect(bar.locator('.bn-filterbar-trigger')).toBeVisible()
    await expect(bar.getByRole('button', { name: /^Show/ })).toBeHidden()
    /* Add orders and Cards to pull are two small squares ON THIS LINE (the owner's plan,
       D274), and the page header holds no press. Cards to pull is the IconButton ANCHOR
       form (href, target, rel), never window.open (D274), so its role is 'link'. `box` is
       RE-MEASURED beside each button rather than reused from above: the two boxes must come
       from the same tick, or a sub-pixel settle between the loop's two turns reads as the
       button drifting off a line that itself moved. */
    for (const [name, role] of [['Add Orders', 'button'], ['Cards to Pull, in a New Tab', 'link']] as const) {
      const press = bar.getByRole(role, { name, exact: true })
      await expect(press).toBeVisible()
      const [freshBox, square, search] = await Promise.all([
        bar.boundingBox(),
        press.boundingBox(),
        bar.locator('.search-field-box').boundingBox(),
      ])
      expect(Math.abs((square?.width ?? 0) - (square?.height ?? 99)), `${name} is not a square`).toBeLessThanOrEqual(1)
      expect(Math.abs((square?.height ?? 0) - (search?.height ?? 0)), `${name} is not the search's height`).toBeLessThanOrEqual(1)
      expect((square?.y ?? 0) + (square?.height ?? 0), `${name} is off the filter bar's line`).toBeLessThanOrEqual((freshBox?.y ?? 0) + (freshBox?.height ?? 0) + 1)
      expect(square?.y ?? -1, `${name} is off the filter bar's line`).toBeGreaterThanOrEqual((freshBox?.y ?? 0) - 1)
    }
    await expect(page.locator(`${VIEW} .bn-head`).getByRole('button')).toHaveCount(0)
  })
}

/* ------------------------------------------------------------ the finished-buyer race (review round 3) */

test('finishing a buyer never asks for another buyer\'s walk, and draws no card to sell', async ({ page }) => {
  /* THE RACE THE RE-REVIEW FOUND: on the last sale the selection moved for one render to the
     first buyer shown, which asked for that buyer's plan. The hold took the selection back, and
     the old answer then landed: another buyer's card, with an active Mark sold, under a buyer
     with 0 cards to pick. */
  let pulled = false
  const second = secondBuyerPayload()
  const nora = second.payload.orders.find((one) => one.key === secondBuyerKey)!
  const adaDone = payloadOf([order({ recorded: 1, open: false }), nora], [second.resolved])
  await open(page, {
    orders: () => (pulled ? adaDone : second.payload),
    pull: () => {
      pulled = true
      return { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
    walkPlan: volcanionPlan(),
  })
  const asked: string[][] = []
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    const keys = (route.request().postDataJSON() as { keys?: string[] }).keys ?? []
    asked.push(keys)
    const plan = keys.includes(secondBuyerKey) ? sunrisePlan() : keys.length === 0 ? walkPlanOf([]) : volcanionPlan()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(plan) })
  })

  await page.locator('.orders-index-row', { hasText: 'Ada Lovelace' }).click()
  await expect(page.locator('.browse-card')).toContainText('Volcanion')
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).first().click()
  await expect(page.locator('.orders-walk-done')).toContainText('All 1 Sold')

  /* A window long enough for the stray plan to have been asked for and to have landed. */
  await page.waitForTimeout(600) // keep: asserts the stray plan is never asked for
  expect(asked.filter((keys) => keys.includes(secondBuyerKey))).toEqual([])
  await expect(page.locator('.browse-card')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Mark Sold/ })).toHaveCount(0)
})

/* THE LIGHTBOX IS `OrdersWalkPane.tsx`'s OWN `Overlay` (kind="lightbox"), which is the kit's
 * `Dialog` now (inventory-r2, round 4/5). Carried over at the PR 2 integration from
 * inventory-r2's case, with its selector moved to the orders lane's card pane
 * (`.browse-card .browse-photo-frame`). Its two sibling cases, for the buyer sheet and
 * the Manage sheet, are carried above with their selectors moved the same way.
 * MUTATION-PROVEN on inventory-r2: `.bak` `kit/overlay.tsx`, delete `Dialog`'s
 * `useReturnFocus()` call, rerun, and the final `toBeFocused()` assertion fails. */
test('the lightbox traps focus, closes on Escape, and gives focus back to the photo frame', async ({ page }) => {
  /* A REAL IMAGE, NOT A 404: `PhotoPanel` swaps to its "photo missing" branch, with no zoom
     button, once the `<img>` fires `onError`. */
  await page.route(/\/photo\/(by-card\/[0-9a-f]+|\d+\/\d+)/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG })
  })
  await open(page, {
    orders: oneOpenOrder(),
    walkPlan: volcanionPlan(),
    inventoryCards: { '3/21': inventoryCard() },
  })

  const frame = page.locator('.browse-card .browse-photo-frame').first()
  await frame.focus()
  await frame.press('Enter')
  const lightbox = page.locator('[data-bn-overlay="lightbox"]')
  await expect(lightbox).toBeVisible()
  await expect(lightbox).toHaveAttribute('aria-modal', 'true')
  await expect.poll(() => lightbox.evaluate((el) => el.contains(document.activeElement))).toBe(true)

  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab')
    const inside = await lightbox.evaluate((el) => el.contains(document.activeElement))
    expect(inside, `Tab ${i + 1} left the lightbox`).toBe(true)
  }

  await page.keyboard.press('Escape')
  await expect(lightbox).toHaveCount(0)
  await expect(frame).toBeFocused()
})

/* "FLAGGED" (was "Missing a copy", the owner's option c at the PR 2 integration): a real "Show" option,
 * every buyer whose product the store has never seen or holds sealed, whatever that buyer's state. Its count
 * is the rows it shows, it is drawn only while it has any, and each row under it says its own
 * flagged copies and orders (`app/src/orderBuyers.ts` `groupFacetCopies`). */
test('the Show facet offers "Flagged" (a product never seen, or sealed), counts its buyers, and lists only them', async ({ page }) => {
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const bob = seededOrder({ number: 'B0002', buyer: 'Bob', status: 'Ready to Ship', placedAt: '2026-08-15T00:00:00+00:00', reason: 'sku_unseen' })
  await open(page, {
    orders: payloadOf([alice.row, bob.row], [{ ...alice.resolved, outstanding: 0 }, { ...bob.resolved, outstanding: 2 }]),
  })
  await expect(page.locator('.orders-index-row')).toHaveCount(2)

  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const list = page.getByRole('listbox', { name: 'Show' })
  await list.getByRole('option', { name: /^Open/ }).click() // re-pointed: Open is picked at rest, cleared before a narrowing pick
  const option = list.getByRole('option', { name: /^Flagged/ })
  await expect(option).toContainText('1')
  await option.click()
  await closeFilters(page)

  await expect(page).toHaveURL(/[?&]show=flagged/)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Bob')
  await expect(page.locator('.orders-index-figure')).toHaveText(/1 flagged in 1 order$/)
})

test('"Short" lists a buyer whose product the store knows but has no copy left of, apart from Flagged and Partly picked', async ({ page }) => {
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const bob = seededOrder({ number: 'B0002', buyer: 'Bob', status: 'Ready to Ship', placedAt: '2026-08-15T00:00:00+00:00', reason: 'no_copies_on_hand' })
  const cy = seededOrder({ number: 'C0003', buyer: 'Cy', status: 'Ready to Ship', placedAt: '2026-08-16T00:00:00+00:00', reason: 'sku_unseen' })
  /* Dan's one card is here, and his only missing line is stood down: it owes nothing, so he is Ready and not Short. */
  const dan = seededOrder({ number: 'D0004', buyer: 'Dan', status: 'Ready to Ship', placedAt: '2026-08-17T00:00:00+00:00', reason: 'resolved' })
  const gone = line({ order: 'D0004', order_key: dan.row.key, sku: 'SKU-GONE', reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, picks: [], line: { ...line().line, sku: 'SKU-GONE' } })
  const closed = { ...dan.row.progress[0]!, sku: gone.sku, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'not_shipping' as const }
  const danRow = { ...dan.row, wanted: 2, lines: [...dan.row.lines, gone.line], progress: [...dan.row.progress, closed] }
  await open(page, { orders: payloadOf([alice.row, bob.row, cy.row, danRow], [alice.resolved, bob.resolved, cy.resolved, { ...dan.resolved, lines: [...dan.resolved.lines, gone] }]) })

  await page.locator('.orders-index-row', { hasText: 'Dan' }).click()
  await expect.soft(page.locator('.orders-panel-facts .bn-pill'), 'a buyer whose only missing line is stood down is Ready').toHaveText('Ready')

  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const list = page.getByRole('listbox', { name: 'Show' })
  await list.getByRole('option', { name: /^Open/ }).click() // re-pointed: Open is picked at rest, cleared before a narrowing pick
  await expect(list.getByRole('option', { name: /^Short/ })).toContainText('1')
  await expect(list.getByRole('option', { name: /^Flagged/ })).toContainText('1')
  await list.getByRole('option', { name: /^Short/ }).click()
  await closeFilters(page)

  await expect(page).toHaveURL(/show=noneleft/)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Bob')
})

test('a buyer whose only unfilled line is a sealed product is listed under Flagged', async ({ page }) => {
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const dee = seededOrder({ number: 'D0004', buyer: 'Dee', status: 'Ready to Ship', placedAt: '2026-08-17T00:00:00+00:00', reason: 'not_a_single' })
  await open(page, { orders: payloadOf([alice.row, dee.row], [alice.resolved, dee.resolved]) })

  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const list = page.getByRole('listbox', { name: 'Show' })
  await list.getByRole('option', { name: /^Open/ }).click() // re-pointed: Open is picked at rest, cleared before a narrowing pick
  await expect(list.getByRole('option', { name: /^Flagged/ })).toContainText('1')
  await list.getByRole('option', { name: /^Flagged/ }).click()
  await closeFilters(page)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Dee')
})

test('"Flagged" is not offered while no buyer owes a flagged copy', async ({ page }) => {
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  await open(page, { orders: payloadOf([alice.row], [{ ...alice.resolved, outstanding: 0 }]) })
  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const list = page.getByRole('listbox', { name: 'Show' })
  await expect(list.getByRole('option', { name: /^Ready/ })).toBeVisible()
  await expect(list.getByRole('option', { name: /^Flagged/ })).toHaveCount(0)
})

/* SEVERAL PICKS IN "SHOW" (owner's ruling 2026-09-28, D270): OR within the facet. "Done" reads the
 * closed buyers and every other pick the open ones, so Done plus Short is the union of both. */
test('the Show facet takes several picks: a buyer passes on any, and the URL keeps them all', async ({ page }) => {
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const bob = seededOrder({ number: 'B0002', buyer: 'Bob', status: 'Ready to Ship', placedAt: '2026-08-15T00:00:00+00:00', reason: 'short' })
  const closed = order({
    key: 'TCGplayer:Z0009',
    number: 'Z0009',
    buyer: 'Zed',
    open: false,
    wanted: 1,
    recorded: 1,
    status: 'Shipped',
    terminal: true,
    progress: progressOf({ wanted: 1, recorded: 1 }),
  })
  await open(page, { orders: payloadOf([alice.row, bob.row, closed], [alice.resolved, bob.resolved]) })
  await expect(page.locator('.orders-index-row')).toHaveCount(2)

  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const list = page.getByRole('listbox', { name: 'Show' })
  await list.getByRole('option', { name: /^Open/ }).click() // re-pointed: Open is picked at rest, cleared before a narrowing pick
  await list.getByRole('option', { name: /^Partly picked/ }).click()
  await list.getByRole('option', { name: /^Done/ }).click()
  /* EACH COUNT STAYS ITS OWN ROWS: another pick in the same facet does not change it. */
  await expect(list.getByRole('option', { name: /^Ready/ })).toContainText('1')
  await closeFilters(page)

  await expect(page).toHaveURL(/show=short/)
  await expect(page).toHaveURL(/show=done/)
  await expect(page.locator('.orders-index-row')).toHaveCount(2)
  await expect(page.locator('.orders-buyers')).toContainText('Bob')
  await expect(page.locator('.orders-buyers')).toContainText('Zed')
  await expect(page.locator('.orders-buyers')).not.toContainText('Alice')
  await expect(page.locator(`${VIEW} .bn-filtercount`)).toContainText('2 of 3 buyers')

  await page.reload()
  await expect(page.locator('.orders-index-row')).toHaveCount(2)
})

/* EVERY OPEN BUYER SHOWS WHEN ORDERS OPENS (the owner, 14:10 CST December 27, 2026: "A: Show them by default", the
 * option being "Every open buyer shows when Orders opens, and Start Walk still ticks only buyers with something to
 * pick."). It changes his ruling of September 28. The first buyer opened is one who can be pulled. */
test('a fresh landing lists every open buyer and opens one who can be pulled', async ({ page }) => {
  /* Bob has waited longest and has nothing on hand. Alice holds one card on hand and is short of a second, so neither
     buyer is Ready and only age would put one first. */
  const bob = seededOrder({ number: 'B0002', buyer: 'Bob', status: 'Ready to Ship', placedAt: '2026-07-01T00:00:00+00:00', reason: 'short' })
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const more = seededOrder({ number: 'A0003', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-02T00:00:00+00:00', reason: 'short' })
  const all = payloadOf([bob.row, alice.row, more.row], [{ ...bob.resolved, outstanding: 1 }, alice.resolved, { ...more.resolved, outstanding: 1 }])
  await open(page, { orders: all, landing: true })
  const rows = page.locator('.orders-index-row')
  await expect(rows.filter({ hasText: 'Alice' })).toHaveCount(1)
  await expect(rows.filter({ hasText: 'Bob' }), 'the open buyer with no card on hand is not listed at rest').toHaveCount(1)
  await expect(rows.filter({ hasText: 'Alice' }), 'the buyer opened at rest has nothing to pull').toHaveAttribute('aria-current', 'true')
  /* The headline counts the list's own buyers, and its one pick is Alice's. */
  await expect(page.locator(`${VIEW} .bn-verdict .bn-stat-value`)).toHaveText(['3', '2', '1', '2'])
  await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(0)
  const count = page.locator(`${VIEW} .bn-filtercount`)
  await expect(count).toContainText('2 of 2 buyers')
  await expect(page).not.toHaveURL(/pullable=/)

  await (await openFilters(page)).getByRole('button', { name: /^Hide unpullable/ }).click()
  await closeFilters(page)
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Alice')
  await expect(page).toHaveURL(/pullable=1/)
  await page.reload()
  await expect(rows).toHaveCount(1)

  /* A link that names its own view opens as before. */
  await page.goto(`${VIEW_ROUTE}?show=short`)
  await page.reload()
  await expect(rows.filter({ hasText: 'Bob' })).toHaveCount(1)
})

/* A SALE MAY NOT RE-SHAPE THE LIST UNDER THE HAND (D181, D313). Both cases land with "Hide unpullable"
 * on, the toggle that could drop the row. The pull's answer leaves the buyer open with nothing on hand, so the buyer stops
 * being pullable; membership is frozen when the view was taken, so the row and the selection stay. */
function nothingOnHandAfter(): OrdersPayload {
  const empty = line({ reason: 'no_copies_on_hand', outstanding: 1, on_hand: 0, picks: [], fulfilled: 0 })
  return payloadOf(
    [order({ wanted: 2, recorded: 1 })],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [empty] }],
  )
}

async function buyerNames(page: Page): Promise<string[]> {
  return page.locator('.orders-index-row .orders-index-number').allTextContents()
}

test('landing view: a sale does not re-sort the list or drop the buyer whose last card it took', async ({ page }) => {
  const nora = secondBuyerPayload()
  let pulled = false
  const emptied = nothingOnHandAfter()
  const after = payloadOf([emptied.orders[0]!, nora.payload.orders[1]!], [emptied.resolution.orders[0]!, nora.resolved])
  await open(page, {
    orders: () => (pulled ? after : nora.payload),
    pull: () => {
      pulled = true
      return { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
    walkPlan: volcanionPlan(),
    hideUnpullable: true,
  })
  await expect(page.locator('.orders-index-row')).toHaveCount(2)
  const before = await buyerNames(page)
  /* WAIT ON THE RE-READ, NEVER A CLOCK: the assertions below mean nothing until the post-sale
     answer has been read and drawn (the headline then names the short line). */
  const reread = page.waitForResponse((r) => /\/orders$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET')
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await reread
  await expect(page.locator(VIEW)).toContainText('short')
  await expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeVisible()
  await expect(page.locator('.orders-index-row')).toHaveCount(2)
  expect(await buyerNames(page)).toEqual(before)
})

test('landing view: the last sale leaves the buyer on screen', async ({ page }) => {
  let pulled = false
  await open(page, {
    orders: () => (pulled ? nothingOnHandAfter() : oneOpenOrder()),
    pull: () => {
      pulled = true
      return { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
    walkPlan: volcanionPlan(),
    hideUnpullable: true,
  })
  /* WAIT ON THE RE-READ, NEVER A CLOCK: the assertions below mean nothing until the post-sale
     answer has been read and drawn (the headline then names the short line). */
  const reread = page.waitForResponse((r) => /\/orders$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET')
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await reread
  await expect(page.locator(VIEW)).toContainText('short')
  await expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeVisible()
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Ada Lovelace')
  await expect(page.locator('.orders-index-row')).toHaveAttribute('aria-current', 'true')
})

/* THE BAND'S LIVE DOT (card-detail spec, item 4): the live dot at rest for a recent reading, amber
   from STALE_READING_DAYS on. Provisional by the owner's word, so the boundary is what is guarded. */

/* The ages count calendar days, so the two cases below read at midday Central, never at the run's own time. */
const READ_AT = '2026-12-22T12:00:00-06:00'
for (const [days, cls] of [
  [2, 'bn-dot-live'],
  [3, 'bn-dot-warn'],
] as const) {
  test(`a listing read ${days} days ago draws the ${cls} dot`, async ({ page }) => {
    const at = new Date(Date.parse(READ_AT) - days * 86_400_000 - 60_000).toISOString()
    await page.clock.setFixedTime(new Date(READ_AT))
    const plan = walkPlanOf([
      walkPlanStop({ takes: [walkPlanTake({ listed: { pushed: 0, staged: 0, live: 1 }, live_as_of: at })] }),
    ])
    await open(page, { orders: oneOpenOrder(), walkPlan: plan })
    await expect(page.locator('.browse-card .browse-hero-fig-label .bn-dot')).toHaveClass(new RegExp(cls))
  })
}

/* THE AGE CHIP IS SHORT: it sits in a 128px nowrap cell, and the card-detail spec says "2d ago". */
for (const [ms, chip] of [
  [2 * 86_400_000 + 60_000, '2d ago'],
  [5 * 3_600_000 + 60_000, '5h ago'],
] as const) {
  test(`a listing read ${chip} draws the short age chip`, async ({ page }) => {
    const at = new Date(Date.parse(READ_AT) - ms).toISOString()
    await page.clock.setFixedTime(new Date(READ_AT))
    const plan = walkPlanOf([
      walkPlanStop({ takes: [walkPlanTake({ listed: { pushed: 0, staged: 0, live: 1 }, live_as_of: at })] }),
    ])
    await open(page, { orders: oneOpenOrder(), walkPlan: plan })
    await expect(page.locator('.browse-card .browse-hero-age')).toHaveText(chip)
  })
}

/* THE WALK PLAN'S PLACES CARRY NO NEIGHBOURS; the rows borrow them from the inventory read, and
   draw no neighbour line where that read has no card for the place. */
test('a copy row draws its neighbours from the inventory read', async ({ page }) => {
  const withNeighbors = inventoryCard({
    place: place({ neighbors: { prev: { index: 20, slot: 16, name: 'Charmander' }, next: { index: 22, slot: 18, name: 'Squirtle' } } }),
  })
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  await open(page, { orders: oneOpenOrder(), walkPlan: volcanionPlan(), inventoryCards: { '3/21': withNeighbors } })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row .nb`)).toContainText('Charmander')
})

test('a copy row draws no neighbour line when the inventory read has no card for its place', async ({ page }) => {
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  await open(page, { orders: oneOpenOrder(), walkPlan: volcanionPlan(), inventoryCards: {} })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`).first()).toBeVisible()
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row .nb`)).toHaveCount(0)
})

/* ------------------------------------------------ the walk's keys (the owner's redesign) ----
   `1`..`9` mark the Nth copy of the CURRENT pick sold, `←`/`→` page through the picks, and no key
   acts while a text field holds focus. */
function twoCopyPlan(): WalkPlan {
  return walkPlanOf([
    walkPlanStop({
      takes: [
        walkPlanTake({
          copies: [
            walkPlanCopy({ capture_id: 'cap-a' }),
            walkPlanCopy({ index: 22, slot: 18, card: 18, label: 'Box 3, Section 2, Card 18', capture_id: 'cap-b' }),
          ],
        }),
      ],
    }),
  ])
}

test('the key 2 marks the second copy of the current pick sold, and Undo puts it back', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: twoCopyPlan() })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`)).toHaveCount(2)
  /* THE HINT: the digit stands beside each of the current pick's presses. */
  await expect.poll(() => page.locator(`${CURRENT_PICK} .card-locations-sell`).evaluateAll((els) => els.map((el) => el.getAttribute('aria-keyshortcuts')))).toEqual(['1', '2'])
  await page.keyboard.press('2')
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBeGreaterThan(0)
  expect(wire.find((one) => one.path.endsWith('/orders/pull'))?.body).toMatchObject({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    targets: [{ box: 3, index: 22, cid: 'cap-b' }],
  })
  /* The same receipt as the button: the row turns into Undo, and pressing it restores the copy. */
  const undo = page.locator(CURRENT_PICK).getByRole('button', { name: /^Undo/ })
  await expect(undo).toBeVisible()
  await undo.click()
  await expect(page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ })).toHaveCount(2)
})

test('the arrow key selects the next pick and brings its line into view', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 500 })
  await open(page, { orders: oneOpenOrder(), walkPlan: bothPlan() })
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Sunrise')
  await expect(page.locator('.orders-walk-press[aria-current="true"]')).toContainText('Sunrise')
  await expect(page.locator('.orders-walk-press[aria-current="true"]')).toBeInViewport()
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')
})

test('the walk keys do nothing while a text field has focus', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: bothPlan() })
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')
  const field = page.locator('input[type="search"], input[type="text"]').first()
  await field.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Volcanion')
  /* A digit typed into the field is the field's own, and sells nothing. */
  await page.keyboard.press('1')
  await expect(field).toHaveValue('1')
  expect(wire.filter((one) => one.path.endsWith('/orders/pull'))).toHaveLength(0)
})

/* ------------------------------------------------------- the buyer list at 820 (D304, Q2b) */

/* WALK IS IN THE FILTER BAR, BESIDE THE COUNT (the owner's ruling): no row of its own over the
 * list, 40px, and a scrolled list never takes it out of view. */
for (const width of [1440, 820]) {
  test(`at ${width} the Walk press sits in the filter bar beside the count, 40px, and the list has no head row`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    const seeds = Array.from({ length: 16 }, (_, at) =>
      seededOrder({ number: `L${String(at).padStart(4, '0')}`, buyer: `Buyer ${at}`, status: 'Ready to Ship', placedAt: `2026-08-${String(at + 1).padStart(2, '0')}T00:00:00+00:00`, reason: 'resolved' }),
    )
    await open(page, { orders: payloadOf(seeds.map((one) => one.row), seeds.map((one) => one.resolved)) })
    const bar = page.locator(`${VIEW} .orders-filterbar`)
    // ux-w2 B17: the walk control is a verb-led button, captioned with its buyer count.
    const walk = bar.getByRole('button', { name: /^start walk/i })
    await expect(walk).toBeVisible()
    await expect(bar).toContainText(/\b16\s+buyers?\b/i)
    await expect(page.locator('.orders-buyers-panel').getByRole('button', { name: /^start walk/i })).toHaveCount(0)
    await settleMotion(page)
    const [box, count] = await Promise.all([walk.boundingBox(), bar.locator('.bn-filtercount').boundingBox()])
    expect(box!.height).toBeGreaterThanOrEqual(40)
    /* Beside the count: on its line, just before it. */
    expect(Math.abs(box!.y + box!.height / 2 - (count!.y + count!.height / 2))).toBeLessThan(4)
    expect(count!.x - (box!.x + box!.width)).toBeLessThan(24)
    expect(count!.x).toBeGreaterThan(box!.x)
    /* Its labels are unchanged: every row ticked turns it to Stop. */
    await walk.click()
    await expect(bar.getByRole('button', { name: /^stop\b/i })).toBeVisible()
    await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(16)
  })
}

test('at 820 a list that fits shows every row whole', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1000 })
  await open(page, { orders: threeBuyerPayload() })
  const panel = page.locator('.orders-buyers-panel')
  await expect(panel.locator('.orders-index-item')).toHaveCount(3)
  const fit = await panel.evaluate((el) => {
    const cap = el.getBoundingClientRect()
    return [...el.querySelectorAll('.orders-index-item')].every((row) => {
      const box = row.getBoundingClientRect()
      return box.top >= cap.top - 0.5 && box.bottom <= cap.bottom + 0.5
    })
  })
  expect(fit).toBe(true)
})

test('the position card stays inside the card pane at 1440 and 820', async ({ page }) => {
  for (const width of [1440, 820]) {
    await setViewport(page, { width, height: 1000 })
    await open(page, { orders: threeBuyerPayload(), walkPlan: walkPlanOf([walkPlanStop({})]) })
    const where = page.locator('.orders-cardcol .card-locations').first()
    await expect(where).toBeVisible()
    const over = await where.evaluate((el) => el.getBoundingClientRect().right - (el.closest('.orders-cardcol') as HTMLElement).getBoundingClientRect().right)
    expect(over, `overflow at ${width}`).toBeLessThanOrEqual(0.5)
  }
})

test('a buyer with one Flagged order and one Short order counts two orders, and the rows add to the Home sentence', async ({ page }) => {
  const unseen = seededOrder({ number: 'M0001', buyer: 'Eve', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'sku_unseen' })
  const none = seededOrder({ number: 'M0002', buyer: 'Eve', status: 'Ready to Ship', placedAt: '2026-08-02T00:00:00+00:00', reason: 'no_copies_on_hand' })
  await open(page, { orders: payloadOf([unseen.row, none.row], [{ ...unseen.resolved, outstanding: 1 }, { ...none.resolved, outstanding: 1 }]) })
  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const list = page.getByRole('listbox', { name: 'Show' })
  await list.getByRole('option', { name: /^Open/ }).click() // re-pointed: Open is picked at rest, cleared before a narrowing pick
  await list.getByRole('option', { name: /^Flagged/ }).click()
  await list.getByRole('option', { name: /^Short/ }).click()
  await closeFilters(page)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-figure')).toHaveText(/2 unfilled in 2 orders$/)
})

test('an old `show=missing` link still opens the Flagged list', async ({ page }) => {
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const dee = seededOrder({ number: 'D0004', buyer: 'Dee', status: 'Ready to Ship', placedAt: '2026-08-17T00:00:00+00:00', reason: 'not_a_single' })
  await open(page, { orders: payloadOf([alice.row, dee.row], [alice.resolved, dee.resolved]), landing: true })
  await page.goto('/#/orders?show=missing')
  await page.reload()
  await expect(page).toHaveURL(/show=flagged/)
  await expect(page.locator('.orders-index-row')).toHaveCount(1)
  await expect(page.locator('.orders-index-row')).toContainText('Dee')
})

test('a sealed-only buyer wears the plain look tone, a never-seen product the danger tone', async ({ page }) => {
  const dee = seededOrder({ number: 'D0004', buyer: 'Dee', status: 'Ready to Ship', placedAt: '2026-08-17T00:00:00+00:00', reason: 'not_a_single' })
  const cy = seededOrder({ number: 'C0003', buyer: 'Cy', status: 'Ready to Ship', placedAt: '2026-08-16T00:00:00+00:00', reason: 'sku_unseen' })
  await open(page, { orders: payloadOf([dee.row, cy.row], [dee.resolved, cy.resolved]), landing: false })
  await page.locator('.orders-index-row', { hasText: 'Dee' }).click()
  await expect(page.locator('.orders-panel')).toContainText('1 flagged')
  await expect(page.locator('.orders-panel .bn-pill-danger')).toHaveCount(0)
  await page.locator('.orders-index-row', { hasText: 'Cy' }).click()
  await expect(page.locator('.orders-panel .bn-pill-danger')).toHaveCount(1)
})

test('a right arrow pressed in the frame the plan lands still moves exactly one pick', async ({ page }) => {
  /* THE RACE: for one render after a plan lands the walk has no current row (its effect sets it), so
     a step that added its direction to the "not found" index skipped to the wrong pick or stayed on
     the first. The key is dispatched from a MutationObserver, in the very commit that draws the list. */
  await page.addInitScript(() => {
    const mo = new MutationObserver(() => {
      if (document.querySelector('.orders-walk-press') === null) return
      mo.disconnect()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    mo.observe(document, { childList: true, subtree: true })
  })
  await open(page, { orders: oneOpenOrder(), walkPlan: bothPlan() })
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Sunrise')
})

test('the walk keys do nothing while a layer is open over the walk', async ({ page }) => {
  /* THE PHOTO STUB GOES UP BEFORE `open()`: the walk draws the frame on first paint, so a stub added
     after it let that first `GET /photo/3/21` reach the seal (a rare red, 1 in 150 under load). */
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"/>' }))
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: volcanionPlan(), inventoryCards: { '3/21': inventoryCard() } })
  await page.reload()
  await page.locator('.browse-photo-frame').click()
  await expect(page.locator('[data-bn-overlay]')).toBeVisible()
  await page.keyboard.press('1')
  expect(wire.filter((one) => one.path.endsWith('/orders/pull'))).toHaveLength(0)
})

/* THE SPARES FOLD (the owner's ruling): copies of a take the solver did not pick sit folded under its
   line; opened, they are the same rows, sold through the same press, and the digits continue into
   them only while the fold is open. */
function sparePlan(): WalkPlan {
  return walkPlanOf([
    walkPlanStop({
      takes: [
        walkPlanTake({
          wanted: 1,
          copies: [
            walkPlanCopy({ capture_id: 'cap-a' }),
            walkPlanCopy({ box: 9, index: 99, slot: 5, card: 5, label: 'Box 9, Section 1, Card 5', capture_id: 'cap-spare', key: '9/99', here: false }),
          ],
        }),
      ],
    }),
  ])
}

test('a spare copy sells from the opened fold with its digit, and the order counts it', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: sparePlan() })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`)).toHaveCount(1)
  /* FOLDED: the second digit reaches nothing, so it does nothing. */
  await page.keyboard.press('2')
  expect(wire.filter((one) => one.path.endsWith('/orders/pull'))).toHaveLength(0)

  await page.getByRole('button', { name: '1 more elsewhere' }).click()
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`)).toHaveCount(2)
  await expect.poll(() => page.locator(`${CURRENT_PICK} .card-locations-sell`).evaluateAll((els) => els.map((el) => el.getAttribute('aria-keyshortcuts')))).toEqual(['1', '2'])
  await page.keyboard.press('2')
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  expect(wire.find((one) => one.path.endsWith('/orders/pull'))?.body).toMatchObject({
    source: 'TCGplayer',
    number: ORDER_NUMBER,
    sku: SKU,
    targets: [{ box: 9, index: 99, cid: 'cap-spare' }],
  })
  /* The order counts it: the pick reads as done. */
  await expect(page.locator('.orders-walk-line').first()).toHaveClass(/is-done/)
})

test('at 820 the pick line always shows the card name, and the slot numbers wrap before it', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1000 })
  await open(page, { orders: oneOpenOrder(), walkPlan: twoCopyPlan() })
  const name = page.locator('.orders-walk-line .orders-walk-name').first()
  await expect(name).toHaveText('Volcanion')
  const box = (await name.boundingBox())!
  expect(box.width, 'the name keeps room to be read').toBeGreaterThan(60)
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the name is not truncated').toBe(true)
})

const SPARE_PULL = { undone: false, order_key: `TCGplayer:${ORDER_NUMBER}`, sku: SKU, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }

test('a sold spare\'s own row Undo reverses it', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: sparePlan(), pull: SPARE_PULL })
  await page.getByRole('button', { name: '1 more elsewhere' }).click()
  await page.keyboard.press('2')
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(1)
  /* `rows` holds only the copies at a stop, so the Undo used to find no row for a spare and do nothing. */
  const undo = page.locator(CURRENT_PICK).getByRole('button', { name: /^Undo/ })
  await expect(undo).toBeVisible()
  await undo.click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/pull')).length).toBe(2)
  expect(wire.filter((one) => one.path.endsWith('/orders/pull'))[1]?.body).toMatchObject({
    undo: true,
    targets: [{ box: 9, index: 99, cid: 'cap-spare' }],
  })
})

test('digits reach the spares only while the fold is open', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: sparePlan(), pull: SPARE_PULL })
  await page.getByRole('button', { name: '1 more elsewhere' }).click()
  await expect.poll(() => page.locator(`${CURRENT_PICK} .card-locations-sell`).evaluateAll((els) => els.map((el) => el.getAttribute('aria-keyshortcuts')))).toEqual(['1', '2'])
  await page.getByRole('button', { name: '1 more elsewhere' }).click()
  await expect.poll(() => page.locator(`${CURRENT_PICK} .card-locations-sell`).evaluateAll((els) => els.map((el) => el.getAttribute('aria-keyshortcuts')))).toEqual(['1'])
  await page.keyboard.press('2')
  expect(wire.filter((one) => one.path.endsWith('/orders/pull'))).toHaveLength(0)
})

test('at 820 a picked line keeps its slot numbers clear of the struck name', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1000 })
  await open(page, { orders: oneOpenOrder(), walkPlan: twoCopyPlan(), pull: SPARE_PULL })
  await expect(page.locator('.card-locations-sell[aria-keyshortcuts]').first()).toBeVisible()
  await page.keyboard.press('1')
  const line = page.locator('.orders-walk-line').first()
  await expect(line).toHaveClass(/is-done/)
  const slot = (await line.locator('.orders-walk-slot').boundingBox())!
  const name = (await line.locator('.orders-walk-name').boundingBox())!
  const apart = slot.x + slot.width <= name.x + 0.5 || slot.y >= name.y + name.height - 0.5
  expect(apart, 'the numbers sit beside or under the name, never over it').toBe(true)
  /* AND THE PICK FIGURE STAYS INSIDE THE ROW: it wraps rather than run past the walk column. */
  const pick = (await line.locator('.orders-walk-pick').boundingBox())!
  const press = (await line.locator('.orders-walk-press').boundingBox())!
  expect(pick.x + pick.width, 'the pick figure ends inside the row').toBeLessThanOrEqual(press.x + press.width + 0.5)
})

test('paging with the arrows skips a pick the Hide picked fold has taken off the list', async ({ page }) => {
  const three = walkPlanOf([
    walkPlanStop({
      takes: [
        walkPlanTake(),
        walkPlanTake({ sku: '9191487', name: 'Sunrise', copies: [walkPlanCopy({ index: 30, slot: 26, card: 26, label: 'Box 3, Section 2, Card 26', capture_id: 'cap-c', key: '3/30' })] }),
        walkPlanTake({ sku: '9191488', name: 'Riposte', copies: [walkPlanCopy({ index: 40, slot: 36, card: 36, label: 'Box 3, Section 2, Card 36', capture_id: 'cap-d', key: '3/40' })] }),
      ],
    }),
  ])
  await open(page, { orders: oneOpenOrder(), walkPlan: three, pull: SPARE_PULL })
  await expect(page.locator('.card-locations-sell[aria-keyshortcuts]').first()).toBeVisible()
  await page.keyboard.press('1')
  await expect(page.locator('.orders-walk-line').first()).toHaveClass(/is-done/)
  const hide = page.getByRole('button', { name: /^Picked/ })
  await hide.click()
  await hide.click()
  await expect(page.locator('.orders-walk-line')).toHaveCount(2)
  await page.locator('.orders-walk-press', { hasText: 'Sunrise' }).click()
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Sunrise')
  /* Volcanion is picked and folded: the panel must not step onto a card the column does not show. */
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Sunrise')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.browse-card .browse-hero-name')).toHaveText('Riposte')
})

/* THE QUEUED SALES. A write the test holds (`gatedPulls`) answers only when the test lets it go, so each
   write's place in the line is a state the test reads, never a race against a timer. A case that proves
   "no further write" lets the line drain first, then waits two frames (`afterPaint`). */
function threeCopyPlan(copiesOnHand = 3, take: Partial<WalkPlanTake> = {}): WalkPlan {
  const copies = Array.from({ length: copiesOnHand }, (_, i) =>
    walkPlanCopy({ index: 21 + i, slot: 17 + i, card: 17 + i, label: `Box 3, Section 2, Card ${17 + i}`, capture_id: `cap-${'abcd'[i]}` }),
  )
  return walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ wanted: 3, copies, ...take })] })])
}

/* Two picks, one copy each, so a remounted walk can have a first pick whose only copy is already sold. */
function twoPickPlan(): WalkPlan {
  return walkPlanOf([
    walkPlanStop({ takes: [walkPlanTake({ wanted: 1, copies: [walkPlanCopy({ capture_id: 'cap-a' })] })] }),
    walkPlanStop({
      key: 'box/3/section/3',
      section: 3,
      order: 2,
      takes: [
        /* Owed two, so the sale of the first pick's copy leaves this pick one still owed to its order. */
        walkPlanTake({
          wanted: 2,
          copies: [walkPlanCopy({ index: 22, slot: 18, card: 18, label: 'Box 3, Section 3, Card 18', capture_id: 'cap-b' })],
        }),
      ],
    }),
  ])
}

/* The plan each page was opened with, for a stand-in that follows the sales made on it. */
const openedPlans = new WeakMap<Page, () => WalkPlan>()

/* One answered sale: the order it filled, and of which card. An undo names neither, only its copy. */
type Sold = { readonly order: string; readonly sku: string }

/* The plan as the server answers it after these sales, keyed by the copy sold: a sold copy is in no later plan, its
   pick wants that many less, its order owes that many less of the card, and a pick or stop with nothing left is gone.
   A plan that still lists a sold copy reads to the walk as a sale taken back elsewhere, which drops that sale's Undo. */
function planWithout(plan: WalkPlan, sold: ReadonlyMap<string, Sold>): WalkPlan {
  const owedAfter = (sku: string, refs: readonly WalkPlanRef[]) =>
    refs.map((ref) => ({ ...ref, owed: ref.owed - [...sold.values()].filter((one) => one.order === ref.key && one.sku === sku).length }))
  const stops = plan.stops.map((stop) => ({
    ...stop,
    takes: stop.takes.flatMap((take) => {
      const copies = take.copies.filter((copy) => !sold.has(copy.cid!))
      const wanted = take.wanted - (take.copies.length - copies.length)
      return wanted > 0 && copies.length > 0 ? [{ ...take, copies, wanted, for: owedAfter(take.sku, take.for) }] : []
    }),
  }))
  const shortfall = plan.shortfall.map((short) => ({ ...short, for: owedAfter(short.sku, short.for) }))
  return walkPlanOf(stops.filter((stop) => stop.takes.length > 0), shortfall)
}

/* One pull the server took: a sale adds its copy, an undo takes it back. */
function noteSale(sold: Map<string, Sold>, request: Request): void {
  const body = request.postDataJSON() as { undo?: boolean; source?: string; number?: string; sku?: string; targets: { cid: string }[] }
  if (body.undo === true) sold.delete(body.targets[0]!.cid)
  else sold.set(body.targets[0]!.cid, { order: `${body.source}:${body.number}`, sku: body.sku! })
}

/* The plan route over the one `open` set, without the copies in `sold`. Call it after `open`. A case that stubs a plan
   after this call gets that plan instead. */
async function servePlanWithout(page: Page, sold: ReadonlyMap<string, Sold>): Promise<void> {
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    const opened = openedPlans.get(page)
    if (sold.size === 0 || opened === undefined) return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(planWithout(opened(), sold)) })
  })
}

/* For a case that needs no held write: the plan follows each pull `open` answers. Call it after `open` and before an
   `answerWhen` on the pull, so a write that case fails changes nothing here. */
async function planFollowsSales(page: Page): Promise<void> {
  const sold = new Map<string, Sold>()
  await servePlanWithout(page, sold)
  await page.route(/\/orders\/pull$/, async (route) => {
    noteSale(sold, route.request())
    await route.fallback()
  })
}

/* Every Undo ends by reading the plan again, a moment after its answer. Ask before the press, and await what comes back
   before judging what follows: the read has then reached the page. */
function nextPlanRead(page: Page): () => Promise<void> {
  const read = page.waitForResponse(/\/orders\/walk-plan$/)
  return async () => {
    await (await read).finished()
    await afterPaint(page)
  }
}

/* Its plan follows its own answered writes, over the one `open` set, so call it after `open`. */
async function gatedPulls(page: Page, options: { refuse?: string; malformed?: string } = {}) {
  const seen = {
    asked: [] as string[],
    undone: 0,
    undoneIds: [] as string[],
    undoBodies: [] as unknown[],
    /* How many writes had answered when each reversal arrived: the order of requests, read at arrival. */
    undoneAnswered: [] as number[],
    active: 0,
    mostAtOnce: 0,
    answered: 0,
    held: [] as (() => void)[],
  }
  /* The copies whose sale has been answered, and not yet taken back by an answered undo. */
  const sold = new Map<string, Sold>()
  await servePlanWithout(page, sold)
  await page.route(/\/orders\/pull$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean; targets: { cid: string }[] }
    seen.active += 1
    seen.mostAtOnce = Math.max(seen.mostAtOnce, seen.active)
    if (body.undo === true) {
      seen.undone += 1
      seen.undoneIds.push(body.targets[0]!.cid)
      seen.undoBodies.push(body)
      seen.undoneAnswered.push(seen.answered)
    } else seen.asked.push(body.targets[0]!.cid)
    await new Promise<void>((release) => seen.held.push(release))
    seen.active -= 1
    seen.answered += 1
    /* A 200 whose body is not JSON: the client's own parse throws inside the write, and the write's handling says so. */
    if (body.undo !== true && body.targets[0]!.cid === options.malformed) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"undone": ' })
      return
    }
    if (body.undo !== true && body.targets[0]!.cid === options.refuse) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'copy_gone', message: 'That copy is not in the box any more.' } }),
      })
      return
    }
    noteSale(sold, route.request())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...SPARE_PULL, undone: body.undo === true }) })
  })
  return seen
}

type GatedPulls = Awaited<ReturnType<typeof gatedPulls>>

/* Lets the oldest held write answer, once it has reached the server. */
async function letNextWrite(seen: GatedPulls): Promise<void> {
  await expect.poll(() => seen.held.length).toBeGreaterThan(0)
  seen.held.shift()!()
}

/* The walk takes keys once its first pick is current. `current` is set in an effect after the plan
   lands, so a key pressed in the frames before that effect runs is dropped while the rows already
   show. Wait for the mark the current pick draws, then press. */
async function walkTakesKeys(page: Page): Promise<void> {
  await expect(page.locator('.orders-walk-press[aria-current="true"]').first()).toBeAttached()
}

test('digits pressed in a burst all take effect at once, and the writes go one at a time in press order', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('3')
  await page.keyboard.press('2')
  await page.keyboard.press('1')
  /* No write has been answered, so the rows going at once is the screen, not the server. */
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell`)).toHaveCount(0)
  await expect(page.locator('.orders-walk-line').first()).toHaveClass(/is-done/)
  await expect(page.locator('.bn-toast', { hasText: 'One sale at a time' })).toHaveCount(0)
  await expect.poll(() => seen.asked).toEqual(['cap-c'])
  await letNextWrite(seen)
  await expect.poll(() => seen.asked).toEqual(['cap-c', 'cap-b'])
  await letNextWrite(seen)
  await expect.poll(() => seen.asked).toEqual(['cap-c', 'cap-b', 'cap-a'])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(3)
  expect(seen.mostAtOnce, 'never two writes in flight together').toBe(1)
})

test('a press past what the orders owe refuses, even while earlier sales are still queued', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan(4) })
  const seen = await gatedPulls(page)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(4)
  await walkTakesKeys(page)
  for (const key of ['1', '2', '3', '4']) await page.keyboard.press(key)
  await expect(page.locator('.bn-toast', { hasText: 'Nobody here still owes a copy' })).toBeVisible()
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell`)).toHaveCount(1)
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await letNextWrite(seen)
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b'])
  await letNextWrite(seen)
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b', 'cap-c'])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(3)
  await afterPaint(page)
  expect(seen.asked, 'the refused press sent no fourth write').toEqual(['cap-a', 'cap-b', 'cap-c'])
})

test('a refused write puts back only its own row, and the writes behind it still run', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page, { refuse: 'cap-b' })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  await page.keyboard.press('3')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await letNextWrite(seen)
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b'])
  await letNextWrite(seen)
  await expect(page.locator('.bn-toast', { hasText: 'That copy is not in the box any more.' })).toBeVisible()
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ })).toHaveCount(0)
  await expect(rows.nth(2).getByRole('button', { name: /^Mark Sold/ })).toHaveCount(0)
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b', 'cap-c'])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(3)
  /* The order still wants one, so the put-back row sells again. */
  await rows.nth(1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => seen.asked.length).toBe(4)
})

test('Undo on a sale still queued cancels it with no server call', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  const undo = rows.nth(1).getByRole('button', { name: /^Undo/ })
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ })).toBeVisible()
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(1)
  await afterPaint(page)
  expect(seen.asked, 'the cancelled sale never went out').toEqual(['cap-a'])
  expect(seen.undone, 'a cancelled sale is never undone on the server').toBe(0)
})

test('the Undo of a sale whose write is in flight is disabled, and a recorded one still undoes', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const undo = rows.nth(0).getByRole('button', { name: /^Undo/ })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await expect(undo).toBeDisabled()
  await letNextWrite(seen)
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect.poll(() => seen.undone).toBe(1)
  await letNextWrite(seen)
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
})

test('U on a sale still in flight undoes that newest press once its write lands, never the older one', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await letNextWrite(seen)
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ })).toBeEnabled()
  await page.keyboard.press('2')
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b'])
  /* cap-b is in flight: its reversal waits behind its write, and goes out only once that lands. */
  await page.keyboard.press('u')
  await letNextWrite(seen)
  await expect.poll(() => seen.undone).toBe(1)
  /* The Undo reads the plan again, a moment later. The rows are looked at once that read is drawn. */
  const reread = page.waitForResponse(/\/orders\/walk-plan$/)
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(3)
  await (await reread).finished()
  await afterPaint(page)
  expect(seen.undoneIds, 'U reversed the newest press only').toEqual(['cap-b'])
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ })).toBeVisible()
})

test('U on a sale still queued cancels it, and the server never hears of it', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  /* cap-a is in flight, so cap-b waits in the line, queued and not yet sent. */
  await page.keyboard.press('2')
  await expect(rows.nth(1).getByRole('button', { name: /^Undo/ })).toBeEnabled()
  await page.keyboard.press('u')
  await expect(rows.nth(1).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(1)
  await afterPaint(page)
  expect(seen.asked, 'the cancelled sale never went out').toEqual(['cap-a'])
  expect(seen.undone, 'a cancelled sale is never undone on the server').toBe(0)
})

/* A REMOUNT IS A HASH ROUTE CHANGE AWAY AND BACK. The walk is unmounted and mounted again; the line is the page's
   one line, so a sale still in it must come back to the walk that mounts next, with its toast and its `U`. */
test('a remount with a sale in flight keeps it: the toast fires, its row reads Sold with Undo, and U undoes that sale, not the older one', async ({
  page,
}) => {
  await stubStore(page)
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  const rowOf = (index: number) => page.locator(`${CURRENT_PICK} [data-copy-key="3/${index}"]`)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(1)
  await page.keyboard.press('2')
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b'])
  /* cap-b is out, and the walk is left and come back to while it is. */
  await page.locator('a.app-nav-link[href="#/shipping"]').click()
  await expect(page).toHaveURL(/#\/shipping/)
  await page.locator('a.app-nav-link[href="#/orders"]').click()
  await expect(rows, 'the walk that mounts next lists the two copies not yet written as sold').toHaveCount(2)
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(2)
  /* cap-b is recorded, so cap-a's receipt has lost its Undo: only the newest receipt keeps one. */
  await expect(page.locator('.bn-toast-receipt button.bn-toast-action')).toHaveCount(1)
  await expect(rowOf(22).getByRole('button', { name: /^Undo/ })).toBeVisible()
  await expect(rowOf(23).getByRole('button', { name: /^Undo/ })).toHaveCount(0)
  await page.keyboard.press('u')
  await expect.poll(() => seen.undoneIds, 'U reversed the newest press, the one left in flight').toEqual(['cap-b'])
  await letNextWrite(seen)
  await expect(rowOf(22).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`).getByRole('button', { name: /^Undo/ }), 'U did not hand the older sale an Undo here').toHaveCount(0)
})

/* THE TOAST'S UNDO BEHIND A SALE. The toast's own Undo runs through the page's line, so it waits for the write in
   flight, and its reversal reaches the server only once that write has answered. */
test('a toast Undo for an earlier sale waits for the sale in flight, and its reversal goes out only after that write answers', async ({
  page,
}) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await letNextWrite(seen)
  const toastUndo = page.locator('.bn-toast-receipt button.bn-toast-action')
  await expect(toastUndo).toHaveText('Undo')
  await page.keyboard.press('2')
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b'])
  await toastUndo.click()
  await letNextWrite(seen)
  await expect.poll(() => seen.undoneIds, 'the reversal of the earlier sale went out').toEqual(['cap-a'])
  expect(seen.undoneAnswered, 'the reversal arrived only after the in-flight write had answered (two writes answered by then)').toEqual([2])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(3)
})

/* THE LINE'S WORKER SURVIVES A THROW. A malformed answer makes the client throw inside the worker: the sale that threw
   is put back and said so, and the next sale queued behind it still goes out. */
test('a throw inside the line worker rolls its sale back, toasts it, and the next queued sale still sends', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page, { malformed: 'cap-a' })
  const rows = page.locator(`${CURRENT_PICK} .card-locations-row`)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await page.keyboard.press('2')
  await letNextWrite(seen)
  const toast = page.locator('.bn-toast', { has: page.locator('.bn-toast-title', { hasText: SALE_TITLE }) })
  await expect(toast.locator('.bn-toast-title'), 'a throw in the line worker may follow a commit, so the toast says the store did not confirm the sale').toHaveText(SALE_TITLE)
  await expect(toast.locator('.bn-toast-body'), 'the body names the card and its place, and what to press again').toHaveText(SALE_BODY)
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect.poll(() => seen.asked, 'the next queued sale still went out').toEqual(['cap-a', 'cap-b'])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(2)
  await expect(rows.nth(1).getByRole('button', { name: /^Undo/ })).toBeVisible()
})

/* THE GAP IN A REMOUNTED WALK. The first pick's only copy is sold and still in the line, so the walk that mounts
   again has no unsold copy at its first pick. A digit pressed in the gap must act on the first pick with an unsold copy. */
test('a digit pressed in the gap of a remounted walk, whose first pick is already sold, sells the first pick with an unsold copy', async ({
  page,
}) => {
  await stubStore(page)
  await open(page, { orders: oneOpenOrder(), walkPlan: twoPickPlan() })
  const seen = await gatedPulls(page)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(1)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await page.locator('a.app-nav-link[href="#/shipping"]').click()
  await expect(page).toHaveURL(/#\/shipping/)
  /* Armed on the live page, so it is in place before the route comes back and draws the plan's rows. */
  await page.evaluate(gapDigitPress, '1')
  await page.locator('a.app-nav-link[href="#/orders"]').click()
  await expect
    .poll(() => page.evaluate(() => (window as Window & { __gapPress?: string }).__gapPress), {
      message: 'the digit went in before the remounted walk set its current pick',
    })
    .toBe('unset')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await letNextWrite(seen)
  await expect.poll(() => seen.asked, 'the digit sold the first pick with an unsold copy, cap-b').toEqual(['cap-a', 'cap-b'])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(2)
})

/* THE TAB CLOSES WITH A SALE IN THE LINE. A sale the line holds is drawn as sold but is not yet on the
   server, so closing the page would lose it: `beforeunload` is prevented while one is queued or in flight. */

/* THE DIGIT IN THE GAP. The plan's rows draw in one commit, and the walk's `current` is set by an effect after
   it, so a key pressed between the two finds no current pick. A key from Playwright arrives after that effect,
   so this init script presses the digit from a MutationObserver: its callback is a microtask that runs right
   after the commit's DOM writes, before the effect's task. It records whether `current` was unset at the press. */
function gapDigitPress(key: string): void {
  const gap = window as Window & { __gapPress?: string }
  new MutationObserver(() => {
    if (gap.__gapPress !== undefined || document.querySelector('.card-locations-sell[aria-keyshortcuts]') === null) return
    gap.__gapPress = document.querySelector('.orders-walk-press[aria-current="true"]') === null ? 'unset' : 'set'
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  }).observe(document, { childList: true, subtree: true })
}

async function pressDigitInTheGap(page: Page, digit: string): Promise<void> {
  /* Armed on a live page instead (`page.evaluate(gapDigitPress, digit)`) when a hash route change remounts the walk. */
  await page.addInitScript(gapDigitPress, digit)
}

test('closing the tab asks first while a sale write is in the line, and an in-app hash route change does not', async ({
  page,
}) => {
  /* The shell's own reads on a route change (`/queues`, `/graveyard`) reach the seal unless stubbed. */
  await stubStore(page)
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await walkTakesKeys(page)
  expect(await unloadPrevented(page), 'no sale is in the line, so nothing asks').toBe(false)
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  expect(await unloadPrevented(page), 'a write in flight asks before the tab closes').toBe(true)
  /* The second sale is queued behind the first, and the line still holds it. */
  await page.evaluate(() => {
    const counted = window as Window & { __unloads?: number }
    counted.__unloads = 0
    window.addEventListener('beforeunload', () => {
      counted.__unloads = (counted.__unloads ?? 0) + 1
    })
  })
  await page.locator('a.app-nav-link[href="#/inventory"]').click()
  await expect(page).toHaveURL(/#\/inventory/)
  expect(
    await page.evaluate(() => (window as Window & { __unloads?: number }).__unloads ?? 0),
    'an in-app hash route change fires no beforeunload',
  ).toBe(0)
  expect(await unloadPrevented(page), 'the line still holds the sales after the route change').toBe(true)
  await letNextWrite(seen)
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b'])
  await letNextWrite(seen)
  await expect.poll(() => seen.answered).toBe(2)
  await expect.poll(() => unloadPrevented(page)).toBe(false)
})

test('a digit pressed before the walk sets its current pick sells the first pick, and is not dropped', async ({
  page,
}) => {
  await pressDigitInTheGap(page, '1')
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan(), pull: SPARE_PULL })
  await expect
    .poll(() => page.evaluate(() => (window as Window & { __gapPress?: string }).__gapPress), {
      message: 'the digit went in before the walk set its current pick',
    })
    .toBe('unset')
  await expect
    .poll(() =>
      wire
        .filter((one) => one.path.endsWith('/orders/pull'))
        .map((one) => (one.body as { targets: { cid: string }[] }).targets[0]!.cid),
    )
    .toEqual(['cap-a'])
})

test('the pick figure never breaks "1 here" across lines in a narrow column', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1000 })
  /* One card at two places: the second row says only how many are there, the row's one figure of two words. */
  const second = walkPlanStop({ key: 'box/5/section/1', box: 5, section: 1, order: 2, takes: [walkPlanTake({ copies: [walkPlanCopy({ box: 5, index: 9, capture_id: 'cap-far', label: 'Box 5, Section 1, Card 1' })] })] })
  await open(page, { orders: oneOpenOrder(), walkPlan: walkPlanOf([walkPlanStop(), second]) })
  const pick = page.locator('.orders-walk-pick').nth(1)
  await expect(pick).toHaveText('1 here')
  await pick.evaluate((el) => { (el as HTMLElement).style.width = '12px' })
  /* The words' own line boxes: a figure that wraps inside its pill has two. */
  const lines = await pick.locator('.bn-pill').evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return new Set([...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.top + box.height / 2))).size
  })
  expect(lines, 'the figure stays on one line').toBe(1)
})

/* THE SALE'S BURST, FORWARD AND BACK, ON THE WALK. The 1/2 keys reach `onSell` and never the button,
   so the burst is noted in the sell path, not in the button's onClick. */
const BILLS = '.card-locations-bill'
const REVERSE_BILLS = '.card-locations-bill.is-reverse'

test('a sale by key draws the bills', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: twoCopyPlan() })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`)).toHaveCount(2)
  await page.keyboard.press('1')
  await expect(page.locator(`${CURRENT_PICK} .card-locations-undo`).first()).toBeVisible()
  await expect(page.locator(`${CURRENT_PICK} ${BILLS}`).first()).toBeAttached()
})

test('a quick undo plays the bills back, by click and by key; a late one plays none', async ({ page }) => {
  await page.addInitScript(() => {
    const real = Date.now.bind(Date)
    ;(window as unknown as { __skew: number }).__skew = 0
    Date.now = () => real() + (window as unknown as { __skew: number }).__skew
  })
  await open(page, { orders: oneOpenOrder(), walkPlan: twoCopyPlan() })
  await planFollowsSales(page)
  const undo = page.locator(`${CURRENT_PICK} .card-locations-undo`)
  const sold = page.locator(`${CURRENT_PICK} .card-locations-sell`)
  await expect(sold).toHaveCount(2)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect(undo).toHaveCount(1)
  await expect(page.locator(BILLS)).toHaveCount(0)
  const planAfterClick = nextPlanRead(page)
  await undo.click()
  await expect(sold).toHaveCount(2)
  await expect(page.locator(REVERSE_BILLS).first()).toBeAttached()
  await planAfterClick()
  /* The burst ends on the last bill's own end, and takes its bills with it. */
  await expect(page.locator(BILLS)).toHaveCount(0)
  /* THE SAME BY KEY. */
  await page.keyboard.press('1')
  await expect(undo).toHaveCount(1)
  /* The Undo is live once its sale has drawn, and U is pressed only then. */
  await expect(undo).toBeEnabled()
  const planAfterKey = nextPlanRead(page)
  await page.keyboard.press('u')
  await expect(sold).toHaveCount(2)
  await expect(page.locator(REVERSE_BILLS).first()).toBeAttached()
  await planAfterKey()
  await expect(page.locator(BILLS)).toHaveCount(0)
  /* AFTER THE WINDOW, an undo stays as it is today. */
  await page.keyboard.press('1')
  await expect(undo).toHaveCount(1)
  await page.evaluate(() => { (window as unknown as { __skew: number }).__skew = 16000 })
  const planAfterLate = nextPlanRead(page)
  await undo.click()
  await expect(sold).toHaveCount(2)
  await planAfterLate()
  await expect(page.locator(BILLS)).toHaveCount(0)
})

/* THE WHEEL OVER A COPY ROW SCROLLS THE PAGE, as on Inventory: no list under the rows keeps a wheel of its own. */
test('the wheel over a copy row scrolls the page, never a list inside it', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 420 })
  const copies = Array.from({ length: 9 }, (_, i) =>
    walkPlanCopy({ index: 30 + i, slot: 30 + i, card: 30 + i, label: `Box 3, Section 2, Card ${30 + i}`, capture_id: `cap-${i}` }),
  )
  await open(page, { orders: oneOpenOrder(), walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ copies })] })]) })
  const row = page.locator(`${CURRENT_PICK} .card-locations-row`).first()
  await expect(row).toBeVisible()
  const box = (await row.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const tops = () =>
    page.evaluate(() => ({
      page: document.scrollingElement!.scrollTop,
      inner: [...document.querySelectorAll('*')].filter((el) => el !== document.scrollingElement && el.scrollTop > 0).length,
    }))
  await page.mouse.wheel(0, 120)
  await expect.poll(async () => (await tops()).page).toBeGreaterThan(0)
  expect((await tops()).inner).toBe(0)
  /* A LIST THAT COULD SCROLL, even while its rows happen to fit: a taller card would trap the wheel in it
     (`overscroll-behavior: contain`) and the page would stop moving. Nothing under the pick may be a scroller. */
  const scrollers = await page.locator(CURRENT_PICK).evaluate((line) =>
    [line, ...line.querySelectorAll('*')].filter((el) => !el.closest('.orders-strip') && /auto|scroll/.test(getComputedStyle(el).overflowY)).map((el) => el.className),
  )
  expect(scrollers).toEqual([])
})

/* A TALL PANE IS REACHED BY THE PAGE'S OWN SCROLL. The column is sticky from 1000px, and a sticky column taller
   than the window holds its top edge, so its lower copies come into view only at the very end of a long rail.
   Three copies at the stop and three spares, opened, are taller than 900px, and ninety more picks make the rail longer than the pane, the case where
   a sticky column holds its top: the last Mark sold must come into view by the wheel, well before the page ends. */
test('a pane taller than the window reaches its last copy by page scroll, at 1440 by 900', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const at = (i: number, here: boolean) =>
    walkPlanCopy({ box: 3 + (here ? 0 : 6), index: 30 + i, slot: 30 + i, card: 30 + i, label: `Box ${3 + (here ? 0 : 6)}, Section 2, Card ${30 + i}`, capture_id: `cap-${here ? 'h' : 's'}${i}`, key: `${3 + (here ? 0 : 6)}/${30 + i}`, here })
  const copies = [...Array.from({ length: 3 }, (_, i) => at(i, true)), ...Array.from({ length: 3 }, (_, i) => at(i, false))]
  await open(page, { orders: oneOpenOrder(), walkPlan: walkPlanOf([walkPlanStop({ takes: [walkPlanTake({ copies }), ...Array.from({ length: 90 }, (_, i) => walkPlanTake({ sku: `92000${i}`, name: `Filler ${i}`, copies: [walkPlanCopy({ index: 60 + i, slot: 60 + i, card: 60 + i, label: `Box 3, Section 2, Card ${60 + i}`, capture_id: `cap-f${i}`, key: `3/${60 + i}` })] }))] })]) })
  await page.getByRole('button', { name: '3 more elsewhere' }).click()
  const sells = page.locator(`${CURRENT_PICK} .card-locations-sell`)
  await expect(sells).toHaveCount(6)
  await page.evaluate(() => window.scrollTo(0, 0))
  const last = sells.last()
  const inView = () => last.evaluate((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight })
  await page.mouse.move(900, 500)
  for (let i = 0; i < 40 && !(await inView()); i += 1) {
    await page.mouse.wheel(0, 300)
    await afterPaint(page)
  }
  expect(await inView(), 'the last copy never came into view by the wheel').toBe(true)
  /* NOT ONLY AT THE END OF THE PAGE: a pinned column releases its lower half only when the whole rail has scrolled by. */
  const { top, end } = await page.evaluate(() => ({ top: document.scrollingElement!.scrollTop, end: document.scrollingElement!.scrollHeight - innerHeight }))
  expect(top, `the last copy came into view only at ${top} of ${end}`).toBeLessThan(end - 500)
  await expect(page.locator('.orders-cardcol')).toHaveAttribute('data-tall', 'true')
})

/* A KEY MUST NOT SELL A COPY NOBODY CAN SEE. Below the pane's breakpoint the pane is hidden in CSS until the
   card sheet opens (a phone-width spec is off by the owner's switch, so the hidden state is forced here with the
   same `display: none` the container query sets). */
test('a digit sells nothing while the pane is hidden and the sheet is closed', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: twoCopyPlan() })
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`)).toHaveCount(2)
  await page.addStyleTag({ content: '.orders-cardcol { display: none !important; }' })
  await page.keyboard.press('1')
  await page.waitForTimeout(400) // keep: asserts a digit sells nothing
  expect(wire.filter((one) => one.path.endsWith('/orders/pull'))).toHaveLength(0)
})

/* THE PHONE'S CARD SHEET IS NOT INERT, so its Mark Sold is the one press that reaches a held frame. A phone-width spec is
   off by the owner's switch, so the walk's body is narrowed under 560px with a style and the sheet opens at this width. */
test('a Mark Sold press in the card sheet during a re-plan sells nothing', async ({ page }) => {
  const ada = seededOrder({ number: 'A0001', buyer: 'Ada Lovelace', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const ben = seededOrder({ number: 'B0002', buyer: 'Ben Franklin', status: 'Ready to Ship', placedAt: '2026-08-15T00:00:00+00:00', reason: 'resolved' })
  let sold = false
  const world = () =>
    sold
      ? payloadOf([{ ...ada.row, open: false, recorded: 1, progress: ada.row.progress.map((one) => ({ ...one, recorded: 1, outstanding: 0 })) }, ben.row], [ben.resolved])
      : payloadOf([ada.row, ben.row], [ada.resolved, ben.resolved])
  const takeOf = (one: typeof ada, name: string, index: number) =>
    walkPlanTake({
      sku: `SKU-${one.row.number}`,
      name,
      for: [{ key: one.row.key, number: one.row.number, buyer: String(one.row.buyer), owed: 1 }],
      copies: [walkPlanCopy({ index, capture_id: `cap-${one.row.number}` })],
    })
  const wire = await open(page, {
    orders: world,
    pull: () => {
      sold = true
      return { undone: false, order_key: ada.row.key, sku: 'SKU-A0001', newly: 1, recorded: 1, outstanding: 0, places: [], sales: [] }
    },
  })
  let release!: () => void
  const held = new Promise<void>((done) => { release = done })
  let replan = false
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    const keys = (route.request().postDataJSON() as { keys: string[] }).keys
    const hasAda = keys.includes(ada.row.key)
    if (sold && !hasAda) {
      replan = true
      await held
    }
    const takes = [...(hasAda ? [takeOf(ada, 'Volcanion', 21)] : []), ...(keys.includes(ben.row.key) ? [takeOf(ben, 'Sunrise', 22)] : [])]
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walkPlanOf([walkPlanStop({ takes })])) })
  })
  const pulls = () => wire.filter((one) => one.path.endsWith('/orders/pull'))
  await page.getByRole('button', { name: /^start walk/i }).click()
  await expect(page.locator('.orders-walk-line')).toHaveCount(2)
  await page.addStyleTag({ content: '.orders-body { max-width: 540px !important; }' })
  await page.locator('.orders-walk-line', { hasText: 'Volcanion' }).locator('.orders-walk-press').click()
  const sheet = page.locator('.orders-card-sheet')
  const sell = sheet.getByRole('button', { name: /^Mark Sold/ }).first()
  await sell.click()
  await expect.poll(() => replan, { message: 'the sale closed no order, so no re-plan is out' }).toBe(true)
  await expect(page.locator('.orders-walk'), 'control: the walk is held').toHaveAttribute('aria-busy', 'true')
  await sheet.getByRole('button', { name: 'Next Pick' }).click()
  await expect(sheet, 'control: the sheet shows the other buyer’s card').toContainText('Sunrise')
  expect(pulls(), 'control: one sale so far').toHaveLength(1)
  await sell.press('Enter')
  await expect.soft(page.getByText('The cards to pick are still being read'), 'the press says why it sold nothing').toBeVisible({ timeout: 2000 })
  await page.waitForTimeout(300) // keep: asserts no second sale is sent over 300ms
  expect(pulls(), 'a sale was sent from the held frame').toHaveLength(1)
  /* ALLOWED: once the plan lands, the same press sells. */
  release()
  await expect(page.locator('.orders-walk')).not.toHaveAttribute('aria-busy', 'true')
  /* A dismissed toast stays in the page, faded, while a newer one stands (D313), so the note is counted by its mark. */
  await expect(page.locator('.bn-toast:not([data-leaving])', { hasText: 'The cards to pick are still being read' }), 'the note leaves once the read ends').toHaveCount(0)
  await sell.press('Enter')
  await expect.poll(() => pulls().length, { message: 'the landed plan sold nothing' }).toBe(2)
})

/* ------------------------------------------------------------------------------------- 21
 *
 * THE DEFAULT VIEW IS A SET OF VISIBLE PICKS (owner's rulings, amending D270): "search should find
 * everything that my filters are set to", and the landing view must "feel apparent by going to
 * filters and seeing stuff preselected". No hidden base: at rest Show carries an "Open" pick and
 * clearing the picks lists open and done together; search narrows within what the bar shows and
 * nothing else.
 *
 * EVERY OPEN BUYER SHOWS AT REST (the owner, 14:10 CST December 27, 2026, "A: Show them by default"), so "Hide
 * unpullable" is off at rest. A buyer whose open orders are all gone at TCGplayer (shipped or completed) is held back
 * at rest, counted beside "N of M", and shown on one press. A status the rule does not know stays listed.
 *
 * FIXTURE. Alice: open, a card on hand. Bob: open, short (nothing on hand). Durran Wright: done,
 * "Shipped - In Transit". `second` adds Cora, a second buyer with a card on hand. `gone` adds Erin (shipped, card on
 * hand), Finn (delivered, none), Gail (a completed word the server leaves open), Hana (one shipped order and one Ready
 * to Ship), Ivy (a word no rule knows) and Jules (Completed - Paid, which the server sends closed, still owing).
 * `allGone` leaves no open buyer but two the rest view holds back, Erin and Finn, beside Durran Wright.
 * `erin` adds Erin alone, so the rest view holds one buyer back and lists one with a card on hand. `refunded` adds
 * Kit (Completed - Refunded) and Lou (Completed - Canceled), completed words the server leaves open. `longNames` adds
 * two buyers with a card on hand and one long name between them, for a search that makes the count line long. `dee` adds
 * Dee, who wants 2 copies of one card: `one` has 1 of them on hand, `sold` is the same buyer after that copy was sold.
 * `owing` adds three done buyers whose completed order still owes a copy: Nia and Otto have it on hand, Pia does not.
 */
const DURRAN_NUMBER = 'D0004'
function restWorld(add: { second?: boolean; gone?: boolean; allGone?: boolean; erin?: boolean; refunded?: boolean; longNames?: boolean; dee?: 'one' | 'sold'; owing?: boolean } = {}): OrdersPayload {
  const alice = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
  const bob = seededOrder({ number: 'B0002', buyer: 'Bob', status: 'Ready to Ship', placedAt: '2026-08-15T00:00:00+00:00', reason: 'short' })
  const durran = order({
    key: `TCGplayer:${DURRAN_NUMBER}`,
    number: DURRAN_NUMBER,
    buyer: 'Durran Wright',
    status: 'Shipped - In Transit',
    open: false,
    recorded: 1,
    placed_at: '2026-07-01T00:00:00+00:00',
    progress: [{ sku: SKU, wanted: 1, recorded: 1, outstanding: 0, over: 0, copies: [], at: null, by_hand: 0, reason: null, declared_kind: null, closed_at: null, closed_reason: null }],
  })
  const extra: ReturnType<typeof seededOrder>[] = []
  const seed = (number: string, buyer: string, status: string, reason: ResolvedLine['reason'] = 'resolved') =>
    extra.push(seededOrder({ number, buyer, status, placedAt: '2026-08-20T00:00:00+00:00', reason }))
  /* A completed order the server sends closed, with its copy still owed. */
  const closedOwing = (number: string, buyer: string, reason?: ResolvedLine['reason']) => {
    seed(number, buyer, 'Completed - Paid', reason)
    const one = extra.at(-1)!
    one.row = { ...one.row, open: false, terminal: true }
  }
  if (add.second) seed('C0003', 'Cora', 'Ready to Ship')
  if (add.gone) {
    seed('E0005', 'Erin', 'Shipped - In Transit')
    seed('F0006', 'Finn', 'Shipped - Delivered', 'no_copies_on_hand')
    seed('G0007', 'Gail', 'Completed - Payment Pending')
    seed('H0008', 'Hana', 'Shipped - In Transit')
    seed('H0009', 'Hana', 'Ready to Ship')
    seed('I0010', 'Ivy', 'Zorbo Pending')
    closedOwing('J0011', 'Jules')
  }
  if (add.allGone) {
    seed('E0005', 'Erin', 'Shipped - In Transit')
    seed('F0006', 'Finn', 'Shipped - Delivered', 'no_copies_on_hand')
  }
  if (add.erin) seed('E0005', 'Erin', 'Shipped - In Transit')
  if (add.longNames) {
    seed('M0014', 'Maximiliana Alexandrina Featherstonehaugh', 'Ready to Ship')
    seed('M0015', 'Maximiliana Alexandrina Featherstonehaugh Junior', 'Ready to Ship')
  }
  if (add.refunded) {
    seed('K0012', 'Kit', 'Completed - Refunded')
    seed('L0013', 'Lou', 'Completed - Canceled')
  }
  if (add.dee) {
    seed('N0016', 'Dee', 'Ready to Ship', 'short')
    const dee = extra.at(-1)!
    const sold = add.dee === 'sold'
    const was = dee.resolved.lines[0]!
    const now: ResolvedLine = {
      ...was,
      reason: sold ? 'no_copies_on_hand' : 'short',
      wanted: 2,
      owed: sold ? 1 : 2,
      fulfilled: sold ? 0 : 1,
      outstanding: 1,
      on_hand: sold ? 0 : 1,
      sold: sold ? 1 : 0,
      picks: sold ? [] : [pick({ capture_id: 'cap-N0016', card_name: 'Dee' })],
      line: { ...was.line, quantity: 2 },
    }
    const recorded = sold ? 1 : 0
    dee.resolved = { ...dee.resolved, lines: [now] }
    dee.row = { ...dee.row, wanted: 2, recorded, lines: [now.line], progress: [{ ...dee.row.progress[0]!, wanted: 2, recorded, outstanding: 2 - recorded }] }
  }
  if (add.owing) {
    closedOwing('P0017', 'Nia')
    closedOwing('P0018', 'Otto')
    closedOwing('P0019', 'Pia', 'no_copies_on_hand')
  }
  const owing = add.allGone ? [] : [alice, { row: bob.row, resolved: { ...bob.resolved, outstanding: 2 } }]
  return payloadOf(
    [...owing.map((one) => one.row), durran, ...extra.map((one) => one.row)],
    [...owing.map((one) => one.resolved), ...extra.map((one) => one.resolved)],
  )
}
/* The space a row's figure draws between its number and its word. A text assert cannot see a dropped space. */
const figureGap = (row: Locator) =>
  row.locator('.orders-index-figure b').evaluate((number) => {
    const word = document.createRange()
    word.selectNodeContents(number.parentElement!.lastChild!)
    return word.getBoundingClientRect().left - number.getBoundingClientRect().right
  })
const restRows = (page: Page) => page.locator('.orders-index-row')
const searchBox = (page: Page) => page.locator('.bn-filterbar-search .search-field-input')
async function showOption(page: Page, name: RegExp): Promise<Locator> {
  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  return page.getByRole('listbox', { name: 'Show' }).getByRole('option', { name })
}
async function toggleShow(page: Page, name: RegExp): Promise<void> {
  await (await showOption(page, name)).click()
  await closeFilters(page)
}

for (const width of [1440, 820]) {
  test.describe(`the default view is visible picks, at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('at rest the bar shows Open picked and Hide unpullable off, every open buyer is listed, and the Filters badge is zero', async ({ page }) => {
      await open(page, { orders: restWorld(), landing: true })
      await expect(restRows(page).filter({ hasText: 'Alice' })).toHaveCount(1)
      await expect(restRows(page).filter({ hasText: 'Bob' }), 'the open buyer with no card on hand is not listed at rest').toHaveCount(1)
      await expect(restRows(page)).toHaveCount(2)
      await expect(restRows(page).filter({ hasText: 'Bob' }), 'a buyer with nothing on hand does not say Short on the row').toContainText('Short')
      await expect(restRows(page).filter({ hasText: 'Alice' })).not.toContainText(/short/i)
      expect(await figureGap(restRows(page).filter({ hasText: 'Bob' })), 'the number runs into the word Short').toBeGreaterThan(1)
      await expect(page.locator(`${VIEW} .bn-filterbar-trigger .bn-icon-count`)).toHaveCount(0)
      await expect(await showOption(page, /^Open/)).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('listbox', { name: 'Show' }).getByRole('option', { name: /^Done/ })).toHaveAttribute('aria-selected', 'false')
      await page.keyboard.press('Escape')
      await expect(page.locator('.bn-filterbar-sheet-body').getByRole('button', { name: /^Hide unpullable/ })).toHaveAttribute('aria-pressed', 'false')
      await closeFilters(page)
      /* Rest needs no query string, and a reload at rest stays at rest. */
      await expect(page).not.toHaveURL(/\?/)
      await page.reload()
      await expect(restRows(page)).toHaveCount(2)
      await expect(page).not.toHaveURL(/\?/)
    })

    test('clearing Open lists open and done together; Done alone lists done; Open plus Done lists both', async ({ page }) => {
      await open(page, { orders: restWorld(), landing: true })
      await toggleShow(page, /^Open/)
      await expect(restRows(page)).toHaveCount(3)
      await expect(restRows(page).filter({ hasText: 'Durran Wright' })).toHaveCount(1)
      await toggleShow(page, /^Done/)
      await expect(restRows(page)).toHaveCount(1)
      await expect(restRows(page)).toContainText('Durran Wright')
      await toggleShow(page, /^Open/)
      await expect(restRows(page)).toHaveCount(3)
      await expect(page).toHaveURL(/show=done/)
      await expect(page).toHaveURL(/show=open/)
    })

    test('search narrows within what the bar shows: a done buyer is found only once Done is in', async ({ page }) => {
      await open(page, { orders: restWorld(), landing: true })
      await searchBox(page).fill('durran')
      await expect(restRows(page)).toHaveCount(0)
      await toggleShow(page, /^Done/)
      await expect(restRows(page)).toHaveCount(1)
      await expect(restRows(page)).toContainText('Durran Wright')
      /* Clearing Show instead finds them too. */
      await toggleShow(page, /^Done/)
      await expect(restRows(page)).toHaveCount(0)
      await toggleShow(page, /^Open/)
      await expect(restRows(page)).toHaveCount(1)
    })

    /* TURNED ROUND (the owner, 14:10 CST December 27, 2026: "A: Show them by default"). */
    test('the open buyer with no card on hand is listed at rest, and Hide unpullable on takes him off', async ({ page }) => {
      await open(page, { orders: restWorld(), landing: true })
      await expect(restRows(page).filter({ hasText: 'Alice' })).toHaveCount(1)
      await expect(restRows(page).filter({ hasText: 'Bob' }), 'the open buyer with no card on hand is not listed at rest').toHaveCount(1)
      await expect(restRows(page).filter({ hasText: 'Durran Wright' })).toHaveCount(0)
      await (await openFilters(page)).getByRole('button', { name: /^Hide unpullable/ }).click()
      await closeFilters(page)
      await expect(restRows(page)).toHaveCount(1)
      await expect(restRows(page)).toContainText('Alice')
      await expect(page).toHaveURL(/pullable=1/)
      await expect(page.locator(`${VIEW} .bn-filterbar-trigger .bn-icon-count`)).toHaveText('1')
    })

    test('Start Walk ticks only the buyers with something to pick', async ({ page }) => {
      /* Dee has one of her two copies on hand. That one is sold on this screen before the claims below. */
      let sold = false
      await open(page, {
        orders: () => restWorld({ second: true, dee: sold ? 'sold' : 'one' }),
        landing: true,
        walkPlan: walkPlanOf([
          walkPlanStop({
            takes: [
              walkPlanTake({
                sku: 'SKU-N0016',
                wanted: 2,
                for: [{ key: 'TCGplayer:N0016', number: 'N0016', buyer: 'Dee', owed: 2 }],
                copies: [walkPlanCopy({ capture_id: 'cap-N0016' })],
              }),
            ],
          }),
        ]),
        pull: () => {
          sold = true
          return { undone: false, order_key: 'TCGplayer:N0016', sku: 'SKU-N0016', newly: 1, recorded: 1, outstanding: 1, places: [place()], sales: [] }
        },
      })
      const dee = restRows(page).filter({ hasText: 'Dee' })
      const deeTicked = page.locator('.orders-index-item', { hasText: 'Dee' }).locator('input:checked')
      const bar = page.locator(`${VIEW} .orders-filterbar`)
      await expect(dee, 'control: the row is not short while a copy is on hand').not.toContainText(/short/i)
      await bar.getByRole('button', { name: /^start walk/i }).click()
      await expect(deeTicked, 'control: Start Walk ticks the buyer while she has a copy on hand').toHaveCount(1)
      const sell = page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ })
      await expect(sell).toHaveCount(1)
      /* Each row as its buyer and its place on the page. */
      const rowPlaces = () =>
        restRows(page).evaluateAll((rows) =>
          rows.map((row) => `${row.querySelector('.orders-index-number')!.textContent} at ${Math.round(row.getBoundingClientRect().top + window.scrollY)}`),
        )
      await settleMotion(page)
      const stood = await rowPlaces()
      await sell.click()
      await expect(dee, 'the sale left the row with no word for nothing on hand').toContainText(/1\s*Short/)
      await settleMotion(page)
      expect.soft(await rowPlaces(), 'the sale moved a row').toEqual(stood)
      await bar.getByRole('button', { name: /^stop\b/i }).click()
      await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(0)

      await expect(restRows(page).filter({ hasText: 'Cora' })).toHaveCount(1)
      await expect(restRows(page).filter({ hasText: 'Bob' }), 'the open buyer with no card on hand is not listed at rest').toHaveCount(1)
      const bobTick = page.locator('.orders-index-item', { hasText: 'Bob' }).locator('.orders-index-tick input')
      await expect(bobTick, 'the buyer with nothing on hand has no tick to press by hand').toHaveCount(1)
      await bar.getByRole('button', { name: /^start walk/i }).click()
      await expect(bar.getByRole('button', { name: /^stop\b/i })).toBeVisible()
      await expect.soft(deeTicked, 'Start Walk ticked the buyer whose last copy on hand was sold').toHaveCount(0)
      await expect(page.locator('.orders-index-item', { hasText: 'Bob' }).locator('input:checked'), 'Start Walk ticked a buyer with nothing to pick').toHaveCount(0)
      await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(2)
      await expect(page.locator('.orders-walkall-caption')).toHaveText('2 buyers')

      /* A tick made by hand stays in the walk that Start Walk takes. */
      await bar.getByRole('button', { name: /^stop\b/i }).click()
      await bobTick.check()
      await bar.getByRole('button', { name: /^start walk/i }).click()
      await expect(page.locator('.orders-index-tick input:checked')).toHaveCount(3)
    })

    test('a tick on a buyer with nothing on hand moves nothing in the filter bar, though it makes a walk of two', async ({ page }) => {
      await open(page, { orders: restWorld(), landing: true })
      await expect(restRows(page)).toHaveCount(2)
      const bar = page.locator(`${VIEW} .orders-filterbar`)
      const walk = bar.getByRole('button', { name: /^start walk/i })
      await expect(walk, 'control: one buyer with something to pick offers no walk').toHaveCount(0)
      /* Each part's box, as `x y width height`, under the part's name. The buyer rows are left out: they stand under the walk,
         which takes the height of the buyers it walks, so any second tick moves them. */
      const boxes = async () => {
        await settleMotion(page)
        const parts = {
          'filter bar': bar,
          'count line': bar.locator('.bn-filtercount'),
          'search box': searchBox(page),
        }
        return Promise.all(
          Object.entries(parts).map(async ([name, part]) => {
            const box = (await part.boundingBox())!
            return { name, at: [box.x, box.y, box.width, box.height].map(Math.round).join(' ') }
          }),
        )
      }
      await page.evaluate(() => document.fonts.ready)
      const rest = await boxes()
      await page.locator('.orders-index-item', { hasText: 'Bob' }).locator('.orders-index-tick input').check()
      await expect(walk, 'control: the tick makes a walk of two').toBeVisible()
      const moved = (await boxes()).flatMap((now, i) => (now.at === rest[i]!.at ? [] : [`${now.name} ${rest[i]!.at} -> ${now.at}`]))
      expect(moved.join('; '), 'the tick moved a part of the filter bar').toBe('')
    })

    test('in the Done view Start Walk ticks only the done buyers with something to pick', async ({ page }) => {
      await open(page, { orders: restWorld({ owing: true }), landing: true })
      await toggleShow(page, /^Done/)
      await toggleShow(page, /^Open/)
      await expect(restRows(page)).toHaveCount(4)
      const item = (buyer: string) => page.locator('.orders-index-item', { hasText: buyer })
      await expect(item('Pia').locator('.orders-index-tick input'), 'control: the done buyer with nothing on hand has a tick to press by hand').toHaveCount(1)
      await page.locator(`${VIEW} .orders-filterbar`).getByRole('button', { name: /^start walk/i }).click()
      await expect(item('Nia').locator('input:checked')).toHaveCount(1)
      await expect(item('Otto').locator('input:checked')).toHaveCount(1)
      await expect(item('Pia').locator('input:checked'), 'Start Walk ticked a done buyer with nothing to pick').toHaveCount(0)
    })

    test('a buyer whose open orders are all gone at TCGplayer is held back at rest, counted, and shown on one press', async ({ page }) => {
      await open(page, { orders: restWorld({ gone: true }), landing: true })
      const row = (buyer: string) => restRows(page).filter({ hasText: buyer })
      await expect(row('Alice')).toHaveCount(1)
      for (const held of ['Erin', 'Finn', 'Gail']) {
        await expect.soft(row(held), `${held}, whose open orders are all gone, stands in the list at rest`).toHaveCount(0)
      }
      for (const stays of ['Bob', 'Hana', 'Ivy']) {
        await expect.soft(row(stays), `${stays}, with an order still to send, is not listed at rest`).toHaveCount(1)
      }
      await expect.soft(row('Jules')).toHaveCount(0)
      const line = page.locator(`${VIEW} .bn-filtercount`)
      await expect(line).toContainText('4 of 9 buyers')
      await expect
        .poll(async () => (await line.innerText()).replace('4 of 9 buyers', ''), { message: 'the count line does not say it holds 3 buyers back' })
        .toMatch(/\b3\b/)
      await expect(line).not.toContainText('Hide unpullable')
      await expect(page.locator(`${VIEW} .bn-filterbar-trigger .bn-icon-count`)).toHaveCount(0)

      await line.getByRole('button', { name: /show/i }).click()
      for (const buyer of ['Erin', 'Finn', 'Gail', 'Alice', 'Bob', 'Hana', 'Ivy']) {
        await expect(row(buyer), `${buyer} is not listed after the press`).toHaveCount(1)
      }

      /* The press that brings the short list back says so. Only shipped buyers moved the view, so no Clear is drawn. */
      const hide = line.getByRole('button', { name: 'Hide Shipped' })
      const clear = line.getByRole('button', { name: 'Clear' })
      await expect.soft(hide, 'no press says that it takes the shipped buyers off again').toHaveCount(1)
      await expect.soft(clear, 'Clear is drawn when only shipped buyers moved the view').toHaveCount(0)
      /* A typed search moves the view too, and draws Clear. */
      await searchBox(page).fill('erin')
      await expect(clear).toHaveCount(1)
      /* Clear takes the shipped buyers off with the search. */
      await clear.click()
      await expect(line).toContainText('4 of 9 buyers')
      await expect(row('Erin'), 'Clear leaves a shipped buyer in the list').toHaveCount(0)
      await line.getByRole('button', { name: 'Show Shipped' }).click()
      await expect(row('Erin')).toHaveCount(1)
      await hide.click()
      await expect(line).toContainText('4 of 9 buyers')
      await expect(row('Erin'), 'Hide Shipped leaves a shipped buyer in the list').toHaveCount(0)
      await expect(line.getByRole('button', { name: 'Show Shipped' })).toHaveCount(1)

      /* A link that names a held buyer opens as before. */
      await page.goto(`${VIEW_ROUTE}?buyer=name%3Aerin`)
      await page.reload()
      await expect(page.locator('.orders-panel-name')).toHaveText('Erin')
      await expect(row('Erin')).toHaveCount(1)
    })

    test('a link that names an order or a search opens wide enough to show it, read once at mount', async ({ page }) => {
      await open(page, { orders: restWorld() })
      await page.goto(`${VIEW_ROUTE}?order=${DURRAN_NUMBER}`)
      await page.reload()
      await expect(page.locator('.orders-panel-name')).toHaveText('Durran Wright')
      await page.goto(`${VIEW_ROUTE}?q=durran`)
      await page.reload()
      await expect(restRows(page)).toHaveCount(1)
      await expect(restRows(page)).toContainText('Durran Wright')
    })

    /* A LINK TO A DONE BUYER WIDENS TO "NOTHING PICKED", never to "Done only" (review of #703). */
    for (const link of [`order=TCGplayer%3A${DURRAN_NUMBER}`, 'buyer=name%3Adurran%20wright']) {
      test(`?${link} opens the done buyer with Show empty and the open buyers still listed`, async ({ page }) => {
        await open(page, { orders: restWorld() })
        await page.goto(`${VIEW_ROUTE}?${link}`)
        await page.reload()
        await expect(page.locator('.orders-panel-name')).toHaveText('Durran Wright')
        await expectShowEmpty(page)
        await expect(restRows(page).filter({ hasText: 'Alice' })).toHaveCount(1)
        await expect(restRows(page).filter({ hasText: 'Durran Wright' })).toHaveCount(1)
      })
    }

    test('a bare order number two stores share opens neither buyer and says so; a unique one opens its buyer', async ({ page }) => {
      const a = seededOrder({ number: 'A0001', buyer: 'Alice', status: 'Ready to Ship', placedAt: '2026-08-01T00:00:00+00:00', reason: 'resolved' })
      const b = seededOrder({ number: 'A0001', buyer: 'Bob', status: 'Ready to Ship', placedAt: '2026-08-15T00:00:00+00:00', reason: 'resolved' })
      b.row.key = 'Other:A0001'
      const world = payloadOf([a.row, b.row], [a.resolved, { ...b.resolved, key: 'Other:A0001' }])
      await open(page, { orders: world })
      await page.goto(`${VIEW_ROUTE}?order=A0001`)
      await page.reload()
      await expect(restRows(page)).toHaveCount(2)
      await expect(page.locator(VIEW).locator('.bn-notice, [role="status"], [role="alert"]').filter({ hasText: 'A0001' })).toBeVisible()
      await expect(page.locator(`${VIEW} .orders-index-row[aria-current="true"]`)).toHaveCount(0)

      await open(page, { orders: restWorld() })
      await page.goto(`${VIEW_ROUTE}?order=${DURRAN_NUMBER}`)
      await page.reload()
      await expect(page.locator('.orders-panel-name')).toHaveText('Durran Wright')
    })

    test('arrive by a link, press Clear all, reload: the view stays cleared', async ({ page }) => {
      await open(page, { orders: restWorld() })
      await page.goto(`${VIEW_ROUTE}?buyer=name%3Aalice&status=Ready+to+Ship`)
      await page.reload()
      await page.locator(`${VIEW} .bn-filtercount`).getByRole('button', { name: /^Clear/ }).click()
      await expect(restRows(page)).toHaveCount(3)
      await page.reload()
      await expect(restRows(page)).toHaveCount(3)
      await expectShowEmpty(page)
      await expect(page.locator('.bn-filterbar-sheet-body').getByRole('button', { name: /^Hide unpullable/ })).toHaveAttribute('aria-pressed', 'false')
    })
  })
}

/** Every Show option is unpicked. Leaves the Filters sheet open on the Hide toggle's row. */
async function expectShowEmpty(page: Page): Promise<void> {
  await (await openFilters(page)).getByRole('button', { name: /^Show/ }).click()
  const options = page.getByRole('listbox', { name: 'Show' }).getByRole('option')
  expect(await options.count()).toBeGreaterThan(0)
  await expect(options.and(page.locator('[aria-selected="true"]'))).toHaveCount(0)
  await page.keyboard.press('Escape')
}

/* ux-wave1 A13. Order text typed into the paste box is not lost to a page unload. A route change
   inside the app does not fire beforeunload, so this case dispatches the event itself and reads
   whether a listener canceled it. It does not cover an in-app navigation away from the box. */
test('ux-wave1: the paste box with text asks before the page unloads', async ({ page }) => {
  await open(page)
  await openStore(page)
  const box = page.locator('textarea.orders-paste-box')
  await expect(box, 'the paste box is drawn').toHaveCount(1)
  await box.fill('{"orders": []}')
  await expect(box).toHaveValue('{"orders": []}')
  const canceled = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(canceled, 'beforeunload is not canceled while the paste box holds text').toBe(true)
})

/* ux-wave1 A13b (owner ruling). Order text typed into the paste box is not lost to a click on another
   screen. Leaving Orders from the sidebar asks first. Cancelling keeps the person on Orders, with the
   text still in the box. The ask may be the browser's own dialog or an in-app one with a cancel button;
   the case counts either, and cancels it. */
test('ux-wave1: leaving Orders with text in the paste box asks first, and cancel stays on Orders', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page)
  await openStore(page)
  const box = page.locator('textarea.orders-paste-box')
  await expect(box, 'the paste box is drawn').toHaveCount(1)
  const text = '{"orders": []}'
  await box.fill(text)
  /* The paste well lives in the Add orders sheet, which is modal, so the sidebar is reachable only with
     the sheet shut. The typed text stays on the screen's state when the sheet closes. */
  await page.keyboard.press('Escape')
  await expect(box, 'the sheet is shut').toHaveCount(0)

  let asked = false
  let prompt = ''
  page.on('dialog', (dialog) => {
    asked = true
    prompt += dialog.message()
    void dialog.dismiss()
  })
  const cancel = page.getByRole('button', { name: /^(cancel|stay)/i })
  const sidebarInventory = page.locator('.bn-side').getByRole('link', { name: /^Inventory/ })
  await expect(sidebarInventory, 'the sidebar offers Inventory').toHaveCount(1)
  await sidebarInventory.click()
  await expect
    .poll(async () => asked || (await cancel.count()) > 0, { message: 'leaving Orders with text in the paste box asks first', timeout: 3000 })
    .toBe(true)
  if (!asked) {
    prompt += await page.getByRole('dialog').first().innerText()
    await cancel.first().click()
  }
  /* The prompt must not say the typing will be lost: Orders keeps the paste in memory, so nothing is lost. */
  expect(prompt, 'the leave prompt does not say the typing will be lost').not.toMatch(/lost/i)

  await expect(page, 'cancelling keeps the person on Orders').toHaveURL(/#\/orders/)
  await openStore(page)
  await expect(page.locator('textarea.orders-paste-box'), 'the typed text is still in the paste box').toHaveValue(text)
})

/* ux-wave1 A13c (owner ruling, history). A refused leave adds no history entry, so one Back from Orders
   goes to the screen before it. A refused Back keeps the person on Orders, and the next Back still
   reaches the screen before Orders. The text is cleared between steps so only the history is measured. */
test('ux-wave1: a refused leave adds no history entry, and a refused Back keeps the next Back working', async ({ page }) => {
  /* Home and Inventory read the store on arrival, so the shared store stubs answer those reads first. Orders
     registers its own routes inside `open`, which is newer and wins for the paths both use. */
  await stubStore(page)
  await setViewport(page, { width: 1440, height: 900 })
  await open(page)
  const side = page.locator('.bn-side')
  await side.getByRole('link', { name: /^Home/ }).click()
  await expect(page.locator('main.home'), 'Home is drawn').toBeVisible()
  await side.getByRole('link', { name: /^Orders/ }).click()
  await expect(page, 'back on Orders').toHaveURL(/#\/orders/)
  await openStore(page)
  const box = page.locator('textarea.orders-paste-box')
  await box.fill('{"orders": []}')
  await page.keyboard.press('Escape')

  const cancel = page.getByRole('button', { name: /^(cancel|stay)/i })
  /* The leave ask arrives as the browser's dialog event, which is dismissed (that is cancel), or as an in-app
     cancel button. The wait is registered before the navigation that causes it, and it fails if neither comes. */
  const askFor = (): Promise<'native' | 'modal'> =>
    Promise.any([
      page.waitForEvent('dialog', { timeout: 3000 }).then(async (dialog) => {
        await dialog.dismiss()
        return 'native' as const
      }),
      cancel.first().waitFor({ state: 'visible', timeout: 3000 }).then(() => 'modal' as const),
    ])
  const before = await page.evaluate(() => history.length)
  const asked = askFor()
  await side.getByRole('link', { name: /^Inventory/ }).click()
  const how = await asked.catch(() => null)
  expect(how, 'leaving Orders with text asks first').not.toBeNull()
  if (how === 'modal') await cancel.first().click()
  await expect(page, 'the refused leave stays on Orders').toHaveURL(/#\/orders/)
  expect(await page.evaluate(() => history.length), 'the refused leave adds no history entry').toBe(before)

  await openStore(page)
  await box.fill('')
  await page.keyboard.press('Escape')
  await page.goBack()
  await expect(page, 'one Back from Orders reaches the screen before it (Home)').toHaveURL(/#\/$|#\/\?|#\/$/)

  await page.goForward()
  await expect(page, 'forward returns to Orders').toHaveURL(/#\/orders/)
  await openStore(page)
  await box.fill('{"orders": []}')
  await page.keyboard.press('Escape')
  const backAsk = askFor()
  await page.goBack()
  const backHow = await backAsk.catch(() => null)
  expect(backHow, 'a Back with text asks first').not.toBeNull()
  if (backHow === 'modal') await cancel.first().click()
  await expect(page, 'a refused Back keeps the person on Orders').toHaveURL(/#\/orders/)

  await openStore(page)
  await box.fill('')
  await page.keyboard.press('Escape')
  await page.goBack()
  await expect(page, 'the next Back still reaches the screen before Orders').toHaveURL(/#\/$|#\/\?/)
})

/* ---------------------------------------------------------------- the parcel name (D193) */

/* THE PARCEL NAME IS DRAWN AS "SHIP TO" WHERE ONE ORDER MAKES IT UNAMBIGUOUS: the buyer's panel
   and the order's own header under Manage. It is drawn only when it is someone else's name, so a
   buyer who ships to themselves reads as before. A buyer with two orders gets no panel line,
   because one name would be a guess about which parcel. */

test('the parcel name is drawn as Ship To on the buyer panel, and nothing on the panel says Bought By', async ({
  page,
}) => {
  await open(page, { orders: severalOrders({ [ORDER_NUMBER]: 'Mina Park' }) })
  await page.locator('.orders-index-row', { hasText: 'Ada Lovelace' }).click()

  const panel = page.locator('.orders-panel')
  await expect(panel.locator('.bn-shipto')).toContainText('Ship To')
  await expect(panel.locator('.bn-shipto')).toContainText('Mina Park')
  await expect(panel).not.toContainText('Bought By')
})

test('the order header under Manage draws the parcel name as Ship To beside the order number', async ({ page }) => {
  await open(page, { orders: severalOrders({ [ORDER_NUMBER]: 'Mina Park' }) })
  await page.locator('.orders-index-row', { hasText: 'Ada Lovelace' }).click()
  await openManage(page, 'order')

  const head = page.locator('.orders-order-head')
  await expect(head.locator('.orders-order-number')).toHaveText(ORDER_NUMBER)
  await expect(head.locator('.bn-shipto')).toContainText('Ship To')
  await expect(head.locator('.bn-shipto')).toContainText('Mina Park')
})

test('a parcel name that goes to the buyer draws no Ship To line on the panel or the header', async ({ page }) => {
  await open(page, { orders: severalOrders({ [ORDER_NUMBER]: 'Ada Lovelace' }) })
  await page.locator('.orders-index-row', { hasText: 'Ada Lovelace' }).click()
  await expect(page.locator('.orders-panel-name')).toContainText('Ada Lovelace')
  await expect(page.locator('.orders-panel .bn-shipto')).toHaveCount(0)

  await openManage(page, 'order')
  await expect(page.locator('.orders-order-head .orders-order-number')).toHaveText(ORDER_NUMBER)
  await expect(page.locator('.orders-order-head .bn-shipto')).toHaveCount(0)
})

test('a buyer with two orders draws no parcel name line on the panel, because one name would be a guess', async ({
  page,
}) => {
  const second = order({ key: secondBuyerKey, number: SECOND_BUYER_ORDER, buyer: 'Ada Lovelace', wanted: 1, recorded: 0, ship_to: 'Nora Second' })
  await open(page, {
    orders: payloadOf(
      [order({ ship_to: 'Mina Park' }), second],
      [
        { key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] },
        { key: secondBuyerKey, number: SECOND_BUYER_ORDER, complete: false, outstanding: 1, lines: [line({ order: SECOND_BUYER_ORDER, order_key: secondBuyerKey })] },
      ],
    ),
  })
  await page.locator('.orders-index-row', { hasText: 'Ada Lovelace' }).click()
  await expect(page.locator('.orders-panel-order')).toHaveText('2 orders')
  await expect(page.locator('.orders-panel .bn-shipto')).toHaveCount(0)
})

/* A SEARCH THAT MATCHES ONLY A HIDDEN BUYER. Erin's one open order shipped, so the rest view holds her back. */
test('a search that matches only a held-back buyer says she is hidden and shows her on a press', async ({ page }) => {
  await open(page, { orders: restWorld({ gone: true }), landing: true })
  await expect(restRows(page).filter({ hasText: 'Alice' })).toHaveCount(1)
  const empty = page.locator('.orders-stage > .bn-panel')
  await searchBox(page).fill('zebedee')
  await expect(empty, 'control: a name nobody has still matches no buyer').toContainText('No buyer matches')

  await searchBox(page).fill('erin')
  await expect(restRows(page), 'a buyer whose open orders all shipped stands in the list at rest').toHaveCount(0)
  await expect(empty, 'the empty state says the buyer is hidden').toContainText(/hidden/i)
  await expect(empty).not.toContainText('No buyer matches')
  /* No filter is set, so the words name the hold and the one press that shows her. */
  await expect.soft(empty, 'the empty state does not say why she is held back').toContainText('TCGplayer calls their open orders shipped or completed')
  await expect.soft(empty, 'the empty state blames a filter nobody set').not.toContainText('filters')
  await expect.soft(page.getByRole('button', { name: 'Show Shipped' }), 'one press shows the held buyer').toHaveCount(1)
  await empty.getByRole('button', { name: /^show/i }).click()
  await expect(restRows(page)).toHaveCount(1)
  await expect(restRows(page)).toContainText('Erin')
})

/* Hana has one order that shipped and one still to send. Selling the second leaves her with none to send. */
test('a sale that closes a buyer’s last order still to send leaves them listed until the next view', async ({ page }) => {
  let sold = false
  const world = (): OrdersPayload => {
    const all = restWorld({ gone: true })
    if (!sold) return all
    const sent = all.orders.find((one) => one.number === 'H0009')!
    Object.assign(sent, { open: false, recorded: 1, progress: sent.progress.map((one) => ({ ...one, recorded: 1, outstanding: 0 })) })
    all.resolution.orders = all.resolution.orders.filter((one) => one.key !== sent.key)
    return all
  }
  await open(page, {
    orders: world,
    landing: true,
    walkPlan: walkPlanOf([
      walkPlanStop({
        takes: [walkPlanTake({ sku: 'SKU-H0009', for: [{ key: 'TCGplayer:H0009', number: 'H0009', buyer: 'Hana', owed: 1 }], copies: [walkPlanCopy({ capture_id: 'cap-H0009' })] })],
      }),
    ]),
    pull: () => {
      sold = true
      return { undone: false, order_key: 'TCGplayer:H0009', sku: 'SKU-H0009', newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }
    },
  })
  const hana = restRows(page).filter({ hasText: 'Hana' })
  await expect(hana).toContainText('2 orders')
  await hana.click()
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  /* The sale has to be read back before the row can be judged: the panel's `sold` figure comes off the orders read. */
  await expect(page.locator('.orders-panel-figures .bn-stat').nth(2).locator('.bn-stat-value')).toHaveText('1')
  await expect(hana, 'the sale took the buyer off the list under the hand').toHaveCount(1)

  /* A new view holds her back: the sale did close her last order to send. */
  await page.goto(VIEW_ROUTE)
  await page.reload()
  await expect(restRows(page).filter({ hasText: 'Alice' })).toHaveCount(1)
  await expect(hana).toHaveCount(0)
})

/* WHILE ROWS ARE LISTED, THE PRESS FOR THE HELD BUYERS IS ON THE COUNT LINE ALONE, so a column under 560px draws that
 * line while it holds buyers back or has shown them, and leaves it out otherwise. The column is narrowed by hand: a phone
 * window is skipped. */
test('in a column under 560px the held-back buyers are still said, with the press that shows them', async ({ page }) => {
  await open(page, { orders: restWorld({ gone: true }), landing: true })
  await page.addStyleTag({ content: '.bn-page[data-bn-page] { max-width: 540px !important; }' })
  const erin = restRows(page).filter({ hasText: 'Erin' })
  const line = page.locator(`${VIEW} .bn-filtercount`)
  await expect(line, 'a narrow column does not say that buyers are held back').toBeVisible()
  await expect(line).toContainText('3 with orders shipped or completed')

  await line.getByRole('button', { name: 'Show Shipped' }).click()
  await expect(erin).toHaveCount(1)
  await expect(line, 'a narrow column drops the line once it has shown the held buyers').toBeVisible()
  await line.getByRole('button', { name: 'Hide Shipped' }).click()
  await expect(erin).toHaveCount(0)
  await expect(line).toContainText('3 with orders shipped or completed')

  /* Done alone holds nobody back: the line leaves the narrow column as before. */
  await toggleShow(page, /^Done/)
  await toggleShow(page, /^Open/)
  await expect(line, 'a narrow column draws the line while nothing is held back').toBeHidden()
})

test('when every open buyer is held back, the empty list names them, and Show Shipped lists them', async ({ page }) => {
  await open(page, { orders: restWorld({ allGone: true }), landing: true })
  await expect(restRows(page)).toHaveCount(0)
  const empty = page.locator('.orders-stage > .bn-panel')
  await expect(empty, 'the empty list does not name the buyers it holds back').toContainText('Orders for 2 buyers have shipped or completed')
  await expect(empty, 'the empty list sends the person to a filter nobody set').not.toContainText('Clear the filters')
  /* The empty state says it once: the count line above it does not say the held figure or draw a second press. */
  const line = page.locator(`${VIEW} .bn-filtercount`)
  await expect(line, 'control: the count line is drawn').toContainText('buyers')
  await expect.soft(line, 'the count line says the held buyers a second time').not.toContainText('shipped')
  await expect.soft(page.getByRole('button', { name: 'Show Shipped' }), 'two presses show the held buyers').toHaveCount(1)
  await empty.getByRole('button', { name: 'Show Shipped' }).click()
  await expect(restRows(page)).toHaveCount(2)
  await expect(restRows(page).filter({ hasText: 'Erin' })).toHaveCount(1)
  await expect(restRows(page).filter({ hasText: 'Finn' })).toHaveCount(1)
})

/* A count line that holds buyers back is too long to stand beside Start Walk at 820. With Erin alone held, one listed
 * buyer has a card to pick, so Start Walk is not drawn until Show Shipped brings a second: the bar holds its room. That
 * row runs under a thumb, the pointer of a window this wide. At both widths Hide Shipped stands where Show Shipped stood. */
for (const { add, width, held, touch, walkAtRest, title } of [
  { add: { gone: true }, width: 1440, held: 3, touch: false, walkAtRest: true, title: 'at 1440 with a held-back buyer no press changes the height of the bar, and Show Shipped keeps its place' },
  { add: { gone: true }, width: 820, held: 3, touch: false, walkAtRest: true, title: 'at 820 with a held-back buyer the count line has its own row, and no press changes the height of the bar' },
  { add: { erin: true }, width: 820, held: 1, touch: true, walkAtRest: false, title: 'at 820 under a thumb, Show Shipped brings Start Walk and the bar keeps its height' },
]) {
  test.describe(title, () => {
    test.use({ hasTouch: touch })
    test('the count line and every press', async ({ page }) => {
      await setViewport(page, { width, height: 1000 })
      await open(page, { orders: restWorld(add), landing: true })
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the pointer is not the one this case names').toBe(touch)
      const bar = page.locator(`${VIEW} .orders-filterbar`)
      const line = bar.locator('.bn-filtercount')
      const walk = bar.getByRole('button', { name: /^start walk/i })
      const stop = bar.getByRole('button', { name: /^stop\b/i })
      const show = line.getByRole('button', { name: 'Show Shipped' })
      const hide = line.getByRole('button', { name: 'Hide Shipped' })
      await expect(line).toContainText(`${held} with orders shipped or completed`)
      await expect(walk).toHaveCount(walkAtRest ? 1 : 0)
      await page.evaluate(() => document.fonts.ready)
      await settleMotion(page)
      const rest = (await bar.boundingBox())!.height
      const unmoved = async (name: string) => {
        await settleMotion(page)
        expect.soft(Math.abs((await bar.boundingBox())!.height - rest), `${name} changes the height of the filter bar`).toBeLessThan(1)
      }
      /* The count line takes its own row under 1100 wide only. */
      const ownRow = async () => {
        if (width >= 1100) return
        const [press, count] = await Promise.all([walk.boundingBox(), line.boundingBox()])
        expect.soft(count!.y, 'the count line shares a row with Start Walk').toBeGreaterThanOrEqual(press!.y + press!.height - 1)
      }
      if (walkAtRest) await ownRow()

      const was = (await show.boundingBox())!
      await show.click()
      await expect(hide).toBeVisible()
      await expect(walk).toBeVisible()
      await unmoved('Show Shipped')
      const now = (await hide.boundingBox())!
      expect
        .soft(Math.max(Math.abs(now.x - was.x), Math.abs(now.y - was.y)), 'Hide Shipped does not stand where Show Shipped stood')
        .toBeLessThan(1)
      await ownRow()

      await hide.click()
      await expect(show).toBeVisible()
      await expect(walk).toHaveCount(walkAtRest ? 1 : 0)
      await unmoved('Hide Shipped')

      if (!walkAtRest) await show.click()
      await walk.click()
      await expect(stop).toBeVisible()
      await unmoved('Start Walk')
      await stop.click()
      await expect(walk).toBeVisible()
      await unmoved('Stop')
    })
  })
}

/* At 1010 wide, under a thumb, two lines of the count line fit inside the bar and three do not. A typed search makes the
 * line longer. With no buyer held it stands beside Start Walk. With buyers held it takes its own row. */
for (const { add, query, title } of [
  { add: { longNames: true }, query: 'Maximiliana Alexandrina Featherstonehaugh', title: 'with no buyer held back' },
  { add: { gone: true }, query: 'a', title: 'with buyers held back' },
]) {
  test.describe(`a typed search keeps the height of the filter bar at 1010 wide, ${title}`, () => {
    test.use({ hasTouch: true })
    test('the bar is as tall with a search typed as without one', async ({ page }) => {
      await setViewport(page, { width: 1010, height: 800 })
      await open(page, { orders: restWorld(add), landing: true })
      const bar = page.locator(`${VIEW} .orders-filterbar`)
      const walk = bar.getByRole('button', { name: /^start walk/i })
      await expect(walk).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await settleMotion(page)
      const rest = (await bar.boundingBox())!.height

      /* The search finds two buyers with a card to pick, so Start Walk stays beside the longer line. */
      await searchBox(page).fill(query)
      await expect(bar.locator('.bn-filtercount')).toContainText(`“${query}”`)
      await expect(walk).toBeVisible()
      await settleMotion(page)
      expect(Math.abs((await bar.boundingBox())!.height - rest), 'the typed search changes the height of the filter bar').toBeLessThan(1)
    })
  })
}

/* A refunded or canceled order did not ship, so its cards may still be in the box: it is not counted as shipped, and
 * both stand-downs stay under This Order. */
test('a completed order that was refunded or canceled is not counted as shipped, and keeps both stand-down presses', async ({ page }) => {
  const wire = await open(page, { orders: restWorld({ gone: true, refunded: true }), landing: true })
  for (const buyer of ['Kit', 'Lou']) {
    await expect.soft(restRows(page).filter({ hasText: buyer }), `${buyer}, whose order was refunded or canceled, is held back as shipped`).toHaveCount(1)
  }
  await expect.soft(page.locator(`${VIEW} .bn-filtercount`), 'the held figure counts a refunded or canceled order').toContainText('3 with orders shipped or completed')

  await openStore(page)
  const prompt = page.locator('.orders-backlog')
  await expect.soft(prompt, 'the backlog counts a refunded or canceled order').toContainText('4 open orders are already shipped or completed')
  await prompt.getByRole('button', { name: /Stand Down/ }).click()
  const closes = () => wire.filter((one) => one.path === '/orders/close')
  await expect.poll(() => closes().length).toBe(1)
  const sent = (closes()[0]!.body as { orders: { number: string }[] }).orders.map((one) => one.number)
  expect.soft(sent.sort(), 'the backlog press stands down a refunded or canceled order as already shipped').toEqual(['E0005', 'F0006', 'G0007', 'H0008'])
  await page.keyboard.press('Escape')
  await expect(prompt).toBeHidden()

  const sheet = page.locator('.orders-manage-sheet')
  for (const buyer of ['Kit', 'Lou']) {
    await restRows(page).filter({ hasText: buyer }).click()
    await openManage(page)
    await expect(sheet.getByRole('button', { name: 'Stand down this order: canceled or refunded' })).toHaveCount(1)
    await expect(sheet.getByRole('button', { name: 'Stand down this order: already shipped' })).toHaveCount(1)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  }
})

/* A KEY PRESSED UNDER AN OPEN SHEET NEVER ACTS ON THE SCREEN BEHIND IT. The person cannot see what
   the key would change there. The one exception is `U` while a toast on screen offers that undo. */

/** The open Manage sheet, with the hand off every field, so no typing guard can answer for the sheet. */
async function manageSheetUp(page: Page): Promise<Locator> {
  await openManage(page, 'overview')
  const sheet = page.locator('[data-bn-overlay="sheet"].orders-manage-sheet')
  await expect(sheet).toBeVisible()
  await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  expect(await page.evaluate(() => document.activeElement?.matches('input, textarea, select') ?? false)).toBe(false)
  return sheet
}

/** The page's own "Add Orders" sheet, which stays reachable with two buyers ticked, with the focus on the sheet itself. */
async function storeSheetUp(page: Page): Promise<Locator> {
  await openStore(page)
  const sheet = page.locator('[data-bn-overlay="sheet"]')
  await expect(sheet).toBeVisible()
  await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  await sheet.focus()
  await expect(sheet).toBeFocused()
  return sheet
}

test('with a sheet open, the walk and buyer keys do nothing behind it', async ({ page }) => {
  const wire = await open(page, { orders: secondBuyerPayload().payload })
  await stubWalkPlan(page, bothPlan())
  await startWalk(page)
  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')
  const hero = page.locator('.browse-card .browse-hero-name')
  await expect(hero).toHaveText('Volcanion')
  await storeSheetUp(page)
  const address = page.url()

  await page.keyboard.press('1')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('j')
  await afterPaint(page)
  await expect.soft(hero, 'J moved the walk to another card behind the sheet').toHaveText('Volcanion')

  await page.keyboard.press('ArrowDown')
  await afterPaint(page)
  expect.soft(page.url(), 'Arrow Down changed the selected buyer behind the sheet').toBe(address)
  expect.soft(wire.filter((one) => one.path.endsWith('/orders/pull')), 'a digit sold a copy behind the sheet').toHaveLength(0)
})

test('control: once the sheet closes, J and Arrow Down act again', async ({ page }) => {
  await open(page, { orders: secondBuyerPayload().payload })
  await stubWalkPlan(page, bothPlan())
  await startWalk(page)
  await page.locator('.orders-index-item', { hasText: 'Nora Second' }).locator('.orders-index-tick input').check()
  await expect(page.locator('.orders-walk-list')).toContainText('Sunrise')
  const hero = page.locator('.browse-card .browse-hero-name')
  await expect(hero).toHaveText('Volcanion')
  const sheet = await storeSheetUp(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await page.getByRole('heading', { name: 'Orders' }).click()

  await page.keyboard.press('j')
  await expect(hero).not.toHaveText('Volcanion')
  const address = page.url()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => page.url()).not.toBe(address)
})

/** One sale marked from the pick card, its receipt toast on screen. */
async function soldOne(page: Page): Promise<Wire[]> {
  const wire = await open(page, {
    pull: {
      undone: false,
      order_key: `TCGplayer:${ORDER_NUMBER}`,
      sku: SKU,
      newly: 1,
      recorded: 1,
      outstanding: 0,
      places: [place()],
      sales: [{ card: { place: place({ label: 'Box 3 · departed', slot: null, section: null, card: null }) } }],
    },
    walkPlan: walkPlanOf([walkPlanStop()]),
  })
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  return wire
}

test('with a sheet open and no toast offering the undo, U leaves the sale standing', async ({ page }) => {
  const wire = await soldOne(page)
  const pulls = () => wire.filter((one) => one.path.endsWith('/orders/pull'))
  await page.locator('.bn-toast-receipt').getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.locator('.bn-toast-receipt')).toHaveCount(0)
  const sheet = await manageSheetUp(page)

  await page.keyboard.press('u')
  await afterPaint(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  expect(pulls(), 'U undid a sale out of sight, behind the sheet').toHaveLength(1)

  /* Control: the same key works once the sheet is gone. */
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => pulls().length).toBe(2)
  expect(pulls()[1]?.body).toMatchObject({ undo: true })
})

test('with a sheet open, U takes back the sale a toast on screen still offers to undo', async ({ page }) => {
  const wire = await soldOne(page)
  const pulls = () => wire.filter((one) => one.path.endsWith('/orders/pull'))
  await manageSheetUp(page)
  await expect(page.locator('.bn-toast-receipt').getByRole('button', { name: /Undo/ })).toBeVisible()

  await page.keyboard.press('u')
  await expect.poll(() => pulls().length).toBe(2)
  expect(pulls()[1]?.body).toMatchObject({ undo: true })
})

/* ------------------------------------------------- a press that fails says so where it was pressed */

for (const { press, range } of [
  { press: 'Fetch from TCGplayer', range: undefined },
  { press: 'Fetch two years', range: 'LastTwoYears' },
]) {
  test(`with no buyer listed, a ${press} that failed in the sheet is still said on the list once the sheet closes, with a button that asks the same range`, async ({ page }) => {
    const done = order({ open: false, wanted: 1, recorded: 1, status: 'Shipped', terminal: true, progress: progressOf({ wanted: 1, recorded: 1 }) })
    const wire = await open(page, { orders: payloadOf([done], []) })
    await answerWhen(page, wire, /\/orders\/fetch$/, () => true, SERVER_500_ANSWER)
    await openStore(page)
    await page.locator('.orders-paste').getByRole('button', { name: press }).click()
    const said = { ...FETCH_NOT_CONFIRMED, body: `The list shows what the store holds now. Pressing ${press} again adds no order twice.` }
    await expectSaidInNotice(page, said, 'control: the sheet says the fetch failed')
    await expect(page.getByText(said.title, { exact: false }), 'control: it is said once').toHaveCount(1)

    await page.keyboard.press('Escape')
    await expect(page.locator('[data-bn-overlay="sheet"]')).toHaveCount(0)
    const notice = page.locator('.bn-notice').filter({ has: page.locator('.bn-notice-title', { hasText: said.title }) })
    await expect(notice, 'the list with no buyer on it says the fetch failed, not only an expired sign-in').toBeVisible()
    await expect(notice.locator('.bn-notice-body'), 'the notice carries its own fetch button, so no sentence sends him to the sheet').toHaveText(said.body)
    const fetches = () => wire.filter((one) => one.path.endsWith('/orders/fetch'))
    const before = fetches().length
    await notice.getByRole('button', { name: press, exact: true }).click()
    await expect.poll(() => fetches().length, { message: "control: the notice's button fetches" }).toBeGreaterThan(before)
    expect((fetches()[before]!.body as { range?: string }).range, 'it asks the range the failed press asked').toBe(range)
  })
}

test('a failed order read is said on Shipping', async ({ page }) => {
  await stubStore(page)
  const wire = await open(page)
  const said = page.locator('.orders-hub.shipping .bn-notice').filter({ has: page.locator('.bn-notice-code', { hasText: 'server_error' }) })
  await page.locator('a.app-nav-link[href="#/shipping"]').click()
  await expect(page.locator('.orders-hub.shipping')).toBeVisible()
  await expect(said, 'control: a read that lands draws no failure').toHaveCount(0)
  await page.locator('a.app-nav-link[href="#/orders"]').click()

  const heal = await failListReads(page, wire)
  await page.locator('a.app-nav-link[href="#/shipping"]').click()
  await expect(said.first(), 'Shipping says the orders could not be read').toBeVisible()
  await expect(said.first().locator('.bn-notice-title'), 'its title names what could not be read').toHaveText('The orders could not be read')

  /* The notice stands in the column with the file drop: its width, and the column's gap above the drop. */
  await settleMotion(page)
  const column = page.locator('.orders-hub.shipping .shipping-empty')
  const gap = await column.evaluate((node) => Number.parseFloat(getComputedStyle(node).rowGap))
  expect(gap, 'control: the column has a gap').toBeGreaterThan(0)
  const notice = (await said.first().boundingBox())!
  const drop = (await column.locator('.shipping-drop').boundingBox())!
  expect.soft(Math.round(notice.width), 'the notice has the width of the column').toBe(Math.round(drop.width))
  expect.soft(Math.round(notice.x), 'the notice starts where the column starts').toBe(Math.round(drop.x))
  expect(Math.round(drop.y - (notice.y + notice.height)), 'the notice keeps the column\'s gap above the file drop').toBe(Math.round(gap))

  heal()
  await page.locator('.orders-hub.shipping').getByRole('button', { name: 'Try Again' }).click()
  await expect(said, 'Try Again reads the orders again, and the failure leaves').toHaveCount(0)
})

test('a drawer count that could not be read is said, not drawn as date order under Fewest drawers', async ({ page }) => {
  await open(page, { orders: sortFixturePayload(), walkPlan: sortWalkPlan() })
  let refused = 0
  /* The sort reads every walkable order at once. A buyer's own walk reads one. */
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    if ((route.request().postDataJSON() as { keys: string[] }).keys.length < 2) return route.fallback()
    refused += 1
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: SERVER_500 } }) })
  })
  const said = page.locator('.bn-notice, [role="alert"], [role="status"]').filter({ hasText: /drawer/i })
  await expect(said, 'control: nothing speaks of drawers before the sort').toHaveCount(0)
  await pickSort(page, /^Fewest drawers/)
  await expect.poll(() => refused, { message: 'control: the drawer read was refused' }).toBe(1)
  await expect(said.first(), 'the screen says the drawer count could not be read').toBeVisible()
})

/* The server's own words for a refused walk sale name the order key and the SKU. The key is the folded one
   (`store/orders.py` `order_key`), and a card that does not match its line arrives inside `pull_entry_refused`. */
const SERVER_KEY = `tcgplayer:${ORDER_NUMBER.toLowerCase()}`
const SALE_REFUSALS: ReadonlyArray<readonly [string, string]> = [
  ['over_fulfilled', `Order ${SERVER_KEY} ordered 1 of SKU ${SKU} and has 1 recorded; 1 more would be 2`],
  ['sku_not_on_order', `Order ${SERVER_KEY} has no line for SKU ${SKU}. The buyer did not order it, and fulfilment is keyed by SKU.`],
  ['pull_entry_refused', `1 of 1 positions were refused, so the whole pull was refused and nothing was written. Reload the order screen, then try again. RB Epics, Section 2, Card 17: The card at RB Epics, Section 2, Card 17 carries SKU 111, but this pull is for ${SKU}. A copy fills a line only when its SKU matches.`],
]
/** The order's number in any case, as the key folds it. */
const ANY_ORDER_NUMBER = new RegExp(ORDER_NUMBER, 'i')
for (const [code, message] of SALE_REFUSALS) {
  test(`a walk sale refused as ${code} says so without an order key or a SKU`, async ({ page }) => {
    await open(page, { pullFailure: { status: 409, code, message }, walkPlan: walkPlanOf([walkPlanStop()]) })
    await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
    const toast = page.locator('.bn-toast-refusal')
    await expect(toast.locator('.bn-toast-title'), 'control: the refusal is said').toHaveText('Not marked sold: Volcanion')
    const body = toast.locator('.bn-toast-body')
    await expect(body, 'no order key is said').not.toContainText(ANY_ORDER_NUMBER)
    await expect(body, 'no SKU is said').not.toContainText(SKU)
    await expect(body, 'no SKU is said by its pipeline name').not.toContainText(/\bSKU\b/)
  })
}

test('a paste that is not an order says so without the parser\'s own words', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await openStore(page)
  await page.locator('textarea.orders-paste-box').fill('{ not an order')
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  const said = page.locator('.orders-paste').locator('[role="status"], [role="alert"], .bn-notice')
  await expect(said.first(), 'control: the paste is answered').toBeVisible()
  await expect(said.first(), 'the browser\'s parser message is not for a person').not.toContainText(/Unexpected|Expected|token|position|column|JSON\.parse/)
  expect(wire.filter((one) => one.path.endsWith('/orders/ingest')), 'nothing was sent').toHaveLength(0)
})

test('with every status asked for, the Skip orders box cannot be unticked to no effect', async ({ page }) => {
  await open(page, { preview: { range: 'LastThreeMonths', total: 2, by_status: [{ status: 'Ready to Ship', count: 1, known: 0 }, { status: 'Shipped - In Transit', count: 1, known: 0 }], writes_nothing: true } })
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: /statuses/i }).click()
  const panel = page.locator('.orders-statuses')
  const shipped = panel.getByRole('checkbox', { name: /Shipped - In Transit/ })
  await expect(shipped, 'control: the panel is drawn').toBeChecked()
  const skip = panel.getByRole('checkbox', { name: /Skip orders already held/ })
  expect(await skip.count() === 0 || await skip.isDisabled(), 'the box is gone or off while no status is narrowed').toBe(true)
  await shipped.click()
  await expect(skip, 'control: with the statuses narrowed the box works').toBeEnabled()
})

test('a second Already Sent It that the store refuses is said once, inside the sheet, with no order key in it', async ({ page }) => {
  /* Another press already closed the line, so the store refuses this one and the next read shows the line filled. */
  let filled = false
  const closed = payloadOf(
    [order()],
    [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: true, outstanding: 0, lines: [line({ reason: 'no_copies_on_hand', fulfilled: 1, outstanding: 0, on_hand: 0, picks: [] })] }],
  )
  await open(page, { orders: () => (filled ? closed : noCopiesLineOrder()) })
  await page.route(/\/orders\/fill$/, async (route) => {
    filled = true
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'over_fulfilled', message: `Order ${SERVER_KEY} ordered 1 of SKU ${SKU} and has 1 recorded; 1 more would be 2` } }),
    })
  })
  await openManage(page)
  const sheet = page.locator('.orders-manage-sheet')
  await expect(page.locator('.bn-notice'), 'control: no notice before the press').toHaveCount(0)
  await sheet.getByRole('button', { name: /already sent/i }).click()

  await expect(sheet.locator('.bn-notice'), 'the sheet says the refusal').toHaveCount(1)
  await expect.soft(page.locator('.bn-notice'), 'it is said once, not also behind the sheet').toHaveCount(1)
  for (const part of ['.bn-notice-title', '.bn-notice-body']) {
    await expect(sheet.locator('.bn-notice').locator(part).filter({ hasText: new RegExp(`${ORDER_NUMBER}|${SKU}|\\bSKU\\b`, 'i') }), `no order key or SKU in ${part}`).toHaveCount(0)
  }
  await expect(sheet.getByRole('button', { name: /already sent/i }), 'control: the filled line offers the press no more').toHaveCount(0)
})

/* A STAND-DOWN THAT MOVED NOTHING HAS NOTHING TO UNDO: another device had closed the lines first. */
async function expectNothingToStandDown(page: Page): Promise<void> {
  await expect(page.locator('.bn-toast').filter({ hasText: 'Nothing to stand down' }), 'the press says nothing moved').toBeVisible()
  await expect(page.locator('.bn-toast').filter({ hasText: 'Stood down 0' }), 'it never claims a stand-down of none').toHaveCount(0)
  await expect(page.locator('.bn-toast button.bn-toast-action'), 'no Undo for a press that moved nothing').toHaveCount(0)
}

test('a bulk stand-down that moved nothing says there was nothing to stand down', async ({ page }) => {
  const shipped = order({ status: 'Shipped - In Transit' })
  await open(page, { orders: payloadOf([shipped], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]) })
  await page.route(/\/orders\/close$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ undone: false, scope: 'orders', orders: 1, moved: 0, lines: 0, closed: [], reason: 'shipped_elsewhere', still_open: 0 }) }),
  )
  await openStore(page)
  await page.locator('.orders-backlog').getByRole('button', { name: /Stand Down/ }).click()
  await expectNothingToStandDown(page)
})

test('a backlog reconcile that moved nothing says there was nothing to stand down', async ({ page }) => {
  await open(page, {
    orders: backlogOrders(),
    reconcilePreview: { cutoff: '2026-01-01', total: 2, breakdown: [{ status: 'Completed - Paid', count: 2 }], writes_nothing: true },
    reconcile: { cutoff: '2026-01-01', orders: 0, lines: 0, moved: 0, closed: [], reason: 'shipped_elsewhere', still_open: 0 },
  })
  await openStore(page)
  await page.locator('.orders-reconcile').getByRole('button', { name: 'Stand down 2 orders' }).click()
  await expectNothingToStandDown(page)
})

for (const nameless of [false, true]) {
  const which = nameless ? ', and a line with no name is named by the store\'s name for the card' : ''
  test(`a stood-down order can be reopened from Manage after its receipt is gone${which}`, async ({ page }) => {
    const row = halfClosedOrder(true)
    const lines = nameless ? row.lines.map((of) => (of.sku === SKU ? { ...of, name: null } : of)) : row.lines
    const wire = await open(page, { orders: payloadOf([{ ...row, lines }], []), inventoryCards: { '3/21': inventoryCard() } })
    await openManage(page)
    await expect(page.locator('.orders-manage-sheet').getByRole('button', { name: 'Reopen Volcanion' }), 'the Reopen names the card').toBeVisible()
    const reopen = page.locator('.orders-manage-sheet').getByRole('button', { name: /reopen/i })
    await expect(reopen.first(), 'a stood-down order or line offers Reopen').toBeVisible()
    await reopen.first().click()
    await expect.poll(() => wire.filter((one) => one.path === '/orders/close').length).toBe(1)
    const body = wire.find((one) => one.path === '/orders/close')?.body as { undo?: boolean; lines?: { number: string }[] }
    expect(body.undo, 'Reopen is the close route\'s own undo').toBe(true)
    expect(body.lines?.every((one) => one.number === ORDER_NUMBER), 'and it names only this order\'s lines').toBe(true)

    /* The receipt's Undo stands the line down again. Another screen pulled it first, so the press only notes it. */
    const noted = body.lines ?? []
    const sent: unknown[] = []
    await page.route(/\/orders\/close$/, (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill(closeAnswer(0, { pulled: noted, said: noted }))
    })
    await page.locator('.bn-toast-receipt button.bn-toast-action').click()
    const receipt = page.locator('.bn-toast', { hasText: 'Nothing to stand down' })
    await expect(receipt, 'the Undo of the reopen says what it noted').toContainText('The order is noted as already shipped.')
    await receipt.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => sent[1], { message: 'its Undo takes the note back' }).toEqual({ lines: noted, undo: true })
  })
}

/* A CARD PUT BACK RENUMBERS THE PLACES AHEAD OF IT, and no walk hears the press. A lost press may have put it back too. */
for (const answer of ['done', 'lost', 'sold again'] as const) {
  const title = {
    done: 'after Put Back, the walk reads its plan again',
    lost: 'after a Put Back that got no answer, the walk reads its plan again, and the next one takes its words down',
    'sold again': 'a Put Back refused as sold again offers no Show It Again',
  }[answer]
  test(title, async ({ page }) => {
    const canceled = order({
      key: `TCGplayer:${OTHER_ORDER}`,
      number: OTHER_ORDER,
      status: 'Canceled',
      open: false,
      terminal: true,
      wanted: 2,
      recorded: 1,
      lines: [{ ...line().line, quantity: 2 }],
      progress: [{ ...order().progress[0]!, wanted: 2, recorded: 1, outstanding: 1, copies: ['cap-z'] }],
    })
    const wire = await open(page, {
      orders: payloadOf([order(), canceled], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
      walkPlan: threeCopyPlan(),
      inventoryCards: { '3/30': inventoryCard({ index: 30, photo: null, state: 'sold', capture_id: 'cap-z', cid: 'cap-z' }) },
    })
    let lost = answer === 'lost'
    if (lost) await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true && lost, SERVER_500_ANSWER)
    if (answer === 'sold again') await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, { status: 409, code: 'sale_changed', message: 'The card was sold again.' })
    let plans = 0
    await page.route(/\/orders\/walk-plan$/, async (route) => {
      plans += 1
      await route.fallback()
    })
    await walkTakesKeys(page)
    await openManage(page, 'overview')
    await page.locator('.orders-manage-sheet .bn-set-op', { hasText: OTHER_ORDER }).click()
    const press = page.locator('.orders-manage-sheet').getByRole('button', { name: 'Put Back: Volcanion' })
    await expect(press, 'control: the pulled card can be put back').toBeEnabled()
    await afterPaint(page)
    const before = plans
    await press.click()
    await expect.poll(() => undoCalls(wire), { message: 'control: the Put Back went out' }).toBe(1)
    if (answer === 'sold again') {
      /* The list draws the new read by itself, so a press would change nothing. */
      const refusal = page.locator('.bn-toast-refusal', { hasText: 'The card was not put back' })
      await expect(refusal, 'control: the refusal is said').toBeVisible()
      await expect(refusal.getByRole('button', { name: 'Show It Again' }), 'no press that changes nothing').toHaveCount(0)
      return
    }
    await expect.poll(() => plans, 'the walk reads its places again').toBeGreaterThan(before)
    if (answer !== 'lost') return
    /* A toast on its way out is no message. */
    const aboutCard = page.locator('.bn-toast:not([data-leaving])').filter({ hasText: 'Volcanion' })
    await expect(aboutCard, 'control: the lost press is said').toHaveCount(1)
    await expect(press, 'control: the card can be put back again').toBeEnabled()
    lost = false
    await press.click()
    await expect.poll(() => undoCalls(wire), { message: 'control: the second Put Back went out' }).toBe(2)
    await expect(page.locator('.bn-toast', { hasText: 'Card put back' }), 'control: the second press is answered').toBeVisible()
    await expect(aboutCard, 'the words about the lost press still stand beside "Card put back"').toHaveCount(1, { timeout: 3000 })
  })
}

/* EVERY CLOSE AND REOPEN MADE OFF THE WALK CHANGES WHAT IT OWES, and no walk hears the press. */
const sentTo = (wire: Wire[], path: string): number =>
  wire.filter((one) => one.path === path && (one.body as { preview?: boolean } | null)?.preview !== true).length

/** An order with work in the walk, beside the same buyer's order whose lines were stood down. */
function oneStoodDownOrder(): OrdersPayload {
  const stood = { ...halfClosedOrder(true), key: secondOrderKey, number: SECOND_ORDER }
  return payloadOf([order(), stood], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }])
}

async function manageOrder(page: Page, number: string): Promise<Locator> {
  await openManage(page, 'overview')
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.locator('.bn-set-op', { hasText: number }).click()
  return sheet
}

const OFF_WALK_WRITES: readonly {
  readonly which: string
  readonly path: string
  readonly options: () => Parameters<typeof open>[1]
  /** Opens what holds the press, and returns the press itself. */
  readonly ready: (page: Page) => Promise<Locator>
}[] = [
  {
    which: 'a line is closed as not shipping',
    path: '/orders/close',
    options: () => ({ orders: noCopiesLineOrder(true), walkPlan: besideGonePlan() }),
    ready: async (page) => {
      await openManage(page)
      return page.locator('.orders-standdown').first().getByRole('button', { name: /It Isn.t Shipping/ })
    },
  },
  {
    which: 'one order is stood down',
    path: '/orders/close',
    options: () => ({ orders: twoOrderBuyer() }),
    ready: async (page) => (await manageOrder(page, SECOND_ORDER)).locator('.bn-set-group-danger').getByRole('button', { name: 'Stand down this order: canceled or refunded' }),
  },
  {
    which: 'a stood-down line is reopened',
    path: '/orders/close',
    options: () => ({ orders: oneStoodDownOrder() }),
    ready: async (page) => (await manageOrder(page, SECOND_ORDER)).getByRole('button', { name: 'Reopen Volcanion' }),
  },
  {
    which: 'the shipped orders are stood down',
    path: '/orders/close',
    options: () => ({ orders: backlogOrders('Shipped - In Transit') }),
    ready: async (page) => {
      await openStore(page)
      return page.locator('.orders-backlog').getByRole('button', { name: /Stand Down/ })
    },
  },
  {
    which: 'the old orders are stood down',
    path: '/orders/reconcile-backlog',
    options: () => ({
      orders: backlogOrders(),
      reconcile: { cutoff: '2020-03-01', orders: 2, moved: 2, lines: 2, closed: [{ source: 'TCGplayer', number: 'A-1', sku: SKU }], reason: 'shipped_elsewhere', still_open: 1 },
    }),
    ready: async (page) => {
      await openStore(page)
      return page.locator('.orders-reconcile').getByRole('button', { name: 'Stand down 2 orders' })
    },
  },
  {
    which: 'a reopen is undone from its receipt',
    path: '/orders/close',
    options: () => ({ orders: oneStoodDownOrder() }),
    ready: async (page) => {
      const sheet = await manageOrder(page, SECOND_ORDER)
      let plans = 0
      page.on('request', (request) => {
        if (request.url().endsWith('/orders/walk-plan')) plans += 1
      })
      await sheet.getByRole('button', { name: 'Reopen Volcanion' }).click()
      /* The Reopen's own read goes out first, so it is not taken for the Undo's. */
      await expect.soft.poll(() => plans, { message: 'control: the Reopen reads the plan', timeout: 3000 }).toBeGreaterThan(0)
      return page.locator('.bn-toast-receipt button.bn-toast-action')
    },
  },
]

for (const write of OFF_WALK_WRITES) {
  test(`after ${write.which}, the walk reads its plan again`, async ({ page }) => {
    const wire = await open(page, { walkPlan: threeCopyPlan(), ...write.options() })
    let plans = 0
    await page.route(/\/orders\/walk-plan$/, async (route) => {
      plans += 1
      await route.fallback()
    })
    await walkTakesKeys(page)
    const press = await write.ready(page)
    await expect(press, 'control: the press is offered').toBeEnabled()
    await afterPaint(page)
    const before = plans
    const sent = sentTo(wire, write.path)
    await press.click()
    await expect.poll(() => sentTo(wire, write.path), { message: 'control: the write went out' }).toBe(sent + 1)
    await expect.poll(() => plans, 'the walk reads its plan again').toBeGreaterThan(before)
  })
}

test('an Undo on a failed undo\'s toast, pressed after a newer sale, says why nothing was sent', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan(), pull: SPARE_PULL })
  await planFollowsSales(page)
  let failing = true
  await answerWhen(page, wire, /\/orders\/pull$/, (body) => failing && body?.undo === true, SERVER_500_ANSWER)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  await page.getByRole('heading', { name: 'Orders' }).click()
  const planAfterFailed = nextPlanRead(page)
  await page.keyboard.press('u')
  const retry = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: UNDO_TITLE }) }).locator('.bn-toast-action')
  await expect(retry, 'control: the failed undo offers another try').toBeVisible()
  await planAfterFailed()
  await page.keyboard.press('2')
  await expect.soft(page.locator('.bn-toast-receipt'), 'control: a newer sale landed, and the older sale\u2019s receipt gave way to its failure').toHaveCount(1)
  await retry.click()

  await expect(
    page.locator('.bn-toast:not(.bn-toast-receipt)').filter({ hasNotText: UNDO_TITLE }).first(),
    'the press that can send nothing says so',
  ).toBeVisible()
  expect(undoCalls(wire), 'control: the older sale was not reversed past the newer one').toBe(1)
  const nothing = page.locator('.bn-toast:not([data-leaving])', { hasText: 'Nothing was sent' })
  await expect(
    page.locator('.bn-toast:not([data-leaving])'),
    'older words about that card still stand: only the newer sale\u2019s receipt and "Nothing was sent" stand',
  ).toHaveCount(2, { timeout: 3000 })
  await expect(nothing, 'control: one of the two says nothing was sent').toHaveCount(1)

  /* "Nothing was sent" is filed with the card's words, so the next words about that card take its place. */
  failing = false
  await page.getByRole('heading', { name: 'Orders' }).click()
  const planAfterNewer = nextPlanRead(page)
  await page.keyboard.press('u')
  await expect.poll(() => undoCalls(wire), { message: 'control: U undoes the newer sale' }).toBe(2)
  await planAfterNewer()
  await expect(page.locator(`${CURRENT_PICK} .card-locations-row`).nth(1).getByRole('button', { name: /^Mark Sold/ }), 'control: that Undo is answered').toBeVisible()
  const planAfterOlder = nextPlanRead(page)
  await page.keyboard.press('u')
  await expect.poll(() => undoCalls(wire), { message: 'control: U then undoes the older sale' }).toBe(3)
  await planAfterOlder()
  await expect(nothing, '"Nothing was sent" still stands after its card was put back').toHaveCount(0, { timeout: 3000 })
})

test('a reversal waiting behind another write draws queued on its row, not running', async ({ page }) => {
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan() })
  const seen = await gatedPulls(page)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await letNextWrite(seen)
  const firstUndo = page.locator('.bn-toast-receipt button.bn-toast-action')
  await expect(firstUndo).toHaveText('Undo')
  await page.keyboard.press('2')
  await expect.poll(() => seen.asked).toEqual(['cap-a', 'cap-b'])
  await firstUndo.click()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  const second = page.locator(`${CURRENT_PICK} .card-locations-row`).nth(1).getByRole('button', { name: /^Undo sale/ })
  await expect(second, 'control: the press is taken while the sale saves').toHaveAttribute('data-busy', 'queued')

  await letNextWrite(seen)
  await expect.poll(() => seen.undoneIds, 'control: the first reversal is out and held').toEqual(['cap-a'])
  await expect(second, 'the second reversal still waits its turn, so it still reads queued').toHaveAttribute('data-busy', 'queued')
  await letNextWrite(seen)
  await letNextWrite(seen)
  await expect.poll(() => seen.undoneIds).toEqual(['cap-a', 'cap-b'])
})

test('a sale undone after the walk was left and reopened re-reads the rows the walk shows now', async ({ page }) => {
  await stubStore(page)
  await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan(2) })
  const seen = await gatedPulls(page)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect.poll(() => seen.asked).toEqual(['cap-a'])
  await page.locator('a.app-nav-link[href="#/shipping"]').click()
  await expect(page).toHaveURL(/#\/shipping/)
  /* The drawer holds two more copies by the time the walk is read again. */
  await stubWalkPlan(page, threeCopyPlan(4))
  await page.locator('a.app-nav-link[href="#/orders"]').click()
  await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`)).toHaveCount(3)
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  await letNextWrite(seen)
  await expect.poll(() => seen.undone, 'control: the reversal went out').toBe(1)
  const sent = (seen.undoBodies[0] as { refresh?: { box: number; index: number }[] }).refresh ?? []
  expect(sent.map((one) => one.index).sort(), 'the reversal names the rows the mounted walk draws, and the card that comes back').toEqual([21, 22, 23, 24])
  await letNextWrite(seen)
})

for (const lost of [false, true]) {
  const which = lost ? ', one that got no answer included' : ''
  test(`an undo of a sale the reopened walk does not hold reads the walk plan again${which}`, async ({ page }) => {
    await stubStore(page)
    const wire = await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan(), pull: SPARE_PULL })
    if (lost) await answerWhen(page, wire, /\/orders\/pull$/, (body) => body?.undo === true, SERVER_500_ANSWER)
    let plans = 0
    await page.route(/\/orders\/walk-plan$/, async (route) => {
      plans += 1
      await route.fallback()
    })
    await walkTakesKeys(page)
    await page.keyboard.press('1')
    await expect(page.locator('.bn-toast-receipt')).toBeVisible()
    await page.locator('a.app-nav-link[href="#/shipping"]').click()
    await expect(page).toHaveURL(/#\/shipping/)
    await page.locator('a.app-nav-link[href="#/orders"]').click()
    await expect(page.locator(`${CURRENT_PICK} .card-locations-sell[aria-keyshortcuts]`).first()).toBeVisible()
    await expect.poll(() => plans, 'control: the reopened walk read its plan').toBeGreaterThan(0)
    const before = plans
    await page.getByRole('heading', { name: 'Orders' }).click()
    await page.keyboard.press('u')
    await expect.poll(() => undoCalls(wire), 'control: the reversal went out').toBe(1)
    await expect.poll(() => plans, 'the card went back into the drawer, so the walk reads its rows again').toBeGreaterThan(before)
  })
}

/* No toast may lie on the card sheet's Mark Sold: the person is told to press it. At 820 it is a side sheet, and under
   640 a bottom sheet with its own toast rules. */
for (const [said, failing, width, height] of [
  ['receipt', false, 820, 800],
  ['refusal', true, 820, 800],
  ['receipt', false, 390, 844],
  ['refusal', true, 390, 844],
] as const) {
  test(`in the card sheet the sale's ${said} toast leaves Mark Sold uncovered${width < 640 ? ' on a phone' : ''}`, async ({ page }) => {
    await setViewport(page, { width, height })
    await open(page, {
      orders: oneOpenOrder(),
      walkPlan: threeCopyPlan(),
      pull: SPARE_PULL,
      ...(failing ? { pullFailure: { status: 500, code: 'server_error', message: SERVER_500 } } : {}),
    })
    await page.addStyleTag({ content: '.orders-body { max-width: 540px !important; }' })
    await page.locator('.orders-walk-line', { hasText: 'Volcanion' }).locator('.orders-walk-press').click()
    const sheet = page.locator('.orders-card-sheet')
    await sheet.getByRole('button', { name: /^Mark Sold/ }).first().click()
    await expect(page.locator(failing ? '.bn-toast-refusal' : '.bn-toast-receipt'), 'control: the toast is up').toBeVisible()
    await expect(sheet.getByRole('button', { name: /^Mark Sold/ }).first(), 'control: a copy is still to sell').toBeVisible()
    await settleMotion(page)
    /* The bottom sheet's presses are low on the screen, and where the press leaves them varies, so the toasts' own place
       is asserted too. */
    if (width < 640) {
      const lowest = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.bn-toast:not([data-leaving])')].map((one) => one.getBoundingClientRect().bottom)))
      expect(lowest, 'on a phone the toasts stand at the top of the screen, above the sheet\'s presses').toBeLessThan(height / 2)
    }
    /* Where the press left the sheet, and with the sheet scrolled as far from the toasts as it goes, past which no button
       can be moved clear: its end beside them, and its start on a phone, where they stand above. */
    const under = () =>
      page.evaluate(() => {
        const toasts = [...document.querySelectorAll('.bn-toast:not([data-leaving])')].map((one) => one.getBoundingClientRect())
        return [...document.querySelectorAll('.orders-card-sheet .card-locations-sell')]
          .map((button) => button.getBoundingClientRect())
          .filter((b) => toasts.some((t) => b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top))
          .map((b) => `button ${Math.round(b.left)},${Math.round(b.top)} under a toast`)
      })
    const pressed = await under()
    await page.evaluate((toStart) => {
      for (const node of document.querySelectorAll('.orders-card-sheet, .orders-card-sheet *')) node.scrollTop = toStart ? 0 : node.scrollHeight
    }, width < 640)
    await afterPaint(page)
    expect({ pressed, scrolledAway: await under() }, 'Mark Sold buttons lying under a toast').toEqual({ pressed: [], scrolledAway: [] })
  })
}

/* A FAILED RE-READ KEEPS THE LAST COUNT'S ORDER, so the notice must not promise date order. A newcomer changes the set the
   count was read for, and the paste is the press that brings it in. */
test('a drawer re-read that fails after a good one keeps the order and says so', async ({ page }) => {
  const NOVA = sortBuyer({ number: 'NOVA1', buyer: 'Nova', wanted: 1, price: '1.00', placedAt: '2026-08-25T00:00:00+00:00' })
  let grown = false
  const wire = await open(page, {
    orders: () => (grown ? payloadOf([ABEL.row, MONA.row, ZETA.row, NOVA.row], [ABEL.resolved, MONA.resolved, ZETA.resolved, NOVA.resolved]) : sortFixturePayload()),
    walkPlan: sortWalkPlan(),
  })
  let broken = false
  let refused = 0
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    if (!broken || (route.request().postDataJSON() as { keys: string[] }).keys.length < 2) return route.fallback()
    refused += 1
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: SERVER_500 } }) })
  })
  const counted = async () => (await sortBuyerOrder(page)).filter((name) => ['Abel', 'Mona', 'Zeta'].includes(name))
  await pickSort(page, /^Fewest drawers/)
  await expect.poll(counted, { message: 'control: the first count ranks the list' }).toEqual(['Mona', 'Zeta', 'Abel'])

  broken = true
  grown = true
  await openStore(page)
  await readPaste(page, wire)
  await page.keyboard.press('Escape')
  await expect.poll(() => refused, { message: 'control: the re-read of the count was refused' }).toBe(1)

  const notice = page.locator('.bn-notice', { hasText: 'Could not count the drawers' })
  await expect(notice.locator('.bn-notice-body'), 'the list stands in the last count\'s order, and the notice says that').toHaveText('The list keeps the order of the last count.')
  expect(await counted(), 'the failed re-read did not re-rank the list').toEqual(['Mona', 'Zeta', 'Abel'])

  broken = false
  await notice.getByRole('button', { name: 'Try Again' }).click()
  await expect(notice, 'control: the count was read').toHaveCount(0)
  expect(await counted(), 'the count that lands keeps the same order').toEqual(['Mona', 'Zeta', 'Abel'])
})

/* A WHOLE-ORDER STAND-DOWN CLOSES A FILLED LINE TOO, and reopening that one owes nothing. */
test('a stood-down line that owes nothing offers no Reopen', async ({ page }) => {
  const row = halfClosedOrder(true)
  const [filled, owing] = row.progress
  await open(page, { orders: payloadOf([{ ...row, progress: [{ ...filled!, recorded: 1, outstanding: 0 }, owing!] }], []) })
  await openManage(page)
  const sheet = page.locator('.orders-manage-sheet')
  await expect(sheet.getByRole('button', { name: 'Reopen Sunrise' }), 'control: the line that still owes offers Reopen').toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Reopen Volcanion' }), 'the filled line owes nothing, so it offers no Reopen').toHaveCount(0)
})

/* A LINE WITH NO COPY ON HAND MAY BE A RETIRED CARD, which never left through a sale. */
test('the Already Sent It legend does not say the copy left through a sale', async ({ page }) => {
  await open(page, { orders: noCopiesLineOrder() })
  await openManage(page)
  const legend = page.locator('.orders-manage-sheet .orders-manage-legend')
  await expect(legend.locator('dt', { hasText: 'Already Sent It' }), 'control: the legend explains the press').toBeVisible()
  await expect(legend.locator('dt', { hasText: 'Already Sent It' }).locator('+ dd'), 'true of a retired card too').toHaveText('The copy was already sent. Nothing is marked sold twice.')
})

/* A gone line offers no press when the plan lists copies of its card again, or when it is already stood down. A refused
   hand fill keeps the legend as it was pressed, also when the next read drops no line. */
for (const gonePressless of [
  { title: 'a card the walk finds again is named by no stand-down legend, before and after a refused hand fill', stoodDown: false },
  { title: 'a line already stood down is named by no stand-down legend, before and after a refused hand fill', stoodDown: true },
]) test(gonePressless.title, async ({ page }) => {
  const { stoodDown } = gonePressless
  const sunrise = { ...line().line, sku: SIBLING_SKU, name: 'Sunrise' }
  const row = order().progress[0]!
  const goneRow = stoodDown ? { ...row, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'not_shipping' as const } : row
  let filled = false
  const orders = (): OrdersPayload => {
    const gone = line({ reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, sold: 3, picks: [] })
    const unseen = line({ sku: SIBLING_SKU, reason: 'sku_unseen', fulfilled: filled ? 1 : 0, outstanding: filled ? 0 : 1, on_hand: 0, picks: [], line: sunrise })
    return payloadOf(
      [order({ wanted: 2, lines: [gone.line, sunrise], progress: [goneRow, { ...row, sku: SIBLING_SKU }] })],
      [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: filled ? 1 : 2, lines: [gone, unseen] }],
    )
  }
  /* A stood-down line is owed nothing, so its plan lists no copy and the walk has no row to wait for. */
  await open(page, { orders, walkPlan: stoodDown ? walkPlanOf([]) : threeCopyPlan() })
  await page.route(/\/orders\/fill$/, async (route) => {
    filled = true
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'over_fulfilled', message: 'That line is already filled.' } }),
    })
  })
  if (!stoodDown) await walkTakesKeys(page)
  await openManage(page)
  const sheet = page.locator('.orders-manage-sheet')
  const gonePress = sheet.locator('.orders-manage-legend dt', { hasText: 'Already Sent It' })
  const byHand = sheet.locator('.orders-manage-legend dt', { hasText: 'Shipped These by Hand' })
  await expect(byHand, 'control: the legend explains the press that is drawn').toBeVisible()
  await expect.soft(gonePress, 'the legend names no press for the gone line').toHaveCount(0, { timeout: 2000 })

  const linePresses = sheet.locator('.orders-line').getByRole('button', { name: /^(Already Sent It|It Isn.t Shipping)$/ })
  await expect(linePresses, 'control: no line draws either press').toHaveCount(0)

  await sheet.getByRole('button', { name: /by hand/i }).click()
  await expect(sheet.locator('.bn-notice'), 'control: the sheet says the refusal').toHaveCount(1)
  await expect(byHand, 'control: the legend stays as it was pressed').toBeVisible()
  await expect.soft(gonePress, 'after the refusal it still names no press for the gone line').toHaveCount(0, { timeout: 2000 })
})

/* A FINAL REFUSAL SPENDS EVERY UNDO OF THAT SALE: an earlier failed undo's Undo could only answer that the sale was
   already undone, which is false of a sale that stands. The refusal is the newer word about that card. */
test('a finally refused undo takes the place of the earlier failed undo\'s toast, and no Undo stays', async ({ page }) => {
  const wire = await open(page, { orders: oneOpenOrder(), walkPlan: threeCopyPlan(), pull: SPARE_PULL })
  const undoing = (body: { undo?: boolean } | null) => body?.undo === true
  await answerWhen(page, wire, /\/orders\/pull$/, undoing, SERVER_500_ANSWER)
  await walkTakesKeys(page)
  await page.keyboard.press('1')
  await expect(page.locator('.bn-toast-receipt')).toBeVisible()
  await page.getByRole('heading', { name: 'Orders' }).click()
  await page.keyboard.press('u')
  const earlier = page.locator('.bn-toast-refusal', { has: page.locator('.bn-toast-title', { hasText: UNDO_TITLE }) })
  await expect(earlier.getByRole('button', { name: 'Undo' }), 'control: the failed undo offers another try').toBeVisible()

  await answerWhen(page, wire, /\/orders\/pull$/, undoing, { status: 409, code: 'sale_built_on', message: 'The order has moved on since this sale.' })
  await page.keyboard.press('u')
  await expect(page.locator('.bn-toast-refusal', { hasText: 'The card was not put back' }), 'control: the second undo is refused for good').toBeVisible()
  await expect(page.locator('.bn-toast-refusal:not([data-leaving])'), 'the earlier failure still stands beside the refusal').toHaveCount(1, { timeout: 3000 })
  await expect(page.locator('.bn-toast-refusal').getByRole('button', { name: 'Undo' }), 'no toast offers an Undo the store will not take').toHaveCount(0)
})

/* AN UNDO THAT COULD NOT REOPEN A LINE NAMES IT: a line can leave its order between the press and the Undo. */
for (const { nameless, lines, others, also } of [
  { nameless: false, lines: 0, others: '', also: '' },
  /* A pasted line may carry no name: the store's name for a card of that SKU stands in. */
  { nameless: true, lines: 0, others: '', also: ', a line with no name by the store\'s name for the card' },
  { nameless: false, lines: 1, others: ' The other line was reopened.', also: ', and says the one other line was reopened' },
  { nameless: false, lines: 2, others: ' The other lines were reopened.', also: ', and says the other lines were reopened' },
]) {
  test(`a stand-down Undo names the line it could not reopen${also}`, async ({ page }) => {
    const payload = twoOrderBuyer()
    const orders = payload.orders.map((one) => (nameless ? { ...one, lines: one.lines.map((of) => ({ ...of, name: null })) } : one))
    const stored = page.waitForResponse(/\/inventory\/copies$/)
    await open(page, { orders: { ...payload, orders }, inventoryCards: { '3/21': inventoryCard() } })
    await stored
    await afterPaint(page)
    await page.route(/\/orders\/close$/, async (route) => {
      if ((route.request().postDataJSON() as { undo?: boolean }).undo !== true) return route.fallback()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ undone: true, orders: 0, moved: 0, lines, closed: [], not_reopened: [{ source: 'TCGplayer', number: SECOND_ORDER, sku: SKU }], still_open: 1 }),
      })
    })
    await openManage(page, 'overview')
    const sheet = page.locator('.orders-manage-sheet')
    await sheet.locator('.bn-set-op', { hasText: SECOND_ORDER }).click()
    await sheet.locator('.bn-set-group-danger').getByRole('button', { name: 'Stand down this order: canceled or refunded' }).click()
    await page.locator('.bn-toast-receipt button.bn-toast-action').click()

    const said = page.locator('.bn-toast-refusal')
    await expect(said.locator('.bn-toast-title')).toHaveText('1 line could not be reopened')
    await expect(said.locator('.bn-toast-body'), 'the toast names the card and its order').toHaveText(`No longer on the order: Volcanion, order ${SECOND_ORDER}.${others}`)
  })
}

/* AN EMPTY LEDGER HAS NO ADD ORDERS SHEET, so the status picker's own refusal is where the press belongs. */
test('a count by status an expired sign-in stopped on an empty store offers the sign-in press, and counts again after the save', async ({ page }) => {
  const wire = await open(page, { orders: payloadOf([], []) })
  await answerWhen(page, wire, /\/orders\/fetch$/, (body) => body?.preview === true, { status: 400, code: 'order_session_expired', message: EXPIRED[0]!.message })
  const saves = await stubSignIn(page)
  await page.locator('main.orders').getByRole('button', { name: 'All statuses' }).click()
  const counts = () => wire.filter((one) => one.path.endsWith('/orders/fetch')).length
  await expect.poll(counts, { message: 'control: the count reached the server' }).toBe(1)
  await expect(page.locator('.orders-statuses'), 'control: the picker is drawn').toBeVisible()
  await expect(page.locator('main.orders').getByRole('button', { name: SIGN_IN_PRESS }).first(), 'the refusal offers the sign-in press').toBeVisible()
  await signInThenTriedAgain(page.locator('main.orders'), saves, counts, /count them again|try again/i)
})

/* THE STATUS PICKER PUTS THE PRESS BACK FOR A NEW COUNT, and the fetch that a save answered stays answered. */
test('a fetch an expired sign-in stopped is not said again when All Statuses is opened after the save', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  let asked = 0
  await answerWhen(page, wire, /\/orders\/fetch$/, (body) => body?.preview !== true && ++asked === 1, { status: 400, code: 'order_session_expired', message: EXPIRED[0]!.message })
  const saves = await stubSignIn(page)
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: 'Fetch from TCGplayer' }).click()
  const sheet = page.locator('.orders-store-sheet')
  const refused = page.locator('.bn-notice-code', { hasText: 'order_session_expired' })
  await expect(page.locator('.orders-signin').locator(refused), 'control: the fetch stopped on the sign-in').toHaveCount(1)
  await sheet.getByRole('button', { name: SIGN_IN_PRESS }).first().click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await expect(sheet, 'control: the sheet says the save').toContainText('Saved. TCGplayer accepted the new sign-in.')
  await page.locator('.orders-paste').getByRole('button', { name: /statuses/i }).click()
  await expect(sheet.locator('.orders-statuses'), 'control: the statuses are counted').toContainText('Ready to Ship')
  await expect(refused, 'the fetch that the save answered is said again').toHaveCount(0)
})

/* THE SHEET HOLDS ONE SIGN-IN NOTICE, so the picker says only that nothing was counted and the save leaves no old refusal. */
test('a count by status an expired sign-in stopped in the Add Orders sheet is not said as signed out after the save', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  let signedIn = false
  await page.route(/\/orders\/fetch$/, (route) => {
    const body = route.request().postDataJSON() as { preview?: boolean }
    if (signedIn || body.preview !== true) return route.fallback()
    wire.push({ method: 'POST', path: '/orders/fetch', body })
    const error = { code: 'order_session_expired', message: 'TCGplayer is not signed in on this Mac.' }
    return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error }) })
  })
  const saves = await stubSignIn(page)
  await openStore(page)
  await page.locator('.orders-paste').getByRole('button', { name: /statuses/i }).click()
  const counts = () => wire.filter((one) => one.path.endsWith('/orders/fetch')).length
  await expect.poll(counts, { message: 'control: the count reached the server' }).toBe(1)
  const sheet = page.locator('.orders-store-sheet')
  await expect(sheet.locator('.orders-statuses'), 'control: the picker offers to count again').toContainText(/count them again/i)
  await sheet.getByRole('button', { name: SIGN_IN_PRESS }).first().click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await expect(sheet, 'control: the sheet says the save').toContainText('Saved. TCGplayer accepted the new sign-in.')
  await expect(sheet, 'the sheet still says the saved sign-in is missing').not.toContainText(/not signed in/i)
  signedIn = true
  await sheet.getByRole('button', { name: 'Count them again' }).click()
  await expect(sheet.locator('.orders-statuses'), 'Count them again did not count').toContainText('Ready to Ship')
})

/* ON ANOTHER DEVICE THE PRESS IS NOT HERE, so the sheet says what stopped the count, and where to press. */
test('a count by status an expired sign-in stopped says so in the Add Orders sheet on a device that is not the Mac', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  await answerWhen(page, wire, /\/orders\/fetch$/, (body) => body?.preview === true, { status: 400, code: 'order_session_expired', message: EXPIRED[0]!.message })
  await page.route(/\/session$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on_mac: false, saved_at: null, saved_days_ago: null }) }),
  )
  await openStore(page)
  const sheet = page.locator('.orders-store-sheet')
  await page.locator('.orders-paste').getByRole('button', { name: /statuses/i }).click()
  await expect(sheet.locator('.orders-statuses'), 'control: the count was refused').toContainText('The orders were not counted.')
  await expect(sheet.locator('.orders-signin'), 'the sheet does not say why').toContainText(
    'The TCGplayer sign-in has expired, so the orders were not counted.',
  )
  await expect(sheet.locator('.orders-signin'), 'nor where to press').toContainText('Open Banchi on the Mac')
})

/* NO SAVED SIGN-IN AT ALL is fixed by the same press. `server/order_transport.py` `_session`. */
for (const code of ['order_cookie_missing', 'order_cookie_malformed']) {
  test(`a fetch stopped by ${code} on an empty store offers the sign-in press, and fetches again after the save`, async ({ page }) => {
    const wire = await open(page, { orders: payloadOf([], []) })
    await answerWhen(page, wire, /\/orders\/fetch$/, () => true, { status: 400, code, message: 'TCGplayer is not signed in on this Mac.' })
    const saves = await stubSignIn(page)
    await page.locator('.orders-stage').getByRole('button', { name: 'Fetch from TCGplayer', exact: true }).click()
    const fetches = () => wire.filter((one) => one.path.endsWith('/orders/fetch')).length
    await expect.poll(fetches, { message: 'control: the fetch reached the server' }).toBe(1)
    await expect(page.locator('main.orders').getByRole('button', { name: SIGN_IN_PRESS }).first(), 'the refusal offers the sign-in press').toBeVisible()
    await signInThenTriedAgain(page.locator('main.orders'), saves, fetches, /fetch from tcgplayer|try again/i)
  })
}

/* ------------------------------------------------ what a press read, kept and wrote, said once */

test('a paste with every order refused by the server says each reason on its own line', async ({ page }) => {
  const wire = await open(page, { orders: unseenLineOrder() })
  /* The route's own refusal of two orders it cannot read (`_refused_post`). */
  const reason = (number: string) => `Order ${number} has a date that cannot be read: 'yesterday'. A date is read as YYYY-MM-DD, with or without a time.`
  await answerWhen(page, wire, /\/orders\/ingest$/, () => true, { status: 400, code: 'order_invalid', message: `${reason('BAD-FIRST')} ${reason('BAD-SECOND')} Nothing was written.` })
  await openStore(page)
  await page.locator('textarea.orders-paste-box').fill(JSON.stringify(['BAD-FIRST', 'BAD-SECOND'].map((number) => ({ number, placed_at: 'yesterday', lines: [{ sku: SKU, quantity: 1 }] }))))
  await page.locator('.orders-paste').getByRole('button', { name: 'Read this paste' }).click()
  const sheet = page.locator('.orders-store-sheet')
  await expect(sheet, 'control: the refusal is said').toContainText('BAD-SECOND')
  await expect(sheet, 'control: it says nothing was written').toContainText(/nothing was written/i)
  for (const [number, other] of [['BAD-FIRST', 'BAD-SECOND'], ['BAD-SECOND', 'BAD-FIRST']] as const) {
    const items = sheet.locator('li').filter({ hasText: number })
    await expect(items, `${number} has its own item in a list`).toHaveCount(1)
    await expect(items, 'and that item holds no other order').not.toContainText(other)
  }
})

test('a canceled order whose copies could not be read says so beside Put Back, with its Try Again', async ({ page }) => {
  const canceled = order({ key: `TCGplayer:${OTHER_ORDER}`, number: OTHER_ORDER, buyer: 'Grace Hopper', status: 'Canceled', open: false, terminal: true, recorded: 1, progress: [{ ...order().progress[0]!, recorded: 1, outstanding: 0, copies: ['cap-a'] }] })
  await open(page, {
    orders: payloadOf([order(), canceled], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
    inventoryCards: { '3/21': inventoryCard({ photo: null, state: 'sold', capture_id: 'cap-a', cid: 'cap-a' }) },
  })
  const openIt = async () => {
    await pickFacet(page, 'Show', /^Open/)
    await pickFacet(page, 'Show', /^Done/)
    await page.locator('.orders-index-row', { hasText: 'Grace Hopper' }).click()
    await openManage(page, 'overview')
    await page.locator('.orders-manage-sheet .bn-set-op').first().click()
    return page.locator('.orders-manage-sheet').getByRole('region', { name: 'Cards to put back' })
  }
  let list = await openIt()
  await expect(list.getByRole('button', { name: /^Put Back/ }), 'control: with the copies read, the press is on').toBeEnabled()
  await expect(list.getByRole('button', { name: 'Try Again' }), 'control: and nothing asks to read again').toHaveCount(0)

  await page.route(/\/inventory\/copies$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: SERVER_500 } }) }))
  await page.goto(VIEW_ROUTE + '?pullable=0')
  await page.reload()
  await expect(page.locator(VIEW)).toBeVisible()
  list = await openIt()
  await expect(list.getByRole('button', { name: /^Put Back/ }), 'control: the press is off').toBeDisabled()
  await expect.soft(list, 'the list says the copies could not be read').toContainText(/could not|not read/i)
  await expect(list.getByRole('button', { name: 'Try Again' }), 'and offers the read again inside the sheet').toBeVisible()
})

test('standing down the one order of the one buyer a search shows leaves the Manage sheet open', async ({ page }) => {
  let stood = false
  const other = order({ key: `TCGplayer:${OTHER_ORDER}`, number: OTHER_ORDER, buyer: 'Grace Hopper' })
  const payload = (): OrdersPayload =>
    payloadOf(
      [stood ? order({ open: false, progress: [{ ...order().progress[0]!, closed_at: '2026-09-01T10:00:00+00:00', closed_reason: 'order_not_shipping' }] }) : order(), other],
      [
        ...(stood ? [] : [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [line()] }]),
        { key: `TCGplayer:${OTHER_ORDER}`, number: OTHER_ORDER, complete: false, outstanding: 1, lines: [line({ order: OTHER_ORDER, order_key: `TCGplayer:${OTHER_ORDER}` })] },
      ],
    )
  const wire = await open(page, { orders: payload, walkPlan: volcanionPlan() })
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/orders/close')) stood = true
  })
  await page.getByPlaceholder('Buyer or order…').fill('Ada')
  await expect(page.locator('.orders-index-row'), 'control: the search shows one buyer').toHaveCount(1)
  await openManage(page)
  const sheet = page.locator('.orders-manage-sheet')
  await sheet.getByRole('button', { name: /^Stand down this order: cancell?ed or refunded$/ }).click()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders/close')).length, { message: 'control: the stand-down is sent' }).toBe(1)
  await expect(page.locator('.bn-toast-receipt'), 'control: it answered').toBeVisible()
  await expect.poll(() => wire.filter((one) => one.path.endsWith('/orders') && one.method === 'GET').length, { message: 'control: the list is read again' }).toBeGreaterThan(1)
  await afterPaint(page)
  await expect(sheet.locator('.orders-order-stood'), 'the sheet stays, and says the order was stood down').toBeVisible()
})

test('the truck on Go to Shipping is drawn in the color of its words', async ({ page }) => {
  const sold = order({ recorded: 1, open: false, progress: progressOf({ wanted: 1, recorded: 1 }) })
  await open(page, { orders: payloadOf([sold], []) })
  await pickFacet(page, 'Show', /^Open/)
  await pickFacet(page, 'Show', /^Done/)
  await page.locator('.orders-index-row').first().click()
  const go = page.getByRole('link', { name: 'Go to Shipping' })
  await expect(go, 'control: the finished walk offers Shipping').toBeVisible()
  const colors = await go.evaluate((el) => ({ words: getComputedStyle(el).color, truck: getComputedStyle(el.querySelector('svg')!).color }))
  expect(colors.truck, 'the truck is not the banner\u2019s success green').toBe(colors.words)
})

/* TWO ORDERS OF ONE BUYER, one card each, and the walk plan over both. */
function twoOrderPlan(more: readonly WalkPlanStop[] = []): WalkPlan {
  const ref = { key: secondOrderKey, number: SECOND_ORDER, buyer: 'Ada Lovelace', owed: 1 }
  return walkPlanOf([
    walkPlanStop(),
    walkPlanStop({
      key: 'box/3/section/3',
      section: 3,
      order: 2,
      takes: [walkPlanTake({ sku: '9197754', name: 'Sunrise', number_display: '030', for: [ref], copies: [walkPlanCopy({ index: 30, slot: 30, card: 30, label: 'Box 3, Section 3, Card 30', capture_id: 'cap-second' })] })],
    }),
    ...more,
  ])
}

/* The next read either finds the copy gone, so the store may have sold it for this order ("Gone"), or finds it still on
   the shelf under a line that no longer asks for it ("Not needed", which says to put it back). Where the store's answer
   about the copy fails, neither is known ("May be sold") until a press on the store notice reads the walk plan again:
   the copies read alone settles nothing, so the notice stays where only the plan read fails. A buyer of the line, with
   two buyers walked, reads the chip's word. */
for (const [left, untold] of [[true, false], [false, false], [true, true], [false, true]] as const) {
  const also = `${left ? '' : ', and a copy still on the shelf reads Not needed'}${untold ? ', after May be sold while the store could not say' : ''}`
  test(`a Mark Sold that got no answer keeps its row when the next plan no longer lists the copy${also}`, async ({ page }) => {
    let committed = false
    let silent = untold
    let planDown = false
    let plans = 0
    const grace = { key: `TCGplayer:${OTHER_ORDER}`, number: OTHER_ORDER, buyer: 'Grace Hopper', owed: 1 }
    const graceStop = walkPlanStop({
      key: 'box/3/section/6',
      section: 6,
      order: 4,
      takes: [walkPlanTake({ sku: '2222222', name: 'Bystander', number_display: '060', for: [grace], copies: [walkPlanCopy({ index: 60, slot: 60, card: 60, label: 'Box 3, Section 6, Card 60', capture_id: 'cap-grace' })] })],
    })
    /* Grace owes another card, so her order changes nothing of Volcanion's figures. */
    const hers = line({ order: grace.number, order_key: grace.key, sku: '2222222', line: { ...line().line, sku: '2222222', name: 'Bystander', number: '060' }, picks: [pick({ index: 60, capture_id: 'cap-grace', card_name: 'Bystander', card_number: '060' })] })
    const pair = twoOrderBuyer()
    const three: OrdersPayload = payloadOf(
      [...pair.orders, order({ key: grace.key, number: grace.number, buyer: grace.buyer, lines: [hers.line], progress: progressOf({ wanted: 1, recorded: 0 }).map((row) => ({ ...row, sku: '2222222' })) })],
      [...pair.resolution.orders, { key: grace.key, number: grace.number, complete: false, outstanding: 1, lines: [hers] }],
    )
    const newcomer = walkPlanStop({
      key: 'box/3/section/4',
      section: 4,
      order: 3,
      takes: [walkPlanTake({ sku: '1111111', name: 'Newcomer', number_display: '040', copies: [walkPlanCopy({ index: 40, slot: 40, card: 40, label: 'Box 3, Section 4, Card 40', capture_id: 'cap-new' })] })],
    })
    /* A card the store still holds is drawn with its photograph, and sends the walk to read its box. */
    await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
    await page.route(/\/inventory\/\d+$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cards: {} }) }))
    /* The server committed the sale and the answer was lost: the next plan lists no Volcanion, and a card the walk did
       not hold makes the walk take the new plan. */
    await open(page, {
      orders: three,
      walkPlan: () => (committed ? walkPlanOf([...twoOrderPlan([graceStop]).stops.slice(1), newcomer]) : twoOrderPlan([graceStop])),
      inventoryCards: left ? {} : { '3/21': inventoryCard({ cid: 'cap-a' }) },
    })
    await page.route(/\/orders\/walk-plan$/, (route) => {
      plans += 1
      return planDown ? route.fulfill({ status: 500, body: '' }) : route.fallback()
    })
    await page.route(/\/inventory\/copies$/, (route) => (committed && silent ? route.fulfill({ status: 500, body: '' }) : route.fallback()))
    await page.route(/\/orders\/pull$/, async (route) => {
      committed = true
      await route.abort()
    })
    await page.getByRole('checkbox', { name: /^Walk Grace/ }).check()
    await expect(page.locator(`${CURRENT_PICK} .orders-take-names`), 'control: two buyers are walked, so the line names its own').toContainText('Ada')
    await expect(page.locator(CURRENT_PICK), 'control: the walk stands on Volcanion').toContainText('Volcanion')
    await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
    await expect(page.locator('.bn-toast-refusal'), 'control: the lost answer is said').toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.orders-walk'), 'control: the new plan landed').toContainText('Newcomer')
    await expect(page.locator('.orders-walk'), 'the pressed row stays in the walk').toContainText('Volcanion')
    await expect(page.locator(CURRENT_PICK), 'and the card pane does not move to another card').toContainText('Volcanion')
    const row = page.locator('.orders-walk-line').filter({ hasText: 'Volcanion' }).locator('.orders-walk-pick')
    const chip = page.locator(`${CURRENT_PICK} .orders-pick-live`)
    const buyerCount = page.locator(`${CURRENT_PICK} .orders-take-names .orders-take-n`)
    if (untold) {
      await expect.soft(row, 'while the store cannot say, the row does not claim to know').toHaveText('May be sold')
      await expect.soft(chip, 'nor does the card head').toHaveText('May Be Sold')
      await expect.soft(buyerCount, 'nor does the buyer\u2019s count under it').toHaveText('May Be Sold')
      const note = page.locator('.orders-store-note')
      const again = note.getByRole('button', { name: 'Try again' })
      await expect(again, 'control: the store notice offers a press').toBeVisible()
      /* The copies read succeeds and the plan read does not: nothing is settled, so the press stays. */
      silent = false
      planDown = true
      const asked = plans
      const copiesRead = page.waitForResponse(/\/inventory\/copies$/)
      await again.click()
      await copiesRead
      await expect.configure({ soft: true }).poll(() => plans, { message: 'Try again reads the walk plan too' }).toBeGreaterThan(asked)
      await afterPaint(page)
      await expect(again, 'while the walk cannot tell, there is still something to press').toBeVisible()
      planDown = false
      await again.click()
    }
    await expect(row, 'the row says whether the copy left').toHaveText(left ? 'Gone' : 'Not needed')
    await expect(chip, 'the card head says the same').toHaveText(left ? 'Gone' : 'Not Needed')
    await expect.soft(buyerCount, 'the buyer\u2019s count says the same').toHaveText(left ? 'Gone' : 'Not Needed')
    await expect(page.locator('.orders-store-note'), 'nothing is left to read again').toHaveCount(0)
  })
}

/* The plan names the card at another stop and leaves the pressed copy out, so the store is not asked where it is. */
test('a Mark Sold that got no answer reads Gone when the next plan lists the card only at another stop', async ({ page }) => {
  let committed = false
  const elsewhere = walkPlanStop({
    key: 'box/3/section/5',
    section: 5,
    order: 3,
    takes: [walkPlanTake({ copies: [walkPlanCopy({ index: 50, slot: 50, card: 50, label: 'Box 3, Section 5, Card 50', capture_id: 'cap-other' })] })],
  })
  await open(page, { orders: twoOrderBuyer(), walkPlan: () => (committed ? walkPlanOf([...twoOrderPlan().stops.slice(1), elsewhere]) : twoOrderPlan()) })
  await page.route(/\/orders\/pull$/, async (route) => {
    committed = true
    await route.abort()
  })
  await expect(page.locator(CURRENT_PICK), 'control: the walk stands on Volcanion').toContainText('Volcanion')
  await page.locator(CURRENT_PICK).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast-refusal'), 'control: the lost answer is said').toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const rows = page.locator('.orders-walk-line').filter({ hasText: 'Volcanion' })
  await expect(rows, 'control: the new plan landed, with the card at its other stop beside the pressed row').toHaveCount(2)
  await expect(rows.first().locator('.orders-walk-pick'), 'the pressed row says the copy left').toHaveText('Gone')
  await expect(page.locator(`${CURRENT_PICK} .orders-pick-live`), 'the card head says the same').toHaveText('Gone')
})

test('in the order sheet no wrapped line of a card’s facts starts with a dot', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1000 })
  const long = { ...line().line, printing: 'Reverse Holofoil Stamped', condition: 'Near Mint 1st Edition Holofoil', rarity: 'Special Illustration Rare' }
  const resolved = line({ line: long, fulfilled: 0, outstanding: 1 })
  await open(page, { orders: payloadOf([order({ lines: [long] })], [{ key: `TCGplayer:${ORDER_NUMBER}`, number: ORDER_NUMBER, complete: false, outstanding: 1, lines: [resolved] }]) })
  await openManage(page)
  const facts = page.locator('.orders-manage-sheet .orders-line-desc').first()
  await expect(facts, 'control: the facts are drawn').toContainText('Near Mint')
  const dotted = await facts.evaluate((el) => {
    const left = el.getBoundingClientRect().left
    const parts = [...el.children]
    /* The first box of each part that starts below the part before it, and still shows a dot at its head. */
    return parts
      .filter((part, at) => at > 0 && part.getClientRects()[0]!.top >= [...parts[at - 1]!.getClientRects()].at(-1)!.bottom - 1)
      .filter((part) => !['none', 'normal', '""'].includes(getComputedStyle(part, '::before').content) && part.getClientRects()[0]!.left >= left - 1)
      .map((part) => part.textContent)
  })
  expect(dotted, 'a separator never starts a line').toEqual([])
})

test('at 820 two "Marked sold" messages cover no part of Go to Shipping', async ({ page }) => {
  const sold = new Set<string>()
  const payload = (): OrdersPayload => {
    const base = twoOrderBuyer()
    const rows = base.orders.map((one) => (sold.has(one.number) ? order({ key: one.key, number: one.number, recorded: 1, open: false, progress: progressOf({ wanted: 1, recorded: 1 }) }) : one))
    return { ...base, orders: rows, resolution: { ...base.resolution, orders: base.resolution.orders.filter((one) => !sold.has(one.number)) } }
  }
  /* An iPad held upright: the finished walk's press stands where the messages rise from. */
  await setViewport(page, { width: 820, height: 1180 })
  await open(page, { orders: payload, walkPlan: () => walkPlanOf(twoOrderPlan().stops.filter((_, at) => !sold.has([ORDER_NUMBER, SECOND_ORDER][at]!))) })
  await page.route(/\/orders\/pull$/, async (route) => {
    const body = route.request().postDataJSON() as { number: string; sku: string }
    sold.add(body.number)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ undone: false, order_key: `TCGplayer:${body.number}`, sku: body.sku, newly: 1, recorded: 1, outstanding: 0, places: [place()], sales: [] }) })
  })
  await page.goto(VIEW_ROUTE + '?pullable=0&walk=1')
  const pane = page.locator(CURRENT_PICK)
  await pane.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => sold.size, { message: 'sale 1 is sent' }).toBe(1)
  await expect(page.locator('.orders-walk'), 'control: the walk is ready again').not.toHaveAttribute('aria-busy', 'true')
  await page.locator('.orders-walk-list').getByText('Sunrise').click()
  await expect(pane, 'control: the pane stands on the second card').toContainText('Sunrise')
  await pane.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => sold.size, { message: 'sale 2 is sent' }).toBe(2)
  const go = page.getByRole('link', { name: 'Go to Shipping' })
  await expect(go, 'control: the walk is finished').toBeVisible()
  const toasts = page.locator('.bn-toast:not([data-leaving])')
  await expect(toasts, 'control: both messages stand').toHaveCount(2)
  await settleMotion(page)
  const link = (await go.boundingBox())!
  for (const toast of await toasts.all()) {
    const box = (await toast.boundingBox())!
    const covers = box.x < link.x + link.width && box.x + box.width > link.x && box.y < link.y + link.height && box.y + box.height > link.y
    expect(covers, 'a message stands over Go to Shipping').toBe(false)
  }
})
