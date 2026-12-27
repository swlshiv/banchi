#!/usr/bin/env bash
# `make guard-shell-selftest` — scripts/guard-shell.py, proved by committing its three mistakes.
# Protects: The shell guard refuses each of its mistakes, proved by committing each mistake in a throwaway repository.
# Governs: D18
#
# WHY IT IS NOT A TABLE OF ASSERTIONS. Every clause in that guard claims a command does
# something a session did not intend, and this repo's standard for that kind of claim is
# reproduction: `reap-selftest.sh` reproduces both 2026-09-10 kill incidents with real
# processes and a real socket, `revert-selftest.sh` rebuilds PR #218 and #221, and
# `silent-write-selftest.sh` reproduces the refused commit whose refusal went to /dev/null. So
# all three incidents are PERFORMED here first, in a throwaway repository, and only then
# is the guard asked about them:
#
#   2. a worktree is made, and its root is a different directory from the main checkout's
#   5. `pgrep -f <tag>` matches the shell whose own command line carries that tag
#   9. a narrated wait, run with a real narrator, a real pipe and a real `tail`
#
# The pgrep reproduction is the one that earns its place: rank 19's rule was written correctly
# and in full, and then broken four days later by a session that had read it, because the
# mechanism — a pattern matching the searcher — is not what anybody expects. Here it is a
# measurement.
#
# THE FALSE POSITIVES ARE THE HALF THAT DECIDES WHETHER THIS GUARD SURVIVES. A guard that
# fires on honest work is switched off inside a day, and then it is gone silently. So every
# shape this repo actually types is pinned as PASSING — including the `git`
# lines swept out of its own selftests, Makefile and workflows — and the git cases are RUN in
# the fixture first, because a case that is secretly a typo sails past the guard for the wrong
# reason (`a-guard-must-see-its-subject`, applied to a shell string).
#
# WHY IT IS NOT IN THE GIT HOOK. D18: it writes a temp repository and makes real commits in
# it. It IS in `make check` and `make ci-check`, which is reap-selftest's standing exactly.
#
# WHAT IT CANNOT PROVE. That Claude Code actually invokes the hook, or that exit 2
# blocks a tool call — both are the harness's behaviour and not this repo's.
# `.claude/settings.json` arms it.

set -uo pipefail          # NOT -e: every case must run and be scored

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GUARD="$HERE/guard-shell.py"
PARSER="$HERE/shell_parse.py"
pass=0
fail=0

[ -f "$GUARD" ]  || { echo "no guard-shell.py beside this script"; exit 1; }
[ -f "$PARSER" ] || { echo "no shell_parse.py beside this script — the guard shares it"; exit 1; }

tmp="$(mktemp -d "${TMPDIR:-/tmp}/banchi-guardshell.XXXXXX")" || { echo "cannot make a temp dir"; exit 1; }
cleanup() { rm -rf "$tmp"; return 0; }
trap cleanup EXIT

say()  { printf '  %-6s %s\n' "$1" "$2"; }
ok()   { pass=$((pass + 1)); say "ok" "$1"; }
bad()  { fail=$((fail + 1)); printf 'FAIL   %s\n' "$1"; }

# The hook, asked about one command exactly as Claude Code asks it: the payload on stdin, the
# verdict as an exit code, the reason on stderr. `cwd` travels in the payload because that is
# where the harness puts it, and because it lets every case be posed against the fixture
# without this script ever leaving it.
HOOK_WITHOUT_OWNER_CLAUSE='import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("guard_shell", sys.argv[1] if len(sys.argv) > 1 else "'"$GUARD"'")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
sys.exit(mod.hook(json.loads(sys.stdin.read()), owner_only=False))'

judge() {   # judge <cwd> <command> -> exit code, output in $out
  out="$(printf '%s' "$2" \
        | CWD="$1" python3 -c 'import json,os,sys; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"command":sys.stdin.read()}}))' \
        | python3 -c "$HOOK_WITHOUT_OWNER_CLAUSE" 2>&1)"
  return $?
}

judge_bg() {   # judge_bg <cwd> <command> — the same, with run_in_background set
  out="$(printf '%s' "$2" \
        | CWD="$1" python3 -c 'import json,os,sys; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"command":sys.stdin.read(),"run_in_background":True}}))' \
        | python3 -c "$HOOK_WITHOUT_OWNER_CLAUSE" 2>&1)"
  return $?
}

judge_write() {   # judge_write <cwd> <file_path>
  out="$(CWD="$1" TARGET="$2" python3 -c 'import json,os; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"file_path":os.environ["TARGET"]}}))' \
        | python3 -c "$HOOK_WITHOUT_OWNER_CLAUSE" 2>&1)"
  return $?
}

refuses() {   # refuses <label> <cwd> <command>
  judge "$2" "$3"
  if [ $? -eq 2 ]; then ok "$1"; else bad "$1 — the guard allowed it"; fi
}

allows() {    # allows <label> <cwd> <command>
  judge "$2" "$3"
  local status=$?
  if [ $status -eq 0 ]; then
    ok "$1"
  else
    bad "$1 — the guard refused a command it must never refuse (exit $status)"
    printf '%s\n' "$out" | sed 's/^/           /' | head -6
  fi
}

# A FALSE-POSITIVE CASE IS RUN BEFORE IT IS SCORED. A misspelled git command is refused by git
# rather than by this guard and would score as "allowed" for a reason that has nothing to do
# with the predicate. Exit status is NOT the test — `git checkout <clean path>` exits 0 and
# `git restore --staged` on an unstaged file exits 0 too — so what is checked is that git did
# not reject the command line itself.
#
# THE PATTERN LIST IS WIDER THAN "GIT DID NOT UNDERSTAND YOU", because the narrow version let
# the CI failure above through: `git switch -q main` in a fixture whose branch is `master` says
# `fatal: invalid reference: main`, which matched none of the original four patterns — so a
# case asking about a branch that did not exist scored as a PASS for a reason unrelated to the
# predicate. A case that cannot be posed must say so, not quietly count.
real_command() {   # real_command <cwd> <command>
  local said
  said="$( (cd "$1" && eval "$2" ) 2>&1 )"
  case "$said" in
    *"is not a git command"*|*"unknown option"*|*"usage: git"*|*"error: unknown"*|\
    *"unknown switch"*|*"invalid reference"*|*"did not match any file"*|\
    *"pathspec"*"did not match"*|*"not a valid object name"*|*"unknown revision"*)
      bad "the case \`$2\` is not a real command here: $said"
      return 1 ;;
  esac
  return 0
}

# ------------------------------------------------------------------------------- the fixture
#
# A MAIN CHECKOUT AND A LINKED WORKTREE, because clause 2's whole subject is the difference
# between them: `checkout_root` answers with the worktree from inside it and with the main
# tree from inside that, and a fixture with only one of them could not tell a working guard
# from one that always says yes.
#
# THE FIXTURE NAMES ITS OWN DEFAULT BRANCH, and that is not tidiness — it is a CI failure this
# file already had. `git init` takes the branch name from `init.defaultBranch`, which is
# `master` on a fresh GitHub runner and `main` on the author's machine, so two cases here
# (`git checkout main`, `git switch -q main`) asked about a branch that did not exist and this
# selftest was red on Linux while green on macOS. `symbolic-ref` rather than `git init -b`,
# because `-b` needs git 2.28 and this has to work wherever the runner's git is.
git init -q "$tmp/main" 2>/dev/null
(
  cd "$tmp/main" || exit 1
  git symbolic-ref HEAD refs/heads/main
  git config user.email "selftest@example.invalid"
  git config user.name "guard-shell selftest"
  git config commit.gpgsign false
  git config core.hooksPath /dev/null
  printf 'one\ntwo\nthree\n' > work.py
  printf 'clean\n' > clean.txt
  mkdir -p harness/images
  printf 'x\n' > harness/images/a.jpg
  git add work.py clean.txt harness
  git commit -q -m "the committed state"
  git worktree add -q -b feature "$tmp/main/.wt" >/dev/null 2>&1
) || { echo "cannot build the fixture"; exit 1; }

WT="$tmp/main/.wt"
[ -d "$WT" ] || { echo "the fixture worktree was not created"; exit 1; }

# AND THE BRANCH IS ASSERTED, not assumed. Several cases below ask about a branch by NAME, and
# a fixture whose branch is `master` makes those cases resolve to nothing — which this guard
# correctly reports as "no opinion" and which the arms then read as a failure. That is how this
# file was red on a Linux runner and green here, and it is `verify-where-the-gate-runs` in one
# line: a green check proves its own platform.
fixture_branch="$(cd "$tmp/main" && git rev-parse --abbrev-ref HEAD)"
if [ "$fixture_branch" = "main" ]; then
  ok "the fixture's branch is \`main\`, whatever the runner's init.defaultBranch says"
else
  bad "the fixture is on \`$fixture_branch\` — every case naming a branch below is unposable"
fi

echo "guard-shell-selftest — fixture at $tmp"
echo ""
echo "  2. a write outside this checkout, with a real worktree to be outside of"

# The reproduction is that the two roots genuinely differ, which is what makes the clause
# mechanical rather than a matter of judgement.
main_root="$(cd "$tmp/main" && git rev-parse --show-toplevel)"
wt_root="$(cd "$WT" && git rev-parse --show-toplevel)"
if [ -n "$main_root" ] && [ -n "$wt_root" ] && [ "$main_root" != "$wt_root" ]; then
  ok "the worktree's root is a different directory from the main checkout's"
else
  bad "the fixture's two roots did not differ: '$main_root' vs '$wt_root'"
fi

judge_write "$WT" "$tmp/main/work.py"
if [ $? -eq 2 ]; then ok "a Write into the main checkout, from the worktree, is refused"
else bad "a Write into the main checkout was allowed"; fi
case "$out" in *"$tmp/main/work.py"*) ok "the refusal names the resolved target" ;;
  *) bad "the refusal does not name the target" ;; esac
case "$out" in *"$wt_root"*) ok "the refusal names the resolved root" ;;
  *) bad "the refusal does not name this checkout" ;; esac
case "$out" in
  *"BANCHI_TREE=off"*) bad "the refusal names the TREE switch to an agent" ;;
  *"owner-only: ask the owner to run this command"*) ok "the refusal is owner-only and names no switch" ;;
  *) bad "the refusal carries no owner-only line" ;; esac

judge_write "$WT" "$WT/work.py"
if [ $? -eq 0 ]; then ok "the same relative path INSIDE the worktree passes"
else bad "a write inside this checkout was refused"; printf '%s\n' "$out" | head -4; fi

judge_write "$WT" "$WT/app/src/new/deep/file.tsx"
if [ $? -eq 0 ]; then ok "a path that does not exist yet, inside the tree, passes"
else bad "a new path inside this checkout was refused"; fi

judge_write "$WT" "$HOME/.claude/projects/x/memory/note.md"
if [ $? -eq 0 ]; then ok "a memory file under the user's own ~/.claude passes"
else bad "a write into ~/.claude was refused"; printf '%s\n' "$out" | head -4; fi

# THE SIDE-SESSION NOTES FOLDER HOLDS A SPACE (`Application Support`), so each way a shell
# spells that space is a case of its own: quoted twice over and backslash-escaped. The folder is
# judged, never written, so the real one is untouched. The refusals beside it are what keep the
# allowance one folder wide: a sibling, a prefix sibling and a compound that ends in the other
# checkout. A plain Write or redirect into the other checkout is pinned above and below.
notes="$HOME/Library/Application Support/Claude-Work/side-session-notes"
notes_esc="$(printf '%s' "$notes" | sed 's/ /\\ /g')"
other="$HOME/Library/Application Support/Claude-Work/other"
other_esc="$(printf '%s' "$other" | sed 's/ /\\ /g')"

judge_write "$WT" "$notes/n.md"
if [ $? -eq 0 ]; then ok "a Write into the side-session notes folder passes"
else bad "a Write into the notes folder was refused"; printf '%s\n' "$out" | head -4; fi
allows "a double-quoted redirect into the notes folder"   "$WT" "echo x > \"$notes/n.md\""
allows "a single-quoted redirect into the notes folder"   "$WT" "echo x > '$notes/n.md'"
allows "a backslash-escaped redirect into the notes folder" "$WT" "echo x > $notes_esc/n.md"
allows "\`tee\` with a quoted path into the notes folder" "$WT" "echo x | tee \"$notes/n.md\""

judge_write "$WT" "$other/n.md"
if [ $? -eq 2 ]; then ok "a Write into a sibling of the notes folder is refused"
else bad "a Write into a sibling of the notes folder was allowed"; fi
refuses "a quoted redirect into a sibling of the notes folder"      "$WT" "echo x > \"$other/n.md\""
refuses "an escaped redirect into a sibling of the notes folder"    "$WT" "echo x > $other_esc/n.md"
refuses "a redirect into a folder named like the notes folder plus a suffix" "$WT" "echo x > \"$notes-evil/n.md\""
refuses "a redirect into the notes folder, then one into the other checkout" "$WT" \
  "echo x > \"$notes/n.md\" && echo y > $tmp/main/work.py"

# THE DEFAULT APP PROFILE KEEPS ITS NOTES BESIDE IT, under `Claude`, not `Claude-Work`. The rest of that folder is
# the app's own config. `~/.banchi` holds port claims, suite locks and the backup's baseline, which only scripts write.
app="$HOME/Library/Application Support/Claude"
judge_write "$WT" "$app/side-session-notes/n.md"
if [ $? -eq 0 ]; then ok "a Write into the default profile's side-session notes folder passes"
else bad "a Write into the default profile's notes folder was refused"; printf '%s\n' "$out" | head -4; fi
judge_write "$WT" "$app/other/n.md"
if [ $? -eq 2 ]; then ok "a Write into a sibling of the default profile's notes folder is refused"
else bad "a Write into a sibling of the default profile's notes folder was allowed"; fi
judge_write "$WT" "$HOME/.banchi/port-slots.json"
if [ $? -eq 2 ]; then ok "a Write over the port claims in ~/.banchi is refused"
else bad "a Write over the port claims in ~/.banchi was allowed"; fi

mkdir -p "$tmp/scratch"
judge_write "$WT" "$tmp/scratch/out.json"
if [ $? -eq 0 ]; then ok "a scratch file in a temp directory that is no checkout passes"
else bad "a scratch write was refused"; printf '%s\n' "$out" | head -4; fi

# A SESSION STANDING IN THE MAIN CHECKOUT IS UNTOUCHED BY CONSTRUCTION, and that is asserted
# rather than argued: the same target, judged from the tree that owns it, passes.
judge_write "$tmp/main" "$tmp/main/work.py"
if [ $? -eq 0 ]; then ok "from the main checkout, its own file passes"
else bad "the main checkout was refused its own file"; fi

judge_write "/" "$tmp/main/work.py"
if [ $? -eq 0 ]; then ok "no resolvable root is a PASS (fail open)"
else bad "an unresolvable root refused a write"; fi
case "$out" in *"could not resolve a checkout root"*) ok "and it SAYS it could not resolve one" ;;
  *) bad "an unresolvable root passed silently: $out" ;; esac

refuses "a shell redirect into the other checkout" "$WT" "cat > $tmp/main/work.py"
refuses "an append into the other checkout"        "$WT" "echo x >> $tmp/main/work.py"
refuses "\`tee\` into the other checkout"           "$WT" "echo x | tee $tmp/main/work.py"
allows  "a redirect inside this checkout"          "$WT" "echo x > notes.txt"
allows  "a redirect to /dev/null"                  "$WT" "make harness > /dev/null 2>&1"
allows  "a redirect into a temp directory"         "$WT" "echo x > $tmp/scratch/out.log"
allows  "a redirect through an unexpanded variable" "$WT" "echo x > \$tmp/out.log"

# ------------------------------------------- 2b. the quoted script that was read as a write
#
# 2026-09-19: a multi-line `node -e '…'` was refused by this clause. The middle line of the
# script, `const hits=s.filter(i=>/[·•]/.test(String(i.text)));`, is quoted as far as the
# shell is concerned, but the tokenizer fed shlex one LINE at a time, so that line read as a
# command with a `>` in it and `/[·•]/.test` became a redirection target. A regular expression
# literal is not a path. The parent's `split_segments` carries quote state across the newline
# and is what the reader now uses; these arms pin the shape, and the arms after them pin that
# the real writes the clause exists for are still refused — so the next edit cannot trade one
# for the other.
allows "the 2026-09-19 false positive: a multi-line \`node -e\` with a regex literal in it" "$WT" "node -e '
const s = require(\"./out.json\");
const hits=s.filter(i=>/[·•]/.test(String(i.text)));
console.log(hits.length);
' out.json"
allows "the same script on one line"  "$WT" "node -e 'const hits=s.filter(i=>/[·•]/.test(String(i.text)));' out.json"
allows "a multi-line \`python3 -c\` with a \`>\` in it" "$WT" "python3 -c \"
import sys
print(1 > 0, file=sys.stderr)
\""
allows "a quoted string that NAMES the other checkout" "$WT" "echo 'cd $tmp/main && echo x > notes.md' > note.txt"
allows "a \`#\` comment holding an apostrophe, then a write inside this tree" "$WT" "# the driver's shape
echo x > notes.txt"

# THE INCIDENT'S OWN SPELLING WAS A `cd`, AND EVERY WRITE AFTER IT WAS RELATIVE. Until
# 2026-09-19 a relative target resolved against the SESSION's cwd, so `cd <main> && echo x >
# notes.md` — the 2026-09-06 shape, minus nothing — passed. The stages are now walked in
# order and a `cd` moves the directory the targets after it resolve against; and the `cd`
# itself is refused as an act, because the Bash tool's cwd persists between calls and
# `npm run build` writes with no `>` for a redirect reader to see.
refuses "the 2026-09-06 shape: \`cd <main> && echo x > notes.md\`" "$WT" "cd $tmp/main && echo x > notes.md"
refuses "\`cd <main>; … | tee notes.md\`"                          "$WT" "cd $tmp/main; echo x | tee notes.md"
refuses "\`cd <main> && npm run build\` — a write with no \`>\`"     "$WT" "cd $tmp/main && npm run build"
refuses "a bare \`cd <main>\` — the tool's cwd persists"           "$WT" "cd $tmp/main"
judge "$WT" "cd $tmp/main && npm run build"
case "$out" in *"stand in another checkout"*) ok "the \`cd\` refusal says what the act is" ;;
  *) bad "the cd refusal does not name the act" ;; esac
case "$out" in
  *"BANCHI_TREE=off"*) bad "the refusal names the TREE switch to an agent" ;;
  *"owner-only: ask the owner to run this command"*) ok "the refusal is owner-only and names no switch" ;;
  *) bad "the refusal carries no owner-only line" ;; esac
allows  "\`cd\` into a temp directory that is no checkout"          "$WT" "cd $tmp/scratch && echo x > out.log"
allows  "\`cd\` inside this checkout, then a relative write"         "$WT" "cd app && echo x > f"
allows  "\`cd -\`, which this parse cannot place — no opinion"       "$WT" "cd - && echo x > f"
allows  "\`cd\` through an unexpanded variable — no opinion"         "$WT" "cd \$OTHER && echo x > f"
allows  "\`git -C <main> log\` — the read-only form the refusal recommends" "$WT" "git -C $tmp/main log -1"
allows  "a heredoc body that quotes the \`cd\` shape"               "$WT" "git commit -F - <<'MSG'
cd $tmp/main && echo x > notes.md
MSG"

# WRAPPERS, KEYWORDS AND INTERPRETER HEREDOCS SHARED THE BLIND SPOT. `strip_prefixes` stopped
# at a wrapper's own flag, so `env -i tee <path>` resolved to `-i` and no clause saw the tee;
# `if` was not a prefix at all; and a heredoc fed to `bash` had its body stripped as prose.
# All three were measured ALLOWED on 2026-09-19 before the parent's `resolve_command` and
# `strip_heredoc_bodies` were lifted in.
refuses "\`env -i tee <main>/…\` — a wrapper's flag no longer hides the tee"  "$WT" "env -i tee $tmp/main/work.py"
refuses "\`xargs tee <main>/…\`"                                            "$WT" "xargs tee $tmp/main/work.py"
refuses "\`if tee <main>/…; then\` — a keyword is not a command"             "$WT" "if tee $tmp/main/work.py; then :; fi"
refuses "a \`bash <<EOF\` heredoc whose body writes into the other checkout" "$WT" "bash <<'EOF'
echo x > $tmp/main/work.py
EOF"

echo ""
echo "  5. a polling loop, and why the pattern one cannot work"

# ------------------------------ 5a. the pattern is not the process, measured on this machine
#
# WHAT IS REPRODUCED HERE IS THE MECHANISM, NOT THE SENTENCE. `pgrep -f` matches a full
# COMMAND LINE, so it reports every process that merely NAMES the thing being waited for — an
# editor with the file open, a `grep` for it, the harness's own wrapper for the Bash call, or
# the waiter itself. A condition built on that can be true while the work it is waiting for is
# long finished, which is what "the loop never fired" means.
#
# AND THE SELF-MATCH IS PLATFORM-DEPENDENT, WHICH IS THE POINT RATHER THAN AN EXCUSE. Measured
# here: BSD/macOS `pgrep` excludes itself AND ALL ITS ANCESTORS unless `-a` is given
# (`pgrep -af <tag>` reports the calling shell, `pgrep -f <tag>` reports nothing), so WHICH
# process satisfies the condition depends on the process tree the harness happens to build.
# A predicate whose answer depends on that is not a predicate a session can reason about, and
# this arm asserts the part that holds everywhere: a stranger carrying the pattern is a match.
tag="guardshell-selftest-$$-nosuchprocess"
python3 -c 'import time,sys; time.sleep(4)' "$tag" &
decoy=$!
sleep 0.4
total="$(pgrep -f "$tag" 2>/dev/null | wc -l | tr -d ' ')"
kill "$decoy" 2>/dev/null
wait "$decoy" 2>/dev/null
if [ "${total:-0}" -ge 1 ]; then
  ok "\`pgrep -f <tag>\` reported $total process(es) for a tag no program is named after"
else
  bad "pgrep -f did not match a live command line carrying the pattern — the class cannot be posed here"
fi

# WHICH PROCESS A WAITER MATCHES IS PLATFORM-DEPENDENT, AND THAT IS MEASURED HERE RATHER THAN
# ASSUMED — in either direction. This arm asserted BSD's answer (`-af` sees the asking shell,
# a bare `-f` does not) and went RED on the Linux runner, where procps excludes only pgrep
# itself and both spellings report 1. The repo has already paid for this family once:
# `pgrep -fc` is not a count on BSD.
#
# So what is asserted is the part that must hold for this clause to have a subject at all —
# `pgrep -f` matches against a COMMAND LINE, so a tag carried only by the asking shell is
# findable — and the exclusion rule is REPORTED as the number it is. An arm that asserted
# either platform's answer would be asserting the thing the refusal deliberately declines to
# claim.
own="guardshell-ancestor-$$-nosuchprocess"
with_a="$(bash -c "true; pgrep -af $own 2>/dev/null | wc -l" | tr -d ' ')"
without_a="$(bash -c "true; pgrep -f $own 2>/dev/null | wc -l" | tr -d ' ')"
if [ "${with_a:-0}" -ge 1 ]; then
  ok "a tag carried ONLY by the asking shell is findable by command line (-af: $with_a, -f: $without_a)"
else
  bad "pgrep -af found nothing for a tag on its own caller's command line — this clause has no subject on this platform"
fi
if [ "${without_a:-0}" -eq "${with_a:-0}" ]; then
  say "note" "this pgrep matches its own ancestors (GNU/procps): -af $with_a, -f $without_a"
else
  say "note" "this pgrep EXCLUDES its own ancestors unless -a (BSD/macOS): -af $with_a, -f $without_a"
fi

refuses "the 2026-09-12 waiter"  "$tmp/main" "until ! pgrep -f 'scratchpad/drive.sh'; do sleep 5; done"
refuses "the \`while pgrep\` spelling" "$tmp/main" "while pgrep -f drive.sh >/dev/null; do sleep 10; done"
refuses "a \`ps -ef\` pattern poll"   "$tmp/main" "while ps -ef | grep -q drive.sh; do sleep 5; done"
refuses "an \`lsof\` poll"            "$tmp/main" "until lsof -ti tcp:5173; do sleep 2; done"

judge "$tmp/main" "until ! pgrep -f drive.sh; do sleep 5; done"
case "$out" in *"command line NAMES it"*) ok "the refusal explains that the pattern is not the process" ;;
  *) bad "the refusal does not explain why the loop never fires" ;; esac
# AND IT DOES NOT ASSERT THE PLATFORM'S ANSWER. The arm above this file's own reproduction
# measured BSD `pgrep` excluding its ancestors, so a refusal claiming the waiter matches
# ITSELF would be wrong here — and a refusal a session can disprove in one command is one it
# learns to argue with. The refusal names the dependency instead.
case "$out" in *"platform-dependent"*) ok "and names the platform dependency rather than asserting past it" ;;
  *) bad "the refusal asserts a self-match this platform does not produce" ;; esac
case "$out" in
  *"BANCHI_WAIT=off"*) bad "the refusal names the WAIT switch to an agent" ;;
  *"owner-only: ask the owner to run this command"*) ok "the refusal is owner-only and names no switch" ;;
  *) bad "the refusal carries no owner-only line" ;; esac
case "$out" in *"sanctioned form"*) ok "the refusal names what to do instead" ;;
  *) bad "the refusal does not name the alternative" ;; esac

# ------------------------------------------------------- 5b. the runaway, backgrounded
cat > "$tmp/autodrive.sh" <<'DRIVER'
#!/usr/bin/env bash
# The 2026-09-12 merge driver's shape: a poll with nothing to end it.
while true; do
  gh pr list --json number
  sleep 120
done
DRIVER
chmod +x "$tmp/autodrive.sh"

judge_bg "$tmp/main" "bash $tmp/autodrive.sh"
if [ $? -eq 2 ]; then ok "a backgrounded script whose loop has no bound is refused"
else bad "the runaway driver was allowed"; fi
case "$out" in *"119 rounds"*) ok "the refusal carries the measured runaway" ;;
  *) bad "the refusal does not name the incident" ;; esac
case "$out" in *"autodrive.sh"*) ok "the refusal names the script it READ, not just the command" ;;
  *) bad "the refusal does not name the script file" ;; esac

judge_bg "$tmp/main" "cd $tmp && bash $tmp/autodrive.sh"
if [ $? -eq 2 ]; then ok "…and behind a \`cd\`, which is how a session usually spells it"
else bad "the driver was allowed when it was not the first stage"; fi

refuses "a backgrounded inline poll, \`&\` in the command" \
  "$tmp/main" "while true; do gh pr list; sleep 120; done &"
judge_bg "$tmp/main" "while :; do gh pr checks; sleep 60; done"
if [ $? -eq 2 ]; then ok "a backgrounded inline poll, run_in_background in the payload"
else bad "a backgrounded inline poll was allowed"; fi

# A BOUNDED LOOP IN A BACKGROUNDED SCRIPT IS THE SANCTIONED SHAPE, and this repo has exactly
# one such loop in its own shell: `reap-selftest.sh`'s `-lt 50` wait for a port file.
cat > "$tmp/bounded.sh" <<'BOUNDED'
#!/usr/bin/env bash
tries=0
while [ ! -s "$1" ] && [ "$tries" -lt 50 ]; do sleep 0.2; tries=$((tries + 1)); done
BOUNDED
chmod +x "$tmp/bounded.sh"
judge_bg "$tmp/main" "bash $tmp/bounded.sh /tmp/x"
if [ $? -eq 0 ]; then ok "a backgrounded script whose loop counts to 50 passes"
else bad "the bounded loop was refused"; printf '%s\n' "$out" | head -6; fi

echo ""
echo "  what clause 5 must NEVER refuse"

allows "a bounded retry over a word list" "$tmp/main" "for i in 1 2 3; do curl -sf http://x && break; sleep 2; done"
allows "the sanctioned wait, on a pid"    "$tmp/main" "while ps -p \$PID >/dev/null; do sleep 5; done"
allows "a \`kill -0\` wait, also a pid"    "$tmp/main" "until kill -0 \$PID 2>/dev/null; do sleep 1; done"
allows "a bounded readiness probe"        "$tmp/main" "until curl -m 2 -sf http://localhost:8000/; do sleep 1; done"
allows "a counter"                        "$tmp/main" "n=0; while [ \$n -lt 10 ]; do sleep 1; n=\$((n+1)); done"
allows "a deadline"                       "$tmp/main" "end=\$((\$(date +%s)+60)); while [ \$(date +%s) -lt \$end ]; do sleep 5; done"
allows "a loop with a break"              "$tmp/main" "while true; do check && break; sleep 5; done"
allows "a FOREGROUND poll, which the session is watching" "$tmp/main" "while true; do gh pr list; sleep 120; done"
allows "a loop with no sleep"             "$tmp/main" "while read -r name url want; do echo \$name; done < scripts/views.txt"
allows "a sleep with no loop"             "$tmp/main" "sleep 2; make status"
allows "a blocking wait, which is not a poll" "$tmp/main" "gh pr checks 300 --watch"
allows "the documented way to wait for the suite" "$tmp/main" "make design-check ARGS=--wait"
judge_bg "$tmp/main" "make design-check ARGS=--wait"
if [ $? -eq 0 ]; then ok "…and backgrounded, which is what CLAUDE.md tells a session to do"
else bad "backgrounding design-check was refused"; printf '%s\n' "$out" | head -6; fi
judge_bg "$tmp/main" "make check"
if [ $? -eq 0 ]; then ok "a backgrounded \`make check\` passes"
else bad "a backgrounded make check was refused"; fi

echo ""
echo "  6. a push to a branch of the wrong name: no clause refuses it"

# ------------------------------------------------- 6a. the fixture: a mismatched upstream
#
# A REAL BARE ORIGIN, and a branch tracking a DIFFERENTLY named upstream, armed the way a
# background agent arms one: `git push -u origin <local>:<remote>` sets exactly that pair, under
# a different name on each side. The allow below is posed against it. A file this section writes
# is its own (`pr-work.txt`), never `work.py`.
git init -q --bare "$tmp/origin.git" 2>/dev/null
(
  cd "$tmp/main" || exit 1
  git remote add origin "$tmp/origin.git" 2>/dev/null
  git push -q origin main 2>/dev/null
  git checkout -q -b pr-h-readings-table-local
  echo "the squashed PR work" > pr-work.txt
  git add pr-work.txt
  git commit -q -m "squashed PR work"
  git push -q -u origin pr-h-readings-table-local:claude/pr-h-readings-table 2>/dev/null
) || true

if [ "$(cd "$tmp/main" && git rev-parse --abbrev-ref HEAD)" = "pr-h-readings-table-local" ] &&
   [ "$(cd "$tmp/main" && git config --get branch.pr-h-readings-table-local.merge)" = \
     "refs/heads/claude/pr-h-readings-table" ]; then
  ok "the fixture is armed: a local branch tracking a DIFFERENTLY named upstream"
else
  bad "the push fixture did not arm — the mismatch cannot be posed"
fi

echo ""
echo "  the mismatch the retired clause refused: no clause refuses it now"

allows "the mismatch: \`git push origin HEAD\` on a branch tracking a differently named upstream" \
  "$tmp/main" "git push origin HEAD"

(cd "$tmp/main" && git checkout -q main 2>/dev/null)

echo ""
echo "  9. a narrated wait with nobody watching it"

# ------------------------------------------- 9a. the incident, performed in the fixture
# A REAL NARRATOR, A REAL PIPE, A REAL `tail`. `make merge` prints a heartbeat line a minute
# while it waits four to five minutes for the claim commit's checks; this is the same shape in
# miniature — five lines over a second — and it measures BOTH halves of what the pipe does:
# nothing has reached the sink while the command is still running, and most of it is gone by
# the time it has. No loop and no poll: one bounded sleep and a `wait` on a job this script
# started, which is the sanctioned shape clause 5 itself recommends.
cat > "$tmp/narrator.py" <<'NAR'
import sys, time
for i in range(1, 6):
    print("%dm - waiting on check runs (%d of 5)" % (i, i))
    time.sleep(0.2)
NAR

: > "$tmp/piped.txt"
( python3 "$tmp/narrator.py" | tail -2 > "$tmp/piped.txt" ) &
narrator_job=$!
sleep 0.6
mid="$(wc -c < "$tmp/piped.txt" | tr -d ' ')"
wait "$narrator_job" 2>/dev/null
kept="$(wc -l < "$tmp/piped.txt" | tr -d ' ')"
plain="$(python3 "$tmp/narrator.py" | wc -l | tr -d ' ')"

if [ "$mid" = "0" ]; then
  ok "MID-RUN THE PIPE HAD DELIVERED NOTHING — 0 bytes at the sink while the narrator was still going, which is why correct waiting reads as a hang"
else
  bad "the buffering half did not reproduce: $mid bytes had already arrived mid-run"
fi
if [ "$plain" = "5" ] && [ "$kept" = "2" ]; then
  ok "and \`tail -2\` kept 2 of the 5 heartbeat lines the same command prints in full when nothing follows it"
else
  bad "the truncation half did not reproduce: $plain lines plain, $kept through the pipe"
fi

echo ""
echo "  the guard refuses it"

refuses "the 2026-09-20 command" "$tmp/main" "make merge ARGS=\"437 --confirm\" 2>&1 | tail -18"
refuses "\`| head\`, the same loss from the other end" "$tmp/main" "make merge ARGS=\"437 --confirm\" | head -20"
refuses "stdout to /dev/null" "$tmp/main" "make merge ARGS=\"437 --confirm\" >/dev/null"
refuses "into a file nothing in the command reads back" "$tmp/main" "make merge ARGS=\"437 --confirm\" > merge.log"
refuses "\`tail\` with no count" "$tmp/main" "make merge ARGS=\"437 --confirm\" 2>&1 | tail"
# The tilde is the command's own text, handed to the guard unexpanded on purpose.
# shellcheck disable=SC2088
refuses "the script run directly, which is the same act" "$tmp/main" "~/.claude/bin/merge 437 --confirm | tail -5"
refuses "buried mid-script behind a \`&&\`" "$tmp/main" "git fetch origin && make merge ARGS=\"437 --confirm\" | tail -30"
refuses "an env prefix does not launder it" "$tmp/main" "BANCHI_MAIN=off make merge ARGS=\"437 --confirm\" | tail -5"

judge "$tmp/main" "make merge ARGS=\"437 --confirm\" 2>&1 | tail -18"
case "$out" in
  *"BANCHI_NARRATE=off"*) bad "the refusal names the NARRATE switch to an agent" ;;
  *"owner-only: ask the owner to run this command"*) ok "the refusal is owner-only and names no switch" ;;
  *) bad "the refusal carries no owner-only line" ;; esac
case "$out" in *"four to"*) ok "the refusal says the wait is CORRECT and how long it takes, so nobody 'fixes' the waiting" ;;
  *) bad "the refusal does not defend the wait itself" ;; esac
case "$out" in *"no pipe"*) ok "and it names the remedy: run it with nothing after it" ;;
  *) bad "the refusal does not say what to do instead" ;; esac
# THE HOUSE RULE: a refusal's printed remedy never names the forbidden target. A remedy that
# spelled out the piped form would be handing back the command it just refused.
case "$out" in *"| tail"*) bad "the refusal's own text spells out the forbidden pipe" ;;
  *) ok "and the remedy never spells the forbidden form back at the reader" ;; esac

# THE ROSTER IS RECONCILED RATHER THAN TRUSTED. This clause names commands instead of
# resolving them, so the one thing that can be checked mechanically IS checked: every command
# it names still carries a heartbeat in the file that runs it. An entry that stops narrating
# stops being this clause's business, and this is where that is noticed.
python3 - "$GUARD" "$HERE" <<'ROSTER'
import importlib.util, pathlib, sys
spec = importlib.util.spec_from_file_location("guard_shell", sys.argv[1])
guard = importlib.util.module_from_spec(spec); spec.loader.exec_module(guard)
makefile = (pathlib.Path(sys.argv[2]).parent / "Makefile").read_text(encoding="utf-8")
bad = 0
for name, goal, path, _ in guard.NARRATORS:
    recipe = makefile.split("\n%s:\n" % goal, 1)[-1].split("\n\n", 1)[0]
    if path not in recipe:
        print("the %s recipe no longer runs %s, which the narrate clause names for %s" % (goal, path, name)); bad = 1
sys.exit(bad)
ROSTER
if [ $? -eq 0 ]; then ok "every command the narrate clause names is still what its Makefile recipe runs"
else bad "the narrate roster names a command that no longer narrates"; fi

echo ""
echo "  what clause 9 must NEVER refuse"
# THIS IS THE HALF THAT DECIDES WHETHER THE CLAUSE SURVIVES. A guard that fires on `git log |
# tail` is a guard nobody keeps. Every line here is one this repo types.

for case in \
  'make merge ARGS="437 --confirm"' \
  'make merge ARGS=437' \
  'make merge ARGS=437 | tail -20' \
  'make revert-selftest | tail -5' \
  'make check 2>&1 | tail -40' \
  'make harness | tail -20' \
  'make docs-audit >/dev/null' \
  'git log --oneline -20 | head -5' \
  'make typecheck | tail -3' \
  'make design-check ARGS=--wait | tail -5' \
  'gh pr view 437 --json mergeable | head -1' \
; do
  allows "never this clause's business: \`$case\`" "$tmp/main" "$case"
done
allows "\`| tee\` keeps every byte, so it is not refused" "$tmp/main" "make merge ARGS=\"437 --confirm\" 2>&1 | tee $tmp/merge.log"
allows "a file the same command reads back is not a discard" "$tmp/main" "make merge ARGS=\"437 --confirm\" > $tmp/m.log 2>&1; cat $tmp/m.log"

echo ""
echo "  the repo's own lines, swept and pinned"

# EVERY `git`, `gh` AND `ln` LINE THIS REPO'S OWN TOOLING TYPES. The sweep that produced this
# list is in the pull request; the point of pinning them here is that the list cannot rot
# silently — a clause that starts refusing one of these fails this file rather than a session.
for case in \
  'git worktree list --porcelain' \
  'git fetch origin main:main' \
  'git rev-parse --show-toplevel' \
  'git merge-tree HEAD HEAD' \
  'git status --porcelain' \
  'git switch -q main' \
  'git checkout -q -b unmerged-local' \
  'git checkout -q main' \
  'git diff --numstat' \
  'git add -A' \
  'git commit -m "work"' \
  'git push -u origin HEAD' \
  'gh pr create --fill' \
  'gh pr merge 300 --squash' \
  'gh pr checks 300' \
  'gh api repos/o/r/branches/main/protection' \
; do
  allows "swept: \`$case\`" "$tmp/main" "$case"
done
echo ""
echo "  the owner-only clause: an agent's tool call may not set a guard switch"

# THE OLDER CASES CALL `hook(payload, owner_only=False)`, so they judge the other clauses.
# These go through the real `--hook`, armed, as a session's own tool call would.
judge_agent() {   # judge_agent <cwd> <command> -> exit code, output in $out
  out="$(printf '%s' "$2" \
        | CWD="$1" python3 -c 'import json,os,sys; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"command":sys.stdin.read()}}))' \
        | python3 "$GUARD" --hook 2>&1)"
  return $?
}
judge_agent "$tmp/main" "BANCHI_TREE=off echo hi"
if [ $? -eq 2 ]; then ok "an agent command with BANCHI_TREE=off is refused"; else bad "BANCHI_TREE=off was allowed"; fi
case "$out" in
  *BANCHI_TREE*) bad "the owner-only refusal names the switch" ;;
  *"owner-only: ask the owner to run this command"*) ok "and says owner-only without naming it" ;;
  *) bad "the owner-only refusal is missing" ;; esac
judge_agent "$tmp/main" "export BANCHI_MAIN=off; echo hi"
if [ $? -eq 2 ]; then ok "export form is refused"; else bad "export BANCHI_MAIN=off was allowed"; fi
judge_agent "$tmp/main" "env BANCHI_DOCS=off echo hi"
if [ $? -eq 2 ]; then ok "env form is refused"; else bad "env BANCHI_DOCS=off was allowed"; fi
for lever in SUITE_LOCK SERVE_MAIN SYNC; do
  judge_agent "$tmp/main" "BANCHI_$lever=off echo hi"
  if [ $? -eq 0 ]; then ok "recovery lever BANCHI_$lever=off is allowed"; else bad "BANCHI_$lever=off was refused"; fi
done
judge_agent "$tmp/main" "BANCHI_KILL=off echo hi"
if [ $? -eq 2 ]; then ok "BANCHI_KILL=off is refused as owner-only, like any non-lever switch"; else bad "BANCHI_KILL=off was allowed"; fi
agent_refuses() {   # agent_refuses <label> <command>
  judge_agent "$tmp/main" "$2"
  if [ $? -eq 2 ]; then ok "refused: $1"; else bad "ALLOWED: $1"; fi
}
agent_allows() {    # agent_allows <label> <command>
  judge_agent "$tmp/main" "$2"
  if [ $? -eq 0 ]; then ok "allowed: $1"; else bad "REFUSED: $1"; fi
}
# EVERY FORM BELOW REACHES A GUARD'S PROCESS ENVIRONMENT, which is what pre-push and
# reference-transaction read, so each one is a real setting and not a mention.
agent_refuses "eval string"                 "eval 'BANCHI_MAIN=off git status'"
agent_refuses "eval export"                 "eval export BANCHI_MAIN=off"
agent_refuses "declare -x"                  "declare -x BANCHI_MAIN=off"
agent_refuses "sudo prefix"                 "sudo BANCHI_MAIN=off ls"
agent_refuses "sudo -u value"               "sudo -u root BANCHI_MAIN=off ls"
agent_refuses "command env"                 "command env BANCHI_MAIN=off ls"
agent_refuses "nohup prefix"                "nohup BANCHI_MAIN=off ls"
agent_refuses "time prefix"                 "time BANCHI_MAIN=off ls"
agent_refuses "brace group"                 "{ BANCHI_MAIN=off ls; }"
agent_refuses "if then"                     "if true; then BANCHI_MAIN=off ls; fi"
agent_refuses "while loop"                  "while BANCHI_MAIN=off false; do ls; done"
agent_refuses "backticks"                   'echo `BANCHI_MAIN=off ls`'
agent_refuses "command substitution"        'echo $(BANCHI_MAIN=off ls)'
agent_refuses "export of a variable name"   'V=BANCHI_MAIN; export $V=off'
agent_refuses "ANSI-C quoted name"          "export \$'BANCHI_MAIN'=off"
agent_refuses "ANSI-C quoted value"         "BANCHI_MAIN=\$'off' ls"
agent_refuses "env -u before the setting"   "env -u HOME BANCHI_MAIN=off ls"
agent_refuses "env -S string"               "env -S 'BANCHI_MAIN=off ls'"
agent_refuses "xargs env"                   "echo x | xargs env BANCHI_MAIN=off ls"
agent_refuses "heredoc piped to sh"         "cat <<E | sh
BANCHI_MAIN=off ls
E"
agent_refuses "make command-line variable"  "make status BANCHI_MAIN=off"
agent_allows  "a heredoc piped to a non-shell" "cat <<E | wc -l
BANCHI_MAIN=off
E"
agent_allows  "a quoted mention in git commit" "git status -m 'BANCHI_TREE=off'"
agent_allows  "an eval of a mention"        "eval 'echo BANCHI_TREE=off'"
agent_allows  "make without a switch"       "make status ARGS=x"
judge_agent "$tmp/main" "echo BANCHI_TREE=off"
if [ $? -eq 0 ]; then ok "a mere mention is allowed"; else bad "a mention was refused"; fi
judge_agent "$tmp/main" "BANCHI_GUARD_SCOPE=all echo hi"
if [ $? -eq 0 ]; then ok "a run-everything scope switch is allowed"; else bad "BANCHI_GUARD_SCOPE=all was refused"; fi

echo ""
echo "  the server over the live store: stopping or starting it is the owner's call, so the hook asks"

# AN ASK IS NOT A REFUSAL: the hook exits 0 and prints the harness's permission reply on stdout,
# so stdout is read apart from stderr, and a quiet verdict is one with no decision in it.
# Nothing here is run: the fixture has no server, and each command is only judged.
decision() {   # decision <cwd> <command> -> exit code; $said is `<decision>\t<reason>`, empty when none
  local reply status
  reply="$(printf '%s' "$2" \
        | CWD="$1" python3 -c 'import json,os,sys; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"command":sys.stdin.read()}}))' \
        | python3 "$GUARD" --hook 2>/dev/null)"
  status=$?
  said="$(printf '%s' "$reply" | python3 -c 'import json,sys
text = sys.stdin.read().strip()
if text:
    out = json.loads(text)["hookSpecificOutput"]
    if out["hookEventName"] == "PreToolUse":
        print(out["permissionDecision"] + "\t" + " ".join(out["permissionDecisionReason"].split()))' 2>/dev/null)"
  return $status
}
asks() {   # asks <label> <cwd> <command> [word the reason must hold]...
  local label="$1" word
  decision "$2" "$3"
  local status=$?
  shift 3
  case "$status:$said" in
    "0:ask	"*) ;;
    *) bad "$label: the guard did not ask (exit $status, reply [$said])"; return ;;
  esac
  for word in server store "$@"; do
    case "$(printf '%s' "${said#ask	}" | tr '[:upper:]' '[:lower:]')" in
      *"$word"*) ;;
      *) bad "$label: the reason does not say \`$word\`: ${said#ask	}"; return ;;
    esac
  done
  ok "asks: $label"
}
quiet() {   # quiet <label> <cwd> <command>
  decision "$2" "$3"
  local status=$?
  if [ $status -eq 0 ] && [ -z "$said" ]; then ok "no ask: $1"
  else bad "$1: the guard must let this pass (exit $status, reply [$said])"; fi
}

asks  "make down"                      "$tmp/main" "make down" stop
asks  "make up"                        "$tmp/main" "make up"
asks  "make up ARGS=--restart"         "$tmp/main" "make up ARGS=--restart"
asks  "make restart-now releases only what is already waiting" "$tmp/main" "make restart-now" \
      "releases a waiting restart or app build" "when nothing is waiting, it changes nothing"
asks  "make restart-now from a worktree, which reaches the primary supervisor" "$WT" "make restart-now"
asks  "behind compile-queue run --"    "$tmp/main" "compile-queue run -- make down" stop
asks  "behind verdict"                 "$tmp/main" "verdict make up"
asks  "behind env VAR=x"               "$tmp/main" "env FOO=bar make restart-now"
asks  "in a chain"                     "$tmp/main" "git status --porcelain && make down" stop
asks  "-C into the primary checkout, from a worktree" "$WT" "make -C $tmp/main down" stop

quiet "make down in a worktree, which has its own store"      "$WT" "make down"
quiet "make up ARGS=--restart in a worktree"                  "$WT" "make up ARGS=--restart"
quiet "-C into a worktree, from the primary checkout"         "$tmp/main" "make -C $WT down"
quiet "make with no target"            "$tmp/main" "make"
quiet "make help"                      "$tmp/main" "make help"
quiet "make help ARGS=down"            "$tmp/main" "make help ARGS=down"
quiet "make update"                    "$tmp/main" "make update"
quiet "another target behind a wrapper" "$tmp/main" "compile-queue run -- make docs-audit"
quiet "the words in a string"          "$tmp/main" "echo 'make down' and \"make restart-now\""
quiet "the words in a comment"         "$tmp/main" "git status --porcelain # then make down"
quiet "the words in a commit message"  "$tmp/main" "git commit -m 'make up and make down ask first'"
quiet "a commit message with the words on their own line" "$tmp/main" "git commit -m 'the guard asks
make down
make up ARGS=--restart'"
quiet "a lone quote in text beside the words" "$tmp/main" "echo \"don't make down\""
quiet "the words in a heredoc fed to a non-shell" "$tmp/main" "cat <<E | wc -l
make down
E"

# THE ASK FOLLOWS THE SHELL'S FOLDER: the directory verbs move it, a subshell hands it back, and a
# folder the hook cannot read asks, because it may be the one with the live store.
unset NOWHERE_UNSET
# A worktree's `cd` into the primary checkout is refused by the tree clause, so that move starts outside both.
asks  "cd into the primary checkout, from outside any checkout" "$tmp" "cd $tmp/main && make down"
asks  "pushd into the primary checkout, from a worktree" "$WT" "pushd $tmp/main && make down"
asks  "a -c script that cds into the primary checkout"   "$tmp" "bash -c 'cd $tmp/main && make down'"
asks  "a cd in a subshell ends with it"                  "$tmp/main" "(cd $WT && ls) && make down"
asks  "a cd sent to the background moves nothing"        "$tmp/main" "cd $WT & make down"
asks  "popd goes back to the primary checkout"           "$tmp/main" "pushd $WT && popd && make down"
asks  "cd to a command substitution"                     "$tmp/main" 'cd "$(git rev-parse --show-toplevel)" && make down' folder
asks  "cd to a variable the hook cannot read"            "$WT" 'cd "$NOWHERE_UNSET/x" && make down' folder
asks  "-C with a variable the hook cannot read"          "$WT" 'make -C "$NOWHERE_UNSET" down' folder
asks  "-C with an unquoted command substitution"         "$tmp/main" 'make -C $(pwd) down' folder
quiet "cd into a worktree, from the primary checkout"    "$tmp/main" "cd $WT && make down"
quiet "pushd into a worktree, from the primary checkout" "$tmp/main" "pushd $WT && make down"
quiet "cd and make together in one subshell"             "$tmp/main" "(cd $WT && make down)"

echo ""
echo "  the escape hatches: inline lifts, a mention does not"

allows "wait, inline"     "$tmp/main" "BANCHI_WAIT=off until ! pgrep -f x; do sleep 5; done"
allows "tree, inline"     "$WT" "BANCHI_TREE=off cat > $tmp/main/work.py"

# A HATCH IS HONOURED ONLY AS A REAL ASSIGNMENT: a mention never lifts, so every lift is logged.
# These run from the main checkout, whose hatch log is `.git/banchi-hatches.log`. A linked
# worktree writes its own log, so a count taken from one would read the wrong file.
refuses "a hatch in a trailing comment does not lift" \
  "$tmp/main" "until ! pgrep -f x; do sleep 5; done # BANCHI_WAIT=off"
refuses "a hatch echoed before the command does not lift" \
  "$tmp/main" "echo BANCHI_WAIT=off; until ! pgrep -f x; do sleep 5; done"
b="$(cat "$tmp/main/.git/banchi-hatches.log" | wc -l | tr -d ' ')"
judge "$tmp/main" "BANCHI_WAIT=off until ! pgrep -f x; do sleep 5; done"
a="$(cat "$tmp/main/.git/banchi-hatches.log" | wc -l | tr -d ' ')"
if [ "$a" = "$((b + 1))" ]; then ok "a real wait hatch lifts AND logs exactly one line"
else bad "the wait hatch wrote $((a - b)) log line(s)"; fi
# A `-c` SCRIPT IS READ LIKE A BARE COMMAND: the shared reading unwraps it once. These run through
# the tree clause, which judges a `-c` body; the wait clause judges a bare loop only.
refuses "bash -c reads the write inside" \
  "$WT" "bash -c \"echo x > $tmp/main/work.py\""
refuses "sh -c reads the write inside" \
  "$WT" "sh -c \"echo x > $tmp/main/work.py\""
allows "bash -c with a write inside this checkout is fine" \
  "$WT" "bash -c 'echo x > notes.txt'"
refuses "a hatch merely echoed inside -c does not lift" \
  "$WT" "bash -c 'echo BANCHI_TREE=off; echo x > $tmp/main/work.py'"
allows "a hatch inside -c lifts" \
  "$WT" "bash -c 'BANCHI_TREE=off echo x > $tmp/main/work.py'"
b="$(cat "$tmp/main/.git/banchi-hatches.log" | wc -l | tr -d ' ')"
judge "$tmp/main" "bash -c 'BANCHI_WAIT=off until ! pgrep -f x; do sleep 5; done'"
a="$(cat "$tmp/main/.git/banchi-hatches.log" | wc -l | tr -d ' ')"
if [ "$a" = "$((b + 1))" ] && [ -z "$out" ]; then ok "a hatch inside -c is logged exactly once"
else bad "the -c hatch wrote $((a - b)) log line(s), out=[$out]"; fi

hatchlog="$tmp/main/.git/banchi-hatches.log"
before="$(cat "$hatchlog" 2>/dev/null | wc -l | tr -d ' ')"
judge "$tmp/main" "git status --porcelain"
judge "$tmp/main" "echo BANCHI_WAIT=offish BANCHI_x=on"
for mention in \
  "grep -n 'BANCHI_TREE=off' README.md" \
  "echo BANCHI_TREE=off" \
  "git commit -m 'doc: BANCHI_WAIT=off is the hatch'" \
  "cat <<EOF
BANCHI_NARRATE=off
EOF" \
  "# BANCHI_TREE=off" \
  "printf 'BANCHI_WAIT=off'" \
; do
  judge "$tmp/main" "$mention"
done
after_plain="$(cat "$hatchlog" 2>/dev/null | wc -l | tr -d ' ')"
if [ "$before" = "$after_plain" ]; then ok "a plain command and six MENTIONS of a hatch write no hatch-log line"
else bad "a plain command or a mention wrote $((after_plain - before)) hatch-log line(s)"; fi
for real in "BANCHI_TREE=off git status" "BANCHI_WAIT=off echo hi"; do
  b="$(cat "$hatchlog" | wc -l | tr -d ' ')"
  judge "$tmp/main" "$real"
  a="$(cat "$hatchlog" | wc -l | tr -d ' ')"
  if [ "$a" = "$((b + 1))" ]; then ok "a real setting writes one line: $real"
  else bad "a real setting wrote $((a - b)) line(s): $real"; fi
done
after_plain="$(cat "$hatchlog" | wc -l | tr -d ' ')"
judge "$tmp/main" "export BANCHI_NARRATE=off; git status --porcelain"
after_hatch="$(cat "$hatchlog" 2>/dev/null | wc -l | tr -d ' ')"
if [ "$after_hatch" = "$((after_plain + 1))" ]; then ok "a hatch command writes exactly one hatch-log line"
else bad "a hatch command wrote $((after_hatch - after_plain)) hatch-log lines"; fi
case "$(tail -1 "$hatchlog" 2>/dev/null)" in
  *"	BANCHI_NARRATE	"*"	"*"export BANCHI_NARRATE=off"*) ok "the line names the hatch, checkout, branch and command" ;;
  *) bad "the hatch-log line is malformed: $(tail -1 "$hatchlog" 2>/dev/null)" ;; esac
allows "narrate, inline" "$tmp/main" "BANCHI_NARRATE=off make merge ARGS=\"437 --confirm\" | tail -5"

hatch_env() {   # hatch_env <name> <cwd> <command>
  out="$(printf '%s' "$3" \
        | CWD="$2" python3 -c 'import json,os,sys; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"command":sys.stdin.read()}}))' \
        | env "$1=off" python3 "$GUARD" --hook 2>&1)"
  if [ $? -eq 0 ]; then ok "$1=off in the environment"; else bad "$1=off in the environment did not disarm it"; fi
}
hatch_env BANCHI_WAIT     "$tmp/main" "until ! pgrep -f x; do sleep 5; done"
hatch_env BANCHI_TREE     "$WT" "cat > $tmp/main/work.py"
hatch_env BANCHI_NARRATE  "$tmp/main" "make merge ARGS=\"437 --confirm\" | tail -5"
(cd "$tmp/main" && git checkout -q main 2>/dev/null)

out="$(CWD="$WT" TARGET="$tmp/main/work.py" python3 -c 'import json,os; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"file_path":os.environ["TARGET"]}}))' \
      | env BANCHI_TREE=off python3 "$GUARD" --hook 2>&1)"
if [ $? -eq 0 ]; then ok "BANCHI_TREE=off in the environment"; else bad "BANCHI_TREE=off in the environment did not disarm it"; fi

# EVERY CLAUSE HAS A HATCH AND EVERY HATCH IS PRINTED. The table is read rather than retyped,
# so a clause added without one fails here instead of shipping unescapable. The NAMES are
# asserted, not counted: a count of three would pass a table that dropped `wait` and kept `push`.
names="$(python3 "$GUARD" --clauses | awk '{print $1}' | paste -sd' ' -)"
if [ "$names" = "tree wait narrate" ]; then ok "three clauses, read from the guard's own table: tree, wait, narrate"
else bad "the clause table names [$names]; this file scores tree, wait and narrate"; fi
if python3 "$GUARD" --clauses | grep -qv "BANCHI_.*=off"; then
  bad "a clause in the table names no escape hatch"
else
  ok "no clause in the table is missing its hatch"
fi

echo ""
echo "  a broken guard fails OPEN (reap.py's asymmetry, honoured)"

fails_open() {   # fails_open <label> <stdin>
  printf '%s' "$2" | python3 "$GUARD" --hook >/dev/null 2>&1
  if [ $? -eq 0 ]; then ok "$1"; else bad "$1 — it did not fail open"; fi
}

fails_open "an empty payload"            '{}'
fails_open "a payload that is not JSON"  'not json at all'
fails_open "a null tool_input"           '{"tool_input":null}'
fails_open "a tool_input that is a list" '{"tool_input":[1,2,3]}'
fails_open "a null command"              '{"tool_input":{"command":null}}'
fails_open "a payload that is a list"    '[1,2,3]'
fails_open "no stdin at all"             ''
# The polling loop is refused here, so the unbalanced one would be refused too if the parser read
# it: the allowed verdict below is the fail-open, not an absent subject. The write from a real
# worktree is the control for the missing-cwd case: the same write is refused when its cwd exists.
refuses "control: the polling loop is refused" "$tmp/main" "until ! pgrep -f x; do sleep 5; done"
fails_open "an unbalanced quote"         "{\"cwd\":\"$tmp/main\",\"tool_input\":{\"command\":\"until ! pgrep -f x; do sleep 5; done 'HEAD\"}}"
fails_open "an empty file_path"          '{"tool_input":{"file_path":""}}'

# A MISSING CWD IS NOT FAIL-OPEN (D179). The tree clause takes the missing path as the checkout
# root and still refuses a write into another checkout; the wait clause refuses a poll whatever
# the cwd is. Both are posed from a directory that does not exist under the fixture.
refuses "a missing cwd: a write into another checkout is still refused" \
  "$tmp/no-such-checkout" "echo x > $tmp/main/work.py"
refuses "a missing cwd: a polling loop is still refused" \
  "$tmp/no-such-checkout" "until ! pgrep -f x; do sleep 5; done"

# THE SHARED PARSER IS A DEPENDENCY, AND A MISSING DEPENDENCY IS A BROKEN GUARD. Copied into
# a throwaway directory WITHOUT `shell_parse.py`, the guard must have no opinion about
# anything rather than raise — the import is guarded for exactly this.
mkdir -p "$tmp/lonely"
cp "$GUARD" "$tmp/lonely/guard-shell.py"
out="$(printf '%s' "until ! pgrep -f x; do sleep 5; done" \
      | CWD="$tmp/main" python3 -c 'import json,os,sys; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"command":sys.stdin.read()}}))' \
      | python3 "$tmp/lonely/guard-shell.py" --hook 2>&1)"
if [ $? -eq 0 ]; then ok "with shell_parse.py absent, the guard has no opinion"
else bad "a missing shell_parse.py made the guard refuse (exit non-zero)"; fi
case "$out" in *"shell_parse.py could not be imported"*) ok "…and it SAYS the parser is missing" ;;
  *) bad "a missing parser passed silently: $out" ;; esac

# THE PARSER IS SHARED, SO THE OTHER GUARD MUST STILL WORK. Not a substitute for
# `make silent-write-selftest` — one case, to catch an extraction that broke its neighbour
# without waiting for the suite to reach it.
if [ -f "$HERE/silent-write-guard.py" ]; then
  printf '%s' "git commit -m x >/dev/null 2>&1" \
    | python3 -c 'import json,sys; print(json.dumps({"tool_input":{"command":sys.stdin.read()}}))' \
    | python3 "$HERE/silent-write-guard.py" --hook >/dev/null 2>&1
  if [ $? -eq 2 ]; then ok "the shared parser still serves silent-write-guard.py"
  else bad "silent-write-guard.py no longer refuses a silenced commit — the extraction broke it"; fi
fi

LIBDIR="$HERE"
echo ""
echo "  the refusal log"
. "$LIBDIR/refusal-log-assert.sh"
rl="$tmp/refusals.log"
rl_payload='{"session_id":"sess-1","cwd":"'"$tmp"'","tool_input":{"command":"until ! pgrep -f x; do sleep 5; done"}}'
rl_out="$(printf '%s' "$rl_payload" | BANCHI_REFUSAL_LOG="$rl" python3 "$GUARD" --hook 2>&1)"; rl_status=$?
[ $rl_status -eq 2 ] && ok "a refused command still exits 2" || bad "the logged refusal exited $rl_status"
why="$(refusal_line_ok "$rl" "guard-shell:wait" "sess-1")" && ok "…and writes one well-formed line" || bad "the refusal log line: $why"
rl_bad="$(printf '%s' "$rl_payload" | BANCHI_REFUSAL_LOG="$tmp/no/such/dir/log" python3 "$GUARD" --hook 2>&1)"; rl_bad_status=$?
if [ $rl_bad_status -eq 2 ] && [ "$rl_bad" = "$rl_out" ]; then ok "an unwritable log path changes neither the verdict nor the output"
else bad "an unwritable log path changed the verdict (exit $rl_bad_status)"; fi

echo ""
echo "  an unknown flag: a hook warns and allows, the command line still refuses"
bogus_out="$(printf '{}' | python3 "$GUARD" --hook --bogus 2>&1 >/dev/null)"; bogus_status=$?
if [ $bogus_status -eq 0 ] && [ -n "$bogus_out" ]; then ok "--hook --bogus exits 0 and warns on stderr"
else bad "--hook --bogus: exit $bogus_status, stderr '$bogus_out' (want 0 and a warning)"; fi
python3 "$GUARD" --bogus >/dev/null 2>&1 </dev/null
[ $? -eq 2 ] && ok "without --hook, an unknown flag still exits 2" || bad "without --hook, an unknown flag did not exit 2"

# A STALE `--skip` IS AN UNKNOWN FLAG, AND THE HOOK IGNORES IT: the wait clause stays live. The option was
# retired, so a settings entry that still passes the flag must not switch that clause off. THE REAL CLI,
# NOT `judge`: only `main` parses the flag, and `judge` calls `hook()` directly.
stale_cmd="until ! pgrep -f 'scratchpad/drive.sh'; do sleep 5; done"
out="$(printf '%s' "$stale_cmd" \
      | CWD="$tmp/main" python3 -c 'import json,os,sys; print(json.dumps({"cwd":os.environ["CWD"],"tool_input":{"command":sys.stdin.read()}}))' \
      | python3 "$GUARD" --hook --skip wait 2>&1)"
stale_status=$?
if [ $stale_status -eq 2 ]; then ok "a stale --skip wait is ignored as an unknown flag: the wait clause still refuses"
else bad "a stale --skip wait switched the wait clause off: exit $stale_status (want 2)"; fi

echo ""
printf '  %d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
exit 0
