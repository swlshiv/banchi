import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import {
  describeFailure, getHoldingsValue, getOrders, getSkuPhotosSettled, getSoldPrices,
  photoUrl, type Failure, type SkuPhotoEntry, type SoldPricesLookup,
} from './server'
import type { HoldingsRange, HoldingsTotal, HoldingsValuePayload, OrderRow } from './types'
import {
  Button, CardThumb, cropZoom, EmptyState, Icon, IconButton, Money, Notice, Page, Pill, Retry,
  FilterBar, OrderLink, ProductLink, ReloadButton, Segmented, SortControl, SortHeader, type SortValue,
} from './kit'
import { moneyGrouped } from './money'
import { isCanceled, salesOf, sum, type Sale } from './revenueMath'
import { absoluteDate, dayDate, localDay, monthOf, saleDate, weekOf } from './dates'
import { useCardCropWhenSeen, usePhotoWidth } from './cardCrop'
import { didYouMean, matchQuery } from './kit/match'
import { ReadingAge } from './CardLocations'
import { LensSwitch, MixView } from './MixView'
import { useViewQuery } from './kit/viewState'
import './Revenue.css'

/* SALES (`#/revenue`) — the owner's gross-revenue retrospective.
 *
 * TCGplayer's own seller Orders page indexes ORDERS, not line items, so it cannot answer
 * "how much did I make selling <card>". `GET /orders` (`server/capture_server.py:do_orders`)
 * already carries every line's `unit_price` — this screen is a reshaping of that one payload,
 * nothing more. Measured on the owner's live store, 2026-09-19: 804 orders, 1,346 lines, zero
 * missing `unit_price`; $66,334.71 gross over 1,268 lines once Canceled is left out.
 *
 * GROSS ONLY, NEVER PROFIT. There is no cost basis anywhere in this repo, and
 * `server/order_transport.py`'s `project_order` allowlist drops `transaction` and `refunds`
 * at parse — no fee, shipping or refund figure ever reaches this wire. `docs/specs/sales-screen.md`
 * argues this at length; the word "gross" stays on screen so the figure is never read as
 * profit.
 *
 * CANCELED IS DROPPED SILENTLY — the owner's ruling, 2026-09-19, having been shown the
 * alternative. Not every terminal status: Shipped and Completed are real sales and stay.
 * `store/orders.py:is_terminal_status` is a wider vocabulary that answers a different
 * question ("is this order still open"); this screen asks one narrower word of the feed's
 * own `status` string, the same way `order_key` and `is_terminal_status` themselves fold
 * case and edge whitespace before comparing.
 *
 * NO SEALED/SINGLES SPLIT. `OrderLine.kind` is null on nearly every line because the feed
 * says nothing, and guessing a kind from the product name is what CLAUDE.md and
 * `pipeline/orders.py` both refuse at length. Revenue is in fact dominated by sealed
 * product — the table is one list, sorted by gross, mixed on purpose. NONE OF THE ABOVE
 * CHANGED (D214's counting rules stand): what is new is what a person can do with the same
 * rows once they are on screen — sort them, filter them, cross-filter by month, drill into
 * one product's own orders, and share the exact view as a link. See D217.
 *
 * ONE ROW PER PRINTING, NOT PER NAME (D298). A foil and a normal printing of
 * the same card share a display name and used to collapse into one row, comparing the wrong
 * printing's price half the time. `products` now groups by SKU. Direction B (the owner's
 * choice, RULINGS.md "## Sales") replaces the flat table with a summary band, a podium of the
 * best sellers and a foil/rarity mix tile — the table stays underneath for the full,
 * sortable, drillable list D217 asked for.
 */

type Period = '3m' | '6m' | 'ytd' | 'all' | 'custom'

/* `label` feeds the composed "over <label, lowercased>" sentence below (`periodPhrase`), so
   it keeps its full words ("this year", "all time") even where the tab itself is shorter
   (rows 142/143: `PERIOD_TAB_LABEL`, below) — the two are read in different grammars. */
const PERIODS: readonly { readonly value: Period; readonly label: string }[] = [
  { value: '3m', label: '3 months' },
  { value: '6m', label: '6 months' },
  { value: 'ytd', label: 'This year' },
  { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom' },
]

/** F5 verbiage cut (rows 142/143): "This year"/"All time" -> "Year"/"All" on the tab itself,
 *  matching the single-word "3 months"-shape sibling tabs at rest. `PERIODS` above still
 *  carries the long form for the "over this year" sentence it also feeds. */
const PERIOD_TABS = PERIODS.map((p) => ({
  ...p,
  label: p.value === 'ytd' ? 'Year' : p.value === 'all' ? 'All' : p.label,
}))

type SortKey = 'name' | 'copies' | 'gross' | 'last'
type SortDir = 'asc' | 'desc'

/** The first click on a column shows what a reader wants first — biggest gross, most
 *  copies, most recent sale, or the name from the top. Every later click on the same
 *  column just flips it. */
const DEFAULT_DIR: Record<SortKey, SortDir> = { name: 'asc', copies: 'desc', gross: 'desc', last: 'desc' }
const SORT_LABEL: Record<SortKey, string> = { name: 'Name', copies: 'Copies', gross: 'Revenue', last: 'Last Sold' }
/** The podium's own segmented labels — the mock's own wording ("A to Z", "Latest") next to
 *  the same four keys the table's own column headers already sort by. One state, two faces. */
const SORT_SEGMENT_LABEL: Record<SortKey, string> = { name: 'Alphabetical', copies: 'Copies', gross: 'Revenue', last: 'Latest' }
/** What each direction means per key, said in the kit's own `SortOption` words. */
const SORT_WORDS: Record<SortKey, { asc: string; desc: string }> = {
  gross: { asc: 'Lowest First', desc: 'Highest First' },
  copies: { asc: 'Fewest First', desc: 'Most First' },
  last: { asc: 'Oldest First', desc: 'Newest First' },
  name: { asc: 'A to Z', desc: 'Z to A' },
}
const SORT_KEYS: readonly SortKey[] = ['gross', 'copies', 'last', 'name']

type Granularity = 'week' | 'month'

/** Below this many days in the selected window, a monthly bar chart draws one or two bars —
 *  too coarse to read as a trend. Above it, a weekly strip would draw dozens. Chosen, not
 *  measured: roughly two months is where a week-wide bar stops being the more legible one. */
const GRANULARITY_THRESHOLD_DAYS = 60

/** How many printings the podium and board draw before "Show all" — the podium's own top 3
 *  plus seven bar rows, the mock's own count. */
const BOARD_SIZE = 10

/** The condition string carries the finish (CLAUDE.md: "the grade stays on every row"). A
 *  foil printing is one whose condition names it — never a guess off the card's own name. */
function isFoil(condition: string | null): boolean {
  // eslint-disable-next-line no-restricted-syntax -- 'foil' is a fixed word, not a typed query.
  return condition !== null && condition.toLowerCase().includes('foil')
}

/** THE SEALED RULE (item 5, review round), TWO REAL FACTS, NEVER A GUESS AT THE PRODUCT NAME:
 *
 *  1. `kind === 'sealed'` — `pipeline/orders.py`'s own declared vocabulary, `LINE_KIND_SEALED`,
 *     trusted first where the feed (or the operator's paste) carries it.
 *  2. `condition` reads `pipeline/tcgcsv.py:SEALED_CONDITION` ("Unopened") — the ONE condition
 *     a TCGplayer export ever lists sealed product under, that module's own header states it
 *     plainly (a graded play condition is a reading of a card this product sells at Near Mint
 *     and nothing else; sealed product carries no grade at all). MEASURED on the owner's own
 *     store, review round: `kind` is `'sealed'` on zero of 1,406 real order lines — the
 *     operator has never once declared it on a paste — while 256 lines carry `Unopened`,
 *     which is where sealed product actually shows up in this data. Reading the condition
 *     text is not a guess at what the product IS, the way reading its NAME would be
 *     (`pipeline/orders.py`'s own rule): `Unopened` is not TCGplayer's word for a rarity
 *     nobody read, it is TCGplayer's own word for "there is no card in here to rate."
 *
 *  Everything else (no kind, no condition, or a graded condition) counts as a single for this
 *  switch's purposes — sealed is the narrower, positively-evidenced claim. */
function isSealed(kind: string | null, condition: string | null): boolean {
  if (kind === 'sealed') return true
  return condition !== null && condition.trim().toLowerCase() === 'unopened'
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** A SHORT DISPLAY NAME, MECHANICALLY TRIMMED, NEVER GUESSED (item 3, review round). A sealed
 *  product's own TCGplayer title routinely repeats the game and the set ahead of the one word
 *  that actually says what the thing IS — "Pokemon - SV: Black Bolt: Black Bolt Booster
 *  Bundle" — and the repeated words are exactly `productLine`/`setName`, already sitting on
 *  this line off the `skus` table (`OrderLineWire.product_line`/`set_name`). Stripping those
 *  two known strings out of the front of `name` is not a guess at what the product is — it is
 *  removing what this screen already knows for a fact is redundant — and a name neither string
 *  appears in (almost every single card) comes back unchanged, `full` (the untouched name)
 *  staying the fallback whenever the trim leaves too little to read. */
function shortProductName(
  name: string,
  productLine: string | null,
  setName: string | null,
  condition: string | null,
): { readonly short: string; readonly secondary: string | null; readonly full: string } {
  let tail = name
  // `setName` OFTEN CARRIES A GAME CODE THE PRODUCT'S OWN TITLE DROPS THE SECOND TIME IT SAYS
  // THE SET — "SV: Prismatic Evolutions" the set, "Prismatic Evolutions Surprise Box" the
  // product — so the set's own text AFTER ITS LAST COLON is a second, known-real string to
  // strip, not a guess: it is the same fact TCGplayer already told this screen, spelled the
  // way the product title repeats it. `condition` (the FEED's own word for this exact line,
  // completed from the `skus` table the same way rarity is) is stripped too — "Near Mint
  // Foil" repeats what the Foil pill beside the name already draws, and "Unopened" repeats
  // what `MetaLine`'s "Sealed" already draws.
  const setCore = setName?.split(':').pop()?.trim() ?? null
  const strip = [productLine, setName, setCore, condition].filter((p): p is string => p !== null && p.length > 1)
  for (const part of strip) {
    tail = tail.replace(new RegExp(escapeRegExp(part), 'i'), ' ')
  }
  tail = tail.replace(/^[\s:\-–—|]+|[\s:\-–—|]+$/g, '').replace(/\s{2,}/g, ' ').trim()
  // A BARE TRAILING "#" IS TCGPLAYER'S OWN NUMBER-PLACEHOLDER NOISE, NEVER A REAL CARD NUMBER
  // (`pipeline/pricearchive.py:_split_ledger_tail`'s own rule: a sealed line carries no
  // number segment at all). A real number always has digits after it ("#238/219") and is
  // never touched by this — this only drops a "#" with nothing following it.
  tail = tail.replace(/[\s\-–—]+#\s*$/, '').trim()
  if (tail.length < 3 || tail === name) return { short: name, secondary: null, full: name }
  const secondary = [setName, productLine].find((p) => p !== null && p !== tail) ?? null
  return { short: tail, secondary, full: name }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `null` for anything that is not exactly that shape — a malformed or hand-edited URL reads
 *  as "no date" rather than as a wrong one. */
function parseIsoDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m === null) return null
  const [, y, mo, d] = m
  const at = new Date(Number(y), Number(mo) - 1, Number(d))
  return Number.isNaN(at.getTime()) ? null : at
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** The moment right after the given day ends — an EXCLUSIVE upper bound, so a sale placed at
 *  any time on the last day of a range is still counted. */
function dayAfter(d: Date): Date {
  const next = startOfDay(d)
  next.setDate(next.getDate() + 1)
  return next
}

function monthKey(at: Date): string {
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}`
}

/** Monday-start, matching the physical convention this repo already keeps for a week
 *  elsewhere in the store rather than inventing a Sunday-start one here. */
function weekStart(d: Date): Date {
  const day = d.getDay()
  const diff = day === 0 ? -6 : 1 - day
  const s = startOfDay(d)
  s.setDate(s.getDate() + diff)
  return s
}

function orderCount(sales: readonly Sale[]): number {
  return new Set(sales.map((sale) => sale.order)).size
}

/** The selected window's start and NOMINAL end (the calendar boundary the period names, even
 *  when that boundary has not arrived yet — "this year" nominally ends December 31st on day
 *  19 of September just as honestly as it does on day 364), plus the equal-length window
 *  right before it to compare against. `previousStart` is `null` only for `all`: there is
 *  nothing before everything. Anchored on `now` (the real clock), never on the latest sale —
 *  a store that sold nothing this week still has a "this month" that is genuinely in
 *  progress today. */
function windowsOf(
  period: Period,
  now: Date,
  custom: { readonly from: string | null; readonly to: string | null },
  earliest: Date | null,
): { readonly start: Date; readonly nominalEnd: Date; readonly previousStart: Date | null } {
  if (period === 'custom') {
    const from = custom.from !== null ? parseIsoDate(custom.from) : null
    const to = custom.to !== null ? parseIsoDate(custom.to) : null
    /* An empty From reads as the earliest sale, so nothing comes before it to compare against. */
    const start = from ?? startOfDay(earliest ?? now)
    const nominalEnd = to !== null ? dayAfter(to) : now
    const span = Math.max(0, nominalEnd.getTime() - start.getTime())
    return { start, nominalEnd, previousStart: from === null ? null : new Date(start.getTime() - span) }
  }
  if (period === 'all') return { start: new Date(0), nominalEnd: now, previousStart: null }
  if (period === 'ytd') {
    return {
      start: new Date(now.getFullYear(), 0, 1),
      nominalEnd: new Date(now.getFullYear() + 1, 0, 1),
      previousStart: new Date(now.getFullYear() - 1, 0, 1),
    }
  }
  const months = period === '3m' ? 3 : 6
  return {
    start: new Date(now.getFullYear(), now.getMonth() - months + 1, 1),
    nominalEnd: new Date(now.getFullYear(), now.getMonth() + 1, 1),
    previousStart: new Date(now.getFullYear(), now.getMonth() - 2 * months + 1, 1),
  }
}

/** The comparison, folded onto the order line as a trailing clause (D313: never a line of its own,
 *  so the line wraps only where the column is too narrow). `null` says nothing: no prior period (`previousRows === null`, the All
 *  control), or nothing recorded before. `likeForLike` names a prior window
 *  already cut to the same elapsed length, but never past the current window's start, so on a few
 *  days a year it is up to about 3 days shorter. The wording says "stretch" rather than "period". */
function compareClause(current: number, previousRows: readonly Sale[] | null, likeForLike: boolean): string | null {
  if (previousRows === null) return null
  const before = likeForLike ? 'the same stretch before' : 'the period before'
  if (previousRows.length === 0) return null
  const previous = sum(previousRows)
  // A divide-by-zero guard: rows exist and still sum to $0.00, so a percentage has no base.
  if (previous === 0) return current === 0 ? null : `${moneyGrouped(current)} more than ${before}`
  const change = ((current - previous) / previous) * 100
  const size = Math.abs(change).toLocaleString('en-US', { maximumFractionDigits: 0 })
  return `${change >= 0 ? 'up' : 'down'} ${size}% on ${before}`
}

type Bucket = {
  readonly key: string
  readonly label: string
  readonly start: Date
  readonly end: Date
  readonly gross: number
  readonly orders: number
  /** `now` falls inside `[start, end)` — the one bucket a naive read would mistake for a
   *  collapse rather than for "not over yet". */
  readonly inProgress: boolean
  /** The days this bucket holds when a typed range cuts it, and `null` when it keeps them all. */
  readonly part: string | null
}

/** The first and last days a typed range lets in, as the exclusive bounds it sums between. `null`
 *  for a side nobody typed. */
type TypedRange = { readonly from: Date | null; readonly to: Date | null }

/** The bucket key, its own start/end, and its label — one shape both grains share, computed
 *  once per date rather than duplicated at every call site. */
function bucketRangeOf(at: Date, granularity: Granularity): { readonly key: string; readonly start: Date; readonly end: Date; readonly label: string } {
  if (granularity === 'month') {
    const start = new Date(at.getFullYear(), at.getMonth(), 1)
    const end = new Date(at.getFullYear(), at.getMonth() + 1, 1)
    return { key: monthKey(at), start, end, label: monthOf(monthKey(at)) }
  }
  const start = weekStart(at)
  // By calendar days, never by hours: a clock change inside the week must not move its end.
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7)
  return { key: localDay(start), start, end, label: weekOf(start, end) }
}

/** ONLY THE BUCKETS THAT HAVE A SALE, same as the screen this replaces always drew — a
 *  historical month with nothing in it was never on the strip before this change and is not
 *  now either (D284's own cost of drawing one, measured: `copy-budget.spec.ts`'s populated
 *  fixture alone adds four empty rows across an otherwise one-sale window). The one bucket
 *  forced onto the strip even when it is empty is the CURRENT one, and only when the
 *  selection actually reaches `now` (`forceNow`, `null` for a closed custom range that ended
 *  before today) — a month with no sale yet still has to be ON the strip to be marked in
 *  progress rather than simply missing. */
function buildBuckets(sales: readonly Sale[], granularity: Granularity, forceNow: Date | null, typed: TypedRange): Bucket[] {
  /* A cut bucket is named by the days it holds, never by days the range leaves out or that have not come. */
  const partOf = (start: Date, end: Date): string | null => {
    const from = typed.from !== null && start < typed.from && typed.from < end ? typed.from : null
    const to = typed.to !== null && end > typed.to ? typed.to : null
    if (from === null && to === null) return null
    const first = from ?? start
    const reached = forceNow !== null && dayAfter(forceNow) < end ? dayAfter(forceNow) : end
    const days = weekOf(first, to ?? reached)
    return granularity === 'month' ? `${days}, ${first.getFullYear()}` : days
  }
  const by = new Map<string, { start: Date; end: Date; label: string; gross: number; orders: Set<string> }>()
  for (const sale of sales) {
    const { key, start, end, label } = bucketRangeOf(sale.at, granularity)
    const existing = by.get(key)
    if (existing) {
      existing.gross += sale.gross
      existing.orders.add(sale.order)
    } else {
      by.set(key, { start, end, label, gross: sale.gross, orders: new Set([sale.order]) })
    }
  }
  if (forceNow !== null) {
    const { key, start, end, label } = bucketRangeOf(forceNow, granularity)
    if (!by.has(key)) by.set(key, { start, end, label, gross: 0, orders: new Set() })
  }
  return Array.from(by.entries())
    .sort(([, a], [, b]) => a.start.getTime() - b.start.getTime())
    .map(([key, b]) => ({
      key,
      label: b.label,
      start: b.start,
      end: b.end,
      gross: b.gross,
      orders: b.orders.size,
      inProgress: forceNow !== null && forceNow >= b.start && forceNow < b.end,
      part: partOf(b.start, b.end),
    }))
}

/** One printing (SKU), never one name (D298). A foil and a normal printing
 *  that share a display name draw as two of these, `name` leading both. */
type Product = {
  readonly sku: string
  readonly name: string
  readonly nameIsSku: boolean
  readonly copies: number
  readonly gross: number
  readonly last: Date
  readonly lastPrice: number
  /** From the most recent sale under this SKU. A SKU's condition is stable across its own
   *  sales in practice; the last one sold is what this row shows either way. */
  readonly condition: string | null
  readonly rarity: string | null
  readonly kind: string | null
  readonly productLine: string | null
  readonly setName: string | null
  /** Copies sold with NO recorded price (`Sale.priceKnown === false`) — never silently
   *  folded into `gross`, which only ever sums the priced ones. */
  readonly unpriced: number
}

/** "Then against now" for one already-sold name (D225) — a market observation and
 *  NEVER a profit or a loss, D278's rule for this exact shape ("direction is a sign and a
 *  word, never a color"). `word` is never rendered as a color anywhere this is used. */
type MarketCompare = { readonly market: number; readonly at: number; readonly diff: number; readonly word: 'above' | 'below' | 'even with' }

/** `null` for a SKU `prices` was never asked about or never has an entry for — NEVER
 *  drawn as a zero (D189's own rule, restated for this screen: "a name with no reading
 *  shows no figure"). */
function marketCompareOf(row: Product, prices: SoldPricesLookup): MarketCompare | null {
  const entry = prices[row.sku]
  if (entry === undefined) return null
  const market = Number(entry.market)
  if (!Number.isFinite(market)) return null
  const diff = market - row.lastPrice
  const word = diff > 0 ? 'above' : diff < 0 ? 'below' : 'even with'
  return { market, at: entry.at, diff, word }
}

/** UNSOLD STOCK'S PORTFOLIO LINE (D236) — a totals sparkline that breaks at `gap_before`,
 *  never interpolating across a calendar gap the archive never swept. Unlike
 *  `sparkSegments` (which breaks on a `null` value), `totals[].value` is always a real
 *  figure — the route only ever emits a total for a date it actually priced something at —
 *  so the only break this needs is the structural one `gap_before` states. */
const HOLDINGS_RANGE_OPTIONS: readonly { readonly value: HoldingsRange; readonly label: string }[] = [
  { value: 'month', label: '1 month' },
  { value: 'quarter', label: '3 months' },
  { value: 'semiannual', label: '6 months' },
  { value: 'annual', label: 'Year' },
]

/** A DAY THAT PRICED ONLY SOME OF THE NAMES IS NOT A LOW VALUE, IT IS AN UNFINISHED SWEEP, and
 *  drawn as one it is a cliff that never happened. The line starts at the first reading with half
 *  of the best coverage. It ends at the last FULL one: at most one name in a hundred (never less
 *  than one name) short of the best, because the line's end is read beside the headline and even a
 *  tenth missing draws a fall. Readings in between all draw. The note under the chart says how many
 *  were left off. The headline is not read off this line. Never plotted as a low figure, never
 *  drawn as a zero.
 *  ponytail: both cuts are display cuts, not data rules. */
export function plottedTotals(totals: readonly HoldingsTotal[]): readonly HoldingsTotal[] {
  const best = Math.max(0, ...totals.map((t) => t.priced_names))
  const full = best - Math.max(1, Math.floor(best / 100))
  const first = totals.findIndex((t) => t.priced_names * 2 >= best)
  let end = totals.length
  while (end > 0 && totals[end - 1]!.priced_names < full) end -= 1
  return totals.slice(Math.max(0, first), end)
}

/** An early reading is left off for pricing under half of the best one; a recent one for pricing
 *  almost all of it, so only the early ones may say "too few" (`plottedTotals`). */
const LEFT_WHY = { early: 'too few of your cards had prices', recent: 'not all of your cards had prices' } as const

function leftSentence(count: number | string, which: keyof typeof LEFT_WHY): string {
  return `${count} ${which} ${count === 1 ? 'reading' : 'readings'} left off because ${LEFT_WHY[which]}.`
}

/* The most the shelf can say about readings left off, so its row is that tall in every state. */
const LEFT_ROOM = `${leftSentence('000', 'early')} ${leftSentence('000', 'recent')}`

/** A `gap_before` point that lands alone — its neighbor on both sides broken off — is still
 *  a real, priced point. It is drawn as a dot rather than dropped, so a structural gap in
 *  the archive's own sweep never reads as a silently missing figure (CLAUDE.md: never drop
 *  an item without saying so). A run of 2+ connects as a line, same as always. */
function holdingsSegments(
  totals: readonly HoldingsTotal[],
  W: number,
  H: number,
): (readonly [number, number])[][] | null {
  if (totals.length < 2) return null
  const values = totals.map((t) => Number(t.value))
  const finite = values.filter((v) => Number.isFinite(v))
  if (finite.length < 2) return null
  const lo = Math.min(...finite)
  const hi = Math.max(...finite)
  const span = hi - lo || 1
  const step = totals.length > 1 ? W / (totals.length - 1) : W
  const segments: (readonly [number, number])[][] = []
  let current: (readonly [number, number])[] = []
  totals.forEach((point, at) => {
    const v = values[at]
    if (point.gap_before && current.length) {
      segments.push(current)
      current = []
    }
    if (v === undefined || !Number.isFinite(v)) return
    current.push([at * step, H - ((v - lo) / span) * (H - 4) - 2] as const)
  })
  if (current.length) segments.push(current)
  return segments.length ? segments : null
}

function plotHoldings(segment: readonly (readonly [number, number])[]): string {
  return segment.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
}

function HoldingsSpark({ totals }: { totals: readonly HoldingsTotal[] }) {
  const W = 220
  const H = 56
  const runs = useMemo(() => holdingsSegments(plottedTotals(totals), W, H), [totals])
  if (runs === null) {
    return <div className="revenue-spark revenue-holdings-spark-empty" aria-hidden="true" />
  }
  return (
    <svg
      className="revenue-spark"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {runs.map((segment, at) =>
        segment.length > 1 ? (
          <polyline key={at} points={plotHoldings(segment)} fill="none" />
        ) : (
          <circle key={at} cx={segment[0]?.[0] ?? 0} cy={segment[0]?.[1] ?? 0} r={2.5} />
        ),
      )}
    </svg>
  )
}

function compareProducts(a: Product, b: Product, key: SortKey): number {
  if (key === 'name') return a.name.localeCompare(b.name)
  if (key === 'copies') return a.copies - b.copies
  if (key === 'last') return a.last.getTime() - b.last.getTime()
  return a.gross - b.gross
}

/* ---------------------------------------------------------------------- URL state (D201) */

/** THE URL IS THE ONE COPY. Every reader below is shape-checked the way `pricingSource.ts`'s
 *  `bandInHash`/`markdownInHash` already are: a value this screen did not mint reads as
 *  "unset" rather than as itself, so a hand-edited or stale link degrades to a default
 *  instead of drawing something this screen never produced. */
function revenueQuery(): URLSearchParams {
  return new URLSearchParams(window.location.hash.split('?')[1] ?? '')
}

/** True while the address is this screen's. A hash for another screen reaches the listeners and the
 *  writer below before the shell unmounts this one, and neither may answer it. */
function onRevenueHash(): boolean {
  return window.location.hash.split('?')[0] === '#/revenue'
}

/** `singles`/`sealed`/`all` — item 5, the owner's ruling verbatim: "singles sealed switch
 *  with default to singles". Kept in the URL like
 *  every other lens on this screen (D285). */
type ProductView = 'singles' | 'sealed' | 'all'
const PRODUCT_VIEWS: readonly { readonly value: ProductView; readonly label: string }[] = [
  { value: 'singles', label: 'Singles' },
  { value: 'sealed', label: 'Sealed' },
  { value: 'all', label: 'All' },
]

/** The empty list with no name typed: the view and the period emptied it. */
const NOTHING_SOLD: Record<ProductView, string> = {
  singles: 'No singles sold in this period.',
  sealed: 'No sealed product sold in this period.',
  all: 'Nothing sold in this period.',
}

type UrlState = {
  readonly period: Period
  readonly q: string
  readonly sort: SortKey
  readonly dir: SortDir
  readonly bucket: string | null
  readonly from: string | null
  readonly to: string | null
  readonly view: ProductView
}

const URL_DEFAULT: UrlState = {
  period: '6m', q: '', sort: 'gross', dir: 'desc', bucket: null, from: null, to: null, view: 'singles',
}

function readUrlState(): UrlState {
  const params = revenueQuery()
  const periodRaw = params.get('period') ?? ''
  const period = PERIODS.some((p) => p.value === periodRaw) ? (periodRaw as Period) : URL_DEFAULT.period
  const sortRaw = params.get('sort') ?? ''
  const sort = (SORT_KEYS as readonly string[]).includes(sortRaw) ? (sortRaw as SortKey) : URL_DEFAULT.sort
  const dirRaw = params.get('dir')
  const dir: SortDir = dirRaw === 'asc' ? 'asc' : dirRaw === 'desc' ? 'desc' : URL_DEFAULT.dir
  const bucketRaw = params.get('month')
  const dateRe = /^\d{4}-\d{2}-\d{2}$/
  const fromRaw = params.get('from')
  const toRaw = params.get('to')
  const viewRaw = params.get('view') ?? ''
  const view = PRODUCT_VIEWS.some((v) => v.value === viewRaw) ? (viewRaw as ProductView) : URL_DEFAULT.view
  return {
    period,
    q: params.get('q') ?? '',
    sort,
    dir,
    bucket: bucketRaw !== null && bucketRaw !== '' ? bucketRaw : null,
    from: fromRaw !== null && dateRe.test(fromRaw) ? fromRaw : null,
    to: toRaw !== null && dateRe.test(toRaw) ? toRaw : null,
    view,
  }
}

/** WRITES BY REPLACING, NEVER BY PUSHING. Every other lens in this app (`Pricing.tsx`'s
 *  `?band=`/`?markdown=`) is a discrete click and a real `location.hash =` assignment reads
 *  fine as one back-button step for those. This screen's search field is not discrete — it
 *  fires on every keystroke — so pushing a history entry per letter would turn Back into
 *  something that undoes one keystroke at a time. `replaceState` keeps the URL always
 *  accurate (deep-linkable, and a reload lands on the same view) without touching the
 *  back-button stack at all, for every control here, sort and month included, so one control
 *  does not behave differently from its neighbours. It never changes the PATH, so App.tsx's
 *  own query-stripped `key={path}` never remounts this screen or resets its scroll (D201). */
function writeUrlState(state: UrlState): void {
  if (!onRevenueHash()) return
  const params = new URLSearchParams()
  if (state.period !== URL_DEFAULT.period) params.set('period', state.period)
  if (state.q !== '') params.set('q', state.q)
  if (state.sort !== URL_DEFAULT.sort || state.dir !== URL_DEFAULT.dir) {
    params.set('sort', state.sort)
    params.set('dir', state.dir)
  }
  if (state.bucket !== null) params.set('month', state.bucket)
  if (state.view !== URL_DEFAULT.view) params.set('view', state.view)
  if (state.period === 'custom') {
    if (state.from !== null) params.set('from', state.from)
    if (state.to !== null) params.set('to', state.to)
  }
  const qs = params.toString()
  const next = qs === '' ? '#/revenue' : `#/revenue?${qs}`
  if (window.location.hash !== next) window.history.replaceState(null, '', next)
}

/** The share of the card's height that sits at the window's middle (`kit` `cropStyle`). A board thumbnail's window
 *  has the card's own shape, and so has the podium's from 640 px up, so the card's middle shows all of it. Narrower,
 *  the podium's window is taller than the card, and the rest of the photograph shows above and below it alike. */
const CARD_FOCUS = 0.5

/** A printing's thumbnail: `photos[sku]` when the lookup answered, cropped to the card the
 *  same way every other screen crops one (D125), a plain tile otherwise — never a guess.
 *
 *  THIS IS ANOTHER COPY'S PHOTOGRAPH (D89), never the copy that actually sold — but `POST
 *  /pipeline/crop-preview` answers a rectangle for ANY on-hand photograph at `box/index`, not
 *  only "the" card a screen happens to already be looking at, so the sibling copy's own
 *  photo gets the same crop treatment as if this screen were `CardLocations.tsx` (review
 *  round, item 9b: the podium was drawing the raw, uncropped desk photo — drawer walls and
 *  all — instead of asking for the one rectangle every other screen already asks for). */
function RowThumb({
  sku,
  name,
  photos,
  stockPhotos,
  pendingSkus,
  size,
}: {
  readonly sku: string
  readonly name: string
  readonly photos: Readonly<Record<string, SkuPhotoEntry>>
  /** F2: a hotlinked catalogue photo (D301) for a SKU with no own photographed copy —
   *  the same `image_url` field Sets and Pricing already draw theirs from. `crop` never
   *  applies to it: the rig's own crop rectangle describes THIS store's photograph, not a
   *  catalogue image, so it draws through the SAME `CardThumb` with `crop={null}`. */
  readonly stockPhotos: Readonly<Record<string, string>>
  /** SKUs still waiting on a final answer: the slot draws empty, never "No photo found". */
  readonly pendingSkus: ReadonlySet<string>
  readonly size: 'sm' | 'md' | 'lg'
}) {
  const entry = photos[sku]
  const at = entry === undefined ? null : { box: entry.box, index: entry.index }
  /* The wrapping span has no box (`display: contents`), so the crop's observer and the width both read its
     parent: the podium's art box (`lg`), or the board row. A crop draws the photograph wider than the art
     box, so the podium asks for that width; a board thumbnail is 40 px. */
  const host = useRef<Element | null>(null)
  const crop = useCardCropWhenSeen(at, host)
  const [frame, setFrame] = useState<Element | null>(null)
  const hold = useCallback((node: HTMLSpanElement | null) => {
    host.current = node?.parentElement ?? null
    setFrame(host.current)
  }, [])
  const artWidth = usePhotoWidth(frame, cropZoom(crop))
  const width = size === 'lg' ? artWidth : 480
  const own = entry !== undefined && width !== null ? photoUrl(entry.box, entry.index, entry, null, width) : null
  const src = entry !== undefined ? own : (stockPhotos[sku] ?? null)
  return (
    <span ref={hold} style={{ display: 'contents' }}>
      <CardThumb
        src={src}
        alt={name}
        size={size}
        pending={src === null && pendingSkus.has(sku)}
        crop={entry === undefined ? null : crop}
        focus={CARD_FOCUS}
        className={entry === undefined ? 'revenue-thumb-stock' : undefined}
      />
    </span>
  )
}

function MetaLine({ product }: { readonly product: Product }) {
  if (product.rarity !== null) return <p className="revenue-tile-meta">{product.rarity}</p>
  if (isSealed(product.kind, product.condition)) return <p className="revenue-tile-meta">Sealed</p>
  return null
}

/** A strip that scrolls opens at its newest month. Stable identity, so it runs on mount only
 *  (the strip is keyed by its own length, so a new period remounts it). */
const scrollToEnd = (el: HTMLDivElement | null) => {
  if (el !== null) el.scrollLeft = el.scrollWidth
}

function SalesView() {
  const [orders, setOrders] = useState<OrderRow[] | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)

  const [period, setPeriod] = useState<Period>(() => readUrlState().period)
  const [query, setQuery] = useState(() => readUrlState().q)
  const [sortKey, setSortKey] = useState<SortKey>(() => readUrlState().sort)
  const [sortDir, setSortDir] = useState<SortDir>(() => readUrlState().dir)
  const [activeBucket, setActiveBucket] = useState<string | null>(() => readUrlState().bucket)
  const [customFrom, setCustomFrom] = useState<string | null>(() => readUrlState().from)
  const [customTo, setCustomTo] = useState<string | null>(() => readUrlState().to)
  const [view, setView] = useState<ProductView>(() => readUrlState().view)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [boardExpanded, setBoardExpanded] = useState(false)
  /* Show Fewer is pressed from the middle of a long list, which then goes: the board's foot is
     brought back into view, so the person is left at the list they folded. */
  const boardFoot = useRef<HTMLDivElement>(null)
  const folded = useRef(false)
  useLayoutEffect(() => {
    if (!folded.current) return
    folded.current = false
    boardFoot.current?.scrollIntoView({ block: 'nearest' })
  }, [boardExpanded])

  const fromId = useId()
  const toId = useId()

  // Snapshot once — this is a retrospective, not a ticking clock, and a stable `now` keeps
  // every derived value below from recomputing on its own timer.
  const [now] = useState(() => new Date())

  const [ordersTry, setOrdersTry] = useState(0)
  useEffect(() => {
    let alive = true
    getOrders()
      .then((payload) => {
        if (alive) setOrders(payload.orders)
      })
      .catch((err) => {
        if (alive) setFailure(describeFailure(err))
      })
    return () => {
      alive = false
    }
  }, [ordersTry])
  const retryOrders = () => {
    setFailure(null)
    setOrdersTry((n) => n + 1)
  }

  // THE WRITER. Fires after every state change above and after mount; on mount it composes
  // the exact string the URL already has, so the `!==` guard inside `writeUrlState` makes it
  // a no-op rather than a redundant replace.
  useEffect(() => {
    writeUrlState({
      period, q: query, sort: sortKey, dir: sortDir, bucket: activeBucket, from: customFrom, to: customTo, view,
    })
  }, [period, query, sortKey, sortDir, activeBucket, customFrom, customTo, view])

  // THE READER. Back/forward and a pasted link while already on this screen both fire
  // `hashchange` — `replaceState` above never does, so this cannot see its own writes.
  useEffect(() => {
    const onHash = () => {
      if (!onRevenueHash()) return
      const next = readUrlState()
      setPeriod(next.period)
      setQuery(next.q)
      setSortKey(next.sort)
      setSortDir(next.dir)
      setActiveBucket(next.bucket)
      setCustomFrom(next.from)
      setCustomTo(next.to)
      setView(next.view)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // A month picked under one range answers nothing about a different one. This skips its own
  // first run so a deep link (`?period=6m&month=2026-08`) is not cleared the instant it loads.
  const [skipFirst, setSkipFirst] = useState(true)
  useEffect(() => {
    if (skipFirst) {
      setSkipFirst(false)
      return
    }
    setActiveBucket(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, customFrom, customTo])

  // THE PRESS, NEVER THE MOUNT (D225, over D189's/D219's own
  // tables). `prices` is `null` until pressed once — a screen that fetched it on mount would
  // draw a number that looks live off a table that is really a cache of the last archive
  // sweep, `readings adopt`, or live fetch. `pricesLoading` and `pricesFailure` describe that
  // one press.
  const [prices, setPrices] = useState<SoldPricesLookup | null>(null)
  const [pricesLoading, setPricesLoading] = useState(false)
  const [pricesFailure, setPricesFailure] = useState<string | null>(null)

  // THE SKU THUMBNAIL LOOKUP (D298). A plain read, unlike `prices`/`holdings`
  // above: a thumbnail is not a number a reader could mistake for live market data, so it is
  // called on arrival rather than gated behind a press. `asked` is a ref, not state — it
  // tracks which SKUs this screen has already requested so a re-render never repeats a call,
  // without making the fetch effect depend on its own answer.
  const [photos, setPhotos] = useState<Readonly<Record<string, SkuPhotoEntry>>>({})
  // F2 (the owner: "why does the sales page not pull the icons like you're able to do on
  // sets and pricing?"): a stock (catalogue) photo for a SKU with no own photographed copy
  // on hand — the SAME resolver Sets and Pricing already draw theirs from, never a second one.
  const [stockPhotos, setStockPhotos] = useState<Readonly<Record<string, string>>>({})
  /** SKUs whose photo answer is not final yet: their slot holds its size and draws no "No photo found". */
  const [pendingSkus, setPendingSkus] = useState<ReadonlySet<string>>(new Set())
  const asked = useRef<Set<string>>(new Set())
  /** SKUs with a final photo answer: a re-run never asks them again or draws them pending. */
  const finalSkus = useRef<Set<string>>(new Set())

  // UNSOLD STOCK (D236) — same posture as `prices`, own loading/failure state, never touching
  // `prices`/`pricesLoading` (that is D225's SOLD figure and this is never allowed to merge
  // with it). UNLIKE `prices`, this now loads ON ARRIVAL (sales-directions.md, finding 3,
  // the owner's ruling: "On the shelf" loads on arrival) — `range` still re-reads on its own
  // change, a plain, bounded read with no socket and no write.
  const [holdingsRange, setHoldingsRange] = useState<HoldingsRange>('month')
  const [holdings, setHoldings] = useState<HoldingsValuePayload | null>(null)
  const [holdingsLoading, setHoldingsLoading] = useState(false)
  const [holdingsFailure, setHoldingsFailure] = useState<string | null>(null)
  const [holdingsReads, setHoldingsReads] = useState(0)

  useEffect(() => {
    let live = true
    setHoldingsLoading(true)
    setHoldingsFailure(null)
    getHoldingsValue(holdingsRange)
      .then((payload) => {
        if (live) setHoldings(payload)
      })
      .catch((err) => {
        if (live) setHoldingsFailure(describeFailure(err).message)
      })
      .finally(() => {
        if (live) setHoldingsLoading(false)
      })
    return () => {
      live = false
    }
  }, [holdingsRange, holdingsReads])

  const { sales, dropped, refundExcluded } = useMemo(() => salesOf(orders ?? []), [orders])
  const earliestSale = useMemo(
    () => sales.reduce((min: Date | null, s) => (min === null || s.at < min ? s.at : min), null),
    [sales],
  )

  const { start: windowStart, nominalEnd, previousStart } = useMemo(
    () => windowsOf(period, now, { from: customFrom, to: customTo }, earliestSale),
    [period, now, customFrom, customTo, earliestSale],
  )

  const elapsedEnd = nominalEnd.getTime() < now.getTime() ? nominalEnd : now
  // `partial`: the NOMINAL window (a full calendar year, the current month) has not actually
  // finished yet — this is what compareClause truncates the prior window against.
  const partial = elapsedEnd.getTime() < nominalEnd.getTime()
  // `nowInScope`: the SELECTION reaches all the way to today, so its current bucket may be
  // empty and still belongs on the strip. True for every preset and for `all time` (both are
  // always open-ended at `now`); false for a closed custom range whose `to` is in the past.
  const nowInScope = elapsedEnd.getTime() === now.getTime()
  const elapsedMs = Math.max(0, elapsedEnd.getTime() - windowStart.getTime())

  const inPeriod = useMemo(
    () => sales.filter((sale) => sale.at >= windowStart && sale.at < elapsedEnd),
    [sales, windowStart, elapsedEnd],
  )
  const inPrevious = useMemo(() => {
    if (previousStart === null) return null
    // Capped at the current window's start: a calendar-anchored window can run longer than the one before it.
    const end = Math.min(previousStart.getTime() + elapsedMs, windowStart.getTime())
    return sales.filter((sale) => sale.at >= previousStart && sale.at.getTime() < end)
  }, [sales, previousStart, elapsedMs, windowStart])

  const spanDays = (nominalEnd.getTime() - windowStart.getTime()) / 86_400_000
  const granularity: Granularity = spanDays <= GRANULARITY_THRESHOLD_DAYS ? 'week' : 'month'

  const buckets = useMemo(
    () =>
      buildBuckets(inPeriod, granularity, nowInScope ? now : null, {
        from: period === 'custom' && customFrom !== null ? windowStart : null,
        to: nowInScope ? null : nominalEnd,
      }),
    [inPeriod, granularity, nowInScope, now, period, customFrom, windowStart, nominalEnd],
  )

  const activeRange = activeBucket === null ? null : buckets.find((b) => b.key === activeBucket) ?? null

  // THE CANCELED ORDERS OF WHAT THE HEADLINE NAMES: the period, or the pressed month. One with no
  // date belongs to no month, and to no period but All.
  const canceled = useMemo(
    () =>
      (orders ?? []).filter((order) => {
        if (!isCanceled(order.status)) return false
        const at = order.placed_at === null ? null : new Date(order.placed_at)
        if (at === null || Number.isNaN(at.getTime())) return period === 'all' && activeRange === null
        if (activeRange !== null && (at < activeRange.start || at >= activeRange.end)) return false
        return at >= windowStart && at < elapsedEnd
      }).length,
    [orders, period, windowStart, elapsedEnd, activeRange],
  )

  // Memoized: `products` and the photo lookup key off its identity, so a fresh array each render re-asked every render.
  const scopeSales = useMemo(
    () => (activeRange === null ? inPeriod : inPeriod.filter((s) => s.at >= activeRange.start && s.at < activeRange.end)),
    [inPeriod, activeRange],
  )

  const viewRows = useMemo(() => {
    const by = new Map<string, Product>()
    for (const sale of scopeSales) {
      const existing = by.get(sale.sku)
      if (existing) {
        const newer = sale.at > existing.last
        by.set(sale.sku, {
          ...existing,
          copies: existing.copies + sale.quantity,
          gross: existing.gross + sale.gross,
          unpriced: existing.unpriced + (sale.priceKnown ? 0 : sale.quantity),
          last: newer ? sale.at : existing.last,
          lastPrice: newer ? sale.unitPrice : existing.lastPrice,
          condition: newer ? sale.condition : existing.condition,
          rarity: newer ? sale.rarity : existing.rarity,
          kind: newer ? sale.kind : existing.kind,
          productLine: newer ? sale.productLine : existing.productLine,
          setName: newer ? sale.setName : existing.setName,
        })
      } else {
        by.set(sale.sku, {
          sku: sale.sku,
          name: sale.name,
          nameIsSku: sale.nameIsSku,
          copies: sale.quantity,
          gross: sale.gross,
          unpriced: sale.priceKnown ? 0 : sale.quantity,
          last: sale.at,
          lastPrice: sale.unitPrice,
          condition: sale.condition,
          rarity: sale.rarity,
          kind: sale.kind,
          productLine: sale.productLine,
          setName: sale.setName,
        })
      }
    }
    const rows = Array.from(by.values())
    return rows.filter((row) => (view === 'all' ? true : isSealed(row.kind, row.condition) === (view === 'sealed')))
  }, [scopeSales, view])
  const products = useMemo(() => {
    const filtered = viewRows.filter((row) =>
      matchQuery(query, { text: [row.name, row.setName], skus: [row.sku] }),
    )
    return filtered.slice().sort((a, b) => {
      const base = compareProducts(a, b, sortKey)
      return sortDir === 'asc' ? base : -base
    })
  }, [viewRows, query, sortKey, sortDir])
  const nearName = useMemo(
    () => (query.trim() === '' ? null : didYouMean(query, new Set(scopeSales.map((sale) => sale.name)))),
    [scopeSales, query],
  )

  // THE THUMBNAIL PRESS, ON ARRIVAL, NOT GATED. Asks only about the SKUs this screen is
  // about to draw (the board window, or every row under Show all; batched by `getSkuPhotos`), and never
  // asks about a SKU twice.
  useEffect(() => {
    const askedSkus = asked.current
    const finals = finalSkus.current
    const skus = (boardExpanded ? products : products.slice(0, BOARD_SIZE)).map((p) => p.sku).filter((sku) => !askedSkus.has(sku))
    if (skus.length === 0) return
    skus.forEach((sku) => askedSkus.add(sku))
    const stop = getSkuPhotosSettled(skus, (found, covered) => {
      covered.forEach((sku) => found.pending.includes(sku) || finals.add(sku))
      setPhotos((prev) => ({ ...prev, ...found.photos }))
      setStockPhotos((prev) => ({ ...prev, ...found.stockPhotos }))
      setPendingSkus((prev) => {
        const next = new Set(prev)
        covered.forEach((sku) => next.delete(sku))
        found.pending.forEach((sku) => next.add(sku))
        return next
      })
    })
    setPendingSkus((prev) => new Set([...prev, ...skus]))
    return () => {
      stop()
      // A sort, filter or scope change re-runs this effect; a SKU whose answer was dropped
      // with it must be asked again, not remembered as asked.
      skus.forEach((sku) => finals.has(sku) || askedSkus.delete(sku))
    }
  }, [products, boardExpanded])

  const sortValue: SortValue<SortKey> = { key: sortKey, dir: sortDir }

  const handlePeriod = (next: Period) => {
    setPeriod(next)
    if (next === 'custom') {
      setCustomFrom((prev) => prev ?? localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30)))
      setCustomTo((prev) => prev ?? localDay(now))
    }
  }

  const toggleExpanded = (name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  /** THE PRESS, NEVER THE MOUNT (D225, over D189's/D219's own
   *  tables). Asks only about the SKUs on screen right now — a filtered or bucket-narrowed
   *  view presses a smaller list, and merging the answer onto whatever `prices` already
   *  held (rather than replacing it) means widening the filter back out does not blank a SKU
   *  this press already answered. */
  const refreshReadings = () => {
    const skus = Array.from(new Set(products.map((p) => p.sku)))
    if (skus.length === 0) return
    setPricesLoading(true)
    setPricesFailure(null)
    getSoldPrices(skus)
      .then((found) => setPrices((prev) => ({ ...(prev ?? {}), ...found })))
      .catch((err) => setPricesFailure(describeFailure(err).message))
      .finally(() => setPricesLoading(false))
  }

  const noReading = useMemo(() => {
    if (prices === null) return 0
    return products.filter((p) => prices[p.sku] === undefined).length
  }, [products, prices])

  // THE MIX TILE (Direction B): foil against normal gross, and gross by rarity, both read off
  // `products` — the same rows the podium and the board already draw, so the mix always
  // agrees with what is on screen under the current search, bucket and period.
  const mix = useMemo(() => {
    // THE FINISH SPLIT IS OVER SINGLES. Sealed product has no finish, so it is in none of the three.
    let foilGross = 0
    let normalGross = 0
    // NO RECORDED CONDITION IS NO FINISH, never Normal and never read off the name.
    let unknownGross = 0
    const byRarity = new Map<string, number>()
    for (const p of products) {
      if (!isSealed(p.kind, p.condition)) {
        if (isFoil(p.condition)) foilGross += p.gross
        else if (p.condition === null) unknownGross += p.gross
        else normalGross += p.gross
      }
      // SEALED PRODUCT HAS NO RARITY, EVER — it is labelled as what it is, never as an
      // identification this screen failed to make (item 2, review round: "0% ... Unknown
      // rarity" on a store that plainly sold foils and singles was this line reading a
      // sealed line's blank rarity as a missing fact rather than as the correct answer for
      // a sealed line).
      const label = p.rarity ?? (isSealed(p.kind, p.condition) ? 'Sealed' : 'Rarity not recorded')
      byRarity.set(label, (byRarity.get(label) ?? 0) + p.gross)
    }
    const rarity = Array.from(byRarity.entries())
      .map(([label, gross]) => ({ label, gross }))
      .sort((a, b) => b.gross - a.gross)
    return { foilGross, unknownGross, normalGross, rarity }
  }, [products])

  const drawnTotals = holdings === null ? [] : plottedTotals(holdings.totals)
  const drawnFirst = drawnTotals[0]
  const leftEarly = holdings === null || drawnFirst === undefined ? 0 : holdings.totals.indexOf(drawnFirst)
  const leftLate = holdings === null ? 0 : holdings.totals.length - leftEarly - drawnTotals.length
  const leftNotes = ([
    { count: leftEarly, which: 'early' },
    { count: leftLate, which: 'recent' },
  ] as const).filter((left) => left.count > 0)
  const drawnLast = drawnTotals[drawnTotals.length - 1]
  const drawnFrom = drawnFirst === undefined ? null : parseIsoDate(drawnFirst.start)
  const drawnTo = drawnLast === undefined ? null : parseIsoDate(drawnLast.start)
  const drawnDays = drawnFrom === null || drawnTo === null ? 0 : Math.round((drawnTo.getTime() - drawnFrom.getTime()) / 86_400_000) + 1

  /* One row for both states, read or not: its room is drawn from `data-room`, so what it says
     never changes its height (D313). */
  const leftRow = (
    <div className="revenue-shelf-left" data-room={LEFT_ROOM}>
      <div>
        {leftNotes.map((left) => (
          <p key={left.which} className="revenue-shelf-note">
            {leftSentence(left.count, left.which)}
          </p>
        ))}
      </div>
    </div>
  )

  const shelfColumn = (
    /* WHAT'S STILL ON THE SHELF (D236) — UNSOLD stock, valued off the price-history
     archive, one range at a time (D278: never merged with another range). Loads on arrival
     (sales-directions.md, finding 3); a range change re-reads (a plain, bounded read, D236's
     own header — no socket, no run, no write). NEVER the same figure as what already sold. */
    <div className="revenue-shelf">
      <div className="revenue-shelf-head">
        <p className="bn-eyebrow">Shelf</p>
        <ReloadButton
          onReload={() => setHoldingsReads((n) => n + 1)}
          busy={holdingsLoading}
          label="Refresh What's on the Shelf"
          hotkey={false}
        />
      </div>
      <Segmented
        value={holdingsRange}
        options={HOLDINGS_RANGE_OPTIONS}
        onChange={setHoldingsRange}
        label="Time range"
        size="sm"
      />
      {holdingsFailure === null ? null : (
        <Notice tone="danger" title="Could not read what's on the shelf">
          {holdingsFailure}
        </Notice>
      )}
      {/* THE READ IS STILL OUT: the figure, its spark and the notes are drawn in their own
          classes and held hidden, so the shelf takes the box a full one takes and nothing under
          it moves when the read lands (D313). */}
      {holdingsFailure === null && holdings === null ? (
        <div className="revenue-shelf-hold" aria-hidden="true">
          <Money value={0} className="revenue-shelf-figure" />
          <p className="revenue-shelf-note">00 of 00 priced</p>
          <p className="revenue-shelf-note">Oldest price from Mmm 00, 0000</p>
          <div className="revenue-spark" />
          <p className="revenue-shelf-note">Daily, 00 days ending Mmm 00, 0000</p>
          {leftRow}
          <p className="revenue-shelf-note">00 cards have never had a price</p>
          <p className="revenue-shelf-note">00 sealed</p>
        </div>
      ) : null}
      {holdingsFailure !== null || holdings === null ? null : holdings.headline.priced_names === 0 ? (
        <p className="revenue-shelf-note">Nothing on hand has a price yet.</p>
      ) : (
        <>
          <Money value={Number(holdings.headline.value)} className="revenue-shelf-figure" />
          <p className="revenue-shelf-note">{`${holdings.headline.priced_names} of ${holdings.on_hand_names} priced`}</p>
          {holdings.headline.oldest === null ? null : (
            <p className="revenue-shelf-note">{`Oldest price from ${dayDate(holdings.headline.oldest)}`}</p>
          )}
          <HoldingsSpark totals={holdings.totals} />
        </>
      )}
      {holdingsFailure !== null || holdings === null ? null : (
        <>
          <p className="revenue-shelf-note">
            {drawnDays === 0
              ? 'No prices were read over this time range.'
              : `${holdings.width_days === 1 ? 'Daily' : `Every ${holdings.width_days} days`}, ${
                  /* "The last N days" is true only of a line that reaches the newest reading, taken
                     today. Any other line names the day it stops on. */
                  drawnLast === undefined || (leftLate === 0 && drawnLast.start === localDay())
                    ? `over the last ${drawnDays} days`
                    : `${drawnDays} days ending ${dayDate(drawnLast.start)}`
                }`}
          </p>
          {leftRow}
          {holdings.unmarked.names === 0 ? null : (
            <p className="revenue-shelf-note">{`${holdings.unmarked.names} ${holdings.unmarked.names === 1 ? 'card has' : 'cards have'} never had a price`}</p>
          )}
          {holdings.sealed_excluded.names === 0 ? null : (
            <p className="revenue-shelf-note">{`${holdings.sealed_excluded.names} sealed`}</p>
          )}
        </>
      )}
    </div>
  )

  if (failure !== null) {
    return (
      <Page
        title="Sales"
        icon="dollar"
        className="revenue"
        toolbar={<LensSwitch lens="sales" />}
        toolbarLabel="View"
        status={
          /* A READ CAN ALWAYS BE TRIED AGAIN, whatever the failure was classed as. */
          <Retry title="Could not read your orders" code={failure.code} detail={failure.message} onRetry={retryOrders} />
        }
      >
        {shelfColumn}
      </Page>
    )
  }

  if (orders === null) {
    /* The period switch is drawn whole and held hidden and inert, so the header takes the height
       it has loaded (D313). */
    return (
      <Page
        title="Sales"
        icon="dollar"
        className="revenue"
        toolbar={<LensSwitch lens="sales" />}
        toolbarLabel="View"
        loading
        actions={
          <div className="revenue-period" data-held="true" inert>
            <Segmented label="Period" value={period} options={PERIOD_TABS} onChange={handlePeriod} />
          </div>
        }
      />
    )
  }

  if (sales.length === 0) {
    return (
      <Page title="Sales" icon="dollar" className="revenue" toolbar={<LensSwitch lens="sales" />} toolbarLabel="View">
        <EmptyState
          icon="dollar"
          title="Nothing has sold yet."
          body="Once an order comes in with a price on it, this screen adds it up by month and by name — the search TCGplayer's own Orders page will not do for you."
        />
        {shelfColumn}
      </Page>
    )
  }

  /* The headline is what the list under it shows: the pressed month, or the whole period. A
     pressed month has no like-for-like stretch before it, so it says no comparison. */
  const total = sum(scopeSales)
  const saidCounts = [
    `${orderCount(scopeSales).toLocaleString()} ${orderCount(scopeSales) === 1 ? 'order' : 'orders'}`,
    `${scopeSales.reduce((n, x) => n + x.quantity, 0).toLocaleString()} copies`,
  ].join(', ')
  const compare = activeRange === null ? compareClause(total, inPrevious, partial) : null
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? period
  const periodPhrase =
    period === 'custom'
      ? customFrom !== null && customTo !== null
        ? `from ${absoluteDate(parseIsoDate(customFrom))} to ${absoluteDate(parseIsoDate(customTo))}`
        : 'over the selected range'
      : `over ${periodLabel.toLowerCase()}`
  const rangeInvalid = customFrom !== null && customTo !== null && customFrom > customTo
  const bmax = Math.max(...buckets.map((b) => b.gross), 1)
  const podium = products.slice(0, 3)
  const board = products.slice(3, boardExpanded ? products.length : BOARD_SIZE)
  const boardMax = products[0]?.gross ?? 1
  // ROUNDS TO A REAL SHARE, NEVER A FALSE ZERO (item 9c, review round): "0% of gross" on a
  // $2.74 sale read as though it earned nothing, when the true figure was under a percentage
  // point and had simply been rounded down to it. `null` share (share is `0` too) draws
  // nothing at all — a share this small is not worth a figure, "<1%" already says it.
  const pctLabel = (g: number): string | null => {
    if (total === 0 || g <= 0) return null
    const share = (g / total) * 100
    return share < 1 ? '<1%' : `${Math.round(share)}%`
  }
  const copyWord = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'copy' : 'copies'}`
  const short = (p: Product) => shortProductName(p.name, p.productLine, p.setName, p.condition)

  return (
    <Page
      title="Sales"
      icon="dollar"
      className="revenue"
      toolbar={<LensSwitch lens="sales" />}
      toolbarLabel="View"
      actions={
        <div className="revenue-period">
          <Segmented label="Period" value={period} options={PERIOD_TABS} onChange={handlePeriod} />
          {period === 'custom' ? (
            <div className="revenue-range">
              <div className="bn-field">
                <label className="bn-field-label" htmlFor={fromId}>
                  From
                </label>
                <input
                  className="bn-input"
                  id={fromId}
                  type="date"
                  value={customFrom ?? ''}
                  max={customTo ?? localDay(now)}
                  min={earliestSale !== null ? localDay(earliestSale) : undefined}
                  onChange={(event) => setCustomFrom(event.target.value === '' ? null : event.target.value)}
                />
              </div>
              <div className="bn-field">
                <label className="bn-field-label" htmlFor={toId}>
                  To
                </label>
                <input
                  className="bn-input"
                  id={toId}
                  type="date"
                  value={customTo ?? ''}
                  min={customFrom ?? undefined}
                  max={localDay(now)}
                  onChange={(event) => setCustomTo(event.target.value === '' ? null : event.target.value)}
                />
              </div>
              {rangeInvalid ? <p className="bn-field-hint">Pick an end on or after the start.</p> : null}
            </div>
          ) : null}
        </div>
      }
    >
      <section className="revenue-summary">
        <div className="revenue-summary-lead">
          <p className="bn-eyebrow">{`Gross, ${activeRange?.part ?? activeRange?.label ?? periodPhrase}`}</p>
          <Money value={total} className="revenue-summary-figure" />
          <p className="revenue-verdict-said">
            {saidCounts}
            {compare === null ? null : (
              <>
                {', '}
                <span className="revenue-verdict-compare">{compare}</span>
              </>
            )}
          </p>
          {dropped === 0 ? null : (
            <p className="revenue-verdict-dropped">
              {`${dropped.toLocaleString()} ${dropped === 1 ? 'line has' : 'lines have'} no usable date and ${dropped === 1 ? 'is' : 'are'} left out of every figure here.`}
            </p>
          )}
          {/* TWO SEPARATE EXCLUSIONS, TWO SEPARATE SENTENCES, EACH STATED EVEN AT ZERO
              (D225). Measured on the owner's real store: 56 Canceled orders
              ($3,059.07) and, as of this build, ZERO lines marked `not_shipping` — this
              screen never claims the second mechanism has caught anything until it counts
              one. Collapsing the two into one sentence, or hiding either at zero, would say
              more than this store actually knows. */}
          <p className="revenue-verdict-canceled">{`${canceled.toLocaleString()} canceled ${canceled === 1 ? 'order' : 'orders'} excluded`}</p>
          {/* D196: A NOTE ABOUT ZERO DOES NOT DRAW. "0 lines were marked ... treat it as a
              habit, not a guarantee" reads as a warning about a habit that has never once
              caught anything — at zero, this whole sentence is drawn only when it has
              something to report (review round, item 6). The CANCELED sentence above stays
              unconditional (D225): that count is the marketplace's own word, never a habit
              this screen is asking the owner to trust. */}
          {refundExcluded === 0 ? null : (
            <p className="revenue-verdict-refunded">
              {`${refundExcluded.toLocaleString()} ${refundExcluded === 1 ? 'line was' : 'lines were'} marked refunded or canceled during fulfilment and left out.`}
              {' Your own note, not TCGplayer’s — a line only ends up here when it was marked by hand.'}
            </p>
          )}
        </div>

        <h2 className="bn-sr">{granularity === 'week' ? 'By Week' : 'By Month'}</h2>
        <div className="revenue-months" ref={scrollToEnd} key={`${granularity}-${buckets.length}`} role="group" aria-label={granularity === 'week' ? 'Filter by week' : 'Filter by month'}>
          {buckets.map((b, i) => (
            <button
              type="button"
              key={b.key}
              className="revenue-month-col"
              data-current={b.inProgress}
              aria-pressed={activeBucket === b.key}
              aria-label={activeBucket === b.key ? `${b.label}, show every ${granularity}, ${moneyGrouped(b.gross)}` : undefined}
              style={{ '--i': i } as CSSProperties}
              title={activeBucket === b.key ? `Show every ${granularity}` : `${b.orders.toLocaleString()} ${b.orders === 1 ? 'order' : 'orders'}`}
              onClick={() => setActiveBucket((cur) => (cur === b.key ? null : b.key))}
            >
              <span className="revenue-month-barwrap">
                {b.gross > 0 ? <span className="revenue-month-v">{moneyGrouped(b.gross)}</span> : null}
                <span
                  className="revenue-month-bar"
                  data-zero={b.gross === 0 ? 'true' : undefined}
                  data-ongoing={b.inProgress && b.gross > 0 ? 'true' : undefined}
                  style={{ height: b.gross === 0 ? 2 : `max(6px, calc((100% - 24px) * ${b.gross / bmax}))` }}
                />
              </span>
              <span className="revenue-month-label">
                {b.label}
                {b.inProgress || (period === 'custom' && customFrom !== null && b.start < windowStart) ? <Pill size="sm" tone="accent">Partial</Pill> : null}
                {activeBucket === b.key ? <Icon name="x" size={12} aria-hidden="true" /> : null}
              </span>
            </button>
          ))}
        </div>

        {shelfColumn}
      </section>


      {/* "BEST SELLERS" NAMED A GROSS-OR-COPIES RANKING. Sorted by "Latest" or "A to Z" it is
          not a ranking of the best sellers at all — a bare rename to whatever the mock said
          before this section could sort four ways (item 9d, review round). "What sold" is
          true of the section under any sort, so it never has to change with the segmented
          control beside it. */}
      <div className="revenue-bar-head">
        <h2 className="bn-h2">Sold</h2>
        <Segmented
          label="Singles or sealed"
          value={view}
          options={PRODUCT_VIEWS}
          onChange={setView}
        />
        <FilterBar
          className="revenue-search"
          facets={[]}
          value={{}}
          onChange={() => {}}
          count={{ shown: products.length, total: viewRows.length, noun: { one: 'product', many: 'products' } }}
          search={{ query, onChange: setQuery, placeholder: 'Card, set or SKU…' }}
          beside={
            <SortControl
              options={SORT_KEYS.map((k) => ({ key: k, label: SORT_SEGMENT_LABEL[k], first: DEFAULT_DIR[k], ...SORT_WORDS[k] }))}
              value={sortValue}
              onChange={(v) => { setSortKey(v.key); setSortDir(v.dir) }}
            />
          }
        />
      </div>

      {products.length === 0 ? (
        <EmptyState
          icon="search"
          title={query.trim() !== '' ? 'Nothing sold under that name in this period.' : NOTHING_SOLD[view]}
          didYouMean={{ name: nearName, onPick: setQuery }}
        />
      ) : (
        <>
          <section className="revenue-podium">
            {podium.map((p, i) => (
              <article className="revenue-tile" key={p.sku}>
                <div className="revenue-tile-art">
                  <RowThumb sku={p.sku} name={p.name} photos={photos} stockPhotos={stockPhotos} pendingSkus={pendingSkus} size="lg" />
                  <span className="revenue-tile-rank">{i + 1}</span>
                </div>
                <div className="revenue-tile-body">
                  <div className="revenue-tile-l1">
                    <ProductLink sku={p.sku} name={p.name}>
                      <span className="revenue-tile-name" title={p.nameIsSku ? undefined : short(p).full}>
                        {p.nameIsSku ? <span className="bn-mono">{p.name}</span> : short(p).short}
                      </span>
                    </ProductLink>
                    {isFoil(p.condition) ? <Pill size="sm">Foil</Pill> : null}
                  </div>
                  {p.nameIsSku || short(p).secondary === null ? null : (
                    <p className="revenue-tile-secondary">{short(p).secondary}</p>
                  )}
                  <MetaLine product={p} />
                  <div className="revenue-tile-money">
                    {p.gross > 0 ? <Money value={p.gross} /> : <span className="revenue-no-price">no price recorded</span>}
                    {pctLabel(p.gross) === null ? null : <small>{`${pctLabel(p.gross)} share`}</small>}
                  </div>
                  {/* SHORT BLOCKS, NEVER ONE LONG SENTENCE (text-shape's own 6-word prose
                      floor): copies and the sale date are each their own block. "Last
                      sold" and the date now share ONE line (item 8, review round) — a
                      real, accepted trade against the repeated-sentence floor when three
                      podium tiles land on the same day; `text-shape-allow.json` lists it
                      by route when the fixture ever produces that coincidence. */}
                  <p className="revenue-tile-foot">{copyWord(p.copies)}</p>
                  <p className="revenue-tile-foot">{`Sold ${saleDate(p.last)}`}</p>
                  {p.unpriced === 0 ? null : (
                    <p className="revenue-tile-foot">{`${p.unpriced} with no price`}</p>
                  )}
                </div>
              </article>
            ))}
            <article className="revenue-tile revenue-mix">
              <h3 className="bn-h3">Breakdown</h3>
              {/* No singles money, no finish to split: two equal slivers would read as half each. */}
              {mix.foilGross + mix.normalGross + mix.unknownGross <= 0 ? null : (
                <>
                  <div
                    className="revenue-mix-split"
                    role="img"
                    aria-label={`Foil ${moneyGrouped(mix.foilGross)}, normal ${moneyGrouped(mix.normalGross)}${mix.unknownGross > 0 ? `, finish not recorded ${moneyGrouped(mix.unknownGross)}` : ''}`}
                  >
                    <span style={{ flex: Math.max(mix.foilGross, 0.4) }} />
                    <span style={{ flex: Math.max(mix.normalGross, 0.4) }} />
                    {mix.unknownGross > 0 ? <span style={{ flex: Math.max(mix.unknownGross, 0.4) }} /> : null}
                  </div>
                  <div className="revenue-mix-legend">
                    <span><i className="revenue-mix-swatch" />Foil <Money value={mix.foilGross} /></span>
                    <span><i className="revenue-mix-swatch revenue-mix-swatch-b" />Normal <Money value={mix.normalGross} /></span>
                    {mix.unknownGross > 0 ? (
                      <span><i className="revenue-mix-swatch revenue-mix-swatch-c" />Finish not recorded <Money value={mix.unknownGross} /></span>
                    ) : null}
                  </div>
                </>
              )}
              {mix.rarity.length === 0 ? null : (
                <div className="revenue-mix-rarity">
                  {mix.rarity.map((r) => (
                    <Fragment key={r.label}>
                      <span>{r.label}</span>
                      <span className="revenue-mix-track">
                        <i style={{ width: `${(r.gross / (mix.rarity[0]?.gross || 1)) * 100}%` }} />
                      </span>
                      <Money value={r.gross} />
                    </Fragment>
                  ))}
                </div>
              )}
            </article>
          </section>

          {board.length === 0 ? null : (
            <section className="revenue-board-wrap">
              <ul className="revenue-board">
                {board.map((p, i) => (
                  <li key={p.sku}>
                    <span className="revenue-board-rk">{i + 4}</span>
                    <RowThumb sku={p.sku} name={p.name} photos={photos} stockPhotos={stockPhotos} pendingSkus={pendingSkus} size="sm" />
                    <div className="revenue-board-who">
                      <div className="revenue-tile-l1">
                        <ProductLink sku={p.sku} name={p.name}>
                          <span className="revenue-tile-name" title={p.nameIsSku ? undefined : short(p).full}>
                            {p.nameIsSku ? <span className="bn-mono">{p.name}</span> : short(p).short}
                          </span>
                        </ProductLink>
                        {isFoil(p.condition) ? <Pill size="sm">Foil</Pill> : null}
                      </div>
                      <MetaLine product={p} />
                    </div>
                    {/* THE BAR'S OWN TRACK, NEVER SHARED WITH THE PRICE (item 1, review
                        round): a bar close to full width plus a long dollar figure used to
                        overflow one flex row together and draw over the neighbouring
                        columns' text. A dedicated grid column can never overlap a sibling
                        column's text, at any width — that is what a grid track is. */}
                    <span className="revenue-board-track">
                      <i style={{ width: `${p.gross === 0 ? 0 : Math.max((p.gross / boardMax) * 100, 3)}%` }} />
                    </span>
                    <span className="revenue-board-value">
                      {p.gross > 0 ? <Money value={p.gross} /> : <span className="revenue-no-price">no price</span>}
                    </span>
                    <span className="revenue-board-c">{copyWord(p.copies)}</span>
                    <span className="revenue-board-d">{saleDate(p.last)}</span>
                  </li>
                ))}
              </ul>
              {products.length <= BOARD_SIZE ? null : (
                <div ref={boardFoot} className={boardExpanded ? 'revenue-showall bn-pinbar bn-pinbar-foot' : 'revenue-showall'}>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      folded.current = boardExpanded
                      setBoardExpanded((e) => !e)
                    }}
                  >
                    {boardExpanded ? 'Show fewer' : `Show all ${products.length}`}
                  </Button>
                </div>
              )}
            </section>
          )}

          <section className="revenue-products">
            <div className="revenue-market-refresh">
              <Button
                variant="ghost"
                size="sm"
                icon="chart"
                onClick={refreshReadings}
                disabled={pricesLoading || products.length === 0}
              >
                {pricesLoading ? 'Reading…' : "Compare to Today's Market"}
              </Button>
              {prices === null ? null : (
                <p className="revenue-market-note">
                  {`Blind to what any of this cost you. ${products.length - noReading} of ${products.length} names have a price today, ${noReading} do not.`}
                </p>
              )}
            </div>
            {pricesFailure === null ? null : (
              <Notice tone="danger" title="Could not read today's prices">
                {pricesFailure}
              </Notice>
            )}

            <div className="revenue-table-wrap">
              <table className="bn-table revenue-table">
                <thead>
                  <tr>
                    <th className="revenue-disclosure-col" />
                    <SortHeader sortKey="name" value={sortValue} onChange={(v) => { setSortKey(v.key); setSortDir(v.dir) }} first="asc">{SORT_LABEL.name}</SortHeader>
                    <SortHeader sortKey="copies" value={sortValue} onChange={(v) => { setSortKey(v.key); setSortDir(v.dir) }} align="end">{SORT_LABEL.copies}</SortHeader>
                    <SortHeader sortKey="gross" value={sortValue} onChange={(v) => { setSortKey(v.key); setSortDir(v.dir) }} align="end">{SORT_LABEL.gross}</SortHeader>
                    <SortHeader sortKey="last" value={sortValue} onChange={(v) => { setSortKey(v.key); setSortDir(v.dir) }}>{SORT_LABEL.last}</SortHeader>
                    {prices === null ? null : <th>Today</th>}
                  </tr>
                </thead>
                <tbody className="bn-stagger">
                  {products.map((row, i) => {
                    const isOpen = expanded.has(row.sku)
                    const detailId = `revenue-detail-${row.sku}`
                    const lines = scopeSales
                      .filter((s) => s.sku === row.sku)
                      .slice()
                      .sort((a, b) => b.at.getTime() - a.at.getTime())
                    const compare = prices === null ? null : marketCompareOf(row, prices)
                    return (
                      <Fragment key={row.sku}>
                        <tr style={{ '--i': i } as CSSProperties}>
                          <td className="revenue-disclosure-col">
                            <IconButton
                              icon={isOpen ? 'chevronDown' : 'chevronRight'}
                              label={`${isOpen ? 'Hide' : 'Show'} the Orders Behind ${row.name}`}
                              size="sm"
                              aria-expanded={isOpen}
                              aria-controls={detailId}
                              onClick={() => toggleExpanded(row.sku)}
                            />
                          </td>
                          <td title={row.nameIsSku ? undefined : short(row).full}>
                            {/* The two-line cut is on this box: on the cell it stops being a table cell. */}
                            <div className="revenue-table-name">
                              <ProductLink sku={row.sku} name={row.name}>
                                {row.nameIsSku ? <span className="bn-mono">{row.name}</span> : short(row).short}
                              </ProductLink>
                              {isFoil(row.condition) ? <Pill size="sm">Foil</Pill> : null}
                            </div>
                          </td>
                          <td className="num">{row.copies.toLocaleString()}</td>
                          <td className="num">
                            {row.gross > 0 ? <Money value={row.gross} /> : <span className="revenue-no-price">no price</span>}
                          </td>
                          <td>{saleDate(row.last)}</td>
                          {prices === null ? null : (
                            <td className="revenue-market">
                              {compare === null ? (
                                <span className="revenue-market-none">no reading</span>
                              ) : (
                                <>
                                  <Money value={compare.market} />
                                  <span className="revenue-market-delta">
                                    {`${compare.diff > 0 ? '+' : compare.diff < 0 ? '−' : ''}${moneyGrouped(Math.abs(compare.diff))} ${compare.word} what it sold for`}
                                  </span>
                                  <ReadingAge at={new Date(compare.at * 1000).toISOString()} />
                                </>
                              )}
                            </td>
                          )}
                        </tr>
                        {isOpen ? (
                          <tr id={detailId} className="revenue-detail-row">
                            {/* The orders stop at the Revenue column, so their Copies and price stand under it and Copies. */}
                            <td colSpan={4}>
                              <table className="bn-table revenue-detail-table" aria-label={`Orders that included ${row.name}`}>
                                <thead>
                                  <tr>
                                    <th>Date</th>
                                    <th>Order</th>
                                    <th className="num">Copies</th>
                                    <th className="num">Unit price</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {lines.map((s, li) => (
                                    <tr key={`${s.order}-${li}`}>
                                      <td>{saleDate(s.at)}</td>
                                      <td>
                                        <OrderLink orderKey={s.order}>
                                          <span className="bn-mono">{s.orderNumber}</span>
                                        </OrderLink>
                                      </td>
                                      <td className="num">{s.quantity.toLocaleString()}</td>
                                      <td className="num">
                                        {s.priceKnown ? <Money value={s.unitPrice} /> : <span className="revenue-no-price">TCGplayer sent no price</span>}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                            <td colSpan={prices === null ? 1 : 2} />
                          </tr>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </Page>
  )
}

/** Sales, or its Mix lens (`?lens=mix`). One route, two views of the same retrospective. */
export function Revenue() {
  const lens = useViewQuery().get('lens')
  /* A hash change to another screen reaches this subscription before the shell unmounts the
     screen. Reading no lens there would mount Sales for a frame, and Sales' own URL writer would
     put `#/revenue` back over the address the person just went to. */
  if (!onRevenueHash()) return null
  return lens === 'mix' ? <MixView /> : <SalesView />
}
