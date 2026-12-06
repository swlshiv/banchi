# D306 — .worktreeinclude carries local env files

**Settled 2026-09-28, on the owner's ruling.** Amends the Makefile's old `worktree-setup` argument that `.env` is deliberately not copied (a secret copied around a disk ends up somewhere nobody tracks, and T1 does not need it once the cache is warm).

**What it does.** `.worktreeinclude` at the root lists two paths: `.env` and `.claude/settings.local.json`. Claude Code copies a file into each new worktree only when it matches that list AND is gitignored. Both are gitignored, and the list itself is tracked. `make worktree-setup` still copies no secret. Only Claude Code's own worktree creation reaches these files. `.env.local` is not in the list, by the owner's ruling. <!-- ste-disable-line STALE003 -->

**Why the owner chose it.**
- A worktree session can run paid identify runs. Without `.env` it cannot, and the owner wants it to.
- A copied `.claude/settings.local.json` may carry an agent-cap raise. The owner's config watch still sees it, because the watch reads the file's expiry (`_agentCapUntil`), not the tree it sits in. <!-- ste-disable-line STALE003 -->

**What protects the old argument's outcome now.** The copy is one owner-named list, tracked and reviewable. A session never reads, prints or copies these files' contents. `.env` stays ignored, so it cannot be committed.
