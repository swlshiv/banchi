---
id:
title: the compliance scorecard rewrite drops its STALE003 marks, so tree-cites reds every PR
---

## DEBT-compliance-rewrite-drops-marks — the compliance scorecard rewrite drops its STALE003 marks, so tree-cites reds every PR

**What.** `docs/health/compliance.md` is rewritten on each compliance-check run, which drops the two `ste-disable-line STALE003` marks on its rows, so the shared tree check then flags two cites of a gitignored file and every pull request goes red.

- **Measured.** The file opens "Rewritten in place on each run by compliance-check". Two of its rows name the gitignored local settings file and carry the mark. Before the marks, `stale_cites --tree` reported 25 findings on 24 lines, two of them in this file. The `records` job runs it through the `tree-cites` input in `.github/workflows/checks.yml` (claude-settings decision `stale-cites-whole-tree`).
- **Not fixed.** The marks are a stopgap until the claude-settings step `stale-cites-banchi-gaps` makes the shared check skip gitignored files. compliance-check is claude-settings' skill, so this repo does not change how it writes the rows.
- **Closes when.** That step merges and the marks are deleted, or compliance-check writes the two rows without a path cite.
- **Outcome at risk.** After the next scorecard run, every pull request on this repo fails `records` for a cite no author wrote, and the cause is two lines in a generated file.
