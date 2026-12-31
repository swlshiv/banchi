// Protects: The shell keyboard does what it says and leaves typing alone, and the shell says only what it knows about the build it runs.
// Governs: D20, D43, D51, D70, D86, D105, D134, D192
import { test, expect, type Page, type Route } from '@playwright/test'
import { SERVER_STATUS as STATUS, offered, offerReload, openScreen, pageBuiltFrom, pageLoads, sealEveryTest, serverNames, unloadPrevented } from './shell'
import { seedPopulatedCodes, stubSlabs } from './routeFixtures'
import { afterPaint, settleMotion } from './motionSettled'
import { CAPTURE_PORT } from '../devPort'
import { setViewport } from './phoneSwitch'

/* THE SHELL'S KEYBOARD, AND THE FIRST TEST THIS APP HAS HAD OF THE CHROME EVERY SCREEN SITS IN.
 *
 * `app/src/App.tsx` carries two keyboards — the `,` chord that JUMPS to a route by name, and
 * (D51, 2026-08-30) Cmd-arrow, which STEPS along the sidebar in the order it is drawn. Neither
 * had an assertion of any kind: `make design-check` covered the Fulfilment view, the review
 * queue, the run panel, the capture claims, the inventory walk and the pricing screen, and
 * nothing at all covered the chrome all of them sit under.
 *
 * RE-POINTED AT THE BANCHI SHELL, 2026-09-03. The strip along the top became a collapsible
 * sidebar with a phone tab bar and drawer, `#/` became Home and capture moved to `#/capture`,
 * the leader letters gained `H`, and the inline ⌘←/⌘→ keycaps were deliberately NOT restored —
 * the owner chose one keyboard reference sheet over chips on the chrome. So the case that used
 * to measure where the chips sat now asserts the two things that ruling leaves owing: the
 * binding is announced to a screen reader, and the sheet a person is sent to documents it.
 *
 * THE STRONGEST CASES HERE ARE STILL THE TWO ENDS AND THE THREE REFUSALS, because each is a
 * rule that would otherwise live only in a comment: the step never wraps, a bare arrow is not
 * the shell's, a held Cmd inside a text field belongs to the caret, and a screen outside the
 * ring is left alone. A step that quietly gained a wrap, or quietly started eating the caret
 * keys, would pass every other file in this directory.
 *
 * WHAT THIS CANNOT SEE, said plainly rather than left to be assumed. Playwright presses keys
 * through the debugging protocol, which never fires the BROWSER's own shortcuts — so a case
 * here proves the handler steps and that it calls `preventDefault`, and it cannot prove that
 * Chrome or Safari then declines to go Back. That half is one press at the rig, and D51 names
 * it as the thing to check first if the step ever appears to fire twice.
 *
 * NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is nine Python tests
 * at the Stop hook; this starts a browser.
 */

/** The sidebar, and the links inside it. Scoped to `.bn-side` on purpose: the phone drawer
 *  renders a SECOND `nav.bn-nav` off the same table when it is open, and the sidebar's own
 *  foot carries a `.bn-nav-link` to the Fulfiller that is not a route in the ring. `nav` is
 *  what separates them, and it is the element the shell hangs `aria-keyshortcuts` and
 *  `data-armed` off. */
const NAV = '.bn-side nav.bn-nav'
const NAV_LINK = `${NAV} a.bn-nav-link`

/** The ring, in the order `app/src/App.tsx` draws it: Home, then the workflow group, then the
 *  sell group, then the library. The hash form verbatim, for the reason every other spec here
 *  records — a path-style '/inventory' is served index.html by Vite, mounts with an empty hash
 *  and renders HOME, which is a passing navigation to the wrong view.
 *
 *  PINNED ON PURPOSE, AND RECONCILED AT THE COMMIT SINCE 2026-08-31. `App.tsx` derives its own
 *  ring — `hotkey !== undefined` over the ROUTES table — and this list is a hand typed copy of
 *  that, which is the shape that goes stale. It did: D70 added `#/codes` with a key and this
 *  array was not touched, so the ring under test was seven routes long while the product's was
 *  eight, and the "never a wrap" case below stepped off the end of THIS list onto a real
 *  screen. That failure was luck — a roster missing a route normally just walks the routes it
 *  has and stays green, which is what happened to `cursor.spec.ts` for two days.
 *
 *  So the copy stays (a derived ring could not assert the ORDER against anything independent —
 *  it would be `App.tsx`'s answer marked by `App.tsx`) and `scripts/docs-audit.py`'s
 *  `route rosters` row reads the marker below, reads the ROUTES table, and fails the commit
 *  when they disagree. */
/* ROUTE-ROSTER hotkey */
const RING = [
  '#/',
  '#/capture',
  '#/review',
  '#/pricing',
  '#/orders',
  '#/shipping',
  '#/revenue',
  '#/inventory',
  '#/codes',
  '#/slabs',
] as const

/** What each of those routes renders, so a step is asserted to have ARRIVED rather than
 *  merely to have changed a string. A hash the shell does not recognise still changes
 *  `location.hash`; only the view proves the route resolved.
 *
 *  `#/orders` and `#/shipping` are one component in two stages (`OrdersHub`), and the class
 *  that separates them is the stage — which is exactly the fact worth asserting, since the
 *  two routes differ by nothing else. */
/* ROUTE-ROSTER hotkey */
const VIEW: Record<(typeof RING)[number], string> = {
  '#/': 'main.home',
  '#/capture': 'main.capture',
  '#/review': 'main.review',
  '#/pricing': 'main.pricing',
  '#/orders': 'main.orders-hub.orders',
  '#/shipping': 'main.orders-hub.shipping',
  '#/revenue': 'main.revenue',
  '#/inventory': 'main.inventory',
  '#/codes': 'main.codes',
  /* No class is pinned for this screen, so it is found by its one h1 (spec 4.9: the title is "Slabs"). */
  '#/slabs': 'main:has(h1:text-is("Slabs"))',
}

/** The end of the ring, read off the array rather than written out beside it. Three cases
 *  below assert something about "the last screen the step can reach", and each one naming
 *  `#/inventory` by hand is how the D70 miss survived a file that already had the route in
 *  front of it: the array grew and three string literals did not. */
/* The `!` is the tuple's own length used as an index, which the compiler widens to `number`
   and so cannot narrow; `RING` is `as const` and non-empty two lines up. */
const LAST = RING[RING.length - 1]!

/* Every read any of these screens makes on mount, answered with the smallest honest payload.
 * Nothing here may touch the real store: an unstubbed read is a request to whatever is
 * listening on this checkout's capture port, and in the main tree that is the owner's actual
 * server over their actual inventory. It also makes the suite depend on `make server` being
 * up, which no other test in this directory does. */
async function stub(page: Page, cards: unknown[] = []) {
  const json = async (route: Route, body: unknown) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  }

  await page.route(/\/inventory$/, (route) => json(route, { version: 2, cards, boxes: {}, listings: {} }))
  /* D192: Home (`#/`) no longer calls the bare `/inventory`
   * above — it calls `getRecentCards`, `GET /inventory/recent?limit=N`. Empty, matching this
   * ring's own `cards` default of `[]`: nothing here asserts on the hero deck's contents. */
  await page.route(/\/inventory\/recent(\?|$)/, (route) => json(route, { cards: {} }))
  await page.route(/\/inventory\/history$/, (route) => json(route, { cards: {} }))
  /* `GET /boxes` IS THE UNION OF THE REGISTRY AND WHATEVER `cards` NAMES (D20's own rule —
   * "a box existed only because a card named one" — is what `do_boxes` answers with in
   * production). This fixture's registry is always empty, so deriving the boxes list from
   * `cards` here is what stands in for that union: `#/inventory`'s box-scoped fetch (D-per-
   * box-read, item 2) needs `shelves` to resolve to at least one box before it can fetch
   * anything at all, and with an empty `/boxes` AND no rows loaded yet (the fetch needs a
   * shelf to run), an empty registry over a non-empty `cards` argument left `#/inventory`
   * waiting on a shelf that would never come — the whole screen stuck on its loading
   * skeleton, which is what timed out the one case here that opens it with a card. */
  const boxNumbers = [
    ...new Set(cards.map((card) => (card as { box?: unknown }).box).filter((box): box is number => typeof box === 'number')),
  ]
  await page.route(/\/boxes(\?.*)?$/, (route) =>
    json(route, {
      boxes: boxNumbers.map((box) => ({
        box,
        name: null,
        sections: [],
        state: 'open',
        capacity: null,
        fill: cards.length,
        next_index: cards.length + 1,
        cards: cards.length,
        on_hand: cards.length,
        sold: 0,
        retired: 0,
        moved: 0,
        listed: 0,
        sections_detail: [],
      })),
    }),
  )
  /* `#/inventory`'s own per-box read (D192, item 2), now that `/boxes` above can
   * resolve to a real shelf: `BoxBrowse` fetches `GET /inventory/<box>` for whichever box
   * that resolves to, keyed by index, in the same per-card shape `GET /inventory` answers
   * with — this ring's `cards` array narrowed to the requested box. */
  await page.route(/\/inventory\/(\d+)$/, (route) => {
    const match = /\/inventory\/(\d+)$/.exec(route.request().url())
    const box = match ? Number(match[1]) : NaN
    const forBox: Record<string, unknown> = {}
    for (const card of cards) {
      const c = card as { box?: unknown; index?: unknown }
      if (c.box === box) forBox[`${c.box}/${c.index}`] = card
    }
    return json(route, { version: 2, cards: forBox, listings: {} })
  })
  await page.route(/\/queues$/, (route) => json(route, { review: [], parked: [] }))
  await page.route(/\/search\?/, (route) => json(route, { query: '', groups: [] }))
  await page.route(/\/games$/, (route) => json(route, { games: [] }))
  /* D134's buried records: Inventory's Deleted boxes shelf reads them. */
  await page.route(/\/graveyard(\?.*)?$/, (route) => json(route, { departed: [] }))
  /* The markdown sheet reads its own history when its host screen mounts, closed or not, and
     holds nothing else until an export is uploaded. Empty is the honest answer here: this
     checkout has its own store (D43) and no markdown has ever been written into it. The host
     is `#/pricing` since D105 — this stub is global and so did not move, but the sentence
     naming a screen had to. */
  await page.route(/\/pipeline\/markdowns$/, (route) => json(route, { markdowns: [] }))
  /* `#/revenue` reads "On the shelf" and its thumbnails on arrival since D298,
     so a walk that lands there reads both. Empty answers, the shape `shell.ts:stubStore` uses. */
  await page.route(/\/skus\/photos\?/, (route) => json(route, { photos: {} }))
  await page.route(/\/pipeline\/holdings-value(\?|$)/, (route) =>
    json(route, {
      range: 'month',
      width_days: 1,
      history_begins: null,
      at: '2026-09-19T00:00:00+00:00',
      on_hand_names: 0,
      headline: { value: '0.00', priced_names: 0, oldest: null },
      totals: [],
      unmarked: { names: 0 },
      sealed_excluded: { names: 0, reason: 'sealed product has no card record' },
    }),
  )
  /* `GET /status` IN THE SHAPE `ServerStatus` ACTUALLY HAS, which it was not: this stub
     answered `{boxes, next}` — a shape no version of that route has sent — and the shell reads
     `status.cards` off it into the sidebar's card count. `undefined.toLocaleString()` throws
     inside `Sidebar`, which sits outside every route boundary, so the whole shell would go
     down a beat after each `goto`. It did not show up as a failure only because every case
     here had already made its first assertion by then. */
  await page.route(/\/status$/, (route) =>
    json(route, {
      captures_root: 'captures',
      store: 'inventory/store.sqlite',
      store_exists: true,
      cards: cards.length,
      states: {},
      queues: { review: 0, parked: 0 },
      next_index: {},
    }),
  )
  await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: [] }))
  /* `#/runs` draws the claims panel on mount (D174), and this file
     opens every route — so the read is stubbed here with the rest of the screen's.
     Empty: a healthy store holds no claim, and the panel then draws nothing at all. */
  await page.route(/\/pipeline\/submissions$/, (route) =>
    json(route, { claims: [], counts: { claims: 0, keys: 0, stale: 0 } }),
  )
  /* THE CORPUS FIRST AND THE WORKLIST SECOND, AND THE ORDER IS THE MECHANISM. `/\/pricing$/`
     matches `…/pipeline/pricing` as happily as `…/pricing`, and Playwright takes the NEWEST
     handler — so registering the corpus second answers the WORKLIST with a corpus, `roster`
     comes back undefined, and `Home.tsx` goes down behind its route boundary on
     `undefined.filter`. The narrower route is registered last and therefore wins. D86 is why
     there are two: the corpus is the store's one pricing answer, the worklist is which cards
     are in front of the operator. */
  await page.route(/\/pricing$/, (route) =>
    json(route, {
      corpus: { rule: null, basis: null, sub_threshold: null, overrides: {} },
      path: 'inventory/prices.json',
      revision: 'r0',
    }),
  )
  /* Home and `#/pricing` both open on the pricing worklist (D86 made it one file for the
     store), so it is read on the way in to the ring rather than only on one screen. Every key
     present and empty, for the reason the two stubs below give at length. */
  await page.route(/\/pipeline\/pricing(\?|$)/, (route) =>
    json(route, {
      runs: [],
      roster: [],
      skus: [],
      decisions: {},
      written_at: {},
      skipped: [],
      asked: [],
      remembered_sub_threshold: null,
      defaults: {},
      threshold: null,
      floor: null,
    }),
  )
  /* The code-card screen reads its ledger on mount (D70), and an EMPTY one is the honest
     answer here: this checkout has its own store (D43) and no code has ever been scanned into
     it. Every field the screen indexes is present rather than short, for the reason the order
     stub below gives at length — a payload missing a key makes "none" and "not asked" the same
     answer, and a screen drawn from a short map is a screen this stub could break. */
  /* `#/codes` reads its lots beside its ledger, and that went to the capture port until
     `sealEveryTest` named it — the same gap this stub's own `/status` comment records being
     caught by hand once already. */
  await page.route(/\/codes\/lots$/, (route) => json(route, { lots: [] }))
  /* `#/slabs` reads its ledger on arrival, and this file walks the ring through it. The shared
     answer, from the one home of the shape (`routeFixtures.ts:stubSlabs`). */
  await stubSlabs(page)
  await page.route(/\/codes$/, (route) =>
    json(route, {
      counts: {},
      total: 0,
      lanes: { bulk: 0, premium: 0, unclaimed: 0 },
      by_product: [],
      duplicates: [],
      entries: [],
      products: [],
    }),
  )
  /* The order screen reads on mount and the shipping stage does not — it holds nothing until
     an export is uploaded — but both routes are the same component now, so one stub answers
     for the pair. The `counts` map carries all six reasons including the zeros, exactly as
     `GET /orders` does: a payload that filtered them would make "nothing was short" and
     "nothing was checked" the same answer, and a screen drawn from a short map is a screen
     this stub could break. */
  await page.route(/\/orders$/, (route) =>
    json(route, {
      summary: '0 orders',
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
    }),
  )
  await page.route(/\/photo\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"/>',
    }),
  )
}

/** One card, in the shape `GET /inventory` answers with — enough for `BoxBrowse` to draw its
 *  walk, which is what puts a text field on screen. The screen renders an empty state and NO
 *  search field for an empty store, so the one case that needs a caret needs a card. Every
 *  decoration `server/capture_server.py:do_inventory` adds is here: the screen renders them and
 *  computes none of them, so a row missing one takes the panel down and the case fails as
 *  "element not found", which reads exactly like an unregistered route. */
const CARD = {
  box: 2,
  index: 1,
  label: 'Box 2, Section 1, Card 1',
  section: 1,
  card: 1,
  place: {
    located: true,
    label: 'Box 2, Section 1, Card 1',
    box: 2,
    index: 1,
    section: 1,
    card: 1,
    box_name: 'ME01 commons',
    section_start: 1,
    section_end: null,
    box_total: 1,
    fraction: 1,
    neighbors: null,
    section_gaps: 0,
  },
  photo: 'photos/2/1.jpg',
  set_hint: 'ME01',
  metadata_finish: 'normal',
  game: 'pokemon',
  rarity_claim: null,
  note: null,
  captured_at: '2026-08-22T12:34:00+00:00',
  capture_id: 'cap-1',
  name: 'Volcanion',
  number: '025',
  printed_total: '132',
  confidence: null,
  sku: null,
  condition: null,
  state: 'captured',
  state_at: '2026-08-22T12:34:00+00:00',
  retire_reason: null,
}

/** Land on a route and wait for its view, so nothing below measures a screen that is still
 *  resolving. */
async function open(page: Page, hash: (typeof RING)[number], cards: unknown[] = []) {
  await stub(page, cards)
  await page.goto(`/${hash}`)
  await expect(page.locator(VIEW[hash])).toBeVisible()
}

/* NOTHING HERE MAY REACH THE CAPTURE SERVER — `app/tests/shell.ts` carries the argument. This
   file already stubbed the shell's own `/status` by hand; the shared call replaces it so there
   is one spelling of the rule, and adds what a hand-written stub could not: a catch-all that
   REFUSES and names anything else that gets out. The call has to sit above the file's first
   `test.beforeEach`, which is what `make docs-audit`'s `spec seal` row checks. */
sealEveryTest()

test('the step walks the sidebar in the order it is drawn, and the last screen is the last', async ({
  page,
}) => {
  await open(page, RING[0])

  for (const next of RING.slice(1)) {
    await page.keyboard.press('Meta+ArrowRight')
    await expect(page.locator(VIEW[next])).toBeVisible()
    expect(page.url()).toContain(next)
  }

  /* NEVER A WRAP — `BoxBrowse` says it in those words about its own arrows and D51 takes the
     rule: a row that starts again is a row you can no longer count along. The press is still
     consumed (see the case below on the Gallery for what "consumed" is worth), so what is
     asserted here is that it lands nowhere new.

     IT IS ALSO WHAT KEEPS THE FULFILLER OUT OF THE RING, which is why there is no case of its
     own for his view. The ring is every route with a `hotkey`, so the mistake that would put
     him in it is a hotkey added to his row in ROUTES — and this assertion goes red the moment
     that happens, because the step from the last owner screen would land on #/fulfillment.
     A case pressing the step ON his view could not: `chrome` refuses there AND the ring does,
     so no single mutation makes it fail, and docs/GATES.md's rule is that a case which cannot
     fail is not coverage. `app/tests/fulfillment.spec.ts` asserts the nav is not drawn. */
  await page.keyboard.press('Meta+ArrowRight')
  await expect(page.locator(VIEW[LAST])).toBeVisible()
  expect(page.url()).toContain(LAST)
})

test('the step walks back, and the first screen is the first', async ({ page }) => {
  await open(page, LAST)

  for (const previous of [...RING].reverse().slice(1)) {
    await page.keyboard.press('Meta+ArrowLeft')
    await expect(page.locator(VIEW[previous])).toBeVisible()
    expect(page.url()).toContain(previous)
  }

  await page.keyboard.press('Meta+ArrowLeft')
  await expect(page.locator(VIEW['#/'])).toBeVisible()
})

test('a bare arrow is not the shell’s', async ({ page }) => {
  /* `#/runs` itself now redirects into the fold (D291), so the screen
     that owns the unmodified arrow is reached at its new address: the Runs sheet open over
     `#/review`. */
  await stub(page)
  await page.goto('/#/runs')
  await expect(page.locator('.review-runs-sheet .runs')).toBeVisible()

  /* The screens own the unmodified arrows — `BoxBrowse` walks a box with them and `RunPanel`
     steps the crop preview — so the modifier is not decoration on this binding, it is what
     keeps the shell out of their key. */
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.review-runs-sheet .runs')).toBeVisible()
  expect(page.url()).toContain('#/review')
})

test('a held Cmd inside a field belongs to the caret', async ({ page }) => {
  await open(page, '#/inventory', [CARD])

  const field = page.locator('.search-field-input')
  await field.click()
  await field.fill('volcanion')
  await page.keyboard.press('Meta+ArrowLeft')
  await page.keyboard.press('Meta+ArrowRight')

  /* Still on the same screen, and the query is untouched. In a text field Cmd-arrow is the
     caret going to the start or the end of the line, which is what the hands are doing when
     they are in one — a step here would move the screen out from under a search somebody is
     halfway through typing. */
  await expect(page.locator(VIEW['#/inventory'])).toBeVisible()
  expect(page.url()).toContain('#/inventory')
  await expect(field).toHaveValue('volcanion')
})

test('a screen outside the ring keeps the browser’s key', async ({ page }) => {
  await stub(page)
  await page.goto('/#/gallery')
  await expect(page.locator(NAV)).toBeVisible()

  /* The gallery has chrome, so the listener is mounted — and it is deliberately not a step in
     any loop, so there is no next one along from it and the press is left alone rather than
     given an invented landing. Playwright's key never triggers the browser's own Back, so
     what this asserts is the shell not moving; the browser keeping the key is the half only
     the rig can see. */
  await page.keyboard.press('Meta+ArrowRight')
  await page.keyboard.press('Meta+ArrowLeft')
  expect(page.url()).toContain('#/gallery')
})

/** Every letter the sidebar advertises, read off the sidebar. `NavLink` draws `,H` beside
 *  Home, `,C` beside Capture and so on, out of the same `hotkey` field the leader dispatches
 *  on — so a route added with a key arrives here with no edit to this file, and a link drawn
 *  without one fails the shape assertion below rather than being quietly skipped. */
async function lettersFromNav(page: Page): Promise<{ href: string; cap: string }[]> {
  const links = await page.evaluate((selector) => {
    return Array.from(document.querySelectorAll<HTMLAnchorElement>(selector)).map((a) => ({
      href: a.getAttribute('href') ?? '',
      cap: (a.querySelector('kbd')?.textContent ?? '').trim(),
    }))
  }, NAV_LINK)

  /* A FLOOR, because a selector that matched nothing would turn the two cases below into
     loops over an empty list — green, instantly, forever. */
  expect(links.length, `the sidebar drew no links — is \`${NAV_LINK}\` still it?`).toBe(RING.length)
  return links
}

test('the comma leader jumps to every screen the sidebar offers a letter for', async ({ page }) => {
  await open(page, RING[0])
  const links = await lettersFromNav(page)

  for (const link of links) {
    expect(link.cap, `${link.href} advertises no leader letter`).toMatch(/^,[A-Z0-9]$/)
    const letter = link.cap.slice(1).toLowerCase()

    /* Arrive from somewhere that is NOT the destination, or a chord that dispatched nowhere
       would be indistinguishable from one that worked. Home is the way in and is itself in the
       ring, so the letter that leads to it is pressed from the screen after it. */
    const from = link.href === '#/' ? '#/capture' : '#/'
    await page.goto(`/${from}`)
    await expect(page.locator(VIEW[from as (typeof RING)[number]])).toBeVisible()

    await page.keyboard.press(',')
    await page.keyboard.press(letter)
    await expect(
      page.locator(VIEW[link.href as (typeof RING)[number]]),
      `,${letter.toUpperCase()} did not arrive at ${link.href}`,
    ).toBeVisible()
    expect(page.url()).toContain(link.href)
  }
})

/* THE STEP IS ADVERTISED, AND WHERE IT IS ADVERTISED MOVED. Until the Banchi rebuild the nav
 * carried a pair of ⌘←/⌘→ keycaps at the end of the strip, and the case that stood here
 * measured their bounding box against the last link's. The owner ruled the chips out and chose
 * a single keyboard reference instead, so the layout fact is gone and the REQUIREMENT is not:
 * docs/DESIGN.md's "every choice shows its key" is still owed, and it is owed in the two
 * places a person can actually collect it — the accessibility tree, and the sheet.
 *
 * Nothing here asserts that the chips are absent. An absence is a layout choice too, and
 * pinning it would make this file an obstacle to the owner changing their mind. */
test('the step is announced on the sidebar and documented in the shortcuts sheet', async ({
  page,
}) => {
  await open(page, RING[0])

  /* The caps were aria-hidden even when they existed — two arrow glyphs announce as nothing
     anyone could act on — so this is the form the fact has always had to take, and it is now
     the only one on the chrome itself. */
  await expect(page.locator(NAV)).toHaveAttribute(
    'aria-keyshortcuts',
    'Meta+ArrowLeft Meta+ArrowRight',
  )

  await page.keyboard.press('?')
  const sheet = page.locator('.app-keys[role="dialog"]')
  await expect(sheet).toBeVisible()

  /* All four caps, in one row, described by a word rather than left as glyphs. F5 verbiage
     cut merged the arrow-pair row and its no-arrow-keyboard alternate into one row of
     alternatives (`⌘←/⌘→/⌘↑/⌘↓`, all doing "Navigate") — the same row this test already
     reads, now with two more caps in it. Read as text off the sheet's own rows: the keycaps
     there are bare `<kbd>` and NOT aria-hidden, which is the difference between a reference
     and a decoration. */
  const stepRow = sheet.locator('.app-keys-row', { has: page.locator('kbd', { hasText: '⌘←' }) })
  await expect(stepRow).toHaveCount(1)
  await expect(stepRow.locator('kbd')).toHaveText(['⌘←', '⌘→', '⌘↑', '⌘↓'])
  await expect(stepRow.locator('.app-keys-does')).not.toBeEmpty()

  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

for (const width of [1440, 820]) {
  test(`box panels: the sheet names what each app key acts on, in one column beside its caps, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, '#/inventory')
    await page.keyboard.press('?')
    const sheet = page.locator('.app-keys[role="dialog"]')
    await expect(sheet).toBeVisible()
    await settleMotion(page)

    const anywhere = sheet.locator('.app-keys-group', { has: page.getByRole('heading', { name: 'Anywhere' }) })
    const rows = await anywhere.locator('.app-keys-row').evaluateAll((nodes) =>
      nodes.map((row) => {
        const caps = row.querySelector('dt')!.getBoundingClientRect()
        const does = row.querySelector('.app-keys-does')!
        const at = does.getBoundingClientRect()
        return { says: (does.textContent ?? '').trim(), left: Math.round(at.left), beside: at.top < caps.bottom && at.left >= caps.right }
      }),
    )
    expect(rows.length, 'control: the app-wide keys are listed').toBeGreaterThanOrEqual(4)
    expect.soft(rows.filter((row) => /^(Opens|Toggle|Navigate|Close)$/.test(row.says)).map((row) => row.says), 'an action names nothing').toEqual([])
    expect.soft(rows.filter((row) => !row.beside).map((row) => row.says), 'an action drops under its keys').toEqual([])
    expect.soft(new Set(rows.map((row) => row.left)).size, `the actions start at ${rows.map((row) => row.left).join(', ')}`).toBe(1)

    /* The size the arrow itself is drawn at, against the letter cap beside it. */
    const sizes = await sheet.locator('kbd').evaluateAll((caps) => {
      const size = (cap: Element, glyph: RegExp) => {
        const holder = [cap, ...Array.from(cap.querySelectorAll('*'))].filter((el) => glyph.test(el.textContent ?? '')).pop()!
        return parseFloat(getComputedStyle(holder).fontSize)
      }
      const plain = caps.find((cap) => cap.textContent?.trim() === '?')!
      return { plain: size(plain, /\?/), arrows: caps.filter((cap) => /[←→↑↓]/.test(cap.textContent ?? '')).map((cap) => size(cap, /[←→↑↓]/)) }
    })
    expect(sizes.arrows.length, 'control: arrow caps are drawn').toBeGreaterThan(0)
    expect.soft(Math.min(...sizes.arrows), 'the arrows are drawn no larger than a letter').toBeGreaterThan(sizes.plain)

    /* Neither bundled face holds a side arrow, so the next face of the caps' stack that will draws it. The mono fallback
       (Courier's metrics) draws a low stub, so it must leave both arrows to the face after it: here a serif. */
    const stack = await sheet.locator('kbd').first().evaluate((cap) => getComputedStyle(cap).fontFamily)
    expect(stack, 'control: the caps are set in the stack that holds the mono fallback').toContain('JetBrains Mono Fallback')
    const faces = await page.evaluate(async () => {
      const pen = document.createElement('canvas').getContext('2d')!
      const wide = (font: string, glyph: string) => {
        pen.font = font
        return pen.measureText(glyph).width
      }
      const found: { weight: number; letters: boolean; arrows: string[] }[] = []
      for (const weight of [400, 700]) {
        await document.fonts.load(`${weight} 100px "JetBrains Mono Fallback"`, 'M←→')
        const takes = (glyph: string) =>
          Math.abs(wide(`${weight} 100px "JetBrains Mono Fallback", serif`, glyph) - wide(`${weight} 100px serif`, glyph)) > 1
        found.push({ weight, letters: takes('M'), arrows: ['←', '→'].filter(takes) })
      }
      return found
    })
    expect(faces.map((face) => face.letters), 'control: the mono fallback draws letters on this machine').toEqual([true, true])
    expect.soft(faces.flatMap((face) => face.arrows.map((arrow) => `${arrow} at ${face.weight}`)), 'the mono fallback draws a side arrow as a stub').toEqual([])
    await expect(sheet, 'the view is called Map').not.toContainText('Shelf')

    const close = 'Close the open sheet or panel'
    await expect.soft(sheet.locator('.app-keys-does', { hasText: close }), 'Esc to close is not listed once').toHaveCount(1)
    await expect.soft(anywhere.locator('.app-keys-does', { hasText: close }), 'Esc to close is not listed under Anywhere').toHaveCount(1)

    /* One key column for the whole sheet: each group's actions start the same distance in from its own edge, so the
       groups of one sheet column share one x. A row whose caps take their own line has no key column to measure. */
    const groups = sheet.locator('.app-keys-group')
    const insets = () =>
      groups.evaluateAll((nodes) =>
        nodes.flatMap((group) => {
          const edge = group.getBoundingClientRect().left
          const name = group.querySelector('.app-keys-group-title')!.textContent!.trim()
          const does = Array.from(group.querySelectorAll('.app-keys-row:not(.app-keys-row-wide) .app-keys-does'))
          return [...new Set(does.map((at) => Math.round(at.getBoundingClientRect().left - edge)))].map((inset) => `${name} ${inset}`)
        }),
      )
    const columns = (found: string[]) => new Set(found.map((one) => one.split(' ').pop())).size
    const here = await insets()
    expect(await groups.count(), 'control: the app-wide keys and the keys of this screen are both listed').toBeGreaterThanOrEqual(2)
    expect.soft(columns(here), `the groups hold different key columns: ${here.join(', ')}`).toBe(1)
    await sheet.locator('.app-keys-show-all').click()
    await expect.poll(() => groups.count(), { message: 'control: the group of every screen is listed' }).toBeGreaterThan(2)
    const all = await insets()
    expect.soft(columns(all), `the groups hold different key columns: ${all.join(', ')}`).toBe(1)
  })
}

test('the sheet is reachable from the palette, and lists every letter the sidebar draws', async ({
  page,
}) => {
  await open(page, RING[0])
  const links = await lettersFromNav(page)

  /* ⌘K, then the word a person would type for it. The owner's ruling is that the sheet is
     reachable from the palette AND from `?`; the other case presses `?`, so this one goes the
     long way deliberately. */
  await page.keyboard.press('Meta+k')
  const palette = page.locator('.bn-cmdk[role="dialog"]')
  await expect(palette).toBeVisible()
  await palette.locator('input').fill('keyboard shortcuts')
  await page.keyboard.press('Enter')

  const sheet = page.locator('.app-keys[role="dialog"]')
  await expect(sheet).toBeVisible()
  await expect(palette).toHaveCount(0)

  /* THE SHEET IS THE ONLY DOCUMENTATION OF THE LEADER NOW, so it has to hold every letter the
     sidebar hands out — including `H`, which arrived with Home and is the letter a stale sheet
     would be missing. Derived from the nav rather than typed out here, so a tenth screen with
     a key fails this case instead of quietly not being in it. */
  const caps = await sheet.evaluate((el) =>
    Array.from(el.querySelectorAll('kbd')).map((k) => (k.textContent ?? '').trim()),
  )
  for (const link of links) {
    expect(caps, `the sheet documents no ${link.cap} for ${link.href}`).toContain(link.cap)
  }
})

/* `App.tsx`'s own `CHORD_MS`, mirrored rather than imported — a spec that imports the shell
 * pulls React into the test process for one integer. What the case below needs from it is a
 * BOUND that separates the two ways an arm can end, and half the window does that with room to
 * spare. If `CHORD_MS` ever drops near this figure, move it. */
const CHORD_MS = 1000

test('the armed leader is disarmed by arriving somewhere', async ({ page }) => {
  await open(page, RING[0])

  /* A chord is spent on arriving, so an arm that survives an arrival is an arm nobody is
     holding — and the next key is then eaten on a screen the operator did not press it from.
     Arm the leader, step away with the other keyboard, and the sidebar must not still be
     claiming the next press.

     WHAT IS MEASURED IS WHEN THE ARM ENDED, NOT WHETHER IT HAS ENDED YET, and that is the whole
     of why this case is written this way. The arm expires on its own after CHORD_MS, so a plain
     auto-retrying `not.toHaveAttribute` passes the moment that timer fires whatever the code
     does — observed: with the disarm deleted, it went green. The first fix for that sampled at a
     FIXED POINT instead, two animation frames after the hash changed, on the reasoning that
     React would certainly have committed by then. IT IS NOT CERTAIN: measured on this tree, that
     read fails ~3% of runs at fourteen workers, because under load the arrival's effect has not
     committed two frames later and the case then reports a disarm that works as broken.

     A FRAME COUNT IS A DURATION IN DISGUISE. So this waits for the disarm to actually happen —
     no deadline of its own — and then asks the question the fixed sample was really asking:
     did it happen because we ARRIVED, or because the clock ran out? A disarm on arrival lands in
     a frame or two; an expiry lands at CHORD_MS. Half the window tells them apart, and the
     deleted-disarm mutation this case exists to catch still fails it. */
  await page.evaluate(
    ({ selector, chord }) => {
      const w = window as unknown as { __disarmMs?: number | null }
      w.__disarmMs = null
      window.addEventListener(
        'hashchange',
        () => {
          const nav = document.querySelector(selector)
          /* The shell going missing is not a disarm. Reported as a figure no bound can accept
             rather than as a silent null, which would hang the poll below on the wrong subject. */
          if (nav === null) {
            w.__disarmMs = chord * 10
            return
          }
          const t0 = performance.now()
          if (nav.getAttribute('data-armed') === null) {
            w.__disarmMs = 0
            return
          }
          const seen = new MutationObserver(() => {
            if (nav.getAttribute('data-armed') === null) {
              w.__disarmMs = performance.now() - t0
              seen.disconnect()
            }
          })
          seen.observe(nav, { attributes: true, attributeFilter: ['data-armed'] })
        },
        { once: true },
      )
    },
    { selector: NAV, chord: CHORD_MS },
  )

  await page.keyboard.press(',')
  await expect(page.locator(NAV)).toHaveAttribute('data-armed', 'true')

  await page.keyboard.press('Meta+ArrowRight')
  await expect(page.locator(VIEW['#/capture'])).toBeVisible()

  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __disarmMs?: number | null }).__disarmMs), {
      message: 'the leader never disarmed at all after arriving',
    })
    .not.toBeNull()
  const ms = await page.evaluate(
    () => (window as unknown as { __disarmMs?: number | null }).__disarmMs as number,
  )
  expect(
    ms,
    `the arm outlived the arrival by ${Math.round(ms)}ms — at or near ${CHORD_MS}ms it was not ` +
      'spent on arriving at all, it expired on its own clock.',
  ).toBeLessThan(CHORD_MS / 2)
})

test('the palette ranks a label hit above a keyword hit', async ({ page }) => {
  /* Runs's own `keywords` carries "my pricing" (D109's one-press door into the live book), and
     Runs is declared before Pricing in ROUTES — so a plain substring filter over the whole
     joined string left Runs sitting above Pricing for "pricing" on declaration order alone. */
  await open(page, RING[0])
  await page.keyboard.press('Meta+k')
  const palette = page.locator('.bn-cmdk[role="dialog"]')
  await expect(palette).toBeVisible()

  await palette.locator('input').fill('pricing')
  await expect(palette.locator('.bn-cmdk-item').first()).toHaveText(/Pricing/)

  await palette.locator('input').fill('runs')
  await expect(palette.locator('.bn-cmdk-item').first()).toHaveText(/Runs/)
})

/* HOME'S REVIEW TILE MUST NOT SAY "NOTHING WAITING" WHILE A CARD SITS PARKED.
 *
 * `#/review`'s own headline counts both queues — `everyone.length + done`, where `everyone` is
 * `review` and `parked` merged by position (`ReviewQueue.tsx:rowsOf`/`oneCardPerPosition`) —
 * and draws `counts.parked` beside it whenever it is nonzero, unconditionally. Home's tile used
 * to gate its whole sentence on `review === 0` alone, so a parked-only queue (nothing in the
 * main queue, one card parked) painted green and said "nothing waiting" while `#/review` itself
 * offered that same card for an answer. This is CLAUDE.md's own rule — "every figure on Home is
 * the one that stage's own screen draws, read from the same source" — applied to the Review
 * tile specifically. */
test('the Review tile never says nothing waiting while a card is parked', async ({ page }) => {
  await stub(page)
  /* Registered AFTER `stub`'s own `/status` handler — Playwright takes the newest match, the
     same mechanism the pricing stub comment above documents — so this is the one `/status`
     the page actually receives. */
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
        queues: { review: 0, parked: 1 },
        next_index: {},
      }),
    }),
  )
  await page.goto('/#/')
  await expect(page.locator(VIEW['#/'])).toBeVisible()

  const tile = page.locator('a.home-stage[href="#/review"]')
  await expect(tile).toBeVisible()
  await expect(tile).not.toContainText('nothing waiting')
  await expect(tile.locator('.home-stage-figure')).not.toHaveText('0')
  await expect(tile).not.toHaveClass(/home-stage-ok/)
})

/* AN UNKNOWN HASH GETS THE OWNER'S SHELL, NOT NONE.
 *
 * `NoSuchView` used to draw chromeless — no sidebar, no nav, no way back but its own three
 * doors, one of which sent the OWNER to the FULFILLER's screen. A fat-fingered URL cost the
 * owner their whole nav, and the one spare door crossed personas for no reason. */
test('an unknown route keeps the owner’s shell, and offers no door to the Fulfiller', async ({
  page,
}) => {
  await stub(page)
  await page.goto('/#/no-such-screen')

  /* The sidebar is still on screen — this is the owner's shell, not a chromeless orphan. */
  await expect(page.locator(NAV)).toBeVisible()
  await expect(page.locator('.no-such-view')).toBeVisible()

  await expect(page.locator('.no-such-view-door[href="#/fulfillment"]')).toHaveCount(0)
  await expect(page.locator('.no-such-view-door[href="#/"]')).toBeVisible()
  await expect(page.locator('.no-such-view-door[href="#/inventory"]')).toBeVisible()
})

/* ================================================================================================
   ONE ROUTES ROW IS THE WHOLE REGISTRATION (the owner's durability rule, 2026-09-23; D275)
   ================================================================================================

   "Say a new page in the sidebar gets built tomorrow, it should be able to autocall/inherit the
   properties of the other pages." So a new screen is ONE `ROUTES` row plus a view that returns
   `<Page>`, and nothing else in the shell is edited.

   THE PROOF ADDS A ROW THE REPO DOES NOT HAVE, IN THE BROWSER, AND EDITS NOTHING. The dev server
   serves `App.tsx` as a module; this case intercepts that one response and inserts one row and a
   four-line view into it. Nothing else in the served app changes. If the row then has its nav
   link, its palette entry, its jump entry and its own keys in the sheet, its tab title and the
   page scaffold, the shell derived every one of them from the row. A shell that listed routes a
   second time anywhere would miss the row, and this case would go red naming what it missed.
   The row's view is built from `Page` and React's own `createElement`, both of which the served
   module already imports, so the view is exactly "a view that returns <Page>". */
/** Serve `App.tsx` with one row the repo does not have, inserted FIRST in `ROUTES`. First on
 *  purpose: its group is the library, which the nav draws after three other groups, so a shell
 *  that orders anything by declaration rather than by what it draws puts the row in the wrong
 *  place, and the ring case below goes red on that. The row carries a letter (`z`, which no screen takes), so it is in the
 *  ring and the `,` chord as well as the nav. */
async function serveThrowawayRow(page: Page): Promise<void> {
  await page.route(/\/src\/App\.tsx(\?|$)/, async (route) => {
    const response = await route.fetch()
    const body = await response.text()
    const react = /import (\w+) from "(\/node_modules\/\.vite\/deps\/react\.js[^"]*)"/.exec(body)
    expect(react, 'the served App.tsx no longer imports React the way this case reads it').not.toBeNull()
    const h = `${react![1]}.createElement`
    const view = `function __Throwaway() { return ${h}(Page, null, ${h}("p", null, "A throwaway screen.")) }\n`
    const row =
      '{ path: "/throwaway", label: "Throwaway", icon: "grid", view: __Throwaway, persona: "owner", group: "library", hotkey: "z", nav: true, ' +
      'keys: { rows: [{ keys: ["Z"], does: "Throw it away" }] } },\n'
    const anchor = 'export const ROUTES = [\n'
    expect(body.includes(anchor), 'the served App.tsx has no `export const ROUTES = [` line').toBe(true)
    await route.fulfill({ response, body: body.replace(anchor, `${view}${anchor}${row}`) })
  })
}

test('a throwaway ROUTES row gets its nav, palette, keys, title and scaffold with no other edit', async ({ page }) => {
  await stub(page)
  await serveThrowawayRow(page)

  await page.goto('/#/')
  await expect(page.locator(VIEW['#/'])).toBeVisible()

  // NAV: the row is a link in the sidebar
  await expect(page.locator(`${NAV_LINK}[href="#/throwaway"]`)).toHaveText(/Throwaway/)

  // PALETTE: its Screens group lists it, and Enter goes there
  await page.keyboard.press('Meta+k')
  const palette = page.getByRole('dialog', { name: 'Go To', exact: true })
  await expect(palette).toBeVisible()
  await palette.getByRole('combobox').fill('throwaway')
  await expect(palette.getByRole('option').first()).toHaveText(/Throwaway/)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/throwaway$/)

  // SCAFFOLD: one page, one h1 from the row's own label
  await expect(page.locator('[data-bn-page]')).toHaveCount(1)
  await expect(page.locator('h1')).toHaveText('Throwaway')
  await expect(page.getByText('A throwaway screen.')).toBeVisible()

  // TITLE: the fixed tab title
  await expect(page).toHaveTitle('番地 throwaway')

  // KEYS: a jump entry, and the screen's own group, open by default on its own screen
  await page.locator('h1').focus()
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Shortcuts' })
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('dd', { hasText: /^Throwaway/ })).toHaveCount(1)
  await expect(sheet.getByRole('heading', { name: 'Throwaway' })).toBeVisible()
  await expect(sheet.locator('dd', { hasText: 'Throw it away' })).toBeVisible()
})

/* THE RING IS THE ORDER THE NAV DRAWS, NOT THE ORDER ROUTES DECLARES (D51: the step walks the
   strip in the order it is drawn). The nav draws by group, so a row declared outside its group's
   block is drawn in its group, and the step must reach it there. The throwaway row is declared
   first and drawn in the library group, after the Sell group. */
test('a throwaway row with a letter takes its drawn place in the ring, and its chord works', async ({ page }) => {
  await stub(page)
  await serveThrowawayRow(page)
  await page.goto('/#/')
  await expect(page.locator(VIEW['#/'])).toBeVisible()

  const drawn = await page.evaluate(
    (selector) => Array.from(document.querySelectorAll<HTMLAnchorElement>(selector)).map((a) => a.getAttribute('href') ?? ''),
    NAV_LINK,
  )
  /* Drawn in its own group, after the Sell group, and not first where `ROUTES` declares it. */
  expect(drawn.filter((href) => href !== '#/throwaway'), 'the nav no longer draws the ring the roster pins').toEqual([...RING])
  expect(drawn.indexOf('#/throwaway'), 'the throwaway row is drawn first, in declaration order').toBeGreaterThan(drawn.indexOf('#/revenue'))

  /* Step from the first drawn row to the last. Each press must land on the NEXT DRAWN row. The
     wait is for the nav to mark the row current, not for the hash: the step reads the path the
     shell has RENDERED, so a press sent between the hash change and that render steps from the
     screen before. */
  const arrived = (href: string) => page.locator(`${NAV_LINK}[href="${href}"][aria-current="page"]`)
  for (const next of drawn.slice(1)) {
    await page.keyboard.press('Meta+ArrowRight')
    await expect(arrived(next), `the step did not go to ${next}`).toBeVisible()
  }
  // and back again, to the first
  for (const previous of [...drawn].reverse().slice(1)) {
    await page.keyboard.press('Meta+ArrowLeft')
    await expect(arrived(previous), `the step back did not go to ${previous}`).toBeVisible()
  }

  // THE CHORD: `,` then its letter arrives there
  await page.keyboard.press(',')
  await page.keyboard.press('z')
  await expect(arrived('#/throwaway')).toBeVisible()
  await expect(page.getByText('A throwaway screen.')).toBeVisible()
})

/* ---- the palette is "Go To", and it finds cards (D276, amends D95) ------------------ */

test('the palette lists every screen, off-nav ones included, and finds a card', async ({ page }) => {
  await open(page, RING[0])
  await page.route(/\/search\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'abra',
        groups: [
          {
            sku: '4242', names: ['Abra'], number: '63', printed_total: '102', number_display: '063/102',
            set_hint: null, set: 'Base Set', rarity: 'Common', condition: 'Near Mint',
            listed: { pushed: 0, staged: 0, live: 0 }, sold_here: 0, live_as_of: null, on_hand: 1, listable: 1, copies: [],
          },
        ],
      }),
    }),
  )
  await page.keyboard.press('Meta+k')
  const palette = page.getByRole('dialog', { name: 'Go To', exact: true })
  await expect(palette).toBeVisible()

  // every screen, the three off the nav included (UX-003)
  for (const label of ['Product History', 'Kit', 'Cards to Pull']) {
    await expect(palette.getByRole('option', { name: new RegExp(`^${label}`) })).toHaveCount(1)
  }

  // a card (UX-022, FLT-28): typed, found, and opened as its product
  const input = palette.getByRole('combobox')
  await input.fill('abra')
  const card = palette.getByRole('option', { name: /Abra/ })
  await expect(card).toBeVisible()
  await expect(palette.locator('.bn-cmdk-group', { hasText: 'Cards' })).toBeVisible()
  /* The product it opens reads its own history. That is the product lane's screen and not this
     case's subject, so its reads are answered with a refusal here rather than left to the seal. */
  await page.route(new RegExp(`^[a-z+.-]+://[^/]+:${CAPTURE_PORT}/(?!search\\?|status$)`), (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_in_this_case', message: 'Not stubbed in this case.' } }) }),
  )
  await card.click()
  /* `openSheet('product', …)`: a registered product sheet opens over the page; with none, the
     product's own page opens. Either is the product, by its SKU. */
  await expect
    .poll(() => page.evaluate(() => window.location.hash.startsWith('#/product?sku=4242') || document.querySelector('[data-bn-sheet-host="product"]') !== null))
    .toBe(true)
})

for (const [how, reply] of [
  ['refused', { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store could not be read.' } }) }],
  /* A reply with no error body is still a reply. */
  ['answered 404 with no error body', { status: 404, contentType: 'text/html', body: '<html>Not Found</html>' }],
  ['answered 500 with no error body', { status: 500, contentType: 'text/html', body: '<html>Error</html>' }],
  ['answered 403 with no error body', { status: 403, contentType: 'text/html', body: '<html>Forbidden</html>' }],
] as const) {
  test(`a card search ${how} hides the Cards group and says so in one line`, async ({ page }) => {
    await open(page, RING[0])
    await page.route(/\/search\?/, (route) => route.fulfill(reply))
    await page.keyboard.press('Meta+k')
    const palette = page.getByRole('dialog', { name: 'Go To', exact: true })
    await palette.getByRole('combobox').fill('abra')
    /* ONE line, and no Cards group. "abra" matches no screen, so the palette's own "Nothing matches" line is the
       second line this could draw. It is counted too, and it must not show beside the refusal. */
    await expect(palette.locator('.bn-cmdk-note')).toHaveCount(1)
    await expect(palette.locator('.bn-cmdk-empty')).toHaveCount(0)
    await expect(palette.locator('.bn-cmdk-group', { hasText: 'Cards' })).toHaveCount(0)
    await expect(palette.locator('.bn-cmdk-note'), 'the server answered, and the line says it did not').not.toContainText(/did not answer/i)
    // and the screens still answer beside it, under the one refusal line and no empty line
    await palette.getByRole('combobox').fill('pricing')
    await expect(palette.getByRole('option').first()).toHaveText(/Pricing/)
    await expect(palette.locator('.bn-cmdk-note')).toHaveCount(1)
    await expect(palette.locator('.bn-cmdk-empty')).toHaveCount(0)
  })
}

test('a card search that got no answer says so', async ({ page }) => {
  await open(page, RING[0])
  let down = true
  await page.route(/\/search\?/, (route) => (down ? route.abort() : route.fallback()))
  await page.keyboard.press('Meta+k')
  const palette = page.getByRole('dialog', { name: 'Go To', exact: true })
  await palette.getByRole('combobox').fill('abra')
  await expect(palette.locator('.bn-cmdk-note')).toContainText(/did not answer|no answer|could not (be )?reach/i)
  /* The dropped request raises the offline banner. Retry clears it, so the case leaves the screen as it found it. */
  down = false
  await page.keyboard.press('Escape')
  const banner = page.locator('.bn-banner')
  await banner.getByRole('button', { name: 'Retry' }).click({ timeout: 2000 }).catch(() => undefined)
  await expect(banner).toHaveCount(0)
})

/* ---- focus: the layers hold it, and a navigation hands it to the screen ------------------------ */

/** Tab forward N times and collect whether each stop was inside `root`. */
async function tabStops(page: Page, root: string, n: number): Promise<boolean[]> {
  const inside: boolean[] = []
  for (let i = 0; i < n; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab')
    inside.push(await page.evaluate((sel) => document.querySelector(sel)?.contains(document.activeElement) ?? false, root))
  }
  return inside
}

/* A phone has no keyboard, so no screen's group in the sheet may offer R. */
for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  const phone = size.width < 768
  test(`the shortcuts sheet on every screen ${phone ? 'lists no R on a phone' : 'lists R on a desktop'}`, async ({ page }) => {
    await setViewport(page, size)
    await open(page, '#/pricing')
    await page.keyboard.press('?')
    const sheet = page.locator('.app-keys[role="dialog"]')
    await expect(sheet).toBeVisible()
    await sheet.locator('.app-keys-show-all').click()
    const groups = sheet.locator('.app-keys-group')
    const title = page.locator('.app-keys-group-title')
    const screens = ['Capture', 'Review', 'Pricing', 'Codes', 'Slabs']
    for (const screen of screens) await expect(title.filter({ hasText: screen }), `the sheet draws no ${screen} group`).toHaveCount(1)
    const withR = groups.filter({ has: page.locator('kbd', { hasText: /^R$/ }) }).locator('.app-keys-group-title')
    await expect.poll(async () => (await withR.allTextContents()).map((t) => t.trim()).sort()).toEqual(phone ? [] : [...screens].sort())
  })
}

test('focus never escapes the open palette, keys sheet or phone drawer (UX-014)', async ({ page }) => {
  await open(page, RING[0])

  await page.keyboard.press('Meta+k')
  await expect(page.locator('.bn-cmdk[role="dialog"]')).toHaveAttribute('aria-modal', 'true')
  expect(await tabStops(page, '.bn-cmdk', 12)).not.toContain(false)
  await page.keyboard.press('Escape')
  await expect(page.locator('.bn-cmdk')).toHaveCount(0)

  await page.keyboard.press('?')
  await expect(page.locator('.app-keys[role="dialog"]')).toBeVisible()
  expect(await tabStops(page, '.app-keys', 12)).not.toContain(false)
  await page.keyboard.press('Escape')
  await expect(page.locator('.app-keys')).toHaveCount(0)

  await setViewport(page, { width: 390, height: 844 })
  const more = page.getByRole('button', { name: 'More' })
  await more.click()
  const drawer = page.locator('.bn-drawer[role="dialog"]')
  await expect(drawer).toHaveAttribute('aria-modal', 'true')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => page.evaluate(() => document.querySelector('.bn-drawer')?.contains(document.activeElement))).toBe(true)
  expect(await tabStops(page, '.bn-drawer', 20)).not.toContain(false)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  // and focus goes back to the one door it came from
  await expect(more).toBeFocused()
})

test('no global key acts under an open layer', async ({ page }) => {
  await open(page, RING[0])
  await setViewport(page, { width: 390, height: 844 })
  await page.getByRole('button', { name: 'More' }).click()
  await expect(page.locator('.bn-drawer')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.querySelector('.bn-drawer')?.contains(document.activeElement))).toBe(true)

  // the chord does not arm, the step does not step, and the rail does not move, behind the drawer
  /* Read, not assumed: at this width the rail starts folded, so "not folded" would pass on a
     press that unfolded it. */
  const railBefore = await page.locator('.bn-shell').getAttribute('data-rail')
  await page.keyboard.press(',')
  await page.keyboard.press('c')
  await page.keyboard.press('Meta+ArrowRight')
  await page.keyboard.press('Meta+.')
  await page.waitForTimeout(200) // keep: asserts the keys press nothing while the drawer is open
  expect(await page.evaluate(() => window.location.hash)).toBe('#/')
  await expect(page.locator('.bn-drawer')).toBeVisible()
  expect(await page.locator('.bn-shell').getAttribute('data-rail'), 'Cmd-. moved the rail under the drawer').toBe(railBefore)
})

test('the first Tab reaches the skip link, and a navigation hands focus to the screen (UX-092)', async ({ page }) => {
  await open(page, RING[0])
  await page.keyboard.press('Tab')
  const skip = page.getByRole('button', { name: 'Skip' })
  await expect(skip).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.bn-view') !== null)).toBe(true)

  // a sidebar link pressed from the keyboard: focus lands on the new screen, not on the link
  await page.locator(`${NAV_LINK}[href="#/codes"]`).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator(VIEW['#/codes'])).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.bn-view') !== null && document.activeElement?.closest('.bn-side') === null)).toBe(true)

  // a chord from nowhere: the same
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press(',')
  await page.keyboard.press('i')
  await expect(page.locator(VIEW['#/inventory'])).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.bn-view') !== null)).toBe(true)
})

test('the phone tab bar lights More when the screen is behind it (UX-046)', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page, '#/pricing')
  const more = page.getByRole('button', { name: 'More' })
  await expect(more).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.bn-topbar').getByRole('button', { name: 'Menu' }), 'one door to the drawer (UX-072)').toHaveCount(0)

  await open(page, '#/capture')
  await expect(more).not.toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.bn-tabbar a[href="#/capture"]')).toHaveAttribute('aria-current', 'page')
})

/* `--bn-rail-break-px` is the one home of the width under which the sidebar folds. With no token there is no break, so the
   sidebar stays open. 1100 is under the token and over the widths that the stylesheet folds by itself. */
for (const token of ['set', 'missing'] as const) {
  test(`at 1100 the sidebar ${token === 'set' ? 'folds under the rail break token' : 'stays open with no rail break token'}`, async ({ page }) => {
    if (token === 'missing') {
      await page.addInitScript(() => {
        const style = document.createElement('style')
        style.textContent = ':root { --bn-rail-break-px: initial !important; }'
        document.documentElement.appendChild(style)
      })
    }
    await setViewport(page, { width: 1100, height: 900 })
    await open(page, RING[0])
    const read = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bn-rail-break-px').trim())
    const label = page.locator('.bn-side .bn-nav-text').first()
    if (token === 'set') {
      expect(Number(read), 'scope: the token is read, and 1100 is under it').toBeGreaterThan(1100)
      await expect(label, 'control: the sidebar is folded').toBeHidden()
    } else {
      expect(read, 'scope: the token is gone').toBe('')
      await expect(label, 'the sidebar folded by a width that no token holds').toBeVisible()
    }
  })
}

/* ux-wave1 (UX audit A1, A5). Red on main until the rail and the palette carry what they draw. */

/* ux-wave1 A1 / R7. At 820 the sidebar is the icon rail (`--bn-rail-break-px` is 1280), so every
   visible label is hidden and the name has to come from somewhere else. The case reads each item's
   own label from the DOM, then asks the accessibility tree for an element of that role whose name
   starts with that label. It asserts rail mode first, so a width that still shows labels cannot
   pass it. The Theme button's name is its content text ("Theme"). */
test('ux-wave1: at 820 every rail item has an accessible name equal to its label', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1000 })
  await open(page, RING[0])
  const side = page.locator('.bn-side')
  await expect(side.locator('.bn-nav-text').first()).toBeHidden()

  const items = await side.locator('a.bn-nav-link, .bn-side-foot button').evaluateAll((els) =>
    els.map((el) => ({
      role: el.tagName === 'A' ? 'link' : 'button',
      label: (el.querySelector('.bn-nav-text, .bn-side-foot-text')?.textContent ?? '').trim(),
    })),
  )
  expect(items.filter((i) => i.label === 'Pull'), 'the rail carries its Pull anchor').not.toHaveLength(0)
  expect(items.some((i) => i.label === 'Go To'), 'Go to is in the rail').toBe(true)
  expect(items.some((i) => i.label === 'Theme'), 'Theme is in the rail').toBe(true)
  expect(items.filter((i) => i.label === ''), 'every rail item carries a label to name it by').toEqual([])

  for (const item of items) {
    const name = new RegExp(`^${item.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
    await expect
      .soft(side.getByRole(item.role as 'link' | 'button', { name }), `rail ${item.role} "${item.label}" has no accessible name`)
      .not.toHaveCount(0)
  }
})

/* ux-wave1 A5. The palette input has outline:none and, in the kit, no replacement ring. The case
   measures the input and its wrapper focused and then blurred, and asks for a difference in the
   outline or the box-shadow. Comparing against the blurred state keeps a resting shadow from
   passing the case by itself. */
test('ux-wave1: the palette input shows a focus indicator when focused', async ({ page }) => {
  await open(page, RING[0])
  await page.keyboard.press('Meta+k')
  const input = page.getByPlaceholder('Pricing, Orders, or a card name…')
  await expect(input).toBeVisible()

  const snap = () =>
    input.evaluate((el) => {
      const pick = (node: Element) => {
        const cs = getComputedStyle(node)
        return { outline: `${cs.outlineStyle} ${cs.outlineWidth}`, shadow: cs.boxShadow }
      }
      return { self: pick(el), wrap: pick(el.parentElement ?? el) }
    })

  // The palette's first-focus frame refocuses the input if the blur lands before it, so wait it out.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  await input.blur()
  await expect(input).not.toBeFocused()
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  await expect(input).not.toBeFocused()
  const blurred = await snap()
  await input.focus()
  await expect(input).toBeFocused()
  const focused = await snap()

  const visibleOutline = (s: { outline: string }) => !s.outline.startsWith('none') && !s.outline.endsWith(' 0px')
  const indicator =
    visibleOutline(focused.self) ||
    visibleOutline(focused.wrap) ||
    focused.self.shadow !== blurred.self.shadow ||
    focused.wrap.shadow !== blurred.wrap.shadow
  expect(indicator, `focused palette input has no outline or box-shadow change: ${JSON.stringify({ blurred, focused })}`).toBe(true)
})

/* ux-wave1 A6. Taps on a button or a link wait for a double-tap zoom unless `touch-action` says
   otherwise. The case reads the computed value on every visible button and link on the screen and
   asks for `manipulation` on each. Hidden elements are skipped, so a drawer that is not open
   cannot carry the case. */
test('ux-wave1: visible buttons and links set touch-action to manipulation', async ({ page }) => {
  await open(page, RING[0])
  const values = await page.locator('button, a[href]').evaluateAll((els) =>
    els
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => `${el.tagName.toLowerCase()}:${getComputedStyle(el).touchAction}`),
  )
  expect(values.length, 'the screen draws buttons and links to measure').toBeGreaterThan(0)
  expect(values.filter((v) => !v.endsWith(':manipulation')).slice(0, 8)).toEqual([])
})

/* ux-wave1 A6, the tap highlight. A tap on a button flashes the browser's default highlight unless the
   button sets its own color. The case reads `-webkit-tap-highlight-color` on every visible button and
   asks that none of them is fully transparent (rgba(0, 0, 0, 0)). */
test('ux-wave1: visible buttons do not have a transparent tap highlight', async ({ page }) => {
  await open(page, RING[0])
  const highlights = await page.locator('button').evaluateAll((els) =>
    els.filter((el) => el.getClientRects().length > 0).map((el) => getComputedStyle(el).getPropertyValue('-webkit-tap-highlight-color')),
  )
  expect(highlights.length, 'the screen draws buttons to measure').toBeGreaterThan(0)
  expect(highlights.filter((c) => c.replace(/\s/g, '') === 'rgba(0,0,0,0)').slice(0, 8), 'a visible button has a transparent tap highlight').toEqual([])
})

/* ux-wave1 A7. A sheet that scrolls its own body must not chain the scroll to the page behind it.
   The case opens the keys sheet, which is an overlay with its own scrolling body, and reads the
   overscroll-behavior of that body. */
test('ux-wave1: an overlay body contains its own overscroll', async ({ page }) => {
  await open(page, RING[0])
  await page.keyboard.press('?')
  await expect(page.locator('.app-keys[role="dialog"]')).toBeVisible()
  const body = page.locator('.app-keys .bn-overlay-body, .bn-overlay-body').first()
  await expect(body, 'the keys sheet draws an overlay body').toBeVisible()
  const behavior = await body.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { x: cs.overscrollBehaviorX, y: cs.overscrollBehaviorY }
  })
  expect(behavior).toEqual({ x: 'contain', y: 'contain' })
})

/* ux-wave1 A9. A heading that wraps onto a second line should balance its lines, so no single word
   is left alone on the last one. The case reads `text-wrap-style` (or the `text-wrap` shorthand
   where the first is absent) on every visible page title and section heading of the Pricing screen,
   and asks for `balance` on each. */
test('ux-wave1: visible page and section headings balance their lines', async ({ page }) => {
  await open(page, '#/pricing')
  const headings = await page.locator('.bn-title, h2, h3').evaluateAll((els) =>
    els
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const cs = getComputedStyle(el)
        return `${el.tagName.toLowerCase()}:${cs.getPropertyValue('text-wrap-style') || cs.getPropertyValue('text-wrap')}`
      }),
  )
  expect(headings.length, 'the screen draws headings to measure').toBeGreaterThan(0)
  expect(headings.filter((h) => !h.includes('balance')).slice(0, 8)).toEqual([])
})

/* ---- the sheet lists only keys that work, and the shell takes only keys that do something ---------- */

test('R Reload is listed under the screens that bind it, never under Anywhere', async ({ page }) => {
  await open(page, '#/inventory')
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Shortcuts' })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('searchbox').fill('reload')
  await expect(sheet.getByRole('heading', { name: 'Pricing' })).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Anywhere' }), 'R is listed for every screen, and most bind no R').toHaveCount(0)
  for (const name of ['Codes', 'Slabs']) await expect(sheet.getByRole('heading', { name }), `${name} binds R and lists none`).toBeVisible()
})

for (const [hash, rows] of [['/#/revenue', 1], ['/#/revenue?lens=mix', 0]] as const) {
  test(`the shortcuts sheet on ${hash} offers the product search key ${rows} times`, async ({ page }) => {
    await stub(page)
    /* The Mix view's own read, answered and not the subject. */
    await page.route(/\/stock\/mix$/, (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_in_this_case', message: 'Not stubbed in this case.' } }) }),
    )
    await page.goto(hash)
    await expect(page.locator('main.revenue')).toBeVisible()
    await page.keyboard.press('?')
    const sheet = page.getByRole('dialog', { name: 'Shortcuts' })
    await expect(sheet.getByRole('heading', { name: 'Anywhere' })).toBeVisible()
    await expect(sheet.getByText('Jump into the product search field')).toHaveCount(rows)
  })
}

for (const [width, works] of [[1440, true], [820, false]] as const) {
  test(`at ${width}, the sidebar key and its palette command ${works ? 'work' : 'are not offered, and store nothing'}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, '#/')
    const stored = () =>
      page.evaluate(async () => {
        const mod = await import(('/src/deviceMemory' + '.ts'))
        return mod.storedRail() as boolean | null
      })
    expect(await stored()).toBeNull()

    await page.keyboard.press('Meta+.')
    await page.keyboard.press('Meta+k')
    const palette = page.getByRole('dialog', { name: 'Go To', exact: true })
    await expect(palette).toBeVisible()
    if (works) expect(await stored(), 'the key did not store the choice').not.toBeNull()
    else expect(await stored(), 'a key that changed nothing on screen stored a choice for the wide window').toBeNull()
    await palette.getByRole('combobox').fill('the sidebar')
    await expect(palette.getByRole('option', { name: /(Collapse|Expand) the sidebar/ })).toHaveCount(works ? 1 : 0)
  })
}

const oneCard = (sku: string, name: string) => ({
  query: name,
  groups: [
    {
      sku, names: [name], number: '63', printed_total: '102', number_display: '063/102',
      set_hint: null, set: 'Base Set', rarity: 'Common', condition: 'Near Mint',
      listed: { pushed: 0, staged: 0, live: 0 }, sold_here: 0, live_as_of: null, on_hand: 1, listable: 1, copies: [],
    },
  ],
})

test('Enter while a new card search is out never opens the previous search\'s card', async ({ page }) => {
  await open(page, RING[0])
  let asked = false
  await page.route(/\/search\?/, (route) => {
    if (new URL(route.request().url()).searchParams.get('q') !== 'abra') {
      asked = true
      return new Promise<void>(() => {}) // the second search never answers
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(oneCard('4242', 'Abra')) })
  })
  await page.keyboard.press('Meta+k')
  const palette = page.getByRole('dialog', { name: 'Go To', exact: true })
  const input = palette.getByRole('combobox')
  await input.fill('abra')
  await expect(palette.getByRole('option', { name: /Abra/ })).toBeVisible()
  await input.fill('zubat')
  await expect.poll(() => asked, 'the second search was never sent').toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-bn-sheet-host="product"]'), 'Enter opened the card of the previous query').toHaveCount(0)
  await expect(palette).toBeVisible()
})

test('Cmd K over two open layers opens no third one and blanks nothing', async ({ page }) => {
  await stub(page)
  await page.goto('/#/gallery')
  const opener = page.locator('[data-kit-open="layered"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  const first = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The first layer' })
  await first.locator('[data-kit-open="second"]').click()
  const second = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The second layer' })
  await expect(second).toBeVisible()

  await page.keyboard.press('Meta+k')
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect(second, 'the screen under the key is gone').toBeVisible()
  await expect(first).toBeVisible()
  await expect(page.locator('.bn-cmdk')).toHaveCount(0)
})

/* ---- a crash never leaves a blank page ------------------------------------------------------------- */

test('a crash in a sheet over a screen leaves words and a way to reload, never a blank page', async ({ page }) => {
  await open(page, RING[0])
  await page.evaluate(async () => {
    const mod = await import(('/src/kit/sheets' + '.ts'))
    mod.registerSheet('product', () => {
      throw new Error('a sheet that crashes')
    })
    mod.openSheet('product', { sku: '1' })
  })
  await expect(page.getByRole('button', { name: /reload/i }), 'the page is blank: no words and no way out').toBeVisible()
  /* A fresh load, so the case does not end on the crash page the seal refuses. */
  await page.reload()
  await expect(page.locator(VIEW[RING[0]])).toBeVisible()
})

test('"Go home" on a crashed Home opens Home again', async ({ page }) => {
  await stub(page)
  /* Crash the first load only: a door that loads the app again must not crash it again. */
  await page.addInitScript(() => {
    if (window.name === 'home-crashed') return
    window.name = 'home-crashed'
    ;(window as unknown as { __crashHome?: boolean }).__crashHome = true
  })
  await page.route(/\/src\/Home\.tsx(\?|$)/, async (route) => {
    const response = await route.fetch()
    const body = await response.text()
    const anchor = 'export function Home() {'
    expect(body.includes(anchor), 'the served Home.tsx has no `export function Home() {` line').toBe(true)
    await route.fulfill({ response, body: body.replace(anchor, `${anchor}\nif (window.__crashHome) throw new Error('Home crashed');`) })
  })
  await page.goto('/#/')
  const door = page.getByRole('link', { name: /Go home/ })
  await expect(door).toBeVisible()
  await page.evaluate(() => {
    ;(window as unknown as { __crashHome?: boolean }).__crashHome = false
  })
  await door.click()
  await expect(page.locator('main.home'), '"Go home" did nothing').toBeVisible()
})

/* ---- which build the page is ---------------------------------------------------------------
 * A merge rebuilds the app, and most merges restart the server, while a tab stays open on the old
 * bundle. The page may say only what it knows, offers Reload on the next screen opened when the server
 * serves another build, and leaves the press to the person. */

const RUNS_LATEST = /latest code|running your latest|up to date|newest/i
const NEWER = /newer Banchi/i
/** Opens a screen and waits until it is drawn, so that an offer which was due on it is up. */
async function show(page: Page, hash: (typeof RING)[number]) {
  await openScreen(page, hash)
  await expect(page.locator(VIEW[hash])).toBeVisible()
  await afterPaint(page)
}
/** A page built from `build-1`, open on `hash`, under a server that serves `served`. */
async function openBuilt(page: Page, hash: (typeof RING)[number] = '#/', served = 'build-1') {
  const says = { boot: 'boot-1', build: served }
  await stub(page)
  await pageBuiltFrom(page, () => 'build-1')
  const poll = await serverNames(page, says, STATUS)
  const loads = pageLoads(page)
  await page.goto(`/${hash}`)
  await expect(page.locator(VIEW[hash])).toBeVisible()
  await poll()
  return { says, poll, loads }
}

test('after a restart the toast says the server restarted, and claims nothing about the code the tab runs', async ({ page }) => {
  await stub(page)
  const says = { boot: 'boot-1' }
  const poll = await serverNames(page, says, STATUS)
  await page.goto('/#/')
  await expect(page.locator(VIEW['#/'])).toBeVisible()
  await poll()

  says.boot = 'boot-2'
  const restarted = page.locator('.bn-toast').filter({ hasText: 'Server restarted' })
  await expect(async () => {
    await poll()
    await expect(restarted).toBeVisible({ timeout: 500 })
  }).toPass({ timeout: 10_000 })
  await expect(restarted, 'the toast claims the tab runs new code, and nothing reloaded it').not.toContainText(RUNS_LATEST)
  await expect(offerReload(page), 'no build was named, so nothing is offered').toHaveCount(0)
})

test('a server that serves another build than the page offers Reload, with no restart, and only then', async ({ page }) => {
  const { says, poll } = await openBuilt(page)
  await poll()
  await show(page, '#/inventory')
  await show(page, '#/')
  await expect(offerReload(page), 'the server serves the build this page is: nothing to offer').toHaveCount(0)
  await expect(page.getByText(NEWER)).toHaveCount(0)

  says.build = 'build-2'
  await offered(page, poll, 'the server serves a newer build and the page never says so')
  await expect(page.getByText(NEWER).first()).toBeVisible()
  await expect(page.getByText('Server restarted'), 'nothing restarted').toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(RUNS_LATEST)
})

test('a server that names no build, or a page with no name of its own, is offered nothing', async ({ page }) => {
  await stub(page)
  let built: string | null = null
  await pageBuiltFrom(page, () => built)
  const says: { boot: string; build?: string } = { boot: 'boot-1', build: 'build-2' }
  const poll = await serverNames(page, says, STATUS)
  await page.goto('/#/')
  await expect(page.locator(VIEW['#/'])).toBeVisible()
  await poll()
  await show(page, '#/inventory')
  await expect(offerReload(page), 'a dev page has no build of its own to differ').toHaveCount(0)

  built = 'build-1'
  delete says.build
  await page.reload()
  await expect(page.locator(VIEW['#/inventory'])).toBeVisible()
  await poll()
  await show(page, '#/')
  await expect(offerReload(page), 'an old server names no build').toHaveCount(0)

  says.build = 'build-2'
  await offered(page, poll, 'the same page is offered the newer build once the server names it', '#/inventory')
})

test('the offer of a newer build comes on the next screen only, lasts 20 seconds, comes once for a build, and never reloads by itself', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-10T12:00:00Z') })
  const { says, poll, loads } = await openBuilt(page)
  says.build = 'build-2'
  await poll()
  await afterPaint(page)
  await expect(offerReload(page), 'the offer came on the screen that was already open').toHaveCount(0)

  await show(page, '#/inventory')
  await expect(offerReload(page), 'the next screen has no offer of the newer build').toBeVisible()
  await expect(page.locator('.bn-toasts').getByText(NEWER)).toBeVisible()
  await page.clock.runFor(10_000)
  await expect(offerReload(page), 'the offer went before its 20 seconds').toBeVisible()
  await page.clock.runFor(15_000)
  await expect(offerReload(page), 'the offer still stands after its 20 seconds').toHaveCount(0)

  for (const hash of ['#/pricing', '#/'] as const) {
    await poll()
    await show(page, hash)
    await expect(offerReload(page), `the same build was offered again on ${hash}`).toHaveCount(0)
  }

  says.build = 'build-3'
  await poll()
  await show(page, '#/inventory')
  await expect(offerReload(page), 'a later build is not offered').toBeVisible()
  expect(loads.count, 'the page reloaded without a press').toBe(1)
})

test('a page whose build is old at its first load is offered nothing until a screen is opened', async ({ page }) => {
  const { poll } = await openBuilt(page, '#/', 'build-2')
  await poll()
  await afterPaint(page)
  await expect(offerReload(page), 'the offer came at the first load').toHaveCount(0)
  await show(page, '#/inventory')
  await expect(offerReload(page), 'the first screen opened has no offer').toBeVisible()
})

test('Capture takes no offer of a newer build, a standing one goes on arrival there, and the next plain screen offers it', async ({ page }) => {
  const { says, poll } = await openBuilt(page)
  says.build = 'build-2'
  await poll()
  await show(page, '#/capture')
  await expect(offerReload(page), 'the offer was posted on Capture').toHaveCount(0)
  await show(page, '#/inventory')
  await expect(offerReload(page), 'the screen after Capture has no offer').toBeVisible()

  /* The offer now stands on Inventory. It does not follow him onto Capture, and it was not used up there. */
  await show(page, '#/capture')
  await expect(offerReload(page), 'the offer posted on the screen before still stands on Capture').toHaveCount(0)
  await show(page, '#/')
  await expect(offerReload(page), 'the offer that Capture took away is counted as offered, so no later screen has it').toBeVisible()
})

test('the offer of a newer build moves nothing on screen', async ({ page }) => {
  /* Home draws no Reload of its own, so the one on screen is the offer. */
  const { says, poll } = await openBuilt(page)
  const view = page.locator(VIEW['#/'])
  for (const width of [1440, 820]) {
    says.build = 'build-1'
    await setViewport(page, { width, height: 900 })
    await page.reload()
    await expect(view.locator('h1')).toBeVisible()
    await expect(view.locator('[aria-busy="true"]')).toHaveCount(0)
    await page.evaluate(() => document.fonts.ready)
    await poll()
    await expect(offerReload(page)).toHaveCount(0)
    /* The page enters with a short slide, so both reads wait for it to end. */
    const boxes = async () => {
      await settleMotion(page)
      return [await view.boundingBox(), await view.locator('h1').boundingBox()]
    }
    const before = await boxes()
    says.build = 'build-2'
    await offered(page, poll, `no offer at ${width}`)
    expect(await boxes(), `the offer moved the screen at ${width}`).toEqual(before)
  }
})

test('Reload of a newer build, pressed with nothing out, loads the page again', async ({ page }) => {
  const { says, poll, loads } = await openBuilt(page)
  says.build = 'build-2'
  await offered(page, poll, 'no offer of the newer build')
  await offerReload(page).click()
  await expect.poll(() => loads.count, { message: 'the press did not reload the page' }).toBe(2)
})

test('Reload of a newer build, pressed with a typed paste not yet read, keeps the paste', async ({ page }) => {
  const { says, poll, loads } = await openBuilt(page, '#/orders')
  const paste = page.locator('textarea.orders-paste-box')
  await paste.fill('{"orders": []}')
  says.build = 'build-2'
  await poll()

  /* Leave Orders first: the paste outlives that screen, and the screen's own guard does not. */
  page.once('dialog', (dialog) => void dialog.accept())
  await page.evaluate(() => {
    window.location.hash = '#/'
  })
  await expect(page.locator(VIEW['#/'])).toBeVisible()
  await expect(paste).toHaveCount(0)

  let asked = 0
  page.on('dialog', (dialog) => {
    asked += 1
    void dialog.dismiss()
  })
  await offerReload(page).click()
  await poll() // an answered read after the press: a reload would have asked for the document by now
  expect(asked, 'the press did not ask before it threw the paste away').toBe(1)
  expect(loads.count, 'Reload threw away what was typed').toBe(1)
  await page.evaluate(() => {
    window.location.hash = '#/orders'
  })
  await expect(paste).toHaveValue('{"orders": []}')
  await paste.fill('')
  await expect.poll(() => unloadPrevented(page), 'a cleared paste still holds the page').toBe(false)
})

/* The Codes names are typed for a press that reserves codes, and each outlives its sheet. */
test('a typed order name for a reserve holds the page until the press stores it', async ({ page }) => {
  await stub(page)
  await seedPopulatedCodes(page)
  await page.route(/\/codes\/export$/, (route) => {
    const asked = route.request().postDataJSON() as { confirm?: boolean; orderId?: string; order_id?: string }
    const body = asked.confirm
      ? { count: 1, codes: [], order_id: 'order-a', note: 'Reserved.' }
      : { available: 1, lane: 'bulk', sample: [], note: 'PREVIEW. Nothing is reserved.' }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.goto('/#/codes')
  await page.getByRole('button', { name: /Hand Codes to a Buyer/ }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Hand Codes to a Buyer' })
  await sheet.getByRole('button', { name: /^Preview the/ }).click()
  const name = sheet.getByRole('textbox', { name: /Order name/ })
  await expect(name).toBeVisible()
  expect(await unloadPrevented(page), 'no name is typed, so nothing asks').toBe(false)
  await name.fill('order-a')
  await expect.poll(() => unloadPrevented(page), 'a typed order name does not hold the page').toBe(true)
  await sheet.getByRole('button', { name: /^Reserve/ }).click()
  await expect.poll(() => unloadPrevented(page), 'the reserved name still holds the page').toBe(false)
})

test('a typed lot name holds the page until the press stores it', async ({ page }) => {
  await stub(page)
  await seedPopulatedCodes(page)
  await page.route(/\/codes\/lots$/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const asked = route.request().postDataJSON() as { confirm?: boolean }
    const plan = { count: 3, box: null, scope: 'count', delivery: 'digital', by_product: [], sets: [], premium_in_lot: 0, venue: 'ebay', sample: [] }
    const body = asked.confirm
      ? { ...plan, built: true, lot_id: 'lot-a', note: 'Reserved.' }
      : { ...plan, built: false, note: 'PREVIEW. Nothing is reserved.' }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.goto('/#/codes')
  await page.getByRole('button', { name: /Build a Lot/ }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Build a Lot' })
  await sheet.getByRole('button', { name: 'Digital' }).click()
  await sheet.getByPlaceholder('1000').fill('3')
  await sheet.getByRole('button', { name: 'Plan the lot' }).click()
  const name = sheet.getByRole('textbox', { name: /Lot name/ })
  await expect(name).toBeVisible()
  expect(await unloadPrevented(page), 'no name is typed, so nothing asks').toBe(false)
  await name.fill('lot-a')
  await expect.poll(() => unloadPrevented(page), 'a typed lot name does not hold the page').toBe(true)
  await sheet.getByRole('button', { name: /^Reserve/ }).click()
  await expect.poll(() => unloadPrevented(page), 'the built lot name still holds the page').toBe(false)
})

/* Safari on iPhone and iPad fires no `beforeunload`, so the press asks with a question of the app's own. */
test('Reload of a newer build, pressed while a write is still out, asks by itself, once, and does not cut it off', async ({ page }) => {
  const { says, poll, loads } = await openBuilt(page, '#/orders')
  let asked = 0
  /* Never answered: the write stays out for the whole case. */
  await page.route(/\/orders\/fetch$/, () => {
    asked += 1
  })
  await page.locator('.orders-stage').getByRole('button', { name: 'Fetch from TCGplayer', exact: true }).click()
  await expect.poll(() => asked, { message: 'the fetch reached the server' }).toBe(1)
  says.build = 'build-2'
  await offered(page, poll, 'no offer of the newer build')

  const questions: string[] = []
  let leave = false
  page.on('dialog', (dialog) => {
    questions.push(dialog.type())
    void (leave ? dialog.accept() : dialog.dismiss())
  })
  await offerReload(page).click()
  await poll()
  expect(loads.count, 'Reload cut off a write that had no answer yet').toBe(1)
  expect(questions, 'the press left the question to `beforeunload`').toEqual(['confirm'])

  /* He stops the reload by hand: the document request gets no new page, and this one stays with its write out. */
  await page.route('**/*', (route) =>
    route.request().isNavigationRequest() ? route.abort('aborted') : route.fallback(),
  )
  leave = true
  await offerReload(page).click()
  await expect.poll(() => loads.count, { message: 'an accepted question did not reload the page' }).toBe(2)
  expect(questions, 'an accepted Reload was asked about a second time').toEqual(['confirm', 'confirm'])

  /* The yes covered that one unload alone. He has pressed nothing on the page since, and it asks again. */
  await expect.poll(() => unloadPrevented(page), 'after a stopped reload, a tab close asks nothing').toBe(true)
})

/* These POSTs carry a body and change nothing, so leaving the page loses nothing while one is out. */
test('a POST that only reads holds no unload while it is out, and a write does', async ({ page }) => {
  await stub(page)
  await page.goto('/#/')
  await expect(page.locator(VIEW['#/'])).toBeVisible()

  /** Calls one client function and leaves its answer out until the returned function runs. */
  const callAndHold = async (name: string, path: RegExp, arg: unknown) => {
    let asked = 0
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(path, async (route) => {
      asked += 1
      await held
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await page.evaluate(
      async ([call, value]) => {
        const client = (await import('/src/server.ts' as string)) as Record<string, (value: unknown) => Promise<unknown>>
        ;(window as unknown as { __out: Promise<unknown> }).__out = client[call as string]!(value).catch(() => {})
      },
      [name, arg] as const,
    )
    await expect.poll(() => asked, { message: `${name} reached the server` }).toBe(1)
    return async () => {
      release()
      await page.evaluate(() => (window as unknown as { __out: Promise<unknown> }).__out)
    }
  }

  const reads: [string, RegExp, unknown][] = [
    ['walkPlan', /\/orders\/walk-plan$/, ['a']],
    ['fetchOrderPicks', /\/orders\/picks$/, ['a']],
    ['getInventoryCopies', /\/inventory\/copies$/, ['1']],
    ['preflightRun', /\/pipeline\/preflight$/, { selection: { state: 'captured' } }],
    ['waitingCards', /\/pipeline\/waiting$/, { state: 'captured' }],
    ['previewOrders', /\/orders\/fetch$/, undefined],
  ]
  for (const [name, path, arg] of reads) {
    const answer = await callAndHold(name, path, arg)
    expect.soft(await unloadPrevented(page), `${name} only reads, is still out, and holds the page`).toBe(false)
    await answer()
  }

  const answer = await callAndHold('releaseBoxListings', /\/boxes\/1\/listings\/release$/, 1)
  expect(await unloadPrevented(page), 'a write that is still out does not hold the page').toBe(true)
  await answer()
})

/* The box number and the store index stay inside the store (a place is a box name, a section and a card). */
test('a Codes photograph link never names a slot number', async ({ page }) => {
  await stub(page)
  await seedPopulatedCodes(page)
  /* The page opens at the root first: the ledger's route pattern would answer a load of `/#/codes` itself. */
  await page.goto('/')
  await openScreen(page, '#/codes')
  const link = page.getByRole('link', { name: /^Open the Photograph at / }).first()
  await expect(link, 'control: a photograph link is drawn').toBeVisible()
  await expect(page.getByRole('link', { name: /Slot \d/ }), 'no link label names a slot number').toHaveCount(0)
})
