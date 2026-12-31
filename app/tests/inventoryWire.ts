import { expect, type Locator, type Page, type Route } from '@playwright/test'
import { settleFonts } from './fontsReady'
import { settleAnimations } from './shell'
import { card, group } from './cardFixtures'

/* THE INVENTORY SCREEN'S WIRE, ONE HOME for the specs that open `#/inventory` over a small answered store.
 *
 * `#/inventory` reads `GET /boxes` on mount, `GET /inventory/<box>` for the walk, `GET /search?q=` for
 * the search field, and five shelves that are empty for these specs (the graveyard, the queues, the
 * orders, the run list and the photographs). Each spec that opens the screen answers those reads, and
 * before this file `search-card-pick.spec.ts` was the only one that did.
 *
 * A RETURN-READ SPEC NEEDS THE ANSWER TO CHANGE BETWEEN TWO READS. So every handler here reads `store`
 * when its request arrives, never at the call: a spec that sets `store.cards` or `store.search` after the
 * first read serves the second read a different answer, which is how a test puts another window between
 * the two. A spec that never changes its store gets the same answer every time, as before.
 *
 * THE RENGAR TRIO is the fixture both specs share: two printings of Rengar, Unseen and one Rengar,
 * Pouncing in a second section. `RENGAR_BOXES` is the one box that holds them. */

export interface InventoryStore {
  /** `GET /boxes`: the box roster the screen reads on mount. */
  boxes: unknown
  /** Each box's `content_digest`, sent only when the read asks `?with_digest=1`, as `do_boxes` sends it. */
  digest?: string
  /** `GET /inventory/1`: box 1's cards, keyed `box/index`. */
  cards: Record<string, unknown>
  /** `GET /search?q=`: the answer to one query. */
  search: (query: string) => unknown
  /** `GET /orders`: the open orders (`ordersBody`). Absent is "no orders". */
  owed?: readonly OwedOrder[]
}

/** A one-pixel photograph for any `/photo/<box>/<index>` read: a case that draws a tile needs a frame, not a picture. */
export const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>'

export const RENGAR_BOXES = {
  boxes: [
    {
      box: 1, bid: 1, name: null, sections: [], state: 'open', capacity: 100, fill: 3,
      next_index: 4, cards: 3, on_hand: 3, sold: 0, retired: 0, moved: 0, listed: 0,
      sections_detail: [
        { section: 1, start: 1, end: 2, count: 2 },
        { section: 2, start: 3, end: 3, count: 1 },
      ],
    },
  ],
}

export const RENGAR_CARDS = {
  '1/1': { ...card({ box: 1, index: 1, section: 1, name: 'Rengar, Unseen', number: '024', sku: '9300001', condition: 'Near Mint Foil' }), printed_total: '219' },
  '1/2': { ...card({ box: 1, index: 2, section: 1, name: 'Rengar, Unseen (Alternate Art)', number: '024a', sku: '9300002', condition: 'Near Mint Foil' }), printed_total: '219' },
  '1/3': { ...card({ box: 1, index: 3, section: 2, name: 'Rengar, Pouncing', number: '025', sku: '9300003', condition: 'Near Mint' }), printed_total: '221' },
}

/** One `SearchGroup` per SKU, ranked as a name prefix (the server's `_RANK_NAME_PREFIX`, 1).
 *  Rank 0 would be an exact-number tie and would open the old chooser on its own. */
function renGroup(over: {
  sku: string
  name: string
  number: string
  printedTotal: string
  condition: string
  key: string
  index: number
  section: number
}) {
  return {
    ...group({
      sku: over.sku,
      name: over.name,
      number: over.number,
      set: 'Unleashed',
      rarity: 'Rare',
      condition: over.condition,
      key: over.key,
      box: 1,
      index: over.index,
      section: over.section,
    }),
    printed_total: over.printedTotal,
    number_display: `${over.number}/${over.printedTotal}`,
    rank: 1,
  }
}

export const UNSEEN_PLAIN = renGroup({ sku: '9300001', name: 'Rengar, Unseen', number: '024', printedTotal: '219', condition: 'Near Mint Foil', key: '1/1', index: 1, section: 1 })
export const UNSEEN_ALT = renGroup({ sku: '9300002', name: 'Rengar, Unseen (Alternate Art)', number: '024a', printedTotal: '219', condition: 'Near Mint Foil', key: '1/2', index: 2, section: 1 })
export const POUNCING = renGroup({ sku: '9300003', name: 'Rengar, Pouncing', number: '025', printedTotal: '221', condition: 'Near Mint', key: '1/3', index: 3, section: 2 })

/** Answers the reads `#/inventory` makes, from `store`. Registered after `sealEveryTest`, so these win over
 *  the seal's own catch-all (newest first). A spec that needs one read to fail calls `route.fallback()` from
 *  its own newer handler for the other reads. */
export async function stubInventoryWire(page: Page, store: InventoryStore): Promise<void> {
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

  await page.route(/\/photo\/\d+\/\d+/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }),
  )
  await page.route(/\/pipeline\/runs$/, (route) => json(route, { runs: [] }))
  await page.route(/\/boxes(\?.*)?$/, (route) => {
    const asked = new URL(route.request().url()).searchParams.get('with_digest') === '1'
    const rows = (store.boxes as { boxes: object[] }).boxes
    return json(route, asked && store.digest !== undefined ? { boxes: rows.map((row) => ({ ...row, content_digest: store.digest })) } : store.boxes)
  })
  await page.route(/\/inventory\/1$/, (route) => json(route, { version: 2, cards: store.cards, listings: {} }))
  await page.route(/\/search\?/, (route) => {
    const asked = new URL(route.request().url()).searchParams.get('q') ?? ''
    return json(route, store.search(asked))
  })
  // Inventory's Deleted boxes shelf reads the burial lines; this store has none.
  await page.route(/\/graveyard(\?.*)?$/, (route) => json(route, { departed: [] }))
  await page.route(/\/queues$/, (route) => json(route, { review: [], parked: [] }))
  await page.route(/\/orders$/, (route) => json(route, store.owed === undefined ? { orders: [], updated_at: null } : ordersBody(store.owed)))
}

/** Answers the wire, goes to `#/inventory` and waits for the screen to draw. Call `watchShifts` first when a
 *  case measures movement, because it must be installed before the navigation. */
export async function openInventory(page: Page, store: InventoryStore): Promise<void> {
  await stubInventoryWire(page, store)
  await page.goto('/#/inventory')
  await settleFonts(page)
  await expect(page.locator('main').first()).toBeVisible()
}

/** Types the query and waits for its answer, then for the walk to draw it. */
export async function searchFor(page: Page, query: string): Promise<void> {
  // THE TYPED QUERY'S OWN ANSWER. Another read of `/search?` (a return's, a press's) can land first, so a wait on
  // any `/search` answer can return before the rows for this query are drawn.
  const answered = page.waitForResponse(
    (response) => response.url().includes('/search?') && new URL(response.url()).searchParams.get('q') === query,
  )
  await page.getByPlaceholder('Search').fill(query)
  await answered
  // Scope before subject: the answer is on screen before any Enter is pressed.
  await expect(page.locator('.browse-row, .browse-variants').first(), 'the search answered and the walk drew it').toBeVisible()
  // The rows stagger in: a case that measures movement after this must start from a settled walk.
  await settleAnimations(page)
}

export type OwedLine = { sku: string; outstanding: number; stoodDown?: boolean }
export type OwedOrder = { number: string; open?: boolean; status?: string; buyer?: string; placedAt?: string; lines: readonly OwedLine[] }

/** `GET /orders` as `server/capture_server.py` `do_orders` answers it. The list tier always sends `picks: []`
 *  (`include_picks=False`), so the SKU and `outstanding` on a line are all a screen has. A record is resolved while
 *  any line still owes, a canceled one included (`open: false`), and a stood-down line keeps its `outstanding`
 *  (only `progress[].closed_at` says it is stood down). */
export function ordersBody(owed: readonly OwedOrder[]) {
  return {
    summary: owed.length === 0 ? 'no orders' : `${owed.length} order`,
    orders: owed.map(({ number, open = true, status, buyer = 'A Buyer', placedAt, lines }) => ({
      key: `tcgplayer:${number}`, source: 'tcgplayer', number, placed_at: placedAt ?? null, status: status ?? (open ? 'Ready to Ship' : 'Canceled'),
      buyer, ship_to: null, first_seen: null, changed_at: null, wanted: 2, recorded: 0, open, terminal: !open,
      lines: lines.map((line) => ({ sku: line.sku, name: 'A card', quantity: Math.max(line.outstanding, 1) })),
      progress: lines.map((line) => ({
        sku: line.sku, wanted: Math.max(line.outstanding, 1), recorded: line.outstanding === 0 ? 1 : 0, outstanding: line.outstanding,
        over: 0, copies: [], by_hand: 0, reason: null, declared_kind: null, at: null,
        closed_at: line.stoodDown === true ? '2026-09-01T11:00:00+00:00' : null, closed_reason: line.stoodDown === true ? 'not_shipping' : null,
      })),
    })),
    resolution: {
      counts: {},
      orders: owed.map(({ number, lines }) => ({
        key: `tcgplayer:${number}`, number, complete: true, outstanding: lines.reduce((sum, line) => sum + line.outstanding, 0),
        lines: lines.map((line) => ({
          order: number, order_key: `tcgplayer:${number}`, sku: line.sku, reason: 'resolved', wanted: Math.max(line.outstanding, 1),
          owed: line.outstanding, fulfilled: line.outstanding === 0 ? 1 : 0, outstanding: line.outstanding, on_hand: 2, sold: 0,
          retired: 0, pooled: 0, line: { sku: line.sku, name: 'A card', quantity: Math.max(line.outstanding, 1) }, picks: [],
        })),
      })),
    },
  }
}

/** Two buyers wait for one SKU. The newer order stands first, so a screen that names the oldest has to order them. */
export function owedByTwo(sku: string): readonly OwedOrder[] {
  return [
    { number: '90202', buyer: 'Newer Buyer', placedAt: '2026-09-03T10:00:00+00:00', lines: [{ sku, outstanding: 1 }] },
    { number: '90201', buyer: 'Older Buyer', placedAt: '2026-09-01T10:00:00+00:00', lines: [{ sku, outstanding: 1 }] },
  ]
}

export const TWO_BUYERS_SAID = 'Older Buyer and Newer Buyer still need this card.'

/* WHETHER `words` CAN BE READ WHERE THEY STAND, inside `root`: drawn, and cut off by no ancestor that clips. Empty when
   they can, else what is wrong. A sentence behind a closed fold, cut by an ellipsis, or under a fixed height answers. */
export async function unreadableWords(root: Locator, words: string): Promise<string> {
  return root.evaluate((host, wanted) => {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
    let problem = 'the words are not on screen'
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = (node.textContent ?? '').indexOf(wanted)
      const parent = node.parentElement
      if (at < 0 || parent === null) continue
      if (getComputedStyle(parent).visibility !== 'visible') continue
      parent.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + wanted.length)
      const rects = [...range.getClientRects()]
      if (rects.length === 0) continue
      problem = ''
      for (let up: Element | null = parent; up !== null && up !== document.body; up = up.parentElement) {
        const style = getComputedStyle(up)
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
        const clip = up.getBoundingClientRect()
        if (rects.some((r) => r.left < clip.left - 1 || r.right > clip.right + 1)) problem = `the words are cut off sideways by .${up.className}`
        else if (rects.some((r) => r.top < clip.top - 2 || r.bottom > clip.bottom + 2)) problem = `the words are cut off in height by .${up.className}`
      }
      if (rects.some((r) => r.left < -1 || r.right > window.innerWidth + 1)) problem = 'the words run off the window'
      if (problem === '') return ''
    }
    return problem
  }, words)
}
