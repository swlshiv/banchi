#!/usr/bin/env bash
# The `harness files` step of .session-setup.json: a worktree's copy of the T1 replay cache and
# its link to the image mirror, both taken from the main checkout.
#
# It runs at every session start, so it never touches a path that is already there: a session
# may have banked a fresher run. The shared command runs it until it leaves
# `.serve/harness-files.done`; the run by scripts/worktree-guard.sh is what tries a missing source
# again at the next start. A missing source is a NOTE and not a failure. A copy or a link
# that fails exits 1, and leaves no partial copy for the next run to take as whole. It writes
# nothing in the main checkout.
#
# The shared command keeps this text in the step's log, so scripts/worktree-guard.sh and
# `make worktree-setup` run this file once more, for the session and the terminal to read it.

set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
here="$(pwd -P)"
common="$(git rev-parse --path-format=absolute --git-common-dir)" || exit 1
main="$(cd "$(dirname "$common")" && pwd -P)" || exit 1
[ "$main" != "$here" ] || exit 0
failed=0

# Without the cache T1 has nothing to replay, and refuses rather than spend money.
if [ ! -d harness/.cache ]; then
  if [ -d "$main/harness/.cache" ]; then
    # Copied aside in the git dir and then renamed, so the cache is whole or absent.
    part="$(git rev-parse --absolute-git-dir)/banchi-harness-cache.$$"
    { cp -R "$main/harness/.cache" "$part" && mkdir -p harness && mv "$part" harness/.cache; } \
      || { echo "harness-files: could not copy harness/.cache from $main"; failed=1; }
    rm -rf "$part"
  else
    echo "harness-files: NOTE: $main has no harness/.cache, so T1 refuses until a run is banked there"
  fi
fi

# The mirror is immutable and additive, so it is linked rather than copied. Where it is comes from
# the main checkout's own harness (D47): the env var, then its `.env`, then the in-repo default.
if [ ! -e harness/images ]; then
  mirror="$(cd "$main" && python3 -c 'import sys; sys.path.insert(0, "."); from harness.eval import fixtures; print(fixtures.IMAGES_DIR)' 2>/dev/null)"
  [ -n "$mirror" ] || mirror="$main/harness/images"
  if [ ! -d "$mirror" ]; then
    echo "harness-files: NOTE: no image mirror at $mirror, so T1 downloads the images again"
  else
    mkdir -p harness && ln -s "$mirror" harness/images \
      || { echo "harness-files: could not link harness/images to $mirror"; failed=1; }
  fi
fi
# The step's done file: each source above is in the tree, or was said to be missing.
if [ "$failed" = 0 ]; then
  mkdir -p .serve && : > .serve/harness-files.done || failed=1
fi
exit "$failed"
