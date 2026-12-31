## 31 — The path guard never reads code, so a decision cited by path in a comment goes unchecked

**What.** `check_paths` (the `paths` row) is called only with markdown files. A decision cited by its filename in a code comment is never resolved, and a mistyped one is invisible. `decision ids in code` resolves a bare `D<n>` in `.py`, `.ts`, `.tsx`, `.css` and `.js`, and never reads the path around it. A dead path citation once shipped this way. The path cites in code are id citations now; nothing refuses a new one.

**Outcome at risk.** A dead path citation ships unnoticed.

**Closes when.** The `paths` row, or a sibling row, opens the file types that can carry one.
