---
paths:
  - "server/**"
---

# The capture server

- **The capture server is threaded. Restart it only after the owner says yes**, except the supervisor's own restart after a merge. It is `class CaptureServer(ThreadingHTTPServer)` in
  `server/capture_server.py`, with `request_queue_size = 128` and `CaptureHandler.timeout = 15`.
  `REQUEST_SLOTS = 4` bounds executing reads and read-only POSTs. `WRITE_SLOTS = 4` bounds every other
  write, so a write never waits for a read. `LOG_SLOTS = 1` bounds `POST /app-log` alone. Their one pool has `POOL_WORKERS = 32`. `PHOTO_SLOTS = 4` bounds `/photo/` and `/assets/`
  GETs and the cheap lock-free reads in `PHOTO_LANE_EXACT`, `/status` first (refusal `photo_busy`). The pool is safe over HTTP/1.1 only because every response sends
  `Connection: close` (DEBT11, a long write keeps its slot). Ask the owner before `make up ARGS=--restart`, `make down` or `make up`, and name the reason.
  The restart that follows a merged change needs no ask: the D176 (the primary checkout syncs) supervisor fires it after 5 idle minutes
  (`serve.IDLE_SECONDS`) or at its cap (`serve.HOLD_CAP_SECONDS`). Those commands still ask.
  The `server concurrency` row of `make docs-audit` reads these figures.
- **A secret stays on the server** (D326, the TCGTracking pipe; D320, the Card Ladder login token). The TCGTracking key and `CARDLADDER_REFRESH_TOKEN` live in the gitignored `.env`.
  The server never sends one to the browser and never logs or prints it. **NOT MECHANIZED:** a machine cannot see that a new route or log line leaks a value it did not know was secret.
- **A sold card's photograph is reclaimed on purpose** (D89, reclaimed on purpose): `POST /boxes/<box>/photos/reclaim` deletes sold
  photographs and keeps every record.
