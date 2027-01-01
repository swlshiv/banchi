import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import {
  Button,
  EmptyFrame,
  EmptyState,
  FilterBar,
  HideToggle,
  Icon,
  IconButton,
  Loading,
  matchQuery,
  didYouMean,
  Notice,
  NoticePress,
  Page,
  patchViewQuery,
  Pill,
  Sheet,
  SettingsCensus,
  SettingsEditor,
  SettingsFigures,
  SettingsGroup,
  SettingsOp,
  SettingsTrouble,
  ShipTo,
  SkeletonText,
  Stat,
  useFacetParams,
  useHeld,
  useSortParam,
  useUndoHotkey,
  useScreenKeys,
  useViewFlag,
  useViewQuery,
  useViewParam,
  type FilterFacet,
  type IconName,
  type PillTone,
  type SortOption,
  type SortValue,
} from './kit'
import { absoluteDate, localDay, relativeDate, stampDay, toDate } from './dates'
import { count as countOf } from './kit/dataRules'
import { clearToastAction, toast, ToastLine, toastOnce } from './kit/toast'
import { boxTitle } from './kit/data'
import { CardPane, CardRead, gameWord, photoSrc, type HeroFigures, type Row } from './CardHero'
import { CardLocations, layoutsOf } from './CardLocations'
import { Dialog as Overlay, Popover } from './kit/overlay'
import { readPaste, refusalByOrder, foldedOrderKey, DEFAULT_ORDER_SOURCE } from './orderPaste'
import { fetchOrderBatch } from './orderBatch'
import { ORDER_FILL_RECEIPT, orderReasonLabel, orderReasonRemedy } from './orderReasons'
import { rememberHideSold, rememberOrderFilter, storedHideSold, storedOrderFilter, type OrderFetchFilter } from './deviceMemory'
import { afterWrite, rereadNow, useRereadOnWrite } from './afterWrite'
import { hubState, saleAbout, setHub, useHub, type PullNote, type Stage } from './OrdersHubStore'
import { PositionLabel } from './PositionLabel'
import { RailFrame } from './RailFrame'
import { sayPlace, placeSaid, placeWithoutCardOf, saysNoSpot, PLACE_UNKNOWN } from './position'
import { isCanceled } from './revenueMath'
import { buyerKeyOf, groupBuyers, groupFacetCopies, groupForOrderKey, heldBackCopiesOf, isSharedOrderNumber, copiesOwedOf, openCopiesOwed, soldCopiesOf, hasCopiesToShip, unshippingLines, statusOrdersOf, isShippedOnly, walksOnlyGoneOut, isShipped, isGoneAtFeed, openAllGone, hasGoneOut, lineReason, isShortReason, shipToOf, FLAGGED_FACET, NONE_LEFT_FACET, UNFILLABLE_FACETS, statusOf, isStoodDown, worstStatus, ownsAWalkableBody, walkableOf, copiesBySku, totalCopies, withShorts, liveLinesOf, openOrdersWanting, STATUS_RANK, type BuyerGroup, type CopyCounts, type Status } from './orderBuyers'
import {
  applyTake,
  buyerLabel,
  drawerCountsFromPlan,
  groupCardsOwed,
  groupHasUnseenLine,
  groupOrderValue,
  orderBuyerLabel,
  passesHideUnknown,
  sortGroups,
  statusVocabulary,
  takeOrder,
  type GroupTake,
  type OrderSortInputs,
  type OrderSortKey,
} from './orderView'
import {
  closeLines,
  closeOrders,
  declareLineKind,
  describeFailure,
  fetchOrderPicks,
  fetchOrders,
  fillLine,
  getBoxes,
  getInventoryCopies,
  getOrders,
  ingestOrders,
  nameOrders,
  ORDER_FETCH_CAP,
  previewOrders,
  pullCopy,
  reconcileBacklog,
  reopenLines,
  undoFill,
  undoPull,
  walkPlan,
  failureTone,
  ALREADY_SOLD,
  isFinalUndoRefusal,
  COPY_ALREADY_PULLED,
  SALE_BUILT_ON,
  SALE_CHANGED,
  saleChangedSaid,
  gotNoAnswer,
  failureGotNoAnswer,
  noAnswerFailure,
  noAnswerToast,
  unconfirmedButtonSays,
  unconfirmedStillThere,
  unconfirmedListRead,
  unconfirmedListUndo,
  unconfirmedPressUndo,
  unconfirmedSale,
  unconfirmedSaleUndo,
  unconfirmedStandDown,
  unconfirmedWrite,
  cardAim,
  saleStillHere,
  stillHereOrderNote,
  needsSignIn,
} from './server'
import type { Failure, Unconfirmed } from './server'
import { ShipStage } from './OrdersShipStage'
import { useLeaveWarning } from './useLeaveWarning'
import { SignInNotice, SignInRow, useSignIn, type SignIn } from './SignIn'
import { HoldWalkHeight, MissingCards, missingCards, useLatePictures, TITLE_CONDITION } from './OrdersMissing'
import { aheadOfRead, goneFromStop, saleUntold, walkOwedOf, nextRowOf, usePickedFold, pickFigureOf, reachablePickPeak, shortSharesOf, useWalkShorts, NO_PICK_PEAK, type PickPeak, RowAction, WalkStrip, takeBuyersOwed, useOrderWalk, useWalkKeys, WALK_SHEET, inWalkLine, newestWalkSale, rereadWalk, PickNav, WalkReadFailed, undoWalkRecorded, undoWalkSale, walkReversalHeld, WalkList, type OrderWalk, type WalkPullFn, type WalkRow, type WalkUndoFn } from './OrdersWalkPane'
import type {
  BoxRecord,
  ClosedLine,
  IngestResult,
  Inventory,
  InventoryCard,
  OrderCloseReason,
  OrderCloseResult,
  OrderFillReason,
  OrderLineProgress,
  OrderLineReason,
  OrderLineWire,
  OrderPicksPayload,
  OrderRow,
  OrdersFetched,
  OrdersPayload,
  OrdersPreview,
  PickRow,
  Place,
  PullTarget,
  ResolvedLine,
  ResolvedOrder,
  SectionDetail,
  ShippingLane,
  WalkPlan,
  UnreadOrder,
} from './types'
import './Orders.css'

/* THE ORDERS HUB: two screens, two sidebar rows, one shared state (D69,
 * D274).
 *
 *   ORDERS   the buyers, the walk through the boxes for the buyers walked, and the card to pick,
 *            with every copy of it and Mark sold. One press per copy, aimed by `cid`.
 *   SHIPPING TCGplayer's Export Shipping file sorted into three lanes, and the Pirate Ship import.
 *
 * `#/orders` and `#/shipping` each draw the kit `Page`. No tab strip joins them. What each knows
 * of the other is a client-side join by order number, and nothing is written across the seam.
 *
 * ONE READ ANSWERS BOTH HALVES OF THE LEDGER. `GET /orders` computes the order list and the
 * resolution out of ONE store snapshot, and this screen makes exactly one call for the pair.
 *
 * THE PULL IS ONE CARD AND ONE PRESS, AIMED BY `cid`. A mid-box delete, a capture undo or a
 * reused box number all change which physical card sits at a slot (D10, D58), and the server
 * refuses `card_changed` rather than selling whatever is there now — so the button sends the id
 * the row was DRAWN from, never a re-read of the position.
 *
 * THE RECEIPT READS `places[0]`, NEVER `sales[0].card.place.label`. The places come back AS THEY
 * WERE BEFORE THE WRITE; by the time the answer is composed the card has departed and its own
 * label reads `Box 3 · departed`. The receipt is a toast because a successful pull unmounts the
 * row it was pressed on: the undo has to outlive the list.
 *
 * IT SPENDS NOTHING AND KEEPS NOTHING IN THE BROWSER'S STORAGE. The fetch is a free read of the
 * account's own order host; the paste and the selection live in the hub store while the tab is
 * open. */

/** How long a receipt's undo stays — `Inventory.tsx`'s number and `Fulfillment.tsx`'s. */
export const UNDO_WINDOW_MS = 20_000

/** No box registry read yet — `Inventory.tsx`'s own `NO_LAYOUTS`, restated: the walk's own
 *  card pane is honest with no `sections` at all (`PositionBar` draws without a layout), so
 *  this is a quiet start, never a stand-in for a real answer. */
const NO_SECTIONS: ReadonlyMap<number, readonly SectionDetail[]> = new Map()

/* ---- what the fetch checked, took, and left ------------------------------------------- */

/* THE WINDOW HOLDS MORE THAN ONE CALL RETURNS, and until this receipt existed the remainder was
 * silent: the screen reported what it INGESTED, so 370 matching orders behind a cap of 100 read
 * as "100 orders" and a second press was a guess. The receipt is two parts — what was checked,
 * and what this press took out of it — and the control to take the next batch is drawn only
 * while the wire says something is left.
 *
 * IT IS A RECEIPT, NOT A WARNING. Nothing here went wrong; a cap is how the transport works.
 *
 * IT IS DRAWN IN PLACE RATHER THAN TOASTED, which is the one departure from "receipts are
 * toasts": this one carries the control that finishes the errand, and a receipt that expires
 * would put the remainder back in the dark it was built to leave.
 *
 * THE COUNTS ARE NOT ON THIS BRANCH'S WIRE. The merge brings them on `OrdersFetched` beside
 * `orders`: `matched` (the window), `skipped_known` (already in the ledger), `detailed` (what
 * this call detailed) and `remaining` (what its cap left). Each is read defensively below, and
 * a figure that is absent leaves its clause out rather than drawing a zero. */
type FetchCounts = {
  readonly matched?: number
  readonly skipped_known?: number
  readonly detailed?: number
  readonly remaining?: number
}

/** A count off the wire, or null where the wire does not carry one. Never a zero stood in for
 *  an absence: a drawn `0 remaining` is a claim, and this branch cannot make it. */
function wireCount(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : null
}

/** THIS DEVICE'S PREVIOUS CHECK, and nothing else, ever.
 *
 *  It is a per-device convenience — "how many are new since I last looked" is a question about
 *  this browser's own habit, not about the store — so `localStorage` is its right home and the
 *  ledger is not. No order, no SKU, no card: a timestamp and the size of the window as it was.
 *  Every read and write is guarded; a browser that refuses storage loses the "new since" clause
 *  and nothing else. */
const LAST_CHECK_KEY = 'banchi.orders.last-check'

/** `statuses` IS THE QUESTION THAT WAS ASKED, not the list that was sent. Null is "every
 *  status the window holds", which is what an operator who has never opened the picker is
 *  asking; the strings a window actually returns drift, and a comparison suppressed by that
 *  drift would be suppressed on most presses. What has to match for "new since" to mean
 *  anything is the SCOPE — 128 completed orders against 128 of everything is not a delta. */
type LastCheck = {
  readonly at: number
  readonly matched: number | null
  readonly statuses: readonly string[] | null
  /** The window asked for: absent is the ordinary one, so two different windows never compare. */
  readonly range?: string | undefined
}

/** Whether two remembered scopes are the same question. Order-insensitive; null is its own
 *  value and never equal to a list, because "everything this window holds" is a different
 *  question from a list that happens to name everything today. */
function sameScope(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b
  if (a.length !== b.length) return false
  const held = new Set(a)
  return b.every((one) => held.has(one))
}

function readLastCheck(): LastCheck | null {
  try {
    /* eslint-disable-next-line no-restricted-syntax -- the owner's ruling of 2026-09-03: the
       "new since" comparison is a per-device convenience and belongs here. It is NOT inventory —
       no card, no position, no order — so the ban this rule enforces (D13/D27: one truth about a
       card, on the Mac) is not the thing being done. */
    const raw = window.localStorage.getItem(LAST_CHECK_KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const at = (parsed as { at?: unknown }).at
    if (typeof at !== 'number' || !Number.isFinite(at)) return null
    const matched = (parsed as { matched?: unknown }).matched
    const scope = (parsed as { statuses?: unknown }).statuses
    const range = (parsed as { range?: unknown }).range
    return {
      at,
      matched: typeof matched === 'number' && Number.isFinite(matched) ? matched : null,
      /* A check written before D91 carries no scope. Absent reads as null — "everything" —
         which is exactly what that press asked for, so an upgrade does not invent a mismatch. */
      statuses: Array.isArray(scope) ? scope.filter((one): one is string => typeof one === 'string') : null,
      ...(typeof range === 'string' ? { range } : {}),
    }
  } catch {
    /* Private mode, a blocked origin, a half-written value: no previous check, which the receipt
       draws as the first one on this device. */
    return null
  }
}

/** Remembers a press as this device's last check only when it read an order, or left none to read. A press that
 *  read nothing of what it saw is not one: the next would say "nothing new since" about orders never read. */
function writeLastCheck(next: LastCheck, took: { readonly read: number; readonly remaining: number | null; readonly unread: number }): void {
  if (took.read === 0 && ((took.remaining ?? 0) > 0 || took.unread > 0)) return
  try {
    /* eslint-disable-next-line no-restricted-syntax -- see `readLastCheck`. */
    window.localStorage.setItem(LAST_CHECK_KEY, JSON.stringify(next))
  } catch {
    /* Quota or a blocked origin. The receipt this press drew is already right; only the NEXT
       one loses its comparison. */
  }
}

/** What one press of the fetch learned. `previous` is the check this device made before it. */
type FetchReceiptData = {
  readonly at: number
  readonly previous: LastCheck | null
  /** EVERY order the window held, filter or no filter — the preview's own `total`. It is the
   *  denominator the filtered figure is honest against: before D91 there was only one number
   *  here and it was drawn as "in the window", which a filtered press would have made a lie. */
  readonly windowTotal: number | null
  /** How many of those the statuses this press asked for matched — the wire's own `matched`. */
  readonly matched: number | null
  /** The statuses this press asked for, or null where it asked for everything the window held.
   *  Drawn, so a press that came back thin says whether that was the window or the filter. */
  readonly asked: readonly string[] | null
  /** Statuses this device remembers ticking that THIS window returned none of. Never dropped
   *  silently: the operator ticked them once, and a window holding none of one is a fact about
   *  the window worth seeing. */
  readonly absent: readonly string[]
  /** How many of those are new since this device's previous check. */
  readonly newSince: number | null
  /** How many this call detailed, how many it skipped as already known, what its cap left. */
  readonly detailed: number | null
  readonly skippedKnown: number | null
  readonly remaining: number | null
  /** How many orders came back on the wire, and what the ledger did with them. */
  readonly fetched: number
  readonly ingest: IngestResult | null
  /** How many looped calls this press made — the all-statuses, skip-known backfill
   *  (`D193`) can take several while `remaining > 0`. `null` for the
   *  narrowed (statuses-picked) path, which has always been one call. */
  readonly batches: number | null
  /** How many buyer names `/orders/names` actually wrote — never sent on the narrowed path. */
  readonly named: number | null
  /** Seconds until the next batch fires on its own, or `null` when nothing is queued — drawn as
   *  "continuing in Ns" so a loop that paces itself does not read as done between batches. */
  readonly continuingInS: number | null
  /** The orders this press could not read or store, named with why. */
  readonly unread: readonly UnreadOrder[]
  /** The window this press asked for, so the next batch asks for the same one. */
  readonly range: string | undefined
  /** Whether this press read held orders again, so one it did not reach is said to be not read. */
  readonly rereads: boolean
}

/** When something happened, in the one relative format (`dates.ts`). */
function whenWord(at: number, now: number): string {
  return relativeDate(at, new Date(now))
}

/** One figure in a receipt line: the number, then the words for it. */
function Fig({ n, of }: { readonly n: number; readonly of: string }) {
  return (
    <span className="orders-receipt-clause">
      <b className="orders-receipt-fig">{n.toLocaleString()}</b> {of}
    </span>
  )
}

/** `held` for an order the server was never sent, read off the ledger on screen by its folded key.
 *  Unset where no ledger is read. */
function heldAsOnScreen(orders: readonly UnreadOrder[], ledger: readonly OrderRow[] | undefined): readonly UnreadOrder[] {
  if (ledger === undefined) return orders
  const known = new Set(ledger.map(foldedOrderKey))
  return orders.map((one) => (one.held === undefined ? { ...one, held: known.has(foldedOrderKey(one)) } : one))
}

/** A paste refused for a colon in an order source. The server's words are about the store's key, so
 *  they go behind "What the server said". */
function colonSourceRefusal(trouble: Failure): Failure {
  return { ...trouble, message: 'An order source cannot contain a colon. Remove it, then read the paste again.', detail: trouble.message }
}

/** How many orders the box of unread ones names before the rest wait behind a press. */
const UNREAD_NAMED = 3

/** Each order a fetch or a paste could not take, by number, with why. One the store already holds
 *  is still there as it was, so it was not updated. An order with no number is named by `reason`.
 *  `queued`: the app is fetching again itself, so no remedy asks him to. The send card lists the
 *  orders its own fetch could not read with it too. */
export function UnreadOrders({ orders, queued }: { readonly orders: readonly UnreadOrder[]; readonly queued?: boolean }) {
  const [all, setAll] = useState(false)
  if (orders.length === 0) return null
  /* An early end names every moved order it never asked, so past the first few they are counted on one
     press, and the box does not push what follows it off the screen. A fold of one would save no room. */
  const folded = orders.length - UNREAD_NAMED
  const shown = all || folded < 2 ? orders : orders.slice(0, UNREAD_NAMED)
  return (
    <div className="orders-paste-dropped orders-unread">
      <Icon name="alert" size={14} />
      {/* The count alone is announced: a status region is read again whole when it changes, so the rows and their
          press stay outside one. */}
      <p className="bn-sr" role="status">
        {countOf(orders.length, 'order')} left out. Each is listed with why.
      </p>
      <ul>
        {shown.map((one, at) => (
          <li key={`${one.number} ${at}`}>
            {one.number === '' ? null : (
              <>
                Order <span className="bn-mono">{one.number}</span>{' '}
                {one.held === undefined ? 'was left out' : one.held ? 'was not updated' : 'was not stored'}.{' '}
              </>
            )}
            {one.reason}
            {queued === true || one.remedy === undefined ? null : ` ${one.remedy}`}
          </li>
        ))}
        {folded < 2 ? null : (
          <li>
            <Button size="sm" aria-expanded={all} onClick={() => setAll((open) => !open)}>
              {all ? 'Show Fewer' : `Show ${countOf(folded, 'More Order')}`}
            </Button>
          </li>
        )}
      </ul>
    </div>
  )
}

/** The two-part receipt: what the window held, and what this press took out of it. */
function FetchReceipt({
  receipt,
  busy,
  onFetchMore,
  onStop,
}: {
  readonly receipt: FetchReceiptData
  readonly busy: boolean
  readonly onFetchMore: () => void
  /** Cancels a looped all-statuses backfill between batches — `null` where nothing is looping,
   *  which draws no Stop control at all. */
  readonly onStop?: () => void
}) {
  const now = Date.now()

  /* PART ONE — what was checked. The window figure comes off the wire; the comparison comes off
     this device's own previous check, and says so plainly when there has not been one. */
  const checked: ReactNode[] = []
  if (receipt.windowTotal !== null) checked.push(<Fig key="window" n={receipt.windowTotal} of="in the window" />)
  /* THE FILTERED FIGURE IS A SECOND CLAUSE AND NEVER A REPLACEMENT. "40 in the window" alone,
     off a window of 370, is the number a filter makes wrong; the two side by side are what say
     the filter did something. Where nothing is filtered the second clause would restate the
     first, so it is not drawn. */
  if (receipt.asked !== null && receipt.matched !== null) {
    checked.push(<Fig key="matched" n={receipt.matched} of="matched your statuses" />)
  }
  if (receipt.newSince !== null && receipt.previous !== null) {
    checked.push(
      <span className="orders-receipt-clause" key="new">
        {receipt.newSince === 0 ? (
          'nothing new'
        ) : (
          <>
            <b className="orders-receipt-fig">{receipt.newSince.toLocaleString()}</b> new
          </>
        )}{' '}
        since {whenWord(receipt.previous.at, now)}
      </span>,
    )
  } else if (receipt.previous !== null) {
    checked.push(
      <span className="orders-receipt-clause" key="last">
        last checked {whenWord(receipt.previous.at, now)}
        {/* A comparison this press cannot honestly make says so, rather than going quiet. The
            two figures are counts of different questions and subtracting them is nonsense. */}
        {receipt.previous.range !== receipt.range
          ? ' (different date range)'
          : sameScope(receipt.previous.statuses, receipt.asked)
            ? null
            : ' (different statuses)'}
      </span>,
    )
  } else {
    checked.push(
      <span className="orders-receipt-clause" key="first">
        the first check on this device
      </span>,
    )
  }

  /* PART TWO — what this press took, and what it left. */
  const took: ReactNode[] = []
  /* `detailed` is drawn only where it happened: "0 detailed" under "Nothing new to fetch" is
     the same sentence twice. */
  if (receipt.detailed !== null && receipt.detailed > 0) {
    took.push(<Fig key="detailed" n={receipt.detailed} of="detailed" />)
  }
  if (receipt.skippedKnown !== null && receipt.skippedKnown > 0) {
    took.push(<Fig key="known" n={receipt.skippedKnown} of={receipt.rereads ? 'already held, not read again' : 'already known'} />)
  }
  if (receipt.ingest !== null) {
    took.push(
      receipt.ingest.wrote_nothing ? (
        <span className="orders-receipt-clause" key="wrote">
          nothing new to write
        </span>
      ) : (
        <Fig key="wrote" n={receipt.ingest.added + receipt.ingest.changed} of="written to the ledger" />
      ),
    )
  }
  if (receipt.named !== null && receipt.named > 0) {
    took.push(<Fig key="named" n={receipt.named} of={receipt.named === 1 ? 'buyer named' : 'buyers named'} />)
  }
  if (receipt.batches !== null && receipt.batches > 1) {
    took.push(<Fig key="batches" n={receipt.batches} of="batches" />)
  }
  if (receipt.remaining !== null && receipt.remaining > 0) {
    took.push(<Fig key="remaining" n={receipt.remaining} of="remaining" />)
  }

  /* THE NEXT BATCH IS THE SAME ONE PRESS. A narrowed press is one call, so with more left than one call takes the
     button names that figure. Otherwise the size named is what this call managed, capped by what is actually left;
     where the wire named no batch size, or an order could not be read so what it managed is no batch size, the
     button says "the rest" rather than inventing one. */
  const next =
    receipt.remaining !== null && receipt.remaining > 0
      ? receipt.batches === null && receipt.remaining > ORDER_FETCH_CAP
        ? ORDER_FETCH_CAP
        : receipt.unread.length === 0 && receipt.detailed !== null && receipt.detailed > 0
          ? Math.min(receipt.detailed, receipt.remaining)
          : null
      : null

  return (
    <section className="orders-receipt bn-anim-pop" aria-label="What the fetch checked and took">
      <div className="orders-receipt-part" role="status">
        <p className="orders-receipt-head">
          <Icon name="search" size={15} />
          Checked TCGplayer <span className="orders-receipt-when">{whenWord(receipt.at, now)}</span>
        </p>
        <p className="orders-receipt-line">{checked}</p>
        {/* TICKED, AND THE WINDOW HELD NONE OF IT. The alternative was to drop these strings on
            the floor — the fetch cannot ask for a status the window does not contain, and the
            wire would answer nothing for it — which is the one thing this screen may not do
            with an operator's own tick. Named, in the wire's own spelling. */}
        {receipt.absent.length === 0 ? null : (
          <p className="orders-receipt-absent">
            <Icon name="info" size={14} />
            <span>
              This window held no <span className="bn-mono">{receipt.absent.join(', ')}</span> orders. Still
              ticked, for a window that does.
            </span>
          </p>
        )}
      </div>

      <div className="orders-receipt-part">
        <div role="status">
          <p className="orders-receipt-head">
            <Icon name="download" size={15} />
            {/* THE HEADING COUNTS THE CALL, NOT THE LEDGER. `fetched` is how many orders came
                back new; `detailed` is how many the call actually read. Heading them both
                "Fetched" put "Fetched 1 order" directly above "100 detailed", which reads as a
                contradiction. The call's own figure leads, and what reached the ledger is a
                clause below with the rest of the outcome. */}
            {receipt.fetched === 0 && (receipt.detailed ?? 0) === 0
              ? receipt.unread.length === 0
                ? 'Nothing new to fetch'
                : 'No order could be read'
              : `Fetched ${countOf(receipt.detailed ?? receipt.fetched, 'order')}`}
          </p>
          {took.length === 0 ? null : <p className="orders-receipt-line">{took}</p>}
        </div>
        <UnreadOrders orders={receipt.unread} queued={busy || receipt.continuingInS !== null} />
        {/* THE LOOP PACES ITSELF, and a batch on its way says so rather than reading as
            finished mid-backfill: `continuingInS` is set only while another call is queued. */}
        {receipt.continuingInS !== null ? (
          <p className="orders-receipt-line orders-receipt-continuing" role="status">
            <Icon name="clock" size={14} />
            continuing in {receipt.continuingInS}s
            {onStop === undefined ? null : (
              <Button size="sm" icon="x" onClick={onStop}>
                Stop
              </Button>
            )}
          </p>
        ) : receipt.remaining !== null && receipt.remaining > 0 ? (
          <div className="orders-receipt-more">
            <Button icon="refresh" onClick={onFetchMore} busy={busy && 'labeled'} disabled={busy}>
              {next === null ? 'Fetch the rest' : `Fetch the next ${next.toLocaleString()}`}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  )
}

/* ============================================================ which orders the press fetches */

/** Which statuses this window holds, and which of them the operator has ticked.
 *
 *  THE VOCABULARY IS READ, NEVER DECLARED. Every string on this panel came off
 *  `POST /orders/fetch {preview: true}` — a free call that walks the search pages, details
 *  nothing and writes nothing — and goes back to `fetchOrders` byte for byte.
 *  `server/order_transport.py` argues the ban on a coded vocabulary at length: TCGplayer never
 *  published these strings, the comparison there is `status.strip() in wanted`, and a status
 *  this file folded or renamed would be an order that never gets an envelope. So there is no
 *  list of statuses in this app, and this panel cannot be drawn until the preview has answered.
 *
 *  UNCHOSEN IS NOT "ALL TICKED". `filter.statuses === null` is the state of a device that has
 *  never opened this panel, and the press it makes is the press this screen has always made:
 *  every status the window returned. The rows are drawn ticked to say so, and the first
 *  untick materialises the list out of the window rather than out of anything remembered. */
function StatusPicker({
  preview,
  loading,
  failure,
  signIn,
  filter,
  busy,
  onChange,
  onConfirm,
  onRetry,
}: {
  readonly preview: OrdersPreview | null
  readonly loading: boolean
  readonly failure: Failure | null
  /** The sign-in press for a count that a sign-in stopped, or null where the sheet says why and holds the press below,
   *  or where a save has answered the refusal. */
  readonly signIn: SignIn | null
  readonly filter: OrderFetchFilter
  readonly busy: boolean
  readonly onChange: (next: OrderFetchFilter) => void
  readonly onConfirm: () => void
  readonly onRetry: () => void
}) {
  const rows = preview?.by_status ?? []
  const inWindow = rows.map((row) => row.status)
  const ticked = (status: string) => filter.statuses === null || filter.statuses.includes(status)

  /* A remembered tick this window returned nothing for. It stays on the panel, and its row says
     the window held none — the operator ticked it, and taking it away silently is the defect
     this whole entry is about one register down. */
  const absent = (filter.statuses ?? []).filter((one) => !inWindow.includes(one))

  const toggle = (status: string) => {
    /* THE FIRST UNTICK MATERIALISES THE LIST OUT OF THIS WINDOW. There is nothing else it could
       come from: null carries no strings, and inventing a vocabulary here is the one thing this
       panel may not do. Any status this window does not hold is therefore not in the list a
       first untick writes, which is correct — it was not being asked for either. */
    const base = filter.statuses ?? inWindow
    const next = base.includes(status) ? base.filter((one) => one !== status) : [...base, status]
    /* Back to the unchosen state when every status in the window is ticked and nothing else is
       remembered, so a device that ticks its way back to everything stops carrying a list that
       the next window would narrow against. */
    const everything = next.length === inWindow.length && inWindow.every((one) => next.includes(one))
    onChange({ ...filter, statuses: everything ? null : next })
  }

  const total = rows.reduce((sum, row) => sum + row.count, 0)
  const picked = rows.filter((row) => ticked(row.status)).reduce((sum, row) => sum + row.count, 0)

  return (
    <div className="orders-statuses bn-well" role="group" aria-label="Which orders to fetch">
      {failure !== null && signIn === null && needsSignIn(failure.code) ? (
        /* Why is said by the sheet's one sign-in notice, or a save has answered it. This says only what did not happen. */
        <div className="orders-statuses-state">
          <p className="orders-statuses-note">The orders were not counted.</p>
          <Button size="sm" icon="refresh" onClick={onRetry}>
            Count them again
          </Button>
        </div>
      ) : failure !== null && signIn !== null && needsSignIn(failure.code) ? (
        <div className="orders-statuses-state">
          <SignInNotice
            signIn={signIn}
            compact={false}
            stopped="the orders were not counted"
            code={failure.code}
            detail={failure.message}
            beside={
              <Button size="sm" icon="refresh" onClick={onRetry}>
                Count them again
              </Button>
            }
            again={
              <Button size="sm" icon="refresh" onClick={onRetry}>
                Count them again
              </Button>
            }
          />
        </div>
      ) : failure !== null ? (
        <div className="orders-statuses-state">
          <SettingsTrouble failure={failure} />
          <Button size="sm" icon="refresh" onClick={onRetry}>
            Count them again
          </Button>
        </div>
      ) : loading ? (
        <div className="orders-statuses-state" aria-busy="true">
          <Loading rows={3} label="Counting orders" />
          <p className="orders-statuses-note">Counting this account&rsquo;s window. Nothing is being fetched.</p>
        </div>
      ) : rows.length === 0 && absent.length === 0 ? (
        <div className="orders-statuses-state">
          <p className="orders-statuses-note">No orders in this window.</p>
        </div>
      ) : (
        <>
          {/* THE ASK, AND IT HAPPENS ONCE ON THIS DEVICE. Measured on the owner's store the day
              this was written: 69 of 83 open orders were ones TCGplayer had already shipped, and
              because `resolve_all` serves oldest-first out of one pool they held 31 physical
              copies — three Ready-to-Ship lines read `short` while the cards sat in boxes. A
              default of "everything" reproduces that wherever nobody opens this panel, and a
              default of "everything except the shipped ones" would need a status vocabulary this
              product may not have. So a person is shown the real list, once. */}
          {filter.asked ? null : (
            <p className="orders-statuses-ask">
              <Icon name="info" size={15} />
              <span>
                <b>Which of these are worth fetching?</b> Nothing fetched yet — remembered on this device.
              </span>
            </p>
          )}
          <div className="orders-statuses-head">
            <p className="orders-statuses-note">
              {/* The two figures are the whole point of the panel: what the press will take, out
                  of what is there. Drawn from the preview, which spent nothing to get them. */}
              Taking <b>{picked.toLocaleString()}</b> of <b>{total.toLocaleString()}</b>{' '}
              {total === 1 ? 'order' : 'orders'} in this window.{' '}
              {filter.statuses?.length === 0
                ? 'With every status unticked, nothing is fetched, not even a held order that changed.'
                : 'An order you already hold whose status changed comes in too, whatever is ticked.'}
            </p>
            <Button
              size="sm"
              icon="check"
              onClick={() => onChange({ ...filter, statuses: null })}
              disabled={filter.statuses === null}
            >
              Every status
            </Button>
          </div>

          <ul className="orders-statuses-list">
            {rows.map((row) => (
              <li key={row.status}>
                <label className="orders-status">
                  <input
                    type="checkbox"
                    className="orders-status-box"
                    checked={ticked(row.status)}
                    onChange={() => toggle(row.status)}
                  />
                  {/* The status STRING, in mono, because it is the wire's word and not this
                      product's. `orderReasonLabel` sentence-cases the reasons this repo owns;
                      there is deliberately no equivalent here. */}
                  <span className="orders-status-name bn-mono">{row.status}</span>
                  <span className="orders-status-count">{row.count.toLocaleString()}</span>
                  {row.known > 0 ? (
                    <span className="orders-status-known">{row.known.toLocaleString()} already known</span>
                  ) : null}
                </label>
              </li>
            ))}
            {absent.map((status) => (
              <li key={status}>
                <label className="orders-status orders-status-absent">
                  <input type="checkbox" className="orders-status-box" checked onChange={() => toggle(status)} />
                  <span className="orders-status-name bn-mono">{status}</span>
                  <span className="orders-status-none">none in this window</span>
                </label>
              </li>
            ))}
          </ul>

          {/* THE SECOND TOGGLE, AND IT IS A ROUTE THAT NO SCREEN REACHED. `skip_known` has been
              on `POST /orders/fetch` since D91 and `fetchOrders` has always carried it; nothing
              ever sent it, which CLAUDE.md's "a route is not a feature" names as unfinished
              rather than as a follow-up. It is the same kind of narrowing as the statuses above
              — what is this press worth bothering with — so it is ticked in the same panel. */}
          {/* WITH NO STATUS NARROWED THE PRESS ALWAYS SKIPS what is held (`runFetch`, whose loop needs it to end), so
              the box says so and cannot be unticked to no effect. */}
          <label className="orders-status orders-status-known-toggle">
            <input
              type="checkbox"
              className="orders-status-box"
              checked={filter.statuses === null || filter.skipKnown}
              disabled={filter.statuses === null}
              onChange={(event) => onChange({ ...filter, skipKnown: event.target.checked })}
            />
            <span className="orders-status-name">Skip orders already held at that status</span>
            {filter.statuses === null ? <span className="orders-status-none">always with every status</span> : null}
          </label>
          {/* THE CONFIRM EXISTS ONLY WHILE THE DEVICE IS UNANSWERED. Afterwards the panel is a
              setting and the Fetch button beside it is the press; a second primary here would be
              two doors to one act. */}
          {filter.asked ? null : (
            <div className="orders-statuses-confirm">
              <Button variant="primary" icon="refresh" onClick={onConfirm} busy={busy} disabled={busy || picked === 0}>
                {picked === 0
                  ? 'Tick at least one'
                  : `Fetch these ${countOf(picked, 'order')}`}
              </Button>
            </div>
          )}
          <p className="orders-statuses-note orders-statuses-foot">
            Remembered on this device.
          </p>
        </>
      )}
    </div>
  )
}

/** Everything a pick needs to be pulled. A pick with no `capture_id` cannot be aimed at and is
 *  offered as a location rather than as a button — the server would refuse it as
 *  `copy_not_identifiable`, and refusing it here says so before the press. */
function aimOf(line: ResolvedLine, pick: PickRow): PullTarget | null {
  if (pick.capture_id === null || pick.capture_id.trim() === '') return null
  if (line.reason !== 'resolved' && line.reason !== 'short') return null
  return cardAim(pick)
}

/* ---- every copy the store holds, not only the ones the resolver offered ------------------- */

/* THE RESOLVER OFFERS A LINE ONLY AS MANY COPIES AS IT WANTS, and that is not a bug to route
 * around — `pipeline/orders.py:LinePass.line` breaks out of its walk the moment
 * `len(picks) >= line.quantity`, because its job is to answer "can this envelope be filled".
 * The consequence is that its answer is not a map: on 42 of the owner's 59 real lines the picks
 * are FEWER than the copies the store holds, and one line wanting two copies of a card there are
 * fourteen of arrives here carrying two.
 *
 * The owner's requirement is the other way round — see where every copy lies, and choose which
 * one to reach for — so this screen reads the store itself and the map is the UNION of the two.
 * `GET /inventory` is the whole card map keyed `"<box>/<index>"`, every row carrying its sku,
 * its state, its capture id and its place. Deduped on box+index: a copy the resolver offered and
 * a copy found in the snapshot are the same copy.
 *
 * A COPY FOUND THIS WAY IS A LEGAL PULL TARGET AND IS AIMED IDENTICALLY. `do_order_pull`
 * validates that the card at the position is the one whose `cid` was sent;
 * it never asks whether the resolver mentioned it. So the press carries the id the row was drawn
 * from, exactly as an offered copy's does.
 *
 * ON HAND IS THE SERVER'S OWN RULE RESTATED, NOT A NEW ONE INVENTED HERE.
 * `pipeline/orders.py:_Draw.available` keeps a copy whose state is none of
 * `master.TERMINAL_STATES` — sold, retired, moved — and which is at a place at all, a pooled
 * card being a count rather than a location (D24). `Fulfillment.tsx:forSale` is the same
 * sentence in TypeScript. Held against the owner's real store, this reproduces the server's own
 * `on_hand` figure on all 59 lines, exactly. */
const GONE = new Set(['sold', 'retired', 'moved'])

/** The store's on-hand copies keyed by sku, each already shaped as the pick it would have been —
 *  so nothing downstream can tell a resolver's copy from the store's. */
type StoreCopies = ReadonlyMap<string, readonly PickRow[]>

function copyKeyOf(at: { readonly box: number; readonly index: number }): string {
  return `${at.box}/${at.index}`
}

/** One inventory row as a `PickRow`. `card_number` is the RAW number because that is what
 *  `server/capture_server.py:_pick_row` puts on a resolver pick, and the two must agree. */
function pickOfCard(card: InventoryCard, place: Place): PickRow {
  return {
    box: card.box,
    index: card.index,
    capture_id: card.capture_id,
    cid: card.cid,
    source: 'card',
    run: card.run,
    card_name: card.name,
    card_number: card.number,
    condition: card.condition,
    state: card.state,
    /* `held_by` is the SERVER's reverse index over the ledger and is not recomputable here. It
       costs nothing: a copy the ledger holds was sold by the pull that recorded it, so it is not
       on hand and never reaches this function. */
    held_by: null,
    place,
  }
}

function indexStore(inventory: Pick<Inventory, 'cards'>): StoreCopies {
  const out = new Map<string, PickRow[]>()
  for (const card of Object.values(inventory.cards)) {
    const sku = card.sku
    if (!text(sku)) continue
    if (GONE.has(card.state)) continue
    const place = card.place
    /* No place block at all is a row whose box or index would not coerce — the server leaves it
       bare rather than naming a position that does not exist, and a location this screen cannot
       name is one it must not draw. `located: false` is D24's pooled card, which `available`
       excludes for the same reason the pull flow does. */
    if (place === undefined || place.located === false) continue
    const rows = out.get(sku)
    if (rows === undefined) out.set(sku, [pickOfCard(card, place)])
    else rows.push(pickOfCard(card, place))
  }
  return out
}

/** Every SKU any open order's line names, deduped — the set `POST /inventory/copies` is asked
 *  about. `resolution.orders` is already in hand off `GET /orders`; nothing here re-derives it
 *  from a walk or a claim. A stood-down line that still owes may sit in no resolution; one with no
 *  name of its own is asked too, so its Reopen can name the card. */
function skusOf(payload: OrdersPayload | null): string[] {
  const out = new Set<string>()
  for (const order of payload?.resolution.orders ?? []) {
    for (const line of order.lines) out.add(line.sku)
  }
  for (const order of payload?.orders ?? []) {
    for (const row of order.progress) {
      if (row.closed_at == null || row.outstanding <= 0) continue
      if (order.lines.some((line) => line.sku === row.sku && line.name == null)) out.add(row.sku)
    }
  }
  return [...out]
}

/** Which open order was offered which copy, across the WHOLE resolution — this client's read of
 *  the server's own `_taken` set, which is global to the pass and is why a second order wanting
 *  the same card comes back `short` while the copies are physically there.
 *
 *  IT IS A MARK AND NOT A LOCK. A copy another order was offered is drawn, said, and still
 *  pressable: taking it means that order re-resolves onto a different copy, or goes short, and
 *  that is the operator's call to make with the fact in front of him. The map ranks; it never
 *  picks. */
type Claims = ReadonlyMap<string, string>

function indexClaims(answers: ReadonlyMap<string, ResolvedOrder>): Claims {
  const out = new Map<string, string>()
  for (const order of answers.values()) {
    for (const line of order.lines) {
      for (const pick of line.picks) {
        const key = copyKeyOf(pick)
        if (!out.has(key)) out.set(key, line.order)
      }
    }
  }
  return out
}

/** The counts a line carries beside its reason: only the parts above zero (UX-238). */
function breakdownOf(line: ResolvedLine): string {
  const parts = [
    [line.on_hand, 'on hand'],
    [line.sold, 'sold'],
    [line.retired, 'retired'],
    [line.pooled, 'pooled'],
  ] as const
  const said = parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`)
  return said.length === 0 ? 'None on hand' : said.join(', ')
}

/** The marketplace's name as a person writes it: the feed may send it in lower case (UX-238). */
function sourceName(source: string): string {
  return source.trim().toLowerCase() === 'tcgplayer' ? 'TCGplayer' : source
}

/** How long ago, in the one relative format (`dates.ts`). */
function whenLabel(iso: string | null): string | null {
  return iso === null ? null : relativeDate(iso)
}

function text(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function pctOf(order: OrderRow): number {
  return order.wanted > 0 ? Math.min(100, Math.round((order.recorded / order.wanted) * 100)) : 0
}

/* ---- the feed's product string, read into the parts a person reads ------------------------ */

type FeedName = {
  readonly game: string | null
  readonly set: string | null
  readonly name: string
  readonly number: string | null
  readonly condition: string | null
}

/** `Riftbound League of Legends Trading Card Game - Vendetta: Cataclysmic Duel - #090/166 - Near
 *  Mint Foil` → game, set, name, number, condition. A title may carry no number, and its last part is then read as the
 *  condition only where it says one (`TITLE_CONDITION`). Anything this cannot read comes back whole as the name; the raw
 *  string is kept beside it wherever it is drawn. */
function feedName(raw: string): FeedName {
  const parts = raw
    .split(' - ')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  if (parts.length < 2) return { game: null, set: null, name: raw, number: null, condition: null }
  const game = parts[0] ?? null
  const numberAt = parts.findIndex((part, at) => at > 0 && part.startsWith('#'))
  const conditionLast = parts.length > 2 && TITLE_CONDITION.test(parts[parts.length - 1]!)
  const middleEnd = numberAt !== -1 ? numberAt : conditionLast ? parts.length - 1 : parts.length
  const middle = parts.slice(1, middleEnd)
  const number = numberAt === -1 ? null : (parts[numberAt] ?? null)
  const tail = parts.slice(numberAt === -1 ? middleEnd : numberAt + 1)
  let set: string | null = null
  let name: string
  if (middle.length >= 2) {
    set = middle.slice(0, -1).join(' - ')
    name = middle[middle.length - 1] as string
  } else {
    const one = middle[0] ?? raw
    const colon = one.indexOf(': ')
    if (colon > 0) {
      set = one.slice(0, colon)
      name = one.slice(colon + 2)
    } else name = one
  }
  return { game, set, name, number, condition: tail.length === 0 ? null : tail.join(', ') }
}

type Headline = { readonly name: string; readonly detail: string[]; readonly raw: string | null; readonly condition: string | null }

/** The line's heading is the STORE'S name for the card where a pick carries one, and the feed's
 *  string only where nothing resolved — and then split, never drawn whole as a title. The raw
 *  string stays greppable in the `title` and the SKU tag. */
function headlineOf(line: ResolvedLine): Headline {
  const raw = line.line.name
  const parsed = raw === null ? null : feedName(raw)
  const fromPick = line.picks.find((pick) => text(pick.card_name))?.card_name ?? null
  const name = fromPick ?? parsed?.name ?? line.sku
  const number = [line.line.number, line.picks.find((pick) => text(pick.card_number))?.card_number, parsed?.number].find(text) ?? null
  const condition = [line.line.condition, parsed?.condition].find(text) ?? null
  const detail = [parsed?.set, number, line.line.printing, condition].filter(text)
  return { name, detail, raw, condition: text(condition) ? condition : null }
}

/* ---- status ---------------------------------------------------------------------------------- */





const STATUS_PILL: Record<Status, { label: string; tone: PillTone; icon: IconName }> = {
  /* THE WORD IS "Ready" — one word, not "Ready to sell" (owner's ruling, 2026-09-19). */
  ready: { label: 'Ready', tone: 'ok', icon: 'check' },
  short: { label: 'Partly picked', tone: 'warn', icon: 'alert' },
  look: { label: 'Check', tone: 'warn', icon: 'eye' },
  unresolved: { label: 'Unresolved', tone: 'default', icon: 'clock' },
  done: { label: 'Done', tone: 'default', icon: 'check' },
}

/** A shortage with nothing picked yet: "Partly picked" would be untrue (D304). */
const SHORT_PILL: { label: string; tone: PillTone; icon: IconName } = { label: 'Short', tone: 'warn', icon: 'box' }

/** An order that shipped and still owes copies says so in this one word, the feed's (D63): an open one waits to be
 *  stood down, and a completed one is short of nothing. */
const SHIPPED_PILL: { label: string; tone: PillTone; icon: IconName } = { label: 'Shipped', tone: 'default', icon: 'truck' }

const CANCELED_PILL: { label: string; tone: PillTone; icon: IconName } = { label: 'Canceled', tone: 'default', icon: 'x' }

const NOT_SHIPPING_PILL: { label: string; tone: PillTone; icon: IconName } = { label: 'Not Shipping', tone: 'default', icon: 'x' }

/** The word for finished orders on which nothing was picked, each canceled or stood down, where "Done" with a tick
 *  would read as filled. Null where "Done" is true. */
function unfilledPill(orders: readonly OrderRow[]) {
  if (orders.every((one) => isCanceled(one.status))) return CANCELED_PILL
  if (soldCopiesOf(orders) > 0 || !orders.every((one) => isCanceled(one.status) || isStoodDown(one))) return null
  return anyShipped(orders) ? SHIPPED_PILL : NOT_SHIPPING_PILL
}

const NO_BACK: ReadonlySet<string> = new Set()

/** A card the walk plan finds every copy of again (`back`) is short of nothing, though the orders read still says so. */
const foundAgain = (line: ResolvedLine, back: ReadonlySet<string>): ResolvedLine =>
  back.has(line.sku) && isShortReason(line.reason) ? { ...line, reason: 'resolved' } : line

/** One order's status pill, for the Manage rows and the opened order. `wantsShort` says the order wants a card its
 *  buyer is short of: every line may be filled alone and not all together (D212), so it is not "Ready". `back` names
 *  the cards the walk plan finds every copy of again, which the orders read still calls short. An order whose unfilled
 *  lines are all short of copies says "short", as the buyer's pill does, and never "Check". */
function orderPill(order: OrderRow, answer: ResolvedOrder | null, wantsShort = false, back = NO_BACK): { label: string; tone: PillTone; icon: IconName } {
  if (isCanceled(order.status)) return CANCELED_PILL
  const found = answer && { ...answer, lines: answer.lines.map((line) => foundAgain(line, back)) }
  const own = statusOf(order, found)
  const onlyShort = found !== null && liveLinesOf(order, new Map([[order.key, found]])).every((line) => line.reason === 'resolved' || isShortReason(line.reason))
  const status = (own === 'look' && onlyShort) || (own === 'ready' && wantsShort) ? 'short' : own
  if (hasGoneOut(order) && status !== 'done') return SHIPPED_PILL
  const unfilled = status === 'done' ? unfilledPill([order]) : null
  if (unfilled !== null) return unfilled
  return status === 'short' && soldCopiesOf([order]) === 0 ? SHORT_PILL : STATUS_PILL[status]
}

/** The six sorts (`D296`, the owner's pick, 2026-09-25): when the buyer's newest
 *  order was placed (FLT-01: a press re-sorts at once), the buyer's own order total, how many
 *  copies are still owed, the buyer's name, and the fewest drawers to open for them. A buyer
 *  whose every owed copy is in the boxes leads every one of these. At rest the key is `waited`,
 *  the buyer's earliest open order, oldest first: who has waited longest (D296). */
const SORT_OPTIONS: readonly SortOption<OrderSortKey>[] = [
  { key: 'waited', label: 'Oldest order', desc: 'Newest first', asc: 'Oldest first', first: 'asc' },
  { key: 'placed', label: 'Placed', desc: 'Newest first', asc: 'Oldest first', first: 'desc' },
  { key: 'value', label: 'Value', desc: 'High to Low', asc: 'Low to High', first: 'desc' },
  { key: 'cards', label: 'Cards', desc: 'Most first', asc: 'Fewest first', first: 'desc' },
  { key: 'buyer', label: 'Buyer', desc: 'Z to A', asc: 'A to Z', first: 'asc' },
  { key: 'drawers', label: 'Fewest drawers', desc: 'Most first', asc: 'Fewest first', first: 'asc' },
]
const SORT_AT_REST: SortValue<OrderSortKey> = { key: 'waited', dir: 'asc' }

/** The "Show" facet's choices: a buyer's one state, worst first (UX-171, UX-199), after
 *  Flagged, Short and Partly picked, the three ways a buyer owes a copy the store cannot fill
 *  (`orderBuyers.ts:UNFILLABLE_FACETS`). Home's "Cannot be filled" press opens all three. */
type ShowValue = Status | typeof FLAGGED_FACET | typeof NONE_LEFT_FACET | 'open'
const SHOW_ORDER: readonly ShowValue[] = [FLAGGED_FACET, NONE_LEFT_FACET, 'look', 'short', 'ready', 'unresolved', 'open', 'done']
const NO_SHOWS: readonly ShowValue[] = []
/** ONE STATE, ONE NAME: the facet and the row's pill read the same `STATUS_PILL` words. */
const showLabel = (value: ShowValue): string =>
  value === FLAGGED_FACET ? 'Flagged' : value === NONE_LEFT_FACET ? 'Short' : value === 'open' ? 'Open' : STATUS_PILL[value].label

const LANE_TONE: Record<ShippingLane, PillTone> = { envelope: 'ok', parcel: 'default', unjudged: 'warn' }
const LANE_ICON: Record<ShippingLane, IconName> = { envelope: 'mail', parcel: 'package', unjudged: 'alert' }
/* On an order the lane sits beside the pull STATUS, so the unjudged lane is named for what it is
   here — a lane not yet decided — rather than with the Ship stage's "Needs a look", which would
   draw two identical pills meaning two different things. */
const ORDER_LANE_LABEL: Record<ShippingLane, string> = { envelope: 'Envelope', parcel: 'Parcel', unjudged: 'Lane undecided' }

/* The six reasons: a tone and an icon for the line's own reason banner. The long human label
   (`orderReasonLabel`) and the remedy stay on the line that has the problem. */
const REASON_TONE: Record<OrderLineReason, 'ok' | 'warn' | 'danger' | 'info'> = {
  resolved: 'ok',
  short: 'warn',
  no_copies_on_hand: 'danger',
  sku_unknown: 'info',
  sku_unseen: 'info',
  not_a_single: 'info',
}

const REASON_ICON: Record<OrderLineReason, IconName> = {
  resolved: 'check',
  short: 'alert',
  no_copies_on_hand: 'box',
  sku_unknown: 'info',
  sku_unseen: 'search',
  not_a_single: 'package',
}

function joinPhrases(parts: string[]): string {
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** The headline, drawn once the ledger has answered: a stat row, the way Inventory's box panel
 *  says its figures (the owner's ruling). Every figure is over the OPEN orders (UX-167), so a
 *  long history never reaches it. Each label names its unit: a bare "233" beside "238 buyers"
 *  read as buyers when it was copies.
 *
 *  `owed` splits two ways over the SAME open set, in the SAME unit (copies): to pick, and not in
 *  boxes (`copiesBySku`, the walk's own arithmetic over the walked subset).
 *  `docs/specs/order-walk-plan.md` states this identity.
 *
 *  ALL FOUR ARE ALWAYS DRAWN, a zero included, and each figure is a live count (D313): a pull
 *  that takes "not in boxes" to zero, or a figure that loses a digit, moves nothing beside it. */
/** The cards of one line that are on hand to pull: what it still owes, less what the resolver
 *  could not offer. It says whether a line has a copy to offer, never how many are left to pick:
 *  several lines are offered the same copies (`copiesBySku`). */
const pickOf = (line: ResolvedLine): number => Math.max(0, line.owed - line.outstanding)

/** One of these orders has a line with a copy on hand to pull. */
const hasPick = (orders: readonly OrderRow[], answers: ReadonlyMap<string, ResolvedOrder>): boolean =>
  orders.some((order) => (answers.get(order.key)?.lines ?? []).some((line) => pickOf(line) > 0))

/** The buyers seen, within one view, as one who can be pulled (`pickable`) or with an order still to send
 *  (`waiting`). `sig` names the view. */
type Pins = { readonly sig: string | null; readonly pickable: ReadonlySet<string>; readonly waiting: ReadonlySet<string> }
const NO_PINS: Pins = { sig: null, pickable: new Set(), waiting: new Set() }

const HEADLINE_LABELS = ['copies owed', 'buyers', 'to pick', 'not in boxes'] as const

function HeadlineStats({ values }: { readonly values: readonly ReactNode[] }) {
  return (
    <div className="orders-headline bn-stat-row">
      {HEADLINE_LABELS.map((label, at) => (
        <Stat key={label} value={values[at]} label={label} valueClassName="bn-live-count bn-live-count-start" />
      ))}
    </div>
  )
}

/** The headline's loading frame: the same four stats over skeleton figures, so it takes the
 *  loaded row's own box. */
function VerdictHold() {
  return <HeadlineStats values={HEADLINE_LABELS.map(() => <SkeletonText>00</SkeletonText>)} />
}

function verdictOf(open: readonly OrderRow[], resolved: readonly ResolvedOrder[]): ReactNode {
  const owed = openCopiesOwed(open)
  const buyers = new Set(open.map(buyerKeyOf)).size
  const byKey = new Map(resolved.map((order) => [order.key, order]))
  const { toPick, notInBoxes } = totalCopies(copiesBySku(open, byKey))
  return <HeadlineStats values={[owed, buyers, toPick, notInBoxes]} />
}

/** The ledger has no record of this pull — it was already reversed some other way, never a
 *  failure this press could retry (finding #8, the Opus review round). `Fulfillment.tsx`
 *  carries the same constant for its own fallback. */
const PULL_NOT_RECORDED = 'pull_not_recorded'
/** The sentence a fetch refusal carries (`server/order_transport.py`) that is true of its own call alone. */
const NOTHING_WAS_READ = / ?Nothing was (?:read|fetched)(?: or written| and nothing was written)?\./g

/** The server's `already_sold` and `copy_already_pulled` refusals of a sale. The first tells an API caller to send
 *  `{"undo": true}`; the second names the order key and SKU. Neither is for a person at this screen, so a sale refused
 *  either way is said in this screen's own words. Every other refusal keeps the server's sentence. */
function pullFailure(err: unknown, place: string | null, name: string): Failure {
  /* A 5xx or a lost connection may have committed the sale, so the server's "Try again" is not said; the walk's toast says the same pair. */
  if (gotNoAnswer(err)) return noAnswerFailure(err, () => unconfirmedSale(name, place === null ? null : sayPlace(place)))
  const trouble = describeFailure(err)
  const where = place === null ? 'That copy' : sayPlace(place)
  if (trouble.code === ALREADY_SOLD || trouble.code === COPY_ALREADY_PULLED) return { ...trouble, message: `${where} was already sold.` }
  const said = SALE_REFUSAL_WORDS[trouble.code]
  return said === undefined ? trouble : { ...trouble, message: `${where} was not marked sold. ${said}`, detail: trouble.message }
}

/** The sale refusals whose own sentence names an order key or a SKU, said without either. */
const SALE_REFUSAL_WORDS: Readonly<Record<string, string>> = {
  over_fulfilled: 'The order already has every copy of this card.',
  sku_not_on_order: 'This card is no longer on the order.',
  sku_mismatch: 'It is not the card this order asks for.',
  pull_entry_refused: 'Nothing was written. Reload the page to see what is there.',
}

/** The same for a list write on an order's line, as a title and a body. */
const LINE_REFUSAL_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  over_fulfilled: ['This line was already closed', 'Nothing more was written.'],
  sku_not_on_order: ['That line is no longer on the order', 'Nothing was written.'],
}

/** The refusal of a list write whose order left the store. */
const ORDER_GONE = 'order_not_ingested'

type AskedOrder = { readonly source: string; readonly number: string }

/** The first order a press asked for that is gone: the one the server's sentence names by its store key, else the only
 *  one asked for, else the first one the list no longer holds. Undefined where none of these can tell. */
function goneOrder(asked: readonly AskedOrder[], said: string, ledger?: readonly OrderRow[]): AskedOrder | undefined {
  /* A key ends at a comma or a space, so one number does not match inside a longer one. */
  const named = asked.find((one) => [' ', ','].some((end) => `${said} `.includes(` ${foldedOrderKey(one)}${end}`)))
  if (named !== undefined) return named
  if (asked.length === 1) return asked[0]
  if (ledger === undefined) return undefined
  const known = new Set(ledger.map(foldedOrderKey))
  return asked.find((one) => !known.has(foldedOrderKey(one)))
}

/** A failed list write: the pair of a write that got no answer, this screen's words for a refusal that names a store key,
 *  and the server's own sentence for every other one. `asked` is the orders the press named. */
function listFailure(err: unknown, unconfirmed: () => Unconfirmed, asked: readonly AskedOrder[]): Failure {
  const trouble = noAnswerFailure(err, unconfirmed)
  if (gotNoAnswer(err)) return trouble
  let said = LINE_REFUSAL_WORDS[trouble.code]
  if (trouble.code === ORDER_GONE) {
    const gone = goneOrder(asked, trouble.message, hubState().payload?.orders)
    said =
      gone === undefined
        ? ['One of those orders is no longer in the store', 'Nothing was written, and which one it is could not be told. Fetch or paste them again.']
        : ['That order is no longer in the store', `Nothing was written. Fetch or paste order ${gone.number} again.`]
  }
  return said === undefined ? trouble : { ...trouble, title: said[0], message: said[1], detail: trouble.message }
}

/** The label of the fetch button that asks this window: none, or the two years. */
const fetchPress = (range?: string): string => (range === undefined ? 'Fetch from TCGplayer' : 'Fetch two years')

/** A lost press's words while the list's own read fails. */
const LIST_NOT_READ = 'The list could not be read again. Reload the page to see what the store holds.'

/** The fetch refusals that are TCGplayer's own trouble, which pass. */
const FETCH_LATER: ReadonlySet<string> = new Set(['order_unavailable', 'order_unreachable', 'order_unexpected_response'])

/** A refused fetch: no order came. Where the screen knows what to press, the body says it and the server's sentence stays
 *  behind "What the server said". Any other refusal keeps its sentence, which holds the only remedy. */
function fetchRefusal(trouble: Failure, press: string): Failure {
  const own =
    trouble.code === 'order_rate_limited' ? `Wait a minute, then press ${press} again.` : FETCH_LATER.has(trouble.code) ? `Press ${press} again later.` : null
  return { ...trouble, title: 'No orders were fetched', message: own ?? trouble.message.replace(NOTHING_WAS_READ, ''), detail: own === null ? undefined : trouble.message }
}

/** A failure this screen holds, and where it was pressed, so it is said there and once. */
type Trouble = Failure & {
  /** `read` is the list's own read, `add` a press of the Add Orders sheet, `manage` a press of the Manage sheet. */
  readonly from: 'read' | 'add' | 'manage'
  /** A fetch from TCGplayer failed. */
  readonly fetched?: boolean
  /** The window that fetch asked, so a press offered beside its failure asks the same one. */
  readonly range?: string
  /** The stand-down panel of the Add Orders sheet whose press failed. */
  readonly panel?: 'backlog' | 'reconcile'
  /** The words of `message` that send the person to the Add Orders sheet: a button's label, or what is done there. */
  readonly press?: string
  /** The line a hand fill was refused on because it was already closed: `<order key>/<sku>`. */
  readonly closedLine?: string
  /** Each order's own reason, where a paste was refused whole: drawn as a list under the title. */
  readonly reasons?: readonly string[]
}

/** A press's failure. Each reason of a paste refused whole has its own line. */
function OrdersTrouble({ failure, action }: { readonly failure: Trouble | null; readonly action?: ReactNode }) {
  return (
    <SettingsTrouble failure={failure} action={action}>
      {failure?.reasons === undefined ? null : (
        <ul className="orders-refused">
          {failure.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
    </SettingsTrouble>
  )
}

/** A line's card by name: the feed's, else the store's name for a card of that SKU, since a pasted line may carry none. */
function cardName(line: OrderLineWire, cards: ReadonlyMap<string, InventoryCard>): string | null {
  return line.name ?? [...cards.values()].find((card) => card.sku === line.sku && card.name !== null)?.name ?? null
}

/** The short names of the lines on these orders, by the address the close route answers with: the store's name for a card
 *  of that SKU, else the name read out of the feed's string, which is a whole product title and too long for a toast's
 *  sentence. Taken at the press, because a line that leaves its order is no longer there to name. */
function lineNames(orders: readonly OrderRow[], cards: ReadonlyMap<string, InventoryCard>): ReadonlyMap<string, string> {
  const held = new Map([...cards.values()].flatMap((card) => (card.sku !== null && card.name ? [[card.sku, card.name] as const] : [])))
  const short = (line: OrderLineWire) => held.get(line.sku) ?? (line.name === null ? 'One card' : feedName(line.name).name)
  return new Map(orders.flatMap((order) => order.lines.map((line) => [`${order.source}:${order.number}/${line.sku}`, short(line)] as const)))
}

/** Every Undo of a stand-down: reopen the lines, and name any that left its order since the press. The send card's
 *  stand-down reverses through it too. */
export async function reopenAndSay(lines: readonly ClosedLine[], names: ReadonlyMap<string, string>): Promise<OrderCloseResult> {
  const done = await afterWrite(() => reopenLines(lines)).finally(rereadWalk)
  const left = done.not_reopened ?? []
  if (left.length > 0) {
    const named = left.map((line) => `${names.get(`${line.source}:${line.number}/${line.sku}`) ?? 'One card'}, order ${line.number}`)
    const others = done.lines === 0 ? '' : done.lines === 1 ? ' The other line was reopened.' : ' The other lines were reopened.'
    toast({
      kind: 'refusal',
      title: `${countOf(left.length, 'line')} could not be reopened`,
      body: `No longer on the order: ${named.join('; ')}.${others}`,
    })
  }
  return done
}

/** A line's address, as the close route answers with it. */
const lineAt = (line: ClosedLine) => `${line.source}:${line.number}/${line.sku}`

/** The lines this screen showed, each as it read it, by address. */
function linesShown(orders: readonly OrderRow[], which: (row: OrderLineProgress) => boolean): ReadonlyMap<string, OrderLineProgress> {
  return new Map(orders.flatMap((order) => order.progress.filter(which).map((row) => [lineAt({ source: order.source, number: order.number, sku: row.sku }), row] as const)))
}

/** The shown lines that now owe nothing, by what another screen did since: a card pulled, or a copy marked as sent. The
 *  server's two lists split on whether any card was ever pulled, so a line pulled before this screen's read and finished
 *  by hand after it comes under `pulled`. The line's counts say which grew. Where neither did, the server's list holds. */
function skippedSince(done: OrderCloseResult, shown: ReadonlyMap<string, OrderLineProgress>) {
  const lines = [
    ...(done.pulled ?? []).map((line) => ({ line, listed: 'pulled' })),
    ...(done.filled ?? []).map((line) => ({ line, listed: 'filled' })),
  ].flatMap(({ line, listed }) => {
    const was = shown.get(lineAt(line))
    if (was === undefined) return []
    const pulled = line.copies > was.copies.length
    const sent = line.by_hand > was.by_hand
    return [{ line, pulled: pulled || (!sent && listed === 'pulled'), sent: sent || (!pulled && listed === 'filled') }]
  })
  return { pulled: lines.filter((one) => one.pulled).map((one) => one.line), filled: lines.filter((one) => one.sent).map((one) => one.line) }
}

/** A whole order stood down as not shipping holds its pulled cards back (`to_put_back`). The cards pulled since this
 *  screen read the order were never shown, so the press says so. Null where there are none. */
function pulledSinceSaid(done: OrderCloseResult, shown: ReadonlyMap<string, OrderLineProgress>, names: ReadonlyMap<string, string>): string | null {
  const since = (done.to_put_back ?? []).flatMap((line) => {
    const was = shown.get(lineAt(line))
    const cards = was === undefined ? 0 : line.copies - was.copies.length
    return cards > 0 ? [{ name: names.get(lineAt(line)) ?? 'One card', cards }] : []
  })
  const [first] = since
  if (first === undefined) return null
  const cards = since.reduce((sum, one) => sum + one.cards, 0)
  return cards === 1
    ? `${first.name} was already pulled. Put it back: it is listed under ${PUT_BACK_LABEL} on this order.`
    : `${cards} cards were already pulled. Put them back: they are listed under ${PUT_BACK_LABEL} on this order.`
}

/** What a stand-down left as it was because another screen got there first (`pulled`, `filled`, `kept`), of the lines
 *  this screen showed as open. `lines` is how many lines the order pressed on has. `beside` rides the receipt of a press that
 *  moved something, `alone` is the refusal of one that did not. Null where the press found the lines as this screen showed them. */
function skippedSaid(done: OrderCloseResult, shown: ReadonlyMap<string, OrderLineProgress>, names: ReadonlyMap<string, string>, what: 'order' | 'line', lines = 1) {
  const { pulled, filled } = skippedSince(done, shown)
  const kept = (done.kept ?? []).filter((line) => shown.has(lineAt(line)))
  if (pulled.length === 0 && filled.length === 0 && kept.length === 0) return null
  const named = (lines: readonly ClosedLine[]) => lines.map((line) => names.get(lineAt(line)) ?? 'One card')[0]
  const pulledSaid = pulled.length === 0 ? null : pulled.length === 1 ? `${named(pulled)} was already pulled, so it stays sold.` : `${pulled.length} lines were already pulled, so they stay sold.`
  const filledSaid = filled.length === 0 ? null : filled.length === 1 ? `${named(filled)} was already marked as sent, so it was not stood down.` : `${filled.length} lines were already marked as sent, so they were not stood down.`
  const keptSaid = kept.length === 0 ? null : kept.length === 1 ? `${named(kept)} was already stood down, so it keeps its first reason.` : `${kept.length} lines were already stood down, so they keep their first reason.`
  const reasons = [...new Set(kept.map((line) => line.reason))]
  const [reason] = reasons
  /* THE OTHER WINDOW DID ALL OF IT only where it took every line, and this screen had read no copy of them as pulled or
     sent. Where a part had gone or been stood down before, it did the rest. */
  const rest = `The rest of this ${what}`
  const untouched = [...shown.values()].every((row) => row.copies.length === 0 && row.by_hand === 0)
  const wentWhole = (gone: readonly ClosedLine[], whole: string) => (untouched && gone.length === lines ? whole : rest)
  const allPulled =
    what === 'order'
      ? `${wentWhole(pulled, 'Every copy of this order')} was pulled in another window. Those cards stay sold.`
      : `${wentWhole(pulled, 'This card')} was pulled in another window, so it stays sold.`
  const allFilled =
    what === 'order'
      ? `${wentWhole(filled, 'Every copy of this order')} was marked as sent in another window.`
      : `${wentWhole(filled, 'This line')} was marked as sent in another window, so it was not stood down.`
  const stood = `${kept.length === lines ? `This ${what}` : rest} was already stood down in another window`
  const allKept = reasons.length === 1 && reason ? `${stood} as ${STAND_DOWN_REASON_LABEL[reason]}. That reason stays.` : `${stood}. Each line keeps its first reason.`
  const parts = [pulledSaid, filledSaid, keptSaid].filter((part) => part !== null)
  return {
    beside: parts.join(' '),
    /* One kind of answer speaks for the whole press. Two or more are each said. */
    alone: parts.length > 1 ? parts.join(' ') : pulled.length > 0 ? allPulled : filled.length > 0 ? allFilled : allKept,
  }
}

/** A stand-down that moved nothing because another screen got there first. "Already Shipped" over a pulled line still
 *  notes the press (`said`), which a later cancel reads: then the toast says so, and its Undo takes the note back. With
 *  no note nothing was written, so there is nothing to undo, and the screen draws the new read by itself: the words say
 *  what is so now, with no press. */
export function refuseStandDown(body: string, said: readonly ClosedLine[] = [], names: ReadonlyMap<string, string> = new Map()): void {
  /* The re-read after a write leaves the walk's plan, which may still ask for a copy the other screen sent. */
  rereadWalk()
  if (said.length === 0) {
    toast({ kind: 'refusal', title: 'Nothing to stand down', body })
    return
  }
  const undo = () => {
    void (async () => {
      try {
        await reopenAndSay(said, names)
      } catch (err) {
        const trouble = noAnswerToast(err, () => unconfirmedWrite('undo', 'Press Try Again to take the note back.'))
        toast({ ...trouble, icon: 'alert', action: { label: 'Try Again', onPress: undo } })
      }
    })()
  }
  const orders = new Set(said.map((line) => `${line.source}:${line.number}`)).size
  toast({
    kind: 'receipt',
    icon: 'info',
    title: 'Nothing to stand down',
    body: `${body} ${orders === 1 ? 'The order is' : 'The orders are'} noted as already shipped.`,
    ttlMs: UNDO_WINDOW_MS,
    action: { label: 'Undo', onPress: undo },
  })
}

/** A backlog press's answer to the same (`onStandDown`): how many of its orders were left whole as they were. */
function ordersLeft(done: OrderCloseResult, shown: ReadonlyMap<string, OrderLineProgress>): number {
  const order = (line: ClosedLine) => `${line.source}:${line.number}`
  const closed = new Set((done.closed ?? []).map(order))
  const skipped = [...(done.pulled ?? []), ...(done.filled ?? []), ...(done.kept ?? [])].filter((line) => shown.has(lineAt(line)) && !closed.has(order(line)))
  return new Set(skipped.map(order)).size
}

/** The words for whole orders a press left as they were because another screen got there first. `alone` is for a press
 *  that moved nothing, `closed` for one that found them all closed, `beside` rides the receipt of one that moved
 *  something. `asked` is how many orders the press named, and `sent` is set where a line was marked as sent.
 *  Every press that stands whole orders down says these (here, and on the send card). */
export function ordersLeftSaid(left: number, sent: boolean, asked: number): { readonly alone: string; readonly closed: string; readonly beside: string } {
  const how = sent ? 'pulled, sent or closed' : 'pulled or closed'
  const they = asked === 1 ? 'That order is' : 'Those orders are'
  return {
    alone: `${they} already ${how}.`,
    closed: `${they} already closed.`,
    beside: left === 0 ? '' : left === 1 ? ` 1 order was already ${how}, and was left as it is.` : ` ${left} orders were already ${how}, and were left as they are.`,
  }
}

/** A stand-down that moved nothing: there is nothing to say was done, and nothing to undo. */
export function sayNothingToStandDown(body: string): void {
  toast({ kind: 'ok', icon: 'info', title: 'Nothing to stand down', body })
}

/** The server's `sale_built_on` refusal of an undo says where to go on another screen ("This card is still here") and
 *  quotes the order's status. Neither control stands where a pull is undone, so it says only what holds. */
function undoFailure(err: unknown, place: string, name: string): Failure {
  /* A 5xx or a lost connection may have reversed the sale, so the server's "Try again" is not said. */
  if (gotNoAnswer(err)) return noAnswerFailure(err, () => unconfirmedSaleUndo(name, sayPlace(place)))
  const trouble = describeFailure(err)
  if (trouble.code === SALE_CHANGED) return { ...trouble, message: saleChangedSaid(name, sayPlace(place)).body }
  if (trouble.code !== SALE_BUILT_ON) return trouble
  return { ...trouble, message: `${saysNoSpot(place) ? 'That copy' : sayPlace(place)} stays sold: its order has moved on.` }
}

/* What an undo put back, and where. A copy with no box to name is not the subject of the sentence. */
const undoneSaid = (place: string, name: string): string => (saysNoSpot(place) ? `${name} is back, ${place}.` : `${place} holds ${name} again.`)
/* With no spot to name, "back, from somewhere else" reads as a place the card came back from, so who undid it leads. */
const alreadyUndoneSaid = (place: string): string => {
  if (!saysNoSpot(place)) return `${place} holds it, from somewhere else.`
  return `Another screen already undid it. ${place === PLACE_UNKNOWN ? 'Its place is unknown' : `It is ${place}`}.`
}

/** The toast for an undo that failed. A refusal keeps its title. When no answer came back the pair is the whole toast, because
 *  "The card was not put back" is false of a reversal that may have gone through. Unless the refusal is final, it carries
 *  `retry`, an Undo that sends the reversal again (`undoFromReceipt`, which says why when it can send nothing). */
function undoFailureToast(err: unknown, trouble: Failure, retry: { readonly label: string; readonly onPress: () => void }) {
  const tone = failureTone(trouble)
  const action = isFinalUndoRefusal(trouble) ? undefined : retry
  if (gotNoAnswer(err) && trouble.title !== undefined) return { kind: 'refusal' as const, tone, title: trouble.title, body: trouble.message, action }
  return { kind: 'refusal' as const, tone, title: 'The card was not put back', body: trouble.message, action }
}

/* THE LABELS OF THE LIST PRESSES, EXACTLY AS THEIR BUTTONS DRAW THEM: a write that got no answer tells the person which button to look
   for, so the sentence and the button must say the same words (`unconfirmedButtonSays`, `unconfirmedStillThere`, `unconfirmedStandDown`). */
const SEALED_LABEL = 'Sealed Product'
const NOT_SHIPPING_LABEL = "It Isn't Shipping"
const STOOD_DOWN_ORDER_RECEIPT = 'Stood down 1 order'
const STAND_DOWN_ORDER_LABEL = 'Stand down this order'
/* A STAND-DOWN ENDS THE HOLD ON THE COPIES AN ORDER STILL OWED, open or shipped. Words drawn before the press
   name the act (`endsHoldOf`), since the copies are still held. A receipt says what it did (`notHeldOf`).
   Neither says that they can be sent: TCGplayer may still count them. */
const ITS_COPIES_NOT_HELD = 'Its copies are no longer held for this order.'
const THEIR_COPIES_NOT_HELD = 'Their copies are no longer held for these orders.'
/** The receipt's sentence for this many stood-down orders. */
const notHeldOf = (orders: number): string => (orders === 1 ? ITS_COPIES_NOT_HELD : THEIR_COPIES_NOT_HELD)
/** Before the press: what standing down this many orders does to their copies. */
const endsHoldOf = (orders: number): string => `Ends the hold on ${orders === 1 ? 'its' : 'their'} copies.`
/** A stand-down puts a copy that no send counts back on offer, so a card that has left the box would be
 *  offered again. `press` names the control where "this" would not. */
export const onlyIfBoxed = (cards: number, press = 'this'): string => `Use ${press} only if the ${cards === 1 ? 'card is' : 'cards are'} still in the box.`
const STAND_DOWN_REASON_LABEL: Readonly<Record<OrderCloseReason, string>> = { not_shipping: 'Canceled or Refunded', order_not_shipping: 'Canceled or Refunded', shipped_elsewhere: 'Already Shipped' }

/** The label of a hand fill's button: "Shipped This by Hand" (a figure of 1 reads "This"), "Already Sent It" for a copy sold apart. */
function fillLabel(reason: OrderFillReason, owed: number): string {
  if (reason === 'sold_separately') return owed === 1 ? 'Already Sent It' : `Already Sent These ${owed}`
  return owed === 1 ? 'Shipped This by Hand' : `Shipped These ${owed} by Hand`
}

/** The label of a stand-down press that names a count of orders ("Stand Down 2 Orders"). */
const standDownLabel = (n: number, noun: 'Order' | 'Shipped Order' | 'Shipped or Completed Order'): string => `Stand Down ${countOf(n, noun)}`

/** The noun for a set of orders that TCGplayer calls gone (`isGoneAtFeed`): "completed" is said where one is counted. */
const goneNoun = (rows: readonly OrderRow[]): 'Shipped Order' | 'Shipped or Completed Order' =>
  rows.every((row) => isShipped(row.status)) ? 'Shipped Order' : 'Shipped or Completed Order'

/** A pull is recorded: it becomes the newest standing pull, taking the rank from the one before it. */
function notePull(note: PullNote): void {
  /* Every receipt before this one stops offering Undo: a toast's Undo reaches only the newest reversible write. */
  for (const older of hubState().pulls) if (older.receipt !== undefined) clearToastAction(older.receipt)
  setHub((current) => ({ pulls: [...current.pulls.filter((one) => one.target.cid !== note.target.cid), note] }))
}

/** Pulls whose reversal this screen has queued or sent from a toast or `U`, until it answers. The walk's own reversals
 *  are the line's (`walkReversalHeld`). */
const reversalsHeld = new Set<string>()

/** Is a reversal of this copy already queued or out, by any route? */
const reversalHeld = (cid: string): boolean => reversalsHeld.has(cid) || walkReversalHeld(cid)

/** The toasts of failed Undos, by cid. Each may still offer that pull's Undo again. */
const retryToasts = new Map<string, readonly number[]>()

/** The cards whose Undo was finally refused: their pulls are dropped, and their sales still stand. */
const refusedUndos = new Set<string>()

/** A pull is no longer standing, undone by any route or finally refused: the pull before it takes the rank back, and
 *  neither its receipt nor a failed Undo's toast keeps an Undo. */
function forgetPull(cid: string): void {
  const gone = hubState().pulls.find((one) => one.target.cid === cid)
  if (gone?.receipt !== undefined) clearToastAction(gone.receipt)
  for (const id of retryToasts.get(cid) ?? []) clearToastAction(id)
  retryToasts.delete(cid)
  setHub((current) => ({ pulls: current.pulls.filter((one) => one.target.cid !== cid) }))
}

/** A sale was undone, by any route: the words that say so take the place of the older ones about that copy, and the
 *  pull is no longer standing. A refused Undo never comes here, since that sale stands. */
function sayUndone(cid: string, title: string, body: string): void {
  toastOnce({ kind: 'ok', icon: 'undo', title, body, about: saleAbout(cid) })
  refusedUndos.delete(cid)
  forgetPull(cid)
}

/** The walk holds each copy as it was before its sale. The pull this screen recorded holds the sale's own time
 *  (`state_at`), which an Undo names. */
function soldTarget(target: PullTarget): PullTarget {
  return hubState().pulls.find((one) => one.target.cid === target.cid)?.target ?? target
}

/** A reversal failed: its toast says so. A final refusal drops the pull, because a second press gets the same answer. */
function sayUndoFailed(err: unknown, trouble: Failure, target: PullTarget, place: string, name: string): void {
  const said = toastOnce({ ...undoFailureToast(err, trouble, { label: 'Undo', onPress: () => undoFromReceipt(target, place, name) }), about: saleAbout(target.cid) })
  /* A final refusal's toast offers no press, so it is not one of `retryToasts`. */
  if (isFinalUndoRefusal(trouble)) {
    refusedUndos.add(target.cid)
    forgetPull(target.cid)
  } else retryToasts.set(target.cid, [...(retryToasts.get(target.cid) ?? []), said])
}

/** The newest pull that still stands, unless its reversal is already queued or out. While it is held `U` waits, so it
 *  never queues a second reversal of one copy and never reaches past the held pull to an older one. */
function newestUndoablePull(): PullNote | null {
  const newest = hubState().pulls.at(-1)
  if (newest === undefined || reversalHeld(newest.target.cid)) return null
  return newest
}

/** A receipt toast's own Undo reaches only the newest reversible write (`docs/specs/undo.md` §3): a newer pull takes
 *  the control off the older receipts (`notePull`), and a press on one already reversing queues nothing. A sale still
 *  queued or out is not yet a pull that stands, so a receipt pressed behind it still queues its reversal behind
 *  that write. */
function undoFromReceipt(target: PullTarget, place: string, name: string): void {
  const newest = hubState().pulls.at(-1)
  const held = reversalHeld(target.cid)
  if (!held && newest?.target.cid === target.cid) {
    void undoFromToast(target, place, name)
    return
  }
  /* A PRESS THAT CAN SEND NOTHING SAYS WHY: the press has already dismissed the toast that offered it. */
  const why = held
    ? 'An undo of this card is already waiting.'
    : newest !== undefined && hubState().pulls.some((one) => one.target.cid === target.cid)
      ? `Only the newest sale can be undone. Undo the sale of ${newest.name} first.`
      : 'That sale can no longer be undone from here.'
  toastOnce({ kind: 'refusal', title: 'Nothing was sent', body: `${name}, ${place}. ${why}`, about: saleAbout(target.cid) })
}

/** The undo, pressed on a toast after the hub may have unmounted. It sends the target and
 *  nothing else — the server finds whoever holds that card — and bumps the hub so any
 *  mounted screen re-reads. */
function undoFromToast(target: PullTarget, place: string, name: string): Promise<void> {
  /* A WALK THAT HOLDS THIS SALE REVERSES IT THROUGH ITS LINE, as its own Undo does: with its refresh list, and its row
     hears the answer. Its write (`onWalkUndo`) takes the busy lock and says the result. */
  if (undoWalkRecorded(target)) return Promise.resolve()
  /* The lock lives on the HUB, not in a component: the toast outlives the list, and whichever hub
     is mounted by the time the undo answers must see every Pull disabled until it does. It is taken now, while
     the undo waits for its turn in the walk's line, so nothing else starts beside it. */
  setHub({ busy: `undo/${target.cid}` })
  reversalsHeld.add(target.cid)
  /* THE WALK'S LINE, so this write never runs beside a sale that is still queued or out. */
  return inWalkLine(() => undoPullNow(target, place, name))
}

async function undoPullNow(target: PullTarget, place: string, name: string): Promise<void> {
  try {
    await afterWrite(() => undoPull([target]))
    sayUndone(target.cid, 'Pull undone', undoneSaid(place, name))
  } catch (err) {
    /* FINDING #8 (the Opus review round): `pull_not_recorded` means the ledger no longer
     * holds this pull — it was already reversed some other way (the server's own message
     * names #/inventory as one) — never a failure this press could retry its way out of.
     * The old "not put back" refusal was actively wrong here: the card WAS already back. */
    if (describeFailure(err).code === PULL_NOT_RECORDED) {
      sayUndone(target.cid, 'Already undone', alreadyUndoneSaid(place))
    } else {
      sayUndoFailed(err, undoFailure(err, place, name), target, place, name)
    }
  } finally {
    /* No walk holds this sale, so no walk heard the reply: the mounted one reads its places again. A lost press may have
       put the card back too. */
    rereadWalk()
    reversalsHeld.delete(target.cid)
    /* A final refusal has already dropped the pull from `pulls` (above), so `U` moves to the pull before it; a refusal that may pass (a 5xx, a network error) keeps it, and it is still the one `U` reverses next. */
    setHub({ busy: null })
  }
}

type PullHandler = (order: OrderRow, line: ResolvedLine, pick: PickRow, target: PullTarget) => void

/* D113's three. They travel the same prop chain as `onPull` and for the same reason: the hub owns
   every write on this screen, so the busy lock, the toast and the re-read are in one place and a
   row cannot half-refresh the list it is drawn from. */
type FillHandler = (order: OrderRow, line: ResolvedLine, count: number, reason: OrderFillReason) => void
type KindHandler = (order: OrderRow, line: ResolvedLine, kind: 'sealed' | 'accessory' | null) => void
type StandDownHandler = (rows: readonly OrderRow[], reason: OrderCloseReason) => void
type CloseLineHandler = (order: OrderRow, line: ResolvedLine, reason: OrderCloseReason) => void
type ReopenHandler = (order: OrderRow, sku: string, name: string, reason: OrderCloseReason | null) => void
/** A hand fill refused because the line was already closed: the line as it stood at the press, the order's recorded
 *  count then, and the failure. */
type RefusedLine = { readonly was: ResolvedLine; readonly recorded: number; readonly failure: Trouble }

const reopenLabel = (name: string): string => `Reopen ${name}`

/** Answers true where the store refused the plain reversal as built on, so the row asks whether the card is here. */
type PutBackHandler = (card: InventoryCard, stillHere: boolean) => Promise<boolean>

const PUT_BACK_LABEL = 'Put Back'
const STILL_HERE_LABEL = 'This Card Is Still Here'

/** THE COPIES PULLED FOR ANY LINE THAT IS NOT GOING OUT (`unshippingLines`), by capture id (`progress.copies`): sold
 *  cards the store read must keep, so each can be named and put back. */
function putBackCopiesOf(payload: OrdersPayload | null): { readonly skus: string[]; readonly captures: string[] } {
  const skus = new Set<string>()
  const captures: string[] = []
  for (const order of payload?.orders ?? []) {
    for (const row of unshippingLines(order)) {
      if (row.copies.length === 0) continue
      skus.add(row.sku)
      captures.push(...row.copies)
    }
  }
  return { skus: [...skus], captures }
}

/* ---- the selection, mirrored in the hash ----------------------------------------------------- */

/** THE INBOUND LINK — `#/orders?order=<order key>`, READ HERE AND WRITTEN ELSEWHERE.
 *
 *  A caller that knows WHICH ORDER but not WHOSE links with this: `CardLocations`' wanted
 *  pill is the first. `ResolvedLine.order_key` is the store key, `source:number`, and is the
 *  value to pass. `groupForOrderKey` matches it first, then a bare order number when exactly
 *  one buyer holds it. A bare number two buyers share opens neither and the screen says so
 *  (`isSharedOrderNumber`), because a guess would open the wrong buyer.
 *
 *  A link that names an order, buyer or search opens with Show empty and no buyer held back,
 *  so the row it names is listed, done or open (read once at mount, `restAtMount`).
 *
 *  This screen does not write it: the selection is a BUYER, so what it mirrors back is
 *  `?buyer=`. Both are read, `?buyer=` first (D193). */
const ORDER_PARAM = 'order'
/** THE SELECTION — `#/orders?buyer=<group key>`, read live through the view state, so Back and a
 *  typed URL both select (FLT-11). Written with `replaceState` (`patchViewQuery`), so stepping
 *  through twenty buyers leaves one history entry. */
const BUYER_PARAM = 'buyer'
/** WALK MODE (the owner's ruling, 2026-09-24: "look at how much space is wasted by stuff i dont
 *  need to see when im in the order walk"). `?walk=1` while a buyer is walked. Under 1000px of
 *  column, everything the walk does not need folds into one line and a thin card row. It is
 *  in the URL, so entering and leaving it is a navigation (D313), and Back leaves it. */
const WALK_PARAM = 'walk'
/** A square the filter bar's own height, so the bar stays one line of one height (UX-217). */
const BAR_SQUARE: CSSProperties = { width: 'var(--bn-control-h)', height: 'var(--bn-control-h)' }

/** Walk one buyer: select them and enter walk mode. A NEW history entry the first time, so Back
 *  leaves the walk. Already walking, a new buyer replaces the entry. */
function walkTo(buyerKey: string): void {
  const hash = window.location.hash
  const at = hash.indexOf('?')
  const query = new URLSearchParams(at === -1 ? '' : hash.slice(at + 1))
  /* ONLY WHERE WALK MODE DRAWS ANYTHING: under 1000px of column. A desk selection writes no
     `walk=1`, so a link copied at the desk does not open walk mode on a phone (review, round 3).
     The column is read once, at the press, the same edge `Orders.css` asks. */
  const column = document.querySelector('.orders-body')?.getBoundingClientRect().width ?? 0
  if (query.get(WALK_PARAM) === '1' || column >= 1000) {
    patchViewQuery({ [BUYER_PARAM]: buyerKey, [ORDER_PARAM]: null })
    return
  }
  query.set(BUYER_PARAM, buyerKey)
  query.delete(ORDER_PARAM)
  query.set(WALK_PARAM, '1')
  window.location.hash = `#/orders?${query.toString()}`
}

/** Hands the walk line to the page header, which draws it (the header is the hub's). */
function WalkLinePublisher({ words }: { readonly words: readonly string[] | null }) {
  const sig = words === null ? null : words.join('\n')
  useEffect(() => {
    setHub({ walkLine: sig === null ? null : sig.split('\n') })
    return () => setHub({ walkLine: null })
  }, [sig])
  return null
}


/* ---- the copy map: where a card's copies are, ranked by density ---------------------------- */

/* THE MAP RANKS, IT NEVER PICKS (the owner's ruling, 2026-09-03).
 *
 * A line's copies — EVERY copy the store holds of that card, not only the ones the resolver
 * offered — are grouped into the boxes that hold them and, inside a box, into the sections they
 * sit in. The box holding the most copies OF THIS CARD leads and is marked as the stop worth
 * walking to; ties break to the lower box number, and sections rank the same way one register
 * down. NOTHING IS PRESELECTED and nothing is hidden: every copy is drawn beneath the map, in the
 * map's own order, with its own Pull — including the ones in far boxes, including a copy another
 * open order was offered, and including a copy the ledger has already recorded, which is drawn,
 * marked and left untakeable.
 *
 * THE RANK IS OVER FREE COPIES, not over copies held. A box holding three copies of which two are
 * already recorded against somebody is a worse stop than a box holding two nobody is counting on,
 * and a recommendation that walked you to the first would be recommending a wasted trip. The held
 * count is still drawn on the block — it is a true thing about that drawer — it just does not get
 * a vote. */

/** One copy on a line's map. A resolver pick and a card found in the store snapshot are the same
 *  shape here, because they are the same object: a card, in a drawer, that can be taken. */
type LineCopy = {
  readonly key: string
  readonly pick: PickRow
  /** This line's own resolver pick — the copy the machine would have reached for. */
  readonly offered: boolean
  /** Another open order was offered this one. A mark, not a lock (see `Claims`). */
  readonly claimedBy: string | null
  /** Already recorded against a line in the ledger. Drawn, marked, and NOT pressable. */
  readonly spokenFor: string | null
  /** Pressable: aimable from this line, and not already recorded against somebody. */
  readonly takeable: boolean
  /** Takeable AND nobody else is counting on it — what the density rank is over. */
  readonly free: boolean
}

/** A copy is takeable when this line can be aimed at it and nothing has spoken for it. */
function takeableOf(line: ResolvedLine, pick: PickRow): boolean {
  return pick.held_by === null && aimOf(line, pick) !== null
}

/** The union: this line's picks, then every on-hand copy of the same sku the store holds. Deduped
 *  on box+index, the resolver's own row winning — it is the one carrying `held_by`. */
function copiesOf(line: ResolvedLine, store: StoreCopies | null, claims: Claims): LineCopy[] {
  const byKey = new Map<string, LineCopy>()
  const add = (pick: PickRow, offered: boolean) => {
    const key = copyKeyOf(pick)
    if (byKey.has(key)) return
    const spokenFor = pick.held_by?.order ?? null
    const claimedBy = offered ? null : (claims.get(key) ?? null)
    const takeable = takeableOf(line, pick)
    byKey.set(key, { key, pick, offered, claimedBy, spokenFor, takeable, free: takeable && claimedBy === null })
  }
  for (const pick of line.picks) add(pick, true)
  for (const pick of store?.get(line.sku) ?? []) add(pick, false)
  return [...byKey.values()]
}

type MapSection = {
  readonly key: string
  readonly label: string
  readonly total: number
  readonly free: number
}

/** One box on a line's map: what it holds of THIS card, and where inside it. */
type MapStop = {
  readonly key: string
  readonly title: string
  readonly name: string | null
  readonly box: number | null
  readonly pooled: boolean
  readonly total: number
  readonly free: number
  readonly spoken: number
  readonly sections: MapSection[]
  readonly copies: LineCopy[]
}

type CopyMap = {
  readonly stops: MapStop[]
  /** Every copy, in the map's order — the order the rows beneath the map are drawn in. */
  readonly copies: LineCopy[]
  readonly total: number
  readonly free: number
}

/** Densest first, ties to the lower box number, a pooled bucket always last — it is a count
 *  rather than a place (D24), so it can never be a stop on a walk. */
function byDensity(a: { pooled: boolean; free: number; total: number; box: number | null }, b: typeof a): number {
  if (a.pooled !== b.pooled) return a.pooled ? 1 : -1
  if (a.free !== b.free) return b.free - a.free
  if (a.total !== b.total) return b.total - a.total
  return (a.box ?? Number.MAX_SAFE_INTEGER) - (b.box ?? Number.MAX_SAFE_INTEGER)
}

/** The slot a hand counts to (D58), falling back to the store key where the card has left the
 *  box and has no slot. Only ever an ORDER, never drawn. */
function walkOrderOf(pick: PickRow): number {
  return pick.place.slot ?? pick.index
}

function buildCopyMap(line: ResolvedLine, store: StoreCopies | null, claims: Claims): CopyMap {
  type SectionDraft = { key: string; label: string; section: number | null; total: number; free: number; copies: LineCopy[] }
  type StopDraft = {
    key: string
    title: string
    name: string | null
    box: number | null
    pooled: boolean
    total: number
    free: number
    spoken: number
    sections: Map<string, SectionDraft>
  }

  const drafts = new Map<string, StopDraft>()
  for (const copy of copiesOf(line, store, claims)) {
    const pick = copy.pick
    const place = pick.place
    /* A POOLED COPY HAS NO POSITION (D24): its `box`/`index` are the store key, so it is bucketed
       by game and never drawn as a drawer to walk to. */
    const pooled = place.label === null
    const key = pooled ? `pooled/${place.game ?? ''}` : `box/${pick.box}`
    let stop = drafts.get(key)
    if (stop === undefined) {
      stop = {
        key,
        title: pooled ? (text(place.game_display) ? place.game_display : 'Pooled') : boxTitle(place.box_name, pick.box),
        name: pooled ? 'no position' : (text(place.box_name) ? place.box_name : null),
        box: pooled ? null : pick.box,
        pooled,
        total: 0,
        free: 0,
        spoken: 0,
        sections: new Map(),
      }
      drafts.set(key, stop)
    }
    stop.total += 1
    if (copy.free) stop.free += 1
    if (copy.spokenFor !== null) stop.spoken += 1

    const section = pooled ? null : place.section
    const sectionKey = section === null ? 'none' : `s${section}`
    let bucket = stop.sections.get(sectionKey)
    if (bucket === undefined) {
      bucket = {
        key: sectionKey,
        label: section === null ? (pooled ? 'Pooled' : 'No section') : `Section ${section}`,
        section,
        total: 0,
        free: 0,
        copies: [],
      }
      stop.sections.set(sectionKey, bucket)
    }
    bucket.total += 1
    if (copy.free) bucket.free += 1
    bucket.copies.push(copy)
  }

  const stops: MapStop[] = [...drafts.values()]
    .sort(byDensity)
    .map((draft) => {
      const sections = [...draft.sections.values()].sort((a, b) =>
        byDensity(
          { pooled: false, free: a.free, total: a.total, box: a.section },
          { pooled: false, free: b.free, total: b.total, box: b.section },
        ),
      )
      for (const bucket of sections) bucket.copies.sort((a, b) => walkOrderOf(a.pick) - walkOrderOf(b.pick))
      return {
        key: draft.key,
        title: draft.title,
        name: draft.name,
        box: draft.box,
        pooled: draft.pooled,
        total: draft.total,
        free: draft.free,
        spoken: draft.spoken,
        sections: sections.map(({ key, label, total, free }) => ({ key, label, total, free })),
        copies: sections.flatMap((bucket) => bucket.copies),
      }
    })

  const copies = stops.flatMap((stop) => stop.copies)
  return {
    stops,
    copies,
    total: copies.length,
    free: copies.filter((copy) => copy.free).length,
  }
}


/* ---- the figure on a line ------------------------------------------------------------------- */

type LineFigure = { readonly wanted: number; readonly pulled: number; readonly remaining: number }

/** WHAT IS LEFT TO PULL, and never `1 of 3 found` (the owner's ruling, 2026-09-03). The buyer's
 *  original quantity is not a progress denominator on this screen.
 *
 *  THE PULLED COUNT IS THE LEDGER'S, NOT THE RESOLVER'S. `ResolvedLine.fulfilled` is `len(picks)`
 *  — the copies the resolver could OFFER right now — and `outstanding` beside it is the same
 *  arithmetic over that same quantity, so neither can answer "how many have I already taken".
 *  `OrderRow.progress` carries the ledger's own `recorded` per SKU, which is that answer.
 *  (The merge brings `ResolvedLine.recorded`; read it here the moment it lands, and this lookup
 *  goes.) */
function figureOf(order: OrderRow, line: ResolvedLine): LineFigure {
  const progress = order.progress.find((row) => row.sku === line.sku) ?? null
  const wanted = progress?.wanted ?? line.wanted
  const pulled = Math.min(wanted, Math.max(0, progress?.recorded ?? 0))
  return { wanted, pulled, remaining: Math.max(0, wanted - pulled) }
}

/* ======================================================================================= hub */

export function OrdersHub({ stage }: { readonly stage: Stage }) {
  const hub = useHub()
  const payload = hub.payload
  const [held, setFailure] = useState<Trouble | null>(null)
  /** The last read of the list failed. */
  const [listUnread, setListUnread] = useState(false)
  /* A LOST PRESS SAYS WHAT TO LOOK FOR ON THE LIST. While the list cannot be read that cannot be looked for, and the
     answer says so instead. Its own words come back with the next good read. */
  const failure = useMemo(
    () => (held !== null && listUnread && held.from !== 'read' && failureGotNoAnswer(held) ? { ...held, message: LIST_NOT_READ } : held),
    [held, listUnread],
  )
  /* THE STORE'S OWN COPIES, read beside the ledger rather than through it. Null until the first
     read lands and null again if one fails: the map then draws the resolver's picks alone, which
     is what this screen did before the store was read at all. A second read is issued after every
     write for the same reason the ledger is — a pull sells the card, and a sold card must leave
     every other line's map on the same frame it leaves its own. */
  const [store, setStore] = useState<StoreCopies | null>(null)
  /* THE SAME READ, KEPT WHOLE — every `InventoryCard` `getInventoryCopies` answered, keyed by
   *  `box/index`, alongside `store`'s own narrowed `PickRow` shape. `#/orders`' walk pane
   *  (§13, superseding this file's earlier plain `<img>`) needs the FULL card — its own
   *  identity, claims and provenance, the same three groups `#/inventory`'s Details section
   *  reads (`factGroupsOf`, moved to `CardHero.tsx` so both screens share it) — and `store`'s
   *  own `pickOfCard` narrows exactly those fields away. Covers every SKU any open order
   *  names (`skusOf`), which is always a superset of what a walk over open orders can stand
   *  on. */
  const [rawCards, setRawCards] = useState<ReadonlyMap<string, InventoryCard>>(new Map())
  const [storeFailed, setStoreFailed] = useState(false)
  const [localBusy, setBusy] = useState<string | null>(null)
  /* A write pressed here locks from inside; an undo pressed on a toast locks from outside, through
     the hub (`hub.busy`). Either one disables every Pull and both wells. */
  const busy = hub.busy ?? localBusy
  /** What the last press on the well said. `problem` is a paste that could not be read, so nothing was sent. */
  const [pasteNote, setPasteNote] = useState<{ readonly said: string; readonly problem?: boolean } | null>(null)
  const [pasteUnread, setPasteUnread] = useState<readonly UnreadOrder[]>([])
  const [dropped, setDropped] = useState<string[]>([])
  /** The last fetch's receipt. It outlives the well it was pressed from, because the remainder
   *  it names is the reason to press again. */
  const [receipt, setReceipt] = useState<FetchReceiptData | null>(null)
  /** The store's own sheet: fetch, paste and both stand-downs (UX-165, UX-193). */
  const [storeOpen, setStoreOpen] = useState(false)
  /* The Add Orders sheet is the person's own scroll. A stand-down's answer pushes its button down, so where either leaves
     the window the sheet moves only as far as shows them, the answer first. Once for each failure: opening the sheet
     again moves nothing. */
  const shownAnswer = useRef<Trouble | null>(null)
  const showAnswer = useCallback(
    (answer: HTMLDivElement | null) => {
      if (answer === null || shownAnswer.current === failure) return
      shownAnswer.current = failure
      answer.parentElement?.querySelector(':scope > .orders-standdown-row')?.scrollIntoView({ block: 'nearest' })
      answer.scrollIntoView({ block: 'nearest' })
    },
    [failure],
  )

  /* ---------------------------------------------------------- the fetch filter (D91) ---- */

  /** What this device narrows the fetch to. Read from `localStorage` ONCE, on mount: it is a
   *  habit and not a subscription, and re-reading it per render would fight the panel. */
  const [filter, setFilter] = useState<OrderFetchFilter>(() => storedOrderFilter())
  const [pickerOpen, setPickerOpen] = useState(false)
  /** The last window the free preview counted, held so the panel can be drawn without asking
   *  again — and so a press can reuse it if it is fresh enough to be the same window. It is
   *  never a substitute for the preview a press makes: that one is what the fetch is built on. */
  const [vocab, setVocab] = useState<OrdersPreview | null>(null)
  const [vocabBusy, setVocabBusy] = useState(false)
  const [vocabFailure, setVocabFailure] = useState<Failure | null>(null)
  /* The refusal that a fresh TCGplayer sign-in fixes, from the fetch or from the status count, and the one press
     that answers it, on the page and in the sheet. */
  const refusedFetch = failure !== null && needsSignIn(failure.code) ? failure : null
  const countStopped = vocabFailure !== null && needsSignIn(vocabFailure.code)
  const signIn = useSignIn(failure, refusedFetch !== null || countStopped || storeOpen)
  /* A refusal from before a save made elsewhere is not said again (`answeredElsewhere`). */
  const fetchAnswered = refusedFetch !== null && signIn.answeredElsewhere(refusedFetch)
  const expired = fetchAnswered ? null : refusedFetch
  const countAnswered = vocabFailure !== null && countStopped && signIn.answeredElsewhere(vocabFailure)
  /* The count that the sheet's notice answers: the open picker's. */
  const sheetCount = countStopped && !countAnswered && pickerOpen ? vocabFailure : null
  /** The panel, so a press that OPENS it can bring it into view. On a phone the well is taller
   *  than the viewport and the picker lands below the fold, so the ask — which the operator did
   *  not go looking for — would be an answered press that appears to have done nothing. */
  const pickerBox = useRef<HTMLDivElement>(null)

  /** Set to true by the receipt's Stop control, checked between batches of a looped
   *  all-statuses backfill. It never interrupts a call in flight — only the pacing wait and
   *  the next iteration. */
  const stopLoop = useRef(false)
  const [continuingInS, setContinuingInS] = useState<number | null>(null)

  const live = useRef(true)
  const pasteBox = useRef<HTMLTextAreaElement>(null)
  useLeaveWarning(hub.paste.trim() !== '')

  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  /* THE SHARED HOOK (`docs/specs/undo.md` §11.3, UN-10) — the newest pull this screen made
   * that `hub.pulls` still holds. Read live off `hubState()` rather than a closed-over
   * value, the same reason the hook itself keeps a ref: a listener registered once on mount
   * never goes stale; `undoFromToast` is the same function the toast's own Undo button calls,
   * so a key press and a mouse click do exactly the same write. Scoped to the Pull stage — `U`
   * on `#/shipping` does nothing, because nothing is pulled there. Yields to a write already in
   * flight, and NO CLOCK (UN-5): rank, not a deadline — a pull stays in `pulls` until its own undo, by any route,
   * removes it, and then the pull before it is the newest. */
  useUndoHotkey(() => {
    if (stage !== 'pull') return null
    /* `U` UNDOES THE NEWEST PRESS. A sale still in the walk's line is newer than every pull in `pulls` (the server holds them): queued, it is cancelled and the server never hears of it; out, its reversal waits behind it. */
    const sale = newestWalkSale()
    if (sale !== null) return () => undoWalkSale(sale)
    if (hubState().busy !== null) return null
    const pull = newestUndoablePull()
    if (pull === null) return null
    return () => void undoFromToast(pull.target, pull.place, pull.name)
  }, WALK_SHEET)

  /* ONE CALL FOR BOTH HALVES. Every write ends by calling this again, because a pull changes the
     resolution of every OTHER line that wanted the same SKU. */
  const readFailure = useRef<Trouble | null>(null)
  const reread = useCallback(async () => {
    try {
      const answer = await getOrders()
      setHub((was) => ({
        payload: answer,
        arriving: was.arriving === null ? answer.orders.length === 0 : was.arriving,
      }))
      /* A GOOD READ CLEARS ONLY THE FAILURE A READ LEFT. A refused write re-reads too (`afterWrite`), and its sentence
         must stay on screen until the next write or the person moves on. */
      const stale = readFailure.current
      readFailure.current = null
      if (live.current && stale !== null) setFailure((was) => (was === stale ? null : was))
      if (live.current) setListUnread(false)
    } catch (err) {
      if (!live.current) return
      const trouble: Trouble = { ...describeFailure(err), from: 'read' }
      readFailure.current = trouble
      setListUnread(true)
      /* A press's answer stays in its place: the read that follows a lost press fails too, and must not take it off. */
      setFailure((was) => (was === null || was.from === 'read' ? trouble : was))
    }
  }, [])

  /* NO LONGER THE WHOLE STORE (DEBT27, site 1, closed). This used to call
     `getInventory()` — the whole card map — for the reason `copiesOf`'s comment above still
     gives: a line stops drawing picks once it is filled, so the resolver's own picks are not
     the answer, and this screen needs EVERY on-hand copy of a card, including the ones sitting
     in boxes no pick names at all.

     `POST /inventory/copies` is the primitive that debt named and this branch builds: one
     unfiltered store-wide scan (no box guessed at, no box assumed) that DERIVES its own box
     set from what it actually finds, then decorates only those. `server/capture_server.py:
     do_inventory_copies` has the full argument for why that is sound where scoping the WALK
     to "the boxes an order's resolver picks name" is not — a copy in a box no pick names is
     the ordinary case this feature exists for, and that idea is exactly what was rejected.

     SEQUENCED AFTER `reread`, NOT RACED WITH IT, which is the one thing that changed about the
     shape of this call rather than what it fetches. The old whole-store fetch needed nothing
     from the ledger and so raced it; this one needs the SKUs `reread` just found, off
     `hubState().payload` rather than this render's own `payload` — reading the module's
     state directly rather than a closure lets every call site below, run from inside a
     `void (async () => ...)` body that has already `await`ed a fresh `reread()`, see that
     fresh answer regardless of whether React has re-rendered this component yet. */
  const rereadStore = useCallback(async () => {
    const held = putBackCopiesOf(hubState().payload)
    const skus = [...new Set([...skusOf(hubState().payload), ...held.skus])]
    if (skus.length === 0) {
      /* Nothing open owes a copy and no line holds one to put back, so there is nothing to widen — an empty map draws
         exactly what the resolver's own picks would have drawn alone, same as a failed fetch below except that this is
         not a failure. */
      if (live.current) {
        setStore(indexStore({ cards: {} }))
        setRawCards(new Map())
        setStoreFailed(false)
      }
      return
    }
    try {
      const inventory = await getInventoryCopies(skus, held.captures)
      if (!live.current) return
      setStore(indexStore(inventory))
      setRawCards(new Map(Object.values(inventory.cards).map((card) => [`${card.box}/${card.index}`, card])))
      setStoreFailed(false)
    } catch {
      if (!live.current) return
      /* DROPPED RATHER THAN KEPT. A stale card map after a pull would draw a copy that has left
         the box as one you can still reach for, and a map that is quietly wrong is worse than a
         map that is quietly narrow. */
      setStore(null)
      setRawCards(new Map())
      setStoreFailed(true)
    }
  }, [])

  /* EVERY WRITE'S RE-READ (`afterWrite`, D73): both reads, in this order, each started when a write is answered and never
     awaited, so a refused write and a succeeded one leave the screen as the store has it. */
  useRereadOnWrite(async () => {
    await reread()
    await rereadStore()
  })

  useEffect(() => {
    void (async () => {
      /* SEQUENCED: `rereadStore` reads its SKUs off the ledger `reread` just fetched, so it
         must run after — see `rereadStore`'s own comment. On the very first mount there is no
         payload yet at all, and racing them (the old shape) would have sent this call with an
         empty SKU set every time. */
      await reread()
      await rereadStore()
    })()
  }, [reread, rereadStore])

  /* ---------------------------------------------------------------------- orders arrive */

  /* THE PASTE IS PROJECTED BEFORE IT IS SENT, and the projection is `orderPaste.ts`'s alone. What
     was DROPPED is drawn beside the press, because a silent strip is indistinguishable on screen
     from a feed that never carried the field. */
  const onRead = () => {
    const reading = readPaste(hub.paste)
    if (!reading.ok) {
      /* The older press's answer goes, so one answer stands. A read of the list that still fails answers no press, and
         is said. */
      setFailure(readFailure.current)
      setPasteNote({ said: reading.problem, problem: true })
      setPasteUnread([])
      setDropped([])
      return
    }
    /* Every order refused: nothing is sent, so nothing is said of what did not leave the browser. */
    if (reading.orders.length === 0) {
      setFailure(readFailure.current)
      setPasteNote({ said: 'No order added.' })
      setPasteUnread(reading.refused)
      setDropped([])
      return
    }
    setPasteNote(null)
    setPasteUnread(reading.refused)
    setDropped(reading.dropped)
    void (async () => {
      setBusy('ingest')
      setFailure(null)
      try {
        const done = await afterWrite(() => ingestOrders(reading.orders))
        if (!live.current) return
        /* A refused or unread order's text stays in the box; sending the stored ones again changes nothing. */
        if (reading.refused.length === 0 && (done.unread ?? []).length === 0) setHub({ paste: '' })
        /* `wrote_nothing` is the honest answer to "did that work" for a second identical paste. */
        setPasteNote({ said: done.summary })
        setPasteUnread([...reading.refused, ...(done.unread ?? [])])
      } catch (err) {
        if (!live.current) return
        const trouble = noAnswerFailure(err, () => unconfirmedListRead('paste'))
        const each = refusalByOrder(trouble.message, reading.orders.map((one) => one.number))
        const said =
          trouble.code === 'order_key_invalid'
            ? colonSourceRefusal(trouble)
            : each === null
              ? trouble
              : { ...trouble, title: 'No order added. Nothing was written.', message: '', reasons: each }
        setFailure({ ...said, from: 'add', press: 'read the paste' })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /** A wait between batches that a Stop press can cut short — polled at 250ms rather than a
   *  single `setTimeout`, so the loop notices `stopLoop` mid-pause instead of firing one more
   *  call it was already told to abandon. */
  const paceWait = async (seconds: number) => {
    const until = Date.now() + seconds * 1000
    while (Date.now() < until && !stopLoop.current && live.current) {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setContinuingInS(left)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    setContinuingInS(null)
  }

  /* THE FETCH ENTERS THROUGH THE SAME ONE DOOR THE PASTE DOES: `POST /orders/fetch` answers
     exactly the body the ingest accepts. Free, and it stores no order by itself.

     TWO SHAPES, ONE PRESS EACH (`D193`). A DEVICE THAT HAS NEVER
     NARROWED THE PICKER (`filter.statuses === null`) SKIPS THE PREVIEW ENTIRELY and asks for
     `all_statuses` with `skip_known` — the ordinary press, after the owner's ruling that a
     one-time full backfill (`LastTwoYears`, every status, skip-known) is followed forever after
     by an all-statuses append. It LOOPS while the wire reports `remaining > 0`, naming buyers
     the ledger did not already have along the way (`nameOrders`), and paces itself between
     batches so this account's own rate limit is not what answers next. A device that HAS
     narrowed the picker keeps the original preview → intersect → fetch shape, one call, exactly
     as it always has. */
  const runFetch = (range?: string, using: OrderFetchFilter = filter) => {
    stopLoop.current = false
    void (async () => {
      setBusy('fetch')
      setFailure(null)
      setPasteNote(null)
      setPasteUnread([])
      setDropped([])
      setReceipt(null)
      setContinuingInS(null)
      /* Read the previous check BEFORE this one is written, and hold it: it is what "new since"
         is measured against. */
      const previous = readLastCheck()
      /* True only while a second or later batch is being asked: that refusal is the batch's alone. */
      let askingNext = false
      /* True only while TCGplayer is being asked: a refusal then means no order of that call came. */
      let askingOrders = false
      try {
        if (using.statuses === null) {
          /* ---- the all-statuses, skip-known backfill: no preview, and it loops ---- */
          let batches = 0
          let detailedTotal = 0
          /* The first batch's figure alone: a later batch also counts the orders this press just stored. */
          let skippedKnown = 0
          let ingestTotal = 0
          let namedTotal = 0
          let remaining: number | null = null
          let at = Date.now()
          const unread = new Map<string, UnreadOrder>()
          for (;;) {
            askingNext = batches > 0
            askingOrders = true
            const batch = await fetchOrderBatch({
              range,
              storeOrders: (orders) => ingestOrders(orders),
              nameBuyers: (names) => nameOrders(names),
              /* Asked after each call, so only the fetch itself counts as asking TCGplayer for orders. */
              going: () => {
                askingNext = false
                askingOrders = false
                return live.current
              },
            })
            if (batch === null) return
            const { found, written, named } = batch
            batches += 1
            at = Date.now()
            const counted = found as OrdersFetched & FetchCounts
            const detailed = wireCount(counted.detailed) ?? found.orders.length
            detailedTotal += detailed
            if (batches === 1) skippedKnown = wireCount(counted.skipped_known) ?? 0
            if (written !== null) ingestTotal += written.added + written.changed
            /* A later batch that reads an order takes it off the list. */
            for (const one of found.orders) unread.delete(one.number)
            for (const one of [...(found.unread ?? []), ...(written?.unread ?? [])]) unread.set(one.number, one)
            namedTotal += named?.named ?? 0
            remaining = wireCount(counted.remaining)
            /* A LIVE RECEIPT, DRAWN AFTER EVERY BATCH — not only at the end. The loop can run for
               several minutes on a real backfill and a receipt that appeared only on completion
               would look, for that whole time, exactly like a press that had done nothing. */
            setReceipt({
              at,
              previous,
              windowTotal: null,
              matched: null,
              asked: null,
              absent: [],
              newSince: null,
              detailed: detailedTotal,
              skippedKnown: skippedKnown > 0 ? skippedKnown : null,
              remaining,
              fetched: detailedTotal,
              ingest:
                ingestTotal > 0
                  ? { added: ingestTotal, changed: 0, unchanged: 0, total: ingestTotal, wrote_nothing: false, summary: '', keys: [] }
                  : null,
              batches,
              named: namedTotal,
              continuingInS: null,
              unread: [...unread.values()],
              range,
              rereads: false,
            })
            if (remaining === null || remaining <= 0 || stopLoop.current) break
            /* NO PROGRESS, NO NEXT BATCH: a batch that read or stored nothing because it could not
               would be asked for again and again. */
            const blocked = (found.orders.length === 0 && (found.unread?.length ?? 0) > 0) || written?.total === 0
            if (blocked) break
            /* PACED, NOT FREE-WHEELING. The 120/min budget `MAX_ORDERS` argues for is a search-page
               plus per-order detail cost; the pause is sized off what THIS batch actually cost, so
               a small batch does not wait as long as a big one and neither ever waits past a
               minute. */
            /* A batch that could not read an order may have met the rate limit, so it waits the whole minute. */
            const pace =
              (found.unread?.length ?? 0) > 0
                ? 60
                : Math.min(60, Math.ceil((Math.ceil((wireCount(counted.matched) ?? 0) / 25) + detailed) / 2))
            await paceWait(Math.max(0, pace))
            if (stopLoop.current || !live.current) break
          }
          writeLastCheck({ at, matched: null, statuses: null, range }, { read: detailedTotal, remaining, unread: unread.size })
          /* A fetched batch can bring an order naming a SKU never asked about before: both reads run. */
          rereadNow()
          return
        }

        /* ---- the narrowed path: preview, intersect, one fetch — unchanged from before ---- */
        /* ONE PRESS, TWO CALLS, AND THE SECOND ONE IS NOT A QUESTION. D91 made the wire refuse
           a fetch that names no statuses — `statuses_required` — on the argument that this
           account's window holds hundreds of orders and one press taking all of them is what
           never worked. The owner ruled the two-press flow out: *"why would it ever say 1 of 3
           found"*, and the press asks and takes in the same gesture.

           The detail cap is unchanged and is not what this works around: a press still details
           at most its limit and reports `remaining`, which the receipt below already draws with
           the control to take the next batch. */
        askingOrders = true
        const seen = await previewOrders(range)
        askingOrders = false
        if (live.current) setVocab(seen)
        const inWindow = seen.by_status.map((row) => row.status)
        if (inWindow.length === 0) {
          if (!live.current) return
          setPasteNote({ said: 'TCGplayer returned no orders in this window.' })
          setBusy(null)
          return
        }
        /* THE OPERATOR'S TICK LIST, INTERSECTED WITH WHAT THIS WINDOW ACTUALLY HOLDS. Asking
           for a status no order carries is not an error on the wire — it matches nothing and
           costs a walk — but it is a fact worth reporting, so what falls out is kept and drawn
           rather than dropped. */
        const wanted = using.statuses
        const statuses = (wanted === null ? inWindow : inWindow.filter((one) => wanted.includes(one))).slice(0, 50)
        const absent = wanted === null ? [] : wanted.filter((one) => !inWindow.includes(one))
        /* A WINDOW WITH NO TICKED STATUS IS STILL ASKED. A held order may have moved to an unticked
           one, and only the server holds the ledger. The ticked list is what it is asked with. */
        const asking = statuses.length > 0 ? statuses : (wanted ?? []).slice(0, 50)
        if (asking.length === 0) {
          if (!live.current) return
          /* NOTHING IS FETCHED AND THE REASON IS THE FILTER, said in those words. The wire would
             refuse an empty `statuses` with `statuses_required`, which is a true sentence about
             a body and a useless one about a choice the operator made on this screen. */
          setPasteNote({ said: 'Nothing to fetch — every status is unticked. Open Statuses and tick one.' })
          setBusy(null)
          return
        }
        const runOne = async (): Promise<void> => {
          askingOrders = true
          const found = await fetchOrders({
            statuses: asking,
            ...(using.skipKnown ? { skip_known: true } : {}),
            ...(range === undefined ? {} : { range }),
          })
          askingOrders = false
          if (!live.current) return
          /* The four counts the merge brings on `OrdersFetched` — see `FetchCounts` above. Absent
             on this branch's wire, and each absence omits its clause rather than drawing a zero. */
          const counted = found as OrdersFetched & FetchCounts
          const matched = wireCount(counted.matched)
          const at = Date.now()
          const written = found.orders.length === 0 ? null : await ingestOrders(found.orders)
          if (!live.current) return
          /* THE COMPARISON IS ONLY DRAWN WHERE THE QUESTION DID NOT CHANGE. Two `matched` figures
             taken under different status filters are counts of different things, and subtracting
             them would put a confident "12 new" under a press that merely narrowed. */
          const comparable = previous?.range === range && sameScope(previous?.statuses ?? null, wanted)
          setReceipt({
            at,
            previous,
            windowTotal: wireCount(seen.total),
            matched,
            asked: wanted === null ? null : statuses,
            absent,
            newSince:
              comparable && matched !== null && previous?.matched != null
                ? Math.max(0, matched - previous.matched)
                : null,
            detailed: wireCount(counted.detailed),
            skippedKnown: wireCount(counted.skipped_known),
            remaining: wireCount(counted.remaining),
            fetched: found.orders.length,
            ingest: written,
            batches: null,
            named: null,
            continuingInS: null,
            unread: [...(found.unread ?? []), ...(written?.unread ?? [])],
            range,
            rereads: !using.skipKnown,
          })
          writeLastCheck(
            { at, matched, statuses: wanted, range },
            {
              read: wireCount(counted.detailed) ?? found.orders.length,
              remaining: wireCount(counted.remaining),
              unread: (found.unread ?? []).length + (written?.unread ?? []).length,
            },
          )
        }
        await runOne()
        if (!live.current) return
        /* RE-READ EITHER WAY. A fetch that brought nothing new still refreshes a ledger another
           device may have moved. */
        rereadNow()
      } catch (err) {
        /* A fetch that failed part way may have ingested batches already. */
        rereadNow()
        if (!live.current) return
        const trouble = noAnswerFailure(err, () => unconfirmedListRead('fetch', fetchPress(range)))
        /* A lost answer keeps its own words. A refusal of the call to TCGplayer says what came: the server's remedy stays,
           and its "Nothing was read" goes, untrue under a receipt of orders read and said by the title elsewhere. A
           sign-in refusal is titled by `SignInNotice`. */
        const said =
          !askingOrders || trouble.title !== undefined
            ? trouble
            : askingNext
              ? {
                  ...trouble,
                  ...(needsSignIn(trouble.code) ? {} : { title: 'The earlier orders came in' }),
                  message: trouble.message.replace(NOTHING_WAS_READ, ''),
                }
              : needsSignIn(trouble.code)
                ? trouble
                : fetchRefusal(trouble, fetchPress(range))
        setFailure({ ...said, from: 'add', fetched: true, range, press: fetchPress(range) })
      } finally {
        if (live.current) {
          setBusy(null)
          setContinuingInS(null)
        }
      }
    })()
  }

  /** The Stop control on the receipt — cuts the all-statuses loop between batches, never a call
   *  already in flight. */
  const onStopFetch = () => {
    stopLoop.current = true
  }

  /** Only the two-years control names a `range`. "Fetch the next batch" passes its receipt's, so it
   *  goes on in the same window. */
  const onFetch = (range?: string) => runFetch(range)
  /* A receipt beside it means an earlier batch of this press was read. */
  const stoppedFetch = `no ${receipt === null ? '' : 'more '}orders were read`
  /* With the Add Orders sheet closed, nothing it holds is on the page, so the sentence says where it is. A list with no
     order has no way into the sheet: it draws its own fetch button and paste box. */
  const pageFailure = fetchAnswered
    ? null
    : failure?.press !== undefined && !storeOpen && (payload?.orders.length ?? 0) > 0 && failure.message.includes(failure.press)
      ? { ...failure, message: `Open Add Orders. ${failure.message}` }
      : failure
  const fetchTrouble =
    expired === null ? (
      <OrdersTrouble failure={pageFailure} />
    ) : (
      <SignInNotice
        signIn={signIn}
        stopped={stoppedFetch}
        code={expired.code}
        detail={expired.message}
        compact={false}
        again={
          <Button size="sm" variant="primary" icon="refresh" disabled={busy !== null} onClick={() => onFetch(expired.range)}>
            {fetchPress(expired.range)}
          </Button>
        }
      />
    )

  /* ------------------------------------------------------- the filter's own free read ---- */

  /** Count the window by status. FREE, and it details nothing — `writes_nothing: true` comes
   *  back on the answer. Called when the panel is opened and on its retry, never on a timer:
   *  it is fifteen search pages on this account's three-month window, which is cheap enough to
   *  press and not cheap enough to poll. */
  const { reset: resetSignIn } = signIn
  const loadVocabulary = useCallback(() => {
    resetSignIn()
    setVocabBusy(true)
    setVocabFailure(null)
    void (async () => {
      try {
        const seen = await previewOrders()
        if (!live.current) return
        setVocab(seen)
      } catch (err) {
        if (!live.current) return
        setVocabFailure(describeFailure(err))
      } finally {
        if (live.current) setVocabBusy(false)
      }
    })()
  }, [resetSignIn])

  const onTogglePicker = () => {
    const next = !pickerOpen
    setPickerOpen(next)
    /* Opened with nothing counted yet — including after a failure, so the panel is never a
       dead end. An already-counted window is reused; the press makes its own preview anyway. */
    if (next && !vocabBusy && (vocab === null || vocabFailure !== null)) loadVocabulary()
  }

  /** THE CHOICE IS WRITTEN AS IT IS MADE, not on a Save. There is no version of this panel with
   *  an unsaved state worth having: every tick is idempotent, the fetch reads the same value the
   *  panel draws, and a Save button would be a second source of truth for one boolean each. */
  const onFilterChange = (next: OrderFetchFilter) => {
    /* TOUCHING A TICK IS ANSWERING. Somebody reading the list and unticking a status has done
       the thing the ask exists for, so the panel stops asking from that moment — the confirm
       below is for the person whose answer is "all of them, yes". */
    const answered = { ...next, asked: true }
    setFilter(answered)
    rememberOrderFilter(answered)
  }

  /** The picker's own press: record that this device has narrowed the list, and fetch on it. The
   *  answered filter is passed to `runFetch` rather than left to the next render, because the
   *  state has not committed yet and the press must act on what was just agreed. */
  const onConfirmStatuses = () => {
    const answered = { ...filter, asked: true }
    setFilter(answered)
    rememberOrderFilter(answered)
    runFetch(undefined, answered)
  }

  /* WHAT THE CONTROL SAYS BEFORE IT IS OPENED. An unchosen device says "All statuses" — which is
     what it will fetch — rather than a count it would have to run a preview to know.

     BOTH FIGURES ARE COUNTED OVER THE SAME WINDOW, which took a correction: `n of 5` off the
     raw tick list read "3 of 5" beside a panel saying "taking 47 of 370", because one of the
     three was a status this window returned none of. A ratio whose halves are counted over
     different sets is the defect this entry is about. Where no window has been counted yet
     there is no denominator to be honest against, so the bare tick count is drawn instead. */
  const statusSummary =
    filter.statuses === null
      ? 'All statuses'
      : filter.statuses.length === 0
        ? 'No statuses'
        : vocab === null
          ? `${countOf(filter.statuses.length, 'status', 'statuses')}`
          : `${filter.statuses.filter((one) => vocab.by_status.some((row) => row.status === one)).length} of ${
              vocab.by_status.length
            } statuses`

  const statusControl = (
    <Button
      icon="filter"
      iconRight={pickerOpen ? 'minus' : 'plus'}
      onClick={onTogglePicker}
      disabled={busy !== null}
      aria-expanded={pickerOpen}
      aria-controls="orders-status-picker"
      className={filter.statuses === null ? undefined : 'orders-status-btn-on'}
    >
      {statusSummary}
    </Button>
  )

  const statusPanel = pickerOpen ? (
    <div id="orders-status-picker" ref={pickerBox}>
      <StatusPicker
        preview={vocab}
        loading={vocabBusy}
        failure={vocabFailure}
        signIn={storeOpen || countAnswered ? null : signIn}
        filter={filter}
        busy={busy === 'fetch'}
        onChange={onFilterChange}
        onConfirm={onConfirmStatuses}
        onRetry={loadVocabulary}
      />
    </div>
  ) : null

  /* ------------------------------------------------------------------------ the pull */

  const onPull: PullHandler = (order, line, pick, target) => {
    void (async () => {
      setBusy(`${line.order_key}/${line.sku}/${target.cid}`)
      setFailure(null)
      try {
        const done = await afterWrite(() => pullCopy({ source: order.source, number: order.number, sku: line.sku }, [target])).finally(rereadWalk)
        if (!live.current) return
        /* `places[0]`, NEVER `sales[0].card.place.label` — see the header. The fallback is the
           pre-press label rather than an invented one. D218: the toast body below carries this
           as plain text, so the raw label is read through `placeSaid` before it lands there. */
        const place = placeSaid(done.places[0]?.label != null ? done.places[0] : pick.place, `${target.box}/${target.index}`)
        const name = pick.card_name ?? line.line.name ?? line.sku
        const sale = { ...target, state_at: done.sales?.[0]?.card?.state_at }
        const receipt = toastOnce({
          kind: 'receipt',
          icon: 'hand',
          about: saleAbout(target.cid),
          title: `Marked sold: ${name}`,
          body: `from ${place}, order ${order.number}`,
          ttlMs: UNDO_WINDOW_MS,
          action: { label: 'Undo', onPress: () => undoFromReceipt(sale, place, name) },
        })
        /* THE NEWEST PULL THIS SCREEN MADE — `docs/specs/undo.md` §3's fast path, reached by `U`. It takes the
           rank from the pull before it, which `U` reaches again once this one is undone. */
        notePull({ target: sale, place, name, receipt })
      } catch (err) {
        if (!live.current) return
        setFailure({ ...pullFailure(err, pick.place.label ?? null, pick.card_name ?? line.line.name ?? line.sku), from: 'manage' })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /* THE WALK'S OWN PULL — same write (`pullCopy`), same toast, same `pulls` fast-undo path,
     over the walk plan's OWN shape rather than a `ResolvedLine`/`PickRow` built to satisfy a
     type the plan does not fill honestly (`OrdersWalk.tsx`'s own header has the argument).
     Returns the outcome rather than throwing, because a walk row needs to know a `gone` copy
     from a real failure to draw `gone, skip` without ending the whole pass over it. */
  const onWalkPull: WalkPullFn = async ({ order, sku, name, target, place, refresh }) => {
    const busyKey = `walk/${sku}/${target.cid}`
    if (live.current) {
      setBusy(busyKey)
      setFailure(null)
    }
    try {
      /* `refresh` NAMES CARDS THIS PRESS DOES NOT TOUCH — the walk's other rows in the same
         drawer, whose numbers and neighbours this write moves (D58). It reaches the same
         route in the same request, and `refreshed` comes back POST-write. `places` below is
         still the PRE-write receipt and the two are never confused. */
      const done = await afterWrite(() => pullCopy({ source: order.source, number: order.number, sku }, [target], refresh))
      /* NO `live` CHECK: the toast and `pulls` are the hub's, not this mount's. The write is made, and the way back to it must be
         recorded even if the screen was left while it was out. */
      /* D218: same read as `onPull` above — the toast body carries this as plain text. */
      const answered = done.places[0]
      const resolvedPlace = answered?.label != null ? sayPlace(answered.label) : (place ?? placeSaid(answered, `${target.box}/${target.index}`))
      /* D196: NO RAW ORDER KEY ON SCREEN. `order.number` is a machine string
         (`A2FFC195-0000F4-006AC`) — `TakeBlock`'s own `for <buyer>` line, five lines away,
         already refuses to say a nameless order's own key, and the receipt owes the same
         refusal. The buyer's name, when the order carries one; nothing beyond the place when
         it does not. */
      const buyer = order.buyer?.trim()
      const sale = { ...target, state_at: done.sales?.[0]?.card?.state_at }
      /* AN UNDO ALREADY QUEUED BEHIND THIS SALE takes no receipt: "Marked sold" with an Undo would take the place of the
         message that says it waits, and the press would look lost. The pull is still noted, so `U` waits on it. */
      const receipt = walkReversalHeld(target.cid)
        ? undefined
        : toastOnce({
            kind: 'receipt',
            icon: 'hand',
            about: saleAbout(target.cid),
            title: `Marked sold: ${name}`,
            body: buyer ? `from ${resolvedPlace}, for ${buyer}` : `from ${resolvedPlace}`,
            ttlMs: UNDO_WINDOW_MS,
            action: { label: 'Undo', onPress: () => undoFromReceipt(sale, resolvedPlace, name) },
          })
      notePull({ target: sale, place: resolvedPlace, name, receipt })
      return { ok: true, place: resolvedPlace, refreshed: done.refreshed ?? [], owed: done.owed }
    } catch (err) {
      /* The walk's toast says it (`saleNotMarkedToast`), and nothing else on the screen says it a second time. */
      return { ok: false, failure: pullFailure(err, place ?? null, name) }
    } finally {
      if (live.current) setBusy(null)
    }
  }

  /** The walk row's own inline Undo (§8's 20s window) — a direct call rather than
   *  `undoFromToast`, because a row needs to know whether it succeeded to put its own copy
   *  back into the pressable state; `undoFromToast` only ever reports through a toast. */
  const onWalkUndo: WalkUndoFn = async (target, place, name, refresh, rowPlace) => {
    setHub({ busy: `undo/${target.cid}` })
    const sale = soldTarget(target)
    try {
      /* The copy goes back in the drawer, so the rows still ahead of it take their old
         numbers back too — the same `refresh` list the pull sent, answered the other way. */
      const done = await afterWrite(() => undoPull([sale], refresh))
      sayUndone(target.cid, 'Pull undone', undoneSaid(place, name))
      return { ok: true, refreshed: done.refreshed ?? [], owed: done.owed }
    } catch (err) {
      /* FINDING #8: the same "already reversed elsewhere" case `undoFromToast` reads. */
      if (describeFailure(err).code === PULL_NOT_RECORDED) {
        sayUndone(target.cid, 'Already undone', alreadyUndoneSaid(place))
        /* THE LEDGER NO LONGER HELD THE PULL, so this undo moved nothing: the walk's figure stays what the store said. */
        return { ok: true, refreshed: [], moved: false }
      }
      /* A BODY THAT SENDS THE READER TO A CARD NAMES THE PLACE THE ROW DRAWS NOW: a later sale may have renumbered the
         section since this copy was sold. The success receipt and the refusals keep the place it was sold at. */
      const trouble = undoFailure(err, gotNoAnswer(err) ? rowPlace : place, name)
      sayUndoFailed(err, trouble, sale, place, name)
      /* Another screen sold this card again, and the re-read after a write leaves the walk's plan. */
      if (trouble.code === SALE_CHANGED) rereadWalk()
      return { ok: false, failure: trouble }
    } finally {
      /* The answer says one order's figure and no more, and another screen may have changed the rest since the plan was
         read, so the walk reads it again. A lost press may have put the card back too. */
      rereadWalk()
      setHub({ busy: null })
    }
  }

  /* ------------------------------------------------------- the two lines that cannot be pulled */

  /* D113. A line whose SKU no card carries can never be closed by a pull — `record_pull` needs a
     `capture_id` and there is no card to mint one. These two presses are the only way such a line
     moves, and before them three real orders sat open with nothing on any screen able to touch
     them. Both re-read on success for `onPull`'s reason: the figure the lede draws is the one this
     press just moved. */

  const onFill = (order: OrderRow, line: ResolvedLine, count: number, reason: OrderFillReason) => {
    void (async () => {
      setBusy(`fill/${line.order_key}/${line.sku}`)
      setFailure(null)
      const name = cardName(line.line, rawCards) ?? line.sku
      const label = fillLabel(reason, count)
      try {
        const aim = { source: order.source, number: order.number, sku: line.sku }
        /* No walk hears a write made off it, so the mounted one reads its plan again, whatever the write came to. */
        const done = await afterWrite(() => fillLine(aim, count, reason)).finally(rereadWalk)
        if (!live.current) return
        const receipt = `Closed ${countOf(done.moved, 'copy', 'copies')} of ${name}`
        toast({
          kind: 'receipt',
          icon: 'hand',
          title: receipt,
          body: `by hand: ${ORDER_FILL_RECEIPT[reason]}, order ${order.number}`,
          ttlMs: UNDO_WINDOW_MS,
          /* The reversal names a COUNT and not a copy, because the fill never held one. It
             reverses exactly what this press recorded — `done.moved` — rather than the line's
             whole hand-filled total, which may include an earlier press the operator meant. */
          action: {
            label: 'Undo',
            onPress: () => {
              void (async () => {
                try {
                  await afterWrite(() => undoFill(aim, done.moved)).finally(rereadWalk)
                } catch (err) {
                  toast({ ...noAnswerToast(err, () => unconfirmedListUndo(receipt, label)), icon: 'alert' })
                }
              })()
            },
          },
        })
      } catch (err) {
        if (!live.current) return
        const trouble = listFailure(err, () => unconfirmedButtonSays(label, name), [order])
        const closedLine = trouble.code === 'over_fulfilled' ? `${line.order_key}/${line.sku}` : undefined
        setFailure({ ...trouble, from: 'manage', closedLine })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  const onDeclareKind = (order: OrderRow, line: ResolvedLine, kind: 'sealed' | 'accessory' | null) => {
    void (async () => {
      setBusy(`kind/${line.order_key}/${line.sku}`)
      setFailure(null)
      try {
        await afterWrite(() => declareLineKind({ source: order.source, number: order.number, sku: line.sku }, kind))
        if (!live.current) return
        toast({
          kind: 'ok',
          icon: 'package',
          title: kind === null ? 'Claim withdrawn' : `Marked ${kind === 'sealed' ? 'sealed' : 'an accessory'}`,
          body:
            kind === null
              ? 'The feed\'s own word stands again.'
              : 'It ships in a parcel and is picked by hand. It still owes its copies until it is filled.',
        })
      } catch (err) {
        if (!live.current) return
        /* THE SCREEN DRAWS ONE CLAIM, Sealed Product, AND ITS UNDO: an accessory has no control here, so a press that is not the undo is the claim. */
        const name = cardName(line.line, rawCards) ?? line.sku
        const trouble = listFailure(err, () => (kind === null ? unconfirmedPressUndo(name, SEALED_LABEL) : unconfirmedStillThere(SEALED_LABEL, name)), [order])
        setFailure({ ...trouble, from: 'manage' })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /* ------------------------------------------------------------------- the backlog stand-down */

  /* D113. Orders the marketplace has already shipped, which this store never tracked the copies
     of. They are not a fill — many of them went out using copies still sitting in the boxes — so
     nothing is counted and the reason carries the whole meaning. The STATUS proposes the set and
     the operator presses; nothing here branches on it by itself. */
  const onStandDown = (rows: readonly OrderRow[], reason: OrderCloseReason) => {
    void (async () => {
      setBusy('close')
      setFailure(null)
      const noun = goneNoun(rows)
      const label = standDownLabel(rows.length, noun)
      const names = lineNames(rows, rawCards)
      try {
        const aim = rows.map((row) => ({ source: row.source, number: row.number }))
        const shown = linesShown(rows, (line) => line.closed_at == null && line.outstanding > 0)
        const done = await afterWrite(() => closeOrders(aim, reason)).finally(rereadWalk)
        if (!live.current) return
        const left = ordersLeft(done, shown)
        const words = ordersLeftSaid(left, skippedSince(done, shown).filled.length > 0, rows.length)
        const said = done.said ?? []
        if (done.moved === 0) {
          if (left === 0 && said.length === 0) sayNothingToStandDown(words.closed)
          else refuseStandDown(words.alone, said, names)
          return
        }
        const receipt = `Stood down ${countOf(done.moved, 'order')}`
        toast({
          kind: 'receipt',
          icon: 'check',
          title: receipt,
          body: `${done.still_open} still open. Nothing was marked sold. ${notHeldOf(done.moved)}${words.beside}`,
          ttlMs: UNDO_WINDOW_MS,
          action: {
            label: 'Undo',
            onPress: () => {
              void (async () => {
                try {
                  await reopenAndSay([...(done.closed ?? []), ...said], names)
                } catch (err) {
                  toast({ ...noAnswerToast(err, () => unconfirmedListUndo(receipt, label)), icon: 'alert' })
                }
              })()
            },
          },
        })
      } catch (err) {
        /* Where the server's sentence names no order, only a fresh read of the list can tell which one is gone. */
        const refusal = describeFailure(err)
        if (refusal.code === ORDER_GONE && goneOrder(rows, refusal.message) === undefined) await reread()
        if (!live.current) return
        const trouble = listFailure(err, () => unconfirmedStandDown(countOf(rows.length, noun.toLowerCase()), label), rows)
        setFailure({ ...trouble, from: 'add', panel: 'backlog', press: trouble.code === ORDER_GONE ? 'Fetch or paste' : label })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /* A CARD PULLED FOR AN ORDER THAT IS NOT GOING OUT GOES BACK. The first press is the plain reversal of the pull,
     which the store refuses (`sale_built_on`) where it cannot know the card never left. Only then is the person asked,
     and the second press is "This card is still here" (UN-7), the order `BoxBrowse.tsx`'s `CardOps` keeps too. */
  const onPutBack: PutBackHandler = async (card, stillHere) => {
    const name = card.name ?? card.sku ?? 'this card'
    /* Every answer to this press is filed with the copy's other words, so the next press's words take its place. */
    const about = saleAbout(card.cid ?? `${card.box}/${card.index}`)
    setBusy(`putback/${card.cid}`)
    setFailure(null)
    try {
      let effect: Parameters<typeof stillHereOrderNote>[0] = 'released'
      const sale = { ...cardAim(card), state_at: card.state_at }
      if (stillHere) effect = (await afterWrite(() => saleStillHere(sale))).order_effect
      else await afterWrite(() => undoPull([sale]))
      /* A sale of this copy made on this screen no longer stands, so its message goes and `U` offers no undo. */
      const back = `${name} is back in stock.${stillHereOrderNote(effect)}`
      if (card.cid != null) sayUndone(card.cid, 'Card put back', back)
      else toastOnce({ kind: 'ok', icon: 'undo', title: 'Card put back', body: back, about })
    } catch (err) {
      const { code } = describeFailure(err)
      if (!stillHere && code === SALE_BUILT_ON) return true
      if (code === PULL_NOT_RECORDED) {
        const elsewhere = `${name} was put back from somewhere else.`
        if (card.cid != null) sayUndone(card.cid, 'Already undone', elsewhere)
        else toastOnce({ kind: 'ok', icon: 'undo', title: 'Already undone', body: elsewhere, about })
      } else if (code === SALE_CHANGED) {
        const place = sayPlace(card.place?.label ?? `box ${card.box}, index ${card.index}`)
        /* The list draws the new read by itself, so there is nothing left for a press to show. */
        toastOnce({ kind: 'refusal', ...saleChangedSaid(name, place), about })
      } else {
        const label = stillHere ? STILL_HERE_LABEL : PUT_BACK_LABEL
        toastOnce({ ...noAnswerToast(err, () => unconfirmedStillThere(label, name)), icon: 'alert', about })
      }
    } finally {
      /* A card back in its box renumbers the places ahead of it, and no walk hears this press. A lost press may have
         put it back too. */
      rereadWalk()
      if (live.current) setBusy(null)
    }
    return false
  }

  /* ONE ORDER, STOOD DOWN BY THE LINES THAT ARE OPEN NOW (the Manage panel). `Ledger.close_line` skips
     a line already closed, so its first reason stays, and `reopen_line` reopens every closed line it is
     given. So the order-shaped call, and an Undo over it, would reopen a line closed earlier on purpose. This names only the open lines, and Undo
     names that same list. A whole order that is not going out names its fully pulled lines too,
     so their cards are held back. Nothing open, or nothing moved, is a plain sentence with no Undo. */
  const onStandDownOrder = (order: OrderRow, reason: OrderCloseReason) => {
    void (async () => {
      setBusy('close')
      setFailure(null)
      try {
        const shown = linesShown([order], (row) => row.closed_at == null && (reason === 'order_not_shipping' || row.outstanding > 0))
        const aim = [...shown.values()].map((row) => ({ source: order.source, number: order.number, sku: row.sku }))
        const names = lineNames([order], rawCards)
        const done = aim.length === 0 ? null : await afterWrite(() => closeLines(aim, reason)).finally(rereadWalk)
        if (!live.current) return
        const skipped = done === null ? null : skippedSaid(done, shown, names, 'order', order.progress.length)
        if (done === null || done.moved === 0) {
          if (skipped === null) sayNothingToStandDown('Every line of this order is already closed.')
          else refuseStandDown(skipped.alone, done?.said, names)
        } else {
          /* A line another screen got to first is not this press's to reopen. A pulled line it noted is. */
          const stood = skipped === null ? aim : [...(done.closed ?? []), ...(done.said ?? [])]
          const beside = [skipped?.beside, pulledSinceSaid(done, shown, names)].filter(Boolean).join(' ')
          toast({
            kind: 'receipt',
            icon: 'check',
            title: STOOD_DOWN_ORDER_RECEIPT,
            body: `${done.still_open} still open. Nothing was marked sold.${copiesOwedOf(order) > 0 ? ` ${ITS_COPIES_NOT_HELD}` : ''}`,
            extra: beside === '' ? undefined : <ToastLine current="since" states={{ since: { text: beside } }} />,
            ttlMs: UNDO_WINDOW_MS,
            action: {
              label: 'Undo',
              onPress: () => {
                void (async () => {
                  try {
                    await reopenAndSay(stood, names)
                  } catch (err) {
                    toast({ ...noAnswerToast(err, () => unconfirmedListUndo(STOOD_DOWN_ORDER_RECEIPT, STAND_DOWN_ORDER_LABEL)), icon: 'alert' })
                  }
                })()
              },
            },
          })
        }
      } catch (err) {
        if (!live.current) return
        setFailure({ ...listFailure(err, () => unconfirmedStillThere(STAND_DOWN_REASON_LABEL[reason], `order ${order.number}`, STAND_DOWN_ORDER_LABEL), [order]), from: 'manage' })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /* -------------------------------------------------------- the one-time backlog reconcile */

  /* D203. A SECOND backlog the feed's word leaves open: old orders carrying zero recorded
     copies. `ReconcileBacklogPanel` computes WHICH ones from what this screen already read; the
     press sends only the cutoff, and the store recomputes the candidate set itself at that
     moment, closes every line of every match with `shipped_elsewhere`, and claims no copy. */
  const onReconcileBacklog = (cutoff: string, candidates: number) => {
    void (async () => {
      setBusy('reconcile')
      setFailure(null)
      const label = standDownLabel(candidates, 'Order')
      const names = lineNames(payload?.orders ?? [], rawCards)
      try {
        const done = await afterWrite(() => reconcileBacklog(cutoff)).finally(rereadWalk)
        if (!live.current) return
        if (done.moved === 0) {
          sayNothingToStandDown(ordersLeftSaid(0, false, candidates).closed)
          return
        }
        const receipt = `Stood down ${countOf(done.moved, 'order')}`
        toast({
          kind: 'receipt',
          icon: 'check',
          title: receipt,
          body: `${done.still_open} still open. Nothing was marked sold. ${notHeldOf(done.moved)}`,
          ttlMs: UNDO_WINDOW_MS,
          action: {
            label: 'Undo',
            onPress: () => {
              void (async () => {
                try {
                  await reopenAndSay(done.closed, names)
                } catch (err) {
                  toast({ ...noAnswerToast(err, () => unconfirmedListUndo(receipt, label)), icon: 'alert' })
                }
              })()
            },
          },
        })
      } catch (err) {
        if (!live.current) return
        /* The press sends a cutoff and names no order: the server picks them inside its own write. */
        setFailure({ ...listFailure(err, () => unconfirmedStandDown(countOf(candidates, 'old order'), label), []), from: 'add', panel: 'reconcile', press: label })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /* D113. A line that is not shipping at all — refunded, cancelled, or the copy retired damaged
     and the buyer refunded. IT IS LINE-SHAPED, so one refunded line on a three-line order never
     takes the other two with it. The first build sent the order-shaped call and drew the button
     only where the order had ONE line, which left the multi-line case with no press at all; the
     wire has both scopes now and this is simply the line one. */
  const onCloseLine = (order: OrderRow, line: ResolvedLine, reason: OrderCloseReason) => {
    void (async () => {
      setBusy(`close/${line.order_key}/${line.sku}`)
      setFailure(null)
      const name = cardName(line.line, rawCards) ?? line.sku
      const names = lineNames([order], rawCards)
      try {
        const aim = [{ source: order.source, number: order.number, sku: line.sku }]
        const done = await afterWrite(() => closeLines(aim, reason)).finally(rereadWalk)
        if (!live.current) return
        const skipped = skippedSaid(done, linesShown([order], (row) => row.sku === line.sku), names, 'line')
        if (skipped !== null) {
          refuseStandDown(skipped.alone)
          return
        }
        const receipt = `Closed ${name}`
        toast({
          kind: 'receipt',
          icon: 'check',
          title: receipt,
          body: `Nothing was marked sold and no copy is claimed to have gone.${line.outstanding > 0 ? ` ${ITS_COPIES_NOT_HELD}` : ''}`,
          ttlMs: UNDO_WINDOW_MS,
          action: {
            label: 'Undo',
            onPress: () => {
              void (async () => {
                try {
                  await reopenAndSay(aim, names)
                } catch (err) {
                  toast({ ...noAnswerToast(err, () => unconfirmedListUndo(receipt, NOT_SHIPPING_LABEL)), icon: 'alert' })
                }
              })()
            },
          },
        })
      } catch (err) {
        if (!live.current) return
        setFailure({ ...listFailure(err, () => unconfirmedStillThere(NOT_SHIPPING_LABEL, name), [order]), from: 'manage' })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /* A STOOD-DOWN LINE THAT STILL OWES IS REOPENED FROM ITS OWN ORDER (`docs/specs/undo.md` §1), long after the
     stand-down's receipt is gone. One line at a time, so a line closed earlier on purpose stays closed. */
  const onReopen: ReopenHandler = (order, sku, name, reason) => {
    void (async () => {
      setBusy(`reopen/${order.key}/${sku}`)
      setFailure(null)
      const aim = [{ source: order.source, number: order.number, sku }]
      const label = reopenLabel(name)
      try {
        const done = await reopenAndSay(aim, lineNames([order], rawCards))
        if (!live.current) return
        /* A press that moved nothing gets no receipt and no Undo: a line that left its order is named above, and one
           already open was reopened by another press. */
        if (done.moved === 0) {
          if ((done.not_reopened ?? []).length === 0) toast({ kind: 'ok', icon: 'info', title: 'Nothing to reopen', body: `${name} is already open.` })
          return
        }
        const receipt = `Reopened ${name}`
        toast({
          kind: 'receipt',
          icon: 'undo',
          title: receipt,
          body: `Order ${order.number} owes it again.`,
          ttlMs: UNDO_WINDOW_MS,
          action:
            reason === null
              ? undefined
              : {
                  label: 'Undo',
                  onPress: () => {
                    void (async () => {
                      try {
                        const again = await afterWrite(() => closeLines(aim, reason)).finally(rereadWalk)
                        const skipped = skippedSaid(again, linesShown([order], (row) => row.sku === sku), new Map(), 'line')
                        if (skipped !== null) refuseStandDown(skipped.alone, again.said)
                      } catch (err) {
                        toast({ ...noAnswerToast(err, () => unconfirmedListUndo(receipt, label)), icon: 'alert' })
                      }
                    })()
                  },
                },
        })
      } catch (err) {
        if (!live.current) return
        setFailure({ ...listFailure(err, () => unconfirmedStillThere(label, `order ${order.number}`), [order]), from: 'manage' })
      } finally {
        if (live.current) setBusy(null)
      }
    })()
  }

  /* --------------------------------------------------------------------- what is drawn */

  const orders = payload?.orders ?? []
  const open = orders.filter((one) => one.open)
  const populated = payload !== null && orders.length > 0
  /* Still reading the ledger. The verdict's own slot is held, because a ledger with orders in it
     (the common one) draws a verdict where this draws the lede (D313). */
  const reading = payload === null && failure === null

  /* The well: the textarea, "Read this paste", and — beside the list — "Fetch from TCGplayer".
     Under the empty state the fetch is the EmptyState's own action, so the well there carries
     only the paste button rather than drawing the same control twice. */
  const wellOf = (withFetch: boolean) => (
    <section className="orders-paste" aria-label="Add Orders">
      <label className="bn-field">
        <span className="bn-field-label" title={`The order number, the buyer's name, the name on the parcel, the status, the date and each card's details are sent. Anything else, such as an address or an email, stays in this browser. An order with no source is stamped ${DEFAULT_ORDER_SOURCE}.`}>
          Paste an order (JSON text)
        </span>
        <textarea
          ref={pasteBox}
          className="bn-textarea bn-input-mono orders-paste-box"
          value={hub.paste}
          onChange={(event) => setHub({ paste: event.target.value })}
          disabled={busy !== null}
          rows={6}
          placeholder="Paste the copied order text…"
          aria-label="Order to paste"
          spellCheck={false}
        />
      </label>
      <div className="orders-paste-row">
        <Button icon="paste" onClick={onRead} busy={busy === 'ingest'} disabled={busy !== null}>
          Read this paste
        </Button>
        {/* The fetch is behind the same well as the paste: the same errand with the copying done
            for you, arriving at the ledger through the one door `orderPaste.ts` owns. */}
        {withFetch ? (
          <Button
            variant="primary"
            icon="refresh"
            onClick={() => onFetch()}
            busy={busy === 'fetch' && 'labeled'}
            disabled={busy !== null}
            title="A repeat skips the orders already here."
          >
            Fetch from TCGplayer
          </Button>
        ) : null}
        {/* THE ONE-TIME FULL BACKFILL, AS ITS OWN CONTROL — `D193`. The
            ordinary press already asks for every status; this widens the RANGE to TCGplayer's
            own `LastTwoYears`, which is more than this store has ever existed for. A repeat costs
            nothing: skip-known means a second press after the first has finished re-checks
            everything and details nothing new. */}
        {withFetch ? (
          <Button icon="clock" onClick={() => onFetch('LastTwoYears')} busy={busy === 'fetch' && 'labeled'} disabled={busy !== null}>
            Fetch two years
          </Button>
        ) : null}
        {/* THE NARROWING SITS BESIDE THE PRESS, NOT IN FRONT OF IT. D91's two-press flow was
            ruled out — *"why would it ever say 1 of 3 found"* — so this is a control the
            operator may never open, and the press works identically if they do not. */}
        {withFetch ? statusControl : null}
      </div>
      {withFetch ? statusPanel : null}
      {pasteNote === null ? null : (
        <p className={pasteNote.problem ? 'orders-paste-note is-problem' : 'orders-paste-note'} role="status">
          <Icon name={pasteNote.problem ? 'alert' : 'info'} size={14} />
          {pasteNote.said}
        </p>
      )}
      <UnreadOrders orders={heldAsOnScreen(pasteUnread, payload?.orders)} />
      {dropped.length === 0 ? null : (
        <p className="orders-paste-dropped" role="status">
          <Icon name="lock" size={14} />
          <span>
            Not sent: <span className="bn-mono">{dropped.join(', ')}</span>. {dropped.length === 1 ? 'It' : 'They'} stayed in this browser.
          </span>
        </p>
      )}
    </section>
  )

  /* The page behind the Add Orders sheet is out of sight, so the sheet says a failure itself, beside the press: under
     the well's buttons, or inside the stand-down panel that was pressed, between its words and its button. A Manage press
     is said in its own sheet. */
  const sheetTrouble = (panel?: Trouble['panel']) =>
    expired === null && !fetchAnswered && failure !== null && failure.from !== 'manage' && failure.panel === panel ? (
      <div className="orders-store-trouble" ref={panel === undefined ? undefined : showAnswer}>
        {fetchTrouble}
      </div>
    ) : null

  /* ORDERS AND SHIPPING ARE TWO SIDEBAR ROWS, AND NO TAB STRIP JOINS THEM (UX-233,
     D274). Each route draws its own kit `Page`. The two still share
     this hub's state, so a row on one that names an order still finds it on the other. */
  if (stage === 'ship') {
    return (
      <Page icon="truck" className="orders-hub shipping">
        {/* The order read feeds this stage's order links and pulled counts, so its failure is said here too. */}
        <ShipStage
          payload={payload}
          onReread={() => void reread()}
          trouble={
            failure?.from === 'read' && expired === null ? (
              <SettingsTrouble
                failure={{ ...failure, title: 'The orders could not be read' }}
                action={
                  <Button size="sm" icon="refresh" onClick={() => void reread()}>
                    Try Again
                  </Button>
                }
              />
            ) : (
              fetchTrouble
            )
          }
        />
      </Page>
    )
  }

  return (
    <Page
      icon="cart"
      className={hub.walkLine === null ? 'orders-hub orders' : 'orders-hub orders is-walking'}
      verdict={populated ? verdictOf(open, payload?.resolution.orders ?? []) : reading ? <VerdictHold /> : undefined}
      lede={populated || reading ? undefined : 'Which copies each buyer gets, and where they are.'}
      /* THE WALK LINE (walk mode, under 1000px of column): who, how many, what is next, opening
         the buyer list, and one press out of the walk. CSS draws it only there. Out of the walk
         the header holds no press at all: an empty slot would still take a row at 390. */
      actions={
        populated && hub.walkLine !== null ? (
          <span className="orders-walkline">
            <button type="button" className="orders-walkchip" aria-haspopup="dialog" onClick={() => setHub({ buyersOpen: true })}>
              <span className="orders-walkchip-text bn-facts">
                {hub.walkLine.map((word, at) => (
                  <span key={at}>{word}</span>
                ))}
              </span>
              <Icon name="chevronDown" size={14} />
            </button>
            <IconButton icon="x" label="Leave the walk" size="xl" className="orders-walkleave" onClick={() => patchViewQuery({ [WALK_PARAM]: null })} />
          </span>
        ) : undefined
      }
    >

      <PullStage
        payload={payload}
        store={store}
        rawCards={rawCards}
        storeFailed={storeFailed}
        onRereadStore={() => {
          void rereadStore()
          rereadWalk()
        }}
        failure={failure}
        /* The open Add Orders sheet says a failure itself, an expired sign-in too, so the page behind says nothing. */
        fetchTrouble={storeOpen ? null : fetchTrouble}
        signInRefused={expired !== null}
        /* A list with no buyer on it says the failure under its empty state. Its own fetch press is in the Add Orders
           sheet, so the notice of a failed fetch carries one. */
        emptyTrouble={
          storeOpen || expired !== null || fetchAnswered ? null : (
            <OrdersTrouble
              failure={failure?.fetched === true ? failure : pageFailure}
              action={
                failure?.fetched === true ? (
                  <Button size="sm" icon="refresh" disabled={busy !== null} onClick={() => onFetch(failure.range)}>
                    {fetchPress(failure.range)}
                  </Button>
                ) : undefined
              }
            />
          )
        }
        onManageClosed={() => setFailure((was) => (was?.from === 'manage' ? readFailure.current : was))}
        busy={busy}
        emptyWell={wellOf(false)}
        /* The empty state draws its own primary Fetch, so it needs the narrowing beside it —
           the populated path gets both inside `wellOf(true)`, and only one of the two paths
           renders, so the panel is never on screen twice. */
        statusControl={statusControl}
        statusPanel={statusPanel}
        /* The receipt is drawn by the STAGE and not by the well, so closing "Add orders" — or
           arriving at a populated ledger from an empty one — cannot take the remainder away
           with it. */
        receipt={
          receipt === null ? null : (
            <FetchReceipt
              receipt={{ ...receipt, continuingInS }}
              busy={busy === 'fetch'}
              onFetchMore={() => onFetch(receipt.range)}
              onStop={continuingInS === null ? undefined : onStopFetch}
            />
          )
        }
        onPull={onPull}
        onWalkPull={onWalkPull}
        onWalkUndo={onWalkUndo}
        onFill={onFill}
        onDeclareKind={onDeclareKind}
        onCloseLine={onCloseLine}
        onStandDownOrder={onStandDownOrder}
        onReopen={onReopen}
        onPutBack={onPutBack}
        onFetch={onFetch}
        onReread={() => void reread()}
        /* THE STORE'S OWN CONTROLS (UX-165, UX-193), two small squares on the filter bar's line
           (the owner's plan, D274). Fetch, paste and the two
           stand-downs act on the whole store, so they open from the page, never from one
           buyer's sheet. The second is the hand-off the sidebar makes: the Fulfiller's page, in
           its own tab. */
        storeControls={
          <span className="orders-store-controls">
            <IconButton icon="plus" label="Add Orders" style={BAR_SQUARE} aria-haspopup="dialog" onClick={() => setStoreOpen(true)} />
            <IconButton
              icon="external"
              label="Cards to Pull"
              name="Cards to Pull, in a New Tab"
              style={BAR_SQUARE}
              href="#/fulfillment"
              target="_blank"
              rel="noreferrer"
            />
          </span>
        }
    />

      <Sheet open={storeOpen} onClose={() => setStoreOpen(false)} title="Add Orders" icon="plus" className="orders-store-sheet">
        {wellOf(true)}
        {sheetTrouble()}
        <div className="orders-signin">
          <SignInRow signIn={signIn} />
          <SignInNotice
            signIn={signIn}
            sheet
            stopped={expired !== null ? stoppedFetch : sheetCount !== null ? 'the orders were not counted' : undefined}
            code={(expired ?? sheetCount)?.code}
            detail={(expired ?? sheetCount)?.message}
          />
        </div>
        {receipt === null ? null : (
          <FetchReceipt
            receipt={{ ...receipt, continuingInS }}
            busy={busy === 'fetch'}
            onFetchMore={() => onFetch(receipt.range)}
            onStop={continuingInS === null ? undefined : onStopFetch}
          />
        )}
        <BacklogPrompt open={open} busy={busy} onStandDown={onStandDown} answer={sheetTrouble('backlog')} />
        <ReconcileBacklogPanel orders={open} busy={busy} onPress={onReconcileBacklog} answer={sheetTrouble('reconcile')} />
      </Sheet>
    </Page>
  )
}

/** `#/orders`: the hub with the order list selected. */
export function Orders() {
  return <OrdersHub stage="pull" />
}

/* ================================================================================= pull */

/** The backlog prompt: open orders the marketplace itself reports as already gone (D113).
 *
 *  WHY THIS IS A PROMPT AND NOT A RULE. `store/orders.py`'s two maps exist so `ingest` cannot
 *  write fulfilment at all, and `_order_row` states that `open` is the ledger's answer and never
 *  the feed's `status` string — the vocabulary was never published, so "everything that is not
 *  Ready to Ship" would swallow a `Cancelled` the day that word first appears and record it as
 *  handled. The status PROPOSES the set here and the operator presses. That is `make merge`'s
 *  bargain: automate the lookup, never the decision.
 *
 *  A SHIPPED ORDER STAYS OPEN until it is stood down or completed (D63), and this is the one
 *  press that takes every open shipped order, one with a copy marked sold too, and an order under
 *  a completed word the store does not close by itself, none refunded or canceled. The old-orders panel below skips a
 *  part-sold order and goes by date (D203), and Pricing's press names only orders whose cards are
 *  on a send. An order with no open line is not counted.
 *
 *  The sentence names the status strings it found. */
function BacklogPrompt({
  open,
  busy,
  onStandDown,
  answer,
}: {
  readonly open: readonly OrderRow[]
  readonly busy: string | null
  readonly onStandDown: StandDownHandler
  /** A failed press of this panel, said above its button, and in the panel's place once the panel is gone. */
  readonly answer: ReactNode
}) {
  /* IT MATCHES THE POSITIVE AND FAILS CLOSED (`isGoneAtFeed`, D113). A live order swept into a bulk close is
     the one outcome this control must never produce, so a status it does not recognize, and none at all,
     are left open and visible. */
  const candidates = useMemo(() => open.filter((row) => isGoneAtFeed(row.status)), [open])
  const statuses = useMemo(
    () => [...new Set(candidates.map((row) => row.status))].sort(),
    [candidates],
  )
  if (candidates.length === 0) return answer
  const busyHere = busy === 'close'
  const noun = goneNoun(candidates)

  return (
    <section className="orders-backlog">
      <h3 className="bn-section-title">
        {countOf(candidates.length, 'open order is', 'open orders are')} already {noun === 'Shipped Order' ? 'shipped' : 'shipped or completed'}
      </h3>
      <p>
        TCGplayer says {joinPhrases(statuses.map((status) => `“${status}”`))}, and here they still owe copies. Standing down
        marks nothing sold, and takes part-sold orders too, whatever their date. {endsHoldOf(candidates.length)}{' '}
        {onlyIfBoxed(candidates.reduce((sum, row) => sum + copiesOwedOf(row), 0))}
      </p>
      {answer}
      <div className="orders-standdown-row">
        <Button busy={busyHere} disabled={busy !== null} onClick={() => onStandDown(candidates, 'shipped_elsewhere')}>
          {standDownLabel(candidates.length, noun)}
        </Button>
      </div>
    </section>
  )
}

/** The one-time backlog reconcile (D203): every open order carrying NOTHING RECORDED, placed
 *  before a cutoff, closed with `shipped_elsewhere`. The predicate is age and "nothing recorded"
 *  alone, never a status word, so the panel must SHOW what a cutoff would take before the press
 *  (UX-165): the cutoff itself, which the owner can move, the oldest and newest order it closes,
 *  the breakdown by the feed's own status, and every order TCGplayer still calls Ready to ship,
 *  named. It is store-wide, so it lives in the store's own sheet, never in one buyer's.
 *
 *  THE DEFAULT CUTOFF IS THE SAFE ONE. With no live order in the pool it is today, the server's
 *  own default. With one, it is the day the oldest live order was placed, so the first view
 *  closes no order TCGplayer calls Ready to ship. Moving the cutoff past it names each one.
 *
 *  Only the PRESS reaches the wire, with the cutoff drawn here. The server recomputes the set
 *  from its own store at that moment. */
function ReconcileBacklogPanel({
  orders,
  busy,
  onPress,
  answer,
}: {
  readonly orders: readonly OrderRow[]
  readonly busy: string | null
  readonly onPress: (cutoff: string, candidates: number) => void
  /** As `BacklogPrompt`'s. */
  readonly answer: ReactNode
}) {
  const today = useMemo(() => localDay(), [])
  /* EVERY ORDER THE RULE COULD REACH AT ANY CUTOFF: open, nothing recorded, a placed date. There
     is NO cut at today here. The review found that one: the preview dropped orders placed today,
     while a date typed past the field's max was still sent, and the server takes any cutoff. So
     the preview is computed from the cutoff alone, and a cutoff after today refuses the press. */
  const pool = useMemo(
    () => orders.filter((row) => row.open && row.recorded === 0 && toDate(row.placed_at) !== null),
    [orders],
  )
  const safe = useMemo(() => {
    const live = pool.filter(isReadyToShip).map(dayOf).sort()[0]
    return live === undefined || live > today ? today : live
  }, [pool, today])
  const [picked, setPicked] = useState<string | null>(null)
  const cutoff = picked ?? safe
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(cutoff) && cutoff <= today
  const fieldId = useId()
  const candidates = useMemo(
    () => pool.filter((row) => dayOf(row) < cutoff).sort((a, b) => dayOf(a).localeCompare(dayOf(b))),
    [pool, cutoff],
  )
  const live = candidates.filter(isReadyToShip)
  const breakdown = useMemo(() => {
    const counts = new Map<string, number>()
    for (const row of candidates) {
      const status = row.status ?? 'no status'
      counts.set(status, (counts.get(status) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [candidates])

  /* Drawn only while there is a backlog at today's cutoff: an order placed before today. */
  if (!pool.some((row) => dayOf(row) < today)) return answer
  const busyHere = busy === 'reconcile'
  const oldest = candidates[0]
  const newest = candidates[candidates.length - 1]

  return (
    <section className="orders-reconcile" aria-labelledby={`${fieldId}-title`}>
      <h3 className="bn-section-title" id={`${fieldId}-title`}>
        Stand down old orders
      </h3>
      <p>Closes open orders with nothing recorded, placed before the date. Nothing is marked sold.{candidates.length === 0 ? '' : ` ${endsHoldOf(candidates.length)} ${onlyIfBoxed(candidates.reduce((sum, row) => sum + copiesOwedOf(row), 0))}`}</p>
      <div className="bn-field orders-reconcile-cutoff">
        <label className="bn-field-label" htmlFor={fieldId}>
          Placed before
        </label>
        <input
          className="bn-input"
          id={fieldId}
          type="date"
          value={cutoff}
          max={today}
          onChange={(event) => setPicked(event.target.value)}
        />
      </div>
      {!valid ? (
        <p className="orders-reconcile-span">Pick a day on or before today.</p>
      ) : null}
      {oldest === undefined || newest === undefined ? (
        valid ? <p className="orders-reconcile-span">No order with nothing recorded was placed before {dayLabel(cutoff)}.</p> : null
      ) : (
        <>
          <p className="orders-reconcile-span">
            {candidates.length === 1
              ? `1 order, placed ${dayLabel(dayOf(oldest))}.`
              : `${candidates.length} orders, placed ${dayLabel(dayOf(oldest))} to ${dayLabel(dayOf(newest))}.`}{' '}
            Status: {breakdown.map(([status, count]) => (status === 'no status' ? `${count} with no status` : `${count} ${status.toLowerCase()}`)).join('; ')}.
          </p>
          {live.length === 0 ? null : (
            <Notice
              className="orders-reconcile-live"
              tone="danger"
              title={`${live.length} of ${live.length === 1 ? 'them is' : 'them are'} still Ready to ship at TCGplayer`}
            >
              <ul>
                {live.map((row) => (
                  <li key={row.key}>
                    <LabelText text={orderBuyerLabel(row)} />, placed {dayLabel(dayOf(row))}
                  </li>
                ))}
              </ul>
            </Notice>
          )}
        </>
      )}
      {answer}
      <div className="orders-standdown-row">
        <Button
          variant={live.length > 0 ? 'danger' : 'default'}
          busy={busyHere}
          disabled={busy !== null || !valid || candidates.length === 0}
          onClick={() => {
            if (valid) onPress(cutoff, candidates.length)
          }}
        >
          {standDownLabel(candidates.length, 'Order')}
        </Button>
      </div>
    </section>
  )
}

/** The local day an order was placed, the day its row shows, or '' for no readable stamp. The server
 *  cuts by the same day (`server/capture_server.py` `_reconcile_candidates`). */
function dayOf(row: OrderRow): string {
  return stampDay(row.placed_at)
}

/** A `YYYY-MM-DD` day in the one absolute format. Noon, so no zone moves it a day. */
function dayLabel(day: string): string {
  return absoluteDate(`${day}T12:00:00`)
}

/** TCGplayer's own word that an order is live work. A positive match, read to NAME the order and
 *  to pick the safe default, never to exclude it (D203: the breakdown is the guard). */
function isReadyToShip(row: OrderRow): boolean {
  return (row.status ?? '').trim().toLowerCase() === 'ready to ship'
}

/** THE PICK PANE (D304, lane A3): Inventory's own
 *  `CardHero.tsx:CardPane`, reused whole rather than forked (`WalkCardPane` is deleted, not
 *  adapted). The "Pick N" line stands between the hero head and the photo; below the photo goes
 *  every on-hand copy of the card, `CardHero.tsx`'s sibling `CardLocations.tsx:CardLocations`,
 *  the walk's chosen copy first (`preserveOrder`, `currentKey`, D212). NO `CardDetailsSection` —
 *  the owner, Q6: "we don't need details on this screen." Mark sold and Undo reach each copy row
 *  through `renderAction`, calling back into `OrdersWalkPane.tsx:RowAction` exactly as the
 *  deleted pane did.
 *
 *  A COMPONENT OF ITS OWN, NOT AN INLINE BLOCK OF `PullStage` — `PullStage` is a 1,000-line
 *  function with dozens of its own hooks, and this pane's own local state (the box registry
 *  read, the broken/zoomed photo flags) belongs to the pane, not to the stage around it. Kept
 *  inline, adding hooks here once tripped a genuine, pre-existing "Rendered more hooks than
 *  during the previous render" crash in `PullStage` on the very next re-render (measured: any
 *  new unconditional hook placed near the end of that function reproduces it, on `main`, with no
 *  change of mine anywhere near it) — the fence around this lane does not cover diagnosing that,
 *  so it is flagged to the orchestrator rather than chased here. A separate component sidesteps
 *  it cleanly regardless: each component's hooks are its own, never `PullStage`'s. */

/** A CARD SHAPED ENOUGH FOR `CardHeroHead` TO DRAW, before `rawCards` has answered — or for a
 *  pooled copy, which never resolves one at all (D24). Filled from the take's own wire fields,
 *  the same ones the deleted `WalkCardPane` read directly rather than through a card. Every
 *  field this pane's own render path does not read is a plain, inert default: `photo: null`
 *  keeps this from ever composing a photo URL for a card it does not really have, and
 *  `stand_in` keeps the photo panel from reading that as a card with no photo. */
function syntheticCard(row: WalkRow): Row['card'] {
  const { take, copy } = row
  return {
    stand_in: copy.place.located === false ? 'unplaced' : 'unread',
    box: copy.place.located === false ? 0 : copy.place.box,
    index: copy.place.located === false ? 0 : copy.place.index,
    photo: null,
    set_hint: null,
    moved_from: null,
    set_name: take.set,
    rarity: take.rarity,
    metadata_finish: null,
    game: null,
    rarity_claim: null,
    note: null,
    captured_at: null,
    capture_id: copy.capture_id,
    cid: copy.cid,
    photo_sha256: null,
    photo_reclaimed_at: null,
    name: take.name,
    number: null,
    printed_total: null,
    number_display: take.number_display,
    confidence: null,
    sku: take.sku,
    condition: take.condition,
    state: copy.state,
    state_at: null,
    retire_reason: null,
    run: null,
  }
}

/** How many of the card one buyer is still owed. At none, a check only where the card was picked for that buyer
 *  (`takeBuyersOwed`), and `unpicked` where it was not: the words the pick chip says of the line. */
function TakeCount({ buyer, unpicked }: { readonly buyer: ReturnType<typeof takeBuyersOwed>[number]; readonly unpicked: string }) {
  if (buyer.owed > 0) return <span className="orders-take-n">×{buyer.owed}</span>
  if (!buyer.picked) return <span className="orders-take-n">{unpicked}</span>
  return (
    <span className="orders-take-n is-picked" role="img" aria-label="Picked">
      <Icon name="check" size={14} />
    </span>
  )
}

/** WHO THE CARD IS FOR, under the number to take: the first two names whole (one in a narrow pane, `.orders-take`), each
 *  with what that buyer is still owed, and every one of them behind "+N Buyers". The list opens over the page, so nothing
 *  moves (D313). A buyer with nothing left keeps the place, so the order holds (D181). */
function TakeBuyerNames({ buyers, unpicked }: { readonly buyers: ReturnType<typeof takeBuyersOwed>; readonly unpicked: string }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  /* A wide pane shows one name more, so its count of the rest is one less. */
  const rest = (shown: number) => (buyers.length - shown === 1 ? '+1 Buyer' : `+${buyers.length - shown} Buyers`)
  return (
    <>
      <ul className="orders-take-names" aria-label="Buyers of this card">
        {buyers.slice(0, 2).map((buyer, at) => {
          /* The name's last word and the count are one box (`.orders-take-tail`). */
          const cut = buyer.name.lastIndexOf(' ') + 1
          return (
            <li key={buyer.name}>
              {at === 0 ? <span className="orders-take-for">For </span> : null}
              {buyer.name.slice(0, cut)}
              <span className="orders-take-tail">
                {buyer.name.slice(cut)} <TakeCount buyer={buyer} unpicked={unpicked} />
              </span>
            </li>
          )
        })}
      </ul>
      {buyers.length < 2 ? null : (
        <Button
          ref={anchor}
          size="sm"
          className={buyers.length === 2 ? 'orders-take-all is-narrow-only' : 'orders-take-all'}
          iconRight="chevronDown"
          aria-haspopup="dialog"
          aria-expanded={open}
          words="not-in-vocabulary"
          onClick={() => setOpen((now) => !now)}
        >
          <span className="orders-take-narrow">{rest(1)}</span>
          {buyers.length === 2 ? null : <span className="orders-take-wide">{rest(2)}</span>}
        </Button>
      )}
      <Popover open={open} onClose={close} anchor={anchor} label={`All ${buyers.length} buyers of this card`} className="orders-take-pop">
        <ul>
          {buyers.map((buyer) => (
            <li key={buyer.name}>
              <span>{buyer.name}</span>
              <TakeCount buyer={buyer} unpicked={unpicked} />
            </li>
          ))}
        </ul>
      </Popover>
    </>
  )
}

function OrderPickPane({
  walk,
  owedBySku,
  shortBySku,
  foldedPicks,
  showBuyers,
  boxes,
  sections,
}: {
  readonly sections?: ReadonlyMap<number, readonly SectionDetail[]>
  readonly boxes: readonly BoxRecord[]
  readonly walk: OrderWalk
  readonly owedBySku: ReadonlyMap<string, number>
  readonly shortBySku: ReadonlyMap<string, number>
  /** The lines Hide picked has taken off the list, which say no shortage (`shortSharesOf`). */
  readonly foldedPicks: ReadonlySet<string> | undefined
  readonly showBuyers: boolean
}) {
  const { currentRow, currentGroup, currentWhere, currentCard } = walk

  const [broken, setBroken] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  useEffect(() => {
    setBroken(false)
    setZoomed(false)
  }, [currentRow?.copy.key])

  /* THE PICK CHIP HOLDS ITS WIDEST STATE FROM THE FIRST PAINT (D313). The buyers' names stand beside it on a wide pane
     (`.orders-take`), so a chip that grows ("Pick 1" to "Pick 4", or "Pick 4" and "3 here") would slide them. A sale can
     add a "here" or "short" pill the take did not show before, so the reserve reads every figure each take can reach by
     selling its copies (`reachablePickPeak`), not only the figures on show. The peak only rises. Each shape of chip
     keeps its own widest figures, so the reserve is the widest single state. */
  const peak = useRef<PickPeak>(NO_PICK_PEAK)
  /* The walk's pick lines, each once, and each one's share of its card's shortage. */
  const lines = useMemo(() => [...new Map(walk.rows.map((r) => [r.takeKey, r] as const)).values()], [walk.rows])
  const shorts = useMemo(() => shortSharesOf(lines, shortBySku, foldedPicks), [lines, shortBySku, foldedPicks])
  /* ONCE PER PLAN, NOT PER RENDER: the states are polynomial in a take's copies. */
  useMemo(() => {
    peak.current = reachablePickPeak(lines, owedBySku, peak.current, shorts)
  }, [lines, owedBySku, shorts])
  const reach = peak.current
  /* The arrows' row keeps its place on a failed read only where a card stood before. */
  const stood = useRef(false)
  if (walk.failure === null) stood.current = currentRow !== null && currentGroup !== null && currentWhere !== null
  if (walk.failure !== null) return <WalkReadFailed walk={walk} arrows={stood.current} />
  if (currentRow === null || currentGroup === null || currentWhere === null) return null
  const where = currentWhere
  const spareOpen = walk.openSpares.has(currentRow.takeKey)

  const waived = walk.waived.get(currentRow.takeKey) ?? 0
  const figure = pickFigureOf(currentRow.take, walkOwedOf(owedBySku, walk), shorts.get(currentRow.takeKey), walk.soldKeys, walk.pickedBy.get(currentRow.takeKey), waived)
  /* NOTHING LEFT TO PICK FOR THIS TAKE: a "Picked" pill, never "Pick 0". The line that says its card's shortage still
     says it beside that pill, as its row and the head do. */
  const picked = figure.done
  /* The line wants nothing and nothing was picked for it: its order dropped it, or another stop took it on. Where the
     card is short and no line asks a copy of it, the shortage stands alone, never "Pick 0". */
  const asksNone = currentRow.take.wanted === 0
  const notNeeded = asksNone && figure.short === 0
  /* The chip's words for a line that asks for nothing. */
  const noneSay = goneFromStop(currentRow.take, walk) ? 'Gone' : saleUntold(currentRow.take, walk) ? 'May Be Sold' : 'Not Needed'
  const elsewhere = !picked && figure.here < figure.of
  const shortCopies = figure.short
  /* THE HEAD RESOLVES FROM `take` UNTIL `rawCards` DOES — `currentCard` is null only
   *  transiently, on a fresh plan (`useOrderWalk`'s own comment), and `Orders.tsx`'s own read
   *  is what fills it in. `syntheticCard` fills a `CardHeroHead` with what the wire already
   *  told the walk (name, number, set, condition, sku) rather than showing a loading shape for
   *  a fact the screen already has most of — the same fallback the deleted `WalkCardPane` drew
   *  before this read answered. NEVER A PHOTOGRAPH ON THIS FALLBACK: a pooled copy's card is a
   *  live code (D24, opsec), and an unresolved one has none to show yet either — both read
   *  `photo: null`, which `PhotoPanel` draws as its own honest placeholder. */
  const row: Row = { key: currentRow.copy.key, card: currentCard ?? syntheticCard(currentRow) }
  /* A sold copy's photograph is named without its card number, which is the next card's now. */
  const label = currentRow.copy.place.label
  const place = label !== null && walk.soldKeys.has(currentRow.copy.key) ? placeWithoutCardOf(label) : label
  const said = place === null ? placeSaid(currentRow.copy.place, currentRow.copy.key) : sayPlace(place)
  /* THE SAME BAND INVENTORY DRAWS (`CardHero.tsx:CardHeroHead`), fed from the walk's own group.
     `hidden` is 0 because the walk folds nothing (`preserveOrder`), and `cap` is null because a take
     carries no ceiling: a screen that cannot say the ceiling draws no meter. */
  /* THE ON HAND FIGURE READS `group.on_hand`, SO A COPY SOLD THIS WALK LEAVES IT AT ONCE (`group.copies` is netted too): `groupOf` keeps every take copy (the rows still draw sold ones), and the focus re-read that would drop them has not run yet. */
  const onHandCopies = currentGroup.copies.filter((copy) => !walk.soldKeys.has(copy.key))
  const onHandGroup = { ...currentGroup, copies: onHandCopies, on_hand: onHandCopies.length }
  const figures: HeroFigures = { group: onHandGroup, listedAt: currentGroup.live_as_of, hidden: 0, cap: null, onHandOnly: true }
  return (
    <>
      <CardPane
        row={row}
        /* The walk's cards, so the cards of one box with no run ask for their store prices in one read. */
        boxRows={walk.rows.map((r) => ({ key: r.copy.key, card: walk.rawCards.get(`${r.copy.place.box}/${r.copy.place.index}`) ?? syntheticCard(r) }))}
        game={gameWord(row.card)}
        finish={currentRow.take.finish ?? null}
        /* THE NUMBER TO TAKE LEADS ITS OWN LINE under the card head, so no fact and no name can push it out of sight.
           The buyers follow it. */
        queued={
          <div className="orders-take">
            <span className="orders-pick-chip">
              {/* ONE SPOKEN NAME FOR THE LIVE PILLS: read pill by pill they run together ("Pick 4 3 here"), so the group carries the
                  sentence with its pauses. The reserve below is aria-hidden and adds nothing to it. */}
              <span
                className="orders-pick-live"
                role="group"
                aria-label={[
                  ...(picked ? ['Picked'] : notNeeded ? [noneSay] : asksNone ? [] : [`Pick ${figure.total}`]),
                  ...(elsewhere ? [`${figure.here} here`] : []),
                  ...(shortCopies > 0 ? [`${shortCopies} short`] : []),
                ].join(', ')}
              >
                {/* "PICKED" BESIDE A SHORTAGE DRAWS NO TICK AND SITS CLOSER (`.orders-pick-snug`): the two pills then take no more
                    room than "Pick 1" and its shortage, so the set name before the chip is not cut for them. */}
                {picked ? (
                  shortCopies > 0 ? <Pill tone="ok" className="orders-pick-snug">Picked</Pill> : <Pill tone="ok" icon="check">Picked</Pill>
                ) : notNeeded ? <Pill>{noneSay}</Pill> : asksNone ? null : <Pill tone="accent">Pick {figure.total}</Pill>}
                {elsewhere ? (
                  <>
                    {' '}
                    <Pill>{figure.here} here</Pill>
                  </>
                ) : null}
                {shortCopies > 0 ? (
                  <>
                    {' '}
                    <Pill tone="warn">{shortCopies} short</Pill>
                  </>
                ) : null}
              </span>
              {/* THE RESERVE: empty pills whose text is paint (`::before`), so it is never read, never selected and never in the text. One
                  reserve per shape of chip a take can reach, each at that shape's widest figures (`reachablePickPeak`), all in the chip's one
                  grid cell: the chip is as wide as its widest single state, never the sum of them. */}
              <span className="orders-pick-reserve" aria-hidden="true">
                <span className="bn-pill" data-text={`Pick ${reach.plain.n}`} />
              </span>
              {/* "Picked" is reachable from every row (the last sale), so its width is held from the first paint. */}
              <span className="orders-pick-reserve" aria-hidden="true">
                <span className="bn-pill" data-text="Picked">
                  <Icon name="check" size={12} />
                </span>
              </span>
              {reach.picked ? (
                <span className="orders-pick-reserve" aria-hidden="true">
                  <span className="bn-pill orders-pick-snug" data-text="Picked" />
                  <span className="bn-pill" data-text={`${reach.picked.short} short`} />
                </span>
              ) : null}
              {/* A return to the window can turn a line "Not Needed" or "May Be Sold", so those widths are held too. */}
              <span className="orders-pick-reserve" aria-hidden="true">
                <span className="bn-pill" data-text="Not Needed" />
              </span>
              <span className="orders-pick-reserve" aria-hidden="true">
                <span className="bn-pill" data-text="May Be Sold" />
              </span>
              {reach.here ? (
                <span className="orders-pick-reserve" aria-hidden="true">
                  <span className="bn-pill" data-text={`Pick ${reach.here.n}`} />
                  <span className="bn-pill" data-text={`${reach.here.here} here`} />
                </span>
              ) : null}
              {reach.short ? (
                <span className="orders-pick-reserve" aria-hidden="true">
                  <span className="bn-pill" data-text={`Pick ${reach.short.n}`} />
                  <span className="bn-pill" data-text={`${reach.short.short} short`} />
                </span>
              ) : null}
              {reach.both ? (
                <span className="orders-pick-reserve" aria-hidden="true">
                  <span className="bn-pill" data-text={`Pick ${reach.both.n}`} />
                  <span className="bn-pill" data-text={`${reach.both.here} here`} />
                  <span className="bn-pill" data-text={`${reach.both.short} short`} />
                </span>
              ) : null}
            </span>
            {showBuyers ? <TakeBuyerNames key={currentRow.takeKey} buyers={takeBuyersOwed(currentRow.take, walk)} unpicked={notNeeded ? noneSay : 'Not Needed'} /> : null}
          </div>
        }
        figures={figures}
        detail={
          <>
            <CardLocations
              group={where}
              persona="owner"
              onSell={walk.onSell}
              busyKey={walk.busyCopy}
              soldKeys={walk.soldKeys}
              soldLosesNumber
              sections={sections}
              currentKey={currentRow.copy.key}
              preserveOrder
              renderAction={(copy) => {
                const at = where.copies.findIndex((one) => one.key === copy.key)
                return <RowAction walk={walk} copy={copy} pick={currentRow} hint={at >= 0 && at < 9 ? String(at + 1) : undefined} />
              }}
            />
            {/* THE SPARES, FOLDED (the owner's ruling): copies of this pick the solver did not choose. Opened, they
                are more copy rows in the same list, sold through the same press, and the digits continue into them. */}
            {walk.currentSpares === 0 ? null : (
              <div className="orders-walk-spares">
                <Button
                  variant="ghost"
                  size="lg"
                  iconRight={spareOpen ? 'chevronUp' : 'chevronDown'}
                  aria-expanded={spareOpen}
                  words="not-in-vocabulary"
                  onClick={() => walk.toggleSpares(currentRow.takeKey)}
                >
                  {walk.currentSpares} more elsewhere
                </Button>
              </div>
            )}
          </>
        }
        photo={{
          label: place ?? said,
          absent: broken,
          onAbsent: () => setBroken(true),
          nonce: null,
          onZoom: () => setZoomed(true),
          reshoot: null,
          boxes,
        }}
      />
      <PickNav walk={walk} />
      {!zoomed ? null : (
        <Overlay kind="lightbox" label="The photograph, full size" onClose={() => setZoomed(false)}>
          <img src={photoSrc(row, null) ?? undefined} alt={`The card photographed at ${said}`} />
        </Overlay>
      )}
    </>
  )
}

function PullStage({
  payload,
  store,
  rawCards,
  storeFailed,
  onRereadStore,
  failure,
  busy,
  emptyWell,
  receipt,
  onPull,
  onWalkPull,
  onWalkUndo,
  onFill,
  onDeclareKind,
  onCloseLine,
  onStandDownOrder,
  onReopen,
  onPutBack,
  onFetch,
  statusControl,
  statusPanel,
  onReread,
  storeControls,
  fetchTrouble,
  signInRefused,
  emptyTrouble,
  onManageClosed,
}: {
  /** The last failure is an expired TCGplayer sign-in. */
  readonly signInRefused: boolean
  /** What the last press's failure draws, under the filter bar and on the empty path. */
  readonly fetchTrouble: ReactNode
  /** What the last press's failure draws under the empty state of a list with no buyer on it, or null. */
  readonly emptyTrouble: ReactNode
  /** The Manage sheet was closed: what it was saying has been read. */
  readonly onManageClosed: () => void
  readonly onReopen: ReopenHandler
  readonly payload: OrdersPayload | null
  /** Every on-hand copy the store holds, keyed by sku. Null while the first read is in flight and
   *  null again when one fails — the maps then draw the resolver's picks alone. */
  readonly store: StoreCopies | null
  /** The same read, whole — `InventoryCard` by `box/index`, for the walk pane's own
   *  `CardHeroHead`/`CardDetailsSection` (§13: inventory's card pane, unchanged). */
  readonly rawCards: ReadonlyMap<string, InventoryCard>
  readonly storeFailed: boolean
  readonly onRereadStore: () => void
  readonly failure: Trouble | null
  readonly busy: string | null
  readonly emptyWell: ReactNode
  /** The last fetch's receipt, or null before one has been pressed. */
  readonly receipt: ReactNode
  readonly onPull: PullHandler
  /** `Walk the boxes`' own pull and undo — `OrdersWalk.tsx`'s own shape, over the same
   *  underlying write `onPull` makes for `By buyer`. */
  readonly onWalkPull: WalkPullFn
  /** Add orders and Cards to pull, drawn on the filter bar's own line. */
  readonly storeControls: ReactNode
  readonly onWalkUndo: WalkUndoFn
  readonly onFill: FillHandler
  readonly onDeclareKind: KindHandler
  readonly onCloseLine: CloseLineHandler
  readonly onStandDownOrder: (order: OrderRow, reason: OrderCloseReason) => void
  readonly onPutBack: PutBackHandler
  readonly onFetch: () => void
  readonly statusControl: ReactNode
  readonly statusPanel: ReactNode
  readonly onReread: () => void
}) {
  const hub = useHub()
  const counts = payload?.resolution.counts ?? null

  /* THE PHONE THRESHOLD (lane A5, layout R, Q4: "the walk, with the card in a sheet" on a
   *  phone). A callback ref, `RailFrame`'s own pattern: the body can mount for the first time on
   *  any render (an early return above draws no `.orders-body` at all until the payload is in),
   *  so a plain `useRef` + one-shot effect would miss it — the node has to arrive through state
   *  for the observer to ever attach. THESE HOOKS ARE DECLARED HERE, BEFORE EVERY EARLY RETURN
   *  BELOW, ON PURPOSE: a hook added near this function's own end reproduces a real, pre-existing
   *  "Rendered more hooks than during the previous render" crash on the next re-render (see
   *  `OrderPickPane`'s own comment) — because a render that takes one of those early returns
   *  skips every hook declared after it. Declared up here, both run on every render regardless of
   *  which return this function takes. */
  /* THE PHONE THRESHOLD IS CSS (a container query, D123), never a width read on render: a measured
   *  width picks its layout after the first paint, and the column then moves under the hand
   *  (D313, class J). `.orders-cardcol` is drawn from 560px of column up and hidden under it, and
   *  both panes stay mounted. The one JS read is at the PRESS, in `openCardSheet`: a tap on a walk
   *  row opens the card in a sheet only where the column has no room to draw it beside the walk. */
  const orderBody = useRef<HTMLDivElement | null>(null)
  /* A PANE TALLER THAN THE WINDOW IS NOT STICKY, and never scrolls inside itself (the owner: no inner scroll on
   *  copy rows). A sticky column holds its top edge, so its lower copies (spares open, many copies) could never be
   *  reached; `data-tall` hands it back to the page's own scroll. A callback ref, for the reason above. */
  const tallWatch = useRef<(() => void) | null>(null)
  const cardcolNode = useRef<HTMLDivElement | null>(null)
  const cardcolRef = useCallback((node: HTMLDivElement | null) => {
    cardcolNode.current = node
    tallWatch.current?.()
    tallWatch.current = null
    if (node === null) return
    const mark = () => {
      if (node.hasAttribute('data-tall')) {
        // Static, so its height is its own: it stays static until it fits again.
        if (node.getBoundingClientRect().height <= window.innerHeight - 32) node.removeAttribute('data-tall')
      } else if (node.getBoundingClientRect().height > window.innerHeight - 32) node.setAttribute('data-tall', 'true')
    }
    mark()
    const watch = new ResizeObserver(mark)
    watch.observe(node)
    window.addEventListener('resize', mark)
    tallWatch.current = () => {
      watch.disconnect()
      window.removeEventListener('resize', mark)
    }
  }, [])
  const openCardSheet = () => {
    if ((orderBody.current?.getBoundingClientRect().width ?? Infinity) < 560) setCardSheetOpen(true)
  }
  /** THE CARD SHEET (phone only): closed until a walk row is tapped (`WalkList`'s own `onPick`).
   *  Left open across a pick — stepping to the next row updates the same sheet's content rather
   *  than closing it, the way `currentRow` already re-renders the sticky desk pane in place. */
  const [cardSheetOpen, setCardSheetOpen] = useState(false)

  /* THE BOX REGISTRY, ONE READ FOR THE WHOLE SCREEN (A4, lifted out of the pane alone): the
   *  copies list draws the section strip and the ruler the same way `Inventory.tsx` does, off
   *  the same `getBoxes()` call `layoutsOf` already turns into a per-box map there — shared by
   *  the pane's own `CardLocations` and the walk list's, never a second read of the same fact.
   *  Allowed to fail without anybody hearing, same as `BoxBrowse.tsx`'s own read — both draw
   *  their copies honestly with no `sections` at all. */
  const [boxRecords, setBoxRecords] = useState<readonly BoxRecord[]>([])
  useEffect(() => {
    let live = true
    getBoxes()
      .then((summary) => {
        if (live) setBoxRecords(Array.isArray(summary.boxes) ? summary.boxes : [])
      })
      .catch(() => {
        // Deliberately nothing: see the comment above.
      })
    return () => {
      live = false
    }
  }, [])
  const sections = useMemo(() => (boxRecords.length === 0 ? NO_SECTIONS : layoutsOf(boxRecords)), [boxRecords])

  /* ------------------------------------------------------------- the buyer list's own view */

  /* THE LIST'S VIEW LIVES IN THE URL (FLT-11, D285): a link, a bookmark and Back
   *  restore it, and nothing about it is kept on the device. `q` is the search, `show` and
   *  `status` the two facets (read below, once their options are known), `sort`/`dir` the sort,
   *  `unknown` the hide toggle. A sort press re-sorts at once (FLT-01, amending D296). */
  const [query, setQuery] = useViewParam('q')
  const [sort, setSort] = useSortParam<OrderSortKey>(SORT_AT_REST, { options: SORT_OPTIONS })
  const [hideUnknown, setHideUnknown] = useViewFlag('unknown', false)
  /* EVERY OPEN BUYER WHO STILL WAITS FOR A CARD SHOWS AT REST, one with nothing on hand too (D270), so "Hide
     unpullable" is off at rest. A buyer whose open orders are all shipped or completed at TCGplayer is held back,
     counted on the count line (on the empty state where that leaves no row), and shown by its press. Start Walk ticks only buyers with something to pick, and the
     buyer opened first is one of them. A link that names its own view (a state, a status, a buyer, an order, a
     search) holds no buyer back. Read once, at mount, so a pick made later never flips the rest state under the
     hand. */
  const viewQuery = useViewQuery()
  /* NOT IN THE PUBLISHED DEMO (a stopgap, named, DEBT60): no buyer is held back there, and Start Walk ticks every
     walkable buyer. The committed mirror's open orders all read "Completed - Paid", so the hold would leave the demo
     with no open buyer at rest. The demo refuses a ticked set its recording holds no plan for, and
     `app/tests/demo-coverage.spec.ts` reads the walk-all plan. Module-local, like `OrdersShipStage.tsx`'s own, so an
     ordinary build folds it. */
  const IS_DEMO = __BN_DEMO__
  /* THE OLD URL VALUE STILL WORKS: `show=missing` was this facet's value before it was named Flagged. */
  useEffect(() => {
    const old = viewQuery.getAll('show')
    if (old.includes('missing')) patchViewQuery({ show: old.map((value) => (value === 'missing' ? FLAGGED_FACET : value)) })
  }, [viewQuery])
  const [restAtMount] = useState(() => !['show', 'status', 'buyer', 'order', 'q', 'unknown'].some((key) => viewQuery.has(key)))
  const [hideUnpullable, setHideUnpullable] = useViewFlag('pullable', false)
  const [showShipped, setShowShipped] = useViewFlag('shipped', false)

  /* THE SECOND TIER'S CACHE: real picks and places, fetched on demand for exactly the orders
   *  this screen is looking at (`POST /orders/picks`, `server/capture_server.py:do_orders`'s
   *  own comment). `GET /orders` answers `picks: []` on every line now — decorating one was
   *  52% of that route's wall time for a buyer nobody had opened — so this map is where the
   *  real thing lands once asked for, keyed by order key, and it is dropped whole every time
   *  `payload` changes: a pull, a fill or a close refetches `payload`, and a picks cache keyed
   *  to the last snapshot would go on showing a copy as free (or spoken for) after the write
   *  that changed it. */
  const [detail, setDetail] = useState<Map<string, ResolvedOrder>>(new Map())
  /* THE IN-FLIGHT SET, AND WHY `detail` ALONE CANNOT DO THIS JOB. React state does not settle
   *  inside one render pass: opening a buyer whose group is still assembling (the buyer effect
   *  below, `selectedGroup` moving from null to a group across the first few renders after
   *  mount) re-runs the effect several times before the first `fetchOrderPicks` promise has
   *  resolved, and every one of those renders sees the SAME empty `detail` — so the dedupe
   *  check `!detail.has(key)` passes every time and queues another identical request. Measured
   *  against the seeded server on :8265 (2026-09-17): a fresh `#/orders` load with a
   *  four-order buyer selected by default fired SEVEN identical `POST /orders/picks` calls,
   *  all carrying the same four keys, before any of them had landed.
   *
   *  `pendingPicks` marks a key SYNCHRONOUSLY, in the same tick the fetch is initiated —
   *  before the `await` — which is the one thing a ref can do that state cannot. It is
   *  checked ALONGSIDE `detail`, never instead of it: `detail` is what stops an ALREADY
   *  ANSWERED key from being asked again; the ref is what stops a key from being asked twice
   *  while its first answer is still on the wire.
   *
   *  CLEARED ON SETTLE, INCLUDING ON FAILURE — `.finally()`, not the `.then()` branch alone.
   *  A rejected fetch that left its key in the set would make that order unfetchable for the
   *  rest of the mount: a permanently empty panel, which is a worse defect than the duplicate
   *  calls this fixes.
   *
   *  AND CLEARED ON THE SAME TRANSITION THAT DROPS `detail` — a pull, a fill or a close
   *  refetches `payload`, and a stale in-flight entry surviving that transition would suppress
   *  the very refetch the `detail` reset exists to force, leaving the panel showing nothing
   *  after a write that changed what it should show. */
  const pendingPicks = useRef<Set<string>>(new Set())
  /** EVERY KEY ALREADY ANSWERED FOR THIS `payload`, whether the answer carried it or not. An
   *  answer that leaves a key out (an order the server no longer resolves) still replaces
   *  `detail`, and `detail` alone would ask for that key again on the next render, for ever:
   *  4,934 requests in 10 s, measured. Cleared with `pendingPicks`, on a real payload change. */
  const askedPicks = useRef<Set<string>>(new Set())
  /* GUARDS AGAINST STRICTMODE'S OWN DOUBLE-FETCH, WHICH IS A SECOND REAL BUG THIS RESET
   *  EFFECT CAN CAUSE, AND A REFERENCE CHECK DOES NOT FIX. `main.tsx` mounts under
   *  `<StrictMode>`, and the mount effect above that calls `reread()` (`getOrders()`) has no
   *  guard of its own against StrictMode's double-invoke — so on mount it makes TWO separate
   *  `GET /orders` calls and lands TWO genuinely distinct `payload` objects, back to back,
   *  before this screen has done anything. Comparing `payload` BY REFERENCE (an earlier
   *  version of this effect did) treats that second, content-identical answer as a real
   *  change: it wipes `pendingPicks` out from under the buyer-fetch effect's first in-flight
   *  request, whose own dedupe then sees an empty set again and fires a second, fully
   *  redundant `POST /orders/picks` for the same keys. Measured: the spec case below caught
   *  this as TWO identical calls where the ref alone should have left one.
   *
   *  So this compares CONTENT, not identity: `JSON.stringify(payload)`. Two consecutive
   *  reads of an unchanged store serialize identically and are treated as no change at all
   *  — cheap correctness here, since this only runs when `payload`'s reference changes at
   *  all, never on every render. A REAL change — a pull, a fill, a close, or a poll that
   *  actually found something different — serializes differently and resets exactly as
   *  before. This is also why a coarser signature (say, just the resolved orders' KEYS) was
   *  rejected: a pull that records a copy without removing the order from `resolution`
   *  (still short, now for one fewer copy) would leave that narrower signature unchanged and
   *  suppress the very refetch the reset exists to force — the stale-picks-after-pull defect
   *  by another door. */
  const payloadSignature = useRef<string | null>(null)
  useEffect(() => {
    const signature = payload === null ? null : JSON.stringify(payload)
    if (payloadSignature.current === signature) return
    payloadSignature.current = signature
    setDetail(new Map())
    pendingPicks.current = new Set()
    askedPicks.current = new Set()
  }, [payload])

  /** Fetch real picks for exactly the keys not already answered and not already in flight,
   *  in one batched `POST /orders/picks` — the one door both fetch effects below use, so the
   *  dedupe rule lives in one place rather than twice. */
  const fetchMissingPicks = useCallback((keys: readonly string[]) => {
    const missing = keys.filter(
      (key) => !detail.has(key) && !pendingPicks.current.has(key) && !askedPicks.current.has(key),
    )
    if (missing.length === 0) return
    for (const key of missing) pendingPicks.current.add(key)
    fetchOrderPicks(missing)
      .then((found: OrderPicksPayload) => {
        for (const key of missing) askedPicks.current.add(key)
        setDetail((prev) => {
          const next = new Map(prev)
          for (const one of found.orders) next.set(one.key, one)
          return next
        })
      })
      .catch(() => {
        /* Best-effort: the lite tier already in `answers` is a safe fallback (an empty pick
         *  list, never a wrong one), so a failed fetch here leaves the detail view showing
         *  no copies rather than crashing it. Clearing the ref below (not skipped on this
         *  branch) is what lets the next render of this buyer or walk retry. */
      })
      .finally(() => {
        for (const key of missing) pendingPicks.current.delete(key)
      })
  }, [detail])

  /** The resolution, keyed so a row can find its own — the lite line from `payload` overlaid
   *  with the real one from `detail` wherever this screen has actually fetched it. Every
   *  consumer of `answers` gets real `picks` for an order once fetched and an honest empty
   *  list (never a guess) until then; the buyer list itself never notices the difference,
   *  because `statusOf`/`worstStatus`/`passesHideUnknown` read `line.reason` alone. */
  const answers = useMemo(() => {
    const out = new Map<string, ResolvedOrder>()
    for (const one of payload?.resolution.orders ?? []) out.set(one.key, detail.get(one.key) ?? one)
    return out
  }, [payload, detail])

  /** Which open order was offered which copy — over what THIS screen has fetched real picks
   *  for, never the whole resolution (which no longer carries any). A copy in an order this
   *  screen has not opened is not claimed here; it is not offered anything either, since
   *  nothing renders a copy map for it. */
  const claims = useMemo(() => indexClaims(answers), [answers])

  /** The Ship stage's lane for an order, when an export is loaded. View-only. */
  const lanesByOrder = useMemo(() => {
    const out = new Map<string, ShippingLane>()
    for (const row of hub.batch?.rows ?? []) out.set(row.order, row.lane)
    return out
  }, [hub.batch])

  /* THE OPEN/DONE SPLIT IS `open`, the ledger's answer — never the feed's `status` string. */
  const { open, done } = useMemo(() => {
    const all = payload?.orders ?? []
    return { open: all.filter((one) => one.open), done: all.filter((one) => !one.open) }
  }, [payload])

  /* GROUPED BY BUYER, NOT BY ORDER NUMBER (`D193`). `groupBuyers` is
     pure and takes its own clock, so it is pinned to the render that saw this `payload` rather
     than re-run on every tick. */
  const groups = useMemo(() => groupBuyers(payload?.orders ?? [], Date.now()), [payload])
  const allGroups = useMemo(() => [...groups.recent, ...groups.earlier], [groups])

  /* ------------------------------------------------ the buyer list: one unit, the buyer */

  /* A BUYER'S STATE IS ITS WORST OPEN ORDER, one per buyer (UX-199), and the "Show" facet
     filters on exactly that state (UX-171): "Short" lists only buyers who are short. Every count
     in the bar is buyers, the rows the list draws (UX-172). */
  const statusByGroup = useMemo(() => {
    const out = new Map<string, Status>()
    for (const group of allGroups) out.set(group.key, worstStatus(group, answers))
    return out
  }, [allGroups, answers])

  /* A BUYER FINISHED ON THIS SCREEN STAYS ON IT, marked done, until the next visit (the owner's
     "nothing jumps" ruling, FLT-22, read for this list; UX-197): the last Mark sold never pulls
     the row, or the walk, out from under the hand. A STAND-DOWN IS NOT A FINISH: it is the press
     that takes a buyer out of Open. */
  /* Keyed by buyer. A finished buyer owes nothing, so it sorts with the ready buyers (D296): it
     has no open order left to say so itself. */
  /* TAKEN IN THE RENDER THAT SEES THE BUYER FINISH (React's "adjust state during render"), never in
     an effect: an effect let one committed render drop the buyer from the list, move the selection
     to the next buyer and ask for that buyer's walk (the re-review's race, round 3). */
  const [finished, setFinished] = useState<ReadonlySet<string>>(new Set())
  const [seenGroups, setSeenGroups] = useState(allGroups)
  if (seenGroups !== allGroups) {
    const openNow = new Set(allGroups.filter((group) => group.open.length > 0).map((group) => group.key))
    const left = seenGroups.filter((group) => group.open.length > 0 && !openNow.has(group.key))
    setSeenGroups(allGroups)
    if (left.length > 0) {
      const now = new Map(allGroups.flatMap((group) => group.orders.map((order) => [order.key, order] as const)))
      setFinished((prev) => {
        const next = new Set(prev)
        for (const group of left) {
          if (group.open.some((order) => stoodDownSince(order, now.get(order.key)))) next.delete(group.key)
          else next.add(group.key)
        }
        return next
      })
    }
  }
  /* The state the Show facet and the ready sort may take a buyer by. A buyer whose walked orders all went out has
     none: their pill says the feed's one word (`statusPill`), and the list must not contradict it. */
  const stateOf = (group: BuyerGroup) => (walksOnlyGoneOut(group) ? null : statusByGroup.get(group.key))
  /* READY FIRST (D296): every owed copy is in the boxes. A buyer who BECOMES ready mid-view does
     not jump: `take` below holds every row where it stood until the next sort, filter or search
     press retakes the order. */
  const readyOf = (group: BuyerGroup) => finished.has(group.key) || (group.open.length > 0 && stateOf(group) === 'ready')

  const feedStatuses = useMemo(() => statusVocabulary(payload?.orders ?? []), [payload])
  const facetShape: readonly FilterFacet[] = useMemo(
    () => [
      {
        key: 'show',
        label: 'Show',
        options: SHOW_ORDER.map((value) => ({ value, label: showLabel(value) })),
        /* THE LANDING VIEW IS A VISIBLE PICK, never a hidden base: Open is selected at rest. */
        defaultPicks: restAtMount ? ['open'] : [],
      },
      { key: 'status', label: 'Status', options: feedStatuses.map((one) => ({ value: one.status, label: one.status })) },
    ],
    [feedStatuses, restAtMount],
  )
  const [picked, setPicked] = useFacetParams(facetShape)
  const shows = (picked.show ?? NO_SHOWS) as readonly ShowValue[]
  const statuses = picked.status ?? []

  /* Open and Done read the ledger's own `open` (D63): a buyer whose only owing orders shipped is
     under Done, and walkable from there. */
  const inOpenBase = (group: BuyerGroup) => group.open.length > 0 || finished.has(group.key)
  const inDoneBase = (group: BuyerGroup) => group.open.length === 0
  const passesFeed = (group: BuyerGroup) =>
    statuses.length === 0 || group.orders.some((order) => statuses.includes((order.status ?? '').trim()))
  const passesSearch = (group: BuyerGroup) =>
    matchQuery(query, { text: [group.name, buyerLabel(group), ...group.orders.map((order) => order.number), ...group.orders.map(shipToOf)] })
  /* A buyer still owed a copy that is on hand. A finished or done buyer has nothing to pull and
     stays: "Hide unpullable" hides open buyers only. */
  const groupPullable = (group: BuyerGroup) => group.open.length === 0 || hasPick(group.open, answers)
  /* MEMBERSHIP IS FROZEN WHEN TAKEN (D181, D313): a sale that takes a buyer's last on-hand card, or closes the last
     order still to send, must not drop the buyer from the list under the hand. `pins` is who was pullable, and who had
     an order to send, when the view was last set by an explicit input (the same moment `take` below is retaken), and
     they stay until the next one. A buyer who BECOMES either still shows at once. */
  const [pins, setPins] = useState<Pins>(NO_PINS)
  const kept = (group: BuyerGroup) => groupPullable(group) || pins.pickable.has(group.key)
  const passesPullable = (group: BuyerGroup) => !hideUnpullable || kept(group)
  const passesHide = (group: BuyerGroup) => passesHideUnknown(group, hideUnknown, answers) && passesPullable(group)
  /* AT REST: opened by no link, Show still on Open alone, no status picked. A pick that moves from that holds no buyer
     back. */
  const restsAt = (picks: readonly ShowValue[]) =>
    !IS_DEMO && restAtMount && statuses.length === 0 && picks.length === 1 && picks[0] === 'open'
  const resting = restsAt(shows)
  const waits = (group: BuyerGroup) => !openAllGone(group) || pins.waiting.has(group.key)
  const passesGone = (group: BuyerGroup, picks: readonly ShowValue[]) => showShipped || !restsAt(picks) || waits(group)
  /* A shortage two buyers share is neither buyer's own, so their pills stay as they are. "Partly picked" still lists
     them: Home counts their orders (`missingCopies`), and its press opens this list. */
  const sharedShort = useMemo(() => {
    const open = allGroups.flatMap((group) => group.open)
    return new Set(openOrdersWanting(open, answers, copiesBySku(open, answers), 'shared'))
  }, [allGroups, answers])
  /* "Partly picked" also lists by copies: a shortage two buyers share, and one on an order that went out, which does not
     decide the buyer's state (`statusOrdersOf`). Every count of open orders takes a shipped one in (D63), so
     `missingCopies` counts both, and Home's press opens this list. */
  const listedShort = (group: BuyerGroup) =>
    group.open.some((order) => sharedShort.has(order.key)) ||
    groupFacetCopies({ ...group, open: group.open.filter(hasGoneOut) }, answers, 'short').copies > 0
  /* SEVERAL PICKS, ONE FACET (owner's ruling 2026-09-28, D270): a group passes when it matches ANY
     picked value. "Done" is read against the closed groups, every other value against the open
     ones, so Done plus another pick is the union of both sets. */
  const matchesShow = (group: BuyerGroup, value: ShowValue) =>
    value === 'done'
      ? inDoneBase(group)
      : value === 'open'
        ? inOpenBase(group)
        : inOpenBase(group) &&
        (value === FLAGGED_FACET || value === NONE_LEFT_FACET
          ? groupFacetCopies(group, answers, value).copies > 0
          : stateOf(group) === value || (value === 'short' && listedShort(group)))
  const passesShow = (group: BuyerGroup) => shows.length === 0 || shows.some((value) => matchesShow(group, value))

  /* THE DRAWERS SORT REUSES THE WALK PLANNER'S OWN SOLVE (`D296`), never a second
   *  box-counting pass: one `POST /orders/walk-plan` over every walkable order on the screen,
   *  fetched only while this sort is picked (`sort.key === 'drawers'`) — the same lazy shape
   *  `useOrderWalk` already uses for the walk itself, over the wider set here. */
  const orderToGroup = useMemo(() => {
    const out = new Map<string, string>()
    for (const group of allGroups) for (const order of group.orders) out.set(order.key, group.key)
    return out
  }, [allGroups])
  const walkableKeysAll = useMemo(
    () => allGroups.flatMap((group) => group.orders.filter(ownsAWalkableBody).map((order) => order.key)),
    [allGroups],
  )
  const walkableKeysSig = useMemo(() => [...walkableKeysAll].sort().join(' '), [walkableKeysAll])
  const [drawerPlan, setDrawerPlan] = useState<WalkPlan | null>(null)
  const drawerAsked = useRef<string | null>(null)
  /* A COUNT THAT COULD NOT BE READ IS SAID: the list would otherwise stand in date order, or in an older count's order,
     with nothing to show it under "Fewest drawers". */
  const [drawersFailed, setDrawersFailed] = useState(false)
  const [drawerAttempt, setDrawerAttempt] = useState(0)
  useEffect(() => {
    if (sort.key !== 'drawers' || walkableKeysAll.length === 0) {
      setDrawerPlan(null)
      drawerAsked.current = null
      setDrawersFailed(false)
      return
    }
    if (drawerAsked.current === walkableKeysSig) return
    const asked = walkableKeysSig
    drawerAsked.current = asked
    walkPlan(walkableKeysAll)
      .then((got) => {
        if (drawerAsked.current !== asked) return
        setDrawerPlan(got)
        setDrawersFailed(false)
      })
      .catch(() => {
        /* This ONE SORT is stale, not the screen. With no earlier count, every `drawersOf` call answers `null` (below),
           which the comparator treats as "not yet known". An earlier count is kept, so a failed re-read never re-ranks
           the list. The ask is forgotten, so the next one reads again. */
        if (drawerAsked.current !== asked) return
        drawerAsked.current = null
        setDrawersFailed(true)
      })
  }, [sort.key, walkableKeysAll, walkableKeysSig, drawerAttempt])
  const drawerCounts = useMemo(
    () => (drawerPlan === null ? new Map<string, number>() : drawerCountsFromPlan(drawerPlan, orderToGroup)),
    [drawerPlan, orderToGroup],
  )
  const sortInputs: OrderSortInputs = useMemo(
    () => ({
      valueOf: groupOrderValue,
      cardsOf: groupCardsOwed,
      drawersOf: (group) => (drawerPlan === null ? null : (drawerCounts.get(group.key) ?? 0)),
    }),
    [drawerPlan, drawerCounts],
  )

  const basisSig = [sort.key, sort.dir, shows.join(','), statuses.join(','), query, hideUnknown, hideUnpullable, showShipped, drawerPlan !== null].join('\u0000')
  /* PINNED ONLY GROWS WITHIN ONE VIEW: a buyer seen pullable, or with an order to send, is pinned at once (the first
     read may land after the view was taken), and a sale can only remove either, never a pin. */
  const pinsNow = pins.sig === basisSig ? pins : NO_PINS
  /* Only a buyer with open work: one with none passes without a pin, and a pin taken then would
     keep it in the list when an Undo reopens it with nothing on hand. */
  const unpinned = (has: (group: BuyerGroup) => boolean, pinned: ReadonlySet<string>) =>
    allGroups.filter((group) => group.open.length > 0 && !pinned.has(group.key) && has(group)).map((group) => group.key)
  const newPickable = unpinned(groupPullable, pinsNow.pickable)
  const newWaiting = unpinned((group) => !openAllGone(group), pinsNow.waiting)
  if (pins.sig !== basisSig || newPickable.length > 0 || newWaiting.length > 0) {
    setPins({ sig: basisSig, pickable: new Set([...pinsNow.pickable, ...newPickable]), waiting: new Set([...pinsNow.waiting, ...newWaiting]) })
  }
  const base = allGroups
  const freshShownGroups = sortGroups(
    base.filter((group) => passesFeed(group) && passesSearch(group) && passesHide(group) && passesShow(group) && passesGone(group, shows)),
    sort,
    readyOf,
    sortInputs,
  )

  /* THE POSITION FREEZE (D181, D313): "Dollar value", "Card count" and "Fewest drawers" all
   *  read fields a Mark Sold or an Undo changes mid-view, so sorting `payload`'s live numbers
   *  on every render would re-rank the list under the operator's hand the moment a write
   *  lands. `take` is `freshShownGroups`' own order the last time an EXPLICIT input changed
   *  it (the sort control, a facet, a search keystroke) — retaken here, during render, the
   *  same "adjust state during render" idiom `finished` above already uses, never in an
   *  effect (the same race that idiom exists to avoid). A write's own re-render changes
   *  `payload` and re-derives `freshShownGroups`' live figures, but not `basisSig`, so the
   *  freeze holds; `applyTake` still draws a genuinely new arrival, appended after every
   *  known row in `freshShownGroups`' own order. */
  /* `drawerPlan !== null` RETAKES ONCE THE ASKED-FOR PLAN LANDS — without it, picking "Fewest
     drawers" would freeze the guess `drawersOf`'s null fallback makes on the render before the
     fetch resolves, and the real answer would never draw. This is the fetch this EXPLICIT
     press asked for finishing, not a background write, so it retakes; a later pull does not
     change `drawerPlan`'s own identity (only a widened walkable set refetches it), so the
     freeze still holds against one. Always `false` outside `sort.key === 'drawers'`
     (`drawerPlan` is nulled the moment another key is picked), so this term is inert for
     every other sort. */
  const [takeSig, setTakeSig] = useState<string | null>(null)
  const [take, setTake] = useState<GroupTake>(new Map())
  /* THE FIRST ROWS ARE TAKEN TOO. The first render has no ledger yet, so its take is empty, and an
     empty take froze nothing: every row was an "arrival", drawn in the live order on every
     render. Under a key no sale could move that never showed. Under the ready lead (D296) a
     sale that leaves a buyer short moved the row under the hand. So the first non-empty list is
     taken as it lands, the same as a press. */
  if (takeSig !== basisSig || (take.size === 0 && freshShownGroups.length > 0)) {
    setTakeSig(basisSig)
    setTake(takeOrder(freshShownGroups))
  }
  const shownGroups = applyTake(freshShownGroups, take)

  /* THE BUYER OPENED AT REST IS ONE WHO CAN BE PULLED, when there is one. The pick is held for the view (D313): a buyer
     above who gains a card later does not take the selection. A render that is about to retake reads the fresh order.
     Nothing is held in a render that has not yet taken a finished buyer (`seenGroups`): the list it draws lacks them. */
  const [opening, setOpening] = useState<{ readonly sig: string; readonly key: string } | null>(null)
  const ordered = takeSig === basisSig && take.size > 0 ? shownGroups : freshShownGroups
  const heldOpening = opening?.sig === basisSig && ordered.some((group) => group.key === opening.key) ? opening.key : null
  const openingKey = resting ? (heldOpening ?? (ordered.find(groupPullable) ?? ordered[0])?.key ?? null) : (ordered[0]?.key ?? null)
  if (resting && seenGroups === allGroups && openingKey !== null && (opening?.sig !== basisSig || opening.key !== openingKey)) {
    setOpening({ sig: basisSig, key: openingKey })
  }

  /* EACH OPTION'S COUNT IS THE ROWS IT WOULD SHOW, under the other facets (FilterChips' rule). */
  const facets: readonly FilterFacet[] = [
    {
      ...facetShape[0]!,
      options: SHOW_ORDER.map((value) => ({
        value,
        label: showLabel(value),
        count: allGroups.filter(
          (group) =>
            matchesShow(group, value) &&
            passesFeed(group) &&
            passesSearch(group) &&
            passesHide(group) &&
            passesGone(group, [value]),
        ).length,
      })).filter((option) => (option.value !== 'unresolved' && option.value !== FLAGGED_FACET && option.value !== NONE_LEFT_FACET) || option.count > 0),
    },
    {
      ...facetShape[1]!,
      options: feedStatuses.map((one) => ({
        value: one.status,
        label: one.status,
        count: base.filter(
          (group) =>
            group.orders.some((order) => (order.status ?? '').trim() === one.status) &&
            passesSearch(group) &&
            passesHide(group) &&
            passesShow(group),
        ).length,
      })),
    },
  ]
  const unknownCount = base.filter((group) => groupHasUnseenLine(group, answers)).length
  const unpullableCount = base.filter(
    (group) =>
      !kept(group) &&
      passesFeed(group) &&
      passesSearch(group) &&
      passesShow(group) &&
      passesGone(group, shows) &&
      passesHideUnknown(group, hideUnknown, answers),
  ).length
  /* How many more rows the press on the count line would show. */
  const shippedCount = resting
    ? base.filter((group) => !waits(group) && passesFeed(group) && passesSearch(group) && passesHide(group) && passesShow(group)).length
    : 0

  /* ------------------------------------------------------------------- the walk's selection */

  /* WHICH BUYERS ARE TICKED FOR THE NEXT PASS — §12, and a WHITELIST where §8 had a blacklist.
   *  Keyed by `BuyerGroup.key`, the same key the rows are drawn under, so the prune below and
   *  the draw can never disagree about what a tick is about. One tick is one BUYER covering
   *  that buyer's walkable orders, which is D193's own shape: a hand walks
   *  drawers per person.
   *
   *  EMPTY AT FIRST RENDER, AND AN ORDER ARRIVING MID-SELECTION IS NOT TICKED (§12 answer 3,
   *  the owner's amendment of 2026-09-18). The blacklist this replaces existed precisely so a
   *  new order would arrive ticked; that argument is retired. Nothing is preselected, the same
   *  reading D93 and D97 already give the copies panel.
   *
   *  Local state rather than the hub: it must not outlive the tab the way `hub.walkKeys` (the
   *  frozen PASS) must not either. */
  const [walkTicked, setWalkTicked] = useState<ReadonlySet<string>>(new Set())

  /** One buyer's own orders, in a sheet from the walk's head (Manage): the buyer's key, or null when shut. It holds
   *  the buyer it opened on, because a stand-down in it takes that buyer out of Open and moves the selection. */
  const [manageKey, setManageKey] = useState<string | null>(null)

  /** The buyer list as a sheet, on a column too narrow to draw it beside the walk (UX-194). */
  const buyersOpen = hub.buyersOpen
  const setBuyersOpen = (open: boolean) => setHub({ buyersOpen: open })

  /** Hide sold (D132) — `#/inventory`'s own persisted `banchi.inventory.hide-sold`, on the
   *  owner's word: same preference, same screen family, one key. No new key. */
  const [hideSold, setHideSoldState] = useState<boolean>(() => storedHideSold())
  const setHideSold = (next: boolean) => {
    setHideSoldState(next)
    rememberHideSold(next)
  }

  /** SECTIONS FOLDED TO THEIR HEADER, by section key: the fold-all press and a header's own press both write
   *  it. Not persisted: a fresh mount opens every section. */
  const [foldedSections, setFoldedSections] = useState<ReadonlySet<string>>(new Set())
  const toggleSection = (key: string) =>
    setFoldedSections((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const toggleWalkTick = (key: string) =>
    setWalkTicked((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })


  /** A BUYER'S OWN WALKABLE ORDERS, and what the walk is over — never `open` alone (the
   *  owner's own words opening this task: "I need the ability to walk orders even if it
   *  already shows shipped"). `ownsAWalkableBody` is the one discriminator, shared with
   *  `OrderDetail`'s body gate, so a card that has a Pull button in the "By order" fold is
   *  never absent from the one pass built to walk a shelf in a single trip. Measured on the
   *  owner's store: 40 open against 235 terminal-and-still-owing — the walk covered 40 of 275
   *  orders that owe copies before this.
   *
   *  Per GROUP rather than one flat list, because the tick is per buyer (D193). A buyer with
   *  none of these draws no tick at all: there is nothing to select, and a disabled tick would
   *  be a control offering a press that can never mean anything. */
  const walkableByGroup = useMemo(() => {
    const out = new Map<string, readonly OrderRow[]>()
    for (const group of allGroups) out.set(group.key, walkableOf(group))
    return out
  }, [allGroups])

  /* Keyed by the keys drawn, not by the array's identity: the list is rebuilt every render. */
  const shownSig = shownGroups.map((group) => group.key).join('\n')
  /* The rows that draw a tick: each buyer with an order to walk, one with nothing on hand too, so a person can walk
     to the missing list by hand. */
  const tickableKeys = useMemo(
    /* A ticked buyer whose last order a sale closed keeps the tick while the row is drawn, so the
       walk's head, the bar and the list stay where they are (D313). */
    () => new Set(shownSig.split('\n').filter((key) => key !== '' && (walkTicked.has(key) || (walkableByGroup.get(key)?.length ?? 0) > 0))),
    [shownSig, walkableByGroup, walkTicked],
  )
  /* START WALK TICKS ONLY A BUYER WITH SOMETHING TO PICK NOW, not one the view still holds from before a sale
     (`pins`), and keeps the ticks a person made. A buyer with no open order is asked about the orders the walk would
     take. The demo ticks every walkable buyer (`IS_DEMO`). */
  const canPick = (group: BuyerGroup) => hasPick(group.open.length > 0 ? group.open : (walkableByGroup.get(group.key) ?? []), answers)
  const pickSig = shownGroups.filter((group) => IS_DEMO || canPick(group)).map((group) => group.key).join('\n')
  const startKeys = useMemo(() => {
    const pickable = new Set(pickSig.split('\n'))
    return new Set([...tickableKeys].filter((key) => walkTicked.has(key) || pickable.has(key)))
  }, [tickableKeys, pickSig, walkTicked])
  /* A TICK DOES NOT SURVIVE A FILTER THAT HIDES ITS ROW, AND FILTERING BACK DOES NOT BRING IT
   * BACK (§12 answer 1, the owner's ruling 2026-09-18): a real prune of the stored set, never a
   * render-time intersection. AND THE WALK SAYS SO (UX-182): the number of buyers a filter took
   * out of the walk is one line over it, until the next change of what is walked. */
  const [walkNote, setWalkNote] = useState<string | null>(null)
  useEffect(() => {
    setWalkTicked((prev) => {
      if (prev.size === 0) return prev
      const next = new Set<string>()
      for (const key of prev) if (tickableKeys.has(key)) next.add(key)
      if (next.size === prev.size) return prev
      const gone = prev.size - next.size
      setWalkNote(`${countOf(gone, 'buyer')} left the walk: the filter hides ${gone === 1 ? 'that row' : 'those rows'}.`)
      return next
    })
  }, [tickableKeys])

  const [buyerQ] = useViewParam(BUYER_PARAM)
  const [walking] = useViewFlag(WALK_PARAM)
  const [orderQ] = useViewParam(ORDER_PARAM)
  const selected = buyerQ !== '' ? buyerQ : orderQ !== '' ? (groupForOrderKey(groups, orderQ)?.key ?? null) : null

  /* THE SELECTION IS ALWAYS A ROW THE LIST DRAWS (UX-235): a filter that hides the selected
     buyer moves the selection to the opening pick, never to a buyer the list hides. */
  /* A bare order number two buyers share opens neither (a plain notice says so, below). */
  const sharedNumber = buyerQ === '' && orderQ !== '' && isSharedOrderNumber(groups, orderQ)
  const selectedKey = sharedNumber
    ? null
    : selected !== null && shownGroups.some((group) => group.key === selected)
      ? selected
      : openingKey
  const selectedGroup = allGroups.find((group) => group.key === selectedKey) ?? null
  const manageGroup = allGroups.find((group) => group.key === manageKey) ?? null

  /* FETCH REAL PICKS FOR THE BUYER ACTUALLY OPEN. `OrderDetail`'s body and `BuyerDetail`'s
   *  own per-buyer walk both read `line.picks` off `answers`; every other order's line reads
   *  `reason` alone off the lite tier `payload` already carries. `ownsAWalkableBody` is the
   *  exact set those two consumers draw from (`groupWalkable`, `OrderDetail`'s own gate), so
   *  fetching anything wider would pay for a picker no view here builds. Keys not yet answered only —
   *  once `detail` holds an order it is not asked for again until `payload` changes (the
   *  effect above clears it then, and only then). This is deliberately a spinner-shaped cost:
   *  opening a buyer for the first time in a sitting waits on one small POST rather than on
   *  nothing, in exchange for `GET /orders` no longer paying for it on every poll regardless
   *  of whether anyone opened anything. */
  useEffect(() => {
    if (selectedGroup === null) return
    const keys = selectedGroup.orders.filter(ownsAWalkableBody).map((order) => order.key)
    fetchMissingPicks(keys)
  }, [selectedGroup, fetchMissingPicks])

  /* `docs/specs/order-walk-plan.md` §13 REPLACES THE WALK'S OWN FETCH AND ITS FREEZE. There is
   *  no more "Start" and no more frozen pass (§8/§12, superseded): selecting an order starts
   *  its walk at once, the same as clicking a box opens it — `useOrderWalk` below asks
   *  `POST /orders/walk-plan` for the WALKED SET, again when the set changes and on its own retry and re-reads.
   *  Nothing "ends" a walk any more than clicking away from a box "ends" looking at it; the
   *  hook's own state resets itself the moment the set changes, and unmounting `#/orders`
   *  unmounts it same as everything else on the screen. */

  const ordersByKey = useMemo(() => {
    const out = new Map<string, OrderRow>()
    for (const order of payload?.orders ?? []) out.set(order.key, order)
    return out
  }, [payload])

  /** THE WALKED SET (§13): the selected order's own walkable orders, plus every ticked buyer's.
   *  Selecting a buyer starts a walk over their own orders at once — a buyer with nothing
   *  walkable contributes nothing, so viewing a done buyer alone never opens an empty walk. */
  const walkedKeys = useMemo(() => {
    const out = new Set<string>()
    if (selectedGroup !== null) for (const order of walkableByGroup.get(selectedGroup.key) ?? []) out.add(order.key)
    for (const key of walkTicked) for (const order of walkableByGroup.get(key) ?? []) out.add(order.key)
    return out
  }, [selectedGroup, walkableByGroup, walkTicked])

  const walk = useOrderWalk({ walkedKeys, ordersByKey, rawCards, onPull: onWalkPull, onUndo: onWalkUndo })
  const pickedFold = usePickedFold(walk, hideSold)

  /* THE WALK HOLDS ITS OLD FRAME WHILE ITS PLAN IS OUT (D313, class B). A press that changes the
   *  walked set asks `POST /orders/walk-plan`, and the plan state keeps the old plan until the new
   *  one lands, so the rows already stood. Everything that DESCRIBES the walk did not: the head, the
   *  buyer count, the chip and walk mode itself followed the press at once, over the old rows. Each
   *  of them reads the held value below, so one press is one swap, drawn when the plan is whole. The
   *  buyer list and the selection highlight stay live: they are the pressed control's own spot. */
  const shownKey = useHeld(selectedKey, walk.pending)
  const shownTicked = useHeld(walkTicked, walk.pending)
  const shownKeys = useHeld(walkedKeys, walk.pending)
  /* A SALE THAT CLOSES ONE OF SEVERAL ORDERS KEEPS THE CARD STRIP (D313). The last several-order walk is
     remembered, and it holds while every order that left it has closed. A closed order is then forgotten,
     so an undo that reopens it releases nothing. Any other change releases it. */
  const [severalSig, setSeveralSig] = useState('')
  const several = severalSig === '' ? [] : severalSig.split('\n')
  const openKeys = new Set([...walkableByGroup.values()].flat().map((order) => order.key))
  const holdsStrip =
    shownKeys.size > 1 ||
    (several.length > 0 &&
      [...shownKeys].every((key) => several.includes(key)) &&
      several.every((key) => shownKeys.has(key) || walkedKeys.has(key) || !openKeys.has(key)))
  const stillOpen = several.filter((key) => openKeys.has(key) || shownKeys.has(key)).join('\n')
  const nextSig = shownKeys.size > 1 ? [...shownKeys].join('\n') : holdsStrip ? stillOpen || severalSig : ''
  if (nextSig !== severalSig) setSeveralSig(nextSig)
  /* THE ORDERS AS THE WALK SAYS THEM: held while its old frame stands, as `shownKeys` is. A sale that closes an order
     reads the orders again before the new plan lands, and for one frame `answers` still holds the old picked copies
     over the new orders. That frame drops the shortage and its missing cards, and `HoldWalkHeight` would measure it
     (D313). */
  const walkOrders = useHeld(ordersByKey, walk.held)
  const walkAnswers = useHeld(answers, walk.held)
  const walkAllGroups = useHeld(allGroups, walk.held)
  /* MEMOIZED ON THEIR INPUTS: `OrderPickPane` derives its chip reserve from these maps once per plan, so a
     fresh map every render would rerun that derivation every render. It sits above `PullStage`'s early
     returns, which a hook may not follow.

     WHAT THE WALK STILL WANTS, per SKU over the walked orders. "To pick" and "not in boxes" are said of open
     orders alone (D63): a shipped order's unmarked cards are walked where they are in boxes, said apart and never
     called missing. The head, the chip, the strip and the missing list count from `saidCounts`: `walkedCounts`, with a
     card's shortage taken from the walk plan (`useWalkShorts`, the figure each row's "short" says) where that is
     larger, or newer than the orders read. */
  const [owedBySku, walkedCounts] = useMemo(() => {
    const out = new Map<string, number>()
    const walked = [...shownKeys].flatMap((key) => walkOrders.get(key) ?? [])
    for (const order of walked) {
      // A stood-down line owes zero on the walk (D037), which `ResolvedLine.owed` does not know.
      for (const line of liveLinesOf(order, walkAnswers)) {
        out.set(line.sku, (out.get(line.sku) ?? 0) + line.owed)
      }
    }
    return [out, copiesBySku(walked, walkAnswers)] as const
  }, [shownKeys, walkOrders, walkAnswers])
  const { shorts: shortBySku, newer: newerShorts } = useWalkShorts(walk.plan, walkedCounts, walkOrders, walk.returns)
  const saidCounts = useMemo(() => withShorts(walkedCounts, shortBySku, newerShorts), [walkedCounts, shortBySku, newerShorts])
  const shownWalking = useHeld(walking, walk.pending)
  const shownGroup = walkAllGroups.find((group) => group.key === shownKey) ?? null
  const walkHeld = walk.held
  const cardRead = storeFailed ? 'failed' : store === null ? 'reading' : 'answered'
  /* WHO THE WALK IS FOR: the selected buyer and every ticked one. */
  const walkedGroups = walkAllGroups.filter(
    (group) => group.key === shownKey || shownTicked.has(group.key),
  )
  const openShownKeys = new Set([...shownKeys].filter((key) => walkOrders.get(key)?.open === true))
  /* For each card whose shortage the plan says and the orders read does not: the copies the walk still holds of it. */
  const onHandNow = new Map(
    [...saidCounts]
      .filter(([sku, one]) => one.notInBoxes !== (walkedCounts.get(sku)?.notInBoxes ?? 0))
      .map(([sku]) => {
        const copies = walk.plan?.stops.flatMap((stop) => stop.takes).find((take) => take.sku === sku)?.copies ?? []
        return [sku, copies.filter((copy) => !walk.soldKeys.has(copy.key)).length] as const
      }),
  )
  const missing = missingCards(saidCounts, shownKeys, walkedGroups, walkAnswers, walkedGroups.length > 1, onHandNow)
  const latePictures = useLatePictures(missing)

  /* THE SKIP LINK'S LANDING SPOT (interaction review, "32 tab stops"). A Tab-only pass has to
   *  cross the filter bar and the buyer list before it reaches the walk. A skip link, one press
   *  that focuses a landmark already there, is the standard fix and needs no new key. */
  const walkRef = useRef<HTMLElement>(null)
  /* THE ARROWS STEP THE LIST OF BUYERS where there is a list beside the detail. Never with a
   *  modifier (Cmd-arrow is the shell's, D51) and never out of a field.
   *
   *  `J`/`K` ARE THE WALK'S OWN KEYS NOW (§13, "Stepping"), not the buyer list's — a walk is
   *  always showing beside the buyer list once one is selected, and the two lists cannot both
   *  answer to the same bare letters. `↑`/`↓` keep doing what `J`/`K` used to for buyers; the
   *  reference sheet (`App.tsx`'s `SHORTCUTS`) says so. */
  useScreenKeys(
    (event) => {
      if (shownGroups.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (step === 0) return
      const at = shownGroups.findIndex((one) => one.key === selectedKey)
      const next = shownGroups[Math.min(shownGroups.length - 1, Math.max(0, (at === -1 ? 0 : at) + step))]
      if (next === undefined) return
      event.preventDefault()
      patchViewQuery({ [BUYER_PARAM]: next.key, [ORDER_PARAM]: null })
    },
    { repeats: true },
  )

  /* `1`..`9` MARK A COPY OF THE CURRENT PICK, `←`/`→` PAGE THROUGH THE PICKS. */
  useWalkKeys(walk)

  /* `J`/`K` STEP THE WALK LIST (§13). Same rules as the walk's other keys. */
  useScreenKeys(
    (event) => {
      if (walk.rows.length === 0 || walk.held) return
      const step = event.key === 'j' || event.key === 'J' ? 1 : event.key === 'k' || event.key === 'K' ? -1 : 0
      if (step === 0) return
      event.preventDefault()
      walk.step(step)
    },
    { repeats: true, ownLayer: WALK_SHEET },
  )

  const select = (key: string) => {
    /* "Pick a buyer again" after a failed read: a buyer already walked can leave the key set as it is, so ask again.
       Where the set does change, this extra answer is for the old set and is dropped. */
    if (walk.failure !== null && (key === selectedKey || walkTicked.has(key))) walk.retry()
    walkTo(key)
    setBuyersOpen(false)
    /* THE WALK COLUMN HAS NO SCROLL OF ITS OWN (UX-201: one scroll, the page's) — so a
     * selection made low in a long buyer list left the page scrolled to where that list row
     * was, with the newly selected buyer's own panel rendered above the fold (review, finding
     * 3: "his orders draw at the top of the page... the middle column is empty where you
     * clicked"). Only the photo pane, being sticky, still showed. Bringing the walk section
     * back into view is the fix, not making a second element sticky. */
    requestAnimationFrame(() => walkRef.current?.scrollIntoView({ block: 'start' }))
  }

  if (failure !== null && payload === null) {
    return (
      <div className="orders-stage">
        <div className="bn-panel">
          <EmptyState
            icon="alert"
            title="Orders did not answer"
            body={failure.message}
            actions={
              <Button icon="refresh" onClick={onReread}>
                Try again
              </Button>
            }
          />
        </div>
      </div>
    )
  }

  if (payload === null || counts === null) {
    return (
      <div className="orders-stage">
        <Loading rows={6} label="Reading orders" />
      </div>
    )
  }

  if (open.length + done.length === 0) {
    return (
      <div className="orders-stage">
        {fetchTrouble}
        <EmptyFrame className="bn-panel orders-empty">
          <EmptyState
            icon="cart"
            title="No orders yet"
            body="Fetch orders from TCGplayer, or paste one in."
            actions={
              <>
                <Button variant="primary" size="lg" icon="refresh" onClick={() => onFetch()} busy={busy === 'fetch' && 'labeled'} disabled={busy !== null}>
                  Fetch from TCGplayer
                </Button>
                {statusControl}
              </>
            }
          />
          {statusPanel === null ? null : <div className="orders-empty-picker">{statusPanel}</div>}
          {receipt === null ? null : <div className="orders-empty-receipt">{receipt}</div>}
          <div className="bn-rule">or paste one</div>
          {emptyWell}
        </EmptyFrame>
      </div>
    )
  }

  /* ---------------------------------------------------------------------- the filter bar */

  /* ONE CONTROL THAT SAYS WHAT IT DOES (UX-232): "Walk all 6 buyers", with the same verb the
     checkboxes carry. PRESSED, IT NAMES THE UNDO, NEVER A DIFFERENT FEATURE (review finding
     4): the old label flipped to "Walk one buyer" once every row was ticked, which reads as a
     SEPARATE control ("walk exactly one") rather than as this same toggle's own off state —
     the operator had ticked all 70 and the button now claimed to walk one. `aria-pressed`
     already carries the ON/OFF state; the word only needs to say what THIS PRESS does next.
     IT SITS IN THE FILTER BAR, JUST BEFORE THE COUNT OF THE ROWS IT WALKS (the owner's ruling).
     The count is last, so a count that changes width never moves it. */
  const allTicked = startKeys.size > 0 && [...startKeys].every((key) => walkTicked.has(key))
  /* THE BUTTON KEEPS ITS ROOM (D313), unseen while fewer than two buyers make a walk, so a tick, a sale or the count
     line's press moves nothing. The room counts every row this view can walk, the held-back ones too, and a buyer a
     sale has since closed (`pins`). */
  const roomFor = base.filter(
    (group) =>
      passesFeed(group) &&
      passesSearch(group) &&
      passesHide(group) &&
      passesShow(group) &&
      (walkTicked.has(group.key) || pins.pickable.has(group.key) || (walkableByGroup.get(group.key)?.length ?? 0) > 0),
  ).length
  const walkOffered = startKeys.size >= 2
  const walkAll =
    roomFor < 2 ? null : (
      <Button
        size="sm"
        className={walkOffered ? 'orders-walkall' : 'orders-walkall bn-unseen'}
        aria-pressed={allTicked}
        onClick={() => {
          setWalkNote(null)
          setWalkTicked(allTicked ? new Set() : new Set(startKeys))
          if (!allTicked) walk.startOnFirstStop()
        }}
      >
        {/* Both words stand in the room of the longer one. */}
        <span className="bn-room" data-room="Start Walk">
          <span>{allTicked ? 'Stop' : 'Start Walk'}</span>
        </span>
      </Button>
    )
  /* A ticked buyer whose last order closed keeps the tick and leaves every "N buyers" count. */
  const openTickable = [...startKeys].filter((key) => (walkableByGroup.get(key)?.length ?? 0) > 0).length
  const walkAllCaption =
    walkAll === null ? null : (
      <span className="orders-walkall-caption" data-room={countOf(roomFor, 'buyer')}>
        <span>{!walkOffered || openTickable === 0 ? null : countOf(openTickable, 'buyer')}</span>
      </span>
    )

  const searched = query.trim() !== ''
  const nothingOwed = shows.every((value) => value === 'open') && statuses.length === 0 && !hideUnknown && !allGroups.some(inOpenBase)
  /* A buyer the search finds and the list leaves off: the empty state says so, never "no match". */
  const hiddenMatches = searched ? allGroups.filter(passesSearch).length : 0
  /* Every buyer the search finds is one the hold keeps off: no filter hides them. */
  const heldMatches = hiddenMatches > 0 && shippedCount === hiddenMatches
  /* The empty state below the bar is the one place that says the held buyers and draws their press. */
  const heldEmpty = shownGroups.length === 0 && shippedCount > 0 && (searched ? heldMatches : !nothingOwed)

  const filterBar = (
    <FilterBar<OrderSortKey>
      className="orders-filterbar"
      facets={facets}
      value={picked}
      onChange={setPicked}
      count={{
        shown: shownGroups.length,
        total: base.length,
        noun: { one: 'buyer', many: 'buyers' },
        wideOnly: true,
        /* Read from the buyers, not the view: no pick, search or walk press changes the bar's rows. */
        ownRow: !IS_DEMO && restAtMount && allGroups.some((group) => !waits(group)),
        aside: {
          count: heldEmpty ? 0 : shippedCount,
          words: 'with orders shipped or completed',
          press: 'Show Shipped',
          undo: 'Hide Shipped',
          shown: showShipped,
          onChange: setShowShipped,
        },
      }}
      search={{ query, onChange: setQuery, placeholder: 'Buyer or order…', label: 'Search Buyers' }}
      sort={{ options: SORT_OPTIONS, value: sort, onChange: setSort, defaultValue: SORT_AT_REST }}
      hide={[
        ...(unpullableCount === 0 && !hideUnpullable
          ? []
          : [{ checked: hideUnpullable, onChange: setHideUnpullable, label: 'Hide unpullable', count: unpullableCount }]),
        ...(unknownCount === 0 && !hideUnknown ? [] : [{ checked: hideUnknown, onChange: setHideUnknown, label: 'Hide unknown', count: unknownCount }]),
      ]}
      beside={storeControls}
      action={
        walkAll === null ? null : (
          <>
            {walkAllCaption}
            {walkAll}
          </>
        )
      }
    />
  )

  /* A BUYER'S OWN COUNTS AS THE WALK KNOWS THEM, for the panel and the Manage sheet, which are read off the orders: the
     copies the plan knows are missing join "not in boxes", and a copy the newer plan finds back leaves it. */
  const buyerCounts = (orders: readonly OrderRow[], seen = answers): ReadonlyMap<string, CopyCounts> =>
    new Map(
      [...copiesBySku(orders, seen)].map(([sku, own]) => {
        const said = saidCounts.get(sku)?.notInBoxes
        const read = walkedCounts.get(sku)?.notInBoxes
        if (said === undefined || read === undefined) return [sku, own] as const
        const owed = own.toPick + own.notInBoxes
        const notInBoxes = said > read ? Math.min(owed, own.notInBoxes + said - read) : Math.min(own.notInBoxes, said)
        return [sku, { ...own, toPick: owed - notInBoxes, notInBoxes }] as const
      }),
    )
  const unboxedIn = (orders: readonly OrderRow[]) =>
    totalCopies(buyerCounts(orders, walkAnswers)).notInBoxes - totalCopies(copiesBySku(orders, walkAnswers)).notInBoxes
  /* The figures count every open order. The pill counts the orders that decide it (`statusOrdersOf`). */
  const unboxed = shownGroup === null ? 0 : unboxedIn(shownGroup.open)
  const statusUnboxed = shownGroup === null ? 0 : unboxedIn(statusOrdersOf(shownGroup))
  /* The buyer's cards the orders read calls missing and the walk plan finds every copy of. */
  const backSkus = (group: BuyerGroup): ReadonlySet<string> => {
    const said = buyerCounts(group.open)
    return new Set(
      [...copiesBySku(group.open, answers)].filter(([sku, own]) => own.notInBoxes > 0 && said.get(sku)?.notInBoxes === 0).map(([sku]) => sku),
    )
  }
  /* The head's status, which the Manage sheet it opens says too. */
  const headStatus =
    shownGroup === null
      ? 'done'
      : statusWithUnboxed(worstStatus(shownGroup, walkAnswers), shownGroup, walkAnswers, statusUnboxed, onHandNow, walk.receipts)

  /* THE SELECTED BUYER'S OWN ORDERS: stand-down, close-line, declare-kind and hand-fill, per order. The store's own
     controls (fetch, paste, the backlog stand-downs) are not here: they act on every buyer, so they open from the page
     (UX-165, UX-193). `hidePicks`: the walk is the one place to Mark sold from. It is drawn over the empty list too,
     keyed, so a stand-down that takes the last shown buyer off the list leaves the sheet as it was. */
  const manageSheet = (
    <Sheet
      key="manage"
      open={manageGroup !== null}
      onClose={() => {
        setManageKey(null)
        onManageClosed()
      }}
      title={manageGroup === null ? 'Orders' : <><span data-typed>{buyerLabel(manageGroup)}&apos;s</span> Orders</>}
      className="orders-manage-sheet"
    >
      {manageGroup === null ? null : (
        <ManagePanel
          key={manageGroup.key}
          group={manageGroup}
          answers={answers}
          status={manageGroup.key === shownGroup?.key ? headStatus : (statusByGroup.get(manageGroup.key) ?? 'done')}
          unboxed={manageGroup.key === shownGroup?.key ? unboxed : 0}
          statusUnboxed={manageGroup.key === shownGroup?.key ? statusUnboxed : 0}
          shortOrders={openOrdersWanting(statusOrdersOf(manageGroup), answers, buyerCounts(statusOrdersOf(manageGroup)), 'notInBoxes')}
          backSkus={backSkus(manageGroup)}
          lanesByOrder={lanesByOrder}
          store={store}
          rawCards={rawCards}
          retryCards={storeFailed ? onRereadStore : undefined}
          claims={claims}
          busy={busy}
          failure={failure?.from === 'add' ? null : failure}
          onBack={onManageClosed}
          onPull={onPull}
          onPutBack={onPutBack}
          onFill={onFill}
          onDeclareKind={onDeclareKind}
          onCloseLine={onCloseLine}
          onReread={onReread}
          onStandDownOrder={onStandDownOrder}
          onReopen={onReopen}
        />
      )}
    </Sheet>
  )

  /* ONE EMPTY STATE, AND NOTHING UNDER IT (UX-234): no buyer panel, no walk, until a row shows. */
  if (shownGroups.length === 0) {
    /* The hold's words and its press: no filter was set, so no filter is named. */
    const heldWhy = 'TCGplayer calls their open orders shipped or completed, so the list holds them back.'
    const showHeld = (
      <Button icon="list" onClick={() => setShowShipped(true)}>
        Show Shipped
      </Button>
    )
    return (
      <div className="orders-stage">
        {/* Same child position as the full stage, so the search box never remounts (focus survives a key). */}
        <WalkLinePublisher words={null} />
        {filterBar}
        {/* An expired sign-in stops the fetch whatever the filter shows, so its press is drawn here too. */}
        {signInRefused ? fetchTrouble : null}
        <div className="bn-panel">
          {hiddenMatches > 0 ? (
            <EmptyState
              icon="search"
              title={hiddenMatches === 1 ? 'That buyer is hidden' : 'Those buyers are hidden'}
              body={
                heldMatches
                  ? `${countOf(hiddenMatches, 'buyer matches', 'buyers match')} “${query.trim()}”. ${heldWhy}`
                  : `${countOf(hiddenMatches, 'buyer matches', 'buyers match')} “${query.trim()}” and your filters hide ${hiddenMatches === 1 ? 'them' : 'all of them'}.`
              }
              actions={
                heldMatches ? (
                  showHeld
                ) : (
                  <Button
                    variant="primary"
                    icon="list"
                    onClick={() => {
                      setPicked({})
                      setHideUnpullable(false)
                      setHideUnknown(false)
                    }}
                  >
                    {hiddenMatches === 1 ? 'Show buyer' : 'Show buyers'}
                  </Button>
                )
              }
            />
          ) : searched ? (
            <EmptyState
              icon="search"
              title="No buyer matches"
              body={`No buyer or order number matches “${query.trim()}”.`}
              didYouMean={{ name: didYouMean(query, allGroups.map((group) => String(group.name ?? ''))), onPick: setQuery }}
              actions={
                <Button variant="primary" icon="x" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              }
            />
          ) : nothingOwed ? (
            <EmptyState
              icon="check"
              title="Nothing is owed"
              body="Every open order has its copies."
              actions={
                <Button icon="list" onClick={() => setPicked({ show: ['done'] })}>
                  Show done buyers
                </Button>
              }
            />
          ) : shippedCount > 0 ? (
            /* Buyers the hold keeps off an empty list. */
            <EmptyState
              icon="list"
              title={`Orders for ${countOf(shippedCount, 'buyer')} have shipped or completed`}
              body={heldWhy}
              actions={showHeld}
            />
          ) : (
            <EmptyState
              icon="sparkles"
              title={shows.length === 1 && shows[0] === 'done' ? 'Nothing done yet' : 'No buyer in this view'}
              body="Clear the filters to see every buyer, open and done."
              actions={
                <Button
                  icon="list"
                  onClick={() => {
                    setPicked({})
                    setHideUnpullable(false)
                  }}
                >
                  Show every buyer
                </Button>
              }
            />
          )}
        </div>
        {/* A failed press is said here too, under the empty state, so nothing above it moves. An expired sign-in is
            already drawn above, and the open Manage sheet says its own press's failure. */}
        {manageGroup !== null && failure?.from !== 'add' ? null : emptyTrouble}
        {manageSheet}
      </div>
    )
  }

  /* ---------------------------------------------------------------------- the buyer list */

  /* Under the Flagged, Short or Partly picked facet a row says its own copies for that reason, in that facet's word. A
     buyer "Partly picked" lists only for a copy it shares with another buyer has no copies of its own, and says that. */
  const unfilledFigure = (group: BuyerGroup) => {
    const picks = UNFILLABLE_FACETS.filter((value) => shows.includes(value))
    if (picks.length === 0) return null
    const parts = picks.map((value) => groupFacetCopies(group, answers, value))
    const copies = parts.reduce((sum, part) => sum + part.copies, 0)
    if (copies === 0) return shows.includes('short') && group.open.some((order) => sharedShort.has(order.key)) ? 'shares' : null
    /* A buyer whose orders went out with nothing sold has no part picked: the word is "short" (D304). */
    const unpicked = walksOnlyGoneOut(group) && soldCopiesOf(group.orders) === 0
    const word = picks.length > 1 ? 'unfilled' : { flagged: 'flagged', noneleft: 'short', short: unpicked ? 'short' : 'still owed' }[picks[0]!]
    return { copies, orders: new Set(parts.flatMap((part) => part.keys)).size, word }
  }

  const tickFor = (group: BuyerGroup) => {
    if (!tickableKeys.has(group.key)) return <span className="orders-index-tick" aria-hidden="true" />
    return (
      <label className="bn-check orders-index-tick">
        <input
          type="checkbox"
          checked={walkTicked.has(group.key)}
          onChange={() => {
            setWalkNote(null)
            toggleWalkTick(group.key)
          }}
          aria-label={`Walk ${buyerLabel(group)}`}
        />
      </label>
    )
  }

  /* ONE FLAT LIST, NO GROUP HEADINGS (the owner's ruling). The Walk press is in the filter bar. */
  const buyerList = (
    <>
      <ol className="orders-index bn-stagger">
        {shownGroups.map((group, at) => (
          <li
            key={group.key}
            className={['orders-index-item', group.key === selectedKey ? 'is-selected' : ''].filter(Boolean).join(' ')}
            style={{ '--i': at } as CSSProperties}
          >
            {tickFor(group)}
            <BuyerRow
              group={group}
              answers={answers}
              status={statusByGroup.get(group.key) ?? 'done'}
              missing={unfilledFigure(group)}
              selected={group.key === selectedKey}
              onSelect={() => select(group.key)}
            />
          </li>
        ))}
      </ol>
    </>
  )

  /* ---------------------------------------------------------------------- the walk */

  const { toPick: owedToPick, notInBoxes, shipped: onShipped } = totalCopies(saidCounts)
  /* The orders read lags the walk's own sales, and a return reads the plan alone. For a card a copy of which is sold or
     gone, the walk head counts no more than the walk still asks of it, and "sold" takes the walk's own sales that the
     read does not count yet, so "to pick", "not in boxes" and "sold" add up in every frame. */
  const { behind, sold: soldBehind } = aheadOfRead(walk, saidCounts, walkOrders)
  const cardsToPull = owedToPick - behind

  /* WHERE THE MISSING CARDS STAND: the walk's sections pick it, never the copies left to pick, so a sale
     moves nothing. No sections: large in the card pane (in the walk column where the pane is hidden).
     Sections: the walk list's last group. Neither until the plan has answered. A failed read keeps them in the list. */
  const missingPlaced = missing.length > 0 && (walk.plan !== null || walk.failure !== null)
  const missingInPane = missingPlaced && walk.failure === null && walk.sections.length === 0

  /* The buyers the shown walk still picks for, off the held keys so the count swaps with the rows. */
  const openBuyers = walkedGroups.filter((group) => group.orders.some((one) => shownKeys.has(one.key))).length
  const walkDone = walkedGroups.length > 0 && walkedGroups.every((group) => walkableOf(group).length === 0)
  const doneOrders = walkDone ? walkedGroups.flatMap((group) => group.orders) : []
  const doneSay = walkDone ? buyerDoneSay(doneOrders) : null
  /* Only a copy sold on an order that was not canceled is something to ship. With nothing sold and
     nothing shipped, the end of the walk is no success: a plain ground and no tick. */
  const doneToShip = soldCopiesOf(doneOrders) > 0
  const donePlain = !doneToShip && !anyShipped(doneOrders)
  /* Shipped and completed orders can keep the walk going after every order still to send is filled. The parcel is then
     still to send, so the press to Shipping stands under the rows, where drawing it moves none. In a held column it stays
     at the foot while the rows scroll behind it (`.orders-walk-ship`). */
  const shipUnderWalk =
    !walkDone &&
    walkedGroups.every((group) => group.open.every(hasGoneOut)) &&
    hasCopiesToShip(walkedGroups.flatMap((group) => group.orders))
  /* THE FOOT TAKES ITS ROOM BEFORE IT IS DRAWN (D313): a sale can bring it, and the column that sale holds would stand
     it over the rows. So a walk that can end this way draws it unseen: an order that went out keeps the walk going, and
     another has a parcel to fill. */
  const shipRoom =
    !walkDone &&
    walkedGroups.some((group) => walkableOf(group).some(hasGoneOut)) &&
    walkedGroups.some((group) => group.orders.some((order) => !order.terminal && !hasGoneOut(order) && (order.open || order.recorded > 0)))
  const toShipping = (
    <a className="bn-btn bn-btn-primary" href="#/shipping">
      <Icon name="truck" size={16} />
      Go to Shipping
    </a>
  )
  /* A walk over shipped orders alone says no to-pick count: "0 to pick" over rows to pick is untrue.
     Read off the walked orders, never the walked buyers: the buyer on show may walk none. */
  const saysToPick = shownKeys.size === 0 || openShownKeys.size > 0
  /* THE PLAN IS OUT AND NO ORDER IS HELD (an undo reopens a finished walk): there is nothing to count yet, and
     "0 buyers" or "0 cards" would be untrue. */
  const unread = walk.pending && shownKeys.size === 0

  /* A finished walk of several buyers has no one buyer to head it, and no count worth saying. */
  const walkHead =
    walkedGroups.length > 1 ? (
      walkDone || unread ? null : (
        <div className="orders-walk-crowd">
          <h2 className="orders-walk-title">{countOf(openBuyers, 'buyer')}</h2>
          {saysToPick || onShipped > 0 ? (
            <p className="orders-walk-sub">
              {[...(saysToPick ? [`${countOf(cardsToPull, 'card')} to pick`] : []), ...(onShipped > 0 ? [`${onShipped} on shipped orders`] : [])].join(', ')}
            </p>
          ) : null}
        </div>
      )
    ) : shownGroup === null ? null : (
      <OrderPanel group={shownGroup} answers={walkAnswers} status={headStatus} behind={behind} soldBehind={soldBehind} unboxed={unboxed} statusUnboxed={statusUnboxed} onManage={() => setManageKey(shownGroup.key)} />
    )

  const anyFolded = foldedSections.size > 0 && walk.sections.some((section) => foldedSections.has(section.key))
  const walkColumn = (
    <section className="bn-panel orders-walk" aria-label="The walk" ref={walkRef} tabIndex={-1} aria-busy={walkHeld ? 'true' : undefined} inert={walkHeld}>
      <HoldWalkHeight
        column={walkRef}
        beside={cardcolNode}
        failed={walk.failure !== null}
        drawn={walk.plan !== null}
        cards={missing}
        sold={walk.soldKeys.size > 0}
        sales={walk.receipts.size}
        pressedCards={[...walk.receipts.values()].map((receipt) => receipt.target.cid)}
        standing={new Set([...hub.pulls.map((one) => one.target.cid), ...refusedUndos])}
        settled={!walk.pending && !walk.rereadDue && walk.closedOrders === 0}
        done={walkDone}
        scope={[String(shownKey), ...shownTicked, '', ...foldedSections, String(hideSold)].join(' ')}
      />
      <header className="orders-walk-head">{walkHead}</header>
      {walkNote === null ? null : (
        <p className="orders-walk-note" role="status">
          <Icon name="info" size={14} />
          {walkNote}
        </p>
      )}
      {doneSay !== null ? (
        <div className={donePlain ? 'orders-walk-done is-plain' : 'orders-walk-done'}>
          <p>
            {donePlain ? null : <Icon name="check" size={16} className="bn-ok-ink" />} {doneSay}
          </p>
          {doneToShip ? toShipping : null}
        </div>
      ) : (
        <>
          <div className="orders-walk-tools">
            {/* With no plan there is no section to fold: the press keeps its place and is not drawn. */}
            {walk.plan !== null && walk.sections.length === 0 ? null : (
              <Button
                size="sm"
                icon={anyFolded ? 'unfold' : 'fold'}
                style={walk.failure !== null ? { visibility: 'hidden' } : undefined}
                onClick={() => setFoldedSections(anyFolded ? new Set() : new Set(walk.sections.map((section) => section.key)))}
              >
                {anyFolded ? 'Open' : 'Fold'} {countOf(walk.sections.length, 'Section', 'Sections')}
              </Button>
            )}
            <span className="bn-spacer" />
            {/* Never off: a press off and on again folds the lines picked since, so it can do something at a zero. */}
            <HideToggle checked={hideSold} onChange={setHideSold} count={pickedFold.count} empty={false}>
              Picked
            </HideToggle>
          </div>
          <WalkList
            walk={walk}
            hideSold={hideSold}
            foldedPicks={pickedFold.picks}
            owedBySku={owedBySku}
            shortBySku={shortBySku}
            showBuyers={walkedGroups.length > 1}
            chosen={[String(shownKey), ...shownTicked].join(' ')}
            onPick={openCardSheet}
            folded={foldedSections}
            onToggleSection={toggleSection}
            emptySays={saysToPick ? undefined : `No unmarked card on ${shownKeys.size === 1 ? 'this shipped order' : 'these shipped orders'} is in a box.`}
          />
          {missingPlaced ? <MissingCards cards={missing} late={latePictures} place="walk" className={missingInPane ? 'is-fallback' : undefined} /> : null}
          {shipUnderWalk || shipRoom ? <div className={shipUnderWalk ? 'orders-walk-ship' : 'orders-walk-ship is-held'}>{toShipping}</div> : null}
        </>
      )}
    </section>
  )

  /* ON A NARROW COLUMN THE BUYER LIST IS A SHEET, and the line that opens it says who, how many
     and what is next (UX-194). CSS decides which of the two is drawn (a container query), never
     a width read here. */
  const nextRow = nextRowOf(walk)

  const nextPlace = nextRow?.copy.place.label ?? null
  const chipWho = shownGroup === null ? 'Choose a buyer' : buyerLabel(shownGroup)
  const severalWho = unread ? 'Reading the walk' : countOf(openBuyers, 'buyer')
  /* A finished walk says only who it was for: the banner under this line says how it finished. The next place stands while
     a line still asks for a copy (`nextRowOf`), a shipped order's too, and no count of no cards stands before it. */
  const chipWords =
    doneSay !== null
      ? [walkedGroups.length > 1 ? countOf(walkedGroups.length, 'buyer') : chipWho]
      : [
          walkedGroups.length > 1 ? severalWho : chipWho,
          ...(saysToPick && !unread && (cardsToPull > 0 || nextPlace === null) ? [`${countOf(cardsToPull, 'card')} to pick`] : []),
          ...(nextPlace === null ? [] : [`next: ${sayPlace(nextPlace)}`]),
        ]

  return (
    <div className={shownWalking ? 'orders-stage is-walking' : 'orders-stage'}>
      <WalkLinePublisher words={shownWalking && shownGroup !== null ? chipWords : null} />
      {filterBar}
      {/* While the Manage sheet is open it says its own press's failure, so the page behind does not say it again. */}
      {manageGroup !== null && failure?.from !== 'add' ? null : fetchTrouble}
      {drawersFailed ? (
        <Notice
          tone="warn"
          title="Could not count the drawers"
          className="orders-store-note"
          action={
            <Button size="sm" icon="refresh" onClick={() => setDrawerAttempt((n) => n + 1)}>
              Try Again
            </Button>
          }
        >
          {drawerPlan === null
            ? 'The list is in date order until the count is read.'
            : 'The list keeps the order of the last count.'}
        </Notice>
      ) : null}
      {sharedNumber ? (
        <Notice tone="warn" title={`More than one buyer has order ${orderQ}`}>
          The link names only the number, so no buyer is opened. Pick the buyer from the list.
        </Notice>
      ) : null}
      {/* THE DEGRADED MAP, SAID ONCE (UX-266), in the kit's notice shape. The ledger answered and
          every Mark sold still works; only the other copies of each card are missing. It also stands while the walk
          cannot tell whether an unanswered press's card left (`saleUntold`), and its press reads the walk again too:
          only a walk-plan read settles that. */}
      {storeFailed || walk.untold.size > 0 ? (
        <Notice tone="warn" title="Could not read where every copy is" className="orders-store-note">
          <Button size="sm" icon="refresh" onClick={onRereadStore}>
            Try again
          </Button>
        </Notice>
      ) : null}
      <div className="orders-body" ref={orderBody}>
        <button type="button" className="orders-skip-link" onClick={() => walkRef.current?.focus()}>
          Skip to the Walk
        </button>
        <div className="orders-layout">
          {/* LAYOUT R (D304, Q1/Q2): Inventory's
              own `RailFrame`, sticky and fit to the window, its own scroll — never the page's.
              `#/inventory`'s box list is the only other caller. */}
          <button type="button" className="orders-buyerchip" aria-haspopup="dialog" onClick={() => setBuyersOpen(true)}>
            <Icon name="list" size={16} />
            <span className="orders-buyerchip-text bn-facts">
              {chipWords.map((word, at) => (
                <span key={at}>{word}</span>
              ))}
            </span>
            <Icon name="chevronDown" size={14} />
          </button>
          {/* DOM order is the desk's visual order (walk, buyers, card), so Tab reads as the eye does. */}
          {walkColumn}
          <RailFrame className="orders-buyers" role="navigation" aria-label="Buyers">
            <div className="bn-panel orders-buyers-panel">{buyerList}</div>
          </RailFrame>
          {/* Q4: ON A PHONE THE CARD IS A SHEET, opened by a tap on a walk row (`WalkList`'s
              `onPick` above). The column below 560px hides this pane in CSS (a container query);
              the press asks the width once, in `openCardSheet`. At 560px of column and up the pane
              is its usual sticky column beside the walk. */}
          <div className="orders-cardcol" ref={cardcolRef} aria-busy={walkHeld ? 'true' : undefined} inert={walkHeld}>
            <WalkStrip walk={walk} notInBoxes={notInBoxes} holds={holdsStrip} />
            {missingInPane ? <MissingCards cards={missing} late={latePictures} place="pane" /> : null}
            <CardRead.Provider value={cardRead}>
              <OrderPickPane walk={walk} owedBySku={owedBySku} shortBySku={shortBySku} foldedPicks={hideSold ? pickedFold.picks : undefined} showBuyers={walkedGroups.length > 1} boxes={boxRecords} sections={sections} />
            </CardRead.Provider>
          </div>
        </div>
      </div>
      <Sheet
        open={cardSheetOpen}
        onClose={() => setCardSheetOpen(false)}
        title={walk.currentRow?.take.name ?? 'The card'}
        className="orders-card-sheet"
      >
        <CardRead.Provider value={cardRead}>
          <OrderPickPane walk={walk} owedBySku={owedBySku} shortBySku={shortBySku} foldedPicks={hideSold ? pickedFold.picks : undefined} showBuyers={walkedGroups.length > 1} boxes={boxRecords} sections={sections} />
        </CardRead.Provider>
      </Sheet>

      <Sheet open={buyersOpen} onClose={() => setBuyersOpen(false)} title="Buyers" icon="list" className="orders-buyers-sheet">
        {buyerList}
      </Sheet>

      {manageSheet}
    </div>
  )
}

/* ============================================================ the stand-down legend */

/** WHAT EACH STAND-DOWN PRESS MEANS, SAID ONCE PER SHEET (UX-240). Each stuck line used to carry
 *  its own 80-word paragraph. Only the presses the buyer's lines actually offer are named. */
function StandDownLegend({ lines }: { readonly lines: readonly ResolvedLine[] }) {
  const reasons = new Set(lines.map((line) => line.reason))
  const gone = reasons.has('no_copies_on_hand')
  const byHand = reasons.has('sku_unseen') || reasons.has('not_a_single')
  if (!gone && !byHand) return null
  return (
    <dl className="orders-manage-legend">
      {gone ? (
        <>
          <dt>Already Sent It</dt>
          <dd>The copy was already sent. Nothing is marked sold twice.</dd>
          <dt>It Isn&apos;t Shipping</dt>
          <dd>Closes the line with no copy sent: a refund, a cancellation or a damaged card.</dd>
        </>
      ) : null}
      {byHand ? (
        <>
          <dt>Sealed Product</dt>
          <dd>Marks the line as sealed product, not a single card.</dd>
          <dt>Shipped These by Hand</dt>
          <dd>Counts copies this store never photographed. Nothing is marked sold.</dd>
        </>
      ) : null}
    </dl>
  )
}

/* ====================================================================== the Manage panel */

/** THE BUYER'S MANAGE PANEL, at the bar of Inventory's Manage box: an Overview, one row per order,
 *  and an editor behind each row. The editor holds that order's lines and its stand-down. A
 *  stand-down acts where it is pressed and its receipt carries Undo, so its rows say what they do
 *  and draw no chevron. It opens on the Overview and moves only when a row is pressed (D313). */
function ManagePanel({
  group,
  answers,
  status,
  lanesByOrder,
  store,
  rawCards,
  retryCards,
  claims,
  busy,
  failure,
  onPull,
  onPutBack,
  onFill,
  onDeclareKind,
  onCloseLine,
  onReread,
  onStandDownOrder,
  onReopen,
  onBack,
  unboxed,
  statusUnboxed,
  shortOrders,
  backSkus,
}: {
  readonly group: BuyerGroup
  readonly answers: ReadonlyMap<string, ResolvedOrder>
  readonly status: Status
  /** As the walk head's: the copies only the walk plan knows are missing, so the two say one figure. */
  readonly unboxed: number
  /** `unboxed` over the orders that decide the pill (`statusOrdersOf`). */
  readonly statusUnboxed: number
  /** Of the orders that decide the pill, those that want a card they are short of (`orderPill`). */
  readonly shortOrders: readonly string[]
  /** The cards the walk plan finds every copy of again (`orderPill`). */
  readonly backSkus: ReadonlySet<string>
  readonly lanesByOrder: ReadonlyMap<string, ShippingLane>
  readonly store: StoreCopies | null
  readonly rawCards: ReadonlyMap<string, InventoryCard>
  /** Set where the read of the cards failed: reads them again. */
  readonly retryCards: (() => void) | undefined
  readonly claims: Claims
  readonly busy: string | null
  readonly failure: Trouble | null
  readonly onReopen: ReopenHandler
  /** All Settings was pressed: what the editor was saying has been read. */
  readonly onBack: () => void
  readonly onPull: PullHandler
  readonly onPutBack: PutBackHandler
  readonly onFill: FillHandler
  readonly onDeclareKind: KindHandler
  readonly onCloseLine: CloseLineHandler
  readonly onReread: () => void
  readonly onStandDownOrder: (order: OrderRow, reason: OrderCloseReason) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const [pressed, setPressed] = useState<OrderCloseReason | null>(null)
  const order = editing === null ? undefined : group.orders.find((one) => one.key === editing)
  /* THE ORDER AS IT STOOD WHEN A HAND FILL WAS PRESSED. A fill refused because the line was already closed is followed
     by a read that drops the line, or its whole order, from the resolution, and the answer stays where the press was. */
  const [atPress, setAtPress] = useState<{
    readonly answer: ResolvedOrder
    /** The lines the legend read: none that was already stood down. */
    readonly live: readonly ResolvedLine[]
    readonly recorded: number
    readonly back: ReadonlySet<string>
  } | null>(null)
  const fill: FillHandler = (pressedOrder, line, count, reason) => {
    const answer = answers.get(pressedOrder.key)
    setAtPress(answer === undefined ? null : { answer, live: liveLinesOf(pressedOrder, answers), recorded: pressedOrder.recorded, back: backSkus })
    onFill(pressedOrder, line, count, reason)
  }

  if (order !== undefined) {
    const stand = (reason: OrderCloseReason) => {
      setPressed(reason)
      onStandDownOrder(order, reason)
    }
    const was = atPress !== null && atPress.answer.key === order.key ? atPress : null
    const refusedLine = was?.answer.lines.find((line) => `${line.order_key}/${line.sku}` === failure?.closedLine)
    const answerNow = answers.get(order.key) ?? null
    const refused = was === null || refusedLine === undefined || failure === null ? undefined : { was: refusedLine, recorded: was.recorded, failure }
    /* The lines of the press stay, each as the newest read has it. */
    const drawn =
      was === null || refused === undefined
        ? answerNow
        : { ...was.answer, lines: was.answer.lines.map((line) => answerNow?.lines.find((now) => now.sku === line.sku) ?? line) }
    /* The legend reads each line as the presses under it do (`foundAgain`), and after a refused one as it was pressed. */
    const legend =
      was === null || refused === undefined ? { lines: liveLinesOf(order, answers), back: backSkus } : { lines: was.live, back: was.back }
    /* A whole-order stand-down also closes the lines already filled. Reopened, such a line would still owe nothing, so
       there is nothing to offer. */
    const stoodDown = order.progress.flatMap((row) => {
      const line = order.lines.find((one) => one.sku === row.sku)
      if (row.closed_at == null || row.outstanding <= 0 || line === undefined) return []
      return [{ sku: row.sku, name: cardName(line, rawCards) ?? 'This Line', reason: row.closed_reason }]
    })
    return (
      <div className="orders-manage-orders">
        <SettingsEditor
          title="This Order"
          onBack={() => {
            setEditing(null)
            setAtPress(null)
            onBack()
          }}
        >
          {/* A stood-down line offers no press. */}
          <StandDownLegend lines={legend.lines.map((line) => foundAgain(line, legend.back))} />
          <OrderDetail
            order={order}
            answer={drawn}
            refused={refused}
            lane={lanesByOrder.get(order.number) ?? null}
            store={store}
            rawCards={rawCards}
            retryCards={retryCards}
            claims={claims}
            busy={busy}
            onPull={onPull}
            onPutBack={onPutBack}
            onFill={fill}
            onDeclareKind={onDeclareKind}
            onCloseLine={onCloseLine}
            onReread={onReread}
            variant="panel"
            hidePicks
            wantsShort={shortOrders.includes(order.key)}
            backSkus={backSkus}
          />
          {/* A line already closed says so in its own box (`OrderLineRow`); every other failure is said here. */}
          <SettingsTrouble failure={refused === undefined ? failure : null} />
          {/* A SHIPPED ORDER THAT STILL OWES COPIES holds them off every send, and its cards may still be owned: it
              takes "Already Shipped" and no other stand-down. Pull and Mark Sold would both take a card out of stock.
              An order that owes copies, open or shipped, holds them, so the note says that the press ends the hold.
              An open order with every copy pulled holds none. */}
          {order.open || (hasGoneOut(order) && copiesOwedOf(order) > 0) ? (
            <SettingsGroup title={STAND_DOWN_ORDER_LABEL} note={copiesOwedOf(order) > 0 ? `Marks nothing sold. ${endsHoldOf(1)} ${onlyIfBoxed(copiesOwedOf(order))}` : 'Marks nothing sold'} danger>
              {(
                [
                  ['order_not_shipping', STAND_DOWN_REASON_LABEL.order_not_shipping, 'x'],
                  ['shipped_elsewhere', STAND_DOWN_REASON_LABEL.shipped_elsewhere, 'truck'],
                ] as const
              ).filter(([reason]) => !hasGoneOut(order) || reason === 'shipped_elsewhere').map(([reason, label, icon]) => (
                <SettingsOp
                  key={reason}
                  icon={icon}
                  label={label}
                  said={`Stand down this order: ${label.toLowerCase()}`}
                  detail="Can be undone"
                  danger
                  chevron={false}
                  busy={busy !== null}
                  running={busy === 'close' && pressed === reason}
                  runningLabel="standing down…"
                  onClick={() => stand(reason)}
                />
              ))}
            </SettingsGroup>
          ) : null}
          {stoodDown.length === 0 ? null : (
            <SettingsGroup title="Stood Down" note="Can be stood down again">
              {stoodDown.map((line) => (
                <SettingsOp
                  key={line.sku}
                  icon="undo"
                  label={reopenLabel(line.name)}
                  detail={line.reason === null ? 'Stood down' : STAND_DOWN_REASON_LABEL[line.reason]}
                  chevron={false}
                  busy={busy !== null}
                  running={busy === `reopen/${order.key}/${line.sku}`}
                  runningLabel="reopening…"
                  onClick={() => onReopen(order, line.sku, line.name, line.reason)}
                />
              ))}
            </SettingsGroup>
          )}
        </SettingsEditor>
      </div>
    )
  }

  const figures = figuresOf(group, answers, unboxed)
  const pill = statusPill(status, group, answers, statusUnboxed)
  return (
    <div className="orders-manage-orders">
      <SettingsFigures title="Overview">
        <SettingsCensus label="Orders" value={group.orders.length} note={`${group.open.length} open`} />
        <SettingsCensus
          label="Cards owed"
          value={figures.owed}
          note={figures.short === 0 ? undefined : `${figures.short} not in boxes`}
        />
        <SettingsCensus label="Picked" value={figures.sold} help="Copies picked or filled by hand across this buyer's orders. Canceled orders and orders not shipping are left out." />
      </SettingsFigures>
      <div className="orders-manage-status">
        <Pill tone={pill.tone} icon={pill.icon}>
          {pill.label}
        </Pill>
      </div>
      <SettingsGroup title="Orders" note="Open one to see its lines">
        {group.orders.map((one) => {
          const word = orderPill(one, answers.get(one.key) ?? null, shortOrders.includes(one.key), backSkus).label
          const owes = copiesOwedOf(one)
          return (
            <SettingsOp
              key={one.key}
              icon="package"
              label={one.number}
              detail={one.open ? `${word}, ${countOf(owes, 'card')} owed` : word}
              busy={false}
              onClick={() => setEditing(one.key)}
            />
          )
        })}
      </SettingsGroup>
      {/* A press whose answer landed after its editor was left. */}
      <SettingsTrouble failure={failure?.from === 'manage' ? failure : null} />
    </div>
  )
}

/* ================================================================== a buyer, in the list */


/** Every one of these orders was canceled, so none of them has anything to ship. */
function allCanceled(orders: BuyerGroup['orders']): boolean {
  return orders.length > 0 && orders.every((one) => isCanceled(one.status))
}

/** Has a line of this order been stood down (`closed_at`) between the two reads? */
function stoodDownSince(before: OrderRow, after: OrderRow | undefined): boolean {
  return (after?.progress ?? []).some(
    (line) => line.closed_at != null && before.progress.find((one) => one.sku === line.sku)?.closed_at == null,
  )
}

/** One of these orders went out, whatever was recorded here: the feed says so (`hasGoneOut`), or a stand-down says it
 *  already had. A canceled order never did. */
function anyShipped(orders: readonly OrderRow[]): boolean {
  return orders.some((one) => hasGoneOut(one) || (!isCanceled(one.status) && one.progress.some((line) => line.closed_reason === 'shipped_elsewhere')))
}

/** The held-back copies of these orders (`heldBackCopiesOf`) in words, or null where there are none. A copy with a card
 *  marked sold is "Pulled", since it sold nothing; one closed with no card behind it is "Closed by Hand". */
function heldBackSay(orders: BuyerGroup['orders']): string | null {
  const held = orders.map(heldBackCopiesOf)
  const sold = held.reduce((sum, one) => sum + one.sold, 0)
  const byHand = held.reduce((sum, one) => sum + one.byHand, 0)
  const said = [sold > 0 ? `${sold} Pulled` : null, byHand > 0 ? `${byHand} Closed by Hand` : null]
  return said.filter((part) => part !== null).join(' and ') || null
}

/** What a walk with no open order left reads, over the walked buyers' orders. A copy that is not going out is never
 *  counted as a sale to ship: it is said apart. "All N Sold" only where N is above zero. With nothing sold, "Shipped"
 *  reads only where an order shipped (`anyShipped`); otherwise the orders were stood down and nothing shipped, so it
 *  reads "Not Shipping". */
function buyerDoneSay(orders: BuyerGroup['orders']): string {
  const sold = soldCopiesOf(orders)
  const held = heldBackSay(orders)
  if (allCanceled(orders)) {
    const said = orders.length === 1 ? 'Order Canceled' : 'Orders Canceled'
    return held === null ? said : `${said}, ${held}`
  }
  const said = sold > 0 ? `All ${sold} Sold` : anyShipped(orders) ? 'Shipped' : 'Not Shipping'
  if (held === null) return said
  const holders = orders.filter((one) => heldBackSay([one]) !== null)
  const several = holders.length > 1
  if (holders.every((one) => isCanceled(one.status))) return `${said}, ${held} on ${several ? 'Canceled Orders' : 'a Canceled Order'}`
  if (said === 'Not Shipping') return `${said}, ${held}`
  return `${said}, ${held} on ${several ? 'Orders' : 'an Order'} Not Shipping`
}

/** An order that shipped says so, and keeps the word once its copies are sold, so a sale changes no row's height
 *  (D313). A stood-down order drops it. */
const saysShipped = (order: OrderRow): boolean => isShipped(order.status) && (order.open || order.recorded >= order.wanted)

/** A buyer's three figures, each over ONE set (UX-168, UX-235). `owed` is what the open orders
 *  still want (`openCopiesOwed`). `short` is the copies that cannot be pulled (`copiesBySku`), so owed
 *  less short is the cards in the walk. `sold` is `soldCopiesOf` over every order the buyer has, open or done.
 *  `unboxed` is the copies the walk plan knows are missing and the orders read does not: they join `short`. It is below
 *  zero where the newer plan finds copies back. */
function figuresOf(
  group: BuyerGroup,
  answers: ReadonlyMap<string, ResolvedOrder>,
  unboxed = 0,
): { owed: number; sold: number; short: number; shipped: number | null } {
  const owed = openCopiesOwed(group.orders)
  const sold = soldCopiesOf(group.orders)
  const walkable = walkableOf(group)
  const counts = totalCopies(copiesBySku([...group.open, ...walkable.filter((order) => !order.open)], answers))
  /* Only beside an open order: a buyer walked for shipped orders alone says no to-pick count. A filled shipped order
     keeps the figure, at 0, so the sale that fills it takes no figure away (D313). */
  const mixed = group.open.length > 0 && (walkable.some(hasGoneOut) || group.orders.some(saysShipped))
  return { owed, sold, short: Math.max(0, Math.min(counts.notInBoxes + unboxed, owed)), shipped: mixed ? counts.shipped : null }
}

/** What "Needs a look" is about, in words (UX-200, review finding 1 and 5). "1 card not in
 *  the store", "2 cards sealed" — and, where a line's own reason is `short` (some copies of
 *  it already went to THIS order, the rest are gone too), the SAME "none left" fact `short`
 *  and `no_copies_on_hand` share, folded into one bucket rather than a third word for the
 *  same problem.
 *
 *  COUNTED IN `outstanding`, NEVER `owed` (the fix): `owed` is what the ORDER still wants,
 *  which overstates a `short` line by the copies already recorded against it. `outstanding`
 *  is what the resolver could not offer that line. What only the lines together are short of is added from
 *  `copiesBySku`, the rule `figuresOf`'s `short` counts by, and `unboxed`, the copies only the walk plan knows are
 *  missing.
 *
 *  THE PRINTED NUMBER IS THE FULL TOTAL, NEVER ONLY THE LOUDEST REASON. The old version
 *  picked the top reason and reported ONLY its count, so a buyer short on 7 "none left" and
 *  1 "not in the store" read "7 cards none left" beside a header reading "8 short" — two
 *  true numbers about the same buyer that could not be reconciled by looking at the screen.
 *  One reason explains the whole total, and the chip says so, in that reason's own words. Two
 *  or more reasons together get the generic phrasing `STATUS_PILL.look` already carries
 *  ("N cards need a look"), naming no single one of them wrongly. */
function lookWords(group: BuyerGroup, answers: ReadonlyMap<string, ResolvedOrder>, unboxed: number): string {
  const words: Partial<Record<OrderLineReason, string>> = {
    sku_unseen: 'flagged',
    sku_unknown: 'flagged',
    no_copies_on_hand: 'short',
    short: 'short',
    not_a_single: 'flagged',
  }
  /* What the buyer's orders are short of only together is `short`, as the line reason of that name. */
  const tally = new Map<string, number>([['short', totalCopies(copiesBySku(statusOrdersOf(group), answers)).shared + unboxed]])
  for (const order of statusOrdersOf(group)) {
    for (const line of liveLinesOf(order, answers)) {
      const said = words[lineReason(order, line)]
      if (said !== undefined) tally.set(said, (tally.get(said) ?? 0) + line.outstanding)
    }
  }
  const entries = [...tally.entries()].filter(([, count]) => count > 0)
  const total = entries.reduce((sum, [, count]) => sum + count, 0)
  if (total === 0) return STATUS_PILL.look.label
  const only = entries.length === 1 ? entries[0] : undefined
  if (only !== undefined) {
    const [word, count] = only
    return word === 'short' || word === 'flagged' ? `${count} ${word}` : `${countOf(count, 'card')} ${word}`
  }
  return `${total} review`
}

/** THE TWO "NEEDS A LOOK" CHIPS MEAN DIFFERENT THINGS, so they read different. `short`: the store
 *  knows the card and has no copy left to give (`no_copies_on_hand`, or `short` after some were
 *  pulled). `flagged`: the store has never seen the product (`sku_unseen`, `sku_unknown`), or it is
 *  sealed (`not_a_single`, which the store does not hold), so no copy can be pulled until it is added. Same tones and icons `REASON_TONE` and `REASON_ICON` give
 *  those reasons on the order's own line, less the `info` tone the Pill has no name for. */
function lookPill(words: string, sealedOnly: boolean): { tone: PillTone; icon: IconName } {
  /* A sealed-only buyer is flagged by hand, not an error: the plain look tone. */
  if (words.endsWith(' flagged') && sealedOnly) return { tone: STATUS_PILL.look.tone, icon: STATUS_PILL.look.icon }
  if (words.endsWith(' flagged')) return { tone: 'danger', icon: 'search' }
  if (words.endsWith(' short')) return { tone: 'warn', icon: 'box' }
  return STATUS_PILL.look
}

/** The walked buyer's status once the walk plan knows better than the orders read (`unboxed`). A buyer whose every
 *  missing copy the plan finds back is "Ready" again. One with more missing copies
 *  is not "Ready" (D296) but short (D304), unless a card has no copy left (`onHand`) and none recorded for
 *  its order, by the read or by a sale of this walk: a fresh read calls that card short (`lineReason`), so the buyer
 *  reads "N short" at once. */
function statusWithUnboxed(
  status: Status,
  group: BuyerGroup,
  answers: ReadonlyMap<string, ResolvedOrder>,
  unboxed: number,
  onHand: ReadonlyMap<string, number>,
  sales: OrderWalk['receipts'],
): Status {
  if (unboxed === 0) return status
  if (unboxed < 0) {
    const other = statusOrdersOf(group).some((order) =>
      liveLinesOf(order, answers).some((line) => lineReason(order, line) !== 'resolved' && !isShortReason(lineReason(order, line))),
    )
    const back = totalCopies(copiesBySku(statusOrdersOf(group), answers)).notInBoxes + unboxed <= 0
    return back && !other && (status === 'short' || status === 'look') ? 'ready' : status
  }
  const noneLeft = statusOrdersOf(group).some((order) =>
    liveLinesOf(order, answers).some(
      (line) =>
        line.owed > 0 &&
        onHand.get(line.sku) === 0 &&
        lineReason(order, { ...line, reason: 'no_copies_on_hand' }) === 'no_copies_on_hand' &&
        ![...sales.values()].some((sale) => sale.orderKey === order.key && sale.sku === line.sku),
    ),
  )
  const planned: Status = noneLeft ? 'look' : 'short'
  return STATUS_RANK[planned] < STATUS_RANK[status] ? planned : status
}

/** The one status a buyer shows, in words. */
function statusWords(status: Status, group: BuyerGroup, answers: ReadonlyMap<string, ResolvedOrder>, unboxed: number): string {
  return status === 'look' ? lookWords(group, answers, unboxed) : STATUS_PILL[status].label
}

/** The one status a buyer shows, as pill props: words, tone and icon, and `roomFor`. */
function statusPill(
  status: Status,
  group: BuyerGroup,
  answers: ReadonlyMap<string, ResolvedOrder>,
  unboxed = 0,
): { label: string; tone: PillTone; icon: IconName; roomFor: string } {
  /* The pill holds the width of "Partly picked" whatever it says, so no return, sale or Undo changes its box and
     wraps the figures beside it (D313). Only the walk's head draws `roomFor`. */
  const room = { roomFor: STATUS_PILL.short.label }
  /* A buyer walked for shipped orders alone, open or not, is short of nothing and never "Ready" (D63): the one word
     is the feed's. With no order open and a parcel of theirs still to send, "Shipped" would say it is not, so the buyer
     reads "Done" as a finished walk does. An open shipped order still has a copy to pick, so it is never "Done". */
  if (walksOnlyGoneOut(group)) return { ...(isShippedOnly(group) && hasCopiesToShip(group.orders) ? STATUS_PILL.done : SHIPPED_PILL), ...room }
  /* A finished buyer whose orders were all canceled or stood down, with nothing picked, is not "Done" with a tick. */
  const unfilled = status === 'done' ? unfilledPill(group.orders) : null
  if (unfilled !== null) return { ...unfilled, ...room }
  const deciding = statusOrdersOf(group)
  if (status === 'short' && soldCopiesOf(group.orders.filter((order) => !order.open || deciding.includes(order))) === 0) {
    /* Nothing is picked, so the pill says the shortage itself, over the orders that decide it. */
    const short = totalCopies(copiesBySku(deciding, answers)).notInBoxes + unboxed
    return { ...SHORT_PILL, label: short > 0 ? `${short} short` : SHORT_PILL.label, ...room }
  }
  const label = statusWords(status, group, answers, unboxed)
  const flagged = statusOrdersOf(group).flatMap((order) => liveLinesOf(order, answers).filter((line) => line.outstanding > 0).map((line) => lineReason(order, line)))
  const sealedOnly = flagged.some((reason) => reason === 'not_a_single') && !flagged.some((reason) => reason === 'sku_unseen' || reason === 'sku_unknown')
  return { label, ...(status === 'look' ? lookPill(label, sealedOnly) : STATUS_PILL[status]), ...room }
}

/** A buyer, in the list: the name and ONE figure (UX-199). NO STATUS CHIP ON A ROW (the owner's
 *  ruling): the filter's Show facet is where a state is picked, so the row carries no noise. */
function BuyerRow({
  group,
  answers,
  status,
  missing = null,
  selected,
  onSelect,
}: {
  readonly group: BuyerGroup
  readonly answers: ReadonlyMap<string, ResolvedOrder>
  readonly status: Status
  /** Under a Flagged, Short or Partly picked facet, the figure the list is filtered on: the buyer's unfilled copies and
   *  the open orders that owe one, so the list adds up to Home's "Cannot be filled" line. `'shares'` is a buyer listed
   *  only for a card short together with another buyer's: the copy is in no one buyer's figure. */
  readonly missing?: { readonly copies: number; readonly orders: number; readonly word: string } | 'shares' | null
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const figures = figuresOf(group, answers)
  /* An order that shipped says so here in one word of plain text, never a chip (`saysShipped`). */
  const shipped = group.orders.filter(saysShipped).length
  /* NOTHING ON HAND IS SAID ON THE ROW, in the facet's own word. A buyer walked for shipped orders alone is short of
     nothing (D63). */
  const nothingOnHand =
    figures.owed > 0 && !walksOnlyGoneOut(group) && group.open.every((order) => answers.has(order.key)) && !hasPick(group.open, answers)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <button ref={ref} type="button" className="orders-index-row" aria-current={selected ? 'true' : undefined} onClick={onSelect}>
      <span className="orders-index-main">
        <span className="orders-index-number"><LabelText text={buyerLabel(group)} /></span>
        {group.orders.length > 1 || shipped > 0 ? (
          <span className="orders-index-meta">
            {group.orders.length > 1 ? <span className="orders-index-count">{group.orders.length} orders</span> : null}
            {shipped === 0 ? null : (
              <span className="orders-index-count">{group.orders.length > 1 ? `${shipped} shipped` : 'Shipped'}</span>
            )}
          </span>
        ) : null}
      </span>
      <span className="orders-index-figure">
        {missing === 'shares' ? (
          'shares a short card'
        ) : missing !== null ? (
          <>
            <b>{missing.copies}</b> {missing.word} in <b>{missing.orders}</b> {missing.orders === 1 ? 'order' : 'orders'}
          </>
        ) : status === 'done' || group.open.length === 0 ? (
          <>
            <b>{figures.sold}</b> sold
          </>
        ) : nothingOnHand ? (
          <>
            <b>{figures.owed}</b> {groupFacetCopies(group, answers, FLAGGED_FACET).copies >= figures.owed ? 'Flagged' : 'Short'}
          </>
        ) : (
          /* The number only: the headline's "copies owed" says the unit once (the owner's ruling). */
          <b>{figures.owed}</b>
        )}
      </span>
    </button>
  )
}

/* ============================================================== the selected order's panel */

/** The walk's head for one buyer: the name, the order, ONE status, and three figures. To pick
 *  plus not in boxes is what the row's number says is owed (UX-168). Manage opens that buyer's
 *  own orders. */
function OrderPanel({
  group,
  answers,
  status,
  behind,
  soldBehind,
  unboxed,
  statusUnboxed,
  onManage,
}: {
  readonly group: BuyerGroup
  readonly answers: ReadonlyMap<string, ResolvedOrder>
  readonly status: Status
  /** The copies the walk no longer asks for that the orders read still counts to pick. */
  readonly behind: number
  /** Of `behind`, the copies this walk sold, which the orders read does not yet count as sold. */
  readonly soldBehind: number
  /** The copies the walk plan knows are missing and the orders read still counts to pick. */
  readonly unboxed: number
  /** `unboxed` over the orders that decide the pill (`statusOrdersOf`). */
  readonly statusUnboxed: number
  readonly onManage: () => void
}) {
  const figures = figuresOf(group, answers, unboxed)
  const pill = statusPill(status, group, answers, statusUnboxed)
  const toPick = Math.max(0, figures.owed - figures.short - behind)
  /* The walk's own sales never take the three figures past what these orders want. */
  const wanted = group.orders.reduce((sum, order) => sum + order.wanted, 0)
  const sold = Math.max(figures.sold, Math.min(figures.sold + soldBehind, wanted - toPick - figures.short))
  const single = group.orders.length === 1 ? group.orders[0]!.number : null
  /* The name on the parcel, only where one order makes it unambiguous. A buyer with several orders
     can ship to several people, so each order's own name is drawn on that order (`OrderDetail`). */
  const shipTo = group.orders.length === 1 ? shipToOf(group.orders[0]!) : null
  return (
    <div className="orders-panel">
      <div className="orders-panel-top">
        <div className="orders-panel-text">
          <div className="orders-panel-who">
            <h2 className="orders-panel-name"><LabelText text={buyerLabel(group)} /></h2>
            {shipTo === null ? null : <ShipTo name={<LabelText text={shipTo} />} />}
          </div>
          <p className="orders-panel-order">
            {single === null ? (
              `${group.orders.length} orders`
            ) : (
              <>
                Order <span className="bn-mono orders-buyer-order-id">{single}</span>
              </>
            )}
          </p>
        </div>
        <IconButton icon="settings" label="Manage" name="Manage This Buyer's Orders" className="orders-manage" aria-haspopup="dialog" onClick={onManage} />
      </div>
      <div className="orders-panel-facts">
        <Pill tone={pill.tone} icon={pill.icon} roomFor={pill.roomFor}>
          {pill.label}
        </Pill>
        <div className="orders-panel-figures">
          {/* WHAT THE ROW CANNOT SAY (the owner's ruling): the row already gives the copies owed,
              so the pane splits them into the ones in the boxes and the ones that are not, the
              same two words the headline uses. Then what was already sold to this buyer. */}
          {isShippedOnly(group) ? null : (
            <>
              <Stat size="sm" value={toPick} label="to pick" valueClassName="bn-live-count bn-live-count-start" />
              <Stat size="sm" value={figures.short} label="not in boxes" valueClassName="bn-live-count bn-live-count-start" />
              {figures.shipped === null ? null : (
                <Stat size="sm" value={figures.shipped} label="on shipped orders" valueClassName="bn-live-count bn-live-count-start" />
              )}
            </>
          )}
          <Stat size="sm" value={sold} label="sold" valueClassName="bn-live-count bn-live-count-start" />
        </div>
      </div>
    </div>
  )
}

/* ================================================================== an order, opened */

function OrderDetail({
  order,
  answer,
  lane,
  store,
  rawCards,
  retryCards,
  claims,
  busy,
  onPull,
  onPutBack,
  onFill,
  onDeclareKind,
  onCloseLine,
  onReread,
  variant,
  hidePicks,
  refused,
  wantsShort,
  backSkus,
}: {
  readonly order: OrderRow
  readonly answer: ResolvedOrder | null
  /** A hand fill refused on one of these lines because it was already closed. */
  readonly refused?: RefusedLine
  readonly lane: ShippingLane | null
  readonly store: StoreCopies | null
  readonly rawCards: ReadonlyMap<string, InventoryCard>
  /** Set where the read of the cards failed: reads them again. */
  readonly retryCards?: () => void
  readonly claims: Claims
  readonly busy: string | null
  readonly onPull: PullHandler
  readonly onPutBack: PutBackHandler
  readonly onFill: FillHandler
  readonly onDeclareKind: KindHandler
  readonly onCloseLine: CloseLineHandler
  readonly onReread: () => void
  /** `panel` is the detail beside the list; `inline` is the body under an accordion head, which
   *  already drew the number, the date and the bar. */
  readonly variant: 'panel' | 'inline'
  /** Set inside a buyer's "By order" fold when a merged walk above it already draws this
   *  order's pullable copies — never on a standalone `OrderDetail`. */
  readonly hidePicks?: boolean
  /** The order wants a card its buyer is short of (`orderPill`). */
  readonly wantsShort?: boolean
  /** The cards the walk plan finds every copy of again (`orderPill`). */
  readonly backSkus?: ReadonlySet<string>
}) {
  const status = statusOf(order, answer)
  const pill = orderPill(order, answer, wantsShort, backSkus)
  const placed = whenLabel(order.placed_at)
  const shipTo = shipToOf(order)

  /* THE FEED'S WORD IS LABELLED AS THEIRS. `status` is TCGplayer's own string, verbatim; drawn
     bare beside our status pill it read as a second opinion from us. */
  const meta = (
    <span className="orders-order-meta">
      {placed === null ? null : (
        <time dateTime={order.placed_at ?? undefined} title={order.placed_at ?? undefined}>
          placed {placed}
        </time>
      )}
      {/* F5 verbiage cut: the marketplace's own status quote restated the status pill above
          it a second time (row 111) — this now just names the marketplace, as the null-status
          case already did. */}
      <span className="orders-feed-word">{sourceName(order.source)}</span>
    </span>
  )
  /* The sheet's title is the buyer, so no "Bought By" here. */
  const shipLine = shipTo === null ? null : <ShipTo name={<LabelText text={shipTo} />} />

  /* A DONE ORDER IS NOT ALWAYS A CLOSED BOOK (fix for the owner's report: a shipped order can
     still owe copies). `ownsAWalkableBody` is the discriminator — `terminal` plus what is
     still owed, never the `status` string (D91) — so an order closed because every copy was
     already pulled draws nothing here exactly as before, and one closed by the marketplace
     while copies remain open gets its lines and its Pull button back. */
  /* A STOOD-DOWN LINE SAYS SO IN PLAIN WORDS, whether it was the whole order or one line: a done
     order otherwise drew only "Done", which reads as filled. The reason is named when the stood-down
     lines share one. */
  const stood = order.progress.filter((row) => row.closed_at != null)
  /* The line's and the whole order's "not shipping" are one reason in words. */
  const reasons = new Set(stood.map((row) => (row.closed_reason === 'order_not_shipping' ? 'not_shipping' : row.closed_reason)))
  const stoodWord =
    stood.length === 0
      ? null
      : `${stood.length >= order.lines.length ? 'Stood down' : `${stood.length} of ${order.lines.length} lines stood down`}${
          reasons.size === 1 ? (reasons.has('not_shipping') ? ', canceled or refunded' : reasons.has('shipped_elsewhere') ? ', shipped elsewhere' : '') : ''
        }`
  const owedCopies = copiesOwedOf(order)
  /* A canceled order owes nothing: its head names only what was recorded for it. */
  const canceled = isCanceled(order.status)
  /* The copies pulled for an order that is not going out sold nothing. */
  const unshipping = unshippingLines(order).length > 0
  /* No bar toward a count the order will never reach. A refused press keeps the bar it was pressed under (D313). */
  const noBar = canceled || (refused === undefined && (unshipping || (isStoodDown(order) && order.recorded < order.wanted)))
  const stoodNote = stoodWord === null ? null : <p className="orders-order-stood"><Icon name="check" size={14} /> {stoodWord}</p>

  /* A refused press keeps its lines drawn though the order is now filled: its answer stands in one of them. */
  const body =
    !ownsAWalkableBody(order) && refused === undefined ? null : answer === null ? (
      <div className="orders-reason orders-reason-warn">
        <Icon name="clock" size={16} />
        <div>
          <p className="orders-line-says">Not resolved in this read.</p>
          <p className="orders-line-remedy">Read again to resolve it.</p>
        </div>
        <Button icon="refresh" onClick={onReread}>
          Try again
        </Button>
      </div>
    ) : (
      <>
        <ol className="orders-lines">
          {answer.lines.map((line) => (
            <OrderLineRow
              key={`${line.order_key}/${line.sku}`}
              order={order}
              line={line}
              store={store}
              claims={claims}
              busy={busy}
              hidePicks={hidePicks}
              backSkus={backSkus ?? NO_BACK}
              onPull={onPull}
              onFill={onFill}
              onDeclareKind={onDeclareKind}
              onCloseLine={onCloseLine}
              refused={refused?.was.sku === line.sku ? refused : undefined}
            />
          ))}
        </ol>
      </>
    )

  if (variant === 'inline') {
    return (
      <>
        {shipLine}
        <div className="orders-order-metarow">
          {meta}
          <Pill tone={pill.tone} icon={pill.icon}>
            {pill.label}
          </Pill>
        </div>
        {body}
      </>
    )
  }

  return (
    <article className={`bn-panel orders-order orders-order-${status}`} aria-label={`Order ${order.number}`}>
      <header className="orders-order-head">
        <div className="orders-order-id">
          <h2 className="orders-order-number">{order.number}</h2>
          {shipLine}
          {meta}
        </div>
        <div className="orders-order-side">
          <Pill tone={pill.tone} icon={pill.icon}>
            {pill.label}
          </Pill>
          {lane === null ? null : (
            <Pill tone={LANE_TONE[lane]} icon={LANE_ICON[lane]} outline>
              {ORDER_LANE_LABEL[lane]}
            </Pill>
          )}
        </div>
      </header>

      {/* THE FIGURE IS THE WHOLE ZERO STATE. An unstarted order — eighteen of the owner's twenty —
          drew a capped grey line with no fill under it, which is a rule with a progressbar role
          rather than progress. The track appears when the first copy is pulled, so it arrives as
          a change rather than sitting there as furniture. */}
      {canceled && order.recorded === 0 ? null : (
      <div className="orders-order-progress">
        <span className="orders-order-figure">
          {/* THE OWED COUNT IS `copiesOwedOf`'s, the one home every other owed figure reads: with a
              stood-down line, `wanted - recorded` counts copies that line no longer owes. */}
          {canceled || (unshipping && owedCopies === 0 && order.recorded > 0) ? (
            <>{heldBackSay([order])?.toLowerCase()}</>
          ) : order.recorded >= order.wanted ? (
            <>All {order.wanted} sold</>
          ) : owedCopies === 0 ? (
            <>
              Nothing left to sell
              {order.recorded === 0 ? null : <i>{order.recorded} already sold</i>}
            </>
          ) : (
            <>
              <b>{owedCopies}</b> {order.open ? 'remaining' : 'not marked sold'}
              {order.recorded === 0 ? null : <i>{order.recorded} already sold</i>}
            </>
          )}
        </span>
        {/* A canceled or stood-down order will never reach its count, so it draws no bar toward it. A refused press that
            found the line closed does not push every line down with a new meter: it arrives when the order is next opened
            (D313). */}
        {noBar || order.recorded === 0 || refused?.recorded === 0 ? null : (
          <span
            className={`bn-progress${order.recorded >= order.wanted ? ' bn-progress-ok' : ''}`}
            role="progressbar"
            aria-valuenow={order.recorded}
            aria-valuemin={0}
            aria-valuemax={order.wanted}
            aria-label="Copies sold"
          >
            <span style={{ width: `${pctOf(order)}%` }} />
          </span>
        )}
      </div>
      )}

      {stoodNote}
      <PutBackList order={order} cards={rawCards} retryCards={retryCards} busy={busy} onPutBack={onPutBack} />
      {body}
    </article>
  )
}

/** THE COPIES PULLED FOR LINES THAT ARE NOT GOING OUT, TO PUT BACK (`unshippingLines`). The order names them by capture id
 *  (`progress.copies`); each is found in the store read, which answers these sold cards (`putBackCopiesOf`). Until it
 *  has, the row is drawn under the feed's name with its press disabled, so nothing moves when the card lands (D313). A
 *  row the store refused to reverse plainly asks whether the card is here, and its press says so. */
function PutBackList({
  order,
  cards,
  retryCards,
  busy,
  onPutBack,
}: {
  readonly order: OrderRow
  readonly cards: ReadonlyMap<string, InventoryCard>
  /** Set where the read of the cards failed, which leaves every press off. */
  readonly retryCards?: () => void
  readonly busy: string | null
  readonly onPutBack: PutBackHandler
}) {
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set())
  const pulled = unshippingLines(order).flatMap((row) => row.copies.map((capture) => ({ capture, sku: row.sku })))
  if (pulled.length === 0) return null
  const byCapture = new Map([...cards.values()].map((card) => [card.capture_id, card]))
  return (
    <section className="orders-putback" aria-label="Cards to put back">
      <p className="orders-putback-says">Put each card that is still here back in its box.</p>
      {retryCards === undefined ? null : (
        <Notice tone="warn" compact title="Could not read where these cards are." action={<NoticePress onPress={retryCards}>Try Again</NoticePress>} />
      )}
      <ul className="orders-putback-list">
        {pulled.map(({ capture, sku }) => {
          const card = byCapture.get(capture)
          const fed = order.lines.find((line) => line.sku === sku)?.name ?? null
          const name = card?.name ?? (fed === null ? sku : feedName(fed).name)
          const label = card?.place?.label ?? null
          const asks = asked.has(capture)
          const press = asks ? STILL_HERE_LABEL : PUT_BACK_LABEL
          const onClick = () => {
            if (card === undefined) return
            void onPutBack(card, asks).then((builtOn) => {
              if (builtOn) setAsked((held) => new Set([...held, capture]))
            })
          }
          return (
            <li key={capture} className="orders-putback-row">
              <span className="orders-putback-name">{name}</span>
              <span className="orders-putback-place">{label === null ? null : <PositionLabel label={label} flow="run" departed />}</span>
              <Button
                size="sm"
                icon="undo"
                aria-label={`${press}: ${name}`}
                busy={card !== undefined && busy === `putback/${card.cid}`}
                disabled={busy !== null || card?.state !== 'sold'}
                onClick={onClick}
              >
                {press}
              </Button>
              {asks ? <p className="orders-putback-says orders-putback-asks">This card may have left already. Press only if it is in your hand.</p> : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ============================================================================== a line */

/* HOW MANY COPIES ARE DRAWN BEFORE THE REST FOLD. The owner's store holds up to fourteen copies
 * of one card (SKU 9027355, all fourteen in box 3 section 4) and fourteen identical rows, each
 * with its own button, is a wall rather than a choice. Six is the number: it is more candidates
 * than any line on the owner's screen needs — the largest `remaining` across his twenty orders is
 * four — and it leaves 51 of his 59 lines drawing every copy with no fold at all. The eight lines
 * that do fold say how many they hold and where.
 *
 * THE MAP BLOCKS NEVER FOLD. What folds is the pressable rows; the drawers a card sits in are the
 * primary read and every one of them is always on screen. */
const COPIES_SHOWN = 6

/** The two presses for a line no pull can reach (D113).
 *
 *  IT IS DRAWN ONLY WHERE THE REMEDY IS OTHERWISE A DEAD END. `sku_unseen` and `not_a_single`
 *  are the reasons where the resolver has correctly found nothing and no amount of walking the
 *  boxes will change that — the card is not in this store and was never photographed here, or it
 *  is not a card at all. Every other reason has a real remedy already on the row: `short` waits
 *  for stock, `no_copies_on_hand` says stop looking, `resolved` has the pick rows.
 *
 *  THE CLASSIFICATION AND THE FILL ARE TWO PRESSES, NOT ONE, and the shipping lane is why: a
 *  sealed product must be classifiable BEFORE it goes out, because that is what routes it to a
 *  parcel rather than an envelope it does not fit. Folding them together would make the routing
 *  answer unavailable until the moment it stopped mattering.
 *
 *  THE FILL'S REASON IS DERIVED FROM THE CLAIM RATHER THAN ASKED FOR TWICE. A line the operator
 *  has called sealed fills as `sealed`; anything else fills as `off_system`. Both say a copy
 *  WENT — neither is the way to close a refund, which `store/orders.py` refuses to spell through
 *  a count at all and which `POST /orders/close` answers instead. */
function LineStandDown({
  order,
  line,
  progress,
  busy,
  onFill,
  onDeclareKind,
  onCloseLine,
}: {
  readonly order: OrderRow
  readonly line: ResolvedLine
  readonly progress: OrderLineProgress | null
  readonly busy: string | null
  readonly onFill: FillHandler
  readonly onDeclareKind: KindHandler
  readonly onCloseLine: CloseLineHandler
}) {
  const claimed = progress?.declared_kind ?? null
  const sealed = claimed === 'sealed' || claimed === 'accessory' || line.line.kind !== 'single'
  const owed = line.outstanding
  const filling = busy === `fill/${line.order_key}/${line.sku}`
  const claiming = busy === `kind/${line.order_key}/${line.sku}`
  const locked = busy !== null

  /* THE COPIES WERE HERE AND HAVE LEFT, which is a different situation from a SKU this store has
     never seen and takes a different pair of presses. `no_copies_on_hand` covers three truths at
     once — this order's copy went out through `#/inventory`'s sale, another buyer took the last
     one, or it was retired damaged — and `_reason`'s own comment says so. Only the operator knows
     which, so both answers are offered and neither is assumed. */
  const gone = line.reason === 'no_copies_on_hand'
  if (gone) {
    return (
      <div className="orders-standdown">
        {progress !== null && progress.by_hand > 0 ? (
          <p className="orders-standdown-said">
            {countOf(progress.by_hand, 'copy', 'copies')} already closed by hand.
          </p>
        ) : null}
        <div className="orders-standdown-row">
          {owed < 1 ? null : (
            <Button
              variant="primary"
              icon="hand"
              busy={filling}
              disabled={locked}
              onClick={() => onFill(order, line, owed, 'sold_separately')}
            >
              Already Sent {owed === 1 ? 'It' : <>These <span data-value>{owed}</span></>}
            </Button>
          )}
          {/* THE ONE PLACE `not_shipping` IS REACHABLE, and it is LINE-shaped: on a three-line
              order this closes this line and leaves the other two exactly as they were. */}
          <Button
            busy={busy === `close/${line.order_key}/${line.sku}`}
            disabled={locked}
            onClick={() => onCloseLine(order, line, 'not_shipping')}
          >
            {NOT_SHIPPING_LABEL}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="orders-standdown">
      {/* WHAT IS ALREADY RECORDED, DRAWN BEFORE THE CONTROL THAT ADDS TO IT. The fill is the one
          write on this screen that is not idempotent — it has no capture id to compare — so the
          only thing that can stop a double press is the operator seeing the first one. */}
      {progress !== null && progress.by_hand > 0 ? (
        <p className="orders-standdown-said">
          {countOf(progress.by_hand, 'copy', 'copies')} already closed by hand
          {progress.reason === 'sealed' ? ' as a sealed product' : progress.reason === 'off_system' ? ', shipped from outside this store' : ''}.
        </p>
      ) : null}

      <div className="orders-standdown-row">
        {claimed === null ? (
          <Button
            icon="package"
            busy={claiming}
            disabled={locked}
            onClick={() => onDeclareKind(order, line, 'sealed')}
          >
            {SEALED_LABEL}
          </Button>
        ) : (
          <IconButton
            icon="undo"
            label="Undo"
            name="Undo: not sealed"
            busy={claiming}
            disabled={locked}
            onClick={() => onDeclareKind(order, line, null)}
          />
        )}
        {owed < 1 ? null : (
          <Button
            variant="primary"
            icon="hand"
            busy={filling}
            disabled={locked}
            onClick={() => onFill(order, line, owed, sealed ? 'sealed' : 'off_system')}
          >
            {/* THE FIGURE IS IN THE LABEL. This press closes a line the store cannot corroborate,
                so the number it will write belongs where the thumb is rather than in a sentence
                above it — `CLAUDE.md`'s money-moment rule applied to a count. */}
            Shipped {owed === 1 ? 'This' : <>These <span data-value>{owed}</span></>} by Hand
          </Button>
        )}
      </div>
    </div>
  )
}

function OrderLineRow({
  order,
  line,
  store,
  claims,
  busy,
  onPull,
  onFill,
  onDeclareKind,
  onCloseLine,
  hidePicks,
  refused,
  backSkus,
}: {
  readonly order: OrderRow
  readonly line: ResolvedLine
  /** The cards the walk plan finds every copy of again: a line of one says no shortage (`foundAgain`). */
  readonly backSkus: ReadonlySet<string>
  /** A hand fill on this line was refused because it was already closed. */
  readonly refused?: RefusedLine
  readonly store: StoreCopies | null
  readonly claims: Claims
  readonly busy: string | null
  readonly onPull: PullHandler
  readonly onFill: FillHandler
  readonly onDeclareKind: KindHandler
  readonly onCloseLine: CloseLineHandler
  /** Suppress the copy map and the pick rows — a buyer's merged walk already draws them. The
   *  reason banner, the remedy and the stand-down controls still render. */
  readonly hidePicks?: boolean
}) {
  /* A STOOD-DOWN LINE (`closed_at`) OWES NOTHING, though the server still resolves it with its outstanding count: it
     says it is stood down, and draws no reason and no press. */
  const closed = order.progress.some((row) => row.sku === line.sku && row.closed_at != null)
  /* A REFUSED FILL ON A CLOSED LINE IS SAID IN THE LINE'S OWN BOX. The banner of the press stays laid out under it,
     unseen and out of reach, so the line keeps its height. Where the newest read still owes copies, the ordinary banner
     stands with the new count. */
  const covered = refused !== undefined && (closed || line === refused.was || line.outstanding <= 0)
  /* A CARD THE PLAN FINDS AGAIN SAYS NO SHORTAGE AND OFFERS NO STAND-DOWN (`foundAgain`), as the pill over it says:
     a press there could close a line whose copy is back in its box. A covered banner is unseen and out of reach, and
     keeps its reason, so the line keeps its height. */
  const asked = covered ? refused.was : foundAgain(line, backSkus)
  const remedy = orderReasonRemedy(asked.reason)
  const said = useRef<HTMLDivElement>(null)
  const answered = refused !== undefined
  useEffect(() => {
    /* The button that was pressed is gone, so its answer takes the focus. */
    if (answered) said.current?.focus({ preventScroll: true })
  }, [answered])
  const head = headlineOf(line)
  const figure = figureOf(order, line)
  const map = useMemo(() => buildCopyMap(line, store, claims), [line, store, claims])
  /* Pure emphasis, and deliberately not a selection: pointing at a block lights the copies it
     holds so a map of four drawers can be read against twelve rows. It picks nothing, it
     disables nothing, and every row stays pressable while it is lit. */
  const [lit, setLit] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState(false)
  const leadKey = map.stops.length > 1 ? (map.stops[0]?.key ?? null) : null
  /* A MAP OF ONE COPY IS NOT A MAP. Where the store holds exactly one copy there is nothing to
     rank, and a block saying `Box 3 · 1 copy · Section 1` above a row saying the same thing costs
     two rows to repeat itself — so the map is dropped and the row keeps its whole path.
     Everything with two copies, two sections or two drawers still gets the map. */
  const single = map.copies.length === 1
  /* THE STORE'S OWN FIGURE IS WHAT THE LEDE CLAIMS AGAINST. `on_hand` is `len(available(sku))` on
     the server; drawing this many means the map is the whole truth and may say so. It falls short
     only when the store index did not answer, and then the lede stops saying "all". */
  const whole = map.total >= line.on_hand

  /* WHEN A MERGED WALK ALREADY DRAWS THIS LINE'S PULLABLE COPIES, THIS ROW SHOWS ONLY THE REST.
     `takeable` (see `copiesOf`) is exactly `buildWalk`'s own admission test — aimable and not
     already held — so filtering it out here is filtering out precisely the rows duplicated
     above. A copy already spoken for by another line, or one the ledger already holds, is NOT
     takeable and has nowhere else on screen to be seen, so it stays. */
  const copies = hidePicks === true ? map.copies.filter((copy) => !copy.takeable) : map.copies

  /* The first six in the map's order, PLUS every copy this order was offered wherever it fell —
     the resolver's own choice is never the thing behind the fold. */
  const shown = useMemo(() => {
    if (unfolded || copies.length <= COPIES_SHOWN + 2) return copies
    const keep = new Set(copies.slice(0, COPIES_SHOWN).map((copy) => copy.key))
    for (const copy of copies) if (copy.offered) keep.add(copy.key)
    return copies.filter((copy) => keep.has(copy.key))
  }, [copies, unfolded])
  const folded = copies.length - shown.length
  /* Where the folded ones are, so the control names a drawer by its NAME (D259), never a bare
     number. Deduped on the box number; the first copy seen for a box carries its name. */
  const foldedIn = [
    ...new Map(
      copies.filter((copy) => !shown.includes(copy)).map((copy) => [copy.pick.box, copy.pick.place.box_name] as const),
    ),
  ]

  return (
    <li className={`orders-line orders-line-${line.reason}`}>
      <div className="orders-line-top">
        <div className="orders-line-text">
          <span className="orders-line-name" title={head.raw ?? undefined}>
            {head.name}
          </span>
          <span className="bn-dotline orders-line-desc">
            {head.detail.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </span>
        </div>
        <LineFigureView figure={figure} open={order.open} stood={closed} />
        <code className="orders-tag orders-line-sku" title={head.raw === null ? 'SKU' : `SKU: ${head.raw}`}>
          {line.sku}
        </code>
      </div>

      {/* A resolved line shows no reason row — the map and the pick rows ARE the answer. Every
          other reason gets a banner: the human label, the remedy, the breakdown, and the machine
          string as a tag at the trailing edge, still greppable and no longer a headline. */}
      {(asked.reason === 'resolved' || closed) && refused === undefined ? null : (
        <div className="orders-line-answer" data-covered={covered || undefined}>
          {asked.reason === 'resolved' ? null : (
            <div className={`orders-reason orders-reason-${REASON_TONE[asked.reason]}`} inert={covered || undefined}>
              <Icon name={REASON_ICON[asked.reason]} size={16} />
              <div>
                <p className="orders-line-says">{orderReasonLabel(asked.reason)}</p>
                {remedy === '' ? null : <p className="orders-line-remedy">{remedy}</p>}
                <p className="orders-line-breakdown">{breakdownOf(asked)}</p>
                {/* D113. The THREE reasons whose remedy is otherwise a dead end get the presses that
                    can actually move them. `short` is deliberately not among them: while copies are
                    still on hand the remedy really is to pull them, and a fill button there would
                    invite closing a line whose cards are sitting in box 3. */}
                {asked.reason === 'sku_unseen' ||
                asked.reason === 'not_a_single' ||
                asked.reason === 'no_copies_on_hand' ? (
                  <LineStandDown
                    order={order}
                    line={asked}
                    progress={order.progress.find((row) => row.sku === asked.sku) ?? null}
                    busy={busy}
                    onFill={onFill}
                    onDeclareKind={onDeclareKind}
                    onCloseLine={onCloseLine}
                  />
                ) : null}
              </div>
              {/* THE REASON'S CODE, behind a disclosure (D196): the label above says it in words. */}
              <details className="orders-line-code">
                <summary>Code</summary>
                <code>{asked.reason}</code>
              </details>
            </div>
          )}
          {/* A live region that is there before the press, so its words are announced when they arrive. */}
          <div className="orders-line-said" role="status" tabIndex={-1} ref={said}>
            {refused === undefined ? null : (
              <SettingsTrouble failure={covered ? refused.failure : { ...refused.failure, title: 'Some copies were already closed' }} />
            )}
          </div>
        </div>
      )}

      {hidePicks || single || map.stops.length === 0 ? null : (
        <CopyMapView map={map} whole={whole} onHand={line.on_hand} figure={figure} open={order.open} lit={lit} onLight={setLit} />
      )}

      {copies.length === 0 ? null : (
        <ol
          className="orders-picks orders-line-picks"
          /* THE MAP IS THE ROWS' HEADING. Where every copy of this line sits in one box and one
             section, the block above has already said which — and the path down every row is then
             the same string repeated in front of the only part that differs, the card figure.
             `.orders-walk-list` makes the identical argument for a walk group. */
          data-one-place={
            !single && map.stops.length === 1 && (map.stops[0]?.sections.length ?? 0) === 1 ? 'true' : undefined
          }
        >
          {shown.map((copy, at) => (
            <PickLine
              key={copy.key}
              order={order}
              line={line}
              pick={copy.pick}
              offered={copy.offered}
              busy={busy}
              onPull={onPull}
              /* The heading already names the card; the row repeats it only where the store's
                 name for THIS copy differs from it. */
              name={
                text(copy.pick.card_name) && copy.pick.card_name.toLowerCase() !== head.name.toLowerCase()
                  ? copy.pick.card_name
                  : null
              }
              /* Same rule the name follows: the heading has already said what the buyer bought, so
                 the row repeats the condition only where THIS copy's differs from it. */
              hideCondition={
                head.condition !== null && (copy.pick.condition ?? '').toLowerCase() === head.condition.toLowerCase()
              }
              stopKey={copy.pick.place.label === null ? `pooled/${copy.pick.place.game ?? ''}` : `box/${copy.pick.box}`}
              lit={lit}
              lead={leadKey}
              at={at}
            />
          ))}
          {/* ONE CONTROL, BOTH WAYS. Collapsed it names how many it holds and which drawer they
              are in; open it says how many are now on screen, so the figure is never lost. */}
          {copies.length <= COPIES_SHOWN + 2 ? null : (
            <li className="orders-fold">
              <button
                type="button"
                className="orders-fold-btn"
                aria-expanded={unfolded}
                onClick={() => setUnfolded((was) => !was)}
              >
                <Icon name={unfolded ? 'chevronUp' : 'chevronDown'} size={14} />
                {unfolded ? (
                  <>Show fewer — all {copies.length} are on screen</>
                ) : (
                  <>
                    Show the other {folded} {folded === 1 ? 'copy' : 'copies'}
                    {foldedIn.length === 1 && foldedIn[0] !== undefined
                      ? ` in ${boxTitle(foldedIn[0][1], foldedIn[0][0])}`
                      : ''}
                  </>
                )}
              </button>
            </li>
          )}
          {/* ALREADY PULLED, AND NOT DRAWN AS A PLACE. A pulled copy is sold, so it has left the
              box and has no drawer to walk to; the ledger's own count is the honest form of it,
              and hiding it entirely would leave the remaining figure unexplained. */}
          {figure.pulled === 0 ? null : (
            <li className="orders-pulled-note">
              <Icon name="check" size={13} />
              {figure.pulled} {figure.pulled === 1 ? 'copy has' : 'copies have'} already been sold for this order and left
              the box.
            </li>
          )}
        </ol>
      )}
    </li>
  )
}

/* ---------------------------------------------------------------- the figure on a line */

/** `2 remaining`, with `1 already pulled` kept quiet beside it. Never `1 of 3 found`, and the
 *  buyer's quantity is never a denominator here. A shipped order
 *  says `2 not marked sold`, the order head's own words. */
function LineFigureView({ figure, open, stood }: { readonly figure: LineFigure; readonly open: boolean; readonly stood: boolean }) {
  if (figure.remaining === 0) {
    return (
      <span className="orders-line-figure orders-line-figure-done">
        <Pill tone="ok" icon="check">
          All {figure.wanted} sold
        </Pill>
      </span>
    )
  }
  return (
    <span className="orders-line-figure">
      {/* A stood-down line owes nothing, so it says no remaining figure. */}
      {stood ? (
        <span className="orders-line-remaining">Stood down</span>
      ) : (
        <span className="orders-line-remaining">
          <b>{figure.remaining}</b> {open ? 'remaining' : 'not marked sold'}
        </span>
      )}
      {figure.pulled === 0 ? null : <span className="orders-line-pulled">{figure.pulled} already sold</span>}
    </span>
  )
}

/* ------------------------------------------------------------------------- the copy map */

/** The boxes that hold this card, densest first. It RANKS — the leader wears a quiet marker and
 *  nothing else changes: no copy is hidden, none is preselected, and the rows beneath are drawn
 *  in this same order.
 *
 *  WHAT IT DRAWS IS EVERY COPY THE STORE HOLDS, not the handful the resolver offered. The apology
 *  that used to sit here — "the store holds 3 copies, this is the one this order was offered" —
 *  is deleted with the defect it described: the copies come from `GET /inventory` now, the map is
 *  the union, and the lede states the total as a fact again. */
/** THE ONE SENTENCE THAT TIES THE THREE LIVE NUMBERS TOGETHER (the owner's own question,
 *  2026-09-17: "is it saying they ordered one and there's two places, or they need two and
 *  here's two places"). `figure.remaining` is how many are still owed, `total` is how many the
 *  store holds, `map.stops` is how many drawers hold them — and this line answers all three in
 *  one place, once, above the boxes it describes rather than on every button beneath them.
 *
 *  NEVER RETURNS NULL (D313). The element this fills stays mounted whether the line is still
 *  owed or already satisfied — dropping it the instant the last copy is pulled is exactly the
 *  press that would move every box row beneath it up the page. A satisfied line says so, plainly,
 *  rather than "Pull 0". */
function pullLedeOf(figure: LineFigure, open: boolean, map: CopyMap, whole: boolean, onHand: number): string {
  const total = whole ? onHand : map.total
  const drawers = map.stops.length
  const held = `${total} on hand`
  if (figure.remaining === 0) return `All ${figure.wanted} sold — ${held}.`
  const toSell = `${figure.remaining} ${open ? 'to sell' : 'not marked sold'}`
  if (drawers === 1) {
    const only = map.stops[0]
    if (only?.pooled) return `${toSell} — ${held}, pooled.`
    return `${toSell} — ${held}, 1 box.`
  }
  return `${toSell} — ${held} across ${drawers} boxes.`
}

function CopyMapView({
  map,
  whole,
  onHand,
  figure,
  open,
  lit,
  onLight,
}: {
  readonly map: CopyMap
  /** Whether the store index answered, so `All 14 copies` may be said. When it did not, the map
   *  is the resolver's picks alone and the sentence claims nothing about what it cannot see. */
  readonly whole: boolean
  readonly onHand: number
  readonly figure: LineFigure
  readonly open: boolean
  readonly lit: string | null
  readonly onLight: (key: string | null) => void
}) {
  const lede = pullLedeOf(figure, open, map, whole, onHand)
  const runnerUp = map.stops[1] ?? null

  return (
    <div className="orders-map" role="group" aria-label={`Where the ${map.total} ${map.total === 1 ? 'copy is' : 'copies are'}`}>
      <p className="orders-map-lede">
        <Icon name="layers" size={13} />
        {lede}
      </p>
      <ol className="orders-map-stops bn-stagger">
        {map.stops.map((stop, at) => (
          <li
            key={stop.key}
            className="orders-map-stop"
            /* ONE VISUAL LANGUAGE FOR EVERY LINE. A line whose copies all sit in one drawer has a
               leader too — trivially, that drawer — and marking it only when a second box turned
               up made the commonest map a flat grey pill while the rare one carried a pin. The
               pooled bucket is the exception and stays unmarked: it is a count, not a stop. */
            data-lead={at === 0 && !stop.pooled ? 'true' : undefined}
            data-lit={lit === stop.key ? 'true' : undefined}
            data-pooled={stop.pooled ? 'true' : undefined}
            style={{ '--i': at } as CSSProperties}
            onMouseEnter={() => onLight(stop.key)}
            onMouseLeave={() => onLight(null)}
          >
            {at === 0 && !stop.pooled ? (
              <>
                <span className="bn-sr">{runnerUp === null ? 'The box to walk to. ' : 'Most copies here. '}</span>
                <Icon name="pin" size={13} className="orders-map-pin" />
              </>
            ) : null}
            <span className="orders-map-name">
              <b>{stop.title}</b>
              {stop.name === null ? null : <em>{stop.name}</em>}
            </span>
            {/* A PER-BOX FIGURE, NOT THE BOX'S TOTAL — `stop.total` is `buildCopyMap`'s own count
               of THIS card in this drawer, never a whole-box card count, so "here" is read
               against the lede's "on hand" rather than against everything the drawer holds. */}
            <span className="orders-map-count">
              <b>{stop.total}</b> here
            </span>
            {stop.spoken === 0 ? null : (
              <span className="orders-map-spoken">
                <Icon name="lock" size={11} />
                {stop.spoken} spoken for
              </span>
            )}
            <span className="orders-map-sections">
              {stop.sections.map((section, sectionAt) => (
                <span
                  key={section.key}
                  className="orders-map-sect"
                  aria-label={`${section.label}, ${section.total} ${section.total === 1 ? 'copy' : 'copies'}`}
                  /* The leading section is marked whether or not there is a second BOX to rank
                     against: a card sitting twice in section 1 and once in section 5 of one
                     drawer still has a section worth reaching into first. */
                  data-lead={at === 0 && stop.sections.length > 1 && sectionAt === 0 ? 'true' : undefined}
                >
                  {section.label}
                  <b>×{section.total}</b>
                </span>
              ))}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}


/* ============================================================================== a copy */

/** A buyer's label as drawn. A nameless label's tail ("order …00099") is held on one line: it
 *  broke between the ellipsis and the digits at 1440 (review, round 3). A no-break space in the
 *  string cannot stop that break, because a line may still break after the ellipsis. */
function LabelText({ text }: { readonly text: string }) {
  const bound = text.indexOf('\u00a0')
  if (bound < 0) return <>{text}</>
  const cut = text.lastIndexOf(' ', bound) + 1
  return (
    <>
      {text.slice(0, cut)}
      <span className="orders-label-tail">{text.slice(cut)}</span>
    </>
  )
}

function PickLine({
  order,
  line,
  pick,
  busy,
  onPull,
  name,
  showOrder,
  at,
  hideCondition,
  stopKey,
  lit,
  lead,
  offered,
}: {
  readonly order: OrderRow
  readonly line: ResolvedLine
  readonly pick: PickRow
  readonly busy: string | null
  readonly onPull: PullHandler
  readonly name: string | null
  readonly showOrder?: boolean
  readonly at: number
  /** Set where the line's heading already carries this copy's condition. */
  readonly hideCondition?: boolean
  /** Which block of the line's map this copy belongs to, so the block and its rows can be read
   *  against each other. Absent in the walk, which has no map. */
  readonly stopKey?: string
  readonly lit?: string | null
  readonly lead?: string | null
  /** This copy is one the resolver offered THIS line — the machine's own choice, marked so the
   *  operator can take it or ignore it. Absent in the walk, where every row is an offered copy. */
  readonly offered?: boolean
}) {
  const target = aimOf(line, pick)
  const pressing = target !== null && busy === `${line.order_key}/${line.sku}/${target.cid}`
  const full = `${pick.card_name ?? line.line.name ?? line.sku}${pick.condition === null ? '' : ` (${pick.condition})`}`
  return (
    <li
      className={`orders-pick bn-stagger-item${pick.held_by !== null ? ' orders-pick-is-held' : ''}`}
      data-offered={offered === true ? 'true' : undefined}
      data-box={pick.box}
      data-index={pick.index}
      data-capture-id={pick.capture_id ?? undefined}
      data-pressing={pressing ? 'true' : undefined}
      data-lit={stopKey !== undefined && lit === stopKey ? 'true' : undefined}
      data-lead={stopKey !== undefined && lead === stopKey ? 'true' : undefined}
      style={{ '--i': at } as CSSProperties}
    >
      <span className="orders-pick-place">
        {pick.place.label === null ? (
          /* A POOLED COPY HAS NO POSITION AND SAYS SO (D24). */
          <span className="orders-pick-pooled">
            <Icon name="layers" size={14} />
            {text(pick.place.game_display) ? `${pick.place.game_display}, pooled` : 'Pooled'}
          </span>
        ) : (
          /* The place is a way into the box: `#/inventory?box=` is what the inventory reads. */
          <a className="orders-pick-link" href={`#/inventory?box=${pick.box}`} title={`Open box ${pick.box} in the inventory`}>
            <PositionLabel label={pick.place.label} lead="slot" boxNote={pick.place.box_name ?? null} />
          </a>
        )}
      </span>
      <span className="orders-pick-card" title={full}>
        {name === null ? null : <span className="orders-pick-name">{name}</span>}
        {pick.condition === null || hideCondition === true ? null : <span className="orders-pick-cond">{pick.condition}</span>}
        {/* WHICH COPY THE MACHINE WOULD HAVE TAKEN, said and not acted on. It is a mark on an
            ordinary row: same ground, same button, same place in the order — the operator's eye
            is told where the resolver landed and nothing is decided for him. */}
        {offered === true ? <span className="orders-pick-offered">Offered</span> : null}
        {showOrder === true ? (
          <button
            type="button"
            className="orders-pick-order"
            onClick={() => patchViewQuery({ [ORDER_PARAM]: order.key, [BUYER_PARAM]: null })}
            title={`Show order ${order.number}`}
          >
            <Icon name="cart" size={11} />
            {order.number}
          </button>
        ) : null}
      </span>
      {/* SPOKEN FOR, DRAWN AS A FACT RATHER THAN A DISABLED BUTTON. `held_by` says this exact
          card is already recorded against a line; offering it again would walk the picker to one
          drawer for two envelopes. */}
      {pick.held_by !== null ? (
        <span className="orders-pick-held">
          <Icon name="lock" size={13} />
          Held for order <span className="bn-mono">{pick.held_by.order}</span>
        </span>
      ) : target === null ? (
        <span className="orders-pick-held">
          <Icon name="info" size={13} />
          {pick.capture_id === null ? 'This copy has no capture record, so it cannot be marked sold from here.' : 'Not offered for this reason.'}
        </span>
      ) : (
        /* ONE PRESS PER ROW, THE SAME ON EVERY COPY — offered or found in the store, near drawer or
           far — because ranking is not picking. Every copy is fungible (D212), so a copy another
           open order counts on gets no caption of its own: Mark sold looks the same on every row
           (owner's ruling, 2026-09-25 — no "wanted by <order>" visual descriptor). */
        <IconButton
          icon="sold"
          label="Mark Sold"
          name={`Mark Sold: ${placeSaid(pick.place, `${pick.box}/${pick.index}`)}`}
          className="orders-pull"
          data-capture-id={pick.capture_id ?? undefined}
          onClick={() => onPull(order, line, pick, target)}
          busy={pressing}
          disabled={busy !== null && !pressing}
        />
      )}
    </li>
  )
}

