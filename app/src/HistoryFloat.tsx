/**
 * THE FLOATING PRICE-HISTORY CARD (`docs/specs/pricing-suggest.md` section 9c, mockup
 * `docs/design/pricing-suggest/history-float.html`). A price field taking focus, or the row's
 * history door, opens it over the list; it draws `ProductHistory.tsx:ProductChart` with the
 * owner's asking step line and the suggestion dot, and never a second chart.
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
 * dash stands in for a figure not read yet.
 *
 * THE FOUR PRICES. Market is the newer of the reading and the history (`marketNow`). The history
 * route carries no listing price, so Lowest, Lowest shipped and Direct Low come off
 * `getPriceFacts` (the figures the product sheet's "Prices Now" draws). A price neither read
 * carries shows "not carried". The chart draws the last 90 days of the 90-day range.
 *
 * PLACEMENT. Above the row when the viewport has room there, under any `[data-float-ceiling]` (the
 * page's stuck bar), else on the side with more room, held inside the viewport. Wholly above the row, its right edge sits on the row's
 * `[data-float-door]` (the row itself when it has none). Anywhere else it may overlap a price
 * column, its own row's or the next row's, so its right edge sits left of the row's
 * `[data-float-price]`, read off the real row and never a fixed offset.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { titleCase } from './CardHero'
import { describeFailure, failureTone, floatReadsKept, getFloatHistory, getFloatPriceFacts, type Failure } from './server'
import type { PriceFacts, ProductHistoryPayload, ProductHistoryRange } from './types'
import { Button, CardThumb, Icon, IconButton, Money, Notice, Section, useScreenKeys } from './kit'
import { ProductChart, rangeSince, type Fill } from './ProductHistory'
import { localDay, utcDay } from './dates'
import './HistoryFloat.css'

export type HistoryFloatMode = 'focus' | 'door'

const GAP = 8
const EDGE = 8
/** Per card width: the plot width that makes the chart's viewBox as wide as the card's inner
 * width, and the plot height (`.hfloat-chart`'s height less the chart's 20px date gutter). The
 * narrow card is shorter, so it fits above a row in the middle of a 900px viewport. */
const PLOT = { wide: { w: 416, h: 160 }, narrow: { w: 240, h: 120 } } as const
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

/** The 90-day range when the payload has it, else the first one, cut to the last 90 days and to
 * where the history begins. The source's buckets reach further back than the heading says. */
function pickRange(payload: ProductHistoryPayload, now: Date = new Date()): ProductHistoryRange | null {
  const range = payload.ranges.find((r) => r.range === 'quarter') ?? payload.ranges[0]
  if (range === undefined) return null
  const span = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 90))
  const begins = payload.history_begins
  return rangeSince(range, begins !== null && begins > span ? begins : span)
}

/** THE NEWER OF THE READING AND THE ARCHIVE, the popover's copy of the server's
 * `_reading_is_newer`: the reading wins when its UTC day is later than the newest priced bucket's.
 * The bucket is the daily range's where the history has one, the range price-now reads. */
function marketNow(payload: ProductHistoryPayload | null, facts: Pick<PriceFacts, 'at' | 'prices'> | null): string | null {
  const range = payload === null ? undefined : (payload.ranges.find((r) => r.range === 'month') ?? payload.ranges.find((r) => r.range === 'quarter') ?? payload.ranges[0])
  const archived = range === undefined ? undefined : [...range.points].reverse().find((p) => p.market !== null && p.at !== null)
  const reading = facts?.prices?.market || null
  const at = facts?.at ?? null
  if (reading !== null && (archived === undefined || (at !== null && utcDay(new Date(at * 1000)) > archived.at!))) return reading
  return archived?.market ?? reading
}

/** How long focus must rest on a row before its card reads (D278: no request per arrow key). Held
 * ArrowDown repeats about every 30 ms, and a quick tapping walk steps every 100 to 150 ms, so 250 ms
 * skips both and still starts the read before the owner has looked at the card. */
const REST_MS = 250

type Answer = { readonly sku: string; readonly payload: ProductHistoryPayload | null; readonly failure: Failure | null }

export function HistoryFloat({
  sku, anchor, mode, fills, suggestion, row, onClose, restoreFocus,
}: {
  readonly sku: string
  readonly anchor: HTMLElement
  readonly mode: HistoryFloatMode
  readonly fills: readonly Fill[]
  readonly suggestion?: string
  readonly row?: number | string
  readonly onClose: () => void
  readonly restoreFocus?: HTMLElement | null
}) {
  const wide = useWide()
  const cardRef = useRef<HTMLElement>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [facts, setFacts] = useState<{ readonly sku: string; readonly at: number | null; readonly prices: PriceFacts['prices'] } | null>(null)
  const [place, setPlace] = useState<{ top: number; left: number; side: 'above' | 'below' }>({ top: 0, left: 0, side: 'above' })

  // Read only this card's history. `ProductHistory.tsx:useProductHistory` also reads every order,
  // and the caller already hands this card its fills. The reads wait for focus to rest (`REST_MS`)
  // unless both are already held. A failed price read leaves the prices as dashes; the history
  // read reports its own failure. `server.ts` keeps both answers per SKU until a write.
  useEffect(() => {
    let alive = true
    const timer = window.setTimeout(() => {
      getFloatHistory(sku)
        .then((payload) => alive && setAnswer({ sku, payload, failure: null }))
        .catch((error) => alive && setAnswer({ sku, payload: null, failure: describeFailure(error) }))
      getFloatPriceFacts(sku)
        .then((f) => alive && setFacts({ sku, at: f.at, prices: f.prices }))
        .catch(() => alive && setFacts({ sku, at: null, prices: null }))
    }, floatReadsKept(sku) ? 0 : REST_MS)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [sku])
  const mine = answer?.sku === sku ? answer : null
  const payload = mine?.payload ?? null
  // Held, so the chart does not rebuild its scale on every placement move.
  const range = useMemo(() => (payload === null ? null : pickRange(payload)), [payload])
  const postings = payload?.asking_postings
  const suggested = suggestion === undefined ? null : Number(suggestion)
  const read = mine !== null && facts?.sku === sku
  const prices = read ? facts.prices : null
  const price = (v: string | null | undefined) => (!read ? '—' : v ? <Money value={Number(v)} /> : <span className="hfloat-quiet">not carried</span>)

  const close = () => {
    onClose()
    if (mode === 'door') restoreFocus?.focus({ preventScroll: true })
  }
  const closeRef = useRef(close)
  closeRef.current = close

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
      const h = card.offsetHeight
      const w = card.offsetWidth
      // Room above ends under anything the page marks `[data-float-ceiling]` above the row (a stuck bar), read now,
      // since such a bar sticks and remounts.
      let ceiling = 0
      for (const el of document.querySelectorAll('[data-float-ceiling]')) {
        const b = el.getBoundingClientRect()
        if (b.top <= r.top) ceiling = Math.max(ceiling, b.bottom)
      }
      const clear = r.top - GAP - Math.max(EDGE, ceiling) >= h
      const above = clear || (r.bottom + GAP + h + EDGE > window.innerHeight && r.top - ceiling >= window.innerHeight - r.bottom)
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
  }, [anchor, wide])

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
  // In the body, so no ancestor's transform can turn `position: fixed` into something else.
  return createPortal(
    <section
      ref={cardRef}
      className="hfloat"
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
      <h3 className="hfloat-h">Last 90 days</h3>
      <p className="hfloat-legend">
        <span><i className="hfloat-sw" />Market</span>
        <span><i className="hfloat-sw hfloat-sw-spread" />Low to high, each week</span>
        <span><i className="hfloat-sw hfloat-sw-ask" />Your price</span>
        <span><i className="hfloat-sw hfloat-sw-sale" />Your sale</span>
        <span><i className="hfloat-sw hfloat-sw-sug" />Suggested</span>
      </p>
      <div className="hfloat-chart">
        {mine?.failure ? (
          <Notice tone={failureTone(mine.failure)} code={mine.failure.code}>{mine.failure.message}</Notice>
        ) : range === null ? (
          state === 'ready' ? <p className="hfloat-none">No price history has been read for this card yet.</p> : null
        ) : (
          <ProductChart range={range} fills={fills} {...(wide ? PLOT.wide : PLOT.narrow)} asking={postings} suggestion={suggested} />
        )}
      </div>
      <footer className="hfloat-foot">
        <dl className="hfloat-facts">
          <div><dt>Market</dt><dd>{price(marketNow(payload, read ? facts : null))}</dd></div>
          <div><dt>Lowest</dt><dd>{price(prices?.low)}</dd></div>
          <div><dt>Lowest, shipped</dt><dd>{price(prices?.low_with_shipping)}</dd></div>
          <div><dt>Direct Low</dt><dd>{price(prices?.direct_low)}</dd></div>
        </dl>
        <Button icon="external" tabIndex={mode === 'focus' ? -1 : undefined} onClick={() => { window.location.hash = `#/product?sku=${encodeURIComponent(sku)}` }}>Full History</Button>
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
          onClose={() => setOpen(null)}
        />
      )}
    </Section>
  )
}
