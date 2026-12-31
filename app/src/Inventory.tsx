import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  BoxRecord,
  InventoryCard,
  Listing,
  MasterTakeOff,
  RetireReason,
  RetireResult,
  SaleResult,
  SearchCopy,
  SearchGroup,
  SectionDetail,
  CardAim,
  MovedCard,
  MoveResult,
  LeftCard,
} from './types'
import type { Failure, MoveSection } from './server'
import {
  ServerError,
  describeFailure,
  getBoxes,
  getInventoryBox,
  getOrders,
  isDeparted,
  isFinalUndoRefusal,
  markSold,
  moveCard,
  undoMove,
  previewUrl,
  retireCard,
  undoRetire,
  undoSale,
  failureTone,
  ALREADY_SOLD,
  SALE_CHANGED,
  saleChangedSaid,
  gotNoAnswer,
  sectionGoneLine,
  storeFaultSentence,
  ROW_CONTROL_SEEN,
  unconfirmedCopyMove,
  unconfirmedCopyWrite,
  unconfirmedMenuUndo,
  unconfirmedMoveUndo,
  unconfirmedSaid,
  unconfirmedSale,
  unconfirmedSaleUndo,
  type Unconfirmed,
  cardAim,
  cardThatLeft,
} from './server'
import { BoxBrowse, SAYS_BOXES_UNREAD, scrollWithin, type Row, type WalkTo } from './BoxBrowse'
import { BoxShelf, ShelfSwitch, type InventoryView } from './BoxShelf'
import { useViewParam } from './kit/viewState'
import { CardLocations, GoToNow, hiddenCopies, isInBox, layoutsOf, MarkSoldButton, OrdersUnreadNotice, UndoSaleButton, clearFreshSale, markFreshSale, undoShownFor, type OrdersUnread } from './CardLocations'
import { claimsBySku, type CopyClaim } from './orderBuyers'
import { CANNOT_FOLLOW, inTopTenth, movedName, useMarketRead, type HeroFigures, type MovedWhere } from './CardHero'
import { InventorySets } from './InventorySets'
import { TakeOffLine } from './TakeOffLine'
import { PositionBar } from './PositionBar'
import { PositionLabel } from './PositionLabel'
import { hasNoBar, PLACE_UNKNOWN, placeSaid, placeUnread, sayPlace, saysNoSpot } from './position'
import { figureWrittenAt, isGone, RETIRE_REASONS, RETIRED, reasonWord, SOLD } from './cardState'
import { useSearch } from './useSearch'
import { useReadAgainWhenServerBack } from './useRead'
import { holdUnload } from './useLeaveWarning'
import { useChangedElsewhere } from './changedElsewhere'
import {
  Button,
  FailureNotice,
  Icon,
  IconButton,
  Loading,
  Notice,
  Page,
  Pill,
  QueuedNote,
  Select,
  SectionPicker,
  UNDO_KEY_LABEL,
  boxesMostRecentFirst,
  useHeld,
  useUndoHotkey,
  useScreenKeys,
} from './kit'
import { UNNAMED_BOX } from './kit/data'
import { markFor } from './kit/rarityMarks'
import { clearToastAction, dismissToast, toast, toastOnce, ToastPress, toastStands } from './kit/toast'
import { rememberHideSold, storedHideSold } from './deviceMemory'
import { RANK_IS_CURRENT, stalenessSentence, type FrozenRank } from './frozenRank'
import { afterWrite, rereadNow, useRereadOnWrite } from './afterWrite'
import { isQueued, queueWrite, sayQueued, UNDO_WAITING_TOAST, writeOut, type LineJob } from './writeLine'
import { Dialog as Overlay } from './kit/overlay'
import './Inventory.css'

/* THE INVENTORY — one owner-side view of stored cards: find a card by name or SKU, or walk a
 * box → section → card; see the photograph that proves what is in that slot; see every copy of
 * that card and where each one is; and record that a copy left — sold, retired, moved.
 *
 * `BoxBrowse` owns the walk, the box operations, the photograph and the card-level
 * corrections; this file owns the one flow that writes a card — the sale, the retirement, their
 * receipts and their undo — and draws the copies beside the photograph. Nothing
 * here holds a second copy of the inventory: every write is followed by a re-read.
 *
 * IT DREW A LOCATION CARD ABOVE THAT LIST UNTIL D119, and the copy the walk stands on is an
 * ordinary row of the list now. What that deletion moved here rather than losing is the
 * receipt: a sale is taken back where it was pressed.
 *
 * THE RECEIPT HAS NO CLOCK (`docs/specs/undo.md` §11.1, UN-5, D28 and D57 amended
 * 2026-09-25). Rank replaces it: the newest sale or retirement keeps its `Undo`, in the row
 * and on the page, until a newer one takes its place. `UNDO_WINDOW_MS` is only the toast's own
 * fade — a toast still fades; the undo does not fade with it. */

/** How long a receipt's TOAST stays on screen — the fade, never the undo. Fulfillment.tsx's
 *  number, kept in step. */
const UNDO_WINDOW_MS = 20_000

/* The refusal codes this screen branches on. `already_sold` on a sale is not this device's
 * sale: a receipt with NO undo. `not_sold` on a reversal is success. The retirement pair
 * applies the same two rulings. Codes, never messages. */
/* WHAT A RECEIPT SAYS WHEN THE STORE CANNOT PUT A COPY BACK (UX-207, D196): the stored reason
 * (`sold_origin_unknown`, `retired_origin_unknown`) stays off the screen. */
const NO_UNDO = 'No undo for this one.'

const NOT_SOLD = 'not_sold'
/* A sale refused because another device retired the copy: it left without a sale. */
const CARD_RETIRED = 'card_retired'
const ALREADY_RETIRED = 'already_retired'
const NOT_RETIRED = 'not_retired'
/* UN-14: "already undone" for a move, the same shape `not_sold`/`not_retired` answer. */
const NOT_MOVED = 'not_moved'
/** The screen's write line (`writeLine.ts`). */
const LINE = 'inventory'

const NO_LAYOUTS: ReadonlyMap<number, readonly SectionDetail[]> = new Map()

/* Every SKU's listing record, keyed by SKU, as `GET /inventory` sends it. Read for ONE field —
 * `at`, the moment this store last wrote that SKU's pushed/staged/live figures — because a
 * live count with no age reads as a fact about TCGplayer when it is a fact about the last time
 * this store looked. `GET /search` carries the counts and no stamp, so the age is joined here
 * out of the same store record; see `CardLocations.tsx:ReadingAge`. */
const NO_LISTINGS: Readonly<Record<string, Listing>> = {}

function refusalCode(err: unknown): string {
  return err instanceof ServerError ? err.code : ''
}

/** WHO TAKES THE NUMBER (UX-190). A card counts the cards in its section (D58, amended by
 *  D260), so when one leaves, the card in front of it (toward the
 *  owner, `neighbors.next`) takes its number, and every card after it steps down one. The rows
 *  hold still (FLT-22), so the receipt says it: `Tinkatink is now card 3.` Nothing when the card
 *  was the last of its section, when the store sent no neighbours, or for a pooled card. */
function renumberNote(place: SearchCopy['place']): string | null {
  const next = place.neighbors?.next ?? null
  if (next === null || place.card === null || place.slot === null) return null
  if (place.section_end !== null && place.slot >= place.section_end) return null
  const who = next.name ?? 'The unread card in front'
  return `${who} is now card ${place.card}.`
}

/** The receipt's second line, in sentences: who took the number, then any note. */
function receiptBody(place: string, ...lines: readonly (string | null)[]): string {
  const said = lines.filter((line): line is string => line !== null && line !== '')
  return said.length === 0 ? place : `${place}. ${said.join(' ')}`
}

/** A receipt's place. Where it names no box and section (unreadable, or pooled) the card is named, so the receipt
 *  says which card it was. */
function namedPlace(name: string | null, place: string): string {
  return saysNoSpot(place) ? `${name ?? 'This card'}, ${place}` : place
}

/** The place a refused press's copy was drawn at, so presses on several copies of one card read apart. */
function drawnPlace(copy: SearchCopy): string | null {
  return copy.place.label === null ? null : sayPlace(copy.place.label)
}

/** True where all of a copy row can be seen: inside its list, its column and the window. */
function whollyInView(row: HTMLElement): boolean {
  const at = row.getBoundingClientRect()
  return [row.closest('.card-locations-rows'), row.closest('.inventory-detail')].every((frame) => {
    const box = frame?.getBoundingClientRect()
    return at.top >= Math.max(0, box?.top ?? 0) - 1 && at.bottom <= Math.min(window.innerHeight, box?.bottom ?? window.innerHeight) + 1
  })
}

/** No open order owes anything. */
const NOBODY: ReadonlyMap<string, CopyClaim> = new Map()

/* THE TOASTS THAT NAME WHERE A CARD IS: a move's Undo that did not go through, and what was found when it could not
   move the card back. Each goes when the card it names is moved again. The list is the module's, so a move on the screen
   drawn next reaches a toast posted once its own screen was gone. `here` marks a toast posted while its screen stood:
   its presses act on that screen's receipts and walk, so it goes with the screen. */
const placeToasts = new Map<number, { readonly key: string; readonly cid: string; readonly here: boolean }>()

/* A MOVE THE SERVER REFUSED, AS THE DIALOG SAYS IT. `final` is one every further press gets, `pick` is cleared by
   choosing a section, and `again` is one a later press can clear: a paid run's hold, or any code not known to be
   final. The server's own sentence sits behind "What the server said". */
type MoveRefusal = { readonly kind: 'final' | 'pick' | 'again'; readonly said: string; readonly failure: Failure }

const PICK_A_SECTION = 'Choose a section, then press Move.'
const ALREADY_MOVED = 'This card was already moved. Press Cancel, then pick it where it is now.'
const FINAL_MOVE: Readonly<Record<string, string>> = {
  card_moved: ALREADY_MOVED,
  card_departed: ALREADY_MOVED,
  card_changed: 'This place holds a different card now. Press Cancel, then find it again.',
  card_not_found: 'That card is gone from this place. Press Cancel, then find it again.',
  box_not_found: 'That box is gone. Press Cancel, then press Move again.',
  sections_invalid: 'That box\'s sections cannot be read. Press Cancel, then fix that box under Manage.',
  cid_required: 'This screen did not say which card to move. Press Cancel, then reload the page.',
  /* The command that moves the photos is in the server's own sentence, so this one points to it and names none (D196). */
  photos_not_moved: 'No card can move until the photos are moved. See the command under What the server said.',
}

/** `section` is the section the owner saw, so the sentence names it and never a divider key (D196). */
function moveRefusal(failure: Failure, section: string): MoveRefusal {
  if (failure.code === 'section_gone') return { kind: 'pick', said: sectionGoneLine(section), failure }
  if (failure.code === 'section_required' || failure.code === 'section_invalid' || failure.code === 'layout_token_required') {
    return { kind: 'pick', said: PICK_A_SECTION, failure }
  }
  /* One code covers a live read and a stopped one, which ends only when its card is unlocked on Runs. */
  if (failure.code === 'card_being_read') return { kind: 'again', said: 'A paid run locks this card. Press Move once it ends or you unlock it on Runs.', failure }
  /* The published demo refuses every Move, and its own sentence is the whole answer. */
  if (failure.code === 'demo_read_only') return { kind: 'final', said: failure.message, failure }
  /* Move goes off only where a second press can never work. */
  const dead = FINAL_MOVE[failure.code]
  if (dead !== undefined) return { kind: 'final', said: dead, failure }
  return { kind: 'again', said: 'The store did not move this card. Press Move to try again.', failure }
}

/** Whether the write just recorded can be taken back, out of the server's own answer. Absent
 *  is read as null and the direction is the safe one. */
function canTakeBack(result: SaleResult | RetireResult): boolean {
  const origin: unknown = result.restores_to
  return typeof origin === 'string' && origin.trim() !== ''
}

/** One physical copy, built out of an inventory row, for the one card the search cannot reach
 *  — a card the pipeline has never identified has neither a SKU nor a name. Not a group and
 *  never one: the group facts are absent because there is no group. */
function loneCopy(row: Row): SearchCopy | null {
  const place = row.card.place
  if (place === undefined) return null
  return {
    key: row.key,
    state: row.card.state,
    state_at: row.card.state_at,
    /* D90's aim key, carried here too. `GET /search` sends one per copy so a pull can be aimed
       without walking to the card first; a copy built locally from an inventory row has the same
       fact on its card and must pass it on, or this one copy is the only one in the product that
       cannot be aimed at. */
    capture_id: row.card.capture_id,
    /* The aim every write sends (D172). Without it the server refuses a move of this card. */
    cid: row.card.cid,
    has_photo: row.card.photo !== null,
    place,
  }
}

/** The one-copy group for the card the search cannot reach, and IT IS A LOCAL FICTION — the
 *  only `SearchGroup` in this app that no server sent.
 *
 *  SO IT IS SHAPED TO BE THE ANSWER THE SERVER WOULD HAVE GIVEN, field for field, rather than
 *  to whatever this panel finds convenient. `capture_server.py:do_search` already builds a
 *  SKU-less group — the loose bag, for cards that matched a query and carry no SKU — and every
 *  value below is that branch's own expression evaluated over a bag of exactly one card. This
 *  function exists only because that branch cannot be REACHED for these seven cards:
 *  `GET /search` refuses an empty query, a card with no SKU and no name has no query, and so
 *  the store cannot be asked a question whose answer it already knows how to compose.
 *
 *  NOTHING HERE IS COMPUTED THAT THE SERVER COMPUTES. `listable` is `on_hand`, which is what
 *  `do_search` sends now that there is no standing cap (D7, rewritten 2026-09-07; the `cap`
 *  field this fiction once carried left the wire with it) — NOT zero. Zero would be a truer-sounding sentence ("No copies
 *  can go live") arrived at by inventing a number the store would contradict; the header stops
 *  drawing that sentence instead (`CardLocations.tsx:OwnerRows`, keyed off `sku === null`),
 *  which fixes the SKU-less bag on the search path in the same move. */
function loneGroup(row: Row, copy: SearchCopy): SearchGroup {
  const held = isGone(row.card.state) ? 0 : 1
  return {
    sku: null,
    /* `skuOrName` proved the name is null or blank, and `_distinct` over one blank is empty. */
    names: [],
    number: row.card.number,
    printed_total: row.card.printed_total,
    number_display: row.card.number_display ?? null,
    set_hint: row.card.set_hint,
    // NULL, NOT DERIVED: this group has no SKU (`skuOrName` proved it), and `set`/`rarity`
    // are written at identification time out of the row a SKU resolved to
    // (D213) — a card with none has
    // nothing to carry them from. `InventoryCard` does not put them on the wire at all;
    // only `do_search`'s own group does.
    set: null,
    rarity: null,
    condition: row.card.condition,
    listed: { pushed: 0, staged: 0, live: 0 },
    sold_here: 0,
    live_as_of: null,
    on_hand: held,
    listable: held,
    // WORSE THAN EVERY REAL RANK, matching `do_search`'s own loose-bag group
    // (`server/capture_server.py:_RANK_SUBSTRING + 1`) — this fiction was never found by a
    // search rank at all.
    rank: 3,
    copies: [copy],
  }
}

/** One write that has just been recorded — a sale, or a retirement — and what can still be
 *  done about it. A list of these, holding its own copy of the position because the rows may
 *  move underneath it.
 *
 *  NO CLOCK (`docs/specs/undo.md` §11.1, UN-5): the newest reversible write on this screen
 *  keeps its Undo until a newer write replaces it — rank, never a deadline. `remember` already
 *  prepends and dedupes by `key`, so the array is newest-first by construction and `.find` /
 *  `[0]` reach the same answer a clock used to gate. A toast still fades (`kit/toast.tsx`'s own
 *  `ttlMs`); the row's and the page's Undo do not fade with it. */
type Receipt = {
  kind: 'sale' | 'retirement' | 'move'
  key: string
  box: number
  index: number
  /** The card this receipt's write reached: every way back aims at it. */
  cid: string
  /** SALE ONLY: the time of the sale (`state_at`), which its Undo names, so it never takes back a later one. */
  stateAt?: string | null
  /** The card's name, for the words of a press that did not go through. Null for a card with none. */
  name: string | null
  place: string
  said: string
  canUndo: boolean
  note: string | null
  /** MOVE ONLY: what a move back needs. `undoMove` aims at the tombstone (`box`/`index` above) and
   *  refuses `move_built_on` once either box has changed again. `moveBack` is the remedy then. */
  move?: {
    /** Where the transplant reads now, and its capture id. */
    current: CardAim
    /** The section the card came from, as the screen drew it at the move: its divider key and its box's layout token. */
    aim: MoveSection | null
    /** For the words when the card stays: the box it came from and the box it is in. */
    from: string
    to: string
  }
  /** MASTER-SET RETIREMENT ONLY: the card's name and where its TCGplayer take-off stands, which
   *  the receipt's toast offers the press for (`TakeOffLine`). */
  takeOff?: { name: string; state: MasterTakeOff }
}

const MOVE_BUILT_ON = 'move_built_on'
const SECTION_GONE = 'section_gone'
/* The refusals of a move back that a later press can clear: the sale or the retirement is undone, or the paid read lands. */
const CLEARS_LATER: ReadonlySet<string> = new Set(['card_sold', 'card_retired', 'card_being_read'])
/* The refusals of a move back that say the card has left where the move put it: a reply that was lost, or another device. */
const CARD_LEFT: ReadonlySet<string> = new Set(['card_changed', 'card_not_found', 'card_moved'])

/* THE MOVE BACK (UN-14) is an ordinary move, so the server asks for a section and that box's layout token. It names the
 * section the card came from. When the server says that aim is gone, it names the section that holds the card's old place
 * now: the tombstone keeps that place, so the store says which section it is. `stays`: no section can be named, and
 * nothing moved, with the card where `stays` aims. `unread`: a read failed before the second aim, and nothing moved.
 * `left`: the card at `at` is sold or retired, and nothing moved. Any other failed write is thrown. */
type MoveBack = MoveResult | { stays: CardAim } | { unread: unknown } | { left: 'sold' | 'retired'; at: CardAim; refused: unknown }

/* A delete of a lower card takes the card's number down, so the press aims once more at the new one. Only a lower
 * number is followed (`slidTo`). */
async function moveBack(at: CardAim, receipt: Receipt, aim: MoveSection | null): Promise<MoveBack> {
  try {
    return await moveBackFrom(at, receipt, aim)
  } catch (err) {
    if (!CARD_LEFT.has(describeFailure(err).code)) throw err
    /* A read that fails here leaves the refusal to the caller, which reads again and says what it could not read. */
    const slid = await slidTo(receipt.key, at).catch(() => null)
    if (slid === null) throw err
    return moveBackFrom(slid, receipt, aim)
  }
}

async function moveBackFrom(at: CardAim, receipt: Receipt, aim: MoveSection | null): Promise<MoveBack> {
  const put = async (section: MoveSection) => {
    try {
      return await afterWrite(() => moveCard(at, receipt.box, section))
    } catch (err) {
      const left = LEFT_BY.get(refusalCode(err))
      if (left !== undefined) return { left, at, refused: err }
      if (refusalCode(err) !== SECTION_GONE) throw err
      return 'stays' as const
    }
  }
  if (aim !== null) {
    const first = await put(aim)
    if (first !== 'stays') return first
  }
  let now: MoveSection | null = null
  try {
    /* The boxes first: a change between the two reads leaves this token old, and the server refuses it. */
    const record = (await getBoxes()).boxes.find((candidate) => candidate.box === receipt.box)
    const old = (await getInventoryBox(receipt.box)).cards[receipt.key]
    const section = old?.state === 'moved' ? old.place?.section : undefined
    const div = record?.sections_detail.find((detail) => detail.section === section)?.div
    if (div && record?.layout_token) now = { div, layoutToken: record.layout_token }
  } catch (err) {
    return { unread: err }
  }
  const last = now === null ? 'stays' : await put(now)
  return last === 'stays' ? { stays: at } : last
}

/* WHERE A CARD THAT LEFT IS NOW. Each move leaves a record that names the next place (`moved_to`), so those are followed
 * from `from` to the record still standing, `hops` records on. `end` says how the card stands there. `deleted`: the store
 * cleared a record's link, which it does only when it deletes the card the link named. `lost`: the links do not lead to
 * this card, or run on past the cap, so nothing is known of where it is. A read that fails is thrown. */
type Trail =
  | { readonly end: 'held' | 'sold' | 'retired'; readonly key: string; readonly box: number; readonly card: InventoryCard; readonly hops: number }
  /* One member to each tag, or a check of both tags does not narrow the pair away. */
  | { readonly end: 'deleted' }
  | { readonly end: 'lost' }

const MOVES_FOLLOWED = 8
async function followMoves(from: string, cid: string): Promise<Trail> {
  let key = from
  for (let hop = 0; hop < MOVES_FOLLOWED; hop += 1) {
    const box = Number(key.split('/')[0])
    const record = (await getInventoryBox(box)).cards[key]
    if (record?.state === 'moved') {
      if (record.moved_to) {
        key = record.moved_to
        continue
      }
      return { end: record.moved_to === null && movedName(record.cid ?? '') === cid ? 'deleted' : 'lost' }
    }
    if (record === undefined || record.cid !== cid) return { end: 'lost' }
    const end = record.state === SOLD ? 'sold' : record.state === RETIRED ? 'retired' : 'held'
    return { end, key, box, card: record, hops: hop }
  }
  return { end: 'lost' }
}

/* WHERE THE CARD SLID TO IN THE BOX THE MOVE PUT IT IN. A renumber re-points the move's own record (`from`) at the new
 * number, so that record still leads to the card in one hop. A renumber only lowers a number. A higher one is a newer
 * move, which lands at the back of its box, and the old Undo must not move that card. Null when the number did not go
 * down that way. */
async function slidTo(from: string, at: CardAim): Promise<CardAim | null> {
  const found = await followMoves(from, at.cid)
  if (found.end !== 'held' || found.hops !== 1 || found.box !== at.box) return null
  const index = Number(found.key.split('/')[1])
  return index < at.index ? cardAim({ box: found.box, index, cid: at.cid }) : null
}

/* A MOVED RECORD'S CARD, READ ONCE FOR THE PHOTO PANE AND THE ROW: where it is now and how it stands there. It is read
 * again after a write, and while a read of the same record is out the last answer stands. The store names the end of the
 * links (`stands_at`) however many moves on, and null there says that they lead to no card. */
function useMovedWhere(
  row: Row | null,
  reloads: number,
  show: (key: string, box: number) => void,
  search: (name: string) => void,
): MovedWhere | null {
  const record = row !== null && row.card.state === 'moved' ? row : null
  const of = record?.key ?? null
  const to = record?.card.moved_to ?? null
  const end = record?.card.stands_at
  const from = to === null || end === null ? null : (end ?? to)
  const name = movedName(record?.card.cid ?? '')
  const printed = record?.card.name ?? null
  const [tries, setTries] = useState(0)
  /* `trail` is null when the read failed. */
  const [read, setRead] = useState<{ readonly of: string; readonly trail: Trail | null } | null>(null)
  useEffect(() => {
    if (of === null || from === null) return
    let live = true
    followMoves(from, name)
      .then((trail) => {
        if (live) setRead({ of, trail })
      })
      .catch(() => {
        if (live) setRead({ of, trail: null })
      })
    return () => {
      live = false
    }
  }, [of, from, name, reloads, tries])
  if (of === null) return null
  if (to === null) return { of, at: 'deleted' }
  const lost: MovedWhere = { of, at: 'lost', search: printed === null ? undefined : () => search(printed) }
  if (from === null) return lost
  if (read === null || read.of !== of) return { of, at: 'reading' }
  const { trail } = read
  if (trail === null) {
    const retry = () => {
      setRead(null)
      setTries((n) => n + 1)
    }
    return { of, at: 'unread', retry }
  }
  if (trail.end === 'deleted') return { of, at: 'deleted' }
  if (trail.end === 'lost') return lost
  return { of, at: trail.end, key: trail.key, card: trail.card, show: () => show(trail.key, trail.box) }
}

/* The refusals that say the card left through a sale or a retirement. */
const LEFT_BY: ReadonlyMap<string, 'sold' | 'retired'> = new Map<string, 'sold' | 'retired'>([
  ['card_sold', 'sold'],
  [CARD_RETIRED, 'retired'],
])

/* A sale, a retirement or a move refused this way was aimed at a card that is not where the row draws it. */
const refusedAsGone = (code: string): boolean => LEFT_BY.has(code) || CARD_LEFT.has(code)

/* A SALE OR A RETIREMENT WHOSE UNDO IS ON NO ROW (one made elsewhere, or any retirement): the words name the way the
 * card's own menu takes it back. A toast posted once the screen is gone has no Show Card, so it says to search.
 * `saleOwed`: the refused press was a sale, so a retired card is still to be marked sold once it is back. */
function leftSentence(how: 'sold' | 'retired', onScreen: boolean, saleOwed = false): string {
  const act = how === 'sold' ? 'sale' : 'retirement'
  const first = onScreen ? 'show the card' : 'search for the card'
  const after = saleOwed && how === 'retired' ? ' and mark it sold' : ''
  return `It is ${how}. If the ${act} was a mistake, ${first}, then press Bring this card back under Actions${after}.`
}

/* NO RAW CODE ON SCREEN (D196, D269 — the Opus review round's finding #7): a toast has no
 * disclosure to put a machine string behind, so it does not carry one. The server's own
 * sentence, already in `failure.message`, is what a person reads; `code` stays off-screen. */
function report(failure: Failure): void {
  toast({ kind: 'refusal', tone: failureTone(failure), title: failure.message })
}

/* THE ONE NAME OF A COPY'S PLACE in a dialog title, an alt text and the unconfirmed-write toast: its place label,
   or its key when it is pooled. A copy whose place will not render has none to say, and its key is not one. */
function copyPlaceName(copy: SearchCopy): string {
  if (placeUnread(copy.place)) return PLACE_UNKNOWN
  return sayPlace(copy.place.label ?? copy.key)
}

/* A WRITE THAT GOT NO ANSWER MAY HAVE COMMITTED, so `unconfirmed` says it (from `server.ts`, given the card's name and the copy's place). Any other
   failure is the server's "no", and its own sentence stands. `action` leads to what the no-answer words name. */
function reportWrite(err: unknown, place: string, name: string | null, unconfirmed: (name: string, place: string) => Unconfirmed, action?: { label: string; onPress: () => void }): void {
  const failure = describeFailure(err)
  if (!gotNoAnswer(err)) {
    report(failure)
    return
  }
  const said = unconfirmedSaid(failure, () => unconfirmed(name ?? 'This card', place))
  toast({ kind: 'refusal', tone: failureTone(failure), title: said.title, body: said.body, action })
}

/* ONE OWNER-SIDE VIEW OF STORED CARDS (D31), SEEN TWO WAYS: the walk, card by card, and the
   shelf, every box from above with its sections as blocks that move (D264). Which one is in the
   URL (`?view=shelf`, D285), so a reload keeps it. */
export function Inventory() {
  const [view, setView] = useViewParam('view', 'walk')
  const onView = useCallback((next: InventoryView) => setView(next), [setView])
  return view === 'shelf' ? <BoxShelf onView={onView} /> : <InventoryWalk view={view === 'sets' ? 'sets' : 'walk'} onView={onView} />
}

/* THE WALK, AND THE OWNER'S "BY SET" VIEW OF THE SAME CARDS (D293), which shares this
   page and its header: `?view=sets` swaps the box walk for `InventorySets` inside the one
   `<Page>`. The Shelf (D264) is `?view=shelf` and draws its own page. One `view` key, three
   values, one switch (`ShelfSwitch`), so no two views can claim the same URL. */
function InventoryWalk({
  view,
  onView,
}: {
  readonly view: 'walk' | 'sets'
  readonly onView: (next: InventoryView) => void
}) {
  const [selected, setSelected] = useState<Row | null>(null)
  const [boxRecords, setBoxRecords] = useState<readonly BoxRecord[]>([])
  const [listings, setListings] = useState<Readonly<Record<string, Listing>>>(NO_LISTINGS)
  const layouts = useMemo(
    () => (boxRecords.length === 0 ? NO_LAYOUTS : layoutsOf(boxRecords)),
    [boxRecords],
  )

  /* Walk to a copy — the one thing this screen asks the walk to do. A counter beside the key
   * so the same copy can be asked for twice.
   *
   * `box` RIDES ALONG SINCE D192: `BoxBrowse`'s own `rows`
   * holds only the box already on screen, so it can no longer find an OTHER box's copy by
   * scanning `rows` for the key the way it used to when `rows` held the whole store. This
   * screen's own copies list already knows the target's box (`SearchCopy.place.box`, off
   * `CopiesFor`'s own `useSearch()`), so it is handed over rather than re-derived. */
  const [goTo, setGoTo] = useState<WalkTo | null>(null)
  /* `from` makes it a follow: the walk moves only if it still stands on one of those places. */
  const goToCard = useCallback((key: string, box: number | null, from?: WalkTo['from']) => setGoTo((asked) => ({ key, at: (asked?.at ?? 0) + 1, box, from })), [])
  const walkTo = useCallback(
    (copy: SearchCopy) => goToCard(copy.key, copy.place.located === false ? null : copy.place.box),
    [goToCard],
  )
  /* A name for the walk to search: the way on where a card's moves cannot be followed. */
  const [searchAsked, setSearchAsked] = useState<{ readonly text: string; readonly at: number } | null>(null)
  /* By Set unmounts the walk, and the walk drawn after it would play the last walk-to and search again (D313). */
  useEffect(() => {
    if (view !== 'sets') return
    setGoTo(null)
    setSearchAsked(null)
  }, [view])

  /* THE RE-READ TRIGGER the walk, the copies panel and the counts read on. `afterWrite` bumps it after every write on
     this screen, whatever the write came to (D73), through the registration below. */
  const [reloads, setReloads] = useState(0)
  useRereadOnWrite(async () => setReloads((n) => n + 1))

  /* The copy waiting on a retire panel, or null. A retirement without a reason is refused, so
   * the four reason buttons ARE the confirm. */
  const [retiring, setRetiring] = useState<SearchCopy | null>(null)
  /* The copy waiting on the move panel, or null (UX-244). */
  const [moving, setMoving] = useState<SearchCopy | null>(null)
  /* The open dialog's copy, read after the Move answers: a dialog closed while the write was out gets a toast. */
  const movingRef = useRef(moving)
  movingRef.current = moving
  /* A refused Move, kept on the dialog where it was pressed. Cleared whenever the panel opens or closes. */
  const [moveRefused, setMoveRefused] = useState<MoveRefusal | null>(null)

  /* One write in flight at a time, by copy key. */
  const [busyKey, setBusyKey] = useState<string | null>(null)

  /* Receipts — sales and retirements — still inside their undo window, newest first. */
  const [receipts, setReceipts] = useState<Receipt[]>([])
  /* THE STANDING RECEIPTS, kept in step as they change rather than as the screen redraws: a press that waits in the line
     reads them when its turn comes, which can be before the next draw. */
  const receiptsRef = useRef<Receipt[]>([])
  const commitReceipts = useCallback((next: (held: Receipt[]) => Receipt[]) => {
    receiptsRef.current = next(receiptsRef.current)
    setReceipts(receiptsRef.current)
  }, [])

  /* Copies this screen has sold or retired and the wire has not caught up with yet. */
  const [sold, setSold] = useState<string[]>([])
  const [retired, setRetired] = useState<string[]>([])

  /* THE COPIES THAT HAVE LEFT SINCE THE ORDER ON SCREEN WAS TAKEN (`frozenRank.ts`).
   *
   * Not a second overlay on top of `sold`/`retired`: those two are OPTIMISM, cleared the moment
   * the re-read agrees with them, and they exist so a press shows its own result before the wire
   * catches up. This is MEMORY, and it outlives the re-read on purpose — it is what lets every
   * ranking under a query go on computing the order it was computing before the press.
   *
   * It is held here rather than in either list because ONE PRESS MAKES BOTH OF THEM STALE and
   * one press must clear both: the copies list and the box rail rank the same departure two
   * ways, and two freezes released by two controls is the owner pressing twice to stop one
   * list moving. */
  const [frozen, setFrozen] = useState<FrozenRank>(RANK_IS_CURRENT)
  const holdRank = useCallback((key: string) => {
    setFrozen((held) => (held.has(key) ? held : new Set(held).add(key)))
  }, [])
  const releaseRank = useCallback((key: string) => {
    setFrozen((held) => {
      if (!held.has(key)) return held
      const next = new Set(held)
      next.delete(key)
      return next
    })
  }, [])
  /* THE RE-RANK, and the only way the order ever moves under a standing query. Also what a new
     query gets: a fresh answer has not been worked down yet, so there is nothing to hold still —
     `BoxBrowse` calls this when the searchbox changes. Identity-stable when already current, so
     the walk's own effect cannot loop on it. */
  const rerank = useCallback(() => {
    setFrozen((held) => (held.size === 0 ? held : RANK_IS_CURRENT))
  }, [])

  /* The copy the walk is pointing at, as the search knows it — for the phone's action bar,
   * which is its one reader since D119 deleted the location card. */
  const [currentCopy, setCurrentCopy] = useState<SearchCopy | null>(null)
  /* THE SELECTED CARD'S SEARCH GROUP, lifted from `CopiesPanel` so the band above the photograph
     can draw its figures (card-detail spec). It is the same group the copies list draws, so the
     figures and the rows cannot disagree. */
  const [heroGroup, setHeroGroup] = useState<SearchGroup | null>(null)
  /* The copies search is still asking for the selected card: the band holds its figures column. */
  const [heroPending, setHeroPending] = useState(false)
  const [heroNote, setHeroNote] = useState<ReactNode>(null)

  /* The toast standing for each receipt, by copy key, so an undo from the row can take it down. */
  const toasts = useRef<Map<string, number>>(new Map())
  /* The toast of a move's Undo that did not go through, by the same key. One stands at a time, and it goes with its
     receipt, so no old "Try Again" stands beside the answer or reaches a later write on the key. */
  const undoFailures = useRef<Map<string, { readonly id: number; readonly unread: boolean }>>(new Map())
  const dropUndoFailure = useCallback((key: string) => {
    const standing = undoFailures.current.get(key)
    if (standing === undefined) return
    dismissToast(standing.id)
    undoFailures.current.delete(key)
  }, [])

  /* A toast posted once the screen is gone has no press (`placeToasts`). */
  const onScreen = useRef(true)
  useEffect(() => {
    onScreen.current = true
    return () => {
      onScreen.current = false
      for (const [id, told] of placeToasts) if (told.here) dismissToast(id)
    }
  }, [])
  const cardsMoved = useCallback((keys: readonly string[], cid = '') => {
    for (const [id, told] of placeToasts) {
      if (keys.includes(told.key) || (cid !== '' && told.cid === cid)) dismissToast(id)
    }
  }, [])

  /* What the open orders still owe, re-read with every write. A read that fails drops the claims and says so: a
     copy with no mark reads as free to sell. */
  const [wanted, setWanted] = useState<ReadonlyMap<string, CopyClaim>>(NOBODY)
  const [ordersFailure, setOrdersFailure] = useState<Failure | null>(null)
  const [ordersAsked, setOrdersAsked] = useState(0)
  const [ordersBusy, setOrdersBusy] = useState(false)
  /* The claims a read last drew, for the return read to compare with. Null before one lands and after one fails. */
  const claimsDrawn = useRef<ReadonlyMap<string, CopyClaim> | null>(null)
  useEffect(() => {
    let live = true
    const settle = (claims: ReadonlyMap<string, CopyClaim>, failed: Failure | null) => {
      claimsDrawn.current = failed === null ? claims : null
      setWanted(claims)
      setOrdersFailure(failed)
      setOrdersBusy(false)
    }
    getOrders()
      .then((payload) => {
        if (live) settle(claimsBySku(payload.orders), null)
      })
      .catch((err: unknown) => {
        const why = describeFailure(err)
        if (live && why.code !== 'aborted') settle(NOBODY, why)
      })
    return () => {
      live = false
    }
  }, [reloads, ordersAsked])
  /* THE RETURN READ of the orders, beside the copies' own (`changedElsewhere.tsx`, D313): without it a copy that an
     order fetched elsewhere wants reads as free. */
  useChangedElsewhere(async (atPress) => {
    const held = claimsDrawn.current
    if (held === null) return null
    /* On the return a failed orders read says nothing and leaves the marks: a throw would hide a change the other reads
       found. At the press it throws, so the press draws every answer or none. */
    const payload = await getOrders().catch((err: unknown) => {
      if (atPress) throw err
      return null
    })
    if (payload === null) return null
    const fresh = claimsBySku(payload.orders)
    if (claimsDrawn.current !== held || JSON.stringify([...fresh]) === JSON.stringify([...held])) return null
    return () => {
      if (claimsDrawn.current !== held) return
      claimsDrawn.current = fresh
      setWanted(fresh)
    }
  })
  const askOrders = useCallback(() => {
    setOrdersBusy(true)
    setOrdersAsked((n) => n + 1)
  }, [])
  /* A failed read of the orders runs again by itself when the server is back. `NOBODY` with no failure is the read
     not yet answered. */
  useReadAgainWhenServerBack([
    { failure: ordersFailure, out: ordersBusy || (wanted === NOBODY && ordersFailure === null), retry: askOrders },
  ])
  const ordersUnread = useMemo(
    () => (ordersFailure === null ? null : { failure: ordersFailure, busy: ordersBusy, onRetry: askOrders }),
    [ordersFailure, ordersBusy, askOrders],
  )

  /* Escape closes the retire panel. */
  useScreenKeys(
    (event) => {
      if (retiring !== null && event.key === 'Escape') setRetiring(null)
    },
    { repeats: true, inFields: true },
  )

  const doUndoRef = useRef<(receipt: Receipt, byKey?: boolean) => void>(() => {})

  /* Show Card walks to the card and then brings its own row into view: on a card with many copies that row is far down
     the list, and the Move buttons in view belong to other copies. */
  const standingCopy = useRef<string | null>(null)
  standingCopy.current = currentCopy?.key ?? null
  /* A toast keeps the press it was posted with, so the view it is pressed on is read from here. */
  const standingView = useRef(view)
  standingView.current = view
  /* `asks` picks the card whose row is wanted. `standing` is the card the walk stood on at the press. It is null for a
     press on By Set, where there is no walk yet: the card the new walk lands on first then takes that place. */
  /* `walkPress`: the row is brought only where it cannot all be seen, and only the panel's own scrollers move. */
  const showRow = useRef<{ readonly asks: (copy: SearchCopy) => boolean; standing: string | null; readonly walkPress?: boolean } | null>(null)
  const showCard = useCallback(
    (key: string, box: number) => {
      const fromSets = standingView.current === 'sets'
      showRow.current = { asks: (copy) => copy.key === key, standing: fromSets ? null : standingCopy.current }
      if (fromSets) {
        /* The last walk's copy is not on screen, so it is no sign of where the new walk stands. */
        setCurrentCopy(null)
        onView('walk')
      }
      goToCard(key, box)
    },
    [goToCard, onView],
  )
  /* A By Set tile opens the walk through the address. Its press is a walk press: the panel's own list brings the card's
     row, and the page stays at the card's name and photo. */
  const showTile = useCallback((cid: string) => {
    showRow.current = { asks: (copy) => copy.cid === cid, standing: null, walkPress: true }
    setCurrentCopy(null)
  }, [])
  /* A press on another row of the walk list asks for that card's own copy row, where Mark Sold and Move are. */
  const pressRow = useCallback((key: string) => {
    showRow.current = key === standingCopy.current ? null : { asks: (copy) => copy.key === key, standing: standingCopy.current, walkPress: true }
  }, [])
  useEffect(() => {
    const asked = showRow.current
    if (asked === null || currentCopy === null) return
    if (asked.asks(currentCopy)) {
      const row = document.querySelector('.inventory-detail .card-locations-rows [aria-current="true"]')
      if (!(row instanceof HTMLElement)) return
      showRow.current = null
      if (asked.walkPress === true && whollyInView(row)) return
      /* The panel's own list scrolls first, with the row at its head: a list that scrolls snaps to row heads, so any other
         place is pulled to a neighbor's head and can cut this row. Then the page moves only for a row that is still cut by
         more than a quarter, and only as far as that cut: the last rows cannot reach the head, and centering one takes the
         card's name and photo off the screen. Where the list has no scroll of its own, as at 820 wide, the page holds the
         rows, and any cut may hide the row's Move button. */
      scrollWithin(row, row.closest<HTMLElement>('.inventory-detail'), 'start')
      /* A walk press never moves the page: a page scroll takes the card's name and photo off the screen. */
      if (asked.walkPress === true) return
      const list = row.closest<HTMLElement>('.card-locations-rows')
      const listScrolls = list !== null && list.scrollHeight > list.clientHeight + 1
      const at = row.getBoundingClientRect()
      const cut = Math.max(0, -at.top) + Math.max(0, at.bottom - window.innerHeight)
      if (cut > (listScrolls ? at.height / 4 : 1)) row.scrollIntoView({ block: listScrolls ? 'nearest' : 'center' })
    } else if (asked.standing === null) {
      asked.standing = currentCopy.key
    } else if (currentCopy.key !== asked.standing && currentCopy.key === selected?.key) {
      /* The person went to another card. A new box's landing row, reported for one render on the way, is not the walk's. */
      showRow.current = null
    }
  }, [currentCopy, goTo, selected])

  /* Says where a card is that a press could not reach, with Show Card while this screen stands. */
  const tellWhere = useCallback(
    (key: string, box: number, cid: string, title: string, body: string) => {
      const action = onScreen.current ? { label: 'Show Card', onPress: () => showCard(key, box) } : undefined
      const id = toast({ kind: 'refusal', tone: 'warn', title, body, action })
      placeToasts.set(id, { key, cid, here: onScreen.current })
      return id
    },
    [showCard],
  )

  /* A press refused because the card was sold or retired, with no Undo of it on a row. `from` is the place the
     pressed copy was drawn at, said first. */
  const tellLeft = useCallback(
    (how: 'sold' | 'retired', at: { readonly key: string; readonly box: number }, cid: string, title: string, from: string | null, saleOwed = false) => {
      const said = leftSentence(how, onScreen.current, saleOwed)
      return tellWhere(at.key, at.box, cid, title, from === null ? said : receiptBody(from, said))
    },
    [tellWhere],
  )

  /* A COPY A REFUSAL SAYS HAS LEFT OFFERS NO SALE OR RETIREMENT until the store is read again. The set holds the very
     rows that were pressed, and the next read draws new ones. */
  const [goneCopies, setGoneCopies] = useState<ReadonlySet<SearchCopy>>(() => new Set())
  const holdGone = useCallback((copy: SearchCopy) => setGoneCopies((held) => new Set(held).add(copy)), [])

  /* A Move refused because a card left or moved: the toast names that card and leads there. The box sheet's Move is
     refused whole when one of its `picked` cards did, and the one-card dialog's when its copy moved. `box` names the
     box of a sheet's Move: its answer can land while another box is drawn. */
  const moveRefusedLeft = useCallback(
    (left: LeftCard, picked: number, drawn: string | null, box?: string) => {
      const key = `${left.box}/${left.index}`
      holdRank(key)
      const title =
        picked === 1
          ? `This press did not move ${left.name ?? 'this card'}.`
          : `This press moved no card${box === undefined ? '' : ` out of ${box}`}, because of ${left.name ?? 'a card with no name'}.`
      if (left.how !== 'moved') {
        tellLeft(left.how, { key, box: left.box }, left.cid, title, drawn === null ? null : sayPlace(drawn))
        return
      }
      const next = onScreen.current ? 'Show the card' : 'Search for the card'
      tellWhere(key, left.box, left.cid, title, `It has already moved. ${next} to see where it is.`)
    },
    [holdRank, tellLeft, tellWhere],
  )

  const searchCard = useCallback(
    (text: string) => {
      if (standingView.current === 'sets') onView('walk')
      setSearchAsked((held) => ({ text, at: (held?.at ?? 0) + 1 }))
    },
    [onView],
  )

  const movedWhere = useMovedWhere(selected, reloads, showCard, searchCard)

  /* THE SCREEN'S WRITE LINE (D329). Every write goes through it, so a press that must wait for the write in flight is
     queued behind it. Mark sold, Retire and Move stay refused while a write is out (D57); only an Undo queues. */
  const inLine = useCallback((what: 'sale' | 'retirement' | 'move' | 'undo', run: () => Promise<void>): LineJob => queueWrite(run, { screen: LINE, what }), [])
  /** The Undo presses waiting for a write ahead of them, by the receipt each names, and the receipt whose Undo is out,
   *  so a second press of one queues nothing. */
  const undoWaiting = useRef<Map<Receipt, LineJob>>(new Map())
  const undoOut = useRef<Receipt | null>(null)
  /** The receipt whose Undo is waiting, and the write it waits for, for its control to draw the queued state. */
  const [queued, setQueued] = useState<{ readonly key: string; readonly ahead: string } | null>(null)

  /** Newest first, and a second write against one position replaces its receipt. Every
   *  receipt is also a toast — with its Undo where there is one, and its note where there is
   *  not. */
  const remember = useCallback((receipt: Receipt) => {
    commitReceipts((held) => [receipt, ...held.filter((standing) => standing.key !== receipt.key)])
    const previous = toasts.current.get(receipt.key)
    if (previous !== undefined) dismissToast(previous)
    dropUndoFailure(receipt.key)
    /* A toast's Undo reaches only the newest reversible write (`docs/specs/undo.md` §3): every receipt before this one
       stops offering it, and its label keeps its box so no toast moves (D313). A receipt with no Undo is not a write
       to reverse, so it takes nothing from the ones before it. */
    if (receipt.canUndo) for (const [key, older] of toasts.current) if (key !== receipt.key) clearToastAction(older)
    const toastId = { current: 0 }
    const id = toast({
      kind: receipt.canUndo ? 'receipt' : 'status',
      icon: receipt.kind === 'sale' ? 'check' : receipt.kind === 'move' ? 'package' : 'archive',
      title: receipt.said,
      body: receiptBody(namedPlace(receipt.name, receipt.place), receipt.note),
      ttlMs: UNDO_WINDOW_MS,
      action: receipt.canUndo ? { label: 'Undo', onPress: () => doUndoRef.current(receipt) } : undefined,
      extra:
        receipt.takeOff === undefined ? undefined : (
          <TakeOffLine at={cardAim(receipt)} name={receipt.takeOff.name} start={receipt.takeOff.state} toastId={toastId} />
        ),
    })
    toastId.current = id
    toasts.current.set(receipt.key, id)
  }, [commitReceipts, dropUndoFailure])

  const sellNow = useCallback(
    async (copy: SearchCopy) => {
      if (busyKey !== null) return
      setBusyKey(copy.key)
      setRetiring(null)
      markFreshSale(copy.key)

      const seat = {
        key: copy.key,
        ...cardAim({ box: copy.place.box, index: copy.place.index, cid: copy.cid }),
        name: selected?.card.name ?? null,
        place: placeSaid(copy.place, copy.key),
      }
      try {
        const sale = await afterWrite(async () => {
          try {
            return await markSold(cardAim(seat))
          } catch (err) {
            /* A SALE THAT GOT NO ANSWER MAY HAVE COMMITTED, AND ANOTHER DEVICE'S SALE OR RETIREMENT HAS: either way the
               re-read `afterWrite` starts next brings the departure back. The row is held first, so that read cannot
               fold it away under a search (D313, D181), and the refused press still has a row to return focus to.
               Any other refusal wrote nothing and holds nothing. */
            const code = refusalCode(err)
            if (gotNoAnswer(err) || code === ALREADY_SOLD || code === CARD_RETIRED) holdRank(copy.key)
            throw err
          }
        }, 'sale')
        const reversible = canTakeBack(sale)
        setSold((held) => (held.includes(copy.key) ? held : [...held, copy.key]))
        holdRank(copy.key)
        remember({
          ...seat,
          kind: 'sale',
          stateAt: sale.card?.state_at,
          said: 'Marked sold',
          canUndo: reversible,
          note: [renumberNote(copy.place), reversible ? null : NO_UNDO].filter(Boolean).join(' ') || null,
        })
      } catch (err) {
        clearFreshSale(copy.key)
        if (refusedAsGone(refusalCode(err))) holdGone(copy)
        if (refusalCode(err) === ALREADY_SOLD) {
          setSold((held) => (held.includes(copy.key) ? held : [...held, copy.key]))
          /* ANOTHER DEVICE SOLD IT, AND THE ROW STILL MAY NOT MOVE. The re-read is about to
             bring the departure back whatever this screen wrote, so the order has gone stale
             here exactly as it would have on a sale of its own. */
          holdRank(copy.key)
          remember({
            ...seat,
            kind: 'sale',
            said: 'Already sold',
            canUndo: false,
            note: 'Another device sold this copy first, so nothing was written here.',
          })
          return
        }
        const how = LEFT_BY.get(refusalCode(err))
        if (how !== undefined) {
          tellLeft(how, { key: copy.key, box: copy.place.box }, seat.cid, `This press did not mark ${seat.name ?? 'this card'} sold.`, drawnPlace(copy), true)
          return
        }
        reportWrite(err, copyPlaceName(copy), selected?.card.name ?? null, unconfirmedSale)
      } finally {
        setBusyKey(null)
      }
    },
    [busyKey, remember, holdRank, holdGone, selected, tellLeft],
  )

  /* D57: one write at a time. A press while a write is out, or while an Undo waits for it, is refused and sends nothing. */
  const lineBusy = useCallback(() => writeOut(LINE) !== null || undoWaiting.current.size > 0, [])

  const doSell = useCallback((copy: SearchCopy) => (lineBusy() ? Promise.resolve() : inLine('sale', () => sellNow(copy)).done), [inLine, sellNow, lineBusy])

  /* The sibling write (D26), shaped move for move on `doSell`. */
  const retireNow = useCallback(
    async (copy: SearchCopy, reason: RetireReason) => {
      if (busyKey !== null) return
      setBusyKey(copy.key)
      setRetiring(null)

      const seat = {
        key: copy.key,
        ...cardAim({ box: copy.place.box, index: copy.place.index, cid: copy.cid }),
        name: selected?.card.name ?? null,
        place: placeSaid(copy.place, copy.key),
      }
      try {
        const result = await afterWrite(async () => {
          try {
            return await retireCard(cardAim(seat), reason)
          } catch (err) {
            /* AS THE SALE: a retire that got no answer may have committed, and another device's sale has, so the re-read
               `afterWrite` starts next brings the departure back. The row is held first, so that read cannot fold it
               away under a search (D313, D181). */
            const code = refusalCode(err)
            if (gotNoAnswer(err) || code === ALREADY_SOLD || code === CARD_RETIRED) holdRank(copy.key)
            throw err
          }
        })
        const reversible = canTakeBack(result)
        setRetired((held) => (held.includes(copy.key) ? held : [...held, copy.key]))
        holdRank(copy.key)
        remember({
          ...seat,
          kind: 'retirement',
          said: `Retired: ${reasonWord(reason)}`,
          canUndo: reversible,
          note: [renumberNote(copy.place), reversible ? null : NO_UNDO].filter(Boolean).join(' ') || null,
          takeOff: result.take_off ? { name: selected?.card.name ?? 'this card', state: result.take_off } : undefined,
        })
      } catch (err) {
        if (refusalCode(err) === ALREADY_SOLD || refusedAsGone(refusalCode(err))) holdGone(copy)
        if (refusalCode(err) === ALREADY_RETIRED) {
          setRetired((held) => (held.includes(copy.key) ? held : [...held, copy.key]))
          holdRank(copy.key)
          remember({
            ...seat,
            kind: 'retirement',
            said: 'Already retired',
            canUndo: false,
            note: 'Another device retired this copy first, so nothing was written here.',
          })
          return
        }
        /* A retire of a sold card is refused `already_sold`. */
        const how = refusalCode(err) === ALREADY_SOLD ? 'sold' : LEFT_BY.get(refusalCode(err))
        if (how !== undefined) {
          tellLeft(how, { key: copy.key, box: copy.place.box }, seat.cid, `This press did not retire ${seat.name ?? 'this card'}.`, drawnPlace(copy))
          return
        }
        reportWrite(err, copyPlaceName(copy), selected?.card.name ?? null, (name, place) => unconfirmedCopyWrite('retirement', name, place, ROW_CONTROL_SEEN.retire))
      } finally {
        setBusyKey(null)
      }
    },
    [busyKey, remember, holdRank, holdGone, selected, tellLeft],
  )

  const doRetire = useCallback((copy: SearchCopy, reason: RetireReason) => (lineBusy() ? Promise.resolve() : inLine('retirement', () => retireNow(copy, reason)).done), [inLine, retireNow, lineBusy])

  /* D83's third door, for one copy (UX-244). UN-14 (`docs/specs/undo.md` §11.1, D28/D57
   * amended 2026-09-25): the move gets the same fast path a sale does — `remember` folds it
   * into the SAME receipt list, so `U` and the toast's own Undo reach whichever write, sale,
   * retirement or move, was pressed last. `undoMove` is aimed at the TOMBSTONE (the source
   * `box`/`index` this call sent), never the new one — the card comes back to its own index,
   * and nothing else in either box moves.
   *
   * THE OWNER'S RULING, NO AUTO DEFAULT (D300): the section is the
   * caller's own pick, never omitted. A refusal wrote nothing, so the dialog stays open with
   * one plain sentence that says why and what to press (`moveRefusal`). */
  const moveNow = useCallback(
    async (copy: SearchCopy, toBox: number, section: MoveSection, sectionLabel: string) => {
      if (busyKey !== null) return
      setBusyKey(copy.key)
      const seat = { key: copy.key, ...cardAim({ box: copy.place.box, index: copy.place.index, cid: copy.cid }) }
      const origin = boxRecords.find((record) => record.box === copy.place.box)
      const div = origin?.sections_detail.find((detail) => detail.section === copy.place.section)?.div
      const aim = div && origin?.layout_token ? { div, layoutToken: origin.layout_token } : null
      setMoveRefused(null)
      try {
        const result = await afterWrite(async () => {
          try {
            return await moveCard(cardAim(seat), toBox, section)
          } catch (err) {
            /* AS THE SALE: a move that got no answer may have committed, and a sale or retirement made elsewhere has
               (D313, D181). */
            if (gotNoAnswer(err) || LEFT_BY.has(refusalCode(err)) || cardThatLeft(err) !== null) holdRank(copy.key)
            throw err
          }
        })
        setMoving(null)
        holdRank(copy.key)
        cardsMoved([seat.key], seat.cid)
        const where = boxRecords.find((record) => record.box === toBox)?.name ?? UNNAMED_BOX
        const landed = result.card.place?.label ?? null
        remember({
          ...seat,
          name: selected?.card.name ?? null,
          place: sayPlace(landed ?? copy.place.label ?? PLACE_UNKNOWN),
          kind: 'move',
          said: `Moved to ${where}`,
          canUndo: true,
          note: renumberNote(copy.place),
          move: {
            current: cardAim({ box: result.new_box, index: result.new_index, cid: result.card.cid }),
            aim,
            from: origin?.name ?? UNNAMED_BOX,
            to: where,
          },
        })
      } catch (err) {
        if (refusedAsGone(refusalCode(err))) holdGone(copy)
        const how = LEFT_BY.get(refusalCode(err))
        if (how !== undefined) {
          /* No section can take a card that left, so the dialog goes, and the toast leads to the card. */
          setMoving(null)
          tellLeft(how, { key: copy.key, box: copy.place.box }, seat.cid, `This press did not move ${selected?.card.name ?? 'this card'}.`, drawnPlace(copy))
          return
        }
        /* The card moved elsewhere, and the server names where it stands. Where the move links lead to no card it
           names none, and the dialog says the card moved. */
        const left = cardThatLeft(err)
        if (left !== null) {
          setMoving(null)
          moveRefusedLeft(left, 1, drawnPlace(copy))
          return
        }
        if (!gotNoAnswer(err) && movingRef.current?.key === copy.key) {
          setMoveRefused(moveRefusal(describeFailure(err), sectionLabel))
          return
        }
        reportWrite(err, copyPlaceName(copy), selected?.card.name ?? null, unconfirmedCopyMove)
      } finally {
        setBusyKey(null)
      }
    },
    [busyKey, holdRank, holdGone, boxRecords, remember, selected, cardsMoved, tellLeft, moveRefusedLeft],
  )

  const doMove = useCallback(
    (copy: SearchCopy, toBox: number, section: MoveSection, sectionLabel: string) => (lineBusy() ? Promise.resolve() : inLine('move', () => moveNow(copy, toBox, section, sectionLabel)).done),
    [inLine, moveNow, lineBusy],
  )

  /* A spent receipt goes with its toast, so no Undo and no `U` offers its write again. */
  const dropReceipt = useCallback(
    (key: string) => {
      commitReceipts((held) => held.filter((standing) => standing.key !== key))
      const standing = toasts.current.get(key)
      if (standing !== undefined) {
        dismissToast(standing)
        toasts.current.delete(key)
      }
      dropUndoFailure(key)
    },
    [commitReceipts, dropUndoFailure],
  )

  /* A MOVE FROM THE BOX SHEET is a newer write on each card it takes, and it posts no receipt to stand over theirs. So
     their receipts are spent, and no Undo, Try Again or `U` takes that move back. The card's capture id names it, or its
     place where this screen never read one. `sheetTook` lets a press already in the line say that it undid nothing. */
  const sheetTook = useRef(new WeakSet<Receipt>())
  const sheetMoved = useCallback(
    (taken: readonly MovedCard[]) => {
      for (const card of taken) cardsMoved([card.key], card.cid)
      for (const receipt of receiptsRef.current) {
        const at = receipt.move?.current
        const places = [receipt.key, at === undefined ? receipt.key : `${at.box}/${at.index}`]
        if (!taken.some((card) => (card.cid === '' ? places.includes(card.key) : card.cid === receipt.cid))) continue
        sheetTook.current.add(receipt)
        dropReceipt(receipt.key)
      }
    },
    [cardsMoved, dropReceipt],
  )

  /* A move's Undo that did not go through and can still be pressed. The press on this toast is the one a touch screen
     has, and it reaches this receipt whatever newer receipt stands. `gone` is the next step where the screen is gone
     and the toast has no press. */
  const keepUndo = useCallback(
    (receipt: Receipt, failure: Failure, title: string, body?: string, gone?: string, more?: typeof SAYS_BOXES_UNREAD | { readonly extra: ReactNode }) => {
      dropUndoFailure(receipt.key)
      const here = onScreen.current
      const action = here ? { label: 'Try Again', onPress: () => doUndoRef.current(receipt) } : undefined
      const said = here ? body : [body, gone].filter((line) => line !== undefined).join(' ')
      /* With no press it cannot speak for a failed read: the next screen's own toast does, with its Try Again. */
      const id = toast({ kind: 'refusal', tone: failureTone(failure), title, body: said, action, ...(here ? more : undefined) })
      undoFailures.current.set(receipt.key, { id, unread: here && more === SAYS_BOXES_UNREAD })
      const at = receipt.move?.current
      placeToasts.set(id, { key: at === undefined ? receipt.key : `${at.box}/${at.index}`, cid: receipt.cid, here })
    },
    [dropUndoFailure],
  )
  const moveUndoFailed = useCallback(
    (receipt: Receipt, err: unknown) => {
      const failure = describeFailure(err)
      if (gotNoAnswer(err)) {
        const said = unconfirmedSaid(failure, () => unconfirmedMoveUndo(receipt.name ?? 'This card', receipt.place, onScreen.current))
        keepUndo(receipt, failure, said.title, said.body)
      } else if (isFinalUndoRefusal(failure) && !CLEARS_LATER.has(failure.code)) {
        /* The same press is refused every time. */
        dropReceipt(receipt.key)
        report(failure)
      } else {
        keepUndo(receipt, failure, failure.message, undefined, `This press did not move ${receipt.name ?? 'the card'}. Search for the card to see where it is.`)
      }
    },
    [keepUndo, dropReceipt],
  )

  const undoNow = useCallback(
    async (receipt: Receipt) => {
      setBusyKey(receipt.key)
      /* WHERE A MOVE'S UNDO PUT THE CARD BACK, off the server's own answer. `receipt.place` is where the move had put
       * it, so it never names a card that went back. A move back lands at a FRESH index in the origin box. */
      let movedBackTo: string | null = null
      try {
        if (receipt.kind === 'sale') await afterWrite(() => undoSale({ ...cardAim(receipt), state_at: receipt.stateAt }))
        else if (receipt.kind === 'retirement') await afterWrite(() => undoRetire(cardAim(receipt)))
        else {
          const result = await afterWrite(() => undoMove(cardAim(receipt)))
          const label = result.card.place?.label ?? null
          movedBackTo = label === null ? null : sayPlace(label)
        }
      } catch (err) {
        /* `not_sold` / `not_retired` / `not_moved` is success — the copy is not in the state
         * the press asked to leave. Anything else keeps the receipt standing, EXCEPT
         * `move_built_on` (UN-14): the ordinary reversal aims at the tombstone and refuses
         * once either box has changed again since — same reason `undoSale` refuses
         * `sale_built_on`. There is no separate route for the fix-after here, unlike a sale's
         * `saleStillHere`: `server.ts:moveCard`'s own doc comment names the remedy as an
         * ORDINARY `moveCard` again, aimed at the transplant's CURRENT position, back to the
         * box the receipt started from (`moveBack`). It lands at a fresh index there, never
         * the tombstoned one. */
        if (receipt.kind === 'move' && refusalCode(err) === MOVE_BUILT_ON && receipt.move !== undefined) {
          const { current, aim, from, to } = receipt.move
          const there = `${current.box}/${current.index}`
          const who = receipt.name ?? 'This card'
          /* The places the card has left. The walk follows it only from one of these, and stays where the person has
             taken it since (D313). */
          const left = [{ key: receipt.key, box: receipt.box }, { key: there, box: current.box }]
          try {
            const result = await moveBack(current, receipt, aim)
            if ('stays' in result) {
              /* The card did not move, and this receipt can never move it. The row the walk stands on is the old
                 record, where Move is refused, so the press shows the card where it is. */
              dropReceipt(receipt.key)
              const why = aim === null ? `Undo cannot put it back in ${from}.` : `The sections of ${from} changed, so Undo cannot put it back.`
              const next = onScreen.current ? 'Show the card, then use Move.' : 'Search for the card, then use Move.'
              const { box, index } = result.stays
              tellWhere(`${box}/${index}`, box, current.cid, `${who} stays in ${to}.`, `${why} ${next}`)
              setBusyKey(null)
              return
            }
            if ('unread' in result) {
              /* This toast stands for the failed read, so it is the one that names a full disk or a damaged store. */
              const unread = describeFailure(result.unread)
              const fault = storeFaultSentence(unread)
              const body = `Undo could not read your boxes, so nothing moved.${fault === null ? '' : ` ${fault}`}`
              keepUndo(receipt, unread, `${who} stays in ${to}.`, body, 'Search for the card, then use Move.', SAYS_BOXES_UNREAD)
              setBusyKey(null)
              return
            }
            if ('left' in result) {
              const key = `${result.at.box}/${result.at.index}`
              /* A card sold from this screen has its Undo on its own row, so the server's sentence stands and Try Again
                 works once that is pressed. A retired row holds no Undo, so a retired card is always led to. */
              if (result.left === 'sold' && receiptsRef.current.some((held) => held.kind === 'sale' && held.canUndo && held.key === key)) {
                moveUndoFailed(receipt, result.refused)
              } else {
                /* The receipt stays, and Try Again takes the move back once the card is brought back. Show Card stands
                   in the toast's text, where a press leaves the toast standing, so Try Again is still there after it. */
                const show = <ToastPress onPress={() => showCard(key, result.at.box)}>Show Card</ToastPress>
                keepUndo(receipt, describeFailure(result.refused), `This press did not move ${receipt.name ?? 'the card'}.`, leftSentence(result.left, onScreen.current), undefined, { extra: show })
              }
              setBusyKey(null)
              return
            }
            movedBackTo = result.card.label === undefined ? null : sayPlace(result.card.label)
            /* A card that slid before the press left a number this receipt never held. */
            goToCard(result.to, receipt.box, [...left, { key: result.moved, box: current.box }])
          } catch (remedyErr) {
            if (!CARD_LEFT.has(describeFailure(remedyErr).code)) {
              moveUndoFailed(receipt, remedyErr)
              setBusyKey(null)
              return
            }
            /* The card is not where the move put it. The store is read for where it is, so no place is guessed. A read
               that failed says nothing about where the card is: it may only have slid. */
            const stayed = `This press did not move ${receipt.name ?? 'the card'}.`
            let found: Trail
            try {
              const onward = await followMoves(there, current.cid)
              found = onward.end === 'lost' ? await followMoves(receipt.key, current.cid) : onward
            } catch (err) {
              keepUndo(receipt, describeFailure(err), stayed, 'Undo could not read where it is now.', 'Search for the card to see where it is.')
              setBusyKey(null)
              return
            }
            dropReceipt(receipt.key)
            if (found.end === 'deleted') {
              toast({ kind: 'refusal', tone: 'warn', title: `${who} is no longer in ${to}.`, body: 'This press moved nothing. The card was deleted.' })
              setBusyKey(null)
              return
            }
            if (found.end === 'lost') {
              const name = receipt.name
              const action = onScreen.current && name !== null ? { label: 'Search by Name', onPress: () => searchCard(name) } : undefined
              const next = action === undefined ? ' Search for the card to see where it is.' : ''
              const told = toast({ kind: 'refusal', tone: 'warn', title: stayed, body: `${CANNOT_FOLLOW}${next}`, action })
              placeToasts.set(told, { key: receipt.key, cid: current.cid, here: onScreen.current })
              setBusyKey(null)
              return
            }
            const at = found.card.place?.label ? sayPlace(found.card.place.label) : null
            if (found.end !== 'held') {
              tellLeft(found.end, found, current.cid, stayed, null)
            } else if (found.box === receipt.box && current.box !== receipt.box) {
              const told = toast({ kind: 'refusal', tone: 'warn', title: `${who} is already back in ${from}.`, body: at === null ? 'This press moved nothing.' : `It is at ${at}. This press moved nothing.` })
              placeToasts.set(told, { key: found.key, cid: current.cid, here: onScreen.current })
              goToCard(found.key, found.box, left)
            } else {
              tellWhere(found.key, found.box, current.cid, stayed, at === null ? 'The card has moved again.' : `It is at ${at} now.`)
            }
            setBusyKey(null)
            return
          }
        } else {
          const settled = receipt.kind === 'sale' ? NOT_SOLD : receipt.kind === 'retirement' ? NOT_RETIRED : NOT_MOVED
          if (refusalCode(err) !== settled) {
            if (receipt.kind === 'move') moveUndoFailed(receipt, err)
            else if (refusalCode(err) === SALE_CHANGED) {
              /* The card was sold again since, so that sale stands and this receipt is spent. */
              dropReceipt(receipt.key)
              const said = saleChangedSaid(receipt.name ?? 'This card', receipt.place)
              const again = () => {
                rereadNow()
                showCard(receipt.key, receipt.box)
              }
              toast({ kind: 'refusal', tone: 'warn', ...said, keep: true, action: onScreen.current ? { label: 'Show It Again', onPress: again } : undefined })
            } else if (receipt.kind === ('off' as string)) {
              /* A retired row holds no Undo, so the words name the card menu's press, and the toast leads to the card. */
              const show = onScreen.current ? { label: 'Show Card', onPress: () => showCard(receipt.key, receipt.box) } : undefined
              const reach = show === undefined ? 'Search for the card' : 'Show the card'
              reportWrite(err, receipt.place, receipt.name, (name, place) => unconfirmedMenuUndo(name, place, undefined, reach), show)
            } else reportWrite(err, receipt.place, receipt.name, unconfirmedSaleUndo)
            setBusyKey(null)
            return
          }
        }
      }
      dropReceipt(receipt.key)
      if (receipt.kind === 'sale') setSold((held) => held.filter((key) => key !== receipt.key))
      else if (receipt.kind === 'retirement') setRetired((held) => held.filter((key) => key !== receipt.key))
      /* THE COPY IS BACK, SO THE ORDER IS NO LONGER STALE BY IT. Releasing rather than leaving
         it held is what keeps the staleness figure a count of what actually left: an undone sale
         that went on being counted would offer a re-rank for a store that never moved. */
      releaseRank(receipt.key)
      toast({
        kind: 'ok',
        icon: 'undo',
        /* ONE VOCABULARY (UN-5, finding #15, the Opus review round, `docs/specs/undo.md`
         * §11.9): every reversal reads "<what it undid> undone", whether the write went
         * through the ordinary reversal route or, for a move, back through `moveCard`
         * itself (`moveBack`) — a distinction the operator has no reason to see. */
        title:
          receipt.kind === 'sale'
            ? 'Sale undone'
            : receipt.kind === 'retirement'
              ? 'Retirement undone'
              : 'Move undone',
        body: receipt.kind === 'move' ? (movedBackTo ?? `Back in ${receipt.move?.from ?? UNNAMED_BOX}.`) : namedPlace(receipt.name, receipt.place),
        ttlMs: 4000,
      })
      setBusyKey(null)
    },
    [releaseRank, dropReceipt, keepUndo, moveUndoFailed, goToCard, showCard, tellWhere, tellLeft, searchCard],
  )

  /* A PRESS OF U, OR OF AN UNDO OR A TRY AGAIN. It names one receipt, and that receipt is the act: a later write on the
     card takes the same key and is not it. When a write is out the press waits behind that write and says so at once: on
     the receipt's own Undo while that is drawn, else in a toast. A press on a named Undo is taken for nothing only while
     that receipt's Undo is out or waiting. `byKey` is `U`, which names no act, so any Undo out or waiting takes it for
     nothing (`docs/specs/undo.md` section 10). When its turn comes, a receipt that still stands is undone. One whose card
     a newer write has taken undoes nothing and says so. */
  const doUndo = useCallback(
    (receipt: Receipt, byKey = false) => {
      const ahead = writeOut(LINE)
      const waiting = undoWaiting.current.size > 0
      if (byKey && waiting) {
        toastOnce(UNDO_WAITING_TOAST)
        return
      }
      if (byKey && ahead === 'undo') return
      if (undoOut.current === receipt || undoWaiting.current.has(receipt)) return
      if (ahead !== null || waiting) {
        const behind = ahead ?? 'undo'
        /* A waiting Undo keeps its own queued state: a second one says so in its toast alone. */
        if (!waiting) setQueued({ key: receipt.key, ahead: behind })
        /* A move's place is where the move put the card, which it may have left already. So a move says no place. */
        const where = receipt.kind === 'move' ? undefined : namedPlace(receipt.name, receipt.place)
        if (waiting || !(receipt.kind === 'sale' && undoShownFor(receipt.key))) toast({ kind: 'status', icon: 'queued', title: sayQueued(behind), body: where })
      }
      /* Whether this receipt's toast that says the boxes are unread stands at the press. */
      const failed = undoFailures.current.get(receipt.key)
      const spokeForRead = failed !== undefined && failed.unread && toastStands(failed.id)
      const job = inLine('undo', async () => {
        undoWaiting.current.delete(receipt)
        setQueued((held) => (held?.key === receipt.key ? null : held))
        undoOut.current = receipt
        try {
          if (receiptsRef.current.includes(receipt)) await undoNow(receipt)
          else {
            /* Nothing is sent, so nothing reads the boxes again: a toast that went with this press spoke for no read. */
            if (spokeForRead) SAYS_BOXES_UNREAD.onLost()
            if (sheetTook.current.has(receipt) || receiptsRef.current.some((held) => held.key === receipt.key)) {
              /* A move's place is the slot the move put the card in, which the card may have left. So a move of a card
                 with no name says the box it came from. */
              const who = receipt.name ?? (receipt.move === undefined ? 'This card' : `The card moved from ${receipt.move.from}`)
              const changed = `${who} has changed since that ${receipt.kind}.`
              const body = receipt.kind === 'move' ? changed : receiptBody(receipt.place, changed)
              toast({ kind: 'refusal', tone: 'warn', title: 'This press undid nothing.', body })
            }
          }
        } finally {
          undoOut.current = null
        }
      })
      if (isQueued(job)) undoWaiting.current.set(receipt, job)
      /* A move back is several requests, and a reload between two of them leaves the card in the other box. */
      if (receipt.kind === 'move') {
        const release = holdUnload()
        void job.done.then(release)
      }
    },
    [inLine, undoNow],
  )
  doUndoRef.current = doUndo

  /* THE NEWEST RECEIPT STILL CARRYING AN UNDO — sale or retirement, whichever was pressed
   * last. `receipts` is already newest-first (`remember`), so the first one with `canUndo`
   * is the one `U` reaches. Read fresh every render; nothing about it needs a ref. */
  const newestUndoable = useMemo(() => receipts.find((receipt) => receipt.canUndo) ?? null, [receipts])

  /* THE SHARED HOOK (`docs/specs/undo.md` §11.3, UN-10) — one primitive for the newest
   * reversible write, in place of this screen's own listener. */
  useUndoHotkey(() => {
    const newest = receiptsRef.current.find((receipt) => receipt.canUndo)
    return newest === undefined ? null : () => doUndoRef.current(newest, true)
  })

  const soldKeys = useMemo(() => new Set(sold), [sold])
  const retiredKeys = useMemo(() => new Set(retired), [retired])

  /* WHETHER SOLD ROWS ARE WORTH SCROLLING PAST (D132). One control on the walk's status bar,
     one answer for the walk AND the copies list, remembered by this browser. */
  const [hideSold, setHideSold] = useState<boolean>(() => storedHideSold())
  const toggleHideSold = useCallback(() => {
    setHideSold((held) => {
      rememberHideSold(!held)
      return !held
    })
  }, [])

  /** EVERY sold row keeps its own Undo until it is BUILT ON (the owner's ruling: undo lasts
   *  "until it's built on" — the delta review round's own item 6, reversing finding #12's
   *  newest-only reading). Fulfillment's "Pulled today" list already works this way; this
   *  makes Inventory match it, rather than the other way round. `canUndo` is per-receipt and
   *  already false the instant a later write builds on it (a re-shoot, a section move, and
   *  so on) — `receipts` filters to that alone, never to rank. `U` and the toast still reach
   *  only the NEWEST one (`newestUndoable`, below): "newest-only" survives for the ONE fast
   *  path, not for which rows draw a control. */
  const undoableSales = useMemo(
    () => new Map(receipts.filter((r) => r.kind === 'sale' && r.canUndo).map((r) => [r.key, r] as const)),
    [receipts],
  )

  /* The press is the sale (D57). A retire panel standing over another copy is closed first. */
  const sell = useCallback(
    (copy: SearchCopy) => {
      setRetiring(null)
      void doSell(copy)
    },
    [doSell],
  )

  const undo = doUndo

  const openRetire = useCallback((copy: SearchCopy) => {
    setRetiring(copy)
  }, [])

  const openMove = useCallback((copy: SearchCopy) => {
    setMoveRefused(null)
    setMoving(copy)
  }, [])

  const actionFor = (copy: SearchCopy, primary: boolean): ReactNode => (
    <Action
      copy={copy}
      primary={primary}
      busyKey={busyKey}
      gone={goneCopies.has(copy)}
      queued={queued}
      soldKeys={soldKeys}
      retiredKeys={retiredKeys}
      undoableSales={undoableSales}
      undoKeyOn={newestUndoable?.key === copy.key}
      onSell={sell}
      onUndo={undo}
      onRetire={openRetire}
      onMove={openMove}
      moved={movedWhere}
    />
  )

  const detail =
    selected === null ? null : (
      <div className="inventory-detail">
        <CopiesPanel
          row={selected}
          layouts={layouts}
          listings={listings}
          wanted={wanted}
          ordersUnread={ordersUnread}
          reloadToken={reloads}
          busyKey={busyKey}
          soldKeys={soldKeys}
          onSell={sell}
          onGoTo={walkTo}
          onCurrent={setCurrentCopy}
          onGroup={setHeroGroup}
          onPending={setHeroPending}
          onNote={setHeroNote}
          renderAction={actionFor}
          hideSold={hideSold}
          frozen={frozen}
        />
      </div>
    )

  /* THE BAND'S FIGURES: only for the group that holds the selected card, so a stale group from the
     card the walk just left never labels the new one. */
  /* None for a moved card's old place: the move took the SKU with it, so its group's On Hand does not count the card
     that left. So the band draws no figures and holds no room for them: the record says `moved` from its first
     paint, and nothing lands later. */
  const movedRecord = selected?.card.state === 'moved'
  const figures: HeroFigures | null =
    movedRecord || heroGroup === null || selected === null || !heroGroup.copies.some((copy) => copy.key === selected.key)
      ? null
      : {
          group: heroGroup,
          listedAt: heroGroup.sku === null ? null : figureWrittenAt(listings[heroGroup.sku]),
          hidden: hiddenCopies(heroGroup, { soldKeys, hideSold, currentKey: selected.key, frozen }),
          cap: heroGroup.listable,
          /* HOW STALE THE ORDER IS, counted over the copies THIS card holds: `frozen` is the
             screen's, and a sentence saying `3 copies stale` would count somebody else's cards. */
          rerank: {
            /* A sale with no answer is held whether or not it saved, so only a held copy that has left counts. */
            say: stalenessSentence(
              heroGroup.copies.filter((copy) => frozen.has(copy.key) && (!isInBox(copy, soldKeys) || retiredKeys.has(copy.key))).length,
            ),
            onRerank: rerank,
          },
        }

  return (
    /* THE KIT'S PAGE (D275): the one h1 off the route, the one width and top gap. */
    <Page
      icon="box"
      /* NO SUBTITLE (owner, 2026-09-26: "let's eliminate even the subtitles"). The tab strip
         (`ShelfSwitch`) already names the view: List, Map or Sets. */
      /* THE ONE VIEW SWITCH (D264, D293): List, Map and Sets, the owner's labels. In
         the header's actions slot, beside the h1, so a switch moves nothing else (D313). */
      actions={<ShelfSwitch view={view} onView={onView} />}
      className="inventory"
    >
      {view === 'sets' ? (
        <InventorySets reloadToken={reloads} wanted={wanted} ordersUnread={ordersUnread} onOpenCard={showTile} />
      ) : (
      <BoxBrowse
        wanted={wanted}
        detail={detail}
        figures={figures}
        figuresPending={figures === null && heroPending && !movedRecord}
        figuresEmpty={figures === null && !heroPending && !movedRecord}
        figuresNote={figures === null && !heroPending && !movedRecord ? heroNote : null}
        movedWhere={movedWhere}
        onSelect={setSelected}
        onBoxes={setBoxRecords}
        onListings={setListings}
        onCardsMoved={sheetMoved}
        onCardLeft={moveRefusedLeft}
        onRowPress={pressRow}
        goTo={goTo}
        searchAsked={searchAsked}
        reloadToken={reloads}
        hideSold={hideSold}
        onHideSold={toggleHideSold}
        frozen={frozen}
        onQuery={rerank}
        actionBar={currentCopy === null || selected === null || currentCopy.key !== selected.key ? null : actionFor(currentCopy, true)}
      />
      )}

      {retiring === null ? null : (
        <RetirePanel
          copy={retiring}
          sections={layouts.get(retiring.place.box)}
          busy={busyKey !== null}
          onRetire={(reason) => void doRetire(retiring, reason)}
          onCancel={() => setRetiring(null)}
        />
      )}
      {moving === null ? null : (
        <MovePanel
          copy={moving}
          boxes={boxRecords}
          busy={busyKey !== null}
          refused={moveRefused}
          onPicked={() => setMoveRefused(null)}
          onMove={(toBox, section, sectionLabel) => void doMove(moving, toBox, section, sectionLabel)}
          onCancel={() => {
            setMoving(null)
            setMoveRefused(null)
          }}
        />
      )}
    </Page>
  )
}

/* EVERY COPY OF THE SELECTED CARD, AND WHERE EACH ONE SITS — D7's SKU -> positions map, drawn
 * for the one card the walk is pointing at. THE COPY IT IS POINTING AT IS ONE OF THE ROWS and
 * not a card above them (D119): it carries a `Viewing` marker and a neutral rail, and nothing
 * else separates it.
 *
 * `GET /search` stays the matcher and nothing here filters the inventory locally: the panel
 * asks with the card's own SKU, or its name when it has no SKU, and keeps the group whose
 * copies CONTAIN this row's store key. The search route carries three numbers the inventory
 * read does not — `on_hand`, `listed` and `cap`. It debounces, so holding an arrow key issues
 * one request when the hand stops.
 */
function CopiesPanel({
  row,
  layouts,
  listings,
  wanted,
  ordersUnread,
  reloadToken,
  busyKey,
  soldKeys,
  onSell,
  onGoTo,
  onCurrent,
  onGroup,
  onPending,
  onNote,
  renderAction,
  hideSold,
  frozen,
}: {
  row: Row
  layouts: ReadonlyMap<number, readonly SectionDetail[]>
  listings: Readonly<Record<string, Listing>>
  wanted: ReadonlyMap<string, CopyClaim>
  ordersUnread: OrdersUnread | null
  reloadToken: number
  busyKey: string | null
  soldKeys: ReadonlySet<string>
  onSell: (copy: SearchCopy) => void
  onGoTo: (copy: SearchCopy) => void
  onCurrent: (copy: SearchCopy | null) => void
  onGroup: (group: SearchGroup | null) => void
  onPending: (pending: boolean) => void
  /** The search's own warning, for the figures slot to draw. Null when there is none. */
  onNote: (note: ReactNode) => void
  renderAction: (copy: SearchCopy, primary: boolean) => ReactNode
  hideSold: boolean
  frozen: FrozenRank
}) {
  const { setQuery, results, loading, failure, reload, reread } = useSearch()
  useChangedElsewhere(reread)
  /* THE GLINT GATE: this card is in the top tenth of the store by market price. The cutoff is the
     server's (`held_market_cutoff` on the pricing read), so nothing here ranks anything. */
  const glint = inTopTenth(useMarketRead(row.card))

  const handle = skuOrName(row.card)

  useEffect(() => {
    setQuery(handle ?? '')
  }, [handle, setQuery])

  /* Re-ask on a write, and never on the first render. */
  const seen = useRef(reloadToken)
  /* The card's record as a write found it. The write outdates it until the box read answers with another: a correction
     moves the card to another SKU, so a search by the old one rightly does not return it. */
  const [beforeWrite, setBeforeWrite] = useState<Row['card'] | null>(null)
  useEffect(() => {
    if (seen.current === reloadToken) return
    seen.current = reloadToken
    setBeforeWrite(row.card)
    reload()
  }, [reloadToken, reload, row.card])
  const outdated = beforeWrite === row.card

  /* Matched by key, not by SKU: this row's own store key is in exactly one group. A move's record of an old place rides
     in that group and is no copy, so only its own pane draws it: a card's pane counts and lists no record. A record's
     pane is about the card that left, so it draws that one row and offers no other copy for a press. */
  const movedRecord = row.card.state === 'moved'
  const group = useMemo(() => {
    const found = results?.groups.find((candidate) => candidate.copies.some((copy) => copy.key === row.key)) ?? null
    return found === null
      ? null
      : { ...found, copies: found.copies.filter((copy) => (movedRecord ? copy.key === row.key : copy.state !== 'moved')) }
  }, [results, row.key, movedRecord])

  const settled = results !== null && results.query === (handle ?? '')

  /* THE LAST COPIES LIST, HELD WHILE THIS CARD'S OWN READ IS OUT (D313, class B). Keyed with the
     store key of the card it answered for, so the held list keeps its own `Viewing` row. */
  const answered = useMemo(() => (group === null ? null : { group, key: row.key }), [group, row.key])
  const heldCopies = useHeld(answered, group === null && handle !== null)

  /* B1: THE LOADER MUST GIVE UP. `settled` above asks whether the answer ON HAND matches the
     query ON HAND — a strict check the D313 comment above needs to avoid flashing a stale
     group. It says nothing about whether a fetch is actually running, so a query the server
     never echoes back correctly (measured: the shared route-sweep fixture's `/search` stub
     always answers `query: ''`) leaves `settled` false forever even after `loading` has gone
     back to false — `group === null && (loading || !settled)` then never turns false, and the
     kit's `aria-busy` `<Loading>` spins for good. `askedFor` remembers the handle a fetch was
     actually LAUNCHED for; once `loading` returns to false for that same handle, the fetch is
     over — settled or not — and there is nothing left to wait for. */
  const askedFor = useRef<string | null>(null)
  useEffect(() => {
    if (loading) askedFor.current = handle
  }, [loading, handle])
  const gaveUp = !outdated && !loading && askedFor.current === handle

  /* The copy the walk is pointing at, as the search knows it — or the lone copy when the
     search cannot reach it. */
  const lone = useMemo(() => (handle === null ? loneCopy(row) : null), [handle, row])
  const current = useMemo(
    () => (handle === null ? lone : settled && group !== null ? (group.copies.find((copy) => copy.key === row.key) ?? null) : null),
    [handle, lone, settled, group, row.key],
  )

  useEffect(() => {
    onCurrent(current)
  }, [current, onCurrent])

  /* The one-copy group, built only where the search cannot be asked. Null when the record
     carries no place at all, which is the one shape that has no copy to put in a group. */
  const solo = useMemo(() => (lone === null ? null : loneGroup(row, lone)), [row, lone])

  /* The card's own copy as a group, for the list while the search is out. Null when the record has no place. */
  const pending = useMemo(() => {
    const copy = loneCopy(row)
    return copy === null ? null : { ...loneGroup(row, copy), sku: row.card.sku }
  }, [row])

  /* WHAT THE LIST DRAWS: the answer, else the last list while this card's read is out, else the card's own copy. */
  const shown = group !== null ? { group, key: row.key } : (!gaveUp && heldCopies !== null ? heldCopies : pending === null ? null : { group: pending, key: row.key })

  const bandGroup = handle === null ? solo : group
  useEffect(() => {
    onGroup(bandGroup)
  }, [bandGroup, onGroup])

  const bandPending = handle !== null && group === null && !gaveUp && (outdated || loading || !settled)
  /* A LAYOUT EFFECT, SO THE PARENT'S FRAME HOLDS THE COLUMN FROM THE FIRST PAINT. A passive effect
     reports this after the card has painted without its figures column, and the column then adds
     itself and moves the photograph (D313). */
  useLayoutEffect(() => {
    onPending(bandPending)
  }, [bandPending, onPending])

  /* THE UNANSWERED SEARCH'S WARNING GOES TO THE FIGURES SLOT, which is reserved for it (D313). The copies
     slot keeps the card's own copy, which is still true. A search that failed says so itself, beside the copies. */
  const unanswered = group === null && gaveUp && failure === null
  useLayoutEffect(() => {
    onNote(
      unanswered ? (
        <Notice tone="warn" title="The search did not return this card's own row.">
          Reload the page. That usually settles it.
        </Notice>
      ) : null,
    )
  }, [unanswered, onNote])

  if (handle === null) {
    return (
      <section className="inventory-copies">
        {solo === null ? null : (
          <CardLocations
            group={solo}
            persona="owner"
            sections={layouts}
            currentKey={row.key}
            mark={markFor(row.card.game, row.card.rarity)}
            glint={glint}
            /* No SKU, so no listing record and nothing to be the age OF. */
            listedAt={null}
            claims={wanted}
            ordersUnread={ordersUnread}
            /* NO `onGoTo`, and that is D45 rather than an omission: the only copy in this group
               is the one the walk is standing on, and a walk-to on it goes nowhere. */
            onSell={onSell}
            busyKey={busyKey}
            soldKeys={soldKeys}
            renderAction={(copy) => renderAction(copy, false)}
          />
        )}
        {/* KEPT, AND UNDER THE GROUP RATHER THAN DELETED. The panel above answers "where is it
            and what can I do with it"; this answers "why is there only one row and no listing
            figures", which is context for the thing above it and reads wrong before it. */}
        {/* A moved record is not the only copy and gets no SKU: its card does, where it is now. */}
        {row.card.state === 'moved' ? null : (
          <div className="inventory-lone">
            <Notice tone="info" title="No name and no SKU yet.">
              {lone === null ? 'The store sent no place for this card.' : 'This is the only copy.'} It gets a SKU
              when a run matches it.
            </Notice>
          </div>
        )}
      </section>
    )
  }

  /* A search that failed or never answered leaves the list inert, so the orders press is drawn above it. */
  const stuck = group === null && (gaveUp || failure !== null)
  const ordersAbove = stuck && row.card.sku !== null ? ordersUnread : null

  /* ONE CAUSE, SAID ONCE. A full disk or a damaged store fails the search and the orders read with one sentence, so
     one notice names both reads and one press reads both. It lies on the dimmed copy, under the place line, so
     nothing moves (D313). */
  const fault = failure === null ? null : storeFaultSentence(failure)
  const bothOrders = fault !== null && ordersAbove !== null && storeFaultSentence(ordersAbove.failure) === fault ? ordersAbove : null

  return (
    <section className="inventory-copies">
      {failure === null || bothOrders !== null ? null : <FailureNotice failure={failure} title="Could not read the copies of this card." onRetry={reload} busy={loading} retryLabel="Try Again" />}
      {ordersAbove === null || bothOrders !== null ? null : <OrdersUnreadNotice unread={ordersAbove} compact />}

      {/* D313: a press changes what is on screen, never where the rest of it is. A re-read
          after `Mark sold` (`doSell`'s `afterWrite`) keeps `group` standing from the old
          `results` while `useSearch` sets `loading` — measured at 1440 with `/search` delayed
          800ms: drawing this skeleton on every `loading`/`!settled` pushed `CardLocations` from
          y=79 to y=181 and back on an ~93ms answer. Draw it only when there is nothing to stand
          on — a fresh card on the walk (`group` is null because `row.key` is not in the still-
          old `results`) or the very first read. A re-read of the SAME card keeps its `group`
          (found by key in the stale `results`) and the list stays put while the fetch runs.
          `!gaveUp` rather than `loading || !settled` (B1): the fetch this handle asked for is
          over the moment `loading` goes back to false, whether or not it ever settled. */}
      {/* AND A STEP TO ANOTHER CARD STANDS ON THE LAST COPIES LIST (D313, class B). Its `group` is
          null until this card's own answer lands, and drawing the skeleton in its place unmounted
          `CardLocations` for the whole read: at 820 the copies sit under the photograph, so the
          band lost 160px and the details under it moved twice. The previous card's list stays,
          dimmed and inert, until the answer is whole. Only the very first read has nothing to stand
          on, and draws the skeleton. */}
      {/* ONE LIST, ONE WRAPPER, FOR EVERY STATE (D313). While this card's search is out, the card's own copy stands
          here as a real row; a step to another card stands on the last list, dimmed; the answer then updates the
          same list in place, so the rows are never remounted and other copies add rows then. Inert until the
          answer, because a sale needs the group the answer brings. No place on the record: the kit's row. */}
      {/* THE READ IS ANNOUNCED OUTSIDE THE INERT LIST, which a screen reader would skip. */}
      {group === null && !gaveUp && pending !== null ? (
        <span className="bn-sr" role="status">
          Reading this card's copies
        </span>
      ) : null}

      {group === null && !gaveUp && heldCopies === null && pending === null ? (
        <Loading rows={1} className="inventory-looking" label="Reading this card's copies" />
      ) : null}

      {/* The wrapper stands in every state, so the list is never remounted when the one notice lies on it. */}
      <div className={bothOrders === null ? 'inventory-slot' : 'inventory-stuck bn-narrow-column'}>
        {failure === null || bothOrders === null ? null : (
          <FailureNotice
            failure={failure}
            title="Could not read the copies of this card or your orders."
            onRetry={() => {
              reload()
              bothOrders.onRetry()
            }}
            busy={loading || bothOrders.busy}
            retryLabel="Try Again"
            compact
          />
        )}
        {shown === null ? null : (
          <div
            className={group === null ? 'inventory-held' : 'inventory-list'}
            aria-busy={group === null && !gaveUp ? 'true' : undefined}
            inert={group === null}
          >
            <CardLocations
              group={shown.group}
              persona="owner"
              sections={layouts}
              currentKey={shown.key}
              mark={markFor(row.card.game, row.card.rarity)}
              glint={glint}
              listedAt={group === null || shown.group.sku === null ? null : figureWrittenAt(listings[shown.group.sku])}
              claims={wanted}
              ordersUnread={ordersAbove === null ? ordersUnread : null}
              onGoTo={group === null ? undefined : onGoTo}
              onSell={onSell}
              busyKey={busyKey}
              soldKeys={soldKeys}
              /* EVERY row draws its own controls, the copy the walk is standing on included —
                 and since D119 there is no second place they could be drawn. `false` is the row
                 form: a quiet `Mark sold` and an icon-only `Retire`. The `true` form survives at
                 one call site, the phone's sticky action bar, and is phone-only from here. */
              renderAction={(copy) => renderAction(copy, false)}
              hideSold={hideSold}
              frozen={frozen}
            />
          </div>
        )}
      </div>
    </section>
  )
}

/** The handle the copies search asks with. SKU first, the name second, null when neither. */
function skuOrName(card: InventoryCard): string | null {
  const sku = card.sku
  if (sku !== null && sku.trim() !== '') return sku.trim()
  const name = card.name
  if (name !== null && name.trim() !== '') return name.trim()
  return null
}

/** What one copy offers: the word for the door it left by, or the two writes.
 *
 *  `primary` IS A SIZE, NOT A SHAPE, AS OF D119. It used to mean "the location card's form —
 *  the one solid button on the screen"; that card is gone, and its last caller is the phone's
 *  sticky action bar (`actionBar` below → `BoxBrowse`, rendered only under `max-width: 639px`).
 *  So `primary` is phone-only from here, and what it decides is emphasis and control size —
 *  never whether a state is drawn at all. */
function Action({
  copy,
  primary,
  busyKey,
  gone,
  queued,
  soldKeys,
  retiredKeys,
  undoableSales,
  undoKeyOn,
  onSell,
  onUndo,
  onRetire,
  onMove,
  moved,
}: {
  copy: SearchCopy
  primary: boolean
  /** Where the walk's moved record's card is now, for that record's own row. */
  moved: MovedWhere | null
  busyKey: string | null
  /** A refusal said this row's card has left: no sale or retirement until the store is read again. */
  gone: boolean
  /** The Undo press waiting behind a write: its receipt's key, and what it waits for. */
  queued: { readonly key: string; readonly ahead: string } | null
  soldKeys: ReadonlySet<string>
  retiredKeys: ReadonlySet<string>
  undoableSales: ReadonlyMap<string, Receipt>
  /** True on the one copy `U` reaches — the newest receipt still carrying an undo. */
  undoKeyOn: boolean
  onSell: (copy: SearchCopy) => void
  onUndo: (receipt: Receipt) => void
  onRetire: (copy: SearchCopy) => void
  onMove: (copy: SearchCopy) => void
}) {
  const busy = busyKey === copy.key
  /* A moved record is the place a card left. The server refuses every write on it, so its row says where the card is
     and leads there. The row claims no place while that is being read, or could not be. */
  if (copy.state === 'moved') {
    if (primary || moved === null || moved.of !== copy.key) return null
    if (moved.at === 'deleted') return <span className="card-locations-now">Not in any box now</span>
    if (moved.at === 'reading' || moved.at === 'unread' || moved.at === 'lost' || moved.card.place === undefined) return null
    return <GoToNow how={moved.at} place={moved.card.place} onPress={moved.show} />
  }
  if (copy.state === 'sold' || soldKeys.has(copy.key)) {
    const standing = undoableSales.get(copy.key)
    /* THIS UNDO IS THE PRESS WAITING BEHIND A WRITE: taken, so it is not disabled, and it says what it waits for. */
    const waits = queued !== null && queued.key === copy.key
    const noteId = `queued-note-${copy.key}`
    /* After the undo window the state is a pill, ONLY FOR AN OPTIMISTIC SALE STILL IN FLIGHT
       (S2): the struck number this row already draws is the confirmed-sold mark, and the hero
       chips above say `Sold` once for the copy the walk stands on. That covers the phone's
       sticky bar too — it used to draw its own `Sold` unconditionally once `primary` was true,
       which was a THIRD `Sold` on the one row a phone actually shows all three at once. */
    return standing === undefined ? (
      copy.state !== 'sold' ? (
        <Pill tone="ok" icon="check">
          Sold
        </Pill>
      ) : null
    ) : (
      /* THE ROW HAS NO CLOCK EITHER, SINCE UN-5 (D28 and D57 amended 2026-09-25) — which is
         D313 deciding the shape rather than taste. The location card drew the whole receipt
         and the row got a bare `Undo`; with that card gone the row is where a sale is taken
         back, and it stands until a newer sale replaces it rather than for a counted twenty
         seconds. What could NOT come with it is the panel: `.card-locations-action` reserves
         the button pair's own 137x28 so a press cannot resize the slot it lands in, and a
         `bn-receipt` pill is 268px wide and 36px tall — put in the cell it shoves the address,
         given a grid row of its own it grows the row 38px, and either one is the screen shake
         D313 was built to end. Measured both ways.
         SO THE ROW GETS ONLY THE BUTTON, inside the slot, at the slot's size — no drain, since
         a drain that finished and stayed empty is exactly the "it looks dead but it still
         works" shape UN-5 removes. The sentence is not lost: the state pill beside it already
         reads `Sold`, and the toast this sale posted carries `Marked sold.` with the same
         Undo. The phone's action bar is unchanged — it has no state pill beside it, and it is
         what `primary` now means. */
      <span className={primary ? 'bn-receipt inventory-receipt' : 'inventory-copy-actions inventory-receipt'}>
        {primary ? <span className="inventory-receipt-said">Marked sold.</span> : null}
        {/* ICON, U IN THE TOOLTIP (ICONOGRAPHY): Undo is reversed by pressing it again, so it
            keeps no words in either sector — the row and the phone bar both read it from the
            sentence beside it. */}
        <UndoSaleButton
          bar={primary}
          saleKey={copy.key}
          name={primary ? `Undo the sale at ${standing.place}` : `Undo sale: ${standing.place}`}
          busy={waits ? 'queued' : busy}
          disabled={busyKey !== null && !busy && !waits}
          kbd={undoKeyOn ? UNDO_KEY_LABEL : undefined}
          describedBy={waits ? noteId : undefined}
          onClick={() => onUndo(standing)}
        />
        {waits ? <QueuedNote id={noteId}>{sayQueued(queued.ahead)}</QueuedNote> : null}
      </span>
    )
  }
  if (copy.state === 'retired' || retiredKeys.has(copy.key)) {
    /* S2's own reasoning applies here too: an optimistic pill only, never once the state is
       confirmed — the struck number and the hero chip already say `Retired`. */
    return copy.state !== 'retired' ? (
      <Pill tone="warn" icon="archive">
        Retired
      </Pill>
    ) : null
  }
  return (
    <span className={primary ? 'inventory-copy-actions is-primary' : 'inventory-copy-actions'}>
      {/* MARK SOLD KEEPS ITS WORDS ONLY WHERE IT IS THE ONE PRIMARY IN ITS SECTOR, the phone's
          sticky action bar (ICONOGRAPHY). The row form is the icon vocabulary's own `sold`
          glyph — a round seal, never confused with Retire's box — at `xl`, the kit's largest
          face, which is the 40px thumb floor. */}
      <MarkSoldButton
        bar={primary}
        busy={busy}
        disabled={gone || (busyKey !== null && !busy)}
        name={copy.place.label === null ? undefined : `Mark Sold: ${sayPlace(copy.place.label)}`}
        saleKey={copy.key}
        onClick={() => onSell(copy)}
      />
      {/* ICON IN BOTH SECTORS (ICONOGRAPHY): Retire is reversible (Undo), so it never spends
          words. `archive` — a lidded box — reads as "put away" rather than "delete". */}
      <IconButton
        size="xl"
        icon="archive"
        label="Retire"
        disabled={gone || busyKey !== null}
        onClick={() => onRetire(copy)}
      />
      {/* MOVE ONE COPY FROM THE CARD IN VIEW (UX-244): it was only in Manage, over ticked cards,
          and with nothing ticked it moved the whole box. A pooled copy has no box to leave.
          ICON IN BOTH SECTORS, the same vocabulary as Retire beside it. */}
      {copy.place.located === false ? null : (
        <IconButton
          size="xl"
          icon="moveTo"
          label="Move"
          disabled={busyKey !== null}
          onClick={() => onMove(copy)}
        />
      )}
    </span>
  )
}

/* THE MOVE PANEL (UX-244, D83, amended by D300): one copy, one
 * destination box, one destination SECTION, one press. NO AUTO DEFAULT — the owner's own
 * ruling, "i need to specify where it goes there no auto default" — so Move stays disabled
 * until both are picked, and picking a new box clears whatever section was picked for the
 * last one. The other boxes are named most recent first, the same primitive the rail sorts
 * by. */
function MovePanel({
  copy,
  boxes,
  busy,
  refused,
  onPicked,
  onMove,
  onCancel,
}: {
  copy: SearchCopy
  boxes: readonly BoxRecord[]
  busy: boolean
  /** Why the last Move did not happen, or null. */
  refused: MoveRefusal | null
  /** A section was picked, which answers the refusal on screen. */
  onPicked: () => void
  onMove: (toBox: number, section: MoveSection, sectionLabel: string) => void
  onCancel: () => void
}) {
  const [to, setTo] = useState<string | null>(null)
  const [section, setSection] = useState<string | null>(null)
  /* S4: MOST RECENT FIRST, the same primitive the rail sorts by — `others` used to be the
     server's own `GET /boxes` order (box number), which said nothing about which box the hand
     was likeliest to reach for. */
  const others = boxesMostRecentFirst(
    boxes.filter((record) => record.box !== copy.place.box),
  )
  const target = to === null ? null : (others.find((record) => String(record.box) === to) ?? null)
  const targetSections = (target?.sections_detail ?? []).filter(
    (detail): detail is SectionDetail & { div: string } => typeof detail.div === 'string',
  )
  const pickedSection = section === null ? null : (targetSections.find((detail) => detail.div === section) ?? null)
  /* The box's own layout token (`docs/specs/subbox-capture.md` 1.1, 1.5): required beside
   * `section` on every Move-to-box. Absent from an older server, same as `div`. */
  const layoutToken = target?.layout_token ?? null
  /* (a) THE ENABLEMENT NEVER TRUSTS A BARE non-null `section`: a box's own sections can
   * change under an open dialog (another device's S or U, or this box's own stale-section
   * retry), and a picker that keeps its LAST div after the list moved on draws no row
   * checked while the state is still non-null. Move must read as disabled exactly when
   * nothing is visibly checked, and never without the token the write now requires. */
  const sectionStillThere = pickedSection !== null && layoutToken !== null
  /* A refusal that a fresh pick answers clears the pick once, on its own arrival: `refused` is a new object each
   * time the server refuses, so a re-pick is never wiped. */
  useEffect(() => {
    if (refused?.kind === 'pick') setSection(null)
  }, [refused])
  /* The section list keeps the height it had when the refusal came, so a shorter fresh read does not shrink the
   * dialog under the pointer. */
  const sectionsRef = useRef<HTMLDivElement>(null)
  const [heldHeight, setHeldHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (refused !== null) setHeldHeight(sectionsRef.current?.offsetHeight ?? null)
  }, [refused])
  const final = refused?.kind === 'final'
  /* (a) THE SECOND, INDEPENDENT NET: a pick can also go stale with no refusal at all, from
   * an ambient `boxes` refresh while the dialog sat open (another device's S or U). */
  useEffect(() => {
    if (!sectionStillThere) setSection((held) => (held === null ? held : null))
  }, [sectionStillThere])
  return (
    <Overlay kind="dialog" label={`Move: ${copyPlaceName(copy)}`} onClose={onCancel} className="inventory-confirm">
      <div className="inv-dialog-head">
        <span className="bn-eyebrow">Move</span>
        <h2 className="inv-dialog-title">Which box, and which section, does this copy go to?</h2>
      </div>
      <div className="inv-dialog-body">
        <div className="inventory-refused" data-refused={refused === null ? undefined : 'true'}>
          <div className="inventory-refused-held" inert={refused !== null}>
            <p className="bn-muted">It goes to the end of the section you pick. No other card changes box.</p>
            {others.length === 0 ? (
              <Notice tone="info" title="There is no other open box." />
            ) : (
              <Select
                label="Box"
                value={to}
                placeholder="Choose a box"
                options={others.map((record) => ({ value: String(record.box), label: record.name ?? UNNAMED_BOX }))}
                onChange={(next) => {
                  setTo(next)
                  setSection(null)
                  setHeldHeight(null)
                }}
              />
            )}
          </div>
          {refused === null ? null : (
            <Notice tone="warn" title={refused.said} detail={refused.failure.message} code={refused.failure.code} />
          )}
        </div>
        {target === null ? null : targetSections.length === 0 || layoutToken === null ? (
          <Notice tone="warn" title="That box has no sections to draw. Press Cancel, then fix that box under Manage." />
        ) : (
          <div ref={sectionsRef} style={heldHeight === null ? undefined : { minBlockSize: heldHeight }} inert={final}>
            <SectionPicker
              sections={targetSections}
              value={section}
              disabled={final}
              onChange={(div) => {
                setSection(div)
                onPicked()
              }}
            />
          </div>
        )}
      </div>
      <div className="inv-dialog-foot">
        <Button variant="ghost" onClick={onCancel} data-autofocus="">
          Cancel
        </Button>
        {/* With no other box no press can ever work, so none is drawn. */}
        {others.length === 0 ? null : (
          <Button
            variant="primary"
            icon="package"
            busy={busy}
            disabled={to === null || !sectionStillThere || final}
            onClick={() => {
              if (to === null || pickedSection === null || layoutToken === null) return
              const label = `Section ${pickedSection.section}${pickedSection.name ? ` (${pickedSection.name})` : ''}`
              onMove(Number(to), { div: pickedSection.div, layoutToken }, label)
            }}
          >
            Move
          </Button>
        )}
      </div>
    </Overlay>
  )
}

/* The retire panel — a dialog whose reasons are the write's only input. Focus lands on
 * Cancel, the one control whose accidental press costs nothing. */
function RetirePanel({
  copy,
  sections,
  busy,
  onRetire,
  onCancel,
}: {
  copy: SearchCopy
  sections?: readonly SectionDetail[]
  busy: boolean
  onRetire: (reason: RetireReason) => void
  onCancel: () => void
}) {
  const [broken, setBroken] = useState(false)
  const src = previewUrl(copy.place.box, copy.place.index, copy, null, 480)
  const gone = !copy.has_photo || src === null || broken


  return (
    <Overlay kind="dialog" label={`Retire: ${copyPlaceName(copy)}`} onClose={onCancel} className="inventory-confirm">
      <div className="inv-dialog-head">
        <span className="bn-eyebrow">Retire</span>
        <h2 className="inv-dialog-title">Why is this copy leaving?</h2>
      </div>
      <div className="inv-dialog-body">
        <div className="inventory-retire-card">
          {gone ? (
            <div className="inventory-retire-nophoto">
              <Icon name="image" size={20} />
            </div>
          ) : (
            <img
              className="inventory-confirm-photo"
              /* BY NAME (D172): `_copy_row` puts the card's own `cid` on a `SearchCopy`,
                 already filtered to the two shapes that name a photograph — so the copy this
                 dialog is about to retire is the copy on screen, whatever has slid through
                 its slot since the search answered. */
              src={src ?? undefined}
              alt={placeUnread(copy.place) ? 'The card' : `The card stored at ${copyPlaceName(copy)}`}
              onError={() => setBroken(true)}
            />
          )}
          <div className="inventory-retire-where">
            <div className="inventory-confirm-place">
              {placeUnread(copy.place) ? 'Place unknown' : copy.place.label === null ? <span className="bn-mono">{copy.key}</span> : <PositionLabel label={copy.place.label} />}
            </div>
            {copy.place.box_name === null ? null : (
              <span className="inventory-confirm-boxname" data-typed>{copy.place.box_name}</span>
            )}
            {hasNoBar(copy.place) || isDeparted(copy.place) ? null : (
              <PositionBar place={copy.place} persona="owner" sections={sections} sectionDepth />
            )}
          </div>
        </div>

        <p className="bn-muted">Leaves the box without a sale. The record stays.</p>

        <div className="inventory-retire-reasons" role="group" aria-label="Reason">
          {RETIRE_REASONS.map(({ reason, label, said }, at) => (
            <button
              key={reason}
              className="inventory-retire-reason"
              /* AN ODD LAST REASON SPANS ITS ROW, so the reasons before it keep their places. */
              data-wide={at === RETIRE_REASONS.length - 1 && RETIRE_REASONS.length % 2 === 1 ? '' : undefined}
              type="button"
              disabled={busy}
              onClick={() => onRetire(reason)}
            >
              <span className="inventory-retire-text">
                <span className="inventory-retire-label">{label}</span>
                <span className="inventory-retire-said">{said}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="inv-dialog-foot">
        <Button variant="ghost" onClick={onCancel} data-autofocus="">
          Cancel
        </Button>
      </div>
    </Overlay>
  )
}
