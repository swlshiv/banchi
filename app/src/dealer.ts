/* THE DISPENSER (D316, docs/specs/dispenser.md). The one home of the Web Bluetooth
 * link to the tcg-dealer dispenser, its command allow list and the paced deal loop. No other file
 * talks to the dispenser. `createDealer` is plain TypeScript with no React; `useDealer` is the
 * screen's hook over it. Nothing here is stored, and dealing never resumes on its own (D19). */
import { count } from './kit/dataRules'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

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

/** After the photo is taken (and COMPLETE came), how long before the next START. */
export const DEAL_GAP_MS = 50
/** After COMPLETE, how long the photo may take to be taken before the dealer stops. */
export const SAVE_WAIT_MS = 3_000
const SILENCE_MS = 5_000
/** After Stop, how long a START still in the air may take to answer before its card is written off. */
const SETTLE_MS = 1_000

export const SAID_LOST = 'Lost the dispenser. Check it is on, then connect again.'
const SAID_SILENT = 'No answer. Check it is on and nothing else is using it.'
const SAID_FAULT = 'The dispenser reported a fault. Check it, then connect again.'
export const SAID_OFF = 'Bluetooth is off. Turn it on, then connect again.'
const SAID_FAILED = 'Could not connect. Check it is on, then try again.'
export const SAID_NO_PHOTO = 'Stopped: no photo came after the last card. Check the tray.'
export const SAID_NOT_SAVED = 'Stopped: a photo was not saved.'
export const SAID_DROPPED = 'Stopped: a card was not photographed.'

/** A save the store answered and kept nothing of, because of the photo itself. The same bytes get the same
 *  answer, so it is not sent again, and the card at the lens has no photo. `data` is the refusal's own. */
export class PhotoRefused extends Error {
  constructor(readonly data: unknown) {
    super('The photo was refused.')
  }
}

export type DealerState = 'idle' | 'connecting' | 'connected' | 'dealing' | 'stopped' | 'error'
export interface DealerSnapshot {
  readonly state: DealerState
  readonly cards: number
  readonly said: string
}


/** The dispenser's own log: every act and message on the link, from the first Connect of the page. It is
 *  held in memory only and leaves the tab inside **Save trace** (`MotionTrace.toJSON`). `t` is
 *  `performance.now()`, the frame clock; `at` is the wall clock. */
export interface DealerEntry {
  readonly t: number
  readonly at: number
  readonly event: 'connect' | 'chooser-canceled' | 'connect-failed' | 'connected' | 'link-lost' | 'sent' | 'send-failed' | 'reply' | 'stop'
  readonly detail?: string
}
export interface DealerLog {
  readonly entries: readonly DealerEntry[]
  readonly dropped: number
}
/** Why dealing stopped, as the log names it. The said line is copy and may change; these may not. */
export type StopReason =
  | 'owner' | 'end' | 'fault' | 'silence' | 'lost' | 'no-photo' | 'not-saved' | 'dropped'
  | 'halted' | 'not-ready' | 'motion-off' | 'hidden' | 'unmount'
/** About two entries a card, so about 10,000 cards. Past it the oldest entry goes and is counted. */
export const DEALER_LOG_MAX = 20_000

export function createDealerLog() {
  const entries: DealerEntry[] = []
  let dropped = 0
  return {
    record(event: DealerEntry['event'], detail?: string): void {
      if (entries.length >= DEALER_LOG_MAX) {
        entries.shift()
        dropped += 1
      }
      entries.push({ t: performance.now(), at: Date.now(), event, ...(detail === undefined ? {} : { detail }) })
    },
    read: (): DealerLog => ({ entries, dropped }),
  }
}
// One for the page load: leaving Capture unmounts its dealer, and the log must outlive it.
const pageLog = createDealerLog()

// The chosen device lives in module memory, so a second Connect in the same page load skips the chooser.
let remembered: BtDevice | null = null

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
  let snap: DealerSnapshot = { state, cards, said: 'Not connected' }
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
  let saveWait: ReturnType<typeof setTimeout> | undefined
  let completed = false // this card's COMPLETE came
  let taken = false // this card's photo was taken
  let sent = 0 // STARTs sent this run: the card number
  let out = new Set<{ card: number }>() // saves not yet answered
  let owed = false // Stop came while this card was unphotographed: its photo is still owed, even to a later run
  let owedLanded = false // and that card's COMPLETE has come, so a fire can be its landing
  let owedTimer: ReturnType<typeof setTimeout> | undefined

  const derive = (): string => {
    if (note !== null) return note
    switch (state) {
      case 'idle': return 'Not connected'
      case 'connecting': return 'Connecting'
      case 'connected': return 'Connected'
      case 'dealing': return `Dealing, ${count(cards, 'card')}`
      case 'stopped': return ended ? `Out of cards after ${cards}` : `Stopped after ${count(cards, 'card')}`
      default: return SAID_FAULT
    }
  }
  const publish = () => {
    const said = derive()
    if (snap.state === state && snap.cards === cards && snap.said === said) return
    snap = { state, cards, said }
    for (const fn of subs) fn()
  }
  const clearTimers = () => {
    clearTimeout(silence)
    clearTimeout(gap)
    clearTimeout(saveWait)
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
  const deal = () => {
    if (state !== 'dealing') return
    awaiting = true
    completed = false
    taken = false
    sent += 1
    const card = sent
    write('MOTOR:START')
      .then(() => {
        onMark?.('start-sent', card)
        if (state !== 'dealing') return
        clearTimeout(silence)
        silence = setTimeout(() => {
          awaiting = false
          finish('error', SAID_SILENT, true, 'silence')
        }, SILENCE_MS)
      })
      .catch(() => {
        if (state === 'dealing') lost()
      })
  }
  /* The next START needs this card's COMPLETE and its photo TAKEN, in either order, and no
   * earlier card's save still out: at most one photo is ever unsaved. */
  const next = () => {
    if (state !== 'dealing' || !completed || !taken) return
    for (const t of out) if (t.card !== sent) return
    completed = false // extra photos for one card let one card through
    clearTimeout(saveWait)
    gap = setTimeout(deal, DEAL_GAP_MS)
  }
  const onReply = (text: string) => {
    record('reply', text) // before the guard: a reply nothing awaits is the one worth reading
    if (!awaiting) return
    if (text === 'MOTOR:COMPLETE') {
      awaiting = false
      clearTimeout(silence)
      clearTimeout(settle)
      cards += 1
      onMark?.('complete', sent)
      if (owed) {
        // The stopped card's COMPLETE comes before the run that follows it begins; the new run's own COMPLETE ends the debt.
        if (state !== 'dealing') owedLanded = true
        else {
          owed = false
          clearTimeout(owedTimer)
        }
      }
      if (state === 'dealing') {
        completed = true
        if (taken) next()
        else saveWait = setTimeout(() => finish('stopped', SAID_NO_PHOTO, true, 'no-photo'), SAVE_WAIT_MS)
      }
      publish() // a card already moving when Stop was pressed still counts
      release()
      return
    }
    if (state !== 'dealing') return
    awaiting = false
    if (text === 'MOTOR:END') {
      ended = true
      finish('stopped', null, false, 'end') // the hopper is empty: no STOP needed
    } else {
      finish('error', SAID_FAULT, false, 'fault')
    }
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

  /* The old card is down (or written off): a Start that was waiting for it may go. */
  const release = () => {
    if (!pending || state === 'dealing') return
    pending = false
    begin()
  }
  function begin(): void {
    if (!owedLanded) owed = false // the stopped card never came: nothing is owed
    cards = 0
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

  /** A Start while a START is still awaiting its COMPLETE waits for it, or for the settle timer. */
  async function start(): Promise<void> {
    if (command === null || (state !== 'connected' && state !== 'stopped')) return
    if (awaiting) pending = true
    else begin()
  }

  /** Stop sends STOP after any write in flight. A card already moving still lands. */
  async function stop(why?: string, reason: StopReason = 'owner'): Promise<void> {
    pending = false // every stop cancels a Start that is waiting for the old card
    if (state !== 'dealing') return
    record('stop', reason)
    if (!taken) {
      owed = true
      owedLanded = completed
      clearTimeout(owedTimer)
      owedTimer = setTimeout(() => { owed = false }, SAVE_WAIT_MS)
    }
    clearTimers()
    state = 'stopped'
    note = why ?? null
    publish()
    // a START still in the air may land; if it never answers, write the card off so Start can run again
    if (awaiting) settle = setTimeout(() => {
        awaiting = false
        release()
      }, SETTLE_MS)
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
    /** May the trigger photograph now? Capture asks before it grabs a frame. While dealing, a card is
     *  photographed once, and only after its COMPLETE: a fire before COMPLETE sees the card before it
     *  still on the stand (traced fires at 76 and 233 ms after START; real landings came 560 ms or later),
     *  and a fire after the card's photo is the same card settling again. A refusal is marked in the
     *  trace. Not dealing: yes, unless a START is
     *  still in the air. */
    mayPhotograph(): boolean {
      if (owed && owedLanded) return true // a stopped run's landed card is still owed its photo, even to a run begun since
      if (state !== 'dealing') {
        if (!awaiting) return true
      } else if (completed && !taken) return true
      onMark?.('photo-refused', sent)
      return false
    },
    /** The photo is taken (frame grabbed). Runs `save` at once and returns its outcome. While
     *  dealing it retries once, and a second failure stops the dealer: the card is never lost
     *  silently. The next START does not wait for the save, only for an earlier one. */
    photoTaken(save: () => Promise<unknown>): Promise<unknown> {
      const owedPhoto = owed // this photo is the stopped run's card, not the one now dealing
      if (owed) {
        owed = false
        clearTimeout(owedTimer)
      }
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
      const ticket = { card: owedPhoto ? 0 : sent }
      out.add(ticket)
      onMark?.('photo-taken', ticket.card)
      if (!owedPhoto) {
        taken = true
        clearTimeout(saveWait) // the photo is here; an earlier save may still hold the next START
      }
      const done = (async () => {
        try {
          const v = await save().catch((e: unknown) => {
            if (e instanceof PhotoRefused) throw e
            return save()
          })
          onMark?.('save-answered', ticket.card)
          return v
        } catch (e) {
          if (e instanceof PhotoRefused) void stop(SAID_DROPPED, 'dropped')
          else void stop(SAID_NOT_SAVED, 'not-saved')
          throw e
        } finally {
          out.delete(ticket)
          next()
        }
      })()
      done.catch(() => {}) // the caller reads the failure; this keeps it from going unhandled
      next()
      return done
    },
    /** Stop dealing and drop the listeners. For unmount. */
    dispose() {
      void stop(undefined, 'unmount')
      clearTimeout(settle)
      pending = false
      clearTimeout(owedTimer)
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

  return { ...snap, connect: dealer.connect, photoTaken: dealer.photoTaken, photosSaved: dealer.photosSaved, mayPhotograph: dealer.mayPhotograph, start, stop: () => dealer.stop(), log: dealer.log }
}
