// Protects: Every Inventory capability (walk, search, copies, box operations, claims, sold) is reachable from a screen and sends the right request.
// Governs: D10
import { wear } from './themeAttrs'
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import type { GameRegistry } from '../src/types'
import { settleFonts } from './fontsReady'
import { sealEveryTest, openDetails, canBeScrolledClear, covered, dismissToasts, everyStackHidesNothingItNeedNot, expectSizedPhoto, expectWholePhoto, stubSignIn, undoSignIn, SIGN_IN_PRESS, placesOf, raiseReceipt, raiseRefusal, settleAnimations, toastsComeAndKeepClear, contrastOf, unloadPrevented, type Control } from './shell'
import { runRow } from './routeFixtures'
import { ordersBody, owedByTwo, TWO_BUYERS_SAID, unreadableWords, type OwedOrder } from './inventoryWire'
import { afterPaint, sameBox, settleMotion, settled, whatMoved } from './motionSettled'
import { iconTip } from './iconTooltip'
import { focusUnderDialog, heldFocus } from './focusHeld'
import { storeReadsAfter } from './storeReads'
import { phoneOff, setViewport } from './phoneSwitch'
import { expectFilterRowsLineUp } from './ordersFilterSheet'
import { describeShifts, markNow, readShifts, sumOf, watchShifts } from './layoutShift'
import { addStatusToast } from './statusToast'

/* THE OWNER'S ONE VIEW OF STORED CARDS, asserted where nothing else can reach it.
 *
 * THIS FILE EXISTS BECAUSE OF `CLAUDE.md`'s NEWEST HARD RULE: "A ROUTE IS NOT A FEATURE.
 * Nothing is built until it is reachable from a screen." Three routes — whole-box delete,
 * mid-box delete-with-reindex, and retroactive box-level claims — shipped on 2026-08-23 with
 * full T7 coverage, `make harness` green, `make check` green, and no control anywhere. The
 * owner found them by looking for them and not finding them.
 *
 * That rule ends by saying it "has to be a rule someone reads, because it is not a check
 * anything runs". This is the check. It cannot cover every screen, and it does not try: what it
 * asserts is that each of the four client calls this screen owns is REACHABLE by a person and
 * sends what the route expects. `docs/GATES.md` records the same failure one layer up — 7b
 * shipping with three screens missing from the ROUTES table while four green checks said
 * nothing — and records that the only thing that could tell was a browser.
 *
 * IT IS NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is seven Python
 * tests run at the Stop hook; this starts a browser, which is a different weight of check.
 * `make design-check` runs it beside the Fulfillment table's assertions.
 *
 * EVERYTHING IS STUBBED AND THE REAL STORE IS NEVER TOUCHED. Every route the screen calls is
 * intercepted, including the writes — the point is that the request is CORRECT and reachable,
 * and issuing a real one would put a test's fixtures into the owner's 767-card inventory. The
 * write assertions read the intercepted body, which is the strongest thing a browser test can
 * say about a route it must not actually call.
 *
 * OWNER-SIDE, SO NO FLOOR FROM `docs/DESIGN.md`'s TABLE IS ASSERTED HERE. That table governs
 * `#/fulfillment` and `app/tests/fulfillment.spec.ts` is its instrument. This screen is the
 * dense end of the same system and borrowing his numbers would quietly make it his screen.
 */

/* Hash form, verbatim, for the reason the other two specs record at their own constants: a
 * path-style '/inventory' is served index.html by Vite, mounts the app with an empty hash and
 * renders the capture screen — a passing navigation to the wrong view. Every test below waits
 * for the view itself before measuring anything, so an unregistered route fails there and
 * loudly rather than as a run of confusing assertions about whatever Vite served. */
const VIEW_ROUTE = '/#/inventory'
const VIEW = 'main.inventory'

/* A queued card's `first_seen` as the server writes it: the US Central day. This runs in Node, whose own
 * zone is not the browser's. `en-CA` prints a day as YYYY-MM-DD. */
const CENTRAL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })
const centralDaysAgo = (days: number): string => CENTRAL_DAY.format(Date.now() - days * 86400000)

/** A 1x1 SVG, so the photograph resolves without a fixture file on disk. The Fulfillment spec
 *  makes the same choice and gives the reason: a PNG has to be handed to `route.fulfill` as a
 *  Buffer, and this only has to load. */
const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>'

/** Every write the screen made, in order. The assertions read this rather than the store,
 *  because there is no store: what is being checked is that a control exists and that pressing
 *  it produces the request the route documents. */
type Wire = { method: string; path: string; body: unknown }

/** One card in the shape `GET /inventory` answers with, decorations included.
 *
 *  `label`, `section`, `card` and `place` are what `server/capture_server.py:do_inventory` adds
 *  to each row from `pipeline/join.py:Position`. The screen renders them and computes none of
 *  them — types.ts forbids the arithmetic and D10 is why — so a fixture that omitted them would
 *  be testing the gap panel rather than the walk. */
/* BOTH SPACES, as the server sends them since D92: `slot` is D58's count and is what a
   nameless neighbour draws, `index` is the store key and is never drawn bare. The fixtures
   below keep them UNEQUAL on purpose — a box with a departure in front is the case that
   tells a renderer reading the wrong field from one reading the right one. */
type Neighbor = { index: number; slot: number; name: string | null; unread?: number }

function card(input: {
  index: number
  state: string
  name: string | null
  sku: string | null
  section: number
  sectionStart: number
  sectionEnd: number
  /** Which box the card is in. Defaults to the one box every case below walks; the jump tests
   *  are the only ones that need a second, because a walk-to is only interesting when it
   *  changes what the strip is pointing at. */
  box?: number
  boxName?: string
  /** The box's fill, for the place block's own fraction. A parameter so a one-card box does
   *  not claim a five-card denominator — the failure D20 spends its entry on, in a fixture. */
  boxTotal?: number
  captureId?: string | null
  /** D23's rarity claim, as a set. A list here is the shape `pipeline/games.py` authors. */
  rarity?: string[] | null
  /** D22's free-text operator note — the whole identity of a `misc` card. ONE LINE: the band
   *  assertion in 'the photograph is sized by its column' measures `.browse-facts`, and a note
   *  that wraps adds a row's height to it. */
  note?: string | null
  /** Which run identified this card, or null for a card no run has read. `pricing.json` is
   *  per-run, so this is the edge the Market row walks — card -> run -> that run's table. */
  run?: string | null
  /** D3 rung 1's finish claim as it comes off `inventory.json`. Defaults to the BARE STRING
   *  every record written before the amendment of 2026-08-23 carries — `_card_row` ships
   *  `asdict(card)` raw, so both shapes really do arrive here and the default is the one
   *  the store is mostly still full of. A row that passes a list is the new shape. */
  finish?: string | string[] | null
  /** D58's box-wide count, where it differs from `index`. Omit for a box nothing has left. */
  at?: number
  /** The two halves of the collector number, and the server's own composition of them (D67).
   *  Defaulted to Pokemon's shape — two halves that both arrive — because that is what every
   *  case written before D67 assumed. A game that prints ONE identifier passes `printedTotal:
   *  ''`, which is what the store really holds for 174 of the owner's 676 numbered records and
   *  what the two client copies of this composition tested for `null` instead.
   *
   *  `noDisplay` IS THE OLDER-SERVER ROW. `number_display` is optional on the wire, the
   *  contract every decoration in `types.ts` takes, and the blank-folding repair has to hold
   *  without it — so one fixture row omits it on purpose. */
  number?: string | null
  printedTotal?: string | null
  noDisplay?: boolean
  /** D58's neighbours, as the server sends them. NULL IS THE DEFAULT AND IS A REAL WIRE STATE
   *  — an older server, or a record whose position will not read — which the app draws as no
   *  block at all, so a fixture that only ever passed null could never render one. That was
   *  every fixture in this file until 2026-08-30, which is how the ranked block's whole
   *  vocabulary shipped unasserted. */
  neighbors?: { prev: Neighbor | null; next: Neighbor | null } | null
  /** D89: when this card's photograph was reclaimed after its sale, or null while the file is
   *  on disk — the default, and what every case written before D89 assumed. */
  reclaimed?: string | null
  /** D172's stable name for the card's photograph. OMITTED BY DEFAULT AND THAT IS THE POINT:
   *  `cid` is optional on the wire because a server predating it sends no key, and every case
   *  in this file was written against that server — so the fixture leaves the key OFF unless a
   *  case is about the name, and those cases keep drawing `GET /photo/<box>/<index>`. One test
   *  passes one, which is what makes the two addresses assertable side by side. */
  cid?: string
  /** D21's game claim. Defaulted to `'pokemon'` below — every case in this file predates
   *  D213 and was written against that one game — so a case is only asked for a second one
   *  when it is actually testing the game/set/rarity filter (D213). */
  game?: string
  /** D213's catalogue set, beside `set_hint` and never a replacement for it (see
   *  `types.ts:InventoryCard.set_name`'s own note). `undefined` is the default and means
   *  "not asserting on this field", which the fixture below reads as `null` — every case
   *  before D213 fixed no set, so this cannot change what any of them render. */
  setName?: string | null
  /** D213's catalogue rarity, same source and same write moment as `setName` above. */
  catalogRarity?: string | null
}) {
  const box = input.box ?? 2
  const boxTotal = input.boxTotal ?? 5

  /* `card` IS THE SLOT INSIDE THE SECTION AND `index` IS THE BOX-WIDE ALLOCATOR NUMBER, which
     is what the server sends and what this fixture used to conflate — it set `card: index`, so
     card 4 arrived as `Section 2 · Card 4` of a section that starts at 4. The two agree for the
     first section of a box and diverge after it (types.ts states exactly that on `Place.index`),
     and a fixture that never diverged could not tell a right answer from a wrong one for
     anything reading `card`. Checked against the live store: index 26 of box 1 comes back as
     `Section 2 · Card 1`, section_start 26. */
  /* `at` IS THE BOX-WIDE COUNT AND `index` IS THE STORE KEY (D58), and they diverge for every
     card behind a departed one. The server sends both — `Place.slot` and `Place.index` — so a
     fixture that conflated them could not tell a right answer from a wrong one for anything
     reading either. Defaulted to `index` so a box nothing has left is written exactly as it
     was before D58, which is also what the server answers for one. */
  const at = input.at ?? input.index
  const slot = at - input.sectionStart + 1
  /* A card with no name has no read at all, which is why both halves hang off it. */
  const number = input.number ?? (input.name === null ? null : '090')
  const printedTotal = input.printedTotal ?? (input.name === null ? null : '132')
  /* THE LABEL'S SHAPE SINCE THE OWNER'S BOX-NAME RULING (D259): the box,
     the section and the card within it, joined by commas; a departed card keeps the place it left.
     The box part stays `Box N` here (the name a backfilled box stores) so the cases below keep
     reading one address; the screen draws `box_name` where the fixture gives one. */
  const label = `Box ${box}, Section ${input.section}, Card ${slot}`

  /* A DEPARTED CARD IS IN NO SLOT (D58), and the fixture has to say so or it is asserting
     against a shape the server cannot produce: the number it used to hold belongs to the card
     that closed up behind it. `join.departed_label` is the one composer of this string. */
  const gone = input.state === 'sold' || input.state === 'retired' || input.state === 'moved'
  const place = gone
    ? {
        located: true,
        /* AND IT ENDS ON THE STORE KEY (D68). Two departed records in one box were otherwise
           the identical string — this file's own walk case expected `Box 2 · departed` twice —
           so the label carries the one number about a departed card that cannot lie about a
           shelf. `join.departed_label` is still the one composer of it. */
        label: `Box ${box}, Section ${input.section}, Card ${slot}`,
        box,
        index: input.index,
        slot: null,
        /* THE NUMBERS GO AND THE SECTION STAYS. A departed record belongs to a real part of
           a real box and the walk groups by it, so nulling `section` would file every sold
           card under a heading that is not a section. */
        section: input.section,
        card: null,
        box_name: input.boxName ?? 'ME01 commons',
        section_start: input.sectionStart,
        section_end: input.sectionEnd,
        box_total: boxTotal,
        fraction: null,
        neighbors: input.neighbors ?? null,
        section_gaps: 0,
      }
    : {
        located: true,
        label,
        box,
        index: input.index,
        slot: at,
        section: input.section,
        card: slot,
        box_name: input.boxName ?? 'ME01 commons',
        section_start: input.sectionStart,
        section_end: input.sectionEnd,
        box_total: boxTotal,
        fraction: (at - 1) / boxTotal,
        neighbors: input.neighbors ?? null,
        section_gaps: 0,
      }

  return {
    box,
    index: input.index,
    label: place.label,
    /* `section` STAYS AND `card` GOES for a departed record — `_flat_place` in the server
       omits the number and keeps the section, because the walk groups by the section and
       `rowSlot` tests `card !== undefined`. */
    section: input.section,
    ...(gone ? {} : { card: slot }),
    place,
    photo: `photos/${box}/${input.index}.jpg`,
    photo_sha256: input.reclaimed ? 'deadbeef00112233445566778899aabbccddeeff00112233445566778899aabb' : null,
    photo_reclaimed_at: input.reclaimed ?? null,
    set_hint: 'ME01',
    metadata_finish: input.finish === undefined ? 'normal' : input.finish,
    game: input.game ?? 'pokemon',
    set_name: input.setName ?? null,
    rarity: input.catalogRarity ?? null,
    /* D23's rarity claim and D22's operator note — the two the card panel could overwrite and
       never displayed until 2026-08-25. Optional inputs so most rows keep the nulls that make
       the fallbacks assertable, and one row carries real values. */
    rarity_claim: input.rarity ?? null,
    note: input.note ?? null,
    captured_at: '2026-08-22T12:34:00+00:00',
    capture_id: input.captureId === undefined ? `cap-${input.index}` : input.captureId,
    ...(input.cid === undefined ? {} : { cid: input.cid }),
    name: input.name,
    number: number,
    printed_total: printedTotal,
    ...(input.noDisplay === true
      ? {}
      : {
          number_display:
            number === null || number.trim() === ''
              ? null
              : printedTotal === null || printedTotal.trim() === ''
                ? number
                : `${number}/${printedTotal}`,
        }),
    confidence: null,
    sku: input.sku,
    condition: input.sku === null ? null : 'Near Mint',
    state: input.state,
    state_at: '2026-08-22T12:34:00+00:00',
    retire_reason: null,
    run: input.run ?? null,
  }
}

/* SEVEN RECORDS ACROSS TWO SECTIONS, FIVE OF THEM STILL IN THE BOX, chosen so that every
 * branch this screen draws has a row.
 *
 *   1, 3   one SKU, two copies — D7's map, and the two doors out of inventory on each
 *   2      captured, no name and no SKU — the 22% of the store the search cannot reach, and
 *          the case the lone-copy fallback exists for
 *   4      sold, 5 retired — the terminal states, which draw a word instead of the controls
 *          and which the mid-box delete must not offer itself on
 *   6, 7   section 2's live cards
 *
 * IT WAS FIVE RECORDS AND BOTH DEPARTURES WERE IN SECTION 2, WHICH D58 MADE UNTESTABLE. Once
 * a card's number counts the cards in the box, a section holding only departed records holds
 * nothing — so the three cases below that assert the SECTION scale had no section to assert
 * against, and the honest repair is to give the box live cards there rather than to weaken
 * what they check. Every string those cases expect is unchanged by this: the two departures
 * moved from section 2 to section 1, so the counts they land on are the same numbers.
 *
 * The divergence between `index` and `at` is the point of the shape: cards 6 and 7 are the
 * fourth and fifth cards in the box, and their store keys are 6 and 7.
 */
/** Whatever `GET /inventory` is answering with for one test — the default five, or a map a
 *  jump test hands in. Loose in its keys so a second box can be added without the default map's
 *  key union closing the door on it. */
type Cards = Record<string, ReturnType<typeof card> & { moved_to?: string | null; stands_at?: string | null }>

/* The fixture's cards carry no `cid` (`card()` leaves the key off), and `cardAim` sends the empty
   string for a card with none, so a position write in this file names such a card as ''. The
   stubs answer as they would for a named card; the pins that read this value hold the wire. */
const NO_CID = ''

const CARDS: Cards = {
  '2/1': card({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
  /* THE MISC-SHAPED CARD: no name, no SKU, and the two claims that are the only thing telling it
     apart. D22 makes exactly this the case the note exists for — "it carries a free-text operator
     note instead, so it is findable by search" — and it is the row the fixture comment already
     describes as the part of the store the search cannot reach. */
  '2/2': card({ index: 2, state: 'captured', name: null, sku: null, section: 1, sectionStart: 1, sectionEnd: 3, finish: ['normal', 'reverse_holo'], rarity: ['Common', 'Uncommon'], note: 'japanese, no english print' }),
  '2/3': card({ index: 3, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
  '2/4': card({ index: 4, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 3 }),
  '2/5': card({ index: 5, state: 'retired', name: 'Mantine', sku: '8937372', section: 1, sectionStart: 1, sectionEnd: 3 }),
  '2/6': card({ index: 6, at: 4, state: 'identified', name: 'Inteleon', sku: '8937373', section: 2, sectionStart: 4, sectionEnd: 5 }),
  '2/7': card({ index: 7, at: 5, state: 'identified', name: 'Pyroar', sku: '8937374', section: 2, sectionStart: 4, sectionEnd: 5 }),
}

const BOXES = {
  boxes: [
    {
      box: 2,
      name: 'ME01 commons',
      sections: [1, 4],
      state: 'open',
      capacity: null,
      /* `fill` AND `next_index` ARE THE ALLOCATOR'S AND `on_hand` IS THE SCREEN'S (D58). Seven
         records, two of them departed, so the box holds five — and `sections_detail` counts
         and bounds in that same space, which is what the dividers editor seeds from. */
      fill: 7,
      next_index: 8,
      cards: 7,
      on_hand: 5,
      sold: 1,
      retired: 1,
      /* D83's third door, which `BoxRecord` has carried since 2026-09-01 and this fixture did
         not. A field the route always sends and the fixture omits is not a smaller fixture — it
         is `undefined` where the screen reads a number, and the census panel threw on it. */
      moved: 0,
      listed: 0,
      sections_detail: [
        { section: 1, start: 1, end: 3, count: 3 },
        { section: 2, start: 4, end: 5, count: 2 },
      ],
    },
  ],
}

/** `GET /boxes/<box>/listings` (D34). `8937370` gives up 2 of its 5 staged copies and keeps the 3
 *  that box 7 backs. `8937371` has more live at TCGplayer than other boxes hold, so it gives up
 *  nothing and stays held: `frees_box` is false, and the panel says so before the press. */
const PLAN = {
  box: 2,
  skus: 3,
  releases: { staged: 3 },
  still_held: ['8937371'],
  also_in_boxes: [7],
  frees_box: false,
  listings: [
    {
      sku: '8937200',
      condition: 'Near Mint',
      copies_here: 1,
      before: { staged: 1 },
      releases: { staged: 1 },
      after: {},
      still_held: false,
      also_in_boxes: [],
    },
    {
      sku: '8937370',
      condition: 'Near Mint',
      copies_here: 2,
      before: { staged: 5 },
      releases: { staged: 2 },
      after: { staged: 3 },
      still_held: false,
      also_in_boxes: [{ box: 7, copies: 3 }],
    },
    {
      sku: '8937371',
      condition: 'Near Mint',
      copies_here: 1,
      before: { live: 4 },
      releases: {},
      after: { live: 4 },
      still_held: true,
      also_in_boxes: [],
      live_observed_at: '2026-08-20T12:00:00+00:00',
    },
  ],
}

/** The same box with that live listing alone: no listing gives anything. */
const ALL_HELD_PLAN = { ...PLAN, skus: 1, releases: {}, also_in_boxes: [], listings: [PLAN.listings[2]!] }

/** A box that only counts not yet live hold: one release frees it, past the copies it holds itself. */
const ALL_FREED_PLAN = {
  ...PLAN,
  skus: 1,
  releases: { staged: 10 },
  still_held: [],
  also_in_boxes: [],
  frees_box: true,
  listings: [{ ...PLAN.listings[0]!, copies_here: 3, before: { staged: 10 }, releases: { staged: 10 } }],
}

/* THE RUN THAT HAS A PRICING TABLE, and the table it has. Named constants because the stub in
   `open` and three assertions all read them, and a run name spelled two ways would look like a
   cache miss rather than like a typo.

   THE SHAPE IS `pricing.json`'s OWN, cut to what the Market row reads. `cli/cmd_join.py` writes
   every export cell verbatim under `row` and the four other price columns under `snap`; none of
   that reaches this panel, which asks the table two questions — which positions the join matched,
   and what the Market cell said — so the fixture answers those and does not pretend to be a
   whole table. `app/tests/pricing.spec.ts` is where the rest of it is exercised.

   THREE SKUS, ONE PER OUTCOME. `8937370` has a market and holds two positions, which is D7's
   fungible copies and the case that proves the lookup is by POSITION rather than by card:
   `2/2` carries no SKU at all on its record and is still found here. `8937371` matched a row
   whose Market cell is blank — D9's unknown price, which must never render as $0.00 — and
   `2/5` is in no SKU's positions, which is a card the join matched no catalog row for. */
const PRICED_RUN = '2026-08-29-box2-01'

/** Two days before the test runs, so the row's age is a stable `2 days` rather than a date that
 *  goes stale in the fixture. Seconds, because `written_at` is a UNIX second off the file's own
 *  mtime and the client multiplies. */
const PRICED_AT = Math.floor((Date.now() - 2 * 86400000) / 1000)

const PRICING = {
  run: PRICED_RUN,
  pricing: {
    run: PRICED_RUN,
    threshold: '0.40',
    floor: '0.40',
    rule: 'match',
    basis: 'market',
    presets: [],
    games: [],
    bands: [],
    skus: [
      {
        sku: '8937370',
        game: 'pokemon',
        row: {},
        bucket: 'listable',
        copies: 2,
        add_to_quantity: 2,
        backstock: 0,
        live_before: 0,
        committed: 0,
        at_cap: false,
        condition: 'Near Mint',
        set_name: 'ME01',
        name: 'Thievul',
        snap: { market: '5.47', direct_low: null, low: '5.47', low_with_shipping: null, now: null },
        presets: {},
        rule_price: '5.47',
        positions: [
          { box: 2, index: 1, label: 'Box 2, Section 1, Card 1' },
          { box: 2, index: 2, label: 'Box 2, Section 1, Card 2' },
        ],
        listing: null,
      },
      {
        sku: '8937371',
        game: 'pokemon',
        row: {},
        bucket: 'no_market_data',
        copies: 1,
        add_to_quantity: 0,
        backstock: 0,
        live_before: 0,
        committed: 0,
        at_cap: false,
        condition: 'Near Mint',
        set_name: 'ME01',
        name: 'Eiscue',
        snap: { market: null, direct_low: null, low: null, low_with_shipping: null, now: null },
        presets: {},
        rule_price: null,
        positions: [{ box: 2, index: 4, label: 'Box 2, Section 2, Card 1' }],
        listing: null,
      },
    ],
  },
  decisions: null,
  written_at: PRICED_AT,
}

/** The five cards again, every one of them read by `PRICED_RUN`. A separate map rather than a
 *  `run` on the default fixture, because that fixture's whole point is that its rows are null
 *  and the fallbacks are assertable — and because a run on it would put a pricing fetch behind
 *  every one of the fifty cases in this file. */
const JOINED: Cards = Object.fromEntries(
  Object.entries(CARDS).map(([key, held]) => [key, { ...held, run: PRICED_RUN }]),
)

const PRICED_STORE: Store = { cards: JOINED, search: (query) => searchAnswer(query, JOINED) }

/* THE ANNOTATION IS A GUARD, AND IT IS THE ONLY PART OF THIS THAT RUNS ON THE COMMIT PATH.
 *
 * The omission the block above the `products` key describes could happen at all because this
 * fixture was an object literal handed to `route.fulfill` through `JSON.stringify` — nothing
 * had ever compared it to the type it imitates. Naming that type here is what closes it:
 * `app/tsconfig.json` includes `tests`, so `make check`'s typecheck reads this file, and the
 * next field added to `GameRegistry` is a FAILED COMMIT rather than a crash in a browser
 * only `make design-check` starts. Mutation: delete `products` below and `tsc --noEmit`
 * reports `Property 'products' is missing in type ... but required in type 'GameRegistry'`.
 *
 * `capture-undo.spec.ts` and `capture-claims.spec.ts` carry the same annotation for the same
 * reason. Most spec files still do not; DEBT3 says so. */
const GAMES: GameRegistry = {
  default: 'pokemon',
  games: [
    {
      key: 'pokemon',
      display: 'Pokémon',
      product_line: 'Pokemon',
      rarities: ['Common', 'Uncommon', 'Rare'],
      finishes: ['normal', 'holo', 'reverse_holo'],
      condition_by_finish: { normal: 'Near Mint', holo: 'Near Mint Holofoil' },
      finish_by_rarity: { Common: ['normal'], Uncommon: ['normal'], Rare: ['normal', 'holo'] },
      located: true,
      join_key: 'number_over_printed_total',
      prompt: 'pokemon',
      crop_bands: ['title', 'number'],
      card_aspect: 0.716,
      unverified: false,
      catalogued: true,
    },
    /* THE SECOND GAME IS HERE BECAUSE THE PRODUCT CLAIM BELONGS TO IT AND TO NOTHING ELSE.
       `ClaimEditor` draws the product row only while the picked game equals `product_game`
       — `codes/products.py:GAME`, which is `pokemon_code` — so a one-game fixture could
       never reach the row D101 added, and did not: the row shipped with no case over it.
       Same shape as the entry above, transcribed from `pipeline/games.py`. */
    {
      key: 'pokemon_code',
      display: 'Pokémon code cards',
      product_line: 'Pokemon',
      rarities: ['Code Card'],
      finishes: ['normal'],
      condition_by_finish: { normal: 'Near Mint' },
      finish_by_rarity: { 'Code Card': ['normal'] },
      located: false,
      join_key: 'name_only',
      prompt: 'pokemon_code_v1',
      crop_bands: [],
      card_aspect: 0.716,
      unverified: false,
      catalogued: true,
    },
  ],
  /* `product_game` AND `products` ARE NOT OPTIONAL ON THIS WIRE, AND THIS FIXTURE OMITTED
     BOTH. `capture_server.py:do_games` has served them beside the registry since C10, and
     `types.ts:GameRegistry` declares both required — so `ClaimEditor` reads
     `registry.products` straight into state and calls `.find` on it every render.

     WHAT THE OMISSION COST: `undefined.find` threw inside the claims editor, the route's
     error boundary swallowed the whole screen, and the four box-claim cases below timed
     out for thirty seconds each on `locator.check` with `element was detached from the
     DOM` — a sentence that names neither the crash nor the field. `the walk keeps a floor`
     and `the re-shoot lives inside Correct claims` failed the same way, the second only
     sometimes, because it asserts before `GET /games` has resolved and the crash is one
     render later. Six cases, one absent key.

     `redeem_limit` and `premium` are carried even though this file reads neither: the
     fixture's job is to be the shape the route sends, and a projection here is the same
     class of lie as the omission it replaces. */
  product_game: 'pokemon_code',
  products: [
    { key: 'booster', display: 'Booster pack', premium: false, redeem_limit: 400 },
    { key: 'etb', display: 'Elite Trainer Box', premium: true, redeem_limit: 4 },
    { key: 'pc_etb', display: 'Pokémon Center ETB', premium: true, redeem_limit: 4 },
    { key: 'other', display: 'Other / unsure', premium: false, redeem_limit: 4 },
  ],
}

/** The per-SKU LISTING STAGES `GET /search` reports beside the copies. Only the two-copy SKU
 *  carries interesting numbers; the other two exist so that selecting a card in the SECOND
 *  section reaches a real group and therefore draws a real position bar.
 *
 *  `on_hand` IS NOT HERE, and used to be. It is D7's count of copies that have not left, which
 *  is a fact about the copies in the answer — so the answer counts them (see `searchAnswer`)
 *  rather than restating a number a differently-sized card map would contradict. The three
 *  literals it replaced all agreed with the count, which is why nothing below moved. */
const LISTED: Record<
  string,
  { pushed: number; staged: number; live: number; sold_here: number }
> = {
  '8937370': { pushed: 0, staged: 2, live: 1, sold_here: 0 },
  '8937371': { pushed: 0, staged: 0, live: 0, sold_here: 0 },
  '8937372': { pushed: 0, staged: 0, live: 0, sold_here: 0 },
}

/** The two doors out of inventory — `master.TERMINAL_STATES`. A copy behind either is not on
 *  hand, which is the one rule `on_hand` applies. */
const GONE = ['sold', 'retired']

/** Which store keys a query reaches, in the shape `do_search` matches with: the SKU, the name,
 *  or the set hint — three of the six fields the real matcher reads.
 *
 *  THE SET-HINT CASE IS WHY THIS STOPPED BEING TWO HARD-CODED KEYS. Every card in this fixture
 *  carries `ME01`, so that one query reaches copies in BOTH sections — which is the only shape
 *  that can test the owner's ask that a search make every match immediately findable. A query
 *  matching one section proves nothing about a match folded away in the other. */
function keysFor(query: string, cards: Cards = CARDS): string[] {
  const asked = query.trim().toLowerCase()
  if (asked === '') return []
  return Object.entries(cards)
    .filter(([, held]) =>
      [held.sku, held.name, held.set_hint].some(
        (field) => typeof field === 'string' && field.toLowerCase() === asked,
      ),
    )
    .map(([key]) => key)
}

/** The groups `GET /search` answers with. Grouped by SKU and WHOLE — every copy of a matched
 *  SKU, including copies that did not match the query themselves, because `do_search` renders a
 *  group by `positions_for_sku` and a screen built against a partial group would be built
 *  against a lie. A card with no SKU is in no group at all, which is the 22% of the store the
 *  lone-copy fallback exists for. */
function searchAnswer(query: string, cards: Cards = CARDS) {
  const reached = new Set(keysFor(query, cards))
  const skus = [
    ...new Set(
      [...reached]
        .map((key) => cards[key]?.sku ?? null)
        .filter((sku): sku is string => sku !== null),
    ),
  ]

  const copyRow = (key: string, held: Cards[string], has_photo: boolean) => ({
    key,
    state: held.state,
    state_at: held.state_at,
    has_photo,
    place: held.place,
    /* As `_copy_row` sends it: a named card's copy carries its `cid`. */
    ...(held.cid === undefined ? {} : { cid: held.cid }),
  })
  const copiesOf = (sku: string) =>
    Object.entries(cards)
      .filter(([, held]) => held.sku === sku)
      .map(([key, held]) => copyRow(key, held, true))

  /* As `do_search` sorts the matched records with no SKU: a move's record whose card now stands in a matched group rides
     in that group's `copies`, last, and adds nothing to its fields or counts. Every other one has its own group. */
  const leftBehind = new Map<string, ReturnType<typeof copyRow>[]>()
  const unfiled: ReturnType<typeof copyRow>[] = []
  for (const [key, held] of Object.entries(cards)) {
    if (!reached.has(key) || held.state !== 'moved' || held.sku !== null) continue
    const stands = movedCardStandsAt(key, cards)
    const sku = stands === null ? null : (cards[stands]?.sku ?? null)
    const row = copyRow(key, held, false)
    if (sku !== null && skus.includes(sku)) leftBehind.set(sku, [...(leftBehind.get(sku) ?? []), row])
    else unfiled.push(row)
  }

  return {
    query,
    groups: skus.map((sku) => {
      const copies = copiesOf(sku)
      const listed = LISTED[sku] ?? { pushed: 0, staged: 0, live: 0, sold_here: 0 }
      /* D7's count of copies that have not left, taken off the copies this answer is about to
         send — so `listable` below is derived from the same number the group reports and the
         fixture cannot claim a denominator its own rows contradict. */
      const on_hand = copies.filter((copy) => !GONE.includes(copy.state)).length
      return {
        sku,
        names: [
          ...new Set(
            Object.values(cards)
              .filter((row) => row.sku === sku && row.name !== null)
              .map((row) => row.name as string),
          ),
        ],
        number: '090',
        printed_total: '132',
        set_hint: 'ME01',
        condition: 'Near Mint',
        // THE STAGES AND THE COUNTER TRAVEL APART (D115), the way the wire sends them:
        // `listed` is a walk over `LISTING_STAGES` and `sold_here` deliberately is not a
        // stage, so the screen's estimate is `listed.live - sold_here` rather than a fourth
        // key inside `listed`.
        listed: { pushed: listed.pushed, staged: listed.staged, live: listed.live },
        sold_here: listed.sold_here,
        live_as_of: null,
        on_hand,
        /* D7's `min(cap, on hand)`, mirroring what `capture_server.py` computes — the shelf
           binds below a playset, which is most of the store. Derived here rather than written
           as a number so the fixture cannot claim a denominator its own `on_hand` contradicts. */
        listable: Math.min(4, on_hand),
        copies: [...copies, ...(leftBehind.get(sku) ?? [])],
      }
    }).concat(unfiledGroup(unfiled, cards)),
  }
}

/** The key of the card a move's record leads to now (`cli/resolve.py:follow_moved`), or null where it leads to none. */
function movedCardStandsAt(from: string, cards: Cards): string | null {
  const said = cards[from]?.stands_at
  if (said !== undefined) return said
  const seen = new Set<string>()
  let at = from
  while (cards[at]?.state === 'moved' && cards[at]?.moved_to && !seen.has(at)) {
    seen.add(at)
    at = cards[at]!.moved_to!
  }
  return cards[at] === undefined || cards[at]!.state === 'moved' ? null : at
}

/** The group `do_search` gives the matched records with no SKU that no matched group took, last. Only a move's own
 *  record is drawn here: it has left, so the group holds nothing on hand. */
function unfiledGroup<Row extends { key: string }>(copies: Row[], cards: Cards) {
  if (copies.length === 0) return []
  return [{
    sku: null as unknown as string,
    names: [...new Set(copies.map((copy) => cards[copy.key]!.name as string))],
    number: '090',
    printed_total: '132',
    set_hint: 'ME01',
    condition: null as unknown as string,
    listed: { pushed: 0, staged: 0, live: 0 },
    sold_here: 0,
    live_as_of: null,
    on_hand: 0,
    listable: 0,
    copies,
  }]
}

/** Stub the whole server and open the screen. Every route the view calls is intercepted; a
 *  request that reaches none of them would fail at the fetch, which is itself the assertion
 *  that this screen talks to the routes it claims to. */
/** What the server is holding for one test: the cards `GET /inventory` answers with, and what
 *  `GET /search` says about them. A pair rather than two parameters because they are one fixture
 *  — a search answer that described cards the walk does not hold would be a store contradicting
 *  itself, which is the shape of the bug the jump tests are about rather than a fixture to
 *  build. Defaulted, so every case written before this stays a one-argument `open(page)`. */
type Store = { cards: Cards; search: (query: string) => unknown; listings?: Record<string, unknown> }
const STORE: Store = { cards: CARDS, search: (query) => searchAnswer(query) }

/** What the pricing route answers, called per request. A THUNK rather than a value, because the
 *  reload case has to change the answer between two requests in one test — and a module-level
 *  mutable would leak between the tests Playwright runs in one worker. */
type Priced = () => unknown

/** What `POST /inventory/<box>/<index>/sold` answers, called per request so one test can send a
 *  sale and its reversal down different branches. D57 made this route reachable in one press, so
 *  it is the first thing on this screen a mis-stubbed test could get wrong quietly.
 *
 *  `restores_to` IS THE FIELD THE SCREEN BRANCHES ON, and a stub answering null draws no Undo
 *  anywhere — which is a real server case (`sold_origin_unknown`) and also the shape of a broken
 *  fixture. Both cases below say which one they are. */
/** `stillHere` (UN-7, `docs/specs/undo.md` §11.1): true for `saleStillHere`'s own request,
 *  `{still_here: true}` — distinct from `undo`, which reads `{undo: true}`. A stub that
 *  ignores its fourth argument still type-checks; only a case that needs to answer
 *  "This card is still here" differently from an ordinary reversal declares it. */
type SaleStub = (box: number, index: number, undo: boolean, stillHere?: boolean) => { status: number; body: unknown }

/** The ordinary sale and the ordinary reversal. `identified` is what `_state_before_sale` reads
 *  back off the history line for a card that was identified before it sold, which is every card
 *  in this fixture; null on the reversal because there is then nothing left to reverse. */
const SALE: SaleStub = (box, index, undo) => ({
  status: 200,
  body: {
    position: `${box}/${index}`,
    box,
    index,
    undone: undo,
    state: undo ? 'identified' : 'sold',
    previous_state: undo ? 'sold' : 'identified',
    restores_to: undo ? null : 'identified',
    listing: null,
    card: null,
  },
})

/** THE STORE MOVES WHILE THE POST IS BEING ANSWERED, WHICH IS THE ONE MOMENT THAT CANNOT RACE.
 *
 *  A case that writes its fixture move on the line AFTER the press is racing the browser.
 *  `click()` resolves when the click is DISPATCHED, and the press triggers its own re-read —
 *  `Inventory.tsx:doSell` awaits the sale and then bumps `reloads`, which is `BoxBrowse`'s
 *  `reloadToken`. When that `GET /inventory` is served before Node reaches the next statement,
 *  the stub hands back the card still on hand, the screen draws that faithfully, and nothing
 *  re-reads again — so the assertion retries a STABLE wrong answer until it times out. No wait
 *  and no retry can fix that, because nothing is in flight to wait for.
 *
 *  MEASURED, NOT ARGUED. the D132 case in `inventory.spec.ts` lost this race on CI four runs in five while
 *  passing on a Mac every time, and was carried as a design-check flake for a day; its trace
 *  (job 103412668362) holds the post-sale `GET /inventory` still answering all three cards
 *  `identified`. Inserting a 300ms wait between a click and its mutation reproduces it here on
 *  demand, and that probe is what says which cases below need this and which do not.
 *
 *  THE SALE HANDLER IS ORDERED AGAINST BOTH ENDS, which is the whole reason the move belongs
 *  here. It runs when the POST arrives — necessarily after the row's own fetch, and before the
 *  re-read that its response triggers — so the move is visible to every read the press causes
 *  and to none before it. Moving the fixture ABOVE the press is not the same fix and fails the
 *  other way where the row is selected by the press itself: that selection's fetch answers from
 *  an already-sold store, draws `Undo`, and `Mark sold` is never there to click. The one case
 *  that does move its store early (`a departed key is reserved...`) resolves and scrolls its
 *  press first, so nothing re-reads between the move and the click.
 *
 *  `move` IS HANDED THE DIRECTION, because a reversal is a move too: a stub that stayed sold
 *  through an undo answers the re-read with a card the server has just put back. It is handed
 *  the copy's store key as well, for a case that sells two copies and must move each one. */
function movesOnSale(move: (undo: boolean, key: string) => void, answers: SaleStub = SALE): SaleStub {
  return (box, index, undo) => {
    move(undo, `${box}/${index}`)
    return answers(box, index, undo)
  }
}

/** The three things one case below needs that every other case must not notice.
 *
 *  `route` is the hash to open, for the deep link — `#/inventory?box=<n>`, the form `#/codes`
 *  and the home screen link here by. `boxesDelayMs` holds `GET /boxes` back so the cards land
 *  first, which is the ORDERING THE DEFECT LIVES IN and is otherwise a race a test cannot pin.
 *  `settle` replaces the section-fold wait, because a box with no cards has no folds and
 *  waiting for one there would fail on the arrangement rather than on the claim. */
/** `hideSold` — the walk's `Hide sold` chip as this browser remembers it (D132). The PRODUCT
 *  defaults to hidden; this FIXTURE defaults to shown, because the store above carries a sold
 *  and a retired card in section 1 and forty cases in this file walk past them on purpose.
 *  `true` hides them; `null` writes nothing to storage, which is the one way a case reaches
 *  the product's own default and asserts it. */
/** Both on-hand copies of this SKU are owed, so which copies carry the mark is not a question the case answers. */
const OWES_BOTH: readonly OwedOrder[] = [{ number: '90201', lines: [{ sku: '8937370', outstanding: 2 }] }]

type OpenOptions = {
  route?: string
  /** Refuses a run's pricing read with this status and code while it answers one. Null answers as usual. */
  pricingRefusal?: () => { status: number; code: string } | null
  boxesDelayMs?: number
  /** Holds `GET /inventory/<box>` for this one box back `ms` before it answers. That read draws the walk's own rows (`getInventoryBox`
   *  in `BoxBrowse.tsx`), so a case that needs the walk still on its old rows while the search has already moved it sets it. */
  boxDelay?: { box: number; ms: number }
  /** The listing records `GET /inventory/<box>` answers beside the cards, keyed by SKU. */
  listings?: Record<string, unknown>
  settle?: string
  hideSold?: boolean | null
  /** Holds every `GET /search` answer until this settles — the pending state, made certain. */
  searchGate?: Promise<void>
  /** The open orders `GET /orders` answers with (`ordersBody`). Absent is "no orders". */
  owed?: readonly OwedOrder[]
  /** Fails every `GET /search` with this answer. */
  searchFault?: { status: number; code: string; message: string }
  /** Answers every `/photo` GET with this body, and reports each URL asked (the crop query). */
  photoBody?: string
  onPhoto?: (url: string) => void
  /** Answers `POST /inventory/<box>/<index>/retire` (a Retire press that is submitted, not only opened). */
  retire?: (box: number, index: number, body: unknown) => { status: number; body: unknown }
  /** Answers `POST /inventory/<box>/<index>/take-off`, the receipt's press. A case that holds the press open awaits its own gate. */
  takeOff?: (box: number, index: number) => Promise<{ status: number; body: unknown }>
  /** Holds `POST /inventory/<box>/<index>/sold`, a sale or its reversal (`undo`), until the promise it returns settles. The write is
   *  recorded on the wire before the hold, so a case can see it is in flight. A case that presses a second write while this one is
   *  out lets it through by calling its own gate's `release`, the way `gate()` in order-walk.spec does. */
  holdSale?: (box: number, index: number, undo: boolean) => Promise<void> | null
  /** Pricing tables for runs other than `PRICED_RUN`, keyed by run name, so one case can hold two
   *  copies of a SKU that two runs each priced. A name not listed here still refuses. */
  otherRuns?: Readonly<Record<string, Priced>>
  /** Answers the box-claims write, `PUT /inventory/<box>`, with this instead of the landed answer (item 123's 5xx case). */
  boxClaims?: (box: number) => { status: number; body: unknown }
  /** Answers `POST /inventory/<box>/<index>/move`, a copy's own Move when it is submitted (UX-244). */
  move?: (box: number, index: number, body: unknown) => { status: number; body: unknown }
  /** Answers `POST /inventory/<box>/<index>/correct`, the listing correction's own write (D252). */
  correct?: (box: number, index: number, body: unknown) => { status: number; body: unknown }
  /** Answers `POST /inventory/<box>/<index>/confirm`, the listing's own confirmation (identity-follows-sku §8.1). */
  confirm?: (box: number, index: number, body: unknown) => { status: number; body: unknown }
  /** Answers `GET /review/<box>/<index>/catalog`, the candidates the correction panel offers. */
  catalog?: () => unknown
  /** Routes of the case's own, registered last, so they win over every stub here. */
  beforeGoto?: () => Promise<void>
}

async function open(
  page: Page,
  /* A plain fixture, or (D213) a function of the request's own query string — for a test
   * that has to answer `?game=riftbound&set=` differently from a bare `GET /boxes`, the
   * same way the real route's `matches`/`facets` fields do. */
  boxes: unknown | ((params: URLSearchParams) => unknown) = BOXES,
  store: Store = STORE,
  priced: Priced = () => PRICING,
  sale: SaleStub = SALE,
  options: OpenOptions = {},
): Promise<Wire[]> {
  const wire: Wire[] = []

  const record = (method: string, url: string, body: unknown) =>
    wire.push({ method, path: new URL(url).pathname, body })

  /* The Deleted boxes shelf reads the burial lines. This fixture has no deleted box, so none: the
     shelf has its own cases in `deleted-boxes.spec.ts`. */
  await page.route(/\/graveyard(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ departed: [] }) }),
  )

  /* The writes first: the read regexes below are looser and a `/inventory` matcher would
     swallow `/inventory/2` if it were registered ahead of it. */

  /* D57's one-press sale, and both directions on it — `server.ts:sale` sends `{}` to record one
     and `{"undo": true}` to reverse it, on one path, so the body is the only thing telling them
     apart and `undo` is what this fixture reads. Registered up here with the other write for the
     ordering reason above: `/inventory\/\d+$/` would swallow nothing of this, but `/inventory$/`
     and the pattern for one card are both looser than it looks and the file already pays for
     that mistake once. */
  await page.route(/\/inventory\/\d+\/\d+\/sold$/, async (route) => {
    const request = route.request()
    const body = request.postDataJSON() as { undo?: boolean; still_here?: boolean } | null
    record(request.method(), request.url(), body)
    const path = new URL(request.url()).pathname.split('/')
    const held = options.holdSale?.(Number(path[2]), Number(path[3]), body?.undo === true) ?? null
    if (held !== null) await held
    const answer = sale(Number(path[2]), Number(path[3]), body?.undo === true, body?.still_here === true)
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body),
    })
  })

  /* A RETIRE PRESS AND ITS TAKE-OFF (`docs/specs/master-set.md`, section 5). Registered only for a case that answers them,
     so every other case still meets the seal for a retirement it did not ask for. */
  if (options.retire !== undefined) {
    const retire = options.retire
    await page.route(/\/inventory\/\d+\/\d+\/retire$/, async (route) => {
      const request = route.request()
      const body = request.postDataJSON() as unknown
      record(request.method(), request.url(), body)
      const path = new URL(request.url()).pathname.split('/')
      const answer = retire(Number(path[2]), Number(path[3]), body)
      await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    })
  }
  if (options.takeOff !== undefined) {
    const takeOff = options.takeOff
    await page.route(/\/inventory\/\d+\/\d+\/take-off$/, async (route) => {
      const request = route.request()
      record(request.method(), request.url(), request.postDataJSON())
      const path = new URL(request.url()).pathname.split('/')
      const answer = await takeOff(Number(path[2]), Number(path[3]))
      await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    })
  }

  /* THE COPY'S OWN MOVE, AND THE TWO PRESSES ON A CARD'S LISTING (D252, identity-follows-sku §8.1). Registered only for a
     case that answers them, so every other case still meets the seal for a write it did not ask for. Each one records the
     write on the wire, so a case can count the store reads that follow it. */
  if (options.move !== undefined) {
    const move = options.move
    await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
      const request = route.request()
      const body = request.postDataJSON() as unknown
      record(request.method(), request.url(), body)
      const path = new URL(request.url()).pathname.split('/')
      const answer = move(Number(path[2]), Number(path[3]), body)
      await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    })
  }
  if (options.correct !== undefined) {
    const correct = options.correct
    await page.route(/\/inventory\/\d+\/\d+\/correct$/, async (route) => {
      const request = route.request()
      const body = request.postDataJSON() as unknown
      record(request.method(), request.url(), body)
      const path = new URL(request.url()).pathname.split('/')
      const answer = correct(Number(path[2]), Number(path[3]), body)
      await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    })
  }
  if (options.confirm !== undefined) {
    const confirm = options.confirm
    await page.route(/\/inventory\/\d+\/\d+\/confirm$/, async (route) => {
      const request = route.request()
      const body = request.postDataJSON() as unknown
      record(request.method(), request.url(), body)
      const path = new URL(request.url()).pathname.split('/')
      const answer = confirm(Number(path[2]), Number(path[3]), body)
      await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    })
  }
  if (options.catalog !== undefined) {
    const catalog = options.catalog
    await page.route(/\/review\/\d+\/\d+\/catalog\?/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(catalog()) })
    })
  }

  await page.route(/\/inventory\/\d+\/\d+\/remove$/, async (route) => {
    const request = route.request()
    record(request.method(), request.url(), request.postDataJSON())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        deleted: '2/3',
        box: 2,
        index: 3,
        photo_deleted: true,
        sidecar_deleted: true,
        review_deleted: false,
        parked_deleted: false,
        cache_deleted: false,
        shifted: 2,
        next_index: 5,
      }),
    })
  })

  await page.route(/\/boxes\/\d+$/, async (route) => {
    const request = route.request()
    record(request.method(), request.url(), null)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        deleted_box: 2,
        cards: 5,
        photos: 5,
        sidecars: 5,
        review_deleted: 0,
        parked_deleted: 0,
        cache_deleted: 0,
        registry_deleted: true,
        directory_removed: true,
        stranded_runs: [],
      }),
    })
  })

  /* D89's two, the free count and the reclaim, registered here for the same prefix reason as
     D34's pair below them. The count answers two reclaimable photographs — the fixture's one
     sold card and one more — so the panel has a number to draw before the press exists. */
  await page.route(/\/boxes\/\d+\/photos$/, async (route) => {
    const request = route.request()
    record(request.method(), request.url(), null)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        reclaimable: { cards: 2, bytes: 3_612_000, indices: [3, 7], cids: ['sold-at-3', 'sold-at-7'] },
        reclaimed: { cards: 0, indices: [] },
        on_hand_photos: 3,
      }),
    })
  })

  await page.route(/\/boxes\/\d+\/photos\/reclaim$/, async (route) => {
    const request = route.request()
    record(request.method(), request.url(), request.postDataJSON())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        reclaimed: 2,
        bytes: 3_612_000,
        keys: ['2/3', '2/7'],
        already_reclaimed: 0,
        left_sold_since: 0,
      }),
    })
  })

  /* D34's two, registered before the `/boxes/<n>` delete stub they share a prefix with. That
     regex is anchored one segment shorter, so neither can be swallowed by it; they are
     separate handlers so the preflight READ and the release WRITE stay distinguishable in
     `wire`, which is what the "does not exist before the plan" case reads. */
  await page.route(/\/boxes\/\d+\/listings$/, async (route) => {
    const request = route.request()
    record(request.method(), request.url(), null)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(PLAN),
    })
  })

  await page.route(/\/boxes\/\d+\/listings\/release$/, async (route) => {
    const request = route.request()
    record(request.method(), request.url(), request.postDataJSON())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        released: 2,
        listings: PLAN.listings,
        skus: ['8937200', '8937370', '8937371'],
        given_up: { staged: 3 },
        still_held: ['8937371'],
        frees_box: false,
        also_in_boxes: [7],
        listings_after: { staged: 3 },
      }),
    })
  })

  /* PUT ONLY — box-level claims apply. D192 put a real GET
   * on this same path (`getInventoryBox`, called on every mount of this screen), and this
   * handler answered EITHER method before that route existed, silently returning the claims
   * shape for a card-map read. `route.fallback()` on a non-PUT request lets it cascade to
   * `shell.ts`'s box-scoped GET stub, registered earlier in the chain. */
  await page.route(/\/inventory\/\d+$/, async (route) => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fallback()
    record(request.method(), request.url(), request.postDataJSON())
    if (options.boxClaims !== undefined) {
      const box = Number(new URL(request.url()).pathname.split('/')[2])
      const answer = options.boxClaims(box)
      await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        eligible: 2,
        applied: 2,
        unchanged: 0,
        skipped_terminal: 2,
        skipped: [{ index: 4, state: 'sold' }],
        sidecars_rewritten: 2,
      }),
    })
  })

  await page.route(/\/search\?/, async (route) => {
    const asked = new URL(route.request().url()).searchParams.get('q') ?? ''
    await options.searchGate
    const fault = options.searchFault
    await route.fulfill({
      status: fault?.status ?? 200,
      contentType: 'application/json',
      body: JSON.stringify(fault === undefined ? store.search(asked) : { error: { code: fault.code, message: fault.message } }),
    })
  })

  await page.route(/\/games$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GAMES) })
  })

  /* THE SIDEBAR'S CARD COUNT, OVER `sealEveryTest`'s DEFAULT OF ZERO. The shared seal answers
     `/status` for every spec in this directory and cannot know how big any one fixture is; a
     module-scope hook has no access to a per-call `store`. This is the documented override —
     registered later, so it wins, the same way every other handler in this file wins over the
     seal — and it is here because the count is drawn in the sidebar BESIDE the walk, and two
     numbers disagreeing on one screen is the class of lie this whole change is about. */
  await page.route(/\/status$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        captures_root: 'captures',
        store: 'inventory/store.sqlite',
        store_exists: true,
        cards: Object.keys(store.cards).length,
        states: {},
        queues: { review: 1, parked: 0 },
        next_index: {},
      }),
    })
  })

  /* THE WALK'S CLAIMS READ, WHICH IS THIS SCREEN'S AND NOT THE SHELL'S. `Inventory.tsx` asks
     `GET /orders` on mount for what the open orders are owed. The shell's own `/status` is
     `sealEveryTest`'s; this one stays here, because it belongs to the screen.

     EMPTY IS THE DEFAULT. D63's ledger is `orders.spec.ts`'s subject; most cases here need
     no card in the walk to carry a claim. */
  await page.route(/\/orders$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ordersBody(options.owed ?? [])) }))

  /* THE BOX ROW IS OVERRIDABLE, and D34's release is why. That control draws only when the
     row reports `listed > 0`, which is a state the default fixture is deliberately not in —
     most boxes never are. A parameter rather than a second `page.route` in the test, because
     Playwright matches handlers in reverse registration order and a test that re-registered
     this one would be relying on that rule to be read correctly by everyone who edits the
     file afterwards. */
  /* `(\?.*)?` SINCE D213: `getBoxes` now sends the game/set/rarity filter as query params
   * (`?game=riftbound&set=`), and a bare `$` anchor stopped matching the moment a filter
   * test asked for anything but the plain unfiltered call every case before this one made.
   * `boxes` (this function's own second parameter) may now be a function of the URL's
   * query string rather than a fixed body — a case answering `?game=` differently from a
   * bare `GET /boxes` passes one; every other case keeps passing a plain object. */
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    if (options.boxesDelayMs) await new Promise((resolve) => setTimeout(resolve, options.boxesDelayMs)) // keep: stubbed answer held options.boxesDelayMs ms on purpose, a latency fixture
    const body =
      typeof boxes === 'function' ? boxes(new URL(route.request().url()).searchParams) : boxes
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })

  await page.route(/\/inventory$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards: store.cards, boxes: {}, listings: store.listings ?? {} }),
    })
  })

  /* D192: `BoxBrowse.tsx` no longer calls the bare
   * `/inventory` above at all — it calls `getInventoryBox(shelf)` for whichever box is on
   * screen, on every mount and every shelf switch. The `/\/inventory\/\d+$/` PUT stub above
   * (box claims) already falls back for a non-PUT method; this is what it falls back TO. */
  await page.route(/\/inventory\/\d+$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    record(route.request().method(), route.request().url(), null)
    const match = /\/inventory\/(\d+)$/.exec(route.request().url())
    const box = match ? Number(match[1]) : NaN
    const delay = options.boxDelay
    if (delay !== undefined && delay.box === box) await new Promise((resolve) => setTimeout(resolve, delay.ms)) // keep: stubbed answer held delay.ms on purpose, a latency fixture
    const cards = Object.fromEntries(
      Object.entries(store.cards).filter(([, c]) => (c as { box: number }).box === box),
    )
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards, listings: options.listings ?? store.listings ?? {} }),
    })
  })

  /* BOTH ADDRESSES, because the app now mints both (D172): `GET /photo/by-card/<cid>` where the
     row carries a name and `GET /photo/<box>/<index>` where it does not. A stub matching only
     the slot would leave the named form unrouted — and `sealEveryTest` refuses an unrouted
     request, so the failure would arrive as a seal rather than as the assertion's own. */
  await page.route(/\/photo\/(by-card\/[0-9a-f]+|\d+\/\d+)/, async (route) => {
    options.onPhoto?.(route.request().url())
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: options.photoBody ?? PHOTO_SVG })
  })

  /* THE RUN PANEL'S ONE READ ON MOUNT, stubbed like everything else and for the reason at the
     top of this file: nothing here may touch the real store. It is only a read — but an
     unstubbed read is a request to whatever is listening on port 8000, which in this repo is
     the owner's actual capture server over their actual 767-card inventory. It also makes the
     suite depend on `make server` being up, which no other test here does. Empty, because the
     run list is `app/tests/run-panel.spec.ts`'s subject and not this file's. */
  await page.route(/\/pipeline\/runs$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"runs": []}' })
  })

  /* THE CARD PANEL'S PRICE READ (2026-08-29), stubbed for the reason every read here is: an
     unstubbed one is a request to whatever is listening on port 8000, which in this repo is the
     owner's real capture server over their real runs.

     KEYED ON THE RUN NAME so one handler covers both answers this row has to draw. `PRICED_RUN`
     gets a table; every other name refuses `pricing_not_written`, which is the real refusal for
     a run made before `pricing.json` existed or never joined — and the one refusal the panel
     tells apart from the rest, because its remedy is a join rather than a look at the server.

     THE DEFAULT FIXTURE NEVER REACHES IT. Every card in `CARDS` carries `run: null`, so the
     panel draws `not joined yet` and issues no request at all; this exists for the cases that
     hand in cards which do carry one. */
  await page.route(/\/pipeline\/runs\/[^/]+\/pricing$/, async (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3] ?? '')
    const answer = name === PRICED_RUN ? priced : options.otherRuns?.[name]
    const refusal = options.pricingRefusal?.() ?? null
    if (refusal !== null) {
      await route.fulfill({ status: refusal.status, contentType: 'application/json', body: JSON.stringify({ error: { code: refusal.code, message: 'Refused by the test.' } }) })
      return
    }
    if (answer === undefined) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'pricing_not_written',
            message: `Run ${name} has no pricing.json — join this run and it will appear.`,
          },
        }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer()) })
  })

  /* THE CARD PANEL'S QUEUE READ, stubbed like everything else and for the reason at the top of
     this file: nothing here may touch the real store. It is only a read, but an unstubbed read is
     a request to whatever is listening on port 8000 — in this repo the owner's actual capture
     server over their actual inventory — and it would make this suite depend on `make server`.

     ONE ENTRY, ON THE CARD THE WALK SELECTS BY DEFAULT, shaped like the one live in the store
     right now: `no_catalog_row` with ZERO candidates, which is D37's black-frame card and the
     case the panel's sentence has to get right. Parked is empty, so a card in neither queue draws
     nothing — asserted by every other case in this file simply passing. */
  await page.route(/\/queues$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        review: [
          {
            position: 'Box 2, Section 1, Card 1',
            box: 2,
            index: 1,
            label: 'Box 2, Section 1, Card 1',
            photo: null,
            read: { name: 'Volcanion', number: '025', printed_total: '132', set_hint: 'ME01' },
            confidence: null,
            reason: 'no_catalog_row',
            candidates: [],
            first_seen: centralDaysAgo(2),
            market: null,
            cleared_by_human: false,
          },
        ],
        parked: [],
      }),
    })
  })

  /* The chip's memory, written before the first paint so the walk renders with it. `null`
     writes nothing, which is the one way to reach the product's own default. */
  const hideSold = options.hideSold === undefined ? false : options.hideSold
  if (hideSold !== null) {
    await page.addInitScript((hide: boolean) => {
      try {
        /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE CHIP'S OWN DEVICE KEY
           before first paint, not introducing one. `banchi.inventory.hide-sold` lives in
           `app/src/deviceMemory.ts` where D27's argument for it is, which is what the rule
           exists to force; the fixture's store carries departed records that forty cases walk
           past, and the product's default would fold them away. `orders.spec.ts:remember` and
           `wide.spec.ts:withRail` are the other calls of this shape. */
        window.localStorage.setItem('banchi.inventory.hide-sold', hide ? 'hide' : 'show')
      } catch {
        /* storage blocked — the default applies */
      }
    }, hideSold)
  }

  await options.beforeGoto?.()
  await page.goto(options.route ?? VIEW_ROUTE)
  await settleFonts(page)
  await expect(page.locator(VIEW)).toBeVisible()
  /* THE SECTION HEADERS AND NOT A CARD ROW, because the walk arrives fully collapsed since
     2026-08-23 and there are no card rows until something asks for them. A header is the
     stronger wait anyway: it proves the inventory read landed AND that the walk grouped it,
     where a row only proves the first. */
  await expect(page.locator(options.settle ?? '.browse-sectfold').first()).toBeVisible()
  return wire
}

/** Open every section of the box being walked.
 *
 *  THE COLLAPSED DEFAULT'S COST, STATED IN A HELPER rather than smuggled into `open`. Exactly
 *  the shape `openBoxOps` above takes and for the same reason: a test that wants card rows says
 *  so, and the fold tests below can still assert the state every other test starts from. */
async function expandAll(page: Page) {
  /* EVERY SHUT FOLD, PRESSED, rather than the one control that says "Expand". That control
     is still there and still does this, but it now reads "Collapse" whenever ANY section is
     open — and one always is on arrival, because the walk opens the section its planted
     selection sits in. Pressing the folds themselves is the same act and does not depend on
     which word the summary is wearing. */
  const shut = page.locator('.browse-sectfold[aria-expanded="false"]')
  // A fold must be drawn before "none shut" can mean "all open" (a reload lands with none yet).
  await expect(page.locator('.browse-sectfold').first()).toBeVisible()
  for (let guard = 0; guard < 40; guard += 1) {
    if ((await shut.count()) === 0) break
    await shut.first().click()
  }
  await expect(page.locator('.browse-sectfold[aria-expanded="false"]')).toHaveCount(0)
  await expect(page.locator('.browse-row').first()).toBeVisible()
}

/** Wait for the box's controls, which live at the bottom of the walk's own column.
 *
 *  THE CLICK IS GONE TOO NOW. This helper pressed a `<summary>` until D33 removed the
 *  disclosure, then went on pressing the `<p>` that replaced it — inert, and left in place
 *  because it was harmless. The `<p>` itself went on 2026-08-25: it read `Layout and controls`
 *  and labelled a sections list that was deleted for duplicating the walk beside it.
 *
 *  What is left is what this helper was always actually for — a sync point, so a test measuring
 *  a control cannot start before the controls have rendered. The name is kept because nothing
 *  opens and nothing ever did; renaming it would touch every call site to say the same thing. */
async function openBoxOps(page: Page) {
  /* AND THE CLICK IS BACK, because the controls moved. Everything that acts on the BOX rather
     than on a card — rename, seal, the claim editor, the three deletes, the release and the
     reclaim — lives in a Manage sheet now, opened from the box's own header. The sheet is a
     modal over the walk, so this is both the way in and the sync point the helper always was.
     Idempotent: a test that has already opened it may call this again. */
  const rename = page.getByRole('button', { name: 'Rename' })
  const manage = page.getByRole('button', { name: 'Manage' })
  /* Wait for the state that decides: the sheet is already open, or its opener has drawn. */
  await expect(rename.or(manage).first()).toBeVisible()
  if (!(await rename.isVisible())) await manage.click()
  await expect(page.getByRole('button', { name: 'Rename' })).toBeVisible()
}

/** Open the selected card's own actions.
 *
 *  THE CARD'S OPERATIONS ARE BEHIND ONE CONTROL NOW — `Card actions`, a menu beside the card —
 *  where they used to be buttons on the panel. What each one does is unchanged, and the cases
 *  below still assert every one of them; this is the press that reaches them. Idempotent, so a
 *  case may ask for the menu twice. */
async function openCardOps(page: Page) {
  const correct = page.getByRole('menuitem', { name: 'Correct' })
  const actions = page.getByRole('button', { name: 'Actions' })
  /* Wait for the state that decides: the menu is already open, or its opener has drawn. */
  await expect(correct.or(actions).first()).toBeVisible()
  if (!(await correct.isVisible())) await actions.click()
  await expect(page.getByRole('menuitem', { name: 'Correct' })).toBeVisible()
}

/** Shut the Manage sheet again. It is modal over the walk, so anything a case does to the walk
 *  — ticking rows, stepping the selection — has to happen with it shut. */
async function closeBoxOps(page: Page) {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Rename' })).toHaveCount(0)
}

/** One figure from the box's census, by the label above it. */
function censusValue(page: Page, label: string) {
  return page.locator('.bn-set-census-cell', { hasText: label }).locator('dd')
}

// ------------------------------------------------------- one screen, not two modes (D31)

/* NOTHING HERE MAY REACH THE CAPTURE SERVER, AND THIS FILE PAID FOR THE RULE. Six cases below
   spent thirty seconds each on a detached switch, and two more failed as bare pixel counts,
   because the shell's `/status` went to whatever answers this checkout's capture port — the
   owner's real server in the main tree, nothing at all in a worktree, where the shell then drew
   its 44px offline banner above every measurement. Fixed by hand on 2026-09-05 and folded into
   the shared mechanism here, so there is one spelling of it rather than two.
   `app/tests/shell.ts` carries the argument, including the two invariants this call replaces:
   it asserts the banner is absent and that no route boundary is showing its crash page. */
sealEveryTest()

/** The reads the screen fires with no shelf resolved, over a `GET /boxes` the case answers itself. */
async function openBare(page: Page, boxes: (route: Route) => Promise<void>, at: { route: string; view: string } = { route: VIEW_ROUTE, view: VIEW }) {
  await page.route(/\/graveyard(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ departed: [] }) }),
  )
  await page.route(/\/boxes(\?.*)?$/, boxes)
  await page.route(/\/queues$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ review: [], parked: [] }),
    }),
  )
  await page.route(/\/orders$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ summary: 'no orders', orders: [], resolution: { orders: [], counts: {} } }),
    }),
  )
  await page.goto(at.route)
  await settleFonts(page)
  await expect(page.locator(at.view)).toBeVisible()
}

/* THE ZERO-BOX STORE NEVER LEAVES "Reading the inventory…" (D192, this item). `shelf` is set
 * only by the effect that runs once `shelves.length > 0`; a store with no boxes at all makes
 * `shelves` empty forever, so that effect returns on its first line, `shelf` stays `null`, the
 * box-scoped rows fetch (gated on a numeric shelf) never fires, `rows` stays `null`, and
 * `failure` is never set either — a fresh store has nothing to refuse. The lede branches only
 * on `rows`/`failure`, so it drew the loading sentence forever. The fix reads `boxesAnswered`
 * (the one signal that lands regardless of `shelves`) together with an empty box registry and
 * swaps the loading branch for a real empty state.
 *
 * NOT `open()`: that helper's own postcondition waits for `.browse-sectfold`, which a
 * zero-box store never renders — waiting for it here would just re-time-out inside the
 * helper instead of inside the assertion. This registers the same handful of GET routes the
 * screen fires with no shelf resolved — `/boxes`, `/queues`, `/orders`, `/graveyard` — and nothing else,
 * so an unstubbed read the fix accidentally starts would fail loudly through `sealCapture`. */
test('a zero-box store renders "No boxes yet" instead of loading forever', async ({ page }) => {
  await openBare(page, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [] }) }),
  )

  await expect(page.locator('.bn-empty-title', { hasText: 'No boxes yet' })).toBeVisible({
    timeout: 4000,
  })
  await expect(page.getByText('Reading the inventory')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Capture a card' })).toBeVisible()

  /* ONE STATEMENT PER FACT: the header's own lede is silent here, so "No boxes yet" is said
     once, by the empty state's title, and not twice. */
  await expect(page.locator('.bn-lede')).toHaveCount(0)

  /* The loading skeleton is gone too — a stray `.browse-body-loading` here would mean the new
     branch is drawn ALONGSIDE the old one rather than instead of it. */
  await expect(page.locator('.browse-body-loading')).toHaveCount(0)
})

/* A FULL DISK AND A DAMAGED STORE SAY WHAT TO DO, so their sentence is drawn as plain text. Any other failure keeps the
 * server's words behind "What the server said" (D196). `plain` is the count of visible copies of the sentence. */
const BOX_READ_FAULTS = [
  { code: 'store_unavailable', status: 500, message: 'The store did not answer.', plain: 0 },
  { code: 'disk_full', status: 507, message: "The Mac's disk is full. Free some space, then check what was saved and try again.", plain: 1 },
  { code: 'store_damaged', status: 500, message: "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup.", plain: 1 },
]

for (const [face, at] of [
  ['the walk', { route: VIEW_ROUTE, view: VIEW }],
  ['the map', { route: `${VIEW_ROUTE}?view=shelf`, view: '.bn-view' }],
] as const) {
  for (const fault of BOX_READ_FAULTS) {
    test(`a failed first read of the boxes says so with Try again, and never says there are no boxes: ${face}, ${fault.code}`, async ({ page }) => {
      /* A flag and not "the first call": a read can run twice on mount. */
      let down = true
      let reads = 0
      await openBare(page, (route) => {
        reads += 1
        return route.fulfill(
          down
            ? { status: fault.status, contentType: 'application/json', body: JSON.stringify({ error: { code: fault.code, message: fault.message } }) }
            : { status: 200, contentType: 'application/json', body: JSON.stringify({ boxes: [] }) },
        )
      }, at)
      /* Either end state, so the checks below never pass on a screen still loading. */
      await expect(page.locator('.bn-empty-title, .bn-notice').first()).toBeVisible()

      await expect(page.getByText('No boxes yet'), 'a failed read says there are no boxes').toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Capture a card' }), 'a failed read offers the empty-store button').toHaveCount(0)
      const notice = page.locator('.bn-notice').filter({ has: page.getByRole('button', { name: /^try again$/i }) })
      await expect(notice, 'no failure notice with Try Again').toHaveCount(1)
      await expect(notice).toContainText(/box/i)
      await expect(notice.getByText(fault.message).filter({ visible: true }), 'what stands as plain text outside "What the server said"').toHaveCount(fault.plain)

      down = false
      const before = reads
      await notice.getByRole('button', { name: /^try again$/i }).click()
      await expect.poll(() => reads, { message: 'Try Again read nothing' }).toBeGreaterThan(before)
      if (face === 'the walk') await expect(page.locator('.bn-empty-title', { hasText: 'No boxes yet' })).toBeVisible()
      await expect(notice).toHaveCount(0)
    })
  }
}

/* A SERVER THAT STOPS AND COMES BACK, as at every restart. The screen's reads that got no answer are made again when
 * it answers, with no press. `stopped` names what gets no answer, the status poll with it, so the server is gone and
 * not only one request. */
async function openOverAStop(page: Page, stopped: readonly RegExp[], boxes: unknown = BOXES) {
  const server = { up: false, asked: [] as string[] }
  await open(page, boxes, STORE, () => PRICING, SALE, {
    settle: '.bn-notice',
    beforeGoto: async () => {
      for (const path of [/\/status$/, ...stopped]) {
        await page.route(path, (route) => {
          server.asked.push(new URL(route.request().url()).pathname)
          return server.up ? route.fallback() : route.abort()
        })
      }
    },
  })
  return server
}

const EVERY_READ = [/\/boxes(\?.*)?$/, /\/inventory\/\d+$/, /\/orders$/, /\/graveyard(\?.*)?$/]

/** The shell's own poll, which the window's focus asks for at once. */
async function serverReturns(page: Page, server: { up: boolean }) {
  await expect(page.locator('.bn-banner'), 'the server is stopped and the shell does not say so').toBeVisible()
  server.up = true
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.bn-banner')).toHaveCount(0)
}

for (const [when, stopped] of [
  ['before the first read', EVERY_READ],
  ['after the boxes landed and before the cards did', [/\/inventory\/\d+$/]],
] as const) {
  test(`a server stopped ${when} is read again when it is back, and the walk fills`, async ({ page }) => {
    const server = await openOverAStop(page, stopped)
    const again = page.locator('.bn-notice').getByRole('button', { name: /^try again$/i })
    await expect(again.first(), 'the failed state offers no Try Again').toBeVisible()
    await expect(page.getByText(/No boxes yet|No cards captured yet/), 'a failed read is drawn as an empty store').toHaveCount(0)

    await serverReturns(page, server)
    await expect(page.locator('.browse-sectfold').first(), 'the server is back and Inventory did not read again').toBeVisible()
    await expect(again, 'the server is back and a failure is still drawn').toHaveCount(0)
  })
}

test('a server that comes back to an empty store says there are no boxes', async ({ page }) => {
  const server = await openOverAStop(page, EVERY_READ, { boxes: [] })
  await expect(page.getByText('No boxes yet'), 'a failed read is drawn as an empty store').toHaveCount(0)
  await serverReturns(page, server)
  await expect(page.locator('.bn-empty-title', { hasText: 'No boxes yet' }), 'the server is back and Inventory did not read again').toBeVisible()
  await expect(page.locator('.bn-notice')).toHaveCount(0)
})

for (const [what, path] of [
  ['open orders', '/orders'],
  ['records from deleted boxes', '/graveyard'],
] as const) {
  test(`a server that comes back is asked again for the ${what}`, async ({ page }) => {
    const server = await openOverAStop(page, EVERY_READ)
    const asks = () => server.asked.filter((one) => one === path).length
    await expect.poll(asks).toBeGreaterThan(0)
    await expect(page.locator('.bn-banner')).toBeVisible()
    const before = asks()
    await serverReturns(page, server)
    await expect.poll(asks, { message: `the server is back and the ${what} were not read again` }).toBeGreaterThan(before)
  })
}

/* THE ORDINARY CASE, GUARDED BESIDE IT. `BOXES` (the fixture every other test in this file
 * shares) holds exactly one box, so this is the regression the fix above must not cause: a
 * store that DOES have a box still auto-selects it and walks straight past the empty state. */
test('a one-box store still auto-selects its first shelf, not the empty state', async ({ page }) => {
  await open(page)

  await expect(page.getByText('No boxes yet')).toHaveCount(0)
  await expect(page.locator('.browse-boxes')).toBeVisible()
  await expect(page.locator('.browse-list')).toBeVisible()
})

test('the walk is the screen — there is no mode switch to be on the wrong side of', async ({
  page,
}) => {
  await open(page)

  /* The owner's correction, asserted rather than remembered: "i imagined moreso in this merge
     that these wouldn't be two tabs, instead it's basically find a card in a box-based system
     if anything". The switch is gone and the box spine is what is left. */
  await expect(page.locator('.inventory-modes')).toHaveCount(0)
  // The spine is `.browse-boxes` since the rebuild — one cell per box, still the only way the
  // screen offers of choosing which box is being walked.
  await expect(page.locator('.browse-boxes')).toBeVisible()
  await expect(page.locator('.browse-list')).toBeVisible()
  await expect(page.locator('.search-field-input')).toHaveCount(1)
})

test('selecting a card shows every copy of it, each with both doors out of inventory', async ({
  page,
}) => {
  await open(page)

  // Card 1 is selected on arrival — the walk plants the selection on its first row.
  await expect(page.locator('.card-locations-owner')).toBeVisible()
  const rows = page.locator('.card-locations-owner .card-locations-row')
  await expect(rows).toHaveCount(2)

  /* D7's map: both copies of the SKU, each at its own position, and the one the walk is
     pointing at marked so a group of identical copies can still say which is which. */
  await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true')
  await expect(rows.nth(1)).not.toHaveAttribute('aria-current', 'true')
  await expect(rows.nth(0).getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect(rows.nth(0).getByRole('button', { name: 'Retire' })).toBeVisible()

  /* THE CEILING IS WHAT D7 PERMITS HERE, NOT THE BARE CAP. Two copies on hand against a cap of
     4, so `min(cap, on hand)` is 2 — and this asserted `of 4` until 2026-08-25, which is the
     string the owner caught on a card they had exactly one of: `listed 0 of 4` claims three
     copies of headroom the shelf does not hold. Still off the wire (`SearchGroup.listable`),
     which is what settles this screen's refusal to do the arithmetic in TypeScript.

     THE FIGURE IS DRAWN AS HEADROOM NOW, and the assertion keeps its whole bite: one live
     against a ceiling of two leaves room for ONE, where a screen reading the bare cap of 4
     would offer room for three. */
  /* THE BAND DRAWS IT NOW (card-detail spec): the Live figure, and the ceiling as a meter whose
     spoken form is `1 live, cap 2` — one live against a ceiling of two. */
  await expect(page.locator('.browse-hero-fig').nth(1).locator('.browse-hero-fig-value')).toHaveText('1')
  await expect(page.locator('.browse-hero-fig .bn-meter')).toHaveAttribute('aria-label', '1 live, cap 2')

  /* AND THE CARD'S NAME IS DRAWN ONCE ON THIS SCREEN. This header carried an `<h3>` with the same
     name the band's first fact row prints a few hundred pixels above — invisible while the two
     were 378px and a console apart, and plainly two renderings of one fact once the copies moved
     up under the band. It cost 54px of an 84px header, which is most of a copy row.

     The Fulfiller's skin is a different branch and keeps its own name at 32px; nothing in
     `fulfillment.spec.ts` reaches this selector, which is scoped to `.card-locations-owner`. */
  await expect(page.locator('.card-locations-owner .card-locations-name')).toHaveCount(0)
})

test('the Wanted pill links to the order that named this copy, not the hub\'s default view', async ({
  page,
}) => {
  /* The pill used to be a bare `href="#/orders"` — always the hub's default landing, never the
     order that actually claimed this copy. `Orders.tsx`'s own `groupForOrderKey` reads
     `?order=<order_key>` (the `source:number` composite, `ResolvedLine.order_key` — never the
     bare buyer-facing number `ResolvedLine.order`, which is a different string) and resolves it
     to whichever buyer group holds it; this is the read half of that link's other end. */
  await open(page, BOXES, STORE, () => PRICING, SALE, { owed: owedByTwo('8937370') })

  await expect(page.locator('.card-locations-owner')).toBeVisible()
  await expect(page.locator('.card-locations-owner .card-locations-claim'), 'an owed copy draws no Wanted mark').toHaveCount(2)
  const pill = page.locator('.card-locations-owner .card-locations-claim').first()
  await expect(pill, 'the mark does not link to the oldest order').toHaveAttribute('href', '#/orders?order=tcgplayer%3A90201')
  await expect(pill, 'the mark does not name the buyer of the oldest order').toContainText('Older Buyer')
  await expect(pill.locator('.wanted-more'), 'the mark does not count the second buyer').toHaveText('+1')
  await expect(pill, 'the title does not name every buyer').toHaveAttribute('title', `${TWO_BUYERS_SAID} You can still sell it here.`)
  await expect(page.locator('.bn-notice', { hasText: /order/i }), 'a good orders read says it failed').toHaveCount(0)
})

test('the Wanted pill names a live order before an older one that shipped and is still open', async ({ page }) => {
  const [newer, older] = owedByTwo('8937370')
  await open(page, BOXES, STORE, () => PRICING, SALE, { owed: [newer!, { ...older!, status: 'Shipped - In Transit' }] })

  const pill = page.locator('.card-locations-owner .card-locations-claim').first()
  await expect(pill.locator('.wanted-more'), 'control: both orders want the card').toHaveText('+1')
  await expect.soft(pill, 'the mark does not link to the live order').toHaveAttribute('href', '#/orders?order=tcgplayer%3A90202')
  await expect.soft(pill, 'the mark does not name the buyer of the live order').toContainText('Newer Buyer')
})

test('a walk row for an owed card names who waits', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, { owed: owedByTwo('8937370') })
  await expandAll(page)

  const mark = page.locator('.browse-row-wanted').first()
  await expect(mark, 'the walk row of an owed card does not name the buyer of the oldest order').toContainText('Wanted by Older Buyer')
  await expect(mark.locator('.wanted-more'), 'the row mark does not count the second buyer').toHaveText('+1')
  await expect(mark, 'the title of the row mark does not name every buyer').toHaveAttribute('title', TWO_BUYERS_SAID)

  /* The buyer's name is drawn in the wide rail. Under 1280 the mark draws the cart and the count, and the card name stays whole. */
  const drawnName = async () => (await mark.locator(':scope > span:not(.bn-sr, .wanted-more)').boundingBox())?.width ?? 0
  expect(await drawnName(), 'the wide rail draws no buyer name').toBeGreaterThan(20)
  await setViewport(page, { width: 820, height: 900 })
  await expect(mark, 'the walk row mark is not on screen at 820').toBeVisible()
  expect(await drawnName(), 'the walk row at 820 still draws the buyer name').toBeLessThanOrEqual(1)
  const cardName = page.locator('.browse-rowline', { has: page.locator('.browse-row-wanted') }).first().locator('.browse-row-name')
  expect(await cardName.evaluate((el) => el.scrollWidth - el.clientWidth), 'the mark cuts the card name at 820').toBeLessThanOrEqual(0)
})

/** A code card as the server sends one: its game has no place (`pipeline/games.py`, `located: false`), so a copy that
 *  left the box says so by its state alone. */
function codeCard(index: number, state: string): ReturnType<typeof card> {
  const held = card({ index, state, name: 'Booster Code', sku: 'CODE-1', section: 1, sectionStart: 1, sectionEnd: 3, game: 'pokemon_code' })
  const place = {
    located: false, label: null, box: 2, index, slot: null, section: null, card: null, box_name: null, section_name: null,
    section_start: null, section_end: null, box_total: 0, fraction: null, neighbors: null, section_gaps: null,
    game: 'pokemon_code', game_display: 'Pokémon code cards',
  }
  /* A pooled row carries the block and none of the flat keys (`_decorate_card`). */
  return { ...held, label: undefined, section: undefined, card: undefined, place: place as unknown as typeof held.place } as unknown as typeof held
}

test('a walk row for a code card that left the box wears no Wanted mark', async ({ page }) => {
  const cards: Cards = { ...CARDS, '2/6': codeCard(6, 'identified'), '2/7': codeCard(7, 'sold'), '2/8': codeCard(8, 'retired'), '2/9': codeCard(9, 'moved') }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE, {
    owed: [{ number: '90201', lines: [{ sku: 'CODE-1', outstanding: 1 }] }],
  })
  await setViewport(page, { width: 1440, height: 900 })
  await page.locator('.browse-boxcell', { hasText: 'Pooled' }).click()
  await expandAll(page)
  const rows = page.locator('.browse-rowline')
  await expect(rows, 'the fixture draws no four code cards').toHaveCount(4)
  await expect(rows.nth(0).locator('.browse-row-wanted'), 'the code card still in the box wears no mark').toHaveCount(1)
  for (const [at, state] of [[1, 'sold'], [2, 'retired'], [3, 'moved']] as const) {
    await expect(rows.nth(at).locator('.browse-row-wanted'), `a ${state} code card says Wanted`).toHaveCount(0)
  }
})

/* A card whose place cannot be read comes with no label and no place block (`server/capture_server.py`'s
 * `_decorate_card`). The walk row says so as the sheets do, and never types its store key. */
test('a walk row of a card with no readable place says place unknown', async ({ page }) => {
  const lost = { ...CARDS['2/1']!, label: undefined, section: undefined, card: undefined, place: undefined }
  const cards: Cards = { ...CARDS, '2/1': lost as unknown as Cards[string] }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await expandAll(page)
  const slot = page.locator('.browse-rowline', { hasText: 'Thievul' }).locator('.browse-row-slot')
  await expect(slot.filter({ hasText: /^#/ }), 'control: the card that has its place says its number').toHaveCount(1)
  const unread = slot.filter({ hasNotText: /^#/ })
  await expect(unread, 'the row of the unread card does not say place unknown').toHaveText(/place unknown/i)
  await expect(unread, 'the row calls it "no label" and types the store key').not.toHaveText(/no label|2\/1/i)
})

/* A pooled card has no place, so the head of its sheet says pooled and the key that tells it from the other copies. */
test('the Claims sheet of a pooled card heads it pooled with its key, never place unknown', async ({ page }) => {
  const cards: Cards = { ...CARDS, '2/6': codeCard(6, 'identified') }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await page.locator('.browse-boxcell', { hasText: 'Pooled' }).click()
  await expandAll(page)
  await page.locator('.browse-row').first().click()
  await page.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Correct', exact: true }).click()
  const head = page.locator('.browse-claims-sheet .bn-eyebrow')
  await expect(head, 'the sheet of a pooled card does not say pooled and its key').toHaveText(/pooled, 2\/6/)
  await expect(head).not.toHaveText(/place unknown/i)
})

for (const [what, owed] of [
  ['a canceled order', [{ number: '90201', open: false, lines: [{ sku: '8937370', outstanding: 1 }] }]],
  ['a line that needs nothing more', [{ number: '90201', lines: [{ sku: '8937370', outstanding: 0 }, { sku: '8937300', outstanding: 1 }] }]],
  ['a line stood down', [{ number: '90201', lines: [{ sku: '8937370', outstanding: 1, stoodDown: true }, { sku: '8937300', outstanding: 1 }] }]],
  ['an order for another card', [{ number: '90201', lines: [{ sku: '8937300', outstanding: 1 }] }]],
] as const) {
  test(`no Wanted mark for ${what}`, async ({ page }) => {
    const read = page.waitForResponse(/\/orders$/)
    await open(page, BOXES, STORE, () => PRICING, SALE, { owed })
    await read
    await expect(page.locator('.card-locations-owner .card-locations-row')).toHaveCount(2)
    await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
    await expect(page.locator('.card-locations-owner .card-locations-claim')).toHaveCount(0)
  })
}

test('a failed orders read says so with Try Again, and the press brings the Wanted mark back', async ({ page }) => {
  await open(page)
  let down = true
  await page.route(/\/orders$/, (route) =>
    route.fulfill(
      down
        ? { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }
        : { status: 200, contentType: 'application/json', body: JSON.stringify(ordersBody(OWES_BOTH)) },
    ),
  )
  const read = page.waitForResponse(/\/orders$/)
  await page.reload()
  await read
  await expect(page.locator('.card-locations-owner .card-locations-row')).toHaveCount(2)

  const again = page.getByRole('button', { name: /^try again$/i })
  await expect(again, 'a failed orders read says nothing and offers no Try Again').toHaveCount(1)
  await expect(page.locator('.bn-notice').filter({ has: again })).toContainText(/order/i)

  down = false
  await again.click()
  await expect(page.locator('.card-locations-owner .card-locations-claim')).toHaveCount(2)
  await expect(again).toHaveCount(0)
})

/* THE ORDERS NOTICE STANDS ON A COPY ROW, AND A FULL DISK OR A DAMAGED STORE SAYS THERE WHAT TO DO. It has no fold to
   open, so words that are cut are lost. The plain failure is the control. */
for (const width of [1440, 820]) {
  for (const [code, status, message, words] of [
    ['store_unavailable', 503, 'The store did not answer.', 'Could not read your orders.'],
    ['disk_full', 507, "The Mac's disk is full. Free some space, then check what was saved and try again.", 'Free some space, then check what was saved and try again.'],
    ['store_damaged', 500, "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup.", 'restore the store from a backup'],
  ] as const) {
    test(`an orders read that failed as ${code} can be read whole on the copy row at ${width}`, async ({ page }) => {
      await open(page)
      await page.route(/\/orders$/, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) }))
      await setViewport(page, { width, height: 900 })
      await page.reload()
      const copies = page.locator('.card-locations-owner')
      await expect(copies.getByRole('button', { name: /^try again$/i }), 'the failed orders read offers no Try Again').toHaveCount(1)
      await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
      await settleMotion(page)
      expect(await unreadableWords(copies, words), 'the words that say what happened or what to do cannot be read').toBe('')
    })
  }
}

test('a copy sold here since the reading is drawn beside it, and headroom follows', async ({
  page,
}) => {
  /* D115. `listed.live` is the export's READING and `sold_here` is what has sold here since it,
     so the figure a screen draws is the difference — the one that has to agree with the shelf
     the operator is standing at (D7's ordering, which D115 kept by deriving rather than by
     editing the reading).
     THE SISTER CASE IS THE ONE ABOVE, byte-identical with the counter at zero, which is what
     says this change is invisible on the 440 rows of the owner's store that have nothing
     pending and legible on the three that do. */
  const store: Store = {
    cards: STORE.cards,
    search: (query) => {
      const answer = searchAnswer(query, STORE.cards) as {
        groups: { sku: string; sold_here: number }[]
      }
      for (const group of answer.groups) {
        if (group.sku === '8937370') group.sold_here = 1
      }
      return answer as never
    },
  }
  await open(page, BOXES, store)
  // Card 1 is selected on arrival — the walk plants the selection on its first row, and that
  // is SKU 8937370, the row the sister case above asserts at zero sold.
  await expect(page.locator('.card-locations-owner')).toBeVisible()

  await expect(page.locator('.browse-hero-fig').nth(1).locator('.browse-hero-fig-value')).toHaveText('0')
  await expect(page.locator('.browse-hero-fig').nth(1)).toHaveAttribute('title', '1 when read, 1 sold here since.')
  /* AND HEADROOM MOVES WITH IT. Computing off the raw reading would say `Room for 1 more live`
     here and refuse a relist the shelf can support — the one-line bug the change would
     otherwise have left behind. */
  await expect(page.locator('.browse-hero-fig .bn-meter')).toHaveAttribute('aria-label', '0 live, cap 2')
})

test('a card with no name and no SKU still offers both doors', async ({ page }) => {
  await open(page)

  // Card 2 — captured, never identified. `GET /search` cannot reach it, so the screen SYNTHESISES
  // a one-copy group rather than drawing a second kind of panel (D119); one copy and its two
  // controls, in the row shape every other copy on this screen draws.
  await expandAll(page)
  await page.locator('.browse-row', { hasText: /Not Identified Yet/ }).first().click()
  /* The list is drawn, and the screen still says why there is only one row in it. */
  await expect(page.locator('.inventory-lone')).toBeVisible()
  await expect(page.locator('.card-locations-owner')).toHaveCount(1)

  /* AND BOTH DOORS ARE STILL OFFERED — from the row itself, which is where this screen puts the
     copy it is standing on. A card the search cannot group is still one copy at one position,
     and the whole of this case is that it may still be sold and still be retired. */
  const doors = page.locator('.card-locations-row.is-current .card-locations-action')
  await expect(doors.getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect(doors.getByRole('button', { name: 'Retire' })).toBeVisible()

  /* THE ACTION ROW'S EDGES: Mark sold on the row's left content edge, the icons on the right one. */
  const edges = await page.locator('.card-locations-row.is-current').evaluate((row) => {
    const cs = getComputedStyle(row)
    const r = row.getBoundingClientRect()
    const left = r.left + parseFloat(cs.paddingLeft)
    const right = r.right - parseFloat(cs.paddingRight)
    const sell = row.querySelector('.card-locations-sell')!.getBoundingClientRect().left
    const icons = [...row.querySelectorAll('.card-locations-action .bn-icon-btn')]
    return { dLeft: sell - left, dRight: right - icons[icons.length - 1]!.getBoundingClientRect().right }
  })
  expect(Math.abs(edges.dLeft)).toBeLessThanOrEqual(1)
  expect(Math.abs(edges.dRight)).toBeLessThanOrEqual(1)
})

test('a card with no name and no SKU is a one-copy list, not a special case', async ({ page }) => {
  /* THE BRANCH THAT USED TO BE A SECOND PANEL (D119). `GET /search` cannot reach a card with no
   * SKU and no name — it refuses an empty query, and such a card has none — so this screen builds
   * the one-copy group the server's own loose branch would have returned, and draws it through
   * the same component every identified card uses. */
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row', { hasText: /Not Identified Yet/ }).first().click()

  const rows = page.locator('.card-locations-row')
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveClass(/is-current/)

  /* No SKU, said as a sentence in the meta line — and the listing figures are NOT drawn at all,
     because `emit` has written no listing record and every one of them would be a structural
     zero under a `Room for 1 more live` nothing can keep. */
  await expect(page.locator('.browse-details')).toContainText('no SKU yet')
  await expect(page.locator('.card-locations-live')).toHaveCount(0)
  await expect(page.locator('.card-locations-counts')).toHaveCount(0)

  /* AND NO WALK-TO ON IT (D45): the lone copy IS the copy the walk is standing on, so there is
     nowhere to be sent — the branch threads no `onGoTo` at all, which makes a walk-to structurally
     impossible rather than merely absent.
     ASSERTED NOWHERE, AND THAT IS THE HONEST ANSWER RATHER THAN A LINE THAT CANNOT GO RED. A
     `toHaveCount(0)` here was written first and then mutation-tested: threading `onGoTo` onto this
     branch left it GREEN, because `OwnerRows` suppresses the walk-to on the current row anyway and
     the lone copy is always the current one. D45's real claim — the current row offers no walk-to
     while the others do — needs a group with more than one copy in it, and it is asserted where
     such a group exists: `a copy in another box is reached by pressing its position, and the walk goes there` below. */
})

/* A SEARCH THAT FAILED SAYS SO ITSELF, whatever failed it, so the warning below is never drawn beside it. */
for (const fault of [
  { code: 'server_error', status: 500, message: 'Something went wrong inside the server.', plain: 0 },
  BOX_READ_FAULTS[1]!,
  BOX_READ_FAULTS[2]!,
]) {
  test(`a card search that fails says why, and never that the search left the card out: ${fault.code}`, async ({ page }) => {
    await open(page, BOXES, STORE, () => PRICING, SALE, { searchFault: fault })

    const notice = page.locator('.bn-notice', { hasText: fault.message })
    await expect(notice, 'the failed search says nothing').toBeVisible()
    await expect(notice.getByText(fault.message).filter({ visible: true }), 'what stands as plain text on the failed search').toHaveCount(fault.plain)
    await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
    await expect(
      page.locator('.bn-notice', { hasText: 'did not return' }),
      `the did-not-return warning beside a ${fault.code} search`,
    ).toHaveCount(0)
  })
}

test('a search that never returns this card gives a sentence, not an endless loader (B1)', async ({
  page,
}) => {
  /* `GET /search` can settle without ever finding this row's group — a card the store cannot
   * confirm any more, or (the review's own case) one FTS never indexed. `CopiesPanel` used to
   * spin forever on that answer: `group === null && (loading || !settled)` stays true once
   * `results` holds an answer for a DIFFERENT query than the one just asked, because `settled`
   * never catches up. `aria-busy="true"` then never clears, which is what stopped three whole
   * route sweeps at `#/inventory` (machine-words, text-shape, money-face). */
  // The query comes back empty every time — `settled` (`results.query === handle`) never
  // catches up, which is the exact shape the shared route-sweep fixture produces
  // (`app/tests/shell.ts`'s generic `/search` stub echoes `query: ''` regardless of `q`).
  const store: Store = { cards: STORE.cards, search: () => ({ query: '', groups: [] }) }
  await open(page, BOXES, store)

  // Card 1 is selected on arrival (SKU 8937370) — a named, SKUed card, so `CopiesPanel` takes
  // the search branch rather than the no-SKU lone-copy branch `D119` already covers.
  const panel = page.locator('.inventory-copies')
  await expect(panel).toBeVisible()

  // The answer lands (the warning, in the figures' cell on the card), then the busy marks must be gone.
  await expect(page.locator('.browse-card .bn-notice-warn', { hasText: 'did not return' })).toContainText("did not return this card's own row")
  await expect(
    panel.locator('[aria-busy="true"]'),
    'the panel is still marked busy once the search has answered',
  ).toHaveCount(0)
  await expect(panel.locator('.inventory-looking')).toHaveCount(0)
})

test('B2 — a sold card reached by a deep link stays drawn for the rest of this box load', async ({
  page,
}) => {
  /* FLT-22, "nothing jumps": land on an ALREADY-SOLD card by its `&card=<cid>` link (the way
   * Review's place pill links here) while Hide sold is on. `enteredLive`'s own snapshot keeps
   * only what was LIVE at this box's own fetch, so a row that arrived sold never entered it —
   * it stayed drawn only because `row.key === selected`, and the moment the walk steps off it
   * (D313's OTHER exception) it has nothing left to stand on and folds, moving every row below
   * it up under the very click that was meant to land on one of them. */
  const live = (index: number, at: number) =>
    card({ index, at, state: 'identified', name: 'Bashful Bloom', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 6 })
  const cards: Cards = {
    '2/1': live(1, 1),
    '2/2': card({ index: 2, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 6, cid: 'eiscue-cid' }),
    '2/3': live(3, 2),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, BOXES, store, () => PRICING, SALE, { hideSold: true, route: '/#/inventory?box=2&card=eiscue-cid' })
  await expandAll(page)

  const soldRow = page.locator('.browse-row', { hasText: 'Eiscue' })
  await expect(soldRow, 'the deep link did not land on the sold card').toHaveCount(1)
  await expect(soldRow).toHaveAttribute('aria-current', 'true')

  /* WHICH ROWS ARE DRAWN, IN ORDER — not their pixels, which the deep link's own arrival scroll
     moves on its own and would make this measure that scroll rather than the fold. `evaluateAll`
     rather than `allTextContents` so this reads the DOM the click just committed to, not a
     retried snapshot. */
  const order = () =>
    page.locator('.browse-row').evaluateAll((rows) => rows.map((row) => row.textContent?.replace(/\s+/g, ' ').trim().slice(0, 24)))
  const before = await order()

  // Step off the sold row onto a live one.
  await page.locator('.browse-row', { hasText: 'Bashful Bloom' }).first().click()

  await expect(soldRow, 'the row the walk arrived on folded the moment it left it (nothing jumps)').toHaveCount(1)
  expect(await order(), 'a row appeared, vanished or reordered when the walk stepped off the sold one').toEqual(before)
})

// -------------------------------------------- the sale is one press, and the row is the way back

/* D57. `Mark sold` opened a photo-confirm panel and wrote nothing; the owner ruled the photograph
 * redundant against the card band two inches away — "for my side i literally have the inventory
 * image in front of me already, it was redundant" — so the press IS the sale and the slot becomes
 * `Undo` for the window.
 *
 * NOTHING IN THIS FILE PRESSED `Mark sold` BEFORE TODAY. The two cases above assert the button is
 * visible and stop there, so the panel, the receipt, the undo window, `canUndo` and the
 * `already_sold` path on this screen were all unasserted — which is exactly the condition that
 * lets a control change what it does to a real card with every check still green. That is the
 * hole these close, and it is why `open()` had no `/sold` route to stub until now.
 *
 * WHAT IS DELIBERATELY NOT ASSERTED HERE: that the undo lasts twenty seconds. docs/DESIGN.md's
 * ">= 10s" is a row of the FULFILMENT constraints table and binds that view, where
 * `fulfillment.spec.ts` pays ten seconds of real wall time for it once. This screen is the
 * owner's and the floor does not reach it, so the property worth spending time on is the one
 * below: which control survives the rows being replaced. */

/** A mutable copy of the five-card fixture. `searchAnswer` reads whatever it is handed, so
 *  flipping a card to `sold` here is what makes the RE-READ after a write answer the way the
 *  server would — without it the row would be resting on the optimistic overlay alone and a test
 *  could pass against a stub that contradicts the wire.
 *
 *  WHEN TO MOVE THE STORE, WHICH IS THE PART THAT BITES. These three movers are safe to call
 *  before a press and inside a sale stub, and are a race when called on the line AFTER one —
 *  `movesOnSale` above carries the mechanism and the measurement. Whether a given case loses
 *  that race depends on what it asserts, and the two halves are worth telling apart:
 *
 *    THE OPTIMISTIC OVERLAY ANSWERS WITHOUT ANY RE-READ. `Inventory.tsx:doSell` adds the copy to
 *    `sold` before it bumps `reloads`, on the success path AND on `already_sold` — so the
 *    receipt, the row's `Undo`, the state pill and the wire log are all already right whatever
 *    the re-read says. Four cases below assert only those and pass with a 300ms wait wedged
 *    into the gap: `one press marks a copy sold`, `the receipt is the undo that survives`,
 *    `another device having sold the copy` and `a sale the store cannot put back`. They keep
 *    the plain shape deliberately — it is not a latent version of the same bug, it is a case
 *    whose subject is the overlay.
 *
 *    ANYTHING READ BACK OFF THE WIRE NEEDS THE MOVE ORDERED. `data-gone`, a neighbour's
 *    landmark, a slot number, and the row after an UNDO are all recomputed by the server, so a
 *    stale answer to the press's own re-read is the last word. The three cases that assert
 *    those take `movesOnSale`, and the same probe turns each of them red without it. */
function sellableStore(from: Cards = CARDS): {
  store: Store
  sell: (key: string) => void
  depart: (key: string) => void
  retire: (key: string) => void
  unsell: (key: string) => void
} {
  const cards: Cards = Object.fromEntries(
    Object.entries(from).map(([key, held]) => [key, { ...held }]),
  )
  const was = new Map(Object.entries(from).map(([key, held]) => [key, held.state]))
  return {
    store: { cards, search: (query) => searchAnswer(query, cards) },
    sell: (key) => {
      const held = cards[key]
      if (held !== undefined) held.state = 'sold'
    },
    /* AND THE OTHER DIRECTION, which the fixture did not have and now needs: the screen re-reads
       after an undo as well as after a sale, so a stub that stayed sold hands the re-read a card
       the server has just put back — and the row would go on offering `Undo` for a copy that is
       on the shelf. */
    /* AND THE PLACE THE STORE REWRITES WITH IT (D313). `sell` moves `state` and nothing else,
       which is what every case before this one needed — but the server does more than that: a
       departed copy comes back with `slot` and `card` null and `join.departed_label` in place of
       the address (D58, D68), and `card()` above builds that shape at construction time from the
       state it was handed. So a fixture that only moved `state` served a SOLD card that was
       still in its slot, and every case measuring what the sale does to the panel was measuring
       a state the server cannot produce. It cost the stability case its whole subject: deleting
       the departed lens outright left it green.

       SEPARATE FROM `sell` ON PURPOSE. The cases that came first assert on the row and the
       receipt, both of which are answered by the optimistic overlay before any re-read lands,
       and re-shaping the place under them would be changing what they test to fix a different
       case. A caller that wants the whole write calls both. */
    depart: (key) => {
      const held = cards[key]
      if (held === undefined) return
      const place = held.place
      const gone = {
        ...place,
        label: place.label,
        slot: null,
        card: null,
        fraction: null,
      }
      cards[key] = { ...held, label: gone.label, place: gone }
      delete (cards[key] as { card?: number }).card
    },
    /* AS `sell` DOES, THE STATE MOVES AND THE PLACE STAYS: the row keeps its address, so a case that presses on it can still
       find it, and draws no Mark sold because a retired copy has none. A caller that wants the whole departure calls
       `depart` as well. A refusal that retired the copy (`card_retired`) calls this. */
    retire: (key) => {
      const held = cards[key]
      if (held !== undefined) held.state = 'retired'
    },
    unsell: (key) => {
      const held = cards[key]
      const before = was.get(key)
      if (held !== undefined && before !== undefined) held.state = before
    },
  }
}

/** The first card of the walked box, as `pipeline/join.py:Position.label` spells it. */
const CARD_1 = 'Box 2, Section 1, Card 1'
/** The second copy of the same SKU in that section, `2/3` in the fixture. */
const CARD_3 = 'Box 2, Section 1, Card 3'

/** THE WAY BACK THAT OUTLIVES THE WALK. A write now leaves two things: the slot in the copy
 *  row turns into a RECEIPT for the window — its sentence, its draining clock and its `Undo`,
 *  which is where the location card's used to be until D119 — and a receipt is posted to the
 *  product's toast stack carrying the same window and the same Undo. The second is the one the
 *  owner's ruling keeps — receipts are toasts and expire — and it is the one that survives the
 *  walk moving on, which is what the old in-flow receipt panel was for. */
function receiptToast(page: Page) {
  return page.locator('.bn-toast')
}

/** The copy row for one position, scoped so the two `Undo` controls a standing sale draws — this
 *  one and the receipt's — can each be reached on their own. */
function copyRow(page: Page, place: string) {
  /* FOUND BY THE SERVER'S OWN LABEL, which `PositionLabel` carries verbatim on `aria-label` and
     guarantees it will go on carrying. The rendered TEXT is not that string and never was: the
     component draws the parts as separate spans, so the row reads `BOX 2SECTION 1CARD1` to
     anything that greps it — a substring match on `CARD 1` finds nothing, which is a locator
     that can only ever fail. The attribute is the label; the spans are the treatment. */
  return page
    .locator('.card-locations-owner .card-locations-row')
    .filter({ has: page.locator(`[aria-label="${place}"]`) })
}

test('Undo stands in Mark sold\'s own frame, and the sale never moves the row', async ({ page }) => {
  const { store, sell } = sellableStore()
  await open(page, BOXES, store)

  /* THE SEARCH HAS ANSWERED, NOT JUST THE ROW IS DRAWN: while `/search` is out the card's own copy stands in
     the list as a real row (inert, `aria-busy`) and the figures column is a ghost, so a row that exists no
     longer means the answer landed. */
  await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
  await expect(page.locator('.browse-hero-side[data-pending]')).toHaveCount(0)

  const row = copyRow(page, CARD_1)
  const box = (sel: string) => row.locator(sel).evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) }
  })
  /* `offsetTop`, not the viewport top: Playwright's own click scrolls the page. */
  const rowBox = () => row.evaluate((el) => ({ top: (el as HTMLElement).offsetTop, height: Math.round(el.getBoundingClientRect().height) }))
  const markSold = await box('.card-locations-sell')
  const before = await rowBox()

  /* Listening is armed BEFORE the press, and each bill is heard from the moment it is inserted: a slow
     runner can end the first bill before a listener added afterwards exists. THE BURST ENDS WITH ITS LAST BILL,
     whatever the clock says: count each bill's own end and read the count at the moment the bills leave. Ending
     on the FIRST bill's animationend, or on a child's bubbling up, removes them with most still in flight. */
  await row.evaluate((el) => {
    ;(window as unknown as { burst: Promise<number> }).burst = new Promise<number>((done) => {
      let ends = 0
      const heard = new Set<Element>()
      const watch = new MutationObserver(() => {
        el.querySelectorAll('.card-locations-bill').forEach((bill) => {
          if (heard.has(bill)) return
          heard.add(bill)
          bill.addEventListener('animationend', () => (ends += 1))
        })
        if (heard.size > 0 && el.querySelector('.card-locations-bill') === null) {
          watch.disconnect()
          done(ends)
        }
      })
      watch.observe(el, { childList: true, subtree: true })
    })
  })
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  sell('2/1')
  /* The burst is on screen: a bill never takes a pointer event, and nothing about the row moves. */
  await expect(row.locator('.card-locations-bill').first()).toBeAttached()
  const ended = page.evaluate(() => (window as unknown as { burst: Promise<number> }).burst)
  const pe = await row.locator('.card-locations-bill').evaluateAll((els) => els.map((el) => getComputedStyle(el).pointerEvents))
  expect(pe.length).toBeGreaterThan(1)
  expect(new Set(pe)).toEqual(new Set(['none']))
  const undo = row.getByRole('button', { name: 'Undo sale' })
  await expect(undo).toBeVisible()
  /* FOCUS FOLLOWS THE SALE: Mark sold is gone, so the Undo takes it and a keyboard user can undo at once. */
  await expect(undo).toBeFocused()
  expect(await ended, 'the burst ended before every bill had').toBe(pe.length)
  expect(await rowBox()).toEqual(before)

  /* SAME LEFT, WIDTH AND HEIGHT AS MARK SOLD: the swap never changes the frame (D313, D195). */
  expect(await box('.card-locations-undo')).toEqual(markSold)
  expect(await rowBox()).toEqual(before)
})

test('a row that loads already sold draws no bills and does not move focus', async ({ page }) => {
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await expect(page.locator('.card-locations-row.is-current')).toBeVisible()
  await expect(page.locator('.card-locations-bill')).toHaveCount(0)
  /* Nothing here took focus from wherever it was (the walk row just clicked), least of all an Undo. */
  await expect(page.locator('.card-locations-undo:focus, .card-locations-row :focus')).toHaveCount(0)
})

/* D313: the sale takes the copy's Wanted mark away, and the line that held the mark keeps its height. */
for (const width of [1440, 820]) {
  test(`selling a wanted copy at ${width} keeps its row's height`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const { store, sell } = sellableStore()
    await open(page, BOXES, store, () => PRICING, SALE, { owed: OWES_BOTH })
    const row = copyRow(page, CARD_1)
    await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
    await expect(row.locator('.card-locations-claim'), 'the copy to sell carries no Wanted mark').toHaveCount(1)
    await settleAnimations(page)
    const height = () => row.evaluate((el) => el.getBoundingClientRect().height)
    const before = await height()

    await row.getByRole('button', { name: /^Mark Sold/ }).click()
    sell('2/1')
    await expect(row.locator('.card-locations-claim'), 'the sold copy still carries the mark').toHaveCount(0)
    await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()
    await settleAnimations(page)
    expect(await height(), 'the sold row changed height when its Wanted mark went').toBeCloseTo(before, 0)
  })
}

test('one press marks a copy sold, with no panel in between', async ({ page }) => {
  const { store, sell } = sellableStore()
  const wire = await open(page, BOXES, store)

  const row = copyRow(page, CARD_1)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  sell('2/1')

  /* THE PRESS IS THE WRITE. Red against the two-step, where this press only set `pending`.
     READ AS `Undo` AND NOT AS `Marked sold.` SINCE D119. The row's receipt is the draining clock
     and the button, at the size the button pair already reserved — a `bn-receipt` panel in that
     slot resizes it, which is the shake D313 ended. The SENTENCE is still asserted, on the two
     surfaces that draw it: the toast (below, and in `the sale posts a receipt to the toast
     stack`) and the phone's action bar. */
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()
  const sales = wire.filter((call) => call.path.endsWith('/sold'))
  expect(sales.map((call) => [call.method, call.path, call.body])).toEqual([
    ['POST', '/inventory/2/1/sold', { cid: NO_CID }],
  ])

  /* AND ASSERTED AS AN ABSENCE, which is the discipline the run panel's spend button already
     keeps: a panel that is merely not visible is one CSS rule from being back, and a component
     that is not rendered has to be deliberately re-added. */
  await expect(page.locator('.bn-scrim')).toHaveCount(0)
  await expect(page.locator('[role="dialog"]')).toHaveCount(0)
})

/* THE OWNER'S REPORT, verbatim: "if i hover icons on the inventory on the first row they'll go
 * above the height of the box (works on later rows though)". Two separate defects, both
 * traced to `kit/index.tsx`'s block comment above `IconButton`: `.card-locations-rows`
 * (`CardLocations.css`) is a rounded, scrolling panel with `overflow: hidden`, and its own
 * ancestor `.inventory-detail` (`Inventory.css`) sets `container-type: inline-size` for the
 * `copies` query container — that makes `.inventory-detail`, not the viewport, the containing
 * block for the tip's old `position: fixed`, so the panel clips it again. AND `.card-
 * locations-row` carries its own entrance `animation`, which makes each row its own stacking
 * context permanently, so a tip flipped below the first row — still a DOM descendant of that
 * row — painted BEHIND the next row regardless of z-index. Portalling the tip to `<body>`
 * (round 3) fixes both: no ancestor of `<body>` re-anchors `position: fixed`, and the tip is a
 * plain sibling of the app root in the root stacking context, where its own z-index wins fairly.
 * This is a `#/inventory` case, not a kit-gallery one, because the gallery's specimen page
 * carries no `container-type` ancestor and no row siblings, so neither defect reaches it. */
test('the first copy row draws its icon tooltip clear of the panel above it (owner report)', async ({ page }) => {
  await open(page, BOXES, STORE)

  const row = page.locator('.card-locations-owner .card-locations-row').first()
  await expect(row).toBeVisible()
  const btn = row.locator('.bn-icon-btn').first()
  await btn.hover()
  const tip = await iconTip(btn)
  await expect(tip).toHaveCSS('opacity', '1')

  const tipRect = await tip.evaluate((e) => e.getBoundingClientRect())
  const viewport = page.viewportSize()
  expect(viewport, 'the page reported no viewport size').not.toBeNull()
  const vp = viewport as NonNullable<typeof viewport>
  expect(tipRect.top, 'the tooltip top is off-screen').toBeGreaterThanOrEqual(0)
  expect(tipRect.left, 'the tooltip runs off the left edge').toBeGreaterThanOrEqual(0)
  expect(tipRect.right, 'the tooltip runs off the right edge').toBeLessThanOrEqual(vp.width)
  expect(tipRect.bottom, 'the tooltip runs off the bottom edge').toBeLessThanOrEqual(vp.height)

  /* `elementsFromPoint` AT EDGE MIDPOINTS, never the geometric corner: `.bn-icon-tip` has its
   * own `border-radius`, which rounds away the literal corner pixel even when the tip is fully
   * visible and unclipped. The tip is deliberately `pointer-events: none` (so it is never what
   * a click lands on) — hit-testing APIs skip a point's non-hit-testable elements entirely in
   * Chromium regardless of the plural form, so `pointerEvents` is set to `auto` for the
   * duration of this one measurement and restored immediately after; it never repaints (the
   * property only changes hit-testing, not paint) and no click reaches it in between. A clipped
   * or occluded tip is then the only thing that keeps it out of the paint stack at its own
   * edge — the way the owner's screenshot showed a black sliver of the tip and the page's own
   * text above it, not the tip itself. */
  const edges = await tip.evaluate((e) => {
    const r = e.getBoundingClientRect()
    const midX = r.left + r.width / 2
    const midY = r.top + r.height / 2
    const points = [
      [midX, r.top + 1],
      [midX, r.bottom - 1],
      [r.left + 1, midY],
      [r.right - 1, midY],
    ] as const
    const restore = e.style.pointerEvents
    e.style.pointerEvents = 'auto'
    const found = points.map(([x, y]) => document.elementsFromPoint(x, y).includes(e))
    e.style.pointerEvents = restore
    return found
  })
  expect(edges, 'an edge of the tooltip is painted over by something else — it is clipped').toEqual([true, true, true, true])
})

/* ---------------------------------------------------------------------- the stability floor
 *
 * A PRESS CHANGES WHAT IS ON THE SCREEN. IT MAY NOT CHANGE WHERE THE REST OF IT IS.
 *
 * The owner's report, 2026-09-07: "I am getting a lot of screen shake when I am in inventory and
 * am marking something sold, things should not be moving around when I hit buttons". D313 is the
 * entry. `cursor.spec.ts` carries the half of the floor that can be read off the stylesheets — a
 * hover or a press that re-lays out a control — and it CANNOT see this half, because nothing here
 * is a CSS rule: it is what the panel does when the write lands.
 *
 * MEASURED BEFORE ANY OF IT WAS FIXED, at 1440x900 against a seeded store: one press of
 * `Mark sold` collapsed the card panel by 98px and moved 131 elements, and stepping the walk from
 * one card to the next moved 39, 66 or 98px depending on the two cards. Three things were doing
 * it and all three are now reserved — the position lens a departed copy stopped drawing (85px),
 * the action slot whose button pair became a 22px pill (18px), and the copies list whose length
 * is the card's rather than the box's.
 *
 * THE ANCHORS ARE OUTSIDE THE PANEL ON PURPOSE. What a press is allowed to change is what it
 * wrote; what it may never do is move the things a person was not looking at. So this sweeps
 * everything that is NOT inside the card panel and requires it to be where it was, and asserts
 * the document's own height on top — the one number that catches a change nothing else sees.
 *
 * `settled`/`whatMoved`, `./motionSettled`'s own shared copy since `confirm-identity.spec.ts`
 * carried a byte-identical pair. `settled` and not the bare `outsideThePanel` it wraps: this
 * file's own `open()` waits for `.browse-sectfold` to be VISIBLE, and visible is not settled —
 * the box rail's section-fold chevron (`.browse-sectmark`) keeps rotating for `.2s` after
 * mount, so a "before" sample taken right after `scrollIntoViewIfNeeded()` can still catch it
 * mid-flight on a slow enough runner. `motionSettled.ts`'s own comment carries the measurement
 * and the argument that a real move still fails every time. */

test('the press that sells a copy moves nothing outside the panel it lands in', async ({ page }) => {
  const { store, sell, depart } = sellableStore()
  /* THE STORE MOVES INSIDE THE SALE (see `movesOnSale`). This case reads `data-gone`, which is
     the re-read landing rather than the optimistic overlay — so it is one of the three here that
     the 300ms probe turns red when the move is written after the press. */
  await open(page, BOXES, store, () => PRICING, movesOnSale(() => {
    sell('2/1')
    depart('2/1')
  }))

  /* Bring the press into view BEFORE the sweep, so the click itself does not scroll. */
  /* THE ROW IS NAMED BY WHERE THE WALK STANDS AND NOT BY ITS LABEL (D119). `copyRow` filters on
     the server's position label, and the sale rewrites that label to the departed form — so a
     locator built from it stops matching the very row whose height this case is about, and
     `boundingBox()` returns null on the side of the comparison that matters. `is-current` is the
     one handle on this row that the write does not touch. */
  const row = page.locator('.card-locations-row.is-current')
  const press = row.getByRole('button', { name: /^Mark Sold/ })
  await press.scrollIntoViewIfNeeded()

  /* THE "BEFORE" SAMPLE WAITS OUT THE CARD'S OWN SEARCH. `open()` returns once the card is drawn, but
     `.browse-hero-side[data-pending]` and `.inventory-copies .bn-loading` stand in skeleton until
     `/search` answers, and landing changes the page's height with no press involved. */
  await expect(page.locator('.browse-hero-side[data-pending]')).toHaveCount(0)
  await expect(page.locator('.inventory-copies .bn-loading')).toHaveCount(0)

  const before = await settled(page)
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  const at = await page.evaluate(() => window.scrollY)

  /* AND THE BOX INSIDE THE PANEL THAT THE WRITE ITSELF REDRAWS. The sweep above cannot see it —
     the panel holds one height (D313), so anything that changes inside it moves nothing outside
     it — and it is where the defect actually was: the row lost its position lens (85px) and its
     button pair became a 22px pill (18px). Mutating either fix passes the sweep and fails here,
     which is the whole reason it is asserted.
     ONE BOX AND NOT TWO SINCE D119. This measured the location card as well, and that card is
     deleted; the copy the walk stands on is this row. The claim is unchanged and now has one
     subject rather than the same subject twice. */
  const rowBox = await row.boundingBox()

  await press.click()
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()

  /* AND THE RE-READ, WAITED FOR RATHER THAN ASSUMED. The receipt is optimistic — it is drawn from
     `soldKeys` in the same continuation as the write — so measuring on it alone measures a frame
     in which the store has not answered yet and the copy is still placed. The lens turning
     departed is the re-read landing, and it is the state whose height the case is actually about:
     without this wait, deleting the departed lens outright leaves this case green. */
  await expect(row.locator('.position-bar')).toHaveAttribute('data-gone', 'true')

  /* The panel itself keeps its height, which is what everything below it is standing on. */
  const band = page.locator('.browse-band')
  const after = await settled(page)
  const moved = whatMoved(before, after)
  expect(moved, `${moved.length} elements outside the panel moved on the press:\n${moved.slice(0, 12).join('\n')}`)
    .toHaveLength(0)
  expect(await page.evaluate(() => document.documentElement.scrollHeight),
    'the page changed height on a press').toBe(height)
  expect(await page.evaluate(() => window.scrollY),
    'the page scrolled under the press').toBe(at)
  await expect(band).toBeVisible()

  expect(Math.round((await row.boundingBox())?.height ?? -1),
    'the copy row changed height on the press').toBe(Math.round(rowBox?.height ?? -2))
})

/* D313, THE RE-READ HALF. The sweep above measures the SALE'S OWN move (the departed lens, the
 * button pill) and passes even on a slow re-read, because Playwright's `expect` retries until
 * `data-gone` lands — it never looks at the FRAME IN BETWEEN. What the owner did not report
 * until the answer was slowed down: `useSearch` sets `loading` true and KEEPS the old `results`
 * while the re-read is in flight, and `Inventory.tsx` used to draw an 86px skeleton (WHILE
 * `CardLocations` was still rendered under it) for exactly that gap — `.card-locations` jumps
 * from y=79 to y=181 and back the instant the answer lands. Measured at 1440 with `/search`
 * delayed 800ms. On the owner's own store the real gap is ~93ms, too fast to see without
 * slowing it down, which is why this needed a delayed stub rather than a real server. */
test('the press that sells a copy does not shift while the re-read is in flight', async ({ page }) => {
  const { store, sell, depart } = sellableStore()
  await open(page, BOXES, store, () => PRICING, movesOnSale(() => {
    sell('2/1')
    depart('2/1')
  }))

  /* SLOW THE SECOND `/search` ONLY. The first call is the mount's own read and must land
     normally, or nothing is on screen to sample; the second is the re-read `doSell`'s
     `setReloads` triggers, and delaying it is what makes the in-flight frame observable. This
     handler is registered AFTER `open()`'s, so it wins (this file's own convention, stated
     where `/search` is first stubbed). */
  let calls = 0
  await page.route(/\/search\?/, async (route) => {
    calls += 1
    const asked = new URL(route.request().url()).searchParams.get('q') ?? ''
    if (calls === 2) await new Promise((resolve) => setTimeout(resolve, 800)) // keep: stubbed answer held 800 ms on purpose, a latency fixture
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(store.search(asked)),
    })
  })

  const row = page.locator('.card-locations-row.is-current')
  const press = row.getByRole('button', { name: /^Mark Sold/ })
  await press.scrollIntoViewIfNeeded()

  const locations = page.locator('.card-locations')
  const topsBefore = Math.round((await locations.boundingBox())?.y ?? -1)

  await press.click()
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()

  /* SAMPLE THROUGH THE GAP, not only before and after it. `data-gone` only ever reads `true`
     once the re-read has landed, so waiting on it alone (as the sweep above does) would let
     Playwright's retry skip straight past the frame this case is about. */
  const seenTops = new Set<number>()
  let sawSkeleton = false
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const box = await locations.boundingBox()
    if (box !== null) seenTops.add(Math.round(box.y))
    if ((await page.locator('.inventory-looking').count()) > 0) sawSkeleton = true
    if ((await row.locator('.position-bar').getAttribute('data-gone')) === 'true') break
    await new Promise((resolve) => setTimeout(resolve, 50)) // keep: samples the list top every 50ms until the sale lands, a poll interval
  }

  expect([...seenTops], 'the copies list moved while the re-read was in flight').toEqual([topsBefore])
  expect(sawSkeleton, 'a skeleton was drawn over the standing list').toBe(false)
})

/* THE PRESS THAT SELLS A COPY MOVES NOTHING, CHECKED BY THE BROWSER (D313).
 * The cases above compare box positions before and after; this one reads the browser's own
 * `layout-shift` entries over the half second after the press, with no input exclusion. It
 * catches a hero line that a different string re-flows: the sale rewrites "Card 1 of 11" and the
 * position-bar numbers, and a line box that follows its text moves the band under it by a few
 * pixels. The window opens at the press and closes 500ms later. */
test('the press that sells a copy causes no layout shift in the half second after it', async ({ page }) => {
  const { store, sell, depart } = sellableStore()
  /* NO FINISH PILL: the fixture's cards carry one, which already makes the hero's meta row a pill
     high. A card with none is the case where the sale's own state pill arrives in an empty row. */
  for (const held of Object.values(store.cards)) (held as { metadata_finish: unknown }).metadata_finish = null
  await watchShifts(page)
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, BOXES, store, () => PRICING, movesOnSale(() => {
    sell('2/1')
    depart('2/1')
  }))
  /* AND NO QUEUE CHIP, which is a pill too: the card is in no queue. */
  await page.route(/\/queues$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: [], parked: [] }) }),
  )
  await page.reload()
  const row = page.locator('.card-locations-row.is-current')
  await expect(row).toBeVisible()
  const press = row.getByRole('button', { name: /^Mark Sold/ })
  await press.scrollIntoViewIfNeeded()
  await settleMotion(page)
  await afterPaint(page)

  const from = await markNow(page)
  await press.click()
  await expect(row.locator('.position-bar')).toHaveAttribute('data-gone', 'true')
  await page.waitForTimeout(600) // keep: the shifts are read over the 500ms window after the press

  const inWindow = (await readShifts(page)).shifts.filter((s) => s.at >= from && s.at < from + 500)
  expect(sumOf(inWindow), `the press moved ${describeShifts(inWindow)}`).toBeLessThan(0.0005)
})

/* A KEY WIDE ENOUGH TO BE SEEN. The fixture above walks box 2 card 1, whose departed key is
   `B2 #1` — five characters, 33px, and the slot column's floor is 34px, so the widening the case
   below is about is absorbed and nothing moves however wrong the CSS is. That is not a property
   of the product: it is the shortest key a store can produce. `B12 #133` is 46px, which is what
   the owner's own boxes are already writing, and it is what makes the reservation assertable. */
function wideKeyCard(state: string) {
  return card({
    index: 133,
    box: 12,
    boxName: 'RB epics',
    boxTotal: 1,
    state,
    name: 'Thievul',
    sku: '8937370',
    section: 1,
    sectionStart: 133,
    sectionEnd: 133,
  })
}

const WIDE_KEY_BOXES = {
  boxes: [
    {
      box: 12,
      name: 'RB epics',
      sections: [133],
      state: 'open',
      capacity: null,
      fill: 1,
      next_index: 134,
      cards: 1,
      on_hand: 1,
      sold: 0,
      retired: 0,
      moved: 0,
      listed: 0,
      sections_detail: [{ section: 1, start: 133, end: 133, count: 1 }],
    },
  ],
}

test('the slot column is already as wide as the key the sale will write into it', async ({ page }) => {
  /* WHY THIS IS A SECOND CASE AND NOT AN ASSERTION IN THE ONE ABOVE (D313). The sweep up there
     records position and height and deliberately not width, and the element that moves is the
     NAME — so the thing that actually grows, the slot column, is invisible to it, and the move it
     causes is invisible too whenever the growth stays under the column's 34px floor.

     THAT FLOOR IS WHY `make design-check` WAS GREEN ON THE RIG AND RED IN CI ON THE SAME TREE.
     `B2 #1` sets at 33.0px in macOS's monospace fallback and at over 34px in Linux's, so on one
     platform the floor swallowed the widening and on the other the name moved a pixel. The
     difference between the two was never the point: the movement is real on both, and `B12 #133`
     — which this store already writes — moves the name twelve pixels on either. */
  const cards: Cards = { '12/133': wideKeyCard('identified') }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, WIDE_KEY_BOXES, store)
  await expandAll(page) // sections land shut; the row measured below is drawn once its section is open
  /* THIS CASE IS A RULER OVER TYPE, so it waits for the faces — `fontsReady.ts` has the whole
     argument, and the swap window is exactly the window in which the reservation and the label
     it reserves for would be measured in two different typefaces. */
  await settleFonts(page)

  const row = page.locator('.browse-row[aria-current="true"]')
  const slot = row.locator('.browse-row-position')
  const name = row.locator('.browse-row-name')

  const press = copyRow(page, 'Box 12, Section 1, Card 1').getByRole('button', { name: /^Mark Sold/ })
  await press.scrollIntoViewIfNeeded()

  const slotWas = (await slot.boundingBox())?.width ?? -1
  const nameWas = (await name.boundingBox())?.x ?? -1

  /* THE STORE IS MOVED BEFORE THE PRESS, NOT AFTER IT. Nothing re-reads until the press, so the
     measurements above are taken against the state the operator is looking at either way — and
     mutating afterwards is a race this case lost four times in five: the screen's re-read is in
     flight from the moment of the click, and a stub still holding the placed card answers it. */
  cards['12/133'] = wideKeyCard('sold')

  await press.click()
  /* `Undo` and not `Marked sold.`: the row's receipt is the clock and the button since D119, and
     the sentence is the toast's — the case at the top of this file says why. */
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()
  /* The re-read, waited for rather than assumed — the same sync point the case above uses, and
     for the same reason: the receipt is optimistic and the lens turning departed is the answer
     landing, which is the state this measurement is about. */
  await expect(page.locator('.card-locations-row.is-current .position-bar')).toHaveAttribute('data-gone', 'true')

  /* SINCE THE OWNER'S BOX-NAME RULING (D259) A DEPARTED ROW KEEPS THE
     NUMBER OF THE PLACE IT LEFT, struck through, and no store key is written into the column. So
     the widening this case was built to catch cannot happen any more; the two equalities below
     still hold the column and the name still. */
  await expect(row.locator('.browse-row-slot')).toHaveText('#1')

  /* THE CASE READS ITS OWN SUBJECT BEFORE IT JUDGES IT. The key has to be wider than the
     column's 34px floor for any of this to be about anything, and that is a property of the
     fixture rather than of the fix — measured on the state the sale leaves, so a reservation
     that had been deleted cannot answer for it. */
  const slotNow = (await slot.boundingBox())?.width ?? -2

  expect(slotNow, 'the slot column grew on the press').toBe(slotWas)
  expect((await name.boundingBox())?.x ?? -2, 'the name slid right on the press').toBe(nameWas)
})

test('S5 — the slot ghost reserves what a departure actually draws, not the old store key', async ({
  page,
}) => {
  /* Two live rows in the same box (so the box digit count cannot confound this), each alone in
   * its own one-card section, so both draw the identical visible slot text `#1`. Their raw
   * `box/index` pair differs a lot — 12/1 against 12/133 — so `B12 #1` and `B12 #133`, the OLD
   * unconditional ghost reservation, differ by two characters while the two rows' OWN visible
   * text does not differ at all. If the ghost reserves the right string (S5), the two names
   * land at the same x; reserving the old store key instead pushes the wider one's name right
   * of the other's, though neither row has departed and both show the same "#1". */
  const cards: Cards = {
    '12/1': card({ index: 1, state: 'identified', name: 'Mantine', sku: '8937372', box: 12, boxName: 'RB epics', boxTotal: 2, section: 1, sectionStart: 1, sectionEnd: 1 }),
    '12/133': wideKeyCard('identified'),
  }
  const boxes = { boxes: [{ ...WIDE_KEY_BOXES.boxes[0], cards: 2, on_hand: 2, fill: 2, next_index: 134, sections: [1, 133], sections_detail: [{ section: 1, start: 1, end: 1, count: 1 }, { section: 2, start: 133, end: 133, count: 1 }] }] }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, boxes, store)
  await expandAll(page)
  await settleFonts(page)

  const narrowKeyRow = page.locator('.browse-row', { hasText: 'Mantine' })
  const wideKeyRow = page.locator('.browse-row', { hasText: 'Thievul' })
  await expect(narrowKeyRow.locator('.browse-row-slot')).toHaveText('#1')
  await expect(wideKeyRow.locator('.browse-row-slot')).toHaveText('#1')

  const narrowX = (await narrowKeyRow.locator('.browse-row-name').boundingBox())?.x ?? -1
  const wideX = (await wideKeyRow.locator('.browse-row-name').boundingBox())?.x ?? -2

  expect(wideX, 'a row with a wider store key had its name pushed right, though both show "#1"').toBe(narrowX)
})

test('the card panel holds one height for the whole walk', async ({ page }) => {
  await open(page)
  await expandAll(page)

  /* THE FIXTURE BOX HOLDS BOTH KINDS, WHICH IS WHY THIS CASE CAN FAIL AT ALL. Two of its seven
     records have left — card 4 sold, card 5 retired — so the walk crosses a departed copy and a
     placed one, which is exactly the pair whose lens differed by 85px. A box of live cards alone
     would pass this with the defect still in it. */
  const rows = page.locator('.browse-row')
  const count = await rows.count()
  expect(count, 'the walk drew no cards — the fixture is not the subject').toBeGreaterThan(4)

  const heights: string[] = []
  for (let i = 0; i < count; i++) {
    await rows.nth(i).click()
    await expect(page.locator('.browse-band')).toBeVisible()
    const box = await page.locator('.browse-band').boundingBox()
    const label = (await rows.nth(i).getAttribute('aria-label')) ?? `card ${i + 1}`
    heights.push(`${Math.round(box?.height ?? -1)}  ${label}`)
  }

  const distinct = [...new Set(heights.map((h) => h.split('  ')[0]))]
  expect(distinct, `the panel took ${distinct.length} different heights across the walk:\n${heights.join('\n')}`)
    .toHaveLength(1)
})

const SOLD_AT = '2026-09-20T10:00:01.000+00:00'

test('the row that sold the copy becomes the way to take it back', async ({ page }) => {
  const { store, sell, unsell } = sellableStore()
  /* BOTH DIRECTIONS MOVE INSIDE THE SALE (see `movesOnSale`), and the REVERSAL is the half that
     measurably needed it: the undo's own re-read, answered by a stub still holding the card
     sold, leaves the row offering `Undo` forever and `Mark sold` never comes back. */
  /* The sale's answer carries the card as it was written, with the time of this sale (`state_at`). */
  const answered: SaleStub = (box, index, undo) => {
    const plain = SALE(box, index, undo)
    return { ...plain, body: { ...(plain.body as object), card: { ...store.cards['2/1'], state: undo ? 'identified' : 'sold', state_at: SOLD_AT } } }
  }
  const wire = await open(page, BOXES, store, () => PRICING,
    movesOnSale((undo) => (undo ? unsell('2/1') : sell('2/1')), answered))

  const row = copyRow(page, CARD_1)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()

  /* The slot draws `Undo` ALONE — no `Retire` beside it, because the server refuses the
     retirement of a sold card and a control that can only fail is not a control. */
  const rowUndo = row.getByRole('button', { name: 'Undo sale:' })
  await expect(rowUndo).toBeVisible()
  await expect(row.getByRole('button', { name: 'Retire' })).toHaveCount(0)
  await expect(row.getByRole('button', { name: /^Mark Sold/ })).toHaveCount(0)

  /* THE TWO CONTROLS ARE REACHABLE APART, and they are in two different places rather than two
     different names: the slot's Undo names the position it undoes, and the receipt's rides the
     toast stack for the same window. Each is reached inside the thing that owns it. */
  const receiptUndo = receiptToast(page).getByRole('button', { name: 'Undo' })
  await expect(receiptUndo).toBeVisible()
  await expect(receiptToast(page)).toContainText('Marked sold')
  /* D218: the toast speaks the place as a sentence, never the server's typed `' · '` — see
     `Inventory.tsx:sayPlace`. `CARD_1` is `Position.label`'s own string; the toast's is that
     string read aloud. */
  await expect(receiptToast(page)).toContainText(CARD_1.replace(/ · /g, ', '))

  await rowUndo.click()
  const sales = wire.filter((call) => call.path.endsWith('/sold'))
  expect(sales.map((call) => call.body), 'the Undo names the sale it takes back').toEqual([{ cid: NO_CID }, { cid: NO_CID, undo: true, state_at: SOLD_AT }])

  // And the copy is sellable again, which is what a reversal means on this screen.
  await expect(row.getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
  await expect(page.locator('.inventory-receipt')).toHaveCount(0)
  await expect(receiptToast(page).getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

/* A RECEIPT'S UNDO REACHES ONLY THE NEWEST WRITE (D57, undo spec section 3), on Inventory as on Orders. Each Marked
 * sold posts its own receipt toast. A newer sale takes the Undo off the older toast, and the spent label keeps its
 * box, hidden, so the older toast does not move (D313). Orders asserts the same shape in `order-walk.spec.ts`. */
test('a newer sale takes the Undo off the older Marked sold receipt, and that toast keeps its box (D57, D313)', async ({
  page,
}) => {
  const { store, sell, unsell } = sellableStore()
  await open(page, BOXES, store, () => PRICING,
    movesOnSale((undo, key) => (undo ? unsell(key) : sell(key))))

  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  const older = receiptToast(page).filter({ hasText: CARD_1 })
  await expect(older.locator('button.bn-toast-action'), 'the older receipt has its Undo first').toHaveCount(1)
  /* The entrance is scaled and shifted until it settles, so the box is read once the motion has finished. */
  await afterPaint(page)
  await settleMotion(page)
  const before = await older.boundingBox()

  await copyRow(page, CARD_3).getByRole('button', { name: /^Mark Sold/ }).click()
  const newer = receiptToast(page).filter({ hasText: CARD_3 })
  await expect(newer.locator('button.bn-toast-action'), 'the newest receipt has its Undo').toHaveCount(1)
  await expect(older.locator('button.bn-toast-action'), 'the older receipt has lost its Undo to the newer sale').toHaveCount(0)
  await expect.soft(older.locator('span.bn-toast-action[data-spent]'), 'the spent Undo stays in the toast, to hold its box').toHaveCount(1)
  await expect.soft(older.locator('span.bn-toast-action[data-spent]'), 'the spent Undo is not visible').toBeHidden()
  await settleMotion(page)
  const after = await older.boundingBox()

  expect.soft(after?.height, 'the older receipt changed height when a newer sale took its Undo').toBe(before?.height)
  expect.soft(after?.y, 'the older receipt moved its top edge when a newer sale took its Undo').toBe(before?.y)
})

test('undoing the newer sale leaves the older Marked sold receipt\'s Undo spent (D57, undo spec section 3)', async ({
  page,
}) => {
  const { store, sell, unsell } = sellableStore()
  const wire = await open(page, BOXES, store, () => PRICING,
    movesOnSale((undo, key) => (undo ? unsell(key) : sell(key))))

  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  const older = receiptToast(page).filter({ hasText: CARD_1 })
  await copyRow(page, CARD_3).getByRole('button', { name: /^Mark Sold/ }).click()
  const newer = receiptToast(page).filter({ hasText: CARD_3 })
  await expect(newer.locator('button.bn-toast-action'), 'the newest receipt has its Undo first').toHaveCount(1)

  /* THE NEWEST RECEIPT'S UNDO STILL REVERSES ITS OWN SALE. This is the control: it holds on main, and it is the
     press the older receipt's state is measured against. */
  await newer.locator('button.bn-toast-action').click()
  await expect.poll(() => wire.filter((call) => call.path.endsWith('/sold')).map((call) => call.body)).toEqual([
    { cid: NO_CID },
    { cid: NO_CID },
    { cid: NO_CID, undo: true },
  ])

  await expect(older.locator('button.bn-toast-action'), 'the older receipt\'s Undo is still spent after the newer sale is undone').toHaveCount(0)
  await expect.soft(older.locator('span.bn-toast-action[data-spent]'), 'the spent Undo stays in the toast, to hold its box').toHaveCount(1)
})

/* FOCUS ACROSS THE UNDO. A desktop row's Undo is `UndoSaleButton`, and the Mark sold that replaces it is `MarkSoldButton`,
 * both from `CardLocations.tsx`. The pressed Undo leaves the page, so focus must land on the Mark sold that replaces it.
 * The case reads focus once the box re-read that the undo causes has landed, because a re-read that remounts the row
 * would move focus after the press looked settled. The other direction (Mark sold, then Undo) is asserted by
 * `Undo stands in Mark sold's own frame`, so it has no case here. */

test('after Undo, focus lands on the Mark sold that replaces it, never on the body', async ({ page }) => {
  const { store, sell, unsell } = sellableStore()
  await open(page, BOXES, store, () => PRICING, movesOnSale((undo) => (undo ? unsell('2/1') : sell('2/1'))))
  const row = copyRow(page, CARD_1)

  const saleReread = page.waitForResponse(/\/inventory\/\d+(\?|$)/)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await saleReread
  const undo = row.locator('.card-locations-undo')
  await expect(undo, 'the row draws Undo after the sale').toHaveCount(1)

  const undoReread = page.waitForResponse(/\/inventory\/\d+(\?|$)/)
  await undo.click()
  await undoReread

  await expect(row.locator('.card-locations-sell'), 'the row draws Mark sold again after the undo').toHaveCount(1)
  expect(await heldFocus(page), 'focus lands on the Mark sold that replaced Undo').toContain('card-locations-sell')
})

test('U after a Mark sold leaves focus on the Mark sold that replaces the Undo, never on the body', async ({ page }) => {
  const { store, sell, unsell } = sellableStore()
  await open(page, BOXES, store, () => PRICING, movesOnSale((undo) => (undo ? unsell('2/1') : sell('2/1'))))
  const row = copyRow(page, CARD_1)

  const saleReread = page.waitForResponse(/\/inventory\/\d+(\?|$)/)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await saleReread
  await expect(row.locator('.card-locations-undo'), 'the row draws Undo after the sale').toHaveCount(1)
  expect(await heldFocus(page), 'the Undo holds focus before U is pressed').toContain('card-locations-undo')

  const undoReread = page.waitForResponse(/\/inventory\/\d+(\?|$)/)
  await page.keyboard.press('u')
  await undoReread

  await expect(row.locator('.card-locations-sell'), 'the row draws Mark sold again after U').toHaveCount(1)
  expect(await heldFocus(page), 'focus lands on the Mark sold that replaces the Undo, never on the body').toContain('card-locations-sell')
})

/* FOCUS AFTER A REFUSED SALE. The server answers `already_sold` when another device sold the copy first. The press that held
 * focus is gone, and nothing on the row takes focus back, so focus falls to the body. It must stay on the row. */

test('a Mark sold the server refuses as already sold leaves focus on its row, never on the body', async ({ page }) => {
  const { store, sell } = sellableStore()
  await open(page, BOXES, store, () => PRICING, () => {
    sell('2/1')
    return { status: 409, body: { error: { code: 'already_sold', message: 'Box 2, card 1 is already sold.' } } }
  })
  const row = copyRow(page, CARD_1)

  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(receiptToast(page), 'the refusal reaches the person as a receipt').toContainText('Already sold')
  await expect(row.getByRole('button', { name: /^(Mark Sold|Undo)/ }), 'no Mark sold or Undo returns to the row').toHaveCount(0)

  await expect(row, 'focus lands on the row itself after the refused sale').toBeFocused()
})

test('a Mark sold refused as already sold keeps focus on the search box the person moved to, while the write is out', async ({ page }) => {
  const { store, sell } = sellableStore()
  await open(page, BOXES, store, () => PRICING, () => {
    sell('2/1')
    return { status: 409, body: { error: { code: 'already_sold', message: 'Box 2, card 1 is already sold.' } } }
  })
  let answer!: () => void
  const held = new Promise<void>((done) => {
    answer = done
  })
  /* Registered after `open`, so it answers first: it holds the sale until released, then hands it on to `open`'s own stub. */
  await page.route(/\/inventory\/\d+\/\d+\/sold$/, async (route) => {
    await held
    await route.fallback()
  })
  const row = copyRow(page, CARD_1)

  const sent = page.waitForRequest(/\/inventory\/\d+\/\d+\/sold$/)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await sent

  const search = page.getByRole('searchbox')
  await search.focus()
  answer()
  await expect(receiptToast(page), 'the refusal reaches the person as a receipt').toContainText('Already sold')
  await expect(row.getByRole('button', { name: /^(Mark Sold|Undo)/ }), 'no Mark sold or Undo returns to the row').toHaveCount(0)
  await expect(search, 'focus stays on the search box the person moved to, not taken back by the refused sale').toBeFocused()
})

/** The phone walk on `2/1`, whose sticky bar holds that copy's Mark Sold. `sale` answers the write. */
async function openPhoneBar(page: Page, sale: (held: Cards[string]) => SaleStub) {
  await setViewport(page, { width: 390, height: 844 })
  const cards: Cards = {
    ...CARDS,
    '2/1': card({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, cid: 'thievul-cid' }),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, BOXES, store, () => PRICING, sale(cards['2/1']!), {
    settle: '.card-locations-owner',
    route: '/#/inventory?box=2&card=thievul-cid',
  })
}

test('a phone sticky Mark sold the server refuses as already sold leaves focus off the page body', async ({ page }) => {
  await openPhoneBar(page, (held) => () => {
    held.state = 'sold'
    return { status: 409, body: { error: { code: 'already_sold', message: 'Box 2, card 1 is already sold.' } } }
  })
  const bar = page.locator('.browse-actionbar-slot')

  await bar.getByRole('button', { name: /^Mark Sold/ }).focus()
  await page.keyboard.press('Enter')
  await expect(receiptToast(page), 'the refusal reaches the person as a receipt').toContainText('Already sold')
  await expect(bar.getByRole('button', { name: /^(Mark Sold|Undo)/ }), 'no Mark sold or Undo returns to the sticky bar').toHaveCount(0)

  const onBody = await page.evaluate(() => document.activeElement === document.body)
  expect(onBody, 'focus fell to the page body after the refused sticky Mark sold').toBe(false)
})

test('Enter on the phone bar’s Mark Sold and then on its Undo keeps focus in the bar', async ({ page }) => {
  await openPhoneBar(page, (held) => movesOnSale((undo) => (held.state = undo ? 'identified' : 'sold')))
  const bar = page.locator('.browse-actionbar-slot')
  const sell = bar.getByRole('button', { name: /^Mark Sold/ })
  const undo = bar.getByRole('button', { name: /^Undo/ })

  await sell.focus()
  await page.keyboard.press('Enter')
  await expect(undo, 'the bar draws Undo after the sale').toBeVisible()
  await expect.soft(undo, 'Enter on the bar’s Mark Sold sent focus away from the bar’s Undo').toBeFocused({ timeout: 2_000 })

  await undo.focus()
  await page.keyboard.press('Enter')
  await expect(sell, 'the bar draws Mark Sold again after the undo').toBeVisible()
  await expect(sell, 'Enter on the bar’s Undo did not leave focus on the bar’s Mark Sold').toBeFocused({ timeout: 2_000 })
})

test('on a phone, Tab to a row’s Move scrolls it clear of the bottom bars', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page, BOXES, MANY_STORE, () => PRICING, SALE, { settle: '.card-locations-owner', route: '/#/inventory?box=2&card=cid-many-1' })
  const row = page.locator('.card-locations-owner .card-locations-row[data-copy-key="2/20"]')
  const move = row.getByRole('button', { name: 'Move', exact: true })
  const retire = row.getByRole('button', { name: 'Retire' })
  const bar = page.locator('.browse-actionbar')
  await settled(page)

  /* The row's Move stands at the window's foot, under the bars, and the focus is on the control before it. */
  await move.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - window.innerHeight + 4))
  await retire.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }))
  const barTop = (await bar.boundingBox())!.y
  const before = (await move.boundingBox())!
  expect(before.y + before.height, 'Move does not start under the bars, so this proves nothing').toBeGreaterThan(barTop)

  await page.keyboard.press('Tab')
  await expect(move, 'Tab did not reach the row’s Move').toBeFocused()
  await expect
    .poll(async () => {
      const at = (await move.boundingBox())!
      return at.y + at.height
    }, { message: 'the focused Move stays under the bottom bars' })
    .toBeLessThanOrEqual(barTop)
})


/* D218: A TYPED DOT IS A DEFECT WHEREVER IT IS TYPED. `Position.label` reaches this screen as
 * `Box 2, Section 1, Card 1` — real, server-composed, and never edited here — but the toast
 * body has no CSS to draw a separator with, so retyping the server's `' · '` into that plain
 * text would be exactly the defect D218 names. `Inventory.tsx:sayPlace` reads it as a sentence
 * instead. This is the ONE surface in this file a middle dot could still reach verbatim: every
 * other place this screen draws a position goes through `PositionLabel`, which never emits the
 * character as text at all (`.position-plain-parts`'s separator is CSS `content`). */
test('the sale toast speaks the place, and never types the server\'s middle dot', async ({
  page,
}) => {
  const { store, sell } = sellableStore()
  await open(page, BOXES, store)

  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  sell('2/1')

  const body = await receiptToast(page).innerText()
  expect(body).not.toContain('·')
  expect(body).not.toContain('•')
  expect(body).toContain(CARD_1.replace(/ · /g, ', '))
})

/* OWNER'S RULING, 2026-09-20: "Clearer icon only." A bare `—` read as unclear icon-only — the
 * hover `title` said `Retire`, but nothing stood in for it until the pointer arrived, and a
 * screen reader was never told which control this was without reading the icon's own SVG path.
 * The accessible name has to be real, not only a tooltip: `title` is the LAST source accname
 * computation falls back to, behind the element's own text content, so a name that depends on
 * `title` alone is one CSS rule (or one icon swap) from silence. */
test('the Retire control carries a real accessible name, not only a hover title', async ({
  page,
}) => {
  await open(page)

  const retire = copyRow(page, CARD_1).getByRole('button', { name: 'Retire' })
  await expect(retire).toBeVisible()
  await expect(retire).toHaveAttribute('aria-label', 'Retire')
})

/* `docs/specs/undo.md` §3: `U` IS THE ONE KEY FOR THE NEWEST REVERSIBLE WRITE, wherever one
 * stands — the owner's ruling, and the same letter `CaptureScreen.tsx` and `ReviewQueue.tsx`
 * already carry out. These two cases are the pair `CLAUDE.md`'s brief called for: the key
 * reaches the write, and a letter typed into the search field does not. Neither is a click —
 * `page.keyboard.press` is what dispatches a real `keydown` a window listener can see, which
 * `.fill()` on the searchbox elsewhere in this file does not. */
test('U undoes the newest sale, wherever the hand is', async ({ page }) => {
  const { store, sell, unsell } = sellableStore()
  const wire = await open(page, BOXES, store, () => PRICING,
    movesOnSale((undo) => (undo ? unsell('2/1') : sell('2/1'))))

  const row = copyRow(page, CARD_1)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(row.getByRole('button', { name: 'Undo sale:' })).toBeVisible()

  // The hand is nowhere in particular — on the page heading, not in any field.
  await page.getByRole('heading', { name: 'Inventory' }).click()
  await page.keyboard.press('u')

  const sales = wire.filter((call) => call.path.endsWith('/sold'))
  expect(sales.map((call) => call.body)).toEqual([{ cid: NO_CID }, { cid: NO_CID, undo: true }])
  await expect(row.getByRole('button', { name: /^Mark Sold/ })).toBeVisible()
})

test('u typed into the search field does not undo the sale', async ({ page }) => {
  const { store, sell } = sellableStore()
  const wire = await open(page, BOXES, store, () => PRICING,
    movesOnSale((undo) => (undo ? undefined : sell('2/1'))))

  const row = copyRow(page, CARD_1)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  const rowUndo = row.getByRole('button', { name: 'Undo sale:' })
  await expect(rowUndo).toBeVisible()

  await page.getByRole('searchbox').click()
  await page.keyboard.press('u')

  // No second `/sold` call — the field ate the key, the card is still sold, still reversible.
  const sales = wire.filter((call) => call.path.endsWith('/sold'))
  expect(sales.map((call) => call.body)).toEqual([{ cid: NO_CID }])
  await expect(rowUndo).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveValue('u')
})

/** A gate a case holds open: `open` waits on it, the case lets it through by calling `release`. */
function gate(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

/* `docs/specs/undo.md` §10 and D329: a press that must wait is taken and says so at once. `U` and the toast's Undo name the
 * newest standing receipt when they are pressed, and queue behind the write that is out, instead of being dropped. The
 * reversal that goes out is of that receipt, not of whatever the write ahead of it makes newest. */
test('U waits behind a held sale: the receipt it will reverse reads queued, and one reversal of that receipt goes out on release', async ({ page }) => {
  const { store, sell, unsell } = sellableStore()
  const held = gate()
  const wire = await open(page, BOXES, store, () => PRICING, movesOnSale((undo, key) => (undo ? unsell(key) : sell(key))), {
    holdSale: (box, index, undo) => (!undo && `${box}/${index}` === '2/3' ? held.promise : null),
  })
  const undos = () => wire.filter((call) => call.path.endsWith('/sold') && (call.body as { undo?: boolean } | null)?.undo === true)

  const saleReread = page.waitForResponse(/\/inventory\/\d+(\?|$)/)
  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  await saleReread
  const receipt = copyRow(page, CARD_1).locator('.card-locations-undo')
  await expect(receipt, 'the row draws Undo for the sale of Card 1').toBeVisible()

  await copyRow(page, CARD_3).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((call) => call.path === '/inventory/2/3/sold').length, 'the sale of Card 3 is out').toBe(1)

  await page.getByRole('heading', { name: 'Inventory' }).click()
  await page.keyboard.press('u')

  await expect(receipt, 'the receipt U will reverse reads queued, not dropped').toHaveAttribute('data-busy', 'queued')
  await expect(receipt, 'a queued press is taken, so the disabled attribute stays off (the kit marks it aria-disabled)').not.toHaveAttribute('disabled')
  expect(undos(), 'no reversal goes out while the sale ahead of it is still out').toEqual([])

  held.release()
  await expect.poll(() => undos().length, 'the queued U sends its reversal once the sale ahead has saved').toBe(1)
  expect(undos()[0]?.path, 'the reversal is of Card 1, the receipt that was newest when U was pressed').toBe('/inventory/2/1/sold')
})

test('the toast Undo waits behind a held sale the same way: the receipt reads queued, and one reversal goes out on release', async ({ page }) => {
  const { store, sell, unsell } = sellableStore()
  const held = gate()
  const wire = await open(page, BOXES, store, () => PRICING, movesOnSale((undo, key) => (undo ? unsell(key) : sell(key))), {
    holdSale: (box, index, undo) => (!undo && `${box}/${index}` === '2/3' ? held.promise : null),
  })
  const undos = () => wire.filter((call) => call.path.endsWith('/sold') && (call.body as { undo?: boolean } | null)?.undo === true)

  const saleReread = page.waitForResponse(/\/inventory\/\d+(\?|$)/)
  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  await saleReread
  const receipt = copyRow(page, CARD_1).locator('.card-locations-undo')
  await expect(receipt, 'the row draws Undo for the sale of Card 1').toBeVisible()
  await expect(receiptToast(page).filter({ hasText: 'Marked sold' }), 'the sale posts its receipt to the toast stack').toHaveCount(1)

  await copyRow(page, CARD_3).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => wire.filter((call) => call.path === '/inventory/2/3/sold').length, 'the sale of Card 3 is out').toBe(1)

  await receiptToast(page).filter({ hasText: 'Marked sold' }).locator('button.bn-toast-action').click()

  await expect(receipt, 'the receipt the toast will reverse reads queued, not dropped').toHaveAttribute('data-busy', 'queued')
  await expect(receipt, 'a queued press is taken, so the disabled attribute stays off (the kit marks it aria-disabled)').not.toHaveAttribute('disabled')
  expect(undos(), 'no reversal goes out while the sale ahead of it is still out').toEqual([])

  held.release()
  await expect.poll(() => undos().length, 'the queued toast Undo sends its reversal once the sale ahead has saved').toBe(1)
  expect(undos()[0]?.path, 'the reversal is of Card 1, the receipt the toast carries').toBe('/inventory/2/1/sold')
})

test('control: a U pressed while the reversal is out sends nothing, and the next write goes out alone', async ({ page }) => {
  const { store, sell, unsell } = sellableStore()
  const held = gate()
  const wire = await open(page, BOXES, store, () => PRICING, movesOnSale((undo, key) => (undo ? unsell(key) : sell(key))), {
    holdSale: (box, index, undo) => (undo && `${box}/${index}` === '2/1' ? held.promise : null),
  })
  const sold = () => wire.filter((call) => call.path.endsWith('/sold'))

  const saleReread = page.waitForResponse(/\/inventory\/\d+(\?|$)/)
  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  await saleReread
  await expect(copyRow(page, CARD_1).locator('.card-locations-undo')).toBeVisible()

  await page.getByRole('heading', { name: 'Inventory' }).click()
  await page.keyboard.press('u')
  await expect.poll(() => sold().length, 'the reversal is out and held').toBe(2)
  await page.keyboard.press('u')

  held.release()
  await expect(copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }), 'the reversal landed, so Mark sold is back on the row').toBeVisible()

  await copyRow(page, CARD_3).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => sold().length, 'the next write is the third one on the wire').toBe(3)
  expect(sold().map((call) => call.body), 'the second U reversed nothing: sale, reversal, then the next sale alone').toEqual([
    { cid: NO_CID },
    { cid: NO_CID, undo: true },
    { cid: NO_CID },
  ])
})

test('control (D57): a Mark sold on another copy stays refused while a sale is out, and sends nothing', async ({ page }) => {
  const { store, sell } = sellableStore()
  const held = gate()
  const wire = await open(page, BOXES, store, () => PRICING, movesOnSale((undo, key) => (undo ? undefined : sell(key))), {
    holdSale: (box, index, undo) => (!undo && `${box}/${index}` === '2/3' ? held.promise : null),
  })
  const sold = () => wire.filter((call) => call.path.endsWith('/sold'))

  await copyRow(page, CARD_3).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => sold().length, 'the sale of Card 3 is out').toBe(1)
  await expect(copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }), 'D57: one sale at a time, so another copy\'s Mark sold is refused').toBeDisabled()

  held.release()
  await expect(copyRow(page, CARD_3).locator('.card-locations-undo'), 'the held sale landed').toBeVisible()
  expect(sold().map((call) => call.body), 'the refused press sent nothing: one sale on the wire').toEqual([{ cid: NO_CID }])
})

test('the receipt is the undo that survives the rows being replaced', async ({ page }) => {
  const { store, sell } = sellableStore()
  const wire = await open(page, BOXES, store)

  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  sell('2/1')
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()

  /* STEP THE WALK. The copies panel is drawn for whichever card the walk points at, so this
     unmounts the row and its `Undo` with it — and the clock does not stop for that. This is the
     measurement that decides the owner's ruling to keep BOTH controls: without the receipt a
     twenty-second promise would be good only for as long as you stand still. */
  await expandAll(page)
  await page.locator('.browse-row', { hasText: /Not Identified Yet/ }).first().click()
  await expect(page.locator('.inventory-lone')).toBeVisible()
  /* THE ROW IS WHAT WENT, NOT THE PANEL. Since D119 the lone card draws a one-copy group of its
     own, so a count of `.card-locations-owner` no longer says the rows were replaced — the claim
     this case is making is that THIS card's row is gone, which is what it now asserts. */
  await expect(copyRow(page, CARD_1)).toHaveCount(0)

  /* The slot's Undo went with the row it was drawn in; the receipt's did not. */
  await expect(page.locator('.inventory-receipt')).toHaveCount(0)
  const receiptUndo = receiptToast(page).getByRole('button', { name: 'Undo' })
  await expect(receiptUndo).toBeVisible()
  await receiptUndo.click()
  expect(wire.filter((call) => call.path.endsWith('/sold')).map((call) => call.body)).toEqual([
    { cid: NO_CID },
    { cid: NO_CID, undo: true },
  ])
})

test('another device having sold the copy draws a receipt and no undo anywhere', async ({
  page,
}) => {
  const { store, sell } = sellableStore()
  /* `already_sold` IS NOT THIS DEVICE'S SALE (D13: two devices, one store). Answered as a
     success it would offer an Undo, and that Undo would reverse the OTHER device's real sale —
     putting a card back on TCGplayer that a buyer has paid for. */
  const wire = await open(page, BOXES, store, () => PRICING, () => ({
    status: 409,
    body: {
      error: {
        code: 'already_sold',
        message: 'Box 2, card 1 is already sold. Send {"undo": true} to reverse that sale.',
      },
    },
  }))

  const row = copyRow(page, CARD_1)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  sell('2/1')

  /* A sale this device did not make leaves a receipt and nothing to press. It is a toast rather
     than a slot, because the slot has nothing to offer: there is no undo to draw there. */
  await expect(receiptToast(page)).toContainText('Already sold')
  await expect(receiptToast(page)).toContainText(
    'Another device sold this copy first, so nothing was written here.',
  )
  await expect(page.getByRole('button', { name: /Undo/ })).toHaveCount(0)
  // A departed copy draws no state pill (UX-221, S2): the row's own mark is `is-gone` and its struck number.
  await expect(row).toHaveClass(/is-gone/)
  await expect(row.locator('.card-locations-identity-num')).toBeVisible()

  // One request, and no reversal was ever attempted.
  expect(wire.filter((call) => call.path.endsWith('/sold'))).toHaveLength(1)
})

test('a sale the store cannot put back offers no undo, in the row or on the receipt', async ({
  page,
}) => {
  const { store, sell } = sellableStore()
  /* `restores_to: null` is `sold_origin_unknown` seen one step early — the history cannot say
     what state the card was in before the sale, so the route says so at the moment of the sale
     rather than at a tap that would have failed. */
  const wire = await open(page, BOXES, store, () => PRICING, (box, index, undo) => ({
    status: 200,
    body: {
      position: `${box}/${index}`,
      box,
      index,
      undone: undo,
      state: 'sold',
      previous_state: 'identified',
      restores_to: null,
      listing: null,
      card: null,
    },
  }))

  const row = copyRow(page, CARD_1)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  sell('2/1')

  await expect(receiptToast(page)).toContainText('Marked sold')
  /* THE STORE'S REASON STAYS OFF THE SCREEN (UX-207, D196): the receipt says it in words. */
  await expect(receiptToast(page)).toContainText('No undo for this one.')
  await expect(receiptToast(page)).not.toContainText('origin_unknown')
  await expect(page.getByRole('button', { name: /Undo/ })).toHaveCount(0)
  // A departed copy draws no state pill (UX-221, S2): the row's own mark is `is-gone` and its struck number.
  await expect(row).toHaveClass(/is-gone/)
  await expect(row.locator('.card-locations-identity-num')).toBeVisible()
  expect(wire.filter((call) => call.path.endsWith('/sold'))).toHaveLength(1)
})

test('the retirement keeps its panel, because the reason is the write', async ({ page }) => {
  await open(page)

  /* D57 IS ABOUT ONE OF THE TWO DOORS AND THIS IS THE OTHER. The asymmetry is the ruling: a
     retirement without a reason is refused, so the four reason buttons are not an
     acknowledgement to dismiss, they are the only input the write has. */
  await copyRow(page, CARD_1).getByRole('button', { name: 'Retire' }).click()
  /* The panel is portalled out of the view and focus-trapped now; what it still is, is a modal
     dialog over a scrim with the four reasons in it, and none of that is optional. */
  await expect(page.locator('.bn-scrim')).toHaveCount(1)
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.locator('.inventory-retire-reasons')).toBeVisible()
})

test('over the Retire dialog, Tab reaches the presses of the standing messages, and still nothing of the page behind', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const dialog = await openCopyDialog(page, 'Retire', 9)
  await settleAnimations(page)
  await raiseReceipt(page)
  await raiseRefusal(page)

  /* Where each stop of one long round stands. */
  const stopped = () =>
    page.evaluate(() => {
      const at = document.activeElement
      if (at?.closest('[role="dialog"]')) return 'dialog'
      const message = at?.closest('.bn-toasts .bn-toast')
      if (!message) return `behind: ${at?.tagName} ${at?.getAttribute('aria-label') ?? ''}`
      const kind = message.classList.contains('bn-toast-refusal') ? 'refusal' : 'receipt'
      return `${kind} ${at?.classList.contains('bn-toast-close') ? 'Dismiss' : (at?.textContent ?? '').trim()}`
    })
  for (const key of ['Tab', 'Shift+Tab']) {
    const stops: string[] = []
    for (let press = 0; press < 24; press += 1) {
      await page.keyboard.press(key)
      stops.push(await stopped())
    }
    expect(stops.filter((stop) => stop.startsWith('behind')), `${key} left the dialog for the page behind`).toEqual([])
    for (const reached of ['refusal Dismiss', 'receipt Dismiss']) expect.soft(stops, `${key} never reaches the ${reached}`).toContain(reached)
    expect.soft(stops.some((stop) => stop.startsWith('receipt Undo')), `${key} never reaches the receipt’s Undo`).toBe(true)
    /* The round goes back into the dialog after the messages. */
    expect.soft(stops.slice(-12), `${key} does not come back into the dialog`).toContain('dialog')
  }

  /* A dismissed toast keeps a blank box, marked `data-leaving`, while another toast stands. */
  const refusal = page.locator('.bn-toasts .bn-toast-refusal:not([data-leaving])')
  for (let press = 0; press < 24 && (await stopped()) !== 'refusal Dismiss'; press += 1) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(refusal, 'Enter on the reached Dismiss left the refusal standing').toHaveCount(0)
  await expect(dialog, 'dismissing the message by keyboard closed the dialog').toBeVisible()
  /* The panel takes the focus of the message that went, not its first control: there the next Enter would close it. */
  await expect.soft(dialog, 'with a receipt standing, the dismissed refusal did not leave focus on the dialog').toBeFocused()
  /* The last message goes the same way. */
  for (let press = 0; press < 24 && (await stopped()) !== 'receipt Dismiss'; press += 1) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('.bn-toasts .bn-toast:not([data-leaving])'), 'Enter on the reached Dismiss left the receipt standing').toHaveCount(0)
  await expect(dialog, 'with no message left, the dismissed receipt did not leave focus on the dialog').toBeFocused()
})

/* A message's words are the browser's own, to drag over and copy. Its buttons, and the blank box that a pressed one
 * leaves for a moment, take a press without taking the focus. */
test('a drag over a message’s words selects them, and a press on the box a pressed message left takes no focus', async ({ page }) => {
  await page.clock.install({ time: new Date('2030-01-01T10:00:00') })
  await setViewport(page, { width: 1440, height: 900 })
  const dialog = await openCopyDialog(page, 'Retire', 9)
  await settleAnimations(page)
  await raiseReceipt(page)
  await raiseRefusal(page)
  /* Held still, so the box that the pressed message leaves still takes presses at the second one. */
  await page.clock.pauseAt(new Date('2030-01-01T10:05:00'))

  const refusal = page.locator('.bn-toasts .bn-toast-refusal')
  const words = (await refusal.locator('.bn-toast-title').boundingBox())!
  const middle = words.y + words.height / 2
  await page.mouse.move(words.x + 1, middle)
  await page.mouse.down()
  await page.mouse.move(words.x + words.width - 1, middle, { steps: 8 })
  await page.mouse.up()
  expect.soft(await page.evaluate(() => window.getSelection()?.toString() ?? ''), 'a drag over a message’s words selects nothing').toContain('Nothing was paid for')

  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  await cancel.focus()
  const dismiss = (await refusal.getByRole('button', { name: 'Dismiss' }).boundingBox())!
  await page.mouse.click(dismiss.x + dismiss.width / 2, dismiss.y + dismiss.height / 2)
  await expect(refusal, 'the pressed refusal keeps no guarded box, so nothing is tested').toHaveAttribute('data-guard')
  await expect.soft(cancel, 'the press on Dismiss took the focus').toBeFocused()
  await cancel.focus()
  await page.mouse.click(words.x + words.width / 2, middle)
  await expect(cancel, 'a press on the box that the pressed message left took the focus').toBeFocused()
})

// ----------------------------------- the master set: a fifth reason, and the receipt's take-off line
// (docs/specs/master-set.md, sections 4 and 5)

/** One `MasterTakeOff` answer, as `server.ts` types it. `press` is true only where a press is offered. */
const TAKE = (state: string, over: Record<string, unknown> = {}) => ({
  state,
  sku: '8937200',
  excess: 2,
  taken_off: 0,
  stamp: null,
  failure: null,
  press: state === 'offered' || state === 'failed',
  ...over,
})

/** What `POST /inventory/<box>/<index>/retire` answers for a `master_set` pull: reversible, with its take-off. */
function masterPull(take: Record<string, unknown>): { status: number; body: unknown } {
  return {
    status: 200,
    body: {
      position: '2/1',
      box: 2,
      index: 1,
      undone: false,
      state: 'retired',
      previous_state: 'identified',
      reason: 'master_set',
      restores_to: 'identified',
      listing: null,
      card: null,
      take_off: take,
    },
  }
}

/** Retire a copy for the master set: the Retire control, then the fifth reason. */
async function pullForMasterSet(page: Page, place: string = CARD_1): Promise<void> {
  await copyRow(page, place).getByRole('button', { name: 'Retire' }).click()
  await page.locator('.inventory-retire-reason', { hasText: 'Master set' }).click()
}

/** The take-off press's answer when TCGplayer accepts the copies: the card's state and the check the send names. */
const ACCEPTED = {
  status: 200,
  body: { take_off: TAKE('on_its_way', { taken_off: 2, press: false }), send: { check_after: '2026-10-27T13:00:00+00:00' } },
}

/* A PRESS A LINE HIDES WHILE ITS MESSAGE STAYS HANDS ITS FOCUS ON. Under the keys sheet, a focus that drops reaches the page behind it. */
test('the take-off press that its answer hides does not drop the focus to the page behind the open sheet', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, BOXES, STORE, () => PRICING, SALE, { retire: () => masterPull(TAKE('offered')), takeOff: async () => ACCEPTED })
  await pullForMasterSet(page)
  const toast = receiptToast(page)
  const press = toast.getByRole('button', { name: /take it off tcgplayer/i })
  await expect(press).toBeVisible()
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog')).toBeVisible()
  await press.focus()
  await expect(press, 'control: the press holds the focus').toBeFocused()

  await page.keyboard.press('Enter')

  await expect(toast.locator('.bn-toast-line-state:not([data-off])'), 'control: the answer is in the line').toContainText('TCGplayer accepted')
  await expect(press, 'control: the answer hid the press').toBeHidden()
  expect(await focusUnderDialog(page), 'the hidden press dropped the focus').toBe('the dialog or a message')
})

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`the retire dialog offers five reasons, and Master set spans the last row, at ${width} in ${theme}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await open(page)
      await copyRow(page, CARD_1).getByRole('button', { name: 'Retire' }).click()

      const reasons = page.locator('.inventory-retire-reason')
      await expect(reasons).toHaveCount(5)
      await expect(reasons.nth(4)).toContainText('Master set')
      await expect.soft(reasons, 'a reason tile explains itself under its word').toHaveText(['Removed', 'Damaged', 'Lost', 'Given away', 'Master set'], { useInnerText: true })
      /* The theme's soft shadow is no edge: its ring is near clear, and the tile's foot is lost in it. */
      const edged = await reasons.evaluateAll((tiles) =>
        tiles.map((tile) => {
          const style = getComputedStyle(tile)
          const line = (width: string, kind: string, color: string) => parseFloat(width) >= 1 && kind !== 'none' && !/, 0\)$|transparent/.test(color)
          return line(style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor) || line(style.outlineWidth, style.outlineStyle, style.outlineColor)
        }),
      )
      expect.soft(edged, 'these reason tiles have no edge').toEqual([true, true, true, true, true])
      // ONLY THE ODD LAST REASON IS WIDE: the four before it keep their places, two to a row.
      await expect(reasons.nth(4)).toHaveAttribute('data-wide', '')
      expect(await reasons.nth(3).getAttribute('data-wide')).toBeNull()
      // THE SPAN: Master set starts the row at the left edge and is wider than one column.
      const first = await reasons.nth(0).boundingBox()
      const last = await reasons.nth(4).boundingBox()
      expect(first && last, 'both reasons are drawn').toBeTruthy()
      expect(last!.x, 'Master set starts at the left edge of its row').toBeCloseTo(first!.x, 0)
      expect(last!.y, 'Master set sits on a row of its own').toBeGreaterThan(first!.y)
      expect(last!.width, 'Master set spans the whole row').toBeGreaterThan(first!.width * 1.5)
    })

    for (const [answer, take, says] of [
      ['sent', ACCEPTED, 'TCGplayer accepted: 2 copies'],
      ['failed', { status: 200, body: { take_off: TAKE('failed', { failure: 'TCGplayer refused the push.' }) } }, 'TCGplayer did not take it'],
      ['unconfirmed', { status: 409, body: { error: { code: 'send_unknown', message: 'TCGplayer did not answer.' } } }, 'TCGplayer did not confirm the take-off, so it may have gone.'],
    ] as const) {
      test(`the receipt's toast and its Undo keep still through offer, a held press, and ${answer}, at ${width} in ${theme}`, async ({
        page,
      }) => {
        await setViewport(page, { width, height: 900 })
        await page.emulateMedia({ colorScheme: theme })
        let release!: () => void
        const held = new Promise<void>((done) => {
          release = done
        })
        await open(page, BOXES, STORE, () => PRICING, SALE, {
          retire: () => masterPull(TAKE('offered')),
          takeOff: async () => {
            await held
            return take
          },
        })
        await pullForMasterSet(page)

        const toast = receiptToast(page)
        const press = toast.getByRole('button', { name: /take it off tcgplayer/i })
        await expect(press).toBeVisible()
        await settleMotion(page)
        const offer = [await toast.boundingBox(), await toast.getByRole('button', { name: 'Undo' }).boundingBox()]

        await press.click()
        await expect(toast.locator('.bn-toast-line-state:not([data-off]) .bn-toast-action[data-busy="true"]')).toHaveCount(1)
        await settleMotion(page)
        const busy = [await toast.boundingBox(), await toast.getByRole('button', { name: 'Undo' }).boundingBox()]

        release()
        await expect(toast.locator('.bn-toast-line-state:not([data-off])')).toContainText(says)
        if (answer === 'failed') await expect(toast.getByRole('button', { name: 'Try again' })).toBeVisible()
        await settleMotion(page)
        const answered = [await toast.boundingBox(), await toast.getByRole('button', { name: 'Undo' }).boundingBox()]

        expect(busy.every((box, at) => sameBox(box, offer[at] ?? null)), 'the press leaves the toast and Undo where they were').toBe(true)
        expect(answered.every((box, at) => sameBox(box, offer[at] ?? null)), `the ${answer} answer leaves the toast and Undo where they were`).toBe(true)
      })
    }

    test(`the toast outlives its 20 seconds while the take-off press runs, and the answer then stands for a full window, at ${width} in ${theme}`, async ({
      page,
    }) => {
      await setViewport(page, { width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      // THE CLOCK IS FAKED AND ONLY EVER ADVANCED (see `brand.spec.ts`): it keeps real pace until a `runFor` jumps it.
      await page.clock.install()
      let release!: () => void
      const held = new Promise<void>((done) => {
        release = done
      })
      await open(page, BOXES, STORE, () => PRICING, SALE, {
        retire: () => masterPull(TAKE('offered')),
        takeOff: async () => {
          await held
          return ACCEPTED
        },
      })
      await pullForMasterSet(page)
      const toast = receiptToast(page)
      await toast.getByRole('button', { name: /take it off tcgplayer/i }).click()
      await expect(toast.locator('.bn-toast-line-state:not([data-off]) .bn-toast-action[data-busy="true"]')).toHaveCount(1)

      // THE WINDOW IS 20 SECONDS (UNDO_WINDOW_MS, Inventory.tsx). A press still running past it keeps the toast.
      await page.clock.runFor(25_000)
      await expect(toast).toHaveCount(1)
      await expect(toast.locator('.bn-toast-line-state:not([data-off]) .bn-toast-action[data-busy="true"]')).toHaveCount(1)

      release()
      await expect(toast.locator('.bn-toast-line-state:not([data-off])')).toContainText('TCGplayer accepted: 2 copies')
      // THE ANSWER STANDS FOR A FULL WINDOW FROM ITS OWN ANSWER: 19 seconds on, it is still there...
      await page.clock.runFor(19_000)
      await expect(toast).toHaveCount(1)
      // ...and two seconds on, it has faded.
      await page.clock.runFor(2_000)
      await expect(toast).toHaveCount(0)
    })

    for (const [state, sentence] of [
      ['matches', 'TCGplayer already lists only what you hold.'],
      ['on_its_way', 'The take-off is on its way to TCGplayer.'],
      ['no_session', 'TCGplayer is not signed in'],
    ] as const) {
      test(`a master-set pull whose take-off is ${state} offers no take-off press on the receipt, at ${width} in ${theme}`, async ({ page }) => {
        await setViewport(page, { width, height: 900 })
        await page.emulateMedia({ colorScheme: theme })
        // NO `takeOff` HANDLER: a press that did reach the server would meet the seal and fail the case.
        await open(page, BOXES, STORE, () => PRICING, SALE, { retire: () => masterPull(TAKE(state, { press: false })) })
        await pullForMasterSet(page)

        const toast = receiptToast(page)
        await expect(toast.locator('.bn-toast-line-state:not([data-off])')).toContainText(sentence)
        await expect(toast.getByRole('button', { name: /take it off|try again/i })).toHaveCount(0)
        await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible()
      })
    }
  }
}

/* THE SIGN-IN ON THE RETIRE RECEIPT. A missing one comes with the pull (`no_session`); an expired one refuses the take-off press. */
test('a master-set pull that waits on the sign-in offers the sign-in press, and the take-off press is back after a save', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, { retire: () => masterPull(TAKE('no_session', { press: false })) })
  const saves = await stubSignIn(page)
  await pullForMasterSet(page)
  const toast = receiptToast(page)
  await expect(toast.getByRole('button', { name: SIGN_IN_PRESS }), 'the receipt offers the sign-in press').toBeVisible()
  await toast.getByRole('button', { name: SIGN_IN_PRESS }).click()
  await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
  await expect(toast.getByRole('button', { name: /take it off tcgplayer/i }), 'the take-off press is back').toBeVisible()
})

/* A SAVE PRESSED ON ANOTHER RECEIPT ANSWERS THIS ONE TOO, and Undo of it says the refusal again. */
test('a sign-in saved from another receipt gives this one its take-off press back, until Undo', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, {
    retire: (box, index) => {
      const answer = masterPull(TAKE('no_session', { press: false }))
      Object.assign(answer.body as object, { position: `${box}/${index}`, box, index })
      return answer
    },
  })
  await stubSignIn(page)
  await pullForMasterSet(page)
  await pullForMasterSet(page, CARD_3)
  const lineOf = (card: string) => receiptToast(page).filter({ hasText: card }).locator('.bn-toast-line-state:not([data-off])')
  await expect(lineOf('Card 1'), 'control: the first receipt waits on the sign-in').toContainText('TCGplayer is not signed in')

  await receiptToast(page).filter({ hasText: 'Card 3' }).getByRole('button', { name: SIGN_IN_PRESS }).click()
  await expect(lineOf('Card 3'), 'control: the pressed receipt offers its take-off').toContainText('Take It Off TCGplayer')
  await expect(lineOf('Card 1'), 'the other receipt still says TCGplayer is not signed in after the save').toContainText('Take It Off TCGplayer')

  await undoSignIn(page)
  await expect(lineOf('Card 1'), 'after Undo the other receipt does not say its refusal again').toContainText('TCGplayer is not signed in')
})

/* ANOTHER DEVICE DRAWS NO PRESS, so the receipt says where the sign-in works. */
test('a master-set pull that waits on the sign-in says to sign in on the Mac, on a device that is not the Mac', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, { retire: () => masterPull(TAKE('no_session', { press: false })) })
  await page.route(/\/session$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on_mac: false, saved_at: null, saved_days_ago: null }) }),
  )
  await pullForMasterSet(page)
  const line = receiptToast(page).locator('.bn-toast-line-state:not([data-off])')
  await expect(line, 'the receipt does not say where to sign in').toContainText('until you sign in on the Mac.')
})

test('a take-off on the receipt refused for an expired sign-in offers the sign-in press', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, {
    retire: () => masterPull(TAKE('offered')),
    takeOff: async () => ({ status: 502, body: { error: { code: 'tcg_session_expired', message: 'Banchi could not read what is live at TCGplayer, so nothing was taken off.' } } }),
  })
  await stubSignIn(page)
  await pullForMasterSet(page)
  const toast = receiptToast(page)
  await toast.getByRole('button', { name: /take it off tcgplayer/i }).click()
  await expect(toast.locator('.bn-toast-line-state:not([data-off])'), 'the receipt says the sign-in is why').toContainText('TCGplayer is not signed in')
  await expect(toast.getByRole('button', { name: SIGN_IN_PRESS }), 'and offers the sign-in press').toBeVisible()
})

/* WHOLE PHOTOGRAPH, NEVER A CROP: BOTH INVENTORY PHOTOGRAPHS DRAW THE WHOLE IMAGE. `cover` cut the card's bottom edge, where
 * its number and rarity sit. A fit that never clips is the cheap check; reading the card's edge
 * needs `detect_card`, which is slow and can refuse. */
test('the preview and the retire dialog draw the whole photograph', async ({ page }) => {
  await open(page)
  await expect(page.locator('.browse-photo')).toHaveCSS('object-fit', 'contain')
  await copyRow(page, CARD_1).getByRole('button', { name: 'Retire' }).click()
  await expect(page.locator('.inventory-confirm-photo')).toHaveCSS('object-fit', 'contain')
})

/* PREVIEWS CROP TO THE CARD (owner ruling after D38). The client always asks `?crop=card`; the
 * server answers the card's region, or the whole frame when the finder finds nothing or the
 * guard (`identify/images.crop_refusal`) refuses. This stub plays both answers: a card-shaped
 * image for the crop, a tall 9/16 frame for the whole photograph. The preview's frame is
 * card-shaped, so a crop must leave NO bars, and a whole photograph must still be drawn whole. */
const CARD_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="630" height="880"><rect width="630" height="880" fill="#ccc"/></svg>'
const FRAME_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600"><rect width="900" height="1600" fill="#222"/></svg>'

/** What `object-fit: contain` actually paints inside the element, against the element's box. */
async function drawnVersusFrame(image: Locator) {
  return image.evaluate((el: HTMLImageElement) => {
    const frame = el.getBoundingClientRect()
    const scale = Math.min(frame.width / el.naturalWidth, frame.height / el.naturalHeight)
    return {
      barsX: frame.width - el.naturalWidth * scale,
      barsY: frame.height - el.naturalHeight * scale,
      natural: [el.naturalWidth, el.naturalHeight],
      fit: getComputedStyle(el).objectFit,
    }
  })
}

for (const [name, answer, cropped] of [
  ['a card with a crop', CARD_SVG, true],
  ['a card the server sends whole', FRAME_SVG, false],
] as const) {
  test(`the preview and the retire dialog ask for the card crop: ${name}`, async ({ page }) => {
    const asked: string[] = []
    await open(page, BOXES, STORE, () => PRICING, SALE, { photoBody: answer, onPhoto: (url) => asked.push(url) })
    const preview = page.locator('.browse-photo')
    await expect(preview).toHaveAttribute('src', /[?&]crop=card(&|$)/)
    await expect.poll(() => preview.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
    const read = await drawnVersusFrame(preview)
    if (cropped) {
      expect(read.barsX, 'no letterbox bars beside a cropped card').toBeLessThanOrEqual(1)
      expect(read.barsY, 'no letterbox bars above a cropped card').toBeLessThanOrEqual(1)
    } else {
      expect(read.fit, 'a whole photograph is still drawn whole').toBe('contain')
      expect(read.natural).toEqual([900, 1600])
    }
    await copyRow(page, CARD_1).getByRole('button', { name: 'Retire' }).click()
    const retire = page.locator('.inventory-confirm-photo')
    await expect(retire).toHaveAttribute('src', /[?&]crop=card(&|$)/)
    expect(asked.length).toBeGreaterThan(0)
    await expectSizedPhoto(retire, 'the retire dialog')
    await page.keyboard.press('Escape')
    await expect(retire).toHaveCount(0)
    await expectSizedPhoto(preview, 'the card page')
    await page.getByRole('button', { name: 'Open the photograph full size' }).click()
    await expectWholePhoto(page.getByRole('dialog', { name: 'The photograph, full size' }).locator('img'), 'the full view')
  })
}

// ------------------------------------------------ the copies are a way back into the walk

/** A SECOND BOX, FORTY CARDS DEEP, holding a third copy of the two-copy SKU at its far end.
 *
 *  D7 keeps every copy at its own position and says nothing about them sharing a box — the
 *  owner's store spreads them — and a walk-to is only worth testing when it changes what the
 *  strip is pointing at.
 *
 *  THE DEPTH IS THE POINT AND NOT DECORATION. The copy is the LAST of forty so that it sits
 *  below the fold of the walk's own scroller, which is the only condition under which "the jump
 *  scrolls to what it landed on" can fail. Against a one-card box that assertion passes whatever
 *  the code does — and this fixture was one card until the mutation run proved exactly that.
 *
 *  The thirty-nine in front of it carry no SKU, so `GET /search` puts them in no group and the
 *  copies list stays three rows: they are the length of the box and nothing else. */
const SPARES: Cards = Object.fromEntries(
  Array.from({ length: 40 }, (_, at) => {
    const index = at + 1
    const isCopy = index === 40
    return [
      `7/${index}`,
      card({
        index,
        state: 'identified',
        name: isCopy ? 'Thievul' : `Filler ${index}`,
        sku: isCopy ? '8937370' : null,
        section: 1,
        sectionStart: 1,
        sectionEnd: 40,
        box: 7,
        boxName: 'ME01 spares',
        boxTotal: 40,
      }),
    ]
  }),
)

const ELSEWHERE: Cards = { ...CARDS, ...SPARES }

/** Where the third copy sits — named once, because three assertions and a button label read it. */
const FAR = 'Box 7, Section 1, Card 40'
/* D218: `Walk to ${FAR}` is an aria-label — a sentence built AROUND the server's label — so it
   reads through `sayPlace` (`CardLocations.tsx`'s `OwnerRows`) the same way the sale toast
   does. `.card-locations-identity`'s OWN aria-label stays raw (D41's one exception, verbatim), which is
   why FAR itself is untouched and only the button's name below uses the spoken form. */
const FAR_SPOKEN = 'Box 7, Section 1, Card 40'

const TWO_BOXES = {
  boxes: [
    ...BOXES.boxes,
    {
      box: 7,
      name: 'ME01 spares',
      sections: [1],
      state: 'open',
      capacity: null,
      fill: 40,
      next_index: 41,
      cards: 40,
      sold: 0,
      retired: 0,
      listed: 0,
      moved: 0,
      layout_token: 'tok-7-a',
      sections_detail: [{ section: 1, start: 1, end: 40, count: 40, div: '1' }],
    },
  ],
}

const ACROSS: Store = { cards: ELSEWHERE, search: (query) => searchAnswer(query, ELSEWHERE) }

test('a copy in another box is reached by pressing its position, and the walk goes there', async ({
  page,
}) => {
  /* `?box=2`: the rail sorts by the hand and cards on hand now (D132), and box 7 holds more —
     this case is about the walk-to, so it starts where it always started, by the deep link. */
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })

  /* Three copies of one SKU in two boxes, and the walk is standing on the first. The row it is
     standing on offers no walk-to — it is already here — which is what makes the button that
     does appear unambiguous about where it goes. */
  const rows = page.locator('.card-locations-owner .card-locations-row')
  await expect(rows).toHaveCount(3)
  await expect(page.getByRole('button', { name: 'Walk to Box 2, Section 1, Card 1' })).toHaveCount(0)

  await page.getByRole('button', { name: `Walk to ${FAR_SPOKEN}` }).click()

  /* THE BOX, THE CARD AND THE PHOTOGRAPH ALL FOLLOW, which is the whole of the feature: every
     one of them is drawn for whatever the walk points at, so moving the mark is the only thing
     the press has to do. */
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 spares/)
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')).toHaveAttribute('aria-label', FAR)
  await expect(page.locator('.browse-photo')).toHaveAttribute('src', /\/photo\/7\/40(\?|$)/)

  /* THE LANDING'S SECTION IS OPEN AND THE MARK IS WHERE IT CAN BE SEEN, in a box that arrived
     collapsed like every other and is forty rows deep. Both halves are the jump's own work: it
     opens the landing's section in the same pass it moves the mark, which is what leaves a
     rendered row for the scroll effect to find — that effect runs a commit earlier than the
     mark-is-never-hidden rule and does not depend on the folds, so a jump that left the opening
     to it would land forty rows down a scroller showing the top of the box. */
  const landed = page.locator('.browse-row[aria-current="true"]')
  await expect(landed).toBeVisible()
  await expect(landed).toBeInViewport()

  /* And the offer is now the other way round: the copy just left has one, the copy landed on
     does not. */
  await expect(page.getByRole('button', { name: 'Walk to Box 2, Section 1, Card 1' })).toBeVisible()
  await expect(page.getByRole('button', { name: `Walk to ${FAR_SPOKEN}` })).toHaveCount(0)
})

/* D218: `CardLocations.tsx:OwnerRows`'s "Walk to" button composes a sentence AROUND the
 * server's `Position.label` — this is `sayPlace`'s own site, moved into `position.ts` so
 * `Inventory.tsx`'s toast and this button read the same function. No U+00B7 (the middle dot)
 * or U+2022 (bullet) may survive into the accessible name. */
test('the walk-to button speaks the place, and never types the server\'s middle dot', async ({
  page,
}) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })

  const goTo = page.getByRole('button', { name: `Walk to ${FAR_SPOKEN}` })
  const name = await goTo.getAttribute('aria-label')
  expect(name).not.toMatch(/[·•]/)
  expect(name).toBe(`Walk to ${FAR_SPOKEN}`)
})

test('a walk-to scrolls the walk and never the page — the top bars stay put', async ({
  page,
}) => {
  /* THE OWNER'S REPORT, 2026-08-29: "picking from a copy of a card moves the screen down a
     little to where it hides the top bars." It did, and by the document's whole scroll range.

     `Element.scrollIntoView` scrolls every scrollable ancestor and the last one is the
     document — and `.browse-map` is `position: sticky`, so scrolling the page cannot move a
     row inside it. The browser computed a delta from the row's geometry, spent it on the page,
     and the row did not move: the press revealed nothing and cost the nav, the screen's header
     and the search field. `BoxBrowse.tsx:scrollWithin` is the fix and carries the argument.

     MEASURED BEFORE AND AFTER RATHER THAN ASSERTED AS A CLASS NAME. Against the old code this
     case reads y 0 -> 280 with the nav at -280; the assertion is that the press moves the page
     by nothing at all, which is the only version of it a later refactor cannot satisfy by
     accident. */
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })

  /* THE PAGE IS AT REST AND THE PRESS IS DISPATCHED RATHER THAN CLICKED. Playwright's own
     `.click()` scrolls its target into view first, which is a page scroll this test cannot tell
     from the app's — and it is the reason the first attempt at this measurement read 280 both
     before and after and proved nothing. */
  const at = () => page.evaluate(() => window.scrollY)
  const navTop = () =>
    page.evaluate(() => document.querySelector('.app-nav')?.getBoundingClientRect().top ?? null)

  expect(await at()).toBe(0)
  expect(await navTop()).toBe(0)

  await page
    .getByRole('button', { name: `Walk to ${FAR_SPOKEN}` })
    .evaluate((button: HTMLElement) => button.click())

  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 spares/)

  /* THE PAGE HAS NOT MOVED, AND THE CARD ASKED FOR IS ON SCREEN ANYWAY — both halves, because
     either alone is satisfiable by doing the wrong thing. A screen that scrolled nothing and
     landed nowhere would pass the first; the old code passed the second. */
  expect(await at()).toBe(0)
  expect(await navTop()).toBe(0)
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')).toHaveAttribute('aria-label', FAR)
  await expect(page.locator('.browse-row[aria-current="true"]')).toBeInViewport()
})

test('a filtered walk gives up the filter rather than swallowing the jump', async ({ page }) => {
  /* THE ONE WAY THE COPIES AND THE WALK CAN DISAGREE ABOUT WHAT EXISTS. `do_search` renders a
     SKU's group WHOLE — every copy, including ones that did not match — so a copy of a matched
     SKU is always in the walk's own filter. The `sku: null` group is the exception and is built
     from the cards that matched THEMSELVES, and a named, never-emitted card is most of this
     store today. This stub is that shape: the query answers with the group minus the copy in
     box 7.

     WITHOUT THE GUARD THIS LANDS ON THE WRONG CARD, SILENTLY. The two follows-the-filter effects
     move the mark to the first visible row whenever the selection is not among them, so the
     press would draw some other card's photograph under some other card's position with nothing
     saying the one asked for was not reached. */
  await open(page, TWO_BOXES, {
    cards: ELSEWHERE,
    search: (query) => {
      const answer = searchAnswer(query, ELSEWHERE)
      if (query.trim().toLowerCase() !== 'me01') return answer
      return {
        query,
        groups: answer.groups.map((group) => ({
          ...group,
          copies: group.copies.filter((copy) => copy.key !== '7/40'),
        })),
      }
    },
  })

  await page.locator('.search-field-input').fill('ME01')

  /* The filter reaches box 2 alone. Box 7 keeps a cell — the rail says what a query did to
     EVERY box now, which is a different answer to "where else could this be" — but it is not a
     box the filtered walk can be taken to: its cell is disabled, and only box 2 carries a match
     count. What must not happen is a row of box 7's in the walk, and there is none. */
  const cells = page.locator('.browse-boxcell')
  await expect(cells).toHaveCount(2)
  await expect(page.getByRole('button', { name: /^ME01 commons/ })).toBeEnabled()
  await expect(page.getByRole('button', { name: /^ME01 spares/ })).toBeDisabled()

  await page.getByRole('button', { name: `Walk to ${FAR_SPOKEN}` }).click()

  /* THE CARD ASKED FOR IS THE CARD REACHED — asserted before anything about the query, because
     this is the claim that matters and the wrong-card landing is what fails it: unguarded, the
     mark falls to the first row the filter still holds and this reads `Box 2 · Section 1 ·
     Card 1` under box 2's photograph. */
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')).toHaveAttribute('aria-label', FAR)
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 spares/)

  // And the query goes, because it was a way of finding the card and the card has been found.
  await expect(page.locator('.search-field-input')).toHaveValue('')

  /* AND THE SECTION IS OPEN UNDERNEATH IT, which is the ordering claim `BoxBrowse.tsx` makes at
     the landing effect: clearing a query fires the collapse-everything effect in the same pass
     the jump lands in, and the jump is declared after it so the open is the final word. Swap the
     two and this row is drawn inside a shut section. */
  await expect(page.locator('.browse-row[aria-current="true"]')).toBeVisible()
})

// ------------------------------------------------------------------- collapsible sections

test('the walk arrives with only the planted selection\'s section open, and the control says which press does what', async ({
  page,
}) => {
  await open(page)

  const folds = page.locator('.browse-sectfold')
  await expect(folds).toHaveCount(2)

  /* THIS TEST USED TO BE `sections start collapsed, and the one holding the selection is open`,
   * and it asserted nth(0) expanded with three rows drawn. That was the bug, not the contract.
   * The loader plants a selection on the first row and an effect opened its section for it, so
   * the screen arrived PARTLY expanded while the control beside it offered `Expand` — the
   * first press expanded, and only the second reached the collapsed list the press was for.
   * Measured on box 1 (3 sections, 53 cards) before the fix: 25 rows on load, 53 after one
   * press, 0 after two. The owner reported it as "you gotta click it once or twice for it to be
   * working right".
   *
   * THE NEW ASSERTION IS STRICTLY STRONGER. The old one pinned one fold open and one shut and
   * said nothing about WHY, so it would have passed just as happily with a render-time override
   * as with an effect. This pins both folds and the row count, which is a state with exactly one
   * cause. The invariant the old behaviour defended — the mark is never on a row nobody can see
   * — did not go anywhere: it is asserted below against a selection that MOVES, which is the
   * only case it was ever about. */
  /* AND THE ANSWER TO IT CHANGED WITH THE REBUILD, WHICH IS A DIFFERENT ANSWER TO THE SAME
   * DEFECT rather than the defect coming back. The walk opens the section its planted selection
   * sits in — the rule this file asserts a few cases down, that the mark is never on a row
   * nobody can see, applied to the first mark as well as to a moved one — and everything else
   * arrives shut. What made the old behaviour a bug was not the open section: it was that the
   * control beside it said `Expand` while a section was already expanded, so the first press
   * did nothing a person could see and the second was the one that worked.
   *
   * SO THE CONTROL IS WHAT IS PINNED HERE, and that is the stronger half of the old assertion:
   * it names the press it is about to perform. One section open, every other shut, and a control
   * that says `Collapse` because collapsing is what pressing it does. */
  /* RE-POINTED (owner's ask: the section list lands collapsed): every section is shut on
     arrival, so the control offers `Expand`, and one press opens all seven rows. */
  await expect(folds.nth(0)).toHaveAttribute('aria-expanded', 'false')
  await expect(folds.nth(1)).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.browse-row')).toHaveCount(0)

  // Case-insensitive on purpose: the copy sweep is the casing guard; these specs check behaviour.
  await expect(page.locator('.browse-quiet').getByText(/^expand$/i)).toBeVisible()
  await page.locator('.browse-quiet').getByText(/^expand$/i).click()
  await expect(page.locator('.browse-row')).toHaveCount(7)
  await page.locator('.browse-quiet').getByText(/^collapse$/i).click()
  await expect(page.locator('.browse-row')).toHaveCount(0)

  /* And nothing is lost by shutting it: the selected card's copies, its photograph and its two
     doors out of inventory are all still drawn beside the list. Only its ROW is folded. */
  await expect(page.locator('.card-locations-owner')).toBeVisible()
})

test('the fold is presentation, never a filter — a step into a shut section opens it', async ({
  page,
}) => {
  await open(page)

  /* The rule this asserts is the one that keeps every other control working: `visible` is
     untouched by the fold, so End walks to the last card of the BOX and the section it lands in
     opens rather than hiding the mark. */
  await page.locator('.browse-list').focus()
  await page.keyboard.press('End')

  await expect(page.locator('.browse-sectfold').nth(1)).toHaveAttribute('aria-expanded', 'true')
  /* Named rather than numbered. This read `/5/` while the fixture set `card: index`; `card` is
     the slot inside its section now (as the server sends it), so the last row of this box draws
     `Card 2` of section 2 and a digit no longer identifies it. Pyroar is index 5 and nothing
     else, so this pins the same row at least as tightly. */
  await expect(page.locator('.browse-row[aria-current="true"]')).toContainText('Pyroar')
})

test('UX-227 — the walk keeps the row it steps onto in view, down to the last card of a forty-card box', async ({ page }) => {
  /* THE RAIL RAN PAST THE BOTTOM OF THE WINDOW AT REST: it is sticky, but under the page head its
     window-tall height ended below the fold, and the list's last rows with it. A step to the end
     of the box scrolled the list to its end and left the row out of sight. */
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=7' })
  await expandAll(page)
  // The header presses scroll the page to reach each fold; the case is about what End does next.
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.locator('.browse-list').focus()
  await page.keyboard.press('End')
  const current = page.locator('.browse-row[aria-current="true"]')
  await expect(current).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

test('Expand opens every section and Collapse shuts them', async ({ page }) => {
  await open(page)

  /* THE WALK ARRIVES WITH ONE SECTION OPEN — the planted selection's — so the roster begins by
     shutting it. The control names that press rather than offering `Expand` over a screen
     that is already partly expanded, which is the owner's own report and the case above. */
  await expect(page.locator('.browse-row')).toHaveCount(0)

  await page.locator('.browse-quiet').getByText('Expand', { exact: true }).click()
  /* SEVEN ROWS AND FIVE CARDS ON HAND (D58). The walk draws every RECORD the box holds,
     departed ones included — a sold card is still findable, still reversible past its
     twenty-second window, and still where the operator remembers it. What it does not draw
     for one is a number. */
  await expect(page.locator('.browse-row')).toHaveCount(7)

  /* COLLAPSE ALL SHUTS EVERY SECTION, INCLUDING THE ONE HOLDING THE SELECTION.
   *
   * This assertion used to read `toHaveCount(3)` and explained itself as the force-open
   * "which is what makes collapsed-by-default safe rather than hostile". It was neither: the
   * owner reported the fold as clickable and doing nothing, and this was half the reason —
   * `isOpen` re-opened the selected section on every render, so an explicit fold recorded a
   * close that the next paint discarded. A control whose label says `Collapse` and which
   * leaves a section open is not safe, it is lying.
   *
   * The invariant the override carried is real and did not go: the mark must never sit on a
   * row nobody can see. It moved to where it belongs, an effect that opens the landing
   * section when the selection MOVES — asserted below. Navigation is an automatic
   * consequence; folding is an act; they are not decided in the same expression. */
  await page.locator('.browse-quiet').getByText('Collapse', { exact: true }).click()
  await expect(page.locator('.browse-row')).toHaveCount(0)

  await page.locator('.browse-quiet').getByText('Expand', { exact: true }).click()
  await expect(page.locator('.browse-row')).toHaveCount(7)
  await page.locator('.browse-quiet').getByText('Collapse', { exact: true }).click()

  /* ONE PRESS FROM A PARTIAL STATE, which is the other half of the owner's report and the half
   * a collapsed default does not fix on its own. A step into a shut section opens it, so the
   * walk is partly expanded again a single arrow key later — and while the control read
   * `Expand` from there, reaching a collapsed list still cost two presses. It now reads ANY
   * rather than EVERY, so it always names what one press will do. */
  await page.locator('.browse-list').focus()
  await page.keyboard.press('End')
  await expect(page.locator('.browse-row')).toHaveCount(2)

  await expect(page.locator('.browse-quiet').getByText('Collapse', { exact: true })).toBeVisible()
  await page.locator('.browse-quiet').getByText('Collapse', { exact: true }).click()
  await expect(page.locator('.browse-row')).toHaveCount(0)
})

test('a search opens every section holding a match, and clearing it gives the walk back', async ({
  page,
}) => {
  await open(page)
  /* Shut on landing, so what the query opens is the query's doing and nothing else. */
  await expect(page.locator('.browse-row')).toHaveCount(0)

  /* The owner's second ask, verbatim: "i want if i search for a card, all results of that card
   * in whatever/all section/box are expanded (immediately findable)". `ME01` is the set hint —
   * one of the six fields `do_search` matches on — and it reaches copies in BOTH of this box's
   * sections, which is the only shape that can test the ask: a match folded away in a section
   * the walk is not standing in is exactly what "immediately findable" rules out, and a query
   * confined to one section would prove nothing about it. */
  await page.locator('.search-field-input').fill('ME01')

  const folds = page.locator('.browse-sectfold')
  await expect(folds.nth(0)).toHaveAttribute('aria-expanded', 'true')
  await expect(folds.nth(1)).toHaveAttribute('aria-expanded', 'true')
  // Six matches — card 2 carries no SKU, so it is in no group — every one on screen, no press.
  await expect(page.locator('.browse-row')).toHaveCount(6)

  /* AND THE EXPANSION BELONGS TO THE QUERY. Cleared, the walk is back to the state it opens in
     rather than a half-open shape nobody chose — one resting state to learn instead of two.
     The search moved the selection, so that state is the section holding it and nothing else. */
  await page.locator('.search-field-input').fill('')
  await expect(page.locator('.browse-sectfold').nth(0)).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.browse-sectfold').nth(1)).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.browse-row')).toHaveCount(5)
})

test('moving the selection opens the section it lands in, so the mark is never hidden', async ({
  page,
}) => {
  await open(page)

  /* The other half of the fold fix. With everything shut, a key that moves the selection has
   * to open whatever it lands in — otherwise collapsed-by-default would let the walk put the
   * mark on a row nobody can see, which is the failure the old render-time override was
   * written to prevent and the one thing that must survive its removal. */
  await expect(page.locator('.browse-row')).toHaveCount(0)

  await page.locator('.browse-list').focus()
  await page.keyboard.press('ArrowRight')

  await expect(page.locator('.browse-row').first()).toBeVisible()
  await expect(page.locator('.browse-row')).not.toHaveCount(0)
})

// ------------------------------------------------------- two depths on one row (D20, D58)

test('a copy row draws how far into the box AND how far into the section', async ({ page }) => {
  await open(page)

  /* THE OWNER'S SCREENSHOT IS THE ARGUMENT, and it was two rows of one card: `Section 1 · Card
   * 1` with the marker hard left and `Section 3 · Card 1` with it hard right — both of them the
   * FIRST card of their section, drawn as opposite ends of the box. The box scale is the one
   * that misleads at exactly the moment a divider matters, and the owner's ruling was "yes,
   * while retaining box depth too", so the second bar is additive and the first is untouched.
   *
   * Both captions are asserted on the same row, in order, which is what pins them as two scales
   * rather than one replaced by the other. */
  /* THE LENS IS ON EVERY ROW, WHICH IS WHAT D119 BOUGHT. This case used to count two bars — one
     in the location card, one in the list — and the TOTAL is still two for a two-copy card, for
     an entirely different reason. A total cannot tell those apart: two bars on one row and none
     on the other is the same number. So the claim is per row, and the total is asserted after
     it rather than instead of it. */
  const rows = page.locator('.card-locations-owner .card-locations-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).locator('.position-bar')).toHaveCount(1)
  await expect(rows.nth(1).locator('.position-bar')).toHaveCount(1)
  const bars = page.locator('.card-locations-owner .position-bar')
  await expect(bars).toHaveCount(2)

  const first = bars.nth(0).locator('.position-bar-text')
  /* NO "SO FAR" ON THE BOX LINE (owner's ruling, 2026-09-19 — see the case below this one for
     the full argument): `#1 of 5`, not `#1 of 5 so far`. */
  await expect(first.nth(0)).toHaveCount(0)
  /* SETTLED SECTION, SO THE DENOMINATOR IS SLOTS. Section 1 runs 1..3 and the box holds 5, so
     its far bound is a divider with cards behind it: three slots today and three next week —
     said now on the row's own header (`Card 1 of 3`), never restated here (the owner's
     Direction-B build, 2026-09-25), so the card ruler's own caption is omitted. */
  await expect(bars.nth(0).locator('.position-bar-text-section')).toHaveCount(0)
  await expect(rows.nth(0).locator('.card-locations-identity')).toContainText('Card 1 of 3')

  const second = bars.nth(1).locator('.position-bar-text')
  await expect(second.nth(0)).toHaveCount(0)
  await expect(bars.nth(1).locator('.position-bar-text-section')).toHaveCount(0)
  await expect(rows.nth(1).locator('.card-locations-identity')).toContainText('Card 3 of 3')

  /* The section track carries no dividers of its own — a section is not divided by anything,
     and that absence is one of the three cues telling the two scales apart at a glance. */
  await expect(bars.nth(0).locator('.position-bar-sectiontrack .position-bar-segment')).toHaveCount(0)
})

test('the last section of an open box counts what is in it, and the box line drops "so far"', async ({ page }) => {
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Pyroar' }).click()

  /* THE OTHER DENOMINATOR, AND IT IS D20 AT SECTION SCALE. Section 2 is declared 4..5 in a box
   * that holds 5 and is not sealed, so its far bound is the end of an open box: it is where the
   * next capture lands and it will be wider tomorrow. Measured against its fill so far and
   * labelled `so far` — `sectionDepthOf`'s own growing-section word, UNTOUCHED by the ruling
   * below, which is about the BOX line only.
   *
   * NO "SO FAR" ON THE BOX LINE (owner's ruling, 2026-09-19: "this... needs to be removed
   * everywhere it exists" — `#20 of 34` stays). RE-AIMED, NOT DROPPED: this case used to be the
   * guard AGAINST dropping the two words from the box line, reasoning that an open box's own
   * denominator is honestly "so far" while the walk's is not. The owner's later ruling overrides
   * that argument outright — `sentenceOf`'s own `soFar` flag was never wired to `false` by any
   * caller in the first place, so the box line had been reading `so far` unconditionally on
   * EVERY open box, walk included, the whole time; the flag is deleted rather than fixed
   * forward. This case is now the opposite guard: neither line says it again. The owner's
   * second ruling the same evening — "drop it everywhere" — reached the section line too: a
   * growing section reads `card 2 of 2`, a settled one `card 2 of 2 slots`. */
  const bar = page.locator('.card-locations-row.is-current .position-bar')
  await expect(bar.locator('.position-bar-text')).toHaveCount(0)
  /* THE CARD RULER'S OWN CAPTION IS OMITTED HERE (the owner's Direction-B build, 2026-09-25):
     the header now says `Card 2 of 2` once, and this section carries no name, so there is
     nothing left for this caption to say. */
  await expect(bar.locator('.position-bar-text-section')).toHaveCount(0)
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toContainText('Card 2 of 2')
})

test('the card with no group gets both depths too', async ({ page }) => {
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row', { hasText: /Not Identified Yet/ }).first().click()

  /* THE BRANCH THAT NEARLY MISSED OUT — a card with no SKU and no name, which `GET /search`
   * cannot reach at all, so it draws through the lone-copy fallback rather than through a group.
   *
   * ITS TITLE SAID `it is most of the store` UNTIL 2026-09-07, AND THAT HAD STOPPED BEING TRUE.
   * The figure this case was written against — 629 of 682 records captured and never identified,
   * 92% — was measured on the owner's Mac when the pipeline had not yet run over the boxes. Read
   * from `inventory/store.sqlite` on 2026-09-07: 1,625 cards, 1,553 carrying a SKU, 65 with a
   * name and no SKU (which the search reaches BY the name), and **7** with neither. Four tenths
   * of one percent. The branch is a real edge case and is still worth a case; what it is not is
   * the common screen, and a stale measurement arguing for coverage is worth less than the
   * coverage itself. Since D119 it draws a synthesised one-copy group through `CardLocations`,
   * so the bars below are the ROW's, in the same shape every identified card gets. */
  const bar = page.locator('.card-locations-row.is-current .position-bar')
  await expect(bar).toHaveCount(1)
  await expect(bar.locator('.position-bar-text')).toHaveCount(0)
  await expect(bar.locator('.position-bar-text-section')).toHaveCount(0)

  /* AND ITS LABEL IS RANKED, WHICH IS THE HALF THIS CASE DID NOT LOOK AT (D41). This test reaches
   * the lone-copy branch and asserted only the two bars, so the label beside them went on being
   * the raw server string in the utility face — D41's treatment shipped to five sites and this
   * was not one of them. Nothing failed, because nothing here read it. */
  const lone = page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')
  await expect(lone).toHaveCount(1)
  await expect(lone).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 2')
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity-num')).toHaveText('2')
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .is-unparsed')).toHaveCount(0)
})

test('a sold card with no group is ranked too, and its lens keeps the box but loses the mark', async ({ page }) => {
  /* THE THIRD SCREEN THAT RENDERS "ONE COPY AND WHERE IT IS", AND THE ONE D68 MISSED (D41).
   * That entry deleted an empty track captioned `where this sits in the box is not known yet`
   * from the copies list, on the grounds that a bar cannot draw a card that is in no place and
   * that the walk has omitted it since D58 — two screens agreeing about one card. This panel is
   * the third, it kept drawing the bar, and its caption had by then become `no longer in the box`,
   * which is a true sentence under an empty track that still reads as a measurement that failed.
   *
   * BOTH HALVES WERE FOUND BY PRESSING THE BUTTON IN A BROWSER over a real store, not by a spec:
   * every fixture that reaches the lone panel had a live card in it, and every fixture with a
   * departed card had a name and a SKU and so drew a group instead. The two conditions had never
   * been in one record. This case is that record. */
  /* SECTION 1 CARRIES A NAME HERE, WHICH IT DID NOT BEFORE (the owner's report, 2026-09-25):
     the bare section number this test used to pin is dropped from the ruler's own caption, so
     a case with no name would leave the head empty and unable to prove the flex rule below.
     The name is what stays, and it is the fact this fixture now needs to carry it. */
  const departedNamed = card({
    index: 4,
    state: 'sold',
    name: null,
    sku: null,
    section: 1,
    sectionStart: 1,
    sectionEnd: 3,
  })
  const shared = {
    ...CARDS,
    '2/4': { ...departedNamed, place: { ...departedNamed.place, section_name: 'Rares' } },
  }
  await open(page, BOXES, { cards: shared, search: (query) => searchAnswer(query, shared) })
  await expandAll(page)
  await page.locator('.browse-row').nth(3).click()

  /* No name and no SKU, so there is no group to FETCH — the screen never asks, and the stub above
     is the type's, not this case's. That is the branch: this is the lone panel rather than the
     copies list, the same one the case above walks, with the card sold. */
  await expect(page.locator('.inventory-lone')).toHaveCount(1)

  const lone = page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')
  /* SINCE THE OWNER'S BOX-NAME RULING (D259) a departed card keeps the
     place it left (box, section, card within it), its figure struck through; no word and no
     store key. Its accessible name is in the past tense. */
  await expect(lone).toHaveAttribute('aria-label', 'Was at Box 2, Section 1, Card 4')
  /* THE BOX'S NAME RIDES THE FIRST PATH LINE, which is the copies list's own `boxNote` and is
     what every other row on this screen has always drawn (see the departed rows asserted near the
     end of this file, same string). The location card drew it as a separate element beside the
     `LOCATION` label; D119 did not lose it, it moved into the address — and since D132 the name
     LEADS and the index is the note beside it, on every row alike. */
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')).toHaveText('ME01 commonsSection 1: RaresCard 4')
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity-num')).toHaveText('4')
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')).toHaveAttribute('data-departed', 'true')
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .is-unparsed')).toHaveCount(0)

  /* AND THE LENS, DRAWN AS A COPY THAT HAS LEFT (D313, amending D68). This assertion read
     `toHaveCount(0)` until the owner reported the screen shaking under the sale, and what was
     shaking was this: 85px of lens disappearing on the press collapsed the panel by 98 and moved
     131 elements. D68 deleted an EMPTY TRACK captioned `where this sits in the box is not known
     yet` — a measurement that had failed — and what stands here now is not that object. The
     section the copy left is drawn, the caption says `no longer in the box`, the second scale
     says the copy is in none of the section's slots, and the mark that would lie about a
     position is the one thing removed. D68's ruling was about drawing a card where it is not;
     this draws the box, which is still there.
     READ OFF THE ROW SINCE D119, which deleted the location card this used to name. */
  const lens = page.locator('.card-locations-row.is-current .position-bar')
  await expect(lens).toHaveCount(1)
  await expect(lens).toHaveAttribute('data-gone', 'true')
  /* Both scales, both unmarked — the box track and the section track it zooms into. */
  await expect(lens.locator('.position-bar-marker[data-gone]')).toHaveCount(2)

  /* THE CARD RULER'S OWN CAPTION IS RETIRED OUTRIGHT (the owner's Direction-B build,
     2026-09-25): the section's name and the departed state it used to say in words —
     `3 slots · this copy is not in one`, then `Rares · was card 4` — are both said once now,
     on the header above (`RowIdentity`'s own struck figure and `Was at ...` accessible name).
     The old flex-shrink priority between this caption's head and tail (D284's own "the tail
     may clip, never the head") has nothing left to protect: there is no caption left to clip. */
  await expect(lens.locator('.position-bar-text-section')).toHaveCount(0)
})

test('a departed card draws no number, and the cards behind it count past it', async ({
  page,
}) => {
  await open(page)
  await expandAll(page)

  /* D58 ON THE SCREEN. The fixture box holds seven records and two of them have left — card 4
   * sold, card 5 retired — so the box holds five cards and the numbers count those five.
   *
   * THE PAIR IS THE ASSERTION. A departed card must not draw the number it held, because that
   * number now belongs to the card that closed up behind it: draw both and the operator has
   * two `Card 3`s in one box and a way to open the wrong slot. So this reads the left cell of
   * every row in order — the number, or the departed fact where there is no number — and the
   * whole list is the claim rather than any one row of it. */
  /* AND THE OTHER HALF IS D68, WHICH THIS LIST WROTE THE ARGUMENT FOR BEFORE ANYONE READ IT.
   * The two expected values here were the identical string — `Box 2 · departed` twice, in a
   * spec asserting that the walk tells its rows apart — and on the owner's own store 11 of 12
   * departed records sit in a group that does exactly that. The store key is what separates
   * them; `join.departed_label` now ends on it and this cell drops the box, which the walk has
   * already named twice above it and which would otherwise ellipsise the key off the end at
   * 177px into a 169px cell. */
  const slots = page.locator('.browse-row .browse-row-position')
  await expect(slots).toHaveCount(7)
  /* THE FIGURE IS SIGILLED (`#3`) AND A DEPARTED ROW CARRIES ITS STORE KEY INSTEAD — the same
     two facts the old spelling carried, in the register the walk draws numbers in. What must
     hold is what it always was: no departed row shows a slot number, the two departed rows are
     told apart from each other, and the cards behind them count past rather than around. */
  /* A departed row keeps the number of the place it left, struck through (the owner's box-name
     ruling); the rows behind still count past it. */
  await expect(slots).toHaveText(['#1', '#2', '#3', '#4', '#5', '#1', '#2'])

  /* AND THE SECTION KEEPS THEM. A departed record belongs to a real part of a real box, so it
   * sits in the section it sat in rather than under a third heading that is not a section —
   * five rows in section 1, two in section 2. */
  await expect(page.locator('.browse-sectfold')).toHaveCount(2)

  /* THE STORE KEY IS UNTOUCHED AND IS WHAT EVERY WRITE STILL AIMS BY, which is the half of
   * D58 that is invisible on screen and load-bearing everywhere else: the sixth row draws
   * `Card 1` of section 2 and its photograph is still `/photo/2/6`. Nothing was renamed. */
  await page.locator('.browse-row').nth(5).click()
  await expect(page.locator('.browse-photo')).toHaveAttribute('src', /\/photo\/2\/6\?v=cap-6(&|$)/)
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')).toHaveAttribute(
    'aria-label',
    'Box 2, Section 2, Card 1',
  )

  /* A departed card's own panel says where the record belongs and that there is no slot —
   * `join.departed_label`'s string, and the one composer of it. The position bar cannot draw
   * a card that is in no place, so it is absent rather than drawn at zero. */
  await page.locator('.browse-row').nth(3).click()

  /* THE TREATMENT APPLIES, AND THIS CASE USED TO FLOOR THE OPPOSITE (D41). It read the raw
   * string as text and asserted `.card-locations-identity` count ZERO — a floor on the component
   * REFUSING a departed label — and what that refusal actually drew was the pre-D41 plain
   * string: `Box 2 · departed` at 44px in the face the address is drawn in, wrapped onto two
   * lines, in the panel D41 exists to have unwrapped. A sold card was the only card left on
   * this screen rendered the old way, and the owner found it by selling one.
   *
   * WHAT THOSE ASSERTIONS WERE PROTECTING IS THE FIGURE, and it is asserted below unweakened:
   * the guard that refused the label was aimed at the word `departed` being promoted to 44px,
   * and refusing the whole treatment was never the only way to stop that. */
  const panel = page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')
  await expect(panel).toHaveCount(1)
  await expect(panel).toHaveAttribute('aria-label', 'Was at Box 2, Section 1, Card 4')
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .is-unparsed')).toHaveCount(0)
  /* The lens stays and its mark leaves (D313, amending D68) — see the case above for the whole
     argument. What this case is about is the LABEL, and the lens is asserted here only so a
     later change cannot take it away again without one of these two saying so. */
  await expect(page.locator('.card-locations-row.is-current .position-bar[data-gone]')).toHaveCount(1)

  /* NO FIGURE AT ALL, WHICH IS D58 AND D68 IN ONE ASSERTION. D58 refuses the slot number for a
   * card that has left; D68 adds that the store key must not take that number's place. Both are
   * the same statement about this panel — nothing is drawn at `--pos-slot`'s 44px — and the void
   * is what holds the column open in its stead. */
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity-num')).toHaveText('4')
  await expect(page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')).toHaveAttribute('data-departed', 'true')

  /* AND THE STATE AND THE KEY ARE RANKED RATHER THAN LEFT AS A STRING WITH A NOTE UNDER IT.
   * `DEPARTED B2 #4` is the same key/value pair as the `BOX 2` above it and as the `SECTION 1` it
   * stands in for, which is what makes a departed row cost the same two path lines a live one
   * costs. */
  const path = page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')
  await expect(path).toHaveText('ME01 commonsSection 1Card 4')

  /* THE RE-RANK ITSELF IS ASSERTED ON `#/gallery` AND NOT HERE, AND THE MOVE IS D119's (see
   * `gallery.spec.ts`, `a label with no figure re-ranks its path`). `PositionLabel.css`'s rule
   * fires under `lead='path'` alone, and the location card that used to draw this label that way
   * is deleted: the copies list, the order picker and the walk are all `lead='slot'`, so no
   * screen in the product renders the combination any more and a comparison here would measure
   * 11px against 11px and pass for the wrong reason. The kit sheet is the only renderer left,
   * which is where a rule with one renderer has to be asserted. */
})

test('the census greps to the store, and the identity line says what the box holds', async ({
  page,
}) => {
  await open(page)
  await openBoxOps(page)

  /* A LIVE DEFECT THIS CATCHES, FOUND BY LOOKING AT THE SCREEN AND BY NOTHING ELSE. D58 moved
   * the identity line onto `on_hand` — what the box holds — and the two readings shared one
   * local called `fill`, so the CENSUS moved with it: box 3 drew `FILL 29` beside
   * `NEXT INDEX 40` over a store whose `fill` is 39. `BoxOps.tsx` promises in its own comment
   * that these key names grep to `inventory.json`, and 29 is under no key in that file.
   *
   * SO THE PAIR IS THE ASSERTION, on one screen at one moment: the census is the store's own
   * three numbers verbatim, and the identity line is the one the screen divides by. They are
   * equal until a card leaves the box, which is exactly why one variable could serve both and
   * why only a box with a departure can tell them apart. */
  /* THE CENSUS IS A LABELLED FIGURE PER FIELD NOW, and it says more of them than it did — so
     each is read by the label above it rather than by its place in a strip. The numbers are the
     store's own, verbatim, which is the whole of the claim: `Captured` is the record count,
     `Fill` the allocator's high-water mark, and neither is the five the box holds. */
  await expect(censusValue(page, 'Captured')).toHaveText('7')
  await expect(censusValue(page, 'On Hand'), 'the Overview census names the on-hand count On Hand').toHaveText('5')
  await expect(page.locator('.bn-set-census-cell', { hasText: 'Stored' }), 'the Overview census has no Stored cell').toHaveCount(0)
  await expect(censusValue(page, 'Sold')).toHaveText('1')
  await expect(censusValue(page, 'Retired')).toHaveText('1')
  await expect(censusValue(page, 'Fill')).toHaveText('7')
  /* The stored slot mark is not a card number, so no cell draws it. */
  await expect(page.locator('.bn-set-census-cell', { hasText: 'Next capture' })).toHaveCount(0)

  /* THE NOTES UNDER FILL AND NEXT CAPTURE ARE CUT (UX-259, cut list #17): the figures stand on
     their labels, and the store's word "index" is not one of them (D196). */
  await expect(page.locator('.bn-set-census-cell', { hasText: 'Fill' }).locator('.bn-set-census-note')).toHaveCount(0)

  /* Five, not seven: two of the seven records have left. THE CENSUS TRIAD (D41) REACHED THIS
     PANEL — `on hand` is a `bn-stat` figure now, the same primitive `CardLocations`' own three
     figures use, so the assertion reads the figure and its label as the two spans they now
     are rather than one string. */
  await expect(
    page.locator('.boxops-identity-line .boxops-stat', { hasText: 'on hand' }).locator('.bn-stat-value'),
  ).toHaveText('5')
  await expect(
    page.locator('.boxops-identity-line .boxops-stat', { hasText: 'on hand' }).locator('.bn-stat-label'),
  ).toHaveText('on hand')
})

test('the box panel draws its census as bn-stat figures, not the old dotted line', async ({
  page,
}) => {
  /* THE OWNER'S RULING, 2026-09-19: this rail still drew the OLD dotted line — a muted string
     of `label value` parts joined by a CSS `::before` interpunct — while the card pane beside
     it already drew D41's census-triad, three `bn-stat` tiles. This is the receipt for the fix,
     asserted the way a mutation catches a reversion: the OLD markup (`.boxops-identity-part`,
     one interpunct-joined string per fact) must be GONE, and the new one (`.boxops-stat`, a
     `bn-stat-value`/`bn-stat-label` pair per fact) must be there, four figures for this fixture
     box — on hand, sold, retired, captured. Run against a `.bak` of the pre-fix `BoxOps.tsx`/
     `BoxOps.css` (never `git stash`, which is shared with every worktree of this clone), this
     case is RED: the pre-fix panel has zero `.boxops-stat` nodes and four `.boxops-identity-part`
     nodes instead. */
  await open(page)
  await openBoxOps(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Rename' })).toHaveCount(0)

  await expect(page.locator('.boxops-identity-part')).toHaveCount(0)

  const stats = page.locator('.boxops-identity-line .boxops-stat')
  await expect(stats).toHaveCount(4)
  await expect(stats.locator('.bn-stat-value')).toHaveText(['5', '1', '1', '7'])
  await expect(stats.locator('.bn-stat-label')).toHaveText(['on hand', 'sold', 'retired', 'captured'])

  /* No state pill: a box has no lid (`D299`). */
  await expect(page.locator('.boxops-identity .boxops-state')).toHaveCount(0)

  /* AND THE FOUR FIGURES SIT ON ONE ROW AT 1440 — the rail is 300px and this is the width the
     brief named as the floor for it. */
  await setViewport(page, { width: 1440, height: 900 })
  const tops = await stats.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().top))
  expect(new Set(tops.map((t) => Math.round(t))).size).toBe(1)
})

for (const reading of [
  /* Past the recent bound the line names what is that old: a bare "115 days" under Listing-held says nothing. The
     age is the oldest reading among the listings of this box's cards, so it is said as that and never as when the box
     was read. */
  { at: '2026-05-28T12:00:00Z', age: 'far past recent', said: /^(?!.*recent)(?=.*\boldest\b).*\b115 days\b/i },
  { at: '2026-09-20T07:00:00Z', age: 'five hours old', said: /^Recent, 5 hours$/ },
]) {
  test(`the box sheet says a listing reading that is ${reading.age} by its age`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-20T12:00:00Z'))
    await open(page, { boxes: [{ ...BOXES.boxes[0]!, listed: 3 }] }, STORE, () => PRICING, SALE, {
      listings: { '8937370': { sku: '8937370', condition: 'Near Mint', pushed: 0, staged: 0, live: 3, at: reading.at, staged_at: null, live_as_of: reading.at, sold_here: 0, sold_here_at: null } },
    })
    await openBoxOps(page)
    const note = page.locator('.bn-set-census-cell', { hasText: 'Listing-held' }).locator('.bn-set-census-note')
    await expect(note).toHaveText(reading.said)
    /* The hover says what the age is an age of. */
    const bound = note.locator('.boxops-readbound')
    await expect(bound, 'the hover does not say whose listings the age is of').toHaveAttribute('title', /oldest reading among the listings of this box's cards/)
    await expect(bound, 'the hover says the age is of the whole store').not.toHaveAttribute('title', /store-wide/)
    /* The note is one line of its tile, so the tile row keeps its height. */
    for (const width of [1440, 820]) {
      await setViewport(page, { width, height: 900 })
      await settleFonts(page)
      await expect(note).toBeVisible()
      const lines = await note.locator('.boxops-readbound').evaluate((said) => {
        const range = document.createRange()
        range.selectNodeContents(said)
        return new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top))).size
      })
      expect.soft(lines, `the reading line wraps in its tile at ${width}`).toBe(1)
    }
  })
}

// ------------------------------------------------------- the box's operations, as rows (D20)

test('a box has no lid: Manage box offers no seal and no re-open (D299)', async ({
  page,
}) => {
  await open(page)
  await openBoxOps(page)
  /* The owner's ruling, 2026-09-25: "what was the point of sealed boxes? lets kill this". Red
     before the removal: the sheet drew `Seal box` with `freezes at 7`. */
  await expect(page.getByRole('button', { name: /^Seal box/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Re-open box/ })).toHaveCount(0)
  await expect(page.locator('.boxops-sheet')).not.toContainText(/sealed/i)
})

test('the operations are rows on one edge, and the delete is the only bordered one', async ({
  page,
}) => {
  await open(page)
  await openBoxOps(page)

  /* THE DEFECT THIS PREVENTS IS THE ONE THE OWNER SENT A SCREENSHOT OF. These were
     shrink-to-fit chips at 79 / 110 / 109 / 267px inside a 360px column — six widths against a
     list, a meta line and two hairlines that all run the full measure. Asserted as ONE EDGE
     rather than as a width, so the track stays free to be re-cut. */

  /* THE ROSTER RATHER THAN A BARE COUNT, AND THIS FILE EARNED THE CHANGE. `toHaveCount(4)`
     stood here until 2026-09-01, when D83's `Move to box` made it five and turned
     `make design-check` red on main — the commit that added the control touched no file under
     `app/tests/` at all, and nothing on the commit path reads this spec (docs/GATES.md step 7).

     A COUNT CANNOT SAY WHAT MOVED. It failed with `Expected 4, Received 5`, which reports that
     a row appeared without naming it, and it is blind to the failure that matters more: five
     rows where one control has silently replaced another, or one of these going missing while
     a sixth arrives. The roster fails naming both sides, and it is the repair
     `app/tests/cursor.spec.ts` already took when its hand-typed list of routes was found to be
     sweeping three screens it did not know existed — a sweep that walks whatever it finds
     passes for the wrong reason.

     LABELS, NOT ACCESSIBLE NAMES: what belongs here is WHICH controls are drawn and in what
     order, which is D20's own — what the box is called, where its dividers are, whether the lid
     is on, then the two that act on cards rather than on the box. The details riding on them
     (`freezes at 7`, `7 cards`) are each asserted by the case that owns that promise, and
     repeating them here would make one number two tests to edit. */
  /* THE ROSTER IS THE BOX'S OWN OPERATIONS, and the destructive ones are now kept in a group of
     their own rather than mixed in — so this reads the operations group and the danger group
     apart, which is what the screen draws. The order inside each is still pinned: it is D20's
     own — what the box is called, where its dividers are, then the two
     that act on cards rather than on the box. */
  const rows = page.locator('.bn-set-group:not(.bn-set-group-danger) .bn-set-op')
  await expect(rows.locator('.bn-set-op-label')).toHaveText([
    'Rename',
    'Sections',
    'Naming',
    'Claims',
    'Move',
  ])
  await expect(rows).toHaveCount(5)

  /* FULL MEASURE, WHICH IS THE PROPERTY THE OLD LITERAL STOOD FOR. The panel is a sheet rather
     than the foot of the walk's own column, so the walk's left edge is no longer the measure to
     hold them to; every row filling its group is, and it is what stops one of them being read as
     a chip. It is also what the ticked-selection case leans on when it asserts the row does not
     resize as the selection changes. */
  const measures = await rows.evaluateAll((nodes) =>
    nodes.map((node) => {
      const own = node.getBoundingClientRect()
      const held = (node.parentElement as HTMLElement).getBoundingClientRect()
      return { dx: Math.abs(own.x - held.x), dw: Math.abs(own.width - held.width) }
    }),
  )
  expect(measures.length).toBe(5)
  for (const measure of measures) {
    expect(measure.dx).toBeLessThanOrEqual(1)
    expect(measure.dw).toBeLessThanOrEqual(1)
  }

  /* A row is not a chip: `--line` separates and does not enclose, so no row in the roster above
     carries a border of its own. The ink border is spent once, on the bar below them, and that
     step is bigger than it was when the delete was one bordered chip among six.

     THE SWEEP IS OVER `rows`, so an operation added later is held to this claim by arriving
     rather than by somebody remembering to add it — which is why the roster above has to pin
     what `rows` contains. D83's `Move to box` is the first control to reach this loop that way,
     and it passes: it is an `Op`, so it is the same element under the same rule. */
  for (const row of await rows.all()) {
    await expect(row).toHaveCSS('border-top-width', '0px')
    await expect(row).toHaveCSS('border-left-width', '0px')
    await expect(row).toHaveCSS('border-right-width', '0px')
  }

  /* THE DELETE IS SET APART BY BEING SOMEWHERE ELSE AND BY BEING RED, which is the same
     statement the bordered bar made and is measured the same way: against an ordinary row, on
     screen, rather than against a class name. */
  const bar = page.getByRole('button', { name: /^Delete$/ })
  await expect(bar).toHaveCount(1)
  await expect(bar).toHaveAttribute('aria-label', /^Delete$/)
  const ordinary = await rows.first().evaluate((node) => window.getComputedStyle(node).color)
  const danger = await bar.evaluate((node) => window.getComputedStyle(node).color)
  expect(danger, 'the delete is drawn in the same ink as an ordinary operation').not.toBe(ordinary)
  await expect(page.locator('.bn-set-group-danger')).toContainText('Danger')

  /* AND THE BAR IS BORDERED, which is the half of this case's own name that nothing asserted.
     The loop above proves the rows are bare; between them the title claims the delete is the
     ONLY bordered one, and `.boxops-bar` losing its `1px solid var(--ink)` would have left
     every assertion here green while the one step of emphasis this palette allows went
     missing. All four sides, because it encloses — that is the distinction the rows are
     measured against. */
  /* And it opens its own paragraph rather than firing: the press that spends is inside the
     confirmation, which is the case below. */
  await expect(bar).toHaveAttribute('aria-expanded', 'false')

  /* F5 verbiage cut (row 175, DELETE): `no undo` is gone from this caption. The reviewer's own
     reasoning — irreversibility is already signalled twice over, by the red "Danger" heading
     and the bordered row asserted above — holds, and D288's OWN concern (a press that cannot
     be undone keeps its words) is about the button's own label, "Delete", spelled out in
     full above, not this secondary caption. */
  await expect(bar.locator('.bn-set-op-detail')).toHaveCount(0)
})

// ------------------------------------------------------------------------- the mass-select

/* THE LIST CARRIES NO TICKS (D314). Cards for a bulk box action are
   picked inside Manage box, in the sheet of the act that uses them. */
test('the list draws no tick, and Claims states the whole box on its own button', async ({ page }) => {
  await open(page)
  await expandAll(page)
  await expect(page.locator('.browse-row').first()).toBeVisible()
  await expect(page.locator('input[type="checkbox"].browse-rowtick, .browse-secttick, .browse-status-picked')).toHaveCount(0)
  await expect(page.locator('.browse-sectcount')).toHaveCount(0)

  await openBoxOps(page)
  /* SEVEN, not the five on hand: the sweep is over RECORDS, and a departed card's claim is
     as correctable as any other — D58 changed which cards a NUMBER counts, not which cards a
     write reaches. The accessible name is asserted beside the visible one: the label and the
     detail are grid items with no text node between them. */
  const claims = page.getByRole('button', { name: /^Claims/ })
  await expect(claims.locator('.bn-set-op-label')).toHaveText('Claims')
  await expect(claims.locator('.bn-set-op-detail')).toHaveText('7 cards')
  await expect(claims).toHaveAttribute('aria-label', 'Claims, 7 cards')
})

test('the card picker in the Claims sheet starts whole, narrows by card and by section, and refuses none', async ({
  page,
}) => {
  await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  const picker = page.locator('.bn-set-picker')
  await expect(picker.getByRole('button', { name: /^Whole box/i })).toHaveAttribute('aria-pressed', 'true')
  await expect(picker.locator('.bn-set-picker-list')).toHaveCount(0)

  await picker.getByRole('button', { name: 'Some cards' }).click()
  const cards = picker.locator('.bn-set-picker-card input')
  const total = await cards.count()
  expect(total).toBeGreaterThan(1)
  await expect(picker.locator('.bn-set-picker-count')).toHaveText(`${total} of ${total} picked`)

  await cards.nth(0).uncheck()
  await expect(picker.locator('.bn-set-picker-count')).toHaveText(`${total - 1} of ${total} picked`)
  await expect(picker.locator('.bn-set-picker-head input').first()).toHaveJSProperty('indeterminate', true)

  await picker.getByRole('button', { name: 'None' }).click()
  await expect(picker.locator('.bn-set-picker-count')).toHaveText(`0 of ${total} picked`)
  await picker.locator('.bn-set-picker-head input').first().check()
  await expect(picker.locator('.bn-set-picker-head input').first()).toHaveJSProperty('indeterminate', false)
  await picker.getByRole('button', { name: 'None' }).click()

  await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
  expect(await unloadPrevented(page), 'nothing is typed, so nothing asks').toBe(false)
  await page.getByRole('textbox', { name: 'Note' }).fill('x')
  await expect.poll(() => unloadPrevented(page), 'a claim note that is not applied does not hold the page').toBe(true)
  await page.getByRole('button', { name: /^Apply to/ }).click()
  await expect(page.locator('.bn-notice', { hasText: 'Pick at least one card' })).toBeVisible()
  expect(await unloadPrevented(page), 'a refused apply stored nothing, and the note no longer holds the page').toBe(true)
  await page.getByRole('textbox', { name: 'Note' }).fill('')
  await expect.poll(() => unloadPrevented(page), 'a cleared claim note still holds the page').toBe(false)
})

test('the box claim sends only the switched-on fields, over only the cards picked in the sheet', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'Some cards' }).click()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'None' }).click()
  const cards = page.locator('.bn-set-picker-card input')
  await cards.nth(0).check()
  await cards.nth(1).check()

  // Nothing armed yet: an editor that opened with a field on would write to every card in
  // scope on the first press.
  await page.getByRole('button', { name: /^Apply to/ }).click()
  /* The refusal is a notice in the editor rather than a machine line, and it says the same two
     things: switch a field on, and nothing was sent. */
  await expect(page.locator('.bn-notice', { hasText: 'Switch on a field before applying' })).toBeVisible()
  await expect(page.locator('.bn-notice', { hasText: 'Nothing was sent' })).toBeVisible()
  expect(wire.filter((sent) => sent.method === 'PUT')).toHaveLength(0)

  await page.locator('.boxops-claim-row', { hasText: 'SET HINT' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: /set hint/i }).fill('SV09')
  await expect.poll(() => unloadPrevented(page), 'a set hint that is not applied does not hold the page').toBe(true)
  await page.getByRole('button', { name: /^Apply to/ }).click()

  await expect(page.locator('.boxops-receipt')).toBeVisible()
  await expect.poll(() => unloadPrevented(page), 'the applied claim still holds the page').toBe(false)
  const put = wire.find((sent) => sent.method === 'PUT')
  expect(put?.path).toBe('/inventory/2')
  /* Exactly one claim and the two indices. `game`, `variant`, `rarity_claim` and `note` are
     ABSENT rather than null — absent leaves a claim alone and null clears it. */
  expect(put?.body).toEqual({ set_hint: 'SV09', indices: [1, 2], cid: [NO_CID, NO_CID] })
})

/* A run of the answer to a claim correction: its name, when it was made and the cards that wait in it. */
const waitingRun = (run: string, at: string, cards: number) => ({ run, created_at: `${run.slice(0, 10)}T${at}:00-05:00`, cards })

/* A claim a join reads takes the listing off a card, so the receipt says how many wait and has one press to them.
 * It does not name or count several runs: the runs list marks each one that waits and shows them
 * first. The list's address is matched by a pattern, because typed as a string it reads as a roster of screens. */
const RUNS_LIST = /^#\/runs$/
for (const at of [
  {
    name: 'one run',
    runs: [waitingRun('2026-09-12-box2-01', '09:05', 2)],
    says: 'Open their run on Runs and press Join Again under Match.',
    press: 'Open Run of Sep 12',
    href: '#/runs?run=2026-09-12-box2-01&step=join',
    off: 1,
    offSaid: '1 card came off its listing. Misc cards are not listed.',
  },
  {
    /* Made at 6:16 PM Central on Dec 14: the name holds the next day. */
    name: 'one run made in the Central evening',
    runs: [{ run: '2026-12-15-box2-01', created_at: '2026-12-15T00:16:00+00:00', cards: 2 }],
    says: 'Open their run on Runs and press Join Again under Match.',
    press: 'Open Run of Dec 14',
    href: '#/runs?run=2026-12-15-box2-01&step=join',
    off: 2,
    offSaid: '2 cards came off their listings. Misc cards are not listed.',
  },
  {
    name: 'three runs, two of one day',
    runs: [waitingRun('2026-09-13-box2-01', '10:00', 1), waitingRun('2026-09-12-box2-02', '15:30', 2), waitingRun('2026-09-12-box2-01', '09:05', 1)],
    says: 'Open Runs shows the waiting runs at the top. Press Join Again under Match in each.',
    press: 'Open Runs',
    href: RUNS_LIST,
    off: 0,
    offSaid: null,
  },
  {
    name: 'five runs',
    runs: [15, 14, 13, 12, 11].map((day) => waitingRun(`2026-09-${day}-box2-01`, '09:05', 1)),
    says: 'Open Runs shows the waiting runs at the top. Press Join Again under Match in each.',
    press: 'Open Runs',
    href: RUNS_LIST,
    off: 0,
    offSaid: null,
  },
]) {
  test(`a box claim that leaves cards waiting for Join Again says so on its receipt, with one press, over ${at.name}`, async ({ page }) => {
    await open(page)
    const waits = at.runs.reduce((sum, row) => sum + row.cards, 0)
    await page.route(/\/inventory\/\d+$/, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback()
      const body = { box: 2, eligible: 5, applied: 5, unchanged: 0, skipped_terminal: 0, skipped: [], sidecars_rewritten: 5, join_again: waits, join_again_runs: at.runs, listing_off: at.off }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
    await openBoxOps(page)
    await page.getByRole('button', { name: /^Claims/ }).click()
    await page.locator('.boxops-claim-row', { hasText: 'SET HINT' }).getByRole('switch').check()
    await page.getByRole('textbox', { name: /set hint/i }).fill('SV09')
    await page.getByRole('button', { name: /^Apply to/ }).click()
    const receipt = page.locator('.boxops-receipt')
    await expect(receipt).toContainText('5 cards changed')
    await expect.soft(receipt, 'the receipt does not say that cards wait for a join').toContainText(`${waits} cards wait for Join Again.`)
    await expect.soft(receipt, 'the receipt does not say where they are matched').toContainText(at.says)
    if (at.offSaid === null) await expect.soft(receipt, 'the receipt says a card came off its listing when none did').not.toContainText('came off')
    else await expect.soft(receipt, 'the receipt does not say that a card came off its listing').toContainText(at.offSaid)
    const press = receipt.getByRole('link')
    await expect(press, 'the receipt does not have one press').toHaveCount(1)
    await expect(press).toHaveText(at.press)
    await expect(press).toHaveAttribute('href', at.href)
  })
}

/* The sentence the server gives when a ticked place holds another card (`server/capture_server.py`'s `_aim_refusal`, with a sample place). */
const CLAIM_CHANGED_SENTENCE =
  'ME01 commons, Section 1, Card 1 holds a different card than the one on your screen. Nothing was changed. Reload the page and pick the card again.'
const TICKED_1 = 'a1'.repeat(32)
const TICKED_2 = 'a2'.repeat(32)
const CHANGED_1 = 'b1'.repeat(32)
/* A copy of a fixture card at `key` that names its cid, which `card()` leaves off. */
function withCid(cards: Cards, key: string, cid: string): ReturnType<typeof card> {
  const row = cards[key]
  if (row === undefined) throw new Error(`no fixture card at ${key}`)
  return { ...row, cid }
}

test('a ticked card keeps the cid it was ticked on: a card that changed under the sheet refuses the whole claim, on every press', async ({
  page,
}) => {
  /* The sheet draws the box as the page last read it. A card that changes on the server after a tick is not the
     card the person ticked, so the claim names the cid the tick was made on. The refused press reads the box again,
     which draws the new card at position 1; the next press still names the ticked cid, and the server refuses it
     until the person ticks that position again. */
  const store: Store = {
    ...STORE,
    cards: { ...CARDS, '2/1': withCid(CARDS, '2/1', TICKED_1), '2/2': withCid(CARDS, '2/2', TICKED_2) },
  }
  const wire = await open(page, BOXES, store)
  /* The server's aim on a claim: each cid named must be the one the box holds at that index, or nothing is written. */
  await page.route(/\/inventory\/2$/, async (route) => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fallback()
    const body = request.postDataJSON() as { indices: number[]; cid: string[] }
    wire.push({ method: 'PUT', path: new URL(request.url()).pathname, body })
    const changed = body.indices.some(
      (index, at) => (store.cards[`2/${index}`] as { cid?: string } | undefined)?.cid !== body.cid[at],
    )
    if (changed) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'card_changed', message: CLAIM_CHANGED_SENTENCE } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 2,
        eligible: 2,
        applied: 2,
        unchanged: 0,
        skipped_terminal: 2,
        skipped: [{ index: 4, state: 'sold' }],
        sidecars_rewritten: 2,
      }),
    })
  })

  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  const picker = page.locator('.bn-set-picker')
  await picker.getByRole('button', { name: 'Some cards' }).click()
  await picker.getByRole('button', { name: 'None' }).click()
  const cards = page.locator('.bn-set-picker-card input')
  await cards.nth(0).check()
  await cards.nth(1).check()

  /* The card at position 1 changes on the rig after the sheet drew it. Nothing has read the box again yet. */
  store.cards['2/1'] = withCid(store.cards, '2/1', CHANGED_1)
  await page.locator('.boxops-claim-row', { hasText: 'SET HINT' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: /set hint/i }).fill('SV09')
  const apply = page.getByRole('button', { name: /^Apply to/ })
  const puts = () => wire.filter((sent) => sent.method === 'PUT')

  await apply.click()
  await expect(page.getByText(CLAIM_CHANGED_SENTENCE).first(), 'the refusal reaches the person, as the server words it').toBeVisible()
  expect(puts()[0]?.body, 'the first press names each card by the cid it was ticked on').toEqual({
    set_hint: 'SV09',
    indices: [1, 2],
    cid: [TICKED_1, TICKED_2],
  })

  await apply.click()
  await expect.poll(() => puts().length, 'the second press reaches the server').toBe(2)
  expect(puts()[1]?.body, 'the second press still names the cid each card was ticked on, not the one now at position 1').toEqual({
    set_hint: 'SV09',
    indices: [1, 2],
    cid: [TICKED_1, TICKED_2],
  })
  await expect(page.locator('.boxops-receipt'), 'nothing was written, so no receipt').toHaveCount(0)
})

for (const [stepped, more] of [[239, 231], [8, 0]] as const) {
  test(`a box claim that stepped over ${stepped} cards and names 8 says how many more`, async ({ page }) => {
    const skipped = Array.from({ length: 8 }, (_, at) => ({ index: at + 1, state: 'sold' }))
    await open(page, BOXES, STORE, () => PRICING, SALE, {
      boxClaims: (box) => ({
        status: 200,
        body: { box, eligible: 2, applied: 2, unchanged: 0, skipped_terminal: stepped, skipped, sidecars_rewritten: 2 },
      }),
    })
    await openBoxOps(page)
    await page.getByRole('button', { name: /^Claims/ }).click()
    await page.locator('.boxops-claim-row', { hasText: 'SET HINT' }).getByRole('switch').check()
    await page.getByRole('textbox', { name: /set hint/i }).fill('SV09')
    await page.getByRole('button', { name: /^Apply to/ }).click()
    const receipt = page.locator('.boxops-receipt')
    await expect(receipt).toContainText('Stepped over: Thievul sold')
    if (more === 0) await expect(receipt).not.toContainText(/\bmore\b/)
    else await expect(receipt).toContainText(new RegExp(`\\b${more} more\\b`))
  })
}

/* The server names each card it stepped over by its store index alone (`do_put_box_claims`); the screen holds the box's
 * cards, so the receipt says which card that is. */
test('a box claim receipt names the card it stepped over, never its store index', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, {
    boxClaims: (box) => ({
      status: 200,
      body: { box, eligible: 2, applied: 2, unchanged: 0, skipped_terminal: 1, skipped: [{ index: 4, state: 'sold' }], sidecars_rewritten: 2 },
    }),
  })
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.boxops-claim-row', { hasText: 'SET HINT' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: /set hint/i }).fill('SV09')
  await page.getByRole('button', { name: /^Apply to/ }).click()
  const receipt = page.locator('.boxops-receipt')
  await expect(receipt, 'control: the receipt says what changed').toContainText('2 cards changed')
  const said = receipt.locator('.bn-notice')
  await expect(said, 'the receipt does not name the sold card it stepped over').toContainText('Eiscue')
  await expect(said, "the receipt types the store's index").not.toHaveText(/#4 sold/)
})

test('Claims can fix one departed card alone, and Move never lists it', async ({ page }) => {
  const wire = await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  const picker = page.locator('.bn-set-picker')
  await picker.getByRole('button', { name: 'Some cards' }).click()
  await picker.getByRole('button', { name: 'None' }).click()
  const gone = picker.locator('.bn-set-picker-group', { hasText: 'Sold or moved out' })
  await expect(gone).toHaveCount(1)
  await gone.locator('.bn-set-picker-card input').first().check()
  await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: 'Note' }).fill('sold copy')
  await page.getByRole('button', { name: /^Apply to/ }).click()
  const put = wire.find((sent) => sent.method === 'PUT')
  expect(put?.body).toEqual({ note: 'sold copy', indices: [4], cid: [NO_CID] })

})

test('Move lists on-hand cards only', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  await expect(page.locator('.bn-set-picker').getByRole('button', { name: /^Whole box, 5 cards/i })).toBeVisible()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'Some cards' }).click()
  await expect(page.locator('.bn-set-picker-group', { hasText: 'Sold or moved out' })).toHaveCount(0)
})

test('every card picked in the Claims sheet is the whole box and sends no indices key', async ({ page }) => {
  const wire = await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  await expect(page.locator('.bn-set-picker').getByRole('button', { name: /^Whole box, 7 cards/i })).toBeVisible()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'Some cards' }).click()
  await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: 'Note' }).fill('all')
  await page.getByRole('button', { name: /^Apply to/ }).click()
  const put = wire.find((sent) => sent.method === 'PUT')
  expect(put?.body).toEqual({ note: 'all' })
})

/* CLAIMS BY SECTION. A box of 30 + 60 cards, so the picker's own list has to scroll: section 1
   holds indices 1-30 (30 sold), section 2 holds 31-90 (90 retired). The owner corrected 60
   cards of one section by scrolling to them; the Section control below replaces that. Contract
   for the builder: a kit `Select` named "Section" in the Claims sheet, options "Whole box, N
   cards" and "Section S, N cards" (N counts on-hand cards only). */
function longBox() {
  const cards: Cards = {}
  for (let index = 1; index <= 90; index++) {
    const first = index <= 30
    const state = index === 30 ? 'sold' : index === 90 ? 'retired' : 'identified'
    cards[`2/${index}`] = card({
      index,
      state,
      name: `Card ${index}`,
      sku: `9${String(index).padStart(6, '0')}`,
      section: first ? 1 : 2,
      sectionStart: first ? 1 : 31,
      sectionEnd: first ? 30 : 90,
    })
  }
  const boxes = {
    boxes: [
      {
        ...BOXES.boxes[0],
        sections: [1, 31],
        fill: 90,
        next_index: 91,
        cards: 90,
        on_hand: 88,
        sold: 1,
        retired: 1,
        sections_detail: [
          { section: 1, start: 1, end: 30, count: 30 },
          { section: 2, start: 31, end: 90, count: 60 },
        ],
      },
    ],
  }
  return { boxes, store: { cards, search: (query: string) => searchAnswer(query, cards) } as Store }
}

const SECTION_TWO = Array.from({ length: 59 }, (_, n) => 31 + n)

for (const width of [1440, 820]) {
  test.describe(`claims by section at ${width}`, () => {
    test.beforeEach(async ({ page }) => {
      await setViewport(page, { width, height: 900 })
    })

    async function openClaims(page: Page) {
      const { boxes, store } = longBox()
      const wire = await open(page, boxes, store)
      await openBoxOps(page)
      await page.getByRole('button', { name: /^Claims/ }).click()
      return wire
    }
    const sectionControl = (page: Page) => page.locator('.boxops-sheet').getByRole('button', { name: /^Section/ })
    const choose = async (page: Page, name: RegExp) => {
      await sectionControl(page).click()
      await page.locator('.bn-pick-opt', { hasText: name }).click()
    }

    test('picking a section selects exactly its on-hand cards and scrolls them into view', async ({ page }) => {
      await openClaims(page)
      await choose(page, /Section 2.*59 Cards/)
      const picker = page.locator('.bn-set-picker')
      await expect(picker.locator('.bn-set-picker-count')).toHaveText('59 of 88 picked')
      const boxes = picker.locator('.bn-set-picker-card input')
      await expect(picker.locator('.bn-set-picker-card input:checked')).toHaveCount(59)
      // Sold and retired never ride along: Card 30 (sold) is not on hand, so Card 31 is the 30th box.
      await expect(boxes.nth(29)).toBeChecked()
      await expect(boxes.nth(28)).not.toBeChecked()
      await expect(picker.locator('.bn-set-picker-group', { hasText: 'Section 2' }).locator('.bn-set-picker-card').first()).toBeInViewport()
      expect(await page.locator('.bn-set-picker-list').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    })

    test("applying with a section picked writes only that section's positions", async ({ page }) => {
      const wire = await openClaims(page)
      await choose(page, /Section 2.*59 Cards/)
      await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
      await page.getByRole('textbox', { name: 'Note' }).fill('wb1 r1')
      await page.getByRole('button', { name: /^Apply to/ }).click()
      const put = wire.find((sent) => sent.method === 'PUT')
      expect(put?.body).toEqual({ note: 'wb1 r1', indices: SECTION_TWO, cid: SECTION_TWO.map(() => NO_CID) })
    })

    test("whole box keeps today's behavior: no indices key", async ({ page }) => {
      const wire = await openClaims(page)
      await choose(page, /Section 2.*59 Cards/)
      await choose(page, /^Whole box/i)
      await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
      await page.getByRole('textbox', { name: 'Note' }).fill('all')
      await page.getByRole('button', { name: /^Apply to/ }).click()
      const put = wire.find((sent) => sent.method === 'PUT')
      expect(put?.body).toEqual({ note: 'all' })
    })

    test('picking a section moves nothing but the deliberate scroll', async ({ page }) => {
      await openClaims(page)
      const control = sectionControl(page)
      await expect(control).toBeVisible()
      const sheet = page.locator('.boxops-sheet')
      const before = {
        control: await control.boundingBox(),
        scroll: await sheet.evaluate((el) => el.scrollTop),
      }
      await choose(page, /Section 2.*59 Cards/)
      await expect(page.locator('.bn-set-picker-count')).toHaveText('59 of 88 picked')
      const after = {
        control: await control.boundingBox(),
        scroll: await sheet.evaluate((el) => el.scrollTop),
      }
      expect(after.control).toEqual(before.control)
      expect(after.scroll).toBe(before.scroll)
    })
  })
}

test('Move on two cards picked in the sheet sends exactly those indices', async ({ page }) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  const sent: { path: string; body: unknown }[] = []
  await page.route(/\/inventory\/\d+\/move$/, async (route) => {
    sent.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ box: 2, to_box: 7, moved: 2, cards: [] }),
    })
  })
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'Some cards' }).click()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'None' }).click()
  const cards = page.locator('.bn-set-picker-card input')
  await cards.nth(0).check()
  await cards.nth(1).check()
  await page.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await page.locator('.bn-section-pick-item').click()
  await page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page.locator('.boxops-sheet')).toContainText('Moved 2 cards')
  expect(sent).toHaveLength(1)
  expect(sent[0]?.body).toMatchObject({ to_box: 7, indices: [1, 2] })
})

test('a claim over the whole box, and never sends an empty list', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)

  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: 'Note' }).fill('japanese')
  await page.getByRole('button', { name: /^Apply to/ }).click()

  const put = wire.find((sent) => sent.method === 'PUT')
  /* `indices` OMITTED, never `[]`. The server refuses an empty array on purpose — an emptied
     selection widening to every card in the box is the accident that refusal exists to stop —
     so the widening happens on the screen, where the button said which of the two it would
     do. */
  expect(put?.body).toEqual({ note: 'japanese' })
})

test('a set-valued finish claim renders as its members, never as an array coerced to text', async ({
  page,
}) => {
  /* Card 2/1 has no SKU here: the claim is drawn only for a card with none. */
  const cards: Cards = { ...CARDS, '2/1': { ...CARDS['2/1']!, sku: null } }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })

  /* D3 rung 1's claim is a SET since 2026-08-23, and `server/capture_server.py:_card_row`
     ships `asdict(card)` straight to the browser — so a real JSON array arrives on a field
     `types.ts` used to declare `string | null`.

     THE FAILURE THIS CATCHES HAS NO ERROR ATTACHED. `{card.metadata_finish}` renders an
     array by JavaScript's coercion: `normal,reverse_holo`, comma and no spaces, on the
     screen the owner opens to find out what a run actually recorded. Nothing throws,
     nothing logs, and `tsc` could not see it while the type said `string`. */
  await expandAll(page)
  await page.locator('.browse-row').nth(1).click()
  const finish = page.locator('.browse-fact', { hasText: 'Finish' }).locator('dd')
  /* THE MEMBERS, EACH DRAWN AS A WORD — which is what this case is about: `normal,reverse_holo`
     is what JavaScript's coercion of an array looks like, lowercase and comma-packed with no
     space. `claimText` joins a real list with `, ` (D218: a list of members is a real list,
     never a typed bullet) — capitalized and spaced, which a coercion never produces. The
     failure this guards against is the bare, unspaced, lowercase comma. */
  await expect(finish).toHaveText('Normal, Reverse Holo')

  /* And a record written BEFORE the amendment still reads. There is no migration — a bare
     string is a one-member claim — so this is the shape most of the store still holds. */
  await page.locator('.browse-row').nth(0).click()
  await expect(page.locator('.browse-fact', { hasText: 'Finish' }).locator('dd')).toHaveText(
    'Normal',
  )
})

test('the box-claims finish control is a multi-select and sends a list', async ({ page }) => {
  const wire = await open(page)
  await openBoxOps(page)

  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.boxops-claim-row', { hasText: 'FINISH' }).getByRole('switch').check()

  /* Tapped in the REVERSE of the game's enum order, deliberately. The claim has to leave in
     the registry's order whatever order it was built in: `pipeline/variant.py:_check_claim`,
     `identify/sidecar.py:_check_variant` and the capture route all canonicalise to it, and a
     claim that arrived in tap order would diff as a change against the identical claim
     restated later — a `corrected` event and a rewritten sidecar for every card in the box,
     which is exactly what `do_put_box_claims` promises it does not do. */
  const chips = page.locator('.boxops-claim-row', { hasText: 'FINISH' }).locator('.boxops-chip')
  await chips.filter({ hasText: /^reverse holo$/i }).click()
  await chips.filter({ hasText: /^normal$/i }).click()

  /* BOTH read as pressed — the control is a multi-select, not a picker where the second tap
     replaces the first. That is what a `<select>` could not express, and the reason a stack
     holding two finishes had no honest claim available before the amendment. */
  await expect(chips.filter({ hasText: /^normal$/i })).toHaveAttribute('aria-pressed', 'true')
  await expect(chips.filter({ hasText: /^reverse holo$/i })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: /^Apply to/ }).click()

  const put = wire.find((sent) => sent.method === 'PUT')
  expect(put?.body).toEqual({ variant: ['normal', 'reverse_holo'] })
})

test('untapping the last finish clears the claim rather than sending an empty list', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)

  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.boxops-claim-row', { hasText: 'FINISH' }).getByRole('switch').check()
  const chips = page.locator('.boxops-claim-row', { hasText: 'FINISH' }).locator('.boxops-chip')
  await chips.filter({ hasText: /^normal$/i }).click()
  await chips.filter({ hasText: /^normal$/i }).click()
  await page.getByRole('button', { name: /^Apply to/ }).click()

  /* `null`, never `[]`. An armed row that is empty CLEARS the claim, and null is how this
     wire says so; `[]` would be a second spelling of no-claim on a route where the store's
     own carry-over rule already has to treat the two alike. D3: an empty set is no claim at
     all, identical to the null this field has always allowed. */
  const put = wire.find((sent) => sent.method === 'PUT')
  expect(put?.body).toEqual({ variant: null })
})

test('the product row is drawn for the game that claims products, and for no other', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()

  /* THE NEGATIVE FIRST. `codes/products.py:GAME` says ONE game claims a product, `GET /games`
     serves that key as `product_game`, and `ClaimEditor` compares the picked game against it.
     The fixture's default is `pokemon`, which is not it, so the row is not drawn at all —
     nothing greyed, nothing disabled. The five rows around it are. */
  await expect(page.locator('.boxops-claim-row', { hasText: 'PRODUCT' })).toHaveCount(0)
  await expect(page.locator('.boxops-claim-row', { hasText: 'FINISH' })).toHaveCount(1)

  /* THE ROW'S OWN GAME PICK IS THE KIT'S `Select`, not a native combobox (BoxOps' three
     native `<select>`s moved to it, round 3). Its own accessible name is "Game" too — the
     same collision the old comment named against D213's inventory filter, now a button
     rather than a combobox either side, so this locator scopes to the claims editor's own
     row instead of disambiguating by exact name. */
  await page.locator('.boxops-claims .boxops-claim-row', { hasText: 'GAME' }).locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'Pokémon code cards' }).click()

  const row = page.locator('.boxops-claim-row', { hasText: 'PRODUCT' })
  await expect(row).toHaveCount(1)

  /* AND THE VOCABULARY IS THE REGISTRY'S, WHICH IS THE HALF THAT WAS ABSENT. `productList`
     comes from `GET /games`'s `products`, and a fixture that omitted the key put `undefined`
     into state and threw on the first render after the fetch resolved — taking the whole
     screen down behind the route boundary and timing out four cases above this one on a
     switch none of them could reach. A case that reads a product's display name cannot pass
     against that shape. `No claim` is the kit `Select`'s own PLACEHOLDER now (round 3):
     shown on the trigger while nothing is picked, never a real option in its open panel — the
     native `<select>` this replaced drew it as a real `<option value="">`. */
  await expect(row.locator('.bn-pick')).toContainText('No claim')
  await row.locator('.bn-pick').click()
  await expect(page.locator('.bn-pick-opt')).toHaveText([
    'Booster pack',
    'Elite Trainer Box',
    'Pokémon Center ETB',
    'Other / unsure',
  ])
  await page.keyboard.press('Escape')

  /* The premium lane is drawn off the registry's own flag rather than off the key's spelling —
     `codes/products.py`'s own header records a throwaway classifier putting four $0.06 blisters
     in the premium tier on the word "premium" alone. */
  await row.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'Booster pack' }).click()
  await expect(row.locator('.bn-pill')).toHaveText('Bulk')
  await row.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'Pokémon Center ETB' }).click()
  await expect(row.locator('.bn-pill')).toHaveText('Premium')

  await row.getByRole('switch').check()
  await page.locator('.boxops-claim-row', { hasText: 'GAME' }).getByRole('switch').check()
  await page.getByRole('button', { name: /^Apply to/ }).click()

  const put = wire.find((sent) => sent.method === 'PUT')
  expect(put?.body).toEqual({ game: 'pokemon_code', product: 'pc_etb' })
})

test('a finish and a rarity picked for one game do not go out under a game that does not draw them', async ({ page }) => {
  const wire = await open(page)
  const puts = () => wire.filter((sent) => sent.method === 'PUT')
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  const finish = page.locator('.boxops-claim-row', { hasText: 'FINISH' })
  const rarity = page.locator('.boxops-claim-row', { hasText: 'RARITY' })
  const chip = (row: Locator, name: RegExp) => row.locator('.boxops-chip').filter({ hasText: name })
  const gameRow = page.locator('.boxops-claims .boxops-claim-row', { hasText: 'GAME' })
  const pickGame = async (name: string) => {
    await gameRow.locator('.bn-pick').click()
    await page.locator('.bn-pick-opt', { hasText: new RegExp(`^${name}$`) }).click()
  }
  await finish.getByRole('switch').check()
  await chip(finish, /^holo$/i).click()
  await rarity.getByRole('switch').check()
  await chip(rarity, /^Rare$/).click()

  /* The code game draws neither pick. A row left switched on with no chip pressed would clear the claim. */
  await pickGame('Pokémon code cards')
  await expect(finish.locator('.boxops-chip'), 'control: the new game draws one finish').toHaveCount(1)
  await expect(finish.getByRole('switch'), 'the Finish row stays on after its pick went off screen').not.toBeChecked()
  await expect(rarity.getByRole('switch'), 'the Rarity row stays on after its pick went off screen').not.toBeChecked()
  await page.getByRole('button', { name: /^Apply to/ }).click()
  await expect(page.getByText('Switch on a field before applying. Nothing was sent.'), 'Apply does not say that nothing was sent').toBeVisible()
  expect(puts(), 'Apply sends a write with no row on').toHaveLength(0)

  /* A pick that is only partly off screen keeps its row, and sends the part still drawn. */
  await pickGame(GAMES.games[0]!.display)
  await finish.getByRole('switch').check()
  await chip(finish, /^normal$/i).click()
  await chip(finish, /^holo$/i).click()
  await pickGame('Pokémon code cards')
  await gameRow.getByRole('switch').check()
  await page.getByRole('button', { name: /^Apply to/ }).click()

  await expect.poll(() => puts().length).toBe(1)
  expect(puts()[0]!.body, 'the write holds more or less than the game and the finish still drawn').toEqual({ game: 'pokemon_code', variant: ['normal'] })
})

test('a product claim armed against the code game leaves with it, rather than riding a game that has no products', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()

  /* THE RULE `ClaimEditor` STATES AND NOTHING ASSERTED: a row that is not drawn is not armed.
     Arm Product against the code game, change the game back, and without the disarming effect
     the row is gone from the screen while its claim is still in the patch — a write nobody can
     see they asked for, over every card in the box. */
  /* THE ROW'S OWN GAME PICK IS THE KIT'S `Select` now (round 3), scoped to the claims
     editor's own row rather than disambiguated by an exact accessible name — see the sibling
     case above. */
  const gameRow = page.locator('.boxops-claims .boxops-claim-row', { hasText: 'GAME' })
  await gameRow.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'Pokémon code cards' }).click()
  await page.locator('.boxops-claim-row', { hasText: 'PRODUCT' }).getByRole('switch').check()
  await page.locator('.boxops-claim-row', { hasText: 'PRODUCT' }).locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'Booster pack' }).click()

  await gameRow.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: /^Pokémon$/ }).click()
  await expect(page.locator('.boxops-claim-row', { hasText: 'PRODUCT' })).toHaveCount(0)

  /* Something still has to be armed or the editor refuses and sends nothing, so the note row
     carries the apply — and the assertion is that `product` is not beside it. */
  await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
  await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('textbox', { name: 'Note' }).fill('mixed')
  await page.getByRole('button', { name: /^Apply to/ }).click()

  const put = wire.find((sent) => sent.method === 'PUT')
  expect(put?.body).toEqual({ note: 'mixed' })
})

// ---------------------------------------------------------------- the destructive controls

/* A card number counts inside its own section, and `shifted` counts the whole box: the toast gives the count
   only where the two are one number. */
for (const sections of [2, 1] as const) test(sections === 2
  ? 'the mid-box delete aims with the target’s own cid and reports the shift'
  : 'a mid-box delete in a box of one section counts the cards that take a new number', async ({
  page,
}) => {
  /* THE AIM IS THE CID, so the target has to carry one: a card with none would send the empty
     string and assert nothing about which card it is. */
  const held = sections === 2 ? Object.entries(CARDS) : Object.entries(CARDS).filter(([, row]) => row.section === 1)
  const boxes = sections === 2 ? BOXES : { boxes: [{ ...BOXES.boxes[0]!, sections: [1], sections_detail: [{ section: 1, start: 1, end: 3, count: 3 }] }] }
  const cards: Cards = {
    ...Object.fromEntries(held),
    '2/3': card({ index: 3, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, cid: 'd3'.repeat(32) }),
  }
  const wire = await open(page, boxes, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE)

  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).nth(1).click()
  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  /* What `do_remove_card` refuses over: a sold, retired or moved card after it. A listed one does not. */
  const dialog = page.getByRole('dialog', { name: /^Delete/ })
  await expect(page.getByRole('dialog', { name: /remove/i }), 'the delete window is named Remove').toHaveCount(0)
  await expect(dialog, 'a moved card is not named as one that refuses the delete').toContainText(/sold, retired,? or moved/i)
  await expect(dialog, 'a listed card is named as one that refuses the delete').not.toContainText(/or listed/i)
  await expect(dialog, 'it says every later card moves, across sections').not.toContainText(/every card after it takes/i)
  await expect(dialog, 'it does not say which section the move is in').toContainText(/section/i)
  await page.getByRole('button', { name: 'Delete this card' }).click()

  const removed = wire.find((sent) => sent.path.endsWith('/remove'))
  expect(removed?.method).toBe('POST')
  expect(removed?.path).toBe('/inventory/2/3/remove')
  /* The aim. The operation is not idempotent — after the shift a different physical card sits
     at that index — so a replay must refuse rather than delete the neighbour that slid in. */
  expect(removed?.body).toEqual({ cid: 'd3'.repeat(32) })

  /* `shifted > 0` means every label above the deleted card has changed, and the receipt has to
     say so: it is the one operation in the product that renumbers. */
  const toast = page.locator('.bn-toast', { hasText: 'is deleted' })
  if (sections === 1) {
    await expect(toast, 'a box of one section does not count the renumbered cards').toContainText('2 cards behind it move down one place.')
    return
  }
  await expect(toast, 'the toast does not say that other sections keep their numbers').toContainText('Other sections keep their card numbers.')
  await expect(toast, 'the toast counts cards of later sections as renumbered').not.toContainText(/\d+ cards? after it/i)
})

test('and the photograph follows the shift, because the URL names the capture', async ({
  page,
}) => {
  /* THE DEFECT THE OWNER REPORTED, AS A CASE. Their words, 2026-08-29: deleting a card
     "doesn't kick in super quickly and it makes you think you need to delete more but in
     reality it eventually ... shows that it really was deleted". Nothing was slow —
     measured against a copy of their store, the delete answered in 288 ms and the walk
     redrew in 500 ms. What stayed was the PICTURE: `/photo/<box>/<index>` names a SLOT, the
     renumber puts a different card in it, and the browser went on showing what it had. The
     screen then read as a delete that had not happened, over the facts of the card that
     had slid in — and the next press deletes that card, which is a real capture.

     THE ASSERTION IS THE URL AND NOT THE PIXELS, because a stubbed photo route serves one
     SVG for every slot and a browser test cannot see a stale bitmap. The URL carrying the
     occupant's id is the whole mechanism: it is what makes the two loads different
     requests, which is what Chrome's in-document memory cache needs before it will go and
     ask. A remount alone was built first and measured NOT sufficient — same URL, same
     bytes, no request — so a version of this case that asserted only `sameDomNode: false`
     would have passed against the broken screen.

     THE STORE SHIFTS UNDER THE RE-READ, which is what the real one does: `2/3` is deleted,
     the card behind it slides down into that key, and it brings its own capture id. */
  const AFTER: Cards = {
    '2/1': card({
      index: 1,
      state: 'identified',
      name: 'Thievul',
      sku: '8937370',
      section: 1,
      sectionStart: 1,
      sectionEnd: 3,
    }),
    '2/3': card({
      index: 3,
      state: 'identified',
      name: 'Eiscue',
      sku: '8937371',
      section: 1,
      sectionStart: 1,
      sectionEnd: 3,
      captureId: 'cap-slid-into-3',
    }),
  }
  let shifted = false
  page.on('request', (request) => {
    if (request.url().includes('/remove')) shifted = true
  })
  await open(page, BOXES, {
    get cards() {
      return shifted ? AFTER : CARDS
    },
    search: (query) => searchAnswer(query),
  })

  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).nth(1).click()

  /* Before: the slot's URL carries the id of the card standing in it. */
  const photo = page.locator('.browse-photo')
  await expect(photo).toHaveAttribute('src', /\/photo\/2\/3\?v=cap-3(&|$)/)

  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete this card' }).click()

  /* After: the SAME slot, a different card, and therefore a different URL — so the picture
     is re-fetched rather than reused. The facts beside it moved on their own and always
     did; it is the photograph that used to lie. */
  await expect(page.locator('.browse-about')).toContainText('Eiscue')
  await expect(photo).toHaveAttribute('src', /\/photo\/2\/3\?v=cap-slid-into-3(&|$)/)
})

/* AND WHERE THE ROW CARRIES A NAME, THE ADDRESS IS THE NAME (D172).
 *
 * THE CASE ABOVE IS THE HAZARD AND THIS IS THE FIX ONE LAYER DOWN. `?card=` made the URL
 * change when the occupant did; `GET /photo/by-card/<cid>` makes the URL NAME THE PHOTOGRAPH
 * outright — frozen at issue, UNIQUE in `cards_cid` — so a slot that changes hands cannot
 * produce one URL for two cards at all. The route landed with `#/inventory` drawing none of
 * it, which is `CLAUDE.md`'s route-is-not-a-feature rule exactly; this is the reader that
 * says the screen reaches it.
 *
 * THE STAMP IS ASSERTED ON PURPOSE AND IS NOT A LEFTOVER. `cid` is FROZEN, so D26's re-shoot
 * writes new bytes at the same name, and `/photo/by-card/` answers `immutable` for a year with
 * an ETag that is the NAME's own hex — so when the bytes change, neither the URL, the lifetime
 * nor the validator moves, and a browser that revalidates is answered 304 into the stale
 * picture. `capture_id` is the one field that moves when the bytes do. This screen owns the
 * re-shoot; deleting the stamp here would make a replaced photograph invisible on the screen
 * that replaced it, and this line is what goes red for it.
 *
 * THE FIXTURE PASSES A NAME FOR THIS CASE AND NO OTHER, which is why the case above still
 * reads `/photo/2/3` — `cid` is optional on the wire, a server predating D172 sends no key,
 * and both addresses have to keep working. */
test('a card whose row carries a name is addressed by the name, stamp and all', async ({
  page,
}) => {
  /* 64 hex, because `server.ts:PHOTO_CID` is what decides whether a name reaches the route at
     all — `moved:` and `nophoto:` names fall back to the slot, and a fixture carrying a
     plausible-looking short string would silently assert the fallback instead. */
  const NAME = '3f5a1c7e9b0d2468ace13579bdf02468ace13579bdf02468ace13579bdf02468'
  const NAMED: Cards = {
    ...CARDS,
    '2/1': card({
      index: 1,
      state: 'identified',
      name: 'Thievul',
      sku: '8937370',
      section: 1,
      sectionStart: 1,
      sectionEnd: 3,
      cid: NAME,
    }),
  }

  await open(page, BOXES, { cards: NAMED, search: (query) => searchAnswer(query, NAMED) })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()

  await expect(page.locator('.browse-photo')).toHaveAttribute(
    'src',
    new RegExp(`/photo/by-card/${NAME}\\?v=cap-1(&|$)`),
  )
})

/* AND A NAME THAT NAMES NO PHOTOGRAPH FALLS BACK TO THE SLOT (D172's four shapes).
 *
 * THE CASE ABOVE SAYS THIS IN A COMMENT AND NOTHING ASSERTED IT, which is the shape this repo
 * refuses: a claim with no reader has no way of ever being contradicted. A mutation arm that
 * replaced `server.ts:PHOTO_CID.test(cid)` with `true` left all 100 tests green.
 *
 * THE ASYMMETRY THAT MAKES IT REACHABLE IS ON THE WIRE, and it is deliberate on both sides.
 * `_copy_row` filters — it sends `cid` only when `photos.is_photo_cid` — but `_card_row` is
 * `asdict(card)` and `_card_summary` names the field outright, so an `InventoryCard` carries
 * the RAW name including `moved:<hex>` on a D83 tombstone and `nophoto:<key>@<stamp>` on a
 * record `emit` created for a position no camera ever saw. Two of D172's four shapes name no
 * file at all, and `photos.path` REFUSES to compose one from them — so a client that sent them
 * to `/photo/by-card/` would ask for a photograph that cannot exist, and the operator would
 * get a broken image on the walk rather than the card they are standing at.
 *
 * SO `PHOTO_CID` IS LOAD-BEARING RATHER THAN DEFENSIVE, and it is the client's half of a
 * predicate the server spells `is_photo_cid`. This is what goes red when it stops matching. */
test('a name that names no photograph draws no photo address at all', async ({ page }) => {
  /* Both shapes that name no file, against one that does — because a guard tested on one
     rejection is a guard that might be testing the prefix rather than the shape. */
  const TOMBSTONE = 'moved:3f5a1c7e9b0d2468ace13579bdf02468ace13579bdf02468ace13579bdf02468'
  const NOPHOTO = 'nophoto:2/2@2026-08-22T12:34:00+00:00'
  const SHAPED: Cards = {
    ...CARDS,
    '2/1': { ...card({
      index: 1,
      state: 'identified',
      name: 'Thievul',
      sku: '8937370',
      section: 1,
      sectionStart: 1,
      sectionEnd: 3,
      cid: TOMBSTONE,
    }), moved_to: null },
    '2/2': card({
      index: 2,
      state: 'identified',
      name: 'Nickit',
      sku: '8937371',
      section: 1,
      sectionStart: 1,
      sectionEnd: 3,
      cid: NOPHOTO,
    }),
  }

  await open(page, BOXES, { cards: SHAPED, search: (query) => searchAnswer(query, SHAPED) })
  await expandAll(page)

  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await expect(page.locator('.browse-photo')).toHaveCount(0)
  /* A tombstone is a card that MOVED, with its photograph, so it may not read as never
     photographed. A null `moved_to` is a link the server cleared because the moved card was
     deleted, so it may not read as a card that is in another box. */
  await expect(page.locator('.browse-absent')).toContainText(/\b(deleted|removed)\b/i)
  await expect(page.locator('.browse-absent')).not.toContainText('moved to another box')
  await expect(page.locator('.browse-absent')).not.toContainText('never photographed')

  await page.locator('.browse-row', { hasText: 'Nickit' }).first().click()
  await expect(page.locator('.browse-photo')).toHaveCount(0)
  await expect(page.locator('.browse-absent')).toContainText('never photographed')
})

test('a sold or retired card is not offered the mid-box delete at all', async ({ page }) => {
  await open(page)

  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()

  /* The `restores_to` lesson: never offer a control whose only behaviour is a refusal.
     `do_remove_card` refuses a sold card by name, because deleting it would erase the record of
     a departure D10 makes permanent. */
  await openCardOps(page)
  await expect(page.getByRole('menuitem', { name: /^(Delete|Remove)/ })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Correct' })).toBeVisible()
})

/* AN EMPTY BOX IS A BOX, AND FOR ONE COMMIT IT WAS UNREACHABLE.
 *
 * The box strip was built from the CARD ROWS (`shelvesOf`), so a registered box holding no
 * cards produced no row, therefore no shelf, therefore no cell — and the strip is the only way
 * to select one. `BoxIdentity` and `BoxOps` draw for the SELECTED shelf, so rename, dividers,
 * seal and the whole-box DELETE were all unreachable for it. Measured on the owner's own store
 * the day it was found: 12 of 13 boxes, including every box they had just created to test
 * with, and `Register a box` made another one you then could not get rid of.
 *
 * It is `CLAUDE.md`'s route-is-not-a-feature rule from the far side — the route, the client
 * function and the on-screen control all existed and all passed — and a regression with a
 * commit: `13c397a`, D31's merge, wrote this strip and retired `#/boxes`, whose whole content
 * was the registry list. The merge carried the cards over and not the registry.
 */
test('a registered box with no cards is still reachable, and can still be deleted', async ({
  page,
}) => {
  const wire = await open(page, {
    boxes: [
      ...BOXES.boxes,
      {
        box: 6,
        name: 'asdfkopas',
        sections: [],
        state: 'open',
        capacity: null,
        fill: 0,
        next_index: 1,
        cards: 0,
        sold: 0,
        retired: 0,
        listed: 0,
        moved: 0,
        sections_detail: [],
      },
    ],
  })

  /* THE CELL EXISTS. Box 6 owns no card in `CARDS`, so before the fix this count was 1. */
  await expect(page.locator('.browse-boxcell')).toHaveCount(2)
  const cell = page.locator('.browse-boxcell[aria-label^="asdfkopas"]')
  await expect(cell).toBeVisible()
  await cell.click()

  /* AND SELECTING IT REACHES THE OPERATIONS, which is the half that makes the cell worth
     having. Asserted through the delete specifically: it is the one this screen could not
     otherwise perform at all, and the one the owner went looking for. */
  await expect(page.locator('.browse-empty')).toContainText('Nothing in asdfkopas yet')
  await openBoxOps(page)
  await expect(page.getByRole('button', { name: /^Delete$/ })).toBeVisible()

  /* The claim editor is NOT offered, because it is the one control here that writes CARDS and
     there are none — `Set claims on all 0 cards in box 6` was a real string on this screen for
     as long as it took to notice. Absent rather than disabled, per docs/DESIGN.md. */
  await expect(page.getByRole('button', { name: /^Claims/ })).toHaveCount(0)

  await page.getByRole('button', { name: /^Delete$/ }).click()
  await page.getByRole('button', { name: 'Delete this box permanently' }).click()
  const deleted = wire.find((sent) => sent.method === 'DELETE')
  expect(deleted?.path).toBe('/boxes/6')
})

test('a search still hides a box holding no match, which is the rule the fix did not touch', async ({
  page,
}) => {
  await open(page, {
    boxes: [
      ...BOXES.boxes,
      {
        box: 6, name: 'asdfkopas', sections: [], state: 'open', capacity: null, fill: 0,
        next_index: 1, cards: 0, sold: 0, retired: 0, moved: 0, listed: 0, sections_detail: [],
      },
    ],
  })
  await expect(page.locator('.browse-boxcell')).toHaveCount(2)

  /* THE BOUNDARY, AND IT IS THE POINT OF THE FIX RATHER THAN AN EXCEPTION TO IT. `shelvesOf`
     was written so a cell can never lead to an empty list, and that rule is RIGHT about a
     query — under one, a cell for a box holding no match is a dead end. It was wrong only as a
     rule about the STORE, where an empty box's empty list is the truth. So the registry is
     unioned in when nothing is being searched for, and not when something is. */
  await page.getByRole('searchbox').fill('Thievul')
  /* THE CELL SURVIVES AND THE DEAD END DOES NOT. The rail answers "where else could this be" for
     every box under a query now, so box 6 keeps a cell — and it is DISABLED, because a cell that
     could be pressed would still lead to the empty list the rule is about. The boundary is
     unchanged; what changed is whether a box with no match is drawn as absent or as unreachable. */
  const empty = page
    .locator('.browse-boxcell[aria-label^="asdfkopas"]')
  await expect(empty).toBeDisabled()
})

test('the whole-box delete takes two presses, and both of them name the box', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)

  /* THE FIRST PRESS FIRES NOTHING, which is the half of the gate that survived the owner's
     2026-08-26 change. It used to be two presses plus the box number typed into a field; they
     traded the typing away after meeting eleven empty spam boxes and eleven typed numbers.

     WHAT IS ASSERTED HERE IS THE PART THAT STILL DOES THE WORK: the number is printed on BOTH
     controls, so neither press can be made without the target on screen. That is what keeps
     this out of docs/DESIGN.md's ban on "are you sure" — the banned dialog's confirm says
     nothing about what it is confirming, and both of these say the box. */
  await expect(page.getByRole('button', { name: /^Delete$/ })).toBeVisible()
  expect(wire.filter((sent) => sent.method === 'DELETE')).toHaveLength(0)

  await page.getByRole('button', { name: /^Delete$/ }).click()
  const fire = page.getByRole('button', { name: 'Delete this box permanently' })
  await expect(fire).toBeVisible()

  /* STILL NOTHING SENT until the second press. A panel that opened and fired in one gesture
     would be the momentum this control has always been designed against. */
  expect(wire.filter((sent) => sent.method === 'DELETE')).toHaveLength(0)

  /* Cancel is beside it and is not a no-op: the way out has to be as reachable as the way
     through, or the panel becomes a trap that the fastest escape from is the delete. */
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()

  await fire.click()

  const deleted = wire.find((sent) => sent.method === 'DELETE')
  expect(deleted?.path).toBe('/boxes/2')

  // The receipt is per-kind and is the only evidence the operation did what it said: there is
  // nothing left to go and check.
  await expect(page.locator('.bn-toast')).toContainText('There is no undo')
})

for (const theme of ['light', 'dark'] as const) {
  test(`the whole-box delete keeps its label readable under the pointer in ${theme}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await open(page)
    await openBoxOps(page)
    await wear(page, theme)
    await page.getByRole('button', { name: /^Delete$/ }).click()
    const fire = page.getByRole('button', { name: 'Delete this box permanently' })
    await fire.hover()
    expect(await fire.evaluate((node) => node.matches(':hover')), 'control: the pointer is on the press').toBe(true)
    expect(await contrastOf(page, '.boxops-confirm .bn-btn-danger-solid'), 'the label against its fill').toBeGreaterThanOrEqual(4.5)
  })
}

// -------------------------------------------------------------- the listing release (D34)

/** The same box, holding a listing. `listed` is what draws the release control, and no other
 *  fixture in this file is in that state — which is the point: most boxes never are. */
const HELD_BOXES = {
  boxes: [{ ...BOXES.boxes[0], listed: 3 }, { ...BOXES.boxes[0], box: 7, name: 'ME01 spares', listed: 0 }],
}

test('a box with no listing hold is offered no release at all', async ({ page }) => {
  await open(page)
  await openBoxOps(page)

  /* ABSENT, NOT DISABLED, and the reason is `docs/DESIGN.md`'s about the run panel's spend
     button one register down: a disabled control is one attribute away from pressable. This
     one is cheap to render and would be chrome on every box that has never been listed. */
  await expect(page.getByRole('button', { name: /Release the listing hold/ })).toHaveCount(0)
})

/** Words for what frees a live listing, and for the day TCGplayer was read (`PLAN`'s 8937371). */
const CHECK_LIVE = /Check What Is Live/i
const A_MOVE = /\bmov(e|ing)\b/i
const READ_DAY = /\bAug(ust)? 20\b|\b20 Aug|\d+ (days?|months?)\b/i
const NAMES_THE_HELD = /marked Held below/
/** Match the store exists only once the live listings were fetched, so the fetch is named first. */
const FETCH_THEN_MATCH = /press Fetch your live listings.*press Match the store/
/** The press names how many copies it gives up, so its number follows each plan. */
const RELEASE_PRESS = /^Release \d+ cop(y|ies) TCGplayer does not hold$/

/** Each listing line says its state, and the held one stands first and the one that needs nothing last. */
async function expectRowStates(within: Locator, where: string, gives: 'To Release' | 'Released') {
  const lines = within.locator('.boxops-line')
  await expect.soft(lines, `${where} does not list the held listing first`).toContainText([/8937371/, /8937200/, /8937370/, /8937999/])
  for (const [sku, state] of [['8937371', 'Held'], ['8937200', gives], ['8937370', gives], ['8937999', 'Needs Nothing']] as const)
    await expect.soft(lines.filter({ hasText: sku }).locator('.bn-pill'), `${where} does not mark ${sku} ${state}`).toHaveText(state)
}

/** A line that wraps still reads as one line: its parts sit closer than two lines do, its pill holds no more room than
 *  the longest words it can say, and no wrapped fact starts with a dot. */
async function expectRowLayout(within: Locator, where: string) {
  const seen = await within.locator('.boxops-line').evaluateAll((rows) => {
    const box = (el: Element) => el.getBoundingClientRect()
    const dot = (el: Element, at: '::before' | '::after') => getComputedStyle(el, at).content.includes('·')
    const longest = rows.map((row) => row.querySelector('.bn-pill')!).find((pill) => pill.textContent === 'Needs Nothing')!
    const out = { wrappedAges: 0, wrappedFacts: 0, dots: 0, loose: [] as string[], wide: [] as string[], dotFirst: [] as string[] }
    rows.forEach((row, i) => {
      const [text, age] = Array.from(row.children)
      const next = rows[i + 1]
      if (age !== undefined && next !== undefined && box(age).top >= box(text!).bottom - 1) {
        out.wrappedAges += 1
        const inside = box(age).top - box(text!).bottom
        const between = box(next).top - box(row).bottom
        if (inside >= between) out.loose.push(`${inside}px inside its line, ${between}px to the next`)
      }
      const room = box(row.querySelector('.bn-pill-room')!).width
      if (room > box(longest).width + 1) out.wide.push(`${room}px held, ${box(longest).width}px needed`)
      const facts = Array.from(text!.lastElementChild!.children)
      out.dots += facts.filter((fact) => dot(fact, '::before') || dot(fact, '::after')).length
      /* Where a line breaks depends on its width, so every narrower width is tried: one of them breaks before each fact. */
      const line = text as HTMLElement
      for (let max = Math.ceil(box(line).width); max >= 160; max -= 4) {
        line.style.maxWidth = `${max}px`
        facts.forEach((fact, n) => {
          if (n === 0 || fact.getClientRects()[0]!.top < Array.from(facts[n - 1]!.getClientRects()).at(-1)!.bottom - 1) return
          out.wrappedFacts += 1
          if (dot(fact, '::before')) out.dotFirst.push(`${fact.textContent} at ${max}px`)
        })
      }
      line.style.maxWidth = ''
    })
    return out
  })
  expect(seen.wrappedAges, `control: no reading date of ${where} wraps`).toBeGreaterThan(0)
  expect(seen.wrappedFacts, `control: no fact of ${where} wraps`).toBeGreaterThan(0)
  expect(seen.dots, `control: the facts of ${where} draw no dot`).toBeGreaterThan(0)
  expect.soft(seen.loose, `a wrapped date of ${where} stands no nearer its own line than the next`).toEqual([])
  expect.soft(seen.wide, `a state pill of ${where} holds more room than its longest words`).toEqual([])
  expect.soft(seen.dotFirst, `a line of ${where} starts with a dot`).toEqual([])
}

/** Narrows `frame` a few px at a time. A phrase stands on one line at every width where `room` (inside `frame`, or
 *  `frame` itself) is wide enough to hold it. */
async function expectPhrasesWhole(frame: Locator, room: string | null, phrases: readonly string[], where: string) {
  const seen = await frame.evaluate(
    (node, { room, phrases }) => {
      const host = node as HTMLElement
      const space = room === null ? host : host.querySelector<HTMLElement>(room)!
      const texts: Text[] = []
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) texts.push(walker.currentNode as Text)
      /* A no-break space reads as a space, one character for one, so the offsets hold. */
      const all = texts.map((text) => text.data).join('').replace(/\u00a0/g, ' ')
      const point = (at: number, end: boolean): [Text, number] => {
        let left = at
        for (const text of texts) {
          if (left < text.length || (end && left === text.length)) return [text, left]
          left -= text.length
        }
        throw new Error(`no text at ${at}`)
      }
      const lines = (from: number, to: number) => {
        const range = document.createRange()
        range.setStart(...point(from, false))
        range.setEnd(...point(to, true))
        const found: DOMRect[] = []
        for (const rect of Array.from(range.getClientRects()))
          if (rect.width > 0.5 && !found.some((line) => rect.top < line.bottom - 1 && rect.bottom > line.top + 1)) found.push(rect)
        return found.length
      }
      const wanted = phrases.map((phrase) => {
        const probe = document.createElement('span')
        probe.style.cssText = 'position:absolute;white-space:nowrap'
        probe.textContent = phrase
        space.append(probe)
        const width = probe.getBoundingClientRect().width
        probe.remove()
        const from = all.indexOf(phrase)
        return { phrase, width, from, to: from + phrase.length }
      })
      const out = { missing: wanted.filter((w) => w.from < 0).map((w) => w.phrase), judged: 0, wrapped: 0, broken: [] as string[] }
      if (out.missing.length > 0) return out
      for (let max = Math.ceil(host.getBoundingClientRect().width); max >= 120; max -= 2) {
        host.style.maxWidth = `${max}px`
        if (lines(0, all.length) > 1) out.wrapped += 1
        for (const { phrase, width, from, to } of wanted) {
          if (space.clientWidth < width + 2) continue
          out.judged += 1
          if (lines(from, to) > 1) out.broken.push(`${phrase} at ${max}px`)
        }
      }
      host.style.maxWidth = ''
      return out
    },
    { room, phrases },
  )
  expect(seen.missing, `control: ${where} does not hold these words`).toEqual([])
  expect(seen.judged, `control: ${where} was never wide enough to judge`).toBeGreaterThan(0)
  expect(seen.wrapped, `control: ${where} never wrapped`).toBeGreaterThan(0)
  expect.soft(seen.broken.slice(0, 3).join('; '), `a box name of ${where} breaks across two lines`).toBe('')
}

/** Two more boxes with spaced names, short enough to fit a line whole. */
const NAMED_BOXES = [
  { ...HELD_BOXES.boxes[1]!, box: 9, name: 'BOX 2 ROW 4' },
  { ...HELD_BOXES.boxes[1]!, box: 11, name: 'RED BIN 7' },
]
const SHARED_WITH = [{ box: 7, copies: 1 }, { box: 9, copies: 9 }, { box: 11, copies: 2 }]
/* A name that another follows carries its comma, so the line has to hold that too. */
const NAMES_AND_COUNTS = ['BOX 2 ROW 4 (9),', 'RED BIN 7 (2)']

/** The names beside the held listing's other boxes, each whole with its count. */
async function expectNamesWhole(within: Locator, where: string) {
  const line = within.locator('.boxops-line').filter({ hasText: '8937371' }).locator('.boxops-line-text')
  await expectPhrasesWhole(line, '.boxops-line-facts', NAMES_AND_COUNTS, where)
}

for (const width of [1440, 820]) {
  test(`a listing held for its live copies says what works, before the Release and on its receipt, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    /* A long box name and a held listing shared with it: its facts and its reading date wrap. */
    const far = { ...HELD_BOXES.boxes[1]!, name: 'ME01 spares on the top shelf by the window' }
    await open(page, { boxes: [HELD_BOXES.boxes[0]!, far, ...NAMED_BOXES] })
    /* A listing that neither gives up a copy nor is held, sent first, so the held one has to be moved up. */
    const idle = { sku: '8937999', condition: 'Near Mint', copies_here: 1, before: { staged: 1 }, releases: {}, after: { staged: 1 }, still_held: false, also_in_boxes: [] }
    const listings = [idle, ...PLAN.listings.map((row) => (row.still_held ? { ...row, also_in_boxes: SHARED_WITH } : row))]
    await page.route(/\/boxes\/\d+\/listings$/, (route) => route.fulfill({ json: { ...PLAN, skus: 4, listings } }))
    await page.route(/\/boxes\/\d+\/listings\/release$/, (route) =>
      route.fulfill({
        json: { box: 2, released: 2, listings, skus: listings.map((row) => row.sku), given_up: { staged: 3 }, still_held: ['8937371'], frees_box: false, also_in_boxes: [7], listings_after: { staged: 4 } },
      }),
    )
    await openBoxOps(page)
    await page.getByRole('button', { name: /Release the listing hold on 3 cards/ }).click()
    const panel = page.locator('.boxops-confirm')
    await expect(panel, 'control: the plan is drawn').toContainText('8937371')
    await expect.soft(panel, 'the plan does not say to check what is live').toContainText(CHECK_LIVE)
    await expect.soft(panel, 'the plan does not offer the move').toContainText(A_MOVE)
    await expect.soft(panel, 'the plan does not name the fetch before the match').toContainText(FETCH_THEN_MATCH)
    await expect.soft(panel, 'the plan does not say when TCGplayer was read').toContainText(READ_DAY)
    await expect.soft(panel, 'the plan’s notice does not say which listings are held').toContainText(NAMES_THE_HELD)
    await expectRowStates(panel, 'the plan', 'To Release')
    await expectRowLayout(panel, 'the plan')
    await expectNamesWhole(panel, 'the plan')

    await panel.getByRole('button', { name: RELEASE_PRESS }).click()
    const receipt = page.locator('.boxops-receipt')
    await expect(receipt, 'control: the receipt counts the listings that gave a copy up').toContainText('Released 2 SKUs')
    await expect.soft(receipt, 'the receipt does not say to check what is live').toContainText(CHECK_LIVE)
    await expect.soft(receipt, 'the receipt does not offer the move').toContainText(A_MOVE)
    await expect.soft(receipt, 'the receipt does not name the fetch before the match').toContainText(FETCH_THEN_MATCH)
    await expect.soft(receipt, 'the receipt does not say what brings the counts back').toContainText(/sending the copies again/i)
    await expect.soft(receipt, 'the receipt’s notice does not say which listings are held').toContainText(NAMES_THE_HELD)
    await expectRowStates(receipt, 'the receipt', 'Released')
    await expectRowLayout(receipt, 'the receipt')
    await expectNamesWhole(receipt, 'the receipt')
    await expect.soft(receipt.locator('.bn-notice'), 'a receipt that says the box is still held is not drawn as a warning').toHaveClass(/\bbn-notice-warn\b/)
  })
}

test('a Release plan in which no listing gives anything offers no press and says why', async ({ page }) => {
  await open(page, HELD_BOXES)
  await page.route(/\/boxes\/\d+\/listings$/, (route) => route.fulfill({ json: ALL_HELD_PLAN }))
  await openBoxOps(page)
  await page.getByRole('button', { name: /Release the listing hold on 3 cards/ }).click()
  const panel = page.locator('.boxops-confirm')
  await expect(panel, 'control: the plan is drawn').toContainText('8937371')
  await expect.soft(panel.locator('.bn-btn-danger-solid'), 'a Release that frees nothing can be pressed').toHaveCount(0)
  await expect(panel, 'nothing says why there is no press').toContainText(CHECK_LIVE)
})

test('a listing freed past the copies of its box is not put down to a card closed on Review', async ({ page }) => {
  await open(page, HELD_BOXES)
  await page.route(/\/boxes\/\d+\/listings$/, (route) => route.fulfill({ json: ALL_FREED_PLAN }))
  await openBoxOps(page)
  await page.getByRole('button', { name: /Release the listing hold on 3 cards/ }).click()
  const panel = page.locator('.boxops-confirm')
  await expect(panel, 'control: the plan is drawn').toContainText('8937200')
  await expect(panel).not.toContainText('closed on Review')

  /* The press counts the copies that the plan gives up, not the 3 cards the box lists. The receipt of a Release that
     freed the box is drawn as done. */
  const fire = panel.getByRole('button', { name: RELEASE_PRESS })
  await expect.soft(fire, 'the press does not say how many copies the plan gives up').toHaveText('Release 10 copies TCGplayer does not hold')
  await page.route(/\/boxes\/\d+\/listings\/release$/, (route) =>
    route.fulfill({
      json: { box: 2, released: 1, listings: ALL_FREED_PLAN.listings, skus: ['8937200'], given_up: { staged: 10 }, still_held: [], frees_box: true, also_in_boxes: [], listings_after: {} },
    }),
  )
  await fire.click()
  await expect(page.locator('.boxops-receipt .bn-notice'), 'control: a Release that freed the box is drawn as done').toHaveClass(/\bbn-notice-ok\b/)
})

for (const hold of [
  { what: 'a live listing', plan: ALL_HELD_PLAN, says: A_MOVE, never: /release the hold first/i, steps: FETCH_THEN_MATCH },
  { what: 'sent counts alone (control)', plan: ALL_FREED_PLAN, says: /release/i, never: /take .*off|Check What Is Live/i, steps: null },
]) {
  test(`the Delete notice of a box held by ${hold.what} names only a way that works`, async ({ page }) => {
    await open(page, HELD_BOXES)
    await page.route(/\/boxes\/\d+\/listings$/, (route) => route.fulfill({ json: hold.plan }))
    await openBoxOps(page)
    await page.getByRole('button', { name: /^Delete$/ }).click()
    const panel = page.locator('.boxops-confirm')
    await expect(panel, 'the notice does not name the way').toContainText(hold.says)
    await expect(panel, 'the notice names a way that does not work').not.toContainText(hold.never)
    if (hold.steps) await expect(panel, 'the notice does not name the fetch before the match').toContainText(hold.steps)
  })
}

test('a Release that was written and never answered still says so on the sheet that stayed open', async ({ page }) => {
  let written = false
  const spent = { boxes: HELD_BOXES.boxes.map((record) => ({ ...record, listed: 0 })) }
  await open(page, () => (written ? spent : HELD_BOXES))
  await page.route(/\/boxes\/\d+\/listings\/release$/, (route) => {
    written = true
    return route.abort('failed')
  })
  await openBoxOps(page)
  const sheet = page.locator('.boxops-sheet')
  await sheet.getByRole('button', { name: /Release the listing hold/ }).click()
  await sheet.getByRole('button', { name: RELEASE_PRESS }).click()
  await expect(sheet.getByRole('button', { name: /Release the listing hold/ }), 'control: the box was read again').toHaveCount(0)
  await expect(sheet, 'the sheet lost the failure with its Release row').toContainText(/did not confirm/i)
})

/* The store wrote the Release, the reply was lost, and the live listing keeps the box held. */
for (const reread of ['answers', 'is held open', 'fails'] as const) {
  test(`a lost Release that leaves the box held draws no row of the old plan when the read after it ${reread}`, async ({ page }) => {
    let written = false
    const left = { boxes: HELD_BOXES.boxes.map((record) => (record.listed === 0 ? record : { ...record, listed: 1 })) }
    await open(page, () => (written ? left : HELD_BOXES))
    await page.route(/\/boxes\/\d+\/listings$/, async (route) => {
      if (!written) return route.fulfill({ json: PLAN })
      if (reread === 'answers') return route.fulfill({ json: ALL_HELD_PLAN })
      if (reread === 'fails') return route.fulfill({ status: 500, json: { error: { code: 'store_unavailable', message: 'The store did not answer.' } } })
      /* held open: never answered */
    })
    await page.route(/\/boxes\/\d+\/listings\/release$/, (route) => {
      written = true
      return route.abort('failed')
    })
    await openBoxOps(page)
    const sheet = page.locator('.boxops-sheet')
    const panel = sheet.locator('.boxops-confirm')
    await sheet.getByRole('button', { name: /Release the listing hold/ }).click()
    await expect(panel.locator('.boxops-line').filter({ hasText: 'To Release' }), 'control: the plan has rows to release').toHaveCount(2)
    await panel.getByRole('button', { name: RELEASE_PRESS }).click()

    await expect(panel, 'control: the sheet says the store did not confirm it').toContainText(/did not confirm/i)
    await expect(sheet.getByRole('button', { name: /Release the listing hold on 1 card/ }), 'control: the box is still held').toBeVisible()
    await expect.soft(panel.locator('.boxops-line').filter({ hasText: 'To Release' }), 'a row of the old plan still says To Release').toHaveCount(0)
    await expect.soft(panel.getByRole('button', { name: RELEASE_PRESS }), 'the press is still offered for copies already given up').toHaveCount(0)
    if (reread === 'fails') await expect.soft(panel, 'nothing says the way on').toContainText('Reload the page')
    if (reread === 'answers') {
      await expect.soft(panel.locator('.boxops-line'), 'the sheet does not draw what the store holds now').toHaveText([/Held.*8937371/])
      await expect.soft(panel, 'nothing says the way on').toContainText('Check Listing-held above')
      await expectPhrasesWhole(panel.locator('.bn-notice-title').filter({ hasText: /did not confirm/i }), null, ['ME01 commons'], 'the lost-release title')
    }
  })
}

// ----------------------------------------------------------- photo reclamation (D89)

test('a reclaim that another device made first counts again and offers no press', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  let gone = false
  await page.route(/\/boxes\/\d+\/photos$/, (route) =>
    gone
      ? route.fulfill({ json: { box: 2, reclaimable: { cards: 0, bytes: 0, indices: [], cids: [] }, reclaimed: { cards: 2, indices: [3, 7] }, on_hand_photos: 3 } })
      : route.fallback(),
  )
  const said = 'ME01 commons holds no sold card with a photograph still on disk, and 2 were reclaimed already. Only sold cards give up their photographs. Retired cards keep theirs, and cards on hand need theirs for the pull preview.'
  await page.route(/\/boxes\/\d+\/photos\/reclaim$/, (route) => {
    gone = true
    return route.fulfill({ status: 409, json: { error: { code: 'nothing_to_reclaim', message: said } } })
  })
  await page.getByRole('button', { name: /Reclaim the photographs of 1 sold card in ME01 commons/ }).click()
  await page.getByRole('button', { name: 'Delete 2 photographs from ME01 commons permanently' }).click()

  const panel = page.locator('.boxops-confirm')
  await expect(panel, 'the count was not read again').toContainText('Nothing to reclaim')
  await expect(panel.getByRole('button', { name: /permanently$/ }), 'the press stays under the refusal').toHaveCount(0)
  await expect(panel.locator('.boxops-confirm-text'), 'nothing is counted below').not.toContainText('counted below')
  await expect.soft(panel.locator('.bn-notice'), 'the refusal and the count read again are not one notice').toHaveCount(1)
  await expect.soft(panel.getByText(said).filter({ visible: true }), 'the server’s sentence stands as plain text').toHaveCount(0)
  const disclosure = panel.getByText('What the server said')
  await expect(disclosure, 'the server’s sentence has no disclosure').toHaveCount(1)
  await disclosure.click()
  await expect(panel.getByText(said), 'the disclosure does not hold the server’s sentence').toBeVisible()
})

test('a reclaim that deleted no photograph says so, and keeps no digest claim', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  await page.route(/\/boxes\/\d+\/photos\/reclaim$/, (route) =>
    route.fulfill({ json: { box: 2, reclaimed: 0, bytes: 0, keys: [], already_reclaimed: 0, unreadable: ['2/3', '2/7'], left_sold_since: 0 } }),
  )
  await page.getByRole('button', { name: /Reclaim the photographs of 1 sold card in ME01 commons/ }).click()
  await page.getByRole('button', { name: /^Delete 2 photographs/ }).click()
  const receipt = page.locator('.boxops-receipt')
  await expect(receipt, 'control: the receipt says why they were kept').toContainText('could not be read')
  await expect(receipt).toContainText(/nothing was deleted|no photographs? (was|were) deleted/i)
  await expect(receipt).not.toContainText(/digest|Reclaimed 0/)
})

test('a box that has sold nothing is offered no photo reclaim at all', async ({ page }) => {
  await open(page, { boxes: [{ ...BOXES.boxes[0], sold: 0 }] })
  await openBoxOps(page)

  /* ABSENT, NOT DISABLED — the same rule as the release above it. There is nothing a reclaim
     could take from a box holding no sold card, and a control saying so would be chrome on
     every box that has never sold. */
  await expect(page.getByRole('button', { name: /Reclaim the photographs/ })).toHaveCount(0)
})

test('the control that reclaims does not exist until the free count has answered', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)

  /* D33's preflight-then-confirm, the third time on this panel: the count and the megabytes
     are on screen before the button that deletes appears. Held open by never fulfilling the
     read, which is the only way to observe the intermediate state. */
  await page.route(/\/boxes\/\d+\/photos$/, async () => {
    /* deliberately never fulfilled */
  })
  await page.getByRole('button', { name: /Reclaim the photographs of 1 sold card in ME01 commons/ }).click()
  await expect(page.locator('.boxops-confirm')).toContainText('No undo')
  await expect(page.getByRole('button', { name: /permanently$/ })).toHaveCount(0)
  expect(wire.filter((sent) => sent.path.endsWith('/photos/reclaim'))).toHaveLength(0)
})

test('the reclaim names the count and the bytes, sends confirm, and both presses name the box', async ({
  page,
}) => {
  const wire = await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /Reclaim the photographs of 1 sold card in ME01 commons/ }).click()

  const panel = page.locator('.boxops-confirm')
  /* THE NUMBER AND THE SIZE, BEFORE THE PRESS. `3_612_000` bytes is `3.4 MB` (1024 units); the sentence
     also says what stays — the on-hand photographs and every retired card's — because the
     failure this panel guards against is an operator reading "reclaim" as "everything". */
  await expect(panel).toContainText('2 photographs, 3.4 MB, would go')
  await expect(panel).toContainText('the 3 photographs of cards still on hand')
  await expect(panel).toContainText("every retired card's")
  /* The press deletes the counted photographs alone, so the sentence may not name every sold card. */
  await expect(panel.locator('.boxops-confirm-text'), 'the confirm names more than the count below it').toContainText(
    'Deletes the photographs counted below, of sold cards in ME01 commons; records stay.',
  )

  const read = wire.find((sent) => sent.path === '/boxes/2/photos')
  expect(read?.method).toBe('GET')
  expect(wire.filter((sent) => sent.path.endsWith('/photos/reclaim'))).toHaveLength(0)

  const fire = page.getByRole('button', { name: 'Delete 2 photographs from ME01 commons permanently' })
  await expect(fire).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
  await fire.click()

  const sent = wire.find((sent) => sent.path.endsWith('/photos/reclaim'))
  expect(sent?.method).toBe('POST')
  expect(sent?.path).toBe('/boxes/2/photos/reclaim')
  /* The server refuses without it: the route's whole content is a person's decision that
     these photographs are disposable, and a request must say so on purpose. */
  /* And the cards of the count on screen, so a sheet that stood open deletes no photograph of a later sale. */
  expect(sent?.body).toEqual({ confirm: true, cids: ['sold-at-3', 'sold-at-7'] })

  /* The receipt names the keys, which is the only evidence left: the bytes are gone. */
  await expect(page.locator('.boxops-receipt')).toContainText('Reclaimed 2 photographs from ME01 commons')
  await expect(page.locator('.boxops-receipt')).toContainText('2/3, 2/7')
  await expect(page.locator('.boxops-receipt'), 'no card sold since the count, and the receipt says one did').not.toContainText(
    /sold (after|since)/i,
  )
})

/* The records are marked before the files go (`do_reclaim_box_photos`), so a reclaim with no answer may have deleted some. */
test('a reclaim that stops partway says photographs may be gone, and counts again', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  let stopped = false
  await page.route(/\/boxes\/\d+\/photos$/, (route) =>
    stopped
      ? route.fulfill({ json: { box: 2, reclaimable: { cards: 1, bytes: 1_800_000, indices: [7] }, reclaimed: { cards: 1, indices: [3] }, on_hand_photos: 3 } })
      : route.fallback(),
  )
  await page.route(/\/boxes\/\d+\/photos\/reclaim$/, (route) => {
    stopped = true
    return route.fulfill({ status: 500, json: { error: { code: 'server_error', message: 'The server failed.' } } })
  })
  await page.getByRole('button', { name: /Reclaim the photographs of 1 sold card in ME01 commons/ }).click()
  await page.getByRole('button', { name: 'Delete 2 photographs from ME01 commons permanently' }).click()

  const panel = page.locator('.boxops-confirm')
  await expect(panel, 'nothing says that photographs may be gone').toContainText(
    /may (already )?(be gone|have been deleted|have gone)|some (photographs )?may be gone|may or may not (be|have been) deleted/i,
  )
  await expect(panel, 'the count from before the reclaim still stands').not.toContainText('2 photographs, 3.4 MB, would go')
  await expect(panel).toContainText('1 photograph,')
  await expect(panel.locator('.boxops-confirm-text'), 'one photograph is counted').not.toContainText(/\bphotographs\b/)
})

test('a reclaim that had to keep a photograph it could not read says so', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  await page.route(/\/boxes\/\d+\/photos\/reclaim$/, (route) =>
    route.fulfill({
      json: { box: 2, reclaimed: 1, bytes: 1_800_000, keys: ['2/3'], already_reclaimed: 0, unreadable: ['2/7'] },
    }),
  )
  await page.getByRole('button', { name: /Reclaim the photographs of 1 sold card in ME01 commons/ }).click()
  await page.getByRole('button', { name: /^Delete 2 photographs/ }).click()
  const receipt = page.locator('.boxops-receipt')
  await expect(receipt).toContainText('Reclaimed 1 photograph from ME01 commons')
  await expect(receipt).toContainText(/\b(1|one) (photograph|photo)\b[^.]*(could not be read|not be read|unreadable)/i)
})

test('a reclaim says how many photographs it kept because their cards sold after the count', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  await page.route(/\/boxes\/\d+\/photos\/reclaim$/, (route) =>
    route.fulfill({
      json: { box: 2, reclaimed: 2, bytes: 3_612_000, keys: ['2/3', '2/7'], already_reclaimed: 0, unreadable: [], left_sold_since: 3 },
    }),
  )
  await page.getByRole('button', { name: /Reclaim the photographs of 1 sold card in ME01 commons/ }).click()
  await page.getByRole('button', { name: /^Delete 2 photographs/ }).click()
  const receipt = page.locator('.boxops-receipt')
  await expect(receipt).toContainText('Reclaimed 2 photographs from ME01 commons')
  await expect(receipt, 'the receipt does not say that three photographs were kept').toContainText(
    /\b(3|three) (more )?(photographs?|photos?|cards?)\b[^.]*sold (after|since)/i,
  )
  await expect(receipt, 'there is no Close that is not the sheet’s').toContainText(/close this sheet/i)
})

test('a reclaimed photograph is drawn as reclaimed, not as a photo the store lost', async ({
  page,
}) => {
  /* THE SOLD CARD, because only a sold card's photograph is ever reclaimed (D89): Eiscue at
     2/4, the same fixture row every departed-card case in this file walks to. */
  const cards: Cards = {
    ...CARDS,
    '2/4': card({
      index: 4, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1,
      sectionEnd: 3, reclaimed: '2026-09-01T21:00:00.000+00:00',
    }),
  }
  await open(page, BOXES, { ...STORE, cards })
  /* A departed row sits under the fold, as every other case that walks to one already knows. */
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()

  /* THREE ABSENCES, THREE SENTENCES. `photo: null` is a card never photographed; a 404 is a
     store that lost something; this is a store that gave a photograph up on purpose after the
     sale, and it says so with the stamp and the digest rather than calling itself broken. */
  await expect(page.locator('.browse-absent')).toContainText('Photograph reclaimed after the sale')
  await expect(page.locator('.browse-absent')).toContainText('sha256 deadbeef00112233')
  await expect(page.locator('.browse-absent')).not.toContainText('did not load')
})

/* THE RECLAIMED BOX SHOWS THE STOCK IMAGE, MARKED AS ONE (owner ruling; D89). `GET /search`
   groups carry `image_url` off the one resolver. A sold card whose own photograph was reclaimed
   draws that image in the photo box with a stock-photo label, so it is never taken for the
   owner's copy. A card whose own photograph exists never shows it; a join miss, or an image
   that fails to load, keeps the reclaimed box. */
const RECLAIMED_STOCK_URL = 'https://tcgplayer-cdn.tcgplayer.com/product/705996_200w.jpg'

/** The Eiscue fixture, sold, with its photograph reclaimed (`reclaimed: true`) or still on disk,
 *  and every `/search` group carrying `image_url`. `searched` counts the answers served. */
function stockImageStore(imageUrl: string | null, reclaimed: boolean) {
  const cards: Cards = {
    ...CARDS,
    '2/4': card({
      index: 4, state: reclaimed ? 'sold' : 'identified', name: 'Eiscue', sku: '8937371', section: 1,
      sectionStart: 1, sectionEnd: 3, reclaimed: reclaimed ? '2026-09-01T21:00:00.000+00:00' : undefined,
    }),
  }
  const counter = { searched: 0 }
  const store: Store = {
    cards,
    search: (query) => {
      counter.searched += 1
      const answer = searchAnswer(query, cards) as { groups: object[] }
      return { ...answer, groups: answer.groups.map((group) => ({ ...group, image_url: imageUrl })) }
    },
  }
  return { store, counter }
}

/** Open the Eiscue card and wait for the search that decides its panel to have ANSWERED, so a
 *  negative assertion below cannot pass on the moment before the answer lands. */
async function openEiscue(page: Page, store: Store, counter: { searched: number }) {
  await open(page, BOXES, store)
  await expandAll(page)
  const before = counter.searched
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await expect.poll(() => counter.searched, 'the card never asked /search').toBeGreaterThan(before)
  await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
  await expect(page.locator('.browse-hero-side[data-pending]')).toHaveCount(0)
}

const STOCK_PIXEL = '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"><rect width="63" height="88" fill="#ccc"/></svg>'

test('a reclaimed photograph with a stock image draws the stock image, labelled as a stock photo', async ({ page }) => {
  await page.route(RECLAIMED_STOCK_URL, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: STOCK_PIXEL }),
  )
  const { store, counter } = stockImageStore(RECLAIMED_STOCK_URL, true)
  await openEiscue(page, store, counter)

  const box = page.locator('.bn-photo')
  await expect(box.locator('img')).toHaveAttribute('src', RECLAIMED_STOCK_URL)
  await expect(box.locator('img')).toBeVisible()
  /* THE LABEL IS ON SCREEN WITH THE IMAGE: a stock photo that wore no mark would read as the
     owner's own copy, which is the one thing the ruling forbids. */
  await expect(box).toContainText(/stock photo/i)
  await expect(box).not.toContainText('Photograph reclaimed after the sale')
})

test('a reclaimed photograph with no stock image keeps the reclaimed box', async ({ page }) => {
  const { store, counter } = stockImageStore(null, true)
  await openEiscue(page, store, counter)

  await expect(page.locator('.browse-absent')).toContainText('Photograph reclaimed after the sale')
  await expect(page.locator('.bn-photo img')).toHaveCount(0)
  await expect(page.locator('.bn-photo')).not.toContainText(/stock photo/i)
})

test('a card with its own photograph never shows the stock image', async ({ page }) => {
  const asked: string[] = []
  await page.route(RECLAIMED_STOCK_URL, (route) => {
    asked.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: STOCK_PIXEL })
  })
  const { store, counter } = stockImageStore(RECLAIMED_STOCK_URL, false)
  await openEiscue(page, store, counter)

  await expect(page.locator('.browse-photo')).toHaveAttribute('src', /\/photo\/2\/4/)
  await expect(page.locator(`img[src="${RECLAIMED_STOCK_URL}"]`)).toHaveCount(0)
  await expect(page.locator('.bn-photo')).not.toContainText(/stock photo/i)
  expect(asked, 'the stock image was requested although the own photograph exists').toEqual([])
})

test('a stock image that fails to load falls back to the reclaimed box', async ({ page }) => {
  await page.route(RECLAIMED_STOCK_URL, (route) => route.fulfill({ status: 404, body: '' }))
  const { store, counter } = stockImageStore(RECLAIMED_STOCK_URL, true)
  /* THE IMAGE MUST HAVE BEEN TRIED: without this, "no img in the box" also holds for a screen
     that never drew the stock image at all, and the fallback would be asserted on nothing. */
  const tried = page.waitForRequest(RECLAIMED_STOCK_URL, { timeout: 10_000 })
  await openEiscue(page, store, counter)
  await tried

  await expect(page.locator('.browse-absent')).toContainText('Photograph reclaimed after the sale')
  await expect(page.locator('.bn-photo img')).toHaveCount(0)
  await expect(page.locator('.bn-photo')).not.toContainText(/stock photo/i)
})

test('a card that never had a photograph asks for none and says so, not that a file is lost', async ({
  page,
}) => {
  /* `nophoto:` is D172's name for a card with no photograph and no digest: `photoUrl` gives no
     address for it, so nothing may request `/photo/2/4` (which would 404) and the panel may
     not claim a file went missing. */
  const cards: Cards = {
    ...CARDS,
    '2/4': card({
      index: 4, state: 'identified', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1,
      sectionEnd: 3, cid: 'nophoto:2/4@2026-08-22T12:34:00',
    }),
  }
  const asked: string[] = []
  page.on('request', (r) => {
    if (/\/photo\/2\/4(\?|$)/.test(r.url())) asked.push(r.url())
  })
  await open(page, BOXES, { ...STORE, cards })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await expect(page.locator('.browse-absent')).toContainText('This card was never photographed')
  await expect(page.locator('.browse-absent')).not.toContainText('not on disk')
  expect(asked, 'no photo request for a card with no photograph').toEqual([])
})

/** A store where Eiscue left box 2 for box 7. The record it left is the one `store/master.py:move_card` writes: no
 *  SKU, condition, capture id or photo, and a `moved:` name. So the search answers it apart from the card itself. */
async function openOnMovedRecord(page: Page, change: (cards: Cards) => void = () => {}, boxes = TWO_BOXES) {
  const cid = 'ab'.repeat(32)
  const eiscue = { name: 'Eiscue', sectionStart: 1, section: 1 }
  const cards = {
    ...CARDS,
    '2/3': { ...CARDS['2/3']!, photo: null },
    '2/4': {
      ...card({ ...eiscue, index: 4, state: 'moved', sku: null, sectionEnd: 3, captureId: null, cid: `moved:${cid}@2/4` }),
      photo: null,
      moved_to: '7/41',
    },
    '7/41': card({ ...eiscue, index: 41, box: 7, boxName: 'ME01 spares', boxTotal: 41, state: 'identified', sku: '8937371', sectionEnd: 41, cid }),
  } as unknown as Cards
  change(cards)
  await open(page, boxes, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  await expandAll(page)
}

/** The press on a moved record that leads to the card, inside `area`. */
const wayThere = (area: Locator) => {
  const named = { name: /spares|show|go to|open|find|see|view|there|new place/i }
  return area.getByRole('link', named).or(area.getByRole('button', named))
}

test('a moved card names the box it went to, by name', async ({ page }) => {
  await openOnMovedRecord(page)
  const pane = page.locator('.browse-absent')
  /* A card that has no stored photo and did not move still offers to add one. */
  await page.locator('.browse-row', { hasText: 'Thievul' }).nth(1).click()
  await expect(pane.getByRole('button', { name: /add a photo/i }).or(pane.getByRole('link', { name: /add a photo/i }))).toBeVisible()

  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await expect(pane, 'the pane does not say the card moved to its box').toContainText(/moved.*ME01 spares|ME01 spares.*moved/i)
  await expect(pane, 'the pane does not say the photo went with the card').toContainText(/photo/i)
  await expect(pane, 'the pane says no photo was stored for a card that has one').not.toContainText(/no photo was stored|never photographed/i)
  await expect(pane.getByText(/add a photo/i), 'the moved record offers to add a photo').toHaveCount(0)
  await wayThere(pane).first().click()
  await expect(currentIdentity(page), 'the press in the pane did not lead to the card').toHaveAttribute('aria-label', 'Box 7, Section 1, Card 41')
})

test('a moved record’s row says where the card went and leads there', async ({ page }) => {
  await openOnMovedRecord(page)
  const searched = page.waitForResponse(/\/search\?/)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  const row = page.locator('.card-locations-row.is-current')
  await expect(currentIdentity(page)).toHaveAttribute('data-departed', 'true')
  await expect(row, 'the row does not say where the card went').toContainText('ME01 spares')
  /* While the search is out the record's own row stands alone, so the count is read after the answer is drawn. */
  await (await searched).finished()
  await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
  await afterPaint(page)
  await expect(page.locator('.inventory-copies .card-locations-row'), 'the pane of a card that left offers another copy of it').toHaveCount(1)
  await wayThere(row).first().click()
  await expect(currentIdentity(page), 'the press on the row did not lead to the card').toHaveAttribute('aria-label', 'Box 7, Section 1, Card 41')
})

for (const [links, change] of [
  ['end at no card', (cards: Cards) => {
    delete cards['7/41']
    cards['2/4']!.stands_at = null
  }],
  /* Nine moves on, with no `stands_at` from the store, is one past what the screen follows. */
  ['run through nine moves', (cards: Cards) => {
    const end = cards['7/41']!
    delete cards['7/41']
    cards['2/4']!.moved_to = '7/1'
    for (let at = 1; at <= 8; at += 1) cards[`7/${at}`] = { ...cards['2/4']!, box: 7, index: at, moved_to: `7/${at + 1}` }
    cards['7/9'] = { ...end, index: 9 }
  }],
] as const) {
  test(`a moved record whose links ${links} says they cannot be followed, and searches for the name`, async ({ page }) => {
    await openOnMovedRecord(page, change)
    await page.locator('.browse-row', { hasText: 'Eiscue' }).first().click()
    const pane = page.locator('.browse-absent')
    await expect(pane, 'the pane does not say the moves cannot be followed').toContainText(/cannot follow this card's moves/i)
    await expect(pane, 'the pane claims a place for a card it cannot find').not.toContainText(/deleted|no box holds/i)
    await expect(pane.getByRole('button', { name: 'Try Again' }), 'a press that cannot work is offered').toHaveCount(0)
    await expect(page.locator('.card-locations-row.is-current'), 'the row claims that no box holds the card').not.toContainText('Not in any box now')
    await pane.getByRole('button', { name: 'Search by Name' }).click()
    await expect(page.getByRole('searchbox'), 'the search was not made for the card’s name').toHaveValue('Eiscue')

    /* PRESSED AGAIN, WITH THE SEARCH ALREADY HOLDING THE NAME, on a record the search still shows: the press must still
       show something. Accepted: the search field takes the hand, another record or other words in the pane, or a message.
       Only where the record's box holds no card under the name: elsewhere the first search hands the pane to the matches. */
    if (links !== 'end at no card') return
    /* The box rail has its own read of the search, and this is its landing. */
    await expect(page.locator('.browse-boxcell[aria-label^="ME01 spares"]')).toContainText('No match')
    await expect(page.locator('.browse-row', { hasText: 'Eiscue' }), 'the search does not show the record').toHaveCount(1)
    await expect(pane).toContainText(/cannot follow this card's moves/i)
    await afterPaint(page)
    const shown = () =>
      page.evaluate(() =>
        JSON.stringify([
          document.querySelector('.card-locations-row.is-current .card-locations-identity')?.getAttribute('aria-label') ?? null,
          document.querySelector('.browse-absent')?.textContent ?? null,
          document.querySelectorAll('.bn-toast').length,
          document.activeElement?.matches('input[type="search"], [role="searchbox"]') === true,
        ]),
      )
    const before = await shown()
    await pane.getByRole('button', { name: 'Search by Name' }).click()
    await expect.poll(shown, { message: 'Search by Name changed nothing when the search already held the name' }).not.toBe(before)
  })
}

/* At 820 the sentence wraps, and a box's number must not stand on a line by itself. Where a line breaks depends on the
 * fonts of the machine, so the pane's own paragraph is given box names of many lengths. */
test('the moved sentence never leaves a box’s number alone on a line at 820 wide', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1180 })
  const named = { boxes: TWO_BOXES.boxes.map((box) => (box.box === 7 ? { ...box, name: 'BOX 2 ROW 3' } : box)) }
  await openOnMovedRecord(page, () => {}, named)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  const said = page.locator('.browse-absent .absent-photo p')
  await expect(said).toContainText('BOX 2 ROW 3')
  await page.evaluate(() => document.fonts.ready)
  const alone = await said.evaluate((p) => {
    const written = p.textContent ?? ''
    const found: string[] = []
    for (let length = 1; length <= 18; length += 1) {
      const name = `${'SHELVES AND DRAWERS'.slice(0, length).trim()} ROW 3`
      p.textContent = written.replace('BOX 2 ROW 3', name)
      const node = p.firstChild!
      const tops = [...p.textContent.matchAll(/\S+/g)].map((word) => {
        const range = document.createRange()
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        return range.getBoundingClientRect().top
      })
      const last = tops[tops.length - 1]!
      if (tops.filter((top) => Math.abs(top - last) < 4).length === 1) found.push(name)
    }
    p.textContent = written
    return found
  })
  expect(alone, 'these box names leave the number alone on the last line').toEqual([])
})

test('a moved record whose card could not be read offers Try Again, and it leads to the card', async ({ page }) => {
  let down = true
  let answer = () => {}
  const held = new Promise<void>((resolve) => {
    answer = resolve
  })
  /* At 820, with this name, the sentence for a failed read is the longest the pane says: the press is measured there. */
  await setViewport(page, { width: 820, height: 1180 })
  const named = { boxes: TWO_BOXES.boxes.map((box) => (box.box === 7 ? { ...box, name: 'BOX 2 ROW 3' } : box)) }
  /* The store names where the links end (`stands_at`). The first hop names another box, which the pane must not say. */
  await openOnMovedRecord(page, (cards) => {
    cards['2/4']!.moved_to = '2/99'
    cards['2/4']!.stands_at = '7/41'
  }, named)
  await page.route(/\/inventory\/7(\?.*)?$/, async (route) => {
    await held
    return down ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }) : route.fallback()
  })
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  const pane = page.locator('.browse-absent')
  await expect(pane.getByRole('button', { name: 'Show Card' }), 'the read is not out').toBeDisabled()
  /* The press's top inside the pane. */
  const pressTop = async (name: string) => {
    await settleFonts(page)
    const press = await pane.getByRole('button', { name }).boundingBox()
    return Math.round(press!.y - (await pane.boundingBox())!.y)
  }
  const whileReading = await pressTop('Show Card')
  await expect.soft(pane, 'the box is not named while the card is being read').toContainText('BOX 2 ROW 3')
  await expect.soft(pane, 'the first hop is named, not the box the card stands in').not.toContainText(/ME01 commons|another box/)
  answer()
  await expect(pane, 'the failed read is not said').toContainText('could not be read')
  await expect(pane, 'the box is not named after the read failed').toContainText('BOX 2 ROW 3')
  expect.soft(await pressTop('Try Again'), 'the press moved when the read failed').toBe(whileReading)
  down = false
  await pane.getByRole('button', { name: 'Try Again' }).click()
  await expect(pane.getByRole('button', { name: 'Show Card' }), 'Try Again did not read where the card is').toBeEnabled()
  await expect(pane).toContainText('moved to BOX 2 ROW 3')
  expect(await pressTop('Show Card'), 'the press moved once the card was found').toBe(whileReading)
})

for (const [state, words] of [['sold', 'Sold from'], ['retired', 'Retired from']] as const) {
  test(`a moved record’s row says ${words} when the card was ${state} where it went`, async ({ page }) => {
    await openOnMovedRecord(page, (cards) => {
      cards['7/41'] = { ...cards['7/41']!, state }
    })
    await page.locator('.browse-row', { hasText: 'Eiscue' }).first().click()
    await expect(page.locator('.card-locations-row.is-current').getByRole('button', { name: new RegExp(`^${words} `) })).toBeVisible()
  })
}

for (const state of ['moved', 'identified'] as const) {
  test(`a nameless record that is ${state} ${state === 'moved' ? 'is not' : 'is'} called the only copy`, async ({ page }) => {
    const cid = state === 'moved' ? `moved:${'ab'.repeat(32)}` : 'cd'.repeat(32)
    const bare = card({ index: 4, state, name: 'Thievul', sku: null, section: 1, sectionStart: 1, sectionEnd: 3, cid })
    const cards = { ...CARDS, '2/4': { ...bare, name: null, ...(state === 'moved' ? { moved_to: null } : {}) } } as unknown as Cards
    await open(page, BOXES, { ...STORE, cards }, () => PRICING, SALE, { settle: '.inventory-copies', route: `/#/inventory?box=2&card=${cid}` })
    await expect(currentIdentity(page)).toHaveAttribute('aria-label', /Card /)
    await expect(page.locator('.inventory-lone')).toHaveCount(state === 'moved' ? 0 : 1)
  })
}

test('a card moved twice names the box it stands in now, not the first one it went to', async ({ page }) => {
  const twice = {
    ...CARDS,
    '2/4': {
      ...card({
        index: 4, state: 'identified', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1,
        sectionEnd: 3, cid: `moved:${'ab'.repeat(32)}`,
      }),
      moved_to: '7/1',
      stands_at: '9/1',
    },
  } as Cards
  const [only] = BOXES.boxes
  const boxes = {
    boxes: [only, { ...only, box: 7, name: 'Staging shelf' }, { ...only, box: 9, name: 'Vault shelf' }],
  }
  await open(page, boxes, { ...STORE, cards: twice })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await expect(page.locator('.browse-absent')).toContainText('This card moved to Vault shelf.')
})

test('a moved card’s old place draws no On Hand figure', async ({ page }) => {
  const gone = `moved:${'ab'.repeat(32)}`
  const cards: Cards = {
    ...CARDS,
    '2/4': {
      ...card({ index: 4, state: 'moved', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, cid: gone }),
      moved_to: null,
    },
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, BOXES, store, () => PRICING, SALE, {
    settle: '.browse-absent',
    route: `/#/inventory?box=2&card=${gone}`,
  })
  await expect(page.locator('.browse-absent'), 'the old place is the one drawn').toContainText('deleted afterwards')
  await expect(page.locator('.browse-hero-name')).toContainText('Thievul')
  await expect(page.locator('.browse-hero-lead[data-pending]'), 'the copies search has answered').toHaveCount(0)
  await expect(page.locator('.browse-hero-lead'), 'an empty band stands where the figures were').toHaveCount(0)
  await expect(page.locator('.browse-hero-lead .browse-hero-fig:visible').filter({ hasText: 'On Hand' })).toHaveCount(0)
  await expect(page.locator('.card-locations-row.is-current'), 'the row of a deleted card does not say where it is').toContainText('Not in any box now')
})

/** Deletes a card of box 2 that the server refuses over the move of `aim`, and presses the Undo Move it offers.
 *  Returns the bodies of the move undos sent. */
async function undoAMoveFromARefusedDelete(page: Page, aim: { box: number; index: number; cid: string }) {
  await page.route(/\/inventory\/2\/\d+\/remove$/, (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'renumber_blocked',
          message: 'A moved card above it keeps its old place on record. Press Undo Move to undo that move first.',
          data: { undo_move: aim },
        },
      },
    }),
  )
  const moveUndos: unknown[] = []
  await page.route(new RegExp(`/inventory/${aim.box}/${aim.index}/move$`), (route) => {
    moveUndos.push(route.request().postDataJSON())
    return route.fulfill({ json: {} })
  })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).nth(1).click()
  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete this card' }).click()

  const undoMove = page.getByRole('button', { name: 'Undo Move' })
  await expect(undoMove, 'the refusal offers the press it names').toBeVisible()
  await undoMove.click()
  await expect(page.locator('.bn-toast', { hasText: 'Move undone' })).toBeVisible()
  return moveUndos
}

test('a delete refused over a move offers Undo Move, which sends that move’s undo', async ({ page }) => {
  await open(page)
  const moveUndos = await undoAMoveFromARefusedDelete(page, { box: 2, index: 6, cid: 'moved:six' })
  await expect.poll(() => moveUndos).toEqual([{ undo: true, cid: 'moved:six' }])
})

test('a listing hold is named on the delete panel rather than discovered by pressing it', async ({
  page,
}) => {
  await open(page, HELD_BOXES)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Delete$/ }).click()

  /* D134: a listed copy is the only remaining ground for `box_not_empty_of_commitments` — a
     sold or retired record no longer blocks and is named as something that will stay on the
     Deleted boxes shelf instead, never as a reason the box is refused. This fixture's sold (1)
     and retired (1) read as "2 sold or retired records". */
  await expect(page.locator('.boxops-confirm')).toContainText('3 cards listed')
  await expect(page.locator('.boxops-confirm')).toContainText('2 sold or retired records')
  await expect(page.locator('.boxops-confirm')).toContainText('will stay on the Deleted boxes shelf')
})

test('the control that releases does not exist until the free plan has answered', async ({
  page,
}) => {
  const wire = await open(page, HELD_BOXES)
  await openBoxOps(page)

  /* D33's preflight-then-confirm shape, one register down: there the free step puts the cost
     on screen before the button that spends appears, here it puts the SKUs, the copy counts
     and the other boxes on screen before the button that asserts appears. Held open here by
     never fulfilling the read, which is the only way to observe the intermediate state. */
  await page.route(/\/boxes\/\d+\/listings$/, async () => {
    /* deliberately never fulfilled */
  })
  await page.getByRole('button', { name: /Release the listing hold on 3 cards/ }).click()

  /* ABSENT, NOT DISABLED — docs/DESIGN.md's rule for the run panel's spend button, for the
     same reason: a disabled button is one attribute away from pressable, and that attribute
     is what a later refactor drops without noticing. */
  await expect(
    page.getByRole('button', { name: RELEASE_PRESS }),
  ).toHaveCount(0)
  expect(wire.filter((sent) => sent.path.endsWith('/listings/release'))).toHaveLength(0)
})

test('the plan names what each SKU gives up, what it keeps, and which box holds the rest', async ({
  page,
}) => {
  await open(page, HELD_BOXES)
  await openBoxOps(page)
  await page.getByRole('button', { name: /Release the listing hold on 3 cards/ }).click()

  const panel = page.locator('.boxops-confirm')
  await expect(panel).toContainText(/check(ed)? TCGplayer/i)

  /* A release from box 2 never gives up what box 7's copies back. The line says both halves, with each stage in the
     words of the screen. */
  await expect(panel).toContainText('8937370 2 waiting to go live keeps 3 waiting to go live also ME01 spares (3)')

  /* AND THE OUTCOME A PERSON WOULD OTHERWISE READ AS A BUG. A shared SKU leaves a remainder,
     a remainder keeps the card listing-held, so the box stays refused after a release that
     did exactly what it said. The panel says so before the press, not after. */
  await expect(panel).toContainText('This will not free ME01 commons')
})

test('the release sends confirm, and only after the plan is on screen', async ({ page }) => {
  const wire = await open(page, HELD_BOXES)
  await openBoxOps(page)
  await page.getByRole('button', { name: /Release the listing hold on 3 cards/ }).click()

  const fire = page.getByRole('button', { name: RELEASE_PRESS })
  await expect(fire).toBeVisible()
  /* The free read landed first, and it is a GET: the plan and the write are two routes. */
  const read = wire.find((sent) => sent.path === '/boxes/2/listings')
  expect(read?.method).toBe('GET')
  expect(wire.filter((sent) => sent.path.endsWith('/listings/release'))).toHaveLength(0)

  await fire.click()

  const sent = wire.find((sent) => sent.path.endsWith('/listings/release'))
  expect(sent?.method).toBe('POST')
  expect(sent?.path).toBe('/boxes/2/listings/release')
  /* The server refuses without it, deliberately as a field: this route's whole content is a
     human's claim, so a request that did not say so on purpose must not make it by accident. */
  expect(sent?.body).toEqual({ confirm: true })
})

test('the receipt repeats that the box is still held rather than implying success', async ({
  page,
}) => {
  await open(page, HELD_BOXES)
  await openBoxOps(page)
  await page.getByRole('button', { name: /Release the listing hold on 3 cards/ }).click()
  await page.getByRole('button', { name: RELEASE_PRESS }).click()

  const receipt = page.locator('.boxops-receipt')
  /* BY NAME, NEVER BY NUMBER (D259), and the stage in words (D196). */
  await expect(receipt).toContainText('Released 2 SKUs in ME01 commons')
  await expect(receipt).toContainText('3 waiting to go live')
  /* The half that matters most on a partial release: the delete will go on refusing, and a
     receipt that only reported success would leave that looking like a broken gate. */
  await expect(receipt).toContainText('ME01 commons is still held')
  await expect(receipt).toContainText('ME01 spares')
  /* Every SKU by name — the list that makes the claim checkable against TCGplayer afterwards. */
  await expect(receipt).toContainText('8937370')
  await expect(receipt).toContainText('8937200')
})

// ----------------------------------------------------------------- what the merge kept (D26)

test('the re-shoot lives inside Correct claims, and nowhere else on the panel', async ({
  page,
}) => {
  await open(page)

  /* D31 requires this control to survive every move of the card panel — it was nearly lost once
     already. It has moved again (owner, 2026-08-25): out from under the photograph and into
     `Correct claims`, which is the panel that already exists for correcting what a card claims,
     and a re-shoot is the correction the other four cannot make.

     THE NEGATIVE HALF FIRST, because that is the half that says it MOVED rather than that it was
     merely added: it is not on the panel at rest. Under the photograph it was a permanent control
     for an occasional act, in the column whose width is the photograph's. */
  await expect(page.getByRole('button', { name: 'Re-shoot this photo' })).toHaveCount(0)

  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Correct' }).click()
  await expect(page.getByRole('button', { name: 'Re-shoot this photo' })).toBeVisible()
})

// ------------------------------ three columns, and where the box lives (D38, amended)

/* THE ONLY GEOMETRY ASSERTIONS IN THE REPO, and they are here because nothing else on the commit
   path can see what they see. Harness, lint, typecheck and docs-audit are blind to layout by
   construction; `docs/GATES.md` records that as the finding behind CLAUDE.md's
   route-is-not-a-feature rule, and a column that quietly stops holding what it should is the same
   class of defect one notch quieter.

   They run at Playwright's own 1280x720, inside the >= 1240 three-column layout. That was a
   reason for putting the breakpoint at 1240 rather than at the owner's 1440: a layout no test
   viewport renders is a layout nothing guards. */

test('the sections of a box are drawn once, by the walk that can open them', async ({ page }) => {
  await open(page)

  /* THE FINDING THAT MOVED THE BOX INTO THIS COLUMN, asserted as the negative it is. Until
     2026-08-25 `BoxOps` drew `Section 1  #1-#85  85 cards` as inert text in a panel on the far
     side of the screen while `.browse-secthead` drew the same five rows here, foldable, tickable
     and walkable. Two renderings of one fact; the inert one is gone.

     A count of zero rather than a snapshot of the walk's own rows: what may not come back is a
     SECOND list, whatever it is styled as. */
  await expect(page.locator('.boxops-section')).toHaveCount(0)
  await expect(page.locator('.boxops-sections')).toHaveCount(0)
  await expect(page.locator('.browse-secthead').first()).toBeVisible()

  /* And the walk's headers really are the box's sections — the section's own count, which is
     what the deleted panel's `85 cards` used to repeat. NOT its span: a header built from
     `section_start`/`section_end` counts across the whole BOX, a different scale than a row's
     own `#1`/`#2` — the mixed-units defect the owner found on box WB1 R2, fixed by stating the
     section's own count instead (`sectionCountOf`, `position.ts`). */
  const first = page.locator('.browse-secthead').first()
  await expect(first).toContainText('Section 1')
  await expect(first).toContainText('cards')
})

test('the box lives in the walk\'s column, and it is the only thing in that header', async ({
  page,
}) => {
  await open(page)

  /* THE STRUCTURAL HALF OF THE MERGE (owner, 2026-08-25): "merge its functionality (so not visual
     merge, but rebuild type merge) and all exist on the left side". The box's readings sit under
     the strip that names it and its operations sit at the bottom of the walk, because that column
     IS the box — the strip picks it and the list is its cards. */
  await expect(page.locator('.browse-map .boxops-identity')).toHaveCount(1)

  /* AND ITS OPERATIONS ARE REACHED FROM THAT COLUMN AND FROM NOWHERE ELSE. They are a sheet over
     the screen now rather than a slab at the foot of the walk — which is a layout answer to the
     same requirement, and the requirement is what this asserts: the way in is on the box's own
     header, and everything that acts on the box is behind it. */
  await expect(page.locator('.browse-map').getByRole('button', { name: 'Manage' })).toBeVisible()
  await openBoxOps(page)
  await expect(page.getByRole('button', { name: 'Rename' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Delete$/ })).toBeVisible()
  await closeBoxOps(page)

  /* AND NOTHING ON THIS SCREEN CREATES A BOX (owner, 2026-08-26: "delete register a new box from
     inventory screen"). `RegisterBox` used to be the last thing in this column.

     ASSERTED AS AN ABSENCE, which is what this repo does with a deliberate removal — the same
     shape as `.inventory-modes` after D31 deleted the mode switch, and as the run panel's spend
     button before its preflight has answered. A control deleted with nothing watching comes back
     the next time somebody reads D20 and notices the screen cannot register a box.

     THE CAPABILITY IS NOT GONE AND THIS CASE DOES NOT CLAIM IT IS. `CaptureScreen.tsx` creates
     an empty box by name or number through the same `POST /boxes`; what this asserts is only
     that the second entry point on this screen stays deleted. */
  await expect(page.getByRole('button', { name: /^Register/ })).toHaveCount(0)
  await expect(page.locator('.boxops-new')).toHaveCount(0)

  /* THE RUN STATUS LINE (`BoxRuns.tsx`) IS DELETED, on the owner's word ("Remove it").
     Inventory no longer mentions runs at all — a card is identified from Review's own
     identify strip instead. What
     is left to assert is that its slot leaves no hole: the box's own header holds only its
     identity strip and the Manage control now. */
  /* AND THE SCREEN CLEARS `docs/DESIGN.md`'s OWN FIRST-CONTENT FLOOR: "the first row of real
     content sits within 150px of the top of the viewport". */
  const firstUse = await page.locator('.search-field-input').boundingBox()
  if (firstUse === null) throw new Error('the search field did not render')
  expect(firstUse.y).toBeLessThan(150)

  /* AND NO RUN PANEL AT ALL, WHICH IS THE 2026-08-29 HALF. It moved to `#/runs`; this asserts it
     did not leave a copy behind. `run-panel.spec.ts` guards the money button with `toHaveCount(0)`
     four times and `toHaveCount(1)` once on ITS route, so a second panel rendered here would be
     invisible to that file entirely — and a spend control on a screen that never showed a
     preflight is what D33's money gate exists to prevent. */
  await expect(page.locator('.run-panel')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Check cost' })).toHaveCount(0)

  /* AND THE COPIES ARE A BODY CHILD RATHER THAN A CARD CHILD. `.browse-under` renders `{detail}`,
     which carries a receipt whose twenty-second undo may still be running, and the whole reason
     it lives outside `.browse-side` is that a query matching no card must not unmount it. That
     was a prose promise, then a column boundary, and is now a grid row — assert it as a place so
     a later edit has to move it between rows to break it. */
  /* AND THE COPIES ARE DRAWN WITH THE CARD, under its photograph, which is where the question
     they answer is asked. What the old column boundary was protecting — a receipt whose undo is
     still running must not be unmounted by a query that matches no card — is not this element's
     job any more: the receipt is a toast on the product's own stack, and the case above proves
     it survives the rows being replaced. */
  await expect(page.locator('.browse-card .browse-under')).toHaveCount(1)
})

test('the copies of a card cannot be positioned by the pipeline console', async ({ page }) => {
  await open(page)

  /* THE DEFECT THIS PREVENTS SHIPPED BECAUSE NOTHING ASSERTED IT (found by the owner, 2026-08-26:
     "the location data that scrolls away after whitespace").

     `.browse-body` put the card and the run panel in the SAME GRID ROW and the copies in the row
     beneath. A grid row is as tall as its tallest cell, so the copies — D7's SKU -> positions map,
     the answer to the question this route exists to ask — began wherever the console ended.
     Measured on the owner's store before the fix: y=938 with the console closed, 378px of white
     below the card; y=1599 with a run PICKED, 1039px of white on a 2214px page.

     THIS TEST WAS REWRITTEN ON 2026-08-29 AND THE MEASUREMENT IS THE SAME ONE INVERTED. It used
     to mock a run, click it, and assert the console was TALLER than the card — because that is
     what made the old grid's failure reachable at full size. The console is not on this screen
     any more (the owner gave it `#/runs`), so the fixture is gone and what is asserted instead
     is that the thing left in its slot is SHORTER than the card band. That is the property the
     old row order was fighting for, stated directly.

     THE OLD FIXTURE IS NOT MISSED AND THE OLD GUARANTEE IS NOT WEAKER. A console that cannot be
     rendered here cannot set this row's height; `run-panel.spec.ts` owns everything about the
     panel's own layout on its own route. What stays here is the gap and the viewport, because
     those catch ANYTHING growing between the band and the copies — including whatever is put in
     this slot next. */
  await expect(page.locator('.run-panel')).toHaveCount(0)

  /* REWRITTEN AGAIN ON 2026-08-29, AND THIS TIME THE DEFECT IS STRUCTURALLY UNREACHABLE. The
     copies are in a COLUMN of their own beside the card, not a row beneath it, so no sibling's
     height can set their y — which is what every earlier version of this case was measuring in a
     roundabout way. `.browse-boxrun` is `display: none` on a numbered shelf now (it holds only
     the pooled/unplaced note), so it has no box to measure and the old height comparison would
     throw rather than pass.

     WHAT IS ASSERTED INSTEAD IS THE PROPERTY ITSELF: the copies start level with the band, not
     below it. A regression that put anything back above them in their own column fails this,
     and so does one that restores the stacked row order. */
  /* The two are the two halves of one band — the photograph and, beside it, the copies — so
     they are measured against each other in ONE layout read. What must not come back is the
     stacked row order, where the copies began wherever the thing above them ended. */
  const level = await page.evaluate(() => {
    const shot = document.querySelector('.browse-shot')
    const under = document.querySelector('.browse-under')
    if (shot === null || under === null) return null
    return under.getBoundingClientRect().top - shot.getBoundingClientRect().top
  })
  if (level === null) throw new Error('the card panel did not render')
  expect(Math.abs(level)).toBeLessThanOrEqual(24)

  /* AND THE ANSWER IS ABOVE THE FOLD. What the operator opened this screen to learn is where the
     card they are standing on IS — its position, how far into the box it sits, and the two doors
     out of inventory — and that whole thing is on screen without scrolling at the width and
     height this suite runs at. THE ANSWER IS THE ROW ITSELF SINCE D119, rather than a card above
     the list, which is what that entry deleted. The copies below it are a list and are scrolled
     to like any other; what may never come back is the answer itself starting below the fold. */
  await expect(page.locator('.card-locations-row.is-current')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.card-locations-rows')).toBeVisible()
})

/* D58's NEIGHBOURS, WHICH NOTHING IN THIS FILE HAD EVER RENDERED.
 *
 * Every fixture here passed `neighbors: null` — a real wire state that draws no block at all —
 * so the sentence, its vocabulary, its face and its two sites were unasserted from the day they
 * shipped. The four fixtures that tried to pin the gap count spelled it `gaps_in_section`, a
 * field that exists in no server, no type and no component, so they set nothing and the app's
 * behaviour happened to match. That is the shape D57 records one screen over: the change was
 * makeable with every check green.
 *
 * A STORE OF ITS OWN rather than neighbours on `CARDS`, because the block is ~31px and the band
 * and copy-row measurements in this file are taken against a fixture that does not draw one. */
const NEIGHBORLY: Cards = {
  '2/1': card({
    index: 1,
    state: 'identified',
    name: 'Bashful Bloom',
    sku: '8937370',
    section: 1,
    sectionStart: 1,
    sectionEnd: 3,
    /* RIFTBOUND-SHAPED, WHICH IS THE WHOLE POINT OF THE CASE. `Champion, Epithet` is 494 of
       1368 real names, so the comma inside a name fires before the boundary between them —
       the reason the joined sentence could not be scanned and the reason the epithet has to
       demote rather than disappear. */
    neighbors: {
      prev: { index: 18, slot: 17, name: 'Galio, Indefaticable' },
      next: { index: 20, slot: 19, name: 'Evelynn, Entrancing' },
    },
  }),
  '2/3': card({
    index: 3,
    state: 'identified',
    name: 'Bashful Bloom',
    sku: '8937370',
    section: 1,
    sectionStart: 1,
    sectionEnd: 3,
    /* A MIDDLE CARD: it has earlier cards in its section, so `prev` is a real neighbour. */
    neighbors: {
      prev: { index: 2, slot: 1, name: 'Quiet Ember' },
      next: { index: 4, slot: 3, name: 'Conscription' },
    },
  }),
  /* LOC-28'S ROW: two on-hand cards toward the back carry no name. The owner's ruling of
     makes them the neighbour, said as "2 unread cards" (D260), and never walks past them
     to Galio. `next` is a named card, in the same fixture, so a renderer that
     drew every side as unread fails too. */
  '2/5': card({
    index: 5,
    state: 'identified',
    name: 'Bashful Bloom',
    sku: '8937370',
    section: 1,
    sectionStart: 1,
    sectionEnd: 6,
    neighbors: {
      prev: { index: 20, slot: 19, name: null, unread: 2 },
      next: { index: 22, slot: 21, name: 'Conscription', unread: 0 },
    },
  }),
}

/* THE BOX'S ENDS, one card each, kept out of `NEIGHBORLY` (its tests index it with `.nth`). */
const boxEnd = (neighbors: NonNullable<Cards[string]['place']>['neighbors']): Cards => ({
  '2/1': card({ index: 1, state: 'identified', name: 'Bashful Bloom', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, neighbors }),
})
const BOX_BACK = boxEnd({ prev: null, next: { index: 4, slot: 3, name: 'Conscription' } })
const BOX_FRONT = boxEnd({ prev: { index: 2, slot: 1, name: 'Quiet Ember' }, next: null })

test('UX-190 — a sale says which card took its number, and the rows hold still', async ({ page }) => {
  const cards: Cards = Object.fromEntries(Object.entries(NEIGHBORLY).map(([key, held]) => [key, { ...held }]))
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE, { hideSold: true })
  await expandAll(page)
  await page.locator('.browse-row').nth(2).click()
  const rects = async () =>
    page.locator('.browse-row').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().top)))
  /* THE PRESS IS BROUGHT INTO VIEW BEFORE THE ROWS ARE READ (the PR 2 CI trace). On the
     Ubuntu runner the copies panel loads the current copy's row below the 720px fold, so
     Playwright's own click scrolled the page 77px to reach Mark sold, and every row read 77px
     higher after the sale although the sale moved nothing. The scroll is the test's, so it now
     happens first, once the press is on screen, and only the sale lies between the two reads. */
  const markSold = page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ })
  await expect(markSold).toBeVisible()
  await markSold.scrollIntoViewIfNeeded()
  const before = await rects()
  await markSold.click()
  /* Card 5's neighbour in front, Conscription, takes its number. The receipt says so, since the
     list does not move to show it (FLT-22). */
  await expect(receiptToast(page)).toContainText('Conscription is now card')
  expect(await rects()).toEqual(before)
})

test('S1 — bringing a card back names the box, never its number', async ({ page }) => {
  /* `BoxBrowse.tsx:CardOps`'s resurrect toast used to say `B2 #4 is back in its box` off
   * `storeKeyText` — the server's own machine spelling of the store key, a raw box number,
   * on the owner's screen. The box's own name, off `place.box_name`, is what the fix reads. */
  const cards: Cards = { ...CARDS, '2/4': { ...CARDS['2/4']!, state_at: SOLD_AT } }
  const wire = await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await page.getByRole('button', { name: 'Actions' }).click()
  const bring = page.getByRole('menuitem', { name: 'Bring this card back' })
  await expect(bring).toBeVisible()
  await bring.click()

  const toast = page.locator('.bn-toast', { hasText: 'Sale undone' })
  await expect(toast, 'the toast does not name the card').toContainText('Eiscue')
  await expect(toast, 'the toast does not name the box').toContainText('ME01 commons')
  await expect(toast, 'the toast shows a store number for the card').not.toContainText('#4')
  await expect(toast).not.toContainText('B2 #4')

  const sent = wire.find((entry) => entry.path === '/inventory/2/4/sold')
  expect(sent?.body, 'the Undo names the sale the screen shows').toEqual({ cid: NO_CID, undo: true, state_at: SOLD_AT })
})

test('the card Actions menu takes focus, moves by arrow keys, and Escape returns it', async ({ page }) => {
  /* `BoxBrowse.tsx:CardOps` was a hand-rolled menu: focus stayed on the page behind it and Tab
   * left it. It is the kit `Popover` now. Focus lands on the first item, the arrows walk the
   * items, Tab past the last closes it, and Escape puts focus back on the button. */
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  const trigger = page.getByRole('button', { name: 'Actions' })
  await trigger.click()
  const items = page.getByRole('menuitem')
  await expect(page.getByRole('menu', { name: 'Card actions' })).toBeVisible()
  await expect(items.first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(items.last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(items.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(items.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(items.first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(items).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('UN-7 — a sale built on is refused, and "This card is still here" is a different write', async ({
  page,
}) => {
  /* `docs/specs/undo.md` §11.1: an ordinary reversal is refused ON PURPOSE once the photo is
   * gone or the order it was pulled for has shipped or closed — `sale_built_on`. The fix
   * after that is `saleStillHere`, `{still_here: true}`, never a retry of the same request. */
  const wire = await open(page, BOXES, STORE, () => PRICING, (box, index, _undo, stillHere) => {
    if (stillHere) {
      return {
        status: 200,
        body: {
          position: `${box}/${index}`,
          box,
          index,
          undone: true,
          restores_to: null,
          order_released: null,
          /* FINDING #4 (the Opus review round): the card this fixture reverses WAS pulled for
             a shipped order, so the server's own answer names that fact. */
          order_effect: 'filled_by_hand',
          still_here: true,
        },
      }
    }
    return {
      status: 409,
      body: { error: { code: 'sale_built_on', message: 'This sale can no longer be undone. The card is still here instead.' } },
    }
  })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await page.getByRole('button', { name: 'Actions' }).click()

  /* THE FIRST PRESS LEARNS IT, the same shape `sold_origin_unknown` already takes: there is
     no route to ask in advance, so the ordinary control is what refuses. */
  await page.getByRole('menuitem', { name: 'Bring this card back' }).click()

  /* THE MENU ITEM CHANGES, NEVER A RETRY BUTTON: this is a different write with a different
     name, not the same request offered again. */
  const stillHere = page.getByRole('menuitem', { name: 'This card is still here' })
  await expect(stillHere).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Bring this card back' })).toHaveCount(0)
  await stillHere.click()

  /* THE OWNER'S RULING, 2026-09-25: "Card back, order re-points." Plain, not neutral. */
  const toast = page.locator('.bn-toast', { hasText: 'Card undone' })
  await expect(toast, 'the toast does not name the card').toContainText('Eiscue')
  await expect(toast, 'the toast does not name the box').toContainText('ME01 commons')
  await expect(toast).toContainText('back in stock')
  await expect(toast, 'the toast shows a store number for the card').not.toContainText('#4')
  await expect(toast).toContainText('marked filled by hand')

  const calls = wire.filter((entry) => entry.path === '/inventory/2/4/sold')
  expect(calls).toHaveLength(2)
  const state_at = CARDS['2/4']!.state_at
  expect(calls[0]?.body).toEqual({ cid: NO_CID, undo: true, state_at })
  expect(calls[1]?.body).toEqual({ cid: NO_CID, still_here: true, state_at })
})

test('UN-7 finding #4 — "still here" reads the server\'s own order_effect, never one guessed sentence for all three facts', async ({
  page,
}) => {
  /* THE OPUS REVIEW ROUND: "the toast always says '...marked filled by hand.' That is false
   * when the card had no order, and false when the order is still open (the line is
   * released, not filled by hand)." Two presses here, over two different cards, each
   * answering a different `order_effect` — proving the sentence follows the server's own
   * field rather than being the same string every time. */
  const cards2: Cards = {
    '2/4': card({ index: 4, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 5 }),
    '2/5': card({ index: 5, state: 'sold', name: 'Sneasler', sku: '8607460', section: 1, sectionStart: 1, sectionEnd: 5 }),
  }
  const store2: Store = { cards: cards2, search: (query) => searchAnswer(query, cards2) }
  const effects: Record<string, string> = { '2/4': 'none', '2/5': 'released' }
  await open(page, BOXES, store2, () => PRICING, (box, index, _undo, stillHere) => {
    const key = `${box}/${index}`
    if (stillHere) {
      return {
        status: 200,
        body: {
          position: key,
          box,
          index,
          undone: true,
          restores_to: null,
          order_released: effects[key] === 'released' ? { key: 'TCGplayer:100200300', sku: '8607460' } : null,
          order_effect: effects[key],
          still_here: true,
        },
      }
    }
    return {
      status: 409,
      body: { error: { code: 'sale_built_on', message: 'This sale can no longer be undone. The card is still here instead.' } },
    }
  })
  await expandAll(page)

  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await page.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Bring this card back' }).click()
  await page.getByRole('menuitem', { name: 'This card is still here' }).click()
  const noneToast = page.locator('.bn-toast', { hasText: 'Card undone' })
  /* order_effect: 'none' — no order sentence at all, and neither of the other two claims. */
  await expect(noneToast).toContainText('is back in stock')
  await expect(noneToast).not.toContainText('order')

  await page.locator('.browse-row', { hasText: 'Sneasler' }).click()
  await page.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Bring this card back' }).click()
  await page.getByRole('menuitem', { name: 'This card is still here' }).click()
  const releasedToast = page.locator('.bn-toast', { hasText: 'Card undone' }).last()
  /* order_effect: 'released' — the OPPOSITE claim from 'filled by hand': the order no longer
     counts the copy, because it was open and this reversal released its line. Never
     "shipped" — an open order's line was never shipped, so there is nothing to un-count as
     shipped (a low finding of the delta review round). */
  await expect(releasedToast).toContainText('no longer counts it')
  await expect(releasedToast).not.toContainText('shipped')
  await expect(releasedToast).not.toContainText('filled by hand')
})

test('S2 — a sold card says so once, not on the hero, the row and the phone bar all at once', async ({
  page,
}) => {
  /* `Eiscue` (2/4) arrives already sold — no undo window in play, so this is the CONFIRMED,
   * terminal state the hero's own chip, the row's own state pill and the phone's sticky bar
   * used to all draw `Sold` for at once. The struck number is the row's own mark now (S2). */
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()

  const row = page.locator('.card-locations-row.is-current')
  await expect(row).toBeVisible()
  await expect(row.locator('.card-locations-state .bn-pill', { hasText: 'Sold' })).toHaveCount(0)
  await expect(row.locator('.card-locations-action').getByText('Sold', { exact: true }), 'a sold row says nothing where its presses stood').toBeVisible()
  await expect(row.getByText('Sold', { exact: true }), 'the sold row says Sold twice').toHaveCount(1)
  await expect(page.locator('.browse-hero-sub .bn-pill', { hasText: 'Sold' })).toHaveCount(1)
})

test('S2 — the phone sticky bar draws no second Sold pill beside the hero', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  // Deep-linked (`&card=`) rather than walked to, so this reaches Eiscue with no box-rail
  // drawer in the way — the same door a Review pill link or an order pull opens it by.
  const cards: Cards = { ...CARDS, '2/4': card({ index: 4, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 3, cid: 'eiscue-cid' }) }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, BOXES, store, () => PRICING, SALE, {
    settle: '.card-locations-owner',
    route: '/#/inventory?box=2&card=eiscue-cid',
  })

  await expect(page.locator('.browse-hero-sub .bn-pill', { hasText: 'Sold' })).toHaveCount(1)
  await expect(page.locator('.browse-actionbar-slot .bn-pill', { hasText: 'Sold' })).toHaveCount(0)
})

test('S3 — with Hide sold on, a search count excludes what the fold already hides', async ({
  page,
}) => {
  /* `matchesByShelf`/`searchBoxes` used to count every matching copy, sold ones included, no
   * matter what Hide sold said — so a term matching only sold copies drew "1 match" on two rail
   * cells and "2 of 3 boxes" on the count line, while the pane itself said "Nothing matches".
   * Box 2 keeps a LIVE, unrelated card so the walk lands there naturally, the way the review's
   * own repro read: the two boxes the search over-counted were neither of them the open one. */
  const boxes = {
    boxes: [
      ...TWO_BOXES.boxes,
      { box: 9, name: 'Extra shelf', sections: [1], state: 'open', capacity: null, fill: 1, next_index: 2, cards: 1, sold: 1, retired: 0, listed: 0, moved: 0, sections_detail: [{ section: 1, start: 1, end: 1, count: 1 }] },
    ],
  }
  const cards: Cards = {
    '2/1': card({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
    '7/1': card({ index: 1, state: 'sold', name: 'Wobbuffet', sku: '9191919', box: 7, boxName: 'ME01 spares', section: 1, sectionStart: 1, sectionEnd: 1, boxTotal: 1 }),
    '9/1': card({ index: 1, state: 'sold', name: 'Wobbuffet', sku: '9191919', box: 9, boxName: 'Extra shelf', section: 1, sectionStart: 1, sectionEnd: 1, boxTotal: 1 }),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, boxes, store, () => PRICING, SALE, { hideSold: true })

  await page.getByRole('searchbox').fill('Wobbuffet')
  const pane = page.locator('.browse-side .bn-panel')
  await expect(pane.getByText('Nothing that matches is in stock', { exact: true }), 'sold matches were said to match nothing').toBeVisible()
  await expect(pane.getByText('Every card that matches “Wobbuffet” is sold, retired or moved.'), 'the pane does not say why').toBeVisible()
  await expect(page.locator('.browse-map .browse-empty'), 'the box list says a second thing').toHaveCount(0)

  /* A box whose matches Hide sold folded away says so. A box that never held one says it has no match. */
  const meta = (box: string) => page.locator(`.browse-boxcell[aria-label^="${box}"] .browse-boxcell-meta`)
  await expect(meta('ME01 commons'), 'a box with no match was said to hold sold ones').toHaveText('No match')
  await expect(meta('ME01 spares'), 'a box of sold matches was said to match nothing').toHaveText('None in stock')
  await expect(meta('Extra shelf'), 'a box of sold matches was said to match nothing').toHaveText('None in stock')

  await expect(page.locator('.browse-filterbar .bn-filtercount-figure')).toHaveText('0 of 3 boxes')

  await pane.getByRole('button', { name: 'Show sold cards' }).click()
  await expect(page.locator('.browse-hero-name'), 'showing sold cards does not show the card').toContainText('Wobbuffet')
})

test('a search and a filter whose matches have all sold say none is in stock, and offer them', async ({ page }) => {
  /* `ME01` is every card's set hint, so live cards match the search too. The filter leaves them out. */
  const { boxes, store } = withSoldSet(true)
  const search = (query: string) => {
    const answer = searchAnswer(query, store.cards)
    /* As `do_search` sends them: a group carries the game, set and rarity that the filter picks by. */
    const groups = answer.groups.map((group) => {
      const held = Object.values(store.cards).find((one) => one.sku === group.sku)!
      return { ...group, game: held.game, set: held.set_name, rarity: held.rarity }
    })
    return { ...answer, groups }
  }
  await open(page, boxes, { ...store, search }, () => PRICING, SALE, { route: `${VIEW_ROUTE}?set=Origins&q=ME01`, settle: VIEW, hideSold: null })

  const pane = page.locator('.browse-side .bn-panel')
  await expect(pane.getByText('Nothing that matches is in stock', { exact: true }), 'sold matches were said to match nothing').toBeVisible()
  await expect(pane.getByText('Every match is sold, retired or moved.', { exact: true }), 'the pane does not say why').toBeVisible()

  await pane.getByRole('button', { name: 'Show sold cards' }).click()
  await expect(page.locator('.browse-hero-name'), 'showing sold cards does not show the card').toContainText('Fury Rune')
})

for (const what of ['printing', 'card'] as const) {
  test(`a picked ${what} whose copies have all sold says it is not in stock, and offers it`, async ({ page }) => {
    /* Two printings of one name, or two different cards that one word reaches. The first of the two has sold. */
    const other = what === 'printing' ? 'Hand Hammer' : 'Hand Cannon'
    const cards: Cards = {
      '2/1': card({ index: 1, state: 'sold', name: 'Hand Hammer', sku: '9002001', section: 1, sectionStart: 1, sectionEnd: 2 }),
      '2/2': card({ index: 2, state: 'identified', name: other, sku: '9002002', section: 1, sectionStart: 1, sectionEnd: 2 }),
    }
    const search = (query: string) =>
      query === 'hand' ? { query, groups: ['Hand Hammer', other].flatMap((name) => searchAnswer(name, cards).groups) } : searchAnswer(query, cards)
    await open(page, TWO_BOXES, { cards, search }, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold: null })
    if (what === 'printing') {
      await page.getByRole('searchbox').fill('Hand Hammer')
      await page.locator('.browse-variant-tile', { hasText: '0 copies' }).click()
    } else {
      await page.getByRole('searchbox').fill('hand')
      await page.getByRole('button', { name: 'Which Card?', exact: true }).click()
      await page.getByRole('listbox', { name: 'Which Card?', exact: true }).getByRole('option').filter({ hasText: 'Hand Hammer' }).click()
    }

    const pane = page.locator('.browse-side .bn-panel')
    await expect(pane.getByText(`The ${what} chosen is not in stock`, { exact: true }), `the pane does not say that the ${what} chosen has sold`).toBeVisible()
    await expect(pane.getByText('Every copy of it is sold, retired or moved.'), 'the pane does not say why').toBeVisible()
    await expect(page.locator('.browse-topsold'), 'the all-sold warning is gone').toBeVisible()
    await expect(page.getByRole('button', { name: 'Show sold cards' }), 'one screen offers to show sold cards twice').toHaveCount(1)

    await pane.getByRole('button', { name: 'Show sold cards' }).click()
    await expect(currentIdentity(page), 'showing sold cards does not show the copy').toHaveAttribute('aria-label', 'Was at Box 2, Section 1, Card 1')
  })
}

/* Two live matches and a sold one in box 2. One live copy moves to the spares box under the search, with no reload.
 * `before` and `after` are the box list's count and the open box's "N of M match". */
for (const { hideSold, before, after } of [
  { hideSold: true, before: 2, after: 1 },
  { hideSold: false, before: 3, after: 2 },
]) {
  test(`after a move, the open box counts the matches the box list counts, with sold cards ${hideSold ? 'folded' : 'shown'}`, async ({ page }) => {
    const thievul = (index: number, state: string) => card({ index, state, name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 })
    const cards: Cards = { '2/1': thievul(1, 'identified'), '2/2': thievul(2, 'identified'), '2/3': thievul(3, 'sold') }
    await open(page, AIMED, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE, {
      route: '/#/inventory?box=2',
      hideSold,
      move: () => {
        cards['2/2'] = { ...card({ index: 2, state: 'moved', name: 'Thievul', sku: null, section: 1, sectionStart: 1, sectionEnd: 3 }), moved_to: '7/41' }
        cards['7/41'] = card({ index: 41, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 41, box: 7, boxName: 'ME01 spares', boxTotal: 41 })
        return { status: 200, body: { moved: '2/2', to: '7/41', box: 2, index: 2, new_box: 7, new_index: 41, card: { capture_id: 'cap-2' } } }
      },
    })
    await page.getByRole('searchbox').fill('Thievul')
    const status = page.locator('.browse-status')
    const meta = page.locator('.browse-boxcell[aria-label^="ME01 commons"] .browse-boxcell-meta')
    await expect(meta, 'control: the box list counts the matches before the move').toHaveText(`${before} matches`)
    await expect.soft(status, 'the open box and the box list count different matches before the move').toContainText(new RegExp(`\\b${before} of \\d+ match`))
    await expandAll(page)
    await page.locator('.browse-row').nth(1).click()
    await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 2')
    await moveToSpares(page)
    await expect(currentIdentity(page), 'the walk does not stand on the old place').toHaveAttribute('data-departed', 'true')

    await expect.soft(meta, 'the box list counts the old place as a match').toHaveText(after === 1 ? '1 match' : `${after} matches`)
    await expect.soft(status, 'the open box counts the old place as a match').toContainText(new RegExp(`\\b${after} of \\d+ match`))
    if (hideSold) await expect(status, 'the open box counts the moved record as a card that is here').toContainText('1 here')
  })
}

/* A sale reads the box's cards again and not the search answer, so the open box's line and its box row still count the
 * same copies: after one sale, and under a filter too once every match of the box is sold. */
test('after a sale under a search, the open box’s line and its box row count the same matches', async ({ page }) => {
  const calm = (index: number, state: string) =>
    card({ index, state, name: 'Calm Rune', sku: 'CR-UNL-001', section: 1, sectionStart: 1, sectionEnd: 3, box: 1, boxName: 'Riftbound box', boxTotal: 3, game: 'riftbound', setName: 'Unleashed', catalogRarity: 'Rare' })
  const cards: Cards = { ...FACET_CARDS, '1/3': calm(3, 'identified') }
  const sale = movesOnSale((_undo, key) => {
    cards[key] = calm(Number(key.split('/')[1]), 'sold')
  })
  await open(page, facetBoxes, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, sale, { route: `${VIEW_ROUTE}?box=1`, settle: VIEW, hideSold: null })
  await page.getByRole('searchbox').fill('Calm Rune')
  const status = page.locator('.browse-status')
  const meta = page.locator('.browse-boxcell[aria-label^="Riftbound box"] .browse-boxcell-meta')
  await expect(meta, 'control: the box row counts both copies').toHaveText('2 matches')
  await expect(status, 'control: the open box counts both copies').toContainText(/\b2 of 3 match/)

  const sell = async (place: string) => {
    const read = page.waitForResponse(/\/inventory\/1$/)
    await copyRow(page, place).getByRole('button', { name: /^Mark Sold/ }).click()
    await (await read).finished()
    await expect(copyRow(page, place), 'control: the sold copy is drawn as gone').toHaveClass(/is-gone/)
    await afterPaint(page)
  }

  await sell('Box 1, Section 1, Card 1')
  await expect(meta, 'control: the box row still counts the answer').toHaveText('2 matches')
  await expect.soft(status, 'after one sale the line and the box row count different matches').toContainText(/\b2 of 3 match/)

  await pickFacet(page, 'Set', 'Unleashed')
  await sell('Box 1, Section 1, Card 3')
  await expect(meta, 'control: the box row counts the answer under the filter').toHaveText('2 matches')
  await expect(status, 'with every match of the box sold, the line is blank or differs from the box row').toContainText(/\b2 of 3 match/)
})

/* Another window moves the box's only match, and the box is read again before the search is. The line counts as the box
 * row does until the answer is read again, with sold cards folded or shown. */
for (const hideSold of [true, false]) {
  test(`after a move elsewhere under a search, the open box counts as its box row does, with sold cards ${hideSold ? 'folded' : 'shown'}`, async ({ page }) => {
    const thievul = (index: number, box: number) =>
      card({ index, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 41, box, boxName: box === 7 ? 'ME01 spares' : undefined, boxTotal: 41 })
    const cards: Cards = {
      '2/1': card({ index: 1, state: 'identified', name: 'Inteleon', sku: '8937400', section: 1, sectionStart: 1, sectionEnd: 2 }),
      '2/2': thievul(2, 2),
      '7/40': thievul(40, 7),
    }
    await open(page, TWO_BOXES, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold })
    await page.getByRole('searchbox').fill('Thievul')
    const status = page.locator('.browse-status')
    const meta = page.locator('.browse-boxcell[aria-label^="ME01 commons"] .browse-boxcell-meta')
    await expect(meta, 'control: the box row counts its match').toHaveText('1 match')
    const press = async (name: string, box: number) => {
      const read = page.waitForResponse(new RegExp(`/inventory/${box}$`))
      await page.locator(`.browse-boxcell[aria-label^="${name}"]`).click()
      await (await read).finished()
      await afterPaint(page)
    }
    await press('ME01 spares', 7)
    cards['2/2'] = { ...card({ index: 2, state: 'moved', name: 'Thievul', sku: null, section: 1, sectionStart: 1, sectionEnd: 2 }), moved_to: '7/41' }
    cards['7/41'] = thievul(41, 7)
    await press('ME01 commons', 2)

    await expect(currentIdentity(page), 'control: the walk stands on the moved record').toHaveAttribute('data-departed', 'true')
    await expect(meta, 'control: the box row still counts the answer').toHaveText('1 match')
    await expect(status, 'the line is blank or differs from the box row').toContainText(/\b1 of 2 match/)
  })
}

/* A box that holds only the record of a move holds no match, with one printing of the card or with two to pick from. */
for (const printings of [1, 2]) {
  for (const hideSold of [true, false]) {
    test(`a move’s record is no match for its box, with ${printings} printing and sold cards ${hideSold ? 'folded' : 'shown'}`, async ({ page }) => {
      const thievul = (index: number, sku: string, box = 2) =>
        card({ index, state: 'identified', name: 'Thievul', sku, section: 1, sectionStart: 1, sectionEnd: 41, box, boxName: box === 7 ? 'ME01 spares' : undefined, boxTotal: 41 })
      const cards: Cards = {
        '2/1': thievul(1, '8937370'),
        ...(printings === 2 ? { '2/2': thievul(2, '8937399') } : {}),
        '7/41': thievul(41, '8937370', 7),
        '9/1': { ...card({ index: 1, state: 'moved', name: 'Thievul', sku: null, section: 1, sectionStart: 1, sectionEnd: 1, box: 9, boxName: 'Extra shelf' }), moved_to: '7/41' },
      }
      const boxes = { boxes: [...TWO_BOXES.boxes, { ...TWO_BOXES.boxes[1]!, box: 9, name: 'Extra shelf', cards: 1, fill: 1, next_index: 2, moved: 1 }] }
      await open(page, boxes, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold })
      await page.getByRole('searchbox').fill('Thievul')
      const meta = (box: string) => page.locator(`.browse-boxcell[aria-label^="${box}"] .browse-boxcell-meta`)
      await expect(meta('ME01 spares'), 'control: the box of the card itself counts it').toContainText('1 match')
      await expect.soft(meta('Extra shelf'), 'a box that holds only an old place does not read as no match').toHaveText('No match')
      await expect(page.locator('.browse-filterbar .bn-filtercount-figure'), 'the count of boxes takes in an old place').toHaveText('2 of 3 boxes')
    })
  }
}

test('a card that moved counts and lists no record of its old place as a second copy', async ({ page }) => {
  /* A card with a name and no SKU is searched by its name, so `do_search` answers it and the record of its old place
     in the one group with no SKU. */
  const cards: Cards = {
    ...CARDS,
    '2/2': { ...card({ index: 2, state: 'moved', name: 'Relicanth', sku: null, section: 1, sectionStart: 1, sectionEnd: 3 }), moved_to: '7/41' },
    '7/41': card({ index: 41, state: 'identified', name: 'Relicanth', sku: null, section: 1, sectionStart: 1, sectionEnd: 41, box: 7, boxName: 'ME01 spares', boxTotal: 41, cid: 'relicanth-cid' }),
  }
  const search = (query: string) => {
    const answer = searchAnswer(query, cards)
    const group = answer.groups[0]
    const held = cards['7/41']!
    group?.copies.unshift({ key: '7/41', state: held.state, state_at: held.state_at, has_photo: true, place: held.place })
    return answer
  }
  const answered = page.waitForResponse(/\/search\?/)
  await open(page, TWO_BOXES, { cards, search }, () => PRICING, SALE, {
    settle: '.browse-hero-side:not([data-pending])',
    route: '/#/inventory?box=7&card=relicanth-cid',
  })
  /* While the search is out the card's own row stands alone, so both counts are read after the answer is drawn. */
  await (await answered).finished()
  await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
  await afterPaint(page)

  await expect(currentIdentity(page), 'the walk does not stand on the card').toHaveAttribute('aria-label', 'Box 7, Section 1, Card 41')
  const captured = page.locator('.browse-hero-side:not([data-pending]) > *').filter({ hasText: /^\s*Captured/i })
  await expect.soft(captured.locator('b'), 'Captured counts the record of the old place').toHaveText('1')
  await expect(page.locator('.inventory-copies .card-locations-row'), 'the card pane lists the record of the old place').toHaveCount(1)
})

test('the card header counts sold copies in Captured, reads On Hand over the copies left, and draws no Stored', async ({ page }) => {
  /* Three copies of one SKU, one of them sold. Inventory's Captured is the record count and takes in
     the sold copy (CardHeroHead's own tip says so); the Orders walk's On Hand does not (its own case).
     The count left on hand is one name, On Hand, in the lead figure beside Live and Market (.claude/rules/app.md, One count, one name). */
  const cards: Cards = {
    ...CARDS,
    '2/1': card({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, cid: 'thievul-cid' }),
    '2/4': card({ index: 4, state: 'sold', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, BOXES, store, () => PRICING, SALE, {
    settle: '.browse-hero-side:not([data-pending])',
    route: '/#/inventory?box=2&card=thievul-cid',
  })

  await expect(page.locator('.browse-hero-name'), 'the header is the Thievul card').toContainText('Thievul')
  const side = page.locator('.browse-hero-side:not([data-pending])')
  await expect(side, 'the card figures are drawn').toHaveCount(1)
  const captured = side.locator(':scope > *').filter({ hasText: /^\s*Captured/i })
  await expect(captured, 'the Inventory header draws one Captured chip').toHaveCount(1)
  await expect(captured.locator('b'), 'Captured counts all three copies, the sold one included').toHaveText('3')
  await expect(side.locator(':scope > *').filter({ hasText: /^\s*On Hand/i }), 'Inventory draws no On Hand chip').toHaveCount(0)

  const lead = page.locator('.browse-hero-lead:not([data-pending])')
  const onHand = lead.locator('.browse-hero-fig').filter({ hasText: 'On Hand' })
  await expect(onHand, 'the Inventory header draws one On Hand figure in its lead').toHaveCount(1)
  await expect(onHand.locator('.browse-hero-fig-value'), 'On Hand counts the two copies on hand, not the sold one').toHaveText('2')
  await expect(lead, 'the Inventory header draws no Stored figure').not.toContainText('Stored')
})

test('D271 — a search that finds nothing offers the near name, and pressing it runs that search', async ({ page }) => {
  const cards: Cards = {
    '2/1': card({ index: 1, state: 'identified', name: 'Renekton', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
    '2/2': card({ index: 2, state: 'sold', name: 'Wobbuffet', sku: '9191919', section: 1, sectionStart: 1, sectionEnd: 3 }),
  }
  const store: Store = {
    cards,
    search: (query) => {
      const answer = searchAnswer(query, cards)
      return answer.groups.length === 0 && /rekenton/i.test(query) ? { ...answer, did_you_mean: 'Renekton' } : answer
    },
  }
  await open(page, TWO_BOXES, store, () => PRICING, SALE, { hideSold: true })

  await page.getByRole('searchbox').fill('Rekenton')
  const hint = page.getByRole('button', { name: 'Did you mean Renekton?' })
  await expect(hint).toBeVisible()
  /* D313: the line is drawn whole with the empty state, and is a thumb's height. */
  expect((await hint.boundingBox())?.height).toBeGreaterThanOrEqual(40)
  await hint.click()
  await expect(page.getByRole('searchbox')).toHaveValue('Renekton')
  await expect(page.getByText(/^Nothing matches/)).toHaveCount(0)

  /* While a newer text is being read, each sentence about the answer on screen names the text that answer is for. */
  const held = gate()
  await page.route(/\/search\?.*later/, async (route) => {
    await held.promise
    await route.fallback()
  })
  const readOut = async (text: string) => {
    const sent = page.waitForRequest(/\/search\?.*later/)
    await page.getByRole('searchbox').fill(text)
    await sent
    await afterPaint(page)
  }
  await page.getByRole('searchbox').fill('zzzz')
  await expect(page.getByText('Nothing matches “zzzz”', { exact: true })).toBeVisible()
  await readOut('zzzzlater')
  await expect.soft(page.getByText('Nothing matches “zzzz”', { exact: true }), 'the title names a text that is still being read').toBeVisible()

  await page.getByRole('searchbox').fill('Wobbuffet')
  const soldOut = page.getByText('Every card that matches “Wobbuffet” is sold, retired or moved.', { exact: true })
  await expect(soldOut).toBeVisible()
  await readOut('Wobbuffetlater')
  await expect(soldOut, 'the all-sold sentence names a text that is still being read').toBeVisible()
  held.release()
})

/* A CARD THE PIPELINE HAS NOT READ has no search answer, so its page builds the copy itself. That copy
   must carry the `cid` as well: the server refuses a move that names no card (D172). */
const UNREAD: Cards = {
  ...CARDS,
  '2/2': card({ index: 2, state: 'captured', name: null, sku: null, section: 1, sectionStart: 1, sectionEnd: 3, cid: 'unread-cid' }),
}

for (const move244 of [
  {
    title: 'UX-244 — one copy moves to another box from its own row, and the receipt names the section (D300)',
    store: ACROSS,
    route: '/#/inventory?box=2',
    path: '/inventory/2/1/move',
    body: { to_box: 7, section: '1' },
  },
  {
    title: 'UX-244 — an unread card moves from its card page, and the request carries its cid (D172)',
    store: { cards: UNREAD, search: (query: string) => searchAnswer(query, UNREAD) },
    route: '/#/inventory?box=2&card=unread-cid',
    path: '/inventory/2/2/move',
    body: { to_box: 7, section: '1', cid: 'unread-cid' },
  },
]) test(move244.title, async ({ page }) => {
  await open(page, TWO_BOXES, move244.store, () => PRICING, SALE, { route: move244.route })
  const sent: { path: string; body: unknown }[] = []
  await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
    const url = new URL(route.request().url())
    sent.push({ path: url.pathname, body: route.request().postDataJSON() })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        moved: '2/1',
        to: '7/41',
        box: 2,
        index: 1,
        new_box: 7,
        new_index: 41,
        card: { box: 7, index: 41, capture_id: 'cap-244', place: { label: 'ME01 spares, Section 1, Card 40' } },
      }),
    })
  })
  const row = page.locator('.card-locations-row.is-current')
  await row.getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await expect(dialog).toBeVisible()

  /* NO AUTO DEFAULT (the owner's ruling): the press stays disabled until a section is
     picked too, even though this box has exactly one. */
  const move = dialog.getByRole('button', { name: 'Move', exact: true })
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await expect(move).toBeDisabled()

  /* D313 — PICKING A SECTION MOVES NOTHING OUTSIDE THE DIALOG. The scrim behind it is
     `position: fixed` and already excluded; this is the walk underneath it. */
  const before = await settled(page)
  await dialog.locator('.bn-section-pick-item').click()
  await expect(move).toBeEnabled()
  const after = await settled(page)
  const moved = whatMoved(before, after)
  expect(moved, `${moved.length} elements outside the dialog moved on the pick:\n${moved.slice(0, 12).join('\n')}`).toEqual([])

  await move.click()

  await expect(page.locator('.bn-toast')).toContainText('ME01 spares, Section 1')
  expect(sent).toHaveLength(1)
  expect(sent[0]?.path).toBe(move244.path)
  expect(sent[0]?.body).toMatchObject(move244.body)
})

test('UX-244 — a stale section on Move re-opens the pick with one plain sentence (D300)', async ({
  page,
}) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'section_gone',
          message: 'ME01 spares has no section at divider 1 now. Read the box again and choose a section.',
        },
      }),
    })
  })
  const row = page.locator('.card-locations-row.is-current')
  await row.getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await dialog.locator('.bn-section-pick-item').click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()

  /* THE DIALOG STAYS OPEN, on the same box, with one plain sentence and a fresh
     section list rather than a toast the owner has to reopen the whole flow to answer. */
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.bn-notice-title')).toHaveText('Section 1 is gone. Choose another, then press Move.')
  const move = dialog.getByRole('button', { name: 'Move', exact: true })
  await expect(move).toBeDisabled()

  /* N1 — THE RE-PICK MUST ACTUALLY TAKE, AND STAY TAKEN. The sentence stays on screen (the
   * owner has not cancelled), so a pick after the 409 is not itself a NEW refusal — it must
   * not be wiped a beat after it lands, or the owner can never press Move again without
   * Cancel-and-reopen. A bare post-click check can catch a MOMENTARY enabled state before
   * an effect reverts it, so this waits out a full render pass first. */
  await dialog.locator('.bn-section-pick-item').click()
  await expect(move).toBeEnabled()
  await page.waitForTimeout(300) // keep: asserts the pick is not reverted a beat after it lands, a revert is an async effect that only elapsed time shows
  await expect(move).toBeEnabled()
  await expect(dialog.locator('.bn-section-pick-item[aria-checked="true"]')).toHaveCount(1)
})

test('(a) — the one-card Move panel also reads the boxes again after a stale section, and Move never reads enabled with nothing checked', async ({
  page,
}) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })

  let moveAttempted = false
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    const spares = moveAttempted
      ? { section: 1, start: 1, end: 41, count: 41, div: '50', name: null }
      : { section: 1, start: 1, end: 40, count: 40, div: '1', name: null }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        boxes: TWO_BOXES.boxes.map((record) =>
          record.box === 7 ? { ...record, sections_detail: [spares] } : record,
        ),
      }),
    })
  })
  await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
    moveAttempted = true
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'section_gone', message: 'ME01 spares has no section at divider 1 now.' },
      }),
    })
  })

  const row = page.locator('.card-locations-row.is-current')
  await row.getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await expect(dialog.locator('.bn-section-pick-count')).toHaveText('40 cards')
  await dialog.locator('.bn-section-pick-item').click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()

  await expect(dialog.locator('.bn-section-pick-count')).toHaveText('41 cards')
  await expect(dialog.locator('.bn-section-pick-item[aria-checked="true"]')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Move', exact: true })).toBeDisabled()
})

test('UN-14 — a move gets an undo, the same fast path a sale gets, and it never renumbers', async ({
  page,
}) => {
  /* `docs/specs/undo.md` §11.1: "Move, then undo. The card is back at its index, and nothing
   * else moves." No clock either (UN-5) — this reuses `remember`'s own rank mechanism, so
   * `U` and the toast's Undo reach the move exactly as they reach a sale or a retirement. */
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  const sent: { path: string; body: unknown }[] = []
  await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
    const url = new URL(route.request().url())
    const body = route.request().postDataJSON() as { undo?: boolean } | null
    sent.push({ path: url.pathname, body })
    if (body?.undo === true) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        /* `card` is required on `MoveUndoResult` (`types.ts`) — `doUndo` reads
         * `result.card.place?.label` unconditionally. This fixture omitted it entirely,
         * throwing client-side before the "Move undone" toast could ever show. */
        body: JSON.stringify({
          moved: '2/1',
          to: '2/1',
          box: 2,
          index: 1,
          undone: true,
          card: { capture_id: 'cap-14', place: { label: 'Box 2, Section 1, Card 1' } },
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        moved: '2/1',
        to: '7/41',
        box: 2,
        index: 1,
        new_box: 7,
        new_index: 41,
        card: { capture_id: 'cap-14' },
      }),
    })
  })
  const row = page.locator('.card-locations-row.is-current')
  await row.getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await expect(dialog).toBeVisible()
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  /* D300, no auto default: the section is the caller's own pick, never
   * omitted, so Move stays disabled until this box's one section is checked too. This test
   * predates that ruling and only ever picked the box. */
  await dialog.locator('.bn-section-pick-item').click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()

  const toast = page.locator('.bn-toast', { hasText: 'Moved to ME01 spares' })
  const undo = toast.getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  await undo.click()

  await expect(page.locator('.bn-toast', { hasText: 'Move undone' })).toBeVisible()
  expect(sent).toHaveLength(2)
  expect(sent[0]?.body).toMatchObject({ to_box: 7 })
  expect(sent[1]?.path).toBe('/inventory/2/1/move')
  expect(sent[1]?.body).toEqual({ cid: NO_CID, undo: true })
})

/** `TWO_BOXES` with what a move aimed back into box 2 needs: a layout token and divider keys. A key
 *  differs from its section's number and from its first card's place. */
function aimedBoxes(token: string, second: { start: number; end: number; count: number }) {
  return {
    boxes: TWO_BOXES.boxes.map((record) =>
      record.box !== 2
        ? { ...record, on_hand: record.cards }
        : {
            ...record,
            sections: [1, 6],
            layout_token: token,
            sections_detail: [
              { section: 1, start: 1, end: second.start - 1, count: second.start - 1, div: '1' },
              { section: 2, ...second, div: '6' },
            ],
          },
    ),
  }
}
const AIMED = aimedBoxes('tok-2-a', { start: 4, end: 5, count: 2 })

/** Moves the card the walk stands on into `ME01 spares`, through the dialog. */
async function moveToSpares(page: Page) {
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await expect(dialog).toBeVisible()
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await dialog.locator('.bn-section-pick-item').click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
}

/** `ACROSS` with its own copy of the cards, so a write can change what the next read answers, and boxes that
 *  `respace` re-draws under a new token. The re-space puts card 2/6's old place in section 1. */
async function openAimed(page: Page, over: Cards = {}) {
  const cards: Cards = { ...ELSEWHERE, ...over }
  let changed = false
  await open(
    page,
    () => (changed ? aimedBoxes('tok-2-b', { start: 6, end: 7, count: 2 }) : AIMED),
    { cards, search: (query) => searchAnswer(query, cards) },
    () => PRICING,
    SALE,
    { route: '/#/inventory?box=2' },
  )
  const respace = () => {
    changed = true
    cards['2/6'] = { ...inteleon({ index: 6, state: 'moved', at: 4, section: 1, sectionStart: 1, sectionEnd: 5 }), moved_to: '7/41' } as Cards[string]
  }
  return { cards, respace }
}

/** One record of the card these cases move, wherever it is. A move's record of an old place carries no SKU, as
 *  `move_card` leaves it. */
function inteleon(where: Omit<Parameters<typeof card>[0], 'name' | 'sku' | 'state'> & { state?: 'identified' | 'moved' }) {
  return card({ state: 'identified', ...where, name: 'Inteleon', sku: where.state === 'moved' ? null : '8937373' })
}
const IN_SPARES = { index: 41, box: 7, boxName: 'ME01 spares', boxTotal: 41, section: 1, sectionStart: 1, sectionEnd: 41 }

/** Card 2/6 (box 2, section 2) moves to box 7, and the move's own undo is refused `move_built_on`. The
 *  move back is answered in `do_move_card`'s own order: the section, the token, then whether the pair
 *  still names a section. `takes` is the one pair the server still knows and the record the card lands as,
 *  or null for none. */
async function builtOnMoves(page: Page, cards: Cards, takes: { token: string; section: string; back: ReturnType<typeof card> } | null) {
  const sent: { path: string; body: Record<string, unknown> }[] = []
  await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
    const url = new URL(route.request().url())
    const body = route.request().postDataJSON() as Record<string, unknown>
    sent.push({ path: url.pathname, body })
    const answer = (status: number, json: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(json) })
    const refuse = (status: number, code: string, message: string) => answer(status, { error: { code, message } })
    if (body.undo === true) return refuse(409, 'move_built_on', 'This move can no longer be undone. Move the card back instead.')
    if (url.pathname !== '/inventory/7/41/move') {
      cards['2/6'] = { ...inteleon({ index: 6, state: 'moved', at: 4, section: 2, sectionStart: 4, sectionEnd: 5 }), moved_to: '7/41' } as Cards[string]
      cards['7/41'] = inteleon(IN_SPARES)
      return answer(200, { moved: '2/6', to: '7/41', box: 2, index: 6, new_box: 7, new_index: 41, card: { capture_id: 'cap-6', cid: takes?.back.cid } })
    }
    if (body.section === undefined) {
      return refuse(400, 'section_required', 'Choose the section of the box the card goes into. A move has no default place. Send `section`, a section\'s `div` from GET /boxes.')
    }
    if (body.layout_token === undefined) return refuse(400, 'layout_token_required', 'Send `layout_token` from GET /boxes beside the section it names.')
    if (takes === null || body.layout_token !== takes.token || body.section !== takes.section) {
      return refuse(409, 'section_gone', 'The sections of ME01 commons changed after the screen read them. Read the box again and choose a section.')
    }
    /* A fresh index, never the tombstoned one: the toast reads this label. */
    cards['7/41'] = { ...inteleon({ ...IN_SPARES, state: 'moved' }), moved_to: '2/9' } as Cards[string]
    cards['2/9'] = takes.back
    return answer(200, { moved: '7/41', to: '2/9', box: 7, index: 41, new_box: 2, new_index: 9, card: { capture_id: 'cap-6', label: takes.back.label } })
  })
  return sent
}

/** Walks to card 2/6, the first of section 2, and moves it. */
async function moveFromSectionTwo(page: Page) {
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Inteleon' }).click()
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toHaveAttribute('aria-label', 'Box 2, Section 2, Card 1')
  await moveToSpares(page)
  const toast = page.locator('.bn-toast', { hasText: 'Moved to ME01 spares' })
  await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible()
  return toast
}

test('UN-14 — a move built on is moved back into the section the card came from', async ({ page }) => {
  /* `server.ts:moveCard`'s own doc comment: once either box has changed again since a move,
   * `undoMove` refuses `move_built_on`, and the fix is an ORDINARY `moveCard` again, aimed at
   * the transplant's CURRENT position, back to the box the receipt started from. The server takes
   * no move without a section and its layout token. */
  const { cards } = await openAimed(page)
  const back = inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 })
  const sent = await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back })
  const toast = await moveFromSectionTwo(page)
  await toast.getByRole('button', { name: 'Undo' }).click()

  await expect.poll(() => sent.length, { message: 'no move back went out' }).toBeGreaterThanOrEqual(3)
  expect(sent[1]?.path).toBe('/inventory/2/6/move')
  expect(sent[1]?.body).toEqual({ cid: NO_CID, undo: true })
  expect(sent[2]?.path).toBe('/inventory/7/41/move')
  expect(sent[2]?.body, 'the move back does not name the section the card came from').toMatchObject({ to_box: 2, section: '6', layout_token: 'tok-2-a' })
  const backToast = page.locator('.bn-toast', { hasText: 'Move undone' })
  await expect(backToast).toBeVisible()
  /* FINDING #5: the toast names where the remedy actually put it, never the receipt's stale place. */
  await expect(backToast).toContainText('Section 2, Card 3')
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity'), 'the walk did not follow the card back').toHaveAttribute('aria-label', 'Box 2, Section 2, Card 3')
  expect(sent).toHaveLength(3)
})

test('UN-14 — a move back whose section is gone names the section that holds the old place now', async ({ page }) => {
  const { cards, respace } = await openAimed(page)
  const back = inteleon({ index: 9, at: 4, section: 1, sectionStart: 1, sectionEnd: 5 })
  const sent = await builtOnMoves(page, cards, { token: 'tok-2-b', section: '1', back })
  const toast = await moveFromSectionTwo(page)
  respace()
  await toast.getByRole('button', { name: 'Undo' }).click()

  await expect.poll(() => sent.length, { message: 'no second aim went out' }).toBeGreaterThanOrEqual(4)
  expect(sent[2]?.body, 'the first aim is not the section the card came from').toMatchObject({ to_box: 2, section: '6', layout_token: 'tok-2-a' })
  expect(sent[3]?.path).toBe('/inventory/7/41/move')
  expect(sent[3]?.body, 'the second aim does not name the section of the old place').toMatchObject({ to_box: 2, section: '1', layout_token: 'tok-2-b' })
  await expect(page.locator('.bn-toast', { hasText: 'Move undone' })).toContainText('Section 1, Card 4')
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity'), 'the walk did not follow the card back').toHaveAttribute('aria-label', 'Box 2, Section 1, Card 4')
  expect(sent).toHaveLength(4)
})

test('UN-14 — a move back the server cannot place says the card stays, to use Move, and drops the Undo', async ({ page }) => {
  /* After the move, box 2 is re-spaced: the old place (the fourth card) is in section 1 now, and
   * the key `6` names a later section. */
  const { cards, respace } = await openAimed(page)
  const sent = await builtOnMoves(page, cards, null)
  const toast = await moveFromSectionTwo(page)
  respace()
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => sent.filter((s) => s.body.layout_token === 'tok-2-b').length, { message: 'no aim went out under the new token' }).toBeGreaterThan(0)

  const stays = /stays|still (in|at)|where it is|did not move|has not moved|was not moved/i
  const choose = /choose (a|the) section/i
  const told = page.locator('.bn-toast, .bn-notice')
  await expect(told.filter({ hasText: new RegExp(`${stays.source}|${choose.source}`, 'i') }).first()).toBeVisible()
  await expect(page.getByText(choose).filter({ visible: true }), 'the Undo asks for a section it cannot give').toHaveCount(0)
  await expect(told.filter({ hasText: stays }).filter({ hasText: /\bMove\b/ }), 'nothing says the card stays and to use Move').not.toHaveCount(0)
  await expect(page.getByText('Move undone')).toHaveCount(0)
  expect(sent.filter((s) => s.body.section === '6' && s.body.layout_token === 'tok-2-b'), 'an old key went out under a new token').toEqual([])

  await expect(page.getByRole('button', { name: 'Undo' }), 'the dead Undo is still offered').toHaveCount(0)
  const out = sent.length
  await page.keyboard.press('u')
  await afterPaint(page)
  expect(sent, 'U still reaches the dropped receipt').toHaveLength(out)

  await page.getByRole('button', { name: 'Show Card' }).click()
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity'), 'Show Card did not land on the live card').toHaveAttribute('aria-label', 'Box 7, Section 1, Card 41')
})

/** One answer for a move write. `lost`: the request gets no reply. */
type MoveAnswer = { status: number; json: unknown } | 'lost'

/** Answers chosen move writes ahead of the handler already on the route; null passes the write on to it.
 *  Returns every move write sent, whichever handler answers it. */
async function answerMoves(page: Page, pick: (path: string, body: Record<string, unknown>) => MoveAnswer | null) {
  const seen: { path: string; body: Record<string, unknown> }[] = []
  await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
    const path = new URL(route.request().url()).pathname
    const body = route.request().postDataJSON() as Record<string, unknown>
    seen.push({ path, body })
    const answer = pick(path, body)
    if (answer === null) return route.fallback()
    if (answer === 'lost') return route.abort('failed')
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.json) })
  })
  return seen
}

const refusedMove = (status: number, code: string, message: string): MoveAnswer => ({ status, json: { error: { code, message } } })
const BUSY_UNDO = refusedMove(423, 'store_busy', 'The store was busy with another write. Nothing was moved.')

/** Holds the named write until `release`, then passes it on. `sent` holds the body of every write on the route. */
async function holdWrite(page: Page, url: RegExp, holds: (body: { undo?: boolean }) => boolean) {
  const sent: { undo?: boolean }[] = []
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(url, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean }
    sent.push(body)
    if (holds(body)) await gate
    await route.fallback()
  })
  return { sent, release: () => release() }
}

const currentIdentity = (page: Page) => page.locator('.card-locations-row.is-current .card-locations-identity')
const tryAgain = (page: Page) => page.locator('.bn-toast').getByRole('button', { name: 'Try Again', exact: true })
const toastSaying = (page: Page, words: string | RegExp) => page.locator('.bn-toast', { hasText: words })

const CID_14 = 'a1'.repeat(32)

/** Walks to card `number` of `ME01 spares` through the box list. A moved record's pane lists its own row only, so a
 *  press on the card is made on the card's own pane. */
async function walkToSpares(page: Page, number = '41') {
  const spares = page.locator('.browse-boxcell[aria-label^="ME01 spares"]')
  await spares.click()
  await expect(spares).toHaveAttribute('aria-current', 'true')
  /* The box cell is marked before the box's own cards are read, and until they are the list keeps the rows of the
     box that stood before, marked busy. Folds opened in that list are not this box's folds. */
  await expect(page.locator('.browse-list:not([aria-busy])')).toBeVisible()
  await expandAll(page)
  const slot = page.locator('.browse-row-slot', { hasText: new RegExp(`^\\D*${number}$`) })
  await page.locator('.browse-row').filter({ has: slot }).click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', `Box 7, Section 1, Card ${number}`)
}

test('UN-14 back — a lost reply to a move back says so, and Try Again finds the card already back', async ({ page }) => {
  const { cards } = await openAimed(page)
  const back = inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6, cid: CID_14 })
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back })
  let backs = 0
  await answerMoves(page, (path, body) => {
    if (path !== '/inventory/7/41/move' || body.undo === true) return null
    backs += 1
    /* The place now holds a moved record, so the server's aim check refuses the card's name there. */
    if (backs > 1) return refusedMove(409, 'card_changed', 'The card at that place is not this one. Nothing was written.')
    /* The store did the move back, and the reply never arrives. */
    cards['7/41'] = { ...inteleon({ ...IN_SPARES, state: 'moved', cid: CID_14 }), moved_to: '2/9' } as Cards[string]
    cards['2/9'] = back
    return 'lost'
  })
  const moved = await moveFromSectionTwo(page)
  await moved.getByRole('button', { name: 'Undo' }).click()

  const unconfirmed = toastSaying(page, 'The store did not confirm the undo')
  await expect(unconfirmed, 'the lost reply does not say the undo is unconfirmed').toContainText('Press Try Again')
  await tryAgain(page).click()

  const already = toastSaying(page, 'Inteleon is already back in ME01 commons.')
  await expect(already, 'the second press does not say the card is already back').toContainText('This press moved nothing.')
  await expect(currentIdentity(page), 'the walk did not follow the card back').toHaveAttribute('aria-label', 'Box 2, Section 2, Card 3')
  await expect(tryAgain(page), 'a Try Again is still offered for a move that is undone').toHaveCount(0)
})

test('UN-14 back — a move back the full disk fails names the disk, and keeps Try Again', async ({ page }) => {
  const message = "The Mac's disk is full. Free some space, then check what was saved and try again."
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, null)
  await answerMoves(page, (_path, body) => (body.undo === true ? refusedMove(507, 'disk_full', message) : null))
  const moved = await moveFromSectionTwo(page)
  await moved.getByRole('button', { name: 'Undo' }).click()

  const body = toastSaying(page, 'The store did not confirm the undo').locator('.bn-toast-body')
  await expect(body).toHaveText(/^Inteleon, .+\. The change may or may not be saved\. The Mac's disk is full\./)
  await expect(body, 'a press is offered as the cure in the words').not.toContainText('Press Try Again')
  await expect(tryAgain(page), 'the receipt lost its Try Again').toBeVisible()
})

for (const link of ['broken', 'cleared by a delete'] as const) {
  test(`UN-14 back — a refused move back keeps Try Again, and a card whose link is ${link} says only that`, async ({ page }) => {
    const { cards } = await openAimed(page)
    await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back: inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 }) })
    let backs = 0
    await answerMoves(page, (path, body) => {
      if (path !== '/inventory/7/41/move' || body.undo === true) return null
      backs += 1
      if (backs === 1) return BUSY_UNDO
      delete cards['7/41']
      /* The store clears a move's link only when it deletes the card that the link names. */
      if (link !== 'broken') cards['2/6'] = { ...cards['2/6']!, moved_to: null } as Cards[string]
      return refusedMove(404, 'card_not_found', 'No card stands there.')
    })
    const moved = await moveFromSectionTwo(page)
    await moved.getByRole('button', { name: 'Undo' }).click()

    await expect(toastSaying(page, 'The store was busy with another write.'), 'the refusal is not said').toBeVisible()
    await tryAgain(page).click()

    if (link === 'broken') {
      const told = toastSaying(page, 'This press did not move Inteleon.')
      await expect(told, 'the second press does not say the moves cannot be followed').toContainText(
        "Banchi cannot follow this card's moves from here.",
      )
      await expect(told, 'the toast says twice that nothing moved').not.toContainText('moved nothing')
      await expect(tryAgain(page)).toHaveCount(0)
      /* The press is made over an open Manage sheet, which would cover what the search finds. */
      await openBoxOps(page)
      await told.getByRole('button', { name: 'Search by Name' }).click()
      await expect(page.getByRole('searchbox'), 'the search was not made for the card’s name').toHaveValue('Inteleon')
      await expect(page.locator('.boxops-sheet'), 'the sheet stays over the search').toHaveCount(0)
    } else {
      await expect(toastSaying(page, 'Inteleon is no longer in ME01 spares.'), 'the delete is not said').toContainText('The card was deleted.')
      await expect(tryAgain(page)).toHaveCount(0)
    }
  })
}

test('UN-14 back — Try Again while the card is sold where it went stays, and works once the sale is undone', async ({ page }) => {
  const { cards } = await openAimed(page)
  const back = inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 })
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back })
  let undos = 0
  let sold = false
  const seen = await answerMoves(page, (path, body) => {
    if (body.undo === true) {
      undos += 1
      return undos === 1 ? BUSY_UNDO : null
    }
    if (path === '/inventory/7/41/move' && sold) return refusedMove(409, 'card_sold', 'This card is sold. Undo the sale first.')
    return null
  })
  await page.route(/\/inventory\/7\/41\/sold$/, async (route) => {
    sold = (route.request().postDataJSON() as { undo?: boolean }).undo !== true
    await route.fallback()
  })
  const moved = await moveFromSectionTwo(page)
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(tryAgain(page)).toBeVisible()

  await walkToSpares(page)
  await copyRow(page, 'Box 7, Section 1, Card 41').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(toastSaying(page, 'Marked sold')).toBeVisible()
  await tryAgain(page).click()

  await expect(toastSaying(page, 'This card is sold.'), 'the press did not reach the server’s refusal').toBeVisible()
  await expect(tryAgain(page), 'a refusal a later press can clear took Try Again away').toBeVisible()

  await page.keyboard.press('u')
  await expect(toastSaying(page, 'Sale undone')).toBeVisible()
  const before = seen.length
  await tryAgain(page).click()
  await expect(toastSaying(page, 'Move undone'), 'Try Again did not work after the sale was undone').toContainText('Section 2, Card 3')
  expect(seen.length).toBeGreaterThan(before)
})

test('UN-14 back — a move’s Undo refused for a card this screen retired leads to the card', async ({ page }) => {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back: inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 }) })
  let undos = 0
  let retired = false
  await answerMoves(page, (path, body) => {
    if (body.undo === true) {
      undos += 1
      return undos === 1 ? BUSY_UNDO : null
    }
    if (path === '/inventory/7/41/move' && retired) {
      return refusedMove(409, 'card_retired', 'This card is retired. Undo the retirement first.')
    }
    return null
  })
  await page.route(/\/inventory\/7\/41\/retire$/, async (route) => {
    retired = true
    cards['7/41'] = card({ ...IN_SPARES, state: 'retired', name: 'Inteleon', sku: '8937373' })
    await route.fulfill({
      json: { position: '7/41', box: 7, index: 41, undone: false, state: 'retired', previous_state: 'identified', reason: 'damaged', restores_to: 'identified', listing: null, card: null },
    })
  })
  const moved = await moveFromSectionTwo(page)
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(tryAgain(page)).toBeVisible()

  await walkToSpares(page)
  await copyRow(page, 'Box 7, Section 1, Card 41').getByRole('button', { name: 'Retire' }).click()
  await page.locator('.inventory-retire-reason').first().click()
  await expect.poll(() => retired).toBe(true)
  await tryAgain(page).click()

  const told = standingToasts(page).filter({ hasText: 'It is retired.' })
  await expect(told, 'nothing says how to bring the retired card back').toContainText('Bring this card back')
  await expect(told.getByRole('button', { name: 'Show Card' }), 'the refusal offers no way to the retired card').toBeVisible()
})

for (const [press, code, how] of [
  ['Mark Sold', 'card_retired', 'retired'],
  ['Retire', 'already_sold', 'sold'],
] as const) {
  test(`${press} of a card that was ${how} elsewhere says so and leads to the card`, async ({ page }) => {
    const refusal = { status: 409, body: { error: { code, message: `This card is ${how}.` } } }
    await open(page, BOXES, STORE, () => PRICING, () => refusal, { retire: () => refusal })
    const row = copyRow(page, CARD_1)
    if (press === 'Retire') {
      await row.getByRole('button', { name: 'Retire' }).click()
      await page.locator('.inventory-retire-reason').first().click()
    } else {
      await row.getByRole('button', { name: /^Mark Sold/ }).click()
    }
    const told = standingToasts(page).filter({ hasText: `It is ${how}.` })
    await expect(told, `nothing says the card is ${how}`).toContainText('Bring this card back')
    await expect(told, 'the toast does not say which press failed').toContainText(press === 'Retire' ? 'This press did not retire' : 'This press did not mark')
    await expect(told.getByRole('button', { name: 'Show Card' }), 'the refusal offers no way to the card').toBeVisible()
    /* A sale of a retired card is still owed once the card is back. A retire of a sold card owes no sale. */
    const sellAfter = /Bring this card back[\s\S]*\bmark\b[^.]*\bsold\b/i
    if (press === 'Mark Sold') await expect(told, 'the toast does not say to mark it sold once it is back').toContainText(sellAfter)
    else await expect(told, 'the toast says to mark a sold card sold again').not.toContainText(sellAfter)
  })
}

for (const gone of [
  { what: 'a sold card', how: 'sold', name: 'Inteleon', says: 'It is sold.', leads: /Box 2, Section 2, Card /, cid: '', alone: false },
  { what: 'a sold card with no name', how: 'sold', name: null, says: 'It is sold.', leads: /Box 2, Section 2, Card /, cid: '', alone: false },
  { what: 'a card that already moved', how: 'moved', name: 'Inteleon', says: 'It has already moved. Show the card to see where it is.', leads: /^Box 7, Section 1, Card 41$/, cid: 'inteleon-cid', alone: false },
  /* The hand pick is that one card, so nothing is left in it. */
  { what: 'the only card picked', how: 'sold', name: 'Inteleon', says: 'It is sold.', leads: /Box 2, Section 2, Card /, cid: '', alone: true },
] as const) {
  test(`the box sheet’s Move refused for ${gone.what} names it and leads there`, async ({ page }) => {
    /* A moved card is named at its new place, so only its cid finds it in the pick. */
    const { cards } = await openAimed(page, gone.cid === '' ? {} : { '2/6': inteleon({ index: 6, at: 4, section: 2, sectionStart: 4, sectionEnd: 5, cid: gone.cid }) })
    await answerMoveAsLeft(page, cards, gone)
    const kept = await pressAMoveWithTheLeaver(page, gone.alone)

    /* A refusal of the whole pick names the box, since the toast can be read over another one. */
    const title = gone.alone
      ? `This press did not move ${gone.name}.`
      : `This press moved no card out of ME01 commons, because of ${gone.name ?? 'a card with no name'}.`
    const told = standingToasts(page).filter({ hasText: title })
    await expect(told, 'no refusal stands under this title').toBeVisible()
    await expect(told, 'the refusal does not say what happened to the card').toContainText(gone.says)
    await told.getByRole('button', { name: 'Show Card' }).click()
    await expect(currentIdentity(page), 'Show Card did not land on the card').toHaveAttribute('aria-label', gone.leads)
    await expect(page.locator('.boxops-sheet'), 'the sheet stays over the card').toHaveCount(0)

    /* A LOOK AT ANOTHER BOX'S MOVE draws none of these choices, and does not use them up. */
    await goToBox(page, 'ME01 spares')
    await page.getByRole('button', { name: 'Manage' }).click()
    const other = page.locator('.boxops-sheet')
    await other.getByRole('button', { name: /^Move,/ }).click()
    await expect(other.locator('.bn-section-pick-item'), 'another box starts with a destination picked').toHaveCount(0)
    await expect(other, 'another box starts with a hand pick').toContainText('Moves all')
    await other.getByRole('button', { name: 'Close' }).click()
    await expect(other).toHaveCount(0)

    /* THE CHOICES ARE STILL THERE: back on the box, its Move holds the hand pick, the destination and the section. */
    await page.locator('.browse-boxcell[aria-label^="ME01 commons"]').click()
    await page.getByRole('button', { name: 'Manage' }).click()
    const sheet = page.locator('.boxops-sheet')
    const moveRow = sheet.getByRole('button', { name: /^Move,/ })
    await expect(moveRow.or(sheet.locator('.bn-set-picker')).first()).toBeVisible()
    if (await moveRow.isVisible()) await moveRow.click()
    await expect(sheet.locator('.bn-field .bn-pick-value'), 'the destination box is lost').toHaveText('ME01 spares')
    await expect(sheet.locator('.bn-section-pick-item input:checked, .bn-section-pick-item[aria-checked="true"], .bn-section-pick-item[aria-pressed="true"]'), 'the section pick is lost').toHaveCount(1)
    if (gone.alone) {
      await expect(sheet, 'an empty pick is not said').toContainText('No card is picked.')
      await expect(sheet, 'an empty pick is said as the whole box').not.toContainText('Moves all')
      return
    }
    await expect(sheet.locator('.bn-set-picker-card').filter({ hasText: kept }).locator('input'), 'the hand pick is lost').toBeChecked()
    /* The card that left is out of the pick: kept there, unseen, it would refuse every next press. */
    await expect(sheet, 'the pick is not the one card that stayed').toContainText('Moves the 1 selected card.')
  })
}

/** Refuses box 2's Move because the card at 2/6 has left, after `held` resolves, and changes `cards` to say so. */
async function answerMoveAsLeft(
  page: Page,
  cards: Cards,
  gone: { how: 'sold' | 'moved'; name: string | null; cid: string },
  held: Promise<void> = Promise.resolve(),
) {
  await page.route(/\/inventory\/2\/move$/, async (route) => {
    await held
    const moved = gone.how === 'moved'
    cards['2/6'] = moved
      ? ({ ...inteleon({ index: 6, at: 4, state: 'moved', section: 2, sectionStart: 4, sectionEnd: 5 }), moved_to: '7/41' } as Cards[string])
      : card({ index: 6, at: 4, state: 'sold', name: 'Inteleon', sku: '8937373', section: 2, sectionStart: 4, sectionEnd: 5 })
    if (moved) cards['7/41'] = inteleon({ ...IN_SPARES, cid: gone.cid })
    const left = { how: gone.how, box: moved ? 7 : 2, index: moved ? 41 : 6, cid: gone.cid, name: gone.name }
    await route.fulfill({
      status: 409,
      json: { error: { code: `card_${gone.how}`, message: 'The server’s own words.', data: { left } } },
    })
  })
}

/** Presses box 2's Move on a hand pick of the card that will have left, and beside it the first card unless `alone`.
 *  Returns the first card's words. */
async function pressAMoveWithTheLeaver(page: Page, alone: boolean): Promise<string> {
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'Some cards' }).click()
  await page.locator('.bn-set-picker').getByRole('button', { name: 'None' }).click()
  const picks = page.locator('.bn-set-picker-card')
  const kept = (await picks.nth(0).innerText()).trim()
  if (!alone) await picks.nth(0).locator('input').check()
  await picks.nth(3).locator('input').check()
  await page.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await page.locator('.bn-section-pick-item').click()
  await page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true }).click()
  return kept
}

/* ONE MANAGE SHEET SERVES EVERY BOX, so what it holds for one box or one opening is never drawn for the next. */
async function goToBox(page: Page, name: 'ME01 commons' | 'ME01 spares') {
  const cell = page.locator(`.browse-boxcell[aria-label^="${name}"]`)
  await cell.click()
  await expect(cell).toHaveAttribute('aria-current', 'true')
}

/** A hand pick of one card of box 2, with box 7 and a section of it chosen: Move stands ready. */
async function readyAMove(page: Page) {
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  const sheet = page.locator('.boxops-sheet')
  await sheet.locator('.bn-set-picker').getByRole('button', { name: 'Some cards' }).click()
  await sheet.locator('.bn-set-picker').getByRole('button', { name: 'None' }).click()
  await sheet.locator('.bn-set-picker-card input').first().check()
  await sheet.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await sheet.locator('.bn-section-pick-item').first().click()
  await expect(sheet.getByRole('button', { name: 'Move', exact: true })).toBeEnabled()
}

/** Opens Manage on the box the walk stands on, and reads that it shows its front. */
async function manageAtTheFront(page: Page, box: string) {
  await page.getByRole('button', { name: 'Manage' }).click()
  const sheet = page.locator('.boxops-sheet')
  await expect(sheet.locator('.inv-sheet-title')).toHaveText(box)
  await expect(sheet.getByRole('button', { name: /^Move,/ }), 'the sheet did not open at its front').toBeVisible()
  return sheet
}

for (const next of [
  { what: 'another box', box: 'ME01 spares' },
  { what: 'the same box', box: 'ME01 commons' },
] as const) {
  test(`the box sheet closed in the middle of a Move opens at its front for ${next.what}, with nothing picked`, async ({ page }) => {
    await open(page, AIMED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    await readyAMove(page)
    const sheet = page.locator('.boxops-sheet')
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    await goToBox(page, next.box)
    await manageAtTheFront(page, next.box)

    await sheet.getByRole('button', { name: /^Move,/ }).click()
    await expect(sheet.getByRole('button', { name: 'Move', exact: true }), 'Move is ready with nothing picked here').toBeDisabled()
    await expect(sheet.locator('.bn-section-pick-item'), 'a destination stands picked').toHaveCount(0)
    await expect(sheet, 'the hand pick is still standing').toContainText('Moves all')
  })
}

test('a name typed for one box and not saved is not in the Rename field of the next box', async ({ page }) => {
  await open(page, AIMED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  await openBoxOps(page)
  const sheet = page.locator('.boxops-sheet')
  await sheet.getByRole('button', { name: 'Rename' }).click()
  await sheet.getByLabel('Name').fill('Holo rares')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)

  await goToBox(page, 'ME01 spares')
  await manageAtTheFront(page, 'ME01 spares')

  await sheet.getByRole('button', { name: 'Rename' }).click()
  await expect(sheet.getByLabel('Name'), 'Save would give this box the name typed for another').toHaveValue('ME01 spares')
})

for (const said of [
  {
    what: 'the receipt of a Move',
    make: async (page: Page) => {
      await page.route(/\/inventory\/2\/move$/, (route) =>
        route.fulfill({ json: { box: 2, to_box: 7, moved: 1, cards: [{ moved: '2/1', to: '7/41', box: 2, index: 1, new_box: 7, new_index: 41 }] } }),
      )
      await readyAMove(page)
      await page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true }).click()
    },
    words: /Moved \d+ card/,
  },
  {
    what: 'a refused Rename',
    make: async (page: Page) => {
      await page.route(/\/boxes\/2$/, (route) =>
        route.fulfill({ status: 409, json: { error: { code: 'name_taken', message: 'Another box already has that name.' } } }),
      )
      await openBoxOps(page)
      const sheet = page.locator('.boxops-sheet')
      await sheet.getByRole('button', { name: 'Rename' }).click()
      await sheet.getByLabel('Name').fill('ME01 spares')
      await sheet.getByRole('button', { name: 'Save name' }).click()
    },
    words: /Another box already has that name/,
  },
]) {
  test(`${said.what} on one box is not drawn on the sheet of the next`, async ({ page }) => {
    await open(page, AIMED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    await said.make(page)
    const sheet = page.locator('.boxops-sheet')
    await expect(sheet).toContainText(said.words)
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    await goToBox(page, 'ME01 spares')
    await page.getByRole('button', { name: 'Manage' }).click()
    await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 spares')

    await expect(sheet, 'this box is told what happened on another').not.toContainText(said.words)
  })
}

/** `AIMED` with a listing hold on box 2, so its Manage sheet draws all three Danger rows. */
const STOCKED = { boxes: AIMED.boxes.map((record) => (record.box === 2 ? { ...record, listed: 3 } : record)) }

/** The three Danger writes of box 2: the row, the press that sends it, and what says it is out. */
const DANGER = {
  Release: {
    row: /^Release the listing hold/,
    fire: RELEASE_PRESS,
    url: /\/boxes\/2\/listings\/release$/,
    running: 'Releasing…',
    receipt: /Released 2 SKUs in ME01 commons/,
  },
  Reclaim: {
    row: /^Reclaim the photographs/,
    fire: 'Delete 2 photographs from ME01 commons permanently',
    url: /\/boxes\/2\/photos\/reclaim$/,
    running: 'Reclaiming…',
    receipt: /Reclaimed 2 photographs from ME01 commons/,
  },
  Delete: {
    row: /^Delete$/,
    fire: 'Delete this box permanently',
    url: /\/boxes\/2$/,
    running: 'Deleting…',
    receipt: /There is no undo/,
  },
} as const

async function pressDanger(page: Page, write: keyof typeof DANGER) {
  await openBoxOps(page)
  const sheet = page.locator('.boxops-sheet')
  await sheet.getByRole('button', { name: DANGER[write].row }).click()
  await sheet.getByRole('button', { name: DANGER[write].fire }).click()
}

async function pressARename(page: Page) {
  await openBoxOps(page)
  const sheet = page.locator('.boxops-sheet')
  await sheet.getByRole('button', { name: 'Rename' }).click()
  await sheet.getByLabel('Name').fill('Holo rares')
  await sheet.getByRole('button', { name: 'Save name' }).click()
}

/* A SHEET CLOSED BEFORE ITS WRITE ANSWERS has nowhere to say a failure, so a toast says it and names the box. */
for (const late of [
  { what: 'a Rename', how: 'is refused', press: pressARename, url: /\/boxes\/2$/, answer: 'refused', said: ['ME01 commons was not changed'] },
  {
    what: 'a Rename',
    how: 'gets no answer',
    press: pressARename,
    url: /\/boxes\/2$/,
    answer: 'lost',
    said: ['The store did not confirm the change to ME01 commons', 'Open Manage on that box to see what it holds.'],
  },
  {
    what: 'a Release',
    how: 'is refused',
    press: (page: Page) => pressDanger(page, 'Release'),
    url: DANGER.Release.url,
    answer: 'refused',
    said: ['ME01 commons was not changed'],
  },
  {
    what: 'a Reclaim',
    how: 'gets no answer',
    press: (page: Page) => pressDanger(page, 'Reclaim'),
    url: DANGER.Reclaim.url,
    answer: 'lost',
    said: ['The store did not confirm the reclaim from ME01 commons', 'Some photographs may already be gone.'],
  },
  {
    what: 'a Release',
    how: 'gets no answer',
    press: (page: Page) => pressDanger(page, 'Release'),
    url: DANGER.Release.url,
    answer: 'lost',
    said: ['The store did not confirm the Release of ME01 commons', /Open Manage on that box/],
    /* The server wrote it before the answer was lost, so the box now reads listed 0 and draws no Release row. */
    wrote: true,
  },
  {
    what: 'a Delete',
    how: 'gets no answer',
    press: (page: Page) => pressDanger(page, 'Delete'),
    url: DANGER.Delete.url,
    answer: 'lost',
    /* The Delete may have taken the box, so the person is not sent to open it. */
    said: ['The store did not confirm the Delete of ME01 commons', 'Look in the list of boxes.', 'If that box is still there, press Delete on it again.'],
  },
  {
    what: 'a Delete',
    how: 'is refused for cards still listed',
    press: (page: Page) => pressDanger(page, 'Delete'),
    url: DANGER.Delete.url,
    answer: 'refused',
    /* A Delete was not made, and a move frees the box whatever holds it. */
    said: ['ME01 commons was not deleted', /\bmov(e|ing)\b/i],
    refusal: { code: 'box_not_empty_of_commitments', message: 'Box 2 holds listed cards: SKU 8937373, SKU 8937370.' },
  },
] as const) {
  test(`${late.what} that ${late.how} after its sheet closed is said in a toast that names the box`, async ({ page }) => {
    let written = false
    await open(page, () => (written ? AIMED : STOCKED), ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    let held = false
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    await page.route(late.url, async (route) => {
      if (route.request().method() === 'GET') return route.fallback()
      held = true
      await gate
      written = 'wrote' in late
      if (late.answer === 'lost') return route.abort('failed')
      const refusal = ('refusal' in late ? late.refusal : undefined) ?? { code: 'name_taken', message: 'Another box already has that name.' }
      await route.fulfill({ status: 409, json: { error: refusal } })
    })
    await late.press(page)
    await expect.poll(() => held, { message: 'the write never went out' }).toBe(true)
    const sheet = page.locator('.boxops-sheet')
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    release()

    for (const words of late.said) await expect(toastSaying(page, words), 'no toast says what became of the write').toBeVisible()
    if ('wrote' in late) {
      /* At 1440 a name of a figure on the sheet stands on one line. */
      await setViewport(page, { width: 1440, height: 900 })
      const lines = await toastSaying(page, late.said[0]).evaluate((node) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
        const found: number[] = []
        for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
          const at = text.textContent?.indexOf('Listing-held') ?? -1
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(text, at)
          range.setEnd(text, at + 'Listing-held'.length)
          found.push(new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size)
        }
        return found
      })
      expect.soft(lines.filter((count) => count > 1), '"Listing-held" is split over two lines').toEqual([])
      /* What the toast sends the person to is there on a box that reads listed 0. */
      await openBoxOps(page)
      const figure = sheet.locator('.bn-set-census-cell', { hasText: 'Listing-held' }).locator('dd')
      await expect(figure, 'the figure the toast names is not on the sheet').toHaveText('0')
      await expect(sheet.getByRole('button', { name: DANGER.Release.row }), 'the box still offers a Release').toHaveCount(0)
    }
    const listed = 'refusal' in late ? late.refusal : undefined
    if (listed === undefined) return
    /* The server's sentence lists cards and SKUs, so it waits behind its own press. */
    const told = toastSaying(page, late.said[0])
    /* Release keeps its condition: it is never named with no check of TCGplayer. */
    const shown = await told.innerText()
    expect(!/\bRelease\b/.test(shown) || /check/i.test(shown), 'Release is named with no condition').toBe(true)
    await expect(told.getByText(listed.message), 'the toast reads out the server’s list').toBeHidden()
    /* The press opens the words and takes no focus from the control of the sheet that holds it. */
    await openBoxOps(page)
    const closer = sheet.getByRole('button', { name: 'Close' })
    await closer.focus()
    await told.getByText('What the server said').click()
    await expect.soft(closer, 'the press on "What the server said" took the focus from the sheet').toBeFocused()
    await expect(told.getByText(listed.message), 'the server’s words cannot be reached').toBeVisible()
  })
}

/** A Delete of box 2, refused after its sheet closed, whose message holds a long list behind "What the server said".
 *  `older` refusals stand before it, so it is the newest of the stack and in front of them. Returns that message. */
async function refusedDeleteMessage(page: Page, older = 0): Promise<Locator> {
  const skus = Array.from({ length: 60 }, (_, n) => `SKU ${8937000 + n}`).join(', ')
  await open(page, STOCKED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let held = false
  await page.route(DANGER.Delete.url, async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    held = true
    await gate
    await route.fulfill({ status: 409, json: { error: { code: 'box_not_empty_of_commitments', message: `Box 2 holds listed cards: ${skus}.` } } })
  })
  await pressDanger(page, 'Delete')
  await expect.poll(() => held, { message: 'the Delete never went out' }).toBe(true)
  const sheet = page.locator('.boxops-sheet')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)
  for (let n = 0; n < older; n += 1) await raiseRefusal(page)
  release()
  const told = toastSaying(page, 'ME01 commons was not deleted')
  await expect(told).toBeVisible()
  return told
}

/** Opens Retire on the first copy of the card. Returns the dialog and its five reasons. */
async function retireReasons(page: Page): Promise<{ dialog: Locator; reasons: Control[] }> {
  await page.locator('.card-locations-row').first().getByRole('button', { name: 'Retire', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Retire/ })
  await expect(dialog).toBeVisible()
  await settleAnimations(page)
  const reasons: Control[] = (await dialog.getByRole('group', { name: 'Reason' }).getByRole('button').all()).map((at, n) => [`reason ${n + 1}`, at])
  expect(reasons.length, 'scope: the dialog offers its five reasons').toBe(5)
  return { dialog, reasons }
}

/* A MESSAGE THAT GROWS IS PLACED AGAIN. "What the server said" opens a long list in a message that stands under a dialog. */
for (const size of [
  { width: 820, height: 1180 },
  { width: 820, height: 900 },
]) test(`a message that grows under the Retire dialog at ${size.width}x${size.height} does not cover its Cancel`, async ({ page }) => {
  await setViewport(page, size)
  const told = await refusedDeleteMessage(page)
  const { dialog, reasons } = await retireReasons(page)
  const cancel: Control[] = [['Cancel', dialog.getByRole('button', { name: 'Cancel', exact: true })]]
  expect(await covered(page, cancel), 'control: the closed message leaves Cancel clear').toEqual([])
  expect(await covered(page, reasons), 'control: the closed message leaves every reason clear').toEqual([])
  const short = (await told.boundingBox())!.height

  await told.getByText('What the server said').click()
  await settleAnimations(page)
  await afterPaint(page)

  expect((await told.boundingBox())!.height, 'control: the message grew').toBeGreaterThan(short + 50)
  expect(await covered(page, cancel), 'the grown message covers Cancel of the dialog').toEqual([])

  await told.getByText('What the server said').click()
  await expect.poll(async () => (await told.boundingBox())!.height, { message: 'control: the message shrank' }).toBeLessThan(short + 1)
  await expect.poll(() => covered(page, reasons), { message: 'the message stays on the reasons after its words close' }).toEqual([])
})

/* A MESSAGE THAT LEAVES GIVES ITS HEIGHT BACK. Dismissed with its words open, it keeps its box until the others have gone,
   and they share one cell with it. A box still as tall as the words would keep each standing message that tall. */
for (const older of [1, 2]) test(`a message dismissed with its words open under the Retire dialog leaves ${older} standing at their own height and every reason clear`, async ({ page }) => {
  await setViewport(page, { width: 820, height: 900 })
  const told = await refusedDeleteMessage(page, older)
  const { reasons } = await retireReasons(page)
  expect(await covered(page, reasons), 'control: the closed messages leave every reason clear').toEqual([])
  const standing = page.locator('.bn-toasts .bn-toast:not([data-leaving])')
  const others = standing.filter({ hasNotText: 'ME01 commons was not deleted' })
  await expect(others, 'scope: the older refusals stand').toHaveCount(older)
  const heights = () => others.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))
  const own = Math.max(...(await heights()))

  await told.getByText('What the server said').click()
  await settleAnimations(page)
  await afterPaint(page)
  expect(Math.min(...(await heights())), 'control: the older messages are as tall as the open one').toBeGreaterThan(own + 50)

  await told.getByRole('button', { name: 'Dismiss' }).click()
  await expect(standing, 'control: the message in front is dismissed').toHaveCount(older)
  await settleAnimations(page)
  await afterPaint(page)
  await expect
    .configure({ soft: true })
    .poll(async () => (await heights()).filter((height) => height > own + 1), { message: 'a standing message keeps the height of the dismissed words' })
    .toEqual([])
  await expect.poll(() => covered(page, reasons), { message: 'standing messages cover these reasons after the dismissal' }).toEqual([])
})

/* A BOX DELETED UNDER ITS OWN REOPENED SHEET takes the sheet with it: the next box is not drawn in its place. */
test('a Delete answered under the reopened sheet of its box draws no sheet of another box', async ({ page }) => {
  const cards: Cards = { ...ELSEWHERE }
  let deleted = false
  await routeSets(page)
  await open(
    page,
    () => (deleted ? { boxes: STOCKED.boxes.filter((record) => record.box !== 2) } : STOCKED),
    { cards, search: (query) => searchAnswer(query, cards) },
    () => PRICING,
    SALE,
    { route: '/#/inventory?box=2' },
  )
  const { sent, release } = await holdWrite(page, DANGER.Delete.url, () => true)
  await pressDanger(page, 'Delete')
  await expect.poll(() => sent.length, { message: 'the delete never went out' }).toBe(1)
  const sheet = page.locator('.boxops-sheet')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await leaveWalk(page, 'another screen')
  await page.evaluate(() => (window.location.hash = '#/inventory?box=2'))
  await page.getByRole('button', { name: 'Manage' }).click()
  await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 commons')

  deleted = true
  for (const key of Object.keys(cards)) if (key.startsWith('2/')) delete cards[key]
  release()

  await expect(toastSaying(page, 'There is no undo')).toBeVisible()
  await expect(page.locator('.browse-boxcell[aria-label^="ME01 spares"]'), 'the walk did not leave the deleted box').toHaveAttribute('aria-current', 'true')
  await afterPaint(page)
  await expect(sheet, 'a sheet of another box stands where the deleted one was').toHaveCount(0)
})

/* A FOLLOW AFTER AN UNDO ASKS FOR NOTHING, so an open sheet and the walk under it stay as they are. */
test('an Undo that answers while Manage is open leaves the sheet and its typed name', async ({ page }) => {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back: inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 }) })
  const back = await holdWrite(page, /\/inventory\/7\/41\/move$/, (body) => body.undo !== true)
  const moved = await moveFromSectionTwo(page)
  /* The walk stands on the card where it went, in the other box, so the move back has a place to follow from. */
  await goToBox(page, 'ME01 spares')
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Inteleon' }).click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 7, Section 1, Card 41')
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => back.sent.length, { message: 'the move back never went out' }).toBe(1)
  await openBoxOps(page)
  const sheet = page.locator('.boxops-sheet')
  await sheet.getByRole('button', { name: 'Rename' }).click()
  await sheet.getByLabel('Name').fill('Holo rares')

  back.release()

  await expect(toastSaying(page, 'Move undone')).toBeVisible()
  await afterPaint(page)
  await expect(page.locator('.browse-boxcell[aria-label^="ME01 spares"]'), 'the walk moved under the open sheet').toHaveAttribute('aria-current', 'true')
  await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 spares')
  await expect(sheet.getByLabel('Name', { exact: true }), 'the sheet lost its typed name').toHaveValue('Holo rares')
})

/** The four writes of box 2's sheet that leave a receipt: what sends each, its answer and its receipt. */
const RECEIPT_WRITES = [
  {
    what: 'a Move',
    write: /\/inventory\/2\/move$/,
    method: 'POST',
    press: async (page: Page) => {
      await readyAMove(page)
      await page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true }).click()
    },
    answer: (route: Route) =>
      route.fulfill({ json: { box: 2, to_box: 7, moved: 1, cards: [{ moved: '2/1', to: '7/41', box: 2, index: 1, new_box: 7, new_index: 41 }] } }),
    receipt: /Moved 1 card from ME01 commons to ME01 spares, Section \d/,
  },
  {
    what: 'a Claims write',
    write: /\/inventory\/2$/,
    method: 'PUT',
    press: async (page: Page) => {
      await openBoxOps(page)
      await page.getByRole('button', { name: /^Claims/ }).click()
      await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
      await page.getByRole('textbox', { name: 'Note' }).fill('japanese')
      await page.getByRole('button', { name: /^Apply to/ }).click()
    },
    /* The answer `open` already gives a claims write. */
    answer: (route: Route) => route.fallback(),
    receipt: /2 cards changed\./,
  },
  ...(['Release', 'Reclaim'] as const).map((write) => ({
    what: `a ${write}`,
    write: DANGER[write].url,
    method: 'POST',
    press: (page: Page) => pressDanger(page, write),
    /* The answer `open` already gives it. */
    answer: (route: Route) => route.fallback(),
    receipt: DANGER[write].receipt,
  })),
]

/* A WRITE THAT LANDS AFTER ITS SHEET CLOSED leaves its receipt for the next opening of that box, and of no other. */
for (const landed of RECEIPT_WRITES) {
  test(`${landed.what} answered after its sheet closed shows its receipt when that box is opened again`, async ({ page }) => {
    /* A Move the server wrote counts one more card moved out of box 2 in every later read. */
    let moved = 0
    const boxes = () => ({ boxes: STOCKED.boxes.map((record) => (record.box === 2 ? { ...record, moved: record.moved + moved } : record)) })
    await open(page, boxes, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    let held = false
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    await page.route(landed.write, async (route) => {
      if (route.request().method() !== landed.method) return route.fallback()
      held = true
      await gate
      if (landed.what === 'a Move') moved = 1
      await landed.answer(route)
    })
    await landed.press(page)
    await expect.poll(() => held, { message: 'the write never went out' }).toBe(true)
    const sheet = page.locator('.boxops-sheet')
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    /* It lands while the other box's sheet is open. */
    await goToBox(page, 'ME01 spares')
    await manageAtTheFront(page, 'ME01 spares')
    const answered = page.waitForResponse((response) => response.request().method() === landed.method && landed.write.test(response.url()))
    release()
    await answered
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    await goToBox(page, 'ME01 commons')
    /* A Move's receipt is not to be seen before the box is read again, so that read is held on the first opening. */
    let readBoxes = () => {}
    if (landed.what === 'a Move') {
      const read = new Promise<void>((resolve) => (readBoxes = resolve))
      let asked = false
      await page.route(/\/boxes(\?.*)?$/, async (route) => {
        asked = true
        await read
        await route.fallback()
      })
      await page.getByRole('button', { name: 'Manage' }).click()
      await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 commons')
      await expect.soft.poll(() => asked, { message: 'opening Manage did not read the boxes again' }).toBe(true)
      await expect.soft(sheet.getByText(landed.receipt), 'the receipt is seen before the box was read again').toBeHidden()
      /* Closed before the read lands, the receipt was never seen, so it goes on waiting. */
      await sheet.getByRole('button', { name: 'Close' }).click()
      await expect(sheet).toHaveCount(0)
      readBoxes()
    }
    await page.getByRole('button', { name: 'Manage' }).click()
    await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 commons')
    await expect(sheet, 'the receipt of the write is lost with the sheet that sent it').toContainText(landed.receipt)
    if (landed.what === 'a Move') await expect(sheet.getByText(landed.receipt), 'the receipt stays unseen after the read landed').toBeVisible()

    await sheet.getByRole('button', { name: 'Close' }).click()
    await goToBox(page, 'ME01 spares')
    await manageAtTheFront(page, 'ME01 spares')
    await expect(sheet, 'this box is shown the receipt of another').not.toContainText(landed.receipt)
  })
}

const READ_FAILS = 'on another device and the read fails'

for (const undo of ['in this window', 'on another device', 'on another device with no other read', READ_FAILS] as const) {
  /* A read that fails shows nothing new, so the receipt is shown as it stands. */
  test(`a Move undone ${undo} before its box is opened again ${undo === READ_FAILS ? 'keeps its receipt' : 'leaves no receipt there'}`, async ({ page }) => {
    let moved = 0
    const boxes = () => ({ boxes: STOCKED.boxes.map((record) => (record.box === 2 ? { ...record, moved } : record)) })
    await open(page, boxes, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    /* The answer first: `holdWrite` is registered after it, holds the request and then falls back to it. */
    await page.route(/\/inventory\/2\/move$/, (route) =>
      route.fulfill({ json: { box: 2, to_box: 7, moved: 1, cards: [{ moved: '2/1', to: '7/41', box: 2, index: 1, new_box: 7, new_index: 41 }] } }),
    )
    const write = await holdWrite(page, /\/inventory\/2\/move$/, () => true)
    await readyAMove(page)
    const sheet = page.locator('.boxops-sheet')
    await sheet.getByRole('button', { name: 'Move', exact: true }).click()
    await expect.poll(() => write.sent.length, { message: 'the move never went out' }).toBe(1)
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)
    const answered = page.waitForResponse((response) => /\/inventory\/2\/move$/.test(response.url()))
    /* The screen reads the boxes once the Move lands, and holds that read: one card moved. */
    const landedRead = page.waitForResponse((response) => /\/boxes(\?|$)/.test(response.url()))
    moved = 1
    write.release()
    await answered
    await landedRead
    await afterPaint(page)

    /* The Undo takes the card back, so the next read counts none moved. */
    moved = 0
    if (undo === 'in this window') {
      await undoAMoveFromARefusedDelete(page, { box: 2, index: 1, cid: 'moved:one' })
      await page.getByRole('button', { name: 'Cancel' }).click()
    } else if (undo === 'on another device') {
      /* No write of this window's says it: leaving and coming back reads the boxes again. */
      await leaveWalk(page, 'another screen')
      const reread = page.waitForResponse((response) => /\/boxes(\?|$)/.test(response.url()))
      await page.evaluate(() => (window.location.hash = '#/inventory?box=2'))
      await reread
    }
    let failed = 0
    if (undo === READ_FAILS) {
      await page.route(/\/boxes(\?.*)?$/, (route) => {
        failed += 1
        return route.fulfill({ status: 500, json: { error: { code: 'store_error', message: 'The boxes could not be read.' } } })
      })
    }
    await manageAtTheFront(page, 'ME01 commons')
    if (undo === READ_FAILS) {
      await expect.poll(() => failed, { message: 'control: opening Manage did not read the boxes again' }).toBeGreaterThan(0)
      await expect(sheet.getByText(/Moved 1 card from ME01 commons/), 'the Move receipt is lost with the read that failed').toBeVisible()
      return
    }
    /* With no other read, opening Manage is what has to read the undone count. */
    await expect.soft(censusValue(page, 'Moved'), 'the Moved figure is not the one the store holds now').toHaveText('0')
    await expect(sheet, 'the sheet says cards were moved after the Move was undone').not.toContainText(/Moved \d/)
  })
}

test('the age of the listing figures is not the box before’s while the next read is on its way', async ({ page }) => {
  const listed = { boxes: STOCKED.boxes.map((record) => ({ ...record, listed: 3 })) }
  const old = { sku: '8937370', condition: 'Near Mint', pushed: 0, staged: 0, live: 3, at: '2026-08-01T12:00:00+00:00', staged_at: null, live_as_of: '2026-08-01T12:00:00+00:00', sold_here: 0, sold_here_at: null }
  await open(page, listed, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2', listings: { [old.sku]: old } })
  /* On its way: box 7's read is never answered. */
  await page.route(/\/inventory\/7$/, () => {})
  await openBoxOps(page)
  const sheet = page.locator('.boxops-sheet')
  await expect(sheet.locator('.boxops-readbound'), 'control: box 2 says the age of its own figures').toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)

  await goToBox(page, 'ME01 spares')
  await openBoxOps(page)
  await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 spares')
  await expect(sheet.locator('.boxops-readbound'), 'the age of box 2’s figures stands on box 7').toHaveCount(0)
})

/* A RECEIPT DRAWN ON AN OPEN SHEET GOES WITH THAT OPENING: an Undo or a later move can make it false after it. */
for (const landed of RECEIPT_WRITES.filter((write) => write.what === 'a Move' || write.what === 'a Claims write')) {
  const moved = landed.what === 'a Move'
  test(`${landed.what} answered on its open sheet shows its receipt for that opening only${moved ? ', and none after its Undo' : ''}`, async ({ page }) => {
    await open(page, STOCKED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    await page.route(landed.write, async (route) => {
      if (route.request().method() !== landed.method) return route.fallback()
      await landed.answer(route)
    })
    await landed.press(page)
    const sheet = page.locator('.boxops-sheet')
    await expect(sheet, 'control: the receipt stands on the sheet that sent the write').toContainText(landed.receipt)
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    await manageAtTheFront(page, 'ME01 commons')
    await expect.soft(sheet, 'the receipt stands on a later opening').not.toContainText(landed.receipt)
    if (!moved) return

    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)
    await undoAMoveFromARefusedDelete(page, { box: 2, index: 1, cid: 'moved:one' })
    /* The dialog of the refused delete stands over the screen until it is dismissed. */
    await page.getByRole('button', { name: 'Cancel' }).click()
    await manageAtTheFront(page, 'ME01 commons')
    await expect(sheet, 'the sheet says cards were moved after the Move was undone').not.toContainText(/Moved \d/)
  })
}

for (const screen of [
  { width: 1440, touch: false },
  { width: 820, touch: true },
]) {
  test.describe(`at ${screen.width} wide${screen.touch ? ' with a touch pointer' : ''}`, () => {
    test.use({ hasTouch: screen.touch })

    test(`the box sheet reopened while a Move is out says so on the Move row and why each other row is off, at ${screen.width}`, async ({ page }) => {
      await setViewport(page, { width: screen.width, height: 900 })
      await open(page, STOCKED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
      expect(await page.evaluate(() => matchMedia('(hover: none)').matches), 'the pointer is not the one this case names').toBe(screen.touch)
      let sent = 0
      let release = () => {}
      const gate = new Promise<void>((resolve) => (release = resolve))
      await page.route(/\/inventory\/2\/move$/, async (route) => {
        sent += 1
        await gate
        await route.fulfill({ json: { box: 2, to_box: 7, moved: 1, cards: [{ moved: '2/1', to: '7/41', box: 2, index: 1, new_box: 7, new_index: 41 }] } })
      })
      await readyAMove(page)
      const sheet = page.locator('.boxops-sheet')
      await sheet.getByRole('button', { name: 'Move', exact: true }).click()
      await expect.poll(() => sent, { message: 'the move never went out' }).toBe(1)
      await sheet.getByRole('button', { name: 'Close' }).click()
      await expect(sheet).toHaveCount(0)

      await page.getByRole('button', { name: 'Manage' }).click()
      await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 commons')
      const moveRow = sheet.getByRole('button', { name: /^Move,/ })
      await expect(moveRow, 'the Move row does not say it is being written').toContainText('Moving…')
      await expect(moveRow).toHaveAttribute('aria-busy', 'true')

      const others = [/^Claims,/, /^Rename,/, /^Sections,/, /^Naming,/, DANGER.Release.row, DANGER.Reclaim.row, DANGER.Delete.row]
      const tip = page.locator('.bn-icon-tip[data-tip-visible="true"]')
      for (const name of others) {
        const row = sheet.getByRole('button', { name })
        await expect(row, `${name.source} is offered while the Move is still out`).toBeDisabled()
        if (screen.touch) {
          /* The scroll is done first: a scroll after the tap takes the tip down. The row is off, so the tap is forced. */
          await row.scrollIntoViewIfNeeded()
          await afterPaint(page)
          /* The clicks above leave a mouse resting on the page, which a finger does not. The browser hears a resting
             mouse again after a tap, which leaves the row and takes the tip down, so it rests where the finger lands. */
          await row.hover()
          await expect(tip, `a resting pointer draws a reason before the tap on ${name.source}`).toHaveCount(0)
          await row.tap({ force: true })
        } else await row.hover()
        await expect(tip, `${name.source} is off with no reason`).toHaveText('Wait for the Move to finish.')
      }
      if (screen.touch) {
        await sheet.locator('.inv-sheet-title').tap()
        await expect(tip, 'a tap elsewhere leaves the reason standing').toHaveCount(0)
      }

      await sheet.getByRole('button', { name: 'Close' }).click()
      await goToBox(page, 'ME01 spares')
      await manageAtTheFront(page, 'ME01 spares')
      await expect(sheet.getByRole('button', { name: /^Move,/ }), 'another box is held by this Move').toBeEnabled()
      await sheet.getByRole('button', { name: 'Close' }).click()

      await goToBox(page, 'ME01 commons')
      await page.getByRole('button', { name: 'Manage' }).click()
      release()
      await expect(sheet, 'the receipt does not stand on the reopened sheet').toContainText(
        /Moved 1 card from ME01 commons to ME01 spares, Section \d/,
      )
      for (const name of [/^Move,/, ...others]) {
        await expect(sheet.getByRole('button', { name }), `${name.source} stays off after the Move answered`).toBeEnabled()
      }
      await expect(moveRow, 'the Move row still says it is being written').not.toContainText('Moving…')
      expect(sent, 'the Move went out twice').toBe(1)
    })
  })
}

/* A BOX HAS ONE WRITE OUT, whatever closed or unmounted the sheet that sent it. */
for (const held of [
  { write: 'Release', away: 'the sheet was closed' },
  { write: 'Reclaim', away: 'the sheet was closed' },
  { write: 'Delete', away: 'the sheet was closed' },
  /* Another screen unmounts the whole box screen, not the sheet alone. */
  { write: 'Release', away: 'another screen was visited' },
] as const) {
  test(`a ${held.write} still out after ${held.away} says so on its row and is not sent twice`, async ({ page }) => {
    const said = DANGER[held.write]
    await routeSets(page)
    await open(page, STOCKED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    const { sent, release } = await holdWrite(page, said.url, () => true)
    await pressDanger(page, held.write)
    await expect.poll(() => sent.length, { message: 'the write never went out' }).toBe(1)
    const sheet = page.locator('.boxops-sheet')
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)
    if (held.away === 'another screen was visited') {
      await leaveWalk(page, 'another screen')
      await page.evaluate(() => (window.location.hash = '#/inventory?box=2'))
    }

    await page.getByRole('button', { name: 'Manage' }).click()
    await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 commons')
    const row = sheet.getByRole('button', { name: said.row })
    await expect(row, 'the row does not say it is at work').toContainText(said.running)
    await expect(row).toHaveAttribute('aria-busy', 'true')
    for (const theme of ['light', 'dark'] as const) {
      await wear(page, theme)
      const word = '.boxops-sheet .bn-set-op[data-running="true"] .bn-set-op-detail'
      expect.soft(await contrastOf(page, word, { faded: true }), `the running word is too faint to read in ${theme}`).toBeGreaterThanOrEqual(4.5)
    }
    await row.click({ force: true })
    await expect(sheet.locator('.boxops-confirm'), 'the row opens a second press').toHaveCount(0)

    const answered = page.waitForResponse((response) => response.request().method() !== 'GET' && said.url.test(response.url()))
    release()
    await answered
    if (held.write === 'Delete') await expect(toastSaying(page, 'There is no undo')).toBeVisible()
    else await expect(sheet, 'the late receipt is not shown').toContainText(said.receipt)
    expect(sent.length, 'the write went out twice').toBe(1)
  })
}

/* A LATE ANSWER LEAVES THE OPEN SHEET, of another box or its own, and what is typed on it. Show Card on its toast
   then shuts that sheet, which would cover the card. */
for (const { late, box } of [
  { late: 'Move refused because a card left', box: 'ME01 spares' },
  { late: 'Move refused because a card left', box: 'ME01 commons' },
  { late: 'Delete that lands', box: 'ME01 spares' },
] as const) {
  /* A box with a Move out offers no Rename, so only another box's sheet holds a typed name. */
  const typed = box === 'ME01 spares'
  test(`the ${late} while the sheet of ${box} is open leaves that sheet, and Show Card shuts it`, async ({ page }) => {
    const { cards } = await openAimed(page)
    const held = gate()
    let kept = ''
    if (late === 'Delete that lands') {
      const write = await holdWrite(page, DANGER.Delete.url, () => true)
      void held.promise.then(write.release)
      await pressDanger(page, 'Delete')
      await expect.poll(() => write.sent.length, { message: 'the delete never went out' }).toBe(1)
    } else {
      await answerMoveAsLeft(page, cards, { how: 'sold', name: 'Inteleon', cid: '' }, held.promise)
      const out = page.waitForRequest(/\/inventory\/2\/move$/)
      kept = await pressAMoveWithTheLeaver(page, false)
      await out
    }
    const sheet = page.locator('.boxops-sheet')
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    await goToBox(page, box)
    if (typed) {
      await manageAtTheFront(page, box)
      await sheet.getByRole('button', { name: 'Rename' }).click()
      await sheet.getByLabel('Name').fill('Holo rares')
    } else await page.getByRole('button', { name: 'Manage' }).click()
    await expect(sheet.locator('.inv-sheet-title')).toHaveText(box)
    held.release()

    const told = standingToasts(page).filter({ hasText: late === 'Delete that lands' ? 'There is no undo' : 'because of Inteleon.' })
    await expect(told, 'the late answer is not said').toBeVisible()
    if (typed) await expect(sheet.getByLabel('Name'), 'the late answer took this box’s sheet or its typed name').toHaveValue('Holo rares')
    await expect(sheet.locator('.inv-sheet-title'), 'the late answer took the open sheet').toHaveText(box)
    if (late === 'Delete that lands') return

    await expect(told).toContainText('It is sold.')
    await told.getByRole('button', { name: 'Show Card' }).click()
    await expect(currentIdentity(page), 'Show Card did not land on the card').toHaveAttribute('aria-label', /Box 2, Section 2, Card /)
    await expect(sheet, 'the sheet stays over the card').toHaveCount(0)
    await page.getByRole('button', { name: 'Manage' }).click()
    await expect(sheet.locator('.inv-sheet-title')).toHaveText('ME01 commons')
    await sheet.getByRole('button', { name: /^Move,/ }).click()
    await expect(sheet.locator('.bn-field .bn-pick-value'), 'the destination box is lost').toHaveText('ME01 spares')
    await expect(sheet.locator('.bn-set-picker-card').filter({ hasText: kept }).locator('input'), 'the hand pick is lost').toBeChecked()
    await expect(sheet, 'the pick is not the one card that stayed').toContainText('Moves the 1 selected card.')
  })
}

test('a Release refused after Cancel closed its confirm is said under its row', async ({ page }) => {
  await open(page, STOCKED, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  const held = gate()
  let sent = 0
  await page.route(DANGER.Release.url, async (route) => {
    sent += 1
    await held.promise
    await route.fulfill({ status: 409, json: { error: { code: 'listing_refused', message: 'The listing hold was not released.' } } })
  })
  await pressDanger(page, 'Release')
  await expect.poll(() => sent, { message: 'the release never went out' }).toBe(1)
  const sheet = page.locator('.boxops-sheet')
  await sheet.locator('.boxops-confirm').getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet.locator('.boxops-confirm')).toHaveCount(0)

  held.release()

  await expect(sheet, 'the refusal is lost with the confirm').toContainText('The listing hold was not released.')
})

/* THE DETAILS PANE STANDS WHILE THE WALK MOVES, so what its correction control holds for one card is never drawn for the next. */
async function openCorrectionOnThievul(page: Page) {
  await open(page)
  await expandAll(page)
  await page.route(/\/review\/2\/1\/catalog\?/, (route) =>
    route.fulfill({
      json: { box: 2, index: 1, game: 'pokemon', query: '', rows: [{ sku: '8925897', name: 'Adaptatron', set: 'Origins', number: '056/298', condition: 'Near Mint', market: '0.12' }], found: 1, truncated: false },
    }),
  )
  await page.route(/\/inventory\/2\/1\/correct$/, (route) =>
    route.fulfill({
      json: {
        position: '2/1', box: 2, index: 1, undone: false, sku: '8925897', condition: 'Near Mint', previous_sku: '8937370', released: {},
        restores_to: { sku: '8937370', condition: 'Near Mint', set_name: null, rarity: null, name: 'Thievul' },
        card: { ...CARDS['2/1'], sku: '8925897', name: 'Adaptatron' },
      },
    }),
  )
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await openDetails(page)
  await page.getByRole('button', { name: 'Wrong card?' }).click()
  await expect(page.locator('.card-correction').getByRole('button', { name: /Adaptatron/ })).toBeVisible()
}

async function walkToInteleon(page: Page) {
  await page.locator('.browse-row', { hasText: 'Inteleon' }).click()
  await expect(page.locator('.browse-hero-name')).toHaveText('Inteleon')
}

test('a search for the right card opened on one card is not left open on the next, where a pick would rewrite it', async ({ page }) => {
  await openCorrectionOnThievul(page)

  await walkToInteleon(page)

  await expect(page.locator('.card-correction').getByRole('button', { name: /Adaptatron/ }), 'the rows found for the first card are offered on this one').toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Wrong card?' })).toBeVisible()
})

test('a corrected card does not lend its new name and SKU to the next card', async ({ page }) => {
  await openCorrectionOnThievul(page)
  await page.locator('.card-correction').getByRole('button', { name: /Adaptatron/ }).click()
  await expect(page.locator('.card-correction-note')).toContainText('SKU 8925897')

  await walkToInteleon(page)

  await expect(page.locator('.card-correction'), 'this card is said to be the one just corrected').not.toContainText(/Adaptatron|8925897/)
  await expect(page.getByRole('button', { name: 'Wrong card?' })).toBeVisible()
})

test('UN-14 back — Try Again pressed while another Undo is out waits for it, then undoes its own move', async ({ page }) => {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back: inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 }) })
  let undos = 0
  const seen = await answerMoves(page, (_path, body) => {
    if (body.undo !== true) return null
    undos += 1
    /* The sale in the old box builds on the move, so the second press is answered `move_built_on`. */
    return undos === 1 ? BUSY_UNDO : null
  })
  const sale = await holdWrite(page, /\/inventory\/\d+\/\d+\/sold$/, (body) => body.undo === true)
  const moved = await moveFromSectionTwo(page)
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(tryAgain(page)).toBeVisible()

  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(toastSaying(page, 'Marked sold')).toBeVisible()
  await page.keyboard.press('u')
  await expect.poll(() => sale.sent.filter((body) => body.undo === true).length).toBe(1)

  await tryAgain(page).click()
  await afterPaint(page)
  expect(seen, 'Try Again did not wait for the Undo that is out').toHaveLength(2)
  sale.release()

  await expect.poll(() => seen.length, { message: 'Try Again was dropped: its undo never went out' }).toBe(4)
  expect(seen[2]).toMatchObject({ path: '/inventory/2/6/move', body: { undo: true } })
  expect(seen[3]).toMatchObject({ path: '/inventory/7/41/move', body: { to_box: 2 } })
  await expect(toastSaying(page, 'Move undone')).toContainText('Section 2, Card 3')
})

/* A newer act can take the card's own key while the move's receipt stands: the lost undo put the card back, and the write
 * on it is still out at the next press. Each press that names the move waits behind that write. Once it lands, the newer
 * act holds the key, so the press must undo nothing and say so. `U` leaves the move's toast and its Undo standing. */
for (const newer of [
  { what: 'a sale', url: /\/inventory\/2\/6\/sold$/, lands: 'Marked sold' },
  { what: 'a retirement another device made first', url: /\/inventory\/2\/6\/retire$/, lands: 'Already retired' },
].flatMap((act) => (['Try Again', 'U', 'the toast’s Undo'] as const).map((press) => ({ ...act, press })))) {
  test(`UN-14 back — ${newer.press} behind ${newer.what} of the same card undoes nothing and says so`, async ({ page }) => {
    const { cards } = await openAimed(page)
    const before = cards['2/6']!
    await builtOnMoves(page, cards, null)
    const seen = await answerMoves(page, (_path, body) => {
      if (body.undo !== true) return null
      cards['2/6'] = before
      delete cards['7/41']
      return 'lost'
    })
    await page.route(/\/inventory\/2\/6\/retire$/, (route) =>
      route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'already_retired', message: 'This copy is already retired.' } }) }),
    )
    const write = await holdWrite(page, newer.url, (body) => body.undo !== true)
    const moved = await moveFromSectionTwo(page)
    if (newer.press === 'Try Again') await moved.getByRole('button', { name: 'Undo' }).click()
    else await page.keyboard.press('u')
    await expect(toastSaying(page, 'The store did not confirm the undo')).toBeVisible()

    const row = page.locator('.card-locations-row.is-current')
    await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 2, Card 1')
    if (newer.lands === 'Marked sold') await row.getByRole('button', { name: /^Mark Sold/ }).click()
    else {
      await row.getByRole('button', { name: 'Retire' }).click()
      await page.locator('.inventory-retire-reason').first().click()
    }
    await expect.poll(() => write.sent.length).toBe(1)
    if (newer.press === 'Try Again') await tryAgain(page).click()
    else if (newer.press === 'U') await page.keyboard.press('u')
    else await moved.getByRole('button', { name: 'Undo' }).click()
    write.release()

    await expect(toastSaying(page, newer.lands)).toBeVisible()
    await afterPaint(page)
    expect(write.sent.filter((body) => body.undo === true), 'the press undid the newer act').toEqual([])
    if (newer.press === 'Try Again') await expect(toastSaying(page, 'This press undid nothing.'), 'the press does not say it undid nothing').toContainText('Inteleon has changed since that move.')
    else await expect(page.locator('.bn-toast', { hasText: /undid nothing|nothing was undone|has changed since|did not undo|cannot undo/i }), 'the press does not say it undid nothing').not.toHaveCount(0)
    expect(seen, 'the press sent the old move’s undo again').toHaveLength(2)
  })
}

test('UN-14 back — after an outage in the middle of a move back, the walk follows the card to its box', async ({ page }) => {
  const { cards } = await openAimed(page)
  const back = inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 })
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back })
  let down = false
  let failed = 0
  await page.route(/\/inventory\/2$/, async (route) => {
    if (!down || route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) })
    failed += 1
  })
  await answerMoves(page, (path) => {
    if (path === '/inventory/2/6/move') down = true
    return null
  })
  const moved = await moveFromSectionTwo(page)
  const outage = page.locator('.browse > .bn-notice')
  await expect(outage, 'the box read did not fail').toBeVisible()
  await expect(page.locator('.browse-row')).toHaveCount(0)
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(toastSaying(page, 'Move undone')).toBeVisible()
  /* The move, the refused undo and the move back each read the box again. A read still on its way when the store
     comes back is answered well and takes the notice away, so the press would not be the way back. */
  await expect.poll(() => failed, { message: 'the move and its undo have not had their three failed box reads' }).toBe(3)

  down = false
  await outage.getByRole('button', { name: 'Try again' }).click()
  await expect(currentIdentity(page), 'the walk did not follow the card back after the outage').toHaveAttribute('aria-label', 'Box 2, Section 2, Card 3')
})

test('UN-14 back — a box picked by hand drops a pending link to a card', async ({ page }) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: `/#/inventory?box=2&card=${'f'.repeat(64)}` })
  const spares = page.locator('.browse-boxcell[aria-label^="ME01 spares"]')
  await spares.click()
  await expandAll(page)
  await expect(page.locator('.browse-row', { hasText: 'Filler 2' }).first(), 'the dead link took the walk back off the box picked by hand').toBeVisible()
  await afterPaint(page)
  await expect(spares, 'the dead link took the walk back off the box picked by hand').toHaveAttribute('aria-current', 'true')
})

test('UN-14 back — the row of a record that moved offers no Mark Sold, Retire or Move', async ({ page }) => {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, null)
  await moveFromSectionTwo(page)
  await expect(currentIdentity(page)).toHaveAttribute('data-departed', 'true')

  const writes = /^(Mark Sold|Retire|Move)\b/
  await expect(page.locator('.card-locations-row.is-current').getByRole('button', { name: writes }), 'the moved record offers a write').toHaveCount(0)
  await walkToSpares(page)
  await expect(copyRow(page, 'Box 7, Section 1, Card 41').getByRole('button', { name: writes }), 'the live copy lost its writes').toHaveCount(3)
})

/** `do_move_card`'s refusal of a sold card, in its own words. */
const soldMove = (place: string) =>
  refusedMove(409, 'card_sold', `${place} is sold, so it cannot be changed here. If the sale was a mistake, undo it first, then try again.`)

for (const [state, refused] of [
  ['sold', soldMove('ME01 commons, Section 2, Card 1')],
  ['retired', refusedMove(409, 'card_retired', 'ME01 commons, Section 2, Card 1 is retired, so it cannot be moved. If it is back in the box, undo the retirement first, then try again.')],
] as const) {
  test(`a Move of a card that was ${state} elsewhere closes the dialog, leads to the card, and names no Undo the screen does not have`, async ({ page }) => {
    const { cards } = await openAimed(page)
    await answerMoves(page, () => {
      cards['2/6'] = card({ index: 6, at: 4, state, name: 'Inteleon', sku: '8937373', section: 2, sectionStart: 4, sectionEnd: 5 })
      return refused
    })
    await expandAll(page)
    await page.locator('.browse-row', { hasText: 'Inteleon' }).click()
    await moveToSpares(page)

    const told = standingToasts(page).filter({ hasText: `It is ${state}.` })
    await expect(told, `nothing says the card is ${state}`).toBeVisible()
    await expect(told.getByRole('button', { name: 'Show Card' }), 'the refusal offers no way to the card').toBeVisible()
    await expect(page.getByRole('dialog', { name: /^Move/ }), 'the dialog stays open for a card that no section can take').toHaveCount(0)
    await expect(currentIdentity(page)).toHaveAttribute('data-departed', 'true')
    await afterPaint(page)
    if ((await page.getByRole('button', { name: /^Undo/ }).count()) === 0) {
      await expect(told, 'the refusal says to undo it, and nothing on screen undoes it').not.toContainText(/\bundo\b/i)
    }
  })
}

test('UN-14 back — a move’s Undo refused for a sale made elsewhere leads to the sold card', async ({ page }) => {
  const { cards, moved } = await movedWithNamedCard(page)
  let sold = true
  await answerMoves(page, (path, body) => {
    if (body.undo === true || path !== '/inventory/7/41/move' || !sold) return null
    cards['7/41'] = card({ ...IN_SPARES, state: 'sold', name: 'Inteleon', sku: '8937373', cid: CID_14 })
    return soldMove('ME01 spares, Section 1, Card 41')
  })
  await page.route(/\/inventory\/7\/41\/sold$/, async (route) => {
    sold = false
    cards['7/41'] = inteleon({ ...IN_SPARES, cid: CID_14 })
    await route.fallback()
  })
  await moved.getByRole('button', { name: 'Undo' }).click()

  const told = standingToasts(page).filter({ hasText: /\bis sold\b|\bwas sold\b|\bsold\b.*\bmove/i })
  await expect(told, 'nothing says the card is sold').toBeVisible()
  await expect(told.getByRole('button', { name: 'Show Card' }), 'the refusal offers no way to the sold card').toBeVisible()
  await afterPaint(page)
  if ((await page.getByRole('button', { name: /^Undo (the )?sale/i }).count()) === 0) {
    await expect(told, 'the refusal says to undo a sale, and nothing on screen undoes it').not.toContainText(/\bundo (it|the sale)\b/i)
  }
  /* A touch screen has no U key, so the toast itself keeps the press that takes the move back. */
  const again = told.getByRole('button', { name: 'Try Again', exact: true })
  await expect(again, 'the refused Undo leaves no press to take the move back').toBeVisible()
  await told.getByRole('button', { name: 'Show Card' }).click()
  await expect(currentIdentity(page), 'Show Card did not land on the sold card').toHaveAttribute('aria-label', 'Was at Box 7, Section 1, Card 41')
  await expect(again, 'the press on Show Card took Try Again away').toBeVisible()

  await page.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Bring this card back' }).click()
  await expect(toastSaying(page, 'Sale undone'), 'the sale was not undone from the card’s own menu').toBeVisible()
  await again.click()
  await expect(toastSaying(page, 'Move undone'), 'Try Again did not take the move back once the card was brought back').toContainText('Section 2, Card 3')
})

test('UN-14 back — a card that slid, with its box unread, is not said to have left the box', async ({ page }) => {
  const { cards, moved } = await movedWithNamedCard(page)
  /* A lower card of box 7 is deleted, so the card is one number down, and box 7 cannot be read. */
  delete cards['7/41']
  cards['7/40'] = inteleon({ ...IN_SPARES, index: 40, boxTotal: 40, sectionEnd: 40, cid: CID_14 })
  cards['2/6'] = { ...cards['2/6']!, moved_to: '7/40' } as Cards[string]
  let down = true
  await page.route(/\/inventory\/7(\?.*)?$/, (route) =>
    down ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }) : route.fallback(),
  )
  await answerMoves(page, (path, body) => {
    if (body.undo === true) return null
    if (path === '/inventory/7/41/move') return refusedMove(404, 'card_not_found', 'No card stands there.')
    if (path !== '/inventory/7/40/move') return null
    return { status: 200, json: { moved: '7/40', to: '2/9', box: 7, index: 40, new_box: 2, new_index: 9, card: { capture_id: 'cap-6', label: 'Box 2, Section 2, Card 3' } } }
  })
  await moved.getByRole('button', { name: 'Undo' }).click()

  const told = standingToasts(page).filter({ has: page.getByRole('button', { name: 'Try Again', exact: true }) })
  await expect(told, 'the unread box leaves no Try Again').toBeVisible()
  await expect(told, 'a card that only slid is said to have left its box').not.toContainText(/no longer in|has left|is gone/i)
  down = false
  await tryAgain(page).click()
  await expect(toastSaying(page, 'Move undone'), 'Try Again did not move the card back').toContainText('Section 2, Card 3')
})

test('UN-14 back — a card that was moved again and then sold is said to be sold', async ({ page }) => {
  const { cards, moved } = await movedWithNamedCard(page)
  cards['7/41'] = { ...inteleon({ ...IN_SPARES, state: 'moved', cid: CID_14 }), moved_to: '7/55' } as Cards[string]
  cards['7/55'] = card({ ...IN_SPARES, index: 55, boxTotal: 55, sectionEnd: 55, state: 'sold', name: 'Inteleon', sku: '8937373', cid: CID_14 })
  await answerMoves(page, (path, body) =>
    body.undo !== true && path === '/inventory/7/41/move' ? refusedMove(409, 'card_changed', 'The card at that place is not this one. Nothing was written.') : null,
  )
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(standingToasts(page).filter({ hasText: /\bsold\b/i }), 'nothing says the card was sold').toBeVisible()
})

test('UN-14 back — a queued Undo of a move already taken back does not name the place the move put the card', async ({ page }) => {
  const { cards } = await openAimed(page)
  const before = cards['2/6']!
  await builtOnMoves(page, cards, null)
  await answerMoves(page, (_path, body) => {
    if (body.undo === true) {
      /* The store takes the move back, and the reply never arrives. */
      cards['2/6'] = before
      delete cards['7/41']
      return 'lost'
    }
    cards['2/6'] = { ...inteleon({ index: 6, state: 'moved', at: 4, section: 2, sectionStart: 4, sectionEnd: 5 }), moved_to: '7/41' } as Cards[string]
    cards['7/41'] = inteleon(IN_SPARES)
    /* `do_move_card` answers the card's row, with the place it landed. */
    return { status: 200, json: { moved: '2/6', to: '7/41', box: 2, index: 6, new_box: 7, new_index: 41, card: { capture_id: 'cap-6', place: cards['7/41']!.place } } }
  })
  const write = await holdWrite(page, /\/inventory\/2\/6\/sold$/, (body) => body.undo !== true)
  const moved = await moveFromSectionTwo(page)
  await expect(moved).toContainText('Box 7, Section 1, Card 41')
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(toastSaying(page, 'The store did not confirm the undo')).toBeVisible()

  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 2, Card 1')
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect.poll(() => write.sent.length).toBe(1)
  await tryAgain(page).click()

  const queued = toastSaying(page, 'Waits for the sale to save.')
  await expect(queued).toBeVisible()
  await expect(queued, 'the queued press names the place the card has already left').not.toContainText(/Card 41/)
  write.release()
})

/** A move back the server cannot place, on a card with thirty copies ahead of the one that moved, so its row is far
 *  down the list, and one copy in a thinner section, so a row is drawn below it. The toast it leaves carries Show Card.
 *  The window is short, so the page itself can scroll. */
async function strandedAmongMany(page: Page, size = { width: 1440, height: 600 }, rowBelow = true) {
  await setViewport(page, size)
  const { cards } = await openAimed(page)
  for (let index = 1; index <= 30; index += 1) {
    cards[`7/${index}`] = inteleon({ index, box: 7, boxName: 'ME01 spares', boxTotal: 41, section: 1, sectionStart: 1, sectionEnd: 41 })
  }
  await builtOnMoves(page, cards, null)
  const moved = await moveFromSectionTwo(page)
  /* Added after the move, which picks box 2's one Inteleon row. Without it the card's row is the last in the list. */
  if (rowBelow) cards['2/8'] = inteleon({ index: 8, at: 5, section: 2, sectionStart: 4, sectionEnd: 5 })
  await moved.getByRole('button', { name: 'Undo' }).click()
  const show = page.getByRole('button', { name: 'Show Card' })
  await expect(show).toBeVisible()
  return show
}

/** The walk goes to another card, so the list Show Card lands in is drawn fresh. */
async function walkAway(page: Page) {
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')
}

const landed = (page: Page) => currentIdentity(page)
const landedRow = (page: Page) => page.locator('.card-locations-row.is-current')
const THE_CARD = 'Box 7, Section 1, Card 41'

test('UN-14 back — Show Card brings the card’s row into view', async ({ page }) => {
  const show = await strandedAmongMany(page)
  await walkAway(page)
  await show.click()
  await expect(landed(page)).toHaveAttribute('aria-label', THE_CARD)
  const list = page.locator('.inventory-detail .card-locations-rows')
  expect(await list.evaluate((el) => el.scrollHeight > 2 * el.clientHeight), 'the list is short, so its row is in view anyway').toBe(true)
  await expect(landedRow(page), 'Show Card left the card’s row out of view').toBeInViewport({ ratio: 0.5 })
})

test('UN-14 back — Show Card does not scroll the page', async ({ page }) => {
  const show = await strandedAmongMany(page)
  expect(await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight), 'the page cannot scroll, so this proves nothing').toBe(true)
  await walkAway(page)
  /* From the top, so a shorter page cannot move it: only a scroll toward the row can. */
  await page.evaluate(() => window.scrollTo(0, 0))
  await settled(page)
  await show.click()
  await expect(landed(page)).toHaveAttribute('aria-label', THE_CARD)
  await settled(page)
  expect(await page.evaluate(() => window.scrollY), 'Show Card scrolled the page').toBe(0)
})

/* The last row of a list cannot be scrolled to the list's head, so the page is what is left to move. */
test('UN-14 back — Show Card on the last copy of a long list keeps the card’s name and photo on screen', async ({ page }) => {
  const show = await strandedAmongMany(page, { width: 1440, height: 600 }, false)
  await walkAway(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  await settled(page)
  await show.click()
  await expect(landed(page)).toHaveAttribute('aria-label', THE_CARD)
  await settled(page)
  const rows = page.locator('.inventory-detail .card-locations-row')
  await expect(rows.last(), 'the card’s row is not the last, so this proves nothing').toHaveClass(/is-current/)
  await expect.soft(page.locator('.browse-hero-name'), 'Show Card took the card’s name off the screen').toBeInViewport({ ratio: 1 })
  expect.soft((await page.locator('.browse-photo').boundingBox())!.y, 'Show Card took the top of the photo off the screen').toBeGreaterThanOrEqual(0)
  await expect(landedRow(page), 'Show Card left the card’s row out of view').toBeInViewport({ ratio: 0.5 })
})

for (const from of [
  { where: 'another card', walkThere: false },
  { where: 'that same card', walkThere: true },
]) {
  test(`UN-14 back — Show Card from By Set opens the walk on the card, when the walk last stood on ${from.where}`, async ({ page }) => {
    await page.route(/\/pipeline\/sets$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ at: '2026-09-25T00:00:00+00:00', groups: [], no_set: [] }) }),
    )
    const show = await strandedAmongMany(page)
    if (from.walkThere) {
      await walkToSpares(page)
    } else await walkAway(page)
    const sets = page.getByRole('button', { name: 'Sets', exact: true })
    await sets.click()
    await expect(page.locator('.browse')).toHaveCount(0)
    await show.click()
    await expect(sets, 'Show Card stayed on By Set').toHaveAttribute('aria-pressed', 'false')
    await expect(landed(page), 'the walk did not open on the card').toHaveAttribute('aria-label', THE_CARD)
    await expect(landedRow(page), 'the card’s row is out of view').toBeInViewport({ ratio: 0.5 })
  })
}

/* At 820 wide the panel stands in the page and its list of copies has no scroll of its own, so only the page can bring the row in. */
for (const from of ['the list', 'By Set'] as const) {
  test(`UN-14 back — at 820 wide Show Card from ${from} brings the card’s row into view`, async ({ page }) => {
    await page.route(/\/pipeline\/sets$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ at: '2026-09-25T00:00:00+00:00', groups: [], no_set: [] }) }),
    )
    const show = await strandedAmongMany(page, { width: 820, height: 1180 })
    await walkAway(page)
    if (from === 'By Set') {
      await page.getByRole('button', { name: 'Sets', exact: true }).click()
      await expect(page.locator('.browse')).toHaveCount(0)
    }
    await page.evaluate(() => window.scrollTo(0, 0))
    await settled(page)
    await show.click()
    await expect(landed(page)).toHaveAttribute('aria-label', THE_CARD)
    await settled(page)
    const list = page.locator('.inventory-detail .card-locations-rows')
    expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight), 'the list scrolls by itself, so this proves nothing about the page').toBeLessThanOrEqual(1)
    await expect(landedRow(page), 'the card’s row is out of view').toBeInViewport({ ratio: 1 })
  })
}

/* A By Set tile opens the walk on a card far down its list of copies. The press is treated as a walk press: the panel's
   own list may scroll, the page never, so the card's name and photo stay. At 820 that list has no scroll of its own. */
for (const [width, height] of [[1440, 600], [820, 1180]] as const) {
  test(`a By Set tile press leaves the page at its top, with the card’s name in view (${width})`, async ({ page }) => {
    await setViewport(page, { width, height })
    const tile = { sku: '8937370', cid: 'cid-many-35', box: 2, name: 'Thievul', number_display: '090/132', qty: 40, image_url: null, printing: null }
    await page.route(/\/pipeline\/sets$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ at: '2026-09-25T00:00:00+00:00', groups: [{ game: 'pokemon', set_name: 'ME01: Mega Evolution', cards: [tile] }], no_set: [] }),
      }),
    )
    /* The tiles ask for their sold prices, and this case reads none. */
    await page.route(/\/pipeline\/price-now\?/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prices: {} }) }))
    await open(page, BOXES, MANY_STORE, () => PRICING, SALE, { route: '/#/inventory?view=sets', settle: '.sets-tile' })
    await page.locator('.sets-tile', { hasText: 'Thievul' }).click()
    await expect(landed(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 35')
    await settled(page)
    const list = page.locator('.inventory-detail .card-locations-rows')
    if (width === 820) {
      expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight), 'scope: the list scrolls by itself, so the page is not at stake').toBeLessThanOrEqual(1)
      const foot = await landedRow(page).evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY)
      expect(foot, 'scope: the copy row stands in the first screenful, so no page scroll is at stake').toBeGreaterThan(height)
    } else {
      await expect(landedRow(page), 'the list did not scroll to the card’s row').toBeInViewport({ ratio: 0.5 })
    }
    expect(await page.evaluate(() => window.scrollY), 'the tile press scrolled the page').toBe(0)
    await expect(page.locator('.browse-hero-name'), 'the card’s name left the screen').toBeInViewport({ ratio: 1 })
  })
}

test('UN-14 back — at 820 wide Show Card brings a row that the window’s foot cuts whole into view', async ({ page }) => {
  const show = await strandedAmongMany(page, { width: 820, height: 1180 })
  await walkToSpares(page)
  await settled(page)
  /* An eighth of the row stands under the window's foot, where its Move button is. */
  const row = landedRow(page)
  await row.evaluate((el) => {
    const at = el.getBoundingClientRect()
    window.scrollBy(0, at.bottom - at.height / 8 - window.innerHeight)
  })
  await settled(page)
  const cut = await row.evaluate((el) => (el.getBoundingClientRect().bottom - window.innerHeight) / el.getBoundingClientRect().height)
  expect(cut, 'the row is not cut, so this proves nothing').toBeGreaterThan(0.1)
  await show.click()
  await expect(row, 'the card’s row is still cut').toBeInViewport({ ratio: 1 })
})

/* A toast that is dismissed keeps its box until the whole stack has faded, so "standing" leaves those out. */
const standingToasts = (page: Page) => page.locator('.bn-toast:not([data-leaving])')
const standingTryAgain = (page: Page) => standingToasts(page).getByRole('button', { name: /^try again$/i })
const routeSets = (page: Page) =>
  page.route(/\/pipeline\/sets$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ at: '2026-09-25T00:00:00+00:00', groups: [], no_set: [] }) }),
  )
/** Leaves the walk for the Map view of this screen, or for another screen. Both unmount the walk. */
async function leaveWalk(page: Page, where: 'the Map' | 'another screen') {
  if (where === 'the Map') await page.getByRole('button', { name: 'Map', exact: true }).click()
  else await page.evaluate(() => (window.location.hash = '#/orders'))
  await expect(page.locator('.browse')).toHaveCount(0)
}

for (const gone of [
  { where: 'the Map', answered: 'before', fault: null },
  { where: 'another screen', answered: 'before', fault: null },
  { where: 'the Map', answered: 'after', fault: null },
  /* A full disk and a damaged store: the toast names the cause and, with no press, still says where to look. */
  { where: 'the Map', answered: 'after', fault: BOX_READ_FAULTS[1]! },
  { where: 'another screen', answered: 'after', fault: BOX_READ_FAULTS[2]! },
] as const) {
  const answer = gone.fault === null ? '' : `, ${gone.fault.code}`
  test(`UN-14 back — no Try Again is left after leaving for ${gone.where}, when the undo was answered ${gone.answered} leaving${answer}`, async ({ page }) => {
    /* A Try Again that outlives the screen holds the old receipt, so a later move of the same card is what it undoes. */
    await routeSets(page)
    const { cards } = await openAimed(page)
    await builtOnMoves(page, cards, null)
    const failed = gone.fault === null ? BUSY_UNDO : refusedMove(gone.fault.status, gone.fault.code, gone.fault.message)
    await answerMoves(page, (_path, body) => (body.undo === true ? failed : null))
    const held = gate()
    if (gone.answered === 'after') {
      await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
        if ((route.request().postDataJSON() as { undo?: boolean }).undo === true) await held.promise
        await route.fallback()
      })
    }
    const moved = await moveFromSectionTwo(page)
    await moved.getByRole('button', { name: 'Undo' }).click()
    if (gone.answered === 'before') {
      await expect(standingTryAgain(page), 'the refused undo offers no Try Again').toHaveCount(1)
      /* By Set is the same screen, so the press stays. */
      await page.getByRole('button', { name: 'Sets', exact: true }).click()
      await expect(page.locator('.browse')).toHaveCount(0)
      await expect(standingTryAgain(page), 'By Set took the Try Again of this screen').toHaveCount(1)
      await leaveWalk(page, gone.where)
    } else {
      await leaveWalk(page, gone.where)
      held.release()
      if (gone.fault !== null) {
        const told = toastSaying(page, 'The store did not confirm the undo')
        await expect(told, 'the toast does not name the cause').toContainText(gone.fault.message)
        await expect(told, 'the toast does not say where to look').toContainText('Search for the card')
        await expect(told, 'the words offer a press that is not there').not.toContainText('Press Try Again')
        await expect(standingTryAgain(page), 'a Try Again outlived the screen').toHaveCount(0)
        return
      }
      await expect(toastSaying(page, 'The store was busy with another write.'), 'the refused undo is not said').toBeVisible()
      /* With no press on the toast, its words are the only next step. */
      await expect(toastSaying(page, 'The store was busy with another write.'), 'the toast gives no next step').toContainText(
        'This press did not move Inteleon. Search for the card to see where it is.',
      )
    }
    await expect(standingTryAgain(page), 'a Try Again outlived the screen').toHaveCount(0)
  })
}

test('UN-14 back — an Undo pressed on a toast while another Undo is out waits, then undoes its own sale', async ({ page }) => {
  const shop = sellableStore()
  const held = gate()
  const wire = await open(
    page,
    BOXES,
    shop.store,
    () => PRICING,
    movesOnSale((undo, key) => (undo ? shop.unsell(key) : shop.sell(key))),
    { holdSale: (_box, index, undo) => (undo && index === 1 ? held.promise : null) },
  )
  const undos = () => wire.filter((w) => w.path.endsWith('/sold') && (w.body as { undo?: boolean } | null)?.undo === true).map((w) => w.path)
  const row = page.locator('.card-locations-row.is-current')
  await expandAll(page)
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(toastSaying(page, 'Marked sold')).toHaveCount(1)
  await page.locator('.browse-row', { hasText: 'Inteleon' }).click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 2, Card 1')
  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(toastSaying(page, 'Marked sold')).toHaveCount(2)
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await row.getByRole('button', { name: /^Undo/ }).click()
  await expect.poll(() => undos().length).toBe(1)

  /* Only the newest receipt's toast still offers Undo. */
  const offer = standingToasts(page).getByRole('button', { name: 'Undo' })
  await expect(offer).toHaveCount(1)
  await offer.click()
  await expect(standingToasts(page).filter({ hasText: /wait/i }), 'the press is not said to wait').not.toHaveCount(0)
  /* A second press of the same act queues nothing more. */
  await page.keyboard.press('u')
  await afterPaint(page)
  expect(undos(), 'an undo went out ahead of the one that is out').toEqual(['/inventory/2/1/sold'])
  held.release()
  await expect.poll(undos, { message: 'the toast’s Undo never went out' }).toEqual(['/inventory/2/1/sold', '/inventory/2/6/sold'])
  await expect(toastSaying(page, 'Sale undone')).toHaveCount(2)
  await afterPaint(page)
  expect(undos()).toHaveLength(2)
})

/** Card 2/6 moves to box 7 as card 41, and its undo is refused `move_built_on` with a move back the server would take. */
async function movedWithNamedCard(page: Page) {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back: inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6, cid: CID_14 }) })
  const moved = await moveFromSectionTwo(page)
  return { cards, moved }
}

test('UN-14 back — a card that only slid one number in its box is moved back from the new number', async ({ page }) => {
  const { cards, moved } = await movedWithNamedCard(page)
  /* A lower card of box 7 is deleted: `do_remove_card` renumbers the card and points the move's record at its new key. The
     old key then holds no card. */
  delete cards['7/41']
  cards['7/40'] = inteleon({ ...IN_SPARES, index: 40, boxTotal: 40, sectionEnd: 40, cid: CID_14 })
  cards['2/6'] = { ...cards['2/6']!, moved_to: '7/40' } as Cards[string]
  const seen = await answerMoves(page, (path, body) => {
    if (body.undo === true) return null
    if (path === '/inventory/7/41/move') return refusedMove(404, 'card_not_found', 'No card stands there.')
    if (path !== '/inventory/7/40/move') return null
    return { status: 200, json: { moved: '7/40', to: '2/9', box: 7, index: 40, new_box: 2, new_index: 9, card: { capture_id: 'cap-6', label: 'Box 2, Section 2, Card 3' } } }
  })
  await moved.getByRole('button', { name: 'Undo' }).click()

  await expect.poll(() => seen.map((s) => s.path), { message: 'no move back went to the card’s new number' }).toContain('/inventory/7/40/move')
  expect(seen.find((s) => s.path === '/inventory/7/40/move')?.body).toMatchObject({ cid: CID_14, to_box: 2 })
  await expect(toastSaying(page, 'Move undone')).toContainText('Section 2, Card 3')
  await expect(toastSaying(page, 'This press did not move')).toHaveCount(0)
})

for (const records of ['two records', 'one record with a higher number'] as const) {
  test(`UN-14 back — a card that was moved again is not moved back by the old Undo, told by ${records}`, async ({ page }) => {
    const { cards, moved } = await movedWithNamedCard(page)
    if (records === 'two records') {
      /* Another device moved it on inside box 7: the old key holds that move's record. */
      cards['7/41'] = { ...inteleon({ ...IN_SPARES, state: 'moved', cid: CID_14 }), moved_to: '7/55' } as Cards[string]
    } else {
      /* The first undo's reply was lost and the card was moved there again: one record leads to it, at a higher number. */
      cards['2/6'] = { ...cards['2/6']!, moved_to: '7/55' } as Cards[string]
      cards['7/41'] = card({ ...IN_SPARES, state: 'identified', name: 'Eiscue', sku: '8937371' })
    }
    cards['7/55'] = inteleon({ ...IN_SPARES, index: 55, boxTotal: 55, sectionEnd: 55, cid: CID_14 })
    const seen = await answerMoves(page, (path, body) =>
      body.undo !== true && path === '/inventory/7/41/move' ? refusedMove(409, 'card_changed', 'The card at that place is not this one. Nothing was written.') : null,
    )
    await moved.getByRole('button', { name: 'Undo' }).click()
    await expect(standingToasts(page).filter({ hasText: /This press did not move|Move undone/ })).toBeVisible()
    await afterPaint(page)
    expect(seen.map((s) => s.path), 'the old Undo moved a card that had moved on').toEqual(['/inventory/2/6/move', '/inventory/7/41/move'])
    await expect(toastSaying(page, 'This press did not move Inteleon.')).toContainText('Section 1, Card 55')
    await expect(toastSaying(page, 'This press did not move Inteleon.'), 'a card that only moved is said to be sold').not.toContainText(/\bsold\b/i)
  })
}

test('UN-14 back — a reload while a move’s Undo is out asks first, or the Undo is offered again', async ({ page }) => {
  const { moved } = await movedWithNamedCard(page)
  const asks = () => unloadPrevented(page)
  expect(await asks(), 'the screen asks before a reload with nothing out').toBe(false)
  /* Held before the store sees it, so the card has not moved yet. */
  const held = gate()
  let out = 0
  await page.route(/\/inventory\/2\/6\/move$/, async (route) => {
    out += 1
    await held.promise
    await route.fallback()
  })
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => out).toBe(1)
  await afterPaint(page)
  if (await asks()) {
    /* It asks only while the Undo is out. */
    held.release()
    await expect(toastSaying(page, 'Move undone')).toBeVisible()
    await expect.poll(asks, { message: 'the screen still asks after the card is back' }).toBe(false)
    return
  }
  await page.reload()
  await expect(page.locator(VIEW)).toBeVisible()
  await expect(
    page.getByRole('button', { name: /^(Undo|Try Again)\b/ }).first(),
    'the reload asked nothing, and afterwards no Undo takes the card back',
  ).toBeVisible()
})

test('UN-14 back — pressing U twice on a refused undo of a move leaves one toast', async ({ page }) => {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, null)
  const seen = await answerMoves(page, (_path, body) => (body.undo === true ? BUSY_UNDO : null))
  await moveFromSectionTwo(page)
  const refusal = standingToasts(page).filter({ hasText: 'The store was busy with another write.' })
  await page.keyboard.press('u')
  await expect(refusal).toHaveCount(1)
  await page.keyboard.press('u')
  await expect.poll(() => seen.length).toBe(3)
  await afterPaint(page)
  await expect(refusal, 'one refusal stands twice').toHaveCount(1)
})

/** Walks to `name` and retires it. The write is held until `release`, and then refused: another device retired it first. */
async function holdRefusedRetirement(page: Page, name: 'Thievul' | 'Inteleon') {
  const [url, place] = name === 'Thievul' ? [/\/inventory\/2\/1\/retire$/, 'Box 2, Section 1, Card 1'] : [/\/inventory\/2\/6\/retire$/, 'Box 2, Section 2, Card 1']
  await page.route(url, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'already_retired', message: 'This copy is already retired.' } }) }),
  )
  const write = await holdWrite(page, url, () => true)
  await page.locator('.browse-row', { hasText: name }).first().click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', place)
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: 'Retire' }).click()
  await page.locator('.inventory-retire-reason').first().click()
  await expect.poll(() => write.sent.length).toBe(1)
  return write
}

/** A move's Undo pressed while `GET /boxes` fails: the Undo's own read and the screen's read after the write both
 *  fail. `set` says whether the boxes read fails from here on, and after `hang` a read is held until `set`. */
async function unreadUndo(page: Page, fault = { status: 500, code: 'store_unavailable', message: 'The store did not answer.' }) {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, { token: 'tok-2-a', section: '6', back: inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6 }) })
  let aims = 0
  /* The first aim finds its section gone, so the screen reads the boxes before the second. */
  await answerMoves(page, (path, body) => {
    if (path !== '/inventory/7/41/move' || body.undo === true) return null
    aims += 1
    return aims === 1 ? refusedMove(409, 'section_gone', 'The sections of ME01 commons changed after the screen read them.') : null
  })
  let down = false
  let held: ReturnType<typeof gate> | null = null
  let failed = 0
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    if (held !== null) await held.promise
    if (!down) return route.fallback()
    failed += 1
    await route.fulfill({ status: fault.status, contentType: 'application/json', body: JSON.stringify({ error: { code: fault.code, message: fault.message } }) })
  })
  const moved = await moveFromSectionTwo(page)
  await expect(currentIdentity(page)).toHaveAttribute('data-departed', 'true')
  down = true
  await moved.getByRole('button', { name: 'Undo' }).click()
  /* Two reads fail: the Undo's own, and the screen's read after the write. */
  await expect.poll(() => failed, { message: 'the two reads of the boxes did not fail' }).toBeGreaterThanOrEqual(2)
  await expect(standingTryAgain(page).first()).toBeVisible()
  await afterPaint(page)
  return {
    set: (fails: boolean) => {
      down = fails
      held?.release()
      held = null
    },
    hang: () => {
      held = gate()
    },
    undoToast: standingToasts(page).filter({ hasText: 'Undo could not read your boxes' }),
  }
}

/** The screen's own toast for a box list that is old. */
const oldListToast = (page: Page) => standingToasts(page).filter({ hasText: 'Could not read your boxes.' })

test('UN-14 back — a move’s Undo that could not read the boxes says so in one toast with one Try Again', async ({ page }) => {
  const { set, undoToast } = await unreadUndo(page)
  await expect(standingTryAgain(page), 'one failed read of the boxes offers two Try Again presses').toHaveCount(1)
  const oldLine = undoToast.getByText('This is the old box list.', { exact: true })
  await expect(oldLine, 'the Undo’s toast does not say the box list is old').toBeVisible()

  /* A sale of another card writes, and the read after it lands. */
  set(false)
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(toastSaying(page, 'Marked sold')).toBeVisible()
  await expect(oldLine, 'the toast still says the list is old after a good read').toBeHidden()

  set(true)
  await page.keyboard.press('u')
  await expect(oldLine, 'a later failed read does not say the list is old').toBeVisible()
  await expect(oldListToast(page), 'the later failed read is said in a second toast').toHaveCount(0)

  set(false)
  await undoToast.getByRole('button', { name: 'Try Again', exact: true }).click()
  await expect(toastSaying(page, 'Move undone'), 'the one Try Again did not finish the Undo').toContainText('Section 2, Card 3')
})

/* The Undo's toast stands for the failed read, so it is the one that names a full disk or a damaged store. Any other
 * failure keeps the server's words off it (D196). */
for (const fault of BOX_READ_FAULTS) {
  test(`UN-14 back — the Undo’s unread-boxes toast names the cause only where it is one, ${fault.code}`, async ({ page }) => {
    const { undoToast } = await unreadUndo(page, fault)
    await expect(undoToast).toHaveCount(1)
    if (fault.plain === 1) await expect(undoToast, 'no toast names the cause').toContainText(fault.message)
    else await expect(undoToast, 'the server’s raw words are on the toast').not.toContainText(fault.message)
  })
}

/* A toast that goes with nothing in its place speaks for no read, so the screen says the old list itself. */
for (const lost of [
  { how: 'closed', act: (_page: Page, toast: Locator) => toast.getByRole('button', { name: 'Dismiss', exact: true }).click() },
  {
    /* The press waits behind a write, and the box sheet takes its card. No read lands or fails after that. */
    how: 'pressed for a Try Again that sends nothing',
    /* The read that is out answers the good list by itself, and the screen shares it with any press made meanwhile. */
    readOut: true,
    act: async (page: Page, toast: Locator, hang: () => void) => {
      const write = await holdRefusedRetirement(page, 'Thievul')
      await toast.getByRole('button', { name: 'Try Again', exact: true }).click()
      await answerSheetMove(page, '7/41')
      hang()
      await sheetMoveBox(page, 7)
      write.release()
      await expect(toastSaying(page, 'This press undid nothing.')).toBeVisible()
    },
  },
  {
    how: 'pushed out by five later toasts',
    act: async (page: Page) => {
      for (let n = 1; n <= 5; n += 1) await addStatusToast(page, `Another toast ${n}`)
    },
  },
]) {
  test(`UN-14 back — the Undo’s unread-boxes toast ${lost.how} leaves the old box list said`, async ({ page }) => {
    const { set, hang, undoToast } = await unreadUndo(page)
    await expect(oldListToast(page), 'the old list is said twice while the Undo’s toast stands').toHaveCount(0)
    await lost.act(page, undoToast, hang)
    await expect(undoToast).toHaveCount(0)
    await expect(oldListToast(page), 'no toast says the box list is old').toContainText('This is the old box list.')
    /* A toast posted before the closed one has faded stands after it, and the closed one keeps an empty box. */
    if (lost.how === 'closed') await expect(page.locator('.bn-toast'), 'the closed toast left an empty box').toHaveCount(1)
    set(false)
    if (!('readOut' in lost)) await oldListToast(page).getByRole('button', { name: 'Try Again', exact: true }).click()
    await expect(oldListToast(page), 'a good read left the old-list toast').toHaveCount(0)
  })
}

test('UN-14 back — an Undo that sends nothing does not bring back the old-list toast he closed', async ({ page }) => {
  await openAimed(page)
  let down = false
  const held = gate()
  let hung = false
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    if (hung) await held.promise
    if (!down) return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) })
  })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')
  down = true
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await oldListToast(page).getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(oldListToast(page)).toHaveCount(0)

  /* The Undo waits behind a write, and the box sheet takes its card. No read lands or fails after that. */
  const write = await holdRefusedRetirement(page, 'Inteleon')
  await toastSaying(page, 'Marked sold').getByRole('button', { name: 'Undo' }).click()
  await answerSheetMove(page, '2/1')
  hung = true
  await sheetMoveBox(page, 2)
  write.release()
  await expect(toastSaying(page, 'This press undid nothing.')).toBeVisible()
  /* The kit posts after a fade with a timer of its own. A longer timer set after it runs after it. */
  await page.evaluate(() => new Promise((resolve) => window.setTimeout(resolve, 500)))
  await afterPaint(page)
  await expect(oldListToast(page), 'the toast he closed came back').toHaveCount(0)
  held.release()
})

test('a return read that finds nothing changed takes the old box list down', async ({ page }) => {
  let down = false
  let reads = 0
  await open(page, BOXES, STORE, () => PRICING, () => ({ status: 409, body: { error: { code: 'already_sold', message: 'This copy is already sold.' } } }))
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    reads += 1
    if (!down) return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) })
  })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  /* A refused sale writes nothing, and the read after it fails: the store is as the screen drew it. */
  down = true
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(oldListToast(page)).toContainText('This is the old box list.')

  down = false
  const before = reads
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => reads, { message: 'the return read did not read the boxes' }).toBeGreaterThan(before)
  await expect(oldListToast(page), 'a good read that found nothing changed leaves the list said to be old').toHaveCount(0)
  await expect(toastSaying(page, 'This changed in another window.')).toHaveCount(0)
})

test('the old box list’s Try Again that fails again does not drop the focus to the page behind the open sheet', async ({ page }) => {
  let down = false
  await open(page, BOXES, STORE, () => PRICING, () => ({ status: 409, body: { error: { code: 'already_sold', message: 'This copy is already sold.' } } }))
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    if (!down) return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) })
  })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  down = true
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(oldListToast(page)).toContainText('This is the old box list.')
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog')).toBeVisible()
  const press = oldListToast(page).getByRole('button', { name: 'Try Again', exact: true })
  await press.focus()
  await expect(press, 'control: the press holds the focus').toBeFocused()

  await page.keyboard.press('Enter')

  await expect(oldListToast(page).getByText('Still the old box list.', { exact: true }), 'control: the read failed again').toBeVisible()
  expect(await focusUnderDialog(page), 'the hidden press dropped the focus').toBe('the dialog or a message')
})

/** A move back the server cannot place, for a card whose name the screen holds, so it can follow where the card went. */
const NO_AIM = { token: 'no token takes it', section: 'none', back: inteleon({ index: 9, at: 6, section: 2, sectionStart: 4, sectionEnd: 6, cid: CID_14 }) }

for (const said of [
  { what: 'stays in the box', movedOn: false, away: false, words: 'Inteleon stays in ME01 spares.', at: '41' },
  { what: 'is at another place', movedOn: true, away: false, words: 'This press did not move Inteleon.', at: '55' },
  /* The read of the boxes fails after he left, so the toast is posted with no screen under it. */
  { what: 'stays, said after he left and came back,', movedOn: false, away: true, words: 'Inteleon stays in ME01 spares.', at: '41' },
]) {
  test(`UN-14 back — the toast that says the card ${said.what} goes when he moves that card`, async ({ page }) => {
    const { cards } = await openAimed(page)
    await builtOnMoves(page, cards, said.away ? { token: 'tok-2-a', section: '6', back: NO_AIM.back } : NO_AIM)
    let manual = false
    let down = false
    if (said.away) {
      await page.route(/\/boxes(\?.*)?$/, async (route) => {
        if (!down) return route.fallback()
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) })
      })
    }
    const seen = await answerMoves(page, (path, body) => {
      if (body.undo === true) return null
      if (manual) {
        const [, , box, index] = path.split('/').map(Number)
        return { status: 200, json: { moved: `${box}/${index}`, to: '2/11', box, index, new_box: 2, new_index: 11, card: { capture_id: 'cap-x' } } }
      }
      /* The first aim finds its section gone, so the boxes are read before the second. */
      if (said.away && path === '/inventory/7/41/move') return refusedMove(409, 'section_gone', 'The sections of ME01 commons changed after the screen read them.')
      return said.movedOn && path === '/inventory/7/41/move' ? refusedMove(409, 'card_changed', 'The card at that place is not this one. Nothing was written.') : null
    })
    const aim = gate()
    let aimed = 0
    if (said.away) {
      await page.route(/\/inventory\/7\/41\/move$/, async (route) => {
        aimed += 1
        if (!manual) await aim.promise
        await route.fallback()
      })
    }
    const moved = await moveFromSectionTwo(page)
    if (said.movedOn) {
      cards['7/41'] = { ...inteleon({ ...IN_SPARES, state: 'moved', cid: CID_14 }), moved_to: '7/55' } as Cards[string]
      cards['7/55'] = inteleon({ ...IN_SPARES, index: 55, boxTotal: 55, sectionEnd: 55, cid: CID_14 })
    }
    await moved.getByRole('button', { name: 'Undo' }).click()
    const told = standingToasts(page).filter({ hasText: said.words })
    if (said.away) {
      await expect.poll(() => aimed, { message: 'no move back went out' }).toBe(1)
      await leaveWalk(page, 'the Map')
      down = true
      aim.release()
      await expect(told).toHaveCount(1)
      /* Soft, so the case goes on to the toast's end. */
      await expect.soft(told, 'the toast gives no next step').toContainText('Undo could not read your boxes, so nothing moved. Search for the card, then use Move.')
      await expect.soft(standingTryAgain(page), 'a toast with no screen under it offers a press').toHaveCount(0)
      down = false
      await page.getByRole('button', { name: 'List', exact: true }).click()
      await expect(currentIdentity(page)).toBeVisible()
      await expandAll(page)
    }
    await expect(told).toHaveCount(1)

    /* Moving another card leaves it standing. */
    manual = true
    await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
    await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')
    await moveToSpares(page)
    await expect(toastSaying(page, 'Moved to ME01 spares')).not.toHaveCount(0)
    await expect(told, 'the move of another card took the toast').toHaveCount(1)

    await walkToSpares(page, said.at)
    await copyRow(page, `Box 7, Section 1, Card ${said.at}`).getByRole('button', { name: /^Move\b/ }).click()
    const dialog = page.getByRole('dialog', { name: /^Move/ })
    await dialog.locator('.bn-pick').click()
    await page.locator('.bn-pick-opt', { hasText: 'ME01 commons' }).click()
    await dialog.locator('.bn-section-pick-item').first().click()
    await dialog.getByRole('button', { name: 'Move', exact: true }).click()
    await expect.poll(() => seen.map((s) => s.path)).toContain(`/inventory/7/${said.at}/move`)
    await expect(toastSaying(page, 'Moved to ME01 commons')).toBeVisible()
    await expect(told, 'the toast still names the place he moved the card from').toHaveCount(0)
  })
}

/** Answers the box sheet's own Move with the one card `key` as the card it took. */
async function answerSheetMove(page: Page, key: string) {
  const [box, index] = key.split('/').map(Number)
  await page.route(/\/inventory\/\d+\/move$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ box, to_box: box === 2 ? 7 : 2, moved: 1, cards: [{ moved: key, to: box === 2 ? '7/42' : '2/11', box, index, new_box: box === 2 ? 7 : 2, new_index: box === 2 ? 42 : 11 }] }),
    }),
  )
}

/** Moves box `from` out through its Manage sheet, then closes the sheet. */
async function sheetMoveBox(page: Page, from: 2 | 7) {
  if (from === 7) {
    await page.locator('.browse-boxcell[aria-label^="ME01 spares"]').click()
    await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 spares/)
  }
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  const sheet = page.locator('.boxops-sheet')
  await sheet.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: from === 2 ? 'ME01 spares' : 'ME01 commons' }).click()
  await sheet.locator('.bn-section-pick-item').first().click()
  await sheet.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(sheet).toContainText('Moved 1 card')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
}

/* `key` is where the card stands when the sheet takes it. `named` gives the card a `cid`, which names it at a place the
 * receipt never held. */
for (const taken of [
  { where: 'back where it was', key: '2/6', named: false },
  { where: 'still where the move put it', key: '7/41', named: false },
  { where: 'at a place this receipt never held', key: '7/55', named: true },
] as const) {
  test(`UN-14 back — a Move from the box sheet takes the card’s Try Again and its U with it, the card ${taken.where}`, async ({ page }) => {
    const { cards } = await openAimed(page, taken.named ? { '2/6': inteleon({ index: 6, at: 4, section: 2, sectionStart: 4, sectionEnd: 5, cid: CID_14 }) } : {})
    const before = cards['2/6']!
    await builtOnMoves(page, cards, null)
    const seen = await answerMoves(page, (_path, body) => {
      if (body.undo !== true) return null
      if (taken.named) {
        /* Another device moved it on inside box 7, and the read after this refusal shows it there. */
        delete cards['7/41']
        cards['7/55'] = inteleon({ ...IN_SPARES, index: 55, boxTotal: 55, sectionEnd: 55, cid: CID_14 })
      }
      if (taken.key !== '2/6') return BUSY_UNDO
      /* The store put the card back, and the reply was lost. */
      cards['2/6'] = before
      delete cards['7/41']
      return 'lost'
    })
    const moved = await moveFromSectionTwo(page)
    await moved.getByRole('button', { name: 'Undo' }).click()
    await expect(standingTryAgain(page)).toHaveCount(1)
    await answerSheetMove(page, taken.key)
    await sheetMoveBox(page, taken.key === '2/6' ? 2 : 7)
    await expect(standingTryAgain(page), 'a Try Again still stands for a card the sheet moved').toHaveCount(0)
    await expect(standingToasts(page).getByRole('button', { name: 'Undo' }), 'an Undo still stands for a card the sheet moved').toHaveCount(0)
    const out = seen.length
    await page.keyboard.press('u')
    await afterPaint(page)
    expect(seen, 'U still undid a move of a card the sheet moved').toHaveLength(out)
  })
}

test('UN-14 back — a Move from the box sheet of another card leaves the receipt standing', async ({ page }) => {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, null)
  const seen = await answerMoves(page, (_path, body) => (body.undo === true ? BUSY_UNDO : null))
  const moved = await moveFromSectionTwo(page)
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(standingTryAgain(page)).toHaveCount(1)
  await answerSheetMove(page, '2/1')
  await sheetMoveBox(page, 2)
  await expect(standingTryAgain(page), 'the Move of another card took the Try Again').toHaveCount(1)
  const out = seen.length
  await page.keyboard.press('u')
  await expect.poll(() => seen.length, { message: 'U no longer reaches the receipt after the Move of another card' }).toBe(out + 1)
})

test('UN-14 back — Try Again waiting behind another write, when the box sheet moves its card, undoes nothing and says so', async ({ page }) => {
  const { cards } = await openAimed(page)
  await builtOnMoves(page, cards, null)
  const seen = await answerMoves(page, (_path, body) => (body.undo === true ? BUSY_UNDO : null))
  const moved = await moveFromSectionTwo(page)
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(standingTryAgain(page)).toHaveCount(1)
  const write = await holdRefusedRetirement(page, 'Thievul')
  await standingTryAgain(page).click()
  await answerSheetMove(page, '7/41')
  await sheetMoveBox(page, 7)
  const out = seen.length
  write.release()
  await expect(standingToasts(page).filter({ hasText: /This press undid nothing|The store was busy/ })).toBeVisible()
  await afterPaint(page)
  expect(seen, 'the waiting press undid a move of a card the sheet moved').toHaveLength(out)
  /* The whole body: a move's place is the slot the move put the card in, which the card has left. */
  await expect(toastSaying(page, 'This press undid nothing.').locator('.bn-toast-body'), 'the toast names a place the card has left').toHaveText('Inteleon has changed since that move.')
})

/* The same wait for a sale and a retirement: the words name the card and the place that the act was on. */
for (const act of [
  { kind: 'sale', said: 'Marked sold', url: /\/inventory\/2\/1\/sold$/ },
  { kind: 'retirement', said: 'Retired:', url: /\/inventory\/2\/1\/retire$/ },
] as const) {
  test(`UN-14 back — the Undo of a ${act.kind} waiting while the box sheet moves its card names the card and its place`, async ({ page }) => {
    await openAimed(page)
    await page.route(/\/inventory\/2\/1\/retire$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ position: '2/1', box: 2, index: 1, state: 'retired', restores_to: 'identified', listing: null, card: null }) }),
    )
    const undos: string[] = []
    page.on('request', (request) => {
      if (act.url.test(request.url()) && (request.postDataJSON() as { undo?: boolean } | null)?.undo === true) undos.push(request.url())
    })
    await expandAll(page)
    await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
    await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')
    const row = page.locator('.card-locations-row.is-current')
    if (act.kind === 'sale') await row.getByRole('button', { name: /^Mark Sold/ }).click()
    else {
      await row.getByRole('button', { name: 'Retire' }).click()
      await page.locator('.inventory-retire-reason').first().click()
    }
    const receipt = standingToasts(page).filter({ hasText: act.said })
    await expect(receipt).toHaveCount(1)

    const write = await holdRefusedRetirement(page, 'Inteleon')
    await receipt.getByRole('button', { name: 'Undo' }).click()
    await answerSheetMove(page, '2/1')
    await sheetMoveBox(page, 2)
    write.release()

    const told = toastSaying(page, 'This press undid nothing.')
    await expect(told, 'the press does not name the card and its place').toContainText(`Box 2, Section 1, Card 1. Thievul has changed since that ${act.kind}.`)
    expect(undos, 'the waiting press undid an act on a card the sheet moved').toEqual([])
  })
}

for (const late of [
  { what: 'the card stays', movedOn: false, unread: false, where: 'the Map' },
  { what: 'the card is at another place', movedOn: true, unread: false, where: 'another screen' },
  { what: 'the card left and cannot be read', movedOn: true, unread: true, where: 'the Map' },
] as const) {
  test(`UN-14 back — an answer that ${late.what}, landing after he left for ${late.where}, offers no dead Show Card`, async ({ page }) => {
    const { cards } = await openAimed(page)
    await builtOnMoves(page, cards, NO_AIM)
    const held = gate()
    let asked = 0
    await page.route(/\/inventory\/7\/41\/move$/, async (route) => {
      asked += 1
      await held.promise
      if (!late.movedOn) return route.fallback()
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'card_changed', message: 'The card at that place is not this one. Nothing was written.' } }) })
    })
    const moved = await moveFromSectionTwo(page)
    if (late.movedOn) {
      cards['7/41'] = { ...inteleon({ ...IN_SPARES, state: 'moved', cid: CID_14 }), moved_to: '7/55' } as Cards[string]
      cards['7/55'] = inteleon({ ...IN_SPARES, index: 55, boxTotal: 55, sectionEnd: 55, cid: CID_14 })
    }
    await moved.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => asked, { message: 'no move back went out' }).toBe(1)
    await leaveWalk(page, late.where)
    if (late.unread) {
      await page.route(/\/inventory\/7(\?.*)?$/, (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }),
      )
    }
    held.release()
    const told = standingToasts(page).filter({ hasText: /stays in|did not move|is no longer in/i })
    await expect(told, 'nothing says the card was not moved back').toBeVisible()
    await afterPaint(page)
    if (late.unread) {
      await expect(told, 'the toast gives no next step').toContainText('Undo could not read where it is now. Search for the card to see where it is.')
      await expect(told, 'the toast says twice that nothing moved').not.toContainText('moved nothing')
      await expect(standingTryAgain(page), 'a toast with no screen under it offers a press').toHaveCount(0)
    }

    const show = standingToasts(page).getByRole('button', { name: 'Show Card' })
    if ((await show.count()) === 0) return
    await show.click()
    await expect(currentIdentity(page), 'Show Card did nothing').toHaveAttribute('aria-label', `Box 7, Section 1, Card ${late.movedOn ? '55' : '41'}`)
  })
}

for (const walked of [false, true]) {
  test(`D313 — the list drawn again after By Set stays where he was, ${walked ? 'after' : 'with no'} a walk-to`, async ({ page }) => {
    await routeSets(page)
    await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    if (walked) {
      await page.getByRole('button', { name: `Walk to ${FAR_SPOKEN}` }).click()
      await expect(currentIdentity(page)).toHaveAttribute('aria-label', FAR)
    }
    await page.locator('.browse-boxcell[aria-label^="ME01 commons"]').click()
    await expandAll(page)
    await page.locator('.browse-row', { hasText: 'Inteleon' }).click()
    await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 2, Card 1')

    await page.getByRole('button', { name: 'Sets', exact: true }).click()
    await expect(page.locator('.browse')).toHaveCount(0)
    await page.getByRole('button', { name: 'List', exact: true }).click()
    await expect(currentIdentity(page)).toBeVisible()
    await settled(page)
    await expect(currentIdentity(page), 'the walk went back to an old card').toHaveAttribute('aria-label', /^Box 2,/)
    await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 commons/)
  })
}

for (const fault of BOX_READ_FAULTS) {
  test(`a later failed read of the boxes keeps the old list and says it is the old list: ${fault.code}`, async ({ page }) => {
    await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    await expect(page.locator('.browse-boxcell')).toHaveCount(2)
    let down = false
    let failed = 0
    await page.route(/\/boxes(\?.*)?$/, async (route) => {
      if (!down) return route.fallback()
      failed += 1
      await route.fulfill({ status: fault.status, contentType: 'application/json', body: JSON.stringify({ error: { code: fault.code, message: fault.message } }) })
    })
    await page.route(/\/inventory\/\d+\/\d+\/move$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ moved: '2/1', to: '7/41', box: 2, index: 1, new_box: 7, new_index: 41, card: { capture_id: 'cap-1' } }) }),
    )
    down = true
    await moveToSpares(page)
    await expect.poll(() => failed, { message: 'the move did not read the boxes again' }).toBeGreaterThan(0)

    /* A notice or a toast: either may carry it. */
    const notice = page.locator('.bn-notice, .bn-toast').filter({ has: page.getByRole('button', { name: /^try again$/i }) })
    await expect(notice, 'the failed re-read says nothing').toHaveCount(1)
    await expect(notice).toContainText(/box/i)
    await expect(notice, 'the notice does not say the list is the old one').toContainText(/\bold\b|earlier|before|last read|out of date|behind|not current/i)
    await expect(page.locator('.browse-boxcell')).toHaveCount(2)
    await expect(page.getByText('No boxes yet')).toHaveCount(0)
    await expect(notice.getByText(fault.message).filter({ visible: true }), 'what stands as plain text on the old-list notice').toHaveCount(fault.plain)

    down = false
    await notice.getByRole('button', { name: /^try again$/i }).click()
    await expect(notice).toHaveCount(0)
    await expect(page.locator('.browse-boxcell')).toHaveCount(2)
  })
}

test('the header holds one worded primary and the filter bar one line, at 390 and 720', async ({
  page,
}) => {
  /* LANES-ADDENDUM "Tighten headers and filters": a page header holds at most one worded
   * primary (the rest IconButtons or a More menu), and a filter bar is one line — search plus
   * one Filters press, facets and sort behind it. Inventory's own `<Page>` passes neither
   * `toolbar` nor `verdict` (Inventory.tsx), so the header carries zero worded primaries
   * already; this measures that it stays that way and that the filter bar's own height still
   * reads as one control row, at both widths the owner asked this measured at. */
  for (const width of [390, 720]) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height: 900 })
    // Below 640 the rail is a phone drawer — `.browse-mobilebar` chip settles it; at 720 the
    // desk rail is on screen from the start and the usual section-fold wait applies.
    await open(page, BOXES, STORE, () => PRICING, SALE, {
      settle: width < 640 ? '.browse-mobilebar' : undefined,
    })

    // ZERO WORDED PRIMARIES IN THE HEADER: the toolbar slot Page.tsx would draw one in is
    // simply not there — `.bn-toolbar` never renders when `Inventory.tsx` passes no `toolbar`.
    await expect(page.locator('.bn-toolbar')).toHaveCount(0)

    if (width < 640) {
      // Below 640 the whole rail — search, filters, the box list — sits behind the phone's
      // own drawer chip (`.browse-mobilebar`), so there is no filter bar row to measure above
      // the walk at all: the chip IS the one line. `.browse-filterbar` is correctly ABSENT
      // here, not merely narrow — asserted so a change that started rendering it inline does
      // not silently pass this case for the wrong reason.
      await expect(page.locator('.browse-filterbar')).toHaveCount(0)
      // D117's own thumb floor (40px+) is why this ceiling is looser than the desk bar's —
      // the chip is still one line, of touch-sized controls.
      const chip = page.locator('.browse-mobilebar')
      const chipBox = await chip.boundingBox()
      expect(chipBox?.height ?? 999, `mobile bar is ${chipBox?.height}px tall at ${width}`).toBeLessThan(80)
    } else {
      // ONE LINE: `.bn-filterbar-controls` is the search+Filters row alone — the facet/sort/
      // hide row hides inside it under 480px of the bar's OWN width (a container query, not
      // the page's), and `FilterCount`'s "N of M boxes" line is a SEPARATE sibling below
      // `.bn-filterbar-controls`, not part of the one-line claim this measures.
      const controls = page.locator('.browse-filterbar .bn-filterbar-controls')
      await expect(controls).toBeVisible()
      const controlsBox = await controls.boundingBox()
      expect(controlsBox?.height ?? 999, `filter bar controls are ${controlsBox?.height}px tall at ${width}`).toBeLessThan(60)
    }

    // THE SPACE ABOVE THE WALK: from the page's own top to where the box rail / card panel
    // begins. Recorded as a measurement, not asserted against a guessed ceiling — the number
    // is what the owner asked for, not a pass/fail this case invents one for.
    const pageTop = (await page.locator('.bn-page').boundingBox())?.y ?? 0
    const walkTop = (await page.locator('.browse-body, .browse-mobilebar').first().boundingBox())?.y ?? 0
    console.log(`INFO space above the walk at ${width}px: ${Math.round(walkTop - pageTop)}px`)
  }
})

/** A good `/pipeline/value` answer for `TWO_BOXES`: the second box is worth more than the first. */
const TWO_BOXES_VALUES = {
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({
    at: '2026-09-24T00:00:00+00:00',
    basis: 'market',
    threshold: '0.49',
    sources: [],
    boxes: [
      { box: 2, name: 'ME01 commons', cards: 7, valued: 5, unpriced: 2, under_cutoff: 2, at_or_over: 3, total: '12.50', per_card: '2.50', top: null },
      { box: 7, name: 'ME01 spares', cards: 40, valued: 30, unpriced: 10, under_cutoff: 5, at_or_over: 25, total: '340.00', per_card: '11.33', top: null },
    ],
    unrankable: { total: 0, never_identified: 0, read_nothing: 0, no_reading: 0, by_box: {} },
    totals: { cards: 47, valued: 35, value: '352.50', under_cutoff: 7, at_or_over: 28 },
  }),
}

test('the value sort ranks boxes by their own dollar total, high to low by default', async ({
  page,
}) => {
  /* The owner's ruling, 2026-09-24: the value list (D277, `#/pricing?band=`) becomes an
   * Inventory sort through the shared `SortControl`, fetched lazily off the same aggregates
   * `ValueBands.tsx` reads — `GET /pipeline/value`'s per-box `total`, never re-derived here. */
  await page.route(/\/pipeline\/value\?/, (route) => route.fulfill(TWO_BOXES_VALUES))

  await open(page, TWO_BOXES, STORE)

  const names = page.locator('.browse-boxcell .browse-boxcell-name')
  await expect(names).toHaveText(['ME01 commons', 'ME01 spares'])

  await page.locator('.browse-filterbar .bn-filterbar-trigger:visible').click()
  await page.locator('.bn-filterbar-popover .bn-pick', { hasText: /^Sort/ }).click()
  await page.locator('.bn-pick-opt', { hasText: 'Value' }).click()
  await page.keyboard.press('Escape')

  await expect(names).toHaveText(['ME01 spares', 'ME01 commons'])
  await expect(
    page.locator('.browse-boxcell', { hasText: 'ME01 spares' }).locator('.browse-boxcell-meta'),
  ).toContainText('$340')
})

/* A SORT WHOSE READ FAILED SAYS SO AND KEEPS ITS NAME: the notice asks again, and a good read sorts the boxes. */
test('the value sort says so when the values could not be read', async ({ page }) => {
  let down = true
  let reads = 0
  await page.route(/\/pipeline\/value\?/, async (route) => {
    reads += 1
    if (!down) return route.fulfill(TWO_BOXES_VALUES)
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'server_error', message: 'The server could not price the boxes.' } }),
    })
  })
  await open(page, TWO_BOXES, STORE)
  const names = page.locator('.browse-boxcell .browse-boxcell-name')
  await expect(names).toHaveText(['ME01 commons', 'ME01 spares'])

  await page.locator('.browse-filterbar .bn-filterbar-trigger:visible').click()
  await page.locator('.bn-filterbar-popover .bn-pick', { hasText: /^Sort/ }).click()
  await page.locator('.bn-pick-opt', { hasText: 'Value' }).click()
  await page.keyboard.press('Escape')

  const notice = page.locator('.bn-notice:visible', { hasText: 'Could not read the box values.' })
  await expect(notice, 'the sort failed and no notice says that the values could not be read').toBeVisible()

  await page.locator('.browse-filterbar .bn-filterbar-trigger:visible').click()
  await expect(
    page.locator('.bn-filterbar-popover .bn-pick', { hasText: /^Sort/ }),
    'the control dropped the sort that was picked',
  ).toContainText('Value')
  await page.keyboard.press('Escape')

  down = false
  const asked = reads
  await notice.getByRole('button', { name: 'Try Again' }).click()
  await expect.poll(() => reads, { message: 'Try Again asked for nothing' }).toBeGreaterThan(asked)
  await expect(names, 'a good second read left the boxes unsorted').toHaveText(['ME01 spares', 'ME01 commons'])
  await expect(notice, 'the values were read and the notice stayed').toHaveCount(0)
})

test('the Inventory box row reads on hand, and never stored', async ({ page }) => {
  await open(page, TWO_BOXES, STORE)
  const meta = page.locator('.browse-boxcell', { hasText: 'ME01 commons' }).locator('.browse-boxcell-meta')
  await expect(meta).toHaveText(/^\d+ on hand$/)
  await expect(meta).not.toContainText('stored')
})

test('S4 — the move panel offers boxes most recent first, never by number', async ({ page }) => {
  /* S4: `MovePanel`'s own comment said "most recent first" while `others` was the server's
   * `GET /boxes` order — box number, since nothing sorted it. Box 9 is a lower recency than
   * box 7's stored visit but a HIGHER number, so number order and recency order disagree and
   * this case can tell them apart. */
  const boxes = {
    boxes: [
      ...TWO_BOXES.boxes,
      { box: 9, name: 'Extra shelf', sections: [1], state: 'open', capacity: null, fill: 3, next_index: 4, cards: 3, sold: 0, retired: 0, listed: 0, moved: 0, sections_detail: [{ section: 1, start: 1, end: 3, count: 3 }] },
    ],
  }
  await page.addInitScript(() => {
    /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST (D132),
       `dataRules.ts:boxesMostRecentFirst`'s own subject. */
    window.localStorage.setItem('banchi.box-recency', JSON.stringify({ '9': '2026-09-09T10:00:00.000Z' }))
  })
  await open(page, boxes, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })

  await page.locator('.card-locations-row.is-current').getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await expect(dialog).toBeVisible()
  await dialog.locator('.bn-pick').click()
  await expect(page.locator('.bn-pick-opt')).toHaveText(['Extra shelf', 'ME01 spares'])
})

test('S4 — the BoxOps "Move to box" select offers boxes most recent first, never by number', async ({
  page,
}) => {
  const boxes = {
    boxes: [
      ...TWO_BOXES.boxes,
      { box: 9, name: 'Extra shelf', sections: [1], state: 'open', capacity: null, fill: 3, next_index: 4, cards: 3, sold: 0, retired: 0, listed: 0, moved: 0, sections_detail: [{ section: 1, start: 1, end: 3, count: 3 }] },
    ],
  }
  await page.addInitScript(() => {
    /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST (D132). */
    window.localStorage.setItem('banchi.box-recency', JSON.stringify({ '9': '2026-09-09T10:00:00.000Z' }))
  })
  await open(page, boxes, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  await page.locator('.bn-field .bn-pick').click()
  await expect(page.locator('.bn-pick-opt')).toHaveText(['Extra shelf', 'ME01 spares'])
})

test('D300 — BoxOps "Move to box" (the whole box or a range) also requires a section, sends it, and names it in the receipt', async ({
  page,
}) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  const sent: { path: string; body: unknown }[] = []
  await page.route(/\/inventory\/\d+\/move$/, async (route) => {
    const url = new URL(route.request().url())
    sent.push({ path: url.pathname, body: route.request().postDataJSON() })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ box: 2, to_box: 7, moved: 1, cards: [{ moved: '2/1', to: '7/41', box: 2, index: 1, new_box: 7, new_index: 41 }] }),
    })
  })

  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  const move = page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true })

  await page.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()

  /* NO AUTO DEFAULT: the box is picked, the section is not, so the press stays refused. */
  await expect(move).toBeDisabled()
  await page.locator('.bn-section-pick-item').click()
  await expect(move).toBeEnabled()
  await move.click()

  await expect(page.locator('.boxops-sheet')).toContainText('Section 1')
  expect(sent).toHaveLength(1)
  expect(sent[0]?.path).toBe('/inventory/2/move')
  expect(sent[0]?.body).toMatchObject({ to_box: 7, section: '1' })
})

test('D300 — a stale section on BoxOps Move re-opens the pick with one plain sentence', async ({
  page,
}) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  await page.route(/\/inventory\/\d+\/move$/, async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'section_required', message: 'Send a section — there is no default place inside the box.' },
      }),
    })
  })

  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  await page.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await page.locator('.bn-section-pick-item').click()
  const move = page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true })
  await move.click()

  await expect(page.locator('.boxops-sheet')).toContainText('there is no default place inside the box')
  await expect(move).toBeDisabled()
})

test('UN-14 — Move to box gets a real Undo, wired into the receipt like every other undo', async ({
  page,
}) => {
  /* UN-14's own Files column names `Inventory.tsx` (docs/specs/undo.md §11.3): the ruling
   * covers the one-card move this screen makes, not BoxOps's batched move. The route and
   * `undoMove` already existed; nothing on screen ever called it until now. */
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  const sent: { path: string; body: unknown }[] = []
  await page.route(/\/inventory\/\d+\/\d+\/move$/, async (route) => {
    const body = route.request().postDataJSON() as { undo?: boolean } | null
    sent.push({ path: new URL(route.request().url()).pathname, body })
    if (body?.undo === true) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          moved: '2/1',
          to: '2/1',
          box: 2,
          index: 1,
          undone: true,
          card: { box: 2, index: 1, place: { label: 'ME01 commons, Section 1, Card 1' } },
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        moved: '2/1',
        to: '7/41',
        box: 2,
        index: 1,
        new_box: 7,
        new_index: 41,
        card: { box: 7, index: 41, place: { label: 'ME01 spares, Section 1, Card 40' } },
      }),
    })
  })

  const row = page.locator('.card-locations-row.is-current')
  await row.getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await dialog.locator('.bn-section-pick-item').click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()

  const receiptUndo = receiptToast(page).getByRole('button', { name: 'Undo' })
  await expect(receiptUndo).toBeVisible()
  await expect(receiptToast(page)).toContainText('Moved to ME01 spares')

  await receiptUndo.click()
  /* N2 — THE TOAST NAMES WHERE THE CARD CAME BACK TO, never repeating the destination it
   * just left. The undo response's own place is the only thing that could say this right. */
  await expect(page.locator('.bn-toast-ok')).toContainText('Move undone')
  await expect(page.locator('.bn-toast-ok')).toContainText('ME01 commons, Section 1, Card 1')
  await expect(page.locator('.bn-toast-ok')).not.toContainText('ME01 spares')
  expect(sent.map((call) => call.body)).toEqual([
    { to_box: 7, section: '1', layout_token: 'tok-7-a', cid: NO_CID },
    { cid: NO_CID, undo: true },
  ])
  expect(sent.map((call) => call.path)).toEqual(['/inventory/2/1/move', '/inventory/2/1/move'])
})

test('F2 — the visible sentence names the section, and a divider key sits behind What the server said', async ({
  page,
}) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  await page.route(/\/inventory\/\d+\/move$/, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'section_gone', message: 'ME01 spares has no section at divider 33 now. Read the box again and choose a section.' },
      }),
    })
  })

  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  await page.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await page.locator('.bn-section-pick-item').click()
  await page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true }).click()

  /* THE VISIBLE SENTENCE NAMES WHAT THE OWNER SAW, and a divider key never reaches it
   * (D196): the row read "Section 1", so the sentence says "Section 1", never "divider 33". */
  const notice = page.locator('.boxops-sheet .bn-notice-warn')
  await expect(notice.locator('.bn-notice-title')).toHaveText('Section 1 is gone. Choose another, then press Move.')
  await expect(notice.locator('.bn-notice-title')).not.toContainText('divider')

  /* THE SERVER'S OWN WORDS SIT BEHIND THE FOLD, closed by default. */
  const fold = notice.locator('.bn-notice-said')
  await expect(fold).toHaveCount(1)
  await expect(fold.locator('.bn-notice-said-body')).not.toBeVisible()
  await expect(fold.locator('summary')).toHaveText('What the server said')
  await fold.locator('summary').click()
  await expect(fold.locator('.bn-notice-said-body')).toContainText('divider 33')
})

test('F1 — a stale section on BoxOps Move reads the boxes again, so the re-pick offers the live section list', async ({
  page,
}) => {
  await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })

  /* THE STUB CHANGES BETWEEN THE PICK AND THE PRESS: box 7's one section reads 40 cards at
   * divider "1" until a move is attempted against it and refused, then 41 cards at a new
   * divider "50" — the shape a re-space or another device's capture leaves behind. Without
   * F1's re-read, the sheet never asks `GET /boxes` again and goes on showing "40 cards". */
  let moveAttempted = false
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    const spares = moveAttempted
      ? { section: 1, start: 1, end: 41, count: 41, div: '50', name: null }
      : { section: 1, start: 1, end: 40, count: 40, div: '1', name: null }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        boxes: TWO_BOXES.boxes.map((record) =>
          record.box === 7 ? { ...record, sections_detail: [spares] } : record,
        ),
      }),
    })
  })
  await page.route(/\/inventory\/\d+\/move$/, async (route) => {
    moveAttempted = true
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'section_gone', message: 'ME01 spares has no section at divider 1 now.' },
      }),
    })
  })

  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  await page.locator('.bn-field .bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await expect(page.locator('.bn-section-pick-count')).toHaveText('40 cards')
  await page.locator('.bn-section-pick-item').click()
  await page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true }).click()

  /* THE RE-PICK OFFERS THE LIVE LIST: the sheet asked `GET /boxes` again after the refusal,
   * and the section now reads 41 cards — the answer a stale, un-refetched list could never
   * show, because it never asked again. */
  await expect(page.locator('.bn-section-pick-count')).toHaveText('41 cards')

  /* (a) — THE OWNER'S RULING FORBIDS EXACTLY ONE STATE: Move enabled with nothing checked.
   * The old divider is gone from the fresh list, so nothing may still read as picked, and
   * Move must read disabled again until the owner picks from the LIVE row. */
  await expect(page.locator('.bn-section-pick-item[aria-checked="true"]')).toHaveCount(0)
  await expect(page.locator('.boxops-sheet').getByRole('button', { name: 'Move', exact: true })).toBeDisabled()
})

test('the neighbours are ranked, not joined — the names are the only thing drawn at ink', async ({
  page,
}) => {
  await open(page, BOXES, {
    cards: NEIGHBORLY,
    search: (query) => searchAnswer(query, NEIGHBORLY),
  })

  const band = page.locator('.card-locations-row.is-current .nb')
  await expect(band).toBeVisible()

  /* BACK THEN FRONT, the owner's orientation, card 1 at the far back (LOC-07) — `data-side`
     marks the order with no visible word for it any more (Direction B, 2026-09-25: the ladder's
     `back`/`this`/`front` words collapsed into one line, an arrow between the two names). */
  expect(await band.locator('.nb-side').evaluateAll((els) => els.map((el) => el.getAttribute('data-side')))).toEqual([
    'back',
    'front',
  ])

  /* THE SPLIT, which is what makes two proper nouns findable side by side: the champion is the
     recognition token at ink and the epithet is the disambiguator, demoted and never dropped —
     61 of 99 champions carry more than one, so `Master Yi` alone names fourteen cards. */
  await expect(band.locator('.nb-side b')).toHaveText(['Galio', 'Evelynn'])
  await expect(band.locator('.nb-rest')).toHaveText([', Indefaticable', ', Entrancing'])

  /* THE JOINED SENTENCE SURVIVES ON `aria-label`, so a screen reader hears one full sentence
     where the eye is given two names and an arrow — and it is `placeParts`' own composition,
     not a second author's, which is what the one-composer rule in server.ts is for. */
  await expect(band).toHaveAttribute(
    'aria-label',
    'Position: Galio, Indefaticable / Evelynn, Entrancing',
  )
})

test('the neighbour line carries no words: names and this card\'s mark only', async ({ page }) => {
  await open(page, BOXES, {
    cards: NEIGHBORLY,
    search: (query) => searchAnswer(query, NEIGHBORLY),
  })
  /* OWNER RULING: `<- back [mark] front ->`, arrows drawn by CSS. The text of the line is the two
     names and nothing else (the mark carries no number) — no `back`, `front`, `before`, `after`. */
  const band = page.locator('.card-locations-row.is-current .nb')
  await expect(band).toHaveText('Galio, IndefaticableEvelynn, Entrancing')
  /* Every line, end chips aside (BACK / FRONT stand in for a name at a box's end): no direction word. */
  const words = await page.locator('.card-locations-owner .nb').evaluateAll((els) =>
    els.map((el) => {
      const copy = el.cloneNode(true) as HTMLElement
      copy.querySelectorAll('.nb-end').forEach((chip) => chip.remove())
      return copy.textContent ?? ''
    }),
  )
  for (const text of words) expect(text).not.toMatch(/\b(back|front|before|after|next|previous)\b/i)
})

test('the neighbour row marks this card with the Banchi card, and the row does not move (D313)', async ({
  page,
}) => {
  await open(page, BOXES, { cards: NEIGHBORLY, search: (query) => searchAnswer(query, NEIGHBORLY) })
  await expandAll(page)
  const band = page.locator('.card-locations-row.is-current .nb')
  const slot = band.locator('.nb-here')
  /* The mark is decoration: aria-hidden, and the row's own `aria-label` already says where the
     card sits. No number is drawn in its place. */
  await expect(slot).toHaveAttribute('aria-hidden', 'true')
  await expect(slot.locator('svg .logo-brackets')).toHaveCount(1)
  await expect(slot).not.toHaveText(/\d/)
  /* The row says where the card sits, so the mark does not have to. */
  await expect(band).toHaveAttribute('aria-label', 'Position: Galio, Indefaticable / Evelynn, Entrancing')
  /* THE SVG'S OWN BOX, not the slot's (the slot has a fixed height and cannot go red): the chip it
     replaced was 18px, so the mark is no taller and sits inside the row. */
  const row = (await band.boundingBox())!
  const mark = (await slot.locator('svg').boundingBox())!
  expect(mark.height).toBeLessThanOrEqual(18)
  expect(mark.y).toBeGreaterThanOrEqual(row.y)
  expect(mark.y + mark.height).toBeLessThanOrEqual(row.y + row.height)
  expect(row.height).toBe(18)
  /* AND THE ROW DOES NOT MOVE ACROSS A CARD CHANGE (D313): where it sits inside its own panel
     row, before and after. (The page itself legitimately moves with a different card.) */
  const inRow = async () => {
    const nb = (await page.locator('.card-locations-row.is-current .nb').boundingBox())!
    const rowTop = (await page.locator('.card-locations-row.is-current').boundingBox())!.y
    return [nb.y - rowTop, nb.height]
  }
  const before = await inRow()
  await page.locator('.browse-row').nth(1).click()
  await expect(page.locator('.card-locations-row.is-current .nb')).toHaveAttribute('aria-label', /Quiet Ember/)
  expect(await inRow()).toEqual(before)
})

test('the neighbour mark wears the shown card\'s rarity palette', async ({ page }) => {
  const cards: Cards = {
    '2/1': card({
      index: 1, state: 'identified', name: 'Test Card', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3,
      game: 'riftbound', catalogRarity: 'Epic',
      neighbors: { prev: { index: 18, slot: 17, name: 'Galio, Indefaticable' }, next: { index: 20, slot: 19, name: 'Evelynn, Entrancing' } },
    }),
  }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  /* Epic is the orange mark (rarityMarks.ts); its prism's middle stop is #F58A2E. */
  await expect(page.locator('.card-locations-row.is-current .nb-here stop[stop-color="#F58A2E"]')).toHaveCount(1)
})

/* THE GLINT GATE: the card's own Market figure at or above the server's `held_market_cutoff`. */
const GATED: Cards = (() => {
  const near = { prev: { index: 18, slot: 17, name: 'Galio, Indefaticable' }, next: { index: 20, slot: 19, name: 'Evelynn, Entrancing' } }
  const priced = { state: 'identified', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, run: PRICED_RUN, neighbors: near }
  return {
    '2/1': card({ index: 1, name: 'Thievul', ...priced }),
    '2/2': card({ index: 2, name: 'Thievul', ...priced, neighbors: { prev: near.prev, next: { index: 21, slot: 20, name: 'Ahri, Alluring' } } }),
    '2/4': card({ index: 4, state: 'identified', name: 'Eiscue', sku: '8937371', section: 2, sectionStart: 4, sectionEnd: 4, run: PRICED_RUN, neighbors: near }),
  }
})()

const gated = (cutoff: string | null, readings: Record<string, string> = { '8937370': '5.47' }) => async (page: Page) => {
  await open(page, BOXES, { cards: GATED, search: (query) => searchAnswer(query, GATED) }, () => ({
    ...PRICING,
    held_market_cutoff: cutoff,
    held_market_readings: readings,
  }))
}
const GLINTS = () => document.getAnimations().filter((a) => (a as CSSAnimation).animationName === 'nb-glint').length

for (const [cutoff, plays, why] of [
  ['5.47', true, 'a card AT the cutoff (ties glint)'],
  ['5.00', true, 'a card above the cutoff'],
  ['6.00', false, 'a card below the cutoff'],
  [null, false, 'no cutoff at all (an empty store)'],
] as const) {
  test(`the mark glints on a card change: ${why}`, async ({ page }) => {
    await gated(cutoff)(page)
    await expect(page.locator('.card-locations-row.is-current .nb-here svg')).toBeVisible()
    await expect(() => expect(page.evaluate(GLINTS)).resolves.toBe(0)).toPass({ timeout: 3000 })
    await expandAll(page)
    await page.locator('.browse-row').nth(1).click()
    if (plays) {
      /* Applied on the change, then removed when it has played once. */
      await expect(() => expect(page.evaluate(GLINTS)).resolves.toBeGreaterThan(0)).toPass({ timeout: 2000 })
      await expect(() => expect(page.evaluate(GLINTS)).resolves.toBe(0)).toPass({ timeout: 3000 })
    } else {
      await page.waitForTimeout(400) // keep: asserts no glint plays over 400ms
      expect(await page.evaluate(GLINTS)).toBe(0)
    }
  })
}

test('a card with no market reading never glints, whatever the cutoff', async ({ page }) => {
  await gated('0.01')(page)
  await expect(page.locator('.card-locations-row.is-current .nb-here svg')).toBeVisible()
  /* 2/4 (Eiscue, SKU 8937371) has no figure in the readings. */
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).first().click()
  await expect(page.locator('.card-locations-row.is-current .nb')).toHaveAttribute('aria-label', /Galio/)
  await page.waitForTimeout(400) // keep: asserts no glint plays over 400ms
  expect(await page.evaluate(GLINTS)).toBe(0)
})

test('the glint reads the readings table and never the run snapshot', async ({ page }) => {
  /* The run's snapshot says 5.47 for 8937370 (the hero shows it); the readings hold nothing for it. */
  await gated('0.01', {})(page)
  await expect(page.locator('.card-locations-row.is-current .nb-here svg')).toBeVisible()
  await expandAll(page)
  await page.locator('.browse-row').nth(1).click()
  await page.waitForTimeout(400) // keep: asserts no glint plays over 400ms
  expect(await page.evaluate(GLINTS)).toBe(0)
})

test('the glint is off until a caller gates it on', async ({ page }) => {
  await open(page, BOXES, { cards: NEIGHBORLY, search: (query) => searchAnswer(query, NEIGHBORLY) })
  await expect(page.locator('.card-locations-owner .nb-here svg')).not.toHaveCount(0)
  await expect(page.locator('.logo-glint')).toHaveCount(0)
})

test('the neighbour names are read as words, not as metadata', async ({ page }) => {
  await open(page, BOXES, {
    cards: NEIGHBORLY,
    search: (query) => searchAnswer(query, NEIGHBORLY),
  })

  /* THE DEFECT THIS REPLACED, ASSERTED AS THE PROPERTY IT IS.
     `.card-locations-boxname` drew this at 10px UPPERCASE TRACKED MONO — the metadata register
     — which made the only running English in the product a row of rectangles. docs/DESIGN.md
     cuts on exactly this line: "Mono carries all metadata… the body face is reserved for
     sentences a human reads." Uppercase is the half that costs most, because word-shape is the
     fast route to a name last seen on a piece of cardboard.

     Asserted on the COPIES ROW and not the band, because the row is where the borrow was. */
  const name = page.locator('.card-locations-owner .nb-side').first()
  await expect(name).toBeVisible()
  const drawn = await name.evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      transform: style.textTransform,
      tracking: style.letterSpacing,
      family: style.fontFamily,
      text: node.textContent ?? '',
    }
  })
  expect(drawn.transform).toBe('none')
  expect(drawn.tracking === 'normal' || drawn.tracking === '0px').toBe(true)
  /* THE READING FACE, WHICH IS THE PROPERTY — the product's body family rather than the machine
     one. The family itself changed with the rebrand and the rule did not: a name a person reads
     is not set in the face that carries SKUs and reason codes. Measured against the face the
     screen's own machine strings are drawn in, so it cannot go green by both moving together. */
  const machine = await page
    .locator('.browse-fact dd.is-util')
    .first()
    .evaluate((node) => getComputedStyle(node).fontFamily)
  expect(drawn.family).not.toBe(machine)
  expect(drawn.family.toLowerCase()).not.toContain('mono')
  /* The name arrives with its own case intact rather than being uppercased by the stylesheet —
     which is the same fact from the DOM's side, and the one a `text-transform` regression
     would leave true while the screen went back to rectangles. */
  expect(drawn.text).toContain('Galio')
})

test('a card at the back of the box gets one row, not a pretend between', async ({ page }) => {
  await open(page, BOXES, {
    cards: BOX_BACK,
    search: (query) => searchAnswer(query, BOX_BACK),
  })

  /* READ OFF THE COPIES LIST RATHER THAN THE BAND, because both copies of this SKU are drawn
     there unconditionally — so the case needs no fold, no walk and no second selection, and it
     asserts the block at the site that draws it once per copy. */
  const front = page.locator('.card-locations-owner .nb').first()
  await expect(front).toBeVisible()
  /* ONE SIDE, NOT A PRETEND BETWEEN: no `back`, and the empty side wears a BACK marker, so
     the line reads `BACK → Next` (`PlaceNeighbors.tsx`). */
  await expect(front.locator('.nb-side')).toHaveCount(1)
  await expect(front.locator('.nb-side')).toHaveAttribute('data-side', 'front')
  await expect(front.locator(':scope > *').first()).toHaveClass('nb-end')
  await expect(front.locator('.nb-end')).toHaveText('Back')

  /* A NAME WITH NO COMMA RENDERS WHOLE. The seam splits on the first `, ` and refuses any other
     punctuation — the same refusal `PositionLabel` makes for a label it cannot parse — so every
     Pokemon name takes this branch and is drawn exactly as the server sent it. */
  await expect(front.locator('.nb-side b')).toHaveText(['Conscription'])
  await expect(front.locator('.nb-rest')).toHaveCount(0)
  /* Nothing toward the back: card 1 is at the far back, so this card sits behind its one
     neighbour and in front of nothing (UX-186). */
  await expect(front).toHaveAttribute('aria-label', 'First in the box. Next: Conscription')
})

test('a card at the front of the box draws FRONT last, after its one neighbour', async ({ page }) => {
  await open(page, BOXES, {
    cards: BOX_FRONT,
    search: (query) => searchAnswer(query, BOX_FRONT),
  })
  const back = page.locator('.card-locations-owner .nb').first()
  await expect(back.locator('.nb-side')).toHaveAttribute('data-side', 'back')
  await expect(back.locator(':scope > *').last()).toHaveClass('nb-end')
  await expect(back.locator('.nb-end')).toHaveText('Front')
  await expect(back).toHaveAttribute('aria-label', 'Previous: Quiet Ember (last in the box)')
})

test('an unread neighbour is said in words, and counts as the neighbour (LOC-28)', async ({ page }) => {
  await open(page, BOXES, {
    cards: NEIGHBORLY,
    search: (query) => searchAnswer(query, NEIGHBORLY),
  })

  /* AN UNREAD CARD IS A NEIGHBOUR (D260). The side IS the unread run, "2 unread cards", and
     never a bare figure; walking past it to a named card reads as a card dropped from the
     sentence.

     THE THIRD COPY IS THE SUBJECT and its two sides are the case: `prev` is two unread cards,
     `next` is a named card. A renderer that drew every side as unread fails on the second row,
     and one that dropped the unread side fails on the first. */
  const reached = page.locator('.card-locations-owner .nb').nth(2)
  await expect(reached).toBeVisible()
  await expect(reached.locator('.nb-side[data-side="back"] .nb-unread')).toHaveText('2 unread cards')
  await expect(reached.locator('.nb-side b')).toHaveText(['Conscription'])
  await expect(reached.locator('.nb-side[data-side="back"]')).not.toContainText(/#\d/)

  /* AND IN `said`, WHICH IS THE HALF THE EYE CANNOT SEE HERE AND THE FULFILLER READS AT 20px. */
  await expect(reached).toHaveAttribute('aria-label', 'Position: 2 unread cards / Conscription')

  /* A ROW WHOSE NEIGHBOURS ARE BOTH NAMED SAYS NO "unread", asserted on a DIFFERENT copy. */
  const adjacent = page.locator('.card-locations-owner .nb').first()
  await expect(adjacent.locator('.nb-unread')).toHaveCount(0)
  await expect(adjacent).toHaveAttribute(
    'aria-label',
    'Position: Galio, Indefaticable / Evelynn, Entrancing',
  )
})

/** THE LADDER AFTER A SALE, as a mutable store — `sellableStore`'s trick one field over.
 *
 *  Three copies of one SKU at indices 1, 3 and 5. Copy 5's `after` names copy 3, so selling
 *  copy 3 is a sale that MOVES ANOTHER ROW'S LANDMARK — and `sell` rewrites that landmark the
 *  way the server computes it, which harness T7 proves it does against a real `do_mark_sold`.
 *  Without the rewrite this case would rest on the optimistic overlay and pass against a stub
 *  that contradicts the wire, which is the trap `sellableStore` was written for. */
function laddersAfterSale(): { store: Store; sell: (key: string) => void } {
  const cards: Cards = {
    '2/1': card({
      index: 1,
      state: 'identified',
      name: 'Bashful Bloom',
      sku: '8937370',
      section: 1,
      sectionStart: 1,
      sectionEnd: 6,
      neighbors: { prev: { index: 0, slot: 0, name: 'Mantine', unread: 0 }, next: null },
    }),
    '2/3': card({
      index: 3,
      state: 'identified',
      name: 'Bashful Bloom',
      sku: '8937370',
      section: 1,
      sectionStart: 1,
      sectionEnd: 6,
      neighbors: { prev: { index: 1, slot: 1, name: 'Mantine', unread: 0 }, next: null },
    }),
    '2/5': card({
      index: 5,
      state: 'identified',
      name: 'Bashful Bloom',
      sku: '8937370',
      section: 1,
      sectionStart: 1,
      sectionEnd: 6,
      neighbors: {
        prev: { index: 3, slot: 2, name: 'Bashful Bloom', unread: 0 },
        next: null,
      },
    }),
  }
  return {
    store: { cards, search: (query) => searchAnswer(query, cards) },
    sell: (key) => {
      const held = cards[key]
      if (held !== undefined) held.state = 'sold'
      /* WHAT THE SERVER WOULD RECOMPUTE: copy 5's landmark was the card that just left, so it
         moves outward to the next one still in the drawer. */
      if (key === '2/3') {
        const behind = cards['2/5']
        if (behind !== undefined) {
          behind.place.neighbors = {
            prev: { index: 1, slot: 1, name: 'Mantine', unread: 0 },
            next: null,
          }
        }
      }
    },
  }
}

test('selling a card moves the landmark on the rows beside it, with no reload', async ({
  page,
}) => {
  const { store, sell } = laddersAfterSale()
  /* THE STORE MOVES INSIDE THE SALE (see `movesOnSale`). The landmark this case is about is
     recomputed by the server and read back by the press's own re-read, so a move written after
     the click is answered too late and the ladder never changes. */
  const sale = movesOnSale(() => sell('2/3'))

  /* COUNTED OFF THE REQUESTS THEMSELVES rather than off `open()`'s wire log, which records the
     writes and the reads it has an opinion about — `GET /inventory/<box>` is stubbed there and
     not recorded, and this case is about exactly that read happening a second time.
     D192 (item 2): the walk re-reads its OWN box, `GET /inventory/<box>`, rather
     than the whole-store `GET /inventory` this case originally counted — the box-scoped route
     is what replaced it, and re-reading the box is exactly the "no reload" claim this case
     makes. */
  const walkReads: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && /^\/inventory\/\d+$/.test(path)) walkReads.push(path)
  })

  await open(page, BOXES, store, () => PRICING, sale)

  /* Copy 5 counts from copy 3, which is about to be sold out from under it. */
  const behind = copyRow(page, 'Box 2, Section 1, Card 3')
  const ladder = page.locator('.card-locations-owner .nb').nth(2)
  await expect(ladder.locator('.nb-side b')).toHaveText(['Bashful Bloom'])

  const before = walkReads.length

  await behind.getByRole('button', { name: /^Mark Sold/ }).click()

  /* THE PRESS IS THE REFRESH. `Inventory.tsx:doSell` bumps `reloads`, which is `BoxBrowse`'s
     `reloadToken` — so `GET /inventory` and the copies search both run again and every place
     block on the screen is recomputed by the server. The operator presses nothing else and
     reloads nothing: this is the question "does the ladder update, or do I refresh?" asserted
     rather than reasoned about. */
  await expect(ladder.locator('.nb-side b')).toHaveText(['Mantine'])
  await expect(() => expect(walkReads.length).toBeGreaterThan(before)).toPass({ timeout: 5000 })

  /* AND THE SOLD CARD IS NOT NAMED ANYWHERE IN THE LADDER — the whole complaint, at the site
     it was made. Asserted over every ladder on the screen rather than the one row, because a
     landmark that moved on the row being looked at and stayed on its neighbour is the shape
     this would come back as. */
  const ladders = await page.locator('.card-locations-owner .nb').allTextContents()
  expect(ladders.join(' | ')).not.toContain('Bashful Bloom')
})

test('the gap clause is gone from every site that drew it', async ({ page }) => {
  await open(page, BOXES, {
    cards: NEIGHBORLY,
    search: (query) => searchAnswer(query, NEIGHBORLY),
  })

  /* "· 2 slots in this section are empty" (owner, 2026-08-30: deleted outright).
     D58 already claimed it was structurally empty — "`section_gaps` is structurally zero for a
     consolidated box" — and it is not: the server counts the terminal records between the
     section's bounds, so box 1 with two sold drew the clause on every card in it. Under D58 the
     box closes up, so `Card 19` is the nineteenth card a hand can count to and the clause's one
     stated job in D58, saying why a hand-count came out short, is void.

     ASSERTED OVER THE WHOLE DOCUMENT rather than on one node, because the string had three
     render sites and a fix that reached two of them is the one this case exists to catch. */
  const body = await page.locator('body').innerText()
  expect(body.toLowerCase()).not.toContain('slots in this section')
  expect(body.toLowerCase()).not.toContain('slot in this section')

  /* AND OUT OF `said`, WHICH IS THE HALF THE VISIBLE TEXT CANNOT SEE. The first version of
     this case asserted `innerText` alone and was mutation-tested by re-appending the clause
     inside `placeParts` — it PASSED, because on this screen `said` only ever reaches an
     `aria-label`. It is not decoration there: `#/fulfillment` renders the same string as
     visible 20px body text, so a clause that came back in the composer would be invisible
     here and on screen for the Fulfiller. Asserted where the composer puts it. */
  const label = (await page.locator('.nb').first().getAttribute('aria-label')) ?? ''
  expect(label.toLowerCase()).not.toContain('in this section')

  /* AND THE CLASS THAT USED TO CARRY THE SENTENCE IS RETIRED, not merely emptied — an empty
     rule left behind is what a later change re-populates without reading this one. */
  await expect(page.locator('.browse-between')).toHaveCount(0)
})

test('the photograph is sized by its column, not by the rows beside it', async ({ page }) => {
  await open(page)
  await openDetails(page)

  const photo = page.locator('.browse-photo')
  await expect(photo).toBeVisible()
  const shot = await photo.boundingBox()
  const rows = await page.locator('.browse-about').boundingBox()
  if (shot === null || rows === null) throw new Error('the band did not render')

  /* IT WAS PINNED TO THE ROWS FOR A FEW HOURS AND IS NOT ANY MORE (owner: "more space given to
     the middle (ie photo gets larger)"). What made that affordable is `capturedText` — the ISO
     stamp was the widest value on the card at ~234px and now reads `6:35pm · Aug 23`, so the
     facts need a fraction of the width they did and the photograph takes the rest.

     Asserted as a floor rather than an exact size: the track is a design value that may be
     re-cut, and what must not come back is a thumbnail. */
  expect(shot.width).toBeGreaterThan(200)

  /* THIS USED TO ASSERT THE PHOTOGRAPH WAS THE TALLER SIDE, and that stopped being true when the
     facts grew from seven rows to eleven. It flipped back on 2026-08-26 — the photograph is
     268x374 against 318 of facts — which is the second flip and the reason the property being
     guarded is a BAND rather than an ordering: which side is taller is an accident of how many
     rows the panel happens to draw. What must hold is that the two stay within reach of each
     other — neither a photograph towering over a short list (the 587 against 204 that started all
     of this) nor a thumbnail beside a long one. */
  /* THE BAND COMPARISON IS RETIRED, NOT WEAKENED, BECAUSE THE TWO ARE NO LONGER A BAND. The
     facts left this column on 2026-08-29 to cap the copies; the photograph now takes the whole
     middle third, so "the two stay within reach of each other" is a question about two different
     columns and answering it would pin the ratio to this case.

     WHAT REPLACES IT IS THE PROPERTY THAT ACTUALLY MATTERS NOW: the photograph FILLS its column.
     That is what the owner asked for ("the photo takes up more of the page") and it is what a
     regression would take away — a height cap, a max-width, or a re-introduced sibling track
     would all leave slack here. Measured at the time: 449px of a 449px track at 1440. */
  const mid = await page.locator('.browse-shot').boundingBox()
  if (mid === null) throw new Error('the card column did not render')
  expect(mid.width - shot.width).toBeLessThan(8)

  /* AND THE FACTS ARE STILL ON SCREEN, in their new home, which is the half of the move the
     owner asked for by name. Two columns at 1440 and one at 1280 — so this asserts presence and
     that no pair was split across a column break, never the count. */
  /* The facts moved again with the rebuild — under the band, in a disclosure of their own — so
     this asserts what it always asserted: they are on screen, drawn once, and no pair of them is
     split across a break. */
  await expect(page.locator('.browse-details .browse-facts').first()).toBeVisible()

  /* DEFECT 1, ASSERTED AT THE VIEWPORT design-check ACTUALLY RUNS. The facts' value track was
     `1fr`, so it was 260px at 1440 — 96 to 224px of trailing white on every one of eleven rows,
     1959px per card — and 100px at 1280, where `Captured`, `Rarity` and `Run` all wrapped to two
     lines. One declaration produced a surplus at one width and a shortage at the other. A fixed
     300px track (84 label + 12 gap + 204 value, against 164px of widest measured ink) is the same
     at both, and a wrapped row is what proves it has gone back to flexing.

     THE MUTATION THAT PROVES THIS IS A SQUEEZE, NOT A `1fr`, and the difference is worth writing
     down because the obvious mutation does not fail. Restoring `1fr` to track 2 now splits the
     remainder with track 3 and leaves the facts 274px at 1280 — wide enough not to wrap, so the
     case stays green against it. Setting track 2 to `minmax(0, 196px)` — the exact width the old
     two-track band produced at 1280 — takes a row to 48px and this red. Observed, both ways. */
  for (const row of await page.locator('.browse-fact').all()) {
    const box = await row.boundingBox()
    if (box === null) throw new Error('a fact row did not render')
    expect(box.height).toBeLessThan(40)
  }

  /* The ratio is the card's, and it is on the IMAGE — see the next case for why that matters. */
  expect(shot.height / shot.width).toBeGreaterThan(88 / 63 - 0.05)
  expect(shot.height / shot.width).toBeLessThan(88 / 63 + 0.05)

  /* TOP-ALIGNED IS NOW A STATEMENT ABOUT THE TWO COLUMNS, not about the photograph and the rows
     inside one. The facts moved to the head of the copies column on 2026-08-29, so they start at
     the body's top while the photograph starts below the card's headline — 58px lower, by
     design. Comparing those two would pin the headline's height into this case.

     What "flush" means here is that the card column and the copies column begin together, which
     is the grid property a regression would break (a stray margin, a row assignment, an
     `align-items` change).

     BOTH TOPS COME OUT OF ONE LAYOUT, and that is the whole of the fix for a red this case
     really did produce: `Received: 1.5` against this 1px allowance, twice in 80 loaded repeats
     on 2026-08-30. `mid` is read forty lines above, and eleven `boundingBox()` round-trips
     separate it from the read below — so the two numbers were being taken from two different
     moments and subtracted as though they were one. Anything that moves the grid inside that
     window (row 1 growing as a face swaps in) shows up here as a gap between two columns that
     never stopped being flush. One `evaluate` cannot be wrong about that, and it weakens
     nothing: same two elements, same tops, same allowance. */
  const tops = await page.evaluate(() => {
    const shot = document.querySelector('.browse-shot') as HTMLElement
    const copies = document.querySelector('.browse-under') as HTMLElement
    return Math.abs(copies.getBoundingClientRect().top - shot.getBoundingClientRect().top)
  })
  expect(tops).toBeLessThanOrEqual(1)

  /* And the facts sit BELOW the band rather than inside the photograph's column — the move that
     bought the photograph its width. */
  expect(rows.y).toBeGreaterThanOrEqual(mid.y + mid.height - 1)
})

test('a photo the store has lost gets a sentence, never a card-shaped hole', async ({ page }) => {
  await open(page)

  /* THE DEFECT THIS PREVENTS EXISTED FOR AN HOUR AND IS WORTH THE CASE. While the photograph took
     its height from the facts, the reservation had to live on a WRAPPER — and the wrapper holds
     whatever `PhotoPanel` returns, so a card whose file was gone got a 424x592 card-shaped box
     drawn around a 424x149 sentence and the re-shoot control pushed off the viewport. The ratio
     is back on the <img>, which cannot reach anything that is not an image.

     Routed rather than fixtured because no card in the real store lacks a photo: this is the 404
     branch, reached through the <img>'s own onError, which no fixture edit can produce. */
  await page.route(/\/photo\/\d+\/\d+/, (route) => route.fulfill({ status: 404, body: '' }))
  await page.reload()
  await expect(page.locator('.browse-sectfold').first()).toBeVisible()

  const panel = page.locator('.browse-absent')
  await expect(panel).toBeVisible()
  await expect(page.locator('.browse-photo')).toHaveCount(0)
  await expect(panel, 'the panel does not say the photo did not load').toContainText(/did not load/i)
  await expect(panel, 'a photo that did not load is called missing').not.toContainText(/missing/i)

  /* The sentence gets a measure to be read at, and no card-shaped box is reserved anywhere for a
     photograph that is not coming. A card box would be 1.4x taller than it is wide (63:88); this
     column is WIDER than it is tall, which is the shape of a paragraph. */
  const box = await panel.boundingBox()
  const shot = await page.locator('.browse-shot').boundingBox()
  if (box === null || shot === null) throw new Error('the absent panel did not render')
  /* THE PANEL IS THE SLOT, AND THE SENTENCE IS IN THE MIDDLE OF IT. The rebuild draws the absence
     as a hatched placeholder at the card's own ratio, which is a deliberate way of saying "no
     photograph here" and not the defect above: what that defect was is a tall box with the
     sentence stranded at the top of it and the remedy pushed off the viewport. So this asserts
     the two facts that tell them apart — the panel occupies the whole slot rather than sitting
     inside a second reserved box, and its text is centered in the panel rather than orphaned at
     the top. A 592px box around a 149px sentence puts that centre 37% out. */
  expect(shot.width - box.width).toBeLessThan(8)
  const centered = await panel.evaluate((node) => {
    const said = node.querySelector('p') as HTMLElement
    const own = node.getBoundingClientRect()
    const text = said.getBoundingClientRect()
    return Math.abs((text.top + text.height / 2 - own.top) / own.height - 0.5)
  })
  expect(centered).toBeLessThan(0.25)

  /* And the only thing the column holds beyond the sentence is the re-shoot control — 24px and a
     gap, not 440px of reserved nothing. */
  expect(shot.height - box.height).toBeLessThanOrEqual(48)

  /* And the remedy is still reachable, which is what the operator actually loses when a
     reservation swallows the column. One press further in since the control moved into
     `Correct claims` — the sentence above points at it, so what matters is that it is there and
     on screen, not that it is drawn before it is asked for. */
  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Correct' }).click()
  /* Still `Re-shoot this photo` and not `Add a photo`: the record CLAIMS a photo and the file is
     gone, which is the 404 branch. `Add a photo` is the other absent case — `photo: null`, a card
     `emit` recorded that was never photographed — and the control tells them apart. */
  /* Scoped to the sheet, because the absent panel now offers the same control in place as well —
     which is more remedy than this case asked for, not less. */
  const remedy = page.getByRole('dialog').getByRole('button', { name: 'Re-shoot this photo' })
  await expect(remedy).toBeVisible()
  await expect(remedy).toBeInViewport()
})

test('the box survives a query that selects no card', async ({ page }) => {
  await open(page)

  /* It is about the SHELF, not the selection. Before the merge that was a prose promise on
     `{boxPanel}`; a query matching nothing is what actually tests it, and it is the same input
     `.browse-side`'s own comment names as the repro for a receipt vanishing mid-undo. */
  await page.locator('.search-field-input').fill('zzzz-no-such-card')
  await expect(page.locator('.browse-detail')).toHaveCount(0)

  /* EXACTLY ONE "no matches" MESSAGE, NOT TWO. A status-bar sentence
     (`nothing matches "…"`) and a full `EmptyState` ("Nothing matches here") used to render
     at the same time for the same empty result — two independent strings stacked vertically
     for one condition. The status-bar line is gone when this box's own matches are zero; the
     `EmptyState` carries the message (and a "Clear the search" way out) alone now. */
  await expect(page.locator('.browse-status-text', { hasText: 'nothing matches' })).toHaveCount(0)
  /* UX-260: and the list draws none either. The card pane's empty state says it once, with the
     one Clear. */
  await expect(page.getByText(/^Nothing matches/)).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Clear the search' })).toHaveCount(1)

  await expect(page.locator('.browse-map .boxops-identity')).toHaveCount(1)
  await expect(page.locator('.browse-map').getByRole('button', { name: 'Manage' })).toBeVisible()

  /* AND THE ROWS THEY LEAVE BEHIND COST NOTHING: with no card selected the card column draws
     nothing at all rather than an empty frame with a row gap under it. */
  await expect(page.locator('.browse-card')).toHaveCount(0)
  await expect(page.locator('.browse-under')).toHaveCount(0)
})

test('the address is drawn without a separator, and the server string survives on it', async ({
  page,
}) => {
  await open(page)

  /* THE OWNER'S COMPLAINT, ASSERTED AS AN ABSENCE (2026-08-29): "i didn't ever like the dot theme
     to separate". `PositionParts` used to paint the interpuncts muted so the parts would bind;
     the answer that shipped deletes them instead — the path is a stacked muted pair and the slot
     is a 44px figure beside it, so there is no seam left for a character to mark.

     An absence is the right shape for this case. A positive assertion about the new markup goes
     green on a treatment that also reintroduces the dots somewhere else in the block. */
  const position = page.locator('.card-locations-row.is-current .card-locations-label')
  await expect(position).toBeVisible()
  expect(await position.innerText()).not.toContain('·')
  await expect(page.locator('.position-joint')).toHaveCount(0)

  /* AND THE SERVER'S OWN STRING IS STILL THE ACCESSIBLE NAME. This is what makes splitting the
     label client-side legitimate rather than a quiet edit of what the store said: the visual
     rendering is a view, and `pipeline/join.py:Position.label` is still what is announced.
     `PositionParts`' own comment scopes the split to this screen for exactly this reason. */
  /* SCOPED TO THE ROW THE WALK IS STANDING ON. Several ranked labels are on this screen at once
     — one per copy in the list — and they all carry the same treatment; what this case is about
     is the address of the card the walk is standing on, which since D119 is one of those rows
     rather than a card above them. */
  const parts = page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')
  await expect(parts).toHaveAttribute('role', 'group')
  const label = await parts.getAttribute('aria-label')
  expect(label).toMatch(/^Box \d+, Section \d+, Card \d+$/)

  /* THE SLOT IS THE LAST PART AND IT IS THE ONE DRAWN AT SIZE. Anchored to the END of the
     address rather than to index 2, so a formula with a different number of parts still puts the
     finest thing said on the biggest step. */
  const num = page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity-num')
  await expect(num).toHaveText(/Card (\d+)$/.exec(String(label))?.[1] ?? '')
})

test('no wrapped line of the identity row begins with the separator, at 390 and 820', async ({ page }) => {
  /* THE LANE REVIEW'S FINDING, 2026-09-25: the separator was `::before` on the fact AFTER the
     seam, so at a width narrow enough for the identity line to wrap, the dot travelled WITH
     the wrapped fact onto its own new line — every wrapped line but the first read as starting
     with a bare dot. Fixed by moving the mark to `::after` on the fact BEFORE the seam, which
     stays on the line it punctuates whichever line that is.

     `innerText` WAS TRIED FIRST AND IS BLIND HERE: Chromium's `innerText` reads real text
     nodes and never CSS generated content, so it cannot tell `::before` from `::after` at all
     — both render as invisible to it, and a case built on it would pass on either. This reads
     the pseudo-elements' own computed `content` instead, which is the actual mechanism the
     lane review named: `::after` on every fact but the last, `::before` on none. */
  for (const width of [390, 820]) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height: 900 })
    await open(page, BOXES, STORE, () => PRICING, SALE, { settle: '.card-locations-owner' })
    const identity = page.locator('.card-locations-row.is-current .card-locations-identity')
    await expect(identity).toBeVisible()

    const marks = await identity.evaluate((el) =>
      [...el.querySelectorAll('.card-locations-identity-fact')].map((fact, at, all) => ({
        before: getComputedStyle(fact, '::before').content,
        after: getComputedStyle(fact, '::after').content,
        isLast: at === all.length - 1,
      })),
    )
    expect(marks.length, `at least two facts render at ${width}`).toBeGreaterThan(1)
    for (const mark of marks) {
      expect(mark.before, `no leading mark at ${width}`).toBe('none')
      expect(mark.after, `a trailing mark on every fact but the last, at ${width}`).toBe(mark.isLast ? 'none' : '"·"')
    }
  }
})

test('the box fact never grows past its own text, and the dot never floats away from it', async ({ page }) => {
  /* A WIDE VIEWPORT, DELIBERATELY: the free width a `flex-grow` bug needs to be visible at all —
     at the suite's narrower default this fact's own row happens to have none to spend, so the
     mutation this case exists to catch would pass unnoticed there. */
  await setViewport(page, { width: 1920, height: 900 })
  await open(page)

  /* A REAL BUG, FOUND BY THE OWNER'S OWN SCREENSHOT (Direction B, round two, 2026-09-25): the
     box fact was `flex: 1 1 auto`, which GROWS to fill the row's free width — a short box name
     pushed `Section 1 · Card 5 of 39` all the way to the header's far right edge, reading as a
     stray leading dot with nothing before it. D41's rule only ever asked the box fact to
     SHRINK under real width pressure; it never asked it to grow past its own content.

     THE NEXT FACT'S OWN LEFT EDGE IS THE WRONG THING TO MEASURE: it sits at the end of the box
     fact's CSS BOX regardless of that box's width, so it is adjacent by construction whether or
     not the box grew. What actually floats away is the box fact's own PAINTED TEXT — so this
     compares the fact's rendered width against its content's natural (`scrollWidth`) size. */
  const box = page.locator('.card-locations-row.is-current .card-locations-identity-box')
  await expect(box).toBeVisible()
  /* `scrollWidth` is no good here: with room to spare it reports the ELEMENT's own box, not the
     glyphs inside it, which is exactly the case a `flex-grow` bug produces. A `Range` around the
     text itself measures the glyphs regardless of how wide the box around them grew. */
  const widths = await box.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return { rendered: el.getBoundingClientRect().width, text: range.getBoundingClientRect().width }
  })
  /* THE TOLERANCE IS THE SEPARATOR'S OWN WIDTH, NOT SLACK FOR A GROWN BOX: this fact is not the
     row's last, so it carries the trailing `::after` dot (D218's own seam), which the `Range`
     above never selects — a real, legitimate ~16px of margin and glyph the box's rendered width
     is SUPPOSED to include. 24px covers that with room to spare and stays far short of the
     roughly 300px the flex-grow bug actually produced. */
  expect(widths.rendered).toBeLessThan(widths.text + 24)
})

test('the address holds one line at both widths, including the longest label the store can emit', async ({
  page,
}) => {
  await open(page)

  /* THE DEFECT: 27 cells at Martian Mono's 0.70em advance is 453.6px in a 448.8px track, so the
     shipped label wrapped — and the comment that justified its size measured it against a 630px
     track a later layout change had already deleted. The worst label the formula can produce,
     `Box 100, Section 12, Card 543`, is 520.8px: 16% over at 1440 and 35% over at 1280.

     FORCED RATHER THAN FIXTURED, because no box in the store is numbered 100. What is being
     checked is the RENDERING's tolerance, not the data — so the label is set to the worst case
     and the block is measured for a second line.

     THE NUMBERS ABOVE ARE THE SITE THIS CASE WAS WRITTEN AGAINST, AND THAT SITE IS GONE (D119).
     They were a 44px figure in the location card's 448.8px track; the address is a row of the
     copies list now, at a 22px figure, so what is re-derived is the TOLERANCE and not the
     question. The block there is a two-line 11px path beside the figure — 33.9px, the same
     derivation `a narrow copies column shortens the bar, never the position label` states below
     and asserts at the same 36px — so a third line is what a wrap looks like here. The FORCED
     worst case is what this case still owns and that one does not. */

  /* WAIT FOR THE WEB FONT BEFORE MEASURING, AS HARDENING AND NOT AS A FIX FOR THE RECORDED
     FLAKE — that one was diagnosed properly on the branch that landed as `6c70d55`, by loading
     the rig and CAPTURING the error text: 9 of 80 loaded repeats failed in `open()` on a
     `toBeVisible()` timeout, none on an assertion, and the geometry case that remained was a
     case subtracting two layouts rather than a screen that moves. `docs/debts/` carries that
     reading; this comment does not restate it.

     WHY THIS AWAIT IS STILL WORTH ITS LINE. Every number this case asserts is an advance width
     — the comment above prices them against the mono face of the day, which was Martian Mono
     when the defect was measured and is JetBrains Mono now — and `app/src/fonts.css` declares
     that face with `font-display: swap`, which paints a fallback first and re-lays-out when the
     real one arrives. The face is served from this checkout since 2026-09-08 (D124) and the
     swap window is unchanged: what vendoring removed is the round trip, not the repaint. That same swap is what the other investigation names
     as the thing that moves the grid under a split measurement. Here the whole assertion is a
     font metric, so waiting for the face is a precondition of measuring the right typeface at
     all rather than a timing guess. It weakens nothing: the same numbers, on the font they were
     computed for.

     NOT PRESENTED AS MEASURED. This case has never been observed failing, so this is a latent
     correctness fix and not a reproduction. */
  await settleFonts(page)

  for (const width of [1440, 1280]) {
    await setViewport(page, { width, height: 900 })
    await page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity').waitFor()

    const unwrapped = await page.locator('.card-locations-row.is-current .card-locations-label').evaluate((el) => {
      const shape = el.querySelector('.card-locations-identity') as HTMLElement
      return shape.getBoundingClientRect().height <= 36
    })
    expect(unwrapped).toBe(true)

    /* THE SHAPE FITS ITS TRACK WITH THE WORST LABEL IN IT — re-derived for the one-line identity
       (the owner's Direction-B build, 2026-09-25): there is no separate path/slot pair any more,
       so the worst case is forced into the three FACTS `RowIdentity` draws, and what must hold
       is that the whole line never exceeds the track — the box fact alone may ellipsize
       (`.card-locations-identity-box`'s own CSS), section and card never do. */
    const fits = await page.evaluate(() => {
      const identity = document.querySelector(
        '.card-locations-row.is-current .card-locations-label .card-locations-identity',
      ) as HTMLElement
      const track = document.querySelector('.card-locations-rows') as HTMLElement
      const facts = identity.querySelectorAll('.card-locations-identity-fact')
      const boxFact = facts[0] as HTMLElement | undefined
      const sectionFact = facts[1] as HTMLElement | undefined
      if (boxFact) boxFact.textContent = 'Box 100'
      if (sectionFact) sectionFact.textContent = 'Section 12'
      const num = identity.querySelector('.card-locations-identity-num') as HTMLElement
      num.textContent = '543'
      return identity.getBoundingClientRect().width <= track.getBoundingClientRect().width
    })
    expect(fits).toBe(true)
  }
})

test("the box's census and its forecast are told apart, and the fill says which kind it is", async ({
  page,
}) => {
  await open(page)
  await openBoxOps(page)

  /* SAME COMPLAINT ONE COLUMN OVER, and the same absence. `cards 543 · sold 0 · fill 543 · next
     index 544` is 46 cells = 354.2px in a 299px track, so it wrapped — and it is not a digit
     count: box 1's shorter line wraps identically. It is four words and three interpuncts. */
  const meta = page.locator('.bn-set-census')
  await expect(meta).toBeVisible()
  expect(await meta.innerText()).not.toContain('·')

  /* EVERY FIGURE CARRIES ITS OWN LABEL, which is what the interpunct-joined line could not do and
     is why it wrapped: the census is a definition list now, one label over one number. The names
     are the human ones the rebrand ruled for, and each still names exactly one store figure. */
  await expect(censusValue(page, 'Captured')).toHaveText('7')
  await expect(censusValue(page, 'Sold')).toHaveText('1')
  await expect(censusValue(page, 'Fill')).toHaveText('7')

  /* NEXT INDEX IS NOT A CENSUS FIGURE. `Captured`, `Sold` and `Fill` describe what is in the box;
     D10's high-water mark is what the allocator hands out next, counts the cards that left, and is
     drawn nowhere. */
  await expect(page.locator('.bn-set-census-cell', { hasText: 'Next capture' })).toHaveCount(0)

  /* A box has no seal (`D299`), so no census figure can be a frozen one. */
  expect(await page.locator('.bn-set-census').innerText()).not.toMatch(/sealed|so far/)

  /* And no figure wraps away from its own label at either width. */
  for (const width of [1440, 1280]) {
    await setViewport(page, { width, height: 900 })
    const cells = await page.locator('.bn-set-census-cell').evaluateAll((nodes) =>
      nodes.map((node) => {
        const value = node.querySelector('dd') as HTMLElement
        return { h: value.getBoundingClientRect().height, line: Number.parseFloat(window.getComputedStyle(value).lineHeight) }
      }),
    )
    expect(cells.length).toBeGreaterThan(0)
    for (const cell of cells) expect(cell.h).toBeLessThan(cell.line * 1.6)
  }
})

test('a narrow copies column shortens the bar, never the position label', async ({ page }) => {
  await open(page)

  /* THE TRADE THIS PROTECTS, AND IT IS THE ONE D38 REFUSED FIRST. In the three-column layout the
     copies column gives this list ~586px, where the row was 144px: `8 + place 51 + gap 12 + bar
     65 + 8`. The obvious fix — lowering the 860px container threshold so the bar rejoins the row
     — does produce a 129px row, and it gets there by squeezing `.card-locations-place` to 231px,
     which WRAPS THE POSITION LABEL. `CardLocations.css` forbids that by name: the label is the
     string somebody carries to a shelf and it must not break.

     So the height comes out of the BAR's own dead space instead. This case asserts both halves,
     because either one alone can be satisfied by the wrong fix. */
  /* AT 1440, DELIBERATELY, AND THIS SUITE RUNS AT 1280 BY DEFAULT. The container is 528px at
     1280 and 612px at 1440, and the rejected fix's damage only exists in the second: with the
     threshold at 560 the narrow branch still applies at 528, so a case left at the default
     viewport passes against the very mutation it is written to catch. Observed — this case was
     kept only after it was seen to go red at 1440 and green at 1280 against that change. */
  await setViewport(page, { width: 1440, height: 900 })
  /* A ROW THAT DRAWS A BAR, which since D119 is the first one again — the copy the walk is
     standing on draws its lens in the list like every other row. The filter stays: a pooled or
     departed copy still carries no bar, and this case measures a row that has one. */
  const row = page.locator('.card-locations-row').filter({ has: page.locator('.position-bar') }).first()
  await expect(row).toBeVisible()
  await settleMotion(page)

  const geom = await row.evaluate((el) => {
    const bar = el.querySelector('.position-bar') as HTMLElement
    const caps = [...el.querySelectorAll('.position-bar-text')] as HTMLElement[]
    const boxTrack = el.querySelector('.position-bar-track') as HTMLElement
    const sect = el.querySelector('.position-bar-sectiontrack') as HTMLElement
    const parts = el.querySelector('.card-locations-identity') as HTMLElement
    return {
      barH: Math.round(bar.getBoundingClientRect().height),
      /* `getClientRects().length` WAS READ HERE AND IT IS BLIND. The node it was read off is a
         column-flex child, so it is blockified and returns exactly ONE rect however many lines
         of text it holds — measured on the shipped tree by forcing the place cell to 200/120/80px,
         which wraps the label to 2/3/4 real lines while the assertion read 1 and passed every
         time. The case only ever went red on its OTHER assertion, which hid this.

         The honest question is geometric, and it is the same shape as `capBesideTrack` two lines
         down: the identity is ONE LINE now (the owner's Direction-B build, 2026-09-25 — no more
         a two-line path beside a figure), so anything past its own single line-height means it
         wrapped. Height, not rect count. */
      partsH: parts === null ? 0 : Math.round(parts.getBoundingClientRect().height),
      capHeights: caps.map((c) => Math.round(c.getBoundingClientRect().height)),
      boxTrackH: Math.round(boxTrack.getBoundingClientRect().height),
      sectTrackH: sect === null ? null : Math.round(sect.getBoundingClientRect().height),
    }
  })

  /* THE LABEL DID NOT WRAP. This is the half the rejected fix broke, and it is asserted as a
     height rather than a rect count for the reason given inside the evaluate above. */
  expect(geom.partsH).toBeGreaterThan(0)
  expect(geom.partsH).toBeLessThanOrEqual(20)

  /* THE ONE REMAINING CAPTION IS ONE LINE, which is the half of the old "beside its track" rule
     that was ever about this case. The SECOND caption (the card ruler's own) is retired outright
     this round (`PositionBar.tsx`, Direction B) — `RowIdentity`'s header says what it used to —
     so what is asserted now is the one that is left: it does not wrap, and the bar stays inside
     the space it and two tracks need. */
  for (const h of geom.capHeights) expect(h).toBeLessThan(20)
  /* NONE IS LEFT (D310): the section caption went the same way, so the loop
     above holds for whatever a later round draws and this count says there is nothing today. */
  expect(geom.capHeights.length).toBe(0)
  /* THE CEILING ROSE WITH THE RULERS THEMSELVES (the owner's Direction-B build, 2026-09-25:
     "make both rulers clearly larger"). `--pb-track` and `--pb-rule` both grew, and the second
     caption's removal (above) gave back less than the rulers took, so the real height moved from
     96px to ~101px. What this ceiling still refuses is a bar that grows WITHOUT bound — a third
     scale arriving unannounced, or a caption regressing back to two lines — not the owner's own
     named size. */
  expect(geom.barH).toBeLessThan(112)

  /* AND BOTH SCALES SURVIVE, WITH THE SECTION AS THE LARGER — REVERSED IN PLACE 2026-09-11 ON
     THE OWNER'S INSTRUCTION (D155). This assertion read
     `boxTrackH > sectTrackH`, which is the literal encoding of the priority the owner asked to
     flip: *"the interface/view of the box is nicer than section"*. The section is the ruler now
     — 26px, graduated, with a fill and a crossing pin — and the box is an 8px strip of chips
     beneath it. It is amended rather than deleted, per D313's own precedent, so a later session
     reads this as a reversal somebody made and not as drift.

     IT STILL REFUSES A FLATTENED BAR and now refuses a box-dominant one too, which is the claim
     that has to survive a re-tune: a "denser" row that collapsed the two into one would pass
     every height check above and lose the thing the bar is for.

     ITS OWN FIGURES WERE STALE WHEN IT WAS REVERSED. This comment said "the box track is 16px
     and the section track 8px"; the tree had shipped `--pb-track: 12px` since the rebrand, and
     docs/DESIGN.md carried the identical stale 16. Both were fixed in the same edit.

     AND THE HAZARD THE DESIGN IS SAVED FROM ONLY BY DISCIPLINE: `el.querySelector(
     '.position-bar-track')` above ALSO matches the section ruler, which carries both classes.
     Document order is the only thing that makes it return the box strip. The inversion is done
     entirely with CSS `order` — a later session that inverts it by reordering the JSX instead
     silently measures the wrong element and takes this assertion green over nothing. */
  /* The ruler stays the taller instrument. The strip under it grew from 8px to 14px to carry the
     section numbers before and after (the owner's ruling, amending D155), so the ratio is no
     longer two to one; what is kept is that the section is the instrument. */
  expect(geom.sectTrackH!).toBeGreaterThan(geom.boxTrackH)
  expect(geom.boxTrackH).toBeGreaterThan(0)
})

/* EVERY BAR IN THE LIST IS THE SAME HEIGHT, WHATEVER STATE ITS COPY IS IN (D313, and the repair
   D155 made to it). D313 kept the second scale mounted through a SALE so the
   row would not change height — and it covered exactly one of the three ways the depth can fail
   to resolve. `sectionDepthOf` also returns null on `place.section === null` (app/src/position.ts,
   the `section === null` guard) and on `box_total <= 0`, and the whole zoom block was gated on
   `depth !== null`, so a copy in either of those states drew a ~29px bar in a list of ~73px ones.

   MEASURED ON THE PRE-CHANGE TREE, ON #/gallery's OWN COPIES SPECIMEN: one bar at 73px and five
   at 29px. Two of the five are the states above; the other three are the `spans.length > 1` gate
   that this change also deletes. The design's own spec predicted two, which is why this is
   asserted as a SET of one rather than as a list of expected numbers.

   THE FIX IS STRUCTURAL, NOT ARITHMETIC: the zoom block mounts on the `sectionDepth` PROP and
   never on whether the depth resolved, so there is no branch left to take and a later fixture
   cannot reintroduce one. MUTATED TO CONFIRM THIS CASE CAN SEE ITS SUBJECT: re-gating the block
   on `depth !== null` takes it red with `bars disagreed on height: [73,73,29,73]`. */
test('every copy row draws the same bar height, located or not', async ({ page }) => {
  /* ONE SKU, FIVE COPIES, AND THREE DIFFERENT WAYS FOR THE SECOND SCALE TO HAVE NO ANSWER.
     2/1 and 2/3 are ordinary located copies of a DIVIDED box — the control. 2/4 is departed,
     which `sectionDepthOf` answers with its own branch. 6/1 is located in an UNDIVIDED box, so
     `spansOf` returns ONE span and the deleted `spans.length > 1` gate refused it. 7/1 is in a
     box the server could not size, so `sectionDepthOf` returns null on `box_total <= 0`. */
  const cards: Cards = {
    ...CARDS,
    '2/4': card({ index: 4, state: 'sold', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
    '6/1': card({ box: 6, boxTotal: 4, index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 4, boxName: 'Bulk, unsorted' }),
    '7/1': card({ box: 7, boxTotal: 0, index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 1, boxName: 'Just opened' }),
  }
  const boxes = {
    boxes: [
      { ...BOXES.boxes[0] },
      { ...BOXES.boxes[0], box: 6, name: 'Bulk, unsorted', cards: 4, on_hand: 4, fill: 4, next_index: 5, sold: 0, retired: 0, sections: [1], sections_detail: [{ section: 1, start: 1, end: 4, count: 4 }] },
      { ...BOXES.boxes[0], box: 7, name: 'Just opened', cards: 1, on_hand: 1, fill: 1, next_index: 2, sold: 0, retired: 0, sections: [], sections_detail: [] },
    ],
  }

  await open(page, boxes, { cards, search: (query) => searchAnswer(query, cards) })
  await setViewport(page, { width: 1440, height: 900 })
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await expect(page.locator('.card-locations-owner .position-bar').first()).toBeVisible()
  /* The bar's own transitions are 320ms and one of them is on `width`; measuring inside them
     reads a bar mid-ease. */
  await settleMotion(page)

  const hs = await page
    .locator('.card-locations-owner .position-bar')
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
  /* The fixture really did produce every state — a count of one would satisfy the set below
     without proving anything, which is the way this case could pass while blind. */
  expect(hs.length).toBe(5)
  expect(new Set(hs).size, `bars disagreed on height: ${hs}`).toBe(1)
})

test('a wider copies column never makes its rows taller', async ({ page }) => {
  await open(page)
  await setViewport(page, { width: 1440, height: 900 })
  await page.locator('.card-locations-row').first().waitFor()

  /* THE DEFECT THIS CLOSES, AND IT WAS DORMANT RATHER THAN INVISIBLE. `CardLocations.css` switches
     the position bar into the row at a container threshold. That threshold was 860px, chosen when
     the bar took four stacked full-width lines and the narrow row was 144px. Folding each caption
     beside its track took the narrow row to 114px — and left the WIDE branch producing 126px at
     the exact width it engaged. Measured: 820 -> 114, 860 -> 126, 880 -> 85, 900 -> 82. Crossing
     into the "better" branch made the row twelve pixels taller.

     IT COULD NOT BE SEEN. The copies container is 612px at 1440 and 528px at 1280, so `min-width`
     needs roughly a 1980px viewport to fire at all — nothing in this suite or on the owner's
     display would ever have rendered it. A threshold that is wrong and dormant is worse than one
     that is wrong and visible, because nothing fails while it waits.

     SO THE ASSERTION IS THE PROPERTY, NOT THE NUMBER. Whatever the threshold is, a container that
     grows must never make a row taller — that is what "this branch is better" means, and it is
     the claim a future re-tune has to keep. Pinning 880 instead would go green on any later change
     that moves the cliff somewhere else. */
  const heights = await page.evaluate(() => {
    const host = document.querySelector('.browse-under') as HTMLElement
    const previous = host.style.cssText
    const out: { width: number; row: number }[] = []
    for (const width of [560, 640, 760, 820, 860, 870, 880, 900, 940, 1024]) {
      host.style.width = `${width}px`
      host.getBoundingClientRect()
      const row = document.querySelector('.card-locations-row') as HTMLElement
      out.push({ width, row: Math.round(row.getBoundingClientRect().height) })
    }
    host.style.cssText = previous
    return out
  })

  const taller = heights.filter((point, at) => at > 0 && point.row > heights[at - 1]!.row)
  expect(taller, `row grew as the container widened: ${JSON.stringify(taller)}`).toEqual([])

  /* THERE IS NO WIDE BRANCH ANY MORE: the row is one column at every width (card-detail spec), so
     the widest row is never taller than the narrowest. */
  expect(heights[heights.length - 1]!.row).toBeLessThanOrEqual(heights[0]!.row)
})

test('the box fill is qualified once, on the identity line', async ({ page }) => {
  await open(page)
  await openBoxOps(page)

  /* D41 put D20's `so far` / `sealed` on `.boxops-meta`'s fill, and `BoxIdentity` sixteen pixels
     above already carried it — so for one commit `133 so far` rendered twice on one screen. D20's
     rule is that the number is unambiguous on screen, not that it is annotated at every site.

     THE FIELD STAYS AND ONLY THE QUALIFIER GOES, which is the half worth asserting: `BoxOps.tsx`
     promises these key names grep to `inventory.json`, so a fix that dropped `fill` outright would
     have broken a different promise to keep this one. */
  await expect(page.locator('.bn-set-census-cell', { hasText: 'Fill' }).locator('.bn-set-census-note')).toHaveCount(0)
  await expect(censusValue(page, 'Fill')).toHaveText('7')

  /* A box has no lid (`D299`), so the sheet's head names no lid state at all:
     every fill is a fill so far. */
  const head = await page.locator('.boxops-sheet .inv-sheet-head').innerText()
  expect(head.toLowerCase()).not.toMatch(/\bopen\b|\bsealed\b/)
})

test('the walk keeps a floor when the box editors open beneath it', async ({ page }) => {
  await open(page)
  await openBoxOps(page)

  /* THE BUG THIS IS THE RECEIPT FOR: `.browse-map` is sticky and capped at the viewport, so
     anything past the cap renders below the fold and the page scroll cannot bring it back — the
     sticky element does not move. Putting the box's operations in this column made that real, and
     four box-claim cases above failed with "element is outside of the viewport" the moment the
     claims editor opened. The column scrolls itself now, and the walk keeps a floor so it cannot
     be squeezed to nothing by an editor below it. */
  await page.getByRole('button', { name: /^Claims/ }).click()

  const apply = page.getByRole('button', { name: /^Apply to/ })
  await expect(apply).toBeVisible()

  /* THE ESCAPE HATCH EXISTS AND WORKS, which is the property — not that the button happens to
     land above the fold on this viewport. The editor is a sheet over the screen now rather than a
     slab at the foot of the sticky column, so the trap this case is the receipt for is gone by
     construction; what still has to be true is what it always asserted, that the control at the
     bottom of the editor can be reached and pressed. */
  await apply.scrollIntoViewIfNeeded()
  await expect(apply).toBeInViewport()

  /* And the walk was not squeezed to nothing to make room for the editor. */
  const list = await page.locator('.browse-list').boundingBox()
  if (list === null) throw new Error('the walk did not render')
  expect(list.height).toBeGreaterThanOrEqual(90)
})

// ------------------------------- what the panel can overwrite, it now shows (consult, 2026-08-25)

test('the two claims the correction button can overwrite are both on the panel', async ({
  page,
}) => {
  await open(page)
  await expandAll(page)

  /* THE DEFECT THIS CLOSES. `CardOps` -> `ClaimEditor` writes FIVE claims and the facts list drew
     three, so `Correct claims` — sitting directly under these rows — replaced two values that
     appeared nowhere on screen. Worse than silent: the editor opens with those fields EMPTY and
     reads armed-and-empty as a clear, so the correction was a blind overwrite. `rarity_claim` is
     set on 543 of 543 real records, so this was live rather than latent. */
  await page.locator('.browse-row', { hasText: /Not Identified Yet/ }).first().click()

  /* `Common, Uncommon` and never `common,uncommon` — the array-coercion guard, identical in kind
     to the finish case above, and the reason both rows go through one renderer. */
  const rarity = page.locator('.browse-fact', { hasText: 'Rarity' }).locator('dd')
  await expect(rarity).toHaveText('Common, Uncommon')

  const note = page.locator('.browse-fact', { hasText: 'Note' }).locator('dd')
  await expect(note).toHaveText('japanese, no english print')

  /* The fallbacks matter as much as the values: a row that vanished when empty would leave "this
     card has no note" and "this screen does not show notes" indistinguishable, which is the bug. */
  await page.locator('.browse-row', { hasText: 'Thievul' }).first().click()
  await expect(page.locator('.browse-fact', { hasText: 'Rarity' }).locator('dd')).toHaveText(
    'none recorded',
  )
  await expect(page.locator('.browse-fact', { hasText: 'Note' }).locator('dd')).toHaveText('none')
})

test('the card names the run that read it, and the model\'s own hedge', async ({ page }) => {
  await open(page)

  /* `run` joins this panel to the Runs panel one column right, which lists run directories and
     cannot say which cards each one touched. `confidence` is the only place a RESOLVED card's
     hedge is readable — `ReviewQueue.tsx` draws it only for a card that was queued. Both are
     asserted as their fallbacks here because the fixture leaves them null, which is the half
     that proves the rows are unconditional. */
  await expect(page.locator('.browse-fact', { hasText: 'Run' }).locator('dd')).toHaveText(
    'not identified yet',
  )
  await expect(page.locator('.browse-fact', { hasText: 'Confidence' }).locator('dd')).toHaveText(
    'none recorded',
  )
})

test('the header draws the catalogue rarity once, and the claim is read in the Claims facts', async ({ page }) => {
  /* A card whose operator claim lists two rarities while its catalogue record names one. The header
     states the catalogue's fact once (D023), and the claim is not
     drawn in the header at all: it is read in the Claims facts beneath it. */
  const cards: Cards = {
    '2/1': card({
      index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3,
      finish: null, rarity: ['Common', 'Uncommon'], catalogRarity: 'Uncommon',
    }),
  }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await expandAll(page)

  await expect(page.locator('.browse-hero-sub .bn-pill').filter({ hasText: /^(Common|Uncommon|Rare)$/ })).toHaveText(['Uncommon'])
  await expect(page.locator('.browse-fact', { hasText: 'Rarity' }).locator('dd')).toHaveText('Common, Uncommon')
})

test('a card with no catalogue rarity draws no rarity pill in the header, though its claim lists two', async ({ page }) => {
  /* The same claim, and no catalogue record for the rarity (`catalogRarity` null). The header has no
     catalogue word to state, so it draws none; the claim stays in the Claims facts beneath it. */
  const cards: Cards = {
    '2/1': card({
      index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3,
      finish: null, rarity: ['Common', 'Uncommon'], catalogRarity: null,
    }),
  }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await expandAll(page)

  /* Scope first: the card is open and its claim is read, so the absence below is the header's, not a missing card. */
  await expect(page.locator('.browse-fact', { hasText: 'Rarity' }).locator('dd')).toHaveText('Common, Uncommon')
  await expect(page.locator('.browse-hero-sub .bn-pill').filter({ hasText: /^(Common|Uncommon|Rare)$/ })).toHaveCount(0)
})

/* A BOX RELEASE LOWERS THE LIVE FIGURE and is no reading, so the age beside the figure is the
   release's and not the last reading's. */
test('the Listed figure’s age counts a box release after the last reading', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-13T18:00:00Z'))
  const listing = {
    sku: '8937370',
    condition: 'Near Mint',
    pushed: 0,
    staged: 0,
    live: 3,
    sold_here: 0,
    at: '2026-12-11T18:00:00+00:00',
    live_as_of: '2026-12-01T18:00:00+00:00',
    released_at: '2026-12-11T18:00:00+00:00',
  }
  await open(page, BOXES, { ...STORE, listings: { [listing.sku]: listing } })

  const listed = page.locator('.browse-fact', { hasText: 'Listed' }).locator('dd')
  await expect(listed.locator('.bn-tnum'), 'the card draws its listing').toHaveText('3')
  await expect(listed, 'the age is the release’s, two days, not the reading’s, twelve').toContainText('read 2 days ago')
})

test('the card carries what its run said the market was, and how old that reading is', async ({
  page,
}) => {
  /* THE OWNER'S ASK, 2026-08-29: "if a join has happened on that set, can I get the TCG Market
     Price as part of the data summary on the top right of the card (with a note of how
     stale/fresh that data is?)".

     THE PRICE IS NOT ON THE RECORD AND CANNOT BE. D8 puts every figure in this product in the
     TCGplayer export and `store/master.py` holds no field shaped like money, so the row is a
     join: card -> `run` -> that run's `pricing.json` -> the SKU whose positions hold this card.

     BY POSITION, NEVER BY `card.sku`, and this fixture is built to prove it. `2/2` carries
     `sku: null` on its record — `emit` writes that field only for SKUs that reached an import
     file — and it is still priced here, because the join's table names the position. A lookup
     keyed on the card's own SKU would draw nothing for it and would be silently wrong for every
     sub-threshold and withheld card in the store. */
  await open(page, BOXES, PRICED_STORE)
  await openDetails(page)

  /* THE PRICE IS THE LAST MATCH'S, often months after the capture, so the row says so. Found by its figure, never by its label. */
  const priced = page.locator('.browse-fact').filter({ has: page.locator('.browse-fact-live', { hasText: '$5.47' }) }).locator('dt')
  await expect(priced, 'the price of the last match is labeled as the price at capture').toHaveText('At last match')
  expect(
    await priced.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).fontSize) * 1.6),
    'the label does not fit its column on one line',
  ).toBe(true)

  const market = page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')
  /* THE FIGURE AND ITS AGE, IN THE SAME ROW — drawn as the listed row above it draws its own
     now (one `ReadingAge`, one weight), so the compact `· read 2d` is a spelt-out age instead.
     Both halves are still asserted, and separately: the price, and that the age names the
     reading rather than the market. */
  await expect(market.locator('.bn-tnum')).toHaveText('$5.47')
  await expect(market).toContainText('read 2 days ago')

  /* THE AGE IS NEVER OPTIONAL, which is the half that makes the row honest. `join` is free,
     re-runnable and routinely pointed at a refreshed export, so two cards on one shelf can carry
     prices read a week apart — a bare `$5.47` claims a currency the file cannot support.

     AND `read` SURVIVES THE COMPACTION, which is the other half. `2d` alone could be read as two
     days on the market; `read 2d` says the age is the JOIN's. The word is asserted separately
     from the string above so that shortening the duration again cannot quietly take the verb
     with it. */
  expect(await market.innerText()).toContain('read')

  /* THE SECOND COPY OF THE SAME SKU, reached through the walk and priced identically — D7's
     fungible copies, and the assertion that the table is indexed by every position rather than
     by the first. `2/2` is also the card with no SKU on its record. */
  await expandAll(page)
  await page.locator('.browse-row').nth(1).click()
  await expect(page.locator('.browse-fact', { hasText: 'Number' })).toBeVisible()
  const second = page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')
  await expect(second.locator('.bn-tnum')).toHaveText('$5.47')
  await expect(second).toContainText('read 2 days ago')

  /* A BLANK MARKET CELL IS AN UNKNOWN PRICE AND SAYS SO — D9, in its own words, "a missing price
     is an unknown price, not a low one". The failure this forbids is rendering it as `$0.00` or
     as an empty row, which is what hands a chase card away at the floor. `no market data`
     UNDERSCORE AND ALL, because it is `pipeline/routing.py`'s own `NO_MARKET_DATA` and
     DESIGN.md's owner-screen rule is the machine string. Spelled `no market data` it would be
     neither the constant nor a human label — the second vocabulary D22 refuses — and would grep
     to nothing against the `no_market_data` block `GET .../pricing` serves, which is where a
     card in this state is actually priced. */
  await page.locator('.browse-row').nth(3).click()
  await expect(page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')).toHaveText(
    'no_market_data',
  )

  /* A POSITION THE TABLE DOES NOT HOLD IS A CARD THE JOIN MATCHED NO ROW FOR, which is a
     different fact again from a blank cell and gets a different sentence. */
  await page.locator('.browse-row').nth(4).click()
  await expect(page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')).toHaveText(
    'no row in this run',
  )
})

/* THE BAND'S MARKET FIGURE IS THE STORE'S LATEST READING FOR THE CARD'S SKU. Every run's table
 * carries the same `held_market_readings`, so copies of one SKU that two runs priced must draw one
 * figure. `CardHero.tsx`'s `useMarketPrice` reads that figure and falls back to the run's own
 * snapshot only where the readings hold no price for the SKU. These cases are the hero's figure.
 * The Details fold's "Market" row is not asserted here: it is the run's snapshot with its age,
 * by the case above. */
const LATEST: Record<string, string> = { '8937370': '3.47' }

/** The run that priced the copy at `2/3`: its table holds SKU 8937370 at its own snapshot, 2.85. */
const OTHER_RUN = '2026-08-30-box2-02'
const TWO_RUNS: Cards = Object.fromEntries(
  Object.entries(JOINED).map(([key, held]) => [key, key === '2/3' ? { ...held, run: OTHER_RUN } : held]),
)
const OTHER_PRICING = {
  ...PRICING,
  run: OTHER_RUN,
  pricing: {
    ...PRICING.pricing,
    run: OTHER_RUN,
    skus: PRICING.pricing.skus.slice(0, 1).map((sku) => ({
      ...sku,
      snap: { ...sku.snap, market: '2.85' },
      positions: [{ box: 2, index: 3, label: 'Box 2, Section 1, Card 3' }],
    })),
  },
}

/** The figure the hero draws beside Live: its own `.browse-hero-fig`, never the Details row. */
const bandMarket = (page: Page) => page.locator('.browse-hero-fig', { hasText: 'Market' }).locator('.bn-money')

test("the band's Market figure is the store's latest reading for the SKU, not the run's snapshot", async ({ page }) => {
  await open(page, BOXES, PRICED_STORE, () => ({ ...PRICING, held_market_readings: LATEST }))
  /* SCOPE FIRST: the card on screen is 2/1, SKU 8937370, whose run snapshot is 5.47. */
  await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937370')
  await expect(bandMarket(page)).toHaveText('$3.47')
})

test('two copies of one SKU, read by two runs, draw the same band Market figure', async ({ page }) => {
  await open(
    page,
    BOXES,
    { cards: TWO_RUNS, search: (query) => searchAnswer(query, TWO_RUNS) },
    () => ({ ...PRICING, held_market_readings: LATEST }),
    undefined,
    { otherRuns: { [OTHER_RUN]: () => ({ ...OTHER_PRICING, held_market_readings: LATEST }) } },
  )
  await expandAll(page)
  /* The copy from the other run first: its own run's snapshot is the figure a stale band would draw. */
  await page.locator('.browse-row').nth(2).click()
  /* SCOPE FIRST: the copy now on screen is 2/3, and its run is the other one. */
  await expect(page.locator('.browse-fact', { hasText: /^Run/ }).locator('dd')).toContainText(OTHER_RUN)
  await expect(bandMarket(page)).toHaveText('$3.47')
  await page.locator('.browse-row').nth(0).click()
  await expect(page.locator('.browse-fact', { hasText: /^Run/ }).locator('dd')).toContainText(PRICED_RUN)
  await expect(bandMarket(page)).toHaveText('$3.47')
})

test("a SKU with no reading in the store draws the run's snapshot in the band", async ({ page }) => {
  /* The empty readings map: the fallback is the only figure the band can draw. */
  await open(page, BOXES, PRICED_STORE, () => ({ ...PRICING, held_market_readings: {} }))
  await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937370')
  await expect(bandMarket(page)).toHaveText('$5.47')
})

test('a SKU the run never priced draws its store reading in the band', async ({ page }) => {
  await open(page, BOXES, PRICED_STORE, () => ({ ...PRICING, held_market_readings: { ...LATEST, '8937371': '1.10' } }))
  await expandAll(page)
  await page.locator('.browse-row').nth(3).click()
  /* SCOPE FIRST: 2/4, Eiscue, SKU 8937371, is a card whose run snapshot is null. */
  await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937371')
  await expect(bandMarket(page)).toHaveText('$1.10')
})

test('a card with a SKU and no run draws the store\'s held market price in the band', async ({ page }) => {
  const noRun: Cards = { ...JOINED, '2/1': { ...JOINED['2/1']!, run: null } }
  /* $7.31 is in no run table, so only the store's held price for the SKU can draw it. */
  await page.route(/\/pipeline\/price-now\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      /* The archive is newer here, so the server answers its figure and states the saved reading beside it. */
      body: JSON.stringify({ prices: { '8937370': { market: '9.99', at: 1, source: 'archive', reading: '7.31' } } }),
    }),
  )
  await open(page, BOXES, { cards: noRun, search: (query) => searchAnswer(query, noRun) })
  /* SCOPE FIRST: the card on screen is 2/1, SKU 8937370, and no run has read it. */
  await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937370')
  await expect(bandMarket(page)).toHaveText('$7.31')
})

const marketFigure = (page: Page) => page.locator('.browse-hero-fig', { hasText: 'Market' })

/* Where the ink of an element's words starts. */
const inkLeft = (part: Locator) =>
  part.evaluate((el) => {
    const words = document.createRange()
    words.selectNodeContents(el)
    return words.getBoundingClientRect().left
  })

for (const screen of [
  { width: 1440, touch: false },
  { width: 820, touch: true },
]) {
  test.describe(`at ${screen.width} wide${screen.touch ? ' with a touch pointer' : ''}`, () => {
    test.use({ hasTouch: screen.touch })

    for (const c of [
      { whose: 'a card with no run', cards: { ...JOINED, '2/1': { ...JOINED['2/1']!, run: null } }, price: '$7.31' },
      { whose: "a card on a run", cards: JOINED, price: '$3.47' },
    ]) {
      test(`a failed price read for ${c.whose} says Could not be read in the band's Market figure, and Try Again draws the price`, async ({ page }) => {
        await setViewport(page, { width: screen.width, height: 900 })
        let failing = true
        const refusal = { status: 503, code: 'store_unreadable' }
        await page.route(/\/pipeline\/price-now\?/, (route) =>
          failing
            ? route.fulfill({ status: refusal.status, contentType: 'application/json', body: JSON.stringify({ error: { code: refusal.code, message: 'Refused by the test.' } }) })
            : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prices: { '8937370': { market: '7.31', at: 1, source: 'live' } } }) }),
        )
        await open(page, BOXES, { cards: c.cards, search: (query) => searchAnswer(query, c.cards) }, () => ({ ...PRICING, held_market_readings: LATEST }), undefined, {
          pricingRefusal: () => (failing ? refusal : null),
        })
        await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937370')
        expect(await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches), 'the pointer is not the one this case names').toBe(screen.touch)
        const figure = marketFigure(page)
        await expect(figure, 'a failed price read draws no words').toContainText('Could not be read')
        await expect(figure, 'a failed price read still draws the dash of no price').not.toContainText('\u2014')
        const again = figure.getByRole('button', { name: 'Try Again' })
        await expect(again).toBeVisible()
        await settleMotion(page)
        await settleFonts(page)
        /* The words, the press and the label start on one line down the left. */
        const left = await inkLeft(figure.locator('.bn-label'))
        expect.soft(Math.abs((await inkLeft(figure.locator('.bn-unread-words'))) - left), 'the words do not start under the label').toBeLessThanOrEqual(1)
        expect.soft(Math.abs((await inkLeft(again)) - left), 'Try Again does not start under the label').toBeLessThanOrEqual(1)
        const band = page.locator('.browse-hero-lead')
        const failedHeight = (await band.boundingBox())!.height
        const failedWidth = (await figure.boundingBox())!.width
        /* A card on a run: the Details row draws that run's read too, so it says what the band says. */
        const details = page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')
        const onRun = c.cards === JOINED
        let runReads = 0
        page.on('request', (request) => {
          if (/\/pipeline\/runs\/[^/]+\/pricing$/.test(request.url())) runReads += 1
        })
        if (onRun) {
          await expect(details, 'the Details row does not say the read failed').toContainText('could not be read')
          /* A second failure leaves both saying so. */
          await Promise.all([page.waitForResponse(/\/pipeline\/runs\/[^/]+\/pricing$/), again.click()])
          await expect(again).toBeEnabled()
          await expect(figure, 'a second failure is not said in the band').toContainText('Could not be read')
          await expect(details, 'a second failure is not said in the Details row').toContainText('could not be read')
          expect(runReads, 'one press did not send one read of the run').toBe(1)
          runReads = 0
        }
        failing = false
        await again.click()
        await expect(bandMarket(page), 'Try Again did not read the price again').toHaveText(c.price)
        await expect(again).toHaveCount(0)
        if (onRun) {
          await expect(details.locator('.bn-tnum'), 'the Details row still says the old failure after Try Again').toHaveText('$5.47')
          await afterPaint(page)
          expect(runReads, 'one press did not send one read of the run').toBe(1)
        }
        expect.soft(Math.abs((await band.boundingBox())!.height - failedHeight), 'the failed read changes the height of the band').toBeLessThanOrEqual(1)
        expect(Math.abs((await figure.boundingBox())!.width - failedWidth), 'the failed read changes the width of the Market box').toBeLessThanOrEqual(1)
      })
    }
  })
}

/* THE BAND'S FAILED PRICE READ IS ASKED AGAIN BY WHAT ASKS THE OTHER FAILED READS AGAIN: Reread, a write and the
 * server's return. The person presses no Try Again. */
for (const c of [
  { whose: 'a card with no run', cards: CARDS, price: '$7.31' },
  { whose: 'a card on a run', cards: JOINED, price: '$3.47' },
]) {
  for (const by of ['Reread', 'a write', 'the server coming back'] as const) {
    test(`a failed price read for ${c.whose} is read again by ${by}`, async ({ page }) => {
      const server = { up: true }
      let failing = true
      const refusal = { status: 503, code: 'store_unreadable' }
      await open(page, BOXES, { cards: c.cards, search: (query) => searchAnswer(query, c.cards) }, () => ({ ...PRICING, held_market_readings: LATEST }), SALE, {
        pricingRefusal: () => (failing ? refusal : null),
        retire: () => ({ ...masterPull(TAKE('offered')), body: { ...(masterPull(TAKE('offered')).body as object), position: '2/3', index: 3, reason: 'lost', take_off: null } }),
        beforeGoto: async () => {
          await page.route(/\/pipeline\/price-now\?/, (route) =>
            failing
              ? route.fulfill({ status: refusal.status, contentType: 'application/json', body: JSON.stringify({ error: { code: refusal.code, message: 'Refused by the test.' } }) })
              : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prices: { '8937370': { market: '7.31', at: 1, source: 'live' } } }) }),
          )
          await page.route(/\/status$/, (route) => (server.up ? route.fallback() : route.abort()))
        },
      })
      await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937370')
      const figure = marketFigure(page)
      await expect(figure, 'the first read did not fail').toContainText('Could not be read')
      if (by === 'the server coming back') {
        server.up = false
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(page.locator('.bn-banner'), 'the server is stopped and the shell does not say so').toBeVisible()
        failing = false
        await serverReturns(page, server)
      } else if (by === 'Reread') {
        failing = false
        await openCardOps(page)
        await page.getByRole('menuitem', { name: 'Reload Card' }).click()
      } else {
        failing = false
        const retired = page.waitForResponse(/\/retire$/)
        await copyRow(page, CARD_3).getByRole('button', { name: 'Retire' }).click()
        await page.locator('.inventory-retire-reason', { hasText: 'Lost' }).click()
        await retired
      }
      await expect(bandMarket(page), `${by} did not read the band's price again`).toHaveText(c.price)
      await expect(figure.getByRole('button', { name: 'Try Again' })).toHaveCount(0)
    })
  }
}

test('a run left while its price read is tried again draws the price when he comes back', async ({ page }) => {
  let failing = true
  await open(
    page,
    BOXES,
    { cards: TWO_RUNS, search: (query) => searchAnswer(query, TWO_RUNS) },
    () => ({ ...PRICING, held_market_readings: LATEST }),
    undefined,
    { otherRuns: { [OTHER_RUN]: () => ({ ...OTHER_PRICING, held_market_readings: LATEST }) }, pricingRefusal: () => (failing ? { status: 503, code: 'store_unreadable' } : null) },
  )
  const details = page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')
  const shownRun = page.locator('.browse-fact', { hasText: /^Run/ }).locator('dd')
  await expandAll(page)
  await expect(details, 'the first read did not fail').toContainText('could not be read')
  /* The retried read stays out until he has left the run. */
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/pipeline\/runs\/[^/]+\/pricing$/, async (route) => {
    if (route.request().url().includes(PRICED_RUN)) await held
    await route.fallback()
  })
  failing = false
  const asked = page.waitForRequest((request) => request.url().includes(`${PRICED_RUN}/pricing`))
  await marketFigure(page).getByRole('button', { name: 'Try Again' }).click()
  await asked
  await page.locator('.browse-row').nth(2).click()
  await expect(shownRun).toContainText(OTHER_RUN)
  const answered = page.waitForResponse((response) => response.url().includes(`${PRICED_RUN}/pricing`))
  release()
  await answered
  await page.locator('.browse-row').nth(0).click()
  await expect(shownRun).toContainText(PRICED_RUN)
  await expect(details.locator('.bn-tnum'), 'the Details row still says the old failure on his return').toHaveText('$5.47')
  await expect(bandMarket(page)).toHaveText('$3.47')
})

for (const code of ['pricing_not_written', 'demo_not_recorded']) {
  test(`a price read refused as ${code} is an answer, so the band's Market figure is the dash with no Try Again`, async ({ page }) => {
    const answered = page.waitForResponse(/\/pipeline\/runs\/[^/]+\/pricing$/)
    await open(page, BOXES, PRICED_STORE, undefined, undefined, { pricingRefusal: () => ({ status: 409, code }) })
    await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937370')
    await answered
    await settleMotion(page)
    await afterPaint(page)
    const figure = marketFigure(page)
    await expect(figure.locator('.browse-hero-fig-value'), 'an answer with no price is drawn as something other than the dash').toHaveText('\u2014')
    await expect(figure.getByRole('button'), 'an answer is offered again as a failed read').toHaveCount(0)
  })
}

test('walking a box of cards with no run asks for their store prices once, and draws each', async ({ page }) => {
  const prices: Record<string, string> = { '8937370': '7.31', '8937373': '2.25', '8937374': '3.50' }
  let asked = 0
  const at = 1755864000
  await page.route(/\/pipeline\/price-(facts|now)\?/, (route) => {
    asked += 1
    const url = new URL(route.request().url())
    const skus = url.searchParams.getAll('sku')
    const body = url.pathname.endsWith('price-now')
      ? { prices: Object.fromEntries(skus.filter((sku) => prices[sku]).map((sku) => [sku, { market: prices[sku], at, source: 'live' }])) }
      : { sku: skus[0], name: null, at, through: null, prices: { market: prices[skus[0]!] ?? null, low: null, low_with_shipping: null, direct_low: null }, shelf: null, days: [], facts: {} }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  /* SCOPE FIRST: no card of this fixture has a run. */
  expect(Object.values(CARDS).every((held) => held.run === null), 'the fixture gained a run').toBe(true)
  await open(page)
  await expandAll(page)
  for (const [row, sku] of [[0, '8937370'], [5, '8937373'], [6, '8937374']] as const) {
    await page.locator('.browse-row').nth(row).click()
    await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText(sku)
    await expect(bandMarket(page)).toHaveText(`$${prices[sku]}`)
  }
  expect(asked, 'one price request for each card, not one for the box').toBeLessThanOrEqual(1)
})

test("the band's figure is labelled Market, and the Details row names its figure At last match", async ({
  page,
}) => {
  await open(page, BOXES, PRICED_STORE, () => ({ ...PRICING, held_market_readings: LATEST }))
  /* SCOPE FIRST: the card on screen is 2/1, SKU 8937370, the one both figures price. */
  await expect(page.locator('.browse-fact', { hasText: /^SKU/ })).toContainText('8937370')
  /* ONE ASSERTION, TWO LABELS. Each figure has one label (lane ruling: one label per figure). The
     band keeps `Market` for the store's latest reading; the Details row names the run's own
     snapshot `At last match`. Polled, so a row that is still drawing is waited for. */
  await expect
    .poll(() =>
      page.evaluate(() => ({
        band:
          [...document.querySelectorAll('.browse-hero-fig')]
            .find((fig) => fig.textContent?.includes('Market'))
            ?.querySelector('.bn-label')?.textContent ?? null,
        details:
          [...document.querySelectorAll('.browse-fact')]
            .find((row) => /^At last match/.test(row.querySelector('dt')?.textContent ?? ''))
            ?.querySelector('dt')?.textContent ?? null,
      })),
    )
    .toEqual({ band: 'Market', details: 'At last match' })
})

/** How many lines the Market row's value actually draws, measured rather than inferred from the
 *  string. A wrapped value is the defect this guards, and it is invisible from the text. The row
 *  is the Details fold's, labelled `At last match`; the band's `Market` is another figure. */
async function marketLines(page: Page): Promise<number> {
  return page.evaluate(() => {
    const dd = [...document.querySelectorAll('.browse-fact')]
      .find((row) => row.querySelector('dt')?.textContent === 'At last match')
      ?.querySelector('dd') as HTMLElement
    const line = parseFloat(getComputedStyle(dd).lineHeight)
    return Math.round(dd.getBoundingClientRect().height / line)
  })
}

test('the market row draws on one line at the width the owner works at', async ({ page }) => {
  /* THE OWNER'S REPORT, 2026-08-30, with a screenshot of a `Market` row wrapped onto two lines
     between `Run` and `Note`.

     IT IS A WIDTH GUARD AND NOT A COPY GUARD, which is the whole reason it measures instead of
     pinning a string. The four cases above already pin what the row SAYS; a sentence written
     past the track does not fail there, it silently costs the row a second line and pushes the
     panel down. What is asserted here is the rule — the value fits — so a future wording is
     free to change and is not free to overflow.

     1440x900 EXPLICITLY, AND THE DEFAULT VIEWPORT CANNOT SEE THIS. `.browse-facts` is
     `column-width: 260px`: at the owner's 1440 the list is 578px and takes TWO columns of 277px,
     leaving a 181px value track, and at this suite's default 1280 it is 506px and takes ONE
     column with a 410px track. Every string in this row fits at 1280. So the whole of the
     defect lives at a width nothing in this file had ever rendered — which is why it shipped,
     and why pinning this viewport is the case rather than an incidental setting.

     EVERY REACHABLE STATE, because the wrap is a property of the longest one rather than of the
     priced one. `no row matched by this run` was 236.6px against the 181px track — worse than
     the price it sits beside — and it would have gone on wrapping had only the priced form been
     fixed. */
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, BOXES, PRICED_STORE)
  await openDetails(page)
  await expect(page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')).toBeVisible()
  expect(await marketLines(page)).toBe(1)

  await expandAll(page)
  for (const row of [3, 4]) {
    await page.locator('.browse-row').nth(row).click()
    await expect(page.locator('.browse-fact', { hasText: 'Number' })).toBeVisible()
    expect(await marketLines(page)).toBe(1)
  }
})

test('Reload re-reads the price, because a join is what a reload is pressed after', async ({
  page,
}) => {
  /* A LIVE BUG, FOUND BY HAND AGAINST THE REAL STORE AND KEPT AS A CASE. The cache is cleared
     on the reload counter and the READ was keyed on the run NAME alone — which does not change
     when a box is re-read, so the cleared entry was never re-fetched and the row sat on
     `reading…` permanently. A clear and its re-read are one gesture and have to be triggered by
     the same thing.

     IT IS THE PRESS THAT MATTERS MOST HERE. Reload beside the walk is pressed precisely after
     something downstream has changed, and a join is the thing that rewrites a price — so the
     one moment this row is guaranteed to be stale is the one moment the operator is asking for
     it not to be. */
  let at = PRICED_AT
  await open(page, BOXES, PRICED_STORE, () => ({ ...PRICING, written_at: at }))

  const market = page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')
  /* THE FIGURE AND ITS AGE, IN THE SAME ROW — drawn as the listed row above it draws its own
     now (one `ReadingAge`, one weight), so the compact `· read 2d` is a spelt-out age instead.
     Both halves are still asserted, and separately: the price, and that the age names the
     reading rather than the market. */
  await expect(market.locator('.bn-tnum')).toHaveText('$5.47')
  await expect(market).toContainText('read 2 days ago')

  /* THE PRESS MOVED AND THE GESTURE DID NOT. The owner ruled the header's manual Reload away;
     the re-read lives with the card's own operations now, which is where a person who has just
     changed something downstream looks for it. What is asserted is what it always was: one
     gesture clears the cache AND re-fetches, so the row cannot be left on a stale reading. */
  at = Math.floor((Date.now() - 9 * 86400000) / 1000)
  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Reload Card' }).click()
  /* The page draws the date in the BROWSER's zone (pinned in playwright.config), so the
     expectation is formatted there too, never in Node's zone. */
  const readOn = await page.evaluate(
    (ms) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(ms),
    at * 1000,
  )
  await expect(market).toContainText(`read ${readOn}`)
  await expect(market.locator('.bn-tnum')).toHaveText('$5.47')
})

test('the market row is drawn even for a card no run has read', async ({
  page,
}) => {
  /* NEVER CONDITIONAL, the rule the `Rarity` and `Note` rows above it already follow: a row that
     disappears leaves "this card has no price" and "this screen does not show prices"
     indistinguishable, which is the defect those two were added to fix. So every way there is no
     figure gets a sentence instead of an absence. */
  await open(page)
  await expect(page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')).toHaveText(
    'not joined yet',
  )
})

test('a run with no pricing table names the remedy rather than reading as an unpriced card', async ({
  page,
}) => {
  /* THE ONE REFUSAL THE PANEL TELLS APART FROM THE REST. `pricing_not_written` means the run
     predates `pricing.json` or was never joined, and its remedy is a join — where a dead server
     or a run directory that has gone sends you somewhere else entirely. Naming the remedy on the
     row is what stops it reading as a card nobody has priced.

     ITS OWN TEST RATHER THAN A SECOND `open` IN THE ONE ABOVE. Two mounts in one case re-register
     every handler and re-`goto` a URL the page is already at, which is a same-document fragment
     navigation: the screen does not remount and the assertion measures the first fixture. That
     was observed, and it read as the feature being broken. */
  const stale: Cards = Object.fromEntries(
    Object.entries(CARDS).map(([key, held]) => [key, { ...held, run: '2026-08-22-box1-03' }]),
  )
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, BOXES, { cards: stale, search: (query) => searchAnswer(query, stale) })
  await expect(page.locator('.browse-fact', { hasText: 'At last match' }).locator('dd')).toHaveText(
    'join this run',
  )

  /* THE REMEDY WITHOUT THE STATE, and the width is why: `no pricing table — join this run` is
     291.2px in a 181px track and drew as two lines. Measured here beside the string rather than
     only in the case above, because this is the state that lost half its sentence to the track
     and it is reached from a fixture that case cannot mount. */
  expect(await marketLines(page)).toBe(1)
})

test('a card with an open question in the queue says so, and says whether it can be answered', async ({
  page,
}) => {
  /* THE FACT THAT TIES THE SCREEN'S THREE JOBS TOGETHER: the walk finds the card, this says
     whether anything is waiting on it, and the run panel is what would answer it. Before this a
     card sitting in `review.json` with zero candidates rendered `State: identified` and nothing
     else — and `state` there is not merely silent, it is MISLEADING, because it describes how far
     capture and identify got while the open question was raised by the JOIN. */
  await open(page)

  const block = page.locator('.browse-queued')
  await expect(block).toBeVisible()
  /* The notice's own title and body — the kit's slots, which is where this screen's warnings are
     drawn now. What is said is unchanged, and the machine string still rides its own slot. */
  await expect(block).toContainText('Waiting in the review queue')
  /* The reason's HUMAN label, from the shared map — not the raw code, which is the line below.
     D196 (UX-208): the label no longer names the export, the pipeline-internal noun for
     TCGplayer's own catalog. */
  await expect(block).toContainText('No listing on TCGplayer')

  /* ZERO CANDIDATES IS LOAD-BEARING, not decoration: it is the difference between "go and answer
     it" and "it cannot be answered as it stands", and it is what points at the re-shoot icon
     already on this panel. `POST /review/<box>/<index>/answer` refuses such an entry outright. */
  await expect(block).toContainText('cannot be answered')
  await expect(block.locator('.bn-notice-code')).toHaveText(
    'no_catalog_row, review, 0 candidates',
  )
})


for (const reason of ['claim_changed', 'game_changed']) {
  test(`a ${reason} card with no candidate rows is sent to Review to pick its listing`, async ({ page }) => {
    await open(page)
    await page.route(/\/queues$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          review: [
            {
              position: CARD_1, box: 2, index: 1, label: CARD_1, photo: null,
              read: { name: 'Volcanion', number: '025', printed_total: '132', set_hint: 'ME01' },
              confidence: null, reason, candidates: [],
              first_seen: centralDaysAgo(2), market: null, cleared_by_human: false,
            },
          ],
          parked: [],
        }),
      }),
    )
    await page.reload()
    await expandAll(page)
    const pane = page.locator('.browse-queued')
    await expect(pane).toContainText('Pick its listing on Review.')
    await expect(pane).not.toContainText('cannot be answered')
  })
}

// ------------------------------------------------ D67: the number a screen draws, drawn once

/* A GAME THAT PRINTS NO DENOMINATOR, WHICH IS A QUARTER OF THE STORE. Riftbound puts one
 * identifier on the card and the store writes `""` into `printed_total` for it — 174 of the
 * owner's 676 numbered records — where Pokemon writes both halves. The two rows below are the
 * same fixture twice, differing in that one field and in whether the server sent its own
 * composition, because those are the two things that were wrong at once. */
const NO_DENOMINATOR: Cards = {
  ...CARDS,
  '2/1': card({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, number: '198', printedTotal: '' }),
  /* THE OLDER-SERVER ROW: no `number_display` at all, which is what every decoration in
     `types.ts` is typed for. `cardNumber.ts` composes the pair itself here, and it is the
     composition — not the server field — that has to fold the blank. */
  '2/3': card({ index: 3, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, number: '198', printedTotal: '', noDisplay: true }),
}

test('a game with no printed total draws no trailing separator', async ({ page }) => {
  await open(page, BOXES, {
    cards: NO_DENOMINATOR,
    search: (query) => searchAnswer(query, NO_DENOMINATOR),
  })
  await expandAll(page)

  const number = page.locator('.browse-fact', { hasText: 'Number' }).locator('dd')

  /* THE DEFECT, EXACTLY. `BoxBrowse.tsx` tested `printed_total === null` one line below testing
   * `number` for null OR blank, so an empty string took the else branch and drew `198/` — a
   * separator with nothing behind it, on every Riftbound card in the store. */
  await page.locator('.browse-row').nth(0).click()
  await expect(number).toHaveText('198')

  /* AND THE SAME WITHOUT THE SERVER'S FIELD, because the two repairs are independent: the blank
   * is a client bug and `number_display` is a server field, and a screen held against a server
   * that predates the field still must not draw the separator. */
  await page.locator('.browse-row').nth(2).click()
  await expect(number).toHaveText('198')
})

/* THE GROUP'S NUMBER ROW, WHICH WENT SILENT ON THE CARDS THAT NEEDED IT MOST. `_agreed` returns
 * null the moment two copies of a SKU spell their number differently, correctly and by design —
 * and D55's set-code repair fires on the JOIN, so nothing ever applied it to a screen. Five
 * copies of Moonfall storing `198/219`, `UNL • 198/219` and `UNL - 198/219` are not disagreeing
 * about the card; the group is. Measured on the owner's store: 11 of 102 groups draw no number,
 * 7 of them recover under the fold, and the four that do not are real disagreements. */
const DISAGREEING = (query: string) => {
  const answer = searchAnswer(query, NO_DENOMINATOR) as {
    groups: Record<string, unknown>[]
  }
  for (const group of answer.groups) {
    group.number = null
    group.printed_total = null
    group.number_display = '198/219'
  }
  return answer
}

test('a group whose copies spell one number three ways still draws it', async ({ page }) => {
  await open(page, BOXES, { cards: NO_DENOMINATOR, search: DISAGREEING })
  await expandAll(page)
  await page.locator('.browse-row').nth(0).click()

  /* The raw pair is null on the wire and the row is drawn anyway, off the field the server
     agreed on after folding. A build that composed from `number`/`printed_total` here draws
     nothing at all, which is what the owner saw: one card, three strings, and the group between
     them silent. */
  await expect(page.locator('.browse-fact', { hasText: 'Number' }).locator('dd')).toHaveText('198')
})

/* THE COPIES LIST, WHICH IS WHERE THIS WAS REPORTED FROM — *"I'm seeing two box 1's"*. There is
 * one box 1; there were two sold copies of one card in it, both drawing `Box 1 · departed` with
 * nothing beside them to tell them apart. The fixture's box 2 holds the same shape, one sold and
 * one retired, and the pair is the assertion for the same reason the walk's is: what a label must
 * guarantee is that no two records share one. */
test('two departed copies of one card draw two different rows', async ({ page }) => {
  const shared: Cards = {
    ...CARDS,
    '2/4': card({ index: 4, state: 'sold', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
    '2/5': card({ index: 5, state: 'retired', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
  }
  await open(page, BOXES, { cards: shared, search: (query) => searchAnswer(query, shared) })
  await expandAll(page)
  await page.locator('.browse-row').nth(0).click()

  /* Marked, not worded (D259): the row's own state class finds them. */
  const gone = page.locator('.card-locations-row.is-gone')
  await expect(gone).toHaveCount(2)
  /* RANKED, NOT PLAIN (D41), and the store key is the value of the thing that explains it. This
     read `.position-storekey` — the orphan sub-line under a raw string — and the raw string was
     the pre-D41 rendering, drawn here at 28px as the loudest thing in a list whose live rows are
     ranked. The pair is still what separates the two records, which is all D68 asked for. */
  await expect(gone.nth(0).locator('.card-locations-identity')).toHaveText('ME01 commonsSection 1Card 4')
  await expect(gone.locator('.card-locations-identity-num')).toHaveText(['4', '5'])

  /* AND EVERY ROW'S IDENTITY STARTS AT ONE X, live or departed (D41's own claim, re-derived for
     `RowIdentity`, the owner's Direction-B build, 2026-09-25). The reservation this used to name
     — `--pos-slot-key`, a padding sized to a `CARD` keyword no departed row draws — is retired
     with the slot column it belonged to (`CardLocations.css`'s own note where that block stood):
     `RowIdentity` never draws that keyword for ANY row, so there is no keyless void to align
     against any more, and the left edge holds simply because every row's identity is the same
     kind of flex line starting at the same cell edge. */
  const liveIdentity = await page.locator('.card-locations-row .card-locations-identity').first().boundingBox()
  const goneIdentity = await gone.nth(0).locator('.card-locations-identity').boundingBox()
  expect(goneIdentity?.x).toBeCloseTo(liveIdentity?.x ?? -1, 0)

  /* AND NO BAR UNDER EITHER (D68). This list drew one — an empty track captioned `where this
   * sits in the box is not known yet`, which reads as the server having failed rather than as
   * the card having been sold, and which disagrees with the walk about the same card: that
   * screen has omitted the bar for a departed row since D58. Where those copies sat is known
   * exactly; it is the neighbours line still drawn above this. */
  /* Both rows keep a lens, both with the mark gone (D313, amending D68): a departed ROW that
     lost its bar lost a line's height at the moment a sale landed, so every row under the one
     just sold moved under the pointer that had pressed it. */
  await expect(gone.locator('.position-bar[data-gone]')).toHaveCount(2)
  await expect(gone.locator('.position-bar-marker[data-gone]')).toHaveCount(4)

  /* The live copies keep theirs UNMARKED, so the case cannot pass by every bar reading departed. */
  await expect(page.locator('.card-locations-row .position-bar').first()).toBeVisible()
  await expect(page.locator('.card-locations-row .position-bar:not([data-gone])').first()).toBeVisible()
})

/** A box past 999 cards. The owner's largest holds 723 and he says a thousand is imminent, so
 *  this is not a synthetic worst case — it is the box that is coming, at the size he named. The
 *  section is declared to 1400 because an undeclared box is ONE section (D10, amended) and the
 *  walk has to file index 1345 somewhere real. */
const BIG_BOX = {
  boxes: [
    {
      ...BOXES.boxes[0],
      fill: 1345,
      next_index: 1346,
      cards: 3,
      on_hand: 2,
      sold: 1,
      retired: 0,
      sections: [1],
      sections_detail: [{ section: 1, start: 1, end: 1400, count: 2 }],
    },
  ],
}

/** Three copies of one SKU in that box: a three-digit live row, a FOUR-digit live row, and a
 *  departed one, which is the row that draws no figure and therefore reserves the key rather
 *  than drawing it. */
const BIG_CARDS: Cards = {
  ...CARDS,
  '2/998': card({ index: 998, at: 998, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 1400, boxTotal: 1400 }),
  '2/1345': card({ index: 1345, at: 1345, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 1400, boxTotal: 1400 }),
  '2/1200': card({ index: 1200, at: 1200, state: 'sold', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 1400, boxTotal: 1400 }),
}

/* THE SLOT COLUMN'S OWN TEST IS RETIRED (the owner's Direction-B build, 2026-09-25). It proved a
 * FIXED-WIDTH COLUMN never let a four- or five-digit card figure overflow it — `--pos-slot-key`,
 * `--pos-slot-digits`, `CardLocations.tsx`'s own `slotDigits`, all retired in the same round (see
 * `CardLocations.css`'s note where that block stood). `RowIdentity` has no such column: the card
 * fact is `flex: none` in one line with the box and section facts, so a wider figure simply takes
 * more of the line rather than a column it could ever outgrow.
 *
 * THE LINE MAY WRAP NOW (the owner's own correction, 2026-09-25, round two of Direction B): the
 * action icons share this line's own grid row, so a long box name or a wide figure can push past
 * one line at the panel's real width, and D41's fix for THAT is a second line, never an ellipsis
 * on a fact that must render whole. What is still worth proving is the fact D41 actually
 * protects: a four-digit figure renders WHOLE, never clipped mid-digit, wrapped or not. */
test('a four-digit card number renders whole, never clipped mid-digit', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, BIG_BOX, { cards: BIG_CARDS, search: (query) => searchAnswer(query, BIG_CARDS) })
  await settleFonts(page)
  await expandAll(page)
  await page.locator('.browse-row').nth(0).click()
  await expect(page.locator('.card-locations-rows .card-locations-identity').first()).toBeVisible()

  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.card-locations-rows .card-locations-identity')].map((el) => {
      const num = el.querySelector('.card-locations-identity-num') as HTMLElement | null
      return {
        figure: num?.textContent ?? null,
        clipped: num !== null && num.scrollWidth > num.clientWidth + 1,
      }
    }),
  )

  /* The fixture reached the screen. Without this the assertion below is vacuously true of a
     list that happens to hold no long number. */
  expect(rows.map((row) => row.figure)).toContain('1345')
  /* NOTHING IS CLIPPED — the card fact never ellipsizes (D41), whichever line it wraps to. */
  for (const row of rows) expect(row.clipped).toBe(false)
})

/* ------------------------------------------------------------ the hash's box, on a slow read
 *
 * `#/inventory?box=<n>` IS HONOURED FOR A BOX WITH NO CARDS IN IT, AND UNTIL 2026-09-05 IT WAS
 * NOT. `BoxBrowse`'s shelf list is built from the ROWS first and the box registry second, and
 * the two arrive on separate reads. A box with no located rows is therefore absent from the
 * first shelf list the effect sees — and that effect consumed and cleared the ref holding the
 * hash's box right there, so when the registry landed a tick later there was nothing left to
 * honour and the walk stayed on the first shelf.
 *
 * WHY THAT IS NOT AN EDGE CASE. Every box of code cards has no located rows, because D24 pools
 * them, so `#/codes`'s "Fix on Inventory" — which aims at the box holding the unclaimed codes
 * and is one of D101's two doors onto the `product` claim — could never arrive at the box it
 * named. It landed on box 1, whose claim editor draws no Product row at all because box 1 is
 * Pokemon, so the door led to a room with nothing in it.
 *
 * THE DELAY IS THE TEST AND NOT A SLEEP AROUND IT. Both reads are in flight at once in a
 * browser, so their order is a race and a test that did not force one would pass or fail on
 * timing. Holding `/boxes` back reproduces the ordering the defect needs, every time.
 *
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: restore the old body — clear `wanted.current`
 * unconditionally and put the `prev` branch back ahead of the asked-for one. This case then
 * reports box 2, the first shelf, in place of 6.
 */
test('a box with no cards is still the box the hash asked for', async ({ page }) => {
  /* Box 6 is in the registry and in no row of the store: `fill: 0`, which is what an empty box
     and a box of pooled code cards look like identically from this screen. */
  const withEmpty = {
    boxes: [
      ...BOXES.boxes,
      {
        box: 6,
        name: 'ETB codes',
        sections: [],
        state: 'open',
        capacity: null,
        fill: 0,
        next_index: 1,
        cards: 0,
        on_hand: 0,
        sold: 0,
        retired: 0,
        moved: 0,
        listed: 0,
        sections_detail: [],
      },
    ],
  }

  await open(page, withEmpty, STORE, () => PRICING, SALE, {
    route: '/#/inventory?box=6',
    boxesDelayMs: 300,
    /* The box strip, not a section fold: box 6 has no sections and never will draw one. */
    settle: '.browse-boxcell',
  })

  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ETB codes/)
})

/* AND THE THREE PATHS THAT MUST NOT HAVE MOVED, in one case rather than three files of setup.
 * The fix widens the window in which the hash outranks the shelf already picked, so what has to
 * stay true is that the window CLOSES: a box that does not exist must not hold the request open
 * and must not yank the walk later. */
test('a hash naming no box falls back, and does not hold the walk open', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, {
    route: '/#/inventory?box=99',
    boxesDelayMs: 300,
    settle: '.browse-boxcell',
  })

  /* The only shelf there is. The point is not that it chose 2 — there was nothing else to
     choose — but that it chose at all rather than waiting for a box 99 that is never coming. */
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 commons/)
})

/** "In stock only" lives in the rail's Filters popover (the FilterBar `hide` entry), not on the rail's own
 *  row. Open the popover, hand `fn` the toggle, close it again so the next press reaches the page. */
async function withHide<T>(page: Page, fn: (toggle: Locator) => Promise<T>): Promise<T> {
  const popover = page.locator('.bn-filterbar-popover')
  const trigger = page.locator('.browse-filterbar .bn-filterbar-trigger:visible')
  await expect(popover.or(trigger).first()).toBeVisible()
  if (!(await popover.isVisible())) await trigger.click()
  await expect(popover).toBeVisible()
  const out = await fn(popover.locator('.bn-hidetoggle'))
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  return out
}

for (const width of [1440, 820]) {
  test(`the rows of the Inventory filter window line up, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 1000 })
    /* `GET /boxes` sends one `facet_cells` row per box, game, set, rarity and departed state. */
    const cell = { box: 2, game: 'pokemon', set: 'Journey Together', rarity: 'Common', gone: false, count: 5 }
    await open(page, { ...BOXES, facet_cells: [cell, { ...cell, gone: true, count: 2 }] }, STORE, () => PRICING, SALE, { hideSold: null })
    const trigger = page.locator('.browse-filterbar .bn-filterbar-trigger:visible')
    const barHeight = await trigger.evaluate((el) => el.getBoundingClientRect().height)
    /* One pick is set, so the window holds a cross as well as arrows. */
    await pickFacet(page, 'Game', /Pok/)
    const body = page.locator('.bn-filterbar-sheet-body')
    await expect(body.locator('.bn-fchip-clear')).toBeVisible()
    await settleMotion(page)
    await expectFilterRowsLineUp(body, barHeight, 1)
  })
}

/** The trigger's badge counts what differs from rest, and In stock only ON is rest. */
const hideBadge = (page: Page) => page.locator('.browse-filterbar .bn-filterbar-trigger .bn-icon-count')

/* ================================================================== D132: sold folded away,
 * the name leads, the rail is ordered by the hand, and a section can be named. Each case here
 * was run once against the shipped tree with its own arm reverted — the chip absent, the sort
 * numeric, the note in the corner, the name missing from the sentence — and failed there. */

test('D132 — the product hides sold by default, and the chip says how many it folded away', async ({ page }) => {
  /* `hideSold: null` writes NOTHING to storage: this is the product's own default, asserted. */
  await open(page, BOXES, STORE, () => PRICING, SALE, { hideSold: null })
  await expandAll(page)

  /* The toggle is in the Filters popover and ON is its resting state: the trigger shows no badge. */
  await expect(hideBadge(page)).toHaveCount(0)
  await withHide(page, async (chip) => {
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expect(chip.locator('.bn-hidetoggle-count')).toHaveText('2')
  })

  /* Seven records, one sold and one retired; five rows drawn, none of them departed. */
  const slots = page.locator('.browse-row .browse-row-position')
  await expect(slots).toHaveText(['#1', '#2', '#3', '#1', '#2'])
  await expect(page.locator('.browse-rowline.is-departed')).toHaveCount(0)

  /* AND THE COPIES LIST FOLDS THE SAME WAY, with a line saying so. Thievul's group holds two
     live copies and none departed; Eiscue's holds the sold one alone — so walk to a live card
     whose SKU group carries a departed copy is not in this fixture, and the line is asserted
     off the shared-SKU case below. What holds here is the absence: no `is-gone` row. */
  await page.locator('.browse-row').nth(0).click()
  await expect(page.locator('.card-locations-row')).toHaveCount(2)
  await expect(page.locator('.card-locations-row.is-gone')).toHaveCount(0)
})

test('UX-189 — unticked, a departed row stays where it sat, so the list and the arrow keys follow one order, and the choice is remembered', async ({ page }) => {
  await open(page, BOXES, STORE, () => PRICING, SALE, { hideSold: null })
  await expandAll(page)
  await withHide(page, async (chip) => {
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
  })
  /* Showing sold is off rest, so the trigger now carries a badge. */
  await expect(hideBadge(page)).toHaveText('1')

  /* The store below puts the sold card FIRST in its section, which is the shape a real box
     takes after its first card sells. D132 sank it to the section's foot while the arrow keys
     still stepped onto it in box order (UX-189). It stays first now (FLT-22, nothing jumps). */
  const store: Store = {
    cards: {
      '2/1': card({ index: 1, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 3 }),
      '2/2': card({ index: 2, at: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
      '2/3': card({ index: 3, at: 2, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
      '2/6': card({ index: 6, at: 3, state: 'identified', name: 'Inteleon', sku: '8937373', section: 2, sectionStart: 3, sectionEnd: 4 }),
    },
    search: (query) => searchAnswer(query, {
      '2/1': card({ index: 1, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 3 }),
      '2/2': card({ index: 2, at: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
      '2/3': card({ index: 3, at: 2, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
      '2/6': card({ index: 6, at: 3, state: 'identified', name: 'Inteleon', sku: '8937373', section: 2, sectionStart: 3, sectionEnd: 4 }),
    }),
  }
  /* A FRESH PAGE IN THE SAME CONTEXT, not a reload: a reload fires the first store's requests
     before the second `open()` has registered its routes, and under the full suite's load
     that answer sometimes landed last — 1 in 483 on 2026-09-11, then 2 in 5 alone. The
     context is what holds `localStorage`, so the remembered choice still carries over. */
  const again = await page.context().newPage()
  await open(again, BOXES, store, () => PRICING, SALE, { hideSold: null })
  await expandAll(again)
  /* REMEMBERED: the press above wrote `show`, and this open wrote nothing over it. */
  await withHide(again, (chip) => expect(chip).toHaveAttribute('aria-pressed', 'false'))
  await expect(again.locator('.browse-row .browse-row-name')).toHaveText(['Eiscue', 'Thievul', 'Thievul', 'Inteleon'])
  /* THE KEYS WALK THE SAME ORDER: from the sold Eiscue, → lands on the Thievul drawn under it. */
  await again.locator('.browse-row').nth(0).click()
  await again.keyboard.press('ArrowRight')
  await expect(again.locator('.browse-row[aria-current="true"]')).toHaveCount(1)
  await expect(again.locator('.browse-row').nth(1)).toHaveAttribute('aria-current', 'true')
  /* The section header the sold card led is still ONE section, folded open, not two. */
  await expect(again.locator('.browse-sectfold')).toHaveCount(2)
})

test('UX-181 — the row the walk stands on survives its own sale while sold is hidden, stays when the walk moves, and folds on the next box load', async ({ page }) => {
  /* A store whose sale LANDS on the re-read — the record comes back DEPARTED, place and all,
     which is the shape the fold rule has to look past. `laddersAfterSale` flips only `state`. */
  const live = (index: number, at: number) =>
    card({ index, at, state: 'identified', name: 'Bashful Bloom', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 6 })
  const cards: Cards = { '2/1': live(1, 1), '2/3': live(3, 2), '2/5': live(5, 3) }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  /* THE STORE MOVES INSIDE THE SALE, WHICH IS THE ONLY PLACE IT CAN MOVE SAFELY, and this case
     is `design-check`'s second recurring red until it does. Written as two assignments on the
     line AFTER the press, it is a race the browser wins under load: `click()` resolves when the
     click is DISPATCHED, and the app's own post-sale re-read can reach this fixture before Node
     runs the next statement — which serialises the PRE-sale store and draws three live rows,
     `#1 #2 #3`, held for the full 15s because the app re-reads once. Reproduced on this Mac
     every time with a 500ms wait wedged into that gap, with CI's exact message.
     MOVING THEM ABOVE THE PRESS IS NOT THE FIX EITHER, and it fails the other way: selecting
     the row has its own fetch in flight, which then answers from the already-sold store and
     draws `Undo`, so `Mark sold` never appears and the press times out. Measured, both ways.
     The sale handler is the one moment ordered against both — it runs when the POST arrives,
     which is necessarily after the row's fetch and before the re-read. */
  const sale: SaleStub = (box, index, undo) => {
    cards['2/3'] = card({ index: 3, state: 'sold', name: 'Bashful Bloom', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 6 })
    cards['2/5'] = live(5, 2)
    return SALE(box, index, undo)
  }
  await open(page, BOXES, store, () => PRICING, sale, { hideSold: true })
  await expandAll(page)
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1', '#2', '#3'])
  await page.locator('.browse-row').nth(1).click()
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()

  /* The receipt lands where the sale was pressed (D119) — which needs the row to still exist,
     and to still be where it was (D313): the re-read draws it departed, in its place. */
  await expect(page.locator('.card-locations-row.is-current').getByRole('button', { name: /Undo/ })).toBeVisible()
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1', '#3', '#2'])
  await expect(page.locator('.browse-row[aria-current="true"] .browse-row-position')).toHaveText('#3')

  /* NOTHING JUMPS (UX-181, FLT-22). Step off it and it STAYS, in its place, marked sold: the
     next press lands on the row it aimed at, and no row moves under the pointer. */
  const rects = async () =>
    page.locator('.browse-row').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().top)))
  const before = await rects()
  await page.locator('.browse-row').nth(2).click()
  await expect(page.locator('.browse-row').nth(2)).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1', '#3', '#2'])
  expect(await rects()).toEqual(before)

  /* The fold happens on the next box load, when no row is under the hand. */
  await page.reload()
  await expandAll(page)
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1', '#2'])
})

test('UX-254 — the fold toggle is "In stock only", on by default, counting what left', async ({
  page,
}) => {
  /* The owner's own wording, 2026-09-24: "maybe in stock only should be the toggle name?".
   * The meaning is unchanged — checked still folds a departed copy off the shelf — only the
   * words on it, and this asserts them rather than the class alone every other case reads. */
  await open(page, BOXES, STORE, () => PRICING, SALE, { hideSold: null })
  await expandAll(page)

  /* No chip on the rail's row any more: the words are in the Filters popover. */
  await expect(page.getByRole('button', { name: /^In stock only/ })).toHaveCount(0)
  await withHide(page, async () => {
    const toggle = page.locator('.bn-filterbar-popover').getByRole('button', { name: /^In stock only/ })
    await expect(toggle).toBeVisible()
    await expect(page.getByRole('button', { name: /^Hide sold/ })).toHaveCount(0)
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  // Eiscue (sold) and Mantine (retired) are the fixture's own two departed cards (D89's own
  // reason there are two): the count is what the fold hides, not every departed row that ever
  // sat on this shelf — `D132 — the Hide sold chip counts...` proves that distinction; this
  // just reads the same figure under the new name.
    await expect(toggle.locator('.bn-hidetoggle-count')).toHaveText('2')
  })
})

test('D132 — the Hide sold chip counts what the fold actually hides, not every departed row on the shelf', async ({ page }) => {
  /* THE OVERCOUNT (owner's screenshot, box WB1 R2): `departedHere` counted every departed row
     on the shelf, but `visible` keeps the row the walk stands on (D119) whatever its state — so
     a card that has JUST sold and is still selected stays drawn while the chip claimed it was
     one of the ones folded away. Two departed rows on the shelf and only one actually hidden is
     the shape that exposed it: a pre-existing sold record that is always hidden, and a live one
     this case sells while it is selected, which the fold has to keep. */
  const live = (index: number, at: number) =>
    card({ index, at, state: 'identified', name: 'Bashful Bloom', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 6 })
  const cards: Cards = {
    '2/1': live(1, 1),
    '2/2': card({ index: 2, state: 'sold', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 6 }),
    '2/3': live(3, 2),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  const sale: SaleStub = (box, index, undo) => {
    cards['2/3'] = card({ index: 3, state: 'sold', name: 'Bashful Bloom', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 6 })
    return SALE(box, index, undo)
  }
  await open(page, BOXES, store, () => PRICING, sale, { hideSold: true })
  await expandAll(page)

  const hiddenCount = (n: string) => withHide(page, (chip) => expect(chip.locator('.bn-hidetoggle-count')).toHaveText(n))
  /* One departed row (Eiscue) already on the shelf, nothing selected yet: the fold hides it and
     the chip says so — one, not zero, and not the two it would read if it counted every live row
     that could someday leave. */
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1', '#2'])
  await hiddenCount('1')

  await page.locator('.browse-row').nth(1).click()
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.card-locations-row.is-current').getByRole('button', { name: /Undo/ })).toBeVisible()

  /* TWO DEPARTED ROWS ON THE SHELF NOW, AND THE FOLD STILL HIDES ONLY ONE — the row the walk
     stands on survives its own sale (D119) and stays drawn as `B2 #3`. The old count
     (`departedHere`) would read 2 here; this is the 6-claimed-5-hidden defect at its smallest
     reproduction. */
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1', '#3'])
  await hiddenCount('1')

  /* Step off the sold row and it stays drawn (UX-181, nothing jumps), so the fold still hides
     one. On the next box load it goes, and both departed rows are hidden and counted. */
  await page.locator('.browse-row').nth(0).click()
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1', '#3'])
  await hiddenCount('1')
  await page.reload()
  await expandAll(page)
  await expect(page.locator('.browse-row .browse-row-position')).toHaveText(['#1'])
  await hiddenCount('2')
})

test('B3 — a sale does not reorder the rail, on a device that has never opened either box', async ({ page }) => {
  /* B3 (the review's own repro was 26 vs 25, this is the same shape at the smallest gap that
   * shows it): two boxes tied on recency — NEITHER stored, "every box the browser has not
   * opened, so every box on a new device" — and tied on-hand too, so the box number decides
   * and RB Epics (2) leads MEG Bulk (6). A sale in RB Epics takes it to 24 on hand; MEG Bulk's
   * 25 is now the bigger number, and the OLD comparator's on-hand term put MEG Bulk on top —
   * moving every row under the pointer with no press behind it.
   * `kit/dataRules.ts:boxesMostRecentFirst` ties on the box's own `bid`, then its number —
   * neither of which a sale ever touches. */
  const boxes = {
    boxes: [
      { ...BOXES.boxes[0], box: 2, name: 'RB Epics', cards: 25, on_hand: 25, sold: 0, retired: 0 },
      { ...BOXES.boxes[0], box: 6, name: 'MEG Bulk', cards: 25, on_hand: 25, sold: 0, retired: 0, sections: [], sections_detail: [] },
    ],
  }
  const sale = movesOnSale(() => {
    const rbEpics = boxes.boxes.find((record) => record.box === 2)
    if (rbEpics !== undefined) {
      rbEpics.on_hand -= 1
      rbEpics.sold += 1
    }
  })
  await open(page, boxes, STORE, () => PRICING, sale, { settle: '.browse-boxcell' })

  const names = page.locator('.browse-boxcell .browse-boxcell-name')
  await expect(names).toHaveText(['RB Epics', 'MEG Bulk'])

  /* WAITED FOR EXPLICITLY, not sampled after a guessed delay: `Mark sold`'s own re-read
     (`doSell`'s `setReloads`) re-fetches `GET /boxes`, and `toHaveText` above would otherwise
     pass on the PRE-refetch order and finish before the async reorder this case is about ever
     lands — the exact race this file's own `SaleStub` comment warns against, one layer up. */
  const boxesRefetched = page.waitForResponse((response) => /\/boxes(\?|$)/.test(response.url()))
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: /^Mark Sold/ }).click()
  await boxesRefetched
  await expect(page.locator('.card-locations-row.is-current').getByRole('button', { name: /Undo/ })).toBeVisible()

  await expect(names, 'the rail reordered under a sale with no press on it').toHaveText(['RB Epics', 'MEG Bulk'])
})

test('D132 — the rail draws names and no numbers, ordered by this browser\'s recency, then the box\'s own index, then number', async ({ page }) => {
  const boxes = {
    boxes: [
      { ...BOXES.boxes[0] },
      { ...BOXES.boxes[0], box: 6, name: 'Bulk', cards: 40, on_hand: 40, fill: 40, next_index: 41, sold: 0, retired: 0, sections: [], sections_detail: [] },
      { ...BOXES.boxes[0], box: 7, name: null, cards: 12, on_hand: 12, fill: 12, next_index: 13, sold: 0, retired: 0, sections: [], sections_detail: [] },
      { ...BOXES.boxes[0], box: 9, name: 'Twelve too', cards: 12, on_hand: 12, fill: 12, next_index: 13, sold: 0, retired: 0, sections: [], sections_detail: [] },
    ],
  }
  /* Box 7 was opened here yesterday; nothing else ever was. */
  await page.addInitScript(() => {
    /* ONCE PER TAB, so the reload below is a real next visit and reads what the press wrote. The
       tab's own marker is `window.name`, which survives a reload and touches no browser store. */
    if (window.name === 'seeded') return
    window.name = 'seeded'
    /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE VERY KEY UNDER TEST, in the
       one file whose subject it is: `banchi.box-recency` lives in `app/src/deviceMemory.ts`
       (D132), and asserting the order it produces means writing it. It was
       `banchi.inventory.box-recency` until the capture screen started sorting on the same
       fact (D142) — two screens read it now, so the name stopped saying
       which one wrote it. */
    window.localStorage.setItem('banchi.box-recency', JSON.stringify({ '7': '2026-09-09T10:00:00.000Z' }))
  })
  await open(page, boxes, STORE, () => PRICING, SALE, { settle: '.browse-boxcell' })

  const names = page.locator('.browse-boxcell .browse-boxcell-name')
  /* Recency first (7), then the box's own index (none of these four carries a `bid`, so this
     fixture cannot tell that term apart from the number that follows it — B3 dropped `on_hand`
     as the one thing here that a sale can move), then the number breaks every other tie. */
  await expect(names).toHaveText(['Box 7', 'ME01 commons', 'Bulk', 'Twelve too'])
  await expect(page.locator('.browse-boxcell-num')).toHaveCount(0)
  /* The number survives where it is READ rather than looked at. `, 40 captured` is S16's own
     fix, landed beside this test: the bare `.browse-boxcell-count` figure had no unit and no
     accessible name of its own, so the count is now named in the one aria-label the button
     already carries (Bulk holds 40 cards per its own fixture, above). */
  await expect(page.locator('.browse-boxcell').nth(2)).toHaveAttribute('aria-label', 'Bulk, 40 captured')

  /* A PAGE LOAD IS NOT AN OPENING: the walk landed on box 7 (recency put it first) and the
     order is exactly what storage said, untouched. A press IS one, and it is written at once.
     BUT THE RAIL DOES NOT MOVE UNDER THE POINTER (UX-215, "nothing jumps"): the pressed box
     keeps its row until the next visit, and then it leads. */
  await page.locator('.browse-boxcell', { hasText: 'Bulk' }).click()
  await expect(page.locator('.browse-boxcell', { hasText: 'Bulk' })).toHaveAttribute('aria-current', 'true')
  await expect(names).toHaveText(['Box 7', 'ME01 commons', 'Bulk', 'Twelve too'])
  const stored = await page.evaluate(
    /* eslint-disable-next-line no-restricted-syntax -- READING THE SAME KEY BACK, to see that a
       press wrote it and a page load did not. */
    () => JSON.parse(window.localStorage.getItem('banchi.box-recency') ?? '{}') as Record<string, string>,
  )
  expect(Object.keys(stored).sort()).toEqual(['6', '7'])
  expect((stored['6'] ?? '') > (stored['7'] ?? '')).toBe(true)

  /* THE NEXT VISIT. */
  await page.reload()
  await expect(names).toHaveText(['Bulk', 'Box 7', 'ME01 commons', 'Twelve too'])
})

test('N3 — pressing a box does not scroll the box rail', async ({ page }) => {
  /* A rail long enough to scroll, viewport short enough to force it — the shape the finding
   * was measured on. Box #4, pressed below, sits partly past the rail's own visible foot —
   * genuinely off by a few pixels, which is exactly the shape the old "nearest" scroll-into-
   * view answered by moving every OTHER row under a press that named only this one.
   *
   * `dispatchEvent('click')` RATHER THAN `.click()`: Playwright's own click performs its own
   * scroll-into-view first when a target is not fully in the (real, 700px-tall) viewport, which
   * would measure ITS scrolling rather than the product's — this element sits inside a much
   * shorter INNER scroller (`.browse-boxes`), so a native click on it, unlike Playwright's,
   * never needs a page-level scroll first. */
  const many = Array.from({ length: 20 }, (_, i) => ({
    ...BOXES.boxes[0],
    box: i + 1,
    name: `Box ${i + 1} name`,
    sections: [],
    sections_detail: [{ section: 1, start: 1, end: 5, count: 5 }],
  }))
  await setViewport(page, { width: 1440, height: 700 })
  await open(page, { boxes: many }, STORE, () => PRICING, SALE, {
    route: '/#/inventory?box=1',
    settle: '.browse-boxcell',
  })

  const rail = page.locator('.browse-boxes')
  const cells = page.locator('.browse-boxcell')
  await expect(cells).toHaveCount(20)
  const scrollTopBefore = await rail.evaluate((el) => el.scrollTop)

  await cells.nth(3).dispatchEvent('click')
  await expect(cells.nth(3)).toHaveAttribute('aria-current', 'true')

  const scrollTopAfter = await rail.evaluate((el) => el.scrollTop)
  expect(scrollTopAfter, 'the rail scrolled under a press').toBe(scrollTopBefore)
})

test('D132 — the address leads with the name and the index is its note, on the row the walk stands on and on every other', async ({ page }) => {
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row').nth(0).click()

  /* THE ROW THE WALK STANDS ON IS THE ADDRESS (D119): there is no location card above the list
     to lead with anything, so the name leads on `.is-current` exactly as it leads on its siblings. */
  const label = page.locator('.card-locations-row.is-current .card-locations-label .card-locations-identity')
  await expect(label).toHaveText('ME01 commonsSection 1Card 1 of 3')
  /* The server's string is untouched: this is a rendering, not an edit (D41's invariant). */
  await expect(label).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')

  const rows = page.locator('.card-locations-row .card-locations-identity')
  await expect(rows.nth(0)).toHaveText('ME01 commonsSection 1Card 1 of 3')
})

test('D132 — an unnamed box keeps the index in the address and draws no note beside it', async ({ page }) => {
  const store: Store = {
    cards: { '2/1': card({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, boxName: '' }) },
    search: (query) => searchAnswer(query, { '2/1': card({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, boxName: '' }) }),
  }
  await open(page, { boxes: [{ ...BOXES.boxes[0], name: null }] }, store)
  await expandAll(page)
  await page.locator('.browse-row').nth(0).click()
  /* An unnamed box reads its default name, which says Box itself, so no key rides in front —
     the identity draws no key for ANY box now (the owner's Direction-B build, 2026-09-25), so
     this case's own claim is what the name resolves to rather than a keyword's absence. */
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toHaveText('Box 2Section 1Card 1 of 3')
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
  /* The same title `#/orders` draws (`SectionTitle.tsx`): the NAME ellipsizes, `3 cards` stays
     whole. Verified red first: the one-span title cut the count, the end of the sentence. */
  await setViewport(page, { width: 820, height: 1180 })
  const named = (input: Parameters<typeof card>[0]) => {
    const one = card(input)
    return { ...one, place: { ...one.place, section_name: 'Holographic promos from the vintage binder' } }
  }
  const cards = {
    '2/1': named({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
    '2/2': named({ index: 2, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
  }
  const boxes = {
    boxes: [{
      ...BOXES.boxes[0],
      cards: 2, on_hand: 2, fill: 2, next_index: 3, sold: 0, retired: 0,
      sections_detail: [{ section: 1, start: 1, end: 3, count: 2, name: 'Holographic promos from the vintage binder' }],
    }],
  }
  await open(page, boxes, { cards, search: (query) => searchAnswer(query, cards) })
  await expandAll(page)

  const title = page.locator('.browse-secttitle').first()
  await expect(title).toHaveText('Section 1: Holographic promos from the vintage binder, 3 cards')
  /* THE OWNER'S RULING, LOC-21: the section's name is the label on its divider, so it is never cut;
     it wraps. The count is the pill's, and the title only speaks it (\`.bn-sr\`). */
  const fit = await sectionTitleFit(title.locator('.browse-secttitle-head'), 'vintage binder')
  expect(fit.overflow).toBeLessThanOrEqual(0.5)
  await expect(title.locator('.browse-secttitle-count')).toHaveClass(/bn-sr/)
})

test('D132 — a named section is said in the walk header, in the bar\'s sentence and on the label', async ({ page }) => {
  const named = (input: Parameters<typeof card>[0]) => {
    const one = card(input)
    return { ...one, place: { ...one.place, section_name: 'Rares' } }
  }
  const cards = {
    '2/1': named({ index: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
    '2/2': named({ index: 2, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3 }),
  }
  const boxes = {
    boxes: [{
      ...BOXES.boxes[0],
      cards: 2, on_hand: 2, fill: 2, next_index: 3, sold: 0, retired: 0,
      sections_detail: [
        { section: 1, start: 1, end: 3, count: 2, name: 'Rares' },
        { section: 2, start: 4, end: 5, count: 0, name: null },
      ],
    }],
  }
  await open(page, boxes, { cards, search: (query) => searchAnswer(query, cards) })
  await expandAll(page)
  /* D218: the separator is punctuation in a real sentence, not a typed middle dot
     (`sectionTitleOf`, BoxBrowse.tsx). The section states its OWN count — 3 cards, not the
     box-wide `#1–#3` span, which is a different ruler than the row's own `#1`/`#2` (the fix
     this file's own photo-issues session found: a box-wide range over a within-section
     number read as out of range). */
  await expect(page.locator('.browse-secttitle').first()).toHaveText('Section 1: Rares, 3 cards')
  await page.locator('.browse-row').nth(0).click()
  /* THE CARD RULER'S OWN CAPTION IS RETIRED OUTRIGHT (the owner's Direction-B build, 2026-09-25):
     the section's name, like every other fact it used to carry, is now said once on the header —
     `RowIdentity` reads `place.section_name` the same way `PositionLabel` used to. */
  await expect(page.locator('.card-locations-row.is-current .position-bar-text-section')).toHaveCount(0)
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toHaveText('ME01 commonsSection 1: RaresCard 1 of 3')

  /* AND THE NAME IS WRITTEN FROM THE MANAGE SHEET, keyed by the section's number. */
  await page.route(/\/boxes\/2$/, async (route) => {
    const body = route.request().postDataJSON() as { section_names?: Record<string, string> }
    expect(route.request().method()).toBe('PUT')
    /* Every section goes in the PUT, blanks included — a blank CLEARS (D132). */
    expect(body.section_names).toEqual({ '1': 'Top rares', '2': '' })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...boxes.boxes[0], sections_detail: [{ section: 1, start: 1, end: 3, count: 2, name: 'Top rares' }, { section: 2, start: 4, end: 5, count: 0, name: null }] }),
    })
  })
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Naming/ }).click()
  const field = page.locator('.boxops-section-names input').first()
  await expect(field).toHaveValue('Rares')
  expect(await unloadPrevented(page), 'an editor opened and not typed in asks nothing').toBe(false)
  await field.fill('Top rares')
  await expect.poll(() => unloadPrevented(page), 'a typed section name does not hold the page').toBe(true)
  await page.getByRole('button', { name: 'Save names' }).click()
  await expect(page.locator('.bn-set-editor')).toHaveCount(0)
  await expect.poll(() => unloadPrevented(page), 'the saved names still hold the page').toBe(false)
})

test('a typed box name holds the page until Save name stores it', async ({ page }) => {
  await open(page)
  await page.route(/\/boxes\/2$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...BOXES.boxes[0], name: 'SV commons' }) }),
  )
  await openBoxOps(page)
  await page.getByRole('button', { name: 'Rename' }).click()
  const name = page.getByRole('textbox', { name: 'Name', exact: true })
  const was = await name.inputValue()
  expect(await unloadPrevented(page), 'an editor opened and not typed in asks nothing').toBe(false)
  await name.fill('SV commons')
  await expect.poll(() => unloadPrevented(page), 'a typed box name does not hold the page').toBe(true)
  await name.fill(was)
  await expect.poll(() => unloadPrevented(page), 'the name put back still holds the page').toBe(false)
  await name.fill('SV commons')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.locator('.bn-set-editor')).toHaveCount(0)
  await expect.poll(() => unloadPrevented(page), 'the saved name still holds the page').toBe(false)
})

test('typed section starts hold the page until the editor is cancelled', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Sections/ }).click()
  const starts = page.getByRole('textbox', { name: 'Section starts' })
  await expect(starts).toBeVisible()
  expect(await unloadPrevented(page), 'an editor opened and not typed in asks nothing').toBe(false)
  await starts.fill('1, 3')
  await expect.poll(() => unloadPrevented(page), 'typed section starts do not hold the page').toBe(true)
  await page.locator('.bn-set-editor').getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => unloadPrevented(page), 'the cancelled starts still hold the page').toBe(false)
})

// ---------------------------------------------------------------------------------------
// D213 — the game/set/rarity filter. Two boxes, two games, and one UNCLASSIFIED card in
// each — the shape the decision itself measured (2,960 of 2,960 Riftbound cards resolve a
// set; 0 of 543 Pokemon cards do, because no Pokemon export has ever been fetched). The
// fixture's `boxes` answer is a FUNCTION of the request's own query string, because the
// assertion that matters is what the SCREEN renders under a real filter round-trip —
// `getBoxes` sending `?game=riftbound&set=`, this fixture reading it back — never a prop
// this test handed the component directly.

const FACET_CARDS: Cards = {
  '1/1': card({
    index: 1,
    state: 'identified',
    name: 'Calm Rune',
    sku: 'CR-UNL-001',
    section: 1,
    sectionStart: 1,
    sectionEnd: 2,
    box: 1,
    boxName: 'Riftbound box',
    boxTotal: 2,
    game: 'riftbound',
    setName: 'Unleashed',
    catalogRarity: 'Rare',
  }),
  '1/2': card({
    index: 2,
    state: 'identified',
    name: 'Mind Rune',
    sku: 'CR-UNL-002',
    section: 1,
    sectionStart: 1,
    sectionEnd: 2,
    box: 1,
    boxName: 'Riftbound box',
    boxTotal: 2,
    game: 'riftbound',
    // UNCLASSIFIED — no export has resolved this card's set or rarity. D213's own standing
    // rule: reachable under a filter, never dropped.
    setName: null,
    catalogRarity: null,
  }),
  '2/1': card({
    index: 1,
    state: 'identified',
    name: 'Pikachu',
    sku: 'PK-ME01-001',
    section: 1,
    sectionStart: 1,
    sectionEnd: 1,
    box: 2,
    boxName: 'Pokemon box',
    boxTotal: 1,
    game: 'pokemon',
    setName: null,
    catalogRarity: null,
  }),
}
const FACET_STORE: Store = { cards: FACET_CARDS, search: () => ({ groups: [] }) }

/** `GET /boxes` for the facet store. The facet vocabulary and every count now come off
 *  `facet_cells` (FLT-09), so the route ignores any filter query: a pick asks nothing. */
function facetBoxes() {
  const box = (n: number, name: string, cards: number) => ({
    ...BOXES.boxes[0],
    box: n,
    name,
    cards,
    on_hand: cards,
    fill: cards,
    next_index: cards + 1,
    sold: 0,
    retired: 0,
    sections: [1],
    sections_detail: [{ section: 1, start: 1, end: cards, count: cards }],
  })
  return {
    boxes: [box(1, 'Riftbound box', 2), box(2, 'Pokemon box', 1)],
    facets: { games: [], sets: {}, rarities: {} },
    facet_cells: [
      { box: 1, game: 'riftbound', set: 'Unleashed', rarity: 'Rare', gone: false, count: 1 },
      { box: 1, game: 'riftbound', set: null, rarity: null, gone: false, count: 1 },
      { box: 2, game: 'pokemon', set: null, rarity: null, gone: false, count: 1 },
    ],
  }
}

/** Pick one option of one facet in the rail's filter popover, opening it first. */
async function pickFacet(page: Page, facet: 'Game' | 'Set' | 'Rarity', option: string | RegExp) {
  const popover = page.locator('.bn-filterbar-popover')
  const trigger = page.locator('.browse-filterbar .bn-filterbar-trigger:visible')
  await expect(popover.or(trigger).first()).toBeVisible()
  if (!(await popover.isVisible())) await trigger.click()
  await popover.locator('.bn-pick', { hasText: new RegExp(`^${facet}`) }).click()
  await page.locator('.bn-pick-opt', { hasText: option }).first().click()
  await page.keyboard.press('Escape') // the pick list, not the popover
}

async function facetOptions(page: Page, facet: 'Game' | 'Set' | 'Rarity'): Promise<string[]> {
  const popover = page.locator('.bn-filterbar-popover')
  const trigger = page.locator('.browse-filterbar .bn-filterbar-trigger:visible')
  await expect(popover.or(trigger).first()).toBeVisible()
  if (!(await popover.isVisible())) await trigger.click()
  await popover.locator('.bn-pick', { hasText: new RegExp(`^${facet}`) }).click()
  const texts = (await page.locator('.bn-pick-opt').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
  await page.keyboard.press('Escape')
  return texts
}

test('N5 — the search placeholder fits the rail column at 720 and 820', async ({ page }) => {
  /* Measured with a canvas rather than `scrollWidth`: an EMPTY native `<input>` does not track
   * placeholder overflow in its own scroll metrics, so the only reliable read of "does this
   * text fit" is measuring it in the field's own font, the same way the browser lays it out. */
  const fitsColumn = () =>
    page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>(
        '.browse-filterbar input[type="search"], .browse-filterbar .search-field input',
      )
      if (input === null) return null
      const style = getComputedStyle(input)
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (ctx === null) return null
      ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const textWidth = ctx.measureText(input.placeholder).width
      const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return { textWidth, available, placeholder: input.placeholder }
    })

  for (const width of [720, 820]) {
    await setViewport(page, { width, height: 900 })
    await open(page)
    const fit = await fitsColumn()
    expect(fit, `no search field found to measure at ${width}`).not.toBeNull()
    expect(
      (fit?.textWidth ?? Infinity) <= (fit?.available ?? 0),
      `"${fit?.placeholder}" (${fit?.textWidth}px) does not fit the field (${fit?.available}px) at ${width}`,
    ).toBe(true)
  }
})

test('D213 — filtering by game narrows the walk, and the menu is built off the store, not a hardcoded list', async ({
  page,
}) => {
  await open(page, facetBoxes, FACET_STORE, () => PRICING, SALE, { route: '/#/inventory?box=1' })
  await expandAll(page)

  await expect(page.locator('.browse-row')).toHaveCount(2)

  await pickFacet(page, 'Game', 'Riftbound')
  // Box 2 (Pokemon) holds no match, and the rail says so in the one "no match" label (UX-261).
  await expect(page.locator('.browse-boxcell', { hasText: 'Pokemon box' })).toContainText('No match')
  await expect(page.locator('.browse-row')).toHaveCount(2)

  // Every set the store holds, counted under the Game pick: Riftbound's two, and nothing for a
  // Pokemon card that the Game pick already left out.
  expect(await facetOptions(page, 'Set')).toEqual(['Unleashed 1', 'No set on file 1'])

  await pickFacet(page, 'Set', 'Unleashed')
  await expect(page.locator('.browse-row')).toHaveCount(1)
  await expect(page.locator('.browse-row')).toContainText('Calm Rune')
})

test('D213 — the unclassified bucket is reachable under a set filter, never dropped', async ({ page }) => {
  await open(page, facetBoxes, FACET_STORE, () => PRICING, SALE, { route: '/#/inventory?box=1' })
  await expandAll(page)

  await pickFacet(page, 'Game', 'Riftbound')
  await pickFacet(page, 'Set', 'No set on file')

  await expect(page.locator('.browse-row')).toHaveCount(1)
  await expect(page.locator('.browse-row')).toContainText('Mind Rune')
})

test('D213 — clearing the filter restores every card, and a fully-classified card resolves game AND rarity together', async ({
  page,
}) => {
  await open(page, facetBoxes, FACET_STORE, () => PRICING, SALE, { route: '/#/inventory?box=1' })
  await expandAll(page)

  await pickFacet(page, 'Game', 'Riftbound')
  await pickFacet(page, 'Rarity', 'Rare')
  await expect(page.locator('.browse-row')).toHaveCount(1)
  await expect(page.locator('.browse-row')).toContainText('Calm Rune')

  await page.keyboard.press('Escape') // the popover
  await page.locator('.browse-filterbar .bn-filtercount-clear').click()
  await expect(page).toHaveURL(/#\/inventory\?box=1$/)
  await expect(page.locator('.browse-row')).toHaveCount(2)
})

test('UX-176 — Set and Rarity work before Game, and a Game pick never wipes them (the owner: "only IN THAT ORDER")', async ({
  page,
}) => {
  await open(page, facetBoxes, FACET_STORE, () => PRICING, SALE, { route: '/#/inventory?box=1' })
  await expandAll(page)

  /* RARITY FIRST, with no game picked. Its menu lists every rarity in the store, across both
     games, each with a count. */
  expect(await facetOptions(page, 'Rarity')).toEqual(['Rare 1', 'No rarity on file 2'])
  await pickFacet(page, 'Rarity', 'Rare')
  await expect(page.locator('.browse-row')).toHaveCount(1)
  await expect(page.locator('.browse-boxcell', { hasText: 'Pokemon box' })).toContainText('No match')

  /* THEN GAME. The Rarity pick stands: the URL still carries it, and the walk still honours it. */
  await pickFacet(page, 'Game', 'Riftbound')
  await expect(page).toHaveURL(/rarity=Rare/)
  await expect(page).toHaveURL(/game=riftbound/)
  await expect(page.locator('.browse-row')).toHaveCount(1)
  await expect(page.locator('.browse-row')).toContainText('Calm Rune')

  /* A SECOND GAME ADDS, IT DOES NOT REPLACE: Pokemon's one card has no rarity, so the walk is
     unchanged, and nothing was cleared on the way. */
  await pickFacet(page, 'Game', 'Pokémon')
  await expect(page).toHaveURL(/rarity=Rare/)
  await expect(page.locator('.browse-row')).toHaveCount(1)

  /* AND NO FACET IS EVER DISABLED. */
  for (const trigger of await page.locator('.bn-filterbar-popover .bn-pick').all()) await expect(trigger).toBeEnabled()
})

test('D132 — a search lands on a box with a LIVE copy, never on the sold one the walk was standing beside', async ({ page }) => {
  /* THE OWNER'S REPORT, 2026-09-11: a search "pulled up a sold listing as the front runner".
     Box 2 is the box being walked and its only Eiscue is sold; box 7 holds a live one. The
     walk used to keep box 2 because it had A match, and then landed on the only row it had. */
  const cards: Cards = {
    ...CARDS,
    '7/40': card({ index: 40, state: 'identified', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 40, box: 7, boxName: 'ME01 spares', boxTotal: 40 }),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, TWO_BOXES, store, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold: null })
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 commons/)

  await page.getByRole('searchbox').fill('Eiscue')
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 spares/)
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toHaveAttribute('aria-label', 'Box 7, Section 1, Card 40')
  /* And the copy the walk stands on is the live one, not the departed one. */
  await expect(page.locator('.card-locations-row.is-current')).not.toHaveClass(/is-gone/)

  /* With sold cards shown, the box of the sold copy says "1 match". A press on it stays there until a new answer. */
  await withHide(page, (toggle) => toggle.click())
  const commons = page.locator('.browse-boxcell[aria-label^="ME01 commons"]')
  await expect(commons.locator('.browse-boxcell-meta'), 'control: the box does not count its sold match').toHaveText('1 match')
  const read = page.waitForResponse(/\/inventory\/2$/)
  await commons.click()
  await (await read).finished()
  await afterPaint(page)
  await settled(page)
  await expect(commons, 'a press on a box with a match jumped back to another box').toHaveAttribute('aria-current', 'true')
  await expect(currentIdentity(page), 'the walk does not stand on the sold copy of the box pressed').toHaveAttribute('aria-label', 'Was at Box 2, Section 1, Card 4')

  /* A new answer still goes to the live copy. */
  await page.getByRole('searchbox').fill('Inteleon')
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', /^Box 2, Section 2, /)
  await page.getByRole('searchbox').fill('Eiscue')
  await expect(page.locator('.browse-boxcell[aria-current="true"]'), 'a new answer did not move to the live copy').toHaveAttribute('aria-label', /^ME01 spares/)
})

/* Picking which card was meant answers the search again, so an earlier press on a box no longer holds the walk there. */
test('D132 — a card picked after a press leaves the pressed box of a sold copy for the live one', async ({ page }) => {
  const live = (index: number, name: string, sku: string) => card({ index, state: 'identified', name, sku, section: 1, sectionStart: 1, sectionEnd: 41, box: 7, boxName: 'ME01 spares', boxTotal: 41 })
  /* Two different cards the one word names, so the search field's Enter asks which. */
  const cards: Cards = { ...CARDS, '7/40': live(40, 'Eiscue', '8937371'), '7/41': live(41, 'Eiscue ex', '8937399') }
  /* The mock matches a whole name only, so the second card's group is added by its number. */
  const search = (query: string) => ({ query, groups: [...searchAnswer(query, cards).groups, ...searchAnswer('8937399', cards).groups] })
  await open(page, TWO_BOXES, { cards, search }, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold: false })
  const field = page.getByRole('searchbox')
  await field.fill('Eiscue')
  const current = page.locator('.browse-boxcell[aria-current="true"]')
  await expect(current, 'control: the search opens the box of the live copies').toHaveAttribute('aria-label', /^ME01 spares/)
  await page.locator('.browse-boxcell[aria-label^="ME01 commons"]').click()
  await expect(currentIdentity(page), 'control: the press stands on the sold copy').toHaveAttribute('aria-label', 'Was at Box 2, Section 1, Card 4')

  await field.press('Enter')
  /* The card whose name is the query is listed first. */
  await page.getByRole('listbox', { name: 'Which Card?', exact: true }).getByRole('option').first().click()
  await expect(current, 'a picked card left the walk in the pressed box').toHaveAttribute('aria-label', /^ME01 spares/)
})

test('D132 — the copies list, the rail and the landing lead with the section holding the most live copies', async ({ page }) => {
  /* THE OWNER'S RULE, 2026-09-11, repeated back and confirmed: "the largest quantity of
     whatever I searched, by section, is the order". One in box 2 section 1, two in box 2
     section 2, three in box 7 — and a sold one in box 2 section 1 that counts for nothing. */
  const thievul = (index: number, at: number, section: number, start: number, end: number, box = 2, state = 'identified') =>
    card({ index, at, state, name: 'Thievul', sku: '8937370', section, sectionStart: start, sectionEnd: end, box, boxName: box === 7 ? 'ME01 spares' : undefined, boxTotal: box === 7 ? 40 : 5 })
  const cards: Cards = {
    '2/1': thievul(1, 1, 1, 1, 3),
    '2/2': thievul(2, 2, 1, 1, 3, 2, 'sold'),
    '2/3': card({ index: 3, at: 2, state: 'identified', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 3 }),
    '2/6': thievul(6, 3, 2, 3, 5),
    '2/7': thievul(7, 4, 2, 3, 5),
    '7/38': thievul(38, 38, 1, 1, 40, 7),
    '7/39': thievul(39, 39, 1, 1, 40, 7),
    '7/40': thievul(40, 40, 1, 1, 40, 7),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  /* BOX 2 IS THE BIGGER BOX, so nothing but the answer's own count can put box 7 first in the
     rail — with the fixture's 5-against-40 the on-hand tie-breaker did that on its own, and the
     rail assertion below passed with the rank term deleted. */
  const boxes = { boxes: TWO_BOXES.boxes.map((box) => (box.box === 2 ? { ...box, cards: 60, on_hand: 60, fill: 60, next_index: 61 } : box)) }
  await open(page, boxes, store, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold: null })
  await expandAll(page)
  await page.locator('.browse-row').nth(0).click()

  /* The copies list: box 7's three, then box 2 section 2's two, then the lone one. */
  const labels = page.locator('.card-locations-row .card-locations-identity')
  await expect(labels).toHaveCount(6)
  await expect(labels.nth(0)).toHaveAttribute('aria-label', 'Box 7, Section 1, Card 38')
  await expect(labels.nth(3)).toHaveAttribute('aria-label', 'Box 2, Section 2, Card 1')
  await expect(labels.nth(5)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')

  /* A search: the rail leads with box 7 and the walk lands on the first of its three. */
  await page.getByRole('searchbox').fill('Thievul')
  await expect(page.locator('.browse-boxcell').first()).toHaveAttribute('aria-label', /^ME01 spares/)
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 spares/)
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toHaveAttribute('aria-label', 'Box 7, Section 1, Card 38')

  /* And pressing box 2 under the same search lands in ITS fullest section, section 2. */
  await page.locator('.browse-boxcell[aria-label^="ME01 commons"]').click()
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toHaveAttribute('aria-label', 'Box 2, Section 2, Card 1')
})

test('A1 — under a search, two boxes tied on density rank by natural name, and recency still leads with no search', async ({ page }) => {
  /* One live Thievul in each box: a tie on density. The box named "Bin 10" was opened most
     recently and has the LOWER number, so recency and number both say it leads. Natural name
     (the Orders walk's own tie-break, D132 amended 2026-09-29) puts "Bin 2" first. */
  const at = (box: number, name: string) =>
    card({ index: 1, at: 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 3, box, boxName: name, boxTotal: 3 })
  const cards: Cards = { '3/1': at(3, 'Bin 10'), '9/1': at(9, 'Bin 2') }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  const boxes = {
    boxes: [
      { ...BOXES.boxes[0], box: 3, name: 'Bin 10', cards: 3, on_hand: 3, fill: 3, next_index: 4, sold: 0, retired: 0 },
      { ...BOXES.boxes[0], box: 9, name: 'Bin 2', cards: 3, on_hand: 3, fill: 3, next_index: 4, sold: 0, retired: 0 },
    ],
  }
  await page.addInitScript(() => {
    if (window.name === 'seeded') return
    window.name = 'seeded'
    /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST, as the D132 rail case does. */
    window.localStorage.setItem('banchi.box-recency', JSON.stringify({ '3': '2026-09-09T10:00:00.000Z' }))
  })
  await open(page, boxes, store, () => PRICING, SALE, { route: '/#/inventory?box=3', hideSold: null, settle: '.browse-boxcell' })
  const names = page.locator('.browse-boxcell .browse-boxcell-name')
  await expect(names).toHaveText(['Bin 10', 'Bin 2'])
  await page.getByRole('searchbox').fill('Thievul')
  await expect(names).toHaveText(['Bin 2', 'Bin 10'])
})

/* ============================================================== F8: rank before pile size
 *
 * THE OWNER'S REPORT, 2026-09-27: searching "hand hammer" showed "Jayce, Hammer in Hand" first,
 * and Hand Hammer's own copies did not surface until another box was picked by hand.
 * `server/match.py`/`_match_rank` already ranks Hand Hammer (a NAME PREFIX) ahead of Jayce (a
 * bare SUBSTRING match on its own name) — `do_search` sorts `groups` by that rank before the
 * answer ever reaches the wire. The defect was `BoxBrowse.tsx` pooling every matched group's
 * live pile by shelf with no regard for which one the server ranked better, so a weaker match
 * with a bigger pile buried a stronger one that was in stock.
 *
 * A second report the same day, same shape: "shadow" showed a Zed card ahead of the card
 * actually named Shadow — a name-prefix match against a bare substring one. One fixture proves
 * both, because neither the query text nor the card names are what decides it: `rank` is. */

/** A `SearchGroup` built by hand, WITH `rank` (F8) — `searchAnswer` above predates the field
 *  and every group it builds ties at the same `undefined` rank, which is exactly why those
 *  cases still pass unchanged: one tier, pooled, precisely today's rule for a fixture that
 *  never asked to be ranked. This one asks. */
function rankedGroup(sku: string, rank: number, cards: Cards) {
  const copies = Object.entries(cards)
    .filter(([, held]) => held.sku === sku)
    .map(([key, held]) => ({ key, state: held.state, state_at: held.state_at, has_photo: true, place: held.place }))
  const onHand = copies.filter((copy) => !GONE.includes(copy.state)).length
  return {
    sku,
    names: [
      ...new Set(
        Object.values(cards)
          .filter((held) => held.sku === sku && held.name !== null)
          .map((held) => held.name as string),
      ),
    ],
    number: '090',
    printed_total: '132',
    set_hint: 'ME01',
    condition: 'Near Mint',
    listed: { pushed: 0, staged: 0, live: 0 },
    sold_here: 0,
    live_as_of: null,
    on_hand: onHand,
    listable: onHand,
    rank,
    copies,
  }
}

test('F8 — the rail and the landing lead with the best-ranked match, never the biggest live pile', async ({ page }) => {
  /* One live Hand Hammer in box 2, three live Jayce, Hammer in Hand in box 7 — the smaller
   * pile is the one the server ranked better. */
  const cards: Cards = {
    '2/1': card({ index: 1, state: 'identified', name: 'Hand Hammer', sku: '9001001', section: 1, sectionStart: 1, sectionEnd: 1 }),
    '7/38': card({ index: 38, state: 'identified', name: 'Jayce, Hammer in Hand', sku: '9001002', section: 1, sectionStart: 1, sectionEnd: 40, box: 7, boxName: 'ME01 spares', boxTotal: 40 }),
    '7/39': card({ index: 39, state: 'identified', name: 'Jayce, Hammer in Hand', sku: '9001002', section: 1, sectionStart: 1, sectionEnd: 40, box: 7, boxName: 'ME01 spares', boxTotal: 40 }),
    '7/40': card({ index: 40, state: 'identified', name: 'Jayce, Hammer in Hand', sku: '9001002', section: 1, sectionStart: 1, sectionEnd: 40, box: 7, boxName: 'ME01 spares', boxTotal: 40 }),
  }
  /* SERVER ORDER, exactly `do_search`'s own sort (rank ascending): Hand Hammer (1) before
   * Jayce (2). */
  const store: Store = {
    cards,
    search: (query) => ({ query, groups: [rankedGroup('9001001', 1, cards), rankedGroup('9001002', 2, cards)] }),
  }
  await open(page, TWO_BOXES, store, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold: null })
  await page.getByRole('searchbox').fill('hand hammer')

  /* WAIT FOR THE ANSWER TO LAND, NOT FOR A GUESS AT ITS TIMING. Box 2 is already both the
   * FIRST tile and `aria-current` from the deep link before any search runs — asserting
   * either straight after `fill` would pass on a stale, pre-search DOM exactly as readily as
   * on a correct one. The match count only draws once `results` has actually landed, and
   * every reader below (`order`, `cells`) is derived off that same state in the same render,
   * so this is the earliest point a check here can trust what it sees. */
  await expect(page.locator('.browse-boxcell-meta').first()).toContainText(/match/)

  /* THE RAIL LEADS WITH BOX 2 (Hand Hammer), never box 7 (Jayce's three-copy pile). */
  await expect(page.locator('.browse-boxcell').first()).toHaveAttribute('aria-label', /^ME01 commons/)
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 commons/)
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity')).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')
})

test('F8 — the top match being sold says so, with a press that reveals it', async ({ page }) => {
  /* Hand Hammer's one copy has sold. Jayce, Hammer in Hand still has one live, in another box —
   * so the walk has somewhere live to go, and the banner is what says the BEST match is gone. */
  const cards: Cards = {
    '2/1': card({ index: 1, state: 'sold', name: 'Hand Hammer', sku: '9002001', section: 1, sectionStart: 1, sectionEnd: 1 }),
    '7/38': card({ index: 38, state: 'identified', name: 'Jayce, Hammer in Hand', sku: '9002002', section: 1, sectionStart: 1, sectionEnd: 40, box: 7, boxName: 'ME01 spares', boxTotal: 40 }),
    /* The sold copy moved here before it sold: its old place keeps a record, which is no copy. */
    '2/2': { ...card({ index: 2, state: 'moved', name: 'Hand Hammer', sku: null, section: 1, sectionStart: 1, sectionEnd: 1 }), moved_to: '2/1' },
    /* A record under a name that its card no longer has, so a search for that name reaches the record alone. */
    '2/3': { ...card({ index: 3, state: 'moved', name: 'Gavel', sku: null, section: 1, sectionStart: 1, sectionEnd: 1 }), moved_to: '2/1' },
  }
  const store: Store = {
    cards,
    /* The server files that record in the matched group of the card it leads to. */
    search: (query) => {
      if (query === 'Gavel') return searchAnswer(query, cards)
      const record = searchAnswer('Hand Hammer', cards).groups.flatMap((group) => group.copies).filter((copy) => copy.key === '2/2')
      const top = rankedGroup('9002001', 1, cards)
      return { query, groups: [{ ...top, copies: [...top.copies, ...record] }, rankedGroup('9002002', 2, cards)] }
    },
  }
  await open(page, TWO_BOXES, store, () => PRICING, SALE, { route: '/#/inventory?box=7', hideSold: null })
  /* A match made of a move's record alone is no card that sold out. */
  await page.getByRole('searchbox').fill('Gavel')
  await expect(page.getByText('Every card that matches “Gavel” is sold, retired or moved.'), 'the answer for the record is not drawn').toBeVisible()
  await expect(page.locator('.browse-topsold'), 'a record of an old place raised the all-sold warning').toHaveCount(0)

  await page.getByRole('searchbox').fill('hand hammer')

  await expect(page.locator('.browse-topsold')).toContainText('Hand Hammer: 1 copy, all sold')
  await withHide(page, (chip) => expect(chip).toHaveAttribute('aria-pressed', 'true'))
  await page.getByRole('button', { name: 'Show sold cards' }).click()
  await withHide(page, (chip) => expect(chip).toHaveAttribute('aria-pressed', 'false'))
})

/* A copy that was retired was not sold, so the warning for the best match does not say that it was. */
for (const states of [['retired', 'retired'], ['sold', 'retired']] as const) {
  test(`the best match with its copies ${states.join(' and ')} is not said to be all sold`, async ({ page }) => {
    const hammer = (index: number, state: string) => card({ index, state, name: 'Hand Hammer', sku: '9002001', section: 1, sectionStart: 1, sectionEnd: 2 })
    const cards: Cards = {
      '2/1': hammer(1, states[0]),
      '2/2': hammer(2, states[1]),
      '7/38': card({ index: 38, state: 'identified', name: 'Jayce, Hammer in Hand', sku: '9002002', section: 1, sectionStart: 1, sectionEnd: 40, box: 7, boxName: 'ME01 spares', boxTotal: 40 }),
    }
    const search = (query: string) => ({ query, groups: [rankedGroup('9002001', 1, cards), rankedGroup('9002002', 2, cards)] })
    await open(page, TWO_BOXES, { cards, search }, () => PRICING, SALE, { route: '/#/inventory?box=7', hideSold: null })
    await page.getByRole('searchbox').fill('hand hammer')

    const warning = page.locator('.browse-topsold')
    await expect(warning, 'the warning for the best match is gone').toContainText('Hand Hammer')
    await expect(warning, 'a retired copy is said to be sold').not.toContainText(/all sold|2 (copies )?sold/i)
  })
}

/* ------------------------------------------------------- the order stops moving under a sale
 *
 * THE OWNER'S REPORT: "i search a card it's ranked by the most of the card in a certain section,
 * this is awesome and i love it but i realized if i mark sold while on that sorta view it can
 * reorganize the rankings right in front of me, which feels unintuitive if im trying to mark
 * multiple as sold."
 *
 * D132's ranking is correct and stays; what it could not do is hold still. `frozenRank.ts` is the
 * mechanism and D28 is the precedent — "the review answer gets an undo window, and the list stops
 * moving under it", the same ruling on the other screen.
 *
 * BOTH DIRECTIONS, IN ONE CASE EACH, BECAUSE ONE DIRECTION PASSES ON THE BUG. A case that only
 * asserts "the order did not change" is green against a build that never ranks at all, and a case
 * that only asserts "the re-rank changed it" is green against a build that re-ranks on every
 * press. The pair is the claim.
 *
 * AND THE ROW KEYS, NEVER THE COUNT. The failure mode is a length-preserving reshuffle: five rows
 * before and five rows after, in a different order. `toHaveCount` cannot see it and neither can a
 * sweep of positions, because the rows are identical boxes with different contents. Every
 * assertion below compares the ORDERED LIST OF POSITION LABELS, which is each row's identity.
 */

/** The copies list as an ordered list of row identities — the server's own position label per
 *  row, which is the one string that names WHICH copy is drawn there. */
async function copyOrder(page: Page): Promise<string[]> {
  const labels = page.locator('.card-locations-row .card-locations-identity')
  const n = await labels.count()
  const out: string[] = []
  for (let i = 0; i < n; i += 1) out.push((await labels.nth(i).getAttribute('aria-label')) ?? '')
  return out
}

/** The WALK as an ordered list of row identities — each row's slot cell, which is `#38` for a
 *  card in its slot and the store key `B7 #38` for one that has left (D68). The third list one
 *  press can move, and the one `Hide sold` empties a row out of. */
async function walkOrder(page: Page): Promise<string[]> {
  return await page.locator('.browse-row .browse-row-position').allTextContents()
}

/** The box rail as an ordered list of tiles, which is the other thing D132's rule ranks. */
async function railOrder(page: Page): Promise<string[]> {
  const cells = page.locator('.browse-boxcell')
  const n = await cells.count()
  const out: string[] = []
  for (let i = 0; i < n; i += 1) out.push((await cells.nth(i).getAttribute('aria-label')) ?? '')
  return out
}

/* WHAT THE COPIES COLUMN DID, FRAME BY FRAME, BECAUSE A POLL CANNOT SEE IT (D313).
 *
 * Every `expect(locator)` in this file retries until it is true and then stops asking, so a
 * list that empties and fills again between two polls is invisible to all of them — and that
 * is precisely the shape of the defect this guards: the column came back, so every assertion
 * about it passed, while the owner watched six rows turn into nothing under his hand.
 * `requestAnimationFrame` is the only sampler here that runs on the browser's own paint
 * schedule, so it cannot step over a frame the operator could have seen.
 *
 * THREE THINGS ARE WATCHED AND THEY FAIL DIFFERENTLY. `rows` is what the operator counts.
 * `column` is `.inventory-detail`, which goes to zero when the panel is TORN DOWN rather than
 * re-pointed. `skeleton` is the panel rebuilt from nothing and waiting on a fetch it should
 * never have had to make. A guard reading only the first would have called the rebuild a
 * blank and sent the next session looking in the wrong file. */
async function installCopiesWatch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: { rows: number; column: number; skeleton: number }[] = []
    ;(window as unknown as { __copiesWatch: typeof seen }).__copiesWatch = seen
    const tick = () => {
      seen.push({
        rows: document.querySelectorAll('.card-locations-row .card-locations-identity').length,
        column: document.querySelectorAll('.inventory-detail').length,
        skeleton: document.querySelectorAll('.inventory-detail .bn-skeleton').length,
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/** The watch's verdict: the column was there, full, and never rebuilt. */
async function expectCopiesHeld(page: Page): Promise<void> {
  const seen = await page.evaluate(
    () =>
      (window as unknown as { __copiesWatch?: { rows: number; column: number; skeleton: number }[] })
        .__copiesWatch ?? [],
  )
  /* THE WATCH ITSELF IS CHECKED FIRST. An empty recording is a watch that never ran — a
     navigation, or an install after the work was already over — and that reads as a pass. */
  expect(seen.length, 'the frame watch recorded nothing').toBeGreaterThan(2)
  const lost = seen
    .map((frame, at) => ({ ...frame, at }))
    .filter((frame) => frame.rows === 0 || frame.column === 0 || frame.skeleton > 0)
  expect(
    lost.map(
      (frame) => `#${frame.at} rows=${frame.rows} column=${frame.column} skeleton=${frame.skeleton}`,
    ),
    `${seen.length} frames watched`,
  ).toEqual([])
}

/* THE FIXTURE THE OWNER'S COMPLAINT NEEDS, and it is D132's own with one copy moved.
 *
 * Six live Thievul: THREE in box 7 section 1, TWO in box 2 section 2, ONE in box 2 section 1. So
 * the ranking is box 7 first, and box 7's three are the top three rows. Selling ONE of box 7's
 * three drops it to two, which TIES box 2 section 2 — and a live re-rank moves box 2's pair up
 * past the two that are left. That tie is the point of the shape: a fixture where the leader
 * stays the leader after a sale cannot tell a frozen order from a recomputed one. */
function stackedThievul(): Cards {
  const thievul = (index: number, at: number, section: number, start: number, end: number, box = 2) =>
    card({
      index, at, state: 'identified', name: 'Thievul', sku: '8937370',
      section, sectionStart: start, sectionEnd: end, box,
      boxName: box === 7 ? 'ME01 spares' : undefined,
      boxTotal: box === 7 ? 40 : 5,
    })
  return {
    '2/1': thievul(1, 1, 1, 1, 3),
    /* `at` IS D58's BOX-WIDE COUNT and section 2 starts at slot 3, so these two are the box's
       third and fourth cards — `Section 2 · Card 1` and `Card 2`. Numbering them 2 and 3 draws
       `Card 0`, which is what a fixture that forgot the section's own start produces. */
    '2/6': thievul(6, 3, 2, 3, 5),
    '2/7': thievul(7, 4, 2, 3, 5),
    '7/38': thievul(38, 38, 1, 1, 40, 7),
    '7/39': thievul(39, 39, 1, 1, 40, 7),
    '7/40': thievul(40, 40, 1, 1, 40, 7),
  }
}

/** The box registry that fixture needs, with box 2 made the BIGGER box so nothing but the
 *  answer's own count can put box 7 first — the tie-breaker below the rank term is `on_hand`,
 *  and D132's own case records that leaving box 2 small let the rail assertion pass with the
 *  rank term deleted. */
const STACKED_BOXES = {
  boxes: TWO_BOXES.boxes.map((box) =>
    box.box === 7
      ? { ...box, cards: 3, on_hand: 3, fill: 40, next_index: 41, sections_detail: [{ section: 1, start: 1, end: 40, count: 3 }] }
      : { ...box, cards: 60, on_hand: 60, fill: 60, next_index: 61 },
  ),
}

/** The six-copy fixture, wired for a sale that really departs — `sell` alone moves `state` and
 *  the server also empties the place (D313's note on this fixture), and the ranking reads the
 *  place's section, so a half-move would be a store shape the server cannot produce. */
/** THE STACKED COPIES CARRY THEIR CAPTURE IDS, as the server's rows do (`SearchCopy.capture_id`), so a Move sends the row's id back as its
 *  aim. Only this store adds them: the other stores' Move bodies are pinned without one. */
function withCaptureIds(answer: ReturnType<typeof searchAnswer>, cards: Cards): ReturnType<typeof searchAnswer> {
  return {
    ...answer,
    groups: answer.groups.map((group) => ({
      ...group,
      copies: group.copies.map((copy) => ({ ...copy, capture_id: cards[copy.key]?.capture_id ?? null })),
    })),
  }
}

function stackedStore(): {
  store: Store
  depart: (key: string) => void
  retire: (key: string) => void
  moveOut: (key: string) => void
} {
  const cards = stackedThievul()
  /* ONE DEPARTURE, THREE WAYS OUT (D26, D83): a sale, a retirement and a move each empty the copy's slot and leave its
     label behind, and each leaves its own state. The store moves when the write's POST arrives (`movesOnSale`). */
  const leave = (key: string, state: string) => {
    const held = cards[key]
    if (held === undefined) return
    const place = held.place
    cards[key] = {
      ...held,
      state,
      label: place.label,
      place: { ...place, slot: null, card: null, fraction: null },
    }
    delete (cards[key] as { card?: number }).card
  }
  return {
    store: { cards, search: (query) => withCaptureIds(searchAnswer(query, cards), cards) },
    depart: (key) => leave(key, 'sold'),
    retire: (key) => leave(key, 'retired'),
    moveOut: (key) => leave(key, 'identified'),
  }
}

test('a sale leaves every other row where it was, and the sold row in its own place', async ({ page }) => {
  const { store, depart } = stackedStore()
  await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) depart('7/38') }), {
    route: '/#/inventory?box=2',
    /* THE PRODUCT'S OWN DEFAULT (D132), not the fixture's, because the fold is half the claim:
       a frozen row that vanishes is the same jump through the other door. */
    hideSold: true,
  })
  /* The order D132's rule produces: box 7's three, then box 2 section 2's two, then the lone one. `searchStacked` waits for
     the walk to land on it, rail first, so nothing below measures a list mid-answer. */
  const before = await searchStacked(page)
  const railBefore = await railOrder(page)
  const walkBefore = await walkOrder(page)
  expect(railBefore[0]).toMatch(/^ME01 spares/)
  expect(before[0]).toBe('Box 7, Section 1, Card 38')
  expect(before[3]).toBe('Box 2, Section 2, Card 1')

  /* Sell the row the list leads with. Its section drops from three to two and TIES box 2's
     pair, so a live re-rank would move box 2's two copies above the two box 7 has left. */
  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()

  /* WAIT FOR THE RE-READ AND NOT FOR THE OPTIMISM. `.is-gone` lands off `soldKeys` before any
     request goes out, so an assertion gated on it measures the list the press has not yet
     changed — the answer is right, a beat early, and the snapshot below reads stale labels.
     The DEPARTED LABEL is the wire's own and cannot appear until the re-read has landed. */
  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 7, Section 1, Card 38"]'),
  ).toHaveCount(1)

  /* THE SOLD ROW IS STILL DRAWN AND STILL AT THE TOP. `Hide sold` is on, so without the freeze
     this row is not in the list at all and every row below it has come up one. */
  await expect(page.locator('.card-locations-row.is-gone')).toHaveCount(1)
  const after = await copyOrder(page)
  expect(after).toHaveLength(6)
  /* The departed row carries `join.departed_label` in place of its address (D58, D68) — the
     product's existing rendering for a copy in no slot, not a second one invented here. */
  expect(after[0]).toBe('Was at Box 7, Section 1, Card 38')
  /* AND EVERY OTHER ROW IS THE ROW IT WAS, in the position it was in. */
  expect(after.slice(1)).toEqual(before.slice(1))
  expect(await railOrder(page)).toEqual(railBefore)

  /* AND THE WALK, WHICH IS THE SECOND LIST THE SAME PRESS COULD HAVE MOVED. `Hide sold` is on,
     so without the freeze the sold row leaves the box's own walk too and the two rows under it
     come up — a jump in the left rail while the hand is in the right pane. The walk's row keys
     are its slot cells, and the departed one reads as the store key (D68). */
  expect(walkBefore).toEqual(['#38', '#39', '#40'])
  expect(await walkOrder(page)).toEqual(['#38', '#39', '#40'])

  /* And the control says how stale the order is, rather than the list quietly reshuffling. */
  await expect(page.locator('.browse-hero-rerank')).toHaveAttribute('aria-label', /Order is 1 copy stale/)
})

test('a stacked search reads the walk only once box 7 has landed, however long that read takes', async ({ page }) => {
  /* The walk's rows come from `GET /inventory/7` (`getInventoryBox` in `BoxBrowse.tsx`), not from the search answer, so holding
     that one read back keeps the walk on its old rows until it lands. `searchStacked` has to wait for that landing before it
     returns; with its waits removed, the walk is read off the rows it had before the search. */
  const { store } = stackedStore()
  const wire = await open(page, STACKED_BOXES, store, () => PRICING, SALE, {
    route: '/#/inventory?box=2',
    hideSold: true,
    boxDelay: { box: 7, ms: 1500 },
  })
  await searchStacked(page)

  /* THE SCOPE FIRST: the box-7 read has been asked for, so the rows below are read while that read is still held (P7). */
  await expect
    .poll(() => wire.filter((entry) => entry.method === 'GET' && entry.path === '/inventory/7').length, {
      message: 'the walk asked for box 7',
    })
    .toBeGreaterThan(0)

  /* NOT A RETRYING MATCHER. A `toEqual` that polls would wait out the delay and pass with the waits removed. */
  expect(await walkOrder(page), 'the walk had landed on box 7 before its rows were read').toEqual(['#38', '#39', '#40'])
})

/* The pixels between a long name and the Actions press: what the title row holds that is not the name. */
const roomBesideName = (page: Page) =>
  page.locator('.browse-hero-titlerow').evaluate((row) => {
    const name = row.querySelector('.browse-hero-name')!
    const text = name.firstChild!
    const was = text.nodeValue
    text.nodeValue = 'Demolitionist '.repeat(30)
    const room = row.querySelector('[aria-label="Actions"]')!.getBoundingClientRect().left - name.getBoundingClientRect().right
    text.nodeValue = was
    return room
  })

for (const width of [1440, 1024, 820]) test(`and the re-rank is what moves it — the same sale, with the order taken again, at ${width}`, async ({ page }) => {
  await setViewport(page, { width, height: 900 })
  const { store, depart } = stackedStore()
  await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) depart('7/38') }), {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  /* The rail first, and the walk's landing, in `searchStacked`: the rail moves the walk when it lands. */
  const before = await searchStacked(page)
  const labels = page.locator('.card-locations-row .card-locations-identity')

  /* A long name takes the whole title row but the Actions press and the gap before it: no press holds room there,
     seen or unseen. */
  await expect(page.locator('.browse-hero-rerank'), 'scope: the order is current').toHaveCount(0)
  expect.soft(await roomBesideName(page), 'pixels held beside the name while the order is current').toBeLessThanOrEqual(16)

  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.browse-hero-rerank')).toBeVisible()
  /* The re-read, waited for by the one string only it can produce — see the case above. */
  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 7, Section 1, Card 38"]'),
  ).toHaveCount(1)
  /* AND THE ORDER HAS NOT MOVED, which is what makes the press below the subject of this case
     rather than a second reading of the one above. */
  expect(await copyOrder(page)).toEqual(['Was at Box 7, Section 1, Card 38', ...before.slice(1)])

  /* THE PRESS SAYS WHAT IT DOES: a bare arrow ring after a sale reads as a reload. */
  await expect.soft(page.locator('.browse-hero-rerank'), 'the re-sort press shows no word').toHaveText(/sort|rank/i, { useInnerText: true })

  expect.soft(await roomBesideName(page), 'pixels held beside the name while the order is stale').toBeLessThanOrEqual(16)
  /* And it stands under the On Hand count, clear of the title row and of every figure. */
  const placed = await page.locator('.browse-hero-rerank').evaluate((press) => {
    const at = press.getBoundingClientRect()
    const crosses = (el: Element) => {
      const box = el.getBoundingClientRect()
      return at.left < box.right - 1 && at.right > box.left + 1 && at.top < box.bottom - 1 && at.bottom > box.top + 1
    }
    const count = document.querySelector('.browse-hero-fig .browse-hero-fig-value')!.getBoundingClientRect()
    return {
      belowTitle: at.top - document.querySelector('.browse-hero-titlerow')!.getBoundingClientRect().bottom,
      belowCount: at.top - count.bottom,
      offCount: Math.abs(at.left - count.left),
      over: [...document.querySelectorAll('.browse-hero-titlerow, .browse-hero-fig-label, .browse-hero-fig-value')].filter(crosses).map((el) => el.className),
    }
  })
  expect.soft(placed.belowTitle, 'Re-Sort stands in the title row').toBeGreaterThanOrEqual(0)
  expect.soft(placed.belowCount, 'Re-Sort does not stand under the On Hand count').toBeGreaterThanOrEqual(-1)
  expect.soft(placed.offCount, 'Re-Sort stands apart from the On Hand column').toBeLessThanOrEqual(16)
  expect.soft(placed.over, 'Re-Sort lies over these').toEqual([])

  /* THE PRESS THE OWNER CHOOSES, and the only thing in this screen that reshuffles the list. */
  await page.locator('.browse-hero-rerank').click()

  /* The control goes with the staleness it was reporting — the order is current again. */
  await expect(page.locator('.browse-hero-rerank')).toHaveCount(0)

  /* STILL SIX ROWS, AND THAT IS D132's RULE RATHER THAN THE FREEZE: a copy sold from THIS
     screen is drawn while its receipt stands, so the press that sold it is still on screen with
     its Undo (D119). What the re-rank changes is the ORDER, which is the whole claim — asserted
     as the identity of every row and never as a count, because the failure mode here is a
     list of the same length in a different order. */
  await expect(labels).toHaveCount(6)
  const after = await copyOrder(page)
  expect(after).not.toEqual(before)

  /* Box 2's pair has taken the lead. Box 7 is down to two live copies, which TIES box 2's
     section 2, and a tie falls to the server's own order — so the two box 2 copies come first
     and the sold one sits with the section it is no longer counted in. */
  expect(after).toEqual([
    'Box 2, Section 2, Card 1',
    'Box 2, Section 2, Card 2',
    'Was at Box 7, Section 1, Card 38',
    'Box 7, Section 1, Card 39',
    'Box 7, Section 1, Card 40',
    'Box 2, Section 1, Card 1',
  ])
})

/* ------------------------------------------------------------------ a write that fails still re-reads (item 123, D73)
 *
 * EVERY WRITE ON `#/inventory` RE-READS AFTER IT SETTLES, whatever the outcome. A 5xx may still have committed (the server
 * can fail after it writes), and a refusal still says the screen was behind, so the screen cannot know the copy is
 * unchanged without reading it again. These cases fail the answer to one write on each surface: a sale from the copies
 * list, a sale that committed under a search (where the order must hold still, D313 and D181), a refused sale (where
 * focus must hold too: it stays on the pressed button while that stands, and lands on the row once it is gone), a box claim from Manage box, and an undo from a card's own menu.
 * Each case asserts the write reached the wire, then the read. */

/** THE RE-READ THIS SCREEN MEANS: the walk's own box, `GET /inventory/<n>` (D192). The copies list's `GET /search` is NOT
 *  counted, because the list re-runs its search on other state changes too, so a count of it passes with no re-read. */
const isBoxRead = (path: string) => /^\/inventory\/\d+$/.test(path)

/** The answer a server gives when it fails after it may have written: a 5xx in the shape every stub here answers with. */
const didNotAnswer = () => ({
  status: 503,
  body: { error: { code: 'store_unavailable', message: 'The store did not answer. Try again.' } },
})

/** A refusal that leaves the copy as it was: the store is busy with another write, so nothing on the row has changed. */
const busyRefusal = () => ({
  status: 423,
  body: { error: { code: 'store_busy', message: 'The store was busy with another write. Nothing was sold.' } },
})

/** THE STORE WHERE CARD 2/1 IS HELD: its drawn name is the camera's, not the listing's (`identity_source: 'read'`). That is
 *  the one state the listing's own confirm press is offered for (identity-follows-sku §8.1), so only a case that presses it
 *  needs this store. */
function heldStore(): Store {
  const cards: Cards = {
    ...CARDS,
    '2/1': { ...CARDS['2/1'], identity_source: 'read' } as Cards[string],
  }
  return { cards, search: (query) => searchAnswer(query, cards) }
}

/** The candidates `GET /review/2/1/catalog` answers with: one row, the listing the correction below chooses. */
const ADAPTATRON_LOOKUP = () => ({
  box: 2,
  index: 1,
  game: 'riftbound',
  query: '',
  rows: [{ sku: '8925897', name: 'Adaptatron', set: 'Origins', number: '056/298', condition: 'Near Mint', market: '0.12' }],
  found: 1,
  truncated: false,
})

/** THE SHARED STEP. The write reaches the server first, then a store read is sent after it. Two polls, so a red names which
 *  half did not happen: a write that never arrived is not the same failure as a write with no re-read after it. */
async function expectReadAfter(wire: Wire[], isWrite: (entry: Wire) => boolean, what: string): Promise<void> {
  await expect
    .poll(() => wire.findIndex(isWrite), { message: `${what}: the write reaches the server` })
    .toBeGreaterThan(-1)
  await expect
    .poll(() => storeReadsAfter(wire, wire.findIndex(isWrite), isBoxRead), {
      message: `${what}: no box read reached the server after the write`,
    })
    .toBeGreaterThan(0)
}

/** THE WORDS AFTER A WRITE THAT MAY HAVE COMMITTED, shared by the sale, retire and move cases: the toast's title, exactly, and its
 *  body, which names the card and its place and the one control still on the copy to press again. The server's own "Try again"
 *  and raw text never show (D196). The body's name is the card's own name, so it is matched as any text ahead of the place. */
async function expectUnconfirmedToast(page: Page, title: string, body: RegExp): Promise<void> {
  const toast = page.locator('.bn-toast-refusal')
  await expect(toast, 'the refusal reaches the person').toBeVisible()
  await expect(toast.locator('.bn-toast-title'), 'the title names what the store did not confirm, exactly').toHaveText(title)
  await expect(toast.locator('.bn-toast-body'), 'the body names the copy and the control to press again').toHaveText(body)
  await expect(toast, 'the toast carries no raw server text').not.toContainText('The store did not answer')
  await expect(toast, 'the toast does not say Try again').not.toContainText('Try again')
}

test('a Mark sold the server fails with a 5xx is followed by a store re-read', async ({ page }) => {
  /* THE SALE COMMITS AND THEN THE ANSWER FAILS. The store now holds a sold copy the screen has not read, which is what the
     re-read is for: `Inventory.tsx:doSell` reports a 5xx and never bumps the counter the walk re-reads on. */
  const { store, sell } = sellableStore()
  const wire = await open(
    page,
    BOXES,
    store,
    () => PRICING,
    movesOnSale(
      (undo, key) => {
        if (!undo) sell(key)
      },
      () => didNotAnswer(),
    ),
  )

  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expectReadAfter(wire, (entry) => entry.path.endsWith('/sold'), 'the 5xx sale')
})

/** A FULL DISK AND A DAMAGED STORE (`BOX_READ_FAULTS`), as a write's answer. A second press cures neither. */
const DISK_FULL = BOX_READ_FAULTS[1]!
const STORE_DAMAGED = BOX_READ_FAULTS[2]!
type Fault = { status: number; code: string; message: string }
const fails = (fault: Fault) => () => ({ status: fault.status, body: { error: { code: fault.code, message: fault.message } } })

/** The body that names a cause: the card and its place (a pattern), that the write may have saved, and the server's sentence. */
function causeNamed(whose: string, fault: Fault): RegExp {
  return new RegExp(`^${whose}\\. The change may or may not be saved\\. ${fault.message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
}

const SALE_TODAY =
  /^.+, Box 2, Section 1, Card 1\. If the \$ button is still on its row, press it again\. If the sale went through, the second press says so\.$/

for (const failed of [
  { how: 'the store does not answer (503)', answer: didNotAnswer, body: SALE_TODAY },
  {
    how: 'the server breaks on (500)',
    answer: fails({ status: 500, code: 'server_error', message: 'Something went wrong inside the server. Try again, and if it repeats, restart the app on the Mac.' }),
    body: SALE_TODAY,
  },
  { how: 'gets no reply', answer: null, body: SALE_TODAY },
  { how: 'a full disk fails', answer: fails(DISK_FULL), body: causeNamed('.+, Box 2, Section 1, Card 1', DISK_FULL) },
  { how: 'a damaged store fails', answer: fails(STORE_DAMAGED), body: causeNamed('.+, Box 2, Section 1, Card 1', STORE_DAMAGED) },
]) {
  test(`a Mark sold ${failed.how} says the sale is unconfirmed, with no Try again and no raw server text`, async ({ page }) => {
    /* THE WORDS AFTER A SALE THAT MAY HAVE COMMITTED. `Inventory.tsx`'s `report` shows the server's own sentence, and that
       sentence is the store's ("Try again"), not the one this screen owes the person (D196). The screen says the sale is not
       confirmed and tells the person what to press next, except where a press cures nothing: then it names the cause. */
    const { store, sell } = sellableStore()
    await open(
      page,
      BOXES,
      store,
      () => PRICING,
      movesOnSale(
        (undo, key) => {
          if (!undo) sell(key)
        },
        failed.answer ?? didNotAnswer,
      ),
    )
    if (failed.answer === null) await page.route(/\/inventory\/\d+\/\d+\/sold$/, (route) => route.abort('failed'))

    await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
    await expectUnconfirmedToast(page, 'The store did not confirm the sale', failed.body)
  })
}

test('after a Mark sold on a full disk, the notice of the failed re-read offers Try Again', async ({ page }) => {
  const { store } = sellableStore()
  await open(page, BOXES, store, () => PRICING, movesOnSale(() => {}, fails(DISK_FULL)))
  await page.route(/\/inventory\/\d+(\?.*)?$/, (route) => {
    const { status, body } = fails(DISK_FULL)()
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })

  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  const notice = page.locator('.browse > .bn-notice', { hasText: DISK_FULL.message })
  await expect(notice, 'the failed re-read draws no notice').toBeVisible()
  await expect(notice.getByRole('button', { name: 'Try Again', exact: true })).toBeVisible()
})

test('a 5xx sale that committed keeps its row in place under a search', async ({ page }) => {
  /* D313 and D181: an order taken under a search is held once taken. A sale that committed and then failed must not re-rank
     the list when the re-read lands. The sold row stays where it was, struck, and every other row keeps its place.
     `hideSold` is on, so without the hold the row folds away and every row under it comes up one. */
  const { store, depart } = stackedStore()
  const wire = await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => {
    if (!undo) depart('7/38')
  }, () => didNotAnswer()), {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  const before = await searchStacked(page)

  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expectReadAfter(wire, (entry) => entry.path.endsWith('/sold'), 'the 5xx sale under a search')

  /* The read has landed, so the departed label is on the row. The row keeps the place it had, and every other row keeps its own. */
  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 7, Section 1, Card 38"]'),
    'the committed sale is drawn once the read lands',
  ).toHaveCount(1)
  await expect(page.locator('.card-locations-row.is-gone'), 'the sold row is still drawn, held in place').toHaveCount(1)
  const after = await copyOrder(page)
  expect(after, 'the copies keep their order under the search').toHaveLength(6)
  expect(after[0], 'the sold row is still first').toBe('Was at Box 7, Section 1, Card 38')
  expect(after.slice(1), 'every other row is the row it was').toEqual(before.slice(1))
})

/** A SALE THE SERVER REFUSES FOR A REASON OTHER THAN `already_sold`: the copy is retired, so it left without a sale. The
 *  refusal is the same kind of answer as a 5xx for this screen's purposes: the screen was behind (D73), and it says so. */
const retiredRefusal = () => ({
  status: 409,
  body: { error: { code: 'card_retired', message: 'Box 2, card 1 is retired, so it left the inventory without a sale.' } },
})

test('a refused Mark sold is followed by a store re-read', async ({ page }) => {
  const wire = await open(page, BOXES, STORE, () => PRICING, () => retiredRefusal())

  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast', { hasText: 'retired' }), 'the refusal reaches the person').toBeVisible()
  await expectReadAfter(wire, (entry) => entry.path.endsWith('/sold'), 'the refused sale')
})

test('a refused Mark sold that retires the copy leaves focus on its row, never on the body', async ({ page }) => {
  /* THE RETIRED-REFUSAL FOCUS RULE. A real `card_retired` leaves the copy retired, which draws no Mark sold, so the press that held
     focus is gone and nothing on the row takes it back. The row takes focus (`landStrandedFocus`), never the body. The store
     answers the re-read as the server would: the copy is retired in it, not still on sale. */
  const { store, retire } = sellableStore()
  await open(page, BOXES, store, () => PRICING, () => {
    retire('2/1')
    return retiredRefusal()
  })
  const row = copyRow(page, CARD_1)

  await row.getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.bn-toast', { hasText: 'retired' }), 'the refusal reaches the person').toBeVisible()
  await expect(row.getByRole('button', { name: /^(Mark Sold|Undo)/ }), 'no Mark sold or Undo returns to the row').toHaveCount(0)
  await expect(row, 'focus lands on the row itself after the refused retirement').toBeFocused()
  await expect(page.locator('body'), 'focus is not left on the page body').not.toBeFocused()
})

test('a refused Mark sold that leaves the copy unsold keeps focus on its own button, never on the body', async ({ page }) => {
  /* THE KEPT-BUTTON FOCUS RULE, for a refusal that leaves the copy for sale. The store still draws the copy unsold, so the pressed
     button stands and keeps focus. The row takes focus only once the button is gone, so this case holds that line. */
  await open(page, BOXES, STORE, () => PRICING, () => busyRefusal())
  const markSold = copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ })

  await markSold.click()
  await expect(page.locator('.bn-toast', { hasText: 'busy' }), 'the refusal reaches the person').toBeVisible()
  await expect(markSold, 'focus stays on the pressed Mark sold while it stands').toBeFocused()
  await expect(page.locator('body'), 'focus is not left on the page body').not.toBeFocused()
})

test('a box claim the server fails with a 5xx is followed by a store re-read', async ({ page }) => {
  /* THE MANAGE BOX SHEET'S OWN WRITE, the most used one in the sheet. `useSheetWrite` reads again only after a write that
     landed, so a 5xx leaves the box's cards as they were. */
  const wire = await open(page, BOXES, STORE, () => PRICING, SALE, { boxClaims: () => didNotAnswer() })
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.boxops-claim-row', { hasText: 'SET HINT' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: /set hint/i }).fill('SV09')
  await page.getByRole('button', { name: /^Apply to/ }).click()

  await expectReadAfter(wire, (entry) => entry.method === 'PUT', 'the 5xx box claim')
})

test('an undo the server fails with a 5xx from the card\'s own menu is followed by a store re-read', async ({ page }) => {
  /* THE CARD'S OWN MENU, the undo the walk offers on a sold copy. `CardOps` reads again only after an undo that landed, so a
     5xx leaves the walk drawing a sold copy as sold. */
  const wire = await open(page, BOXES, STORE, () => PRICING, (box, index, undo) =>
    undo ? didNotAnswer() : SALE(box, index, undo),
  )
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await page.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Bring this card back' }).click()

  await expectReadAfter(wire, (entry) => entry.path === '/inventory/2/4/sold', 'the 5xx undo')
})

test('a listing correction the server fails with a 5xx is followed by a box re-read', async ({ page }) => {
  /* THE CORRECTION, the card's own press with the most behind it (D252). `CardHero.tsx`'s `choose` answers a 5xx with a
     refusal toast and never reads the box again, so a correction that committed stays off the walk until the next visit. */
  const wire = await open(page, BOXES, STORE, () => PRICING, SALE, {
    correct: () => didNotAnswer(),
    catalog: ADAPTATRON_LOOKUP,
  })
  await openDetails(page)
  const wrongCard = page.getByRole('button', { name: /^wrong card\?$/i })
  await expect(wrongCard, 'the listing button is not offered as Wrong card?').toBeVisible()
  await wrongCard.click()
  await page.getByRole('button', { name: /Adaptatron/ }).click()

  await expectReadAfter(wire, (entry) => entry.path === '/inventory/2/1/correct', 'the 5xx correction')
})

test('a listing confirmation the server fails with a 5xx is followed by a box re-read', async ({ page }) => {
  /* THE LISTING'S OWN CONFIRMATION, the press a held card offers (identity-follows-sku §8.1). `CardHero.tsx`'s `runConfirm`
     answers a 5xx with a refusal toast and never reads the box again. */
  const wire = await open(page, BOXES, heldStore(), () => PRICING, SALE, { confirm: () => didNotAnswer() })
  await openDetails(page)
  await page.getByRole('button', { name: 'The listing is right' }).click()

  await expectReadAfter(wire, (entry) => entry.path === '/inventory/2/1/confirm', 'the 5xx confirmation')
})

test('a listing confirmation the server refuses as already confirmed is followed by a box re-read', async ({ page }) => {
  /* A REFUSAL SAYS THE SCREEN WAS BEHIND (D73), as a 5xx does: another device confirmed first, and this screen still draws
     the held name. The refusal wrote nothing, but the read still runs. */
  const wire = await open(page, BOXES, heldStore(), () => PRICING, SALE, {
    confirm: () => ({
      status: 409,
      body: { error: { code: 'already_confirmed', message: 'Box 2, card 1 is already confirmed.' } },
    }),
  })
  await openDetails(page)
  await page.getByRole('button', { name: 'The listing is right' }).click()
  await expect(page.locator('.bn-toast-refusal', { hasText: 'The listing was not confirmed' }), 'the refusal reaches the person').toBeVisible()

  await expectReadAfter(wire, (entry) => entry.path === '/inventory/2/1/confirm', 'the refused confirmation')
})

/** THE STACKED SEARCH the stacked cases below start from: box 2 under `Thievul`, six copies, in the order D181 takes once.
 *  Returns that order only once the walk has LANDED on box 7 (D132), so a case can hold the rest of it to what it was. The rail's
 *  answer moves the walk, the review banner above the rows leaves with it, and the rows shift about 80 px. A press that lands
 *  inside that shift goes down on one card's Move and comes up on the next card's. The waits run in the order the walk moves:
 *  the rail, the banner, then the walk's own row. The banner has its own wait because the walk's row flips a few frames after
 *  the banner leaves, not in the same frame. */
async function searchStacked(page: Page, copies = 6): Promise<string[]> {
  await expandAll(page)
  await page.getByRole('searchbox').fill('Thievul')
  await expect(page.locator('.browse-boxcell[aria-current="true"]'), 'the walk is on box 7').toHaveAttribute('aria-label', /^ME01 spares/)
  await expect(page.locator('.browse-queued'), 'the review banner has left with the walk').toHaveCount(0)
  await expect(page.locator('.card-locations-row.is-current .card-locations-identity'), 'the walk stands on Card 38').toHaveAttribute(
    'aria-label',
    'Box 7, Section 1, Card 38',
  )
  const labels = page.locator('.card-locations-row .card-locations-identity')
  await expect(labels).toHaveCount(copies)
  await expect(labels.nth(0)).toHaveAttribute('aria-label', 'Box 7, Section 1, Card 38')
  return copyOrder(page)
}

/** A copy that left under a search, after a write whose answer was lost: its row is drawn once the read lands, held in place,
 *  and every other row keeps the place it had (D313, D181). `before` is the order taken before the write. `order` is the full
 *  order a write gives when the write is more than a departure (a move's arrival re-ranks the section it lands in); absent,
 *  every other row keeps its place. */
async function expectHeldUnderSearch(page: Page, before: string[], place: string, order?: string[]): Promise<void> {
  const left = `Was at ${place}`
  await expect(
    page.locator(`.card-locations-row .card-locations-identity[aria-label="${left}"]`),
    'the committed write is drawn once the read lands',
  ).toHaveCount(1)
  await expect(page.locator('.card-locations-row.is-gone'), 'the departed row is still drawn, held in place').toHaveCount(1)
  await expect
    .poll(() => copyOrder(page), { message: 'every copy keeps its place under the search' })
    .toEqual(order ?? [before[0], left, ...before.slice(2)])
}

/** THE RETIRE THE STACKED 5XX CASES START FROM: Box 7's copy is retired and the server fails after the commit. Returns the wire
 *  and the order the search took before the press. */
async function openStackedRetire(page: Page, failure = didNotAnswer): Promise<{ wire: Wire[]; before: string[] }> {
  const { store, retire } = stackedStore()
  const wire = await open(page, STACKED_BOXES, store, () => PRICING, SALE, {
    route: '/#/inventory?box=2',
    hideSold: true,
    retire: (box, index) => {
      retire(`${box}/${index}`)
      return failure()
    },
  })
  const before = await searchStacked(page)
  return { wire, before }
}

/** The press the stacked retire cases share: Box 7's copy, its Retire, and the reason the dialog asks for. */
async function pressStackedRetire(page: Page): Promise<void> {
  await copyRow(page, 'Box 7, Section 1, Card 39').getByRole('button', { name: 'Retire' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Damaged' }).click()
}

test('a retire the server fails with a 5xx after it committed keeps its row in place under a search', async ({ page }) => {
  /* D313 AND D181, as the sale case above: `doRetire` reports a 5xx through `afterWrite` and holds nothing, so the read that
     follows folds the retired copy out of the list and re-ranks every row under it. */
  const { wire, before } = await openStackedRetire(page)
  await pressStackedRetire(page)

  await expectReadAfter(wire, (entry) => entry.path.endsWith('/retire'), 'the 5xx retire under a search')
  await expectHeldUnderSearch(page, before, 'Box 7, Section 1, Card 39')
})

test('a retire the server fails with a 5xx says the retirement is unconfirmed, with no Try again and no raw server text', async ({ page }) => {
  /* THE SAME WORDS FOR A RETIRE. `doRetire` reports a 5xx through `reportWrite`, which names Retire, the control still on the
     copy, as the one to press again. */
  await openStackedRetire(page)
  await pressStackedRetire(page)

  await expectUnconfirmedToast(
    page,
    'The store did not confirm the retirement',
    /^.+, Box 7, Section 1, Card 39\. If the lidded box button is still on its row, press it again\. If the retirement went through, the second press says so\.$/,
  )
})

test('a retire a damaged store fails names the store, says it may have saved, and offers no second press', async ({ page }) => {
  await openStackedRetire(page, fails(STORE_DAMAGED))
  await pressStackedRetire(page)

  await expectUnconfirmedToast(page, 'The store did not confirm the retirement', causeNamed('.+, Box 7, Section 1, Card 39', STORE_DAMAGED))
})

/** THE MOCK'S ANSWER TO A SECOND MOVE OF A COMMITTED COPY, as `do_move_card` words its `card_moved` answer and names the card in
 *  `data.left`. The places are samples: the real ones are `pipeline/join.py`'s `said_place`. */
const MOVED_AGAIN_REFUSAL =
  'ME01 spares, Section 1, Card 39 was moved to ME01 commons, Section 1, Card 41. Use the card at ME01 commons, Section 1, Card 41 instead.'
/* The copy Box 7 holds at Card 39 names its cid, so the aim of each press has a value to check. */
const STACKED_39_CID = 'e7'.repeat(32)

/** THE MOVE THE STACKED 5XX CASES START FROM: a copy leaves Box 7 for Box 2, and the server fails after the commit. Returns the
 *  wire and the order the search took before the press. */
async function openStackedMove(page: Page, failure = didNotAnswer): Promise<{ wire: Wire[]; before: string[] }> {
  const { store, moveOut } = stackedStore()
  const copy39 = store.cards['7/39']
  if (copy39 !== undefined) store.cards['7/39'] = { ...copy39, cid: STACKED_39_CID }
  /* A COMMITTED MOVE LEAVES A TOMBSTONE AT ITS SOURCE (`moveCard`'s own doc: `undoMove` is aimed at it) AND THE COPY AT ITS
     NEW PLACE. The copy's new place is what re-ranks the search, so a case that did not add it could not go red. */
  /* THE TARGET BOX NAMES A SECTION AND A LAYOUT TOKEN, or its Move never enables (D300, `Inventory.tsx`'s target sections
     read `div` and the box's `layout_token`). Box 2 gets both here and nowhere else, so the stacked boxes stay as the other
     cases read them. */
  const boxes = {
    boxes: STACKED_BOXES.boxes.map((box) =>
      box.box === 2
        ? { ...box, layout_token: 'tok-2-a', sections_detail: [{ section: 1, start: 1, end: 3, count: 3, div: '1', name: null }] }
        : box,
    ),
  }
  /* ONLY THE FIRST PRESS COMMITS. The dialog's Move after a 5xx is the second press, aimed at the copy's own capture_id: the committed
     move left a tombstone there, which `do_move_card` answers as moved. */
  let presses = 0
  const wire = await open(page, boxes, store, () => PRICING, SALE, {
    route: '/#/inventory?box=2',
    hideSold: true,
    move: (box, index) => {
      presses += 1
      if (presses > 1) {
        const left = { how: 'moved', box: 2, index: 41, cid: STACKED_39_CID, name: 'Thievul' }
        return { status: 409, body: { error: { code: 'card_moved', message: MOVED_AGAIN_REFUSAL, data: { left } } } }
      }
      moveOut(`${box}/${index}`)
      const tombstone = store.cards[`${box}/${index}`]
      if (tombstone !== undefined) tombstone.capture_id = null
      store.cards['2/41'] = card({
        index: 41, at: 41, state: 'identified', name: 'Thievul', sku: '8937370',
        section: 1, sectionStart: 1, sectionEnd: 60, box: 2, boxName: 'ME01 commons', boxTotal: 60, cid: STACKED_39_CID,
      })
      return failure()
    },
  })
  const before = await searchStacked(page)
  return { wire, before }
}

/** The press the stacked move cases share: Box 7's copy, its Move, then the dialog's Box, section and Move. */
async function pressStackedMove(page: Page): Promise<void> {
  await copyRow(page, 'Box 7, Section 1, Card 39').getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  /* The press that lands in the row shift comes up on the next card's Move: no click fires and no dialog opens. Said here, not
     left to the `.bn-pick` timeout, which names the wrong step. */
  await expect(dialog, 'the Move press opened its dialog').toBeVisible()
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 commons' }).click()
  await dialog.locator('.bn-section-pick-item').click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
}

test('a move the server fails with a 5xx after it committed keeps its row in place under a search', async ({ page }) => {
  /* THE THIRD WAY A COPY LEAVES (D83), under the same rule. `doMove` reports a 5xx through `afterWrite` and holds the departed
     row first, as a successful move does, so the read that follows draws it in place. The arrival re-ranks the search the way
     a successful move's does (the last assertion). */
  const { wire, before } = await openStackedMove(page)
  await pressStackedMove(page)

  await expectReadAfter(wire, (entry) => entry.path.endsWith('/move'), 'the 5xx move under a search')
  const arrived = 'Box 2, Section 1, Card 41'
  /* THE ORDER A SUCCESSFUL MOVE GIVES under this same search: the departed row holds, `Box 2, Section 1, Card 1` rises above
     Section 2's two rows, and the arrival lands last. */
  await expectHeldUnderSearch(page, before, 'Box 7, Section 1, Card 39', [
    'Box 7, Section 1, Card 38',
    'Was at Box 7, Section 1, Card 39',
    'Box 7, Section 1, Card 40',
    'Box 2, Section 1, Card 1',
    'Box 2, Section 2, Card 1',
    'Box 2, Section 2, Card 2',
    arrived,
  ])
  /* THE BOX RAIL, the other reader of the hold. The copies list draws the departed row by its place whatever the hold says:
     a committed move leaves a `moved` tombstone, which `isSold` does not read. The rail weighs the departure through
     `copyDeparted`, and only while the hold still names the copy. The search reaches two boxes, Box 2 and Box 7 (the scope,
     which no hold changes). Held, Box 7's section keeps all three of its copies in the count, so the rail leads with Box 7.
     Not held, Box 7 drops to two, ties Box 2 at two, and the tie falls to the natural name, so Box 2 leads.
     The rail re-asks its own search after a move, so its counts are the post-move counts. */
  await expect(page.locator('.browse-boxcell:enabled'), 'the search reaches two boxes, Box 2 and Box 7').toHaveCount(2)
  await expect(
    page.locator('.browse-boxcell').first(),
    'the rail leads with the box whose departed copy the hold still counts',
  ).toHaveAttribute('aria-label', /^ME01 spares/)
})

test('a move the server fails with a 5xx says the move is unconfirmed, with no Try again and no raw server text', async ({ page }) => {
  /* THE SAME WORDS FOR A MOVE. `doMove` reports a 5xx through `reportWrite`, which names Move, the row's control still on the
     copy, as the one to press again. */
  await openStackedMove(page)
  await pressStackedMove(page)

  await expectUnconfirmedToast(
    page,
    'The store did not confirm the move',
    /^.+, Box 7, Section 1, Card 39\. If the Move dialog is still open, press Move again\. If the move already went through, that press is refused and the card stays where it moved\.$/,
  )
})

test('a move the full disk fails names the disk, says it may have saved, and offers no second press', async ({ page }) => {
  await openStackedMove(page, fails(DISK_FULL))
  await pressStackedMove(page)

  await expectUnconfirmedToast(page, 'The store did not confirm the move', causeNamed('.+, Box 7, Section 1, Card 39', DISK_FULL))
})


test('a move the server fails with a 5xx, pressed again in the dialog, says the card moved and leads to it', async ({ page }) => {
  /* THE DIALOG STAYS OPEN AFTER A 5XX, so its own Move is the second press. That press goes out with the copy's own cid, and the
     server answers that the card moved and where it stands. */
  const { wire } = await openStackedMove(page)
  await pressStackedMove(page)
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await expect(dialog, 'the dialog stays open after a 5xx').toBeVisible()
  const move = dialog.getByRole('button', { name: 'Move', exact: true })
  await expect(move, 'Move is still enabled for the second press').toBeEnabled()
  await move.click()

  const told = standingToasts(page).filter({ has: page.getByRole('button', { name: 'Show Card' }) })
  await expect(told, 'nothing says the card moved, with a way to it').toContainText(/\bmoved\b/i)
  await expect(page.getByText(/different card|find it again/i), 'the screen says another card stands there').toHaveCount(0)
  await expect(dialog, 'the dialog stays open over a card that has moved').toHaveCount(0)
  await told.getByRole('button', { name: 'Show Card' }).click()
  await expect(currentIdentity(page), 'Show Card did not land on the card').toHaveAttribute('aria-label', 'Box 2, Section 1, Card 41')
  const moves = wire.filter((entry) => entry.path.endsWith('/move'))
  expect(moves, 'the first press and the second both reach the move route').toHaveLength(2)
  expect(moves[1], 'the second press is aimed at the copy, with the cid the first one sent').toMatchObject({
    path: '/inventory/7/39/move',
    body: { cid: STACKED_39_CID },
  })
  expect(moves[0]?.body, 'the first press names the same cid').toMatchObject({ cid: STACKED_39_CID })
})

test('the receipt has no clock (UN-5): a sale still offers Undo a faked minute later, and a newer sale keeps its own row too', async ({ page }) => {
  /* D28 AND D57 ARE AMENDED, 2026-09-25 (`docs/specs/undo.md` §11.1): rank replaces the
     clock. `UNDO_WINDOW_MS` still times the TOAST's own fade; it no longer prunes `receipts`,
     so the row's `Undo` and `U` reach the newest sale or retirement for as long as it stays
     the newest — never for a counted twenty seconds. This is that ruling's own case, where the
     prior draft asserted the opposite: that the receipt "ran out" and only the freeze (D132)
     held the row. Measured: `stays` still keeps a row for the freeze too, but that is no longer
     the ONLY thing holding this one.

     THE CLOCK IS FAKED AND ONLY ADVANCED (D136), for the reason `brand.spec.ts` records at
     length: a real sleep buys nothing a jump does not. Installed before the first navigation. */
  await page.clock.install()
  const { store, depart } = stackedStore()
  /* A SALE STUB THAT DEPARTS WHICHEVER CARD WAS PRESSED, not one fixed key — the Opus review
     round's own finding (#12): the prior draft only ever sold 7/38, so it could not prove a
     second, NEWER sale takes the row's Undo away from the first. */
  const saleStub: SaleStub = (box, index, undo) => {
    if (!undo) depart(`${box}/${index}`)
    return SALE(box, index, undo)
  }
  await open(page, STACKED_BOXES, store, () => PRICING, saleStub, {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  const before = await searchStacked(page)
  const labels = page.locator('.card-locations-row .card-locations-identity')

  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 7, Section 1, Card 38"]'),
  ).toHaveCount(1)

  /* PAST THE OLD WINDOW, WHICH IS NO LONGER A DEADLINE. `UNDO_WINDOW_MS` (20s) once pruned
     `receipts` here; a minute is well past it, and the row's own Undo is still there — the
     opposite of what a clock-gated receipt would show. */
  await page.clock.runFor(60_000)
  await expect(page.locator('.inventory-receipt')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^Undo sale:/ })).toHaveCount(1)

  /* STILL SIX ROWS, STILL IN THE SAME ORDER, AND THE SOLD ONE STILL AT THE TOP — the freeze
     (D132) holds the row's place either way; what changed is that its Undo did not leave with
     a clock that no longer exists. */
  await expect(labels).toHaveCount(6)
  expect(await copyOrder(page)).toEqual(['Was at Box 7, Section 1, Card 38', ...before.slice(1)])
  /* And the control is still offering the re-rank, because nothing has taken a new order. */
  await expect(page.locator('.browse-hero-rerank')).toHaveAttribute('aria-label', /Order is 1 copy stale/)

  /* NOW A NEWER SALE (the delta review round's own item 6, reversing finding #12): the
     owner's ruling is that undo lasts "until it's built on", on every sold row, the same
     way Fulfillment's "Pulled today" list already keeps every sale of a session undoable.
     Card 39 is sold second. */
  await copyRow(page, 'Box 7, Section 1, Card 39').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.getByRole('button', { name: 'Undo sale: Box 7, Section 1, Card 39' })).toHaveCount(1)
  /* Card 38's own Undo STAYS — it is not built on by anything, so it is still reversible even
     though it is no longer the newest sale. */
  await expect(page.getByRole('button', { name: 'Undo sale: Box 7, Section 1, Card 38' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^Undo sale:/ })).toHaveCount(2)

  /* `U` AND THE TOAST STILL REACH ONLY THE NEWEST (39), never 38 — "newest-only" survives
     for the one fast path, even though both rows now draw their own control. */
  await page.keyboard.press('u')
  await expect(page.getByRole('button', { name: 'Undo sale: Box 7, Section 1, Card 39' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Undo sale: Box 7, Section 1, Card 38' })).toHaveCount(1)
})

test('a retirement holds its row too, and it is the freeze alone that does it', async ({ page }) => {
  /* THE DOOR THAT HAS NO OPTIMISM BEHIND IT (D26). `Inventory.tsx` hands the copies list
     `soldKeys` and deliberately not `retiredKeys`, so a retired copy is drawn as departed off
     the WIRE and nothing local is holding its row — which makes this the case where the freeze
     is the only thing keeping the list still. Measured: with the freeze deleted from `stays`,
     the sale cases stay green (a sale's own `soldKeys` answers them) and this one goes red. */
  const cards = stackedThievul()
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, STACKED_BOXES, store, () => PRICING, SALE, {
    route: '/#/inventory?box=2',
    hideSold: true,
  })

  /* `open` stubs the sale and not the retirement, so this case brings its own — registered
     after it, which is the one Playwright consults first. The store moves when the POST
     arrives, for the reason `movesOnSale` spends its docstring on. */
  await page.route(/\/inventory\/\d+\/\d+\/retire$/, async (route) => {
    const held = cards['7/39']
    if (held !== undefined) {
      const place = held.place
      cards['7/39'] = {
        ...held,
        state: 'retired',
        label: place.label,
        place: { ...place, slot: null, card: null, fraction: null },
      }
      delete (cards['7/39'] as { card?: number }).card
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        position: '7/39', box: 7, index: 39, undone: false,
        state: 'retired', previous_state: 'identified', restores_to: 'identified',
        reason: 'damaged', listing: null, card: null,
      }),
    })
  })

  const before = await searchStacked(page)
  const labels = page.locator('.card-locations-row .card-locations-identity')
  const walkBefore = await walkOrder(page)

  /* A MID-LIST ROW, AND NOT THE ONE THE WALK IS STANDING ON — which is the difference between
     a case that exercises the freeze and one that does not. `stays` keeps a row for three
     reasons and the walk's own row is answered by the FIRST of them, so retiring card 38 (where
     the walk lands) is kept whatever the freeze does. Card 39 is neither current nor optimistic.
     Measured: with the freeze deleted from `stays`, retiring 38 leaves the suite green and
     retiring 39 turns it red. */
  await copyRow(page, 'Box 7, Section 1, Card 39').getByRole('button', { name: 'Retire' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Damaged' }).click()

  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 7, Section 1, Card 39"]'),
  ).toHaveCount(1)
  await expect(labels).toHaveCount(6)
  expect(await copyOrder(page)).toEqual([before[0], 'Was at Box 7, Section 1, Card 39', ...before.slice(2)])
  /* AND THE WALK, which folds departed rows away under `Hide sold` and is held by the same set. */
  expect(walkBefore).toEqual(['#38', '#39', '#40'])
  expect(await walkOrder(page)).toEqual(['#38', '#39', '#40'])
  /* One sentence for both doors: a retirement is a copy leaving, and the order is stale by it. */
  await expect(page.locator('.browse-hero-rerank')).toHaveAttribute('aria-label', /Order is 1 copy stale/)
})

test('a new search takes a new order, so the staleness never carries across answers', async ({ page }) => {
  const cards: Cards = { ...stackedThievul(), '2/4': card({ index: 4, at: 4, state: 'identified', name: 'Eiscue', sku: '8937371', section: 1, sectionStart: 1, sectionEnd: 3 }) }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  const depart = (key: string) => {
    const held = cards[key]
    if (held === undefined) return
    const place = held.place
    cards[key] = { ...held, state: 'sold', label: place.label, place: { ...place, slot: null, card: null, fraction: null } }
    delete (cards[key] as { card?: number }).card
  }
  await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) depart('7/38') }), {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  await searchStacked(page)
  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.browse-hero-rerank')).toBeVisible()
  /* The re-read, waited for by the one string only it can produce — the chip lands off the
     sale's own response and says nothing about whether the store has answered yet. */
  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 7, Section 1, Card 38"]'),
  ).toHaveCount(1)

  /* A QUERY NOBODY HAS WORKED DOWN YET HAS NOTHING TO HOLD STILL.

     THE NEW QUERY REACHES THE SAME SKU, WHICH IS WHAT MAKES THIS OBSERVABLE AT ALL. The chip
     counts the copies THIS LIST draws, so searching a different card empties it whether or not
     the freeze was released — the case passed against a build that never released it, because
     an Eiscue list holds no Thievul. `8937370` is the same group under a different string, so
     the frozen copy is still on screen and the only thing that can take the chip down is the
     release. */
  /* THE WATCHER GOES UP BEFORE THE QUESTION IS ASKED (D313, amended). Every
     assertion below retries on Playwright's own interval, so all of them can settle AFTER a
     blank has happened and healed — which is how this screen shipped a copies list that
     emptied under the hand for weeks. This samples every animation frame from here until the
     order has been read, and the read at the end is of what HELD, not of what is there now. */
  await installCopiesWatch(page)
  await page.getByRole('searchbox').fill('8937370')
  /* Waited for the NEW order's own first row, not for a count: six rows is true before the
     answer lands and after it, so a count gates nothing. */
  await expect(page.locator('.card-locations-row .card-locations-identity').nth(0)).toHaveAttribute(
    'aria-label',
    'Box 2, Section 2, Card 1',
  )
  await expect(page.locator('.card-locations-row .card-locations-identity')).toHaveCount(6)
  await expect(page.locator('.browse-hero-rerank')).toHaveCount(0)
  /* And the order is the one a fresh answer computes: box 7 is down to two live copies, which
     ties box 2 section 2, so box 2's pair leads — the reshuffle that the freeze was holding off
     and that a new search is entitled to make. */
  expect(await copyOrder(page)).toEqual([
    'Box 2, Section 2, Card 1',
    'Box 2, Section 2, Card 2',
    'Was at Box 7, Section 1, Card 38',
    'Box 7, Section 1, Card 39',
    'Box 7, Section 1, Card 40',
    'Box 2, Section 1, Card 1',
  ])
  await expectCopiesHeld(page)
})

/* SHELVED 2026-09-19, ON THE OWNER'S EXPLICIT WORD. THIS IS A STANDING STATE THE OWNER
   CHOSE, NOT AN ACCIDENT LEFT ON. THE OWNER WILL REVISIT IT, NO DATE SET.
   THE OWNER'S OWN WORDS: "Turn the guard off for now on the repo. I give you explicit
   authority."
   THE DEFECT IT WAS CATCHING, IN ONE SENTENCE: during a deliberately delayed box fetch, on a
   search-driven re-rank from box 7 to box 2, the copies panel stayed on screen but its rows
   blanked to skeleton placeholders for 14 consecutive animation frames (about 230ms) before
   recovering, so the final page reads clean and only frame sampling can see the flash.
   THE MEASUREMENT: this test and its sibling below (`a press to another drawer dims…`) failed
   6 of the last 10 completed runs on main, always the same shard, always these two tests. It
   predates the most recent merge. Full record: DEBT30.
   WHAT MUST BE TRUE TO TURN IT BACK ON: `docs/debts/030-…md` names the condition. Do not
   delete this test and do not loosen `expectCopiesHeld`'s assertion or widen a timeout to make
   it pass — either hides the finding instead of shelving it. */
test.skip(
  'the copies list holds while a new answer moves the walk to another drawer',
  {
    annotation: {
      type: 'skip',
      description:
        'Shelved 2026-09-19 on the owner\'s explicit authority. Standing state, not temporary. ' +
        'Defect: the copies panel stayed on screen but its rows blanked to skeleton for 14 ' +
        'consecutive frames (about 230ms) during a delayed re-rank across drawers. Failed 6 of ' +
        '10 recent runs on main. See DEBT30 for the measurements and the condition to turn ' +
        'this back on.',
    },
  },
  async ({ page }) => {
  /* D313's FOURTH FLOOR OVER THE SLOWEST MOMENT THIS SCREEN HAS, AND THE ORDERING IS FORCED
     RATHER THAN HOPED FOR.
     The case above asserts the same continuity on whatever ordering the machine happens to
     produce, which on a fast rig is the easy one. This one makes the hard ordering certain:
     every `GET /inventory/<box>` answers 400ms late, so when a fresh answer re-ranks the
     drawers and the walk moves from box 7 to box 2, box 2's own cards are still in flight.
     For the length of that flight `BoxBrowse`'s `visible` — one drawer's rows, narrowed to
     the shelf — holds nothing at all for the shelf the walk is now on.
     WHAT THAT USED TO DO, measured on the rig at this delay: the walk's row was not in
     `visible`, so `selectedRow` read null, `Inventory.tsx` drew no `detail`, and the copies
     column was destroyed and built again 679ms later as a skeleton — six rows to none and
     back with no press, which is the report the owner made ("for I don't know how many
     weeks"). A second tear-down rode on `.browse-card`'s `key`, which rebuilt the same column
     on every change of selection.
     400ms IS A DELAY AND NOT AN ASSERTION. It cannot make a passing build fail: what it does
     is hold open a window the product must survive, and a product that survives it survives a
     window of any length. The runner reaches the same window through CPU contention at two
     workers, three runs in twenty. */
  const cards: Cards = stackedThievul()
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  const depart = (key: string) => {
    const held = cards[key]
    if (held === undefined) return
    const place = held.place
    cards[key] = { ...held, state: 'sold', label: place.label, place: { ...place, slot: null, card: null, fraction: null } }
    delete (cards[key] as { card?: number }).card
  }
  await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) depart('7/38') }), {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  /* Registered AFTER `open`, so it is matched first and hands the request on to `open`'s own
     stubs when the delay is over. `route.fallback()` rather than a fulfilment of its own:
     what is being changed here is WHEN the answer lands, never what is in it. */
  await page.route(/\/inventory\/\d+$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await new Promise((resolve) => setTimeout(resolve, 400)) // keep: stubbed answer held 400 ms on purpose, a latency fixture
    return route.fallback()
  })
  await expandAll(page)
  await page.getByRole('searchbox').fill('Thievul')
  await expect(page.locator('.card-locations-row .card-locations-identity').nth(0)).toHaveAttribute('aria-label', 'Box 7, Section 1, Card 38')
  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 7, Section 1, Card 38"]'),
  ).toHaveCount(1)

  await installCopiesWatch(page)
  /* The same SKU under a different string, so the answer is a new one and the drawer it leads
     with is not the drawer the walk is on. */
  await page.getByRole('searchbox').fill('8937370')
  await expect(page.locator('.card-locations-row .card-locations-identity').nth(0)).toHaveAttribute(
    'aria-label',
    'Box 2, Section 2, Card 1',
  )
  /* THE WALK ITSELF IS WAITED FOR, not just the copies list. Box 2's rows are the last thing
     to land, and the watch has to cover the whole flight rather than stop at the answer that
     started it — reading the verdict before the rows arrive is how a guard goes green over
     the exact window it was written for. */
  await expect(page.locator(`.browse-row`)).toHaveCount(3)
  await expect(page.locator('.card-locations-row .card-locations-identity')).toHaveCount(6)
  await expectCopiesHeld(page)
})
test.skip(
  'a press to another drawer dims its predecessor’s rows rather than drawing them as the new box’s, or drawing nothing',
  {
    annotation: {
      type: 'skip',
      description:
        'Shelved 2026-09-19 on the owner\'s explicit authority. Standing state, not temporary. ' +
        'Guards the same mechanism as its sibling above, through the shared helper ' +
        'expectCopiesHeld. Same defect, same measurement: 14 consecutive frames of blanked ' +
        'copies rows, 6 of 10 recent runs on main. See DEBT30.',
    },
  },
  async ({ page }) => {
  /* THE REGRESSION PR #404 SHIPPED, caught in review before it merged, and the OWNER'S
     RULING THAT FOLLOWED IT, 2026-09-19. The fix in the review holds the walk's row across a
     fresh SEARCH answer that re-ranks the drawers on its own — but the code it changed could
     not tell that case apart from a PRESS to a different drawer, and a manual press produces
     the identical shape: `shelf` changes, `rows` still answers for the box before it,
     `visible` reads empty for the length of the fetch. Its own fix fell straight to BLANK for
     a press: no row, no rows, no sentence, no spinner, for as long as ~1.5s on a slow store.

     PROVED LIVE (the review's own reproduction): box 2 to box 7, `/inventory/7` delayed
     1500ms. The box header said Box 7. The walk list said "Nothing in box 7 yet" — false,
     it holds three cards. The detail column still drew box 2's Thievul, with `CardOps` live
     against it. An operator acting on that panel would sell or retire box 2's card while
     believing they stood in box 7.

     THE OWNER'S WORD ON THE BLANK ITSELF: keep the previous drawer's rows on screen, DIMMED,
     until the new answer lands — in both the walk list and the copies column. Dimmed is not
     a smaller version of the a4f3594b claim: `aria-busy` and `pointer-events: none`
     (BoxBrowse.css) say the content is a TRANSITION, and block every click a press could
     land on a card that is no longer where the header says it is.

     THIS CASE FORCES THAT ORDERING RATHER THAN HOPING FOR IT: `/inventory/7` is delayed, and
     every assertion below runs in the window the delay holds open, before waiting on the
     answer. `shelfSource` (BoxBrowse.tsx, beside `shelfAnswered`) is what tells this press
     apart from D132's own re-rank — only a fresh search answer may hold the outgoing row as
     the LIVE answer; a press or a walk-to holds it DIMMED instead, through `held`/
     `heldSections`/`heldDetail`, same as before the D313 fix existed except never blank. */
  const cards: Cards = stackedThievul()
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  await open(page, STACKED_BOXES, store, () => PRICING, SALE, {
    route: '/#/inventory?box=2',
  })
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^Box 2/)
  await expect(page.locator('.browse-card')).toContainText('Thievul')
  const rowsBefore = await page.locator('.browse-row').count()
  /* THE LIST'S OWN HEIGHT, not its viewport top — box 7 carries a name box 2 does not
     (`stackedThievul` below: "ME01 spares"), so the HEADER above the list is a real
     content difference and the list's absolute position moves for a reason unrelated to
     this fix. Height is the fair measure: both boxes hold three rows, so a `.browse-list`
     that never collapsed reads the same height throughout, held or landed. */
  const listHeightBefore = await page.locator('.browse-list').first().evaluate((node) => node.getBoundingClientRect().height)

  /* Registered AFTER `open`, matched first, and narrowed to box 7 alone — box 2's own
     fetches (the initial load) are not slowed, only the box the press moves to. 800ms
     gives the one-shot snapshot below comfortable room over CI's own latency. */
  await page.route(/\/inventory\/7$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await new Promise((resolve) => setTimeout(resolve, 800)) // keep: stubbed answer held 800 ms on purpose, a latency fixture
    return route.fallback()
  })

  await page.locator('.browse-boxcell[aria-label^="Box 7"]').click()

  /* THE WINDOW: box 7's own rows have not landed. A RETRYING `expect(locator)` CANNOT SEE
     IT — every one of them polls until it is true (or times out) and would happily settle
     AFTER the 800ms delay clears and the false state has healed on its own, which is
     precisely how this shipped once already (D313's frame-watch note applies just as much
     here). This reads the whole subject in ONE synchronous in-page snapshot instead, taken
     right after the click and before anything awaits the network. */
  const snap = await page.evaluate(() => {
    const list = document.querySelector('.browse-list')
    const card = document.querySelector('.browse-card') as (HTMLElement & { inert: boolean }) | null
    /* REVIEW OF PR #407, FINDING 1 (HIGH): `pointer-events: none` blocks the mouse alone.
       Tab still reached CardOps' "Card actions" button and Enter opened its menu on
       `held.current` — box 2's card, live, under the Box 7 header — the a4f3594b
       regression again, by keyboard. `inert` (BoxBrowse.tsx) is meant to remove the whole
       dimmed section from the tab order AND refuse activation. Proved here by calling
       `.focus()` on the button directly: an `inert` subtree refuses that call by spec, so
       `document.activeElement` stays put and this reads false. A real Tab walk would prove
       the same fact more slowly and no more certainly — `inert` governs both paths by one
       mechanism. */
    const cardActionsBtn = card === null
      ? null
      : [...card.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Actions') ?? null
    const before = document.activeElement
    cardActionsBtn?.focus()
    const cardActionsFocused = cardActionsBtn !== null && document.activeElement === cardActionsBtn
    if (document.activeElement !== before && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    return {
      current: document.querySelector('.browse-boxcell[aria-current="true"]')?.getAttribute('aria-label') ?? null,
      /* `.browse-card` is now HELD DIMMED rather than absent — box 2's rows are still ITS
         own, drawn under the same aria-busy/opacity contract as the list below, never as a
         claim that they are box 7's. Both spellings of the false sentence must still be
         absent: dimmed is a transition, not a claim either. */
      cardCount: document.querySelectorAll('.browse-card').length,
      cardAriaBusy: card?.getAttribute('aria-busy') ?? null,
      cardOpacity: card === null ? null : Number.parseFloat(getComputedStyle(card).opacity),
      cardPointerEvents: card === null ? null : getComputedStyle(card).pointerEvents,
      cardInert: card === null ? null : card.inert,
      cardActionsPresent: cardActionsBtn !== null,
      cardActionsFocusable: cardActionsFocused,
      /* Box 2's own photograph is still drawn (held, dimmed) — it is what proves the
         panel is showing the PREVIOUS drawer's card rather than nothing, and the
         aria-busy/opacity pair above is what proves it is marked as stale rather than
         claimed as box 7's. */
      box2Photo: document.querySelectorAll('img[alt*="Box 2 ·"]').length,
      /* REVIEW OF PR #407, FINDING 2 (MEDIUM): `panelDetail` must still be the HELD
         `{detail}` — `Inventory.tsx`'s `CopiesPanel` — not the live one (which is `null`
         while `dimPanel`, drawing nothing) and not some invented stand-in. `.browse-under`
         is `{panelDetail}`'s own wrapper; `.card-locations-owner` is `CopiesPanel`'s own
         top-level class (CardLocations.tsx) and `.card-locations-row` is one row of real
         copy data, so both counts prove the copies column is drawing REAL, HELD content,
         not an empty div. */
      underOwnerCount: document.querySelectorAll('.browse-under .card-locations-owner').length,
      underRowCount: document.querySelectorAll('.browse-under .card-locations-row').length,
      rowCount: document.querySelectorAll('.browse-row').length,
      listAriaBusy: list?.getAttribute('aria-busy') ?? null,
      listOpacity: list === null ? null : Number.parseFloat(getComputedStyle(list).opacity),
      listPointerEvents: list === null ? null : getComputedStyle(list).pointerEvents,
      listTabIndex: list === null ? null : list.getAttribute('tabindex'),
      /* THE LIST'S OWN HEIGHT, not its viewport top (see `listHeightBefore` above): held,
         it is drawing the SAME three rows it drew before the press, so a list that never
         collapsed reads the same height here as it did then. */
      listHeight: list === null ? null : list.getBoundingClientRect().height,
      falseClaim: document.body.innerText.includes('Nothing in box 7 yet') || document.body.innerText.includes('Nothing in Box 7 yet'),
      emptyCount: document.querySelectorAll('.browse-empty').length,
    }
  })
  expect(snap.current, 'box-cell aria-current').toMatch(/^Box 7/)
  expect(snap.cardCount, '.browse-card count').toBe(1)
  expect(snap.cardAriaBusy, '.browse-card aria-busy').toBe('true')
  expect(snap.cardOpacity, '.browse-card computed opacity').toBeLessThan(1)
  expect(snap.cardPointerEvents, '.browse-card computed pointer-events').toBe('none')
  expect(snap.cardInert, '.browse-card is inert while dimmed').toBe(true)
  expect(snap.cardActionsPresent, '"Actions" button exists in the dimmed panel').toBe(true)
  expect(snap.cardActionsFocusable, '"Actions" is NOT focusable while the panel is inert').toBe(false)
  expect(snap.box2Photo, "box 2's photo alt count, held dimmed").toBe(1)
  expect(snap.underOwnerCount, '.browse-under draws the held CopiesPanel, not nothing').toBe(1)
  expect(snap.underRowCount, '.browse-under draws real held copy rows, not an empty panel').toBeGreaterThan(0)
  expect(snap.rowCount, '.browse-row count, held dimmed').toBe(rowsBefore)
  expect(snap.listAriaBusy, '.browse-list aria-busy').toBe('true')
  expect(snap.listOpacity, '.browse-list computed opacity').toBeLessThan(1)
  expect(snap.listPointerEvents, '.browse-list computed pointer-events').toBe('none')
  expect(snap.listTabIndex, '.browse-list tabindex, out of the tab order while dimmed').toBe('-1')
  expect(snap.listHeight, "the list's own height, held, D313: nothing collapsed").toBe(listHeightBefore)
  expect(snap.falseClaim, '"Nothing in box 7 yet" shown before the answer').toBe(false)
  expect(snap.emptyCount, '.browse-empty count').toBe(0)

  /* AND ONCE THE ANSWER LANDS: the honest state, box 7's own three rows, and the walk
     settling on one of them — never a false claim, never a stale card. Its own height is
     NOT compared against `listHeightBefore` here: box 7 groups its three cards into one
     section where box 2 groups its three into two (`stackedThievul` above), so the two
     boxes' lists are never the same height by content alone. The held-vs-before compare
     above is the one that isolates the fix — same box, same content, before the press and
     during the wait — and it is the one D313's "nothing collapsed" claim is about. */
  await expect(page.locator('.browse-row')).toHaveCount(3)
  await expect(page.locator('.browse-card')).toBeVisible()
  await expect(page.locator('.browse-card')).toContainText('Thievul')
  await expect(page.locator('.browse-card')).not.toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('.browse-list')).not.toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^Box 7/)
})

test('a box whose last live match departs keeps the walk, rather than handing it to another box', async ({ page }) => {
  /* THE SHELF POOL, which is the third thing D132's rule ranks and the one a sale can empty.
     `holdsLive` drops a box from the pool the moment it holds no LIVE match of the answer, and
     the walk then lands on the first box that does — so selling box 2's only Thievul used to
     move the operator to box 7 mid-press. One live match in box 2 is what makes that reachable;
     with three, the box never empties and the pool never changes. */
  const thievul = (index: number, at: number, section: number, start: number, end: number, box = 2) =>
    card({ index, at, state: 'identified', name: 'Thievul', sku: '8937370', section, sectionStart: start, sectionEnd: end, box, boxName: box === 7 ? 'ME01 spares' : undefined, boxTotal: box === 7 ? 40 : 5 })
  const cards: Cards = {
    '2/1': thievul(1, 1, 1, 1, 3),
    '7/38': thievul(38, 38, 1, 1, 40, 7),
    '7/39': thievul(39, 39, 1, 1, 40, 7),
    '7/40': thievul(40, 40, 1, 1, 40, 7),
  }
  const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
  const depart = (key: string) => {
    const held = cards[key]
    if (held === undefined) return
    const place = held.place
    cards[key] = { ...held, state: 'sold', label: place.label, place: { ...place, slot: null, card: null, fraction: null } }
    delete (cards[key] as { card?: number }).card
  }
  await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) depart('2/1') }), {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  /* The fresh answer lands on box 7, which holds the most. Wait for the walk to arrive, then press box 2 to stand there. */
  await searchStacked(page, 4)
  await page.locator('.browse-boxcell[aria-label^="ME01 commons"]').click()
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 commons/)

  await copyRow(page, 'Box 2, Section 1, Card 1').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(
    page.locator('.card-locations-row .card-locations-identity[aria-label="Was at Box 2, Section 1, Card 1"]'),
  ).toHaveCount(1)

  /* STILL STANDING IN BOX 2. Without the freeze the box holds no live match any more, drops out
     of the pool, and the walk is handed to box 7 — a whole screen changing under the press. */
  await expect(page.locator('.browse-boxcell[aria-current="true"]')).toHaveAttribute('aria-label', /^ME01 commons/)
})

test('undoing the sale takes the staleness back with it', async ({ page }) => {
  const { store, depart } = stackedStore()
  const back = (key: string) => {
    const held = store.cards[key]
    if (held !== undefined) held.state = 'identified'
  }
  await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => (undo ? back('7/38') : depart('7/38'))), {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  await searchStacked(page)

  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.browse-hero-rerank')).toHaveAttribute('aria-label', /Order is 1 copy stale/)

  /* NOTHING LEFT THE BOX AFTER ALL, so there is nothing for a re-rank to recompute — a
     staleness figure that survived an undo would be offering to re-rank a store that never
     moved. */
  await page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' }).click()

  /* THE RECEIPT GOES FIRST, which is what says the reversal was answered rather than merely
     dispatched. */
  await expect(page.locator('.inventory-receipt')).toHaveCount(0)

  /* THE ROWS ARE ASSERTED PRESENT BEFORE THE CHIP IS ASSERTED ABSENT. The undo triggers a re-read
     and the copies list draws a skeleton with no rows while that is in flight, so a bare
     `toHaveCount(0)` on the chip is satisfied by a frame in which NOTHING is drawn. */
  await expect(page.locator('.card-locations-row')).toHaveCount(6)

  /* PROMPTLY, WHICH IS THE WHOLE OF WHAT THIS CASE ADDS. The chip has to be gone on the frame
     the undo lands, not eventually: with the release deleted the panel still settles without it
     inside the default fifteen seconds — measured by dumping the header, which showed the chip
     present at this point and absent by the time a default assertion gave up waiting. So the
     window is the assertion. */
  await expect(page.locator('.browse-hero-rerank')).toHaveCount(0, { timeout: 2000 })
})

test('the control that re-ranks appearing moves no copy row', async ({ page }) => {
  /* D313 ON THE NEW CONTROL. It appears on the press that makes the order stale, inside a band
     whose height is fixed — so a chip in flow sends every copy row down by its height at the
     exact moment of the sale, which is the movement this whole change exists to
     stop. Measured on the FIRST ROW's own top edge, inside the scroller. */
  const { store, depart } = stackedStore()
  await open(page, STACKED_BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) depart('7/38') }), {
    route: '/#/inventory?box=2',
    hideSold: true,
  })
  /* BOXBROWSE'S RAIL SEARCH IS A SEPARATE `useSearch()` FROM THE COPIES LIST'S. A press before the rail and the walk have
     arrived lets the rail's first answer land after the sale, and the walk jumps box. */
  await searchStacked(page)
  await expect(page.locator('.browse-hero-rerank')).toHaveCount(0)

  /* `offsetTop` AND NOT A BOUNDING BOX, which is D313's own recorded trap one register over:
     Playwright scrolls a control into view before it clicks it, and this list is the thing that
     scrolls inside `.browse-band`. Viewport coordinates would report the SCROLL as movement and
     say nothing about the header — measured at 535px before the press and 390px after, on a
     build where the list itself had not moved at all. The offset within the scrolled content
     is the number the reservation is about.

     THE PROBE DISTINGUISHES "NOTHING IS KNOWN YET" FROM "NOTHING IS WRONG", and does so by
     POLLING rather than by sampling once. A single read that returns a sentinel on a missing
     node was this case's first defect: `-1` compared against a real measurement produced a
     message that read as a layout regression and sent the reader to the CSS. The second
     defect, found chasing the first: `.card-locations-owner` and `.card-locations-rows`
     genuinely are ABSENT for a frame or two as an ordinary part of this screen settling —
     traced with a mount/unmount log on `CardLocations` itself, and it happens on the INITIAL
     load, before any press, as many times as it happens after one. Nothing here is specific to
     a sale; this component's own lifecycle is not the claim this case exists to prove. So the
     read retries — `expect.poll`, the same tool Playwright hands you for "eventually true" —
     until both nodes are present, and only THEN takes the measurement this case is actually
     about. A press that genuinely left the panel gone still fails, past the poll's window,
     with the same detail a single throw would have given. */
  const listTop = async (): Promise<string> => {
    let last: string | null = null
    await expect
      .poll(
        async () => {
          last = await page.evaluate(() => {
            const list = document.querySelector('.card-locations-rows')
            const panel = document.querySelector('.card-locations-owner')
            const title = document.querySelector('.browse-hero-titlerow')
            if (list === null || panel === null || title === null) return null
            /* The HEADER's height, read as the gap between the panel's own top and the first
               row — two rects taken in the same frame, so the scroll cancels and no
               offsetParent is assumed. `offsetTop` was the first build and moved 535 -> 637 on
               a press that changed nothing about the header, because the scroller it is
               measured from is not the panel. */
            /* AND THE TITLE ROW THE BUTTON LIVES IN: its own height, and the gap from its top to
               the first row, so the title row growing moves a row and says which. */
            const titleRect = title.getBoundingClientRect()
            return `line ${Math.round(titleRect.height)}, rows ${Math.round(list.getBoundingClientRect().top - titleRect.top)}`
          })
          return last
        },
        {
          message: '.card-locations-rows and .card-locations-owner never settled together',
          intervals: [50, 100, 100],
          timeout: 3000,
        },
      )
      .not.toBeNull()
    // The poll above only resolves once `last` is non-null, so this cast is the assertion's
    // own guarantee, not a hope.
    return last as unknown as string
  }
  /* THE BASELINE IS TAKEN ONCE THE BAND HAS STOPPED SETTLING. The hero's figures and the photo
     arrive after the rows, and a read taken mid-arrival gave "rows 166" against "rows 35" on a
     CI shard: a baseline in the wrong layout, not a chip that moved anything. A read that still
     agrees after 300ms is the settled one. */
  let before = await listTop()
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(300) // keep: the poll interval of a settle loop, it compares two reads apart in time
    const again = await listTop()
    if (again === before) break
    before = again
  }
  expect(await listTop(), 'the band never stopped settling').toBe(before)
  expect(before).toMatch(/^line \d+, rows \d+$/)

  await copyRow(page, 'Box 7, Section 1, Card 38').getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.browse-hero-rerank')).toBeVisible()
  const after = await listTop()
  expect(after).toBe(before)
})

/* ----------------------------------------------------------------------------------- D218 */

test('D218: this lane\'s own facts draw the separator, never type it', async ({ page }) => {
  /* A typed `·` (U+00B7) or `•` (U+2022) is a separator baked into a string; D218's rule is
     that a screen may only SHOW one, drawn by CSS beside a fact that is its own element
     (`.bn-facts` in `app/src/kit.css`) — never type one into text a component holds.

     SCOPED TO WHAT THIS LANE (`BoxOps.tsx`, `BoxBrowse.tsx`, `Inventory.tsx`, `CardHero.tsx`)
     DRAWS, never the whole `.bn-view`: this route's own `.position-bar-text`
     (`PositionBar.tsx`, D41's accessible-name territory, a different file this sweep does not
     touch) still types one today, so a blanket assertion cannot pass until every lane on this
     route has landed. the rail's search placeholder holds the store-wide box count (BoxBrowse.tsx);
     `.boxops-sheet` is the Manage sheet in full, including the Name-sections editor's example
     text and its own per-section Field labels (BoxOps.tsx) — both self-contained to this
     lane's components. */
  await open(page)

  /* The store-wide box count lives in the search placeholder; no standalone count line is
     drawn at rest. */
  const search = page.locator('.browse-filterbar').getByRole('searchbox')
  await expect(search).toHaveAttribute('placeholder', /^Search \d+ (box|boxes)$/)
  await expect(page.locator('.browse-filterbar .bn-filtercount')).toHaveCount(0)

  await openBoxOps(page)
  await page.getByRole('button', { name: /^Naming/ }).click()
  const sheet = page.locator('.boxops-sheet')
  expect(await sheet.innerText()).not.toMatch(/[·•]/)
})


for (const width of [1280, 820]) test(`Actions does not move when the copies search answers, at ${width}`, async ({ page }) => {
  await setViewport(page, { width, height: 900 })
  /* THE FLAKE THIS PINS: the head drew the identity alone until `/search` answered, then added its
     figures column and shoved Actions ~380px left. A press across the jump went down on the button
     and came up elsewhere, so no click fired. The column now holds its final width as placeholder
     bars while the search is pending, so the button has one x for the whole life of the card. */
  let release: () => void = () => {}
  const searchGate = new Promise<void>((resolve) => {
    release = resolve
  })
  await open(page, BOXES, PRICED_STORE, () => PRICING, SALE, { settle: '.browse-hero-head', searchGate })
  const actions = page.getByRole('button', { name: 'Actions' })
  await expect(page.locator('.browse-hero-lead[data-pending="true"]')).toBeVisible()
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)))
  const pending = await actions.boundingBox()
  const under = page.locator('.browse-under')
  const lead = page.locator('.browse-hero-lead')
  const yOf = async () => [Math.round((await lead.boundingBox())?.y ?? -1), Math.round((await under.boundingBox())?.y ?? -1)]
  const pendingY = await yOf()
  release()
  await expect(page.locator('.browse-hero-lead:not([data-pending])')).toBeVisible()
  const resolved = await actions.boundingBox()
  expect(pending).not.toBeNull()
  expect(resolved?.x).toBe(pending?.x)
  /* THE SIDE-FACTS LINE HOLDS ITS HEIGHT TOO: the figures column and the copies panel stay put. */
  await expect(page.locator('.browse-hero-side:not([data-pending])')).toBeVisible()
  expect(await yOf()).toEqual(pendingY)
})

/* ----------------------------------------------------------------------------------- D313 */

/* HOLDING AN ARROW KEY THROUGH THE WALK, THEN LETTING GO, MUST NOT MOVE THE COPIES LIST.
 *
 * THE DEFECT: the copy rows entered with `bn-page-in`, which translates each row 6px. The list is
 * a scroll-snap container (`scroll-snap-type: y proximity`, rows `scroll-snap-align: start`), and
 * a snap target that is moving is a snap position that is moving: the browser re-snapped the list
 * on every frame of the entry, so its `scrollTop` crept 6 to 0 and every row wobbled about a pixel
 * either side of its place. A card whose copies overflow the band (3 or more) is the shape.
 * Sifting is where it shows, because the rows land once, after the key is let go, with nothing
 * else moving.
 *
 * The probe samples every animation frame, which is the only sampler that cannot step over the
 * wobble (the same argument `installCopiesWatch` makes). */
function siftCards(): Cards {
  const cards: Cards = {}
  /* Cards 1-40 each carry their own SKU, so every step lands on a card the last answer did not
     hold. A SKU's later copies sit past card 40, `n % 4 + 1` copies in all, so its cap
     (`min(4, copies)`) runs 1 to 4 down the walk. */
  let at = 41
  for (let n = 1; n <= 40; n += 1) {
    const copies = (n % 4) + 1
    const place = [n, ...Array.from({ length: copies - 1 }, () => at++)]
    for (const i of place) cards[`2/${i}`] = card({ index: i, state: 'identified', name: `Sift ${n}`, sku: String(9000000 + n), section: 1, sectionStart: 1, sectionEnd: 100 })
  }
  return cards
}
const SIFT_BOXES = { boxes: [{ ...BOXES.boxes[0], fill: 100, next_index: 101, cards: 100, on_hand: 100, sold: 0, retired: 0, sections: [1], sections_detail: [{ section: 1, start: 1, end: 100, count: 100 }] }] }

type RowFrame = { tops: number[]; scroll: number; held: boolean }

/** Every animation frame's copy-row tops and the list's `scrollTop`, from `go`'s start until `ms`
 *  after it finishes. A frame with no rows is the skeleton and is kept, so a gap is visible. */
async function rowFrames(page: Page, go: () => Promise<void>, ms: number): Promise<RowFrame[]> {
  await page.evaluate(() => {
    const frames: RowFrame[] = []
    ;(window as unknown as { __rowFrames: RowFrame[] }).__rowFrames = frames
    const tick = () => {
      const rows = [...document.querySelectorAll('.card-locations-row')]
      frames.push({
        tops: rows.map((row) => row.getBoundingClientRect().top),
        scroll: document.querySelector('.card-locations-rows')?.scrollTop ?? -1,
        /* THE PREVIOUS CARD'S LIST, HELD WHILE THIS CARD'S READ IS OUT (D313): not this card's rows. */
        held: rows[0]?.closest('.inventory-held') != null,
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await go()
  /* WAIT ON A STATE, NEVER A FRAME COUNT: the rows are on screen and nothing on them is still
     animating. A slow runner paints fewer frames in the same time, so a count is no measure. */
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('.card-locations-row')]
    return rows.length > 0 && rows.every((row) => row.getAnimations().length === 0 && row.closest('.inventory-held') === null)
  })
  await page.waitForTimeout(ms) // keep: the observation window is the measurement
  return await page.evaluate(() => (window as unknown as { __rowFrames: RowFrame[] }).__rowFrames)
}

/** A key held down: a keydown every 30ms, `repeat` set after the first, a keyup at the end. */
async function holdKey(page: Page, key: string, presses: number): Promise<void> {
  await page.evaluate(
    ([name, count]) =>
      new Promise<void>((done) => {
        let n = 0
        const timer = setInterval(() => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: name as string, repeat: n > 0, bubbles: true, cancelable: true }))
          n += 1
          if (n >= (count as number)) {
            clearInterval(timer)
            window.dispatchEvent(new KeyboardEvent('keyup', { key: name as string, bubbles: true }))
            done()
          }
        }, 30)
      }),
    [key, presses] as const,
  )
}

/** The frames after the last one that had no row of this card's own: the skeleton, or the previous
 *  card's list standing dimmed while the read is out (D313). That is the landing. */
function landing(frames: RowFrame[]): RowFrame[] {
  const gap = frames.map((frame) => frame.tops.length === 0 || frame.held).lastIndexOf(true)
  return frames.slice(gap + 1)
}

for (const how of ['held arrow key', 'click']) test(`the copies list does not move when it lands after a ${how}`, async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, SIFT_BOXES, { cards: siftCards(), search: (query) => searchAnswer(query, siftCards()) })
  /* A real server answers in tens of milliseconds, not none. */
  await page.route(/\/search/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 150)) // keep: stubbed answer held 150 ms on purpose, a latency fixture
    return route.fallback()
  })
  await expandAll(page)
  await expect(page.locator('.card-locations-row').first()).toBeVisible()
  await settled(page)
  /* Card 14 holds three copies, which overflow the band. */
  const frames = await rowFrames(
    page,
    how === 'click'
      ? async () => { await page.locator('.browse-row').nth(13).click() }
      : () => holdKey(page, 'ArrowRight', 13),
    300,
  )
  const landed = landing(frames)
  expect(landed.length, 'the rows never landed').toBeGreaterThan(0)
  expect(Math.max(...landed.map((frame) => frame.tops.length)), 'the card must overflow the band').toBeGreaterThanOrEqual(3)
  const last = landed[landed.length - 1] as RowFrame
  const moved = landed
    .map((frame, at) => ({ at, drift: Math.max(...frame.tops.map((top, i) => Math.abs(top - (last.tops[i] ?? top)))), scroll: frame.scroll }))
    .filter((frame) => frame.drift > 0.01 || frame.scroll !== last.scroll)
  expect(moved, 'rows moved after they landed').toEqual([])
})

/* THE LEAD COLUMN IS ONE WIDTH FOR EVERY CAP (D313). `Meter` drew a 14px cell per unit of cap
 * and sized the Live figure, so the lead column, the identity column and Actions' x changed from
 * card to card, and a held key reflowed the band at every landing. Caps 1 to 4 come from the
 * fixture's copy counts; 40 with 12 over is the answer rewritten, because the real ceiling is a
 * server number and a cap that large is the case a one-cell-per-unit strip cannot fit. */
for (const [width, scheme] of [[1440, 'light'], [1440, 'dark'], [820, 'light'], [820, 'dark']] as const) {
  test(`the lead column and Actions do not change width with the cap, at ${width} ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await setViewport(page, { width, height: 900 })
    const cards = siftCards()
    await open(page, SIFT_BOXES, {
      cards,
      search: (query) => {
        const answer = searchAnswer(query, cards)
        for (const group of answer.groups) {
          if (group.sku === '9000012') Object.assign(group, { listable: 40, listed: { ...group.listed, live: 52 } })
        }
        return answer
      },
    })
    await expandAll(page)
    const seen: { cap: string; lead: number; live: number; actions: number; end: number; endFits: boolean }[] = []
    /* Walk cards 1 to 12: caps 2, 3, 4, 1 over and over, and card 12 at 40. */
    for (let n = 0; n < 12; n += 1) {
      await page.locator('.browse-row').nth(n).click()
      await expect(page.locator('.browse-hero-lead:not([data-pending]) .bn-meter')).toBeVisible()
      await settled(page)
      const meter = page.locator('.browse-hero-fig[data-read] .bn-meter')
      const lead = (await page.locator('.browse-hero-lead').boundingBox())!
      const live = (await page.locator('.browse-hero-fig[data-read]').boundingBox())!
      const actions = (await page.getByRole('button', { name: 'Actions' }).boundingBox())!
      const end = (await meter.locator('.bn-meter-end').boundingBox())!
      seen.push({
        cap: (await meter.getAttribute('aria-label')) ?? '',
        lead: Math.round(lead.width),
        live: Math.round(live.width),
        actions: Math.round(actions.x),
        end: Math.round(end.height),
        endFits: end.x >= live.x - 0.5 && end.x + end.width <= live.x + live.width + 0.5,
      })
    }
    expect(new Set(seen.map((one) => one.cap)).size, 'the walk must reach more than one cap').toBeGreaterThan(3)
    expect(seen.some((one) => one.cap.includes('cap 40, 12 over')), 'cap 40 was never reached').toBe(true)
    expect(new Set(seen.map((one) => one.lead)), JSON.stringify(seen)).toHaveProperty('size', 1)
    expect(new Set(seen.map((one) => one.live))).toHaveProperty('size', 1)
    expect(new Set(seen.map((one) => one.actions))).toHaveProperty('size', 1)
    expect(new Set(seen.map((one) => one.end)), 'the cap text must stay on one line').toHaveProperty('size', 1)
    expect(seen.filter((one) => !one.endFits), 'the cap text must stay inside the figure').toEqual([])
    await page.locator('.browse-hero-head').screenshot({ path: test.info().outputPath(`lead-${width}-${scheme}.png`) })
  })
}

/* THE BOX'S SECTION LIST LANDS COLLAPSED (owner's ask). No search: every section is a header with
   its count and no card rows, and the page does not move as the data arrives (D313). The selected
   card is still shown in the pane beside the list; only its ROW is folded until the walk moves. */
for (const width of [1440, 820]) {
  test.describe(`section list lands collapsed at ${width}`, () => {
    test.beforeEach(async ({ page }) => {
      await setViewport(page, { width, height: 900 })
    })

    test('no search: every section is shut with its count showing, and nothing moves as data lands', async ({ page }) => {
      await watchShifts(page)
      await open(page)
      const folds = page.locator('.browse-sectfold')
      await expect(folds).toHaveCount(2)
      for (const fold of await folds.all()) {
        await expect(fold).toHaveAttribute('aria-expanded', 'false')
        await expect(fold).toContainText(/\d+\s+cards?/i)
      }
      await expect(page.locator('.browse-row')).toHaveCount(0)
      await expect(page.locator('.card-locations-owner')).toBeVisible()
      await settleMotion(page)
      const from = await markNow(page)
      await page.waitForTimeout(600) // keep: the shifts are read over a half second after landing
      const late = (await readShifts(page)).shifts.filter((s) => s.at >= from)
      expect(sumOf(late), `the list moved after landing: ${describeShifts(late)}`).toBeLessThan(0.0005)
    })

    test('a deep link to a card opens the section holding it and no other, row visible', async ({ page }) => {
      const cards: Cards = { ...STORE.cards, '2/7': card({ index: 7, at: 5, state: 'identified', name: 'Pyroar', sku: '8937374', section: 2, sectionStart: 4, sectionEnd: 5, cid: 'pyroar-cid' }) }
      const store: Store = { cards, search: (query) => searchAnswer(query, cards) }
      await open(page, BOXES, store, () => PRICING, SALE, { route: '/#/inventory?box=2&card=pyroar-cid' })
      const folds = page.locator('.browse-sectfold')
      await expect(folds.nth(1)).toHaveAttribute('aria-expanded', 'true')
      await expect(folds.nth(0)).toHaveAttribute('aria-expanded', 'false')
      await expect(page.locator('.browse-row[aria-current="true"]')).toBeVisible()
      await expect(page.locator('.browse-row[aria-current="true"]')).toContainText('Pyroar')
    })

    test('a search opens only the sections holding a match', async ({ page }) => {
      await open(page)
      await page.locator('.search-field-input').fill('Inteleon') // card 2/6, section 2 only
      // A search narrows the list to the sections holding a match, and every one shown is open.
      const folds = page.locator('.browse-sectfold')
      await expect(page.locator('.browse-row', { hasText: 'Inteleon' })).toBeVisible()
      await expect(folds).not.toHaveCount(0)
      for (const fold of await folds.all()) await expect(fold).toHaveAttribute('aria-expanded', 'true')
    })

    test('a header press opens and shuts its section, and Collapse shuts all', async ({ page }) => {
      await open(page)
      const folds = page.locator('.browse-sectfold')
      /* START FROM ALL SHUT WHATEVER THE LANDING IS: this case is about the presses, and the
         landing has its own case above. */
      const collapse = page.locator('.browse-quiet').getByText('Collapse', { exact: true })
      if (await collapse.isVisible()) await collapse.click()
      await expect(page.locator('.browse-row')).toHaveCount(0)
      await folds.nth(1).click()
      await expect(folds.nth(1)).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator('.browse-row')).toHaveCount(2)
      await folds.nth(0).click()
      await expect(page.locator('.browse-row')).toHaveCount(7)
      await folds.nth(1).click()
      await expect(folds.nth(1)).toHaveAttribute('aria-expanded', 'false')
      await expect(page.locator('.browse-row')).toHaveCount(5)
      await page.locator('.browse-quiet').getByText('Collapse', { exact: true }).click()
      await expect(page.locator('.browse-row')).toHaveCount(0)
      await expect(folds.nth(0)).toHaveAttribute('aria-expanded', 'false')
    })
  })
}

test('selling a marked copy takes its Wanted mark and leaves it on the copy still on hand', async ({ page }) => {
  /* A walk-in sale records no pull, so the order still owes what it owed. */
  const { store, sell } = sellableStore()
  await open(page, BOXES, store, () => PRICING, SALE, { owed: OWES_BOTH })
  const claims = page.locator('.card-locations-owner .card-locations-claim')
  await expect(claims, 'the fixture marks neither copy').toHaveCount(2)
  /* THE SEARCH HAS ANSWERED, NOT JUST THE ROW IS DRAWN: while `/search` is out the card's own copy stands in
     the list as a real row (inert, `aria-busy`) and the figures column is a ghost, so a row that exists no
     longer means the answer landed. */
  await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
  await expect(page.locator('.browse-hero-side[data-pending]')).toHaveCount(0)

  sell('2/1')
  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()

  await expect(copyRow(page, CARD_3).locator('.card-locations-claim'), 'the copy still on hand lost its mark').toHaveCount(1)
  await expect(copyRow(page, CARD_1).locator('.card-locations-claim'), 'the sold copy is still held for the order').toHaveCount(0)
})

/* HOW LONG A CARD HAS WAITED, IN CALENDAR DAYS. The server sends `first_seen` as a bare US Central day, so the pane says
   that day, the one Review says, and never counts hours from it. */
for (const [when, at, queuedOn, says, never] of [
  ['8 PM on the day it was queued, winter', '2026-12-22T20:00:00-06:00', '2026-12-22', /today|Dec 22/i, /hour|minute|just now|yesterday|Dec 21|Dec 23/i],
  ['8 PM on the day it was queued, summer', '2026-06-23T20:00:00-05:00', '2026-06-23', /today|Jun 23/i, /hour|minute|just now|yesterday|Jun 22|Jun 24/i],
  ['12:01 AM the next day, winter', '2026-12-23T00:01:00-06:00', '2026-12-22', /yesterday|\b1 day\b|Dec 22/i, /hour|minute|just now|today|Dec 21|Dec 23/i],
  ['12:01 AM the next day, summer', '2026-06-24T00:01:00-05:00', '2026-06-23', /yesterday|\b1 day\b|Jun 23/i, /hour|minute|just now|today|Jun 22|Jun 24/i],
  ['a week later', '2026-12-09T09:00:00-06:00', '2026-12-01', /Dec 1\b/, /hour|minute|Nov 30/i],
] as const) {
  test(`a queued card says the day it has waited since, at ${when}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(at))
    await open(page)
    await page.route(/\/queues$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          review: [
            {
              position: CARD_1, box: 2, index: 1, label: CARD_1, photo: null,
              read: { name: 'Volcanion', number: '025', printed_total: '132', set_hint: 'ME01' },
              confidence: null, reason: 'no_catalog_row', candidates: [],
              first_seen: queuedOn, market: null, cleared_by_human: false,
            },
          ],
          parked: [],
        }),
      }),
    )
    await page.reload()
    await expandAll(page)
    const pane = page.locator('.browse-queued')
    await expect(pane).toContainText('Waiting in the review queue')
    await expect(pane, `queued ${queuedOn}, read at ${at}`).toContainText(says)
    await expect(pane, `queued ${queuedOn}, read at ${at}`).not.toContainText(never)
  })
}

test('a sold card loses its review badge and its pane question without a reload', async ({ page }) => {
  /* A SALE NO LONGER RE-READS `/queues`, and the server's `owed_entries` drops a sold card from it. So the screen must
     stop drawing the badge (`queuedKeys`) and the pane's question (`openQuestion`) for the copy it just sold. This
     stub answers as the server does: the entry is there until the sale, gone after. */
  const { store, sell } = sellableStore()
  let sold = false
  await open(page, BOXES, store)
  await page.route(/\/queues$/, async (route) => {
    const review = sold
      ? []
      : [
          {
            position: CARD_1, box: 2, index: 1, label: CARD_1, photo: null,
            read: { name: 'Volcanion', number: '025', printed_total: '132', set_hint: 'ME01' },
            confidence: null, reason: 'no_catalog_row', candidates: [],
            first_seen: centralDaysAgo(2), market: null, cleared_by_human: false,
          },
        ]
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review, parked: [] }) })
  })
  await page.reload()
  await expandAll(page)
  const badge = page.locator('.browse-row-badge[title="Waiting in a queue"]')
  const question = page.locator('.browse-queued')
  await expect(badge, 'the fixture has no badge to lose').toHaveCount(1)
  await expect(question, 'the fixture has no question to lose').toBeVisible()

  sold = true
  sell('2/1')
  await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
  await expect(page.locator('.inventory-receipt').getByRole('button', { name: 'Undo' })).toBeVisible()

  await expect(badge, 'a sold card still shows its review badge').toHaveCount(0)
  await expect(question, 'a sold card still shows its open question').toHaveCount(0)
})

/* ux-wave1 A17. The Inventory box search writes its query into the address, so a reload restores
   what was typed. The case types a query, reads the hash, reloads, and reads the field again. */
/* A REFUSED MOVE IS ANSWERED WHERE IT WAS PRESSED. The messages are `do_move_card`'s own refusals (`_aim_refusal`, `_move_one`,
   `_refuse_being_read`, `_refuse_unmoved_photos`, and the demo's `demo_read_only`). A sold or a retired card closes the dialog: its case stands with
   the Undo of a move. A final one is refused on every further press, so Move goes off. A
   paid run's hold ends by itself or, once its read has stopped, by an unlock on Runs, and one sentence is true of both. */
const PLACE = 'ME01 commons, Section 1, Card 1'
for (const [code, status, message, said, final] of [
  ['card_changed', 409, `${PLACE} holds a different card than the one on your screen. Nothing was changed. Reload the page and pick the card again.`, /different card/i, true],
  ['card_moved', 409, `${PLACE} was already moved to 7/41. Use the card at 7/41 instead.`, /moved/i, true],
  ['card_not_found', 404, 'No card at that place in ME01 commons. Nothing was changed. Reload the page and pick the card again.', /no card|not found|gone/i, true],
  ['card_being_read', 409, `${PLACE} is held by a paid run (2026-08-29-box2-01) whose read stopped before it finished. To go on, unlock it on Runs, then move it. Nothing was moved.`, /^A paid run (holds|locks) this card\. Press Move once it ends or you unlock it on Runs\.$/, false],
  ['photos_not_moved', 409, 'Some photographs are still filed by box and card number, so removing or moving a card would give cards the wrong photograph. Run ./banchi cards photos --write in Terminal, in the app\'s folder, and follow what it says, then try again. Nothing was changed.', /^No card can move until the photos are moved\b/, true],
  ['demo_read_only', 409, 'Not in this demo.', /^Not in this demo\.$/, true],
  /* The server's own answer says to try again, so a second press can work. */
  ['card_unnamed', 409, `${PLACE} has no card ID on file, so it cannot be checked. Nothing was changed. Try again, and if it repeats, restart the app on the Mac.`, /\S/, false],
] as const) {
  test(`a Move refused as ${code} says why in the dialog, and Move is ${final ? 'off' : 'still there to press'}`, async ({ page }) => {
    await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
    await page.route(/\/inventory\/\d+\/\d+\/move$/, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) }))
    const refused = page.waitForResponse(/\/move$/)
    await moveToSpares(page)
    await refused

    const dialog = page.getByRole('dialog', { name: /^Move/ })
    await expect(dialog.locator('.bn-notice-text').filter({ hasText: said }), 'the refusal is not said inside the Move dialog').toHaveCount(1)
    if (code === 'photos_not_moved') {
      const lines = await dialog.locator('.bn-notice-text').filter({ hasText: said }).evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))
      expect(Math.round(lines), 'the sentence on photos that are not moved runs over more than two lines').toBeLessThanOrEqual(2)
    }
    /* A refusal may clear the pick, which alone turns Move off. Pick again, where the dialog still offers one. */
    const pick = dialog.locator('.bn-section-pick-item')
    if ((await pick.count()) > 0 && (await pick.first().isEnabled())) await pick.first().click()
    const move = dialog.getByRole('button', { name: 'Move', exact: true })
    if (final) await expect(move, 'Move can still be pressed on a refusal that every press gets').toBeDisabled()
    else await expect(move, 'Move went off on a refusal that ends').toBeEnabled()
  })
}

/* A FAILED READ SAYS IT FAILED, WITH TRY AGAIN, AND IS NEVER DRAWN AS AN EMPTY ANSWER. */
const readFailed = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }

/** In the 300px rail a failed read's sentence has a row of its own, over "What the server said". */
async function sentenceOverDisclosure(notice: Locator) {
  const sentence = await notice.locator('.bn-notice-text').boundingBox()
  const said = await notice.locator('.bn-notice-said').boundingBox()
  if (sentence === null || said === null) throw new Error('the notice draws no sentence or no disclosure')
  expect(said.y, '"What the server said" shares a row with the sentence').toBeGreaterThanOrEqual(sentence.y + sentence.height - 0.5)
}

test('a failed box search offers Try Again, and the press asks again', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page)
  let down = true
  let asked = 0
  await page.route(/\/search(\?|$)/, async (route) => {
    asked += 1
    if (down) return route.fulfill(readFailed)
    return route.fallback()
  })
  await page.getByRole('searchbox').first().fill('Inteleon')
  const rail = page.locator('.browse-filterbar')
  await expect(rail.locator('.bn-notice'), 'the failed search says nothing').toContainText('The search did not answer')
  await sentenceOverDisclosure(rail.locator('.bn-notice'))
  const again = rail.getByRole('button', { name: 'Try Again', exact: true })
  await expect(again, 'a failed search offers no press named Try Again').toHaveCount(1)
  down = false
  const before = asked
  await again.click()
  await expect.poll(() => asked, { message: 'Try Again searched nothing' }).toBeGreaterThan(before)
  await expect(rail.locator('.bn-notice')).toHaveCount(0)
})

/** A search that fails, on the card the walk lands on. */
async function failedCopies(page: Page): Promise<{ recover: () => void }> {
  await open(page)
  let down = true
  await page.route(/\/search(\?|$)/, (route) => (down ? route.fulfill(readFailed) : route.fallback()))
  await page.reload()
  await expect(page.locator('.inventory-copies .bn-notice'), 'the failed search says nothing beside the copies').toBeVisible()
  return { recover: () => { down = false } }
}

test('a failed copies search offers Try Again, and the press brings the copies', async ({ page }) => {
  const { recover } = await failedCopies(page)
  const again = page.locator('.inventory-copies').getByRole('button', { name: /^try again$/i })
  await expect(again, 'the copies panel offers no Try Again').toHaveCount(1)
  recover()
  await again.click()
  await expect(page.locator('.card-locations-owner .card-locations-row')).toHaveCount(2)
  await expect(page.locator('.inventory-copies .bn-notice')).toHaveCount(0)
})

test('with the copies search and the orders read both failed, the orders Try Again can still be pressed', async ({ page }) => {
  await failedCopies(page)
  await page.route(/\/orders$/, (route) => route.fulfill(readFailed))
  await page.reload()
  const panel = page.locator('.inventory-copies')
  const said = { hasText: 'Could not read your orders.' }
  await expect(panel.locator('.bn-notice', { hasText: /could not read the copies/i }), 'the copies pane does not say its own read failed').toHaveCount(1)
  await expect(panel.locator('.bn-notice', said), 'the failed orders read is not said once').toHaveCount(1)
  await expect(panel.locator('[inert] .bn-notice', said), 'the orders Try Again stands inside the list that is off').toHaveCount(0)

  const sent = page.waitForRequest(/\/orders$/)
  await panel.locator('.bn-notice', said).locator('button', { hasText: 'Try Again' }).click()
  await sent
})

/* BOTH READS OF THE PANEL FAIL FOR ONE CAUSE, and what to do about it is said once. */
for (const fault of [BOX_READ_FAULTS[1]!, BOX_READ_FAULTS[2]!]) {
  test(`the copies search and the orders read both failed as ${fault.code} say what to do once`, async ({ page }) => {
    await open(page)
    const answer = { status: fault.status, contentType: 'application/json', body: JSON.stringify({ error: { code: fault.code, message: fault.message } }) }
    await page.route(/\/search(\?|$)/, (route) => route.fulfill(answer))
    await page.route(/\/orders$/, (route) => route.fulfill(answer))
    await page.reload()
    const panel = page.locator('.inventory-copies')
    await expect(panel.getByRole('button', { name: /^try again$/i }), 'the panel does not draw both failed reads').not.toHaveCount(0)
    await expect(panel.getByText(/could not read the copies/i), 'the copies pane does not say its own read failed').toHaveCount(1)
    await expect(panel.getByText(/your orders/i).first(), 'the failed orders read is not said').toBeVisible()
    await expect(panel.getByText(fault.message).filter({ visible: true }), 'the sentence that says what to do').toHaveCount(1)
  })
}

test('a failed copies search does not also say the search left the card out', async ({ page }) => {
  await failedCopies(page)
  await expect(page.getByText("did not return this card's own row")).toHaveCount(0)
  await expect(page.getByText('That should not happen')).toHaveCount(0)
})

test('a search that answers without this card still says so', async ({ page }) => {
  await open(page, BOXES, { cards: CARDS, search: (query) => ({ ...(searchAnswer(query, CARDS) as object), groups: [] }) })
  await expect(page.getByText("did not return this card's own row")).toBeVisible()
})

test('a box value read that is out or failed never says "no reading", and failed it offers Try Again', async ({ page }) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(/\/pipeline\/value\?/, async (route) => {
    await held
    await route.fulfill(readFailed)
  })
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, TWO_BOXES, STORE)
  await page.locator('.browse-filterbar .bn-filterbar-trigger:visible').click()
  await page.locator('.bn-filterbar-popover .bn-pick', { hasText: /^Sort/ }).click()
  const asked = page.waitForRequest(/\/pipeline\/value\?/)
  await page.locator('.bn-pick-opt', { hasText: 'Value' }).click()
  await asked
  await page.keyboard.press('Escape')
  await expect(page.locator('.browse-boxcell'), 'the rail is gone').toHaveCount(2)
  await expect(page.locator('.browse-boxes'), 'a read still out says the box has no price').not.toContainText('no reading')

  const answered = page.waitForResponse(/\/pipeline\/value\?/)
  release()
  await answered
  const again = page.getByRole('button', { name: /^try again$/i })
  await expect(again, 'a failed value read offers no Try Again').toHaveCount(1)
  await sentenceOverDisclosure(page.locator('.bn-notice').filter({ has: again }))
  await expect(page.locator('.browse-boxes'), 'a failed read says the box has no price').not.toContainText('no reading')
})

test('a box the value read holds no figure for still reads "no reading"', async ({ page }) => {
  await page.route(/\/pipeline\/value\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        at: '2026-09-24T00:00:00+00:00', basis: 'market', threshold: '0.49', sources: [], boxes: [],
        unrankable: { total: 0, never_identified: 0, read_nothing: 0, no_reading: 0, by_box: {} },
        totals: { cards: 0, valued: 0, value: '0.00', under_cutoff: 0, at_or_over: 0 },
      }),
    }),
  )
  await open(page, TWO_BOXES, STORE)
  await page.locator('.browse-filterbar .bn-filterbar-trigger:visible').click()
  await page.locator('.bn-filterbar-popover .bn-pick', { hasText: /^Sort/ }).click()
  await page.locator('.bn-pick-opt', { hasText: 'Value' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.browse-boxcell', { hasText: 'ME01 spares' })).toContainText('no reading')
  await expect(page.getByRole('button', { name: /^try again$/i })).toHaveCount(0)
})

test('a card with no usable address is not told it has left inventory', async ({ page }) => {
  const cards: Cards = { ...CARDS, '2/1': { ...CARDS['2/1'], index: undefined } as unknown as Cards[string] }
  /* With no index the pane's photograph address ends in `undefined`, which no shared stub matches. */
  await page.route(/\/photo\/2\/undefined/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }))
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await page.getByRole('button', { name: 'Actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Reload Card' })).toBeVisible()
  await expect(page.getByText('has left inventory'), 'a card that never left is told it left').toHaveCount(0)
})

test('a sold card is told it has left inventory', async ({ page }) => {
  await open(page)
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await page.getByRole('button', { name: 'Actions' }).click()
  await expect(page.getByText('has left inventory')).toBeVisible()
})

/* `_sell` and `_retire` refuse a reversal whose earlier state the history cannot give, and no control sets that state by hand. */
for (const [door, row, path, code, message] of [
  ['sale', 'Eiscue', /\/inventory\/2\/4\/sold$/, 'sold_origin_unknown', 'ME01 commons, Section 1, Card 4 is sold, but the history holds no earlier state, so there is no state to put back. Set it by hand rather than letting this guess.'],
  ['retirement', 'Mantine', /\/inventory\/2\/5\/retire$/, 'retired_origin_unknown', 'ME01 commons, Section 1, Card 5 is retired, but the history holds no earlier state, so there is no state to put back. Set it by hand rather than letting this guess.'],
] as const) {
  test(`a ${door} the store cannot reverse does not send the person to set it by hand`, async ({ page }) => {
    await open(page)
    await page.route(path, (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) }))
    await expandAll(page)
    await page.locator('.browse-row', { hasText: row }).click()
    await page.getByRole('button', { name: 'Actions' }).click()
    const refused = page.waitForResponse(path)
    await page.getByRole('menuitem', { name: 'Bring this card back' }).click()
    await refused
    /* The departed card's own "cannot be removed" note stands in this menu too, so it is left out. */
    const note = page.locator('.browse-menu-note').filter({ hasText: /earlier state|cannot|can't/i, hasNotText: /left inventory/i }).first()
    await expect(note).toBeVisible()
    await expect(page.locator('.browse-menu .bn-notice'), 'the refused press draws a warning with no sentence').toContainText('Nothing was changed.')
    await expect(page.locator('.browse-menu-note', { hasText: /by hand/i }), 'the menu names a remedy the app has no control for').toHaveCount(0)
  })
}

test('a menu item that a refusal has disabled is muted and takes no hover fill', async ({ page }) => {
  await open(page)
  await page.route(/\/inventory\/2\/4\/sold$/, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'sale_changed', message: 'The card was sold again.' } }) }),
  )
  await expandAll(page)
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await page.getByRole('button', { name: 'Actions' }).click()
  const bring = page.getByRole('menuitem', { name: 'Bring this card back' })
  await bring.click()
  await expect(bring, 'control: the refusal disables the press').toBeDisabled()

  const fillOf = async (item: typeof bring) => {
    await settleAnimations(page)
    return item.evaluate((node) => getComputedStyle(node).backgroundColor)
  }
  /* The press left the pointer on the item, so the resting fill is read with the pointer elsewhere. */
  await page.mouse.move(0, 0)
  const reread = page.getByRole('menuitem', { name: 'Reload Card' })
  const rereadAtRest = await fillOf(reread)
  await reread.hover()
  expect(await fillOf(reread), 'control: an enabled item takes a fill under the pointer').not.toBe(rereadAtRest)
  await page.mouse.move(0, 0)
  const atRest = await fillOf(bring)
  await bring.hover()
  expect.soft(await fillOf(bring), 'a disabled item takes no fill under the pointer').toBe(atRest)
  expect(Number(await bring.evaluate((node) => getComputedStyle(node).opacity)), 'a disabled item is muted').toBeLessThan(1)
})

test('a failed game list read in Claims says so with Try Again, and the press reads it again', async ({ page }) => {
  await open(page)
  let down = true
  let reads = 0
  await page.route(/\/games$/, async (route) => {
    reads += 1
    if (down) return route.fulfill(readFailed)
    return route.fallback()
  })
  await openBoxOps(page)
  const answered = page.waitForResponse(/\/games$/)
  await page.getByRole('button', { name: /^Claims/ }).click()
  await answered
  const sheet = page.getByRole('dialog')
  const again = sheet.getByRole('button', { name: /^try again$/i })
  await expect(again, 'a failed game list offers no Try Again').toHaveCount(1)
  await expect(sheet.locator('.bn-notice').filter({ has: page.getByRole('button', { name: /^try again$/i }) })).toContainText(/game/i)
  down = false
  const before = reads
  await again.click()
  await expect.poll(() => reads, { message: 'Try Again read nothing' }).toBeGreaterThan(before)
  await expect(again).toHaveCount(0)
})

test('a refused claim is said inside the viewport after the Apply press', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 600 })
  const message = 'ME01 commons, Section 1, Card 1 holds a different card than the one on your screen. Nothing was changed. Reload the page and pick the card again.'
  await open(page, BOXES, STORE, () => PRICING, SALE, { boxClaims: () => ({ status: 409, body: { error: { code: 'card_changed', message } } }) })
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.boxops-claim-row', { hasText: 'NOTE' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: 'Note' }).fill('all')
  const refused = page.waitForResponse((response) => response.request().method() === 'PUT')
  await page.getByRole('button', { name: /^Apply to/ }).click()
  await refused
  const said = page.getByRole('dialog').locator('.bn-notice', { hasText: /different card/i })
  await expect(said).toHaveCount(1)
  await expect(said, 'the refusal stands below the fold').toBeInViewport({ ratio: 1 })
})

test('a Move dialog whose box draws no section says where to fix it, with no read the dialog cannot make', async ({ page }) => {
  const boxes = { boxes: TWO_BOXES.boxes.map((record) => (record.box === 7 ? { ...record, sections_detail: [] } : record)) }
  await open(page, boxes, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2' })
  await page.locator('.card-locations-row.is-current').getByRole('button', { name: 'Move', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Move/ })
  await dialog.locator('.bn-pick').click()
  await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
  await expect(dialog.locator('.bn-notice')).toBeVisible()
  await expect(dialog).not.toContainText(/read the box again/i)
  await expect(dialog, 'the dialog names no place to fix the sections').toContainText(/manage/i)
})

test('with no other box, Move to box asks for no box number', async ({ page }) => {
  await open(page)
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Move,/ }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText(/no other box/i)
  await expect(sheet.getByRole('textbox'), 'a number box where no number can work').toHaveCount(0)
  await expect(sheet).not.toContainText(/type its number/i)
})

test('ux-wave1: the Inventory search query is in the hash and survives a reload', async ({ page }) => {
  await open(page)
  const search = page.getByRole('searchbox').first()
  await expect(search, 'the Inventory search is drawn').toBeVisible()
  const typed = page.waitForResponse(/\/search\?/)
  await search.fill('Thievul')
  await expect.poll(() => page.evaluate(() => location.hash), { message: 'the query reaches the hash' }).toContain('Thievul')
  await typed
  /* After the reload the search answers before the boxes, as on a large store. */
  await boxesAfterSearch(page)
  await page.reload()
  await expect(page.getByRole('searchbox').first(), 'the query is restored after a reload').toHaveValue('Thievul')
  await expect(page.locator('.browse-sectfold').first(), 'the box that holds the match is not drawn after a reload').toBeVisible()
  await expect(page.getByText(/^Nothing matches/), 'a search that matches was said to match nothing').toHaveCount(0)
})

/* Holds each boxes read until a search has answered and the page has drawn from it, so the order of the two reads is
 * fixed: the order in which a search with no match leaves no box from the first. Install it just before a load whose
 * address has a `q`. */
async function boxesAfterSearch(page: Page) {
  let searched = gate()
  page.on('response', async (response) => {
    if (!/\/search\?/.test(response.url())) return
    const asked = searched
    try {
      await response.finished()
      await afterPaint(page)
    } catch {
      return /* a reload took the page that asked */
    }
    asked.release()
  })
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    await searched.promise
    await route.fallback()
  })
  return {
    again: () => {
      searched = gate()
    },
  }
}

/* What a search that matches nothing draws, however the text got there. */
async function expectNothingMatches(page: Page, how: string) {
  await expect(page.getByText(/^Nothing matches/), `${how}: the page does not say that nothing matches`).toHaveCount(1)
  await expect(page.getByRole('searchbox').first(), `${how}: the search box does not hold the text`).toHaveValue('zzzzqq')
  await expect(page.locator('.browse-filterbar'), `${how}: the filter bar is not drawn`).toBeVisible()
  await expect(page.locator('.browse-body-loading'), `${how}: the loading shapes are still there`).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Clear the search' }), `${how}: no press clears the search`).toHaveCount(1)
  await expect(page.getByText(/No boxes yet|No cards captured yet/), `${how}: the store was called empty`).toHaveCount(0)
}

for (const width of [1440, 820]) {
  test(`a search in the address that matches nothing draws the page, and clearing it opens a box, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    let searched!: Awaited<ReturnType<typeof boxesAfterSearch>>
    await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, {
      route: `${VIEW_ROUTE}?q=zzzzqq`,
      settle: VIEW,
      beforeGoto: async () => {
        searched = await boxesAfterSearch(page)
      },
    })
    await expectNothingMatches(page, 'opened by its address')

    /* The box's own read is held, so the pane is seen while it is out. */
    const box = gate()
    await page.route(/\/inventory\/\d+$/, async (route) => {
      await box.promise
      await route.fallback()
    })
    await page.getByRole('button', { name: 'Clear the search' }).click()
    await expect(page.locator('.browse-side [aria-busy="true"]').first(), 'the card pane shows no sign of loading while the box is read').toBeVisible()
    box.release()
    await expect(page.locator('.browse-sectfold').first(), 'clearing the search opens no box').toBeVisible()
    const opened = await page.locator('.browse-map .boxops-identity').innerText()

    await page.getByRole('searchbox').first().fill('zzzzqq')
    await expectNothingMatches(page, 'typed by hand')

    await expect.poll(() => page.evaluate(() => location.hash), { message: 'the query reaches the hash' }).toContain('zzzzqq')
    searched.again()
    await page.reload()
    await expectNothingMatches(page, 'reloaded')

    await page.goto(VIEW_ROUTE)
    await page.reload()
    await expect(page.locator('.browse-map .boxops-identity'), 'clearing opened another box than a visit with no search').toHaveText(opened, { useInnerText: true })
  })
}

/* The same empty list of boxes, reached with no search: a filter no box holds, and a box in the address that is gone. */
for (const [what, query] of [
  ['a filter that no box holds', 'game=pokemon&set=Unleashed'],
  ['a box that is gone', 'box=99'],
] as const) {
  test(`an address with ${what} draws the page, not its loading shapes`, async ({ page }) => {
    await open(page, facetBoxes(), STORE, () => PRICING, SALE, { route: `${VIEW_ROUTE}?${query}`, settle: VIEW })

    await expect(page.getByRole('searchbox').first(), 'the search box is not drawn').toBeVisible()
    await expect(page.locator('.browse-body-loading'), 'the loading shapes are still there').toHaveCount(0)
    await expect(page.getByText(/No boxes yet|No cards captured yet/), 'the store was called empty').toHaveCount(0)
    if (query.startsWith('game=')) {
      await expect(page.getByText('Nothing matches the filter', { exact: true }), 'the page does not say that the filter matches nothing').toBeVisible()
      await expect(page.getByText('No card matches the game, set or rarity chosen.'), 'the page does not say why').toBeVisible()
      await expect(page.getByRole('button', { name: 'Show sold cards' }), 'sold cards were offered where none matches').toHaveCount(0)
      await page.getByRole('button', { name: 'Clear the filter', exact: true }).click()
      await expect(page.locator('.browse-map .boxops-identity'), 'clearing the filter opens no box').toBeVisible()
    }
  })
}

/* The facet store with one more card in box 1, the only card of its set, and sold. `countedGone` is what the boxes read
 * says of it: false is a boxes read from before the sale. */
function withSoldSet(countedGone: boolean) {
  const boxes = facetBoxes()
  boxes.facet_cells.push({ box: 1, game: 'riftbound', set: 'Origins', rarity: 'Rare', gone: countedGone, count: 1 })
  const sold = card({
    index: 3,
    state: 'sold',
    name: 'Fury Rune',
    sku: 'CR-OGN-003',
    section: 1,
    sectionStart: 1,
    sectionEnd: 3,
    box: 1,
    boxName: 'Riftbound box',
    boxTotal: 3,
    game: 'riftbound',
    setName: 'Origins',
    catalogRarity: 'Rare',
  })
  return { boxes, store: { ...FACET_STORE, cards: { ...FACET_CARDS, '1/3': sold } } }
}

test('a filter whose matching cards have all sold says none is in stock, and offers them', async ({ page }) => {
  const { boxes, store } = withSoldSet(true)
  await open(page, boxes, store, () => PRICING, SALE, { route: `${VIEW_ROUTE}?set=Origins`, settle: VIEW, hideSold: null })

  await expect(page.getByText('Nothing that matches is in stock', { exact: true }), 'sold matches were said to match nothing').toBeVisible()
  await expect(page.getByText('Every card that matches the filter is sold, retired or moved.'), 'the page does not say why').toBeVisible()

  await page.getByRole('button', { name: 'Show sold cards' }).click()
  await expect(page.locator('.browse-map .boxops-identity'), 'showing sold cards opens no box').toContainText('Riftbound box')
})

test('a filter picked by hand that no box holds does not call the open box empty', async ({ page }) => {
  await open(page, facetBoxes, FACET_STORE, () => PRICING, SALE, { route: `${VIEW_ROUTE}?box=1` })
  await expect(page.locator('.browse-map .boxops-identity'), 'no box is open before the pick').toContainText('Riftbound box')

  await pickFacet(page, 'Set', 'Unleashed')
  await pickFacet(page, 'Game', 'Pokémon')

  await expect(page.getByText('Nothing matches the filter', { exact: true }), 'the page does not say that the filter matches nothing').toBeVisible()
  await expect(page.getByText(/^Nothing in .+ yet$/), 'a box that holds cards was called empty').toHaveCount(0)
  await expect(page.getByText('Nothing here matches the filter'), 'the box list says it a second time').toHaveCount(0)
})

test('an open box with every match of the filter sold is not called empty', async ({ page }) => {
  const { boxes, store } = withSoldSet(false)
  await open(page, boxes, store, () => PRICING, SALE, { route: `${VIEW_ROUTE}?box=1&set=Origins`, settle: VIEW, hideSold: null })

  const pane = page.locator('.browse-side .bn-panel')
  await expect(pane.getByText('Choose another box', { exact: true }), 'the card pane does not ask for another box').toBeVisible()
  /* Soft, so the box list is judged in the same run. */
  await expect.soft(pane.getByText('Choose another box on the left.', { exact: true }), 'the pane does not say where the other boxes are').toBeVisible()

  const list = page.locator('.browse-map .browse-empty')
  await expect(list.getByText('Nothing that matches is in stock', { exact: true }), 'sold matches in the open box were said to match nothing').toBeVisible()
  await expect(list.getByText('Every card in Riftbound box that matches the filter is sold, retired or moved.'), 'the box list does not say why').toBeVisible()
  await expect(page.getByText(/^Nothing in .+ yet$/), 'a box that holds cards was called empty').toHaveCount(0)

  await list.getByRole('button', { name: 'Show sold cards' }).click()
  await expect(page.locator('.browse-hero-name'), 'showing sold cards does not show the card').toContainText('Fury Rune')
})

test('a search in the address while the boxes are unread keeps the unread notice', async ({ page }) => {
  await page.route(/\/search\?/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ query: 'zzzzqq', groups: [] }) }),
  )
  await openBare(
    page,
    (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }),
    { route: `${VIEW_ROUTE}?q=zzzzqq`, view: VIEW },
  )

  await expect(page.getByText('Could not read your boxes'), 'the unread notice is gone').toBeVisible()
  await expect(page.getByText(/^Nothing matches|No boxes yet/), 'unread boxes were called empty or without a match').toHaveCount(0)
})

/* `TWO_BOXES` with `count` sections in the box a card is moved to, so the Move dialog lists that many rows. */
function sectionedTarget(count: number) {
  const sections = Array.from({ length: count }, (_, at) => at + 1)
  return {
    boxes: TWO_BOXES.boxes.map((box) =>
      box.box === 7
        ? { ...box, sections, sections_detail: sections.map((n) => ({ section: n, start: n, end: n, count: 1, div: String(n) })), layout_token: 'tok-7-a' }
        : box,
    ),
  }
}

/** Opens the Move or Retire dialog of one card. Move has the box picked, so its section rows are listed. */
async function openCopyDialog(page: Page, panel: 'Move' | 'Retire', sections: number) {
  await open(page, sectionedTarget(sections))
  const row = panel === 'Move' ? page.locator('.card-locations-row.is-current') : copyRow(page, CARD_1)
  await row.getByRole('button', { name: panel, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`^${panel}`) })
  await expect(dialog).toBeVisible()
  if (panel === 'Move') {
    await dialog.locator('.bn-pick').click()
    await page.locator('.bn-pick-opt', { hasText: 'ME01 spares' }).click()
    await expect(dialog.locator('.bn-section-pick-item')).toHaveCount(sections)
  }
  return dialog
}

/* A SHORT DIALOG CENTERED IN A NARROW WINDOW REACHES THE TOAST CORNER TOO: its foot presses sit at the right. A toast may
 * stand over the body, so each press there (a Retire reason, a section row) must scroll clear of it. */
for (const panel of ['Move', 'Retire'] as const) {
  for (const size of [
    { width: 1180, height: 820 },
    { width: 820, height: 800 },
    { width: 820, height: 1180 },
    { width: 1440, height: 900 },
    { width: 1440, height: 800 },
  ]) {
    test(`refusal toasts that stay neither cover nor move the ${panel} dialog’s title and buttons, at ${size.width}x${size.height}`, async ({ page }) => {
      await setViewport(page, size)
      const dialog = await openCopyDialog(page, panel, 9)
      const buttons = await dialog.locator('.inv-dialog-foot button').all()
      expect(buttons.length, `the ${panel} dialog has no foot button to read`).toBeGreaterThan(0)
      const controls: Control[] = [
        ['the title', dialog.locator('.inv-dialog-title')],
        ...buttons.map((at, i): Control => [`foot button ${i + 1}`, at]),
      ]
      const presses = await dialog.locator(panel === 'Move' ? '.bn-section-pick-item' : '.inventory-retire-reason').all()
      expect(presses.length, `the ${panel} dialog has no press in its body to read`).toBeGreaterThanOrEqual(5)
      /* A Retire reason is a plain button. One toast covers none of them, and on a tall window three cover none. */
      const reasons = panel === 'Retire' ? presses.map((at, i): Control => [`reason ${i + 1}`, at]) : []
      const before = await toastsComeAndKeepClear(page, controls, size.height === 1180 ? { 1: reasons, 3: reasons } : { 1: reasons })
      for (const [at, press] of presses.entries()) {
        expect
          .soft(await canBeScrolledClear(dialog.locator('.inv-dialog-body'), press), `no scroll of the body gets press ${at + 1} of ${presses.length} out from under a toast`)
          .toBe(true)
      }
      await dismissToasts(page)
      expect.soft(await placesOf(controls), 'dismissing the toasts moved a control of the dialog').toEqual(before)
      /* The line over the foot takes its pixel from the foot's own padding, so the foot is no taller. */
      const foot = await dialog.locator('.inv-dialog-foot').evaluate((el) => {
        const style = getComputedStyle(el)
        return {
          line: style.borderTopWidth,
          overPresses: parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop),
          token: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bn-3')),
        }
      })
      expect.soft(foot.line, 'the foot has no line between it and the scrolling body').toBe('1px')
      expect.soft(foot.overPresses, 'the foot’s line made the foot taller').toBe(foot.token)
      /* The same line under the head, so words scrolled out of the body do not read as printed over the title. Its pixel
         comes out of the body's top padding, so the body's first line stands where it did. */
      const head = await dialog.evaluate((el) => {
        const under = getComputedStyle(el.querySelector('.inv-dialog-head')!)
        const body = getComputedStyle(el.querySelector('.inv-dialog-body')!)
        return {
          line: under.borderBottomWidth,
          overBody: parseFloat(under.borderBottomWidth) + parseFloat(body.paddingTop),
          token: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bn-4')),
        }
      })
      expect.soft(head.line, 'the head has no line between it and the scrolling body').toBe('1px')
      expect.soft(head.overBody, 'the head’s line moved what the body holds').toBe(head.token)
      await everyStackHidesNothingItNeedNot(page, dialog)
    })
  }
}

/* At these sizes the window has no 250 px free beside the dialog, so the stack stands over it. */
for (const size of [
  { width: 1024, height: 768 },
  { width: 820, height: 800 },
]) {
  test(`a Move dialog taller than the window keeps Cancel and Move out from under standing toasts, at ${size.width}x${size.height}`, async ({ page }) => {
    await setViewport(page, size)
    const dialog = await openCopyDialog(page, 'Move', 16)
    const body = dialog.locator('.inv-dialog-body')
    await settleAnimations(page)
    const overflows = (el: Element) => el.scrollHeight > el.clientHeight
    expect((await dialog.evaluate(overflows)) || (await body.evaluate(overflows)), '16 sections do not make the dialog taller than the window').toBe(true)
    for (let n = 0; n < 3; n += 1) await raiseRefusal(page)

    /* To the end, by whichever of the two scrolls. The stack is placed before this and is not placed again by a scroll. */
    for (const scroller of [dialog, body]) await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight))
    const foot: Control[] = ['Cancel', 'Move'].map((name): Control => [name, dialog.getByRole('button', { name, exact: true })])
    for (const [name, at] of foot) await expect.soft(at, `${name} is not in the window`).toBeInViewport({ ratio: 1 })
    expect.soft(await covered(page, foot), 'standing toasts cover these foot buttons').toEqual([])
    expect.soft(await canBeScrolledClear(body, dialog.locator('.bn-section-pick-item').last()), 'no scroll of the body gets the last section row out from under a toast').toBe(true)

    /* Tab brings a row into the body's view and no further, and the stack stands in that view. The section rows are one
       Tab stop, the picked row, so a row that stands under a toast is picked first. */
    /* The card block stands over the rows, so the body scrolls until the picked row is whole in its view and under a
       toast. The pick comes first: it moves the stack. */
    await dialog.evaluate((el) => (el.scrollTop = 0))
    const under = 6
    const row = dialog.locator('.bn-section-pick-item').nth(under - 1)
    /* A click in the page: the toast is in the way of a pointer's. */
    await row.evaluate((el) => (el as HTMLElement).click())
    await expect(row).toHaveAttribute('aria-checked', 'true')
    await settleAnimations(page)
    const standsUnder = async () =>
      (await row.evaluate((el) => {
        const view = el.closest('.inv-dialog-body')!.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        return box.top >= view.top && box.bottom <= view.bottom
      })) && (await covered(page, [[`section row ${under}`, row]])).length > 0
    const end = await body.evaluate((el) => el.scrollHeight - el.clientHeight)
    let found = false
    for (let top = 0; !found && top <= end + 9; top += 10) {
      await body.evaluate((el, to) => (el.scrollTop = to), top)
      found = await standsUnder()
    }
    expect(found, 'no scroll of the body stands the picked row under a toast, so Tab has nothing to scroll clear').toBe(true)
    /* With no scroll of its own, so the row is still under the toast when Tab reaches it, and the browser moves nothing. */
    await dialog.locator('.bn-pick').evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }))
    expect(await standsUnder(), 'the focus on the pick moved the row clear before Tab reached it').toBe(true)
    const focused = () => row.evaluate((el) => el === document.activeElement)
    for (let press = 0; press < 6 && !(await focused()); press += 1) await page.keyboard.press('Tab')
    expect(await focused(), 'Tab did not reach the picked section row').toBe(true)
    expect.soft(await covered(page, [[`section row ${under}`, row]]), 'the row took keyboard focus under a toast').toEqual([])
  })
}

/* One cell hides what stands behind its front toast, so a receipt's Undo would be out of reach until the refusal goes. */
for (const [panel, width, height, refusals] of [
  ['Move', 1180, 820, 1],
  ['Move', 820, 1180, 2],
  ['Move', 820, 1180, 3],
  ['Retire', 1180, 820, 1],
  ['Retire', 820, 1180, 3],
] as const) {
  test(`a sale receipt’s Undo takes a click under ${refusals} newer refusals over the ${panel} dialog, at ${width}x${height}`, async ({ page }) => {
    await setViewport(page, { width, height })
    await openCopyDialog(page, panel, 9)
    await settleAnimations(page)
    await raiseReceipt(page)
    for (let n = 0; n < refusals; n += 1) await raiseRefusal(page)
    if (panel === 'Retire' && width === 1180) {
      const card = page.locator('.inventory-retire-card')
      await expect(card, 'the Retire dialog draws no card block').toBeVisible()
      expect.soft(await covered(page, [['the photo, section and card number', card]]), 'standing toasts cover the card being retired').toEqual([])
    }
    /* The refusals share one place in the window's corner and the receipt stands under them, so the dialog is free. */
    if (panel === 'Retire' && height === 1180) {
      const reasons = await page.locator('.inventory-retire-reason').all()
      expect.soft(await covered(page, reasons.map((at, i): Control => [`reason ${i + 1}`, at])), 'standing toasts cover these reasons').toEqual([])
      const shown = page.locator('.bn-toasts .bn-toast-close').last()
      await expect.soft(shown, 'the newest refusal cannot be dismissed').toBeVisible()
    }
    await page.locator('.bn-toasts .bn-toast-receipt button.bn-toast-action').click({ timeout: 3000 })
    expect(await page.evaluate(() => (window as unknown as { undone?: boolean }).undone), 'the click did not reach the receipt’s Undo').toBe(true)
  })
}

/* A toast that goes leaves a Retire reason under the finger, and a reason writes with no confirm. In this short window
 * the window's corner would cover Cancel, so the stack stands over the dialog's reasons. */
for (const [press, raise, target] of [
  ['Undo', (page: Page) => raiseReceipt(page), '.bn-toasts .bn-toast-receipt button.bn-toast-action'],
  ['Dismiss', (page: Page) => raiseRefusal(page), '.bn-toasts .bn-toast-close'],
  ['timeout', (page: Page) => raiseReceipt(page, 5_000), '.bn-toasts .bn-toast-receipt button.bn-toast-action'],
] as const) {
  const title =
    press === 'timeout'
      ? 'a press where a toast has just timed out by itself reaches the Retire reason under it'
      : `a second press where the last toast’s ${press} stood does not reach a Retire reason under it`
  test(title, async ({ page }) => {
    await page.clock.install({ time: new Date('2030-01-01T10:00:00') })
    await setViewport(page, { width: 820, height: 640 })
    const dialog = await openCopyDialog(page, 'Retire', 9)
    await settleAnimations(page)
    await page.clock.pauseAt(new Date('2030-01-01T10:05:00'))
    /* The presses that reach a reason are counted and stopped, so none of them writes. */
    await page.evaluate(() => {
      const held = window as unknown as { reasonPresses: number }
      held.reasonPresses = 0
      document.addEventListener(
        'click',
        (event) => {
          if (!(event.target as Element).closest('.inventory-retire-reason')) return
          event.stopPropagation()
          held.reasonPresses += 1
        },
        true,
      )
    })
    const reached = () => page.evaluate(() => (window as unknown as { reasonPresses: number }).reasonPresses)
    await raise(page)
    const button = (await page.locator(target).boundingBox())!
    const x = button.x + button.width / 2
    const y = button.y + button.height / 2
    const under = await dialog.locator('.inv-dialog-body').evaluate(
      (body, at) => {
        const reason = [...body.querySelectorAll('.inventory-retire-reason')]
          .filter((el) => el.getBoundingClientRect().left < at.x && el.getBoundingClientRect().right > at.x)
          .at(-1)
        if (reason === undefined) return false
        const before = reason.getBoundingClientRect()
        body.scrollTop += before.top + before.height / 2 - at.y
        const now = reason.getBoundingClientRect()
        return now.top < at.y && now.bottom > at.y
      },
      { x, y },
    )
    expect(under, `no Retire reason could be put under the ${press} press, so nothing is tested`).toBe(true)
    /* Nobody pressed a toast that timed out, so no second press of the same hand is coming. */
    if (press === 'timeout') {
      /* In two steps, so the stack draws the toast leaving before its box goes. */
      await page.clock.runFor(5_050)
      await expect(page.locator('.bn-toasts .bn-toast[data-leaving]'), 'the toast has not timed out').toHaveCount(1)
      await page.clock.runFor(250)
      await expect(page.locator('.bn-toasts .bn-toast'), 'the toast has not timed out').toHaveCount(0)
      await page.mouse.click(x, y)
      expect(await reached(), 'the press was lost where the timed-out toast had stood').toBe(1)
      return
    }
    await page.mouse.click(x, y)
    await page.clock.runFor(300)
    await expect(page.locator('.bn-toasts .bn-toast'), 'the pressed toast has not left').toHaveCount(0)
    await page.mouse.click(x, y)
    expect.soft(await reached(), 'the second press reached a Retire reason').toBe(0)
    await page.clock.runFor(400)
    await page.mouse.click(x, y)
    expect(await reached(), 'the place where the toast stood still takes the presses').toBe(1)
  })
}

/* A faded toast keeps a blank box, which over a dialog would lift the standing toasts over more of it. The box goes with
 * the next toast. Until then it keeps its row, also when the dialog grows with no press, so no refusal moves. In the short
 * window a place anew would follow the grown dialog, though the old place still covers no title, foot press or Undo. */
/* `line` is what the dialog's body grows by. With none given, it grows just enough that the Cancel button, moved down by
 * half the growth, ends a pixel above the top refusal: under the blank box, and under no message that is drawn. */
for (const { size, refusals, line } of [
  { size: { width: 820, height: 1180 }, refusals: 3, line: 40 },
  { size: { width: 820, height: 820 }, refusals: 3, line: 40 },
  { size: { width: 820, height: 820 }, refusals: 1, line: undefined },
]) test(`a receipt that expired over the Retire dialog keeps its row as the dialog grows, until a new refusal drops it, with ${refusals} ${refusals === 1 ? 'refusal' : 'refusals'} at ${size.width}x${size.height}`, async ({ page }) => {
  await page.clock.install({ time: new Date('2030-01-01T10:00:00') })
  await setViewport(page, size)
  const dialog = await openCopyDialog(page, 'Retire', 9)
  await settleAnimations(page)
  /* With several refusals over an older receipt, the receipt stands apart in a row of its own. With one refusal the
     receipt is the newer of the two, in front of it in one cell, and stands the higher. */
  if (refusals === 1) await raiseRefusal(page)
  await raiseReceipt(page, 60_000)
  for (let n = 1; n < refusals; n += 1) await raiseRefusal(page)
  if (refusals > 1) {
    await raiseRefusal(page)
    await expect(page.locator('.bn-toasts .bn-toast-receipt'), 'the receipt does not stand apart, so no row can be lost').toHaveAttribute('data-apart')
  } else {
    await expect(page.locator('.bn-toasts[data-cell]'), 'the stack is not one cell, so the blank box would not stand just over the refusal').toHaveCount(1)
  }
  await page.clock.runFor(61_000)
  await expect(page.locator('.bn-toasts .bn-toast[data-leaving]'), 'the receipt did not expire and keep its box').toHaveCount(1)
  await settleAnimations(page)

  const refusal: Control[] = [['the newest refusal', page.locator('.bn-toasts .bn-toast-refusal').last()]]
  const before = await placesOf(refusal)
  const close = (await page.locator('.bn-toasts .bn-toast-refusal .bn-toast-close').last().boundingBox())!
  const height = (await dialog.boundingBox())!.height
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  const foot = async () => {
    const at = (await cancel.boundingBox())!
    return at.y + at.height
  }
  /* The stack's own box, which holds the blank box where it was laid out: the fade leaves it drawn lower. */
  const column = (await page.locator('.bn-toasts').boundingBox())!
  const top = (await page.locator('.bn-toasts .bn-toast-refusal').last().boundingBox())!.y
  const grow = line ?? Math.max(4, Math.floor(2 * (top - 1 - (await foot()))))
  /* What a late read does: the body gains a line, or a few pixels, and no one has pressed anything. */
  await dialog.locator('.inv-dialog-body').evaluate(
    (body, [tall, asLine]) => {
      if (!asLine) {
        body.style.paddingBottom = `${Number.parseFloat(getComputedStyle(body).paddingBottom) + tall}px`
        return
      }
      const added = document.createElement('p')
      added.style.height = `${tall}px`
      added.textContent = 'One more line, read after the dialog opened.'
      body.append(added)
    },
    [grow, line !== undefined] as const,
  )
  await afterPaint(page)
  await settleAnimations(page)
  expect((await dialog.boundingBox())!.height, 'the dialog did not grow, so the stack had no cause to move').toBeGreaterThan(height)
  if (line === undefined) {
    expect(await foot(), 'the grown dialog does not put Cancel under the blank box, so nothing is tested').toBeGreaterThan(column.y)
    expect(await foot(), 'the grown dialog puts Cancel under the refusal itself, so the refusal may rightly move').toBeLessThanOrEqual(top)
  }
  expect.soft(await placesOf(refusal), 'the refusal moved with no press').toEqual(before)
  await page.mouse.click(close.x + close.width / 2, close.y + close.height / 2)
  await expect(page.locator('.bn-toasts .bn-toast-refusal:not([data-leaving])'), 'a press on the place of its X did not close the refusal').toHaveCount(refusals - 1)
  /* Its fade runs out, so the next toast finds its box blank too. */
  await page.clock.runFor(300)

  await raiseRefusal(page)
  await expect(page.locator('.bn-toasts .bn-toast'), 'a blank box still stands in the stack').toHaveCount(refusals)
})

/* The kept place has a limit: a title that grows under the stack with no press moves the stack off it. */
test('a title of the Retire dialog that grows under the standing refusals with no press is uncovered', async ({ page }) => {
  await setViewport(page, { width: 820, height: 820 })
  const dialog = await openCopyDialog(page, 'Retire', 9)
  await settleAnimations(page)
  for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
  const title = dialog.locator('h2')
  const top = (await page.locator('.bn-toasts .bn-toast-refusal').last().boundingBox())!.y
  /* What a long name read late does. */
  await title.evaluate((el, under) => {
    el.style.minHeight = `${under - el.getBoundingClientRect().top + 40}px`
  }, top)
  await afterPaint(page)
  await settleAnimations(page)
  expect((await title.boundingBox())!.height, 'the title did not grow, so nothing is tested').toBeGreaterThan(60)
  expect(await covered(page, [['the title', title]]), 'the stack stayed on the title').toEqual([])
})

/* Above the foot the kept place has a second limit: a body that grows with no press brings its choices under the stack. */
test('a body of the Retire dialog that grows under the standing refusals above its foot, with no press, keeps every choice uncovered', async ({ page }) => {
  await setViewport(page, { width: 820, height: 820 })
  const dialog = await openCopyDialog(page, 'Retire', 9)
  await settleAnimations(page)
  for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
  await expect(page.locator('.bn-toasts[data-over]'), 'the refusals do not stand above the foot, so nothing is tested').toHaveCount(1)
  const choices = (await dialog.locator('.inventory-retire-reason').all()).map((at, n): Control => [`reason ${n + 1}`, at])
  expect(choices.length, 'the Retire dialog has no choice to read').toBeGreaterThan(0)
  expect(await covered(page, choices), 'the refusals cover a choice before the dialog grows').toEqual([])
  const height = (await dialog.boundingBox())!.height
  /* What a long read that lands late does. */
  await dialog.locator('.inv-dialog-body').evaluate((body) => {
    body.style.paddingBottom = `${Number.parseFloat(getComputedStyle(body).paddingBottom) + 160}px`
  })
  await afterPaint(page)
  await settleAnimations(page)
  expect((await dialog.boundingBox())!.height, 'the dialog did not grow, so nothing is tested').toBeGreaterThan(height)
  expect(await covered(page, choices), 'the refusals stayed, and the grown dialog put these choices under them').toEqual([])
})

/* The answer to an Undo takes the row its receipt left. Dropping that row from under the refusals would move each of them
 * down, and put the answer in front of them. A receipt pressed in the one cell takes its answer in the cell: an answer
 * that stands apart from it would push the cell, and each refusal in it, up. */
for (const order of [
  { layout: 'apart', title: '', size: { width: 820, height: 1180 } },
  { layout: 'cell', title: ', also from the one cell', size: { width: 820, height: 820 } },
] as const) {
  test(`the toast that answers an Undo over the Retire dialog moves no standing refusal and covers none${order.title}`, async ({ page }) => {
    await setViewport(page, order.size)
    await openCopyDialog(page, 'Retire', 9)
    await settleAnimations(page)
    const receipt = page.locator('.bn-toasts .bn-toast-receipt')
    const raise = () => raiseReceipt(page, 600_000, 'Sale undone')
    if (order.layout === 'apart') await raise()
    for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
    if (order.layout === 'cell') await raise()
    if (order.layout === 'apart') {
      await expect(receipt, 'the receipt does not stand apart, so no row can be lost').toHaveAttribute('data-apart')
    } else {
      await expect(page.locator('.bn-toasts[data-cell]'), 'the stack is not one cell, so no press is made in one').toHaveCount(1)
      await expect(receipt, 'the receipt stands apart, not in the cell').not.toHaveAttribute('data-apart')
    }
    const refusals = page.locator('.bn-toasts .bn-toast-refusal')
    const standing: Control[] = [0, 1, 2].map((at): Control => [`refusal ${at + 1}`, refusals.nth(at)])
    const before = await placesOf(standing)
    await receipt.locator('button.bn-toast-action').click()
    const answer = page.locator('.bn-toasts .bn-toast-ok', { hasText: 'Sale undone' })
    await expect(answer).toBeVisible()
    await settleAnimations(page)
    await afterPaint(page)
    expect.soft(await placesOf(standing), 'a refusal moved when the Undo was answered').toEqual(before)
    /* In the cell the answer is in front, as the receipt was. */
    if (order.layout === 'cell') return
    const [said, held] = [(await answer.boundingBox())!, (await refusals.last().boundingBox())!]
    const overlap = said.y < held.y + held.height && said.y + said.height > held.y && said.x < held.x + held.width && said.x + said.width > held.x
    expect.soft(overlap, 'the answer to the Undo stands on the newest refusal').toBe(false)
  })
}

test('the stack goes back to the free corner when the window grows, and a dismissed toast leaves the next in its place', async ({ page }) => {
  await setViewport(page, { width: 1180, height: 820 })
  await openCopyDialog(page, 'Move', 9)
  await settleAnimations(page)
  for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
  const stack = page.locator('.bn-toasts')
  const placed = () => stack.evaluate((el) => [el.hasAttribute('data-over'), el.hasAttribute('data-beside'), el.hasAttribute('data-cell'), el.getAttribute('style') ?? ''])
  expect((await placed()).slice(0, 3), 'the stack is a plain corner column at 1180x820, so the resize tests nothing').not.toEqual([false, false, false])
  const held = await placed()
  const next: Control[] = [['the next toast', page.locator('.bn-toasts .bn-toast').nth(1)]]
  const before = await placesOf(next)
  await page.locator('.bn-toasts .bn-toast-close').last().click()
  /* A dismissed toast keeps its box until every toast has faded, so it is counted as gone by its mark. */
  await expect(page.locator('.bn-toasts .bn-toast:not([data-leaving])')).toHaveCount(2)
  await settleAnimations(page)
  expect.soft(await placed(), 'a dismissed toast moved the stack to another place').toEqual(held)
  expect.soft(await placesOf(next), 'the next toast moved when the one over it was dismissed').toEqual(before)

  await setViewport(page, { width: 1440, height: 900 })
  await expect.poll(async () => (await placed()).slice(0, 3), { message: 'the stack did not go back to a column in the corner' }).toEqual([false, false, false])
  const gap = await stack.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const usable = document.querySelector('.bn-scrim')!.getBoundingClientRect()
    return Math.max(usable.right - r.right, usable.bottom - r.bottom)
  })
  expect(gap, 'the stack does not stand in the window’s corner').toBeLessThanOrEqual(24)
})

/* An arrow key moves the focus along the section rows, and the browser brings each into the body's view, where the
 * stack stands. A pointer press must scroll nothing: the row is already under the finger. */
for (const size of [
  { width: 1024, height: 768 },
  { width: 820, height: 800 },
]) {
  test(`ArrowDown through the Move dialog’s section rows leaves no focused row under the stack, at ${size.width}x${size.height}`, async ({ page }) => {
    await setViewport(page, size)
    const dialog = await openCopyDialog(page, 'Move', 9)
    const body = dialog.locator('.inv-dialog-body')
    await settleAnimations(page)
    for (let n = 0; n < 3; n += 1) await raiseRefusal(page)
    await expect(page.locator('.bn-toasts[data-over]'), 'the stack does not stand over the Move dialog, so no row can be under it').toHaveCount(1)
    const rows = dialog.locator('.bn-section-pick-item')
    const focusedRow = () => rows.evaluateAll((all) => all.findIndex((el) => el === document.activeElement))
    await dialog.locator('.bn-pick').focus()
    for (let press = 0; press < 6 && (await focusedRow()) === -1; press += 1) await page.keyboard.press('Tab')
    expect(await focusedRow(), 'Tab did not reach the section rows').not.toBe(-1)
    const seen = new Set<number>()
    for (let press = 0; press < 9; press += 1) {
      await page.keyboard.press('ArrowDown')
      await afterPaint(page)
      const at = await focusedRow()
      expect(at, 'an arrow key took the focus off the section rows').not.toBe(-1)
      seen.add(at)
      expect.soft(await covered(page, [[`section row ${at + 1}`, rows.nth(at)]]), 'a focused row is under the stack').toEqual([])
    }
    expect(seen.size, 'the arrow keys did not reach each of the nine rows').toBe(9)

    /* The pointer: a row is scrolled half under the stack, then pressed on the half that shows. */
    await body.evaluate((el) => (el.scrollTop = 0))
    const top = await page.locator('.bn-toasts').evaluate((el) => Math.min(...[...el.children].map((toast) => toast.getBoundingClientRect().top)))
    const half = await rows.evaluateAll((all, cover) => {
      const scroller = all[0]!.closest('.inv-dialog-body')!
      const at = all.findIndex((el) => el.getBoundingClientRect().top >= cover)
      if (at === -1) return -1
      const r = all[at]!.getBoundingClientRect()
      scroller.scrollTop += r.top + r.height / 2 - cover
      return at
    }, top)
    const box = (await rows.nth(Math.max(half, 0)).boundingBox())!
    expect(box.y < top && box.y + box.height > top, 'no section row could be put half under the stack').toBe(true)
    const scrolled = await body.evaluate((el) => el.scrollTop)
    await page.mouse.click(box.x + 8, box.y + 4)
    await afterPaint(page)
    expect.soft(await body.evaluate((el) => el.scrollTop), 'a pointer press scrolled the body under the finger').toBe(scrolled)
  })
}

/* In one cell an older toast taller than the front one would stand out above it, its text cut through. */
test('an older, taller toast does not stand out above a newer, shorter one over the Move dialog', async ({ page }) => {
  await setViewport(page, { width: 1024, height: 768 })
  await openCopyDialog(page, 'Move', 9)
  await settleAnimations(page)
  await raiseRefusal(page)
  await raiseRefusal(page, '')
  await expect(page.locator('.bn-toasts'), 'the toasts do not share one cell, so nothing is tested').toHaveCSS('display', 'grid')
  const [older, front] = await page
    .locator('.bn-toasts .bn-toast')
    .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top))
  expect(older, 'the older toast reaches above the front one').toBeGreaterThanOrEqual((front ?? Number.NaN) - 1)
})

/* CARD DETAILS SAY TRUE FACTS. A card with a SKU is the printing its SKU names: the server sends it as `listing.finish`
 * beside the listing's name and number (`_listing_decoration`). The finish claim speaks only for a card with no SKU. */
const skuPrinting = (key: '2/1', finish: string | null, printing: string | null): Cards[string] =>
  ({
    ...CARDS[key]!,
    metadata_finish: finish,
    listing: { name: 'Thievul', number: '090', printed_total: '132', finish: printing },
    listing_differs: false,
    reading_differs: false,
  }) as unknown as Cards[string]

const finishFact = (page: Page) => page.locator('.browse-fact').filter({ has: page.locator('dt', { hasText: /^Finish$/ }) }).locator('dd')

test('a card whose SKU is a Foil printing says Foil in its head, and Claims says no finish was claimed', async ({ page }) => {
  const cards: Cards = { ...CARDS, '2/1': skuPrinting('2/1', null, 'Foil') }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await expect(page.locator('.browse-fact', { hasText: /^SKU/ }), 'control: the card has its SKU').toContainText('8937370')

  await expect(page.locator('.browse-hero-sub').getByText('Foil', { exact: true }), 'the head draws no Foil pill').toBeVisible()
  await expect(finishFact(page), 'Claims says a finish that was never claimed').toHaveText('none recorded')
})

test('a finish claim that the SKU does not bear out draws no finish pill, and Claims still says it', async ({ page }) => {
  const cards: Cards = { ...CARDS, '2/1': skuPrinting('2/1', 'reverse_holo', null) }
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await expect(page.locator('.browse-fact', { hasText: /^SKU/ }), 'control: the card has its SKU').toContainText('8937370')

  await expect(page.locator('.browse-hero-sub').getByText('Reverse Holo', { exact: true }), 'the head draws the claim as the finish').toHaveCount(0)
  await expect(finishFact(page), 'Claims lost the recorded claim of a card with a SKU').toHaveText('Reverse Holo')

  /* The allowed case: the card with no SKU still says its claim. */
  await expandAll(page)
  await page.locator('.browse-row').nth(1).click()
  await expect(page.locator('.browse-hero-sub').getByText('Reverse Holo', { exact: true })).toBeVisible()
})

/* `_copy_row` sends `place: null` for a copy whose place will not render (a box whose stored sections do not validate),
 * and keeps the copy in the answer. */
for (const placed of [true, false]) {
  test(`the list of copies draws every copy, when a search copy ${placed ? 'has its place' : 'has no place'}`, async ({ page }) => {
    const search = (query: string) => {
      const answer = searchAnswer(query)
      if (placed) return answer
      const groups = answer.groups.map((group) => ({
        ...group,
        copies: group.copies.map((copy) => (copy.key === '2/3' ? { ...copy, has_photo: false, place: null } : copy)),
      }))
      return { ...answer, groups } as unknown as ReturnType<typeof searchAnswer>
    }
    await open(page, BOXES, { cards: CARDS, search })
    await expect(page.locator('.card-locations-owner .card-locations-row'), 'the two copies are not both listed').toHaveCount(2)
    await expect(page.locator('.browse-hero-name')).toHaveText('Thievul')
    await expect(page.locator('.card-locations-owner')).not.toContainText(/\bnull\b|\bundefined\b|\bNaN\b/)
    await expect(copyRow(page, CARD_1).locator('.position-bar'), 'control: a placed copy draws its bar').toHaveCount(1)
    if (!placed) {
      const lost = page.locator('.card-locations-owner .card-locations-row[data-copy-key="2/3"]')
      await expect.soft(lost, 'the row with no place does not say so').toContainText('Place unknown')
      await expect.soft(lost.locator('.position-bar'), 'a copy that stands in no box draws a bar').toHaveCount(0)
    }
  })
}

/* A sale or a retirement of a copy with no place says the place is unknown. It is not a pooled card. */
for (const act of ['sale', 'retirement'] as const) {
  test(`the ${act} receipt of a copy with no place says place unknown, never pooled`, async ({ page }) => {
    const search = (query: string) => {
      const answer = searchAnswer(query)
      const groups = answer.groups.map((group) => ({
        ...group,
        copies: group.copies.map((copy) => (copy.key === '2/3' ? { ...copy, has_photo: act === 'retirement', place: null } : copy)),
      }))
      return { ...answer, groups } as unknown as ReturnType<typeof searchAnswer>
    }
    await open(page, BOXES, { cards: CARDS, search }, () => PRICING, SALE, {
      retire: () => ({
        status: 200,
        body: { position: '2/3', box: 2, index: 3, undone: false, state: 'retired', previous_state: 'identified', reason: 'damaged', restores_to: 'identified', listing: null, card: null },
      }),
    })
    const lost = page.locator('.card-locations-owner .card-locations-row[data-copy-key="2/3"]')
    if (act === 'sale') {
      await lost.getByRole('button', { name: /^Mark Sold/ }).click()
    } else {
      /* A short wait on each soft claim, so one that fails leaves time for the rest to be read. */
      const soon = { timeout: 2_000 }
      const dialog = page.getByRole('dialog')
      await lost.getByRole('button', { name: 'Move', exact: true }).click()
      await expect.soft(dialog, 'the Move dialog names the copy by its store key').toHaveAccessibleName('Move: place unknown', soon)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await lost.getByRole('button', { name: 'Retire' }).click()
      await expect.soft(dialog, 'the Retire dialog names the copy by its store key').toHaveAccessibleName('Retire: place unknown', soon)
      await expect.soft(dialog.locator('.inventory-confirm-place'), 'the Retire dialog shows the store key as the place').toHaveText('Place unknown', soon)
      await expect.soft(dialog.locator('.position-bar'), 'the Retire dialog draws an empty position bar').toHaveCount(0, soon)
      await expect.soft(dialog.locator('.inventory-confirm-photo'), 'the photograph is described by a store key').toHaveAttribute('alt', 'The card', soon)
      await page.locator('.inventory-retire-reason').first().click()
    }

    const said = receiptToast(page)
    await expect(said, 'the receipt does not say the place is unknown').toContainText(/place unknown/i)
    await expect(said, 'the receipt calls a boxed copy pooled').not.toContainText(/pooled/i)
  })
}

/* A pooled copy's receipt names the card too: "pooled" and a key say which copy, never which card. */
test('the sale receipt of a pooled copy names the card', async ({ page }) => {
  const search = (query: string) => {
    const answer = searchAnswer(query)
    const groups = answer.groups.map((group) => ({
      ...group,
      copies: group.copies.map((copy) => (copy.key === '2/3' ? { ...copy, place: { ...codeCard(3, 'identified').place, index: 3 } } : copy)),
    }))
    return { ...answer, groups } as unknown as ReturnType<typeof searchAnswer>
  }
  await open(page, BOXES, { cards: CARDS, search })
  await page.locator('.card-locations-owner .card-locations-row[data-copy-key="2/3"]').getByRole('button', { name: /^Mark Sold/ }).click()
  const said = receiptToast(page)
  await expect(said, 'control: the receipt says the copy is pooled').toContainText(/pooled/i)
  await expect(said, 'the receipt of a pooled copy names no card').toContainText('Thievul')
})

/** Forty copies of one card in one section, so the list of copies is many times its own height. */
const MANY: Cards = Object.fromEntries(
  Array.from({ length: 40 }, (_, at) => [
    `2/${at + 1}`,
    {
      ...card({ index: at + 1, state: 'identified', name: 'Thievul', sku: '8937370', section: 1, sectionStart: 1, sectionEnd: 40, boxTotal: 40 }),
      cid: `cid-many-${at + 1}`,
    } as Cards[string],
  ]),
)
const MANY_STORE: Store = { cards: MANY, search: (query) => searchAnswer(query, MANY) }
const pageHeight = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight)

test('walking to a copy far down the list does not stretch the page into blank space', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, BOXES, MANY_STORE)
  await expandAll(page)
  const current = page.locator('.card-locations-row.is-current')
  await expect(current.locator('.card-locations-identity')).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')
  await settled(page)
  const first = await pageHeight(page)
  const list = page.locator('.inventory-detail .card-locations-rows')
  expect(await list.evaluate((el) => el.scrollHeight > 3 * el.clientHeight), 'the list is short, so this proves nothing').toBe(true)

  await page.locator('.browse-row').nth(39).click()
  await expect(current.locator('.card-locations-identity')).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 40')
  await settled(page)
  expect(await pageHeight(page), 'the page grew past what it draws').toBeLessThanOrEqual(first + 2)
})

/* A TOAST NAMES A CARD BY ITS NAME AND ITS PLACE, never by its store key or a field's own name. */
async function openCorrectClaims(page: Page) {
  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Correct' }).click()
  await expect(page.locator('.boxops-claims')).toBeVisible()
}

test('the claims receipt names the card and its place, in the editor’s own words', async ({ page }) => {
  await open(page)
  /* `do_put_card` answers with the card's summary; the screen reads the card again and takes nothing from it. */
  await page.route(/\/inventory\/2\/1$/, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ box: 2, index: 1, key: '2/1' }) })
      : route.fallback(),
  )
  await openCorrectClaims(page)
  await page.locator('.boxops-claim-row', { hasText: 'Set Hint' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: 'Set Hint' }).fill('ME02')
  await page.getByRole('button', { name: /^Apply/ }).click()

  const said = page.locator('.bn-toast')
  await expect(said, 'the receipt does not name the card').toContainText('Thievul')
  await expect(said, 'the receipt does not name the place').toContainText('Card 1')
  await expect(said, 'the receipt shows the store key').not.toContainText(/\b2\/1\b/)
  await expect(said, 'the receipt shows a field’s internal name').not.toContainText(/setHint|rarityClaim/)
})

/* The app leads `#/runs?run=` to Review with the Runs sheet open. The address he ends at opens that run on its
 * Match step, so Join Again is on screen with no further press. */
test('the claims receipt of a card that waits for Join Again has a press that opens its run', async ({ page }) => {
  await open(page)
  const run = '2026-09-12-box2-01'
  const waiting = waitingRun(run, '09:05', 1)
  await page.route(/\/inventory\/2\/1$/, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ box: 2, index: 1, key: '2/1', join_again: 1, join_again_runs: [waiting], listing_off: 1 }) })
      : route.fallback(),
  )
  /* The other reads of Review and the runs sheet are not this case's subject: they are refused, so none reaches a
     server. The run's two reads are registered after, so they win. */
  await page.route(/\/pipeline\//, (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }),
  )
  /* Matched and waiting for its price, so the run's own step is not Match. */
  const row = runRow({ run, created_at: waiting.created_at, box: 2, box_name: 'Receipt Run', scope: { box: 2, whole_box: true, cards: null }, phase: 'emit', joined: true, counts: { cards_in: 1, skus: 1 } })
  await page.route(/\/pipeline\/runs$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [row] }) }))
  await page.route(new RegExp(`/pipeline/runs/${run}$`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...row, console: '', files: [], manifest: {} }) }),
  )
  /* Review asks for the listings of its queued card as it opens. The answer offers none. */
  await page.route(/\/review\/2\/1\/catalog/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ box: 2, index: 1, game: 'pokemon', query: '', searched: false, rows: [], found: 0, truncated: false }) }),
  )
  await openCorrectClaims(page)
  await page.locator('.boxops-claim-row', { hasText: 'Set Hint' }).getByRole('switch').check()
  await page.getByRole('textbox', { name: 'Set Hint' }).fill('ME02')
  await page.getByRole('button', { name: /^Apply/ }).click()

  const said = page.locator('.bn-toast', { hasText: 'Claims written' })
  await expect(said).toContainText('1 card waits for Join Again')
  await expect(said, 'the toast does not say that the card came off its listing').toContainText('1 card came off its listing. Misc cards are not listed.')
  const press = said.getByRole('button', { name: /^Open Run/ })
  await expect(press, 'the press does not name the run’s day').toHaveText('Open Run of Sep 12')
  await press.click()
  await expect(page, 'the press did not end at Review with the run and its Match step').toHaveURL(new RegExp(`#/review\\?run=${run}&step=join$`))
  const sheet = page.locator('.review-runs-sheet')
  await expect(sheet.locator('.runs-detail-h'), 'the Runs sheet does not show that run').toContainText('Receipt Run')
  await expect(sheet.locator('.runs-step', { hasText: 'Match' }).locator('.runs-step-head'), 'the Match step is shut').toHaveAttribute('aria-expanded', 'true')
  await expect(sheet.getByRole('button', { name: 'Join Again', exact: true }), 'Join Again is not on screen').toBeInViewport()
})

const pickPhoto = (page: Page) =>
  page.locator('.browse-claims-photo input[type="file"]').setInputFiles({ name: 'again.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) })

test('the new-photo receipt names the card and its place', async ({ page }) => {
  await open(page)
  await page.route(/\/inventory\/2\/1\/photo$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ box: 2, index: 1, key: '2/1' }) }),
  )
  await openCorrectClaims(page)
  await pickPhoto(page)

  const said = page.locator('.bn-toast')
  await expect(said, 'the receipt does not name the card').toContainText('Thievul')
  await expect(said, 'the receipt does not name the place').toContainText('Card 1')
  await expect(said, 'the receipt shows the store key').not.toContainText(/\b2\/1\b/)
})

test('a refused new photo is said once, beside the button that was pressed', async ({ page }) => {
  await open(page)
  const refusal = 'The card at that place is not this one. Nothing was written.'
  await page.route(/\/inventory\/2\/1\/photo$/, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'card_changed', message: refusal } }) }),
  )
  await openCorrectClaims(page)
  await pickPhoto(page)

  await expect(page.locator('.browse-claims-photo'), 'the refusal is not said beside the button').toContainText(refusal)
  await settled(page)
  await expect(page.getByText(refusal), 'the refusal is drawn twice').toHaveCount(1)
})

for (const [label, key] of [['Set Hint', 'set_hint'], ['Note', 'note']] as const) {
  test(`the ${label} field does not take typing that Apply would ignore`, async ({ page }) => {
    const wire = await open(page)
    await openBoxOps(page)
    await page.getByRole('button', { name: /^Claims/ }).click()
    const toggle = page.locator('.boxops-claim-row', { hasText: label }).getByRole('switch')
    const field = page.getByRole('textbox', { name: label })
    await expect(field).toBeVisible()
    await expect(toggle, 'control: the switch starts off').not.toBeChecked()

    /* Either the field is off with its switch, or typing in it turns the switch on. */
    if (await field.isEditable()) {
      await field.fill('ME02')
      await expect(toggle, 'the field took typing and its switch stayed off').toBeChecked()
    }
    await toggle.check()
    await field.fill('ME02')
    await page.getByRole('button', { name: /^Apply to/ }).click()
    await expect.poll(() => wire.find((sent) => sent.method === 'PUT')?.body).toEqual({ [key]: 'ME02' })

    /* Erased text asks for nothing: a row that typing switched on goes off again, so Apply cannot clear it. A row
       whose switch the person pressed stays on when emptied, and Apply still clears it. */
    const [otherLabel, otherKey] = label === 'Note' ? (['Set Hint', 'set_hint'] as const) : (['Note', 'note'] as const)
    const other = page.locator('.boxops-claim-row', { hasText: otherLabel }).getByRole('switch')
    const otherField = page.getByRole('textbox', { name: otherLabel })
    await page.getByRole('button', { name: /^Claims/ }).click()
    await expect(toggle, 'control: the reopened switch starts off').not.toBeChecked()
    await field.fill('ME03')
    await expect(toggle, 'control: typing switched the row on').toBeChecked()
    await field.fill('')
    await expect(toggle, 'erasing the typed text left the switch on').not.toBeChecked()
    await field.fill('   ')
    await expect(toggle, 'spaces alone switched the row on').not.toBeChecked()
    await otherField.fill('x')
    await other.uncheck()
    await other.check()
    await otherField.fill('y')
    await otherField.fill('')
    await expect(other, 'emptying a row switched on by hand switched it off').toBeChecked()
    await page.getByRole('button', { name: /^Apply to/ }).click()
    await expect
      .poll(() => wire.filter((sent) => sent.method === 'PUT')[1]?.body, 'the second Apply did not send the hand-switched clear alone')
      .toEqual({ [otherKey]: null })
  })
}

/* The sheet can be shut while the photo is on its way, so the button that would say the refusal is gone. */
test('a new photo refused after its sheet is shut is said in a toast that names the card', async ({ page }) => {
  await open(page)
  const refusal = 'The card at that place is not this one. Nothing was written.'
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/inventory\/2\/1\/photo$/, async (route) => {
    await held
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'card_changed', message: refusal } }) })
  })
  await openCorrectClaims(page)
  const sent = page.waitForRequest(/\/inventory\/2\/1\/photo$/)
  await pickPhoto(page)
  await sent
  await page.keyboard.press('Escape')
  await expect(page.locator('.browse-claims-photo'), 'control: the sheet is shut').toHaveCount(0)
  release()

  const said = page.locator('.bn-toast')
  await expect(said, 'the refusal is not said').toContainText(refusal)
  await expect(said, 'the refusal does not name the card').toContainText('Thievul')
  await expect(said, 'the refusal does not name the place').toContainText('Card 1')
})

test('a picked photo that cannot be read says so, and that nothing was written', async ({ page }) => {
  const wire = await open(page)
  await openCorrectClaims(page)
  await page.evaluate(() => {
    FileReader.prototype.readAsDataURL = function (this: FileReader) {
      queueMicrotask(() => this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>))
    }
  })
  await pickPhoto(page)

  await expect(page.locator('.browse-claims-photo'), 'the unread photo has no sentence of its own').toContainText(
    'The picked photo could not be read. Nothing was written. Pick it again.',
  )
  expect(wire.filter((call) => call.path.endsWith('/photo'))).toEqual([])
})

/* On a phone the box sheet has two openers. The press named Search lands in the field; the box chip does not. */
for (const opener of ['Search', 'box chip'] as const) {
  test(`the phone ${opener} press ${opener === 'Search' ? 'opens the box sheet at the search field' : 'opens the box sheet without taking the search field'}`, async ({ page }) => {
    await setViewport(page, { width: 390, height: 844 })
    await open(page, BOXES, STORE, () => PRICING, SALE, { settle: '.card-locations-owner' })
    await (opener === 'Search' ? page.getByRole('button', { name: 'Search', exact: true }) : page.locator('.browse-boxchip')).click()
    const sheet = page.locator('.browse-railsheet')
    await expect(sheet).toBeVisible()
    await settled(page)

    const field = sheet.getByPlaceholder('Search')
    await expect(field).toBeVisible()
    if (opener === 'Search') await expect(field, 'the Search press does not focus the field').toBeFocused()
    else await expect(field).not.toBeFocused()
  })
}

/* EACH MESSAGE NAMES THE CARD AND ITS PLACE, and a place that cannot be read is said as that, never as the store key. */
function unreadPlace(cards: Cards, key: string): Cards {
  /* The server draws no flat `label`, `section` or `card` on a row whose place has no label (`_flat_place`). */
  const { label: _label, section: _section, card: _card, ...held } = cards[key]!
  return { ...cards, [key]: { ...held, place: { ...held.place, label: null } } as unknown as Cards[string] }
}

test('a card with no readable place has its photograph read out as place unknown, never a store key', async ({ page }) => {
  const cards = unreadPlace(CARDS, '2/1')
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await expect(page.getByRole('img', { name: /place unknown/i }).first(), 'the photograph is not read out as place unknown').toBeAttached()
  await expect(page.getByRole('img', { name: /store key/i }), 'the photograph is read out as a store key').toHaveCount(0)
})

for (const [press, title] of [['Correct', 'Correct Claims'], ['Delete', 'Delete Thievul?']] as const) {
  test(`the ${press} sheet of a card with no readable place says place unknown, never the store key`, async ({ page }) => {
    const cards = unreadPlace(CARDS, '2/1')
    await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
    await page.getByRole('button', { name: 'Actions' }).click()
    await page.getByRole('menuitem', { name: press }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: title })).toBeVisible()
    await expect.soft(sheet.locator('.bn-eyebrow').first(), 'the sheet does not say that the place is unknown').toHaveText('Place unknown')
    await expect.soft(sheet, 'the sheet shows the store key').not.toContainText('2/1')
  })
}

test('a move whose old and new places cannot be read says place unknown in its receipt, never the store key', async ({ page }) => {
  const cards = unreadPlace(ELSEWHERE, '2/1')
  await open(page, TWO_BOXES, { cards, search: (query) => searchAnswer(query, cards) }, () => PRICING, SALE, {
    route: '/#/inventory?box=2',
    move: () => ({ status: 200, body: { moved: '2/1', to: '7/41', box: 2, index: 1, new_box: 7, new_index: 41, card: { capture_id: 'cap-1' } } }),
  })
  await moveToSpares(page)
  const toast = page.locator('.bn-toast', { hasText: 'Moved to' })
  await expect(toast).toContainText(/place unknown/i)
  await expect(toast, 'the receipt shows the store key').not.toContainText('2/1')
})

for (const act of ['sale', 'retirement'] as const) {
  test(`a ${act} of a card with no readable place names the card on its receipt`, async ({ page }) => {
    const { store, sell, unsell, retire } = sellableStore()
    const held = store.cards['2/1']!
    held.place = { ...held.place, label: null } as unknown as typeof held.place
    await open(page, BOXES, store, () => PRICING, movesOnSale((undo) => (undo ? unsell('2/1') : sell('2/1'))), {
      retire: () => {
        retire('2/1')
        return { status: 200, body: { position: '2/1', box: 2, index: 1, undone: false, state: 'retired', previous_state: 'identified', restores_to: 'identified', reason: 'damaged', card: null } }
      },
    })
    const row = page.locator('.card-locations-row.is-current')
    if (act === 'sale') await row.getByRole('button', { name: /^Mark Sold/ }).click()
    else {
      await row.getByRole('button', { name: 'Retire' }).click()
      await page.getByRole('button', { name: /damaged/i }).click()
    }
    const toast = page.locator('.bn-toast', { hasText: act === 'sale' ? 'Marked sold' : 'Retired' })
    await expect(toast, 'the receipt names no card').toContainText('Thievul')
    await expect(toast).toContainText(/place unknown/i)
    if (act === 'sale') {
      await toast.getByRole('button', { name: 'Undo' }).click()
      await expect(page.locator('.bn-toast', { hasText: 'Sale undone' }), 'the Undo toast names no card').toContainText('Thievul')
    }
  })
}

/* SEVERAL COPIES OF ONE CARD: a refusal that names no place reads the same for each of them. */
for (const press of ['Mark Sold', 'Retire', 'Move'] as const) {
  test(`a ${press} refused because the card left names the copy's section and card`, async ({ page }) => {
    const left = { status: 409, body: { error: { code: 'card_retired', message: 'ME01 commons, Section 1, Card 1 is retired (damaged), so it already left the inventory.' } } }
    await open(page, TWO_BOXES, ACROSS, () => PRICING, () => left, { route: '/#/inventory?box=2', retire: () => left, move: () => left })
    const row = page.locator('.card-locations-row.is-current')
    if (press === 'Move') await moveToSpares(page)
    else {
      await row.getByRole('button', { name: press === 'Retire' ? 'Retire' : /^Mark Sold/ }).click()
      if (press === 'Retire') await page.getByRole('button', { name: /damaged/i }).click()
    }
    const toast = page.locator('.bn-toast', { hasText: 'This press did not' })
    await expect(toast).toContainText('Thievul')
    await expect(toast, 'the refusal names no section and no card, so the copies read alike').toContainText(/Section 1, Card 1/)
  })
}

/* A REFUSAL THAT SAYS THE CARD LEFT KEEPS THE ROW'S PRESSES OFF until the store has been read again. */
for (const [code, left] of [['card_retired', true], ['store_busy', false]] as const) {
  test(`after a sale refused as ${code}, Mark Sold is ${left ? 'off until the row is read again' : 'still there to press'}`, async ({ page }) => {
    let release: () => void = () => {}
    const reread = new Promise<void>((resolve) => { release = resolve })
    let refused = false
    const wire = await open(page, BOXES, STORE, () => PRICING, () => {
      refused = true
      return { status: left ? 409 : 503, body: { error: { code, message: left ? 'That card is retired, so it already left the inventory.' : 'Another job is using the inventory. Try again.' } } }
    }, {
      beforeGoto: async () => {
        for (const path of [/\/search(\?|$)/, /\/inventory\/2$/]) {
          await page.route(path, async (route) => {
            if (refused && left) await reread
            await route.fallback()
          })
        }
      },
    })
    const row = copyRow(page, CARD_1)
    await row.getByRole('button', { name: /^Mark Sold/ }).click()
    await expect(page.locator('.bn-toast').first(), 'the refusal is not said').toBeVisible()
    await expect(row.getByRole('button', { name: /^Mark Sold/, disabled: false }), left ? 'Mark Sold can be pressed again on a card that left' : 'a refusal that wrote nothing took Mark Sold away').toHaveCount(left ? 0 : 1)
    expect(wire.filter((call) => call.path.endsWith('/sold'))).toHaveLength(1)
    release()
  })
}

/* A Move or a Retire refused because the card left holds the row as the sale does. */
for (const [press, code] of [['Move', 'card_retired'], ['Move', 'card_moved'], ['Retire', 'card_retired']] as const) {
  test(`after a ${press} refused as ${code}, Mark Sold and Retire are off until the row is read again`, async ({ page }) => {
    let release: () => void = () => {}
    const reread = new Promise<void>((resolve) => { release = resolve })
    let refused = false
    const answer = () => {
      refused = true
      /* The server's own refusals (`_refuse_move_of_departed`, `do_retire`): the move names the card in `data.left`. */
      const how = code === 'card_moved' ? 'moved' : 'retired'
      const message = how === 'moved' ? 'ME01 commons, Section 1, Card 1 was moved to ME01 spares, Section 1, Card 41.' : 'ME01 commons, Section 1, Card 1 is retired (damaged), so it already left the inventory.'
      const at = how === 'moved' ? { box: 7, index: 41 } : { box: 2, index: 1 }
      return { status: 409, body: { error: { code, message, data: { left: { how, ...at, cid: NO_CID, name: 'Thievul' } } } } }
    }
    await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, {
      route: '/#/inventory?box=2',
      retire: answer,
      move: answer,
      beforeGoto: async () => {
        for (const path of [/\/search(\?|$)/, /\/inventory\/2$/]) {
          await page.route(path, async (route) => {
            if (refused) await reread
            await route.fallback()
          })
        }
      },
    })
    const row = page.locator('.card-locations-row.is-current')
    await expect(row.getByRole('button', { name: /^Mark Sold/, disabled: false }), 'control: Mark Sold is on before the press').toHaveCount(1)
    if (press === 'Move') await moveToSpares(page)
    else {
      await row.getByRole('button', { name: 'Retire' }).click()
      await page.getByRole('button', { name: /damaged/i }).click()
    }
    await expect(page.locator('.bn-toast').first(), 'the refusal is not said').toBeVisible()
    await expect.soft(row.getByRole('button', { name: /^Mark Sold/, disabled: false }), 'Mark Sold can be pressed on a card that left').toHaveCount(0)
    await expect.soft(row.getByRole('button', { name: 'Retire', disabled: false }), 'Retire can be pressed on a card that left').toHaveCount(0)
    release()
  })
}

/* At 820 the page holds the copy rows, so a scroll to one would take the card's name and photo off the screen. */
test('a press on another row of the walk list brings its copy row into view at 1440, and leaves the page still at 820', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 600 })
  await open(page, BOXES, MANY_STORE)
  await expandAll(page)
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 1')
  const list = page.locator('.inventory-detail .card-locations-rows')
  expect(await list.evaluate((el) => el.scrollHeight > 2 * el.clientHeight), 'the list is short, so its row is in view anyway').toBe(true)
  await page.locator('.browse-row').nth(34).click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 35')
  await expect(page.locator('.card-locations-row.is-current'), 'the card’s own row, with Mark Sold and Move, is out of view').toBeInViewport({ ratio: 0.5 })

  await setViewport(page, { width: 820, height: 1180 })
  await page.evaluate(() => window.scrollTo(0, 0))
  const pressed = page.locator('.browse-row').nth(29)
  await pressed.scrollIntoViewIfNeeded()
  await settled(page)
  const scrolled = () => page.evaluate(() => window.scrollY)
  const stood = await scrolled()
  const rowAt = (await pressed.boundingBox())!.y
  await pressed.click()
  await expect(currentIdentity(page)).toHaveAttribute('aria-label', 'Box 2, Section 1, Card 30')
  await settled(page)
  expect(await scrolled(), 'the walk press scrolled the page at 820').toBe(stood)
  expect(Math.abs((await pressed.boundingBox())!.y - rowAt), 'the walk list moved under the pointer').toBeLessThanOrEqual(1)
  await expect(page.locator('.browse-hero-name'), 'the card’s name left the screen').toBeInViewport({ ratio: 1 })
  await expect(page.locator('.card-locations-row.is-current'), 'the copy row is in the window, so no page scroll was at stake').not.toBeInViewport({ ratio: 1 })
})

test('a refused new photo leaves the Re-Shoot button where it was', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page)
  await page.route(/\/inventory\/2\/1\/photo$/, (route) =>
    route.fulfill({ status: 415, json: { error: { code: 'image_not_jpeg', message: 'Send JPEG bytes. The server stores what it is given and never converts.' } } }),
  )
  await openCardOps(page)
  await page.getByRole('menuitem', { name: 'Correct' }).click()
  const button = page.getByRole('button', { name: 'Re-shoot this photo' })
  await expect(button).toBeVisible()
  await settled(page)
  const before = (await button.boundingBox())!.x
  await page.locator('[data-reshoot] input[type="file"]').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a jpeg') })
  await expect(page.locator('[data-reshoot] .bn-notice'), 'the refusal is not drawn').toBeVisible()
  await settled(page)
  expect(Math.abs((await button.boundingBox())!.x - before), 'the button moved when the refusal opened').toBeLessThanOrEqual(1)
})

test('Claims on a box of Riftbound cards offers Riftbound rarities before a game is picked', async ({ page }) => {
  const cards: Cards = Object.fromEntries(Object.entries(CARDS).map(([key, held]) => [key, { ...held, game: 'riftbound' } as Cards[string]]))
  await open(page, BOXES, { cards, search: (query) => searchAnswer(query, cards) })
  await page.route(/\/games$/, (route) =>
    route.fulfill({
      json: {
        ...GAMES,
        games: [...GAMES.games, { ...GAMES.games[0]!, key: 'riftbound', display: 'Riftbound', rarities: ['Common', 'Uncommon', 'Rare', 'Epic', 'Showcase'], finishes: ['normal', 'foil'] }],
      },
    }),
  )
  await openBoxOps(page)
  await page.getByRole('button', { name: /^Claims/ }).click()
  await page.locator('.boxops-claim-row', { hasText: 'RARITY' }).getByRole('switch').check()
  await expect(page.locator('.boxops-claim-row', { hasText: 'RARITY' }).locator('.boxops-chip').filter({ hasText: /^epic$/i }), 'the box’s own game is not the one offered').toHaveCount(1)
})

/* The open box whose matches In stock only folded away reads as the other boxes do, under a search and under a filter. */
for (const by of ['search', 'filter'] as const) {
  test(`under a ${by}, the open box of sold matches does not read as a count on hand`, async ({ page }) => {
    if (by === 'search') {
      await open(page, TWO_BOXES, ACROSS, () => PRICING, SALE, { route: '/#/inventory?box=2', hideSold: null })
      await page.getByRole('searchbox').fill('Eiscue')
    } else {
      const { boxes, store } = withSoldSet(true)
      await open(page, boxes, store, () => PRICING, SALE, { route: `${VIEW_ROUTE}?box=1`, hideSold: null })
      await pickFacet(page, 'Set', 'Origins')
    }
    const openBox = page.locator('.browse-boxcell[aria-current="true"]')
    await expect(openBox, 'control: the box of the sold match is the one open').toHaveAttribute('aria-label', by === 'search' ? /^ME01 commons/ : /^Riftbound box/)
    await expect(page.getByText('Nothing that matches is in stock', { exact: true }).first(), 'control: the answer is drawn').toBeVisible()
    await expect(openBox.locator('.browse-boxcell-meta'), 'the open box reads a count on hand among matches').toHaveText('None in stock')
  })
}

/* At 820 the set and the game of a moved card's old place are read whole. */
test('at 820 wide the old place of a moved card shows its set and game whole', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1180 })
  await openOnMovedRecord(page, (cards) => {
    cards['2/4'] = { ...cards['2/4']!, game: 'riftbound', set_name: 'Spiritforged', rarity: 'Showcase', metadata_finish: 'foil' }
    void page.route(/\/games$/, (route) =>
      route.fulfill({
        json: { ...GAMES, games: [...GAMES.games, { ...GAMES.games[0]!, key: 'riftbound', display: 'Riftbound' }] },
      }),
    )
  })
  await page.locator('.browse-row', { hasText: 'Eiscue' }).click()
  await expect(page.locator('.browse-absent'), 'control: the old place is the one drawn').toContainText('ME01 spares')
  await settled(page)
  for (const words of ['Spiritforged', 'Riftbound']) {
    const part = page.locator('.browse-hero-parts > span', { hasText: words })
    await expect(part, `control: the header holds ${words}`).toHaveCount(1)
    expect.soft(await part.evaluate((el) => el.scrollWidth - el.clientWidth), `${words} is cut`).toBeLessThanOrEqual(0)
  }
})

// ------------------------------------------------ what opens from a card

/** The pixels of one part of the screen as drawn, row by row. */
async function drawnPixels(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const png = (await page.screenshot({ clip, animations: 'disabled' })).toString('base64')
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    context.drawImage(image, 0, 0)
    const all = context.getImageData(0, 0, image.width, image.height).data
    return {
      width: image.width,
      height: image.height,
      rgb: Array.from({ length: image.width * image.height }, (_, at) => [all[at * 4]!, all[at * 4 + 1]!, all[at * 4 + 2]!]),
    }
  }, png)
}

const luminance = (rgb: readonly number[]) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrastBetween = (a: readonly number[], b: readonly number[]) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high! + 0.05) / (low! + 0.05)
}

/* A tall window ends the list above the message. In a shorter one that left a single row, so the list keeps its height
 * behind the message and scrolls further. */
for (const size of [
  { width: 820, height: 900 },
  { width: 820, height: 800 },
  { width: 1023, height: 768 },
]) {
  const tall = size.height > 840
  const name = tall
    ? 'the box list ends above the sale’s message, at 820'
    : `the box list keeps its height behind the sale’s message, and every row scrolls clear of it, at ${size.width}x${size.height}`
  test(name, async ({ page }) => {
    await setViewport(page, size)
    const { store, sell } = sellableStore(MANY)
    await open(page, BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) sell('2/1') }))
    await expandAll(page)
    const list = page.locator('.browse-list')
    await settled(page)
    const before = (await list.boundingBox())!.height
    await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
    const said = receiptToast(page)
    await expect(said, 'control: the sale’s message stands').toContainText(/sold/i)
    await settled(page)
    await settleAnimations(page)
    await afterPaint(page)
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight), 'scope: the box list is full to its foot').toBe(true)
    const at = (await list.boundingBox())!
    const message = (await said.first().boundingBox())!
    expect(message.x < at.x + at.width && message.x + message.width > at.x, 'scope: the message stands on the list’s side').toBe(true)
    if (tall) {
      expect(at.y + at.height - message.y, 'pixels of the box list under the sale’s message').toBeLessThanOrEqual(0)
      return
    }
    expect.soft(before - at.height, 'pixels of its height that the box list gives up to the message').toBeLessThanOrEqual(1)
    const rows = await list.locator('.browse-row').all()
    expect(rows.length, 'scope: the walk draws its rows').toBeGreaterThanOrEqual(39)
    const stuck: number[] = []
    for (const [index, row] of rows.entries()) if (!(await canBeScrolledClear(list, row))) stuck.push(index + 1)
    expect.soft(stuck, 'no scroll of the box list gets these rows out from under the message').toEqual([])
    await expect(said, 'scope: the message stood while the rows were read').toContainText(/sold/i)
  })
}

/** A walk of one card with its Actions press, in Light. */
for (const width of [1440, 820]) {
  test(`the card’s Actions press is drawn at text contrast, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page)
    const trigger = page.getByRole('button', { name: 'Actions' })
    await expect(trigger).toBeVisible()
    await page.mouse.move(0, 0)
    await settleAnimations(page)
    const drawn = await drawnPixels(page, (await trigger.boundingBox())!)
    const ground = drawn.rgb[0]!
    const ink = drawn.rgb.filter((pixel) => contrastBetween(pixel, ground) >= 4.5).length
    /* Three marks of two pixels each: less is a smudge that the eye passes over. */
    expect(ink, 'pixels of the press that read as text against its ground').toBeGreaterThanOrEqual(6)
  })

  test(`the walk’s focus ring is drawn whole, outside its section heads, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page)
    await expandAll(page)
    const list = page.locator('.browse-list')
    await list.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(list, 'control: the keys stand on the walk').toBeFocused()
    await settleAnimations(page)
    const accent = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'))
      probe.style.color = 'var(--bn-accent)'
      const rgb = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3).map(Number)
      probe.remove()
      return rgb
    })
    const ringIn = (pixels: readonly number[][]) => pixels.some((pixel) => pixel.every((v, i) => Math.abs(v - accent[i]!) <= 24))
    const box = (await list.boundingBox())!
    const side = await drawnPixels(page, { x: box.x - 6, y: box.y + box.height / 2, width: 12, height: 1 })
    expect(ringIn(side.rgb), 'control: the ring is drawn at the walk’s left side').toBe(true)
    for (const [edge, y] of [['top', box.y], ['bottom', box.y + box.height]] as const) {
      const band = await drawnPixels(page, { x: box.x, y: y - 6, width: box.width, height: 12 })
      const bare = [0.3, 0.5, 0.7, 0.9].filter((at) => {
        const column = Math.floor(band.width * at)
        return !ringIn(Array.from({ length: band.height }, (_, row) => band.rgb[row * band.width + column]!))
      })
      expect.soft(bare, `the ring’s ${edge} edge is missing at these shares of the width`).toEqual([])
    }
  })

  test(`the menu names Delete and Reload Card, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page)
    await page.getByRole('button', { name: 'Actions' }).click()
    const menu = page.getByRole('menu', { name: 'Card actions' })
    await expect(menu.getByRole('menuitem').first()).toBeVisible()
    await expect.soft(menu.getByRole('menuitem', { name: 'Reload Card' }), 'the press that only reloads the card does not say so').toBeVisible()
    await expect.soft(menu.getByRole('menuitem', { name: 'Delete' }), 'the permanent act is not called Delete').toBeVisible()
    await expect(menu, 'the menu still says Reread or Remove, or claims to read the card').not.toContainText(/reread|remove|read card/i)
  })

  test(`the search for the right card takes the keys at once, and Esc closes it, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await openCorrectionOnThievul(page)
    const panel = page.locator('.card-correction-panel')
    await expect(panel, 'control: the search is open').toBeVisible()
    const field = panel.locator('input')
    await expect.soft(field, 'the search field does not hold the keys').toBeFocused()
    await expect.soft(panel, 'the sentence about the export’s rows stands').not.toContainText(/matched by name|rows from the export/i)
    await expect.soft(field).toHaveAttribute('placeholder', 'Name or number')
    const over = await field.evaluate((input: HTMLInputElement) => {
      const style = getComputedStyle(input)
      const pen = document.createElement('canvas').getContext('2d')!
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      return pen.measureText(input.placeholder).width - (input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
    })
    expect.soft(over, 'pixels of the placeholder that the field cuts off').toBeLessThanOrEqual(0)
    await page.keyboard.press('Escape')
    await expect(panel, 'Esc did not close the search').toHaveCount(0)
  })

  test(`the Move window shows the copy it moves, and wears the row’s Move mark, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const dialog = await openCopyDialog(page, 'Move', 9)
    const row = page.locator('.card-locations-row.is-current')
    const place = await row.locator('.card-locations-identity').getAttribute('aria-label')
    expect(place, 'scope: the row names its place').toMatch(/Card \d/)
    await expect.soft(dialog.getByRole('heading', { name: 'Move This Copy' }), 'the window’s title').toBeVisible()
    await expect.soft(dialog, 'the ten-word question stands').not.toContainText(/which box, and which section/i)
    await expect.soft(dialog.locator(`[aria-label="${place}"]`), 'the window draws no card and section').toBeVisible()
    /* This fixture's label says Box 2 and the box's name is ME01 commons, so a second naming reads as another box. */
    const block = await dialog.locator('.inventory-retire-card').innerText()
    expect.soft(block.match(/ME01 commons/gi) ?? [], 'the card block does not name the box once, by its name').toHaveLength(1)
    expect.soft(block, 'the card block names the box a second time, by its number').not.toMatch(/box\s*2\b/i)
    await expect.soft(dialog.locator('.inv-dialog-head'), 'a line stands over the window’s title').toHaveText('Move This Copy')
    await expect.soft(dialog.locator('img'), 'the window shows no photograph').toBeVisible()
    const mark = (at: Locator) => at.locator('svg').first().innerHTML()
    const onRow = await mark(row.locator('.card-locations-action').getByRole('button', { name: 'Move', exact: true, includeHidden: true }))
    expect(await mark(dialog.locator('.inv-dialog-foot').getByRole('button', { name: 'Move', exact: true })), 'the window’s Move wears another mark').toBe(onRow)
  })

  for (const [act, open_] of [
    ['Retire', async (page: Page) => { await openCopyDialog(page, 'Retire', 9) }],
    ['Move', async (page: Page) => { await openCopyDialog(page, 'Move', 9) }],
    ['Delete', async (page: Page) => {
      await open(page)
      await page.getByRole('button', { name: 'Actions' }).click()
      await page.getByRole('menuitem', { name: /^(Delete|Remove)$/ }).click()
    }],
  ] as const) {
    test(`the ${act} window’s title stands clear of the line under it, at ${width}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await open_(page)
      const head = page.locator('[role="dialog"] .inv-dialog-head')
      await expect(head).toBeVisible()
      await settleAnimations(page)
      const under = await head.evaluate((el) => el.getBoundingClientRect().bottom - el.querySelector('.inv-dialog-title')!.getBoundingClientRect().bottom)
      expect(under, 'pixels between the title and the line').toBeGreaterThanOrEqual(6)
    })
  }

  test(`Details starts shut, so no run id stands on the screen, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, BOXES, PRICED_STORE)
    const details = page.locator('details.browse-details')
    await expect(details).toBeVisible()
    await expect.soft(details, 'Details is open at rest').not.toHaveAttribute('open', '')
    await expect(page.getByText(PRICED_RUN), 'a run id stands on the screen at rest').toBeHidden()
    await openDetails(page)
    await expect(details.locator('.browse-facts').first(), 'control: the fold opens on its facts').toBeVisible()
  })
}

/* Between the phone's width and a wide window the message stands beside the nav rail, in either state of the box list.
 * A refusal stays until it is closed, so a press of the rail under a message stays hidden. With the box list folded the
 * sold row stands higher and further left than the pane's foot: a narrow short window puts its Undo at the right
 * corner, and at 820 a refusal standing with the sale's message makes the stack tall enough to reach it. */
for (const size of [
  { width: 820, height: 800, folded: false, refusal: false, again: 0 },
  { width: 820, height: 800, folded: false, refusal: false, again: 1 },
  { width: 820, height: 800, folded: false, refusal: false, again: 2 },
  { width: 820, height: 800, folded: false, refusal: false, again: 3 },
  { width: 820, height: 800, folded: false, refusal: false, again: 4 },
  { width: 820, height: 800, folded: false, refusal: false, again: 5 },
  { width: 820, height: 800, folded: false, refusal: false, again: 6 },
  { width: 820, height: 800, folded: false, refusal: false, again: 7 },
  { width: 820, height: 800, folded: false, refusal: false, again: 8 },
  { width: 820, height: 800, folded: false, refusal: false, again: 9 },
  { width: 820, height: 800, folded: false, refusal: false, again: 10 },
  { width: 820, height: 800, folded: false, refusal: false, again: 11 },
  { width: 820, height: 800, folded: false, refusal: false, again: 12 },
  { width: 820, height: 800, folded: false, refusal: false, again: 13 },
  { width: 820, height: 800, folded: false, refusal: false, again: 14 },
  { width: 820, height: 800, folded: false, refusal: false, again: 15 },
  { width: 820, height: 800, folded: false, refusal: false, again: 16 },
  { width: 820, height: 800, folded: false, refusal: false, again: 17 },
  { width: 820, height: 800, folded: false, refusal: false, again: 18 },
  { width: 820, height: 800, folded: false, refusal: false, again: 19 },
  { width: 820, height: 800, folded: false, refusal: false, again: 20 },
  { width: 820, height: 800, folded: false, refusal: false, again: 21 },
  { width: 820, height: 800, folded: false, refusal: false, again: 22 },
  { width: 820, height: 800, folded: false, refusal: false, again: 23 },
  { width: 820, height: 800, folded: false, refusal: false, again: 24 },
  { width: 820, height: 800, folded: false, refusal: false, again: 25 },
  { width: 820, height: 800, folded: false, refusal: false, again: 26 },
  { width: 820, height: 800, folded: false, refusal: false, again: 27 },
  { width: 820, height: 800, folded: false, refusal: false, again: 28 },
  { width: 820, height: 800, folded: false, refusal: false, again: 29 },
]) {
  const at = size.height === 900 ? `${size.width}` : `${size.width}x${size.height}`
  const state = `${size.folded ? ' with the box list folded' : ''}${size.refusal ? ' and a refusal standing' : ''} again ${size.again}`
  test(`the sale’s message covers neither the sold row’s Undo nor its ruler, at ${at}${state}`, async ({ page }) => {
    await setViewport(page, size)
    const { store, sell, unsell } = sellableStore()
    await open(page, BOXES, store, () => PRICING, movesOnSale((undo) => (undo ? unsell('2/1') : sell('2/1'))))
    if (size.folded) {
      await page.getByRole('button', { name: 'Collapse the Box Rail' }).click()
      await expect(page.locator('.browse-body'), 'scope: the box list is folded').toHaveAttribute('data-rail', 'collapsed')
    }
    const row = copyRow(page, CARD_1)
    await row.getByRole('button', { name: /^Mark Sold/ }).click()
    const undo = row.getByRole('button', { name: 'Undo sale:' })
    await expect(undo).toBeVisible()
    await expect(receiptToast(page), 'control: the sale’s message stands').toContainText(/sold/i)
    if (size.refusal) await raiseRefusal(page)
    /* The screen's own scroll after a sale ends first. Then the person brings the sold row to the window's foot, where
       the message stands. */
    await settled(page)
    await undo.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await settled(page)
    await settleAnimations(page)
    await afterPaint(page)
    await expect(undo, 'scope: the sold row’s Undo stands at the window’s foot').toBeInViewport({ ratio: 0.9 })
    const found = await covered(page, [['the row’s Undo', undo], ['the row’s ruler', row.locator('.position-bar')]])
    if (found.length > 0) {
      const [scrolled, chain] = await undo.evaluate((el) => {
        const chain: string[] = []
        const scrolled: string[] = []
        for (let at: Element | null = el; at !== null; at = at.parentElement) {
          const name = String(at.className).split(' ')[0]!.replace(/^(card-locations|browse|inventory|bn)-/, '') || at.tagName.toLowerCase()
          chain.push(`${name}:${Math.round(at.getBoundingClientRect().x)}`)
          if (at.scrollLeft !== 0 || at.scrollWidth > at.clientWidth + 1) scrolled.push(`${name} sl=${at.scrollLeft} ${at.scrollWidth}/${at.clientWidth}`)
        }
        const map = document.querySelector('.browse-map')!.getBoundingClientRect()
        scrolled.push(`map ${Math.round(map.x)}+${Math.round(map.width)}`)
        return [scrolled.join(';'), chain.join(' ')]
      })
      expect.soft(`S ${scrolled}`).toBe('')
      expect.soft(`C ${chain.slice(0, 190)}`).toBe('')
      expect.soft(`D ${chain.slice(190)}`).toBe('')
    }
    const presses = await page.locator('.bn-side :is(a, button):visible').all()
    const rail: Control[] = []
    for (const press of presses) rail.push([await press.evaluate((el) => el.getAttribute('aria-label') ?? el.textContent!.trim()), press])
    expect(rail.map(([name]) => name), 'scope: the nav rail draws its foot presses').toEqual(expect.arrayContaining(['Go To', 'Theme']))
    expect.soft(await covered(page, rail), 'the sale’s message covers these presses of the nav rail').toEqual([])
    /* At its usual width, so its words do not wrap to a narrow column. */
    expect((await receiptToast(page).first().boundingBox())!.width, 'the sale’s message is narrowed').toBeGreaterThanOrEqual(340)
  })
}

/* With no cap meter beside it the press has no room of its own below the count, and a thumb's height took it past the
 * card head. */
test.describe('Re-Sort with no cap meter, on a touch screen', () => {
  test.use({ hasTouch: true })

  test('Re-Sort stays inside the card head when the last copy has just sold, at 820', async ({ page }) => {
    await setViewport(page, { width: 820, height: 900 })
    const { store, sell } = sellableStore({ '2/1': CARDS['2/1']! })
    await open(page, BOXES, store, () => PRICING, movesOnSale((undo) => { if (!undo) sell('2/1') }))
    expect(await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches), 'the pointer is not the one this case names').toBe(true)
    await copyRow(page, CARD_1).getByRole('button', { name: /^Mark Sold/ }).click()
    const count = page.locator('.browse-hero-fig-onhand .browse-hero-fig-value')
    await expect(count, 'scope: no copy is on hand').toHaveText('0')
    await expect(page.locator('.browse-hero-lead .bn-meter'), 'scope: no cap meter stands').toHaveCount(0)
    const press = page.locator('.browse-hero-rerank')
    await expect(press).toBeVisible()
    await settled(page)
    await settleAnimations(page)
    await afterPaint(page)
    const at = (await press.boundingBox())!
    const head = (await page.locator('.browse-hero-head').boundingBox())!
    const figure = (await count.boundingBox())!
    expect(at.height, 'scope: the press is a thumb’s height').toBeGreaterThanOrEqual(40)
    expect.soft(at.y + at.height - (head.y + head.height), 'pixels of Re-Sort past the card head').toBeLessThanOrEqual(0)
    expect.soft(figure.y + figure.height - at.y, 'pixels of Re-Sort over the On Hand count').toBeLessThanOrEqual(1)
  })
})
