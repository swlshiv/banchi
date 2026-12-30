import { useEffect, useSyncExternalStore } from 'react'
import { isEditableTarget } from './keys'

/* One sentence per live guard, newest last. */
const guarded: string[] = []

/* How many holds are live, and whether the person has already answered the question for this unload. */
let holds = 0
let answered = false
/* Of those holds, the ones whose work a reload of this tab keeps, so only a close of the tab loses it. */
let reloadKept = 0

/** Makes the page ask before it unloads, until the returned release is called. Used alone for a write of several
 *  requests that a reload would cut short: a move to another screen asks nothing, because the write goes on there.
 *  `reloadKeeps` is for work the tab carries over a reload: the browser still asks, because it cannot tell a close
 *  from a reload, and a Reload pressed on screen (`reloadAfterAsking`) does not. */
export function holdUnload(reloadKeeps = false): () => void {
  if (typeof window === 'undefined') return () => {}
  const warn = (event: BeforeUnloadEvent) => {
    if (!answered) event.preventDefault()
    /* The answer covers this one unload. Every hold hears the event before the timer runs, and a reload that is
     * then stopped by hand leaves the next unload to ask. No event says that a reload was stopped. */
    else window.setTimeout(() => (answered = false))
  }
  window.addEventListener('beforeunload', warn)
  holds += 1
  if (reloadKeeps) reloadKept += 1
  let live = true
  return () => {
    if (!live) return
    live = false
    holds -= 1
    if (reloadKeeps) reloadKept -= 1
    window.removeEventListener('beforeunload', warn)
  }
}

/** A reload from a press on screen. A press on a message's button leaves the focus in a typed field, and a field
 *  stores or holds what it has only when it is left, so the field is left first and the rest waits one task for that. */
export function reloadAfterAsking(): void {
  const field = document.activeElement
  if (field instanceof HTMLElement && isEditableTarget(field)) {
    field.blur()
    window.setTimeout(askThenReload)
  } else askThenReload()
}

/** While anything holds the page that the reload would lose, the press asks by itself: Safari on iPhone and iPad
 *  fires no `beforeunload`, so the browser's own question never comes there. */
function askThenReload(): void {
  if (holds > reloadKept && !window.confirm('Reload now? What is not saved yet will be lost.')) return
  /* The press is the answer, so the browser does not ask again. */
  if (holds > 0) answered = true
  window.location.reload()
}

/* WHAT WAITS ON THE PERSON: typed work not saved, or a photo held. A write that only holds the page
 * (`holdUnload`) is not in this count, because it lands by itself. What offers a reload says so while one
 * waits (`useUnsavedWork`). */
let unsaved = 0
const unsavedListeners = new Set<() => void>()

function countUnsaved(by: number): void {
  unsaved += by
  for (const listener of unsavedListeners) listener()
}

/** `holdUnload` for something that waits on the person. */
export function holdUnsavedWork(): () => void {
  const release = holdUnload()
  countUnsaved(1)
  return () => {
    release()
    countUnsaved(-1)
  }
}

/** The page asks before it unloads while `active`, and a move to another screen asks nothing. A typed field
 *  that a press stores calls this, or `useLeaveWarning`, while what it holds is not stored. */
export function useHoldUnsavedWork(active: boolean): void {
  useEffect(() => (active ? holdUnsavedWork() : undefined), [active])
}

/** Whether anything waits on the person now. */
export function useUnsavedWork(): boolean {
  return useSyncExternalStore(
    (listener) => {
      unsavedListeners.add(listener)
      return () => {
        unsavedListeners.delete(listener)
      }
    },
    () => unsaved > 0,
  )
}

/** The page asks before it unloads while `active`: work the person has not put anywhere yet. The one
 *  home of that guard; Pricing (unsaved prices), Orders (a paste) and Capture (a photo not yet saved)
 *  call it. The hash router asks `confirmLeave` for the in-app half, so one registration covers both.
 *  `sentence` is what that half asks; the browser words its own box on a reload. */
export function useLeaveWarning(active: boolean, sentence = 'What you typed here is not saved yet.'): void {
  useEffect(() => {
    if (!active) return undefined
    const release = holdUnsavedWork()
    guarded.push(sentence)
    return () => {
      release()
      guarded.splice(guarded.indexOf(sentence), 1)
    }
  }, [active, sentence])
}

/** True when the person may move to another screen: nothing is guarded, or they said leave. */
export function confirmLeave(): boolean {
  return guarded.length === 0 || window.confirm(`Leave this screen? ${guarded[guarded.length - 1]}`)
}
