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
 * TCGplayer again over it.
 *
 * A SERVER RESTART CAN CUT A MATCH OFF, and the server records no problem for that. So a restart
 * forgets what was asked, and the next look asks again. Three asks per run per sitting and no
 * more: a match that itself takes the server down must not be asked round and round.
 *
 * AN ASK THAT GOT NO ANSWER IS ASKED AGAIN, after `ASK_AGAIN_MS` and within the same three. Until then the run is
 * not "Matching": nothing runs.
 *
 * AN ASK ANSWERED `running` TOOK NOTHING: another tab or a price refresh holds that run's match.
 * It stays a match that is out, and is asked again until nothing holds it. That ask says how the
 * match ended, or takes it. */

import { describeFailure, gotNoAnswer, matchRun, onServerBoot } from './server'
import type { RunSummary } from './types'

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

const CUT_OFF = { code: 'cut_off', message: 'The match stopped before it finished.' }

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
 *  `askEach` keeps its own, so the row never reads Matching with nothing running. */
export function matchAgain(run: string) {
  failed.delete(run)
  return whileMatching(async () => {
    try {
      const answer = await matchRun(run, true)
      if (answer.reason === 'cut_off') failed.set(run, CUT_OFF)
      return answer
    } catch (err) {
      failed.set(run, describeFailure(err))
      throw err
    }
  })
}

/** The runs in `runs` that wait for their match and have not been asked this sitting, or since the server restarted. */
export function waitingForMatch(runs: readonly RunSummary[]): readonly RunSummary[] {
  return runs.filter(
    (row) =>
      row.phase === 'join' &&
      !row.live &&
      row.match_problem == null &&
      !asked.has(row.run) &&
      (asks.get(row.run) ?? 0) < MAX_ASKS,
  )
}

/** Asks each of `runs` once. Answers the ones someone else holds, and the ones whose ask got no answer. A failed
 *  ask is kept against its run (`matchFailure`), since nothing may record it on the run. */
async function askEach(
  runs: readonly RunSummary[],
): Promise<{ readonly held: readonly RunSummary[]; readonly lost: readonly RunSummary[] }> {
  const held: RunSummary[] = []
  const lost: RunSummary[] = []
  for (const row of runs) {
    failed.delete(row.run)
    try {
      const reason = (await matchRun(row.run)).reason
      if (reason === 'running') held.push(row)
      /* A restart killed the join: nothing matched and nothing was recorded. */
      if (reason === 'cut_off') {
        failed.set(row.run, CUT_OFF)
        lost.push(row)
      }
    } catch (err) {
      failed.set(row.run, describeFailure(err))
      /* A refusal is an answer, and asking it again would call TCGplayer over it. */
      if (gotNoAnswer(err)) lost.push(row)
    }
  }
  return { held, lost }
}

/** Asks `runs`, then asks again whatever got no answer, and waits out whatever someone else holds. */
async function ask(runs: readonly RunSummary[]): Promise<void> {
  const { held, lost } = await askEach(runs)
  askLater(lost)
  /* Counted before the caller's count ends, so the matches out never read none between the two. */
  if (held.length > 0) void whileMatching(() => waitOut(held))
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

async function waitOut(held: readonly RunSummary[]): Promise<void> {
  while (held.length > 0) {
    await new Promise((done) => setTimeout(done, HELD_ASK_MS))
    const next = await askEach(held)
    askLater(next.lost)
    held = next.held
  }
}

/** Match every run `waitingForMatch` names.
 *  Resolves true when at least one was asked, so the caller knows to read the list again. It does
 *  not wait for a held run: that one stays counted as out by itself. */
export async function matchWaiting(runs: readonly RunSummary[]): Promise<boolean> {
  const waiting = waitingForMatch(runs)
  if (waiting.length === 0) return false
  for (const row of waiting) {
    asked.add(row.run)
    asks.set(row.run, (asks.get(row.run) ?? 0) + 1)
  }
  await whileMatching(() => ask(waiting))
  return true
}
