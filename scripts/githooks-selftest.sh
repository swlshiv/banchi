#!/usr/bin/env bash
# The main guard checks itself, in a repository built and destroyed for the purpose.
# Protects: The main-branch guard hooks refuse a local move and a push of main, proved in a throwaway repository.
# Governs: D18, D42
#
# WHY THIS EXISTS. `scripts/githooks/reference-transaction` and its pre-push sibling cannot be
# exercised in this repository without arming them here first, and `core.hooksPath` is stored
# in the common .git dir — one setting shared by every worktree of this clone. Flipping it to
# try something out would reach into whatever concurrent sessions are mid-commit. So the test
# builds its own origin and its own clone in a temporary directory, points core.hooksPath at
# THESE hook files, and runs the real gestures against them.
#
# WHY IT IS NOT IN THE GIT HOOK. It writes — a bare repo, a clone, commits, pushes. D18: nothing
# that writes may run on the path that decides whether a commit proceeds. It runs in `make check`,
# which a person invokes, exactly as `make audit-self-test` does and for the same reason.
#
# WHAT IT CANNOT PROVE. That the hooks are ARMED in the real clone. That is one line of config
# and `make hooks` is what sets it; `make hooks` prints the resolved path so the answer is
# visible rather than assumed. A green run here means the files behave, not that git is
# calling them.

set -uo pipefail

# Defaults to the TRACKED hooks beside this script. Overridable so the same nineteen cases
# can be run against the INSTALLED copy in the git common dir — `make hooks` copies rather
# than points now (D42, amended), and a copy that lands wrong is a guard that reads as armed
# and does nothing. Proving the files behave is not the same claim as proving the install did.
HOOKS_DIR="${BANCHI_HOOKS_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/githooks" && pwd)}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pass=0
fail=0

tmp="$(mktemp -d "${TMPDIR:-/tmp}/banchi-githooks.XXXXXX")" || { echo "cannot make a temp dir"; exit 1; }
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT

say()  { printf '  %-6s %s\n' "$1" "$2"; }
ok()   { pass=$((pass + 1)); say "ok" "$1"; }
# A FAIL line starts at column 0: red-run reads a red only from a line that starts with FAIL.
bad()  { fail=$((fail + 1)); printf 'FAIL   %s\n' "$1"; }

# Runs a command with output swallowed and compares its exit status against what the guard
# is supposed to do. `refuse` means non-zero, `allow` means zero — asserting the DIRECTION
# rather than a specific code, because a hook that refuses is allowed to pick its own.
# A refusal must be OURS. Git declines plenty of things on its own — it will not delete the
# branch you have checked out, and it will not push what is already up to date — and a case
# that goes green on git's own refusal is testing nothing. So `refuse` asserts both a non-zero
# exit AND the marker these hooks print, which is why they print one.
expect() {
  local want="$1" what="$2"; shift 2
  local out status
  out="$("$@" 2>&1)"; status=$?
  case "$want:$status" in
    refuse:0)
      bad "$what — expected a refusal, got through"
      printf '%s\n' "$out" | sed 's/^/         /' ;;
    refuse:*)
      case "$out" in
        # pre-commit's own opsec rules print "COMMIT BLOCKED:" rather than "REFUSED:" —
        # both mark a refusal this hook chose, not one git declined on its own.
        *REFUSED:*|*"COMMIT BLOCKED:"*) ok "$what — refused" ;;
        *) bad "$what — refused, but not by the hook (no REFUSED:/COMMIT BLOCKED: marker)"
           printf '%s\n' "$out" | sed 's/^/         /' ;;
      esac ;;
    allow:0)   ok  "$what — allowed" ;;
    allow:*)   bad "$what — expected to be allowed, exit $status"
               printf '%s\n' "$out" | sed 's/^/         /' ;;
  esac
}

echo "githooks self-test  (hooks: $HOOKS_DIR)"

# ---------------------------------------------------------------- a repo and its origin
git init -q --bare "$tmp/origin.git"
git init -q -b main "$tmp/work"
cd "$tmp/work" || exit 1
git config user.email selftest@example.com
git config user.name  selftest
git config commit.gpgsign false
git remote add origin "$tmp/origin.git"

# Seeded with the guard OFF, so the fixture itself is not the thing under test.
echo one > file.txt
git add file.txt
BANCHI_MAIN=off git commit -qm "seed"
BANCHI_MAIN=off git push -q -u origin main 2>/dev/null

git config core.hooksPath "$HOOKS_DIR"

# ---------------------------------------------------------------------------- the cases
echo "  -- the ordinary path stays open --"
git switch -q -c feature 2>/dev/null
echo two > file.txt
git add file.txt
expect allow "commit on a branch" git commit -qm "work on a branch"
expect allow "push a branch to origin" git push -q -u origin feature

echo "  -- main does not move locally --"
git switch -q main
echo three > file.txt
git add file.txt
expect refuse "commit directly on main" git commit -qm "straight onto main"
git reset -q
git checkout -q -- file.txt

expect refuse "fast-forward a branch into main" git merge --ff-only feature
expect refuse "reset main onto a local commit"  git reset --hard feature

# BOTH OF THESE RUN OFF main, and that is the whole point of the pair. Git answers first when
# you aim them at the branch you are standing on — "cannot force update the branch checked out
# at ..." — so run from main they were testing git and not the hook. Run from `feature` they
# reach the ref transaction, and `git branch -D main` is what found the deletion bug: it
# reports zeros on BOTH sides, so the hook read a delete as a no-op and let it through.
git switch -q feature 2>/dev/null
expect refuse "git branch -f main"  git branch -f main feature
expect refuse "delete main"         git branch -D main
# The plumbing form. `branch -f` and `update-ref` are separate probes into the same hole and
# a hook could plausibly be fixed for one and not the other, so both are cases.
expect refuse "git update-ref main" git update-ref refs/heads/main feature
git switch -q main

echo "  -- nothing pushes to main --"
# main equals origin/main here, so `git push origin main` is "Everything up-to-date" and git
# never calls pre-push at all. That is a real property of the pair — with main unable to move
# locally there is usually nothing to push — but it makes a useless test, so each case below
# is arranged to have something to send.
expect refuse "push feature:main"  git push origin feature:main
git switch -q feature 2>/dev/null
expect refuse "push HEAD:main"     git push origin HEAD:main
git switch -q main

# Now main genuinely IS ahead — moved through the hatch — so the plain form has work to do.
BANCHI_MAIN=off git merge -q --ff-only feature
expect refuse "push main"          git push origin main
BANCHI_MAIN=off git reset -q --hard origin/main

echo "  -- the legitimate path is open --"
# A merged pull request: origin's main advances without us, then we pull. The bare repo has
# no hooksPath of its own, so this is the server doing what GitHub would do.
git -C "$tmp/origin.git" update-ref refs/heads/main "$(git rev-parse feature)"
git fetch -q origin
expect allow "pull a commit origin already has" git merge --ff-only origin/main

echo "  -- the escape hatch --"
echo four > file.txt
git add file.txt
expect allow "BANCHI_MAIN=off commit on main" env BANCHI_MAIN=off git commit -qm "deliberate"
expect allow "BANCHI_MAIN=off push to main"   env BANCHI_MAIN=off git push -q origin main

echo "  -- a branch push runs the revert guard, and its failure stops the push --"
# `guard_branch ... || exit 1` is the only thing that carries the revert guard's verdict out of
# pre-push. The real script is not in this fixture, so a stub stands in: one that fails, and one
# that passes as the control proving the stub alone does not block anything.
git branch guard-probe
mkdir -p scripts
printf '#!/usr/bin/env python3\nimport sys\nprint("REFUSED: stub revert guard", file=sys.stderr)\nsys.exit(1)\n' \
  > scripts/revert-audit.py
expect refuse "a branch push the revert guard fails is refused" git push origin guard-probe
printf '#!/usr/bin/env python3\n' > scripts/revert-audit.py
expect allow "control: the same push passes when the guard passes" git push -q origin guard-probe

echo "  -- the record branch is judged by the revert guard --"
# pre-push keeps no skip for the record branch. A commit that shares history with main is judged
# like any branch: a stub that fails refuses its push to that name.
mkdir -p scripts
printf '#!/usr/bin/env python3\nimport sys\nprint("REFUSED: stub revert guard", file=sys.stderr)\nsys.exit(1)\n' \
  > scripts/revert-audit.py
git switch -q -c shares-history main
echo six > file.txt
git add file.txt
git commit -qm "a commit that shares history with main"
expect refuse "a commit sharing history with main, pushed to the record branch, is refused by a failing guard" \
  git push -q origin shares-history:roadmap
git switch -q main
# An orphan head (the record branch's shape) has no merge-base with main, so revert-audit.py's own
# pass allows it. The REAL script is copied in: a stub here would prove the hook, not the guard.
# guard_branch skips a fixture with no revert-audit.py, so the copy is what makes this case bite.
cp "$REPO_ROOT/scripts/revert-audit.py" scripts/revert-audit.py
git switch -q --orphan roadmap
echo record > record.md
git add record.md
git commit -qm "record: first commit on an orphan branch"
# -f: the verdict must be the guard's alone. A roadmap left by the push above would reject this one
# as non-fast-forward, which is not the guard's answer.
expect allow "an orphan commit pushed to the record branch is allowed by the real revert guard" git push -q -f origin roadmap
git switch -q main
rm -rf scripts

echo "  -- a shallow clone is judged by the guard, not passed --"
# A shallow clone can hold a head whose merge-base lies past its boundary. git then finds no shared
# history, and the guard passes that only in a full clone. The head reverts main's last edit to
# app.txt, so a pass would let that revert land. The full clone is the control: the same head must
# be REFUSED there, which shows the revert is real.
src="$tmp/shallow-src"
git init -q -b main "$src"
git -C "$src" config user.email selftest@example.com
git -C "$src" config user.name selftest
git -C "$src" config commit.gpgsign false
echo one > "$src/app.txt"
git -C "$src" add app.txt
git -C "$src" commit -qm "app one"
echo two > "$src/app.txt"
git -C "$src" commit -qam "app two"
git -C "$src" switch -q -c stale
echo one > "$src/app.txt"
git -C "$src" commit -qam "stale branch: app back to one"
git -C "$src" switch -q main

control_out="$(cd "$src" && env -u BANCHI_REVERT python3 "$REPO_ROOT/scripts/revert-audit.py" branch --upstream main --head stale 2>&1)"
case "$control_out" in
  *REFUSED:*) ok "control: the full clone refuses the reverting head, with the guard's own line" ;;
  *) bad "control: the full clone did not refuse the reverting head — the fixture does not revert app.txt"
     printf '%s\n' "$control_out" | sed 's/^/         /' ;;
esac

sh="$tmp/shallow"
git clone -q --depth 1 "file://$src" "$sh"
git -C "$sh" fetch -q --depth 1 origin stale:refs/heads/stale
if git -C "$sh" merge-base origin/main stale >/dev/null 2>&1; then
  bad "fixture not armed: the shallow clone still finds a merge-base for the head"
else
  ok "fixture armed: the shallow clone has no merge-base for the head"
fi

shallow_out="$(cd "$sh" && env -u BANCHI_REVERT python3 "$REPO_ROOT/scripts/revert-audit.py" branch --upstream origin/main --head stale 2>&1)"
shallow_status=$?
if [ "$shallow_status" -eq 0 ]; then
  bad "a shallow clone's head that reverts app.txt was let through (exit 0)"
  printf '%s\n' "$shallow_out" | sed 's/^/         /'
else
  case "$shallow_out" in
    *REFUSED:*|*revert-audit.py*) ok "a shallow clone's head that reverts app.txt is refused by the real guard" ;;
    *) bad "a shallow clone's head is refused, but not by the guard (no REFUSED: and no revert-audit.py in the output)"
       printf '%s\n' "$shallow_out" | sed 's/^/         /' ;;
  esac
fi

echo "  -- a fresh clone is not a violation --"
# Rule 2, which the header calls out and nothing else here reaches: cloning CREATES main, and
# a guard that refuses that refuses `git clone`. Cheap to prove, and the alternative is
# discovering it on a new machine.
expect allow "clone into a new checkout" git clone -q "$tmp/origin.git" "$tmp/fresh"
( cd "$tmp/fresh" && git config core.hooksPath "$HOOKS_DIR" 2>/dev/null ) || true

echo "  -- other refs are untouched --"
expect allow "create a branch"  git branch scratch
expect allow "delete a branch"  git branch -D scratch
expect allow "tag"              git tag v-selftest
expect allow "fetch"            git fetch -q origin

echo "  -- packing refs is not moving main --"
# `pack-refs` (and so `gc`) writes main into packed-refs, then deletes the LOOSE main in a second
# transaction stating `<sha> 0000`. Read as a delete, it printed "REFUSED: would DELETE main" while
# main never moved (2026-09-28). The refusals below prove the exemption is that narrow: a real
# delete, move or fast-forward of a main that is loose AND packed still stops.
git init -q -b main "$tmp/pack"
cd "$tmp/pack" || exit 1
git config user.email selftest@example.com
git config user.name  selftest
git config commit.gpgsign false
BANCHI_MAIN=off git commit -q --allow-empty -m base
base="$(git rev-parse main)"
git switch -q -c side 2>/dev/null
git commit -q --allow-empty -m ahead        # `side` is on no remote, so it is not a legal target
git config core.hooksPath "$HOOKS_DIR"
# main both loose AND packed at $base. (A bare update-ref to the packed value writes no loose
# file, so delete, recreate, then pack without pruning.) The hatch is setup only.
reloose() {
  BANCHI_MAIN=off git update-ref -d refs/heads/main
  BANCHI_MAIN=off git update-ref refs/heads/main "$base"
  BANCHI_MAIN=off git pack-refs --all --no-prune
}
reloose
expect allow "git pack-refs --all"            git pack-refs --all
reloose
# gc exits 0 even when its pack-refs step is refused, so assert its OUTPUT is silent too.
gcout="$(git gc -q 2>&1)"
case "$gcout" in
  *REFUSED*) bad "git gc — the hook refused inside gc"; printf '%s\n' "$gcout" | sed 's/^/         /' ;;
  *) ok "git gc — silent" ;;
esac
reloose
expect refuse "delete loose+packed main"      git update-ref -d refs/heads/main
expect refuse "delete main stating its value" git update-ref -d refs/heads/main "$base"
expect refuse "git branch -D main, packed"    git branch -D main
expect refuse "move loose+packed main"        git update-ref refs/heads/main side
git switch -q main 2>/dev/null
expect refuse "fast-forward packed main"      git merge --ff-only side
git switch -q side 2>/dev/null
# Packed-refs holds an OLDER main than the loose file: deleting the loose one would move main.
reloose
BANCHI_MAIN=off git update-ref refs/heads/main side
expect refuse "delete loose main, packed is older" git update-ref -d refs/heads/main "$(git rev-parse side)"
# Loose only, nothing packed: a delete stating its value must still stop.
BANCHI_MAIN=off git update-ref refs/heads/main side
expect refuse "delete loose-only main stating its value" git update-ref -d refs/heads/main "$(git rev-parse side)"
git switch -q side 2>/dev/null
cd "$tmp/work" || exit 1

echo "  -- a secrets file is refused in any directory (D312, the hook refuses a secrets file) --"
git switch -q -c secretstest 2>/dev/null
mkdir -p sub/deep
for name in .env .env.local sub/.env sub/deep/.env.production; do
  printf 'K=v\n' > "$name"
  git add -f "$name"
  expect refuse "$name staged, even by a forced add" git commit -qm "secrets file"
  git reset -q -- "$name"
  rm -f "$name"
done
mkdir -p "café" other
for name in "café/.env" .ENV .Env.Local .env.example.bak; do
  printf 'K=v\n' > "$name"
  git add -f "$name"
  expect refuse "$name staged — non-ASCII dir, upper case, or a template backup" git commit -qm "secrets file"
  git reset -q -- "$name"
  rm -f "$name"
done
printf 'K=v\n' > moved.txt
git add moved.txt && git commit -qm "to be renamed" -q
git mv moved.txt .env
expect refuse "a git mv rename onto the name" git commit -qm "rename onto secrets"
git mv -f .env moved.txt
printf 'K=v\n' > gone.txt; git add gone.txt; git commit -qm "gone" -q
git rm -q gone.txt
expect allow "a staged delete is not a secrets file staged" git commit -qm "delete"
for name in .env.example sub/.env.example other/.ENV.EXAMPLE .envrc; do
  printf 'K=\n' > "$name"
  git add -f "$name"
  expect allow "$name staged — not a secrets file" git commit -qm "template"
done

echo "  -- a printed-code placeholder is allowed; a real-looking code is refused --"
# THE CODE-SHAPED STRINGS ARE BUILT FROM PARTS, never written whole. The repo is public, and a
# real-looking code string in any tracked file is the leak the opsec rule exists to stop. The
# placeholder is built from parts too, so this file holds no literal the layout rule could match.
ph3="XXX"; ph4="XXXX"
placeholder="${ph3}-${ph4}-${ph3}-${ph3}"
real_a="K7M"; real_b="9QXA"; real_c="2RT"; real_d="B8W"
real_code="${real_a}-${real_b}-${real_c}-${real_d}"
git switch -q -c codelayouttest 2>/dev/null

printf '%s\n' "$placeholder" > card-placeholder.txt
git add card-placeholder.txt
expect allow "a staged placeholder code (all X) is allowed" git commit -qm "placeholder"
# A refused commit leaves the file staged. Clear it either way, or the QR block's commits below
# carry it along and read as refused for the wrong reason.
git reset -q -- card-placeholder.txt
rm -f card-placeholder.txt

printf '%s\n' "$real_code" > card-real.txt
git add card-real.txt
expect refuse "a staged real-looking printed code is refused" git commit -qm "real code"
git reset -q -- card-real.txt
rm -f card-real.txt

printf '%s %s\n' "$placeholder" "$real_code" > card-both.txt
git add card-both.txt
expect refuse "a placeholder and a real-looking code on one line are refused" git commit -qm "both"
git reset -q -- card-both.txt
rm -f card-both.txt

printf '%s\n' "7${placeholder}" > card-substring.txt
git add card-substring.txt
expect refuse "a placeholder inside a longer code is refused" git commit -qm "substring"
git reset -q -- card-substring.txt
rm -f card-substring.txt

echo "  -- a code written another way is refused; ordinary text of the same shape is not --"
# The same parts in other writings. `mix_d` is a letters-only group and `abc_*` holds no digit at
# all. No title, argument or failure line here carries a code.
#
# THE SHAPE WITH NO SEPARATOR IS LEFT OUT ON PURPOSE: 13 letters and digits in a row also match
# identifiers already tracked in this repo, so refusing it would refuse ordinary code.
lower() { printf '%s' "$1" | tr 'A-Z' 'a-z'; }
dashed() { printf '%s%s%s%s%s%s%s' "$2" "$1" "$3" "$1" "$4" "$1" "$5"; }   # dashed <sep> <g1..g4>
en="$(printf '\xe2\x80\x93')"
em="$(printf '\xe2\x80\x94')"
mix_d="QZW"
abc_a="KMT"; abc_b="QXAV"; abc_c="RTW"; abc_d="BZW"
OPSEC="$REPO_ROOT/scripts/guard-opsec.sh"

# layout_case <refuse|allow> <title> <text> [LC_ALL]: the commit hook's verdict on one added line.
# The refusal must be the code-layout one. A commit that got through is taken back, so one red
# case cannot turn the next one.
layout_case() {
  local want="$1" title="$2" out status
  printf '%s\n' "$3" > card-layout.txt
  git add card-layout.txt
  out="$(env LC_ALL="${4:-}" git commit -qm "layout case" 2>&1)"; status=$?
  [ "$status" -eq 0 ] && git reset -q --soft HEAD~1
  git reset -q -- card-layout.txt
  rm -f card-layout.txt
  case "$want:$status" in
    allow:0) ok "$title — allowed" ;;
    allow:*) bad "$title — ordinary text was refused (exit $status)" ;;
    refuse:0) bad "$title — the commit hook let it through" ;;
    *) case "$out" in
         *"code-card layout"*) ok "$title — refused" ;;
         *) bad "$title — refused, but not by the code-layout check" ;;
       esac ;;
  esac
}

# opsec_case <refuse|allow> <title> <text>: the same rule in its second home, the Write/Edit hook.
# A refusal must not repeat the code, on stderr or in the refusal log.
opsec_case() {
  local want="$1" title="$2" out status log="$tmp/layout-opsec.log"
  rm -f "$log"
  out="$(printf '%s' "$3" \
    | python3 -c 'import json,sys; print(json.dumps({"session_id":"sess-1","tool_input":{"file_path":"/x/notes.md","content":sys.stdin.buffer.read().decode("utf-8")}}, ensure_ascii=False))' \
    | BANCHI_REFUSAL_LOG="$log" bash "$OPSEC" 2>&1)"; status=$?
  case "$want:$status" in
    allow:0) ok "$title — the write hook allows it" ;;
    allow:*) bad "$title — the write hook refused ordinary text (exit $status)" ;;
    refuse:2)
      if { printf '%s\n' "$out"; cat "$log" 2>/dev/null; } | grep -qiE "$real_b|$real_d|$abc_b|$abc_d|$mix_d"; then
        bad "$title — the write hook's refusal repeats the code"
      else
        ok "$title — the write hook refuses it"
      fi ;;
    *) bad "$title — the write hook let it through (exit $status)" ;;
  esac
}

# Each writing: title, then the text. Both hooks judge every one.
writing() {   # writing <title> <text> [LC_ALL]
  layout_case refuse "$1" "$2" "${3:-}"
  opsec_case refuse "$1" "$2"
}
# `one_d` holds a digit in one group only, as a real code may. One all-mixed code stays for mixed case.
one_d() { dashed "$1" "$real_a" "$abc_b" "$abc_c" "$abc_d"; }   # one_d <sep>
writing "a code in lowercase" "$(lower "$(one_d -)")"
writing "a code in mixed case" "$(dashed - "$(lower "$real_a")" "$real_b" "$(lower "$real_c")" "$real_d")"
writing "a code with spaces" "$(one_d ' ')"
writing "a lowercase code with spaces and a letters-only group" "$(lower "$(dashed ' ' "$real_a" "$real_b" "$real_c" "$mix_d")")"
writing "a lowercase code with spaces and two mixed groups" "$(lower "$(dashed ' ' "$real_a" "$abc_b" "$real_c" "$abc_d")")"
writing "a code with spaces in mixed case" "$(dashed ' ' "$(lower "$real_a")" "$real_b" "$(lower "$real_c")" "$real_d")"
writing "a code with en dashes" "$(one_d "$en")" C
writing "a code with em dashes" "$(one_d "$em")"

# Only the `+++ b/<path>` header of a diff is skipped. An added line that starts with two plus
# signs is content, even one that reads like that header. The second case also holds the
# uppercase hyphen shape to what it refuses with no digit in it.
layout_case refuse "a code on an added line that starts with two plus signs" "++${real_code}"
layout_case refuse "a letters-only code on an added line that reads like a file header" \
  "++ b/$(dashed - "$abc_a" "$abc_b" "$abc_c" "$abc_d")"

# A capitals code with no digit, touched by a lowercase letter, is still that code. Only a capital
# neighbor makes it part of a longer word. The commit hook alone: the write hook needs a digit.
no_digit="$(dashed - "$abc_a" "$abc_b" "$abc_c" "$abc_d")"
layout_case refuse "a letters-only code right after a written backslash-n" '\n'"$no_digit"
layout_case refuse "a letters-only code with a plural s after it" "${no_digit}s"
layout_case refuse "a letters-only code right after a lowercase letter" "x${no_digit}"
layout_case allow "capitals words where the layout runs on into a capital after it" "ONE-OVER-THE-TOPS"
layout_case allow "capitals words where the layout starts inside a longer capitals word" "SOME-OVER-THE-TOP"

# An en or em dash beside a code does not put it in a longer chain, as a hyphen does.
writing "a code with an en dash before it and an em dash after it" "${en}${real_code}${em}"
opsec_case allow "a code window that a hyphen joins to a group after it" "${real_code}-${real_c}"
opsec_case allow "a code window that a hyphen joins to a group before it" "${real_c}-${real_code}"

# Ordinary text of the same 3-4-3-3 shape. The path data and the CSS note are tracked in this repo
# today, and so is the decision citation, the one capitals line that is. One line each, so a
# failure names one cause.
ordinary() {   # ordinary <title> <text>
  layout_case allow "$1" "$2"
  opsec_case allow "$1" "$2"
}
ordinary "lowercase words joined by hyphens" "one-word-for-all"
ordinary "lowercase words with spaces" "the card was for"
ordinary "a CSS note with sizes in it" "2px ring and 2px"
ordinary "SVG path data" "M12 10v5 M12 18h"
ordinary "capitals that cite a decision" "THE SAME WAY D67"
ordinary "a four-value CSS line" "2px 10px 4px 8px"
ordinary "two times of day" "the 10am and 5pm"
ordinary "two memory sizes" "for 16gb and 8gb"
ordinary "two memory sizes, unit in capitals" "for 16GB and 8GB"
ordinary "two weights" "the 10kg and 5kg"
ordinary "two file sizes" "the 10mb and 5mb"
ordinary "two aspect ratios" "the 16x9 and 4x3"
ordinary "two camera sizes in megapixels" "the 12mp and 8mp"
ordinary "file format names" "mp3 h264 and mp4"
ordinary "capitals with a count" "THE LAST 200 ARE"
ordinary "capitals with a decision id" "AND D117 FOR THE"
ordinary "capitals with a daily limit" "ALL 1024 PER DAY"
ordinary "capitals with a plan name" "THE 401K FOR ALL"
ordinary "capitals file format names" "MP3 H264 AND MP4"
ordinary "capitals with a set code" "THE OP05 SET AND"
ordinary "a 13-character identifier" "base64Encoded"
ordinary "a harmless line that starts with two plus signs" "++ one-word-for-all"
ordinary "a spaced placeholder" "$(dashed ' ' "$ph3" "$ph4" "$ph3" "$ph3")"
ordinary "an en-dash placeholder" "$(dashed "$en" "$ph3" "$ph4" "$ph3" "$ph3")"

echo "  -- every staged image gets the QR scan, wherever it lands (D303) --"
# THE FOLDER LIST IS GONE. Before this, only demo-assets/photos/, demo-assets/extra/photos/
# and demo-assets/mirror/photos/ were re-decoded by scripts/qr-clear-check.py; every other
# image was refused outright with NO inspection at all. These cases prove the replacement:
# the scan runs on every staged image, in any folder, and a scanner that cannot run refuses
# rather than warns.
#
# SYNTHETIC QR SYMBOLS, GENERATED BY THE DECODER'S OWN ENCODER, exactly T8's method
# (harness/tests/t8_codes.py) — never a real code-card photograph, which the opsec rules
# never let into this repository.
git switch -q -c qrtest 2>/dev/null

# THE PLAIN TOOLS A HOOK RUN CALLS, AND NO PYTHON. A case that needs a python3 puts its own shim
# first on its PATH, so no venv and no system python3 reaches a case by accident.
base_bin() {
  local dir="$1" bin src
  mkdir -p "$dir"
  for bin in bash env git grep sed awk tr cat basename dirname mkdir rm cp mv ls \
             head tail sort uniq wc xargs find; do
    src="$(command -v "$bin" 2>/dev/null)" || continue
    ln -sf "$src" "$dir/$bin"
  done
}

# THE INTERPRETER THE HOOK USES. hook_python is the hook's own function: it is read out of
# scripts/githooks/pre-commit and run from THIS checkout, not copied here. Run inside the fixture,
# it would find no .venv and fall through to a bare python3 with no Pillow. The hook is a script,
# not a library, so this one function is all that is taken.
sed -n '/^hook_python() {$/,/^}$/p' "$REPO_ROOT/scripts/githooks/pre-commit" > "$tmp/hook_python.sh"
. "$tmp/hook_python.sh"
hook_py="$(cd "$REPO_ROOT" && hook_python)"
# The PNG builder must still get an interpreter when the hook yields none, or a broken hook would
# fail the fixture build instead of the refusal under test. So the builder takes PATH's python3.
[ -n "$hook_py" ] || hook_py="$(command -v python3 2>/dev/null || true)"
# THE FIXTURE GETS THAT SAME VENV, BY THE HOOK'S OWN RULE: the hook finds `.venv/bin/python3` under
# the repo top, so the fixture links it. PATH is not touched. A venv on PATH would let a call site
# reverted to a bare `python3` pass every case below.
case "$hook_py" in
  */.venv/bin/python3)
    ln -s "${hook_py%/bin/python3}" "$tmp/work/.venv"
    printf '%s\n' .venv >> "$tmp/work/.git/info/exclude" ;;
esac

# THE CHECKER ITSELF IS NOT PART OF THIS FIXTURE REPOSITORY, SO IT IS COPIED IN. The hook
# runs `scripts/qr-clear-check.py` under `hook_py` with the fixture repo as its cwd, and that script
# reads `codes/qr.py` relative to ITS OWN location — so both have to exist inside `$tmp/work`
# for the same reason `serve.py` is copied in above rather than referenced from here.
mkdir -p scripts codes
cp "$REPO_ROOT/scripts/qr-clear-check.py" scripts/qr-clear-check.py
cp "$REPO_ROOT/codes/__init__.py" "$REPO_ROOT/codes/qr.py" codes/

"$hook_py" - "$tmp/clean.png" "$tmp/qr.png" <<'PYEOF'
import sys
from PIL import Image
import numpy as np
import zxingcpp

clean_path, qr_path = sys.argv[1], sys.argv[2]
Image.new("RGB", (64, 64), (255, 255, 255)).save(clean_path)
symbol = Image.fromarray(
    np.array(zxingcpp.write_barcode(zxingcpp.BarcodeFormat.QRCode, "SELFTEST-NOT-A-REAL-CODE"))
).convert("RGB")
symbol.save(qr_path)
PYEOF

if [ -s "$tmp/clean.png" ] && [ -s "$tmp/qr.png" ]; then
  mkdir -p docs demo-assets/mirror/photos

  cp "$tmp/qr.png" docs/never-an-exception.png
  git add docs/never-an-exception.png
  expect refuse "a decodable QR staged in docs/, never an exception folder" \
    git commit -qm "qr in docs"
  git reset -q -- docs/never-an-exception.png
  rm -f docs/never-an-exception.png

  cp "$tmp/clean.png" docs/clean-image.png
  git add docs/clean-image.png
  expect allow "a clean PNG staged in docs/" git commit -qm "clean image in docs"

  cp "$tmp/qr.png" demo-assets/mirror/photos/test.png
  git add demo-assets/mirror/photos/test.png
  expect refuse "a decodable QR in demo-assets/mirror/photos/, the old exception folder" \
    git commit -qm "qr in the old exception folder"
  git reset -q -- demo-assets/mirror/photos/test.png
  rm -f demo-assets/mirror/photos/test.png

  # A SCANNER THAT CANNOT RUN REFUSES, WHERE IT USED TO WARN AND ALLOW. `fakebin` carries
  # every plain command scripts/githooks/pre-commit calls before reaching the image scan —
  # git, grep, sed, awk, tr, cat, basename, dirname — with python3 left out on purpose, so
  # `command -v python3` fails exactly as it would on a machine with no interpreter at all. The
  # fixture has no venv for this case, so the hook's own rule finds none either.
  rm -f "$tmp/work/.venv"
  fakebin="$tmp/fakebin-nopython"
  base_bin "$fakebin"
  cp "$tmp/clean.png" docs/needs-a-scanner.png
  git add docs/needs-a-scanner.png
  expect refuse "no python3 on PATH — the commit refuses rather than warns" \
    env -i PATH="$fakebin" git commit -qm "no scanner available"
  git reset -q -- docs/needs-a-scanner.png
  rm -f docs/needs-a-scanner.png
else
  bad "the fixture could not build a QR test image — PIL or zxing-cpp is missing here"
fi

if [ -s "$tmp/clean.png" ] && [ -s "$tmp/qr.png" ]; then
  # THE HOOK'S OWN INTERPRETER WITH NO VENV ON PATH. The cases above reach the venv by the hook's own
  # rule. These run where PATH holds only a `python3` shim that cannot import PIL, and the plain
  # tools. A call site reverted to a bare `python3` gets the shim and refuses, so each case goes red
  # on it. Every case builds its own repo and commits through the real hook.
  interp="$tmp/interp"
  mkdir -p "$interp/nopil"
  cat > "$interp/nopil/python3" <<'SHIM'
#!/bin/sh
echo "ImportError: No module named 'PIL'" >&2
exit 1
SHIM
  chmod +x "$interp/nopil/python3"
  base_bin "$interp/bin"
  case_path="$interp/nopil:$interp/bin"

  # One repo on branch `feature` (never main), with the checker committed, so a linked worktree made
  # from it has the checker too. The hook is armed after the seed commit. `.venv` stays out of git.
  interp_repo() {
    git init -q -b feature "$1"
    git -C "$1" config user.email selftest@example.com
    git -C "$1" config user.name selftest
    git -C "$1" config commit.gpgsign false
    mkdir -p "$1/scripts" "$1/codes" "$1/docs"
    cp "$REPO_ROOT/scripts/qr-clear-check.py" "$1/scripts/"
    cp "$REPO_ROOT/codes/__init__.py" "$REPO_ROOT/codes/qr.py" "$1/codes/"
    echo seed > "$1/docs/seed.txt"
    git -C "$1" add scripts codes docs/seed.txt
    git -C "$1" commit -qm seed
    git -C "$1" config core.hooksPath "$HOOKS_DIR"
    printf '%s\n' .venv >> "$1/.git/info/exclude"
  }
  # A .venv whose bin/python3 runs the interpreter that can scan. The hook finds it by its own rule.
  interp_venv() {
    mkdir -p "$1/.venv/bin"
    printf '#!/bin/sh\nexec "%s" "$@"\n' "$hook_py" > "$1/.venv/bin/python3"
    chmod +x "$1/.venv/bin/python3"
  }

  venv_repo="$interp/venv-wins"
  interp_repo "$venv_repo"
  interp_venv "$venv_repo"
  cp "$tmp/clean.png" "$venv_repo/docs/clean.png"
  git -C "$venv_repo" add docs/clean.png
  expect allow "the repo .venv wins over a python3 that cannot import PIL: a clean PNG is allowed" \
    env PATH="$case_path" git -C "$venv_repo" commit -qm "clean, with the repo venv"
  cp "$tmp/qr.png" "$venv_repo/docs/qr.png"
  git -C "$venv_repo" add docs/qr.png
  expect refuse "the repo .venv scans too: a decodable QR is refused" \
    env PATH="$case_path" git -C "$venv_repo" commit -qm "qr, with the repo venv"
  git -C "$venv_repo" reset -q -- docs/qr.png
  rm -f "$venv_repo/docs/qr.png"

  fb_main="$interp/fb-main"
  interp_repo "$fb_main"
  interp_venv "$fb_main"
  git -C "$fb_main" worktree add -q "$interp/fb-linked" -b linked
  cp "$tmp/clean.png" "$interp/fb-linked/docs/clean.png"
  git -C "$interp/fb-linked" add docs/clean.png
  expect allow "a linked worktree with no .venv uses the main checkout's: a clean PNG is allowed" \
    env PATH="$case_path" git -C "$interp/fb-linked" commit -qm "clean, in a linked worktree"

  broken="$interp/broken"
  interp_repo "$broken"
  mkdir -p "$broken/.venv/bin"
  ln -s "$interp/nowhere/python3" "$broken/.venv/bin/python3"
  cp "$tmp/clean.png" "$broken/docs/clean.png"
  git -C "$broken" add docs/clean.png
  expect refuse "a dangling .venv/bin/python3 falls through to the shim, and a clean PNG is still refused" \
    env PATH="$case_path" git -C "$broken" commit -qm "clean, with a broken venv"
fi

# ----------------------------------------------------------- every refusal is logged
# One line per refusal in the refusal log, and a log that cannot be written never changes the
# verdict. The fixture carries its own copy of the helper because the hooks find it through the
# toplevel they run in.
echo
echo "  the refusal log"
. "$REPO_ROOT/scripts/refusal-log-assert.sh"
rl="$tmp/refusals.log"
rlrepo="$tmp/rl"
git init -q -b main "$rlrepo"
mkdir -p "$rlrepo/scripts"
cp "$REPO_ROOT/scripts/refusal_log.py" "$rlrepo/scripts/"
git -C "$rlrepo" config user.email selftest@example.com
git -C "$rlrepo" config user.name selftest
git -C "$rlrepo" config commit.gpgsign false
echo one > "$rlrepo/a.txt"
git -C "$rlrepo" add a.txt
BANCHI_MAIN=off git -C "$rlrepo" commit -qm seed
git -C "$rlrepo" config core.hooksPath "$HOOKS_DIR"
echo two > "$rlrepo/a.txt"
git -C "$rlrepo" add a.txt
# The refusal prints the short hash of the refused commit, so both commits share one fixed date: same hash, same output.
export GIT_AUTHOR_DATE="2026-01-01T00:00:00Z" GIT_COMMITTER_DATE="2026-01-01T00:00:00Z"
rl_out="$(cd "$rlrepo" && BANCHI_REFUSAL_LOG="$rl" git commit -qm "straight onto main" 2>&1)"; rl_status=$?
[ $rl_status -ne 0 ] && ok "a refused commit on main still refuses" || bad "the logged refusal let the commit through"
why="$(refusal_line_ok "$rl" "reference-transaction:main-move")" && ok "…and writes one well-formed line" || bad "the refusal log line: $why"
rl_bad="$(cd "$rlrepo" && BANCHI_REFUSAL_LOG="$tmp/no/such/dir/log" git commit -qm "straight onto main" 2>&1)"; rl_bad_status=$?
if [ $rl_bad_status -ne 0 ] && [ "$rl_bad" = "$rl_out" ]; then ok "an unwritable log path changes neither the verdict nor the output"
else bad "an unwritable log path changed the verdict (exit $rl_bad_status)"; fi
unset GIT_AUTHOR_DATE GIT_COMMITTER_DATE

# pre-commit (a staged secrets file) and pre-push (a push to main): same three assertions.
git -C "$rlrepo" switch -q -c rlb
echo k > "$rlrepo/.env"
git -C "$rlrepo" add -f .env
rl="$tmp/precommit.log"
rl_out="$(cd "$rlrepo" && BANCHI_REFUSAL_LOG="$rl" git commit -qm "secrets" 2>&1)"; rl_status=$?
[ $rl_status -ne 0 ] && ok "pre-commit still refuses a staged secrets file" || bad "pre-commit let a secrets file through"
why="$(refusal_line_ok "$rl" "pre-commit:secrets")" && ok "…and writes one well-formed line" || bad "the pre-commit log line: $why"
rl_bad="$(cd "$rlrepo" && BANCHI_REFUSAL_LOG="$tmp/no/such/dir/log" git commit -qm "secrets" 2>&1)"; rl_bad_status=$?
if [ $rl_bad_status -ne 0 ] && [ "$rl_bad" = "$rl_out" ]; then ok "pre-commit: an unwritable log path changes neither verdict nor output"
else bad "pre-commit: an unwritable log path changed the verdict (exit $rl_bad_status)"; fi
git -C "$rlrepo" reset -q -- .env
git init -q --bare "$tmp/rlorigin.git"
git -C "$rlrepo" remote add origin "$tmp/rlorigin.git"
rl="$tmp/prepush.log"
rl_out="$(cd "$rlrepo" && BANCHI_REFUSAL_LOG="$rl" git push origin rlb:main 2>&1)"; rl_status=$?
[ $rl_status -ne 0 ] && ok "pre-push still refuses a push to main" || bad "pre-push let a push to main through"
why="$(refusal_line_ok "$rl" "pre-push:main-push")" && ok "…and writes one well-formed line" || bad "the pre-push log line: $why"
rl_bad="$(cd "$rlrepo" && BANCHI_REFUSAL_LOG="$tmp/no/such/dir/log" git push origin rlb:main 2>&1)"; rl_bad_status=$?
if [ $rl_bad_status -ne 0 ] && [ "$rl_bad" = "$rl_out" ]; then ok "pre-push: an unwritable log path changes neither verdict nor output"
else bad "pre-push: an unwritable log path changed the verdict (exit $rl_bad_status)"; fi

# The log is bounded: past its cap it rotates, and the reader sees only the tail.
rl="$tmp/big.log"
python3 -c "
import os, sys
sys.path.insert(0, '$REPO_ROOT/scripts')
import refusal_log as r
os.environ['BANCHI_REFUSAL_LOG'] = '$rl'
for _ in range(4000):
    r.log('t', 'rule', 'x' * 40)
sys.exit(0 if os.path.getsize('$rl') <= r.MAX_BYTES and os.path.exists('$rl.1') and r.recent() else 1)
" && ok "the refusal log rotates past its cap and its tail still reads" || bad "the refusal log grew past its cap or did not rotate"

# The opsec PreToolUse hook is a shell script of its own: same three assertions.
OPSEC="$REPO_ROOT/scripts/guard-opsec.sh"
rl="$tmp/opsec.log"
rl_payload='{"session_id":"sess-1","tool_input":{"file_path":"/x/fixtures/a.csv","content":"x"}}'
rl_out="$(printf '%s' "$rl_payload" | BANCHI_REFUSAL_LOG="$rl" bash "$OPSEC" 2>&1)"; rl_status=$?
[ $rl_status -eq 2 ] && ok "guard-opsec still refuses a fixtures write" || bad "guard-opsec exited $rl_status"
why="$(refusal_line_ok "$rl" "guard-opsec:fixtures" "sess-1")" && ok "…and writes one well-formed line" || bad "the guard-opsec log line: $why"
rl_bad="$(printf '%s' "$rl_payload" | BANCHI_REFUSAL_LOG="$tmp/no/such/dir/log" bash "$OPSEC" 2>&1)"; rl_bad_status=$?
if [ $rl_bad_status -eq 2 ] && [ "$rl_bad" = "$rl_out" ]; then ok "an unwritable log path changes neither the verdict nor the output"
else bad "an unwritable log path changed the verdict (exit $rl_bad_status)"; fi

echo "  -- make hooks arms the config --"
# `make hooks` must leave core.hooksPath pointing at the armed copy, and the proof is what git
# reads back. The recipe clears core.hooksPath from each worktree's config only when
# extensions.worktreeConfig is true: with it off, `config --worktree` is `--local`, so that clear
# would delete the line the recipe wrote just before (the fresh-clone case, case a). After the
# common write, the verify reads core.hooksPath back in every registered worktree and refuses,
# with no "hooks armed" line, when one reads another path. A registered worktree whose directory
# is gone is skipped, not read (case B).
# Each fixture is a small repo built here from the tracked Makefile and hook files. Never a
# clone of this repo: that is thousands of files.
arm_repo() {   # arm_repo <dir>: a committed repo holding the tracked Makefile and hook files
  mkdir -p "$1/scripts" || return 1
  cp "$REPO_ROOT/Makefile" "$1/" || return 1
  cp -r "$REPO_ROOT/scripts/githooks" "$1/scripts/" || return 1
  git init -q -b main "$1" || return 1
  git -C "$1" config user.email selftest@example.com
  git -C "$1" config user.name  selftest
  git -C "$1" config commit.gpgsign false
  git -C "$1" add Makefile scripts/githooks && git -C "$1" commit -qm "hooks under test"
}

# Cases a and c share one fixture and one make run: the fresh-clone shape, one worktree with
# worktreeConfig off. The shape is asserted before the run, so a wrong fixture fails by name.
arm_off="$tmp/arm-off"
if arm_repo "$arm_off"; then
  arm_shape="$(git -C "$arm_off" worktree list --porcelain | grep -c '^worktree ')"
  if [ "$arm_shape" = 1 ] && [ -z "$(git -C "$arm_off" config --get extensions.worktreeConfig)" ]; then
    arm_out="$(make -C "$arm_off" hooks 2>&1)"; arm_status=$?
    arm_want="$(cd "$arm_off" && pwd -P)/.git/hooks-armed"
    arm_got="$(git -C "$arm_off" config --get core.hooksPath)"
    if [ "$arm_got" = "$arm_want" ]; then
      ok "make hooks, one worktree and worktreeConfig off: core.hooksPath reads back as the armed copy"
    else
      bad "make hooks, one worktree and worktreeConfig off: core.hooksPath reads '$arm_got', want '$arm_want'"
      printf '%s\n' "$arm_out" | sed 's/^/         /'
    fi
    case "$arm_out" in
      *"hooks armed"*)
        if [ "$arm_got" = "$arm_want" ]; then ok "'hooks armed' is printed only over a config that reads back"
        else bad "'hooks armed' is printed over a config that reads '$arm_got'"; fi ;;
      *)
        if [ "$arm_status" -ne 0 ]; then ok "no 'hooks armed' and a non-zero exit: the failure is loud"
        else bad "make hooks exited 0 without printing 'hooks armed'"; fi ;;
    esac
  else
    bad "fixture (one worktree, worktreeConfig off): the repo is not the shape this case needs"
  fi
else
  bad "fixture (one worktree, worktreeConfig off): could not build the repo"
fi

# Case b: worktreeConfig on, and a linked worktree whose own config.worktree holds a stale
# core.hooksPath. The recipe must clear that stale line and leave the linked worktree reading the
# common armed copy. This guards the per-worktree cleanup, which already works.
arm_on="$tmp/arm-on"
arm_linked="$tmp/arm-on-linked"
if arm_repo "$arm_on" \
  && git -C "$arm_on" config core.repositoryformatversion 1 \
  && git -C "$arm_on" config extensions.worktreeConfig true \
  && git -C "$arm_on" worktree add -q "$arm_linked" -b arm-linked \
  && git -C "$arm_linked" config --worktree core.hooksPath "$tmp/stale-hooks"; then
  if [ "$(git -C "$arm_linked" config --worktree --get core.hooksPath)" = "$tmp/stale-hooks" ]; then
    arm_on_want="$(cd "$arm_on" && pwd -P)/.git/hooks-armed"
    on_out="$(make -C "$arm_on" hooks 2>&1)"; on_status=$?
    on_got="$(git -C "$arm_linked" config --get core.hooksPath)"
    if [ "$on_got" = "$arm_on_want" ]; then
      ok "worktreeConfig on, stale linked config: the linked worktree reads the common armed copy"
    else
      bad "worktreeConfig on, stale linked config: the linked worktree reads '$on_got', want '$arm_on_want' (exit $on_status)"
      printf '%s\n' "$on_out" | sed 's/^/         /'
    fi
  else
    bad "fixture (worktreeConfig on): the stale value did not land in the linked worktree's config"
  fi
else
  bad "fixture (worktreeConfig on): could not build the linked worktree"
fi

# Case A: worktreeConfig on, and a linked worktree whose config.worktree includes a file that sets
# a stale core.hooksPath. `--unset-all` does not remove an included value, so the stale path
# survives the cleanup. The recipe must refuse: a non-zero exit and no "hooks armed" line.
arm_inc="$tmp/arm-inc"
arm_inc_linked="$tmp/arm-inc-linked"
arm_inc_file="$tmp/arm-inc-stale.cfg"
if arm_repo "$arm_inc" \
  && git -C "$arm_inc" config core.repositoryformatversion 1 \
  && git -C "$arm_inc" config extensions.worktreeConfig true \
  && git -C "$arm_inc" worktree add -q "$arm_inc_linked" -b arm-inc-linked \
  && printf '[core]\n\thooksPath = %s\n' "$tmp/stale-hooks" > "$arm_inc_file" \
  && git -C "$arm_inc_linked" config --worktree include.path "$arm_inc_file"; then
  if [ "$(git -C "$arm_inc_linked" config --get core.hooksPath)" = "$tmp/stale-hooks" ]; then
    inc_out="$(make -C "$arm_inc" hooks 2>&1)"; inc_status=$?
    if [ "$inc_status" -ne 0 ]; then
      ok "make hooks refuses an included stale core.hooksPath: non-zero exit"
    else
      bad "make hooks exited 0 over an included stale core.hooksPath"
      printf '%s\n' "$inc_out" | sed 's/^/         /'
    fi
    case "$inc_out" in
      *"hooks armed"*) bad "make hooks printed 'hooks armed' over an included stale core.hooksPath" ;;
      *) ok "make hooks prints no 'hooks armed' over an included stale core.hooksPath" ;;
    esac
  else
    bad "fixture (included stale value): the linked worktree does not read the stale path"
  fi
else
  bad "fixture (included stale value): could not build the linked worktree"
fi

# Case B: a linked worktree that is still registered after its directory was deleted (no prune).
# That is not a disagreement with the armed copy: the recipe must still arm, exit 0, and leave the
# main tree reading the armed copy.
arm_gone="$tmp/arm-gone"
arm_gone_linked="$tmp/arm-gone-linked"
if arm_repo "$arm_gone" \
  && git -C "$arm_gone" config core.repositoryformatversion 1 \
  && git -C "$arm_gone" config extensions.worktreeConfig true \
  && git -C "$arm_gone" worktree add -q "$arm_gone_linked" -b arm-gone-linked; then
  rm -rf "$arm_gone_linked"
  arm_gone_want="$(cd "$arm_gone" && pwd -P)/.git/hooks-armed"
  gone_out="$(make -C "$arm_gone" hooks 2>&1)"; gone_status=$?
  gone_got="$(git -C "$arm_gone" config --get core.hooksPath)"
  if [ "$gone_status" -eq 0 ]; then
    ok "make hooks arms with a registered worktree whose directory is gone: exit 0"
  else
    bad "make hooks exited $gone_status with a registered worktree whose directory is gone"
    printf '%s\n' "$gone_out" | sed 's/^/         /'
  fi
  if [ "$gone_got" = "$arm_gone_want" ]; then
    ok "the main tree reads the armed copy beside a registered worktree whose directory is gone"
  else
    bad "the main tree reads '$gone_got', want '$arm_gone_want', with a deleted worktree registered"
  fi
else
  bad "fixture (deleted linked worktree): could not build the linked worktree"
fi

# Case R: the record branch (`roadmap`) has no scripts/githooks. The freshness block must skip
# there, silently: a commit prints no "No such file or directory" and exits 0. Before the fix, the
# block ran `cd scripts/githooks` in a tree without it and printed that error on every commit.
rec="$tmp/rec"
if arm_repo "$rec" && make -C "$rec" hooks >/dev/null 2>&1 \
  && git -C "$rec" checkout -q --orphan roadmap && git -C "$rec" rm -rfq . ; then
  mkdir -p "$rec/roadmap/data" && echo '{}' > "$rec/roadmap/data/step.json"
  git -C "$rec" add roadmap
  rec_out="$(git -C "$rec" commit -qm "record" 2>&1)"; rec_status=$?
  if [ "$rec_status" -eq 0 ]; then ok "a commit on a branch with no scripts/githooks succeeds"
  else bad "a commit on a branch with no scripts/githooks exited $rec_status"; printf '%s\n' "$rec_out" | sed 's/^/         /'; fi
  case "$rec_out" in
    *"No such file"*) bad "a commit on a branch with no scripts/githooks prints a false error"; printf '%s\n' "$rec_out" | sed 's/^/         /' ;;
    *) ok "a commit on a branch with no scripts/githooks prints no false error" ;;
  esac
else
  bad "fixture (record branch): could not build the repo"
fi

# A NEW CODE FILE WITH NO MAP LINE IS NAMED, AND THE COMMIT GOES THROUGH (D17). The repo is its own, on a branch, with the
# hook armed after the seed commit.
map="$tmp/maprepo"
if git init -q -b feature "$map" && mkdir -p "$map/scripts" "$map/docs/map" "$map/notes"; then
  git -C "$map" config user.email selftest@example.com
  git -C "$map" config user.name selftest
  git -C "$map" config commit.gpgsign false
  cp "$REPO_ROOT/scripts/map-added.py" "$REPO_ROOT/scripts/decision-context.py" "$map/scripts/" 2>/dev/null
  printf '{"codeExtensions": ["py"], "mapPaths": ["scripts/"]}\n' > "$map/map.config.json"
  printf -- '- `scripts/mapped.py` \xe2\x80\x94 has its line.\n' > "$map/docs/map/scripts.md"
  printf 'X = 1\n' > "$map/scripts/old.py"
  git -C "$map" add -A
  git -C "$map" commit -qm seed
  git -C "$map" config core.hooksPath "$HOOKS_DIR"
  map_commit() { map_out="$(git -C "$map" commit -qm "$1" 2>&1)"; map_status=$?; }

  printf 'X = 1\n' > "$map/scripts/fresh.py"
  git -C "$map" add scripts/fresh.py
  map_commit "a new file with no map line"
  if [ "$map_status" -eq 0 ]; then ok "a new code file with no map line does not stop the commit"
  else bad "a new code file with no map line stopped the commit"; printf '%s\n' "$map_out" | sed 's/^/         /'; fi
  case "$map_out" in
    *"docs/map/"*"scripts/fresh.py"*) ok "and the hook names the file and docs/map/" ;;
    *) bad "the hook says nothing about a new code file with no map line"; printf '%s\n' "$map_out" | sed 's/^/         /' ;;
  esac

  printf 'X = 1\n' > "$map/scripts/mapped.py"
  printf 'X = 2\n' > "$map/scripts/old.py"
  printf 'text\n' > "$map/notes/plain.py"
  git -C "$map" add -A
  map_commit "a mapped file, an edit of an unmapped one, and a file outside the map"
  if [ "$map_status" -eq 0 ] && [ -z "$map_out" ]; then
    ok "a mapped new file, an edit of an old one and a file outside mapPaths draw no note"
  else bad "the map note fired with nothing new and unmapped"; printf '%s\n' "$map_out" | sed 's/^/         /'; fi

  git -C "$map" mv scripts/old.py scripts/moved.py
  map_commit "a moved file with no map line at its new path"
  case "$map_status:$map_out" in
    0:*"scripts/moved.py"*) ok "a moved code file with no map line at its new path is named" ;;
    *) bad "a moved code file with no map line at its new path is not named"; printf '%s\n' "$map_out" | sed 's/^/         /' ;;
  esac
else
  bad "fixture (map note): could not build the repo"
fi

# Case D: the `make docs-audit` recipe, which a required CI step runs. A stand-in
# scripts/docs-audit.py ends the way the case names. Only 0 (clean) and 2 (the advisory question)
# pass. Every other end fails the target, and make names the script's own status.
aud="$tmp/audit-recipe"
if mkdir -p "$aud/scripts" && cp "$REPO_ROOT/Makefile" "$aud/" \
  && printf '%s\n' 'import os, sys' 'print("stand-in audit ran", flush=True)' \
       'end = os.environ["STAND_IN_END"]' \
       'os.kill(os.getpid(), 9) if end == "137" else sys.exit(int(end))' > "$aud/scripts/docs-audit.py"; then
  for end in 0 2 1 64 137; do
    aud_out="$(env -u MAKEFLAGS -u MFLAGS STAND_IN_END="$end" make -C "$aud" docs-audit 2>&1)"; aud_status=$?
    case "$aud_out" in
      *"stand-in audit ran"*) ;;
      *) bad "fixture (docs-audit recipe, $end): the stand-in script did not run"
         printf '%s\n' "$aud_out" | sed 's/^/         /'; continue ;;
    esac
    case "$end" in
      0|2)
        if [ "$aud_status" -eq 0 ]; then ok "make docs-audit passes when the audit ends $end"
        else bad "make docs-audit fails when the audit ends $end"; printf '%s\n' "$aud_out" | sed 's/^/         /'; fi ;;
      *)
        case "$aud_status:$aud_out" in
          0:*) bad "make docs-audit passes when the audit ends $end" ;;
          *"Error $end"*) ok "make docs-audit fails with the audit's own status $end" ;;
          *) bad "make docs-audit fails when the audit ends $end, but not with that status"
             printf '%s\n' "$aud_out" | sed 's/^/         /' ;;
        esac ;;
    esac
  done
else
  bad "fixture (docs-audit recipe): could not build the folder"
fi

echo
if [ "$fail" -eq 0 ]; then
  echo "githooks self-test: $pass passed"
  exit 0
fi
echo "githooks self-test: $fail FAILED, $pass passed"
exit 1
