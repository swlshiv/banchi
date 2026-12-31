/* The browser's own lines for the Mac's log: presses, loads, slow inputs, freezes and errors.
 *
 * Lines wait in memory and go to `POST /app-log` every 10 s, or by beacon when the page hides. At most 500 wait, the
 * newest ones. Nothing of a password field is read. The demo sends nothing, and a browser under automation sends
 * nothing unless a spec sets `window.__bnPressLog` before the app loads.
 *
 * A PRESS COSTS THE SCREEN NOTHING IT CAN FEEL: no layout read, no storage and no request of its own. */

import { useEffect, useState } from 'react'

import { isEditableTarget } from './keys'
import { listenScreenKeys } from './kit/overlay'
import { beaconAppLog, postAppLog, watchRequests } from './server'
import { setWriteHold } from './writeLine'

declare global {
  interface Window {
    /** A spec's way to turn the log on in a browser under automation. */
    __bnPressLog?: boolean
  }
}

const SEND_MS = 10_000
const HELD_MAX = 500
/** Errors kept between two sends. The rest are counted. */
const ERRORS_MAX = 100
const PART_LINES = 200
const PART_BYTES = 64 * 1024
/** Under the server's 2 KB, which refuses a whole batch over one long line. */
const LINE_BYTES = 2000
const NAME_MAX = 80
const FREEZE_MS = 200
/** A multiple of 8, as the Event Timing API counts. */
const SLOW_INPUT_MS = 104
/** A request asked this soon after a press last waited for nothing is still that press's. */
const OWN_MS = 1000
/** A queued or debounced write asked this soon after a press is that press's. */
const WRITE_MS = 5000
/** A press still waiting after this long is sent as still waiting. Its end follows as a second line. */
const WAIT_MAX_MS = 60_000

type Kind = 'press' | 'load' | 'slow-input' | 'freeze' | 'error' | 'dropped'
type Fields = Record<string, string | number>
/** `framed`: its first frame is over, painted or not. `sentOpen`: its line went while it still waited. */
type Press = {
  waiting: number
  idleAt: number
  framed: boolean
  paint: number | null
  done: number | null
  sentOpen: boolean
}
type Line = { readonly kind: Kind; readonly at: number; readonly fields: Fields; readonly press?: Press }
type Part = { readonly lines: readonly Line[]; readonly body: string }

let on = false
let screen = ''
let screenKeys: ReadonlySet<string> = new Set()
const rowsOn = new Map<string, number>()
let held: Line[] = []
let errors = 0
let dropped = 0
let timer: number | null = null
let latest: Line | null = null
let unpainted: Line[] = []
let lastAnswer = 0
let slowUntil = 0
/** What this browser cannot report. It goes with the tab's first line, then is null. */
let cannot: string | null = null

const now = (): number => performance.now()

/** What waits for a frame. */
const framing = new Set<(painted: boolean) => void>()

/** Calls `run` after the next paint. A hidden page paints nothing and holds its frames until it is shown, so there
 *  `run` is called at once with `painted` false, and no line counts the time away. */
function afterPaint(run: (painted: boolean) => void): void {
  if (document.visibilityState === 'hidden') return run(false)
  // Its own function, so that each wait is one entry of the set.
  const end = (painted: boolean) => run(painted)
  framing.add(end)
  requestAnimationFrame(() => {
    if (framing.delete(end)) window.setTimeout(() => run(true), 0)
  })
}

/** The page is going out of sight: nothing that waits for a frame will get one. */
function endFrames(): void {
  for (const end of framing) {
    framing.delete(end)
    end(false)
  }
}

/** `text` in `length` characters at most, never ending inside a word. The server cuts secrets out of what it gets,
 *  and half of a code-card code matches no pattern there, so a word that the cut would split goes whole. */
function clip(text: string, length: number): string {
  if (text.length <= length) return text
  // One past the cut, so a word that ends on the cut stays.
  return text.slice(0, length + 1).replace(/(^|[\s,;/?&])[^\s,;/?&]*$/, '')
}

/* ---- the queue -------------------------------------------------------------------------------- */

function cap(): void {
  while (held.length > HELD_MAX) {
    held.shift()
    dropped += 1
  }
}

function schedule(): void {
  if (timer !== null) return
  timer = window.setTimeout(() => {
    timer = null
    void send('shown')
  }, SEND_MS)
}

function add(kind: Kind, fields: Fields, press?: Press, at = now()): Line {
  const line = { kind, at, fields: { screen, ...fields }, press }
  held.push(line)
  cap()
  schedule()
  return line
}

const bytesOf = new TextEncoder()
const bytes = (text: string): number => bytesOf.encode(text).length

/** A line as it goes over the wire: its age, and no longer than the server takes. */
function written(line: Line, sentAt: number): string {
  const body: Fields = { kind: line.kind, age: Math.max(0, Math.round(sentAt - line.at)), ...line.fields }
  if (line.press?.paint != null) body.paint = Math.round(line.press.paint)
  // A press sent while it still waits says how long it has waited, in place of `done`.
  if (line.press !== undefined && line.press.waiting > 0) body.waiting = Math.max(0, Math.round(sentAt - line.at))
  else if (line.press?.done != null) body.done = Math.round(line.press.done)
  let text = JSON.stringify(body)
  while (bytes(text) > LINE_BYTES) {
    let longest = ''
    let length = 0
    for (const [name, value] of Object.entries(body)) {
      if (typeof value === 'string' && value.length > length) [longest, length] = [name, value.length]
    }
    if (length === 0) break
    body[longest] = clip(body[longest] as string, Math.floor(length / 2))
    text = JSON.stringify(body)
  }
  return text
}

/** The batches `lines` go in: 200 lines and 64 KB each at most. */
function partsOf(lines: readonly Line[], sentAt: number): Part[] {
  const parts: Part[] = []
  let of: Line[] = []
  let texts: string[] = []
  let size = 0
  const close = () => {
    if (of.length > 0) parts.push({ lines: of, body: `{"lines":[${texts.join(',')}]}` })
    of = []
    texts = []
    size = '{"lines":[]}'.length
  }
  close()
  for (const line of lines) {
    const text = written(line, sentAt)
    const length = bytes(text) + 1
    if (of.length === PART_LINES || size + length > PART_BYTES) close()
    of.push(line)
    texts.push(text)
    size += length
  }
  close()
  return parts
}

/** Lines that did not reach the server wait for the next send, ahead of the newer ones. */
function putBack(parts: readonly Part[]): void {
  const back = parts.flatMap((part) => part.lines)
  // A press that ended while its batch was out is back in the queue already.
  held = [...back, ...held.filter((line) => !back.includes(line))]
  cap()
  schedule()
}

function beacon(body: string): boolean {
  try {
    return beaconAppLog(body)
  } catch {
    return false
  }
}

async function posted(body: string): Promise<boolean> {
  try {
    // A batch the server refuses (4xx) would be refused again, so it is let go.
    return (await postAppLog(body)) < 500
  } catch {
    return false
  }
}

/** Send what waits. A press still unframed or unanswered waits for a later send. A `hidden` page sends by beacon
 *  and keeps those presses, since it may be shown again. A page that is `left` sends them all. */
async function send(page: 'shown' | 'hidden' | 'left'): Promise<void> {
  const t = now()
  const ready: Line[] = []
  const waits: Line[] = []
  for (const line of held) {
    const press = line.press
    const open = press !== undefined && (!press.framed || press.waiting > 0)
    if (page !== 'left' && open && t - line.at < WAIT_MAX_MS) waits.push(line)
    else ready.push(line)
  }
  for (const { press } of ready) if (press !== undefined && press.waiting > 0) press.sentOpen = true
  held = waits
  errors = 0
  if (dropped > 0) ready.push({ kind: 'dropped', at: t, fields: { screen, dropped } })
  dropped = 0
  if (held.length > 0) schedule()
  const first = ready[0]
  if (first === undefined) return
  if (cannot !== null) {
    ready[0] = { ...first, fields: { ...first.fields, cannot } }
    cannot = null
  }
  const parts = partsOf(ready, t)
  for (const [at, part] of parts.entries()) {
    // One at a time: the server takes one batch at a time.
    const sent = page === 'shown' ? await posted(part.body) : beacon(part.body)
    if (!sent) {
      putBack(parts.slice(at))
      return
    }
  }
}

/* ---- presses ---------------------------------------------------------------------------------- */

function painted(shown: boolean): void {
  const t = now()
  for (const line of unpainted.splice(0)) {
    const press = line.press as Press
    press.framed = true
    if (!shown) continue
    press.paint = t - line.at
    if (press.waiting === 0 && press.done === null) press.done = press.paint
  }
}

function pressed(fields: Fields): void {
  const at = now()
  latest = add('press', fields, { waiting: 0, idleAt: at, framed: false, paint: null, done: null, sentOpen: false }, at)
  if (unpainted.push(latest) === 1) afterPaint(painted)
}

/** One thing the latest press now waits for. Answers its end, or null where that press is long over. */
function waitFor(write: boolean): (() => void) | null {
  const line = latest
  const press = line?.press
  if (line === null || press === undefined) return null
  const t = now()
  if (press.waiting === 0 && t - press.idleAt > OWN_MS && !(write && t - line.at < WRITE_MS)) return null
  press.waiting += 1
  return () =>
    afterPaint(() => {
      press.waiting -= 1
      press.idleAt = now()
      press.done = press.idleAt - line.at
      if (press.waiting > 0 || !press.sentOpen) return
      // Its line has gone as still waiting. It goes again with its end.
      press.sentOpen = false
      if (!held.includes(line)) held.push(line)
      cap()
      schedule()
    })
}

const CONTROL =
  'button,a[href],input,select,textarea,summary,label,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="switch"],[role="checkbox"],[role="radio"],[role="combobox"]'
/** Text that is not the control's name: hidden, or what a field holds. */
const UNREAD_TEXT = '[aria-hidden="true"],[hidden],textarea,select'

/** The words a person sees in `el`. It reads no layout, and stops once a name is full. */
function wordsIn(el: Element): string {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let words = ''
  for (let node = walk.nextNode(); node !== null && words.length < NAME_MAX; node = walk.nextNode()) {
    const skipped = node.parentElement?.closest(UNREAD_TEXT)
    if (skipped != null && el.contains(skipped)) continue
    words = `${words} ${node.nodeValue ?? ''}`.replace(/\s+/g, ' ').trim()
  }
  return words
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
const isField = (el: unknown): el is Field =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement

/** The name a person knows a control by: its label, else its words, else its title, else its tag and classes. */
function controlName(el: Element): string {
  const name =
    el.getAttribute('aria-label')?.trim() ||
    (isField(el) ? [...(el.labels ?? [])].map(wordsIn).join(' ') : wordsIn(el)) ||
    el.getAttribute('title')?.trim() ||
    // Apart, so that a long list loses whole classes at the cut.
    [el.tagName.toLowerCase(), ...el.classList].join(' .')
  return clip(name, NAME_MAX)
}

const POSITIONS = ['data-position', 'data-copy-key', 'data-cell', 'data-sale']

/** The control's name, and the card position where it stands on one. */
function named(el: Element): Fields {
  const spot = el.closest(POSITIONS.map((name) => `[${name}]`).join(','))
  const position = POSITIONS.map((name) => spot?.getAttribute(name)).find((value) => value != null && value !== '')
  return position == null ? { control: controlName(el) } : { control: controlName(el), position: clip(position, NAME_MAX) }
}

function clicked(event: Event): void {
  const hit = event.target
  if (!(hit instanceof Element)) return
  const el = hit.closest(CONTROL) ?? hit
  // A label's click is followed by its control's own.
  if (el instanceof HTMLLabelElement && el.control !== null) return
  // A button that opens the file picker is the press, and it is logged.
  if (el instanceof HTMLInputElement && el.type === 'file' && !event.isTrusted) return
  pressed(named(el))
}

/* ---- fields: the value once, when it is committed --------------------------------------------- */

const VALUE_INPUTS = new Set(['text', 'search', 'number', 'tel', 'email', 'url'])
const committed = new WeakMap<Element, string>()

/** A field whose value may be logged. Never a password field. */
function holdsValue(el: unknown): el is Field {
  if (el instanceof HTMLInputElement) return VALUE_INPUTS.has(el.type) && !el.autocomplete.includes('password')
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
}

function focused(event: Event): void {
  if (holdsValue(event.target)) committed.set(event.target, event.target.value)
}

function commit(el: EventTarget | null): void {
  if (!holdsValue(el) || el.value === (committed.get(el) ?? '')) return
  committed.set(el, el.value)
  pressed({ ...named(el), value: clip(el.value, 500) })
}

const blurred = (event: Event): void => commit(event.target)

/* ---- keys ------------------------------------------------------------------------------------- */

const ALWAYS_KEYS = new Set(['Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

/** The keyboard sheet's caps, as `KeyboardEvent.key` in lower case. Any other cap is its own key. */
const CAPS: Record<string, string> = {
  '↵': 'enter', '⇧↵': 'enter', esc: 'escape', '←': 'arrowleft', '→': 'arrowright', '↑': 'arrowup', '↓': 'arrowdown',
  pgup: 'pageup', pgdn: 'pagedown', space: ' ',
}

/** The screen on show, and the caps of its own keys. */
export function namePressScreen(of: string, caps: readonly string[]): void {
  screen = of
  screenKeys = new Set(caps.map((cap) => CAPS[cap.toLowerCase()] ?? cap.toLowerCase()))
}

function keyed(event: KeyboardEvent): void {
  const key = event.key
  if (event.isComposing) return
  const own = !event.metaKey && !event.ctrlKey && !isEditableTarget(event.target) && screenKeys.has(key.toLowerCase())
  if (!own && !ALWAYS_KEYS.has(key)) return
  if (key === 'Enter' && event.target instanceof HTMLInputElement) commit(event.target)
  const chord = `${event.metaKey ? 'Cmd+' : ''}${event.ctrlKey ? 'Ctrl+' : ''}`
  pressed({ control: `${chord}${key === ' ' ? 'Space' : key}` })
}

/* ---- loads ------------------------------------------------------------------------------------ */

/** A list screen's one load line, once its rows are known: all of them, `net` from the screen's mount to its last
 *  answer, and `draw` from there to the paint. `rows` is null until the list is read. */
export function useLoadLog(of: string, rows: number | null): void {
  const [began] = useState(now)
  const [said] = useState(() => ({ done: false }))
  useEffect(() => {
    if (!on || rows === null) return
    rowsOn.set(of, rows)
    if (said.done) return
    said.done = true
    const answered = Math.max(lastAnswer, began)
    afterPaint((painted) => {
      // A hidden page drew nothing, so its load has no draw time.
      const draw = painted ? { draw: Math.round(now() - answered) } : {}
      add('load', { screen: of, rows, net: Math.round(answered - began), ...draw })
    })
  }, [of, rows, began, said])
}

/* ---- errors ----------------------------------------------------------------------------------- */

/** The top frames of a stack, as Chrome (`at`) or Safari (`@`) writes them. */
const framesOf = (stack: string): string =>
  stack.split('\n').filter((line) => /^\s*at |@/.test(line)).slice(0, 5).join('\n')

function fault(message: string, stack = '', path = window.location.hash.slice(1) || '/'): void {
  if (errors >= ERRORS_MAX) {
    dropped += 1
    schedule()
    return
  }
  errors += 1
  const build = document.querySelector<HTMLMetaElement>('meta[name="banchi-build"]')?.content ?? ''
  add('error', {
    message: clip(message, 500),
    path: clip(path, 300),
    ...(framesOf(stack) === '' ? {} : { stack: clip(framesOf(stack), 600) }),
    ...(build === '' ? {} : { build }),
  })
}

const thrown = (error: unknown): void =>
  error instanceof Error ? fault(`${error.name}: ${error.message}`, error.stack) : fault(String(error))

/** A screen that stopped (`App.tsx`'s boundary). */
export function logCrash(error: unknown): void {
  if (on) thrown(error)
}

function uncaught(event: ErrorEvent): void {
  if (event.error != null) thrown(event.error)
  // The browser's own note that a resize took two frames is no error of the app.
  else if (!event.message.startsWith('ResizeObserver loop')) fault(event.message)
}

const rejected = (event: PromiseRejectionEvent): void => thrown(event.reason)

/* ---- freezes and slow input ------------------------------------------------------------------- */

function observe(): void {
  const can = PerformanceObserver.supportedEntryTypes
  const lacks: string[] = []
  if (can.includes('long-animation-frame')) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration <= FREEZE_MS) continue
        const rows = rowsOn.get(screen)
        add('freeze', { ms: Math.round(entry.duration), ...(rows === undefined ? {} : { rows }) })
      }
    }).observe({ type: 'long-animation-frame' })
  } else lacks.push('freezes')
  if (can.includes('event')) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        if (entry.name !== 'keydown' && entry.name !== 'input') continue
        // An event that was already waiting while a slow one ran is the same stall.
        if (entry.startTime < slowUntil) continue
        slowUntil = entry.startTime + entry.duration
        const field = entry.target instanceof Element ? controlName(entry.target) : ''
        add('slow-input', { field, ms: Math.round(entry.duration) })
      }
    }).observe({ type: 'event', durationThreshold: SLOW_INPUT_MS } as PerformanceObserverInit)
  } else lacks.push('slow input')
  if (lacks.length > 0) cannot = lacks.join(' or ')
}

/* ---- the start -------------------------------------------------------------------------------- */

/** `main.tsx` calls it once, before the app mounts, so its listeners hear a press first. */
export function startPressLog(): void {
  if (__BN_DEMO__) return
  if (navigator.webdriver && window.__bnPressLog !== true) return
  on = true
  window.addEventListener('click', clicked, true)
  listenScreenKeys(keyed, { capture: true, inFields: true, withModifiers: true, underLayers: true })
  window.addEventListener('focusin', focused, true)
  window.addEventListener('focusout', blurred, true)
  window.addEventListener('error', uncaught)
  window.addEventListener('unhandledrejection', rejected)
  window.addEventListener('pagehide', () => {
    endFrames()
    void send('left')
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return
    endFrames()
    void send('hidden')
  })
  watchRequests({
    asked: (path, write) => {
      // The shell asks for the status on its own, so it is no press's and no screen's load.
      if (path === '/status') return null
      const ended = waitFor(write)
      return () => {
        lastAnswer = now()
        ended?.()
      }
    },
    unanswered: (method, path) => fault(`${method} got no answer`, '', path),
  })
  setWriteHold(() => waitFor(true))
  observe()
}
