/* THE PRICE HISTORY IN A PRICING ROW'S DETAILS: the product page's own chart (`ProductHistory.tsx` `ProductChart`)
   with the owner's sales and the suggestion, read when the details open. It holds its box from the first paint, so
   the details keep their size while the history loads (D313). */

import { useEffect, useMemo, useRef, useState } from 'react'
import { describeFailure, failureTone, getFloatHistory, getOrders, type Failure } from './server'
import type { OrderRow, ProductHistoryPayload, ProductHistoryRange } from './types'
import { Notice } from './kit'
import { ProductChart, fillsFor } from './ProductHistory'

/** The 90-day range when the payload has it, else the first one. */
function pickRange(payload: ProductHistoryPayload): ProductHistoryRange | null {
  return payload.ranges.find((range) => range.range === 'quarter') ?? payload.ranges[0] ?? null
}

type Answer = { readonly sku: string; readonly payload: ProductHistoryPayload | null; readonly failure: Failure | null }

export function PricingRowChart({ sku, suggestion }: { readonly sku: string; readonly suggestion: string }) {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [orders, setOrders] = useState<readonly OrderRow[]>([])
  const ordersAsked = useRef(false)
  useEffect(() => {
    let alive = true
    getFloatHistory(sku)
      .then((payload) => alive && setAnswer({ sku, payload, failure: null }))
      .catch((error) => alive && setAnswer({ sku, payload: null, failure: describeFailure(error) }))
    return () => {
      alive = false
    }
  }, [sku])
  useEffect(() => {
    if (ordersAsked.current) return
    ordersAsked.current = true
    // A failed read leaves the chart without sale marks.
    getOrders()
      .then((payload) => setOrders(payload.orders))
      .catch(() => {
        ordersAsked.current = false
      })
  }, [])
  const fills = useMemo(() => fillsFor(sku, orders), [sku, orders])
  const mine = answer?.sku === sku ? answer : null
  const range = mine?.payload == null ? null : pickRange(mine.payload)
  const suggested = suggestion === '' ? null : Number(suggestion)
  return (
    <div className="pricing-chart" data-state={mine === null ? 'loading' : 'ready'}>
      {mine?.failure ? (
        <Notice tone={failureTone(mine.failure)} code={mine.failure.code}>
          {mine.failure.message}
        </Notice>
      ) : range === null ? (
        mine === null ? null : <p className="pricing-chart-none">No price history has been read for this card yet.</p>
      ) : (
        <ProductChart range={range} fills={fills} w={416} h={120} asking={mine?.payload?.asking_postings} suggestion={suggested} />
      )}
    </div>
  )
}
