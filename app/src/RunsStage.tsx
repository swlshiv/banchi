import { Icon, Pill, type PillTone } from './kit'
import { absoluteDate, calendarDays, centralClockTime, centralDay, dayDate, daysAgo, monthDay, relativeDate, stampDay, toDate } from './dates'
import { matchFailure, standingProblem } from './autoMatch'
import { count } from './kit/dataRules'
import { FREE_READ, isFreeReaderRun, NO_BOX, runCards, runCardsSaid, runPlace, runPlaceLabel } from './runScope'
import { needsSignIn } from './server'
import { signInTrouble } from './SignIn'
import type { RunSummary } from './types'
import './Runs.css'

/* WHERE A RUN IS, in one vocabulary for the list, the detail and the home screen. Labels are
 * sentence case — every pill on the product is, and Home's own label rule restyles them.
 *
 * The server's `phase` says which of the four commands a run is WAITING FOR (`ready`,
 * `identifying`, `identify`, `join`, `emit`, `reconcile`, `done`). The screen draws that as
 * six stages — identify, join, review, price, emit and reconcile — because review and
 * pricing are the two things a run waits on between join and emit, and a bar that skipped
 * them would jump from a third to five sixths. */

/** How long a live run has been going, from its own `created_at`. Live only — on a finished
 *  run the same arithmetic is age, which is a different fact. Used by `BoxRuns` too. */
export function runningFor(row: { created_at?: string | null }): string {
  const mins = minutesSince(row.created_at)
  return mins < 1 ? 'Running' : `Running ${durationWords(mins)}`
}

/** Whole minutes since `iso`, and 0 where there is no time. */
export function minutesSince(iso: string | null | undefined): number {
  const at = iso == null ? NaN : Date.parse(iso)
  return Number.isNaN(at) ? 0 : Math.max(0, Math.floor((Date.now() - at) / 60000))
}

export function durationWords(mins: number): string {
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`
}

export const STAGES = ['Identify', 'Match', 'Review', 'Price', 'Send', 'Compare'] as const

/** The four commands this screen drives, in order. */
export const COMMANDS = ['identify', 'join', 'emit', 'reconcile'] as const
export type Command = (typeof COMMANDS)[number]

export type Stage = {
  readonly label: string
  readonly tone: PillTone
  /** Segments of the six-stage bar that are done. */
  readonly filled: number
  readonly live: boolean
  /** Index of the command the run is waiting for; 4 when it is done. */
  readonly step: 0 | 1 | 2 | 3 | 4
  /** The bar's whole sentence, for a run whose full bar does not mean that the stages ran. */
  readonly says?: string
  /** Wider words this run's pill can also show. The pill holds their room, so a change of label moves nothing. */
  readonly holds?: string
}

/** The counts `identify` writes on a run it leaves open: cards read and saved, cards sent with no answer
 *  yet, cards never sent, and cards whose read came back with no usable answer. All zero on any other run. */
export function openCounts(row: RunSummary): { read: number; out: number; unsent: number; failed: number } {
  return {
    read: row.counts?.cards_read ?? 0,
    out: row.counts?.cards_out ?? 0,
    unsent: row.counts?.cards_unsent ?? 0,
    failed: row.counts?.cards_failed ?? 0,
  }
}

/** How many of a run's cards were really sent to be paid for: the cards its batches hold. Where the run
 *  did not record that, the cards it was over, less the ones never sent and the ones whose send got no
 *  reply. Null where it recorded neither. */
export function cardsSent(row: RunSummary): number | null {
  if (row.batched != null) return row.batched
  if (row.photographed == null) return null
  return row.photographed - (row.unsent ?? 0) - (row.billed_waiting ?? 0) - (row.unconfirmed ?? 0)
}

/** The pill of a run whose read is not finished, in the fewest words that are true. */
function openStage(row: RunSummary): Stage {
  const { read, out, unsent, failed } = openCounts(row)
  /* OF THE CARDS THE RUN WAS SENT OVER. A card whose read failed is in none of the open counts, and it
     is still one of them. A run that recorded no send list has only the counts. */
  const label =
    read > 0
      ? `${read} of ${row.photographed ?? read + out + unsent + failed + (row.unconfirmed ?? 0)} read`
      : unsent > 0 && out === 0
        ? 'Not sent'
        : 'Not read'
  return { label, tone: 'warn', filled: 0, live: false, step: 0 }
}

export function stageOf(row: RunSummary): Stage {
  if (row.live && row.collecting_since != null) {
    return { label: 'Collecting', tone: 'live', filled: 0, live: true, step: 0 }
  }
  if (row.live || row.phase === 'identifying') {
    return { label: runningFor(row), tone: 'live', filled: 0, live: true, step: 0 }
  }
  if (row.nothing_to_join === true) {
    /* FINISHED, NOT ON THE WAY: a full bar and the done tone, because there is no join, file or compare left. */
    return row.nothing_written === true
      ? { label: 'No card written', tone: 'warn', filled: 6, live: false, step: 4, says: 'Finished with no card written' }
      : { label: 'Empty slots', tone: 'ok', filled: 6, live: false, step: 4 }
  }
  if (row.unconfirmed && (row.phase === 'ready' || row.phase === 'identify')) {
    return { label: 'Not confirmed', tone: 'warn', filled: 0, live: false, step: 0 }
  }
  switch (row.phase) {
    case 'failed':
      return { label: 'Failed', tone: 'warn', filled: 0, live: false, step: 0 }
    case 'ready': {
      const { read, unsent } = openCounts(row)
      /* A send that was refused, or stopped with no reason recorded, takes no batch, so the run reads ready
         with cards it tried to send. So does a run whose lost send was released: it is not waiting to start. */
      const tried = read > 0 || unsent > 0 || (row.released ?? 0) > 0
      return tried ? openStage(row) : { label: 'Pending', tone: 'default', filled: 0, live: false, step: 0 }
    }
    case 'identify':
      return openStage(row)
    case 'join': {
      /* THE MATCH RUNS BY ITSELF (flow interview, Q4), so "needs matching" is no longer a job
         for the owner. What the row says is the match in progress, or the problem that stopped
         it — which is then the run's next step, in two words. */
      const problem = standingProblem(row)
      if (problem === null && matchFailure(row.run) !== null) {
        return { label: 'Not matched', tone: 'warn', filled: 1, live: false, step: 1 }
      }
      if (problem !== null) {
        return { label: matchProblemLabel(problem.code), tone: 'warn', filled: 1, live: false, step: 1 }
      }
      return { label: 'Matching…', tone: 'accent', filled: 1, live: false, step: 1 }
    }
    case 'emit': {
      /* `in_review` IS WHAT WAITS NOW. A row of the list carries no such count, so it says what its last match
         did, which stays true, in the neutral tone: the cards may all be answered since. Opening the row swaps
         the words, and the pill holds the wider ones. */
      const sent = row.counts.queued_main ?? 0
      const told = `${sent} sent to Review`
      const review = row.in_review ?? sent
      const holds = sent > 0 ? told : 'Next: Pricing'
      if (review > 0) {
        const label = row.in_review === undefined ? told : `${review} to review`
        return { label, holds, tone: row.in_review === undefined ? 'default' : 'warn', filled: 2, live: false, step: 2 }
      }
      /* THE REAL NEXT STEP, NOT A GUESS ABOUT PRICES (UX-006). This row cannot see whether a
         price is owed — that is Pricing's worklist, too heavy for the polled list — so it names
         the screen the step is on, which is one screen and one press whatever the prices say.
         Two words, the same as the label it replaced: Inventory draws this pill too, and its
         word ceiling holds (D284). Home's line reads the worklist and says which. */
      return { label: 'Next: Pricing', holds, tone: 'accent', filled: 3, live: false, step: 2 }
    }
    case 'reconcile':
      return { label: 'Written', tone: 'ok', filled: 5, live: false, step: 3 }
    case 'done':
      return { label: 'Compared', tone: 'ok', filled: 6, live: false, step: 4 }
    default:
      return { label: 'Unknown', tone: 'default', filled: 0, live: false, step: 0 }
  }
}

/** A match problem in two words, for the pill. The sentence is the detail panel's. */
export function matchProblemLabel(code: string): string {
  if (needsSignIn(code)) return 'Sign in again'
  switch (code) {
    case 'export_needs_set_hint':
      return 'Needs sets'
    default:
      return 'Match stopped'
  }
}

/** A match problem as the words that follow "because", or null where only the run itself can say it. */
export function matchStopReason(code: string): string | null {
  if (needsSignIn(code)) return signInTrouble(code)
  switch (code) {
    case 'export_needs_set_hint':
      return 'some cards need a set'
    case 'tcg_unreachable':
      return 'TCGplayer did not answer'
    default:
      return null
  }
}

/** The problem as one sentence and the one thing to do about it. One that a sign-in fixes is `SignInNotice`'s. */
export function matchProblemTitle(code: string): string {
  switch (code) {
    case 'export_needs_set_hint':
      return 'Some cards need a set before they can be matched. Add the sets, then try again.'
    case 'tcg_unreachable':
      return 'TCGplayer did not answer, so the cards were not matched.'
    default:
      return 'The cards could not be matched.'
  }
}

/** The six, in the order the bar draws them — the bar's one tooltip teaches them. */
const STAGE_NAMES = STAGES.map((name) => name.toLowerCase())
export const STAGE_WORDS = `${STAGE_NAMES.slice(0, -1).join(', ')} and ${STAGE_NAMES[STAGE_NAMES.length - 1]}`

/** When something happened, in the words a person uses for it: the kit's one relative format
 *  (`dates.ts`'s `relativeDate`), or nothing where there is no date. */
export function whenLabel(iso: string | null | undefined): string {
  const at = toDate(iso)
  return at === null ? '' : relativeDate(at)
}

/** The day a person reads for a run, as `YYYY-MM-DD`: the US Central day of its own stamp. The day in its name
 *  only where no stamp reads, since a name may hold the UTC day. '' where neither does. THE one day of a run;
 *  a refused answer in Review names the same one. */
export function runDay(run: string, iso: string | null | undefined): string {
  const at = toDate(iso)
  return at === null ? (/^(\d{4}-\d{2}-\d{2})-/.exec(run)?.[1] ?? '') : centralDay(at)
}

/** A run's day (`runDay`), its clock `time` where given, then its age. Past a week the age is a date already, so
 *  no age follows. A browser in another zone can count another local day than the Central one. The age is then
 *  counted from the day said, so the two agree. */
export function runWhen(run: string, iso: string | null | undefined, time: string | null = null): string {
  const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(', ')
  const age = whenLabel(iso)
  const day = runDay(run, iso)
  if (day === '') return line(time, age)
  const noon = `${day}T12:00:00`
  const said = monthDay(noon)
  if (age === '') return line(said, time)
  if (stampDay(iso) === day) return age === absoluteDate(iso) ? line(dayDate(day), time) : line(said, time, age)
  const days = calendarDays(new Date(noon), new Date())
  if (days >= 7) return line(dayDate(day), time)
  return line(said, time, days > 0 ? daysAgo(days) : null)
}

/** The day and clock time a run was made, as its name says them, both on the US Central clock: `day` is '' and
 *  `time` null where not on record. `among` are the runs listed beside it: two that would otherwise read alike
 *  say their seconds too. A refused answer in Review says the same name (`server/capture_server.py`
 *  `_runs_to_pick`). */
export function runMade(
  row: RunSummary,
  among: readonly RunSummary[] = [],
): { readonly day: string; readonly time: string | null } {
  const day = runDay(row.run, row.created_at)
  const made = toDate(row.created_at)
  const minute = (at: Date): number => Math.floor(at.getTime() / 60000)
  const seconds =
    made !== null &&
    among.some((other) => {
      const at = toDate(other.created_at)
      if (other.run === row.run || at === null || minute(at) !== minute(made)) return false
      return runPlaceLabel(other) === runPlaceLabel(row) && runCards(other) === runCards(row)
    })
  return { day: day === '' ? '' : dayDate(day), time: made === null ? null : centralClockTime(made, seconds) }
}

/** A run's name in a sentence: its place, its cards, its day and time, and that it was a free read. THE one
 *  name of a run for a toast, a link or a draft. A sentence about the cards a pick of the run takes passes
 *  that count as `picked`, which can differ from the run's own; null says no count. */
export function runTitle(row: RunSummary, among: readonly RunSummary[] = [], picked?: number | null): string {
  const { day, time } = runMade(row, among)
  const when = time === null ? day : `${day} at ${time}`
  const free = isFreeReaderRun(row) ? FREE_READ : ''
  const cards = picked === undefined ? runCardsSaid(row) : picked === null ? '' : count(picked, 'Card')
  return [runPlaceLabel(row), cards, when, free].filter((part) => part !== '').join(', ')
}

/** A run's place, drawn: the box's name and the words after it each stay together, so a line breaks between
 *  them. A name too long for a line of its own wraps. */
export function RunPlaceName({ row }: { readonly row: RunSummary }) {
  const place = runPlace(row)
  if (place === null) return <span className="bn-ink-2">{NO_BOX}</span>
  return (
    <>
      <span className="run-place-lead">{place.lead}</span>
      {place.tail === null ? null : (
        <>
          {' '}
          <span className="run-place-tail">{place.tail}</span>
        </>
      )}
    </>
  )
}

/** The six-segment stage bar. */
export function StageBar({ stage, className }: { readonly stage: Stage; readonly className?: string }) {
  const done = stage.filled >= STAGES.length
  const says = stage.says ?? `${stage.label} (${Math.min(stage.filled, STAGES.length)} of ${STAGES.length} stages done)`
  /* A full bar in the warn tone: the run is over, and it did not do what it was for. */
  const finish = !done ? '' : stage.tone === 'warn' ? 'runs-stagebar-warn' : 'runs-stagebar-done'
  return (
    <span
      className={['runs-stagebar', finish, className ?? ''].filter(Boolean).join(' ')}
      role="img"
      aria-label={says}
      title={stage.says === undefined ? `${says}. Stages: ${STAGE_WORDS}.` : `${says}.`}
    >
      {STAGES.map((name, i) => (
        <span
          key={name}
          data-state={i < stage.filled ? 'done' : i === stage.filled ? (stage.live ? 'live' : 'current') : 'todo'}
        />
      ))}
    </span>
  )
}

/** The stage as a pill: a pulsing dot while live, a check once it is through. */
export function StagePill({ stage }: { readonly stage: Stage }) {
  return (
    <Pill tone={stage.tone} className={stage.live ? 'runs-pill-live' : ''}>
      {stage.live ? <span className="bn-dot bn-dot-live" /> : stage.tone === 'ok' ? <Icon name="check" size={12} /> : null}
      {stage.holds === undefined ? (
        stage.label
      ) : (
        <span className="runs-pill-words" data-holds={stage.holds}>
          {stage.label}
        </span>
      )}
    </Pill>
  )
}
