import { useSyncExternalStore } from 'react'

import { rememberSavedOrders, storedSavedOrders } from './deviceMemory'
import { onServerBoot } from './server'
import { holdUnsavedWork } from './useLeaveWarning'
import type { OrdersPayload, PullTarget, ShippingBatch, ShippingLane, ShippingRow } from './types'

/* THE HUB'S MEMORY ACROSS A STAGE SWITCH.
 *
 * `#/orders` and `#/shipping` are two screens over one state, and the shell keys its view on the
 * hash, so moving between them unmounts and remounts the hub. Everything a person would be
 * annoyed to lose on that move lives here rather than in component state: the ledger's last
 * answer, an unsent paste, and above all the export the capture server is holding — which
 * the server cannot list back, so a client that forgot it would have no way to find it again.
 *
 * All of it lives as long as the tab does, which is the same lifetime as the batch it remembers,
 * save one record: `savedOrders`, which `deviceMemory.ts` keeps because a saved file outlasts the
 * tab (D27). */

export type Stage = 'pull' | 'ship'

/** The lanes, in the order the columns draw them and `pipeline/shipping.py:LANES` declares
 *  them: envelope first because most orders land there, unjudged last because it is the pile
 *  that needs a person. */
export const SHIP_LANES: readonly ShippingLane[] = ['envelope', 'parcel', 'unjudged']

/** What the messages about one copy's sale and its reversal are filed under, so the newer words take the older ones'
 *  place (`toastOnce`). */
export const saleAbout = (cid: string): string => `sale/${cid}`

/** One recorded pull: the copy it took, and the words its toast and its undo say. */
export type PullNote = {
  readonly target: PullTarget
  readonly place: string
  readonly name: string
  /** The id of this pull's receipt toast, so a newer pull can take its Undo away. */
  readonly receipt?: number
}

export type HubState = {
  readonly payload: OrdersPayload | null
  /** Whether the "add orders" well is open. `null` until the first read answers, which is what
   *  stops the well flashing open before the ledger has said whether it is empty. */
  readonly arriving: boolean | null
  readonly paste: string
  readonly batch: ShippingBatch | null
  /** When the server will drop `batch`, in this device's milliseconds. */
  readonly heldUntil: number | null
  /** Why the server no longer holds `batch`, or null while it does. The rows stay on screen. */
  readonly lost: 'expired' | 'gone' | null
  /** Every order that any file saved from here holds. It outlives `batch` and the tab, because a saved copy does. */
  readonly savedOrders: ReadonlySet<string>
  readonly lanes: ReadonlySet<ShippingLane>
  /** A notice over the Ship stage's drop zone. */
  readonly gone: string | null
  /** A write in flight from OUTSIDE any mounted hub — an undo pressed on a toast — so every Pull
   *  stays disabled while it runs, in whichever hub is mounted by the time it answers. */
  readonly busy: string | null
  /** THE PULLS THIS SCREEN MADE THAT STILL STAND, OLDEST FIRST — `docs/specs/undo.md` §3's fast path,
   *  `U`, reached from `OrdersHub` regardless of which stage or order is on screen. The last entry is
   *  the newest; undoing it hands the rank to the one before. It lives here rather than in a
   *  component because the pull's own toast outlives the row it was pressed from. A pull enters when
   *  its write is recorded and leaves when it is undone, by any route. NO CLOCK (UN-5,
   *  `docs/specs/undo.md` §11.1): rank replaces it. */
  readonly pulls: readonly PullNote[]
  /** WALK MODE'S ONE LINE (the owner's ruling, 2026-09-24): who is walked, how many cards to
   *  pick, what is next. The Orders screen writes it and the page header draws it. Null when
   *  nothing is walked. */
  readonly walkLine: readonly string[] | null
  /** The buyer list as a sheet, opened from the walk line or the chip. */
  readonly buyersOpen: boolean
}

let state: HubState = {
  payload: null,
  arriving: null,
  paste: '',
  batch: null,
  heldUntil: null,
  lost: null,
  savedOrders: storedSavedOrders(),
  lanes: new Set(SHIP_LANES),
  gone: null,
  busy: null,
  pulls: [],
  walkLine: null,
  buyersOpen: false,
}

const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function hubState(): HubState {
  return state
}

/* THE HELD EXPORT AND ITS END. The server holds an export in memory for a limited time, so the
 * clock for it lives here, where it runs whichever screen is mounted. When the time runs out, or
 * the server says the file is gone, the rows stay on screen and every press that needs the file
 * leaves. Nothing moves, because the person did not ask for anything (D313). */
let expiry: ReturnType<typeof setTimeout> | undefined

/** A new answer starts the export's clock over, and taking it off the stage stops it. The demo
 *  replays a recording that no server holds, so it never runs out. */
function holding(batch: ShippingBatch | null): Pick<HubState, 'heldUntil' | 'lost'> {
  clearTimeout(expiry)
  if (batch === null || __BN_DEMO__) return { heldUntil: null, lost: null }
  const left = batch.expires_in * 1000
  expiry = setTimeout(() => loseBatch('expired'), left)
  return { heldUntil: Date.now() + left, lost: null }
}

/* A paste and a read export outlive the screen that took them, so their hold on the page does too. An export that
 * the server dropped, or that has no order, leaves a reload nothing to lose. */
let releaseHub: (() => void) | null = null

function holdHub(): void {
  const waits = state.paste.trim() !== '' || (state.batch !== null && state.lost === null && state.batch.shipments > 0)
  if (waits && releaseHub === null) releaseHub = holdUnsavedWork()
  if (!waits && releaseHub !== null) {
    releaseHub()
    releaseHub = null
  }
}

export function setHub(patch: Partial<HubState> | ((current: HubState) => Partial<HubState>)): void {
  const next = typeof patch === 'function' ? patch(state) : patch
  state = { ...state, ...next, ...(next.batch === undefined ? {} : holding(next.batch)) }
  holdHub()
  for (const listener of listeners) listener()
}

export function useHub(): HubState {
  return useSyncExternalStore(subscribe, hubState, hubState)
}

/** The server no longer holds the export. The first reason given stands. */
export function loseBatch(why: 'expired' | 'gone'): void {
  if (state.batch === null || state.lost !== null) return
  clearTimeout(expiry)
  setHub({ lost: why })
}

/** Adds the orders of `rows` that the file just saved holds. None is ever taken off for a newer
 *  file leaving it out: the older copy is still on disk, and may already be in Pirate Ship. The
 *  file's text is not kept. */
export function noteSavedFile(rows: readonly ShippingRow[], file: string): void {
  /* `pipeline/pirateship.py` `render` quotes every field, so an order in the file is one whole quoted cell. */
  const held = rows.filter((row) => row.lane === 'parcel' && file.includes(`"${row.order}"`)).map((row) => row.order)
  rememberSavedOrders(held)
  setHub((was) => ({ savedOrders: new Set([...was.savedOrders, ...held]) }))
}

/* A sleeping device delays timers, so the deadline is read again when the page is seen. */
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (state.heldUntil !== null && Date.now() >= state.heldUntil) loseBatch('expired')
  })
}

/* A RESTART (D73) takes the export with it. `onServerBoot` fires ONCE, at the request that first
 * sees the new boot id, and that request can come from any screen, so the listener lives here and
 * outlives every stage. */
onServerBoot(() => {
  loseBatch('gone')
})
