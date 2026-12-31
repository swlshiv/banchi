/* GROUP ORDERS BY PERSON, NOT BY NUMBER — `D193`.
 *
 * The owner walks drawers per PERSON, and until this module existed `#/orders` had no way to
 * say who two orders belonged to: `GET /orders` returns a flat `OrderRow[]` keyed on
 * `source:number`, and one buyer with three separate orders drew as three unrelated rows with
 * no thread between them. This is the one pure function that draws that thread — no fetch, no
 * store, no React: it takes the rows `GET /orders` already returned and folds them into
 * `BuyerGroup`s, the way `pipeline/orders.py` folds lines into an order.
 *
 * THE KEY IS FOLDED, AND THAT IS A COST NAMED RATHER THAN HIDDEN. `buyerKeyOf` trims,
 * collapses internal whitespace and normalizes case — the same reason `store/orders.py:
 * order_key` folds its own key, so two spellings of the same fact are not read as two facts.
 * What it costs: two different real people who happen to share a spelling (`"J Smith"` and
 * `"j   smith"`, or two customers both named "Alex") are merged into ONE walk. That is an
 * argued trade rather than an oversight — `groupBuyers` still returns every ORDER intact
 * inside the group (nothing is deduplicated, nothing is dropped), and the group's own header
 * enumerates each order beneath it with its own number and its own progress bar, so a
 * merged walk that turns out to be two people is still fully correctable per order. Silently
 * splitting near-duplicate spellings into separate walks was rejected: TCGplayer's own console
 * already normalizes nothing, so a trailing space or a stray capital would otherwise fracture
 * one person's history into two rows the owner has no way to recognise as the same buyer.
 *
 * AN ORDER WITH NO BUYER NAME GETS ITS OWN GROUP OF ONE, KEYED ON THE ORDER ITSELF
 * (`order:<key>`), never merged with any other nameless order — two strangers who both
 * declined to be named are not the same person, and the group's `name` is `null` so a screen
 * draws "No name · #<number>" rather than inventing one.
 *
 * SORTING AND THE 7-DAY SPLIT ARE BOTH CLIENT ARITHMETIC OVER WHAT THE SERVER ALREADY SENT —
 * nothing here calls the wire. `now` is a parameter rather than `Date.now()` read inside the
 * module for the reason every other pure module in this app takes its clock as an argument:
 * a test can pin it, and a screen can pass one `now` to `groupBuyers` and to the fetch
 * receipt above it so the two cannot disagree about what "today" means mid-render.
 */

import { isCanceled } from './revenueMath'
import type { OrderLineReason, OrderRow, ResolvedLine, ResolvedOrder } from './types'

/** How long a buyer with nothing open still counts as RECENT rather than sinking under the
 *  `Earlier` fold — a client-side cut on `placed_at`, not a server concept. */
export const RECENT_DAYS = 7

const RECENT_MS = RECENT_DAYS * 24 * 60 * 60 * 1000

/** One buyer's whole standing in the ledger, folded from every order that keys to them.
 *
 *  `orders` IS EVERY ORDER, complete and in `placed_at` DESC order (nulls last) — nothing
 *  here drops a record, which is what lets the "By order" fold under a merged walk stay a
 *  faithful per-order view. `open`/`wanted`/`recorded` are derived from `orders` and never
 *  stored separately from it, so they cannot drift from what a screen could recompute itself. */
export type BuyerGroup = {
  /** `name:<folded>` for a named buyer, `order:<order.key>` for a nameless one. Stable across
   *  a re-fetch as long as the buyer's folded spelling does not change. */
  key: string
  /** The VERBATIM spelling on the buyer's most recent order — never the folded key, which
   *  exists only to group. `null` for a nameless group. */
  name: string | null
  /** The order number, ONLY for a nameless group — what "No name · #<number>" reads off.
   *  `null` for a named group, where the header names every order individually instead. */
  number: string | null
  orders: OrderRow[]
  open: OrderRow[]
  /** Sum of `wanted` over `open` alone — a closed order's ask is no longer owed. */
  wanted: number
  /** Sum of `recorded` over `open` alone, for the same reason. */
  recorded: number
  /** The latest `placed_at` across every order in the group (open or not), or `null` if none
   *  of them carry one. */
  latest: string | null
}

/** Trim, collapse internal whitespace, and fold case and compatibility forms — the same
 *  three steps `store/orders.py:order_key` applies to its own key, for the same reason: a
 *  key a person cannot proofread by eye should not be sensitive to a stray space or a shift
 *  key. `normalize('NFKC')` folds width and compatibility variants (a full-width letter, a
 *  ligature) before `toLocaleLowerCase()` folds case, so the two operations do not fight
 *  over which one runs last. */
/** Exported so a search box can fold a typed query the same way — one folding rule, not a
 *  second copy of it (`orderView.ts:passesQuery`). */
export function foldName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').normalize('NFKC').toLocaleLowerCase()
}

/** The name a parcel goes to, when it is not the buyer's: `null` for "nothing to add".
 *
 *  ONE NAME WHEN THEY ARE THE SAME PERSON. The buyer and the ship-to compare folded by
 *  `foldName` (the buyer key's own rule), so a stray capital or a doubled space never makes
 *  one person look like two. A blank `ship_to` is no word at all. An order whose buyer has no
 *  name still draws its ship-to, because then it is the only name there is. The group key stays
 *  the buyer's: grouping by person is the buyer's job (`D193`) and this changes nothing there. */
export function shipToOf(order: Pick<OrderRow, 'buyer' | 'ship_to'>): string | null {
  const shipTo = order.ship_to?.trim() ?? ''
  if (shipTo === '') return null
  const buyer = order.buyer?.trim() ?? ''
  return buyer !== '' && foldName(buyer) === foldName(shipTo) ? null : shipTo
}

/** The group key an order belongs to. A blank or whitespace-only `buyer` is treated as no
 *  name at all, the same way `requiredText` in `orderPaste.ts` treats a blank string as
 *  absent — a feed that sent `"   "` said nothing, not something unpronounceable. */
export function buyerKeyOf(order: OrderRow): string {
  const buyer = order.buyer
  if (buyer !== null) {
    const trimmed = buyer.trim()
    if (trimmed !== '') return `name:${foldName(trimmed)}`
  }
  return `order:${order.key}`
}

function placedAtMs(placedAt: string | null): number {
  if (placedAt === null) return Number.NEGATIVE_INFINITY
  const parsed = Date.parse(placedAt)
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed
}

/** Newest first; an order with no `placed_at` sorts last, matching `pipeline/orders.py:
 *  Order`'s own rule that a timestamp-less order sorts last rather than first. */
function byPlacedAtDesc(a: OrderRow, b: OrderRow): number {
  return placedAtMs(b.placed_at) - placedAtMs(a.placed_at)
}

/** Groups with open work first (by latest desc), then closed groups (by latest desc) — the
 *  one comparator both the `recent` and `earlier` lists are sorted with, since `earlier`
 *  never holds an open group (see `groupBuyers`) and this reduces to "latest desc" there. */
function byOpenThenLatestDesc(a: BuyerGroup, b: BuyerGroup): number {
  const aOpen = a.open.length > 0
  const bOpen = b.open.length > 0
  if (aOpen !== bOpen) return aOpen ? -1 : 1
  return placedAtMs(b.latest) - placedAtMs(a.latest)
}

/** Fold every order in the ledger's answer into one group per buyer, split into `recent` and
 *  `earlier`.
 *
 *  `earlier` IS A BUYER WITH NOTHING OPEN WHOSE LATEST ORDER IS OLDER THAN `RECENT_DAYS`
 *  — including a buyer whose only order has no `placed_at` at all, which counts as earlier
 *  rather than recent: an undated closed order is not evidence of a live conversation. Any
 *  buyer with an open order stays in `recent` regardless of age, because an outstanding line
 *  does not become less real for being old — it becomes more worth surfacing. */
export function groupBuyers(
  orders: readonly OrderRow[],
  now: number,
): { recent: BuyerGroup[]; earlier: BuyerGroup[] } {
  const byKey = new Map<string, OrderRow[]>()
  for (const order of orders) {
    const key = buyerKeyOf(order)
    const bucket = byKey.get(key)
    if (bucket) bucket.push(order)
    else byKey.set(key, [order])
  }

  const recent: BuyerGroup[] = []
  const earlier: BuyerGroup[] = []
  const cutoff = now - RECENT_MS

  for (const [key, bucket] of byKey) {
    const sorted = [...bucket].sort(byPlacedAtDesc)
    const mostRecent = sorted[0]
    if (mostRecent === undefined) continue // unreachable: every bucket is seeded with one order
    const named = key.startsWith('name:')
    const open = sorted.filter((order) => order.open)
    let latest: string | null = null
    for (const order of sorted) {
      if (order.placed_at !== null && (latest === null || placedAtMs(order.placed_at) > placedAtMs(latest))) {
        latest = order.placed_at
      }
    }
    const group: BuyerGroup = {
      key,
      name: named ? mostRecent.buyer : null,
      number: named ? null : mostRecent.number,
      orders: sorted,
      open,
      wanted: open.reduce((sum, order) => sum + order.wanted, 0),
      recorded: open.reduce((sum, order) => sum + order.recorded, 0),
      latest,
    }

    if (group.open.length === 0 && (latest === null || placedAtMs(latest) < cutoff)) {
      earlier.push(group)
    } else {
      recent.push(group)
    }
  }

  recent.sort(byOpenThenLatestDesc)
  earlier.sort(byOpenThenLatestDesc)
  return { recent, earlier }
}

/** The reverse lookup a `?order=<key>` URL needs: which buyer group holds this order key, so
 *  a deep link resolves to a group rather than requiring its own selection concept. `null`
 *  when no group in either list carries it — a stale link into a ledger that has since
 *  changed shape under it. */
export function groupForOrderKey(
  groups: { recent: readonly BuyerGroup[]; earlier: readonly BuyerGroup[] },
  orderKey: string,
): BuyerGroup | null {
  const all = [...groups.recent, ...groups.earlier]
  const exact = all.find((group) => group.orders.some((order) => order.key === orderKey))
  if (exact !== undefined) return exact
  /* A bare order number, second, so a link written with the number the buyer sees still opens
     its buyer. Two buyers sharing it is no match: a guess would open the wrong one. */
  const byNumber = all.filter((group) => group.orders.some((order) => order.number === orderKey))
  return byNumber.length === 1 ? byNumber[0]! : null
}

/** A link's bare order number that two or more buyers' orders carry, and no store key. */
export function isSharedOrderNumber(
  groups: { recent: readonly BuyerGroup[]; earlier: readonly BuyerGroup[] },
  orderKey: string,
): boolean {
  const all = [...groups.recent, ...groups.earlier]
  if (all.some((group) => group.orders.some((order) => order.key === orderKey))) return false
  return all.filter((group) => group.orders.some((order) => order.number === orderKey)).length > 1
}

/* ---- a buyer's status: one state per order, the worst per buyer (UX-199). Pure, so Home's
   "Cannot be filled" press can name the same facet the Orders list filters on. */

export type Status = 'ready' | 'short' | 'look' | 'unresolved' | 'done'

/** TCGplayer's own word says this order shipped, in transit or delivered. Such an order stays open until it is stood
 *  down or completed (D63), so `terminal` does not say it. A positive match: a word not seen yet is not shipped. */
export function isShipped(status: string | null): boolean {
  // eslint-disable-next-line no-restricted-syntax -- fixed wire-status word, not a typed query.
  return (status ?? '').trim().toLowerCase().startsWith('shipped')
}

/** TCGplayer's own word says nothing of this order is left to send: shipped, or completed. The Add Orders sheet's
 *  stand-down and the list's hold at rest both ask it. A positive match: a word it does not know stays on screen
 *  (D113). A refunded or canceled order did not ship, so its cards may still be in the box: a stand-down as Already
 *  Shipped would hold them as gone (`store/orders.py` `gives_back`). */
export function isGoneAtFeed(status: string | null): boolean {
  /* Fixed wire-status words, not a typed query. */
  const word = (status ?? '').trim().toLowerCase()
  if (word.includes('refund') || word.includes('cancel')) return false
  return isShipped(status) || word.startsWith('completed')
}

/** The feed says these cards went out: a shipped order, open or not, or a completed one, which is `terminal` and not
 *  canceled. `store/orders.py` `has_gone_out` is the store's side of this. */
export function hasGoneOut(order: OrderRow): boolean {
  return !isCanceled(order.status) && (order.terminal || isShipped(order.status) || (order.status ?? '').startsWith('Completed'))
}

/** Which of the orders owing one card takes a sale first, the lowest rank winning: an open order whose cards have not
 *  gone out, then an open one that shipped, then a closed one. A sale never lands on a parcel that already went while a
 *  live order wants the card. The walk and Cards to Pull both pick by it. */
export function pickRank(order: OrderRow): number {
  if (!order.open) return 2
  return hasGoneOut(order) ? 1 : 0
}

/** A line whose on-hand copies were all pulled FOR THIS ORDER is short, not "none left"
 *  (UX-196): the owner's own sale is not a problem to look at. */
export function lineReason(order: OrderRow, line: ResolvedLine): OrderLineReason {
  if (line.reason !== 'no_copies_on_hand') return line.reason
  const got = order.progress.find((one) => one.sku === line.sku)?.recorded ?? 0
  return got > 0 ? 'short' : line.reason
}

/** A reason that says only that copies are short: fewer on hand than wanted, or none. Nothing in it is to check. */
export const isShortReason = (reason: OrderLineReason): boolean => reason === 'short' || reason === 'no_copies_on_hand'

/** Does this order still have a body worth drawing — a walk, its lines, a Pull button — even
 *  though `order.open` says no? An order the marketplace calls done for having every copy
 *  pulled already (`!open`, not `terminal`, nothing owed) has nothing left to walk. An order the
 *  marketplace calls done for its OWN reasons while copies are still owed (`terminal` and
 *  `wanted > recorded`) is the one the owner wants opened back up — `terminal` is `types.ts`'s
 *  own field, off `server/capture_server.py:_order_row`. THE ONE DISCRIMINATOR FOR THE WALK: the
 *  walk, its picks and its done state read it, never `order.open` alone. What is OWED is counted
 *  over the open orders only (`openCopiesOwed`). */
export function ownsAWalkableBody(order: OrderRow): boolean {
  if (order.open) return true
  /* A canceled order owes nothing, whatever its lines still say: the buyer's done line reads "Canceled", never a walk. */
  if (isCanceled(order.status)) return false
  /* A stood-down line (`closed_at`) owes nothing on the walk (`pipeline/walkplan.py:demand`'s own
     filter), so a terminal order is walkable while some line that is NOT stood down still owes,
     read per line: `order.wanted` sums every line, and one over-filled line would mask another
     that owes. Only an order with no progress rows falls back to the order-level sum.
     `!= null` (loose) as `Orders.tsx`'s `owedBySku` reads it. */
  if (!order.terminal) return false
  return copiesOwedOf(order) > 0
}

/** The copies an order still owes, counted per line that is NOT stood down (`closed_at`), so an over-filled line
 *  never hides another that owes. Only an order with no progress rows falls back to the order-level difference.
 *  The one count behind `ownsAWalkableBody` and the headline's "to pull". */
export function copiesOwedOf(order: OrderRow): number {
  if (order.progress.length === 0) return Math.max(0, order.wanted - order.recorded)
  return order.progress.reduce((sum, line) => (line.closed_at == null ? sum + Math.max(0, line.wanted - line.recorded) : sum), 0)
}

/** What the ledger has recorded against an order. `done` only when every line has its copies, a
 *  stood-down line included, and no line counts more than it wanted, so an over-filled line never
 *  hides a short one. Only an order with no progress rows is read off its totals. */
export function pulledOf(order: OrderRow): { done: boolean; pulled: number; wanted: number } {
  const lines: readonly { readonly wanted: number; readonly recorded: number }[] = order.progress.length === 0 ? [order] : order.progress
  return {
    done: lines.every((line) => line.recorded >= line.wanted),
    pulled: lines.reduce((sum, line) => sum + Math.min(line.recorded, line.wanted), 0),
    wanted: lines.reduce((sum, line) => sum + line.wanted, 0),
  }
}

/** THE ONE RULE FOR WHAT IS OWED (D63): the copies the OPEN orders still owe. A shipped order with
 *  unrecorded copies stays walkable and is never counted. The headline, a buyer's figures and Home
 *  all read this. */
export function openCopiesOwed(orders: readonly OrderRow[]): number {
  return orders.reduce((sum, order) => (order.open ? sum + copiesOwedOf(order) : sum), 0)
}

/** An order's answered lines, less the stood-down ones: a line with `closed_at` owes nothing
 *  (`pipeline/walkplan.py:demand`'s own filter). `!= null` (loose): a wire that omits the key reads as open. */
export function liveLinesOf(order: OrderRow, answers: ReadonlyMap<string, ResolvedOrder>): readonly ResolvedLine[] {
  return liveLines(order, answers.get(order.key)?.lines ?? [])
}

function liveLines(order: OrderRow, lines: readonly ResolvedLine[]): readonly ResolvedLine[] {
  const closed = new Set(order.progress.filter((row) => row.closed_at != null).map((row) => row.sku))
  return lines.filter((line) => !closed.has(line.sku))
}

export type CopyCounts = {
  /** What the open orders owe and a copy on hand can fill. */
  readonly toPick: number
  /** What the open orders owe and no copy on hand can fill. */
  readonly notInBoxes: number
  /** The part of `notInBoxes` that no line's own `outstanding` says: each line can be filled alone, not all together. */
  readonly shared: number
  /** What orders that went out, open or not, can still have from the copies the others leave (D63). An open one's
   *  copies are counted in `toPick` and `notInBoxes` too. */
  readonly shipped: number
}

/** The copies orders that went out can still have of one SKU: the orders still to send take theirs first (D63). The head,
 *  the panel and the walk rows all take the share from here. */
export function shippedShareOf(shippedOwed: number, onHand: number, unsentOwed: number): number {
  return Math.min(shippedOwed, Math.max(0, onHand - unsentOwed))
}

/** THE ONE RULE FOR WHAT IS LEFT TO PICK, per SKU over `orders`. Every order that wants a card is offered every copy of
 *  it (D212), so a shortage belongs to the SKU and never to one line: what the open orders owe past the copies on hand.
 *  `toPick` plus `notInBoxes` is what they owe. The headline, a buyer's figures, the walk and Home all count from this. */
export function copiesBySku(orders: readonly OrderRow[], answers: ReadonlyMap<string, ResolvedOrder>): ReadonlyMap<string, CopyCounts> {
  const sums = new Map<string, { owed: number; unfilled: number; onHand: number; unsent: number; shipped: number }>()
  for (const order of orders) {
    for (const line of liveLinesOf(order, answers)) {
      const sum = sums.get(line.sku) ?? { owed: 0, unfilled: 0, onHand: 0, unsent: 0, shipped: 0 }
      sum.onHand = Math.max(sum.onHand, line.on_hand)
      if (order.open) {
        sum.owed += line.owed
        sum.unfilled += line.outstanding
      }
      if (order.open && !hasGoneOut(order)) sum.unsent += line.owed
      else sum.shipped += Math.max(0, line.owed - line.outstanding)
      sums.set(line.sku, sum)
    }
  }
  return new Map(
    [...sums].map(([sku, { owed, unfilled, onHand, unsent, shipped }]) => {
      const notInBoxes = Math.min(owed, Math.max(unfilled, owed - onHand))
      const shared = notInBoxes - Math.min(owed, unfilled)
      return [sku, { toPick: owed - notInBoxes, notInBoxes, shared, shipped: shippedShareOf(shipped, onHand, unsent) }]
    }),
  )
}

/** `counts` with each card's shortage raised to what `shorts` says the store cannot give (the walk plan's, which a
 *  return reads and the orders read does not). A card named in `newer` takes the plan's figure even where it is lower: a
 *  copy came back since the orders were read. The copies move between "to pick" and "not in boxes", so the two still add
 *  up to what is owed. */
export function withShorts(
  counts: ReadonlyMap<string, CopyCounts>,
  shorts: ReadonlyMap<string, number>,
  newer: ReadonlySet<string>,
): ReadonlyMap<string, CopyCounts> {
  return new Map(
    [...counts].map(([sku, one]) => {
      const owed = one.toPick + one.notInBoxes
      const short = Math.min(owed, shorts.get(sku) ?? 0)
      const notInBoxes = newer.has(sku) ? short : Math.max(one.notInBoxes, short)
      return [sku, { ...one, toPick: owed - notInBoxes, notInBoxes }]
    }),
  )
}

export function totalCopies(bySku: ReadonlyMap<string, CopyCounts>): CopyCounts {
  let toPick = 0
  let notInBoxes = 0
  let shared = 0
  let shipped = 0
  for (const one of bySku.values()) {
    toPick += one.toPick
    notInBoxes += one.notInBoxes
    shared += one.shared
    shipped += one.shipped
  }
  return { toPick, notInBoxes, shared, shipped }
}

/** The open orders that want a card whose `figure` is above 0. A shortage belongs to every order that wants the card. */
export function openOrdersWanting(
  orders: readonly OrderRow[],
  answers: ReadonlyMap<string, ResolvedOrder>,
  bySku: ReadonlyMap<string, CopyCounts>,
  figure: 'notInBoxes' | 'shared',
): string[] {
  const wants = (order: OrderRow) => liveLinesOf(order, answers).some((line) => line.owed > 0 && (bySku.get(line.sku)?.[figure] ?? 0) > 0)
  return orders.filter((order) => order.open && wants(order)).map((order) => order.key)
}

/** What the open orders still want of one SKU, as a copy's Wanted mark says it: the first order's buyer, how many
 *  other buyers wait, and one sentence naming them all. `order` and `key` are the first order's number and store
 *  key, and the mark links to it. First is by `pickRank`, then the oldest, so the mark names the order a sale
 *  would be recorded on before one whose cards already went out. */
export type CopyClaim = {
  readonly order: string
  readonly key: string
  readonly buyer: string | null
  readonly more: number
  readonly said: string
}

/** Every SKU an open order still owes a copy of (D63: open orders only, never a stood-down line). Read off each
 *  order's own `progress`, never off the resolver, whose `outstanding` is its shortfall and is zero while a copy
 *  is on hand. An order with no `placed_at` counts as the newest. */
export function claimsBySku(orders: readonly OrderRow[]): ReadonlyMap<string, CopyClaim> {
  const age = (order: OrderRow) => {
    const at = placedAtMs(order.placed_at)
    return at === Number.NEGATIVE_INFINITY ? Number.MAX_SAFE_INTEGER : at
  }
  const owing = new Map<string, { copies: number; first: OrderRow; names: Map<string, string> }>()
  for (const order of [...orders].sort((a, b) => pickRank(a) - pickRank(b) || age(a) - age(b))) {
    if (!order.open) continue
    for (const line of order.progress) {
      if (line.closed_at != null || line.outstanding <= 0) continue
      const held = owing.get(line.sku) ?? { copies: 0, first: order, names: new Map<string, string>() }
      held.copies += line.outstanding
      const buyer = order.buyer?.trim() ?? ''
      held.names.set(buyerKeyOf(order), buyer === '' ? `order ${order.number}` : buyer)
      owing.set(line.sku, held)
    }
  }
  const out = new Map<string, CopyClaim>()
  for (const [sku, { copies, first, names }] of owing) {
    const all = [...names.values()]
    const last = all[all.length - 1] ?? ''
    const sentence =
      all.length === 1
        ? `${last} still needs ${copies} of this card.`
        : `${all.slice(0, -1).join(', ')} and ${last} still need this card.`
    const buyer = first.buyer?.trim() ?? ''
    out.set(sku, {
      order: first.number,
      key: first.key,
      buyer: buyer === '' ? null : buyer,
      more: all.length - 1,
      said: sentence.charAt(0).toUpperCase() + sentence.slice(1),
    })
  }
  return out
}

/** The lines of an order whose copies are not going out: every line where the feed canceled the order or it was stood
 *  down whole (`order_not_shipping`), else none. A line closed `not_shipping` on its own stops only what it still owes,
 *  so the copies pulled for it still ship. */
export function unshippingLines(order: OrderRow): OrderRow['progress'] {
  const whole = isCanceled(order.status) || order.progress.some((line) => line.closed_reason === 'order_not_shipping')
  return whole ? order.progress : []
}

/** Every line is closed: the order was stood down, whole or line by line, and nothing of it is left to pick. */
export function isStoodDown(order: OrderRow): boolean {
  return order.progress.length > 0 && order.progress.every((line) => line.closed_at != null)
}

/** The recorded copies that are not going out, by how each was recorded: `sold` is a card pulled and marked sold,
 *  `byHand` a copy closed with no card behind it. */
export function heldBackCopiesOf(order: OrderRow): { readonly sold: number; readonly byHand: number } {
  const lines = unshippingLines(order)
  const byHand = lines.reduce((sum, line) => sum + line.by_hand, 0)
  const recorded = isCanceled(order.status) ? order.recorded : lines.reduce((sum, line) => sum + line.recorded, 0)
  return { sold: recorded - byHand, byHand }
}

/** THE ONE RULE FOR WHAT WAS SOLD: the recorded copies that are going out. The rest (`heldBackCopiesOf`) are never a
 *  sale to ship, and are said apart. */
export function soldCopiesOf(orders: readonly OrderRow[]): number {
  return orders.reduce((sum, order) => {
    const held = heldBackCopiesOf(order)
    return sum + order.recorded - held.sold - held.byHand
  }, 0)
}

/** A copy is recorded as going out on one of these orders and the feed has not shipped it, so there is a parcel to
 *  send. A completed or canceled order is `terminal`; a shipped one can still be open. */
export function hasCopiesToShip(orders: readonly OrderRow[]): boolean {
  return soldCopiesOf(orders.filter((order) => !order.terminal && !hasGoneOut(order))) > 0
}

/** A buyer's orders that still own a walkable body: what the walk is over. */
export function walkableOf(group: BuyerGroup): OrderRow[] {
  return group.orders.filter(ownsAWalkableBody)
}

/** The orders a buyer's status speaks about: the open ones still to send, so an order that went out never hides a
 *  parcel that can go. With none still to send, the open ones; with none open, the walkable ones. */
export function statusOrdersOf(group: BuyerGroup): OrderRow[] {
  if (group.open.length === 0) return walkableOf(group)
  const unsent = group.open.filter((order) => !hasGoneOut(order))
  return unsent.length > 0 ? unsent : group.open
}

/** A buyer walked only for orders that already shipped: there is no to-pick figure to say (D63). */
export function isShippedOnly(group: BuyerGroup): boolean {
  return group.open.length === 0 && walkableOf(group).length > 0
}

/** Every order this buyer is walked for went out already, open or not, so their one status is the feed's word (D63). */
export function walksOnlyGoneOut(group: BuyerGroup): boolean {
  const walked = walkableOf(group)
  return walked.length > 0 && walked.every(hasGoneOut)
}

/** A buyer with open orders and none of them left to send (`isGoneAtFeed`). */
export function openAllGone(group: BuyerGroup): boolean {
  return group.open.length > 0 && group.open.every((order) => isGoneAtFeed(order.status))
}

export function statusOf(order: OrderRow, answer: ResolvedOrder | null): Status {
  if (!ownsAWalkableBody(order)) return 'done'
  if (answer === null) return 'unresolved'
  const reasons = liveLines(order, answer.lines).map((line) => lineReason(order, line))
  if (reasons.some((reason) => reason !== 'resolved' && reason !== 'short')) return 'look'
  if (reasons.some((reason) => reason === 'short')) return 'short'
  return 'ready'
}

/** Worst-of ordering over a group's `statusOrdersOf` — `look` and `unresolved` outrank `short`,
 *  which outranks `ready`. A group with nothing walkable is `done`. Used only to pick the ONE dot
 *  colour a multi-order buyer's row shows; every order's own status still shows on its own
 *  chip beside it. */
export const STATUS_RANK: Record<Status, number> = { look: 0, unresolved: 1, short: 2, ready: 3, done: 4 }

export function worstStatus(group: BuyerGroup, answers: ReadonlyMap<string, ResolvedOrder>): Status {
  let worst: Status = 'done'
  const deciding = statusOrdersOf(group)
  for (const order of deciding) {
    const status = statusOf(order, answers.get(order.key) ?? null)
    if (STATUS_RANK[status] < STATUS_RANK[worst]) worst = status
  }
  /* Ready means every copy these orders are owed is in the boxes (D296), which each line alone cannot say. */
  if (worst === 'ready' && totalCopies(copiesBySku(deciding, answers)).shared > 0) return 'short'
  return worst
}

/** The "Show" facet values for a buyer with a copy the store cannot give, said one way each (D304,
 *  Q2b). `flagged` (once `missing`, still read from a link): a product the store has never seen, or a sealed product, which the store does not hold. `noneleft` (worded "Short"): a product the
 *  store knows and has no copy left of. The old status `short` is worded "Partly picked". */
export const FLAGGED_FACET = 'flagged'
export const NONE_LEFT_FACET = 'noneleft'
/** Home's "Cannot be filled" press opens every one of these at once, so its list holds the buyers
 *  its sentence counts. */
export const UNFILLABLE_FACETS = [FLAGGED_FACET, NONE_LEFT_FACET, 'short'] as const

export type UnfillableFacet = (typeof UNFILLABLE_FACETS)[number]
const FACET_REASONS: Record<UnfillableFacet, readonly OrderLineReason[]> = {
  flagged: ['sku_unseen', 'sku_unknown', 'not_a_single'],
  noneleft: ['no_copies_on_hand'],
  short: ['short'],
}

/** The copies a buyer's open orders still owe for the reasons one facet names, and the open orders
 *  that owe them. The count under the facet's own value, and the figure on a row. A shortage the buyer's
 *  own orders share is counted under `short` alone. */
export function groupFacetCopies(
  group: BuyerGroup,
  answers: ReadonlyMap<string, ResolvedOrder>,
  facet: UnfillableFacet,
): { readonly copies: number; readonly orders: number; readonly keys: readonly string[] } {
  let copies = 0
  const keys: string[] = []
  for (const order of group.open) {
    let here = 0
    for (const line of liveLinesOf(order, answers)) {
      if (FACET_REASONS[facet].includes(lineReason(order, line))) here += line.outstanding
    }
    if (here > 0) {
      copies += here
      keys.push(order.key)
    }
  }
  if (facet === 'short') {
    const bySku = copiesBySku(group.open, answers)
    copies += totalCopies(bySku).shared
    for (const key of openOrdersWanting(group.open, answers, bySku, 'shared')) if (!keys.includes(key)) keys.push(key)
  }
  return { copies, orders: keys.length, keys }
}

/** WHAT HOME SAYS IS UNFILLED (D287): the copies the open orders owe that no box holds (`copiesBySku`, over all
 *  of them at once), and the open orders that want one. The press opens the Orders "Show" facets of
 *  `UNFILLABLE_FACETS`, which list the buyers of those orders. */
export function missingCopies(
  orders: readonly OrderRow[],
  resolution: readonly ResolvedOrder[],
): { readonly copies: number; readonly orders: number } {
  const answers = new Map(resolution.map((one) => [one.key, one] as const))
  const open = orders.filter((order) => order.open)
  const bySku = copiesBySku(open, answers)
  return { copies: totalCopies(bySku).notInBoxes, orders: openOrdersWanting(open, answers, bySku, 'notInBoxes').length }
}
