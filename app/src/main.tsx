import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Order matters: tokens define the custom properties base.css and every component read.
import './tokens.css'
import './base.css'
import './kit.css'

import { App } from './App'

// Step 7a's shell. The gallery was the whole app at step 6 and is now the /gallery route —
// it stays in the build because a component sheet that is rendered by the build is a
// component sheet that cannot go stale. App owns which of the three screens is showing;
// this file owns only the mount and the stylesheet order.
const root = document.getElementById('root')
if (root === null) throw new Error('index.html has no #root to mount into')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// DEV ONLY: Agentation, the click-an-element-and-leave-a-note toolbar the owner critiques screens
// with. `import.meta.env.DEV` is replaced by `false` in `vite build`, so Rollup drops the branch
// and the dynamic import inside it, and the production bundle never names the package. It mounts
// in its own root beside #root, so App, its tree and its styles are untouched. The toolbar
// reaches a Claude session through the MCP server only when VITE_AGENTATION_ENDPOINT names one;
// without it, a note is copied by hand.
if (import.meta.env.DEV) {
  void import('agentation').then(({ Agentation }) => {
    const host = document.createElement('div')
    document.body.append(host)
    const endpoint: unknown = import.meta.env.VITE_AGENTATION_ENDPOINT
    createRoot(host).render(
      <Agentation endpoint={typeof endpoint === 'string' && endpoint !== '' ? endpoint : undefined} />,
    )
  })
}
