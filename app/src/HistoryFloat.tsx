/**
 * THE FLOATING PRICE-HISTORY CARD (`docs/specs/pricing-suggest.md` section 9c, mockup
 * `docs/design/pricing-suggest/history-float.html`). A price field taking focus, or the row's
 * history door, opens it over the list; it draws `ProductHistory.tsx:ProductChart` with the
 * owner's asking step line and the suggestion dot, and never a second chart.
 *
 * THE ASKING LINE IS EVERY PRICE HE SET THAT STOOD AT TCGPLAYER (D243), so the legend calls it "Price you set".
 * The server leaves out a price written to a file and never taken there; a downloaded mark-down is on the line when
 * a live export read before the next price asks it. Where `price-facts` `live_price` differs from the last one on
 * the line, the legend names it beside the line. Where no read can say what is live, it names none.
 *
 * FOCUS BY MODE. `focus`: opened by a price field, the card takes no focus (its close button is
 * out of the tab order), so Tab goes on to the next price and the caller moves `anchor`/`sku`.
 * `door`: opened by the history door, the card takes focus and `restoreFocus` (the door) gets it
 * back when it closes. Esc and the close button call `onClose` in both modes. The card stays open
 * while focus is anywhere in the caller's list, and focus leaving the list is the caller's to see
 * (`HistoryFloatSpecimen` shows how).
 *
 * NOTHING MOVES (D313). The card is `position: fixed`, so the list under it never shifts. Its
 * size is the same while the history loads: the chart box and the four prices are held, and a
 * dash stands in for a figure not read yet. A live price named in the legend may wrap it to one
 * more line, so the card is then placed again and still clears its row. No room is held for it:
 * the wide card with none to name keeps its legend on one line.
 *
 * NO PRICE IN THE LAST 90 DAYS still draws the window: the asking line, the suggestion and the sales, with words over
 * them that give the day of the last price. A window too short for any chart says so on the heading line.
 *
 * THE FOUR PRICES. Market is `market_now` off `getPriceFacts`, the server's newer of the reading
 * and the archive (the figure Sales compares against); where the store holds neither, or that read
 * failed, the history just read answers. The history route carries no listing price, so Lowest,
 * Lowest shipped and Direct Low come off `getPriceFacts` too (the figures the product sheet's
 * "Prices Now" draws). Market has its day under it: by `PriceFacts.tsx:marketDay` where it is not the saved
 * reading's own figure, the reading's read day where it is, and the history's figure by the last day its point
 * covers. A price no reading carries shows "not carried", a card nobody has read shows "not read yet", and a read
 * that failed shows a dash. The chart draws the last 90 days of the 90-day range, or of another range where only
 * that one has a price in them (`sourceRange`).
 *
 * A FAILED READ SAYS SO AND OFFERS IT AGAIN. A failed history read fills the chart box. A failed
 * price or sales read is one line beside the heading, so the card keeps its height.
 *
 * THE HEADING AND LEGEND NAME THE RANGE DRAWN, its span and its bucket width.
 *
 * PLACEMENT. Above the row when the viewport has room there, under any `[data-float-ceiling]` (the
 * page's stuck bar), else on the side with more room, held inside the viewport. With room on neither
 * side it takes the larger side's height, and the chart box gives up height first. Wholly above the row, its right edge sits on the row's
 * `[data-float-door]` (the row itself when it has none). Anywhere else it may overlap a price
 * column, its own row's or the next row's, so its right edge sits left of the row's
 * `[data-float-price]`, read off the real row and never a fixed offset.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { titleCase } from './CardHero'
import { describeFailure, floatReadsKept, getFloatHistory, getFloatPriceFacts, type Failure } from './server'
import type { AskingPosting, PriceFacts, ProductHistoryPayload, ProductHistoryRange } from './types'
import { describeReadFailure } from './useRead'
import { Button, CardThumb, FailureNotice, Icon, IconButton, Money, Section, UnreadLine, useScreenKeys } from './kit'
import { keepToastsOffCard } from './kit/toast'
import { bucketDays, GUTTER_B, historyFailureTitle, historyReach, lastDrawnDay, latestPriced, ProductChart, rangeSince, type Fill } from './ProductHistory'
import { absoluteDate, dayDate, localDay, monthDay } from './dates'
import { money } from './money'
import { marketDay } from './PriceFacts'
import './HistoryFloat.css'

export type HistoryFloatMode = 'focus' | 'door'

const GAP = 8
const EDGE = 8
/** Per card width: the plot width that makes the chart's viewBox as wide as the card's inner
 * width, and the plot height (`.hfloat-chart`'s height less the chart's 20px date gutter). The
 * narrow card is shorter, so it fits above a row in the middle of a 900px viewport. */
const PLOT = { wide: { w: 416, h: 160 }, narrow: { w: 240, h: 120 } } as const
/** The plot height under which the empty window's words stand alone: a chart box under 90px. */
const WORDS_ONLY_PLOT = 60
const WIDE_QUERY = '(min-width: 1100px)'

function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE_QUERY).matches)
  useEffect(() => {
    const mql = window.matchMedia(WIDE_QUERY)
    const onChange = () => setWide(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])
  return wide
}

/** The first day of the 90-day window. */
const windowStart = (now: Date): string => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 90))

/** The first day the card draws: the window's, or where the history begins when that is later. */
function cutDay(payload: ProductHistoryPayload, now: Date): string {
  const span = windowStart(now)
  const begins = payload.history_begins
  return begins !== null && begins > span ? begins : span
}

/** A point the chart can draw a price from. */
const priced = (p: ProductHistoryRange['points'][number]): boolean => p.market !== null || p.low !== null || p.high !== null

/** The range the card reads: the 90-day one, else the first. Where that one holds no price the card can draw and
 * another does, the first that does, so a card drawn with no price has none in any range. */
function sourceRange(payload: ProductHistoryPayload, now: Date = new Date()): ProductHistoryRange | undefined {
  const quarter = payload.ranges.find((r) => r.range === 'quarter')
  const ordered = quarter === undefined ? payload.ranges : [quarter, ...payload.ranges.filter((r) => r !== quarter)]
  const since = cutDay(payload, now)
  return ordered.find((r) => rangeSince(r, since).points.some(priced)) ?? ordered[0]
}

/** `sourceRange`, cut to the last 90 days and to where the history begins. The source's buckets
 * reach further back than the heading says. */
function pickRange(payload: ProductHistoryPayload, now: Date = new Date()): ProductHistoryRange | null {
  const range = sourceRange(payload, now)
  return range === undefined ? null : rangeSince(range, cutDay(payload, now))
}

/** The day of the newest market price in these ranges, or null where none has one. A card with no price drawn
 * names no day inside its own window, so a bucket that runs into the window is named by its first day. `reach`
 * is the whole history's (`historyReach`). */
function priceDay(ranges: readonly ProductHistoryRange[], empty: boolean, reach: string | null): string | null {
  const newest = latestPriced(ranges, reach)
  if (newest === null) return null
  return dayDate(empty && newest.to >= windowStart(new Date()) ? newest.from : newest.to)
}

/** The window each range the history route names asks for. An archive may hold more than its window. */
const NAMED_SPAN: Record<string, { readonly days: number; readonly words: string }> = {
  month: { days: 30, words: 'Last 30 days' },
  quarter: { days: 90, words: 'Last 90 days' },
  semiannual: { days: 180, words: 'Last 6 months' },
  annual: { days: 365, words: 'Last year' },
}
const DAY_MS = 86_400_000
/** A history whose last bucket ended longer ago than this is headed by its dates, not as the last days. */
const ENDED_DAYS = 14

/** The heading names the span the chart draws. `begins` is the history's own begin day, and `reach` the day it
 * reaches. `fills`, his sales, and `asking`, his posted prices, can move the chart's right edge. */
function spanWords(range: ProductHistoryRange, begins: string | null, reach: string | null, fills: readonly Fill[], asking: readonly AskingPosting[] | undefined, now: Date = new Date()): string {
  /* `pickRange` cuts to 90 days, so a longer window is never the one drawn. */
  const own = NAMED_SPAN[range.range]
  const named = own !== undefined && own.days > 90 ? NAMED_SPAN.quarter! : own
  const at = range.points.flatMap((p) => (p.at ? [p.at] : []))
  const first = at[0]
  const last = at[at.length - 1]
  if (first === undefined || last === undefined) return NAMED_SPAN.quarter!.words
  const width = bucketDays(range) ?? 1
  const today = Date.parse(localDay(now))
  /* `at` is a bucket's first day. */
  if (today - (Date.parse(last) + width * DAY_MS) > ENDED_DAYS * DAY_MS) {
    /* The chart's right edge names this day too. */
    const end = lastDrawnDay(range, fills, asking, reach)!
    return first === end ? dayDate(first) : `${monthDay(`${first}T12:00:00`)} to ${dayDate(end)}`
  }
  const days = Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS) + width
  if (named !== undefined && days <= named.days * 1.1) {
    /* A history that begins inside the window draws less than the window. With no begin day stated, it begins at the
       first day drawn. */
    const held = Math.max(1, Math.round((today - Date.parse(begins ?? first)) / DAY_MS))
    return held >= named.days * 0.9 ? named.words : `Last ${held} ${held === 1 ? 'day' : 'days'}`
  }
  return days < 60 ? `Last ${days} days` : `Last ${Math.round(days / 30.4)} months`
}

function spreadWords(range: ProductHistoryRange | null): string {
  const width = range === null ? null : bucketDays(range)
  if (width === null) return 'Low to high'
  return `Low to high, each ${width === 1 ? 'day' : width === 7 ? 'week' : `${width} days`}`
}

/** The day under the card's Market. `marketDay` leaves the saved reading's own figure undated, since the product sheet
 * says its read time on a line of its own; this card has no such line, so it gives the reading's day. */
function cardMarketDay(facts: PriceFacts): string | null {
  const day = marketDay(facts)
  if (day !== null || facts.at === null) return day
  return facts.market_now_source === 'live' && facts.market_now === facts.prices?.market ? absoluteDate(facts.at * 1000) : null
}

/** What the gallery draws where its made-up cards have nothing to read. */
type Sample = { readonly payload: ProductHistoryPayload; readonly prices: PriceFacts['prices'] }

/** How long focus must rest on a row before its card reads (D278: no request per arrow key). Held
 * ArrowDown repeats about every 30 ms, and a quick tapping walk steps every 100 to 150 ms, so 250 ms
 * skips both and still starts the read before the owner has looked at the card. */
const REST_MS = 250

/* `again` is the press each answer is for, so a part reads busy until its own answer to that press lands. */
type Answer = { readonly sku: string; readonly again: number; readonly payload: ProductHistoryPayload | null; readonly failure: Failure | null }

export function HistoryFloat({
  sku, anchor, mode, fills, suggestion, row, onClose, restoreFocus, salesFailed = false, salesBusy = false, onRetrySales, sample,
}: {
  readonly sku: string
  readonly anchor: HTMLElement
  readonly mode: HistoryFloatMode
  readonly fills: readonly Fill[]
  readonly suggestion?: string
  readonly row?: number | string
  readonly onClose: () => void
  readonly restoreFocus?: HTMLElement | null
  /** The caller's read of the owner's sales failed, so `fills` is empty for want of an answer. */
  readonly salesFailed?: boolean
  readonly salesBusy?: boolean
  readonly onRetrySales?: () => void
  readonly sample?: Sample
}) {
  const wide = useWide()
  const cardRef = useRef<HTMLElement>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [facts, setFacts] = useState<{ readonly sku: string; readonly again: number; readonly marketNow: string | null; readonly marketNowDay: string | null; readonly prices: PriceFacts['prices']; readonly live: string | null; readonly failed: boolean } | null>(null)
  /* One press reads every failed part again. A read that answered is kept, so it sends nothing. */
  const [again, setAgain] = useState(0)
  const retry = () => {
    setAgain((n) => n + 1)
    onRetrySales?.()
    /* The busy press is disabled, which drops focus, so a card that took focus keeps it. */
    if (mode === 'door') cardRef.current?.focus({ preventScroll: true })
  }
  const [place, setPlace] = useState<{ top: number; left: number; side: 'above' | 'below' }>({ top: 0, left: 0, side: 'above' })
  /* The plot height a capped card left room for, or null where the chart has its full box. */
  const [plotRoom, setPlotRoom] = useState<number | null>(null)
  const plot = wide ? PLOT.wide : PLOT.narrow

  // Read only this card's history. `ProductHistory.tsx:useProductHistory` also reads every order,
  // and the caller already hands this card its fills. The reads wait for focus to rest (`REST_MS`)
  // unless both are already held. Each read reports its own failure. `server.ts` keeps both
  // answers per SKU until a write, and never a failure.
  useEffect(() => {
    let alive = true
    const timer = window.setTimeout(() => {
      getFloatHistory(sku)
        .then((payload) => alive && setAnswer({ sku, again, payload, failure: null }))
        .catch((error) => alive && setAnswer(sample ? { sku, again, payload: sample.payload, failure: null } : { sku, again, payload: null, failure: describeReadFailure(error) }))
      getFloatPriceFacts(sku)
        /* The specimen's cards are in no store, so an answer with no price draws the sample's too. */
        .then((f) => alive && setFacts({ sku, again, marketNow: f.market_now, marketNowDay: cardMarketDay(f), prices: f.prices ?? sample?.prices ?? null, live: f.live_price ?? null, failed: false }))
        .catch((error) => alive && setFacts(sample ? { sku, again, marketNow: null, marketNowDay: null, prices: sample.prices, live: null, failed: false } : { sku, again, marketNow: null, marketNowDay: null, prices: null, live: null, failed: describeFailure(error).code !== 'aborted' }))
    }, floatReadsKept(sku) ? 0 : REST_MS)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [sku, again, sample])
  const mine = answer?.sku === sku ? answer : null
  const payload = mine?.payload ?? null
  // Held, so the chart does not rebuild its scale on every placement move.
  // The gallery's sample is dated once, so no cut against today may empty it.
  const range = useMemo(() => (payload === null ? null : payload === sample?.payload ? (payload.ranges[0] ?? null) : pickRange(payload)), [payload, sample])
  const postings = payload?.asking_postings
  const suggested = suggestion === undefined ? null : Number(suggestion)
  const read = mine !== null && facts?.sku === sku
  const prices = read ? facts.prices : null
  const pricesFailed = read && facts.failed
  /* No price of any kind in the window: it is drawn as a window, with words over it. */
  const empty = range !== null && !range.points.some(priced)
  const frame = useMemo(() => {
    if (!empty) return undefined
    const now = new Date()
    /* The last instant of today, so a price posted today is on the line. */
    return { fromMs: Date.parse(windowStart(now)), toMs: Date.parse(localDay(now)) + DAY_MS - 1 }
  }, [empty])
  /* Off the whole history, so a coarse range drawn here ends on no later day than a finer one reaches. */
  const reach = payload === null ? null : historyReach(payload.ranges)
  const lastDay = empty && payload !== null ? priceDay(payload.ranges, true, reach) : null
  const market = read ? (facts.marketNow ?? range?.latest_market) : null
  /* The history's figure is dated off the uncut range: it can be older than every point the chart draws. */
  const source = payload === null ? undefined : sourceRange(payload)
  const marketDayShown = !read || !market ? null : facts.marketNow == null ? (source === undefined ? null : priceDay([source], empty, reach)) : facts.marketNowDay
  /* The live price, only where it is not the last price he set: the line's own end says that one. */
  const lastSet = [...(postings ?? [])].sort((a, b) => a.at - b.at).pop()
  const live = read && facts.live ? Number(facts.live) : null
  const liveBeside = live === null || lastSet === undefined || money(live) === money(Number(lastSet.price)) ? null : live
  const historyBusy = mine !== null && mine.again !== again
  const unreadBusy = (pricesFailed && facts?.again !== again) || (salesFailed && salesBusy)
  const price = (v: string | null | undefined) =>
    !read ? '—' : v ? <Money value={Number(v)} /> : pricesFailed ? '—' : <span className="hfloat-quiet">{prices === null ? 'not read yet' : 'not carried'}</span>
  /* One line beside the heading, so the words for both are the shorter ones that fit it. */
  const unread = pricesFailed && salesFailed
    ? 'Couldn’t read prices and sales'
    : pricesFailed
      ? 'Listing prices could not be read'
      : salesFailed
        ? 'Your sales could not be read'
        : null
  const tabStop = mode === 'focus' ? -1 : undefined

  const close = () => {
    onClose()
    if (mode === 'door') restoreFocus?.focus({ preventScroll: true })
  }
  const closeRef = useRef(close)
  closeRef.current = close

  const historyFailed = Boolean(mine?.failure)
  useLayoutEffect(() => {
    const move = () => {
      const card = cardRef.current
      if (card === null) return
      // The row went away (a sale, a filter): there is nothing to sit beside, so close.
      if (!anchor.isConnected) {
        closeRef.current()
        return
      }
      const r = anchor.getBoundingClientRect()
      // Measured at its natural height, or a card already capped would read as one that fits.
      card.style.maxHeight = ''
      delete card.dataset.chart
      let h = card.offsetHeight
      const w = card.offsetWidth
      // Room above ends under anything the page marks `[data-float-ceiling]` above the row (a stuck bar), read now,
      // since such a bar sticks and remounts.
      let ceiling = 0
      for (const el of document.querySelectorAll('[data-float-ceiling]')) {
        const b = el.getBoundingClientRect()
        if (b.top <= r.top) ceiling = Math.max(ceiling, b.bottom)
      }
      const roomAbove = r.top - GAP - Math.max(EDGE, ceiling)
      const roomBelow = window.innerHeight - r.bottom - GAP - EDGE
      const clear = roomAbove >= h
      const tight = !clear && roomBelow < h
      const above = clear || (tight && roomAbove >= roomBelow)
      if (tight) {
        /* The cap takes its height from the chart alone (the CSS). Where even the smallest chart does not fit, the
           chart and its legend go, so the card still covers neither its row nor a stuck bar. Where the prices do not
           fit either, there is no cap. The card never draws its own parts over each other or past its edge. */
        card.style.maxHeight = `${Math.max(0, above ? roomAbove : roomBelow)}px`
        const foot = card.querySelector<HTMLElement>('.hfloat-foot')
        const spills = () =>
          foot !== null && foot.offsetTop + foot.offsetHeight + parseFloat(getComputedStyle(card).paddingBottom) > card.offsetHeight + 1
        if (spills()) card.dataset.chart = 'off'
        if (spills()) {
          card.style.maxHeight = ''
          delete card.dataset.chart
        }
        h = card.offsetHeight
      }
      /* The plot is drawn again at a capped box's height. Scaled down to fit, its labels are too small to read. */
      const box = tight ? card.querySelector<HTMLElement>('.hfloat-chart') : null
      setPlotRoom(box === null || box.clientHeight === 0 ? null : box.clientHeight - parseFloat(getComputedStyle(box).paddingTop) - GUTTER_B)
      const right = clear
        ? (anchor.querySelector('[data-float-door]') ?? anchor).getBoundingClientRect().right
        : (anchor.querySelector('[data-float-price]') ?? anchor).getBoundingClientRect().left - GAP
      const top = above ? r.top - GAP - h : r.bottom + GAP
      setPlace({
        side: above ? 'above' : 'below',
        top: Math.max(EDGE, Math.min(top, window.innerHeight - h - EDGE)),
        left: Math.max(EDGE, Math.min(right - w, window.innerWidth - w - EDGE)),
      })
    }
    move()
    window.addEventListener('resize', move)
    window.addEventListener('scroll', move, true)
    // A row added above or a group folded moves the row without a scroll or a resize. Every
    // ancestor of the row grows or shrinks with the list, so watching them all catches it.
    const watch = new ResizeObserver(move)
    for (let el: HTMLElement | null = anchor; el !== null; el = el.parentElement) watch.observe(el)
    return () => {
      window.removeEventListener('resize', move)
      window.removeEventListener('scroll', move, true)
      watch.disconnect()
    }
    // A failed history read does not give up height, and a named live price can add a legend line, so the arrival
    // of either is measured again.
  }, [anchor, wide, historyFailed, liveBeside])

  /* A message that stays must not stand on the card's presses or on the row's price field, so the toast stack keeps off
     them as off a popover. The field is read when the stack is placed: the card moves from row to row. */
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor
  useLayoutEffect(() => keepToastsOffCard(cardRef.current!, () => anchorRef.current.querySelector<HTMLElement>('[data-float-price]')), [])

  useEffect(() => {
    if (mode === 'door') cardRef.current?.focus({ preventScroll: true })
  }, [mode])

  useScreenKeys(
    (e) => {
      if (e.key === 'Escape') closeRef.current()
    },
    { repeats: true, inFields: true },
  )

  const state = mine === null ? 'loading' : 'ready'
  /* The heading over the chart, and the span that the chart's own name carries. */
  const heading = range === null ? '' : empty ? NAMED_SPAN.quarter!.words : spanWords(range, payload?.history_begins ?? null, reach, fills, postings)
  // In the body, so no ancestor's transform can turn `position: fixed` into something else.
  return createPortal(
    <section
      ref={cardRef}
      /* The narrow card is a narrow column: a failed read's sentence takes its whole width, over the press. */
      className={wide ? 'hfloat' : 'hfloat bn-narrow-column'}
      role="group"
      aria-label={`Price history for ${payload?.name ?? 'this card'}`}
      tabIndex={-1}
      style={{ top: place.top, left: place.left }}
      data-history-float=""
      data-mode={mode}
      data-placement={place.side}
      data-state={state}
      data-row={row}
      // A press on the card must not pull focus off the price field that opened it.
      onMouseDown={mode === 'focus' ? (e) => e.preventDefault() : undefined}
    >
      <header className="hfloat-head">
        <span className="bn-overlay-icon"><Icon name="history" size={18} /></span>
        <p className="hfloat-name" title={payload?.name ?? undefined}>{payload?.name ?? 'Price history'}</p>
        <IconButton icon="x" label="Close" onClick={close} tabIndex={mode === 'focus' ? -1 : undefined} {...{ 'data-history-float-close': '' }} />
      </header>
      <div className="hfloat-headline">
        <h3 className="hfloat-h">{heading}</h3>
        {/* Drawn only while the card is too short for any chart (`data-chart`, set by `move`), in the heading's place. */}
        {range === null ? null : <p className="hfloat-short">No room for the chart</p>}
        {unread === null ? null : <UnreadLine words={unread} onRetry={retry} busy={unreadBusy} tabIndex={tabStop} />}
      </div>
      <p className="hfloat-legend">
        <span><i className="hfloat-sw" />Market</span>
        <span className="hfloat-spread"><i className="hfloat-sw hfloat-sw-spread" />{spreadWords(range)}</span>
        <span>
          <i className="hfloat-sw hfloat-sw-ask" />
          {/* One run of text: split across flex items, the swatch's gap stands where a word space belongs. */}
          <span>Price you set{liveBeside === null ? null : <>, live <Money value={liveBeside} /></>}</span>
        </span>
        <span><i className="hfloat-sw hfloat-sw-sale" />Your sale</span>
        <span><i className="hfloat-sw hfloat-sw-sug" />Suggested</span>
      </p>
      <div className="hfloat-chart" data-read={mine?.failure ? 'failed' : undefined} data-empty={empty ? '' : undefined}>
        {mine?.failure ? (
          <FailureNotice compact failure={mine.failure} title={historyFailureTitle(mine.failure.code)} onRetry={retry} busy={historyBusy} retryLabel="Try Again" retryTabIndex={tabStop} />
        ) : range === null ? (
          /* A failed read of the sales is never "no sales": the heading line says it. */
          state === 'ready' ? <p className="hfloat-none">{salesFailed ? 'No price history for this card.' : 'No sales are on record for this card.'}</p> : null
        ) : empty ? (
          <>
            {plotRoom !== null && plotRoom < WORDS_ONLY_PLOT ? null : (
              <ProductChart range={range} span={heading} fills={fills} w={plot.w} h={plotRoom ?? plot.h} asking={postings} suggestion={suggested} frame={frame} reach={reach} />
            )}
            <p className="hfloat-none hfloat-over">
              <span>No price history in the last 90 days.</span>
              {lastDay === null ? null : <span>The newest price in the history is from {lastDay}.</span>}
            </p>
          </>
        ) : (
          <ProductChart range={range} span={heading} fills={fills} w={plot.w} h={plotRoom ?? plot.h} asking={postings} suggestion={suggested} reach={reach} />
        )}
      </div>
      <footer className="hfloat-foot">
        <dl className="hfloat-facts">
          <div>
            <dt>Market</dt>
            <dd className="hfloat-market">
              <span>{price(market)}</span>
              <span className="hfloat-day">{marketDayShown}</span>
            </dd>
          </div>
          <div><dt>Lowest</dt><dd>{price(prices?.low)}</dd></div>
          <div><dt>Lowest, shipped</dt><dd>{price(prices?.low_with_shipping)}</dd></div>
          <div><dt>Direct Low</dt><dd>{price(prices?.direct_low)}</dd></div>
        </dl>
        <Button icon="external" tabIndex={tabStop} onClick={() => { window.location.hash = `#/product?sku=${encodeURIComponent(sku)}` }}>Full History</Button>
      </footer>
    </section>,
    document.body,
  )
}

/* ---- the `#/gallery` specimen: three rows, one price field and one history door each -------- */

const SPECIMEN_ROWS = [
  { sku: 'GALLERY-0', name: 'Volcanion', price: '1.25' },
  { sku: 'GALLERY-1', name: 'Gardevoir ex', price: '4.50', suggestion: '4.90' },
  { sku: 'GALLERY-2', name: 'Charizard', price: '12.00' },
] as const

/** The specimen's made-up cards are in no store, so this is drawn where their reads are refused. */
const SPECIMEN_SAMPLE: Sample = {
  payload: {
    sku: 'GALLERY', product_id: null, name: 'Sample Card', set_name: null, condition: null, source: 'archive', history_begins: '2026-08-24', never_sold: false,
    ranges: [{
      range: 'month', width_days: 1, buckets: 6, from: '2026-08-24', to: '2026-08-29', latest_market: '1.31',
      points: ['1.18', '1.20', '1.20', '1.22', '1.27', '1.31'].map((market, i) => ({ at: `2026-08-${24 + i}`, market, quantity: 1, low: '1.05', high: '1.45' })),
    }],
  },
  prices: { market: '1.31', low: '1.05', low_with_shipping: '1.99', direct_low: null },
}

/** One specimen sale, dated inside the demo range so the chart has a mark to draw. */
const SPECIMEN_FILLS: readonly Fill[] = [{ at: new Date('2026-08-27T12:00:00Z'), orderNumber: 'SPECIMEN', quantity: 1, unitPrice: 1.25 }]

export function HistoryFloatSpecimen() {
  const [open, setOpen] = useState<{ row: number; mode: HistoryFloatMode; door: HTMLElement | null } | null>(null)
  const rowEls = useRef<(HTMLElement | null)[]>([])
  const shown = open === null ? undefined : SPECIMEN_ROWS[open.row]
  return (
    <Section
      id="kit-history-float"
      data-kit-section="history-float"
      className="kit-section"
      title="Price history card"
      lede="Opens above a row when its price field takes focus, and moves down the list with Tab. The door opens it and takes focus."
    >
      <div className="hfloat-specimen">
        {SPECIMEN_ROWS.map((r, i) => (
          <div key={r.sku} className="hfloat-specimen-row" data-float-row={i} ref={(el) => { rowEls.current[i] = el }}>
            <span className="hfloat-specimen-thumb" data-float-thumb=""><CardThumb src={null} alt="" size="sm" /></span>
            <span className="hfloat-specimen-name">{r.name}</span>
            <input
              type="text"
              name="float-price"
              autoComplete="off"
              className="bn-input bn-input-mono hfloat-specimen-price"
              aria-label={`Price for ${r.name}`}
              defaultValue={r.price}
              data-float-price=""
              onFocus={() => setOpen({ row: i, mode: 'focus', door: null })}
              // Focus going to another price field moves the card (its onFocus); anywhere else in the
              // list leaves it where it is; focus leaving the list closes it.
              onBlur={(e) => {
                if (!e.currentTarget.closest('.hfloat-specimen')?.contains(e.relatedTarget as Node | null)) {
                  setOpen((o) => (o?.mode === 'focus' ? null : o))
                }
              }}
            />
            <IconButton
              icon="history"
              label={titleCase('Price history', true)}
              name={`${titleCase('Price history', true)} for ${r.name}`}
              tabIndex={-1}
              onClick={(e) => setOpen({ row: i, mode: 'door', door: e.currentTarget })}
              {...{ 'data-float-door': '' }}
            />
          </div>
        ))}
      </div>
      {open !== null && shown !== undefined && rowEls.current[open.row] && (
        <HistoryFloat
          sku={shown.sku}
          anchor={rowEls.current[open.row]!}
          mode={open.mode}
          row={open.row}
          fills={SPECIMEN_FILLS}
          suggestion={'suggestion' in shown ? shown.suggestion : undefined}
          restoreFocus={open.door}
          sample={SPECIMEN_SAMPLE}
          onClose={() => setOpen(null)}
        />
      )}
    </Section>
  )
}
