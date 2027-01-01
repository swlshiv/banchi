import { useSyncExternalStore } from 'react'

import { holdUnload, holdUnsavedWork } from './useLeaveWarning'

/* THE PRICES TYPED ON LIVE LISTINGS THAT HAVE NOT GONE TO TCGPLAYER (D273, D27).
 *
 * The visit that D273 names is the life of the tab, not of the screen. A move to another screen unmounts Pricing,
 * so what was typed there lives here, and `sessionStorage` carries it over a reload of the same tab. A new tab
 * starts with none, so a price from an earlier visit rides no send.
 *
 * A typed price stays until a published send carried it, the person takes it back, its listing leaves the list,
 * or TCGplayer shows that figure. One that TCGplayer's price moved under stays too, and does not ride by itself. */

export type TypedPrice = {
  readonly price: string
  /** The live price the row showed when the price was typed. */
  readonly was: string | null
  /** When it was typed, in this device's milliseconds. */
  readonly at: number
  /** No loaded batch holds the card, so this tab alone has the price. */
  readonly loose: boolean
  /** A later live price that the person has answered for: they agreed to send over it, or their own send put it there. */
  readonly agreed?: string
  /** A tick was pressed over this price, so the suggestion goes in its place for as long as that tick stands. */
  readonly ticked?: boolean
  /** He typed it in the price box, so its Send box reads ticked. A price a release put back is not. */
  readonly hand?: boolean
  /** Typed while no loaded batch held the card, so the store was not given it yet. `over` is the price the store held
   *  then. */
  readonly owed?: { readonly over: string | null }
}

export type TypedPrices = Readonly<Record<string, TypedPrice>>

type Held = {
  readonly typed: TypedPrices
  /** What each mass clear took, by the clear's id, so its way back puts them back as typed. */
  readonly cleared: Readonly<Record<string, TypedPrices>>
}

const KEY = 'banchi.session.typedPrices'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isTypedPrice = (value: unknown): value is TypedPrice =>
  isRecord(value) &&
  typeof value.price === 'string' &&
  (value.was === null || typeof value.was === 'string') &&
  typeof value.at === 'number' &&
  typeof value.loose === 'boolean' &&
  (value.owed === undefined || isRecord(value.owed))

const typedIn = (value: unknown): TypedPrices =>
  Object.fromEntries(Object.entries(isRecord(value) ? value : {}).filter((entry): entry is [string, TypedPrice] => isTypedPrice(entry[1])))

/* A browser with storage disabled throws on the access. What is typed then lasts as long as the page. */
function read(): Held {
  let kept: unknown = null
  try {
    const raw = window.sessionStorage.getItem(KEY)
    kept = raw === null ? null : (JSON.parse(raw) as unknown)
  } catch {
    kept = null
  }
  const record = isRecord(kept) ? kept : {}
  const cleared = isRecord(record.cleared) ? record.cleared : {}
  return { typed: typedIn(record.typed), cleared: Object.fromEntries(Object.entries(cleared).map(([id, took]) => [id, typedIn(took)])) }
}

let held = read()
/* Whether the tab's storage holds `held`, so that a reload keeps it. */
let stored = true

const listeners = new Set<() => void>()

/* THE PAGE IS HELD WHILE A PRICE THAT NOTHING ELSE HAS IS TYPED, on every screen. A reload keeps what the storage
 * holds, so only a close of the tab loses it (`holdUnload`). */
let release: (() => void) | null = null
let releaseKeepsReload = false

function hold(): void {
  const waits = Object.values(held.typed).some((one) => one.loose)
  if (release !== null && (!waits || releaseKeepsReload !== stored)) {
    release()
    release = null
  }
  if (waits && release === null) {
    release = stored ? holdUnload(true) : holdUnsavedWork()
    releaseKeepsReload = stored
  }
}
hold()

function put(next: Held): void {
  held = next
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(held))
    stored = true
  } catch {
    stored = false
  }
  hold()
  for (const listener of listeners) listener()
}

const putPrices = (typed: TypedPrices): void => put({ ...held, typed })

const without = (typed: TypedPrices, skus: readonly string[]): TypedPrices =>
  Object.fromEntries(Object.entries(typed).filter(([sku]) => !skus.includes(sku)))

/** The typed prices as they stand this moment, ahead of the next render. */
export function typedNow(): TypedPrices {
  return held.typed
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useTypedPrices(): TypedPrices {
  return useSyncExternalStore(subscribe, typedNow, typedNow)
}

export function typePrice(sku: string, price: string, was: string | null, loose: boolean, over: string | null = null, hand = false): void {
  putPrices({ ...held.typed, [sku]: { price, was, loose, at: Date.now(), ...(loose ? { owed: { over } } : {}), ...(hand ? { hand } : {}) } })
}

/** The store holds this typed price now. */
export function savedTyped(sku: string): void {
  const one = held.typed[sku]
  if (one?.owed === undefined) return
  const { owed: _given, ...rest } = one
  putPrices({ ...held.typed, [sku]: rest })
}

/** Puts back what an Undo held for a card: the price typed before, or none. */
export function putTyped(sku: string, before: TypedPrice | undefined): void {
  if (before !== undefined) putPrices({ ...held.typed, [sku]: before })
  else dropTyped([sku])
}

export function dropTyped(skus: readonly string[]): void {
  if (skus.some((sku) => held.typed[sku] !== undefined)) putPrices(without(held.typed, skus))
}

/** A tick pressed over a typed price stays with it over a move and a reload. The server says whether the tick still
 *  stands, so an untick needs no word here. */
export function tickTyped(sku: string): void {
  const one = held.typed[sku]
  if (one !== undefined && one.ticked !== true) putPrices({ ...held.typed, [sku]: { ...one, ticked: true } })
}

/** The person was shown the live price and pressed to send their own over it. */
export function agreeTyped(sku: string, live: string | null): void {
  const one = held.typed[sku]
  if (one !== undefined && live !== null) putPrices({ ...held.typed, [sku]: { ...one, agreed: live } })
}

/** A mass clear takes these cards' typed prices, and `restoreTyped` puts them back by the clear's id. */
export function clearTyped(clear: string, skus: readonly string[]): void {
  const took = Object.fromEntries(Object.entries(held.typed).filter(([sku]) => skus.includes(sku)))
  put({ typed: without(held.typed, skus), cleared: { ...held.cleared, [clear]: took } })
}

export function restoreTyped(clear: string, restored: readonly string[]): void {
  const took = held.cleared[clear]
  if (took === undefined) return
  const back = Object.fromEntries(Object.entries(took).filter(([sku]) => restored.includes(sku)))
  put({ typed: { ...held.typed, ...back }, cleared: { ...held.cleared, [clear]: without(took, restored) } })
}

const figure = (money: string | null | undefined): number | null => (money === null || money === undefined ? null : Number(money))

/** Whether TCGplayer shows a price the person has not answered for. Such a typed price is drawn and never sent. */
export function movedUnder(one: TypedPrice, asking: string | null): boolean {
  const now = figure(asking)
  return now !== figure(one.was) && (one.agreed === undefined || now !== figure(one.agreed))
}

/* When the newest press read the screen. */
let pressedAt = 0

export function sendBegan(): void {
  pressedAt = Date.now()
}

/** A published send took these prices to TCGplayer: each card it carried is no longer typed. A price typed again
 *  while the send was out stays, and the figure that send put there is no move under it. */
export function spendTyped(went: readonly { readonly sku: string; readonly price: string }[]): void {
  const typed: Record<string, TypedPrice> = { ...held.typed }
  for (const { sku, price } of went) {
    const one = typed[sku]
    if (one === undefined) continue
    if (one.at > pressedAt && figure(one.price) !== figure(price)) typed[sku] = { ...one, agreed: price }
    else delete typed[sku]
  }
  const skus = went.map((one) => one.sku)
  put({ typed, cleared: Object.fromEntries(Object.entries(held.cleared).map(([id, took]) => [id, without(took, skus)])) })
}

/** Holds the typed prices to a fresh read of the list: `live` is every live listing, `backed` the cards a loaded
 *  batch holds. A card with no live listing has left, and a price TCGplayer came to show has gone there. */
export function settleTyped(live: readonly { readonly sku: string; readonly asking: string | null }[], backed: ReadonlySet<string>): void {
  const asks = new Map(live.map((one) => [one.sku, one.asking]))
  const typed: Record<string, TypedPrice> = {}
  let changed = false
  for (const [sku, one] of Object.entries(held.typed)) {
    const asking = asks.get(sku)
    if (asking === undefined || (movedUnder(one, asking) && figure(asking) === figure(one.price))) {
      changed = true
      continue
    }
    const loose = !backed.has(sku)
    typed[sku] = loose === one.loose ? one : { ...one, loose }
    changed ||= loose !== one.loose
  }
  if (changed) putPrices(typed)
}
