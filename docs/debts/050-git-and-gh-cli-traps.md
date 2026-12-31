## DEBT50 — git traps hit from this checkout

**What.** `git` has traps that sessions hit from this checkout, and each one is listed below.

- **`git push` fails with HTTP 400 on a pack over 1 MiB, from this Mac.** Apple Git 2.39.3 switches to chunked transfer past `http.postBuffer`'s 1 MiB default, and something on the network path rejects it (`send-pack: unexpected disconnect`). An empty `git ls-remote origin` is the tell that nothing landed. Fix: `git config http.postBuffer 524288000`, per repo, and again in a fresh clone.
- **Never leave `main` checked out in a worktree.** While a worktree holds `main`, the primary checkout cannot switch back to it: `scripts/primary_sync.py` runs `git switch main`, and git refuses that.
- **Batching a session's own PRs into one integration PR.** Three branches that append a test at one point in a spec file defeat a three-way merge: rebuild the file from the base plus each branch's pure appends. A conflict in a `docs/map/` decisions line keeps both sides' decision slugs.
