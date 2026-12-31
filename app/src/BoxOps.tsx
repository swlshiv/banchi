import { byteSize } from './kit/dataRules'
import { titleCase } from './CardHero'
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { afterWrite } from './afterWrite'

import type {
  BoxClaimResult,
  BoxDeleteResult,
  BoxRecord,
  GameEntry,
  JoinAgainRun,
  LeftCard,
  BoxListingPlan,
  BoxListingRow,
  BoxPhotoPlan,
  Listing,
  ListingReleaseResult,
  MoveCardsResult,
  MovedCard,
  PhotoReclaimResult,
  Place,
  ProductEntry,
  SectionDetail,
} from './types'
import type { BoxPress, Failure } from './server'
import {
  BOX_CHANGED,
  applyBoxClaims,
  boxChangedSaid,
  getBoxes,
  deleteBox,
  describeFailure,
  getBoxListings,
  getBoxPhotos,
  getGames,
  moveCards,
  reclaimBoxPhotos,
  releaseBoxListings,
  updateBox,
  cardAim,
  cardThatLeft,
  sectionGoneLine,
  gotNoAnswer,
  noAnswerFailure,
  noAnswerToast,
  refusalToast,
  storeFaultSentence,
  unconfirmedWrite,
  writeMark,
} from './server'
import { nonEmptySections, spansOf } from './position'
import { ReadingAge } from './CardLocations'
import { runDay } from './RunsStage'
import { monthDay } from './dates'
import { figureWrittenAt, readingAgo, readingBound, staleReading } from './cardState'
import {
  Button, CardPicker, type PickOption, FailureNotice, Icon, IconButton, Notice, Pill, Select, SectionPicker, SettingsCensus, SettingsEditor, SettingsFigures, SettingsGroup, SettingsOp,
  SettingsTrouble, Stat, boxesMostRecentFirst, count, useSheetWrite, type PickGroup,
  SaidRegion, ServerSaid, Switch, WrapInput,
} from './kit'
import { boxTitle, UNNAMED_BOX } from './kit/data'
import { clearToastAction, dismissToast, toast } from './kit/toast'
import { Dialog as Overlay, Popover } from './kit/overlay'
import { useHoldUnsavedWork } from './useLeaveWarning'
import './BoxOps.css'

/* The box operations — D20's object, made visible and editable.
 *
 * `BoxIdentity` is the reading: number, name, lid, census and the track, drawn at the top of
 * the box's own walk. `BoxOps` is the "Manage box" sheet: rename, dividers, seal, claims over
 * the ticked cards, move, and — last, and red — the three destructive operations. Every write
 * route answers with the box row it wrote and nothing here patches that into anything: every
 * write runs inside `afterWrite`, which re-reads the boxes AND the inventory together whatever
 * the write came to, because a divider edit relabels every card in the box.
 */

/** The word `state` carries when the lid is on. */

/** No listing records handed down. Not the same as "this store has listed nothing". */
const NO_LISTINGS: Readonly<Record<string, Listing>> = {}

/* HOW STALE THE STALEST LISTING FIGURE OF THIS BOX'S CARDS IS. The map is the one the box read
 * answers with: the listings of the SKUs this box's cards carry (`do_inventory_box`).
 *
 * IT IS THE OLDEST AND NOT THE NEWEST, WHICH IS THE WHOLE POINT. One SKU read an hour ago says
 * nothing of the others, and the newest stamp would claim a freshness the box does not have.
 * The oldest is a BOUND rather than a stamp (nothing in the map is older than it), so it can
 * understate freshness and can never overstate it, and it is worded as a bound so it is not
 * mistaken for a reading taken then. The per-SKU age is on every line of the release plan. */
/** The oldest `live_as_of` in the map — a BOUND on staleness, not any one SKU's age.
 *
 *  `live_as_of` AND NOT `at` SINCE D115, and the switch matters more than it looks. `at` is
 *  stamped by every writer of every field, so before D115 a sale dragged this bound forward
 *  and understated how stale the store's readings were; after D115 a sale writes the counter
 *  and touches `at` while observing nothing at all about `live`, which would make the age look
 *  FRESHER exactly as the figure got STALER. `live_as_of` is the field that means "when this
 *  reading was taken" and it is the only honest source for a reading age. */
function oldestReading(listings: Readonly<Record<string, Listing>>): string | null {
  let oldest: string | null = null
  let when = Number.POSITIVE_INFINITY
  for (const entry of Object.values(listings)) {
    const at = entry?.live_as_of
    if (typeof at !== 'string') continue
    const parsed = Date.parse(at)
    if (Number.isNaN(parsed) || parsed >= when) continue
    when = parsed
    oldest = at
  }
  return oldest
}

/** A number off the wire, or null for anything that is not one. Null is not zero. */
function known(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** The dividers the box is actually rendered with, read off the server's own spans. */
function rendered(record: BoxRecord): number[] {
  return record.sections_detail
    .map((detail) => detail.start)
    .filter((start): start is number => typeof start === 'number' && Number.isFinite(start))
}

/**
 * The indices in a divider field, or null when the text is not a list of numbers. The layout
 * rule itself lives in `store/master.py:check_sections`, which refuses rather than repairing.
 * An empty field is `[]`, a real request meaning undeclared.
 */
function readIndices(text: string): number[] | null {
  const tokens = text.match(/[^\s,]+/g) ?? []
  const out: number[] = []
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) return null
    out.push(Number(token))
  }
  return out
}

/** The declared layout as a field's worth of text, in the card-number space every other
 *  number on this screen is in (D58). */
function writeIndices(record: BoxRecord): string {
  if (record.sections.length > 0 && record.sections_detail.length === 0) {
    return record.sections.join(', ')
  }
  return record.sections_detail.map((detail) => detail.start).join(', ')
}

/** A `Place` carrying this box's own numbers into `spansOf`, and nothing else. `slot` is 0:
 *  outside every span, so nothing comes back `current`. */
function trackPlace(record: BoxRecord, total: number): Place {
  return {
    label: '',
    box: record.box,
    index: 0,
    slot: 0,
    section: 0,
    card: 0,
    box_name: record.name,
    section_start: 1,
    section_end: null,
    box_total: total,
    fraction: null,
  }
}

/** The denominator this box is drawn against: the cards it holds (D58). */
function denominator(record: BoxRecord): number {
  return known(record.on_hand) ?? 0
}

/** The first index at which two layouts start disagreeing, or null when they agree. */
function firstChange(before: readonly number[], after: readonly number[]): number | null {
  const reach = Math.max(before.length, after.length)
  for (let at = 0; at < reach; at += 1) {
    const was = before[at]
    const now = after[at]
    if (was === undefined) return now ?? null
    if (now === undefined) return was
    if (was !== now) return Math.min(was, now)
  }
  return null
}

/** Which sections a relabel reaches, and how many cards are in them. */
function reached(record: BoxRecord, from: number): { sections: number[]; cards: number } {
  const hit = record.sections_detail.filter((detail: SectionDetail) => {
    const end = known(detail.end)
    return end === null || end >= from
  })
  return {
    sections: hit.map((detail) => detail.section),
    cards: hit.reduce((total, detail) => total + (known(detail.count) ?? 0), 0),
  }
}

/* ---------------------------------------------------------------------- the reading ---- */

/** What this box is, drawn at the top of the walk: number, name, lid, census, and the track
 *  with the selected card's marker on it. `actions` is the slot beside the name — the gear
 *  that opens the sheet. */
export function BoxIdentity({
  record,
  at = null,
  currentSection = null,
  actions,
}: {
  record: BoxRecord
  /** Where the selected card sits in this box, 0..1 — the server's own `fraction`. */
  at?: number | null
  /** The section the walk's selected card stands in — or stood in, sold, retired or moved out
   *  from under it (D313, D181). An empty section drops
   *  off this header the same way it drops off the ruler, except this one, which the walk is
   *  standing on right now. `BoxBrowse.tsx` reads it off `selectedRow.card.place.section`,
   *  never off `at`'s own fraction — a departed card's `fraction` goes null the moment it
   *  leaves, but its `place.section` survives on the wire. */
  currentSection?: number | null
  actions?: ReactNode
}) {
  const holds = known(record.on_hand)
  const total = denominator(record)
  const visibleSections = nonEmptySections({ section: currentSection }, record.sections_detail)
  const spans = spansOf(trackPlace(record, total), visibleSections)

  /* THE CENSUS TRIAD (D41), BROUGHT TO THIS PANEL. `CardLocations`' own three figures — copies,
     in the boxes, live on TCGplayer — are `bn-stat` tiles: a big tabular-nums value over a
     muted label, no separators. This panel's facts are the same shape now, one `bn-stat` per
     field. `fill unread` is not a count of what is in the box, so it stays plain text, after
     the figures. A box has no lid and no capacity (`D299`). */
  const censusStats: { key: string; value: number; label: string }[] = []
  const censusNotes: string[] = []
  if (holds === null) censusNotes.push('fill unread')
  else censusStats.push({ key: 'on-hand', value: holds, label: 'on hand' })
  if (record.sold > 0) censusStats.push({ key: 'sold', value: record.sold, label: 'sold' })
  if (record.retired > 0) censusStats.push({ key: 'retired', value: record.retired, label: 'retired' })
  if (record.moved > 0) censusStats.push({ key: 'moved', value: record.moved, label: 'moved' })
  censusStats.push({ key: 'captured', value: record.cards, label: 'captured' })

  return (
    <div className="boxops-identity">
      <div className="boxops-identity-top">
        {/* THE NAME ALONE (D259): the number is the store's key, never
            drawn. An unnamed box has a stored default name since the locating lane. No state
            pill: a box has no lid (`D299`). */}
        <div className="boxops-identity-text">
          <h2 className="boxops-identity-name">{record.name ?? UNNAMED_BOX}</h2>
        </div>
        {actions}
      </div>

      <div className="boxops-identity-line">
        {censusStats.length === 0 ? null : (
          <div className="boxops-stats bn-stat-row">
            {censusStats.map((stat) => (
              <Stat key={stat.key} value={stat.value.toLocaleString('en-US')} label={stat.label} className="boxops-stat" valueClassName="bn-live-count bn-live-count-start" />
            ))}
          </div>
        )}
        {censusNotes.map((note) => (
          <span key={note} className="boxops-identity-note">
            {note}
          </span>
        ))}
      </div>

      {/* The track is the box: one segment per section, as wide as the cards it holds, with the
          selected card's marker from the server's own `fraction`. F9: an empty section is not
          one of these segments, except the one `currentSection` names — `visibleSections`
          filtered it out above, so `spans` and its own `aria-label` count already agree. */}
      {spans.length === 0 ? null : (
        <div
          className="boxops-track"
          role="img"
          aria-label={`${record.name ?? UNNAMED_BOX}, ${count(spans.length, 'section')}`}
        >
          {spans.map((span, i) => (
            <span
              className="boxops-span"
              key={`${span.start}-${span.end}`}
              style={{ flexGrow: span.end - span.start + 1 }}
              // `spans` and `visibleSections` are the SAME FILTERED LIST, in the same order
              // (`spansOf` is a 1:1 map over the array it is handed) — never `record.
              // sections_detail`, which is unfiltered and would misalign the moment an empty
              // section hides (F9). `span.section` is the real section number, never `i + 1`,
              // for the same reason: a hidden section makes position disagree with number.
              title={`Section ${span.section}${visibleSections[i]?.name ? `: ${visibleSections[i]?.name}` : ''}, cards #${span.start}–#${span.end}`}
            />
          ))}
          {at === null ? null : (
            <span
              className="boxops-mark"
              style={{ left: `${Math.min(100, Math.max(0, at * 100))}%` }}
              aria-hidden="true"
            />
          )}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------------ the sheet ---- */

const NO_CARDS: readonly PickGroup[] = []

type Editing = 'name' | 'sections' | 'section-names' | 'claims' | 'move' | null

/** Run one write over the whole box. A refusal because the box changed answers null and is said at the press. */
type Guarded = <T,>(press: BoxPress, run: () => Promise<T>) => Promise<T | null>

/** The refusal toast that stands for each box, by box number. It has no clock and it states counts, so it leaves when a
 *  later answer on that box lands or its sheet opens again. It lives here because the toast outlives the screen. */
const refusalToasts = new Map<number, number>()

function dismissRefusal(box: number): void {
  const id = refusalToasts.get(box)
  if (id !== undefined) dismissToast(id)
  refusalToasts.delete(box)
}

/** The typed section names, moved with their dividers from one read of the box to the next. A field the person did not
 *  type takes the stored name. A typed name whose divider is gone stays on its section number. */
function rekeyNames(was: BoxRecord, now: BoxRecord, drafts: Readonly<Record<number, string>>): Record<number, string> {
  const key = (detail: SectionDetail) => detail.div ?? String(detail.section)
  const typed = was.sections_detail.filter((detail) => (drafts[detail.section] ?? '') !== (detail.name ?? ''))
  const byDivider = new Map(typed.map((detail) => [key(detail), drafts[detail.section] ?? '']))
  const stands = new Set(now.sections_detail.map(key))
  const orphaned = new Map(typed.filter((detail) => !stands.has(key(detail))).map((detail) => [detail.section, drafts[detail.section] ?? '']))
  return Object.fromEntries(
    now.sections_detail.map((detail) => [detail.section, byDivider.get(key(detail)) ?? orphaned.get(detail.section) ?? detail.name ?? '']),
  )
}

type BoxOpsProps = {
  record: BoxRecord
  /** The cards a Move from this sheet took. */
  onMoved?: (taken: readonly MovedCard[]) => void
  /** A Move refused because one of its `picked` cards was sold, retired or moved: the screen names it and leads there.
   *  `box` names the box the Move was pressed on. */
  onCardLeft?: (left: LeftCard, picked: number, box: string) => void
  /** The box's on-hand cards by section, for narrowing a Move or a Claims write inside its own
   *  sheet. The default is the whole box; the scope sentence on the control says which. */
  cards?: readonly PickGroup[]
  /** The registry, for the move's destination picker. */
  boxes?: readonly BoxRecord[]
  /** The listing records of this box's cards, off the box read. Read for the reading age beside
   *  this box's listing figures, and never for a second copy of the counts. */
  listings?: Readonly<Record<string, Listing>>
  open: boolean
  onClose: () => void
  /** A press was refused because the box changed: keep handing this sheet `read`, not the newer read. */
  onStale: (read: BoxRecord) => void
  /** Show It Again: hand the sheet the box as it is now. */
  onShowAgain: () => void
  /** Why the newest read of the boxes failed, or null. A new failure is a new object. */
  boxesFailure?: Failure | null
}

/** A refused Move's choices. The sheet closes so the card can be shown, and the next press of Move on that box starts
 *  from them. */
type KeptMove = { readonly ticks: ReadonlyMap<number, string> | null; readonly moveTo: string; readonly sectionDiv: string | null }

/** One opening of the sheet: the box it stands on, and `offers`, the toasts whose Show It Again belongs to it. The press
 *  goes with the opening, because a closed sheet holds nothing to show again. */
type Opening = { readonly box: number; readonly offers: number[] }

/* The opening that stands now, null while no sheet is up. It is held outside the screen, because an answer can land after
 * the screen that sent its write is gone. */
const openSheet: { current: Opening | null } = { current: null }

/** Whether the opening a press was made on still stands. */
const stillOpen = (pressedOn: Opening | null): boolean => pressedOn !== null && openSheet.current === pressedOn

/** A write of a box that is out: the editor it was sent from, or the Danger row. */
type Out = Exclude<Editing, null> | 'release' | 'reclaim' | 'delete'

/** What a write that is out says: the word on its own row, and why every other row is off. */
const OUT_SAID: Readonly<Record<Out, { readonly running: string; readonly wait: string }>> = {
  name: { running: 'Saving…', wait: 'Wait for the Rename to finish.' },
  sections: { running: 'Saving…', wait: 'Wait for the sections to be saved.' },
  'section-names': { running: 'Saving…', wait: 'Wait for the section names to be saved.' },
  claims: { running: 'Applying…', wait: 'Wait for the claims to be applied.' },
  move: { running: 'Moving…', wait: 'Wait for the Move to finish.' },
  release: { running: 'Releasing…', wait: 'Wait for the Release to finish.' },
  reclaim: { running: 'Deleting…', wait: 'Wait for Delete Sold Photos to finish.' },
  delete: { running: 'Deleting…', wait: 'Wait for the Delete to finish.' },
}

/** How one row of the sheet stands while a write of its box is out. */
function rowWhile(out: Out | null, row: Out) {
  if (out === null) return { busy: false }
  if (out === row) return { busy: true, running: true, runningLabel: OUT_SAID[out].running }
  return { busy: false, disabled: true, why: OUT_SAID[out].wait }
}

/** Why a confirm that was already open cannot fire: another write of this box is out. */
function WaitFor({ out, own }: { out: Out | null; own: Out }) {
  return out === null || out === own ? null : <p className="bn-field-hint">{OUT_SAID[out].wait}</p>
}

/** An answer can land after Cancel closed its confirm, and it still has to be said. */
function ClosedTrouble({ open, trouble }: { open: boolean; trouble: Failure | null }) {
  return open || trouble === null ? null : (
    <div className="boxops-confirm">
      <SettingsTrouble failure={trouble} />
    </div>
  )
}

/** What the writes sent from a box's sheet leave for that box: the one that is still out, and the receipt of one that
 *  landed. A sheet closed before the answer finds both on its next opening. A Move's receipt names the section picked at
 *  the press, because a later opening holds no pick. A later Undo can make it false, so it also holds the count of
 *  writes when it landed (`mark`) and the box as read at the press (`from`). A Move's receipt that waited for an opening
 *  is not shown until the box is read again: `unread` is the box as it stood when that read was asked. */
type Written = {
  readonly out: Out | null
  readonly claimed: BoxClaimResult | null
  readonly moved: {
    readonly result: MoveCardsResult
    readonly section: SectionDetail | undefined
    readonly mark: number | null
    readonly from: BoxRecord
  } | null
  readonly unread: BoxRecord | null
  readonly released: ListingReleaseResult | null
  readonly reclaimed: PhotoReclaimResult | null
}

const NOTHING_WRITTEN: Written = { out: null, claimed: null, moved: null, unread: null, released: null, reclaimed: null }

/* By box, outside the screen: the walk can leave the box, and the screen can be left, while a write is out. A box with a
 * write out sends no second one, whatever opens its sheet next. */
const writtenByBox = new Map<string, Written>()
const writtenWatchers = new Set<() => void>()

/** The key a box's writes and its open sheet are held under. A deleted box's number is given to the next box, and its
 *  `bid` never is. */
export const heldAs = (record: BoxRecord): string => (typeof record.bid === 'number' ? `bid ${record.bid}` : `number ${record.box}`)

function writtenFor(held: string): Written {
  return writtenByBox.get(held) ?? NOTHING_WRITTEN
}

function noteWritten(held: string, patch: Partial<Written>): void {
  writtenByBox.set(held, { ...writtenFor(held), ...patch })
  writtenWatchers.forEach((watch) => watch())
}

function watchWritten(watch: () => void): () => void {
  writtenWatchers.add(watch)
  return () => void writtenWatchers.delete(watch)
}

/** Whether a waiting Move receipt is no longer true of the box. An Undo in this window is a write since the Move landed.
 *  An Undo on another device shows only in the box: a read newer than the press counts fewer cards moved out than the
 *  Move left there. The press's own read says nothing, because the re-read after the Move may not have landed. */
function moveUndone({ mark, from, result }: NonNullable<Written['moved']>, box: BoxRecord): boolean {
  return mark !== writeMark() || (box !== from && box.moved < from.moved + result.moved)
}

/** The refusals whose server sentence lists cards and their SKUs. A toast says this line in its place and holds the
 *  server's behind "What the server said". */
const AWAY_LINES: Readonly<Record<string, string>> = {
  /* A toast reads no release plan, so it names the move, which frees a box whatever holds it. */
  box_not_empty_of_commitments:
    'Some of its cards are still listed. Move them to another box, or open Delete under Manage on that box to see what else frees it.',
}

/** A write of this box that failed with no sheet left to say it on: a toast that names the box. */
function sayFailedAway(
  record: BoxRecord,
  err: unknown,
  thing = 'change to',
  next = 'Open Manage on that box to see what it holds.',
  undone = 'changed',
): void {
  const name = boxTitle(record.name, record.box)
  if (gotNoAnswer(err)) {
    toast(noAnswerToast(err, () => unconfirmedWrite(`${thing} ${name}`, next)))
    return
  }
  const said = describeFailure(err)
  const line = AWAY_LINES[said.code]
  const refusal = refusalToast(err, `${name} was not ${undone}`)
  toast(
    line === undefined
      ? refusal
      : {
          ...refusal,
          body: line,
          extra: (
            <SaidRegion.Provider value>
              <ServerSaid className="bn-said-alone" code={said.code} detail={said.message} />
            </SaidRegion.Provider>
          ),
        },
  )
}

/* ONE `BoxOps` SERVES EVERY BOX. The sheet itself is mounted anew for each opening and for each box, so nothing typed or
 * picked on one is drawn on another. What outlives an opening is held by box. */
export function BoxOps({ open, ...props }: BoxOpsProps) {
  /* By box, so a look at another box's Move leaves these choices where they are. */
  const kept = useRef(new Map<number, KeptMove>())
  const box = props.record.box
  const held = heldAs(props.record)
  const written = useSyncExternalStore(watchWritten, () => writtenFor(held))
  /* A receipt lasts as long as the opening that draws it: an Undo or a later move can make it false after that. One that
   * lands with no such opening waits for the next. An Undo on another device shows only in a new read of the box, so a
   * waiting Move's asks for one, and is dropped if that read shows the Move undone. A read that fails shows nothing new,
   * so the receipt is shown as it stands. */
  const drawn = useRef(props)
  drawn.current = props
  /* The failure that already stood when the waiting receipt asked for its read. */
  const failedBefore = useRef(props.boxesFailure)
  useLayoutEffect(() => {
    if (!open) return
    const waiting = writtenFor(held).moved
    if (waiting !== null) {
      if (moveUndone(waiting, drawn.current.record)) noteWritten(held, { moved: null })
      else {
        noteWritten(held, { unread: drawn.current.record })
        failedBefore.current = drawn.current.boxesFailure
        drawn.current.onShowAgain()
      }
    }
    return () => {
      /* A Move's receipt that the sheet closed on before the read landed was never shown, so it goes on waiting. */
      const { moved, unread } = writtenFor(held)
      noteWritten(held, { claimed: null, moved: unread === null ? null : moved, unread: null, released: null, reclaimed: null })
    }
  }, [open, held])
  useLayoutEffect(() => {
    const { moved, unread } = writtenFor(held)
    const failed = Boolean(props.boxesFailure) && props.boxesFailure !== failedBefore.current
    if (!open || unread === null || (props.record === unread && !failed)) return
    noteWritten(held, { unread: null, moved: moved !== null && moveUndone(moved, props.record) ? null : moved })
  }, [open, held, props.record, props.boxesFailure])
  /* Bound to this box, so an answer that lands after the walk moved on is still filed under the box it was sent for. */
  const note = (patch: Partial<Written>) => noteWritten(held, patch)
  return open ? <BoxSheet key={box} {...props} kept={kept} written={written} note={note} /> : null
}

function BoxSheet({
  record,
  cards = NO_CARDS,
  boxes = [],
  listings = NO_LISTINGS,
  onClose,
  onMoved,
  onStale,
  onShowAgain,
  onCardLeft,
  kept,
  written,
  note,
}: Omit<BoxOpsProps, 'open'> & {
  kept: RefObject<Map<number, KeptMove>>
  written: Written
  note: (patch: Partial<Written>) => void
}) {
  const [editing, setEditing] = useState<Editing>(null)
  /* Every write `useSheetWrite` sends is sent from an open editor, so the editor names the row that is out. */
  const { busy, trouble, write } = useSheetWrite(undefined, [written.out !== null, (on) => note({ out: on ? editing : null })])
  const { claimed, moved, unread } = written
  /* A PRESS FROM A SHEET ANOTHER DEVICE HAS PASSED (`box_changed`). Each whole-box write names the box by the
   * `content_digest` this sheet drew. Refused, the sheet stays as it was read, and the answer stands at the pressed
   * button (nothing on the sheet moves) until Show It Again. `now` is the box read after the refusal, for the count.
   * A button the person has closed before the answer lands anchors nothing, so that answer is a toast. */
  const [stale, setStale] = useState<{ press: BoxPress; read: BoxRecord; now: BoxRecord | null | undefined; open: boolean } | null>(null)
  const clicked = useRef<HTMLElement | null>(null)
  const pressed = useRef<HTMLElement | null>(null)
  /* An answer that lands later asks whether the opening its press was made on still stands. */
  useEffect(() => {
    const opening: Opening = { box: record.box, offers: [] }
    openSheet.current = opening
    return () => {
      openSheet.current = null
      opening.offers.forEach(clearToastAction)
    }
  }, [record.box])
  useEffect(() => dismissRefusal(record.box), [record.box])
  const takeNewRead = (gone: boolean) => {
    setStale(null)
    onShowAgain()
    if (gone) onClose()
  }
  const guarded: Guarded = async (press, run) => {
    /* The button that sent this write, read before the request goes out: it takes no pointer while busy, so a second
       press of it, or one on plain text, lands on no button and would leave the answer with nowhere to stand. */
    const button = clicked.current
    const pressedOn = openSheet.current
    const sheetStands = () => stillOpen(pressedOn)
    setStale(null)
    try {
      const done = await run()
      dismissRefusal(record.box)
      return done
    } catch (err) {
      if (describeFailure(err).code !== BOX_CHANGED) {
        /* With its sheet gone the failure has nowhere to stand, and a sheet opened since is not its place. A Delete
           with no answer may have taken the box, so its sentence does not send the person to it. */
        if (!sheetStands()) {
          if (press === 'delete')
            sayFailedAway(record, err, 'Delete of', 'Look in the list of boxes. If that box is still there, press Delete on it again.', 'deleted')
          else sayFailedAway(record, err)
        }
        throw err
      }
      if (sheetStands()) onStale(record)
      const now = await getBoxes(undefined, { withDigest: true })
        .then((summary) => summary.boxes.find((one) => one.box === record.box) ?? null)
        .catch(() => undefined)
      dismissRefusal(record.box)
      if (sheetStands() && button?.isConnected === true) {
        pressed.current = button
        setStale({ press, read: record, now, open: true })
        return null
      }
      const refusal = { kind: 'refusal', tone: 'warn', ...boxChangedSaid(press, record, now, boxTitle(record.name, record.box)) } as const
      if (sheetStands()) {
        const offer = toast({ ...refusal, action: { label: 'Show It Again', onPress: () => takeNewRead(now === null) } })
        pressedOn?.offers.push(offer)
        refusalToasts.set(record.box, offer)
      } else {
        /* With no sheet up, nothing drawn is the old read, so the box screen takes the new one now. A sheet opened
           since the press keeps its own read. */
        if (openSheet.current === null) onShowAgain()
        refusalToasts.set(record.box, toast(refusal))
      }
      return null
    }
  }
  const onWrite = (
    press: BoxPress,
    patch: {
      name?: string
      sections?: number[]
      section_names?: Record<number, string>
    },
  ) => write(() => guarded(press, () => afterWrite(() => updateBox(record.box, { ...patch, content_digest: record.content_digest }))))
  /* D132 — one draft per section, keyed by ordinal, seeded from what the wire says now. */
  const [sectionNames, setSectionNames] = useState<Record<number, string>>({})
  /* The narrowing: `null` is the whole box, a map is those card positions only, each with the `cid`
   * the card had when it was ticked. The write names that card, not whatever sits there by the press. */
  const [ticks, setTicks] = useState<ReadonlyMap<number, string> | null>(null)
  const narrowed = ticks === null ? null : [...ticks.keys()]
  /* A section picked in Claims reaches on-hand cards only, so the picker drops the departed group
   * until the pick returns to the whole box. */
  const [bySection, setBySection] = useState(false)
  const [draft, setDraft] = useState('')
  const [refused, setRefused] = useState<string | null>(null)
  const [moveTo, setMoveTo] = useState('')
  /* The owner's own pick, no auto default (D300): a divider key of
   * `moveTo`, cleared whenever `moveTo` changes. */
  const [sectionDiv, setSectionDiv] = useState<string | null>(null)
  /* S4: MOST RECENT FIRST — the same rule `Inventory.tsx:MovePanel` and the rail sort by.
     `boxes` arrives in the server's own order (box number), which said nothing about which
     box the hand was likeliest to reach for. */
  const others = boxesMostRecentFirst(boxes.filter((candidate) => candidate.box !== record.box))

  /* The chosen destination's own sections, for the picker beside it. */
  const moveToNumber = moveTo.trim() === '' ? null : Number.parseInt(moveTo.trim(), 10)
  const moveTarget =
    moveToNumber === null || !Number.isInteger(moveToNumber)
      ? null
      : (boxes.find((candidate) => candidate.box === moveToNumber) ?? null)
  const moveTargetSections = (moveTarget?.sections_detail ?? []).filter(
    (detail): detail is SectionDetail & { div: string } => typeof detail.div === 'string',
  )
  /* The picked section as the person saw it, for the receipt and for a refusal's sentence. */
  const movedSection = moveTargetSections.find((detail) => detail.div === sectionDiv)
  /* The box's own layout token (`docs/specs/subbox-capture.md` 1.1, 1.5): required beside
   * `section` on every Move-to-box. Absent from an older server, same as `div`. */
  const moveTargetToken = moveTarget?.layout_token ?? null
  /* (a) THE ENABLEMENT NEVER TRUSTS A BARE non-null `sectionDiv`: `boxes` can refresh under an
   * open sheet (another device's S or U, or this lane's own F1 retry), and a stale div that
   * no longer names a real section must read as unpicked, not as a live choice nothing draws
   * checked for — and never without the token the write now requires. */
  const sectionStillThere =
    sectionDiv !== null && moveTargetToken !== null && moveTargetSections.some((detail) => detail.div === sectionDiv)
  /* Why Move is off, said beside it; null when it is on. */
  const moveWhy = moveTo.trim() === '' ? 'Choose a box.' : sectionStillThere ? null : 'Choose a section.'
  const moveWhyId = useId()
  const [proposed, setProposed] = useState<number[] | null>(null)
  const readAt = oldestReading(listings)
  /* Said in full once, so the note and its hover cannot drift apart. */
  const boundHelp =
    readAt === null
      ? ''
      : `Believed live at TCGplayer. The oldest reading among the listings of this box's cards is from ${readingAgo(readAt)}. Exact ages are on the release plan below.`

  /* A MOVE REACHES ON-HAND CARDS ONLY. Claims reaches departed records too, listed in their own
     group, so one sold card can be corrected alone. */
  const pool: readonly PickGroup[] = (() => {
    const live = cards
      .map((section) => ({ ...section, cards: section.cards.filter((card) => card.departed !== true) }))
      .filter((section) => section.cards.length > 0)
    if (editing !== 'claims' || bySection) return live
    const gone = cards.flatMap((section) => section.cards.filter((card) => card.departed === true))
    return gone.length === 0 ? live : [...live, { key: 'departed', title: 'Sold or moved out', cards: gone }]
  })()
  const everyIndex = pool.flatMap((section) => section.cards.map((card) => card.index))
  const onScreen = new Map(pool.flatMap((section) => section.cards.map((card) => [card.index, card.cid ?? ''] as const)))
  /* A position already ticked keeps the `cid` it was ticked on. Those picked anew as a set (`fresh`: "All", a section)
   * take the `cid` on screen now. */
  const pick = (next: readonly number[] | null, fresh: readonly number[] = []) => {
    const anew = new Set(fresh)
    const held = (index: number) => (anew.has(index) ? undefined : ticks?.get(index))
    setTicks(next === null ? null : new Map(next.map((index) => [index, held(index) ?? onScreen.get(index) ?? ''])))
  }
  /* Every card picked, and still the card that was picked, is the whole box, so the write sends no list. */
  const whole =
    ticks === null || (ticks.size === onScreen.size && [...onScreen].every(([index, cid]) => ticks.get(index) === cid))
  const selection = whole ? [] : [...ticks.keys()]
  const emptyPick = narrowed !== null && narrowed.length === 0
  /* Every ticked card goes, gone or changed ones too: the server refuses the whole write for a card that is gone or
   * changed. A sold card keeps its `cid`, so Claims takes the write, skips that card and says so. */
  const picked = () => selection.map((index) => cardAim({ box: record.box, index, cid: ticks?.get(index) }))
  /* The game shared by the cards a Claims write reaches, whose vocabulary its editor offers. Null where they differ,
   * or name none, which leaves the registry's default. */
  const reachedGames = new Set(
    cards
      .flatMap((section) => section.cards)
      .filter((card) => (selection.length > 0 ? ticks?.has(card.index) === true : card.departed !== true))
      .map((card) => card.game ?? null),
  )
  const sharedGame = reachedGames.size === 1 ? ([...reachedGames][0] ?? null) : null
  const picker =
    pool.length === 0 ? null : <CardPicker
        whole="Whole Box"
        /* A move reaches on-hand cards only, and Claims reaches sold records too: the two figures differ, and each
           says what it counts. */
        noun={editing === 'move' ? { one: 'on Hand', many: 'on Hand' } : undefined}
        sections={pool}
        picked={narrowed}
        onChange={(next, fresh) => {
          if (next === null) setBySection(false)
          pick(next, fresh)
        }}
      />
  /* CLAIMS BY SECTION: one Select over the picker's own selection. Its value is read off
   * `narrowed`, so a hand pick in the list and the Select cannot disagree. */
  const sectionPools = pool.filter((section) => section.key !== 'departed')
  const sameIndices = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((n, i) => n === b[i])
  const sectionValue =
    narrowed === null
      ? 'whole'
      : (sectionPools.find((section) => sameIndices(narrowed, section.cards.map((card) => card.index)))?.key ?? null)
  const sectionOptions: PickOption<string>[] = [
    /* The control below the Select says the whole box and its count, so the closed Select does not say them again. */
    { value: 'whole', label: `Whole Box, ${count(everyIndex.length, 'Card', 'Cards')}`, face: 'All Sections' },
    ...sectionPools.map((section) => ({
      value: section.key,
      label: `${section.title}, ${count(section.cards.length, 'Card', 'Cards')}`,
    })),
  ]
  /* The one deliberate scroll: the picker's own list, never the sheet (D313). */
  const [scrollTo, setScrollTo] = useState<string | null>(null)
  useEffect(() => {
    if (scrollTo === null) return
    const list = document.querySelector<HTMLElement>('.boxops-sheet .bn-set-picker-list')
    const group = Array.from(list?.querySelectorAll<HTMLElement>('.bn-set-picker-group') ?? []).find(
      (node) => node.dataset.group === scrollTo,
    )
    if (list !== null && group !== undefined) {
      list.scrollTop += group.getBoundingClientRect().top - list.getBoundingClientRect().top
    }
    setScrollTo(null)
  }, [scrollTo])
  const pickSection = (key: string) => {
    const section = sectionPools.find((candidate) => candidate.key === key)
    setBySection(section !== undefined)
    const indices = section?.cards.map((card) => card.index)
    pick(indices ?? null, indices)
    setScrollTo(section === undefined ? null : key)
  }
  const applyClaims = async (patch: ClaimPatch) => {
    if (emptyPick) {
      setRefused('Pick at least one card, or choose the whole box.')
      return
    }
    const result = await write(() =>
      guarded('claims', () =>
        afterWrite(() => applyBoxClaims(record.box, patch, selection.length > 0 ? picked() : undefined, record.content_digest)),
      ),
    )
    if (result !== null) {
      note({ claimed: result })
      setEditing(null)
    }
  }

  /* F2 — the sentence names what the owner saw ("Section 2"), never a divider key (D196).
   * The server's own words go behind "What the server said" instead (`sectionTrouble`). */
  const [sectionTrouble, setSectionTrouble] = useState<Failure | null>(null)

  /* D83, amended by D300: `indices: null` moves every on-hand card,
   * and there is NO AUTO DEFAULT for where in the box it lands — the owner's own ruling —
   * so a section pick is required beside the box. The server's own refusals are the ones
   * with something true to say about a destination this component cannot check. */
  const doMove = async () => {
    const toBox = Number.parseInt(moveTo.trim(), 10)
    if (emptyPick) {
      setRefused('Pick at least one card, or choose the whole box.')
      return
    }
    if (!Number.isInteger(toBox) || toBox < 1) {
      setRefused('Choose a destination box.')
      return
    }
    if (!sectionStillThere) {
      setRefused('Choose a section — there is no default place inside the box.')
      return
    }
    setRefused(null)
    setSectionTrouble(null)
    const pressedOn = openSheet.current
    const result = await write(() =>
      guarded('move', () =>
        afterWrite(async () => {
          try {
            return await moveCards(
              record.box,
              selection.length > 0 ? picked() : null,
              toBox,
              { div: sectionDiv as string, layoutToken: moveTargetToken as string },
              record.content_digest,
            )
          } catch (err) {
            const left = cardThatLeft(err)
            if (left === null || onCardLeft === undefined) throw err
            return { left }
          }
        }),
      ),
    )
    if (result !== null && 'left' in result) {
      /* Only the card that left drops out of a hand pick. A moved card is named at its new place, so its cid finds it. */
      const { left } = result
      const stays = ([index, cid]: readonly [number, string]) =>
        !((left.cid !== '' && cid === left.cid) || (left.box === record.box && index === left.index))
      kept.current.set(record.box, { ticks: ticks === null ? null : new Map([...ticks].filter(stays)), moveTo, sectionDiv })
      /* The sheet of the press goes, so the toast's press can walk to the card. A sheet closed or opened since is left
       * as it is. */
      if (stillOpen(pressedOn)) {
        closeEdit()
        onClose()
      }
      onCardLeft?.(result.left, selection.length, record.name ?? UNNAMED_BOX)
    } else if (result !== null) {
      onMoved?.(result.cards.map((card) => ({ key: card.moved, cid: ticks?.get(card.index) ?? onScreen.get(card.index) ?? '' })))
      note({ moved: { result, section: movedSection, mark: writeMark(), from: record } })
      setEditing(null)
    }
    /* A failure's own sentence is composed in the effect below, never read HERE: `trouble`
     * is this RENDER's own snapshot, from before `write()` set it, and reading it in this
     * same async continuation would see the value it held before the write ever ran. The
     * effect fires off the state update itself, once it has actually landed. */
  }

  /* F1 — a stale section (closed, filled, or an old caller's silence refused outright)
   * reads the boxes again, the same as the one-card Move panel, so the re-pick offers live
   * sections rather than looping on a dead key. F2's sentence names what the owner saw —
   * `movedSection`, read from THIS render, before the clear below reaches the next one —
   * never a divider key, and the server's own words go behind "What the server said"
   * (`sectionTrouble`) rather than in the sentence itself. (a) The pick is cleared
   * UNCONDITIONALLY on any section-code refusal — never left standing merely because its
   * div still numerically exists in the last-read list, which is what let Move go on
   * reading enabled with nothing checked. */
  useEffect(() => {
    if (
      trouble === null ||
      (trouble.code !== 'section_gone' && trouble.code !== 'section_required' && trouble.code !== 'layout_token_required')
    ) {
      return
    }
    const label =
      movedSection === undefined
        ? 'That section'
        : `Section ${movedSection.section}${movedSection.name ? ` (${movedSection.name})` : ''}`
    setRefused(
      trouble.code === 'section_gone'
        ? sectionGoneLine(label)
        : 'Choose a section — there is no default place inside the box.',
    )
    setSectionTrouble(trouble)
    setSectionDiv(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- movedSection is read once, from the render this failure landed on
  }, [trouble])
  /* (a) — THE SECOND, INDEPENDENT NET: a pick can also go stale with no refusal at all, from
   * an ambient `boxes` refresh while the sheet sat open (another device's S or U). This
   * clears it even when no move was ever attempted against it. */
  useEffect(() => {
    if (!sectionStillThere) setSectionDiv((held) => (held === null ? held : null))
  }, [sectionStillThere])


  /* What the open editor was filled with: a field that differs from it is typed and not saved, and the page
   * asks before it unloads. Read against this and not against the box, which may be another one by now. */
  const [filled, setFilled] = useState<{ draft: string; names: Record<number, string> }>({ draft: '', names: {} })
  useHoldUnsavedWork(
    editing === 'section-names'
      ? Object.entries(sectionNames).some(([section, name]) => name !== filled.names[Number(section)])
      : (editing === 'name' || editing === 'sections') && draft !== filled.draft,
  )

  /* The drafts are keyed by section number, and a newer read may number the dividers anew. A field he did not type takes that
   * read's name, so it is what the editor was filled with from then on. */
  const keyedTo = useRef(record)
  useEffect(() => {
    const was = keyedTo.current
    keyedTo.current = record
    if (was === record || editing !== 'section-names') return
    setSectionNames((held) => rekeyNames(was, record, held))
    setFilled((held) => ({ ...held, names: Object.fromEntries(record.sections_detail.map((detail) => [detail.section, detail.name ?? ''])) }))
  }, [record, editing])

  const startEdit = (which: Exclude<Editing, null>) => {
    setRefused(null)
    setProposed(null)
    note({ claimed: null, moved: null, unread: null, released: null, reclaimed: null })
    const held = which === 'move' ? kept.current.get(record.box) : undefined
    if (which === 'move') kept.current.delete(record.box)
    setTicks(held?.ticks ?? null)
    setBySection(false)
    setMoveTo(held?.moveTo ?? '')
    setSectionDiv(held?.sectionDiv ?? null)
    setEditing(which)
    const next = {
      draft: which === 'name' ? (record.name ?? '') : writeIndices(record),
      names: Object.fromEntries(record.sections_detail.map((detail) => [detail.section, detail.name ?? ''])),
    }
    setFilled(next)
    setDraft(next.draft)
    setSectionNames(next.names)
  }

  /* Every section's name goes in one PUT, blanks included — a blank CLEARS, which is how a
     name is taken off again, and the server refuses nothing for a section left unnamed. */
  const saveSectionNames = async () => {
    if (await onWrite('names', { section_names: sectionNames })) closeEdit()
  }

  const closeEdit = () => {
    setEditing(null)
    setProposed(null)
    setRefused(null)
  }

  const saveName = async () => {
    if (await onWrite('names', { name: draft.trim() })) closeEdit()
  }

  const proposeSections = () => {
    const indices = readIndices(draft)
    if (indices === null) {
      setRefused(
        'A section starts at a card number, counting the cards in the box — like 1, 31, 56.',
      )
      return
    }
    setRefused(null)
    setProposed(indices)
  }

  const saveSections = async () => {
    if (proposed === null) return
    if (await onWrite('sections', { sections: proposed })) closeEdit()
  }

  const showAgain = () => takeNewRead(stale?.now === null)
  const said = stale === null ? null : boxChangedSaid(stale.press, stale.read, stale.now)

  return (
    <Overlay kind="sheet" label={`Manage ${record.name ?? UNNAMED_BOX}`} onClose={onClose} className="boxops-sheet">
      <header className="inv-sheet-head">
        <div className="inv-sheet-head-text">
          <span className="bn-eyebrow">Box</span>
          <h2 className="inv-sheet-title">{record.name ?? UNNAMED_BOX}</h2>
        </div>
        <IconButton icon="x" label="Close" onClick={onClose} />
      </header>

      <div
        className="inv-sheet-body boxops-body"
        /* Where the answer to a refused press stands. Safari gives a clicked button no focus, so it is read here. */
        onClickCapture={(event) => {
          clicked.current = (event.target as Element).closest('button')
        }}
      >
        {editing === null ? (
          <>
            <SettingsFigures title="Overview">
              <SettingsCensus label="Captured" value={record.cards} />
              <SettingsCensus label="On Hand" value={known(record.on_hand)} />
              <SettingsCensus label="Sold" value={record.sold} />
              <SettingsCensus label="Retired" value={record.retired} />
              <SettingsCensus label="Moved" value={record.moved} />
              {/* A LIVE FIGURE NEVER STANDS WITHOUT ITS AGE — and this age is a BOUND, not
                  a stamp: the oldest reading among the listings of this box's cards, not the
                  age of each. It can only understate freshness, and the line says it is a
                  bound (`Recent`, or `Oldest read`). The age of each SKU is on its line of
                  the release plan below. */}
              <SettingsCensus
                label="Listed"
                value={record.listed}
                note={
                  record.listed === 0 || readAt === null ? undefined : (
                    <span className="inv-readage boxops-readbound" title={boundHelp}>
                      {/* A recent reading says so. Past that, one old SKU of this box sets this age, so it is said as
                          the oldest read and never as when the box was read. The words are short so the line holds one
                          line of the tile and the tile row keeps its height. */}
                      {staleReading(readAt) ? `Oldest read ${readingBound(readAt)}` : readingBound(readAt)}
                    </span>
                  )
                }
                help={
                  readAt === null
                    ? 'Cards believed live at TCGplayer. No listing figure written yet.'
                    : boundHelp
                }
              />
              {/* The store's fill and next index have no tile: each counts the cards that left, so neither is
                  a card number. */}
            </SettingsFigures>

            {record.sections.length > 0 && record.sections_detail.length === 0 ? (
              <Notice tone="warn" title="This box has a declared layout that will not validate">
                Its sections could not be drawn. The raw list is in the sections editor; save a
                corrected one.
              </Notice>
            ) : null}

            <SettingsGroup title="Box">
              <SettingsOp
                icon="pencil"
                label="Rename"
                detail={record.name ?? 'unnamed'}
                {...rowWhile(written.out, 'name')}
                onClick={() => startEdit('name')}
              />
              <SettingsOp
                icon="divider"
                label="Sections"
                detail={
                  record.sections.length === 0
                    ? 'not declared'
                    : count(record.sections_detail.length, 'section', 'sections')
                }
                {...rowWhile(written.out, 'sections')}
                onClick={() => startEdit('sections')}
              />
              <SettingsOp
                icon="list"
                label="Section Names"
                detail={
                  record.sections_detail.length === 0
                    ? 'declare sections first'
                    : (() => {
                        const named = record.sections_detail.filter((detail) => detail.name).length
                        return named === 0 ? 'Unnamed' : `${named} of ${record.sections_detail.length} named`
                      })()
                }
                disabled={record.sections_detail.length === 0}
                {...rowWhile(written.out, 'section-names')}
                onClick={() => startEdit('section-names')}
              />
            </SettingsGroup>

            {record.cards > 0 || (record.on_hand ?? 0) > 0 ? (
              <SettingsGroup title="Cards" note="Whole box, or pick some inside">
                {record.cards > 0 ? (
                  <SettingsOp
                    icon="sliders"
                    label="Claims"
                    detail={count(record.cards, 'card', 'cards')}
                    {...rowWhile(written.out, 'claims')}
                    onClick={() => startEdit('claims')}
                  />
                ) : null}
                {(record.on_hand ?? 0) > 0 ? (
                  <SettingsOp
                    icon="moveTo"
                    label="Move"
                    detail={count(record.on_hand ?? 0, 'card', 'cards')}
                    {...rowWhile(written.out, 'move')}
                    onClick={() => startEdit('move')}
                  />
                ) : null}
              </SettingsGroup>
            ) : null}

            {claimed === null ? null : <ClaimReceipt result={claimed} boxLabel={record.name ?? UNNAMED_BOX} cards={cards} />}

            {moved === null ? null : (
              /* Laid out and unseen until the read lands, so nothing moves when it shows. */
              <div className={unread === null ? undefined : 'boxops-unread'}>
                <Notice
                  tone="ok"
                  title={`Moved ${count(moved.result.moved, 'card', 'cards')} from ${record.name ?? UNNAMED_BOX} to ${boxName(boxes, moved.result.to_box)}${
                    moved.section === undefined
                      ? ''
                      : `, Section ${moved.section.section}${moved.section.name ? ` (${moved.section.name})` : ''}`
                  }.`}
                >
                  The {count(moved.result.moved, 'position', 'positions')} left behind
                  {moved.result.moved === 1 ? ' stays' : ' stay'} permanently empty — the same gap a sale
                  or a retirement leaves.
                </Notice>
              </div>
            )}

            <SettingsTrouble failure={trouble} />

            <SettingsGroup title="Danger" danger>
              <ReleaseListings record={record} boxes={boxes} listings={listings} written={written} note={note} />
              <ReclaimPhotos record={record} written={written} note={note} />
              <DeleteBox
                record={record}
                written={written}
                note={note}
                guarded={guarded}
                /* The box is gone, so its own sheet goes, on whichever opening. The sheet of another box stays. */
                onDeleted={() => {
                  if (openSheet.current === null || openSheet.current.box === record.box) onClose()
                }}
              />
            </SettingsGroup>
          </>
        ) : editing === 'claims' ? (
          <SettingsEditor title="Set Claims" onBack={closeEdit}>
            {sectionPools.length > 1 ? (
              <Select
                label="Section"
                value={sectionValue}
                options={sectionOptions}
                onChange={pickSection}
                placeholder="Some Cards"
              />
            ) : null}
            {picker}
            {refused === null ? null : <Notice tone="warn" title={refused} />}
            <ClaimEditor
              scopeLabel={
                selection.length > 0 ? (
                  `the ${count(selection.length, 'Selected Card', 'Selected Cards')}`
                ) : (
                  <>
                    All {count(record.cards, 'Card', 'Cards')} in {record.name === null ? UNNAMED_BOX : <span data-typed>{record.name}</span>}
                  </>
                )
              }
              game={sharedGame}
              busy={busy}
              onApply={(patch) => void applyClaims(patch)}
              onCancel={closeEdit}
            />
            <SettingsTrouble failure={trouble} reveal />
          </SettingsEditor>
        ) : editing === 'name' ? (
          <SettingsEditor title="Rename" onBack={closeEdit}>
            <Field
              label="Name"
              value={draft}
              onChange={setDraft}
              placeholder="SV commons"
              autoFocus
              hint="Each box has its own name. Leave it empty for a default name."
            />
            <SettingsTrouble failure={trouble} />
            <div className="boxops-actions">
              <Button variant="ghost" onClick={closeEdit}>
                Cancel
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void saveName()}>
                Save name
              </Button>
            </div>
          </SettingsEditor>
        ) : editing === 'move' ? (
          <SettingsEditor title="Move to box" onBack={closeEdit}>
            {picker}
            {/* With no other box no destination can ever work, so the sheet says so and draws no field and no Move. */}
            {others.length === 0 ? (
              <Notice tone="info" title="There is no other box to move these cards to." />
            ) : (
              <div className="bn-field">
                <Select
                  label="Destination box"
                  value={moveTo === '' ? null : moveTo}
                  placeholder="Choose a box…"
                  options={others.map((candidate) => ({
                    value: String(candidate.box),
                    label: candidate.name ?? UNNAMED_BOX,
                  }))}
                  onChange={(next) => {
                    setMoveTo(next)
                    setSectionDiv(null)
                  }}
                />
                <p className="bn-field-hint">
                  {/* An empty pick also sends no list, and it is not the whole box. */}
                  {emptyPick
                    ? 'No card is picked.'
                    : selection.length > 0
                      ? `Moves the ${count(selection.length, 'selected card', 'selected cards')}. The positions here stay permanently empty.`
                      : `Moves all ${count(record.on_hand ?? 0, 'card', 'cards')} on hand in ${record.name ?? UNNAMED_BOX}.`}
                </p>
              </div>
            )}
            {/* NO AUTO DEFAULT (D300, the owner's own ruling): once a box
                is picked, the owner picks its section too — a box with one section still
                shows that single choice, so the owner confirms it rather than a screen
                deciding quietly. */}
            {moveTarget === null ? null : moveTargetSections.length === 0 || moveTargetToken === null ? (
              <Notice tone="warn" title="That box has no sections to draw. Press Cancel, then fix that box under Manage." />
            ) : (
              <SectionPicker sections={moveTargetSections} value={sectionDiv} onChange={setSectionDiv} />
            )}
            {/* F2 — the sentence names the section the owner saw, never a divider key
                (D196). The server's own words, if any, sit behind "What the server said". */}
            {refused === null ? null : (
              <Notice tone="warn" title={refused} detail={sectionTrouble?.message} code={sectionTrouble?.code} />
            )}
            {sectionTrouble === null ? <SettingsTrouble failure={trouble} /> : null}
            {/* Its room is kept once the press is on, so a pick moves no button (D313). */}
            {others.length === 0 ? null : (
              <p id={moveWhyId} className="bn-field-hint boxops-why" data-spent={moveWhy === null ? 'true' : undefined}>
                {moveWhy ?? 'Choose a box.'}
              </p>
            )}
            <div className="boxops-actions">
              {/* THE PANEL'S FOCUS LANDS HERE, not the kit Select (round 2's own convention,
                  Inventory.tsx's MovePanel): `Select` is a button of its own with no
                  `data-autofocus` pass-through, so Cancel is the safe, always-present target. */}
              <Button variant="ghost" onClick={closeEdit} data-autofocus="">
                Cancel
              </Button>
              {others.length === 0 ? null : (
                <Button
                  variant="primary"
                  busy={busy}
                  disabled={moveWhy !== null}
                  aria-describedby={moveWhy === null ? undefined : moveWhyId}
                  onClick={() => void doMove()}
                >
                  Move
                </Button>
              )}
            </div>
          </SettingsEditor>
        ) : editing === 'section-names' ? (
          <SettingsEditor title="Section Names" onBack={closeEdit}>
            <p className="bn-field-hint">Leave a name empty to clear it.</p>
            <div className="boxops-section-names">
              {record.sections_detail.map((detail) => (
                <Field
                  key={detail.section}
                  label={
                    <span className="bn-facts">
                      <span>Section {detail.section}</span>{' '}
                      <span>{count(detail.count, 'card', 'cards')}</span>
                    </span>
                  }
                  value={sectionNames[detail.section] ?? ''}
                  onChange={(next) => setSectionNames((held) => ({ ...held, [detail.section]: next }))}
                  autoFocus={detail.section === 1}
                />
              ))}
            </div>
            <SettingsTrouble failure={trouble} />
            <div className="boxops-actions">
              <Button variant="ghost" onClick={closeEdit}>
                Cancel
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void saveSectionNames()}>
                Save names
              </Button>
            </div>
          </SettingsEditor>
        ) : (
          <SettingsEditor title="Edit sections" onBack={closeEdit}>
            <Field
              label="Section starts"
              value={draft}
              onChange={setDraft}
              placeholder="1, 31, 56"
              mono
              wrap
              autoFocus
              hint="Where each section's numbering starts."
            />
            {refused === null ? null : <Notice tone="warn">{refused}</Notice>}
            <SettingsTrouble failure={trouble} />

            {proposed === null ? (
              <div className="boxops-actions">
                <Button variant="ghost" onClick={closeEdit}>
                  Cancel
                </Button>
                <Button variant="primary" busy={busy} onClick={proposeSections}>
                  Check this layout
                </Button>
              </div>
            ) : (
              <Relabel
                record={record}
                proposed={proposed}
                busy={busy}
                onSave={() => void saveSections()}
                onCancel={() => setProposed(null)}
              />
            )}
          </SettingsEditor>
        )}
      </div>
      {stale === null || said === null ? null : (
        <Popover
          open={stale.open}
          onClose={() => setStale((held) => (held === null ? held : { ...held, open: false }))}
          anchor={pressed}
          label={said.title}
          className="boxops-stale"
        >
          <Notice
            tone="warn"
            title={said.title}
            action={
              <Button size="sm" onClick={showAgain} data-autofocus="">
                Show It Again
              </Button>
            }
          >
            {said.body}
          </Notice>
        </Popover>
      )}
    </Overlay>
  )
}

/** What editing the dividers will do, said before it is done. A relabel, not a renumber. */
function Relabel({
  record,
  proposed,
  busy,
  onSave,
  onCancel,
}: {
  record: BoxRecord
  proposed: readonly number[]
  busy: boolean
  onSave: () => void
  onCancel: () => void
}) {
  const before = rendered(record)
  const from = firstChange(before, proposed)
  const hit = from === null ? null : reached(record, from)
  /* The box's last card number. A change past it reaches no card, which is a count of none and never a failed read. */
  const last = Math.max(0, ...record.sections_detail.map((detail) => known(detail.end) ?? detail.start + (known(detail.count) ?? 0) - 1))
  const past = from !== null && record.sections_detail.length > 0 && from > last

  return (
    <div className="boxops-relabel">
      <p className="boxops-relabel-head">
        {proposed.length === 0 ? (
          'One undivided section'
        ) : (
          <>
            New sections start at{' '}
            <span className="boxops-relabel-list">
              {proposed.map((start, at) => (
                <Fragment key={`${start}-${at}`}>
                  {at === 0 ? null : ', '}
                  {/* An added start is marked. */}
                  {before.includes(start) ? (
                    start
                  ) : (
                    <Pill size="sm" tone="accent">
                      {start}
                    </Pill>
                  )}
                </Fragment>
              ))}
            </span>
          </>
        )}
      </p>

      {from === null ? (
        <Notice tone="info">Already the box's layout — nothing changes.</Notice>
      ) : (
        <Notice tone="warn" title="A relabel, not a renumber.">
          No card moves. Cards from #{from} on get a new section only.{' '}
          {past
            ? `No card has reached #${from} yet.`
            : hit === null || hit.sections.length === 0
            ? 'How many cards that reaches could not be read from this box.'
            : `That reaches ${count(hit.sections.length, 'section')} (${hit.sections.join(', ')}) — ${count(hit.cards, 'card', 'cards')}, counted by whole section.`}
        </Notice>
      )}

      <div className="boxops-actions">
        <Button variant="ghost" onClick={onCancel}>
          Back
        </Button>
        <Button variant="primary" busy={busy} onClick={onSave}>
          Save sections
        </Button>
      </div>
    </div>
  )
}

/** One labelled text field. */
function Field({
  label,
  value,
  onChange,
  placeholder,
  hint,
  mono = false,
  wrap = false,
  autoFocus = false,
}: {
  label: ReactNode
  value: string
  onChange: (next: string) => void
  placeholder?: string
  hint?: string
  mono?: boolean
  /** A value that can run past the field's width, such as a list: the field grows to show it all. */
  wrap?: boolean
  autoFocus?: boolean
}) {
  const id = useId()
  const shared = {
    id,
    autoComplete: 'off',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
    placeholder,
    'data-autofocus': autoFocus ? '' : undefined,
  }
  return (
    <div className="bn-field">
      <label className="bn-field-label" htmlFor={id}>
        {label}
      </label>
      {wrap ? (
        <WrapInput {...shared} className={mono ? 'bn-input-mono' : undefined} value={value} onChange={onChange} />
      ) : (
        <input
          {...shared}
          className={mono ? 'bn-input bn-input-mono' : 'bn-input'}
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {hint === undefined ? null : <p className="bn-field-hint">{hint}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- retroactive capture claims

/* THE CLAIM EDITOR — one body, two scopes: every card in a box (or a selection of it), and one
 * card on the detail panel. Every field is tri-state: off (the field is omitted), on and filled
 * (set it), on and empty (send `null`, clear the claim). `game` has no cleared form. The game
 * select drives the finish, rarity and product vocabularies whether or not it is sent. Nothing
 * is pre-armed.
 *
 * PRODUCT IS THE ONE ROW THAT CAN BE ABSENT ENTIRELY, and the registry decides it rather than
 * this file: `GET /games` serves `product_game` — `codes/products.py:GAME` on the wire — and the
 * row is drawn only while the selected game IS that game. Hardcoding `pokemon_code` here would
 * be the registry mirror `CaptureScreen.tsx` refuses for exactly the same control, and a
 * Product picker over a box of Pokemon singles offers a claim nothing downstream would ever
 * read. Switching the game away from it disarms the row rather than leaving an invisible field
 * armed. */

type ClaimField = 'game' | 'setHint' | 'variant' | 'rarityClaim' | 'product' | 'note'

export type ClaimPatch = {
  setHint?: string | null
  /** D3 rung 1's finish claim, a LIST: one member determines, two or more filter. `null`
   *  clears the claim. */
  variant?: readonly string[] | null
  game?: string
  rarityClaim?: string[] | null
  /** C10/D70's product claim, a SCALAR where the two above are sets: a stack came out of one
   *  sealed product, so "two products at once" is not a state. `null` clears it back to no
   *  claim, which is what `#/codes` counts as unclaimed and what both channel lanes refuse. */
  product?: string | null
  note?: string | null
}

/** Each claim's name on screen, for the editor's row and for the receipt of a write. */
export const CLAIM_LABELS: Readonly<Record<keyof ClaimPatch, string>> = {
  game: 'Game',
  setHint: 'Set Hint',
  variant: 'Finish',
  rarityClaim: 'Rarity',
  product: 'Product',
  note: 'Note',
}

export function ClaimEditor({
  scopeLabel,
  game,
  busy,
  onApply,
  onCancel,
}: {
  /** What the apply will reach, as a label in Title Case, for the apply button. */
  scopeLabel: ReactNode
  /** The game whose vocabulary the chips are drawn from before the operator changes it. Null
   *  falls back to the registry's own default. */
  game: string | null
  busy: boolean
  onApply: (patch: ClaimPatch) => void
  onCancel: () => void
}) {
  const [entries, setEntries] = useState<readonly GameEntry[] | null>(null)
  const [fallback, setFallback] = useState<string | null>(null)
  const [productList, setProductList] = useState<readonly ProductEntry[]>([])
  const [productGame, setProductGame] = useState<string | null>(null)
  const [armed, setArmed] = useState<readonly ClaimField[]>([])
  /* The person's own pick, else the game of the cards in scope, which moves as the scope does. */
  const [chosenGame, setPickedGame] = useState<string | null>(null)
  const pickedGame = chosenGame ?? game
  const [setHint, setSetHint] = useState('')
  const [variant, setVariant] = useState<readonly string[]>([])
  const [rarity, setRarity] = useState<readonly string[]>([])
  const [product, setProduct] = useState('')
  const [note, setNote] = useState('')
  const whyId = useId()
  useHoldUnsavedWork(setHint.trim() !== '' || note.trim() !== '')

  /* The registry, once per ask. A failed read says so with Try Again. Meanwhile the two chip rows say they have no
     vocabulary, and the product row is not drawn at all — `productGame` stays null, so nothing equals it. */
  const [gamesFailure, setGamesFailure] = useState<Failure | null>(null)
  const [gamesBusy, setGamesBusy] = useState(false)
  const [gamesAsked, setGamesAsked] = useState(0)
  useEffect(() => {
    let live = true
    getGames()
      .then((registry) => {
        if (!live) return
        setGamesFailure(null)
        setGamesBusy(false)
        setEntries(registry.games)
        setFallback(registry.default)
        /* `?? []` AND `?? null` BECAUSE THE COMMENT ABOVE ALREADY PROMISES THIS, and until
           2026-09-05 the code did not keep the promise: a registry that answered no products
           overwrote the `[]` this state starts as with `undefined`, and the next read of
           `productList.length` threw inside the editor's render. The subtree came out of the
           DOM with no message anywhere — which is what four cases in
           `app/tests/inventory.spec.ts` were dying on, and they said only that an element had
           been detached. `GET /games` on a current server always sends both, so the shapes
           this defends against are an older server and a test's stub; the first is real and
           the second is how it was found. */
        setProductList(registry.products ?? [])
        setProductGame(registry.product_game ?? null)
      })
      .catch((err: unknown) => {
        if (!live) return
        setGamesFailure(describeFailure(err))
        setGamesBusy(false)
        setEntries([])
      })
    return () => {
      live = false
    }
  }, [gamesAsked])
  const askGames = () => {
    setGamesBusy(true)
    setGamesAsked((n) => n + 1)
  }

  const key = pickedGame ?? fallback
  const entry = entries?.find((candidate) => candidate.key === key) ?? null
  /* The product claim belongs to one game and the registry says which (`codes/products.py:GAME`
     over the wire). A registry that answered no products is the same "not drawn" as a game that
     does not claim them. */
  const showsProduct = productGame !== null && key === productGame && productList.length > 0
  const picked = productList.find((candidate) => candidate.key === product) ?? null
  const isArmed = (field: ClaimField) => armed.includes(field)
  /* The rows that typing switched on. A press on a switch makes the row the person's own. */
  const [armedByTyping, setArmedByTyping] = useState<readonly ClaimField[]>([])
  const arm = (field: ClaimField, on: boolean) => {
    setArmedByTyping((held) => held.filter((f) => f !== field))
    setArmed((held) =>
      on ? [...held.filter((f) => f !== field), field] : held.filter((f) => f !== field),
    )
  }
  /* Typing in a text field switches its row on, so Apply never ignores what was typed. Erasing the text switches such
     a row off again: an empty field is a request to clear only on a row the person switched on. */
  const typed = (field: ClaimField, set: (next: string) => void) => (next: string) => {
    set(next)
    if (next.trim() === '') {
      if (armedByTyping.includes(field)) arm(field, false)
    } else if (!isArmed(field)) {
      arm(field, true)
      setArmedByTyping((held) => [...held, field])
    }
  }

  /* A ROW THAT IS NOT DRAWN IS NOT ARMED. Arm Product against the code-card game, change the
     game select to Pokemon, and without this the row is gone from the screen while its claim
     is still in the patch — a write nobody can see they asked for. Same reference back when
     there is nothing to disarm, so this settles in one pass. */
  useEffect(() => {
    if (showsProduct) return
    setArmed((held) => (held.includes('product') ? held.filter((f) => f !== 'product') : held))
  }, [showsProduct])

  /* A PICK IS HELD ONLY WHILE ITS CHIP IS DRAWN, so a pick made under another game never goes out. A row whose whole
     pick went that way is switched off too: left armed with no chip pressed, it would clear the claim. */
  useEffect(() => {
    if (entries === null) return
    const rows = [
      { field: 'variant', held: variant, offered: entry?.finishes, set: setVariant },
      { field: 'rarityClaim', held: rarity, offered: entry?.rarities, set: setRarity },
    ] as const
    for (const { field, held, offered, set } of rows) {
      const drawn = held.filter((name) => (offered ?? []).includes(name))
      if (drawn.length === held.length) continue
      set(drawn)
      if (drawn.length === 0) setArmed((on) => on.filter((f) => f !== field))
    }
  }, [entries, entry, variant, rarity])

  const submit = () => {
    if (armed.length === 0) return
    const patch: ClaimPatch = {}
    if (isArmed('game') && key !== null) patch.game = key
    if (isArmed('setHint')) patch.setHint = setHint.trim() === '' ? null : setHint.trim()
    if (isArmed('variant')) patch.variant = variant.length === 0 ? null : [...variant]
    if (isArmed('rarityClaim')) patch.rarityClaim = rarity.length === 0 ? null : [...rarity]
    if (isArmed('product')) patch.product = product === '' ? null : product
    if (isArmed('note')) patch.note = note.trim() === '' ? null : note.trim()
    onApply(patch)
  }

  return (
    <div className="boxops-claims">
      <p className="bn-field-hint">Switch a field on to change it. Empty clears it.</p>
      {gamesFailure === null ? null : (
        <FailureNotice failure={gamesFailure} title="Could not read the game list." onRetry={askGames} busy={gamesBusy} retryLabel="Try Again" compact />
      )}

      <ClaimRow field="game" label={CLAIM_LABELS.game} armed={isArmed('game')} onArm={arm}>
        <Select
          label="Game"
          value={entries === null ? null : key}
          placeholder={entries === null ? 'Loading Games…' : 'Choose a Game'}
          options={(entries ?? []).map((candidate) => ({ value: candidate.key, label: candidate.display }))}
          onChange={setPickedGame}
        />
      </ClaimRow>

      <ClaimRow field="setHint" label={CLAIM_LABELS.setHint} armed={isArmed('setHint')} onArm={arm}>
        <PlainInput value={setHint} onChange={typed('setHint', setSetHint)} placeholder="ME01" label="Set Hint" mono />
      </ClaimRow>

      <ClaimRow field="variant" label={CLAIM_LABELS.variant} armed={isArmed('variant')} onArm={arm}>
        {(entry?.finishes ?? []).length === 0 ? (
          <p className="boxops-machine">
            {entry === null ? 'finishes: unread' : `finishes: none for ${entry.display}`}
          </p>
        ) : (
          <div className="boxops-chips">
            {(entry?.finishes ?? []).map((name) => {
              const on = variant.includes(name)
              return (
                <button
                  key={name}
                  className="boxops-chip"
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setVariant((held) =>
                      held.includes(name)
                        ? held.filter((f) => f !== name)
                        : (entry?.finishes ?? []).filter((f) => f === name || held.includes(f)),
                    )
                  }
                >
                  {on ? <Icon name="check" size={12} /> : null}
                  {titleCase(name)}
                </button>
              )
            })}
          </div>
        )}
      </ClaimRow>

      <ClaimRow field="rarityClaim" label={CLAIM_LABELS.rarityClaim} armed={isArmed('rarityClaim')} onArm={arm}>
        {(entry?.rarities ?? []).length === 0 ? (
          <p className="boxops-machine">
            {entry === null ? 'rarities: unread' : `rarities: none for ${entry.display}`}
          </p>
        ) : (
          <div className="boxops-chips">
            {(entry?.rarities ?? []).map((name) => {
              const on = rarity.includes(name)
              return (
                <button
                  key={name}
                  className="boxops-chip"
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setRarity((held) =>
                      held.includes(name) ? held.filter((r) => r !== name) : [...held, name],
                    )
                  }
                >
                  {on ? <Icon name="check" size={12} /> : null}
                  {name}
                </button>
              )
            })}
          </div>
        )}
      </ClaimRow>

      {!showsProduct ? null : (
        <ClaimRow field="product" label={CLAIM_LABELS.product} armed={isArmed('product')} onArm={arm}>
          <div className="boxops-product">
            <Select
              label="Product"
              value={product === '' ? null : product}
              placeholder="No claim"
              options={productList.map((candidate) => ({ value: candidate.key, label: candidate.display }))}
              onChange={setProduct}
            />
            {/* Outlined off the premium lane: a default pill's fill is `--bn-surface-2`, which
                is this row's own ground, so Bulk would read as bare text. */}
            {picked === null ? null : (
              <Pill tone={picked.premium ? 'accent' : 'default'} outline={!picked.premium}>
                {picked.premium ? 'Premium' : 'Bulk'}
              </Pill>
            )}
          </div>
        </ClaimRow>
      )}

      <ClaimRow field="note" label={CLAIM_LABELS.note} armed={isArmed('note')} onArm={arm}>
        <PlainInput value={note} onChange={typed('note', setNote)} placeholder="blue-eyes, japanese" label="Note" />
      </ClaimRow>

      {!showsProduct ? null : (
        <p className="bn-field-hint">A code card with no product cannot be sold until it has one again.</p>
      )}

      {/* The reason keeps its line once a switch is on, so the buttons below it stay put (D313). */}
      <p id={whyId} className="bn-field-hint boxops-why" data-spent={armed.length > 0 ? 'true' : undefined}>
        Switch on a field to apply.
      </p>
      <div className="boxops-actions">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          busy={busy}
          disabled={armed.length === 0}
          aria-describedby={armed.length === 0 ? whyId : undefined}
          onClick={submit}
        >
          {/* One element, so the press's own gap never splits the sentence. */}
          <span>Apply to {scopeLabel}</span>
        </Button>
      </div>
    </div>
  )
}

/** One tri-state row: the switch that arms it, the label and the control. The control is not
 *  disabled while the row is off: what the switch decides is whether the value is SENT. */
function ClaimRow({
  field,
  label,
  armed,
  onArm,
  children,
}: {
  field: ClaimField
  label: string
  armed: boolean
  onArm: (field: ClaimField, on: boolean) => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <div className={armed ? 'boxops-claim-row boxops-claim-armed' : 'boxops-claim-row'}>
      <div className="boxops-claim-head">
        <div className="boxops-claim-words">
          <label className="boxops-claim-label" htmlFor={id}>
            {label}
          </label>
        </div>
        <Switch className="boxops-check" id={id} checked={armed} onChange={(on) => onArm(field, on)} />
      </div>
      <div className="boxops-claim-control">{children}</div>
    </div>
  )
}

/** A text input with no `<label>` of its own — `ClaimRow` owns the label. */
function PlainInput({
  value,
  onChange,
  placeholder,
  label,
  mono = false,
}: {
  value: string
  onChange: (next: string) => void
  placeholder?: string
  label: string
  mono?: boolean
}) {
  return (
    <input
      className={mono ? 'bn-input bn-input-mono' : 'bn-input'}
      type="text"
      aria-label={label}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

/** What a claim correction's receipt says of the cards that wait for Join Again, and where they are matched
 *  again. The count is that of the runs it took a listing from, so it is the number their rows say. Nothing
 *  where it took none. Several runs are not named or counted here: the list of runs marks each run that waits
 *  and shows them first. */
export function joinAgainSaid(n: number, runs: readonly JoinAgainRun[] = []): string | null {
  if (n === 0) return null
  const waits = `${count(n, 'card waits', 'cards wait')} for Join Again.`
  if (runs.length > 1) return `${waits} Open Runs shows the waiting runs at the top. Press Join Again under Match in each.`
  const whose = n === 1 ? 'its run' : runs.length === 1 ? 'their run' : 'each run'
  return `${waits} Open ${whose} on Runs and press Join Again under Match.`
}

/** What a claim correction's receipt says of the cards it took off their listing that Join Again cannot give one
 *  back: a Misc card is never matched. Nothing where it took none. */
export function listingOffSaid(n: number): string | null {
  if (n === 0) return null
  return `${count(n, 'card came off its listing', 'cards came off their listings')}. Misc cards are not listed.`
}

/** The one press on that receipt. One run opens with its Match step open. More than one opens the list. */
export function openRunPress(runs: readonly JoinAgainRun[]): { readonly label: string; readonly href: string } | null {
  const [only, ...rest] = runs
  if (only === undefined) return null
  if (rest.length > 0) return { label: 'Open Runs', href: '#/runs' }
  const day = runDay(only.run, only.created_at)
  return {
    label: day === '' ? 'Open Run' : `Open Run of ${monthDay(`${day}T12:00:00`)}`,
    href: `#/runs?run=${encodeURIComponent(only.run)}&step=join`,
  }
}

/** The receipt a box-wide apply leaves: what the scope reached, what actually changed, and
 *  which sold or retired cards the route stepped over. */
function ClaimReceipt({ result, boxLabel, cards }: { result: BoxClaimResult; boxLabel: string; cards: readonly PickGroup[] }) {
  /* The route names each card it stepped over by its index alone, so the name is read off the box's own cards. */
  const names = new Map(cards.flatMap((section) => section.cards).map((card) => [card.index, card.name]))
  const stepped =
    result.skipped.length === 0
      ? null
      : `Stepped over: ${result.skipped.map((row) => `${names.get(row.index) ?? 'a card with no name'} ${row.state}`).join(', ')}${
          result.skipped_terminal > result.skipped.length
            ? `, and ${result.skipped_terminal - result.skipped.length} more`
            : ''
        }.`
  const runs = result.join_again_runs ?? []
  const press = openRunPress(runs)
  return (
    <div className="boxops-receipt">
      <Notice
        tone="ok"
        title={
          result.applied === 0
            ? 'Nothing changed — every card in scope already said this.'
            : `${count(result.applied, 'card', 'cards')} changed.`
        }
        code={`${boxLabel}: eligible ${result.eligible}, applied ${result.applied}, unchanged ${result.unchanged}, sidecars ${result.sidecars_rewritten}, skipped ${result.skipped_terminal}`}
        action={
          press === null ? undefined : (
            <a className="bn-btn bn-btn-sm" href={press.href}>
              {press.label}
            </a>
          )
        }
      >
        {[listingOffSaid(result.listing_off ?? 0), joinAgainSaid(result.join_again ?? 0, runs), stepped].filter(Boolean).join(' ') || null}
      </Notice>
    </div>
  )
}

/** One SKU's line in the plan and in the receipt, with the age of the figures it is quoting. */
/** A box's own NAME off the registry (S1: never the number a person reads on the drawer).
 *  'another box' when the registry does not carry this box at all — the same fallback the
 *  release receipt above already used for a box this screen never loaded. */
function boxName(boxes: readonly BoxRecord[], box: number): string {
  const found = boxes.find((candidate) => candidate.box === box)
  return found === undefined ? 'another box' : (found.name ?? UNNAMED_BOX)
}

/* A listing is held for its live copies, gives copies up, or needs nothing. The held ones are listed first, so the
 * person who is told to take them off can find each one. */
const rowRank = (row: BoxListingRow): number => (row.still_held ? 0 : Object.keys(row.releases).length > 0 ? 1 : 2)
const heldFirst = (rows: readonly BoxListingRow[]): BoxListingRow[] => [...rows].sort((a, b) => rowRank(a) - rowRank(b))

/** The longest of a line's state words. Every pill holds its width, so the SKUs line up. */
const NEEDS_NOTHING = 'Needs Nothing'

function ListingLine({
  row,
  at,
  boxes = [],
  released = false,
}: {
  row: BoxListingRow
  /** The line is on a receipt, so what it gave up is done. */
  released?: boolean
  at?: string | null
  /** The registry, to name the other boxes a SKU is also held in (S1: never the number). */
  boxes?: readonly BoxRecord[]
}) {
  const gives = Object.entries(row.releases)
  const keeps = Object.entries(row.after)
  return (
    <p className="boxops-machine boxops-line">
      <span className="boxops-line-text">
        <Pill size="sm" roomFor={NEEDS_NOTHING} tone={row.still_held ? 'warn' : gives.length > 0 ? 'ok' : 'default'}>
          {row.still_held ? 'Held' : gives.length === 0 ? NEEDS_NOTHING : released ? 'Released' : 'To Release'}
        </Pill>{' '}
        {/* The dot of a dotline ends its fact, so a line that wraps never starts with one. */}
        <span className="bn-dotline boxops-line-facts">
          <span>{row.sku}</span>
          {gives.length === 0 ? null : (
            <>
              {' '}
              <span>{gives.map(([k, n]) => `${n} ${stageWords(k)}`).join(', ')}</span>
            </>
          )}
          {keeps.length === 0 ? null : (
            <>
              {' '}
              <span>keeps {keeps.map(([k, n]) => `${n} ${stageWords(k)}`).join(', ')}</span>
            </>
          )}
          {row.also_in_boxes.length === 0 ? null : (
            <>
              {' '}
              <span>
                also{' '}
                {/* Each name stays whole with its count, so the line breaks between two names. */}
                {row.also_in_boxes.map((o, i) => (
                  <Fragment key={o.box}>
                    {i === 0 ? null : ' '}
                    <span className="boxops-also-name">
                      {boxName(boxes, o.box)} ({o.copies}){i === row.also_in_boxes.length - 1 ? '' : ','}
                    </span>
                  </Fragment>
                ))}
              </span>
            </>
          )}
        </span>
      </span>
      {/* A SKU held for its live copies is held by the figure its row was read from, so its age is that figure's. */}
      <ReadingAge at={row.still_held ? row.live_observed_at : at} />
    </p>
  )
}

/* WHAT FREES A SKU HELD FOR ITS LIVE COPIES, said wherever one is named. A release lowers no live count (D34), so the
 * count comes down at TCGplayer and is read again, or the cards leave the box. */
const LIVE_WAY =
  'Take them off at TCGplayer, then on Runs press Refresh to Check What Is Live, press Fetch your live listings and press Match the store, then press Release. Or move the cards to another box.'

function heldForLive(n: number): string {
  return `The ${n === 1 ? 'SKU' : count(n, 'SKU', 'SKUs')} marked Held below ${n === 1 ? 'has' : 'have'} more copies live at TCGplayer than other boxes hold, so ${n === 1 ? 'it gives' : 'they give'} up nothing.`
}

/* THE LISTING RELEASE — D34. Two steps and the first is free: opening the row fetches the plan,
 * and the button that asserts does not exist until that has answered. Draws nothing when there
 * is nothing to release, save the message of a release that failed. */
/* A listing stage as the owner reads it, never the pipeline's word for it (D196). */
function stageWords(stage: string): string {
  if (stage === 'pushed') return 'sent'
  if (stage === 'staged') return 'waiting to go live'
  return stage
}

function ReleaseListings({
  record,
  boxes = [],
  listings = NO_LISTINGS,
  written,
  note,
}: {
  record: BoxRecord
  /** The registry, to name the other boxes that hold copies. */
  boxes?: readonly BoxRecord[]
  listings?: Readonly<Record<string, Listing>>
  written: Written
  note: (patch: Partial<Written>) => void
}) {
  const [open, setOpen] = useState(false)
  const [plan, setPlan] = useState<BoxListingPlan | null>(null)
  const [loading, setLoading] = useState(false)
  const [trouble, setTrouble] = useState<Failure | null>(null)
  const { out, released: receipt } = written

  const box = record.box

  useEffect(() => {
    if (!open) return
    let ignore = false
    setLoading(true)
    setPlan(null)
    setTrouble(null)
    getBoxListings(box)
      .then((answer) => {
        if (!ignore) setPlan(answer)
      })
      .catch((err) => {
        if (!ignore) setTrouble(describeFailure(err))
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [open, box])

  const run = async () => {
    if (out !== null) return
    const pressedOn = openSheet.current
    note({ out: 'release' })
    setTrouble(null)
    try {
      note({ released: await afterWrite(() => releaseBoxListings(box)) })
      setOpen(false)
      setPlan(null)
    } catch (err) {
      if (!stillOpen(pressedOn)) {
        sayFailedAway(record, err, 'Release of', 'Open Manage on that box and check its Listed count.')
        return
      }
      /* The box name is one word in the title, so it never breaks inside itself. */
      const thing = `Release of ${boxTitle(record.name, record.box).replace(/ /g, '\u00a0')}`
      const said = (next: string) => noAnswerFailure(err, () => unconfirmedWrite(thing, next))
      /* A Release that was written leaves the box no Release row, so this names a figure the sheet always draws. */
      setTrouble(said('Check the Listed count above to see what the store holds now.'))
      if (!gotNoAnswer(err)) return
      /* It may have been written, so the plan on screen is old: no row of it stands while the store is asked again. */
      setPlan(null)
      const read = await getBoxListings(box).catch(() => null)
      if (read !== null) setPlan(read)
      else setTrouble(said('Reload the page to see what the store holds now.'))
    } finally {
      note({ out: null })
    }
  }

  /* A plan in which no SKU gives a copy up offers no press. */
  const gives = plan?.listings.some((row) => Object.keys(row.releases).length > 0) === true
  const freed = Object.values(plan?.releases ?? {}).reduce((sum, n) => sum + n, 0)

  if (receipt !== null) {
    const gave = Object.entries(receipt.given_up)
    return (
      <div className="boxops-receipt">
        <Notice
          tone={receipt.frees_box ? 'ok' : 'warn'}
          title={`Released ${count(receipt.released, 'SKU', 'SKUs')} in ${record.name ?? UNNAMED_BOX}${
            gave.length === 0 ? '.' : `, giving up ${gave.map(([stage, n]) => `${n} ${stageWords(stage)}`).join(', ')}.`
          }`}
        >
          Nothing was deleted — these are counts, and sending the copies again brings them back.
          {receipt.frees_box ? null : (
            <>
              {' '}
              <strong>{record.name ?? UNNAMED_BOX} is still held.</strong> {heldForLive(receipt.still_held.length)}{' '}
              {LIVE_WAY}
            </>
          )}
        </Notice>
        <div className="boxops-lines">
          {heldFirst(receipt.listings).map((row) => (
            <ListingLine key={row.sku} row={row} at={figureWrittenAt(listings[row.sku])} boxes={boxes} released />
          ))}
        </div>
      </div>
    )
  }

  /* A release that was written and never answered takes this row away, and its message stays. */
  if (record.listed === 0) return <ClosedTrouble open={false} trouble={trouble} />

  return (
    <>
      <SettingsOp
        icon="flag"
        danger
        label="Release"
        detail={count(record.listed, 'card', 'cards')}
        said={`Release the listing hold on ${count(record.listed, 'card', 'cards')}…`}
        {...rowWhile(out, 'release')}
        expanded={open}
        onClick={() => {
          setOpen((held) => !held)
          setTrouble(null)
        }}
      />
      <ClosedTrouble open={open} trouble={trouble} />
      {!open ? null : (
        <div className="boxops-confirm">
          <p className="boxops-confirm-text">
            {count(record.listed, 'card', 'cards')} in {record.name ?? UNNAMED_BOX}{' '}
            {record.listed === 1 ? 'belongs' : 'belong'} to a SKU this store believes TCGplayer
            holds. A release takes back only counts sent or waiting to go live, never a live count.{' '}
            {plan !== null && !gives ? null : (
              <>
                Release only if <strong>you've checked TCGplayer and it holds none of the copies given up below</strong>{' '}
                — nothing here can verify that.{' '}
              </>
            )}
            Every figure below is last-written, not read now.
          </p>

          {loading ? <p className="bn-field-hint">Reading what these SKUs are holding…</p> : null}

          {plan === null ? null : (
            <>
              <Notice tone={plan.frees_box ? 'info' : 'warn'}>
                Each SKU gives up only what other boxes cannot cover.{' '}
                {plan.still_held.length > 0 ? (
                  <>
                    <strong>This will not free {record.name ?? UNNAMED_BOX}.</strong>{' '}
                    {heldForLive(plan.still_held.length)} {LIVE_WAY}
                  </>
                ) : gives ? (
                  <>This releases {record.name ?? UNNAMED_BOX} completely.</>
                ) : (
                  <>There is nothing to release.</>
                )}
              </Notice>
              <div className="boxops-lines">
                {heldFirst(plan.listings).map((row) => (
                  <ListingLine key={row.sku} row={row} at={figureWrittenAt(listings[row.sku])} boxes={boxes} />
                ))}
              </div>
            </>
          )}

          <SettingsTrouble failure={trouble} />
          <div className="boxops-actions">
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false)
                setPlan(null)
                setTrouble(null)
              }}
            >
              Cancel
            </Button>
            {/* Absent, not disabled, until the free step has answered. */}
            {!gives ? null : (
              <Button
                variant="danger-solid"
                icon="flag"
                busy={out === 'release'}
                disabled={out !== null && out !== 'release'}
                onClick={() => void run()}
              >
                Release {count(freed, 'copy', 'copies')} TCGplayer does not hold
              </Button>
            )}
          </div>
          <WaitFor out={out} own="release" />
        </div>
      )}
    </>
  )
}

/* PHOTO RECLAMATION — D89. Deletes the photographs of a box's SOLD cards and keeps every record.
 * The free count is read on opening, and the control that fires does not exist until it has
 * answered. Both presses name the box. */
function ReclaimPhotos({ record, written, note }: { record: BoxRecord; written: Written; note: (patch: Partial<Written>) => void }) {
  const [open, setOpen] = useState(false)
  const [plan, setPlan] = useState<BoxPhotoPlan | null>(null)
  const [loading, setLoading] = useState(false)
  const [trouble, setTrouble] = useState<Failure | null>(null)
  const { out, reclaimed: receipt } = written

  const box = record.box

  useEffect(() => {
    if (!open) return
    let ignore = false
    setLoading(true)
    setPlan(null)
    setTrouble(null)
    getBoxPhotos(box)
      .then((answer) => {
        if (!ignore) setPlan(answer)
      })
      .catch((err) => {
        if (!ignore) setTrouble(describeFailure(err))
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [open, box])

  const run = async () => {
    if (out !== null || plan === null) return
    const pressedOn = openSheet.current
    note({ out: 'reclaim' })
    setTrouble(null)
    try {
      /* The cards of the count on screen: the sheet may have stood open while another device sold more. */
      note({ reclaimed: await afterWrite(() => reclaimBoxPhotos(box, plan.reclaimable.cids)) })
      setOpen(false)
      setPlan(null)
    } catch (err) {
      const failed = describeFailure(err)
      /* The records are marked before the files go, so some may be deleted: count again, and never offer the old count.
         Nothing left to reclaim means another device took them, so the count is old then too. */
      const stale = gotNoAnswer(err) || failed.code === 'nothing_to_reclaim'
      const left = stale && stillOpen(pressedOn) ? await getBoxPhotos(box).catch(() => null) : null
      if (!stillOpen(pressedOn)) {
        sayFailedAway(record, err, 'delete of sold photos from', 'Some photographs may already be gone. Open Manage on that box and press Delete Sold Photos to count what is left.')
      } else if (!gotNoAnswer(err)) {
        if (stale) setPlan(left)
        setTrouble(failed)
      } else {
        setPlan(left)
        const next = left === null ? 'Close this sheet and open Delete Sold Photos to count what is left.' : 'What is left has been counted again.'
        setTrouble({
          ...failed,
          title: unconfirmedWrite('delete of sold photos', '').title,
          message: `Some photographs may already be gone. ${storeFaultSentence(failed) ?? next}`,
          detail: failed.message,
        })
      }
    } finally {
      note({ out: null })
    }
  }

  if (receipt !== null) {
    const kept = receipt.unreadable?.length ?? 0
    const since = receipt.left_sold_since
    const none = receipt.reclaimed === 0
    return (
      <div className="boxops-receipt">
        <Notice
          tone={none || kept > 0 || since > 0 ? 'warn' : 'ok'}
          title={
            none
              ? `Nothing was deleted from ${record.name ?? UNNAMED_BOX}.`
              : `Deleted ${count(receipt.reclaimed, 'photograph', 'photographs')} from ${record.name ?? UNNAMED_BOX}, ${byteSize(receipt.bytes)}.`
          }
          code={none ? undefined : receipt.keys.join(', ')}
        >
          {none ? '' : "Records stay sold; each keeps its photograph's digest. No undo."}
          {receipt.already_reclaimed > 0
            ? ` ${count(receipt.already_reclaimed, 'photograph', 'photographs')} had been deleted before.`
            : ''}
          {kept > 0
            ? ` ${count(kept, 'photograph', 'photographs')} could not be read, so ${kept === 1 ? 'it was' : 'they were'} kept.`
            : ''}
          {since > 0
            ? ` ${count(since, 'photograph', 'photographs')} ${since === 1 ? 'was kept: its card' : 'were kept: their cards'} sold after the count. To delete ${since === 1 ? 'it' : 'them'} too, close this sheet and open Delete Sold Photos again.`
            : ''}
        </Notice>
      </div>
    )
  }

  if (record.sold === 0) return null

  /* A press refused because nothing was left is answered by the count read again: that count says it once, and holds
   * the server's words. */
  const counted = plan?.reclaimable.cards === 0 && trouble?.code === 'nothing_to_reclaim' ? trouble : null

  return (
    <>
      <SettingsOp
        icon="image"
        danger
        label="Delete Sold Photos"
        said={`Delete Sold Photos in ${record.name ?? UNNAMED_BOX}…`}
        {...rowWhile(out, 'reclaim')}
        expanded={open}
        onClick={() => {
          setOpen((held) => !held)
          setTrouble(null)
        }}
      />
      <ClosedTrouble open={open} trouble={trouble} />
      {!open ? null : (
        <div className="boxops-confirm">
          <p className="boxops-confirm-text">
            {plan?.reclaimable.cards === 0 ? (
              <>Only the photographs of sold cards in {record.name ?? UNNAMED_BOX} can be deleted here; records stay.</>
            ) : plan?.reclaimable.cards === 1 ? (
              <>
                Deletes the <strong>photograph</strong> counted below, of a sold card in {record.name ?? UNNAMED_BOX};
                the record stays.{' '}
                <strong>No undo</strong> — a photograph can't be regenerated.
              </>
            ) : (
              <>
                Deletes the <strong>photographs</strong> counted below, of sold cards in {record.name ?? UNNAMED_BOX};
                records stay.{' '}
                <strong>No undo</strong> — a photograph can't be regenerated.
              </>
            )}
          </p>

          {loading ? <p className="bn-field-hint">Counting what would be deleted…</p> : null}

          {plan === null ? null : (
            <Notice tone={plan.reclaimable.cards === 0 ? 'info' : 'warn'} code={counted?.code} detail={counted?.message}>
              {plan.reclaimable.cards === 0 ? (
                <>
                  Nothing to delete: no sold card in {record.name ?? UNNAMED_BOX} still has a photograph on disk
                  {plan.reclaimed.cards > 0
                    ? ` — ${count(plan.reclaimed.cards, 'was', 'were')} deleted already`
                    : ''}
                  .
                </>
              ) : (
                <>
                  <strong>
                    {count(plan.reclaimable.cards, 'photograph', 'photographs')},{' '}
                    {byteSize(plan.reclaimable.bytes)}, would go
                  </strong>
                  {plan.reclaimed.cards > 0
                    ? ` (${count(plan.reclaimed.cards, 'photograph', 'photographs')} deleted already)`
                    : ''}
                  . Untouched: the {count(plan.on_hand_photos, 'photograph', 'photographs')} of
                  cards still on hand, and every retired card's.
                </>
              )}
            </Notice>
          )}

          <SettingsTrouble failure={counted === null ? trouble : null} />
          <div className="boxops-actions">
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false)
                setPlan(null)
                setTrouble(null)
              }}
            >
              Cancel
            </Button>
            {plan === null || plan.reclaimable.cards === 0 ? null : (
              <Button
                variant="danger-solid"
                icon="trash"
                busy={out === 'reclaim'}
                disabled={out !== null && out !== 'reclaim'}
                onClick={() => void run()}
              >
                Delete Photos
              </Button>
            )}
          </div>
          <WaitFor out={out} own="reclaim" />
        </div>
      )}
    </>
  )
}

/* THE WHOLE-BOX DELETE — the most destructive action in the product, and the one place that
 * gates. Two presses that both name the box; the server keeps the refusal
 * (`box_not_empty_of_commitments`) and it is shown whole.
 *
 * D134: a sold, retired or moved record no longer answers that refusal — it is buried instead,
 * and only a listed copy still blocks. A sold or retired record is read afterward on Inventory's
 * Deleted boxes shelf; a moved one is alive elsewhere and is not. The Notice below draws that
 * distinction before the press: what stays on the shelf is separate from what will refuse outright. */
function DeleteBox({
  record,
  onDeleted,
  guarded,
  written,
  note,
}: {
  record: BoxRecord
  onDeleted: () => void
  guarded: Guarded
  written: Written
  note: (patch: Partial<Written>) => void
}) {
  const [open, setOpen] = useState(false)
  const [trouble, setTrouble] = useState<Failure | null>(null)
  const { out } = written
  /* A moved card's record is no card of this box: the card and its photo stay in the box it went to. */
  const held = record.cards - record.moved

  /* What frees a held box is the release plan's to say, the arithmetic the delete's own refusal reads. It is read with
   * the sheet, so the words stand before the press and nothing moves under it. */
  const [plan, setPlan] = useState<BoxListingPlan | null>(null)
  useEffect(() => {
    if (record.listed === 0) return
    let ignore = false
    setPlan(null)
    getBoxListings(record.box)
      .then((answer) => {
        if (!ignore) setPlan(answer)
      })
      /* Unread: the notice keeps to the move, which works whatever holds the box. */
      .catch(() => undefined)
    return () => {
      ignore = true
    }
  }, [record.box, record.listed])
  const way = plan === null || !Array.isArray(plan.still_held)
    ? 'See Release above, or move them to another box.'
    : plan.still_held.length > 0
      ? `Some are live at TCGplayer. ${LIVE_WAY}`
      : 'Press Release above first, or move the cards to another box.'

  const run = async () => {
    if (out !== null) return
    note({ out: 'delete' })
    setTrouble(null)
    try {
      const result: BoxDeleteResult | null = await guarded('delete', () => afterWrite(() => deleteBox(record.box, record.content_digest)))
      if (result === null) return
      setOpen(false)
      toast({
        kind: 'ok',
        icon: 'trash',
        title: `${record.name ?? UNNAMED_BOX} is gone. There is no undo.`,
        body: `${count(result.cards - record.moved, 'card', 'cards')} and ${count(result.photos, 'photograph', 'photographs')} deleted.${
          record.sold + record.retired > 0
            ? ` ${count(record.sold + record.retired, 'sold or retired record', 'sold or retired records')} stay on the Deleted boxes shelf.`
            : ''
        }${result.directory_removed ? '' : ' One photo folder stays: it holds a photograph the delete did not expect.'}${
          result.stranded_runs.length > 0
            ? ` ${count(result.stranded_runs.length, 'reading', 'readings')} of cards moved out of it could not be re-linked, and those cards stay off the price list. Press Rebind on Runs.`
            : ''
        }`,
        ttlMs: result.stranded_runs.length > 0 ? 30000 : 12000,
        ...(result.stranded_runs.length > 0
          ? { action: { label: 'Open Runs', onPress: () => { window.location.hash = '#/runs' } } }
          : {}),
      })
      onDeleted()
    } catch (err) {
      /* `guarded` has said it already where the sheet of the press is gone. */
      setTrouble(describeFailure(err))
    } finally {
      note({ out: null })
    }
  }

  return (
    <>
      <SettingsOp
        icon="trash"
        danger
        label="Delete"
        {...rowWhile(out, 'delete')}
        expanded={open}
        onClick={() => {
          setOpen((held) => !held)
          setTrouble(null)
        }}
      />
      <ClosedTrouble open={open} trouble={trouble} />
      {!open ? null : (
        <div className="boxops-confirm">
          <p className="boxops-confirm-text">
            {held === 0
              ? `Deletes ${record.name ?? UNNAMED_BOX}.`
              : held === 1
                ? `Deletes the 1 card in ${record.name ?? UNNAMED_BOX}, its photo and the box.`
                : `Deletes all ${count(held, 'card', 'cards')} in ${record.name ?? UNNAMED_BOX}, their photos and the box.`}{' '}
            <strong>No undo.</strong>
          </p>
          <Notice tone={record.listed === 0 ? 'info' : 'warn'}>
            {record.listed === 0
              ? record.sold + record.retired === 0
                ? 'Nothing in this box has sold or been retired.'
                : `${count(record.sold + record.retired, 'sold or retired record', 'sold or retired records')} will stay on the Deleted boxes shelf, without photographs.`
              : `${count(record.listed, 'card', 'cards')} listed, so this box cannot be deleted. ${way}${
                  record.sold + record.retired > 0
                    ? ` ${count(record.sold + record.retired, 'sold or retired record', 'sold or retired records')} will stay on the Deleted boxes shelf once it goes through.`
                    : ''
                }`}
          </Notice>
          <SettingsTrouble failure={trouble} />
          <div className="boxops-actions">
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false)
                setTrouble(null)
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger-solid"
              icon="trash"
              busy={out === 'delete'}
              disabled={record.listed > 0 || (out !== null && out !== 'delete')}
              onClick={() => void run()}
            >
              Delete this box permanently
            </Button>
          </div>
          <WaitFor out={out} own="delete" />
        </div>
      )}
    </>
  )
}
