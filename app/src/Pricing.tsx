import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'

import {
  describeFailure,
  applyMarkdown,
  fetchLiveExport,
  LIVE_READ_CODES,
  getMarkdownTable,
  getMarkdowns,
  getOrders,
  getPriceHistory,
  getPriceTrends,
  getSavedTrends,
  markdownFileUrl,
  markdownListings,
  markdownTrends,
  markdownHistory,
  sendMarkdown,
  getPricingCorpus,
  getPricingWorklist,
  gotNoAnswer,
  failureGotNoAnswer,
  screenLine,
  UNCONFIRMED_SAVE_CODE,
  noAnswerFailure,
  noAnswerToast,
  unconfirmedLine,
  unconfirmedPriceSave,
  unconfirmedPriceSaveAtSend,
  unconfirmedPriceUndo,
  unconfirmedRestore,
  keepTicks,
  restoreLastClear,
  restoreClear,
  type KeptClear,
  putPricingCorpus,
  restorePricingAnswers,
  getRun,
  getRuns,
  photoUrl,
  isSignInExpired,
  needsSignIn,
  type Failure,
  failureTone,
  refusalToast,
  unholdCopies,
  reholdCopies,
} from './server'
import type {
  AskedByHand,
  DecisionsDocument,
  CorpusAnswer,
  MergedSku,
  OrderRow,
  OwingOrder,
  RosterRun,
  PricingCorpus,
  PricingClearable,
  PricingClearResult,
  PricingRestoreSkip,
  MarkdownAnswer,
  MarkdownSummary,
  MarkdownTable,
  PricingWorklist,
  Unreachable,
  LiveGroup,
  LiveListing,
  LiveMove,
  KeptTick,
  PriceChange,
  PricingSku,
  SavedTrendsPayload,
  RunDetail,
  RunSummary,
  WithheldRecord,
} from './types'
import { WITHHOLD_KEYS, WITHHOLD_LABELS, WITHHOLD_REASONS, type WithholdReason } from './holds'
import { FLAT_KEY, subThresholdSkus } from './readiness'
import { isWithheld, rowShare, runChip } from './standing'
import { TrendCell, type KeptTrend, type TrendRead } from './PriceTrend'
import { PricesAsOf, asOfOf, refreshSaid, signInStep, usePricesRefresh } from './PricesAsOf'
import { afterWrite, corpusKind, rereadNow, sendKind, useRereadOnWrite, type WriteKind } from './afterWrite'
import { ClearPrices } from './ClearPrices'
import { FREE_READ, isFreeReaderRun, NO_BOX, runCardsSaid, runPlaceLabel } from './runScope'
import { matchStopReason, runMade, RunPlaceName } from './RunsStage'
import { standingProblem } from './autoMatch'
import {
  markdownInHash,
  markdownSource,
  oneListSource,
  serverGroup,
  runsInHash,
  type PricingSource,
  type SectionSpec,
} from './pricingSource'
import { forSale, soldSince } from './cardState'
import { displayName } from './cardNumber'
import { useCardCropWhenSeen } from './cardCrop'
import { readUpload } from './csvUpload'
import { absoluteDate, calendarDays, clockTime, relativeDate, stampDay } from './dates'
import { money, moneyField, moneyGrouped } from './money'
import {
  Button,
  cropStyle,
  EmptyState,
  FailureNotice,
  FilterBar,
  Icon,
  IconButton,
  Kbd,
  LineLink,
  Loading,
  Location,
  Money,
  MONEY_CLASS,
  Notice,
  SettingsTrouble,
  Page,
  Pill,
  Popover,
  ButtonLink,
  WayFact,
  WayLink,
  WayPress,
  ProductLink,
  ReloadButton,
  Retry,
  Segmented,
  ServerSaid,
  SettingsCensus,
  SettingsFigures,
  SettingsGroup,
  SettingsOp,
  Sheet,
  SortHeader,
  Tile,
  countFacets,
  countText,
  filterRows,
  matchQuery,
  didYouMean,
  openSheet,
  sheetHref,
  useFacetParams,
  useSortParam,
  useUndoHotkey,
  useScreenKeys,
  useViewParam,
  SaidRegion,
} from './kit'
import type { FilterFacet, SortOption, SortValue } from './kit'
import { dismissToast, toast, ToastPress } from './kit/toast'
import { PriceMovers } from './PriceMovers'
import { HistoryFloat } from './HistoryFloat'
import { fillsFor } from './ProductHistory'
import './Pricing.css'
import { boxTitle, count } from './kit/dataRules'
import { copiesTaken, HeldOffList, PricesList, receiptWaiting, refusalTitle, RestingLabel, SendCap, SendCard, UnreadSlot, useOwedTakeOffs, useUnsettledPress, type NoFileCard, type NoFileWhy, type PressCarries, type PricesRead } from './SendCard'
import { MarkdownCheckEnd, markdownCheckClass, MarkdownCheckLine, PressResultLine, useMarkdownCheck, why as whyNotSent, type PressResult, type PriceRow } from './markdownResult'
import { current as liveState, markdownOutcome, refresh as refreshLive, run as runLiveCheck, sendGotNoAnswer, useSendState, type LiveCheckState } from './liveCheck'
import { useHoldUnsavedWork, useLeaveWarning } from './useLeaveWarning'
import {
  clearTyped,
  dropTyped,
  movedUnder,
  putTyped,
  restoreTyped,
  savedTyped,
  sendBegan,
  settleTyped,
  spendTyped,
  tickTyped,
  typePrice,
  typedNow,
  useTypedPrices,
  type TypedPrice,
} from './PricingTypedStore'
import { LIVE_STOPPED, SignInNotice, useSavedSince, useSignIn } from './SignIn'
import { useRead } from './useRead'
import { ABSENT_SENTENCE, AbsentPhotoNote, gameLabel, noPhotoSentence, titleCase } from './CardHero'

/* #/pricing — THE HAND-PRICING WORKLIST (D86), REBUILT TO THE OWNER'S RE-INTERVIEW (D277).
 *
 * Every row, the rows that need the owner on top, then the rest by value (Q1, Q2). One slim bar
 * holds Send, sticky at the top on a desk and pinned above the tab bar on a phone (Q4). The rule
 * and the floor are one line with "Change" (Q5). New copies and live listings are rows of one list under three groups, sent in one
 * press (Q6, Q7; the pricing-suggest spec, section 2). The value list is an Inventory sort now (Q8). Every product name opens the one
 * product view (D278), which is where the old drawer went.
 *
 * The client performs no arithmetic on money beyond the comparisons that pick a flag: every
 * figure it can put in a field came pre-rounded out of the join. */

/** How deep the undo stack goes. */
const UNDO_DEPTH = 10

/** A row worth this much or more needs the owner (D277, Q2), in cents. */
const WORTH_A_LOOK = 500

/** A typed price this far from today's market needs the owner (D277, Q2), in percent. */
const DRIFT_PCT = 25

/** The three presets, matching `cli/cmd_join.py:PRESETS` key for key AND rule for rule.
 *  Audited by `scripts/docs-audit.py`'s `pricing presets` row. Labels are free; the tuple is not. */
const PRESETS: { key: string; label: string; rule: string; basis: string; says: string }[] = [
  {
    key: 'market_match',
    label: 'Match market',
    rule: 'match',
    basis: 'market',
    says: 'New cards list at market',
  },
  {
    key: 'market_undercut_5',
    label: 'Market −5%',
    rule: 'undercut:5',
    basis: 'market',
    says: 'New cards list 5% under market',
  },
  {
    key: 'low_undercut_1',
    label: 'TCG Low −1%',
    rule: 'undercut:1',
    basis: 'low',
    says: 'New cards list 1% under the lowest listing',
  },
]

/* ---------------------------------------------------------------------- the custom rule */

/** THE FOURTH ANSWER (the owner, 2026-09-03): `pipeline/pricing.py` takes `undercut:PCT` and
 *  `markup:PCT` over `market` or `low`, written where a preset writes its rule. */
const CUSTOM_KEY = 'custom'

type RuleKind = 'undercut' | 'markup'
type RuleBasis = 'market' | 'low'
type CustomRule = { kind: RuleKind; pct: string; basis: RuleBasis }

/** THE ACCEPTED ALPHABET FOR A PERCENTAGE, CLOSED: at most three digits, one dot, two places. */
const PCT = /^\d{0,3}(\.\d{0,2})?$/

const KIND_LABEL: Record<RuleKind, string> = { undercut: 'Under', markup: 'Over' }
const BASIS_LABEL: Record<RuleBasis, string> = { market: 'Market', low: 'TCG Low' }
const BASIS_SAYS: Record<RuleBasis, string> = { market: 'market', low: 'the lowest listing' }

function parseCustomRule(rule: string | undefined | null, basis: string | undefined | null): CustomRule | null {
  if (typeof rule !== 'string') return null
  const [kind, pct] = rule.trim().toLowerCase().split(':')
  if (kind !== 'undercut' && kind !== 'markup') return null
  if (pct === undefined || !/^\d{1,3}(\.\d{1,2})?$/.test(pct)) return null
  const where: RuleBasis = basis === 'low' ? 'low' : 'market'
  return { kind, pct: String(Number(pct)), basis: where }
}

/** Why this percentage cannot be written, or null when it can (`Rule.parse`'s own bounds). */
function badPercent(kind: RuleKind, pct: string): string | null {
  const text = pct.trim()
  if (text === '') return 'Type a percentage.'
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return 'A percentage is digits, with up to two places after the point.'
  const value = Number(text)
  if (!Number.isFinite(value)) return 'A percentage is digits, with up to two places after the point.'
  if (value === 0) return 'Nothing off the basis price is Match market. Pick that instead.'
  if (kind === 'undercut' && value >= 100) return `Undercutting by ${text}% prices at or below zero.`
  return null
}

/** The rule as `pipeline/pricing.py` spells it. Never composed anywhere else. */
function customRuleText(rule: CustomRule): string {
  return `${rule.kind}:${rule.pct.trim()}`
}

function customSays(rule: CustomRule): string {
  return `New cards list ${rule.pct.trim()}% ${rule.kind === 'undercut' ? 'under' : 'over'} ${BASIS_SAYS[rule.basis]}`
}

/** The snap keys (D86's closed alphabet: every letter is a command). Only the columns the row
 *  draws have a key: `m` Market and `l` Lowest. `n` is the asking price on the Live tab. */
const SNAPS: { key: string; field: keyof PricingSku['snap']; says: string }[] = [
  { key: 'm', field: 'market', says: 'Market' },
  { key: 'l', field: 'low', says: 'Lowest' },
]

/* The section list is passed to the source. It stays here beside `PRESETS`, which
   `scripts/docs-audit.py`'s `pricing presets` row reads out of THIS FILE by path. */
const SECTIONS: SectionSpec[] = [
  { bucket: 'listable', title: 'Above the floor', icon: 'tag', note: () => '' },
  { bucket: 'sub_threshold', title: 'Under the floor', icon: 'minus', note: () => '' },
  { bucket: 'no_market_data', title: 'No market price', icon: 'alert', note: () => '' },
]
const LIVE_SECTIONS: SectionSpec[] = SECTIONS.slice(0, 2)

/** THE ACCEPTED ALPHABET, CLOSED: `[0-9.]`, at most one dot, at most two digits after it. */
const PRICE = /^\d*(\.\d{0,2})?$/

type SubAnswer = string | { flat: string } | null

function priceable(text: string): boolean {
  return /^\d+(\.\d{1,2})?$/.test(text.trim())
}

/** The store's standing floor — a default, not a silent write (the owner, 2026-09-03). */
const STORE_DEFAULT_CUT = '0.49'

/** Money as integer cents, or null where the text is not a figure. */
function cents(text: string | null | undefined): number | null {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null
  return Math.round(Number(trimmed) * 100)
}

/** Money as integer cents off any money text, four places included (`349.9900`). */
function centsOf(text: string | null | undefined): number | null {
  return cents(moneyField(text))
}

/** A card's "not sent" stands while the answer that did not go stands: the hold, or that price. A new price, an erased
 *  one, or a floor lowered to under it ends it. */
function stillStayed(row: Pick<PriceRow, 'why' | 'price' | 'kept'>, standing: unknown, floor: string): boolean {
  if (row.why === 'held') return isWithheld(standing)
  if (typeof standing !== 'string' || standing.trim() === '') return false
  if (centsOf(standing) !== centsOf(row.kept ?? row.price)) return false
  return row.why !== 'below_floor' || (centsOf(standing) ?? 0) < (centsOf(floor) ?? 0)
}

/* THE REASONS THE SERVER WOULD REFUSE THE SAME PRICE FOR AGAIN. A price TCGplayer moved and a later saved answer are not among
   them: a new read, or the next press, carries that card. */
const LASTING_REASONS: ReadonlySet<string> = new Set([
  'below_floor', 'not_live', 'sold_out', 'already', 'unchanged', 'earlier_lower', 'unreadable', 'duplicate', 'not_in_worklist',
])

/** One key for a set of batches. The empty set is All. */
const batchesKey = (runs: readonly string[]): string => [...runs].sort().join('\n')
/** No price change is known to have no file. */
const NO_FILE: { readonly batches: string; readonly skus: ReadonlyMap<string, NoFileWhy> } = { batches: '', skus: new Map() }

/** THE LIVE TAB'S TWO LENSES (D103): the rule's picks (`offered`, and `deferred`, which also
 *  qualified), and the rows it passed over. One predicate, so a lens's count and its rows agree. */
function liveLens(standing: string | undefined): 'offered' | 'refused' {
  return standing === 'offered' || standing === 'deferred' ? 'offered' : 'refused'
}

/** Which kind of live listing the Live tab shows (the owner's ruling, 2026-09-26): '' is both. */
type LiveKind = '' | 'singles' | 'sealed'

/** THE CHEAP-CARD PRICE AS IT STANDS ON DISK, where it is not the floor — `null` where the two
 *  agree. A store written under the old two-figure model can say both at once, and one press
 *  resolves it, because every commit here writes both keys. */
function strandedFlat(doc: DecisionsDocument, cut: string): string | null {
  const answer = doc.sub_threshold
  if (answer === null || answer === undefined) return null
  if (typeof answer === 'string') return 'the floor'
  const flat = String((answer as Record<string, unknown>)[FLAT_KEY] ?? '')
  return flat !== '' && cents(flat) !== cents(cut) ? flat : null
}

function writtenCut(policy: Record<string, unknown> | undefined): string | null {
  const value = policy?.['threshold']
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/** Which bucket a row is in AT A GIVEN FLOOR: `pipeline/pricing.py:is_listable` in the client's
 *  terms. Typing on a row moves nothing; only the floor, a policy figure, re-partitions. */
function bucketAt(sku: PricingSku, cut: string): PricingSku['bucket'] {
  if (sku.bucket === 'no_market_data') return sku.bucket
  const market = cents(sku.snap.market)
  const line = cents(cut)
  if (market === null || line === null) return sku.bucket
  return market >= line ? 'listable' : 'sub_threshold'
}

function runOverride(book: PricingCorpus | null, run: string | null): SubAnswer | undefined {
  if (book === null || run === null) return undefined
  const entry = book.policy?.per_run?.[run]
  if (entry === undefined || !('sub_threshold' in entry)) return undefined
  const value = entry['sub_threshold']
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && FLAT_KEY in value) return value as { flat: string }
  return undefined
}

/** Every floor and rule a corpus writes, the store's and each run's own, as one comparable string. The server
 *  works a row's presets, `rule_price` and live suggestion out from these. */
function figureInputsOf(book: PricingCorpus | null): string {
  const inputs = (policy: Record<string, unknown> | undefined) => [writtenCut(policy), policy?.['rule'] ?? null, policy?.['basis'] ?? null]
  const own = Object.entries(book?.policy?.per_run ?? {})
    .map(([name, policy]) => [name, inputs(policy)] as const)
    .filter(([, figures]) => figures.some((figure) => figure !== null))
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([inputs(book?.policy), own])
}

/** The held cards a corpus names, as one key: a save that moves it changes which take-offs are owed. */
function holdsOf(book: PricingCorpus | null): string {
  return Object.entries(book?.skus ?? {})
    .filter(([, answer]) => isWithheld(answer?.value))
    .map(([sku]) => sku)
    .sort()
    .join()
}

function runCut(book: PricingCorpus | null, run: string | null): string | undefined {
  if (book === null || run === null) return undefined
  return writtenCut(book.policy?.per_run?.[run]) ?? undefined
}

/** Patch one run's policy, returning a NEW corpus. A key set to `undefined` is cleared, and an
 *  empty entry — and `per_run` itself — is pruned (`pipeline/corpus.py:policy_for` folds these). */
function withRunPolicy(book: PricingCorpus, run: string, patch: Record<string, unknown>): PricingCorpus {
  const table: Record<string, Record<string, unknown>> = { ...(book.policy?.per_run ?? {}) }
  const entry: Record<string, unknown> = { ...(table[run] ?? {}) }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete entry[key]
    else entry[key] = value
  }
  if (Object.keys(entry).length === 0) delete table[run]
  else table[run] = entry
  const policy = { ...book.policy }
  if (Object.keys(table).length === 0) delete policy.per_run
  else policy.per_run = table
  return { ...book, policy }
}

/** Short labels for the hold reasons; the full sentence is drawn beneath the chips. */
const HOLD_SHORT: Record<WithholdReason, string> = {
  bullish: 'Bullish',
  keeping: 'Keep off TCGplayer',
  next_batch: 'A later batch',
}

function heldReason(value: WithheldRecord | 'unlisted'): string {
  return value === 'unlisted' ? '' : String(value.withheld ?? '')
}

/** What a price box holds while nobody types in it: the row's standing price, else the figure the list would write. */
function boxText(standing: unknown, suggestion: string, source: PricingSource): string {
  if (typeof standing === 'string') return source.kind === 'markdown' ? (moneyField(standing) ?? standing) : standing
  return source.proposes ? suggestion : ''
}

/** The Undo toast's body, off the server's own reason per skipped SKU — never re-guessed on
 *  the screen. A SKU the operator priced again since the clear reads differently from one a
 *  later kept clear already holds; the old string called both "answered again since", which
 *  was wrong for the second case. */
function restoreSkipBody(skipped: PricingRestoreSkip[]): string {
  if (skipped.length === 0) return 'Each one carries the date it was first typed on.'
  const answered = skipped.filter((row) => row.reason === 'answered_since').length
  const newer = skipped.length - answered
  if (newer === 0) {
    return `${answered} had been answered again since, and ${answered === 1 ? 'that answer was' : 'those answers were'} kept.`
  }
  if (answered === 0) {
    return `${newer} ${newer === 1 ? 'is' : 'are'} held by a later clear instead.`
  }
  return `${answered} answered again since, ${newer} held by a later clear.`
}

/** One value while no worklist is read, so the send card's count keeps its memo. */
const NOTHING_LISTED: readonly never[] = []

/** What TCGplayer holds of a row NOW: the newest live export on disk (`live_now`, round 7), or
 *  the join's own figures where no live export was ever fetched. */
function liveOf(row: PricingSku): { copies: number; price: string | null } {
  if (row.live_now) return { copies: row.live_now.copies, price: row.live_now.price }
  return { copies: Math.max(row.live_before, row.listing?.live ?? 0), price: row.snap.now }
}

function targetOf(bucket: PricingSku['bucket']): 'overrides' | 'no_market_data' {
  return bucket === 'no_market_data' ? 'no_market_data' : 'overrides'
}

/** Whether the row is drawn under the heading of the cards held for a disputed read. */
function underHeldHead(sku: PricingSku, head: string): boolean {
  return (sku.held_for_read_copies ?? 0) > 0 && sku.nothing_to_add === head
}

/** Why this run adds no row for this SKU, as a heading — or null for the ordinary row. A listed card
 *  keeps its listing's group, except where orders have bought every copy it could send: it asks for no
 *  tick, holds more than TCGplayer shows live and can send none, so it stands under that reason. */
function groupOf(sku: PricingSku, listing: LiveListing | undefined): string | null {
  if (listing !== undefined) {
    const allBought =
      listing.group === 'at_rule' && sku.add_to_quantity === 0 && (sku.bought ?? 0) > 0 && (sku.on_hand ?? 0) > (sku.listing?.live ?? 0)
    return allBought ? (sku.nothing_to_add ?? null) : null
  }
  return sku.at_cap ? (sku.nothing_to_add ?? 'Nothing to add this run.') : null
}

/* ONE VOCABULARY (UN-5, finding #15, the Opus review round): a reversal reads "<what it
 * undid> undone" (`docs/specs/undo.md` §11.10). `id` (finding #2) lets a toast's own Undo
 * reverse THE CHANGE IT NAMES, never whatever the stack's front holds by the time the
 * button is actually pressed — a hold set on one row and then another must not let the
 * second row's toast undo the first's write. */
/** UN-12 (the delta review round): `writes` is an ARRAY, so a batch of writes is ONE stack
 *  entry and `U` reverses all of it in one press. Every caller today writes one answer. */
type Undo = { id: number } & (
  | { kind: 'answer'; writes: readonly { sku: string; before: CorpusAnswer | undefined; channel: 'price' | 'unknown'; typed?: TypedPrice }[] }
  | { kind: 'cutoff'; before: { threshold: string | undefined; sub_threshold: PricingCorpus['policy']['sub_threshold'] | undefined } }
  | { kind: 'runcut'; run: string; before: { threshold: string | undefined; sub_threshold: PricingCorpus['policy']['sub_threshold'] | undefined } }
  | { kind: 'rule'; before: { rule: string | undefined; basis: string | undefined } }
)

/** An undo entry before it is given its id. */
type UndoEntry = Undo extends infer U ? (U extends Undo ? Omit<U, 'id'> : never) : never

/** The corpus as the document every reader on this screen understands, with one run's policy
 *  override folded over the store's in `corpus.py:policy_for`'s own order. */
function corpusAsDoc(book: PricingCorpus | null, run: string | null = null): DecisionsDocument {
  if (book === null) return {}
  const overrides: Record<string, unknown> = {}
  const unpriced: Record<string, unknown> = {}
  for (const [sku, answer] of Object.entries(book.skus ?? {})) {
    if (answer === null || answer === undefined) continue
    const table = answer.channel === 'unknown' ? unpriced : overrides
    table[sku] = answer.value
  }
  const over = (run === null ? undefined : book.policy?.per_run?.[run]) ?? {}
  const sub = runOverride(book, run)
  return {
    rule: (typeof over['rule'] === 'string' ? over['rule'] : undefined) ?? book.policy?.rule,
    basis: (typeof over['basis'] === 'string' ? over['basis'] : undefined) ?? book.policy?.basis,
    sub_threshold: sub ?? book.policy?.sub_threshold ?? null,
    overrides: overrides as DecisionsDocument['overrides'],
    no_market_data: unpriced as DecisionsDocument['no_market_data'],
  }
}

/** Every kept clear the server offers, newest first. An older server sends `last_clear` only. */
function keptOf(held: { last_clear?: KeptClear | null; clears?: KeptClear[] }): KeptClear[] {
  if (held.clears !== undefined) return held.clears
  return held.last_clear ? [held.last_clear] : []
}

/** The corpus with a clear's answers put back — ONLY the SKUs the server said it restored. */
function withRestored(
  book: PricingCorpus,
  restored: readonly string[],
  answers: PricingClearResult['cleared'],
): PricingCorpus {
  const skus = { ...(book.skus ?? {}) }
  for (const sku of restored) {
    const was = answers[sku]
    if (was !== undefined) skus[sku] = was
  }
  return { ...book, skus }
}

/** What one key of the price file says. An answer is its value, its channel and whether it is a sent suggestion
 *  (`source`), so a figure typed over one is a change. The server dates an answer, and a hold's kept answer
 *  (`before`) too. The file is written with its keys in order, so the order a key was built in says nothing. */
function saidBy(one: unknown): string {
  if (one === undefined || one === null) return ''
  if (typeof one === 'object' && Object.keys(one).length === 0) return ''
  const answer = typeof one === 'object' && 'value' in one ? (one as CorpusAnswer) : null
  return JSON.stringify(answer === null ? one : [answer.value, answer.channel ?? 'price', answer.source ?? null], (key, held: unknown) => {
    if (held === null || typeof held !== 'object' || Array.isArray(held)) return held
    const said = Object.entries(held).filter(([name]) => key !== 'before' || name !== 'at')
    return Object.fromEntries(said.sort())
  })
}

/* THE POLICY KEYS ONE PRESS WRITES TOGETHER, so a read takes them or lays them as one. */
const PRESSED_TOGETHER: readonly (readonly string[])[] = [
  ['rule', 'basis'],
  ['threshold', 'sub_threshold'],
]

/** `read` with each key that `mine` changed laid over it. The keys of one `together` group are one change.
 *  `written` holds each other book this screen may have put in the file since `saved`. A key is changed where `mine`
 *  differs from `saved` or from one of those, so a value put back to the saved one is a change too. A change the read
 *  holds differently from all of them was changed by another writer: the read keeps it and `lost` names its first key. A
 *  null `written` follows this screen's own write, so what was typed stands. */
function layOver<T extends object>(
  read: T,
  saved: T,
  mine: T,
  written: readonly T[] | null,
  together: readonly (readonly string[])[] = [],
): { out: T; laid: boolean; lost: string[] } {
  const out = { ...read } as Record<string, unknown>
  const file = read as Record<string, unknown>
  const now = mine as Record<string, unknown>
  const books: readonly object[] = [saved, ...(written ?? [])]
  const lost: string[] = []
  let laid = false
  const changes = new Map<string, readonly string[]>()
  for (const key of new Set([now, ...books].flatMap((one) => Object.keys(one)))) {
    const keys = together.find((group) => group.includes(key)) ?? [key]
    changes.set(keys[0] as string, keys)
  }
  for (const [name, keys] of changes) {
    const said = (one: object) => JSON.stringify(keys.map((key) => saidBy((one as Record<string, unknown>)[key])))
    const his = said(now)
    const theirs = said(file)
    if (theirs === his || books.every((one) => said(one) === his)) continue
    if (written !== null && books.every((one) => said(one) !== theirs)) {
      lost.push(name)
      continue
    }
    for (const key of keys) {
      if (now[key] === undefined) delete out[key]
      else out[key] = now[key]
    }
    laid = true
  }
  return { out: out as T, laid, lost }
}

/** A fresh read of the price file with what this screen holds and has not saved laid back over it (`layOver`). `book` is
 *  null where the read is to be taken as it is. */
function withUnsaved(
  read: PricingCorpus,
  saved: PricingCorpus,
  mine: PricingCorpus,
  written: readonly PricingCorpus[] | null,
): { book: PricingCorpus | null; lost: readonly string[]; lostRule: boolean } {
  const policy = layOver(read.policy, saved.policy, mine.policy, written?.map((one) => one.policy) ?? null, PRESSED_TOGETHER)
  const skus = layOver(read.skus ?? {}, saved.skus ?? {}, mine.skus ?? {}, written?.map((one) => one.skus ?? {}) ?? null)
  return {
    book: policy.laid || skus.laid ? { ...read, policy: policy.out, skus: skus.out } : null,
    lost: skus.lost,
    lostRule: policy.lost.length > 0,
  }
}

/** SAID WHERE ANOTHER WRITER CHANGED FIRST what was typed here and not saved: the list draws the file's word, so what
 *  was typed is said in words. */
function sayLost(
  lost: readonly string[],
  rule: boolean,
  mine: PricingCorpus,
  read: PricingCorpus,
  names: ReadonlyMap<string, string | null>,
): void {
  const what = [...lost.map((sku) => names.get(sku) ?? 'one card'), ...(rule ? ['the price rule'] : [])]
  if (what.length === 0) return
  const price = (answer: CorpusAnswer | undefined) => {
    const figure = typeof answer?.value === 'string' ? moneyField(answer.value) : null
    return figure === null ? null : money(Number(figure))
  }
  const typed = price(mine.skus?.[lost[0] ?? ''])
  const theirs = price(read.skus?.[lost[0] ?? ''])
  if (what.length > 1) {
    toast({
      kind: 'refusal',
      title: `${what.length} of your changes were not saved`,
      body: `These were changed somewhere else first: ${what.join(', ')}. The list shows what was saved there. Make yours again to keep them.`,
    })
    return
  }
  toast({
    kind: 'refusal',
    title: `Your change to ${what[0]} was not saved`,
    body:
      /* TWO EQUAL FIGURES ARE NAMED FOR NEITHER: there the other writer kept the price as a sent suggestion. */
      typed !== null && theirs !== null && typed !== theirs
        ? `You typed ${typed}. Somewhere else saved ${theirs} first, and the list shows that. Type yours again to use it.`
        : 'It was changed somewhere else first, and the list shows that change. Make yours again to keep it.',
  })
}

/** A price a send took to TCGplayer, with the asking price the screen showed then and the send's receipt. */
type SentPrice = { readonly price: number | null; readonly was: number | null; readonly stamp: string }

/* SKU -> the price this visit to the app sent. Held outside the screen, so a row still reads as sent after he leaves it and
   comes back: the export keeps the old asking price until TCGplayer shows the new one. */
const sentPrices = new Map<string, SentPrice>()

/** A published send's prices: each reads as sent, and is no longer typed. A download publishes nothing, so it does
 *  not come here. */
function noteSent(prices: readonly { sku: string; price: string; was: string | null | undefined }[], stamp: string): void {
  for (const one of prices) sentPrices.set(one.sku, { price: centsOf(one.price), was: centsOf(one.was), stamp })
  spendTyped(prices)
}

/* Toasts that ask him to read the prices again. Held outside the screen, so the read takes them away also after he has
   left Pricing and come back. */
const readAgainToasts = new Set<number>()

/** That toast's press, busy until the read it starts ends, landed or not. */
function ReadPricesPress({ onPress }: { readonly onPress: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  return (
    <ToastPress
      busy={busy}
      onPress={() => {
        setBusy(true)
        void onPress().finally(() => setBusy(false))
      }}
    >
      Read Prices Again
    </ToastPress>
  )
}

/** The `send_unknown` Banchi's own record caused: TCGplayer is not named for it. */
const UNRECORDED = 'Banchi could not record these prices. Do not send them again.'
const saysBanchi = (failure: Failure | undefined): boolean => (failure?.data as { silent?: string } | undefined)?.silent === 'banchi'

/** The mark-down refusals that stop being true once the running or unconfirmed press they speak of ends. */
const PASSING_TROUBLES: ReadonlySet<string> = new Set(['send_in_progress', 'price_change_held'])

/** `sent` puts back an answer that was a sent suggestion (a released hold). Any other write is the owner's own, so
 *  the mark goes (`CorpusAnswer.source`), at the same figure too. */
function setAnswer(book: PricingCorpus, sku: string, value: unknown, channel: 'price' | 'unknown', sent?: 'suggested'): PricingCorpus {
  const skus = { ...(book.skus ?? {}) }
  if (value === undefined) delete skus[sku]
  else {
    /* A NEW VALUE DROPS THE OLD DATE (the Opus review of the first-date ruling, HIGH). The
     * server dates a new price, and this book never reads that date back. So a date kept here
     * would be one the server has already replaced, and a hold would carry it forward. */
    const old = skus[sku]
    const same = old !== undefined && old !== null && JSON.stringify(old.value) === JSON.stringify(value)
    const { at, source: _origin, ...rest } = old ?? {}
    skus[sku] = {
      ...rest,
      ...(same && at !== undefined ? { at } : {}),
      value: value as never,
      channel,
      ...(sent === undefined ? {} : { source: sent }),
    }
  }
  return { ...book, skus }
}

/** Whether the shell is in its phone layout, where a popover becomes a sheet. */
function usePhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia('(max-width: 639px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 639px)')
    const sync = () => setPhone(query.matches)
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  return phone
}

/** THE NUMBER'S OWN TRAILING FORM IN A NAME, never a stray digit inside a longer word (the
 *  coordinator's review, 2026-09-26, catching a defect in the first cut of this same lane: a
 *  plain `name.includes(number)` hid the chip on any name that happened to CONTAIN the
 *  number's characters anywhere, with nothing marking it as the same fact). The two real
 *  forms this repo's names take are parenthesised ("Calm Rune (R02a)") and a trailing "- "
 *  ("Garganacl - 084/132"), both anchored at the end of the string — never a bare substring
 *  match. */
/** A strip older than this, against the newest overnight read, is drawn dimmed with its date. */
const STALE_AFTER_S = 3600

/** The saved read is tried again this many times, this long after a failure, before it says so. */
const SAVED_RETRIES = 1
const SAVED_RETRY_MS = 2000

/** A saved strip with its date, and whether it is older than the newest overnight read. */
function keptStrip(saved: SavedTrendsPayload | null, sku: string): KeptTrend | undefined {
  const found = saved?.skus[sku]
  if (found === undefined) return undefined
  const newest = saved?.note?.at ?? found.at
  return { ranges: found.ranges, at: found.at, stale: found.at < newest - STALE_AFTER_S }
}

/** A saved strip as a row's trend read, or undefined where the job saved none. */
function savedRead(saved: SavedTrendsPayload | null, sku: string): TrendRead | undefined {
  const kept = keptStrip(saved, sku)
  return kept === undefined ? undefined : { kind: 'read', ranges: kept.ranges, at: kept.at, stale: kept.stale }
}

/** The page column is this wide or wider before it has room for the Range 7d column: the name
 *  column keeps about 220px beside it. Measured, not guessed (docs/specs/stale-listings.md, 7b). */
const RANGE_ROOM_PX = 1040
/** Under this the Lowest and trend columns leave the row (`Pricing.css`, 899px). */
const NARROW_PX = 900

/** THE LOWEST AND HIGHEST SALE OVER 7 DAYS for one row. `undefined`: no history is saved for this
 *  card. `null`: it is saved, and nothing sold in 7 days. Never a guess: both draw a dash. */
type RangeRead = { low: number; high: number; through: string | null; stale: boolean }
function rangeOf(saved: SavedTrendsPayload | null, sku: string, asOf: number | null): RangeRead | null | undefined {
  const found = saved?.skus[sku]
  const facts = found?.facts
  if (found === undefined || facts === undefined) return undefined
  if (facts.low_7d == null || facts.high_7d == null) return null
  /* THE SAME RULE AS A FIGURE'S AGE, in local calendar days: history through yesterday is current at any hour, as
     the server rules when it decides what to read again. */
  const through = found.through ?? null
  const stale = through !== null && asOf !== null && calendarDays(new Date(`${through}T12:00:00`), new Date(asOf * 1000)) > 1
  return { low: Number(facts.low_7d), high: Number(facts.high_7d), through, stale }
}

/** A figure's age, drawn only when it is older than the page's "Prices as of" by more than an hour
 *  (`STALE_AFTER_S`), as a date. A fresh figure draws nothing, so a normal morning adds no noise. */
function ageOf(readAt: number | null | undefined, asOf: number | null): string | null {
  if (readAt === null || readAt === undefined || asOf === null) return null
  return readAt < asOf - STALE_AFTER_S ? absoluteDate(readAt * 1000) : null
}

/* F3 (the owner's word, 2026-09-29): THE FILTERS ARE VIEW-ONLY. the ux-2026-09-23 review's F3
   is the design. Price bands read the MARKET cell and nothing else. A row with no market price is
   its own band (D86: a missing price is unknown, never low). */
const BANDS = [
  { value: 'none', text: 'No market price', label: <>No market price</>, within: (c: number | null) => c === null },
  { value: 'under1', text: 'Under one dollar', label: <>Under <Money value={1} /></>, within: (c: number | null) => c !== null && c < 100 },
  { value: 'to5', text: 'One to five dollars', label: <><Money value={1} /> to <Money value={5} /></>, within: (c: number | null) => c !== null && c >= 100 && c < 500 },
  { value: 'to20', text: 'Five to twenty dollars', label: <><Money value={5} /> to <Money value={20} /></>, within: (c: number | null) => c !== null && c >= 500 && c < 2000 },
  { value: 'over20', text: 'Twenty dollars and up', label: <><Money value={20} /> and up</>, within: (c: number | null) => c !== null && c >= 2000 },
] as const

function bandOf(row: PricingSku): string {
  const c = cents(row.snap.market)
  return BANDS.find((band) => band.within(c))?.value ?? 'none'
}

type PricingSortKey = 'arranged' | 'price' | 'low' | 'range' | 'asking' | 'name'
const SORT_OPTIONS: readonly SortOption<PricingSortKey>[] = [
  { key: 'arranged', label: 'Suggested', asc: 'Needs you first', desc: 'Needs you first', first: 'desc' },
  { key: 'price', label: 'Market price', desc: 'High to Low', asc: 'Low to High', first: 'desc' },
  { key: 'low', label: 'Lowest price', desc: 'High to Low', asc: 'Low to High', first: 'desc' },
  { key: 'range', label: 'Range 7d', desc: 'High to Low', asc: 'Low to High', first: 'desc' },
  { key: 'asking', label: 'Asking price', desc: 'High to Low', asc: 'Low to High', first: 'desc' },
  { key: 'name', label: 'Name', desc: 'Z to A', asc: 'A to Z', first: 'asc' },
]
const SORT_AT_REST: SortValue<PricingSortKey> = { key: 'arranged', dir: 'desc' }

function facetValueOf(row: PricingSku, key: string): string {
  return key === 'game' ? row.game : key === 'set' ? row.set_name : bandOf(row)
}

/* ------------------------------------------------------------------- the needs-you flags */

/** WHY A ROW NEEDS THE OWNER (D277, Q2): no market price, worth $5 or more, or a typed price
 *  25% or more away from today's market. A held row and a row with nothing to add need nothing:
 *  both are answered. */
type Flag = { kind: 'no-market' | 'worth' | 'drift'; text: ReactNode; tone: 'danger' | 'warn' }

function flagOf(row: PricingSku, standing: unknown, locked: boolean, cut: string, live: boolean): Flag | null {
  /* A LISTED CARD WITH NOTHING TO ADD STILL HAS A PRICE TO ANSWER FOR: its live one. */
  if ((row.at_cap && !live) || locked || isWithheld(standing)) return null
  const market = cents(row.snap.market)
  if (market === null) {
    return typeof standing === 'string' ? null : { kind: 'no-market', text: 'No market price', tone: 'danger' }
  }
  const typed = typeof standing === 'string' ? cents(standing) : null
  /* THE FLOOR IS NOT A DRIFT. A card worth less than the floor lists AT the floor (D99), so
     a typed price equal to it is the floor doing its job: nothing can list lower. Flagging it
     would put every cheap card on top, which is the opposite of "zero attention per card". */
  const floor = cents(cut)
  const clamped = typed !== null && floor !== null && typed === floor && market < floor
  /* EXACT, IN WHOLE CENTS (Q2 says "25% or more"): no rounding decides which side of the edge
     a row is on. Only the words round the figure they print. */
  if (typed !== null && market > 0 && !clamped && Math.abs(typed - market) * 100 >= DRIFT_PCT * market) {
    const pct = Math.round((Math.abs(typed - market) / market) * 100)
    return { kind: 'drift', text: `${pct}% ${typed < market ? 'under' : 'over'} market`, tone: 'warn' }
  }
  if (market >= WORTH_A_LOOK) {
    return {
      kind: 'worth',
      text: (
        <>
          Worth <Money value={WORTH_A_LOOK / 100} /> or more
        </>
      ),
      tone: 'warn',
    }
  }
  return null
}

/** ON THE LIVE TAB A LISTING'S WORTH IS NOT A REASON TO LOOK (the owner's ruling, 2026-09-26):
 *  it is already live at a price somebody chose. No market price and a typed drift still say so. */
function liveFlag(flag: Flag | null, live: boolean): Flag | null {
  return live && flag?.kind === 'worth' ? null : flag
}

/** Highest market first; a row with no market price is the most urgent, so it leads. */
function byValue(a: PricingSku, b: PricingSku): number {
  const va = cents(a.snap.market) ?? Number.POSITIVE_INFINITY
  const vb = cents(b.snap.market) ?? Number.POSITIVE_INFINITY
  return vb - va || a.name.localeCompare(b.name)
}

/** A row's figures at a load that drew it with copies bought, and whether that load filed it at its limit (`BoughtPart`). */
type BoughtAtLoad = { readonly copies: number; readonly onHand: number; readonly capped: boolean }

/** A ROW'S PLACE IS TAKEN ONCE, ON ARRIVAL (D313, D181): every row's group, live listings included, the reason
 *  heading it stands under (`groupOf`), and the order of the new copies. A price typed on a row may give it a flag, a
 *  saved floor may move the server's group, and an order may change what it can send; the row does not move for any
 *  of them. The next load files and ranks anew. */
type Arrival = {
  key: string
  group: ReadonlyMap<string, LiveGroup>
  why: ReadonlyMap<string, string | null>
  order: ReadonlyMap<string, number>
  bought: ReadonlyMap<string, BoughtAtLoad>
  /** Rows whose copies had all left the box: the default order draws them below the rest of their group. */
  sunk: ReadonlySet<string>
  /** Rows with a held card that a send had yet to put in Review. */
  toQueue: ReadonlySet<string>
}

/** The group a row files in, on the server's word. A row that takes its listing's suggestion (`offer`) sits in the
 *  stricter of the two. */
function filedGroup(row: PricingSku, offer: LiveListing | undefined): LiveGroup {
  const own = serverGroup(row)
  if (offer === undefined) return own
  return own === 'needs_you' || offer.group === 'needs_you' ? 'needs_you' : 'suggested'
}

/** NEEDS YOU'S ONE SENTENCE. New copies here may go with no tick and no price typed by the owner: a card filed for its
 *  live listing (`filedGroup`), and a card whose price is a sent suggestion. Rows whose copies do wait share the group,
 *  so the sentence names each card whose copies go: three at most, then a count. A name that another row here shares
 *  also gives the condition and number. */
function needsYouLede(
  needs: readonly MergedSku[],
  listed: ReadonlyMap<string, unknown>,
  answerFor: (row: PricingSku) => unknown,
  sentAtLoad: ReadonlySet<string>,
): string {
  const goes = needs.filter((row) => {
    if (listed.has(row.sku) || row.add_to_quantity <= 0) return false
    const answer = answerFor(row)
    if (isWithheld(answer)) return false
    /* A SENT SUGGESTION HOLDS NO COPY, and no tick is drawn for it. A price typed over it keeps the card named. */
    return serverGroup(row) !== 'needs_you' || (sentAtLoad.has(row.sku) && typeof answer === 'string')
  })
  if (goes.length === 0) return 'Nothing here goes until you tick it or type a price.'
  const nameOf = (row: MergedSku) => displayName(row.name, row.row['Number'] ?? '')
  const waits = new Set(needs.filter((row) => !goes.includes(row)).map(nameOf))
  const named = goes.slice(0, 3).map((row) => {
    const name = nameOf(row)
    return waits.has(name) ? `${name} (${[row.condition, row.row['Number']].filter(Boolean).join(', ')})` : name
  })
  if (goes.length > named.length) named.push(count(goes.length - named.length, 'more card'))
  const last = named.pop()
  const who = named.length === 0 ? last : named.length === 1 ? `${named[0]} and ${last}` : `${named.join('; ')}; and ${last}`
  return `Nothing here goes without your tick or a typed price, except the new copies of ${who}.`
}

function takeArrival(
  key: string,
  all: readonly PricingSku[],
  listed: ReadonlyMap<string, LiveListing>,
  offerFor: (sku: string) => LiveListing | undefined,
): Arrival {
  const group = new Map(all.map((row) => [row.sku, filedGroup(row, offerFor(row.sku))]))
  const why = new Map(all.map((row) => [row.sku, groupOf(row, listed.get(row.sku))]))
  const flagged: PricingSku[] = []
  const rest: PricingSku[] = []
  const closed: PricingSku[] = []
  for (const row of all) {
    if ((why.get(row.sku) ?? null) !== null) closed.push(row)
    else if (listed.has(row.sku)) continue
    else if (serverGroup(row) === 'needs_you') flagged.push(row)
    else rest.push(row)
  }
  flagged.sort(byValue)
  rest.sort(byValue)
  closed.sort(byValue)
  const order = new Map<string, number>()
  for (const row of [...flagged, ...rest, ...closed]) order.set(row.sku, order.size)
  const bought = new Map(all.flatMap((row) => ((row.bought ?? 0) > 0 ? [[row.sku, { copies: row.bought ?? 0, onHand: row.on_hand ?? 0, capped: row.at_cap }] as const] : [])))
  const sunk = new Set(all.filter((row) => row.on_hand === 0).map((row) => row.sku))
  const toQueue = new Set(all.filter((row) => row.held_to_queue === true).map((row) => row.sku))
  return { key, group, why, order, bought, sunk, toQueue }
}

/* ------------------------------------------------------------------------ small parts */

/** The run picker — a filter over the worklist, never a gate in front of it (D86). */
function PickRuns({
  runs,
  picked,
  onToggle,
  onClear,
}: {
  runs: readonly RosterRun[]
  picked: ReadonlySet<string>
  onToggle: (run: string) => void
  onClear: () => void
}) {
  const order = [...runs].sort((a, b) => {
    const day = stampDay(b.created_at).localeCompare(stampDay(a.created_at))
    if (day !== 0) return day
    return (a.box ?? 0) - (b.box ?? 0) || a.run.localeCompare(b.run)
  })
  const open = runs.filter((row) => row.open).length
  return (
    <div className="pricing-runs" role="group" aria-label="Which cards to price">
      <p className="pricing-runs-count">
        {picked.size === 0 ? `Showing all ${open} with work left` : `${picked.size} picked`}
      </p>
      <div className="pricing-runs-list">
        {order.map((row) => {
          const made = runMade(row, order)
          const on = picked.has(row.run)
          return (
            <button
              key={row.run}
              type="button"
              className={`pricing-run${on ? ' pricing-run-on' : ''}${row.open ? ' pricing-run-open' : ''}`}
              aria-pressed={on}
              onClick={() => onToggle(row.run)}
            >
              <span className="pricing-run-check" aria-hidden="true">
                <Icon name="check" size={12} />
              </span>
              <span className="pricing-run-text">
                {/* The run's name, as Past Runs says it: its place and day, then its cards and time. */}
                <span className="pricing-run-name">
                  <span>
                    <RunPlaceName row={row} />
                  </span>
                  {made.day === '' ? null : <span className="pricing-run-day">{made.day}</span>}
                </span>
                <span className="pricing-run-meta">
                  {/* THE DIRECTORY IS DRAWN SMALL (D56). */}
                  <span className="pricing-run-id">{row.run}</span>{' '}
                  <span>{runCardsSaid(row)}</span>{' '}
                  {made.time === null ? null : <span>{made.time}</span>}{' '}
                  {isFreeReaderRun(row) ? <span>{FREE_READ}</span> : null}{' '}
                  <span>{row.counts?.skus ?? '?'} SKUs</span>
                </span>
              </span>
              {/* THREE STATES, NOT TWO (D156): a run that owes nothing and still holds unsent
                  copies is OPEN, and the chip says how many. */}
              <Pill tone={row.open ? 'warn' : 'ok'} className="pricing-run-owes">
                {runChip(row)}
              </Pill>
            </button>
          )
        })}
      </div>
      {picked.size === 0 ? null : (
        <Button size="sm" variant="ghost" icon="x" onClick={onClear}>
          Show everything unsent
        </Button>
      )}
    </div>
  )
}

/** A LIVE COUNT IS NEVER DRAWN WITHOUT ITS AGE (the owner, 2026-09-03), and the big figure is
 *  the estimate: the reading less what has sold here since (D115), through `forSale`. */
function LiveCount({ live, soldHere, age }: { live: number; soldHere: number | undefined; age: string | null }) {
  const forSaleNow = forSale(live, soldHere)
  const sold = soldSince(soldHere)
  return (
    <span
      className="pricing-live"
      data-none={forSaleNow === 0 ? 'true' : undefined}
      title={
        sold > 0
          ? `TCGplayer held ${live} when this was read${age === null ? '' : `, ${age}`}. ${sold} sold here since.`
          : `What TCGplayer held when this was read${age === null ? '' : `, ${age}`}.`
      }
    >
      {forSaleNow === 0 ? 'None' : forSaleNow} listed
    </span>
  )
}

/** THE COPIES ORDERS HAVE BOUGHT AND THAT ARE STILL COUNTED HERE (D273), with the way to those
 *  orders: pulling the card, recording it by hand or closing the line there is what clears them.
 *  The server counts them and nothing is written from this screen. One order is a link to it; more
 *  open a list over the rows, so no row moves.
 *
 *  A ROW LOADED AT ITS LIMIT KEEPS ITS HEADING AND ITS FIGURE UNTIL THE NEXT LOAD (D313), and the
 *  server may add its copies at once. So where orders hold fewer copies than at the load (`atLoad`,
 *  0 for any other row), the part says so and what to do, in the room the load drew. A pull lowers the
 *  count too: where as many cards have left the box (`gone`), the part says only that none is left to pull.
 *  Any other row's figures are read again in place, so once orders hold none of its copies the part says
 *  nothing and keeps the room of the words it drew (`drawn`). */
function BoughtPart({ name, bought, drawn, atLoad, gone, orders }: { name: string; bought: number; drawn: number; atLoad: number; gone: number; orders: readonly OwingOrder[] }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  const one = orders.length === 1 ? orders[0] : undefined
  const way =
    one !== undefined ? (
      <WayLink href={sheetHref('order', { orderKey: one.key })} label={`Open the Order for ${name}`}>
        Open the Order
      </WayLink>
    ) : orders.length === 0 ? (
      <WayLink href="#/orders" label={`Open Orders for ${name}`}>
        Open Orders
      </WayLink>
    ) : (
      <>
        <WayPress anchor={anchor} expanded={open} label={`Show ${orders.length} Orders for ${name}`} onPress={() => setOpen((on) => !on)}>
          Show {orders.length} Orders
        </WayPress>
        <Popover open={open} onClose={close} anchor={anchor} label={`Orders for ${name}`} className="pricing-orderspop">
          {/* The send card's list of orders (`.send-orders`): names wrap and the copies stand in one column. */}
          <div className="send-orders">
            <ul className="send-names">
              {orders.map((order) => (
                <li key={order.key}>
                  <span className="send-name">
                    <span data-typed>{order.buyer || `Order ${order.key.slice(order.key.indexOf(':') + 1)}`}</span>
                  </span>
                  <span className="send-figure">{order.copies === 1 ? '1 copy' : `${order.copies} copies`}</span>
                  <ButtonLink href={sheetHref('order', { orderKey: order.key })}>Open Order</ButtonLink>
                </li>
              ))}
            </ul>
          </div>
        </Popover>
      </>
    )
  if (bought > 0 && bought >= atLoad) {
    return (
      <WayFact className="pricing-bought">
        <span>{bought} bought, not pulled yet</span>
        {way}
      </WayFact>
    )
  }
  return (
    <WayFact className="pricing-bought">
      {/* Unseen, and drawn by CSS: the load's words hold the room. */}
      <span className="pricing-bought-was" aria-hidden="true" data-words={`${atLoad || drawn} bought, not pulled yet`} />
      <span className="pricing-bought-was bn-way" aria-hidden="true" data-words="Open the Order" />
      {atLoad === 0 ? null : (
        <span className="pricing-bought-said">
          {bought === 0 ? (
            <>
              <span>{gone >= atLoad ? 'None left to pull.' : 'No longer bought.'}</span>
              <span>Press Reload.</span>
            </>
          ) : (
            <>
              <span>{bought} bought. Press Reload.</span>
              {way}
            </>
          )}
        </span>
      )}
    </WayFact>
  )
}

/* THE ROW THUMBNAILS ARE CROPPED TO THE CARD (D125): one card per call, only what an observer
   has brought near the viewport, answered once per session. The window (36x48, 40x48 on a touch
   screen) is almost as tall as the card. 0.48 starts the narrow window at the card's top edge and
   the touch window about 3px under it, and both cut a little off the bottom. */
const THUMB_FOCUS = 0.48

function PricingThumb({
  at,
  name,
  onOpen,
  imageUrl,
}: {
  at: PricingSku['positions'][number] | null
  name: string
  /** Opens the owner's photograph. Null where there is none of ours (a live listing, or
   *  a row with no copy): the thumbnail is then a picture only, with no press. */
  onOpen: (() => void) | null
  /** The stock photo (`D301`), the MAIN view here per the owner's own ask — "if
   *  it'd be easy to live pull all the photos without much lag I'd be happy to have the
   *  stock photos show as the main view". `null` on a join miss, and a load failure falls
   *  back to the owner's own photograph below exactly as if `imageUrl` had been `null` —
   *  never a broken-image icon. */
  imageUrl: string | null
}) {
  const host = useRef<HTMLButtonElement | null>(null)
  const crop = useCardCropWhenSeen(at, host)
  const [stockFailed, setStockFailed] = useState(false)
  const showStock = imageUrl !== null && !stockFailed
  const picture = (
    <>
      {showStock ? (
        <img
          className="bn-crop pricing-stock-img"
          src={imageUrl}
          alt=""
          loading="lazy"
          onError={() => setStockFailed(true)}
        />
      ) : at === null || photoUrl(at.box, at.index, at) === null ? (
        <Icon name="image" size={14} />
      ) : (
        <img
          className="bn-crop"
          /* BY NAME (D172): `_relabel_positions` decorates each position with the card's cid at read
             time. The frozen run file is untouched; the slot route remains where none is found. */
          src={photoUrl(at.box, at.index, at, null, 480) ?? undefined}
          alt=""
          loading="lazy"
          /* `data-cropped` BELONGS ON THE IMG, NOT THE BUTTON (the owner's review, 2026-09-26):
             `kit.css`'s `img.bn-crop[data-cropped='true']` rule reads the attribute off the
             element it draws on. Set on the button instead, the selector never matched, the
             image kept the base rule's `inset: 0`, and `cropStyle`'s own translate then shoved
             a same-sized box up past the tile's edge — a sliver of the card in the corner over
             empty grey, on every row. `Home.tsx`'s hero already sets it on its own `<img>`; this
             was the one place `.bn-crop` disagreed with its own contract. */
          data-cropped={crop === null ? undefined : 'true'}
          style={cropStyle(crop, THUMB_FOCUS)}
          onError={(event) => {
            event.currentTarget.style.visibility = 'hidden'
          }}
        />
      )}
    </>
  )
  if (onOpen === null) {
    return (
      <span ref={host as unknown as RefObject<HTMLSpanElement>} className="pricing-thumb" aria-hidden="true">
        {picture}
      </span>
    )
  }
  return (
    <button ref={host} type="button" className="pricing-thumb" aria-label={`Photograph of ${name}`} onClick={onOpen}>
      {picture}
    </button>
  )
}

/** What a press on the mark-down's bar failed at: which press it was (its Try Again repeats it) and, once it ran, which step. */
type FailedPress = Failure & { readonly press: 'sending' | 'writing'; readonly step?: 'write' | 'send' }

/** A read's last failed press. A file that was not written keeps the server's last line and the prices (`pairKey`) its press carried. */
type PressTrouble = FailedPress | { readonly unwritten: string; readonly of: ReadonlySet<string> }

const pairKey = (pair: { readonly sku: string; readonly price: string }): string => `${pair.sku} ${pair.price}`

/** What a file written from these prices holds. */
const fileKey = (kind: string, pairs: readonly { readonly sku: string; readonly price: string }[]): string =>
  [kind, ...pairs.map(pairKey)].join('\n')

/** The map with no entry for this read. */
function without<T>(all: ReadonlyMap<string, T>, read: string): ReadonlyMap<string, T> {
  if (!all.has(read)) return all
  const next = new Map(all)
  next.delete(read)
  return next
}

/** A send that may have reached TCGplayer: it holds Send until a live check has answered and the status read after it settles
 *  this mark-down. `checks` is how many checks had answered when it failed, `checkFailure` the failed check that stood then.
 *  A press the server refused as `send_held` holds too, for the earlier send: `carried` is false, since its own prices cannot
 *  have gone. So does a press that got no answer over a send of this read that nobody confirmed (`unconfirmed`), which the
 *  server can only have refused. */
type SendHold = { readonly stamp: string; readonly carried: boolean; readonly failure: Failure; readonly checks: number; readonly checkFailure: LiveCheckState['failure']; readonly rows: readonly PriceRow[] }

/** What became of a held send, or null while it holds. */
function holdOutcome(hold: SendHold, sends: LiveCheckState): 'live' | 'not_live' | null {
  if (sends.checks <= hold.checks || sends.read <= sends.checkedAfter || sends.unread !== null) return null
  return markdownOutcome(sends.status, hold.stamp)
}

/** One sentence for a mark-down press that did not land. A failed file sent nothing. A send that may have reached TCGplayer
 *  never comes here (`SendHold`). */
function shipTroubleTitle(code: string, step?: 'write' | 'send'): string {
  switch (code) {
    case UNCONFIRMED_SAVE_CODE:
      return unconfirmedLine(unconfirmedPriceSaveAtSend())
    case 'send_unknown':
      return 'TCGplayer did not confirm these prices. Do not send them again. Banchi checks after the wait.'
    case 'send_in_progress':
      return 'A send to TCGplayer is already running, so nothing was sent again.'
    case 'send_held':
      return 'These prices wait on a send TCGplayer has not confirmed, so nothing was sent.'
    case 'already_published':
      /* THE READ WAS SENT, NOT EVERY PRICE ON SCREEN: one typed since is not live. */
      return 'This read was already sent, so nothing was sent now. Read what is live again to send a new price.'
    case 'price_change_held':
      /* The Send card's line points at its Refresh press, which this bar does not draw. */
      return 'Some of these cards wait on a price change TCGplayer has not confirmed, so nothing was sent.'
    case 'send_rolled_back':
      return refusalTitle(code)
    default:
      return step === 'write' ? 'Nothing was sent. Banchi did not confirm the file.' : 'Nothing was sent. The prices at TCGplayer did not change.'
  }
}

/** A held send whose upload may still wait at TCGplayer. */
const HELD_STAGED = 'TCGplayer did not confirm these prices. Do not send them again, or publish the Staged upload.'
const UNRECORDED_STAGED = 'Banchi could not record these prices. Do not send them again, or publish the Staged upload.'

/** Why the live read has nothing new. `said` is the command's own output, for behind "What the server said". */
type LiveFailure = Failure & { readonly said?: string }
/** The refusals whose message is a sentence about this read, drawn as its title. */
const LIVE_OWN_WORDS: ReadonlySet<string> = new Set(['export_unreadable', 'reprice_refused'])

/** Why a read of what is live failed. A sentence the app wrote itself, or a refusal written for this read, is said
 *  as it is. Any other server failure is told by its code, never its sentence. */
function readFailedTitle({ code, message }: Failure): string {
  if ((LIVE_READ_CODES.has(code) && message !== '') || LIVE_OWN_WORDS.has(code)) return message
  switch (code) {
    case 'not_live_export':
      return 'That file is not a TCGplayer live export.'
    case 'nothing_live':
      return 'That read found no live listing.'
    case 'file_unreadable':
      return 'That file could not be read.'
    default:
      return 'Could not read what is live.'
  }
}

/** What goes under "What the server said" for a failed read. Nothing for a failure the app found itself: the title
 *  says the whole of it. */
const readSaid = ({ code, message, said }: LiveFailure): { code?: string; detail?: string } =>
  LIVE_READ_CODES.has(code) ? {} : { code, detail: LIVE_OWN_WORDS.has(code) ? said : message }

/** The batches the worklist left out, each named by its box, with its reason behind the disclosure. */
function SkippedNotice({ skipped, runs }: { readonly skipped: NonNullable<PricingWorklist['skipped']>; readonly runs: readonly RunSummary[] }) {
  const named = skipped.map((entry) => {
    const run = runs.find((one) => one.run === entry.run)
    const label = run?.box === undefined || run.box === null ? (run?.box_name ?? null) : boxTitle(run.box_name, run.box)
    return { ...entry, label }
  })
  const one = named.length === 1 ? named[0] : undefined
  const title =
    one !== undefined
      ? `${one.label ?? '1 batch'} could not be read, and is left out of this list.`
      : `${named.length} batches could not be read, and are left out of this list.`
  return (
    <Notice
      tone="warn"
      compact
      title={title}
      detail={named.map((entry) => (
        <div key={entry.run}>
          {entry.label === null || one !== undefined ? entry.message : `${entry.label}: ${entry.message}`}
        </div>
      ))}
    />
  )
}

/** What the rule says, in words, for the one line above the list (D277, Q5). */
function ruleWords(doc: DecisionsDocument): string {
  const preset = PRESETS.find((p) => p.rule === doc.rule && p.basis === doc.basis)
  if (preset !== undefined) return preset.says
  const custom = parseCustomRule(doc.rule, doc.basis)
  if (custom !== null) return customSays(custom)
  return 'New cards list at the rule your pricing file names'
}

/** The mark-down settings the newest read was taken with, in words. */
function markdownWords(asked: Record<string, unknown> | undefined): string {
  const days = Number(asked?.['days'] ?? 7)
  const percent = markdownPercent(asked)
  const basis = asked?.['basis']
  const off = asked?.['rule'] === 'match' ? 'priced at' : percent === null ? 'priced from' : `${percent}% under`
  const from = basis === 'market' ? 'market' : basis === 'low' ? 'the lowest listing' : 'your asking price'
  return `Not sold in ${Number.isFinite(days) ? days : 7} days, ${off} ${from}`
}

/** The percent under the price a read was taken at, from its `rule` (`undercut:N`). A read with no rule holds it in
 *  `percent`, or takes the command's default of 10. A match takes none off, so 10 is what its settings offer.
 *  Null is a rule that holds no percent under: none is guessed, so no price moves on one.
 *  Not `parseCustomRule`: that also takes `markup` and stops at two places, and a read takes any number of places. */
function markdownPercent(asked: Record<string, unknown> | undefined): string | null {
  const rule = asked?.['rule']
  if (typeof rule === 'string' && rule !== '' && rule !== 'match') return /^undercut:(\d+(?:\.\d+)?)$/.exec(rule)?.[1] ?? null
  return String(asked?.['percent'] ?? '') || '10'
}

/** The read's dollar cap as a number, or null where it has none (the owner's ruling, 2026-09-26).
 *  A `match` read takes nothing off, so it has no cap to say. */
function markdownCap(asked: Record<string, unknown> | undefined): number | null {
  if (asked?.['rule'] === 'match') return null
  const cap = moneyField(typeof asked?.['cap'] === 'string' ? asked['cap'] : null)
  return cap === null ? null : Number(cap)
}

/* ============================================================================== the screen */

export function Pricing() {
  /* The batch list names the batch where the run's own page has not answered. */
  const runsRead = useRead(getRuns)
  const runs = useMemo<readonly RunSummary[]>(() => runsRead.data ?? [], [runsRead.data])
  /** Which runs the worklist is over; EMPTY means "whatever still has work in it" (D86, D156). */
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(runsInHash()))
  const [work, setWork] = useState<PricingWorklist | null>(null)
  /** WHICH LOAD THE ROWS ARE FROM. Only `load` moves it, never a write's re-read, so what is taken once per load keys on it. */
  const [landed, setLanded] = useState(0)
  /** SKU -> presets and `rule_price` read again since `work` was loaded (`rereadTicks`): the server's figures at the floor and rule in force. */
  const [repriced, setRepriced] = useState<ReadonlyMap<string, Pick<PricingSku, 'presets' | 'rule_price'>> | null>(null)
  /** WHETHER THE DRAWN FIGURES ARE AT THE SAVED RULE AND FLOOR: `reading` from a save that moves one until the rows are
   *  read again, `unread` when that read failed. The send is off while it is not `read`. */
  const [pricesRead, setPricesRead] = useState<PricesRead>('read')
  /** The listings that add no copy, as the last re-read gave them, to count what a reload adds (`rereadTicks`). */
  const [afterReload, setAfterReload] = useState<readonly LiveListing[]>([])
  /** Price changes a press or its receipt named as having no file to ride in, under the batches picked at that press:
   *  whether a card has a file depends on them. The key is the pick and not the loaded list, which a send shortens. */
  const [noFile, setNoFile] = useState(NO_FILE)
  const noteNoFile = useCallback(
    (found: readonly NoFileCard[]) => {
      if (found.length === 0) return
      const batches = batchesKey([...picked])
      setNoFile((was) => ({ batches, skus: new Map([...(was.batches === batches ? was.skus : []), ...found.map((card) => [card.sku, card.why] as const)]) }))
    },
    [picked],
  )
  /** The saves that move a rule or a floor, sent and answered. A read is current only when it began after the last answered. */
  const figureSaves = useRef({ sent: 0, answered: 0 })
  /** THE MARKDOWN STAMP ON THE HASH, and the table it names (D103). Null is the one list, which reads no
   *  mark-down table: every live row draws from the worklist itself. */
  const [hashStamp, setStamp] = useState<string | null>(() => markdownInHash())
  const [sheet, setSheet] = useState<MarkdownTable | null>(null)
  /** The read `sheet` answers: the stamp the load asked for, null on the one list. */
  const [sheetFor, setSheetFor] = useState<string | null>(null)
  /** THE STAMP THAT HOLDS ROWS. A link to a read with nothing in it lands on the one list, the same as no
   *  link at all, rather than on an empty lens. */
  const stamp = hashStamp !== null && (sheet?.skus?.length ?? 0) > 0 ? hashStamp : null
  /** A read opened by its stamp: the lens over live listings, with its own bar and its own rows. */
  const readView = stamp !== null
  /** Bumped when the hash comes back to the screen, so the one list reads again (the sidebar press). */
  const [visit, setVisit] = useState(0)
  const [push, setPush] = useState<'idle' | 'sending' | 'writing'>('idle')
  /* THE READ A PRESS WAS MADE ON. It may wait for a save, and a wait that ends on another read sends nothing there.
     Cleared when the press starts its work: an effect still pending from an earlier render, run after the work is
     over, would otherwise start the same press again. */
  const pushedOn = useRef<string | null>(null)
  /* BY READ: what the file a press wrote holds (`fileKey`). Its answer may land over another read, which does not offer it. */
  const [filesWritten, setFilesWritten] = useState<ReadonlyMap<string, string>>(new Map())
  /* WHETHER THE FILE'S LINK WAS ON SCREEN WHEN THE PRESS BEGAN (round 9, R9-1): nothing appears
     or vanishes beside the press while it runs (D313). */
  const [linkHeld, setLinkHeld] = useState(false)
  const [loading, setLoading] = useState(false)
  /** Why a load failed: the batches or the worklist. A price save never clears what it did not read again. */
  const [failure, setFailure] = useState<Failure | null>(null)
  /** Why the last price save failed, and the toast that says it beside the row being typed in. */
  const [saveFailure, setSaveFailure] = useState<Failure | null>(null)
  const saveToast = useRef<number | null>(null)
  const dismissSaveToast = useCallback(() => {
    if (saveToast.current !== null) dismissToast(saveToast.current)
    saveToast.current = null
  }, [])
  /** SKUs whose kept tick was cleared since the last load. The server dropped it, but the load-time read still
   *  says `ticked`, so such a row draws its group's start until a new press (`pressTick`) replaces it. */
  const [listedDropped, setListedDropped] = useState<ReadonlySet<string>>(new Set())
  /** The prices typed on listed cards this visit, which outlive the screen (`app/src/PricingTypedStore.ts`). */
  const typedMarks = useTypedPrices()
  /** The rows typed over a saved price this visit, so typing a price never flips a Send box (D313). */
  const [typedOverSaved, setTypedOverSaved] = useState<ReadonlySet<string>>(() => new Set())
  /* THE PRICES THE OWNER TYPED ON THIS WORKLIST, THIS VISIT (round 6). Only these may ride a send
     as a price change. Remembered nowhere, and spent by a send. */
  const [typedHere, setTypedHere] = useState<ReadonlySet<string>>(() => new Set())
  /** The pricing corpus — one document for the store, and the authority (D86). */
  const [book, setBook] = useState<PricingCorpus | null>(null)
  const bookNow = useRef(book)
  bookNow.current = book
  /* A NUMBER ON A CARD'S ROW, THIS PRESS ONLY (D7, amended 2026-09-11): the copies that go in
     this file, as typed. Blank is blank and not zero. Spent by the write (`spendAsked`). */
  const [sendQty, setSendQty] = useState<Record<string, string>>({})
  const askedByHand = useCallback(
    (sku: string): number | undefined => {
      const text = sendQty[sku]
      if (text === undefined || text === '') return undefined
      const asked = Number.parseInt(text, 10)
      return Number.isFinite(asked) ? asked : undefined
    },
    [sendQty],
  )
  const setAsked = useCallback((sku: string, text: string) => {
    setSendQty((held) => {
      const now = { ...held }
      if (text === '') delete now[sku]
      else now[sku] = text
      return now
    })
  }, [])
  const latestRows = useRef<readonly PricingSku[]>([])
  /* A SEND OR A DOWNLOAD SPENDS THE NUMBERS IT CARRIED, as they stood at the press (`quantitiesAsked`), whatever the
     screen shows when its answer lands. A number typed since stays, and so does one on a card that the answer left out.
     On a card with live copies only a press that took its price spends a 0: cleared by any other, the next one would
     move those copies. */
  const spendAsked = useCallback((asked: AskedByHand, leftOut: readonly string[], priced: readonly string[]) => {
    const spent = ([sku, text]: [string, string]) =>
      asked.typed[sku] === text && !leftOut.includes(sku) && (!asked.holdsLive.includes(sku) || priced.includes(sku))
    setSendQty((held) => Object.fromEntries(Object.entries(held).filter((box) => !spent(box))))
  }, [])

  const toggleRun = useCallback((name: string) => {
    setPicked((held) => {
      const now = new Set(held)
      if (now.has(name)) now.delete(name)
      else now.add(name)
      return now
    })
  }, [])
  const clearPicked = useCallback(() => setPicked(new Set()), [])
  const [saving, setSaving] = useState(false)
  const [undo, setUndo] = useState<Undo[]>([])
  const nextUndoId = useRef(1)
  const toastOfField = useRef(new Map<string, number>())
  /* Each undo entry's toast, by the entry's id: an entry taken back takes its words with it. */
  const toastOfUndo = useRef(new Map<number, number>())
  const [holdFor, setHoldFor] = useState<string | null>(null)
  const holdAnchor = useRef<HTMLElement | null>(null)
  const holdButtons = useRef(new Map<string, HTMLButtonElement>())
  const [photoFor, setPhotoFor] = useState<{ sku: string; at: number } | null>(null)

  /* THE STRIPS AND SALES FIGURES THE DAILY JOB SAVED, read from a local file at first paint. It
     fires no request at the market host, so a visit still costs the mirror nothing (D278). THE
     READ RETRIES: one failed or slow read (a server restart, a busy slot) used to leave every
     strip empty for the whole visit, with only the Trends press to fill them. A second failure
     is said in words, and "Refresh now" reads it again once it ends. */
  const [saved, setSaved] = useState<SavedTrendsPayload | null>(null)
  const [savedFailed, setSavedFailed] = useState(false)
  const [refreshed, setRefreshed] = useState(0)
  const savedAlive = useRef(true)
  const savedTimer = useRef<number | undefined>(undefined)
  const readSaved = useCallback((attempt = 0) => {
    window.clearTimeout(savedTimer.current)
    getSavedTrends()
      .then((payload) => {
        if (!savedAlive.current) return
        setSaved(payload)
        setSavedFailed(false)
      })
      .catch(() => {
        if (!savedAlive.current) return
        if (attempt < SAVED_RETRIES) savedTimer.current = window.setTimeout(() => readSaved(attempt + 1), SAVED_RETRY_MS)
        else setSavedFailed(true)
      })
  }, [])
  useEffect(() => {
    savedAlive.current = true
    readSaved()
    return () => {
      savedAlive.current = false
      window.clearTimeout(savedTimer.current)
    }
  }, [readSaved])
  const [note, setNote] = useState<{ sku: string; text: string } | null>(null)
  /** Holding: the held rows alone (UX-212). */
  const [filterHeld, setFilterHeld] = useState(false)
  /** WHICH LIVE LISTINGS ARE ON SCREEN (D103): a filter the owner applies, never a gate. */
  const [lens, setLens] = useState<'all' | 'offered' | 'refused'>('all')
  /** SINGLES OR SEALED, IN THE URL (D285; the owner's ruling, 2026-09-26). '' shows both. */
  const [kindParam, setKindParam] = useViewParam('kind')
  const kind: LiveKind = kindParam === 'singles' || kindParam === 'sealed' ? kindParam : ''

  const [customDraft, setCustomDraft] = useState<CustomRule>({ kind: 'undercut', pct: '', basis: 'market' })
  const [pressedCustom, setPressedCustom] = useState(false)
  const [customBad, setCustomBad] = useState<string | null>(null)
  const customSeed = useRef<string | null>(null)
  const [runsOpen, setRunsOpen] = useState(false)
  const runsAnchor = useRef<HTMLButtonElement | null>(null)
  const [ruleOpen, setRuleOpen] = useState(false)

  const [detail, setDetail] = useState<RunDetail | null>(null)
  /* A BATCH THAT COULD NOT BE READ. Only `load` clears and sets it. */
  const [shipTrouble, setShipTrouble] = useState<Failure | null>(null)
  /* BY READ: a send held or sent on one read is still so after a send on another, and so is a press that failed. `sentOuts`
     holds how many prices a send of this visit took live, or null where only the status said it went. */
  const [holds, setHolds] = useState<ReadonlyMap<string, SendHold>>(new Map())
  const [sentOuts, setSentOuts] = useState<ReadonlyMap<string, number | null>>(new Map())
  const [pressTroubles, setPressTroubles] = useState<ReadonlyMap<string, PressTrouble>>(new Map())
  /* One press at a time: a re-read that lands while a press runs must not start it again. */
  const pressing = useRef(false)
  /* The send status, followed and never asked for here: a press of this bar asks. */
  const sends = useSendState()
  const troubleId = useId()
  /* THE ONE TOAST THAT SAYS SEND STAYS OFF. A refusal toast never expires, so the hold takes it with it. */
  const staysOffToast = useRef<number | null>(null)
  const dismissStaysOff = useCallback(() => {
    if (staysOffToast.current !== null) dismissToast(staysOffToast.current)
    staysOffToast.current = null
  }, [])

  const inputs = useRef(new Map<string, HTMLInputElement>())
  const loadWalk = useRef(0)
  /** Whether a load is out. Its worklist may have been read before a write that has since answered (`writeTicks`). */
  const loadOut = useRef(false)
  /** The digest of the kept ticks this screen last laid on its rows, which a tick press names (`writeTicks`). */
  const ticksSeen = useRef<string | undefined>(undefined)
  /** The digest of `inventory/prices.json` as this screen last saw it (D86's stale-write guard). */
  const revision = useRef<string>('')
  /* EVERY BOOK THE FILE MAY HOLD BECAUSE ITS SAVE GOT NO ANSWER, with the digest that save named. A later refusal does
     not take one back, so a read that shows it shows this screen's own change. */
  const unanswered = useRef<{ book: PricingCorpus; against: string }[]>([])
  const takeRevision = useCallback((next: string) => {
    revision.current = next
    /* A SAVE CAN STILL LAND ONLY WHILE THE FILE HAS THE DIGEST IT NAMED. Past a read of another digest, or an answered
       write of this screen's own, it can land no more. */
    unanswered.current = unanswered.current.filter((one) => one.against === next)
  }, [])
  const savedBook = useRef<PricingCorpus | null>(null)
  const inFlight = useRef(false)
  const failedBook = useRef<PricingCorpus | null>(null)
  /* THE SAVE THAT FAILED GOT NO ANSWER, so it may have committed: the Send line says so rather than "could not be saved". */
  const failedUnconfirmed = useRef(false)
  /* THE SAVE THAT FAILED WAS REFUSED BECAUSE THE FILE HAD MOVED, so the next read of the file is its answer. */
  const failedMoved = useRef(false)
  /* The book the save in flight carries, and how many saves have answered. */
  const sendingBook = useRef<PricingCorpus | null>(null)
  const savesAnswered = useRef(0)
  /* THE BOXES BEING EDITED, by SKU: false after an erasure alone, true once a figure is put in. The first typed
     character still replaces the prefill after an erasure. */
  const touched = useRef(new Map<string, boolean>())
  /* The owed take-offs' re-read, set where they are read below. */
  const reloadOwed = useRef<() => void>(() => {})
  const phone = usePhone()

  const hashRuns = useRef(runsInHash().join('\n'))
  /** Set once the owner has come back to this screen by its link: the one list then reads the newest read again. */
  const visited = useRef(false)
  useEffect(() => {
    const fromHash = () => {
      if (!window.location.hash.startsWith('#/pricing')) return
      const named = runsInHash()
      if (named.length > 0) setPicked(new Set(named))
      setStamp(markdownInHash())
      /* THE RUNS ON THE HASH CHANGED, so the one list reads again. A search or a sort rewrites the
         hash too and must not. */
      if (named.join('\n') !== hashRuns.current) {
        hashRuns.current = named.join('\n')
        visited.current = true
        setVisit((count) => count + 1)
      }
    }
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [])

  /* THE LINK OPENS WHAT ITS LABEL COUNTED (UX-078): no run is picked for the visitor. The old
     demo auto-pick existed because the drawer and the trends were per-run; the product view reads
     by SKU and the trends ask each row's own run, so the whole worklist works. */
  /* THE LIST OF READS: a read opened by its stamp asks for it here; the one list takes it with its
     own load, so the newest read arrives with the worklist. */
  const [markdowns, setMarkdowns] = useState<readonly MarkdownSummary[] | null>(null)
  /* A LIST THAT CANNOT BE HAD IS NOT "NOTHING WAS READ": the read line says which. */
  const [listFailed, setListFailed] = useState(false)
  const refreshList = useCallback(
    () =>
      getMarkdowns()
        .then((answer) => {
          setMarkdowns(answer.markdowns)
          setListFailed(false)
        })
        .catch(() => setListFailed(true)),
    [],
  )
  useEffect(() => {
    if (!readView) return
    void refreshList()
    /* THE SEND STATUS SAYS WHETHER THIS READ IS HELD, AND HOLDS THE CHECK'S RESULT. */
    void refreshLive()
  }, [readView, stamp, refreshList])

  /** A FRESH READ OF THE PRICE FILE BECOMES THE BOOK, with what is not saved laid back over it (`withUnsaved`). `how`
   *  is `drop` on a press that says it drops what is not saved, `own` after this screen's own Restore or Undo, and
   *  `shared` where another writer may have changed the file. A save that failed stays said while its change is still
   *  unsaved. A save refused because the file had moved is answered by this read, so what is left is saved. */
  const takeRead = useCallback(
    (held: { corpus: PricingCorpus; revision: string }, how: 'drop' | 'own' | 'shared') => {
      const saved = savedBook.current
      const mine = how === 'drop' || bookNow.current === saved ? null : bookNow.current
      const written = [sendingBook.current, ...unanswered.current.map((one) => one.book)].filter((one) => one !== null)
      const carried = mine === null || saved === null ? null : withUnsaved(held.corpus, saved, mine, how === 'own' ? null : written)
      const next = carried?.book ?? held.corpus
      const stillFailed = carried !== null && carried.book !== null && failedBook.current === mine && !failedMoved.current
      bookNow.current = next
      setBook(next)
      takeRevision(held.revision)
      savedBook.current = held.corpus
      failedBook.current = stillFailed ? next : null
      for (const id of readAgainToasts) if (!stillFailed || id !== saveToast.current) dismissToast(id)
      readAgainToasts.clear()
      if (!stillFailed) {
        setSaveFailure(null)
        dismissSaveToast()
      }
      return { book: next, mine, lost: carried?.lost ?? [], lostRule: carried?.lostRule ?? false }
    },
    [takeRevision, dismissSaveToast],
  )

  /** Fetch the worklist and the corpus together (D103). A read opened by its stamp is fetched beside the
   *  worklist, so a link to a read with nothing in it can land on the one list. A read that cannot be had
   *  leaves the one list drawn without it.
   *  WHAT HE TYPED AND IS NOT SAVED STAYS (`takeRead`). Only a press that says it drops it (`dropUnsaved`) reads over it. */
  const load = useCallback(async (wanted: ReadonlySet<string>, markdown: string | null, dropUnsaved = false) => {
    loadWalk.current += 1
    const mine = loadWalk.current
    loadOut.current = true
    setLoading(true)
    const answeredSaves = figureSaves.current.answered
    const savesBefore = savesAnswered.current
    try {
      const [worked, readTable, corpusRead] = await Promise.all([
        markdown === null ? getPricingWorklist([...wanted].sort()) : getPricingWorklist([...wanted].sort()).catch(() => null),
        markdown === null ? Promise.resolve(null) : getMarkdownTable(markdown),
        getPricingCorpus(),
      ])
      /* THE NEWEST READ IS ASKED FOR ONLY WHEN THE WORKLIST HAS NOTHING TO DRAW (no new copy and no live
         listing, as from a server that sends none) or a visit came back to the screen by its link. It lends the
         rows nothing: a live row draws from the worklist. */
      const wantsRead =
        markdown === null &&
        worked !== null &&
        runsInHash().length === 0 &&
        ((worked.runs.length === 0 && (worked.live?.length ?? 0) === 0) || visited.current)
      const reads = wantsRead
        ? await getMarkdowns().catch(() => {
            setListFailed(true)
            return null
          })
        : null
      const newestRead = reads?.markdowns[0]
      const newestTable = newestRead === undefined ? null : await getMarkdownTable(newestRead.stamp).catch(() => null)
      /* A SAVE THAT ANSWERED WHILE THIS READ WAS OUT may not be in it, so the price file is read once more. */
      let held = corpusRead
      for (let seen = savesBefore; seen !== savesAnswered.current; ) {
        seen = savesAnswered.current
        held = await getPricingCorpus()
      }
      if (mine !== loadWalk.current) return
      const answer = worked
      const table = markdown === null ? newestTable : readTable
      if (reads !== null) setMarkdowns(reads.markdowns)
      loadOut.current = false
      ticksSeen.current = answer?.ticks_revision
      setWork(answer)
      setLanded(mine)
      setRepriced(null)
      setAfterReload([])
      if (answeredSaves === figureSaves.current.sent) setPricesRead('read')
      setSheet(table)
      setSheetFor(markdown)
      const taken = takeRead(held, dropUnsaved ? 'drop' : 'shared')
      setClearable(held.clearable ?? null)
      setKept(keptOf(held))
      setFailure(null)
      if (taken.lost.length > 0) {
        /* The card goes at what the other writer saved, so this visit's marks of a typed price leave it. */
        const gone = new Set(taken.lost)
        const stays = (held: ReadonlySet<string>) => new Set([...held].filter((sku) => !gone.has(sku)))
        setTypedHere(stays)
        setTypedOverSaved(stays)
        dropTyped(taken.lost)
      }
      /* A CARD THAT LEFT THE LIST TAKES ITS TYPED PRICE WITH IT. A read with no live list, or one that could not read
         the price settings, says nothing about what left. */
      if (answer !== null && answer.live !== undefined && answer.error === undefined) {
        settleTyped(answer.live, new Set(answer.skus.map((row) => row.sku)))
      }
      if (taken.mine !== null) {
        const named = [...(answer?.live ?? []), ...(table?.skus ?? []), ...(answer?.skus ?? [])]
        sayLost(taken.lost, taken.lostRule, taken.mine, held.corpus, new Map(named.map((one) => [one.sku, one.name])))
      }
      setListedDropped(new Set())
      setUndo([])
      setShipTrouble(null)
      if (answer !== null && answer.runs.length === 1) {
        try {
          const one = await getRun(answer.runs[0]?.run as string)
          if (mine !== loadWalk.current) return
          setDetail(one)
        } catch (err) {
          if (mine !== loadWalk.current) return
          setDetail(null)
          setShipTrouble(describeFailure(err))
        }
      } else {
        setDetail(null)
      }
    } catch (err) {
      if (mine !== loadWalk.current) return
      /* A READ THAT FAILED TAKES NO ROW AWAY FROM UNDER A PRICE THAT IS NOT SAVED. */
      if (!dropUnsaved && bookNow.current !== savedBook.current) {
        setFailure(describeFailure(err))
        return
      }
      setWork(null)
      setSheet(null)
      setBook(null)
      setClearable(null)
      setFailure(describeFailure(err))
    } finally {
      if (mine === loadWalk.current) {
        loadOut.current = false
        setLoading(false)
      }
    }
  }, [takeRead])

  const reload = useCallback((): Promise<void> => load(picked, hashStamp), [load, picked, hashStamp])
  /* For an answer that lands late: it reads again what is on screen then, not what was on screen at its press. */
  const reloadLatest = useRef(reload)
  useEffect(() => {
    reloadLatest.current = reload
  }, [reload])
  /* The typed set that already started its read, or whose send was refused: it starts no other. */
  const readFor = useRef<ReadonlySet<string> | null>(null)
  /* The digest of the typed prices this screen holds, as a press carries it. */
  const readRevision = useCallback(() => revision.current, [])
  /* THE PERSON'S OWN RELOAD drops this read's failed press, its file's link and what is not saved. No other load does. */
  const pressReload = useCallback(() => {
    if (hashStamp !== null) {
      setPressTroubles((all) => without(all, hashStamp))
      setFilesWritten((all) => without(all, hashStamp))
      /* The list of reads says whether this one is held, and a read of it that failed left the old answer. */
      void refreshList()
    }
    /* His own read asks again whether each card has a file. */
    setNoFile(NO_FILE)
    void load(picked, hashStamp, true)
  }, [hashStamp, load, picked, refreshList])
  /* A READ OPENED AGAIN keeps no line about a press that was running or unconfirmed then. */
  useEffect(() => {
    if (hashStamp === null) return
    setPressTroubles((all) => {
      const trouble = all.get(hashStamp)
      return trouble !== undefined && !('unwritten' in trouble) && PASSING_TROUBLES.has(trouble.code) ? without(all, hashStamp) : all
    })
  }, [hashStamp])

  /* The load, and the read opened by its stamp: a stamp on the hash swaps the rows before its own load lands. */
  const loadKey = `${landed}:${stamp ?? ''}`
  const [arrival, setArrival] = useState<Arrival | null>(null)
  /** Each row's group as this load filed it. Undefined until this load's arrival is taken. */
  const groupAtLoad = arrival?.key === loadKey ? arrival.group : undefined
  /** Each row's reason heading as this load filed it. */
  const whyAtLoad = arrival?.key === loadKey ? arrival.why : undefined
  /** The rows this load drew with a held card yet to go to Review. */
  const toQueueAtLoad = arrival?.key === loadKey ? arrival.toQueue : undefined
  /** The copies orders had bought at this load, for each row that had any. */
  const boughtAtLoad = arrival?.key === loadKey ? arrival.bought : undefined
  /** `groupAtLoad` again, for the re-read below, which looks after its answer is in: by then a newer load may have filed the rows. */
  const groupAtLoadNow = useRef(groupAtLoad)
  groupAtLoadNow.current = groupAtLoad

  /** A WRITE'S RE-READ OF THE WORKLIST (`afterWrite`, D73): only what a write can have moved under the rows, each live listing's kept
   *  tick, each row's held copies (an Unhold or its Undo that failed may still have committed), each row's presets and `rule_price` and
   *  each live listing's suggestion (a floor or a rule saved here moves them), laid on the rows held, and how many cards wait in
   *  Review. So are the copies on hand, bought and free to send, which a stand-down or a pull moves, its Undo from a toast included.
   *  A row that loaded at its limit keeps adding none until the next load. It adds and drops no row (D313): each stays in the group,
   *  under the reason heading and in the order the load gave it (`Arrival`), and none gains or loses its reason line.
   *  So a listing the load filed at the rule stays as it was until the next load, and one whose
   *  suggestion is gone keeps its line with a sentence that says so. It leaves the answers, the undo stack and a
   *  failed save to `load`, which a Reload or a send runs whole. */
  const rereadTicks = useCallback(async (kind: WriteKind) => {
    /* A READ OPENED BY ITS STAMP HAS NO TICKS TO LAY, but a write that may have gone live still reads the worklist (`other`).
       An answered tick is not read for (`layTicks`). */
    if ((readView && kind !== 'other') || (kind !== 'hold' && kind !== 'other')) return
    const walk = loadWalk.current
    const answeredSaves = figureSaves.current.answered
    /* Only a read of all of it, begun after the last such save answered, says whether the figures are current. */
    const figuresCurrent = () => kind === 'other' && answeredSaves === figureSaves.current.sent && walk === loadWalk.current
    const fresh = await getPricingWorklist([...picked].sort()).catch((err: unknown) => {
      if (figuresCurrent()) setPricesRead((was) => (was === 'read' ? was : 'unread'))
      throw err
    })
    if (figuresCurrent()) setPricesRead('read')
    ticksSeen.current = fresh.ticks_revision
    /* THE FRESH FIGURES LIE OVER THE ROWS. Nothing is laid where no figure differs, or over a newer load. */
    const figuresOf = (one: Pick<PricingSku, 'presets' | 'rule_price'>) => JSON.stringify([one.presets, one.rule_price])
    const drawnNow = new Map(latestRows.current.map((one) => [one.sku, figuresOf(one)]))
    const figuresMoved = fresh.skus.some((one) => drawnNow.has(one.sku) && drawnNow.get(one.sku) !== figuresOf(one))
    if (figuresMoved && walk === loadWalk.current) setRepriced(new Map(fresh.skus.map((one) => [one.sku, one])))
    const readNow = new Map((fresh.live ?? []).map((one) => [one.sku, one]))
    /* A HOLD OR A TICK PRESS MOVES NO SUGGESTION, so its read lays no listing's figures. Nor do they lie over a newer load. */
    const figuresRead = kind === 'other' && walk === loadWalk.current
    const filed = groupAtLoadNow.current
    const laid = (one: LiveListing): LiveListing => {
      const now = readNow.get(one.sku)
      /* BY THE GROUP AT THE LOAD, not the one held now: a suggestion that one floor took away may come back with the next. */
      if (now === undefined || filed?.get(one.sku) === 'at_rule') return one
      /* The server's word is taken whole, so a send carries nothing for a listing it has no suggestion for. The line's words
         hold for any write that brings this read, a send that got no answer included. */
      const reason = now.group === 'at_rule' ? 'No price change is suggested now.' : now.reason
      const next: LiveListing = {
        ...one,
        ticked: now.ticked,
        ...(figuresRead ? { asking: now.asking, sent_price: now.sent_price, sent_read: now.sent_read, group: now.group, price: now.price, source: now.source, reason } : {}),
      }
      return (Object.keys(next) as (keyof LiveListing)[]).every((key) => next[key] === one[key]) ? one : next
    }
    const heldNow = new Map(fresh.skus.map((one) => [one.sku, one.listing?.held_copies]))
    const heldMoved = (one: MergedSku) => one.listing !== null && heldNow.has(one.sku) && heldNow.get(one.sku) !== one.listing.held_copies
    /* A SEND PUTS A CARD HELD FOR A DISPUTED READ IN REVIEW, even one that is refused: the row's next step changes. */
    const freshBy = new Map(fresh.skus.map((one) => [one.sku, one]))
    /* WHAT ORDERS MOVE. A tick press moves none of it, nor does it lie over a newer load, and a read opened by its
       stamp draws none of it. */
    const stockRead = figuresRead && !readView
    const stockOf = (one: PricingSku) => [one.on_hand, one.add_to_quantity, one.bought, one.bought_orders]
    const ordered = <Row extends PricingSku>(one: Row): Row => {
      const now = stockRead ? freshBy.get(one.sku) : undefined
      if (now === undefined) return one
      const next = { ...one, on_hand: now.on_hand, add_to_quantity: one.at_cap ? one.add_to_quantity : now.add_to_quantity, bought: now.bought, bought_orders: now.bought_orders }
      return JSON.stringify(stockOf(next)) === JSON.stringify(stockOf(one)) ? one : next
    }
    /* THE SEND CARD'S LINE OF SHIPPED ORDERS reads the sends' status, so it is read again with the rows. */
    if (latestRows.current.some((one) => ordered(one) !== one)) void refreshLive()
    const queuedNow = (one: MergedSku) => one.held_to_queue === true && freshBy.get(one.sku)?.held_to_queue === false
    /* HOW MANY CARDS WAIT IN REVIEW, by batch and over every batch: the send above moves both, and so may another tab before a send
       that is refused. */
    const waits = new Map(fresh.runs.map((one) => [one.run, one.in_review]))
    const waitsInAll = fresh.unreachable?.in_review
    const recounts = kind === 'other' && walk === loadWalk.current
    /* ROWS STAY WHERE THE LOAD FILED THEM (D313): a listing filed at the rule keeps no tick box, and one filed under Needs
       You stays unticked, whatever it is now suggested. So each listing is kept as this read gives it, to count what a
       reload adds. One whose card adds copies goes with those copies, so it is no price change of its own. */
    if (recounts) {
      const adds = new Set(fresh.skus.filter((one) => !one.at_cap).map((one) => one.sku))
      setAfterReload((fresh.live ?? []).filter((one) => !adds.has(one.sku)))
    }
    /* THE HELD WORKLIST STANDS WHEN NOTHING DIFFERS. A patched one re-takes neither the arrival nor the stored holds, which key
       on the load (`loadKey`), so no row moves (D313). */
    setWork((held) => {
      if (held === null) return held
      const live = held.live?.map(laid)
      const listings = live !== undefined && live.some((one, at) => one !== held.live?.[at])
      const byBatch = recounts && held.runs.some((one) => waits.has(one.run) && waits.get(one.run) !== one.in_review)
      const ofLoaded = recounts && fresh.in_review !== held.in_review
      const inAll = recounts && held.unreachable !== undefined && waitsInAll !== undefined && waitsInAll !== held.unreachable.in_review
      const relaid = (one: MergedSku): MergedSku => {
        const counted = heldMoved(one) && one.listing !== null ? { ...one, listing: { ...one.listing, held_copies: heldNow.get(one.sku) } } : one
        const next = freshBy.get(one.sku)
        return ordered(queuedNow(one) ? { ...counted, held_to_queue: false, nothing_to_add: next?.nothing_to_add ?? null, held_for_read: next?.held_for_read ?? null, held_for_read_copies: next?.held_for_read_copies } : counted)
      }
      const skus = held.skus.map(relaid)
      const copies = skus.some((one, at) => one !== held.skus[at])
      if (!listings && !copies && !byBatch && !ofLoaded && !inAll) return held
      return {
        ...held,
        ...(listings ? { live } : {}),
        ...(copies ? { skus } : {}),
        ...(byBatch ? { runs: held.runs.map((one) => (waits.has(one.run) ? { ...one, in_review: waits.get(one.run) } : one)) } : {}),
        ...(ofLoaded ? { in_review: fresh.in_review } : {}),
        ...(inAll && held.unreachable !== undefined ? { unreachable: { ...held.unreachable, in_review: waitsInAll } } : {}),
      }
    })
  }, [readView, picked])
  useRereadOnWrite(rereadTicks)

  /** AN ANSWERED TICK LAYS ITSELF (D73): the reply holds the tick of each card sent, so no worklist is read for it. As in
   *  the re-read above, a listing the load filed at the rule keeps what it has. */
  const layTicks = useCallback((ticked: Readonly<Record<string, boolean | null>>) => {
    const filed = groupAtLoadNow.current
    setWork((held) => {
      if (held?.live === undefined) return held
      const live = held.live.map((one) => {
        const now = ticked[one.sku]
        return now === undefined || now === one.ticked || filed?.get(one.sku) === 'at_rule' ? one : { ...one, ticked: now }
      })
      return live.some((one, at) => one !== held.live?.[at]) ? { ...held, live } : held
    })
  }, [])

  /* "Refresh now" brings the rows, the saved strips and the price moves current; when a run ends all are read again.
     A visit only reads where it is, and presses nothing. */
  const refresh = usePricesRefresh(() => {
    reload()
    readSaved()
    setRefreshed((ends) => ends + 1)
  }, !readView && work !== null && (saved !== null || savedFailed)) /* NOT AT MOUNT: the worklist and the saved strips are read first, so the mount holds no more reads open at once than it did. */
  const asOf = asOfOf(refresh.state)

  /* THE LIST'S OWN WIDTH, measured: the Range 7d column needs room the name column would lose. */
  const [listWidth, setListWidth] = useState(0)
  const listObserver = useRef<ResizeObserver | null>(null)
  const measureList = useCallback((node: HTMLElement | null) => {
    listObserver.current?.disconnect()
    listObserver.current = null
    if (node === null) return
    const publish = () => setListWidth(node.clientWidth)
    publish()
    listObserver.current = new ResizeObserver(publish)
    listObserver.current.observe(node)
  }, [])
  const narrow = listWidth > 0 && listWidth < NARROW_PX

  useEffect(() => {
    void load(picked, hashStamp)
  }, [picked, hashStamp, visit, load])

  const loaded = useMemo(() => (work?.runs ?? []).map((row) => row.run), [work])
  const run = loaded.length === 1 ? (loaded[0] as string) : null

  /** THE ONE LIST'S SOURCE, or a read's own when one is opened by its stamp. `listed` is the live
   *  listings among the rows, by SKU: what the server said about each (its group, its suggested price
   *  and the reason). Empty on a read opened by its stamp. */
  const { source, listed } = useMemo((): { source: PricingSource; listed: ReadonlyMap<string, LiveListing> } => {
    if (stamp !== null) {
      return {
        source: markdownSource(stamp, sheet, LIVE_SECTIONS, { history: markdownHistory, trends: markdownTrends }),
        listed: new Map(),
      }
    }
    return oneListSource(work, run, SECTIONS, { history: getPriceHistory, trends: getPriceTrends })
  }, [stamp, sheet, work, run])
  /** Every live listing by SKU, the SKUs a run row holds, and those whose run row waits for the owner. */
  const liveBySku = useMemo(() => new Map((work?.live ?? []).map((one) => [one.sku, one])), [work])
  const backed = useMemo(() => new Set((work?.skus ?? []).map((row) => row.sku)), [work])
  const runNeedsYou = useMemo(() => new Set((work?.skus ?? []).filter((row) => serverGroup(row) === 'needs_you').map((row) => row.sku)), [work])
  /* THE TYPED PRICES BY WHAT THE NEXT SEND DOES WITH THEM: `listedTyped` rides it. `movedTyped` is each one that
     TCGplayer's price moved under since it was typed: drawn on its row, and it does not ride by itself. It goes when
     typed again, or on a Send press of the refusal or left-out note that names both prices (`SendCard`). */
  const { listedTyped, movedTyped } = useMemo(() => {
    const rides: Record<string, string> = {}
    const stopped: Record<string, TypedPrice> = {}
    for (const [sku, one] of Object.entries(typedMarks)) {
      const now = liveBySku.get(sku)
      if (now !== undefined && movedUnder(one, now.asking)) stopped[sku] = one
      else rides[sku] = one.price
    }
    return { listedTyped: rides, movedTyped: stopped }
  }, [typedMarks, liveBySku])
  /* THE ANSWERS THAT ARE SENT SUGGESTIONS (`CorpusAnswer.source`). Each is its card's price, and none is a price the
     owner typed: the Live tab does not send it, the mark-down does not skip it, and its row does not read "You". */
  const sentSuggestions = useMemo(
    () => new Set(Object.entries(book?.skus ?? {}).filter(([, answer]) => answer?.source === 'suggested').map(([sku]) => sku)),
    [book],
  )
  /** Live listings are drawn in the one list under the server's groups, and they price from what the
   *  server suggests: the field opens on it, and a typed price is held here until a send. A hold is
   *  stored, and so is a price typed on a card a run holds. */
  const isListed = useCallback((sku: string) => listed.has(sku), [listed])
  /** The ticks pressed on a new copy this visit: SKU -> the figure the tick approved (`tickFigure`). Absent is unticked. */
  const [ticks, setTicks] = useState<Readonly<Record<string, string>>>({})
  /** THE TICKS PRESSED ON A LIVE LISTING'S SUGGESTION THIS VISIT, each with the suggested and asking prices it was
   *  pressed against, the group the row sat in and the load it was pressed on. The server keeps every one
   *  (`keepTicks`) and answers which still hold on each row (`LiveListing.ticked`, in the same group and
   *  within the send's own drift). A tick stands here while both figures are the same and the row is in the
   *  same group. An untick also stands until the next load, whatever a saved floor does. */
  const [listedTicks, setListedTicks] = useState<
    Readonly<Record<string, { on: boolean; price: string; asking: string | null; group: KeptTick['group']; load: string }>>
  >({})
  /** How many tick writes are still on their way to the server. The send waits for them to land: the
   *  server exempts a past-limit suggestion only on a tick it kept (`settled` on the send card). */
  const [ticksPending, setTicksPending] = useState(0)
  /* ONE TICK WRITE AT A TIME, IN THE ORDER PRESSED, keep or drop: one that overtook another would be undone by it. */
  const tickQueue = useRef<Promise<unknown>>(Promise.resolve())
  const writeTicks = useCallback((keep: Readonly<Record<string, KeptTick>>, drop: readonly string[], failed: (err: unknown) => void) => {
    setTicksPending((n) => n + 1)
    /* `afterWrite` calls this at once, so it reads the queue's tail before the next line moves it. */
    /* A TICK THE SERVER KEPT READS NOTHING. One refused or unanswered reads the worklist, which says what the server
       holds, and so does one answered while a load is out, whose rows may be from before it. So does one whose answer
       says another tab or device changed the kept ticks (`moved`): the read lays theirs and takes their digest, and a
       read that fails leaves the old one, so the next press reads again. */
    let moved = false
    const turn = afterWrite(
      () =>
        tickQueue.current.then(async () => {
          const kept = await keepTicks(keep, drop, ticksSeen.current)
          moved = kept.moved
          if (!moved) ticksSeen.current = kept.revision
          return kept.ticked
        }),
      (failure) => (failure || moved || loadOut.current ? 'hold' : 'tick'),
    )
    tickQueue.current = turn.catch(() => {})
    void turn.then(layTicks).catch(failed).finally(() => setTicksPending((n) => n - 1))
  }, [layTicks])
  /** A press on a suggestion, or a drop, replaces the kept untick of a typed price. */
  const forgetOff = useCallback((sku: string) => {
    setWork((held) => (held?.unticked?.includes(sku) ? { ...held, unticked: held.unticked.filter((one) => one !== sku) } : held))
  }, [])
  const pressTick = useCallback(
    (sku: string, on: boolean) => {
      const one = listed.get(sku) ?? liveBySku.get(sku)
      const price = one?.price
      const group = one?.group
      if (price === null || price === undefined || group === undefined || group === 'at_rule') return
      const asking = moneyField(one?.asking)
      setListedTicks((held) => ({ ...held, [sku]: { on, price, asking, group, load: loadKey } }))
      forgetOff(sku)
      if (on) tickTyped(sku)
      setListedDropped((held) => {
        if (!held.has(sku)) return held
        const next = new Set(held)
        next.delete(sku)
        return next
      })
      writeTicks({ [sku]: { price, on, group, ...(asking === null ? {} : { asking }) } }, [], (err) => {
        const trouble = describeFailure(err)
        if (trouble.code === 'demo_read_only') return
        // THE ROW GOES BACK TO WHAT THE SERVER HOLDS, else it stays ticked and the send is refused. The re-read `afterWrite` started says what that is.
        setListedTicks((held) => {
          const pressed = held[sku]
          if (pressed === undefined || pressed.on !== on || pressed.price !== price || pressed.group !== group) return held
          const { [sku]: _gone, ...rest } = held
          return rest
        })
        /* A 5xx or a lost connection may still have kept the tick, so the toast does not say it was not kept. */
        if (gotNoAnswer(err)) {
          toast({
            kind: 'refusal',
            tone: failureTone(trouble),
            title: `The store did not confirm the ${on ? 'tick' : 'untick'} for ${one?.name || sku}`,
            body: `If the Send box for ${one?.name || sku} is not as you left it, ${on ? 'tick' : 'untick'} it again.`,
          })
          return
        }
        toast({ ...refusalToast(err, `Tick not kept for ${one?.name || sku}`) })
      })
    },
    [listed, liveBySku, loadKey, writeTicks, forgetOff],
  )
  const doc = useMemo(() => corpusAsDoc(book, run), [book, run])

  /* THE FLOOR IN FORCE, in `pipeline/corpus.py:policy_for`'s order: this run's own figure,
     then the store's, then the server's copy of the store's (which is the only true answer for
     a store that never set one), then the default. */
  const storeCut = writtenCut(book?.policy)
  const thisRunCut = runCut(book, run)
  const cut = thisRunCut ?? storeCut ?? work?.threshold ?? sheet?.floor ?? STORE_DEFAULT_CUT

  /* UNSAVED IS A COMPARISON, NOT A FLAG — and deliberately not memoised: `savedBook` is a ref. */
  const dirty = book !== null && book !== savedBook.current

  /* ONE PUT IN FLIGHT, COALESCING. */
  useEffect(() => {
    if (!dirty || book === null) return
    if (inFlight.current || book === failedBook.current) return
    const sent = book
    inFlight.current = true
    setSaving(true)
    /* A SAVE THAT MOVES A FLOOR OR A RULE MOVES THE SERVER'S FIGURES TOO: that one reads the rows as well (`other`). */
    /* A save that failed may still have been written, so the save after it is measured against that one too. */
    const inputs = figureInputsOf(sent)
    const figuresMoved =
      inputs !== figureInputsOf(savedBook.current) || (failedBook.current !== null && inputs !== figureInputsOf(failedBook.current))
    if (figuresMoved) {
      figureSaves.current.sent += 1
      setPricesRead('reading')
    }
    /* A SAVE THAT HOLDS OR RELEASES A CARD MOVES THE TAKE-OFFS OWED, so the send card reads them again. */
    const holdsMoved = holdsOf(sent) !== holdsOf(savedBook.current)
    const against = revision.current
    sendingBook.current = sent
    void (async () => {
      try {
        /* THE PRICES ARE READ AGAIN WHATEVER THE SAVE CAME TO (`afterWrite`, D73): a save the server failed may still have been written. */
        /* THE RECEIPT IS TAKEN INSIDE THE WRITE, so the re-read it starts is the one that follows the receipt (`refreshCorpus`). */
        await afterWrite(async () => {
          try {
            const answer = await putPricingCorpus(sent, against)
            takeRevision(answer.revision)
            savesAnswered.current += 1
            return answer
          } finally {
            if (figuresMoved) figureSaves.current.answered += 1
          }
        }, figuresMoved ? 'other' : corpusKind)
        savedBook.current = sent
        unanswered.current = []
        failedBook.current = null
        setSaveFailure(null)
        dismissSaveToast()
      } catch (err) {
        failedBook.current = sent
        /* A 5xx or a lost connection may have committed the save, so "Try again" is not said. The re-read leaves the field as typed
           whether the file holds that price or not (`refreshCorpus` never replaces the book), so the sentence asks only for a change to the field. */
        failedUnconfirmed.current = gotNoAnswer(err)
        if (gotNoAnswer(err)) unanswered.current.push({ book: sent, against })
        const trouble = noAnswerFailure(err, unconfirmedPriceSave)
        failedMoved.current = trouble.code === 'corpus_moved'
        setSaveFailure(trouble)
        /* SAID WHERE HE IS TYPING TOO: the line at the head of the list is off screen from a row far down it. */
        dismissSaveToast()
        if (trouble.code !== 'demo_read_only') {
          const said = gotNoAnswer(err) ? noAnswerToast(err, unconfirmedPriceSave) : refusalToast(err, 'Your price change was not saved')
          if (trouble.code === 'corpus_moved') {
            /* It asks for a read, so it carries the press that reads. */
            saveToast.current = toast({ ...said, extra: <ReadPricesPress onPress={() => reloadLatest.current()} /> })
            readAgainToasts.add(saveToast.current)
          } else saveToast.current = toast(said)
        }
      } finally {
        inFlight.current = false
        sendingBook.current = null
        setSaving(false)
        /* Whatever the save came to: one the server failed may still have been written. */
        if (holdsMoved) reloadOwed.current()
      }
    })()
  }, [dirty, book, saving, takeRevision, dismissSaveToast])

  useLeaveWarning(dirty || saving)
  /* A typed number of copies lives on this screen alone until the send spends it. */
  useHoldUnsavedWork(Object.keys(sendQty).length > 0)

  /* The worklist gives that count, so a worklist with no answer is the screen's own failure. One that answers with the
     store unread carries no count, and that is said rather than drawn as none waiting. A mark-down read sends no new
     card, so it counts the cards that wait only where one batch is loaded, as the line under it says. */
  const waitsCounted = !readView || loaded.length === 1
  const queuedUnread = waitsCounted && (work?.runs ?? []).some((one) => one.in_review === undefined)
  /* EVERY LOADED BATCH'S CARDS ARE LEFT OUT OF THE SEND. Batches share cards, so the server counts each card once; a
     recorded bundle carries each batch's count alone, and those are added up. A part of the count is not the count. */
  const queued = queuedUnread || !waitsCounted ? 0 : (work?.in_review ?? (work?.runs ?? []).reduce((sum, one) => sum + (one.in_review ?? 0), 0))

  /** One write's receipt: an undo entry and the toast whose Undo reverses THIS entry (finding #2). */
  const recordUndo = useCallback((entry: UndoEntry, title: string, body: string) => {
    const id = nextUndoId.current++
    setUndo((stack) => [{ id, ...entry } as Undo, ...stack].slice(0, UNDO_DEPTH))
    /* ONE FIELD, ONE LIVE TOAST: an older toast's Undo would write its own "before" over a
     * newer change, so a newer change on the same field retires the older toast. */
    const field = entry.kind === 'runcut' ? `runcut:${entry.run}` : entry.kind
    dismissToast(toastOfField.current.get(field) ?? -1)
    const said = toast({ kind: 'receipt', title, body, ttlMs: 8000, action: { label: 'Undo', kbd: 'U', onPress: () => undoByIdRef.current(id) } })
    toastOfField.current.set(field, said)
    toastOfUndo.current.set(id, said)
  }, [])

  /** Set the STORE-WIDE floor. BOTH KEYS, ALWAYS: the line and what the half below it lists at
   *  are one figure (the owner, 2026-09-03), so this screen has no way to write one alone.
   *  UN-13 (finding #15, `docs/specs/undo.md` §11.10): a floor change is a reversal too, so
   *  it gets the same "<subject> undone" toast every other write on this screen gets. */
  const setCut = useCallback((figure: string) => {
    /* FINDING #6 (the delta review round): a no-op guard, only when the STORED policy already
     * reads this figure — never when the field simply shows a default nobody has written yet.
     * The prior guard sat in `BigMoney` and compared its own `value` prop, which is the
     * suggestion for an unwritten policy — a store that has never set one reads $0.40 from
     * the constant, and the field shows it too, so typing that same default in was wrongly
     * read as a no-op and its write silently swallowed. `book?.policy` is the actual stored
     * answer, undefined until a PUT has landed, so an unwritten policy never matches here. */
    const storedThreshold = book?.policy?.threshold
    const storedFlat = book?.policy?.sub_threshold
    const storedFlatValue = typeof storedFlat === 'string' ? storedFlat : storedFlat !== null && storedFlat !== undefined ? storedFlat[FLAT_KEY] : undefined
    if (storedThreshold === figure && storedFlatValue === figure) return
    recordUndo(
      { kind: 'cutoff', before: { threshold: book?.policy?.threshold, sub_threshold: book?.policy?.sub_threshold } },
      'Floor changed',
      `The store-wide rule now reads ${figure}.`,
    )
    setBook((current) =>
      current === null
        ? current
        : { ...current, policy: { ...current.policy, threshold: figure, sub_threshold: { [FLAT_KEY]: figure } } },
    )
  }, [book, recordUndo])

  const setRunCut = useCallback(
    (figure: string | undefined) => {
      if (run === null) return
      if (runCut(book, run) === figure) return
      const was = book?.policy?.per_run?.[run]
      recordUndo(
        { kind: 'runcut', run, before: { threshold: writtenCut(was) ?? undefined, sub_threshold: was?.['sub_threshold'] as never } },
        figure === undefined ? 'Batch follows the store floor' : 'Floor changed for this run',
        figure === undefined ? 'This batch now uses the store-wide floor.' : `This batch's floor now reads ${figure}.`,
      )
      const patch =
        figure === undefined
          ? { threshold: undefined, sub_threshold: undefined }
          : { threshold: figure, sub_threshold: { [FLAT_KEY]: figure } }
      setBook((current) => (current === null ? current : withRunPolicy(current, run, patch)))
    },
    [run, book, recordUndo],
  )

  const saveFailed = useCallback(() => book !== null && failedBook.current === book, [book])
  const saveUnconfirmed = useCallback(() => failedUnconfirmed.current, [])

  /* WHAT THE LAST PRESS OF THE MARK-DOWN'S BAR CAME TO, kept until the next typed price or a new read. One that wrote and
     sent nothing over changed cards is kept past a typed price too. */
  const [pressResult, setPressResult] = useState<PressResult | null>(null)
  /* BY READ, SO KEPT UNTIL ANOTHER READ: the cards whose saved answer another writer changed under a press, and the server's
     word on each price it would not take. */
  const [changedUnder, setChangedUnder] = useState<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map())
  const [saidBack, setSaidBack] = useState<ReadonlyMap<string, ReadonlyMap<string, PriceRow>>>(() => new Map())
  /* MOVES WHEN THE STORED PRICES ARE TAKEN UNDER A PRESS, so every box is written again as after a load. */
  const [retaken, setRetaken] = useState(0)
  /* THE READ WHOSE PRICES THIS VISIT MADE LIVE, before the list of reads says so. */
  const [publishedHere, setPublishedHere] = useState<{ stamp: string; at: string; took: number; of: number } | null>(null)
  /* WHAT CARRIES INTO THE READ A TYPED PRICE STARTS: the typed prices and the field that had focus. */
  const carriedOver = useRef<{ skus: ReadonlySet<string>; focus: string } | null>(null)

  /* THE SAVED PRICES AS THE STORE NOW HOLDS THEM, taken with their digest: never the digest alone, which would let the next
     save write over the other writer. A card whose answer changed is no longer typed here, and its box shows what a reload
     would: a cleared price leaves no figure behind to be saved again. Answers the changed SKUs, or null where nothing was
     taken. */
  const takeStoredPrices = useCallback(async (): Promise<ReadonlySet<string> | null> => {
    let held: Awaited<ReturnType<typeof getPricingCorpus>>
    try {
      held = await getPricingCorpus()
    } catch {
      return null
    }
    if (inFlight.current || bookNow.current !== savedBook.current) return null
    const before = savedBook.current?.skus ?? {}
    const after = held.corpus.skus ?? {}
    const moved = new Set(
      [...Object.keys(before), ...Object.keys(after)].filter((sku) => JSON.stringify(before[sku]?.value) !== JSON.stringify(after[sku]?.value)),
    )
    takeRead(held, 'shared')
    setClearable(held.clearable ?? null)
    setKept(keptOf(held))
    for (const sku of moved) touched.current.delete(sku)
    setRetaken((n) => n + 1)
    setTypedHere((typed) => new Set([...typed].filter((sku) => !moved.has(sku))))
    return moved
  }, [takeRead])
  /* THE MARKS A CLEAR TOOK, by the clear's id, so its Restore or Undo puts them back as they were: a new copy's
     (`typedHere`) here, and a listed card's typed price in the store that keeps it (`clearTyped`). */
  const typedCleared = useRef(new Map<string, readonly string[]>())
  const forgetTyped = useCallback(() => {
    setTypedHere(new Set())
    typedCleared.current.clear()
  }, [])
  const retype = useCallback((clear: string | undefined, restored: readonly string[]) => {
    restoreTyped(clear ?? '', restored)
    const taken = typedCleared.current.get(clear ?? '')
    if (taken === undefined) return
    setTypedHere((held) => new Set([...held, ...restored.filter((sku) => taken.includes(sku))]))
  }, [])

  const afterSend = useCallback((asked: AskedByHand, leftOut: readonly string[], priced: readonly string[]) => {
    spendAsked(asked, leftOut, priced)
    forgetTyped()
    /* WHAT WAS SENT IS NO LONGER A CHANGE TO MAKE: the ticks leave with the send, and the list reads again, so a sent
       suggestion stops reading as one. A price typed on a listing leaves only when a published send carried it
       (`noteSent`): a download and a send without it keep it. */
    setTypedOverSaved(new Set())
    setTicks({})
    setListedTicks({})
    reloadLatest.current()
  }, [spendAsked, forgetTyped])

  /** A send said these cards have no tick to go on. This tab's press on each is dropped: its box reads unticked until
   *  the next load brings what the store holds. The entry holds no figure, so it matches no later read, and it keeps
   *  the box on a row that has one only for a press (`offerable`). */
  const lapseTicks = useCallback(
    (skus: readonly string[]) => {
      if (skus.length === 0) return
      const none = { on: false, price: '', asking: null, group: 'needs_you' as const, load: loadKey }
      setListedTicks((held) => ({ ...held, ...Object.fromEntries(skus.map((sku) => [sku, none])) }))
    },
    [loadKey],
  )

  /** Write one or more answers as ONE undo entry (UN-12), pushing each one's previous value —
   *  including its ABSENCE — onto the undo stack together. Returns the entry's own id
   *  (finding #2), so a toast can reverse THIS write and never whatever the stack's front
   *  holds by the time the button is pressed. `before` is read off the SAME `book` for every
   *  op in the batch — the state before any of them landed, never a later op's own write. */
  const writeMany = useCallback(
    (ops: readonly { sku: string; bucket: PricingSku['bucket']; value: unknown; channel?: 'price' | 'unknown'; at?: string; sent?: 'suggested' }[]): number => {
      /* `channel` NAMES THE CHANNEL OUTRIGHT, for a release that puts back the answer a hold
       * replaced on the channel it was stored on. Otherwise the bucket decides. */
      const writes = ops.map(({ sku, bucket, channel }) => ({
        sku,
        typed: listed.has(sku) && backed.has(sku) ? typedNow()[sku] : undefined,
        before: book?.skus?.[sku],
        channel: channel ?? ((targetOf(bucket) === 'no_market_data' ? 'unknown' : 'price') as 'price' | 'unknown'),
      }))
      setBook((current) => {
        if (current === null) return current
        let next = current
        for (let i = 0; i < ops.length; i += 1) {
          const op = ops[i]!
          next = setAnswer(next, op.sku, op.value, writes[i]!.channel, op.sent)
          /* A RELEASE NAMES THE DATE IT BRINGS BACK, or none. Never the hold's own slot's date. */
          if ('at' in op && next.skus?.[op.sku] !== undefined) {
            const { at: _dropped, ...rest } = next.skus[op.sku]!
            next = { ...next, skus: { ...next.skus, [op.sku]: op.at === undefined ? rest : { ...rest, at: op.at } } }
          }
        }
        return next
      })
      const id = nextUndoId.current++
      setUndo((stack) => [{ id, kind: 'answer' as const, writes }, ...stack].slice(0, UNDO_DEPTH))
      const priced = new Set(ops.filter((op) => typeof op.value === 'string' && op.value !== 'unlisted').map((op) => op.sku))
      if (priced.size > 0) {
        /* A PRICE TYPED HERE IS THE PERSON'S OWN, so its card leaves the list of what another writer changed. */
        setChangedUnder((all) => new Map([...all].map(([of, skus]) => [of, new Set([...skus].filter((sku) => !priced.has(sku)))])))
        setPressResult((held) => {
          if (held === null || held.wrote || held.took !== null || held.settled === true) return null
          const changed = changedUnder.get(held.stamp)
          const listed = latestRows.current.some((row) => !priced.has(row.sku) && changed?.has(row.sku) === true)
          return listed ? { ...held, rows: held.rows.filter((row) => !priced.has(row.sku)) } : null
        })
      }
      setTypedHere((held) => {
        const next = new Set(held)
        for (const { sku, value } of ops) {
          if (typeof value === 'string' && value !== 'unlisted') next.add(sku)
          else next.delete(sku)
        }
        return next
      })
      return id
    },
    [book, listed, backed, changedUnder],
  )
  const write = useCallback(
    (sku: string, bucket: PricingSku['bucket'], value: unknown): number => writeMany([{ sku, bucket, value }]),
    [writeMany],
  )

  /* A READ ON HAND KEEPS THE LIST DRAWN EVEN WITH NO ROW IN IT, so its chips and its bar stay. */
  const table = source.rows.length > 0 || stamp !== null || sheet !== null ? source.rows : null
  const answers = useMemo(() => (doc?.overrides ?? {}) as Record<string, unknown>, [doc])
  const unpriced = useMemo(() => (doc?.no_market_data ?? {}) as Record<string, unknown>, [doc])
  const standingOf = useMemo(() => {
    const by = new Map<string, string>()
    for (const row of sheet?.skus ?? []) by.set(row.sku, row.standing)
    return by
  }, [sheet])
  const askingOf = useMemo(() => {
    const by = new Map<string, string | null>()
    for (const row of sheet?.skus ?? []) by.set(row.sku, row.asking)
    return by
  }, [sheet])

  /* THE LIST IS PARTITIONED AT THE FLOOR THIS SCREEN IS SHOWING, and the Live lens filter
     composes with it (D103). A run row's `rule_price` is the figure at the rule in force: a preset's column the
     moment it is pressed, else the server's last read. */
  const partitioned = useMemo(
    () =>
      (table ?? []).map((sku) => {
        const bucket = source.repartition ? bucketAt(sku, cut) : sku.bucket
        if (!source.proposes) return bucket === sku.bucket ? sku : { ...sku, bucket }
        const read = repriced?.get(sku.sku) ?? sku
        const presets = read.presets
        const preset = PRESETS.find((p) => p.rule === doc?.rule && p.basis === doc?.basis)
        const rule_price = bucket === 'no_market_data' ? null : preset !== undefined && preset.key in presets ? (presets[preset.key] ?? null) : read.rule_price
        return bucket === sku.bucket && presets === sku.presets && rule_price === sku.rule_price ? sku : { ...sku, bucket, presets, rule_price }
      }),
    [table, cut, source.repartition, source.proposes, repriced, doc],
  )
  const sealedOf = useMemo(() => {
    const by = new Map<string, boolean>()
    for (const row of sheet?.skus ?? []) by.set(row.sku, row.sealed === true)
    return by
  }, [sheet])
  const kindOk = useCallback(
    (sku: string) => kind === '' || (sealedOf.get(sku) === true) === (kind === 'sealed'),
    [kind, sealedOf],
  )
  /* THE LENS AND THE KIND NARROW WHAT IS DRAWN, NEVER WHAT IS SENT, and only live listings: a new copy is never
     a listing the read judged. A listing the read never judged is under no chip (it is neither passed over nor a single). */
  const lensed = useCallback((sku: string) => stamp !== null || listed.has(sku), [stamp, listed])
  const chipKeeps = useCallback(
    (sku: string) =>
      standingOf.size === 0 ||
      !lensed(sku) ||
      ((lens === 'all' && kind === '') || (standingOf.has(sku) && kindOk(sku) && (lens === 'all' || liveLens(standingOf.get(sku)) === lens))),
    [standingOf, lensed, lens, kind, kindOk],
  )
  /* ON A READ OPENED BY ITS STAMP THE CHIPS ALSO NARROW WHAT THE MARK-DOWN SENDS (the apply carries the kind); on the live list they never do. */
  const rows = useMemo(() => (readView ? partitioned.filter((sku) => chipKeeps(sku.sku)) : partitioned), [readView, partitioned, chipKeeps])
  /** The rows that are new copies: the ones the rule, the floor and the send's copies are about. */
  const copyRows = useMemo(() => rows.filter((row) => !listed.has(row.sku)), [rows, listed])
  /** THE LENS COUNTS, OFF THE ROWS THE KIND FILTER KEEPS, so All is always Not selling plus
   *  Passed over. The survey's own `counts.refused` also counts sold-out rows it never draws. */
  const lensCounts = useMemo(() => {
    let offered = 0
    let refused = 0
    for (const row of sheet?.skus ?? []) {
      if (!lensed(row.sku) || !kindOk(row.sku)) continue
      if (liveLens(row.standing) === 'offered') offered += 1
      else refused += 1
    }
    return { all: offered + refused, offered, refused }
  }, [sheet, kindOk, lensed])

  /** WHETHER THIS READ IS TOO OLD TO SEND FROM (the owner's ruling, 2026-09-26: "require a fresh
   *  read"). The limit is the server's own constant (`reprice.fresh_for_s`, the seconds since today began); a table that does
   *  not carry it, or a read nothing can date, is stale. */
  const readStale = useMemo(() => {
    if (sheet === null) return false
    const at = sheet.at ? Date.parse(sheet.at) : NaN
    const limit = sheet.stale_after_s
    return typeof limit !== 'number' || Number.isNaN(at) || Date.now() - at > limit * 1000
  }, [sheet])
  /* A NEW READ STARTS A NEW VISIT: what was typed over another read is not typed over this one. */
  useEffect(() => {
    forgetTyped()
    if (carriedOver.current !== null) setTypedHere(carriedOver.current.skus)
  }, [stamp, forgetTyped])
  useEffect(() => {
    const held = carriedOver.current
    if (held === null || sheet === null || sheet.stamp !== hashStamp) return
    carriedOver.current = null
    inputs.current.get(held.focus)?.focus()
  }, [sheet, hashStamp])


  /** The tick pressed this visit that still stands: the same suggested and asking figures in the same group. An untick stands until
   *  the next load, whatever a saved floor does. Null where no press stands. */
  const pressedTick = useCallback(
    (sku: string): boolean | null => {
      const one = listed.get(sku) ?? liveBySku.get(sku)
      const pressed = listedTicks[sku]
      if (pressed !== undefined && !pressed.on && pressed.load === loadKey) return false
      return pressed !== undefined &&
        pressed.group === one?.group &&
        centsOf(pressed.price) === centsOf(one?.price ?? '') &&
        centsOf(pressed.asking) === centsOf(one?.asking)
        ? pressed.on
        : null
    },
    [listed, liveBySku, listedTicks, loadKey],
  )

  /** Whether a tick stands over this card's typed price, so the suggestion goes in its place: the one pressed here,
   *  else one pressed over it before a move or a reload, which the server kept. */
  const tickOverTyped = useCallback(
    (sku: string): boolean =>
      pressedTick(sku) ?? (typedMarks[sku]?.ticked === true && !listedDropped.has(sku) && listed.get(sku)?.ticked === true),
    [pressedTick, typedMarks, listedDropped, listed],
  )

  /* A CARD A RUN HOLDS IS TYPED ONLY WHILE THE STORE HOLDS THE TYPED FIGURE. One saved over it since, by another tab or
     device, is a saved price here: it is drawn as one and it is not sent. */
  const storeHasTyped = useCallback(
    (sku: string, stored: unknown): stored is string => {
      const here = listedTyped[sku]
      return here !== undefined && typeof stored === 'string' && centsOf(stored) === centsOf(here)
    },
    [listedTyped],
  )

  const answerFor = useCallback(
    /* `standing.ts:corpusAnswer`'s rule: an answer on the `price` channel is read on every
     * row, a hold or a typed price (the owner's ruling). A no-market row reads the `unknown`
     * channel only when nothing sits on the `price` one. One SKU holds one answer. */
    (sku: PricingSku): unknown => {
      /* A LIVE LISTING'S ANSWER IS THE HOLD THE OWNER PUT ON IT, else the price put on it this visit.
         The hold is read first: a held row has no price field, so no typed price can stand under it,
         whatever order the clock put them in (an undone release puts a hold back over a later price). */
      if (isListed(sku.sku)) {
        /* A run row kept off for want of a market price was held on the other channel, so both are read. */
        const stored = answers[sku.sku] ?? unpriced[sku.sku]
        if (isWithheld(stored)) return stored
        if (!backed.has(sku.sku)) return listedTyped[sku.sku]
        /* A RUN HOLDS THIS CARD, SO THE STORE IS THE ONE HOME OF ITS PRICE, and `listedTyped` says only what was put
           there this visit. So a clear or a restore is followed, and a price another tab saved over it is not sent as
           typed here (D273). A tick pressed since takes the suggestion instead. */
        return !tickOverTyped(sku.sku) && storeHasTyped(sku.sku, stored) ? stored : undefined
      }
      return targetOf(sku.bucket) === 'overrides' ? answers[sku.sku] : (answers[sku.sku] ?? unpriced[sku.sku])
    },
    [answers, unpriced, isListed, listedTyped, backed, tickOverTyped, storeHasTyped],
  )

  /* A SAVED PRICE THE LIST WOULD HIDE: on a listed card a run holds, neither TCGplayer's price nor the suggestion. */
  const hidesUnder = useCallback(
    (one: LiveListing | undefined, price: unknown): price is string => {
      if (one === undefined || !backed.has(one.sku) || typeof price !== 'string' || isWithheld(price)) return false
      const figure = centsOf(price)
      return figure !== centsOf(one.asking) && figure !== centsOf(one.price)
    },
    [backed],
  )
  const listWouldHide = useCallback((sku: string, price: unknown): price is string => hidesUnder(listed.get(sku), price), [listed, hidesUnder])
  /* The rows that held one at load, a price a hold replaced included: a release puts that back. */
  const savedAtLoad = useMemo(
    () =>
      new Set(
        book === null
          ? []
          : [...listed.keys()].filter((sku) => {
              const stored = answers[sku] ?? unpriced[sku]
              return listWouldHide(sku, isWithheld(stored) ? (typeof stored === 'object' ? stored.before?.value : undefined) : stored)
            }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taken once per load
    [landed, book === null],
  )
  /** A saved price no press carries: the store holds it and nothing put it there this visit. */
  const savedPrice = useCallback(
    (sku: string): string | null => {
      const stored = answers[sku] ?? unpriced[sku]
      /* A TYPED PRICE THAT TCGPLAYER'S PRICE MOVED UNDER is drawn as a saved one, also where it is the suggestion. One
         that no batch holds is in this tab alone. */
      const stopped = movedTyped[sku]
      if (stopped !== undefined && listed.has(sku)) {
        if (!backed.has(sku)) return stopped.price
        if (typeof stored === 'string' && !isWithheld(stored) && centsOf(stored) === centsOf(stopped.price)) return stored
      }
      return !storeHasTyped(sku, stored) && listWouldHide(sku, stored) ? stored : null
    },
    [answers, unpriced, storeHasTyped, movedTyped, listed, backed, listWouldHide],
  )
  /** Whether a send took the saved price and TCGplayer has not shown it yet: the export still asks the old price.
   *  The server says so off the send's receipt (`sent_price`), after a reload and on another device. Until that read
   *  lands, this visit's own send says it. A check that did not find the price live takes the word back, and so does
   *  an export read after TCGplayer's wait that asks the old price (`sent_read`). */
  const wentOut = useCallback(
    (sku: string): boolean => {
      const stored = answers[sku] ?? unpriced[sku]
      if (typeof stored !== 'string') return false
      const kept = listed.get(sku)?.sent_price
      if (kept !== undefined && centsOf(kept) === centsOf(stored)) return true
      const sent = sentPrices.get(sku)
      if (sent === undefined || centsOf(stored) !== sent.price || centsOf(listed.get(sku)?.asking) !== sent.was) return false
      if (listed.get(sku)?.sent_read === sent.stamp) return false
      const receipt = sends.status?.sends.find((one) => one.stamp === sent.stamp)
      return receipt?.price_check?.missing.some((one) => one.sku === sku) !== true
    },
    [answers, unpriced, listed, sends.status],
  )
  /** Whether a saved price starts this row's box unticked, before and after a price is typed over it. */
  const startsSaved = useCallback(
    (sku: string): boolean =>
      savedPrice(sku) !== null ||
      (listedTyped[sku] !== undefined && typeof (answers[sku] ?? unpriced[sku]) === 'string' && (savedAtLoad.has(sku) || typedOverSaved.has(sku))),
    [savedPrice, listedTyped, answers, unpriced, savedAtLoad, typedOverSaved],
  )

  /** A live listing's suggestion is ticked by the owner's press, else by the server's kept tick, else by
   *  its group's own start. It starts ticked only when it is suggested now and its row was filed under Suggested
   *  changes at the load: one that a saved floor moves into Suggested stays drawn under Needs you, where nothing goes
   *  without a tick. A run row under Needs you that can add copies starts unticked, whatever its listing says, and so
   *  does a row with a saved price. */
  const tickedOf = useCallback(
    (sku: string): boolean => {
      const one = listed.get(sku) ?? liveBySku.get(sku)
      const pressed = pressedTick(sku)
      if (pressed !== null) return pressed
      /* NO TICK FROM BEFORE goes in place of a price typed over it, however TCGplayer's price moved since. */
      if (listed.has(sku) && movedTyped[sku] !== undefined) return tickOverTyped(sku)
      const start =
        one !== undefined &&
        one.group === 'suggested' &&
        (groupAtLoad?.get(sku) ?? one.group) === 'suggested' &&
        (listed.has(sku) || !runNeedsYou.has(sku)) &&
        !startsSaved(sku)
      if (listedDropped.has(sku)) return start
      return one?.ticked ?? start
    },
    [listed, liveBySku, movedTyped, runNeedsYou, pressedTick, tickOverTyped, listedDropped, startsSaved, groupAtLoad],
  )
  /** Whether he unticked this listing's box and that untick stands: nothing of the row goes. */
  const boxOff = useCallback(
    (sku: string): boolean => (listedTicks[sku]?.on ?? (listedDropped.has(sku) ? undefined : listed.get(sku)?.ticked)) === false,
    [listedTicks, listedDropped, listed],
  )
  /* DRAWN, NEVER SENT (D273): the saved price fills the field until a price is typed over it or the suggestion is
     ticked. `answerFor` stays what the press carries. */
  const savedOn = useCallback(
    (row: PricingSku): string | null => {
      if (answerFor(row) !== undefined) return null
      if (listed.get(row.sku)?.source === 'Suggested' && tickedOf(row.sku)) return null
      return savedPrice(row.sku)
    },
    [answerFor, listed, tickedOf, savedPrice],
  )

  /* A NEW COPY THAT CAN CARRY A TICK, by what it is, never by what is typed on it: the Send column's track exists while any such row is drawn, so
     typing a price into the last waiting row (which stops it waiting) moves no other column (D313). */
  const canTick = useCallback(
    (row: PricingSku): boolean => !readView && source.kind === 'run' && !listed.has(row.sku) && !row.at_cap && serverGroup(row) === 'needs_you',
    [readView, source, listed],
  )
  /* A NEW COPY UNDER NEEDS YOU WAITS FOR A TICK (the mockup's list notes, item 9: nothing there goes by
     accident). It is held out of the send as a quantity of 0, the way a typed 0 is, until the owner ticks it or
     types a price. A copy with no price to send is not waiting on a tick: it waits on a price. */
  const tickableWith = useCallback(
    (row: PricingSku, standing: unknown, kept = false): boolean => {
      if (!canTick(row)) return false
      if (isWithheld(standing) || typeof standing === 'string' || source.locked(row.sku) !== null) return false
      return !rowShare(row, standing, kept).needsPrice
    },
    [canTick, source],
  )
  const tickableFresh = useCallback((row: PricingSku): boolean => tickableWith(row, answerFor(row)), [tickableWith, answerFor])
  const suggestionFor = useCallback(
    (sku: PricingSku): string => {
      const one = listed.get(sku.sku)
      if (one !== undefined) return moneyField(one.price) ?? ''
      return sku.bucket === 'sub_threshold' ? cut : (sku.rule_price ?? '')
    },
    [cut, listed],
  )

  /* A NEW COPY'S TICK APPROVES THE FIGURE DRAWN ON ITS ROW, and lapses with it. Where the screen has no figure (the
     rule has nothing to start from), it approves what the row shows in its place. */
  const tickFigure = useCallback(
    (row: PricingSku): string => suggestionFor(row) || `${doc?.rule} ${doc?.basis} ${row.snap.market} ${row.snap.low}`,
    [suggestionFor, doc],
  )
  const freshTick = useCallback(
    (row: PricingSku) => ({
      on: ticks[row.sku] === tickFigure(row),
      onChange: (on: boolean) =>
        setTicks((held) => {
          const { [row.sku]: _was, ...rest } = held
          return on ? { ...rest, [row.sku]: tickFigure(row) } : rest
        }),
    }),
    [ticks, tickFigure],
  )

  /* ONE CARD HAS ONE PRICE (D273). A listed card with copies to add, whose own price would move nothing (it is the
     live one, or its copies wait for a tick), takes the listing's suggestion with a tick. A row whose price already
     moves by name keeps it. A row the screen has no rule figure for takes it only once the owner has pressed its box,
     whether or not its copies wait for that tick. */
  /* `standing` is the row's answer to judge by: its own, or the one a release is about to put back (`releasedSays`). */
  const offerable = useCallback(
    (row: PricingSku, standing: unknown): LiveListing | null => {
      if (readView || source.kind !== 'run' || listed.has(row.sku) || row.at_cap) return null
      const one = liveBySku.get(row.sku)
      if (one === undefined || one.source !== 'Suggested' || moneyField(one.price) === null) return null
      /* A tick the server keeps, or one pressed this visit, gives a row the rule cannot price its figure. */
      const pressed = typeof one.ticked === 'boolean' || listedTicks[row.sku] !== undefined
      if (isWithheld(standing) || source.locked(row.sku) !== null || rowShare(row, standing, pressed).needsPrice) return null
      const own = typeof standing === 'string' ? standing : suggestionFor(row)
      const now = liveOf(row)
      if (now.copies <= 0) return null
      /* THE SCREEN CAN HAVE NO FIGURE, where the rule has nothing to start from. A custom rule makes a figure for a
         priced card, as a ready-made one does, and that row follows the rule. A row with no figure takes the suggestion
         once its box was pressed, so a clear that takes its price leaves the box, the suggested figure and the named move
         on it, and a reload draws the same. An untick keeps the box, so a second press sends the same price. */
      if (own === '') return pressed ? one : null
      return tickableWith(row, standing) || (now.price !== null && Number(own) === Number(now.price)) ? one : null
    },
    [readView, source, listed, liveBySku, listedTicks, suggestionFor, tickableWith],
  )
  /* WHICH ROWS TAKE THE OFFER IS DECIDED ONCE PER LOAD (D313): a price typed later never moves a row to another group. */
  const offeredAtLoad = useMemo(
    () => new Set(book === null ? [] : partitioned.filter((row) => offerable(row, answerFor(row)) !== null).map((row) => row.sku)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taken once per load
    [landed, book === null],
  )
  /* A PRICE SAVED BEFORE THE LOAD CAN KEEP A ROW FROM ITS OFFER. Where the server holds a tick and the row would take
     the offer with no price on it, clearing or erasing that price gives the row its offer in this visit, as the next
     load would. The row stays in the group the load gave it. */
  const offeredWhenBare = useMemo(
    () => new Set(book === null ? [] : partitioned.filter((row) => liveBySku.get(row.sku)?.ticked === true && offerable(row, undefined) !== null).map((row) => row.sku)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taken once per load
    [landed, book === null],
  )
  /** The rows drawn with an offer now. */
  const offerRows = useMemo(
    () => new Set([...offeredAtLoad, ...partitioned.filter((row) => offeredWhenBare.has(row.sku) && answerFor(row) === undefined).map((row) => row.sku)]),
    [offeredAtLoad, offeredWhenBare, partitioned, answerFor],
  )
  /* A FIELD THAT FOLLOWS ITS ROW: on a listed card a run holds, and on a row that is or may be offered its suggestion,
     the field shows what `shownOn` says, else the rule's figure. One effect writes it, so no press writes it by hand. */
  const fieldFollows = useCallback(
    (sku: string): boolean => (listed.has(sku) && backed.has(sku)) || (!readView && (offeredAtLoad.has(sku) || offeredWhenBare.has(sku))),
    [listed, backed, readView, offeredAtLoad, offeredWhenBare],
  )
  /** The offer a row still holds: drawn on it, still open, and nothing typed on it this visit. */
  const offerOf = useCallback(
    (row: PricingSku): LiveListing | null => (offerRows.has(row.sku) && !typedHere.has(row.sku) ? offerable(row, answerFor(row)) : null),
    [offerRows, typedHere, offerable, answerFor],
  )
  /** The kept suggestion a row goes at, or null. Its tick is the one the server keeps, so a suggestion past the
   *  limit never goes on a tick the server does not hold. Copies that wait are released by the same tick. */
  const offerPrice = useCallback(
    (row: PricingSku): string | null => {
      const one = offerOf(row)
      return one !== null && tickedOf(row.sku) ? moneyField(one.price) : null
    },
    [offerOf, tickedOf],
  )
  /** What a row goes at where that is not the rule's figure: the kept suggestion, else its own answer. */
  const priceAnswer = useCallback((row: PricingSku): unknown => offerPrice(row) ?? answerFor(row), [offerPrice, answerFor])
  /** What a row's field shows: what it goes at, else the saved price drawn on it. */
  const shownOn = useCallback((row: PricingSku): unknown => savedOn(row) ?? priceAnswer(row), [priceAnswer, savedOn])
  /** What a row's box holds as its row is drawn (`PricingRow`'s `defaultValue`). */
  const boxOf = useCallback(
    (row: PricingSku): string => {
      const offered = offerPrice(row)
      return boxText(offered === null ? shownOn(row) : undefined, offered ?? suggestionFor(row), source)
    },
    [offerPrice, shownOn, suggestionFor, source],
  )
  const oneList = listed.size > 0 || offeredAtLoad.size > 0 || offeredWhenBare.size > 0
  /** THE TRACK BEFORE THE PRICE, decided by the load: what TCGplayer holds now stands in it, and on
   *  a narrower page so do the copies orders have bought (`BoughtPart`). */
  const nowTrack = oneList || (source.copies && source.rows.some((row) => (row.bought ?? 0) > 0 || boughtAtLoad?.has(row.sku) || (!readView && liveBySku.has(row.sku))))
  /** THE SEND COLUMN is drawn where any row can carry a tick: a live listing's suggestion, or a new copy that can wait for one. */
  const sendOn = useMemo(() => oneList || rows.some(canTick), [oneList, rows, canTick])
  /* THE SEND AND NOW COLUMNS TAKE THE RANGE COLUMN'S ROOM: with either, the item column would shrink to a few letters and its facts line run over three. */
  const rangeOn = listWidth >= RANGE_ROOM_PX && !sendOn
  /** The cards whose typed price he unticked, as the server keeps them, so the untick outlives the screen and a new
   *  read. An untick of a suggestion alone is not one: its new copies still go. */
  const unticked = useMemo(() => {
    const suggestions = new Set(work?.unticked_suggestions)
    return new Set(work?.unticked?.filter((sku) => !suggestions.has(sku)))
  }, [work])
  /** Keeps or forgets the untick of a new copy with a price on it. */
  const pressOff = useCallback(
    (row: PricingSku, on: boolean) => {
      const price = moneyField(String(answerFor(row)))
      if (!on && price === null) return
      setListedTicks((held) => {
        const { [row.sku]: _was, ...rest } = held
        return rest
      })
      setWork((held) => {
        if (held === null) return held
        const off = new Set(held.unticked)
        if (on) off.delete(row.sku)
        else off.add(row.sku)
        return { ...held, unticked: [...off], unticked_suggestions: held.unticked_suggestions?.filter((sku) => sku !== row.sku) }
      })
      const group = liveBySku.get(row.sku)?.group
      writeTicks(
        on || price === null ? {} : { [row.sku]: { price, on, group: group === 'suggested' ? group : 'needs_you', typed: true } },
        on ? [row.sku] : [],
        (err) => {
          if (describeFailure(err).code === 'demo_read_only') return
          toast({ ...refusalToast(err, `Tick not kept for ${row.name}`) })
        },
      )
    },
    [answerFor, liveBySku, writeTicks],
  )
  /* A NEW COPY'S BOX STAYS ONCE HE TYPES ITS PRICE, ticked: the price goes. Only a row that had a box keeps one, and
     an unticked one keeps it. */
  const typedBox = useCallback(
    (row: PricingSku) => {
      if (readView || source.kind !== 'run' || listed.has(row.sku) || row.at_cap) return null
      const answer = answerFor(row)
      if (typeof answer !== 'string' || isWithheld(answer)) return null
      const off = unticked.has(row.sku)
      return off || (typedHere.has(row.sku) && (canTick(row) || offerRows.has(row.sku)))
        ? { on: !off, onChange: (on: boolean) => pressOff(row, on) }
        : null
    },
    [readView, source, listed, typedHere, answerFor, canTick, offerRows, unticked, pressOff],
  )
  const waitsForTick = useCallback(
    (row: PricingSku): boolean =>
      typedBox(row)?.on === false || (tickableFresh(row) && !(offerOf(row) === null ? freshTick(row).on : tickedOf(row.sku))),
    [typedBox, tickableFresh, offerOf, freshTick, tickedOf],
  )
  /** `standing.ts:rowShare` for this screen's row: a kept suggestion gives a row the rule cannot price its figure. */
  const shareOf = useCallback((row: PricingSku, standing: unknown) => rowShare(row, standing, offerPrice(row) !== null), [offerPrice])
  const owesPrice = useCallback((row: PricingSku): boolean => shareOf(row, answerFor(row)).needsPrice, [shareOf, answerFor])
  /* A ROW THE RULE CANNOT PRICE IS HELD AT 0 BY NAME, so no copy of it rides the press and the other rows go. */
  const askedFor = useCallback(
    (row: PricingSku): number | undefined => (waitsForTick(row) || (row.bucket === 'listable' && owesPrice(row)) ? 0 : askedByHand(row.sku)),
    [askedByHand, waitsForTick, owesPrice],
  )
  /* WHAT THE PRESS SENDS BY HAND: every drawn row with a figure. A box is carried only when copies can go at its number:
     not on a row with no copy here (a live listing of a batch that was not picked), on one that waits for a tick or a
     price, or on one kept off TCGplayer. */
  const quantitiesAsked = useCallback((): AskedByHand => {
    sendBegan()
    const sent: Record<string, number> = {}
    const typed: Record<string, string> = {}
    const holdsLive: string[] = []
    for (const row of latestRows.current) {
      if (row.at_cap) continue
      const asked = askedFor(row)
      if (asked === undefined) continue
      sent[row.sku] = asked
      const text = sendQty[row.sku]
      if (text === undefined || row.copies === 0 || waitsForTick(row) || owesPrice(row) || isWithheld(answerFor(row))) continue
      typed[row.sku] = text
      if (asked === 0 && liveOf(row).copies > 0) holdsLive.push(row.sku)
    }
    return { sent, typed, holdsLive }
  }, [askedFor, waitsForTick, owesPrice, sendQty, answerFor])

  /** THE OWNER'S VALUE LINE, off the store's price settings (`policy.value_line`), or null where the server sends none. */
  const valueLine = useMemo((): string | null => {
    const raw = (book?.policy as Record<string, unknown> | undefined)?.['value_line']
    return typeof raw === 'string' || typeof raw === 'number' ? moneyField(String(raw)) : null
  }, [book])

  /* A SENT SUGGESTION READS AS ONE. A price typed on a listing no run holds is held in the tab alone, so there it is his. */
  const readsAsSuggestion = useCallback(
    (sku: string) => sentSuggestions.has(sku) && (backed.has(sku) || typedMarks[sku] === undefined),
    [sentSuggestions, backed, typedMarks],
  )

  /** Where a row's price comes from, in the mockup's words. Nothing on a lens, which has no such column. */
  const fromWord = useCallback(
    (row: MergedSku): string | null => {
      if (readView) return null
      if (offerPrice(row) !== null) return 'Suggested'
      const standing = shownOn(row)
      const one = listed.get(row.sku)
      const sent = readsAsSuggestion(row.sku)
      /* A SENT FIGURE THAT TODAY'S SUGGESTION HAS LEFT is not "Suggested": the reason line names today's figure. */
      const today = one ?? liveBySku.get(row.sku)
      if (sent && typeof standing === 'string' && today?.source === 'Suggested' && today.price !== null && centsOf(standing) !== centsOf(today.price)) return 'Last Sent'
      const whose = sent ? 'Suggested' : 'You'
      if (one !== undefined) {
        const typed = typeof standing === 'string' && standing.trim() !== '' ? (moneyField(standing) ?? standing.trim()) : null
        return typed !== null && centsOf(typed) !== centsOf(one.asking) ? whose : one.source
      }
      if (typeof standing === 'string') return whose
      if (shareOf(row, standing).needsPrice) return 'No price yet'
      return row.bucket === 'sub_threshold' ? 'Floor' : 'Rule'
    },
    [readView, shownOn, listed, liveBySku, offerPrice, shareOf, readsAsSuggestion],
  )

  /* AN ANSWER THE STORE DOES NOT HOLD READS AS UNSAVED. While a failed save stands, a card whose answer differs from the
     saved book draws no check and no "You", and its line says what to do. A refusal wrote nothing. A save with no answer
     may have written, so an answer that such a save carried reads only as not confirmed, after a later refusal too. */
  const unsavedSays = (sku: string): string | null => {
    if (saveFailure === null) return null
    const figure = (answer: { value?: unknown; source?: unknown } | undefined) => JSON.stringify([answer?.value, answer?.source])
    const now = book?.skus?.[sku]
    const saved = savedBook.current?.skus?.[sku]
    if (figure(now) === figure(saved)) return null
    if (saveFailure.code === 'demo_read_only') return 'Not saved.'
    const mayHold = failureGotNoAnswer(saveFailure) || unanswered.current.some((one) => figure(one.book.skus?.[sku]) === figure(now))
    const said = mayHold ? 'Not confirmed.' : 'Not saved.'
    /* The file moved under this screen, so every save is refused again until the prices are read. */
    if (saveFailure.code === 'corpus_moved') return `${said} Read prices again.`
    /* Only a typed price can be typed again. An erase, a hold and a release have nothing to retype: a reload shows what
       the store holds, and the press can be made again. */
    const typed = typeof now?.value === 'string' && !isWithheld(now.value) && !isWithheld(saved?.value)
    return `${said} ${typed ? 'Retype it.' : 'Reload the page.'}`
  }

  /* THE ROWS WITH COPIES TO ADD AND NO PRICE, AS THE LOAD FOUND THEM. Each draws its reason line for the whole visit, so
     a rule press or a typed price adds no line and takes none away (D313). */
  const unpricedAtLoad = useMemo(
    () => new Set(book === null ? [] : partitioned.filter((row) => row.add_to_quantity > 0 && owesPrice(row)).map((row) => row.sku)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taken once per load
    [landed, book === null],
  )
  /** What an unpriced row lacks, by the rule in force. */
  const lacks = useCallback(
    (row: PricingSku): string => (row.bucket !== 'no_market_data' && doc?.basis === 'low' ? 'No lowest listing' : 'No market price'),
    [doc],
  )
  /** The reason line of a row the load found with no price, in place of its other reason. A row offered a
   *  suggestion keeps the server's reason: its Send box is for that price, so the line says why it is held. */
  const behindLine = (row: PricingSku): { words: string; tone: 'warn' | 'quiet'; room: string } | null => {
    if (readView || !unpricedAtLoad.has(row.sku) || offeredAtLoad.has(row.sku)) return null
    const live = liveOf(row).copies > 0
    const notSent = live ? 'New copies are not' : 'Not'
    /* The longest of the lines below: a press moves a row between them, and its line keeps this one's room. */
    const room = `No lowest listing for your rule. ${notSent} in this send.`
    if (isWithheld(answerFor(row)) || owesPrice(row)) return { words: `${lacks(row)} for your rule. ${notSent} in this send.`, tone: 'warn', room }
    /* NO NEW COPY GOES at a typed 0, ticked or not. Only a price the press names still moves the live copies. */
    if (askedByHand(row.sku) === 0) {
      const moves = priceChanges.some((change) => change.sku === row.sku)
      return { words: moves ? 'You set 0 copies to send. Live copies take this price too.' : 'You set 0 copies to send.', tone: 'quiet', room }
    }
    if (waitsForTick(row)) return { words: 'Tick it to send it.', tone: 'warn', room }
    /* A ROW THAT GOES IS NO PROBLEM, so its line is not in the warning color. */
    return { words: live ? 'Goes with the next send. Live copies take this price too.' : 'Goes with the next send.', tone: 'quiet', room }
  }

  /* THE SENT SUGGESTIONS AS THE LOAD FOUND THEM, for the Needs You sentence: a price typed over one changes no line. */
  const sentAtLoad = useMemo(
    () => new Set(sentSuggestions),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taken once per load
    [landed, book === null],
  )

  /* THE ARRIVAL, TAKEN ONCE PER LOAD (`Arrival`), over every row, so a chip or a release that draws more finds theirs. */
  useEffect(() => {
    if (table === null || book === null) return
    if (arrival !== null && arrival.key === loadKey) return
    setArrival(takeArrival(loadKey, partitioned, listed, (sku) => (offeredAtLoad.has(sku) ? liveBySku.get(sku) : undefined)))
  }, [table, loadKey, book, arrival, partitioned, listed, offeredAtLoad, liveBySku])

  /** THE PAIRS THE LIVE TAB WOULD SEND, and nothing else. A price written ON THIS VISIT (typed,
   *  a preset, or "Mark down") that is not the price the read showed. And a price stored on an
   *  EARLIER visit only when it is higher than the live price (the owner's ruling, 2026-09-26:
   *  "if the price i've typed is higher yea"). A lower earlier price never goes unless it is
   *  written again here. A locked row is not pushable. A read older than a day offers none: its
   *  prices are not current. The dollar cap is the rule's only ("Rule only"): a typed price goes
   *  as typed. `earlier` is the rows that ride from an earlier visit, named on the bar (D273).
   *  A read whose prices are live offers no earlier price: only a price typed since is new. */
  const readPushed = stamp === null ? null : (markdowns?.find((one) => one.stamp === stamp)?.pushed ?? null)
  const publishedAt = stamp === null ? null : publishedHere?.stamp === stamp ? publishedHere.at : (readPushed?.published_at ?? null)
  /* WHAT A SEND LEFT BEHIND, said by the bar and by each row from the first draw, after a reload as after the press. */
  const leftBehind = readView && sheet !== null && sheet.stamp === stamp ? sheet.stayed : undefined
  const leftBy = useMemo(() => new Map((leftBehind ?? []).map((row) => [row.sku, row])), [leftBehind])
  /* The server's standing word on a card of this read: this visit's, else the one the read's table keeps. */
  const saidOf = useCallback((sku: string) => (stamp === null ? undefined : saidBack.get(stamp)?.get(sku)) ?? leftBy.get(sku), [stamp, saidBack, leftBy])
  /* WHY THE SCREEN DOES NOT OFFER A SAVED PRICE OF THIS READ TO THE APPLY, or null where it does. A price written ON THIS
     VISIT is offered unless it is the price the read showed; an earlier one only where it is higher than that. A SENT
     SUGGESTION IS NOT A PRICE HE TYPED, so it never raises a listing he has lowered since. */
  const notOffered = useCallback(
    (sku: string): string | null => {
      const answer = answers[sku]
      if (typeof answer !== 'string' || answer.trim() === '') return 'price_cleared'
      const now = centsOf(answer)
      const was = centsOf(askingOf.get(sku))
      if (now !== null && was !== null && now === was) return 'already'
      if (typedHere.has(sku)) return null
      if (sentSuggestions.has(sku)) return 'suggested'
      if (now === null) return 'unreadable'
      return publishedAt !== null || was === null || now < was ? 'earlier_lower' : null
    },
    [answers, askingOf, typedHere, publishedAt, sentSuggestions],
  )
  /* WHY THE NEXT PRESS LEAVES A CARD OF THIS READ OUT, or null where it carries it: the one answer the Send button, the
     result line, its list and the row read. Judged in the apply's order (`pipeline/reprice.py` `read_back`). The server's
     word on a price stands until the price or the floor changes. The screen judges the floor itself only for a price not
     typed this visit: a typed one goes, and the server says why not. */
  const staysOut = useCallback(
    (sku: string): string | null => {
      if (source.locked(sku) !== null) return 'not_live'
      const standing = answers[sku] ?? unpriced[sku]
      if (isWithheld(standing)) return 'held'
      /* A price saved for want of a market price is not one the apply reads, and it was not cleared. */
      if (answers[sku] === undefined && typeof standing === 'string') return 'no_market'
      const own = notOffered(sku)
      const figure = centsOf(typeof standing === 'string' ? standing : null)
      const under = !typedHere.has(sku) && figure !== null && figure < (centsOf(cut) ?? 0)
      /* A saved price under the floor is said as that before it is said as an old, lower one. */
      if (own !== null) return own === 'earlier_lower' && under ? 'below_floor' : own
      const said = saidOf(sku)
      if (said !== undefined && LASTING_REASONS.has(said.why) && stillStayed(said, standing, cut)) return said.why
      return under ? 'below_floor' : null
    },
    [source, answers, unpriced, notOffered, typedHere, cut, saidOf],
  )
  /* THE CARDS OF A READ ANOTHER WRITER CHANGED, each as the next press judges it: it goes, at which price, or why not. */
  const changedCards = useCallback(
    (of: string): PriceRow[] =>
      [...(changedUnder.get(of) ?? [])].flatMap((sku): PriceRow[] => {
        const card = rows.find((row) => row.sku === sku)
        if (card === undefined) return []
        const why = staysOut(sku)
        const answer = answers[sku]
        if (why !== null) return [{ sku, name: card.name, why }]
        return [{ sku, name: card.name, why: 'priced_after', kept: typeof answer === 'string' ? (moneyField(answer) ?? answer) : null }]
      }),
    [changedUnder, rows, staysOut, answers],
  )
  const { pushable, earlierRides } = useMemo(() => {
    const out: { sku: string; price: string }[] = []
    const earlier: { sku: string; name: string; price: string; was: string }[] = []
    if (stamp === null || readStale) return { pushable: out, earlierRides: earlier }
    for (const row of rows) {
      if (source.locked(row.sku) !== null || notOffered(row.sku) !== null) continue
      const answer = answers[row.sku] as string
      const price = moneyField(answer) ?? answer.trim()
      if (!typedHere.has(row.sku)) earlier.push({ sku: row.sku, name: row.name, price, was: moneyField(askingOf.get(row.sku)) ?? '' })
      /* SENT AS SHOWN: the field draws the answer to the cent, so the pair carries that string. */
      out.push({ sku: row.sku, price })
    }
    return { pushable: out, earlierRides: earlier }
  }, [stamp, readStale, rows, answers, source, askingOf, typedHere, notOffered])

  /* A READ IS SENT ONCE: the server refuses every second send of it (`already_published`). This visit's send says so, and
     the table read says so (`sent`) after a reload. */
  const publishedCount = stamp !== null && sheet?.stamp === stamp ? (sheet.sent?.length ?? 0) : 0
  const wasSent = stamp !== null && (sentOuts.has(stamp) || publishedCount > 0)
  /* WHETHER THIS READ'S SEND PASSED A SAVED PRICE BY. Judged from what went (the read's table, else this visit's send),
     never from the typed marks, which the send spends. False where neither says what went, and for a price that is not
     under the read's: only a lower one reads as a price that came down. */
  const passedBy = (sku: string): boolean => {
    const table = sheet?.stamp === stamp ? sheet?.sent : undefined
    if (table === undefined && ![...sentPrices.values()].some((one) => one.stamp === stamp)) return false
    if (table?.includes(sku) === true || sentPrices.get(sku)?.stamp === stamp) return false
    const answer = answers[sku]
    const now = typeof answer === 'string' ? centsOf(answer) : null
    const was = centsOf(askingOf.get(sku))
    return now === null || was === null || now < was
  }

  /* THE LIVE TAB'S PRESS, SEQUENCED AFTER THE SAVE: `reprice apply` reads `prices.json` off disk
     and refuses a stale digest. It re-reads on success and adopts the new digest. ONE PRESS
     (D277, Q7): the file is written, then the server reads what is live, sends it and makes it
     live. "Download the file instead" stops after the write. There is no press that puts the old
     prices back. */
  useEffect(() => {
    if (push === 'idle' || stamp === null || pressing.current) return
    if (pushedOn.current !== stamp) {
      setPush('idle')
      return
    }
    /* A SEND HELD OR SENT ON THIS READ KEEPS THE LINE: a file that fails after it is said in a toast, so the hold and its
       check, or the Sent line, stay drawn. The toast speaks of the file or the save only, since those prices may be live.
       A send this press made and lost is said by its own step. */
    const fileOnly = holds.has(stamp) || wasSent
    const say = (trouble: FailedPress) => {
      if (!fileOnly || trouble.step === 'send') {
        setPressTroubles((all) => new Map(all).set(stamp, trouble))
        return
      }
      setPressTroubles((all) => without(all, stamp))
      const title =
        trouble.code === UNCONFIRMED_SAVE_CODE
          ? shipTroubleTitle(trouble.code)
          : trouble.code === 'answers_not_saved'
            ? 'Your answers could not be saved, so the file was not written.'
            : 'Banchi did not confirm the file.'
      /* OVER ANOTHER READ A FILE TOAST SAYS NOTHING: "the file" would be that read's. */
      if (markdownInHash() === stamp) toast({ kind: 'refusal', title })
    }
    if (book !== null && failedBook.current === book) {
      pushedOn.current = null
      setPush('idle')
      /* A SAVE THAT GOT NO ANSWER MAY HAVE COMMITTED, so the Send line does not say the answers could not be saved: it says what the save toast says (`shipTroubleTitle`). */
      say(
        failedUnconfirmed.current
          ? { code: UNCONFIRMED_SAVE_CODE, message: 'Nothing was sent.', press: push }
          : {
              code: 'answers_not_saved',
              message: 'Your answers could not be saved, so nothing was sent. The next keystroke tries the save again.',
              press: push,
            },
      )
      return
    }
    if (dirty || saving || inFlight.current) return
    const sending = push === 'sending'
    /* A price typed from here on is typed while this send is out (`spendTyped`). */
    if (sending) sendBegan()
    pressing.current = true
    pushedOn.current = null
    /* THE SERVER'S WORD ON EACH PRICE IT WOULD NOT TAKE is remembered with that price, so the count leaves the card out. */
    const offered = new Map(pushable.map((edit) => [edit.sku, edit.price]))
    const remember = (named: readonly PriceRow[]) => {
      const lasting = named.filter((row) => LASTING_REASONS.has(row.why))
      if (lasting.length === 0) return
      setSaidBack((all) => {
        const mine = new Map(all.get(stamp))
        for (const row of lasting) mine.set(row.sku, { ...row, price: row.price ?? offered.get(row.sku) ?? null })
        return new Map(all).set(stamp, mine)
      })
    }
    /* A CHANGED CARD THIS PRESS DOES NOT CARRY is said with what it came to, beside the cards the server named. */
    const passedOver = (named: readonly PriceRow[]): PriceRow[] => {
      const said = new Set(named.map((row) => row.sku))
      return changedCards(stamp).filter((card) => !said.has(card.sku) && staysOut(card.sku) !== null)
    }
    void (async () => {
      let step: 'write' | 'send' = 'write'
      let refused: readonly PriceRow[] = []
      setPressResult(null)
      /* A READ ALREADY PUBLISHED IS REFUSED BEFORE ANYTHING GOES, so a send of it that got no answer sent nothing. */
      let published = false
      /* A SEND OF THIS READ NOBODY CONFIRMED refuses this one, so a send that gets no answer carried no price. */
      let unconfirmed = false
      try {
        /* THE SAVED PRICES ARE READ AGAIN WHATEVER THE WRITE CAME TO (`afterWrite`, D73): the file's write is a corpus write. THE RECEIPT IS TAKEN INSIDE IT, so the re-read follows the receipt (`refreshCorpus`). */
        let filed = false
        const result = await afterWrite(async () => {
          const wrote = await applyMarkdown(stamp, {
            edits: pushable,
            revision: revision.current,
            write: true,
            kind: kind === '' ? undefined : kind,
            /* THE SKUS TYPED THIS VISIT, so the server never reads `earlier_lower` off a
               timestamp `stamp_answers` left in the past for an unchanged value. */
            typed: pushable.map((edit) => edit.sku).filter((sku) => typedHere.has(sku)),
          })
          /* THE DIGEST AN APPLY ANSWERS IS ONE THIS SCREEN WROTE ONLY WHEN IT WROTE (D86): `wrote: false` wrote no file, so neither the receipt nor the re-read after it takes one. */
          filed = wrote.wrote
          if (filed && wrote.revision) takeRevision(wrote.revision)
          return wrote
        }, (failed) => corpusKind(failed || !filed))
        published = result.published_at !== undefined
        unconfirmed = result.unconfirmed === true
        setFilesWritten((all) => (result.wrote ? new Map(all).set(stamp, fileKey(kind, pushable)) : without(all, stamp)))
        setPressTroubles((all) => without(all, stamp))
        if (fileOnly && !result.ok) {
          if (markdownInHash() === stamp) toast({ kind: 'refusal', title: 'The file could not be written.' })
        } else if (!result.ok) {
          const unwritten = result.console.trim().split('\n').slice(-1)[0] ?? ''
          setPressTroubles((all) => new Map(all).set(stamp, { unwritten, of: new Set(pushable.map(pairKey)) }))
        }
        refused = result.refused ?? []
        remember(refused)
        if (result.closed === 'published') void refreshList()
        /* A CARD THE OTHER WRITER HELD OR PRICED, OR A FILE THAT MOVED UNDER THE PRESS: the prices are read again with their
           digest, so what the screen shows is what the next press sends. */
        if (!result.wrote && (result.moved === true || refused.some((row) => row.why === 'held' || row.why === 'priced_after'))) {
          const changed = await takeStoredPrices()
          if (changed !== null) setChangedUnder((all) => new Map(all).set(stamp, new Set([...(all.get(stamp) ?? []), ...changed])))
        }
        if (sending && result.wrote) {
          /* A SEND THE SERVER FAILED MAY STILL HAVE GONE LIVE, so the worklist is read again; one that answered is followed by a whole load below. */
          step = 'send'
          const answer = await afterWrite(() => sendMarkdown(stamp), sendKind)
          const left = answer.left ?? []
          /* THE COUNT IS TCGPLAYER'S, never this screen's own list. */
          const { accepted: took, rows: sentRows } = answer.published
          setPublishedHere({ stamp, at: answer.published.published_at, took, of: sentRows })
          setSentOuts((all) => new Map(all).set(stamp, took))
          const leftSkus = new Set(left.map((one) => (one as { sku?: string }).sku))
          const inFile = new Set(result.skus ?? pushable.map((edit) => edit.sku))
          noteSent(
            pushable.filter((edit) => inFile.has(edit.sku) && !leftSkus.has(edit.sku)).map((edit) => ({ ...edit, was: askingOf.get(edit.sku) })),
            stamp,
          )
          setFilesWritten((all) => without(all, stamp))
          /* THE TYPED MARKS BELONG TO THE READ ON SCREEN, so only a send of its own prices clears them. */
          if (markdownInHash() === stamp) forgetTyped()
          reloadLatest.current()
          void refreshList()
          /* THE SEND LEFT A NEW RECEIPT, so an earlier check's result goes with the old one, and the new wait gets its timer. */
          void refreshLive()
          remember(left)
          const named = [...refused, ...left, ...passedOver([...refused, ...left])]
          if (named.length > 0 || took < sentRows) {
            const restAfter = answer.published.check_after ?? null
            setPressResult({ stamp, press: 'sending', wrote: true, took, of: sentRows, restAfter, rows: named })
          }
          toast({
            kind: 'ok',
            title: `${took} ${took === 1 ? 'price is' : 'prices are'} live`,
            /* NAMED BY ITS TIME: it can land over another read. */
            body: `Sent ${clockTime(answer.published.published_at)}. Banchi checks TCGplayer again after the wait.`,
          })
        } else {
          /* A PRESS NEVER ENDS WITH NOTHING ON SCREEN. */
          const named = result.wrote ? [...refused, ...passedOver(refused)] : refused
          if (named.length > 0 || (result.ok && !result.wrote) || result.moved === true) {
            setPressResult({ stamp, press: push, wrote: result.wrote, took: null, of: null, restAfter: null, rows: named, moved: result.moved })
          }
          /* Over another read this says nothing: its bar does not offer the file. */
          if (result.wrote && markdownInHash() === stamp) toast({ kind: 'ok', title: 'The file is written', body: 'Download it from the bar.' })
        }
      } catch (err) {
        const failed = describeFailure(err)
        const lost = step === 'send' && (failed.code === 'send_unknown' || sendGotNoAnswer(failed))
        /* A SEND THAT NAMES ITS ROWS (refused for a moved price or the floor, or left out) says each of them. */
        const data = failed.data as { left?: PriceRow[]; refused?: PriceRow[] } | undefined
        const named = step === 'send' ? [...(data?.refused ?? []), ...(data?.left ?? [])] : []
        const onHold = lost ? !published : step === 'send' && failed.code === 'send_held'
        /* A REFUSED SEND MAY HAVE REPLACED OR REMOVED THE RECEIPT TOO. A held one reads the status below, before its notice. */
        if (step === 'send' && !onHold) void refreshLive()
        /* ANOTHER PAGE PUBLISHED THIS READ: the list of reads and the table are read again, so Send goes off with no reload. */
        if (step === 'send' && (failed.code === 'already_published' || (lost && published))) {
          /* NO NEW READ STARTS OVER THE REFUSAL: these typed prices are kept, and the next one typed starts it. */
          readFor.current = typedHere
          void refreshList()
          reloadLatest.current()
        }
        if (lost && published) {
          say({ ...failed, code: 'already_published', kind: 'refusal', press: push, step })
        } else if (onHold) {
          /* TCGPLAYER MAY HAVE THESE PRICES, or an earlier send's. The status is read before the notice is drawn, as the Send card reads it. */
          const { checks, failure: checkFailure } = liveState()
          await refreshLive()
          /* `send_unknown` is an answer: this press pushed, whatever stood before it. */
          const carried = lost && (failed.code === 'send_unknown' || !unconfirmed)
          void refreshList()
          const staying = [...refused, ...named]
          setHolds((all) => new Map(all).set(stamp, { stamp, carried, failure: failed, checks, checkFailure, rows: [...staying, ...passedOver(staying)] }))
        } else if (named.length > 0 && !holds.has(stamp)) {
          remember(named)
          setPressResult({ stamp, press: 'sending', wrote: false, took: null, of: null, restAfter: null, rows: [...refused, ...named] })
        } else say({ ...failed, press: push, step })
      } finally {
        pressing.current = false
        setPush('idle')
      }
    })()
  }, [push, stamp, pushable, dirty, saving, book, kind, typedHere, takeRevision, holds, wasSent, refreshList, takeStoredPrices, forgetTyped, askingOf, changedCards, staysOut])

  /* THE HOLD ENDS WHEN A CHECK HAS ANSWERED AND THE STATUS READ AFTER IT SAYS THIS MARK-DOWN IS LIVE OR IS NOT. */
  useEffect(() => {
    const ended = [...holds.values()].flatMap((hold) => {
      const outcome = holdOutcome(hold, sends)
      return outcome === null ? [] : [{ hold, outcome }]
    })
    if (ended.length === 0) return
    setHolds((all) => {
      const next = new Map(all)
      for (const { hold } of ended) next.delete(hold.stamp)
      return next
    })
    /* A HOLD THAT ENDS ON ANOTHER READ SAYS NOTHING OVER THIS ONE: "these prices" would name this read's. */
    const elsewhere = (hold: SendHold) => stamp !== null && hold.stamp !== stamp
    for (const { hold, outcome } of ended) {
      if (outcome === 'live') {
        setSentOuts((all) => new Map(all).set(hold.stamp, null))
        setFilesWritten((all) => without(all, hold.stamp))
      }
      if (elsewhere(hold)) continue
      /* IT LEAVES BY ITSELF: a later hold would make it false. */
      if (outcome === 'not_live') {
        /* OVER THE ONE LIST (`stamp` null) no Send was ever off, and "these prices" would name its own. */
        if (stamp === null) continue
        /* A CHECK THAT COULD NOT READ WHAT WAS SENT proved nothing about these prices. */
        const unread = sends.status?.markdown_outcomes?.some((one) => one.stamp === hold.stamp && one.unread) === true
        toast(
          unread
            ? { kind: 'refusal', title: 'Banchi could not tell if these prices went live', body: 'Check them on TCGplayer. Send is on again.', ttlMs: 8000 }
            : { kind: 'refusal', title: 'These prices did not go live', body: 'Send is on again.', ttlMs: 8000 },
        )
        continue
      }
      /* THE CARDS THE PRESS NAMED AS STAYING are said once the hold that covered them is gone. */
      if (hold.rows.length > 0) {
        setPressResult({ stamp: hold.stamp, press: 'sending', wrote: true, took: null, of: null, restAfter: null, rows: hold.rows, settled: true })
      }
      /* NO COUNT: the server may have left rows out of the file, and the status names none. */
      toast({ kind: 'ok', title: 'The prices in that send are live' })
    }
    const live = ended.filter(({ outcome }) => outcome === 'live')
    /* THE TYPED MARKS BELONG TO THE READ ON SCREEN, so only a send of its own prices clears them. */
    if (live.some(({ hold }) => hold.stamp === stamp && hold.carried)) forgetTyped()
    if (live.length > 0) {
      void load(picked, hashStamp)
      void refreshList()
    }
  }, [holds, sends, stamp, load, picked, hashStamp, refreshList, forgetTyped])

  const sendHold = stamp === null ? null : (holds.get(stamp) ?? null)
  const sendHeld = sendHold !== null
  /* THIS VISIT'S HELD PRESS SAYS IT, AND SO DOES THE READ'S OWN RECEIPT AFTER A RELOAD. */
  const unrecorded = saysBanchi(sendHold?.failure) || readPushed?.unknown?.silent === 'banchi'
  /* WHAT THE PRESS WOULD CARRY: nothing of a read that was sent, whatever is typed since. The apply is still asked about a
     price it will refuse, so that the refusal is written down and named; the count leaves it out (`staysOut`). */
  const going = wasSent ? [] : pushable.filter((edit) => staysOut(edit.sku) === null)
  /* This visit's count leaves out what its send left out. */
  const sentCount = (stamp === null ? null : sentOuts.get(stamp)) ?? (publishedCount || null)
  const ridesGoing = earlierRides.filter((row) => going.some((edit) => edit.sku === row.sku))
  /* A HELD SEND CLOSES THE READ TOO: nothing is written over its file (`cli/cmd_reprice.py`). */
  const word = stamp === null ? undefined : sends.status?.markdowns?.[stamp]
  const recordHeld = Boolean(readPushed?.unknown && !readPushed.unknown.resolved)
  const heldRead = push === 'idle' && publishedAt === null && (sendHeld || recordHeld || word === 'unknown' || word === 'sending')
  const closed: 'published' | 'held' | null = publishedAt !== null ? 'published' : heldRead ? 'held' : null
  const stagedHeld = readPushed?.unknown?.staged === true
  /* A SEND ANOTHER PAGE STARTED OR LEFT UNCONFIRMED (a reload, a second tab) IS FOLLOWED TO ITS END: once the status says
     it landed or did not, the list of reads and the rows are read again. A list that holds a read the status has settled is
     older than the status and keeps the read closed, so it is read again too. */
  const following = useRef<string | null>(null)
  useEffect(() => {
    if (stamp === null || word === undefined) return
    if (word === 'sending' || word === 'unknown') {
      if (push === 'idle' && !sendHeld) following.current = stamp
      return
    }
    const followed = following.current === stamp
    if (!followed && !recordHeld) return
    following.current = null
    void refreshList()
    if (followed) void load(picked, hashStamp)
  }, [word, stamp, recordHeld, push, sendHeld, refreshList, load, picked, hashStamp])
  /* The hold now drawn, read after a check's wait: a person who left it gets no toast for it. */
  const drawnHold = useRef<SendHold | null>(null)
  useEffect(() => {
    drawnHold.current = sendHold
    return () => {
      drawnHold.current = null
      dismissStaysOff()
    }
  }, [sendHold, dismissStaysOff])
  /* A CHECK THAT FAILED, OR SENDS THAT COULD NOT BE READ: nothing now says a check will follow. */
  const checkFailed = sendHold !== null && (sends.unread !== null || (sends.failure !== null && sends.failure !== sendHold.checkFailure))
  /** Check What Is Live never sends. A check that settles the send is answered by the effect above; any other answer is said here. */
  const checkHeld = async () => {
    await runLiveCheck(true)
    const now = liveState()
    if (sendHold === null || drawnHold.current !== sendHold || holdOutcome(sendHold, now) !== null) return
    dismissStaysOff()
    const stays = (title: string, body?: string) => {
      staysOffToast.current = toast({ kind: 'refusal', title, body })
    }
    if (now.failure !== null) stays('Banchi could not check what is live at TCGplayer.', 'Send stays off.')
    else if (now.unread !== null) stays('Could not read your last sends, so Send stays off.')
    else if (markdownOutcome(now.status, sendHold.stamp) === null) stays(unrecorded ? 'The check has not settled these prices yet.' : 'TCGplayer has not confirmed these prices yet.', 'Send stays off until it does.')
  }

  /* A NEW WRITE IS OWED THE MOMENT A PRICE MOVES, so a read offers its file only while a write now would hold the same. */
  const wroteUpload = stamp !== null && filesWritten.get(stamp) === fileKey(kind, pushable)

  const held = useMemo(() => rows.filter((sku) => isWithheld(answerFor(sku))), [rows, answerFor])
  /** The press counts the rows it draws: a lens or a kind pick stays on through the press, so the held rows under it are all it can promise. */
  const heldUnderChips = useMemo(() => held.filter((row) => chipKeeps(row.sku)), [held, chipKeeps])

  /* THE HOLDS THE STORE ALREADY HAD: only these rows are filed behind the one kept-off press. They are read in the render that
     reads the load, so a stored hold is never drawn in a group, not for one commit. A hold taken later keeps its row where it is (D313). */
  const storedHolds = useMemo(
    () => new Set(book === null ? [] : partitioned.filter((row) => isWithheld(answerFor(row))).map((row) => row.sku)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taken once per load: a later write is not a stored hold
    [loadKey, book === null],
  )
  /* A RELEASE DROPS ITS ROW FROM THEM, so a hold taken again this visit keeps the row where it is. */
  const [released, setReleased] = useState<{ of: ReadonlySet<string>; skus: ReadonlySet<string> }>({ of: new Set(), skus: new Set() })
  useEffect(() => {
    const now = new Set(partitioned.filter((row) => isWithheld(answerFor(row))).map((row) => row.sku))
    setReleased((was) => {
      const base = was.of === storedHolds ? was.skus : new Set<string>()
      const gone = [...storedHolds].filter((sku) => !now.has(sku) && !base.has(sku))
      return gone.length === 0 && was.of === storedHolds ? was : { of: storedHolds, skus: new Set([...base, ...gone]) }
    })
  }, [partitioned, answerFor, storedHolds])
  const keptAtLoad = useMemo(
    () => (released.of === storedHolds ? new Set([...storedHolds].filter((sku) => !released.skus.has(sku))) : storedHolds),
    [storedHolds, released],
  )

  /* F3: THE VIEW'S OWN FILTERS. Search, sort and the facets live in the URL (`?q=`, `?sort=`, `?game=`),
     narrow what is DRAWN and touch nothing else: Send, the presets and the counts read every row. */
  const [query, setQuery] = useViewParam('q')
  /* NO RANGE SORT WHERE THE COLUMN IS NOT DRAWN: it is not offered, and one carried in the URL reads as the default order. */
  const sortOptions = useMemo(() => (rangeOn ? SORT_OPTIONS : SORT_OPTIONS.filter((option) => option.key !== 'range')), [rangeOn])
  const [sort, setSort] = useSortParam<PricingSortKey>(SORT_AT_REST, { options: sortOptions })
  const facetShape = useMemo<readonly FilterFacet[]>(() => {
    const games = [...new Set(rows.map((row) => row.game))].filter((game) => game !== '').sort()
    const sets = [...new Set(rows.map((row) => row.set_name))].filter((name) => name !== '').sort((a, b) => a.localeCompare(b))
    return [
      ...(games.length > 1 ? [{ key: 'game', label: 'Game', options: games.map((game) => ({ value: game, label: gameLabel(game) })) }] : []),
      ...(sets.length > 0 ? [{ key: 'set', label: 'Set', options: sets.map((name) => ({ value: name, label: name })) }] : []),
      { key: 'band', label: 'Market price', options: BANDS.map(({ value, label, text }) => ({ value, label, text })) },
      { key: 'need', label: 'Price', options: [{ value: 'none', label: 'No price yet' }] },
    ]
  }, [rows])
  const [facetPicks, setFacetPicks] = useFacetParams(facetShape)
  /* "PRICE THEM" SHOWS THE ROWS ITS COUNT NAMED, as they were at the press: a price typed there moves no row (D313). A
     link that carries the pick and no press shows the rows the load found. */
  const [needShown, setNeedShown] = useState<ReadonlySet<string> | null>(null)
  const facetOf = useCallback(
    (row: MergedSku, key: string): string => (key === 'need' ? ((needShown ?? unpricedAtLoad).has(row.sku) ? 'none' : 'priced') : facetValueOf(row, key)),
    [needShown, unpricedAtLoad],
  )
  /** Near name for a search that found nothing: the kit's one browser copy over the list's names (D271). */
  const nearName = useMemo(() => (query.trim() === '' ? null : didYouMean(query, new Set(rows.map((row) => row.name)))), [rows, query])
  const keepRow = useCallback(
    (row: MergedSku) =>
      chipKeeps(row.sku) &&
      (!filterHeld || isWithheld(answerFor(row))) &&
      matchQuery(query, { text: [row.name, row.set_name, gameLabel(row.game), row.condition], numbers: [row.row['Number']], skus: [row.sku] }),
    [chipKeeps, filterHeld, answerFor, query],
  )
  /** The facets, each option counted under the OTHER picks and the search; a band nothing is in is not offered, and
   *  "No price yet" is offered only while it is picked ("Price Them" is its way in). */
  const facets = useMemo(
    () =>
      countFacets(rows, facetShape, facetPicks, facetOf, keepRow)
        .filter((facet) => facet.key !== 'need' || (facetPicks.need ?? []).length > 0)
        .map((facet) =>
          facet.key === 'band'
            ? { ...facet, options: facet.options.filter((option) => (option.count ?? 0) > 0 || (facetPicks.band ?? []).includes(option.value)) }
            : facet,
        ),
    [rows, facetShape, facetPicks, facetOf, keepRow],
  )
  const filtering = query.trim() !== '' || Object.values(facetPicks).some((values) => values.length > 0) || filterHeld

  /** The bar's figures: what a write would put in the file, and what stays back. */
  const progress = useMemo(() => {
    let closed = 0
    let outCopies = 0
    let byHand = 0
    for (const row of rows) {
      const standing = answerFor(row)
      if (row.at_cap) {
        closed += 1
        continue
      }
      if (isWithheld(standing)) continue
      /* THE ONE ROW RULE HOME ALSO READS (`standing.ts:rowShare`): a row with no price and no
         answer is left out of the send, so it is never among the ready copies (Q3). */
      const share = shareOf(row, standing)
      if (share.needsPrice) continue
      const asked = askedFor(row)
      /* A row with no copy to send draws no Qty field, so it holds no typed quantity that can be seen. */
      if (asked !== undefined && share.ready > 0) byHand += 1
      const going = asked === undefined ? share.ready : Math.min(asked, share.ready)
      if (going === 0) continue
      outCopies += going
    }
    return { closed, outCopies, byHand }
  }, [rows, answerFor, askedFor, shareOf])

  /* ROWS WITH NO MARKET PRICE AND NO ANSWER: they stay on the list and stay out of a send (Q3,
     D86: a missing price is unknown, not low). Counted off the rows, which is what is drawn. */
  const needsPrice = rows.filter(owesPrice).length
  /** The rows the send leaves behind for want of a price: each has copies to add. */
  const behind = rows.filter((row) => row.add_to_quantity > 0 && owesPrice(row))

  /* THE MIXED SEND'S PRICE CHANGES (the owner's ruling, 2026-09-24: "Allow mixed"). A row this
     press adds no copy of, already live, whose TYPED price is not the live one. The server
     applies `pipeline/sendguard.py:price_changes` against a fresh read; this only gives the
     press its words. */
  const addsNoCopy = useCallback((row: PricingSku) => row.at_cap || row.add_to_quantity === 0 || askedFor(row) === 0, [askedFor])
  /** A kept suggestion on a run row, named to the server as one, so every check on a suggestion runs on it. */
  const keptChange = useCallback(
    (row: PricingSku, price: string, was: string | null): PriceChange => ({
      sku: row.sku,
      price,
      was,
      source: 'suggested',
      ...(liveBySku.get(row.sku)?.group === 'needs_you' ? { ticked: true } : {}),
    }),
    [liveBySku],
  )
  const priceChanges = useMemo(() => {
    const out: PriceChange[] = []
    if (source.kind !== 'run') return out
    for (const row of rows) {
      /* A LISTED ROW'S PRICE IS NAMED ONCE, IN `listedChanges`. */
      if (listed.has(row.sku) || typedBox(row)?.on === false) continue
      const offered = offerPrice(row)
      if (offered === null && !typedHere.has(row.sku)) continue
      const typed = offered ?? answerFor(row)
      if (typeof typed !== 'string') continue
      const now = liveOf(row)
      if (!addsNoCopy(row) || now.copies <= 0) continue
      if (now.price !== null && Number(typed) === Number(now.price)) continue
      out.push(offered === null ? { sku: row.sku, price: typed, was: now.price } : keptChange(row, typed, now.price))
    }
    return out
  }, [rows, listed, typedBox, answerFor, offerPrice, addsNoCopy, typedHere, source.kind, keptChange])
  /* THE KEPT SUGGESTIONS THAT RIDE WITH NEW COPIES. The button already names their copies and their moves, so they
     are counted nowhere: they only travel with the press. */
  const carried = useMemo(
    () =>
      rows.flatMap((row) => {
        const price = offerPrice(row)
        return price === null || addsNoCopy(row) ? [] : [keptChange(row, price, liveOf(row).price)]
      }),
    [rows, offerPrice, addsNoCopy, keptChange],
  )

  /* THE PRICE CHANGES ON LIVE LISTINGS THIS PRESS CARRIES: each kept suggestion, and each price typed on
     a listing that is not the one TCGplayer holds. A typed price on a suggested row goes as typed, never
     as the suggestion. A held or locked row goes nowhere. The server rebuilds each suggestion and holds
     it to the owner's limit; this only names what the button counts. */
  const listedChanges = useMemo(() => {
    const out: PriceChange[] = []
    for (const row of rows) {
      const one = listed.get(row.sku)
      if (one === undefined || source.locked(row.sku) !== null) continue
      const standing = answerFor(row)
      if (isWithheld(standing)) continue
      const was = moneyField(one.asking)
      if (typeof standing === 'string' && standing.trim() !== '') {
        if (boxOff(row.sku)) continue
        const price = moneyField(standing) ?? standing.trim()
        if (centsOf(price) !== centsOf(one.asking)) out.push({ sku: row.sku, price, was })
        continue
      }
      const suggested = moneyField(one.price)
      /* A TICKED ROW UNDER NEEDS YOU CARRIES ITS TICK: it may sit past the owner's limit, and the tick is how the server knows the owner said yes. */
      if (one.source === 'Suggested' && suggested !== null && tickedOf(row.sku)) {
        out.push({ sku: row.sku, price: suggested, was, source: 'suggested', ...(one.group === 'needs_you' ? { ticked: true } : {}) })
      }
    }
    return out
  }, [rows, listed, source, answerFor, tickedOf, boxOff])

  useEffect(() => {
    latestRows.current = rows
  }, [rows])

  /* EVERY PRICE CHANGE THE PRESS NAMES: the run rows' and the live listings'. One named as having no file at these batches is
     left out of the press, and is said to be. */
  const noFileHere = noFile.batches === batchesKey([...picked]) ? noFile.skus : NO_FILE.skus
  const changes = useMemo(() => [...priceChanges, ...listedChanges].filter((change) => !noFileHere.has(change.sku)), [priceChanges, listedChanges, noFileHere])
  const leftOut = useMemo(
    () =>
      [...priceChanges, ...listedChanges].flatMap((change) => {
        const why = noFileHere.get(change.sku)
        return why === undefined ? [] : [{ ...change, why }]
      }),
    [priceChanges, listedChanges, noFileHere],
  )

  /* THE SEND BAR'S FIGURES, as the mockup's `tally` counts them, in whole cents: new copies at their price,
     live prices that rise or fall, and new copies at a price the owner typed. A copy waiting on a tick, a kept-off
     copy and a copy with no price are not in it. Only the one list has them. */
  const figures = useMemo(() => {
    const t = { fresh: 0, freshCents: 0, up: 0, upCents: 0, down: 0, downCents: 0, typed: 0, typedCents: 0 }
    if (source.kind !== 'run' || !oneList) return null
    for (const row of rows) {
      if (listed.has(row.sku) || row.at_cap) continue
      const standing = answerFor(row)
      if (isWithheld(standing)) continue
      const share = shareOf(row, standing)
      if (share.needsPrice) continue
      const asked = askedFor(row)
      const going = asked === undefined ? share.ready : Math.min(asked, share.ready)
      if (going <= 0) continue
      const offered = offerPrice(row)
      const price = centsOf(offered ?? (typeof standing === 'string' ? (moneyField(standing) ?? standing) : suggestionFor(row))) ?? 0
      /* TYPED BY HIM THIS VISIT. A price saved before it goes at its figure and is not counted as his typing. */
      if (offered === null && typeof standing === 'string' && typedHere.has(row.sku)) {
        t.typed += going
        t.typedCents += going * price
      } else {
        t.fresh += going
        t.freshCents += going * price
      }
    }
    /* EVERY PRICE CHANGE IS A RISE OR A FALL, typed or suggested, so the parts add up to the headline. One with no
       live price to compare counts as a rise and adds no dollars. */
    for (const change of changes) {
      const price = centsOf(change.price) ?? 0
      const before = centsOf(change.was)
      if (before !== null && price < before) {
        t.down += 1
        t.downCents += before - price
      } else {
        t.up += 1
        if (before !== null) t.upCents += price - before
      }
    }
    return t
  }, [source.kind, oneList, listed, rows, answerFor, offerPrice, askedFor, shareOf, suggestionFor, changes, typedHere])

  /* THE LIVE COPIES A LISTING ROW MOVES (the owner's ruling, round 7): a new copy of a card
     already live carries the stored price, and the live copies move with it. */
  const liveMoves = useMemo(() => {
    const out: LiveMove[] = []
    if (source.kind !== 'run') return out
    for (const row of rows) {
      if (row.at_cap) continue
      const asked = askedFor(row)
      const going = asked === undefined ? row.add_to_quantity : Math.min(asked, row.add_to_quantity)
      if (going <= 0) continue
      const standing = answerFor(row)
      if (isWithheld(standing)) continue
      const price = offerPrice(row) ?? (typeof standing === 'string' ? standing : suggestionFor(row))
      const now = liveOf(row)
      if (price === '' || now.copies <= 0) continue
      if (now.price !== null && Number(price) === Number(now.price)) continue
      out.push({ sku: row.sku, name: row.name, copies: now.copies, price, was: now.price })
    }
    return out
  }, [rows, answerFor, offerPrice, askedFor, suggestionFor, source.kind])

  /* THE ASKING PRICE EACH ROW SHOWS, TAKEN WHEN THE SORT IS CHOSEN AND ONCE PER LOAD (D181): nothing typed, saved or
     read again after that re-ranks a row. It is taken over every row, so a chip that draws more rows finds theirs.
     Withheld and locked rows show none. */
  const askingAtSort = useMemo(() => {
    const by = new Map<string, number | null>()
    if (sort.key !== 'asking') return by
    for (const row of partitioned) {
      const standing = savedOn(row) ?? answerFor(row)
      by.set(
        row.sku,
        source.locked(row.sku) !== null || isWithheld(standing)
          ? null
          : typeof standing === 'string'
            ? centsOf(standing)
            : centsOf(source.proposes ? suggestionFor(row) : (row.snap.now ?? suggestionFor(row))),
      )
    }
    return by
    // eslint-disable-next-line react-hooks/exhaustive-deps -- frozen on purpose: only the sort and the load re-take it
  }, [sort.key, sort.dir, loadKey])

  /* THE LIST AS DRAWN: arrival order, needs-you on top. A row the arrival did not see (a later
     re-partition cannot add one, but a reload race could) goes last rather than vanishing. */
  const drawn = useMemo(() => {
    const order = arrival?.order ?? new Map<string, number>()
    const shown = filterRows(rows, facetShape, facetPicks, facetOf, keepRow)
    const place = (row: MergedSku) => order.get(row.sku) ?? Number.MAX_SAFE_INTEGER
    /* A SORT ORDERS WITHIN EACH GROUP, never across them: the rows that need the owner stay on top
       (D277). A row with no market price goes last in both directions; ties keep arrival order. */
    const sortCents = (row: MergedSku): number | null => {
      if (sort.key === 'low') return cents(row.snap.low)
      if (sort.key === 'asking') return askingAtSort.get(row.sku) ?? null
      if (sort.key === 'range') {
        const range = rangeOf(saved, row.sku, null)
        return typeof range === 'object' && range !== null ? Math.round(range.high * 100) : null
      }
      return cents(row.snap.market)
    }
    const by = (a: MergedSku, b: MergedSku): number => {
      if (sort.key === 'name') return a.name.localeCompare(b.name) * (sort.dir === 'asc' ? 1 : -1)
      const [ca, cb] = [sortCents(a), sortCents(b)]
      if (ca === null || cb === null) return ca === cb ? 0 : ca === null ? 1 : -1
      return (ca - cb) * (sort.dir === 'asc' ? 1 : -1)
    }
    /* IN THE DEFAULT ORDER A ROW WHOSE COPIES HAVE ALL LEFT THE BOX SITS BELOW THE REST of its group
       (spec 7b-29), AS THE LOAD FOUND IT: a re-read that finds the last copy pulled moves no row (D313, D181).
       A header sort ignores it; no `on_hand` figure means nothing sinks. */
    const sunk = (row: MergedSku) => (arrival?.key === loadKey ? arrival.sunk.has(row.sku) : row.on_hand === 0)
    const gone = (row: MergedSku) => (sort.key === 'arranged' && sunk(row) ? 1 : 0)
    const sorted = [...shown].sort(
      (a, b) => gone(a) - gone(b) || (sort.key === 'arranged' ? 0 : by(a, b)) || place(a) - place(b),
    )
    const needs: MergedSku[] = []
    const ready: MergedSku[] = []
    const suggested: MergedSku[] = []
    const kept: MergedSku[] = []
    const closed = new Map<string, MergedSku[]>()
    for (const row of sorted) {
      /* A KEPT-OFF ROW IS UNDER NO "ANSWER IT IN REVIEW" HEADING: no answer there sends it. A row held for a disputed read takes its
         heading as it stands, since a send changes its next step. So does a row under a heading whose held card a send has put in
         Review, which may count no held copy: its line also says another thing. Any other keeps the heading of its load. */
      const heldRead = (row.held_for_read_copies ?? 0) > 0
      const queued = toQueueAtLoad?.has(row.sku) === true && row.held_to_queue === false && (whyAtLoad?.get(row.sku) ?? null) !== null
      const why =
        heldRead && keptAtLoad.has(row.sku) ? null
        : !heldRead && !queued && whyAtLoad?.has(row.sku) ? (whyAtLoad.get(row.sku) ?? null)
        : groupOf(row, listed.get(row.sku))
      if (why !== null) {
        const group = closed.get(why)
        if (group === undefined) closed.set(why, [row])
        else group.push(row)
      } else if (isWithheld(answerFor(row)) && (filterHeld || keptAtLoad.has(row.sku))) {
        /* A ROW KEPT OFF BEFORE THIS LOAD IS IN NONE OF THE THREE GROUPS (list-notes item 12): it draws only behind the one press, in a group of its own. */
        if (filterHeld) kept.push(row)
      } else {
        /* THE SERVER'S WORD ON THE GROUP, never worked out here, AS IT STOOD AT THE LOAD (D313, `filedGroup`). */
        const group = groupAtLoad?.get(row.sku) ?? filedGroup(row, offeredAtLoad.has(row.sku) ? liveBySku.get(row.sku) : undefined)
        if (group === 'needs_you') needs.push(row)
        else if (group === 'suggested') suggested.push(row)
        else ready.push(row)
      }
    }
    /* THE THREE GROUPS IN THE SPEC'S ORDER, each named for what the owner does there. An empty one still
       draws, with its count of 0 and its sentence. A heading is Chicago Title Case (docs/DESIGN.md R5). */
    const groups: { head: string; rows: MergedSku[]; lede?: string }[] = filterHeld
      ? [{ head: titleCase('Kept off', true), lede: 'No send lists these. Release one to put it back.', rows: kept }]
      : [
          { head: titleCase('Needs you', true), lede: needsYouLede(needs, listed, answerFor, sentAtLoad), rows: needs },
          { head: titleCase('Suggested changes', true), lede: 'Ticked rows and prices typed on this visit go. New copies go too, unless you untick a price you typed.', rows: suggested },
          { head: titleCase('Going at the rule', true), lede: 'New copies go at your rule, the floor or a price you chose.', rows: ready },
        ]
    /* THE SERVER'S SENTENCE, VERBATIM (D59): the client never composes a reason. */
    for (const [why, group] of closed) groups.push({ head: why, rows: group })
    return groups
  }, [arrival, loadKey, rows, facetShape, facetPicks, facetOf, keepRow, sort, saved, askingAtSort, filterHeld, answerFor, keptAtLoad, listed, offeredAtLoad, liveBySku, groupAtLoad, sentAtLoad, whyAtLoad, toQueueAtLoad])

  const order = useMemo(() => drawn.flatMap((group) => group.rows.map((row) => row.sku)), [drawn])

  /* THE HISTORY CARD (spec 9c): a price field taking focus opens it on that row, and it stays open while focus
     is anywhere in `.pricing-list`. Its state lives in `PricingFloat`, so moving it re-renders the card alone. */
  const floatOpener = useRef<FloatOpener>(null)
  const setFloat = useCallback((open: FloatOpen | null) => floatOpener.current?.(open), [])

  const move = useCallback(
    (sku: string, by: number) => {
      const at = order.indexOf(sku)
      const next = order[at + by]
      if (next === undefined) return
      const field = inputs.current.get(next)
      field?.focus()
      field?.select()
      field?.scrollIntoView({ block: 'nearest' })
    },
    [order],
  )

  /** Whether a tick stands on this listing, pressed this visit or kept by the server. */
  const keptOn = useCallback(
    (sku: string): boolean => listedTicks[sku]?.on ?? (!listedDropped.has(sku) && listed.get(sku)?.ticked === true),
    [listedTicks, listedDropped, listed],
  )
  /** The Send box goes back to its group's start, and the server forgets its tick. */
  const dropTick = useCallback((sku: PricingSku) => {
    setListedTicks((held) => {
      const next = { ...held }
      delete next[sku.sku]
      return next
    })
    setListedDropped((held) => new Set(held).add(sku.sku))
    forgetOff(sku.sku)
    /* A tick the server still holds would come back on this row, so a failure is said, like a press that failed. */
    writeTicks({}, [sku.sku], (err) => {
      const trouble = describeFailure(err)
      if (trouble.code === 'demo_read_only') return
      /* A 5xx or a lost connection may still have cleared the tick, so the toast names the Send box and says what the send follows. */
      if (gotNoAnswer(err)) {
        toast({
          kind: 'refusal',
          tone: failureTone(trouble),
          title: `The store did not confirm the Send box for ${sku.name}`,
          body: 'This send follows the box as shown. On your next visit, the box may show its earlier setting.',
        })
        return
      }
      toast({ ...refusalToast(err, `Tick not cleared for ${sku.name}`) })
    })
  }, [writeTicks, forgetOff])

  /* A PRICE TYPED WHILE NO BATCH HELD ITS CARD IS SAVED ONCE ONE DOES (D273), because the send refuses a price for such
     a card that the store was not given (`not_saved`). A price or a hold that another writer saved since wins, and the
     typed one goes. It stays owed until the save lands. */
  useEffect(() => {
    if (book === null) return
    const saves: { sku: string; price: string; channel: 'price' | 'unknown' }[] = []
    for (const row of work?.skus ?? []) {
      const one = typedMarks[row.sku]
      if (one?.owed === undefined) continue
      const stored = book.skus?.[row.sku]?.value
      const figure = typeof stored === 'string' && !isWithheld(stored) ? centsOf(stored) : null
      if (figure !== null && figure === centsOf(one.price)) {
        if (!dirty && !saving) savedTyped(row.sku)
      } else if (stored === undefined || (figure !== null && figure === centsOf(one.owed.over))) {
        saves.push({ sku: row.sku, price: one.price, channel: targetOf(row.bucket) === 'no_market_data' ? 'unknown' : 'price' })
        if (keptOn(row.sku)) dropTick(row)
      } else dropTyped([row.sku])
    }
    if (saves.length === 0) return
    setBook((current) => (current === null ? current : saves.reduce((next, one) => setAnswer(next, one.sku, one.price, one.channel), current)))
  }, [book, work, typedMarks, dirty, saving, keptOn, dropTick])

  const commit = useCallback(
    (sku: PricingSku, raw: string) => {
      if (!touched.current.has(sku.sku)) return
      let text = raw.trim()
      /* TEXT WITH NO DIGIT IS NOT A PRICE: the price that stood comes back and nothing is written. */
      if (text !== '' && !/\d/.test(text)) {
        const input = inputs.current.get(sku.sku)
        if (input) input.value = boxOf(sku)
        setNote({ sku: sku.sku, text: `\u201c${text}\u201d is not a price` })
        touched.current.delete(sku.sku)
        return
      }
      /* ON THE LIVE TAB A TYPED PRICE IS KEPT TO THE CENT (D221): `17.5` is written, shown
         and sent as `17.50`, so the field shows exactly what the press sends. */
      if ((source.kind === 'markdown' || isListed(sku.sku)) && text !== '') {
        text = moneyField(text) ?? text
        const input = inputs.current.get(sku.sku)
        if (input && input.value !== text) input.value = text
      }
      if (isListed(sku.sku)) {
        /* A PRICE TYPED ON A LIVE LISTING RIDES THE NEXT SEND. A live listing alone saves it nowhere: it is a change
           to what TCGplayer holds, not an answer for a card still to be listed. A run row saves it as well, because
           the send refuses a price for a card a run holds that the store was not given (`not_saved`). */
        const ticked = keptOn(sku.sku)
        const had = typedNow()[sku.sku] !== undefined
        if (backed.has(sku.sku)) {
          if (savedPrice(sku.sku) !== null) setTypedOverSaved((held) => new Set(held).add(sku.sku))
          if (text !== '') write(sku.sku, sku.bucket, text)
          else if (had || savedOn(sku) !== null) write(sku.sku, sku.bucket, undefined)
        }
        /* AFTER THE WRITE, whose Undo keeps what was typed before. */
        const stored = book?.skus?.[sku.sku]?.value
        if (text === '') dropTyped([sku.sku])
        else typePrice(sku.sku, text, moneyField(listed.get(sku.sku)?.asking), !backed.has(sku.sku), typeof stored === 'string' ? stored : null, true)
        /* CLEARING THE PRICE TYPED OVER A SUGGESTION TAKES THE KEPT TICK WITH IT. So does a price typed on a card a run
           holds, over a ticked box: the saved price would else be hidden under the suggestion on the next visit. */
        if (text === '' ? had : (backed.has(sku.sku) && ticked) || boxOff(sku.sku)) dropTick(sku)
        /* A HAND EDIT TICKS THE ROW AGAIN: an untick pressed before the price was typed does not hold it. */
        if (text !== '') {
          setListedTicks((held) => {
            const { [sku.sku]: _was, ...rest } = held
            return rest
          })
        }
      } else if (text !== '' || book?.skus?.[sku.sku] !== undefined) {
        /* A HAND EDIT TICKS THE ROW AGAIN. */
        const off = unticked.has(sku.sku) || listedTicks[sku.sku]?.on === false
        write(sku.sku, sku.bucket, text === '' ? undefined : text)
        if (text !== '' && off) pressOff(sku, true)
      }
      /* AN ERASED BOX IS AN ANSWER: the typed price goes, and the box shows what goes in its place. */
      const input = inputs.current.get(sku.sku)
      if (text === '' && input) input.value = source.proposes ? (offerPrice(sku) ?? suggestionFor(sku)) : ''
      touched.current.delete(sku.sku)
    },
    [write, book, source, offerPrice, suggestionFor, boxOf, isListed, listed, backed, savedOn, savedPrice, keptOn, dropTick, boxOff, unticked, listedTicks, pressOff],
  )

  const snap = useCallback((sku: PricingSku, field: keyof PricingSku['snap']) => {
    const value = sku.snap[field]
    const input = inputs.current.get(sku.sku)
    if (value === null) {
      const says = SNAPS.find((row) => row.field === field)?.says ?? (field === 'now' ? 'asking' : field)
      setNote({ sku: sku.sku, text: `No ${says} price on this row` })
      return
    }
    if (input) {
      input.value = moneyField(value) ?? value
      flash(input)
    }
    touched.current.set(sku.sku, true)
    setNote(null)
  }, [])

  /** ONE BULK PRESS IS ONE ENTRY ON THE UNDO STACK (`writeMany`), so `U`, the toolbar and the receipt's Undo take back
   *  this press and never an older change. */
  const writeBulk = useCallback(
    (moving: readonly { row: PricingSku; price: string }[], title: string, body: string) => {
      const id = writeMany(moving.map(({ row, price }) => ({ sku: row.sku, bucket: row.bucket, value: price, channel: 'price' as const })))
      for (const { row, price } of moving) {
        touched.current.delete(row.sku)
        const input = inputs.current.get(row.sku)
        if (!input) continue
        input.value = price
        flash(input)
      }
      toastOfUndo.current.set(id, toast({ kind: 'receipt', title, body, action: { label: 'Undo', onPress: () => undoByIdRef.current(id) } }))
    },
    [writeMany],
  )

  /** A preset writes `rule`/`basis` and NO override on a run (the send prices the unanswered
   *  rows by it). On the Live tab it writes answers, only on rows nobody answered, with one undo. */
  const applyPreset = useCallback(
    (key: string) => {
      if (table === null) return
      const chosen = PRESETS.find((row) => row.key === key)
      if (chosen === undefined) return
      const missing = (source.proposes ? copyRows : rows).filter((row) => row.presets[key] === null)
      if (source.proposes) {
        if (book?.policy?.rule !== chosen.rule || book?.policy?.basis !== chosen.basis) {
          recordUndo(
            { kind: 'rule', before: { rule: book?.policy?.rule, basis: book?.policy?.basis } },
            'Pricing rule changed',
            `${chosen.says}.`,
          )
        }
        setBook((current) =>
          current === null ? current : { ...current, policy: { ...current.policy, rule: chosen.rule, basis: chosen.basis } },
        )
        for (const row of copyRows) {
          const input = inputs.current.get(row.sku)
          if (input && !fieldFollows(row.sku) && priceAnswer(row) === undefined && row.bucket !== 'sub_threshold') {
            const next = row.presets[key] ?? ''
            if (input.value !== next) {
              input.value = next
              flash(input)
            }
          }
        }
        /* A CARD THE NEW RULE CANNOT PRICE LOSES ITS PRICE AND DROPS OUT OF THE SEND. A typed price, a hold and the floor's
           half do not go by the rule, so they are not counted. */
        const dropped = missing.filter((row) => {
          const answer = priceAnswer(row)
          return row.add_to_quantity > 0 && row.bucket !== 'sub_threshold' && typeof answer !== 'string' && !isWithheld(answer)
        }).length
        setNote(
          dropped === 0
            ? null
            : {
                sku: '',
                text: `${dropped} ${dropped === 1 ? 'card has' : 'cards have'} no price under this rule and ${dropped === 1 ? 'is' : 'are'} not in the next send.`,
              },
        )
        return
      }
      const moving = rows.filter(
        (row) => source.locked(row.sku) === null && answerFor(row) === undefined && typeof row.presets[key] === 'string',
      )
      if (moving.length === 0) {
        setNote({ sku: '', text: 'No row you have not answered has a price in that column.' })
        return
      }
      writeBulk(
        moving.map((row) => ({ row, price: row.presets[key] as string })),
        `${moving.length} ${moving.length === 1 ? 'row' : 'rows'} priced, ${chosen.label}`,
        missing.length === 0 ? 'Every row you had not answered.' : `${missing.length} ${missing.length === 1 ? 'has' : 'have'} no price in that column.`,
      )
      setNote(null)
    },
    [rows, copyRows, table, answerFor, priceAnswer, source, book, recordUndo, fieldFollows, writeBulk],
  )

  /** The live rows a floor press would move: under the line, and nobody answered them. */
  const cheapRows = useMemo(
    () =>
      rows.filter((row) => {
        if (row.bucket !== 'sub_threshold') return false
        if (source.locked(row.sku) !== null) return false
        const standing = answers[row.sku]
        return !(typeof standing === 'string' && standing.trim() !== '') && !isWithheld(standing)
      }),
    [rows, answers, source],
  )

  /** THE ROWS THE RULE MARKS DOWN, ON SCREEN (the owner's rulings, 2026-09-26). The rule's picks
   *  (`offered`) with the server's own proposal, which already carries the read's dollar cap and
   *  never exists on a row with no market price. A row the owner priced away from its live price
   *  keeps the owner's price. None off a stale read. */
  const ruleRows = useMemo(() => {
    if (stamp === null || readStale) return []
    return rows.filter((row) => {
      if (liveLens(standingOf.get(row.sku)) !== 'offered') return false
      if (source.locked(row.sku) !== null) return false
      const proposed = centsOf(row.rule_price)
      if (proposed === null) return false
      const standing = answers[row.sku]
      if (isWithheld(standing)) return false
      const typed = typeof standing === 'string' && standing.trim() !== '' && !sentSuggestions.has(row.sku) ? centsOf(standing) : null
      if (typed !== null && typed !== centsOf(askingOf.get(row.sku))) return false
      return typed !== proposed
    })
  }, [stamp, readStale, rows, standingOf, source, answers, askingOf, sentSuggestions])

  /** Write the rule's price onto those rows, in ONE press and ONE undo — the Live tab's presets'
   *  own shape (D103): nothing moves until a press writes an answer, and a blank box keeps its
   *  live price. The price is the server's, cut to two places, so the field shows what the send
   *  carries. */
  const markDown = useCallback(() => {
    if (ruleRows.length === 0) return
    writeBulk(
      ruleRows.map((row) => ({ row, price: moneyField(row.rule_price) as string })),
      `${ruleRows.length} ${ruleRows.length === 1 ? 'listing' : 'listings'} marked down`,
      'Nothing changes at TCGplayer until you send.',
    )
  }, [ruleRows, writeBulk])

  /** Write the floor onto every unanswered live row under it, in ONE press and ONE undo. Live
   *  tab only: a run's cheap half is priced by policy at the send (D9). */
  const applyCut = useCallback(() => {
    const price = cut.trim()
    if (price === '' || cheapRows.length === 0) return
    writeBulk(
      cheapRows.map((row) => ({ row, price })),
      `${cheapRows.length} ${cheapRows.length === 1 ? 'row' : 'rows'} priced at the floor`,
      'Every live row under the floor that you had not answered.',
    )
  }, [cut, cheapRows, writeBulk])

  /** THE CUSTOM RULE, WRITTEN THE WAY A PRESET IS: `policy.rule` and `policy.basis`, no override.
   *  The untyped fields take the server's figure at the new rule when the save is read again (`rereadTicks`). */
  const applyCustom = useCallback(
    (draft: CustomRule) => {
      const bad = badPercent(draft.kind, draft.pct)
      if (bad !== null) {
        setCustomBad(bad)
        return
      }
      setCustomBad(null)
      const rule = customRuleText(draft)
      if (doc?.rule === rule && (doc?.basis ?? 'market') === draft.basis) return
      recordUndo(
        { kind: 'rule', before: { rule: book?.policy?.rule, basis: book?.policy?.basis } },
        'Pricing rule changed',
        `${customSays(draft)}.`,
      )
      setBook((current) => (current === null ? current : { ...current, policy: { ...current.policy, rule, basis: draft.basis } }))
      setNote(null)
    },
    [doc, book, recordUndo],
  )

  /** Reverses one entry, whichever kind it is — shared by `undoLast` (`U`, the toolbar) and
   *  `undoById` (a toast's own Undo, finding #2). */
  const applyReversal = useCallback(
    (top: Undo) => {
      if (top.kind === 'cutoff') {
        setBook((current) =>
          current === null
            ? current
            : { ...current, policy: { ...current.policy, threshold: top.before.threshold, sub_threshold: top.before.sub_threshold } },
        )
        return
      }
      if (top.kind === 'runcut') {
        setBook((current) =>
          current === null ? current : withRunPolicy(current, top.run, { threshold: top.before.threshold, sub_threshold: top.before.sub_threshold }),
        )
        return
      }
      if (top.kind === 'rule') {
        setBook((current) =>
          current === null ? current : { ...current, policy: { ...current.policy, rule: top.before.rule, basis: top.before.basis } },
        )
        setPressedCustom(false)
        setCustomBad(null)
        setCustomDraft(parseCustomRule(top.before.rule, top.before.basis) ?? { kind: 'undercut', pct: '', basis: 'market' })
        /* The unanswered fields show the rule's figure, so they go back to the old rule's: a preset's column at once,
           a custom rule's when the save is read again. */
        const was = PRESETS.find((p) => p.rule === top.before.rule && p.basis === top.before.basis)
        for (const row of copyRows) {
          const input = inputs.current.get(row.sku)
          if (was === undefined || !input || fieldFollows(row.sku) || priceAnswer(row) !== undefined || row.bucket === 'sub_threshold') continue
          const next = row.presets[was.key] ?? ''
          if (input.value !== next) {
            input.value = next
            flash(input)
          }
        }
        return
      }
      /* UN-12: every op in the batch reverses together, in the SAME setBook call. */
      setBook((current) => {
        if (current === null) return current
        const skus = { ...(current.skus ?? {}) }
        for (const w of top.writes) {
          if (w.before === undefined) delete skus[w.sku]
          else skus[w.sku] = w.before
        }
        return { ...current, skus }
      })
      setTypedHere((held) => {
        /* AN UNDONE ANSWER WAS NOT TYPED THIS VISIT (round 7, R6-2). */
        const next = new Set(held)
        for (const w of top.writes) next.delete(w.sku)
        return next
      })
      /* A HOLD PUT BACK TAKES THE TYPED PRICE WITH IT, as `setHold` does, so a later release does not bring it back. */
      for (const w of top.writes) {
        if (isWithheld(w.before?.value)) dropTyped([w.sku])
        /* A listing row a run holds goes back to what was typed on it before, or to its suggestion. */
        else if (listed.has(w.sku) && backed.has(w.sku)) putTyped(w.sku, w.typed)
      }
      for (const w of top.writes) {
        const row = rows.find((one) => one.sku === w.sku)
        const input = inputs.current.get(w.sku)
        if (row !== undefined && input && !fieldFollows(w.sku)) {
          const before = listed.has(w.sku) ? w.typed?.price : w.before?.value
          input.value = typeof before === 'string' ? before : source.proposes ? suggestionFor(row) : ''
          flash(input)
        }
        touched.current.delete(w.sku)
      }
    },
    [rows, copyRows, source, suggestionFor, priceAnswer, listed, backed, fieldFollows],
  )

  /* THE NEWEST, AND ONLY THE NEWEST (`U` and the toolbar's own Undo): `docs/specs/undo.md`
   * §11.1's own rank rule. */
  const undoLast = useCallback(() => {
    const [top, ...rest] = undo
    if (top === undefined) return
    applyReversal(top)
    setUndo(rest)
    dismissToast(toastOfUndo.current.get(top.id) ?? -1)
  }, [undo, applyReversal])

  /** A SPECIFIC PRESS, BY ID (finding #2): a toast's own Undo calls this with the id it was
   *  given at push time, so it reverses THE CHANGE IT NAMES — never whatever the stack's
   *  front holds by the time the button is actually pressed. A newer press standing on top
   *  is untouched; an id no longer in the stack (already undone, or the depth cap dropped
   *  it) does nothing, silently — the toast itself is long gone by then. */
  const undoById = useCallback(
    (id: number) => {
      const top = undo.find((entry) => entry.id === id)
      if (top === undefined) return
      applyReversal(top)
      setUndo((stack) => stack.filter((entry) => entry.id !== id))
      dismissToast(toastOfUndo.current.get(id) ?? -1)
    },
    [undo, applyReversal],
  )
  /* A toast's undo fires later than the closure it was made in; the ref always holds the
   * latest. */
  const undoByIdRef = useRef(undoById)
  undoByIdRef.current = undoById

  /* AN UNANSWERED FIELD FOLLOWS THE FLOOR AND THE RULE on a run: the field shows what the send will write. A cheap row shows
     the floor. Another row, and a listing with no run row, follows only when its figure moves, so a field the owner cleared
     stays clear until then. A row of `fieldFollows` is the next effect's alone. */
  const figureSeen = useRef(new Map<string, string>())
  useEffect(() => {
    if (!source.proposes) return
    for (const row of rows) {
      const figure = suggestionFor(row)
      const was = figureSeen.current.get(row.sku)
      figureSeen.current.set(row.sku, figure)
      const moved = was !== undefined && was !== figure
      if ((listed.has(row.sku) || row.bucket !== 'sub_threshold') && !moved) continue
      if (fieldFollows(row.sku) || touched.current.has(row.sku)) continue
      const standing = priceAnswer(row)
      if (typeof standing === 'string' || isWithheld(standing)) continue
      const input = inputs.current.get(row.sku)
      if (!input || input.value === figure) continue
      input.value = figure
      flash(input)
    }
  }, [rows, listed, priceAnswer, source, suggestionFor, fieldFollows])

  /* A FIELD THAT FOLLOWS ITS ROW (`fieldFollows`): a tick, a rule, a clear, a restore or an undo changes what the card
     goes at, and the field shows that. A field being typed in is left alone. */
  useEffect(() => {
    for (const row of rows) {
      if (!fieldFollows(row.sku) || touched.current.has(row.sku)) continue
      const standing = shownOn(row)
      const figure = typeof standing === 'string' ? standing : suggestionFor(row)
      const input = inputs.current.get(row.sku)
      if (!input || input.value === figure) continue
      input.value = figure
      flash(input)
    }
  }, [rows, fieldFollows, shownOn, suggestionFor])

  /* A LOAD WRITES EVERY BOX AGAIN. A box is uncontrolled and kept by SKU, so the new book, and the typed prices a send
     spent, would not reach one that stays mounted. A box being edited is left alone. */
  const boxesKey = `${loadKey}:${retaken}`
  const boxesLoad = useRef(boxesKey)
  useEffect(() => {
    if (boxesLoad.current === boxesKey) return
    boxesLoad.current = boxesKey
    for (const row of rows) {
      const input = inputs.current.get(row.sku)
      if (!input || touched.current.has(row.sku)) continue
      const text = boxOf(row)
      if (input.value === text) continue
      input.value = text
      flash(input)
    }
  }, [boxesKey, rows, boxOf])

  const openHold = useCallback((sku: PricingSku) => {
    holdAnchor.current = holdButtons.current.get(sku.sku) ?? null
    setHoldFor(sku.sku)
  }, [])

  /* WHAT THE NEXT SEND DOES WITH A ROW JUST RELEASED, by the rules the send goes by. `restored` is the answer the release
     puts back. A live listing alone takes none: its field opens on the server's word. A listed card a run holds takes it
     as a price put on the card now. */
  const releasedSays = useCallback(
    (row: PricingSku, restored: unknown): string => {
      const goes = 'It goes out with the next send.'
      const waits = 'It is no longer held. Tick it to send it.'
      const stays = 'It is no longer held. It is not in the next send.'
      const typed = typeof restored === 'string'
      /* A READ OPENED BY ITS STAMP sends only a typed price that differs from the live one, and none once it is stale (`pushable`). */
      if (readView) return !readStale && source.locked(row.sku) === null && typed && centsOf(restored) !== centsOf(askingOf.get(row.sku)) ? goes : stays
      const one = listed.get(row.sku)
      if (one !== undefined && backed.has(row.sku)) {
        if (restored === undefined && row.bucket === 'no_market_data') return 'It needs a price before it can go out.'
        if (typed) return centsOf(restored) === centsOf(one.asking) ? 'TCGplayer already shows its price.' : goes
        if (one.source !== 'Suggested') return 'Nothing goes out for it until you type a price.'
        return tickedOf(row.sku) ? goes : 'Nothing goes out for it until you tick it or type a price.'
      }
      if (one !== undefined) {
        if (one.source !== 'Suggested' || one.price === null) return 'It is no longer held. Its live price stays unless you type a new one.'
        return tickedOf(row.sku) ? goes : waits
      }
      const asked = askedByHand(row.sku)
      /* AN OFFERED ROW TAKES ITS OFFER BACK when no typed price is put back (`offerOf`), so its tick is the offer's. */
      const offer = !typed && (offeredAtLoad.has(row.sku) || offeredWhenBare.has(row.sku)) ? offerable(row, restored) : null
      const offered = offer !== null && tickedOf(row.sku) ? moneyField(offer.price) : null
      const share = rowShare(row, restored, offered !== null)
      if (share.needsPrice) return 'It needs a price before it can go out.'
      /* A tick sends the copies asked for, so it is asked for only when there are any. */
      if (Math.min(asked ?? share.ready, share.ready) > 0) {
        const ticked = offer === null ? freshTick(row).on : offered !== null
        return !typed && canTick(row) && !ticked ? waits : goes
      }
      /* NO COPY GOES, so only a typed price or a ticked offer that moves the live copies does (`priceChanges`). */
      const now = liveOf(row)
      const price = offered ?? (typed ? restored : null)
      const adds = !row.at_cap && row.add_to_quantity > 0 && asked !== 0
      const reprices = price !== null && !adds && now.copies > 0 && (now.price === null || Number(price) !== Number(now.price))
      return reprices ? goes : stays
    },
    [readView, readStale, source, askingOf, listed, backed, tickedOf, canTick, freshTick, askedByHand, offeredAtLoad, offeredWhenBare, offerable],
  )

  const toggleHold = useCallback(
    (sku: PricingSku) => {
      /* THE ROW'S OWN ANSWER, read the way the row is drawn (`answerFor`), so a hold stored as
       * 'unlisted' on the `unknown` channel releases too, and not only one on `price`. */
      const held = answerFor(sku)
      if (isWithheld(held)) {
        /* A RELEASE PUTS BACK THE ANSWER THE HOLD REPLACED (the owner's ruling, "Bring back
         * $5.16"), on its own channel, so the toast's "next send" is true. A hold with no
         * earlier answer releases to none. */
        const prior = typeof held === 'object' ? held.before : undefined
        const empty = prior === undefined || prior.value === null
        const id = empty
            ? write(sku.sku, sku.bucket, undefined)
            : writeMany([{ sku: sku.sku, bucket: sku.bucket, value: prior.value, channel: prior.channel === 'unknown' ? 'unknown' : 'price', at: prior.at, sent: prior.source }])
        setHoldFor(null)
        const one = listed.get(sku.sku)
        /* ON A LISTED CARD A RUN HOLDS, THE PRICE PUT BACK IS ONE PUT ON THE CARD NOW, so it goes with the next send. A kept
           tick would draw the suggestion over it. */
        const back = one !== undefined && backed.has(sku.sku) && typeof prior?.value === 'string' ? prior.value : null
        if (back !== null) {
          typePrice(sku.sku, back, moneyField(one?.asking), false)
          if (keptOn(sku.sku)) dropTick(sku)
        }
        const said = toast({
          kind: 'receipt',
          title: `Released ${sku.name}`,
          /* THE TOAST SAYS WHAT THE NEXT SEND WILL DO (`releasedSays`). */
          body: releasedSays(sku, empty ? undefined : prior.value),
          ttlMs: 8000,
          action: { label: 'Undo', kbd: 'U', onPress: () => undoByIdRef.current(id) },
        })
        toastOfUndo.current.set(id, said)
        return
      }
      openHold(sku)
    },
    [answerFor, write, writeMany, openHold, listed, backed, keptOn, dropTick, releasedSays],
  )

  /* COPIES THE OWNER REMOVED FROM TCGPLAYER BY HAND (D273, R-S4). Unhold puts them back on the
   * list; its toast's Undo holds them again, and the server refuses that once a send has gone. */
  const [unholding, setUnholding] = useState<string | null>(null)
  const unhold = useCallback(
    async (sku: PricingSku) => {
      setUnholding(sku.sku)
      try {
        /* THE WORKLIST IS READ AGAIN WHATEVER THE UNHOLD CAME TO (`afterWrite`, D73): an Unhold the server failed may still have gone. */
        const done = await afterWrite(() => unholdCopies(sku.sku), 'hold')
        reload()
        toast({
          kind: 'receipt',
          title: `Unheld ${done.unheld} ${done.unheld === 1 ? 'copy' : 'copies'} of ${sku.name}`,
          body: done.unheld === 1 ? 'It goes out with the next send.' : 'They go out with the next send.',
          ttlMs: 8000,
          action: {
            label: 'Undo',
            onPress: () =>
              void afterWrite(() => reholdCopies(sku.sku, done.unheld, done.pushed), 'hold')
                .then(() => {
                  reload()
                  toast({ kind: 'ok', title: `Kept ${sku.name} off TCGplayer again` })
                })
                .catch((err: unknown) =>
                  toast(
                    gotNoAnswer(err)
                      ? {
                          kind: 'refusal',
                          tone: failureTone(describeFailure(err)),
                          title: `The store did not confirm the Undo for ${sku.name}`,
                          body: `If ${sku.name} shows ${done.unheld} removed by you, the ${done.unheld === 1 ? 'copy stays' : 'copies stay'} off TCGplayer. If not, ${done.unheld === 1 ? 'it goes' : 'they go'} out with the next send.`,
                        }
                      : { ...refusalToast(err, `Could not hold ${sku.name} again`) },
                  ),
                ),
          },
        })
      } catch (err) {
        toast(
          gotNoAnswer(err)
            ? {
                kind: 'refusal',
                tone: failureTone(describeFailure(err)),
                title: `The store did not confirm the unhold for ${sku.name}`,
                body: `If ${sku.name} still shows removed by you, press Unhold again.`,
              }
            : { ...refusalToast(err, `Could not unhold ${sku.name}`) },
        )
      } finally {
        setUnholding(null)
      }
    },
    [reload],
  )

  /* THE PANEL GIVES FOCUS BACK TO THE LOCK THAT OPENED IT (`useReturnFocus`), so a way out never lands on the price field, whose focus opens the history card. */
  const closeHold = useCallback(() => setHoldFor(null), [])

  const setHold = useCallback(
    (sku: PricingSku, reason: WithholdReason, watch: string, text: string) => {
      const record: WithheldRecord = { withheld: reason }
      if (watch.trim() !== '') record.watch_above = watch.trim()
      if (text.trim() !== '') record.note = text.trim()
      /* THE ANSWER THIS HOLD REPLACES, kept inside it so a release can put it back (the
       * owner's ruling, "Bring back $5.16"). Only a real answer: none, or an earlier hold, is
       * not kept. */
      const prior = book?.skus?.[sku.sku]
      if (prior !== undefined && prior !== null && prior.value !== null && !isWithheld(prior.value)) {
        record.before = { value: prior.value as string | number, channel: prior.channel ?? 'price' }
        /* AND ITS FIRST DATE, so a release keeps it (the owner's ruling, "Keep the first date"). */
        if (prior.at !== undefined) record.before.at = prior.at
        /* AND WHOSE IT WAS, so a release does not turn a sent suggestion into a typed price. */
        if (prior.source !== undefined) record.before.source = prior.source
      }
      /* ONE ANSWER, ON THE `price` CHANNEL, FOR EVERY ROW (the final Pricing review, HIGH).
       * `book.skus[sku]` holds ONE answer per SKU, so the old second write ('unlisted' on the
       * `unknown` channel) replaced this record and lost the reason, watch and note. A hold
       * cannot ride the `unknown` channel: `decisions.parse` refuses a record under
       * `no_market_data` as "not a price". On the `price` channel it lands in `withheld()`,
       * and `join.prices_for` skips a held SKU before it reads `no_market_data`, so a no-market
       * row is left out exactly as 'unlisted' left it out. `answerFor` reads it back. */
      const id = write(sku.sku, 'listable', record)
      /* THE HOLD IS THE LATER WORD: a price typed on a live listing earlier this visit goes with it. */
      dropTyped([sku.sku])
      setHoldFor(null)
      const said = toast({
        kind: 'receipt',
        title: `Kept off TCGplayer: ${sku.name}`,
        body: reason === 'keeping' ? undefined : WITHHOLD_LABELS[reason], // the title already says it; the chip's imperative is not a status
        ttlMs: 8000,
        action: { label: 'Undo', kbd: 'U', onPress: () => undoByIdRef.current(id) },
      })
      toastOfUndo.current.set(id, said)
    },
    [write, book],
  )

  /* Which row the pointer is over. A ref: nothing draws it. */
  const hovered = useRef<string | null>(null)
  const focusedSku = useCallback(() => {
    for (const [sku, node] of inputs.current) if (node === document.activeElement) return sku
    return null
  }, [])

  const openProduct = useCallback((sku: PricingSku) => openSheet('product', { sku: sku.sku, name: sku.name }), [])

  const openPhoto = useCallback((sku: PricingSku) => {
    setPhotoFor((current) => (current !== null && current.sku === sku.sku ? null : { sku: sku.sku, at: 0 }))
  }, [])

  /* `T` OPENS THE PRODUCT VIEW for the row under the pointer or the focused one, from anywhere
     that is not a field (UX-075). An open overlay owns the keyboard. */
  useScreenKeys((event) => {
    if (event.defaultPrevented || event.key.toLowerCase() !== 't') return
    const aim = hovered.current ?? focusedSku()
    const row = aim === null ? undefined : rows.find((one) => one.sku === aim)
    if (row === undefined) return
    event.preventDefault()
    openProduct(row)
  })

  /* FINDING #11 (the Opus review round): `U` used to be a second, hand-rolled copy of the
   * shared hotkey (`kit/undo.ts`'s own comment: "a screen that still binds `U` itself is
   * what `make kit-adoption` fails"). `useUndoHotkey` is the one `U` primitive now, and it
   * yields to a repeat, a modifier, a field and an open layer on its own. */
  useUndoHotkey(() => (undo.length === 0 ? null : () => undoLast()))

  const onKey = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>, sku: PricingSku) => {
      const key = event.key
      if (key === 'Enter') {
        event.preventDefault()
        commit(sku, event.currentTarget.value)
        move(sku.sku, event.shiftKey ? -1 : 1)
        return
      }
      if (key === 'Escape') {
        event.preventDefault()
        const standing = shownOn(sku)
        event.currentTarget.value = typeof standing === 'string' ? standing : source.proposes ? suggestionFor(sku) : ''
        touched.current.delete(sku.sku)
        // Esc closes the card and focus stays in the field (spec 9c).
        setFloat(null)
        return
      }
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault()
        commit(sku, event.currentTarget.value)
        move(sku.sku, key === 'ArrowDown' ? 1 : -1)
        return
      }
      if (key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return
      // EVERY LETTER IS A COMMAND, BY CONSTRUCTION: the field's alphabet is closed to `[0-9.]`.
      const lower = key.toLowerCase()
      const found = SNAPS.find((row) => row.key === lower)
      if (found) {
        event.preventDefault()
        snap(sku, found.field)
        return
      }
      if (lower === 'h') {
        event.preventDefault()
        toggleHold(sku)
        return
      }
      if (lower === 'u') {
        event.preventDefault()
        undoLast()
        return
      }
      if (lower === 'p') {
        event.preventDefault()
        if (source.copies) openPhoto(sku)
        return
      }
      if (lower === 't') {
        event.preventDefault()
        openProduct(sku)
        return
      }
      if (lower === 'n' && sku.snap.now !== null) {
        event.preventDefault()
        snap(sku, 'now')
      }
    },
    [shownOn, commit, move, snap, suggestionFor, toggleHold, undoLast, openPhoto, openProduct, source, setFloat],
  )

  /* A row with no copy (every one waits, or has left) has no photograph to open, by the press, the key or a re-read. */
  const photoSku = useMemo(
    () => (photoFor === null ? null : rows.find((row) => row.sku === photoFor.sku && row.positions.length > 0) ?? null),
    [photoFor, rows],
  )

  /* THE MASS-CLEAR (D168): the owner's ask, "a lot of pricing is pre typed but stale and there's
     no way to mass clear". The server says which answers may go; absent disables the control. */
  const [clearOpen, setClearOpen] = useState(false)
  const [clearable, setClearable] = useState<PricingClearable | null>(null)
  /** UN-11 (`docs/specs/undo.md` SS11.3): EVERY kept clear that can still be undone, newest
   *  first, read off the server rather than kept only in a toast's own closure. This is what
   *  still offers "Restore N cleared" after the toast has faded, or after a reload, for each
   *  clear (the owner's standing undo ruling, "Anytime, from a history"). A clear a send has
   *  carried a SKU of (`clear_built_on`) is not offered, the "built on" limit every undo has. */
  const [kept, setKept] = useState<readonly KeptClear[]>([])
  const [allClears, setAllClears] = useState(false)
  const clearableTotal = Object.keys(clearable?.days ?? {}).length
  /** THE SCOPE IS THE WORKLIST AS LOADED, never the filtered rows: a destructive press whose
   *  radius depends on a chip is a press nobody can predict. */
  const worklistSkus = useMemo(() => (table ?? []).map((row) => row.sku), [table])
  const scopeName = useMemo(() => {
    if (stamp !== null) return 'Live listings'
    if (run === null) return null
    const row = detail !== null && detail.run === run ? detail : runs.find((r) => r.run === run)
    return row === undefined ? null : runPlaceLabel(row)
  }, [stamp, run, detail, runs])
  const worklistName =
    scopeName === null || scopeName === NO_BOX ? 'the cards on this screen' : scopeName

  /** Re-read what may still be cleared and the clears the server still remembers. NOT the answers (StrictMode runs an updater
   *  twice, and adopting them there re-dirtied the screen; see D168's receipt case), and so NOT the digest either: this read's
   *  prices are not drawn, another writer may have moved them, and a send trusts the digest as the prices this screen showed
   *  (D86). Each save, apply, clear and Undo answers with its own revision, and `load` takes one with the book it swaps in. */
  const refreshCorpus = useCallback(async (kind: WriteKind) => {
    if (kind !== 'corpus' && kind !== 'refresh' && kind !== 'other') return
    const answer = await getPricingCorpus()
    setClearable(answer.clearable ?? null)
    setKept(keptOf(answer))
  }, [])
  /* A WRITE'S RE-READ (`afterWrite`, D73): a save, a clear, its Undo or a Refresh Now, whatever it came to, reads the clearable list and the kept clears again. A tick, a hold or a send leaves them as read. */
  useRereadOnWrite(refreshCorpus)

  /** UN-11: put back the newest clear, off the server's own memory of it rather than a
   *  toast's closure. Unlike the toast's own Undo, this answer carries no SKU-keyed values
   *  to walk into the fields, only which SKUs came back — so this reads the corpus fresh and
   *  takes each restored SKU's answer off IT, the same "the response decides which rows come
   *  back" rule `withRestored` already follows for the toast's own path. */
  /* A refusal because the prices moved carries the press that reads them again, under its sentence, which is too long to
     share a row with it. That read keeps what is not saved, and takes the refusal down. */
  const sayRefused = useCallback((input: Parameters<typeof toast>[0], code: string) => {
    if (code !== 'corpus_moved') return void toast(input)
    readAgainToasts.add(toast({ ...input, extra: <ReadPricesPress onPress={() => reloadLatest.current()} /> }))
  }, [])

  const restoring = useRef(false)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const doRestoreClear = useCallback(async (clear: KeptClear) => {
    /* One restore at a time: a second press would answer "Not undone" beside the first one's receipt. */
    if (restoring.current) return
    restoring.current = true
    setRestoreBusy(true)
    try {
      /* THE PRICES ARE READ AGAIN WHATEVER THE RESTORE CAME TO (`afterWrite`, D73), and only an answered one takes the digest (D86). */
      const back = await afterWrite(
        () => (clear.id === undefined ? restoreLastClear(revision.current) : restoreClear(clear.id, revision.current)),
        corpusKind,
      )
      const held = await getPricingCorpus()
      setKept(keptOf(held))
      /* A PRICE TYPED AND NOT SAVED STAYS over the restored file (`takeRead`). */
      const now = takeRead(held, 'own').book
      retype(clear.id, back.restored)
      setClearable(held.clearable ?? null)
      for (const sku of back.restored) {
        const input = inputs.current.get(sku)
        const was = now.skus?.[sku]
        /* A field that follows its row keeps its typing mark, so one being typed in stays alone. */
        if (input === undefined || was === undefined || fieldFollows(sku)) continue
        touched.current.delete(sku)
        /* A LISTED ROW IS DRAWN FROM WHAT IT GOES AT, never from the stored figure: that one may ride no press. */
        if (listed.has(sku)) continue
        input.value = typeof was.value === 'string' ? was.value : String(was.value ?? '')
        flash(input)
      }
      toast({
        kind: 'ok',
        title: `${back.restored.length} price${back.restored.length === 1 ? '' : 's'} undone`,
        body: restoreSkipBody(back.skipped),
      })
    } catch (err) {
      const trouble = describeFailure(err)
      /* A 5xx or a lost connection may have put the answers back, so "Not undone" would be false. */
      sayRefused(
        gotNoAnswer(err)
          ? noAnswerToast(err, () => unconfirmedRestore(clear.count))
          : { kind: 'refusal', tone: failureTone(trouble), title: 'Not undone', body: screenLine(trouble) },
        trouble.code,
      )
    } finally {
      restoring.current = false
      setRestoreBusy(false)
    }
  }, [takeRead, listed, fieldFollows, retype, sayRefused])

  /** A clear landed: drop those answers, clear the fields, re-read, and offer the way back. */
  const onCleared = useCallback(
    (result: PricingClearResult) => {
      const gone = Object.keys(result.cleared)
      const current = savedBook.current
      if (current !== null) {
        const skus = { ...(current.skus ?? {}) }
        for (const sku of gone) delete skus[sku]
        const next = { ...current, skus }
        savedBook.current = next
        setBook(next)
      }
      /* A CLEARED PRICE IS NO LONGER A TYPED ONE, so an offered row takes its offer back (`offerOf`), and a listed
         card's saved price reads as saved if an older clear puts it back. A listing no run holds keeps its price: the
         store never held it, so the clear did not take it. */
      typedCleared.current.set(result.clear_id ?? '', gone.filter((sku) => typedHere.has(sku)))
      setTypedHere((held) => new Set([...held].filter((sku) => !(sku in result.cleared))))
      clearTyped(result.clear_id ?? '', gone.filter((sku) => backed.has(sku)))
      takeRevision(result.revision)
      for (const sku of gone) {
        const input = inputs.current.get(sku)
        if (input === undefined || fieldFollows(sku)) continue
        touched.current.delete(sku)
        /* A listed row is never emptied: with its price gone it still goes at something, and its field says what. */
        if (listed.has(sku)) continue
        input.value = ''
        flash(input)
      }
      toast({
        kind: 'receipt',
        title: `${result.count} typed price${result.count === 1 ? '' : 's'} cleared`,
        body:
          result.holds === 0
            ? 'Those rows go back to the rule. Nothing at TCGplayer changed.'
            : `Those rows go back to the rule. ${result.holds} kept off TCGplayer ${result.holds === 1 ? 'was' : 'were'} left alone, and nothing at TCGplayer changed.`,
        action: {
          label: 'Undo',
          onPress: () => {
            void (async () => {
              try {
                const back = await afterWrite(async () => {
                  const answer = await restorePricingAnswers(result.cleared, revision.current, result.clear_id)
                  takeRevision(answer.revision)
                  return answer
                }, corpusKind)
                const kept = savedBook.current
                const now =
                  kept === null ? null : takeRead({ corpus: withRestored(kept, back.restored, result.cleared), revision: back.revision }, 'own').book
                retype(result.clear_id, back.restored)
                for (const sku of back.restored) {
                  const input = inputs.current.get(sku)
                  const was = (now?.skus ?? result.cleared)[sku]
                  if (input === undefined || was === undefined || listed.has(sku) || fieldFollows(sku)) continue
                  input.value = typeof was.value === 'string' ? was.value : String(was.value ?? '')
                  flash(input)
                }
                toast({
                  kind: 'ok',
                  title: `${back.restored.length} price${back.restored.length === 1 ? '' : 's'} undone`,
                  body: restoreSkipBody(back.skipped),
                })
              } catch (err) {
                /* A 5xx or a lost connection may have put the answers back, so the server's "Try again" is not said. */
                /* AN ANSWERED REFUSAL IS TITLED AS A REFUSED RESTORE IS: nothing was put back. */
                sayRefused(gotNoAnswer(err) ? noAnswerToast(err, unconfirmedPriceUndo) : refusalToast(err, 'Not undone'), describeFailure(err).code)
              }
            })()
          },
        },
      })
    },
    [takeRevision, takeRead, listed, backed, fieldFollows, typedHere, retype, sayRefused],
  )

  const activePreset = PRESETS.find((p) => p.rule === doc?.rule && p.basis === doc?.basis) ?? null
  const standingCustom = activePreset === null ? parseCustomRule(doc?.rule, doc?.basis) : null
  const customOn = pressedCustom || standingCustom !== null
  /* THE RULE IN FORCE, FROM THE POLICY ONLY. Pressing Custom opens its inputs and claims nothing. */
  const ruleSegment = activePreset?.key ?? (standingCustom !== null ? CUSTOM_KEY : '')
  const standingKey = standingCustom === null ? null : `${standingCustom.kind}:${standingCustom.pct}:${standingCustom.basis}`
  useEffect(() => {
    if (standingKey === null || customSeed.current === standingKey) return
    customSeed.current = standingKey
    const [kind, pct, basis] = standingKey.split(':')
    setCustomDraft({ kind: kind as RuleKind, pct: pct as string, basis: basis as RuleBasis })
    setCustomBad(null)
  }, [standingKey])

  const pickRule = useCallback(
    (key: string) => {
      if (key !== CUSTOM_KEY) {
        setPressedCustom(false)
        setCustomBad(null)
        applyPreset(key)
        return
      }
      setPressedCustom(true)
      setNote(null)
    },
    [applyPreset],
  )

  /* ONE REAL CARD PER PRESET, from the whole worklist so a lens never swaps it: its basis price
     in, the server's own figure out. No arithmetic here. */
  const examples = useMemo(() => {
    const out: Record<string, { name: string; from: string; to: string } | null> = {}
    for (const preset of PRESETS) {
      out[preset.key] = null
      for (const row of partitioned) {
        const from = preset.basis === 'low' ? row.snap.low : row.snap.market
        const to = row.presets[preset.key]
        if (row.bucket === 'listable' && from !== null && typeof to === 'string') {
          out[preset.key] = { name: row.name, from, to }
          break
        }
      }
    }
    return out
  }, [partitioned])

  const subCount = subThresholdSkus(copyRows).length
  const roster = work?.roster ?? []
  const cutFrom: 'run' | 'store' | 'default' = thisRunCut !== undefined ? 'run' : storeCut !== null ? 'store' : 'default'
  const stranded = strandedFlat(doc, cut)

  /* ------------------------------------------------------------------------ the read */

  const [liveSettings, setLiveSettings] = useState(false)
  const [liveBusy, setLiveBusy] = useState(false)
  /* A FAILED READ BELONGS TO THE READ IT WAS PRESSED ON: another read's view never says it. */
  const [failedRead, setFailedRead] = useState<(LiveFailure & { readonly on: string | null }) | null>(null)
  const liveFailure = failedRead !== null && failedRead.on === hashStamp ? failedRead : null
  /* A missing TCGplayer sign-in stops the live read, a refresh or a mark-down send, and one press answers each
     (`SignIn.tsx`). Each new press puts it back to idle. */
  const liveExpired = liveFailure !== null && needsSignIn(liveFailure.code) ? liveFailure : null
  const refreshStopped = signInStep(refresh.state)
  const shipStopped = stamp === null ? undefined : pressTroubles.get(stamp)
  /* The live check after a send stops at the sign-in too. */
  const checkExpired = sends.failure !== null && needsSignIn(sends.failure.code) ? sends.failure : null
  const signIn = useSignIn(
    liveFailure ?? (refreshStopped === null ? checkExpired : `${refreshStopped.code}/${refreshStopped.at}`),
    liveExpired !== null || refreshStopped !== null || checkExpired !== null || (shipStopped !== undefined && !('unwritten' in shipStopped) && needsSignIn(shipStopped.code)),
  )
  const { reset: resetSignIn } = signIn
  const savedSince = useSavedSince()
  /* A live read refused from before a save made elsewhere is not said again. */
  const liveSaid = liveExpired !== null && signIn.answeredElsewhere(liveExpired) ? null : liveFailure
  /* A live read that the sign-in stopped is said above the list, with its press. */
  const readSaysIt = liveSaid !== null && liveExpired !== null
  const lastAsk = useRef<readonly [LiveAsk, File | null] | null>(null)
  /* A read opened by its stamp has its own table, and never takes another read's settings or time. The line reads the
     list, so a list that failed is still said; else the table stands in while the list lacks the read. */
  const ownTable = readView && sheet?.stamp === stamp ? sheet : null
  const newest = markdowns?.find((one) => one.stamp === stamp) ?? (readView ? (listFailed ? null : ownTable) : (markdowns?.[0] ?? null))

  const toCarry = useRef<ReadonlySet<string>>(new Set())
  /* TCGplayer moved a price under the last press: its Read Again takes the typed prices with it. */
  const priceMoved = pressResult !== null && pressResult.stamp === stamp && pressResult.rows.some((row) => row.why === 'live_moved')
  toCarry.current = closed === 'published' || priceMoved ? typedHere : new Set()
  /** READ WHAT IS LIVE AGAIN: fetch the live export, then write a new read with these settings.
   *  A read opened by its stamp opens the new one; the one list reads its rows again. The
   *  Mark-down sheet's two presses, as one (D277, Q6). */
  const readLive = useCallback(
    async (ask: LiveAsk, file: File | null) => {
      lastAsk.current = [ask, file]
      resetSignIn()
      setLiveBusy(true)
      setFailedRead(null)
      const on = markdownInHash()
      const fail = (failure: LiveFailure) => setFailedRead({ ...failure, on })
      try {
        const options: Record<string, unknown> = { basis: 'asking', write: true }
        if (ask.days.trim() !== '') options['days'] = Number(ask.days)
        if (ask.match) options['rule'] = 'match'
        else if (ask.percent.trim() !== '') options['percent'] = ask.percent.trim()
        if (!ask.match && ask.cap.trim() !== '') options['cap'] = ask.cap.trim()
        let answer: MarkdownAnswer
        if (file !== null) {
          let upload: Awaited<ReturnType<typeof readUpload>>
          try {
            upload = await readUpload(file)
          } catch (err) {
            /* THE FILE'S OWN MESSAGE, never the app-has-a-problem one: the file could not be read. */
            fail({ code: 'file_unreadable', message: err instanceof Error ? err.message : '', kind: 'refusal' })
            return
          }
          answer = await markdownListings(upload, options)
        } else {
          /* The live read runs the refresh's own worker, so the refresh state is read again with it. */
          const fetched = await afterWrite(() => fetchLiveExport(), 'refresh')
          answer = await markdownListings(null, { ...options, fetched: fetched.fetched })
        }
        /* A FAILED OR EMPTY READ KEEPS THE SHEET OPEN AND SAYS WHY. The command refuses inside a 200 and makes no new
           read. `read_failed` is a command that failed with no reason of its own, after the export was read or picked, so
           it blames neither the file nor the read of what is live. */
        if (!answer.ok) {
          const code = answer.code ?? 'read_failed'
          if (code === 'read_failed') {
            fail({ code: 'reprice_refused', message: 'The new prices were not worked out, and nothing was written.', said: answer.console, kind: 'refusal' })
          } else {
            fail({ code, message: answer.console.trim().split('\n').slice(-1)[0] ?? '', kind: 'refusal' })
          }
          return
        }
        setLiveSettings(false)
        /* A PRICE TYPED ON A READ WHOSE PRICES ARE LIVE, OR WHOSE PRICE TCGPLAYER MOVED, GOES WITH THE NEXT READ, however it was
           asked for, so a failed try loses nothing. */
        const typed = toCarry.current
        if (typed.size > 0) carriedOver.current = { skus: typed, focus: [...typed].at(-1) ?? '' }
        await refreshList()
        if (answer.stamp !== null) {
          if (readView) window.location.hash = `#/pricing?markdown=${answer.stamp}`
          else reload()
        }
      } catch (err) {
        /* A refused file carries the reader's own words as `data.detail` (`server/pipeline_routes.py`). */
        const failure = describeFailure(err)
        fail({ ...failure, said: (failure.data as { detail?: string } | undefined)?.detail })
      } finally {
        setLiveBusy(false)
      }
    },
    [readView, reload, refreshList, resetSignIn],
  )
  /* A FAILED READ THAT NO SIGN-IN FIXES, said where the press was. */
  const readTrouble = liveFailure !== null && liveExpired === null ? liveFailure : null

  /* ------------------------------------------------------------------------ the chrome */

  const actions = (
    <>
      <IconButton
        icon="eraser"
        label="Clear Typed Prices"
        onClick={() => setClearOpen(true)}
        disabled={clearableTotal === 0}
      />
      {/* A FIXED SLOT FOR UNDO (UX-135): always drawn, disabled until there is something to take
          back, so the first write moves nothing beside it. `U` works from anywhere (UX-075). */}
      <IconButton icon="undo" label="Undo" kbd="U" onClick={undoLast} disabled={undo.length === 0} />
      <ReloadButton onReload={pressReload} busy={loading} hotkey={!phone} />
    </>
  )

  /* THE ONE PRESS THAT SHOWS THE KEPT-OFF ROWS, in the filter row (list.html). Its count is the rows it draws: the lens and the kind stay on through it. */
  const keptPress =
    heldUnderChips.length === 0 && !filterHeld ? null : (
      <Button
        size="sm"
        icon="lock"
        variant={filterHeld ? 'primary' : 'default'}
        aria-pressed={filterHeld}
        onClick={(event) => {
          if (!filterHeld) return showRows({}, true)
          /* THE PRESS LEAVES WITH NO HELD ROW LEFT: focus moves to the search field beside it, so a keyboard user keeps their place. */
          const bar = event.currentTarget.closest('.pricing-filterbar')
          flushSync(() => setFilterHeld(false))
          if (heldUnderChips.length === 0) bar?.querySelector<HTMLInputElement>('.bn-filterbar-search input')?.focus()
        }}
      >
        {titleCase('Show kept off', true)} <span data-value>({heldUnderChips.length})</span>
      </Button>
    )

  const toolbar = (
    <div className="pricing-tools">
      {readView || roster.length === 0 ? null : (
        <Button
          ref={runsAnchor}
          size="sm"
          icon="layers"
          iconRight="chevronDown"
          aria-expanded={runsOpen}
          aria-haspopup="dialog"
          onClick={() => setRunsOpen((open) => !open)}
        >
          {picked.size === 0 ? 'All' : `${picked.size} picked`}
        </Button>
      )}
      {sheet === null ? null : (
        <Segmented<'all' | 'offered' | 'refused'>
          size="sm"
          value={lens}
          label="Which live listings to show"
          options={[
            /* A STALE READ'S COUNTS ARE NOT OFFERED AS CURRENT (the owner's ruling, 2026-09-26). */
            { value: 'all', label: readStale ? 'All' : <>All <span data-value>{lensCounts.all}</span></> },
            { value: 'offered', label: readStale ? 'Not Selling' : <>Not Selling <span data-value>{lensCounts.offered}</span></> },
            { value: 'refused', label: readStale ? 'Passed Over' : <>Passed Over <span data-value>{lensCounts.refused}</span></> },
          ]}
          onChange={setLens}
        />
      )}
      {sheet === null ? null : (
        <Segmented<'both' | 'singles' | 'sealed'>
          size="sm"
          value={kind === '' ? 'both' : kind}
          label="Singles or sealed"
          options={[
            { value: 'both', label: 'Both' },
            { value: 'singles', label: 'Singles' },
            { value: 'sealed', label: 'Sealed' },
          ]}
          onChange={(next) => setKindParam(next === 'both' ? '' : next)}
        />
      )}
    </div>
  )

  /* THE RULE LINE (D277, Q5): what the rule does and the floor, once, with "Change". */
  /* A READ WHOSE RULE HOLDS NO PERCENT UNDER CANNOT BE TAKEN AGAIN: every press of it is off and says why, and the
     settings sheet takes the percent he types. A read opened by its stamp holds its settings in its own table, so no
     press waits on the list of reads. Settings not yet known keep Read Again off, and nothing is said of them. */
  const readAsked = ownTable?.asked ?? newest?.asked
  const readPercent = readAsked === undefined ? null : markdownPercent(readAsked)
  const noPercent = readAsked !== undefined && readPercent === null
  const lineWhyId = useId()
  const barWhyId = useId()
  const readAgain = () => {
    if (readPercent === null) return
    void readLive(
      {
        days: String(readAsked?.['days'] ?? '7'),
        percent: readPercent,
        match: readAsked?.['rule'] === 'match',
        cap: typeof readAsked?.['cap'] === 'string' ? (readAsked['cap'] as string) : '',
      },
      null,
    )
  }
  /* TRY AGAIN ASKS THE READ THAT FAILED, with its own settings and file. */
  const retryRead = () => {
    const last = lastAsk.current
    if (last === null) readAgain()
    else void readLive(...last)
  }
  const retryReadPress = (
    <Button size="sm" icon="refresh" busy={liveBusy} disabled={liveBusy} onClick={retryRead}>
      Try Again
    </Button>
  )
  /* A PRICE TYPED ON A CLOSED, PUBLISHED READ STARTS A NEW READ BY ITSELF, once its save has landed. */
  useEffect(() => {
    if (typedHere.size === 0 || closed !== 'published' || liveBusy || dirty || saving || readFor.current === typedHere) return
    readFor.current = typedHere
    readAgain()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a typed price alone starts the read
  }, [typedHere, closed, liveBusy, dirty, saving])

  /* WITH NO NEW COPY ON THE LIST, THE READ IS THE RULE LINE: its words, and its own Change. With new
     copies the rule line is the rule's, and the read keeps a line of its own beneath it. */
  const readOnly = readView || (loaded.length === 0 && sheet !== null)
  /* BETWEEN A READ CHANGE AND THE LANDING OF ITS TABLE the other read's rows stand under the new stamp: no press that
     sends them, writes a file of them or prices them in bulk is on. */
  const tableLanding = loading || (hashStamp !== null && sheet !== null && sheetFor !== hashStamp)

  const unsettledPress = useUnsettledPress()
  /* THE MASTER-SET TAKE-OFFS STILL OWED are read with the worklist, so the bar's first paint holds their line (D313). */
  const owedTakeOffs = useOwedTakeOffs()
  useEffect(() => {
    reloadOwed.current = owedTakeOffs.reload
  }, [owedTakeOffs.reload])
  /* THE WORKLIST, OR THE OWED LIST, IS STILL IN FLIGHT on the one list. */
  const barLoading = !readView && ((loading && table === null) || owedTakeOffs.loading)
  const takeOffsWait = owedTakeOffs.owed.length > 0 || owedTakeOffs.held.length > 0 || owedTakeOffs.unfiled.length > 0
  /* A PRESS FROM THIS VISIT KEEPS THE BAR, so its receipt or refusal is answered on screen with nothing left to send. */
  const [pressedHere, setPressedHere] = useState(false)
  const notePress = useCallback(() => setPressedHere(true), [])
  /* NOTHING ELSE WOULD DRAW THE BAR: the card that reads the send status is not mounted, so the screen
     reads it here, and a receipt that still asks something (a file never saved, a send not confirmed) keeps the bar. */
  const nothingToSend = !readView && !barLoading && loaded.length === 0 && listed.size === 0 && !takeOffsWait
  useEffect(() => {
    if (nothingToSend) void refreshLive()
  }, [nothingToSend])
  /* What keeps the bar when no batch and no live row is loaded. A SEND RECORD THAT CANNOT BE READ STOPS SENDING, and
     only the bar draws its release. */
  const barKept = takeOffsWait || pressedHere || receiptWaiting(sends.status?.sends ?? []) || (sends.status?.unreadable ?? []).length > 0
  /* A READ OLDER THAN A DAY OFFERS READ AGAIN IN PLACE OF SEND: on a read opened by its stamp, and on the
     one list when no new copy waits to go and nothing is owed (a new copy can always be sent). */
  const staleRead = readStale && (readView || (loaded.length === 0 && listed.size === 0 && !barKept))
  /* ON A READ'S OWN LINE ONLY THAT READ'S CHECK IS SHOWN; the Send card and the stale bar show every one not dismissed. */
  const check = useMarkdownCheck(readView && !staleRead ? stamp : null)
  /* A TYPED PRICE STARTED A NEW READ AND IT FAILED: the read view's bar says so, with its own press. */
  const newReadFailed = readView && closed === 'published' && typedHere.size > 0 && liveFailure !== null
  /* ONE PLACE SAYS A FAILED READ: the bar where it offers the press, else this line. */
  const lineTrouble = staleRead || newReadFailed ? null : readTrouble
  const readLine = (
    <div className={readOnly ? 'pricing-rule-line' : 'pricing-read-line'}>
      <span className="pricing-line-cell">
      <span data-off={lineTrouble === null ? undefined : 'true'} aria-hidden={lineTrouble === null ? undefined : true}>
        {newest === null ? (
          listFailed ? (
            'Could not load when this was read.'
          ) : (
            'Nothing read from TCGplayer yet.'
          )
        ) : markdownCap(newest.asked) === null ? (
          `${markdownWords(newest.asked)}.`
        ) : (
          /* THE CAP IS A DOLLAR FIGURE, SO IT IS DRAWN IN THE MONEY FACE (D221). */
          <>
            {markdownWords(newest.asked)}, at most <Money value={markdownCap(newest.asked)} /> off a card.
          </>
        )}{' '}
        {/* A stale read's bar says this beside its own press. */}
        {!noPercent || staleRead ? null : (
          <span id={lineWhyId}>It has no percent under. Press {readOnly ? 'Change' : 'Read settings'} to set one. </span>
        )}
        {newest?.at ? <span className="pricing-rule-when">Read {clockTime(newest.at)}, {absoluteDate(newest.at)}.</span> : null}
      </span>
      {lineTrouble === null ? null : (
        <span className="pricing-line-trouble" role="status">
          <Icon name="alert" size={16} />
          <span>
            {readFailedTitle(lineTrouble)}
            {/* THE LINE IS AS WIDE AS THE READ'S OWN WORDS, so a long sentence of the app's stands alone. */}
            {newest?.at && (lineTrouble.code === 'live_read_restarted' || readFailedTitle(lineTrouble) !== lineTrouble.message)
              ? ` List from ${clockTime(newest.at)}.`
              : ''}
          </span>
          <ServerSaid detail={readSaid(lineTrouble).detail} />
        </span>
      )}
      </span>
      {!readView || ruleRows.length === 0 ? null : (
        <Button size="sm" icon="trendDown" disabled={tableLanding} onClick={markDown}>
          {`Mark down ${ruleRows.length}`}
        </Button>
      )}
      <Button size="sm" variant="quiet" onClick={() => setLiveSettings(true)}>
        {readOnly ? 'Change' : 'Read settings'}
      </Button>
      {readStale ? null : (
        <Button
          size="sm"
          icon="refresh"
          busy={liveBusy}
          disabled={liveBusy || readPercent === null}
          aria-describedby={readPercent === null ? lineWhyId : undefined}
          onClick={readAgain}
        >
          Read Again
        </Button>
      )}
      <span className="bn-sr" role="status">
        {liveBusy ? 'Reading what is live at TCGplayer…' : ''}
      </span>
    </div>
  )
  const ruleLine = readOnly ? readLine : (
    <p className="pricing-rule-line">
      <span>
        {/* F5 verbiage cut: "Nothing lists under the floor" restated the number that
            follows it — the dollar figure plus "floor" says the same thing (the data rule
            keeps the percentage and the floor, only the words around them shrink). */}
        {ruleWords(doc)}, <Money value={Number(cut)} /> floor.
      </span>
      <Button size="sm" variant="quiet" onClick={() => setRuleOpen(true)}>
        Change
      </Button>
    </p>
  )

  /* THE SLIM BAR (D277, Q4): where pricing stands and the one press. Its height is published so
     the list clears it where it is pinned to the bottom, on a phone. */
  const barUnwatch = useRef<(() => void) | null>(null)
  const measureBar = useCallback((node: HTMLElement | null) => {
    barUnwatch.current?.()
    barUnwatch.current = null
    if (node === null) {
      document.body.style.removeProperty('--pricing-bar-h')
      return
    }
    const host = node.closest<HTMLElement>('.pricing')
    if (host === null) return
    /* WAS HIS LAST PRESS, KEY, WHEEL TURN OR FOCUS ON THE BAR? A timer or a resize can grow the bar while a price is typed
       lower in the list, and the page must not leave that field. */
    let atBar = false
    const acted = (event: Event) => {
      atBar = event.target instanceof Node && node.contains(event.target)
    }
    const acts = ['pointerdown', 'keydown', 'wheel', 'focusin'] as const
    for (const act of acts) document.addEventListener(act, acted, { capture: true, passive: true })
    /* ALSO ON `document.body` (finding #9, the delta review round): the toast stack
       (`kit/toast.tsx`'s `Toaster`) mounts as a sibling of `.pricing`, not a descendant of it,
       so a variable set only on `host` never reaches it — a CSS custom property inherits
       down the tree, never sideways. Setting it on `body` too is what lets
       `body:has(.pricing-bar) .bn-toasts` in Pricing.css read the bar's real height. */
    const publish = () => {
      host.style.setProperty('--pricing-bar-h', `${node.offsetHeight}px`)
      document.body.style.setProperty('--pricing-bar-h', `${node.offsetHeight}px`)
      /* A BAR TALLER THAN THE WINDOW LESS 8rem DOES NOT STICK (`Pricing.css`): stuck, it covers the list, and its
         foot and the lists it opens are past the window. */
      const tall = node.offsetHeight > window.innerHeight - 8 * parseFloat(getComputedStyle(document.documentElement).fontSize)
      if (tall === node.hasAttribute('data-tall')) return
      const top = node.getBoundingClientRect().top
      node.toggleAttribute('data-tall', tall)
      /* A STUCK BAR THAT GROWS UNDER HIS OWN PRESS STAYS IN VIEW (D313): the page goes to it, so the answer is seen.
         Otherwise the page stays put, and the bar scrolls away with no row moved. */
      if (tall && atBar && node.getBoundingClientRect().top < top) node.scrollIntoView({ block: 'start' })
    }
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(node)
    window.addEventListener('resize', publish)
    barUnwatch.current = () => {
      observer.disconnect()
      window.removeEventListener('resize', publish)
      for (const act of acts) document.removeEventListener(act, acted, { capture: true })
    }
  }, [])

  /* A ROW MADE FROM A LIVE LISTING ALONE HOLDS NO NUMBER OR CONDITION: the listing itself does. */
  const cards = useMemo(
    () =>
      new Map(
        rows.map((row) => {
          const live = liveBySku.get(row.sku)
          const number = row.row['Number'] || live?.number || undefined
          return [row.sku, { name: row.name, set: row.set_name, number, condition: row.condition || live?.condition || undefined }]
        }),
      ),
    [rows, liveBySku],
  )

  /* WHAT THE PRESS DOES AT TCGPLAYER, made once: the headline, figures, tiles, press and lists draw it, and the press posts it. */
  const carries: PressCarries = { copies: progress.outCopies, prices: changes, moves: liveMoves, takes: owedTakeOffs.held, leftOut }

  /* AN OWED LIST THAT COULD NOT BE READ SAYS NOTHING OF WHAT COMES OFF, so no words here call that clear. */
  const takesUnread = owedTakeOffs.failure !== null
  /* THE HELD CARDS STILL FOR SALE (D100), off the server: one of a game with no loaded batch draws no
     row, and is counted all the same. */
  const heldForSale = copiesTaken(carries.takes)
  /* A HELD CARD NO SEND CAN TAKE OFF is kept off and still for sale all the same; the card names it. */
  const unfiledForSale = copiesTaken(owedTakeOffs.unfiled)
  /* A TAKE-OFF NOT CONFIRMED, OR TURNED AWAY, IS OWED NO SECOND ONE (`server/send_routes.py` `_held_take_offs`), so only
     its receipt says that those copies may still be for sale. */
  const mayBeForSale = (sends.status?.sends ?? [])
    .filter((send) => send.state === 'sending' || send.state === 'unknown' || send.state === 'written' || (send.state === 'waiting' && send.turned_away > 0))
    .reduce((sum, send) => (send.master_set_pull ? sum : sum + (send.taken_off_outstanding ?? send.taken_off)), 0)
  /* KEPT OFF IS EVERY SAVED HOLD, with a row here or not and a live copy or not, and every held card the server names. */
  const keptOff = new Set([
    ...Object.entries(book?.skus ?? {}).flatMap(([sku, answer]) => (isWithheld(answer?.value) ? [sku] : [])),
    ...rows.filter((row) => isWithheld(answerFor(row))).map((row) => row.sku),
    ...[...owedTakeOffs.held, ...owedTakeOffs.unfiled].map((card) => card.sku),
  ]).size
  const takeOnly = heldForSale > 0 && carries.copies === 0 && carries.prices.length === 0 && carries.moves.length === 0
  /* A RELOAD ADDS WHAT IT WOULD DRAW TICKED AND THE PRESS DOES NOT CARRY ALREADY, whatever group this load filed the card
     in: not a card kept off or with no file, a price he typed, a kept untick, or a saved price, which starts its box
     unticked (`tickedOf`). An untick pressed since the read is one the reload keeps while the group and price stand. */
  const goingNow = new Set(carries.prices.map((change) => change.sku))
  const moreAfterReload = afterReload.filter((now) => {
    const stored = answers[now.sku] ?? unpriced[now.sku]
    const pressed = listedTicks[now.sku]
    if (now.source !== 'Suggested' || goingNow.has(now.sku) || noFileHere.has(now.sku)) return false
    if (isWithheld(stored) || listedTyped[now.sku] !== undefined || source.locked(now.sku) !== null) return false
    if (pressed?.load === loadKey && !pressed.on && pressed.group === now.group && centsOf(pressed.price) === centsOf(now.price)) return false
    return now.ticked ?? (now.group === 'suggested' && !hidesUnder(now, stored))
  }).length
  /* A HELD CARD THAT DOES NOT READ AS SETTLED OFF says why, else it is only not in this send. The words and their press
     are no wider than the room the line holds, so the bar is no taller for them. */
  const keptWords =
    [
      takesUnread ? 'what comes off was not read' : null,
      !takesUnread && heldForSale > 0 ? `${count(heldForSale, 'copy', 'copies')} ${heldForSale === 1 ? 'comes' : 'come'} off` : null,
      unfiledForSale > 0 ? `${count(unfiledForSale, 'copy', 'copies')} still for sale` : null,
      keptOff > 0 && mayBeForSale > 0 ? `${count(mayBeForSale, 'copy', 'copies')} may still be for sale` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(', ') || 'not in this send'
  const heldOff = <HeldOffList takes={takesUnread ? [] : carries.takes} cards={cards} />

  /* THE SEND BAR'S THREE TILES (the owner's Preflight pick): where pricing stands before the one
     press, from the same figures the line said. Each link shows the rows its tile counts, so it
     clears every other filter first (D86: a missing price is unknown). "Price Them" picks
     "No price yet" over the rows that owe a price at the press. */
  /* EACH TILE'S ROOM IS ITS LONGEST NOTE (D313), written before any count is known, so a count stands in.
     ponytail: four wide digits; a count past four digits can wrap a note one line past its room. */
  const ROOM_COUNT = '8888'
  const ROOM_MONEY = '$88,888.88'
  /* THE TILE COUNTS WHAT THE SEND CARRIES: a price on a row that adds copies, plus the price
     changes the press names (`priceChanges`, which owns the rule for a row that adds none). */
  const typedPrices =
    rows.filter((row) => {
      /* A HELD 'unlisted' ANSWER IS A STRING AND A HOLD, not a typed price: the held tile counts it. */
      const answer = answerFor(row)
      if (readsAsSuggestion(row.sku) || isWithheld(answer) || noFileHere.has(row.sku) || boxOff(row.sku)) return false
      return (listed.has(row.sku) || !addsNoCopy(row)) && offerPrice(row) === null && typeof answer === 'string'
    }).length + priceChanges.filter((change) => change.source !== 'suggested' && !noFileHere.has(change.sku)).length
  const showRows = (picks: typeof facetPicks, held: boolean) => {
    setQuery('')
    setFilterHeld(held)
    setFacetPicks(picks)
  }
  const readPricesAgain = () => {
    setPricesRead('reading')
    rereadNow()
  }
  const priceThem = (owed: readonly PricingSku[]) => {
    setNeedShown(new Set(owed.map((row) => row.sku)))
    showRows({ need: ['none'] }, false)
  }
  const pricedTile = (
    <Tile
      data-tile="priced"
      pending={barLoading}
      icon={needsPrice > 0 ? 'alert' : 'check'}
      tone={needsPrice > 0 ? 'warn' : 'ok'}
      title={needsPrice > 0 ? `${needsPrice} need a price` : 'Every card is priced'}
      room={`Price Them ${ROOM_COUNT} typed. ${ROOM_COUNT} typed quantities.`}
    >
      {needsPrice > 0 ? (
        <Button size="sm" variant="ghost" className="bn-tile-act" onClick={() => priceThem(rows.filter(owesPrice))}>
          Price Them
        </Button>
      ) : null}{' '}
      {[
        typedPrices > 0 ? `${typedPrices} typed.` : null,
        progress.byHand > 0 ? `${progress.byHand} typed ${progress.byHand === 1 ? 'quantity' : 'quantities'}.` : null,
      ]
        .filter((part): part is string => part !== null)
        .join(' ') || (needsPrice > 0 ? null : 'None typed.')}
    </Tile>
  )
  const tally = (
    <div className="pricing-tally">
      {pricedTile}
      <Tile data-tile="held" pending={barLoading} icon="lock" tone="info" title={`${keptOff} kept off TCGplayer`} room={`This send takes off ${ROOM_COUNT} copies. Show`}>
        {/* WHAT THE PRESS DOES, and what may still be for sale that it does not settle. */}
        {takesUnread ? (
          'Could not read what comes off.'
        ) : heldForSale > 0 ? (
          <>
            {`This send takes off ${count(heldForSale, 'copy', 'copies')}.`}
            {mayBeForSale > 0 ? ` ${count(mayBeForSale, 'more copy', 'more copies')} may still be for sale.` : null} {heldOff}
          </>
        ) : keptOff === 0 ? (
          'None kept off.'
        ) : mayBeForSale > 0 ? (
          `${count(mayBeForSale, 'copy', 'copies')} may still be for sale.`
        ) : (
          'Not in this send.'
        )}
      </Tile>
      <Tile
        data-tile="ready"
        pending={barLoading}
        icon="send"
        tone={carries.copies > 0 ? 'accent' : 'idle'}
        title={carries.copies > 0 ? `${carries.copies} ready to go` : 'Nothing ready yet'}
        room={`Joins ${ROOM_COUNT} listings in your store.`}
      >
        {progress.closed > 0 ? `${carries.copies > 0 ? 'Joins ' : ''}${progress.closed} listings in your store.` : null}
      </Tile>
    </div>
  )

  /* THE FIRST PAINT HOLDS THE BAR'S ROOM (D313): while the worklist is in flight the tiles are drawn
     pending and the press is the card's own, off with nothing to send, so the bar is the height it
     will be and the list lands under it, not over it. */
  const startPress = (press: 'sending' | 'writing') => {
    resetSignIn()
    setLinkHeld(wroteUpload)
    pushedOn.current = stamp
    setPush(press)
  }

  /* THE READ VIEW'S ONE LINE, first wins: a held send, then this read's failed press, what this press came to, a file that
     was not written, a batch that could not be read, the new read a typed price started, and the check after the wait. A sent
     read draws no failed press. An unwritten file's notice stands only while every price to send was in its press. A failed
     press's Try Again repeats that press while there is a price to carry; a send that may have gone offers only a check. */
  const onRead = stamp === null || wasSent ? null : (pressTroubles.get(stamp) ?? null)
  const shipAnswered = onRead !== null && !('unwritten' in onRead) && needsSignIn(onRead.code) && signIn.answeredElsewhere(onRead)
  const pressTrouble = shipAnswered || (onRead !== null && 'unwritten' in onRead && pushable.some((pair) => !onRead.of.has(pairKey(pair)))) ? null : onRead
  const result = pressResult !== null && pressResult.stamp === stamp ? pressResult : null
  /* A PRESS THAT WROTE AND SENT NOTHING names every card of this read that another writer changed, not only the cards it
     carried, and no card the next press now carries is still called refused. */
  const drawnResult = ((): PressResult | null => {
    if (result === null || result.wrote || result.took !== null || result.settled === true) return result
    const changed = changedCards(result.stamp)
    const listed = new Set(changed.map((card) => card.sku))
    const carried = new Set(going.map((edit) => edit.sku))
    const stands = result.rows.filter((row) => !listed.has(row.sku) && !(LASTING_REASONS.has(row.why) && carried.has(row.sku)))
    return { ...result, rows: [...stands, ...changed] }
  })()
  const moved = drawnResult?.rows.some((row) => row.why === 'live_moved') === true
  /* A SENT PRESS GIVES WAY to this read's check once the check has news: it names the rest the press promised, a price
     that did not change, or an upload that may still wait. A check that found every price live leaves the press's result. */
  const checkNews =
    result !== null &&
    result.took !== null &&
    check.outcome !== null &&
    ((result.of !== null && result.took < result.of) || check.outcome.unchanged.length > 0 || check.outcome.staged)
  /* THE PRESS'S OWN LINE, DRAWN AGAIN FROM WHAT THE SEND WROTE, until the check after the wait speaks for it. */
  const stayedHere = (leftBehind ?? []).filter((row) => row.here)
  const reloaded: PressResult | null =
    stamp !== null && closed === 'published' && !liveBusy && readPushed !== null && !readPushed.outcome && stayedHere.length > 0 && typeof readPushed.accepted === 'number'
      ? { stamp, press: 'sending', wrote: true, took: readPushed.accepted, of: readPushed.rows, restAfter: null, rows: stayedHere }
      : null
  const trouble =
    sendHeld ? (
      <Retry
        compact
        className="pricing-send-trouble"
        title={
          <span id={troubleId}>
            {!sendHold.carried
              ? shipTroubleTitle('send_held')
              : sendHold.failure.code !== 'send_unknown'
              ? 'TCGplayer may have taken these prices. Check what is live before you send again.'
              : unrecorded
                ? stagedHeld ? UNRECORDED_STAGED : UNRECORDED
              : stagedHeld
                ? HELD_STAGED
                : sends.checking
                  ? 'TCGplayer did not confirm these prices. Do not send them again.'
                  : checkFailed
                    ? 'TCGplayer did not confirm these prices, and Banchi could not check. Do not send them again.'
                    : sends.checkDue
                      ? shipTroubleTitle('send_unknown')
                      : 'TCGplayer did not confirm these prices. Do not send them again.'}
          </span>
        }
        code={sendHold.failure.code}
        detail={sendHold.failure.message}
        retryLabel="Check What Is Live"
        busy={sends.checking}
        onRetry={() => void checkHeld()}
      />
    ) : pressTrouble !== null && !('unwritten' in pressTrouble) && needsSignIn(pressTrouble.code) ? (
      <SignInNotice
        signIn={signIn}
        className="pricing-send-trouble"
        stopped={pressTrouble.step === 'send' ? 'nothing was sent' : 'nothing was written'}
        code={pressTrouble.code}
        detail={pressTrouble.message}
        /* No Try Again before a save: the send press stands under this, and a second press in the notice would
           squeeze the sentence past the lines its slot holds (`.pricing-says-slot`), so the send press would move. */
        again={
          going.length === 0 ? undefined : (
            <Button size="sm" icon="refresh" busy={push !== 'idle'} disabled={push !== 'idle' || tableLanding} onClick={() => startPress(pressTrouble.press)}>
              Try Again
            </Button>
          )
        }
      />
    ) : pressTrouble !== null && !('unwritten' in pressTrouble) ? (
      <FailureNotice
        compact
        className="pricing-send-trouble"
        failure={pressTrouble}
        title={shipTroubleTitle(pressTrouble.code, pressTrouble.step)}
        retryLabel="Try Again"
        /* A read that was already sent refuses every second send, so it offers none. */
        onRetry={going.length === 0 || pressTrouble.code === 'already_published' ? undefined : () => startPress(pressTrouble.press)}
        busy={push !== 'idle'}
        disabled={tableLanding}
      />
    ) : drawnResult !== null && !checkNews ? (
      <PressResultLine result={drawnResult} floor={cut} next={going} busy={liveBusy} offBy={readPercent === null ? lineWhyId : undefined} onReadAgain={readAgain} />
    ) : pressTrouble !== null ? (
      <Notice
        tone="warn"
        className="pricing-send-trouble"
        title="These prices could not be written, so nothing was sent."
        detail={pressTrouble.unwritten}
        compact
      />
    ) : shipTrouble !== null ? (
      <FailureNotice compact className="pricing-send-trouble" failure={shipTrouble} title="Banchi could not read this batch." retryLabel="Try Again" onRetry={reload} />
    ) : newReadFailed && readSaysIt ? (
      /* The notice above says why and carries the presses. */
      <Notice tone="warn" compact className="pricing-send-trouble" title="Your price is kept, not sent." />
    ) : newReadFailed ? (
      <Retry
        compact
        className="pricing-send-trouble"
        /* A sign-in refusal that a save answered is not said again. */
        title={readTrouble === null ? 'Your price is kept, not sent.' : `${readFailedTitle(readTrouble)} Your price is kept, not sent.`}
        {...(readTrouble === null ? {} : readSaid(readTrouble))}
        retryLabel="Try Again"
        busy={liveBusy}
        disabled={readPercent === null}
        onRetry={readAgain}
      />
    ) : reloaded !== null && check.outcome === null ? (
      <PressResultLine result={reloaded} floor={cut} next={going} busy={liveBusy} offBy={readPercent === null ? lineWhyId : undefined} onReadAgain={readAgain} />
    ) : readView && check.outcome !== null && closed !== 'held' ? (
      <MarkdownCheckLine check={check} floor={sheet?.floor ?? cut} />
    ) : null

  const sendBar = !readView && !staleRead && (barLoading || loaded.length > 0 || listed.size > 0 || barKept)
  /* A STOPPED LIVE CHECK IS THIS SCREEN'S TO SAY. The send card says it, so where that card is not drawn, the
     line above the list says it, never both. A live read that the same sign-in stopped says it already. */
  const checkSaid = sendBar || readSaysIt || checkExpired === null || signIn.answeredElsewhere(checkExpired) ? null : checkExpired
  /* A save's receipt no longer says what stopped, so its press names the act. */
  const checkPress = (label: 'Try Again' | 'Check Again') => (
    <Button size="sm" icon="refresh" busy={sends.checking} disabled={sends.checking} onClick={() => void runLiveCheck(true)}>
      {label}
    </Button>
  )
  /* WHAT THE LINE SAYS OF THE READ WHEN NOTHING ELSE TAKES IT. A published read says what TCGplayer took, not what was asked. */
  const took = publishedHere?.stamp === stamp ? publishedHere.took : (readPushed?.accepted ?? 0)
  const asked = publishedHere?.stamp === stamp ? publishedHere.of : (readPushed?.rows ?? 0)
  const stayed = readPushed?.outcome?.unchanged?.length
  const wentAt = publishedAt === null ? '' : clockTime(publishedAt)
  /* A SEND THE CHECK AFTER THE WAIT FOUND LIVE CARRIES THE CHECK'S TIME, not the publish's, so it names none. */
  const liveWords =
    readPushed?.unknown?.resolved === 'live'
      ? 'These prices are live.'
      : stayed === 0 || (stayed === undefined && took >= asked)
        ? `These prices went live at ${wentAt}.`
        : took < asked
          ? `TCGplayer took ${took} of ${count(asked, 'price')} at ${wentAt}.`
          : `These prices were sent at ${wentAt}.`
  const says =
    closed === 'published' && liveBusy
      ? 'Reading what is live at TCGplayer…'
      : wasSent && ((stamp !== null && sentOuts.has(stamp)) || closed !== 'published')
        ? sentCount === null
          ? 'The prices in that send are live'
          : `Sent ${sentCount} ${sentCount === 1 ? 'price' : 'prices'} to TCGplayer`
        : closed === 'published'
          ? noPercent
            ? liveWords
            : `${liveWords} Your next price starts a new read.`
          : closed === 'held'
            ? word === 'sending'
              ? 'These prices are being sent to TCGplayer.'
              : unrecorded
                ? stagedHeld ? UNRECORDED_STAGED : UNRECORDED
              : stagedHeld
                ? HELD_STAGED
                : shipTroubleTitle('send_unknown')
            : going.length === 0
              ? 'Type a price on a listing to change it.'
              : `${going.length} new ${going.length === 1 ? 'price' : 'prices'} ready`

  const bar =
    sendBar ? (
      <aside className="pricing-bar" data-float-ceiling="" ref={measureBar} role="region" aria-label="Send to TCGplayer" aria-busy={barLoading ? 'true' : undefined}>
        {figures === null ? tally : null}
        {barLoading || figures === null ? null : (
          /* THE FIGURES THE PRESS WILL CARRY, in the mockup's words: copies in all, then each kind with its total. */
          <div className="pricing-figures" role="complementary" aria-label="Send to TCGplayer">
            {/* COPIES AND PRICE CHANGES ARE COUNTED APART. A SEND THAT HOLDS NO NEW COPY NEVER SPEAKS OF COPIES. */}
            <p className="pricing-figures-head">
              {takeOnly ? (
                `${count(heldForSale, 'copy', 'copies')} ready to come off.`
              ) : (
                <>
                  {[
                    carries.copies > 0 || carries.prices.length === 0 ? count(carries.copies, 'copy', 'copies') : null,
                    carries.prices.length > 0 ? count(carries.prices.length, 'price change', 'price changes') : null,
                  ]
                    .filter((part): part is string => part !== null)
                    .join(' and ')}{' '}
                  ready to send.
                </>
              )}
            </p>
            {/* THE LINE KEEPS THE HEIGHT OF ITS LONGEST TEXT (D313) and its parts sit close: an unseen copy of it, every part
                at its longest, shares the one cell (`.bn-room`). A floor save or a rule press changes the counts, and the list
                under the bar does not move for it. */}
            <div className="bn-room">
              <p className="pricing-figures-parts">
                <span>
                  <b>{countText(figures.fresh)}</b> new, listing for <Money value={figures.freshCents / 100} />
                </span>
                <span>
                  <b>{countText(figures.up)}</b> {figures.up === 1 ? 'rise' : 'rises'}, up <Money value={figures.upCents / 100} /> in all
                </span>
                <span>
                  <b>{countText(figures.down)}</b> {figures.down === 1 ? 'fall' : 'falls'}, down <Money value={figures.downCents / 100} /> in all
                </span>
                <span>
                  <b>{countText(figures.typed)}</b> typed by you, listing for <Money value={figures.typedCents / 100} />
                </span>
                <span>
                  <b>{countText(keptOff)}</b> kept off TCGplayer, {keptWords} {heldOff}
                </span>
                <span data-tone={behind.length > 0 ? 'warn' : undefined}>
                  <b>{countText(behind.length)}</b> {behind.length === 1 ? 'card needs' : 'cards need'} a price, not in this send{' '}
                  <Button size="sm" variant="ghost" className="bn-tile-act" data-off={behind.length === 0 ? 'true' : undefined} onClick={() => priceThem(behind)}>
                    Price Them
                  </Button>
                </span>
              </p>
              <div className="pricing-figures-most" aria-hidden="true">
                {[
                  `${ROOM_COUNT} new, listing for ${ROOM_MONEY}`,
                  `${ROOM_COUNT} rises, up ${ROOM_MONEY} in all`,
                  `${ROOM_COUNT} falls, down ${ROOM_MONEY} in all`,
                  `${ROOM_COUNT} typed by you, listing for ${ROOM_MONEY}`,
                  `${ROOM_COUNT} kept off TCGplayer, ${ROOM_COUNT} copies still for sale`,
                  `${ROOM_COUNT} cards need a price, not in this send Price Them`,
                ].map((longest) => (
                  <span key={longest} data-room={longest} />
                ))}
              </div>
            </div>
          </div>
        )}
        {barLoading ? (
          /* THE PENDING BAR DRAWS THE CARD'S OWN CLASSES AND NOTHING ELSE: the same press and doors, off, so the bar is the
             height it will be, and no read starts for a card that has no worklist yet (the mount stays inside its budget). */
          <div className="send-card">
            <div className="send-act">
              <Button variant="primary" size="lg" icon="send" className="pricing-emit send-press send-press-wide" disabled>
                <RestingLabel />
              </Button>
              <IconButton icon="more" label="More Send Options" className="send-more-press" disabled />
              <Button variant="quiet" icon="download" className="send-door" words="word-only-control" disabled>
                Download
              </Button>
              <Button variant="quiet" icon="refresh" className="send-door" disabled>
                Refresh
              </Button>
              <SendCap disabled />
              <UnreadSlot />
            </div>
            <PricesList pending prices={[]} moves={[]} cards={cards} />
          </div>
        ) : (
          <SendCard
            readSaysIt={readSaysIt}
            runs={loaded}
            carries={carries}
            oneList={figures !== null}
            onNoFile={noteNoFile}
            afterReload={moreAfterReload}
            cards={cards}
            carried={carried}
            heldToQueue={rows.some((row) => row.held_to_queue === true)}
            settled={!dirty && !saving && ticksPending === 0}
            pricesRead={pricesRead}
            floor={sheet?.floor ?? cut}
            onReadPrices={readPricesAgain}
            saveFailed={saveFailed}
            saveUnconfirmed={saveUnconfirmed}
            quantities={quantitiesAsked}
            listed={work?.live ?? NOTHING_LISTED}
            unsettled={unsettledPress}
            owed={owedTakeOffs}
            revision={readRevision}
            held={loading}
            read={landed}
            onWent={noteSent}
            onSent={afterSend}
            onLapsed={lapseTicks}
            onReread={reload}
            onReadAfresh={pressReload}
            onPress={notePress}
          />
        )}
      </aside>
    ) : staleRead ? (
      <aside className="pricing-bar" data-float-ceiling="" ref={measureBar} role="region" aria-label="Send these prices">
        {/* THE SENTENCE AND A FAILED READ SHARE ONE LINE, so Read Again never moves (D313). */}
        <div className="pricing-says-slot">
          <p className="pricing-bar-says" data-off={readTrouble === null ? undefined : 'true'} aria-hidden={readTrouble === null ? undefined : true}>
            {sheet?.at ? `This read was taken on an earlier day, ${absoluteDate(sheet.at)}. ` : 'This read has no date. '}
            {noPercent ? (
              <span id={barWhyId}>It has no percent under, so press Change to set one.</span>
            ) : (
              'Read again to see what would change.'
            )}
          </p>
          {readTrouble === null ? null : (
            <div className="pricing-line-trouble" role="status">
              <Icon name="alert" size={16} />
              <span>{readFailedTitle(readTrouble)} Nothing was sent.</span>
              <ServerSaid detail={readSaid(readTrouble).detail} />
            </div>
          )}
        </div>
        <div className="send-card">
          <div className="send-act">
            <Button
              variant="primary"
              size="lg"
              icon="refresh"
              className="send-press"
              busy={liveBusy}
              disabled={liveBusy || readPercent === null}
              aria-describedby={readPercent === null ? barWhyId : undefined}
              onClick={readAgain}
            >
              Read Again
            </Button>
            <UnreadSlot className={markdownCheckClass(check.outcome)}>
              <MarkdownCheckEnd check={check} floor={sheet?.floor ?? cut} />
            </UnreadSlot>
          </div>
        </div>
      </aside>
    ) : readView ? (
      <aside className="pricing-bar" data-float-ceiling="" ref={measureBar} role="region" aria-label="Send these prices">
        {/* THE SAYS LINE AND EVERY FAILURE SHARE ONE RESERVED LINE, so the press below never moves (D313). */}
        <div className="pricing-says-slot">
          <div className="pricing-says" data-off={trouble === null ? undefined : 'true'} aria-hidden={trouble === null ? undefined : true}>
            <p className="pricing-bar-says" data-off={trouble === null ? undefined : 'true'}>
              {says}
            </p>
            {/* A PUBLISHED READ STARTS THE NEXT ONE BY ITSELF, so only a sent read not yet listed as published names the press.
                With no percent to read at, neither happens, so both name the settings. */}
            {noPercent && (wasSent || closed === 'published') ? (
              <p className="pricing-bar-next">To change a price now, press Change and set a percent.</p>
            ) : wasSent && closed !== 'published' ? (
              <p className="pricing-bar-next">To change a price now, press Read Again.</p>
            ) : null}
          </div>
          {trouble}
        </div>
        {/* A PRICE THE BUTTON DID NOT NAME IS NEVER SENT (D273): the earlier prices that ride are
            named here, card by card, before the press. */}
        {ridesGoing.length === 0 ? null : (
          <details className="pricing-earlier">
            <summary>
              {`${ridesGoing.length} of them ${ridesGoing.length === 1 ? 'is a price' : 'are prices'} you typed before, above the live price`}
            </summary>
            <ul>
              {ridesGoing.map((row) => (
                <li key={row.sku}>
                  {row.name}: <Money value={Number(row.was)} /> to <Money value={Number(row.price)} />
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="send-card">
          <div className="send-act">
            <Button
              variant="primary"
              size="lg"
              icon="send"
              className="pricing-emit send-press pricing-press-read"
              busy={push === 'sending'}
              disabled={push !== 'idle' || going.length === 0 || closed !== null || sendHeld || moved || tableLanding}
              aria-describedby={sendHeld ? troubleId : undefined}
              onClick={() => startPress('sending')}
            >
              {going.length === 0 ? 'Send to TCGplayer' : `Send ${going.length} ${going.length === 1 ? 'Price' : 'Prices'} to TCGplayer`}
            </Button>
            <span className="bn-sr" role="status">
              {push === 'sending' ? 'Checking TCGplayer, then sending…' : push === 'writing' ? 'Writing the file…' : ''}
            </span>
            {/* THE PRESS KEEPS ITS WORDS WHILE IT RUNS (D313): the spinner says it
                is busy, and the status line says what it is doing. */}
            <IconButton
              icon="download"
              label="Download File"
              busy={push === 'writing'}
              disabled={push !== 'idle' || going.length === 0 || closed !== null || tableLanding}
              onClick={() => startPress('writing')}
            />
            {!wroteUpload || (push !== 'idle' && !linkHeld) ? null : (
              <a className="bn-btn" href={markdownFileUrl(stamp, 'import.csv')} download="import.csv">
                <Icon name="download" size={16} />
                import.csv
              </a>
            )}
          </div>
        </div>
      </aside>
    ) : null

  /* THE STATUS SLOT: what a press or a read answered, in one place (D313: it never moves rows). */
  const standingFailure = saveFailure ?? failure
  const status = (
    <>
      {standingFailure === null || table === null ? null : (
        <SettingsTrouble failure={standingFailure} compact>
          {/* A CONFLICT HAS SOMEWHERE TO GO: the file moved under this screen, and re-reading
              costs what is unsaved, so the press says so. */}
          {standingFailure.code !== 'corpus_moved' ? null : (
            <Button size="sm" variant="quiet" icon="refresh" onClick={pressReload}>
              Read Prices Again, Losing What Is Unsaved Here
            </Button>
          )}
        </SettingsTrouble>
      )}
      {(work?.skipped ?? []).length === 0 ? null : <SkippedNotice skipped={work?.skipped ?? []} runs={runs} />}
      {queued === 0 ? null : (
        <Notice
          tone="warn"
          compact
          title={
            loaded.length === 1
              ? `${queued} ${queued === 1 ? 'card of this batch waits' : 'cards of this batch wait'} in Review.`
              : `${count(queued, 'card waits', 'cards wait')} in Review.`
          }
        />
      )}
      {!readSaysIt || liveExpired === null ? null : (
        <SignInNotice
          signIn={signIn}
          stopped={LIVE_STOPPED}
          code={liveExpired.code}
          detail={liveExpired.message}
          /* With no saved sign-in the read may also pass by itself, so its Try Again stays beside the press. */
          beside={isSignInExpired(liveExpired.code) ? undefined : retryReadPress}
          again={retryReadPress}
        />
      )}
      {checkSaid === null ? null : (
        <SignInNotice
          signIn={signIn}
          stopped={LIVE_STOPPED}
          code={checkSaid.code}
          detail={checkSaid.message}
          beside={checkPress('Try Again')}
          again={checkPress('Check Again')}
        />
      )}
      {!queuedUnread ? null : (
        <Retry compact title="Banchi could not read which cards wait in Review." busy={loading} retryLabel="Try Again" onRetry={pressReload} />
      )}
    </>
  )
  /* THE STATUS SLOT IS DRAWN ONLY WHEN IT HOLDS SOMETHING. Its answers here are states of a load
     (a run that could not be read, cards waiting in Review) or a failed save, never the answer to
     a press on a row: the trend sentence has its own reserved place on the rule line, and a
     preset's note is said in the sheet that was pressed. So an empty slot would only be a band of
     nothing above the list. */
  const hasStatus =
    (standingFailure !== null && table !== null) || (work?.skipped ?? []).length > 0 || queued > 0 || readSaysIt || checkSaid !== null || queuedUnread

  /* ------------------------------------------------------------------------ the empty states */

  const empty: ReactNode =
    loading || table !== null
      ? null
      : failure !== null ? (
          /* THE SERVER'S OWN SENTENCE NAMES THE CAUSE (UX-126), and the retry looks like every
             other retry. No claim about the runs is drawn under it. */
          <Retry title={screenLine(failure)} code={failure.code} detail={failure.message} busy={loading} retryLabel="Try Again" onRetry={reload} />
        ) : roster.length === 0 ? (
          <EmptyState
            icon="tag"
            title="Empty"
            body="Read what is live at TCGplayer, or add cards in Review."
            actions={
              <>
                <Button variant="primary" icon="refresh" busy={liveBusy} disabled={liveBusy} onClick={() => setLiveSettings(true)}>
                  Refresh
                </Button>
                <Button icon="play" onClick={() => (window.location.hash = '#/review')}>
                  Go to Review
                </Button>
              </>
            }
          />
        ) : picked.size > 0 ? (
          <EmptyState
            icon="filter"
            title={titleCase('Nothing to price in that pick', true)}
            body="Every card there already has an answer."
            actions={
              <Button variant="primary" icon="x" onClick={clearPicked}>
                Show everything unsent
              </Button>
            }
          />
        ) : (
          <EmptyState icon="check" title="Everything is sent" body="Every copy is at TCGplayer, kept off it, or gone from your cards." />
        )

  const showList = table !== null

  /* EVERY "WHAT THE SERVER SAID" OF THE BAR IS A REGION THE KEYBOARD SCROLLS: the bar sticks, so page scroll does not move it. */
  const stuckBar = <SaidRegion.Provider value>{bar}</SaidRegion.Provider>

  /* THE OVERLAYS SIT BESIDE THE PAGE, NOT IN IT: `Page` draws `empty` in place of its children,
     and the empty states have presses that open these sheets. */
  return (
    <>
      <Page
      className="pricing"
      icon="tag"
      actions={actions}
      toolbar={toolbar}
      toolbarLabel="Which rows"
      status={hasStatus ? status : undefined}
      loading={loading && table === null && !barLoading}
      empty={
        showList || empty === null || !barKept ? (showList ? undefined : empty) : (
          /* A TAKE-OFF OWED, OR A FILE NEVER SAVED, KEEPS THE BAR even with nothing else to send: the empty state sits under it. */
          <div className="pricing-body">
            {stuckBar}
            {empty}
          </div>
        )
      }
    >
      <div className="pricing-body" data-live={readView ? 'true' : undefined}>
        {stuckBar}
        {/* THE LIST'S OWN LOADING SHAPE SITS UNDER THE BAR, which `Page` would otherwise draw alone. */}
        {barLoading ? <Loading /> : (
        <>
        {/* ONE BLOCK SAYS HOW FRESH EVERYTHING IS: the time, the press, and under them the price moves and
            how the daily and trends reads ended. A read opened by its stamp has no refresh, so it draws the moves alone. */}
        {(() => {
          const moves = (
            <PriceMovers
              bare={!readView}
              trendsNote={readView || saved === null ? null : saved.note}
              trendsLoading={readView || (saved === null && !savedFailed)}
              trendsFailed={savedFailed}
              narrow={narrow}
              refreshed={refreshed}
              saidByRefresh={readView ? undefined : refreshSaid(refresh.state, refresh.refused, savedSince)}
            />
          )
          return readView ? (
            moves
          ) : (
            <PricesAsOf
              signIn={signIn}
              state={refresh.state}
              unread={refresh.unread}
              refused={refresh.refused}
              readStopped={readSaysIt}
              onPress={(force) => {
                resetSignIn()
                refresh.press(force)
              }}
            >
              {moves}
            </PricesAsOf>
          )
        })()}
        {ruleLine}
        {valueLine === null || readView ? null : (
          <p className="pricing-value-line">
            Value line <Money value={Number(valueLine)} />. A card worth this or more waits for you.
          </p>
        )}
        {readOnly || sheet === null ? null : readLine}
        {/* UN-11: outlives the toast, and a reload. Gone once a send has carried a cleared
            SKU (`clear_built_on`) — the next read finds no `last_clear`. */}
        {kept.length === 0 ? null : (
          <Notice tone="info" className="pricing-restore-clear">
            {/* ONE LINE PER KEPT CLEAR, newest first, each with its own Restore. Past three,
                the rest fold behind "and N more". */}
            {(allClears ? kept : kept.slice(0, 3)).map((clear) => (
              <span key={clear.id ?? clear.at} className="pricing-restore-clear-row">
                <Button size="sm" variant="quiet" icon="undo" disabled={restoreBusy} onClick={() => void doRestoreClear(clear)} words="word-only-control">
                  Restore {clear.count} cleared, {clockTime(clear.at * 1000)}
                </Button>
              </span>
            ))}
            {!allClears && kept.length > 3 ? (
              <Button size="sm" variant="quiet" onClick={() => setAllClears(true)} words="word-only-control">
                and {kept.length - 3} more
              </Button>
            ) : null}
          </Notice>
        )}
        {readView ? null : <UnreachableLine at={work?.unreachable ?? null} />}

        {table !== null && table.length === 0 ? (
          readView ? (
            <EmptyState icon="tag" title="Nothing live in that read" body="Every row TCGplayer returned was sold out." />
          ) : (
            <EmptyState icon="check" title="Nothing to Price Yet" body="Every copy is at TCGplayer, kept off it, or gone from your cards." />
          )
        ) : (
          <>
          {rows.length === 0 ? null : (
            <FilterBar<PricingSortKey>
              className="pricing-filterbar"
              facets={facets}
              value={facetPicks}
              onChange={setFacetPicks}
              count={{ shown: drawn.reduce((sum, group) => sum + group.rows.length, 0), total: rows.length, noun: { one: 'item', many: 'items' } }}
              search={{ query, onChange: setQuery, placeholder: 'Name, set, number or SKU…', label: 'Search This List' }}
              action={keptPress}
              sort={{ options: sortOptions, value: sort, onChange: setSort, defaultValue: SORT_AT_REST }}
            />
          )}
          {filtering && order.length === 0 ? (
            <EmptyState icon="search" title="Nothing matches" body="Loosen a filter." didYouMean={{ name: nearName, onPick: setQuery }} />
          ) : null}
          <div className="pricing-list" ref={measureList} data-copies={source.copies ? 'some' : 'none'} data-range={rangeOn ? 'some' : undefined} data-now={nowTrack ? 'some' : undefined} data-send={sendOn ? 'some' : undefined} data-filtered={filtering ? 'true' : undefined}
            // Focus leaving the list closes the card. The card takes no focus in this mode, so the list is all there is to stay in.
            onBlur={(event) => {
              const to = event.relatedTarget as Element | null
              // The card a door opens takes focus; that is still the list's card.
              if (!event.currentTarget.contains(to) && to?.closest('[data-history-float]') == null) setFloat(null)
            }}
          >
            <div className="pricing-caption" role="row">
              {sendOn ? <span className="pricing-send" role="columnheader">Send</span> : null}
              {source.copies ? <span /> : null}
              {/* "ITEM", NOT "CARD" (the owner's add-on, 2026-09-26): the rows include sealed
                  product too, which is not a card. */}
              <span role="columnheader">Item</span>
              <SortHeader grid className="pricing-col-market" sortKey="price" value={sort} onChange={setSort} rest={SORT_AT_REST}>Market</SortHeader>
              <SortHeader grid className="pricing-col-low" sortKey="low" value={sort} onChange={setSort} rest={SORT_AT_REST}>Lowest</SortHeader>
              {rangeOn ? (
                <SortHeader grid className="pricing-col-range" sortKey="range" value={sort} onChange={setSort} rest={SORT_AT_REST}>Range 7d</SortHeader>
              ) : null}
              <span className="pricing-col-trend" role="columnheader">Trend</span>
              {source.copies ? <span className="pricing-col-qty" role="columnheader">Qty</span> : null}
              {nowTrack ? <span className="pricing-now-ghost" aria-hidden="true" /> : null}
              <SortHeader grid className="pricing-col-price" sortKey="asking" value={sort} onChange={setSort} rest={SORT_AT_REST}>{readView ? 'New price' : 'Price'}</SortHeader>
              {source.copies ? <span className="pricing-col-src" role="columnheader">From</span> : null}
              <span />
            </div>
            {drawn.map((group) => (
              <section className="pricing-group" key={group.head} aria-label={group.head}>
                {group.head === '' ? null : (
                  <h2 className="pricing-group-head" data-empty={group.rows.length === 0 ? 'true' : undefined}>
                    <span className="pricing-group-why">{group.head}</span>
                    <span className="pricing-group-count">{group.rows.length}</span>
                    {group.lede === undefined ? null : <span className="pricing-group-lede">{group.lede}</span>}
                  </h2>
                )}
                {group.rows.map((sku, index) => {
                  /* The listing this row prices from, or whose suggestion it is offered. */
                  const own = listed.get(sku.sku)
                  const offer = offerRows.has(sku.sku) ? liveBySku.get(sku.sku) : undefined
                  const offered = offerPrice(sku)
                  const standing = offered === null ? shownOn(sku) : undefined
                  const unsaved = unsavedSays(sku.sku)
                  const from = fromWord(sku)
                  return (
                  <PricingRow
                    key={sku.sku}
                    sku={sku}
                    index={index}
                    source={source}
                    send={sendOn}
                    standing={standing}
                    unsent={savedOn(sku) !== null}
                    notSent={(() => {
                      /* A typed price that TCGplayer's price moved under, while its field still draws it. */
                      if (movedTyped[sku.sku] !== undefined && own !== undefined && savedOn(sku) !== null) {
                        return whyNotSent({ why: 'live_moved' }, cut, true)
                      }
                      /* What a send left behind, else what a press leaves out for its price alone: the next press, or
                         once the read is sent, the send that passed this saved price by. */
                      const said = saidOf(sku.sku)
                      if (said !== undefined && stillStayed(said, standing, cut)) return whyNotSent(said, cut, true)
                      if (!readView || sheet?.stamp !== stamp) return null
                      if (wasSent ? !passedBy(sku.sku) : readStale || closed !== null) return null
                      const why = staysOut(sku.sku)
                      return why === 'earlier_lower' || why === 'below_floor' || why === 'unreadable' ? whyNotSent({ why }, cut, true) : null
                    })()}
                    sentSuggestion={readsAsSuggestion(sku.sku)}
                    sent={savedOn(sku) !== null && wentOut(sku.sku)}
                    flag={liveFlag(flagOf(sku, standing, source.locked(sku.sku) !== null, cut, own !== undefined), readView || oneList)}
                    typed={typedHere.has(sku.sku) || typedMarks[sku.sku] !== undefined}
                    suggestion={offered ?? suggestionFor(sku)}
                    fieldKey={offered ?? 'own'}
                    unsaved={unsaved}
                    from={unsaved !== null && from === 'You' ? null : from}
                    hasLive={own !== undefined || liveBySku.has(sku.sku)}
                    behind={behindLine(sku)}
                    /* The held rows' own heading already says it, so a row filed under it does not: its copies line counts them.
                       A row with no copy held back (TCGplayer holds them all) says its own line under any heading. */
                    heldForRead={!readView && !underHeldHead(sku, group.head) ? (sku.held_for_read ?? null) : null}
                    heldUnderHead={!readView && underHeldHead(sku, group.head) ? (sku.held_for_read_copies ?? 0) : 0}
                    load={loadKey}
                    boughtAtLoad={boughtAtLoad?.get(sku.sku)}
                    unpriced={!readView && behindLine(sku) === null && sku.bucket === 'listable' && owesPrice(sku) ? lacks(sku) : null}
                    was={!nowTrack ? undefined : (() => {
                      /* EVERY CARD WITH A LIVE LISTING, whether or not this row prices from it. */
                      const one = own ?? (readView ? undefined : liveBySku.get(sku.sku))
                      if (one === undefined) return null
                      const value = shownOn(sku)
                      const shown = typeof value === 'string' && value.trim() !== '' ? (moneyField(value) ?? value.trim()) : moneyField(own === undefined ? (offered ?? suggestionFor(sku)) : one.price)
                      return shown !== null && centsOf(shown) !== centsOf(one.asking) ? moneyField(one.asking) : null
                    })()}
                    fresh={
                      readView || own !== undefined || offer !== undefined
                        ? undefined
                        : {
                            reason:
                              valueLine !== null && tickableFresh(sku) ? (
                                <>
                                  Worth <Money value={Number(valueLine)} /> or more. Check the price before it goes.
                                </>
                              ) : null,
                            tick: typedBox(sku) ?? (tickableFresh(sku) ? freshTick(sku) : null),
                          }
                    }
                    listed={(() => {
                      if (own !== undefined) {
                        const ticking = own.source === 'Suggested' && source.locked(sku.sku) === null && !isWithheld(answerFor(sku))
                        const figure = (savedAtLoad.has(sku.sku) || startsSaved(sku.sku)) && own.source === 'Suggested'
                        return {
                          reason: figure ? <ReasonWithFigure listing={own} /> : own.reason,
                          room: roomOf(own, figure),
                          priceGoes: ticking && tickedOf(sku.sku),
                          tone: own.group === 'needs_you' ? ('warn' as const) : ('quiet' as const),
                          suggested: own.source === 'Suggested',
                          /* A TYPED PRICE GOES, SO ITS BOX READS TICKED until he unticks it. `tickedOf` alone says whether
                             the suggestion goes in its place. */
                          tick: ticking
                            ? {
                                on: tickedOf(sku.sku) || (typedMarks[sku.sku]?.hand === true && listedTyped[sku.sku] !== undefined && !boxOff(sku.sku)),
                                /* An untick over a suggestion that stands in place of a typed price gives the typed price back. */
                                onChange: (on: boolean) =>
                                  !on && listedTyped[sku.sku] !== undefined && tickOverTyped(sku.sku) ? dropTick(sku) : pressTick(sku.sku, on),
                              }
                            : null,
                        }
                      }
                      if (offer === undefined) return undefined
                      return {
                        /* A suggestion that a re-read took away has no figure to name (`rereadTicks`). */
                        reason: offer.source === 'Suggested' ? <ReasonWithFigure listing={offer} /> : offer.reason,
                        room: roomOf(offer, offer.source === 'Suggested'),
                        priceGoes: offerPrice(sku) !== null,
                        tone: offer.group === 'needs_you' ? ('warn' as const) : ('quiet' as const),
                        suggested: true,
                        /* COPIES THAT WAIT KEEP A TICK, whether or not the suggestion still stands on the row. */
                        tick:
                          typedBox(sku)?.on === false
                            ? typedBox(sku)
                            : offerOf(sku) !== null
                            ? { on: tickedOf(sku.sku), onChange: (on: boolean) => pressTick(sku.sku, on) }
                            : typedBox(sku) !== null
                              ? typedBox(sku)
                              : tickableFresh(sku)
                              ? freshTick(sku)
                              : null,
                      }
                    })()}
                    asking={readView ? (askingOf.get(sku.sku) ?? null) : own === undefined ? undefined : (own.asking ?? null)}
                    note={note !== null && note.sku === sku.sku ? note.text : null}
                    readAge={(() => { const at = source.readAtOf(sku); return typeof at === 'number' && Number.isFinite(at) && at > 0 ? relativeDate(at * 1000) : null })()}
                    trend={savedRead(saved, sku.sku)}
                    kept={keptStrip(saved, sku.sku)}
                    age={ageOf(sku.snap_at, asOf)}
                    range={rangeOn ? rangeOf(saved, sku.sku, asOf) : false}
                    asked={sendQty[sku.sku] ?? ''}
                    onAsked={(text) => setAsked(sku.sku, text)}
                    holding={holdFor === sku.sku}
                    onPriceFocus={(rowEl) => setFloat({ sku: sku.sku, anchor: rowEl })}
                    onDoor={(rowEl, door) => setFloat({ sku: sku.sku, anchor: rowEl, door })}
                    registerInput={(node) => {
                      if (node) inputs.current.set(sku.sku, node)
                      else inputs.current.delete(sku.sku)
                    }}
                    registerHold={(node) => {
                      if (node) holdButtons.current.set(sku.sku, node)
                      else holdButtons.current.delete(sku.sku)
                    }}
                    onHover={(on) => {
                      if (on) hovered.current = sku.sku
                      else if (hovered.current === sku.sku) hovered.current = null
                    }}
                    onPhoto={sku.positions.length === 0 || (own !== undefined && sku.in.length === 0) ? null : () => openPhoto(sku)}
                    onHold={() => toggleHold(sku)}
                    onUnhold={() => void unhold(sku)}
                    unholding={unholding === sku.sku}
                    onKey={(event) => onKey(event, sku)}
                    onCommit={(value) => commit(sku, value)}
                    onEdit={() => {
                      if (!touched.current.has(sku.sku)) touched.current.set(sku.sku, false)
                    }}
                    onFirstKey={() => {
                      const firstKey = touched.current.get(sku.sku) !== true
                      touched.current.set(sku.sku, true)
                      return firstKey && typeof standing !== 'string'
                    }}
                  />
                  )
                })}
              </section>
            ))}
          </div>
          </>
        )}
        </>
        )}
      </div>
      </Page>

      <PricingFloat
        opener={floatOpener}
        suggestionOf={(sku) => {
          const row = rows.find((one) => one.sku === sku)
          return row === undefined ? '' : suggestionFor(row)
        }}
      />

      <Popover open={runsOpen} onClose={() => setRunsOpen(false)} anchor={runsAnchor} label="Which cards to price" className="pricing-runs-pop">
        <PickRuns runs={roster} picked={picked} onToggle={toggleRun} onClear={clearPicked} />
      </Popover>

      {holdFor === null
        ? null
        : (() => {
            const sku = rows.find((one) => one.sku === holdFor)
            if (sku === undefined) return null
            const panel = <HoldPanel sku={sku} onSet={setHold} onCancel={closeHold} />
            return phone ? (
              <Sheet open onClose={closeHold} title={`Hold ${sku.name}`} icon="lock">
                {panel}
              </Sheet>
            ) : (
              <Popover open onClose={closeHold} anchor={holdAnchor} label={`Hold ${sku.name}`} className="pricing-holdpop">
                {panel}
              </Popover>
            )
          })()}

      <RuleSheet
        open={ruleOpen}
        onClose={() => setRuleOpen(false)}
        ruleSegment={ruleSegment}
        ruleName={activePreset?.label ?? (standingCustom !== null ? 'Custom' : 'Not set')}
        examples={examples}
        onRule={pickRule}
        customOn={customOn}
        customDraft={customDraft}
        customBad={customBad}
        onCustomDraft={(next, apply) => {
          setCustomDraft(next)
          if (apply && badPercent(next.kind, next.pct) === null) applyCustom(next)
          else setCustomBad(null)
        }}
        onCustomCommit={applyCustom}
        note={note !== null && note.sku === '' ? note.text : null}
        cut={cut}
        from={cutFrom}
        under={subCount}
        above={copyRows.length - subCount}
        stranded={stranded}
        runName={run === null ? null : (scopeName ?? run)}
        onCut={cutFrom === 'run' ? setRunCut : setCut}
        onRunCut={setRunCut}
      />

      <LiveSheet
        open={liveSettings}
        onClose={() => setLiveSettings(false)}
        asked={readAsked}
        busy={liveBusy}
        failure={liveSaid}
        signInRefusal={
          liveExpired === null || liveSaid === null ? null : (
            <SignInNotice signIn={signIn} stopped={LIVE_STOPPED} code={liveExpired.code} detail={liveExpired.message} compact={false} />
          )
        }
        cheap={cheapRows.length}
        cut={cut}
        note={note !== null && note.sku === '' ? note.text : null}
        held={tableLanding}
        onApplyCut={stamp === null ? null : applyCut}
        onPreset={applyPreset}
        onRead={(ask, file) => void readLive(ask, file)}
      />

      <PhotoSheet
        sku={photoSku}
        at={photoFor?.at ?? 0}
        onNext={() => setPhotoFor((current) => (current === null ? current : { sku: current.sku, at: current.at + 1 }))}
        onClose={() => setPhotoFor(null)}
      />

      <ClearPrices
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        clearable={clearable}
        worklist={worklistSkus}
        worklistName={worklistName}
        revision={revision.current || undefined}
        unsaved={dirty || saving}
        onCleared={onCleared}
      />
    </>
  )
}

/* ============================================================================== one row */

/** What the line under a price says, and only where it is NOT the default (UX-084): a held
 *  reason, a saved price that will not go, a missing price, a live listing's move. A typed price is the field's own
 *  check, and a saved one looks the same, so the line is what tells them apart. */
function fieldState(
  sku: MergedSku,
  standing: unknown,
  asking: string | null | undefined,
  unsent: boolean,
  sent: boolean,
  unpriced: string | null,
  sentSuggestion: boolean,
): { text: ReactNode; tone: 'quiet' | 'ok' | 'warn'; title?: string } | null {
  if (isWithheld(standing)) {
    // The human label is drawn; the machine string it stands for travels in the title (D86).
    const reason = heldReason(standing)
    // The owner's hold is said once, by the pill; the caption adds only another reason's short name.
    const label = reason === 'keeping' ? '' : ((HOLD_SHORT as Record<string, string>)[reason] ?? '')
    return label === '' ? null : { text: label, tone: 'quiet', title: `withheld: ${reason}` }
  }
  if (sent) return { text: 'Sent', tone: 'quiet', title: 'This price was sent. TCGplayer has not shown it yet.' }
  /* A SENT SUGGESTION WAS SENT AND HE DID NOT TYPE IT, so it is never "Not sent" and asks for no typing. It reads
     against TCGplayer's price as a typed figure does, and says nothing where the two agree. */
  if (unsent && !sentSuggestion) return { text: 'Not sent. Retype it.', tone: 'quiet', title: 'Type the saved price again to send it.' }
  if (asking !== undefined && asking !== null && typeof standing === 'string') {
    const now = Number(standing)
    const was = Number(asking)
    if (!Number.isNaN(now) && !Number.isNaN(was)) {
      if (now > was) return { text: 'Above the live price', tone: 'warn' }
      if (now === was) return sentSuggestion ? null : { text: 'Unchanged', tone: 'quiet' }
      return {
        text: (
          <>
            Down from <Money value={was} />
          </>
        ),
        tone: 'ok',
      }
    }
  }
  /* A TYPED PRICE ON A ROW WITH NO MARKET PRICE IS WHAT THE SEND LISTS AT (the owner's ruling), so
     the row says only that there is no market to compare it with. */
  if (sku.bucket === 'no_market_data') {
    /* A ROW WITH NO PRICE SAYS SO ONCE, in the From column ("No price yet", `fromWord`), not again under the field. */
    return typeof standing === 'string' ? { text: 'No market price', tone: 'quiet' } : null
  }
  return unpriced === null ? null : { text: unpriced, tone: 'warn' }
}

/** `door` is the history door that opened the card: the card takes focus and gives it back to the door. */
type FloatOpen = { readonly sku: string; readonly anchor: HTMLElement; readonly door?: HTMLElement }
type FloatOpener = (open: FloatOpen | null) => void

/** The history card's host (spec 9c). `opener` moves or closes it. The owner's sales for its chart come from the
 *  orders, read on the first open. */
function PricingFloat({ opener, suggestionOf }: { readonly opener: Ref<FloatOpener>; readonly suggestionOf: (sku: string) => string }) {
  const [float, setFloat] = useState<FloatOpen | null>(null)
  useImperativeHandle(opener, () => (open) => setFloat((was) => (was?.sku === open?.sku && was?.anchor === open?.anchor && was?.door === open?.door ? was : open)), [])
  const [orders, setOrders] = useState<readonly OrderRow[]>([])
  const ordersAsked = useRef(false)
  const [salesFailed, setSalesFailed] = useState(false)
  const [salesBusy, setSalesBusy] = useState(false)
  // A failed read leaves the chart without sale marks, and the card says so and draws the rest.
  // It also clears the ask, so the next open tries again.
  const readSales = useCallback(() => {
    ordersAsked.current = true
    setSalesBusy(true)
    getOrders()
      .then((payload) => {
        setOrders(payload.orders)
        setSalesFailed(false)
      })
      .catch(() => {
        ordersAsked.current = false
        setSalesFailed(true)
      })
      .finally(() => setSalesBusy(false))
  }, [])
  useEffect(() => {
    if (float === null || ordersAsked.current) return
    readSales()
  }, [float, readSales])
  const floatSku = float?.sku
  const fills = useMemo(() => (floatSku === undefined ? [] : fillsFor(floatSku, orders)), [floatSku, orders])
  if (float === null || !float.anchor.isConnected) return null
  const suggestion = suggestionOf(float.sku)
  return (
    <HistoryFloat
      sku={float.sku}
      anchor={float.anchor}
      mode={float.door === undefined ? 'focus' : 'door'}
      restoreFocus={float.door}
      fills={fills}
      salesFailed={salesFailed}
      salesBusy={salesBusy}
      onRetrySales={salesFailed ? readSales : undefined}
      suggestion={suggestion === '' ? undefined : suggestion}
      onClose={() => setFloat(null)}
    />
  )
}

/** A listing's reason with its suggested figure, for a row whose field may show another price. The figure is on the
 *  line, ticked or not, so a tick moves nothing. */
function ReasonWithFigure({ listing }: { readonly listing: LiveListing }) {
  /* The server's reason may end with or without a full stop, and the figure's sentence follows it. */
  return (
    <>
      {listing.reason.replace(/\.$/, '')}. Suggested <Money value={Number(listing.price)} />.
    </>
  )
}

/** Said on a row that holds a copy back while its new price goes. */
const PRICE_STILL_GOES = 'The price change still goes.'

/** One run of a reason line's words, money in its own face (D221). */
type Words = { readonly text: string; readonly money?: boolean }

/** The room a listing's line keeps for the longest words a new rule can give it (`reason_room`), with the figure's
 *  sentence where the line draws one. The figure is as wide as the largest price the listing carries. */
function roomOf(listing: LiveListing, figure: boolean): readonly Words[] | null {
  const words = (listing.reason_room ?? '').replace(/\.$/, '')
  if (words === '') return null
  if (!figure) return [{ text: `${words}.` }]
  const widest = Math.max(Number(listing.asking), Number(listing.price), Number(listing.market))
  return [{ text: `${words}. Suggested ` }, { text: moneyGrouped(widest), money: true }, { text: '.' }]
}

/** Words drawn unseen, to size a line. CSS writes them, so the line's text holds its own words alone. */
function ReasonGhost({ words }: { readonly words: readonly Words[] }) {
  return (
    <span className="pricing-reason-ghost" aria-hidden="true">
      {words.map((run, at) => (
        <span key={at} className={run.money === true ? MONEY_CLASS : undefined} data-words={run.text} />
      ))}
    </span>
  )
}

/** `value` as the row first drew it at this load. A rule press or a floor save reads figures again, and what sizes a
 *  row is taken from the load, so none moves for that (D313). The next load takes it again. */
function useAtLoad<T>(load: string, value: T): T {
  const [first, setFirst] = useState({ load, value })
  if (first.load !== load) setFirst({ load, value })
  return first.load === load ? first.value : value
}

/* REASON LINES ARE CUT IN ONE PASS: every line asked for is reset, then every one is read, then every cut is written. A
   read after a write lays the page out again, so lines cut one by one cost a layout for each row of the list. */
const linesToCut = new Set<HTMLElement>()

/** Cut `line`, with every other line asked for, before the next paint. */
function cutSoon(line: HTMLElement): void {
  if (linesToCut.size === 0) queueMicrotask(cutLines)
  linesToCut.add(line)
}

/* THE CUT SHOWS: words that run past the line's size end with an ellipsis at its last line. Only words that overflow by
   half a line or more are cut, so words that fit are never held to an old line count. */
function cutLines(): void {
  const lines = [...linesToCut].filter((line) => line.parentElement?.dataset['held'] !== undefined)
  linesToCut.clear()
  for (const line of lines) {
    delete line.dataset['cut']
    line.style.webkitLineClamp = ''
  }
  const clamps = lines.map((line) => {
    const height = parseFloat(getComputedStyle(line).lineHeight)
    return line.scrollHeight - line.clientHeight >= height / 2 ? Math.round(line.clientHeight / height) || 1 : 0
  })
  lines.forEach((line, at) => {
    if (!clamps[at]) return
    line.dataset['cut'] = 'true'
    line.style.webkitLineClamp = String(clamps[at])
  })
}

/* A LINE'S BOX TAKES ITS WIDTH FROM THE LIST, so a window made narrower or wider, or a turned screen, cuts it anew. */
let lineSizes: ResizeObserver | null = null

function watchLine(line: HTMLElement): () => void {
  lineSizes ??= new ResizeObserver((entries) => {
    for (const entry of entries) cutSoon(entry.target as HTMLElement)
  })
  lineSizes.observe(line)
  return () => lineSizes?.unobserve(line)
}

/** A row's one reason line. A rule press or a floor save reads the words again, and no row under it may move (D313). So
 *  the line's size is taken at the load: the load's words and `room`, the longest words a press can bring, size it
 *  unseen, and the current words lie over them. A line the load drew keeps its place when its words go. `load` names the
 *  load, so the next one takes the size again. */
function ReasonLine({
  load,
  id,
  tone,
  room,
  children,
}: {
  readonly load: string
  readonly id?: string
  readonly tone: 'warn' | 'quiet'
  readonly room: readonly Words[]
  readonly children: ReactNode
}) {
  const line = useRef<HTMLSpanElement | null>(null)
  /* The load and the words the line was last cut for. */
  const cutFor = useRef<string | null>(null)
  const watch = useCallback((node: HTMLSpanElement | null) => {
    if (node === null) return undefined
    line.current = node
    const stop = watchLine(node)
    return () => {
      stop()
      line.current = null
      cutFor.current = null
    }
  }, [])
  const empty = children === null || children === undefined || children === false
  const [first, setFirst] = useState<{ load: string; words: string; drawn: readonly Words[]; room: readonly Words[] } | null>(null)
  const [changed, setChanged] = useState<string | null>(null)
  useLayoutEffect(() => {
    const words = line.current?.textContent ?? ''
    if (first?.load !== load) {
      const drawn = Array.from(line.current?.childNodes ?? [], (node) => ({
        text: node.textContent ?? '',
        money: node instanceof Element && node.classList.contains(MONEY_CLASS),
      }))
      setFirst({ load, words, drawn, room })
      setChanged(null)
    } else setChanged(words === first.words ? null : words)
    /* A LINE IS CUT WHERE ITS WORDS OR ITS LOAD CHANGED, OR ITS SIZED BOX CAME ON (which `changed` can do): a redraw
       of the row with the same line cuts nothing. A change of the box's size is the observer's (`watchLine`). */
    const text = line.current
    if (text === null) return
    const now = text.parentElement?.dataset['held'] === undefined ? null : `${load}\n${words}`
    if (now !== null && now !== cutFor.current) cutSoon(text)
    cutFor.current = now
  }, [changed, children, first, load, room])
  const held = first?.load === load && first.words !== ''
  if (empty && !held) return null
  const sized = held && (changed !== null || first.room.length > 0)
  return (
    <span className="pricing-reason" data-tone={tone} id={id} data-held={sized ? 'true' : undefined} title={sized && changed ? changed : undefined}>
      {sized ? <ReasonGhost words={first.drawn} /> : null}
      {sized && first.room.length > 0 ? <ReasonGhost words={first.room} /> : null}
      <span className="pricing-reason-words" ref={watch}>
        {children}
      </span>
    </span>
  )
}

function PricingRow({
  sku,
  index,
  source,
  send,
  standing,
  unsent,
  notSent,
  sentSuggestion,
  sent,
  flag,
  typed,
  suggestion,
  fieldKey,
  listed,
  fresh,
  unsaved,
  from,
  hasLive,
  behind,
  heldForRead,
  heldUnderHead,
  load,
  boughtAtLoad,
  unpriced,
  was,
  asking,
  note,
  readAge,
  trend,
  kept,
  age,
  range,
  asked,
  onAsked,
  holding,
  onPriceFocus,
  onDoor,
  registerInput,
  registerHold,
  onHover,
  onPhoto,
  onHold,
  onUnhold,
  unholding,
  onKey,
  onCommit,
  onFirstKey,
  onEdit,
}: {
  sku: MergedSku
  index: number
  source: PricingSource
  /** The list draws a Send column: every row draws its cell, with the tick in it or empty. */
  send: boolean
  standing: unknown
  /** The field holds a saved price that no press carries (`savedOn`). */
  unsent: boolean
  /** Why a send left this card behind, while that still stands (`stillStayed`), or why its typed price waits, or null. */
  notSent: ReactNode
  /** A price this row holds is a sent suggestion, and not one the owner typed (`readsAsSuggestion`). */
  sentSuggestion: boolean
  /** That price went with a send the export does not hold yet (`wentOut`). */
  sent: boolean
  flag: Flag | null
  /** A price was typed on this row this visit. */
  typed: boolean
  suggestion: string
  /** A new value draws the field again, for a price that a tick changed. */
  fieldKey: string
  /** Set on a row with a live listing to answer for: the server's reason for its price, whether it suggests
   *  one, and the tick that keeps the suggestion in the next send (`null` where there is none to keep). */
  listed?: {
    reason: ReactNode
    /** The longest words a new rule can give `reason`, or null where no rule changes them. */
    room: readonly Words[] | null
    /** The row's new price is ticked to go. */
    priceGoes: boolean
    tone: 'warn' | 'quiet'
    suggested: boolean
    tick: { on: boolean; onChange: (on: boolean) => void } | null
  }
  /** Set on a new copy of the one list: the reason it waits for the owner, if it has one, and the tick that lets it go. */
  fresh?: { reason: ReactNode; tick: { on: boolean; onChange: (on: boolean) => void } | null }
  /** What the row says of a price the store does not hold (`unsavedSays`), or null where it holds it. */
  unsaved: string | null
  /** Where the price in the field comes from (Rule, Floor, You, Suggested, Last Sent, Live, or No price yet), or null. */
  from: string | null
  /** The card has a live listing, so "Now $x" can come to stand in its Now cell. */
  hasLive: boolean
  /** The reason line of a row the load found with no price, drawn in place of its other reason, or null. */
  behind: { words: string; tone: 'warn' | 'quiet'; room: string } | null
  /** Why copies of this card stay behind (a disputed read, or no listing for them now), said in the reason line, or null. */
  heldForRead: string | null
  /** How many copies the heading over this row holds back, or 0. */
  heldUnderHead: number
  /** The load the row is drawn from: its reason line takes its size once per load. */
  load: string
  /** Undefined unless orders had bought copies of this row at its load. */
  boughtAtLoad: BoughtAtLoad | undefined
  /** What a rule pressed this visit left the row without, said under the field, or null. */
  unpriced: string | null
  /** The price TCGplayer holds now, drawn before the arrow when the field holds a different one. Undefined
   *  where the list has no track for it. */
  was: string | null | undefined
  asking: string | null | undefined
  note: string | null
  readAge: string | null
  trend: TrendRead | undefined
  kept?: KeptTrend
  /** When this row's figures were read, as a date, only when older than the page's time by an hour. */
  age: string | null
  /** The Range 7d cell: `false` where the column is not drawn. */
  range: RangeRead | null | undefined | false
  asked: string
  onAsked: (text: string) => void
  holding: boolean
  /** The price field took focus: the row it sits in, which the history card floats above. */
  onPriceFocus: (row: HTMLElement) => void
  /** The history door was pressed: the row it sits in and the door itself, which gets focus back. */
  onDoor: (row: HTMLElement, door: HTMLElement) => void
  registerInput: (node: HTMLInputElement | null) => void
  registerHold: (node: HTMLButtonElement | null) => void
  onHover: (on: boolean) => void
  onPhoto: (() => void) | null
  onHold: () => void
  /** Put the copies the owner removed by hand back on the list. */
  onUnhold: () => void
  unholding: boolean
  onKey: (event: ReactKeyboardEvent<HTMLInputElement>) => void
  onCommit: (value: string) => void
  onFirstKey: () => boolean
  /** The field's text changed under a person's hand, an erasure included. */
  onEdit: () => void
}) {
  const withheld = isWithheld(standing)
  /** How the price is drawn: as the owner's own only where he typed it. */
  const answered = typeof standing === 'string' && !sentSuggestion ? 'typed' : 'suggested'
  const lockedWhy = source.locked(sku.sku)
  const why = withheld && standing !== 'unlisted' && standing.note ? standing.note : null
  const first = sku.positions[0] ?? null
  /* A locked row draws no field, so it gets no line about typing the price again. */
  const state = fieldState(sku, standing, asking, unsent && lockedWhy === null, sent && lockedWhy === null, unpriced, sentSuggestion)
  /* A ROW HAS ONE REASON LINE: an unpriced row's own words, else the listing's or the new copy's reason. A card held
     for a disputed read says so after it, and a row whose new price goes without that copy says that too. */
  const own = behind !== null ? behind.words : listed !== undefined ? (listed.reason === '' ? null : listed.reason) : (fresh?.reason ?? null)
  const held = heldForRead !== null && listed?.priceGoes === true ? `${heldForRead} ${PRICE_STILL_GOES}` : heldForRead
  const reason =
    held === null ? (
      own
    ) : own === null ? (
      held
    ) : (
      <>
        {typeof own === 'string' ? `${own.replace(/\.$/, '')}.` : own} {held}
      </>
    )
  /* WHAT THE LINE KEEPS ROOM FOR: the longest words a rule press can bring, with the held words after them. */
  const longest = behind !== null ? [{ text: behind.room }] : (listed?.room ?? null)
  const heldLongest = heldForRead === null ? '' : ` ${heldForRead}${listed?.suggested === true ? ` ${PRICE_STILL_GOES}` : ''}`
  const room = longest === null ? [] : [...longest, { text: heldLongest }]
  const reasonTone = heldForRead !== null ? 'warn' : behind !== null ? behind.tone : listed !== undefined ? listed.tone : 'warn'
  /* THE DRIFT LINE IS THERE AS THE LOAD DREW IT (D313). A rule press or a floor save can take a row past the drift edge
     or back, and its line would move every row under it. So a row drawn without one gets none until the next load, and a
     row drawn with one keeps its place when the words go. A price typed on the row is the person's own move. */
  const drift = flag?.kind === 'drift' ? flag : null
  const driftAtLoad = useAtLoad(load, drift !== null)
  const driftShown = typed || driftAtLoad ? drift : null
  /* THE TICK THAT LETS A SUGGESTION OR A NEW COPY THAT NEEDS THE OWNER GO, by its name. */
  const tick = listed?.tick ?? fresh?.tick ?? null
  /* THE QTY FIELD SHOWS ONLY WHERE IT CAN SAY SOMETHING (UX-084, TXT-08): more than one copy, or a
     figure already typed. A single copy goes, or is held, and a row with no copy to send has nothing
     to choose. A figure can fall under one already typed, so the field shows no more than can go. */
  const showQty = source.copies && !sku.at_cap && sku.add_to_quantity > 0 && (sku.copies > 1 || asked !== '')
  const shownAsked = asked !== '' && Number(asked) > sku.add_to_quantity ? String(sku.add_to_quantity) : asked
  /* ONE SENTENCE FOR "HOW MANY", NEVER TWO NUMBERS THAT DISAGREE (the owner's review,
     2026-09-26): the runs' own claim (`claimed_add`) never appears beside the copy count —
     it rode only the title, below — because "11 copies" next to "1 of 13 can go" read as a
     contradiction when the two are really different questions (what is on hand, and what a
     cap still lets go out). */
  const suggestedAtLoad = useAtLoad(load, listed?.suggested === true)
  /* A LINE THE LOAD DREW STAYS (D313): a re-read that finds every copy gone says 0 in it, so the row keeps its height. */
  const countedAtLoad = useAtLoad(load, (sku.on_hand ?? 0) > 0)
  const copiesLine =
    listed !== undefined && sku.in.length === 0
      ? null
      : sku.on_hand === undefined
      ? [sku.copies > 1 ? `${sku.copies} copies` : null, sku.over_cap ? `${sku.add_to_quantity} can be sent` : null]
          .filter((part): part is string => part !== null)
          .join(', ') || null
      : sku.on_hand > 0 || countedAtLoad
        ? heldUnderHead > 0 && sku.on_hand > 0
          ? `${sku.on_hand} on hand, ${heldUnderHead} held back`
          : /* "0 can be sent" beside a Send tick would read as false, so a row drawn suggested that adds none leaves it
             out. It stays out after a re-read, so the line never grows longer under the rows below. */
          suggestedAtLoad && sku.at_cap
          ? `${sku.on_hand} on hand`
          : `${sku.on_hand} on hand, ${sku.add_to_quantity} can be sent`
        : null
  return (
    <div
      className="pricing-row bn-stagger-item"
      style={{ '--i': index } as CSSProperties}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      data-answer={withheld ? 'held' : answered}
      data-cap={sku.at_cap ? 'full' : 'room'}
      data-has-live={hasLive ? 'true' : undefined}
      data-listed={listed?.suggested ? 'true' : undefined}
      data-flag={flag?.kind}
      data-hold={holding ? 'open' : undefined}
    >
      {send ? (
        <span className="pricing-send">
          {tick === null ? null : (
            <label className="bn-check pricing-tick">
              <input
                type="checkbox"
                checked={tick.on}
                aria-label={`Send the new price for ${sku.name}`}
                onChange={(event) => tick.onChange(event.currentTarget.checked)}
              />
            </label>
          )}
        </span>
      ) : null}
      {/* A LIVE LISTING HAS NO PHOTOGRAPH OF OURS: its thumbnail is the stock photo alone, with no press. */}
      {!source.copies ? null : <PricingThumb at={first} name={sku.name} onOpen={onPhoto} imageUrl={sku.image_url ?? null} />}

      {/* `data-dimmed`: a row at its limit dims its facts, and a way out among them stays at full ink (`WayFact`). */}
      <div className="pricing-id" data-dimmed={sku.at_cap ? 'true' : undefined}>
        {/* THE WHOLE NAME, for the column that cuts it with an ellipsis. */}
        <span className="pricing-name-line" title={displayName(sku.name, sku.row['Number'] ?? '')}>
          <ProductLink sku={sku.sku} name={sku.name} className="pricing-name">
            {displayName(sku.name, sku.row['Number'] ?? '')}
          </ProductLink>
        </span>
        {/* A REASON ONLY WHERE IT TELLS THE OWNER SOMETHING THE ROW DOES NOT ALREADY SHOW (the
            owner's review, 2026-09-26, and the add-on that followed it). "Worth $5 or more"
            repeats the Market figure two columns over. "No market price" repeats the Market
            column's own "—". Neither draws here — the row's place in "Needs you" already says
            it matters, and the empty Market cell already says why. A typed price adrift from
            market is the one real comparison nothing else on the row states, so it is the one
            case left, in plain words and never a coloured pill: colour marks a problem, never
            "this is worth money" or "this has no listing".
            ITS OWN LINE, NEVER INLINE AFTER THE NAME (the owner's review, 2026-09-26: "i
            dislike not having uniform centering" — inline after a name of variable length put
            the chip at a different x on every row). Every row's flag, when it has one, starts
            at the same x: the id column's own left edge. */}
        {driftShown !== null ? (
          <span className="pricing-flag" data-tone={driftShown.tone}>
            {driftShown.text}
          </span>
        ) : driftAtLoad && !typed ? (
          <span className="pricing-flag-room" aria-hidden="true">
            {'\u00a0'}
          </span>
        ) : null}
        <span className="pricing-meta">
          {/* "NEAR MINT" STAYS ON EVERY ROW (the owner's ruling, D137). */}
          {sku.condition === '' ? null : <span className="pricing-cond">{sku.condition}</span>}
          <span className="pricing-set" title={sku.set_name}>{sku.set_name}</span>
          {/* THE NUMBER ALWAYS DRAWS HERE, NEVER IN THE NAME (the owner's review, 2026-09-26:
              "Garganacl - 084/132" carried its number in the name while every other row carried
              it here — one fact, stated in two different places depending on the name). The
              name strips its own trailing copy of the number instead (`displayName`), so this
              is the one place the number reads, on every row alike. */}
          {sku.row['Number'] ? <span className="pricing-number">{sku.row['Number']}</span> : null}
          {sku.row['Rarity'] ? <span className="pricing-rarity">{sku.row['Rarity']}</span> : null}
        </span>
        {/* HOW MANY, IN ONE FACT (the owner's review, 2026-09-26): the single BOX/SECTION/CARD
            location is gone from this row — pricing is over every copy at once, and the one
            location for one copy answered a question nobody here is asking. The photograph's own
            sheet (PhotoSheet) still opens onto every copy's place, one at a time, for whoever
            wants it. "N copies" and "M can go" are stated once each, never against a third,
            unshown "claimed" figure that made an 11-copy row read "1 of 13 can go". */}
        <span className="pricing-meta pricing-where">
          {!source.copies || copiesLine === null ? null : (
            <span
              className="pricing-copies"
              /* F5 verbiage cut (row 97): the visible span below already says "sendable" —
                 this tooltip said "can go" for the same fact and would read as a second word
                 for one idea. */
              title={sku.over_cap ? `The runs claim ${sku.claimed_add}. ${sku.add_to_quantity} can be sent.` : undefined}
            >
              {copiesLine}
            </span>
          )}
          {sku.listing === null || (sku.listing.live ?? 0) === 0 ? null : (
            <LiveCount live={sku.listing.live} soldHere={sku.listing.sold_here} age={readAge} />
          )}
          {!source.copies || Math.max(sku.bought ?? 0, boughtAtLoad?.copies ?? 0) <= 0 ? null : (
            <BoughtPart name={sku.name} bought={sku.bought ?? 0} drawn={boughtAtLoad?.copies ?? 0} atLoad={boughtAtLoad?.capped ? boughtAtLoad.copies : 0} gone={(boughtAtLoad?.onHand ?? 0) - (sku.on_hand ?? 0)} orders={sku.bought_orders ?? []} />
          )}
          {(sku.listing?.held_copies ?? 0) <= 0 ? null : (
            /* D273 R-S4: the copies the owner took down by hand are held, never missing. The caption is
               prose; the control beside it is the way back (Unhold), with its own Undo. */
            <span className="pricing-removed">
              {sku.listing?.held_copies} removed by you
              <Button size="sm" variant="quiet" busy={unholding} disabled={unholding} onClick={onUnhold}>
                Unhold
              </Button>
            </span>
          )}
          {why === null ? null : <span className="pricing-why">“{why}”</span>}
        </span>
      </div>

      {/* WHY THE SERVER SUGGESTS THIS PRICE, in its own words (D59): the row's second line, under the name
          and the figures, so it reads on one line. A row has a live listing's reason or a new copy's, never both.
          One sentence is the screen's own: a suggestion that a re-read took away says so in the line it had (`rereadTicks`). */}
      <ReasonLine load={load} tone={reasonTone} room={room} id={behind === null ? undefined : `pricing-reason-${sku.sku}`}>
        {reason}
      </ReasonLine>

      {/* MARKET AND LOWEST ARE TWO COLUMNS ON A DESK AND ONE LABELLED LINE UNDER THE FACTS ON A NARROW ONE (list notes item 16): `display: contents` on a desk, a grid item of their own below it. */}
      <span className="pricing-refs">
        <span className="pricing-ref pricing-col-market" data-empty={sku.snap.market === null ? 'true' : undefined}>
          <span className="pricing-ref-label">Market </span>
          {/* The exact string `m` writes into the field; `Money` draws it to the same two places. */}
          {sku.snap.market === null ? '—' : <Money className="pricing-ref-money" value={Number(sku.snap.market)} />}
          {/* THE AGE HAS ITS LINE ON EVERY ROW, drawn or not, so a refresh moves no row (D313). */}
          <span className="pricing-ref-age">{age}</span>
        </span>
        <span className="pricing-ref pricing-col-low" data-empty={sku.snap.low === null ? 'true' : undefined}>
          <span className="pricing-ref-label">Lowest </span>
          {sku.snap.low === null ? '—' : <Money className="pricing-ref-money" value={Number(sku.snap.low)} />}
        </span>
      </span>
      {range === false ? null : (
        <span className="pricing-ref pricing-col-range" data-empty={typeof range === 'object' && range !== null ? undefined : 'true'}>
          {range === undefined ? (
            <span title="No sales history is saved for this card yet.">—</span>
          ) : range === null ? (
            <span title="Nothing sold in the last 7 days.">—</span>
          ) : (
            <span className="pricing-range-line">
              <Money value={range.low} /> to <Money value={range.high} />
            </span>
          )}
          <span className="pricing-ref-age" data-stale={typeof range === 'object' && range !== null && range.stale ? 'true' : undefined}>
            {typeof range === 'object' && range !== null && range.stale && range.through !== null ? absoluteDate(`${range.through}T12:00:00`) : null}
          </span>
        </span>
      )}
      <span className="pricing-col-trend">
        <TrendCell read={trend} kept={kept} />
      </span>

      {!source.copies ? null : (
        <span className="pricing-qty pricing-col-qty" data-asked={asked === '' ? undefined : 'true'}>
          {!showQty ? null : (
            <input name="bn-input"
              className="bn-input pricing-qty-input"
              type="text"
              inputMode="numeric"
              placeholder={String(sku.add_to_quantity)}
              aria-label={`How many of the ${sku.copies} copies of ${sku.name} go in this file`}
              title={`Blank sends ${sku.add_to_quantity}, every copy that can go. Type fewer to send fewer, or 0 for none. It counts for one send or download.${liveOf(sku).copies > 0 ? ' A 0 can stay after it. Clear it to send copies again.' : ''}`}
              value={shownAsked}
              onChange={(event) => {
                const text = event.currentTarget.value
                if (/^\d{0,3}$/.test(text)) onAsked(text)
              }}
              onBlur={() => {
                const value = Number.parseInt(asked, 10)
                if (!Number.isFinite(value)) return
                const kept = Math.min(value, sku.add_to_quantity)
                if (String(kept) !== asked) onAsked(String(kept))
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') {
                  onAsked('')
                  event.currentTarget.blur()
                }
              }}
            />
          )}
        </span>
      )}

      {/* WHAT TCGPLAYER HOLDS NOW, before the field, where the field holds a different price. Its own
          track, so the field keeps its place in the price cell. */}
      {was === undefined ? null : (
        <span className="pricing-now">
          <span className="pricing-now-ghost" aria-hidden="true" />
          {was === null || lockedWhy !== null || withheld ? null : (
            <span className="pricing-now-line">
              <span className="pricing-was">
                Now <Money value={Number(was)} />
              </span>
              <Icon name="arrowRight" size={14} className="pricing-to" />
            </span>
          )}
        </span>
      )}

      <div
        className="pricing-price pricing-col-price"
        data-float-price=""
        /* `unsaved` takes neither look below, so the check and the typed edge stand only for a price the store holds. */
        data-answer={lockedWhy !== null ? 'locked' : withheld ? 'held' : unsaved !== null ? 'unsaved' : answered}
      >
        {lockedWhy !== null ? (
          <span className="pricing-locked" title={lockedWhy}>
            {lockedWhy}
          </span>
        ) : withheld ? (
          <span className="pricing-held" title={`withheld: ${heldReason(standing)}`}>
            Kept off TCGplayer
          </span>
        ) : (
          <label className="pricing-field">
            <span className="pricing-currency" aria-hidden="true">
              $
            </span>
            <input name="pricing-input"
              key={fieldKey}
              className="pricing-input"
              type="text"
              inputMode="decimal"
              /* THE GHOST IS WHAT YOU ARE ASKING NOW, on the Live tab: a placeholder, so the first
                 digit replaces it and nothing is written by looking at it. A run opens FILLED with
                 the rule's answer, which is a value (D109). */
              placeholder={
                sku.bucket === 'no_market_data'
                  ? ''
                  : source.proposes
                    ? undefined
                    : (moneyField(sku.snap.now) ?? moneyField(suggestion) ?? undefined)
              }
              aria-label={`Price for ${sku.name}`}
              aria-describedby={behind === null ? undefined : `pricing-reason-${sku.sku}`}
              defaultValue={boxText(standing, suggestion, source)}
              onInput={onEdit}
              ref={registerInput}
              onFocus={(event) => {
                event.currentTarget.select()
                const rowEl = event.currentTarget.closest<HTMLElement>('.pricing-row')
                if (rowEl !== null) onPriceFocus(rowEl)
              }}
              onBeforeInput={(event) => {
                const native = event.nativeEvent as InputEvent
                const insert = native.data ?? ''
                if (insert === '') return
                const field = event.currentTarget
                // THE PREFILL CLEARS ON THE FIRST CHARACTER, one shot per field.
                if (onFirstKey()) field.value = ''
                const next = field.value.slice(0, field.selectionStart ?? 0) + insert + field.value.slice(field.selectionEnd ?? 0)
                if (!PRICE.test(next)) event.preventDefault()
              }}
              onKeyDown={onKey}
              onBlur={(event) => onCommit(event.currentTarget.value)}
            />
            <Icon name="check" size={13} className="pricing-price-check" aria-label="Your price" />
          </label>
        )}
        {note !== null ? (
          <span className="pricing-state pricing-state-warn pricing-refusal">{note}</span>
        ) : unsaved !== null || notSent !== null ? (
          /* THE TITLE IS THE LINE'S OWN WORDS, whole where two lines cut them. An answer that is not saved is said first,
             on a held or locked row too: its hold or release may be what was refused. */
          <span className="pricing-state pricing-state-warn pricing-stayed" ref={(line) => { if (line !== null) line.title = line.textContent ?? '' }}>
            {unsaved ?? <>Not sent: {notSent}</>}
          </span>
        ) : state === null ? null : (
          <span className={`pricing-state pricing-state-${state.tone}`} title={state.title}>
            {state.text}
          </span>
        )}
      </div>

      {/* WHERE THE PRICE COMES FROM, in its own column (under the price on a narrow desk). */}
      {!source.copies ? null : (
        <span className="pricing-src pricing-col-src">
          {from === null || lockedWhy !== null || withheld ? null : (
            <Pill outline size="sm" className="pricing-from">
              {from}
            </Pill>
          )}
        </span>
      )}

      {/* THE HISTORY DOOR (list.html item 17, spec 9c), BESIDE THE LOCK: the only way to a card that draws no price field. A row with a
          field is reached from the field, so its door keeps out of the tab order. */}
      <span className="pricing-acts">
        <IconButton
          icon="history"
          label={titleCase('Price history', true)}
          name={`${titleCase('Price history', true)} for ${sku.name}`}
          className="pricing-door"
          tabIndex={withheld || lockedWhy !== null ? undefined : -1}
          onClick={(event) => {
            const rowEl = event.currentTarget.closest<HTMLElement>('.pricing-row')
            if (rowEl !== null) onDoor(rowEl, event.currentTarget)
          }}
          {...{ 'data-float-door': '' }}
        />
        <IconButton
          ref={registerHold}
          icon={withheld ? 'unlock' : 'lock'}
          label={withheld ? 'Release' : 'Keep off TCGplayer'}
          name={withheld ? `Release ${sku.name}` : `Keep ${sku.name} off TCGplayer`}
          kbd="H"
          pressed={withheld}
          className="pricing-hold"
          onClick={onHold}
        />
      </span>
    </div>
  )
}

/* ======================================================================= the sheets */

/* THE BIG FIGURE, TYPED INTO DIRECTLY (D9): the `$` is drawn beside it, the alphabet is closed
   to money, Enter and blur commit, Escape puts back what stood. It holds its own draft and
   publishes nothing until a commit, so a half-typed figure never re-partitions the list. */
function BigMoney({ value, onCommit, label }: { value: string; onCommit: (next: string) => void; label: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    setDraft(value)
  }, [value])
  /* FINDING #6 (the Opus review round): Enter used to commit, then blur the field, whose own
   * `onBlur` committed AGAIN — one keystroke, two `onCommit` calls (two undo entries, two
   * toasts). `justCommitted` is set the instant Enter or Escape has already resolved the
   * field's own value; `onBlur` reads it once and clears it, so it never repeats a commit —
   * or a REVERT — that already landed.
   *
   * THE FINDING'S OTHER HALF — "only when the value changed" — is dropped on purpose. A
   * `commit(next) === value` guard silently ate the very first write for a field showing
   * its own default: `'the sub-threshold policy is answered from the start...'` types the
   * store's own $0.40 floor into a field already reading '0.40' and asserts one PUT lands.
   * Telling "the operator re-typed what was already there" from "this field's default
   * happens to match" needs a `written` flag this component has no way to hold — Pricing
   * never re-derived one after the rebuild took `BigMoney` down to its single floor call
   * site. The double-commit is the real defect (finding #6's own repro); the no-op guard
   * was this round's own regression, caught by the pricing.spec.ts run below. */
  const justCommitted = useRef(false)
  const commit = (text: string) => {
    const next = text.trim()
    if (!priceable(next)) {
      setDraft(value)
      return
    }
    setDraft(next)
    onCommit(next)
  }
  return (
    <span className="pricing-cheap-amount">
      <span aria-hidden="true" className="pricing-cheap-currency">
        $
      </span>
      <input name="pricing-cheap-input"
        className="pricing-cheap-input"
        inputMode="decimal"
        aria-label={label}
        value={draft}
        size={Math.max(4, draft.length + 1)}
        onChange={(event) => setDraft(event.currentTarget.value.replace(/[^0-9.]/g, ''))}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => {
          if (justCommitted.current) {
            justCommitted.current = false
            return
          }
          commit(event.currentTarget.value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            justCommitted.current = true
            setDraft(value)
            event.currentTarget.blur()
            return
          }
          if (event.key !== 'Enter') return
          event.preventDefault()
          justCommitted.current = true
          commit(event.currentTarget.value)
          event.currentTarget.blur()
        }}
      />
    </span>
  )
}

/** THE ONE "CHANGE" SHEET (D277, Q5): the rule, the floor, and a run's own floor. */
function RuleSheet({
  open,
  onClose,
  ruleSegment,
  ruleName,
  examples,
  onRule,
  customOn,
  customDraft,
  customBad,
  onCustomDraft,
  onCustomCommit,
  note,
  cut,
  from,
  under,
  above,
  stranded,
  runName,
  onCut,
  onRunCut,
}: {
  open: boolean
  onClose: () => void
  ruleSegment: string
  ruleName: string
  /** What each preset lists one real card at, from the figures the server priced. */
  examples: Record<string, { name: string; from: string; to: string } | null>
  onRule: (key: string) => void
  customOn: boolean
  customDraft: CustomRule
  customBad: string | null
  onCustomDraft: (next: CustomRule, apply: boolean) => void
  onCustomCommit: (draft: CustomRule) => void
  note: string | null
  cut: string
  from: 'run' | 'store' | 'default'
  under: number
  above: number
  stranded: string | null
  runName: string | null
  onCut: (figure: string) => void
  onRunCut: (figure: string | undefined) => void
}) {
  const overridden = from === 'run'
  return (
    <Sheet open={open} onClose={onClose} title="Pricing rule" icon="tag">
      <div className="pricing-sheet">
      <SettingsFigures title="Overview">
        <SettingsCensus label="Rule" value={ruleName} />
        <SettingsCensus
          label="Floor"
          value={<Money value={Number(cut)} />}
          help="Cards worth less list at the floor, and nothing lists lower."
        />
        <SettingsCensus label="Priced" value={above} help="Cards worth the floor or more, which the rule prices." />
      </SettingsFigures>

      <SettingsGroup title="New cards" note="How a new card is priced">
        {PRESETS.map((preset) => {
          const on = ruleSegment === preset.key
          const example = examples[preset.key]
          return (
            <div className="pricing-rule-row" key={preset.key}>
              <SettingsOp
                icon={on ? 'check' : 'tag'}
                label={preset.label}
                said={on ? `${preset.label}, in force` : preset.label}
                busy={false}
                onClick={() => onRule(preset.key)}
              />
              <p className="pricing-rule-says">
                {preset.says}.
                {example === null || example === undefined ? null : (
                  <>
                    {' '}
                    {example.name} at <Money value={Number(example.from)} /> lists at <Money value={Number(example.to)} />.
                  </>
                )}
              </p>
            </div>
          )
        })}
        <div className="pricing-rule-row">
          <SettingsOp
            icon={ruleSegment === CUSTOM_KEY ? 'check' : 'pencil'}
            label="Custom"
            expanded={customOn}
            said={ruleSegment === CUSTOM_KEY ? 'Custom, in force' : 'Custom'}
            busy={false}
            onClick={() => onRule(CUSTOM_KEY)}
          />
          <p className="pricing-rule-says">
            {customBad === null && badPercent(customDraft.kind, customDraft.pct) === null
              ? `${customSays(customDraft)}.`
              : 'Your own percentage, under or over market or the lowest listing.'}
          </p>
          {!customOn ? null : (
            <div className="pricing-custom" data-bad={customBad === null ? undefined : 'true'}>
              <Segmented<RuleKind>
                label="Under or over"
                value={customDraft.kind}
                options={[
                  { value: 'undercut', label: KIND_LABEL.undercut },
                  { value: 'markup', label: KIND_LABEL.markup },
                ]}
                onChange={(kind) => onCustomDraft({ ...customDraft, kind }, true)}
              />
              <label className="pricing-pct">
                <input name="percentage"
                  className="bn-input pricing-pct-input"
                  type="text"
                  inputMode="decimal"
                  placeholder="Percent, like 10…"
                  aria-label="Percentage"
                  aria-invalid={customBad === null ? undefined : true}
                  value={customDraft.pct}
                  onChange={(event) => {
                    const text = event.currentTarget.value
                    if (PCT.test(text)) onCustomDraft({ ...customDraft, pct: text }, false)
                  }}
                  onBlur={(event) => onCustomCommit({ ...customDraft, pct: event.currentTarget.value })}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    onCustomCommit({ ...customDraft, pct: event.currentTarget.value })
                  }}
                />
                <span aria-hidden="true">%</span>
              </label>
              <Segmented<RuleBasis>
                label="Which price to work from"
                value={customDraft.basis}
                options={[
                  { value: 'market', label: BASIS_LABEL.market },
                  { value: 'low', label: BASIS_LABEL.low },
                ]}
                onChange={(basis) => onCustomDraft({ ...customDraft, basis }, true)}
              />
            </div>
          )}
        </div>
      </SettingsGroup>
      {customBad === null ? null : <p className="pricing-sheet-bad">{customBad}</p>}
      {note === null ? null : <p className="pricing-sheet-bad">{note}</p>}

      <section className="pricing-sheet-part" aria-labelledby="pricing-cut-head">
        <h3 className="pricing-sheet-head" id="pricing-cut-head">
          The floor{overridden ? ', this batch only' : ''}
        </h3>
        <div className="pricing-cheap-figure">
          <BigMoney value={cut} onCommit={onCut} label={overridden ? 'Floor for this batch' : 'Floor'} />
          <span className="pricing-cheap-caption">
            Cards worth less list at this price. {under} under, {above} above.
          </span>
        </div>
        {stranded === null ? null : (
          <Notice tone="warn" compact title="Cards under the floor still list at a second, older price." className="pricing-stranded">
            {Number.isFinite(Number(stranded)) ? (
              <span>
                That price is <Money value={Number(stranded)} />.{' '}
              </span>
            ) : null}
            <Button size="sm" variant="quiet" onClick={() => onCut(cut)}>
              Use the floor for both
            </Button>
          </Notice>
        )}
        {runName === null ? null : (
          <p className="pricing-sheet-run">
            <span className="pricing-sheet-run-name">{runName}</span>
            {overridden ? (
              <Button size="sm" variant="quiet" onClick={() => onRunCut(undefined)}>
                Follow the store again
              </Button>
            ) : (
              <Button size="sm" variant="quiet" onClick={() => onRunCut(cut)}>
                Give this run its own floor
              </Button>
            )}
          </p>
        )}
      </section>
      </div>
    </Sheet>
  )
}

/** What a read is asked for: the Live tab's settings. `cap` is dollars, '' for no cap. */
type LiveAsk = { days: string; percent: string; match: boolean; cap: string }
/** THE LIVE TAB'S SETTINGS (D277, Q6): the Mark-down sheet's form, as one short sheet. */
function LiveSheet({
  open,
  onClose,
  asked,
  busy,
  failure,
  signInRefusal,
  cheap,
  cut,
  note,
  held,
  onApplyCut,
  onPreset,
  onRead,
}: {
  /** An expired sign-in's refusal with its press, drawn in place of the plain line. */
  signInRefusal: ReactNode
  open: boolean
  onClose: () => void
  asked: Record<string, unknown> | undefined
  busy: boolean
  failure: LiveFailure | null
  cheap: number
  cut: string
  note: string | null
  /** The table on screen is not yet this read's: the presses that price its rows are off. */
  held: boolean
  onApplyCut: (() => void) | null
  onPreset: ((key: string) => void) | null
  onRead: (ask: LiveAsk, file: File | null) => void
}) {
  const [days, setDays] = useState('7')
  const [percent, setPercent] = useState('10')
  const [cap, setCap] = useState('')
  const [match, setMatch] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  useEffect(() => {
    if (!open) return
    setDays(String(asked?.['days'] ?? '7'))
    setPercent(markdownPercent(asked) ?? '')
    /* NO CAP UNLESS THE LAST READ HAD ONE (the owner's ruling, 2026-09-26). */
    setCap(typeof asked?.['cap'] === 'string' ? (moneyField(asked['cap'] as string) ?? '') : '')
    setMatch(asked?.['rule'] === 'match')
    setFile(null)
  }, [open, asked])
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="What to mark down"
      icon="trendDown"
      footer={
        /* A blank percent posts none, and the command then reads at its own 10: no price moves on that guess. */
        <Button variant="primary" icon="refresh" busy={busy} disabled={busy || (!match && percent.trim() === '')} onClick={() => onRead({ days, percent, match, cap }, file)}>
          {file === null ? 'Read what is live' : 'Read this file'}
        </Button>
      }
    >
      <div className="pricing-sheet-slot">
        <p className="pricing-sheet-says" data-off={failure !== null && signInRefusal === null ? 'true' : undefined}>
          Edits live listings. Deletes nothing.
        </p>
        {failure === null || signInRefusal !== null ? null : (
          <div className="pricing-sheet-trouble" role="status">
            <Icon name="alert" size={16} />
            <b>{readFailedTitle(failure)}</b>
            <ServerSaid detail={readSaid(failure).detail} />
          </div>
        )}
      </div>
      <div className="pricing-sheet-fields">
        <label className="bn-field">
          <span className="bn-field-label">Not sold in this many days</span>
          <input name="bn-input" className="bn-input" inputMode="numeric" value={days} onChange={(event) => setDays(event.currentTarget.value.replace(/\D/g, ''))} />
        </label>
        <Segmented<'cut' | 'match'>
          label="Price"
          value={match ? 'match' : 'cut'}
          options={[
            { value: 'cut', label: 'Under your price' },
            { value: 'match', label: 'At your price' },
          ]}
          onChange={(next) => setMatch(next === 'match')}
        />
        {match ? null : (
          <label className="bn-field">
            <span className="bn-field-label">Percent under</span>
            <input name="bn-input" className="bn-input" inputMode="decimal" value={percent} onChange={(event) => setPercent(event.currentTarget.value.replace(/[^0-9.]/g, ''))} />
          </label>
        )}
        {match ? null : (
          <label className="bn-field">
            <span className="bn-field-label">At most this much off a card, in dollars</span>
            <input name="bn-input"
              className="bn-input pricing-cap-field"
              inputMode="decimal"
              placeholder="Dollars, like 2.00. Blank for no limit…"
              value={cap}
              onChange={(event) => {
                const next = event.currentTarget.value.replace(/[^0-9.]/g, '')
                if (/^\d{0,6}(\.\d{0,2})?$/.test(next)) setCap(next)
              }}
            />
          </label>
        )}
        <label className="bn-field">
          <span className="bn-field-label">Or read an export file</span>
          <input className="pricing-file" type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)} />
        </label>
      </div>
      {onPreset === null ? null : (
        <div className="pricing-sheet-part">
          <h3 className="pricing-sheet-head">{titleCase(onApplyCut === null ? 'Rule for new prices' : 'Price every listing you have not typed', true)}</h3>
          <div className="pricing-sheet-presets">
            {PRESETS.map((preset) => (
              <Button key={preset.key} size="sm" disabled={held} onClick={() => onPreset(preset.key)}>
                {preset.label}
              </Button>
            ))}
            {onApplyCut === null ? null : (
              <Button size="sm" onClick={onApplyCut} disabled={held || cheap === 0}>
                {`Price ${cheap} at the floor`}
              </Button>
            )}
          </div>
          <p className="pricing-sheet-says">
            The floor is <Money value={Number(cut)} />.
          </p>
          {note === null ? null : <p className="pricing-sheet-bad">{note}</p>}
        </div>
      )}
      {signInRefusal}
    </Sheet>
  )
}

/** The photograph in the sheet, or the shared missing-photo panel when it has none or the file
 *  will not load. Keyed by the copy, so `broken` starts over on "Next copy". */
function SheetPhoto({ name, place }: { name: string; place: MergedSku['positions'][number] | null }) {
  const [broken, setBroken] = useState(false)
  const url = photoUrl(place?.box ?? 0, place?.index ?? 0, place)
  if (url === null) {
    return <AbsentPhotoNote sentence={noPhotoSentence(place?.cid, undefined)} at={place === null ? null : { box: place.box, cid: place.cid }} />
  }
  if (broken) return <AbsentPhotoNote sentence={ABSENT_SENTENCE} icon="alert" at={place === null ? null : { box: place.box, cid: place.cid }} />
  return <img src={url} alt={name} onError={() => setBroken(true)} />
}

/** One card's photograph, and the next copy of it (the drawer's Photo tab, as a sheet). */
function PhotoSheet({ sku, at, onNext, onClose }: { sku: MergedSku | null; at: number; onNext: () => void; onClose: () => void }) {
  const count = sku?.positions.length ?? 0
  const place = sku === null || count === 0 ? null : (sku.positions[at % count] ?? null)
  return (
    <Sheet
      open={sku !== null}
      onClose={onClose}
      title={sku?.name ?? 'Photograph'}
      icon="image"
      footer={
        <Button icon="chevronRight" onClick={onNext} disabled={count < 2}>
          Next copy
        </Button>
      }
    >
      {sku === null ? null : (
        <div className="pricing-photo">
          <div className="pricing-photo-frame">
            <SheetPhoto key={`${place?.box}/${place?.index}/${place?.cid}`} name={sku.name} place={place} />
          </div>
          <p className="pricing-photo-caption">
            <Location label={place?.label ?? null} flow="run" />
            <span>
              {count === 0 ? 0 : (at % count) + 1} of {count}
            </span>
          </p>
        </div>
      )}
    </Sheet>
  )
}

/** WHAT NO PRESS ON THIS SCREEN CAN SEND, NAMED WITH A DOOR EACH (D156): nothing is dropped
 *  silently from a list the owner counts against a shelf. */
function UnreachableLine({ at }: { at: Unreachable | null }) {
  if (at === null) return null
  const parts: ReactNode[] = []
  if (at.captured > 0)
    parts.push(
      <a key="captured" href="#/review">
        {at.captured} never identified
      </a>,
    )
  if (at.in_review > 0)
    parts.push(
      <a key="review" href="#/review">
        {at.in_review} in Review
      </a>,
    )
  const heldBack = (list: { cards: number | null }[]) => list.filter((row) => row.cards === null || row.cards > 0)
  /* SAID BY THE CARD, and the press opens the first run at its match step. A reason is said only where every
     listed run stopped for it, so it is true of every card counted. */
  const unmatched = at.unjoined.filter((row) => row.cards > 0)
  const first = unmatched[0]
  if (first !== undefined) {
    const reasons = new Set(
      unmatched.map((one) => {
        const problem = standingProblem(one)
        return problem === null ? null : matchStopReason(problem.code)
      }),
    )
    const [reason] = reasons
    parts.push(
      <LineLink key="unjoined" tone="link" href={`#/runs?run=${encodeURIComponent(first.run)}&step=join`}>
        {count(unmatched.reduce((n, one) => n + one.cards, 0), 'card')} not matched
        {reasons.size === 1 && reason ? ` because ${reason}` : ''}
      </LineLink>,
    )
  }
  /* "OVER A DELETED BOX" NAMED NO ACTION AND SOUNDED LIKE A LOSS (the owner's review,
     2026-09-26: "gives me anxiety unnecessarily"). It is neither: D36's `bid` means the box
     was only renumbered, and every one of these runs already has its fix — `#/runs` offers a
     Rebind press the moment it opens a stranded run (`RunPanel.tsx`, D145). So this reads as
     the other unreachable reasons do, a link straight to that action. */
  const strandedRuns = heldBack(at.reallocated)
  const stranded = strandedRuns.reduce((n, one) => n + (one.cards ?? 0), 0)
  if (strandedRuns.length > 0)
    parts.push(
      <a key="reallocated" href="#/runs">
        {stranded > 0 ? `${stranded} in ` : ''}
        {strandedRuns.length} {strandedRuns.length === 1 ? 'reading' : 'readings'} {stranded === 0 && strandedRuns.length === 1 ? 'waits' : 'wait'} on a re-link
      </a>,
    )
  if (parts.length === 0) return null
  return (
    <p className="pricing-unreachable" data-testid="pricing-unreachable">
      <Icon name="alert" size={13} />
      <span>
        Excluded:{' '}
        {parts.map((part, at) => (
          <span key={at}>
            {at === 0 ? null : ', '}
            {part}
          </span>
        ))}
        .
      </span>
    </p>
  )
}

/** Light a field the screen just moved, so the owner sees which rows a press changed. */
function flash(input: HTMLInputElement): void {
  const host = input.closest<HTMLElement>('.pricing-price')
  if (host === null) return
  host.classList.remove('is-flash')
  void host.offsetWidth
  host.classList.add('is-flash')
  window.setTimeout(() => host.classList.remove('is-flash'), 700)
}

/** THE HOLD, as a popover beside its row (a sheet on a phone). Letters, not digits: the digits
 *  are price entry. One sentence says what it does (UX-131). */
function HoldPanel({
  sku,
  onSet,
  onCancel,
}: {
  sku: PricingSku
  onSet: (sku: PricingSku, reason: WithholdReason, watch: string, note: string) => void
  onCancel: () => void
}) {
  const [reason, setReason] = useState<WithholdReason>('bullish')
  const [watch, setWatch] = useState('')
  const [text, setText] = useState('')
  useHoldUnsavedWork(watch.trim() !== '' || text.trim() !== '')
  const [badWatch, setBadWatch] = useState(false)
  /* AN ALERT PRICE IS A NUMBER OR NOTHING: a send refuses the card that holds any other text. */
  const keep = () => {
    const price = watch.trim()
    if (price !== '' && !priceable(price)) setBadWatch(true)
    else onSet(sku, reason, price, text)
  }
  const chips = useRef(new Map<WithholdReason, HTMLButtonElement>())
  useEffect(() => {
    const head = WITHHOLD_REASONS[0]
    if (head !== undefined) chips.current.get(head)?.focus()
  }, [])
  return (
    <div
      className="pricing-holdpanel"
      role="group"
      aria-label={`Hold ${sku.name}`}
      onKeyDown={(event) => {
        const typing = event.target instanceof HTMLInputElement && event.target.type === 'text'
        if (event.key === 'Enter' && !typing) {
          event.preventDefault()
          keep()
          return
        }
        if (typing || event.metaKey || event.ctrlKey || event.altKey) return
        const hit = WITHHOLD_REASONS.find((option) => WITHHOLD_KEYS[option] === event.key.toLowerCase())
        if (hit !== undefined) {
          event.preventDefault()
          setReason(hit)
          chips.current.get(hit)?.focus()
        }
      }}
    >
      {/* NO PROMISE FOR EVERY CARD: a send cannot take off one Banchi files no list for, and the send bar names it. */}
      <p className="pricing-holdpanel-says">Until you release it, no send lists this card. A send takes off its copies for sale, unless Banchi tells you to take them off yourself.</p>
      <div className="pricing-holdpanel-reasons" role="group" aria-label="Why">
        {WITHHOLD_REASONS.map((option) => (
          <button
            key={option}
            type="button"
            ref={(node) => {
              if (node) chips.current.set(option, node)
              else chips.current.delete(option)
            }}
            className="pricing-hold-reason"
            aria-pressed={reason === option}
            title={WITHHOLD_LABELS[option]}
            onClick={() => setReason(option)}
          >
            <span>{HOLD_SHORT[option]}</span>
            <Kbd>{WITHHOLD_KEYS[option].toUpperCase()}</Kbd>
          </button>
        ))}
      </div>
      <div className="pricing-holdpanel-fields">
        <label className="bn-field">
          <span className="bn-field-label">Alert when market is above</span>
          <input name="bn-input"
            className="bn-input bn-input-mono"
            type="text"
            inputMode="decimal"
            placeholder="Price, like 1.50…"
            value={watch}
            aria-invalid={badWatch || undefined}
            onChange={(event) => {
              setWatch(event.target.value)
              setBadWatch(false)
            }}
          />
        </label>
        {badWatch ? (
          <p className="pricing-sheet-bad" role="alert">
            Type the alert price as a number, like 1.50, or leave it empty.
          </p>
        ) : null}
        <label className="bn-field">
          <span className="bn-field-label">Note</span>
          <input name="bn-input" className="bn-input" type="text" placeholder="Why, like a restock…" value={text} onChange={(event) => setText(event.target.value)} />
        </label>
      </div>
      <div className="pricing-holdpanel-actions">
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" icon="lock" onClick={keep}>
          Keep it off
        </Button>
      </div>
    </div>
  )
}
