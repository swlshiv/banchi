/* MATCHING RUNS BY ITSELF WHEN A READING FINISHES (flow interview, Q4).
 *
 * The owner's ruling: a finished reading is matched to TCGplayer with nobody pressing anything,
 * and a problem becomes the run's next step. No server job runs unattended (Q3's rule for the
 * live check, applied here), so the cue is a screen SEEING a run that waits for its match:
 * `#/runs` on every read of its list, and Home on a visit — the same two halves Q3 rules, for
 * a reading that finished while the app was open and one that finished while it was closed.
 *
 * ONCE PER RUN PER SITTING. `asked` is module-level so a remount, a second screen or the next
 * poll never asks twice. A run whose last match stopped carries `match_problem` and is skipped
 * here: the server records the problem, and only the door's own press ("Try again") asks
 * TCGplayer again over it. The one other ask over a problem follows a saved sign-in: a run that
 * stopped for want of one is asked once more, whether this page saved it (`askStoppedMatchesAgain`)
 * or the server names a later save (`signed_in_at`).
 *
 * A SERVER RESTART CAN CUT A MATCH OFF, and the server records no problem for that. So a restart
 * forgets what was asked, and the next look asks again. Three asks per run per sitting and no
 * more: a match that itself takes the server down must not be asked round and round.
 *
 * AN ASK THAT GOT NO ANSWER IS ASKED AGAIN, after `ASK_AGAIN_MS` and within the same three. Until then the run is
 * not "Matching": nothing runs. So is one whose join recorded nothing (`not_recorded`): the run still waits.
 *
 * AN ASK ANSWERED `running` TOOK NOTHING: another tab or a price refresh holds that run's match.
 * It stays a match that is out, and is asked again until nothing holds it. That ask says how the
 * match ended, or takes it. */

import { describeFailure, gotNoAnswer, matchRun, needsSignIn, onServerBoot } from './server'
import type { RunMatchAnswer, RunSummary } from './types'

const MAX_ASKS = 3
const asked = new Set<string>()
const asks = new Map<string, number>()
onServerBoot(() => asked.clear())

/* How often a match that someone else holds is asked again. */
const HELD_ASK_MS = 4000

/* How long after an ask that got no answer the run is asked again. */
const ASK_AGAIN_MS = 30_000

/* The runs whose last ask ended with nothing recorded on the run. */
const failed = new Map<string, { readonly code: string; readonly message: string }>()

/** What went wrong with `run`'s last ask, or null. */
export const matchFailure = (run: string) => failed.get(run) ?? null

/* The sign-ins saved this sitting, and for each stopped run: their count at its last ask, and the save that the
 * server named then (`signed_in_at`). The server names one made before a reload, or outside this page. */
let saves = 0
const askedAtSave = new Map<string, number>()
const askedOver = new Map<string, number>()

/** A sign-in was saved: the runs it stopped are asked again when a screen next reads them. */
export function askStoppedMatchesAgain(): void {
  saves += 1
}

const stoppedBeforeSave = (row: RunSummary): boolean => {
  const problem = row.match_problem
  if (problem == null || !needsSignIn(problem.code)) return false
  return (askedAtSave.get(row.run) ?? 0) < saves || (problem.signed_in_at !== undefined && askedOver.get(row.run) !== problem.signed_in_at)
}

/** The problem that still stands on a run. One that a later sign-in answers is asked again, so it is not said. */
export const standingProblem = (row: Pick<RunSummary, 'match_problem'>) =>
  row.match_problem?.signed_in_at === undefined ? (row.match_problem ?? null) : null

const CUT_OFF = { code: 'cut_off', message: 'The match stopped before it finished.' }

/** What to keep against a run whose ask matched nothing and recorded nothing on it, else null: a restart killed
 *  the join, or the join recorded nothing. */
const nothingRecorded = (answer: RunMatchAnswer) =>
  answer.reason === 'cut_off' ? CUT_OFF : answer.reason === 'not_recorded' ? (answer.problem ?? null) : null

/* THE MATCHES THIS SITTING HAS OUT, whichever screen asked, so a screen that mounts meanwhile still waits for them. */
let out = 0
const listeners = new Set<(out: number) => void>()

const moved = (by: number) => {
  out += by
  for (const listener of listeners) listener(out)
}

export const matchesOut = (): number => out

/** `listener` hears the number of matches out each time it changes. Answers the unsubscribe. */
export function onMatches(listener: (out: number) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Counts `ask` as a match that is out until it settles. */
async function whileMatching<T>(ask: () => Promise<T>): Promise<T> {
  moved(1)
  try {
    return await ask()
  } finally {
    moved(-1)
  }
}

/** A person's own press asks `run` again. One that ends with nothing recorded on the run is kept against it, as
 *  `askOne` keeps its own, so the row never reads Matching with nothing running. */
export function matchAgain(run: string) {
  failed.delete(run)
  return whileMatching(async () => {
    try {
      const answer = await matchRun(run, true)
      const unsaid = nothingRecorded(answer)
      if (unsaid !== null) failed.set(run, unsaid)
      return answer
    } catch (err) {
      failed.set(run, describeFailure(err))
      throw err
    }
  })
}

/** The runs in `runs` that wait for their match and have not been asked this sitting, or since the server restarted, and
 *  those whose stop a later sign-in answers. Such a stop can stand on a run whose read is still open: its saved cards
 *  wait for their match too. */
export function waitingForMatch(runs: readonly RunSummary[]): readonly RunSummary[] {
  return runs.filter(
    (row) =>
      !row.live &&
      (stoppedBeforeSave(row) ||
        (row.phase === 'join' && row.match_problem == null && !asked.has(row.run) && (asks.get(row.run) ?? 0) < MAX_ASKS)),
  )
}

/* How many matches are asked at once. The server runs four changes at a time (`WRITE_SLOTS`), so one stays free for
 * the person's own press, and one slow match holds no other. */
const MATCHES_AT_ONCE = 3

/** Asks one run's match once. `held`: someone else holds it. `lost`: the ask got no answer. A failed ask is kept against
 *  its run (`matchFailure`), since nothing may record it on the run. */
async function askOne(row: RunSummary): Promise<'held' | 'lost' | 'answered'> {
  failed.delete(row.run)
  try {
    /* A recorded problem stands against a plain ask, so one asked again over it says so. */
    const answer = await matchRun(row.run, row.match_problem != null)
    if (answer.reason === 'running') return 'held'
    const unsaid = nothingRecorded(answer)
    if (unsaid !== null) {
      failed.set(row.run, unsaid)
      return 'lost'
    }
  } catch (err) {
    failed.set(row.run, describeFailure(err))
    /* A refusal is an answer, and asking it again would call TCGplayer over it. */
    if (gotNoAnswer(err)) return 'lost'
  }
  return 'answered'
}

/** Asks `runs`, then asks again whatever got no answer, and waits out whatever someone else holds. `onAnswer` hears
 *  each run's answer. */
async function ask(runs: readonly RunSummary[], onAnswer?: () => void): Promise<void> {
  const queue = [...runs]
  const lost: RunSummary[] = []
  const askNext = async (): Promise<void> => {
    for (let row = queue.shift(); row !== undefined; row = queue.shift()) {
      const taken = row
      const answer = await askOne(taken)
      if (answer === 'lost') lost.push(taken)
      /* Counted before the caller's count ends, so the matches out never read none between the two. */
      if (answer === 'held') void whileMatching(() => waitOut(taken))
      onAnswer?.()
    }
  }
  await Promise.all(Array.from({ length: Math.min(MATCHES_AT_ONCE, queue.length) }, askNext))
  askLater(lost)
}

/* NOTHING IS COUNTED AS OUT WHILE THIS WAITS, so no row reads Matching with nothing running. */
function askLater(runs: readonly RunSummary[]): void {
  if (runs.length === 0) return
  setTimeout(() => {
    const due = runs.filter((row) => failed.has(row.run) && (asks.get(row.run) ?? 0) < MAX_ASKS)
    if (due.length === 0) return
    for (const row of due) asks.set(row.run, (asks.get(row.run) ?? 0) + 1)
    void whileMatching(() => ask(due))
  }, ASK_AGAIN_MS)
}

async function waitOut(held: RunSummary): Promise<void> {
  let answer: Awaited<ReturnType<typeof askOne>>
  do {
    await new Promise((done) => setTimeout(done, HELD_ASK_MS))
    answer = await askOne(held)
  } while (answer === 'held')
  if (answer === 'lost') askLater([held])
}

/** Match every run `waitingForMatch` names. `onAnswer` hears each run's first answer, so the caller reads the list
 *  again without waiting for the other runs. A held run stays counted as out by itself. */
export async function matchWaiting(runs: readonly RunSummary[], onAnswer?: () => void): Promise<void> {
  const waiting = waitingForMatch(runs)
  if (waiting.length === 0) return
  for (const row of waiting) {
    asked.add(row.run)
    askedAtSave.set(row.run, saves)
    if (row.match_problem?.signed_in_at !== undefined) askedOver.set(row.run, row.match_problem.signed_in_at)
    asks.set(row.run, (asks.get(row.run) ?? 0) + 1)
  }
  await whileMatching(() => ask(waiting, onAnswer))
}
