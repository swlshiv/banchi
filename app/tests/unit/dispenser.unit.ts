// Protects: The dispenser deals one card per command, paced, over an allow-listed link, and stops on empty, error, silence, a lost link or Stop.
// Governs: D316, D19
import { expect, test } from './unit'
import { createDealer, createDealerLog, DEAL_GAP_MS, DEALER_LOG_MAX, LANDING_WAIT_MS, SAID_NO_PHOTO } from '../../src/dealer'
import * as dealerModule from '../../src/dealer'
import { MotionTrace } from '../../src/trace'
import { readFileSync } from 'node:fs'

/* THE DISPENSER'S LINK AND LOOP, driven with no React and no clock. `navigator.bluetooth` is a fake
 * that replays tcg-dealer's RECORDED sequences (fixtures/paced_loop_10_of_10.json and
 * fixtures/empty_hopper.json, copied below as pairs: the reply to each START and its delay).
 * Like tcg-dealer's own `mock_dealer.py`, it rejects a START that is not the next expected write
 * and any payload off the allow list. A rejected write is also recorded, so a product that
 * swallows the error still fails here. `bad_card_length.json` is never replayed: its payload
 * (`MOTOR:START:<n>`) is the one this product must never send.
 *
 * SYNTHETIC, NOT RECORDED: the ERROR reply, silence, a disconnect mid-loop, and Stop while a
 * START is in flight. tcg-dealer has no fixture for them. `STOP` is accepted at any time. */

const SERVICE = '7e8a1e10-1234-4bcd-8aef-1234567890ab'
const ALLOWED = ['MOTOR:START', 'MOTOR:STOP']

type Pair = readonly [reply: string | null, afterMs: number]
const COMPLETE: Pair = ['MOTOR:COMPLETE', 420]
// RECORDED: paced_loop_10_of_10.json (10 x START, COMPLETE after 420 ms)
const PACED_10: Pair[] = Array.from({ length: 10 }, () => COMPLETE)
// RECORDED: empty_hopper.json (3 cards, then the 4th START gets END after 540 ms). An empty hopper
// says END to each of the five pushes that follow too.
const END: Pair = ['MOTOR:END', 540]
const EMPTY_HOPPER: Pair[] = [COMPLETE, COMPLETE, COMPLETE, END, END, END, END, END, END]

/* ---- a controllable clock: setTimeout, clearTimeout and Date.now only ---- */
type Timer = { at: number; fn: () => void; id: number }
const realImmediate = setImmediate
const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout
const realNow = Date.now
let now = 0
let timers: Timer[] = []
let nextId = 1
let installed = false

/* Installed by the first `reset` of a case, never in a `beforeEach`: the runner sets the case's own
 * timeout with the global `setTimeout` as the body starts, and a fake clock would hold that timer and
 * fire it once `advance` walked far enough. */
function installClock(): void {
  if (installed) return
  installed = true
  now = 1_000_000
  timers = []
  globalThis.setTimeout = ((fn: () => void, ms = 0) => {
    const id = nextId++
    timers.push({ at: now + Number(ms), fn, id })
    return id as never
  }) as never
  globalThis.clearTimeout = ((id: number) => {
    // the runner clears its real timer while the fake is still in place
    if (typeof id !== 'number') return realClearTimeout(id)
    timers = timers.filter((t) => t.id !== id)
  }) as never
  Date.now = () => now
}
function restoreClock(): void {
  installed = false
  globalThis.setTimeout = realSetTimeout
  globalThis.clearTimeout = realClearTimeout
  Date.now = realNow
}
async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await new Promise<void>((r) => realImmediate(r))
}
async function advance(ms: number): Promise<void> {
  const target = now + ms
  await flush()
  for (;;) {
    const due = timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0]
    if (due === undefined) break
    timers = timers.filter((t) => t !== due)
    now = due.at
    due.fn()
    await flush()
  }
  now = target
  await flush()
}

/* ---- the fake dispenser ---- */
type Listener = (event: unknown) => void
const rig = {
  pairs: [] as Pair[],
  next: 0,
  writes: [] as string[],
  rejected: [] as string[],
  requests: [] as unknown[],
  latency: 0,
  inFlight: 0,
  maxInFlight: 0,
  notify: [] as Listener[],
  down: [] as Listener[],
  saver: null as (() => void) | null, // the photo save that follows each COMPLETE
  manual: false, // the test answers each START itself, with `emit`
  unanswered: false, // manual mode: a START has had no last word yet
  overlaps: 0, // manual mode: STARTs written while one was unanswered
}

function reset(pairs: Pair[], latency = 0): void {
  installClock()
  Object.assign(rig, { pairs, next: 0, writes: [], rejected: [], latency, inFlight: 0, maxInFlight: 0, notify: [], down: [], saver: null, manual: false, unanswered: false, overlaps: 0 })
}
function emit(text: string): void {
  if (text !== 'MOTOR:CLEARED') rig.unanswered = false // CLEARED is not the last word on a push
  const value = new DataView(new TextEncoder().encode(text).buffer)
  for (const fn of rig.notify) fn({ target: { value } })
  if (text === 'MOTOR:COMPLETE') rig.saver?.() // the card's photo saves as it lands
}
function disconnect(): void {
  for (const fn of rig.down) fn({})
}

async function write(data: BufferSource): Promise<void> {
  const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
  const text = new TextDecoder().decode(bytes)
  rig.writes.push(text)
  if (!ALLOWED.includes(text)) {
    rig.rejected.push(text)
    throw new Error(`payload off the allow list: ${text}`)
  }
  rig.inFlight += 1
  rig.maxInFlight = Math.max(rig.maxInFlight, rig.inFlight)
  if (text === 'MOTOR:START' && rig.manual) {
    if (rig.unanswered) rig.overlaps += 1
    rig.unanswered = true
  } else if (text === 'MOTOR:START') {
    const pair = rig.pairs[rig.next]
    if (pair === undefined) {
      rig.inFlight -= 1
      rig.rejected.push(text)
      throw new Error('START is not the next expected write')
    }
    rig.next += 1
    if (pair[0] !== null) globalThis.setTimeout(() => emit(pair[0] as string), pair[1])
  }
  if (rig.latency > 0) await new Promise<void>((r) => globalThis.setTimeout(r, rig.latency))
  rig.inFlight -= 1
}

function characteristic(uuid: string): Record<string, unknown> {
  const self: Record<string, unknown> = {
    uuid,
    properties: { write: true, writeWithoutResponse: true, notify: true },
    writeValue: write,
    writeValueWithResponse: write,
    writeValueWithoutResponse: write,
    startNotifications: async () => self,
    stopNotifications: async () => self,
    addEventListener: (name: string, fn: Listener) => {
      if (name === 'characteristicvaluechanged') rig.notify.push(fn)
    },
    removeEventListener: () => {},
  }
  return self
}

const server = {
  connected: true,
  connect: async () => server,
  disconnect: () => {},
  getPrimaryService: async (uuid: string) => {
    if (uuid !== SERVICE) throw new Error('no such service')
    return { getCharacteristic: async (c: string) => characteristic(c) }
  },
}
/* ONE device object for the whole file: the product keeps the device in module memory, so a second
   test's Connect reuses it. Its behaviour is the mutable `rig`, reset per test. */
const device = {
  name: 'ESP_OTA_GATTS',
  gatt: server,
  addEventListener: (name: string, fn: Listener) => {
    if (name === 'gattserverdisconnected') rig.down.push(fn)
  },
  removeEventListener: () => {},
}
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    bluetooth: {
      requestDevice: async (options: unknown) => {
        rig.requests.push(options)
        return device
      },
    },
  },
})

/* tolerant read: the contract names `state`, `cards`, `said`, not how createDealer exposes them */
type Snap = { state: string; cards: number; said: string }
function read(dealer: unknown): Snap {
  const d = dealer as { getSnapshot?: () => Snap; snapshot?: () => Snap } & Snap
  return d.getSnapshot?.() ?? d.snapshot?.() ?? { state: d.state, cards: d.cards, said: d.said }
}
type Dealer = { connect: () => Promise<void>; start: () => unknown; stop: () => unknown }

async function connected(pairs: Pair[], latency = 0, autoSave = true): Promise<Dealer> {
  reset(pairs, latency)
  const dealer = createDealer() as unknown as Dealer & { photoTaken?: (save: () => Promise<unknown>) => void }
  if (autoSave) rig.saver = () => dealer.photoTaken?.(() => Promise.resolve())
  await dealer.connect()
  await flush()
  return dealer
}

test.describe.configure({ mode: 'serial' })
test.afterEach(() => {
  restoreClock()
  expect(rig.rejected, 'a write was rejected by the fake dispenser').toEqual([])
})

test('the gap constant is 50 ms: the next card is dealt as soon as the photo is taken', () => {
  expect(DEAL_GAP_MS).toBe(50)
})

// First in the file: the chooser opens only until a device is remembered, and the next case remembers one.
test('SYNTHETIC: a canceled chooser is logged, and the screen says nothing', async () => {
  const api = (globalThis.navigator as unknown as { bluetooth: { requestDevice: (o: unknown) => Promise<unknown> } }).bluetooth
  const real = api.requestDevice
  try {
    api.requestDevice = async () => {
      throw new DOMException('User canceled the chooser', 'AbortError')
    }
    reset([])
    const dealer = createDealer()
    await dealer.connect()
    expect(lines(dealer)).toEqual(['connect', 'chooser-canceled'])
    expect([read(dealer).state, read(dealer).said]).toEqual(['idle', 'Not connected'])
  } finally {
    api.requestDevice = real
  }
})

test('Connect asks the chooser first, with the name and service filters, and reaches connected', async () => {
  reset(PACED_10)
  rig.requests = []
  const dealer = createDealer() as unknown as Dealer
  const pending = dealer.connect()
  // requestDevice is the first await in the click handler: it was called before any tick passed
  expect(rig.requests).toHaveLength(1)
  expect(rig.requests[0]).toMatchObject({
    filters: [{ name: 'ESP_OTA_GATTS' }, { services: [SERVICE] }],
    optionalServices: [SERVICE],
  })
  await pending
  await flush()
  expect(read(dealer).state).toBe('connected')
  expect(read(dealer).said).toBe('Connected')
})

test('a second Connect in the same page load skips the chooser', async () => {
  reset(PACED_10)
  const before = rig.requests.length
  const dealer = createDealer() as unknown as Dealer
  await dealer.connect()
  await flush()
  expect(rig.requests.length).toBe(before)
  expect(read(dealer).state).toBe('connected')
})

test('paced loop, 10 of 10: START, wait for COMPLETE, gap, repeat, with the gap honored', async () => {
  const dealer = await connected(PACED_10)
  void dealer.start()
  await flush()
  expect(read(dealer).state).toBe('dealing')
  expect(rig.writes).toEqual(['MOTOR:START'])
  await advance(419)
  expect(read(dealer).cards).toBe(0)
  await advance(1)
  expect(read(dealer).cards).toBe(1)
  expect(read(dealer).said).toBe('Dealing, 1 card')
  // the next START waits DEAL_GAP_MS after COMPLETE, and not a tick less
  await advance(DEAL_GAP_MS - 1)
  expect(rig.writes).toEqual(['MOTOR:START'])
  await advance(1)
  expect(rig.writes).toEqual(['MOTOR:START', 'MOTOR:START'])
  // eight more cards: the 10th COMPLETE lands 420 ms after the 10th START
  await advance(8 * (420 + DEAL_GAP_MS) + 420)
  expect(read(dealer).cards).toBe(10)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(10)
  expect(rig.maxInFlight).toBe(1)
  // Stop before the 11th START: the fixture holds no 11th card, so none may be sent
  await dealer.stop()
  await flush()
  await advance(5_000)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(10)
  expect(rig.writes.at(-1)).toBe('MOTOR:STOP')
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).toBe('Stopped after 10 cards')
})

test('empty hopper: 3 cards, then END is a stop and not an error', async () => {
  const dealer = await connected(EMPTY_HOPPER)
  void dealer.start()
  await advance(20_000)
  expect(read(dealer).cards).toBe(3)
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).toBe('Out of cards after 3')
  expect(rig.writes.filter((w) => w === 'MOTOR:START'), 'the run did not end at the sixth push that moved nothing').toHaveLength(9)
  await advance(10_000)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(9)
})

for (const word of ['MOTOR:ERROR', 'MOTOR:BOGUS']) {
  test(`SYNTHETIC: ${word} stops the run and Start works at once, with no second Connect`, async () => {
    const dealer = await connected([COMPLETE, [word, 300], COMPLETE])
    void dealer.start()
    await advance(420 + DEAL_GAP_MS + 300 + 10)
    expect(read(dealer).state, 'the run did not stop').not.toBe('dealing')
    expect(read(dealer).cards).toBe(1)
    await advance(10_000)
    expect(rig.writes.filter((w) => w === 'MOTOR:START'), 'it dealt on after the fault').toHaveLength(2)
    expect(read(dealer).said, 'the line asks for a connect that is not needed').not.toMatch(/connect/i)
    void dealer.start()
    await advance(10)
    expect(rig.writes.filter((w) => w === 'MOTOR:START'), 'Start did nothing after the fault').toHaveLength(3)
    expect(read(dealer).state).toBe('dealing')
    await dealer.stop()
  })
}

test('SYNTHETIC: 5 s with no reply stops with the no-answer line', async () => {
  const dealer = await connected([[null, 0]])
  void dealer.start()
  await advance(4_999)
  expect(read(dealer).state).toBe('dealing')
  await advance(2)
  expect(read(dealer).state).toBe('error')
  expect(read(dealer).said).toBe('No answer. Check it is on and nothing else is using it.')
  // silence is one of the two ends that ask for Connect: Start alone sends nothing
  void dealer.start()
  await advance(1_000)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(1)
})

test('SYNTHETIC: a lost link mid-loop stops with the lost line and sends nothing more', async () => {
  const dealer = await connected(PACED_10)
  void dealer.start()
  await advance(420 + DEAL_GAP_MS + 100)
  disconnect()
  await flush()
  const sent = rig.writes.length
  expect(read(dealer).state).toBe('error')
  expect(read(dealer).said).toBe('Lost the dispenser. Check it is on, then connect again.')
  await advance(10_000)
  expect(rig.writes).toHaveLength(sent)
  void dealer.start() // a lost link asks for Connect: Start alone sends nothing
  await advance(1_000)
  expect(rig.writes).toHaveLength(sent)
})

test('SYNTHETIC: Stop while a START is pending sends STOP next, after the write, and no START after it', async () => {
  const dealer = await connected(PACED_10, 50)
  void dealer.start()
  await advance(10)
  void dealer.stop()
  await advance(1_000)
  expect(rig.writes).toEqual(['MOTOR:START', 'MOTOR:STOP'])
  expect(rig.maxInFlight).toBe(1)
  // the card already moving still lands
  expect(read(dealer).cards).toBe(1)
  expect(read(dealer).state).toBe('stopped')
})

test('Stop during the gap sends STOP and ends dealing', async () => {
  const dealer = await connected(PACED_10)
  void dealer.start()
  await advance(420 + DEAL_GAP_MS - 30) // inside the gap, before START 2
  await dealer.stop()
  await advance(5_000)
  expect(rig.writes).toEqual(['MOTOR:START', 'MOTOR:STOP'])
  expect(read(dealer).state).toBe('stopped')
})

test('the only payloads ever written are on the allow list', async () => {
  const dealer = await connected(EMPTY_HOPPER)
  void dealer.start()
  await advance(5_000)
  await dealer.stop()
  await advance(1_000)
  for (const w of rig.writes) expect(ALLOWED).toContain(w)
})

test('SYNTHETIC: Stop with a START in flight, then Start within 0.45 s, waits for the old COMPLETE or a 1 s settle', async () => {
  // the old START's COMPLETE would land at 420 ms
  const dealer = await connected(PACED_10)
  void dealer.start()
  await advance(100)
  void dealer.stop()
  await advance(50)
  void dealer.start()
  await advance(100)
  // 250 ms in: the old card is still moving, so no second START may have gone out
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(1)
  await advance(150)
  // 400 ms: still before the old COMPLETE at 420 ms
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(1)
  await advance(19)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(1)
  // the old COMPLETE lands at 420 ms and releases the deferred START, once, after the STOP
  await advance(10)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(2)
  expect(rig.writes.indexOf('MOTOR:STOP')).toBeLessThan(rig.writes.lastIndexOf('MOTOR:START'))
  expect(rig.maxInFlight).toBe(1)
  await dealer.stop()
})

test('SYNTHETIC: Stop with a START in flight and no COMPLETE ever, a Start waits out a ~1 s settle after STOP', async () => {
  const dealer = await connected([[null, 0], COMPLETE])
  void dealer.start()
  await advance(100)
  void dealer.stop()
  await advance(50)
  void dealer.start()
  // STOP at 100 ms: the settle ends at 1100 ms
  await advance(940)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(1)
  await advance(20)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(2)
  await dealer.stop()
})

test('SYNTHETIC: Stop, Start (pending), Stop again before the old COMPLETE: no START ever goes out', async () => {
  const dealer = await connected(PACED_10)
  void dealer.start()
  await advance(100)
  void dealer.stop()
  await advance(50)
  void dealer.start() // pending behind the old card
  await advance(50)
  void dealer.stop() // a safety stop before the old COMPLETE at 420 ms
  await advance(10_000)
  expect(rig.writes.filter((w) => w === 'MOTOR:START')).toHaveLength(1)
  expect(read(dealer).state).toBe('stopped')

  // Stop again while the Start waits for the stopped card's photo: the photo is still taken, and nothing is pushed
  const waiting = (await dealing()) as Gated
  await advance(300)
  await waiting.stop()
  void waiting.start()
  await advance(200) // COMPLETE at 420
  await waiting.stop()
  expect.soft(waiting.mayPhotograph?.(), 'the stopped card was refused its photo').toBe(true)
  waiting.photoTaken(ok)
  await advance(4_000)
  expect.soft(starts(), 'a Start that was stopped pushed after the photo').toBe(1)

  // an earlier photo fails to save while the Start waits: no START, and the line says so
  const unsaved = (await dealing()) as Gated
  const { save, calls } = manual()
  await advance(420)
  void unsaved.photoTaken(save).catch(() => {})
  await advance(DEAL_GAP_MS + 50) // card 2 is in the air
  await unsaved.stop()
  void unsaved.start()
  calls[0]?.fail()
  await flush()
  calls[1]?.fail()
  await advance(600) // card 2's COMPLETE
  unsaved.sighted?.(true)
  await advance(4_000)
  expect.soft(`${starts()} pushes, ${read(unsaved).said}`, 'a failed save under a waiting Start').toMatch(/^2 pushes, .*not saved/)

  // the link drops while the Start waits for a card that landed: the line stays the lost one
  const dropped = (await dealing()) as Gated
  await advance(300)
  await dropped.stop()
  void dropped.start()
  await advance(265)
  dropped.sighted?.(true)
  disconnect()
  await advance(4_000)
  expect.soft(`${starts()} pushes, ${read(dropped).said}`, 'a lost link under a waiting Start').toMatch(/^1 pushes, Lost the dispenser/)
})

/* ---- the next card is dealt when the photo is TAKEN; saving finishes behind it (D316) ----
 * CONTRACT these cases pin (the builder implements it):
 *   dealer.photoTaken(save)  the capture fired and the frame is grabbed. `save` re-sends that frame
 *                            from memory: it resolves when the save came back, rejects when it failed.
 *                            The dealer calls it at once, and once more if it rejects.
 *   createDealer({ onMark }) onMark(name, card) with name photo-taken, save-answered, start-sent.
 *   A twice-failed save stops the dealer with a line that says "not saved". */
type Saver = Dealer & {
  photoTaken: (save: () => Promise<unknown>) => Promise<unknown>
  mayPhotograph?: (camera?: boolean) => boolean
  sighted?: (landed: boolean) => void
  watched?: (d: number, saw: string | null, moving: boolean) => void
}
const starts = () => rig.writes.filter((w) => w === 'MOTOR:START').length
const SAVE_WAIT = () => (dealerModule as unknown as { SAVE_WAIT_MS?: number }).SAVE_WAIT_MS
const ok = () => Promise.resolve()
/** A save the test answers by hand, one deferred per call. */
function manual() {
  const calls: Array<{ ok: () => void; fail: () => void }> = []
  const save = () =>
    new Promise<void>((resolve, reject) => {
      calls.push({ ok: resolve, fail: () => reject(new Error('save failed')) })
    })
  return { save, calls }
}
async function dealing(options?: unknown): Promise<Saver> {
  reset(PACED_10)
  const dealer = (createDealer as unknown as (o?: unknown) => Saver)(options)
  await dealer.connect()
  await flush()
  void dealer.start()
  await advance(0)
  return dealer
}

test('SAVE_WAIT_MS is exported and is 3000', () => {
  expect(SAVE_WAIT()).toBe(3_000)
})

test('1: COMPLETE and photo taken with the save still pending: START follows after DEAL_GAP_MS', async () => {
  const dealer = await dealing()
  const m = manual()
  await advance(500) // COMPLETE at 420 ms
  dealer.photoTaken(m.save)
  await advance(DEAL_GAP_MS - 1)
  expect(starts()).toBe(1)
  await advance(2)
  expect(starts()).toBe(2)
  expect(m.calls).toHaveLength(1) // the save is still out, and nothing waited for it
  await dealer.stop()
})

test('1b: a photo after START and before COMPLETE counts: START needs both, then the gap', async () => {
  const dealer = await dealing()
  await advance(100)
  dealer.photoTaken(ok) // taken before COMPLETE at 420 ms
  await advance(COMPLETE[1] - 100 + DEAL_GAP_MS - 1)
  expect(starts()).toBe(1)
  await advance(2)
  expect(starts()).toBe(2)
  await dealer.stop()
})

test('6: a fire between card N-1 photo and card N START does not count for card N: no photo, the dealer stops', async () => {
  const dealer = await dealing()
  await advance(500)
  dealer.photoTaken(ok) // card 1's photo
  await advance(DEAL_GAP_MS - 20)
  dealer.photoTaken(ok) // a repeat fire for card 1, inside the gap before START 2
  await advance(30)
  expect(starts()).toBe(2)
  await advance(420) // card 2 COMPLETEs
  dealer.mayPhotograph?.() // the camera sees it land, and no photo of it ever comes
  await advance(3_000 + 50)
  expect(starts()).toBe(2)
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).toMatch(/no photo/i)
})

test('2: a save from the previous card still pending: the next START waits until it comes back', async () => {
  const dealer = await dealing()
  const m = manual()
  await advance(500)
  dealer.photoTaken(m.save) // card 1, save 1 stays out
  await advance(DEAL_GAP_MS + 10) // START 2 goes: one unsaved photo
  expect(starts()).toBe(2)
  await advance(420 + 100) // card 2 COMPLETEs
  dealer.photoTaken(m.save) // card 2's photo is taken while save 1 is out
  await advance(2_000)
  expect(starts()).toBe(2) // never two unsaved: START 3 holds
  m.calls[0]?.ok()
  await advance(DEAL_GAP_MS - 1)
  expect(starts()).toBe(2)
  await advance(2)
  expect(starts()).toBe(3)
  await dealer.stop()
})

test('3a: a save that fails is retried once from memory and the dealer goes on', async () => {
  const dealer = await dealing()
  const m = manual()
  await advance(500)
  dealer.photoTaken(m.save)
  m.calls[0]?.fail()
  await advance(0)
  expect(m.calls).toHaveLength(2) // the retry
  m.calls[1]?.ok()
  await advance(DEAL_GAP_MS + 10)
  expect(starts()).toBe(2)
  expect(read(dealer).state).toBe('dealing')
  await dealer.stop()
})

test('3b: a save that fails twice stops the dealer with a plain line, and no START follows', async () => {
  const dealer = await dealing()
  const m = manual()
  await advance(500)
  dealer.photoTaken(m.save)
  m.calls[0]?.fail()
  await advance(0)
  m.calls[1]?.fail()
  await advance(0)
  expect(m.calls).toHaveLength(2) // once, and once more: never a third
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).toMatch(/not saved/i)
  expect(read(dealer).said).not.toMatch(/save failed|retry|timeout|COMPLETE|MOTOR|reject/i)
  expect(rig.writes.at(-1)).toBe('MOTOR:STOP')
  await advance(10_000)
  expect(starts()).toBe(1)
})

test('3c: a save that fails after its card already dealt the next one stops the dealer before START 3', async () => {
  const dealer = await dealing()
  const m = manual()
  await advance(500)
  dealer.photoTaken(m.save) // save 1 out, START 2 goes
  await advance(DEAL_GAP_MS + 10)
  expect(starts()).toBe(2)
  m.calls[0]?.fail()
  await advance(0)
  m.calls[1]?.fail()
  await advance(0)
  await advance(420 + 5_000)
  expect(starts()).toBe(2)
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).toMatch(/not saved/i)
})

test('4: after COMPLETE no START goes out until the photo is taken (the save is not awaited)', async () => {
  const dealer = await dealing()
  await advance(420)
  dealer.mayPhotograph?.() // the camera sees the card land
  await advance(2_000)
  expect(starts()).toBe(1)
  dealer.photoTaken(manual().save)
  await advance(DEAL_GAP_MS + 1)
  expect(starts()).toBe(2)
  await dealer.stop()
})

test('4b: no photo taken within SAVE_WAIT_MS after COMPLETE stops the dealer with a line about the tray', async () => {
  const dealer = await dealing()
  await advance(420)
  dealer.mayPhotograph?.() // the camera sees the card land, and no photo comes
  await advance(3_000 + 50)
  expect(starts()).toBe(1)
  expect(read(dealer).state).toBe('stopped')
  expect(rig.writes.at(-1)).toBe('MOTOR:STOP')
  expect(read(dealer).said).toMatch(/no photo/i)
  expect(read(dealer).said).toMatch(/tray/i)
  expect(read(dealer).said).not.toMatch(/save|timeout|COMPLETE|MOTOR/i)
  // The photo comes after all and is saved, so the line that says none came is no longer true.
  dealer.photoTaken(ok)
  await advance(0)
  expect(read(dealer).said ?? '').not.toMatch(/no photo/i)
  expect(starts()).toBe(1)
})

test('4c: two photos for one card let one START through', async () => {
  const dealer = await dealing()
  await advance(500)
  dealer.photoTaken(ok)
  dealer.photoTaken(ok) // a hand in view: a second photo for the same card
  await advance(DEAL_GAP_MS + 10)
  expect(starts()).toBe(2)
  await advance(420 + DEAL_GAP_MS + 100) // card 2 COMPLETEs; no photo for it
  expect(starts()).toBe(2)
  await dealer.stop()
})

test('4d: Stop while waiting for a photo cancels the wait: a later photoTaken sends nothing', async () => {
  const dealer = await dealing()
  await advance(1_000) // COMPLETE landed, waiting for the photo
  await dealer.stop()
  const writes = rig.writes.length
  dealer.photoTaken(ok)
  await advance(5_000)
  expect(rig.writes.length).toBe(writes)
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).not.toMatch(/no photo/i) // the wait is cancelled, so its alarm never fires
})

test('4e: photoTaken while idle or not connected sends nothing and does not throw', async () => {
  reset(PACED_10)
  const idle = createDealer() as unknown as Saver
  expect(() => idle.photoTaken(ok)).not.toThrow()
  const ready = (await connected(PACED_10, 0, false)) as Saver
  expect(() => ready.photoTaken(ok)).not.toThrow()
  await advance(5_000)
  expect(rig.writes).toEqual([])
  expect(read(ready).state).toBe('connected')
})

test('5b: the motion trace JSON carries a mark per timing event, with card and time', () => {
  const trace = new MotionTrace({}, 'motion') as unknown as {
    mark: (name: string, card: number, tMs?: number) => void
    toJSON: () => string
  }
  trace.mark('start-sent', 1, 1000)
  trace.mark('photo-taken', 1, 1500)
  trace.mark('start-sent', 2, 1560)
  trace.mark('save-answered', 1, 1700)
  const { marks } = JSON.parse(trace.toJSON()) as { marks?: Array<{ t: number; name: string; card: number }> }
  expect(marks?.map((m) => `${m.name}:${m.card}`)).toEqual([
    'start-sent:1',
    'photo-taken:1',
    'start-sent:2',
    'save-answered:1',
  ])
  expect((marks?.[2]?.t ?? 0) - (marks?.[1]?.t ?? 0)).toBe(60) // the photo-to-START gap reads off the file
})

test('5: the dealer reports a mark for START sent, COMPLETE, photo taken and save answered, per card', async () => {
  const marks: Array<[string, number]> = []
  const dealer = await dealing({ onMark: (name: string, card: number) => marks.push([name, card]) })
  expect(marks).toEqual([['start-sent', 1]])
  const m = manual()
  await advance(500)
  dealer.photoTaken(m.save)
  await advance(DEAL_GAP_MS + 10)
  m.calls[0]?.ok()
  await advance(0)
  expect(marks).toEqual([
    ['start-sent', 1],
    ['complete', 1],
    ['photo-taken', 1],
    ['start-sent', 2],
    ['save-answered', 1],
  ])
  await dealer.stop()
})

/* ONE DEALT CARD, ONE PHOTO. `double-fire.fixture.json` is the owner's motion trace of one sitting
 * reduced to what the dealer sees: per deal, the ms after its START at which the motion trigger fired.
 * That sitting dealt 71 cards and the trigger fired 79 times (cards 4, 13, 21, 31, 36 twice, card 67
 * four times): two were the card before, fired again before the new card landed (76 and 233 ms after
 * START), six were the same card settling again. The trace holds no pixels except at fires, so
 * `MotionMachine` cannot be re-run on it: this replays the trigger's fires through the dealer, which
 * is where the fix lives. The screen asks `mayPhotograph` before it grabs a frame (`doCapture`). */
type Gated = Saver & { mayPhotograph?: () => boolean }
const FIRES = (JSON.parse(readFileSync(new URL('./double-fire.fixture.json', import.meta.url), 'utf8')) as { deals: number[][] }).deals
async function shotsForDeal(fires: number[]): Promise<number> {
  timers = []
  const dealer = (await dealing()) as Gated
  /* The sitting's saves took about 2 s, so the next START was always held by an earlier card's save.
   * Card 1 is photographed with its save left out, which holds START 3; the deal under test is card 2. */
  await advance(700)
  dealer.photoTaken(manual().save)
  await advance(DEAL_GAP_MS + 1)
  const started = now - 1 // START 2 went out DEAL_GAP_MS after the photo, 1 ms ago
  let shots = 0
  for (const ms of fires) {
    await advance(started + ms - now)
    if (dealer.mayPhotograph?.() === false) continue
    shots += 1
    dealer.photoTaken(manual().save)
  }
  expect(starts()).toBe(2) // nothing dealt a third card while the first save was out
  await dealer.stop()
  return shots
}

test('7: card 67 of the owner trace fired four times and takes one photo', async () => {
  expect(FIRES[66]).toEqual([76, 900, 1159, 1484])
  expect(await shotsForDeal(FIRES[66] as number[])).toBe(1)
})

test('7b: every one of the 71 deals of the owner trace takes exactly one photo', async () => {
  const shots: number[] = []
  for (const fires of FIRES) shots.push(await shotsForDeal(fires))
  expect(FIRES).toHaveLength(71)
  expect(shots.filter((n) => n !== 1)).toEqual([])
})

test('7c: a fire before COMPLETE is the card before it, and does not count; the landed card still does', async () => {
  const dealer = (await dealing()) as Gated
  await advance(100)
  expect(dealer.mayPhotograph?.()).toBe(false) // START sent, nothing delivered yet
  await advance(COMPLETE[1])
  expect(dealer.mayPhotograph?.()).toBe(true)
  dealer.photoTaken(ok)
  expect(dealer.mayPhotograph?.()).toBe(false) // one photo per deal
  await advance(DEAL_GAP_MS + 10)
  expect(starts()).toBe(2)
  expect(dealer.mayPhotograph?.()).toBe(false) // card 2 is out and not yet delivered
  await dealer.stop()
  expect(dealer.mayPhotograph?.()).toBe(false) // stopped with card 2 still in the air: a fire is the card before
  await advance(COMPLETE[1])
  expect(dealer.mayPhotograph?.()).toBe(true) // card 2 landed: not dealing, so a hand may photograph it
})

const SAVE_WAIT_MS_FOR_TEST = 3_000
test('7d: a card whose only fire came before COMPLETE is a loud stop, never a silent loss', async () => {
  const dealer = (await dealing()) as Gated
  await advance(100)
  expect(dealer.mayPhotograph?.()).toBe(false) // the one fire for this card, refused
  await advance(COMPLETE[1] + SAVE_WAIT_MS_FOR_TEST + 50)
  expect(starts()).toBe(1)
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).toMatch(/no photo/i)
})

test('7e: Stop and Start again before the stopped card lands: its photo is still taken, and the new card still gets its own', async () => {
  const marks: Array<[string, number]> = []
  const dealer = (await dealing({ onMark: (name: string, card: number) => marks.push([name, card]) })) as Gated
  let completes = 0 // the hopper keeps dealing: every START gets its COMPLETE after 420 ms
  rig.saver = () => { completes += 1 }
  await advance(300) // card 1 is in the air
  await dealer.stop()
  await advance(50)
  void dealer.start()
  const pushesAtPhoto: number[] = []
  for (let card = 1; card <= 3; card += 1) {
    for (let waited = 0; completes < card && waited < 3_000; waited += 5) await advance(5)
    await advance(145)
    dealer.sighted?.(true) // the card lands
    await advance(305) // the photo comes 450 ms after the COMPLETE
    pushesAtPhoto.push(starts())
    expect.soft(dealer.mayPhotograph?.(), `card ${card} was refused its photo`).toBe(true)
    dealer.photoTaken(ok)
    await flush()
  }
  expect(pushesAtPhoto, 'a card was pushed on top of one that had no photo yet').toEqual([1, 2, 3])
  // the first photo is the stopped run's card (0), and the new run counts its own two
  expect(marks.filter(([name]) => name === 'photo-taken').map(([, card]) => card)).toEqual([0, 1, 2])
  expect(read(dealer).cards).toBe(2)
  await dealer.stop()
})

test('7f: a card photographed before Stop gets no second photo while the next START is in the air', async () => {
  const dealer = (await dealing()) as Gated
  await advance(500)
  dealer.photoTaken(ok) // card 1's photo
  await advance(DEAL_GAP_MS + 10) // START 2 is out
  await dealer.stop()
  await advance(400) // card 1 settles again while card 2 is in the air
  expect(dealer.mayPhotograph?.()).toBe(false)
  await advance(COMPLETE[1])
  expect(dealer.mayPhotograph?.()).toBe(true) // card 2 landed: a hand may photograph it
})

test('7g: the stopped card never lands and is written off: nothing is owed, the new card is gated like any other', async () => {
  reset([[null, 0], COMPLETE, COMPLETE])
  const dealer = (createDealer as unknown as (o?: unknown) => Saver)() as Gated
  await dealer.connect()
  await flush()
  void dealer.start()
  await advance(300) // START 1 gets no COMPLETE
  await dealer.stop()
  void dealer.start() // waits for card 1, written off after 1 s
  await advance(1_100)
  expect(starts()).toBe(2)
  expect(dealer.mayPhotograph?.()).toBe(false) // card 2 is in the air; no photo is owed to card 1
  await advance(COMPLETE[1]) // card 2 lands
  dealer.photoTaken(ok) // card 2's own photo, not an owed one
  await advance(DEAL_GAP_MS + 10)
  expect(starts()).toBe(3)
  await dealer.stop()
})

test('7h: an owed photo expires after SAVE_WAIT_MS: a Start after that gates its first card normally', async () => {
  const dealer = (await dealing()) as Gated
  await advance(300)
  await dealer.stop()
  await advance(3_300) // card 1 landed, nobody photographed it, the debt ran out
  void dealer.start()
  await advance(0)
  expect(starts()).toBe(2)
  expect(dealer.mayPhotograph?.()).toBe(false)
  await dealer.stop()

  // a Start already waiting when the debt runs out pushes nothing onto a card that may be there, and says why
  for (const landed of [true, false]) { // the card was seen to land, or only something moved
    const sign = landed ? 'a landing' : 'movement'
    const held = (await dealing()) as Gated
    await advance(300)
    await held.stop()
    void held.start()
    await advance(265) // COMPLETE at 420, then the stand moves and no fire ever comes
    held.sighted?.(landed)
    await advance(SAVE_WAIT_MS_FOR_TEST + 100)
    expect.soft(`${starts()} pushes, ${read(held).state}, ${read(held).said}`, `${sign} with no photo`)
      .toBe(`1 pushes, stopped, ${SAID_NO_PHOTO}`)
    void held.start() // Start works again at once
    await advance(0)
    expect.soft(read(held).state, `Start after ${sign} with no photo`).toBe('dealing')
    await held.stop()
  }
})

test('7i: a waiting Start goes when the stopped push brought no card, and the card it deals counts for it', async () => {
  const dealer = (await dealing()) as Gated
  await advance(300)
  await dealer.stop()
  void dealer.start()
  await advance(120 + LANDING_WAIT_MS - 100) // COMPLETE at 420, and no sign of a card
  expect(starts(), 'pushed before the camera had its time to see the stopped card').toBe(1)
  await advance(200)
  expect(starts(), 'the Start was lost').toBe(2)
  await advance(420)
  expect(dealer.mayPhotograph?.()).toBe(true)
  dealer.photoTaken(ok)
  await advance(DEAL_GAP_MS + 10)
  expect(starts()).toBe(3)
  expect(read(dealer).cards, 'the card counted for the stopped run, not the new one').toBe(1)
  await dealer.stop()
})


type Entry = { t: number; at: number; event: string; detail?: string; card?: number }
type Log = { entries: Entry[]; dropped: number }
const logOf = (dealer: unknown): Log => (dealer as { log: () => Log }).log()
const lines = (dealer: unknown) => logOf(dealer).entries.map((e) => (e.detail === undefined ? e.event : `${e.event} ${e.detail}`))

test('the log starts at Connect and holds every write and reply, and the stop reason', async () => {
  const dealer = await connected(EMPTY_HOPPER)
  expect(lines(dealer)).toEqual(['connect', 'connected'])
  void dealer.start()
  await advance(20_000)
  const got = lines(dealer)
  expect(got.filter((l) => l === 'sent MOTOR:START')).toHaveLength(9)
  expect(got.filter((l) => l === 'reply MOTOR:COMPLETE')).toHaveLength(3)
  expect(got.slice(-2)).toEqual(['reply MOTOR:END', 'stop end'])
})

test('SYNTHETIC: a reply nothing awaits is still logged', async () => {
  const dealer = await connected(PACED_10)
  emit('MOTOR:CLEARED')
  expect(lines(dealer)).toContain('reply MOTOR:CLEARED')
})

for (const [reason, pairs, act] of [
  ['owner', PACED_10, async (d: Dealer) => void d.stop()],
  ['fault', [['MOTOR:ERROR', 100]] as Pair[], async () => {}],
  ['silence', [[null, 0]] as Pair[], async () => {}],
  ['lost', PACED_10, async () => disconnect()],
] as const) {
  test(`SYNTHETIC: a stop logs its reason: ${reason}`, async () => {
    const dealer = await connected([...pairs])
    void dealer.start()
    await advance(10)
    await act(dealer)
    await advance(6_000)
    expect(lines(dealer).filter((l) => l.startsWith('stop '))).toEqual([`stop ${reason}`])
  })
}

test('the log is bounded: the oldest entries go first and are counted', async () => {
  const dealer = await connected(PACED_10)
  for (let i = 0; i < DEALER_LOG_MAX; i += 1) emit('MOTOR:CLEARED')
  expect(logOf(dealer).entries).toHaveLength(DEALER_LOG_MAX)
  expect(logOf(dealer).dropped).toBe(2)
})

test('the trace file carries the dispenser log on the frame clock, with or without frames', () => {
  const log = { dropped: 0, entries: [{ t: 500, at: 0, event: 'connect' }, { t: 750, at: 250, event: 'connected' }] } as const
  const bare = JSON.parse(new MotionTrace({}, 'motion').toJSON(log)) as { frames: unknown[]; dispenser: Log }
  expect(bare.frames).toEqual([])
  expect(bare.dispenser.entries.map((e) => e.t)).toEqual([0, 250])
  const armed = new MotionTrace({}, 'motion')
  armed.record(1_000, 0, 0, 0, null, new Float32Array(4))
  const full = JSON.parse(armed.toJSON(log)) as { dispenser: Log }
  expect(full.dispenser.entries.map((e) => e.t)).toEqual([-500, -250])
  expect(full.dispenser.entries[1]?.at).toBe('1970-01-01T00:00:00.250Z')
})

test('two dealers on one page log share it: a new Capture visit keeps the earlier entries', async () => {
  reset(PACED_10)
  const log = createDealerLog()
  const first = createDealer({ log })
  await first.connect()
  await flush()
  void first.start()
  await advance(10)
  first.dispose()
  await advance(2_000)
  const second = createDealer({ log })
  expect(lines(second)).toContain('stop unmount')
  await second.connect()
  await flush()
  expect(lines(second).filter((l) => l === 'connect')).toHaveLength(2)
  second.dispose()
})

test('SYNTHETIC: a lost link is logged', async () => {
  const dealer = await connected(PACED_10)
  disconnect()
  await flush()
  expect(lines(dealer)).toContain('link-lost')
})

test('SYNTHETIC: a failed connect is logged', async () => {
  const realConnect = server.connect
  try {
    server.connect = async () => {
      throw new DOMException('no', 'NetworkError')
    }
    reset([])
    const failing = createDealer()
    await failing.connect()
    expect(lines(failing)).toEqual(['connect', 'connect-failed NetworkError'])
    expect(logOf(createDealer()).entries).toEqual([])
  } finally {
    server.connect = realConnect
  }
})

test('SYNTHETIC: a write that fails is logged', async () => {
  const dealer = await connected([])
  void dealer.start() // the fake rejects a START it does not expect
  await advance(10)
  expect(lines(dealer)).toContain('send-failed MOTOR:START')
  rig.rejected.length = 0
})

test('SYNTHETIC: a write queued behind the lost link is logged, and nothing goes out', async () => {
  const dealer = await connected(PACED_10, 100)
  void dealer.start()
  await advance(10) // the START is still in flight
  void dealer.stop() // STOP waits its turn behind it
  disconnect()
  await advance(500)
  expect(lines(dealer)).toContain('send-failed MOTOR:STOP')
  expect(rig.writes).toEqual(['MOTOR:START'])
})

test('SYNTHETIC: a photo no second send can save logs the dropped stop', async () => {
  const dealer = (await connected(PACED_10, 0, false)) as unknown as Dealer & {
    photoTaken: (save: () => Promise<unknown>, neverSaves: () => boolean) => Promise<unknown>
  }
  rig.saver = () => void dealer.photoTaken(() => Promise.reject(new Error('no')), () => true).catch(() => {})
  void dealer.start()
  await advance(5_000)
  expect(lines(dealer).filter((l) => l.startsWith('stop '))).toEqual(['stop dropped'])
})

test('SYNTHETIC: no photo after COMPLETE, a failed save and an unmount each log their reason', async () => {
  const stops = (d: unknown) => lines(d).filter((l) => l.startsWith('stop '))
  const silent = (await connected(PACED_10, 0, false)) as Saver
  rig.saver = () => void silent.mayPhotograph?.() // the card lands, and no photo is taken
  void silent.start()
  await advance(5_000)
  expect(stops(silent)).toEqual(['stop no-photo'])

  const failing = (await connected(PACED_10, 0, false)) as unknown as Dealer & {
    photoTaken: (save: () => Promise<unknown>) => Promise<unknown>
  }
  rig.saver = () => void failing.photoTaken(() => Promise.reject(new Error('no'))).catch(() => {})
  void failing.start()
  await advance(5_000)
  expect(stops(failing)).toEqual(['stop not-saved'])

  const left = (await connected(PACED_10)) as unknown as Dealer & { dispose: () => void }
  void left.start()
  await advance(10)
  left.dispose()
  await advance(2_000)
  expect(stops(left)).toEqual(['stop unmount'])
})

test('a file with no frames names no trigger', () => {
  const file = JSON.parse(new MotionTrace({}, 'motion').toJSON({ dropped: 0, entries: [] })) as { trigger?: string }
  expect(file.trigger).toBeUndefined()
})

/* ---- the camera has the last word, and the dispenser's small faults mend themselves ----
 * Manual mode: each START is answered by hand, at the times the two traces with a dispenser log show. The camera is
 * `mayPhotograph` then `photoTaken`, as the screen calls them for a card that landed. A shake is refused by the
 * trigger (`motion.spec.ts`), so the dealer never hears of one. */
type Marks = string[]
async function byHand(marks: Marks = []): Promise<Saver> {
  timers = []
  reset([])
  rig.manual = true
  const dealer = (createDealer as unknown as (o?: unknown) => Saver)({ onMark: (name: string) => marks.push(name) })
  await dealer.connect()
  await flush()
  void dealer.start()
  await advance(0)
  return dealer
}
/** Waits, a step at a time, for START number `n`. */
async function pushed(n: number, limit = 6_000): Promise<boolean> {
  for (let waited = 0; starts() < n && waited < limit; waited += 25) await advance(25)
  return starts() >= n
}
async function say(word: string, afterMs: number): Promise<void> {
  await advance(afterMs)
  emit(word)
  await flush()
}
/** The camera sees the card land `afterMs` from now. True when the dealer let it take the photo. */
async function lands(dealer: Saver, afterMs = 400): Promise<boolean> {
  await advance(afterMs)
  if (dealer.mayPhotograph?.() !== true) return false
  dealer.photoTaken(ok)
  await flush()
  return true
}
const heard = (dealer: unknown, marks: Marks) => [...marks, ...logOf(dealer).entries.map((e) => `${e.event} ${e.detail ?? ''}`)].join('\n')

test('CLEARED is not a fault: the push stays unanswered, no photo before COMPLETE, and dealing goes on', async () => {
  const dealer = await byHand()
  await say('MOTOR:CLEARED', 1_068) // the first trace: START 57,075 ms, CLEARED 58,143
  expect(read(dealer).state, 'CLEARED ended the run').toBe('dealing')
  expect(dealer.mayPhotograph?.(), 'a photo before COMPLETE is the card already on the stand').toBe(false)
  await advance(4_500) // past 5 s from START, inside 5 s from CLEARED
  expect(read(dealer).state, 'the silence clock did not start again at CLEARED').toBe('dealing')
  expect(starts(), 'a second push while one is unanswered').toBe(1)
  await say('MOTOR:COMPLETE', 0)
  expect(await lands(dealer), 'the landed card was refused').toBe(true)
  expect(await pushed(2, DEAL_GAP_MS + 10), 'dealing did not go on').toBe(true)
  // a known sequence too: CLEARED, CLEARED, END is one push that moved nothing
  await say('MOTOR:CLEARED', 500)
  await say('MOTOR:CLEARED', 700)
  await say('MOTOR:END', 300)
  expect(await pushed(3), 'no push after CLEARED, CLEARED, END').toBe(true)
  expect(read(dealer).cards).toBe(1)
  expect(rig.overlaps).toBe(0)
  await dealer.stop()
})

test('END is not proof of an empty hopper: a card sets the count back, and six in a row end the run', async () => {
  const marks: Marks = []
  const dealer = await byHand(marks)
  let n = 0
  for (const word of ['END', 'END', 'card', 'END', 'END', 'END', 'END', 'END', 'END']) {
    n += 1
    expect(await pushed(n), `push ${n} never went out`).toBe(true)
    if (word === 'END') await say('MOTOR:END', 540)
    else {
      await say('MOTOR:COMPLETE', 415)
      expect(await lands(dealer), 'the card after two ENDs was refused').toBe(true)
    }
  }
  await advance(10_000)
  expect(starts(), 'a push after six in a row moved nothing').toBe(9)
  expect(read(dealer).state).toBe('stopped')
  expect(read(dealer).said).toBe('Out of cards after 1')
  expect(heard(dealer, marks), 'the trace holds no word of a repeated push').toMatch(/repeat|retry|again/i)
})

test('Stop after an END ends it at once: the pushes the dealer makes by itself stop too', async () => {
  const dealer = await byHand()
  await say('MOTOR:END', 540)
  expect(read(dealer).state, 'one END ended the run').toBe('dealing')
  await dealer.stop()
  await advance(10_000)
  expect(starts()).toBe(1)
  expect(read(dealer).state).toBe('stopped')

  // Stop between the later tries, before the next of them has gone: nothing is pressed on, then or later
  const late = await byHand()
  await say('MOTOR:COMPLETE', 415)
  expect(await lands(late)).toBe(true)
  for (let n = 2; n <= 5; n += 1) {
    expect(await pushed(n), `push ${n} never went out`).toBe(true)
    await say('MOTOR:END', 540)
  }
  await advance(10)
  await late.stop()
  await advance(10_000)
  expect(starts(), 'a push after the Stop by hand').toBe(5)
  expect(read(late).state).toBe('stopped')
  expect(read(late).said).toBe('Stopped after 1 card')
  // a Start by hand then pushes once, and its tries begin again
  void late.start()
  await advance(40)
  expect(starts(), 'a try left over from before the Stop went out too').toBe(6)
  await say('MOTOR:END', 500)
  expect(await pushed(7), 'the new run did not try again after its first END').toBe(true)
  await late.stop()
})

/** How a run that dealt no card ends; a run that dealt cards says only their count. */
const SAID_OUT_OF_NONE = 'Out of cards after 0. Card on the stand? Pause motion, take it off, resume, then start.'

test('a COMPLETE with no landing is an empty push: it counts no card, and six end the run', async () => {
  const marks: Marks = []
  const dealer = await byHand(marks)
  let n = 0
  for (const ms of [793, 937, 1_222, 793, 937, 1_222]) { // the three COMPLETEs of the sitting that brought no card, twice
    n += 1
    expect(await pushed(n), `push ${n} never went out`).toBe(true)
    await say('MOTOR:COMPLETE', ms)
    await advance(600) // a photo follows COMPLETE by up to 591 ms: nothing is pushed before that
    expect(starts(), 'pushed before the camera had its time').toBe(n)
  }
  await advance(10_000)
  expect(starts()).toBe(6)
  expect(read(dealer).said, 'a run of no cards does not say what to do about a card on the stand').toBe(SAID_OUT_OF_NONE)
  expect(marks, 'a photo of a card that never landed').not.toContain('photo-taken')
  expect(heard(dealer, marks), 'the trace holds no word of an empty push').toMatch(/empty/i)
})

test('a stopped run owes no photo for a COMPLETE that brought no card', async () => {
  const marks: Marks = []
  const dealer = await byHand(marks)
  await say('MOTOR:COMPLETE', 1_222) // the second trace: START 75,980 ms, COMPLETE 77,202, no card
  await advance(2_154) // Stop at 79,356 ms
  await dealer.stop()
  await advance(478)
  void dealer.start()
  await advance(1_100) // past the settle time of a push that was still out at Stop
  await advance(600) // the first shake of the new run, before its COMPLETE
  expect(dealer.mayPhotograph?.(), 'the shake is saved as the stopped run\'s card').toBe(false)
  await dealer.stop()
})

/* A signal of the camera's that proves no card is still not proof that there is none: nothing is pushed on it. */
test('movement that may be a card holds the next push, after a COMPLETE whenever it came and after an END when it fired', async () => {
  for (const when of ['before COMPLETE', 'after COMPLETE', 'after the wait for a landing']) {
    const dealer = await byHand()
    await advance(300)
    if (when === 'before COMPLETE') dealer.sighted?.(false)
    await say('MOTOR:COMPLETE', 115)
    if (when !== 'before COMPLETE') {
      await advance(when === 'after COMPLETE' ? 200 : LANDING_WAIT_MS + 10) // the second lands inside DEAL_GAP_MS
      dealer.sighted?.(false)
    }
    await advance(10_000)
    expect.soft(`${starts()} pushes, ${read(dealer).cards} cards, ${read(dealer).said}`, `movement ${when}`).toBe(`1 pushes, 0 cards, ${SAID_NO_PHOTO}`)
  }
  // a card that is photographed already holds nothing: the same movement after it lets the next push go
  const dealer = await byHand()
  await say('MOTOR:COMPLETE', 415)
  expect(await lands(dealer)).toBe(true)
  dealer.sighted?.(false)
  expect(await pushed(2, DEAL_GAP_MS + 10), 'a photographed card held the next push').toBe(true)
  await dealer.stop()

  // after an END a fire is a card: with no photo for it, dealing stops and pushes nothing on it
  const fired = await byHand()
  await say('MOTOR:END', 415)
  await advance(10)
  expect(fired.mayPhotograph?.(), 'the fire after END was refused its photo').toBe(true)
  await advance(10_000)
  expect.soft(`${starts()} pushes, ${read(fired).said}`, 'a fire after END with no photo').toBe(`1 pushes, ${SAID_NO_PHOTO}`)

  // END says no card left the hopper: a jolt after it holds nothing, and neither does a press
  const jolts: Array<[string, (d: Saver) => void]> = [
    ['a jolt', (d) => d.sighted?.(false)],
    ['a press', (d) => expect(d.mayPhotograph?.(false), 'a press after END was let photograph').toBe(false)],
  ]
  for (const [what, act] of jolts) {
    const jolted = await byHand()
    await say('MOTOR:END', 415)
    await advance(10)
    act(jolted)
    expect.soft(await pushed(2, DEAL_GAP_MS + 10), `${what} after END held the next push`).toBe(true)
    await jolted.stop()
  }

  // the fire comes after an END while the card before it is still saving: it is photographed, and no START 3 yet
  const saving = await byHand()
  await say('MOTOR:COMPLETE', 415)
  await advance(400)
  expect(saving.mayPhotograph?.()).toBe(true)
  let answer = () => {}
  void saving.photoTaken(() => new Promise<void>((resolve) => { answer = resolve }))
  expect(await pushed(2, DEAL_GAP_MS + 10), 'push 2 never went out').toBe(true)
  await say('MOTOR:END', 540)
  expect(await lands(saving), 'the card that fired after END was refused').toBe(true)
  expect(read(saving).cards).toBe(2)
  await advance(1_000)
  expect(starts(), 'a push while the first photo is unsaved').toBe(2)
  answer()
  expect(await pushed(3, DEAL_GAP_MS + 10), 'dealing did not go on after the save').toBe(true)
  await saving.stop()
})

/** What the log says the camera made of each push, in order. */
const camera = (dealer: unknown) => logOf(dealer).entries.filter((e) => e.event === 'camera').map((e) => e.detail)

test('a fire the dealer refuses is no landing: END after it counts no card', async () => {
  const stopped = await byHand()
  await advance(100)
  await stopped.stop()
  expect(stopped.mayPhotograph?.()).toBe(false)
  await say('MOTOR:END', 100)
  expect.soft(read(stopped).said, 'a refused ask with the push out counted a card').toBe('Stopped after 0 cards')

  const dealer = await byHand()
  await advance(100)
  expect(dealer.mayPhotograph?.()).toBe(false) // a fire before COMPLETE
  dealer.watched?.(30, 'fire', false)
  for (let n = 1; n <= 6; n += 1) {
    expect(await pushed(n), `push ${n} never went out after the refused fire`).toBe(true)
    await say('MOTOR:END', 540)
  }
  await advance(10_000)
  expect(`${starts()} pushes, ${read(dealer).said}`).toBe(`6 pushes, ${SAID_OUT_OF_NONE}`)
  expect(camera(dealer)[0], 'the log calls an END push with a bare fire a landing').toBe('fired')

  // the same fire, and then a COMPLETE with no landing: the log must not say why the photo is missing with `landed`
  const paid = await byHand()
  await advance(100)
  expect(paid.mayPhotograph?.()).toBe(false)
  paid.watched?.(30, 'fire:rescued', false)
  await say('MOTOR:COMPLETE', 320)
  await advance(10_000)
  expect(`${read(paid).said} | camera ${camera(paid).join()}`).toBe(
    'Stopped: no photo came after the last card. Check the tray. | camera fired',
  )

  // a photographed card is `landed`, also when no later frame comes to say so
  for (const saw of [null, 'fire']) {
    const card = await byHand()
    await say('MOTOR:COMPLETE', 415)
    card.watched?.(30, saw, saw === null)
    expect(await lands(card)).toBe(true)
    expect(camera(card), `a photographed card, last judged ${saw ?? 'moving'}, is not logged as landed`).toEqual(['landed'])
    await card.stop()
  }
})

/* A push that was out at Stop owes a photo to a later run only for a card. The later run's asks are presses. */
test('a COMPLETE with no landing leaves a stopped run owed only for the wait for a landing', async () => {
  for (const stopAt of [100, 620]) { // Stop before the COMPLETE at 420 ms, and after it
    const dealer = await byHand()
    if (stopAt < 420) {
      await advance(stopAt)
      await dealer.stop()
      await say('MOTOR:COMPLETE', 420 - stopAt)
    } else {
      await say('MOTOR:COMPLETE', 420)
      await advance(stopAt - 420)
      await dealer.stop()
    }
    await advance(LANDING_WAIT_MS + 100)
    void dealer.start()
    await advance(0)
    expect.soft(dealer.mayPhotograph?.(false), `Stop at ${stopAt} ms: the debt outlived the wait, so a shake is saved as its card`).toBe(false)
    await dealer.stop()
  }
})

test('a card the camera sees land for a stopped run is owed its photo from that landing', async () => {
  // it lands after the COMPLETE, with the next run already begun
  const later = await byHand()
  await advance(100)
  await later.stop()
  void later.start()
  await say('MOTOR:COMPLETE', 320)
  await advance(LANDING_WAIT_MS - 100)
  later.sighted?.(true)
  await advance(2_500) // inside SAVE_WAIT_MS of the landing
  expect.soft(later.mayPhotograph?.(false), 'a landing after the COMPLETE did not keep the photo owed').toBe(true)
  await later.stop()

  // it lands before the COMPLETE, well after the Stop
  const early = await byHand()
  await advance(100)
  await early.stop()
  await advance(900)
  early.sighted?.(true)
  await say('MOTOR:COMPLETE', 0)
  void early.start()
  await advance(2_500)
  expect.soft(early.mayPhotograph?.(false), 'a landing before the COMPLETE did not keep the photo owed').toBe(true)
  await early.stop()
})

/* EVERY ORDER, THREE PUSHES DEEP, and every run of empty pushes again behind three ENDs, so the sixth is reached.
 * One word per push. A landed card is photographed once; a push that moved none saves nothing; never two pushes
 * unanswered; six empty in a row end the run. The words of `OVER` end a run, so they come last in an order. */
const ON = ['card', 'cleared', 'end', 'empty', 'late', 'seen-end', 'end-fire', 'restart'] as const
const OVER = ['fault', 'early', 'maybe', 'stop', 'silence', 'lost', 'unsaved'] as const
type Word = (typeof ON)[number] | (typeof OVER)[number]
/** The empty pushes in a row after `word`. */
const streakAfter = (streak: number, word: Word) =>
  word === 'end' || word === 'empty' ? streak + 1 : word === 'card' || word === 'cleared' || word === 'late' || word === 'seen-end' || word === 'end-fire' || word === 'restart' ? 0 : streak
const BEFORE: Word[][] = [[], ...ON.map((a) => [a]), ...ON.flatMap((a) => ON.map((b) => [a, b]))]
const SHORT: Word[][] = BEFORE.flatMap((head) => [...ON, ...OVER].map((last) => [...head, last]))
// a `late` or `end-fire` card comes after its push was read as empty: as the sixth empty one in a row the run is over first
const LONG: Word[][] = SHORT.filter((order) => order.slice(0, -1).every((w) => w === 'end' || w === 'empty'))
  .map((order): Word[] => ['end', 'end', 'end', ...order])
  .filter((order) => {
    const last = order.at(-1)
    return !((last === 'late' || last === 'end-fire') && order.slice(0, -1).reduce(streakAfter, 0) === 5)
  })
const ORDERS: Word[][] = [...SHORT, ...LONG]

/** Plays one order and names what went wrong, or null. */
async function play(order: Word[]): Promise<string | null> {
  const dealer = await byHand()
  let cards = 0
  let streak = 0
  let n = 0
  let over: Word | 'out' | null = null
  for (const word of order) {
    n += 1
    if (!(await pushed(n))) return `push ${n} never went out`
    if (word === 'end') await say('MOTOR:END', 540)
    else if (word === 'fault') await say('MOTOR:ERROR', 300)
    else if (word === 'silence') await advance(5_001)
    else if (word === 'lost') {
      disconnect()
      await flush()
    } else if (word === 'empty') {
      await say('MOTOR:COMPLETE', 937)
      await advance(600)
      if (starts() > n) return `push ${n}: pushed before the camera had its time`
    } else if (word === 'early' || word === 'maybe') {
      // `early`: a fire before COMPLETE. `maybe`: movement after it that is not proven to be no card.
      await advance(300)
      if (word === 'early') dealer.mayPhotograph?.()
      await say('MOTOR:COMPLETE', 115)
      if (word === 'maybe') {
        await advance(200)
        dealer.sighted?.(false)
      }
      await advance(10_000)
      if (starts() > n) return `push ${n}: a card was pushed on top of one with no photo`
      if (read(dealer).said !== SAID_NO_PHOTO) return `push ${n}: said "${read(dealer).said}", with no photo and no stop for it`
    } else if (word === 'late') {
      await say('MOTOR:COMPLETE', 415)
      await advance(LANDING_WAIT_MS + 10) // taken for empty, inside DEAL_GAP_MS of the next push
      dealer.sighted?.(true)
      await advance(DEAL_GAP_MS + 10) // no fire yet: the landing alone holds the next push
      if (starts() > n) return `push ${n}: a card was pushed on top of one that landed late`
      if (!(await lands(dealer, 10))) return `push ${n}: the late card's photo was refused`
      cards += 1
    } else if (word === 'end-fire') {
      // END, then the card fires with no landing before the next START
      await say('MOTOR:END', 415)
      if (!(await lands(dealer, 10))) return `push ${n}: the card that fired after END was refused`
      if (dealer.mayPhotograph?.() === true) return `push ${n}: a second photo of one card`
      cards += 1
    } else if (word === 'seen-end') {
      await advance(300)
      dealer.sighted?.(true)
      await say('MOTOR:END', 115)
      if (!(await lands(dealer))) return `push ${n}: the landed card's photo was refused after END`
      cards += 1
    } else if (word === 'stop' || word === 'restart') {
      // Stop with the push out, and for `restart` Start again: the card lands and is owed its photo
      await advance(100)
      void dealer.stop()
      if (word === 'restart') {
        await advance(50)
        void dealer.start()
      }
      await say('MOTOR:COMPLETE', 270)
      await advance(DEAL_GAP_MS + 10)
      if (starts() > n) return `push ${n}: a new run pushed before the stopped card was photographed`
      if (!(await lands(dealer))) return `push ${n}: the stopped card's photo was refused`
      // a press, since a fire here would be a signal on the new push; once stopped, a hand may photograph again
      if (word === 'restart' && dealer.mayPhotograph?.(false) === true) return `push ${n}: a second photo of one card`
      cards = word === 'restart' ? 0 : cards + 1 // a new run counts its own cards
    } else if (word === 'unsaved') {
      await say('MOTOR:COMPLETE', 415)
      await advance(400)
      if (dealer.mayPhotograph?.() !== true) return `push ${n}: the landed card's photo was refused`
      void dealer.photoTaken(() => Promise.reject(new Error('no'))).catch(() => {})
      await flush()
      cards += 1
    } else {
      if (word === 'cleared') {
        await say('MOTOR:CLEARED', 1_068)
        if (read(dealer).state !== 'dealing') return `push ${n}: CLEARED ended the run`
        if (starts() > n) return `push ${n}: pushed again while unanswered`
        await say('MOTOR:COMPLETE', 568)
      } else await say('MOTOR:COMPLETE', 415)
      if (!(await lands(dealer))) return `push ${n}: the landed card's photo was refused`
      if (dealer.mayPhotograph?.() === true) return `push ${n}: a second photo of one card`
      cards += 1
    }
    streak = streakAfter(streak, word)
    if ((OVER as readonly string[]).includes(word)) over = word
    else if (streak === 6) over = 'out'
    if (over !== null) break
  }
  if (over === null) {
    if (!(await pushed(n + 1))) return `no push ${n + 1}: the run ended by itself`
  } else {
    await advance(10_000)
    if (starts() !== n) return `a push after the run was over (${over})`
    if (read(dealer).state === 'dealing') return `still dealing after the run was over (${over})`
    const out = cards === 0 ? SAID_OUT_OF_NONE : `Out of cards after ${cards}`
    if (over === 'out' && read(dealer).said !== out) return `said "${read(dealer).said}"`
    if (over === 'unsaved' && !/not saved/i.test(read(dealer).said)) return `said "${read(dealer).said}"`
  }
  if (rig.overlaps > 0) return 'two pushes unanswered at once'
  if (read(dealer).cards !== cards) return `counts ${read(dealer).cards} cards, ${cards} landed`
  await dealer.stop()
  return null
}

test('every order of the dispenser\'s words, the camera\'s and the owner\'s, three pushes deep, keeps one card one photo', async () => {
  test.setTimeout(180_000) // a hang guard: the clock is the test's own
  const wrong: string[] = []
  for (const order of ORDERS) {
    const said = await play(order)
    if (said !== null) wrong.push(`${order.join(', ')}: ${said}`)
  }
  expect(ORDERS).toHaveLength(1192)
  expect(wrong).toEqual([])
})

/* HIS OWN RUNS OF PUSHES THAT BROUGHT NO CARD, from the three traces: the two of December 28 (UTC) and the one of
 * December 29. Each push is its replies, with their recorded delays. A run that a card ended is pushed through to
 * that card; a run that gave none for longer stops at its sixth push. */
type Said = ReadonlyArray<readonly [word: string, afterMs: number]>
const gaveEnd = (ms: number): Said => [['MOTOR:END', ms]]
const noCard = (ms: number): Said => [['MOTOR:COMPLETE', ms]]
const HIS_RUNS: ReadonlyArray<{ at: string; failed: Said[]; then: 'card' | 'stop' }> = [
  { at: 'Dec 28, one', failed: [gaveEnd(540)], then: 'card' },
  { at: 'Dec 29 21:17:15, two after a refill', failed: [gaveEnd(1_171), [['MOTOR:CLEARED', 577], ['MOTOR:COMPLETE', 571]]], then: 'card' },
  { at: 'Dec 29 21:25:25, three', failed: [gaveEnd(601), gaveEnd(596), gaveEnd(577)], then: 'card' },
  { at: 'Dec 29 21:25:33, two', failed: [gaveEnd(580), gaveEnd(573)], then: 'card' },
  {
    at: 'Dec 29 21:25:45, five',
    failed: [gaveEnd(578), gaveEnd(592), gaveEnd(593), gaveEnd(1_337), [['MOTOR:CLEARED', 1_107], ['MOTOR:END', 4]]],
    then: 'card',
  },
  { at: 'Dec 29 21:31:13, one', failed: [gaveEnd(1_138)], then: 'card' },
  { at: 'Dec 29 21:26:00, six', failed: [gaveEnd(617), gaveEnd(582), noCard(952), gaveEnd(633), gaveEnd(608), gaveEnd(590)], then: 'stop' },
  { at: 'Dec 29 21:35:14, ten', failed: [594, 586, 590, 601, 590, 577].map(gaveEnd), then: 'stop' },
]

test('his recorded runs of pushes with no card: the card after one to five is dealt, and six stop the run', async () => {
  const got: string[] = []
  const want: string[] = []
  for (const { at, failed, then } of HIS_RUNS) {
    const dealer = await byHand()
    await say('MOTOR:COMPLETE', 415)
    expect(await lands(dealer), `${at}: the first card was refused`).toBe(true)
    let went = 0
    for (const replies of failed) {
      if (!(await pushed(went + 2))) break
      went += 1
      for (const [word, ms] of replies) await say(word, ms)
    }
    if (then === 'card') {
      want.push(`${at}: 2 cards, dealing`)
      if (went === failed.length && (await pushed(went + 2))) {
        await say('MOTOR:COMPLETE', 440)
        await lands(dealer)
      }
      got.push(`${at}: ${read(dealer).cards} cards, ${read(dealer).state}`)
      await dealer.stop()
    } else {
      want.push(`${at}: 7 pushes, Out of cards after 1`)
      await advance(10_000)
      got.push(`${at}: ${starts()} pushes, ${read(dealer).said}`)
    }
  }
  expect(got).toEqual(want)
})

/* HOW LONG THE DEALER WAITS BEFORE IT TRIES AGAIN. The first tries go at once, as after a card. The last ones wait
 * 1 s, on weak evidence: a later trace measures both. */
test('the last tries after an empty push wait 1 s, the first ones and the push after a card do not', async () => {
  const dealer = await byHand()
  /** Milliseconds until the next START, or null when none goes. */
  const next = async (): Promise<number | null> => {
    const before = starts()
    for (let waited = 10; waited <= 3_000; waited += 10) {
      await advance(10)
      if (starts() > before) return waited
    }
    return null
  }
  await say('MOTOR:COMPLETE', 415)
  expect(await lands(dealer)).toBe(true)
  expect(await next(), 'the push after the first card').toBe(DEAL_GAP_MS)
  const tries: string[] = []
  for (let n = 1; n <= 5; n += 1) {
    await say('MOTOR:END', 540)
    const ms = await next()
    tries.push(ms === null ? 'none' : ms === DEAL_GAP_MS ? 'at-once' : ms >= 1_000 && ms <= 1_100 ? 'paused' : `${ms}ms`)
  }
  expect(tries.join(' '), 'the five tries are not at once first and after a 1 s pause last').toMatch(/^at-once( at-once)*( paused)+$/)
  await say('MOTOR:COMPLETE', 415)
  expect(await lands(dealer)).toBe(true)
  expect(await next(), 'the push after a card kept the pause').toBe(DEAL_GAP_MS)
  await dealer.stop()
})
