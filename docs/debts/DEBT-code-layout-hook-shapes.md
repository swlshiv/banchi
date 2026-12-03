## DEBT-code-layout-hook-shapes — the pre-commit code-layout check passes lowercase, spaced and en-dash code shapes, and skips added lines that start with two plus signs

**What.** The pre-commit `code-layout` check matches only the uppercase, hyphen-joined printed code, so a code written in lowercase, with spaces, or with an en dash commits clean.

- **Measured.** `scripts/githooks/pre-commit` builds `code_re` from `[A-Z0-9]` groups of lengths 3, 4, 3 and 3, joined by hyphens. It reads the staged diff with `git diff --cached -U0`, then drops every added line whose text starts with two plus signs, because its `grep -vE` on three plus signs removes those lines. A line that starts that way is never checked. Read on `main`; the shapes were not run through the hook here.
- **Not fixed.** No lane has taken it.
- **Closes when.** The hook refuses each of the three shapes, and a self-test proves each refusal and proves that an added line starting with two plus signs is still checked.
- **Outcome at risk.** A live code card is a bearer instrument, and this repository is public. A card written in a shape the hook does not match reaches a commit that passes.
