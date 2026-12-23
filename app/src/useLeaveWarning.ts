import { useEffect } from 'react'

/* One sentence per live guard, newest last. */
const guarded: string[] = []

/** The page asks before it unloads while `active`: work the person has not put anywhere yet. The one
 *  home of that guard; Pricing (unsaved prices), Orders (a paste) and Capture (a photo not yet saved)
 *  call it. The hash router asks `confirmLeave` for the in-app half, so one registration covers both.
 *  `sentence` is what that half asks; the browser words its own box on a reload. */
export function useLeaveWarning(active: boolean, sentence = 'What you typed here is not saved yet.'): void {
  useEffect(() => {
    if (!active) return undefined
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    guarded.push(sentence)
    return () => {
      window.removeEventListener('beforeunload', warn)
      guarded.splice(guarded.indexOf(sentence), 1)
    }
  }, [active, sentence])
}

/** True when the person may move to another screen: nothing is guarded, or they said leave. */
export function confirmLeave(): boolean {
  return guarded.length === 0 || window.confirm(`Leave this screen? ${guarded[guarded.length - 1]}`)
}
