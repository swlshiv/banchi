import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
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
 *  faded toasts newer than every standing one go too: they are past it in the stack, so it does not move. */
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

/** Runs `run` once a toast dismissed before this call has faded, so a toast it posts takes the box that one left. */
export function afterFade(run: () => void): void {
  window.setTimeout(run, LEAVE_MS)
}

export function toast(input: ToastInput): number {
  const id = nextId++
  const ttlMs = input.ttlMs ?? (input.kind === 'receipt' ? 20000 : input.kind === 'refusal' ? 0 : 5000)
  const next: Toast = { ...input, id, ttlMs }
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

/** Whether a toast still stands: not dismissed, and not faded. */
export function toastStands(id: number): boolean {
  return toasts.some((t) => t.id === id && !t.leaving)
}

/** A press on a toast's action: it runs, and the toast goes. */
function pressToastAction(t: Toast): void {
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
 *  under it moves when the words change (D313). */
export function ToastLine({ current, states }: { readonly current: string; readonly states: Readonly<Record<string, ToastLineState>> }) {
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
    </div>
  )
}

/* ---- the stack keeps off a dialog -------------------------------------------------------------
   A refusal stays until dismissed, so it must not stand on a title or a control of the dialog or sheet on
   top. The stack is never moved in the tree (that restarts each drain bar and reads each alert again) and
   takes no room in the dialog (that moves its buttons). It takes the first of these that covers nothing
   the panel draws: its own column in its corner, then one cell in that corner (kit.css
   `.bn-toasts[data-cell]`). With neither it stands over the panel's body, above the foot, and the body
   gets as much extra scroll at its end. It is a column there when one cell would hide a receipt's Undo. */

const BODY = '.bn-overlay-body, .inv-dialog-body, .inv-sheet-body, .runs-composer-body'
const FOOT = '.bn-overlay-foot, .inv-dialog-foot, .runs-composer-foot'
/** What a person presses. */
const PRESS = 'button, a[href], input, select, textarea, summary, label, .bn-check, [role="button"], [role="radio"], [role="checkbox"], [role="option"], [tabindex]:not([tabindex="-1"])'
/** The presses that lift the stack even where not every press can be cleared. */
const MAIN_PRESS = '.bn-btn, .bn-check'
const PICTURE = 'img, svg, canvas, video, progress'
/** Between the stack and what it stands above, and between it and the panel's side. */
const GAP = 8
const SIDE = 16

/** The dialog or sheet on top, as the overlay stack tells it (`kit/overlay.tsx`). */
let panelOnTop: HTMLElement | null = null
const panelWatchers = new Set<(panel: HTMLElement | null) => void>()
/** The panel the stack was last drawn together or stood over for. */
let stoodOver: HTMLElement | null = null

export function keepToastsOff(panel: HTMLElement | null): void {
  panelOnTop = panel
  for (const watcher of panelWatchers) watcher(panel)
}

function crosses(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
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

/** Whether the stack, standing at `at`, covers no press, picture or word of the panel. Blank padding is free.
 *  A panel or a body that scrolls is taken whole, as what it holds can be scrolled under the stack. */
function coversNothing(panel: HTMLElement, body: HTMLElement | null, at: DOMRect): boolean {
  if (!crosses(at, panel.getBoundingClientRect())) return true
  if (canScroll(panel) && panel.scrollHeight > panel.clientHeight + 1) return false
  if (body !== null && canScroll(body) && (body.scrollTop > 0 || contentEnd(body) > body.clientHeight + 1) && crosses(at, body.getBoundingClientRect())) return false
  const hit = (box: DOMRect) => box.width > 0 && box.height > 0 && crosses(at, box)
  if ([...panel.querySelectorAll(`${PRESS}, ${PICTURE}`)].some((el) => hit(el.getBoundingClientRect()))) return false
  const words = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = words.nextNode(); node !== null; node = words.nextNode()) {
    if (node.textContent?.trim() === '') continue
    range.selectNodeContents(node)
    if ([...range.getClientRects()].some(hit)) return false
  }
  return true
}

/** Whether one cell would put a receipt's Undo behind a newer toast. */
function hidesUndo(stack: HTMLElement): boolean {
  return [...stack.querySelectorAll('.bn-toast-receipt > button.bn-toast-action')].some((press) => press.parentElement?.nextElementSibling != null)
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

function standClear(stack: HTMLElement | null, panel: HTMLElement | null): void {
  /* Once drawn together or over a panel the stack stays so until the panel goes, so a dismissed toast
     uncovers the next one in the same place. */
  const wasOver = stack !== null && stack.dataset.over !== undefined && stoodOver === panel
  const wasCell = stack !== null && stack.dataset.cell !== undefined && stoodOver === panel
  stack?.removeAttribute('data-over')
  stack?.removeAttribute('data-cell')
  stack?.removeAttribute('style')
  if (panel === null) return
  const body = panel.querySelector<HTMLElement>(BODY)
  /* A scrollbar's width is held from the moment the panel is on top. Otherwise a body that scrolls only
     for the toast room gains a bar when a toast arrives, and what it holds moves sideways. */
  if (body !== null && canScroll(body)) body.style.scrollbarGutter = 'stable'
  if (stack === null || (!wasOver && !wasCell && coversNothing(panel, body, stack.getBoundingClientRect()))) {
    makeRoom(body, 0)
    return
  }
  stoodOver = panel
  stack.dataset.cell = ''
  if (!wasOver && coversNothing(panel, body, stack.getBoundingClientRect())) {
    makeRoom(body, 0)
    return
  }
  /* The window's usable right and bottom edges, without a scrollbar's gutter. Inline, so it wins over
     each screen's own place for the stack. */
  Object.assign(stack.style, { position: 'fixed', inset: 'auto 0 0 auto' })
  const edge = stack.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  stack.dataset.over = ''
  stack.style.right = `${edge.right - bounds.right + SIDE}px`
  stack.style.width = `${Math.min(380, bounds.width - 2 * SIDE)}px`
  const stand = (above: number) => {
    stack.style.bottom = `${edge.bottom - above + GAP}px`
    return stack.getBoundingClientRect()
  }
  const floor = Math.min(panel.querySelector(FOOT)?.getBoundingClientRect().top ?? bounds.bottom, bounds.bottom)
  const ceiling = body?.getBoundingClientRect().top ?? bounds.top
  const boxesOf = (selector: string) =>
    [...(body?.querySelectorAll(selector) ?? [])]
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.height > 0)
      .sort((a, b) => b.top - a.top)
  /* A press of the body that stands in that place lifts the stack above it, lowest first. */
  const liftOver = (presses: readonly DOMRect[]) => {
    let at = stand(floor)
    for (const press of presses) {
      if (crosses(at, press) && press.top - GAP - at.height >= ceiling) at = stand(press.top)
    }
    return at
  }
  const settle = () => {
    const presses = boxesOf(PRESS)
    const at = liftOver(presses)
    return presses.some((press) => crosses(at, press)) ? liftOver(boxesOf(MAIN_PRESS)) : at
  }
  if (hidesUndo(stack)) delete stack.dataset.cell
  let at = settle()
  if (at.top < ceiling && stack.dataset.cell === undefined) {
    stack.dataset.cell = ''
    at = settle()
  }
  /* A body too short to hold it would put it on the title. One cell is low enough for the corner under
     most short dialogs: it goes back there when that covers nothing. */
  if (at.top < ceiling) {
    const over = stack.style.cssText
    stack.removeAttribute('style')
    delete stack.dataset.over
    if (coversNothing(panel, body, stack.getBoundingClientRect())) {
      makeRoom(body, 0)
      return
    }
    stack.dataset.over = ''
    stack.style.cssText = over
  }
  makeRoom(body, floor - at.top)
}

/** Tab brings a control into the body's view, not out from under the stack, which stands in that view. This
 *  scrolls the body until the focused control is clear: above the stack where it fits, else below it. */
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

/** Places the stack again when its list changes, when the panel on top or what it holds changes size or
 *  ends an animation, and when the window changes size. Never on a scroll. */
function useStandClear(stack: RefObject<HTMLDivElement | null>, list: readonly Toast[]): void {
  const [panel, setPanel] = useState(panelOnTop)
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
    const tabbed = (event: KeyboardEvent) => {
      if (event.key === 'Tab') showFocus(stack.current, panel)
    }
    /* A panel still sliding in is measured where it is not yet. */
    panel.addEventListener('animationend', place)
    window.addEventListener('resize', place)
    window.addEventListener('keyup', tabbed)
    return () => {
      sizes.disconnect()
      content.disconnect()
      panel.removeEventListener('animationend', place)
      window.removeEventListener('resize', place)
      window.removeEventListener('keyup', tabbed)
    }
  }, [stack, panel, list])
}

const ICONS: Record<ToastKind, IconName> = { receipt: 'undo', status: 'info', ok: 'check', refusal: 'alert' }

export function Toaster() {
  const list = useToasts()
  const stack = useRef<HTMLDivElement | null>(null)
  useStandClear(stack, list)
  if (list.length === 0) return null
  return (
    <div ref={stack} className="bn-toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`bn-toast bn-toast-${t.kind}${t.tone === 'danger' ? ' bn-toast-fault' : ''}`} role={t.kind === 'refusal' ? 'alert' : 'status'} data-leaving={t.leaving ? 'true' : undefined} aria-hidden={t.leaving ? true : undefined}>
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
            <button
              type="button"
              className="bn-toast-action"
              onClick={() => pressToastAction(t)}
            >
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
              dismissToast(t.id)
              t.onLost?.()
            }}
          />
          {t.ttlMs > 0 ? <span key={t.run ?? 0} className="bn-toast-drain" style={{ animationDuration: `${t.ttlMs}ms`, animationPlayState: t.held ? 'paused' : undefined }} /> : null}
        </div>
      ))}
    </div>
  )
}
