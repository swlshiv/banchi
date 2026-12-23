# D257 — Worktrees provision node_modules

## The ruling

**A new worktree gets its untracked setup with no step from a person.** It holds the tracked
files only. Without `app/node_modules`, `.venv` and the harness cache, tsc, lint and the
harness fail with messages that never name the worktree.

**Banchi names its steps, and the shared command does the rest.** `.session-setup.json` lists
them. claude-settings' `session-setup` runs them, and its own record and tests cover the
clone from the main checkout, the background install, its lock and a killed run.

| Step | What it does |
|---|---|
| `git hooks` | `make hooks`, in a cloud clone |
| `harness files` | `scripts/harness-files.sh` copies the T1 cache and links the image mirror |
| `app packages` | A copy-on-write clone of the main checkout's `app/node_modules`, else `npm ci` in the background |
| `venv` | `make venv`, once per tree |

The app packages step writes the digest of `app/package-lock.json` into
`app/node_modules/.banchi-lock`. That is the receipt `scripts/serve.py` `npm_install_owed`
reads, so `make up` credits the install.

**Who calls it.** `scripts/worktree-create.sh` calls `create`. `scripts/worktree-guard.sh`
calls `start`, for a session in a worktree and for the git `post-checkout` hook.
`make worktree-setup` calls `run --wait`, and fails when the command is missing.

**Without the command**, on CI or a machine without claude-settings, creation makes a plain
tree with `--no-track` under a file lock, and nothing is set up. A cloud session is the one
exception, below.

**A step's text stays in its log.** `scripts/worktree-guard.sh` and `make worktree-setup` run
the `harness files` script once more, so a missing source is said to the session and the
terminal. A missing source is a note. A failed copy or link fails the step.

**The main checkout is never set up or written.**

**Two changes on the Mac are accepted.** A new worktree gets `.env` through `.worktreeinclude`
(D306, worktree local env files). A desktop worktree session gets its own setup, because the
hook reads the payload's `cwd`.

**A cloud session's clone has its own block, until the shared command is proven there.**
`CLAUDE_CODE_REMOTE=true` marks the clone. `scripts/worktree-guard.sh` runs `make hooks`, then
`scripts/worktree-provision.sh` with `--app-only`, then `make venv` when `.venv/.deps-stamp` is
absent or older than `requirements.txt`. That block runs and exits above the primary
checkout's sync, which can switch the clone to an older main mid-run.
A worktree in a cloud session with no shared command gets `scripts/worktree-provision.sh` and
the same `make venv`. `scripts/cloud-setup-selftest.sh` proves both.

**`NPM_GUARD` stays.** A `make` target that needs `app/node_modules` still refuses with a
one-line fix. A background install that is logged and announced is not a hidden one.

Kind: build
Plan: docs/decisions/D257-worktrees-provision-node-modules.md#the-ruling (all)
