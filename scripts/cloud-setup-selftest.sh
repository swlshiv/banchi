#!/usr/bin/env bash
# `make cloud-setup-selftest` — scripts/worktree-guard.sh sets up a cloud session's clone, proved
# against a throwaway clone.
# Protects: A cloud session's clone gets its packages and git hooks; the owner's main checkout is left alone.
# Governs: D18, D257
#
# THE REAL HOOK, THE REAL MAKEFILE, STUBBED DOWNLOADS. `npm` and `python3.12` are stand-ins on a
# fixture-only PATH that write a placeholder and log the call, so no case touches the network.
# `make hooks` runs for real, inside the fixture's own `.git`. HOME is the fixture's too. A failed
# download leaves a `.venv` with an interpreter and no packages, as a real one does.
#
# `scripts/harness-files.sh`, the worktree step that copies the harness cache, is run here too: a
# missing source is said and ends with 0, and a failed copy ends with 1 and leaves no cache.
#
# NOT in the git hook (D18): it writes a temp repo.

set -uo pipefail          # NOT -e: every case must run and be scored

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# A GIT_* variable a git hook exported would point every git call here at this checkout.
for v in $(compgen -e GIT_); do unset "$v"; done
unset CLAUDE_CODE_REMOTE VENV_PYTHON

pass=0
fail=0
check() { # check <message> <command...>
  local message="$1"; shift
  if "$@"; then pass=$((pass + 1)); echo "  ok     $message"
  else fail=$((fail + 1)); echo "  FAIL   $message"; fi
}

tmp="$(cd "$(mktemp -d "${TMPDIR:-/tmp}/banchi-cloud-setup.XXXXXX")" && pwd -P)" || exit 1
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/home"

cat > "$tmp/bin/npm" <<'STUB'
#!/usr/bin/env bash
echo npm >> "$STUB_LOG"
[ "${STUB_FAILS:-}" = 1 ] && exit 1
mkdir -p "$2/node_modules" && echo stub > "$2/node_modules/left-pad.js"
STUB
cat > "$tmp/bin/python3.12" <<'STUB'
#!/usr/bin/env bash
echo venv >> "$STUB_LOG"
mkdir -p .venv/bin && printf '#!/bin/sh\n[ "${STUB_FAILS:-}" != 1 ]\n' > .venv/bin/python && chmod +x .venv/bin/python
STUB
chmod +x "$tmp/bin/npm" "$tmp/bin/python3.12"

# A primary checkout: `.git` is a directory, as it is on the Mac and in the cloud.
fresh_clone() {
  clone="$tmp/$1"
  export STUB_LOG="$tmp/$1.calls"
  : > "$STUB_LOG"
  mkdir -p "$clone/scripts" "$clone/server" "$clone/store" "$clone/app"
  cp "$ROOT/Makefile" "$ROOT/envfile.py" "$ROOT/requirements.txt" "$clone/"
  cp "$ROOT"/scripts/{worktree-guard.sh,worktree-provision.sh,launch-config.py,port-slots.py,primary_sync.py,serve.py,reap.py,reap_mark.py} "$clone/scripts/"
  cp -R "$ROOT/scripts/githooks" "$clone/scripts/githooks"
  cp "$ROOT/scripts/harness-files.sh" "$clone/scripts/"
  cp "$ROOT/server/ports.py" "$clone/server/"
  cp "$ROOT/store/files.py" "$clone/store/"
  : > "$clone/store/__init__.py"
  echo '{"name":"a","lockfileVersion":3}' > "$clone/app/package-lock.json"
  git init -q -b main "$clone"
  git -C "$clone" add -A
  git -C "$clone" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm seed
}

start_session() { # start_session <cloud|mac|not-true> — runs the hook, sets $status and $said
  local mark=()
  [ "$1" = cloud ] && mark=(CLAUDE_CODE_REMOTE=true)
  [ "$1" = not-true ] && mark=(CLAUDE_CODE_REMOTE=false)
  said="$(cd "$clone" && env HOME="$tmp/home" PATH="$tmp/bin:$PATH" ${mark[@]+"${mark[@]}"} \
    bash scripts/worktree-guard.sh </dev/null 2>&1)"
  status=$?
}

# The app install runs in the background and drops its lock last. At most 200 looks, 10 s.
npm_settled() {
  for _ in $(seq 1 200); do
    [ -d "$clone/.serve/npm-install.lock" ] || return 0
    sleep 0.05
  done
  return 1
}

calls() { grep -c "^$1\$" "$STUB_LOG"; }
called() { [ "$(calls "$1")" = "$2" ]; }
armed() {
  [ "$(git -C "$clone" config --get core.hooksPath)" = "$clone/.git/hooks-armed" ] \
    && [ -x "$clone/.git/hooks-armed/pre-commit" ] && [ -x "$clone/.git/hooks-armed/pre-push" ]
}
says() { case "$said" in *"$1"*) return 0 ;; esac; return 1; }
is() { [ "$1" = "$2" ]; }
receipt_matches() {
  python3 - "$clone/app" 2>/dev/null <<'PY'
import hashlib, pathlib, sys
app = pathlib.Path(sys.argv[1])
want = hashlib.sha256((app / "package-lock.json").read_bytes()).hexdigest()
sys.exit((app / "node_modules/.banchi-lock").read_text().strip() != want)
PY
}

echo "a cloud session's fresh clone"
fresh_clone cloud
start_session cloud
check "the app install finishes" npm_settled
check "the hook exits 0" is "$status" 0
check "Python packages are installed" test -e "$clone/.venv/.deps-stamp"
check "app packages are installed" test -f "$clone/app/node_modules/left-pad.js"
check "and the install is recorded for this lockfile" receipt_matches
check "git hooks are armed" armed

echo "the next session in that clone"
echo '# changed' >> "$clone/scripts/githooks/pre-commit"
start_session cloud
check "the app step settles" npm_settled
check "Python packages are not installed again" called venv 1
check "app packages are not installed again" called npm 1
check "an edited git hook is re-armed" cmp -s "$clone/scripts/githooks/pre-commit" "$clone/.git/hooks-armed/pre-commit"

echo "the lockfile moved"
echo '{"name":"a","lockfileVersion":3,"moved":true}' > "$clone/app/package-lock.json"
start_session cloud
check "the app step settles" npm_settled
check "app packages are installed again" called npm 2
check "and the new lockfile is recorded" receipt_matches

echo "a clone on the session's own branch, with an older main on origin"
# The shape a cloud session starts in. The sync moves a primary checkout to main, and main here
# has no cloud setup at all, so a setup that runs after the sync installs nothing.
fresh_clone branch
git -C "$clone" switch -q -c older
printf '#!/usr/bin/env bash\nexit 0\n' > "$clone/scripts/worktree-guard.sh"
cp "$clone/scripts/worktree-guard.sh" "$clone/scripts/worktree-provision.sh"
git -C "$clone" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qam older
git -C "$clone" switch -q -c claude/session main
git -C "$clone" branch -qf main older
git -C "$clone" update-ref refs/remotes/origin/main older
start_session cloud
check "the app install finishes" npm_settled
check "the clone stays on the session's branch" is "$(git -C "$clone" rev-parse --abbrev-ref HEAD)" claude/session
check "Python packages are installed" test -e "$clone/.venv/.deps-stamp"
check "app packages are installed" test -f "$clone/app/node_modules/left-pad.js"
check "git hooks are armed" armed

echo "downloads fail"
fresh_clone broken
export STUB_FAILS=1
start_session cloud
check "the app step settles" npm_settled
unset STUB_FAILS
check "the hook still exits 0" is "$status" 0
check "and says the Python install failed" says "make venv"
check "git hooks are armed anyway" armed
start_session cloud
check "the app step settles on the next start" npm_settled
check "the next start installs the Python packages" test -e "$clone/.venv/.deps-stamp"
check "and the app packages" test -f "$clone/app/node_modules/left-pad.js"
touch -t 200001010000 "$clone/.venv/.deps-stamp"   # older than requirements.txt
start_session cloud
check "a changed requirements.txt is installed" called venv 3

echo "a linked worktree in a cloud session"
mkdir -p "$clone/harness/.cache" && echo run > "$clone/harness/.cache/run"
git -C "$clone" -c core.hooksPath="$tmp/none" worktree add -q "$tmp/linked" -b linked
main_clone="$clone"; clone="$tmp/linked"
start_session cloud
check "the app step settles" npm_settled
check "it is set up as a worktree, harness cache included" test -f "$clone/harness/.cache/run"
clone="$main_clone"

# The step runs by the path of the tree's own copy, as `.session-setup.json` runs it.
harness_step() { # harness_step <tree> [a PATH entry to put first] — sets $status and $said
  said="$(env HOME="$tmp/home" PATH="${2:+$2:}$PATH" bash "$1/scripts/harness-files.sh" 2>&1)"
  status=$?
}

echo "the harness step, and a main checkout with no cache and no image mirror"
fresh_clone nosource
git -C "$clone" -c core.hooksPath="$tmp/none" worktree add -q "$tmp/nosource-tree" -b nosource-tree
harness_step "$tmp/nosource-tree"
check "the missing cache is said" says "has no harness/.cache"
check "the missing mirror is said" says "no image mirror"
check "and the step ends with 0" is "$status" 0

echo "the harness step, and a copy that fails part way"
fresh_clone badcopy
mkdir -p "$clone/harness/.cache" && echo run > "$clone/harness/.cache/run"
git -C "$clone" -c core.hooksPath="$tmp/none" worktree add -q "$tmp/badcopy-tree" -b badcopy-tree
# A `cp` that writes a part of the copy and then fails, as a full disk does.
mkdir -p "$tmp/badcp"
printf '#!/bin/sh\nmkdir -p "$3" && echo part > "$3/part"\nexit 1\n' > "$tmp/badcp/cp"
chmod +x "$tmp/badcp/cp"
for run in first second; do
  harness_step "$tmp/badcopy-tree" "$tmp/badcp"
  check "the $run run says the copy failed" says "could not copy harness/.cache"
  check "the $run run ends with 1" is "$status" 1
  check "the $run run leaves no harness/.cache" test ! -e "$tmp/badcopy-tree/harness/.cache"
done
harness_step "$tmp/badcopy-tree"
check "and with a working copy the next run makes the cache" test -f "$tmp/badcopy-tree/harness/.cache/run"

echo "the owner's main checkout"
fresh_clone mac
start_session mac
check "the hook exits 0" is "$status" 0
check "nothing is installed" is "$(cat "$STUB_LOG")" ""
check "no Python environment appears" test ! -e "$clone/.venv"
check "no app packages appear" test ! -e "$clone/app/node_modules"
check "git hooks are left as they were" is "$(git -C "$clone" config --get core.hooksPath)" ""
start_session not-true
check "a mark that is not \"true\" installs nothing either" is "$(cat "$STUB_LOG")" ""

echo
echo "cloud-setup-selftest: $pass ok, $fail FAIL"
[ "$fail" -eq 0 ]
