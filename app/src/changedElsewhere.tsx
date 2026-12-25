/* app/src/changedElsewhere.tsx: the one home of the return read, and of the toast that says another window
 * changed what this screen shows (D313).
 *
 * A screen registers a read with `useChangedElsewhere`. On a return to the window (`focus` or
 * `visibilitychange`, one debounce, never a poll) every registered read runs once. If one differs from what
 * is drawn, one toast says so and nothing else on screen changes. Its press reads again and draws the new
 * answers, all of them or none. */
import { useEffect, useRef, useState } from 'react'
import { rereading } from './afterWrite'
import { ToastLine, ToastPress, dismissToast, toast, toastStands } from './kit/toast'
import { writeMark } from './server'

/** A screen's read of what it shows. `null`: the same, or nothing drawn to compare. A function: the answer
 *  differs, and calling it draws the new one. It throws when it could not read. `atPress` says that the press asked:
 *  a read that may stay silent on the return must still throw then, or the press would draw only a part. */
export type Reread = (atPress: boolean) => Promise<(() => void) | null>

/** Thrown when a write of this window's own is out: the store is ahead of the screen by no other window, so
 *  nothing is said, and a press stays a press. */
export class WriteOut extends Error {}

/** The write count, refused while a write or its re-reads are out. */
function quietMark(): number {
  const mark = writeMark()
  if (mark === null || rereading()) throw new WriteOut()
  return mark
}

/** A real return fires both events: the debounce makes them one read (`OrdersWalkPane.tsx`'s own). */
const RETURN_DEBOUNCE_MS = 300

type Reader = { readonly current: Reread }
const readers = new Set<Reader>()
/** The toast that stands, with the reads that found the difference: when the last of them leaves the screen,
 *  its toast goes too, so no press is left bound to a screen nobody is on. */
let shown: { readonly id: number; readonly owners: Set<Reader> } | null = null
let timer: number | undefined

const stands = () => shown !== null && toastStands(shown.id)

/** One read after another, because a burst of clients kills the capture server. */
async function readAll(atPress: boolean): Promise<{ reader: Reader; draw: () => void }[]> {
  const found: { reader: Reader; draw: () => void }[] = []
  const mark = quietMark()
  for (const reader of [...readers]) {
    const draw = await reader.current(atPress)
    if (draw !== null) found.push({ reader, draw })
  }
  /* A write that began while these read makes what they found, and what they did not, worth nothing. */
  if (quietMark() !== mark) throw new WriteOut()
  return found
}

async function look(): Promise<void> {
  if (stands()) return
  let found: Awaited<ReturnType<typeof readAll>>
  try {
    found = await readAll(false)
  } catch {
    return
  }
  const owners = new Set(found.map((entry) => entry.reader).filter((reader) => readers.has(reader)))
  if (owners.size === 0 || stands()) return
  const id = toast({ kind: 'status', title: 'This changed in another window.', ttlMs: 0, keep: true, extra: <ShowAgain /> })
  shown = { id, owners }
}

function onReturn(): void {
  if (document.visibilityState === 'hidden') return
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void look(), RETURN_DEBOUNCE_MS)
}

/** The press under the sentence. It reads first and draws only when every read landed. */
function ShowAgain() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const press = async () => {
    const id = shown?.id
    if (id === undefined) return
    setBusy(true)
    try {
      const found = await readAll(true)
      /* Dismissed while it read: the person kept the old answer. */
      if (!toastStands(id)) return
      for (const entry of found) entry.draw()
      dismissToast(id)
    } catch (err) {
      /* Pressed during a write: the press is left as it was, to be pressed again. */
      setFailed(!(err instanceof WriteOut))
    } finally {
      setBusy(false)
    }
  }
  const button = (words: string) => (
    <ToastPress busy={busy} onPress={() => void press()}>
      {words}
    </ToastPress>
  )
  return (
    <ToastLine
      current={failed ? 'failed' : 'held'}
      states={{
        held: { text: null, press: button('Show it again') },
        failed: { tone: 'danger', icon: 'alert', text: 'It did not load.', press: button('Try again') },
      }}
    />
  )
}

/** Register one read of what this screen shows, for as long as the caller is mounted. The latest closure
 *  runs, so a fresh function each render is fine. */
export function useChangedElsewhere(reread: Reread): void {
  const latest = useRef(reread)
  latest.current = reread
  useEffect(() => {
    const reader: Reader = latest
    if (readers.size === 0) {
      window.addEventListener('focus', onReturn)
      document.addEventListener('visibilitychange', onReturn)
    }
    readers.add(reader)
    return () => {
      readers.delete(reader)
      if (shown?.owners.delete(reader) === true && shown.owners.size === 0) dismissToast(shown.id)
      if (readers.size > 0) return
      window.clearTimeout(timer)
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [])
}
