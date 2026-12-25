/**
 * What the product sheet says about one card's prices and sales, above its history (T on a row).
 *
 * IT READS ONE LOCAL ROUTE (`GET /pipeline/price-facts`): two saved files and the worklist. So it
 * opens at once and asks no market host (D278 keeps its rule: a press, never follow-focus). Every
 * figure was computed on the server (`Series.window`); this draws them. A card with no saved
 * history draws its prices, one sentence and no empty grid. `--bn-*` tokens only.
 *
 * A FAILED READ KEEPS THE HEADINGS AND DASHES of the loading frame, sits in the sales body, the one
 * slot tall enough for it, offers itself again, and is never said as "not read yet".
 */

import { useEffect, useLayoutEffect } from 'react'
import type { ReactNode } from 'react'
import { FailureNotice, Money } from './kit'
import { closeSheet } from './kit/sheets'
import { absoluteDate, clockTime, dayDate, monthDay, relativeDate, utcDay } from './dates'
import { getPriceFacts, storeFaultSentence } from './server'
import { useRead } from './useRead'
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

/** THE DAY OF A `market_now` THAT IS NOT THE SAVED READING'S OWN FIGURE, or null where it is or
 *  carries no day. An archive day is a UTC day. The product sheet and the history card both date
 *  Market by this. */
export function marketDay(facts: Pick<PriceFacts, 'market_now' | 'market_now_at' | 'market_now_source' | 'prices'>): string | null {
  if (facts.market_now == null || facts.market_now_at == null) return null
  if (facts.market_now_source === 'live' && facts.market_now === facts.prices?.market) return null
  const at = facts.market_now_at * 1000
  return facts.market_now_source === 'archive' ? dayDate(utcDay(at)) : absoluteDate(at)
}

/** WHAT A CELL DRAWS WHILE THE READ IS OUT: a dash in the same place, so the block holds its size
 *  from the first paint (D313). */
const BLANK: PriceFacts = { sku: '', name: null, at: null, through: null, prices: { market: '', low: null, low_with_shipping: null, direct_low: null }, market_now: null, market_now_at: null, market_now_source: null, shelf: { on_hand: null, can_be_sent: null, listed_now: null, asking: null }, days: [], facts: {} }

export function PriceFactsBlock({ sku, onSales, onFault }: { readonly sku: string; readonly onSales?: (sold: boolean) => void; readonly onFault?: (sentence: string | null) => void }) {
  const { data: facts, failure, busy, retry } = useRead<PriceFacts>(() => getPriceFacts(sku), sku)
  useEffect(() => {
    if (facts !== null) onSales?.((facts.facts?.sold_30d ?? 0) > 0 || (facts.days ?? []).some((day) => day[1] > 0))
  }, [facts, onSales])

  const failed = failure !== null && failure.code !== 'aborted'
  /* The sentence of a full disk or a damaged store that this block draws, for the notices under it to leave out.
     A layout effect, so no frame draws it twice. */
  const fault = failed ? storeFaultSentence(failure) : null
  useLayoutEffect(() => {
    onFault?.(fault)
  }, [fault, onFault])
  const loading = facts === null && !failed
  /* Nothing read to draw: the dashes of the loading frame stay, under a read that failed too. */
  const blank = facts === null
  const shown = facts ?? BLANK
  const f = shown.facts ?? {}
  const days = shown.days ?? []
  const sold = f.sold_30d ?? 0
  const perSale = f.sales_30d ? (sold / f.sales_30d).toFixed(1) : '—'
  const prices = shown.prices
  /* MARKET IS `market_now`, the figure Sales and the history card draw. The other three prices are the
   * saved reading's own, so a Market that is not that read's carries its own day. */
  const market = shown.market_now ?? prices?.market
  const readAt = shown.at === null || shown.at === undefined ? null : `${relativeDate(shown.at * 1000)}, ${clockTime(shown.at * 1000)}`
  const day = marketDay(shown)
  const when = day !== null
    ? `Market from ${day}. ${prices === null ? 'No other price has been read.' : `Other prices read ${readAt}.`}`
    : readAt === null ? null : `Read ${readAt}`
  const shelf = shown.shelf
  return (
    <div className="pricefacts" aria-busy={loading ? 'true' : undefined}>
      <section className="pricefacts-section" aria-labelledby="pricefacts-now">
        <h3 id="pricefacts-now">Prices Now</h3>
        <p className="pricefacts-when pricefacts-when-dated">{when}</p>
        {!blank && prices === null && market == null ? (
          <p className="pricefacts-none pricefacts-body">No price has been read for this card yet.</p>
        ) : (
          <dl className="pricefacts-grid pricefacts-body">
            <Cell label="Market">{blank ? '—' : cash(market)}</Cell>
            <Cell label="Lowest">{blank ? '—' : cash(prices?.low)}</Cell>
            <Cell label="Lowest with Shipping">{blank ? '—' : cash(prices?.low_with_shipping)}</Cell>
            <Cell label="Direct Low">{blank || prices === null ? '—' : prices.direct_low ? cash(prices.direct_low) : <span className="pricefacts-quiet">not carried</span>}</Cell>
          </dl>
        )}
      </section>

      <section className="pricefacts-section" aria-labelledby="pricefacts-sales">
        <h3 id="pricefacts-sales">Sales, Last 30 Days</h3>
        <p className="pricefacts-when">{shown.through ? `Sales through ${dayDate(shown.through)}` : null}</p>
        {failed ? (
          <div className="pricefacts-sales-body">
            <FailureNotice failure={failure} title="Prices and sales could not be read." onRetry={retry} busy={busy} retryLabel="Try Again" />
          </div>
        ) : !blank && days.length === 0 ? (
          <p className="pricefacts-none pricefacts-sales-body">
            {shown.sales_read ? (
              'No copy sold in the last 30 days.'
            ) : (
              <span>
                No sales history is saved for this card yet.
                {/* A refresh asks only about the waiting list, so a card off it is promised nothing. */}
                {shelf === null ? null : (
                  <>
                    {' '}
                    {/* The press closes the sheet too: with Pricing already under it, the address does not change. */}
                    <a href="#/pricing" onClick={closeSheet}>Refresh now on Pricing</a> reads it.
                  </>
                )}
              </span>
            )}
          </p>
        ) : (
          <div className="pricefacts-sales-body">
            {blank ? <div className="pricefacts-chart-hold" /> : <DayChart days={days} />}
            <dl className="pricefacts-grid">
              <Cell label="Sold">{blank ? '—' : sold}</Cell>
              <Cell label="Per Sale">{blank ? '—' : perSale}</Cell>
              <Cell label="Avg Sale 30d">{blank ? '—' : cash(f.avg_30d)}</Cell>
              <Cell label="Avg Sale 7d">{blank ? '—' : cash(f.avg_7d)}</Cell>
              <Cell label="Sale Range 30d">{blank ? '—' : span(f.low_30d, f.high_30d)}</Cell>
              <Cell label="Sale Range 7d">{blank ? '—' : span(f.low_7d, f.high_7d)}</Cell>
              <Cell label="Best Day">{blank ? '—' : f.best_day ? `${shortDay(f.best_day[0])}, ${f.best_day[1]} sold` : '—'}</Cell>
              <Cell label="Market 30d">{blank ? '—' : percent(f.change_30d)}</Cell>
            </dl>
          </div>
        )}
      </section>

      <section className="pricefacts-section" aria-labelledby="pricefacts-shelf">
        <h3 id="pricefacts-shelf">On Your Shelf</h3>
        {!blank && shelf === null ? (
          <p className="pricefacts-none pricefacts-body">This card is not on the waiting list.</p>
        ) : (
          <dl className="pricefacts-grid pricefacts-body">
            <Cell label="On Hand">{blank ? '—' : (shelf?.on_hand ?? '—')}</Cell>
            <Cell label="Can Be Sent">{blank ? '—' : (shelf?.can_be_sent ?? '—')}</Cell>
            <Cell label="Listed Now">{blank ? '—' : (shelf?.listed_now ?? '—')}</Cell>
            <Cell label="Your Price">{blank ? '—' : cash(shelf?.asking)}</Cell>
          </dl>
        )}
      </section>
    </div>
  )
}
