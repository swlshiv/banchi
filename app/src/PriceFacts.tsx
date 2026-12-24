/**
 * What the product sheet says about one card's prices and sales, above its history (T on a row).
 *
 * IT READS ONE LOCAL ROUTE (`GET /pipeline/price-facts`): two saved files and the worklist. So it
 * opens at once and asks no market host (D278 keeps its rule: a press, never follow-focus). Every
 * figure was computed on the server (`Series.window`); this draws them. A card with no saved
 * history draws its prices, one sentence and no empty grid. `--bn-*` tokens only.
 */

import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Money, Notice } from './kit'
import { absoluteDate, clockTime, dayDate, monthDay, relativeDate } from './dates'
import { describeFailure, getPriceFacts, type Failure, failureTone } from './server'
import type { PriceFacts } from './types'
import './PriceFacts.css'

const shortDay = (iso: string) => monthDay(`${iso}T12:00:00`)

/** A money cell the server sent as text, or a dash. */
function cash(value: string | null | undefined) {
  return value === null || value === undefined || value === '' ? '—' : <Money value={Number(value)} />
}

/** Both ends of a range, or a dash. */
function span(low: string | null | undefined, high: string | null | undefined) {
  if (low == null || high == null) return '—'
  return (
    <>
      <Money value={Number(low)} /> to <Money value={Number(high)} />
    </>
  )
}

function Cell({ label, children, title }: { readonly label: string; readonly children: ReactNode; readonly title?: string }) {
  return (
    <div className="pricefacts-cell" title={title}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** Units sold each day as bars, the day's Market as a thin line over them. */
function DayChart({ days }: { readonly days: PriceFacts['days'] }) {
  const width = 300
  const height = 72
  const slot = width / Math.max(days.length, 1)
  const top = Math.max(1, ...days.map((day) => day[1]))
  const markets = days.map((day) => (day[5] === null ? null : Number(day[5])))
  const priced = markets.filter((value): value is number => value !== null)
  const lowest = Math.min(...priced)
  const highest = Math.max(...priced)
  const level = (value: number) => (highest === lowest ? height / 2 : height - 4 - ((value - lowest) / (highest - lowest)) * (height - 8))
  /* A DAY WITH NO PRICE BREAKS THE LINE; it is never joined across (`sparkSegments`' own rule). */
  const lines: string[] = []
  let open: string[] = []
  markets.forEach((value, index) => {
    if (value === null) {
      if (open.length > 1) lines.push(open.join(' '))
      open = []
      return
    }
    open.push(`${(index * slot + slot / 2).toFixed(1)},${level(value).toFixed(1)}`)
  })
  if (open.length > 1) lines.push(open.join(' '))
  const first = days[0]
  const middle = days[Math.floor(days.length / 2)]
  const last = days[days.length - 1]
  return (
    <figure className="pricefacts-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Copies sold each day for ${days.length} days, with the market price over them`}
        preserveAspectRatio="none"
      >
        {days.map((day, index) => {
          const tall = (day[1] / top) * (height - 2)
          return <rect key={day[0]} className="pricefacts-bar" x={index * slot + 1} y={height - tall} width={Math.max(slot - 2, 1)} height={tall} />
        })}
        {lines.map((points) => (
          <polyline key={points} className="pricefacts-line" points={points} />
        ))}
      </svg>
      <p className="pricefacts-legend">Bars are copies sold a day. The line is the market price.</p>
      <figcaption className="pricefacts-ticks" aria-hidden="true">
        <span>{first?.[0] ? shortDay(first[0]) : ''}</span>
        <span>{middle?.[0] ? shortDay(middle[0]) : ''}</span>
        <span>{last?.[0] ? shortDay(last[0]) : ''}</span>
      </figcaption>
    </figure>
  )
}

function percent(fraction: string | null | undefined): string {
  if (fraction == null) return '—'
  const value = Number(fraction) * 100
  return `${value > 0 ? 'Up' : value < 0 ? 'Down' : 'Flat'} ${Math.abs(value) >= 10 ? Math.round(Math.abs(value)) : Math.abs(value).toFixed(1)}%`
}

/** WHAT A CELL DRAWS WHILE THE READ IS OUT: a dash in the same place, so the block holds its size
 *  from the first paint (D313). */
const BLANK: PriceFacts = { sku: '', name: null, at: null, through: null, prices: { market: '', low: null, low_with_shipping: null, direct_low: null }, market_now: null, market_now_at: null, market_now_source: null, shelf: { on_hand: null, can_be_sent: null, listed_now: null, asking: null }, days: [], facts: {} }

export function PriceFactsBlock({ sku, onSales }: { readonly sku: string; readonly onSales?: (sold: boolean) => void }) {
  const [facts, setFacts] = useState<PriceFacts | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  useEffect(() => {
    let alive = true
    setFacts(null)
    setFailure(null)
    getPriceFacts(sku)
      .then((payload) => {
        if (!alive) return
        setFacts(payload)
        onSales?.((payload.facts?.sold_30d ?? 0) > 0 || (payload.days ?? []).some((day) => day[1] > 0))
      })
      .catch((error) => {
        if (alive) setFailure(describeFailure(error))
      })
    return () => {
      alive = false
    }
  }, [sku, onSales])

  if (failure !== null) return <Notice tone={failureTone(failure)} code={failure.code}>{failure.message}</Notice>
  const loading = facts === null
  const shown = facts ?? BLANK
  const f = shown.facts ?? {}
  const days = shown.days ?? []
  const sold = f.sold_30d ?? 0
  const perSale = f.sales_30d ? (sold / f.sales_30d).toFixed(1) : '—'
  const prices = shown.prices
  /* MARKET IS `market_now`, the figure Sales and the history card draw. The other three prices are the
   * saved reading's own, so a Market that is not that read's carries its own day. An archive day is a
   * UTC day. */
  const market = shown.market_now ?? prices?.market
  const readAt = shown.at === null || shown.at === undefined ? null : `${relativeDate(shown.at * 1000)}, ${clockTime(shown.at * 1000)}`
  const marketAt = shown.market_now == null || shown.market_now_at == null ? null : shown.market_now_at * 1000
  const apart = marketAt !== null && !(shown.market_now_source === 'live' && shown.market_now === prices?.market)
  const when = apart
    ? `Market from ${shown.market_now_source === 'archive' ? dayDate(new Date(marketAt).toISOString().slice(0, 10)) : absoluteDate(marketAt)}. ${prices === null ? 'No other price has been read.' : `Other prices read ${readAt}.`}`
    : readAt === null ? null : `Read ${readAt}`
  const shelf = shown.shelf
  return (
    <div className="pricefacts" aria-busy={loading ? 'true' : undefined}>
      <section className="pricefacts-section" aria-labelledby="pricefacts-now">
        <h3 id="pricefacts-now">Prices Now</h3>
        <p className="pricefacts-when">{when}</p>
        {!loading && prices === null && market == null ? (
          <p className="pricefacts-none pricefacts-body">No price has been read for this card yet.</p>
        ) : (
          <dl className="pricefacts-grid pricefacts-body">
            <Cell label="Market">{loading ? '—' : cash(market)}</Cell>
            <Cell label="Lowest">{loading ? '—' : cash(prices?.low)}</Cell>
            <Cell label="Lowest with Shipping">{loading ? '—' : cash(prices?.low_with_shipping)}</Cell>
            <Cell label="Direct Low">{loading || prices === null ? '—' : prices.direct_low ? cash(prices.direct_low) : <span className="pricefacts-quiet">not carried</span>}</Cell>
          </dl>
        )}
      </section>

      <section className="pricefacts-section" aria-labelledby="pricefacts-sales">
        <h3 id="pricefacts-sales">Sales, Last 30 Days</h3>
        <p className="pricefacts-when">{shown.through ? `Sales through ${dayDate(shown.through)}` : null}</p>
        {!loading && days.length === 0 ? (
          <p className="pricefacts-none pricefacts-sales-body">
            <span>
              No sales history is saved for this card yet.
              {/* A refresh asks only about the waiting list, so a card off it is promised nothing. */}
              {shelf === null ? null : (
                <>
                  {' '}
                  <a href="#/pricing">Refresh now on Pricing</a> reads it.
                </>
              )}
            </span>
          </p>
        ) : (
          <div className="pricefacts-sales-body">
            {loading ? <div className="pricefacts-chart-hold" /> : <DayChart days={days} />}
            <dl className="pricefacts-grid">
              <Cell label="Sold">{loading ? '—' : sold}</Cell>
              <Cell label="Per Sale">{loading ? '—' : perSale}</Cell>
              <Cell label="Avg Sale 30d">{loading ? '—' : cash(f.avg_30d)}</Cell>
              <Cell label="Avg Sale 7d">{loading ? '—' : cash(f.avg_7d)}</Cell>
              <Cell label="Sale Range 30d">{loading ? '—' : span(f.low_30d, f.high_30d)}</Cell>
              <Cell label="Sale Range 7d">{loading ? '—' : span(f.low_7d, f.high_7d)}</Cell>
              <Cell label="Best Day">{loading ? '—' : f.best_day ? `${shortDay(f.best_day[0])}, ${f.best_day[1]} sold` : '—'}</Cell>
              <Cell label="Market 30d">{loading ? '—' : percent(f.change_30d)}</Cell>
            </dl>
          </div>
        )}
      </section>

      <section className="pricefacts-section" aria-labelledby="pricefacts-shelf">
        <h3 id="pricefacts-shelf">On Your Shelf</h3>
        {!loading && shelf === null ? (
          <p className="pricefacts-none pricefacts-body">This card is not on the waiting list.</p>
        ) : (
          <dl className="pricefacts-grid pricefacts-body">
            <Cell label="On Hand">{loading ? '—' : (shelf?.on_hand ?? '—')}</Cell>
            <Cell label="Can Be Sent">{loading ? '—' : (shelf?.can_be_sent ?? '—')}</Cell>
            <Cell label="Listed Now">{loading ? '—' : (shelf?.listed_now ?? '—')}</Cell>
            <Cell label="Your Price">{loading ? '—' : cash(shelf?.asking)}</Cell>
          </dl>
        )}
      </section>
    </div>
  )
}
