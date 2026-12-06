# Live critique of the site (dev only)

The owner clicks an element on the running site, types a note, and a Claude session receives it with the
component and source file. Two tools, both dev-only: Agentation (notes and threads) and React Grab (exact file and line on paste).

## How a session connects to the notes

1. `python3 scripts/notes-mcp.py --install` once per checkout. It runs `npm ci` in `scripts/notes-mcp/`
   (pinned `agentation-mcp`). The script launches nothing until this is done.
2. Start `claude` in the checkout. `.mcp.json` registers `agentation`, which runs `scripts/notes-mcp.py`. Approve the
   project server when Claude Code asks.
3. `make dev`, open the site, click the Agentation button (bottom-right), click an element, type, press Return.
4. The session calls `agentation_get_all_pending`, then `agentation_acknowledge`, `agentation_reply` and
   `agentation_resolve`. `agentation_watch_annotations` blocks until the next note.
5. For exact file and line without a note: the React Grab pill (bottom-middle) turns on select mode; click an element and paste.

Each checkout has its own notes port, the Vite port plus 1000 (`server/ports.py` `notes_port`, twin
`app/devPort.ts` `notesPort`; `python3 scripts/notes-mcp.py --print-port`). Vite bakes it into the page, so a worktree's toolbar posts only to that
worktree's server. The first session in a checkout starts the HTTP server; a second session finds the port taken and reads from it.
Notes live in memory (`AGENTATION_STORE=memory`) and end with the session that started the server.

## What each tool gives, measured on React 19 and Vite 7

| Tool | Component chain | File and line |
| --- | --- | --- |
| Agentation 3.1.2 | yes (`<App> <ReadScope> <Home> <Page> h1`) | file yes, line wrong. It reported a line in `src/kit/Page.tsx` that was the wrong place for the `<h1>`, which sits far below it. Trust the chain, not the line. |
| React Grab 0.2.0 with `app/src/devGrab.ts` | yes | right file and line (the `Page` component's `<h1>`, in `app/src/kit/Page.tsx`) |

React Grab as shipped writes no line outside Next.js, and Vite's source maps leave it only a file's bare name.
`devGrab.ts` supplies both. It depends on React Grab reading Vite's inline source map through `fetch`, which the dev CSP allows for `data:`.

## Outbound calls

| Call | Status |
| --- | --- |
| Page to this checkout's notes port (`http://localhost:<notes port>`) | the tool's purpose |
| `react-grab.com/api/version` ping | off (`telemetry: false`, and `core` entry so nothing starts first) |
| Google Fonts `@import` inside React Grab's shadow root | blocked by the dev CSP (`style-src`) |
| `react-grab.com/open-file?url=<local path>` | not in `core`; the dev CSP does not name it |
| `agentation-mcp-cloud.vercel.app` | only with `AGENTATION_API_KEY`, which the launcher removes |
| Webhooks | only with `AGENTATION_WEBHOOK_URL` or `AGENTATION_WEBHOOKS`, which the launcher removes |
| `npm ci` in `scripts/notes-mcp/` | npm registry, and GitHub releases for `better-sqlite3`'s prebuilt binary; only on `--install` |

The dev CSP (`vite.config.ts` `DEV_CSP`) lists the only origins the page may reach. No Agentation or React Grab
code, and none of their ports, is in the production or demo bundle (`make` builds checked, see the PR).

## Shared or banchi-only, if this is lifted into claude-settings

- Shared: the launcher pattern (`.mcp.json` plus a script that picks a per-checkout port, memory store, cloud and webhook env removed), the
  `telemetry: false` + `core` entry rule, the CSP fence, this table of outbound calls.
- Banchi-only: `notes_port` in the slot scheme, `devGrab.ts` path mapping (`import.meta.glob`), `DEV_CSP` ports.
- `agentation-mcp` is PolyForm Shield 1.0.0, not MIT: free to use here, and it bars offering a competing product.
  React Grab and Agentation's browser package are MIT-style. Read the license before it goes into every repo.
