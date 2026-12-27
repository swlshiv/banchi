/* app/src/newerBuild.tsx: the one home of the offer of a newer build (D138, D313).
 *
 * The server serves another build than this page was made from (`server.ts` `onNewerBuild`). The offer comes
 * once for a build, on the next screen that the person opens, and lives as long as a receipt. Capture takes none,
 * since every message there lies over the counts of the sitting and a run may start at once: an offer that still
 * stands goes on arrival there, and its build counts as not offered. `#/runs` takes none,
 * since it opens Review with the Runs sheet, and no screen does under an open layer: the offer waits for the next
 * screen. Nothing reloads by itself, and where something holds the page the press asks first
 * (`useLeaveWarning.ts` `reloadAfterAsking`). */
import { useEffect, useRef } from 'react'
import { overlayOpen } from './kit/overlay'
import { ToastLine, ToastPress, dismissToast, toast, toastStands } from './kit/toast'
import { onNewerBuild } from './server'
import { reloadAfterAsking, useUnsavedWork } from './useLeaveWarning'

/** The newest build the server named, the builds offered, and the last offer's build and toast. Kept past a remount
 *  of the shell, so a build is offered once. */
let named: string | null = null
const offered = new Set<string>()
let offer: { readonly build: string; readonly id: number } | null = null

const NO_OFFER: readonly string[] = ['/capture', '/runs']

/** The line says so while something waits on the person. Both lines share one Reload, so a press begun while one
 *  line shows still lands when the other does. */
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
  named = served
}

/** Offers the recorded build on the screen at `path`. A build counts as offered only once its toast is posted. An
 *  offer still standing covers a later build, since Reload takes the newest one, so that build waits. */
function post(path: string): void {
  if (named === null || offered.has(named) || NO_OFFER.includes(path) || overlayOpen()) return
  if (offer !== null && toastStands(offer.id)) return
  offered.add(named)
  offer = { build: named, id: toast({ kind: 'status', icon: 'refresh', title: 'A newer Banchi is ready', ttlMs: 20000, extra: <OfferLine /> }) }
}

/** Takes down an offer that still stands, and counts its build as not offered, so a later screen offers it. */
function withdraw(): void {
  if (offer === null || !toastStands(offer.id)) return
  offered.delete(offer.build)
  dismissToast(offer.id)
}

/** The shell's own: the screen that has no toast stack offers nothing. */
export function useNewerBuildOffer(enabled: boolean, path: string): void {
  useEffect(() => (enabled ? onNewerBuild(say) : undefined), [enabled])
  /* On a change of screen, never at the first load. A frame later, so that a layer the move closes is gone. */
  const shown = useRef(path)
  useEffect(() => {
    if (shown.current === path) return undefined
    shown.current = path
    if (!enabled) return undefined
    if (path === '/capture') withdraw()
    const frame = window.requestAnimationFrame(() => post(path))
    return () => window.cancelAnimationFrame(frame)
  }, [enabled, path])
}
