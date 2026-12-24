import { useEffect } from 'react'

/* One sentence per live guard, newest last. */
const guarded: string[] = []

/** Makes the page ask before it unloads, until the returned release is called. Used alone for a write of several
 *  requests that a reload would cut short: a move to another screen asks nothing, because the write goes on there. */
export function holdUnload(): () => void {
  const warn = (event: BeforeUnloadEvent) => event.preventDefault()
  window.addEventListener('beforeunload', warn)
  return () => window.removeEventListener('beforeunload', warn)
}

/** The page asks before it unloads while `active`: work the person has not put anywhere yet. The one
 *  home of that guard; Pricing (unsaved prices), Orders (a paste) and Capture (a photo not yet saved)
 *  call it. The hash router asks `confirmLeave` for the in-app half, so one registration covers both.
 *  `sentence` is what that half asks; the browser words its own box on a reload. */
export function useLeaveWarning(active: boolean, sentence = 'What you typed here is not saved yet.'): void {
  useEffect(() => {
    if (!active) return undefined
    const release = holdUnload()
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
