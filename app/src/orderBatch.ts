/* ONE BATCH OF THE ORDER FETCH (`D193`): every status, the held orders that did not move skipped.
 * Orders loops it until nothing remains. The Send card presses it once, to release a shortfall that
 * waits on the orders (`D273`). */

import { fetchOrders } from './server'
import type { IngestResult, NamesResult, OrderIngestOrder, OrderName, OrdersFetched } from './types'

/**
 * Fetch one batch, store what it read and name the buyers it found unnamed.
 *
 * THE TWO WRITES ARE THE CALLER'S OWN (`storeOrders`, `nameBuyers`), so each screen's re-read
 * after a write covers them where it calls them. `going` is asked after each call: false ends the
 * batch there, and the answer is null.
 */
export async function fetchOrderBatch({
  range,
  storeOrders,
  nameBuyers,
  going = () => true,
}: {
  readonly range?: string
  readonly storeOrders: (orders: readonly OrderIngestOrder[]) => Promise<IngestResult>
  readonly nameBuyers: (names: readonly OrderName[]) => Promise<NamesResult>
  readonly going?: () => boolean
}): Promise<{ found: OrdersFetched; written: IngestResult | null; named: NamesResult | null } | null> {
  const found = await fetchOrders({ all_statuses: true, skip_known: true, ...(range === undefined ? {} : { range }) })
  if (!going()) return null
  const written = found.orders.length === 0 ? null : await storeOrders(found.orders)
  if (!going()) return null
  const named = found.names.length === 0 ? null : await nameBuyers(found.names)
  if (!going()) return null
  return { found, written, named }
}
