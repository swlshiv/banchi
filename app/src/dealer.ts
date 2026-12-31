/* THE DISPENSER (D316, docs/specs/dispenser.md). The one home of the Web Bluetooth
 * link to the tcg-dealer dispenser, its command allow list and the paced deal loop. No other file
 * talks to the dispenser. `createDealer` is plain TypeScript with no React; `useDealer` is the
 * screen's hook over it. Nothing here is stored, and dealing never resumes on its own (D19). */
import { count } from './kit/dataRules'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { MotionEvent } from './motion'

/* ---- the little of Web Bluetooth this file uses, typed locally (no @types package) ---- */
type Listener = (event: { target?: { value?: DataView } }) => void
interface BtCharacteristic {
  writeValue(data: BufferSource): Promise<void>
  startNotifications(): Promise<unknown>
  addEventListener(name: string, fn: Listener): void
  removeEventListener(name: string, fn: Listener): void
}
interface BtService {
  getCharacteristic(uuid: string): Promise<BtCharacteristic>
}
interface BtServer {
  connect(): Promise<BtServer>
  getPrimaryService(uuid: string): Promise<BtService>
}
interface BtDevice {
  gatt?: BtServer
  addEventListener(name: string, fn: () => void): void
  removeEventListener(name: string, fn: () => void): void
}
interface BtApi {
  requestDevice(options: unknown): Promise<BtDevice>
}
function bluetooth(): BtApi | undefined {
  return (navigator as unknown as { bluetooth?: BtApi }).bluetooth
}

export const DEVICE_NAME = 'ESP_OTA_GATTS'
const SERVICE = '7e8a1e10-1234-4bcd-8aef-1234567890ab'
const COMMAND = '7e8a1e11-1234-4bcd-8aef-1234567890ab'
const REPLY = '7e8a1e12-1234-4bcd-8aef-1234567890ab'
/** The only payloads this product ever writes. Never `MOTOR:START:<n>`, `WIFI:`, `OTA:` or `0x01`. */
const ALLOWED = ['MOTOR:START', 'MOTOR:STOP'] as const
type Command = (typeof ALLOWED)[number]
/** Pause after COMPLETE before the next START (about 0.6 s a card, the pace motion was tuned on). */
/** The newest tiles the Recent rail draws while the dispenser deals: three rows of its five columns. */
export const DEALING_RAIL_TILES = 15

/** The pause before the next START, once the push is answered and any card it brought is photographed. */
export const DEAL_GAP_MS = 50
/** Once the camera has seen a card arrive, how long its photo may take before the dealer stops. */
export const SAVE_WAIT_MS = 3_000
/** After COMPLETE, how long the camera may take to see a card before the push counts as empty. A traced photo
 *  followed its COMPLETE by at most 591 ms. */
export const LANDING_WAIT_MS = 1_500
/** Pushes in a row that brought no card before the hopper counts as empty. A traced false empty needed up to 5
 *  more pushes. */
export const EMPTY_PUSHES = 6
/* The last `PAUSED_TRIES` of those wait `RETRY_PAUSE_MS`; the earlier ones go after `DEAL_GAP_MS`. WEAK EVIDENCE:
 * every traced retry that brought a card was by hand, 0.9 s or more after the push before it, and no faster one is
 * measured. Measure both waits in the next trace. */
const RETRY_PAUSE_MS = 1_000
const PAUSED_TRIES = 2
const SILENCE_MS = 5_000
/** After Stop, how long a START still in the air may take to answer before its card is written off. */
const SETTLE_MS = 1_000

export const SAID_LOST = 'Lost the dispenser. Check it is on, then connect again.'
const SAID_SILENT = 'No answer. Check it is on and nothing else is using it.'
const SAID_FAULT = 'The dispenser reported a fault. Check it, then start again.'
export const SAID_OFF = 'Bluetooth is off. Turn it on, then connect again.'
const SAID_FAILED = 'Could not connect. Check it is on, then try again.'
export const SAID_NO_PHOTO = 'Stopped: no photo came after the last card. Check the tray.'
export const SAID_NOT_SAVED = 'Stopped: a photo was not saved.'
export const SAID_DROPPED = 'Stopped: a card was not photographed.'

export type DealerState = 'idle' | 'connecting' | 'connected' | 'dealing' | 'stopped' | 'error'
export interface DealerSnapshot {
  readonly state: DealerState
  readonly cards: number
  readonly said: string
  readonly waiting: boolean // a Start waits for the card of the run before it
}


/** The dispenser's own log: every act and message on the link, from the first Connect of the page. It is
 *  held in memory only and leaves the tab inside **Save trace** (`MotionTrace.toJSON`). `t` is
 *  `performance.now()`, the frame clock; `at` is the wall clock. */
export interface DealerEntry {
  readonly t: number
  readonly at: number
  readonly event:
    | 'connect' | 'chooser-canceled' | 'connect-failed' | 'connected' | 'link-lost' | 'sent' | 'send-failed' | 'reply' | 'stop'
    | 'empty-push' | 'push-again' // a COMPLETE that brought no card; a push the dealer makes by itself after one that moved none
    | 'camera' // what the camera saw of one push: `detail` is a `CameraSaid`
  readonly detail?: string
  readonly moved?: number // `camera`: the largest frame-to-frame change (`d`) seen for the push
}
/* A `camera` entry is filled in as the push's frames come. */
type Written = { -readonly [K in keyof DealerEntry]: DealerEntry[K] }
/** What the camera made of a push: a card that landed or was photographed, else its last settle (`fired`: the
 *  trigger asked for a photo, which alone is no card; `shake`: the last photo's picture still; `baseline`: the armed
 *  stand), else movement that never settled, else none. */
export type CameraSaid = 'landed' | 'fired' | 'shake' | 'baseline' | 'unsettled' | 'no movement'
const SETTLED_AS: Partial<Record<MotionEvent, CameraSaid>> = {
  fire: 'fired',
  'fire:rescued': 'fired',
  'suppressed:shake': 'shake',
  'suppressed:unchanged': 'shake',
  'suppressed:no-card': 'baseline',
  'suppressed:uniform': 'baseline',
}
export interface DealerLog {
  readonly entries: readonly DealerEntry[]
  readonly dropped: number
}
/** Why dealing stopped, as the log names it. The said line is copy and may change; these may not. */
export type StopReason =
  | 'owner' | 'end' | 'fault' | 'silence' | 'lost' | 'no-photo' | 'not-saved' | 'dropped'
  | 'halted' | 'not-ready' | 'motion-off' | 'hidden' | 'unmount'
/** About three entries a card, so about 6,000 cards. Past it the oldest entry goes and is counted. */
export const DEALER_LOG_MAX = 20_000

export function createDealerLog() {
  const entries: DealerEntry[] = []
  let dropped = 0
  return {
    record(event: DealerEntry['event'], detail?: string): Written {
      if (entries.length >= DEALER_LOG_MAX) {
        entries.shift()
        dropped += 1
      }
      const entry: Written = { t: performance.now(), at: Date.now(), event, ...(detail === undefined ? {} : { detail }) }
      entries.push(entry)
      return entry
    },
    read: (): DealerLog => ({ entries, dropped }),
  }
}
// One for the page load: leaving Capture unmounts its dealer, and the log must outlive it.
const pageLog = createDealerLog()

// The chosen device lives in module memory, so a second Connect in the same page load skips the chooser.
let remembered: BtDevice | null = null

/** ONE PUSH, AND WHAT IT HAS BROUGHT. The one home of the rules in docs/specs/dispenser.md, "Every order of one
 *  push": the dealer's next START and the screen's ask before a grab both read it. */
interface Push {
  /* The last word, null while the push is unanswered. `end` is MOTOR:END with no card, `empty` a COMPLETE that was
   * read as one. */
  answer: 'complete' | 'end' | 'empty' | null
  seen: boolean // the camera saw a card arrive
  maybe: boolean // the camera saw movement it could not prove was no card: after a COMPLETE, nothing is pushed on it
  taken: boolean // and it was photographed
  counted: boolean
  armed: 'card' | 'photo' | 'start' | null // what the running timer is for
  camera: Written | null // its log entry, from the first frame the camera judged
}
const newPush = (): Push =>
  ({ answer: null, seen: false, maybe: false, taken: false, counted: false, armed: null, camera: null })

/** A timing event the dealer reports: the owner's trace carries it (`MotionTrace.mark`). */
export type DealerMark = 'photo-taken' | 'save-answered' | 'start-sent' | 'complete' | 'photo-refused'

export function createDealer({
  onMark,
  log = createDealerLog(),
}: {
  onMark?: (name: DealerMark, card: number) => void
  log?: ReturnType<typeof createDealerLog>
} = {}) {
  let state: DealerState = 'idle'
  let cards = 0
  let note: string | null = null // a said line that outlives later replies, until the next Start
  let ended = false // the hopper ran out
  let snap: DealerSnapshot = { state, cards, said: 'Not connected', waiting: false }
  const subs = new Set<() => void>()
  const { record } = log
  let command: BtCharacteristic | null = null
  let teardown: (() => void) | null = null
  let queue: Promise<void> = Promise.resolve()
  let pending = false // a Start is waiting for the old card
  let awaiting = false // a START went out and its reply has not come
  let silence: ReturnType<typeof setTimeout> | undefined
  let gap: ReturnType<typeof setTimeout> | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  let wait: ReturnType<typeof setTimeout> | undefined // for the camera: a card, or its photo
  let push = newPush()
  let empties = 0 // pushes in a row that brought no card
  let sent = 0 // STARTs sent this run: the push number
  let out = new Set<{ card: number }>() // saves not yet answered
  let owed: Push | null = null // Stop came before this push's photo: it is still owed, and a new run waits for it
  let owedTimer: ReturnType<typeof setTimeout> | undefined

  const derive = (): string => {
    if (note !== null) return note
    switch (state) {
      case 'idle': return 'Not connected'
      case 'connecting': return 'Connecting'
      case 'connected': return 'Connected'
      case 'dealing': return `Dealing, ${count(cards, 'card')}`
      case 'stopped': {
        if (!ended) return `Stopped after ${count(cards, 'card')}`
        // A card that lay there when motion was armed hides every push, so a run of none says what to do about it.
        // Motion is paused first: a card taken off while motion is armed is photographed as the empty stand.
        const remedy = cards === 0 ? '. Card on the stand? Pause motion, take it off, resume, then start.' : ''
        return `Out of cards after ${cards}${remedy}`
      }
      default: return SAID_FAULT
    }
  }
  const publish = () => {
    const said = derive()
    if (snap.state === state && snap.cards === cards && snap.said === said && snap.waiting === pending) return
    snap = { state, cards, said, waiting: pending }
    for (const fn of subs) fn()
  }
  const clearTimers = () => {
    clearTimeout(silence)
    clearTimeout(gap)
    clearTimeout(wait)
  }
  /* Writes go one at a time, in order: a Stop waits for the write in flight. */
  const write = (text: Command): Promise<void> => {
    if (!ALLOWED.includes(text)) return Promise.reject(new Error(`payload off the allow list: ${text}`))
    const run = queue.then(() => {
      if (command === null) {
        record('send-failed', text)
        throw new Error('no link')
      }
      record('sent', text)
      return command.writeValue(new TextEncoder().encode(text)).catch((e: unknown) => {
        record('send-failed', text)
        throw e
      })
    })
    queue = run.catch(() => {})
    return run
  }
  /* ONE end for every dealing path. */
  const finish = (to: DealerState, why: string | null, sendStop: boolean, reason: StopReason) => {
    if (state === 'dealing') record('stop', reason)
    clearTimers()
    pending = false // every stop cancels a waiting Start
    state = to
    note = why
    if (sendStop) void write('MOTOR:STOP').catch(() => {})
    publish()
  }
  const lost = () => {
    record('link-lost')
    command = null
    teardown?.()
    teardown = null
    awaiting = false
    finish('error', SAID_LOST, false, 'lost')
  }
  /* The silence clock of an unanswered push. CLEARED starts it again. */
  const listen = () => {
    clearTimeout(silence)
    silence = setTimeout(() => {
      awaiting = false
      finish('error', SAID_SILENT, true, 'silence')
    }, SILENCE_MS)
  }
  /* A stopped push that never answers is written off, so Start can run again. */
  const writeOff = () => {
    clearTimeout(settle)
    settle = setTimeout(() => {
      awaiting = false
      release()
    }, SETTLE_MS)
  }
  /* The stopped push `of` is owed its photo for `ms`. A debt that runs out ends a waiting Start where a card may
   * be on the stand: nothing is pushed on it, and the line says it has no photo. Else the Start goes. */
  const owedFor = (of: Push, ms: number) => {
    owed = of
    clearTimeout(owedTimer)
    owedTimer = setTimeout(() => {
      owed = null
      if (pending && (of.seen || of.maybe)) {
        pending = false
        record('stop', 'no-photo')
        note = SAID_NO_PHOTO
        publish()
      } else release()
    }, ms)
  }
  const dropOwed = () => {
    owed = null
    clearTimeout(owedTimer)
  }
  const deal = () => {
    if (state !== 'dealing') return
    awaiting = true
    push = newPush()
    sent += 1
    const card = sent
    write('MOTOR:START')
      .then(() => {
        onMark?.('start-sent', card)
        if (state === 'dealing' && awaiting) listen()
      })
      .catch(() => {
        if (state === 'dealing') lost()
      })
  }
  /* What the push still needs. A card waits for its photo, and no card is pushed on top of it. A push with no
   * card, or with its card photographed, is followed once no earlier card's save is out: at most one photo is
   * ever unsaved when a START goes. */
  const advance = () => {
    if (!push.counted && push.seen && push.answer === 'complete') {
      push.counted = true
      cards += 1
      empties = 0
    }
    publish()
    if (state !== 'dealing' || push.answer === null) return
    if (push.answer === 'complete' && !push.taken) {
      const awaited = push.seen || push.maybe ? 'photo' : 'card'
      if (push.armed === awaited) return // an earlier card's save answering does not start the clock again
      push.armed = awaited
      clearTimeout(gap) // a card seen after its push was taken for empty holds the next one
      clearTimeout(wait)
      wait = awaited === 'photo'
        ? setTimeout(() => finish('stopped', SAID_NO_PHOTO, true, 'no-photo'), SAVE_WAIT_MS)
        : setTimeout(() => empty('no-card'), LANDING_WAIT_MS)
      return
    }
    clearTimeout(wait)
    for (const t of out) if (t.card !== sent) return
    if (push.armed === 'start') return // extra photos for one card let one card through
    push.armed = 'start'
    // a card sets `empties` back, so only a run of empty pushes reaches the pause
    gap = setTimeout(deal, empties >= EMPTY_PUSHES - PAUSED_TRIES ? RETRY_PAUSE_MS : DEAL_GAP_MS)
  }
  /* The push moved no card: push again, or end the run on the `EMPTY_PUSHES`th in a row. */
  const empty = (why: 'end' | 'no-card') => {
    if (why === 'no-card') record('empty-push')
    push.answer = why === 'end' ? 'end' : 'empty'
    empties += 1
    if (empties >= EMPTY_PUSHES) {
      ended = true
      finish('stopped', null, false, 'end') // the hopper is empty: no STOP needed
      return
    }
    record('push-again', why)
    advance()
  }
  /* A card is there: the camera saw it arrive, or photographed it. */
  const arrived = (of: Push) => {
    of.seen = true
    if (of.camera !== null) of.camera.detail = 'landed' // no later frame of this push may come to say so
    if (of.answer === 'end' || of.answer === 'empty') of.answer = 'complete'
  }
  /* The camera saw movement that may be a card. A `landed` one is a card: it counts, and it takes back an END. One
   * that is not proven holds the next push after a COMPLETE, and after an END only when it `fired`: the trigger then
   * holds a still picture that is not the last photo's. A jolt after an END holds nothing, since END says no card
   * left the hopper. While a stopped run's card is owed, any of these belongs to that card. */
  const sighted = (landed: boolean, fired = false) => {
    if (state !== 'dealing' && owed !== push) return // movement after a run is no card of it
    const news = !push.seen && (landed || !push.maybe)
    if (!landed) {
      push.maybe = true
      // the last word was read as final before this came
      if (push.answer === 'empty' || (fired && push.answer === 'end')) push.answer = 'complete'
    } else if (!push.seen) arrived(push)
    // a stopped push's debt runs from the first sign of its card, and before its COMPLETE only from a landing
    if (news && owed === push && (landed || push.answer === 'complete')) owedFor(push, SAVE_WAIT_MS)
    advance()
  }
  /* Every frame the camera judged. A push is watched until the next START, and after a run only while it is owed
   * its photo: a hand that clears the stand then is no part of it. */
  const watched = (d: number, saw: MotionEvent | null, moving: boolean) => {
    if (state !== 'dealing' && owed !== push) return
    const entry = (push.camera ??= record('camera', 'no movement'))
    entry.moved = Math.max(entry.moved ?? 0, Math.round(d * 100) / 100)
    const settled = saw === null ? undefined : SETTLED_AS[saw]
    if (push.seen) entry.detail = 'landed'
    else if (entry.detail !== 'landed') {
      if (settled !== undefined) entry.detail = settled
      else if (moving && entry.detail === 'no movement') entry.detail = 'unsettled'
    }
  }
  const onReply = (text: string) => {
    record('reply', text) // before the guard: a reply nothing awaits is the one worth reading
    if (!awaiting) return
    // the push moved no card and the dispenser tries again by itself: its last word comes after this one
    if (text === 'MOTOR:CLEARED') return state === 'dealing' ? listen() : writeOff()
    if (text !== 'MOTOR:COMPLETE' && text !== 'MOTOR:END') {
      if (state !== 'dealing') return
      awaiting = false
      finish('stopped', SAID_FAULT, false, 'fault') // the link is up: Start works at once
      return
    }
    awaiting = false
    clearTimeout(silence)
    clearTimeout(settle)
    if (text === 'MOTOR:COMPLETE') {
      push.answer = 'complete'
      onMark?.('complete', sent)
      // a stopped run owes a photo only for a card that landed: with no sign of one it waits for the landing
      if (state !== 'dealing' && !push.taken) {
        if (!push.seen) owedFor(push, push.maybe ? SAVE_WAIT_MS : LANDING_WAIT_MS)
        else if (owed !== push) owedFor(push, SAVE_WAIT_MS)
      }
      advance() // a card already moving when Stop was pressed still counts
    } else if (push.seen) {
      push.answer = 'complete' // END, and yet a card arrived
      advance()
    } else if (state === 'dealing') empty('end')
    else if (owed === push) dropOwed()
    release()
  }

  async function connect(): Promise<void> {
    if (state === 'connecting' || state === 'connected' || state === 'dealing' || state === 'stopped') return
    const api = bluetooth()
    if (api === undefined) return
    teardown?.() // a reconnect drops the old link's listeners first
    teardown = null
    record('connect')
    state = 'connecting'
    note = null
    publish()
    try {
      // requestDevice is the first await in the click handler: Chrome needs the user gesture alive.
      remembered ??= await api.requestDevice({
        filters: [{ name: DEVICE_NAME }, { services: [SERVICE] }],
        optionalServices: [SERVICE],
      })
    } catch (e) {
      const { name = '', message = '' } = e as { name?: string; message?: string }
      if (name === 'AbortError' || (name === 'NotFoundError' && /cancel/i.test(message))) {
        record('chooser-canceled')
        state = 'idle' // the owner closed the chooser: nothing to say
      } else {
        record('connect-failed', name)
        state = 'error'
        note = name === 'NotFoundError' ? SAID_OFF : SAID_FAILED
      }
      publish()
      return
    }
    const device = remembered
    try {
      const server = await device.gatt?.connect()
      const service = await server?.getPrimaryService(SERVICE)
      const cmd = await service?.getCharacteristic(COMMAND)
      const reply = await service?.getCharacteristic(REPLY)
      if (cmd === undefined || reply === undefined) throw new Error('no dispenser service')
      const heard: Listener = (event) => {
        const value = event.target?.value
        if (value !== undefined) onReply(new TextDecoder().decode(value))
      }
      reply.addEventListener('characteristicvaluechanged', heard)
      await reply.startNotifications()
      device.addEventListener('gattserverdisconnected', lost)
      teardown = () => {
        reply.removeEventListener('characteristicvaluechanged', heard)
        device.removeEventListener('gattserverdisconnected', lost)
      }
      command = cmd
      record('connected')
      state = 'connected'
      publish()
    } catch (e) {
      record('connect-failed', (e as { name?: string }).name)
      state = 'error'
      note = SAID_FAILED
      publish()
    }
  }

  /* The stopped push's card is on the stand, or may still land there, with no photo yet. */
  const stillOwed = () => owed !== null && (owed.answer === 'complete' || owed.seen)
  /* A Start waits for the old push: its last word, and the photo of any card it brought. A push before that photo
   * would put the next card on top of it. */
  const release = () => {
    if (pending && !awaiting && !stillOwed()) begin()
  }
  function begin(): void {
    pending = false
    dropOwed() // a stopped card that never came is owed nothing
    cards = 0
    empties = 0
    sent = 0
    out = new Set()
    note = null
    ended = false
    state = 'dealing'
    publish()
    deal()
  }
  /** Every held photo was sent after all, so the line that says one was not saved is no longer true. */
  function photosSaved(): void {
    if (note !== SAID_NOT_SAVED) return
    note = null
    publish()
  }

  /** A Start while a START is still awaiting its COMPLETE or END waits for it, or for the settle timer. A Start
   *  while the stopped run's card has no photo waits for that photo, or for the debt to run out. */
  async function start(): Promise<void> {
    if (command === null || (state !== 'connected' && state !== 'stopped')) return
    if (awaiting || stillOwed()) {
      pending = true
      publish()
    } else begin()
  }

  /** Stop sends STOP after any write in flight. A card already moving still lands. */
  async function stop(why?: string, reason: StopReason = 'owner'): Promise<void> {
    const waited = pending
    pending = false // every stop cancels a Start that is waiting for the old card
    if (state !== 'dealing') {
      if (waited) {
        note = why ?? note // a card dropped while a Start waited for it is named
        publish()
      }
      return
    }
    record('stop', reason)
    if (!push.taken && (push.answer === null || push.answer === 'complete')) {
      owedFor(push, push.answer === 'complete' && !push.seen && !push.maybe ? LANDING_WAIT_MS : SAVE_WAIT_MS)
    }
    clearTimers()
    state = 'stopped'
    note = why ?? null
    publish()
    if (awaiting) writeOff() // a START still in the air may land
    await write('MOTOR:STOP').catch(() => {})
  }

  return {
    connect,
    start,
    stop,
    photosSaved,
    getSnapshot: () => snap,
    log: log.read,
    subscribe(fn: () => void) {
      subs.add(fn)
      return () => void subs.delete(fn)
    },
    /** The trigger saw a card's worth of movement (`landed`), or settled on a verdict that does not prove there
     *  is no card. */
    sighted,
    /** One judged frame, for the log alone: how far it moved, its verdict, and whether the picture is moving. */
    watched,
    /** May the screen photograph now? Capture asks before it grabs a frame. While dealing, a card is photographed
     *  once, and only after its last word: a fire before it sees the card before it still on the stand
     *  (traced fires at 76 and 233 ms after START; real landings came 560 ms or later), and a fire after the
     *  card's photo is the same card settling again. The last word is COMPLETE, or an END that a fire comes
     *  after. A refusal is marked in the trace. Not dealing: yes, unless a START is still in the air. No new run
     *  pushes while a stopped run's card is owed, so that card is photographed here too. An ask from
     *  the camera's fire means a card may be there, granted or not. It is no landing, so it counts no card.
     *  `camera: false`, a press, only asks. */
    mayPhotograph(camera = true): boolean {
      if (camera) sighted(false, true)
      if (state !== 'dealing') {
        if (!awaiting) return true
      } else if (push.answer === 'complete' && !push.taken) return true
      onMark?.('photo-refused', sent)
      return false
    },
    /** The photo is taken (frame grabbed). Runs `save` at once and returns its outcome. While
     *  dealing it retries once, and a second failure stops the dealer: the card is never lost
     *  silently. The next START does not wait for the save, only for an earlier one. `neverSaves` names a
     *  refusal that no second send can pass: nothing is retried, and the card counts as not photographed. */
    photoTaken(save: () => Promise<unknown>, neverSaves: (err: unknown) => boolean = () => false): Promise<unknown> {
      const stopped = owed // this photo is the stopped run's card
      if (stopped !== null) dropOwed()
      // a photo by hand while not dealing belongs to no push
      const of = stopped ?? (state === 'dealing' ? push : null)
      if (of !== null) {
        arrived(of)
        of.taken = true
      }
      if (state !== 'dealing' && of === push) advance()
      // The frame is grabbed, so a Start that waited for this card goes now, and its save is an earlier one there.
      if (stopped !== null) release()
      if (state !== 'dealing') {
        // A photo came and was saved after all, so the line that says none did is no longer true.
        return save().then((v) => {
          if (note === SAID_NO_PHOTO || note === SAID_NOT_SAVED) {
            note = null
            publish()
          }
          return v
        })
      }
      const ticket = { card: stopped !== null ? 0 : sent }
      out.add(ticket)
      onMark?.('photo-taken', ticket.card)
      const done = (async () => {
        try {
          const v = await save().catch((e: unknown) => {
            if (neverSaves(e)) throw e
            return save()
          })
          onMark?.('save-answered', ticket.card)
          return v
        } catch (e) {
          if (neverSaves(e)) void stop(SAID_DROPPED, 'dropped')
          else void stop(SAID_NOT_SAVED, 'not-saved')
          throw e
        } finally {
          out.delete(ticket)
          advance()
        }
      })()
      done.catch(() => {}) // the caller reads the failure; this keeps it from going unhandled
      advance()
      return done
    },
    /** Stop dealing and drop the listeners. For unmount. */
    dispose() {
      void stop(undefined, 'unmount')
      clearTimeout(settle)
      pending = false
      dropOwed()
      teardown?.()
      teardown = null
    },
  }
}

export type Dealer = ReturnType<typeof createDealer>

/** True where Chrome's Web Bluetooth exists. */
export const dealerSupported = () => bluetooth() !== undefined

export function useDealer({
  onMark,
  halted,
  dropped,
  ready,
  armed,
}: {
  readonly onMark?: (name: DealerMark, card: number) => void
  readonly halted: boolean
  readonly dropped: number
  readonly ready: boolean
  readonly armed: boolean
}) {
  const ref = useRef<Dealer | null>(null)
  ref.current ??= createDealer({ onMark, log: pageLog })
  const dealer = ref.current
  const snap = useSyncExternalStore(dealer.subscribe, dealer.getSnapshot)
  const droppedAtStart = useRef(dropped)
  const start = useCallback(() => {
    droppedAtStart.current = dropped
    return dealer.start()
  }, [dealer, dropped])

  useEffect(() => () => dealer.dispose(), [dealer])
  useEffect(() => {
    const hide = () => {
      if (document.hidden) void dealer.stop(undefined, 'hidden')
    }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [dealer])
  useEffect(() => {
    if (halted || !ready || !armed) void dealer.stop(undefined, halted ? 'halted' : !ready ? 'not-ready' : 'motion-off')
  }, [dealer, halted, ready, armed])
  useEffect(() => {
    if (dropped > droppedAtStart.current) void dealer.stop(SAID_DROPPED, 'dropped')
  }, [dealer, dropped])

  return { ...snap, connect: dealer.connect, photoTaken: dealer.photoTaken, photosSaved: dealer.photosSaved, mayPhotograph: dealer.mayPhotograph, sighted: dealer.sighted, watched: dealer.watched, start, stop: () => dealer.stop(), log: dealer.log }
}
