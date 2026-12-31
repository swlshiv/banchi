import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { Icon, type IconName } from './Icon'
import { IconButton } from './index'

/* One toast stack for the whole product. Any screen may call toast(); the shell renders
   <Toaster/> once. Receipts carry an undo; status toasts expire; refusals stay until dismissed. */

export type ToastKind = 'receipt' | 'status' | 'ok' | 'refusal'
export type Toast = {
  readonly id: number
  readonly kind: ToastKind
  readonly title: ReactNode
  readonly body?: string
  readonly icon?: IconName
  /** A refusal toast is amber; `danger` makes it red for a real fault (`server.ts:failureTone`). */
  readonly tone?: 'warn' | 'danger'
  readonly ttlMs: number
  readonly action?: { readonly label: string; readonly kbd?: string; readonly onPress: () => void }
  /** The action is spent (`clearToastAction`): its label still takes its box, hidden, so the toast keeps its size. */
  readonly spent?: boolean
  /** Dismissed and folding away; gone from the list one beat later. */
  readonly leaving?: boolean
  /** Stands in the box that a pressed toast left (`emptiedBox`): it holds that box's height, and stands apart if that
   *  one did. It keeps both in the corner, so no toast above it falls. Over a dialog they go when the stack is placed
   *  anew (`dropFaded`). */
  readonly inPlace?: { readonly height: number; readonly apart: boolean }
  /** Under the body, inside the text column: a `ToastLine`, with presses of its own that do not
   *  dismiss the toast (`ToastPress`). */
  readonly extra?: ReactNode
  /** A press inside `extra` is running: the fade waits (`holdToast`). */
  readonly held?: boolean
  /** The fade of the oldest past five never takes it, and it is not counted in the five: it stays until
   *  it is pressed or dismissed. */
  readonly keep?: boolean
  /** Counts the clock's restarts, so the drain bar starts over with it. */
  readonly run?: number
  /** Names the trouble or the act this toast says, for another place that would say it too (`useSaidByToast`), and for
   *  the toast that takes its place (`toastOnce`). */
  readonly about?: string
  /** The toast went and nothing follows it. The kit calls it on the X and on the fade past five, after it dismisses the
   *  toast, and not on a press of its action: whoever handles that press calls it when the press sends nothing. A toast
   *  it posts waits for the fade (`afterFade`). */
  readonly onLost?: () => void
}
type ToastInput = Omit<Toast, 'id' | 'ttlMs' | 'leaving' | 'inPlace' | 'held' | 'run'> & { readonly ttlMs?: number }
/** How long a dismissed toast takes to fade — kit.css's `bn-toast-out` (--bn-t). */
const LEAVE_MS = 220

type Listener = (toasts: readonly Toast[]) => void
const listeners = new Set<Listener>()
let toasts: readonly Toast[] = []
let nextId = 1
/** Each standing toast's fade timer, by id. */
const clocks = new Map<number, number>()
/** The toasts a person has pressed: only their places take the next presses (`usePressGuards`). */
const pressed = new Set<number>()
/** The presses that a toast answers. Every other action opens something and posts none. */
const ANSWERED_PRESSES: readonly string[] = ['Undo', 'Try Again']
/** How long the pressed toast's box waits for that answer. A toast that comes later answers nothing. */
const ANSWER_MS = 10_000
/** The pressed toast whose answer is still to come, until the next toast arrives. */
let answered: { readonly id: number; readonly until: number } | undefined

function startClock(id: number, ttlMs: number): void {
  window.clearTimeout(clocks.get(id))
  clocks.delete(id)
  if (ttlMs <= 0) return
  clocks.set(
    id,
    window.setTimeout(() => {
      /* Gone by itself: no second press of the same hand is coming. */
      pressed.delete(id)
      dismissToast(id)
    }, ttlMs),
  )
}

function emit(): void {
  for (const listener of listeners) listener(toasts)
}

/** Each takes the focus off a message that is about to go: the overlay layer that keeps focus inside it. */
const focusTakers = new Set<() => void>()

export function onMessageFocusLost(take: () => void): () => void {
  focusTakers.add(take)
  return () => void focusTakers.delete(take)
}

function takeFocus(): void {
  for (const take of focusTakers) take()
}

/** Called before a toast, or one of its presses, goes: focus on it would drop to the page behind an open layer. */
function giveFocusBack(id: number, press = '*'): void {
  const at = document.activeElement
  if (at?.matches(press) && at.closest(`.bn-toast[data-toast="${id}"]`) !== null) takeFocus()
}

/** The dismissed toasts whose fade has run. */
const faded = new Set<number>()

/** Closes the open "What the server said" of a message that leaves, so its box holds none of the height that those
 *  words added. */
function closeWords(message: Element): void {
  for (const words of message.querySelectorAll<HTMLDetailsElement>('.bn-said[open]')) words.open = false
}

/** A dismissed toast fades and keeps its box, with its words closed (`closeWords`). The boxes go
 *  together, once every toast in the stack has faded. A kept toast may stand for hours, so while one does, the
 *  faded toasts newer than every standing one go too: they are past it in the stack, so it does not move. Over a
 *  dialog the boxes also go when the stack is placed anew (`dropFaded`). The box that a pressed action left goes to
 *  the toast that answers it (`emptiedBox`). */
export function dismissToast(id: number): void {
  const hit = toasts.find((t) => t.id === id)
  if (hit === undefined || hit.leaving) return
  giveFocusBack(id)
  window.clearTimeout(clocks.get(id))
  clocks.delete(id)
  toasts = toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t))
  emit()
  window.setTimeout(() => {
    faded.add(id)
    let end = toasts.length
    if (toasts.every((t) => t.leaving)) end = 0
    else if (toasts.some((t) => t.keep === true && !t.leaving)) {
      while (end > 0 && faded.has(toasts[end - 1]!.id)) end -= 1
    }
    if (end === toasts.length) return
    for (const gone of toasts.slice(end)) faded.delete(gone.id)
    toasts = toasts.slice(0, end)
    emit()
  }, LEAVE_MS)
}

/** A faded toast keeps its box, and an answer holds the height of the box it took, so that no standing toast moves.
 *  Over a dialog the stack is placed anew when a toast arrives or the dialog on top changes, so both go then: they would
 *  lift the standing toasts over more of it. False when there was neither. */
function dropFaded(): boolean {
  if (!toasts.some((t) => faded.has(t.id) || t.inPlace !== undefined)) return false
  const kept = toasts.filter((t) => !faded.has(t.id))
  for (const t of toasts) faded.delete(t.id)
  toasts = kept.map((t) => (t.inPlace === undefined ? t : { ...t, inPlace: undefined }))
  return true
}

/** Runs `run` once a toast dismissed before this call has faded, so a toast it posts takes the box that one left. */
export function afterFade(run: () => void): void {
  window.setTimeout(run, LEAVE_MS)
}

/** A box's laid-out height, to the layout's own 1/64 px and without the fade's scale. `offsetHeight` is a whole number,
 *  which would hold an answer a fraction taller than the box it took. */
function heightOf(el: Element): number {
  return Math.round(parseFloat(getComputedStyle(el).height) * 64) / 64
}

/** Where the next toast stands instead of at the end: the box of the toast whose action was just pressed, so the answer
 *  moves no other toast. None where that box is gone, or a standing toast is drawn over it, which would hide the answer.
 *  A new "Undo" is no answer, and the newest one must stay last (`pressUndoToast`). */
function emptiedBox(input: ToastInput): { readonly at: number; readonly inPlace: NonNullable<Toast['inPlace']> } | undefined {
  if (answered === undefined || Date.now() > answered.until || input.action?.label === 'Undo') return
  const { id } = answered
  const at = toasts.findIndex((t) => t.id === id && t.leaving)
  if (at === -1) return
  const drawn = [...(document.querySelector('.bn-toasts')?.children ?? [])] as HTMLElement[]
  const left = drawn[at]
  if (left === undefined) return
  const box = left.getBoundingClientRect()
  const covered = drawn.slice(at + 1).some((el) => !el.matches('[data-leaving]') && crosses(box, el.getBoundingClientRect()))
  return covered ? undefined : { at, inPlace: { height: heightOf(left), apart: left.hasAttribute('data-apart') } }
}

/** How long a toast of each kind stands where its caller names no time. */
const ttlOf = (kind: ToastKind): number => (kind === 'receipt' ? 20000 : kind === 'refusal' ? 0 : 5000)

export function toast(input: ToastInput): number {
  const id = nextId++
  const ttlMs = input.ttlMs ?? ttlOf(input.kind)
  const place = emptiedBox(input)
  const next: Toast = { ...input, id, ttlMs, inPlace: place?.inPlace }
  answered = undefined
  if (place !== undefined) {
    toasts = toasts.map((t, at) => (at === place.at ? next : t))
  } else {
    if (panelOnTop !== null) dropFaded()
    toasts = [...toasts, next]
  }
  emit()
  /* Past five standing toasts the oldest fades, like a dismissed one: it never leaves the stack under the others. */
  const standing = toasts.filter((t) => !t.leaving && t.keep !== true)
  if (standing.length > 5) {
    const oldest = standing.reduce((first, t) => (t.id < first.id ? t : first))
    dismissToast(oldest.id)
    oldest.onLost?.()
  }
  startClock(id, ttlMs)
  return id
}

/** One toast for one thing: the newest standing toast about it is taken over where it stands, coming in anew with its
 *  time started over, so a repeated press is answered and no second copy piles up. Every older one about it goes, since
 *  these are the newer words. A toast of another kind takes that kind's time, and holds the height of the box it took,
 *  so no toast above it falls. A new "Undo" must stand last (`pressUndoToast`): where another toast stands after the one
 *  it would take, that one goes too and the new toast is posted at the end. A refusal that offers no Undo leaves a
 *  receipt standing: what the receipt says was done still stands, and its Undo may be the only one on screen. */
export function toastOnce(input: ToastInput & { readonly about: string }): number {
  const sparesReceipt = input.kind === 'refusal' && input.action?.label !== 'Undo'
  const said = toasts.filter((t) => !t.leaving && t.about === input.about && !(sparesReceipt && t.kind === 'receipt'))
  const newest = said.at(-1)
  const buried = input.action?.label === 'Undo' && newest !== undefined && toasts.slice(toasts.indexOf(newest) + 1).some((t) => !t.leaving)
  const old = buried ? undefined : newest
  for (const t of said) if (t !== old) dismissToast(t.id)
  if (old === undefined) return toast(input)
  const id = nextId++
  const anew = input.kind !== old.kind
  const ttlMs = input.ttlMs ?? (anew ? ttlOf(input.kind) : old.ttlMs)
  const drawn = anew ? document.querySelector('.bn-toasts')?.children[toasts.indexOf(old)] : undefined
  /* The focus goes first: the words close before the box is measured, and would take it with them. */
  giveFocusBack(old.id)
  if (drawn !== undefined) closeWords(drawn)
  const inPlace = drawn === undefined ? old.inPlace : { height: heightOf(drawn), apart: drawn.hasAttribute('data-apart') }
  window.clearTimeout(clocks.get(old.id))
  clocks.delete(old.id)
  toasts = toasts.map((t) => (t.id === old.id ? { ...input, id, ttlMs, inPlace } : t))
  emit()
  startClock(id, ttlMs)
  return id
}

/** Whether a toast still stands: not dismissed, and not faded. */
export function toastStands(id: number): boolean {
  return toasts.some((t) => t.id === id && !t.leaving)
}

/** A press on a toast's action: it runs, and the toast goes. A toast that is already going takes no second press:
 *  its button keeps the keyboard's focus while it fades. */
function pressToastAction(t: Toast): void {
  if (!toastStands(t.id)) return
  pressed.add(t.id)
  /* Set before the press runs, so a toast that the press posts at once uses it up. */
  if (t.action !== undefined && ANSWERED_PRESSES.includes(t.action.label)) answered = { id: t.id, until: Date.now() + ANSWER_MS }
  t.action?.onPress()
  dismissToast(t.id)
}

/** Presses the newest "Undo" a toast on screen still offers. False when none does. */
export function pressUndoToast(): boolean {
  const offer = [...toasts].reverse().find((t) => !t.leaving && !t.spent && t.action?.label === 'Undo')
  if (offer === undefined) return false
  pressToastAction(offer)
  return true
}

/** A press inside the toast is running: its fade waits, and starts over in full once the press
 *  is let go, so the answer is read for as long as a receipt is. */
export function holdToast(id: number, held: boolean): void {
  const hit = toasts.find((t) => t.id === id)
  if (hit === undefined || hit.leaving || (hit.held ?? false) === held) return
  toasts = toasts.map((t) => (t.id === id ? { ...t, held, run: held ? t.run : (t.run ?? 0) + 1 } : t))
  emit()
  if (held) {
    window.clearTimeout(clocks.get(id))
    clocks.delete(id)
  } else startClock(id, hit.ttlMs)
}

/** Take the action off a standing toast (a receipt whose Undo is no longer the newest write's): the toast stays,
 *  its control goes so no press is left that does nothing, and its label keeps the box, hidden (D313). */
export function clearToastAction(id: number): void {
  const hit = toasts.find((t) => t.id === id)
  if (hit === undefined || hit.leaving || hit.action === undefined || hit.spent === true) return
  giveFocusBack(id, '.bn-toast > button.bn-toast-action')
  toasts = toasts.map((t) => (t.id === id ? { ...t, spent: true } : t))
  emit()
}

export function useToasts(): readonly Toast[] {
  const [list, setList] = useState<readonly Toast[]>(toasts)
  useEffect(() => {
    listeners.add(setList)
    return () => {
      listeners.delete(setList)
    }
  }, [])
  return list
}

/** Whether a standing toast says `about`, so one trouble is said once. */
export function useSaidByToast(about: string): boolean {
  const [said, setSaid] = useState(false)
  useEffect(() => {
    const listen: Listener = (list) => setSaid(list.some((t) => !t.leaving && t.about === about))
    listen(toasts)
    listeners.add(listen)
    return () => {
      listeners.delete(listen)
    }
  }, [about])
  return said
}

/** A press inside a toast's text. It never dismisses the toast; while `busy` its words go clear
 *  and a ring turns in its place, so the button keeps its box (D313). */
export function ToastPress({ busy = false, onPress, children }: { readonly busy?: boolean; readonly onPress: () => void; readonly children: ReactNode }) {
  return (
    <button type="button" className="bn-toast-action" data-busy={busy ? 'true' : undefined} aria-busy={busy || undefined} onClick={busy ? undefined : onPress}>
      {children}
    </button>
  )
}

export type ToastLineState = {
  readonly tone?: 'ok' | 'warn' | 'danger' | 'info'
  readonly icon?: IconName
  readonly text: ReactNode
  readonly press?: ReactNode
}

/** A line inside a toast that changes in place. Every state sits in one grid cell and only
 *  `current` shows, so the toast has its tallest state's box from the first paint and nothing
 *  under it moves when the words change (D313). `press` is one press under every state: the same
 *  element throughout, so a press begun while one state shows still lands when another does. */
export function ToastLine({ current, states, press }: { readonly current: string; readonly states: Readonly<Record<string, ToastLineState>>; readonly press?: ReactNode }) {
  const line = useRef<HTMLDivElement>(null)
  /* A PRESS THAT THE LINE HIDES HANDS ITS FOCUS BACK, as a message that goes does. Read before the paint, while the
     hidden press still holds it. */
  useLayoutEffect(() => {
    const at = document.activeElement
    if (at !== null && line.current?.contains(at) && at.closest('.bn-toast-line-state[data-off]') !== null) takeFocus()
  }, [current])
  return (
    <div ref={line} className="bn-toast-line">
      {Object.entries(states).map(([key, state]) => (
        <div key={key} className="bn-toast-line-state" data-tone={state.tone} data-off={key === current ? undefined : 'true'} aria-hidden={key === current ? undefined : true}>
          <span className="bn-toast-line-text">
            {state.icon ? <Icon name={state.icon} size={14} /> : null}
            <span>{state.text}</span>
          </span>
          {state.press}
        </div>
      ))}
      {press}
    </div>
  )
}

/* ---- the stack keeps off a dialog -------------------------------------------------------------
   A refusal stays until dismissed, so it must not stand on a title or a control of the dialog, sheet or popover
   on top, or of a card that floats over the page. The stack is never moved in the tree (that restarts each drain
   bar and reads each alert again) and takes no room in the dialog (that moves its buttons). It stands where it
   hides least: in its corner, in the window beside the panel, or above the panel's foot, as a column, as one cell,
   or as one cell with a receipt's Undo apart under it. The title and the presses outside the body weigh most, then
   a receipt's Undo behind a newer toast, then the body's presses, then pictures and words. A popover or a floating
   card has no body and no foot: all its presses weigh most, and the place over it is above it. */

const BODY = '.bn-overlay-body, .inv-dialog-body, .inv-sheet-body, .runs-composer-body'
const FOOT = '.bn-overlay-foot, .inv-dialog-foot, .runs-composer-foot'
/** What a person presses. */
const PRESS = 'button, a[href], input, select, textarea, summary, label, .bn-check, [role="button"], [role="radio"], [role="checkbox"], [role="option"], [tabindex]:not([tabindex="-1"])'
/** The presses that lift the stack even where not every press can be cleared. */
const MAIN_PRESS = '.bn-btn, .bn-check'
const PICTURE = 'img, svg, canvas, video, progress'
/** Between the stack and what it stands above or beside. */
const GAP = 8
/** Between the stack and the panel's side over it, or the window's foot beside it. */
const SIDE = 16
const WIDEST = 380
/** The narrowest the stack stands beside a panel: its width on Capture (`CaptureScreen.css`). */
const NARROWEST = 250
/** Where the stack may stand, and how. `apart` is one cell for all but the receipts that still have their Undo, which
 *  stand under it. The earlier one wins a tie. */
const PLACES = [
  { at: 'corner', as: 'column' },
  { at: 'beside', as: 'column' },
  { at: 'corner', as: 'apart' },
  { at: 'beside', as: 'apart' },
  { at: 'corner', as: 'cell' },
  { at: 'beside', as: 'cell' },
  { at: 'over', as: 'column' },
  { at: 'over', as: 'apart' },
  { at: 'over', as: 'cell' },
] as const

/** The dialog, sheet or popover on top, as the overlay stack tells it (`kit/overlay.tsx`). */
let layerOnTop: HTMLElement | null = null
/** A card that floats over the page and is no layer (`keepToastsOffCard`). It counts while no layer is open. */
let floatingCard: HTMLElement | null = null
/** The field that card stands beside. He types in it, so the stack keeps off it as off one of the card's presses. */
let cardField: () => HTMLElement | null = () => null
/** What the stack keeps off now: the layer, else the card. */
let panelOnTop: HTMLElement | null = null
const panelWatchers = new Set<(panel: HTMLElement | null) => void>()

function tellPanel(): void {
  const panel = layerOnTop ?? floatingCard
  if (panel !== null && panel !== panelOnTop && dropFaded()) emit()
  panelOnTop = panel
  for (const watcher of panelWatchers) watcher(panel)
}

export function keepToastsOff(panel: HTMLElement | null): void {
  layerOnTop = panel
  tellPanel()
}

/** A floating card that takes no focus and no Escape of the stack's says it is on screen. `field` reads the field it
 *  stands beside now. Its style must say when it moves. Returns the call that takes it back. */
export function keepToastsOffCard(card: HTMLElement, field: () => HTMLElement | null): () => void {
  floatingCard = card
  cardField = field
  tellPanel()
  return () => {
    if (floatingCard !== card) return
    floatingCard = null
    tellPanel()
  }
}

/** A popover or a floating card: no scrim, no body and no foot, and it moves with its anchor. */
function floats(panel: HTMLElement): boolean {
  return panel === floatingCard || panel.matches('.bn-popover')
}

function fieldOf(panel: HTMLElement): HTMLElement | null {
  return panel === floatingCard ? cardField() : null
}

function crosses(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/** Whether the element, or the text's element, is painted: `visibility: hidden` keeps a box with nothing in it. */
function painted(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement
  return el?.checkVisibility?.({ visibilityProperty: true }) ?? true
}

function canScroll(body: HTMLElement): boolean {
  return /auto|scroll/.test(getComputedStyle(body).overflowY)
}

/** Where a body's content ends, from the top of its scroll. */
function contentEnd(body: HTMLElement): number {
  const content = document.createRange()
  content.selectNodeContents(body)
  return content.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop + parseFloat(getComputedStyle(body).paddingBottom)
}

/** A standing receipt whose Undo can still be pressed. A faded one offers none. */
function hasUndo(toast: Element): boolean {
  return toast.matches('.bn-toast-receipt:not([data-leaving])') && toast.querySelector(':scope > button.bn-toast-action') !== null
}

/** How much of the body's end a stack in the window's corner stands over. That much more scroll frees the last lines.
 *  0 where the stack is clear of the body, or stands at its top, which more scroll cannot free. */
function coveredAtEnd(stack: HTMLElement, body: HTMLElement | null): number {
  if (body === null) return 0
  const at = stack.getBoundingClientRect()
  const view = body.getBoundingClientRect()
  return crosses(at, view) && at.top > view.top ? view.bottom - at.top : 0
}

/** How many of one kind `hides` can count before they weigh as one of the next kind up. */
const KIND = 1000

/** Where each standing toast comes to rest, without the movement it arrives with. A faded toast keeps a box with
 *  nothing drawn in it, so it has none here. */
function standingBoxes(stack: HTMLElement): DOMRect[] {
  return [...stack.querySelectorAll('.bn-toast:not([data-leaving])')].map((el) => {
    const box = el.getBoundingClientRect()
    const moving = new DOMMatrix(getComputedStyle(el).transform)
    const width = box.width / moving.a
    const height = box.height / moving.d
    return new DOMRect(box.x + (box.width - width) / 2 - moving.e, box.y + (box.height - height) / 2 - moving.f, width, height)
  })
}

/** What the standing toasts hide where they are, as one number in which one of a heavier kind outweighs any count of
 *  the lighter ones. What has scrolled out of view is not hidden. `band` also counts the band that a corner keeps over
 *  a body that scrolls, which is a reason to choose another place. */
function hides(stack: HTMLElement, panel: HTMLElement, body: HTMLElement | null, band = true): number {
  const standing = standingBoxes(stack)
  const over = (box: DOMRect) => standing.some((at) => crosses(at, box))
  const bounds = panel.getBoundingClientRect()
  const view = body?.getBoundingClientRect() ?? bounds
  const inBody = (node: Node) => body?.contains(node) === true
  const under = (node: Node, box: DOMRect) => {
    const clip = inBody(node) ? view : bounds
    return box.width > 0 && box.height > 0 && standing.some((at) => crosses(at, box) && crosses(at, clip)) && crosses(box, clip) && painted(node)
  }
  const drawn = [...panel.querySelectorAll(`h2, ${PRESS}, ${PICTURE}`)].filter((el) => el !== body && under(el, el.getBoundingClientRect()))
  let outside = drawn.filter((el) => !inBody(el) && el.matches(`h2, ${PRESS}`)).length
  /* A popover has no scrim, so the side bar is pressed beside it as ever: its presses weigh as the popover's own. */
  if (floats(panel)) {
    const side = [...(document.querySelector('.bn-side')?.querySelectorAll(PRESS) ?? [])]
    outside += side.filter((el) => over(el.getBoundingClientRect()) && el.getBoundingClientRect().width > 0 && painted(el)).length
  }
  const field = fieldOf(panel)
  if (field !== null && over(field.getBoundingClientRect()) && painted(field)) outside += 1
  /* In one cell the newest standing toast is in front of the others there. One that stands apart is not behind it.
     A screen's own rule may make its column one cell, with no `data-cell`, so the cell is read off the style. */
  const behind = [...stack.querySelectorAll('.bn-toast:not([data-leaving], [data-apart])')].slice(0, -1)
  const undo = getComputedStyle(stack).display === 'grid' ? behind.filter(hasUndo).length : 0
  let presses = drawn.filter((el) => inBody(el) && el.matches(PRESS)).length
  /* A corner stays over a band of a body that scrolls, so it hides one press there at least. */
  if (band && !stack.matches('[data-over]') && body !== null && canScroll(body) && (body.scrollTop > 0 || contentEnd(body) > body.clientHeight + 1) && over(view)) presses = Math.max(presses, 1)
  let rest = drawn.filter((el) => el.matches(PICTURE)).length
  const words = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = words.nextNode(); node !== null; node = words.nextNode()) {
    if (node.textContent?.trim() === '') continue
    range.selectNodeContents(node)
    if ([...range.getClientRects()].some((box) => under(node, box))) rest += 1
  }
  return [outside, undo, presses, rest].reduce((sum, count) => sum * KIND + count, 0)
}

/** Extra scroll at the end of a body that scrolls, which never changes its size. It never shrinks past
 *  where the scroll stands, so a toast that goes moves nothing. */
function makeRoom(body: HTMLElement | null, wanted: number): void {
  if (body === null || !canScroll(body)) return
  const end = contentEnd(body)
  const room = Math.max(wanted, body.scrollTop + body.clientHeight - end, 0)
  if (room === 0 && body.dataset.bnToastRoom === undefined) return
  body.dataset.bnToastRoom = ''
  body.style.setProperty('--bn-toast-room-top', `${end}px`)
  body.style.setProperty('--bn-toast-room', `${room}px`)
}

/** A scrollbar's width is held from the moment the panel is on top. Otherwise a body that scrolls only for the toast
 *  room gains a bar when a toast arrives, and what it holds moves sideways. */
function holdGutter(body: HTMLElement | null): void {
  if (body !== null && canScroll(body)) body.style.scrollbarGutter = 'stable'
}

/** Leaves the stack where it stands, when only what the panel holds or the size of a message has changed and the place
 *  covers no title, no press and no live Undo: a dialog that grows brings its choices under a stack that stays. The body
 *  gets the room that the place needs now. False when the place no longer serves. */
function keepPlace(stack: HTMLElement, panel: HTMLElement): boolean {
  const body = panel.querySelector<HTMLElement>(BODY)
  holdGutter(body)
  /* A sum under `KIND` holds no title, press or Undo. */
  if (hides(stack, panel, body, false) >= KIND) return false
  makeRoom(body, coveredAtEnd(stack, body))
  return true
}

/** The least a shortened message still shows of the server's words. The rest is a scroll away. */
const LEAST_WORDS = 96

/** Makes the stack `excess` lower by shortening the server's words that are open in it, which scroll in their own box.
 *  Nothing happens where that would leave too few of them. */
function shortenWords(stack: HTMLElement, excess: number): void {
  if (excess <= 0) return
  const tallest = Math.max(0, ...[...stack.querySelectorAll<HTMLElement>('.bn-said[open] > .bn-notice-said-body')].map((words) => words.offsetHeight))
  const room = Math.floor(tallest - excess)
  if (room >= LEAST_WORDS) stack.style.setProperty('--bn-toast-words', `${room}px`)
}

/** Chooses the stack's place among `PLACES`, and gives the body the room that place needs. */
function standClear(stack: HTMLElement | null, panel: HTMLElement | null): void {
  stack?.removeAttribute('data-over')
  stack?.removeAttribute('data-beside')
  stack?.removeAttribute('data-cell')
  stack?.removeAttribute('style')
  /* A dismissed receipt keeps its row until its box goes (`dropFaded`), and a toast that took an emptied box stays in
     it. If either joined the cell here, the standing toasts would drop. */
  stack?.querySelectorAll('[data-apart]:not([data-leaving], [data-in-place])').forEach((toast) => toast.removeAttribute('data-apart'))
  if (panel === null) return
  const body = panel.querySelector<HTMLElement>(BODY)
  holdGutter(body)
  if (stack === null) {
    makeRoom(body, 0)
    return
  }
  const bounds = panel.getBoundingClientRect()
  /* A popover may be far narrower than a toast, so over one the stack keeps its own column at the window's right. */
  const popover = floats(panel)
  /* A card under its row has its field over it, so the place over the card is over the field too. */
  const top = Math.min(bounds.top, fieldOf(panel)?.getBoundingClientRect().top ?? bounds.top)
  const floor = popover ? top : Math.min(panel.querySelector(FOOT)?.getBoundingClientRect().top ?? bounds.bottom, bounds.bottom)
  const ceiling = popover ? GAP : (body?.getBoundingClientRect().top ?? bounds.top)
  const boxesOf = (selector: string) =>
    [...(body?.querySelectorAll(selector) ?? [])]
      .filter(painted)
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.height > 0)
      .sort((a, b) => b.top - a.top)
  const receipts = [...stack.querySelectorAll('.bn-toast')].filter(hasUndo)
  /* Puts the stack in one place. Returns the room the body then needs at its end, or null where the place does
     not exist: no receipt to stand apart, too little width beside the panel, or a stack that would reach above
     the window or the body. */
  const arrange = ({ at: where, as }: (typeof PLACES)[number]): number | null => {
    if (as === 'apart' && receipts.length === 0) return null
    for (const receipt of receipts) receipt.toggleAttribute('data-apart', as === 'apart')
    stack.removeAttribute('style')
    stack.toggleAttribute('data-over', where === 'over')
    stack.toggleAttribute('data-beside', where === 'beside')
    stack.toggleAttribute('data-cell', as !== 'column')
    if (where === 'corner') return coveredAtEnd(stack, body)
    /* The window's usable right and bottom edges, without a scrollbar's gutter. Inline, so it wins over
       each screen's own place for the stack. */
    Object.assign(stack.style, { position: 'fixed', inset: 'auto 0 0 auto' })
    const edge = stack.getBoundingClientRect()
    if (where === 'beside') {
      /* At the panel's right, else at its left: a sheet stands against the window's right edge. */
      const onRight = edge.right - bounds.right - 2 * GAP >= NARROWEST
      const free = (onRight ? edge.right - bounds.right : bounds.left) - 2 * GAP
      if (free < NARROWEST) return null
      stack.style.width = `${Math.min(WIDEST, free)}px`
      stack.style.right = `${onRight ? GAP : edge.right - bounds.left + GAP}px`
      stack.style.bottom = `${SIDE}px`
      return stack.getBoundingClientRect().top < GAP ? null : 0
    }
    stack.style.right = `${popover ? SIDE : edge.right - bounds.right + SIDE}px`
    stack.style.width = `${Math.min(WIDEST, (popover ? edge.right : bounds.width) - 2 * SIDE)}px`
    const stand = (above: number) => {
      stack.style.bottom = `${edge.bottom - above + GAP}px`
      return stack.getBoundingClientRect()
    }
    /* A message grown too tall for this place shortens its words to it, else the only place left may cover a press
       outside the body. */
    shortenWords(stack, ceiling - stand(floor).top)
    /* A press of the body that stands in that place lifts the stack above it, lowest first. */
    const liftOver = (presses: readonly DOMRect[]) => {
      let at = stand(floor)
      for (const press of presses) {
        if (crosses(at, press) && press.top - GAP - at.height >= ceiling) at = stand(press.top)
      }
      return at
    }
    const presses = boxesOf(PRESS)
    let at = liftOver(presses)
    if (presses.some((press) => crosses(at, press))) at = liftOver(boxesOf(MAIN_PRESS))
    return at.top < ceiling ? null : floor - at.top
  }
  let best: (typeof PLACES)[number] = PLACES[0]
  let least = Infinity
  for (const place of PLACES) {
    const hidden = arrange(place) === null ? Infinity : hides(stack, panel, body)
    if (hidden < least) [best, least] = [place, hidden]
  }
  makeRoom(body, arrange(best)!)
}

/** The keyboard brings a control into the body's view, not out from under the stack, which stands in that view.
 *  This scrolls the body until the focused control is clear: above the stack where it fits, else below it. */
function showFocus(stack: HTMLElement | null, panel: HTMLElement): void {
  const focused = document.activeElement
  const body = panel.querySelector<HTMLElement>(BODY)
  if (stack?.dataset.over === undefined || body === null || focused === body || !(focused instanceof HTMLElement) || !body.contains(focused)) return
  const cover = stack.getBoundingClientRect()
  const box = focused.getBoundingClientRect()
  if (!crosses(cover, box)) return
  const fitsAbove = cover.top - GAP - box.height >= body.getBoundingClientRect().top
  body.scrollTop += fitsAbove ? box.bottom - cover.top + GAP : box.top - cover.bottom - GAP
}

/** The stack keeps its place where that still serves, else a place is chosen anew. */
function standAgain(stack: HTMLElement | null, panel: HTMLElement): void {
  if (stack === null || !keepPlace(stack, panel)) standClear(stack, panel)
}

/** Chooses the stack's place anew when a toast arrives, when the panel on top changes, when the window changes size,
 *  when the panel ends its own animation, and when a popover or a floating card moves with its anchor. When only what
 *  the panel holds changes, or the stack's height does (a message grows, its words close, or it leaves), the stack
 *  moves only where its place no longer serves (`keepPlace`). A dismissal that changes no height leaves the stack where
 *  it is, so the next toast is uncovered in the same place. A scroll of a panel's body never moves it. */
function useStandClear(stack: RefObject<HTMLDivElement | null>, list: readonly Toast[]): void {
  const [panel, setPanel] = useState(panelOnTop)
  const newest = useRef(0)
  useLayoutEffect(() => {
    /* Here and not in `dismissToast`: the press guard has by now taken the box that was pressed (`usePressGuards`). */
    for (const gone of stack.current?.querySelectorAll('.bn-toast[data-leaving]') ?? []) closeWords(gone)
    /* A toast that fits the emptied box it took is no arrival: the stack stays. A taller one grows the stack, so the
       stack is placed anew. With no toast left the body gives back its room. */
    const arrived = list.some((t, at) => t.id > newest.current && (t.inPlace === undefined || heightOf(stack.current!.children[at]!) > t.inPlace.height))
    if (arrived || list.length === 0) standClear(stack.current, panel)
    newest.current = Math.max(newest.current, ...list.map((t) => t.id))
  }, [stack, panel, list])
  useLayoutEffect(() => {
    panelWatchers.add(setPanel)
    setPanel(panelOnTop)
    return () => {
      panelWatchers.delete(setPanel)
    }
  }, [])
  useLayoutEffect(() => {
    const place = () => standClear(stack.current, panel)
    place()
    if (panel === null) return
    /* No one pressed anything for this, so a place that still serves is kept. */
    const changed = () => standAgain(stack.current, panel)
    const ended = (event: AnimationEvent) => (event.target === panel ? place() : changed())
    const seen = new Set<Element>()
    const sizes = new ResizeObserver(changed)
    const watch = () => {
      for (const el of [panel, ...panel.children, ...(panel.querySelector(BODY)?.children ?? [])]) {
        if (seen.has(el)) continue
        seen.add(el)
        sizes.observe(el)
      }
    }
    watch()
    const content = new MutationObserver(() => {
      watch()
      changed()
    })
    content.observe(panel, { childList: true, subtree: true })
    /* A popover follows its anchor, and only its style says that it moved. */
    const moved = new MutationObserver(place)
    if (floats(panel)) moved.observe(panel, { attributes: true, attributeFilter: ['style'] })
    /* Only a focus the browser draws: a press with the pointer must not scroll the body under the finger. The
       frame runs again after the browser's own scroll to the focus, before the paint. */
    const focused = (event: FocusEvent) => {
      if (!(event.target as Element).matches(':focus-visible')) return
      showFocus(stack.current, panel)
      window.requestAnimationFrame(() => showFocus(stack.current, panel))
    }
    /* A panel still sliding in is measured where it is not yet. */
    panel.addEventListener('animationend', ended)
    panel.addEventListener('focusin', focused)
    window.addEventListener('resize', place)
    return () => {
      sizes.disconnect()
      content.disconnect()
      moved.disconnect()
      panel.removeEventListener('animationend', ended)
      panel.removeEventListener('focusin', focused)
      window.removeEventListener('resize', place)
    }
  }, [stack, panel])
  /* ONE RULE FOR THE STACK'S HEIGHT, whatever changed it. A taller stack may reach the panel's presses, and a lower one
     may be left on them, where its height had lifted it. */
  const heights = useRef(new WeakMap<Element, number>())
  useLayoutEffect(() => {
    const el = stack.current
    if (panel === null || el === null) return
    const sizes = new ResizeObserver(() => {
      const height = heightOf(el)
      const before = heights.current.get(el) ?? height
      heights.current.set(el, height)
      if (height !== before) standAgain(el, panel)
    })
    sizes.observe(el, { box: 'border-box' })
    return () => sizes.disconnect()
  }, [stack, panel, list])
}

/** How long a toast that a press took down still takes the presses at its place. A second press of the same hand, on
 *  its Undo or Dismiss, must not reach what stood under it: a choice of a dialog can write with no confirm. A toast
 *  that timed out takes none: nobody pressed it. */
const PRESS_GUARD_MS = 600

type Guard = { readonly id: number; readonly box: CSSProperties }

/** The places of the pressed toasts that have just gone. Each outlives its toast, which may leave the stack sooner. */
function usePressGuards(stack: RefObject<HTMLDivElement | null>, list: readonly Toast[]): readonly Guard[] {
  const [guards, setGuards] = useState<readonly Guard[]>([])
  const guarded = useRef(new Set<number>())
  useLayoutEffect(() => {
    list.forEach((t, at) => {
      if (!t.leaving || !pressed.has(t.id) || guarded.current.has(t.id)) return
      const box = stack.current?.children[at]?.getBoundingClientRect()
      if (box === undefined) return
      guarded.current.add(t.id)
      setGuards((held) => [...held, { id: t.id, box: { left: box.left, top: box.top, width: box.width, height: box.height } }])
      window.setTimeout(() => setGuards((held) => held.filter((guard) => guard.id !== t.id)), PRESS_GUARD_MS)
    })
  }, [stack, list])
  return guards
}

/** Marks a stack whose toasts are taller than the window allows (`data-full`), so it scrolls (kit.css). Only then: a
 *  box that scrolls clips each toast's shadow. */
function useFullStack(stack: RefObject<HTMLDivElement | null>, list: readonly Toast[]): void {
  useLayoutEffect(() => {
    const el = stack.current
    if (el === null) return
    const boxes = [...el.children] as HTMLElement[]
    /* Laid-out places, which neither a scroll nor an arriving toast's movement changes. */
    const measure = () => {
      const tall = Math.max(...boxes.map((box) => box.offsetTop + box.offsetHeight)) - Math.min(...boxes.map((box) => box.offsetTop))
      el.toggleAttribute('data-full', tall > el.clientHeight)
    }
    measure()
    const sizes = new ResizeObserver(measure)
    for (const box of [el, ...boxes]) sizes.observe(box)
    return () => sizes.disconnect()
  }, [stack, list])
}

const ICONS: Record<ToastKind, IconName> = { receipt: 'undo', status: 'info', ok: 'check', refusal: 'alert' }

export function Toaster() {
  const list = useToasts()
  const stack = useRef<HTMLDivElement | null>(null)
  /* Before the stack is placed anew, so each guard is drawn where its toast stood. */
  const guards = usePressGuards(stack, list)
  useStandClear(stack, list)
  useFullStack(stack, list)
  /* The guards are drawn before the stack, so a standing toast is above them and takes its own presses. A press on a
     message's button or link, on its "What the server said", or on the box that a pressed message left, moves no focus,
     so what the person was in stays: a typed field, a list's open card. The keyboard still reaches each press. A press
     or a drag on the words stays the browser's own, so they can be selected and copied. */
  return (
    <>
      {guards.map((guard) => (
        <div key={guard.id} className="bn-toast-guard" aria-hidden="true" style={guard.box} onMouseDown={(event) => event.preventDefault()} />
      ))}
      {list.length === 0 ? null : (
        <div
          ref={stack}
          className="bn-toasts"
          aria-live="polite"
          onMouseDown={(event) => {
            if ((event.target as Element).closest('button, a[href], summary, [data-guard]') !== null) event.preventDefault()
          }}
        >
          {list.map((t) => (
            <div
              key={t.id}
              data-toast={t.id}
              className={`bn-toast bn-toast-${t.kind}${t.tone === 'danger' ? ' bn-toast-fault' : ''}`}
              role={t.kind === 'refusal' ? 'alert' : 'status'}
              data-leaving={t.leaving ? 'true' : undefined}
              data-guard={guards.some((guard) => guard.id === t.id) ? '' : undefined}
              data-in-place={t.inPlace === undefined ? undefined : ''}
              data-apart={t.inPlace?.apart ? '' : undefined}
              style={t.inPlace === undefined ? undefined : { minHeight: t.inPlace.height }}
              aria-hidden={t.leaving ? true : undefined}
              /* Any press inside it, a `ToastPress` too, may take it down. */
              onClickCapture={(event) => {
                if ((event.target as Element).closest('button') !== null) pressed.add(t.id)
              }}
            >
              <Icon name={t.icon ?? ICONS[t.kind]} size={16} className="bn-toast-icon" />
              <div className="bn-toast-text">
                <div className="bn-toast-title">{t.title}</div>
                {t.body ? <div className="bn-toast-body">{t.body}</div> : null}
                {t.extra}
              </div>
              {t.action && t.spent ? (
                <span className="bn-toast-action" data-spent aria-hidden="true">
                  {t.action.label}
                  {t.action.kbd ? <kbd className="bn-kbd">{t.action.kbd}</kbd> : null}
                </span>
              ) : t.action ? (
                <button type="button" className="bn-toast-action" onClick={() => pressToastAction(t)}>
                  {t.action.label}
                  {t.action.kbd ? <kbd className="bn-kbd">{t.action.kbd}</kbd> : null}
                </button>
              ) : null}
              <IconButton
                icon="x"
                label="Dismiss"
                size="sm"
                className="bn-toast-close"
                onClick={() => {
                  if (!toastStands(t.id)) return
                  dismissToast(t.id)
                  t.onLost?.()
                }}
              />
              {t.ttlMs > 0 ? <span key={t.run ?? 0} className="bn-toast-drain" style={{ animationDuration: `${t.ttlMs}ms`, animationPlayState: t.held ? 'paused' : undefined }} /> : null}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
