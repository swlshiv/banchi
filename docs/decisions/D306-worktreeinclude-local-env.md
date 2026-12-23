# D306 — .worktreeinclude carries local env files

**Settled 2026-09-28, on the owner's ruling.** Amends the Makefile's old `worktree-setup` argument that `.env` is deliberately not copied (a secret copied around a disk ends up somewhere nobody tracks, and T1 does not need it once the cache is warm).

**What it does.** `.worktreeinclude` at the root lists two paths: `.env` and `.claude/settings.local.json`. A file is copied into a new worktree only when it matches that list AND is gitignored. Both are gitignored, and the list itself is tracked. The copy is made at creation, by claude-settings' `session-setup create`, which `scripts/worktree-create.sh` calls. A `WorktreeCreate` hook turns off Claude Code's own copy. `make worktree-setup` still copies no secret, and neither does the creation fallback for a machine without that command. `.env.local` is not in the list, by the owner's ruling. <!-- ste-disable-line STALE003 -->

**Why the owner chose it.**
- A worktree session can run paid identify runs. Without `.env` it cannot, and the owner wants it to.
- A copied `.claude/settings.local.json` may carry an agent-cap raise. The owner's config watch still sees it, because the watch reads the file's expiry (`_agentCapUntil`), not the tree it sits in. <!-- ste-disable-line STALE003 -->

**What protects the old argument's outcome now.** The copy is one owner-named list, tracked and reviewable. A session never reads, prints or copies these files' contents. `.env` stays ignored, so it cannot be committed.
