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
  /** Names the trouble this toast says, for another place that would say it too (`useSaidByToast`). */
  readonly about?: string
  /** The toast went and nothing follows it. The kit calls it on the X and on the fade past five, after it dismisses the
   *  toast, and not on a press of its action: whoever handles that press calls it when the press sends nothing. A toast
   *  it posts waits for the fade (`afterFade`). */
  readonly onLost?: () => void
}
type ToastInput = Omit<Toast, 'id' | 'ttlMs' | 'leaving' | 'held' | 'run'> & { readonly ttlMs?: number }
/** How long a dismissed toast takes to fade — kit.css's `bn-toast-out` (--bn-t). */
const LEAVE_MS = 220

type Listener = (toasts: readonly Toast[]) => void
const listeners = new Set<Listener>()
let toasts: readonly Toast[] = []
let nextId = 1
/** Each standing toast's fade timer, by id. */
const clocks = new Map<number, number>()

function startClock(id: number, ttlMs: number): void {
  window.clearTimeout(clocks.get(id))
  clocks.delete(id)
  if (ttlMs > 0) clocks.set(id, window.setTimeout(() => dismissToast(id), ttlMs))
}

function emit(): void {
  for (const listener of listeners) listener(toasts)
}

/** The dismissed toasts whose fade has run. */
const faded = new Set<number>()

/** A dismissed toast fades and keeps its box, so no toast someone can see moves. The boxes go
 *  together, once every toast in the stack has faded. A kept toast may stand for hours, so while one does, the
 *  faded toasts newer than every standing one go too: they are past it in the stack, so it does not move. Over a
 *  dialog the boxes also go when the stack is placed anew (`dropFaded`). */
export function dismissToast(id: number): void {
  const hit = toasts.find((t) => t.id === id)
  if (hit === undefined || hit.leaving) return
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

/** A faded toast keeps its box so that no standing toast moves. Over a dialog the stack is placed anew when a toast
 *  arrives or the dialog on top changes, so the blank boxes go then: they would lift the standing toasts over more of
 *  it. False when there was none. */
function dropFaded(): boolean {
  if (!toasts.some((t) => faded.has(t.id))) return false
  const kept = toasts.filter((t) => !faded.has(t.id))
  for (const t of toasts) faded.delete(t.id)
  toasts = kept
  return true
}

/** Runs `run` once a toast dismissed before this call has faded, so a toast it posts takes the box that one left. */
export function afterFade(run: () => void): void {
  window.setTimeout(run, LEAVE_MS)
}

export function toast(input: ToastInput): number {
  const id = nextId++
  const ttlMs = input.ttlMs ?? (input.kind === 'receipt' ? 20000 : input.kind === 'refusal' ? 0 : 5000)
  const next: Toast = { ...input, id, ttlMs }
  if (panelOnTop !== null) dropFaded()
  toasts = [...toasts, next]
  emit()
  /* Past five standing toasts the oldest fades, like a dismissed one: it never leaves the stack under the others. */
  const standing = toasts.filter((t) => !t.leaving && t.keep !== true)
  if (standing.length > 5 && standing[0] !== undefined) {
    dismissToast(standing[0].id)
    standing[0].onLost?.()
  }
  startClock(id, ttlMs)
  return id
}

/** One toast for one trouble: a standing toast about the same thing is taken over where it stands, coming in anew with
 *  its time started over, so a repeated press is answered and no second copy piles up. */
export function toastOnce(input: ToastInput & { readonly about: string }): number {
  const old = toasts.find((t) => !t.leaving && t.about === input.about)
  if (old === undefined) return toast(input)
  const id = nextId++
  const ttlMs = input.ttlMs ?? old.ttlMs
  window.clearTimeout(clocks.get(old.id))
  clocks.delete(old.id)
  toasts = toasts.map((t) => (t.id === old.id ? { ...input, id, ttlMs } : t))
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
  return (
    <div className="bn-toast-line">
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
   on top. The stack is never moved in the tree (that restarts each drain bar and reads each alert again) and
   takes no room in the dialog (that moves its buttons). It stands where it hides least: in its corner, in the
   window beside the panel, or above the panel's foot, as a column, as one cell, or as one cell with the toasts
   whose own press waits apart under it. The title and the presses outside the body weigh most, then such a press
   behind a newer toast, then a move of a toast with no timer, then the body's presses, then pictures and words.
   A popover has no body and no foot: all its presses weigh most, and the place over it is above it. A toast
   with no timer also gets scroll room at the end of the body, or of the page, that it stands over. */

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
/** Where the stack may stand, and how. `apart` is one cell for all but the toasts whose own press waits, which stand
 *  under it. The earlier one wins a tie. */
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
let panelOnTop: HTMLElement | null = null
const panelWatchers = new Set<(panel: HTMLElement | null) => void>()

export function keepToastsOff(panel: HTMLElement | null): void {
  if (panel !== null && panel !== panelOnTop && dropFaded()) emit()
  panelOnTop = panel
  for (const watcher of panelWatchers) watcher(panel)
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

/** The press of a toast that still waits for the person: a receipt's Undo, or the press of a toast with no timer
 *  (`keep`). A faded one offers none. */
function ownPress(toast: Element): Element | null {
  if (toast.matches('[data-leaving]')) return null
  if (toast.matches('[data-keep]')) return [...toast.querySelectorAll('button.bn-toast-action')].find(painted) ?? null
  return toast.matches('.bn-toast-receipt') ? toast.querySelector(':scope > button.bn-toast-action') : null
}

/** The presses of the standing toasts that have no timer. */
function keptPresses(stack: HTMLElement | null): Element[] {
  return [...(stack?.querySelectorAll('.bn-toast[data-keep]') ?? [])].map(ownPress).filter((press) => press !== null)
}

/** The kept presses that a placement has already put where the person can see them. */
const placed = new WeakSet<Element>()
/** Each of them with the box it had before the stack is placed anew. */
type Stood = readonly (readonly [Element, DOMRect])[]

/** What the stack hides where it stands, and whether it moved a kept press, as one number in which one of a heavier
 *  kind outweighs any count of the lighter ones. What has scrolled out of view is not hidden. */
function hides(stack: HTMLElement, panel: HTMLElement, body: HTMLElement | null, stood: Stood): number {
  const at = stack.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  const view = body?.getBoundingClientRect() ?? bounds
  const inBody = (node: Node) => body?.contains(node) === true
  const under = (node: Node, box: DOMRect) => {
    const clip = inBody(node) ? view : bounds
    return box.width > 0 && box.height > 0 && crosses(at, box) && crosses(at, clip) && crosses(box, clip) && painted(node)
  }
  const drawn = [...panel.querySelectorAll(`h2, ${PRESS}, ${PICTURE}`)].filter((el) => el !== body && under(el, el.getBoundingClientRect()))
  const outside = drawn.filter((el) => !inBody(el) && el.matches(`h2, ${PRESS}`)).length
  /* In one cell the newest standing toast is in front of the others there. One that stands apart is not behind it. */
  const behind = [...stack.querySelectorAll('.bn-toast:not([data-leaving], [data-apart])')].slice(0, -1)
  const covered = stack.matches('[data-cell]') ? behind.filter((toast) => ownPress(toast) !== null).length : 0
  let presses = drawn.filter((el) => inBody(el) && el.matches(PRESS)).length
  /* Under a corner only a toast with no timer gets room, so a body that scrolls there hides one press at least. */
  if (!stack.matches('[data-over]') && body !== null && canScroll(body) && (body.scrollTop > 0 || contentEnd(body) > body.clientHeight + 1) && crosses(at, view)) presses = Math.max(presses, 1)
  let rest = drawn.filter((el) => el.matches(PICTURE)).length
  const words = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = words.nextNode(); node !== null; node = words.nextNode()) {
    if (node.textContent?.trim() === '') continue
    range.selectNodeContents(node)
    if ([...range.getClientRects()].some((box) => under(node, box))) rest += 1
  }
  /* A toast with no timer stays where it stands when a message comes: a press of the body under it is a scroll
     away. Not so where the body cannot scroll. */
  const moved =
    body !== null &&
    canScroll(body) &&
    stood.some(([press, was]) => {
      const now = press.getBoundingClientRect()
      return Math.abs(now.left - was.left) > 1 || Math.abs(now.top - was.top) > 1
    })
  return [outside, covered, Number(moved), presses, rest].reduce((sum, count) => sum * 1000 + count, 0)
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

/** Scroll room after the screen's content, as tall as the window below a stack that holds a toast with no timer in
 *  the window's lower half. Nothing above it moves, and it never shrinks past where the scroll stands. */
function makePageRoom(stack: HTMLElement | null): void {
  const view = document.querySelector('.bn-view')
  if (view === null) return
  const had = parseFloat(document.body.style.getPropertyValue('--bn-toast-stand')) || 0
  let wanted = 0
  if (stack !== null && keptPresses(stack).length > 0) {
    const at = stack.getBoundingClientRect()
    if (at.top + at.bottom > window.innerHeight) wanted = window.innerHeight - at.top + GAP
  }
  /* How much of the room the window shows now. */
  const seen = window.scrollY > 0 ? window.innerHeight - view.getBoundingClientRect().bottom + had : 0
  const room = Math.max(wanted, Math.min(had, seen), 0)
  if (room === 0 && had === 0) return
  document.body.toggleAttribute('data-bn-toast-stand', room > 0)
  document.body.style.setProperty('--bn-toast-stand', `${room}px`)
}

/** Chooses the stack's place among `PLACES`, and gives the body, or the page, the room that place needs. */
function standClear(stack: HTMLElement | null, panel: HTMLElement | null): void {
  const stood: Stood = keptPresses(stack)
    .filter((press) => placed.has(press))
    .map((press) => [press, press.getBoundingClientRect()] as const)
  for (const press of keptPresses(stack)) placed.add(press)
  stack?.removeAttribute('data-over')
  stack?.removeAttribute('data-beside')
  stack?.removeAttribute('data-cell')
  stack?.removeAttribute('style')
  /* A dismissed receipt keeps its row until its box goes (`dropFaded`). If it joined the cell here, the standing toasts
     would drop. */
  stack?.querySelectorAll('[data-apart]:not([data-leaving])').forEach((toast) => toast.removeAttribute('data-apart'))
  if (panel === null) {
    makePageRoom(stack)
    return
  }
  const body = panel.querySelector<HTMLElement>(BODY)
  /* A scrollbar's width is held from the moment the panel is on top. Otherwise a body that scrolls only
     for the toast room gains a bar when a toast arrives, and what it holds moves sideways. */
  if (body !== null && canScroll(body)) body.style.scrollbarGutter = 'stable'
  if (stack === null) {
    makeRoom(body, 0)
    return
  }
  const bounds = panel.getBoundingClientRect()
  /* A popover may be far narrower than a toast, so over one the stack keeps its own column at the window's right. */
  const popover = panel.matches('.bn-popover')
  const floor = popover ? bounds.top : Math.min(panel.querySelector(FOOT)?.getBoundingClientRect().top ?? bounds.bottom, bounds.bottom)
  const ceiling = popover ? GAP : (body?.getBoundingClientRect().top ?? bounds.top)
  const boxesOf = (selector: string) =>
    [...(body?.querySelectorAll(selector) ?? [])]
      .filter(painted)
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.height > 0)
      .sort((a, b) => b.top - a.top)
  const waiting = [...stack.querySelectorAll('.bn-toast')].filter((toast) => ownPress(toast) !== null)
  /* Puts the stack in one place. Returns the room the body then needs at its end, or null where the place does
     not exist: no press to stand apart, too little width beside the panel, or a stack that would reach above
     the window or the body. */
  const arrange = ({ at: where, as }: (typeof PLACES)[number]): number | null => {
    if (as === 'apart' && waiting.length === 0) return null
    for (const toast of waiting) toast.toggleAttribute('data-apart', as === 'apart')
    stack.removeAttribute('style')
    stack.toggleAttribute('data-over', where === 'over')
    stack.toggleAttribute('data-beside', where === 'beside')
    stack.toggleAttribute('data-cell', as !== 'column')
    if (where === 'corner') return 0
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
    const hidden = arrange(place) === null ? Infinity : hides(stack, panel, body, stood)
    if (hidden < least) [best, least] = [place, hidden]
  }
  const wanted = arrange(best)!
  /* A toast with no timer does not go by itself, so the body scrolls its end clear of it in any place. */
  const view = body?.getBoundingClientRect()
  const at = stack.getBoundingClientRect()
  const under = view !== undefined && keptPresses(stack).length > 0 && crosses(at, view) ? view.bottom - at.top + GAP : 0
  makeRoom(body, Math.max(wanted, under))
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

/** Chooses the stack's place anew when a toast arrives, when the panel on top or the screen changes, when the window,
 *  the panel or what it holds changes size or ends an animation, when the panel gains or loses an element, and when a
 *  popover moves with its anchor. A dismissal by itself leaves the stack where it is, so the next toast is uncovered in the
 *  same place. A scroll of a panel's body never moves it. */
function useStandClear(stack: RefObject<HTMLDivElement | null>, list: readonly Toast[]): void {
  const [panel, setPanel] = useState(panelOnTop)
  const newest = useRef(0)
  useLayoutEffect(() => {
    const last = list[list.length - 1]?.id ?? 0
    /* With no toast left the body gives back its room. */
    if (last > newest.current || list.length === 0) standClear(stack.current, panel)
    newest.current = Math.max(newest.current, last)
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
    window.addEventListener('resize', place)
    if (panel === null) {
      /* The next screen may put the stack elsewhere, so the page's room is read again when the screen changes. */
      const screens = new MutationObserver(place)
      const shell = document.querySelector('.bn-shell-main')
      if (shell !== null) screens.observe(shell, { childList: true })
      return () => {
        screens.disconnect()
        window.removeEventListener('resize', place)
      }
    }
    const seen = new Set<Element>()
    const sizes = new ResizeObserver(place)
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
      place()
    })
    content.observe(panel, { childList: true, subtree: true })
    /* A popover follows its anchor, and only its style says that it moved. */
    const moved = new MutationObserver(place)
    if (panel.matches('.bn-popover')) moved.observe(panel, { attributes: true, attributeFilter: ['style'] })
    /* Only a focus the browser draws: a press with the pointer must not scroll the body under the finger. The
       frame runs again after the browser's own scroll to the focus, before the paint. */
    const focused = (event: FocusEvent) => {
      if (!(event.target as Element).matches(':focus-visible')) return
      showFocus(stack.current, panel)
      window.requestAnimationFrame(() => showFocus(stack.current, panel))
    }
    /* A panel still sliding in is measured where it is not yet. */
    panel.addEventListener('animationend', place)
    panel.addEventListener('focusin', focused)
    return () => {
      sizes.disconnect()
      content.disconnect()
      moved.disconnect()
      panel.removeEventListener('animationend', place)
      panel.removeEventListener('focusin', focused)
      window.removeEventListener('resize', place)
    }
  }, [stack, panel])
}

/** How long a toast that goes still takes the presses at its place. A second press of the same hand, on its Undo or
 *  Dismiss, must not reach what stood under it: a choice of a dialog can write with no confirm. */
const PRESS_GUARD_MS = 600

type Guard = { readonly id: number; readonly box: CSSProperties }

/** The places of the toasts that have just gone. Each outlives its toast, which may leave the stack sooner. */
function usePressGuards(stack: RefObject<HTMLDivElement | null>, list: readonly Toast[]): readonly Guard[] {
  const [guards, setGuards] = useState<readonly Guard[]>([])
  const guarded = useRef(new Set<number>())
  useLayoutEffect(() => {
    list.forEach((t, at) => {
      if (!t.leaving || guarded.current.has(t.id)) return
      const box = stack.current?.children[at]?.getBoundingClientRect()
      if (box === undefined) return
      guarded.current.add(t.id)
      setGuards((held) => [...held, { id: t.id, box: { left: box.left, top: box.top, width: box.width, height: box.height } }])
      window.setTimeout(() => setGuards((held) => held.filter((guard) => guard.id !== t.id)), PRESS_GUARD_MS)
    })
  }, [stack, list])
  return guards
}

const ICONS: Record<ToastKind, IconName> = { receipt: 'undo', status: 'info', ok: 'check', refusal: 'alert' }

export function Toaster() {
  const list = useToasts()
  const stack = useRef<HTMLDivElement | null>(null)
  /* Before the stack is placed anew, so each guard is drawn where its toast stood. */
  const guards = usePressGuards(stack, list)
  useStandClear(stack, list)
  /* The guards are drawn before the stack, so a standing toast is above them and takes its own presses. */
  return (
    <>
      {guards.map((guard) => (
        <div key={guard.id} className="bn-toast-guard" aria-hidden="true" style={guard.box} onMouseDown={(event) => event.preventDefault()} />
      ))}
      {list.length === 0 ? null : (
        <div ref={stack} className="bn-toasts" aria-live="polite">
          {list.map((t) => (
            <div
              key={t.id}
              className={`bn-toast bn-toast-${t.kind}${t.tone === 'danger' ? ' bn-toast-fault' : ''}`}
              role={t.kind === 'refusal' ? 'alert' : 'status'}
              data-leaving={t.leaving ? 'true' : undefined}
              data-keep={t.keep ? '' : undefined}
              data-guard={guards.some((guard) => guard.id === t.id) ? '' : undefined}
              aria-hidden={t.leaving ? true : undefined}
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
