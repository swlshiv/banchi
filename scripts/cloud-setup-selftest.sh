#!/usr/bin/env bash
# `make cloud-setup-selftest` — scripts/worktree-guard.sh sets up a cloud session's clone, proved
# against a throwaway clone.
# Protects: A cloud session's clone gets its packages and git hooks; the owner's main checkout is left alone.
# Governs: D18, D257
#
# THE REAL HOOK, THE REAL MAKEFILE, THE REAL `.session-setup.json`, STUBBED DOWNLOADS. `npm` and
# `python3.12` are stand-ins on a fixture-only PATH that write a placeholder and log the call, so no
# case touches the network. `make hooks` runs for real, inside the fixture's own `.git`. HOME is the
# fixture's too. A failed download fails `pip install` alone, so the `.venv` has an interpreter and
# no packages, as a real one does.
#
# `scripts/harness-files.sh`, the worktree step that copies the harness cache, is run here too: a
# missing source is said and ends with 0, and a failed copy ends with 1 and leaves no cache.
#
# THE SHARED `session-setup` COMMAND IS A STUB. It logs each `start`. For a cloud clone it runs
# the `cloud-clone` steps in turn, with the shared command's `done` and `input` digest rule; its own
# background runner and lock are proved by that command's own test. For a worktree it runs the
# harness step alone. A step's text stays in a log.
#
# `scripts/venv-files.py`, the `.venv` step, runs against a tiny real `.venv` in the fixture's main
# checkout. A stub `cp` stands for the copy-on-write copy and keeps the times, as a clone does.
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
  else fail=$((fail + 1)); echo "FAIL     $message"; fi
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
mkdir -p .venv/bin && printf '#!/bin/sh\ncase "$*" in *"pip install"*) [ "${STUB_FAILS:-}" != 1 ] ;; esac\n' > .venv/bin/python && chmod +x .venv/bin/python
STUB
chmod +x "$tmp/bin/npm" "$tmp/bin/python3.12"

mkdir -p "$tmp/home/.claude/bin" "$tmp/bare-home"
cat > "$tmp/home/.claude/bin/session-setup" <<'STUB'
#!/usr/bin/env python3
import hashlib, json, os, subprocess, sys
assert sys.argv[1:3] == ["start", "--tree"]
tree = sys.argv[3]
with open(os.environ["STUB_LOG"], "a") as calls:
    calls.write("start %s\n" % tree)
with open(os.path.join(tree, ".session-setup.json")) as handle:
    steps = json.load(handle)["steps"]
cloud = os.path.isdir(os.path.join(tree, ".git")) and os.environ.get("CLAUDE_CODE_REMOTE") == "true"
steps = [s for s in steps if ("cloud-clone" in s["kinds"] if cloud else s["name"] == "harness files")]
for step in steps:
    done = os.path.join(tree, step["done"]) if "done" in step else None
    digest = None
    if "input" in step:
        with open(os.path.join(tree, step["input"]), "rb") as handle:
            digest = (hashlib.sha256(handle.read()).hexdigest() + "\n").encode("ascii")
    if done and os.path.isfile(done):
        with open(done, "rb") as handle:
            if not digest or handle.read() == digest:
                continue
    with open(tree + ".steps.log", "a") as log:
        code = subprocess.run(step["run"], cwd=tree, stdout=log, stderr=log).returncode
    if code:
        print("session-setup: %s: failed (exit %d)" % (step["name"], code))
        continue
    if digest:
        os.makedirs(os.path.dirname(done), exist_ok=True)
        with open(done, "wb") as handle:
            handle.write(digest)
    print("session-setup: %s: ran" % step["name"])
STUB
chmod +x "$tmp/home/.claude/bin/session-setup"

# A primary checkout: `.git` is a directory, as it is on the Mac and in the cloud.
fresh_clone() {
  clone="$tmp/$1"
  export STUB_LOG="$tmp/$1.calls"
  : > "$STUB_LOG"
  mkdir -p "$clone/scripts" "$clone/server" "$clone/store" "$clone/app"
  cp "$ROOT/Makefile" "$ROOT/envfile.py" "$ROOT/requirements.txt" "$clone/"
  cp "$ROOT"/scripts/{worktree-guard.sh,launch-config.py,port-slots.py,primary_sync.py,serve.py,reap.py,reap_mark.py} "$clone/scripts/"
  cp -R "$ROOT/scripts/githooks" "$clone/scripts/githooks"
  cp "$ROOT/scripts/harness-files.sh" "$ROOT/scripts/venv-files.py" "$clone/scripts/"
  cp "$ROOT/.session-setup.json" "$clone/"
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
  said="$(cd "$clone" && env HOME="${session_home:-$tmp/home}" PATH="$tmp/bin:$PATH" ${mark[@]+"${mark[@]}"} \
    bash scripts/worktree-guard.sh </dev/null 2>&1)"
  status=$?
}

calls() { grep -c "^$1\$" "$STUB_LOG"; }
called() { [ "$(calls "$1")" = "$2" ]; }
started() { [ "$(grep -c '^start ' "$STUB_LOG")" = "$1" ]; }
digest_matches() { # digest_matches <tree> — .venv holds the digest of the tree's requirements.txt
  python3 - "$1" 2>/dev/null <<'PY'
import hashlib, pathlib, sys
tree = pathlib.Path(sys.argv[1])
want = hashlib.sha256((tree / "requirements.txt").read_bytes()).hexdigest() + "\n"
sys.exit((tree / ".venv/.requirements-digest").read_text() != want)
PY
}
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
check "the hook exits 0" is "$status" 0
check "the shared command is started once for this clone" grep -qxF "start $clone" "$STUB_LOG"
check "Python packages are installed" test -e "$clone/.venv/.deps-stamp"
check "app packages are installed" test -f "$clone/app/node_modules/left-pad.js"
check "and the install is recorded for this lockfile" receipt_matches
check "git hooks are armed" armed

echo "the next session in that clone"
echo '# changed' >> "$clone/scripts/githooks/pre-commit"
start_session cloud
check "Python packages are not installed again" called venv 1
check "app packages are not installed again" called npm 1
check "an edited git hook is re-armed" cmp -s "$clone/scripts/githooks/pre-commit" "$clone/.git/hooks-armed/pre-commit"

echo "the lockfile moved"
echo '{"name":"a","lockfileVersion":3,"moved":true}' > "$clone/app/package-lock.json"
start_session cloud
check "app packages are installed again" called npm 2
check "and the new lockfile is recorded" receipt_matches

echo "a clone on the session's own branch, with an older main on origin"
# The shape a cloud session starts in. The sync moves a primary checkout to main, and main here
# has no cloud setup at all, so a setup that runs after the sync installs nothing.
fresh_clone branch
git -C "$clone" switch -q -c older
printf '#!/usr/bin/env bash\nexit 0\n' > "$clone/scripts/worktree-guard.sh"
echo '{"steps": []}' > "$clone/.session-setup.json"
git -C "$clone" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qam older
git -C "$clone" switch -q -c claude/session main
git -C "$clone" branch -qf main older
git -C "$clone" update-ref refs/remotes/origin/main older
start_session cloud
check "the clone stays on the session's branch" is "$(git -C "$clone" rev-parse --abbrev-ref HEAD)" claude/session
check "Python packages are installed" test -e "$clone/.venv/.deps-stamp"
check "app packages are installed" test -f "$clone/app/node_modules/left-pad.js"
check "git hooks are armed" armed

echo "downloads fail"
fresh_clone broken
export STUB_FAILS=1
start_session cloud
unset STUB_FAILS
check "the hook still exits 0" is "$status" 0
check "and the failed Python install reaches the session" says "venv: failed"
check "git hooks are armed anyway" armed
start_session cloud
check "the next start installs the Python packages" test -e "$clone/.venv/.deps-stamp"
check "and the app packages" test -f "$clone/app/node_modules/left-pad.js"
echo '# one more' >> "$clone/requirements.txt"
touch -t 200001010000 "$clone/requirements.txt"   # older than the stamp
start_session cloud
check "a changed requirements.txt is installed, whatever its time" called venv 3

echo "a cloud clone with no shared command"
fresh_clone nocommand
session_home="$tmp/bare-home"
start_session cloud
unset session_home
check "the hook exits 0" is "$status" 0
check "one line says the clone is not set up" is "$(printf '%s\n' "$said" | grep -c 'cloud clone is not set up')" 1
check "nothing is installed" is "$(cat "$STUB_LOG")" ""

echo "a linked worktree in a cloud session"
mkdir -p "$clone/harness/.cache" && echo run > "$clone/harness/.cache/run"
git -C "$clone" -c core.hooksPath="$tmp/none" worktree add -q "$tmp/linked" -b linked
main_clone="$clone"; clone="$tmp/linked"
start_session cloud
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

# fresh_worktree <name> — a main checkout at $main and a linked worktree of it at $tree.
fresh_worktree() {
  fresh_clone "$1"
  main="$clone"; tree="$tmp/$1-tree"
  git -C "$main" -c core.hooksPath="$tmp/none" worktree add -q "$tree" -b "$1-tree"
}
silent_on() { ! says "$1"; }

echo "a second start of a worktree session, with both harness sources in main"
fresh_worktree quiet
mkdir -p "$main/harness/.cache" "$main/harness/images" && echo run > "$main/harness/.cache/run"
clone="$tree"
start_session mac
check "the first start runs the harness step" says "session-setup: harness files"
check "and the tree has the cache" test -f "$tree/harness/.cache/run"
start_session mac
check "the second start says nothing about the harness files" silent_on harness

echo "a worktree session whose main checkout has no harness cache yet"
fresh_worktree later
mkdir -p "$main/harness/images"
clone="$tree"
start_session mac
check "the session is told the cache is missing" says "has no harness/.cache"
mkdir -p "$main/harness/.cache" && echo run > "$main/harness/.cache/run"
start_session mac
check "the next start tries the missing source again" test -f "$tree/harness/.cache/run"
# fake_venv — a tiny real .venv in $main, current for its requirements.txt: one script of its own,
# one whose interpreter is under a folder that moved, and one file only main's copy holds.
fake_venv() {
  python3 -m venv --without-pip "$main/.venv"
  printf '#!%s/.venv/bin/python\nimport sys\nprint(sys.prefix)\n' "$main" > "$main/.venv/bin/where"
  printf '#!/elsewhere/old/.venv/bin/python\nimport sys\nprint(sys.prefix)\n' > "$main/.venv/bin/stale"
  chmod +x "$main/.venv/bin/where" "$main/.venv/bin/stale"
  echo main > "$main/.venv/main-only"
  : > "$main/.venv/.deps-stamp"
  touch -t 202001010000 "$main/requirements.txt"
  touch -t 202001020000 "$main/.venv/.deps-stamp"
}
# The step runs by the path of the tree's own copy, as `.session-setup.json` runs it.
venv_step() { # venv_step [a PATH entry to put first] — sets $status and $said
  said="$(env HOME="$tmp/home" PATH="${1:+$1:}$tmp/bin:$PATH" python3 "$tree/scripts/venv-files.py" 2>&1)"
  status=$?
}
snapshot() { # snapshot <folder> — each entry's name, time, and content or link target, sorted
  python3 - "$1" <<'PY'
import hashlib, os, sys
lines = []
for top, dirs, files in os.walk(sys.argv[1]):
    for name in dirs + files:
        path = os.path.join(top, name)
        if os.path.islink(path):
            held = os.readlink(path)
        elif os.path.isdir(path):
            held = "dir"
        else:
            with open(path, "rb") as handle:
                held = hashlib.sha256(handle.read()).hexdigest()
        lines.append("%s %d %s" % (os.path.relpath(path, sys.argv[1]), os.lstat(path).st_mtime_ns, held))
print("\n".join(sorted(lines)))
PY
}
listing() { (cd "$1" && find . ! -name .requirements-digest | sort); }
names_main() { grep -rqF -e "$main/.venv" "$1/bin" "$1/pyvenv.cfg"; }
not_names_main() { [ -d "$1/bin" ] && ! names_main "$1"; }

mkdir -p "$tmp/clonecp" "$tmp/partcp"
printf '#!/bin/sh\nexec /bin/cp -pR "$3" "$4"\n' > "$tmp/clonecp/cp"
printf '#!/bin/sh\nmkdir -p "$4" && echo part > "$4/part"\nexit 1\n' > "$tmp/partcp/cp"
printf '#!/bin/sh\necho "make $*" >> "$STUB_LOG"\n' > "$tmp/partcp/make"
chmod +x "$tmp/clonecp/cp" "$tmp/partcp/cp" "$tmp/partcp/make"

echo "the venv step, and a current .venv in main"
fresh_worktree copied
fake_venv
check "main's .venv names its own folder" names_main "$main/.venv"
before="$(snapshot "$main/.venv")"
venv_step "$tmp/clonecp"
check "the step ends with 0" is "$status" 0
check "nothing is installed" is "$(cat "$STUB_LOG")" ""
check "the copy is whole" is "$(listing "$tree/.venv" 2>/dev/null)" "$(listing "$main/.venv")"
check "a script of the copy runs with the tree's own prefix" is "$("$tree/.venv/bin/where" 2>&1)" "$tree/.venv"
check "so does one whose interpreter was under a moved folder" is "$("$tree/.venv/bin/stale" 2>&1)" "$tree/.venv"
check "activate names the tree" grep -qF -e "$tree/.venv" "$tree/.venv/bin/activate"
check "no script in the copy names main's folder" not_names_main "$tree/.venv"
check "the copy's stamp is not older than requirements.txt" test ! "$tree/requirements.txt" -nt "$tree/.venv/.deps-stamp"
check "main's .venv is untouched" is "$(snapshot "$main/.venv")" "$before"
check "the copy holds this tree's digest, where main has none" digest_matches "$tree"
echo wrong > "$main/.venv/.requirements-digest"
tree="$tmp/copied-second"
git -C "$main" -c core.hooksPath="$tmp/none" worktree add -q "$tree" -b copied-second
venv_step "$tmp/clonecp"
check "and where main's digest is wrong" digest_matches "$tree"
check "with nothing installed" is "$(cat "$STUB_LOG")" ""

# falls_back <what> — the step installs, and takes nothing of main's.
falls_back() {
  venv_step "$tmp/clonecp"
  check "$1: \`make venv\` runs" called venv 1
  check "$1: nothing of main's .venv is taken" test ! -e "$tree/.venv/main-only"
}
echo "the venv step, and another requirements.txt in the tree"
fresh_worktree differs
fake_venv
echo '# one more' >> "$tree/requirements.txt"
falls_back "another requirements.txt"

echo "the venv step, and a requirements.txt in main newer than its install"
fresh_worktree outdated
fake_venv
touch -t 202001030000 "$main/requirements.txt"
falls_back "an outdated .venv in main"

echo "the venv step, and no .venv in main"
fresh_worktree novenv
falls_back "no .venv in main"
check "no .venv in main: the digest is recorded" digest_matches "$tree"

echo "the venv step, and a \`pip install\` that fails"
fresh_worktree pipfails
venv_step
echo '# one more' >> "$tree/requirements.txt"
export STUB_FAILS=1
venv_step
unset STUB_FAILS
check "the step fails" test "$status" -ne 0
check "no digest is left" test ! -e "$tree/.venv/.requirements-digest"
venv_step
check "the next run installs" called venv 3
check "and records the digest" digest_matches "$tree"

echo "the venv step, and a current .venv with no digest file"
fresh_worktree nodigest
mkdir -p "$tree/.venv" && touch -t 202001010000 "$tree/requirements.txt" && : > "$tree/.venv/.deps-stamp"
venv_step
check "nothing is installed" is "$(cat "$STUB_LOG")" ""
check "the digest file is written" digest_matches "$tree"

echo "the venv step, and a copy that fails part way"
fresh_worktree partway
fake_venv
venv_step "$tmp/partcp"
check "the failed copy is said" says "could not copy .venv"
check "no half .venv is left" test ! -e "$tree/.venv"
check "no copy set aside is left" is "$(find "$(git -C "$tree" rev-parse --absolute-git-dir)" -name 'banchi-venv.*')" ""
check "the step goes on to \`make venv\`" called "make venv" 1

echo "the owner's main checkout"
fresh_clone mac
start_session mac
check "the hook exits 0" is "$status" 0
check "the shared command is not called" started 0
check "nothing is installed" is "$(cat "$STUB_LOG")" ""
check "no Python environment appears" test ! -e "$clone/.venv"
check "no app packages appear" test ! -e "$clone/app/node_modules"
check "git hooks are left as they were" is "$(git -C "$clone" config --get core.hooksPath)" ""
start_session not-true
check "a mark that is not \"true\" installs nothing either" is "$(cat "$STUB_LOG")" ""

echo
echo "cloud-setup-selftest: $pass ok, $fail FAIL"
[ "$fail" -eq 0 ]
