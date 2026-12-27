// Protects: Every row of the Fulfillment constraints table in DESIGN.md holds on the Fulfiller's screen, measured from the rendered page.
// Governs: D5, D10, D13, D93, D115, D136, D212, D218
import { test, expect, type Locator, type Page } from '@playwright/test'
import { sealEveryTest, settleAnimations, expectSizedPhoto, expectWholePhoto, expectWidePhoto } from './shell'
import { settleFonts } from './fontsReady'
import { settleMotion } from './motionSettled'
import { setViewport } from './phoneSwitch'

/* docs/DESIGN.md's Fulfillment constraints table, every row of it, as assertions.
 *
 * That table opens with the reason this file exists rather than a paragraph of prose: "The
 * agent cannot see its own output, so these are Playwright assertions, not prose." It is the
 * only instrument this project has on the view D5 calls the entire product for a retired,
 * non-technical user — and the requirement underneath the table, "if a flow needs explaining
 * twice, redesign the flow", has no instrument at all except him using it. So the numbers are
 * what can be checked, and they are checked here without exception.
 *
 * `the pull-confirm component, every state the real view cannot show` (below, folded from
 * `app/tests/pull-confirm.spec.ts`, test-audit lane L6, M1) covers three of these rows against
 * step 6's one component, on the states this view can never put on screen. This file covers
 * all nine against the view, and follows that block's one methodological
 * rule: EVERY RATIO IS COMPUTED FROM THE RENDERED COLOURS, never compared against a number
 * published in docs/DESIGN.md. A test that reads its expected value out of the thing it is
 * checking checks nothing, and a token edited in tokens.css without being re-argued in the
 * doc has to break something. This is that something.
 *
 * EVERY SCREEN, NOT THE TWO THAT WERE EASY TO REACH. The walks below used to run against the
 * list and the card panel, which left the loading screen, the failure screen, the empty list,
 * the missing-photo screen, the receipts and the refusal lines unmeasured — and the copy on a
 * screen nobody renders is exactly the copy nobody proofreads. `battery` is the whole table
 * applied at once, and a screen that does not call it needs an argument made out loud.
 *
 * The floors below are quoted from the table and are the only literals here that come from a
 * document rather than from the page.
 */

const BODY_FLOOR = 20 // "Body text  font-size >= 20px on every text node in the view"
const PLACE_FLOOR = 32 // "Position label  font-size >= 32px, tabular figures"
const PHOTO_FLOOR = 320 // "Card photo in pull modal  >= 320px on the short edge"
const TARGET_FLOOR = 44 // "Tap targets  >= 44 x 44 px"
const GAP_FLOOR = 12 // "...  >= 12px apart"
const CONTRAST_FLOOR = 7 // "Contrast  >= 7:1 for body text (WCAG AAA)"
const UNDO_FLOOR_MS = 10_000 // "Undo  present on every mark-sold, >= 10s window"

/* THE ROUTE THIS VIEW IS MOUNTED AT, and the one thing in this file a compiler cannot check.
 *
 * `App.tsx` owns the ROUTES table and is not this session's to edit. Hash form, verbatim,
 * for the reason the pull-confirm describe block below records at its own `GALLERY` constant:
 * a path-style '/fulfillment' is served index.html by Vite, mounts the app with an empty hash
 * and renders
 * the capture screen — a passing navigation to the wrong view. The `openList` helper below
 * asserts the view is actually on screen before any test measures anything, so a route that
 * has not been registered fails there and loudly rather than as nine confusing measurements
 * of nothing.
 */
const VIEW_ROUTE = '/#/fulfillment'
const VIEW = 'main.fulfillment'

/* One card the fixture serves, in the shape `GET /inventory` answers with — the server's own
 * field names, because types.ts keeps them and the first thing anyone debugging a run does is
 * hold the screen against `inventory.json`.
 *
 * `label`, `section` and `card` are the decoration `server/capture_server.py:do_inventory`
 * adds to every row it can, from `pipeline/join.py:Position`. They are optional there and
 * optional here, which is what lets the last fixture row below exercise the undecorated case.
 */
type FixtureCard = {
  box: number
  index: number
  state: string
  name: string | null
  label?: string
  photo: string | null

  /** A pooled card — `pipeline/games.py`'s `located: false`, the ruling that a code card
   *  is a count with no box, section or card position. The server sends its row with NO
   *  flat label and a `place` block carrying `located: false` and the game's display name
   *  (`server/capture_server.py:_Places`), and `pooledPlace` below is that shape. */
  pooled?: true
}

/** The place block the server builds for a pooled card, field for field. The key stays —
 *  it names the photo and sidecar — and everything location-shaped answers null. */
function pooledPlace(card: FixtureCard) {
  return {
    located: false,
    label: null,
    box: card.box,
    index: card.index,
    section: null,
    card: null,
    box_name: null,
    section_start: null,
    section_end: null,
    box_total: 0,
    fraction: null,
    game: 'pokemon_code',
    game_display: 'Pokémon code cards',
  }
}

/* Three cards for sale in two boxes, one card that is not for sale, and one for sale that the
 * server could not give a position to.
 *
 * The names are ordinary on purpose. The banned-word walk below reads every string this view
 * renders, and a fixture card called "Sync Ball" would fail it for a reason that has nothing
 * to do with the copy under test.
 *
 * Box-walk order is 1/3, then 3/7, then 3/26 — deliberately not the order they are written
 * in, so the sort is measured rather than inherited from the fixture.
 */
const CARDS: Record<string, FixtureCard> = {
  '3/26': {
    box: 3,
    index: 26,
    state: 'identified',
    name: 'Pidgeot ex',
    label: 'Box 3, Section 2, Card 1',
    photo: '/captures/3/026.jpg',
  },
  '3/7': {
    box: 3,
    index: 7,
    state: 'identified',
    name: 'Charizard ex',
    label: 'Box 3, Section 1, Card 7',
    photo: '/captures/3/007.jpg',
  },
  '1/3': {
    box: 1,
    index: 3,
    state: 'identified',
    name: 'Iono',
    label: 'Box 1, Section 1, Card 3',
    photo: '/captures/1/003.jpg',
  },
  /* TWO COPIES OF ONE CARD, IN TWO BOXES, and they are the whole reason the search path can be
   * measured at all. D7 keeps every copy as its own position with its own photo, and the
   * owner's ruling is that the screen must offer him all of them so he walks to whichever slot
   * is nearest — which cannot be asserted against a fixture where every name is unique.
   *
   * The store has real ones: Thievul, Eiscue and Pyroar each have two copies in it after Gate
   * B. This is that shape, at the size a fixture can carry.
   *
   * ONE OF THEM IS `captured`, deliberately. D7's amendment made `captured` a perfectly
   * pullable card — it is on the shelf and nothing physically distinguishes it from the copy
   * beside it — and a fixture where every sellable copy is `identified` would pass while the
   * screen quietly filtered on a state it is not allowed to filter on. */
  '4/2': {
    box: 4,
    index: 2,
    state: 'captured',
    name: 'Eiscue',
    label: 'Box 4, Section 1, Card 2',
    photo: '/captures/4/002.jpg',
  },
  '2/9': {
    box: 2,
    index: 9,
    state: 'identified',
    name: 'Eiscue',
    label: 'Box 2, Section 1, Card 9',
    photo: '/captures/2/009.jpg',
  },
  // ALREADY SOLD, and it must never appear. This row used to be `captured` and carry the
  // comment "captured but never listed — marking it sold would record a sale of something no
  // buyer could have ordered". D7's amendment retired that reasoning rather than this case:
  // copies are fungible, every UNSOLD copy is sellable, and `captured` now means a card that
  // is on the shelf and perfectly pullable. `sold` is what "must not appear" is made of now.
  '2/4': { box: 2, index: 4, state: 'sold', name: null, label: 'Box 2, Section 1, Card 4', photo: null },
  // For sale, and undecorated — `do_inventory` leaves a row bare when its box or index will
  // not coerce. It must be counted on screen rather than dropped in silence.
  '9/12': { box: 9, index: 12, state: 'identified', name: 'Great Ball', photo: '/captures/9/012.jpg' },
  /* POOLED, AND IT MUST NEVER APPEAR — the assertion the pooled ruling asks this file for
   * by name ("asserted in app/tests/fulfillment.spec.ts rather than left to prose"). A
   * `pokemon_code` card is a count, not a location: unsold, photographed, searchable on the
   * owner's screens — and never on this view, because there is nothing to walk to. It is
   * deliberately NOT in the unplaced count either: that count is a fault count whose
   * sentence ends "Ask for help", and a pooled card is working as designed. The name is
   * distinctive so a leak anywhere on this view is caught by one string. */
  '5/2': { box: 5, index: 2, state: 'identified', name: 'Trade Token', photo: '/captures/5/002.jpg', pooled: true },
}

/** The state of each card as the stub store holds it right now, keyed the way
 *  `store.master.position_key` keys them. Handed back by `stubServer` so a test can play the
 *  OTHER device — D13 puts two of them on one store with no session between, and every
 *  staleness bug on this screen is that fact arriving while a list is on screen. */
type Store = Record<string, string>

function inventoryBody(states: Store) {
  const rows: Record<string, unknown> = {}
  for (const [key, card] of Object.entries(CARDS)) {
    rows[key] = {
      box: card.box,
      index: card.index,
      photo: card.photo,
      set_hint: null,
      metadata_finish: null,
      captured_at: '2026-08-13T10:00:00+00:00',
      capture_id: null,
      name: card.name,
      number: '006',
      printed_total: '197',
      confidence: 'high',
      sku: '1234567',
      condition: 'Near Mint',
      state: states[key] ?? card.state,
      state_at: '2026-08-13T11:00:00+00:00',
      run: null,
      // A pooled row carries the block and no flat keys; a located row the flat keys; the
      // coerce-failure row neither — the three shapes `do_inventory` actually serves.
      ...(card.pooled === true
        ? { game: 'pokemon_code', place: pooledPlace(card) }
        : card.label === undefined
          ? {}
          : { label: card.label, section: 1, card: card.index }),
    }
  }
  return { version: 1, cards: rows }
}

/* THE STAND-IN PHOTO IS THE RIG'S OWN SHAPE, 9:16 PORTRAIT, AND THAT IS THE FIXTURE'S WHOLE JOB.
 *
 * The rig stores 2160x3840, and the Fulfiller draws the whole frame (`object-fit:
 * contain`) in a frame of that same shape, so the painted short edge is the element's
 * own and the ">= 320px" row measures a photograph. An earlier stand-in was 4:3 landscape,
 * drawn to make `cover` do real work; it made `contain` look like a 270px regression when it
 * was the fixture that was the wrong shape.
 *
 * SVG rather than a base64 PNG because a PNG has to be handed to `route.fulfill` as a Buffer,
 * and `app/tsconfig.json` declares `"types": ["vite/client"]` with no Node types. A string body
 * needs neither, and this one is legible in the diff besides. */
const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160">' +
  '<rect width="90" height="160" fill="#e6e7ea"/>' +
  '<rect x="6" y="10" width="78" height="120" fill="#52555b"/></svg>'

/** Sales the page recorded, in order, so a test can assert what the screen actually sent.
 *
 *  `undo` is the field `server/capture_server.py:do_mark_sold` reads: `{}` records a sale and
 *  `{"undo": true}` reverses one, on the same route in both directions. Recorded off the
 *  request body rather than off the method, because the method is `POST` either way and a
 *  test that read only the method would pass while the screen sold a card twice. */
type Wire = { method: string; url: string; undo: boolean; number?: string }

/** One answer from the mark-sold route. */
type Sold = { status: number; body: unknown }

/** How the stub answers a mark-sold, given the direction, the position and the store as it
 *  stands. Overridable per test so a refusal is one line rather than an `unroute` dance. */
type SoldAnswer = (undo: boolean, key: string, states: Store) => Sold

/** How the stub answers an order pull, given the direction and the store. `null` is the success every pull has had. */
type PullAnswer = (undo: boolean, key: string, states: Store, number: string) => Sold | null

/* The default answer is a MODEL of `do_mark_sold` rather than a fixed 200, and the difference
 * matters now that the view re-reads the cards after every sale. A stub that always answered
 * 200 and never moved its own store would hand the re-read a card it had just sold, so the
 * screen would put it straight back on his list — the test would then be measuring a
 * contradiction the real server cannot produce. Both refusals below are the two-device case
 * (D13) and are reached by a test setting a state, not by stubbing a status code. */
const soldModel: SoldAnswer = (undo, key, states) => {
  const was = states[key]
  if (!undo && was === 'sold') {
    return {
      status: 409,
      body: {
        error: {
          code: 'already_sold',
          message: `Box ${key} is already sold. Send {"undo": true} to reverse that sale.`,
        },
      },
    }
  }
  if (undo && was !== 'sold') {
    return {
      status: 409,
      body: {
        error: {
          code: 'not_sold',
          message: `Box ${key} is ${was ?? 'missing'}, not sold, so there is no sale to reverse.`,
        },
      },
    }
  }
  /* `restores_to` is what an undo of THIS call would put back — null on a reversal, because
   * there is then nothing left to reverse.
   *
   * `identified` AND NOT `live`, WHICH IS WHAT THIS LINE SAID. D7's 2026-08-23 amendment took
   * `pushed`, `staged` and `live` off the card and made them quantities against the SKU, so
   * `store/master.py:check_state` refuses all three and `history.jsonl` cannot record one as
   * the state a sale came out of. A fixture answering with a word the store will not accept
   * teaches every test built on it a vocabulary the server no longer speaks. */
  return {
    status: 200,
    body: { position: key, undone: undo, restores_to: undo ? null : 'identified' },
  }
}

/** A refusal in the server's own shape, for the cases no state can produce. */
function refuses(code: string, message: string): Sold {
  return { status: 409, body: { error: { code, message } } }
}

/** A store another job holds, as the server's dispatcher answers a lock timeout: a 503, never a 4xx refusal. */
function busy(): Sold {
  const message =
    'The inventory is being used by another job, most likely an identify or a send that is still running. ' +
    'Wait for it to finish, then try again.'
  return { status: 503, body: { error: { code: 'store_busy', message } } }
}

/** A failure the server answers with a 5xx, in its own shape. The write may still have committed. */
function fails(code: string, message: string): Sold {
  return { status: 500, body: { error: { code, message } } }
}

/* `GET /search?q=` AS `do_search` ANSWERS IT: one group per card, every copy of it inside,
 * each copy carrying its own `Place`.
 *
 * MODELLED RATHER THAN CANNED, for the same reason `soldModel` above is. The screen filters
 * the answer against sales it has just made, and a fixed body would let a test pass while the
 * screen re-offered a card the stub's own store says is sold. This reads `states`, so the
 * search and the inventory cannot disagree about a card inside one test.
 *
 * A CARD WITH NO POSITION IS NOT IN A SEARCH RESULT. `do_inventory` leaves a row undecorated
 * when its box or index will not coerce, and a `Place` is exactly what that row does not have
 * — so `9/12` is in the inventory fixture, counted on the list screen, and absent here. That
 * is the server's shape and not a convenience: the whole of what a search result does is say
 * where a card is.
 *
 * Matched on a lower-cased substring of the name, which is `_matches`'s own rule for the name
 * field. The other three things that route searches on — number, SKU and set hint — are the
 * server's business and not this view's; nothing on his screen offers him a way to type one.
 */
function searchAnswer(q: string, states: Store, soldHere = 0) {
  const text = q.trim().toLowerCase()

  const byName = new Map<string, FixtureCard[]>()
  for (const card of Object.values(CARDS)) {
    // A pooled card IS in a search result — the server serves it whole, because the
    // owner's screens search and count it — and the view under test is what must filter
    // it. Only the coerce-failure row (no label, not pooled) is absent server-side.
    if ((card.label === undefined && card.pooled !== true) || card.name === null) continue
    if (!card.name.toLowerCase().includes(text)) continue
    byName.set(card.name, [...(byName.get(card.name) ?? []), card])
  }

  const groups = [...byName.entries()].map(([name, held], at) => {
    const copies = [...held]
      // Box-walk order inside a group as well. Two copies arriving in fixture order would let
      // an assertion about which copy is first pass for the wrong reason.
      .sort((a, b) => a.box - b.box || a.index - b.index)
      .map((card) => {
        const key = `${card.box}/${card.index}`
        return {
          key,
          state: states[key] ?? card.state,
          state_at: '2026-08-13T11:00:00+00:00',
          has_photo: card.photo !== null,
          place:
            card.pooled === true
              ? pooledPlace(card)
              : {
                  located: true,
                  label: card.label,
                  box: card.box,
                  index: card.index,
                  section: 1,
                  card: card.index,
                  box_name: null,
                  section_start: 1,
                  section_end: 25,
                  box_total: 25,
                  fraction: card.index / 25,
                },
        }
      })

    // D7: on hand is a count of UNSOLD positions, and never `copies.length` — the sold ones
    // ride along so nothing silently drops a card.
    const onHand = copies.filter((copy) => copy.state !== 'sold').length
    return {
      sku: String(1234560 + at),
      names: [name],
      number: '006',
      printed_total: '197',
      set_hint: null,
      condition: 'Near Mint',
      listed: { pushed: 0, staged: 0, live: onHand },
      // D115: the stages and the counter travel apart, the way the wire sends them. Zero here
      // keeps every existing case drawing exactly what it drew; the case at the end of this
      // file overrides it.
      sold_here: soldHere,
      live_as_of: null,
      on_hand: onHand,
      /* D7's `min(cap, on hand)`, mirroring `capture_server.py`. Derived from `onHand` above so
         the fixture cannot promise a denominator its own copy count contradicts. */
      listable: Math.min(4, onHand),
      copies,
    }
  })

  return { query: q, groups }
}

function unplace(answer: ReturnType<typeof searchAnswer>, key: string | undefined) {
  const groups = answer.groups.map((group) => ({
    ...group,
    copies: group.copies.map((copy) => (copy.key === key ? { ...copy, has_photo: false, place: null } : copy)),
  }))
  return { ...answer, groups }
}

/* The copy of a box that the server could not count, as `_copy_row` sends it: `_Places` answers a place block with no
 * label and no box total, and the photograph is still on disk. */
function uncount(answer: ReturnType<typeof unplace>, key: string | undefined) {
  const groups = answer.groups.map((group) => ({
    ...group,
    copies: group.copies.map((copy) =>
      copy.key === key
        ? { ...copy, place: { ...copy.place, label: null, section: null, card: null, section_start: null, section_end: null, box_total: 0, fraction: null } }
        : copy,
    ),
  }))
  return { ...answer, groups }
}

/* How the stubbed server behaves, read at request time so a test can change its mind.
 *
 * MUTABLE RATHER THAN A COUNT OF READS, and that is not a style choice: `main.tsx` mounts
 * under StrictMode, which double-invokes every effect in dev, so the view reads the inventory
 * twice on one mount and discards the first answer through its own `livePage` flag. A stub
 * that refused "the first read" therefore refused the answer nobody was listening to and the
 * screen rendered as though nothing had gone wrong — measured, before this was written. A
 * flag the test flips is indifferent to how many times React asks. */
type Mood = {
  fail?: boolean
  slow?: boolean
  /** Nothing is for sale, which is a screen with its own copy and no controls. */
  empty?: boolean
  /** Every photo 404s, which is the other screen the card panel can be. */
  noPhoto?: boolean
  sold?: SoldAnswer
  /** A sold write held in flight. The stub records the call at once, then waits on the promise before it answers, so a case
   *  can press on the screen while that write is out (D329). Null for a write that is not held. */
  holdSold?: (undo: boolean, key: string) => Promise<void> | null
  /** An order sale's answer waits for this, when it gives a promise. */
  holdPull?: () => Promise<void> | null
  /** An order undo's answer waits for this, when it gives a promise. */
  holdPullUndo?: () => Promise<void> | null
  /** The order pull's answer when it refuses or fails. Unset, every pull succeeds as it always has. */
  pull?: PullAnswer
  /** `GET /orders` is held until this settles: the orders are unread. */
  ordersHeld?: Promise<void>
  /** `GET /inventory` is held until this settles. */
  holdList?: Promise<void>
  /** The named orders read answers 500: the orders read failed. */
  ordersFail?: 'orders' | 'walk plan'
  /** The wire's length when each `GET /inventory` was answered. A read the screen sends after a write sees a longer
   *  wire than the write did, so counting the reads past a write's wire index is counting the re-read after it. */
  listReads?: number[]
  /** How many times `GET /inventory` has been answered. The instrument for "the list is read
   *  again", which is the only defence a client has against the other device. */
  reads?: number
  /** `GET /search` refuses. Its own flag rather than `fail`, because the two failures land on
   *  two different parts of one screen: the cards can load while the search does not, and the
   *  list he already has must survive that. */
  searchFail?: boolean
  /** The one copy, by key, that `GET /search` sends with `place: null` and no photo, as `_copy_row` does for a place that
   *  will not render. */
  unplaced?: string
  /** The one copy, by key, that `GET /search` sends with its photo and a place that names nothing (`uncount`). */
  uncounted?: string
  /** A request for the whole photo file (no `width`) 404s, and each one is counted in `refusedPhotos`. */
  noWholePhoto?: boolean
  refusedPhotos?: number
  /** Copies sold HERE since the store's last reading of `live` (D115). The instrument for the
   *  one sentence this view gained: his count is the estimate, so it moves the moment a copy
   *  is pulled, and the sentence is what says why. */
  soldHere?: number
  /** THE LEDGER, WHICH THIS VIEW NOW READS BESIDE THE CARDS. `GET /orders` names what is open;
   *  `resolution` on this fixture is field-for-field what `do_orders` answers, but as of
   *  2026-09-16 it is never what draws a card here (`OrdersPayload.resolution.orders[].lines[]
   *  .picks` is always `[]` on the wire, and `Fulfillment.tsx` never reads it) — `plan`, below,
   *  is the real source, over `POST /orders/walk-plan`. It defaults to a ledger with nothing
   *  open — the world every case below was written in, where the boxes ARE the walk — so a
   *  case that wants an order says so. Stubbed rather than left to fall through: an unrouted
   *  `/orders` reaches the real capture server, and this file would then be measuring the
   *  owner's real open orders. */
  orders?: unknown
  /** THE REAL PICKS, `plan` being `WalkPlan`-shaped over `POST /orders/walk-plan` (D212/D93,
   *  the owner's own ruling — see `Fulfillment.tsx`'s file header). Every open order named in
   *  `orders` above should have a matching take here, or the screen draws an order with
   *  nothing under it, which is the S1 defect this file exists to catch (UX-001). Defaults to
   *  an empty plan, matching `orders` defaulting to none open. */
  plan?: unknown
}

/** THE ONE OPEN ORDER, waiting for the copy the fixture holds at 3/7.
 *
 *  Field for field the shape `do_orders` answers with. `resolution` here is realistic but
 *  UNREAD by the screen (see `Mood.orders`'s own comment); `ONE_OPEN_ORDER_PLAN`, below, is
 *  what the screen actually draws from. */
const ORDER_NUMBER = 'A2FFC195-0000F4-006AC'
const ORDER_SKU = '9191486'
const ORDER_KEY = `TCGplayer:${ORDER_NUMBER}`

const ORDER_LINE = {
  sku: ORDER_SKU,
  quantity: 1,
  name: 'Charizard ex',
  number: '006',
  printing: 'Normal',
  condition: 'Near Mint',
  rarity: 'Rare',
  unit_price: '1.24',
  kind: 'single',
}

const ORDER_BUYER = 'Maria Lopez'

const ONE_OPEN_ORDER = {
  summary: '1 order',
  orders: [
    {
      key: ORDER_KEY,
      source: 'TCGplayer',
      number: ORDER_NUMBER,
      buyer: ORDER_BUYER,
      placed_at: '2026-08-29T10:00:00+00:00',
      status: 'Ready to ship',
      first_seen: '2026-08-30T09:00:00+00:00',
      changed_at: null,
      wanted: 1,
      recorded: 0,
      open: true,
      lines: [ORDER_LINE],
      progress: [
        { sku: ORDER_SKU, wanted: 1, recorded: 0, outstanding: 1, over: 0, copies: [], at: null },
      ],
    },
  ],
  resolution: {
    orders: [
      {
        key: ORDER_KEY,
        number: ORDER_NUMBER,
        complete: false,
        outstanding: 1,
        lines: [
          {
            order: ORDER_NUMBER,
            order_key: ORDER_KEY,
            sku: ORDER_SKU,
            reason: 'resolved',
            wanted: 1,
            fulfilled: 1,
            outstanding: 0,
            on_hand: 1,
            sold: 0,
            retired: 0,
            pooled: 0,
            line: ORDER_LINE,
            // THE REAL SHAPE SINCE 2026-09-16: `GET /orders` answers no picks at all, on
            // ANY server — `do_orders`'s own docstring, `OrdersPayload`'s own comment. A
            // fixture that sent `[ORDER_PICK]` here was exercising a read this screen no
            // longer makes, which is why the old walk-based tests passed against a bug the
            // real server has had for a week: they proved the mock, not the app.
            picks: [],
          },
        ],
      },
    ],
    counts: {
      resolved: 1,
      short: 0,
      no_copies_on_hand: 0,
      sku_unknown: 0,
      sku_unseen: 0,
      not_a_single: 0,
    },
  },
}

/** The same order, plus a second line the boxes cannot fill at all (no picks) — the
 *  `group.elsewhere` count fulfiller.md's finding 5 named as "a dead end". */
const ELSEWHERE_SKU = '9191487'
const ORDER_WITH_ELSEWHERE = {
  ...ONE_OPEN_ORDER,
  orders: [
    {
      ...ONE_OPEN_ORDER.orders[0]!,
      lines: [ORDER_LINE, { ...ORDER_LINE, sku: ELSEWHERE_SKU, quantity: 8 }],
      progress: [
        ...ONE_OPEN_ORDER.orders[0]!.progress,
        { sku: ELSEWHERE_SKU, wanted: 8, recorded: 0, outstanding: 8, over: 0, copies: [], at: null },
      ],
    },
  ],
  resolution: {
    ...ONE_OPEN_ORDER.resolution,
    orders: [
      {
        ...ONE_OPEN_ORDER.resolution.orders[0]!,
        lines: [
          ...ONE_OPEN_ORDER.resolution.orders[0]!.lines,
          {
            order: ORDER_NUMBER,
            order_key: ORDER_KEY,
            sku: ELSEWHERE_SKU,
            reason: 'no_copies_on_hand',
            wanted: 8,
            fulfilled: 0,
            outstanding: 8,
            on_hand: 0,
            sold: 0,
            retired: 0,
            pooled: 0,
            line: { ...ORDER_LINE, sku: ELSEWHERE_SKU, quantity: 8 },
            picks: [],
          },
        ],
      },
    ],
  },
}

/** A ledger with nothing open. Field for field the shape `do_orders` answers with. */
const NO_ORDERS = {
  summary: 'No open orders',
  orders: [],
  resolution: {
    orders: [],
    counts: {
      resolved: 0,
      short: 0,
      no_copies_on_hand: 0,
      sku_unknown: 0,
      sku_unseen: 0,
      not_a_single: 0,
    },
  },
}

/** `POST /orders/walk-plan`'s own empty answer — no keys asked, nothing to plan. The screen
 *  never sends this request with no order open (`Fulfillment.tsx`'s own effect skips the
 *  call), so this is only ever the stub's DEFAULT for a case that sets `orders` without `plan`
 *  and has no order that owes anything, and for `NO_ORDERS`. */
const EMPTY_PLAN = {
  cost: 'sections',
  stops: [],
  shortfall: [],
  counts: { stops: 0, boxes: 0, copies: 0, sections_considered: 0, sections_candidate: 0, exact: true, solve_ms: 0 },
}

/** The real place `ONE_OPEN_ORDER`'s SKU resolves to — the box and index the store holds it
 *  at, the only fixture that carries it now that `GET /orders`'s own `picks` are `[]`. */
const ORDER_COPY_PLACE = {
  label: 'Box 3, Section 1, Card 7',
  located: true,
  box: 3,
  index: 7,
  slot: 7,
  section: 1,
  card: 7,
  box_name: null,
  section_start: 1,
  section_end: 25,
  box_total: 25,
  fraction: 0.28,
  neighbors: null,
  section_gaps: 0,
}

/** One `WalkPlanCopy` — `_walk_plan_copy`'s own shape, field for field: `_copy_row` plus
 *  `here`. NO PRESELECTION READS THIS SHAPE AS SPECIAL: `here` says whether the solver would
 *  reach it from the stop it is filed under, never whether it is offered — the screen offers
 *  every copy in the list the same way (D212, D93). */
const ORDER_WALK_COPY = {
  key: '3/7',
  state: 'identified',
  has_photo: true,
  capture_id: 'cap-charizard',
  cid: null,
  place: ORDER_COPY_PLACE,
  here: true,
}

/** One `WalkPlanTake` — the SKU `ONE_OPEN_ORDER` owes, one copy wide, one order owing it. */
const ORDER_TAKE = {
  sku: ORDER_SKU,
  name: 'Charizard ex',
  number_display: '006',
  set: null,
  rarity: null,
  condition: 'Near Mint',
  wanted: 1,
  for: [{ key: ORDER_KEY, number: ORDER_NUMBER, buyer: ORDER_BUYER }],
  copies: [ORDER_WALK_COPY],
  listed: { pushed: 0, staged: 0, live: 0 },
  sold_here: 0,
  live_as_of: null,
}

/** `ONE_OPEN_ORDER`'s own plan — one stop, one take, one copy, fully fillable. */
const ONE_OPEN_ORDER_PLAN = {
  cost: 'sections',
  stops: [
    {
      key: 'box/3/section/1',
      box: 3,
      box_name: null,
      section: 1,
      section_name: null,
      pooled: false,
      game: null,
      game_display: null,
      order: 1,
      span: { start: 1, end: 25 },
      box_total: 25,
      takes: [ORDER_TAKE],
    },
  ],
  shortfall: [],
  counts: { stops: 1, boxes: 1, copies: 1, sections_considered: 1, sections_candidate: 1, exact: true, solve_ms: 1 },
}

/** `ORDER_WITH_ELSEWHERE`'s own plan — the same fillable take, plus a SKU the store holds
 *  none of at all: `on_hand: 0`, so it is `shortfall` and never a stop (`pipeline/walkplan.py:
 *  plan`'s own doc comment — demand is capped at availability before the solve). This is the
 *  shape UX-001's own direction asks for: "if the screen cannot place a copy, it says how
 *  many" — never a card drawn with nothing under it. */
const ORDER_WITH_ELSEWHERE_PLAN = {
  ...ONE_OPEN_ORDER_PLAN,
  shortfall: [
    {
      sku: ELSEWHERE_SKU,
      name: 'Charizard ex',
      wanted: 8,
      on_hand: 0,
      short: 8,
      for: [{ key: ORDER_KEY, number: ORDER_NUMBER, buyer: ORDER_BUYER }],
    },
  ],
}

/** THE OWNER'S OWN CASE, VERBATIM (2026-09-23 ruling): "if an order has 2 of card X but I
 *  have 14 in inventory, I shouldn't just see 2 cards that are preselected — I should be told
 *  I need to pick 2, and here's where all the copies are." One SKU, wanted 2, THREE copies on
 *  hand in three different places — the fixture the ruling itself describes, at a size a test
 *  can hold. */
const MULTI_ORDER_NUMBER = 'M-PICK-2'
const MULTI_ORDER_KEY = `TCGplayer:${MULTI_ORDER_NUMBER}`
const MULTI_SKU = '9199001'

function multiCopy(key: string, box: number, section: number, card: number, sectionEnd: number): {
  key: string
  state: string
  has_photo: boolean
  capture_id: string
  cid: null
  place: Record<string, unknown>
  here: boolean
} {
  return {
    key,
    state: 'identified',
    has_photo: true,
    capture_id: `cap-${key.replace('/', '-')}`,
    cid: null,
    place: {
      label: `Box ${box}, Section ${section}, Card ${card}`,
      located: true,
      box,
      index: card,
      slot: card,
      section,
      card,
      box_name: null,
      section_start: 1,
      section_end: sectionEnd,
      box_total: sectionEnd,
      fraction: 0.4,
      neighbors: null,
      section_gaps: 0,
    },
    here: box === 1,
  }
}

const MULTI_COPIES = [
  multiCopy('1/5', 1, 1, 5, 20),
  multiCopy('2/9', 2, 1, 9, 15),
  multiCopy('4/2', 4, 2, 2, 10),
]

const MULTI_ORDER = {
  summary: '1 order',
  orders: [
    {
      key: MULTI_ORDER_KEY,
      source: 'TCGplayer',
      number: MULTI_ORDER_NUMBER,
      buyer: 'Priya Nair',
      placed_at: '2026-09-20T10:00:00+00:00',
      status: 'Ready to ship',
      first_seen: '2026-09-21T09:00:00+00:00',
      changed_at: null,
      wanted: 2,
      recorded: 0,
      open: true,
      lines: [{ ...ORDER_LINE, sku: MULTI_SKU, quantity: 2, name: 'Promising Future' }],
      progress: [
        { sku: MULTI_SKU, wanted: 2, recorded: 0, outstanding: 2, over: 0, copies: [], at: null },
      ],
    },
  ],
  resolution: { orders: [], counts: { resolved: 0, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 } },
}

const MULTI_PLAN = {
  cost: 'sections',
  stops: [
    {
      key: 'box/1/section/1',
      box: 1,
      box_name: null,
      section: 1,
      section_name: null,
      pooled: false,
      game: null,
      game_display: null,
      order: 1,
      span: { start: 1, end: 20 },
      box_total: 20,
      takes: [
        {
          sku: MULTI_SKU,
          name: 'Promising Future',
          number_display: '115/298',
          set: 'Riftbound',
          rarity: null,
          condition: 'Near Mint',
          wanted: 2,
          for: [{ key: MULTI_ORDER_KEY, number: MULTI_ORDER_NUMBER, buyer: 'Priya Nair' }],
          copies: MULTI_COPIES,
          listed: { pushed: 0, staged: 0, live: 0 },
          sold_here: 0,
          live_as_of: null,
        },
      ],
    },
  ],
  shortfall: [],
  counts: { stops: 1, boxes: 1, copies: 2, sections_considered: 1, sections_candidate: 1, exact: true, solve_ms: 1 },
}

async function stubServer(page: Page, wire: Wire[], mood: Mood = {}): Promise<Store> {
  const states: Store = {}
  for (const [key, card] of Object.entries(CARDS)) {
    // `sold` is what empties the list, not `captured`. Under D7 as amended a captured card is
    // sellable — it is a real card at a real position — so the old spelling of "empty" now
    // fills the screen instead of clearing it.
    states[key] = mood.empty === true ? 'sold' : card.state
  }

  // The sold route first: nothing else may answer it, and a stub that quietly 404s would make
  // every mark-sold test measure the failure path while reading like the happy one.
  await page.route(/\/inventory\/\d+\/\d+\/sold$/, async (route) => {
    const request = route.request()
    const sent: unknown = request.postDataJSON()
    const undo = (sent as { undo?: unknown } | null)?.undo === true
    const found = /\/inventory\/(\d+)\/(\d+)\/sold$/.exec(new URL(request.url()).pathname)
    const key = found === null ? '' : `${found[1] ?? ''}/${found[2] ?? ''}`
    wire.push({ method: request.method(), url: request.url(), undo })

    const held = mood.holdSold?.(undo, key) ?? null
    if (held !== null) await held
    const answer = (mood.sold ?? soldModel)(undo, key, states)
    // A sale the stub accepted is a sale the next GET /inventory has to show. This is the
    // store the other device would be looking at.
    // Back to `identified`, the state it was sold out of — see `soldModel` for why not `live`.
    if (answer.status < 400 && key !== '') states[key] = undo ? 'identified' : 'sold'
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body),
    })
  })

  /* `POST /orders/pull` — a card an owed take names is sold THROUGH the order (`claim`,
     `Fulfillment.tsx`), never through `/inventory/<box>/<index>/sold` above. One target at a
     time is all this screen ever sends (D93: one press per copy), so the stub answers for
     the first and only one, field for field what a real pull returns on success. */
  await page.route(/\/orders\/pull$/, async (route) => {
    const request = route.request()
    const sent = request.postDataJSON() as {
      undo?: unknown
      number?: string
      targets?: { box: number; index: number; cid: string }[]
    } | null
    const undo = sent?.undo === true
    const target = sent?.targets?.[0]
    const key = target === undefined ? '' : `${target.box}/${target.index}`
    wire.push({ method: request.method(), url: request.url(), undo, number: sent?.number })
    const held = (undo ? mood.holdPullUndo?.() : mood.holdPull?.()) ?? null
    if (held !== null) await held
    const refused = mood.pull?.(undo, key, states, sent?.number ?? '') ?? null
    if (refused !== null) {
      await route.fulfill({ status: refused.status, contentType: 'application/json', body: JSON.stringify(refused.body) })
      return
    }
    if (key !== '') states[key] = undo ? 'identified' : 'sold'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        undone: undo,
        order_key: ORDER_KEY,
        sku: ORDER_SKU,
        newly: undo ? 0 : 1,
        recorded: undo ? 0 : 1,
        outstanding: undo ? 1 : 0,
        places: target === undefined ? [] : [ORDER_COPY_PLACE],
        sales:
          target === undefined
            ? []
            : [{ position: key, undone: undo, restores_to: undo ? null : 'identified', order_released: null }],
      }),
    })
  })

  /* Before `/inventory`, because a regex that reaches this URL first would swallow it. The
   * search route is the only one in this server with a query string, which is what makes it
   * safe to match on `?` at all. */
  await page.route(/\/search\?/, async (route) => {
    if (mood.searchFail === true) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        // The server's register again, and again none of it may reach him. Two banned words
        // and a filename, which is what makes it the right fixture for this path.
        body: JSON.stringify({
          error: {
            code: 'store_unreadable',
            message: 'inventory.json will not parse; the staged import may be mid-sync.',
          },
        }),
      })
      return
    }
    const asked = new URL(route.request().url()).searchParams.get('q') ?? ''
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(uncount(unplace(searchAnswer(asked, states, mood.soldHere ?? 0), mood.unplaced), mood.uncounted)),
    })
  })

  /* Before `/inventory`, and its own route: `/orders` is read on the same trigger the cards
     are, so a sale re-reads both. */
  const unreadable = JSON.stringify({ error: { code: 'orders_unavailable', message: 'The orders could not be read.' } })
  await page.route(/\/orders$/, async (route) => {
    if (mood.ordersHeld !== undefined) await mood.ordersHeld
    if (mood.ordersFail === 'orders') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: unreadable })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mood.orders ?? NO_ORDERS),
    })
  })

  /* The second tier `GET /orders` names in its own comment (S1, UX-001): the screen's real
     picks. `POST` because a key is `source:number` and a number may legally carry a colon —
     the same reason the real route takes a body rather than a query string. */
  await page.route(/\/orders\/walk-plan$/, async (route) => {
    if (mood.ordersFail === 'walk plan') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: unreadable })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mood.plan ?? EMPTY_PLAN),
    })
  })

  await page.route(/\/inventory$/, async (route) => {
    mood.reads = (mood.reads ?? 0) + 1
    mood.listReads = [...(mood.listReads ?? []), wire.length]
    if (mood.holdList !== undefined) await mood.holdList
    // Long enough to read the screen and short enough not to be the test's runtime. The
    // loading state is the one screen here that nothing else can hold still.
    if (mood.slow === true) await new Promise((done) => setTimeout(done, 1200)) // keep: stubbed answer held 1200 ms on purpose, a latency fixture
    if (mood.fail === true) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        // The server's own register again, and again none of it may reach him: this one is
        // three banned words in one sentence, which is what makes it the right fixture.
        body: JSON.stringify({
          error: {
            code: 'store_unreadable',
            message: 'inventory.json will not parse; the staged import may be mid-sync.',
          },
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(inventoryBody(states)),
    })
  })

  /* D192: `getInventoryBox` reads one box, `GET /inventory/<box>`, which is not the whole-store
   * read above. It answers from the same store narrowed to the box, so a screen that reads by
   * box sees the same cards. A non-GET on this path is a box write, not this read, and goes to
   * the network rather than being answered with an inventory. */
  await page.route(/\/inventory\/\d+$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const box = Number(/\/inventory\/(\d+)$/.exec(new URL(route.request().url()).pathname)?.[1])
    const whole = inventoryBody(states) as { version: number; cards: Record<string, { box: number }> }
    const cards = Object.fromEntries(Object.entries(whole.cards).filter(([, row]) => row.box === box))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: whole.version, cards }),
    })
  })

  await page.route(/\/photo\/(\d+\/\d+|by-card\/[0-9a-f]+)(\?.*)?$/, async (route) => {
    const whole = mood.noWholePhoto === true && !new URL(route.request().url()).searchParams.has('width')
    if (whole) mood.refusedPhotos = (mood.refusedPhotos ?? 0) + 1
    if (mood.noPhoto === true || whole) {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'photo_not_found', message: 'No photo for that position.' },
        }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG })
  })

  return states
}

// ------------------------------------------------------------------ reading the rendered page

type Rgb = { r: number; g: number; b: number; a: number }

/* Parsed with one regex and no `split(',')`. eslint bans that call across this app — v1 bug 2,
 * naive CSV parsing — which used to need a named exemption in `app/eslint.config.js` for the
 * old `pull-confirm.spec.ts`'s own `split(',')` version of this parser, before this fold.
 * A regex needs no exemption, which is the better shape for a rule whose whole point is that
 * nobody should have to decide when it does not apply — the exemption block is deleted, per
 * its own instruction, now that the spec it named has stopped splitting colours. */
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/

function parseRgb(value: string): Rgb | null {
  const match = RGB.exec(value.trim())
  if (match === null) return null
  const [, r, g, b, a] = match
  if (r === undefined || g === undefined || b === undefined) return null
  return { r: Number(r), g: Number(g), b: Number(b), a: a === undefined ? 1 : Number(a) }
}

/** WCAG 2.1 relative luminance. */
function luminance({ r, g, b }: Rgb): number {
  const channel = (raw: number) => {
    const c = raw / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrastRatio(one: Rgb, two: Rgb): number {
  const a = luminance(one)
  const b = luminance(two)
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

/** One run of text on screen, with everything needed to judge it and to find it again. */
type Run = { text: string; where: string; size: number; color: string; ground: string }

/* Every text node the view renders, with the computed style of the element that carries it.
 *
 * A TreeWalker over text nodes rather than a list of selectors, because the constraint says
 * "every text node in the view" and a selector list only ever covers the elements somebody
 * remembered. A future contributor's new `<span>` is caught by this and would be invisible to
 * the other shape.
 *
 * `checkVisibility` rather than a display/visibility comparison: an element inside a hidden
 * subtree computes its own `display` as whatever it was given, so the naive check reports a
 * hidden node as visible. Hidden text is excluded because it is not in the view — that is the
 * same call the nav rule in Fulfillment.css relies on, and the destructive-route test below
 * is where it is made honest.
 *
 * `checkVisibility()` alone still says yes to the kit's own `.bn-sr` (`kit.css`): visible per
 * `display`/`visibility`, clipped to a 1x1 box on purpose (the accessible name an icon-only
 * `Button` gives a screen reader, its `iconOnly` prop). The "?" sheet's own Close button is
 * NOT this case since round 2 (D288): the Fulfiller reads words there, per spec
 * rule 1, so its Close is a plain worded `Button` and draws no `.bn-sr` at all.
 * `checkVisibility()` has no option for `clip`, so the box itself is read: on-screen text is
 * never 1px in both directions.
 *
 * The ground is resolved by walking up to the first opaque background, which is what the eye
 * does: `.pull-confirm-label` is white on nothing, sitting on a button filled with --accent.
 */
async function runsIn(view: Locator): Promise<Run[]> {
  return view.evaluate((root) => {
    /* `checkVisibility()` alone, not the box: see the comment above this function. KNOWN GAP,
     * not this screen's shape: a 0x0 wrapper with `overflow: visible` holding text that
     * paints outside its own box is read as unpainted here too — the box checked is the
     * TEXT'S OWN PARENT, never where its content actually renders. */
    const painted = (element: Element): boolean => {
      if (!element.checkVisibility()) return false
      const box = element.getBoundingClientRect()
      return box.width > 1 && box.height > 1
    }
    /* THE GROUND, COMPOSITED RATHER THAN THE FIRST COLOUR FOUND.
     *
     * A translucent layer is a real ground — what the eye reads is it painted over whatever is
     * behind it — and this view has one that is only ever translucent for 120ms: a disclosure
     * head with a hover transition from nothing to a surface color. Read at the wrong instant,
     * the first-color-found form returned `rgba(247, 248, 250, 0.96)` and the opacity guard
     * below failed on a screen that is fine, intermittently, under load. Compositing answers
     * the same color once the transition lands and the right one while it is running.
     *
     * THE GUARD IS UNTOUCHED: the walk still ends at a fully transparent answer when NOTHING
     * behind the text is opaque, which is what a stylesheet that did not load looks like, and
     * `noThinContrast` still refuses to measure that. */
    const READ = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/
    const groundOf = (start: Element): string => {
      // Front to back: each layer is painted over the one after it.
      const layers: { r: number; g: number; b: number; a: number }[] = []
      let node: Element | null = start
      while (node !== null) {
        const found = READ.exec(window.getComputedStyle(node).backgroundColor.trim())
        if (found !== null) {
          const a = found[4] === undefined ? 1 : Number(found[4])
          if (a > 0) {
            layers.push({ r: Number(found[1]), g: Number(found[2]), b: Number(found[3]), a })
            if (a === 1) {
              // Composite back to front onto the opaque layer we just reached.
              let out = layers[layers.length - 1]!
              for (let at = layers.length - 2; at >= 0; at -= 1) {
                const over = layers[at]!
                out = {
                  r: over.r * over.a + out.r * (1 - over.a),
                  g: over.g * over.a + out.g * (1 - over.a),
                  b: over.b * over.a + out.b * (1 - over.a),
                  a: 1,
                }
              }
              return `rgb(${Math.round(out.r)}, ${Math.round(out.g)}, ${Math.round(out.b)})`
            }
          }
        }
        node = node.parentElement
      }
      // The page ground itself is painted on <body>; reaching past it means the walk found
      // nothing opaque at all, which is a stylesheet that did not load.
      return 'rgba(0, 0, 0, 0)'
    }

    const describe = (element: Element): string => {
      const classes = element.getAttribute('class')
      return `${element.tagName.toLowerCase()}${classes === null ? '' : `.${classes}`}`
    }

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const out: Run[] = []
    let node = walker.nextNode()
    while (node !== null) {
      const text = (node.textContent ?? '').trim()
      const parent = node.parentElement
      if (text !== '' && parent !== null && painted(parent)) {
        const style = window.getComputedStyle(parent)
        out.push({
          text,
          where: describe(parent),
          size: Number.parseFloat(style.fontSize),
          color: style.color,
          ground: groundOf(parent),
        })
      }
      node = walker.nextNode()
    }
    return out
  })
}

/** Every visible thing on the whole page that can be pressed, with its box. Page-wide and not
 *  view-wide on purpose: a control outside this view is still under his thumb.
 *
 *  The label carries the accessible name as well as the visible text, because the receipts
 *  put the position in an `aria-label` — and the destructive-wording check below reads these
 *  labels, so a control whose only name is an attribute must not be invisible to it. */
async function targets(page: Page): Promise<{ where: string; box: DOMRect; floating: boolean; covered: boolean }[]> {
  return page.evaluate(() => {
    /* WHICH LAYER THE CONTROL IS ON. A receipt sheet is `position: fixed` over the page and
       takes every tap inside its own footprint, so a row it happens to be covering is not the
       Undo's NEIGHBOUR — it is behind it, and the 12px rule is about two things a thumb can
       land between. Recorded here rather than decided here: `fatTargets` is where it is used,
       and every size check below still runs on every control whichever layer it is on. */
    const onAnOverlay = (start: Element): boolean => {
      let node: Element | null = start
      while (node !== null) {
        if (window.getComputedStyle(node).position === 'fixed') return true
        node = node.parentElement
      }
      return false
    }
    /* WHETHER A HAND CAN REACH THE CONTROL. A sticky bar that scrolls over a control covers it, and a
       covered control cannot be pressed, so two controls with a gap between them are not a mis-tap
       pair when one of them is under something opaque. The centre of the box is hit-tested. A
       centre outside the viewport is not judged here, because it is not on screen to hit. */
    /* A control is COVERED only when the thing on top of it is a fixed or sticky layer (the count bar, or a
       sheet). Two plain controls that overlap are not covered: the gap check must still see them. */
    const coveredByLayer = (element: Element, box: DOMRect): boolean => {
      const cx = box.x + box.width / 2
      const cy = box.y + box.height / 2
      if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) return false
      const hit = document.elementFromPoint(cx, cy)
      if (hit === null || hit === element || element.contains(hit)) return false
      let node: Element | null = hit
      while (node !== null) {
        const position = window.getComputedStyle(node).position
        // A layer that contains the control itself is the control's own container, not something over it.
        if (node.contains(element)) return false
        if (position === 'fixed' || position === 'sticky') return true
        node = node.parentElement
      }
      return false
    }
    const out: { where: string; box: DOMRect; floating: boolean; covered: boolean }[] = []
    for (const element of document.querySelectorAll('button, a[href], input, select, textarea')) {
      if (!element.checkVisibility()) continue
      const classes = element.getAttribute('class')
      const named = element.getAttribute('aria-label')
      const text = `${(element.textContent ?? '').trim()} ${named ?? ''}`.trim()
      const box = element.getBoundingClientRect().toJSON() as DOMRect
      out.push({
        where: `${element.tagName.toLowerCase()}${classes === null ? '' : `.${classes}`}: ${text.slice(0, 120)}`,
        box,
        floating: onAnOverlay(element),
        covered: coveredByLayer(element, box),
      })
    }
    return out
  })
}

/** A rectangle in DOCUMENT coordinates. Playwright scrolls an element into view before
 *  clicking it, so two viewport-relative boxes taken either side of a click can be measured
 *  against different scroll positions — which would make the overlap test below quietly
 *  meaningless. */
type Box = { x: number; y: number; width: number; height: number }

async function boxOf(target: Locator): Promise<Box> {
  return target.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return {
      x: rect.x + window.scrollX,
      y: rect.y + window.scrollY,
      width: rect.width,
      height: rect.height,
    }
  })
}

function overlaps(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  )
}

/** The shortest distance between two rectangles. Zero when they overlap on both axes, which
 *  is what two abutting rows are and what the 12px rule is written against. */
function apart(a: DOMRect, b: DOMRect): number {
  const dx = Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width), 0)
  const dy = Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height), 0)
  return Math.max(dx, dy)
}

const view = (page: Page): Locator => page.locator(VIEW)

/** The photo AS PAINTED, not as laid out.
 *
 *  `boundingBox()` measures the element, and the element carries `aspect-ratio` and a width
 *  from the stylesheet — so it answers 360x503 whether the image decoded, decoded and was
 *  cropped to fill, or letterboxed inside its own box with ground showing either side. The
 *  constraints table says "card photo >= 320px on the short edge", and the thing that has to
 *  be 320px is the card he is looking at. So this resolves `object-fit` the way the browser
 *  does and returns the rectangle actually covered by image pixels, along with the natural
 *  short edge — zero when nothing decoded, which no layout box can tell you. */
async function paintedPhoto(
  page: Page,
  /* The card panel's photo by default, and the search result's when asked for. One function
   * rather than two, because the constraint is one row of the table and the arithmetic that
   * resolves `object-fit` is the part worth having in one place — the two elements are drawn
   * by different stylesheets and are held to the same 320px. */
  selector = '.fulfillment-photo',
): Promise<{ width: number; height: number; natural: number }> {
  return view(page)
    .locator(selector)
    .first()
    .evaluate((node) => {
      const img = node as HTMLImageElement
      const box = img.getBoundingClientRect()
      const wide = img.naturalWidth
      const tall = img.naturalHeight
      if (wide === 0 || tall === 0) return { width: 0, height: 0, natural: 0 }

      const fit = window.getComputedStyle(img).objectFit
      const natural = Math.min(wide, tall)
      let scale: number
      if (fit === 'cover') scale = Math.max(box.width / wide, box.height / tall)
      else if (fit === 'contain') scale = Math.min(box.width / wide, box.height / tall)
      else if (fit === 'scale-down') scale = Math.min(1, box.width / wide, box.height / tall)
      else if (fit === 'none') scale = 1
      // `fill` stretches to the box, so the painted area is the box.
      else return { width: box.width, height: box.height, natural }

      // Default `object-position` is 50% 50%, so what survives on each axis is whichever is
      // smaller: the scaled image, or the box that clips it.
      return {
        width: Math.min(wide * scale, box.width),
        height: Math.min(tall * scale, box.height),
        natural,
      }
    })
}

/* THE CHECKS THAT APPLY TO EVERY SCREEN THIS VIEW HAS, rather than to the one a test happens
 * to be looking at.
 *
 * They are functions and not a `test.step` inside each test because of what the breaking
 * exercise found: run against the list and the card panel only, the walk never reads the
 * screen he sees while the cards load, the one he sees when they do not, the one with nothing
 * to pull, the one whose photo is missing, or the receipt above any of them. A banned word or
 * a 12px line on any of those was invisible.
 */

/* Page-wide, like `targets` and `noWayOut` below — not `view(page)`. The kit's `Modal`
 * (`kit/overlay.tsx`) portals to `document.body`, a sibling of `main.fulfillment`, so a
 * `view(page)`-scoped walk would silently stop seeing the "?" sheet's own text the moment it
 * moved onto the kit. This route draws nothing else outside `main.fulfillment` (no shell,
 * D5), so scanning the body reads exactly the view plus whatever overlay sits on top of it. */
const PAGE_ROOT = 'body'

async function noSmallText(page: Page, where: string): Promise<void> {
  const runs = await runsIn(page.locator(PAGE_ROOT))
  expect(runs.length, `${where}: nothing rendered, so nothing was measured`).toBeGreaterThan(0)
  const small = runs.filter((run) => run.size < BODY_FLOOR)
  expect(small, `${where}: below the ${BODY_FLOOR}px floor`).toEqual([])
}

async function noThinContrast(page: Page, where: string): Promise<void> {
  const runs = await runsIn(page.locator(PAGE_ROOT))
  expect(runs.length, `${where}: nothing rendered`).toBeGreaterThan(0)
  for (const run of runs) {
    const ink = parseRgb(run.color)
    const ground = parseRgb(run.ground)
    expect(ink, `${where} ${run.where}: unreadable color ${run.color}`).not.toBeNull()
    expect(ground, `${where} ${run.where}: unreadable ground ${run.ground}`).not.toBeNull()
    // A see-through ground makes the ratio below a measurement of nothing, and is exactly
    // what a stylesheet that failed to load looks like.
    expect(ground!.a, `${where} ${run.where}: the ground is not opaque`).toBe(1)
    expect(ink!.a, `${where} ${run.where}: the text is not opaque`).toBe(1)
    expect(
      contrastRatio(ink!, ground!),
      `${where} ${run.where}: "${run.text.slice(0, 30)}"`,
    ).toBeGreaterThanOrEqual(CONTRAST_FLOOR)
  }
}

/** `hasControls` is false ONLY for a screen that legitimately offers nothing to press — the
 *  loading sentence is the one, and it is named at its call site. It is not an escape hatch:
 *  the size and spacing assertions below run either way, and defaulting to true keeps a
 *  screen that has quietly lost its controls failing. */
async function fatTargets(page: Page, where: string, hasControls = true): Promise<void> {
  /* EVERY FINITE ANIMATION ENDS BEFORE THE RULER. A receipt that is still in its entry
     animation (`bn-pop` scales it) read its 44px dismiss button at 43.99997 under load. The
     floor does not move. Only the moment of the read does. A looping shimmer never ends, so
     it is left out. */
  await settleAnimations(page)
  const found = await targets(page)
  if (hasControls) expect(found.length, `${where}: no control on screen`).toBeGreaterThan(0)

  for (const target of found) {
    expect(target.box.width, `${where} ${target.where}: width`).toBeGreaterThanOrEqual(TARGET_FLOOR)
    expect(target.box.height, `${where} ${target.where}: height`).toBeGreaterThanOrEqual(
      TARGET_FLOOR,
    )
  }

  // Every pair, not just the vertically adjacent ones. Two controls side by side are the case
  // the pull-confirm block's own gap test (below) cannot reach with a stack of one component,
  // and the case a list of rows plus a panel above them creates as soon as anything is laid
  // out in a row.
  for (let i = 0; i < found.length; i += 1) {
    for (let j = i + 1; j < found.length; j += 1) {
      const a = found[i]!
      const b = found[j]!
      /* ONE LAYER AT A TIME. The receipt sheet floats over the list, so at any scroll position
         it lies across rows it is not beside — and a rule read across that boundary reports a
         0px gap between a control and something the sheet is sitting on top of, which is not a
         mis-tap he can make. Both halves are still measured in full against their own layer:
         every control in the sheet against every other control in the sheet, and every control
         on the page against every other control on the page. */
      if (a.floating !== b.floating) continue
      /* A COVERED CONTROL IS NOT A NEIGHBOUR. The sticky count bar scrolls over a control and the
         control cannot be pressed under it, so a gap to it is not a gap a thumb can land between.
         Its size is still checked above, and every other pair still runs. */
      if (a.covered || b.covered) continue
      expect(apart(a.box, b.box), `${where}: ${a.where} -> ${b.where}`).toBeGreaterThanOrEqual(
        GAP_FLOOR,
      )
    }
  }
}

/* THE BANNED-WORD LIST, which is the one assertion here written against a future contributor
 * rather than against a layout.
 *
 * docs/DESIGN.md: "copy passes a banned-word list: SKU, CSV, import, sync, batch, queue,
 * staged". Every one of those is a word this repo uses constantly and correctly everywhere
 * else — the specs, the owner's screens, the run report — which is exactly why the slip is
 * plausible. It will not arrive as a mistake; it will arrive as somebody being helpful in a
 * hurry.
 *
 * Matched case-insensitively with the common inflections and nothing more. A bare substring
 * match reads "important" as "import" and fails on a word this screen might legitimately
 * want; requiring a whole word misses "importing" and "queued", which are the same offence
 * conjugated. The suffix set below is the narrow middle, and it is deliberately not clever:
 * the failure it must not have is the one where it goes quiet.
 *
 * It reads attribute copy as well as text. `alt` and `aria-label` are what he hears if he
 * ever turns a screen reader on, and copy nobody proofreads is exactly where a system word
 * survives.
 */
const BANNED = ['sku', 'csv', 'import', 'sync', 'batch', 'queue', 'staged']
const BANNED_RE = new RegExp(`\\b(${BANNED.join('|')})(s|d|es|ed|ing)?\\b`, 'i')

async function copyIn(view: Locator): Promise<{ text: string; where: string }[]> {
  return view.evaluate((root) => {
    /* Same reason as `runsIn`'s own `painted`: `checkVisibility()` alone says yes to the
     * kit's `.bn-sr` (an icon-only button's accessible name, clipped to 1x1 on purpose). */
    const painted = (element: Element): boolean => {
      if (!element.checkVisibility()) return false
      const box = element.getBoundingClientRect()
      return box.width > 1 && box.height > 1
    }
    const describe = (element: Element): string => {
      const classes = element.getAttribute('class')
      return `${element.tagName.toLowerCase()}${classes === null ? '' : `.${classes}`}`
    }
    const out: { text: string; where: string }[] = []

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node !== null) {
      const text = (node.textContent ?? '').trim()
      const parent = node.parentElement
      if (text !== '' && parent !== null && painted(parent)) {
        out.push({ text, where: describe(parent) })
      }
      node = walker.nextNode()
    }

    for (const element of root.querySelectorAll('[alt], [aria-label], [title], [placeholder]')) {
      for (const attribute of ['alt', 'aria-label', 'title', 'placeholder']) {
        const value = element.getAttribute(attribute)
        if (value !== null && value.trim() !== '') {
          out.push({ text: value, where: `${describe(element)}[${attribute}]` })
        }
      }
    }
    return out
  })
}

async function noJargon(page: Page, where: string): Promise<void> {
  // Page-wide too — see PAGE_ROOT's own comment above `noSmallText`.
  const copy = await copyIn(page.locator(PAGE_ROOT))
  expect(copy.length, `${where}: no copy to read`).toBeGreaterThan(0)
  for (const line of copy) {
    const found = BANNED_RE.exec(line.text)
    expect(
      found === null,
      `${where} ${line.where}: "${found?.[0] ?? ''}" is on the banned list — "${line.text}"`,
    ).toBe(true)
  }
}

/* "Destructive actions: zero reachable from this view; assert no route to settings or import."
 *
 * A ROW ABOUT THE VIEW, WHICH MEANS EVERY SCREEN THE VIEW CAN BE. It was asserted on the list
 * alone, which reduced it to "no visible anchor on the list screen" — and the screens it did
 * not look at are the ones that gained controls: the card panel, the pulled step, and the
 * receipts that now sit above both. So this is a function, and every screen calls it.
 *
 * A link is the route. The shell draws one to every other screen above every view, and the
 * capture screen those reach carries an undo that hard-deletes a record, a sidecar and a
 * photo (D10) — which is the destructive action this row is about. Counting VISIBLE links
 * rather than links in the document is the honest form: `display: none` is not clickable, not
 * focusable and not reachable by a screen reader.
 *
 * The wording check is read off the rendered controls rather than off a list of routes,
 * because a button that deletes without navigating is the same hazard without the href.
 */
async function noWayOut(page: Page, where: string): Promise<void> {
  for (const link of await page.locator('a[href]').all()) {
    expect(
      await link.isVisible(),
      `${where}: a route out — ${await link.getAttribute('href')}`,
    ).toBe(false)
  }
  await expect(page.locator('.app-nav'), `${where}: the shell drew chrome here`).toBeHidden()

  for (const target of await targets(page)) {
    expect(target.where.toLowerCase(), `${where}: a destructive control is on screen`).not.toMatch(
      /delete|remove|erase|discard|settings|import/,
    )
  }
}

/** The whole table, at one screen. `hasControls` is passed straight through to `fatTargets`. */
async function battery(page: Page, where: string, hasControls = true): Promise<void> {
  await noSmallText(page, where)
  await noThinContrast(page, where)
  await noJargon(page, where)
  await noWayOut(page, where)
  await fatTargets(page, where, hasControls)
}

/** The list screen, loaded and rendered. Returns the stub's store so a test can play the
 *  other device against it. */
async function openList(page: Page, wire: Wire[] = [], mood: Mood = {}): Promise<Store> {
  const states = await stubServer(page, wire, mood)
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(
    view(page),
    `no Fulfillment view at ${VIEW_ROUTE} — is the route registered in App.tsx?`,
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Cards to Pull', exact: true })).toBeVisible()
  return states
}

/* THE LAYOUT HAS TO HAVE STOPPED MOVING BEFORE A RULER TOUCHES IT.
 *
 * `fontsReady.ts` says why the faces matter and closes the case where every face is already
 * loading when the promise is made. It does not close this one: the card panel draws the
 * display family at a WEIGHT NO OTHER SCREEN USES, so the load starts when the panel opens —
 * after `document.fonts.ready` has already been asked and answered. Measured on the case the
 * overshoot rule turns on: the place label wrapped to three lines in the fallback and to one in
 * Manrope, moving the control under it by 86px between two reads of one screen.
 *
 * So this waits for the faces AND then for the view's own height to stop changing — the same
 * "wait for a true statement to become true" the config's timeout note describes. It weakens
 * nothing: no assertion or allowance moves, and a layout that is genuinely wrong is still
 * wrong when it settles. The frame cap keeps a page that never settles from hanging the run;
 * a measurement taken after it is no worse than one taken without any of this. */
async function settleLayout(page: Page): Promise<void> {
  /* EVERY DECLARED FACE, FETCHED, and not merely the ones already in flight.
     `document.fonts.ready` answers about the load cycle that is RUNNING; a weight this screen
     is the first to use has not started loading when the promise is asked for, so the swap
     lands after the wait is over. Asking each declared face to load leaves nothing that can
     arrive later. Failures are swallowed: a face that cannot be fetched is a page drawn in the
     fallback, which is a layout this file is entitled to measure — it just has to be the SAME
     layout at both reads. */
  // The faces are declared by a stylesheet fetched over the network, so there is a window in
  // which NOTHING is declared and the loop below has nothing to force. Bounded: a run with no
  // network draws in the fallback throughout, which is a layout this file may measure — it
  // just has to be the same one at both reads.
  await page
    .waitForFunction(() => document.fonts.size > 0, undefined, { timeout: 5_000 })
    .catch(() => undefined)
  await page.evaluate(async () => {
    const faces = [...(document.fonts as unknown as Iterable<FontFace>)]
    await Promise.all(faces.map((face) => face.load().catch(() => undefined)))
    await document.fonts.ready
  })
  /* AND THE FACES THIS SCREEN'S OWN TEXT IS SET IN, asked for by the elements themselves.
     `document.fonts.check` answers false while a face is still arriving and true when it has —
     or when nothing declares it, which is the no-network case going straight through. Reading
     the family off the rendered element keeps the wait honest if the tokens change their
     minds about which family that is. */
  await page
    .waitForFunction(
      () => {
        for (const element of document.querySelectorAll('main.fulfillment *')) {
          if ((element.textContent ?? '').trim() === '') continue
          const style = window.getComputedStyle(element)
          const face = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
          if (!document.fonts.check(face)) return false
        }
        return true
      },
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => undefined)
  /* TWICE, WITH THE FACES RE-ASKED IN BETWEEN. A face can land AFTER a run of three quiet frames
     — the check above is about the faces the screen declares it needs, and the browser decides
     when it has them — so one settling pass can end just before the reflow it exists to wait
     for. The second pass costs three frames on a page that is already still. */
  for (let pass = 0; pass < 2; pass += 1) {
    await settleFonts(page)
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          const read = () => document.querySelector('main.fulfillment')?.scrollHeight ?? 0
          let last = read()
          let same = 0
          let frames = 0
          const tick = () => {
            const now = read()
            same = now === last ? same + 1 : 0
            last = now
            frames += 1
            if (same >= 3 || frames > 180) done()
            else requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }),
    )
  }
}

/* THE BOXES ARE SHUT WHEN HE ARRIVES, and that is the screen's own answer to a store of 229
 * cards: the browse list is folded one box per row and opens on a tap. So a case that wants to
 * SEE the walk has to do what he does and open them. Every box, in the order they are drawn,
 * which is what leaves the rows in box-walk order for the assertion that reads them.
 *
 * It is deliberately not a `data-testid` and not a click on the first box: `aria-expanded` is
 * the state a screen reader announces, so opening by it asserts in passing that the disclosure
 * says what it is doing. */
async function openEveryBox(page: Page): Promise<void> {
  /* WAITED FOR FIRST. The cards can still be on their way — a re-read after "Try again" is the
     ordinary case — and a loop that ran then would find nothing to open, break, and leave the
     caller looking for a row on a screen that has not drawn one yet. */
  /* SHORT WAITS, because this runs INSIDE a retried block (`expectWalk`): a re-read landing
     mid-loop puts a shut box back, and a fifteen-second wait on that would spend the whole
     retry budget of the case above rather than letting it start again. Long enough for a render,
     short enough to be re-run. */
  await expect(view(page).locator('.ff-box-head')).not.toHaveCount(0, { timeout: 5_000 })
  const heads = view(page).locator('.ff-box-head[aria-expanded="false"]')
  for (let guard = 0; guard < 40; guard += 1) {
    const shut = await heads.count()
    if (shut === 0) break
    await heads.first().click()
  }
  await expect(view(page).locator('.ff-box-head[aria-expanded="false"]')).toHaveCount(0, {
    timeout: 2_000,
  })
}

/** His row for one card. The rows live inside the boxes, and the boxes arrive shut — so
 *  finding one means opening them, which is what he does. */
async function cardRow(page: Page, name: string): Promise<Locator> {
  await openEveryBox(page)
  return page.getByRole('button', { name })
}

/** The walk as HE can see it: every box opened, then every row's position label, in the order
 *  the rows are drawn.
 *
 *  RETRIED AS ONE ACT, because the boxes arrive shut AND the list is re-read after every write:
 *  a box that comes back with an undo comes back SHUT, after an opening pass that could not
 *  have seen it, and its cards would then be missing from a walk that is in fact complete. So
 *  the opening and the reading are one retried block rather than an opening followed by a
 *  web-first assertion that can only wait for the second half. */
/** D218: the seam between `PlaceText`'s parts is CSS now (`.ff-place-elem::before`), which
 *  `allTextContents` never sees — generated content is not part of an element's `textContent`.
 *  `expected` keeps the server's own spelling, commas and all (the label has typed no dot since
 *  D259), because that is what a caller reads and what `aria-label`
 *  would carry; this strips the same seam from it before comparing,
 *  so the assertion is about which PARTS are drawn and in what order, not about a character this
 *  component was told to stop typing. */
async function expectWalk(page: Page, expected: readonly string[]): Promise<void> {
  await expect(async () => {
    await openEveryBox(page)
    const drawn = await view(page).locator('.fulfillment-row .fulfillment-place').allTextContents()
    expect(drawn.map((one) => one.replace(/\s+/g, ' ').trim())).toEqual(
      expected.map((one) => one.replace(/\s*[·,]\s*/g, '')),
    )
  }).toPass({ timeout: 20_000 })
}

/** The card panel for one card, photo loaded.
 *
 *  VISIBLE IS NOT DECODED, and the difference showed up as a real flake: `naturalWidth` was 0
 *  on the wider viewport while the same measurement on the phone read a true number. So this
 *  waits for `complete`, which is the browser saying the load attempt finished — either way.
 *  It deliberately does NOT wait for success: a broken image is `complete` with a natural size
 *  of zero, which is exactly the state the photo assertion has to be able to fail on. */
async function openCard(page: Page, name: string): Promise<void> {
  // His row is inside a box, and the boxes arrive shut. Opening them is how he reaches it.
  await openEveryBox(page)
  await page.getByRole('button', { name }).click()
  // The panel opens a face no other screen uses; see `settleLayout` for what that does to a
  // ruler that reads before it lands.
  await settleLayout(page)
  const photo = view(page).locator('.fulfillment-photo')
  await expect(photo).toBeVisible()
  await photo.evaluate(
    (node) =>
      new Promise<void>((settled) => {
        const img = node as HTMLImageElement
        if (img.complete) {
          settled()
          return
        }
        img.addEventListener('load', () => settled(), { once: true })
        img.addEventListener('error', () => settled(), { once: true })
      }),
  )
}

/* ------------------------------------------------------------------------------ the search
 *
 * THE SECOND WAY INTO THE SAME CARDS, and the reason it needed one: the store holds 229 cards,
 * 176 of them with no name recorded, and the box-walk list has no filter and no photo on the
 * row. Everything below asserts the same nine rows of the table against that path — a screen
 * he can reach is a screen the table binds, and the walk-only version of this file was the
 * shape docs/DESIGN.md warns about when it says the copy on a screen nobody renders is the
 * copy nobody proofreads.
 */

/** The field, by its own visible label. `getByLabel` rather than a class, because the label
 *  being real and associated is half of what makes the control usable — a lookup that would
 *  still pass with the `<label>` deleted is not measuring the thing it looks like it does. */
function searchBox(page: Page): Locator {
  /* F5 verbiage cut: SearchField's fulfiller label is now 'Search' (row 191), shared with
     the owner's own label — the persona split in LABEL is gone. */
  return page.getByLabel('Search')
}

/** The list screen with a name typed into it, waited out to the given number of copies.
 *
 *  WAITED ON THE COPIES AND NOT ON A TIMEOUT. `useSearch` holds a 200ms debounce and reports
 *  `loading` through it, so there is a real window in which the screen says it is looking and
 *  a `waitForTimeout` would be a guess at when that ends. */
async function openSearch(
  page: Page,
  text: string,
  copies: number,
  wire: Wire[] = [],
  mood: Mood = {},
): Promise<Store> {
  const states = await openList(page, wire, mood)
  await searchBox(page).fill(text)
  /* THE FIRST COPY IN WALK ORDER IS DRAWN IN FULL AND THE REST FOLD UNDER ONE CONTROL — the
     store's common cards carry a dozen, and a search that drew nineteen photographs down the
     page is the screen this fold exists to prevent. The owner's ruling is that a copy he can
     reach is still every copy he can reach, so this opens the fold the way he does and the
     cases below go on asserting that all of them are there, each whole. */
  await showEveryCopy(page)
  // The copies draw the heavy display face too — see `settleLayout`.
  await settleLayout(page)
  await expect(view(page).locator('.card-locations-copy')).toHaveCount(copies)
  return states
}

/** Every copy of every card the search found, on screen. See `openSearch` for why they are
 *  not all drawn at once, and why opening the fold is what HE does rather than a workaround. */
async function showEveryCopy(page: Page): Promise<void> {
  // The field is debounced, so the first copy has to be on screen before the fold under it
  // can be opened — a loop that ran while the search was still looking would find nothing to
  // open and leave the rest of the copies folded.
  await expect(view(page).locator('.card-locations-copy')).not.toHaveCount(0)
  for (let guard = 0; guard < 20; guard += 1) {
    const shut = view(page).locator('.ff-more-head[aria-expanded="false"]')
    if ((await shut.count()) === 0) break
    await shut.first().click()
  }
}

/** One copy's card in a search result, found by the position it names — the same scoping the
 *  receipts need and for the same reason: several copies of one card put several identical
 *  controls on screen, and a bare role lookup is ambiguous exactly when the thing under test
 *  is that all of them are there. */
function copyCard(page: Page, place: string): Locator {
  return view(page).locator('.card-locations-copy', { hasText: place })
}

/** Pull, then mark sold, on one copy in a search result. The two steps, in the two places. */
async function sellCopy(page: Page, place: string): Promise<void> {
  const card = copyCard(page, place)
  await card.getByRole('button', { name: 'Pull' }).click()
  await expect(card).toContainText('Pulled.')
  await card.getByRole('button', { name: 'Mark it sold' }).click()
}

/** Press with the control in the middle of the window and at rest. A failed sale's words stand beside the control only
 *  when they are in view as the answer lands. At the window's edge they go to the receipt. */
async function pressInTheMiddle(page: Page, control: Locator): Promise<void> {
  await settleLayout(page)
  await control.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await settleMotion(page)
  await control.click()
}

/** Pull, then mark sold, on the card already open. */
async function sellOpenCard(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  await page.getByRole('button', { name: 'Mark it sold' }).click()
}

/** The receipt panel for one card, found by the position it names. Scoped, because two sales
 *  standing at once put two Undo buttons on screen and a bare role lookup is ambiguous
 *  exactly when the thing under test is that both of them are there. */
/** D218: `hasText` matches literal `textContent`, which no longer carries the seam between
 *  `.ff-receipt-place`'s own parts (`.ff-receipt-place > span::before`) — every caller here
 *  still passes the server's own spelling, dot and all, so it reads like the label everywhere
 *  else in this file; this is the one place that strips it before the match. */
function receiptFor(page: Page, place: string): Locator {
  return view(page).locator('.fulfillment-panel', { hasText: place.replace(/\s*[·,]\s*/g, '') })
}

// ------------------------------------------------------------------------------ the table

/** Every card for sale, in the order he walks the boxes. Box then index — `2/4` is sold and
 *  `9/12` has no position, so neither is in it.
 *
 *  ONE COPY OF THIS LIST, because three tests assert it and one of them asserts it after
 *  putting a card back. Three hand-written copies of the same five strings is three places for
 *  a fixture row to be added to two of them. */
const WALK = [
  'Box 1, Section 1, Card 3',
  'Box 2, Section 1, Card 9',
  'Box 3, Section 1, Card 7',
  'Box 3, Section 2, Card 1',
  'Box 4, Section 1, Card 2',
]

/* NOTHING HERE MAY REACH THE CAPTURE SERVER — `app/tests/shell.ts` carries the argument. The
   Fulfiller's route is `persona: 'fulfiller'`, so `App.tsx` renders no chrome over it and
   `useServerPresence` never polls: this file leaks no `/status` and never did. What it takes
   the seal for is the other half — a read this screen makes that nothing here stubs would
   otherwise go to the owner's real store, and the only thing that would say so is a
   Fulfillment view drawing cards nobody put in this checkout. */
sealEveryTest()

/* The search-holds cases run at each size the screen is checked at (1440 and 820), not only the default viewport. */
/* R19 (owner ruling, review #849): the stale notice is a floating banner that must be inside the viewport when it appears.
   toBeVisible alone passes for a box below the fold, so this reads the box against the viewport. */
async function expectInViewport(page: Page, target: Locator, why: string): Promise<void> {
  const box = await target.boundingBox()
  const size = page.viewportSize()
  expect(box, `${why}: the box exists`).not.toBeNull()
  expect(size, 'the viewport has a size').not.toBeNull()
  const top = box!.y
  const bottom = box!.y + box!.height
  expect(top >= 0 && bottom <= size!.height, `${why}: box spans ${Math.round(top)} to ${Math.round(bottom)} in a ${size!.height}px viewport`).toBe(true)
}

/* Marks the last visible interactive element of the Fulfiller's view, in document order, outside the banner and the sheet. */
function markLastControl(page: Page): Promise<void> {
  return page.evaluate(() => {
    document.querySelectorAll('[data-last-control]').forEach((el) => el.removeAttribute('data-last-control'))
    const main = document.querySelector('main.fulfillment')
    const found = Array.from(main?.querySelectorAll('button, a[href], input, select, textarea, [role="button"]') ?? []).filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && el.closest('.ff-notice, .ff-sheet') === null
    })
    found[found.length - 1]?.setAttribute('data-last-control', '')
  })
}

/* A list longer than SHOWN_OWED (6), so the last list control is "Show the other N cards". */
function longListPlan(): unknown {
  const extra = Array.from({ length: 12 }, (_, i) => {
    const index = i + 1
    return {
      ...ORDER_TAKE,
      sku: `LONG-SKU-${index}`,
      name: `Long list card ${index}`,
      copies: [
        {
          ...ORDER_WALK_COPY,
          key: `6/${index}`,
          capture_id: `cap-long-${index}`,
          place: { ...ORDER_COPY_PLACE, label: `Box 6, Section 1, Card ${index}`, box: 6, index, slot: index, card: index },
        },
      ],
    }
  })
  return {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [{ ...ONE_OPEN_ORDER_PLAN.stops[0]!, takes: [ORDER_TAKE, ...extra] }],
    counts: { ...ONE_OPEN_ORDER_PLAN.counts, copies: 1 + extra.length },
  }
}

/* The orders route for a case that fails on demand: held while `holdNow` is set, failing while `failing` is set. */
async function ordersOnDemand(page: Page, state: { holdNow: boolean; failing: boolean }, held: Promise<void>): Promise<void> {
  await page.route(/\/orders$/, async (route) => {
    if (state.holdNow) await held
    if (!state.failing) return route.fallback()
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'orders_unavailable', message: 'The orders could not be read.' } }),
    })
  })
}

/* Opens the long list, sells Charizard with its orders read held and then failed, and waits for the banner. The sale
   leaves the receipt sheet open. */
async function openLongListBanner(page: Page): Promise<{ failing: boolean }> {
  await stubServer(page, [], { orders: ONE_OPEN_ORDER as unknown as typeof ONE_OPEN_ORDER, plan: longListPlan() as typeof ONE_OPEN_ORDER_PLAN })
  const state = { holdNow: false, failing: false }
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await ordersOnDemand(page, state, held)
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(view(page).locator('.ff-owed-card').first(), 'the list has Pick rows on screen').toBeVisible()
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  state.holdNow = true
  state.failing = true
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page).locator('.ff-owed-card').first(), 'the list is back').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  const answered = page.waitForResponse(/\/orders$/)
  release()
  await answered
  await expect(view(page).locator('.ff-notice'), 'the stale banner shows on the list').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  return state
}

/* The element at the centre of the target is the target or inside it: nothing floats over the control. */
async function expectNotCovered(page: Page, target: Locator, why: string): Promise<void> {
  const box = await target.boundingBox()
  const size = page.viewportSize()
  expect(box, `${why}: the control has a box`).not.toBeNull()
  expect(size, 'the viewport has a size').not.toBeNull()
  const inside = box!.y >= 0 && box!.y + box!.height <= size!.height && box!.x >= 0 && box!.x + box!.width <= size!.width
  const metrics = await page.evaluate(() => `scrollY ${Math.round(window.scrollY)} of ${Math.round(document.documentElement.scrollHeight)}`)
  expect(inside, `${why}: the control spans ${Math.round(box!.y)} to ${Math.round(box!.y + box!.height)} in a ${size!.height}px viewport (${metrics})`).toBe(true)
  const hit = await target.evaluate(
    (el, point) => {
      const at = document.elementFromPoint(point.x, point.y)
      return at !== null && (el === at || el.contains(at))
    },
    { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
  )
  expect(hit, `${why}: the centre of the control is covered by another layer`).toBe(true)
}

const SEARCH_SIZES = [
  { width: 1440, height: 900 },
  { width: 820, height: 1000 },
] as const
const NO_PLAN = { ...ONE_OPEN_ORDER_PLAN, stops: [], shortfall: [] }

for (const size of SEARCH_SIZES) {
test.describe(`search holds on load at ${size.width}`, () => {
test.beforeEach(async ({ page }) => setViewport(page, size))

/* ux-w2 (nothing on screen moves unless the person moved it). The search field keeps its place when the orders
   answer arrives and the count gains a digit. The orders read is held until the case releases it, so the first paint
   is the empty count and the second is the loaded one. */
test('ux-w2: the search field does not move when orders load and the count gains a digit', async ({ page }) => {
  const first = ONE_OPEN_ORDER.orders[0]!
  const twelve = {
    ...ONE_OPEN_ORDER,
    summary: '1 order',
    orders: [{ ...first, wanted: 12, progress: first.progress.map((line) => ({ ...line, wanted: 12, outstanding: 12 })) }],
    resolution: {
      ...ONE_OPEN_ORDER.resolution,
      orders: ONE_OPEN_ORDER.resolution.orders.map((order) => ({
        ...order,
        outstanding: 12,
        lines: order.lines.map((line) => ({ ...line, wanted: 12, owed: 12, outstanding: 12, on_hand: 12 })),
      })),
    },
  }
  // The count sums the owed takes' wanted, so the plan carries the twelve as well.
  const twelvePlan = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: ONE_OPEN_ORDER_PLAN.stops.map((stop) => ({ ...stop, takes: stop.takes.map((take) => ({ ...take, wanted: 12 })) })),
  }
  await stubServer(page, [], { orders: twelve as unknown as typeof ONE_OPEN_ORDER, plan: twelvePlan })
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/orders$/, async (route) => {
    await held
    await route.fallback()
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(searchBox(page), 'the search is drawn before the orders answer').toBeVisible()
  // The column's entry animation (bn-page-in) moves the search on mount; read it only once that has ended.
  await settleAnimations(page)
  const before = await searchBox(page).boundingBox()
  release()
  await expect(view(page).getByText(/\b12\s+left\b/i).first(), 'the count reads 12 left once loaded').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  const after = await searchBox(page).boundingBox()
  expect(before, 'the search has a box before the load').not.toBeNull()
  expect(after, 'the search has a box after the load').not.toBeNull()
  expect(Math.abs(after!.x - before!.x), 'the search does not move sideways').toBeLessThanOrEqual(1)
  expect(Math.abs(after!.y - before!.y), 'the search does not move down or up').toBeLessThanOrEqual(1)
  expect(Math.abs(after!.width - before!.width), 'the search keeps its width').toBeLessThanOrEqual(1)
})

/* ux-w2 (nothing on screen moves unless the person moved it). The same held-read shape as the case above, over the states
   a count can arrive in: no open order, a failed read, and counts of four and five digits. */
function owedOrders(copies: number): { orders: unknown; plan: unknown } {
  const first = ONE_OPEN_ORDER.orders[0]!
  return {
    orders: {
      ...ONE_OPEN_ORDER,
      orders: [{ ...first, wanted: copies, progress: first.progress.map((line) => ({ ...line, wanted: copies, outstanding: copies })) }],
      resolution: {
        ...ONE_OPEN_ORDER.resolution,
        orders: ONE_OPEN_ORDER.resolution.orders.map((order) => ({
          ...order,
          outstanding: copies,
          lines: order.lines.map((line) => ({ ...line, wanted: copies, owed: copies, outstanding: copies, on_hand: copies })),
        })),
      },
    },
    plan: {
      ...ONE_OPEN_ORDER_PLAN,
      stops: ONE_OPEN_ORDER_PLAN.stops.map((stop) => ({ ...stop, takes: stop.takes.map((take) => ({ ...take, wanted: copies })) })),
    },
  }
}

async function searchHoldsOnLoad(
  page: Page,
  input: { orders: unknown; plan: unknown; fail?: boolean },
  settle: () => Promise<void>,
): Promise<{ before: Box | null; after: Box | null }> {
  await stubServer(page, [], { orders: input.orders as typeof ONE_OPEN_ORDER, plan: input.plan as typeof ONE_OPEN_ORDER_PLAN })
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/orders$/, async (route) => {
    await held
    if (input.fail === true) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'orders_unavailable', message: 'The orders could not be read.' } }),
      })
      return
    }
    await route.fallback()
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(searchBox(page), 'the search is drawn before the orders answer').toBeVisible()
  await settleAnimations(page)
  const before = await searchBox(page).boundingBox()
  const answered = page.waitForResponse(/\/orders$/)
  release()
  await answered
  await settle()
  await settleLayout(page)
  await settleAnimations(page)
  const after = await searchBox(page).boundingBox()
  return { before, after }
}

/* The count slot's VISIBLE text, innerText, which keeps an aria-hidden copy that is drawn. An accessible-name check would
   miss it. R18: "0 Left" is allowed only once the orders are known and none wait. */
async function expectNoZeroLeft(page: Page, why: string): Promise<void> {
  const track = view(page).locator('.ff-count-track')
  await expect(track, 'the count slot is drawn').toBeVisible()
  const text = await track.evaluate((el) => (el as HTMLElement).innerText)
  expect(text, why).not.toMatch(/\b0\s+left\b/i)
}

function expectSearchFixed(before: Box | null, after: Box | null): void {
  expect(before, 'the search has a box before the answer').not.toBeNull()
  expect(after, 'the search has a box after the answer').not.toBeNull()
  expect(Math.abs(after!.x - before!.x), 'the search does not move sideways').toBeLessThanOrEqual(1)
  expect(Math.abs(after!.y - before!.y), 'the search does not move down or up').toBeLessThanOrEqual(1)
  expect(Math.abs(after!.width - before!.width), 'the search keeps its width').toBeLessThanOrEqual(1)
}

test('ux-w2: the search field does not move when no order is open', async ({ page }) => {
  const none = {
    summary: '0 orders',
    orders: [],
    resolution: { orders: [], counts: { resolved: 0, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 } },
  }
  const plan = { ...ONE_OPEN_ORDER_PLAN, stops: [], shortfall: [] }
  const r = await searchHoldsOnLoad(page, { orders: none, plan }, () => expect(view(page).getByText(/no orders are waiting/i).first()).toBeVisible())
  expectSearchFixed(r.before, r.after)
})

test('ux-w2: the search field does not move when the orders fail to load', async ({ page }) => {
  const owed = owedOrders(1)
  // R18: "0 Left" is allowed only when orders are known and none wait. A first read that fails has no such knowledge.
  const r = await searchHoldsOnLoad(page, { ...owed, fail: true }, () => expectNoZeroLeft(page, 'the count slot shows no 0 Left after the first read fails'))
  expectSearchFixed(r.before, r.after)
})

test('ux-w2: the search field does not move when the count reaches 1,000', async ({ page }) => {
  const owed = owedOrders(1000)
  const r = await searchHoldsOnLoad(page, owed, () => expect(view(page).getByText(/\b1,000\s+left\b/i).first()).toBeVisible())
  expectSearchFixed(r.before, r.after)
})

test('ux-w2: the search field does not move when the count reaches 12,345', async ({ page }) => {
  const owed = owedOrders(12345)
  const r = await searchHoldsOnLoad(page, owed, () => expect(view(page).getByText(/\b12,345\s+left\b/i).first()).toBeVisible())
  expectSearchFixed(r.before, r.after)
})

/* The count bar (the sticky .ff-bar, its loading skeleton included) holds its place while the cards read lands. The
   orders read is answered at once; only the cards read is held, so the step under test is the cards landing. */
test('ux-w2: the count bar does not move when the cards finish loading', async ({ page }) => {
  await stubServer(page, [], { orders: NO_ORDERS as unknown as typeof ONE_OPEN_ORDER, plan: NO_PLAN as unknown as typeof ONE_OPEN_ORDER_PLAN })
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/inventory$/, async (route) => {
    await held
    await route.fallback()
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  const bar = page.locator('.ff-bar').first()
  await expect(bar, 'the bar is drawn while the cards load').toBeVisible()
  await settleAnimations(page)
  const before = await bar.boundingBox()
  const landed = page.waitForResponse(/\/inventory$/)
  release()
  await landed
  await expect(page.locator('.ff-bar-wait'), 'the loading bar gives way to the loaded one').toHaveCount(0)
  await settleLayout(page)
  await settleAnimations(page)
  const after = await page.locator('.ff-bar').first().boundingBox()
  expectSearchFixed(before, after)
})

/* R18 (owner ruling): the count slot always answers. With no order open it reads 0 Left, not blank. */
test('ux-w2 R18: with no order open, the count slot reads 0 Left', async ({ page }) => {
  await stubServer(page, [], { orders: NO_ORDERS as unknown as typeof ONE_OPEN_ORDER, plan: NO_PLAN as unknown as typeof ONE_OPEN_ORDER_PLAN })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(view(page).getByText(/\b0\s+left\b/i).first(), 'the count slot reads 0 Left').toBeVisible()
})

/* R18: a failed read keeps the last count the screen showed. The screen is left for another and returned to, and the
   return read fails. */
test('ux-w2 R18: a failed orders read keeps the last count shown', async ({ page }) => {
  const owed = owedOrders(12)
  await stubServer(page, [], { orders: owed.orders as typeof ONE_OPEN_ORDER, plan: owed.plan as typeof ONE_OPEN_ORDER_PLAN })
  let failNow = false
  await page.route(/\/orders$/, async (route) => {
    if (!failNow) return route.fallback()
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'orders_unavailable', message: 'The orders could not be read.' } }),
    })
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(view(page).getByText(/\b12\s+left\b/i).first(), 'the count reads 12 left before the failure').toBeVisible()
  failNow = true
  // The hop to #/gallery leaves this screen and comes back, which re-mounts it. The hop's own reads are stubbed here:
  // no boxes, and an empty store. Gallery is the one other route this file already pins, so the hop adds no roster.
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [], facet_cells: [] }) }))
  await page.route(/\/inventory$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 2, cards: {}, boxes: {}, listings: {} }) }))
  await page.evaluate(() => {
    window.location.hash = '#/gallery'
  })
  await page.evaluate(() => {
    window.location.hash = '#/fulfillment'
  })
  await expect(view(page).getByText(/\b12\s+left\b/i).first(), 'the count keeps 12 left after a failed read').toBeVisible()
})

/* R18 (owner ruling, review #849): "0 Left" is allowed only once the orders are known and none wait. While they are unread,
   the slot's visible text never reads 0 Left. The orders read is held for the whole case, so only the unread state is on screen. */
test('ux-w2 R18: while orders are unread, the count slot never reads 0 Left', async ({ page }) => {
  const owed = owedOrders(1)
  await stubServer(page, [], { orders: owed.orders as typeof ONE_OPEN_ORDER, plan: owed.plan as typeof ONE_OPEN_ORDER_PLAN })
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/orders$/, async (route) => {
    await held
    await route.fallback()
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expectNoZeroLeft(page, 'the count slot shows no 0 Left while orders are unread')
  release()
})

/* R18 (owner ruling, review #849): a return to the screen shows the last count at once, while the new read is still held.
   Code reason (Fulfillment.tsx, `countFigure`): on a remount `orders` is null and `ordersFailed` is false, so the slot takes
   the loading frame, not `lastCount`. The return must draw the kept count, never the loading "0 Left". */
test('ux-w2 R18: on a return, the count slot shows the last count before the new read answers', async ({ page }) => {
  const owed = owedOrders(12)
  await stubServer(page, [], { orders: owed.orders as typeof ONE_OPEN_ORDER, plan: owed.plan as typeof ONE_OPEN_ORDER_PLAN })
  let holdNow = false
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/orders$/, async (route) => {
    if (holdNow) await held
    await route.fallback()
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(view(page).getByText(/\b12\s+left\b/i).first(), 'the count reads 12 left on the first visit').toBeVisible()
  holdNow = true
  // The hop's own reads are stubbed, as in the keep-count case: no boxes, and an empty store.
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [], facet_cells: [] }) }))
  await page.route(/\/inventory$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 2, cards: {}, boxes: {}, listings: {} }) }))
  await page.evaluate(() => {
    window.location.hash = '#/gallery'
  })
  await page.evaluate(() => {
    window.location.hash = '#/fulfillment'
  })
  await expect(view(page).getByText(/\b12\s+left\b/i).first(), 'the return shows the last count, 12 left, before the read answers').toBeVisible()
  await expect(view(page).getByText(/\b0\s+left\b/i).first(), 'the return never flashes 0 left').not.toBeVisible()
  release()
})

/* R18 (review #849): the stale notice that arrives on the list view after first paint moves no Pick row. The
   sale that brings it in is the one the card-view case uses: Charizard is sold, the list re-reads, and the orders read
   that follows fails. The orders read is held until the list has settled, so the row is measured before the notice. */
test('ux-w2: a stale notice that arrives on the list moves no Pick row', async ({ page }) => {
  const SECOND_TAKE = {
    ...ORDER_TAKE,
    sku: 'PIDGEOT-SKU',
    name: 'Pidgeot ex',
    copies: [
      {
        ...ORDER_WALK_COPY,
        key: '3/26',
        capture_id: 'cap-pidgeot',
        place: { ...ORDER_COPY_PLACE, label: 'Box 3, Section 1, Card 26', index: 26, slot: 26, card: 26 },
      },
    ],
  }
  const plan = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [{ ...ONE_OPEN_ORDER_PLAN.stops[0]!, takes: [ORDER_TAKE, SECOND_TAKE] }],
    counts: { ...ONE_OPEN_ORDER_PLAN.counts, copies: 2 },
  }
  await stubServer(page, [], { orders: ONE_OPEN_ORDER as unknown as typeof ONE_OPEN_ORDER, plan: plan as unknown as typeof ONE_OPEN_ORDER_PLAN })
  let holdNow = false
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/orders$/, async (route) => {
    if (!holdNow) return route.fallback()
    await held
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'orders_unavailable', message: 'The orders could not be read.' } }),
    })
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  const pidgeot = view(page).locator('.ff-owed-card', { hasText: 'Pidgeot ex' })
  await expect(pidgeot, 'the Pidgeot Pick row is on screen').toBeVisible()
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  holdNow = true
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(pidgeot, 'the list is back, with the Pidgeot row still on it').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  const before = await pidgeot.boundingBox()
  const answered = page.waitForResponse(/\/orders$/)
  release()
  await answered
  await expect(view(page).locator('.ff-notice'), 'the stale notice is drawn on the list').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  const after = await pidgeot.boundingBox()
  expect(before, 'the Pidgeot row has a box before the notice').not.toBeNull()
  expect(after, 'the Pidgeot row has a box after the notice').not.toBeNull()
  expect(Math.abs(after!.y - before!.y), 'the Pick row does not move down or up when the notice arrives').toBeLessThanOrEqual(1)
  expect(Math.abs(after!.x - before!.x), 'the Pick row does not move sideways when the notice arrives').toBeLessThanOrEqual(1)
  await expectInViewport(page, view(page).locator('.ff-notice'), 'the stale notice on the list')
})

/* R19 (review #849): with a long list scrolled to the top, the stale notice that arrives on the list is inside the viewport.
   The sale and the held orders read are the list case's own. The page is scrolled to the top before the notice arrives. */
test('ux-w2 R19: a stale notice on a long list, scrolled to the top, is inside the viewport', async ({ page }) => {
  const extra = Array.from({ length: 12 }, (_, i) => {
    const index = i + 1
    return {
      ...ORDER_TAKE,
      sku: `LONG-SKU-${index}`,
      name: `Long list card ${index}`,
      copies: [
        {
          ...ORDER_WALK_COPY,
          key: `6/${index}`,
          capture_id: `cap-long-${index}`,
          place: { ...ORDER_COPY_PLACE, label: `Box 6, Section 1, Card ${index}`, box: 6, index, slot: index, card: index },
        },
      ],
    }
  })
  const plan = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [{ ...ONE_OPEN_ORDER_PLAN.stops[0]!, takes: [ORDER_TAKE, ...extra] }],
    counts: { ...ONE_OPEN_ORDER_PLAN.counts, copies: 1 + extra.length },
  }
  await stubServer(page, [], { orders: ONE_OPEN_ORDER as unknown as typeof ONE_OPEN_ORDER, plan: plan as unknown as typeof ONE_OPEN_ORDER_PLAN })
  let holdNow = false
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/orders$/, async (route) => {
    if (!holdNow) return route.fallback()
    await held
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'orders_unavailable', message: 'The orders could not be read.' } }),
    })
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(view(page).locator('.ff-owed-card').first(), 'the list has Pick rows on screen').toBeVisible()
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  holdNow = true
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page).locator('.ff-owed-card').first(), 'the list is back').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  expect(await page.evaluate(() => window.scrollY), 'the page is scrolled to the top').toBe(0)
  const answered = page.waitForResponse(/\/orders$/)
  release()
  await answered
  await expect(view(page).locator('.ff-notice'), 'the stale notice is drawn on the list').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  expect(await page.evaluate(() => window.scrollY), 'the page is still at the top when the notice lands').toBe(0)
  await expectInViewport(page, view(page).locator('.ff-notice'), 'the stale notice on a long list scrolled to the top')
})

/* R19 (review #849): on a return, while the cards read has not answered, the count slot shows the last count, not the
   loading frame. Code reason (Fulfillment.tsx, the `cards === null` branch): it draws `todayFrame` and never `lastCount`. */
test('ux-w2 R19: on a return with the cards read held, the count slot shows the last count', async ({ page }) => {
  const owed = owedOrders(12)
  await stubServer(page, [], { orders: owed.orders as typeof ONE_OPEN_ORDER, plan: owed.plan as typeof ONE_OPEN_ORDER_PLAN })
  let holdNow = false
  let release: () => void = () => undefined
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/inventory$/, async (route) => {
    if (holdNow) await held
    await route.fallback()
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(view(page).getByText(/\b12\s+left\b/i).first(), 'the count reads 12 left on the first visit').toBeVisible()
  holdNow = true
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [], facet_cells: [] }) }))
  await page.evaluate(() => {
    window.location.hash = '#/gallery'
  })
  await page.evaluate(() => {
    window.location.hash = '#/fulfillment'
  })
  const track = view(page).locator('.ff-count-track')
  await expect(track, 'the count slot is drawn on the return').toBeVisible()
  const text = await track.evaluate((el) => (el as HTMLElement).innerText)
  expect(text, 'the return shows the last count, 12 left, while the cards read is held').toMatch(/\b12\s+left\b/i)
  release()
})

/* R19 (review #849, sixth): with the banner showing at the bottom of the page, the last list control is fully inside the
   viewport and not covered by the banner, with the receipt sheet open and then closed. */
test('ux-w2 R19: the last list control is not covered by the banner at the bottom of the page', async ({ page }) => {
  await openLongListBanner(page)
  // The last interactive element on the whole page, in document order, outside the banner and the sheet. Browse follows
  // the list, so at maximum scroll it is the element at the page's bottom edge, where the banner floats.
  const markLast = () =>
    page.evaluate(() => {
      document.querySelectorAll('[data-last-control]').forEach((el) => el.removeAttribute('data-last-control'))
      const main = document.querySelector('main.fulfillment')
      const found = Array.from(main?.querySelectorAll('button, a[href], input, select, textarea, [role="button"]') ?? []).filter((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && el.closest('.ff-notice, .ff-sheet') === null
      })
      found[found.length - 1]?.setAttribute('data-last-control', '')
    })
  const last = page.locator('[data-last-control]')
  await markLast()
  await expect(last, 'a last interactive element is on the page').toHaveCount(1)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expectNotCovered(page, last, 'at maximum scroll, with the receipt sheet open')
  await view(page).getByRole('button', { name: 'Dismiss this receipt' }).click()
  await expect(view(page).locator('.ff-sheet'), 'the receipt sheet is closed').toHaveCount(0)
  await settleAnimations(page)
  await markLast()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expectNotCovered(page, last, 'at maximum scroll, with the receipt sheet closed')
})

/* R19 (review #849, seventh): with the receipt sheet open and the page at its maximum scroll, opening the big photo and
   closing it moves nothing. The scroll position and the last interactive element's top stay where they were. */
test('ux-w2 R19: zooming the photo with the receipt sheet open moves neither the scroll nor the last control', async ({ page }) => {
  const SECOND = {
    ...ORDER_TAKE,
    sku: 'PIDGEOT-SKU',
    name: 'Pidgeot ex',
    copies: [{ ...ORDER_WALK_COPY, key: '3/26', capture_id: 'cap-pidgeot', place: { ...ORDER_COPY_PLACE, label: 'Box 3, Section 1, Card 26', index: 26, slot: 26, card: 26 } }],
  }
  const plan = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [{ ...ONE_OPEN_ORDER_PLAN.stops[0]!, takes: [ORDER_TAKE, SECOND] }],
    counts: { ...ONE_OPEN_ORDER_PLAN.counts, copies: 2 },
  }
  await stubServer(page, [], { orders: ONE_OPEN_ORDER as unknown as typeof ONE_OPEN_ORDER, plan: plan as unknown as typeof ONE_OPEN_ORDER_PLAN })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  // Pidgeot is sold first, so the receipt sheet is open; then Charizard's card is opened beside it.
  await openCard(page, 'Pidgeot ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(page.locator('.ff-sheet'), 'the receipt sheet is open').toBeVisible()
  await openCard(page, 'Charizard ex')
  await expect(page.locator('.ff-sheet'), 'the receipt sheet is still open with the card').toBeVisible()
  await settleAnimations(page)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const markLast = () => markLastControl(page)
  await markLast()
  const last = page.locator('[data-last-control]')
  await expect(last, 'a last interactive element is on the page').toHaveCount(1)
  const scrollBefore = await page.evaluate(() => window.scrollY)
  const lastBefore = await last.boundingBox()
  // This case checks layout across the zoom, not hit-testing. A Playwright click scrolls its target into view first, which
  // would move the page before the zoom opens, so both presses are plain DOM clicks with no scroll.
  await page.getByRole('button', { name: 'Show the photo bigger' }).evaluate((el) => (el as HTMLElement).click())
  await expect(page.locator('.ff-zoom'), 'the big photo is open').toBeVisible()
  // The case must cross the collapse: while the zoom is open the receipt sheet is content-visibility hidden, before close.
  await expect(page.locator('.ff-sheet'), 'the receipt sheet is content-visibility hidden while the zoom is open').toHaveCSS('content-visibility', 'hidden')
  await settleAnimations(page)
  await page.getByRole('button', { name: 'Close the big photo' }).evaluate((el) => (el as HTMLElement).click())
  await expect(page.locator('.ff-zoom'), 'the big photo is closed').toHaveCount(0)
  await settleLayout(page)
  await settleAnimations(page)
  const scrollAfter = await page.evaluate(() => window.scrollY)
  const lastAfter = await last.boundingBox()
  expect(Math.abs(scrollAfter - scrollBefore), `the scroll position holds: ${scrollBefore} before the zoom, ${scrollAfter} after`).toBeLessThanOrEqual(1)
  expect(lastBefore, 'the last control has a box before the zoom').not.toBeNull()
  expect(lastAfter, 'the last control has a box after the zoom').not.toBeNull()
  expect(Math.abs(lastAfter!.y - lastBefore!.y), 'the last control top holds through the zoom').toBeLessThanOrEqual(1)
})

/* R19 (review #849, sixth): the banner clears on a successful read at the bottom of the page, and nothing on screen moves.
   This case may already pass; it is the guard that the clearing never moves a control or a row. */
test('ux-w2 R19: the banner clears on a successful read at the bottom of the page and nothing moves', async ({ page }) => {
  const state = await openLongListBanner(page)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const control = view(page).getByRole('button', { name: /^Show the other / })
  const row = view(page).locator('.ff-owed-card').first()
  await settleAnimations(page)
  const scrollBefore = await page.evaluate(() => window.scrollY)
  const controlBefore = await control.boundingBox()
  const rowBefore = await row.boundingBox()
  state.failing = false
  await view(page).locator('.ff-notice').getByRole('button', { name: 'Try again' }).click()
  await expect(view(page).locator('.ff-notice'), 'the banner clears once the read succeeds').toHaveCount(0)
  await settleLayout(page)
  await settleAnimations(page)
  const scrollAfter = await page.evaluate(() => window.scrollY)
  const controlAfter = await control.boundingBox()
  const rowAfter = await row.boundingBox()
  expect(Math.abs(scrollAfter - scrollBefore), 'the page does not scroll when the banner clears').toBeLessThanOrEqual(1)
  expect(controlBefore, 'the control has a box before').not.toBeNull()
  expect(controlAfter, 'the control has a box after').not.toBeNull()
  expect(Math.abs(controlAfter!.y - controlBefore!.y), 'the last control does not move when the banner clears').toBeLessThanOrEqual(1)
  expect(rowBefore, 'the first row has a box before').not.toBeNull()
  expect(rowAfter, 'the first row has a box after').not.toBeNull()
  expect(Math.abs(rowAfter!.y - rowBefore!.y), 'the first row does not move when the banner clears').toBeLessThanOrEqual(1)
})

/* R19 (review #849, sixth): a banner the person dismissed shows again when a later re-read fails. Code reason
   (Fulfillment.tsx, `staleDismissed`): it resets only after a read succeeds, so a failure with no success between leaves it
   hidden unless the failure brings it back. The sale is the card-view case's own: refused as stale, card kept open. */
test('ux-w2 R19: a dismissed banner shows again when a later re-read fails', async ({ page }) => {
  await stubServer(page, [], { orders: ONE_OPEN_ORDER as unknown as typeof ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN as unknown as typeof ONE_OPEN_ORDER_PLAN })
  const state = { holdNow: false, failing: false }
  await ordersOnDemand(page, state, new Promise<void>(() => undefined))
  await page.route(/\/orders\/pull$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'over_fulfilled', message: 'The list no longer describes the store.' } }),
    }),
  )
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  state.failing = true
  const firstRead = page.waitForResponse(/\/orders$/)
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await firstRead
  const banner = view(page).locator('.ff-notice')
  await expect(banner, 'the banner shows after the first failed re-read').toBeVisible({ timeout: 5000 })
  await banner.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(banner, 'the banner is dismissed').toHaveCount(0)
  // The second re-read is awaited to its own answer, a failure, before the banner is looked for: the poll is bounded.
  const secondRead = page.waitForResponse(/\/orders$/)
  const pull = page.getByRole('button', { name: 'Pull' })
  await expect(pull, 'a changed list puts the copy back to Pull').toBeVisible()
  await pull.click()
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  const answer = await secondRead
  expect(answer.status(), 'the second re-read answers with the failure').toBe(500)
  await expect(banner, 'a later failed re-read shows the banner again').toBeVisible({ timeout: 5000 })
})
})
}

/* ux-w2 (nothing on screen moves unless the person moved it, on the card view). The stale notice is drawn below the card,
   so the photograph moves only if the notice arrives in a layout that pushes it. */
test('ux-w2: a failed refresh on the card view moves nothing once the stale notice arrives', async ({ page }) => {
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })
  await openCard(page, 'Charizard ex')
  // A PULL_STALE refusal (`over_fulfilled`) keeps the card open and sets the trouble line. Every write re-reads through
  // `afterWrite`, a refusal included. The re-read's orders read fails while `cards` stays loaded, so `ordersFailed` is set
  // and the stale notice draws on the open card. The case checks that the photograph keeps its box as the notice arrives,
  // because the person is looking at that card and a shift there moves what they are looking at.
  let failNow = false
  await page.route(/\/orders$/, async (route) => {
    if (!failNow) return route.fallback()
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'orders_unavailable', message: 'The orders could not be read.' } }),
    })
  })
  await page.route(/\/orders\/pull$/, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'over_fulfilled', message: 'The list no longer describes the store.' } }),
    })
  })
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  await settleAnimations(page)
  const photo = view(page).locator('.fulfillment-photo')
  await expect(photo, 'the card stays open').toBeVisible()
  const before = await photo.boundingBox()
  failNow = true
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page).locator('.ff-notice'), 'the stale notice is drawn after the failed refresh').toBeVisible()
  await settleLayout(page)
  await settleAnimations(page)
  const after = await photo.boundingBox()
  expect(before, 'the photograph has a box before the refresh').not.toBeNull()
  expect(after, 'the photograph has a box after the refresh').not.toBeNull()
  expect(Math.abs(after!.y - before!.y), 'the photograph does not move down or up').toBeLessThanOrEqual(1)
  expect(Math.abs(after!.x - before!.x), 'the photograph does not move sideways').toBeLessThanOrEqual(1)
  await expectInViewport(page, view(page).locator('.ff-notice'), 'the stale notice on the card view')
})

/* A pull the server refuses because the order was canceled, or its line stood down, after the list was
   read. The server answers 409 with that code and its own words, which name neither the order key nor the
   SKU (`server/capture_server.py`'s `_ORDER_CANCELED_WORDS` and `_LINE_STOOD_DOWN_WORDS`, copied here as test
   data). The screen says the card is no longer needed for the order and to put it back: never "try again",
   never "press again". The re-read then answers the order as it now stands, with no copy owed, so the card
   must not offer "Mark it sold" any more. */
const NO_LONGER_NEEDED = 'This card is no longer needed for this order. Put it back where you found it.'
const STOOD_AT = '2026-11-21T10:00:00+00:00'
const REFUSALS = [
  {
    code: 'order_canceled',
    message: 'This order was canceled. Put back any card you took for it.',
    after: {
      ...ONE_OPEN_ORDER,
      orders: ONE_OPEN_ORDER.orders.map((one) => ({ ...one, status: 'Canceled', open: false })),
    },
  },
  {
    code: 'line_stood_down',
    message: 'This card is no longer needed for this order. Put it back where you found it.',
    after: {
      ...ONE_OPEN_ORDER,
      orders: ONE_OPEN_ORDER.orders.map((one) => ({
        ...one,
        lines: one.lines.map((line) => ({ ...line, closed_at: STOOD_AT })),
      })),
    },
  },
]

/* Refuses the pull with the given refusal, and from then on answers the orders as the refusal left them. */
async function refusePulls(page: Page, refusal: (typeof REFUSALS)[number]): Promise<void> {
  /* Once the server has refused, its next answers are the order as the refusal left it. Routes
     registered later take precedence over `stubServer`'s, so these override the open-order answers. */
  let refused = false
  await page.route(/\/orders\/pull$/, (route) => {
    refused = true
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: refusal.code, message: refusal.message } }),
    })
  })
  await page.route(/\/orders$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(refused ? refusal.after : ONE_OPEN_ORDER),
    }),
  )
  await page.route(/\/orders\/walk-plan$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(refused ? EMPTY_PLAN : ONE_OPEN_ORDER_PLAN),
    }),
  )
}

for (const refusal of REFUSALS) {
  test(`a pull refused as ${refusal.code} says the card is no longer needed, never to try again, and offers no Mark it sold after the re-read`, async ({ page }) => {
    await openList(page, [], { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })
    await refusePulls(page, refusal)
    let reads = 0
    page.on('request', (request) => {
      if (request.method() === 'GET' && /\/orders$/.test(request.url())) reads += 1
    })
    await openCard(page, 'Charizard ex')
    await page.getByRole('button', { name: 'Pull' }).click()
    await expect(view(page)).toContainText('Pulled.')
    const readsBefore = reads
    await page.getByRole('button', { name: 'Mark it sold' }).click()
    await expect(
      view(page).locator('.ff-trouble'),
      `the ${refusal.code} refusal draws the card-no-longer-needed sentence`,
    ).toHaveText(NO_LONGER_NEEDED)
    await expect(
      view(page),
      `the ${refusal.code} refusal never tells him to try again or to press again`,
    ).not.toContainText(/try again|press mark it sold again/i)
    await expect.poll(
      () => reads,
      { message: `the list re-reads after the ${refusal.code} refusal` },
    ).toBeGreaterThan(readsBefore)
    await expect(
      view(page).getByRole('button', { name: 'Mark it sold' }),
      `after the re-read the ${refusal.code} card offers no Mark it sold`,
    ).toHaveCount(0)
  })

  test(`a pull refused as ${refusal.code} from a search result stays refused there after the re-read`, async ({ page }) => {
    const wire: Wire[] = []
    // `ex` finds two cards: Charizard, which the order asks for, and Pidgeot, the card beside it.
    await openSearch(page, 'ex', 2, wire, { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })
    await refusePulls(page, refusal)
    const refused = copyCard(page, 'Box 3, Section 1, Card 7')
    const other = copyCard(page, 'Box 3, Section 2, Card 1')
    const reread = page.waitForResponse(/\/orders$/)
    await sellCopy(page, 'Box 3, Section 1, Card 7')
    await reread

    const results = view(page).locator('.ff-results')
    await expect(results, `the ${refusal.code} refusal is not said in the search results`).toContainText(/no longer needed/i)
    await expect(results, 'the search results do not say to put the card back').toContainText(/put it back/i)
    await expect(refused.getByRole('button', { name: 'Pull' }), 'the refused copy offers Pull again').toHaveCount(0)
    await expect(refused.getByRole('button', { name: 'Mark it sold' }), 'the refused copy offers the sale again').toHaveCount(0)

    // The card beside it is untouched, and pressing on it does not bring the refused one back.
    await other.getByRole('button', { name: 'Pull' }).click()
    await expect(other).toContainText('Pulled.')
    await expect(refused.getByRole('button', { name: 'Pull' }), 'another press brought the refused Pull back').toHaveCount(0)
    expect(sales(wire), 'the refused copy was sold with no order').toHaveLength(0)
  })
}

/* ux-w2 gap-check self-proof. Two plain buttons that overlap are NOT a covered pair: the gap floor must fail them. The
   covered skip applies only when a fixed or sticky layer is on top of a control. */
test('ux-w2 gap check: two overlapping plain buttons fail the gap floor', async ({ page }) => {
  await page.setContent(
    '<!doctype html><html><body style="margin:0">' +
      '<button style="position:absolute;left:10px;top:10px;width:60px;height:60px">A</button>' +
      '<button style="position:absolute;left:30px;top:10px;width:60px;height:60px">B</button>' +
      '</body></html>',
  )
  await expect(fatTargets(page, 'overlap'), 'the overlapping pair is judged, not skipped').rejects.toThrow()
})

/* ux-w2 gap check. Two overlapping buttons that sit INSIDE a fixed sheet, or INSIDE a sticky bar, are the same
   container's own controls. The layer that contains them does not cover them, so both must fail the gap floor. */
test('ux-w2 gap check: overlapping buttons inside a fixed sheet fail the gap floor', async ({ page }) => {
  await page.setContent(
    '<!doctype html><html><body style="margin:0">' +
      '<div style="position:fixed;left:0;top:0;width:300px;height:200px">' +
      '<button style="position:absolute;left:10px;top:10px;width:60px;height:60px">A</button>' +
      '<button style="position:absolute;left:30px;top:10px;width:60px;height:60px">B</button>' +
      '</div></body></html>',
  )
  await expect(fatTargets(page, 'sheet overlap'), 'the pair inside the sheet is judged').rejects.toThrow()
})

test('ux-w2 gap check: overlapping buttons inside a sticky bar fail the gap floor', async ({ page }) => {
  await page.setContent(
    '<!doctype html><html><body style="margin:0">' +
      '<div style="position:sticky;top:0;width:300px;height:200px">' +
      '<button style="position:absolute;left:10px;top:10px;width:60px;height:60px">A</button>' +
      '<button style="position:absolute;left:30px;top:10px;width:60px;height:60px">B</button>' +
      '</div></body></html>',
  )
  await expect(fatTargets(page, 'bar overlap'), 'the pair inside the bar is judged').rejects.toThrow()
})

/* ux-w2 B23 (DESIGN.md Fulfillment). Asserts the count bar stays on screen as the list scrolls: it holds the "N Left" count
   beside the search, and it stays on screen as the list scrolls. The page is made tall here by a spacer under the search's
   own parent, so the scroll is real and the case cannot pass on a page too short to scroll. */
test('ux-w2 B23: the count bar with N Left and the search stay on screen after scrolling 2000px', async ({ page }) => {
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })
  await expect(view(page).getByText(/\b\d+\s+left\b/i).first(), 'the N Left count is drawn').toBeVisible()
  await expect(searchBox(page), 'the search is drawn').toBeVisible()
  await page.evaluate(() => {
    const spacer = document.createElement('div')
    spacer.setAttribute('data-ux-w2-spacer', '')
    spacer.style.height = '3000px'
    document.querySelector('.ff-column')?.appendChild(spacer)
  })
  await page.mouse.move(640, 450)
  await page.mouse.wheel(0, 2000)
  await expect
    .poll(() => page.evaluate(() => Math.max(window.scrollY, ...Array.from(document.querySelectorAll('*'), (el) => el.scrollTop))), {
      message: 'the page scrolled down 2000px',
    })
    .toBeGreaterThanOrEqual(1500)
  await expect(searchBox(page), 'the search stays on screen').toBeInViewport()
  await expect(view(page).getByText(/\b\d+\s+left\b/i).first(), 'the N Left count stays on screen').toBeInViewport()
})

/* ux-w2 B23. Each location card carries a small round ordinal badge in place of the "Pick N" label. */
test('ux-w2 B23: each owed card carries a round ordinal badge', async ({ page }) => {
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })
  const card = view(page).locator('.ff-owed-card', { hasText: 'Charizard ex' })
  await expect(card, 'the owed card is drawn').toHaveCount(1)
  const badge = card.locator('.card-locations-badge')
  await expect(badge, 'the ordinal badge is drawn').toBeVisible()
  const shape = await badge.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const radius = getComputedStyle(el).borderTopLeftRadius
    const px = radius.endsWith('%') ? (parseFloat(radius) / 100) * r.width : parseFloat(radius)
    return { w: r.width, h: r.height, px }
  })
  expect(Math.abs(shape.w - shape.h), 'the badge is square').toBeLessThanOrEqual(1)
  expect(shape.px, `the badge corners are round (radius ${shape.px}px on ${shape.w}px)`).toBeGreaterThanOrEqual(shape.w / 2 - 1)
})

/* D279: each owed card says how many copies to pull, as "2 of X", one copy included. The badges number every copy on
 * hand, so they are not the figure. */
test('each owed card says how many of that card to pull, and the figure falls as copies sell', async ({ page }) => {
  await openList(page, [], twoOrders({ [FIRST_ORDER]: 1, [SECOND_ORDER]: 1 }))
  const owedCard = view(page).locator('.ff-owed-card', { hasText: 'Eiscue' })
  await expect(owedCard, 'the card two copies are owed of does not say 2, with 3 on hand').toContainText(/(?<!\d)2 of Eiscue/)
  await expect(owedCard, 'the figure wears a label D279 rules out').not.toContainText(/\bpick\b|\bneed\b/i)
  await sellCopy(page, PAIR_FIRST)
  await expect(owedCard, 'a card one copy is owed of does not say 1').toContainText(/(?<!\d)1 of Eiscue/)
})

/* ux-w2 B23. The "Pick" heading and the "Pick N" row label are both removed. */
test('ux-w2 B23: no Pick heading and no "Pick N" row label on the list', async ({ page }) => {
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })
  const card = view(page).locator('.ff-owed-card', { hasText: 'Charizard ex' })
  await expect(card, 'the owed card is drawn, so the absence below is not vacuous').toHaveCount(1)
  await expect(page.getByRole('heading', { name: /^pick$/i }), 'no Pick heading').toHaveCount(0)
  await expect(page.getByRole('region', { name: /^pick$/i }), 'no Pick section').toHaveCount(0)
  await expect(card, 'no Pick N label on the row').not.toContainText(/pick\s+\d/i)
})

test("the owner's position treatment never reaches the Fulfiller", async ({ page }) => {
  /* ONE HELPER CALL, and that is a property of the helpers rather than a shortcut. `openSearch`
     calls `openList` itself, and `openList` calls `stubServer` — routing a page twice leaves the
     second stub unable to answer, so the heading never renders and the failure reads as a missing
     view. `openSearch` covers both surfaces in one navigation: the list is rendered on the way in
     and `.card-locations-place-large` is what the search results draw. */
  await openSearch(page, 'Eiscue', 2)

  /* THE FIREWALL, ASSERTED AS A CAUSE. `PositionLabel` redraws the position string for the
     OWNER's five sites — muted stacked path, promoted slot figure, interpuncts deleted. His
     labels must go on rendering the server string as plain text, floored by this file at >=32px
     with tabular figures, which D31 keeps unweakened.

     THE GUARD IS THE COMPONENT GRAPH, NOT A SELECTOR. `Fulfillment.tsx` and
     `CardLocations.tsx:FulfillerCard` do not import the component, so no `.position-*` rule can
     reach a node here — which is why stripping a class prefix cannot breach it and why lifting
     the call out of `OwnerCard` into a shared render path is the breach that would actually
     happen.

     THE REST OF THIS FILE ALREADY FIRES ON THAT BREACH, BY CONSEQUENCE: `BODY_FLOOR` would report
     sixteen nodes under 20px, because `.position-path` sets its own 11px and that wins over the
     container's 32px; and the `toHaveText` cases would fail on text that had become
     `BOX 2SECTION 19`, uppercased and de-dotted. Those are symptoms. This is the cause, so a
     breach names itself instead of being diagnosed from a font size. */
  await expect(view(page).locator('.position-parts')).toHaveCount(0)
  await expect(view(page).locator('.position-run')).toHaveCount(0)

  /* And his label is really on screen, so the count-zero above is a firewall rather than an empty
     view agreeing with everything. */
  await expect(view(page).locator('.card-locations-place-large')).not.toHaveCount(0)
})

test('N7 — the fold under a card says which box the rest are in by name, never the number', async ({
  page,
}) => {
  /* `inBoxes` (`Fulfillment.tsx`) composed "in Box 4" straight off `copy.place.box` — a raw
   * store number on the Fulfiller's own screen, the one persona D31 keeps the owner's every
   * position-numbering convention off of. Eiscue's second copy is box 4; the fixture's own
   * `searchAnswer` sends every `place.box_name` as `null` (unnamed), so a fixed box number
   * gone from the text is what a fix here looks like. */
  await openSearch(page, 'Eiscue', 2)
  const where = view(page).locator('.ff-more-where')
  await expect(where).toBeVisible()
  await expect(where).not.toContainText('Box 4')
  await expect(where).not.toContainText(/\bBox\b/)
})

test('the cards for sale are listed in box-walk order, and nothing else is listed', async ({
  page,
}) => {
  await openList(page)
  // Box then index: 1/3, 2/9, 3/7, 3/26, 4/2. The fixture is written in another order, so this
  // measures the sort rather than the object it came from — and the boxes are drawn in box
  // order too, so opening all of them leaves the rows in exactly the order he walks them.
  await expectWalk(page, WALK)
  // Captured, not for sale, and therefore not his to sell.
  // D218: `getByText` matches literal `textContent`, which no longer carries the seam — a dot
  // in this call would go vacuous (every place string looks like this to a raw substring match)
  // rather than red the moment the sold card leaked back in.
  await expect(page.getByText('Box 2Section 1Card 4')).toHaveCount(0)
  // For sale but unplaced: counted on screen, never dropped in silence.
  await expect(view(page)).toContainText('1 card for sale is not shown here')
})

/* THE ORDERS, WHICH ARE THE SCREEN'S FIRST ANSWER NOW. `POST /orders/walk-plan` resolves every
 * open order's own demand to every on-hand copy of each SKU, and those copies are drawn above
 * the boxes as "Cards to pick" -- one entry per SKU, "Pick N", and every copy the store holds,
 * NONE PRESELECTED (the owner's own ruling, 2026-09-23: "I shouldn't just see 2 cards that are
 * preselected. I should be told I need to pick 2, and here's where all the copies are." D212,
 * D93). This is the S1 defect's own test (UX-001): the screen used to build this list from
 * `GET /orders`'s `picks`, which have answered `[]` since 2026-09-16 -- so it showed a green
 * "No orders are waiting" while 71 open orders on the owner's real store owed 216 copies. This
 * case asserts the list ACTUALLY DRAWS what the orders owe, and it holds the whole floor table
 * to it, for the reason the file's header gives: the copy on a screen nobody renders is the
 * copy nobody proofreads.
 *
 * The rest of this file runs against a ledger with nothing open, which is the same screen with
 * that section absent; this case is the one that renders it.
 */
test('a card an open order owes is drawn with its N Left count and every copy the store holds, none preselected', async ({
  page,
}) => {
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })

  // The figure he reads first, and it counts copies rather than orders (B23: the "N Left" count).
  await expect(view(page).getByText(/\b1\s+left\b/i).first()).toBeVisible()

  /* The card is on screen WITHOUT opening a box: an order's demand is the list, and the boxes
     below it are the other way in. */
  const card = view(page).locator('.ff-owed-card', { hasText: 'Charizard ex' })
  // B23: the one copy owed carries its round ordinal badge in place of the "Pick N" label.
  const badge = card.locator('.card-locations-badge')
  await expect(badge, 'the copy owed carries a round ordinal badge').toHaveText('1')
  const round = await badge.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const radius = getComputedStyle(el).borderTopLeftRadius
    return Math.abs(r.width - r.height) <= 1 && (radius.endsWith('%') ? parseFloat(radius) >= 50 : parseFloat(radius) >= r.width / 2 - 1)
  })
  expect(round, 'the ordinal badge is round').toBe(true)
  /* NONE PRESELECTED: this is `CardLocations`' own copies list, the same one a search result
     draws, with a two-step Pull/Mark-sold control on the copy itself -- not a single card that
     opens on its own screen. D218: the seam is CSS now (`.ff-place-elem::before` /
     `.card-locations-place-large`'s own render), never part of `textContent`. */
  // `CardLocations`' own place text is the server's label, whole: box name, section, card within
  // the section, joined by commas (D259). No separator dot is typed into
  // it any more (D218), so none can reach the Fulfiller's screen.
  const placeLarge = card.locator('.card-locations-place-large')
  await expect(placeLarge).toHaveText('Box 3, Section 1, Card 7')
  expect(await placeLarge.textContent()).not.toMatch(/[·•]/)
  await expect(card.getByRole('button', { name: 'Pull' })).toBeVisible()
  await battery(page, 'cards to pick')

  // And pulling it sells THROUGH the order, so the owner's ledger counts it.
  await card.getByRole('button', { name: 'Pull' }).click()
  await card.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page)).toContainText('Marked sold.')
  // D193: the buyer's name leads, and the raw order id never stands alone.
  await expect(view(page)).toContainText(`Order ${ORDER_NUMBER}`)
  await battery(page, 'sold through an order')
})

/* SCREEN PASS F11: a card owed by several orders read "Pick 1 , 6 orders" -- the heading is a
 * flex row and its gap sat before the comma. The comma belongs to the text it ends. */
test('a card owed by two orders reads "2 orders" with no space before the comma', async ({ page }) => {
  const twoOrders = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [
      {
        ...ONE_OPEN_ORDER_PLAN.stops[0]!,
        takes: [{ ...ORDER_TAKE, for: [...ORDER_TAKE.for, { key: 'TCGplayer:OTHER-1', number: 'OTHER-1', buyer: 'Sam Second' }] }],
      },
    ],
  }
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: twoOrders })
  const owed = view(page).locator('.ff-owed-card', { hasText: 'Charizard ex' })
  // B23: the copy carries its round ordinal badge in place of the "Pick N" label.
  await expect(owed.locator('.card-locations-badge'), 'the copy carries a round ordinal badge').toHaveText('1')
  // The order count still reads beside it, and no stray space sits before a comma (SCREEN PASS F11).
  const said = await owed.evaluate((el) => (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim())
  expect(said, 'the card says it is owed by two orders').toMatch(/2 orders/)
  expect(said, 'no space before a comma').not.toMatch(/\s,/)
})

/* THE OWNER'S OWN CASE. `MULTI_PLAN`'s own comment has the ruling verbatim: two wanted,
 * three on hand, three different boxes -- and the screen must say "Pick 2" and offer every
 * one of the three, never two preselected copies standing in for the SKU. */
test('a SKU owed 2 with 3 copies on hand shows the 2 left count and every copy, none preselected', async ({
  page,
}) => {
  await openList(page, [], { orders: MULTI_ORDER, plan: MULTI_PLAN })

  // B23: the wanted count reads in the "N Left" count, not a "Pick 2" label on the card.
  await expect(view(page).getByText(/\b2\s+left\b/i).first(), 'the owed count reads 2 left').toBeVisible()

  const card = view(page).locator('.ff-owed-card', { hasText: 'Promising Future' })
  // ALL THREE, not two -- the wanted count never caps the copies list (D212, D93).
  await expect(card.locator('.card-locations-copy')).toHaveCount(3)
  // B23: each of the three copies carries its round ordinal badge, 1 to 3.
  await expect(card.locator('.card-locations-badge'), 'each copy carries its ordinal badge').toHaveText(['1', '2', '3'])
  // D279: the card says how many to pull, beside its name.
  await expect(card.locator('h2')).toHaveText('2 of Promising Future')
  await expect(card.locator('.card-locations-place-large')).toHaveText([
    'Box 1, Section 1, Card 5',
    'Box 2, Section 1, Card 9',
    'Box 4, Section 2, Card 2',
  ])

  // NONE PRESELECTED: every one of the three offers the same first-step control, none of
  // them already "Pulled." or otherwise singled out.
  await expect(card.getByRole('button', { name: 'Pull' })).toHaveCount(3)
  await expect(card.locator('.card-locations-copy', { hasText: 'Pulled.' })).toHaveCount(0)
  await battery(page, 'owed SKU with 3 copies')
})

/* THE SORT, PROVED AGAINST THE WIRE'S OWN DELIVERY ORDER, not against a fixture that already
 * happens to agree with it. `pipeline/walkplan.py:plan` sorts stops by the solver's own cost,
 * never by box number (`docs/specs/order-walk-plan.md` §7 — sections counted flat, boxes
 * free), so a plan naming Box 5 before Box 1 is a real, legal answer the solver can send.
 * This plan does exactly that; the screen must still draw Box 1 first. */
const WALK_ORDER_PLAN = {
  cost: 'sections',
  stops: [
    {
      key: 'box/5/section/1', box: 5, box_name: null, section: 1, section_name: null,
      pooled: false, game: null, game_display: null, order: 1,
      span: { start: 1, end: 10 }, box_total: 10,
      takes: [{
        sku: '9199010', name: 'Xerneas', number_display: null, set: null, rarity: null,
        condition: null, wanted: 1,
        for: [{ key: ORDER_KEY, number: ORDER_NUMBER, buyer: ORDER_BUYER }],
        copies: [{
          key: '5/1', state: 'identified', has_photo: true, capture_id: 'cap-x', cid: null,
          place: {
            label: 'Box 5, Section 1, Card 1', located: true, box: 5, index: 1, slot: 1,
            section: 1, card: 1, box_name: null, section_start: 1, section_end: 10,
            box_total: 10, fraction: 0.1, neighbors: null, section_gaps: 0,
          },
          here: true,
        }],
        listed: { pushed: 0, staged: 0, live: 0 }, sold_here: 0, live_as_of: null,
      }],
    },
    {
      key: 'box/1/section/1', box: 1, box_name: null, section: 1, section_name: null,
      pooled: false, game: null, game_display: null, order: 2,
      span: { start: 1, end: 10 }, box_total: 10,
      takes: [{
        sku: '9199011', name: 'Aerodactyl', number_display: null, set: null, rarity: null,
        condition: null, wanted: 1,
        for: [{ key: ORDER_KEY, number: ORDER_NUMBER, buyer: ORDER_BUYER }],
        copies: [{
          key: '1/1', state: 'identified', has_photo: true, capture_id: 'cap-a', cid: null,
          place: {
            label: 'Box 1, Section 1, Card 1', located: true, box: 1, index: 1, slot: 1,
            section: 1, card: 1, box_name: null, section_start: 1, section_end: 10,
            box_total: 10, fraction: 0.1, neighbors: null, section_gaps: 0,
          },
          here: true,
        }],
        listed: { pushed: 0, staged: 0, live: 0 }, sold_here: 0, live_as_of: null,
      }],
    },
  ],
  shortfall: [],
  counts: { stops: 2, boxes: 2, copies: 2, sections_considered: 2, sections_candidate: 2, exact: true, solve_ms: 2 },
}

test('two owed cards delivered out of walk order are drawn IN walk order', async ({ page }) => {
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: WALK_ORDER_PLAN })
  // The wire named Box 5 (Xerneas) before Box 1 (Aerodactyl); the screen draws Box 1 first.
  await expect(view(page).locator('.ff-owed-card h2')).toHaveText(['1 of Aerodactyl', '1 of Xerneas'])
})

/* `compareNullable`'s own case: a box the server COULD NOT COUNT answers `section: null,
 * card: null` on an on-hand copy (`Place`'s own type comment — null there means "the server
 * could not count", not "departed", which is a different field entirely). Both copies sit in
 * the same box, so the sort falls through to the section comparator, where the old
 * `Infinity - Infinity` read as `NaN` — `0 || NaN || ...`, the LAST term in the chain
 * returning `NaN` straight to `Array.sort`. This never throws either way; what it proves is
 * the ORDER: the countable section sorts first, the uncounted one after it, not whatever a
 * `NaN` comparator would have left standing. */
const UNCOUNTED_SECTION_PLAN = {
  cost: 'sections',
  stops: [
    {
      key: 'box/6/section/degraded', box: 6, box_name: null, section: null, section_name: null,
      pooled: false, game: null, game_display: null, order: 1,
      span: null, box_total: 0,
      takes: [{
        sku: '9199020', name: 'Uncounted', number_display: null, set: null, rarity: null,
        condition: null, wanted: 1,
        for: [{ key: ORDER_KEY, number: ORDER_NUMBER, buyer: ORDER_BUYER }],
        copies: [{
          key: '6/9', state: 'identified', has_photo: true, capture_id: 'cap-u', cid: null,
          place: {
            label: 'Box 6 · departed', located: true, box: 6, index: 9, slot: null,
            section: null, card: null, box_name: null, section_start: 1, section_end: null,
            box_total: 0, fraction: null, neighbors: null, section_gaps: null,
          },
          here: true,
        }],
        listed: { pushed: 0, staged: 0, live: 0 }, sold_here: 0, live_as_of: null,
      }],
    },
    {
      key: 'box/6/section/1', box: 6, box_name: null, section: 1, section_name: null,
      pooled: false, game: null, game_display: null, order: 2,
      span: { start: 1, end: 10 }, box_total: 10,
      takes: [{
        sku: '9199021', name: 'Countable', number_display: null, set: null, rarity: null,
        condition: null, wanted: 1,
        for: [{ key: ORDER_KEY, number: ORDER_NUMBER, buyer: ORDER_BUYER }],
        copies: [{
          key: '6/2', state: 'identified', has_photo: true, capture_id: 'cap-c', cid: null,
          place: {
            label: 'Box 6, Section 1, Card 2', located: true, box: 6, index: 2, slot: 2,
            section: 1, card: 2, box_name: null, section_start: 1, section_end: 10,
            box_total: 10, fraction: 0.2, neighbors: null, section_gaps: 0,
          },
          here: true,
        }],
        listed: { pushed: 0, staged: 0, live: 0 }, sold_here: 0, live_as_of: null,
      }],
    },
  ],
  shortfall: [],
  counts: { stops: 2, boxes: 1, copies: 2, sections_considered: 2, sections_candidate: 2, exact: true, solve_ms: 2 },
}

test('a copy whose section could not be counted sorts after a countable one in the same box, and never crashes the sort', async ({
  page,
}) => {
  // Delivered uncounted-first on the wire, same as the walk-order case above.
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: UNCOUNTED_SECTION_PLAN })
  await expect(view(page).locator('.ff-owed-card h2')).toHaveText(['1 of Countable', '1 of Uncounted'])
})

/* A card the same order also claims, reached by browsing a box instead of through "Cards to
 * pick" -- the walk-in case (`claim`, `Fulfillment.tsx`): a copy an order is waiting for is
 * sold through the order however he reaches it. This is also where "No name" is asserted now:
 * the buyer's name is not drawn on the owed card itself (D212 -- the card is fungible, not
 * "for" one buyer to look at), but the card he opens from a box still says which order is
 * waiting, so he can match the packing slip. */
test('a card an order is waiting for still says which order, opened from a box', async ({
  page,
}) => {
  const noBuyerOrder = {
    ...ONE_OPEN_ORDER,
    orders: [{ ...ONE_OPEN_ORDER.orders[0], buyer: null }],
  }
  const noBuyerPlan = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [
      { ...ONE_OPEN_ORDER_PLAN.stops[0]!, takes: [{ ...ORDER_TAKE, for: [{ ...ORDER_TAKE.for[0]!, buyer: null }] }] },
    ],
  }
  await openList(page, [], { orders: noBuyerOrder, plan: noBuyerPlan })
  await openCard(page, 'Charizard ex')
  await expect(view(page)).toContainText('For No name')
  await expect(view(page).locator('.ff-card-order-id')).toContainText(ORDER_NUMBER)
  await expect(view(page).locator('.fulfillment-photo')).toBeVisible()
  await battery(page, 'card for an order, no buyer name')
})

/* fulfiller.md finding 5, restated for D212: "8 things on this order are not in the boxes"
 * named a real gap and answered nothing. UX-001's own direction: "if the screen cannot place a
 * copy, it says how many" -- a SKU the store holds none of at all is `plan.shortfall`, drawn as
 * a warm note beside the figure rather than a dead end, and `noWayOut` inside `battery` still
 * asserts nothing here routes him off this screen. */
test('a SKU the boxes cannot fill at all gets a count, not a dead end', async ({ page }) => {
  await openList(page, [], { orders: ORDER_WITH_ELSEWHERE, plan: ORDER_WITH_ELSEWHERE_PLAN })
  await expect(view(page)).toContainText('8 unlocated')
  await battery(page, 'order with a shortfall SKU')
})

/* F5 verbiage cut (row 191, verdict DELETE): the placeholder these two tests defended
 * ("For example, <a real card's name>", drawn from `cards` so no fixed name like
 * "Charizard" could misname the store) is gone outright. The field label above it already
 * says what to type (row 190: "Type the name of the card" -> "Search"), so the reviewer
 * judged the worked example a nicety, not a thing the Fulfiller needs to operate the
 * field. Both tests — the "real card, not a fixed example" case and the 390px ellipsis
 * case UX-055 fixed — tested a placeholder that no longer exists, so they are deleted with
 * it rather than updated to assert an empty string. */

/* UX-101: this screen has no shell (D5), so the owner's own `?` sheet (`App.tsx`) cannot open
 * here at all -- and the dead `/` row that once claimed otherwise for this screen is deleted
 * from `App.tsx`'s own `SHORTCUTS` table. This is the screen's own small answer to `?`,
 * proved end to end: it opens, it names what this screen actually takes, and it closes. */
test('"?" opens this screen\'s own keyboard reference, and closes it again', async ({ page }) => {
  await openList(page)
  // Unscoped, not `view(page)`: the kit's `Modal` (`kit/overlay.tsx`) portals to
  // `document.body`, a sibling of `main.fulfillment` and not a descendant of it.
  await expect(page.locator('.ff-keys')).toHaveCount(0)

  await page.keyboard.press('?')
  const sheet = page.locator('.ff-keys')
  await expect(sheet).toBeVisible()
  await expect(sheet).toContainText('Esc')
  await expect(sheet).toContainText('Close the enlarged photograph')
  await expect(sheet, 'the U row does not read "Undo the sale"').toContainText('Undo the sale')
  // THE MODAL'S OWN ENTRANCE ANIMATION (`bn-dialog-in`/`bn-sheet-up`, kit.css) SCALES AND
  // TRANSLATES IT IN over `--bn-t-slow` — a transform, so `getBoundingClientRect()` reads the
  // TRANSIENT painted size mid-animation, not the settled one. `toBeVisible()` above passes
  // from the animation's first frame, well before that. Measured: the Close button's own
  // 44px floor read 43.79px under load, mid-scale. `settleMotion` (`motionSettled.ts`) is the
  // fix `orders.spec.ts`'s D313 guard already uses for the same shape of reading.
  await settleMotion(page)
  // THE FLOOR TABLE REACHES THE SHEET TOO — its key caps and text are on screen exactly
  // like any other card, and `battery` holds them to the same nine rows while it is open.
  await battery(page, 'keyboard shortcuts sheet')

  await page.keyboard.press('Escape')
  await expect(page.locator('.ff-keys')).toHaveCount(0)

  // And the close button works the same way.
  await page.keyboard.press('?')
  await expect(page.locator('.ff-keys')).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('.ff-keys')).toHaveCount(0)
})

/* THE ZOOM AND THE "?" SHEET ARE BOTH REACHABLE AT ONCE — zoom a photo, then press "?" — and
 * before this test neither knew about the other. The zoom answered its own Escape with a
 * plain `document` listener; the kit `Modal`'s own listener is on `window`, in the CAPTURE
 * phase, and stops the event once it decides it is the top layer — which it always was,
 * being the only thing on the kit's stack. So Escape closed the sheet BEHIND the photo and
 * the photo, visually on top the whole time, never moved: a real regression, since the
 * screen never told him which of the two his key press had just answered.
 *
 * Both now join the kit's one stack (`kit/overlay.tsx`) through `useOverlayLayer`, so the
 * sheet — opened SECOND — is the one Escape closes first, and paints above the zoom for the
 * same reason: a stack position, not a class-wide constant, decides both. */
test('a zoomed photo and the "?" sheet share one Escape and one order, and each gives focus back', async ({
  page,
}) => {
  await openList(page)
  await openCard(page, 'Charizard ex')
  const photoBtn = view(page).getByRole('button', { name: 'Show the photo bigger' })
  await photoBtn.click()
  const zoomEl = page.locator('.ff-zoom')
  await expect(zoomEl).toBeVisible()
  await expect(zoomEl).toBeFocused()

  await page.keyboard.press('?')
  const sheet = page.locator('.ff-keys')
  await expect(sheet).toBeVisible()
  // BOTH REACHABLE: opening the sheet did not close the photo behind it.
  await expect(zoomEl).toBeVisible()

  // THE SHEET OPENED LAST, SO IT PAINTS ON TOP — read off the two layers' own z-index
  // rather than a point on screen, which is what `useOverlayLayer` actually sets.
  const [zoomZ, sheetZ] = await Promise.all([
    zoomEl.evaluate((el) => Number(window.getComputedStyle(el).zIndex)),
    sheet.evaluate((el) => Number(window.getComputedStyle(el).zIndex)),
  ])
  expect(sheetZ, `zoom z-index ${zoomZ}, sheet z-index ${sheetZ}`).toBeGreaterThan(zoomZ)

  // FIRST ESCAPE closes the sheet — the shared stack's own top — and gives focus back to
  // the photo, which is what had focus the moment "?" opened it.
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(zoomEl).toBeVisible()
  await expect(zoomEl).toBeFocused()

  // SECOND ESCAPE closes the zoom, now the stack's own top on its own, and gives focus back
  // to the card's own photo button.
  await page.keyboard.press('Escape')
  await expect(zoomEl).toHaveCount(0)
  await expect(photoBtn).toBeFocused()
})

/* ONE COLUMN FOR THE KEYS, MEASURED — a `display: grid` on each `<li>` looked right and was
 * not: grid tracks size PER CONTAINER, so "Esc" (3 characters) and "?" (1) each sized their
 * OWN first column, and the two rows' sentences landed about 18px apart (612 vs 594 at
 * 1440px). `.ff-keys-key`'s fixed `width` is the fix; this is what proves it, at both a
 * width where the dialog is centered (1440) and one where it is a full-bleed bottom sheet
 * (390) — the two layouts this sheet actually draws. THREE ROWS SINCE UN-10
 * (`docs/specs/undo.md` §11.3): `U`, undo the sale, joined `Esc` and `?`. */
async function keysSentenceXs(page: Page): Promise<number[]> {
  await page.keyboard.press('?')
  // Unscoped: the kit's `Modal` portals `.ff-keys` to `document.body`, not into `main.fulfillment`.
  const rows = page.locator('.ff-keys-list li .fulfillment-say')
  await expect(rows).toHaveCount(3)
  // The Modal's own entrance animation transforms the whole panel; an x read mid-scale is a
  // transient one, not the settled layout this test is about (see the comment beside the
  // other `settleMotion` call above).
  await settleMotion(page)
  return rows.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().x))
}

test('the keyboard sheet\'s three rows start their sentences at the same x — 1440px', async ({
  page,
}) => {
  await setViewport(page, { width: 1440, height: 900 })
  await openList(page)
  const xs = await keysSentenceXs(page)
  for (const x of xs.slice(1)) expect(Math.abs(x - xs[0]!), `sentence x per row: ${xs.join(', ')}`).toBeLessThan(1)
})

test('the keyboard sheet\'s three rows start their sentences at the same x — 390px', async ({
  page,
}) => {
  await setViewport(page, { width: 390, height: 844 })
  await openList(page)
  const xs = await keysSentenceXs(page)
  for (const x of xs.slice(1)) expect(Math.abs(x - xs[0]!), `sentence x per row: ${xs.join(', ')}`).toBeLessThan(1)
})

test(`every text node is at least ${BODY_FLOOR}px, on the list and on the card`, async ({
  page,
}) => {
  await openList(page)
  await noSmallText(page, 'list')
  await openCard(page, 'Charizard ex')
  await noSmallText(page, 'card')
  // The step the fill moves on. Also the state where a stray key chip would show up: the
  // pull-confirm draws one at 10px when it is given a keyHint, and his screens are touch and
  // show none — this walk is what would catch one being passed.
  await page.getByRole('button', { name: 'Pull' }).click()
  await noSmallText(page, 'pulled')
})

test(`every text run clears ${CONTRAST_FLOOR}:1 against its own ground`, async ({ page }) => {
  await openList(page)
  await noThinContrast(page, 'list')
  await openCard(page, 'Charizard ex')
  await noThinContrast(page, 'card')
  await page.getByRole('button', { name: 'Pull' }).click()
  await noThinContrast(page, 'pulled')
})

/* "Position label: font-size >= 32px, tabular figures", wherever one is drawn.
 *
 * A HELPER RATHER THAN A CLOSURE INSIDE ONE TEST, because there are now two stylesheets
 * drawing a position label into this view — `.fulfillment-place` on the browse list and the
 * card panel, and `.card-locations-place-large` on a searched copy. The row of the table is
 * one row; a second copy of the probe below would be a second place for it to be relaxed. */
async function bigTabularPlaces(
  page: Page,
  where: string,
  selector = '.fulfillment-place',
): Promise<void> {
  {
    const places = view(page).locator(selector)
    const count = await places.count()
    expect(count, `${where}: no position label on screen`).toBeGreaterThan(0)

    for (let index = 0; index < count; index += 1) {
      const place = places.nth(index)
      /* EVERY PART OF THE LABEL, not just its container: the words and the figure are separate
         elements now, and a figure shrunk inside a 32px block is the regression the row of the
         table is about. The container's own size is measured first, then every span in it. */
      const sizes = await place.evaluate((node) => {
        const read = (element: Element) =>
          Number.parseFloat(window.getComputedStyle(element).fontSize)
        return [read(node), ...[...node.querySelectorAll('*')].map(read)]
      })
      for (const size of sizes) {
        expect(size, `${where}: position label ${index}`).toBeGreaterThanOrEqual(PLACE_FLOOR)
      }

      /* Tabular figures, measured rather than asserted from the font name.
       *
       * docs/DESIGN.md's reason for giving every number to Martian Mono is that a position
       * "must not shift width between cards — which a mono gives for free rather than by
       * remembering to set `tnum`". So the property to check is the width, not the family: a
       * probe carrying the label's own computed font renders two digit strings of equal
       * length and they must measure the same. This also survives the font failing to load,
       * because the fallback in the token is `monospace` and a proportional fallback is
       * exactly the regression worth catching. */
      const widths = await place.evaluate((node) => {
        /* MEASURED ON THE ELEMENT THAT CARRIES THE DIGITS. The label is drawn in parts now —
           the words in one span and the figure in another — so the font that renders `17` is
           the figure's, not the container's. A probe wearing the container's style would be
           measuring a string this screen never draws.

           AND `font-variant-numeric` IS COPIED, which the shorthand does not carry. The label
           is set in the display face with `tabular-nums` rather than in a mono, so a probe
           that dropped the property would report a proportional face and fail a screen that
           is fine. What is asserted is unchanged and is still the thing the table asks for:
           two digit strings of equal length measure the same width. */
        const digits = node.querySelector('.ff-place-num') ?? node
        const style = window.getComputedStyle(digits)
        const probe = document.createElement('span')
        probe.style.font = style.font
        probe.style.fontFamily = style.fontFamily
        probe.style.fontSize = style.fontSize
        probe.style.fontWeight = style.fontWeight
        probe.style.fontVariantNumeric = style.fontVariantNumeric
        probe.style.fontFeatureSettings = style.fontFeatureSettings
        probe.style.letterSpacing = style.letterSpacing
        probe.style.position = 'absolute'
        probe.style.whiteSpace = 'pre'
        document.body.appendChild(probe)
        const measure = (text: string) => {
          probe.textContent = text
          return probe.getBoundingClientRect().width
        }
        const out = { ones: measure('11111111'), mixed: measure('10473608') }
        probe.remove()
        return out
      })
      expect(
        Math.abs(widths.ones - widths.mixed),
        `${where}: label ${index} shifts width between digits, so it is not tabular`,
      ).toBeLessThan(0.5)
    }
  }
}

test(`every position label is at least ${PLACE_FLOOR}px and set in tabular figures`, async ({
  page,
}) => {
  await openList(page)
  await openEveryBox(page)
  await bigTabularPlaces(page, 'list')
  await openCard(page, 'Charizard ex')
  await bigTabularPlaces(page, 'card')
})

/* fulfiller.md finding 6 / the plan's item 8: at exactly 768px the two-column layout gave the
 * 380px photo column priority and left the 32px-floor position label ("Box 3 · Section 1 ·
 * Card 7") only ~300px to draw in, wrapping it to three cramped lines. NEITHER `WIDTHS` entry
 * above is 768 -- 1280 and 375 both miss it -- so this is a viewport this suite never took
 * before. The fix moved the two-column breakpoint to 900px (the ladder's own step, not a new
 * one); 768-899 now draws the place at the page's full width, the same single-column layout
 * the phone already uses. */
test('the position label does not wrap to three lines at 768px', async ({ page }) => {
  await setViewport(page, { width: 768, height: 1024 })
  // Browsed from a box, not from an order: `.fulfillment-place-large` is the single-card
  // panel's own class, unchanged by the Owed rebuild, and drawn on every card that flow opens
  // regardless of whether an order is waiting for it.
  await openList(page)
  await openCard(page, 'Charizard ex')
  const place = view(page).locator('.fulfillment-place-large')
  await expect(place).toBeVisible()
  const lines = await place.evaluate((node) => {
    const style = window.getComputedStyle(node)
    const lineHeight = parseFloat(style.lineHeight)
    return Math.round(node.getBoundingClientRect().height / lineHeight)
  })
  expect(lines, 'position label line count at 768px').toBeLessThanOrEqual(2)
})

/* THE COORDINATOR'S OWN CHECK ON THIS FIX: 820px is one of the three widths docs/DESIGN.md's
 * "Verifying a screen" section names, and a first attempt at this fix moved the breakpoint to
 * exactly 820px -- which measured fine on the store's ORDINARY labels and still wrapped to
 * three lines on the longest one the store can emit ("Box 9999, Section 99, Card 50000":
 * a 50,000-card target, in one undeclared box with no dividers,
 * D10 -- so a single section holding that many cards is a real shape and not a fabricated
 * string). The breakpoint moved again, to 900 -- the ladder's own "a two-column body becomes
 * one" step -- specifically because 900 clears this label at two lines where 820 did not. */
test('the longest label the store can emit does not wrap to three lines at 820px', async ({
  page,
}) => {
  const MAX_LABEL = 'Box 9999, Section 99, Card 50000'
  // Drawn on an owed card's own copy now (`CardLocations`' `.card-locations-place-large`),
  // since that is the live path a long label reaches this screen through — the Owed section
  // draws every on-hand copy of a SKU, ranked, and the label is whatever the store composed
  // for that copy's position.
  const maxLabelPlan = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [
      {
        ...ONE_OPEN_ORDER_PLAN.stops[0]!,
        takes: [
          {
            ...ORDER_TAKE,
            copies: [{ ...ORDER_WALK_COPY, place: { ...ORDER_WALK_COPY.place, label: MAX_LABEL } }],
          },
        ],
      },
    ],
  }
  await setViewport(page, { width: 820, height: 1024 })
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: maxLabelPlan })
  const place = view(page).locator('.card-locations-place-large')
  await expect(place).toHaveText(MAX_LABEL)
  const lines = await place.evaluate((node) => {
    const style = window.getComputedStyle(node)
    const lineHeight = parseFloat(style.lineHeight)
    return Math.round(node.getBoundingClientRect().height / lineHeight)
  })
  expect(lines, 'maximal position label line count at 820px').toBeLessThanOrEqual(2)
})

/* mobile.md finding 3: a phone laid flat (844x390) kept the landing list at its narrow
 * `--ff-col` (720px) centered under an 844px-wide, 390px-tall viewport -- the width he has
 * the most of on the orientation where he has the least height to scroll through. This does
 * not claim the whole scroll problem is gone (a real side-by-side reflow is a larger change
 * than this batch), only that the column stops wasting the width it already has. */
test('the landing column widens in short landscape rather than staying at the narrow column width', async ({
  page,
}) => {
  await setViewport(page, { width: 844, height: 390 })
  await openList(page)
  const column = view(page).locator('.ff-column')
  const width = await column.evaluate((node) => node.getBoundingClientRect().width)
  expect(width, 'landing column width at 844x390').toBeGreaterThan(720)
})

/* Measured at two widths, and the narrow one is not padding on the test.
 *
 * This is the default view on his device, which the project has never said is a desktop —
 * D13 puts the OWNER in a desktop browser and says only that the two devices share one truth
 * through the server. Measured at 1280 alone, the photo cleared the floor with room to spare
 * while a 375px phone rendered it at 311px: under the floor, on the device most likely to be
 * his, invisible to a suite that only ever looked at one viewport. The 375 is an iPhone SE
 * and a mini, which is the narrowest thing worth designing for and the case that failed. */
const WIDTHS = [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'phone', width: 375, height: 812 },
]

for (const screen of WIDTHS) {
  test(`the card photo is at least ${PHOTO_FLOOR}px on its short edge — ${screen.name}`, async ({
    page,
  }) => {
    await setViewport(page, { width: screen.width, height: screen.height })
    await openList(page)
    await openCard(page, 'Charizard ex')

    const painted = await paintedPhoto(page)
    // A broken image still has a layout box, so the box alone cannot say whether there is a
    // photograph in it. This is the difference between measuring a CSS rule and measuring a
    // card.
    expect(painted.natural, 'the photo did not decode, so nothing was measured').toBeGreaterThan(0)
    expect(
      Math.round(Math.min(painted.width, painted.height)), // whole pixels: a 9:16 box lays out 568.875 tall
      `painted short edge at ${screen.width}px`,
    ).toBeGreaterThanOrEqual(PHOTO_FLOOR)
  })

  test(`the floors hold on the card at ${screen.name} width`, async ({ page }) => {
    await setViewport(page, { width: screen.width, height: screen.height })
    await openList(page)
    await fatTargets(page, `${screen.name} list`)
    await openCard(page, 'Charizard ex')
    await noSmallText(page, `${screen.name} card`)
    await fatTargets(page, `${screen.name} card`)
  })
}

test(`every tap target is at least ${TARGET_FLOOR}x${TARGET_FLOOR}px and ${GAP_FLOOR}px from its neighbours`, async ({
  page,
}) => {
  await openList(page)
  await fatTargets(page, 'list')
  await openCard(page, 'Charizard ex')
  await fatTargets(page, 'card')
  await page.getByRole('button', { name: 'Pull' }).click()
  await fatTargets(page, 'pulled')
})

test('no destructive action and no route out is reachable from any screen of this view', async ({
  page,
}) => {
  const wire: Wire[] = []
  const mood: Mood = {}
  await openList(page, wire, mood)
  await noWayOut(page, 'list')

  await openCard(page, 'Charizard ex')
  await noWayOut(page, 'card')

  await page.getByRole('button', { name: 'Pull' }).click()
  await noWayOut(page, 'pulled')

  // And the view itself writes nothing until he presses the one thing it offers.
  expect(wire, 'the view wrote to the server without being asked').toEqual([])

  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page)).toContainText('Marked sold.')
  await noWayOut(page, 'sold')
})

test(`undo is offered on every mark-sold and stays for at least ${UNDO_FLOOR_MS / 1000}s`, async ({
  page,
}) => {
  await page.clock.install()   // before the first navigation; see the note at the wait below
  const wire: Wire[] = []
  await openList(page, wire)

  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  // The copy rule, asserted rather than assumed: the button that says Pull produces a
  // confirmation that says Pulled.
  await expect(view(page)).toContainText('Pulled.')

  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page)).toContainText('Marked sold.')
  expect(wire.map((call) => call.undo), 'the sale reached the server as a sale').toEqual([false])
  expect(wire[0]!.url, 'the sale named the card').toContain('/inventory/3/7/sold')

  const undo = receiptFor(page, 'Box 3, Section 1, Card 7').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  // The sold card leaves the list while the sale stands, and stays gone across the re-read
  // the sale triggers — the stub store moved with the sale, so this is the server agreeing.
  await expect(page.getByRole('button', { name: 'Charizard ex' })).toHaveCount(0)

  /* A FAKE CLOCK, ADVANCED PAST THE FLOOR, AND THIS COMMENT ARGUED THE OPPOSITE UNTIL
   * 2026-09-11 (D136). It said real time was the point: that the control has to survive ten
   * seconds of a React re-render, a timer and whatever else the page does, and that a fake
   * clock proves the arithmetic instead. The owner ruled the sleep may go, and the reasoning
   * that lets it go is that `runFor` fires EVERY timer the page holds inside the span — the
   * 500ms tick that redraws the receipt's seconds, the expiry timeout that would take the
   * control away, and each re-render those cause — in order, with `Date.now()` moving in step.
   * What it no longer proves is that wall time passes, and that is the browser's promise, not
   * this screen's. The clock starts at the real time and is never set, only advanced, so the
   * dates this view draws are today's. Mutation-tested: with the window cut to five seconds in
   * Fulfillment.tsx this assertion fails on the faked wait exactly as it did on the real one. */
  await page.clock.runFor(UNDO_FLOOR_MS + 500)
  await expect(undo, `undo left before ${UNDO_FLOOR_MS}ms`).toBeVisible()

  await undo.click()
  // It undoes: the sale is withdrawn at the server and the card is back where he can find it.
  await expect(page.getByRole('button', { name: 'Charizard ex' })).toBeVisible()
  // A sale then a reversal, in that order, on the one route that takes both.
  expect(wire.map((call) => call.undo), 'the withdrawal reached the server').toEqual([false, true])
  // Back in box-walk order rather than appended: he walks the boxes in this order.
  await expectWalk(page, WALK)
})

/* "Undo present on EVERY mark-sold" — the word that was not honoured, and the two ways it
 * was not. A real order pull is two or three cards in a row, so both of these are the
 * ordinary flow rather than an edge case.
 */

test('a second sale does not take the first sale undo away', async ({ page }) => {
  /* THE OPUS REVIEW ROUND, FINDING #1: standing BOTH receipts in the SHEET at once is the
   * defect it caught — the sheet grew one panel per sale and covered the next card, forever,
   * since there is no clock to end it. What this case still asks for is unchanged: neither
   * sale's Undo may vanish. The rebuilt door for the older one is `ff-done`, "Pulled today" —
   * every sale but the newest stands there, each with its own Undo, which is where this case
   * now looks for the first sale's. */
  const wire: Wire[] = []
  await openList(page, wire)

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(receiptFor(page, 'Box 3, Section 1, Card 7')).toBeVisible()

  await openCard(page, 'Iono')
  await sellOpenCard(page)

  // The sheet draws only the newest. The older one's own Undo did not vanish — it moved to
  // "Pulled today", the door the sheet's own comment always named.
  const doneRow = view(page).locator('.ff-done-row', { hasText: 'Charizard ex' })
  const second = receiptFor(page, 'Box 1, Section 1, Card 3')
  await expect(doneRow.getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(second.getByRole('button', { name: 'Undo' })).toBeVisible()

  // The older one still works, and reaches the server for the card it names rather than for
  // the most recent sale.
  await doneRow.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Charizard ex' })).toBeVisible()
  expect(wire.at(-1)!.undo, 'the last call was a reversal').toBe(true)
  expect(wire.at(-1)!.url, 'the reversal named the older card').toContain('/inventory/3/7/sold')
  // And the newer sale is untouched: still sold, still offering its own undo.
  await expect(page.getByRole('button', { name: 'Iono' })).toHaveCount(0)
  await expect(second.getByRole('button', { name: 'Undo' })).toBeVisible()
})

/** Two sales, Charizard and then Iono, and the X on Iono's receipt. */
async function sellTwoAndCloseReceipt(page: Page): Promise<void> {
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt')).toHaveCount(1)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt-name')).toHaveText('Iono')
  await expect(view(page).locator('.ff-receipt')).toHaveCount(1)
  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
}

/* A TAB LEFT OPEN OVERNIGHT. Every pull keeps its row and its Undo, which has no clock, and the words over yesterday's
   pulls stop saying today. */
for (const [season, evening] of [
  ['winter', '2026-12-22T20:00:00-06:00'],
  ['summer', '2026-06-23T20:00:00-05:00'],
] as const) {
  test(`pulls left on screen past midnight keep their Undo and are headed as earlier, ${season}`, async ({ page }) => {
    await page.clock.install({ time: new Date(evening) })
    await openList(page)
    await sellTwoAndCloseReceipt(page)
    const rows = ['Charizard ex', 'Iono'].map((name) => view(page).locator('.ff-done-row', { hasText: name }))
    for (const row of rows) await expect(row.getByRole('button', { name: 'Undo' })).toBeVisible()
    await expect(view(page).getByRole('heading', { name: /pulled today/i }), 'the evening of the pulls').toBeVisible()

    await page.clock.fastForward('04:01:00') // 12:01 AM
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })

    await expect(view(page).getByRole('heading', { name: /earlier|yesterday/i }), 'no heading says the pulls are from earlier').toBeVisible()
    await expect(view(page).getByRole('heading', { name: /today/i }), "a heading still calls yesterday's pulls today's").toHaveCount(0)
    await expect(view(page).getByRole('region', { name: /today/i }), "the list's spoken name still says today").toHaveCount(0)
    for (const row of rows) await expect(row.getByRole('button', { name: 'Undo' }), 'a pull lost its row or its Undo').toBeVisible()
  })
}

test('a pull made after midnight is headed today, and the one from the evening before as earlier', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-22T20:00:00-06:00') })
  await openList(page)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt')).toHaveCount(1)

  await page.clock.fastForward('04:01:00') // 12:01 AM
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt-name')).toHaveText('Iono')
  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()

  await expect(view(page).getByRole('heading', { name: /earlier|yesterday/i }), 'no heading says the older pull is from earlier').toBeVisible()
  await expect(view(page).getByRole('heading', { name: /today/i }), "today's pull is not headed today").toBeVisible()
  for (const name of ['Charizard ex', 'Iono']) {
    const row = view(page).locator('.ff-done-row', { hasText: name })
    await expect(row.getByRole('button', { name: 'Undo' }), 'a pull lost its row or its Undo').toBeVisible()
  }
})

for (const size of SEARCH_SIZES) {
test(`finding #1 (the delta review round, low item 7) — the sheet holds exactly one receipt, and closing it keeps the sale in Pulled today with its Undo, at ${size.width}`, async ({
  page,
}) => {
  await setViewport(page, size)
  const wire: Wire[] = []
  const mood: Mood = {}
  await openList(page, wire, mood)
  await sellTwoAndCloseReceipt(page)

  const closed = view(page).locator('.ff-done-row', { hasText: 'Iono' })
  await expect(closed.getByRole('button', { name: 'Undo' }), 'the closed sale is not in Pulled today with its own Undo').toBeVisible()
  // The row rises in, and a box read during the rise carries the transform's rounding.
  await settleAnimations(page)
  const rowUndo = await boxOf(closed.getByRole('button', { name: 'Undo' }))
  expect.soft(rowUndo.height, `the Pulled today Undo is under the press floor at ${size.width}`).toBeGreaterThanOrEqual(TARGET_FLOOR)
  await expect(view(page).locator('.ff-receipt'), 'the X closes the receipt panel, and no older receipt takes its place').toHaveCount(0)
  await expect(view(page).locator('.ff-done-row', { hasText: 'Charizard ex' }).getByRole('button', { name: 'Undo' })).toBeVisible()

  // The focus follows the sale to its row, and not to its Undo, so a second Enter takes nothing back. Soft, so the
  // older-receipt claim below is read in the same run.
  await expect.soft(closed, 'the X did not leave the focus on the closed sale row').toBeFocused({ timeout: 3000 })

  await closed.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Iono' })).toBeVisible()
  expect(wire.at(-1)!.url, 'the reversal named the closed sale').toContain('/inventory/1/3/sold')
  await expect(closed, 'the undone sale is still in Pulled today').toHaveCount(0)
  await expect(view(page).locator('.ff-receipt'), 'taking the closed sale back opened an older receipt').toHaveCount(0)

  // A refused U on a card view opens the closed receipt again. The page keeps room for it under the last control.
  mood.sold = (undo, key, states) =>
    undo ? busy() : soldModel(undo, key, states)
  await openCard(page, 'Pidgeot ex')
  await page.keyboard.press('u')
  await expect(view(page).locator('.ff-receipt'), 'the refused U did not reopen the receipt').toContainText(/press Undo again/i)
  await settleLayout(page)
  await settleAnimations(page)
  await markLastControl(page)
  const last = page.locator('[data-last-control]')
  await expect(last, 'a last control is on the card view').toHaveCount(1)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expectNotCovered(page, last, `at ${size.width}, under the reopened receipt at maximum scroll`)
})
}

test('the undo is still there after walking into another card', async ({ page }) => {
  const wire: Wire[] = []
  await openList(page, wire)

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  const receipt = receiptFor(page, 'Box 3, Section 1, Card 7')
  await expect(receipt.getByRole('button', { name: 'Undo' })).toBeVisible()

  // The card panel used to return before the receipt was rendered, so this navigation hid the
  // control while its clock kept running — a ten-second promise visible for two of them.
  await openCard(page, 'Pidgeot ex')
  await expect(receipt.getByRole('button', { name: 'Undo' })).toBeVisible()
  await battery(page, 'receipt over the card panel')

  await receipt.getByRole('button', { name: 'Undo' }).click()
  expect(wire.at(-1)!.url, 'the reversal named the sold card').toContain('/inventory/3/7/sold')
  await expect(receipt).toHaveCount(0)
})

/* D329 (`docs/specs/undo.md` section 10): a press taken while a write is out says so at once, and goes out when that write
 * answers. The sheet's Undo and a Pulled today row's Undo both queue. Each case holds one write in flight with `gate()`, so the
 * queued state is read while the write is still out, not after it lands. Design: `docs/design/press-queued/` (the notes). */
function gate(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

const CHARIZARD_SOLD = '/inventory/3/7/sold'
const IONO_KEY = '1/3'
const reversals = (wire: Wire[]): Wire[] => wire.filter((call) => call.undo)
const sales = (wire: Wire[]): Wire[] => wire.filter((call) => !call.undo && call.url.endsWith('/sold'))

test('ff-undo pressed while a sale is out reads queued, with the words beside it, and sends nothing until the sale saves', async ({
  page,
}) => {
  const wire: Wire[] = []
  const held = gate()
  await openList(page, wire, { holdSold: (undo, key) => (!undo && key === IONO_KEY ? held.promise : null) })

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  const sheetUndo = page.locator('.ff-undo')
  await expect(sheetUndo, 'the sale of Charizard stands with its Undo on the sheet').toBeVisible()

  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect.poll(() => sales(wire).length, 'the sale of Iono is out and held').toBe(2)

  await sheetUndo.click()
  await expect(sheetUndo, 'the press is taken while the sale is out, so the Undo reads queued').toHaveAttribute('data-busy', 'queued')
  await expect(page.locator('.ff-receipt'), 'the words beside the queued Undo name the sale').toContainText('Waits for the sale to save.')
  expect(reversals(wire), 'no reversal goes out while the sale ahead of it is still out').toEqual([])

  held.release()
  await expect.poll(() => reversals(wire).length, 'the queued Undo sends its reversal once the sale saves').toBe(1)
  await expect(page.locator('[data-busy="queued"]'), 'the queued mark is gone once the reversal has gone out').toHaveCount(0)
  expect(reversals(wire)[0]!.url, 'the reversal is of Charizard, the receipt that was newest when Undo was pressed').toContain(CHARIZARD_SOLD)
  expect(sales(wire).length, 'the press sent no second sale').toBe(2)
})

/* A sale pressed on a second card is never dropped: it waits behind the write that is out and shows it (D329). Only a
 * second press on the same card is refused. */
for (const ahead of ['sale', 'undo'] as const) {
  test(`Mark it sold on a second card while ${ahead === 'sale' ? 'a sale' : 'an Undo'} is out reads queued, and sends that sale once`, async ({
    page,
  }) => {
    const wire: Wire[] = []
    const first = gate()
    const second = gate()
    await openList(page, wire, {
      holdSold: (undo, key) => {
        if (key === IONO_KEY) return second.promise
        return undo === (ahead === 'undo') ? first.promise : null
      },
    })

    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    if (ahead === 'undo') {
      await page.locator('.ff-undo').click()
      await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
    } else await page.getByRole('button', { name: 'Back to the cards' }).click()

    const sent = () => sales(wire).filter((call) => call.url.includes('/inventory/1/3/sold')).length
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    const press = view(page).locator('.ff-action').getByRole('button', { name: /mark it sold/i })
    await expect(press, 'the press on the second card was dropped: no queued mark').toHaveAttribute('data-busy', 'queued')
    await expect(view(page), 'no words say what the second sale waits for').toContainText(
      ahead === 'sale' ? /waits for the .*sale to save/i : /waits for the .*undo to save/i,
    )
    expect(sent(), 'the second sale went out past the write ahead of it').toBe(0)

    first.release()
    await expect.poll(sent, 'the queued sale never reached the server').toBe(1)
    await expect(view(page).getByRole('heading', { name: 'Iono' }), 'the answer ahead closed the card that waits').toBeVisible()
    await expect(
      view(page).locator('.ff-action').getByRole('button', { name: 'Pull', exact: true }),
      'the answer ahead put the waiting card back to Pull',
    ).toHaveCount(0)

    // Its sale is out and the button is at rest again: a press on it must be refused, not queued behind itself.
    await expect(press, 'the sale is out, so nothing waits').not.toHaveAttribute('data-busy', 'queued')
    await press.click()
    await expect(press, 'a second press on a card whose sale is out was taken').not.toHaveAttribute('data-busy', 'queued')

    second.release()
    await expect(receiptOrRow(page, 'Iono'), 'the second sale is not on screen').toContainText('Marked sold.')
    await expect(view(page).locator('[data-busy="queued"]'), 'a queued mark outlived its write').toHaveCount(0)
    expect(sent(), 'a second press on the same card sent a second sale').toBe(1)
  })
}

/* A sale with no order that waited behind an undo is aimed again: the undo can open an order that wants the card. */
for (const after of ['opens an order for it', 'leaves the orders unreadable'] as const) {
  test(`a sale with no order waits behind an undo that ${after}`, async ({ page }) => {
    const wire: Wire[] = []
    const held = gate()
    const mood: Mood = { holdSold: (undo) => (undo ? held.promise : null) }
    mood.sold = (undo, key, states) => {
      if (undo && after === 'opens an order for it') {
        mood.orders = ONE_OPEN_ORDER
        mood.plan = ONE_OPEN_ORDER_PLAN
      } else if (undo) mood.ordersFail = 'orders'
      return soldModel(undo, key, states)
    }
    await openList(page, wire, mood)
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await page.locator('.ff-undo').click()
    await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await expect(view(page), 'the second sale does not wait for the undo').toContainText(/waits for the .*undo to save/i)
    const before = wire.length

    held.release()
    await expect(view(page).locator('[data-busy="queued"]'), 'the waiting sale never had its turn').toHaveCount(0)
    const made = () => wire.slice(before).map((call) => [new URL(call.url).pathname, call.number])
    if (after === 'opens an order for it') {
      await expect.poll(made, 'the sale did not go through the order the undo opened').toEqual([['/orders/pull', ORDER_NUMBER]])
    } else {
      await expect(
        view(page).locator('.ff-trouble, .ff-receipt', { hasText: 'Nothing was saved' }).first(),
        'the sale that was not sent is said nowhere',
      ).toBeVisible()
      expect(made(), 'a sale was sent though the orders could not be read').toEqual([])
    }
  })
}

/* An earlier press of the card has no answer, and its next sale is never sent: the words cannot say nothing was saved,
 * and one more read looks for the card. */
for (const stored of ['on hand', 'sold'] as const) {
  test(`a waiting sale that is never sent, after a lost press, says what a later read finds: the card ${stored}`, async ({
    page,
  }) => {
    const wire: Wire[] = []
    const undo = gate()
    const orders = gate()
    const mood: Mood = { holdSold: (isUndo) => (isUndo ? undo.promise : null) }
    mood.sold = (isUndo, key, states) => (!isUndo && key === '3/7' ? NO_ANSWER : soldModel(isUndo, key, states))
    const states = await openList(page, wire, mood)
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(receiptOrRow(page, 'Iono')).toContainText('Marked sold.')
    mood.fail = true
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await expect(saidAnywhere(page)).toHaveCount(1)
    await page.getByRole('button', { name: 'Back to the cards' }).click()
    await receiptOrRow(page, 'Iono').getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await expect(view(page), 'the second press does not wait for the undo').toContainText(/waits for the .*undo to save/i)

    mood.fail = false
    mood.ordersHeld = orders.promise
    mood.ordersFail = 'orders'
    if (stored === 'sold') states['3/7'] = 'sold'
    // The undo's own read lands while the sale still waits, and only then do the orders fail.
    const read = page.waitForResponse(/\/inventory$/)
    undo.release()
    await read
    await settleLayout(page)
    orders.release()
    await expect(view(page).locator('[data-busy="queued"]'), 'the waiting sale never had its turn').toHaveCount(0)

    if (stored === 'sold') await expectUnproven(page, 'Charizard ex')
    else await expect(saidAnywhere(page).first(), 'the lost press is no longer said to be unconfirmed').toBeVisible()
    await expect(view(page), 'the words say nothing was saved, and his first press may have been').not.toContainText(
      'Nothing was saved',
    )
    expect(sales(wire).filter((call) => call.url.includes('/inventory/3/7/')).length, 'the waiting sale was sent').toBe(1)
  })
}

test('a second press on a lost sale waits behind another card, and a read that finds it sold leaves it hedged', async ({
  page,
}) => {
  const wire: Wire[] = []
  const first = gate()
  const other = gate()
  const list = gate()
  let presses = 0
  const mood: Mood = {
    holdSold: (undo, key) => {
      if (undo) return null
      if (key === IONO_KEY) return other.promise
      presses += 1
      return presses === 1 ? first.promise : null
    },
  }
  let lost = false
  // The first press on Charizard is saved, and its answer is lost.
  mood.sold = (undo, key, states) => {
    if (key !== '3/7' || lost) return soldModel(undo, key, states)
    lost = true
    states[key] = 'sold'
    return NO_ANSWER
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await openCard(page, 'Iono')
  await sellOpenCard(page)

  mood.holdList = list.promise
  first.release()
  await expect.poll(() => sales(wire).length, 'the sale of the other card is out').toBe(2)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(view(page), 'the second press does not wait').toContainText(/waits for the .*sale to save/i)

  const read = page.waitForResponse(/\/inventory$/)
  list.release()
  await read
  await settleLayout(page)
  other.release()
  await expect.poll(() => sales(wire).length, 'the second press never reached the server').toBe(3)
  await expectUnproven(page, 'Charizard ex')
  await expect(view(page), 'his own lost press is said to be another person\'s sale').not.toContainText(
    'Somebody else sold this card',
  )
})

test('a reload while a second sale waits says that it was not sold', async ({ page }) => {
  const wire: Wire[] = []
  const held = gate()
  await openList(page, wire, { holdSold: (undo) => (undo ? held.promise : null) })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await page.locator('.ff-undo').click()
  await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(view(page), 'the second sale does not wait').toContainText(/waits for the .*undo to save/i)

  await reloadScreen(page)
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt, 'the sale that was never sent is said nowhere').toContainText('Not sold.')
  await expect(receipt).toContainText('Nothing was saved for Iono')
  expect(sales(wire).filter((call) => call.url.includes('/inventory/1/3/')), 'the waiting sale was sent').toHaveLength(0)
})

/* He has already pressed again, and that sale waits its turn: nothing may tell him to press it, beside the queued mark or
 * on the screen he comes back to. */
for (const where of ['beside the queued mark', 'after he leaves and comes back'] as const) {
  test(`a failed sale pressed again while an undo is out never says mark it sold again, ${where}`, async ({ page }) => {
    const wire: Wire[] = []
    const undo = gate()
    let presses = 0
    await openList(page, wire, {
      holdSold: (isUndo) => (isUndo ? undo.promise : null),
      sold: (isUndo, key, states) => {
        if (!isUndo && key === '3/7' && (presses += 1) === 1) return refuses('box_locked', 'Refused.')
        return soldModel(isUndo, key, states)
      },
    })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(receiptOrRow(page, 'Iono')).toContainText('Marked sold.')
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    const action = view(page).locator('.ff-action')
    await expect(action, 'control: with nothing pressed again, the words say to press').toContainText(/mark it sold again/i)
    await page.locator('.ff-undo').click()
    await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
    await action.getByRole('button', { name: 'Mark it sold' }).click()
    await expect(action, 'the second press does not wait for the undo').toContainText(/waits for the .*undo to save/i)

    if (where === 'after he leaves and comes back') {
      await leaveAndReturn(page)
      await expect(action, 'the waiting sale is not drawn as waiting').toContainText(/waits for the .*undo to save/i)
    }
    await expect(view(page), 'he is told to press a sale that he has pressed already').not.toContainText(
      /mark it sold again|press mark it sold/i,
    )

    undo.release()
    await expect(receiptOrRow(page, 'Charizard ex'), 'the second press did not sell the card').toContainText('Marked sold.')
    expect(sales(wire).filter((call) => call.url.includes('/inventory/3/7/')), 'the second press was not sent once').toHaveLength(2)
  })
}

/* The screen has no link away, so this is a typed address: the screen unmounts, the write line does not. */
async function leaveScreen(page: Page): Promise<void> {
  await page.route(/\/boxes(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [], facet_cells: [] }) }),
  )
  await page.evaluate(() => {
    window.location.hash = '#/gallery'
  })
  await expect(view(page), 'the screen was never left').toHaveCount(0)
}

async function comeBack(page: Page): Promise<void> {
  const read = page.waitForResponse(/\/inventory$/)
  await page.evaluate(() => {
    window.location.hash = '#/fulfillment'
  })
  // He comes back to the card he had open, so the list's heading is not what says the screen is back.
  await expect(view(page), 'the screen did not come back').toBeVisible()
  await read
  await settleLayout(page)
}

async function leaveAndReturn(page: Page): Promise<void> {
  await leaveScreen(page)
  await comeBack(page)
}

/* A screen he came back to knows which sale is out and which waits, so a reload says only the waiting one as not made. */
for (const beside of ['nothing waits', 'another sale waits'] as const) {
  test(`leave while a sale is out and ${beside}, come back, reload with reads failing: the sale that is out is not said as not made`, async ({
    page,
  }) => {
    const wire: Wire[] = []
    const never = gate()
    const mood: Mood = { holdSold: (undo, key) => (!undo && key === '3/7' ? never.promise : null) }
    const states = await openList(page, wire, mood)
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await expect.poll(() => sales(wire).length, 'the sale of Charizard is out').toBe(1)
    if (beside === 'another sale waits') {
      await page.getByRole('button', { name: 'Back to the cards' }).click()
      await openCard(page, 'Iono')
      await sellOpenCard(page)
      await expect(view(page), 'the second sale does not wait').toContainText(/waits for the .*sale to save/i)
    }
    await leaveAndReturn(page)

    // The store has the sale that was out, and the reload cannot read it.
    states['3/7'] = 'sold'
    mood.fail = true
    await page.reload()
    await settleFonts(page)
    await expect(view(page)).toContainText('The cards did not load.')
    if (beside === 'another sale waits') {
      await expect(view(page).locator('.ff-receipt'), 'the sale that was never sent is said nowhere').toContainText(
        'Nothing was saved for Iono',
      )
    }
    await expect(view(page), 'a sale that was out is said as not made').not.toContainText('Nothing was saved for Charizard ex')

    mood.fail = false
    await view(page).getByRole('button', { name: 'Try Again' }).first().click()
    await expectUnproven(page, 'Charizard ex')
    await expect(view(page), 'a sale that was out is said as not made').not.toContainText('Nothing was saved for Charizard ex')
    expect(sales(wire), 'the waiting sale was sent').toHaveLength(1)
  })
}

for (const second of ['saves', 'is refused'] as const) {
  test(`leave and come back while a sale waits: the card keeps its queued mark and words, and the sale that ${second} is said`, async ({
    page,
  }) => {
    const wire: Wire[] = []
    const first = gate()
    const held = gate()
    await openList(page, wire, {
      holdSold: (undo, key) => (undo ? null : key === IONO_KEY ? held.promise : first.promise),
      sold: (undo, key, states) =>
        second === 'is refused' && key === IONO_KEY ? refuses('box_locked', 'Refused.') : soldModel(undo, key, states),
    })
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await page.getByRole('button', { name: 'Back to the cards' }).click()
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page), 'the second sale does not wait').toContainText(/waits for the .*sale to save/i)

    await leaveAndReturn(page)
    const press = view(page).locator('.ff-action').getByRole('button', { name: /mark it sold/i })
    await expect(press, 'the screen he came back to draws no queued mark').toHaveAttribute('data-busy', 'queued')
    await expect(view(page), 'no words say what the sale waits for').toContainText(/waits for the .*sale to save/i)
    await expect(saidAnywhere(page), 'a sale still out is said as not confirmed').toHaveCount(0)

    first.release()
    await expect(
      receiptOrRow(page, 'Charizard ex').getByRole('button', { name: 'Undo' }),
      'the sale that was out when he left has no receipt on the screen he came back to',
    ).toBeVisible()
    await expect.poll(() => sales(wire).length, 'the waiting sale never reached the server').toBe(2)
    held.release()
    if (second === 'saves') {
      await expect(receiptOrRow(page, 'Iono').getByRole('button', { name: 'Undo' }), 'the waiting sale has no Undo').toBeVisible()
    } else {
      await expect(view(page), 'the refusal of the waiting sale is said nowhere').toContainText('Nothing was saved')
      await expect(receiptOrRow(page, 'Iono').filter({ hasText: 'Marked sold.' }), 'a refused sale has a sold receipt').toHaveCount(0)
    }
    await expect(view(page).locator('[data-busy="queued"]'), 'a queued mark outlived its write').toHaveCount(0)
    expect(sales(wire), 'a sale was sent twice').toHaveLength(2)
  })
}

/* The Undo belongs to a screen he has left. Its refusal still has to reach the screen he is on. */
for (const answered of ['while he is away', 'after he is back'] as const) {
  test(`an Undo refused ${answered} is said on the screen he comes back to, and keeps its Undo`, async ({ page }) => {
    const wire: Wire[] = []
    const held = gate()
    await openList(page, wire, {
      holdSold: (undo) => (undo ? held.promise : null),
      // A 503, so the Undo stays one he can press again. A 4xx is final and draws none.
      sold: (undo, key, states) => (undo ? busy() : soldModel(undo, key, states)),
    })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await page.locator('.ff-undo').click()
    await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
    await leaveScreen(page)
    if (answered === 'while he is away') {
      await answerWhileAway(page, IONO_KEY, held.release)
      await comeBack(page)
    } else {
      await comeBack(page)
      await answerWhileAway(page, IONO_KEY, held.release)
    }
    const row = receiptOrRow(page, 'Iono')
    await expect(row, 'nothing says that the card did not come back').toContainText(/did not come back|press undo again/i)
    await expect(row.getByRole('button', { name: /^Undo/ }), 'the Undo he is told to press is gone').toBeVisible()
    await expect(view(page), 'a refused Undo is said as done').not.toContainText('Sale undone')
    expect(reversals(wire), 'the screen sent the Undo again by itself').toHaveLength(1)
  })
}

/** Sells Charizard ex, then Iono behind it, and leaves the screen with the first sale out and the second waiting. */
async function sellTwoAndLeave(page: Page, wire: Wire[]): Promise<void> {
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect.poll(() => sales(wire).length, 'the first sale is out').toBe(1)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(view(page), 'the second sale does not wait').toContainText(/waits for the .*sale to save/i)
  await leaveScreen(page)
}

/** Lets a held sale answer, and returns once the page has taken the answer in. */
async function answerWhileAway(page: Page, key: string, release: () => void): Promise<void> {
  const answered = page.waitForResponse((response) => response.url().endsWith(`/inventory/${key}/sold`))
  release()
  await (await answered).finished()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

for (const away of ['the first', 'both'] as const) {
  test(`two sales, ${away} answered while he is away: the screen he comes back to says each, with its Undo`, async ({ page }) => {
    const wire: Wire[] = []
    const first = gate()
    const second = gate()
    await openList(page, wire, { holdSold: (undo, key) => (undo ? null : key === IONO_KEY ? second.promise : first.promise) })
    await sellTwoAndLeave(page, wire)

    await answerWhileAway(page, '3/7', first.release)
    await expect.poll(() => sales(wire).length, 'the waiting sale never reached the server').toBe(2)
    if (away === 'both') await answerWhileAway(page, IONO_KEY, second.release)
    await comeBack(page)
    await expect(
      receiptOrRow(page, 'Charizard ex').getByRole('button', { name: 'Undo' }),
      'the first sale saved while he was away, and nothing offers its Undo',
    ).toBeVisible()
    second.release()
    await expect(
      receiptOrRow(page, 'Iono').getByRole('button', { name: 'Undo' }),
      'the second sale saved, and nothing offers its Undo',
    ).toBeVisible()
    expect(sales(wire), 'a sale was sent twice').toHaveLength(2)
  })
}

test('two sales refused while he is away are both said, by name, when he comes back', async ({ page }) => {
  const wire: Wire[] = []
  const first = gate()
  const second = gate()
  await openList(page, wire, {
    holdSold: (undo, key) => (undo ? null : key === IONO_KEY ? second.promise : first.promise),
    sold: () => refuses('box_locked', 'Refused.'),
  })
  await sellTwoAndLeave(page, wire)
  await answerWhileAway(page, '3/7', first.release)
  await expect.poll(() => sales(wire).length, 'the waiting sale never reached the server').toBe(2)
  await answerWhileAway(page, IONO_KEY, second.release)

  await comeBack(page)
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt, 'the first refusal is said nowhere').toContainText('Nothing was saved for Charizard ex')
  await expect(receipt, 'the second refusal is said nowhere').toContainText('Nothing was saved for Iono')
})

test('a sale saved while he is away is still said after the next sale goes out and the page is loaded again', async ({
  page,
}) => {
  const wire: Wire[] = []
  const first = gate()
  const never = gate()
  await openList(page, wire, { holdSold: (undo, key) => (undo ? null : key === IONO_KEY ? never.promise : first.promise) })
  await sellTwoAndLeave(page, wire)
  await answerWhileAway(page, '3/7', first.release)
  await expect.poll(() => sales(wire).length, 'the waiting sale never reached the server').toBe(2)

  // The tab keeps its stored sitting. What the page held in memory is gone.
  await page.goto('about:blank')
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expectUnproven(page, 'Charizard ex')
})

test('a double-tap on a waiting Mark it sold selects no text, sends nothing, and the button does not move', async ({
  page,
}) => {
  const wire: Wire[] = []
  const held = gate()
  await openList(page, wire, { holdSold: (undo, key) => (!undo && key === '3/7' ? held.promise : null) })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  const press = view(page).locator('.ff-action').getByRole('button', { name: /mark it sold/i })
  await expect(press).toHaveAttribute('data-busy', 'queued')
  await settleLayout(page)

  await press.scrollIntoViewIfNeeded()
  const box = (await press.boundingBox())!
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? ''), 'the double-tap selected text').toBe('')
  // The pointer rests on the button: a queued face takes it and neither lifts nor dips.
  const settle = () =>
    press.evaluate((el) =>
      el.getAnimations().forEach((animation) => {
        if (animation instanceof CSSTransition) animation.finish()
      }),
    )
  await settle()
  await expect(press, 'a queued button lifts under the pointer').toHaveCSS('transform', 'none')
  await page.mouse.down()
  await settle()
  await expect(press, 'a queued button dips under a press').toHaveCSS('transform', 'none')
  await page.mouse.up()
  expect(sales(wire), 'the taps sent a sale').toHaveLength(1)

  held.release()
  await expect.poll(() => sales(wire).length, 'the queued sale never reached the server').toBe(2)
})

test('two sales that both fail: the first card\'s words move to the receipt', async ({ page }) => {
  const wire: Wire[] = []
  const first = gate()
  const second = gate()
  let pulls = 0
  const mood = twoOrders({ [FIRST_ORDER]: 1, [SECOND_ORDER]: 1 })
  mood.holdPull = () => {
    pulls += 1
    return pulls === 1 ? first.promise : second.promise
  }
  mood.pull = () => NO_ANSWER
  // Tall enough that nothing scrolls: words he cannot read go to the receipt on their own, and a press may scroll.
  await setViewport(page, { width: 1440, height: 4000 })
  await openList(page, wire, mood)
  await sellCopy(page, PAIR_FIRST)
  await sellCopy(page, PAIR_SECOND)
  await settleLayout(page)
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
    'the page can scroll, so the first copy may be off screen',
  ).toBe(0)
  first.release()
  await expect(copyCard(page, PAIR_FIRST), 'the first failure is not said on its copy').toContainText(NOT_CONFIRMED)

  second.release()
  await expect(copyCard(page, PAIR_SECOND), 'the second failure is not said on its copy').toContainText(NOT_CONFIRMED)
  await expect(
    receiptFor(page, PAIR_FIRST).filter({ hasText: NOT_CONFIRMED }),
    'the first card\'s words went when the second sale failed',
  ).toBeVisible()
})

test('a sale that fails ahead of a queued one is still said, by name, after the queued one lands', async ({ page }) => {
  const wire: Wire[] = []
  const held = gate()
  await openList(page, wire, {
    holdSold: (undo, key) => (!undo && key === '3/7' ? held.promise : null),
    sold: (undo, key, states) => (key === '3/7' ? busy() : soldModel(undo, key, states)),
  })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(
    view(page).locator('.ff-action').getByRole('button', { name: /mark it sold/i }),
    'the press on the second card was dropped: no queued mark',
  ).toHaveAttribute('data-busy', 'queued')

  held.release()
  await expect.poll(() => sales(wire).length, 'the queued sale never reached the server').toBe(2)
  await expect(receiptOrRow(page, 'Iono'), 'the queued sale is not on screen').toContainText('Marked sold.')
  await expect(
    view(page).locator('.ff-sheet, .ff-done-row, .ff-trouble', { hasText: /not confirm/i }).filter({ hasText: 'Charizard ex' }).first(),
    'the failed sale of the first card is said nowhere once the second landed',
  ).toBeVisible()
})

test('ff-done-undo pressed while another Undo is out reads queued, with its words, and sends its own target once the first saves', async ({
  page,
}) => {
  const wire: Wire[] = []
  const held = gate()
  await openList(page, wire, { holdSold: (undo, key) => (undo && key === IONO_KEY ? held.promise : null) })

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(page.locator('.ff-receipt-name'), 'Iono holds the sheet').toHaveText('Iono')
  await expect(page.locator('.ff-done-undo'), 'Charizard stands in Pulled today with its own Undo').toHaveCount(1)

  await page.locator('.ff-undo').click()
  await expect.poll(() => reversals(wire).length, 'the reversal of Iono is out and held').toBe(1)

  const doneUndo = page.locator('.ff-done-undo')
  await doneUndo.click()
  await expect(doneUndo, 'the press is taken while the other undo is out, so this Undo reads queued').toHaveAttribute('data-busy', 'queued')
  await expect(view(page).locator('.ff-done'), 'the heading line names the other undo').toContainText('Undo waits for the other undo to save')
  expect(reversals(wire).length, 'no second reversal goes out while the first is out').toBe(1)

  held.release()
  await expect.poll(() => reversals(wire).length, 'the queued Undo sends its own reversal once the first saves').toBe(2)
  await expect(page.locator('[data-busy="queued"]'), 'the queued mark is gone once the reversal has gone out').toHaveCount(0)
  expect(reversals(wire)[1]!.url, 'the second reversal is of Charizard, the row whose Undo was pressed').toContain(CHARIZARD_SOLD)
})

test('a queued Undo whose receipt is spent by the time it runs is skipped: no reversal goes out and the queued mark clears', async ({
  page,
}) => {
  const wire: Wire[] = []
  const held = gate()
  const states = await openList(page, wire, { holdSold: (undo, key) => (!undo && key === IONO_KEY ? held.promise : null) })

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect.poll(() => sales(wire).length, 'the sale of Iono is out and held').toBe(2)

  const sheetUndo = page.locator('.ff-undo')
  await sheetUndo.click()
  await expect(sheetUndo, 'the press is taken while the sale is out, so the Undo reads queued').toHaveAttribute('data-busy', 'queued')

  /* Another device reverses Charizard's sale while Iono's sale is out, so the receipt the press named is spent before it runs. */
  states['3/7'] = 'identified'
  held.release()
  await expect(sheetUndo, 'the press is skipped and its queued mark clears').not.toHaveAttribute('data-busy', 'queued')
  await expect(view(page).getByText('Waits for the sale to save.'), 'the words go with the queued mark').toHaveCount(0)
  expect(reversals(wire), 'a spent receipt sends no reversal').toEqual([])
})

test('an X pressed while an Undo waits still lets that Undo run once the sale saves', async ({ page }) => {
  const wire: Wire[] = []
  const held = gate()
  const reversal = gate()
  await openList(page, wire, {
    holdSold: (undo, key) => (undo ? reversal.promise : key === IONO_KEY ? held.promise : null),
  })

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect.poll(() => sales(wire).length, 'the sale of Iono is out and held').toBe(2)

  const sheetUndo = page.locator('.ff-undo')
  await sheetUndo.click()
  await expect(sheetUndo, 'the press is taken while the sale is out, so the Undo reads queued').toHaveAttribute('data-busy', 'queued')

  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
  await expect(page.locator('.ff-receipt'), 'the receipt is closed').toHaveCount(0)

  held.release()
  await expect.poll(() => reversals(wire).length, 'the queued Undo still runs once the sale saves').toBe(1)
  expect(reversals(wire)[0]!.url, 'the reversal is of Charizard, the receipt whose Undo was pressed').toContain(CHARIZARD_SOLD)

  // The reversal is still out, and its receipt is closed, so the row's Undo is the one that has to read busy.
  const row = view(page).locator('.ff-done-row', { hasText: 'Charizard ex' })
  await expect(row.getByRole('button', { name: 'Undo' }), 'the row Undo looks idle while its undo is out').toHaveAttribute(
    'data-busy',
    'true',
  )
  reversal.release()
  await expect(row, 'the reversal lands and the row goes').toHaveCount(0)
})

/* The sheet's own button and not `U`: a `U` with every receipt closed opens one by its own rule. */
test('an X pressed while an Undo is out: the refusal on a card view opens the receipt again with its words', async ({ page }) => {
  const wire: Wire[] = []
  const reversal = gate()
  await openList(page, wire, {
    holdSold: (undo) => (undo ? reversal.promise : null),
    sold: (undo, key, states) =>
      undo ? busy() : soldModel(undo, key, states),
  })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Pidgeot ex')

  await page.locator('.ff-undo').click()
  await expect.poll(() => reversals(wire).length, 'the reversal is out and held').toBe(1)
  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt, 'the receipt is closed while its undo is out').toHaveCount(0)

  reversal.release()
  await expect(receipt, 'the refused Undo says nothing on the card view').toContainText(/press Undo again/i)
  await expect(receipt).toContainText('Charizard ex')
  await expect(receipt.getByRole('button', { name: 'Undo' }), 'the receipt came back without its Undo').toBeVisible()
})

/* `U` reaches past the open receipt only where that receipt has no Undo. */
test('a U refused on an older sale under another receipt puts the refused card on the sheet', async ({ page }) => {
  const wire: Wire[] = []
  await openList(page, wire, {
    sold: (undo, key, states) => {
      if (undo) return busy()
      if (key !== IONO_KEY) return soldModel(undo, key, states)
      return { status: 200, body: { position: key, undone: false, restores_to: null } }
    },
  })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  // A card view, where no Pulled today row is drawn to carry the words.
  await openCard(page, 'Pidgeot ex')
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt.locator('.ff-receipt-name'), 'the newer sale holds the sheet').toHaveText('Iono')

  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length, 'U sends a reversal').toBe(1)
  expect(reversals(wire)[0]!.url, 'U reversed a sale that offers no Undo').toContain(CHARIZARD_SOLD)
  await expect(receipt.locator('.ff-receipt-name'), 'the sheet does not name the refused card').toHaveText('Charizard ex')
  await expect(receipt).toContainText(/press Undo again/i)
})

/* The list scrolled down, the open receipt with no Undo, and a U refused for the older sale under it. Its row is drawn
 * either way; only a row he can see may carry the words and leave the open receipt as it is. */
for (const row of ['in view', 'scrolled far off screen'] as const) {
  test(`a U refused for an older sale whose Pulled today row is ${row} says so where he is looking`, async ({ page }) => {
    const wire: Wire[] = []
    await openList(page, wire, {
      orders: ONE_OPEN_ORDER,
      plan: longListPlan() as typeof ONE_OPEN_ORDER_PLAN,
      pull: (undo) => (undo ? busy() : null),
      sold: (undo, key, states) =>
        key === IONO_KEY ? { status: 200, body: { position: key, undone: undo, restores_to: null } } : soldModel(undo, key, states),
    })
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    const receipt = view(page).locator('.ff-receipt')
    await expect(receipt.locator('.ff-receipt-name'), 'the newer sale holds the sheet').toHaveText('Iono')
    await expect(receipt.getByRole('button', { name: 'Undo' })).toHaveCount(0)
    const sold = view(page).locator('.ff-done-row', { hasText: 'Charizard ex' })
    await expect(sold, 'the older sale has its row').toHaveCount(1)
    await settleLayout(page)
    await settleAnimations(page)
    // Centered: `scrollIntoViewIfNeeded` can leave the row under the pinned bar.
    if (row === 'in view') await sold.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    else {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await expect(sold, 'the fixture did not take the row off screen').not.toBeInViewport()
    }

    await page.keyboard.press('u')
    await expect.poll(() => reversals(wire).length, 'U sends a reversal').toBe(1)
    const said = view(page).locator('.ff-receipt, .ff-done-row', { hasText: /press Undo again/i }).filter({ hasText: 'Charizard ex' })
    await expect(said.first(), 'the refusal is said nowhere').toBeVisible()
    await expect(said.first(), 'the refusal is said off screen, and the open receipt is about another card').toBeInViewport()
    if (row === 'in view') {
      await expect(receipt.locator('.ff-receipt-name'), 'the refused Undo took the open receipt, with its row in view').toHaveText(
        'Iono',
      )
    }
  })
}

test('after a refused Undo raises an older receipt, U takes back the sale on it, and names any other it takes back', async ({
  page,
}) => {
  const wire: Wire[] = []
  const reversal = gate()
  const mood: Mood = {
    holdSold: (undo) => (undo ? reversal.promise : null),
    sold: (undo, key, states) =>
      undo && key === '3/7' ? busy() : soldModel(undo, key, states),
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)

  // The older sale's row Undo, refused once a card view has taken the row off screen.
  await view(page).locator('.ff-done-row', { hasText: 'Charizard ex' }).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => reversals(wire).length, 'the reversal of the older sale is out and held').toBe(1)
  await openCard(page, 'Pidgeot ex')
  reversal.release()
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt.locator('.ff-receipt-name'), 'the refused older sale did not take the sheet').toHaveText('Charizard ex')
  await expect(receipt).toContainText(/press Undo again/i)

  mood.sold = (undo, key, states) =>
    undo && key === '3/7' ? refuses('sale_built_on', BUILT_ON_SHIPPED) : soldModel(undo, key, states)
  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length, 'U sends one more reversal').toBe(2)
  expect(reversals(wire)[1]!.url, 'U took back a sale the sheet does not name').toContain(CHARIZARD_SOLD)
  await expect(receipt).toContainText(/ask for help/i)

  // The sheet's sale has no Undo now, so U takes the newer one, which the screen must name.
  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length, 'U reaches past the receipt with no Undo').toBe(3)
  expect(reversals(wire)[2]!.url).toContain('/inventory/1/3/sold')
  await expect(receipt, 'U took a card back and the screen does not say which').toContainText('Sale undone. This card is back on your list.')
  await expect(receipt.locator('.ff-receipt-name')).toHaveText('Iono')
  await expect(receipt.getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

/* A key press draws a focus ring, so its row comes into view. A tap moves nothing (D313). */
for (const press of ['Enter key', 'tap'] as const) {
  test(`the X on a scrolled page, by ${press}: ${press === 'tap' ? 'the closed sale row stays where it is' : 'the focused row comes into view'}`, async ({
    page,
  }) => {
    await openList(page, [], { orders: ONE_OPEN_ORDER, plan: longListPlan() as typeof ONE_OPEN_ORDER_PLAN })
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-owed-card').first(), 'the list is back').toBeVisible()
    await settleLayout(page)
    await settleAnimations(page)
    await page.evaluate(() => window.scrollTo(0, 1200))
    await expect.poll(() => page.evaluate(() => window.scrollY), 'the page is scrolled far down').toBeGreaterThan(800)

    const dismiss = page.getByRole('button', { name: 'Dismiss this receipt' })
    if (press === 'tap') {
      await dismiss.click()
    } else {
      await dismiss.focus()
      await page.keyboard.press('Enter')
    }
    const row = view(page).locator('.ff-done-row', { hasText: 'Charizard ex' })
    await expect(row, 'the focus did not go to the closed sale row').toBeFocused()
    await settleAnimations(page)
    // `boundingBox` is read against the viewport; `boxOf` adds the scroll.
    const place = (await row.boundingBox())!
    const bar = (await view(page).locator('.ff-bar').boundingBox())!
    const barEnd = bar.y + bar.height
    if (press === 'tap') {
      expect(place.y + place.height, 'a tap brought the row into view').toBeLessThanOrEqual(barEnd)
      return
    }
    expect(place.y, 'the focused row is above the screen or under the pinned bar').toBeGreaterThanOrEqual(barEnd)
    await expectInViewport(page, row, 'the focused row after a keyboard X')
  })
}

test('control: at rest the sheet Undo and the Pulled today Undo keep today\'s look and carry no queued mark', async ({ page }) => {
  const wire: Wire[] = []
  await openList(page, wire)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)

  const sheetUndo = page.locator('.ff-undo')
  const doneUndo = page.locator('.ff-done-undo')
  await expect(doneUndo, 'Charizard stands in Pulled today with its own Undo').toBeVisible()
  await expect(sheetUndo).toBeVisible()
  await expect(sheetUndo, 'the sheet Undo keeps its 20px label').toHaveCSS('font-size', '20px')
  await expect(sheetUndo, 'the sheet Undo keeps its 56px height floor').toHaveCSS('min-height', '56px')
  await expect(doneUndo, 'the Pulled today Undo keeps its 44px height floor').toHaveCSS('min-height', '44px')
  for (const control of [sheetUndo, doneUndo]) {
    await expect(control, 'at rest the Undo carries no queued mark').not.toHaveAttribute('data-busy')
    await expect(control, 'at rest the Undo is not refused').not.toHaveAttribute('aria-disabled')
  }
})

test('control: at rest no Undo on the screen carries the queued mark or its words', async ({ page }) => {
  const wire: Wire[] = []
  await openList(page, wire)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(page.locator('.ff-undo'), 'the sheet Undo is drawn').toBeVisible()

  await expect(view(page).locator('[data-busy="queued"]'), 'nothing is queued at rest').toHaveCount(0)
  await expect(view(page).getByText(/waits for the (sale|other undo) to save/i), 'no waiting words at rest').toHaveCount(0)
})

/* `restores_to`, which the route computes deliberately and which reached no screen: the wire
 * typed the answer as `{ position }` and this view typed its own wrapper as `Promise<void>`.
 * The Undo was then drawn unconditionally, and pressing it on a card the server had already
 * said it could not restore produced an instruction that fails identically forever.
 */

test('a sale the server cannot reverse offers no undo, and says why', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {
    // `history.jsonl` holds no earlier state for this card, so the route answers the sale with
    // `restores_to: null` — the advance warning that a reversal would refuse.
    sold: (undo, key) => ({
      status: 200,
      body: { position: key, undone: undo, restores_to: null },
    }),
  }
  await openList(page, wire, mood)

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)

  const receipt = receiptFor(page, 'Box 3, Section 1, Card 7')
  await expect(receipt).toContainText('Marked sold.')
  await expect(
    receipt.getByRole('button', { name: 'Undo' }),
    'an undo was offered for a sale the server said it cannot reverse',
  ).toHaveCount(0)
  await expect(receipt).toContainText('You cannot take this one back here.')
  await battery(page, 'sale with no undo')

  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
  const row = view(page).locator('.ff-done-row', { hasText: 'Charizard ex' })
  await expect(row, 'the closed sale is not in Pulled today').toHaveCount(1)
  await expect(row, 'the row lost the words that say it cannot be taken back').toContainText('You cannot take this one back here.')
  await expect(row.getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

/* EVERY FINAL "NO" TO AN UNDO, in the server's own words. Each is a 409 that no second press can clear, so the card stays
   sold, the Undo goes and he is told to ask for help. */
const BUILT_ON_SHIPPED =
  'Its order now reads \'Shipped\', so the sale can no longer be undone. If the card is still in the box, use "This card is still here".'
const FINAL_REFUSALS: readonly { code: string; message: string; throughOrder: boolean }[] = [
  { code: 'sold_origin_unknown', message: 'Box 3, card 7 is sold, but history.jsonl records no earlier state for it.', throughOrder: false },
  {
    code: 'sale_built_on',
    message:
      'The photo of Box 3, card 7 was cleared after the sale, so the sale can no longer be undone. If the card is still in the box, use "This card is still here".',
    throughOrder: false,
  },
  { code: 'sale_built_on', message: BUILT_ON_SHIPPED, throughOrder: true },
  { code: 'card_changed', message: 'Box 3, card 7 holds a different card than the one on your screen.', throughOrder: false },
]

for (const refusal of FINAL_REFUSALS) {
  const route = refusal.throughOrder ? ' on a sale through an order' : ''
  test(`an undo the server refuses as ${refusal.code}${route} stops asking`, async ({ page }) => {
    const wire: Wire[] = []
    const mood: Mood = refusal.throughOrder
      ? {
          orders: ONE_OPEN_ORDER,
          plan: ONE_OPEN_ORDER_PLAN,
          pull: (undo) => (undo ? refuses(refusal.code, refusal.message) : null),
        }
      : {
          /* The sale reports a reversible card and the reversal then refuses anyway. */
          sold: (undo, key) =>
            undo
              ? refuses(refusal.code, refusal.message)
              : { status: 200, body: { position: key, undone: false, restores_to: 'identified' } },
        }
    await openList(page, wire, mood)

    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)

    const receipt = receiptFor(page, 'Box 3, Section 1, Card 7')
    await receipt.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => reversals(wire).length, 'the undo reaches the server').toBe(1)

    await expect(receipt, 'a final refusal does not tell him to ask for help').toContainText(/ask for help/i)
    await expect(receipt, 'he is told to press a control that can never work').not.toContainText(/press Undo again/i)
    await expect(
      receipt.getByRole('button', { name: 'Undo' }),
      'the screen still asks him to press a control that answers the same way every time',
    ).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Charizard ex' }), 'the card stays sold').toHaveCount(0)
    // None of the server's own words, which name a file, a state or a control this screen does not have.
    await expect(view(page)).not.toContainText(refusal.code)
    await expect(view(page)).not.toContainText('history.jsonl')
    await expect(view(page)).not.toContainText('This card is still here')
    await battery(page, 'undo refused')
  })
}

test('a final refusal of an undo on a Pulled today row says to ask for help, and that Undo goes', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {
    sold: (undo, key, states) => (undo && key === '3/7' ? refuses('sale_built_on', BUILT_ON_SHIPPED) : soldModel(undo, key, states)),
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)

  const row = view(page).locator('.ff-done-row', { hasText: 'Charizard ex' })
  await expect(row.getByRole('button', { name: 'Undo' })).toBeVisible()
  // Counted and not merely found: the list can already say "Ask for help" about a card with no place.
  const help = view(page).getByText(/ask for help/i)
  const before = await help.count()

  await row.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => reversals(wire).length, 'the undo reaches the server').toBe(1)
  await expect.poll(() => help.count(), 'the refused row Undo says nothing about asking for help').toBeGreaterThan(before)
  await expect(row.getByRole('button', { name: 'Undo' }), 'the refused row still offers its Undo').toHaveCount(0)
  await expect(view(page)).not.toContainText(/press Undo again/i)
  await expect(view(page)).not.toContainText('This card is still here')
})

/* The other device (D13), which is the reason the list is read again at all.
 */

const SOLD_ELSEWHERE = /somebody else sold[^.]*Charizard ex/i
const saidUnder = (page: Page): Locator => view(page).locator('.ff-receipt-also')

test('a newer sale keeps the "Already sold." receipt until he closes it, and then it is gone for good', async ({ page }) => {
  const wire: Wire[] = []
  const store = await openList(page, wire)
  store['3/7'] = 'sold'
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt).toContainText('Already sold.')

  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(receipt.locator('.ff-receipt-name')).toHaveText('Iono')
  await expect(saidUnder(page), 'the newer sale took the words about the other card').toContainText(SOLD_ELSEWHERE)
  await receipt.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Iono' })).toBeVisible()
  await expect(receipt.locator('.ff-receipt-name'), 'the words he has not closed are gone').toHaveText('Charizard ex')

  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
  await openCard(page, 'Pidgeot ex')
  await sellOpenCard(page)
  await expect(receipt.locator('.ff-receipt-name')).toHaveText('Pidgeot ex')
  await expect(saidUnder(page), 'the closed receipt came back').toHaveCount(0)
})

test('two cards somebody else sold share one box under the receipt, in sight without a scroll', async ({ page }) => {
  const elsewhere = [
    { name: 'Charizard ex', key: '3/7' },
    { name: 'Iono', key: '1/3' },
  ]
  const mood: Mood = {
    sold: (undo, key, states) => {
      if (!elsewhere.some((card) => card.key === key)) return soldModel(undo, key, states)
      states[key] = 'sold'
      return refuses('already_sold', 'Already sold.')
    },
  }
  await openList(page, [], mood)
  for (const card of elsewhere) {
    await openCard(page, card.name)
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-receipt .ff-receipt-name')).toHaveText(card.name)
  }
  await openCard(page, 'Pidgeot ex')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt .ff-receipt-name')).toHaveText('Pidgeot ex')

  await expect(saidUnder(page), 'the cards sold elsewhere do not share one box').toHaveCount(1)
  await expect(saidUnder(page)).toContainText('Somebody else sold these cards')
  for (const card of elsewhere) await expect(saidUnder(page), 'a card is not named').toContainText(card.name)
  // Short enough that what stays said passes the sheet's ordinary cap, half the window.
  const height = 540
  await setViewport(page, { width: 1440, height })
  await settleLayout(page)
  const sheet = page.locator('.ff-sheet')
  // Polled: a receipt slides up into its place inside the sheet, and until it is there the sheet reads as longer.
  await expect
    .poll(() => sheet.evaluate((el) => el.scrollHeight - el.clientHeight), "part of what stays said is below the sheet's cap")
    .toBeLessThanOrEqual(0)
  const drawn = await sheet.evaluate((el) => el.clientHeight)
  expect(drawn, 'the words fit under the ordinary cap here, so this case proves nothing').toBeGreaterThan(height / 2)
})

/* A card somebody else sold leaves no other record, so its box is the last one the fold may hide. */
test('the box of the cards sold elsewhere is drawn above the box of a failed sale', async ({ page }) => {
  await openList(page, [], {
    sold: (undo, key, states) => {
      if (key === IONO_KEY) return refuses('box_locked', 'Refused.')
      if (key !== '3/7') return soldModel(undo, key, states)
      states[key] = 'sold'
      return refuses('already_sold', 'Already sold.')
    },
  })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt')).toContainText('Already sold.')
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await expect(view(page).locator('.ff-receipt .ff-receipt-name')).toHaveText('Iono')
  await openCard(page, 'Pidgeot ex')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt .ff-receipt-name')).toHaveText('Pidgeot ex')

  const elsewhere = saidUnder(page).filter({ hasText: SOLD_ELSEWHERE })
  const failed = saidUnder(page).filter({ hasText: 'Iono' })
  await expect(elsewhere).toHaveCount(1)
  await expect(failed).toHaveCount(1)
  await settleLayout(page)
  expect(
    (await boxOf(elsewhere)).y,
    'the card sold elsewhere is drawn under the failed sale, so it goes below the fold first',
  ).toBeLessThan((await boxOf(failed)).y)
})

/* The receipt's rise is a movement, not more sheet: a scroll bar that always shows would flash for it. */
test('a receipt that rises into the sheet adds nothing to scroll', async ({ page }) => {
  await openList(page, [])
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt')).toContainText('Marked sold.')
  await settleLayout(page)
  await settleMotion(page)
  const read = await page.locator('.ff-sheet').evaluate((sheet: HTMLElement) => {
    const said = sheet.querySelector('.ff-receipt-said')!
    const rest = said.getBoundingClientRect().top
    // Every animation in the sheet starts again and is held, so each moment is read on its own clock.
    const all = [sheet, ...sheet.querySelectorAll<HTMLElement>('*')]
    for (const el of all) el.style.animationName = 'none'
    void sheet.offsetHeight
    for (const el of all) el.style.animationName = ''
    void sheet.offsetHeight
    const running = sheet.getAnimations({ subtree: true })
    for (const one of running) one.pause()
    const moments = [0, 40, 80, 140, 200].map((at) => {
      for (const one of running) one.currentTime = at
      return { over: sheet.scrollHeight - sheet.clientHeight, low: said.getBoundingClientRect().top - rest }
    })
    for (const one of running) one.finish()
    return moments
  })
  expect(read[0]!.low, 'the receipt no longer rises into its place').toBeGreaterThan(1)
  expect(Math.max(...read.map((moment) => moment.over)), 'the sheet can be scrolled while the receipt rises').toBeLessThanOrEqual(0)
})

/* Card A answers "already sold" while card B waits behind it. A's words stand under whatever B comes to. */
for (const second of ['saved', 'refused too'] as const) {
  for (const where of ['on screen', 'after he left and came back'] as const) {
    test(`a card sold elsewhere stays said with the next one ${second}, ${where}, and both cards are named`, async ({
      page,
    }) => {
      const wire: Wire[] = []
      const first = gate()
      const states = await openList(page, wire, { holdSold: (undo, key) => (!undo && key === '3/7' ? first.promise : null) })
      if (where === 'on screen') {
        await openCard(page, 'Charizard ex')
        await sellOpenCard(page)
        await page.getByRole('button', { name: 'Back to the cards' }).click()
        await openCard(page, 'Iono')
        await sellOpenCard(page)
        await expect(view(page), 'the second sale does not wait').toContainText(/waits for the .*sale to save/i)
      } else {
        await sellTwoAndLeave(page, wire)
        await comeBack(page)
      }
      states['3/7'] = 'sold'
      if (second === 'refused too') states['1/3'] = 'sold'
      first.release()
      await expect.poll(() => sales(wire).length, 'the waiting sale never reached the server').toBe(2)

      const receipt = view(page).locator('.ff-receipt')
      await expect(receipt.locator('.ff-receipt-name'), 'the second card does not hold the receipt').toHaveText('Iono')
      await expect(receipt).toContainText(second === 'saved' ? 'Marked sold.' : 'Already sold.')
      await expect(saidUnder(page), 'the words about the first card are gone').toContainText(SOLD_ELSEWHERE)
    })
  }
}

/* One read of the cards, held inside the page: the server's answer is in hand and the screen has not had it.
 *
 * The release is tied to what the page does, never to a timer or a count of turns. With `onAnswerOf`, that sale is not
 * sent until the read is held, and the read is let go at the screen's first write of its sitting after it has read the
 * sale's reply: the answer is taken then, and the draw is a later task. With `atAnswer` false the case lets it go itself.
 * `gap` is what stood when the screen got the read. */
type ReadGap = { taken: boolean; drawn: boolean; laterReads: number }
type HeldRead = { arm: boolean; held: boolean; gap: ReadGap | null; release: () => void }
type WithHeldRead = { heldRead: HeldRead }

async function holdOneRead(page: Page, onAnswerOf: string | null = null, atAnswer = true): Promise<void> {
  await page.addInitScript(([sale, auto]: readonly [string | null, boolean]) => {
    const state: HeldRead = { arm: false, held: false, gap: null, release: () => {} }
    ;(window as unknown as WithHeldRead).heldRead = state
    let isHeld: () => void = () => {}
    const whenHeld = new Promise<void>((done) => {
      isHeld = done
    })
    let replyRead = false
    let taken = false
    let laterReads = 0
    const readAs = (res: Response, text: string, onRead: () => void): Response => {
      const out = new Response(text, { status: res.status, headers: res.headers })
      out.text = () => {
        onRead()
        return Promise.resolve(text)
      }
      return out
    }
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (this: Storage, key: string, value: string): void {
      setItem.call(this, key, value)
      if (this !== window.sessionStorage || key !== 'banchi.session.fulfiller' || !replyRead || taken) return
      taken = true
      if (auto) state.release()
    }
    const real = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (method === 'GET' && url.endsWith('/inventory')) {
        if (state.held) laterReads += 1
        if (state.arm) {
          state.arm = false
          const res = await real(input, init)
          const text = await res.text()
          await new Promise<void>((go) => {
            state.release = go
            state.held = true
            isHeld()
          })
          return readAs(res, text, () => {
            const name = document.querySelector('.ff-receipt .ff-receipt-name')?.textContent
            state.gap = { taken, drawn: name === 'Iono', laterReads }
          })
        }
      }
      if (sale !== null && method === 'POST' && url.endsWith(sale)) {
        await whenHeld
        const res = await real(input, init)
        return readAs(res, await res.text(), () => {
          replyRead = true
        })
      }
      return real(input, init)
    }
  }, [onAnswerOf, atAnswer] as const)
}

/** The next read of the cards is the one held. */
const armHeldRead = (page: Page): Promise<void> =>
  page.evaluate(() => {
    ;(window as unknown as WithHeldRead).heldRead.arm = true
  })

const releaseHeldRead = (page: Page): Promise<void> =>
  page.evaluate(() => (window as unknown as WithHeldRead).heldRead.release())

/** What stood when the screen got the held read. */
async function heldReadGap(page: Page): Promise<ReadGap> {
  await page.waitForFunction(() => (window as unknown as WithHeldRead).heldRead.gap !== null)
  return page.evaluate(() => (window as unknown as WithHeldRead).heldRead.gap!)
}

/* The read the first sale's answer starts was answered before the second sale, so it shows the second card on hand. It
 * can reach the screen after that sale's answer and before the draw. */
for (const [where, lands] of [
  ['after he left and came back', 'before the draw'],
  ['on screen', 'before the draw'],
  ['after he left and came back', 'after the draw'],
] as const) {
  test(`the newer sale keeps its receipt and its Undo when an older read lands ${lands}, ${where}`, async ({ page }) => {
    const wire: Wire[] = []
    const first = gate()
    const early = lands === 'before the draw'
    await holdOneRead(page, '/inventory/1/3/sold', early)
    await openList(page, wire, { holdSold: (undo, key) => (!undo && key === '3/7' ? first.promise : null) })
    if (where === 'on screen') {
      await openCard(page, 'Charizard ex')
      await sellOpenCard(page)
      await page.getByRole('button', { name: 'Back to the cards' }).click()
      await openCard(page, 'Iono')
      await sellOpenCard(page)
      await expect(view(page), 'the second sale does not wait').toContainText(/waits for the .*sale to save/i)
    } else {
      await sellTwoAndLeave(page, wire)
      await comeBack(page)
    }
    await armHeldRead(page)
    first.release()

    const receipt = view(page).locator('.ff-receipt')
    if (!early) {
      await expect(receipt.locator('.ff-receipt-name')).toHaveText('Iono')
      await releaseHeldRead(page)
    }
    const gap = await heldReadGap(page)
    expect(
      { taken: gap.taken, drawn: gap.drawn },
      'the held read did not land where this case puts it, so the case proves nothing',
    ).toEqual({ taken: true, drawn: !early })
    if (early) expect(gap.laterReads, 'a newer read was already out, so the held one was dead anyway').toBe(0)
    await settleLayout(page)

    await expect(receipt.locator('.ff-receipt-name'), 'the newer sale lost its receipt').toHaveText('Iono')
    await expect(receipt).toContainText('Marked sold.')
    await expect(receipt.getByRole('button', { name: 'Undo' }), 'the newer sale lost its Undo').toBeVisible()
    await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
    const row = view(page).locator('.ff-done-row', { hasText: 'Iono' })
    await expect(row.getByRole('button', { name: 'Undo' }), 'the newer sale is not under Pulled today').toBeVisible()
    await page.keyboard.press('u')
    await expect.poll(() => reversals(wire).length, 'U sends no reversal').toBe(1)
    expect(reversals(wire)[0]!.url, 'U took back the older sale').toContain('/inventory/1/3/sold')
  })
}

/* A press that waited and then sent nothing still counts as answered on the line. A read that was out across it must not
 * be dropped with nothing after it: here it is the only one that knows the other device sold the card he is on. No press
 * of his follows the release, since leaving the card reads the cards by itself. */
test('a waiting sale that sends nothing leaves no stale card: the one he is on, sold elsewhere, leaves the screen', async ({ page }) => {
  const wire: Wire[] = []
  const held = gate()
  const mood: Mood = { holdSold: (undo) => (undo ? held.promise : null) }
  mood.sold = (undo, key, states) => {
    if (undo) mood.ordersFail = 'orders'
    return soldModel(undo, key, states)
  }
  await holdOneRead(page)
  const states = await openList(page, wire, mood)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await page.locator('.ff-undo').click()
  await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(view(page), 'the second sale does not wait for the undo').toContainText(/waits for the .*undo to save/i)

  states['3/7'] = 'sold'
  await armHeldRead(page)
  const before = wire.length
  held.release()
  await expect(
    view(page).locator('.ff-trouble, .ff-receipt', { hasText: 'Nothing was saved' }).first(),
    'the waiting sale did not end unsent',
  ).toBeVisible()
  expect(wire.length, 'the waiting sale was sent').toBe(before)
  await releaseHeldRead(page)
  expect((await heldReadGap(page)).laterReads, 'another read was out, so this case proves nothing').toBe(0)
  await settleLayout(page)

  await expect(page.getByRole('button', { name: 'Pidgeot ex' }), 'the card sold elsewhere is still on the screen').toBeVisible()
  await expect(page.getByRole('button', { name: 'Charizard ex' }), 'a card sold elsewhere stayed on the list').toHaveCount(0)
})

test('a press that may have saved the sale stays said under a newer receipt, also after leave and return', async ({
  page,
}) => {
  const mood: Mood = { ...OWING }
  mood.pull = (_undo, key, states) => {
    states[key] = 'sold'
    return NO_ANSWER
  }
  await openList(page, [], mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expectUnproven(page, 'Charizard ex')

  await openCard(page, 'Iono')
  await sellOpenCard(page)
  const under = async (when: string): Promise<void> => {
    await expect(view(page).locator('.ff-receipt-name'), `${when}: Iono does not hold the receipt`).toHaveText('Iono')
    await expect(saidUnder(page), `${when}: the words about the lost press are gone`).toContainText(
      /may have saved the sale of Charizard ex.*ask for help/i,
    )
  }
  await under('after the newer sale')
  await leaveAndReturn(page)
  await under('after leave and return')
})

/* His own sale of Iono, then Charizard sold elsewhere. That receipt has no Undo, so `U` reaches past it to Iono. */
for (const answer of ['takes Iono back', 'is refused'] as const) {
  test(`a U that ${answer} leaves the "Already sold." words of the other card said`, async ({ page }) => {
    const wire: Wire[] = []
    const mood: Mood = {
      sold: (undo, key, states) => (undo && answer === 'is refused' ? busy() : soldModel(undo, key, states)),
    }
    const states = await openList(page, wire, mood)
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-receipt-name')).toHaveText('Iono')
    states['3/7'] = 'sold'
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    const receipt = view(page).locator('.ff-receipt')
    await expect(receipt).toContainText('Already sold.')
    // A card view draws no Pulled today row, so a refusal has to be said on the sheet.
    await openCard(page, 'Pidgeot ex')

    await page.keyboard.press('u')
    await expect.poll(() => reversals(wire).length, 'U sends a reversal').toBe(1)
    await expect(receipt.locator('.ff-receipt-name'), 'U does not say which card it spoke of').toHaveText('Iono')
    await expect(receipt).toContainText(answer === 'is refused' ? /press Undo again/i : 'Sale undone.')
    await expect(saidUnder(page), 'U took the words about the other card').toContainText(SOLD_ELSEWHERE)
  })
}

test('a card the other device already sold is not this device sale, and gets no undo', async ({
  page,
}) => {
  const wire: Wire[] = []
  // His older sale reports no way back, so its Pulled today row draws no Undo.
  const mood: Mood = {
    sold: (undo, key, states) =>
      key === IONO_KEY ? { status: 200, body: { position: key, undone: undo, restores_to: null } } : soldModel(undo, key, states),
  }
  const store = await openList(page, wire, mood)

  // An older sale of his own, so there is an older receipt for the X to open by mistake.
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(view(page).locator('.ff-receipt-name')).toHaveText('Iono')
  // The re-read after that sale is answered first, so it cannot take Charizard off the list below.
  await expect.poll(() => mood.listReads?.some((sent) => sent >= wire.length)).toBe(true)

  // The other device sells it while his list is on screen. Nothing tells him.
  store['3/7'] = 'sold'

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)

  /* Answered as success this printed "Marked sold." and offered an Undo — and that Undo would
   * have reached the server and reversed somebody else's real sale, putting a card a buyer has
   * paid for back on TCGplayer. It is a receipt for a card leaving his list, not for anything
   * he did, so it says so and offers nothing to press. */
  const receipt = receiptFor(page, 'Box 3, Section 1, Card 7')
  await expect(receipt).toContainText('Already sold.')
  await expect(receipt).toContainText('Somebody else sold this card')
  await expect(view(page), 'a sale this device did not make was reported as one').not.toContainText(
    'Marked sold.',
  )
  await expect(
    receipt.getByRole('button', { name: 'Undo' }),
    'an undo of the other device real sale was on screen',
  ).toHaveCount(0)

  // His own sale and the refused one, and never a reversal. This is the assertion the bug would have failed.
  expect(wire.map((call) => call.undo)).toEqual([false, false])
  // And the card is off his list, because the re-read agreed with the refusal.
  await expect(page.getByRole('button', { name: 'Charizard ex' })).toHaveCount(0)
  await expect(view(page)).not.toContainText('already_sold')
  await battery(page, 'already sold elsewhere')

  // He pulled nothing, so the X leaves no trace of the card, and opens no older receipt.
  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
  await expect(view(page).locator('.ff-receipt'), 'the X opened an older receipt').toHaveCount(0)
  await expect(view(page).locator('.ff-done-row', { hasText: 'Iono' }), 'his own older sale left Pulled today').toHaveCount(1)
  await expect(
    view(page).locator('.ff-done-row', { hasText: 'Charizard ex' }),
    'a card he never pulled stands in Pulled today',
  ).toHaveCount(0)
})

/* Through an order the reversal is two calls: the other device's undo already released the pull, so `/orders/pull` answers
   `pull_not_recorded` and the plain sale undo then answers `not_sold`. */
for (const throughOrder of [false, true]) {
  const route = throughOrder ? ', through an order' : ''
  test(`an undo of a sale the other device already reversed reads as done${route}`, async ({ page }) => {
    const wire: Wire[] = []
    const mood: Mood = throughOrder
      ? {
          orders: ONE_OPEN_ORDER,
          plan: ONE_OPEN_ORDER_PLAN,
          pull: (undo) => (undo ? refuses('pull_not_recorded', 'This order has no pulled copy to put back.') : null),
        }
      : {}
    const store = await openList(page, wire, mood)

    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    const receipt = receiptFor(page, 'Box 3, Section 1, Card 7')
    await expect(receipt.getByRole('button', { name: 'Undo' })).toBeVisible()

    // The other device puts it back first. `not_sold` then means the card is in the state the
    // tap asked for, which is the one refusal this screen may read as success.
    store['3/7'] = 'identified'
    await receipt.getByRole('button', { name: 'Undo' }).click()

    await expect(page.getByRole('button', { name: 'Charizard ex' })).toBeVisible()
    await expect(receipt).toHaveCount(0)
    await expect(view(page)).not.toContainText('not_sold')
  })
}

test('the cards are read again when he comes back to them, and after a sale', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {}
  await openList(page, wire, mood)
  await expect(await cardRow(page, 'Charizard ex')).toBeVisible()

  const beforeWalk = mood.reads ?? 0
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await expect
    .poll(() => mood.reads ?? 0, { message: 'the list was not read again on the way back' })
    .toBeGreaterThan(beforeWalk)

  const beforeSale = mood.reads ?? 0
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(view(page)).toContainText('Marked sold.')
  await expect
    .poll(() => mood.reads ?? 0, { message: 'the list was not read again after the sale' })
    .toBeGreaterThan(beforeSale)

  // The re-read is the point: the sold card does not come back on the answer that follows it.
  await expect(page.getByRole('button', { name: 'Charizard ex' })).toHaveCount(0)
})

/* The step that is one tap from a recorded sale.
 */

test('the sale is not one tap of overshoot from the pull', async ({ page }) => {
  await openList(page)
  await openCard(page, 'Charizard ex')

  /* BOTH RECTS ARE READ AT REST. The panel enters on `bn-page-in` and the control that replaces
     Pull pops in on a spring, so a rect read while either is running is a frame of an animation
     and not a place a finger can land — measured on Playwright 1.58.0's Chromium: Pull's width
     read 427px in one run and 403px in the next, on identical code, and the overlap this case
     forbids appeared in two runs of five. `settleLayout` was built for this rule's own case
     (its comment says so) and this test was one of the two that never called it. */
  await settleLayout(page)
  const pull = await boxOf(page.getByRole('button', { name: 'Pull' }))
  await page.getByRole('button', { name: 'Pull' }).click()
  await settleLayout(page)
  const sell = await boxOf(page.getByRole('button', { name: 'Mark it sold' }))

  /* Pull and Mark sold were one control in one place, one state apart. A finger that lands
   * twice — the ordinary way a person presses a button that did not seem to respond — pulled
   * the card and sold it, with a photo he never looked at. Measured rather than argued: the
   * second control may not occupy any part of the first one's footprint. */
  expect(
    overlaps(pull, sell),
    `Mark sold overlaps where Pull was, so a double-tap on Pull sells the card — pull ${JSON.stringify(pull)}, sale ${JSON.stringify(sell)}`,
  ).toBe(false)
  expect(sell.y, 'Mark sold begins above where Pull ended').toBeGreaterThanOrEqual(
    pull.y + pull.height,
  )
})

/* Every screen that is not the list or the card panel. Each was reachable and unmeasured.
 */

test('the copy carries no word from the system this is built out of', async ({ page }) => {
  await openList(page)
  await noJargon(page, 'list')
  await openCard(page, 'Charizard ex')
  await noJargon(page, 'card')
  await page.getByRole('button', { name: 'Pull' }).click()
  await noJargon(page, 'pulled')
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page)).toContainText('Marked sold.')
  await noJargon(page, 'sold')
})

test('the ordinary flow passes the whole table at every step', async ({ page }) => {
  await openList(page)
  await battery(page, 'list')
  await openCard(page, 'Charizard ex')
  await battery(page, 'card')
  await page.getByRole('button', { name: 'Pull' }).click()
  await battery(page, 'pulled')
  await page.getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page)).toContainText('Marked sold.')
  await battery(page, 'sold')
})

test('the screen while the cards load is his too', async ({ page }) => {
  await stubServer(page, [], { slow: true })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await expect(view(page)).toContainText('Getting the cards.')
  // The one screen that offers nothing to press, and the only call site that says so.
  await battery(page, 'loading', false)
  // And it does end. A loading state nothing clears is a broken screen that measures clean.
  await expect(await cardRow(page, 'Charizard ex')).toBeVisible()
})

test('the screen when the cards do not load is his too, and trying again works', async ({
  page,
}) => {
  const mood: Mood = { fail: true }
  await stubServer(page, [], mood)
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)

  // What happened, and what to do next — in his words, and none of the server's.
  await expect(view(page)).toContainText('The cards did not load. Try again.')
  await expect(view(page)).not.toContainText('store_unreadable')
  await expect(view(page)).not.toContainText('inventory.json')

  await battery(page, 'load failed')

  // "Try again" tries again. A remedy that does not work is worse than none, because it is
  // the one he will press repeatedly before asking anyone.
  mood.fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(await cardRow(page, 'Charizard ex')).toBeVisible()
})

test('a body this screen cannot read fails the same way a dead server does', async ({ page }) => {
  /* The loader answered failures with `.then(ok, fail)`, which does not cover its own success
   * handler: a 200 whose body has no `cards` threw inside it, became an unhandled rejection,
   * and left the screen on "Getting the cards." with nothing shown and nothing to press. */
  await page.route(/\/inventory$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 1 }),
    })
  })
  /* THE LEDGER TOO, BECAUSE THIS CASE NAVIGATES ITSELF RATHER THAN GOING THROUGH `openList`.
     `Fulfillment.tsx` reads both on mount; only the one this case is about was stubbed, so the
     other went to the capture port — the owner's real ledger in the main checkout, on the one
     screen in this product a second person looks at. Named by `sealEveryTest`. */
  await page.route(/\/orders$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(NO_ORDERS) })
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)

  await expect(view(page)).toContainText('The cards did not load. Try again.')
  await expect(view(page), 'the screen is still waiting for an answer it already had').not.toContainText(
    'Getting the cards.',
  )
  await battery(page, 'unreadable body')
})

test('the card says which neighbour is at the back and which at the front, in a sentence', async ({ page }) => {
  /* UX-186. The sentence was "It sits between X and Y", which never said which of the two is at
     the back. Card 1 is at the far back (the owner's orientation), so the card toward the back
     is the one this card sits IN FRONT OF, and the card toward the front is the one it sits
     BEHIND. An unread neighbour counts, said as "an unread card" or "2 unread cards" (LOC-28). */
  const states = await stubServer(page, [])
  await page.route(/\/inventory$/, async (route) => {
    const body = inventoryBody(states) as { version: number; cards: Record<string, Record<string, unknown>> }
    body.cards['3/7'] = {
      ...body.cards['3/7'],
      place: {
        ...ORDER_COPY_PLACE,
        neighbors: {
          prev: { index: 6, slot: 6, name: 'Pidgeot ex', unread: 0 },
          next: { index: 8, slot: 8, name: null, unread: 2 },
        },
      },
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.goto(VIEW_ROUTE)
  await settleFonts(page)
  await openCard(page, 'Charizard ex')

  await expect(view(page).locator('.ff-where-between')).toHaveText(
    'Position: Pidgeot ex / 2 unread cards',
  )
  await battery(page, 'the neighbour sentence')
})

test('the screen with nothing to pull is his too', async ({ page }) => {
  await openList(page, [], { empty: true })
  await expect(view(page)).toContainText('No cards are for sale right now.')
  // No rows, so no controls except the ones the shell might draw — which is zero, and
  // `noWayOut` inside the battery is what says so.
  await battery(page, 'nothing to pull', false)
})

test('the screen when the photo is missing is his too', async ({ page }) => {
  await openList(page, [], { noPhoto: true })
  await (await cardRow(page, 'Charizard ex')).click()

  // The photo did not load and the card is not gone, so the screen says where it still is.
  await expect(view(page), 'the screen does not say the photo did not load').toContainText(/did not load/i)
  await expect(view(page), 'a photo that did not load is called missing').not.toContainText(/missing/i)
  await expect(view(page)).toContainText('The card is still in the place shown here.')
  await expect(view(page).locator('.fulfillment-photo')).toHaveCount(0)
  // D218: the seam is CSS now (`.ff-place-elem::before`), never part of `textContent`.
  await expect(view(page)).toContainText('Box 3Section 1Card 7')
  await battery(page, 'photo missing')
})

test('a refusal says what happened and what to do, in his words', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {
    sold: () => refuses('inventory_conflict', 'The staged import is locked; retry after batch.'),
  }
  await openList(page, wire, mood)

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)

  // What happened, and what to do next.
  await expect(view(page)).toContainText('Nothing was saved. Press Mark it sold again.')
  // The card is still his to sell, because nothing was recorded.
  await expect(page.getByRole('button', { name: 'Mark it sold' })).toBeVisible()
  // And none of the server's words are on screen — neither the code nor the sentence.
  await expect(view(page)).not.toContainText('inventory_conflict')
  await expect(view(page)).not.toContainText('locked')
  await battery(page, 'sale refused')
})

test('a failed re-read keeps the cards he has and says the list may have moved', async ({
  page,
}) => {
  const mood: Mood = {}
  await openList(page, [], mood)
  await expect(await cardRow(page, 'Charizard ex')).toBeVisible()

  // The Mac goes to sleep between the first read and the walk back to the list.
  mood.fail = true
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Back to the cards' }).click()

  await expect(view(page)).toContainText('These cards may have changed since they were last checked.')
  // The list he was using is still there. Taking it away because a re-read did not answer
  // leaves him with less than he had.
  await expect(await cardRow(page, 'Charizard ex')).toBeVisible()
  await battery(page, 'stale list')

  mood.fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(view(page)).not.toContainText('These cards may have changed')
})

test('the failed-undo message and its Undo live and die together, and neither leaves on a clock (UN-5)', async ({ page }) => {
  /* THE CLOCK IS FAKED AND ONLY ADVANCED (D136): there is no longer a timer here to wait out —
   * that is the whole point — so a real sleep would buy nothing a jump does not, and D136's own
   * rule against a sleep standing in for an assertion applies even more directly to proving an
   * ABSENCE of a timer than to outlasting one. Installed before the first navigation. */
  await page.clock.install()
  const wire: Wire[] = []
  const mood: Mood = {
    sold: (undo, key) =>
      undo
        ? busy()
        : { status: 200, body: { position: key, undone: false, restores_to: 'identified' } },
  }
  await openList(page, wire, mood)

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  const receipt = receiptFor(page, 'Box 3, Section 1, Card 7')
  await receipt.getByRole('button', { name: 'Undo' }).click()

  /* Held in screen-wide state, this sentence once outlived the control it named: a clock
   * closed the panel out from under it, leaving the instruction on screen pointing at a button
   * that was no longer there. The structural half of the fix is asserted first — the sentence
   * is INSIDE the panel that carries the Undo, so neither can outlive the other by
   * construction. */
  await expect(receipt).toContainText(/press Undo again/i)
  await expect(receipt.getByRole('button', { name: 'Undo' })).toBeVisible()

  /* NO CLOCK (UN-5, `docs/specs/undo.md` §11.1, D28/D57 amended 2026-09-25): a faked minute —
   * well past the old twenty-second window this panel used to close on — passes and BOTH
   * stand, together, exactly as before. What the prior draft of this case proved was the
   * opposite: that a clock eventually took them. That premise is gone; this is its
   * replacement. */
  await page.clock.runFor(60_000)
  await expect(receipt).toContainText(/press Undo again/i)
  await expect(receipt.getByRole('button', { name: 'Undo' })).toBeVisible()
})

test('finding #11 (the Opus review round) — `U` itself still undoes the newest sale a minute later, with its receipt open or closed', async ({
  page,
}) => {
  /* `useUndoHotkey` reads no clock (`kit/undo.ts`) — this is the shared hook's own proof on
   * this screen, pressing the key rather than only checking the button stayed visible. */
  await page.clock.install()
  const wire: Wire[] = []
  const mood: Mood = {}
  await openList(page, wire, mood)

  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(receiptFor(page, 'Box 3, Section 1, Card 7').getByRole('button', { name: 'Undo' })).toBeVisible()

  await page.clock.runFor(60_000)
  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length).toBe(1)
  expect(reversals(wire)[0]!.url).toContain('/inventory/3/7/sold')
  await expect(page.getByRole('button', { name: 'Charizard ex' })).toBeVisible()
  await expect(view(page).locator('.ff-receipt'), 'U on the sale the receipt names put up another receipt').toHaveCount(0)

  // Two sales, and the X on the newer one: `U` must not move on to the older card.
  await sellTwoAndCloseReceipt(page)
  await page.clock.runFor(60_000)
  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length, 'U sends one more reversal').toBe(2)
  expect(reversals(wire)[1]!.url, 'U reversed an older sale than the newest one').toContain('/inventory/1/3/sold')
  await expect(page.getByRole('button', { name: 'Iono' })).toBeVisible()

  // Both sales of this round are taken back, then one more is made and closed, so no receipt is open.
  await page.keyboard.press('u')
  await expect(page.getByRole('button', { name: 'Charizard ex' })).toBeVisible()
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()

  // Every receipt is closed and no row is drawn on a card view or in a search, so a refused U has to say so somewhere.
  mood.sold = (undo, key, states) =>
    undo ? busy() : soldModel(undo, key, states)
  const receipt = view(page).locator('.ff-receipt')

  await openCard(page, 'Pidgeot ex')
  await expect(receipt).toHaveCount(0)
  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length, 'U on a card view sends a reversal').toBe(4)
  await expect(receipt, 'a U refused on a card view says nothing').toContainText(/press Undo again/i)
  await expect(receipt).toContainText('Charizard ex')

  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await searchBox(page).fill('Pidgeot')
  await expect(view(page).locator('.card-locations-copy')).not.toHaveCount(0)
  // Out of the field, where U is a letter.
  await searchBox(page).blur()
  await expect(receipt).toHaveCount(0)
  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length, 'U in a search sends a reversal').toBe(5)
  await expect(receipt, 'a U refused in a search says nothing').toContainText(/press Undo again/i)
  await expect(view(page)).not.toContainText('store_busy')

  // A U that lands with every receipt closed puts one up: it says the sale is undone and which card came back.
  mood.sold = soldModel
  await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
  await expect(receipt).toHaveCount(0)
  await page.keyboard.press('u')
  await expect.poll(() => reversals(wire).length, 'U sends the reversal that lands').toBe(6)
  await expect(receipt, 'U took a card back and no receipt says so').toContainText('Sale undone.')
  await expect(receipt.locator('.ff-receipt-name'), 'the receipt does not name the card U took back').toHaveText('Charizard ex')
  await expect(receipt.getByRole('button', { name: 'Undo' }), 'a taken-back sale still offers an Undo').toHaveCount(0)
})

/* ------------------------------------------------------------------ finding a card by name
 *
 * THE TABLE BINDS THIS PATH EXACTLY AS HARD AS THE WALK. The row that says "every text node in
 * the view" says the view, not the screen that was easy to reach — which is the lesson this
 * file already records once, about the loading screen and the empty list going unmeasured for
 * as long as the walks only visited two screens. The search is four more screens: results,
 * no match, the search that did not answer, and a copy past its first step. Each is below.
 *
 * WHY IT EXISTS AT ALL, since a test file should say what it is defending. The store holds 229
 * cards, 176 of them with no name recorded, in box-walk order, with no photo on the row and no
 * filter over it. Reading down that list to find the card an order names is not a thing this
 * person can be asked to do, and the copy above `sellable` in Fulfillment.tsx called it a
 * haystack in as many words.
 */

/** Every photo in a search result, load attempted.
 *
 *  VISIBLE IS NOT DECODED, the same flake `openCard` records: `naturalWidth` reads 0 on a
 *  wide viewport while the identical measurement on a phone reads a true number. This waits
 *  for `complete`, which is the browser saying the attempt finished — and deliberately not for
 *  success, because a broken image is `complete` with a natural size of zero and that is the
 *  state the photo assertion has to be able to fail on. */
async function settlePhotos(page: Page): Promise<void> {
  const photos = view(page).locator('.card-locations-photo')
  const count = await photos.count()
  for (let index = 0; index < count; index += 1) {
    await photos.nth(index).evaluate(
      (node) =>
        new Promise<void>((settled) => {
          const img = node as HTMLImageElement
          if (img.complete) {
            settled()
            return
          }
          img.addEventListener('load', () => settled(), { once: true })
          img.addEventListener('error', () => settled(), { once: true })
        }),
    )
  }
}

/** The two copies of the fixture's one repeated card, in box-walk order. */
const EISCUE = ['Box 2, Section 1, Card 9', 'Box 4, Section 1, Card 2']
const [EISCUE_FIRST, EISCUE_SECOND] = EISCUE as [string, string]

test('the search narrows to the copies of one card, and clearing it gives the whole walk back', async ({
  page,
}) => {
  await openSearch(page, 'Eiscue', 2)

  // Narrowed, not sat beside: the walk is not on screen while a name is in the field.
  await expect(view(page).locator('.fulfillment-row')).toHaveCount(0)
  await expect(view(page).locator('.card-locations-place-large')).toHaveText(EISCUE)

  /* THE HALF THAT MATTERS MOST, because it is what the owner asked for by name: clearing the
   * field gives him back exactly the list he had before this session existed. A search that
   * cost him the walk would be a feature that took one away, on the one screen nobody has ever
   * watched him use. */
  await page.getByRole('button', { name: 'Show every card' }).click()
  await expect(searchBox(page), 'the field kept the name after showing every card').toHaveValue('')
  await expectWalk(page, WALK)
  await expect(view(page).locator('.card-locations-copy')).toHaveCount(0)

  // And emptying the field by hand is the same door. Two ways out, one destination.
  await searchBox(page).fill('Eiscue')
  await showEveryCopy(page)
  await expect(view(page).locator('.card-locations-copy')).toHaveCount(2)
  await searchBox(page).fill('')
  await expectWalk(page, WALK)
})

test('the search rows ask for the card crop', async ({ page }) => {
  await openSearch(page, 'Eiscue', 2)
  const photos = view(page).locator('.card-locations-copies .card-locations-photo')
  await expect(photos).toHaveCount(2)
  for (const photo of await photos.all()) {
    await expect(photo).toHaveAttribute('src', /[?&]crop=card(&|$)/)
    await expect(photo).toHaveAttribute('loading', 'lazy')
    await expectSizedPhoto(photo, 'a copy in the list')
  }
  /* The layout draws one past 480 px only at a phone width, which `setViewport` skips while phone is off,
   * so the picture's column is widened here, to a width that the words beside it cannot take back. */
  await page.addStyleTag({ content: '.ff .card-locations-copy { grid-template-columns: 600px minmax(0, 1fr) !important; }' })
  for (const photo of await photos.all()) await expectWidePhoto(photo, 'a copy drawn wide in the list')
})

/* The copy with no place is the one in the lower box, so box order alone would draw it first. */
test('a searched copy with no place comes after the copy he can walk to, and the fold names no box for it', async ({
  page,
}) => {
  await openList(page, [], { unplaced: '2/9' })
  await searchBox(page).fill('Eiscue')
  const copies = view(page).locator('.card-locations-copy')
  await expect(copies.first(), 'the first copy drawn is not the one he can walk to').toContainText(EISCUE_SECOND)
  await expect(view(page).locator('.ff-more-where'), 'the fold names a box for a copy with no place').toHaveText('')
})

test('a searched copy with no place says it cannot be shown, and offers no Pull', async ({ page }) => {
  await openSearch(page, 'Eiscue', 2, [], { unplaced: '2/9' })
  const copies = view(page).locator('.card-locations-copy')
  const placed = copies.filter({ hasText: EISCUE_SECOND })
  await expect(placed.getByRole('button', { name: 'Pull' }), 'control: the placed copy offers Pull').toBeVisible()
  const unplaced = copies.filter({ hasNotText: EISCUE_SECOND })
  await expect(unplaced, 'the copy with no place does not say so').toContainText(
    'The place of this card cannot be shown. Ask for help finding it.',
  )
  await expect(unplaced, 'it points to a place below that is not there').not.toContainText('in the place below')
  await expect(unplaced.getByRole('button', { name: 'Pull' }), 'a copy he cannot find offers Pull').toHaveCount(0)
  await expect(placed.locator('.position-bar'), 'control: the placed copy draws its bar').toHaveCount(1)
  await expect(unplaced.locator('.position-bar'), 'a copy that stands in no box draws a bar').toHaveCount(0)
})

test('a copy with a photo and no place says so across both columns, and no blank block stands above its photo', async ({
  page,
}) => {
  await openSearch(page, 'Eiscue', 2, [], { uncounted: '2/9' })
  const lost = view(page).locator('.card-locations-copy', { hasText: 'The place of this card cannot be shown.' })
  const sentence = lost.getByText('The place of this card cannot be shown.')
  const photo = lost.locator('.card-locations-photo')
  for (const size of [{ width: 1440, height: 900 }, { width: 820, height: 1180 }]) {
    await setViewport(page, size)
    await settleLayout(page)
    const said = await boxOf(sentence)
    const shot = await boxOf(photo)
    expect(Math.abs(said.x - shot.x), `${size.width}: the sentence does not start at the left of the card`).toBeLessThanOrEqual(2)
    expect(shot.y - (said.y + said.height), `${size.width}: a blank block stands between the sentence and the photo`).toBeLessThanOrEqual(40)
    expect(shot.y, `${size.width}: the sentence stands on the photo`).toBeGreaterThanOrEqual(said.y + said.height)
  }
})

/* The pick list reads its copies from `/orders/walk-plan`, not from the search. */
test('an owed card with a copy that has no place draws, says it cannot be shown, and offers no Pull on that copy', async ({
  page,
}) => {
  const lost = { ...ORDER_WALK_COPY, key: '7/1', has_photo: false, capture_id: 'cap-lost', cid: null, place: null, here: false }
  const plan = {
    ...ONE_OPEN_ORDER_PLAN,
    stops: [{ ...ONE_OPEN_ORDER_PLAN.stops[0]!, takes: [{ ...ORDER_TAKE, copies: [ORDER_WALK_COPY, lost] }] }],
  }
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan })

  const copies = view(page).locator('.ff-owed-card', { hasText: 'Charizard ex' }).locator('.card-locations-copy')
  await expect(copies, 'the two copies are not both drawn').toHaveCount(2)
  const placed = copies.filter({ hasText: 'Box 3, Section 1, Card 7' })
  await expect(placed.getByRole('button', { name: 'Pull' }), 'control: the placed copy offers Pull').toBeVisible()
  const unplaced = copies.filter({ hasNotText: 'Box 3, Section 1, Card 7' })
  await expect(unplaced, 'the copy with no place does not say so').toContainText(
    'The place of this card cannot be shown. Ask for help finding it.',
  )
  await expect(unplaced.getByRole('button', { name: 'Pull' }), 'a copy he cannot find offers Pull').toHaveCount(0)
})

test('the pull photo asks for the card crop and its zoom shows the whole photo', async ({ page }) => {
  await openList(page)
  await openCard(page, 'Charizard ex')
  await expect(view(page).locator('.fulfillment-photo')).toHaveAttribute('src', /[?&]crop=card(&|$)/)
  await view(page).getByRole('button', { name: 'Show the photo bigger' }).click()
  const zoomed = page.locator('.ff-zoom-img')
  await expect(zoomed).toBeVisible()
  expect(await zoomed.getAttribute('src')).not.toContain('crop=')
  await expectWholePhoto(zoomed, 'the full view on the Fulfiller page')
  await zoomed.click()
  await expect(zoomed).toHaveCount(0)
  await expectSizedPhoto(view(page).locator('.fulfillment-photo'), 'the card he is pulling')
  /* A tablet held upright draws his card far wider. */
  await setViewport(page, { width: 820, height: 1180 })
  await expectWidePhoto(view(page).locator('.fulfillment-photo'), 'the card he is pulling on an upright tablet')
})

test('every copy the search finds is its own card, with its own photo, place, bar and action', async ({
  page,
}) => {
  /* The owner's ruling, asserted rather than described: a card with copies in four places
   * gives him four cards to scroll, so he walks to whichever slot is nearest. Copies are
   * fungible (D7), so the choice is his — and a screen that picked one for him is wrong every
   * time the box it picked is the one across the room. */
  await openSearch(page, 'Eiscue', 2)
  await settlePhotos(page)

  await expect(view(page).locator('.card-locations-copy .card-locations-photo')).toHaveCount(2)
  await expect(view(page).locator('.card-locations-copy .position-bar')).toHaveCount(2)
  await expect(view(page).getByRole('button', { name: 'Pull' })).toHaveCount(2)

  // One of the two is `captured` and the other `identified`. Both are on screen, which is D7's
  // "every unsold copy is sellable" — there is no per-position listing flag left to filter on.
  for (const place of EISCUE) {
    const card = copyCard(page, place)
    await expect(card.locator('.card-locations-photo')).toHaveCount(1)
    await expect(card.getByRole('button', { name: 'Pull' })).toBeVisible()
  }
})

test('a searched copy whose photo did not load says so, and never that it is missing', async ({ page }) => {
  await openSearch(page, 'Eiscue', 2, [], { noPhoto: true })
  for (const place of EISCUE) {
    const card = copyCard(page, place)
    await card.scrollIntoViewIfNeeded()
    await expect(card, 'the copy does not say its photo did not load').toContainText(/did not load/i)
    await expect(card, 'a photo that did not load is called missing').not.toContainText(/missing/i)
    await expect(card.getByRole('button', { name: 'Pull' }), 'the copy can still be pulled').toBeVisible()
  }
})

test('the sale is not one tap of overshoot from the pull, on a search result too', async ({
  page,
}) => {
  await openSearch(page, 'Eiscue', 2)
  const card = copyCard(page, EISCUE_FIRST)

  const pull = await boxOf(card.getByRole('button', { name: 'Pull' }))
  await card.getByRole('button', { name: 'Pull' }).click()
  const sell = await boxOf(card.getByRole('button', { name: 'Mark it sold' }))

  /* `CardLocations` gives every copy a single one-press "Mark sold" and says in its own header
   * that the overshoot is the thing it does not cover. This is the cover: the same two steps in
   * the same two places the card panel uses, wired in through `renderAction`. A finger that
   * lands twice — the ordinary way a person presses a button that did not seem to respond —
   * must not sell the card, so the second control may not occupy any part of the first one's
   * footprint. Measured, not argued. */
  expect(
    overlaps(pull, sell),
    `Mark sold overlaps where Pull was, so a double-tap on Pull sells the card — pull ${JSON.stringify(pull)}, sale ${JSON.stringify(sell)}`,
  ).toBe(false)
  expect(sell.y, 'Mark sold begins above where Pull ended').toBeGreaterThanOrEqual(
    pull.y + pull.height,
  )
})

test('only one copy is ever past its first step, so only one fill is on screen', async ({
  page,
}) => {
  /* docs/DESIGN.md reserves the solid accent for a screen with exactly one thing to do. A
   * search can put four copies of one card on screen, so the rule has to survive that: pulling
   * a second copy moves the pull rather than adding a second loud button. */
  await openSearch(page, 'Eiscue', 2)
  await expect(view(page).locator('.pull-confirm')).toHaveCount(0)

  await copyCard(page, EISCUE_FIRST).getByRole('button', { name: 'Pull' }).click()
  await expect(view(page).locator('.pull-confirm')).toHaveCount(1)

  await copyCard(page, EISCUE_SECOND).getByRole('button', { name: 'Pull' }).click()
  await expect(view(page).locator('.pull-confirm')).toHaveCount(1)
  await expect(copyCard(page, EISCUE_SECOND)).toContainText('Pulled.')
  // And the first copy has gone back to offering its first step.
  await expect(copyCard(page, EISCUE_FIRST)).not.toContainText('Pulled.')
  await expect(copyCard(page, EISCUE_FIRST).getByRole('button', { name: 'Pull' })).toBeVisible()
})

/* D218: this card's own `.card-locations-place-large` paragraph keeps the server's raw
 * `Position.label` on purpose — `PositionLabel.tsx`'s header names this firewall and
 * `docs/DESIGN.md`'s hard floors are why it stays untouched. The two ACCESSIBLE NAMES this
 * same card carries are not that paragraph: the photo's `alt` (`CardLocations.tsx:FulfillerCard`)
 * and the Pull button's `aria-label` (`Fulfillment.tsx:actionFor`) each compose a SENTENCE
 * around the label, and neither has a `::before` to draw a separator with — both read through
 * `sayPlace` before they reach a screen reader. */
test('the card speaks its place without the server\'s middle dot, in what a screen reader hears', async ({
  page,
}) => {
  await openSearch(page, 'Eiscue', 2)

  const card = copyCard(page, EISCUE_FIRST)
  const photoAlt = await card.locator('img.card-locations-photo').getAttribute('alt')
  expect(photoAlt).not.toMatch(/[·•]/)
  expect(photoAlt).toBe(`The card in ${EISCUE_FIRST.replace(/ · /g, ', ')}`)

  const pullName = await card.getByRole('button', { name: 'Pull' }).getAttribute('aria-label')
  expect(pullName).not.toMatch(/[·•]/)
  expect(pullName).toBe(`Pull ${EISCUE_FIRST.replace(/ · /g, ', ')}`)

  // AND THE DISPLAYED PARAGRAPH IS UNTOUCHED — the one exception this sweep leaves alone.
  await expect(card.locator('.card-locations-place-large')).toHaveText(EISCUE_FIRST)
})

test(`a copy sold from a search result leaves both lists, and keeps its undo for ${UNDO_FLOOR_MS / 1000}s`, async ({
  page,
}) => {
  await page.clock.install()   // before the first navigation, as in the list case above
  const wire: Wire[] = []
  await openSearch(page, 'Eiscue', 2, wire)

  await sellCopy(page, EISCUE_FIRST)

  // The sale names the copy, not the card: D7 keeps a position per copy precisely so that a
  // pull can mark ONE of them and leave the rest alone.
  expect(wire.map((call) => call.undo), 'the sale reached the server as a sale').toEqual([false])
  expect(wire[0]!.url, 'the sale named the copy he pulled').toContain('/inventory/2/9/sold')

  /* IT LEAVES THE SEARCH RESULT. The copies in hand were fetched before the sale and cannot
   * know about it, and `CardLocations` draws each copy's own state from the wire — so a copy
   * left standing would read "In the boxes." beside a receipt reading "Marked sold.", which is
   * the screen contradicting itself in front of the one person who cannot ask which half is
   * true. The other copy stays: it is a different physical card. */
  await expect(copyCard(page, EISCUE_FIRST)).toHaveCount(0)
  await expect(copyCard(page, EISCUE_SECOND)).toBeVisible()

  const undo = receiptFor(page, EISCUE_FIRST).getByRole('button', { name: 'Undo' })
  await expect(undo, 'a sale made from a search result was offered no undo').toBeVisible()

  // And it leaves the walk underneath, which is the same physical card seen the other way in.
  await page.getByRole('button', { name: 'Show every card' }).click()
  await expectWalk(page, WALK.filter((place) => place !== EISCUE_FIRST))

  /* The same fake clock as the list case, for the same reason (D136), and the receipt has
   * survived clearing the search since it is rendered above every screen this view has. The
   * window is a promise to a person who has just put a card in an envelope and looked up. */
  await page.clock.runFor(UNDO_FLOOR_MS + 500)
  await expect(undo, `undo left before ${UNDO_FLOOR_MS}ms`).toBeVisible()

  await undo.click()
  expect(wire.map((call) => call.undo), 'the withdrawal reached the server').toEqual([false, true])
  await expectWalk(page, WALK)

  // And back into the search results too, because it is back in the boxes.
  await searchBox(page).fill('Eiscue')
  await showEveryCopy(page)
  await expect(view(page).locator('.card-locations-place-large')).toHaveText(EISCUE)
})

test('the ordinary search passes the whole table at every step', async ({ page }) => {
  await openSearch(page, 'Eiscue', 2)
  await battery(page, 'search results')

  await copyCard(page, EISCUE_FIRST).getByRole('button', { name: 'Pull' }).click()
  await expect(copyCard(page, EISCUE_FIRST)).toContainText('Pulled.')
  await battery(page, 'search pulled')

  await copyCard(page, EISCUE_FIRST).getByRole('button', { name: 'Mark it sold' }).click()
  await expect(view(page)).toContainText('Marked sold.')
  await battery(page, 'search sold')
})

test(`every position label in a search result is at least ${PLACE_FLOOR}px and tabular`, async ({
  page,
}) => {
  await openSearch(page, 'Eiscue', 2)
  await bigTabularPlaces(page, 'search results', '.card-locations-place-large')
})

for (const screen of WIDTHS) {
  test(`a searched copy's photo is at least ${PHOTO_FLOOR}px on its short edge — ${screen.name}`, async ({
    page,
  }) => {
    /* The phone is the case this row keeps failing on, and it failed here too before the
     * stylesheet was changed for it: the group's own bordered box and the copy's, nested,
     * spend 96px of a 375px screen on padding and left the photo at 227px. Measured at 1280
     * alone it cleared the floor with room to spare — which is the shape of the miss this
     * whole two-width loop exists for. */
    await setViewport(page, { width: screen.width, height: screen.height })
    await openSearch(page, 'Eiscue', 2)
    await settlePhotos(page)

    const painted = await paintedPhoto(page, '.card-locations-photo')
    // A broken image still has a layout box, so the box alone cannot say whether there is a
    // photograph in it — the difference between measuring a CSS rule and measuring a card.
    expect(painted.natural, 'the photo did not decode, so nothing was measured').toBeGreaterThan(0)
    expect(
      Math.round(Math.min(painted.width, painted.height)),
      `painted short edge at ${screen.width}px`,
    ).toBeGreaterThanOrEqual(PHOTO_FLOOR)

    await noSmallText(page, `${screen.name} search`)
    await fatTargets(page, `${screen.name} search`)
  })
}

test('the screen with no card of that name is his too', async ({ page }) => {
  await openList(page)
  await searchBox(page).fill('Zamazenta')

  // What is true, and the one thing he can do about it. No count, no "0 results", no empty
  // panel — none of those tell him anything he can act on.
  await expect(view(page)).toContainText('No card here has that name. Check the spelling.')
  await battery(page, 'no match')

  // And the way out is still there, which is the whole reason it sits above the results.
  await page.getByRole('button', { name: 'Show every card' }).click()
  await expectWalk(page, WALK)
})

/* UX-049: the old sentence, "Type the name again," was a remedy that cannot work — the
 * search FAILED, and retyping asks the same broken thing again. It also read the same for a
 * real failure and for a genuine no-match ("zzzz"), which `found.total === 0`'s own branch
 * already answers correctly and is untouched here. The fix says the search itself could not
 * run and points at the one control on screen that helps: clearing it. */
test('a search that cannot run says so and offers a step that helps, in his words', async ({
  page,
}) => {
  const mood: Mood = { searchFail: true }
  await openList(page, [], mood)
  await searchBox(page).fill('Eiscue')

  await expect(view(page)).toContainText(
    'The search could not run right now. Clear it to look through a box instead.',
  )
  /* None of the server's own words. `useSearch` hands this screen a `Failure` carrying the
   * server's sentence and its code, and `server.ts:describeFailure` says in its own comment
   * that this view does not use it — those strings name a file and a state, and every one of
   * them is correct and none of them is his. */
  await expect(view(page)).not.toContainText('store_unreadable')
  await expect(view(page)).not.toContainText('inventory.json')
  await battery(page, 'search failed')

  /* And the remedy is a real one. A sentence telling him to type the name again, on a screen
   * where typing the name again cannot work, is worse than no sentence — it is the one he will
   * follow repeatedly before asking anyone. */
  mood.searchFail = false
  await searchBox(page).fill('Eiscu')
  await showEveryCopy(page)
  await expect(view(page).locator('.card-locations-place-large')).toHaveText(EISCUE)
})

test('a refused sale from a search result says so beside the control it names', async ({
  page,
}) => {
  const mood: Mood = {
    sold: () => refuses('inventory_conflict', 'The staged import is locked; retry after batch.'),
  }
  await openSearch(page, 'Eiscue', 2, [], mood)
  const card = copyCard(page, EISCUE_FIRST)
  await card.getByRole('button', { name: 'Pull' }).click()
  await expect(card).toContainText('Pulled.')
  await pressInTheMiddle(page, card.getByRole('button', { name: 'Mark it sold' }))

  /* THE SENTENCE IS ON THE COPY HE PRESSED, not at the top of a list he has scrolled past.
   * `trouble` is screen-wide state and the browse list draws it under the heading, which is
   * right there and wrong here — a search can be four copies long, and an instruction to press
   * a button he cannot see is an instruction to press nothing. */
  await expect(card).toContainText('Nothing was saved. Press Mark it sold again.')
  await expect(card.getByRole('button', { name: 'Mark it sold' })).toBeVisible()

  // Nothing was recorded, so the copy did not leave either list.
  await expect(view(page).locator('.card-locations-copy')).toHaveCount(2)
  await expect(view(page)).not.toContainText('Marked sold.')
  // And none of the server's words are on screen — neither the code nor the sentence.
  await expect(view(page)).not.toContainText('inventory_conflict')
  await expect(view(page)).not.toContainText('locked')
  await battery(page, 'search sale refused')
})

/* ------------------------------------------------------------------ pooled, not located
 *
 * The owner's ruling ("Code cards are pooled inventory, not located", docs/decisions/;
 * `pipeline/games.py`'s `located` flag) asks for exactly this assertion by name: non-located
 * cards never enter the Fulfillment view or the pull flow, "asserted in
 * app/tests/fulfillment.spec.ts rather than left to prose". A pooled card is a count with
 * no box, section or card position — there is nothing for this screen to send him to — and
 * the server keeps serving its row everywhere because the OWNER's screens still count and
 * search it, so the view is what filters, and the view is what this measures.
 */

test('a pooled card is never on his screen — not on the walk, not in a search, not in a count', async ({
  page,
}) => {
  await openList(page)

  /* THE BROWSE. `5/2` is unsold, photographed and named, and must be nowhere: not a row
   * (the walk is asserted whole, so an extra row fails above too), not its name, not the
   * pooled fact's words — and NOT in the unplaced count, which stays at the one
   * coerce-failure row. That count's sentence ends "Ask for help", and a pooled card is
   * working as designed: counting it there sends someone to fix nothing. */
  await expectWalk(page, WALK)
  await expect(view(page)).not.toContainText('Trade Token')
  await expect(view(page)).not.toContainText('pooled')
  await expect(view(page)).toContainText('1 card for sale is not shown here')

  /* THE SEARCH — the second way in, held to the same rule. The stub serves the pooled
   * card's group exactly as `GET /search` would (the server filters nothing), so what this
   * measures is the view dropping it: no copy card, no photo, no Pull, no position bar,
   * and no fill anywhere on the screen. */
  await searchBox(page).fill('Trade Token')
  await expect(view(page)).toContainText(
    'That card is not kept in the boxes, so there is nothing to pull.',
  )
  await expect(view(page).locator('.card-locations-copy')).toHaveCount(0)
  await expect(view(page).getByRole('button', { name: 'Pull' })).toHaveCount(0)
  await expect(view(page).locator('.position-bar')).toHaveCount(0)
  /* Not the sold sentence: "every copy is sold" is a lie about a card that was never in
   * the boxes, and the difference matters to the person who reads it — sold means gone,
   * this means never his. */
  await expect(view(page)).not.toContainText('Every copy of that card is sold.')

  /* And the sentence he does see is held to the whole table, like every other screen. */
  await battery(page, 'pooled search')

  // The way back is intact, and the walk comes back without the pooled card, as always.
  await page.getByRole('button', { name: 'Show every card' }).click()
  await expectWalk(page, WALK)
})

test('a copy sold here since the count is said in his words', async ({ page }) => {
  /* THE OWNER'S RULING, OVER MY OBJECTION (D115). I argued the Fulfiller should see the
     estimate alone — `docs/DESIGN.md` bans jargon on this view and D5 says he gets no vote on
     owner-side bookkeeping — and was overruled: both figures are drawn everywhere.

     It earns its place. The count beside "for sale" is the ESTIMATE, so it moves the instant a
     copy is pulled; without this sentence the number simply changes under him with no reason
     given, which is the one thing this view's constraints table will not have. One sentence,
     so D5's "nothing is explained twice" holds, and every word of it clears the banned-word
     walk this file already runs. */
  await openSearch(page, 'Eiscue', 2, [], { soldHere: 1 })
  await expect(view(page)).toContainText('1 copy sold here since we last counted.')
  /* AND THE COUNT BESIDE "for sale" IS THE ESTIMATE — two copies on hand, two read live, one
     sold here since, so one is for sale. Drawing the raw reading would say two while he holds
     one, which is the shelf disagreement D7 exists to prevent, on the one screen where a
     person is standing at the shelf. */
  await expect(view(page)).toContainText('1 for sale')
})

/* ---------------------------------------------------------------------------------------
 * FOLDED FROM `app/tests/pull-confirm.spec.ts` (test-audit lane L6, item M1). That file
 * measured step 6's ONE COMPONENT, before any real screen carried it — the same table rows
 * quoted at the top of this file, against `#/gallery`'s specimens rather than against this
 * view. It named this file as the one that would cover it once a view existed: "the rest ...
 * arrive with the views that carry them at step 7."
 *
 * THE DEFAULT STATE'S OWN NUMBERS ARE NOT REPEATED HERE. `battery()` already measures the
 * real `.pull-confirm` button in that state — the tap target, the gap, the label size, the
 * contrast — every time it draws mid-flow ('pulled' above, 'search pulled' below). Moving
 * those three assertions here would check the same rendered pixels twice under a new name.
 *
 * WHAT ONLY THE GALLERY CAN SHOW IS `disabled` AND `keyHint`. `PullConfirm.tsx`'s own doc
 * comment: `disabled` is "Never true in the Fulfillment view" and `keyHint` is "Owner-side
 * only" — omitted here, which is exactly the Fulfillment case. So this view can never put
 * either state on screen, and the component's own contract for them has no other witness.
 * The adjacent-gap and key-hint tests are the same shape: properties of the SPECIMEN SHEET's
 * layout and of the component's own `keyHint` branch, neither reachable from `/#/fulfillment`.
 *
 * A SEPARATE `beforeEach`, NOT `sealEveryTest({ store: true })` FOR THE WHOLE FILE. Unlike
 * this file's own route, `/#/gallery` renders the owner's shell — a sidebar, a command
 * palette — which this file's own comment above says the Fulfiller's route never draws and
 * never needed stubbed. Widening the file's shared seal config to feed that shell by default
 * would be answering routes for every one of the tests above that has no reason to reach
 * them. This block's own hook adds exactly what `/#/gallery` reads on mount instead.
 */
test.describe('the pull-confirm component, every state the real view cannot show', () => {
  /* THE GALLERY'S OWN ROUTE, hash form, verbatim. A path-style '/gallery' is served
   * index.html by Vite, mounts the app with an empty hash, and renders the capture screen —
   * a passing navigation to the wrong view, exactly the trap `VIEW_ROUTE` above is written
   * against. The `beforeEach` below asserts the default specimen is on screen before any
   * test measures anything, so a route this wrong fails there and loudly. */
  const GALLERY = '/#/gallery'

  /** Every state the gallery renders, by its data-specimen name — `Gallery.tsx`'s own
   *  comment keeps these four in this order for the gap test below. */
  const KIT_STATES = ['pressed', 'disabled', 'with-key'] as const

  function kitButtonFor(page: Page, state: string): Locator {
    return page.locator(`[data-specimen="${state}"] .pull-confirm`)
  }

  test.beforeEach(async ({ page }) => {
    /* THE SHELL'S OWN READS, on a route that (unlike `/#/fulfillment`) draws it. Shapes
       borrowed from `shell.ts`'s own small-store fixture, which `pull-confirm.spec.ts` took
       through `sealEveryTest({ store: true })` before this fold. */
    await page.route(/\/boxes$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ boxes: [] }),
      }),
    )
    await page.route(/\/inventory$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 2, cards: {}, boxes: {}, listings: {} }),
      }),
    )
    await page.goto(GALLERY)
    await expect(kitButtonFor(page, 'default')).toBeVisible()
  })

  for (const state of KIT_STATES) {
    test(`${state}: tap target is at least ${TARGET_FLOOR}x${TARGET_FLOOR}px`, async ({ page }) => {
      const box = await kitButtonFor(page, state).boundingBox()
      expect(box, 'the button has no layout box').not.toBeNull()
      expect(box!.height).toBeGreaterThanOrEqual(TARGET_FLOOR)
      expect(box!.width).toBeGreaterThanOrEqual(TARGET_FLOOR)
    })

    test(`${state}: label is at least ${BODY_FLOOR}px`, async ({ page }) => {
      const size = await kitButtonFor(page, state).evaluate(
        (node) => window.getComputedStyle(node).getPropertyValue('font-size'),
      )
      expect(Number.parseFloat(size)).toBeGreaterThanOrEqual(BODY_FLOOR)
    })

    test(`${state}: label on fill clears ${CONTRAST_FLOOR}:1`, async ({ page }) => {
      const button = kitButtonFor(page, state)
      const styleOf = (property: string) =>
        button.evaluate((node, prop) => window.getComputedStyle(node).getPropertyValue(prop), property)
      const fill = parseRgb(await styleOf('background-color'))
      const label = parseRgb(await styleOf('color'))
      expect(fill, `unreadable fill on ${state}`).not.toBeNull()
      expect(label, `unreadable label color on ${state}`).not.toBeNull()
      // A transparent fill would make the ratio below meaningless — and it is exactly what
      // a stylesheet that failed to load looks like. Assert the fill is really there first.
      expect(fill!.a, 'the fill is not opaque, so the measured ratio is not the one on screen')
        .toBe(1)
      expect(label!.a).toBe(1)
      expect(contrastRatio(fill!, label!)).toBeGreaterThanOrEqual(CONTRAST_FLOOR)
    })
  }

  test(`adjacent tap targets are at least ${GAP_FLOOR}px apart`, async ({ page }) => {
    // The gallery stacks its four specimens (default, pressed, disabled, with-key), so this
    // measures the vertical gaps — the one shape the real view, with a single button on
    // screen at a time, cannot produce.
    const ALL_STATES = ['default', 'pressed', 'disabled', 'with-key'] as const
    const boxes = await Promise.all(ALL_STATES.map((state) => kitButtonFor(page, state).boundingBox()))

    for (const [index, box] of boxes.entries()) {
      expect(box, `${ALL_STATES[index]} has no layout box`).not.toBeNull()
    }

    for (let index = 1; index < boxes.length; index += 1) {
      const previous = boxes[index - 1]!
      const current = boxes[index]!
      const gap = current.y - (previous.y + previous.height)
      expect(gap, `${ALL_STATES[index - 1]} -> ${ALL_STATES[index]}`).toBeGreaterThanOrEqual(GAP_FLOOR)
    }
  })

  test('the key hint is owner-side only, and absent by default', async ({ page }) => {
    // docs/DESIGN.md: "Every choice shows its key ... The Fulfiller's screens are touch and
    // show none." This asserts the direction PullConfirm's own contract resolves that in:
    // no chip with no `keyHint` prop, one chip with one.
    await expect(kitButtonFor(page, 'default').locator('kbd')).toHaveCount(0)
    await expect(kitButtonFor(page, 'with-key').locator('kbd')).toHaveCount(1)
  })
})

/* ------------------------------------------------------------------ the parcel name (D193) */

/* THE CARD SAYS WHO THE PARCEL GOES TO. Where a parcel name is known it leads as "Ship To", and the
   buyer follows as "Bought By" only when it is someone else's name. With no parcel name the card
   keeps "For <buyer>", and never guesses a parcel name from the buyer. */

const SHIPPED_TO_OTHER = {
  ...ONE_OPEN_ORDER,
  orders: [{ ...ONE_OPEN_ORDER.orders[0]!, ship_to: 'Mina Park' }],
}

test('a card whose parcel name differs from the buyer says Ship To that name, and Bought By the buyer', async ({
  page,
}) => {
  await openList(page, [], { orders: SHIPPED_TO_OTHER, plan: ONE_OPEN_ORDER_PLAN })
  await openCard(page, 'Charizard ex')

  await expect(view(page).locator('.ff-shipto')).toContainText('Ship To')
  await expect(view(page).locator('.ff-shipto')).toContainText('Mina Park')
  await expect(view(page).locator('.ff-shipto')).toContainText(`Bought By ${ORDER_BUYER}`)
  await expect(view(page).locator('.ff-shipto .ff-card-order-id')).toContainText(ORDER_NUMBER)
  await expect(view(page)).not.toContainText(`For ${ORDER_BUYER}`)
})

test('a card whose parcel name is the buyer draws Ship To once, and no Bought By', async ({ page }) => {
  const shipsToBuyer = {
    ...ONE_OPEN_ORDER,
    orders: [{ ...ONE_OPEN_ORDER.orders[0]!, ship_to: ORDER_BUYER }],
  }
  await openList(page, [], { orders: shipsToBuyer, plan: ONE_OPEN_ORDER_PLAN })
  await openCard(page, 'Charizard ex')

  await expect(view(page).locator('.ff-shipto')).toContainText(`Ship To ${ORDER_BUYER}`)
  await expect(view(page).locator('.ff-shipto')).not.toContainText('Bought By')
})

test('a card whose order names no parcel keeps For the buyer, with no Ship To line', async ({ page }) => {
  await openList(page, [], { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN })
  await openCard(page, 'Charizard ex')

  await expect(view(page)).toContainText(`For ${ORDER_BUYER}`)
  await expect(view(page).locator('.ff-shipto')).toHaveCount(0)
})

/* ------------------------------------------------------------------ a write that fails re-reads the list
 *
 * D73: a screen re-reads after every write that settles, a refusal and a 5xx included. A 5xx may still have committed
 * (the server can fail after it writes), so the screen cannot know the list is unchanged. Every Fulfillment write's
 * failure path must reach the same re-read the answer path already reaches. The cases below cover each write the
 * screen sends: the sale, the sale through an order, the undo of each, and a refusal. */

/** `GET /inventory` answers after the write at wire index `at`: the re-read that write caused. */
const listReadsAfter = (mood: Mood, at: number) => (mood.listReads ?? []).filter((seen) => seen > at).length

/** The sentence the screen says after a sale that failed. It is false when the store recorded the sale. */
const NOTHING_SAVED = 'Nothing was saved.'

const SERVER_FAILED = 'The store did not answer.'

test('a 5xx Mark it sold re-reads the list', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = { sold: () => fails('store_unavailable', SERVER_FAILED) }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)

  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  await expect
    .poll(() => listReadsAfter(mood, 0), {
      message: 'the 5xx sale is followed by a list read: no GET /inventory reached the server after the sale',
    })
    .toBeGreaterThan(0)
})

test('after a 5xx, the screen does not say nothing was saved', async ({ page }) => {
  /* The store recorded the sale before the server failed to answer, so "Nothing was saved" is false. The re-read
   * shows the store: the sold card has left the list. */
  const wire: Wire[] = []
  const mood: Mood = {
    sold: (_undo, key, states) => {
      states[key] = 'sold'
      return fails('store_unavailable', SERVER_FAILED)
    },
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)

  // Settled once the failure is handled: either the sentence is on screen, or the list has been read again.
  await expect
    .poll(
      async () => ((await view(page).textContent()) ?? '').includes(NOTHING_SAVED) || listReadsAfter(mood, 0) > 0,
      { message: 'the failed sale has been handled' },
    )
    .toBe(true)
  await expect(view(page), 'the sale committed, so the screen must not say nothing was saved').not.toContainText(
    NOTHING_SAVED,
  )
  await expect(
    page.getByRole('button', { name: 'Charizard ex' }),
    'the list shows the store: the sold card has left it',
  ).toHaveCount(0)
})

test('a refused Mark it sold re-reads the list', async ({ page }) => {
  // A refusal the screen has no word for. The server still says the screen was behind, so the list is read again.
  const wire: Wire[] = []
  const mood: Mood = {
    sold: () => refuses('sale_built_on', 'This card is built on another card, so it cannot be sold here.'),
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)

  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  await expect
    .poll(() => listReadsAfter(mood, 0), {
      message: 'the refused sale is followed by a list read: no GET /inventory reached the server after the refusal',
    })
    .toBeGreaterThan(0)
})

test('a 5xx on a sale through an order re-reads the list', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {
    orders: ONE_OPEN_ORDER,
    plan: ONE_OPEN_ORDER_PLAN,
    pull: () => fails('store_unavailable', SERVER_FAILED),
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)

  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  expect(wire[0]!.url, 'the sale went through the order').toContain('/orders/pull')
  await expect
    .poll(() => listReadsAfter(mood, 0), {
      message: 'the 5xx pull is followed by a list read: no GET /inventory reached the server after the pull',
    })
    .toBeGreaterThan(0)
})

test('a 5xx on the Undo of a sale re-reads the list', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {
    sold: (undo, key, states) => (undo ? fails('store_unavailable', SERVER_FAILED) : soldModel(undo, key, states)),
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)

  await receiptFor(page, 'Box 3, Section 1, Card 7').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => wire.length, 'the undo reaches the server').toBe(2)
  expect(wire.map((call) => call.undo), 'the second write reversed the sale').toEqual([false, true])
  const receipt = receiptFor(page, 'Box 3, Section 1, Card 7')
  await expect(receipt, 'an undo with no answer no longer says to press Undo again').toContainText(/press Undo again/i)
  await expect(receipt.getByRole('button', { name: 'Undo' }), 'an undo with no answer took the Undo away').toBeVisible()
  await expect
    .poll(() => listReadsAfter(mood, 1), {
      message: 'the 5xx undo is followed by a list read: no GET /inventory reached the server after the undo',
    })
    .toBeGreaterThan(0)
})

test('a 5xx on the Undo of a sale through an order re-reads the list', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {
    orders: ONE_OPEN_ORDER,
    plan: ONE_OPEN_ORDER_PLAN,
    pull: (undo) => (undo ? fails('store_unavailable', SERVER_FAILED) : null),
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)

  await view(page).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => wire.length, 'the undo reaches the server').toBe(2)
  expect(wire.map((call) => call.undo), 'the second write reversed the pull').toEqual([false, true])
  await expect
    .poll(() => listReadsAfter(mood, 1), {
      message: 'the 5xx undo of a pull is followed by a list read: no GET /inventory reached the server after the undo',
    })
    .toBeGreaterThan(0)
})

test('control: a Mark it sold that succeeds re-reads the list', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = {}
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)

  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  await expect
    .poll(() => listReadsAfter(mood, 0), { message: 'a sale that succeeds is followed by a list read' })
    .toBeGreaterThan(0)
})

/* ------------------------------------------------- a sale counts for the order that asked for the card */

const ASKED_FOR = 'Box 3, Section 1, Card 7'
const OWING: Mood = { orders: ONE_OPEN_ORDER, plan: ONE_OPEN_ORDER_PLAN }

/* The orders are not known: the sale's place holds a sentence and Try Again. Scoped to that place, because the stale
   notice has a Try Again of its own. */
async function expectNoSaleUntilOrders(place: Locator, wire: Wire[]): Promise<void> {
  await expect(place.getByRole('button', { name: 'Mark it sold' }), 'a sale is offered while the orders are not known').toHaveCount(0)
  await expect(place, 'no sentence about the order stands where the sale would be').toContainText(/\border/i)
  await expect(place.getByRole('button', { name: /try again/i }), 'no Try Again stands where the sale would be').toBeVisible()
  expect(wire, 'a sale was sent').toHaveLength(0)
}

async function expectSoldThroughOrder(place: Locator, wire: Wire[]): Promise<void> {
  await place.getByRole('button', { name: 'Mark it sold' }).click()
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  expect(wire[0]!.url, 'the sale did not go through the order').toContain('/orders/pull')
  expect(wire[0]!.number, 'the sale did not name the order that asked').toBe(ORDER_NUMBER)
}

test('while the orders are unread, an open card offers no sale, and once they answer it sells for the order', async ({ page }) => {
  const wire: Wire[] = []
  const held = gate()
  await openList(page, wire, { ...OWING, ordersHeld: held.promise })
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  const action = view(page).locator('.ff-action')
  await expectNoSaleUntilOrders(action, wire)

  held.release()
  await expectSoldThroughOrder(action, wire)
})

test('after the walk plan fails, an open card offers no sale until Try Again reads it', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = { ...OWING, ordersFail: 'walk plan' }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  const action = view(page).locator('.ff-action')
  await expectNoSaleUntilOrders(action, wire)

  mood.ordersFail = undefined
  await action.getByRole('button', { name: /try again/i }).click()
  await expectSoldThroughOrder(action, wire)
})

test('after the orders read fails, a search result offers no sale until Try Again reads it', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = { ...OWING, ordersFail: 'orders' }
  await openSearch(page, 'Charizard', 1, wire, mood)
  const copy = copyCard(page, ASKED_FOR)
  await copy.getByRole('button', { name: 'Pull' }).click()
  await expect(copy).toContainText('Pulled.')
  await expectNoSaleUntilOrders(copy, wire)

  mood.ordersFail = undefined
  await copy.getByRole('button', { name: /try again/i }).click()
  await expectSoldThroughOrder(copy, wire)
})

test('after a re-read of the orders fails, a card no order is known to want offers no plain sale', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = { ...OWING }
  await openList(page, wire, mood)
  await openCard(page, 'Iono')
  mood.ordersFail = 'orders'
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await expect(view(page).locator('.ff-notice'), 'the re-read has failed').toBeVisible()
  await openCard(page, 'Iono')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  const action = view(page).locator('.ff-action')
  await expectNoSaleUntilOrders(action, wire)

  // The press alone reads nothing: the sale stays held until the new read answers.
  const held = gate()
  mood.ordersFail = undefined
  mood.ordersHeld = held.promise
  const asked = page.waitForRequest(/\/orders$/)
  await action.getByRole('button', { name: /try again/i }).click()
  await asked
  await expect(action.getByRole('button', { name: 'Mark it sold' }), 'Try Again offered the sale before the read answered').toHaveCount(0)
  expect(wire, 'a sale was sent').toHaveLength(0)

  held.release()
  await action.getByRole('button', { name: 'Mark it sold' }).click()
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  expect(wire[0]!.url, 'once the orders are read, the card is sold on its own').toContain('/inventory/1/3/sold')
})

test('control: with the orders known, a card no order asks for is sold on its own', async ({ page }) => {
  const wire: Wire[] = []
  await openList(page, wire, OWING)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  expect(wire[0]!.url).toContain('/inventory/1/3/sold')
})

test('a first orders read that fails says the orders did not load, and nothing goes on loading', async ({ page }) => {
  await openList(page, [], { ...OWING, ordersFail: 'orders' })
  await expect(view(page), 'the screen does not say the orders did not load').toContainText(
    /\borders?\b[^.]*(\bnot\b|n't)|(\bnot\b|n't)[^.]*\borders?\b/i,
  )
  await expect(view(page), 'nothing had loaded that could have changed').not.toContainText(/may have changed/i)
  await expect(view(page).locator('.ff-count-track .ff-count-skel'), 'the count is still drawn as loading').toHaveCount(0)
  await expect(view(page).locator('.ff-count-track'), 'the count slot shows 0 Left after the first read fails').not.toContainText(
    /\b0\s+left\b/i,
    { useInnerText: true },
  )
  await expect(view(page).getByRole('button', { name: /try again/i }).first()).toBeVisible()
})

/* A second press while two orders ask for one card. The ledger below answers as `do_order_pull` does: it refuses a
   fill past what an order owes, and the re-read names only what is still owed. */
const FIRST_ORDER = 'FIRST-0001'
const SECOND_ORDER = 'SECOND-0002'
const PAIR_COPIES = [multiCopy('2/9', 2, 1, 9, 15), multiCopy('4/2', 4, 1, 2, 10), multiCopy('3/26', 3, 2, 26, 30)]

function twoOrders(owes: Record<string, number>): Mood {
  const owed = { ...owes }
  const sold = new Map<string, string>()
  const mood: Mood = {}
  const reread = () => {
    const open = Object.keys(owed).filter((number) => owed[number]! > 0)
    const base = MULTI_ORDER.orders[0]!
    mood.orders = {
      ...MULTI_ORDER,
      orders: open.map((number) => ({
        ...base,
        key: `TCGplayer:${number}`,
        number,
        wanted: owes[number]!,
        recorded: owes[number]! - owed[number]!,
        lines: [{ ...base.lines[0]!, quantity: owes[number]! }],
        progress: [{ ...base.progress[0]!, wanted: owes[number]!, recorded: owes[number]! - owed[number]!, outstanding: owed[number]! }],
      })),
    }
    const take = MULTI_PLAN.stops[0]!.takes[0]!
    mood.plan = {
      ...MULTI_PLAN,
      stops: [
        {
          ...MULTI_PLAN.stops[0]!,
          takes: [
            {
              ...take,
              name: 'Eiscue',
              wanted: open.reduce((sum, number) => sum + owed[number]!, 0),
              for: open.map((number) => ({ key: `TCGplayer:${number}`, number, buyer: 'Priya Nair' })),
              copies: PAIR_COPIES.filter((copy) => !sold.has(copy.key)),
            },
          ],
        },
      ],
    }
  }
  mood.pull = (undo, key, states, sent) => {
    const number = undo ? (sold.get(key) ?? '') : sent
    if (!undo && (owed[number] ?? 0) < 1) return refuses('over_fulfilled', `Order TCGplayer:${number} is already filled.`)
    owed[number] = owed[number]! + (undo ? 1 : -1)
    if (undo) sold.delete(key)
    else sold.set(key, number)
    states[key] = undo ? 'identified' : 'sold'
    reread()
    return {
      status: 200,
      body: {
        undone: undo,
        order_key: `TCGplayer:${number}`,
        sku: MULTI_SKU,
        newly: undo ? 0 : 1,
        recorded: owes[number]! - owed[number]!,
        outstanding: owed[number]!,
        places: [],
        sales: [{ position: key, undone: undo, restores_to: undo ? null : 'identified', order_released: null }],
      },
    }
  }
  reread()
  return mood
}

const PAIR_FIRST = 'Box 2, Section 1, Card 9'
const PAIR_SECOND = 'Box 4, Section 1, Card 2'
const namedBy = (wire: Wire[]) => wire.filter((call) => !call.undo).map((call) => call.number)

for (const when of [
  'before the new plan arrives',
  'while the first sale is out',
  'while the first sale is out, and he then leaves the screen,',
] as const) {
  test(`a second press ${when} goes to the order that still owes a copy`, async ({ page }) => {
    const wire: Wire[] = []
    const out = gate()
    const mood = twoOrders({ [FIRST_ORDER]: 1, [SECOND_ORDER]: 1 })
    if (when !== 'before the new plan arrives') mood.holdPull = () => out.promise
    await openList(page, wire, mood)
    await expect(copyCard(page, PAIR_FIRST)).toBeVisible()
    const held = gate()
    mood.ordersHeld = held.promise
    await sellCopy(page, PAIR_FIRST)
    if (when === 'before the new plan arrives') await expect(view(page).locator('.ff-receipt')).toContainText('Marked sold.')

    await sellCopy(page, PAIR_SECOND)
    if (when.endsWith('leaves the screen,')) await leaveScreen(page)
    out.release()
    await expect.poll(() => wire.length, 'the second sale reaches the server').toBe(2)
    expect(namedBy(wire), 'the second press aimed at an order already filled').toEqual([FIRST_ORDER, SECOND_ORDER])
    held.release()
  })
}

for (const plan of ['before the new plan arrives', 'after the new plan arrives'] as const) {
  test(`control: an order that owes two takes the second press too, ${plan}`, async ({ page }) => {
    const wire: Wire[] = []
    const mood = twoOrders({ [FIRST_ORDER]: 2, [SECOND_ORDER]: 1 })
    await openList(page, wire, mood)
    await expect(copyCard(page, PAIR_FIRST)).toBeVisible()
    const held = gate()
    if (plan === 'before the new plan arrives') mood.ordersHeld = held.promise
    await sellCopy(page, PAIR_FIRST)
    await expect(view(page).locator('.ff-receipt')).toContainText('Marked sold.')
    if (plan === 'after the new plan arrives') {
      await expect(view(page).getByText(/\b2\s+left\b/i).first()).toBeVisible()
    }
    await sellCopy(page, PAIR_SECOND)
    await expect.poll(() => wire.length, 'the second sale reaches the server').toBe(2)
    expect(namedBy(wire)).toEqual([FIRST_ORDER, FIRST_ORDER])
    held.release()
  })
}

/* The Undo was pressed on the screen he left, and the sale behind it goes out from the screen he came back to. The orders
   reads are held from then on, so only the answers themselves can say what each order owes. */
test('a sale waiting behind an Undo from the screen he left goes to the order that the Undo opened again', async ({
  page,
}) => {
  const third = 'Box 3, Section 2, Card 26'
  const wire: Wire[] = []
  const out = gate()
  let pulls = 0
  const mood = twoOrders({ [FIRST_ORDER]: 2, [SECOND_ORDER]: 1 })
  mood.holdPull = () => {
    pulls += 1
    return pulls === 2 ? out.promise : null
  }
  await openList(page, wire, mood)
  await sellCopy(page, PAIR_FIRST)
  await expect(view(page).locator('.ff-receipt')).toContainText('Marked sold.')
  await sellCopy(page, PAIR_SECOND)
  await expect.poll(() => wire.length, 'the second sale is out').toBe(2)
  const undo = view(page).locator('.ff-receipt').getByRole('button', { name: 'Undo' })
  await undo.click()
  await expect(undo, 'the Undo does not wait for the sale that is out').toHaveAttribute('data-busy', 'queued')

  await leaveAndReturn(page)
  await expect(copyCard(page, third)).toBeVisible()
  const held = gate()
  mood.ordersHeld = held.promise
  await sellCopy(page, third)
  out.release()
  await expect.poll(() => wire.length, 'the Undo and the third sale reach the server').toBe(4)
  expect(wire.map((call) => call.undo), 'the third sale did not wait behind the Undo').toEqual([false, false, true, false])
  expect(namedBy(wire), 'the third sale passed over the oldest order, which the Undo opened again').toEqual([
    FIRST_ORDER,
    FIRST_ORDER,
    FIRST_ORDER,
  ])
  held.release()
})

test('control: after an Undo, the press goes back to the order that owes the copy again', async ({ page }) => {
  const wire: Wire[] = []
  const mood = twoOrders({ [FIRST_ORDER]: 1, [SECOND_ORDER]: 1 })
  await openList(page, wire, mood)
  await expect(copyCard(page, PAIR_FIRST)).toBeVisible()
  const held = gate()
  mood.ordersHeld = held.promise
  await sellCopy(page, PAIR_FIRST)
  await view(page).locator('.ff-receipt').getByRole('button', { name: 'Undo' }).click()
  await expect(copyCard(page, PAIR_FIRST).getByRole('button', { name: 'Pull' })).toBeVisible()

  await sellCopy(page, PAIR_FIRST)
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(3)
  expect(namedBy(wire)).toEqual([FIRST_ORDER, FIRST_ORDER])
  held.release()
})

/* `do_mark_sold` and `do_order_pull` both answer a retired card with this, in the server's words. */
const RETIRED = refuses(
  'card_retired',
  'Box 3, Section 1, Card 7 is retired (damaged), so it left the inventory without a sale. ' +
    'If it did sell after all, undo the retirement first, then mark it sold.',
)

/* The one line a retired card leaves, and nothing left to press on it. */
async function expectRetiredSaid(page: Page, mood: Mood): Promise<void> {
  const said = view(page).locator('.ff-trouble')
  await expect(said, 'the line does not say the card is no longer for sale').toContainText(/(no longer|not) (be )?for sale/i)
  await expect(said, 'the line does not say to put the card back').toContainText(/put it back/i)
  await expect(said, 'the line says to press again').not.toContainText(/press [^.]*again|try again/i)
  await expect(view(page), "the server's words are on screen").not.toContainText(/retirement|retired \(/i)
  await expect.poll(() => listReadsAfter(mood, 0), 'the list is read again').toBeGreaterThan(0)
  await expect(view(page).getByRole('button', { name: 'Mark it sold' }), 'a sale is still offered').toHaveCount(0)
}

test('a plain sale refused because the card is retired says it is no longer for sale and to put it back', async ({ page }) => {
  const mood: Mood = {
    sold: (_undo, key, states) => {
      states[key] = 'retired'
      return RETIRED
    },
  }
  await openList(page, [], mood)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expectRetiredSaid(page, mood)
  await expect(view(page).locator('.ff-trouble'), 'no order asked for this card').not.toContainText(/this order/i)
})

test('an order sale refused because the card is retired says it is no longer for sale and to put it back', async ({ page }) => {
  const mood: Mood = { ...OWING }
  mood.pull = (_undo, key, states) => {
    states[key] = 'retired'
    // The order is still open, and the store now has no copy for it.
    mood.plan = { ...EMPTY_PLAN, shortfall: [{ sku: ORDER_SKU, name: 'Charizard ex', wanted: 1, on_hand: 0, short: 1, for: ORDER_TAKE.for }] }
    return RETIRED
  }
  await openList(page, [], mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expectRetiredSaid(page, mood)
})

test('a refused sale from a Cards to Pull copy says so once, on that copy', async ({ page }) => {
  await openList(page, [], { ...OWING, pull: () => refuses('over_fulfilled', 'The list no longer describes the store.') })
  // Tall enough that the words under the button stay in view when the answer lands.
  await setViewport(page, { width: 1280, height: 1200 })
  const copy = copyCard(page, ASKED_FOR)
  await copy.getByRole('button', { name: 'Pull' }).click()
  await expect(copy).toContainText('Pulled.')
  // Room under the cell, so its words can be read there. Words he cannot read go to the receipt.
  await pressInTheMiddle(page, copy.getByRole('button', { name: 'Mark it sold' }))
  await expect(copy.locator('.ff-trouble')).toBeVisible()
  await expect(view(page).locator('.ff-trouble'), 'the same refusal is drawn twice').toHaveCount(1)
  await expect(copy.getByRole('button', { name: 'Mark it sold' }), 'a changed list leaves a sale under his finger').toHaveCount(0)
  await expect(copy.getByRole('button', { name: 'Pull' }), 'a changed list does not put the copy back to Pull').toBeVisible()
})

/* ------------------------------------------------------------------------ a reload loses nothing in hand */

/* The list is back and its boxes are drawn: whatever a reload restores is on screen by now. */
async function reloadScreen(page: Page): Promise<void> {
  await page.reload()
  await settleFonts(page)
  await expect(view(page).locator('.ff-box-head, .ff-card, .card-locations-copy').first()).toBeVisible()
  await settleLayout(page)
}

const receiptOrRow = (page: Page, name: string): Locator => view(page).locator('.ff-receipt, .ff-done-row', { hasText: name })

test('after a reload, each sale still has its Undo, and each Undo reverses its own sale', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = { ...OWING }
  const states = await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(receiptOrRow(page, 'Charizard ex')).toContainText('Marked sold.')
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(receiptOrRow(page, 'Iono')).toContainText('Marked sold.')
  mood.orders = NO_ORDERS
  mood.plan = EMPTY_PLAN

  await reloadScreen(page)
  const charizard = receiptOrRow(page, 'Charizard ex').getByRole('button', { name: 'Undo' })
  const iono = receiptOrRow(page, 'Iono').getByRole('button', { name: 'Undo' })
  await expect(charizard, 'the order sale lost its Undo on reload').toBeVisible()
  await expect(iono, 'the plain sale lost its Undo on reload').toBeVisible()
  await expect(view(page).getByRole('button', { name: 'Mark it sold' }), 'a sold card came back in hand').toHaveCount(0)

  await charizard.click()
  await expect.poll(() => states['3/7'], 'the order sale is reversed').toBe('identified')
  await iono.click()
  await expect.poll(() => states['1/3'], 'the plain sale is reversed').toBe('identified')
  expect(reversals(wire).map((call) => new URL(call.url).pathname)).toEqual(['/orders/pull', '/inventory/1/3/sold'])
})

test('control: a sale undone before a reload does not come back', async ({ page }) => {
  await openList(page)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await receiptOrRow(page, 'Iono').getByRole('button', { name: 'Undo' }).click()
  await expect(view(page).getByRole('button', { name: /^Undo/ })).toHaveCount(0)
  await reloadScreen(page)
  await expect(view(page).getByRole('button', { name: /^Undo/ })).toHaveCount(0)
})

test('a card taken in hand from its own page is still in hand after a reload', async ({ page }) => {
  const wire: Wire[] = []
  await openList(page, wire, OWING)
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')

  await reloadScreen(page)
  await expect(view(page), 'the reload lost the card in hand').toContainText('Pulled.')
  await expect(view(page).getByRole('heading', { name: 'Charizard ex' })).toBeVisible()
  expect(wire, 'a reload sent a write').toHaveLength(0)
  await expectSoldThroughOrder(view(page), wire)
})

test('a copy taken in hand on Cards to Pull is still in hand after a reload', async ({ page }) => {
  // Short enough that the whole sale cell starts below the fold.
  await setViewport(page, { width: 820, height: 320 })
  const wire: Wire[] = []
  await openList(page, wire, OWING)
  const copy = copyCard(page, ASKED_FOR)
  await copy.getByRole('button', { name: 'Pull' }).click()
  await expect(copy).toContainText('Pulled.')

  // Leave from the top, so the browser's own scroll restore has nothing to bring back.
  await page.evaluate(() => window.scrollTo(0, 0))
  await reloadScreen(page)
  await expect(copy, 'the reload lost the copy in hand').toContainText('Pulled.')
  const sell = copy.getByRole('button', { name: 'Mark it sold' })
  await expect(sell, 'the copy in hand is not brought into view').toBeInViewport()
  await page.evaluate(() => window.scrollTo(0, 0))
  const below = await copy.locator('[data-cell]').evaluate((cell) => cell.getBoundingClientRect().top - window.innerHeight)
  expect(below, 'the fixture no longer puts the whole cell below the fold').toBeGreaterThanOrEqual(0)
  expect(wire, 'a reload sent a write').toHaveLength(0)
  await expectSoldThroughOrder(copy, wire)
})

test('after a reload, the Mark it sold of the copy in hand does not stay under the receipt sheet', async ({ page }) => {
  await setViewport(page, { width: 820, height: 2000 })
  const wire: Wire[] = []
  await openList(page, wire, { ...OWING, sold: () => refuses('not_sellable', 'Not for sale.') })
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await expect(view(page).locator('.ff-sheet'), 'the fixture has no receipt').toContainText('Iono')
  const copy = copyCard(page, ASKED_FOR)
  await copy.getByRole('button', { name: 'Pull' }).click()
  await expect(copy).toContainText('Pulled.')
  const sell = copy.getByRole('button', { name: 'Mark it sold' })

  /* The window ends just under the button, so at the top of the page the button is on screen and the sheet covers it. */
  await settleLayout(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  const end = await sell.evaluate((button) => button.getBoundingClientRect().bottom)
  await setViewport(page, { width: 820, height: Math.ceil(end) + 8 })
  await settleLayout(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  const under = await sell.evaluate((button) => {
    const box = button.getBoundingClientRect()
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('.ff-sheet') != null
  })
  expect(under, 'the fixture does not put the button under the sheet').toBe(true)

  await reloadScreen(page)
  await expect(copy, 'the reload lost the copy in hand').toContainText('Pulled.')
  await settleLayout(page)
  await expect(async () => expectNotCovered(page, sell, 'the sale of the copy in hand')).toPass({ timeout: 5_000 })
  expect(wire, 'a reload sent a write').toHaveLength(1)
})

/* A turn of the tablet asks for a wider file. When that one fails, the picture he has stays. */
async function expectPictureKept(page: Page, mood: Mood, photo: Locator): Promise<void> {
  await expect.poll(() => mood.refusedPhotos ?? 0, { message: 'the wider photo was never asked for' }).toBeGreaterThan(0)
  await settleLayout(page)
  await settleMotion(page)
  await expect(view(page), 'a photo that was on screen is said to have failed').not.toContainText(/did not load|photo is missing/i)
  await expect
    .poll(() => photo.evaluate((img) => (img as HTMLImageElement).naturalWidth), { message: 'the first picture is gone' })
    .toBeGreaterThan(0)
}

test('a wider photo that fails leaves the picture of the open card on screen', async ({ page }) => {
  const mood: Mood = {}
  await openList(page, [], mood)
  await openCard(page, 'Charizard ex')
  const photo = view(page).locator('.fulfillment-photo')
  await expectSizedPhoto(photo, 'control: the first picture')
  mood.noWholePhoto = true
  await setViewport(page, { width: 820, height: 1180 })
  await expectPictureKept(page, mood, photo)
})

test('a wider photo that fails leaves the picture of a searched copy on screen', async ({ page }) => {
  const mood: Mood = {}
  await openSearch(page, 'Pidgeot', 1, [], mood)
  const photo = view(page).locator('.card-locations-copy .card-locations-photo')
  await expectSizedPhoto(photo, 'control: the first picture')
  mood.noWholePhoto = true
  // The picture's column is widened as `the search rows ask for the card crop` widens it.
  await page.addStyleTag({ content: '.ff .card-locations-copy { grid-template-columns: 600px minmax(0, 1fr) !important; }' })
  await expectPictureKept(page, mood, photo)
})

test('a copy taken in hand from a search result is still in hand after a reload', async ({ page }) => {
  const wire: Wire[] = []
  // No order asks for Pidgeot, so nothing but the reload's own memory can bring it back.
  await openSearch(page, 'Pidgeot', 1, wire, OWING)
  const copy = copyCard(page, 'Box 3, Section 2, Card 1')
  await copy.getByRole('button', { name: 'Pull' }).click()
  await expect(copy).toContainText('Pulled.')

  await reloadScreen(page)
  await expect(view(page), 'the reload lost the copy in hand').toContainText('Pulled.')
  await expect(view(page)).toContainText('Pidgeot ex')
  expect(wire, 'a reload sent a write').toHaveLength(0)
  await view(page).getByRole('button', { name: 'Mark it sold' }).click()
  await expect.poll(() => wire.length, 'the sale reaches the server').toBe(1)
  expect(wire[0]!.url).toContain('/inventory/3/26/sold')
})

test('control: a card he backed out of is not in hand after a reload', async ({ page }) => {
  await openList(page)
  await openCard(page, 'Iono')
  await page.getByRole('button', { name: 'Pull' }).click()
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await reloadScreen(page)
  await expect(view(page)).not.toContainText('Pulled.')
  await expect(view(page).getByRole('button', { name: 'Mark it sold' })).toHaveCount(0)
})

test('control: a card in hand that was sold elsewhere before the reload offers no sale', async ({ page }) => {
  const states = await openList(page)
  await openCard(page, 'Iono')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  states['1/3'] = 'sold'
  await reloadScreen(page)
  await expect(view(page).getByRole('button', { name: 'Mark it sold' })).toHaveCount(0)
})

/* ------------------------------------------------------------- a failed sale is said, wherever he has gone */

/** A sale that got no answer: the store may or may not have written it. */
const NO_ANSWER = fails('store_unavailable', SERVER_FAILED)
const NOT_CONFIRMED = 'The store did not confirm the sale'
const saidAnywhere = (page: Page): Locator => view(page).locator('.ff-trouble, .ff-receipt', { hasText: NOT_CONFIRMED })

test('a sale that fails after he pressed Pull on another copy is still said', async ({ page }) => {
  const wire: Wire[] = []
  const held = gate()
  const mood = twoOrders({ [FIRST_ORDER]: 1, [SECOND_ORDER]: 1 })
  mood.holdPull = () => held.promise
  mood.pull = () => NO_ANSWER
  await openList(page, wire, mood)
  await sellCopy(page, PAIR_FIRST)
  await copyCard(page, PAIR_SECOND).getByRole('button', { name: 'Pull' }).click()
  await expect(copyCard(page, PAIR_SECOND)).toContainText('Pulled.')
  held.release()
  await expect(saidAnywhere(page), 'the failed sale is said nowhere').toHaveCount(1)
})

for (const then of ['went back to the cards', 'pulled another card'] as const) {
  test(`a sale that fails after he ${then} is still said, under its own card's name`, async ({ page }) => {
    const held = gate()
    await openList(page, [], { ...OWING, holdPull: () => held.promise, pull: () => NO_ANSWER })
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await page.getByRole('button', { name: 'Back to the cards' }).click()
    await expect(copyCard(page, ASKED_FOR), 'the copy whose sale is out lost its pulled face').toContainText('Pulled.')
    if (then === 'pulled another card') {
      await openCard(page, 'Iono')
      await page.getByRole('button', { name: 'Pull' }).click()
      await expect(view(page)).toContainText('Pulled.')
    }
    held.release()
    await expect(saidAnywhere(page), 'the failed sale is said nowhere').toHaveCount(1)
    if (then === 'pulled another card') {
      await expect(view(page).locator('.ff-action'), "the failed sale's words stand beside another card's sale button").not.toContainText(
        /did not confirm|mark it sold again/i,
      )
      const receipt = view(page).locator('.ff-receipt')
      await expect(receipt.locator('.ff-receipt-name'), 'the words do not name the card that failed').toHaveText('Charizard ex')
    }
  })
}

/* Words that already stand beside a card are still said after he moves on: on their card while it is drawn, else on a
 * receipt. */
async function stillSaid(page: Page, name: string, words: string): Promise<void> {
  await expect(
    view(page).locator('.ff-trouble, .ff-receipt', { hasText: words }).filter({ hasText: name }).first(),
    "the failed sale's words are gone",
  ).toBeVisible()
}

/** A failed sale on Iono's own card view, with the read it starts taken in. */
async function failOnCardView(page: Page, answer: Sold, words: string): Promise<void> {
  await openList(page, [], { sold: () => answer })
  await openCard(page, 'Iono')
  const read = page.waitForResponse(/\/inventory$/)
  await sellOpenCard(page)
  await read
  await settleLayout(page)
  await expect(view(page).locator('.ff-action'), 'the failure is not said on the card').toContainText(words)
}

test("a failed sale's words are still said after Back to the cards", async ({ page }) => {
  await failOnCardView(page, NO_ANSWER, NOT_CONFIRMED)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await stillSaid(page, 'Iono', NOT_CONFIRMED)
})

for (const { what, answer, words } of [
  { what: 'refused sale', answer: refuses('box_locked', 'Refused.'), words: 'Nothing was saved' },
  { what: 'lost sale that a read found on hand', answer: NO_ANSWER, words: NOT_CONFIRMED },
]) {
  test(`a ${what} is still said after he leaves the screen and comes back`, async ({ page }) => {
    await failOnCardView(page, answer, words)
    await leaveAndReturn(page)
    await stillSaid(page, 'Iono', words)
  })
}

test('a refused sale is still said after a reload', async ({ page }) => {
  await failOnCardView(page, refuses('box_locked', 'Refused.'), 'Nothing was saved')
  await reloadScreen(page)
  await stillSaid(page, 'Iono', 'Nothing was saved')
})

/* Tall enough on the list and in a search that the words stand on the copy before he moves. */
for (const move of ['opens another card', 'pulls another copy', 'clears the search'] as const) {
  test(`a failed sale's words on a copy are still said after he ${move}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 2000 })
    let place = ASKED_FOR
    let name = 'Charizard ex'
    if (move === 'opens another card') {
      await openList(page, [], { ...OWING, pull: () => NO_ANSWER })
    } else if (move === 'pulls another copy') {
      place = PAIR_FIRST
      name = 'Eiscue'
      await openList(page, [], { ...twoOrders({ [FIRST_ORDER]: 1, [SECOND_ORDER]: 1 }), pull: () => NO_ANSWER })
    } else {
      await openSearch(page, 'Charizard', 1, [], { sold: () => NO_ANSWER })
    }
    const read = page.waitForResponse(/\/inventory$/)
    await sellCopy(page, place)
    await read
    await settleLayout(page)
    await expect(copyCard(page, place), 'the failure is not said on its copy').toContainText(NOT_CONFIRMED)

    if (move === 'opens another card') await openCard(page, 'Iono')
    else if (move === 'pulls another copy') {
      await copyCard(page, PAIR_SECOND).getByRole('button', { name: 'Pull' }).click()
      await expect(copyCard(page, PAIR_SECOND)).toContainText('Pulled.')
    } else await page.getByRole('button', { name: 'Show every card' }).click()
    await settleLayout(page)
    // On its own copy the words need no name; on a receipt they give it.
    await expect(
      copyCard(page, place)
        .locator('.ff-trouble', { hasText: NOT_CONFIRMED })
        .or(view(page).locator('.ff-receipt', { hasText: NOT_CONFIRMED }).filter({ hasText: name }))
        .first(),
      "the failed sale's words are gone",
    ).toBeVisible()
  })
}

/* The first press on Charizard has no answer and no read has settled it, and the second press waits behind an Undo. */
test('a reload while a second press waits says once that the lost first press is not confirmed', async ({ page }) => {
  const wire: Wire[] = []
  const undo = gate()
  const mood: Mood = { holdSold: (isUndo) => (isUndo ? undo.promise : null) }
  mood.sold = (isUndo, key, states) => (!isUndo && key === '3/7' ? NO_ANSWER : soldModel(isUndo, key, states))
  await openList(page, wire, mood)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(receiptOrRow(page, 'Iono')).toContainText('Marked sold.')
  mood.fail = true
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(saidAnywhere(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await receiptOrRow(page, 'Iono').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => reversals(wire).length, 'the undo is out and held').toBe(1)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(view(page), 'the second press does not wait for the undo').toContainText(/waits for the .*undo to save/i)

  // The reload cannot read the cards, so only what the page held can speak of the press.
  await page.reload()
  await settleFonts(page)
  await expect(view(page)).toContainText('The cards did not load.')
  await expect(view(page).locator('.ff-receipt'), 'the lost press is not said as unconfirmed').toContainText(
    'did not confirm the sale of Charizard ex',
  )
  await expect(view(page), 'the words say nothing was saved, and his first press may have been').not.toContainText(
    'Nothing was saved',
  )

  mood.fail = false
  const read = page.waitForResponse(/\/inventory$/)
  await view(page).getByRole('button', { name: 'Try Again' }).first().click()
  await read
  await settleLayout(page)
  await expect(saidAnywhere(page), 'the read after the reload says the press a second time').toHaveCount(1)
})

test('a changed-list refusal does not tell him to press Pull once the copy is pulled', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 2000 })
  await openList(page, [], { ...OWING, pull: () => refuses('over_fulfilled', 'Filled.') })
  const read = page.waitForResponse(/\/inventory$/)
  await sellCopy(page, ASKED_FOR)
  await read
  await settleLayout(page)
  const said = copyCard(page, ASKED_FOR).locator('.ff-trouble')
  await expect(said, 'before the press, the words do not name Pull').toContainText('press Pull')
  await copyCard(page, ASKED_FOR).getByRole('button', { name: 'Pull' }).click()
  await expect(copyCard(page, ASKED_FOR)).toContainText('Pulled.')
  await expect(said, 'the refusal is no longer said').toContainText('The list has changed')
  await expect(said, 'the words name a button that is not there').not.toContainText('press Pull')
})

/* The words outlive the screen on a receipt. They name the step that the copy's cell offers: its Pull, or its "Mark it
 * sold" once he has pressed Pull. A copy that a later read took off Cards to Pull keeps the words that send it back. */
for (const move of ['leaves', 'reloads'] as const) {
  for (const state of [
    'with the copy not pulled still say press Pull',
    'after he pressed Pull again name Mark it sold only while its button is drawn',
    'after he pressed Pull again and the order is canceled still say to put the card back',
  ] as const) {
    test(`a changed-list refusal he ${move} ${state}`, async ({ page }) => {
      await setViewport(page, { width: 1440, height: 2000 })
      const mood: Mood = { ...OWING, pull: () => refuses('over_fulfilled', 'Filled.') }
      await openList(page, [], mood)
      const read = page.waitForResponse(/\/inventory$/)
      await sellCopy(page, ASKED_FOR)
      await read
      await settleLayout(page)
      const copy = copyCard(page, ASKED_FOR)
      await expect(copy.locator('.ff-trouble'), 'the refusal is not said on its copy').toContainText('The list has changed')
      if (state !== 'with the copy not pulled still say press Pull') {
        await copy.getByRole('button', { name: 'Pull' }).click()
        await expect(copy).toContainText('Pulled.')
      }
      const canceled = state === 'after he pressed Pull again and the order is canceled still say to put the card back'
      if (canceled) {
        mood.orders = NO_ORDERS
        mood.plan = EMPTY_PLAN
      }
      if (move === 'leaves') await leaveAndReturn(page)
      else await reloadScreen(page)

      const said = view(page).locator('.ff-trouble, .ff-receipt', { hasText: 'The list has changed' })
      await expect(said.first(), 'the refusal is no longer said').toBeVisible()
      if (canceled) {
        await expect(said.first(), 'he is not told to put the card back').toContainText('put that card back where you found it')
      } else if (state === 'with the copy not pulled still say press Pull') {
        await expect(copy.getByRole('button', { name: 'Pull' })).toBeVisible()
        await expect(said.first(), 'the words no longer name the button he needs').toContainText(/press pull/i)
      } else {
        await expect(copy.getByRole('button', { name: 'Mark it sold' }), 'the fixture lost the pulled copy').toBeVisible()
        await expect(said.first(), 'the words do not name the next step').toContainText('Mark it sold again.')
        await expect(view(page), 'the words name a button that is not there').not.toContainText(/press pull/i)

        await searchBox(page).fill('Pidgeot')
        await expect(copy, 'the search did not hide the copy').toHaveCount(0)
        await expect(said.first(), 'the refusal is no longer said').toBeVisible()
        await expect(view(page), 'the words name a button that is not there').not.toContainText(/mark it sold|press pull/i)
        await expect(said.first(), 'the words name no next step').toContainText(/clear the search/i)
      }
    })
  }
}

test('a lost sale with the orders not loading either names no missing button and draws one red box', async ({ page }) => {
  const mood: Mood = { ...OWING }
  mood.sold = () => {
    mood.ordersFail = 'orders'
    return NO_ANSWER
  }
  await openList(page, [], mood)
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  const action = view(page).locator('.ff-action')
  await expect(action).toContainText('The orders did not load.')
  await expect(action).toContainText(NOT_CONFIRMED)
  await expect(action, 'the words name a button that is not there').not.toContainText(/mark it sold/i)
  await expect(view(page).locator('.ff-trouble'), 'two red boxes').toHaveCount(1)
})

test("after an Undo of an order's sale, a plain sale waits while the orders are read again", async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = { ...OWING }
  // The sale fills the only order.
  mood.pull = (undo) => {
    mood.orders = undo ? ONE_OPEN_ORDER : NO_ORDERS
    mood.plan = undo ? ONE_OPEN_ORDER_PLAN : EMPTY_PLAN
    return null
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  const filled = page.waitForResponse(/\/orders$/)
  await sellOpenCard(page)
  await filled
  await settleLayout(page)

  const held = gate()
  mood.ordersHeld = held.promise
  await view(page).locator('.ff-receipt').getByRole('button', { name: 'Undo' }).click()
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  const action = view(page).locator('.ff-action')
  await expectNoSaleUntilOrders(action, wire.slice(2))

  held.release()
  await action.getByRole('button', { name: 'Mark it sold' }).click()
  await expect.poll(() => wire.length, 'the second sale reaches the server').toBe(3)
  expect(wire[2]!.number, 'the sale did not name the order that asked').toBe(ORDER_NUMBER)
})

test('an Undo of an order\'s sale answered after he left and came back makes a plain sale wait for the orders', async ({
  page,
}) => {
  const wire: Wire[] = []
  const undo = gate()
  const mood: Mood = { ...OWING, holdPullUndo: () => undo.promise }
  // The sale fills the only order, and the Undo opens it again.
  mood.pull = (isUndo) => {
    mood.orders = isUndo ? ONE_OPEN_ORDER : NO_ORDERS
    mood.plan = isUndo ? ONE_OPEN_ORDER_PLAN : EMPTY_PLAN
    return null
  }
  await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  const filled = page.waitForResponse(/\/orders$/)
  await sellOpenCard(page)
  await filled
  await settleLayout(page)
  await view(page).locator('.ff-receipt').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => wire.length, 'the Undo is out and held').toBe(2)
  await leaveAndReturn(page)

  const orders = gate()
  mood.ordersHeld = orders.promise
  const landed = page.waitForResponse(/\/inventory$/)
  undo.release()
  await landed
  await settleLayout(page)
  await openCard(page, 'Charizard ex')
  await page.getByRole('button', { name: 'Pull' }).click()
  await expect(view(page)).toContainText('Pulled.')
  const action = view(page).locator('.ff-action')
  await expectNoSaleUntilOrders(action, wire.slice(2))

  orders.release()
  await action.getByRole('button', { name: 'Mark it sold' }).click()
  await expect.poll(() => wire.length, 'the second sale reaches the server').toBe(3)
  expect(wire[2]!.number, 'the sale did not name the order that asked').toBe(ORDER_NUMBER)
})

/* ------------------------------------------------------------------- a refused copy keeps its place */

test('a canceled copy on Cards to Pull stays on the list with its words', async ({ page }) => {
  await openList(page, [], OWING)
  await refusePulls(page, REFUSALS[0]!)
  await sellCopy(page, ASKED_FOR)
  // The re-read has landed: the canceled order is owed nothing.
  await expect(view(page).locator('.ff-count-track')).toContainText(/\b0\s+left\b/i, { useInnerText: true })
  const copy = copyCard(page, ASKED_FOR)
  await expect(copy, 'the refused copy left the list').toContainText(NO_LONGER_NEEDED)
  await expect(copy.getByRole('button', { name: /^(pull\b|mark it sold)/i }), 'the refused copy still offers a press').toHaveCount(0)
})

test('a retired first copy keeps its card where it stood, though its next copy sorts later', async ({ page }) => {
  const eiscue = (copies: typeof PAIR_COPIES) => ({ ...ORDER_TAKE, sku: MULTI_SKU, name: 'Eiscue', copies })
  const plan = (copies: typeof PAIR_COPIES) =>
    ({
      ...ONE_OPEN_ORDER_PLAN,
      stops: [{ ...ONE_OPEN_ORDER_PLAN.stops[0]!, takes: [ORDER_TAKE, eiscue(copies)] }],
    }) as unknown as typeof ONE_OPEN_ORDER_PLAN
  const mood: Mood = { orders: ONE_OPEN_ORDER, plan: plan(PAIR_COPIES.slice(0, 2)) }
  mood.pull = (_undo, key, states) => {
    states[key] = 'retired'
    // Only the copy in Box 4 is left, which sorts after the other card.
    mood.plan = plan(PAIR_COPIES.slice(1, 2))
    return RETIRED
  }
  await openList(page, [], mood)
  const first = view(page).locator('.ff-owed-card').first()
  await expect(first).toContainText('Eiscue')
  const replanned = page.waitForResponse(/\/orders\/walk-plan$/)
  await sellCopy(page, PAIR_FIRST)
  await replanned
  await settleLayout(page)
  await expect(first, 'the card moved down the list').toContainText('Eiscue')
  await expect(copyCard(page, PAIR_FIRST)).toContainText(/no longer for sale/i)
})

/* ------------------------------------------------- a sale that may be somebody else's is never offered back */

async function expectUnproven(page: Page, name: string): Promise<void> {
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt).toContainText(name)
  await expect(receipt, 'the words do not say the sale may be another person\'s').toContainText(
    'Your press may have saved it, or somebody else sold it.',
  )
  await expect(receipt.getByRole('button', { name: 'Undo' }), 'an Undo could reverse another sale').toHaveCount(0)
  await expect(receipt, 'an order number this sale may not have filled').not.toContainText(ORDER_NUMBER)
  await expect(view(page).locator('.ff-done-row', { hasText: name }), 'the card is listed as his pull').toHaveCount(0)
}

test('a reload during a sale, of a card sold elsewhere, offers no Undo and names no order', async ({ page }) => {
  const wire: Wire[] = []
  const states = await openList(page, wire, { ...OWING, holdPull: () => new Promise<void>(() => undefined) })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect.poll(() => wire.length, 'the sale is out').toBe(1)
  states['3/7'] = 'sold'
  await reloadScreen(page)
  await expectUnproven(page, 'Charizard ex')
})

test('a sale with no answer whose card then reads sold is hedged and offers no Undo', async ({ page }) => {
  const mood: Mood = { ...OWING }
  mood.pull = (_undo, key, states) => {
    states[key] = 'sold'
    return NO_ANSWER
  }
  await openList(page, [], mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expectUnproven(page, 'Charizard ex')
})

for (const between of [
  'a good sale of another card',
  'a lost sale of another card',
  'a changed-list refusal of this card',
  'a reload after a read found it on hand',
] as const) {
  test(`after a lost reply and ${between}, an already sold answer is still hedged`, async ({ page }) => {
    const mood: Mood = { ...OWING, pull: () => NO_ANSWER }
    const states = await openList(page, [], mood)
    await openCard(page, 'Charizard ex')
    await sellOpenCard(page)
    await expect(saidAnywhere(page)).toHaveCount(1)
    await page.getByRole('button', { name: 'Back to the cards' }).click()
    if (between === 'a reload after a read found it on hand') {
      /* The store may still be writing his press when the screen reads: the reload must not forget he made it. */
      await readAgain(page, 'Pidgeot ex')
      await reloadScreen(page)
    } else if (between === 'a changed-list refusal of this card') {
      mood.pull = () => refuses('over_fulfilled', 'Filled.')
      await openCard(page, 'Charizard ex')
      await sellOpenCard(page)
      await expect(view(page).locator('.ff-trouble')).toContainText('The list has changed')
    } else {
      if (between === 'a lost sale of another card') mood.sold = () => NO_ANSWER
      await openCard(page, 'Iono')
      await sellOpenCard(page)
      if (between === 'a good sale of another card') await expect(receiptOrRow(page, 'Iono')).toContainText('Marked sold.')
      else {
        /* On its card, or on the receipt when the press scrolled the words out of his sight. */
        const second = view(page)
          .locator('.ff-action', { hasText: NOT_CONFIRMED })
          .or(view(page).locator('.ff-receipt', { hasText: 'did not confirm the sale of Iono' }))
        await expect(second.first(), "the other card's lost sale is not said").toBeVisible()
        await expect(view(page).locator('.ff-receipt'), "the first lost sale's words are gone").toContainText(
          'did not confirm the sale of Charizard ex',
        )
      }
    }
    // A sale that succeeded has already put him back on the cards, and the reload path left no card open.
    if (between !== 'a good sale of another card' && between !== 'a reload after a read found it on hand') {
      await page.getByRole('button', { name: 'Back to the cards' }).click()
    }

    await openCard(page, 'Charizard ex')
    states['3/7'] = 'sold'
    mood.pull = () => refuses('already_sold', 'Box 3 is already sold.')
    await sellOpenCard(page)
    await expectUnproven(page, 'Charizard ex')
  })
}

/* Lost sales that no read has settled: the reads fail until every press is out. The next read, after a reload or not,
 * finds the cards of `sold` sold and the others on hand. */
async function loseSales(
  page: Page,
  { names, sold, reload }: { names: readonly string[]; sold: readonly string[]; reload: boolean },
): Promise<{ states: Store; mood: Mood }> {
  const mood: Mood = { ...OWING, pull: () => NO_ANSWER, sold: () => NO_ANSWER }
  /* Tall, so that every row stands clear of the bar, the stale notice and the words that stay said. */
  await setViewport(page, { width: 1440, height: 2000 })
  const states = await openList(page, [], mood)
  for (const [at, name] of names.entries()) {
    if (at > 0) await page.getByRole('button', { name: 'Back to the cards' }).click()
    await openCard(page, name)
    mood.fail = true
    await sellOpenCard(page)
    // An earlier card's words stay said, so only the open card's own are asked for here.
    await expect(view(page).locator('.ff-action'), `the lost sale of ${name} is not said on its card`).toContainText(NOT_CONFIRMED)
  }
  for (const key of sold) states[key] = 'sold'
  mood.fail = false
  if (reload) await reloadScreen(page)
  else await page.getByRole('button', { name: 'Back to the cards' }).click()
  return { states, mood }
}

/* A read he causes by walking into a card and back, waited for. */
async function readAgain(page: Page, name: string): Promise<void> {
  await openCard(page, name)
  const read = page.waitForResponse(/\/inventory$/)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await read
  await settleLayout(page)
}

const LOST_TWO = ['Charizard ex', 'Iono']

for (const { title, reload } of [
  { title: 'one read finds both sold, and one receipt names both', reload: false },
  { title: 'a reload finds both sold, and one receipt names both', reload: true },
]) {
  test(`lost sales: ${title}`, async ({ page }) => {
    await loseSales(page, { names: LOST_TWO, sold: ['3/7', '1/3'], reload })
    await expectUnproven(page, 'Charizard ex')
    const receipt = view(page).locator('.ff-receipt')
    await expect(receipt, 'the second lost sale is not named').toContainText('Iono')
    await expect(receipt, 'a sold card is said to be unconfirmed').not.toContainText(/did not confirm/i)
  })
}

test('lost sales: one read finds only the first sold, and the receipt still says each other press was not confirmed', async ({
  page,
}) => {
  await loseSales(page, { names: [...LOST_TWO, 'Pidgeot ex'], sold: ['3/7'], reload: false })
  await expectUnproven(page, 'Charizard ex')
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt, 'the older open press is not said').toContainText(/did not confirm the sale of Iono/i)
  await expect(receipt, 'the newest open press is not said').toContainText(/did not confirm the sale of Pidgeot ex/i)
})

test('lost sales: a reload finds neither sold, and one receipt says both are not confirmed', async ({ page }) => {
  await loseSales(page, { names: LOST_TWO, sold: [], reload: true })
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt).toContainText(NOT_CONFIRMED)
  await expect(receipt, 'the newest lost press is not named').toContainText('Iono')
  await expect(receipt, 'the older lost press is not named').toContainText('Charizard ex')
  await expect(receipt, 'a card on hand is said to have sold').not.toContainText('Already sold.')
})

test('lost sales: the headline card of a receipt for both is taken back, and it still names the other sold card', async ({
  page,
}) => {
  const { states } = await loseSales(page, { names: LOST_TWO, sold: ['3/7', '1/3'], reload: false })
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt.locator('.ff-receipt-name')).toHaveText('Iono')
  // The cards the receipt speaks of have to outlast a reload.
  await reloadScreen(page)
  await expect(receipt).toContainText('Charizard ex')
  states['1/3'] = 'identified'
  await readAgain(page, 'Pidgeot ex')
  await expectUnproven(page, 'Charizard ex')
  await expect(receipt, 'a card that was taken back is still said to have sold').not.toContainText('Iono')
})

test('lost sales: the sold headline card is taken back, and the receipt still says the open press was not confirmed', async ({
  page,
}) => {
  const { states } = await loseSales(page, { names: LOST_TWO, sold: ['3/7'], reload: false })
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt.locator('.ff-receipt-name')).toHaveText('Charizard ex')
  states['3/7'] = 'identified'
  await readAgain(page, 'Pidgeot ex')
  await expect(receipt, 'the open press is no longer said').toContainText(NOT_CONFIRMED)
  await expect(receipt).toContainText('Iono')
  await expect(receipt, 'a card on hand is still said to have sold').not.toContainText(/already sold|somebody else/i)
  await expect(receipt, 'a card that was taken back is still named').not.toContainText('Charizard ex')
})

test('lost sales: pressing the headline card of a receipt for both again keeps the words about the other', async ({ page }) => {
  const { mood } = await loseSales(page, { names: LOST_TWO, sold: [], reload: true })
  const receipt = view(page).locator('.ff-receipt')
  await expect(receipt.locator('.ff-receipt-name')).toHaveText('Iono')
  // The reload may put the last card back in his hand: he goes back to the cards, and the receipt outlasts that read.
  const back = page.getByRole('button', { name: 'Back to the cards' })
  if (await back.isVisible()) await back.click()
  await readAgain(page, 'Pidgeot ex')
  await expect(receipt, 'a later read dropped a receipt that is true of cards on hand').toContainText('Charizard ex')

  // The second press is left out, so what stands is what the press itself left.
  const held = gate()
  mood.holdSold = () => held.promise
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(receipt, 'the words about the other card went with the press').toContainText('Charizard ex')
  await expect(receipt).toContainText(NOT_CONFIRMED)
  await expect(receipt, 'the card being sent again is still said').not.toContainText('Iono')
})

test('a card read as sold and then taken back elsewhere is offered again and sells for its order', async ({ page }) => {
  const wire: Wire[] = []
  const mood: Mood = { ...OWING }
  mood.pull = (_undo, key, states) => {
    states[key] = 'sold'
    return NO_ANSWER
  }
  const states = await openList(page, wire, mood)
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expectUnproven(page, 'Charizard ex')

  states['3/7'] = 'identified'
  delete mood.pull
  await openCard(page, 'Iono')
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  const copy = copyCard(page, ASKED_FOR)
  await expect(copy, 'the card is missing from Cards to Pull').toBeVisible()
  await expect(view(page).locator('.ff-receipt', { hasText: 'Charizard ex' }), 'the receipt still says it sold').toHaveCount(0)
  await searchBox(page).fill('Charizard')
  await expect(copy, 'the card is missing from search').toBeVisible()
  await copy.getByRole('button', { name: 'Pull' }).click()
  await copy.getByRole('button', { name: 'Mark it sold' }).click()
  await expect.poll(() => wire.length, 'the second sale reaches the server').toBe(2)
  expect(wire[1]!.url, 'the sale did not go through the order').toContain('/orders/pull')
  expect(wire[1]!.number, 'the sale did not name the order that asked').toBe(ORDER_NUMBER)
})

test('his own sales taken back elsewhere leave no row, no receipt and no Undo, and a reload brings none back', async ({
  page,
}) => {
  const states = await openList(page, [], { ...OWING })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await expect(receiptOrRow(page, 'Charizard ex')).toContainText('Marked sold.')
  await openCard(page, 'Iono')
  await sellOpenCard(page)
  await expect(receiptOrRow(page, 'Iono')).toContainText('Marked sold.')
  await expect(view(page).locator('.ff-done-row', { hasText: 'Charizard ex' }), 'the fixture has no pulled row').toHaveCount(1)

  states['3/7'] = 'identified'
  states['1/3'] = 'identified'
  await readAgain(page, 'Pidgeot ex')
  const saysSoldNowhere = async (when: string): Promise<void> => {
    await expect(receiptOrRow(page, 'Charizard ex'), `${when}: the pulled row still says it sold`).toHaveCount(0)
    await expect(receiptOrRow(page, 'Iono'), `${when}: the receipt still says it sold`).toHaveCount(0)
    await expect(view(page).getByRole('button', { name: /^Undo/ }), `${when}: an Undo for no sale`).toHaveCount(0)
    await expect(
      copyCard(page, ASKED_FOR).getByRole('button', { name: 'Pull' }),
      `${when}: the card is not on Cards to Pull`,
    ).toBeVisible()
  }
  await saysSoldNowhere('after the read')
  await reloadScreen(page)
  await saysSoldNowhere('after a reload')
})

for (const lostBy of ['the network', 'a reload while it was out'] as const) {
  test(`a lost reply whose card then reads on hand is still said after a reload, until he closes it, lost to ${lostBy}`, async ({ page }) => {
    const wire: Wire[] = []
    const reloaded = lostBy === 'a reload while it was out'
    const never = () => new Promise<void>(() => undefined)
    await openList(page, wire, { ...OWING, ...(reloaded ? { holdPull: never } : { pull: () => NO_ANSWER }) })
    await openCard(page, 'Charizard ex')
    const reread = page.waitForResponse(/\/inventory$/)
    await sellOpenCard(page)
    if (reloaded) {
      await expect.poll(() => wire.length, 'the sale is out').toBe(1)
      await reloadScreen(page)
    } else await reread
    await expect(saidAnywhere(page), 'the first read does not say the sale is not confirmed').toHaveCount(1)
    if (reloaded) {
      const second = page.waitForResponse(/\/inventory$/)
      await page.getByRole('button', { name: 'Back to the cards' }).click()
      await second
    }
    await settleLayout(page)
    await reloadScreen(page)
    await expect(saidAnywhere(page), 'the reload dropped the words, or says them twice').toHaveCount(1)
    await expect(saidAnywhere(page)).toContainText('Charizard ex')
    await page.getByRole('button', { name: 'Dismiss this receipt' }).click()
    await reloadScreen(page)
    await expect(view(page), 'the closed words came back').not.toContainText(/did not confirm|not confirmed/i)
  })
}

/* ------------------------------------------------------- words he can read, and the card he holds now */

for (const hidden of ['below the fold', 'behind the receipt sheet'] as const) {
  test(`the words of a failed sale go to the receipt when its copy's are ${hidden}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    const held = gate()
    await openList(page, [], { ...OWING, holdPull: () => held.promise, pull: () => NO_ANSWER })
    if (hidden === 'behind the receipt sheet') {
      await openCard(page, 'Iono')
      await sellOpenCard(page)
      await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    }
    const copy = copyCard(page, ASKED_FOR)
    await sellCopy(page, ASKED_FOR)
    await expect(copy.getByRole('button', { name: 'Mark it sold' })).toHaveCount(1)
    await settleLayout(page)
    // The top of the sale cell shows, and nothing under its first 10px: no words can be read there.
    const gap = await page.evaluate(() => {
      const cell = document.querySelector('[data-cell="3/7"]')!
      const limit = () => document.querySelector('.ff-sheet')?.getBoundingClientRect().top ?? window.innerHeight
      window.scrollBy(0, cell.getBoundingClientRect().top - (limit() - 10))
      return limit() - cell.getBoundingClientRect().top
    })
    expect(Math.abs(gap - 10), 'the fixture did not put the cell at the edge').toBeLessThanOrEqual(2)
    held.release()
    await expect(view(page).locator('.ff-receipt'), 'the words are on a cell he cannot read').toContainText(NOT_CONFIRMED)
    await expect(view(page).locator('.ff-receipt')).toContainText('Charizard ex')
    await expect(view(page).locator('.ff-receipt'), 'a lost sale no longer names its order').toContainText(ORDER_NUMBER)
    await readAgain(page, 'Pidgeot ex')
    await expect(view(page).locator('.ff-receipt'), 'a later read dropped the words of a card on hand').toContainText(
      NOT_CONFIRMED,
    )
  })
}

/** Is the control whole in the window with nothing over its middle? */
const pressable = (control: Locator): Promise<boolean> =>
  control.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return box.top >= 0 && box.bottom <= window.innerHeight && at !== null && (el === at || el.contains(at))
  })

for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`a Pull just above the receipt sheet leaves Mark it sold clear of it, ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}

test('a sale that succeeds leaves the other copy he has pulled in his hand', async ({ page }) => {
  const held = gate()
  const mood = twoOrders({ [FIRST_ORDER]: 1, [SECOND_ORDER]: 1 })
  mood.holdPull = () => held.promise
  await openList(page, [], mood)
  await sellCopy(page, PAIR_FIRST)
  await copyCard(page, PAIR_SECOND).getByRole('button', { name: 'Pull' }).click()
  await expect(copyCard(page, PAIR_SECOND)).toContainText('Pulled.')
  held.release()
  await expect(view(page).locator('.ff-receipt')).toContainText('Marked sold.')
  await expect(copyCard(page, PAIR_SECOND), 'the sale of the first put the second down').toContainText('Pulled.')
})

test('a sale that succeeds leaves the other card he has opened open', async ({ page }) => {
  const held = gate()
  await openList(page, [], { ...OWING, holdPull: () => held.promise })
  await openCard(page, 'Charizard ex')
  await sellOpenCard(page)
  await page.getByRole('button', { name: 'Back to the cards' }).click()
  await openCard(page, 'Iono')
  held.release()
  await expect(view(page).locator('.ff-receipt')).toContainText('Marked sold.')
  await expect(view(page).getByRole('heading', { name: 'Iono' }), 'the sale closed the card he opened since').toBeVisible()
})

for (const where of ['the copy', 'the receipt'] as const) {
  test(`a changed list during a search never says press Pull, on ${where}`, async ({ page }) => {
    const held = gate()
    const mood: Mood = { ...OWING, holdPull: () => held.promise, pull: () => refuses('over_fulfilled', 'Filled.') }
    await openSearch(page, 'ex', 2, [], mood)
    await sellCopy(page, ASKED_FOR)
    // Another search takes the copy off screen, so only the receipt can say it.
    if (where === 'the receipt') {
      await searchBox(page).fill('Pidgeot')
      await expect(copyCard(page, ASKED_FOR)).toHaveCount(0)
    }
    held.release()
    const said = view(page).locator('.ff-trouble, .ff-receipt', { hasText: 'The list has changed' })
    await expect(said).toHaveCount(1)
    await expect(said, 'the words send him to press Pull').not.toContainText(/press pull/i)
    await expect(said).toContainText('Clear the search')
    // The next press is claimed for another order, so the order that is already full is named nowhere.
    await expect(said, 'the receipt names the order that is already full').not.toContainText(ORDER_NUMBER)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 0 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 0 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 1 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 1 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 2 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 2 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 3 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 3 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 4 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 4 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 5 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 5 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 6 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 6 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZX pointer waits there 7 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on Cards to Pull', 'on the card'] as const) {
  test(`ZZK pointer waits, pressed at the spot 7 ${where}`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    const top = await page.evaluate(() => document.querySelector('.ff-sheet')!.getBoundingClientRect().top)
    await page.mouse.move(410, top - 36)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2)
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 0 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 1 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 2 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 3 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 4 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 5 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 6 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 7 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 8 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 9 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 10 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 11 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 12 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 13 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 14 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 15 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 16 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 17 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 18 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 19 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 20 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 21 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 22 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 23 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 24 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 25 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 26 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 27 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 28 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 29 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 30 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 31 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 32 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 33 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 34 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 35 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 36 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 37 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 38 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 39 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 40 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 41 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 42 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 43 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 44 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 45 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 46 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 47 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 48 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 49 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 50 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 51 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 52 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 53 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 54 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 55 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 56 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 57 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 58 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 59 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 60 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 61 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 62 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 63 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 64 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 65 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 66 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 67 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 68 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 69 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 70 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 71 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 72 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 73 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 74 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 75 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 76 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 77 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 78 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
for (const where of ['on the card'] as const) {
  test(`ZZY natural pointer 79 ${where}`, async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener('mousemove', (e) => ((window as unknown as { __last: string }).__last = `${Math.round(e.clientX)},${Math.round(e.clientY)}`), true)
    })
    await setViewport(page, { width: 820, height: 600 })
    await openList(page, [], { ...OWING })
    await openCard(page, 'Iono')
    await sellOpenCard(page)
    await expect(view(page).locator('.ff-sheet')).toContainText('Iono')
    if (where === 'on the card') await openCard(page, 'Charizard ex')
    const place = where === 'on the card' ? view(page).locator('.ff-action') : copyCard(page, ASKED_FOR)
    const pull = place.getByRole('button', { name: 'Pull' })
    await expect(pull).toBeVisible()
    await settleLayout(page)
    await settleMotion(page)
    await pull.evaluate((el) => {
      const sheet = document.querySelector('.ff-sheet')!.getBoundingClientRect()
      window.scrollBy({ top: el.getBoundingClientRect().bottom - (sheet.top - 4), behavior: 'instant' })
    })
    const gap = await pull.evaluate(
      (el) => document.querySelector('.ff-sheet')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom,
    )
    expect(Math.abs(gap - 4), 'the fixture did not put Pull just above the sheet').toBeLessThanOrEqual(2)
    expect(await pressable(pull), 'the fixture covered Pull itself').toBe(true)
    // Both boxes are in window coordinates: a second tap lands on the same spot of the screen, scrolled page or not.
    const spot = (await pull.boundingBox())!
    const hover = await pull.evaluate((el) => new Promise<boolean>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.matches(':hover'))))))
    await page.mouse.wheel(0, 0)
    if (hover) throw new Error(`ZZY hover\nReceived0 the pointer was left at ${await page.evaluate(() => (window as unknown as { __last: string }).__last)}, Pull spans y ${Math.round(spot.y)}..${Math.round(spot.y + spot.height)}`)
    await pull.click()
    await expect(place).toContainText('Pulled.')
    const sale = place.getByRole('button', { name: 'Mark it sold' })
    await expect.poll(() => pressable(sale), 'Mark it sold is behind the receipt sheet').toBe(true)
    expect(overlaps(spot, (await sale.boundingBox())!), 'Mark it sold took the spot of Pull, so a second tap sells').toBe(false)
  })
}
