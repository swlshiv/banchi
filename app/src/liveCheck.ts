/* THE LIVE CHECK AFTER A SEND, AND WHEN IT RUNS (`D273`, Q3).
 *
 * The owner's ruling: if the app is open when the 15-minute wait ends, it checks by itself
 * with no refresh; if the app is closed, it checks on the next visit to Pricing or Home. No
 * server job runs unattended. So the clock lives HERE, in the page, and nowhere else:
 *
 *  - A visit to Pricing or Home mounts `useLiveCheck`, which reads `GET /pipeline/sends`. If a
 *    receipt is due, the check runs at once (the "closed app" half).
 *  - Otherwise, if one will be due, ONE timer waits for that moment and runs the check (the
 *    "open app" half). The timer is module-level on purpose: it outlives the screen that
 *    started it, so the check still runs if the owner has moved to Orders when the wait ends.
 *
 * An automatic check that fails does not retry by itself until the next visit. A retry loop
 * against a signed-out session would open a socket to TCGplayer on every render. */

import { useEffect, useSyncExternalStore } from 'react'
import { describeFailure, failureGotNoAnswer, liveCheck, sendsStatus, type Failure } from './server'
import { refusedNow } from './SignIn'
import type { LiveCheckAnswer, SendSummary, SendsStatus } from './types'

export type LiveCheckState = {
  /** The newest status read, or null before the first one (and always in the demo, which has none).
   *  A later read that fails keeps it: what was known is still known. */
  readonly status: SendsStatus | null
  /** Why the newest read failed, or null. While set, what stands at TCGplayer is unknown. */
  readonly unread: Failure | null
  /** Which read `status` or `unread` came from, counted from 1. */
  readonly read: number
  /** How many checks have answered, and the last read asked for before the newest one did. */
  readonly checks: number
  readonly checkedAfter: number
  readonly checking: boolean
  /** A check will run with no press: one is running, or a moment is scheduled for it. */
  readonly checkDue: boolean
  /** What the last check found, for the send card's one sentence. */
  readonly last: LiveCheckAnswer | null
  readonly failure: { code: string; message: string } | null
}

let state: LiveCheckState = { status: null, unread: null, read: 0, checks: 0, checkedAfter: 0, checking: false, checkDue: false, last: null, failure: null }
/** Reads asked for so far, so a slow old answer never lands over a newer one. */
let asked = 0
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null
let autoFailed = false

/** The longest delay `setTimeout` honours; a later moment is re-read when this one fires. */
const MAX_DELAY_MS = 2_147_000_000
/** How often a running press's receipt is read again while the card waits on it. */
const SENDING_POLL_MS = 3_000

function publish(next: Partial<LiveCheckState>): void {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

const sendingIn = (status: SendsStatus): boolean =>
  (status.pressing ?? null) !== null ||
  status.sends.some((send) => send.state === 'sending') ||
  Object.values(status.markdowns ?? {}).includes('sending')

function poll(): void {
  timer = setTimeout(() => {
    timer = null
    void refresh()
  }, SENDING_POLL_MS)
}

function schedule(status: SendsStatus): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  /* A DUE CHECK THAT ALREADY FAILED WAITS FOR THE NEXT VISIT, so then none is coming. */
  publish({ checkDue: status.due ? !autoFailed : status.check_at !== null })
  if (status.due) {
    if (!autoFailed) void run(false)
    return
  }
  /* A PRESS STILL RUNNING IS READ AGAIN UNTIL IT LANDS. This is the path a dropped connection
     takes: the send's own request is gone, but its receipt says `sending`, and the card follows
     the receipt rather than offering a second press. A read of the server's own file, never a
     call to TCGplayer. */
  if (sendingIn(status)) {
    poll()
    return
  }
  if (status.check_at === null) return
  /* THE SERVER'S CLOCK, NOT THIS DEVICE'S: the gap is measured between two stamps the server
     wrote, so a phone whose clock is off by minutes still waits the right amount. */
  const wait = Date.parse(status.check_at) - Date.parse(status.now)
  if (!Number.isFinite(wait)) return
  timer = setTimeout(() => {
    timer = null
    autoFailed = false
    void refresh()
  }, Math.min(MAX_DELAY_MS, Math.max(1_000, wait + 1_000)))
}

/** Read the status and schedule what it asks for. A read that fails keeps the last status and
 *  says so (`unread`). The demo refuses this read by design: it has no status and no failure. */
export async function refresh(): Promise<void> {
  const mine = ++asked
  try {
    const status = await sendsStatus()
    if (mine < state.read) return
    publish({ status, unread: null, read: mine })
    schedule(status)
  } catch (err) {
    if (__BN_DEMO__ || mine < state.read) return
    const failed = describeFailure(err)
    if (failed.code === 'aborted') return
    publish({ unread: failed, read: mine })
    /* A RUNNING PRESS IS STILL FOLLOWED: one missed read does not leave the card on "Sending" for good. */
    if (timer === null && state.status !== null && sendingIn(state.status)) poll()
  }
}

/* ---- a send press that failed ------------------------------------------------------------- */

/** Did a failed send get no answer, so TCGplayer may have taken it? THE SERVER'S WORD FIRST: `data.not_sent` is
 *  a press that failed before TCGplayer was asked. Then BY CODE: the server answers `live_check_failed`,
 *  `banchi_missing`, an ended sign-in and every `tcg_` code with a 5xx only after it let the press go. */
export function sendGotNoAnswer(failure: Failure): boolean {
  if ((failure.data as { not_sent?: boolean } | undefined)?.not_sent === true) return false
  const { code } = failure
  if (code === 'live_check_failed' || code === 'banchi_missing' || code === 'order_session_expired' || code.startsWith('tcg_')) return false
  if (code === 'server_busy') return false // refused before any route ran
  return failureGotNoAnswer(failure)
}

/** A send that got no answer reads the status before anything is offered. Returns the mark `pressOutcome` reads from,
 *  since only a read asked after it knows of the loss. Null where the send was answered. */
export async function readIfUnanswered(failure: Failure): Promise<number | null> {
  if (!sendGotNoAnswer(failure)) return null
  const after = asked
  await refresh()
  return after
}

/** What the status says became of the send press `press`, whose answer was lost (D273): its receipt, or `nothing`
 *  where no receipt names it and it is not running, or `running`, or `unread`. Null until a read asked after `after`
 *  has answered. */
export function pressOutcome(now: LiveCheckState, press: string, after: number): SendSummary | 'nothing' | 'running' | 'unread' | null {
  if (now.read <= after) return null
  if (now.unread !== null || now.status === null) return 'unread'
  /* WHILE THE SERVER SAYS IT RUNS, NO RECEIPT OF IT IS FINAL. */
  if (now.status.pressing === press) return 'running'
  const receipt = now.status.sends.find((send) => send.press_id === press)
  if (receipt === undefined) return 'nothing'
  return receipt.state === 'sending' ? 'running' : receipt
}

/** What the status says of one mark-down's press, or null while it may still be running or
 *  unconfirmed, or where the status cannot say. */
export function markdownOutcome(status: SendsStatus | null, stamp: string): 'live' | 'not_live' | null {
  if (status?.markdowns === undefined) return null
  if (status.sends.some((send) => send.state === 'sending' || send.state === 'unknown')) return null
  const word = status.markdowns[stamp]
  if (word === 'sending' || word === 'unknown') return null
  /* NO WORD IS NO ANSWER, never "did not go live". */
  return word ?? null
}

/** Run the check. `force` is the manual press, which runs with nothing due. */
export async function run(force: boolean): Promise<LiveCheckAnswer | null> {
  if (state.checking) return null
  publish({ checking: true, failure: null })
  let answer: LiveCheckAnswer | null = null
  try {
    answer = await liveCheck(force)
    publish({ last: answer, checks: state.checks + 1, checkedAfter: asked })
  } catch (err) {
    if (!force) autoFailed = true
    const failed = describeFailure(err)
    /* A check by the timer can fail while no screen asks about it. The saves are counted from now, so one made
       before a screen asks still answers it. */
    refusedNow(failed)
    publish({ failure: failed })
  } finally {
    publish({ checking: false })
  }
  await refresh()
  return answer
}

/** The newest state, read outside React: the send card's failure path reads it right after
 *  `refresh` to learn whether a press is still running. */
export function current(): LiveCheckState {
  return state
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function snapshot(): LiveCheckState {
  return state
}

/** Follow every change without reading: for a screen that asks only after its own press. */
export function useSendState(): LiveCheckState {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** A visit: read the status once on mount (and run a due check), then follow every change. */
export function useLiveCheck(): LiveCheckState & {
  readonly checkNow: () => Promise<LiveCheckAnswer | null>
  readonly refresh: () => Promise<void>
} {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot)
  useEffect(() => {
    /* A NEW VISIT IS A NEW ATTEMPT: a check that failed on the last visit may pass now. */
    autoFailed = false
    void refresh()
  }, [])
  return { ...current, checkNow: () => run(true), refresh }
}
