import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Order matters: tokens define the custom properties base.css and every component read.
import './tokens.css'
import './base.css'
import './kit.css'

import { App, AppBoundary } from './App'
import { startPressLog } from './pressLog'

// Step 7a's shell. The gallery was the whole app at step 6 and is now the /gallery route —
// it stays in the build because a component sheet that is rendered by the build is a
// component sheet that cannot go stale. App owns which of the three screens is showing;
// this file owns only the mount and the stylesheet order.
const root = document.getElementById('root')
if (root === null) throw new Error('index.html has no #root to mount into')

// Before the app mounts, so the press log hears a press ahead of every screen's own listener.
startPressLog()

createRoot(root).render(
  <StrictMode>
    <AppBoundary>
      <App />
    </AppBoundary>
  </StrictMode>,
)

// DEV ONLY: Agentation, the click-an-element-and-leave-a-note toolbar the owner critiques screens
// with. `import.meta.env.DEV` is replaced by `false` in `vite build`, so Rollup drops the branch
// and the dynamic import inside it, and the production bundle never names the package. It mounts
// in its own root beside #root and adds no node to App's tree. It is not inert, though: on mount
// the package wraps the page's setTimeout, setInterval and requestAnimationFrame, and it draws a
// fixed launcher in the bottom-right corner.
//
// NOT UNDER AUTOMATION. `navigator.webdriver` is true in a browser a test runner drives (Playwright,
// design-check) and false in the owner's own browser, so this skips exactly the runs whose
// assertions the launcher and the wrapped timers would disturb, and never the owner's dev use. An
// opt-in switch was refused because it would hide the toolbar from the owner until they set it.
//
// NOTES REACH A CLAUDE SESSION through THIS checkout's own notes server: `vite.config.ts` bakes
// its port (`VITE_NOTES_PORT`, from `server/ports.py` `notes_port`'s twin in `devPort.ts`), and
// `scripts/notes-mcp.py` (registered in `.mcp.json`) binds it. The endpoint is always set,
// because the toolbar's own fallback is to look for a server on 4747, which another checkout
// may hold. `VITE_AGENTATION_ENDPOINT` still wins as the operator's explicit override.
//
// REACT-GRAB sits beside it (`devGrab.ts`): hover an element, press Cmd+C, and the paste carries
// the element with its components' file and line. It adds no network call that
// `vite.config.ts`'s dev CSP does not name.
// React Grab starts first: its click shield (`devGrab.ts`) must sit before Agentation's listeners.
if (import.meta.env.DEV && !navigator.webdriver) {
  void import('./devGrab')
    .then(({ startGrab }) => {
      startGrab()
    })
    .then(() => import('agentation'))
    .then(({ Agentation }) => {
      const host = document.createElement('div')
      document.body.append(host)
      const override: unknown = import.meta.env.VITE_AGENTATION_ENDPOINT
      const port: unknown = import.meta.env.VITE_NOTES_PORT
      const endpoint =
        typeof override === 'string' && override !== '' ? override : `http://localhost:${String(port)}`
      createRoot(host).render(<Agentation endpoint={endpoint} />)
    })
}
