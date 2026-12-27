#!/usr/bin/env bash
# `make worktree-create-selftest` — scripts/worktree-create.sh (the WorktreeCreate hook) under
# parallel creation, proved against a throwaway repo with a bare origin.
# Protects: parallel Agents each get their worktree. Four creations racing one .git/config
# must all succeed, and none may leave a config lock behind.
# Governs: D18
#
# WHY PARALLEL. The race is a write to the shared .git/config. A branch cut from a
# remote-tracking ref (origin/main) gets upstream tracking by default, and git takes
# .git/config.lock for that write with no retry. Four creations at once make the old hook fail
# with "could not lock config file". One creation never does, so one creation proves nothing.
#
# WHY A THROWAWAY REPO. The hook makes real worktrees and a real fetch. It runs in a temp
# repo whose origin is a local bare repo, so no network is touched and this checkout is not.
# Its core.hooksPath points at an EMPTY directory, so git's post-checkout provisioning (npm
# ci, the harness cache) never runs in the temp tree. Any GIT_* variable a git hook exported
# is unset first, or git would act on this checkout.
#
# THE HOOK UNDER TEST. $WORKTREE_CREATE_SCRIPT names the copy to run, so the red proof can point
# it at the old script. Default: scripts/worktree-create.sh beside this file.
#
# THE FALLBACK IS WHAT IS UNDER TEST. The hook hands a creation to the shared `session-setup`
# command where `$HOME/.claude/bin/session-setup` is there, and claude-settings tests that
# command. HOME is an empty folder here, so no arm reaches it on a machine that has it. One arm
# has its own HOME with a stub of the command, and proves the hand-off to `session-setup create`.
#
# ARMS. A deterministic arm holds .git/config.lock by hand and makes ONE tree, so a hook without
# --no-track fails every time, with no race needed. A payload with a `cwd`, sent from outside any
# clone, makes its tree in the clone `cwd` names. The lock arm holds the fallback's file lock at
# <git common dir>/banchi-worktree-add.flock: the creation must wait, then finish on release. The
# parallel arm then races ROUNDS*PARALLEL creations, which is the realistic shape. Every creation
# must print its path alone on stdout. Trees made: the parallel count, plus lk, cwd and flock,
# plus the main checkout. Knobs: ROUNDS (default 5) and PARALLEL (default 4). Raise them only if
# a red run is needed; the defaults are the stated contract.
#
# TEMP FILES follow the run-folder standard (decision test-temp-standard). A sweep case proves
# that the first request of a run removes an old sibling run folder and keeps a new one.
#
# Output is kept, never silenced: each creation writes its stdout and stderr to a file, and a
# FAIL line prints the stderr so the reason shows.

set -uo pipefail          # NOT -e: every case must run and be scored

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${WORKTREE_CREATE_SCRIPT:-$HERE/worktree-create.sh}"
ROUNDS="${ROUNDS:-5}"
PARALLEL="${PARALLEL:-4}"
[ -f "$SCRIPT" ] || { echo "no worktree-create.sh at $SCRIPT"; exit 1; }

pass=0
fail=0
say() { printf '  %-6s %s\n' "$1" "$2"; }
ok()  { pass=$((pass + 1)); say "ok" "$1"; }
bad() { fail=$((fail + 1)); printf 'FAIL   %s\n' "$1"; }

# One temp root, one run folder per run named <pid>-<hex32>. Teardown removes the run folder.
TEMP_ROOT="${TMPDIR:-/tmp}/banchi-test-temp"
mkdir -p "$TEMP_ROOT" || { echo "cannot make the temp root $TEMP_ROOT"; exit 1; }
hex32() { python3 -c 'import uuid; print(uuid.uuid4().hex)'; }
RUN_FOLDER="$TEMP_ROOT/$$-$(hex32)"
OLD_SIB="$TEMP_ROOT/1-$(hex32)"
NEW_SIB="$TEMP_ROOT/1-$(hex32)"
BG_PIDS=""  # the lock holder and the creation that waits, killed on any exit
cleanup() {
  local p
  for p in $BG_PIDS; do kill -9 "$p" 2>/dev/null; done
  export HOME="$REAL_HOME"   # an rm may not remove a folder that holds HOME
  rm -rf "$RUN_FOLDER" "$OLD_SIB" "$NEW_SIB"
}
REAL_HOME="$HOME"
trap cleanup EXIT

# Sweep fixtures: an old sibling dated 2020, so over a day old on any clock, and a new one.
mkdir "$OLD_SIB" && touch -t 202001010000 "$OLD_SIB"
mkdir "$NEW_SIB"
[ -d "$OLD_SIB" ] && [ -d "$NEW_SIB" ] || { echo "cannot make the sweep fixtures"; exit 1; }

# The first request of the run: remove sibling run folders over a day old. This run's folder is
# not made yet, and a newer sibling stays.
find "$TEMP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-*' -mmin +1440 -exec rm -rf {} + 2>/dev/null
mkdir "$RUN_FOLDER" || { echo "cannot make the run folder $RUN_FOLDER"; exit 1; }
tmp="$RUN_FOLDER"

# Sweep proof. Both fixtures were made above, so each result is about the sweep alone.
if [ -e "$OLD_SIB" ]; then bad "sweep: an old sibling run folder was not removed"; else ok "sweep: an old sibling run folder is removed"; fi
if [ -d "$NEW_SIB" ]; then ok "sweep: a new sibling run folder stays"; else bad "sweep: a new sibling run folder was removed"; fi

# A bare origin with one commit on main, and a clone that has origin/main as a remote-tracking
# ref. That ref is what makes git write upstream tracking, so the race is reachable.
git -c init.defaultBranch=main init --bare -q "$tmp/origin.git"
git -c init.defaultBranch=main init -q "$tmp/main"
MAIN="$(cd "$tmp/main" && pwd -P)"
git -C "$MAIN" config user.email selftest@example.invalid
git -C "$MAIN" config user.name selftest
echo seed > "$MAIN/seed.txt"
git -C "$MAIN" add seed.txt
git -C "$MAIN" commit -q -m seed
git -C "$MAIN" remote add origin "$tmp/origin.git"
git -C "$MAIN" push -q origin main
# No hook from this repo or the machine runs in the temp tree: an empty hooksPath wins over
# any global or core.hooksPath setting.
mkdir -p "$tmp/no-hooks"
git -C "$MAIN" config core.hooksPath "$tmp/no-hooks"

# No arm reaches the shared command or this machine's git config.
export HOME="$tmp/home"
mkdir -p "$HOME"

# One creation. Args: name, the folder to run from (default: the temp main), the payload's `cwd`
# (default: none). Output lands in $RUN_OUT, one file set per name, and nothing is discarded.
cat > "$tmp/run_one.sh" <<'RUN'
#!/usr/bin/env bash
name="$1"
payload="{\"name\": \"$name\"}"
[ -n "${3:-}" ] && payload="{\"name\": \"$name\", \"cwd\": \"$3\"}"
printf '%s' "$payload" \
  | (cd "${2:-$RUN_MAIN}" && bash "$RUN_SCRIPT") > "$RUN_OUT/$name.out" 2> "$RUN_OUT/$name.err"
echo $? > "$RUN_OUT/$name.rc"
RUN
chmod +x "$tmp/run_one.sh"

RUN_OUT="$tmp/out"
mkdir -p "$RUN_OUT"
export RUN_MAIN="$MAIN" RUN_SCRIPT="$SCRIPT" RUN_OUT

# DETERMINISTIC ARM. The config lock is held by hand, so the upstream write that the old hook
# makes fails every time. The new hook writes no upstream, so it passes with the lock held.
# One creation, no race needed. The lock is removed straight after.
: > "$MAIN/.git/config.lock"
bash "$tmp/run_one.sh" lk
rm -f "$MAIN/.git/config.lock"

# THE PAYLOAD'S `cwd` NAMES THE CLONE. Run from a folder that is in no clone.
mkdir -p "$tmp/elsewhere"
bash "$tmp/run_one.sh" cwd "$tmp/elsewhere" "$MAIN"

# THE HAND-OFF. Where the shared command is there, the hook hands it the creation whole: the
# arguments, the payload on stdin, the stdout and the exit code. The stub exits 7, which the
# fallback never does.
mkdir -p "$tmp/shared-home/.claude/bin"
cat > "$tmp/shared-home/.claude/bin/session-setup" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$RUN_OUT/handoff.args"
cat > "$RUN_OUT/handoff.stdin"
echo /the/shared/command/path
exit 7
STUB
chmod +x "$tmp/shared-home/.claude/bin/session-setup"
HOME="$tmp/shared-home" bash "$tmp/run_one.sh" handoff
got() { cat "$RUN_OUT/handoff.$1" 2>/dev/null || echo none; }
if [ "$(got args)" = "create --tree $MAIN" ] && [ "$(got stdin)" = '{"name": "handoff"}' ] \
   && [ "$(got out)" = /the/shared/command/path ] && [ "$(got rc)" = 7 ] \
   && [ ! -e "$MAIN/.claude/worktrees/handoff" ]; then
  ok "hand-off: session-setup create gets the creation, and its stdout and exit code are the hook's"
else
  bad "hand-off: args=$(got args) stdin=$(got stdin) stdout=$(got out) rc=$(got rc)"
fi

# THE FALLBACK'S OWN LOCK. A holder takes the flock, and a creation starts. A python startup file,
# loaded by that creation alone, tries the creation's own lock call without waiting, and marks only a
# refusal. So the mark says the lock asked for is one the holder shuts out, and the wait is never
# read from a fixed time. A creation that asks for no such lock makes no mark and finishes while the
# lock is held. Each poll is bounded at 300 checks 0.1 s apart.
FLOCK="$(git -C "$MAIN" rev-parse --path-format=absolute --git-common-dir)/banchi-worktree-add.flock"
mkdir -p "$tmp/seam"
cat > "$tmp/seam/sitecustomize.py" <<'SEAM'
import fcntl, os
_real = fcntl.flock
def _marked(fd, op):
    try:
        return _real(fd, op | fcntl.LOCK_NB)
    except BlockingIOError:
        open(os.environ["SELFTEST_ASKED"], "w").close()
        return _real(fd, op)
fcntl.flock = _marked
SEAM
python3 - "$FLOCK" "$tmp/held" "$tmp/release" <<'HOLD' &
import fcntl, os, sys, time
with open(sys.argv[1], "a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    open(sys.argv[2], "w").close()
    for _ in range(1200):
        if os.path.exists(sys.argv[3]):
            break
        time.sleep(0.1)
HOLD
holder=$!
BG_PIDS="$holder"
for _ in $(seq 1 300); do [ -e "$tmp/held" ] && break; sleep 0.1; done
if [ -e "$tmp/held" ]; then ok "file lock: the test holds the lock before the creation starts"; else bad "file lock: the test could not take the lock"; fi

SELFTEST_ASKED="$tmp/asked" PYTHONPATH="$tmp/seam" bash "$tmp/run_one.sh" flock &
waiter=$!
BG_PIDS="$holder $waiter"
for _ in $(seq 1 300); do
  [ -e "$tmp/asked" ] && break
  [ -s "$RUN_OUT/flock.rc" ] && break
  sleep 0.1
done
if [ -e "$tmp/asked" ] && [ ! -s "$RUN_OUT/flock.rc" ] && [ ! -d "$MAIN/.claude/worktrees/flock" ]; then
  ok "file lock: the creation waits while the lock is held"
else
  bad "file lock: the creation did not wait for the held lock (asked=$([ -e "$tmp/asked" ] && echo yes || echo no) rc=$(cat "$RUN_OUT/flock.rc" 2>/dev/null || echo none))"
fi

: > "$tmp/release"
for _ in $(seq 1 300); do [ -s "$RUN_OUT/flock.rc" ] && break; sleep 0.1; done
if [ -s "$RUN_OUT/flock.rc" ]; then
  wait "$waiter" "$holder"
  BG_PIDS=""
  ok "file lock: the creation finishes after the release"
else
  bad "file lock: the creation did not finish within 30 s of the release"
fi

pnames=()
total=$((ROUNDS * PARALLEL))
for k in $(seq 1 "$total"); do pnames+=("w$k"); done

# Rounds run one after another. Within a round, PARALLEL creations run at once.
for r in $(seq 1 "$ROUNDS"); do
  start=$(( (r - 1) * PARALLEL ))
  round_names=("${pnames[@]:start:PARALLEL}")
  printf '%s\n' "${round_names[@]}" | xargs -P"$PARALLEL" -n1 bash "$tmp/run_one.sh"
done

# Per-name assertions: exit 0, the path alone on stdout, the tree on disk, the branch.
names=("lk" "cwd" "flock" "${pnames[@]}")
made=${#names[@]}
for name in "${names[@]}"; do
  path="$MAIN/.claude/worktrees/$name"
  rc="$(cat "$RUN_OUT/$name.rc" 2>/dev/null)"
  out="$(cat "$RUN_OUT/$name.out" 2>/dev/null)"
  if [ "$rc" = "0" ] && [ "$out" = "$path" ] && [ -d "$path" ] \
     && git -C "$MAIN" rev-parse --verify --quiet "refs/heads/worktree-$name" >/dev/null; then
    ok "$name: exit 0, the path alone on stdout, tree and branch made"
  else
    bad "$name: rc=${rc:-none} stdout=${out:-none} tree=$([ -d "$path" ] && echo yes || echo no)"
    tail -n 3 "$RUN_OUT/$name.err" | sed 's/^/         stderr: /'
  fi
done

# Totals: one main checkout plus one tree per creation, one branch per creation, no lock left.
trees="$(git -C "$MAIN" worktree list --porcelain | grep -c '^worktree ')"
branches="$(git -C "$MAIN" for-each-ref --format='%(refname)' 'refs/heads/worktree-*' | wc -l | tr -d ' ')"
if [ "$trees" = "$((made + 1))" ]; then ok "$((made + 1)) trees in total"; else bad "trees: want $((made + 1)), got $trees"; fi
if [ "$branches" = "$made" ]; then ok "$made worktree branches in total"; else bad "branches: want $made, got $branches"; fi
if [ -e "$MAIN/.git/config.lock" ]; then bad "a .git/config.lock was left behind"; else ok "no .git/config.lock left behind"; fi

# The race named in the hook's header: a config-lock message in any creation's stderr.
lock_hits="$(grep -l 'could not lock config\|unable to write upstream' "$RUN_OUT"/*.err 2>/dev/null | wc -l | tr -d ' ')"
echo "  info   creations whose stderr shows a config-lock error: $lock_hits"

echo "worktree-create-selftest: $pass passed, $fail failed (rounds=$ROUNDS parallel=$PARALLEL)"
[ "$fail" -eq 0 ]
