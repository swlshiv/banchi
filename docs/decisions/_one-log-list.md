---
id:
title: Logging is one shared list of records, with a time on every line and one command to read them
---
# D-one-log-list — Logging is one shared list of records, with a time on every line and one command to read them

**Every record of what happened is named in one list, `store/records.py` `RECORDS`, every log line has a time, and `python3 scripts/what-happened.py <date>` reads all of them for a time the owner names.** The owner ruled that logging is one shared space, so that a session that is told of a fault does not miss a record it never knew about.

Kind: build
Plan: CLAUDE.md#commands (python)

- **A line** is the UTC time in milliseconds, then the text, at most 2 KB. The capture server, the reader's worker and `match prepare` get that form for everything they print, tracebacks too. A request line carries `ms=`.
- **Only secrets stay out**: the settings' keys, tokens and cookies, cookie and authorization headers, and code-card codes. Query strings, paths, names, typed notes and error messages are kept, because they help trace a fault. The log stays on the Mac and no line is copied into the repo.
- **One repeated line** writes at most 100 a minute, then one `dropped=` count. Request lines and slow-request lines are never dropped.
- **The browser's lines** go into the same log: `press`, `load`, `slow-input`, `freeze`, `error` and `dropped` (`app/src/pressLog.ts`, `POST /app-log`). A browser holds at most 500 lines, the newest, and 100 errors between two sends. The server writes a batch in one write, and its repeat limit counts the errors alone. Nothing of a password field is read, the public demo sends nothing, and a browser under automation sends nothing unless a spec turns the log on. Where the browser cuts a text short, it cuts between words, so that the server never gets half of a code. A press sent while it still waits (it has waited a minute, or the page is left) says `waiting` in place of `done`. A hidden page paints nothing, so no `paint` or `draw` time is taken there.
- **The server turns `capture.log` over itself** at 10 MB, keeps five, and deletes a turned one after 14 days.
- **A record stays apart from the one log** only where folding it in would lose something. `RECORDS` says why for each.
- **A log written anywhere else fails** the `one log list` row of `make docs-audit`: an append-mode open, or a name ending `.log` or `.out`, outside `store/records.py`. It reads every Python file but the tests (`harness/` and the selftests). The exemptions are a data ledger that the list names (`LEDGERS`), and the writes the check names, each with its reason (`scripts/docs_audit/code_invariants.py` `LOG_WRITES_ALLOWED`).

**What it cannot hold.** A press's `done` does not count a later poll or timer. A hung or crashed tab loses the lines it has not sent. No source map ships, so a stack position needs that build rebuilt. Job consoles, rescue logs, `.out` files and lines written before this have no line times: each is one entry. A motion trace is in the browser tab, so the command cannot read one. The check does not see a path built wholly from data and opened in `w` mode.
