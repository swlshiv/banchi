/* USE CHROME'S SIGN-IN: the one press that takes the TCGplayer sign-in from Chrome on the Mac and saves it
 * (`docs/design/session-button/`, `server/session_routes.py`). One home for the press, its states and its
 * receipt: every refusal a sign-in fixes and the Add Orders sheet draw these. The sentence that such a
 * refusal opens with is written here. A line that says why itself (a take-off, the capture screen's
 * set list) draws the press beside it (`SignInPress`).
 *
 * A part of a screen holds one `useSignIn` and hands it to what draws it, so a save pressed in one place
 * is answered in every place that holds that hook. Pricing holds two, the screen's and the send card's, so a
 * screen can draw the press in more than one notice. Each press saves the same sign-in. A block that only
 * reports what a job came to draws no press where another place does (`useSaidElsewhere`), and no second receipt
 * (`useSavedElsewhere`), save one that warns and that no other place draws (`useReceiptElsewhere`).
 *
 * ONE QUESTION SAYS WHETHER A SAVE HAS SETTLED A REFUSAL (`useSavedSince`, or `answeredElsewhere` beside a
 * press). Each place that holds a refusal asks it and keeps no mark of its own. Undo takes the save back,
 * and the refusals it answered are said again. A save reads every screen again and asks a stopped match
 * once more. No sign-in value ever reaches this file. */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

import { Button, Notice, useTip } from './kit'
import { Icon } from './kit/Icon'
import { SettingsGroup, SettingsOp } from './kit/settings'
import { count } from './kit/dataRules'
import { calendarDays, toDate } from './dates'
import { clearToastAction, toast, ToastPress } from './kit/toast'
import { rereadNow } from './afterWrite'
import { askStoppedMatchesAgain } from './autoMatch'
import {
  describeFailure,
  failureGotNoAnswer,
  getSession,
  isSignInExpired,
  noAnswerToast,
  saveSession,
  SELLER_KEY_LINE,
  undoSession,
  unconfirmedWrite,
  type Failure,
} from './server'
import type { SessionProfile, SessionSaved, SessionStatus } from './types'

const ACT = 'Use Chrome’s Sign-in'
const COPIED = 'Use a Copied Header'
const MAC_ONLY = 'Works on the Mac only, where Chrome holds the sign-in.'
const KEYCHAIN = 'If the Mac asks about Chrome Safe Storage, enter the Mac’s password and choose Allow.'
const TCGPLAYER = 'https://store.tcgplayer.com/'

/** What the sign-in stopped, where the live read is what failed. */
export const LIVE_STOPPED = 'Banchi could not read what is live'

/** What is wrong with the sign-in, as the words that follow "because". A sign-in that is saved and is not a whole
 *  one is not usable, so these words are true of it too. */
export function signInTrouble(code: string): string {
  return isSignInExpired(code) ? 'the TCGplayer sign-in has expired' : 'no usable TCGplayer sign-in is saved'
}

/** What a refusal a sign-in fixes says: why, then what it stopped. */
export function signInTitle(code: string, stopped: string): string {
  const why = signInTrouble(code)
  return `${why.charAt(0).toUpperCase()}${why.slice(1)}, so ${stopped}.`
}

type Source = 'chrome' | 'clipboard'

type Phase =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'done'; answer: SessionSaved }
  /* `pressed` is the label that the pressed choice drew. */
  | { kind: 'failed'; failure: Failure; source: Source; pressed?: string }

export type SignIn = {
  phase: Phase
  /** What `GET /session` said, or null while unread. */
  status: SessionStatus | null
  /** This device cannot press: it is not the Mac. */
  off: boolean
  working: boolean
  press: (source?: Source, profile?: SessionProfile) => void
  /** Back to idle: for a refusal that is read again under the same key, such as a match's Try again. */
  reset: () => void
  /** Was a sign-in saved after `refusal`, by a press this hook did not make? Such a refusal is not said again:
   *  the place that pressed keeps its receipt. Ask on every render that holds the refusal. */
  answeredElsewhere: (refusal: object) => boolean
}

/* THE SIGN-INS SAVED THIS SITTING AND STILL IN USE, oldest first, kept outside React so a screen opened
 * afterwards knows of them. `order` numbers every save and `at` is its time on the server's clock, in seconds.
 * A shadowed save changes nothing in use, so it is not held. */
type Saved = { readonly order: number; readonly at: number }
let saved: readonly Saved[] = []
let savesMade = 0
const savedListeners = new Set<() => void>()
/* The number of saves made before each refusal was first asked about. */
const savesBefore = new WeakMap<object, number>()

const serverSeconds = (at: string | null) => (toDate(at)?.getTime() ?? 0) / 1000
const newestSaved = (): Saved | undefined => saved[saved.length - 1]

function holdSaved(next: readonly Saved[]): void {
  saved = next
  for (const listener of savedListeners) listener()
}

/** Answers the number of this save. */
function noteSaved(answer: SessionSaved): number {
  savesMade += 1
  if (!answer.shadowed) holdSaved([...saved, { order: savesMade, at: serverSeconds(answer.saved_at) }])
  return savesMade
}

/* Undo put an earlier sign-in back, saved at `inUseSince`. The save it was pressed on is out of use, and so is
 * any made after that time: a press that repeats a sign-in keeps the older undo. */
function noteUndone(order: number, inUseSince: string | null): void {
  const since = serverSeconds(inUseSince)
  holdSaved(saved.filter((one) => one.order !== order && one.at <= since))
}

function onSaved(listener: () => void): () => void {
  savedListeners.add(listener)
  return () => savedListeners.delete(listener)
}

const savedNow = () => saved

/* The server names a later save on what it dates (`signed_in_at`), also one made before a reload or outside this
 * page. A failed refresh step carries the server's time of its failure (`at`). A refusal this page got carries
 * neither, so the saves are counted from the first time it is asked about. */
function savedSince(refusal: object): boolean {
  const { at, signed_in_at: named } = refusal as { readonly at?: number; readonly signed_in_at?: number }
  if (named !== undefined) return true
  const newest = newestSaved()
  if (at !== undefined) return newest !== undefined && newest.at > at
  const before = savesBefore.get(refusal) ?? savesMade
  savesBefore.set(refusal, before)
  return newest !== undefined && newest.order > before
}

/** Count the saves from now for a refusal that no screen may ask about until later. */
export function refusedNow(refusal: object): void {
  savesBefore.set(refusal, savesMade)
}

/** The question, for a place that holds a refusal: was a sign-in saved after it? A save draws the screen again. */
export function useSavedSince(): (refusal: object) => boolean {
  useSyncExternalStore(onSaved, savedNow, savedNow)
  return savedSince
}

/** Did this page save a sign-in after `refusal`, whether or not Undo has taken it back since? A place whose re-read
 *  drops a refusal asks it, and keeps the refusal for Undo to say again. */
export function pageSavedSince(refusal: object): boolean {
  return savesMade > (savesBefore.get(refusal) ?? savesMade)
}

/* WHAT THE PLACES ON SCREEN DRAW OF THE SIGN-IN NOW: its press, in a notice or a line, or a save's receipt. A block
 * that reports what a job came to yields each to them, so it adds no second press and no second receipt. A receipt
 * holds no press, so it never takes the block's press away. The block's own notice is not counted, or it would yield
 * to itself. `receipts` holds the answer of each receipt, so a block can tell one save's receipt from another's. */
const drawn: { press: number; receipts: readonly SessionSaved[] } = { press: 0, receipts: [] }
const drawnListeners = new Set<() => void>()
const pressesNow = () => drawn.press
const receiptsNow = () => drawn.receipts

function tellDrawn(): void {
  for (const listener of drawnListeners) listener()
}

function onDrawn(listener: () => void): () => void {
  drawnListeners.add(listener)
  return () => drawnListeners.delete(listener)
}

/** Count this place while it `offers` the press. */
export function useSaysSignIn(offers: boolean): void {
  useLayoutEffect(() => {
    if (!offers) return
    drawn.press += 1
    tellDrawn()
    return () => {
      drawn.press -= 1
      tellDrawn()
    }
  }, [offers])
}

/** Count this place while it draws the receipt of `answer`. */
function useDrawsReceipt(answer: SessionSaved | null): void {
  useLayoutEffect(() => {
    if (answer === null) return
    drawn.receipts = [...drawn.receipts, answer]
    tellDrawn()
    return () => {
      const at = drawn.receipts.indexOf(answer)
      drawn.receipts = drawn.receipts.filter((_, index) => index !== at)
      tellDrawn()
    }
  }, [answer])
}

/** Does another place on screen draw the sign-in press? */
export function useSaidElsewhere(): boolean {
  return useSyncExternalStore(onDrawn, pressesNow, pressesNow) > 0
}

/** Does another place on screen draw a save's receipt? */
export function useSavedElsewhere(): boolean {
  return useSyncExternalStore(onDrawn, receiptsNow, receiptsNow).length > 0
}

/** Does another place on screen draw the receipt of this very save? */
export function useReceiptElsewhere(answer: SessionSaved | null): boolean {
  const receipts = useSyncExternalStore(onDrawn, receiptsNow, receiptsNow)
  return answer !== null && receipts.includes(answer)
}

/** Does the receipt of this save warn: the sign-in in use did not change, or TCGplayer did not confirm the new one? */
export const savedWithWarning = (answer: SessionSaved): boolean => answer.shadowed || answer.state !== 'saved'

/* The standing receipt's toast. The server keeps one undo, so an older receipt loses its press. */
let receipt: number | null = null

function savedToast(answer: SessionSaved, undo: () => void): void {
  if (receipt !== null) clearToastAction(receipt)
  receipt = toast({
    kind: 'receipt',
    icon: 'check',
    title: 'Saved the TCGplayer sign-in',
    body: answer.profile === null ? 'Taken from the copied header.' : `Taken from the Chrome profile ${answer.profile}.`,
    action: { label: 'Undo', onPress: undo },
  })
}

/** `failure` is the screen's own refusal: a new one puts the press back to idle. `wanted` says a place
 *  that draws this is on screen, so the status is read then and not on every page load. */
export function useSignIn(failure: unknown, wanted: boolean): SignIn {
  const [status, setStatus] = useState<SessionStatus | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [seen, setSeen] = useState(failure)
  const busy = useRef(false)

  if (seen !== failure) {
    setSeen(failure)
    if (failure !== null && phase.kind !== 'working') setPhase({ kind: 'idle' })
  }

  useEffect(() => {
    if (!wanted) return
    let live = true
    getSession()
      .then((read) => {
        if (live) setStatus(read)
      })
      /* Unread is not "not the Mac": the press stays, and the server refuses it if it must. */
      .catch(() => {})
    return () => {
      live = false
    }
  }, [wanted])

  const undo = useCallback(async (order: number) => {
    try {
      const answer = await undoSession()
      noteUndone(order, answer.saved_at)
      setStatus({ on_mac: true, saved_at: answer.saved_at, saved_days_ago: answer.saved_days_ago })
      setPhase({ kind: 'idle' })
      toast({ kind: 'ok', icon: 'undo', title: 'Put the earlier sign-in back' })
    } catch (err) {
      toast(noAnswerToast(err, () => unconfirmedWrite('undo', `If the next read is refused, press ${ACT} again.`)))
    } finally {
      /* What the screens hold may still name the save that is taken back. */
      rereadNow()
    }
  }, [])

  const press = useCallback(
    (source: Source = 'chrome', profile?: SessionProfile) => {
      if (busy.current) return
      busy.current = true
      setPhase({ kind: 'working' })
      void (async () => {
        try {
          const answer = await saveSession(source, profile?.folder)
          /* WHAT THE MISSING SIGN-IN STOPPED IS TRIED AGAIN ONCE ONE IS SAVED: a stopped match is asked once more,
             Home stops naming the old check, and the screens read again. A shadowed save changes nothing in use, so
             the old check still stands. */
          askStoppedMatchesAgain()
          const order = noteSaved(answer)
          setStatus({ on_mac: true, saved_at: answer.saved_at, saved_days_ago: answer.saved_days_ago })
          setPhase({ kind: 'done', answer })
          savedToast(answer, () => void undo(order))
        } catch (err) {
          setPhase({ kind: 'failed', failure: describeFailure(err), source, pressed: profile?.label })
        } finally {
          busy.current = false
          /* A save that got no answer may still have committed, so every outcome reads again. */
          rereadNow()
        }
      })()
    },
    [undo],
  )

  const reset = useCallback(() => {
    setPhase((was) => (was.kind === 'working' ? was : { kind: 'idle' }))
  }, [])

  const since = useSavedSince()
  const answeredElsewhere = (refusal: object) => since(refusal) && phase.kind !== 'done'

  const off = status?.on_mac === false || (phase.kind === 'failed' && phase.failure.code === 'not_the_mac')
  return { phase, status, off, working: phase.kind === 'working', press, reset, answeredElsewhere }
}

/** The press alone, for a line that already says why. What it answers is drawn by a `SignInNotice` with nothing stopped.
 *  `inToast` draws it as a toast's press, which has no room to say why this device cannot: it draws none there. */
export function SignInPress({ signIn, inToast = false }: { readonly signIn: SignIn; readonly inToast?: boolean }) {
  const why = useId()
  const tip = useTip(MAC_ONLY)
  if (inToast) {
    return signIn.off ? null : (
      <ToastPress busy={signIn.working} onPress={() => signIn.press('chrome')}>
        {ACT}
      </ToastPress>
    )
  }
  if (signIn.off) {
    return (
      <>
        <Button size="sm" icon="key" aria-disabled="true" aria-describedby={why} {...tip.on}>
          {ACT}
        </Button>
        <span className="bn-sr" id={why}>
          {MAC_ONLY}
        </span>
        {tip.tip}
      </>
    )
  }
  return (
    <Button size="sm" icon="key" busy={signIn.working} disabled={signIn.working} aria-busy={signIn.working ? 'true' : undefined} onClick={() => signIn.press('chrome')}>
      {ACT}
    </Button>
  )
}

function CopiedPress({ signIn }: { readonly signIn: SignIn }) {
  return (
    <Button size="sm" variant="quiet" icon="paste" onClick={() => signIn.press('clipboard')}>
      {COPIED}
    </Button>
  )
}

function OpenTcgplayer() {
  return (
    <a className="bn-btn bn-btn-sm" href={TCGPLAYER} target="_blank" rel="noreferrer">
      <Icon name="external" size={14} />
      Open TCGplayer
    </a>
  )
}

type Refused = { title: string; body?: string; presses: 'key' | 'signed-out' | 'copied' | 'profiles' | 'none' }

/* The profiles a refusal offers as a choice. */
function offered(failure: Failure): SessionProfile[] {
  return (failure.data as { profiles?: SessionProfile[] } | undefined)?.profiles ?? []
}

/* What to fix where the order service refused or lacked the seller key, or null for another code.
 * `refused` names the request it refused. */
function sellerKeySays(code: string | undefined, refused: 'check' | 'fetch'): string | null {
  switch (code) {
    case 'order_seller_key_missing':
      return SELLER_KEY_LINE
    case 'order_seller_key_rejected':
      return `The order service refused the ${refused}, usually because of the seller key. Check the seller key in the Mac’s settings file.`
    default:
      return null
  }
}

/** Why an orders fetch stopped where another press cannot fix it, and what to fix. Null where a
 *  second press may pass. A refusal that a sign-in fixes is `SignInNotice`'s. */
export function fetchStoppedSays(code: string): string | null {
  return sellerKeySays(code, 'fetch')
}

/* A confirmed save says where it came from. An unconfirmed one says what to fix: the seller key, where
 * that is what the order service refused or lacked, since a new sign-in does not fix it. */
function savedSays(answer: SessionSaved, from: string): string {
  if (answer.state === 'saved') return from
  const key = answer.checks.find((check) => check.code.startsWith('order_seller_key_'))?.code
  return sellerKeySays(key, 'check') ?? 'If the next read is refused, sign in to TCGplayer in Chrome again.'
}

/* The redrawn choice no longer holds the pressed profile, so the title names it. */
function signedOut(pressed: string | undefined): string {
  const who = pressed === undefined ? 'That Chrome profile' : `The Chrome profile ${pressed}`
  return `${who} is signed out of TCGplayer. Nothing was saved.`
}
/* The ways to the store's sign-in where no offered profile may be the store's. It ends a sentence. */
const ELSEWHERE = `sign in to TCGplayer in Chrome as the store, then press ${ACT}. If the store is already signed in there, copy its header and press ${COPIED}.`

/* What each refusal of a save says, in the app's words. The server's sentence stays behind the disclosure. */
function refused(failure: Failure, source: Source, pressed: string | undefined): Refused {
  const state = (failure.data as { state?: string } | undefined)?.state
  if (failureGotNoAnswer(failure)) {
    const said = unconfirmedWrite('sign-in save', 'Press it again.')
    return { title: said.title, body: said.body, presses: 'key' }
  }
  switch (state) {
    case 'refused':
      return {
        title: source === 'clipboard' ? 'The copied sign-in has expired too. Nothing was saved.' : 'Chrome’s TCGplayer sign-in has expired too. Nothing was saved.',
        body: 'Sign in to TCGplayer in Chrome on the Mac, then press this again.',
        presses: 'signed-out',
      }
    case 'no_login':
      return { title: 'Chrome holds no TCGplayer sign-in. Nothing was saved.', body: 'Sign in to TCGplayer in Chrome on the Mac, then press this again.', presses: 'signed-out' }
    case 'profiles': {
      /* The store's profile may not be offered: signed out, or its cookie file unread. */
      const one = offered(failure).length === 1
      const many = `Press a profile only if it is the store’s. If none is, ${ELSEWHERE}`
      /* The pressed profile signed out after the choice was drawn. */
      if (failure.code === 'no_chrome_login') {
        return {
          title: signedOut(pressed),
          body: one ? `Press the other profile only if it is the store’s. If it is not, ${ELSEWHERE}` : many,
          presses: 'profiles',
        }
      }
      return one
        ? {
            title: 'Is this Chrome profile the store’s? Nothing was saved.',
            body: `Press the profile only if it is. If it is not, ${ELSEWHERE}`,
            presses: 'profiles',
          }
        : {
            title: 'More than one Chrome profile is signed in to TCGplayer. Which one is the store?',
            body: many,
            presses: 'profiles',
          }
    }
    case 'keychain_refused':
      return { title: 'The Mac did not let Banchi read Chrome’s key. Nothing was saved.', body: 'Press this again, and choose Allow when the Mac asks.', presses: 'key' }
    case 'clipboard_refused':
      return {
        title: 'The Mac’s clipboard holds no TCGplayer sign-in. Nothing was saved.',
        body: `Copy the header from your browser on the Mac, then press ${COPIED}.`,
        presses: 'copied',
      }
    case 'busy':
      return { title: 'The sign-in is already being read. Wait for that press to finish.', presses: 'none' }
  }
  /* The pressed profile is signed out and none is offered, yet not `no_login`: another went unread. */
  if (failure.code === 'no_chrome_login') {
    return {
      title: signedOut(pressed),
      body: `Another Chrome profile could not be read, and it may hold the store’s sign-in. To get it, ${ELSEWHERE}`,
      presses: 'copied',
    }
  }
  if (failure.code === 'chrome_unreadable' || failure.code === 'chrome_db_unreadable' || failure.code === 'no_chrome') {
    return {
      title: 'Banchi could not read Chrome’s folder on the Mac. Nothing was saved.',
      body: 'Check that Chrome is installed for this Mac user and signed in to TCGplayer, then press this again.',
      presses: 'copied',
    }
  }
  return { title: 'Banchi could not use Chrome’s sign-in. Nothing was saved.', presses: 'copied' }
}

/** Why a press saved nothing, in one sentence, for a place with no room for the notice. Null where none failed. */
export function pressRefusedSays(phase: Phase): string | null {
  return phase.kind === 'failed' ? refused(phase.failure, phase.source, phase.pressed).title : null
}

/**
 * One refusal that a sign-in fixes and every state of the press that answers it. `stopped` is what the refusal
 * stopped, and the title is made from it and `code`. `sheet` is the Add Orders sheet, where the row is the
 * press: nothing draws until a press answers, `stopped` says a fetch there was refused, or this is not the Mac.
 */
export function SignInNotice({
  signIn,
  stopped,
  code,
  detail,
  again,
  beside,
  sheet = false,
  compact = true,
  className,
  yields = false,
}: {
  readonly signIn: SignIn
  /** What the missing sign-in stopped, as the end of a sentence, or undefined where nothing was refused yet. */
  readonly stopped?: string
  readonly code?: string
  readonly detail?: string
  /** The press the refusal stopped, under its own name, offered once a save lands. */
  readonly again?: ReactNode
  /** A press that stays beside this one before a save: a send's or a match's Try again. */
  readonly beside?: ReactNode
  readonly sheet?: boolean
  readonly compact?: boolean
  readonly className?: string
  /** The block that yields to every other place (`useSaidElsewhere`, `useSavedElsewhere`), so it is not counted as one. */
  readonly yields?: boolean
}) {
  const { phase, off } = signIn
  const title = stopped === undefined || code === undefined ? undefined : signInTitle(code, stopped)
  /* Does what is drawn below hold the sign-in press? A receipt holds none, and nor does a wait on another read. */
  const offers =
    phase.kind !== 'done' &&
    (off || phase.kind === 'working' || (phase.kind === 'failed' ? refused(phase.failure, phase.source, phase.pressed).presses !== 'none' : title !== undefined))
  useSaysSignIn(!sheet && !yields && offers)
  useDrawsReceipt(!sheet && !yields && phase.kind === 'done' ? phase.answer : null)
  /* A sheet is narrow: the compact grid would squeeze the sentence to a word a line. */
  const shared = { compact: compact && !sheet, className }
  /* With a second press beside this one, a phone gives the two a row of their own (`.bn-notice-pair`). */
  const paired = [className, beside === undefined || sheet ? undefined : 'bn-notice-pair'].filter(Boolean).join(' ')

  if (phase.kind === 'done') {
    const { answer } = phase
    const from = answer.profile === null ? 'Taken from the copied header.' : `Taken from the Chrome profile ${answer.profile}.`
    const confirmed = answer.state === 'saved'
    return (
      <Notice
        {...shared}
        tone={answer.shadowed ? 'warn' : confirmed ? 'ok' : 'info'}
        title={confirmed ? 'Saved. TCGplayer accepted the new sign-in.' : 'Saved, but TCGplayer did not confirm it.'}
        action={again}
      >
        {answer.shadowed ? 'The Mac also has a sign-in set outside the app, and that one is still used.' : savedSays(answer, from)}
      </Notice>
    )
  }

  if (off) {
    /* In the sheet nothing may have been refused yet: the notice is then about the row's press alone. */
    const idle = sheet && title === undefined
    return (
      <Notice
        {...shared}
        className={paired}
        tone={idle ? 'info' : 'warn'}
        title={idle ? 'This works on the Mac only.' : title}
        code={idle ? undefined : code}
        detail={idle ? undefined : detail}
        action={
          sheet ? undefined : (
            <>
              <SignInPress signIn={signIn} />
              {beside}
            </>
          )
        }
      >
        Open Banchi on the Mac and press {ACT} there. The Mac may ask to allow it.
      </Notice>
    )
  }

  if (phase.kind === 'working') {
    if (sheet) return <Notice {...shared} tone="info" title={KEYCHAIN} />
    return (
      <Notice {...shared} tone="warn" title={title} code={code} detail={detail} action={<SignInPress signIn={signIn} />}>
        Reading Chrome on the Mac. {KEYCHAIN}
      </Notice>
    )
  }

  if (phase.kind === 'failed') {
    const said = refused(phase.failure, phase.source, phase.pressed)
    const key = sheet ? null : <SignInPress signIn={signIn} />
    const presses =
      said.presses === 'profiles' ? (
        <>
          <span className="bn-row-wrap" role="group" aria-label="Chrome profile">
            {offered(phase.failure).map((profile) => (
              <Button key={profile.folder} size="sm" onClick={() => signIn.press('chrome', profile)}>
                {profile.label}
              </Button>
            ))}
          </span>
          {/* No offered profile may be the store's: keep the ways to the store's sign-in. */}
          {key}
          <CopiedPress signIn={signIn} />
        </>
      ) : said.presses === 'signed-out' ? (
        <>
          <OpenTcgplayer />
          {key}
        </>
      ) : said.presses === 'copied' ? (
        <>
          {key}
          <CopiedPress signIn={signIn} />
        </>
      ) : said.presses === 'key' ? (
        key
      ) : null
    return (
      <Notice
        {...shared}
        tone={said.presses === 'profiles' ? 'info' : 'warn'}
        title={said.title}
        code={phase.failure.code}
        detail={phase.failure.message}
        action={presses === null ? undefined : presses}
        /* Two presses or more beside the sentence squeeze it, so they take a row of their own. */
        actionUnder={said.presses !== 'key' && said.presses !== 'none'}
      >
        {said.body}
      </Notice>
    )
  }

  if (title === undefined) return null
  return (
    <Notice
      {...shared}
      className={paired}
      tone="warn"
      title={title}
      code={code}
      detail={detail}
      action={
        sheet ? undefined : (
          <>
            <SignInPress signIn={signIn} />
            {beside}
          </>
        )
      }
    >
      {sheet ? `Press ${ACT} above.` : 'Banchi can take a fresh sign-in from Chrome on the Mac.'}
    </Notice>
  )
}

/** The row in the Add Orders sheet: the press before anything expires, and how old the sign-in is. */
export function SignInRow({ signIn }: { readonly signIn: SignIn }) {
  /* Calendar days from the save itself: the wire's `saved_days_ago` counts whole blocks of 24 hours. */
  const savedAt = toDate(signIn.status?.saved_at)
  const days = savedAt === null ? null : Math.max(0, calendarDays(savedAt, new Date()))
  const detail = signIn.off
    ? 'On the Mac only'
    : signIn.phase.kind === 'done'
      ? 'Saved just now'
      : days === null
        ? undefined
        : days === 0
          ? 'Saved today'
          : `Saved ${count(days, 'day')} ago`
  return (
    <SettingsGroup title="TCGplayer Sign-in">
      <SettingsOp
        icon="key"
        label={ACT}
        detail={detail}
        busy={signIn.working}
        running={signIn.working}
        runningLabel="reading Chrome…"
        chevron={false}
        disabled={signIn.off}
        why={signIn.off ? MAC_ONLY : undefined}
        onClick={() => signIn.press('chrome')}
      />
    </SettingsGroup>
  )
}
