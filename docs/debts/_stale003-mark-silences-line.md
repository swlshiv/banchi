---
id:
title: an ste-disable-line STALE003 mark silences its whole line, and nothing limits marks to gitignored cites
---

## DEBT-stale003-mark-silences-line — an ste-disable-line STALE003 mark silences its whole line, and nothing limits marks to gitignored cites

**What.** An `ste-disable-line STALE003` mark silences STALE003 for every cite on its line, and no check limits a mark to a cite of a gitignored file, so a later mark on a line with a dead cite passes.

- **Measured.** In a scratch repo, a line citing a path under `scripts/` that no commit tracks and ending in the mark was not reported by `stale_cites --tree`, which exited 1 on the unmarked findings only. The shared reader is `lint/stale_cites.py` `disabled`. 24 lines in this repo carry the mark (`docs/notes/tree-cites-gitignored-cites.md`).
- **Not fixed.** The mark is the shared tool's own escape and this repo may not widen the shared tool. The marks come out when the claude-settings step `stale-cites-banchi-gaps` merges, which ends the cause (claude-settings decision `stale-cites-whole-tree`).
- **Closes when.** The marks are deleted after that merge, or a check refuses a mark on a line that names a tracked or missing path.
- **Outcome at risk.** A dead cite in prose passes the tree check for as long as a mark sits on its line, and a reader follows a path that does not exist.
