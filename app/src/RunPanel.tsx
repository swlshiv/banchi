import { byteSize } from './kit/dataRules'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import {
  collectRun,
  describeFailure,
  fetchExport,
  getExportScope,
  getRun,
  getRuns,
  getTcgSets,
  needsSignIn,
  gotNoAnswer,
  noAnswerToast,
  refusalToast,
  runStep,
  type Failure,
  failureTone,
  unconfirmedWrite,
} from './server'
import type { ExportAsked, ExportFetched, ExportScope, JoinPreviewCounts, RunDetail, RunSummary } from './types'
import { usePoll } from './usePoll'
import { afterWrite, useRereadOnWrite } from './afterWrite'
import { readUpload } from './csvUpload'
import { Button, EmptyState, Icon, IconButton, Loading, Money, Notice, Pill, Retry, Segmented, Select, ServerSaid, Stat } from './kit'
import { toast, toastOnce } from './kit/toast'
import { RunFiles, shownRunFiles } from './RunFiles'
import { RunRescue } from './RunRescue'
import { FileButton } from './RunsDrop'
import { LogWell } from './RunsLog'
import {
  COMMANDS,
  cardsSent,
  StageBar,
  StagePill,
  durationWords,
  matchProblemTitle,
  minutesSince,
  openCounts,
  runningFor,
  runMade,
  RunPlaceName,
  runTitle,
  runWhen,
  stageOf,
  type Command,
} from './RunsStage'
import { SignInNotice, useSavedSince, useSignIn } from './SignIn'
import { boxOf, cardsRead, FREE_READ, isFreeReaderRun, runBoxList, runCards, runCardsSaid, runPlaceLabel } from './runScope'
import { storeKeyText } from './storeKey'
import { roundsToNothing } from './money'
import { matchAgain, matchFailure, matchesOut, matchWaiting, onMatches, standingProblem } from './autoMatch'
import { useRead } from './useRead'
import { relativeDate } from './dates'
import './RunPanel.css'

export { runningFor }

/* THE RUNS, AS MASTER AND DETAIL. The list on the left is every run directory on disk,
 * re-read while this panel is on screen; the detail on the right is the run the three free
 * commands act on — join, emit (on Pricing) and reconcile — drawn as a stepper.
 *
 * IT HOLDS NOTHING ABOUT A RUN BETWEEN RENDERS EXCEPT WHICH ONE IS OPEN. Every figure is read
 * from `GET /pipeline/runs/<name>`, so a run started in a terminal appears here and a run
 * started here survives this tab being closed. The paid step lives in `RunsComposer.tsx`. */

const POLL_MS = 4000
const IDLE_POLL_MS = 20000

/* THE EXPORT DELTA GUARD IS RETIRED, AND WITH IT BOTH "Fetch anyway" BUTTONS. It compared a
 * fetch against this run's last export and refused a file that was smaller or had nothing to
 * compare against — which refused the very improvement it existed to allow, and left the
 * operator pressing past it to get on with the work. This branch answered the two refusals
 * up front with an `ACCEPT_ALWAYS` pair; D65's own amendment then took the guard out of the
 * SERVER, so the two acknowledgement fields are gone from the wire and there is nothing left
 * to answer. A fetch produces a RECEIPT now, not a question — `previousLine` below is that
 * receipt's second line, and every remaining refusal is a sentence with nothing to press. */

/* Why the fetch is asking for what it is asking for (D76), in the operator's words. */
const SCOPE_REASON: Record<string, string> = {
  game_policy: "this game's whole catalogue comes down in one file, so a set filter would buy nothing",
  operator_asked: 'you asked for the whole category',
  no_hints: 'no card in this run carries a set hint',
  partial_hints: 'some cards carry no set hint, and a filter built from the rest would drop them',
  unresolved_hints: 'a hint here matches no TCGplayer set, and guessing which one is not safe',
  no_hints_resolved: 'no hint here resolved to a TCGplayer set',
}

const SCOPE_CHOICES = [
  { key: 'rule', label: 'What this run implies' },
  { key: 'category', label: 'Every set in the category' },
  { key: 'sets', label: 'Only the sets you tick' },
] as const
type ScopeChoice = (typeof SCOPE_CHOICES)[number]['key']

const REVIEW_BELOW = [
  { key: 'low', label: 'Low (default)' },
  { key: 'medium', label: 'Medium — queue more' },
  { key: 'none', label: 'None — nothing queued on confidence' },
] as const

/* Who started a run, as words rather than the manifest's own token. */
const STARTER: Record<string, string> = { app: 'this app', cli: 'a terminal', terminal: 'a terminal' }
function capitalize(word: string): string {
  return word.length === 0 ? word : word[0]!.toUpperCase() + word.slice(1)
}

const TITLES: Record<Command, string> = {
  identify: 'Identify',
  join: 'Match',
  emit: 'Price and send',
  reconcile: 'Compare',
}

function count(value: number | null | undefined): string {
  return typeof value === 'number' ? String(value) : '—'
}

/** A fraction as a whole percent. */
function pct(fraction: number): string {
  return `${Math.round(fraction * 100)}%`
}

/** How old a reading is, AS THE WHOLE PHRASE — `taken moments ago`, `taken 4 minutes ago`.
 *
 *  THE PHRASE AND NOT THE DURATION, because the sub-minute case has no duration to put in a
 *  sentence and every attempt to leave one out at the call site reads wrong. Returning
 *  `just taken` and appending ` old` at the call site rendered **"just taken old"** on the
 *  scope line and **"Read just taken ago"** on the receipt — both of them past a green
 *  spec, because the specs were written against a four-minute fixture and neither reads
 *  the branch. Caught by looking at the screen, which is the one thing a typecheck cannot
 *  do for you. */

function scopeWords(asked: ExportAsked): string {
  if (asked.scope === 'category') return 'whole category'
  const names = asked.sets
  if (names.length === 0) return 'no set named'
  if (names.length <= 2) return names.join(' and ')
  const rest = names.length - 2
  return `${names.slice(0, 2).join(', ')} and ${rest} more set${rest === 1 ? '' : 's'}`
}

/** THE EXPORT BEFORE THIS ONE — the receipt's second line, and the whole of its reassurance:
 *  it says the figure above is a normal size for this run.
 *
 *  THE SHAPE IS `ExportFetched.previous` (D65, amended 2026-09-02): what the LAST JOIN used,
 *  per game this file answers for, and `{}` on a run's first fetch. It is INFORMATION AND
 *  NOTHING REFUSES ON IT — the delta guard that once turned this comparison into a refusal is
 *  retired, D65's positive scope check is the whole guard now, and this line exists so a
 *  narrower file is visible to the operator who asked for one.
 *
 *  BOTH COUNTS CARRY A SEPARATOR. Rows did and SKUs did not, which reads as a typo where the
 *  two sit a slash apart — `2,008 rows / 1900 SKUs`. A figure is formatted for what it is and
 *  not for how big it happened to be in the fixture.
 *
 *  AND IT NAMES THE FILE, which is the owner's own word for what this receipt is for: the guard
 *  it replaced refused a narrower export, and what stands in for the refusal is being able to see
 *  WHICH file the comparison is against. A figure with no file beside it says a number changed
 *  and not which export to go and look at.
 *
 *  ROWS AND SKUS BOTH, because they fail differently: a variant-thinned export loses SKUs
 *  while its row count barely moves, which is the case that mislists a reverse holo at the
 *  normal row's price. One line per game, on the same principle as the trend strip's spans —
 *  a shared figure over two games would be wrong for one of them. */
function previousLine(fetched: ExportFetched, display: (game: string) => string): string {
  const was = Object.entries(fetched.previous ?? {})
  if (was.length === 0) return 'The first export this run has fetched — nothing earlier to set beside it.'
  const games = was.map(
    ([game, held]) =>
      `${display(game)} ${held.rows.toLocaleString()} rows / ${held.skus.toLocaleString()} SKUs (${held.file})`,
  )
  const list =
    games.length === 1 ? (games[0] as string) : `${games.slice(0, -1).join(', ')} and ${games[games.length - 1] as string}`
  return `Last time: ${list}. This one: ${fetched.rows.toLocaleString()} / ${fetched.skus.toLocaleString()}.`
}

/** The head's first words: the ticked cards, the whole box, or for a run over no single box the count its
 *  name says (`runCards`). Never "Whole box" for a run that names no scope. */
function reachSaid(detail: RunDetail): string | null {
  if (detail.scope != null) {
    if (detail.scope.whole_box) return 'Whole box'
    return `${count(detail.scope.cards)} ticked card${detail.scope.cards === 1 ? '' : 's'}`
  }
  const n = runCards(detail)
  return n === null ? null : cardsOf(n)
}

/** The cards this run's read retired as empty slots, each a link to it on Inventory, where Put Back is. */
function RetiredCards({ detail }: { readonly detail: RunDetail }) {
  const keys = detail.retired_empty ?? []
  if (keys.length === 0) return null
  const one = keys.length === 1
  return (
    <Notice tone="warn" title={`${cardsOf(keys.length)} ${one ? 'was' : 'were'} retired as ${one ? 'an empty slot' : 'empty slots'}`}>
      {one ? 'It has' : 'They have'} left stock. Open {one ? 'it' : 'each one'} on Inventory to put it back.
      <span className="run-retired">
        {keys.map((key) => {
          const [box = '', index = ''] = key.split('/')
          const cid = detail.retired_cids?.[key]
          return (
            <a key={key} href={`#/inventory?box=${box}${cid === undefined ? '' : `&card=${encodeURIComponent(cid)}`}`}>
              {storeKeyText(Number(box), Number(index))}
            </a>
          )
        })}
      </span>
    </Notice>
  )
}

type BusyKey = 'join' | 'preview' | 'match' | 'fetch' | 'exports' | 'staged' | 'collect'
/** What each press is called in a sentence about its failure. */
const PRESS_WORDS: Record<BusyKey, string> = {
  join: 'match',
  preview: 'preview',
  match: 'match',
  fetch: 'fetch',
  exports: 'match',
  staged: 'comparison',
  collect: 'collect',
}
/** A refused press. A failed READ is not one: the list and the open run each hold their own outage. */
type Trouble = { readonly key: BusyKey; readonly failure: Failure }

type StepState = 'done' | 'current' | 'live' | 'todo'

/** One step of the stepper: a head that folds, and a body drawn only when open. */
function StepCard({
  n,
  title,
  state,
  summary,
  cost,
  open,
  onToggle,
  children,
}: {
  readonly n: number
  readonly title: string
  readonly state: StepState
  readonly summary: ReactNode
  readonly cost: ReactNode
  readonly open: boolean
  readonly onToggle: () => void
  readonly children: ReactNode
}) {
  return (
    <section className={`runs-step runs-step-${state}`} data-open={open ? 'true' : undefined}>
      <button type="button" className="runs-step-head" aria-expanded={open} onClick={onToggle}>
        <span className="runs-step-mark" aria-hidden="true">
          {state === 'done' ? (
            <Icon name="check" size={14} strokeWidth={2.25} />
          ) : state === 'live' ? (
            <span className="bn-dot bn-dot-live" />
          ) : (
            n
          )}
        </span>
        <span className="runs-step-text">
          <span className="run-step-title">{title}</span>
          <span className="runs-step-summary">{summary}</span>
        </span>
        <span className="runs-step-cost">{cost}</span>
        <Icon name="chevronDown" size={16} className="runs-step-chev" />
      </button>
      {open ? <div className="runs-step-body">{children}</div> : null}
    </section>
  )
}

/** A settled figure, said the same way in the head and in the body.
 *
 *  `under a cent` IS A SENTENCE AND NOT A FIGURE, so it does not take the money face.
 *  `.bn-money` is mono, 600 and tabular — the treatment a column of dollar amounts needs, and
 *  the wrong treatment for three English words. */
function Spent({ usd }: { readonly usd: number }) {
  return roundsToNothing(usd) ? <>under a cent</> : <Money value={usd} />
}

/** The cards whose send got no usable reply. */
function noReplyCards(detail: RunDetail): number {
  return (detail.billed_waiting ?? 0) + (detail.unconfirmed ?? 0)
}

/** Whether the service may bill more than the run counted: a send got no usable reply, or the service took a batch
 *  whose answers this run does not hold yet. The server calls an unfinished run `identify`, and that alone does not
 *  say a batch is out: cards never sent and none still out means every batch taken is in. A card that a later
 *  press read is in neither count, so with both at zero `answers_pending` says whether a batch is out. */
function maybeBilled(detail: RunDetail): boolean {
  const { out, unsent } = openCounts(detail)
  const batchOut = detail.phase === 'identify' && (out > 0 || (unsent === 0 && detail.answers_pending !== false))
  return noReplyCards(detail) > 0 || (detail.may_be_billed ?? 0) > 0 || batchOut
}

/** Whether the Identify step's head has a bill to name. While a send is in flight its cards are marked unconfirmed
 *  and "Spending now" says that, so a running read names only an earlier send's bill. A collect sends nothing, so
 *  every open bill stands. */
function billOpen(detail: RunDetail, state: StepState): boolean {
  if (state !== 'live' || detail.collecting_since != null) return maybeBilled(detail)
  return (detail.may_be_billed ?? 0) > 0 || (detail.billed_waiting ?? 0) > 0
}

/** A run that is not live whose send was refused with no reason recorded: its cards were never sent, none is
 *  read or out, and none may be billed. */
function refusedSend(detail: RunDetail): boolean {
  const { read, out, unsent } = openCounts(detail)
  const idle = detail.phase === 'ready' && !detail.live && !detail.usage.cost_usd
  return idle && unsent > 0 && read === 0 && out === 0 && !maybeBilled(detail)
}

/** What a sent, unfinished run says became of it: the one state `RunBecame` draws. `gone` is a run whose
 *  answers can no longer be collected. */
function becameState(detail: RunDetail, savedHere: boolean) {
  if (savedHere) return 'saved'
  if (detail.live && detail.collecting_since != null) {
    return minutesSince(detail.collecting_since) >= 60 ? 'long' : 'waiting'
  }
  if (detail.read_elsewhere) return 'elsewhere'
  if (detail.answers_expired === true || detail.no_card_list === true) return 'gone'
  if (detail.collectable === false) return 'held'
  if (detail.collect_stopped) return 'stopped'
  return detail.answers_pending === false ? 'finish' : 'offer'
}

/** Whether the body's own sentence names the bill (`RunBecame`), so the money line does not: a Collect that
 *  waits on cards with no reply, or one offered for such cards on a run with no counted cost. */
function sentenceBills(detail: RunDetail, savedHere: boolean): boolean {
  const state = becameState(detail, savedHere)
  if (state === 'waiting' || state === 'long') return noReplyCards(detail) > 0
  return state === 'offer' && cutOff(detail) && (detail.billed_waiting ?? 0) > 0 && !detail.usage.cost_usd
}

/** Whether the step already says that a send was not confirmed: its own line (`openSaid`), or the body's sentence
 *  (`RunBecame`, `goneSaid`). A read on the Mac says neither. */
function notConfirmedSaid(detail: RunDetail, savedHere: boolean): boolean {
  if (savedHere || detail.collected || detail.read_elsewhere === true) return false
  const unconfirmed = detail.unconfirmed ?? 0
  if (detail.phase === 'ready') return (unconfirmed || detail.released || 0) > 0
  if (!cutOff(detail)) return false
  if (unconfirmed > 0) return true
  /* A run that can no longer be collected counts a card with no reply as not confirmed, beside its saved answers. */
  const answerSaved = detail.answers_pending === false || (detail.saved_answers ?? 0) > 0
  return becameState(detail, savedHere) === 'gone' && (detail.billed_waiting ?? 0) > 0 && answerSaved
}

/** The money line of a run that sent no card and took saved answers. "Every card" only where no slot of
 *  the run was empty or held: `answered` counts each card the run saved, an empty slot among them, and
 *  `held_for_review` the cards it queued unread. */
function cachedSaid(detail: RunDetail): string {
  const cached = detail.already_answered ?? 0
  const every = (detail.answered ?? cached) <= cached && !detail.manifest.held_for_review
  return `Nothing spent — ${every ? 'every card was already cached' : `${cardsOf(cached)} ${cached === 1 ? 'was' : 'were'} already cached`}`
}

/** The body's money line. It draws at every width, and the head's pill does not, so the words the
 *  pill says are drawn here only where the pill is hidden (`.runs-money-narrow`). A failed run's
 *  notice stands in the same body and says them, and so does a sentence about cards with no reply
 *  (`sentenceBills`), so this line then leaves them out. With no cost to show, the line is those words
 *  alone, so it also goes where the step says the send was not confirmed (`notConfirmedSaid`). */
function moneyLine(detail: RunDetail, state: StepState, loading: boolean, savedHere: boolean): ReactNode {
  const usd = detail.usage.cost_usd
  const unsure = maybeBilled(detail)
  const saidByBody = detail.phase === 'failed' || sentenceBills(detail, savedHere)
  const saidByPill = billOpen(detail, state) ? 'runs-money-narrow' : undefined
  if (unsure && !usd) {
    if (saidByBody || notConfirmedSaid(detail, savedHere)) return null
    return <span className={saidByPill ? `bn-muted ${saidByPill}` : 'bn-muted'}>May be billed</span>
  }
  if (usd == null) return null
  return (
    <span className="bn-muted" title={costSaid(detail)}>
      {usd === 0 ? (
        loading ? (
          /* Free or cached is the manifest's to say; the line is held, not guessed. */
          '\u00a0'
        ) : freeRun(detail) ? (
          'Free'
        ) : (detail.already_answered ?? 0) > 0 && detail.photographed === 0 && detail.batch_ids.length === 0 ? (
          cachedSaid(detail)
        ) : (
          'Nothing spent'
        )
      ) : (
        <>
          Cost <Spent usd={usd} />
          {unsure && !saidByBody ? <span className={saidByPill}>, and more may be billed</span> : null}
        </>
      )}
    </span>
  )
}

/** The Identify step's one line while the read is not finished, from the run's own counts. Null where
 *  the run recorded none. */
function openSaid(detail: RunDetail): string | null {
  const { read, out, unsent, failed } = openCounts(detail)
  const unconfirmed = detail.unconfirmed ?? 0
  const elsewhere = detail.read_elsewhere === true
  /* A read on the Mac marks its cards unconfirmed while its send is in flight, so there they are out while its claim
     holds them. Anywhere else a card with no confirmed reply is said on its own, never as out too. */
  const inFlight = elsewhere && detail.claim_held === true ? unconfirmed : 0
  const waiting = read > 0 || out > 0 || unsent > 0 ? out + inFlight : 0
  /* No answer still comes to a run that is past the keeping time, or that recorded no cards to collect. */
  const stillOut = detail.answers_expired
    ? 'never collected'
    : detail.no_card_list
      ? 'not collected'
      : 'still out'
  const parts = (
    [
      [read, 'read'],
      [failed, 'with no usable answer'],
      [waiting, stillOut],
      [unsent, 'not sent'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, words], i) => `${n} ${i === 0 ? `card${n === 1 ? '' : 's'} ` : ''}${words}`)
  const counted = parts.join(', ')
  if (unconfirmed > 0 && elsewhere) return counted || 'Being read on the Mac'
  /* The counts before it name cards, so the number then stands alone. */
  if (unconfirmed > 0) {
    return counted
      ? `${counted}. The send for ${count(unconfirmed)} was not confirmed`
      : `The send for ${cardsOf(unconfirmed)} was not confirmed`
  }
  const released = detail.released ?? 0
  if (released > 0) {
    const freed = `${released} card${released === 1 ? '' : 's'} unlocked with no answer`
    return counted ? `${counted}. ${freed}` : freed
  }
  /* A batch of an open run can be uncollected with every card answered. */
  if (read > 0 && out === 0 && unsent === 0) return `${counted}, a batch not collected`
  return counted || null
}

/** The finished Identify step's one line. It stands beside the run's cost, so a card answered before
 *  the run is never counted as one it read: where there are any, the line says what was sent, and
 *  what the free reader matched. */
function readSaid(detail: RunDetail): string {
  const before = detail.already_answered ?? 0
  if (before === 0) {
    const read = cardsRead(detail)
    return read === undefined ? 'Collected' : `${count(read)} cards read`
  }
  const matched = freeMatched(detail)
  /* Where no batch count was recorded, the count worked out from the run's list holds the matched cards. */
  const sent = detail.batched ?? Math.max(0, (cardsSent(detail) ?? 0) - matched)
  return (
    [
      [sent, 'sent to be read'],
      [matched, 'matched free'],
      [before, 'already answered'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, words], i) => `${n} ${i === 0 ? `card${n === 1 ? '' : 's'} ` : ''}${words}`)
    .join(', ')
}

/** A step's answer, as the run panel keeps it. */
type StepOut = {
  readonly step: Command
  readonly ok: boolean
  readonly console: string
  readonly preview: boolean
  /** A compare that ran and found mismatches: not `ok`, and not a refusal. */
  readonly differences: boolean
  readonly sentence: string | null
  /** What a preview of a join would do. Null for every other answer. */
  readonly counts: JoinPreviewCounts | null
}

type Answered = { readonly ok: boolean; readonly differences?: boolean; readonly sentence?: string | null }

/** A press that answered `ok` with a sentence of its own ran and recorded nothing. */
const recordedNothing = (preview: boolean, out: Answered) => !preview && out.ok && (out.sentence ?? null) !== null

/** A step's answer in two words, after its title. */
const stepVerdict = (preview: boolean, out: Answered) =>
  out.differences === true ? 'found differences' : recordedNothing(preview, out) ? 'not recorded' : out.ok ? 'finished' : 'refused'

/** The title of a step's answer. A preview writes nothing, so it never takes the step's own name. */
const answerTitle = (step: Command, preview: boolean, out: Answered) =>
  `${preview ? 'Preview' : TITLES[step]} ${stepVerdict(preview, out)}`

/** What a preview found, under the names the joined run's own figures take. */
function previewSaid(counts: JoinPreviewCounts | null): string {
  const nothing = 'This was a preview, so nothing changed.'
  if (counts === null) return nothing
  const products = `${count(counts.skus)} product${counts.skus === 1 ? '' : 's'}`
  const found = `${cardsOf(counts.cards_in)} in, ${products}, ${count(counts.queued_main)} to review and ${count(counts.queued_parked)} parked`
  return `${nothing} A match would show ${found}.`
}

/** What a step's answer means, above the command's own words. */
function stepSaid({ step, ok, preview, differences, sentence, counts }: StepOut): string {
  if (differences) return 'The comparison with TCGplayer ran and found differences. What the server said lists them.'
  if (!ok) {
    const what = preview ? 'The preview did not run.' : `${TITLES[step]} did not finish.`
    if (sentence !== null) return `${what} ${sentence}`
    return `${what} What the server said holds the reason.${preview ? '' : ' Fix what it names, then press it again.'}`
  }
  if (preview) return previewSaid(counts)
  /* A join that recorded nothing says so itself: it counted no card above. */
  if (sentence !== null) return sentence
  if (step === 'join') return 'The match finished. Any card it sent to Review or parked is counted above.'
  if (step === 'reconcile') return 'The comparison with TCGplayer is done.'
  return 'The file is written.'
}

/** What the Identify step's heading says about money.
 *
 *  IT SAID `Costs money` IN EVERY STATE, AND THAT IS A WARNING ABOUT A DECISION THIS SCREEN
 *  DOES NOT OFFER. A run directory exists only because `POST /pipeline/identify` already
 *  spawned a child — D33: "The preflight is free, is a separate route, and creates no run
 *  directory at all" — so by the time this card is drawn the money is spent, in flight, or (the
 *  one case where the child died before submitting) still unspent. A warning that never goes
 *  out is a warning nobody reads, and it sat beside a six-figure token count carrying no figure
 *  at all: the owner read `290,470 tokens in` under a lit money warning, and the run had cost
 *  fifteen cents. The console INSIDE THE SAME CARD said `estimated cost $0.14`.
 *
 *  THE FIGURE IS THE SERVER'S. `usage.cost_usd` comes off the wire and nothing here multiplies
 *  a token count by anything — `RunPreflightTotal`'s rule for the number the confirm is gated
 *  on, kept for the number the receipt reports. `identify/cost.py` is the only rate sheet.
 *
 *  MONEY IS NOT A COLOR — docs/DESIGN.md: "`--bn-money` = ink in both themes: money is not a
 *  color, it is a weight" — so a settled figure is a DEFAULT pill, never `ok`. `live` is
 *  vermilion and is reserved for a batch actually in flight, the one state on this card where
 *  the money is still moving.
 *
 *  `.run-step-money` IS ON EVERY BRANCH. It carries no style — it is what
 *  `app/tests/run-panel.spec.ts` finds the money pill by, and a class present in only three of
 *  four states would make the fourth untestable at exactly the moment it mattered. */
function identifyCost(detail: RunDetail, state: StepState): ReactNode {
  const usd = detail.usage.cost_usd
  /* A SEND WITH NO USABLE REPLY MAY BE BILLED, whatever the run has counted so far. */
  if (billOpen(detail, state)) {
    return (
      <Pill tone="warn" icon="dollar" className="run-step-money">
        {usd ? 'More may be billed' : 'May be billed'}
      </Pill>
    )
  }
  /* A RUN THAT SENT NOTHING SPENT NOTHING, and a collect spends nothing more than the send did. */
  const nothing = detail.phase === 'failed' || refusedSend(detail)
  if (nothing || (state === 'live' && detail.collecting_since != null)) {
    return (
      <Pill icon="dollar" className="run-step-money">
        {nothing ? 'Nothing spent' : 'Already paid'}
      </Pill>
    )
  }
  if (usd != null) {
    return (
      <Pill icon="dollar" className="run-step-money">
        {usd === 0 ? (
          'Nothing spent'
        ) : (
          <>
            Cost <Spent usd={usd} />
          </>
        )}
      </Pill>
    )
  }
  if (state === 'live') {
    return (
      <Pill tone="live" icon="dollar" className="run-step-money">
        Spending now
      </Pill>
    )
  }
  /* Every paid read is a batch. A finished run with none bought nothing: the free reader's own background run is one.
   * A rescue run holds its source's answers and none of its batches, so it says nothing was spent only where the
   * source was the free reader alone, with no card sent to a paid second look. */
  const second = detail.manifest.second_look
  const bought = Boolean(detail.manifest.rescued_from) && (!freeRun(detail) || (Array.isArray(second) && second.length > 0))
  if (state === 'done' && detail.batch_ids.length === 0 && !bought) {
    return (
      <Pill icon="dollar" className="run-step-money">
        Nothing spent
      </Pill>
    )
  }
  if (state === 'done' || detail.batch_ids.length > 0) {
    return (
      <Pill icon="dollar" className="run-step-money">
        Already paid
      </Pill>
    )
  }
  return (
    <Pill tone="warn" icon="dollar" className="run-step-money">
      Costs money
    </Pill>
  )
}

/** Whether the free reader read this run. The manifest names the engine in its flags. */
function freeRun(detail: RunDetail): boolean {
  const flags = detail.manifest.flags as { engine?: unknown } | undefined
  return flags?.engine === 'marqo-b'
}

/** How many cards the run's free reader matched. 0 for a paid run. */
function freeMatched(detail: RunDetail): number {
  return typeof detail.manifest.matched === 'number' ? detail.manifest.matched : 0
}

/** What the free reader did, as a sentence with its figures: matched, and sent to a second look. Where those cards
 *  went is said only from the run's own join record (`counts.second_look_*`, written by `cli/cmd_join.py`'s
 *  `record_join`). Before the join they wait to be matched. After it, "to review" is held and main together, the queue
 *  the "To review" figure counts, and the low-value queue takes Review's own words for it. A run joined before the
 *  record carried these counts says nothing about where. A clause at 0 is left out. A match of an open read names
 *  the cards with no paid answer (`counts.paid_read_out`). Settled is the rest.
 *
 *  THE SECOND LOOK IS ONLY WHAT WAS SENT AND ANSWERED. `manifest.second_look` is written before the send, so it can
 *  name a card that no batch took (`not_sent`), that a collect gave back (`left_waiting`), or whose read came back
 *  with no answer (`no_answer`). Those got no second look, and are counted apart. The join counts a card with no
 *  answer in the main queue, so it leaves "to review" too. */
function matchReceipt(detail: RunDetail): string {
  const matched = freeMatched(detail)
  const places = (value: unknown) => new Set(Array.isArray(value) ? (value as string[]) : [])
  const notSent = places(detail.manifest.not_sent)
  const givenBack = places(detail.manifest.left_waiting)
  const passed = Array.isArray(detail.manifest.second_look) ? (detail.manifest.second_look as { key: string }[]) : []
  const noAnswer = places(detail.no_answer)
  const sent = passed.filter(({ key }) => !notSent.has(key) && !givenBack.has(key))
  const failed = sent.filter(({ key }) => noAnswer.has(key)).length
  const second = sent.length - failed
  const without = passed.length - second
  /* The join's `paid_read_out` counts a card never sent, and not one a collect gave back. */
  const neverSent = passed.filter(({ key }) => notSent.has(key) && !givenBack.has(key)).length
  const cards = (n: number) => `${n} card${n === 1 ? '' : 's'}`
  if (passed.length === 0) return `Matched ${cards(matched)}.`
  if (second === 0) return `Matched ${cards(matched)} free. ${cards(without)} ${without === 1 ? 'has' : 'have'} no second look yet.`
  const rest = without === 0 ? '' : ` ${without} more ${without === 1 ? 'has' : 'have'} no second look yet.`
  const base = `Matched ${cards(matched)} free. ${cards(second)} got a second look from the paid read`
  if (!detail.joined) return `${base}, waiting to be matched.${rest}`
  const { second_look_held: held, second_look_main: main, second_look_parked: under = 0, paid_read_out: unread = 0 } = detail.counts
  if (held === undefined || main === undefined) return `${base}.${rest}`
  const review = held + Math.max(0, main - failed)
  const out = Math.max(0, unread - neverSent)
  const said = (
    [
      [review, 'to review'],
      [under, 'under the threshold'],
      [Math.max(0, second - review - under - out), 'settled'],
      [out, 'with no answer yet'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, words]) => `${n} ${words}`)
  return `${said.length === 0 ? `${base}.` : `${base}: ${said.join(', ')}.`}${rest}`
}

/** Whether the figure beside the tokens is the run's own record or today's rates over it. */
function costSaid(detail: RunDetail): string {
  return detail.usage.cost_backfilled === true
    ? 'These tokens at the prices of the model that read these cards'
    : 'What this run recorded it cost, at the rates in force when it ran.'
}

/** A run whose batch was sent and whose answers are not saved: the server's phase says it (`_phase`). */
function cutOff(detail: RunDetail): boolean {
  return detail.phase === 'identify'
}

const NO_REASON = 'The read stopped before anything was sent.'

const theseCards = (n: number) => (n === 1 ? 'this card' : 'these cards')

/* What a run says where it saved no answer at all, in the place of any word of saved answers. Tokens out
 * show that an answer did come back: it could not be read, or its card had moved. */
const noAnswerSaid = (detail: RunDetail) =>
  `No ${(detail.usage.output_tokens ?? 0) > 0 ? 'usable ' : ''}answer came back for ${theseCards(cardsSent(detail) ?? 2)}.`

const cardsOf = (n: number) => `${count(n)} card${n === 1 ? '' : 's'}`

/** How many cards of a run a press of Join Again would take up, as its row and its Match line say it. */
const waitsSaid = (n: number) => `${cardsOf(n)} ${n === 1 ? 'waits' : 'wait'} for Join Again`

/** Whether the server knows that no card of this run still waits for a read: a later one took them all. */
const noneWaits = (detail: RunDetail) => detail.to_identify != null && detail.to_identify.length === 0

const NONE_WAITS = 'None of this run’s cards waits for a read now.'

/* The press to name after a run that saved no answer, only while a card of it still waits. */
const readWhatWaits = (detail: RunDetail) =>
  noneWaits(detail) ? NONE_WAITS : 'Press Identify to read what still waits.'

/** The cards of the count before it that wait for no read now: a later press read them, or they left the box.
 *  Nothing where there is none. */
const goneSinceSaid = (n: number) =>
  n > 0 ? ` ${count(n)} of them no longer ${n === 1 ? 'waits' : 'wait'} for a read.` : ''

/* What a run says when its answers can no longer be collected: past their keeping time, or sent with no card
 * list. An answer already saved stays saved, partly or wholly, so then only the cards with none are named.
 * `held` is said while a claim holds those cards and `free` once none does. `again` is whether any card is
 * left to identify, and `finish` whether the run can be closed over its saved answers. */
function goneSaid(detail: RunDetail): { held: string; free: string; again: boolean; finish?: boolean } {
  const expired = detail.answers_expired === true
  const saved = detail.saved_answers ?? 0
  if (detail.answers_pending !== false && saved === 0) {
    const one = cardsSent(detail) === 1
    const why = !expired
      ? 'This run did not record which cards it sent, so its answers cannot be collected here.'
      : one
        ? 'This card was sent more than 29 days ago, and its answer is no longer kept.'
        : 'These cards were sent more than 29 days ago, and the answers are no longer kept.'
    const them = one ? 'it' : 'them'
    const held = `Unlock ${them} above, then identify ${them} again.`
    const free = `Identify ${them} again.`
    /* A card that was never sent has no answer to lose and nothing to do "again", so the two are counted apart. */
    const never = detail.unsent ?? 0
    const taken = detail.batched ?? null
    if (expired && never > 0 && taken !== null) {
      const lapsed = `${cardsOf(taken)} ${taken === 1 ? 'was' : 'were'} sent more than 29 days ago, and ${
        taken === 1 ? 'its answer is' : 'their answers are'
      } no longer kept. ${cardsOf(never)} ${never === 1 ? 'was' : 'were'} never sent.`
      if (noneWaits(detail)) return { held: `${lapsed} ${NONE_WAITS}`, free: `${lapsed} ${NONE_WAITS}`, again: false }
      /* Some of these cards may be read or gone since, so the sentence counts those that still wait. */
      const waiting = detail.to_identify?.length ?? taken + never
      const those = waiting === 1 ? 'that card' : waiting < taken + never ? `those ${count(waiting)}` : 'these cards'
      const gone = `${lapsed}${goneSinceSaid(taken + never - waiting)}`
      return {
        held: `${gone} Unlock ${waiting === 1 ? 'it' : 'them'} above, then identify ${those}.`,
        free: `${gone} Identify ${those}.`,
        again: true,
      }
    }
    if (noneWaits(detail)) return { held: `${why} ${NONE_WAITS}`, free: `${why} ${NONE_WAITS}`, again: false }
    const sentCards = cardsSent(detail)
    const waiting = detail.to_identify?.length
    if (expired && sentCards !== null && waiting !== undefined && waiting < sentCards) {
      const those = waiting === 1 ? 'that card' : `those ${count(waiting)}`
      const gone = `${why}${goneSinceSaid(sentCards - waiting)}`
      return {
        held: `${gone} Unlock ${waiting === 1 ? 'it' : 'them'} above, then identify ${those} again.`,
        free: `${gone} Identify ${those} again.`,
        again: true,
      }
    }
    return { held: `${why} ${held}`, free: `${why} ${free}`, again: true }
  }
  /* In a batch with no answer saved; no reply to the send, held or released since; never sent. */
  const { out } = openCounts(detail)
  const unsure = (detail.unconfirmed ?? 0) + (detail.billed_waiting ?? 0)
  const unsent = detail.unsent ?? 0
  const left = out + unsure + unsent
  const sentOn = expired ? ' more than 29 days ago' : ''
  const lost = expired
    ? out === 1 ? 'its answer is no longer kept' : 'their answers are no longer kept'
    : out === 1 ? 'its answer cannot be collected here' : 'their answers cannot be collected here'
  const said = [
    detail.saved_answers === 0
      ? noAnswerSaid(detail)
      : saved === 0
        ? 'The answers that came back are saved.'
        : saved === 1
          ? 'The answer for 1 card is saved.'
          : `The answers for ${cardsOf(saved)} are saved.`,
    out > 0 ? `${cardsOf(out)} ${out === 1 ? 'was' : 'were'} sent${sentOn}, and ${lost}.` : '',
    unsure > 0 ? `The send for ${cardsOf(unsure)} was not confirmed.` : '',
    /* The age is said once. */
    unsure > 0 && out === 0 && expired
      ? `Answers are kept for 29 days, so none can be collected for ${unsure === 1 ? 'it' : 'them'} now.`
      : '',
    unsent > 0 ? `${cardsOf(unsent)} ${unsent === 1 ? 'was' : 'were'} never sent.` : '',
  ]
    .filter(Boolean)
    .join(' ')
  /* PAST THE KEEPING TIME, the server offers a finish: it fetches nothing and gives the other cards back. */
  if (expired && detail.collectable === true) {
    /* Some of the cards may wait already, after an unlock, and a claim may still lock the others. The sentence
       says how they stand after the press, which is true of both. */
    const after = ` After that, ${left === 1 ? 'the other card waits' : `the other ${count(left)} cards wait`} for a read.`
    /* With no card left to read, none waits after the press. */
    const back = left === 0 ? '' : noneWaits(detail) ? ` ${NONE_WAITS}` : after
    const close = `${said} Finish This Run keeps the saved answers. It sends nothing new and costs nothing.${back}`
    return { held: close, free: close, again: false, finish: true }
  }
  if (left === 0) return { held: said, free: said, again: false }
  if (noneWaits(detail)) return { held: `${said} ${NONE_WAITS}`, free: `${said} ${NONE_WAITS}`, again: false }
  const those = left === 1 ? 'that card' : `those ${count(left)}`
  const again = unsent === 0 ? ' again' : ''
  return {
    held: `${said} Unlock ${left === 1 ? 'it' : 'them'} above, then identify ${those}${again}.`,
    free: `${said} Identify ${those}${again}.`,
    again: true,
  }
}

/* What to do about a send that got no reply, while the run's claim locks its cards and after an unlock.
 * It does not say "May be billed": the step's own money words say that at every width (`identifyCost`,
 * `moneyLine`). */
function unsureSaid(n: number, held: boolean, readSince: boolean): string {
  if (readSince) return `The send was not confirmed. ${NONE_WAITS} The Anthropic console shows whether that send was billed.`
  const unlock = held ? `unlock ${theseCards(n)} above, then ` : ''
  return `The send was not confirmed. Check the Anthropic console for the batch. If it is not there, ${unlock}press Identify Again. If it is there, do not identify ${theseCards(n)} again.`
}

const ELSEWHERE_SAID = 'A read started on the Mac itself is still going on this run. This step updates when it ends.'

/** What a finished run says of the cards a collect gave back with no answer. */
function leftSaid(n: number): string {
  return `${n} card${n === 1 ? ' of this run was' : 's of this run were'} not read and went back to waiting.`
}

/** A TCGplayer refusal, in the server's own sentence. Where TCGplayer could not be reached at all, that
 *  sentence is the network's error, so a plain one stands and the error sits behind "What the server said".
 *  Where a notice above already says that TCGplayer did not answer (`saidAbove`), only what stopped is said. */
function TcgSaid({
  tone,
  code,
  message,
  stopped,
  saidAbove = false,
}: {
  readonly tone: 'warn' | 'danger'
  readonly code: string | undefined
  readonly message: string
  readonly stopped: string
  readonly saidAbove?: boolean
}) {
  return code === 'tcg_unreachable' ? (
    <Notice tone={tone} title={saidAbove ? `${capitalize(stopped)}.` : `TCGplayer did not answer, so ${stopped}.`} code={code} detail={message}>
      {saidAbove ? null : 'Check the connection, then press Fetch from TCGplayer.'}
    </Notice>
  ) : (
    <Notice tone={tone} code={code}>
      {message}
    </Notice>
  )
}

/** The paid batch ids, or nothing for a run that sent none. */
const batchIdsSaid = (ids: readonly string[]) => (ids.length === 0 ? null : <p className="bn-mono runs-batch">{ids.join(', ')}</p>)

/* THE IDENTIFY STEP'S ONE HELD PLACE FOR WHAT BECAME OF THE RUN. Every state a run can move to under the
 * person shares one grid cell, so the block is as tall as its tallest state from the first paint and
 * nothing below it moves. A hidden state is out of reach and unread (`.runs-became [data-off]`). */
function RunBecame({
  detail,
  savedHere,
  busy,
  onCollect,
  onIdentify,
}: {
  readonly detail: RunDetail
  readonly savedHere: boolean
  readonly busy: boolean
  readonly onCollect: () => void
  readonly onIdentify: (keys?: readonly string[]) => void
}) {
  const collecting = detail.live && detail.collecting_since != null
  const off = (hidden: boolean) => (hidden ? { 'data-off': '', inert: true } : {})
  /* IDENTIFY AGAIN OPENS ON THE CARDS IT NAMES, where the server says which of them still wait. */
  const identify = () => onIdentify(detail.to_identify ?? undefined)

  if (savedHere || collecting || cutOff(detail)) {
    const shown = becameState(detail, savedHere)
    /* NOTHING TO COLLECT: the answers are past their keeping time, or the run never recorded its cards. The
     * release is named, and the press waits for it, only while a claim holds them. */
    if (shown === 'gone') {
      const said = goneSaid(detail)
      const held = detail.claim_held === true
      return (
        <div className="runs-became-block">
          <div className="runs-became" role="status">
            <p className="runs-step-lede" {...off(!held)}>
              {said.held}
            </p>
            <p className="runs-step-lede" {...off(held)}>
              {said.free}
            </p>
          </div>
          {said.finish ? (
            <Button variant="primary" busy={busy} disabled={busy} onClick={onCollect}>
              Finish This Run
            </Button>
          ) : said.again ? (
            <Button icon="zap" disabled={held} onClick={identify}>
              Identify Again
            </Button>
          ) : null}
        </div>
      )
    }
    const unsent = detail.unsent ?? 0
    const unsure = detail.unconfirmed ?? 0
    const billed = detail.billed_waiting ?? 0
    const back = unsent + billed
    const noReply = noReplyCards(detail)
    /* A send that got no reply, and where this sentence is the one that names its bill (`sentenceBills`), that
       it may be billed. A sentence that holds it is one element: the line is a flex row, which would set the
       words apart in a column of their own. */
    const noReplySaid = (n: number, bills: boolean) =>
      n > 0 ? (
        <>
          {' '}
          The send for {cardsOf(n)} got no reply
          {bills ? <span className="runs-money-narrow"> and may be billed</span> : null}.
        </>
      ) : null
    const left = detail.left_waiting ?? 0
    /* A run that counted no batch does not know which of its cards were sent, so it names no count. */
    const sent = detail.batched ?? null
    const saved = detail.saved_answers ?? null
    /* An unconfirmed card that no claim holds is waiting again: any press may read it, and pay twice. */
    const freed =
      unsure > 0 && detail.claim_held !== true
        ? ` The send for ${cardsOf(unsure)} was not confirmed. ${unsure === 1 ? 'It is' : 'They are'} waiting again.`
        : ''
    const waited = minutesSince(detail.collecting_since)
    /* A run with no card to join says what became of it on the line below the step. */
    const noneSaved = saved === 0 && detail.nothing_to_join !== true
    const cameBack = saved === 0 ? noAnswerSaid(detail) : 'The answers that came back are saved.'
    /* A sentence about a send with no reply says "may be billed" where `sentenceBills` holds. No other one
       does: the step's money words say it once (`identifyCost`, `moneyLine`). */
    const sentences: Record<string, ReactNode> = {
      offer: (
        <span>
          {/* A first answer is saved while its second read is out, so a count of cards read says some are saved. */}
          {`${sent === null ? 'Cards were' : `${cardsOf(sent)} ${sent === 1 ? 'was' : 'were'}`} sent, and ${
            openCounts(detail).read > 0 || (saved ?? 0) > 0 ? 'not every answer is' : 'their answers are not'
          } saved yet.`}
          {unsent > 0 ? ` ${count(unsent)} more ${unsent === 1 ? 'was' : 'were'} never sent.` : ''}
          {noReplySaid(billed, !detail.usage.cost_usd)}
          {' Collecting sends nothing new and costs nothing more.'}
          {/* A claim may still lock the cards never sent, or none may: how they stand after the press is true of
              both. */}
          {back === 0 ? '' : ` After that, ${back === 1 ? 'that card waits' : `those ${cardsOf(back)} wait`} for a read.`}
          {freed || (unsure > 0 ? ` The send for ${cardsOf(unsure)} was not confirmed.` : '')}
        </span>
      ),
      held: `${cameBack} The send for ${cardsOf(unsure)} was not confirmed. Check the Anthropic console, then unlock ${theseCards(unsure)} above and collect here to finish this run. If the batch is there, do not identify ${theseCards(unsure)} again.`,
      elsewhere: ELSEWHERE_SAID,
      finish: `${cameBack} Collect Answers finishes this run. It sends nothing new and costs nothing more.${freed}`,
      stopped: `Collecting stopped before the answers were saved. Nothing new was sent or paid for. Press Collect Answers again.${freed}`,
      waiting: (
        <span>
          Waiting for the answers. Nothing new is sent or paid for, and this keeps going if you close this tab.
          {noReplySaid(noReply, true)}
        </span>
      ),
      long: (
        <span>
          Still waiting after {durationWords(waited)}. It can take up to a day. Nothing new is sent or paid for, and you can
          close this tab.{noReplySaid(noReply, true)}
        </span>
      ),
      /* A run that wrote no card claims no saved answer: the line below the step says what happened. */
      saved: [
        noneSaved
          ? noAnswerSaid(detail)
          : saved === 0 || detail.nothing_written === true
            ? ''
            : `The answers for ${saved === null ? 'these cards' : cardsOf(saved)} are saved.`,
        'Nothing new was sent.',
        left > 0 ? leftSaid(left) : '',
        noneSaved ? readWhatWaits(detail) : '',
      ]
        .filter(Boolean)
        .join(' '),
    }
    const pressed = collecting || busy
    return (
      <div className="runs-became-block">
        <div className="runs-became">
          <div className="runs-became-state" {...off(shown === 'saved' || shown === 'held' || shown === 'elsewhere')}>
            <Button variant="primary" busy={pressed} disabled={pressed} onClick={onCollect}>
              Collect Answers
            </Button>
          </div>
          <div className="runs-became-state" {...off(shown !== 'saved' || saved === 0 || detail.nothing_written === true)}>
            <Pill tone="ok" icon="check">
              Answers saved
            </Pill>
          </div>
        </div>
        <div className="runs-became" role="status">
          {Object.entries(sentences).map(([key, text]) => (
            <p key={key} className="runs-step-lede" {...off(key !== shown)}>
              {text}
            </p>
          ))}
        </div>
      </div>
    )
  }

  const failed = detail.phase === 'failed'
  if (!failed && !detail.live) {
    const left = detail.left_waiting ?? 0
    /* A sent run that saved nothing says so on every visit, not only after the press that collected it. */
    if (detail.collected && detail.saved_answers === 0 && detail.batch_ids.length > 0 && detail.nothing_to_join !== true) {
      const said = [noAnswerSaid(detail), left > 0 ? leftSaid(left) : '', readWhatWaits(detail)].filter(Boolean).join(' ')
      return <p className="runs-step-lede">{said}</p>
    }
    if (detail.collected && left > 0) return <p className="runs-step-lede">{leftSaid(left)}</p>
    /* A REFUSED SEND WITH NO REASON RECORDED says that nothing was spent, and keeps the way on. */
    if (refusedSend(detail)) {
      return (
        <div className="runs-became-block">
          <p className="runs-step-lede">
            Nothing was sent, so nothing was spent.{' '}
            {noneWaits(detail) ? NONE_WAITS : 'Press Identify Again.'}
          </p>
          {noneWaits(detail) ? null : (
            <Button icon="zap" onClick={identify}>
              Identify Again
            </Button>
          )}
        </div>
      )
    }
    /* AN UNCONFIRMED SEND WITH NO BATCH says so here: the pill that says it is hidden on a narrow screen.
       A release does not settle what the service took, so a released send keeps the same words and press. */
    const unsure = detail.unconfirmed || detail.released || 0
    if (!unsure || detail.collected) return null
    const elsewhere = detail.read_elsewhere === true
    const held = detail.claim_held === true
    return (
      <div className="runs-became-block">
        <div className="runs-became" role="status">
          <p className="runs-step-lede" {...off(!elsewhere)}>
            {ELSEWHERE_SAID}
          </p>
          <p className="runs-step-lede" {...off(elsewhere || !held)}>
            {unsureSaid(unsure, true, noneWaits(detail))}
          </p>
          <p className="runs-step-lede" {...off(elsewhere || held)}>
            {unsureSaid(unsure, false, noneWaits(detail))}
          </p>
        </div>
        {noneWaits(detail) ? null : (
          <Button icon="zap" disabled={held || elsewhere} onClick={identify}>
            Identify Again
          </Button>
        )}
      </div>
    )
  }
  /* The raw text of what stopped the run sits behind the disclosure. A running run holds the place. */
  const why = failed ? detail.failed_reason : NO_REASON
  return (
    <div className="runs-became">
      <p className="runs-step-lede" {...off(failed)}>
        <span className="bn-dot bn-dot-live" /> {runningFor(detail)} — keeps running if you close this tab.
      </p>
      <div className="runs-became-state" {...off(!failed)}>
        <Notice
          tone="warn"
          title={
            maybeBilled(detail) ? (
              /* The head's pill says the second sentence too, so it draws only where the pill is hidden. */
              <>
                Nothing new was sent.<span className="runs-money-narrow"> An earlier send may be billed.</span>
              </>
            ) : (
              'Nothing was sent, so nothing was spent.'
            )
          }
          detail={why ?? undefined}
        >
          {noneWaits(detail)
            ? `${NONE_WAITS} There is nothing to identify again.`
            : ((failed ? detail.failed_sentence : null) ??
              `${NO_REASON} ${why ? '' : 'The log below may say why. '}Press Identify Again.`)}
        </Notice>
        {noneWaits(detail) ? null : (
          <Button icon="zap" onClick={identify}>
            Identify Again
          </Button>
        )}
      </div>
    </div>
  )
}

type RunPanelProps = {
  /** The drawers the selection names, ascending. Empty means it names none — a store-wide
   *  press, a game, a sitting, a tick list — and the list is then drawn ungrouped, exactly as
   *  an empty cart already drew it. */
  readonly drawers: readonly number[]
  readonly openRun: string | null
  readonly onOpenRun: (run: string | null) => void
  /** Bumped by the page's Reload; the list re-reads when it moves. */
  readonly reloadTick: number
  /** Opens the composer. With keys, on those cards alone. */
  readonly onIdentify: (keys?: readonly string[]) => void
  /** The page's own read failure (the box registry). Drawn here, once, in the list's column,
   *  so an unreachable server is said one time on the screen rather than by every column. */
  readonly pageFailure: Failure | null
  /** Closes the sheet this panel stands in, so a link to the queue under it shows the queue. */
  readonly onQueue?: () => void
  /** A run that opens with its Match step open and Join Again in view, the first time it is drawn. */
  readonly matchRun?: string | null
}

/** What a line says beside the match step's one sign-in press. */
const SIGN_IN_THEN = 'Use the sign-in press on this step, then press Try Again.'

export function RunPanel({ drawers, openRun, onOpenRun, reloadTick, onIdentify, pageFailure, onQueue, matchRun = null }: RunPanelProps) {
  const [runs, setRuns] = useState<readonly RunSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const [answered, setAnswered] = useState<RunDetail | null>(null)
  /* A READ IS TAKEN ONLY FOR THE RUN OPEN NOW. A step press, a retry or the auto-match reads its
     run back when it finishes, and the person may have moved on by then: that late answer must
     not replace the open run's own. */
  const openRunNow = useRef(openRun)
  openRunNow.current = openRun
  const runsNow = useRef(runs)
  runsNow.current = runs
  const setDetail = useCallback((next: RunDetail | null) => {
    if (next === null || next.run === openRunNow.current) setAnswered(next)
  }, [])
  /* Only the open run's own answer is real. A direct switch leaves the old run's answer in
     state until the new one lands, and a late answer for the old run can land after the switch. */
  const real = answered !== null && answered.run === openRun ? answered : null
  /* ON A SWITCH, THE PANEL ON SCREEN KEEPS ITS FRAME AND IS DRAWN FROM THE NEW RUN'S ROW, which
     the list already holds: the same header and steps as the loaded panel, so it holds the
     loaded size by construction (D313) and shows nothing of the old run. It is inert, because a
     row has no manifest to act on, and it leaves out what only the manifest or the console can say. A first open has no panel on screen to hold, so it draws the
     loading panel. */
  const row = answered === null ? undefined : runs.find((r) => r.run === openRun)
  const placeholder = useMemo<RunDetail | null>(
    () => (row === undefined ? null : { ...row, console: '', files: [], manifest: {} }),
    [row],
  )
  const detail = real ?? placeholder
  const loading = real === null && detail !== null

  const [reviewBelow, setReviewBelow] = useState<'none' | 'low' | 'medium'>('low')
  const [optionsOpen, setOptionsOpen] = useState(false)

  /* D76: the fetch's scope, as a lever. Read from the server, never recomputed. */
  const [scopeInfo, setScopeInfo] = useState<ExportScope | null>(null)
  const [scopeFailed, setScopeFailed] = useState<Failure | null>(null)
  const [scopeTry, setScopeTry] = useState(0)
  const [scopeGame, setScopeGame] = useState<string | null>(null)
  const [scopeChoice, setScopeChoice] = useState<ScopeChoice>('rule')
  const [scopeTicked, setScopeTicked] = useState<number[]>([])
  const setsGame = scopeGame ?? scopeInfo?.asked?.game ?? scopeInfo?.games[0]?.game ?? null
  const setsRead = useRead(() => getTcgSets(setsGame ?? ''), `${openRun ?? ''}/${setsGame ?? ''}`, setsGame !== null && scopeChoice === 'sets')
  const setList = useMemo(() => setsRead.data?.sets ?? [], [setsRead.data])
  /* A list that was not read is never a game with no sets. The route answers 200 with a reason when TCGplayer cannot be
     read; `no_category` is the one reason that is a true empty answer. */
  const setsReason = setsRead.data?.reason ?? null
  /* One object for one answer, so the saves made since it can be counted. */
  const setsRefused = useMemo(
    () => (setsReason === null || setsReason === 'no_category' ? null : { code: setsReason, message: setsRead.data?.message ?? '' }),
    [setsReason, setsRead.data],
  )
  const setsUnread = setList.length > 0 ? null : (setsRead.failure ?? setsRefused)

  const [fetched, setFetched] = useState<ExportFetched | null>(null)
  const [fetchRefusal, setFetchRefusal] = useState<Failure | null>(null)
  const [stepOut, setStepOut] = useState<StepOut | null>(null)
  const stepOutRef = useRef(stepOut)
  stepOutRef.current = stepOut

  const [busy, setBusy] = useState<BusyKey | null>(null)
  const [trouble, setTrouble] = useState<Trouble | null>(null)
  const [listDown, setListDown] = useState<Failure | null>(null)
  const [runDown, setRunDown] = useState<Failure | null>(null)
  /** Runs whose answers a Collect pressed here brings in: their step stays open and says so. */
  const [collectedHere, setCollectedHere] = useState<ReadonlySet<string>>(() => new Set())
  const collectedHereRef = useRef(collectedHere)
  collectedHereRef.current = collectedHere

  /* A missing TCGplayer sign-in stops the export fetch, the automatic match and the set list. One press answers each (`SignIn.tsx`). */
  const fetchStop = fetchRefusal !== null && needsSignIn(fetchRefusal.code) ? fetchRefusal : null
  /* The server sends it for a run at the match step, and for one whose read is still open. */
  const stopped = detail?.match_problem ?? null
  const matchSignedOut = stopped !== null && needsSignIn(stopped.code)
  const matchKey = matchSignedOut ? `${openRun}/${stopped.code}` : null
  const scopeReason = scopeInfo?.reason ?? null
  const scopeKey = scopeReason !== null && needsSignIn(scopeReason) ? `${openRun}/scope/${scopeReason}` : null
  const setsStopped = scopeChoice === 'sets' && setsUnread !== null && needsSignIn(setsUnread.code) ? setsUnread : null
  const setsKey = setsStopped === null ? null : `${setsGame}/${setsStopped.code}`
  /* ONE SIGN-IN PRESS FOR THE SHEET: a save pressed at the fetch answers the match too, so only one expiry notice stands. */
  const signIn = useSignIn(fetchStop ?? matchKey ?? setsKey ?? scopeKey, fetchStop !== null || matchSignedOut || setsKey !== null || scopeKey !== null)
  /* A refusal from before a save made elsewhere is not said again (`answeredElsewhere`). */
  const fetchAnswered = fetchStop !== null && signIn.answeredElsewhere(fetchStop)
  const fetchExpired = fetchAnswered ? null : fetchStop
  const matchAnswered = stopped !== null && matchSignedOut && signIn.answeredElsewhere(stopped)
  const matchNotice = fetchExpired === null && !matchAnswered
  /* A problem that a later save answers is said only by the press that saved. */
  const problemSaid = detail === null ? null : ((signIn.phase.kind === 'done' ? detail.match_problem : standingProblem(detail)) ?? null)
  /* The fetch's or the match's notice holds the match step's sign-in press, until a save. What else that sign-in
     stopped there says so, with a press to read it again, and offers no second one. */
  const pressStands =
    signIn.phase.kind !== 'done' &&
    (fetchExpired !== null || (detail?.phase === 'join' && matchNotice && problemSaid !== null && needsSignIn(problemSaid.code)))
  /* A save settles what stopped the set list and the set check, so each is asked again by itself. */
  const savedSince = useSavedSince()
  const setsSaved = setsStopped !== null && savedSince(setsStopped)
  const scopeSaved = scopeInfo !== null && scopeKey !== null && savedSince(scopeInfo)
  const { retry: askSetsAgain } = setsRead
  useEffect(() => {
    if (setsSaved) askSetsAgain()
  }, [setsSaved, askSetsAgain])
  useEffect(() => {
    if (scopeSaved) setScopeTry((n) => n + 1)
  }, [scopeSaved])

  const [openStep, setOpenStep] = useState<Command | null>(null)
  /* While the row stands in, the step open is the row's own, never the one the old run had open. */
  const shownStep = loading && detail !== null ? (COMMANDS[Math.min(stageOf(detail).step, 3)] ?? 'identify') : openStep
  /* D145's repair, offered only where `detail.box_former` is true. Closed on every run
     switch, so it can never survive onto a healthy run under `openRun`'s own key. */
  const [rescueOpen, setRescueOpen] = useState(false)

  /* ---------------------------------------------------------------------- the list */
  const announced = useRef(false)
  /* The runs with cards waiting for Join Again at the first read. They stay on top while the panel is up, so a
     press of Join Again moves no row. */
  const [waitedAtFirst, setWaitedAtFirst] = useState<ReadonlySet<string> | null>(null)
  /* A GOOD READ OF THE LIST ENDS ITS OUTAGE: its banner goes and the next outage is announced again. */
  const showRuns = useCallback((rows: RunSummary[]) => {
    announced.current = false
    setWaitedAtFirst((first) => first ?? new Set(rows.filter((row) => row.join_again).map((row) => row.run)))
    setRuns(rows)
    setLoaded(true)
    setListDown(null)
  }, [])
  const loadRuns = useCallback(async () => {
    try {
      showRuns(await getRuns())
    } catch (err) {
      announced.current = true
      setListDown(describeFailure(err))
      setLoaded(true)
    }
  }, [showRuns])

  /* Re-read while on screen: fast while something is live, slow otherwise — `usePoll`'s own
     live/idle pair (D207). The first failure of an outage is reported and later ones swallowed,
     which `announced` still decides; what the shared hook adds is the pause while this tab
     is hidden and the backoff a run of failures gets, neither of which this poll had before. */
  usePoll<RunSummary[]>({
    fn: getRuns,
    onData: showRuns,
    onError: (err) => {
      if (!announced.current) setListDown(describeFailure(err))
      announced.current = true
      setLoaded(true)
    },
    isLive: (rows) => rows.some((row) => row.live),
    liveMs: POLL_MS,
    idleMs: IDLE_POLL_MS,
  })

  /* THE MATCH RUNS BY ITSELF WHEN A READING FINISHES (flow interview, Q4). Every run this
     screen sees waiting for a match is matched once, with nobody pressing (`autoMatch.ts`). A
     problem comes back recorded on the run and is its next step. */
  useEffect(() => {
    const reread = async () => {
      await loadRuns()
      if (openRun !== null) setDetail(await getRun(openRun))
    }
    void matchWaiting(runs, () => void reread())
  }, [runs, loadRuns, openRun, setDetail])

  /* A match that starts or ends moves what a row says (`autoMatch.ts`), so the list is drawn again. */
  const [, setMatchesOut] = useState(matchesOut)
  useEffect(() => onMatches(setMatchesOut), [])

  const retryMatch = () =>
    guard('match', async () => {
      if (openRun === null) return
      signIn.reset()
      /* THE RE-READ IS `afterWrite`'S (D73): the open run, then the list, started whatever the Try again came to. */
      const answer = await afterWrite(() => matchAgain(openRun))
      if (answer.ok) toast({ kind: 'ok', title: 'Matched', body: 'The next step is on the run.', ttlMs: 4000 })
      /* The join ran and recorded nothing, and the server says why. */
      else if (answer.reason === 'not_recorded') {
        const body = openRunNow.current === openRun ? answer.problem?.message : ranElsewhere(openRun)
        toast({ kind: 'status', title: 'Match not recorded', body, ttlMs: 8000 })
      }
      /* Another tab or a price refresh holds this run's match, so this press took nothing. */
      else if (answer.reason === 'running') {
        /* A second press is answered in the first one's place. */
        toastOnce({ kind: 'status', title: 'This run is already being matched', body: 'The run updates when that match ends.', about: `matching/${openRun}` })
      } else if (answer.reason === 'cut_off') {
        const body = openRunNow.current === openRun ? 'Press Try again.' : ranElsewhere(openRun)
        toast({ kind: 'refusal', title: 'The match stopped before it finished', body, ttlMs: 8000 })
      }
    })

  const firstReload = useRef(true)
  useEffect(() => {
    if (firstReload.current) {
      firstReload.current = false
      return
    }
    void loadRuns()
  }, [reloadTick, loadRuns])

  /* Per-run state belongs to the run it was produced against. */
  useEffect(() => {
    setStepOut(null)
    setFetched(null)
    setFetchRefusal(null)
    setOptionsOpen(false)
    /* What was picked in Options for one run is never sent for another. */
    setReviewBelow('low')
    setScopeGame(null)
    setScopeChoice('rule')
    setScopeTicked([])
    setScopeFailed(null)
    setTrouble(null)
    setRunDown(null)
  }, [openRun])

  /* A RUN OPENS WITH ITS HEAD IN VIEW. The list scrolls with the page, so a run pressed far down it would open
     above what shows. The mark stands at the top of the detail's column, so nothing moves where that already
     shows. */
  const detailTop = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (openRun !== null) detailTop.current?.scrollIntoView({ block: 'nearest' })
  }, [openRun])

  /* The detail poll runs only while a run is open, restarts on the spot when a DIFFERENT run
     is opened (`restartKey`, rather than waiting out whatever was left of the old run's
     timer), and stops the moment an answer reads not-live — the one-shot `loadRuns()` behind
     it is what used to be the poll's own `else` branch. A RUN THAT TURNS LIVE UNDER THE PERSON
     (a Collect pressed here, read back by the write's own re-read) restarts it too. */
  useEffect(() => {
    if (openRun === null) setDetail(null)
  }, [openRun, setDetail])
  /* The run that is open, and how many of its reads have answered: a failure that waited on the list's
     read is dropped once either has moved. */
  const openNow = useRef(openRun)
  openNow.current = openRun
  const runAnswers = useRef(0)
  const openState = real ?? runs.find((row) => row.run === openRun)
  const openIsLive = openState?.live === true || openState?.read_elsewhere === true
  usePoll<RunDetail>({
    enabled: openRun !== null,
    restartKey: openIsLive ? `${openRun} live` : openRun,
    fn: () => getRun(openRun as string),
    onData: (next) => {
      runAnswers.current += 1
      setDetail(next)
      setRunDown(null)
      if (!next.live) void loadRuns()
    },
    onError: (err) => {
      const said = describeFailure(err)
      if (announced.current) {
        setRunDown(said)
        return
      }
      /* ONE OUTAGE IS SAID IN ONE PLACE FROM ITS FIRST PAINT. The list is asked before the run's banner is
         drawn, so an outage that takes both never draws here and then moves to the list's column. */
      const asked = openRun
      const answered = runAnswers.current
      void loadRuns().then(() => {
        if (openNow.current === asked && runAnswers.current === answered) setRunDown(said)
      })
    },
    /* A read the app did not start ends with no press here, so it is watched too. */
    isLive: (next) => next.live || next.read_elsewhere === true,
    stopWhenNotLive: true,
    liveMs: POLL_MS,
    idleMs: POLL_MS,
  })

  /* The open step follows the run: a new run opens on the step it is waiting for, and a run
     whose phase moves under a poll follows it — unless a step's own answer is on screen. */
  /* A POLL THAT MOVES NOTHING MOVES NO STEP (found at the PR 2 integration). Every poll hands
     back a new `detail` object, so keying on `detail` alone re-opened the run's own step on every
     poll and closed whatever step the owner had just opened (run-panel.spec.ts's "joined run"
     case caught it under load). The step now follows only a new run or a moved phase. */
  const lastRun = useRef<string | null>(null)
  const lastStep = useRef<Command | null>(null)
  /* The run still to open on Match, and whether its actions are still to be brought into view. Each is used once. */
  const askedMatch = useRef(matchRun)
  const showMatch = useRef(false)
  const matchActions = useCallback((node: HTMLDivElement | null) => {
    if (node === null || !showMatch.current) return
    showMatch.current = false
    node.scrollIntoView({ block: 'nearest' })
  }, [])
  /* A LAYOUT EFFECT, SO THE STEP IS SETTLED BEFORE PAINT (D128's rule, applied here at the PR 2
     integration). A passive effect let one frame paint every step closed, and a press landing in
     that frame was then reversed when the effect opened the run's own step. */
  useLayoutEffect(() => {
    if (real === null) return
    const step = COMMANDS[Math.min(stageOf(real).step, 3)] ?? 'identify'
    const changed = lastRun.current !== real.run
    const moved = lastStep.current !== step
    lastRun.current = real.run
    lastStep.current = step
    if (!changed && !moved) return
    if (!changed && stepOutRef.current !== null) return
    /* NOTHING CLOSES UNDER THE PERSON who pressed Collect: the step holds its receipt. */
    if (!changed && collectedHereRef.current.has(real.run)) return
    if (askedMatch.current === real.run) {
      askedMatch.current = null
      showMatch.current = true
      setOpenStep('join')
      return
    }
    setOpenStep(step)
  }, [real])

  /* ---------------------------------------------------------- D76: the export's scope */
  useEffect(() => {
    if (openRun === null) {
      setScopeInfo(null)
      return
    }
    let live = true
    void (async () => {
      try {
        const answer = await getExportScope(openRun, scopeGame === null ? {} : { game: scopeGame })
        if (!live) return
        setScopeInfo(answer)
        setScopeFailed(null)
        if (scopeGame === null && answer.asked !== null) setScopeGame(answer.asked.game)
      } catch (err) {
        if (!live) return
        setScopeInfo(null)
        setScopeFailed(describeFailure(err))
      }
    })()
    return () => {
      live = false
    }
  }, [openRun, scopeGame, scopeTry])

  const readSetsAgain = () => {
    signIn.reset()
    setsRead.retry()
  }

  /* THE MATCH STEP SAYS ONCE THAT TCGPLAYER DID NOT ANSWER, with one next step. The stopped match's notice says
     it, or else the set check's. What stands below says only what it adds. Both stand above the step's presses,
     so no press rewords them. */
  const matchUnreached = detail?.phase === 'join' && problemSaid?.code === 'tcg_unreachable'
  const unreachedAbove = matchUnreached || (scopeInfo !== null && scopeInfo.asked === null && scopeReason === 'tcg_unreachable')

  /* What the scope read refused, said verbatim. One that a sign-in fixes is `SignInNotice`'s. */
  const scopeRefused = (info: ExportScope): ReactNode => {
    if (info.reason === null || !needsSignIn(info.reason)) {
      /* The match's notice says the outage, and this check adds nothing to it. */
      return info.message === null || (info.reason === 'tcg_unreachable' && matchUnreached) ? null : (
        <TcgSaid tone="warn" code={info.reason ?? undefined} message={info.message} stopped="the sets could not be checked" />
      )
    }
    /* Answered by a save: it is being asked again. */
    if (scopeSaved) return null
    if (pressStands) {
      return (
        <Retry
          compact
          title="The sets for this run could not be checked."
          code={info.reason}
          detail={info.message ?? undefined}
          retryLabel="Try Again"
          onRetry={() => setScopeTry((n) => n + 1)}
        >
          {SIGN_IN_THEN}
        </Retry>
      )
    }
    return (
      <SignInNotice
        signIn={signIn}
        compact={false}
        stopped="the sets for this run could not be checked"
        code={info.reason}
        detail={info.message ?? undefined}
        again={
          <Button
            size="sm"
            icon="refresh"
            onClick={() => {
              signIn.reset()
              setScopeTry((n) => n + 1)
            }}
          >
            Try Again
          </Button>
        }
      />
    )
  }

  const scopeOptions = useMemo(() => {
    const game = scopeGame ?? undefined
    if (scopeChoice === 'category') return { game, scope: 'category' as const }
    if (scopeChoice === 'sets') return { game, setIds: scopeTicked }
    return { game }
  }, [scopeGame, scopeChoice, scopeTicked])

  /* What the press will ask for and which voice chose it (D76), composed from the same three
     values `scopeOptions` sends so the sentence and the request cannot drift. */
  const scopeSentence = useMemo((): { what: string; why: string | null } | null => {
    const chosen = scopeInfo?.games.find((g) => g.game === (scopeGame ?? scopeInfo?.asked?.game)) ?? null
    const every = `every set in ${chosen?.display ?? 'this category'}`
    if (scopeChoice === 'category') return { what: every, why: 'you asked for the whole category' }
    if (scopeChoice === 'sets') {
      if (scopeTicked.length === 0) return { what: 'nothing yet', why: 'tick at least one set' }
      const names = setList.filter((row) => scopeTicked.includes(Number(row.id))).map((row) => row.name)
      return { what: names.join(', '), why: 'your tick, which outranks both the rule and the hints' }
    }
    const asked = scopeInfo?.asked ?? null
    if (asked === null) return null
    const what = asked.scope === 'category' ? every : asked.sets.join(', ')
    const why = asked.reason === null ? null : (SCOPE_REASON[asked.reason] ?? null)
    return { what, why }
  }, [scopeInfo, scopeGame, scopeChoice, scopeTicked, setList])

  /** A game's display name for the eye; the id only when the scope has not answered yet. */
  const gameDisplay = (game: string): string => scopeInfo?.games.find((row) => row.game === game)?.display ?? game

  /* ------------------------------------------------------------------ the commands */
  /** Which run a press was on, for a toast about one that is not open now: the run's own name. */
  const ranElsewhere = useCallback((run: string | null) => {
    const row = runsNow.current.find((other) => other.run === run)
    const name = row === undefined ? 'another run' : runTitle(row, runsNow.current)
    return `It ran on ${name}, which is not open now.`
  }, [])

  /* A PRESS THAT FAILED AFTER THE PERSON MOVED ON draws nothing on the run now open, so a toast says it. */
  const sayElsewhere = useCallback(
    (key: BusyKey, run: string | null, err: unknown) => {
      const what = PRESS_WORDS[key]
      /* A preview writes nothing, so there is no write to be unsure of. */
      if (key !== 'preview' && gotNoAnswer(err)) {
        toast({ ...noAnswerToast(err, () => unconfirmedWrite(what, ranElsewhere(run))), ttlMs: 8000 })
        return
      }
      const said = refusalToast(err, `The ${what} did not run`)
      toast({ ...said, body: `${said.body ?? ''} ${ranElsewhere(run)}`, ttlMs: 8000 })
    },
    [ranElsewhere],
  )

  const guard = useCallback(async (key: BusyKey, work: () => Promise<void>) => {
    setBusy(key)
    setTrouble(null)
    const run = openRunNow.current
    try {
      await work()
    } catch (err) {
      if (openRunNow.current === run) setTrouble({ key, failure: describeFailure(err) })
      else sayElsewhere(key, run, err)
    } finally {
      setBusy(null)
    }
  }, [sayElsewhere])

  /* EVERY STEP'S RE-READ (`afterWrite`, D73): the open run, then the list, started when a step is answered, whatever it
     came to. A step the server failed or refused may still have moved the run. */
  useRereadOnWrite(async () => {
    try {
      if (openRun !== null) setDetail(await getRun(openRun))
    } finally {
      await loadRuns()
    }
  })

  const settle = useCallback(
    (step: Command, run: string, result: Awaited<ReturnType<typeof runStep>>) => {
      /* A STEP ANSWERED AFTER THE PERSON MOVED ON DRAWS NOTHING ON THE RUN NOW OPEN. The toast names its run. */
      const here = openRunNow.current === run
      const differences = result.differences === true
      if (here) {
        const { ok, console: said, dry_run: preview, sentence = null, counts = null } = result
        setStepOut({ step, ok, console: said, preview, differences, sentence, counts })
        setOpenStep(step)
      }
      const unrecorded = recordedNothing(result.dry_run, result)
      toast({
        kind: differences || unrecorded ? 'status' : result.ok ? 'ok' : 'refusal',
        title: answerTitle(step, result.dry_run, result),
        body: !here
          ? ranElsewhere(run)
          : differences || result.ok
            ? 'The answer is in the step below.'
            : 'The step below says why.',
        ttlMs: result.ok && !unrecorded ? 4000 : 8000,
      })
    },
    [ranElsewhere],
  )

  const doCollect = () =>
    guard('collect', async () => {
      if (openRun === null) return
      await afterWrite(() => collectRun(openRun))
      setCollectedHere((held) => new Set(held).add(openRun))
    })

  const doStep = (step: 'join' | 'emit' | 'reconcile', extra: Parameters<typeof runStep>[2] = {}) =>
    guard(step !== 'join' ? 'staged' : extra.dryRun === true ? 'preview' : 'join', async () => {
      if (openRun === null) return
      const result = await afterWrite(() => runStep(openRun, step, extra))
      settle(step, openRun, result)
    })

  /* One press, two calls: fetch the export, then join against it — only if it landed. */
  const doFetchExport = () =>
    guard('fetch', async () => {
      if (openRun === null) return
      setFetchRefusal(null)
      let answer: ExportFetched
      try {
        answer = await fetchExport(openRun, scopeOptions)
      } catch (err) {
        /* Caught here rather than left to `guard`, because the refusal is drawn beside the
           control that earned it. A panel-wide banner would put the sentence a long way from
           the button. An expired sign-in alone carries a press. */
        if (openRunNow.current !== openRun) {
          sayElsewhere('fetch', openRun, err)
          return
        }
        setFetched(null)
        setFetchRefusal(describeFailure(err))
        return
      }
      if (openRunNow.current === openRun) setFetched(answer)
      let result: Awaited<ReturnType<typeof runStep>>
      try {
        result = await afterWrite(() => runStep(openRun, 'join', { fetched: [answer.file], reviewBelowConfidence: reviewBelow }))
      } catch (err) {
        /* The fetch landed, so a failure said elsewhere is the match's. */
        if (openRunNow.current === openRun) throw err
        sayElsewhere('join', openRun, err)
        return
      }
      settle('join', openRun, result)
    })

  const joinWithExports = (files: File[]) =>
    guard('exports', async () => {
      if (files.length === 0 || openRun === null) return
      const uploads = await Promise.all(files.map(readUpload))
      const result = await afterWrite(() => runStep(openRun, 'join', { exports: uploads, reviewBelowConfidence: reviewBelow }))
      settle('join', openRun, result)
    })

  const compareStaged = (files: File[]) =>
    guard('staged', async () => {
      const chosen = files[0]
      if (chosen === undefined || openRun === null) return
      const stagedExport = await readUpload(chosen)
      const result = await afterWrite(() => runStep(openRun, 'reconcile', { stagedExport }))
      settle('reconcile', openRun, result)
    })

  /* --------------------------------------------------------------------------- render */

  /* Partitioned, never filtered: running first, then runs over the drawers the selection names,
     then the rest — and only when the selection names a drawer to group against. A selection
     over a STATE, a game or a sitting names none, which is the same ungrouped list an empty cart
     already drew: there is no drawer to be other than, which is the fault D180 found in this
     very block and fixed. */
  const inCart = new Set(drawers)
  const waiting: RunSummary[] = []
  const running: RunSummary[] = []
  const mine: RunSummary[] = []
  const other: RunSummary[] = []
  for (const row of runs) {
    /* Above every group, with no caption: each row says what it waits for. */
    if (waitedAtFirst?.has(row.run) === true) waiting.push(row)
    else if (row.live) running.push(row)
    else if (inCart.has(boxOf(row) ?? -1)) mine.push(row)
    else other.push(row)
  }
  const grouped = drawers.length > 0
  const groups: { readonly key: string; readonly caption: string | null; readonly rows: RunSummary[] }[] = grouped
    ? [
        { key: 'waiting', caption: null, rows: waiting },
        { key: 'running', caption: 'Running', rows: running },
        { key: 'mine', caption: 'Picked drawers', rows: mine },
        { key: 'other', caption: 'Other drawers', rows: other },
      ].filter((group) => group.rows.length > 0)
    : [{ key: 'all', caption: null, rows: [...waiting, ...runs.filter((row) => !waiting.includes(row))] }]

  const live = runs.filter((row) => row.live).length

  const runRow = (row: RunSummary, i: number) => {
    const open = row.run === openRun
    const made = runMade(row, runs)
    /* The open run's row says what its page says: the list's answer carries no count of Review now. */
    const stage = stageOf(open && detail?.run === row.run ? { ...row, in_review: detail.in_review } : row)
    return (
      <button
        key={row.run}
        type="button"
        className={`run-row bn-stagger-item${open ? ' run-row-open' : ''}`}
        aria-current={open ? 'true' : undefined}
        onClick={() => onOpenRun(open ? null : row.run)}
        style={{ '--i': i } as CSSProperties}
        /* D196: the run's own directory name is a repository path, never a user-visible
           string. The box, cards, day and time already tell two runs apart; the raw id
           still rides the tooltip, the same pattern `claim()`'s `raw` argument uses
           elsewhere on this screen for a pipeline spelling. */
        title={row.run}
      >
        <span className="run-row-main">
          <span className="run-row-scope" title={runBoxList(row) ?? runPlaceLabel(row)}>
            <RunPlaceName row={row} />
          </span>
        </span>
        {/* The spaces keep the facts apart for a reader that skips the CSS seam. */}
        <span className="run-row-facts">
          <span className="run-row-meta bn-fs-xs bn-muted bn-tnum" title="When this run was made">
            <span>{runCardsSaid(row)}</span>{' '}
            <span className="run-row-when">{made.day}</span>{' '}
            {made.time === null ? null : <span>{made.time}</span>}
            {isFreeReaderRun(row) ? (
              <>
                {' '}
                <span className="run-row-free">{FREE_READ}</span>
              </>
            ) : null}
          </span>
          {row.join_again ? <span className="run-row-waits">{waitsSaid(row.join_again)}</span> : null}
        </span>
        {/* After the facts, so a screen reader hears the whole name before the stage. */}
        <span className="run-row-side">
          <StagePill stage={stage} />
        </span>
        <StageBar stage={stage} className="run-row-bar" />
      </button>
    )
  }

  const stage = detail === null ? null : stageOf(detail)
  /* The cards Review holds now; the last join's count only where that is not known. */
  const toReview = detail?.in_review ?? detail?.counts.queued_main
  const stepState = (cmd: Command): StepState => {
    const i = COMMANDS.indexOf(cmd)
    const s = stage?.step ?? 0
    if (stage?.live && i === 0) return 'live'
    if (i < s) return 'done'
    if (i === s) return 'current'
    return 'todo'
  }

  const summaryOf = (cmd: Command): ReactNode => {
    if (detail === null) return ''
    const st = stepState(cmd)
    /* THE STEP SAYS ONCE THAT IT MAY BE BILLED. The head's pill says it where the pill is drawn. Where the pill is
       hidden, the open step's body says it, and this line says it only while the step is closed. */
    const lineSays = shownStep !== cmd
    switch (cmd) {
      case 'identify': {
        if (detail.phase === 'failed') {
          if (!maybeBilled(detail)) return 'Stopped before anything was sent'
          return (
            <>
              Stopped
              {lineSays ? <span className="runs-money-narrow">. An earlier send may be billed</span> : null}
            </>
          )
        }
        const more =
          lineSays && billOpen(detail, st) ? (
            <span className="runs-money-narrow">{`. ${detail.usage.cost_usd ? 'More may' : 'May'} be billed`}</span>
          ) : null
        const withMore = (words: string) => (
          <>
            {words}
            {more}
          </>
        )
        if (st === 'live') {
          return withMore(
            detail.collecting_since != null
              ? 'Waiting for the answers'
              : `${runningFor(detail)} — identification takes minutes to hours`,
          )
        }
        if (detail.phase === 'ready' || detail.phase === 'identify') {
          const uncollected = detail.answers_expired
            ? 'Submitted, never collected'
            : detail.no_card_list
              ? 'Submitted, not collected'
              : 'Submitted, not yet collected'
          const said = openSaid(detail) ?? (detail.phase === 'identify' ? uncollected : null)
          if (said !== null) return withMore(said)
        }
        return withMore(st === 'done' ? readSaid(detail) : 'Reads each card from its photo')
      }
      case 'join':
        if (st === 'done') {
          const waiting = detail.join_again ? `, ${waitsSaid(detail.join_again)}` : ''
          return `${count(detail.counts.skus)} products, ${count(toReview)} to review${waiting}`
        }
        if (st === 'current') return 'Matches each card to its TCGplayer product'
        return 'After identify'
      case 'emit':
        if (st === 'done') return 'File written'
        if (st === 'current') return 'On Pricing'
        return 'After join'
      case 'reconcile':
        if (st === 'done') return 'Compared with what TCGplayer took'
        if (st === 'current') return 'Compare with what TCGplayer took'
        return 'After the file'
      default:
        return ''
    }
  }

  /* One failure in the list's column: the page's, or failing that the list's own poll. While it stands
     the list is not "empty" — it is unknown. */
  const failure = pageFailure ?? listDown

  /* A failure drawn with the run may say the list banner's own sentence, and the two are then one outage. Where
     it answers a press it stands at that press, and the banner goes (`runs-press-said`, RunPanel.css). Where no
     press asked, as with the open run's own read, it is the copy that hides (`runs-trouble-said`). */
  const besideList = (said: Failure, className: string, twin = 'runs-trouble-said') =>
    said.message === failure?.message ? `${className} ${twin}` : className
  const atPress = (said: Failure, className: string) => besideList(said, className, 'runs-press-said')

  /* One sentence, so one press dismisses every copy of it. */
  const dismissSaid = (message: string) => {
    setListDown((held) => (held?.message === message ? null : held))
    setRunDown((held) => (held?.message === message ? null : held))
    setTrouble((held) => (held?.failure.message === message ? null : held))
    setFetchRefusal((held) => (held?.message === message ? null : held))
  }

  const banner = (said: Failure, dismiss: () => void, className = 'runs-trouble') => (
    <div className={className}>
      <Notice tone={failureTone(said)} code={said.code}>
        {said.message}
      </Notice>
      <IconButton size="sm" icon="x" label="Dismiss" onClick={dismiss} />
    </div>
  )

  const troubleFor = (keys: readonly BusyKey[]) =>
    trouble !== null && keys.includes(trouble.key)
      ? banner(trouble.failure, () => dismissSaid(trouble.failure.message), atPress(trouble.failure, 'runs-trouble'))
      : null

  const result = (cmd: Command) => {
    if (stepOut === null || stepOut.step !== cmd) return null
    const unrecorded = recordedNothing(stepOut.preview, stepOut)
    /* One tone for the pill and its ground, so an answer that recorded nothing never reads as success. */
    const tone = stepOut.differences || unrecorded ? 'warn' : stepOut.ok ? 'ok' : 'danger'
    return (
      <div className={`run-result bn-result bn-result-${tone}${tone === 'danger' ? ' run-result-refused' : ''}`}>
        <div className="run-result-head">
          <Pill tone={tone} icon={tone === 'ok' ? 'check' : 'alert'}>
            {answerTitle(cmd, stepOut.preview, stepOut)}
          </Pill>
          <IconButton size="sm" icon="x" label="Dismiss" onClick={() => setStepOut(null)} />
        </div>
        <p className="runs-step-lede">{stepSaid(stepOut)}</p>
        <LogWell text={stepOut.console} label={`What ${TITLES[cmd]} printed`} />
      </div>
    )
  }

  /* THE AUTOMATIC MATCH'S PROBLEM IS THE RUN'S NEXT STEP (Q4): one sentence, the server's own words behind the
     disclosure, and one door. */
  const matchProblem = () => {
    const problem = problemSaid
    if (problem === null) return null
    const retry = (
      <Button size="sm" icon="refresh" busy={busy === 'match'} disabled={busy !== null} onClick={() => void retryMatch()}>
        Try again
      </Button>
    )
    if (needsSignIn(problem.code)) {
      return !matchNotice ? null : (
        <SignInNotice
          signIn={signIn}
          compact={false}
          className="run-match-problem"
          stopped="the cards were not matched"
          code={problem.code}
          detail={problem.message}
          beside={retry}
          again={retry}
        />
      )
    }
    return (
      <Notice
        tone="warn"
        className="run-match-problem"
        title={matchProblemTitle(problem.code)}
        code={problem.code}
        detail={problem.message}
        action={retry}
      >
        {problem.code === 'tcg_unreachable' ? 'Check the connection, then press Try again.' : null}
      </Notice>
    )
  }

  /* THE AUTOMATIC MATCH THAT ENDED WITH NOTHING RECORDED ON THE RUN (`autoMatch.ts`). An open read says it only over a
     stop that still stands on the store: any other failure there may be about a match that has been made since. */
  const matchLost = () => {
    if (detail === null || standingProblem(detail) !== null) return null
    const lost = detail.phase === 'join' || detail.match_problem != null ? matchFailure(detail.run) : null
    return lost === null ? null : (
      <Notice
        tone="warn"
        className="run-match-problem"
        title="The cards were not matched yet."
        code={lost.code}
        detail={lost.message}
        action={
          <Button size="sm" icon="refresh" busy={busy === 'match'} disabled={busy !== null} onClick={() => void retryMatch()}>
            Try Again
          </Button>
        }
      />
    )
  }

  const toggleStep = (cmd: Command) => setOpenStep((held) => (held === cmd ? null : cmd))
  const pricingHref = openRun === null ? '#/pricing' : `#/pricing?run=${encodeURIComponent(openRun)}`

  /* The open run's own outage, drawn with the run. */
  const runOutage = runDown === null ? null : banner(runDown, () => setRunDown(null), besideList(runDown, 'runs-trouble'))

  const loadingPanel = (
    <div className="bn-panel runs-detail-panel runs-detail-loading" aria-busy="true">
      {runOutage}
      <Loading shape="summary" rows={1} label="Reading the run" />
    </div>
  )

  return (
    <div className="runs-body" data-open={openRun !== null ? 'true' : undefined}>
      {/* ---------------------------------------------------------------- the master */}
      <aside className="runs-master bn-panel" aria-label="Every run">
        <div className="runs-master-head">
          <span className="bn-section-title">
            <Icon name="history" size={16} /> {runs.length === 0 ? 'Every run' : `${runs.length} run${runs.length === 1 ? '' : 's'}`}
          </span>
          {live === 0 ? null : (
            <span className="run-list-head">
              <Pill tone="live" className="runs-pill-live">
                <span className="bn-dot bn-dot-live" />
                {live} running
              </Pill>
            </span>
          )}
        </div>
        {runs.length === 0 ? null : <p className="run-list-key">Each bar shows how far a run has come. Hover a bar to see its steps.</p>}
        {pageFailure !== null ? (
          <div className="runs-trouble">
            <Notice tone={failureTone(pageFailure)} code={pageFailure.code}>
              {pageFailure.message}
            </Notice>
          </div>
        ) : listDown === null ? null : (
          banner(listDown, () => dismissSaid(listDown.message))
        )}
        <div className="run-list">
          {!loaded ? (
            <Loading rows={5} label="Reading the runs" />
          ) : runs.length === 0 ? (
            failure !== null ? null : (
              <EmptyState
                icon="play"
                className="run-empty"
                title="No runs yet"
                body="Identifying is the only step that spends money."
                actions={
                  <Button icon="zap" onClick={() => onIdentify()}>
                    Identify a box
                  </Button>
                }
              />
            )
          ) : (
            groups.map((group) => (
              <div className="run-list-group" key={group.key}>
                {group.caption === null ? null : (
                  <p className="run-group">
                    {group.caption}
                    <span className="run-group-count">{group.rows.length}</span>
                  </p>
                )}
                {group.rows.map(runRow)}
              </div>
            ))
          )}
        </div>
      </aside>

      {/* ---------------------------------------------------------------- the detail */}
      <section className="runs-detail">
        <span ref={detailTop} />
        {openRun === null ? (
          !loaded ? (
            /* Until the list has answered once, nothing here is known — least of all that there
               is no run to pick. */
            loadingPanel
          ) : (
            <div className="bn-panel runs-detail-empty">
              {/* No button in this column: the header carries the screen's one primary. */}
              <EmptyState
                icon={failure === null && runs.length === 0 ? 'zap' : 'play'}
                title={failure === null && runs.length === 0 ? 'Identify a box first' : 'Pick a run'}
                body={failure === null && runs.length === 0 ? 'Identifying costs money. Matching and pricing do not.' : undefined}
              />
            </div>
          )
        ) : detail === null ? (
          loadingPanel
        ) : (
          <div
            className="bn-panel runs-detail-panel"
            key={detail.run}
            data-reconciled={stage !== null && stage.step === 4 ? stage.tone : undefined}
            data-loading={loading ? 'true' : undefined}
            aria-busy={loading ? 'true' : undefined}
          >
            <header className="runs-detail-head" inert={loading}>
              <Button className="runs-back" variant="ghost" icon="arrowLeft" onClick={() => onOpenRun(null)}>
                All runs
              </Button>
              <div className="runs-detail-title">
                <span className="bn-eyebrow runs-detail-eyebrow">
                  {isFreeReaderRun(detail) || reachSaid(detail) === null ? null : <span>{reachSaid(detail)}</span>}
                  {/* The day, the clock time its row says (`runMade`, seconds too where two runs need them), then the age. */}
                  <span className="runs-detail-when">{runWhen(detail.run, detail.created_at, runMade(detail, runs).time)}</span>
                  {detail.started_by ? (
                    <span>{`started from ${STARTER[detail.started_by] ?? capitalize(detail.started_by)}`}</span>
                  ) : null}
                </span>
                {/* D196: the run's own directory name is a repository path. The run's place
                    is the human title, and the id stays on the title attribute for a
                    reader who needs it. */}
                <h2 className="runs-detail-h" title={detail.run}>
                  <RunPlaceName row={detail} />
                </h2>
                {runBoxList(detail) === null ? null : <p className="runs-detail-boxes bn-fs-sm bn-ink-2">{runBoxList(detail)}</p>}
              </div>
              <div className="runs-detail-side">
                {/* D145's repair, offered ONLY where the store can no longer join this run:
                    its drawer is gone (`detail.box_former`) and its cards are not found by
                    photograph either (`detail.followed`). The row standing in does not say
                    the second, so the press waits for the run's own answer. It is a press,
                    not a route change (D313): the sheet opens over this same header. */}
                {detail.box_former === true && detail.followed !== true ? (
                  <Button size="sm" variant="default" disabled={loading} onClick={() => setRescueOpen(true)}>
                    Rebind
                  </Button>
                ) : null}
                {stage === null ? null : <StagePill stage={stage} />}
              </div>
            </header>


            {runOutage}

            {/* Inert while the row stands in, but the notice above is not: a failed read stays live. */}
            <div className="runs-detail-body" inert={loading}>
            {loading ? null : <RetiredCards detail={detail} />}
            {!detail.joined ? null : (
              <div className="runs-figures">
                <Stat value={count(cardsRead(detail))} label="Cards in" />
                <Stat value={count(detail.counts.skus)} label="Products" />
                <Stat
                  value={
                    <a
                      className="run-figure-link"
                      href="#/review"
                      onClick={onQueue}
                      aria-label={`Answer ${count(toReview)} in the review queue`}
                    >
                      {count(toReview)}
                    </a>
                  }
                  label="To review"
                />
                <Stat
                  value={
                    <a
                      className="run-figure-link"
                      href="#/review"
                      onClick={onQueue}
                      aria-label={`See ${count(detail.counts.queued_parked)} parked in the review queue`}
                    >
                      {count(detail.counts.queued_parked)}
                    </a>
                  }
                  label="Parked"
                />
              </div>
            )}


            <div className="runs-steps">
              {/* -------------------------------------------------------------- identify */}
              <StepCard
                n={1}
                title={TITLES.identify}
                state={stepState('identify')}
                summary={summaryOf('identify')}
                cost={identifyCost(detail, stepState('identify'))}
                open={shownStep === 'identify'}
                onToggle={() => toggleStep('identify')}
              >
                <RunBecame
                  detail={detail}
                  savedHere={collectedHere.has(detail.run) && detail.collected}
                  busy={busy === 'collect'}
                  onCollect={() => void doCollect()}
                  onIdentify={onIdentify}
                />
                {troubleFor(['collect'])}
                {/* A read still open has this step as its own, so what stopped the match of its saved cards stands here. */}
                {detail.phase !== 'join' ? matchProblem() : null}
                {/* A refused Try again is said where its button stands. */}
                {detail.phase !== 'join' ? troubleFor(['match']) : null}
                {detail.phase !== 'join' ? matchLost() : null}
                <div className="runs-kv-row">
                  {detail.usage.input_tokens != null ? (
                    <span className="bn-muted">
                      {detail.usage.input_tokens.toLocaleString()} tokens in and{' '}
                      {(detail.usage.output_tokens ?? 0).toLocaleString()} out
                    </span>
                  ) : null}
                  {/* THE FIGURE SURVIVES THE PHONE HERE AND NOWHERE ELSE. `.runs-step-cost` is
                      `display: none` below a 640px container (RunPanel.css) — the head drops to
                      three grid columns in the same rule — and this row always draws. It is also
                      where the figure belongs at any width: beside the tokens it was computed
                      from, with the one sentence the pill has no room for. */}
                  {moneyLine(detail, stepState('identify'), loading, collectedHere.has(detail.run) && detail.collected)}
                  {detail.usage.cost_usd == null && detail.usage.input_tokens != null ? (
                    <span className="bn-muted">Cost not known</span>
                  ) : null}
                  {freeRun(detail) && (detail.collected || detail.joined) ? (
                    /* THE FREE READER'S RECEIPT: what it matched, and how many went to the second
                       look. A second-look card is not a failure; where it sits is said only from the run's join record.
                       Drawn once the answers are saved: before that the run says what became of it. */
                    <span className="bn-muted">
                      {matchReceipt(detail)}
                    </span>
                  ) : null}
                </div>
                {/* The step's one disclosure: the paid batch ids are machine text too (D210), and are copied from
                    here for a check in the Anthropic console. */}
                {loading ? null : detail.console.trim() === '' ? (
                  <>
                    <p className="runs-step-lede">No log for this run.</p>
                    <ServerSaid className="bn-said-alone">{batchIdsSaid(detail.batch_ids)}</ServerSaid>
                  </>
                ) : (
                  <LogWell text={detail.console} label="What Identify printed">
                    {batchIdsSaid(detail.batch_ids)}
                  </LogWell>
                )}
              </StepCard>

              {detail.nothing_to_join === true ? (
                <p className="runs-step-lede">
                  {detail.nothing_written === true
                    ? `${
                        detail.nothing_answered === true
                          ? `${noAnswerSaid(detail)} There is nothing to match.`
                          : 'No answer was written to a card. At each place, the card is gone, or Banchi could not confirm that its photograph is the one this batch sent.'
                      }${
                        /* Review reads only the present sitting while one is open. */
                        loading || detail.outside_sitting === true ? '' : ' A card still in its box can be read again from Review.'
                      }`
                    : 'Every card was an empty slot, so there was nothing to join.'}
                </p>
              ) : (
                <>
              {/* ------------------------------------------------------------------ join */}
              <StepCard
                n={2}
                title={TITLES.join}
                state={stepState('join')}
                summary={summaryOf('join')}
                cost={<Pill className="runs-cost-pill">Free</Pill>}
                open={shownStep === 'join'}
                onToggle={() => toggleStep('join')}
              >
                {/* TRUE ONCE THE ANSWERS ARE SAVED: a claim correction drops the SKU a join bound, never the SKU of
                    a copy that is out (`server/capture_server.py` `_unbind_join_match`), and a join reads only the
                    cards that have none. */}
                {!['join', 'emit', 'reconcile', 'done'].includes(detail.phase) ? null : (
                  <p className="runs-step-lede">
                    Changed a set, game, rarity or finish on Inventory? Press Join Again to match the cards that have no
                    listing. It is free. A listing you chose yourself, or one whose copy may be at TCGplayer, does not
                    change.
                  </p>
                )}
                {scopeInfo !== null && scopeSentence !== null ? (
                  <p className="run-scope-says">
                    <Icon name="external" size={14} />
                    <span>
                      Will ask TCGplayer for <strong>{scopeSentence.what}</strong>
                      {scopeSentence.why === null ? '.' : ` — ${scopeSentence.why}.`}
                      {/* WHAT IT WEIGHS, BEFORE THE PRESS (D65/D76). A widening is 137x on
                          Pokemon, which is not a figure an operator should meet by pressing. Drawn only where it
                          is the WIDE reading: a narrow measurement beside a widened scope
                          describes a different request, and showing it would reassure about
                          the wrong one. */}
                      {scopeInfo.width != null && scopeInfo.width.widened ? (
                        <>
                          {' '}
                          About <strong>{byteSize(scopeInfo.width.bytes)}</strong>
                          {scopeInfo.width.near_cap
                            ? ` — ${pct(scopeInfo.width.of_max)} of the ${byteSize(
                                scopeInfo.width.max_bytes,
                              )} this download is refused past. Hint the cards, or tick the sets, to narrow it.`
                            : '.'}
                        </>
                      ) : null}
                      {/* AND WHETHER THE PRESS OPENS A SOCKET AT ALL. The export is the game's
                          now, kept once, so a second run over one game answers off the file
                          already here — and an operator who cannot see that is an operator
                          re-fetching bytes this machine holds, which is the measured defect. */}
                      {scopeInfo.reusable != null ? (
                        <>
                          {' '}
                          Already have this one, taken {relativeDate(Date.now() - scopeInfo.reusable.age_s * 1000)} — the press reuses it
                          rather than asking again.
                        </>
                      ) : null}
                    </span>
                  </p>
                ) : null}

                {/* A SCOPE THAT COULD NOT BE DECIDED, SAID WHERE THE PRESS IS.
                    `asked === null` means the fetch has no width to ask at — the cards
                    under-specified it on a game that cannot afford a widening
                    (`export_needs_set_hint`), or the run holds two games and one has to be
                    picked. Both are sentences with an action in them, and both used to be
                    drawn only inside the Options well, which is shut. The server's own
                    message is rendered verbatim rather than re-worded here: it is the one
                    that names the counts, the width and the screen that fixes it, and a
                    second wording on this side is a second thing to keep true. */}
                {scopeInfo !== null && scopeInfo.asked === null && scopeInfo.message !== null ? scopeRefused(scopeInfo) : null}

                {scopeFailed === null ? null : (
                  <Retry
                    compact
                    title="Banchi could not read what this fetch will ask for."
                    code={scopeFailed.code}
                    detail={scopeFailed.message}
                    onRetry={() => setScopeTry((n) => n + 1)}
                  />
                )}

                {detail.phase === 'join' ? matchProblem() : null}

                {detail.phase === 'join' ? matchLost() : null}

                <div className="run-actions" ref={matchActions}>
                  <Button
                    variant="primary"
                    icon="refresh"
                    busy={busy === 'fetch'}
                    disabled={busy !== null}
                    onClick={() => void doFetchExport()}
                  >
                    Fetch from TCGplayer
                  </Button>
                  <Button
                    icon="eye"
                    busy={busy === 'preview'}
                    disabled={busy !== null}
                    onClick={() => void doStep('join', { dryRun: true, reviewBelowConfidence: reviewBelow })}
                  >
                    Preview
                  </Button>
                  <Button
                    icon="refresh"
                    busy={busy === 'join'}
                    disabled={busy !== null}
                    onClick={() => void doStep('join', { reviewBelowConfidence: reviewBelow })}
                  >
                    Join Again
                  </Button>
                  <FileButton
                    label="Join with an export…"
                    multiple
                    disabled={busy !== null}
                    busy={busy === 'exports'}
                    onFiles={(files) => void joinWithExports(files)}
                  />
                  <IconButton
                    icon="settings"
                    label="Options"
                    aria-expanded={optionsOpen}
                    onClick={() => setOptionsOpen((v) => !v)}
                  />
                </div>

                {optionsOpen ? (
                  <div className="runs-options bn-well">
                    {/* Two labelled groups, in the same register: what the join queues, and what
                        the fetch asks for. The well used to open on a lone checkbox. */}
                    <div className="runs-optgroup">
                      <p className="run-scope-head">Sent to review</p>
                      <div className="runs-option runs-option-row">
                        <Select<'none' | 'low' | 'medium'>
                          label="Send to review at or below"
                          value={reviewBelow}
                          options={REVIEW_BELOW.map((row) => ({ value: row.key, label: row.label }))}
                          onChange={setReviewBelow}
                        />
                      </div>
                      <p className="run-step-fine">
                        A card read with less confidence than this goes to review instead of straight to a listing.
                      </p>
                    </div>

                    {scopeInfo === null ? null : (
                      <div className="run-scope">
                        <p className="run-scope-head">The export this run will ask for</p>
                        {scopeInfo.games.length < 2 ? null : (
                          <div className="runs-option runs-option-row">
                            <Select
                              label="Category"
                              placeholder="Pick one"
                              value={scopeGame === '' ? null : scopeGame}
                              options={scopeInfo.games.map((row) => ({
                                value: row.game,
                                label: `${row.display} (${row.cards} card${row.cards === 1 ? '' : 's'})`,
                              }))}
                              onChange={(next) => {
                                setScopeGame(next)
                                setScopeTicked([])
                              }}
                            />
                          </div>
                        )}
                        {scopeInfo.games
                          .filter((row) => row.game === (scopeGame ?? scopeInfo.asked?.game))
                          .map((row) => (
                            <p className="run-step-fine" key={row.game}>
                              {row.hinted} of {row.cards} card{row.cards === 1 ? '' : 's'} carry a set hint
                              {row.hints.length === 0 ? '' : ` (${row.hints.join(', ')})`}. {row.display}&rsquo;s own
                              rule is{' '}
                              {row.policy === 'category'
                                ? 'the whole category — its catalogue comes down in one file.'
                                : 'the hinted sets — but only when every card carries a hint.'}
                            </p>
                          ))}
                        <Segmented<ScopeChoice>
                          className="run-scope-choices"
                          label="Which sets to ask for"
                          value={scopeChoice}
                          options={SCOPE_CHOICES.map((row) => ({ value: row.key, label: row.label }))}
                          onChange={setScopeChoice}
                        />
                        {scopeChoice !== 'sets' ? null : (
                          <div className="run-scope-sets">
                            {setsSaved ? (
                              <p className="run-step-fine">Reading the set list.</p>
                            ) : setsStopped !== null && pressStands ? (
                              <Retry
                                compact
                                title="The set list was not read."
                                code={setsStopped.code}
                                detail={setsStopped.message}
                                busy={setsRead.busy}
                                retryLabel="Try Again"
                                onRetry={setsRead.retry}
                              >
                                {SIGN_IN_THEN}
                              </Retry>
                            ) : setsStopped !== null ? (
                              <SignInNotice
                                signIn={signIn}
                                compact={false}
                                stopped="the set list was not read"
                                code={setsStopped.code}
                                detail={setsStopped.message}
                                again={
                                  <Button size="sm" icon="refresh" busy={setsRead.busy} onClick={readSetsAgain}>
                                    Try Again
                                  </Button>
                                }
                              />
                            ) : setsUnread !== null ? (
                              <Retry
                                compact
                                title="Banchi could not read the set list."
                                code={setsUnread.code}
                                detail={setsUnread.message}
                                busy={setsRead.busy}
                                retryLabel="Try Again"
                                onRetry={setsRead.retry}
                              >
                                Pick another option, or press Try Again.
                              </Retry>
                            ) : setsGame !== null && setsRead.loading ? (
                              <p className="run-step-fine">Reading the set list.</p>
                            ) : setList.length === 0 ? (
                              <p className="run-step-fine">No sets to tick for this game. Pick another option.</p>
                            ) : (
                              setList.map((row) => (
                                <label className="bn-check" key={row.id}>
                                  <input
                                    type="checkbox"
                                    checked={scopeTicked.includes(Number(row.id))}
                                    onChange={(event) =>
                                      setScopeTicked((held) =>
                                        event.target.checked
                                          ? [...held, Number(row.id)]
                                          : held.filter((id) => id !== Number(row.id)),
                                      )
                                    }
                                  />
                                  {row.name}
                                </label>
                              ))
                            )}
                          </div>
                        )}
                        {/* PICKER FEEDBACK ONLY, SINCE THE REFUSAL MOVED OUT OF THIS WELL.
                            A scope that could not be decided at all (`asked === null`) is
                            drawn up beside the Fetch button instead — this well is shut by
                            default, and a refusal nobody can see is a refusal that reads as
                            a broken button. What stays here is the kind of complaint this
                            well is the context for: a tick the portal does not know, a
                            vocabulary that would not load. */}
                        {scopeInfo.message === null || scopeInfo.asked === null ? null : scopeRefused(scopeInfo)}
                      </div>
                    )}
                  </div>
                ) : null}

                {troubleFor(detail.phase === 'join' ? ['join', 'preview', 'match', 'fetch', 'exports'] : ['join', 'preview', 'fetch', 'exports'])}

                {fetched === null ? null : (
                  /* THE RECEIPT. Reassurance, refusing nothing: what came down, how big it was,
                     and what the last one was — the two guards that used to stand here asked
                     the operator to argue with a number instead of reading it. */
                  <div className="run-receipt" role="status">
                    <span className="run-receipt-mark" aria-hidden="true">
                      <Icon name="check" size={13} strokeWidth={2.5} />
                    </span>
                    <div className="run-receipt-said">
                      <p className="run-receipt-head">
                        {/* FETCHED OR REUSED, AND THE RECEIPT MAY NOT CONFLATE THEM. Every
                            other figure here is identical either way — same file, rows, SKUs
                            and sets — so whether TCGplayer was asked is the one thing only
                            this word can carry. An operator told "fetched" about a reading
                            taken twenty minutes ago has been told the wrong thing. */}
                        <span className="run-receipt-what">
                          {fetched.reused === true ? 'Export reused' : 'Export fetched'}
                        </span>
                        <span className="run-receipt-rows">{fetched.rows.toLocaleString()} rows</span>
                        <span>{gameDisplay(fetched.asked.game)}</span>
                        <span>{scopeWords(fetched.asked)}</span>
                      </p>
                      {fetched.reused === true ? (
                        <p className="run-receipt-fine">
                          Already on this machine, taken {relativeDate(Date.now() - fetched.age_s * 1000)} — nothing was downloaded.
                          Press again with a refresh to take a new reading.
                        </p>
                      ) : null}
                      {fetched.width != null && fetched.width.near_cap ? (
                        <p className="run-receipt-fine">
                          {byteSize(fetched.width.bytes)} of the {byteSize(fetched.width.max_bytes)} this download is refused
                          past — {pct(fetched.width.of_max)}. Narrowing the scope is what buys that back.
                        </p>
                      ) : null}
                      <p className="run-receipt-was">{previousLine(fetched, gameDisplay)}</p>
                      <span className="run-receipt-tear" aria-hidden="true" />
                      {/* The counts only. WHY the scope is what it is stands two lines above this,
                          on the sentence that precedes the press — saying it twice in 200px reads
                          as a defence of the figure rather than a receipt for it. */}
                      <p className="run-receipt-fine">
                        {fetched.skus.toLocaleString()} SKUs, {fetched.sets.length} set
                        {fetched.sets.length === 1 ? '' : 's'} and {fetched.conditions.length} condition
                        {fetched.conditions.length === 1 ? '' : 's'}
                      </p>
                      {fetched.asked.unresolved_hints.length === 0 ? null : (
                        <p className="run-receipt-fine">
                          No TCGplayer set matched {fetched.asked.unresolved_hints.join(', ')} — those cards were
                          covered by the wider ask.
                        </p>
                      )}
                      {/* A file name is machine text (D210). */}
                      <ServerSaid className="bn-said-alone">
                        <p className="run-receipt-file bn-mono">{fetched.file}</p>
                      </ServerSaid>
                    </div>
                  </div>
                )}

                {fetchRefusal === null || fetchAnswered ? null : (
                  <div className={atPress(fetchRefusal, 'run-note run-result-refused')}>
                    {fetchExpired !== null ? (
                      <SignInNotice
                        signIn={signIn}
                        compact={false}
                        stopped="the export was not fetched"
                        code={fetchExpired.code}
                        detail={fetchExpired.message}
                      />
                    ) : (
                      <TcgSaid
                        tone="danger"
                        code={fetchRefusal.code}
                        message={fetchRefusal.message}
                        stopped="the export was not fetched"
                        saidAbove={unreachedAbove}
                      />
                    )}
                  </div>
                )}

                {result('join')}


              </StepCard>

              {/* ------------------------------------------------------------------ emit */}
              <StepCard
                n={3}
                title={TITLES.emit}
                state={stepState('emit')}
                summary={summaryOf('emit')}
                cost={<Pill className="runs-cost-pill">Free</Pill>}
                open={shownStep === 'emit'}
                onToggle={() => toggleStep('emit')}
              >

                <div className="run-actions">
                  <a className="bn-btn bn-btn-primary" href={pricingHref}>
                    <Icon name="tag" size={16} />
                    Price and send on Pricing
                    <Icon name="arrowRight" size={16} />
                  </a>
                </div>
                {result('emit')}
              </StepCard>

              {/* ------------------------------------------------------------- reconcile */}
              <StepCard
                n={4}
                title={TITLES.reconcile}
                state={stepState('reconcile')}
                summary={summaryOf('reconcile')}
                cost={<Pill className="runs-cost-pill">Free</Pill>}
                open={shownStep === 'reconcile'}
                onToggle={() => toggleStep('reconcile')}
              >
                <p className="runs-step-lede">For a file you uploaded by hand: compare it with what TCGplayer took.</p>
                <div className="run-actions">
                  <FileButton
                    label="Choose the file TCGplayer gave back…"
                    disabled={busy !== null}
                    busy={busy === 'staged'}
                    onFiles={(files) => void compareStaged(files)}
                  />
                </div>
                {troubleFor(['staged'])}
                {result('reconcile')}
              </StepCard>
                </>
              )}
            </div>

            {/* THE RUN'S OWN FILES, CLOSED (UX-020). They are the record, not the job: the owner
                opens them to check a run, never to do the next step. */}
            {/* A run with no files draws no disclosure: it would open to nothing. While the row stands in, the files
                are not known yet, so the line is held. */}
            {/* A row names no files, so the stand-in draws this where the panel it keeps on screen did. */}
            {shownRunFiles((loading ? answered?.files : detail.files) ?? [], 'run').length === 0 ? null : (
            <details className="runs-detail-files">
              <summary>Files</summary>
              <RunFiles run={detail.run} files={detail.files} only="run" />
            </details>
            )}
            </div>
          </div>
        )}
      </section>
      {detail === null ? null : (
        <RunRescue
          key={detail.run}
          open={rescueOpen}
          onClose={() => setRescueOpen(false)}
          run={detail.run}
          onOpenRun={(name) => {
            setRescueOpen(false)
            onOpenRun(name)
          }}
        />
      )}
    </div>
  )
}
