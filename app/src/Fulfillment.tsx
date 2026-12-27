import { count } from './kit/dataRules'
import { afterWrite, useRereadOnWrite } from './afterWrite'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'

import type {
  InventoryCard,
  OrderRow,
  Place,
  PullResult,
  SaleResult,
  SearchCopy,
  SearchGroup,
  WalkPlan,
  WalkPlanRef,
  WalkPlanTake,
} from './types'
import {
  ServerError,
  getInventory,
  getInventoryBox,
  getOrders,
  markSold,
  photoUrl,
  previewUrl,
  placeSentence,
  positionLabel,
  pullCopy,
  undoPull,
  undoSale,
  walkPlan,
  ALREADY_SOLD,
  gotNoAnswer,
  cardAim,
  describeFailure,
  isFinalUndoRefusal,
  SALE_CHANGED,
} from './server'
import { PullConfirm } from './PullConfirm'
import { shipToOf } from './orderBuyers'
import { isRecord } from './orderPaste'
import { withOwed } from './orderView'
import { SearchField } from './SearchField'
import { CardLocations } from './CardLocations'
import { PositionBar } from './PositionBar'
import { clockTime, localDay, monthDay } from './dates'
import { rememberHand, storedHand, watchHand } from './deviceMemory'
import { placePartsOf, placeUnread, placeWordsOf, sayPlace } from './position'
import { Button, DidYouMean, Icon, Logo, Modal, Page, QueuedNote, ShipTo, useOverlayLayer, useScreenKeys, useUndoHotkey } from './kit'
import { isQueued, queueWrite, sayQueued, writeOut, writesAnswered, writesInLine, type LineJob } from './writeLine'
import { UNNAMED_BOX } from './kit/data'
import { useSearch } from './useSearch'
import { useKeptPhoto, usePhotoWidth } from './cardCrop'
import './Fulfillment.css'

/* The Fulfiller's screen — D5's second persona: a retired, non-technical relative who fills
 * orders from his own device. This route is the whole product for him, so it has no nav, no
 * jargon and nothing destructive, and every floor in docs/DESIGN.md's Fulfillment table (20px
 * body, 32px place, 44px targets 12px apart, 7:1, undo >= 10s) is kept on merit here.
 *
 * Shape: the orders first, and never a preselected copy. `GET /orders` names what is open;
 * `POST /orders/walk-plan` resolves the open orders' own demand to every on-hand copy of each
 * SKU (D212, D93, and the owner's own ruling, 2026-09-23: "if an order has 2 of card X but I
 * have 14 in inventory, I shouldn't just see 2 cards that are preselected — I should be told I
 * need to pick 2, and here's where all the copies are"). One card owed is one entry: "Pick N",
 * the card, and every copy the store holds, ranked, none ahead of the others — with search as
 * the second way in. A copy an order is waiting for is sold THROUGH the order (`pullCopy`), so
 * the owner's ledger counts it; any other copy is marked sold on its own. A sale drops a
 * receipt into a sheet at the bottom of the screen with Undo and a clock he can see draining.
 * "Pulled today" keeps a record after the clock runs out. */

/** `store/master.py:TERMINAL_STATES` — `sold`, `retired`, and `moved` (D83's third door: a
 *  card leaves a box without being sold or retired, and is exactly as gone from it). This set
 *  had only the first two, so a moved card kept reaching his list, labeled `departed` by
 *  `pipeline/join.py:departed_label` — the owner's review finding UX-013, "Cards to pull lists
 *  a sold card as 'departed B1 #19'". */
const GONE = new Set(['sold', 'retired', 'moved'])

function forSale(card: InventoryCard): boolean {
  return !GONE.has(card.state)
}

/** A pooled card (D24) has no place and is never his to pull. */
function pooled(card: InventoryCard): boolean {
  return card.place?.located === false
}

function pooledCopy(copy: SearchCopy): boolean {
  return copy.place.located === false
}

/** Rows drawn per opened box before a sentence says to type a name instead. The list is not
 *  his task; it exists to say, without a word of instruction, that this screen is about cards
 *  he can go and fetch. */
const SHOWN_PER_BOX = 30

/** Owed cards drawn in full before the rest fold under one button, so a long list of SKUs
 *  stays reachable rather than pushing the box browse off the phone screen. */
const SHOWN_OWED = 6

/** The same words CardLocations uses for the same card, so one route says it one way. */
const NO_NAME = 'This card has no name yet'

const NOT_SOLD = 'not_sold'
/** What a receipt says of a card that is off his list with no sale of his. A read that shows it on hand drops those
 *  words. */
const SOLD_SAID = 'Already sold.'
/** What a receipt says of a press with no answer on a card that is not known to be sold. */
const UNCONFIRMED_SAID = 'Sale not confirmed.'
/** `POST /orders/pull`'s own refusals: the copy is already on the ledger, or the list he is
 *  looking at no longer describes the store. */
const ALREADY_PULLED = 'copy_already_pulled'
const PULL_STALE = new Set([
  'pull_entry_refused',
  'order_not_ingested',
  'sku_not_on_order',
  'over_fulfilled',
  'copy_not_identifiable',
  'card_changed',
  'card_not_found',
  'card_moved',
])
/** This screen's line in `writeLine` (D329). */
const LINE = 'fulfillment'

/** The words for a write ahead of a press: an undo ahead of an Undo is "the other undo", and a sale ahead of a sale is
 *  "the other sale". */
const wordsFor = (ahead: string, press: 'sale' | 'undo' = 'undo'): string => (ahead === press ? `other ${ahead}` : ahead)

/** The order was canceled, or its line stood down, after this list was read: no copy is owed for it any more,
 *  so pressing again is refused again. The list re-reads and the card leaves it. */
const NO_LONGER_NEEDED = new Set(['order_canceled', 'line_stood_down'])
const NOT_NEEDED_WORDS = 'This card is no longer needed for this order. Put it back where you found it.'
/** The owner retired the card (D26): no press can sell it. */
const CARD_RETIRED = 'card_retired'
const RETIRED_WORDS = 'This card is no longer for sale. Put it back where you found it.'
/** Why a sale came to nothing that he can see. `unconfirmed` may have written (a 5xx or a lost connection); the
 *  others wrote nothing. `retired` and `needless` are refused for good. */
type Why = 'unconfirmed' | 'unsaved' | 'changed' | 'retired' | 'needless'
const WHAT_HAPPENED = {
  unconfirmed: 'The store did not confirm the sale.',
  unsaved: 'Nothing was saved.',
  changed: 'The list has changed since it was opened.',
} as const
/** What stands where the sale would be while the orders are not known (D212): a sale made then counts for no order. */
const ORDERS_COMING = 'Getting the orders. Then you can mark it sold.'
const ORDERS_FAILED = 'The orders did not load. Press Try Again.'
/** The ledger never recorded this pull, so the way back is the plain sale undo. */
const PULL_NOT_RECORDED = 'pull_not_recorded'

function refusalCode(err: unknown): string {
  return err instanceof ServerError ? err.code : ''
}

/** Reverse a sale, through its order when it has one. A `not_sold` refusal on either route means the card is already
 *  back, which is the outcome he wanted. Returns the order's answer, or null where no order's figure moved. */
async function unsell(card: Sellable): Promise<PullResult | null> {
  const at = { ...cardAim(card), state_at: card.stateAt }
  try {
    if (card.order === null) {
      await undoSale(at)
      return null
    }
    try {
      return await undoPull([at])
    } catch (err) {
      /* The ledger never held this pull, so the sale is put back the plain way. */
      if (refusalCode(err) !== PULL_NOT_RECORDED) throw err
      await undoSale(at)
    }
  } catch (err) {
    if (refusalCode(err) !== NOT_SOLD) throw err
  }
  return null
}

/** Undo is offered only when the server says what the card goes back to. */
function canTakeBack(result: SaleResult): boolean {
  const origin: unknown = result.restores_to
  return typeof origin === 'string' && origin.trim() !== ''
}

/** The order a card is being pulled for: what `pullCopy` aims with, and the number he matches
 *  to the packing slip. `orderKey` is the ledger's `source:number`, for finding the group. */
type OrderRef = {
  orderKey: string
  source: string
  number: string
  /** The buyer's display name, verbatim off the feed (D193) — `null` for a nameless order.
   *  Never the raw order id alone on screen: `orderLabel` below pairs whichever of these
   *  two he sees with the other, secondary. */
  buyer: string | null
  /** The name on the parcel (D193), `null` when the ledger has none. `orderLabel` leads with it when it
   *  differs from the buyer. */
  ship_to: string | null
  sku: string
}

type Sellable = {
  key: string
  box: number
  index: number
  place: string
  name: string
  /** `Near Mint`, `181/219` — what is printed on the card, drawn beside the name as sibling
   *  facts (D218): the seam between them is CSS, `.ff-card-about`'s own rule, never a typed
   *  `' · '` in the string. */
  about: readonly string[] | null
  /** The place block, for the bar and the "between" sentence. */
  where: Place | null
  /** THE CARD'S OWN NAME FOR ITS PHOTOGRAPH (D172), or null where the row it was built from
   *  has none. `sellable` reads an `InventoryCard`, `asSellable` a `SearchCopy`, and
   *  `orderByKey` (below) a `WalkPlanCopy` — the same three fields `_copy_row` composes on
   *  every route, so every constructor carries one. Null and not absent, because this is a
   *  view model built three ways and a missing key would read as an oversight in whichever
   *  constructor forgot it. */
  cid: string | null
  /** The photograph's version, stamped on the by-card URL by `photoUrl`. */
  capture_id: string | null
  /** Set when an open order is waiting for this copy. The sale then goes through the order
   *  rather than around it, so the owner's ledger counts the pull. */
  order: OrderRef | null
  /** Set on a card this screen sold: the time of that sale (`state_at`), which its Undo names. */
  stateAt?: string | null
}

/** A sale this session recorded, and what can still be done about it.
 *
 *  NO CLOCK (`docs/specs/undo.md` §11.1, UN-5, D28/D57 amended 2026-09-25): rank replaces it,
 *  the newest sale keeps its `Undo` until a newer one replaces it. `remember` dedupes by
 *  `card.key` and prepends, so the list runs newest first. Its head is not always a sale: a
 *  receipt that only says something ("Sale undone.", a failed press) can stand there. */
type Sale = {
  card: Sellable
  said: string
  canUndo: boolean
  note: string | null
  /** The local day it was recorded, which picks the heading its row stands under. */
  day: string
  /** He closed its receipt. The sale stays in the pulled list and `U` still reaches it. */
  closed?: boolean
  /** Only ever a receipt, never a row of the pulled list: somebody else sold the card, the card is back, or his press
   *  came to nothing he can be sure of. */
  receiptOnly?: boolean
  /** The cards a receipt for unanswered presses speaks of, so its words can be made again when one of them changes. */
  speaksOf?: Spoken
  /** A receipt for a sale that came to nothing. `searching` picks the words that do not send him to Pull. */
  missed?: { readonly why: Why; readonly searching: boolean }
  /** A receipt for a card that left the store while it was in his hand. A read that shows it on hand drops the words. */
  saysGone?: boolean
  /** A receipt for a card that a Pull in this tab took out of the hand, though this tab had not pulled it. */
  replaced?: boolean
}

/** Cards whose press got no answer, oldest first: `sold` show sold, `open` are not known to be. */
type Spoken = { readonly sold: readonly Sellable[]; readonly open: readonly Sellable[] }

type BoxGroup = { box: number; name: string | null; cards: Sellable[] }

/** A failed sale, tied to the card it is about. The words are made where it is drawn, so they name a control that
 *  is there. */
type Said = { readonly card: Sellable; readonly why: Why }

/** A copy the server refused for good. It keeps its refusal and offers no press until another card opens. `card` holds
 *  its card view and `listed` its card on Cards to Pull, which the next reads may no longer carry. */
type Refused = {
  readonly words: string
  readonly card: Sellable
  readonly listed: Owed | null
}

/** THE CARD IN HAND: the copy past "Pull" and not yet sold, when he pulled it, and what drew it. Every tab of the
 *  device shares the one, and it outlives the browser (`storedHand`). `cid` is the card's own name (D172): the card is
 *  found by it, in whatever slot it stands now, and another card in its old slot is not the card in his hand. */
type Hand = {
  readonly card: Sellable
  readonly cid: string | null
  readonly at: number
  readonly chosen: string | null
  readonly query: string
  readonly more: string[]
  readonly all: boolean
}

/** Is this the same card in hand? By its own name where both have one: a delete ahead of it changes its slot. */
function sameCard(a: Hand, b: Hand): boolean {
  return a.cid !== null && b.cid !== null ? a.cid === b.cid : a.card.key === b.card.key
}

/** A press that got no answer. `watch` is what the next inventory reads still owe it: `unsaid` words after a reload, an
 *  end once they show its card on hand, and nothing once `over`, which still hedges a later "already sold". */
type Lost = { readonly card: Sellable; readonly watch: 'unsaid' | 'said' | 'over' }

/** What a reload must still look for: the lost presses no read has settled, the sales sent whose answer no screen has
 *  said, then the one being sent. */
function unsettled(lost: readonly Lost[], sending: Sellable | null): Sellable[] {
  const held = unheardCards(true)
  const open = lost.filter((press) => press.watch !== 'over' && !held.some((card) => card.key === press.card.key))
  const waiting = [...open.map((press) => press.card), ...held].filter((card) => card.key !== sending?.key)
  return sending === null ? waiting : [...waiting, sending]
}

/** `out` holds each card whose sale is being written, or got no answer and is not settled yet. `over` holds each one a
 *  read has settled as not sold, which still hedges a later "already sold". `waiting` holds each card whose sale was
 *  never sent: it waits in the write line, or no screen has said that nothing was sent. `pulled` is the card in hand
 *  that this tab itself pulled, the only one it puts back by browsing or replaces with no word. */
type Sitting = {
  readonly sales: Sale[]
  readonly out: Sellable[]
  readonly over: Sellable[]
  readonly waiting: Sellable[]
  readonly pulled: string | null
}

/** A sale the write line holds. `ahead` names the write it waits for, null once its turn has come. `sent` says its
 *  request has left. */
type InLine = { readonly card: Sellable; readonly ahead: string | null; readonly sent: boolean }

/** The sales the write line holds, by key. At module level as the line is: leaving the screen stops neither, so a screen
 *  that comes back reads here what waits and what is out. Only a reload loses a sale that waits. */
let saleLine: ReadonlyMap<string, InLine> = new Map()
const saleWatchers = new Set<() => void>()

function changeSales(change: (held: Map<string, InLine>) => void): void {
  const next = new Map(saleLine)
  change(next)
  saleLine = next
  saleWatchers.forEach((watch) => watch())
}

/** The card whose sale request is out, or null. */
function sentSale(): Sellable | null {
  return [...saleLine.values()].find((sale) => sale.sent)?.card ?? null
}

/** The sales a reload must say were not made: those that wait their turn, and those never sent that no screen has said. */
function waitingSales(): Sellable[] {
  const inTurn = [...saleLine.values()].filter((sale) => !sale.sent).map((sale) => sale.card)
  return [...inTurn, ...unheardCards(false)]
}

/** What a sale's request came to. */
type SaleAnswer =
  | { readonly saved: true; readonly pulled: PullResult | null; readonly reversible: boolean; readonly stateAt: string | null | undefined }
  | { readonly saved: false; readonly error: unknown }

/** What a sale came to. A null `answer` is a sale that was never sent. `again` says an earlier press of the card had no
 *  answer. */
type Outcome = { readonly card: Sellable; readonly answer: SaleAnswer | null; readonly again: boolean }

/** What an undo came to. `pulled` is the order's answer, where an order's figure moved. `fromKey` says `U` pressed it. */
type Undone = {
  readonly card: Sellable
  readonly fromKey: boolean
  readonly answer:
    | { readonly saved: true; readonly pulled: PullResult | null }
    | { readonly saved: false; readonly error: unknown }
}

/** What the line asks of a screen. `aim` gives the card as a sale sends it at its turn, or null when nothing can be sent.
 *  `send` makes the request, `note` sets what an order owes on the plan the screen holds, which `aim` reads, and `hear`
 *  says on the screen what a sale came to. `unread` marks the orders as not known until their next read, and `hearUndo`
 *  says what an undo came to. */
type SaleDesk = {
  readonly aim: (pressed: Sellable, waited: boolean, undosSeen: number) => Sellable | Promise<Sellable | null>
  readonly send: (card: Sellable) => Promise<void>
  readonly note: (answer: PullResult) => void
  readonly hear: (outcome: Outcome) => void
  readonly unread: () => void
  readonly hearUndo: (undone: Undone) => void
}

/** The newest screen, which the line asks: a sale is said on the screen he is looking at, though an earlier one took the
 *  press. With no screen open it is the last one, which can still send. */
let saleDesk: SaleDesk
/** Whether that screen is open. One he has left draws nothing, so what it is told is lost. */
let screenOpen = false
/** What sales came to with no screen open, oldest first, until the next screen says each one. */
let unheard: readonly Outcome[] = []

function saySale(outcome: Outcome): void {
  if (screenOpen) saleDesk.hear(outcome)
  else unheard = [...unheard, outcome]
}

/** What undos came to with no screen open, oldest first, until the next screen says them. */
let unheardUndos: readonly Undone[] = []

function sayUndo(undone: Undone): void {
  if (screenOpen) saleDesk.hearUndo(undone)
  else unheardUndos = [...unheardUndos, undone]
}

/** The cards of the outcomes no screen has said: of the sales sent, or of those never sent. */
function unheardCards(sent: boolean): Sellable[] {
  return unheard.filter((outcome) => (outcome.answer !== null) === sent).map((outcome) => outcome.card)
}

/** How many undos have answered, so a sale knows that one ran while it waited. */
let undosAnswered = 0

/** The presses no read can settle any more, never the one being sent. */
function settledOver(lost: readonly Lost[], sending: Sellable | null): Sellable[] {
  return lost.filter((press) => press.watch === 'over' && press.card.key !== sending?.key).map((press) => press.card)
}

/** This tab's sitting (D27): the undo list and the sales with no answer yet, so a reload loses none. */
const SITTING_KEY = 'banchi.session.fulfiller'

function isKeptCard(card: unknown): card is Sellable {
  return (
    isRecord(card) &&
    typeof card.key === 'string' &&
    typeof card.place === 'string' &&
    typeof card.name === 'string' &&
    typeof card.box === 'number' &&
    typeof card.index === 'number' &&
    (card.order === null || (isRecord(card.order) && typeof card.order.number === 'string'))
  )
}

function isSpoken(value: unknown): value is Spoken {
  return (
    isRecord(value) &&
    Array.isArray(value.sold) &&
    value.sold.every(isKeptCard) &&
    Array.isArray(value.open) &&
    value.open.every(isKeptCard)
  )
}

function isKeptSale(value: unknown): value is Sale {
  return (
    isRecord(value) &&
    isKeptCard(value.card) &&
    typeof value.said === 'string' &&
    typeof value.canUndo === 'boolean' &&
    typeof value.day === 'string' &&
    (value.speaksOf === undefined || isSpoken(value.speaksOf)) &&
    (value.missed === undefined || (isRecord(value.missed) && typeof value.missed.why === 'string'))
  )
}

function isHand(value: unknown): value is Hand {
  return (
    isRecord(value) &&
    isKeptCard(value.card) &&
    (value.cid === null || typeof value.cid === 'string') &&
    typeof value.at === 'number' &&
    (value.chosen === null || typeof value.chosen === 'string') &&
    typeof value.query === 'string' &&
    Array.isArray(value.more) &&
    value.more.every((key) => typeof key === 'string') &&
    typeof value.all === 'boolean'
  )
}

/* A browser with storage disabled throws on the access. The sitting is a convenience, and never a reason to take the
   screen down. */
function readSitting(): Sitting {
  let held: unknown = null
  try {
    const raw = window.sessionStorage.getItem(SITTING_KEY)
    held = raw === null ? null : (JSON.parse(raw) as unknown)
  } catch {
    held = null
  }
  const record = isRecord(held) ? held : {}
  return {
    sales: Array.isArray(record.sales) ? record.sales.filter(isKeptSale) : [],
    out: Array.isArray(record.out) ? record.out.filter(isKeptCard) : [],
    over: Array.isArray(record.over) ? record.over.filter(isKeptCard) : [],
    waiting: Array.isArray(record.waiting) ? record.waiting.filter(isKeptCard) : [],
    pulled: typeof record.pulled === 'string' ? record.pulled : null,
  }
}

/** The buyer's names are not kept: a receipt and its Undo need only the order's number. */
function nameless(card: Sellable): Sellable {
  return card.order === null ? card : { ...card, order: { ...card.order, buyer: null, ship_to: null } }
}

function keepSitting({ sales, out, over, waiting, pulled }: Sitting): void {
  const kept = sales.map(({ speaksOf, ...sale }) => ({
    ...sale,
    card: nameless(sale.card),
    ...(speaksOf === undefined
      ? {}
      : { speaksOf: { sold: speaksOf.sold.map(nameless), open: speaksOf.open.map(nameless) } }),
  }))
  try {
    window.sessionStorage.setItem(
      SITTING_KEY,
      JSON.stringify({
        sales: kept,
        out: out.map(nameless),
        over: over.map(nameless),
        waiting: waiting.map(nameless),
        pulled,
      }),
    )
  } catch {
    /* Nothing to say: the sales stay on screen. */
  }
}

function readHand(): Hand | null {
  const held = storedHand()
  return isHand(held) ? held : null
}

/** Drops the stored hand, and only where it still holds this card. */
function forgetHand(key: string): void {
  if (readHand()?.card.key === key) rememberHand(null)
}

/** The local day, kept true on a tab left open: read again at midnight and on the way back to the tab. */
function useLocalDay(): string {
  const [, setDay] = useState(() => localDay())
  const day = localDay()
  useEffect(() => {
    const read = () => setDay(localDay())
    const midnight = new Date()
    midnight.setHours(24, 0, 1, 0)
    const timer = window.setTimeout(read, midnight.getTime() - Date.now())
    window.addEventListener('focus', read)
    document.addEventListener('visibilitychange', read)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [day])
  return day
}

/** One SKU an open order still owes, and every on-hand copy in the store — the owner's own
 *  ruling, 2026-09-23: "I shouldn't just see 2 cards that are preselected. I should be told I
 *  need to pick 2, and here's where all the copies are." No `pick` is preselected here; D212
 *  (every copy is fungible) and D93 (the copies panel is the picker) both already ruled this
 *  for the resolver and for a search result, and this is the same rule reaching the walk. */
type Owed = {
  key: string
  sku: string
  name: string
  about: string[] | null
  numberDisplay: string | null
  set: string | null
  rarity: string | null
  condition: string | null
  /** How many copies of this SKU the open orders still owe, capped at what the store holds —
   *  `WalkPlanTake.wanted` summed over every stop the solver split this SKU across. A SKU the
   *  store cannot fill AT ALL never reaches this type; `plan.shortfall` carries that one. */
  wanted: number
  /** Every open order waiting on this SKU, oldest first — `pipeline/walkplan.py:demand`'s own
   *  order. A copy pulled for this card is recorded against `refs[0]`, the oldest order that
   *  still owes it; a re-read after the write is what keeps that true, because a fulfilled
   *  order drops out of its own next `for` list. */
  refs: WalkPlanRef[]
  /** Every on-hand copy of this SKU, store-wide — never only the solver's own stop. Order is
   *  the wire's own (`WalkPlanTake.copies`'s own comment): pressable, none hidden, none ahead
   *  of the others by rule. */
  copies: WalkPlanTake['copies']
  /** The same three fields `SearchGroup` carries, off `WalkPlanTake`'s own added ones — the
   *  honest live-listing count, never a fabricated zero (`owedGroup`'s own comment). The take
   *  field is optional on the wire type, so an older server's answer falls back to the same
   *  all-zero shape an unlisted SKU sends. */
  listed: { pushed: number; staged: number; live: number }
  soldHere: number
  liveAsOf: string | null
}

/** The open orders' own demand, folded to one entry per SKU — `plan.stops[].takes[]` can name
 *  the SAME sku more than once when the solver split it across drawers, and the walk here
 *  draws no drawers at all, so every take for one SKU is one card he sees once. `wanted` sums
 *  across the splits (the total still owed); `copies`/`listed`/`soldHere`/`liveAsOf` are read
 *  off the FIRST take only, because `_walk_plan_take` sends the whole on-hand list and the
 *  whole listing reading on every split — the same store-wide facts, not a stop's own slice —
 *  so a second read would only repeat them. */
function owedFrom(plan: WalkPlan): Owed[] {
  const bySku = new Map<string, Owed>()
  for (const stop of plan.stops) {
    for (const take of stop.takes) {
      const existing = bySku.get(take.sku)
      if (existing === undefined) {
        const about = [take.condition, take.number_display].filter(
          (part): part is string => typeof part === 'string' && part.trim() !== '',
        )
        bySku.set(take.sku, {
          key: take.sku,
          sku: take.sku,
          name: take.name ?? NO_NAME,
          about: about.length === 0 ? null : about,
          numberDisplay: take.number_display,
          set: take.set,
          rarity: take.rarity,
          condition: take.condition,
          wanted: take.wanted,
          refs: [...take.for],
          copies: take.copies,
          listed: take.listed ?? { pushed: 0, staged: 0, live: 0 },
          soldHere: take.sold_here ?? 0,
          liveAsOf: take.live_as_of ?? null,
        })
        continue
      }
      existing.wanted += take.wanted
      for (const ref of take.for) {
        if (!existing.refs.some((held) => held.key === ref.key)) existing.refs.push(ref)
      }
    }
  }
  return [...bySku.values()]
}

/** An owed card with the copies sold on this screen taken out — `stillHere`'s own rule, one
 *  register up: `soldSet` is optimistic, ahead of the store's own next read. Null once nothing
 *  is left to show; the card leaves the list rather than standing empty. A copy sold here that
 *  the plan still counts comes out of `wanted` too, so the figure is never older than the
 *  copies under it. */
function stillOwed(item: Owed, gone: ReadonlySet<string>): Owed | null {
  const held = item.copies.filter((copy) => !GONE.has(copy.state))
  const here = held.filter((copy) => !gone.has(copy.key))
  if (here.length === 0) return null
  return { ...item, copies: here, wanted: Math.max(0, item.wanted - (held.length - here.length)) }
}

/** Every copy the owed cards name, as the `Sellable` a sale through its order needs, by copy key. The order is the
 *  oldest one still owing the SKU (`pipeline/walkplan.py:demand`'s own order). With every order filled the oldest is
 *  still named, and the server refuses the press: the copy is never sold around the order. */
function claimsOf(owed: readonly Owed[], orders: ReadonlyMap<string, OrderRow>): Map<string, Sellable> {
  const map = new Map<string, Sellable>()
  for (const item of owed) {
    const known = item.refs.filter((candidate) => orders.has(candidate.key))
    const ref: WalkPlanRef | undefined = known.find((candidate) => candidate.owed !== 0) ?? known[0]
    const row = ref === undefined ? undefined : orders.get(ref.key)
    if (ref === undefined || row === undefined) continue
    for (const copy of item.copies) {
      if (copy.capture_id === null || GONE.has(copy.state) || copy.place.located === false) continue
      map.set(copy.key, {
        key: copy.key,
        box: copy.place.box,
        index: copy.place.index,
        place: copy.place.label ?? '',
        name: item.name,
        about: item.about,
        where: copy.place,
        cid: copy.cid,
        capture_id: copy.capture_id,
        order: {
          orderKey: ref.key,
          source: row.source,
          number: ref.number,
          buyer: ref.buyer,
          ship_to: row.ship_to ?? null,
          sku: item.sku,
        },
      })
    }
  }
  return map
}

/** The claim on a card read afresh, for a sale that waited behind an undo: the undo can open an order that wants this
 *  copy. Null when the orders cannot be read, and then nothing is sent. */
async function claimAfresh(card: Sellable): Promise<Sellable | null> {
  try {
    const payload = await getOrders()
    const keys = payload.orders.filter((order) => order.open).map((order) => order.key)
    if (keys.length === 0) return card
    const plan = await walkPlan(keys)
    const orders = new Map(payload.orders.map((order) => [order.key, order]))
    return claimsOf(owedFrom(plan), orders).get(card.key) ?? card
  } catch {
    return null
  }
}

type WalkAt = Owed['copies'][number]['place']

/** The walk's own order: box, then section, then card. */
function byWalk(a: WalkAt | undefined, b: WalkAt | undefined): number {
  if (a === undefined || b === undefined) return 0
  return a.box - b.box || compareNullable(a.section, b.section) || compareNullable(a.card, b.card)
}

/** The owed list with each copy refused for good held on its card (`Refused.listed`), though the plan no longer names
 *  it. That card sorts by the first copy it was drawn with, so it stands where it stood: it does not move to where its
 *  next copy sorts, and does not leave with its last one. */
function withHeld(owed: readonly Owed[], refused: ReadonlyMap<string, Refused>): Owed[] {
  const items = new Map(owed.map((item) => [item.sku, item]))
  const stood = new Map<string, WalkAt>()
  for (const [key, held] of refused) {
    const listed = held.listed
    const copy = listed?.copies.find((one) => one.key === key)
    if (listed === null || copy === undefined) continue
    const first = listed.copies[0]
    if (first !== undefined && !stood.has(listed.sku)) stood.set(listed.sku, first.place)
    const item = items.get(listed.sku) ?? { ...listed, copies: [] }
    const copies = [...item.copies]
    if (!copies.some((one) => one.key === key)) copies.splice(listed.copies.indexOf(copy), 0, copy)
    items.set(listed.sku, { ...item, copies })
  }
  return [...items.values()].sort((a, b) =>
    byWalk(stood.get(a.sku) ?? a.copies[0]?.place, stood.get(b.sku) ?? b.copies[0]?.place),
  )
}

/** `SearchGroup` synthesised from one owed card's own wire fields — `OrdersWalkPane.tsx`'s own
 *  `currentGroup` does the same fold for the owner's skin, one register up. `copies` rides in
 *  the WIRE's OWN ORDER, never re-sorted here, and `CardLocations` reads it with
 *  `preserveOrder` so its fullest-section re-rank never runs over it. `listed`/`sold_here`/
 *  `live_as_of` are off `WalkPlanTake`'s own added fields (server/capture_server.py:
 *  `_walk_plan_take`) — the same read `do_search` makes for a live SKU group, not a fabricated
 *  zero, because the Fulfiller's skin always draws that sentence. */
function owedGroup(item: Owed): SearchGroup {
  return {
    sku: item.sku,
    names: item.name === NO_NAME ? [] : [item.name],
    number: null,
    printed_total: null,
    number_display: item.numberDisplay,
    set_hint: null,
    set: item.set,
    rarity: item.rarity,
    condition: item.condition,
    listed: item.listed,
    sold_here: item.soldHere,
    on_hand: item.copies.length,
    listable: item.copies.length,
    live_as_of: item.liveAsOf,
    // NEVER READ HERE. A synthesised group, one card and never ranked against another.
    rank: 0,
    copies: item.copies.map(
      (copy): SearchCopy => ({
        key: copy.key,
        state: copy.state,
        state_at: null,
        has_photo: copy.has_photo,
        capture_id: copy.capture_id,
        cid: copy.cid,
        place: copy.place,
      }),
    ),
  }
}

function sellable(key: string, card: InventoryCard): Sellable | null {
  const place = positionLabel(card)
  if (place === null) return null
  const about = [card.condition, card.number_display].filter(
    (part): part is string => typeof part === 'string' && part.trim() !== '',
  )
  return {
    key,
    box: card.box,
    index: card.index,
    place,
    name: card.name ?? NO_NAME,
    about: about.length === 0 ? null : about,
    where: card.place ?? null,
    // The inventory row's own name for its photograph (D172). Raw here — `photoUrl` is what
    // refuses a `moved:` or `nophoto:` name, so this passes on whatever the store said.
    cid: card.cid ?? null,
    capture_id: card.capture_id ?? null,
    order: null,
  }
}

function asSellable(group: SearchGroup, copy: SearchCopy): Sellable {
  return {
    key: copy.key,
    box: copy.place.box,
    index: copy.place.index,
    place: copy.place.label ?? '',
    name: group.names.length === 0 ? NO_NAME : group.names.join(' / '),
    about: null,
    where: copy.place,
    // Raw, as the row above: a write aims with it, and `photoUrl` refuses a `moved:` name.
    cid: copy.cid ?? null,
    capture_id: copy.capture_id ?? null,
    order: null,
  }
}

/** How he reads an order he does not have raw access to: the buyer's name where the ledger
 *  has one (D193), the id always present but never alone — paired as `secondary` rather than
 *  standing for the order by itself. A nameless order reads "No name", the same fallback
 *  `orderBuyers.ts:groupBuyers` uses on the owner's own screen, so the two views agree. */
function orderLabel(
  buyer: string | null,
  shipTo: string | null,
  number: string,
): { shipTo: string | null; primary: string; secondary: string; boughtBy: string | null } {
  /* PACKING READS THE NAME ON THE PARCEL (D193). `shipTo` is the raw name, so a buyer who ships to
     themselves still reads "Ship To" with that one name; `shipToOf` (the rule the owner's screens use)
     says only whether the buyer is someone else, which is when `boughtBy` is set. */
  const other = shipToOf({ buyer, ship_to: shipTo })
  const named = shipTo?.trim() ?? ''
  const trimmed = buyer?.trim() ?? ''
  return {
    shipTo: named === '' ? null : named,
    primary: trimmed === '' ? 'No name' : trimmed,
    secondary: `#${number}`,
    boughtBy: other !== null && trimmed !== '' ? trimmed : null,
  }
}

/** The card's line for the order it is for. A known ship-to leads as "Ship To" (the Fulfiller's size of
 *  the kit's `ShipTo`, the order number on its second line). With none known the buyer is not guessed
 *  as a parcel name, so the line keeps "For <buyer> #<number>". */
function OrderEyebrow({ buyer, shipTo, number }: { readonly buyer: string | null; readonly shipTo: string | null; readonly number: string }) {
  const label = orderLabel(buyer, shipTo, number)
  if (label.shipTo === null) {
    return (
      <p className="fulfillment-say ff-card-eyebrow">
        <span className="ff-card-order">
          For <b>{label.primary}</b> <span className="ff-card-order-id">{label.secondary}</span>
        </span>
      </p>
    )
  }
  return (
    <ShipTo className="ff-shipto" name={label.shipTo} by={label.boughtBy}>
      <span className="ff-card-order-id">{label.secondary}</span>
    </ShipTo>
  )
}

/** A search group with the copies sold on this screen taken out, or null when none is left. */
function stillHere(group: SearchGroup, gone: ReadonlySet<string>): SearchGroup | null {
  const here = group.copies.filter(
    (copy) => !GONE.has(copy.state) && !gone.has(copy.key) && !pooledCopy(copy),
  )
  if (here.length === 0) return null
  const justSold = group.copies.filter((copy) => !GONE.has(copy.state) && gone.has(copy.key)).length
  const pooledHere = group.copies.filter(
    (copy) => !GONE.has(copy.state) && !gone.has(copy.key) && pooledCopy(copy),
  ).length
  return {
    ...group,
    copies: here,
    on_hand: Math.max(0, group.on_hand - justSold - pooledHere),
  }
}

/* The card's order in its box (D294), which is its index until a section is placed there. */
function inWalkOrder(cards: Sellable[]): Sellable[] {
  const at = (card: Sellable) => card.where?.order ?? card.index
  return [...cards].sort((a, b) => a.box - b.box || at(a) - at(b))
}

/** A search group's copies in the order he walks the boxes: the first is the one he pulls. A copy
 *  with no place is last, because he cannot pull it. */
function copiesInWalkOrder(copies: SearchCopy[]): SearchCopy[] {
  return [...copies].sort(
    (a, b) =>
      Number(placeUnread(a.place)) - Number(placeUnread(b.place)) ||
      a.place.box - b.place.box ||
      (a.place.order ?? a.place.index) - (b.place.order ?? b.place.index),
  )
}

/** `in Bulk`, `in Bulk and RB Epics`, `in Bulk, RB Epics and Singles` — where a set of copies
 *  is, by the box's own NAME (N7/S1: never its number). Ordered by the box number underneath,
 *  a stable order names alone do not carry, and de-duplicated by it too — two boxes may share
 *  a name (D94's own note on `box_name`). */
function inBoxNames(places: readonly { box: number; box_name: string | null }[]): string {
  const named = new Map<number, string>()
  for (const place of places) {
    if (!named.has(place.box)) named.set(place.box, place.box_name ?? UNNAMED_BOX)
  }
  const names = [...named.entries()].sort(([a], [b]) => a - b).map(([, name]) => name)
  if (names.length === 0) return ''
  if (names.length === 1) return `in ${names[0]}`
  const last = names[names.length - 1]
  return `in ${names.slice(0, -1).join(', ')} and ${last}`
}

function inBoxes(copies: SearchCopy[]): string {
  return inBoxNames(copies.map((copy) => copy.place).filter((place) => !placeUnread(place)))
}

function groupKey(group: SearchGroup, at: number): string {
  return `${at}:${group.sku ?? group.names.join('/')}`
}

function byBox(cards: Sellable[]): BoxGroup[] {
  const groups = new Map<number, BoxGroup>()
  for (const card of cards) {
    const held = groups.get(card.box)
    const name = card.where?.box_name ?? null
    if (held === undefined) groups.set(card.box, { box: card.box, name, cards: [card] })
    else {
      held.cards.push(card)
      if (held.name === null) held.name = name
    }
  }
  return [...groups.values()].sort((a, b) => a.box - b.box)
}

/** A sort comparator over a number that may be null, WITHOUT the `Infinity - Infinity = NaN`
 *  trap: `a - b` reads as a comparator return only while both sides are real numbers. A null
 *  sorts after every real number (there is nothing to rank it against, so it is put last
 *  rather than guessed into first); two nulls compare equal, 0 — the correct "no opinion"
 *  answer a NaN silently was not. */
function compareNullable(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : 1
  if (b === null) return -1
  return a - b
}

/** `Box 3`, `Section 1`, `Card 17`, the figures ranked above the words. The text content of each
 *  part is the server's string character for character; only the weight changes. Each part is
 *  its own span (D218) so a narrow screen can stack them on purpose, breaking before `Card N`
 *  with the seam drawn by CSS (`.ff-place-elem:not(:first-child)::before`) rather than typed —
 *  which is also what lets it disappear on the stacked line without a dangling character left
 *  behind, `Fulfillment.css`'s narrow-width rule below. */
function PlaceText({ label }: { label: string }): ReactNode {
  /* THE PARTS COME FROM THE ONE LABEL READER (`position.ts:placePartsOf`): the server's label is
     `<box name>, Section <n>, Card <m>` since the owner's box-name ruling, and a box name may
     hold a comma, so it is read from the right end. A label of another shape is drawn whole. */
  const place = placePartsOf(label)
  const parts =
    place === null || place.section === null || place.card === null
      ? [label]
      : [place.box, `Section ${place.section}`, `Card ${place.card}`]
  return parts.map((part, at) => {
    const seam = part.lastIndexOf(' ')
    const value = seam < 1 ? '' : part.slice(seam + 1)
    const numeric = /^\d+$/.test(value)
    return (
      <span className="ff-place-elem" key={at}>
        <span className="ff-place-part">
          {numeric ? (
            <>
              <span className="ff-place-key">{part.slice(0, seam)} </span>
              <b className="ff-place-num">{value}</b>
            </>
          ) : (
            part
          )}
        </span>
      </span>
    )
  })
}

function CheckMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="ff-check" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path
        d="M5 12.5l4.5 4.5L19 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** `unwanted` is the card in hand that was pulled for an order, when no open order wants a copy of it now. */
type SaleFace = 'pull' | 'unread' | 'failed' | 'sell' | 'unwanted' | 'refused'
/** The step a receipt's copy offers after a changed list: its Pull, its "Mark it sold", its Try Again, the end of the
 *  search that hides it, or none. */
type Offer = 'pull' | 'sell' | 'again' | 'search' | 'none'
/** What follows "Nothing was saved" once the copy no longer offers Pull. */
const NEXT_STEP: Record<Exclude<Offer, 'pull'>, string> = {
  sell: ' Mark it sold again.',
  again: ' Press Try Again.',
  search: ' Clear the search to find that card.',
  none: '',
}

/** What happened, then what to press, for the face the words stand on. With the orders not known the face itself says
 *  what to press. */
function failureWords(why: Why, at: SaleFace, onCard: boolean, searching = false): string {
  if (why === 'retired') return RETIRED_WORDS
  if (why === 'needless') return NOT_NEEDED_WORDS
  const what = WHAT_HAPPENED[why]
  /* A changed list: the order may want no copy now, so he is never told to sell it, only to look for it again. */
  if (why === 'changed') {
    if (onCard) return `${what} Go back to the cards and try again.`
    /* A search result draws Pull for a copy no order may want any more, so he is sent to the list, never to Pull. */
    if (searching) {
      return `${what} Clear the search to see if the card is still needed. If not, put it back where you found it.`
    }
    /* The words stay after he presses Pull, and then there is no Pull to name. */
    if (at !== 'pull') return what
    return `${what} If the card is still on Cards to Pull, press Pull. If not, put it back where you found it.`
  }
  if (at === 'unread' || at === 'failed' || at === 'unwanted') return what
  const press = why === 'unconfirmed' ? 'If the card is still here, press' : 'Press'
  if (at === 'pull') return `${what} ${press} Pull, then Mark it sold.`
  return `${what} ${press} Mark it sold again.`
}

/** Is this copy's sale cell on screen, clear of the pinned bar? */
function cellSeen(key: string): boolean {
  const top = document.querySelector('.ff-bar')?.getBoundingClientRect().bottom ?? 0
  return [...document.querySelectorAll(`[data-cell="${key}"]`)].some((cell) => {
    const box = cell.getBoundingClientRect()
    return box.bottom > top && box.top < window.innerHeight
  })
}

/** Where the receipt sheet and the stale notice stand now. */
function floating(): DOMRect[] {
  return [...document.querySelectorAll('.ff-sheet, .ff-notice')].map((el) => el.getBoundingClientRect())
}

/** Is this rectangle on screen, clear of the pinned bar, and under nothing that floats over the page? */
function clearToRead(box: { top: number; bottom: number; left: number; right: number }): boolean {
  const top = document.querySelector('.ff-bar')?.getBoundingClientRect().bottom ?? 0
  return (
    box.top >= top &&
    box.bottom <= window.innerHeight &&
    floating().every(
      (over) => box.bottom <= over.top || box.top >= over.bottom || box.right <= over.left || box.left >= over.right,
    )
  )
}

/** The gap this screen keeps between two things a finger presses. */
const TARGET_GAP = 12

/** A Pull just above the receipt sheet leaves the button it brings behind the sheet. The page scrolls until that button
 *  is clear of what floats over it, and never so that the button takes the Pull's own spot: a second tap there would sell
 *  the card. Where the only clear spot is under the pinned bar, the page stays. */
function scrollClear(cell: Element | null, pull: DOMRect): void {
  const slot = cell?.querySelector('.ff-step2, .ff-sale-wait')
  const button = slot?.querySelector('button')
  if (!slot || !button) return
  const box = button.getBoundingClientRect()
  const over = floating().filter((float) => float.left < box.right && float.right > box.left)
  const hidden = box.bottom + TARGET_GAP - Math.min(...over.map((float) => float.top))
  if (hidden <= 0) return
  /* Short of the Pull's spot where that is enough, else wholly above it. */
  const short = slot.getBoundingClientRect().top - hidden >= pull.bottom + TARGET_GAP
  const by = short ? hidden : Math.max(hidden, box.bottom + TARGET_GAP - pull.top)
  if (box.top - by < (document.querySelector<HTMLElement>('.ff-bar')?.offsetHeight ?? 0)) return
  window.scrollBy({ top: by, behavior: 'instant' })
}

/** Can he read this copy's words? The cell is taller than its words and can show while they do not. */
function wordsSeen(key: string): boolean {
  return [...document.querySelectorAll(`[data-cell="${key}"] .ff-trouble`)].some((words) =>
    clearToRead(words.getBoundingClientRect()),
  )
}

/** Is this sale's row where he can see it: drawn, and its middle clear to read? */
function rowSeen(key: string): boolean {
  const box = document.querySelector(`[data-sale="${key}"]`)?.getBoundingClientRect()
  if (box === undefined) return false
  const middle = (box.top + box.bottom) / 2
  return clearToRead({ top: middle, bottom: middle, left: box.left, right: box.right })
}

/** A card by its name alone, for the sentence on its own receipt. */
function called(card: Sellable): string {
  return card.name === NO_NAME ? `the card at ${sayPlace(card.place)}` : card.name
}

/** A card in a sentence that is not about the receipt's own card. */
function named(card: Sellable): string {
  return card.name === NO_NAME ? called(card) : `${card.name}, ${sayPlace(card.place)}`
}

/** A failed sale said on a receipt, which stays while he presses on. The sentences name the card, because another
 *  card's sale button may be on screen, and name no button the card may not show. `offer` is read for a changed list.
 *  `resold` is an Undo refused because the card was sold again since: it stands on that card's own receipt or row,
 *  which names the card. */
function sheetWords(why: Why | 'resold', who: string, searching = false, offer: Offer = 'pull'): string {
  if (why === 'resold') return 'This card was sold again, so it was not put back.'
  const first = who.charAt(0).toUpperCase() + who.slice(1)
  const back = 'put that card back where you found it.'
  if (why === 'retired') return `${first} is no longer for sale. Put that card back where you found it.`
  if (why === 'needless') return `${first} is no longer needed for this order. Put that card back where you found it.`
  if (why === 'changed') {
    if (searching) return `${WHAT_HAPPENED.changed} Clear the search to see if ${who} is still needed. If not, ${back}`
    if (offer !== 'pull') return `${WHAT_HAPPENED.changed} Nothing was saved for ${who}.${NEXT_STEP[offer]}`
    return `${WHAT_HAPPENED.changed} If ${who} is still on Cards to Pull, press Pull. If not, ${back}`
  }
  const what = why === 'unconfirmed' ? `The store did not confirm the sale of ${who}.` : `Nothing was saved for ${who}.`
  return `${what} If that card is still listed, mark it sold again.`
}

/** A press with no answer, said on a receipt that is about another card. */
function alsoUnconfirmed(card: Sellable): string {
  return sheetWords('unconfirmed', named(card))
}

/** The receipt for a sale that came to nothing. */
function missedSale(card: Sellable, why: Why, searching = false): Omit<Sale, 'day'> {
  return {
    card,
    said: why === 'unconfirmed' ? UNCONFIRMED_SAID : 'Not sold.',
    canUndo: false,
    note: sheetWords(why, called(card), searching),
    receiptOnly: true,
    missed: { why, searching },
  }
}

/** The receipt for a card that left the store while it was in his hand: he still holds it, so it is named. `state` is
 *  what the store says of it now. No order number, which whatever took it may not have filled. */
function leftHand(card: Sellable, state: string | undefined): Omit<Sale, 'day'> {
  const [said, note]: readonly [string, string] =
    state === 'sold'
      ? ['This card has already been sold.', 'Ask for help if you are still holding it.']
      : state === 'moved'
        ? ['This card has been moved.', 'Ask for help if you are still holding it.']
        : state === 'retired'
          ? ['This card is no longer for sale.', 'Put it back where you found it.']
          : ['This card is no longer in this place.', 'Ask for help if you are still holding it.']
  return {
    card: { ...card, order: null },
    said,
    canUndo: false,
    note,
    receiptOnly: true,
    saysGone: state !== undefined && GONE.has(state),
  }
}

/** The receipt for a card that was in his hand until this Pull: he may still hold it, so it is named. */
function replacedInHand(card: Sellable): Omit<Sale, 'day'> {
  return {
    card: { ...card, order: null },
    said: 'This card is no longer marked as pulled.',
    canUndo: false,
    note: 'Put it back where you found it.',
    receiptOnly: true,
    replaced: true,
  }
}

/** A sale that did not become his, a press that came to nothing or a card that sold and may not be by his press, stays
 *  said under a newer receipt until he closes it or presses that card again. So does a card a Pull took out of his
 *  hand. */
function staysSaid(sale: Sale): boolean {
  return sale.missed !== undefined || sale.said === SOLD_SAID || sale.replaced === true
}

/** `held` with `sale` as its newest receipt. A receipt with no row goes for good under a newer one: it has no row to wait
 *  in. One he has not closed of a sale that did not become his (`staysSaid`) stays, unless the newer receipt speaks of
 *  its card. */
function withReceipt(held: readonly Sale[], sale: Omit<Sale, 'day'>): Sale[] {
  const said = new Set(
    [sale.card, ...(sale.speaksOf?.sold ?? []), ...(sale.speaksOf?.open ?? [])].map((card) => card.key),
  )
  return [
    { ...sale, day: localDay() },
    ...held.filter(
      (standing) =>
        standing.card.key !== sale.card.key &&
        (standing.receiptOnly !== true ||
          (staysSaid(standing) && standing.closed !== true && !said.has(standing.card.key))),
    ),
  ]
}

/** The boxes under a receipt, for what stays said. The cards somebody else sold share one box, so that more of what stays
 *  said fits in the sheet. That box is first: those cards leave no other record, so it is the last to go below the fold. */
function underLines(
  sales: readonly Sale[],
  offerOf: (card: Sellable) => Offer,
): { readonly key: string; readonly words: string }[] {
  const elsewhere = sales.filter((sale) => sale.said === SOLD_SAID && sale.speaksOf === undefined)
  const lines = sales
    .filter((sale) => !elsewhere.includes(sale))
    .map((sale) => ({ key: sale.card.key, words: underWords(sale, offerOf(sale.card)) }))
  const [first, ...more] = elsewhere
  if (first === undefined) return lines
  const words =
    more.length === 0
      ? `Somebody else sold ${named(first.card)}, so it has come off your list.`
      : `Somebody else sold these cards, so they have come off your list: ${elsewhere.map((sale) => named(sale.card)).join('; ')}.`
  return [{ key: first.card.key, words }, ...lines]
}

/** What a receipt that stays said says under a newer one, where each card is named. A card somebody else sold is said by
 *  `underLines`. */
function underWords(sale: Sale, offer: Offer): string {
  if (sale.speaksOf !== undefined) {
    const { sold, open } = sale.speaksOf
    const maybe = sold.map(
      (card) => `Your press may have saved the sale of ${named(card)}, or somebody else sold it.`,
    )
    if (maybe.length > 0) maybe.push('Ask for help if it is wrong.')
    return [...maybe, ...open.map(alsoUnconfirmed)].join(' ')
  }
  if (sale.replaced === true) {
    return `${named(sale.card)} is no longer marked as pulled. Put that card back where you found it.`
  }
  return sale.missed === undefined ? '' : sheetWords(sale.missed.why, named(sale.card), sale.missed.searching, offer)
}

/** His press got no answer, and the card now shows sold. Nothing says whose press sold it: no Undo, which could
 *  reverse another person's sale, and no order number, which that sale may not have filled. One read can settle more
 *  than one press and one receipt stands at a time, so this one names them all: `also` sold too, and `open` got no
 *  answer and are not sold. */
function unprovenSale(card: Sellable, also: readonly Sellable[] = [], open: readonly Sellable[] = []): Omit<Sale, 'day'> {
  return {
    card: { ...card, order: null },
    said: SOLD_SAID,
    canUndo: false,
    note: [
      'Your press may have saved it, or somebody else sold it.',
      ...also.map((other) => `The same is true of ${named(other)}.`),
      'Ask for help if it is wrong.',
      ...open.map(alsoUnconfirmed),
    ].join(' '),
    receiptOnly: true,
    speaksOf: { sold: [...also, card], open },
  }
}

/** More than one press with no answer and none of their cards sold: one receipt names them all. */
function unconfirmedSales(card: Sellable, also: readonly Sellable[]): Omit<Sale, 'day'> {
  return {
    card,
    said: UNCONFIRMED_SAID,
    canUndo: false,
    note: [sheetWords('unconfirmed', called(card)), ...also.map(alsoUnconfirmed)].join(' '),
    receiptOnly: true,
    speaksOf: { sold: [], open: [...also, card] },
    missed: { why: 'unconfirmed', searching: false },
  }
}

/** A receipt for unanswered presses, said again for the cards it still speaks of. Nothing is left when it speaks of
 *  none. */
function respoken(
  sale: Sale,
  { sold, open }: Spoken,
  keepSold: (card: Sellable) => boolean,
  keepOpen: (card: Sellable) => boolean = () => true,
): Sale[] {
  const stillSold = sold.filter(keepSold)
  const stillOpen = open.filter(keepOpen)
  if (stillSold.length === sold.length && stillOpen.length === open.length) return [sale]
  const stands = { day: sale.day, closed: sale.closed === true }
  const lastSold = stillSold.pop()
  if (lastSold !== undefined) return [{ ...unprovenSale(lastSold, stillSold, stillOpen), ...stands }]
  const lastOpen = stillOpen.pop()
  return lastOpen === undefined ? [] : [{ ...unconfirmedSales(lastOpen, stillOpen), ...stands }]
}

/* The two waiting sentences, unseen, in one spot: it is as tall as the taller, so Try Again keeps its place. The
   longer words of a card no order wants get no room here, which every card would pay for: they fit under a smaller gap
   (`.ff-sale-unwanted`). */
const WAIT_ROOM = (
  <>
    <span className="fulfillment-say ff-sale-say ff-ghost ff-ghost-words" data-words={ORDERS_COMING} />
    <span className="fulfillment-say ff-sale-say ff-ghost ff-ghost-words ff-ghost-boxed" data-words={ORDERS_FAILED} />
  </>
)

/* ONE CELL HOLDS EVERY FACE OF THE SALE, AND IT IS AS TALL AS ITS TALLEST FROM THE FIRST PAINT (D313). The unseen room
 * under the live face is drawn by CSS from `data-words`, so it puts no words and no button in the page. THE TWO STEPS
 * NEVER SHARE A SPOT: in the cell, "Pulled." stands where "Pull" was, "Mark it sold" arrives below it, and Try Again
 * below that. Where the button is covered, `scrollClear` moves the page until the button stands wholly above Pull's
 * spot, or a little with the button still below that spot, or not at all where no clear spot is free. In all three the
 * second tap of a double-tap does not land on the sale. */
function SaleCell({
  cellKey,
  face,
  since,
  waits,
  trouble,
  pullLabel,
  under,
  onPull,
  onSell,
  onTryAgain,
  onPutBack,
}: {
  readonly cellKey: string
  readonly face: SaleFace
  /** When the card in hand was pulled, said once that day is over, or null. */
  readonly since: string | null
  /** The words of a sale that waits its turn (`sayQueued`), or null. */
  readonly waits: string | null
  /** The refusal of this copy: the whole cell for `refused`, under Pull before the press, above the sale after it. */
  readonly trouble: string | null
  readonly pullLabel?: string
  /** The order line of a card opened before the orders were read, under the sale. */
  readonly under?: ReactNode
  readonly onPull: () => void
  readonly onSell: () => void
  readonly onTryAgain: () => void
  readonly onPutBack: () => void
}) {
  const said = trouble === null ? null : <p className="fulfillment-say ff-trouble">{trouble}</p>
  return (
    <div className="ff-stack" aria-live="polite" data-cell={cellKey}>
      <div className={face === 'unwanted' ? 'ff-sale-face ff-sale-unwanted' : 'ff-sale-face'}>
        {face === 'refused' ? (
          said
        ) : face === 'pull' ? (
          /* The quiet first step: the solid fill is kept for the sale, which is the press that writes. Words about a sale
             still out when he moved on stand under it, so Pull keeps its place. */
          <>
            <button
              className="ff-step"
              type="button"
              aria-label={pullLabel}
              onClick={(event) => {
                const cell = event.currentTarget.closest('[data-cell]')
                const pull = event.currentTarget.getBoundingClientRect()
                /* Flushed, so the button the Pull brings is drawn before it is measured. */
                flushSync(onPull)
                scrollClear(cell, pull)
              }}
            >
              <Icon name="hand" size={24} />
              Pull
            </button>
            {said}
          </>
        ) : (
          <>
            <p className="fulfillment-pulled ff-pulled">
              <span className="ff-pulled-icon">
                <CheckMark size={22} />
              </span>
              {since ?? 'Pulled.'}
            </p>
            {said}
            {face === 'sell' ? (
              <div className="ff-step2 ff-sale-sold" key="sell">
                <PullConfirm
                  label="Mark it sold"
                  onConfirm={onSell}
                  queued={waits !== null}
                  describedBy={waits === null ? undefined : `ff-queued-sale-${cellKey}`}
                />
                {waits === null ? null : <QueuedNote id={`ff-queued-sale-${cellKey}`}>{waits}</QueuedNote>}
                {under}
              </div>
            ) : face === 'unwanted' ? (
              /* No sale here: a plain sale would take a card out of stock that no buyer is getting. */
              <div className="ff-sale-wait" key="unwanted">
                <div className="ff-stack">
                  <p
                    className={
                      said === null ? 'fulfillment-say ff-sale-say ff-trouble' : 'fulfillment-say ff-sale-say'
                    }
                  >
                    {NOT_NEEDED_WORDS}
                  </p>
                  {WAIT_ROOM}
                </div>
                <button className="ff-quiet" type="button" onClick={onPutBack}>
                  <Icon name="undo" size={22} />
                  Put It Back
                </button>
              </div>
            ) : (
              <div className="ff-sale-wait" key="wait">
                <div className="ff-stack">
                  {/* One red box at a time: under a refusal these words are plain. */}
                  <p
                    className={
                      face === 'failed' && said === null
                        ? 'fulfillment-say ff-sale-say ff-trouble'
                        : 'fulfillment-say ff-sale-say'
                    }
                  >
                    {face === 'failed' ? ORDERS_FAILED : ORDERS_COMING}
                  </p>
                  {WAIT_ROOM}
                </div>
                <button className="ff-quiet" type="button" onClick={onTryAgain}>
                  <Icon name="refresh" size={22} />
                  Try Again
                </button>
              </div>
            )}
          </>
        )}
      </div>
      <div className="ff-sale-face ff-ghost" aria-hidden="true">
        <span className="ff-ghost-pulled" />
        <div className="ff-sale-wait">
          <div className="ff-stack">{WAIT_ROOM}</div>
          <span className="ff-ghost-again" />
        </div>
      </div>
      <span className="fulfillment-say ff-ghost ff-ghost-words ff-ghost-boxed" data-words={RETIRED_WORDS} aria-hidden="true" />
      <span className="fulfillment-say ff-ghost ff-ghost-words ff-ghost-boxed" data-words={NOT_NEEDED_WORDS} aria-hidden="true" />
    </div>
  )
}

/** One row of the list, the same on an order and in a box: the name, the place, a chevron. */
function CardRow({ card, onOpen }: { card: Sellable; onOpen: (card: Sellable) => void }) {
  return (
    <li>
      <button className="fulfillment-row ff-row" type="button" onClick={() => onOpen(card)}>
        <span className="fulfillment-name ff-row-name">{card.name}</span>
        <span className="fulfillment-place ff-row-place">
          <PlaceText label={card.place} />
        </span>
        <Icon name="chevronRight" size={26} className="ff-row-chev" />
      </button>
    </li>
  )
}

/** The last count the orders read gave, kept across a leave and return so a failed read keeps it (R18).
 *  One number for this device's sitting; it names no card and is never stored. */
let lastCount: number | null = null

export function Fulfillment() {
  const [cards, setCards] = useState<Sellable[] | null>(null)
  const [unplaced, setUnplaced] = useState(0)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reads, setReads] = useState(0)
  /** The open orders, raw off `GET /orders` — null until the first read answers. */
  const [orders, setOrders] = useState<OrderRow[] | null>(null)
  /** Real picks: every open order's own demand, resolved to every on-hand copy of each SKU
   *  (`POST /orders/walk-plan`, D212/D93 reaching this screen). Null until the first read
   *  answers, and left null (never an empty plan) while no order is open, so `owed` below
   *  stays `[]` without a `keys_required` refusal for a request this screen never needs to
   *  send. */
  const [plan, setPlan] = useState<WalkPlan | null>(null)
  const [ordersFailed, setOrdersFailed] = useState(false)
  /** The last orders read that answered was a good one. Try Again clears `ordersFailed` before its answer, and never
   *  this: the sale of a card no order is known to want waits for the answer. */
  const [ordersKnown, setOrdersKnown] = useState(false)
  /** What a reload found: the undo list. */
  const [restored] = useState(readSitting)
  /** What a return found: the card in hand, which a closed tab keeps too. */
  const [onReturn] = useState(readHand)
  const [allOwed, setAllOwed] = useState(onReturn?.all ?? false)

  const { query, setQuery, results, loading, failure } = useSearch({ initialQuery: onReturn?.query })

  const [chosenKey, setChosenKey] = useState<string | null>(onReturn?.chosen ?? null)
  /** The card in hand, one for every tab. A copy whose sale is out or waiting keeps its pulled face too (`selling`). */
  const [hand, setHand] = useState(onReturn)
  const pulledKey = hand?.card.key ?? null
  /** The pulled card this tab puts back by browsing away: only one it pulled itself, which a reload keeps. A card
   *  another tab pulled, or one found in hand by a tab opened later, is shown here and browsing leaves it in hand. */
  const mine = useRef(restored.pulled !== null && restored.pulled === onReturn?.card.key ? restored.pulled : null)
  /* The hand as last drawn, for the code that runs after its render. */
  const handNow = useRef(hand)
  useLayoutEffect(() => {
    handNow.current = hand
  }, [hand])
  /** He is done with the card at `key`: it leaves the hand on every tab. */
  const release = useCallback((key: string) => {
    forgetHand(key)
    if (mine.current === key) mine.current = null
    setHand((held) => (held?.card.key === key ? null : held))
  }, [])
  /** The copy a return brings into view once (below). A card he opens or a search he types ends that: the screen
   *  never takes him off what he chose himself. */
  const toHand = useRef(onReturn !== null && onReturn.chosen === null ? onReturn.card.key : null)
  const search = useCallback(
    (next: string) => {
      toHand.current = null
      setQuery(next)
    },
    [setQuery],
  )
  /** Cards another tab let go, until the next read says whether they left the store. */
  const letGo = useRef<Sellable[]>([])
  /** The card view opened before the orders were read: its order line stands under the sale for that visit, so
   *  nothing above moves when the orders arrive. */
  const [lateKey, setLateKey] = useState<string | null>(onReturn?.chosen ?? null)
  /** The card in hand stands in another slot now: what this screen keeps by its old slot moves with it. */
  const rekey = useCallback((from: string, to: string) => {
    const moved = (key: string | null) => (key === from ? to : key)
    mine.current = moved(mine.current)
    toHand.current = moved(toHand.current)
    setChosenKey(moved)
    setLateKey(moved)
  }, [])
  /** A read found the card in hand in another slot (a delete ahead of it, D10): the hand follows it. */
  const follow = useCallback(
    (held: Hand, to: Sellable) => {
      const { key, box, index, place, where, capture_id } = to
      const next: Hand = {
        ...held,
        card: { ...held.card, key, box, index, place, where, capture_id },
        chosen: held.chosen === held.card.key ? key : held.chosen,
      }
      rememberHand(next)
      handNow.current = next
      setHand(next)
      rekey(held.card.key, key)
    },
    [rekey],
  )
  /** A request in flight. Guards instead of disabling — his controls never grey out. */
  const [busyKey, setBusyKey] = useState<string | null>(null)
  /** The sales the write line holds (`saleLine`), as this screen draws them. */
  const [selling, setSelling] = useState(() => saleLine)
  useLayoutEffect(() => {
    const read = () => setSelling(saleLine)
    saleWatchers.add(read)
    read()
    return () => void saleWatchers.delete(read)
  }, [])
  /** THE SCREEN'S WRITE LINE (D329). A sale and an undo both go through it, so a press made while a write is out waits
   *  behind that write and says so at once. `what` is the write, in the words of `sayQueued`. */
  const inLine = useCallback(
    (what: 'sale' | 'undo', run: () => Promise<void>): LineJob =>
      queueWrite(
        () => {
          /* The sales still waiting now wait for this write. */
          changeSales((held) =>
            held.forEach((sale, key) => {
              if (sale.ahead !== null) held.set(key, { ...sale, ahead: what })
            }),
          )
          return run()
        },
        { screen: LINE, what },
      ),
    [],
  )
  /** The Undo press waiting for the write ahead of it, held so a second press queues nothing. */
  const undoWaiting = useRef<LineJob | null>(null)
  /** The card whose undo is out now, so a second press on it sends nothing. */
  const undoOut = useRef<string | null>(null)
  /** The card whose Undo is waiting, and the write it waits for. It keys on the card, not the control: a receipt that
   *  moves from the sheet to Pulled today while its undo waits keeps the state. */
  const [queued, setQueued] = useState<{ readonly key: string; readonly ahead: string } | null>(null)
  /** The last failed sale, until it moves to the receipt (below). */
  const [trouble, setTrouble] = useState<Said | null>(null)
  /** The copies refused for good: an order canceled or a line stood down after the list was read, or a card the owner
   *  retired. After the re-read a box or a search may still hold such a copy, and without this a second press would
   *  sell it plain, as though nothing had changed. Cleared when another card opens. */
  const [refused, setRefused] = useState<ReadonlyMap<string, Refused>>(() => new Map())
  /* A sale that still waited when the page went was never sent, so it is said. One the line or `unheard` still holds is
     said by them. */
  const [unsent] = useState(() => {
    const held = [...saleLine.keys(), ...unheardCards(false).map((card) => card.key)]
    return restored.waiting.filter((card) => !held.includes(card.key)).reverse()
  })
  /* THE ONE LIST (finding #1): the newest open receipt is the sheet's, and every
     other sale is a "Pulled today" row below, a receipt for no sale of his excepted — no second, parallel
     `done` array that the sheet's Undo never reached. */
  const [sales, setSales] = useState<Sale[]>(() => {
    /* An earlier press of the card may still have no answer, and then the words cannot say nothing was saved. */
    const said = unsent.map((card) => {
      const unanswered = restored.out.some((press) => press.key === card.key)
      return { ...missedSale(card, unanswered ? 'unconfirmed' : 'unsaved'), day: localDay() }
    })
    return [...said, ...restored.sales.filter((sale) => !unsent.some((card) => card.key === sale.card.key))]
  })
  const thisDay = useLocalDay()
  /** Every press that got no answer, lost to the network or cut by a reload, oldest first. A sale still out is not one,
   *  nor one whose answer is held for this screen: that answer comes to this screen. */
  const lost = useRef<readonly Lost[]>([
    ...restored.over.map((card): Lost => ({ card, watch: 'over' })),
    ...restored.out
      .filter((card) => card.key !== sentSale()?.key && !unheardCards(true).some((held) => held.key === card.key))
      /* The receipt of a sale that was never sent has said this press too. */
      .map((card): Lost => ({ card, watch: unsent.some((held) => held.key === card.key) ? 'said' : 'unsaid' })),
  ])
  /** Copies sold here, so search results fetched before the sale drop them too. */
  const [soldHere, setSoldHere] = useState<string[]>([])
  const [photoMissing, setPhotoMissing] = useState<string | null>(null)
  const [photoReady, setPhotoReady] = useState<string | null>(null)
  const [zoom, setZoom] = useState(false)
  /** The keyboard reference for this screen alone (UX-101: the app shell's own `?` sheet
   *  cannot open here — D5, no shell — and the dead `/` row it once listed for this group is
   *  removed at the source, `App.tsx`'s own `SHORTCUTS` table). */
  const [showKeys, setShowKeys] = useState(false)
  const [openBoxes, setOpenBoxes] = useState<number[]>([])
  /** Search groups whose "more copies" disclosure he has opened, by group key. */
  const [openMore, setOpenMore] = useState<string[]>(onReturn?.more ?? [])
  /** The photo he tapped, so focus comes back to it when the big photo closes. */
  const photoBtn = useRef<HTMLButtonElement | null>(null)
  /* His card's picture is as wide as the page lets it be, so the file it asks for is read off it. */
  const [photoBox, setPhotoBox] = useState<HTMLButtonElement | null>(null)
  const photoWidth = usePhotoWidth(photoBox)
  const holdPhotoBtn = useCallback((node: HTMLButtonElement | null) => {
    photoBtn.current = node
    setPhotoBox(node)
  }, [])
  /** The zoomed photo itself — on the kit's own layer stack (`kit/overlay.tsx`), so it and the
   *  "?" sheet's `Modal` share one Escape and one z-order even though neither is portalled from
   *  the other's own call. */
  const zoomOverlay = useRef<HTMLButtonElement>(null)

  const remember = useCallback((sale: Omit<Sale, 'day'>) => setSales((held) => withReceipt(held, sale)), [])

  /** The card view open now, read when a write answers: the press may be older than the view. */
  const openKey = useRef(chosenKey)
  useLayoutEffect(() => {
    openKey.current = chosenKey
  }, [chosenKey])

  /* A card that sold leaves the list and whatever holds it. Another card he has since opened or pulled stays. */
  const drop = useCallback((card: Sellable) => {
    setCards((prev) => (prev === null ? prev : prev.filter((row) => row.key !== card.key)))
    setSoldHere((held) => (held.includes(card.key) ? held : [...held, card.key]))
    setChosenKey((held) => (held === card.key ? null : held))
    release(card.key)
    if (openKey.current === card.key) setZoom(false)
  }, [release])

  const reread = useCallback(() => setReads((n) => n + 1), [])
  /* Another tab pulled, sold or put back. This one draws the same hand, and reads again a card that left it. */
  useEffect(
    () =>
      watchHand(() => {
        const next = readHand()
        const held = handNow.current
        handNow.current = next
        setHand(next)
        if (held === null) return
        if (next !== null && sameCard(held, next)) {
          if (next.card.key !== held.card.key) rekey(held.card.key, next.card.key)
          return
        }
        if (mine.current === held.card.key) mine.current = null
        letGo.current.push(held.card)
        reread()
      }),
    [reread, rekey],
  )
  /* EVERY WRITE'S RE-READ (`afterWrite`, D73): a sale or an undo re-reads the cards and the orders whatever it came to,
   * a refusal and a 5xx included, because a write that got no answer may still have committed. The counter bump is
   * the whole re-read: both reads below depend on `reads`. */
  useRereadOnWrite(async () => reread())

  /* THIS IS THE FULFILLER'S WHOLE-STORE BROWSE (D5/D6) — every sellable card across every
   * box, for when he has no order in hand to walk instead. It is store-wide by design and
   * cannot be scoped to "the boxes an order names": there may be no order at all. D192/item 2
   * gave `#/inventory`, `#/` and the order-resolution paths their own lean, box-scoped or
   * top-K reads, but no cheap replacement exists yet for "every sellable card, lean shape" —
   * building one under this item's own budget would be the band-aid CLAUDE.md's "fix the
   * cause" rule refuses. Order resolution itself never touched `getInventory()` here: `POST
   * /orders/walk-plan` already resolves every open order's demand to real copies carrying
   * their own place and capture id (`owedFrom`, above), so this is the ONE call site left on
   * the full walk. DEBT27 is the named debt: the measured cost, why this cannot be
   * box-scoped, and the candidate primitive. */
  /* A READ OLDER THAN A SALE'S ANSWER IS NEVER LAID OVER IT. It can land after the answer and before the draw that ends
   * it (`livePage`), with the sold card still on hand in it, and would take the newest receipt and its Undo away. The
   * cards are read again instead, since a press that sent nothing also counts as answered and may start no read. */
  useEffect(() => {
    let livePage = true
    const answered = writesAnswered(LINE)
    getInventory()
      .then((inventory) => {
        if (!livePage) return
        if (writesAnswered(LINE) !== answered) {
          reread()
          return
        }
        const offered = Object.entries(inventory.cards).filter(
          ([, card]) => forSale(card) && !pooled(card),
        )
        const placed: Sellable[] = []
        for (const [key, card] of offered) {
          const row = sellable(key, card)
          if (row !== null) placed.push(row)
        }
        setCards(inWalkOrder(placed))
        /* A card sold here and read on hand again was taken back elsewhere: search and Cards to Pull show it again, and
           its row and every word that it has sold go. */
        const onHand = (key: string): boolean => {
          const row = inventory.cards[key]
          return row !== undefined && forSale(row)
        }
        setSoldHere((held) => held.filter((key) => !onHand(key)))
        setSales((held) =>
          held.flatMap((standing) => {
            if (standing.speaksOf !== undefined) {
              return respoken(standing, standing.speaksOf, (card) => !onHand(card.key))
            }
            /* A row, an "Already sold." receipt and the words on a card that left his hand say it has gone. Any other
               receipt is true of a card on hand. */
            const saysSold = standing.receiptOnly !== true || standing.said === SOLD_SAID || standing.saysGone === true
            return saysSold && onHand(standing.card.key) ? [] : [standing]
          }),
        )
        /* The sales with no answer: a card that now shows sold has left, by his press or another's. A read that shows it
           on hand ends the watch. After a reload one more read is allowed, as the request it cut may still be running. */
        const sold: Sellable[] = []
        /* The presses this read does not find sold, and whether any of them is still to be said. */
        const open: Sellable[] = []
        let unsaid = false
        const kept: Lost[] = []
        for (const press of lost.current) {
          const { card, watch } = press
          /* A card being sent again, or waiting in the line to be, is left to that press's answer. */
          if (watch === 'over' || saleLine.has(card.key)) {
            kept.push(press)
            continue
          }
          const row = inventory.cards[card.key]
          if (row?.state === 'sold' && (card.cid === null || row.cid === card.cid)) {
            sold.push(card)
            continue
          }
          open.push(card)
          if (watch === 'unsaid') unsaid = true
          kept.push({ card, watch: watch === 'unsaid' ? 'said' : 'over' })
        }
        lost.current = kept
        const last = sold.pop()
        if (last !== undefined) {
          const gone = [...sold, last]
          setTrouble((held) => (gone.some((card) => card.key === held?.card.key) ? null : held))
          gone.forEach(drop)
          /* This receipt replaces the standing one, so it says the open presses again. */
          remember(unprovenSale(last, sold, open))
        } else if (unsaid) {
          /* One press is said on its copy. More than one take a receipt, since the words stand on one copy at a time. */
          const newest = open.pop()
          if (newest !== undefined && open.length === 0) setTrouble({ card: newest, why: 'unconfirmed' })
          else if (newest !== undefined) remember(unconfirmedSales(newest, open))
        }
        /* THE CARD IN HAND IS READ AGAIN, found by its own name (D172): in another slot and still for sale, the hand
           follows it. Sold or retired elsewhere, or gone from the store, it leaves the hand, and that is said while the
           hand is still stored: a tab that sold it has emptied it. A sale still out, or one this read leaves
           unanswered, is left to its own words. */
        const held = readHand()
        if (held !== null && !saleLine.has(held.card.key) && !open.some((card) => card.key === held.card.key)) {
          const { card, cid } = held
          const own = cid === null ? undefined : Object.entries(inventory.cards).find(([, row]) => row.cid === cid)
          const at = own?.[0] ?? card.key
          const now = placed.find((row) => row.key === at && (cid === null || row.cid === cid))
          if (now !== undefined) {
            if (now.key !== card.key) follow(held, now)
          } else {
            const state = (cid === null ? inventory.cards[card.key] : own?.[1])?.state
            release(card.key)
            setChosenKey((shown) => (shown === card.key ? null : shown))
            if (openKey.current === card.key) setZoom(false)
            if (state !== undefined && GONE.has(state)) drop({ ...card, key: at })
            setTrouble((said) => (said?.card.key === card.key ? null : said))
            remember(leftHand({ ...card, key: at }, state))
          }
        }
        /* A card another tab let go: sold there, it leaves the lists here too. */
        for (const card of letGo.current.splice(0)) {
          const row = inventory.cards[card.key]
          if (row === undefined || !forSale(row)) drop(card)
        }
        setUnplaced(offered.length - placed.length)
        setLoadFailed(false)
      })
      .catch(() => {
        if (!livePage) return
        setLoadFailed(true)
        setFailures((n) => n + 1)
      })
    return () => {
      livePage = false
    }
  }, [reads, reread, remember, drop, release, follow])

  /* The orders, read beside the cards and from the same trigger, so a sale re-reads both.
   * TWO CALLS, ONE EFFECT: `GET /orders` answers no picks at all any more (2026-09-16, its own
   * doc comment) — 52% of its wall time was decorating a `place` for every candidate copy of
   * every unfulfilled order, most of them for a buyer nobody had opened. `POST
   * /orders/walk-plan` is the second tier that resolves real picks for exactly the keys named,
   * over EVERY on-hand copy of each SKU rather than one preselected pick each (D212/D93,
   * widened 2026-09-19) — the same primitive `#/orders`' own walk already reads
   * (`OrdersWalkPane.tsx`). Skipped with no open order, since the route refuses an empty
   * `keys` list by name (`keys_required`) rather than answering an empty plan. */
  useEffect(() => {
    let livePage = true
    /* A sale or an Undo answered while either call was out may have changed the plan (`noteOwed`): an older plan is not
     * laid over it. */
    const answered = writesAnswered(LINE)
    const overtaken = () => {
      if (writesAnswered(LINE) === answered) return false
      reread()
      return true
    }
    void (async () => {
      try {
        const payload = await getOrders()
        if (!livePage || overtaken()) return
        const openKeys = payload.orders.filter((order) => order.open).map((order) => order.key)
        const freshPlan = openKeys.length === 0 ? null : await walkPlan(openKeys)
        if (!livePage || overtaken()) return
        /* One commit: `orders` alone, with no plan yet, drew a "waiting, but 0 copies are not in
           the boxes" sentence for one frame and then the figure tile (the load shake). */
        setOrders(payload.orders)
        setPlan(freshPlan)
        setOrdersFailed(false)
        setOrdersKnown(true)
      } catch {
        if (!livePage) return
        setOrdersFailed(true)
        setOrdersKnown(false)
        setFailures((n) => n + 1)
      }
    })()
    return () => {
      livePage = false
    }
  }, [reads, reread])

  useEffect(() => {
    if (!zoom) return
    /* THE BUTTON IS CAPTURED HERE, NOT READ IN THE CLEANUP. By the time the cleanup runs the
       ref may point at a different card's photograph — the sale advances the walk while the
       zoom is open — and focus would land on whatever is in that slot now. This is the node
       he tapped. */
    const opener = photoBtn.current
    return () => {
      /* The page is hidden under the big photo, which drops focus; hand it back to the photo
         he tapped. Null once the card has left the screen, and then there is nothing to do. */
      opener?.focus({ preventScroll: true })
    }
  }, [zoom])

  /* ON THE KIT'S OWN LAYER STACK (`kit/overlay.tsx`), the same one the "?" sheet's `Modal`
   * joins — so whichever of the two opened last is the one Escape closes and the one painted
   * on top, and Escape pressed again then reaches the other. `trap: false`: the zoomed photo's
   * only control is itself (closing it, on click or Escape), so nothing needs to cycle by Tab. */
  useOverlayLayer(zoomOverlay, { active: zoom, onEscape: () => setZoom(false), trap: false })

  /* THE ONE BINDING THIS SCREEN ANSWERS TO ON ITS OWN, no shell to carry it (D5). `?` opens and
   * closes the small reference below. A screen key (`useScreenKeys`); the zoomed photo and the
   * reference are this screen's own layers, so `?` is heard under them. */
  useScreenKeys(
    (event) => {
      if (event.key === '?') setShowKeys((held) => !held)
    },
    { ownLayer: '.ff-zoom, .ff-keys' },
  )

  const soldSet = useMemo(() => new Set(soldHere), [soldHere])

  /** Every open order, by key — `pipeline/walkplan.py:demand`'s own lookup, restated for the
   *  order's `source` (`OrderRef.source`, which a `WalkPlanRef` does not carry). */
  const ordersByKey = useMemo(() => new Map((orders ?? []).map((order) => [order.key, order])), [orders])
  const openOrderKeys = useMemo(
    () => (orders ?? []).filter((order) => order.open).map((order) => order.key),
    [orders],
  )

  /** The open orders' own demand, one card per SKU still owed — never a preselected copy
   *  (`owedFrom`'s own comment). `stillOwed` takes this session's own sales out before he sees
   *  them again, the same optimism `found` below already gives search results. Sorted by the
   *  PLACE of each card's own first copy — box, then section, then card — so the list follows
   *  the walk rather than `pipeline/walkplan.py:plan`'s own order (count descending, then SKU,
   *  never a position at all: `Take` carries no address). The solver is untouched; this is a
   *  client-side sort over its answer, for a screen with no drawer-by-drawer stop concept of
   *  its own. */
  const owed = useMemo(() => {
    if (plan === null) return []
    const items: Owed[] = []
    for (const item of owedFrom(plan)) {
      const here = stillOwed(item, soldSet)
      if (here !== null) items.push(here)
    }
    return [...items].sort((a, b) => byWalk(a.copies[0]?.place, b.copies[0]?.place))
  }, [plan, soldSet])

  /** How many copies to pick, across every card still owed — the "Today" figure. */
  const totalWanted = useMemo(() => owed.reduce((sum, item) => sum + item.wanted, 0), [owed])
  useEffect(() => {
    if (orders !== null && !ordersFailed) lastCount = openOrderKeys.length === 0 || owed.length === 0 ? 0 : totalWanted
  }, [orders, ordersFailed, openOrderKeys, owed, totalWanted])
  /** How many copies the open orders want that the store cannot place at all —
   *  `plan.shortfall`'s own count, the reason the empty state may never claim "nothing waits"
   *  while an order is open and unfillable (the owner's own review finding, UX-001). */
  const shortfallCount = useMemo(
    () => (plan?.shortfall ?? []).reduce((sum, short) => sum + short.short, 0),
    [plan],
  )

  /** Every copy an owed card names, keyed by copy (`claimsOf`), so a card reached through a box or
   *  a search is ALSO sold through the order that is waiting for it (`claim`, below). Each sale's and
   *  undo's answer sets that order's `owed` on the newest screen's plan (`noteOwed`), so a second press before
   *  the new plan arrives names the next order. */
  const orderByKey = useMemo(() => claimsOf(owed, ordersByKey), [owed, ordersByKey])

  /** Does an open order still want a copy of this SKU? */
  const wanted = useCallback(
    (sku: string) => owed.some((item) => item.sku === sku && item.refs.some((ref) => ref.owed !== 0)),
    [owed],
  )
  /** The card in hand was pulled for an order, and no open order wants it now: canceled, or filled by another copy. */
  const unneeded = ordersKnown && hand !== null && hand.card.order !== null && !wanted(hand.card.order.sku)

  /* A card pulled before the orders were read learns its order once they are, so that the order's end is said too. */
  useEffect(() => {
    const held = readHand()
    if (held === null || held.card.order !== null) return
    const claimed = orderByKey.get(held.card.key)
    if (claimed === undefined || claimed.order === null || !wanted(claimed.order.sku)) return
    if (held.cid !== null && claimed.cid !== null && held.cid !== claimed.cid) return
    const next: Hand = { ...held, card: nameless({ ...held.card, order: claimed.order }) }
    rememberHand(next)
    setHand(next)
  }, [orderByKey, wanted, pulledKey])

  /* The plan and the orders as they are now, for a sale that waited: its press is older than both. */
  const planNow = useRef(plan)
  const ordersNow = useRef(ordersByKey)
  useLayoutEffect(() => {
    planNow.current = plan
    ordersNow.current = ordersByKey
  }, [plan, ordersByKey])

  /** The order's own copy of a card wherever one exists, so a card reached through a box or a
   *  search is still sold through the order that is waiting for it. */
  const claim = useCallback(
    (card: Sellable): Sellable => orderByKey.get(card.key) ?? card,
    [orderByKey],
  )

  const chosen = useMemo(() => {
    if (chosenKey === null) return null
    /* A card refused for good stays as it was pressed, though the next reads may not carry it. */
    return (
      refused.get(chosenKey)?.card ?? orderByKey.get(chosenKey) ?? cards?.find((card) => card.key === chosenKey) ?? null
    )
  }, [chosenKey, refused, orderByKey, cards])
  /* BY NAME WHERE THE ROW HAS ONE (D172) — the inventory and search paths do, an order
     pick does not; see `Sellable.cid`. He is looking at a photograph to decide whether the
     card in his hand is the card on the screen, so it had better be this card's. */
  const chosenPhoto = useKeptPhoto(
    chosen === null ? null : previewUrl(chosen.box, chosen.index, chosen),
    chosen === null || photoWidth === null ? null : previewUrl(chosen.box, chosen.index, chosen, null, photoWidth),
    () => setPhotoMissing(chosen?.key ?? null),
  )
  const boxes = useMemo(() => (cards === null ? [] : byBox(cards)), [cards])

  const found = useMemo(() => {
    if (results === null) return null
    const groups: SearchGroup[] = []
    let pooledAway = false
    for (const group of results.groups) {
      if (group.copies.some((copy) => pooledCopy(copy) && !GONE.has(copy.state))) {
        pooledAway = true
      }
      const here = stillHere(group, soldSet)
      if (here !== null) groups.push(here)
    }
    return { total: results.groups.length, groups, pooledAway }
  }, [results, soldSet])

  const openCard = useCallback(
    (card: Sellable) => {
      toHand.current = null
      setChosenKey(card.key)
      /* Another card opened puts back the one this tab pulled. The card in hand opens as pulled. */
      if (mine.current !== null && mine.current !== card.key) release(mine.current)
      setRefused(new Map())
      setPhotoReady(null)
      setLateKey(orders === null ? card.key : null)
    },
    [orders, release],
  )

  /** Pull: this copy is the card in hand now, on every tab. */
  const take = useCallback(
    (card: Sellable) => {
      const next: Hand = {
        card: nameless(card),
        cid: cards?.find((row) => row.key === card.key)?.cid ?? card.cid,
        at: Date.now(),
        chosen: chosenKey,
        query,
        more: openMore,
        all: allOwed,
      }
      /* A card this tab did not pull leaves the hand with this Pull, so it is named. One whose sale is out is being
         sold, and is in no hand. */
      const before = readHand()
      if (
        before !== null &&
        before.card.key !== mine.current &&
        !sameCard(before, next) &&
        !saleLine.has(before.card.key)
      ) {
        remember(replacedInHand(before.card))
      }
      /* Pulled again, it is in the hand: words that it is not are over. */
      setSales((held) => held.filter((sale) => sale.replaced !== true || sale.card.key !== card.key))
      mine.current = card.key
      rememberHand(next)
      setHand(next)
    },
    [cards, chosenKey, query, openMore, allOwed, remember],
  )

  /* What drew the card in hand is kept with it, for the way back. */
  useEffect(() => {
    const held = readHand()
    if (held === null || held.card.key !== mine.current) return
    rememberHand({ ...held, chosen: chosenKey, query, more: openMore, all: allOwed })
  }, [chosenKey, query, openMore, allOwed])

  /** A sale's or an undo's answer sets what that order still owes on the plan held, until the next read lands. */
  const noteOwed = useCallback((answer: PullResult) => {
    const noted = (held: WalkPlan | null) =>
      held === null ? held : withOwed(held, answer.sku, answer.order_key, answer.owed ?? answer.outstanding)
    /* At once, for a waiting sale that goes out before the next draw. */
    planNow.current = noted(planNow.current)
    setPlan(noted)
  }, [])

  /* A new try at a card leaves its last one nothing to say. What a receipt says of other cards stays. */
  const forgetLastTry = useCallback((card: Sellable) => {
    const another = (spoken: Sellable) => spoken.key !== card.key
    setSales((held) =>
      held.flatMap((standing) => {
        if (standing.speaksOf !== undefined) return respoken(standing, standing.speaksOf, another, another)
        return standing.receiptOnly === true && !another(standing.card) ? [] : [standing]
      }),
    )
  }, [])

  const runSell = useCallback(
    async (card: Sellable) => {
      setBusyKey(card.key)
      /* A press of his on this very card got no answer, so an "already sold" now may be that press. */
      const again = lost.current.some((press) => press.card.key === card.key && press.card.cid === card.cid)
      /* Stored before the request leaves: a reload from here on still finds it. */
      changeSales((held) => held.set(card.key, { card, ahead: null, sent: true }))
      keepSitting({
        ...readSitting(),
        out: unsettled(lost.current, card),
        over: settledOver(lost.current, card),
        waiting: waitingSales(),
      })
      try {
        const answer = await afterWrite(async () => {
          if (card.order === null) {
            const sold = await markSold(cardAim(card))
            return { pulled: null, reversible: canTakeBack(sold), stateAt: sold.card?.state_at }
          }
          const pulled = await pullCopy(card.order, [cardAim(card)])
          return { pulled, reversible: pulled.sales.every(canTakeBack), stateAt: pulled.sales[0]?.card?.state_at }
        })
          .then((saved): SaleAnswer => ({ saved: true, ...saved }))
          .catch((error: unknown): SaleAnswer => ({ saved: false, error }))
        /* Noted as the answer lands, screen open or not: a sale that waits behind this one is aimed from that plan. */
        if (answer.saved && answer.pulled !== null) saleDesk.note(answer.pulled)
        /* A card sold or retired is in no hand, whether or not a screen is open to hear it. */
        const gone = [ALREADY_SOLD, ALREADY_PULLED, CARD_RETIRED]
        if (answer.saved || gone.includes(refusalCode(answer.error))) forgetHand(card.key)
        saySale({ card, answer, again })
      } finally {
        setBusyKey(null)
      }
    },
    [],
  )

  /** What a sale came to, said on this screen, which may not be the one that sent it. */
  const takeAnswer = useCallback(
    (card: Sellable, answer: SaleAnswer, again: boolean) => {
      const others = () => lost.current.filter((press) => press.card.key !== card.key)
      if (answer.saved) {
        const { reversible, stateAt } = answer
        lost.current = others()
        drop(card)
        remember({
          card: { ...card, stateAt },
          said: 'Marked sold.',
          canUndo: reversible,
          note: reversible
            ? null
            : 'You cannot take this one back here. Ask for help if it is wrong.',
        })
        return
      }
      const err = answer.error
      const code = refusalCode(err)
      /* With no answer (the reload itself can cut the request) the press is kept, and the read this failure starts
         looks for the card. "Already sold" and "retired" settle an earlier lost press of this card. Any other refusal
         answers this press alone, so the earlier one stays, also on a screen opened while this one was out. */
      if (gotNoAnswer(err)) lost.current = [...others(), { card, watch: 'said' }]
      else if (code === ALREADY_SOLD || code === ALREADY_PULLED || code === CARD_RETIRED) lost.current = others()
      else if (again && others().length === lost.current.length) lost.current = [...lost.current, { card, watch: 'said' }]
      if (code === ALREADY_SOLD || code === ALREADY_PULLED) {
        drop(card)
        remember(
          again
            ? unprovenSale(card)
            : {
                card,
                said: SOLD_SAID,
                canUndo: false,
                note: 'Somebody else sold this card, so it has come off your list.',
                receiptOnly: true,
              },
        )
        return
      }
      if (NO_LONGER_NEEDED.has(code) || code === CARD_RETIRED) {
        const why: Why = code === CARD_RETIRED ? 'retired' : 'needless'
        const words = failureWords(why, 'refused', false)
        /* The copy stays where it stands on Cards to Pull, its words on it. */
        const listed = withHeld(owed, refused).find((item) => item.copies.some((copy) => copy.key === card.key)) ?? null
        setRefused((held) => new Map(held).set(card.key, { words, card, listed }))
        setTrouble({ card, why })
        release(card.key)
        return
      }
      if (PULL_STALE.has(code)) {
        setTrouble({ card, why: 'changed' })
        /* Back to Pull: what asked for this copy may have changed, so no sale is left under his finger. */
        release(card.key)
        return
      }
      /* A 5xx or a lost connection may still have committed the sale, so it does not say nothing was saved: the
       * re-read `afterWrite` started shows where the card stands. A 4xx refusal wrote nothing, so it still says so. */
      setTrouble({ card, why: gotNoAnswer(err) ? 'unconfirmed' : 'unsaved' })
    },
    [drop, release, remember, owed, refused],
  )

  /** What an undo came to, said on this screen, which may not be the one that sent it. */
  const takeUndo = useCallback(({ card, fromKey, answer }: Undone) => {
    if (answer.saved) {
      setCards((prev) =>
        prev === null ? prev : inWalkOrder([...prev.filter((row) => row.key !== card.key), card]),
      )
      setSoldHere((held) => held.filter((key) => key !== card.key))
      setSales((held) => {
        const rest = held.filter((standing) => standing.card.key !== card.key)
        /* `U` never takes back a sale without the screen saying which. The open receipt names one sale; a `U` that
           took back any other puts up a receipt for it. */
        if (!fromKey || held.find((standing) => standing.closed !== true)?.card.key === card.key) return rest
        return [
          { card, said: 'Sale undone. This card is back on your list.', canUndo: false, note: null, receiptOnly: true, day: localDay() },
          ...rest.map((standing) => (staysSaid(standing) ? standing : { ...standing, closed: true })),
        ]
      })
      return
    }
    const err = answer.error
    /* A final "no" answers the same way every time, so the Undo goes. */
    const dead = isFinalUndoRefusal(describeFailure(err))
    const note = refusalCode(err) === SALE_CHANGED
      ? sheetWords('resold', called(card))
      : dead
      ? 'This card stays sold. Ask for help to put it back.'
      : gotNoAnswer(err)
        ? 'The store did not confirm the undo. If the card still shows sold, press Undo again.'
        : 'The card did not come back. Press Undo again.'
    /* The words must be where he is. A card view and a search draw no "Pulled today" row, so this sale's receipt
       takes the sheet, over any other. `U` with every receipt closed opens it on the list too. */
    /* A row he cannot see is no place for the words either. */
    const seen = rowSeen(card.key)
    setSales((held) => {
      const open = held.find((standing) => standing.closed !== true)
      const raise = (fromKey && open === undefined) || (!seen && open?.card.key !== card.key)
      const next = held.map((standing) => {
        const mine = standing.card.key === card.key
        if (mine) return { ...standing, closed: raise ? false : standing.closed, canUndo: dead ? false : standing.canUndo, note }
        /* A sale that did not become his stays said, under the receipt raised. */
        return raise && !staysSaid(standing) ? { ...standing, closed: true } : standing
      })
      if (!raise) return next
      return [...next.filter((standing) => !staysSaid(standing)), ...next.filter(staysSaid)]
    })
  }, [])

  /* This screen takes the line's sales from here on, with what it drew last. */
  useLayoutEffect(() => {
    saleDesk = {
      aim: (pressed, waited, undosSeen) => {
        if (waited && pressed.order !== null) {
          /* A screen opened while the sale waited may not have read the orders. */
          if (ordersNow.current.size === 0) return claimAfresh(pressed)
          const items = planNow.current === null ? [] : owedFrom(planNow.current)
          return claimsOf(items, ordersNow.current).get(pressed.key) ?? pressed
        }
        return undosAnswered === undosSeen ? pressed : claimAfresh(pressed)
      },
      send: runSell,
      note: noteOwed,
      unread: () => setOrdersKnown(false),
      hearUndo: takeUndo,
      hear: ({ card, answer, again }) => {
        if (answer !== null) {
          takeAnswer(card, answer, again)
          return
        }
        /* An earlier press of this card may still have no answer. Then the words cannot say nothing was saved, and a
           read looks for the card, which the reads left alone while it was in the line. */
        const unanswered = lost.current.some((press) => press.card.key === card.key && press.watch !== 'over')
        setTrouble({ card, why: unanswered ? 'unconfirmed' : 'unsaved' })
        if (unanswered) reread()
      },
    }
  })

  /* Words that stand on a card are lost with the screen, so a leave or a reload stores them as their receipt. A card
     whose press a read still has to settle is left to that read, which says it. */
  const keepWords = useRef<() => void>(() => undefined)
  useLayoutEffect(() => {
    keepWords.current = () => {
      if (trouble === null) return
      const press = lost.current.find((one) => one.card.key === trouble.card.key)
      if (press !== undefined && press.watch !== 'over') return
      const held = readSitting()
      keepSitting({ ...held, sales: withReceipt(held.sales, missedSale(trouble.card, trouble.why)) })
    }
  })

  /* `up` turns true a draw after the mount, so a mount that is taken down and put up again at once says nothing twice. */
  const [up, setUp] = useState(false)
  useLayoutEffect(() => {
    screenOpen = true
    setUp(true)
    const onPageHide = () => keepWords.current()
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      keepWords.current()
      screenOpen = false
    }
  }, [])

  /** A sale pressed while a write is out waits behind it (D329). A second press on a card whose sale is out or waiting
   *  sends nothing. A sale that waited is aimed again at its turn: the write ahead of it may have filled its order, and
   *  an undo may have opened one. A sale with no order that waited behind an undo sends nothing when the orders cannot be
   *  read. */
  const doSell = useCallback(
    (pressed: Sellable) => {
      const { key } = pressed
      if (saleLine.has(key)) return
      const ahead = writeOut(LINE) ?? (writesInLine(LINE) > 0 ? 'sale' : null)
      const undosSeen = undosAnswered
      /* A new try leaves the card's last one nothing to say, from the press on: a sale that waits has been pressed.
         Another card's failed sale keeps its words. */
      setTrouble((held) => (held?.card.key === key ? null : held))
      forgetLastTry(pressed)
      changeSales((held) => held.set(key, { card: pressed, ahead, sent: false }))
      inLine('sale', async () => {
        changeSales((held) => held.set(key, { card: pressed, ahead: null, sent: false }))
        try {
          /* The desk is asked at each step: he may have left the screen and come back. */
          const aimed = saleDesk.aim(pressed, ahead !== null, undosSeen)
          /* A card ready at once is sent in the turn of the press. */
          const card = aimed instanceof Promise ? await aimed : aimed
          if (card === null) saySale({ card: pressed, answer: null, again: false })
          else await saleDesk.send(card)
        } finally {
          changeSales((held) => held.delete(key))
          keepSitting({ ...readSitting(), waiting: waitingSales() })
        }
      })
      /* A sale that waits is stored at once: a reload from here on still says it was not made. */
      keepSitting({ ...readSitting(), waiting: waitingSales() })
    },
    [inLine, forgetLastTry],
  )

  /** Has the store put this card back on hand since its sale was pressed? An Undo that waited sends nothing then. A read
   *  that fails says nothing, and the press goes on: the server refuses a reversal it cannot do. It reads the card's own
   *  box (D192), paid only by an Undo that waited, because the re-read the sale ahead started has not landed yet. */
  const backOnHand = useCallback(async (card: Sellable): Promise<boolean> => {
    try {
      const now = (await getInventoryBox(card.box)).cards[card.key]
      return now !== undefined && forSale(now)
    } catch {
      return false
    }
  }, [])

  const runUndo = useCallback(
    async (card: Sellable, waited: boolean, fromKey: boolean) => {
      undoOut.current = card.key
      setBusyKey(card.key)
      /* Another card's failed sale may have just answered: its words stay. */
      setTrouble((held) => (held?.card.key === card.key ? null : held))
      try {
        if (waited && (await backOnHand(card))) return
        /* Undoing an order's sale can open that order again, so the orders are not known until the re-read lands: a
           sale with no order waits for it. */
        const answer = await afterWrite(() =>
          unsell(card).finally(() => {
            if (card.order !== null) saleDesk.unread()
          }),
        )
          .then((pulled): Undone['answer'] => ({ saved: true, pulled }))
          .catch((error: unknown): Undone['answer'] => ({ saved: false, error }))
        /* On the newest screen's plan, which a waiting sale is aimed from, open or not. */
        if (answer.saved && answer.pulled !== null) saleDesk.note(answer.pulled)
        sayUndo({ card, fromKey, answer })
      } finally {
        undosAnswered += 1
        undoOut.current = null
        setBusyKey(null)
      }
    },
    [backOnHand],
  )

  /* A PRESS OF U, OR OF AN UNDO. It targets the card its own control names (U: the sheet's sale where it has an Undo, else
     the newest sale that has one, read when it is pressed). When a write is out it waits behind that write and says so at once, on that card's own Undo (D329). One Undo
     waits at a time, and an Undo pressed on the card whose undo is out sends nothing. The X on a receipt does not cancel
     it: the press was taken, and the card is what the undo needs. */
  const doUndo = useCallback(
    (card: Sellable, fromKey = false) => {
      const ahead = writeOut(LINE)
      if (undoWaiting.current !== null && isQueued(undoWaiting.current)) return
      if (ahead === 'undo' && undoOut.current === card.key) return
      if (ahead !== null) setQueued({ key: card.key, ahead })
      let mine: LineJob | null = null
      mine = inLine('undo', async () => {
        if (undoWaiting.current === mine) undoWaiting.current = null
        setQueued(null)
        await runUndo(card, ahead !== null, fromKey)
      })
      if (ahead !== null) undoWaiting.current = mine
    },
    [inLine, runUndo],
  )

  const doSellCopy = useCallback(
    (group: SearchGroup, copy: SearchCopy) => {
      void doSell(claim(asSellable(group, copy)))
    },
    [doSell, claim],
  )

  /** The sale the sheet draws: the newest whose receipt is open. The X closes every receipt held, so no older one
   *  takes its place. */
  const newest = sales.find((standing) => standing.closed !== true) ?? null

  /* THE SHARED HOOK (`docs/specs/undo.md` §11.3, UN-10): the fast path, the one thing this
   * screen keeps of D5's two-mechanism split (D31, D5) — he gets no page-shell and no slow
   * path, only `U` and the receipt sheet, same as every other screen's newest reversible
   * write. NO CLOCK (UN-5): an Undo stands until a newer sale replaces it. `U` takes the sheet's
   * sale where it has an Undo, so a refused older sale raised over a newer one is the card `U`
   * takes back, the one he reads. The sheet can hold a receipt with no Undo ("Sale undone.", a
   * failed press), and `U` then takes the newest sale in the list that has one. */
  useUndoHotkey(() => {
    const target = newest?.canUndo === true ? newest : sales.find((sale) => sale.canUndo)
    return target === undefined ? null : () => void doUndo(target.card, true)
  })

  const [failures, setFailures] = useState(0)
  const [dismissedAt, setDismissedAt] = useState(-1)
  const staleDismissed = dismissedAt === failures
  const tryAgain = useCallback(() => {
    setLoadFailed(false)
    setOrdersFailed(false)
    reread()
  }, [reread])

  /** What the sale cell of one copy shows. `card` is the copy as it would be sold, through its order when it has one. */
  const faceOf = useCallback(
    (card: Sellable): SaleFace => {
      if (refused.has(card.key)) return 'refused'
      /* From the sale press until its answer the card keeps its pulled face, whatever he pulls next. */
      if (selling.has(card.key)) return 'sell'
      if (pulledKey !== card.key) return 'pull'
      /* A card with a known order sells through it. Any other waits until the orders are read: a plain sale made
         before then leaves the order asking for a copy. */
      if (!ordersKnown && card.order === null) return ordersFailed ? 'failed' : 'unread'
      /* An unanswered press of this card may be what filled the order, so a read of the cards settles that first. */
      if (unneeded && !lost.current.some((press) => press.card.key === card.key && press.watch !== 'over')) {
        return 'unwanted'
      }
      return 'sell'
    },
    [refused, selling, pulledKey, ordersKnown, ordersFailed, unneeded],
  )

  /** The words of one copy's sale that waits its turn, or null. */
  const waitsOf = useCallback(
    (key: string): string | null => {
      const ahead = selling.get(key)?.ahead ?? null
      return ahead === null ? null : sayQueued(wordsFor(ahead, 'sale'))
    },
    [selling],
  )

  /** The words on one copy's cell, or null. */
  const troubleOf = useCallback(
    (key: string, face: SaleFace): string | null =>
      refused.get(key)?.words ??
      (trouble?.card.key === key ? failureWords(trouble.why, face, chosenKey === key, query.trim() !== '') : null),
    [refused, trouble, chosenKey, query],
  )

  /* A card pulled on an earlier day says when, so that he can put it back. */
  const since =
    hand !== null && localDay(new Date(hand.at)) < thisDay ? `Pulled ${monthDay(hand.at)}, ${clockTime(hand.at)}.` : null

  const actionFor = useCallback(
    (group: SearchGroup, copy: SearchCopy): ReactNode => {
      const card = claim(asSellable(group, copy))
      const face = faceOf(card)
      return (
        <SaleCell
          cellKey={copy.key}
          face={face}
          since={copy.key === pulledKey ? since : null}
          waits={waitsOf(copy.key)}
          trouble={troubleOf(copy.key, face)}
          pullLabel={`Pull ${copy.place.label === null ? group.names.join(' / ') : sayPlace(copy.place.label)}`}
          onPull={() => take(card)}
          onSell={() => doSellCopy(group, copy)}
          onTryAgain={tryAgain}
          onPutBack={() => release(card.key)}
        />
      )
    },
    [faceOf, claim, waitsOf, troubleOf, take, pulledKey, since, doSellCopy, tryAgain, release],
  )

  /* A failed sale is said where he is: on its copy's cell, or, when he cannot read it there (he went back, the card
     left the list, the search changed, the words are off screen or covered), on the receipt. The words must be in view
     when the answer lands. After that the cell only has to stay drawn, so a scroll moves nothing. */
  const saidOnCell = useRef<Said | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs after every render on purpose: any change on screen can remove the cell; `setTrouble(null)` makes the next run return at once
  useLayoutEffect(() => {
    if (trouble === null) {
      saidOnCell.current = null
      return
    }
    const toReceipt = ({ card, why }: Said) =>
      remember(missedSale(card, why, chosenKey === null && query.trim() !== ''))
    /* Another card's failure took the words' one place: the earlier words go to the receipt. */
    const prior = saidOnCell.current
    if (prior !== null && prior.card.key !== trouble.card.key) {
      saidOnCell.current = null
      toReceipt(prior)
    }
    const there =
      saidOnCell.current === trouble
        ? document.querySelector(`[data-cell="${trouble.card.key}"]`) !== null
        : wordsSeen(trouble.card.key)
    if (there) {
      saidOnCell.current = trouble
      return
    }
    saidOnCell.current = null
    toReceipt(trouble)
    setTrouble(null)
  })

  /* What undos came to with no screen open is said here, before the sales: a sale of a card follows its undo. */
  useLayoutEffect(() => {
    if (!up || unheardUndos.length === 0) return
    const undone = unheardUndos
    unheardUndos = []
    undone.forEach((outcome) => saleDesk.hearUndo(outcome))
  })

  /* What sales came to with no screen open is said here, one at a time: a failed sale's words have one place, so the
     next waits until they stand on a cell or on the receipt. It runs after the effect above the undos', which puts
     them there. */
  useLayoutEffect(() => {
    if (!up || (trouble !== null && saidOnCell.current !== trouble)) return
    const [next, ...rest] = unheard
    if (next === undefined) return
    unheard = rest
    if (next.answer !== null) forgetLastTry(next.card)
    saleDesk.hear(next)
  })

  /* A reload opens the page at the top. The copy in his hand on the list or in a search is brought to him once, unless
     he has moved first. Where neither draws it (no order asks for it now, it is past the cards first shown, or the
     search kept with it is for another card), its own page opens, scrolled or not: otherwise nothing says he holds it.
     Neither happens once he has opened a card or typed a search (`toHand`). */
  const movedFirst = useRef(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs after every render until what a return draws is on screen; the ref then ends it
  useEffect(() => {
    const key = toHand.current
    if (key === null) return
    if (window.scrollY !== 0) movedFirst.current = true
    if (pulledKey !== key) {
      toHand.current = null
      return
    }
    if ((orders === null && !ordersFailed) || cards === null || loading) return
    toHand.current = null
    const cell = document.querySelector(`[data-cell="${key}"]`)
    if (cell === null) {
      setChosenKey(key)
      setLateKey(orders === null ? key : null)
      return
    }
    if (movedFirst.current) return
    /* A cell on screen can still hold its button under the receipt sheet or the stale notice. */
    const button = cell.querySelector('.ff-step2 button, .ff-sale-wait button')
    const covered = button !== null && !clearToRead(button.getBoundingClientRect())
    if (covered || !cellSeen(key)) (button ?? cell).scrollIntoView({ block: 'center' })
  })

  const leaveCard = () => {
    setChosenKey(null)
    /* He backs out of this card, or of the one this tab pulled. */
    if (pulledKey !== null && (pulledKey === chosenKey || pulledKey === mine.current)) release(pulledKey)
    setRefused(new Map())
    setZoom(false)
    reread()
  }

  useEffect(() => {
    keepSitting({
      sales,
      out: unsettled(lost.current, sentSale()),
      over: settledOver(lost.current, sentSale()),
      waiting: waitingSales(),
      pulled: mine.current,
    })
    /* `cards`: a read can settle a lost press. `selling`: a sale that ends drops the stored one. */
  }, [sales, cards, pulledKey, chosenKey, selling])

  /* R19: the stale notice floats and stays until it is dismissed or its cause clears; a new failure shows it again. */
  /* The page keeps room for the receipt sheet's REAL height, not its cap: a cap-sized room beside the banner's
     leaves too little screen between the sticky bar and the layers at the bottom. Falls back to the cap in CSS. */
  const sheetNode = useRef<HTMLDivElement>(null)
  /** The pulled list: every sale of his that is no longer the sheet's own receipt. */
  const done = sales.filter((standing) => standing !== newest && standing.receiptOnly !== true)
  /* A pull from an earlier day keeps its row and its Undo, which has no clock (`docs/specs/undo.md`); only the
     heading over it changes. */
  const pulled = [
    { title: 'Pulled today', rows: done.filter((sale) => sale.day >= thisDay) },
    { title: 'Pulled earlier', rows: done.filter((sale) => sale.day < thisDay) },
  ].filter((group) => group.rows.length > 0)
  const hasSheet = newest !== null
  useEffect(() => {
    const el = sheetNode.current
    const root = el?.closest<HTMLElement>('main')
    if (el == null || root == null) return
    /* A sheet hidden under the big photo collapses to nothing (`content-visibility: hidden`); that is not its size, so
       it is not measured. The observer fires again when the photo closes and the sheet is back. */
    const measure = () => {
      if (root.dataset.zoom === 'true') return
      root.style.setProperty('--ff-sheet-h', `${el.offsetHeight}px`)
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => {
      watch.disconnect()
      root.style.removeProperty('--ff-sheet-h')
    }
  }, [hasSheet])
  /* A receipt names "Mark it sold" or Try Again only while the cell of the pulled copy draws that button, which is read
     off the page after each draw. */
  const [drawnStep, setDrawnStep] = useState<'sell' | 'again' | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs after every render on purpose: any change on screen can remove the button; setting the same step again changes nothing
  useLayoutEffect(() => {
    const face = pulledKey === null ? null : document.querySelector(`[data-cell="${pulledKey}"] .ff-sale-face`)
    if (face?.querySelector('.ff-step2')) setDrawnStep('sell')
    else setDrawnStep(face?.querySelector('.ff-sale-wait button') ? 'again' : null)
  })
  /* A receipt names Pull while its copy draws one, so those words are made where they are drawn. It also keeps them once
     a later read has taken the copy off Cards to Pull: he may still hold that card, and they send it back. */
  const offerOf = (card: Sellable): Offer => {
    if (faceOf(card) === 'pull' || (orders !== null && !orderByKey.has(card.key))) return 'pull'
    if (faceOf(card) === 'unwanted') return 'none'
    if (pulledKey === card.key && drawnStep !== null) return drawnStep
    return chosenKey === null && query.trim() !== '' ? 'search' : 'none'
  }
  const noteOf = (sale: Sale): string | null =>
    sale.missed?.why === 'changed'
      ? sheetWords('changed', called(sale.card), sale.missed.searching, offerOf(sale.card))
      : sale.note

  /* ---- the receipt sheet ------------------------------------------------------------- */
  /* ONE RECEIPT AT A TIME (the Opus review round's finding #1): the prior draft drew every
   * standing sale here, forever — the comment claimed `Done`'s own list "carried the rest",
   * but nothing moved a sale there once a newer one arrived, so the sheet grew one panel per
   * sale and covered the next card. Only ONE stands here now (`newest`). The others are the
   * `Done` list's own rows below (`ff-done`), each with its own Undo where `canUndo` allows
   * one — the door the comment always meant. Dismissible, since NO CLOCK (UN-5) otherwise
   * leaves it on screen until a newer sale bumps it. */
  const sheet =
    newest === null ? null : (
      <div className="ff-sheet" role="status" aria-live="polite" ref={sheetNode}>
        <div className="fulfillment-panel ff-receipt" key={newest.card.key}>
          <span className="ff-receipt-icon" data-tone={newest.canUndo ? 'ok' : 'note'}>
            {newest.canUndo ? <CheckMark /> : <Icon name="info" size={24} />}
          </span>
          <div className="ff-receipt-text">
            <p className="fulfillment-say ff-receipt-said">{newest.said}</p>
            <p className="fulfillment-say ff-receipt-what">
              <span className="ff-receipt-name">{newest.card.name}</span>
              {/* D218: found beyond the reader's own list — `sale.card.place` is the
                  server's raw label off a variable, so the reader's plain-string scan never
                  saw the dot in it. Same string, same register; the seam is CSS now. */}
              <span className="ff-receipt-place">
                {placeWordsOf(newest.card.place).map((part, at) => (
                  <span key={at}>{part}</span>
                ))}
              </span>
              {/* After a changed list the next press is claimed for another order, so this one is not named. */}
              {newest.card.order === null || newest.missed?.why === 'changed' ? null : (
                <span className="ff-receipt-order">Order {newest.card.order.number}</span>
              )}
            </p>
            {noteOf(newest) === null ? null : (
              <p className="fulfillment-say ff-receipt-note">{noteOf(newest)}</p>
            )}
          </div>
          {!newest.canUndo ? null : (
            <Button
              className="ff-undo"
              words="word-only-control"
              busy={queued?.key === newest.card.key ? 'queued' : false}
              aria-label={`Undo ${sayPlace(newest.card.place)}`}
              aria-describedby={queued?.key === newest.card.key ? 'ff-queued-note-sheet' : undefined}
              onClick={() => doUndo(newest.card)}
            >
              <Icon name="undo" size={22} />
              Undo
            </Button>
          )}
          {/* THE WORDS OF A QUEUED UNDO (D329), in the strip the X already keeps above the receipt: out of the flow, so the
              sheet does not grow on the press (D313). */}
          {!newest.canUndo || queued?.key !== newest.card.key ? null : (
            <QueuedNote id="ff-queued-note-sheet">{sayQueued(wordsFor(queued.ahead))}</QueuedNote>
          )}
          {/* A sale that did not become his stays said under a newer receipt, on its own row, so Undo stays beside the
              card it takes back. */}
          {underLines(
            sales.filter((sale) => sale !== newest && sale.closed !== true && staysSaid(sale)),
            offerOf,
          ).map((line) => (
            <p className="fulfillment-say ff-receipt-also ff-trouble" key={line.key}>
              {line.words}
            </p>
          ))}
          {/* NO CLOCK (UN-5): nothing fades this on a timer, so a way to dismiss it stands in
              for the window that used to close it. Dismissing never undoes the sale — the
              row moves to `Done` below, same as it would once a newer sale bumped it, and takes
              the focus. A card somebody else sold has no row to move to. */}
          <button
            className="ff-receipt-dismiss"
            type="button"
            aria-label="Dismiss this receipt"
            onClick={(event) => {
              const screen = event.currentTarget.closest('main')
              /* Flushed, so the row is drawn before the focus goes to it. The row, not its Undo: a second Enter
                 there must take nothing back. */
              flushSync(() => setSales((held) => held.map((standing) => ({ ...standing, closed: true }))))
              const row = screen?.querySelector<HTMLElement>(`[data-sale="${newest.card.key}"]`)
              row?.focus({ preventScroll: true })
              /* A key press (`detail` 0) draws a focus ring, so a row off screen or under the pinned bar comes to the
                 middle. A tap moves nothing (D313). */
              if (event.detail !== 0 || row == null) return
              const barEnd = screen?.querySelector('.ff-bar')?.getBoundingClientRect().bottom ?? 0
              const box = row.getBoundingClientRect()
              if (box.top < barEnd || box.bottom > window.innerHeight) row.scrollIntoView({ block: 'center' })
            }}
          >
            <Icon name="x" size={18} />
          </button>
        </div>
      </div>
    )

  /* ---- the list may have moved under him -------------------------------------------- */
  /* An orders read that never answered well has read nothing that could have changed: the list's own room says so. */
  const stale =
    (loadFailed || (ordersFailed && orders !== null)) && cards !== null && !staleDismissed ? (
      <div className="ff-notice" role="status">
        <Icon name="alert" size={26} className="ff-notice-icon" />
        <p className="fulfillment-say">
          These cards may have changed since they were last checked.
        </p>
        <button className="ff-quiet" type="button" onClick={tryAgain}>
          <Icon name="refresh" size={22} />
          Try Again
        </button>
        <button className="ff-notice-x" type="button" aria-label="Dismiss" onClick={() => setDismissedAt(failures)}>
          <Icon name="x" size={22} />
        </button>
      </div>
    ) : null

  const header = (
    <header className="ff-head">
      <Logo size={44} className="ff-mark" />
      <div className="ff-head-text">
        <h1 className="fulfillment-title ff-title">Cards to Pull</h1>
      </div>
    </header>
  )

  /* The loaded Today tile's own elements, hidden: loading and loaded share one box. Hidden from
     assistive tech too, so it never reads as an empty landmark. */
  const todayFrame = (
    <p className="ff-count" aria-hidden="true">
      <span className="ff-skel ff-count-skel" />
    </p>
  )

  const countOf = (n: number | '?'): ReactNode => {
    const said = n.toLocaleString()
    return (
      <p className="ff-count" style={{ '--ff-n': said.length } as CSSProperties}>
        <b className="ff-count-num">{said}</b> <span className="ff-count-word">Left</span>
      </p>
    )
  }

  /* Never a made-up number: a known count stays, the first read shows its loading state, and a first read that failed
     says it does not know. */
  const unknownCount = lastCount !== null ? countOf(lastCount) : ordersFailed && orders === null ? countOf('?') : todayFrame

  let body: ReactNode
  let wide = false

  if (cards === null && loadFailed) {
    body = (
      <>
        {header}
        <div className="ff-empty">
          <span className="ff-empty-art">
            <Icon name="alert" size={30} />
          </span>
          <p className="fulfillment-say ff-empty-title">The cards did not load. Try again.</p>
          <button className="ff-quiet" type="button" onClick={tryAgain}>
            <Icon name="refresh" size={22} />
            Try Again
          </button>
        </div>
      </>
    )
  } else if (cards === null) {
    body = (
      <>
        {header}
        {/* The same bar the list draws, with the real search, so nothing moves when the cards land. */}
        <div className="ff-bar">
          <div className="ff-count-track">{unknownCount}</div>
          <div className="ff-search" data-clear="false">
            <SearchField value={query} onChange={search} persona="fulfiller" placeholder="Card name or number…" />
          </div>
        </div>
        <div className="ff-loading" aria-busy="true">
          <p className="fulfillment-say ff-loading-say">Getting the cards.</p>
          <span className="ff-skel ff-skel-row" />
          <span className="ff-skel ff-skel-row" />
          <span className="ff-skel ff-skel-row" />
        </div>
      </>
    )
  } else if (chosen !== null) {
    wide = true
    const between = placeSentence(chosen.where ?? undefined)
    const showBar = chosen.where !== null && chosen.where.located !== false
    const boxName = chosen.where?.box_name ?? null
    const unloaded = photoMissing === chosen.key
    const missing = previewUrl(chosen.box, chosen.index, chosen) === null || unloaded
    const forOrder = chosen.order

    body = (
      <>
        <div className="ff-nav">
          <button className="ff-back" type="button" onClick={leaveCard}>
            <Icon name="arrowLeft" size={24} />
            Back to the cards
          </button>
        </div>

        <article className="ff-card">
          <div className="ff-photo-wrap">
            {missing ? (
              <div className="ff-empty-well">
                <Icon name="image" size={40} />
                <p className="fulfillment-say">
                  {unloaded ? 'The photo did not load.' : 'The photo is missing.'} The card is still in the place shown here.
                </p>
              </div>
            ) : (
              <>
                <button
                  ref={holdPhotoBtn}
                  className="ff-photo-btn"
                  type="button"
                  aria-label="Show the photo bigger"
                  onClick={() => setZoom(true)}
                >
                  {photoReady === chosen.key ? null : (
                    <span className="ff-photo-skel" aria-hidden="true" />
                  )}
                  <img
                    key={chosen.key}
                    className="fulfillment-photo"
                    data-ready={photoReady === chosen.key ? 'true' : 'false'}
                    src={chosenPhoto.src}
                    alt={`The card in ${sayPlace(chosen.place)}`}
                    onLoad={() => {
                      chosenPhoto.onLoad()
                      setPhotoReady(chosen.key)
                    }}
                    onError={chosenPhoto.onError}
                  />
                </button>
                <p className="fulfillment-say ff-photo-hint">
                  <Icon name="search" size={20} />
                  Tap the photo to see it bigger.
                </p>
              </>
            )}
          </div>

          {/* Name, place and the button share a column beside the photograph on a wide
              screen; on a phone `display: contents` lets them take their reading order
              around it — name, photo, place, button. */}
          <div className="ff-card-side">
          <header className="ff-card-head">
            {forOrder === null || lateKey === chosen.key ? null : (
              <OrderEyebrow buyer={forOrder.buyer} shipTo={forOrder.ship_to} number={forOrder.number} />
            )}
            <div className="ff-card-title">
              <h2 className="fulfillment-name ff-card-name">{chosen.name}</h2>
              {chosen.about === null ? null : (
                <p className="fulfillment-say ff-card-about">
                  {chosen.about.map((part, at) => (
                    <span key={at}>{part}</span>
                  ))}
                </p>
              )}
            </div>
          </header>

          <section className="ff-where" aria-label="Where to find it">
            <p className="fulfillment-say ff-where-label">
              <Icon name="pin" size={22} />
              Where to find it
            </p>
            <p className="fulfillment-place fulfillment-place-large ff-place">
              <PlaceText label={chosen.place} />
            </p>
            {boxName === null ? null : (
              <p className="fulfillment-say ff-where-boxname">
                The box is labeled <b>{boxName}</b>.
              </p>
            )}
            {!showBar || chosen.where === null ? null : (
              <div className="ff-where-bar">
                <PositionBar place={chosen.where} persona="fulfiller" />
              </div>
            )}
            {between === null ? null : (
              <p className="fulfillment-say ff-where-between">{between}</p>
            )}
          </section>

          <div className="fulfillment-action ff-action">
            <SaleCell
              cellKey={chosen.key}
              face={faceOf(chosen)}
              since={chosen.key === pulledKey ? since : null}
              waits={waitsOf(chosen.key)}
              trouble={troubleOf(chosen.key, faceOf(chosen))}
              under={
                forOrder === null || lateKey !== chosen.key ? null : (
                  <OrderEyebrow buyer={forOrder.buyer} shipTo={forOrder.ship_to} number={forOrder.number} />
                )
              }
              onPull={() => take(chosen)}
              onSell={() => void doSell(chosen)}
              onTryAgain={tryAgain}
              onPutBack={() => release(chosen.key)}
            />
          </div>
          </div>
        </article>
      </>
    )
  } else {
    const hunting = query.trim() !== ''

    let hits: ReactNode
    if (loading) {
      hits = (
        <div className="ff-loading" aria-busy="true">
          <p className="fulfillment-say ff-loading-say">Looking for that card.</p>
          <span className="ff-skel ff-skel-copy" />
        </div>
      )
    } else if (failure !== null) {
      /* UX-049: "Type the name again" is a remedy that cannot work — the search FAILED, so
         retyping asks the same broken thing again. The one step that does something is
         already on screen (the clear button beside the field), so the sentence says what it
         does rather than a step of its own. */
      hits = (
        <p className="fulfillment-say ff-say">
          The search could not run right now. Clear it to look through a box instead.
        </p>
      )
    } else if (found === null) {
      hits = null
    } else if (found.total === 0) {
      hits = (
        <>
          <p className="fulfillment-say ff-say">No card here has that name. Check the spelling.</p>
          <DidYouMean name={results?.did_you_mean} onPick={search} />
        </>
      )
    } else if (found.groups.length === 0 && found.pooledAway) {
      hits = (
        <p className="fulfillment-say ff-say">
          That card is not kept in the boxes, so there is nothing to pull.
        </p>
      )
    } else if (found.groups.length === 0) {
      hits = (
        <p className="fulfillment-say ff-say">
          Every copy of that card is sold. There is nothing to pull.
        </p>
      )
    } else {
      /* One card at a time: the first copy in walk order is the one he pulls, drawn in full.
         The rest — the store's common cards carry a dozen or more — fold under a disclosure
         in the box register, so a search never draws nineteen photographs down the page. */
      hits = found.groups.map((group, at) => {
        const key = groupKey(group, at)
        const [first, ...rest] = copiesInWalkOrder(group.copies)
        const open = openMore.includes(key)
        return (
          <div className="ff-found" key={key}>
            <CardLocations
              group={{ ...group, copies: first === undefined ? [] : [first] }}
              persona="fulfiller"
              onSell={(copy) => doSellCopy(group, copy)}
              busyKey={busyKey}
              soldKeys={soldSet}
              renderAction={(copy) => actionFor(group, copy)}
            />
            {rest.length === 0 ? null : (
              <div className="ff-more">
                <button
                  className="ff-more-head"
                  type="button"
                  aria-expanded={open}
                  onClick={() =>
                    setOpenMore((held) =>
                      held.includes(key) ? held.filter((k) => k !== key) : [...held, key],
                    )
                  }
                >
                  <span className="ff-more-num" aria-hidden="true">
                    {rest.length}
                  </span>
                  <span className="ff-more-text">
                    <span className="fulfillment-say ff-more-title">
                      {rest.length} more {rest.length === 1 ? 'copy' : 'copies'} of this card
                    </span>
                    <span className="fulfillment-say ff-more-where">{inBoxes(rest)}</span>
                  </span>
                  <Icon name="chevronDown" size={26} className="ff-more-chev" />
                </button>
                {!open ? null : (
                  <div className="ff-more-body">
                    <CardLocations
                      group={{ ...group, copies: rest }}
                      persona="fulfiller"
                      onSell={(copy) => doSellCopy(group, copy)}
                      busyKey={busyKey}
                      soldKeys={soldSet}
                      renderAction={(copy) => actionFor(group, copy)}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })
    }

    /* ---- today: what the orders still owe, and whether it can all be found ------------- */
    let today: ReactNode
    let countFigure: ReactNode = null
    if (orders === null) {
      today = null
      countFigure = unknownCount
    } else if (openOrderKeys.length === 0) {
      countFigure = countOf(0)
      /* No order is open at all — the ONE state allowed to say "nothing waits" (the owner's
         own review finding, UX-001: a green "nothing waits" while orders are open and unread
         is the defect this screen had). */
      today = (
        <p className="fulfillment-say ff-today-none">
          <span className="bn-icon-badge bn-icon-badge--ok">
            <CheckMark size={22} />
          </span>
          No orders are waiting for a card right now. You can still find any card by name.
        </p>
      )
    } else if (owed.length === 0) {
      countFigure = countOf(0)
      /* Orders are open, but not one copy any of them wants is on hand — never drawn as
         "nothing waits", which would read as caught up rather than stuck. */
      today = (
        <p className="fulfillment-say ff-today-none" data-tone="warn">
          <span className="bn-icon-badge bn-icon-badge--warn">
            <Icon name="alert" size={22} />
          </span>
          {count(openOrderKeys.length, 'order is', 'orders are')} waiting, but
          {' '}
          {count(shortfallCount, 'copy', 'copies')} {shortfallCount === 1 ? 'is' : 'are'} not in
          the boxes. Ask for help finding {shortfallCount === 1 ? 'it' : 'them'}.
        </p>
      )
    } else {
      /* B23: the count lives in the sticky bar with the search (`countFigure`); only the
         unlocated warning stays here, in the page. */
      countFigure = countOf(totalWanted)
      today =
        shortfallCount === 0 ? null : (
          <p className="fulfillment-say ff-today-warn">
            <Icon name="alert" size={18} className="ff-today-warn-icon" />
            {shortfallCount.toLocaleString()} unlocated
          </p>
        )
    }

    const drawn = withHeld(owed, refused)
    const shownOwed = allOwed ? drawn : drawn.slice(0, SHOWN_OWED)
    const hiddenOwed = drawn.length - shownOwed.length
    body = (
      <>
        {header}

        <div className="ff-bar">
        {/* The track is always drawn, so the search sits in the same box whether the count is
            loading, absent, hidden by a search, or five digits long. */}
        <div className="ff-count-track">{hunting ? null : countFigure}</div>
        <div className="ff-search" data-clear={hunting ? 'true' : 'false'}>
          {/* No autoFocus: a software keyboard would cover the first thing he reads.
              F5 verbiage cut (row 191) deleted the worked-example placeholder ("For example,
              <a real card's name>"). SearchField's own default placeholder, "Card name,
              number or SKU…", is fine for the owner but fails this screen's own banned-word
              list (D196: no pipeline noun in his words) — so this screen still names its own
              placeholder, just without the machine word. */}
          <SearchField
            value={query}
            onChange={search}
            persona="fulfiller"
            placeholder="Card name or number…"
          />
          {hunting ? (
            <button
              className="ff-clear"
              type="button"
              aria-label="Show every card"
              onClick={() => {
                search('')
                if (pulledKey !== null && pulledKey === mine.current) release(pulledKey)
              }}
            >
              <Icon name="x" size={28} />
            </button>
          ) : null}
        </div>
        </div>

        {today}

        {hunting ? (
          <section className="fulfillment-results ff-results" aria-live="polite">
            {hits}
          </section>
        ) : (
          <>
            {/* KEYED BY DAY, NOT BY TITLE: a list re-headed at midnight, or pushed down by a new day's pull, keeps
                its rows and the focus on them. */}
            {pulled.map((group) => (
              <section className="ff-done" aria-label={group.title} key={group.rows[0]?.day}>

                <div className="ff-done-head">
                  <h2 className="ff-h2">
                    <span className="ff-h2-icon ff-h2-icon-ok">
                      <CheckMark size={18} />
                    </span>
                    {group.title}
                  </h2>
                  {/* THE WORDS OF A QUEUED ROW UNDO (D329): a row has no free room, so they sit on the heading line, out of
                      the flow, and the mark shows which row. */}
                  {queued === null || !group.rows.some((sale) => sale.card.key === queued.key && sale.canUndo) ? null : (
                    <QueuedNote id="ff-queued-note-head">{`Undo waits for the ${wordsFor(queued.ahead)} to save`}</QueuedNote>
                  )}
                </div>
                {/* FINDING #1's OTHER HALF: the sheet only ever draws one sale. Every other one,
                    a closed receipt's too, stands here with its own Undo when `canUndo` allows one.
                    A row says why it has no Undo, or what its Undo came to. */}
                <ul className="ff-done-list">
                  {group.rows.map((sale) => (
                    <li className="ff-done-row" key={sale.card.key} data-sale={sale.card.key} tabIndex={-1}>
                      <span className="fulfillment-say ff-done-name">{sale.card.name}</span>
                      {/* D218: found beyond the reader's own list — `sale.card.place` is the
                          server's raw label off a variable, so the reader's plain-string scan
                          never saw the dot in it. Same string, same register; the seam is CSS
                          now. */}
                      <span className="fulfillment-say ff-done-place">
                        {placeWordsOf(sale.card.place).map((part, at) => (
                          <span key={at}>{part}</span>
                        ))}
                      </span>
                      {sale.card.order === null ? null : (
                        <span className="fulfillment-say ff-done-order">Order {sale.card.order.number}</span>
                      )}
                      {!sale.canUndo ? null : (
                        <Button
                          className="ff-done-undo"
                          words="word-only-control"
                          busy={queued?.key === sale.card.key ? 'queued' : busyKey === sale.card.key}
                          aria-label={`Undo ${sayPlace(sale.card.place)}`}
                          aria-describedby={queued?.key === sale.card.key ? 'ff-queued-note-head' : undefined}
                          onClick={() => doUndo(sale.card)}
                        >
                          <Icon name="undo" size={18} />
                          Undo
                        </Button>
                      )}
                      {sale.note === null ? null : <p className="fulfillment-say ff-done-note">{sale.note}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {orders === null && !ordersFailed ? (
              /* The list lands above the boxes when the orders read ends. The boxes show at
                 once, so a frame in the list's own shape (one card) holds its place. */
              <section className="ff-owed ff-owed-wait" aria-hidden="true">
                <div className="ff-found ff-owed-list">
                  <span className="ff-skel ff-skel-owed" />
                </div>
              </section>
            ) : orders === null ? (
              /* The first read failed. The words stand in the list's own room, so the boxes under it do not move. */
              <section className="ff-owed" aria-label="Cards to Pull">
                <div className="ff-found ff-owed-list">
                  <div className="ff-stack ff-owed-failed">
                    <span className="ff-skel-owed ff-ghost" aria-hidden="true" />
                    <div className="ff-empty">
                      <span className="ff-empty-art">
                        <Icon name="alert" size={30} />
                      </span>
                      <p className="fulfillment-say ff-empty-title">{ORDERS_FAILED}</p>
                      <button className="ff-quiet" type="button" onClick={tryAgain}>
                        <Icon name="refresh" size={22} />
                        Try Again
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            ) : drawn.length === 0 ? null : (
              <section className="ff-owed" aria-label="Cards to Pull">
                <div className="ff-found ff-owed-list">
                  {shownOwed.map((item, at) => {
                    const group = owedGroup(item)
                    return (
                      <div
                        className="ff-owed-card bn-stagger-item"
                        key={item.key}
                        style={{ '--i': at } as CSSProperties}
                      >
                        {item.refs.length < 2 ? null : (
                          <p className="fulfillment-say ff-owed-pick">
                            For {count(item.refs.length, 'order', 'orders')}
                          </p>
                        )}
                        <CardLocations
                          group={group}
                          persona="fulfiller"
                          preserveOrder
                          numbered
                          /* No figure on a card no copy is owed of any more, or held with only a refusal. */
                          wanted={
                            item.wanted < 1 || group.copies.every((copy) => refused.has(copy.key)) ? undefined : item.wanted
                          }
                          onSell={(copy) => doSellCopy(group, copy)}
                          busyKey={busyKey}
                          soldKeys={soldSet}
                          listedAt={item.liveAsOf}
                          renderAction={(copy) => actionFor(group, copy)}
                        />
                      </div>
                    )
                  })}
                </div>
                {hiddenOwed === 0 && !allOwed ? null : (
                  <button
                    className="ff-quiet ff-orders-more"
                    type="button"
                    aria-expanded={allOwed}
                    onClick={() => setAllOwed((held) => !held)}
                  >
                    <Icon name={allOwed ? 'chevronUp' : 'chevronDown'} size={22} />
                    {allOwed
                      ? 'Show fewer cards'
                      : `Show the other ${count(hiddenOwed, 'card', 'cards')}`}
                  </button>
                )}
              </section>
            )}

            {cards.length === 0 ? (
              <div className="ff-empty">
                <span className="ff-empty-art">
                  <Icon name="box" size={30} />
                </span>
                <p className="fulfillment-say ff-empty-title">
                  No cards are for sale right now. There is nothing to pull.
                </p>
              </div>
            ) : (
              <section className="ff-browse" aria-label="Look through a box">
                <h2 className="ff-h2">
                  <span className="ff-h2-icon">
                    <Icon name="box" size={18} />
                  </span>
                  Or Look Through a Box
                </h2>
                <p className="fulfillment-say ff-browse-lede">
                  {count(cards.length, 'card is', 'cards are')} in {count(boxes.length, 'box', 'boxes')}
                  . Tap a box to see what is in it.
                </p>
                <div className="ff-boxes">
                  {boxes.map((group, at) => {
                    const open = openBoxes.includes(group.box)
                    return (
                      <div className="ff-box bn-stagger-item" key={group.box} style={{ '--i': at } as CSSProperties}>
                        <button
                          className="ff-box-head"
                          type="button"
                          aria-expanded={open}
                          onClick={() =>
                            setOpenBoxes((held) =>
                              held.includes(group.box)
                                ? held.filter((box) => box !== group.box)
                                : [...held, group.box],
                            )
                          }
                        >
                          {/* THE BOX BY ITS NAME ALONE (D259): no number tile and no
                              "Box N", which is the store's key and not a label on the drawer. */}
                          <span className="ff-box-text">
                            <span className="fulfillment-say ff-box-name" data-typed>{group.name ?? 'Unnamed Box'}</span>
                            <span className="fulfillment-say ff-box-count">
                              {count(group.cards.length, 'Card', 'Cards')}
                            </span>
                          </span>
                          <Icon name="chevronDown" size={26} className="ff-box-chev" />
                        </button>
                        {!open ? null : (
                          <div className="ff-box-body">
                            <ul className="fulfillment-list ff-list">
                              {group.cards.slice(0, SHOWN_PER_BOX).map((card) => (
                                <CardRow card={card} onOpen={openCard} key={card.key} />
                              ))}
                            </ul>
                            {group.cards.length <= SHOWN_PER_BOX ? null : (
                              <p className="fulfillment-say ff-say">
                                {`Showing the first ${SHOWN_PER_BOX} of ${group.cards.length}. Search above to find the rest.`}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {unplaced === 0 ? null : (
              <p className="fulfillment-say ff-say ff-unplaced">
                {unplaced === 1
                  ? '1 card for sale is not shown here, because its place is missing. Ask for help with that one.'
                  : `${unplaced} cards for sale are not shown here, because their places are missing. Ask for help with those.`}
              </p>
            )}
          </>
        )}
      </>
    )
  }

  /* A sibling of the column, never inside it: the column animates in with a transform, and a
   * transformed ancestor would pin this fixed overlay to the column instead of the screen. */
  const bigPhoto =
    zoom && chosen !== null && photoMissing !== chosen.key ? (
      <button
        ref={zoomOverlay}
        className="ff-zoom"
        type="button"
        aria-label="Close the big photo"
        /* The page under it is hidden, so this is the one thing left to focus. */
        autoFocus
        onClick={() => setZoom(false)}
      >
        <img
          className="ff-zoom-img"
          /* The whole photograph, uncropped: zoom is where the crop is checked. */
          src={photoUrl(chosen.box, chosen.index, chosen) ?? undefined}
          alt={`The card in ${sayPlace(chosen.place)}, bigger`}
        />
        <span className="fulfillment-say ff-zoom-hint">Tap anywhere to go back.</span>
      </button>
    ) : null

  /* The one thing this screen answers to on its own — UX-101, "the key works for the
     Fulfiller, or it leaves the list". Built on the kit's own `Modal` (`kit/overlay.tsx`) —
     `App.tsx`'s own `.app-keys` is a hand-rolled twin of the same pair, scaled up for its own
     many-screen table, kept outside the kit because it is the shell's. This screen has none
     (D5), so this is its own sheet, over the kit's focus trap, layer stack, and return-focus;
     no route out, closed by Esc, the scrim, or its own Close. THE KEY CAP IS NOT `.bn-kbd` —
     that chip is 10px, sized for the owner's dense reference sheet, and this screen's own
     floor table reaches it too (`.ff-keys-key`, Fulfillment.css). */
  const keysSheet = (
    <Modal open={showKeys} onClose={() => setShowKeys(false)} title="Keyboard shortcuts" className="ff-keys">
      <ul className="ff-keys-list">
        <li>
          <kbd className="ff-keys-key">Esc</kbd>
          <span className="fulfillment-say">Close the enlarged photograph</span>
        </li>
        <li>
          <kbd className="ff-keys-key">?</kbd>
          <span className="fulfillment-say">Open or close this list</span>
        </li>
        <li>
          <kbd className="ff-keys-key">U</kbd>
          <span className="fulfillment-say">Undo the sale</span>
        </li>
      </ul>
    </Modal>
  )

  return (
    /* Page with no header and no width (D5, D275's amendment): R1 wants this screen
       inside <Page> so the kit's own future page-scaffold changes reach it, but the Fulfiller
       gets none of Page's own chrome — it draws its own header and its own h1 above, in
       `body`, and it sizes its own column. */
    <Page
      header={false}
      width={false}
      className={`fulfillment ff${hasSheet ? ' ff-has-sheet' : ''}`}
      data-view={chosen === null ? 'home' : 'card'}
      data-zoom={bigPhoto === null ? 'false' : 'true'}
    >
      <div className="ff-glow" aria-hidden="true" />
      <div className="ff-column" data-wide={wide ? 'true' : 'false'}>
        {body}
      </div>
      {/* The stale notice floats over the screen (R19), outside the column, whose entry animation
          is a transform: a fixed banner inside it would land against a moving parent. */}
      {stale}
      {sheet}
      {bigPhoto}
      {keysSheet}
    </Page>
  )
}
