import { formatElementInfo, getStack, init } from 'react-grab/core'

// DEV ONLY (imported from `main.tsx` inside its `import.meta.env.DEV` branch, so `vite build`
// drops this file and `react-grab` with it). React Grab: hover an element, press Cmd+C, and the
// paste holds the element and where its components live.
//
// WHY `react-grab/core` AND NOT THE PACKAGE ROOT: the root starts itself the moment it loads,
// with its version ping (a request to react-grab.com) ON. `core` starts nothing, so the one
// `init` below, with `telemetry: false`, is the only start.
//
// WHY `getContent` IS OURS. Out of the box, in an app that is not Next.js, React Grab writes a
// component's file without its line, and Vite's source maps give it the file's bare name
// (`Page.tsx`, not `src/kit/Page.tsx`). A session needs both. `getStack` reads each frame's
// line through the source map (the page's CSP must let `fetch` read a `data:` URL for that, see
// `vite.config.ts` `DEV_CSP`), and the folder comes from the list of source files below. A name
// that two files share stays bare.

// Every source file under `src/`, as a repo path (`app/src/kit/Page.tsx`). `import.meta.glob`
// is lazy: it loads nothing, it only lists. (The page's resource timings would list the loaded
// modules too, but the browser keeps only its first 250 and this app loads more.)
const sourcePaths: readonly string[] = Object.keys(import.meta.glob('/src/**/*.{ts,tsx}')).map(
  (path) => `app${path}`,
)

const folderFor = (bare: string, paths: readonly string[]): string => {
  const hits = paths.filter((path) => path === bare || path.endsWith(`/${bare}`))
  return hits.length === 1 && hits[0] !== undefined ? hits[0] : bare
}

const describe = async (element: Element): Promise<string> => {
  const [info, stack] = await Promise.all([formatElementInfo(element), getStack(element)])
  const paths = sourcePaths
  const where = new Map<string, string>()
  for (const frame of stack ?? []) {
    if (frame.functionName === undefined || frame.fileName === undefined) continue
    if (where.has(frame.functionName)) continue
    const line = frame.lineNumber === undefined ? '' : `:${frame.lineNumber}:${frame.columnNumber ?? 0}`
    where.set(frame.functionName, `${folderFor(frame.fileName, paths)}${line}`)
  }
  return info.replace(/in (\S+) \(at [^)]*\)/g, (whole, name: string) => {
    const place = where.get(name)
    return place === undefined ? whole : `in ${name} (at ${place})`
  })
}

// WHY SELECT MODE HIDES PAGE CLICKS FROM AGENTATION. While Agentation's toolbar is open it reads
// every click on the page and opens a note box, so a click meant for React Grab copied nothing.
// Both listen on `document` (capture): React Grab from load, Agentation from when its toolbar opens.
// A `document` listener added right after `init` therefore runs between them. While select mode is
// on it stops the event there, and every later listener on `document` with it. Agentation's own toolbar keeps its clicks. Select mode ends on the
// click that copies, a hair before the rest of that gesture, so the flag drops a moment late.
const MOUSE_EVENTS = ['mousedown', 'mouseup', 'mousemove', 'click'] as const

const hideClicksFromAgentation = (isOn: () => boolean): void => {
  for (const type of MOUSE_EVENTS) {
    document.addEventListener(
      type,
      (event) => {
        if (!isOn()) return
        const inToolbar = event
          .composedPath()
          .some((node) => node instanceof Element && node.tagName === 'AGENTATION-TOOLBAR')
        if (!inToolbar) event.stopImmediatePropagation()
      },
      { capture: true },
    )
  }
}

// Agentation leaves alone any click whose path holds `data-feedback-toolbar`. React Grab's overlay
// (one host element on `body`, with `data-react-grab`) gets that mark, so a press on the pill never
// opens a note box. The host is made after `init`, so wait for it.
const markGrabHost = (): void => {
  const mark = (): boolean => {
    const host = document.querySelector('[data-react-grab]')
    host?.setAttribute('data-feedback-toolbar', 'true')
    return host !== null
  }
  if (mark()) return
  const watch = new MutationObserver(() => {
    if (mark()) watch.disconnect()
  })
  watch.observe(document.body, { childList: true })
  setTimeout(() => watch.disconnect(), 10_000)
}

export const startGrab = (): void => {
  const api = init({
    telemetry: false,
    getContent: async (elements) => (await Promise.all(elements.map(describe))).join('\n\n'),
  })
  markGrabHost()
  let selecting = false
  hideClicksFromAgentation(() => selecting)
  api.registerPlugin({
    name: 'hide-clicks-from-agentation',
    hooks: {
      onActivate: () => {
        selecting = true
      },
      onDeactivate: () => {
        setTimeout(() => {
          selecting = false
        }, 300)
      },
    },
  })
}
