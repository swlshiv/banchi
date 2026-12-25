import { useEffect, useSyncExternalStore } from 'react'

let guarded = 0

/** Makes the page ask before it unloads, until the returned release is called. Used alone for a write of several
 *  requests that a reload would cut short: a move to another screen asks nothing, because the write goes on there. */
export function holdUnload(): () => void {
  if (typeof window === 'undefined') return () => {}
  const warn = (event: BeforeUnloadEvent) => event.preventDefault()
  window.addEventListener('beforeunload', warn)
  return () => window.removeEventListener('beforeunload', warn)
}

/* WHAT WAITS ON THE PERSON: typed work not saved, or a photo held. A write on its way is not in this count,
 * because it lands by itself. What offers a reload says so while one waits (`useUnsavedWork`). */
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

/** The page asks before it unloads while `active`: typed work the person has not put anywhere yet.
 *  The one home of that guard; Pricing (unsaved prices) and Orders (a paste) both call it. The hash
 *  router asks `confirmLeave` for the in-app half, so one registration covers both. */
export function useLeaveWarning(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined
    const release = holdUnsavedWork()
    guarded += 1
    return () => {
      release()
      guarded -= 1
    }
  }, [active])
}

/** True when the person may move to another screen: nothing is guarded, or they said leave. */
export function confirmLeave(): boolean {
  return guarded === 0 || window.confirm('Leave this screen? What you typed here is not saved yet.')
}
