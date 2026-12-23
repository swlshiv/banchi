#!/usr/bin/env bash
# WorktreeCreate hook. The shared `session-setup create` of claude-settings makes the worktree and
# sets it up from .session-setup.json. The rest of this file is the fallback for a machine without
# that command: a plain `git worktree add`, with no setup of its own.
#
# The fallback makes what the command makes: `<main>/.claude/worktrees/<name>` on branch
# `worktree-<name>`, cut from a freshly fetched origin/main, or that branch where it is there.
# `--no-track`: upstream tracking writes the shared .git/config, and parallel creations race on
# its lock. `git worktree add` also races itself (a sibling's half-written
# .git/worktrees/<n>/commondir), so the add runs under a file lock that the system frees when its
# holder dies.
#
# settings.json runs the copy at $CLAUDE_PROJECT_DIR, the tree the session launched in, never the
# cwd copy.
#
# Contract: stdin is JSON with `name`. Stdout holds the absolute path and nothing else. A non-zero
# exit fails the creation. scripts/session-teardown.sh removes the tree again.

set -uo pipefail

# The clone is the one that holds the payload's `cwd`, else this process's folder, in both paths.
# Never the folder of this file: a test runs this copy against a throwaway clone.
# Stdin is not read before this: the command reads the payload itself.
shared="$HOME/.claude/bin/session-setup"
[ -x "$shared" ] && exec "$shared" create --tree "$PWD"

exec 3>&1 1>&2
payload="$(cat)"
field() {
  printf '%s' "$payload" | python3 -c 'import json,sys; print(json.load(sys.stdin).get(sys.argv[1]) or "")' "$1" 2>/dev/null
}
name="$(field name)"
case "$name" in
  ""|*..*|/*|*[!A-Za-z0-9._/-]*) echo "worktree-create: bad name '$name'"; exit 1 ;;
esac
cwd="$(field cwd)"
if [ -n "$cwd" ]; then cd "$cwd" || exit 1; fi

common="$(git rev-parse --path-format=absolute --git-common-dir)" || exit 1
main="$(dirname "$common")"
path="$main/.claude/worktrees/$name"
branch="worktree-$name"

# fd 3 is Claude Code's stdout. Every child gets it closed (3>&-).
if git -C "$main" worktree list --porcelain 3>&- | grep -qx "worktree $path"; then
  [ -d "$path" ] && { echo "$path" >&3; exit 0; }   # re-entry: the tree is already there
  git -C "$main" worktree prune 3>&-               # deleted by hand: drop the record, remake it
fi

GIT_TERMINAL_PROMPT=0 git -C "$main" -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=20 \
  fetch --quiet origin main 3>&- || echo "worktree-create: fetch failed, using the last fetched origin/main"
base=origin/main
git -C "$main" rev-parse --verify --quiet "$base" >/dev/null 3>&- || { base=HEAD; echo "worktree-create: no origin/main, cutting from HEAD"; }

if git -C "$main" rev-parse --verify --quiet "refs/heads/$branch" >/dev/null 3>&-; then
  args=("$path" "$branch")
else
  args=(--no-track -b "$branch" "$path" "$base")
fi

# The lock's descriptor is not inherited, so nothing the add leaves running holds it.
python3 - "$common/banchi-worktree-add.flock" git -C "$main" worktree add "${args[@]}" 3>&- <<'PY' || exit 1
import fcntl, subprocess, sys
with open(sys.argv[1], "a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    sys.exit(subprocess.run(sys.argv[2:], stdin=subprocess.DEVNULL).returncode)
PY

echo "$path" >&3
