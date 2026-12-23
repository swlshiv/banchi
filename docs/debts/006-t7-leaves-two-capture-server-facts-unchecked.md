## 6 — T7 leaves one capture-server fact unchecked

**What.** T7 never opens twenty connections against the capture server's accept backlog.

- **Twenty-way contention.** T7 runs two and four simultaneous captures, matching D5's two devices. Twenty-way is what found `request_queue_size` at its default of 5 (8 served, 12 reset by the OS). The `accept backlog` row of `make docs-audit` (`scripts/docs_audit/code_invariants.py`) pins `request_queue_size = 128` as text. No leg opens 20 connections.
**Outcome at risk.** The capture server resets captures under a burst, with `make harness` green.

**Closes when.** An on-demand T7 leg opens twenty connections against the accept backlog.
