# Live critique of the site (dev only)

The owner clicks an element on the running site, types a note, and a Claude session receives it with the
component and source file. Two tools, both dev-only: Agentation (notes and threads) and React Grab (exact file and line on paste).

## How a session connects to the notes

1. `python3 scripts/notes-mcp.py --install` once per checkout. It runs `npm ci` in `scripts/notes-mcp/`
   (pinned `agentation-mcp`; install scripts are off). The notes server binds 127.0.0.1 only. The script launches nothing until this is done.
2. Start `claude` in the checkout. `.mcp.json` registers `agentation`, which runs `scripts/notes-mcp.py`. Approve the
   project server when Claude Code asks.
3. `make dev`, open the site, click the Agentation button (bottom-right), click an element, type, press Return.
4. The session calls `agentation_get_all_pending`, then `agentation_acknowledge`, `agentation_reply` and
   `agentation_resolve`. `agentation_watch_annotations` blocks until the next note.
5. For exact file and line without a note: the React Grab pill (bottom-middle) turns on select mode; click an element and paste.

`scripts/notes-mcp/package.json` overrides `zod` to 4.x. `agentation-mcp` 1.3.2 asks for `^3.25.76`, and zod below 4.6.6
can use up memory on a very large list. Remove the override when `agentation-mcp` asks for zod 4 itself. When you
change the version of `agentation-mcp` or `zod`, start the server again and call a tool with a wrong argument type.

On the owner's real store (the main checkout), once the change is on main and the checkout has synced: run
`python3 scripts/notes-mcp.py --install` in that folder, start `claude` there and approve `agentation`, then open the
dev site. Its notes port is the dev port plus 1000. Neither tool is in a production or demo build.

Each checkout has its own notes port, the Vite port plus 1000 (`server/ports.py` `notes_port`, twin
`app/devPort.ts` `notesPort`; `python3 scripts/notes-mcp.py --print-port`). Vite bakes it into the page, so a worktree's toolbar posts only to that
worktree's server. The first session in a checkout starts the HTTP server; a second session finds the port taken and reads from it.
Notes live in memory (`AGENTATION_STORE=memory`) and end with the session that started the server.

## What each tool gives, measured on React 19 and Vite 7

| Tool | Component chain | File and line |
| --- | --- | --- |
| Agentation 3.1.2 | yes (`<App> <ReadScope> <Home> <Page> h1`) | file yes, line wrong. It reported a line in `src/kit/Page.tsx` that was the wrong place for the `<h1>`, which sits far below it. Trust the chain, not the line. |
| React Grab 0.2.0 with `app/src/devGrab.ts` | yes | right file and line (the `Page` component's `<h1>`, in `app/src/kit/Page.tsx`) |

A second check on the owner's own notes: Agentation reported `src/App.tsx` line 1544 for the sidebar's "Capture" link, but
`app/src/App.tsx` has 1538 lines. For the empty-box message it reported `src/BoxBrowse.tsx` line 494, a comment line, while the
element is drawn in `app/src/kit/index.tsx` (`EmptyState`). Agentation's line is not reliable here, and its file can name the wrong component.

React Grab as shipped writes no line outside Next.js, and Vite's source maps leave it only a file's bare name.
`devGrab.ts` supplies both. It depends on React Grab reading Vite's inline source map through `fetch`, which the dev CSP allows for `data:`.

## Thread round trip, proved on the owner's note

The owner's note "does this work" (Sidebar's "Capture" link, `<App> <Sidebar> <NavLink>`) arrived in `/pending` on the notes port
with its component chain, CSS path and computed styles. Acknowledge, reply and resolve left it `resolved` with three agent
messages in its thread. The first pass ran as the HTTP calls the MCP tools make, because that session had not loaded the project
MCP server. A session started afterwards had the `agentation_*` tools loaded, and `agentation_get_all_pending`,
`agentation_acknowledge`, `agentation_reply` and `agentation_resolve` did the same on the owner's "test" note (the "No boxes yet"
empty state). That is the real path a session uses.

## React Grab and Agentation share clicks

Both read page clicks on `document`. With Agentation's toolbar open, a click meant for React Grab opened Agentation's note box
and copied nothing, so React Grab looked dead. `app/src/devGrab.ts` now (1) marks React Grab's overlay with
`data-feedback-toolbar`, which Agentation ignores, so the pill takes its own presses, and (2) while select mode is on, stops page
clicks before Agentation's listeners (`stopImmediatePropagation` on `document`, added right after React Grab starts; `main.tsx`
starts React Grab first so its listener comes before Agentation's). Agentation's own toolbar keeps its clicks. Checked in the
Browser pane with the toolbar open: the click copied the empty-state heading's component, `EmptyState` in `app/src/kit/index.tsx` (the right file, where Agentation named `BoxBrowse.tsx`), and opened no note box.
Not checked: the Cmd+C key gesture, and the paste in a real browser tab (the pane showed the copy call, not the clipboard).

## Outbound calls

| Call | Status |
| --- | --- |
| Page to this checkout's notes port (`http://localhost:<notes port>`) | the tool's purpose |
| `react-grab.com/api/version` ping | off (`telemetry: false`, and `core` entry so nothing starts first) |
| Google Fonts `@import` inside React Grab's shadow root | blocked by the dev CSP (`style-src`) |
| `react-grab.com/open-file?url=<local path>` | not in `core`; the dev CSP does not name it |
| `agentation-mcp-cloud.vercel.app` | only with `AGENTATION_API_KEY`, which the launcher removes |
| Webhooks | only with `AGENTATION_WEBHOOK_URL` or `AGENTATION_WEBHOOKS`, which the launcher removes |
| `npm ci --ignore-scripts` in `scripts/notes-mcp/` | npm registry only (install scripts off, so no GitHub fetch for `better-sqlite3`); only on `--install` |

The dev CSP (`vite.config.ts` `DEV_CSP`) lists the only origins the page may reach. No Agentation or React Grab
code, and none of their ports, is in the production or demo bundle (`make` builds checked, see the PR).

## Shared or banchi-only, if this is lifted into claude-settings

- Shared: the launcher pattern (`.mcp.json` plus a script that picks a per-checkout port, memory store, cloud and webhook env removed), the
  `telemetry: false` + `core` entry rule, the CSP fence, this table of outbound calls.
- Banchi-only: `notes_port` in the slot scheme, `devGrab.ts` path mapping (`import.meta.glob`), `DEV_CSP` ports.
- `agentation-mcp` is PolyForm Shield 1.0.0, not MIT: free to use here, and it bars offering a competing product.
  React Grab and Agentation's browser package are MIT-style. Read the license before it goes into every repo.
