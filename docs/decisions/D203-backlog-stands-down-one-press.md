# D203 — Backlog stands down by one previewed press

Kind: build
Plan: docs/decisions/D203-backlog-stands-down-one-press.md#d203--backlog-stands-down-by-one-previewed-press (web)

**Stale open orders are stood down by one explicit press, with the count in its label.** Never by a rule that runs on every fetch. Only a cancel and a completion close an order by themselves (D63), so a shipped order stays open until a person stands it down.

- **Shipped orders have their own press** (`app/src/Orders.tsx` `BacklogPrompt`, D113). It takes every open order whose status says shipped, one with a copy marked sold too: the recorded sale stays, and only the copies still owed are stood down. Its receipt's Undo reopens exactly the lines it closed. Pricing's press stands down the orders whose sent cards were sold with no pull.

- **Old orders have a previewed press over a cutoff the operator sees.** The rules below are this press's.

- **The predicate is never the status string.** A candidate is an order that is open (D63's narrowing), has recorded nothing against any of its lines, and was placed before the cutoff. Zero recorded is load bearing, since a part-pulled order is live work. A live `Ready to Ship` order also records zero, so a naive cutoff would sweep it. The guard is not a hard-coded status exclusion, which would reintroduce the client branching D91 refused. It is the preview's breakdown, which groups candidates by the feed's own status string with counts.

- **The write is `Ledger.close_line` with `CLOSE_SHIPPED_ELSEWHERE` and nothing else** ("it went out; this store did not track it"). Not `record_fill`. Many shipped from copies still on the shelf as `identified`. A fill would claim a copy left while it stays offered to the next buyer. It claims no copy and touches no count. The physical reconcile is `#/inventory`'s job.

- **One route, two bodies (`do_order_fetch`'s shape).** `do_order_reconcile` with `{preview: true, cutoff?}` walks the ledger and writes nothing. `{cutoff?}` closes every line of every candidate inside one `Store().write()`. `cutoff` defaults to today (US Central) and compares against the US Central day of `placed_at`, the day the order's row shows. An order with no readable `placed_at` is never a candidate.

- **It is idempotent by construction.** A closed line owes nothing and leaves `Ledger.unfulfilled()`, so a second press finds none and says so.

- **The reversal already exists.** `reopenLines` (`POST /orders/close` with `undo: true`, D113) reopens exactly the lines the press closed, however many, and the receipt hands it the closed `{source, number, sku}` lines. A line closed before the press keeps its reason.

- **Mechanized in T7:** the preview writes nothing. A part-pulled order and a terminal-status order are never candidates. The press closes as `shipped_elsewhere`, with the inventory table byte-identical. A second press is a no-op, and the reversal reopens. Not mechanized: whether the operator reads the breakdown above the button, since nothing can make a person look (D196's limit).
