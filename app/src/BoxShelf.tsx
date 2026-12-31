import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { Button, EmptyState, FailureNotice, Icon, IconButton, Pill, Refusal, Retry, Segmented, boxesMostRecentFirst, count, useScreenKeys, useUndoHotkey } from './kit'
import { UNNAMED_BOX } from './kit/data'
import { storedBoxRecency } from './deviceMemory'
import { Page } from './kit/Page'
import { cardAim, describeFailure, failureGotNoAnswer, getBoxes, getInventoryBox, moveSectionsBatch, storeFaultSentence, undoSectionMove, unconfirmedLine, unconfirmedSaid, unconfirmedWrite } from './server'
import type { Failure } from './server'
import type {
  BoxRecord,
  InventoryCard,
  RangeMoveBatchStep,
  SectionDetail,
  SectionMoveBatchResult,
  SectionMoveBatchStep,
} from './types'
import { useHoldUnsavedWork } from './useLeaveWarning'
import './BoxShelf.css'

/* THE SHELF: every box, sections running back to front, left to right (D264, the owner's
 * horizontal ruling, 2026-09-26: "using horizontal rather than vertical it seems more
 * intuitive" as boxes grow).
 *
 * READ-ONLY UNTIL EDIT LAYOUT. The owner's words: "i enter an edit mode, in this edit mode i
 * can drag and drop freely, and then i have to hit confirm once im happy with the layout." So
 * a drag in edit mode queues a move into a DRAFT — nothing is written — and every queued move
 * applies together, in the ORDER queued, on Confirm: one store transaction, or none of it
 * (D88, `do_move_sections_batch`). Cancel throws the draft away. Confirm's receipt carries one
 * Undo that reverses the whole layout, the same primitive a single move already used.
 *
 * THE CONFIRM GATE SEES CARDS, NOT ONLY DIVIDERS (the strict review's finding, 2026-09-27).
 * Edit layout reads the boxes AGAIN, with `content_digest` (`_box_digest`, over every card,
 * not `layout_token` alone) — a card captured or sold between the draft and Confirm changes
 * no divider, so a token-only check would miss it. Every digest is checked before a single
 * write happens, and a mismatch refuses the WHOLE draft.
 *
 * CARD RANGES ARE BACK IN EDIT MODE (owner's ruling, 2026-09-27): a range drafts exactly like
 * a section, in the same draft, the same Confirm, the same undo. A range can only be picked
 * up from a box the draft has not touched yet (`dirtied`) — its real card list, fetched live,
 * would otherwise disagree with what a queued section move already did to it in this draft. */

type Scope = 'one' | 'after' | 'all' | 'cards'

type Lifted = {
  readonly box: number
  readonly section: number
  readonly scope: Scope
}

type Dest = number | 'new'

/** A Confirm with no answer that no read of the boxes has settled: each box the draft takes from, with its digest
 *  from before the press, and the failure to say. */
type Unsettled = { readonly sources: readonly (readonly [number, string])[]; readonly failure: Failure & { readonly unconfirmed?: boolean } }

/** A section grabbed by its grip: where it will land if released now. `target` is a real box and
 *  the section it goes in front of (`null` is the box's near end). It is drawn as a mark inside
 *  that box and takes no room, so nothing on the map moves but the thing being dragged (D313). */
type Dragging = {
  readonly box: number
  readonly section: number
  readonly target: { readonly box: number; readonly before: number | null } | null
}

/** A gap's id on the page: `s:<n>` in front of a section, `c:<index>` in front of a card,
 *  `e:<n>` at a section's end, `end` at the box's near end. */
type GapId = string

/** One view of Inventory: the walk, the shelf or the sets. The switch lives in the header. */
export type InventoryView = 'walk' | 'shelf' | 'sets'

export function ShelfSwitch({ view, onView }: { readonly view: InventoryView; readonly onView: (next: InventoryView) => void }) {
  return (
    <Segmented
      value={view}
      label="View"
      size="sm"
      options={[
        { value: 'walk', label: 'List' },
        { value: 'shelf', label: 'Map' },
        { value: 'sets', label: 'Sets' },
      ]}
      onChange={onView}
    />
  )
}

function sectionName(detail: SectionDetail): string {
  return detail.name ?? `Section ${detail.section}`
}

function cards(n: number): string {
  return n === 1 ? '1 card' : `${n} cards`
}

function cardName(card: InventoryCard): string {
  return card.name ?? 'An unread card'
}

const onHand = (card: InventoryCard) => card.state !== 'sold' && card.state !== 'retired' && card.state !== 'moved'

/** A box's on-hand cards by section, in the order they stand (the card's order key, D294). */
function bySection(cardsOf: readonly InventoryCard[]): Map<number, InventoryCard[]> {
  const out = new Map<number, InventoryCard[]>()
  const sorted = [...cardsOf].filter(onHand).sort((a, b) => (a.place?.order ?? a.index) - (b.place?.order ?? b.index))
  for (const card of sorted) {
    const section = card.place?.section ?? 1
    const list = out.get(section) ?? []
    list.push(card)
    out.set(section, list)
  }
  return out
}

function boxName(record: WorkingBox): string {
  if (record.name) return record.name
  return record.box < 0 ? 'New box' : UNNAMED_BOX
}

/** The sections a lift takes, first and last ordinal. */
function rangeOf(record: WorkingBox, lifted: Lifted): { first: number; last: number } {
  const count = record.sections_detail.length
  if (lifted.scope === 'all') return { first: 1, last: count }
  if (lifted.scope === 'after') return { first: lifted.section, last: count }
  return { first: lifted.section, last: lifted.section }
}

/** Whether what moves has another place in its own box. Sections that are the whole box have none. */
function hasOtherPlace(record: WorkingBox, lifted: Lifted): boolean {
  const { first, last } = rangeOf(record, lifted)
  return lifted.scope === 'cards' || first > 1 || last < record.sections_detail.length
}

function movingCount(record: WorkingBox, first: number, last: number): number {
  return record.sections_detail
    .filter((d) => d.section >= first && d.section <= last)
    .reduce((sum, d) => sum + d.count, 0)
}

/** A section's width: its count against the fullest section on the shelf, before the row shrinks it. */
function blockStyle(count: number, fullest: number): CSSProperties {
  const share = fullest > 0 ? count / fullest : 0
  return { '--shelf-share': share.toFixed(3) } as CSSProperties
}

/** The narrowest equal slot, in rem, in a row that cannot hold every section. */
const SLOT_REM = 5.5

/** How many equal slots a row that cannot hold every section at its narrowest has room for, or 0 where it holds them
 *  all. Read while every section is drawn, so an overflow means each one is already as narrow as its number, its card
 *  count and its presses let it be. Three is the fewest a middle page needs: one section between two words. */
function slotsFor(list: HTMLElement): number {
  if (list.scrollWidth <= list.clientWidth + 1) return 0
  const style = getComputedStyle(list)
  const gap = parseFloat(style.columnGap) || 0
  const room = list.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const narrowest = Array.from(list.querySelectorAll<HTMLElement>(':scope > li:not(.shelf-empty-slot)'), (li) => li.offsetWidth)
  const slot = Math.max(SLOT_REM * rem, ...narrowest)
  return Math.max(3, Math.floor((room + gap) / (slot + gap)))
}

/** The runs of sections a row of `slots` shows, each as its first index and its length. An end page gives one slot to
 *  the word for the rest, and a middle page gives two. */
function pagesOf(total: number, slots: number): (readonly [number, number])[] {
  const edge = slots - 1
  const pages: (readonly [number, number])[] = [[0, edge]]
  for (let start = edge; total - start > edge; start += slots - 2) pages.push([start, slots - 2])
  pages.push([total - edge, edge])
  return pages
}

/** A card read for one box. `cards` is null while it is out and after it failed: a failed read is never a box
 *  that holds no cards. */
type BoxCards = {
  readonly cards: readonly InventoryCard[] | null
  readonly failure: Failure | null
  readonly busy: boolean
  readonly retry: () => void
}

/** One box's cards, read when a lift or a destination needs them — only ever a box the draft
 *  has not touched yet (`dirtied`), so the live list agrees with what the shelf shows. */
function useBoxCards(box: number | null, reload: number): BoxCards {
  const [read, setRead] = useState<{ box: number; cards: InventoryCard[] | null; failure: Failure | null } | null>(null)
  const [asked, setAsked] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (box === null) return
    let live = true
    getInventoryBox(box)
      .then((inv) => {
        if (!live) return
        setRead({ box, cards: Object.values(inv.cards), failure: null })
        setBusy(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setRead({ box, cards: null, failure: describeFailure(err) })
        setBusy(false)
      })
    return () => {
      live = false
    }
  }, [box, reload, asked])
  const retry = useCallback(() => {
    setBusy(true)
    setAsked((n) => n + 1)
  }, [])
  const held = read !== null && read.box === box ? read : null
  return { cards: held?.cards ?? null, failure: held?.failure ?? null, busy, retry }
}

/** A queued range move keeps the section it left and the section it landed in, resolved once
 *  at queue time (the source and destination boxes are both `undirtied`, so their sections
 *  still match the server's own) — client-only render metadata, never sent (`server.ts`
 *  rebuilds the wire body per `kind` from the typed fields alone). */
type QueuedRangeStep = RangeMoveBatchStep & { readonly srcSection: number; readonly dstSection: number }
type QueuedMove = SectionMoveBatchStep | QueuedRangeStep

/** A working box: the shape the shelf renders, real or a not-yet-real split (D264, negative
 *  `box`). Rebuilt from the server's own boxes plus every move the draft has queued so far —
 *  never fetched, never written until Confirm. */
type WorkingBox = {
  readonly box: number
  readonly name: string | null
  readonly sections_detail: WorkingSection[]
  readonly on_hand: number
}

/** A section of a working box. `moved` marks one the draft carried, or one it put cards into. */
type WorkingSection = SectionDetail & { readonly moved?: boolean }

function baseWorking(records: readonly BoxRecord[]): WorkingBox[] {
  return records.map((r) => ({
    box: r.box,
    name: r.name ?? null,
    sections_detail: r.sections_detail.map((d) => ({ section: d.section, start: 0, end: 0, count: d.count, name: d.name })),
    on_hand: r.on_hand ?? 0,
  }))
}

/** How many of a chosen range [first, last] fall before `before` — what the server's own
 *  same-box reorder subtracts, so before-and-after read the same gap (mirrors
 *  `server/capture_server.py:do_move_sections`'s `gap` line). */
function countChosenBefore(first: number, last: number, before: number): number {
  let n = 0
  for (let j = first; j <= last; j += 1) if (j < before) n += 1
  return n
}

function withSections(box: WorkingBox, sections: WorkingSection[]): WorkingBox {
  return { ...box, sections_detail: sections.map((d, i) => ({ ...d, section: i + 1 })), on_hand: sections.reduce((s, d) => s + d.count, 0) }
}

/** The draft, replayed onto the server's own boxes, in the order it was queued — the same
 *  replay `do_move_sections_batch` performs server-side, so what the owner sees while
 *  dragging is what Confirm will produce. A range move never adds or removes a section (no
 *  divider moves, D264's card-range rule) — only the two counts it touches change. */
function applyDraft(base: readonly WorkingBox[], moves: readonly QueuedMove[]): WorkingBox[] {
  let boxes = base.slice()
  let seq = 0
  for (const move of moves) {
    if (move.kind === 'range') {
      const srcIdx = boxes.findIndex((b) => b.box === move.box)
      const dstIdx = boxes.findIndex((b) => b.box === move.toBox)
      if (srcIdx === -1 || dstIdx === -1) continue
      const count = move.cards.length
      boxes = boxes.map((b, i) => {
        if (i === srcIdx && i === dstIdx) {
          const secs = b.sections_detail.map((d, idx) => {
            if (idx === move.srcSection - 1) return { ...d, count: Math.max(0, d.count - count) }
            if (idx === move.dstSection - 1) return { ...d, count: d.count + count, moved: true }
            return d
          })
          return withSections(b, secs)
        }
        if (i === srcIdx) {
          const secs = b.sections_detail.map((d, idx) => (idx === move.srcSection - 1 ? { ...d, count: Math.max(0, d.count - count) } : d))
          return withSections(b, secs)
        }
        if (i === dstIdx) {
          const secs = b.sections_detail.map((d, idx) => (idx === move.dstSection - 1 ? { ...d, count: d.count + count, moved: true } : d))
          return withSections(b, secs)
        }
        return b
      })
      continue
    }
    const srcIdx = boxes.findIndex((b) => b.box === move.box)
    if (srcIdx === -1) continue
    const src = boxes[srcIdx] as WorkingBox
    const taken = src.sections_detail.slice(move.first - 1, move.last).map((d) => ({ ...d, moved: true }))
    const rest = [...src.sections_detail.slice(0, move.first - 1), ...src.sections_detail.slice(move.last)]
    boxes = boxes.map((b, i) => (i === srcIdx ? withSections(b, rest) : b))
    if (move.toBox === 'new') {
      seq -= 1
      boxes = [...boxes, withSections({ box: seq, name: null, sections_detail: [], on_hand: 0 }, taken)]
      continue
    }
    const same = move.toBox === move.box
    const dstIdx = boxes.findIndex((b) => b.box === move.toBox)
    if (dstIdx === -1) continue
    const dst = boxes[dstIdx] as WorkingBox
    const adjusted = move.before === null ? null : same ? move.before - countChosenBefore(move.first, move.last, move.before) : move.before
    const at = adjusted === null ? dst.sections_detail.length : adjusted - 1
    const merged = [...dst.sections_detail.slice(0, at), ...taken, ...dst.sections_detail.slice(at)]
    boxes = boxes.map((b, i) => (i === dstIdx ? withSections(b, merged) : b))
  }
  return boxes
}

export function BoxShelf({ onView }: { readonly onView: (next: InventoryView) => void }) {
  const [records, setRecords] = useState<readonly BoxRecord[] | null>(null)
  const [readFailure, setReadFailure] = useState<Failure | null>(null)
  const [mode, setMode] = useState<'view' | 'edit'>('view')
  const [entering, setEntering] = useState(false)
  const [digests, setDigests] = useState<Record<string, string> | null>(null)
  const [moves, setMoves] = useState<readonly QueuedMove[]>([])
  /* A queued move is not saved until Confirm, so the draft holds the page. */
  useHoldUnsavedWork(moves.length > 0)
  /* BOXES THE DRAFT HAS ALREADY TOUCHED, as a source or a destination: a card range cannot be
     picked up from — or dropped into — one of these, because its real card list (fetched
     live) would disagree with what an earlier queued move in this same draft already did. */
  const [dirtied, setDirtied] = useState<ReadonlySet<number>>(new Set())
  const [lifted, setLifted] = useState<Lifted | null>(null)
  const [picked, setPicked] = useState<{ from: number; to: number } | null>(null)
  const [dest, setDest] = useState<Dest | null>(null)
  const [busy, setBusy] = useState(false)
  /* `unconfirmed` marks a Confirm that got no answer: it may have saved. `unsaved` marks one whose read after it
     shows that it did not. */
  const [failure, setFailure] = useState<(Failure & { readonly unconfirmed?: boolean; readonly unsaved?: boolean }) | null>(null)
  const [unsettled, setUnsettled] = useState<Unsettled | null>(null)
  /* Undo's own refusal, shown by the Undo it answers (inside the receipt), not up in the toolbar. */
  const [undoFailure, setUndoFailure] = useState<Failure | null>(null)
  const [receipt, setReceipt] = useState<SectionMoveBatchResult | null>(null)
  /* 'already' is an Undo the store had taken before this press, such as one whose reply was lost. */
  const [undone, setUndone] = useState<'now' | 'already' | null>(null)
  /* Each box the last Confirm took cards from, with its digest from before it. `unansweredUndo` is
     up while an Undo got no answer: a read that shows those digests again shows it was undone. */
  const movedFrom = useRef<readonly (readonly [number, string])[]>([])
  const unansweredUndo = useRef(false)
  const [over, setOver] = useState<GapId | null>(null)
  const [cardsReload, setCardsReload] = useState(0)
  const [dragging, setDragging] = useState<Dragging | null>(null)
  /* A click on the grip that did not drag answers in the bar's line, in place of a row (D313). */
  const [gripHint, setGripHint] = useState(false)

  const [rereading, setRereading] = useState(false)
  /* Where the press stands that last asked for a read of the boxes: a read that fails is said there. */
  const [readFrom, setReadFrom] = useState<'toolbar' | 'receipt'>('toolbar')
  /* Answers true when the read shows that an Undo with no answer put the cards back. Given `sources`, the boxes a
     Confirm with no answer takes from, each with its digest from before it, it answers true when each reads as
     before. It answers null when the read fails. */
  const load = useCallback(
    (sources?: readonly (readonly [number, string])[]) =>
      getBoxes(undefined, { withDigest: unansweredUndo.current || sources !== undefined })
        .then((summary) => {
          setRecords(summary.boxes)
          setReadFailure(null)
          const asBefore = ([box, digest]: readonly [number, string]) =>
            summary.boxes.find((r) => r.box === box)?.content_digest === digest
          if (sources !== undefined) return sources.every(asBefore)
          const settled = unansweredUndo.current && movedFrom.current.every(asBefore)
          if (settled) {
            unansweredUndo.current = false
            setUndone('now')
            setUndoFailure(null)
          }
          return settled
        })
        .catch((err: unknown) => {
          setReadFailure(describeFailure(err))
          return null
        })
        .finally(() => setRereading(false)),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  /* The order is read once, as the map mounts, so no box changes place under the pointer while the map is up. A box the
     draft makes goes last. */
  const [recency] = useState(storedBoxRecency)
  const working = useMemo(
    () => (records === null ? [] : applyDraft(baseWorking(boxesMostRecentFirst(records, recency)), moves)),
    [records, recency, moves],
  )
  /* Which page of its sections each box shows. It holds over a re-read and into Layout. */
  const [pageOf, setPageOf] = useState<Readonly<Record<number, number>>>({})
  const turnTo = useCallback((box: number, page: number) => setPageOf((was) => ({ ...was, [box]: page })), [])
  const byBox = useMemo(() => new Map(working.map((r) => [r.box, r])), [working])
  const fullest = useMemo(() => Math.max(1, ...working.flatMap((r) => r.sections_detail.map((d) => d.count))), [working])
  const source = lifted === null ? null : (byBox.get(lifted.box) ?? null)
  const range = source !== null && lifted !== null ? rangeOf(source, lifted) : null
  const liftedDetail = source !== null && lifted !== null ? source.sections_detail[lifted.section - 1] : undefined
  const liftedName = liftedDetail === undefined ? '' : sectionName(liftedDetail)
  const cardMode = lifted?.scope === 'cards'

  const sourceRead = useBoxCards(cardMode && lifted !== null ? lifted.box : null, cardsReload)
  const destRead = useBoxCards(cardMode && typeof dest === 'number' ? dest : null, cardsReload)
  const sourceCards = sourceRead.cards
  const destCards = destRead.cards
  const sectionCards = useMemo(
    () => (sourceCards === null || lifted === null ? [] : (bySection(sourceCards).get(lifted.section) ?? [])),
    [sourceCards, lifted],
  )
  const chosen = useMemo(() => {
    if (picked === null) return []
    const lo = Math.min(picked.from, picked.to)
    const hi = Math.max(picked.from, picked.to)
    return sectionCards.slice(lo, hi + 1)
  }, [picked, sectionCards])
  const chosenName =
    chosen.length === 0 ? '' : chosen.length === 1 ? cardName(chosen[0] as InventoryCard) : `${chosen.length} cards`

  const putDown = useCallback(() => {
    setLifted(null)
    setDest(null)
    setOver(null)
    setPicked(null)
  }, [])

  const enterEdit = useCallback(() => {
    setEntering(true)
    setFailure(null)
    getBoxes(undefined, { withDigest: true })
      .then((summary) => {
        setRecords(summary.boxes)
        setReadFailure(null)
        setDigests(Object.fromEntries(summary.boxes.map((r) => [String(r.box), r.content_digest ?? ''])))
        setMoves([])
        setDirtied(new Set())
        setReceipt(null)
        setUndone(null)
        setCardsReload((n) => n + 1)
        setMode('edit')
      })
      .catch((err: unknown) => setFailure(describeFailure(err)))
      .finally(() => setEntering(false))
  }, [])

  const cancelEdit = useCallback(() => {
    setMode('view')
    setDigests(null)
    setMoves([])
    setDirtied(new Set())
    putDown()
    setFailure(null)
    setUnsettled(null)
  }, [putDown])

  /* A Confirm with no answer is settled by a read of the boxes. The draft goes where they read as changed: a second
     Confirm over a saved one would be refused as stale, and would say that nothing in the draft was applied. It stays
     where they read as before, and while no read has answered, since a press that could not be sent saved nothing. */
  const settleConfirm = useCallback(
    (sent: Unsettled, unsaved: boolean | null) => {
      if (unsaved === false) cancelEdit()
      setUnsettled(unsaved === null ? sent : null)
      setFailure({ ...sent.failure, unsaved: unsaved === true })
    },
    [cancelEdit],
  )

  const readAgain = useCallback(() => {
    setRereading(true)
    if (unsettled === null) {
      void load()
      return
    }
    /* Cancel waits for this read, so it cannot be pressed between the answer and what the answer settles. */
    setBusy(true)
    void load(unsettled.sources).then((unsaved) => {
      settleConfirm(unsettled, unsaved)
      setBusy(false)
    })
  }, [load, unsettled, settleConfirm])

  const queue = useCallback(
    (step: QueuedMove) => {
      setMoves((was) => [...was, step])
      setDirtied((was) => {
        const next = new Set(was)
        next.add(step.box)
        if (step.toBox !== 'new') next.add(step.toBox)
        return next
      })
      setCardsReload((n) => n + 1)
      putDown()
    },
    [putDown],
  )

  const confirm = useCallback(async () => {
    if (busy) return
    if (moves.length === 0 || digests === null) {
      cancelEdit()
      return
    }
    setBusy(true)
    setFailure(null)
    setReadFrom('toolbar')
    let refused: (Failure & { readonly unconfirmed?: boolean }) | null = null
    const sources = moves.map((move) => [move.box, digests[String(move.box)] ?? ''] as const)
    try {
      const saved = await moveSectionsBatch({ digests, moves })
      movedFrom.current = sources
      unansweredUndo.current = false
      setReceipt(saved)
      setUndoFailure(null)
      setUndone(null)
      setMode('view')
      setDigests(null)
      setMoves([])
      setDirtied(new Set())
      putDown()
    } catch (err) {
      const failed = describeFailure(err)
      /* A busy store is a 5xx too, but it never took the write lock: nothing was saved, so the draft stays. */
      refused = failureGotNoAnswer(failed) && failed.code !== 'store_busy' ? { ...failed, unconfirmed: true } : failed
    }
    /* A failure is drawn after the re-read, so no sentence about the map stands beside one read before the press. */
    if (refused === null) void load()
    else if (!refused.unconfirmed) {
      await load()
      /* A draft drawn over boxes that have changed is refused every time, so it goes, with its digests. */
      if (draftIsStale(refused)) cancelEdit()
      setFailure(refused)
    } else settleConfirm({ sources, failure: refused }, await load(sources))
    setBusy(false)
  }, [busy, moves, digests, cancelEdit, putDown, load, settleConfirm])

  const undo = useCallback(async () => {
    if (receipt === null || undone !== null || busy) return
    setBusy(true)
    /* The last press's sentence stays until this one is answered, so Undo does not move from under the pointer. */
    setReadFrom('receipt')
    let failure: Failure | null = null
    try {
      await undoSectionMove(receipt.move)
      unansweredUndo.current = false
      setUndone('now')
    } catch (err) {
      failure = describeFailure(err)
      unansweredUndo.current = failureGotNoAnswer(failure)
      /* The one refusal that says the layout is back: the receipt's hand steps go with it. */
      if (failure.code === 'move_undone') {
        setUndone('already')
        failure = null
      }
    }
    /* A refusal is drawn after the re-read. Where that read fails too, the receipt says beside the refusal that the map
       may be out of date. An Undo with no answer that the read shows as done has nothing left to say. */
    const settled = await load()
    setUndoFailure(settled ? null : failure)
    setBusy(false)
  }, [receipt, undone, busy, load])

  /* One drop, whichever input made it. A section lands in front of a section or at the end;
     a card range lands in front of a card of the destination, or at a section's end. */
  const dropAt = useCallback(
    (gap: GapId) => {
      if (source === null || range === null || dest === null) return
      if (cardMode) {
        /* DEFENSE IN DEPTH: the disabled destination buttons are the real gate (the
           re-review's finding); this refuses even a stray call the UI never offered. */
        if (chosen.length === 0 || dest === 'new' || dirtied.has(dest) || dirtied.has(source.box)) return
        const beforeIndex = gap.startsWith('c:') ? Number(gap.slice(2)) : null
        const before = (destCards ?? []).find((c) => c.index === beforeIndex)
        if (beforeIndex !== null && before === undefined) return
        const sectionEnd = gap.startsWith('e:') ? Number(gap.slice(2)) : null
        const dstSection = sectionEnd ?? before?.place?.section ?? 1
        queue({
          kind: 'range',
          box: source.box,
          cards: chosen.map((c) => cardAim({ box: source.box, index: c.index, cid: c.cid })),
          toBox: dest,
          beforeCard: before === undefined ? null : cardAim({ box: dest, index: before.index, cid: before.cid }),
          sectionEnd,
          srcSection: lifted?.section ?? 1,
          dstSection,
        })
        return
      }
      const before = gap === 'end' ? null : Number(gap.slice(2))
      queue({ kind: 'section', box: source.box, first: range.first, last: range.last, toBox: dest, before })
    },
    [source, range, dest, cardMode, chosen, destCards, lifted, dirtied, queue],
  )

  /* Esc puts the section down, and yields to typing. */
  const dragSwallow = useRef(false)
  const pointer = useRef({ x: 0, y: 0 })
  const endDrag = useCallback(() => {
    grab.current = null
    setDragging(null)
  }, [])
  const grab = useRef<{ id: number; x: number; y: number; box: number; section: number; started: boolean } | null>(null)
  useScreenKeys(
    (event) => {
      if (event.key === 'Escape' && grab.current !== null) {
        event.preventDefault()
        endDrag()
      } else if (event.key === 'Escape' && lifted !== null) {
        event.preventDefault()
        putDown()
      }
    },
    { repeats: true },
  )

  /* A drag cannot outlive what it was started on: saving, leaving Layout, or a re-read that
     removes the grip ends it with nothing queued. */
  useEffect(() => {
    if (grab.current !== null && (busy || mode !== 'edit')) endDrag()
  }, [busy, mode, records, endDrag])

  /* THE GRIP IS A DRAG HANDLE: a press-and-drag on it, with no destination to pick first. The
     release lands the section in front of the section the pointer is left of, in whichever real
     box it is over, and queues a draft move, the same step the picker queues. A press that never
     travels 4px is a click and does nothing. */
  const targetAt = useCallback(
    (x: number, y: number, from: { box: number; section: number }): Dragging['target'] => {
      const hit = document.elementFromPoint(x, y)
      const boxEl = hit instanceof Element ? (hit.closest('[data-shelf-box]') as HTMLElement | null) : null
      if (boxEl === null) return null
      const toBox = Number(boxEl.dataset.shelfBox)
      if (!(toBox > 0)) return null
      /* The word for sections out of sight takes a drop whole: before the first one it stands for at the front, and
         before the first one shown at the back. */
      const word = hit instanceof Element ? (hit.closest('[data-shelf-word]') as HTMLElement | null) : null
      let before: number | null = word === null ? null : Number(word.dataset.shelfSlot)
      if (word === null) {
        for (const el of boxEl.querySelectorAll<HTMLElement>('[data-shelf-slot]')) {
          const r = el.getBoundingClientRect()
          /* Past the last section shown, the drop lands before the first one the front word holds, not at the end. */
          if (el.dataset.shelfWord === 'front' || x < r.left + r.width / 2) {
            before = Number(el.dataset.shelfSlot)
            break
          }
        }
      }
      /* Dropping where it already sits is no move. The box's own count, since the row may not draw every section. */
      const total = byBox.get(toBox)?.sections_detail.length
      if (toBox === from.box && (before === from.section || before === from.section + 1 || (before === null && from.section === total))) return null
      return { box: toBox, before }
    },
    [byBox],
  )

  /* AUTOSCROLL near the top and bottom edge of the window while a section is held, so a box
     below the fold is reachable. The scroller is the nearest scrolling ancestor of the map; the
     target is read again after each step because the content moved under the pointer. */
  const draggingNow = dragging !== null
  useEffect(() => {
    if (!draggingNow) return
    let frame = 0
    const edge = 64
    const step = () => {
      const g = grab.current
      if (g === null) return
      const { x, y } = pointer.current
      const speed = y < edge ? -((edge - y) / edge) * 18 : y > window.innerHeight - edge ? ((y - (window.innerHeight - edge)) / edge) * 18 : 0
      if (speed !== 0) {
        let el: HTMLElement | null = document.querySelector('.shelf')
        while (el !== null && !(el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement
        ;(el ?? document.scrollingElement)?.scrollBy(0, speed)
        setDragging({ box: g.box, section: g.section, target: targetAt(x, y, g) })
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [draggingNow, targetAt])

  /* U undoes the batch the receipt shows, the one `U` primitive (`kit/undo.ts`). */
  useUndoHotkey(() => (receipt === null ? null : () => void undo()))

  /* THE POINTER DRAG. The lifted block follows nothing on screen (D313); the gap under the
     pointer opens instead, and the release drops there. */
  const drag = useRef<{ id: number } | null>(null)
  const gapAt = (x: number, y: number): HTMLElement | null => {
    const hit = document.elementFromPoint(x, y)
    return hit instanceof Element ? (hit.closest('[data-shelf-gap]') as HTMLElement | null) : null
  }
  const dragHandlers = {
    onDragStart: (event: ReactPointerEvent<HTMLElement>) => {
      if (dest === null || busy) return
      drag.current = { id: event.pointerId }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onDragMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (drag.current?.id !== event.pointerId) return
      setOver(gapAt(event.clientX, event.clientY)?.dataset.shelfGap ?? null)
    },
    onDragEnd: (event: ReactPointerEvent<HTMLElement>) => {
      if (drag.current?.id !== event.pointerId) return
      drag.current = null
      const gap = gapAt(event.clientX, event.clientY)?.dataset.shelfGap
      setOver(null)
      if (gap) dropAt(gap)
    },
  }

  const gripHandlers = {
    onGripDown: (event: ReactPointerEvent<HTMLElement>, box: number, section: number) => {
      if (busy || event.button !== 0) return
      grab.current = { id: event.pointerId, x: event.clientX, y: event.clientY, box, section, started: false }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onGripMove: (event: ReactPointerEvent<HTMLElement>) => {
      const g = grab.current
      if (g === null || g.id !== event.pointerId) return
      if (event.buttons === 0) return endDrag()
      pointer.current = { x: event.clientX, y: event.clientY }
      if (!g.started && Math.hypot(event.clientX - g.x, event.clientY - g.y) < 4) return
      g.started = true
      setGripHint(false)
      setDragging({ box: g.box, section: g.section, target: targetAt(event.clientX, event.clientY, g) })
    },
    /* A DRAG ENDS ON ANY OF THESE, so a stuck one can never queue a move on a later click: the
       release, a cancel, capture taken away, or a move with no button down (a release missed
       outside the window). Only the release itself may queue. */
    onGripLost: (event: ReactPointerEvent<HTMLElement>) => {
      if (grab.current?.id === event.pointerId) endDrag()
    },
    onGripClick: (event: ReactMouseEvent<HTMLElement>, section: number, onLift: (section: number) => void) => {
      /* Enter and Space click with detail 0: the keyboard path opens the picker. */
      if (event.detail === 0) return onLift(section)
      if (dragSwallow.current) dragSwallow.current = false
      else setGripHint(true)
    },
    onGripEnd: (event: ReactPointerEvent<HTMLElement>) => {
      const g = grab.current
      if (g === null || g.id !== event.pointerId) return
      endDrag()
      if (g.started) dragSwallow.current = true
      if (!g.started || event.type === 'pointercancel') return
      const target = targetAt(event.clientX, event.clientY, g)
      if (target !== null) queue({ kind: 'section', box: g.box, first: g.section, last: g.section, toBox: target.box, before: target.before })
    },
  }

  const moving = cardMode ? chosenName : lifted?.scope === 'all' && source !== null ? boxName(source) : liftedName
  const gaps: Gaps = { over, name: moving, onPut: dropAt, busy }
  const destRecord = dest === null || dest === 'new' ? null : (byBox.get(dest) ?? null)
  const pairReady = dest !== null && source !== null && range !== null && (!cardMode || chosen.length > 0)
  /* A NOT-YET-REAL SPLIT (a negative `box`) IS NOT A DESTINATION FOR ANOTHER MOVE this same
     draft: `new_box` always allocates a fresh box, so a second drop into "the same" pending
     split has nothing real to land in until Confirm. Pick it up again, or Confirm first. */
  const destinations = working.filter((r) => r.box > 0)
  /* A box the draft has made or changed. */
  const isChanged = (r: WorkingBox) => r.box < 0 || dirtied.has(r.box)

  const editing = mode === 'edit'
  const dirty = moves.length > 0
  const queuedLine = dirty ? `${moves.length} ${moves.length === 1 ? 'change' : 'changes'} queued.` : ''

  /* ONE CAUSE, SAID ONCE. A failed press (a Confirm, or the receipt's Undo while it shows) already draws the sentence
     of a full disk or a damaged store, so the re-read's notice draws its title and press alone. */
  const readFault = readFailure === null ? null : storeFaultSentence(readFailure)
  const pressed = [failure, receipt === null ? null : undoFailure]
  const readFaultSaid = pressed.some((one) => one !== null && storeFaultSentence(one) === readFault)
  /* A re-read that failed is said once: in the receipt after an Undo, else under the toolbar. The receipt stands below
     every box, out of sight of the toolbar. */
  const mapUnread =
    readFailure === null ? null : (
      <Retry
        title="This map may be out of date."
        code={readFailure.code}
        detail={readFailure.message}
        retryLabel="Try Again"
        busy={rereading}
        onRetry={readAgain}
        compact
        className="shelf-unread"
      >
        {readFaultSaid ? null : readFault}
      </Retry>
    )
  const unreadInReceipt = receipt !== null && readFrom === 'receipt'

  return (
    <Page
      className="shelf"
      data-dragging={dragging === null ? undefined : 'true'}
      data-editing={editing ? 'true' : undefined}
      icon="box"
      /* R2 (kit-adoption): the header's actions slot holds at most one worded press. The
         mode switch (Cancel/Confirm, or Edit layout) is a second row of the page instead,
         never squeezed in beside the h1 (D275, R2). In Layout the view switch is hidden and keeps
         its room, so the head keeps its height. */
      actions={
        <div className="shelf-view-switch" data-editing={editing ? 'true' : undefined}>
          <ShelfSwitch view="shelf" onView={onView} />
        </div>
      }
      loading={records === null && readFailure === null}
      /* TWO THINGS REPLACE THE MAP. No box is nothing to lay out, so it says what fills it and draws no Layout
         press. A map never read says so. A failed re-read replaces nothing: the boxes, the receipt and its Undo stay,
         and the failure is said beside them. */
      empty={
        records !== null && records.length === 0 ? (
          <div className="bn-panel">
            <EmptyState
              icon="box"
              title="No boxes yet, so capture a card to make one."
              actions={
                <Button variant="primary" icon="camera" onClick={() => (window.location.hash = '#/capture')}>
                  Capture a Card
                </Button>
              }
            />
          </div>
        ) : readFailure === null || records !== null ? null : (
          <Retry title="Could not read your boxes" code={readFailure.code} detail={readFailure.message} retryLabel="Try Again" busy={rereading} onRetry={readAgain}>
            {storeFaultSentence(readFailure)}
          </Retry>
        )
      }
    >
      <div className={editing ? 'shelf-mode-bar bn-pinbar' : 'shelf-mode-bar'} data-editing={editing ? 'true' : undefined}>
        {editing ? (
          <>
            <Button onClick={cancelEdit} disabled={busy}>
              Cancel
            </Button>
            {/* Held while a sent Confirm is unsettled: Try Again reads the boxes first. */}
            <Button variant="primary" onClick={() => void confirm()} disabled={busy || !dirty || unsettled !== null} busy={busy}>
              Confirm
            </Button>
            <p className="shelf-mode-line bn-pinbar-line" role="status">
              {/* Beside the notice of a failed re-read the row holds the count alone, so the notice keeps its words. The
                  number stays with its noun: on a narrow page the count takes two lines, never three, and the bar keeps
                  its height. */}
              {failure === null && mapUnread !== null && !unreadInReceipt
                ? queuedLine.replace(' ', '\u00a0')
                : `Editing the layout. ${queuedLine || (lifted !== null ? '' : gripHint ? 'Drag to move it, or press the arrow.' : 'Drag a section to move it.')}`}
            </p>
          </>
        ) : (
          <Button variant="primary" icon="grip" onClick={enterEdit} disabled={records === null || entering || busy} busy={entering}>
            Layout
          </Button>
        )}
        {failure !== null || mapUnread === null || unreadInReceipt ? null : <Answer oneLine>{mapUnread}</Answer>}
      </div>
      {/* A refused or unanswered press answers under the bar, not in it: the bar stays at the top of the window, and a
          notice of several lines in it would cover the boxes. A refused Confirm leaves the layout open, except where a
          box's cards changed (`draftIsStale`). So outside the layout a failure is that refusal, a Confirm with no
          answer that a read shows as saved, or the press that opens it. It takes a row above the first box, so it
          closes. */}
      {failure === null ? null : (
        <Answer>
          <Answered
            failure={failure}
            title={failure.unsaved ? unsavedLayoutTitle(failure) : failure.unconfirmed ? unconfirmedLayoutTitle(failure, readFailure === null) : failureTitle(failure, editing ? 'confirm' : 'layout', readFailure === null)}
            action={<IconButton size="sm" icon="x" label="Close" onClick={() => setFailure(null)} />}
          />
          {unreadInReceipt ? null : mapUnread}
        </Answer>
      )}

      {/* A move's two boxes stand source first, whichever was used last, so the words are hidden there. They keep
          their line, so nothing under them shifts. */}
      {records !== null && working.length > 0 ? (
        <p className="shelf-order bn-label bn-label-tight" data-pair={pairReady ? 'true' : undefined}>
          Most recent first
        </p>
      ) : null}

      {editing && lifted !== null && source !== null && range !== null ? (
        <LiftBar
          name={liftedName}
          source={source}
          lifted={lifted}
          range={range}
          destinations={destinations}
          dest={dest}
          chosenName={cardMode ? chosenName : null}
          canPickCards={!dirtied.has(source.box)}
          dirtied={dirtied}
          onScope={(scope) => {
            /* A press on the lit choice keeps the picked cards and the picked box. */
            if (scope === lifted.scope) return
            const next = { ...lifted, scope }
            setLifted(next)
            setPicked(null)
            /* Cards are picked before their box. A box with no place left for what moves is let go. */
            if (scope === 'cards' || (dest === source.box && !hasOtherPlace(source, next))) setDest(null)
          }}
          onDest={setDest}
          onCancel={putDown}
        />
      ) : null}

      {editing && cardMode && dest === null ? (
        sourceRead.failure !== null ? (
          <CardsUnread read={sourceRead} />
        ) : (
          <CardPicker
            cards={sectionCards}
            loading={sourceCards === null}
            picked={picked}
            onPick={(at) =>
              setPicked((was) => (was === null || was.from !== was.to ? { from: at, to: at } : { from: was.from, to: at }))
            }
          />
        )
      ) : null}

      {editing && cardMode && dest !== lifted?.box && destRead.failure !== null ? <CardsUnread read={destRead} /> : null}

      {records === null ? null : pairReady && source !== null && range !== null ? (
        <div className="shelf-pair" aria-label="The two boxes, side by side">
          <BoxRow
            record={source}
            changed={isChanged(source)}
            picked={chosen.length}
            fullest={fullest}
            range={range}
            lifted={lifted}
            dragHandlers={dragHandlers}
            busy={busy}
            gaps={dest === source.box ? gaps : undefined}
            reorder={dest === source.box}
            editing={editing}
            cardGaps={dest === source.box && cardMode ? sourceCards : null}
            skip={chosen.map((c) => c.index)}
            page={pageOf[source.box] ?? 0}
            onPage={turnTo}
          />
          {/* A card range lands between cards, so the far box offers no gap until its cards are read. */}
          {dest === source.box ? null : (
            <BoxRow
              record={destRecord}
              changed={destRecord !== null && isChanged(destRecord)}
              fullest={fullest}
              gaps={cardMode && destCards === null ? undefined : gaps}
              editing={editing}
              cardGaps={cardMode ? destCards : null}
              page={destRecord === null ? 0 : (pageOf[destRecord.box] ?? 0)}
              onPage={turnTo}
            />
          )}
        </div>
      ) : (
        <div className="shelf-boxes">
          {working.map((record) => (
            <BoxRow
              key={record.box}
              record={record}
              changed={isChanged(record)}
              picked={chosen.length}
              fullest={fullest}
              range={lifted !== null && lifted.box === record.box ? range : null}
              lifted={lifted}
              busy={busy}
              editing={editing}
              dragging={dragging}
              gripHandlers={gripHandlers}
              page={pageOf[record.box] ?? 0}
              onPage={turnTo}
              onLift={
                /* NOT OUT OF A PENDING NEW BOX (a negative `box`): the server has not made it,
                   so a move out of it could never be confirmed. */
                editing && record.box > 0
                  ? (section) => {
                      setPicked(null)
                      setLifted({ box: record.box, section, scope: 'one' })
                      setDest(null)
                    }
                  : undefined
              }
            />
          ))}
        </div>
      )}

      {receipt === null ? null : (
        <MoveReceipt
          result={receipt}
          undone={undone}
          busy={busy}
          failure={undone === null ? undoFailure : null}
          mapUnread={unreadInReceipt ? mapUnread : null}
          onUndo={() => void undo()}
          onDone={() => setReceipt(null)}
        />
      )}
    </Page>
  )
}

/** The one sentence the owner reads when a press fails, by the press: opening the layout saves nothing, and an
 *  undo is not a save. `store_busy` never took the write lock, so nothing was written. `draft_stale`: a box the
 *  draft saw changed since Layout was pressed (a capture, a sale, an S on the rig, another device's edit), so
 *  nothing in the draft was applied, and the map has read the boxes again. An undo that got no answer may have
 *  applied, and a full disk or a damaged store is named there in place of the next press. Every other failure keeps
 *  the plain title, with the server's words behind it. `mapRead`: the read after the press worked, so the map is the
 *  store's own. */
function failureTitle(failure: Failure, press: 'layout' | 'confirm' | 'undo', mapRead = true): string {
  const { code } = failure
  /* Only a Confirm is refused this way, and it has left the layout by the time this is read. */
  if (draftIsStale(failure)) {
    return `A box's cards changed since Layout was pressed, so nothing in the draft was applied.${mapRead ? ' The map shows it as it is now.' : ''}`
  }
  if (press === 'layout') return 'Could not open the layout.'
  if (code === 'store_busy') {
    return press === 'undo'
      ? 'Another save is still running, so nothing was undone. Press Undo again.'
      : 'Another save is still running, so nothing was moved. Press Confirm again.'
  }
  if (press === 'undo') {
    return failureGotNoAnswer(failure)
      ? unconfirmedLine(unconfirmedSaid(failure, () => unconfirmedWrite('undo', 'Check the boxes before you press Undo again.')))
      : 'The move was not undone. Move the cards back by hand or with a new layout.'
  }
  return 'That layout did not save.'
}

/** The server refused the draft because a box it was drawn over has changed. */
function draftIsStale({ code }: Failure): boolean {
  return code === 'draft_stale' || code === 'section_gone'
}

/** A Confirm with no answer. A saved layout's steps for the hands never arrived, so once the map is read again this
 *  says what to do either way. Until then the draft is still queued, and the press is the read. */
function unconfirmedLayoutTitle(failure: Failure, mapRead: boolean): string {
  return unconfirmedLine(
    unconfirmedSaid(failure, () =>
      unconfirmedWrite(
        'layout',
        mapRead
          ? 'The map shows what the store holds now. If your changes are on it, open each box you changed to find the cards that moved, then move them by hand to match. If not, press Layout and make them again.'
          : 'Your changes are still queued. Press Try Again to read the boxes, which shows whether they were saved.',
      ),
    ),
  )
}

/** A Confirm with no answer, where each box the draft takes from reads as it did before: nothing was saved and the
 *  draft is still queued. */
function unsavedLayoutTitle(failure: Failure): string {
  const fault = storeFaultSentence(failure)
  return unconfirmedLine(
    unconfirmedWrite(
      'layout',
      `Nothing was moved: the boxes read as they did before, and your changes are still queued. ${fault ?? 'Press Confirm to try them again.'}`,
    ),
  )
}

/** A refused press's own notice. A full disk and a damaged store stand in sight (`storeFaultSentence`), once: a title
 *  for a write with no answer already holds the sentence. */
function Answered({ failure, title, action }: { readonly failure: Failure; readonly title: string; readonly action?: ReactNode }) {
  const fault = storeFaultSentence(failure)
  return (
    <Refusal title={title} code={failure.code} detail={failure.message} action={action} compact>
      {fault === null || title.includes(fault) ? null : fault}
    </Refusal>
  )
}

/** The cards of a box could not be read: said where they would have been, with the press that reads them again. */
function CardsUnread({ read }: { readonly read: BoxCards }) {
  return read.failure === null ? null : (
    <FailureNotice failure={read.failure} title="Could not read the cards." onRetry={read.retry} busy={read.busy} retryLabel="Try Again" compact />
  )
}

function LiftBar({
  name,
  source,
  lifted,
  range,
  destinations,
  dest,
  chosenName,
  canPickCards,
  dirtied,
  onScope,
  onDest,
  onCancel,
}: {
  readonly name: string
  readonly source: WorkingBox
  readonly lifted: Lifted
  readonly range: { first: number; last: number }
  readonly destinations: readonly WorkingBox[]
  readonly dest: Dest | null
  readonly chosenName: string | null
  readonly canPickCards: boolean
  /** Boxes the draft has already touched (D264, the re-review's finding, 2026-09-28): in
   *  card mode a range cannot aim at one of these either, not only pick up FROM one — its
   *  card list is fetched live, and an earlier queued move already made that live shape
   *  wrong. */
  readonly dirtied: ReadonlySet<number>
  readonly onScope: (scope: Scope) => void
  readonly onDest: (dest: Dest) => void
  readonly onCancel: () => void
}) {
  const total = source.sections_detail.length
  const after = total - lifted.section
  const count = movingCount(source, range.first, range.last)
  const cardMode = lifted.scope === 'cards'
  const scopes: { value: Scope; label: string }[] = [{ value: 'one', label: 'This Section' }]
  if (after > 0) scopes.push({ value: 'after', label: after === 1 ? 'This and the Next' : `This and the ${after} After It` })
  if (total > 1) scopes.push({ value: 'all', label: 'The Whole Box' })
  if (canPickCards) scopes.push({ value: 'cards', label: 'Some Cards' })
  const others = destinations.filter((r) => r.box !== source.box)
  const what = cardMode ? chosenName || 'No card picked' : lifted.scope === 'all' ? boxName(source) : name
  const sourceChanged = cardMode && dirtied.has(source.box)
  return (
    <section className="shelf-lift" aria-label="Move sections">
      <p className="shelf-lift-line" aria-live="polite">
        {cardMode && !chosenName ? (
          <>
            <strong>{name}</strong>. Pick a card, or a first and a last card.
          </>
        ) : dest === null ? (
          <>
            <strong>{what}</strong>{cardMode ? '' : `, ${cards(count)}`}. Which box does it go to?
          </>
        ) : (
          <>
            <strong>{what}</strong>{cardMode ? '' : `, ${cards(count)}`}. Drag it to a gap, or press a gap.
          </>
        )}
      </p>
      <Segmented value={lifted.scope} label="What moves" options={scopes} onChange={onScope} />
      <div className="shelf-dests" role="group" aria-label="Which box">
        {others.map((r) => {
          /* A CARD RANGE CANNOT AIM AT A BOX THIS DRAFT ALREADY CHANGED: its gaps come from
             a live fetch that does not know about an earlier queued move. */
          const changed = cardMode && dirtied.has(r.box)
          return (
            <Button
              key={r.box}
              variant={dest === r.box ? 'primary' : 'default'}
              aria-pressed={dest === r.box}
              disabled={changed || (cardMode && !chosenName)}
              title={changed ? 'Already changed in this draft' : undefined}
              onClick={() => onDest(r.box)}
            >
              {boxName(r)}
              {changed ? ' (already changed)' : ''}
            </Button>
          )
        })}
        {hasOtherPlace(source, lifted) ? (
          <Button
            variant={dest === source.box ? 'primary' : 'default'}
            aria-pressed={dest === source.box}
            disabled={sourceChanged || (cardMode && !chosenName)}
            title={sourceChanged ? 'Already changed in this draft' : undefined}
            onClick={() => onDest(source.box)}
          >
            <span>
              Another Place in <span data-typed>{boxName(source)}</span>
            </span>
            {sourceChanged ? ' (already changed)' : ''}
          </Button>
        ) : null}
        {cardMode ? null : (
          <Button variant={dest === 'new' ? 'primary' : 'default'} aria-pressed={dest === 'new'} icon="plus" onClick={() => onDest('new')}>
            New Box
          </Button>
        )}
        <Button variant="quiet" onClick={onCancel} kbd="Esc">
          Put Down
        </Button>
      </div>
    </section>
  )
}

/* THE LIFTED SECTION'S CARDS. One press picks a card; a second press picks the last card of
 * a range; a third starts again. */
function CardPicker({
  cards: list,
  loading,
  picked,
  onPick,
}: {
  readonly cards: readonly InventoryCard[]
  readonly loading: boolean
  readonly picked: { from: number; to: number } | null
  readonly onPick: (at: number) => void
}) {
  const lo = picked === null ? -1 : Math.min(picked.from, picked.to)
  const hi = picked === null ? -1 : Math.max(picked.from, picked.to)
  if (loading) return <p className="shelf-cards-empty bn-muted">Reading the cards…</p>
  if (list.length === 0) return <p className="shelf-cards-empty bn-muted">This section holds no cards.</p>
  return (
    <ol className="shelf-cards" aria-label="The cards in this section">
      {list.map((card, at) => (
        <li key={card.index}>
          <Button
            variant={at >= lo && at <= hi ? 'primary' : 'default'}
            aria-pressed={at >= lo && at <= hi}
            className="shelf-card"
            onClick={() => onPick(at)}
          >
            <span className="shelf-card-number bn-tnum bn-muted">{card.place?.card ?? at + 1}</span>
            <span className="shelf-card-name bn-clamp-2" title={cardName(card)}>{cardName(card)}</span>
          </Button>
        </li>
      ))}
    </ol>
  )
}

type Gaps = {
  readonly over: GapId | null
  readonly name: string
  readonly onPut: (gap: GapId) => void
  readonly busy: boolean
}

/** `seam`: the gap stands over two tiles, so it takes a ground of its own. */
function Gap({ gaps, id, where, seam = false }: { readonly gaps: Gaps; readonly id: GapId; readonly where: string; readonly seam?: boolean }) {
  return (
    <Button
      variant={seam ? 'default' : 'ghost'}
      className="shelf-gap"
      data-shelf-gap={id}
      data-over={gaps.over === id ? 'true' : undefined}
      disabled={gaps.busy}
      aria-label={`Put ${gaps.name} ${where}`}
      onClick={() => gaps.onPut(id)}
    >
      <Icon name="plus" size={14} />
      <span className="shelf-gap-text">Put here</span>
    </Button>
  )
}

/** One box, drawn horizontally: sections run left (the far back, card 1) to right (the near
 *  end, nearest the owner) (D264, D260). `editing` gates the grip and the gaps: the map is
 *  read-only outside edit mode. `cardGaps`, given, means a card range's own gaps replace the
 *  section blocks: a gap in front of every on-hand card, and one at each section's end. */
function BoxRow({
  record,
  fullest,
  range,
  lifted,
  onLift,
  gaps,
  reorder,
  dragHandlers,
  busy,
  editing,
  cardGaps,
  skip,
  dragging,
  gripHandlers,
  page,
  onPage,
  changed,
  picked = 0,
}: {
  /** The draft has changed this box. */
  readonly changed?: boolean
  /** How many cards of the lifted section are picked to move. */
  readonly picked?: number
  readonly page: number
  readonly onPage: (box: number, page: number) => void
  readonly dragging?: Dragging | null
  readonly gripHandlers?: {
    onGripDown: (e: ReactPointerEvent<HTMLElement>, box: number, section: number) => void
    onGripMove: (e: ReactPointerEvent<HTMLElement>) => void
    onGripEnd: (e: ReactPointerEvent<HTMLElement>) => void
    onGripLost: (e: ReactPointerEvent<HTMLElement>) => void
    onGripClick: (e: ReactMouseEvent<HTMLElement>, section: number, onLift: (section: number) => void) => void
  }
  readonly record: WorkingBox | null
  readonly fullest: number
  readonly range?: { first: number; last: number } | null
  readonly lifted?: Lifted | null
  readonly onLift?: (section: number) => void
  readonly gaps?: Gaps
  readonly reorder?: boolean
  readonly dragHandlers?: {
    onDragStart: (e: ReactPointerEvent<HTMLElement>) => void
    onDragMove: (e: ReactPointerEvent<HTMLElement>) => void
    onDragEnd: (e: ReactPointerEvent<HTMLElement>) => void
  }
  readonly busy?: boolean
  readonly editing: boolean
  /** Card mode: this box's cards, so a gap sits in front of each one. */
  readonly cardGaps?: readonly InventoryCard[] | null
  readonly skip?: readonly number[]
}) {
  if (record === null) {
    return (
      <section className="shelf-box" aria-label="New Box">
        <header className="shelf-box-head">
          <h2 className="shelf-box-name">New Box</h2>
          <span className="shelf-box-count">Empty</span>
        </header>
        <div className="shelf-box-body">{gaps ? <Gap gaps={gaps} id="end" where="into a new box" /> : null}</div>
      </section>
    )
  }
  const sections = record.sections_detail
  const cardMode = cardGaps !== undefined && cardGaps !== null
  const perSection = cardMode ? bySection(cardGaps) : null
  const inRange = (s: number) => range != null && s >= range.first && s <= range.last && !(cardMode && reorder)
  /* In a section reorder, no gap is offered inside or right after the moved sections: it
     would put them where they already are. */
  const offered = (before: number | null) => {
    if (!reorder || range == null || cardMode) return true
    if (before === null) return range.last < sections.length
    return before < range.first || before > range.last + 1
  }
  const where = (d: SectionDetail) => `just on the far side of ${sectionName(d)}, in ${boxName(record)}`
  /* While some of its cards move, the section stays, so it is not lit and counts the picked ones instead. */
  const some = (s: number) => lifted?.scope === 'cards' && inRange(s)
  const block = (d: WorkingSection) => (
    <div
      className={d.moved ? 'shelf-block bn-changed' : 'shelf-block'}
      data-lifted={(inRange(d.section) && !some(d.section)) || (dragging != null && dragging.box === record.box && dragging.section === d.section) ? 'true' : undefined}
      data-some={some(d.section) ? 'true' : undefined}
      data-empty={d.count === 0 ? 'true' : undefined}
      onPointerDown={editing && inRange(d.section) && dragHandlers ? dragHandlers.onDragStart : undefined}
      onPointerMove={editing && inRange(d.section) && dragHandlers ? dragHandlers.onDragMove : undefined}
      onPointerUp={editing && inRange(d.section) && dragHandlers ? dragHandlers.onDragEnd : undefined}
      onPointerCancel={editing && inRange(d.section) && dragHandlers ? dragHandlers.onDragEnd : undefined}
    >
      <span className="shelf-block-text">
        {/* A narrow row cuts a name the person typed, so the whole name shows on hover. */}
        <span className="shelf-block-name bn-truncate" title={sectionName(d)} data-typed={d.name === null ? undefined : ''}>{sectionName(d)}</span>
        {some(d.section) && picked > 0 ? (
          <Pill tone="accent" size="sm" className="shelf-block-picked">
            {picked} of {d.count}
          </Pill>
        ) : (
          <span className="shelf-block-count">{cards(d.count)}</span>
        )}
      </span>
      {editing && onLift && !gaps && d.count > 0 ? (
        <span className="shelf-block-tools">
          {/* THE GRIP DRAGS. Enter or Space on it opens the picker (the keyboard path); a mouse
              click that did not drag answers in the bar's line. The arrow beside it is the picker too. */}
          <IconButton
            icon="grip"
            label="Drag Section"
            name={`Drag section ${sectionName(d)} of ${boxName(record)}. Press Enter to choose a box.`}
            className="shelf-grip"
            disabled={busy}
            onPointerDown={gripHandlers ? (e) => gripHandlers.onGripDown(e, record.box, d.section) : undefined}
            onPointerMove={gripHandlers?.onGripMove}
            onPointerUp={gripHandlers?.onGripEnd}
            onPointerCancel={gripHandlers?.onGripEnd}
            onLostPointerCapture={gripHandlers?.onGripLost}
            onClick={gripHandlers ? (e) => gripHandlers.onGripClick(e, d.section, onLift) : undefined}
          />
          <IconButton
            icon="arrowRight"
            label="Move Section"
            name={`Move section ${sectionName(d)} of ${boxName(record)}. Press to choose a box.`}
            pressed={lifted != null && lifted.box === record.box && lifted.section === d.section}
            disabled={busy}
            onClick={() => onLift(d.section)}
          />
        </span>
      ) : null}
    </div>
  )
  const target = dragging?.target?.box === record.box ? dragging.target : null
  const slot = (d: WorkingSection, at: number) => (
    <li
      key={d.section}
      className={cardMode && gaps ? 'shelf-slot' : d.count === 0 ? 'shelf-slot shelf-empty-slot' : 'shelf-slot shelf-section'}
      style={blockStyle(d.count, fullest)}
      data-shelf-slot={d.section}
    >
      {target?.before === d.section ? <span className="shelf-drop-mark" data-edge="start" aria-hidden="true" /> : null}
      {target !== null && target.before === null && at === sections.length - 1 ? <span className="shelf-drop-mark" data-edge="end" aria-hidden="true" /> : null}
      {gaps && !cardMode && offered(d.section) ? <Gap gaps={gaps} id={`s:${d.section}`} where={where(d)} seam /> : null}
      {cardMode && gaps ? (
        <div className="shelf-card-gaps" aria-label={sectionName(d)}>
          <span className="shelf-block-name">{sectionName(d)}</span>
          {(perSection?.get(d.section) ?? [])
            .map((card, n) => ({ card, number: card.place?.card ?? n + 1 }))
            .filter(({ card }) => !(skip ?? []).includes(card.index))
            .map(({ card, number }) => (
              <div key={card.index} className="shelf-card-row">
                <Gap gaps={gaps} id={`c:${card.index}`} where={`just on the far side of ${cardName(card)}, in ${boxName(record)}`} />
                <span className="shelf-card-number bn-tnum bn-muted">{number}</span>
                <span className="shelf-card-line bn-clamp-2" title={cardName(card)}>{cardName(card)}</span>
              </div>
            ))}
          <Gap gaps={gaps} id={`e:${d.section}`} where={`at the end of ${sectionName(d)}, in ${boxName(record)}`} />
        </div>
      ) : (
        block(d)
      )}
    </li>
  )
  /* The press at the near end of the box, drawn only where the row shows the last section. */
  const tail =
    gaps && cardMode && sections.length === 0 ? (
      <li className="shelf-slot shelf-tail">
        <Gap gaps={gaps} id="end" where={`into ${boxName(record)}`} />
      </li>
    ) : gaps && !cardMode && offered(null) ? (
      <li className="shelf-slot shelf-tail">
        <Gap gaps={gaps} id="end" where={`at the end of ${boxName(record)} nearest you`} seam />
      </li>
    ) : null
  return (
    <section
      className={changed ? 'shelf-box bn-changed' : 'shelf-box'}
      aria-label={boxName(record)}
      data-seams={gaps && !cardMode ? 'true' : undefined}
      data-shelf-box={record.box}
      data-drop={target === null ? undefined : 'true'}
    >
      <header className="shelf-box-head">
        <h2 className="shelf-box-name" data-typed>{boxName(record)}</h2>
        {editing && record.box < 0 ? <span className="shelf-box-count shelf-box-note">Confirm before you move these again.</span> : null}
        <span className="shelf-box-count">{cards(record.on_hand)}</span>
      </header>
      <BoxSections
        sections={sections}
        drawn={`${editing} ${onLift !== undefined} ${gaps !== undefined} ${cardMode ? cardGaps.length : ''} ${skip?.length ?? 0}`}
        page={page}
        onPage={(next) => onPage(record.box, next)}
        slot={slot}
        tail={tail}
        mark={target === null ? undefined : target.before}
      />
    </section>
  )
}

/** A box's sections between its Back and its Front. Where the width cannot hold each one at its narrowest, the row draws
 *  equal slots, and an end with more sections holds a slot that says how many there are and how many cards they hold. A
 *  press on it draws them. Nothing scrolls sideways, so no section is out of sight without a word. */
function BoxSections({
  sections,
  drawn,
  page,
  onPage,
  slot,
  tail,
  mark,
}: {
  readonly sections: readonly SectionDetail[]
  /** What a slot's width rests on besides the sections: a new value measures the row again. */
  readonly drawn: string
  readonly page: number
  readonly onPage: (page: number) => void
  readonly slot: (d: SectionDetail, at: number) => ReactNode
  readonly tail: ReactNode
  /** Where a held section would land: in front of this section, `null` at the near end, `undefined` in another box. */
  readonly mark: number | null | undefined
}) {
  const row = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const shape = `${width} ${drawn} ${sections.map((d) => `${d.count} ${d.name ?? ''}`).join()}`
  const [fit, setFit] = useState<{ readonly shape: string; readonly slots: number } | null>(null)
  const slots = fit?.shape === shape ? fit.slots : 0

  useLayoutEffect(() => {
    const at = row.current
    if (at === null) return undefined
    let live = true
    setWidth(at.clientWidth)
    const watch = new ResizeObserver(() => setWidth(at.clientWidth))
    watch.observe(at)
    /* A count is wider or narrower in its own font than in the one that stood in for it. */
    void document.fonts.ready.then(() => {
      if (live) setFit(null)
    })
    return () => {
      live = false
      watch.disconnect()
    }
  }, [])
  /* Measured before the paint, while every section is drawn, so nothing moves when the word appears. */
  useLayoutEffect(() => {
    if (fit?.shape === shape) return
    const list = row.current?.querySelector('ol')
    if (list) setFit({ shape, slots: slotsFor(list) })
  }, [fit, shape])

  const pages = slots > 0 && sections.length > slots ? pagesOf(sections.length, slots) : null
  const at = pages === null ? 0 : Math.min(page, pages.length - 1)
  const [start, length] = pages?.[at] ?? ([0, sections.length] as const)
  const end = start + length
  const before = sections.slice(0, start)
  const after = sections.slice(end)

  /* A press on a word that the next page does not draw would leave the keyboard on nothing, so it moves to the word
     that is drawn. */
  const turned = useRef(false)
  const turn = (to: number) => {
    turned.current = row.current?.contains(document.activeElement) ?? false
    onPage(to)
  }
  useLayoutEffect(() => {
    if (!turned.current) return
    turned.current = false
    if (document.activeElement === document.body) row.current?.querySelector<HTMLElement>('[data-shelf-word] button')?.focus({ preventScroll: true })
  }, [at])

  return (
    <div className="shelf-row" data-crowded={slots > 0 ? 'true' : undefined} ref={row}>
      <span className="shelf-end bn-label bn-label-tight" aria-hidden="true">Back</span>
      <ol className="shelf-box-body">
        {sections.length === 0 && mark !== undefined ? <span className="shelf-drop-mark" data-edge="start" aria-hidden="true" /> : null}
        {before.length === 0 ? null : (
          /* A drop here lands before the first section shown. */
          <MoreSections key="back" sections={before} toward="back" before={sections[start]?.section} onPress={() => turn(at - 1)} />
        )}
        {sections.slice(start, end).map((d, i) => slot(d, start + i))}
        {after.length === 0 ? (
          tail
        ) : (
          /* A drop here lands before the first section it stands for. */
          <MoreSections key="front" sections={after} toward="front" before={after[0]?.section} mark={mark} onPress={() => turn(at + 1)} />
        )}
      </ol>
      <span className="shelf-end bn-label bn-label-tight" aria-hidden="true">Front</span>
    </div>
  )
}

/** The slot that counts the sections out of sight toward one end of a box, and the press that draws them. */
function MoreSections({
  sections,
  toward,
  before,
  mark,
  onPress,
}: {
  readonly sections: readonly SectionDetail[]
  readonly toward: 'back' | 'front'
  /** The section a drop on this slot lands in front of. */
  readonly before: number | undefined
  readonly mark?: number | null
  readonly onPress: () => void
}) {
  const held = count(sections.length, 'Section')
  const inThem = count(sections.reduce((sum, d) => sum + d.count, 0), 'Card')
  return (
    <li className="shelf-slot shelf-more" data-shelf-slot={before} data-shelf-word={toward}>
      {mark === before ? <span className="shelf-drop-mark" data-edge="start" aria-hidden="true" /> : null}
      <Button variant="tint" className="shelf-more-press bn-btn-small-type bn-tnum bn-focus-inset" aria-label={`+${held}, ${inThem}. Show the next sections toward the ${toward}.`} onClick={onPress}>
        <span className="shelf-more-sections">+{held}</span>
        <span className="shelf-more-cards bn-medium">
          {toward === 'back' ? <Icon name="arrowLeft" size={12} /> : null}
          {inThem}
          {toward === 'front' ? <Icon name="arrowRight" size={12} /> : null}
        </span>
      </Button>
    </li>
  )
}

/** A REFUSAL ANSWERS THE PRESS WHERE IT WAS MADE (D313). Under a receipt's presses it lies over the
 *  page and moves nothing; under the toolbar it takes its own row, so it covers no box. It
 *  scrolls itself into view so it cannot land off screen. `onRoom` hears its height, for a caller
 *  that keeps room under it inside the page. `oneLine`: the notice of a failed re-read alone, which
 *  the toolbar holds the height of, so it moves nothing there. */
function Answer({ children, onRoom, oneLine = false }: { readonly children: ReactNode; readonly onRoom?: (height: number) => void; readonly oneLine?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  useEffect(() => {
    const answer = ref.current
    if (answer === null || onRoom === undefined) return undefined
    const watch = new ResizeObserver(() => onRoom(answer.offsetHeight))
    watch.observe(answer)
    return () => {
      watch.disconnect()
      onRoom(0)
    }
  }, [onRoom])
  return (
    <div className={oneLine ? 'shelf-answer shelf-answer-line' : 'shelf-answer'} ref={ref} role="alert">
      {children}
    </div>
  )
}

function MoveReceipt({
  result,
  undone,
  busy,
  failure,
  mapUnread,
  onUndo,
  onDone,
}: {
  readonly result: SectionMoveBatchResult
  readonly undone: 'now' | 'already' | null
  readonly busy: boolean
  readonly failure: Failure | null
  /** The notice of a read that failed after an Undo. */
  readonly mapUnread: ReactNode
  readonly onUndo: () => void
  readonly onDone: () => void
}) {
  /* The steps for the hands open below every box, so the Confirm that drew them brings them into view. */
  const receipt = useRef<HTMLElement>(null)
  useEffect(() => {
    receipt.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  /* The answer lies over the page under the presses, so the page keeps that much room below the receipt. */
  const [room, setRoom] = useState(0)
  return (
    <section
      className="shelf-receipt"
      aria-label="What to do with your hands"
      ref={receipt}
      style={{ '--shelf-answer-room': `${room}px` } as CSSProperties}
    >
      <h2 className="shelf-receipt-head">
        {/* The person may have carried the steps out before the Undo, and the steps are gone from the screen. */}
        {undone === null ? result.receipt.heading : `${undone === 'already' ? 'Already undone' : 'Undone'}. If you moved any cards, put them back.`}
      </h2>
      {undone !== null ? null : (
        <>
          <ol className="shelf-receipt-steps">
            {result.receipt.steps.map((step, i) => (
              <li key={`${i}-${step}`}>{step}</li>
            ))}
          </ol>
          {result.receipt.renumbered.length === 0 ? null : (
            <ul className="shelf-receipt-renumbered">
              {result.receipt.renumbered.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {[result.receipt.owed ?? '', ...result.receipt.next_capture]
            .filter((line) => line !== '')
            .map((line) => (
              <p key={line} className="shelf-receipt-note">
                {line}
              </p>
            ))}
        </>
      )}
      <div className="shelf-receipt-actions">
        {undone !== null ? null : <IconButton icon="undo" label="Undo" name="Undo this layout" kbd="U" busy={busy} disabled={busy} onClick={onUndo} />}
        <Button onClick={onDone}>Done</Button>
        {failure === null && mapUnread === null ? null : (
          /* Keyed, so that a refusal drawn above the notice brings the whole answer into view. */
          <Answer key={failure === null ? 'unread' : 'refused'} onRoom={setRoom}>
            {failure === null ? null : <Answered failure={failure} title={failureTitle(failure, 'undo')} />}
            {mapUnread}
          </Answer>
        )}
      </div>
    </section>
  )
}
