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
| `venv` | In the background, `scripts/venv-files.py`: a copy-on-write copy of the main checkout's `.venv`, else `make venv` |
| `app packages` | A copy-on-write clone of the main checkout's `app/node_modules`, else `npm ci` in the background |

**Nothing about Python holds up a creation.** A tree copies the main checkout's `.venv` when
`.venv/.deps-stamp` is there, `requirements.txt` in main is the tree's byte for byte, and it is
not newer than the stamp. The copy costs seconds and next to no disk. It is made aside in the
tree's git dir and renamed into place, so `.venv` is whole or absent. Before the rename, its
scripts and `pyvenv.cfg` are pointed at the tree: a `pip` that still named main's `.venv` would
install into the main checkout. With no current `.venv` in main, or a file system that cannot
clone, the step runs `make venv`, which costs a full install of real disk per tree. A main
checkout whose `.venv` is behind `requirements.txt` puts every new tree on that path until
someone runs `make venv` there. Setup never does.

The app packages step writes the digest of `app/package-lock.json` into
`app/node_modules/.banchi-lock`. That is the receipt `scripts/serve.py` `npm_install_owed`
reads, so `make up` credits the install.

**Who calls it.** `scripts/worktree-create.sh` calls `create`. `scripts/worktree-guard.sh`
calls `start`, for a session in a worktree or a cloud clone and for the git `post-checkout` hook.
`make worktree-setup` calls `run --wait`, then `make venv`, and fails when the command is missing.

**Without the command**, on CI or a machine without claude-settings, creation makes a plain
tree with `--no-track` under a file lock, and nothing is set up. `scripts/worktree-guard.sh`
says so in one line, in a worktree and in a cloud clone. A cloud clone then has no git hook.

**A step's text stays in its log.** `scripts/worktree-guard.sh` and `make worktree-setup` run
the `harness files` script once more, so a missing source is said to the session and the
terminal, and is tried again. The step itself runs until it leaves `.serve/harness-files.done`.
A missing source is a note. A failed copy or link fails the step.

**The main checkout is never set up or written.**

**Two changes on the Mac are accepted.** A new worktree gets `.env` through `.worktreeinclude`
(D306, worktree local env files). A desktop worktree session gets its own setup, because the
hook reads the payload's `cwd`.

**A cloud session's clone is set up by the same command.** `CLAUDE_CODE_REMOTE=true` marks the
clone, and `scripts/worktree-guard.sh` calls `start` above the primary checkout's sync, then exits.
In a real cloud session, `create` made and set up a worktree, and `start` on the bare clone armed
the git hooks in 1 s and had `.venv` and `app/node_modules` complete after 21 s, with exit 0 and a
clean tree; the command was there before the SessionStart hook ran. At that start a
claude-settings hook printed `repo setup check: unknown, it did not finish (exit 143)`, cause unread.
The `venv` step's `done` file is `.venv/.requirements-digest`, the digest of `requirements.txt`,
so a changed file is installed again at the next start. `scripts/venv-files.py` writes it after a
full success only. A `.venv` with no such file that `.venv/.deps-stamp` calls current gets the file
and no install. `make venv` itself writes the stamp alone.

**`NPM_GUARD` stays.** A `make` target that needs `app/node_modules` still refuses with a
one-line fix. A background install that is logged and announced is not a hidden one.

Kind: build
Plan: docs/decisions/D257-worktrees-provision-node-modules.md#the-ruling (all)
