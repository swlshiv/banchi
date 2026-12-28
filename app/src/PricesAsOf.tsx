/**
 * "Prices as of 5:18 AM" and the one press that brings everything current.
 *
 * THE TIME IS THE CATALOG STEP'S FINISH, never the sales history's: history has its own "through"
 * date and never claims the page's time (`docs/specs/stale-listings.md`, 7b). A failed try keeps
 * the last good time and says why. THE PRESS IS A PRESS: a visit reads the state and posts
 * nothing. Only "Try Again" sends `force`, and Refresh Now once a save has answered a stop at the sign-in.
 *
 * A STATE NOT YET READ CLAIMS NOTHING: the time's line is held empty, and a read that failed says so. Only an
 * answer with no time says that no refresh has run.
 *
 * TWO LINES ARE ALWAYS DRAWN, and a thin bar has its own place, so a refresh moves nothing under
 * it (D313). `--bn-*` tokens only.
 *
 * ONE SIGN-IN NOTICE ON A SCREEN. Where the sign-in stopped the refresh and another place already draws its
 * press, this block says its line in words alone.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Icon, ServerSaid } from './kit'
import { absoluteDate, clockTime } from './dates'
import { afterWrite, useRereadOnWrite } from './afterWrite'
import { describeFailure, getPricesRefresh, gotNoAnswer, needsSignIn, startPricesRefresh } from './server'
import { savedWithWarning, SignInNotice, signInTitle, useReceiptElsewhere, useSaidElsewhere, useSavedElsewhere, useSavedSince, type SignIn } from './SignIn'
import type { PricesRefreshState, RefreshStep } from './types'
import './PricesAsOf.css'

/** How often a running refresh is asked where it is. */
const POLL_MS = 3000

const STEPS = [
  { key: 'listings', label: 'Listings' },
  { key: 'catalog', label: 'Catalog prices' },
  { key: 'history', label: 'Sales history' },
] as const

/** The second the page's prices were read: the catalog step's finish, or its last good one. */
export function asOfOf(state: PricesRefreshState | null): number | null {
  const step = state?.note?.steps?.['catalog']
  if (step === undefined) return null
  const at = step.ok ? step.at : step.last_ok_at
  return typeof at === 'number' && at > 0 ? at : null
}

/** Where "Refresh now" is, polled only while one runs. `onEnded` fires once when a run finishes.
 *  `enabled` is false where the header is not drawn (the Live tab), so nothing is read there. */
export function usePricesRefresh(onEnded: () => void, enabled: boolean) {
  const [state, setState] = useState<PricesRefreshState | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const last = useRef<string | null>(null)
  const ended = useRef(onEnded)
  ended.current = onEnded

  const read = useCallback(async () => {
    try {
      const next = await getPricesRefresh()
      /* A REFUSAL BECAUSE A REFRESH ALREADY RUNS IS MOOT ONCE THE READ SHOWS IT RUNNING. */
      if (next.state === 'running') setRefused(null)
      setState(next)
      setReadFailed(false)
    } catch {
      /* A READ AGAIN THAT FAILS KEEPS THE STATE ON HAND: it is said only where there is none. */
      setReadFailed(true)
    }
  }, [])
  useEffect(() => {
    if (enabled) void read()
  }, [enabled, read])
  /* A PRESS'S RE-READ (`afterWrite`, D73): the state is read again whatever the press came to. A Send that answered is read too: it may have run a refresh first, and moved the catalog. Where the header is not drawn, nothing is read. */
  useRereadOnWrite(async (kind) => {
    if (enabled && (kind === 'refresh' || kind === 'send' || kind === 'other')) await read()
  })

  const running = enabled && state?.state === 'running'
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(read, POLL_MS)
    return () => window.clearInterval(timer)
  }, [running, read])

  useEffect(() => {
    if (last.current === 'running' && state !== null && state.state !== 'running') ended.current()
    last.current = state?.state ?? null
  }, [state])

  const press = useCallback((force: boolean) => {
    setRefused(null)
    afterWrite(() => startPricesRefresh(force), 'refresh')
      .then(() => setState((now) => ({ note: null, done: 0, total: 0, ...now, state: 'running', step: 'listings' })))
      .catch((error) => {
        /* A 5xx may still have started the refresh: the line does not say it did not. */
        setRefused(
          gotNoAnswer(error)
            ? 'The store did not confirm the refresh. If the prices are not refreshing, press Refresh Now again.'
            : describeFailure(error).message,
        )
      })
  }, [])

  return { state, unread: state === null && readFailed, refused, press }
}

function stepIndex(state: PricesRefreshState): number {
  return Math.max(STEPS.findIndex((step) => step.key === (state.step === 'join' ? 'catalog' : state.step)), 0)
}

/** The steps so far, the live one with its count: "Listings, Catalog prices, Sales history 118 of 366". */
function stepsLine(state: PricesRefreshState): string {
  const at = stepIndex(state)
  return STEPS.slice(0, at + 1)
    .map((step, index) =>
      index === at && state.step === 'history' && state.total > 0 ? `${step.label} ${state.done} of ${state.total}` : step.label,
    )
    .join(', ')
}

function percent(state: PricesRefreshState): number {
  const within = state.step === 'history' && state.total > 0 ? state.done / state.total : 0
  return Math.round(((stepIndex(state) + within) / STEPS.length) * 100)
}

/** A failed step in the screen's own words. The server's sentence for it can name what only the machine reads. */
const STEP_FAILED: Readonly<Record<string, string>> = {
  listings: 'Your listings could not be read from TCGplayer.',
  catalog: 'The catalog prices could not be read.',
  join: 'Some cards could not be brought up to the new prices.',
  history: 'The sales history could not be read.',
}

/** Why the last press was turned away, or ''. */
const turnedAway = (state: PricesRefreshState): string => state.skipped?.message || state.note?.skipped?.message || ''

/** What the failed line says, and the server's text that waits behind "What the server said". */
function failureOf(state: PricesRefreshState): { readonly line: string; readonly said?: string } {
  const note = state.note
  /* A PRESS TURNED AWAY IS SAID FIRST: the note may still hold how an earlier run ended. */
  const skip = turnedAway(state)
  if (skip !== '') return { line: skip }
  for (const [name, step] of Object.entries(note?.steps ?? {})) {
    if (step === undefined || step.ok || !step.message) continue
    /* A step with no words of its own here (the whole refresh stopping) is already a sentence for the screen. */
    const line = STEP_FAILED[name]
    return line === undefined ? { line: step.message } : { line, said: step.message }
  }
  /* THE NOTE'S OWN MESSAGE REPEATS THE LISTINGS STEP'S, so it is drawn only where no step names the failure. */
  return { line: note?.ok === false && note.message ? note.message : 'The refresh did not finish.' }
}

/** The step of a failed refresh that a fresh TCGplayer sign-in fixes, or null. */
export function signInStep(state: PricesRefreshState | null): RefreshStep | null {
  if (state?.state !== 'failed') return null
  return Object.values(state.note?.steps ?? {}).find((step) => step !== undefined && !step.ok && needsSignIn(step.code ?? '')) ?? null
}

/** The failure the line draws from the refresh state, or null where the line says something else. */
function shownFailure(state: PricesRefreshState | null, refused: string | null) {
  return state?.state === 'failed' && refused === null ? failureOf(state) : null
}

/** The server's text of the failure this block reports, so no second line folds it again. A step stopped at the
 *  sign-in draws no fold here once a save answered it (`savedSince`), so the line below keeps its own. */
export function refreshSaid(state: PricesRefreshState | null, refused: string | null, savedSince: (refusal: object) => boolean): string | undefined {
  const step = signInStep(state)
  return step !== null && savedSince(step) ? undefined : shownFailure(state, refused)?.said
}

export function PricesAsOf({
  signIn,
  state,
  unread,
  refused,
  onPress,
  readStopped = false,
  children,
}: {
  readonly children?: ReactNode
  /** The screen's notice of a live read that the sign-in stopped is drawn. Its Try Again refreshes the prices
   *  too, so this block offers none of its own. */
  readonly readStopped?: boolean
  /** The screen's sign-in press, drawn where the sign-in stopped the refresh. */
  readonly signIn: SignIn
  readonly state: PricesRefreshState | null
  /** The state could not be read, and none is on hand. */
  readonly unread: boolean
  readonly refused: string | null
  readonly onPress: (force: boolean) => void
}) {
  const running = state?.state === 'running'
  const failed = refused !== null || state?.state === 'failed'
  /* A press turned away did not run, so an older step's sign-in is not why it did nothing. */
  const step = refused === null && state !== null && turnedAway(state) === '' ? signInStep(state) : null
  const saidElsewhere = useSaidElsewhere()
  const savedElsewhere = useSavedElsewhere()
  const since = useSavedSince()
  /* A WARNING STANDS ON ITS OWN RECEIPT ALONE. Where no other place draws the receipt of this save, this block draws
     it, beside another save's receipt too. */
  const answer = signIn.phase.kind === 'done' ? signIn.phase.answer : null
  const receiptElsewhere = useReceiptElsewhere(answer)
  const warnsHere = !saidElsewhere && !receiptElsewhere && answer !== null && savedWithWarning(answer)
  /* A step from before a save no longer says how the sign-in stands, and neither does its message. The receipt
     stays with the place that draws it: this block's own notice where no other place draws the press or a receipt. */
  const savedSince = step !== null && !warnsHere && (saidElsewhere || savedElsewhere ? since(step) : signIn.answeredElsewhere(step))
  const stopped = savedSince ? null : step
  const inWords = saidElsewhere ? stopped : null
  const readTries = readStopped && step !== null
  /* The nightly sweep of the price history can stop early beside a good refresh, and nothing else then says so. */
  const historyStopped = state?.note?.steps?.['archive']?.ok === false
  const at = asOfOf(state)
  const today = at !== null && new Date(at * 1000).toDateString() === new Date().toDateString()
  /* A SKIP NO PRESS MADE (the nightly job's) leaves the server's state at rest, so its note alone puts the sentence here. A skip because another refresh was doing the work is not drawn. */
  const skipped = !failed && !running && state?.note?.skipped?.busy !== true ? (state?.note?.skipped?.message ?? '') : ''
  const atRest = skipped !== '' ? skipped : historyStopped ? 'The price history read stopped early. What it read so far is kept.' : ''
  const warned = failed || (!running && atRest !== '')
  /* THE OLD PANEL'S FACTS (price moves, the daily read, the trends read) ARE THE CHILDREN, so this is the one block that says how fresh things are. */
  const failure = !savedSince && inWords === null ? shownFailure(state, refused) : null
  /* A RUNNING STATE WITH NO TIME may be a press's own guess (`press`), so it claims nothing either. */
  const says =
    at !== null
      ? `Prices as of ${clockTime(at * 1000)}${today ? '' : `, ${absoluteDate(at * 1000)}`}`
      : unread
        ? 'Could not read when the prices were refreshed. Press Refresh Now.'
        : state === null || running
          ? '\u00a0'
          : 'Prices have not been refreshed yet'
  const failedSays = savedSince
    ? readTries
      ? 'The prices were not refreshed.'
      : 'The prices were not refreshed. A new TCGplayer sign-in is saved, so press Refresh Now.'
    : inWords !== null
      ? signInTitle(inWords.code ?? '', 'the prices were not refreshed')
      : (refused ?? failure?.line ?? '')
  const line = failed ? failedSays : running && state !== null ? stepsLine(state) : atRest
  /* A SAVE'S RECEIPT CARRIES ITS OWN TRY AGAIN, for another act. So once a save answered this stop, or its receipt
     stands elsewhere, this block's one press is Refresh Now. It forces, as the run before it failed. */
  const afterSave = savedSince || (step !== null && savedElsewhere)
  const tries = failed && !readTries && !afterSave
  return (
    <section className="pricesasof" aria-label="Prices as of" data-state={failed ? 'failed' : running ? 'running' : 'rest'}>
      <div className="pricesasof-head">
        <p className="pricesasof-says">{says}</p>
        {tries ? (
          <Button size="sm" icon="refresh" onClick={() => onPress(true)}>
            Try Again
          </Button>
        ) : null}
        <Button size="sm" icon="refresh" variant={tries ? 'quiet' : 'default'} busy={running} onClick={() => onPress(afterSave)}>
          Refresh Now
        </Button>
      </div>
      {/* THE LINE IS DRAWN ONLY WHILE A RUN GOES, HAS FAILED OR WAS SKIPPED: a block with nothing to say
          keeps no empty band. */}
      {stopped !== null && inWords === null ? (
        <SignInNotice
          /* A step refused after a save whose receipt stands elsewhere: this draws the refusal and its press, not a second receipt. */
          signIn={savedElsewhere && !warnsHere && signIn.phase.kind === 'done' ? { ...signIn, phase: { kind: 'idle' } } : signIn}
          stopped="the prices were not refreshed"
          code={stopped.code}
          detail={stopped.message}
          yields
        />
      ) : warned || running ? (
        <div className="pricesasof-read" data-failed={warned ? 'true' : undefined} aria-live="polite">
          {warned ? <Icon name="alert" size={14} /> : null}
          <span className="pricesasof-read-text">{line}</span>
          <ServerSaid className="bn-said-alone pricesasof-said" detail={inWords?.message ?? failure?.said} />
        </div>
      ) : null}
      {running && state !== null ? (
        <div className="pricesasof-bar">
          <div className="bn-progress bn-progress-sm" role="progressbar" aria-label="Refreshing prices" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent(state)}>
            <span style={{ width: `${percent(state)}%` }} />
          </div>
        </div>
      ) : null}
      {children}
    </section>
  )
}
