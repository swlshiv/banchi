#!/usr/bin/env bash
# SessionStart hook. Writes the launch config, syncs the main checkout or reports on it, starts
# a worktree's setup, and says which ports a worktree owns.
#
# WHY A WORKTREE NEEDS SETUP. It gets the TRACKED files and nothing else. .venv/,
# harness/.cache/ and app/node_modules/ are gitignored, and the failures their absence causes
# name numpy, a fixture's internals and an empty cache, never the worktree. The shared
# `session-setup` command of claude-settings does that setup, from the steps
# `.session-setup.json` names. A cloud session still has its own setup below.
#
# .claude/launch.json is written in EVERY checkout, because its absence is worse than its
# presence: it gets filled in from a template with a hardcoded port, which previews the MAIN
# TREE from a worktree while looking like it worked (D43).
#
# IT FAILS OPEN, ALWAYS, which is this repo's standing rule for hooks. A hook that can break a
# session is a hook that gets removed. Every path here exits 0.
#
# It is NOT on the commit path and must never be put there. D18: nothing that writes may
# run where a commit is decided.

set -uo pipefail
cd "$(dirname "$0")/.." 2>/dev/null || exit 0

# `.claude/launch.json` FIRST, AND ABOVE THE WORKTREE TEST, because it is the one thing here
# that is wanted in EVERY checkout — `ports.dev_port()` answers 5173 in the main tree by
# construction, so the same call is right everywhere and there is no branch to get wrong.
#
# IT IS ALSO THE ONE PROVISIONED THING WHOSE ABSENCE IS WORSE THAN ITS PRESENCE. The others
# degrade loudly: no venv and T6 says numpy, no cache and T1 refuses. A missing launch.json
# degrades into the Browser pane's own instructions, which tell an agent to write one from a
# template carrying a hardcoded port — and a worktree that names 5173 previews the MAIN TREE
# while looking like it worked (D43, amended). Measured 2026-08-30 across this clone's five
# worktrees: four correct, one absent, one holding a 5173 nobody remembered writing.
#
# `--if-needed` so it writes an absent or a stale file and REPORTS anything else. This runs
# unasked on every session start, which is the strongest possible reason not to overwrite
# something a person put there; `make launch-config` is the deliberate, forcing half.
# `--quiet` so the ordinary case — already correct — says nothing at all.
#
# THE PORT CLAIM RUNS INSIDE IT, FIRST (D261).
# A claim can move a linked checkout off its hash slot. `scripts/launch-config.py` claims
# before it derives the port, so the file never names the hash port another tree holds.
#
# BEFORE THE VENV IS BUILT, deliberately: the port is wanted whether or not the pip install
# ever succeeds, and `scripts/launch-config.py` is stdlib-only for exactly that reason.
if [ -f scripts/launch-config.py ] && [ -f server/ports.py ]; then
  python3 scripts/launch-config.py --if-needed --quiet 2>/dev/null || true
fi

# A cloud session's Python packages, in the current folder. The stamp, not the interpreter:
# `make venv` writes it last, so a download that failed or a changed requirements.txt is tried
# again on the next start.
venv_if_stale() {
  if [ ! -e .venv/.deps-stamp ] || [ requirements.txt -nt .venv/.deps-stamp ]; then
    echo "worktree-guard: installing Python packages into .venv…"
    if make venv >/dev/null 2>&1; then
      echo "worktree-guard: .venv ready."
    else
      echo "worktree-guard: \`make venv\` failed. Run it by hand to see why."
    fi
  fi
}

# A CLOUD SESSION'S CLONE, WHICH STARTS AS BARE AS A WORKTREE. Its `.git` is a directory, so the
# worktree steps below never reach it. `CLAUDE_CODE_REMOTE` is Claude Code's own mark for one. The
# owner's main checkout has no mark, so nothing here runs there.
#
# IT RUNS AND EXITS ABOVE THE SYNC BELOW. That sync can switch this clone to main while bash is
# still reading this file, and then the older scripts on main would do the setup.
#
# The git hooks are armed on every start, because the armed copy does not follow an edit and the
# copy is instant. The app install runs in the background (D257), so it starts before the venv.
if [ "${CLAUDE_CODE_REMOTE:-}" = "true" ] && [ -d .git ]; then
  make hooks >/dev/null 2>&1 \
    || echo "worktree-guard: \`make hooks\` failed, so no git hook guards a commit here. Run it by hand to see why."
  bash scripts/worktree-provision.sh --prefix "worktree-guard: " --app-only "$(pwd)"
  venv_if_stale
  exit 0
fi

# A linked worktree's `.git` is a FILE holding `gitdir: ...`; a normal clone's is a
# directory. That one fact is the whole detection, and it needs no subprocess.
# THE MAIN CHECKOUT PARKED ON A MERGED BRANCH, WHICH IS THE OTHER WAY A TREE GOES STALE.
#
# Everything above is about a worktree missing what it needs. This is the opposite tree and
# the opposite failure: the MAIN checkout is the owner's live rig — their real store, the
# ports every doc names, the server `make launch-agent` starts at login — and it drifts by
# being left on a feature branch after that branch merges. Measured 2026-08-30: it sat on
# `claude/d57-cap-is-a-quantity` for a day, 70 commits behind, serving a store through code
# that predated four merged PRs. Nothing was lost, because the branch was fully merged; what
# it cost was a rig running code nobody was reading any more.
#
# `make status` already reported it — `0 ahead of main, 70 behind it` — and nobody was
# looking. That is the argument for putting it here instead: this runs unasked, before any
# work, which is D43's own reason for printing the ports here rather than leaving them to a
# target somebody has to remember.
#
# IT SYNCS NOW, AND IT USED TO REPORT AND NEVER SWITCH (D176).
# The paragraph that stood here said a hook moving the branch would be "deciding for the
# operator, and `git switch` is theirs to type" — which is the ceiling the owner reopened in as
# many words. Offered a guard that only reported, they answered: *"why can't both parts sync,
# remember this is a one man show, it's just me working."*
#
# TWO PARTS: "on main" and "at origin/main" are genuinely separate questions, and this is one
# of the two readers that has ever printed the second. Now it answers both instead of printing
# them.
#
# THE REPORT BELOW IS KEPT AND IS NOT REDUNDANT. `scripts/primary_sync.py` refuses rather than
# discards — uncommitted tracked work, a half-finished rebase, a main that is not a
# fast-forward — and in every one of those the tree is still off main and the ahead/behind/dirty
# counts are still the thing a session needs. So the sync runs first and the report describes
# whatever it could not fix.
#
# IT IS NOT ONLY THE MERGED CASE, AND THE CODE WAS ALWAYS WIDER THAN THIS COMMENT (D158).
# What is reported is the main checkout standing on ANY branch that is not main, merged or not;
# the ahead/behind/dirty counts are printed so the reader can tell which they have. The 2026-08-30
# incident above is the merged instance of it, and the 2026-09-11 one is the other: this tree on
# `claude/env-key-rotation`, three live sessions in it, unmerged work, nothing anywhere saying so.
# D158 is why there are two readers of this one fact rather than this one — git has no
# `pre-checkout` hook, so no single moment can refuse the move. `make status` says it under
# SERVING beside the server it qualifies, and this says it to a session that arrives after the
# fact and would otherwise never ask.
#
# `.git` is a DIRECTORY here, which is exactly the test the block above uses inverted: a
# linked worktree gets a FILE. A worktree ON a feature branch is correct and is not reported.
#
# A CLOUD SESSION'S CLONE IS SKIPPED WHOLE. Its `.git` is a directory too, but it is not the rig:
# it stands on the branch the session was told to use, so neither the sync nor the report fits.
# `CLAUDE_CODE_REMOTE` is Claude Code's own mark; `scripts/primary_sync.py` `CLOUD_ENV` reads it too.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ] && [ -d .git ] && git rev-parse --verify --quiet main >/dev/null 2>&1; then
  # THE SYNC, BEFORE THE READING, so what is reported is what is left rather than what was.
  # `|| true` and `2>/dev/null` on the whole thing for this file's standing rule: a
  # SessionStart hook that can exit non-zero is a hook that stops a session from starting, and
  # `primary_sync.py` already exits 0 for a refusal for the same reason. Its own bugs are
  # silent by design, so the worst case here is the bare report this block used to be.
  if [ -f scripts/primary_sync.py ] && [ -f server/ports.py ]; then
    python3 scripts/primary_sync.py --confirm --quiet 2>/dev/null || true
  fi
  branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")
  if [ -n "$branch" ] && [ "$branch" != "main" ]; then
    counts=$(git rev-list --left-right --count main...HEAD 2>/dev/null || echo "")
    behind=$(echo "$counts" | awk '{print $1}')
    ahead=$(echo "$counts" | awk '{print $2}')
    dirty=$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')
    echo "worktree-guard: this is the MAIN checkout and it is on '$branch', not main."
    echo "                ${ahead:-?} ahead / ${behind:-?} behind, ${dirty} uncommitted."
    # THE WHY, ABOVE THE BRANCHING ARMS SO IT IS SAID IN BOTH (D158). Until this line the
    # reason appeared only in the clean arm, as "This tree is the live rig" — and the arm a
    # session actually lands in is the OTHER one, because a tree somebody is working in has
    # uncommitted files by definition. So the case that needed the warning got the warning
    # without the reason, which reads as a tidiness notice and is not one.
    echo "                The live capture server is built out of THIS directory, so it is"
    echo "                serving this branch's code over the owner's REAL store (D138)."
    # REACHING EITHER ARM MEANS THE SYNC DID NOT PUT THIS TREE ON MAIN — it runs above, and the
    # branch is read after it. So neither arm asserts what the sync SAID: it may have declined
    # and printed a reason, or it may be switched off entirely with BANCHI_SYNC=off, and a
    # sentence pointing at an explanation that is not there is worse than no sentence. Same
    # correction `scripts/serve.py:stand_down_lines` carries, for the same reason.
    if [ "$ahead" = "0" ] && [ "$dirty" = "0" ]; then
      echo "                Nothing here is unmerged and nothing is uncommitted, so"
      echo "                \`git switch main\` loses nothing. This tree is the live rig."
    else
      echo "                It holds work main does not, or edits not committed. Do not"
      echo "                switch blind — see \`make status\`."
    fi
    echo "                The self-sync runs ahead of this report and prints its own reason"
    echo "                when it declines; BANCHI_SYNC=off stops it running at all."
  fi
fi

# A WORKTREE'S SETUP IS THE SHARED COMMAND'S (claude-settings `session-setup`), from the steps in
# `.session-setup.json`. The tree is the one the session works in: the hook payload's `cwd`, else
# the tree this copy sits in. A desktop worktree session runs this copy from the main checkout, so
# this comes before the main-checkout exit below. The main checkout is never set up.
tree="$(pwd)"
if [ ! -t 0 ]; then
  cwd="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("cwd") or "")' 2>/dev/null)"
  [ -n "$cwd" ] && tree="$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null || pwd)"
fi
if [ -f "$tree/.git" ]; then
  if [ -x "$HOME/.claude/bin/session-setup" ]; then
    "$HOME/.claude/bin/session-setup" start --tree "$tree" </dev/null || true
    # A step's text stays in its log, so the harness step runs once more here. It touches nothing
    # that is there, and says which source is missing or which copy failed.
    if [ -f "$tree/scripts/harness-files.sh" ]; then
      bash "$tree/scripts/harness-files.sh" || true
    fi
  elif [ "${CLAUDE_CODE_REMOTE:-}" = "true" ]; then
    # BANDAID, until a cloud session is proven to have the shared command. It goes with the
    # cloud clone's block above, and so does scripts/worktree-provision.sh.
    here="$(pwd)"
    common="$(git -C "$tree" rev-parse --path-format=absolute --git-common-dir)"
    (cd "$tree" && bash "$here/scripts/worktree-provision.sh" --prefix "worktree-guard: " "$(dirname "$common")" \
      && venv_if_stale)
  else
    echo "worktree-guard: no ~/.claude/bin/session-setup, so this worktree is not set up."
  fi
fi

[ -f .git ] || exit 0

# WHICH PORTS THIS TREE OWNS, SAID BEFORE ANY WORK STARTS (D43).
#
# Unconditional in a worktree: a worktree is exactly the tree a session will now start
# servers in, and the numbers are the thing it cannot guess. The store defaults to the checkout the code runs from, so a worktree's
# `make server` serves that worktree's own — usually EMPTY — inventory, and before D43 they
# all fought over one port and whichever won answered everybody. That is how the main tree's
# real captures could have landed in a directory deleted with a branch.
#
# It never fails the hook. `|| true` on the whole thing and a stdlib-only import, because a
# SessionStart hook that can exit non-zero is a hook that stops a session from starting.
if [ -f .git ] && [ -f server/ports.py ]; then
  python3 - <<'PORTS' 2>/dev/null || true
import sys
sys.path.insert(0, ".")
from server import ports
print(f"worktree-guard: this tree serves capture :{ports.capture_port()} and dev :{ports.dev_port()}")
print(f"                the main checkout has :{ports.CAPTURE_BASE_PORT} / :{ports.DEV_BASE_PORT}, over a DIFFERENT store")
PORTS
fi

exit 0
