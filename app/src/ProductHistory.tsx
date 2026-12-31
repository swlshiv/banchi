/**
 * `#/product` — one product's own view: what it has been selling for, with the owner's own
 * sales marked on it (D227, D278, `docs/specs/sales-plan.md`
 * section 3).
 *
 * ONE VIEW, TWO FRAMES (`D278`, the owner's HYBRID ruling, 2026-09-23).
 * `ProductHistoryView({ sku, onSwitchSku })` is the body — the chart, the legend, the
 * printings switch, the two tables — and it is drawn by both frames below:
 *   - `ProductHistory()`, the routed PAGE at `#/product?sku=`. The deep link, the bookmark,
 *     the address D227 argued for.
 *   - `ProductSheet`, registered with `registerSheet('product', ...)` (`kit/sheets.ts`), so
 *     every `ProductLink` in the app (`kit/data.tsx`) opens this SAME view over whatever
 *     screen the owner is already on, with "Open as page" for the address when they want one.
 * Neither frame computes anything the other does not; the view is one component either way.
 *
 * TWO KINDS OF OBSERVATION, NEVER ONE LINE. The market series is an aggregate of many
 * transactions this store never saw. The owner's own fills — from `GET /orders`, the same
 * payload `Revenue.tsx` already reshapes — are exact: a price, a quantity, a date, each one
 * real. They are drawn with different marks and a legend, and NEVER joined into one polyline.
 * The market line breaks at a bucket with no price; nothing here interpolates across it.
 *
 * A PRODUCT NAME CAN COVER MORE THAN ONE SKU (D212: a foil and a normal printing are two
 * SKUs of one name). This view shows which printing it is drawing, beside the others sharing
 * that name, one press each — never silently pooling two SKUs into one chart.
 *
 * BUCKET WIDTH IS STATED BESIDE EVERY CHART, because it is not a fact about the sale — it is
 * a fact about how coarsely the source is willing to describe it TODAY. The same sale reads
 * as a one-day bucket this month and a seven-day bucket by winter.
 *
 * NOTHING DRAWS PAST WHAT THE SOURCE ACTUALLY READ. `history_begins` comes off the server,
 * computed from the buckets it actually holds — never the 357-day ceiling as a constant. A
 * sale older than that has no market data at all, and it is listed separately, named as such,
 * rather than silently dropped or plotted against nothing.
 *
 * READ-ONLY. This screen writes nothing and triggers no sweep — `getProductHistory` reads
 * `store/pricearchive.py` first and only reaches a live host when that table has never swept
 * this SKU, which its own docstring states plainly under `source`.
 *
 * THE TRAP THIS FILE ONCE HAD (`D278`, fixed first): leaving `#/product?sku=`
 * by ANY nav press put the owner back on an empty `#/product`. The `hashchange` listener set
 * `sku` to `''` for a hash it no longer owned, and the `writeSkuToHash` effect then rewrote the
 * hash the owner had just navigated TO back to `#/product`. Both functions below now check the
 * CURRENT hash's own path before they touch it — neither one acts on a hash this screen has
 * already left.
 */

import { Fragment, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { getOrders, getProductHistory, getProductRealized, search, failureTone } from './server'
import { useRead } from './useRead'
import type { AskingPosting, OrderLineWire, OrderRow, ProductHistoryRange, RealizedPayload, SearchGroup } from './types'
import {
  Chip, DidYouMean, EmptyState, FailureNotice, IconButton, Loading, Money, MONEY_CLASS, Notice, Page, Pill, Sep, Sheet, UnreadLine,
  registerSheet, sheetHref, type SheetHostProps, type SheetProps,
} from './kit'
import { SearchField } from './SearchField'
import { useSearch, type SearchState } from './useSearch'
import { money } from './money'
import { dayDate, localDay, saleDate, utcDay } from './dates'
import { PriceFactsBlock } from './PriceFacts'
import { RANGE_LABEL } from './PriceHistory'
import './ProductHistory.css'

/** The one word this screen shares with `Revenue.tsx` for "not a sale" — folded the same way. */
function isCanceled(status: string | null): boolean {
  return (status ?? '').trim().toLowerCase() === 'canceled'
}

export type Fill = {
  readonly at: Date
  readonly orderNumber: string
  readonly quantity: number
  readonly unitPrice: number
}

/** Every fill this store recorded for one SKU — D212's grain, never a name. Mirrors
 *  `Revenue.tsx:salesOf`'s own filter (canceled dropped, an unparseable price or date
 *  dropped) but keyed on `line.sku` rather than grouped by name, because a name can cover
 *  more than one printing and this page is about one product. */
export function fillsFor(sku: string, orders: readonly OrderRow[]): Fill[] {
  const fills: Fill[] = []
  for (const order of orders) {
    if (isCanceled(order.status)) continue
    if (order.placed_at === null) continue
    const at = new Date(order.placed_at)
    if (Number.isNaN(at.getTime())) continue
    for (const line of order.lines as readonly OrderLineWire[]) {
      if (line.sku !== sku) continue
      const price = line.unit_price === null ? NaN : Number(line.unit_price)
      if (!Number.isFinite(price)) continue
      fills.push({ at, orderNumber: order.number, quantity: line.quantity, unitPrice: price })
    }
  }
  fills.sort((a, b) => a.at.getTime() - b.at.getTime())
  return fills
}

/** True for a hash this screen owns. Both functions below check this FIRST — see the header's
 *  trap note — because the hashchange listener and the write-back effect are the two halves of
 *  the same defect: one reads a hash that has moved on, the other writes one back over it. */
function ownsHash(hash: string): boolean {
  return hash === '#/product' || hash.startsWith('#/product?')
}

function readSkuFromHash(): string {
  if (!ownsHash(window.location.hash)) return ''
  return new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('sku') ?? ''
}

function writeSkuToHash(sku: string): void {
  if (!ownsHash(window.location.hash)) return
  const next = sku === '' ? '#/product' : `#/product?sku=${encodeURIComponent(sku)}`
  if (window.location.hash !== next) window.history.replaceState(null, '', next)
}

/** ONE PLOTTED POINT, in real chart-space pixels, over a TIME scale and the price axis's own
 *  height. A per-product view has room to be honest about WHEN a bucket sits relative to WHEN a
 *  fill happened, which the compact price panel's equal-spaced scale does not need to be. */
type Plotted = readonly [number, number]

function timeScale(fromMs: number, toMs: number, w: number): (ms: number) => number {
  const span = toMs - fromMs || 1
  return (ms: number) => ((ms - fromMs) / span) * w
}

const GUTTER_L = 52
export const GUTTER_B = 20
/** Room at the right for the end labels, held only when the chart carries an asking line or a
 *  suggestion, so the page's own chart keeps its viewBox. */
const GUTTER_R = 52
const DAY_MS = 86_400_000
/** The font size of an end figure (`.producthistory-tick`, `--bn-fs-2xs`), and the height of its text box. */
const END_FONT = 10
const END_LINE = END_FONT + 3
/** Half the width of a sale's mark. */
const MARK_R = 5

/** Where the time axis ends: at `endMs`, or far enough past the newest sale or asking price that a sale's whole mark
 *  stands inside. */
function axisEnd(fromMs: number, endMs: number, sales: readonly Fill[], asking: readonly AskingPosting[], w: number): number {
  const newest = [...sales.map((f) => f.at.getTime()), ...asking.map((p) => p.at * 1000)].reduce((ms, at) => Math.max(ms, at), fromMs)
  /* The one unit more is the mark's outline. */
  return Math.max(endMs, fromMs + ((newest - fromMs) * w) / (w - MARK_R - 1))
}

/** The baselines of the two figures at the right edge, null where one is not drawn. Each sits at its price's
 *  height. Less than one line of the text apart, the upper goes up and the lower down by half of what is missing
 *  each, and at the drawing's top or foot the other takes the whole of it. Two that print the same are one. */
function endFigures(asking: number | null, suggested: number | null, y: (price: number) => number, foot: number): { readonly asking: number | null; readonly suggested: number | null } {
  const a = asking === null ? null : y(asking) + 3
  const s = suggested === null ? null : y(suggested) + 3
  if (a === null || s === null) return { asking: a, suggested: s }
  if (money(asking) === money(suggested)) return { asking: null, suggested: s }
  const missing = END_LINE - Math.abs(a - s)
  if (missing <= 0) return { asking: a, suggested: s }
  const upper = Math.max(END_FONT, Math.min(Math.min(a, s) - missing / 2, foot - END_LINE))
  return a < s ? { asking: upper, suggested: upper + END_LINE } : { asking: upper + END_LINE, suggested: upper }
}

/** The postings an asking step draws, oldest first: the one in force at the left edge, and each later one
 *  inside the window. The price axis holds these and no other. */
function drawnAsking(postings: readonly AskingPosting[], fromMs: number, toMs: number): { readonly ms: number; readonly price: number }[] {
  const sorted = postings.map((p) => ({ ms: p.at * 1000, price: Number(p.price) })).filter((p) => Number.isFinite(p.price)).sort((a, b) => a.ms - b.ms)
  const inForce = sorted.filter((p) => p.ms <= fromMs).pop()
  return [...(inForce === undefined ? [] : [inForce]), ...sorted.filter((p) => p.ms > fromMs && p.ms < toMs)]
}

/** The owner's asking price as a step: from the price in force at the left edge (or the first
 *  posting inside the range), a level run to each later posting, a vertical to its new price,
 *  then on to the right edge. Only H and V runs, never a slope between two postings. */
function askingStep(postings: readonly AskingPosting[], fromMs: number, toMs: number, x: (ms: number) => number, y: (price: number) => number): { d: string; now: number } | null {
  const [first, ...later] = drawnAsking(postings, fromMs, toMs)
  if (first === undefined) return null
  let d = `M${x(Math.max(first.ms, fromMs)).toFixed(1)} ${y(first.price).toFixed(1)}`
  for (const p of later) d += ` H${x(p.ms).toFixed(1)} V${y(p.price).toFixed(1)}`
  return { d: `${d} H${x(toMs).toFixed(1)}`, now: (later.pop() ?? first).price }
}

/** The last day a bucket that starts on `start` covers: today at the latest, `reach` where that is earlier, and
 *  `start` at the earliest. A bucket is stamped with its first day, so its figure and the axis's right edge are
 *  dated by this one. */
function bucketEnd(start: string, days: number, reach: string | null = null): string {
  const end = utcDay(Date.parse(start) + (days - 1) * DAY_MS)
  const today = localDay()
  const limit = reach !== null && reach < today ? reach : today
  const capped = end < limit ? end : limit
  return capped > start ? capped : start
}

/** The newest bucket that `holds` accepts in these ranges, as its first day and the last day it covers. On one
 *  first day the finer bucket wins. Null where no range has one. */
function latestBucket(ranges: readonly ProductHistoryRange[], holds: (p: ProductHistoryRange['points'][number]) => boolean, reach: string | null = null): { readonly from: string; readonly to: string } | null {
  const newest = ranges
    .flatMap((r) => {
      const days = bucketDays(r) ?? 1
      return r.points.flatMap((p) => (holds(p) && p.at ? [{ at: p.at, days }] : []))
    })
    .sort((a, b) => a.at.localeCompare(b.at) || b.days - a.days)
    .pop()
  return newest === undefined ? null : { from: newest.at, to: bucketEnd(newest.at, newest.days, reach) }
}

/** The newest day the whole history reaches: the last day of its newest bucket, with a price or with none. A coarse
 *  bucket's last day is cut here, so no heading, chart edge or price is dated past it. */
export function historyReach(ranges: readonly ProductHistoryRange[]): string | null {
  return latestBucket(ranges, () => true)?.to ?? null
}

/** The newest bucket with a market price. */
export function latestPriced(ranges: readonly ProductHistoryRange[], reach: string | null = historyReach(ranges)): { readonly from: string; readonly to: string } | null {
  return latestBucket(ranges, (p) => p.market !== null, reach)
}

/** The last day a chart of this range draws: the last day its newest bucket covers, or the day of a newer sale or
 *  asking price. The chart's right edge and the headings over it all name this one. Null where no bucket is dated. */
export function lastDrawnDay(range: ProductHistoryRange, fills: readonly Fill[], asking: readonly AskingPosting[] = [], reach: string | null = null): string | null {
  const last = range.points.flatMap((p) => (p.at ? [p.at] : [])).sort().pop()
  if (last === undefined) return null
  const newer = [...fills.map((f) => f.at), ...asking.map((p) => new Date(p.at * 1000))]
  return newer.reduce((day, at) => (localDay(at) > day ? localDay(at) : day), bucketEnd(last, bucketDays(range) ?? 1, reach))
}

/** `frame` is the window to draw where the range holds no price: the asking line, the suggestion and the sales in it,
 *  on the lower part of the plot, so words can sit above them. Null is drawn where the window has none of them.
 *  `lastDay` dates the last price under the words of an empty chart. `reach` is `historyReach` of the whole
 *  history, where a coarse bucket's span ends. */
export function ProductChart({ range, fills, w = 640, h = 160, asking, suggestion, frame, lastDay, reach = null }: { range: ProductHistoryRange; fills: readonly Fill[]; w?: number; h?: number; asking?: readonly AskingPosting[]; suggestion?: number | null; frame?: { readonly fromMs: number; readonly toMs: number }; lastDay?: string | null; reach?: string | null }) {
  const parsed = useMemo(() => {
    if (frame !== undefined) {
      const { fromMs } = frame
      const relevant = fills.filter((f) => f.at.getTime() >= fromMs)
      const toMs = axisEnd(fromMs, frame.toMs, relevant, asking ?? [], w)
      const drawn = drawnAsking(asking ?? [], fromMs, toMs)
      const prices = [...relevant.map((f) => f.unitPrice), ...drawn.map((p) => p.price), ...(suggestion == null ? [] : [suggestion])].filter((v) => Number.isFinite(v))
      if (prices.length === 0) return null
      const lo = Math.min(...prices)
      const hi = Math.max(...prices)
      const span = hi - lo || 1
      const y = (price: number) => h - 4 - ((price - lo) / span) * (h * 0.45)
      return { fromMs, toMs, rightDay: utcDay(frame.toMs), x: timeScale(fromMs, toMs, w), y, relevant, lo, hi }
    }
    const starts = range.points.map((p) => (p.at ? new Date(p.at).getTime() : null))
    const knownStarts = starts.filter((v): v is number => v !== null)
    if (knownStarts.length === 0) return null
    const fromMs = Math.min(...knownStarts)
    // Buckets are stamped at the START of their span, so the chart's own right edge is the end of
    // the last day the last bucket covers (`bucketEnd`) — otherwise a weekly bucket's whole week
    // reads as one instant and every fill inside it draws past the line's own end. A sale or an
    // asking price newer than that moves the edge out to it. The date written there is `lastDrawnDay`.
    const relevant = fills.filter((f) => f.at.getTime() >= fromMs)
    const lastEnd = bucketEnd(utcDay(Math.max(...knownStarts)), bucketDays(range) ?? 1, reach)
    const toMs = axisEnd(fromMs, Date.parse(lastEnd) + DAY_MS, relevant, asking ?? [], w)
    const prices = [
      ...range.points.flatMap((p) => [p.market, p.low, p.high].map((v) => (v === null ? null : Number(v)))),
      ...relevant.map((f) => f.unitPrice),
      ...drawnAsking(asking ?? [], fromMs, toMs).map((p) => p.price),
      ...(suggestion == null ? [] : [suggestion]),
    ].filter((v): v is number => v !== null && Number.isFinite(v))
    if (prices.length === 0) return null
    const lo = Math.min(...prices)
    const hi = Math.max(...prices)
    const span = hi - lo || 1
    const x = timeScale(fromMs, toMs, w)
    const y = (price: number) => h - ((price - lo) / span) * (h - 8) - 4
    return { fromMs, toMs, rightDay: lastDrawnDay(range, relevant, asking, reach)!, x, y, relevant, lo, hi }
  }, [range, fills, w, h, asking, suggestion, frame, reach])

  if (parsed === null) {
    if (frame !== undefined) return null
    return lastDay ? (
      <div className="producthistory-chart-empty producthistory-chart-words">
        <span>No price history in this period.</span>
        <span>The newest price in the history is from {lastDay}.</span>
      </div>
    ) : (
      <div className="producthistory-chart-empty">No prices in this period.</div>
    )
  }
  const { x, y, relevant, lo, hi, fromMs, toMs, rightDay } = parsed
  /* One price alone draws one tick. */
  const priceTicks = [...new Set([lo, (lo + hi) / 2, hi])]
  const dateTicks = [fromMs, (fromMs + toMs) / 2, toMs]
  const step = asking ? askingStep(asking, fromMs, toMs, x, y) : null
  const gutterR = asking || suggestion != null ? GUTTER_R : 0
  /* The line and the dot keep their true heights. Only the figures beside them part. */
  const figures = endFigures(step?.now ?? null, suggestion ?? null, y, h + GUTTER_B - 3)

  /* Every height is `y()`'s, so the line reads off the same axis as the bars and the sales. A run
     breaks at a bucket with no price, and a run of one point draws no line. */
  const marketSegments: Plotted[][] = []
  let run: Plotted[] = []
  for (const point of range.points) {
    if (point.market === null || point.at === null) {
      if (run.length > 1) marketSegments.push(run)
      run = []
      continue
    }
    run.push([x(new Date(point.at).getTime()), y(Number(point.market))])
  }
  if (run.length > 1) marketSegments.push(run)

  return (
    <svg
      className="producthistory-chart"
      viewBox={`${-GUTTER_L} 0 ${w + GUTTER_L + gutterR} ${h + GUTTER_B}`}
      role="img"
      aria-label={`${RANGE_LABEL[range.range] ?? range.range} market prices, with your sales marked`}
    >
      {/* THREE PRICE TICKS AND THREE DATE TICKS (B7), faint guides, in reserved gutters: the viewBox
          holds them from the first paint, so nothing moves on load (D313). */}
      {priceTicks.map((v, i) => (
        <g key={`pt-${i}`}>
          <line className="producthistory-guide" x1={0} x2={w} y1={y(v)} y2={y(v)} />
          <text className={`producthistory-tick producthistory-tick-price ${MONEY_CLASS}`} x={-6} y={y(v)} textAnchor="end" dominantBaseline="middle">{money(v)}</text>
        </g>
      ))}
      {dateTicks.map((ms, i) => (
        <g key={`dt-${i}`}>
          <line className="producthistory-guide" x1={x(ms)} x2={x(ms)} y1={0} y2={h} />
          <text className="producthistory-tick" x={x(ms)} y={h + 14} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}>
            {dayDate(i === 2 ? rightDay : utcDay(ms))}
          </text>
        </g>
      ))}
      {/* THE SPREAD, CARRIED PER BUCKET — a thin vertical tick from low to high, never
          collapsed into one number across the whole series (D278's own rule, restated for a
          per-bucket reading rather than a whole-series bound). */}
      {range.points.map((p, i) => {
        if (p.at === null || p.low === null || p.high === null) return null
        const px = x(new Date(p.at).getTime())
        return (
          <line
            key={`spread-${i}`}
            className="producthistory-spread"
            x1={px} x2={px}
            y1={y(Number(p.low))} y2={y(Number(p.high))}
          />
        )
      })}
      {/* THE MARKET SERIES — an aggregate, drawn as a line, broken at any bucket with no
          price. Never the same mark as a fill below. */}
      {marketSegments.map((segment, i) => (
        <polyline
          key={`market-${i}`}
          className="producthistory-market-line"
          points={segment.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')}
        />
      ))}
      {/* THE OWNER'S ASKING PRICE, a dashed step, and the SUGGESTION, one dot at the right edge
          with its figure beside it. Both are the owner's own, so neither is a market mark. */}
      {step !== null && (
        <>
          <path className="producthistory-asking" data-float="asking" d={step.d} />
          {figures.asking === null ? null : (
            <text className={`producthistory-tick producthistory-tick-end ${MONEY_CLASS}`} x={w + 8} y={figures.asking}>{money(step.now)}</text>
          )}
        </>
      )}
      {suggestion != null && (
        <>
          <circle className="producthistory-suggestion" data-float="suggestion" cx={w} cy={y(suggestion)} r={5} />
          {figures.suggested === null ? null : (
            <text className={`producthistory-tick producthistory-tick-end producthistory-tick-suggest ${MONEY_CLASS}`} x={w + 8} y={figures.suggested}>{money(suggestion)}</text>
          )}
        </>
      )}
      {/* THE OWNER'S OWN FILLS — exact, one diamond per sale, at its real date and price.
          Never joined to the market line or to each other: D212's grain is the SKU, not an
          order, and each mark is one fact, not a trend. Drawn last, so no line and no dot
          hides a sale. */}
      {relevant.map((f, i) => (
        <path
          key={`fill-${i}`}
          className={`producthistory-fill-mark ${MONEY_CLASS}`}
          d={diamond(x(f.at.getTime()), y(f.unitPrice), MARK_R)}
        >
          <title>{`${saleDate(f.at)} — ${f.quantity} sold at ${money(f.unitPrice)}`}</title>
        </path>
      ))}
    </svg>
  )
}

/** A range from `day` (`yyyy-mm-dd`) on: its points and its `from`. `null` cuts nothing. */
export function rangeSince(range: ProductHistoryRange, day: string | null): ProductHistoryRange {
  if (day === null) return range
  const points = range.points.filter((p) => p.at !== null && p.at >= day)
  return { ...range, points, from: points[0]?.at ?? range.from }
}

function diamond(cx: number, cy: number, r: number): string {
  return `M${cx} ${cy - r} L${cx + r} ${cy} L${cx} ${cy + r} L${cx - r} ${cy} Z`
}

/** How many days one bucket of this range covers. A live read states no width, so the points' own
 *  closest spacing answers. Null where neither can. */
export function bucketDays(range: ProductHistoryRange): number | null {
  if (range.width_days) return range.width_days
  const at = range.points.flatMap((p) => (p.at ? [Date.parse(p.at)] : [])).sort((a, b) => a - b)
  const gaps = at.slice(1).map((ms, i) => Math.round((ms - at[i]!) / DAY_MS)).filter((days) => days > 0)
  return gaps.length === 0 ? null : Math.min(...gaps)
}

/** The days each of the two weekly ranges asks for. */
const WINDOW_DAYS: Record<string, number> = { semiannual: 183, annual: 366 }

/** A chart's heading. Two ranges are weekly, so theirs also say how far each one reaches: its own window, or the
 *  months drawn where the saved history has grown past it. */
function rangeLabel(range: ProductHistoryRange): string {
  const label = RANGE_LABEL[range.range] ?? range.range
  const own = WINDOW_DAYS[range.range]
  if (own === undefined) return label
  const held = range.from && range.to ? (Date.parse(range.to) - Date.parse(range.from)) / DAY_MS + (bucketDays(range) ?? 7) : 0
  const months = Math.round((held > own * 1.1 ? held : own) / 30.4)
  return `${label}, ${months === 12 ? '1 Year' : `${months} Months`}`
}

/** `newestDay` is the last day any range has a price for. An empty chart names it only where it is before this
 *  range's own period: a later one would say the period holds what the words say it does not. `reach` is the day
 *  the whole history reaches, so this range ends on no later day than the history's own pill names. */
function RangeSection({ range, fills, live, newestDay, reach }: { range: ProductHistoryRange; fills: readonly Fill[]; live: boolean; newestDay: string | null; reach: string | null }) {
  const label = rangeLabel(range)
  const width = bucketDays(range)
  const lastDay = newestDay !== null && range.from !== null && newestDay < range.from ? dayDate(newestDay) : null
  /* A range with no dated bucket draws no axis, so its own last bucket is read. */
  const to = lastDrawnDay(range, fills, [], reach) ?? (range.to ? bucketEnd(range.to, width ?? 1, reach) : null)
  return (
    <section className="producthistory-range">
      <header className="producthistory-range-head">
        <h3>{label}</h3>
        <span className="producthistory-span">
          {range.from ? dayDate(range.from) : '?'} → {to ? dayDate(to) : '?'}
          {width !== null ? (
            <span className="producthistory-bucket-width">{`${width}-day average${width === 1 ? '' : 's'}${live ? ', as read today' : ''}`}</span>
          ) : null}
        </span>
      </header>
      <ProductChart range={range} fills={fills} lastDay={lastDay} reach={reach} />
    </section>
  )
}

/** `onRetrySales` is set when the sales could not be read: their legend entry then says so. */
function Legend({ onRetrySales, busy }: { readonly onRetrySales?: () => void; readonly busy: boolean }) {
  return (
    <div className="producthistory-legend">
      <span><span className="producthistory-legend-line" /> Market price</span>
      {onRetrySales ? (
        <UnreadLine words="Your sales could not be read" onRetry={onRetrySales} busy={busy} />
      ) : (
        <span><span className="producthistory-legend-diamond" aria-hidden="true" /> Your sale</span>
      )}
    </div>
  )
}

/* ---- printings: a name can cover more than one SKU (D212) --------------------------------- */

/** Several facts on one line, separated by the kit's `Sep` — drawn by CSS (`.bn-sep::before`),
 *  never typed into a string (D218). Empty parts are skipped; nothing is joined in JS. */
function FactLine({ parts }: { readonly parts: readonly ReactNode[] }) {
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? <Sep /> : null}
          {part}
        </Fragment>
      ))}
    </>
  )
}

type Printing = {
  readonly sku: string
  readonly parts: readonly string[]
}

/** Every OTHER printing sharing this product's name, off the same forgiving search the name
 *  field uses (`kit/match.ts` via the server's `/search`) — the primitive `useSearch.ts`
 *  already asks with, never a second endpoint built for this alone. Reads what the store
 *  currently holds a copy of; a printing with none on hand is not offered here, the same
 *  fungible-copies grain D212 already draws everywhere else. `failed` is a search that did not
 *  answer, which is not a card with one printing. */
function usePrintings(name: string | null): { readonly printings: readonly Printing[]; readonly failed: boolean; readonly busy: boolean; readonly retry: () => void } {
  const wanted = name?.trim() ?? ''
  const read = useRead(() => search(wanted), wanted, wanted !== '')
  const printings = useMemo(() => {
    const seen = new Set<string>()
    const list: Printing[] = []
    for (const group of (read.data?.groups ?? []) as SearchGroup[]) {
      if (group.sku === null || seen.has(group.sku)) continue
      // Only an EXACT name match: the matcher is forgiving on purpose (FLT-06/04) and
      // will also surface near names, which are a different product, not another
      // printing of this one.
      if (!group.names.some((n) => n.trim().toLowerCase() === wanted.toLowerCase())) continue
      seen.add(group.sku)
      const parts = [group.set, group.condition].filter((v): v is string => v !== null && v !== '')
      list.push({ sku: group.sku, parts })
    }
    return list
  }, [read.data, wanted])
  return { printings, failed: read.failure !== null && read.failure.code !== 'aborted', busy: read.busy, retry: read.retry }
}

/** WHICH PRINTING THIS IS, beside the others sharing its name — one press each (owner ruling,
 *  2026-09-23: printings must be separately identifiable, with a one-press switch). Drawn only
 *  once the search answers with more than one SKU for this name; a lone printing draws nothing
 *  here; the header's own set/condition pills already say what it is. */
function PrintingSwitch({ printings, sku, onSwitch }: { printings: readonly Printing[]; sku: string; onSwitch: (sku: string) => void }) {
  if (printings.length < 2) return null
  return (
    <div className="producthistory-printings" role="group" aria-label="Printings of this card">
      {printings.map((p) => (
        <Chip key={p.sku} pressed={p.sku === sku} onClick={() => onSwitch(p.sku)}>
          {p.parts.length > 0 ? <FactLine parts={p.parts} /> : <span className="bn-mono">{p.sku}</span>}
        </Chip>
      ))}
    </div>
  )
}

/* ---- the body: one view, drawn by the page and by the sheet ------------------------------- */

/** The title of a history that could not be read, by the server's code. */
export function historyFailureTitle(code: string): string {
  if (code === 'history_unresolved') return 'Banchi could not match this card to a price listing.'
  if (code === 'sku_unknown') return 'No card in this store has this SKU.'
  if (code === 'not_catalogued') return 'This card has no price history.'
  if (code === 'demo_not_recorded') return 'This price history is not in this demo.'
  return 'Price history could not be read.'
}

/** THE SHARED BODY (`D278`). Everything the page and the sheet both draw:
 *  the market chart per range, the legend, which printing this is, and the owner's own fills
 *  split at `history_begins`. Neither frame around it fetches or computes anything twice. */
/** THE PRICES AND SALES BLOCK SITS ABOVE THE HISTORY (spec 7b), so the sheet and the routed page both
 *  get it, and it opens at once: it reads local files only. */
export function ProductHistoryView(props: {
  readonly sku: string
  readonly onSwitchSku: (sku: string) => void
  /** The frame's own title already says the card's name, so the view does not say it again. */
  readonly named?: boolean
}) {
  /* ONE ANSWER TO "DID THIS SELL": when the block above shows sales, the older notice below stays out. */
  const [sold, setSold] = useState(false)
  /* One cause, said once: a full disk or a damaged store is said by the first notice that meets it. */
  const [saidAbove, setSaidAbove] = useState<string | null>(null)
  return (
    <div className="producthistory-body">
      <PriceFactsBlock sku={props.sku} onSales={setSold} onFault={setSaidAbove} />
      <HistoryBody {...props} hasSales={sold} saidAbove={saidAbove} />
    </div>
  )
}

function HistoryBody({ sku, onSwitchSku, named, hasSales, saidAbove }: { readonly sku: string; readonly onSwitchSku: (sku: string) => void; readonly named?: boolean; readonly hasSales: boolean; readonly saidAbove: string | null }) {
  /* TWO READS, EACH WITH ITS OWN FAILURE: the history still draws when only the sales cannot be read. */
  const history = useRead(() => getProductHistory(sku.trim()), sku.trim())
  const sales = useRead(async () => (await getOrders()).orders, sku.trim())
  const payload = history.data
  const orders = sales.data
  const { printings, failed: printingsFailed, busy: printingsBusy, retry: retryPrintings } = usePrintings(payload?.name ?? null)

  const fills = useMemo(() => (payload && orders ? fillsFor(payload.sku, orders) : []), [payload, orders])
  /* The charts start where the history begins, the same day the older sales are split at below. */
  const ranges = useMemo(() => (payload === null ? [] : payload.ranges.map((r) => rangeSince(r, payload.history_begins))), [payload])
  const through = useMemo(() => historyReach(payload?.ranges ?? []), [payload])

  const { withinHistory, beforeHistory } = useMemo(() => {
    /* Where the history states no begin day, it starts at the oldest bucket it holds. */
    const starts = payload === null ? null : (payload.history_begins ?? payload.ranges.flatMap((r) => r.points.flatMap((p) => (p.at ? [p.at] : []))).sort()[0] ?? null)
    if (starts === null) {
      return { withinHistory: fills, beforeHistory: [] as Fill[] }
    }
    const cutoff = new Date(starts).getTime()
    const within: Fill[] = []
    const before: Fill[] = []
    for (const fill of fills) {
      if (fill.at.getTime() >= cutoff) within.push(fill)
      else before.push(fill)
    }
    return { withinHistory: within, beforeHistory: before }
  }, [fills, payload])

  if (history.failure !== null) {
    return (
      <div className="producthistory-wait">
        <FailureNotice failure={history.failure} title={historyFailureTitle(history.failure.code)} onRetry={history.retry} busy={history.busy} retryLabel="Try Again" saidAbove={saidAbove} />
      </div>
    )
  }
  if (payload === null || sales.loading) {
    return (
      <div className="producthistory-wait">
        <Loading shape="rows" rows={2} label="Reading the archive" />
      </div>
    )
  }

  return (
    <div className="producthistory-body">
      <header className="producthistory-product">
        {named ? null : <h2>{payload.name ?? <span className="bn-mono">{payload.sku}</span>}</h2>}
        <div className="producthistory-product-meta">
          {payload.set_name ? <Pill tone="default">{payload.set_name}</Pill> : null}
          {payload.condition ? <Pill tone="default">{payload.condition}</Pill> : null}
          {/* A date is never green: the reading's age is a fact, not a good state. */}
          <Pill tone="default">
            {payload.source === 'archive' ? (through === null ? 'Saved history' : `Saved history, through ${dayDate(through)}`) : 'Read live, just now'}
          </Pill>
        </div>
        {/* In the gap under the name, so it moves nothing. A card with one printing draws nothing there. */}
        {printingsFailed ? (
          <p className="producthistory-gapline">
            <UnreadLine words="Other printings could not be read" onRetry={retryPrintings} busy={printingsBusy} />
          </p>
        ) : null}
      </header>

      <PrintingSwitch printings={printings} sku={payload.sku} onSwitch={onSwitchSku} />

      {payload.history_begins !== null ? (
        <p className="producthistory-begins">History on this view begins {dayDate(payload.history_begins)} — nothing older than that is market data.</p>
      ) : null}

      {/* A FAILED READ OF THE SALES IS NEVER "NO SALES". With ranges drawn, the legend says it and offers the press. */}
      {!payload.never_sold || hasSales ? null : sales.failure === null ? (
        <Notice tone="info">No sales are on record for this card.</Notice>
      ) : ranges.length > 0 ? null : (
        <Notice tone="warn">
          <UnreadLine words="Your sales could not be read" onRetry={sales.retry} busy={sales.busy} />
        </Notice>
      )}

      {ranges.length > 0 ? (
        <>
          <Legend onRetrySales={sales.failure === null ? undefined : sales.retry} busy={sales.busy} />
          {ranges.map((range) => (
            <RangeSection key={range.range} range={range} fills={withinHistory} live={payload.source === 'live'} newestDay={latestPriced(payload.ranges)?.to ?? null} reach={through} />
          ))}
          {/* ONE CAVEAT FOR EVERY CHART: a sale's bucket widens as it ages. */}
          <p className="producthistory-note">The market groups older sales into longer periods, so a sale shows less exactly as it ages.</p>
        </>
      ) : null}

      {beforeHistory.length > 0 ? (
        <section className="producthistory-outside">
          <h3>Sales older than this history</h3>
          <p className="producthistory-note">
            No market data exists for these at all — they sold before{' '}
            {payload.history_begins === null ? 'the oldest day in this history' : "the archive's own start date"}. Shown for the record, not plotted against anything.
          </p>
          <table className="bn-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Order</th>
                <th className="num">Copies</th>
                <th className="num">Unit price</th>
              </tr>
            </thead>
            <tbody>
              {beforeHistory.map((f, i) => (
                <tr key={i}>
                  <td>{saleDate(f.at)}</td>
                  <td><span className="bn-mono">{f.orderNumber}</span></td>
                  <td className="num">{f.quantity}</td>
                  <td className="num"><Money value={f.unitPrice} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <RealizedSection sku={payload.sku} saidAbove={saidAbove} />
    </div>
  )
}

/** What this seller got against the market on each sale date (DEBT70). Its own fetch, so a
 *  missing export never blocks the chart. Read-only. */
function RealizedSection({ sku, saidAbove }: { readonly sku: string; readonly saidAbove: string | null }) {
  const { data: payload, failure, busy, retry } = useRead<RealizedPayload>(() => getProductRealized(sku), sku)

  if (failure !== null) return <FailureNotice failure={failure} title="Your sales comparison could not be read." onRetry={retry} busy={busy} retryLabel="Try Again" saidAbove={saidAbove} />
  if (payload === null) return <Loading shape="rows" rows={1} label="Reading your sales" />
  if (!payload.configured) {
    return (
      <section className="producthistory-realized">
        <h3>What You Got</h3>
        <p className="producthistory-note">No sales export loaded.</p>
      </section>
    )
  }
  const num = (v: string | null) => (v === null ? null : Number(v))
  const gap = payload.realized_avg !== null && payload.market_avg !== null ? Number(payload.realized_avg) - Number(payload.market_avg) : null
  const lo = payload.left_out
  const leftOut = [
    lo.not_a_sale > 0 ? `${lo.not_a_sale} ${lo.not_a_sale === 1 ? 'purchase' : 'purchases'}` : '',
    lo.not_usd > 0 ? `${lo.not_usd} in other currencies` : '',
    lo.unreadable > 0 ? `${lo.unreadable} unreadable` : '',
  ].filter(Boolean)
  return (
    <section className="producthistory-realized">
      <h3>What You Got</h3>
      {payload.rows.length === 0 ? (
        <p className="producthistory-note">
          {payload.no_saved_market === true ? (
            'No saved market for this card yet, so sales are not compared.'
          ) : (
            <>
              No sale of this exact condition and finish is in {payload.file}.
              {payload.other_conditions > 0 ? ` ${payload.other_conditions} ${payload.other_conditions === 1 ? 'sale' : 'sales'} of other conditions ${payload.other_conditions === 1 ? 'is' : 'are'} left out.` : ''}
            </>
          )}
        </p>
      ) : (
        <>
          <p className="producthistory-note">
            Your sale price against the market on the day it sold, for this condition and finish only. {payload.units}{' '}
            {payload.units === 1 ? 'copy' : 'copies'} compared
            {payload.refunded > 0 ? `, ${payload.refunded} refunded left out` : ''}
            {payload.no_market > 0 ? `, ${payload.no_market} with no market figure for that date left out` : ''}.
            {payload.other_conditions > 0 ? ` ${payload.other_conditions} ${payload.other_conditions === 1 ? 'sale' : 'sales'} of other conditions ${payload.other_conditions === 1 ? 'is' : 'are'} not shown.` : ''}
          </p>
          <p className="producthistory-note">
            The market is the saved average for the shortest period that holds the date: a day, 3 days or a week. Dates are the day the export gives.
          </p>
          <dl className="producthistory-realized-totals">
            <div><dt>You got, per copy</dt><dd><Money value={num(payload.realized_avg)} /></dd></div>
            <div><dt>Market, per copy</dt><dd><Money value={num(payload.market_avg)} /></dd></div>
            <div><dt>Difference</dt><dd><Money value={gap} signed /></dd></div>
          </dl>
          <table className="bn-table">
            <thead>
              <tr>
                <th>Date</th>
                <th className="num">Copies</th>
                <th className="num">You got</th>
                <th className="num">Market that day</th>
                <th>Average of</th>
              </tr>
            </thead>
            <tbody>
              {payload.rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.day}{r.refunded ? ' (refunded)' : ''}</td>
                  <td className="num">{r.quantity}</td>
                  <td className="num"><Money value={Number(r.price)} /></td>
                  <td className="num"><Money value={num(r.market)} /></td>
                  <td>{r.basis ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {leftOut.length > 0 ? <p className="producthistory-note">Left out of the file: {leftOut.join(', ')}.</p> : null}
        </>
      )}
    </section>
  )
}

/* ---- finding a product: the name field, SearchField + useSearch (the forgiving matcher) --- */

function ProductSearchResults({ state, onPick }: { readonly state: SearchState; readonly onPick: (sku: string) => void }) {
  if (state.loading) return <Loading shape="rows" rows={3} label="Searching" />
  if (state.failure !== null) return <Notice tone={failureTone(state.failure)} code={state.failure.code}>{state.failure.message}</Notice>
  if (state.results === null) return null
  const groups = state.results.groups.filter((g): g is SearchGroup & { sku: string } => g.sku !== null)
  if (groups.length === 0) {
    return (
      <>
        <p className="producthistory-note">No card matches &ldquo;{state.results.query}&rdquo;.</p>
        <DidYouMean name={state.results.did_you_mean} onPick={state.setQuery} />
      </>
    )
  }
  return (
    <ul className="producthistory-results">
      {groups.map((g) => {
        const parts = [g.set, g.condition].filter((v): v is string => v !== null && v !== '')
        return (
          <li key={g.sku}>
            <button type="button" className="producthistory-result" onClick={() => onPick(g.sku)}>
              <span className="producthistory-result-name">{g.names[0] ?? g.sku}</span>
              <span className="producthistory-result-meta">
                {parts.length > 0 ? <FactLine parts={parts} /> : <span className="bn-mono">{g.sku}</span>}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/* ---- the page: `#/product?sku=` — the deep link, the bookmark, the address --------------- */

export function ProductHistory() {
  const [sku, setSku] = useState<string>(() => readSkuFromHash())
  const searchState = useSearch()

  useEffect(() => {
    const onHash = () => {
      // THE TRAP FIX: a hash this screen no longer owns is never read — see the header. Any
      // other route's own hashchange listener (App.tsx's `useHashPath`) handles moving on.
      if (!ownsHash(window.location.hash)) return
      const next = readSkuFromHash()
      setSku(next)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    writeSkuToHash(sku)
  }, [sku])

  const pick = (nextSku: string): void => {
    searchState.setQuery('')
    setSku(nextSku)
  }

  const showResults = searchState.query.trim() !== ''
  const showEmpty = !showResults && sku.trim() === ''

  return (
    <Page
      className="producthistory"
      title="Product History"
      icon="history"
      toolbar={
        <SearchField
          value={searchState.query}
          onChange={searchState.setQuery}
          persona="owner"
          label="Find a Product"
          placeholder="Card name, number or SKU…"
          onSubmit={(text) => {
            // A full SKU jumps straight there — the fast path the old "TCGplayer SKU" field
            // gave, kept rather than lost when the field became a name search too.
            if (/^\d+$/.test(text.trim())) pick(text.trim())
          }}
          submitLabel="Look Up"
        />
      }
      empty={showEmpty ? <EmptyState icon="search" title="Search for a card to see its history." /> : undefined}
    >
      {showResults ? (
        <ProductSearchResults state={searchState} onPick={pick} />
      ) : sku.trim() !== '' ? (
        <ProductHistoryView sku={sku} onSwitchSku={setSku} />
      ) : null}
    </Page>
  )
}

/* ---- the sheet: registered so every `ProductLink` opens THIS view, over whatever screen ---
   the owner is already on (`kit/data.tsx:ProductLink`, `kit/sheets.ts:openSheet`). */

function ProductSheet({ sku, name, open = true, onClose }: SheetProps['product'] & SheetHostProps) {
  const [activeSku, setActiveSku] = useState(sku)
  useEffect(() => {
    setActiveSku(sku)
  }, [sku])

  const openAsPage = (): void => {
    window.location.hash = sheetHref('product', { sku: activeSku })
    onClose()
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={name ?? activeSku}
      icon="history"
      footer={
        <IconButton icon="external" label="Open as page" onClick={openAsPage} />
      }
    >
      <ProductHistoryView sku={activeSku} onSwitchSku={setActiveSku} named={Boolean(name)} />
    </Sheet>
  )
}

registerSheet('product', ProductSheet)
