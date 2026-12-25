/* app/src/newerBuild.tsx: the one home of the offer of a newer build (D138, D313).
 *
 * The server serves another build than this page was made from (`server.ts` `onNewerBuild`), so one toast
 * stands with a Reload press, until it is pressed or closed. It is offered once for one build, nothing else
 * on screen moves, and nothing reloads by itself. While something is not saved or still on its way the page
 * holds unload, and the press asks first (`useLeaveWarning.ts` `reloadAfterAsking`). */
import { useEffect } from 'react'
import { ToastLine, ToastPress, toast, toastStands } from './kit/toast'
import { onNewerBuild } from './server'
import { reloadAfterAsking, useUnsavedWork } from './useLeaveWarning'

/** The build last offered, and its toast. Kept past a remount of the shell, so a closed offer stays closed. */
let offered: string | null = null
let offer: number | null = null

/** The line says so while something waits on the person. Both lines share one Reload: the press that leaves a
 *  typed price box stores it, which changes the line, and the same press must still reload. */
function OfferLine() {
  const waits = useUnsavedWork()
  return (
    <div className="build-offer">
      <ToastLine
        current={waits ? 'unsaved' : 'ready'}
        press={<ToastPress onPress={reloadAfterAsking}>Reload</ToastPress>}
        states={{
          ready: { text: 'This page still runs the old one.' },
          unsaved: { tone: 'warn', icon: 'alert', text: 'Not saved yet. Reload asks first.' },
        }}
      />
    </div>
  )
}

function say(served: string): void {
  if (served === offered) return
  offered = served
  /* An offer still standing covers a later build: Reload takes the newest one. */
  if (offer !== null && toastStands(offer)) return
  offer = toast({ kind: 'status', icon: 'refresh', title: 'A newer Banchi is ready', ttlMs: 0, keep: true, extra: <OfferLine /> })
}

/** The shell's own: the screen that has no toast stack offers nothing. */
export function useNewerBuildOffer(enabled: boolean): void {
  useEffect(() => (enabled ? onNewerBuild(say) : undefined), [enabled])
}
