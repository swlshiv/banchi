import { byteSize, count as nounCount } from './kit/dataRules'
import { atClockTime, localDay } from './dates'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'

import {
  cropPreview,
  describeFailure,
  getGames,
  gotNoAnswer,
  getMatchState,
  getRuns,
  photoUrl,
  prepareMatch,
  preflightRun,
  startRun,
  type Failure,
  failureTone,
} from './server'
import type {
  BoxRecord,
  ClaimConflict,
  CropPreview,
  GameEntry,
  MatchState,
  RunPreflight,
  RunSelection,
  RunSend,
  RunStartFailure,
  RunStartedRun,
  RunSummary,
} from './types'
import { Button, Chip, EmptyState, Icon, IconButton, Kbd, Loading, Notice, Refusal, Segmented, Select, ServerSaid } from './kit'
import { toast } from './kit/toast'
import { Dialog } from './kit/overlay'
import { LogWell } from './RunsLog'
import { runMade, runTitle } from './RunsStage'
import { boxesLabel, boxLabel, FREE_READ, isFreeReaderRun, runPlaceLabel } from './runScope'
import { money, paysUnderACent } from './money'
import { usePoll } from './usePoll'
import { afterWrite } from './afterWrite'
import { DEFAULT_ENGINE, HAIKU_NAME_TOOLTIP, MATCHER_NAME_TOOLTIP, type Engine } from './engines'
import { storeKeyText } from './storeKey'
import { carriedByBox, type CarriedScope } from './runHandoff'
import './Runs.css'

/* THE IDENTIFY COMPOSER — the one press on this product that spends money, as a staged
 * dialog: which cards, how they are read, what it costs, and a receipt.
 *
 * THE MONEY GATE IS TWO PRESSES AND NO TYPING (D33). `Check cost` runs the free preflight;
 * the confirm cannot be reached without it, and it carries the figure in its own label. The
 * estimate is void the moment the send moves — a term added, a drawer picked, a reading
 * changed — because a confirm whose first step described a different send is not a confirm.
 *
 * ONE PRESS, ONE SELECTION, ONE RUN, AND THE CART IS GONE. Stage 1 was "Which boxes" and built
 * a `RunLeg` per drawer, because `POST /pipeline/identify` refused any request without a
 * positive integer `box` — *"A run is always scoped to one box"* — so "identify everything that
 * still needs it" was not a sentence this screen could say, and a pile spanning two drawers was
 * two presses however few cards it held. `pipeline/selection.py` replaced that with one
 * `Selection` whose every term NARROWS, so stage 1 is a SELECTION BUILDER: one start, then
 * chips that narrow it.
 *
 * WHAT THE CART COST, MEASURED, is why none of its shape is kept for symmetry. Three separate
 * presses over three drawers created three run directories in the same second on 2026-09-01 —
 * one press by the operator's reckoning and three runs by the product's — and 13 of 13 scope
 * blocks on this store record `whole_box: true`, so the per-leg reading the cart existed to
 * carry was never once used. The reading is per PRESS now (`RunSend`), and an operator who
 * wants box 3 at 1200 and box 5 at 900 presses twice.
 *
 * THE MULTI-SELECT DRAWER GRID SURVIVES INTACT AND IS LOAD-BEARING. `box` is list-valued on the
 * wire precisely so that the 2026-09-01 press is still ONE press — three drawers ticked, one
 * cost check, one run instead of three. What changed under it is the response, not the gesture.
 *
 * `Runs.tsx` OWNS THE SELECTION; this dialog owns the reading, the money gate and everything
 * after the press. The drawer names travel beside the selection for the screen (D56) and are
 * never sent. */

/* D32's measured frontier over box 2, against a full-frame @1568 baseline of $0.72. */
const READINGS = [
  {
    key: 'measured',
    label: 'Measured best',
    crop: true,
    maxEdge: 1200,
    says: 'Crops to the card, 1200px.',
  },
  {
    key: 'cheapest',
    label: 'Cheapest',
    crop: true,
    maxEdge: 900,
    says: 'Crops to the card, 900px. Costs less, and the card number is a little softer.',
  },
  {
    key: 'whole',
    label: 'Whole frame',
    crop: false,
    maxEdge: 1568,
    says: 'The whole photograph, 1568px. Costs the most.',
  },
] as const

const CUSTOM_SAYS =
  'Your own crop and size. Between 900 and 1400px works best.'

type ReadingKey = (typeof READINGS)[number]['key'] | 'custom'

/** How a press is read until somebody says otherwise: D32's measured-best pair. ONE reading for
 *  the press, where it used to be one per drawer — see the header. */
const DEFAULT_READING = { crop: true, maxEdge: 1200, custom: false }
type Reading = typeof DEFAULT_READING

/* ------------------------------------------------------------------ the selection builder */

/**
 * WHERE THE SELECTION STARTS. Four of them, and each names exactly one term of
 * `RunSelection` — so whichever is chosen, the press is BOUNDED by something the operator
 * pointed at. The narrowing chips below then apply on top of any of them.
 *
 * THE STATE OF THE STORE IS THE DEFAULT BECAUSE IT IS WHAT "IDENTIFY MY CARDS" MEANS. Every
 * other start answers a narrower question the operator had to have in mind first.
 */
export type StartKey = 'needed' | 'drawers' | 'ticked' | 'run'

/**
 * WHAT THE OPERATOR HAS POINTED AT, in the screen's own vocabulary rather than the wire's.
 *
 * IT IS NOT A `RunSelection` AND THAT IS THE POINT. A draft holds things the wire has no term
 * for — which start is chosen, a drawer pick kept while another start is showing, a `since`
 * bound in THIS DEVICE's wall clock — and `selectionOf` below is the one function that turns it
 * into the wire's shape. Two shapes because they answer different questions: this one is what
 * the controls hold, and that one is what the press is over.
 *
 * A PICK IS KEPT WHEN ITS START IS NOT SHOWING, which the cart already did for the reading: the
 * drawers stay ticked while "Everything that needs it" is chosen, so switching back does not
 * silently reset a pick made on purpose. `selectionOf` reads only the terms the chosen start
 * actually names, so nothing kept here can leak onto the wire.
 */
export type SelectionDraft = {
  readonly start: StartKey
  /** Ascending, and only ever sent under the `drawers` start. */
  readonly boxes: readonly number[]
  readonly run: string | null
  readonly game: string | null
  readonly section: number | null
  /** The `datetime-local` control's own value — this device's wall clock, NOT the wire's
   *  instant. `sinceOnTheWire` converts, and the comment there is the whole reason for the
   *  distinction. */
  readonly since: string | null
  /** The picked run and game in the screen's own words, set beside them: the line over the list says these,
   *  never an id or a key. */
  readonly runSaid: string | null
  readonly gameSaid: string | null
}

/** Nothing pointed at yet: the store-wide start, no drawer picked, nothing narrowed. */
export const NO_DRAFT: SelectionDraft = {
  start: 'needed',
  boxes: [],
  run: null,
  game: null,
  section: null,
  since: null,
  runSaid: null,
  gameSaid: null,
}

/**
 * THE `datetime-local` VALUE THIS CONTROL HOLDS, AS THE INSTANT THE WIRE COMPARES.
 *
 * `pipeline/selection.py` compares `since` against each card's `captured_at` as a STRING, on the
 * argument that `store/master.py:now()` writes every stamp through one function so lexicographic
 * order IS chronological order over them. Those stamps are UTC — `2026-09-12T14:30:00.000+00:00`
 * — and a `datetime-local` input holds the operator's wall clock with no offset at all. Sending
 * the control's value raw would compare a local clock against UTC stamps and be wrong by this
 * Mac's offset, which on the rig is seven or eight hours: a "today" bound would quietly include
 * or exclude an evening's whole sitting.
 *
 * SO THE CONTROL SPEAKS THE OPERATOR'S CLOCK AND THE WIRE SPEAKS THE STORE'S, and this is the
 * one line between them. `new Date('2026-09-12T00:00')` parses as local time by specification,
 * and `toISOString` is the same instant in UTC.
 *
 * THE SUFFIX IS DROPPED ON PURPOSE, and it is the one detail here that is not obvious.
 * `toISOString` ends in `Z`; the store's stamps end in `+00:00`; and `Z` (0x5A) sorts ABOVE `+`
 * (0x2B), so a card photographed at exactly the bound would compare as BEFORE it and be dropped
 * from a press the operator asked to include. Truncating to `2026-09-12T07:00:00` leaves the
 * stamp the longer string at every equal prefix, so the boundary card is included — which is
 * what "since" means. `_since_of`'s own regex is a `re.match` over `YYYY-MM-DD[THH:MM[:SS]]`,
 * so the truncated form is exactly what it accepts.
 */
export function sinceOnTheWire(local: string): string | null {
  const when = new Date(local)
  if (Number.isNaN(when.getTime())) return null
  return when.toISOString().slice(0, 19)
}

/**
 * THE DRAFT AS THE WIRE'S SELECTION. One function, so the footer's own sentence, the preflight
 * and the confirm cannot describe three different sends.
 *
 * EVERY TERM IS OMITTED WHERE IT IS UNSET, never sent as null or empty — `server.ts:onTheWire`
 * makes the same promise one layer down, because the route reads absence as "this term does not
 * narrow" and refuses an empty array outright.
 *
 * `bid` AND `paths` ARE DELIBERATELY ABSENT AND ARE NOT COMING. D145 rules that a drawer's true
 * index must never be rendered anywhere in this app — *"a box needs an index # not visible
 * anywhere in the app"* — so `bid` is a CLI and wire term only, and a screen that offered it
 * would be drawing the join key beside the number a person counts to. `paths` is a file dialog a
 * browser cannot honestly draw over the server's disk; naming a capture directory is a terminal
 * affordance. Both terms stay reachable from `banchi identify`, which is where they belong.
 *
 * A SECTION NEEDS EXACTLY ONE DRAWER AND IS STRUCTURALLY OMITTED OTHERWISE.
 * `pipeline/selection.py:check` refuses the combination BY NAME — *"Section 2 is a different set
 * of cards in every box"* — and the control disables itself for the same reason. Both: the
 * control is the honesty, and this is the guard, so a stale value can never reach a refusal the
 * operator did not cause.
 */
export function selectionOf(draft: SelectionDraft, carried: CarriedScope | null): RunSelection {
  const out: RunSelection = {}
  if (draft.start === 'needed') {
    /* `captured` is `store/master.py:CAPTURED` — a card that has been photographed and not yet
       identified, which is the whole of what "needs it" means. */
    out.state = 'captured'
  } else if (draft.start === 'drawers') {
    if (draft.boxes.length > 0) out.box = [...draft.boxes]
  } else if (draft.start === 'ticked') {
    /* THE HANDOFF IS ALREADY POSITION KEYS. `runHandoff.ts:CarriedScope` moved from `{box,
       indices}` to a flat list of `box/index` strings so a tick list from `#/inventory` can
       span drawers — `keys` is the spelling the cache, the queues, the join and D174's claim
       table already use, so this is a pass-through rather than a composition. */
    if (carried !== null && carried.keys.length > 0) out.keys = [...carried.keys]
  } else if (draft.run !== null) {
    out.run = draft.run
  }
  if (draft.game !== null) out.game = draft.game
  if (draft.section !== null && out.box?.length === 1) out.section = draft.section
  if (draft.since !== null) {
    const instant = sinceOnTheWire(draft.since)
    if (instant !== null) out.since = instant
  }
  return out
}

/** THE SELECTION THE COMPOSER OPENS ON: the ticked cards `#/inventory` handed over, when there
 *  are any (`Runs.tsx`'s handoff opens it on the `ticked` start), and otherwise every card
 *  photographed and not identified. Review's Identify strip (D291) names and prices this same
 *  set, so "Check first" and "Identify now" are over one rule. One derivation, `selectionOf`. */
export function openingSelection(carried: CarriedScope | null): RunSelection {
  const ticked = carried !== null && carried.keys.length > 0
  return selectionOf({ ...NO_DRAFT, start: ticked ? 'ticked' : 'needed' }, ticked ? carried : null)
}

/** "IDENTIFY NOW" (D291, the owner's ruling of 2026-09-25): exactly the cards the strip
 *  counted and priced, as a `keys` selection (D180), read the composer's default way. Never a
 *  state: a capture in another tab after the strip read its list must not grow the spend.
 *  An empty list is refused here, because the wire drops an empty `keys` term and a send with
 *  no term at all is a press over the whole store. */
export function sendOfKeys(keys: readonly string[]): RunSend {
  if (keys.length === 0) throw new Error('A spend must name at least one card.')
  return { selection: { keys: [...keys] }, crop: DEFAULT_READING.crop, maxEdge: DEFAULT_READING.maxEdge, engine: 'marqo-b' }
}

/**
 * IS THE START ANSWERED? The gate on both presses, and it is not cosmetic.
 *
 * A SELECTION THAT NAMES NOTHING IS EVERY PHOTOGRAPH IN THE STORE, and this route ACCEPTS that
 * — `Selection.named` is false, the route does not refuse it, and `flags()` emits `--all` so the
 * child does not refuse itself either. The asymmetry is argued there: the screen has the free
 * preflight and a confirm in front of it, a terminal has a newline. Which means an operator who
 * chose "Drawers" and ticked none must NOT be able to press: their press would be 2,535
 * photographs under a heading that says one drawer. So each start is gated on its own term
 * rather than on the selection being non-empty.
 */
export function startAnswered(draft: SelectionDraft, carried: CarriedScope | null): boolean {
  if (draft.start === 'needed') return true
  if (draft.start === 'drawers') return draft.boxes.length > 0
  if (draft.start === 'ticked') return carried !== null && carried.keys.length > 0
  return draft.run !== null
}

/**
 * WHAT THIS PRESS IS OVER, IN THE SCREEN'S OWN WORDS — for the footer note and the page's pill,
 * BEFORE anything has been quoted.
 *
 * `RunPreflight.sentence` IS THE SERVER'S AND IS RENDERED VERBATIM WHERE IT EXISTS. This is a
 * second sentence about the same thing and that is a deliberate, narrow duplication: there is no
 * free route that describes a selection — `POST /pipeline/preflight` shells out to
 * `identify --dry-run` — and the footer has to say what the operator is about to check the cost
 * of. So this one names the terms and the quote's own line names them in the pipeline's words,
 * and the quote's is the one that is authoritative about what was scanned.
 */
export function selectionLine(
  draft: SelectionDraft,
  carried: CarriedScope | null,
  boxes: readonly BoxRecord[] | null,
): string {
  const named = (box: number) => boxLabel(box, boxes?.find((row) => row.box === box)?.name)
  const parts: string[] = []
  if (draft.start === 'needed') {
    parts.push('Everything that still needs reading')
  } else if (draft.start === 'drawers') {
    if (draft.boxes.length === 0) return 'Pick a box. You can pick several.'
    parts.push(
      draft.boxes.length === 1
        ? (named(draft.boxes[0] ?? 0) ?? '')
        : `${draft.boxes.length} boxes: ${draft.boxes.map((box) => named(box) ?? '').join(', ')}`,
    )
  } else if (draft.start === 'ticked') {
    if (carried === null || carried.keys.length === 0) return 'No cards were handed over.'
    const legs = carriedByBox(carried)
    const counted = carried.fromRun
      ? nounCount(carried.keys.length, 'card of this run', 'cards of this run')
      : carried.unheld
        ? nounCount(carried.keys.length, 'card not in a read', 'cards not in a read')
        : nounCount(carried.keys.length, 'ticked card')
    parts.push(`${counted} in ${boxesLabel(legs) ?? ''}`)
  } else {
    if (draft.run === null) return 'Pick a run to read again.'
    parts.push(`the cards of ${draft.runSaid ?? 'an earlier run'}`)
  }
  if (draft.section !== null && draft.boxes.length === 1 && draft.start === 'drawers') {
    parts.push(`section ${draft.section}`)
  }
  if (draft.game !== null) parts.push(draft.gameSaid ?? 'one game')
  if (draft.since !== null) parts.push(`photographed since ${draft.since.replace('T', ' ')}`)
  return parts.join(', ')
}

type StageKey = 'select' | 'read' | 'quote' | 'started'
const ORDER: readonly StageKey[] = ['select', 'read', 'quote', 'started']
const STAGE_LIST: readonly { readonly key: StageKey; readonly n: string; readonly label: string }[] = [
  { key: 'select', n: '1', label: 'Cards' },
  { key: 'read', n: '2', label: 'Photos' },
  { key: 'quote', n: '3', label: 'Cost' },
]
const TITLES: Record<StageKey, string> = {
  select: 'Which cards',
  read: 'How the photos are sent',
  quote: 'What it costs',
  started: 'Started',
}

function count(value: number | null | undefined): string {
  return typeof value === 'number' ? String(value) : '—'
}

/** A custom Max edge the reading can be sent at. */
function edgeInRange(value: number): boolean {
  return Number.isInteger(value) && value >= 256 && value <= 4096
}

/** A card the free reader's pool rules leave unread, in a sentence. The codes are the reader's own
 *  and never drawn. An unknown code is still counted, in words that do not guess at its cause. */
function unreadLine(code: string, n: number): string {
  const cards = nounCount(n, 'card')
  switch (code) {
    case 'set_not_resolved':
      return `${cards} have a set hint that does not name one set`
    case 'pokemon_needs_a_set':
      return `${cards} are Pokemon with no set named`
    case 'promo_set':
      return `${cards} are in a promo set`
    case 'game_not_served':
      return `${cards} are a game the free read does not cover`
    case 'set_not_indexed':
    case 'no_index':
      return `${cards} are in a set that has no stock photos read yet`
    default:
      return `${cards} go to the second look`
  }
}

/** The cards of a quote that go to be paid for: the free press's second looks, else every card it sends. */
function payingFor(total: RunPreflight['total']): number {
  return total.second_look ?? total.to_send ?? 0
}

/** A quoted cost as the screen says it. A press that pays for cards is never `$0.00`. */
function costSaid(usd: number | null, cards: number): string {
  return paysUnderACent(usd, cards) ? 'under a cent' : money(usd)
}

/** The locked cards of a quote, in words: the box, the clock time and what to do. The run's folder, the
 *  receipt and the raw time are the server's own sentence, behind "What the server said". */
function lockedSaid(
  claimed: ClaimConflict,
  scope: RunPreflight['scope'],
  boxes: readonly BoxRecord[] | null,
): string {
  const one = claimed.cards === 1
  /* A quote over one box says that box. */
  const numbers = scope === null ? (claimed.boxes ?? []) : [scope.box]
  const names = numbers.map((box) => boxLabel(box, boxes?.find((row) => row.box === box)?.name))
  const where = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  const place = where === '' ? '' : `${one ? 'It is' : 'They are'} in ${where}. `
  if (!claimed.started_at) return `${place}Watch that run, or unlock its cards if it has stopped.`
  const began = atClockTime(claimed.started_at)
  const send =
    claimed.receipts.length === 1
      ? `The send that locked ${one ? 'it' : 'them'} started ${began}`
      : `The first of the ${claimed.receipts.length} sends that locked them started ${began}`
  const stopped = stoppedCards(claimed)
  const way = claimed.stopped
    ? `${claimed.receipts.length === 1 ? ' and has stopped' : ', and none is still running'}. Close this, press Unlock on the locked cards, then check the cost again.`
    : stopped > 0
      ? `. Watch the run that is still going. To free the ${stopped === 1 ? 'stopped card' : `${count(stopped)} stopped cards`}, close this, press Unlock on the locked cards, then check the cost again.`
      : '. Watch that run, or unlock its cards if it has stopped.'
  return `${place}${send}${way}`
}

/** How many of the locked cards wait for an unlock, because the run that holds them has stopped. */
function stoppedCards(claimed: ClaimConflict): number {
  return claimed.stopped_cards ?? (claimed.stopped ? claimed.cards : 0)
}

/** The title over a quote's locked cards: how many, and whether any run still goes on with them. */
function lockedTitle(claimed: ClaimConflict): string {
  /* A read that is only starting holds no claim yet: nothing is bought, and none can be released. */
  if (claimed.receipts.length === 0) return `${nounCount(claimed.cards, 'card')} in a read that is starting`
  const stopped = stoppedCards(claimed)
  if (stopped === 0) return `${nounCount(claimed.cards, 'card')} already being paid for`
  if (stopped === claimed.cards) return `${nounCount(claimed.cards, 'card')} locked by a stopped run`
  return `${nounCount(claimed.cards - stopped, 'card')} already being paid for, ${count(stopped)} locked by a stopped run`
}

/** What reading the matched cards again costs, on the ask's own line. The quote is the server's, so
 *  the per-card figure is its own estimate divided by the cards it is for, never a second cost model.
 *  With nothing quoted to divide, the line says the cost shows once the ask is on. */
function askCostLine(total: RunPreflight['total'], on: boolean): string {
  const again = total.matcher_read ?? 0
  const sent = total.to_send ?? 0
  const estimate = total.estimate_usd
  /* An estimate of 0 was rounded to nothing: there is no per-card figure in it to multiply. */
  if (estimate === null || estimate === 0 || sent === 0) {
    return on ? 'These are in the figure above.' : 'Its cost shows when you turn this on.'
  }
  const usd = (estimate / sent) * again
  const about = paysUnderACent(usd, again) ? 'under a cent' : `about ${money(usd)}`
  return on ? `These are in the figure above: ${about}.` : `Reading them again would add ${about}.`
}

/** What the confirm says under its button, for each reader. */
function spendFine(free: boolean): string {
  return free
    ? 'One run. The free read costs nothing. The second look is paid, and its answers wait in your review queue. It keeps going if you close this tab.'
    : 'One run. Identification takes minutes to hours and keeps going if you close this tab.'
}

/** HOW MANY CARDS THE PRICE IS FOR: the quote's cards to send, never the run's own count, which also
 *  holds the cards already answered. The server's count of what it took caps it. Where the server took
 *  fewer than the quote and the quote held answered cards, the number is only a ceiling. */
function paidCards(total: RunPreflight['total'], taken: number): { readonly count: number; readonly atMost: boolean } {
  return {
    count: Math.min(total.to_send ?? taken, taken),
    atMost: total.to_send === null || (taken < total.cards && total.to_send < total.cards),
  }
}

/** WHY A COST CHECK FAILED, in the command's own refusal line, or a plain sentence where it gave none
 *  a screen may show (a crash, a line naming a path or a flag). The three openings are the ones
 *  `cli/cmd_identify.py` prints, and a line indented under one only continues it. */
function failedCheckReason(output: string): string {
  const last = output.split('\n').filter((line) => line.trim() !== '' && !/^\s/.test(line)).at(-1) ?? ''
  const refusal = /^(refused: |stopped: |(?=Nothing to identify))/.exec(last)
  if (refusal === null || last.includes('/') || last.includes('--')) return 'The check stopped before it counted the cards.'
  const said = last.slice(refusal[0].length).trimEnd().replace(/\.$/, '')
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}.`
}

/** THE COST STEP OF A CHECK THAT FAILED: the reason, and no figure, count or spend press, because a
 *  failed check is not a quote. It keeps the box of an answered step: an invisible, empty copy of that
 *  layout shares its grid cell, so the dialog's head and foot stay where they are. */
function CheckFailed({ quote, free }: { readonly quote: RunPreflight; readonly free: boolean }) {
  /* The answered quote over what still needs reading commonly holds no answered card, so no cache line. */
  const cacheLine = quote.selection.state !== 'captured'
  return (
    <div className="runs-composer-stage runs-quote run-quote">
      <div className="runs-check-held">
        <div className="runs-quote-sizer" aria-hidden="true" inert>
          <div className="runs-quote-figure">
            <span className="bn-label">&nbsp;</span>
            <span className="runs-quote-money-space">&nbsp;</span>
            <span className="runs-quote-line">&nbsp;</span>
            {free ? <span className="runs-quote-line">&nbsp;</span> : null}
            <span className="runs-quote-line">&nbsp;</span>
          </div>
          <div className="runs-quote-over">
            <span className="bn-label">&nbsp;</span>
            <p className="runs-quote-sentence">&nbsp;</p>
            <p className="run-step-fine">&nbsp;</p>
          </div>
          <div className="runs-quote-confirm">
            <span className="bn-btn bn-btn-primary bn-btn-xl">&nbsp;</span>
            <span className="runs-quote-fine">{spendFine(free)}</span>
          </div>
          {cacheLine ? <p className="run-step-fine runs-quote-cache">&nbsp;</p> : null}
          <div className="runs-quote-consoles">
            {/* The closed line `LogWell` draws in the answered step. */}
            <ServerSaid className="bn-said-alone">
              <span />
            </ServerSaid>
          </div>
        </div>
        <Refusal
          className="runs-check-failed"
          title="The check failed."
          code={`exit ${quote.exit_code}`}
          detail={quote.console.split('\n').map((line, at) => (
            <div key={at}>{line}</div>
          ))}
        >
          {failedCheckReason(quote.console)} Nothing was spent. Press Photos, then check again.
        </Refusal>
      </div>
    </div>
  )
}

/** The cards picking a run selects, as its picker row and the line about the pick both say: `answered`, or
 *  `nothing_sent` for a run that sent nothing. A run with no answers file gives the join's count. Null where
 *  none of them says. */
function pickedCards(row: RunSummary): number | null {
  return row.nothing_sent ?? row.answered ?? row.counts?.cards_in ?? null
}

/** A RUN'S ROW IN THE PICKER: its box or boxes, its cards and the day and time it was made, so two runs of
 *  one box and one day read apart. The box is named, never the run's directory (D196); the directory name still narrows a
 *  typed search. The count is `pickedCards`, and before a join the row can state none. A run whose answers are
 *  not in says so: picking it is refused. A run that sent nothing and recorded no cards has phase `failed` and
 *  no count, and picking it is refused too. */
function runOption(row: RunSummary, among: readonly RunSummary[]) {
  const box = runPlaceLabel(row)
  const cards = pickedCards(row)
  const { day, time } = runMade(row, among)
  const facts = [
    cards === null ? null : nounCount(cards, 'card'),
    row.answers_not_in === true ? 'answers not in' : row.nothing_sent != null || row.phase === 'failed' ? 'nothing sent' : null,
    time === null ? day : `${day} at ${time}`,
    isFreeReaderRun(row) ? FREE_READ : null,
  ]
    .filter((fact) => fact !== null && fact !== '')
    .map((fact) => `, ${fact}`)
    .join('')
  return {
    value: row.run,
    label: (
      <span className="runs-run-row">
        <span className="runs-run-box">{box}</span>
        <span className="runs-run-facts">{facts}</span>
      </span>
    ),
    text: `${box}${facts} ${row.run}`,
  }
}

/** The free reader's setup, on the second stage. THE SERVER STARTS THIS BY ITSELF when the model file
 *  or a set's stock photos are missing, so the press is a manual refresh. The card says the sizes first.
 *  Free, so no money gate. While it runs the line
 *  holds its own box, so the stage does not move (D313). */
function MatchPrepare({
  state,
  trouble,
  preparing,
  onPrepare,
  onRetry,
}: {
  readonly state: MatchState | null
  readonly trouble: string | null
  readonly preparing: boolean
  readonly onPrepare: () => void
  readonly onRetry: () => void
}) {
  if (state === null) {
    return trouble !== null ? (
      <Notice
        tone="warn"
        action={
          <Button size="sm" variant="quiet" onClick={onRetry}>
            Try again
          </Button>
        }
      >
        {trouble}
      </Notice>
    ) : (
      <Loading rows={1} label="Checking whether matching is ready" />
    )
  }
  /* A RUNTIME THAT CANNOT LOAD MATCHES NOTHING AND PREPARES NOTHING, whatever was set up before it broke. */
  if (state.runtime_missing) {
    return (
      <Notice tone="warn" title="Matching cannot run on this Mac">
        The reader&rsquo;s setup on this Mac is out of date, so matching cannot run. Update the app&rsquo;s setup, then open this sheet again.
      </Notice>
    )
  }
  const running = state.running || preparing
  const progress = state.progress
  const download = byteSize(state.model_bytes)
  /* A Prepare that ends well can still leave sets out, for two causes. A set the catalog holds under no matching name
     stays out however often it is asked, so its sentence names no press. A card list that could not be read may be
     read by another press, so that sentence names it and comes last, beside the button. */
  const absent = running ? [] : (progress?.absent ?? [])
  const lacking =
    absent.length === 0
      ? ''
      : ` ${nounCount(absent.length, 'set')} ${absent.length === 1 ? 'was' : 'were'} not found by name in the card catalog, so ${absent.length === 1 ? 'its' : 'their'} cards are not matched for free: ${absent.join(', ')}.`
  const unresolved = running ? 0 : (progress?.unresolved ?? 0)
  const missed =
    unresolved === 0
      ? ''
      : ` The card ${unresolved === 1 ? 'list' : 'lists'} for ${nounCount(unresolved, 'set')} could not be read. Press ${state.ready ? 'Refresh stock photos' : 'Prepare matching'} to try again.`
  const line =
    progress !== null && running
      ? progress.phase === 'model'
        ? `Downloading, ${progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%`
        : `Reading stock photos, ${progress.done} of ${progress.total} sets`
      : null
  /* A READY READER STAYS READY WHILE IT REFRESHES: the one-time setup is for a reader that cannot match yet. */
  if (state.ready) {
    return (
      <div className="runs-match-ready">
        <p className="run-step-fine">
          Ready. {count(state.fingerprints)} stock photos read
          {(state.no_image ?? 0) > 0 ? `, ${nounCount(state.no_image ?? 0, 'printing')} ${state.no_image === 1 ? 'has' : 'have'} none` : ''}.
          {(state.unreadable ?? 0) > 0
            ? ` ${nounCount(state.unreadable ?? 0, 'stock photo')} could not be read yet and ${state.unreadable === 1 ? 'is' : 'are'} asked again.`
            : ''}
          {typeof state.matched === 'number' ? ` ${nounCount(state.matched, 'card')} matched for free so far.` : ''}
          {running && progress !== null && progress.phase !== 'model' && progress.total > 0 ? ` ${line}.` : ''}
          {lacking}
          {missed}
        </p>
        <Button size="sm" variant="quiet" busy={running} disabled={running} onClick={onPrepare}>
          Refresh stock photos
        </Button>
      </div>
    )
  }
  return (
    <Notice
      tone={progress?.state === 'failed' && !running ? 'warn' : 'info'}
      title="Matching needs a one-time setup"
      action={
        <Button size="sm" variant="primary" busy={running} disabled={running} onClick={onPrepare}>
          Prepare matching
        </Button>
      }
    >
      {running
        ? (line ?? 'Starting')
        : progress?.state === 'failed'
          ? progress.message
          : `A ${download} download, then a read of the stock photos for the sets you hold and every Riftbound set. It costs nothing and keeps going if you close this sheet.`}
      {lacking}
      {missed}
      {trouble !== null ? <span> {trouble}</span> : null}
    </Notice>
  )
}

type Props = {
  readonly open: boolean
  readonly onClose: () => void
  /** The wire's shape, derived by `Runs.tsx` through `selectionOf` — passed rather than
   *  recomputed so the page's pill and this dialog cannot disagree about the press. */
  readonly selection: RunSelection
  readonly draft: SelectionDraft
  readonly onDraft: (patch: Partial<SelectionDraft>) => void
  readonly boxes: readonly BoxRecord[] | null
  readonly boxesFailure: Failure | null
  readonly onToggleBox: (box: number) => void
  readonly carried: CarriedScope | null
  readonly onDropCarried: () => void
  /** A run to show: one just started, or one whose cards this sheet refused to quote. */
  readonly onStarted: (run: string) => void
}

export function RunsComposer({
  open,
  onClose,
  selection,
  draft,
  onDraft,
  boxes,
  boxesFailure,
  onToggleBox,
  carried,
  onDropCarried,
  onStarted,
}: Props) {
  const [stage, setStage] = useState<StageKey>('select')

  /* ONE READING FOR THE PRESS. `RunSend` carries one `crop` and one `maxEdge`, so this is a
     single value where it used to be a map keyed by box. */
  const [reading, setReading] = useState<Reading>(DEFAULT_READING)
  const patchReading = useCallback((patch: Partial<Reading>) => {
    setReading((held) => ({ ...held, ...patch }))
  }, [])
  /* What the Max edge box holds while it is typed. The reading takes every keystroke, so it never keeps
     a shorter number typed on the way to another. Out of range, nothing is previewed, quoted or sent. */
  const [edgeText, setEdgeText] = useState<string | null>(null)

  /* WHO READS THE CARDS (`engines.ts`). The free read is the default pick every time the sheet opens, and
     the pick is not stored on the device. `rereadMatcher` is the paid press's explicit ask, and it
     starts off every time: a press over cards the free reader matched asks again at each press. */
  const [engine, setEngine] = useState<Engine>(DEFAULT_ENGINE)
  const [rereadMatcher, setRereadMatcher] = useState(false)
  const [matchState, setMatchState] = useState<MatchState | null>(null)
  const [matchTrouble, setMatchTrouble] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const free = engine === 'marqo-b'
  /* The free reader is sent no reading, so its Max edge cannot be wrong. */
  const edgeWrong = !free && reading.custom && !edgeInRange(reading.maxEdge)
  const matchReady = matchState?.ready === true && !matchState.runtime_missing
  /* A FRESH OPENING IS THE FREE READ, AND ASKS AGAIN. The pick is a fact about one press, never a
     preference the device keeps. */
  useEffect(() => {
    if (open) {
      setEngine(DEFAULT_ENGINE)
      setRereadMatcher(false)
    }
  }, [open])

  /* The preflight's answer — step one of the money gate — and the send it was quoted for. */
  const [quote, setQuote] = useState<RunPreflight | null>(null)
  /* A long free press names no cost, only the most it can cost. */
  const ceiling = quote?.total.ceiling_usd ?? null
  const [ticket, setTicket] = useState('')

  const [starting, setStarting] = useState(false)
  /* The send whose cost check is out, by `sendKey`, and the number of the newest check. */
  const [checking, setChecking] = useState<string | null>(null)
  const checks = useRef(0)
  const [trouble, setTrouble] = useState<Failure | null>(null)
  /* The spend press that got no answer: it may have started, so a free check takes the press's place. */
  const [lost, setLost] = useState<Failure | null>(null)
  const checkAgain = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (lost !== null) checkAgain.current?.querySelector('button')?.focus()
  }, [lost])
  const [partial, setPartial] = useState<RunStartFailure[] | null>(null)
  const [started, setStarted] = useState<{
    readonly runs: RunStartedRun[]
    readonly estimate: number | null
    readonly paid: ReturnType<typeof paidCards>
    /** The cards the quote said go to be paid for (`payingFor`). */
    readonly paying: number
  } | null>(null)

  /* The crop preview. */
  const [preview, setPreview] = useState<CropPreview | null>(null)
  const [previewFor, setPreviewFor] = useState('')
  const [previewOffset, setPreviewOffset] = useState(0)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewTrouble, setPreviewTrouble] = useState<string | null>(null)
  const [aim, setAim] = useState<{ x: number; y: number } | null>(null)
  const detailRef = useRef<HTMLDivElement | null>(null)

  /* The two pickers stage 1 needs and the run list it cannot have from here. Both are read when
     the dialog opens rather than at mount, because this component renders `null` while closed
     and a fetch for a control nobody has opened is a fetch nobody asked for. */
  const [games, setGames] = useState<readonly GameEntry[] | null>(null)
  const [runs, setRuns] = useState<readonly RunSummary[] | null>(null)
  const [runsTrouble, setRunsTrouble] = useState<string | null>(null)

  /* WHAT THE SHEET ASKS ABOUT, in the shape `server.ts` puts on the wire. One derivation feeds the
     preflight, the preview and the void key below. The Start sends it too, with the quote's own
     `keys` as its selection (`doStart`). */
  const send = useMemo(
    () => ({
      selection,
      engine,
      /* The free reader crops its own photograph, so the reading means nothing to it. */
      crop: free ? undefined : reading.crop,
      maxEdge: free ? undefined : reading.maxEdge,
      rereadMatcher: !free && rereadMatcher ? true : undefined,
    }),
    [selection, reading, engine, free, rereadMatcher],
  )

  /* The whole send as one string, so an effect can compare it. Spelled out term by term rather
     than stringified: `JSON.stringify` over an object is key-ORDER sensitive, so a selection
     built by a different branch of `selectionOf` would read as a different send and silently
     void a paid-for quote. */
  const sendKey = useMemo(
    () =>
      [
        selection.state ?? '',
        (selection.box ?? []).join(','),
        selection.section ?? '',
        selection.game ?? '',
        selection.since ?? '',
        (selection.keys ?? []).join(','),
        selection.run ?? '',
        reading.crop ? 'crop' : 'whole',
        reading.maxEdge,
        engine,
        rereadMatcher ? 'again' : 'skip',
      ].join('|'),
    [selection, reading, engine, rereadMatcher],
  )
  const sendKeyNow = useRef(sendKey)
  sendKeyNow.current = sendKey
  /* A check of an older choice blocks nothing: only the check of the send on screen is waited for. */
  const quoting = checking === sendKey

  const scoped = startAnswered(draft, carried)
  const line = useMemo(() => selectionLine(draft, carried, boxes), [draft, carried, boxes])

  /* THE QUOTE IS VOID THE MOMENT THE SEND MOVES. */
  useEffect(() => {
    if (ticket !== '' && ticket !== sendKey) {
      setQuote(null)
      setTicket('')
    }
  }, [sendKey, ticket])

  /* A refusal about one run is not said of the next one picked. */
  useEffect(() => {
    setTrouble(null)
  }, [selection.run])

  /* The paid press's ask over matched cards moves the send too, but it is pressed ON the quote, so
     it asks for a fresh quote at once instead of throwing the figure away and walking the operator
     back a stage. `requote` is set by that one control and nothing else. */
  const requote = useRef(false)

  /* And the cost stage cannot stand without a quote under it. */
  useEffect(() => {
    if (stage === 'quote' && quote === null && !quoting) {
      if (requote.current) {
        requote.current = false
        void doQuoteRef.current()
        return
      }
      setStage('read')
      toast({
        kind: 'status',
        title: 'Estimate retired',
        body: 'The selection changed. Check the cost again before spending.',
      })
    }
  }, [stage, quote, quoting])

  /* Every way out goes through this one wrapper — the X, the scrim, "Watch the run", "Open That
     Run" and Escape — so a spent receipt is reset however the dialog was left. What was read about
     the runs goes too: answers can come in while the sheet is shut, so the next opening reads the
     list again and repeats no refusal of one run. */
  const close = useCallback(() => {
    onClose()
    setRuns(null)
    setRunsTrouble(null)
    setTrouble((held) => (held?.code === 'run_answers_not_in' ? null : held))
    if (stage === 'started') {
      setStage('select')
      setStarted(null)
      setPartial(null)
    }
  }, [onClose, stage])

  /* Dialog chrome is the kit's own Dialog (D275): focus lands inside on open, stays inside
     under Tab, and goes back to the button that opened it on close. Escape closes. */

  /* ------------------------------------------------------------------- the stage 1 pickers */
  useEffect(() => {
    if (!open || games !== null) return
    let live = true
    void (async () => {
      try {
        const answer = await getGames()
        if (live) setGames(answer.games)
      } catch {
        /* The game chip is a NARROWING control and nothing depends on it, so a failed read is not said.
           It is not kept either: the next opening asks again. */
      }
    })()
    return () => {
      live = false
    }
  }, [open, games])

  /* The run picker's list, read only once the operator asks for that start — it is the one
     picker here whose route the run panel is already polling, and a press that never chooses
     "A previous run's cards" should not pay for it. */
  useEffect(() => {
    if (!open || draft.start !== 'run' || runs !== null) return
    let live = true
    void (async () => {
      try {
        const answer = await getRuns()
        if (!live) return
        setRuns(answer)
        setRunsTrouble(null)
      } catch (err) {
        if (!live) return
        setRuns([])
        setRunsTrouble(describeFailure(err).message)
      }
    })()
    return () => {
      live = false
    }
  }, [open, draft.start, runs])

  /* ------------------------------------------------------------------ the crop preview */
  const previewKey = showingKey(sendKey)
  const showing = open && stage === 'read'

  /* Debounced at 140ms: under a key repeat, over a human tap. The previous card stays up,
     dimmed, while the next is fetched. */
  useEffect(() => {
    if (!showing || !scoped) {
      setPreview(null)
      setPreviewFor('')
      return
    }
    const want = `${previewKey}:${previewOffset}`
    /* A Max edge out of range is asked of nobody. The card already up stays, and is not left dimmed. */
    if (edgeWrong) setPreviewBusy(false)
    if (previewFor === want || edgeWrong) return
    let live = true
    const timer = setTimeout(() => {
      setPreviewBusy(true)
      void (async () => {
        try {
          const answer = await cropPreview(send, previewOffset)
          if (!live) return
          setPreview(answer)
          setPreviewTrouble(null)
        } catch (err) {
          if (!live) return
          setPreview(null)
          setPreviewTrouble(describeFailure(err).message)
        } finally {
          if (live) {
            setPreviewFor(want)
            setPreviewBusy(false)
          }
        }
      })()
    }, 140)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [showing, scoped, previewKey, previewOffset, previewFor, send, edgeWrong])

  useEffect(() => {
    setAim(null)
  }, [previewFor])

  /* A changed SELECTION starts at the front of its own walk — a different set of photographs is
     a different walk, and card 400 of a drawer is not card 400 of the store. A changed READING
     deliberately does not reset it: D32's whole argument for the preview is holding one card
     still while the pair moves under it. */
  useEffect(() => {
    setPreviewOffset(0)
  }, [selection])

  const stepPreview = useCallback(
    (by: number) =>
      setPreviewOffset((was) => {
        const total = preview?.total ?? 0
        return total > 0 ? (was + by + total) % total : Math.max(0, was + by)
      }),
    [preview],
  )

  /* Arrow keys walk the selection while the preview is on screen — guarded on the target so a
     number input keeps its caret keys, and modifier chords are left to the shell. */
  useEffect(() => {
    if (!showing || !scoped) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      /* `document.activeElement`, not `event.target` alone (D291): once
         this composer's own Modal mounts one layer deeper — inside Review's own Sheet — a
         `window`-level keydown's `target` can read as the document body rather than the
         focused field on some builds, and the guard must not trust it alone. */
      const target = (event.target ?? document.activeElement) as HTMLElement | null
      const active = document.activeElement as HTMLElement | null
      const tag = target?.tagName
      const activeTag = active?.tagName
      if (
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable ||
        activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || active?.isContentEditable
      ) return
      event.preventDefault()
      stepPreview(event.key === 'ArrowRight' ? 1 : -1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showing, scoped, stepPreview])

  /* The 1:1 window's position in the sent image's own pixels, clamped into the image. */
  const detailPosition = useMemo(() => {
    const sample = preview?.sample
    if (sample?.sent == null) return undefined
    const [sentW, sentH] = sample.sent
    const node = detailRef.current
    const viewW = node?.offsetWidth ?? 300
    const viewH = node?.offsetHeight ?? 140
    let x: number
    let y: number
    if (aim !== null) {
      x = aim.x
      y = aim.y
    } else if (sample.band_rect != null) {
      x = sample.band_rect[0]
      y = sample.band_rect[1] + (sample.band_rect[3] - sample.band_rect[1] - viewH) / 2
    } else {
      x = (sentW - viewW) / 2
      y = (sentH - viewH) / 2
    }
    x = Math.max(0, Math.min(x, Math.max(0, sentW - viewW)))
    y = Math.max(0, Math.min(y, Math.max(0, sentH - viewH)))
    return `${-Math.round(x)}px ${-Math.round(y)}px`
  }, [preview, aim])

  const aimAt = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const sample = preview?.sample
      if (sample?.frame == null || sample.sent == null) return
      const node = detailRef.current
      const box = event.currentTarget.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) return
      const [frameW, frameH] = sample.frame
      const cut = sample.rect ?? [0, 0, frameW, frameH]
      const originalX = ((event.clientX - box.left) / box.width) * frameW
      const originalY = ((event.clientY - box.top) / box.height) * frameH
      const sentX = ((originalX - cut[0]) / (cut[2] - cut[0])) * sample.sent[0]
      const sentY = ((originalY - cut[1]) / (cut[3] - cut[1])) * sample.sent[1]
      setAim({ x: sentX - (node?.offsetWidth ?? 300) / 2, y: sentY - (node?.offsetHeight ?? 140) / 2 })
    },
    [preview],
  )

  /* ------------------------------------------------------------------- the two presses */
  const doQuote = useCallback(async () => {
    if ((free && !matchReady) || edgeWrong) return
    const mine = ++checks.current
    /* A LATE ANSWER OR ERROR IS DROPPED: only the newest check, of the send still on screen, lands. */
    const wanted = () => mine === checks.current && sendKeyNow.current === sendKey
    setChecking(sendKey)
    setTrouble(null)
    try {
      const answer = await preflightRun(send)
      if (!wanted()) return
      setLost(null)
      setQuote(answer)
      setTicket(sendKey)
      setStage('quote')
    } catch (err) {
      if (wanted()) setTrouble(describeFailure(err))
    } finally {
      if (mine === checks.current) setChecking(null)
    }
  }, [send, sendKey, free, matchReady, edgeWrong])
  const doQuoteRef = useRef(doQuote)
  doQuoteRef.current = doQuote

  /* THE FREE READER'S STATE, read when the sheet opens over the second stage and kept fresh while a
     Prepare runs. FREE: the route loads no model. Polled through `usePoll` like every other poll
     (D207), and only while it is wanted. */
  const wantMatch = open && (free || stage === 'read')
  const matchPoll = usePoll<MatchState>({
    fn: getMatchState,
    onData: (data) => {
      setMatchState(data)
      setMatchTrouble(null)
      if (!data.running) setPreparing(false)
    },
    onError: () => setMatchTrouble('Could not check whether matching is ready.'),
    liveMs: 1500,
    idleMs: 15000,
    isLive: (data) => data.running,
    enabled: wantMatch,
  })

  const doPrepare = async () => {
    setPreparing(true)
    setMatchTrouble(null)
    try {
      await prepareMatch()
      setMatchState(await getMatchState())
      matchPoll.refresh()
    } catch (err) {
      setPreparing(false)
      setMatchTrouble(describeFailure(err).message)
    }
  }

  /* OPEN, THEN SPEND (the owner's Q5 ruling, D33 kept). The cost check is free, so it runs the
     moment the sheet opens on Cards over cards it can already name: the press that carried the scope
     (Capture's box, Home's waiting cards) is the first press, and Spend is the second. The
     spend press still does not exist until the figure is on screen. Once per opening: going
     back to change the cards does not re-run it behind the operator's back. */
  const autoQuoted = useRef(false)
  useEffect(() => {
    if (!open) {
      autoQuoted.current = false
      return
    }
    /* A sheet that opens past Cards has had its opening, so a later press of Cards starts no check. */
    if (stage !== 'select') autoQuoted.current = true
    if (autoQuoted.current || !scoped || stage !== 'select' || quote !== null || starting || quoting) return
    /* The free reader quotes only once it is known to be prepared. Until then the second stage
       says what is missing and offers Prepare, and Check cost waits. */
    if ((free && !matchReady) || edgeWrong) return
    autoQuoted.current = true
    void doQuote()
  }, [open, scoped, stage, quote, starting, quoting, doQuote, free, matchReady, edgeWrong])

  /* Whether the dialog is on screen when a held start answers. */
  const onScreen = useRef(false)
  useEffect(() => {
    onScreen.current = open
    return () => {
      onScreen.current = false
    }
  }, [open])

  const doStart = async () => {
    if (quote === null) return
    setStarting(true)
    setTrouble(null)
    try {
      /* THE PRESS BUYS THE CARDS THE QUOTE NAMED, never the selection read again: a card photographed
         since is in the box or the state too. `sendOfKeys` refuses an empty list, which the wire would
         drop and so buy the whole store. */
      const quoted = { ...send, selection: sendOfKeys(quote.keys).selection }
      /* THE RUNS LIST IS RE-READ WHATEVER THE START CAME TO (`afterWrite`, D73): a start the server failed may still have started a run. `RunPanel` registers that read. */
      let answer: Awaited<ReturnType<typeof startRun>>
      try {
        answer = await afterWrite(() => startRun(quoted))
      } catch (err) {
        if (!gotNoAnswer(err)) throw err
        setLost(describeFailure(err))
        return
      }
      const paid = paidCards(quote.total, answer.started.reduce((sum, row) => sum + row.cards, 0))
      setStarted({
        runs: answer.started,
        estimate: quote.total.estimate_usd ?? quote.total.ceiling_usd ?? null,
        paid,
        paying: payingFor(quote.total),
      })
      /* The quote is spent: identifying more needs a fresh preflight. */
      setQuote(null)
      setTicket('')
      setPartial(answer.failed.length > 0 ? answer.failed : null)
      setStage('started')
      const first = answer.started[0]
      if (first !== undefined) {
        onStarted(first.run)
        /* The open dialog's own Started stage says it. */
        if (!onScreen.current) {
          toast({
            kind: 'ok',
            title: `${runLabel(first, boxes) ?? line} started`,
            body: `${costSaid(quote.total.estimate_usd ?? quote.total.ceiling_usd ?? null, payingFor(quote.total))} (${paid.atMost ? 'at most ' : ''}${nounCount(paid.count, 'card')})`,
          })
        }
      }
    } catch (err) {
      setTrouble(describeFailure(err))
    } finally {
      setStarting(false)
    }
  }

  /* ---------------------------------------------------------------------------- render */
  const rows = useMemo(() => (boxes === null ? [] : [...boxes].sort((a, b) => a.box - b.box)), [boxes])

  /* The one drawer a section can be a divider inside, and its dividers. Null whenever the
     section control has nothing to offer — which the control draws as a reason rather than as an
     empty select. */
  const sectionsOf = useMemo(() => {
    if (draft.start !== 'drawers' || draft.boxes.length !== 1) return null
    return rows.find((row) => row.box === draft.boxes[0]) ?? null
  }, [draft.start, draft.boxes, rows])

  const stageState = (key: StageKey): 'done' | 'current' | 'todo' =>
    stage === 'started' ? 'done' : ORDER.indexOf(key) < ORDER.indexOf(stage) ? 'done' : key === stage ? 'current' : 'todo'

  /* A run whose answers are not in is refused; the way on is that run's own Identify step. */
  const refusedRun = trouble?.code === 'run_answers_not_in' ? selection.run : undefined
  const openRefusedRun = (run: string) => {
    onStarted(run)
    close()
  }

  if (!open) return null

  const readingMatch = READINGS.find((r) => r.crop === reading.crop && r.maxEdge === reading.maxEdge) ?? null
  const readingValue: ReadingKey = reading.custom ? 'custom' : (readingMatch?.key ?? 'custom')
  const readingOptions = [
    ...READINGS.map((option) => ({
      value: option.key as ReadingKey,
      label: (
        <>
          <span>{option.label}</span>
          <span className="run-reading-edge">{option.maxEdge}</span>
        </>
      ),
    })),
    { value: 'custom' as ReadingKey, label: 'Custom' },
  ]

  /* The ticked start is offered only while something HAS been ticked, which is D39's re-consent
     rule: the handoff is produced by `#/inventory`'s one mass-select and cannot be rebuilt here
     (`runHandoff.ts` has the argument), so once it is dropped the way back is that screen. */
  const startOptions = [
    { value: 'needed' as StartKey, label: 'Everything that needs it', icon: 'layers' as const },
    { value: 'drawers' as StartKey, label: 'Boxes', icon: 'box' as const },
    ...(carried === null
      ? []
      : [{ value: 'ticked' as StartKey, label: carried.fromRun ? 'This run’s cards' : carried.unheld ? 'Cards not in a read' : 'The cards you ticked', icon: 'check' as const }]),
    { value: 'run' as StartKey, label: 'A previous run’s cards', icon: 'history' as const },
  ]

  /* THE SECOND STAGE ASKS WHO READS FIRST, and for the free read there are no photos to send. */
  const stageTitle = stage === 'read' && free ? 'Who reads the cards' : stage === 'quote' && free ? 'What it will read' : TITLES[stage]


  /* THE KIT'S OWN DIALOG (D275), which portals to <body> itself: `.bn-page`'s enter animation
     leaves `main` with a filled transform, so a dialog drawn inside it would centre on the page
     column. `passKeys`: the preview's own arrow keys step the selection (the effect above), so
     the kit must not swallow them. It builds its own head, because the stage list lives there. */
  return (
      <Dialog kind="dialog" label={stageTitle} onClose={close} passKeys className="runs-composer">
        <header className="runs-composer-head">
          <div className="runs-composer-heading">
            <span className="bn-eyebrow">
              <span>Identify</span>
              <span>{free ? 'free first' : 'costs money'}</span>
            </span>
            <h2 className="runs-composer-title" id="runs-composer-title">
              {stageTitle}
            </h2>
          </div>
          <ol className="runs-stages" aria-label="Stages">
            {STAGE_LIST.map((row) => {
              const state = stageState(row.key)
              const canGo = state === 'done' && stage !== 'started'
              return (
                <li key={row.key}>
                  {canGo ? (
                    <button type="button" className="runs-stage" data-state={state} onClick={() => setStage(row.key)}>
                      <span className="runs-stage-n">
                        <Icon name="check" size={11} />
                      </span>
                      <span className="runs-stage-label">{row.label}</span>
                    </button>
                  ) : (
                    <span className="runs-stage" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
                      <span className="runs-stage-n">{state === 'done' ? <Icon name="check" size={11} /> : row.n}</span>
                      <span className="runs-stage-label">{row.label}</span>
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
          <IconButton icon="x" label="Close" onClick={close} />
        </header>

        <div className="runs-composer-body">
          {trouble === null ? null : (
            <Notice
              tone={failureTone(trouble)}
              code={trouble.code}
              /* The refusal of a press over locked cards names run folders, receipts and raw times. */
              detail={trouble.code === 'cards_already_claimed' ? trouble.message : undefined}
              action={
                refusedRun === undefined ? undefined : (
                  <Button size="sm" variant="quiet" onClick={() => openRefusedRun(refusedRun)}>
                    Open That Run
                  </Button>
                )
              }
            >
              {trouble.code === 'cards_already_claimed'
                ? 'Some of these cards are already in a read, so nothing in this send was started. Press Photos, then check the cost again to see which.'
                : trouble.message}
            </Notice>
          )}

          {/* ---------------------------------------------------------- 1 · which cards */}
          {stage === 'select' ? (
            <div className="runs-composer-stage" key="select">
              {boxesFailure === null ? null : (
                <Notice tone={failureTone(boxesFailure)} code={boxesFailure.code}>
                  {boxesFailure.message}
                </Notice>
              )}

              <Segmented<StartKey>
                className="runs-starts"
                label="Where the selection starts"
                value={draft.start}
                options={startOptions}
                onChange={(next) => onDraft({ start: next })}
              />

              {/* ONE PANEL, WHICHEVER START IS CHOSEN, so pressing a segment changes what is in
                  the slot and never where the rest of the sheet is (D313). */}
              <div className="runs-pick">
                {draft.start === 'needed' ? (
                  <div className="runs-pick-said">
                    <p className="runs-pick-lede">Every card photographed and not yet identified, in any box.</p>
                  </div>
                ) : null}

                {draft.start === 'drawers' ? (
                  <div className="runs-boxes" role="group" aria-label="Which boxes to identify">
                    {boxes === null && boxesFailure === null ? (
                      <Loading rows={6} label="Reading the boxes" className="runs-boxes-loading" />
                    ) : rows.length === 0 ? (
                      <EmptyState
                        icon="box"
                        title="No boxes yet"
                        body="Capture a card to start a run."
                        actions={
                          <Button
                            icon="camera"
                            onClick={() => {
                              window.location.hash = '#/capture'
                            }}
                          >
                            Go to capture
                          </Button>
                        }
                      />
                    ) : (
                      rows.map((record, i) => {
                        const on = draft.boxes.includes(record.box)
                        return (
                          <button
                            key={record.box}
                            type="button"
                            className="runs-box bn-stagger-item"
                            aria-pressed={on}
                            onClick={() => onToggleBox(record.box)}
                            style={{ '--i': i } as CSSProperties}
                          >
                            <span className="runs-box-num" aria-hidden="true">
                              {record.box}
                            </span>
                            <span className="runs-box-text">
                              <span className="runs-box-name" data-typed title={boxLabel(record.box, record.name)}>
                                {boxLabel(record.box, record.name)}
                              </span>
                              <span className="runs-box-cards">{nounCount(record.cards, 'card')}</span>
                            </span>
                            <span className="runs-box-check" aria-hidden="true">
                              <Icon name="check" size={12} />
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>
                ) : null}

                {draft.start === 'ticked' ? (
                  carried === null ? (
                    <EmptyState
                      icon="check"
                      title="Nothing was handed over"
                      body="Select cards on Inventory to run them."
                      actions={
                        <Button
                          icon="grid"
                          onClick={() => {
                            window.location.hash = '#/inventory'
                          }}
                        >
                          Go to inventory
                        </Button>
                      }
                    />
                  ) : (
                    (() => {
                      /* THE HANDOFF CAN SPAN DRAWERS NOW (runHandoff.ts's `CarriedScope` is a
                         flat list of `box/index` keys), so the lede and the way-out button read
                         off `carriedByBox` rather than a single `box`/`indices` pair. A tick
                         list from one drawer — the only case `#/inventory`'s walk produces
                         today — keeps the exact wording this button has always had. */
                      const legs = carriedByBox(carried)
                      const only = legs.length === 1 ? legs[0] : undefined
                      if (carried.fromRun || carried.unheld) {
                        return (
                          <div className="runs-pick-said">
                            <p className="runs-pick-lede">
                              {nounCount(carried.keys.length, 'card')} {carried.fromRun ? 'of this run' : 'not in a read,'} in{' '}
                              {boxesLabel(legs) ?? ''}. Only those cards are sent.
                            </p>
                          </div>
                        )
                      }
                      return (
                        <div className="runs-pick-said">
                          <p className="runs-pick-lede">
                            {nounCount(carried.keys.length, 'card')} ticked in {boxesLabel(legs) ?? ''}. Only those
                            cards are sent.
                          </p>
                          <div className="runs-handoff">
                            <Button size="sm" variant="quiet" onClick={onDropCarried}>
                              {only === undefined
                                ? 'Identify every box instead'
                                : `Identify all of box ${only.box} instead`}
                            </Button>
                          </div>
                          <p className="run-step-fine">
                            Choosing another start above lets this selection go — it was made on the inventory screen
                            and only that screen can make another.
                          </p>
                        </div>
                      )
                    })()
                  )
                ) : null}

                {draft.start === 'run' ? (
                  <div className="runs-pick-said">
                    {runsTrouble === null ? null : <Notice tone="warn">{runsTrouble}</Notice>}
                    {runs === null ? (
                      <Loading rows={1} label="Reading the runs" />
                    ) : runs.length === 0 ? (
                      <EmptyState
                        icon="history"
                        title="No runs yet"
                        body="Identify a box first."
                      />
                    ) : (
                      <>
                        <Select
                          label="Run"
                          placeholder="Pick one"
                          className="runs-run-pick"
                          value={draft.run}
                          options={runs.map((row) => runOption(row, runs))}
                          onChange={(next) => {
                            const row = runs.find((other) => other.run === next)
                            onDraft({ run: next, runSaid: row === undefined ? null : runTitle(row, runs, pickedCards(row)) })
                          }}
                        />
                        <p className="run-step-fine">
                          The cards that run answered, read again at the reading you choose next. Useful when a
                          photograph was replaced or a reading was too small to be trusted. A run that sent
                          nothing gives the cards it recorded for that send, if it recorded any.
                        </p>
                      </>
                    )}
                  </div>
                ) : null}
              </div>

              {/* ---- the narrowing chips, on top of whichever start was chosen ---- */}
              <div className="runs-narrow" role="group" aria-label="Narrow the selection">
                <span className="bn-label runs-narrow-label">
                  <Icon name="filter" size={12} />
                  Narrow it
                </span>

                {/* `''` is the "no narrowing" choice: the kit's Select has no clear, so the
                    unnarrowed value is an option of its own, the way the native one had it. */}
                <Select
                  label="Game"
                  value={draft.game ?? ''}
                  options={[
                    { value: '', label: 'Any game' },
                    ...(games ?? []).map((entry) => ({ value: entry.key, label: entry.display })),
                  ]}
                  onChange={(next) =>
                    onDraft({
                      game: next === '' ? null : next,
                      gameSaid: (games ?? []).find((entry) => entry.key === next)?.display ?? null,
                    })
                  }
                />

                <Select
                  label="Section"
                  disabled={sectionsOf === null}
                  value={draft.section === null ? '' : String(draft.section)}
                  options={[
                    { value: '', label: 'Whole box' },
                    ...(sectionsOf?.sections_detail ?? []).map((row) => ({
                      value: String(row.section),
                      label: `Section ${row.section}${row.name === null ? '' : ` (${row.name})`} with ${nounCount(row.count, 'card')}`,
                    })),
                  ]}
                  onChange={(next) => onDraft({ section: next === '' ? null : Number(next) })}
                />

                {/* THE SITTING IS SPENT AS A `since` BOUND, and that is a decision rather than a
                    gap: the server has no `sitting` term on purpose. Home clusters `captured_at`
                    into sittings in `app/src`, and a second clustering in Python would be a
                    second answer to the same question — so the screen reduces a sitting to the
                    bound it actually is. */}
                <label className="runs-field-inline">
                  <span>Photographed since</span>
                  <input
                    className="bn-input runs-since"
                    type="datetime-local"
                    value={draft.since ?? ''}
                    onChange={(event) => onDraft({ since: event.target.value === '' ? null : event.target.value })}
                  />
                </label>
                <Chip icon="clock" onClick={() => onDraft({ since: `${localDay()}T00:00` })}>
                  Today
                </Chip>
                {draft.since === null ? null : (
                  <Chip icon="x" onClick={() => onDraft({ since: null })}>
                    Any time
                  </Chip>
                )}

                {sectionsOf === null && draft.section === null ? (
                  <p className="run-step-fine runs-narrow-note">
                    Pick one box above to pick a section in it.
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* --------------------------------------------------------- 2 · the reading */}
          {stage === 'read' ? (
            <div className="runs-composer-stage runs-composer-read" key="read">
              <div className="runs-reading">
                <div className="run-engine">
                  <Segmented<Engine>
                    className="run-engines"
                    label="Who reads these cards"
                    value={engine}
                    options={[
                      {
                        value: 'marqo-b',
                        label: 'Match to stock photos',
                        icon: 'layers',
                        title: MATCHER_NAME_TOOLTIP,
                      },
                      {
                        value: 'haiku',
                        label: 'Read from the photo',
                        icon: 'eye',
                        title: HAIKU_NAME_TOOLTIP,
                      },
                    ]}
                    onChange={(next) => {
                      setEngine(next)
                      setRereadMatcher(false)
                    }}
                  />
                  <p className="run-step-fine runs-engine-says">
                    {free
                      ? 'Reads every card for free first. It needs a stock photo for each card and cannot tell foil from normal. Cards it is unsure of get a second look from the paid read, then wait in your review queue.'
                      : 'Reads the name, the number and the foil from the photograph. Costs money, quoted before anything is spent.'}
                  </p>
                  {free ? (
                    <MatchPrepare
                      state={matchState}
                      trouble={matchTrouble}
                      preparing={preparing}
                      onPrepare={() => void doPrepare()}
                      onRetry={() => {
                        matchPoll.refresh()
                      }}
                    />
                  ) : null}
                </div>
                {free ? null : (
                <div className="run-read">
                  <div className="run-read-head">
                    <span className="run-read-title">One reading for this press</span>
                    <span className="run-read-scope">{line}</span>
                  </div>
                  <Segmented<ReadingKey>
                    className="run-readings"
                    label="How these cards are read"
                    value={readingValue}
                    options={readingOptions}
                    onChange={(next) => {
                      setEdgeText(null)
                      if (next === 'custom') {
                        patchReading({ custom: true })
                        return
                      }
                      const option = READINGS.find((r) => r.key === next)
                      if (option !== undefined) {
                        patchReading({ custom: false, crop: option.crop, maxEdge: option.maxEdge })
                      }
                    }}
                  />
                  {reading.custom ? (
                    <div className="run-controls">
                      <label className="bn-check">
                        <input
                          type="checkbox"
                          checked={reading.crop}
                          onChange={(event) => patchReading({ crop: event.target.checked })}
                        />
                        Crop to the card
                      </label>
                      <label className="runs-field-inline">
                        <span>Max edge</span>
                        <input name="bn-input"
                          className="bn-input bn-input-mono runs-edge"
                          type="number"
                          min={256}
                          max={4096}
                          step={100}
                          value={edgeText ?? String(reading.maxEdge)}
                          aria-invalid={edgeWrong}
                          onChange={(event) => {
                            setEdgeText(event.target.value)
                            patchReading({ maxEdge: Number(event.target.value) })
                          }}
                        />
                        <span className="bn-muted">px</span>
                      </label>
                      <p className="run-step-fine" role="status">
                        {edgeWrong ? 'Use a whole number from 256 to 4096.' : 'Max edge runs from 256 to 4096.'}
                      </p>
                    </div>
                  ) : null}
                  {/* THE CLASS IS A TEST HOOK AND IS KEPT ON PURPOSE. `run-panel.spec.ts` reads
                      this line to assert that the reading is EXPLAINED before Check cost is
                      pressed rather than after it — D32's controls could not be read without
                      it — and a generic class here would make that assertion ambiguous the
                      moment a second fine line landed beside it, which is exactly what
                      happened. */}
                  <p className="run-step-fine runs-reading-says">
                    {reading.custom || readingMatch === null ? CUSTOM_SAYS : readingMatch.says}
                  </p>
                  {/* WHAT THE CART USED TO OFFER HERE, NAMED RATHER THAN MISSED: a reading per
                      drawer. Measured on this store, 12 of 15 runs share one `max_edge` and the
                      three that differ are three presses on three days — so a press that wants
                      two readings is two presses, which is what it always was in practice. */}

                </div>
                )}
              </div>

              {free ? null : (
              <aside className="run-preview" aria-label="What this reading sends">
                <div className="run-preview-head">
                  <span className="bn-label">What this reading sends</span>
                  {(
                    /* The walk lives up here, above the frame, so it is on screen at every
                       viewport height — the arrow keys are only discoverable from it. */
                    <span className="run-preview-walk" role="group" aria-label="Walk the selection" data-pending={preview === null ? "" : undefined}>
                      <IconButton size="sm" icon="chevronLeft" label="The card before this one" onClick={() => stepPreview(-1)} />
                      <span className="run-preview-count">
                        card {(preview?.offset ?? 0) + 1} of {count(preview?.total ?? 0)}
                      </span>
                      <IconButton size="sm" icon="chevronRight" label="The card after this one" onClick={() => stepPreview(1)} />
                    </span>
                  )}
                </div>
                {previewTrouble !== null ? (
                  <Notice tone="warn">{previewTrouble}</Notice>
                ) : preview !== null && (preview.sample.unreadable !== undefined || preview.sample.frame === undefined) ? (
                  <p className="run-preview-fact">
                    {/* THE STORE KEY AND NOT A CARD NUMBER, on all four of this panel's figures.
                        `/pipeline/crop-preview` sends `{box, index}` and no slot, because what
                        it is describing is a PHOTOGRAPH — the same `(box, index)` `photoUrl` names
                        it by (D183) — and D58's countable number moves under that key every time a
                        card in front of this one leaves the box. Drawn as `Card 17` this panel
                        would name a different card than the one a hand counting into the drawer
                        reaches, so it draws what it actually has. */}
                    <span className="run-preview-slot">{storeKeyText(preview.sample.box, preview.sample.index)}</span>
                    <span>Can't decode — nothing sent.</span>
                  </p>
                ) : (
                  /* ONE LAYOUT FOR PENDING AND LOADED (D313): the same slots in the same order, the
                     content swapped inside them, so the sheet never changes size when the preview lands. */
                  <div className={preview === null ? 'run-preview-pending' : 'run-preview-card'} aria-busy={preview === null || previewBusy}>
                    <div className="run-preview-frame" onPointerMove={aimAt} onPointerLeave={() => setAim(null)} aria-busy={preview === null ? 'true' : undefined}>
                      {preview === null ? <Loading rows={0} label="Drawing the preview" /> : (<>
                      <img
                        className="run-preview-ghost"
                        /* THE SLOT ROUTE, BECAUSE THE PREVIEW HAS NO NAME TO OFFER (D172).
                           `POST /pipeline/runs/<name>/crop` answers with `{box, index}` and
                           nothing else — it describes a PHOTOGRAPH the detector just read off
                           disk, not a store record — so there is no `cid` on this payload to
                           address it by. */
                        src={photoUrl(preview.sample.box, preview.sample.index, null, null, 480) ?? undefined}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                      />
                      {preview.sample.sent_image != null && (
                        <img
                          className="run-preview-sent"
                          src={preview.sample.sent_image}
                          alt={`${storeKeyText(preview.sample.box, preview.sample.index)}, as this reading sends it`}
                          draggable={false}
                          style={
                            preview.sample.rect != null && preview.sample.frame != null
                              ? {
                                  left: `${(preview.sample.rect[0] / preview.sample.frame[0]) * 100}%`,
                                  top: `${(preview.sample.rect[1] / preview.sample.frame[1]) * 100}%`,
                                  width: `${((preview.sample.rect[2] - preview.sample.rect[0]) / preview.sample.frame[0]) * 100}%`,
                                  height: `${((preview.sample.rect[3] - preview.sample.rect[1]) / preview.sample.frame[1]) * 100}%`,
                                }
                              : { left: 0, top: 0, width: '100%', height: '100%' }
                          }
                        />
                      )}
                      {preview.sample.rect != null && preview.sample.frame != null && (
                        <div
                          className="run-preview-cut"
                          style={{
                            left: `${(preview.sample.rect[0] / preview.sample.frame[0]) * 100}%`,
                            top: `${(preview.sample.rect[1] / preview.sample.frame[1]) * 100}%`,
                            width: `${((preview.sample.rect[2] - preview.sample.rect[0]) / preview.sample.frame[0]) * 100}%`,
                            height: `${((preview.sample.rect[3] - preview.sample.rect[1]) / preview.sample.frame[1]) * 100}%`,
                          }}
                        />
                      )}
                      </>)}
                    </div>

                    {preview === null ? (
                      <>
                        <div className="run-preview-detail" />
                        <p className="run-preview-fact run-preview-fact-stack"><span>&nbsp;</span><span>&nbsp;</span></p>
                        <p className="run-preview-fact"><span>&nbsp;</span></p>
                      </>
                    ) : (
                      <>
                    <div
                      ref={detailRef}
                      className="run-preview-detail"
                      style={{
                        backgroundImage:
                          preview.sample.sent_image != null ? `url(${preview.sample.sent_image})` : undefined,
                        backgroundPosition: detailPosition,
                      }}
                      role="img"
                      aria-label={`${storeKeyText(preview.sample.box, preview.sample.index)} at full size, as this reading sends it`}
                    />
                    <p className="run-preview-fact run-preview-fact-stack">
                      <span>{aim === null ? 'Resting on the collector number' : 'Where you are pointing'} (1:1)</span>
                      {preview.sample.band_px != null && (
                        <span>
                          the number is {preview.sample.band_px[0]}×{preview.sample.band_px[1]} px as sent
                        </span>
                      )}
                    </p>
                    {preview.sample.band_absent != null && (
                      /* The server's own sentence names a module and a file; the fact it carries
                         is this one. */
                      <p className="run-step-fine">
                        No number band on this game&rsquo;s cards — point at the card above to read any part of it.
                      </p>
                    )}

                    <p className="run-preview-fact">
                      <span className="run-preview-slot">{storeKeyText(preview.sample.box, preview.sample.index)}</span>
                      {preview.sample.sent != null && (
                        <span>
                          sent at {preview.sample.sent[0]}×{preview.sample.sent[1]}, shown smaller here
                        </span>
                      )}
                      {preview.sample.method == null && <span>No card found — full photo sent.</span>}
                      {preview.sample.crop_refused != null && (
                        <span>Crop refused — full photo sent.</span>
                      )}
                    </p>
                    {preview.sample.crop_refused != null && (
                      <p className="run-step-fine">{preview.sample.crop_refused}</p>
                    )}

                      </>
                    )}

                    <p className="run-preview-hint">
                      <Kbd>←</Kbd>
                      <Kbd>→</Kbd> walk the selection
                    </p>
                  </div>
                )}
              </aside>
              )}
            </div>
          ) : null}

          {/* ------------------------------------------------------ 3 · the money moment */}
          {stage === 'quote' && quote !== null && !quote.ok ? <CheckFailed quote={quote} free={free} /> : null}
          {stage === 'quote' && quote !== null && quote.ok ? (
            <div className="runs-composer-stage runs-quote run-quote" key="quote">
              <div className="runs-quote-figure">
                <span className="bn-label">
                  {free ? (quote.total.estimate_usd === null && ceiling !== null ? 'Second look, at most' : 'Second look, estimated cost') : 'Estimated cost'}
                </span>
                <span className="runs-quote-money">{costSaid(quote.total.estimate_usd ?? ceiling, payingFor(quote.total))}</span>
                <span className="runs-quote-line">
                  <span>
                    <strong>{nounCount(quote.total.to_send ?? 0, 'card')}</strong> {free ? 'to match' : 'to send'}
                  </span>
                  <span>{count(quote.total.cache_hits)} already answered</span>
                  <span>{count(quote.total.photographs)} photographs</span>
                </span>
                {free ? (
                  /* WHAT THE FREE READ WILL AND WILL NOT DO, in counts the pool rules can know now.
                     The margin judges the best answer, so cards left unread for that reason are
                     counted after the read, and the line says so. */
                  <span className="runs-quote-line">
                    {quote.total.second_look === null ? (
                      <span>Counted when the run starts.</span>
                    ) : (
                      <>
                        <span>{count(quote.total.free_read)} read free</span>
                        <span>{count(quote.total.second_look)} get a second look from the paid read</span>
                        {/* With nothing to send the reader never measures, so `measured: false` is not a setup fault. */}
                        {quote.total.to_send === 0 ? null : (
                          <span>
                            {quote.total.second_look_measured === false
                              ? 'The free read is not set up, so every card goes to the second look.'
                              : 'Counted by reading them now'}
                          </span>
                        )}
                      </>
                    )}
                    {Object.entries(quote.total.unread).map(([code, n]) => (
                      <span key={code}>{unreadLine(code, n)}</span>
                    ))}
                  </span>
                ) : null}
                <span className="runs-quote-line">
                  {/* `cards` IS THE SELECTION AND `to_send` IS THE INVOICE, and the two differing
                      is the cache doing its job — which on this store is the ordinary case, not
                      the exception. D33's rule is that the total is the number the operator
                      agrees to spend, and the old `boxes` figure was the least useful true number
                      available about a press over 2,535 cards in five drawers. */}
                  {nounCount(quote.total.cards, 'card')} in the selection
                </span>
              </div>

              {/* THE SERVER'S OWN SENTENCE, VERBATIM. `Selection.sentence()` composes it once for
                  the report, every refusal and this screen, because a press spelled one way here
                  and another in a refusal is two things an operator has to learn to read as
                  one. */}
              <div className="runs-quote-over">
                <span className="bn-label">This press is over</span>
                <p className="runs-quote-sentence">{quote.sentence}</p>
                <p className="run-step-fine">
                  {quote.scope === null
                    ? 'These cards are in more than one box.'
                    : quote.scope.whole_box
                      ? `The run will record all of ${boxLabel(
                          quote.scope.box,
                          boxes?.find((row) => row.box === quote.scope?.box)?.name,
                        )}.`
                      : `The run will record ${count(quote.scope.cards)} of ${boxLabel(
                          quote.scope.box,
                          boxes?.find((row) => row.box === quote.scope?.box)?.name,
                        )}'s cards.`}
                </p>
              </div>

              {!free && (quote.total.matcher_read ?? 0) > 0 ? (
                /* THE PAID PRESS OVER CARDS THE FREE READER ANSWERED ASKS EVERY TIME, AND THE DEFAULT
                   IS SKIP (the owner's ruling). The figure above already leaves them out. Turning
                   this on re-quotes at once, and its cost is on the line, not only in the total.
                   It starts off at every opening and every press. */
                <div className="runs-quote-ask">
                  <label className="bn-check">
                    <input
                      type="checkbox"
                      checked={rereadMatcher}
                      onChange={(event) => {
                        requote.current = true
                        setRereadMatcher(event.target.checked)
                      }}
                    />
                    Also read again the {nounCount(quote.total.matcher_read ?? 0, 'card')} that matching decided
                  </label>
                  <p className="run-step-fine">{askCostLine(quote.total, rereadMatcher)}</p>
                </div>
              ) : null}

              {partial === null ? null : (
                /* UNREACHABLE AND KEPT (`RunStartFailure`). A cart could half-start — `Popen`
                   failing on the fourth leg after three had started was an invoice for three
                   drawers reported as one failure — and one child cannot: it spawns or the
                   request refuses. The notice is one `length` check and costs nothing to keep,
                   and it no longer names a box because the failure has no drawer to name. */
                /* THE MACHINE'S CODES GO BEHIND "What the server said" (D269), never in plain view. */
                <Notice
                  tone="danger"
                  title={`${nounCount(partial.length, 'run')} did not start`}
                  code={partial.map((row) => row.code).join(', ')}
                >
                  Nothing in this send was paid for. Press again.
                  {partial.map((row) => (
                    <p className="runs-partial-said" key={row.code}>
                      {row.sentence ?? row.message}
                    </p>
                  ))}
                </Notice>
              )}

              {quote.claimed !== null ? (
                /* THE COURTESY HALF OF THE MONEY GUARD, AND THE WHOLE OF IT SINCE THE BOX-LEVEL
                   `busy_run` WENT (D174). That check compared BOX numbers and this route no
                   longer takes one; a claim is per CARD, which is the one vocabulary that has an
                   answer for every press. `lockedSaid` says it in words. */
                <Notice
                  tone="warn"
                  /* The count is on the line (D174): two cards is a double-click, four hundred is a
                     different mistake. */
                  title={lockedTitle(quote.claimed)}
                  /* Which runs or receipts hold them are machine names (D196), so they sit
                     behind "What the server said" (D269). A starting read's own sentence names no run. */
                  detail={quote.claimed.receipts.length > 0 ? quote.claimed.sentence : quote.claimed.runs.join(', ')}
                >
                  {/* The title already counts a starting read's cards. */}
                  {quote.claimed.receipts.length > 0 ? lockedSaid(quote.claimed, quote.scope, boxes) : 'Watch that run.'}
                </Notice>
              ) : quote.total.to_send === 0 ? (
                <Notice tone="ok" title="Nothing to send">
                  {/* AN EMPTY SLOT OR A PHOTOGRAPH THAT CANNOT BE READ IS NOT SENT EITHER, so "already answered" is
                      said only where the count above covers every card. */}
                  {(quote.total.cache_hits ?? 0) >= quote.total.cards
                    ? `All ${nounCount(quote.total.cards, 'card')} in this selection are already answered — nothing to spend.`
                    : 'No card in this selection will be sent to be read — nothing to spend.'}
                </Notice>
              ) : (
                <>
                  <div className="runs-quote-confirm">
                    {/* ONE CELL FOR THE SPEND PRESS AND ONE FOR WHAT IS UNDER IT, each holding both states. */}
                    <div className="runs-quote-held">
                    <div {...(lost === null ? {} : { 'data-off': '', inert: true })}>
                    <Button
                      variant="primary"
                      size="xl"
                      icon={free ? 'check' : 'zap'}
                      className="run-button-money"
                      busy={starting}
                      disabled={starting || quoting}
                      onClick={() => void doStart()}
                    >
                      {free
                        ? quote.total.estimate_usd === null
                          ? ceiling === null
                            ? `Match ${count(quote.total.to_send)} cards, then pay for the second look`
                            : `Match ${count(quote.total.to_send)} cards, then spend up to ${money(ceiling)} on the second look`
                          : `Match ${count(quote.total.to_send)} cards, then spend ${costSaid(quote.total.estimate_usd, payingFor(quote.total))} on the second look`
                        : `Spend ${costSaid(quote.total.estimate_usd, payingFor(quote.total))} and identify ${count(quote.total.to_send)} cards`}
                    </Button>
                    </div>
                    <div ref={checkAgain} {...(lost === null ? { 'data-off': '', inert: true } : {})}>
                      <Button size="xl" busy={quoting} disabled={starting || quoting} onClick={() => void doQuote()}>
                        Check Cost Again
                      </Button>
                    </div>
                    </div>
                    <div className="runs-quote-held">
                    <span className="runs-quote-fine" {...(lost === null ? {} : { 'data-off': '', inert: true })}>
                      {spendFine(free)}
                    </span>
                    <div {...(lost === null ? { 'data-off': '', inert: true } : {})}>
                      <Notice tone="warn" title="The store did not confirm the start" code={lost?.code ?? 'unreachable'}>
                        The cards may have been sent and billed. Check the cost again to see what is already being
                        paid for.
                      </Notice>
                    </div>
                    </div>
                  </div>
                </>
              )}

              {(quote.total.cache_hits ?? 0) > 0 && (
                <p className="run-step-fine runs-quote-cache">
                  Already-answered cards keep their first reading.
                </p>
              )}

              <div className="runs-quote-consoles">
                {/* ONE WELL, WHERE THE CART HAD ONE PER LEG. There is one command and one console: `_preflight`
                    shells `identify --dry-run` once over the whole selection. It and the folders it scanned
                    stand behind "What the server said" (D210). */}
                <LogWell text={quote.console} label="Preflight" maxHeight={220}>
                  <p className="run-step-fine">
                    Scanned under {quote.capture_dirs.join(', ')}
                    {quote.exit_code === 0 ? '' : ` (exit ${quote.exit_code})`}
                  </p>
                </LogWell>
              </div>
            </div>
          ) : null}

          {/* --------------------------------------------------------------- 4 · receipt */}
          {stage === 'started' && started !== null ? (
            <div className="runs-composer-stage runs-receipt" key="started">
              <span className="runs-receipt-art">
                <Icon name="check" size={28} strokeWidth={2.25} />
              </span>
              <h3 className="runs-receipt-title">
                {started.runs.length === 1 ? 'The run has started' : `${started.runs.length} runs have started`}
              </h3>
              <p className="runs-receipt-line">
                {started.paid.atMost ? 'At most ' : ''}
                {nounCount(started.paid.count, 'card')} sent to be read (<strong>{costSaid(started.estimate, started.paying)}</strong>)
              </p>
              <ul className="runs-receipt-runs">
                {started.runs.map((row) => (
                  <li key={row.run}>
                    {/* `scope` IS NULLABLE AND THE RECEIPT MUST NOT CRASH ON IT. A press whose
                        cards are in more than one drawer records no drawer at all, which is an
                        ordinary outcome of a store-wide press rather than a fault — so the
                        selection's own words stand in where there is no box to label. */}
                    {/* The run's directory name rides a tooltip only (D196), as the run list's does. */}
                    <span className="runs-receipt-box" title={row.run}>
                      {runLabel(row, boxes) ?? `${nounCount(row.cards, 'card')}`}
                    </span>
                  </li>
                ))}
              </ul>
              {partial === null ? null : (
                /* THE MACHINE'S CODES GO BEHIND "What the server said" (D269), never in plain view. */
                <Notice
                  tone="danger"
                  title={`${nounCount(partial.length, 'run')} did not start`}
                  code={partial.map((row) => row.code).join(', ')}
                >
                  Nothing in that send was paid for. Check the cost again to start it.
                  {partial.map((row) => (
                    <p className="runs-partial-said" key={row.code}>
                      {row.sentence ?? row.message}
                    </p>
                  ))}
                </Notice>
              )}
              <p className="run-step-fine runs-receipt-fine">
                Identification takes minutes to hours and keeps running if you close this tab. The run is open
                beside the list and re-reads itself while it is live.
              </p>
            </div>
          ) : null}
        </div>

        <footer className="runs-composer-foot">
          {stage === 'select' ? (
            <>
              <span className="runs-composer-note">{line}</span>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button variant="primary" iconRight="arrowRight" disabled={!scoped} onClick={() => setStage('read')}>
                Next: photos
              </Button>
            </>
          ) : null}
          {stage === 'read' ? (
            <>
              <Button variant="ghost" icon="arrowLeft" onClick={() => setStage('select')}>
                Cards
              </Button>
              <span className="runs-composer-note">{line}</span>
              <Button
                variant="primary"
                icon={free ? 'check' : 'dollar'}
                busy={quoting}
                disabled={!scoped || starting || quoting || (free && !matchReady) || edgeWrong}
                onClick={() => void doQuote()}
              >
                {free ? 'Check what it will read' : 'Check cost'}
              </Button>
            </>
          ) : null}
          {stage === 'quote' ? (
            <>
              <Button variant="ghost" icon="arrowLeft" onClick={() => setStage('read')}>
                Photos
              </Button>
              <span className="runs-composer-note">
                {line}
                {quote?.ok === false ? '' : ' (quoted for exactly these cards)'}
              </span>
              <Button variant="ghost" onClick={close}>
                Not now
              </Button>
            </>
          ) : null}
          {stage === 'started' ? (
            <>
              <span className="runs-composer-note">
                The quote is spent; check the cost again before identifying more.
              </span>
              <Button
                variant="primary"
                icon="eye"
                onClick={(event) => {
                  /* The second press of a double press on the start is not a press on the receipt. */
                  if (event.detail > 1) return
                  close()
                }}
              >
                Watch the run
              </Button>
            </>
          ) : null}
        </footer>
      </Dialog>
  )
}

/** What a started run is CALLED on the receipt: its drawer where it recorded one, and null where
 *  it did not. `boxLabel` is reached only through a real box number, which is the whole of what
 *  the nullable `scope` costs a reader. */
function runLabel(row: RunStartedRun, boxes: readonly BoxRecord[] | null): string | null {
  if (row.scope === null) return null
  return boxLabel(row.scope.box, boxes?.find((record) => record.box === row.scope?.box)?.name)
}

/** The preview's own key. A function so the debounce effect depends on a string rather than on
 *  the `send` object, whose identity moves with every render of its parents. */
function showingKey(sendKey: string): string {
  return sendKey
}
