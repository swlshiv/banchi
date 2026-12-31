#!/usr/bin/env bash
# `make reap-selftest` — scripts/reap.py, proved by pointing it at processes it must not kill.
# Protects: The reap command stops only processes this session started and refuses every other process.
# Governs: D18, D138
#
# WHY THIS EXISTS. The reaper's whole claim is that it can tell a process this session started
# from one it did not, and refuse the second. That claim is only worth anything if the REFUSALS
# are exercised, and a refusal cannot be exercised against this repo: the process it exists to
# protect is the owner's live capture server on :8000 over their real 1,625-card store, and
# "run the reaper at it and see" is the incident, not the test. So the fixture is a throwaway
# checkout, a throwaway sibling directory standing in for everywhere-else, and short-lived
# processes this script starts itself in their own process groups.
#
# WHY IT IS NOT IN THE GIT HOOK. D18: it writes a temp tree and it signals processes. It IS in
# `make check`, which is exactly janitor-selftest's and revert-selftest's standing.
#
# THE INCIDENTS ARE CASES HERE, NOT PROSE. A `match:<name>` where a stranger also matches, and a
# `port:PORT --confirm` where a CLIENT holds the port, are reproduced with real processes and a
# real socket rather than asserted about.
#
# WHAT IT CANNOT PROVE. Anything about the machine's real process table: every case is confined
# to the fixture. And the D138 case is proved through a `.serve/` pidfile it writes itself, so it
# proves the mechanism and not that the real supervisor writes one — `scripts/serve.py` owns
# that half and `make status` reads it.

set -uo pipefail          # NOT -e: every case must run and be scored

REAP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/reap.py"
REAP_MARK="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/reap_mark.py"
pass=0
fail=0

[ -f "$REAP" ] || { echo "no reap.py beside this script"; exit 1; }
[ -f "$REAP_MARK" ] || { echo "no reap_mark.py beside this script"; exit 1; }

# EVERY CALL BELOW THAT DOES NOT SAY OTHERWISE ASKS ABOUT CHECKOUT PLACEMENT, NEVER OWNERSHIP,
# and must not depend on who happens to be running THIS SCRIPT. `reap.py` reads
# `CLAUDE_CODE_SESSION_ID`/`CLAUDE_CODE_CHILD_SESSION`/`CLAUDE_CODE_HOST_SESSION_ID` from its
# own environment, which this script inherits from whatever session ran `make reap-selftest` —
# a subagent's own `CLAUDE_CODE_CHILD_SESSION=1` leaking through here narrowed the pre-existing
# nested-worktree case's blanket preview before this fix, and that case had nothing to do with
# ownership at all. Pinning a fixed, top-level identity here makes every PRE-EXISTING case in
# this file read exactly as it did before ownership existed, whoever launches the suite. The
# ownership section below overrides these per case, on purpose, and does not rely on this line.
export CLAUDE_CODE_SESSION_ID="reap-selftest-legacy-caller"
unset CLAUDE_CODE_CHILD_SESSION
unset CLAUDE_CODE_HOST_SESSION_ID

tmp="$(mktemp -d "${TMPDIR:-/tmp}/banchi-reap.XXXXXX")" || { echo "cannot make a temp dir"; exit 1; }
kids=""
strays=""                 # temp trees made after `tmp`, so cleanup reaches them too

# IT WAITS FOR THEM TO BE GONE, NOT MERELY SIGNALLED, and the `rm -rf` is half of how they go:
# every sleeper below watches its own script file and ends with it. A `kill` that returns is a
# signal DELIVERED, and the run that starts a second later inherits whatever has not finished
# dying — which is one of the two ways this suite's own processes reach a later run.
cleanup() {
  for k in $kids; do kill "$k" 2>/dev/null; done
  rm -rf "$tmp" $strays
  left=""
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    left=""
    for k in $kids; do alive "$k" && left="$left $k"; done
    [ -z "$left" ] && break
    sleep 0.2
  done
  for k in $left; do kill -9 "$k" 2>/dev/null; done
  return 0
}
trap cleanup EXIT

# A ZOMBIE IS DEAD. In a cloud container the first process does not collect an orphan, so a
# stopped process keeps its pid in state Z and `kill -0` still succeeds on it.
alive() {   # alive <pid> -> 0 while the process runs
  local state
  state="$(ps -o stat= -p "$1" 2>/dev/null)"
  case "$state" in ""|Z*) return 1 ;; esac
}

say()  { printf '  %-6s %s\n' "$1" "$2"; }
ok()   { pass=$((pass + 1)); say "ok" "$1"; }
bad()  { fail=$((fail + 1)); printf 'FAIL   %s\n' "$1"; }

# A process in ITS OWN process group, running a named script from a named directory, with its
# pipes on /dev/null. Every clause of that is load-bearing and janitor-selftest.sh's `spawn`
# carries the account: its own group so a killpg here can never reach this script, /dev/null so
# the command substitution is not held open by an inherited pipe, and a real script file so the
# path survives into `ps` (bash execs a lone simple command and leaves `ps` showing `sleep 300`).
spawn() {   # spawn <script-path> <cwd>
  python3 -c "
import subprocess, sys
with open('/dev/null', 'wb') as null:
    p = subprocess.Popen([sys.executable, sys.argv[1]], cwd=sys.argv[2],
                         stdin=null, stdout=null, stderr=null, start_new_session=True)
print(p.pid)
" "$1" "$2"
}

# THE SAME PROCESS, STARTED THE WAY `make server` STARTS ONE: a RELATIVE script path, with the
# checkout as the working directory. Every other process in this fixture is spawned with an
# ABSOLUTE path, which is exactly why the blanket sweep's blind spot survived thirteen mutation
# arms — `pids_under` read argv alone, and every subject it was ever shown carried an absolute
# path in argv. The Makefile does not: `$(PYTHON) server/capture_server.py`, where `$(PYTHON)`
# is `.venv/bin/python`, puts nothing absolute on the command line at all.
spawn_relative() {   # spawn_relative <script-basename> <cwd>
  python3 -c "
import subprocess, sys
with open('/dev/null', 'wb') as null:
    p = subprocess.Popen([sys.executable, sys.argv[1]], cwd=sys.argv[2],
                         stdin=null, stdout=null, stderr=null, start_new_session=True)
print(p.pid)
" "$1" "$2"
}

# THE SAME AGAIN, CARRYING ONE EXTRA ARGV WORD. `_placed_under` reads every token of a command
# line, so the arm that distinguishes a PATH from a word that merely looks like one needs a
# subject whose argv holds such a word — see the directory-token case at the foot of this file.
spawn_with_arg() {   # spawn_with_arg <script-path> <cwd> <extra-arg>
  python3 -c "
import subprocess, sys
with open('/dev/null', 'wb') as null:
    p = subprocess.Popen([sys.executable, sys.argv[1], sys.argv[3]], cwd=sys.argv[2],
                         stdin=null, stdout=null, stderr=null, start_new_session=True)
print(p.pid)
" "$1" "$2" "$3"
}

# A FIXTURE PROCESS THAT ENDS WHEN ITS OWN SCRIPT FILE IS DELETED, so `cleanup`'s `rm -rf`
# ENDS this run's processes rather than only asking them to. The leak it closes is structural
# rather than careless: `spawn` starts every child in its own session precisely so a `killpg`
# in here can never reach this script — which also means the SIGINT that stops a `make check`
# never reaches THEM either, and a run killed with -9 runs no trap at all. Under a shared name
# that survivor is the next run's stranger, which is the flake the tag above answers; this
# answers the other half, which is that it should not survive.
#
# The deadline behind it is the backstop for the -9 case, where nothing is deleted. It stays
# generous because an arm whose own subject died early fails for the wrong reason — the TAG,
# not the deadline, is what makes a survivor harmless.
sleeper() {   # sleeper <script-path>
  cat > "$1" <<'PY'
import os, sys, time
end = time.time() + 300
while time.time() < end and os.path.exists(sys.argv[0]):
    time.sleep(0.2)
PY
}


# ------------------------------------------------------------------------------- the fixture
# EVERY SCRIPT THIS FIXTURE STARTS CARRIES A PER-RUN TAG, BECAUSE `pgrep -f` IS MACHINE-WIDE.
# The reaper's `match:mine.py` resolves by running that pgrep ITSELF, across the whole machine —
# which is the whole point of it, and is correct. So a second copy of this fixture running
# anywhere else puts a live `mine.py` in a DIFFERENT checkout: a concurrent `make check` from
# another of this clone's worktrees, or a `time.sleep(300)` left behind by a run interrupted
# before its EXIT trap fired. The reaper judges that one "outside this checkout" and refuses the
# command — the reaper being right and the fixture being wrong — and the arm that fails is
# `KILLING ITS OWN PROCESS IS ALLOWED`, the one constraint this file must never break. Four
# such failures on 2026-09-11/12, against a byte-identical reap.py.
#
# THIS IS D122'S SHAPE ONE REGISTER DOWN (D157): a per-run fixture over a
# machine-wide resource. The
# suite lock answers it there by refusing to run twice at once; here the resource is the
# process table, which cannot be locked, so the fixture is made unable to collide instead.
#
# The tag is the temp directory's own mktemp suffix — unique by construction at the moment the
# directory was made — and this shell's pid. Either alone can in principle be reused by a
# leftover whose directory was swept; both together cannot.
#
# IT IS A FUNCTION AND NOT SIX STRING LITERALS, so `-- a second copy of this fixture --` below
# can build a rival's name BY THE SAME RULE rather than by hand. That is what makes the arm
# mutation-sensitive: spell a fixed name here and the rival gets the same fixed name, the reaper
# correctly calls it a stranger, and the arm goes red. An arm whose decoy is hand-named would
# keep passing over exactly the bug this file is fixing.
fixture_script() {   # fixture_script <base> <temp-dir> -> a name no other run can produce
  printf '%s-%s-%s.py' "$1" "${2##*.}" "$$"
}

mine_script="$(fixture_script mine "$tmp")"
stranger_script="$(fixture_script stranger "$tmp")"
listen_script="$(fixture_script listen "$tmp")"
client_script="$(fixture_script client "$tmp")"
inner_script="$(fixture_script inner "$tmp")"
probe_script="$(fixture_script probe "$tmp")"
relative_script="$(fixture_script relative "$tmp")"
chain_script="$(fixture_script chain "$tmp")"
nested_script="$(fixture_script nested "$tmp")"
dirtoken_script="$(fixture_script dirtoken "$tmp")"

mkdir -p "$tmp/checkout" "$tmp/elsewhere"
git -C "$tmp/checkout" init -q .
sleeper "$tmp/checkout/$mine_script"
sleeper "$tmp/elsewhere/$stranger_script"

mine="$(spawn "$tmp/checkout/$mine_script" "$tmp/checkout")"
stranger="$(spawn "$tmp/elsewhere/$stranger_script" "$tmp/elsewhere")"
kids="$mine $stranger"
sleep 1

# ------------------------------------------------- a session stops its own process, by match:
echo
echo "  -- a session may stop its own process, named by match: --"

# THE CONSTRAINT THIS FILE MUST NEVER BREAK, asked of the reaper's own resolver. A session's own
# process, named by its script, must read OURS and KILLABLE. A break in `match:` or in the
# ownership verdict shows here.
out="$(cd "$tmp/checkout" && python3 "$REAP" --explain "match:$mine_script" 2>&1)"
case "$out" in
  *"pid $mine  OURS"*KILLABLE*) ok "KILLING ITS OWN PROCESS IS ALLOWED" ;;
  *) bad "a session was refused its own process — the constraint this must not break"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# ------------------------------------------------------- incident one, through match: and --confirm
echo
echo "  -- incident 1: a match: that names a process outside this checkout --"

# THE INCIDENT WAS A PATTERN THAT REACHED A PROCESS OUTSIDE THE CHECKOUT. Named by match:, the
# stranger is judged OUTSIDE, and --confirm refuses it, says why, and leaves it running.
out="$(cd "$tmp/checkout" && python3 "$REAP" --explain "match:$stranger_script" 2>&1)"
case "$out" in
  *"pid $stranger  OUTSIDE"*) ok "REFUSED, naming the pid and where it lives: judged OUTSIDE this checkout" ;;
  *) bad "a stranger's process was not judged OUTSIDE this checkout"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
out="$(cd "$tmp/checkout" && python3 "$REAP" "match:$stranger_script" --confirm 2>&1)"
case "$out" in
  *REFUSED*"outside this checkout"*) ok "--confirm refuses it and says it is outside this checkout" ;;
  *) bad "--confirm did not refuse a stranger's process, or did not say why"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
alive "$stranger" \
  && ok "the stranger is still running" || bad "--confirm stopped a process outside this checkout"

# ------------------------------------------------- the flake: a second copy of this fixture
echo
echo "  -- a second copy of this fixture, running at the same time --"

# THE REGRESSION ARM FOR THE PER-RUN TAG, AND IT REPRODUCES THE FLAKE RATHER THAN ASSERTING
# ABOUT IT. A rival fixture is built the way a concurrent `make check` in another worktree
# builds one — its own `mktemp -d`, its own tag, its own `mine` — and left running while this
# run asks the reaper to stop ITS OWN `mine`. With the tag, the two names cannot collide and the
# match is allowed. Without it, both runs call their process `mine.py`, `pgrep -f mine.py`
# returns the rival as well, and the reaper refuses — correctly, which is the whole problem.
# This failed four times on 2026-09-11/12 against a byte-identical reap.py, and nothing in this
# file could see it: the failing arm blamed the reaper.
#
# The rival's pid is NOT added to `kids` in the usual way and then forgotten — it is, but its
# TREE goes on `strays`, because it lives outside `$tmp` and the trap would otherwise leave a
# `time.sleep(300)` behind. A leftover of exactly that kind is one of the two ways this flake
# reached a session in the first place.
rival_tmp="$(mktemp -d "${TMPDIR:-/tmp}/banchi-reap.XXXXXX")" || rival_tmp=""
if [ -z "$rival_tmp" ]; then
  bad "cannot make a second temp dir — the concurrency arm cannot be posed"
else
strays="$strays $rival_tmp"
rival_script="$(fixture_script mine "$rival_tmp")"
mkdir -p "$rival_tmp/checkout"
git -C "$rival_tmp/checkout" init -q .
sleeper "$rival_tmp/checkout/$rival_script"
rival="$(spawn "$rival_tmp/checkout/$rival_script" "$rival_tmp/checkout")"
kids="$kids $rival"
sleep 1

out="$(cd "$tmp/checkout" && python3 "$REAP" --explain "match:$mine_script" 2>&1)"
case "$out" in
  *"pid $mine  OURS"*KILLABLE*) ok "A CONCURRENT COPY OF THIS FIXTURE CANNOT REFUSE THIS RUN ITS OWN PROCESS" ;;
  *) bad "a second run of this fixture made the reaper refuse this run's own process — THE FLAKE"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# And the rival is a real, live, resolvable stranger — so the case above did not pass because
# `match:` found nothing. Together the two say the NAMES are unique, not that the reaper stopped
# looking, which is the difference between a fixture that collides and a reaper that is broken.
out="$(cd "$tmp/checkout" && python3 "$REAP" --explain "match:$rival_script" 2>&1)"
case "$out" in
  *"pid $rival  OUTSIDE"*) ok "and the rival's own process is still judged OUTSIDE, by name" ;;
  *) bad "the rival is not resolvable, so the case above proved nothing"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
fi

# --------------------------------------------------------------- a listener and its client, one port
echo
echo "  -- a listener and its client on one port --"

# `lsof` IS DECLARED IN scripts/checks.py:NEEDS AND IS NOT ASSUMED HERE. This suite runs on
# `ubuntu-latest` as well as on the owner's Mac, and a runner image without it would fail every
# case below for a reason that has nothing to do with the reaper. The skip is LOUD and counts as
# a FAILURE: a required case that did not run must never end green. Note that
# reap.py itself degrades correctly without lsof rather than opening a hole: with no working
# directory to read, a process carrying no absolute path in its argv is UNKNOWN and refused.
if ! command -v lsof >/dev/null 2>&1; then
  bad "SKIPPED, and a skipped required case is a failure: lsof is absent, so the port cases cannot be posed"
  port=""
else
# AND THE PORT IS A RESERVATION, NOT A READING, FOR THE TAG'S REASON ONE CLAUSE OVER. Probing
# whether anything is listening on a candidate and then binding it is a TOCTOU: two concurrent
# runs read the same port free, one bind wins, and the LOSER's client connects to the WINNER's
# listener. That puts three pids on one port, fails the reproduction case, and makes every case
# under it vacuous by this file's own admission. Port 0 cannot be handed to two processes, so
# the listener is asked what it was given rather than told what to take.
cat > "$tmp/checkout/$listen_script" <<PY
import os, socket, time
s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen(5); s.settimeout(1.0)
with open("$tmp/port.part", "w") as fh: fh.write(str(s.getsockname()[1]))
os.rename("$tmp/port.part", "$tmp/port")   # atomic: a reader never sees half a number
held = []
end = time.time() + 90
while time.time() < end:
    try: held.append(s.accept()[0])
    except Exception: pass
PY
listener="$(spawn "$tmp/checkout/$listen_script" "$tmp/checkout")"
kids="$kids $listener"
port=""
tries=0
while [ ! -s "$tmp/port" ] && [ "$tries" -lt 50 ]; do sleep 0.2; tries=$((tries + 1)); done
[ -s "$tmp/port" ] && port="$(cat "$tmp/port")"

if [ -z "$port" ]; then
  bad "the listener never reported a port — every port case below is now vacuous"
else
cat > "$tmp/elsewhere/$client_script" <<PY
import socket, time
c = socket.socket(); c.connect(("127.0.0.1", $port)); time.sleep(90)
PY
client="$(spawn "$tmp/elsewhere/$client_script" "$tmp/elsewhere")"; sleep 1
kids="$kids $client"

holders="$(lsof -ti tcp:$port 2>/dev/null | tr '\n' ' ')"
# `wc -w` pads its answer with leading spaces on macOS, so this is arithmetic and not a
# `case` on its output — which matched nothing and failed a case that was in fact passing.
held=$(printf '%s' "$holders" | wc -w)
if [ "$held" -eq 2 ]; then
  ok "the fixture reproduces it: 2 processes hold port $port"
else
  bad "the fixture did not reproduce a client on the port (holders: $holders) — every case below is now vacuous"
fi
fi
fi

# ------------------------------------------------------------------------ D138
echo
echo "  -- D138: the main checkout's server, even from the main checkout --"

mkdir -p "$tmp/checkout/.serve"
printf '{"pid": %s, "argv": [], "started_at": 0}\n' "$mine" > "$tmp/checkout/.serve/capture.pid"
out="$(cd "$tmp/checkout" && python3 "$REAP" --explain "pid:$mine" 2>&1)"
case "$out" in
  *MAIN*) ok "a pid in the main checkout's own pidfile is refused THOUGH IT IS UNDER THE ROOT" ;;
  *) bad "the supervisor's own child was cleared for killing from inside the main checkout"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

out="$(cd "$tmp/checkout" && python3 "$REAP" "match:$mine_script" --confirm 2>&1)"
case "$out" in
  *"main checkout's own server"*) ok "and --confirm refuses it by that reason" ;;
  *) bad "--confirm did not refuse the pidfile'd process by its D138 reason"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
alive "$mine" \
  && ok "the pidfile'd process is still running after --confirm" || bad "--confirm stopped the main checkout's own server"
rm -f "$tmp/checkout/.serve/capture.pid"

# ------------------------------------------------------- a directory that is not a workspace
echo
echo "  -- a root that would contain everything --"

# THIS IS THE HOLE THE USER-LEVEL INSTALL EXPOSED, and it could not have been found from inside
# a clone: `git rev-parse --show-toplevel` always answers there, so the fallback never ran. The
# moment a user-level hook ran the guard, it began
# firing in directories that are not repositories, and the fallback adopted the HOME DIRECTORY as
# "this checkout" — under which the owner's live capture server sits. Measured 2026-09-10: the
# exact command of incident 1, judged from `$HOME`, resolved that server to OURS.
#
# EVERY CASE HERE NEEDS A SUBJECT INSIDE THE DIRECTORY IT IS TESTING, and the first build of this
# block had none: it judged `$stranger`, which lives under the fixture's own `mktemp -d` — and on
# a Mac that is under `$TMPDIR` in `/var/folders`, not under `$HOME` and not under `/tmp`. So a
# broad root would not have claimed it either, three cases passed for the wrong reason, and three
# mutation arms survived. The processes below sit inside the directories being tested.
#
# AND `$HOME` IS FAKED RATHER THAN USED. `Path.home()` reads the environment, so the home cases
# run against a home directory inside the fixture — which is the only way to put a process under
# one without starting a process under the owner's real home directory.

mkdir -p "$tmp/home/deep"
sleeper "$tmp/home/deep/$inner_script"
inner="$(spawn "$tmp/home/deep/$inner_script" "$tmp/home/deep")"
kids="$kids $inner"
sleep 1

out="$(cd "$tmp/home/deep" && HOME="$tmp/home/deep" python3 "$REAP" --explain "pid:$inner" 2>&1)"
case "$out" in
  *OURS*) bad "the home directory was adopted as a checkout — everything under it is now ours" ;;
  *) ok "A HOME DIRECTORY IS NOT A WORKSPACE, though a process sits right inside it" ;;
esac

out="$(cd "$tmp/home" && HOME="$tmp/home/deep" python3 "$REAP" --explain "pid:$inner" 2>&1)"
case "$out" in
  *OURS*) bad "an ancestor of \$HOME was adopted, and it is on no fixed list" ;;
  *) ok "AN ANCESTOR OF \$HOME is refused wherever the home directory happens to sit" ;;
esac

# A broad directory that is on the list and is no ancestor of any home directory. `/private/tmp`
# reaches it whatever `$TMPDIR` is set to, which is why this probe is made under `/tmp` by name
# rather than beside the rest of the fixture.
probe="$(mktemp -d /tmp/banchi-reap-probe.XXXXXX)"
sleeper "$probe/$probe_script"
probe_pid="$(spawn "$probe/$probe_script" "$probe")"
kids="$kids $probe_pid"
sleep 1
out="$(cd /tmp && python3 "$REAP" --explain "pid:$probe_pid" 2>&1)"
case "$out" in
  *OURS*) bad "/tmp was adopted as a checkout, claiming everything anyone has left in it" ;;
  *) ok "NOR IS /tmp, which is on the list and is no ancestor of a home directory" ;;
esac
rm -rf "$probe"

# `/` needs no special subject: everything on the machine is under it, `$stranger` included.
out="$(cd / && python3 "$REAP" --explain "pid:$stranger" 2>&1)"
case "$out" in
  *OURS*) bad "/ was adopted as a checkout, which claims the whole machine at once" ;;
  *) ok "and neither is /" ;;
esac

# THE SAME GROUND THROUGH THE REAPER'S OWN --confirm. A run from a home directory must say WHY it
# stops nothing, rather than naming an empty checkout, and the process it holds must survive.
out="$(cd "$tmp/home/deep" && HOME="$tmp/home/deep" python3 "$REAP" "pid:$inner" --confirm 2>&1)"
case "$out" in
  *"is not a workspace"*) ok "a confirm run from a home directory says it is not a workspace" ;;
  *) bad "the refusal did not say the directory is not a workspace"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
alive "$inner" \
  && ok "and the process a home directory holds is still running" || bad "a confirm run from a home directory stopped a process"

# The fallback still has to WORK where the directory is an ordinary one, or a session outside a
# repository can never clean up after itself — which is the constraint this whole reaper is under.
out="$(cd "$tmp/elsewhere" && python3 "$REAP" --explain "pid:$stranger" 2>&1)"
case "$out" in
  *OURS*) ok "AN ORDINARY NON-REPO DIRECTORY IS STILL A WORKSPACE — cleanup survives" ;;
  *) bad "a plain directory stopped being a root, so a session outside a repo cannot clean up"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# -------------------------------------------------------------------------- the reaper
echo
echo "  -- the reaper: it kills ours and reports theirs --"

if [ -n "$port" ]; then
out="$(cd "$tmp/checkout" && python3 "$REAP" "port:$port" 2>&1)"
case "$out" in
  *would\ stop*pid\ $listener*) ok "the preview names ours and presses nothing" ;;
  *) bad "the preview did not offer to stop the listener"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
alive "$listener" && ok "and a preview really did press nothing" || bad "the preview killed something"

out="$(cd "$tmp/checkout" && python3 "$REAP" "port:$port" --confirm 2>&1)"
case "$out" in
  *REFUSED*pid\ $client*) ok "the refusal is PRINTED rather than swallowed" ;;
  *) bad "the reaper silently skipped the client — which teaches nothing"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
sleep 1
alive "$listener" && bad "our own listener survived --confirm; cleanup is now impossible" || ok "OURS WAS STOPPED — a session can still clean up after itself"
alive "$client" && ok "THE STRANGER SURVIVED --confirm" || bad "the reaper killed a process outside the checkout"
fi

out="$(cd "$tmp/checkout" && python3 "$REAP" 2>&1)"
case "$out" in
  *pid\ $mine*) ok "a bare run finds what is running under this checkout" ;;
  *) bad "a bare run did not find the process running under the checkout"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
case "$out" in
  *pid\ $stranger*) bad "a bare run reached outside the checkout" ;;
  *) ok "and reaches nothing outside it" ;;
esac

# ------------------------------------------------- a process the reaper cannot place: UNKNOWN
echo
echo "  -- UNKNOWN: no absolute path in argv and no readable cwd --"

# The stub `lsof` answers nothing, so the working directory is unreadable. `sleep` is found on
# PATH and takes no path argument, so its argv carries no absolute path either.
mkdir -p "$tmp/nolsof"
printf '#!/bin/sh\nexit 1\n' > "$tmp/nolsof/lsof"
chmod +x "$tmp/nolsof/lsof"
unplaced="$(cd "$tmp/checkout" && python3 -c "
import subprocess
with open('/dev/null', 'wb') as null:
    p = subprocess.Popen(['sleep', '120'], stdin=null, stdout=null, stderr=null,
                         start_new_session=True)
print(p.pid)
")"
kids="$kids $unplaced"
sleep 1
case "$(ps -o command= -p "$unplaced" 2>/dev/null)" in
  "") bad "the unplaceable subject is not running — this arm proves nothing" ;;
  */*) bad "the unplaceable subject carries a path in argv — this arm proves nothing" ;;
  *) ok "the subject's argv carries no absolute path" ;;
esac
out="$(cd "$tmp/checkout" && python3 "$REAP" --explain "pid:$unplaced" 2>&1)"
case "$out" in
  *"pid $unplaced  OURS"*) ok "control: with a readable cwd the same process is OURS" ;;
  *) bad "control: the subject is not OURS even with a readable cwd"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
out="$(cd "$tmp/checkout" && PATH="$tmp/nolsof:$PATH" python3 "$REAP" --explain "pid:$unplaced" 2>&1)"
case "$out" in
  *"pid $unplaced  UNKNOWN"*) ok "A PROCESS IT CANNOT PLACE IS JUDGED UNKNOWN" ;;
  *) bad "a process with no absolute path and no readable cwd was not judged UNKNOWN"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
out="$(cd "$tmp/checkout" && PATH="$tmp/nolsof:$PATH" python3 "$REAP" "pid:$unplaced" --confirm 2>&1)"
case "$out" in
  *REFUSED*"not placeable"*) ok "and --confirm refuses it, saying it is not placeable" ;;
  *) bad "--confirm did not refuse an unplaceable process, or did not say why"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
sleep 1
alive "$unplaced" && ok "and it is still running" || bad "--confirm stopped a process it could not place"

# ------------------------------------------ the bare run: a process started by a relative path
echo
echo "  -- the bare run: the shape \`make server\` actually has --"

# THE GAP THIS ARM EXISTS FOR, reproduced rather than asserted about. Reported from a worktree on
# 2026-09-12: `make dev` and `make server` both running under that checkout, and a bare
# `make reap ARGS=--confirm` stopped the Vite pair and did not list the capture server at all —
# `make reap ARGS="port:8301 --confirm"` then stopped it. npm writes its argv absolutely and the
# Makefile does not, so the two commands differed only in whether the sweep could SEE them.
#
# Nothing in this suite could catch it, because `spawn` gives every subject an absolute path.
sleeper "$tmp/checkout/$relative_script"
relative_pid="$(spawn_relative "$relative_script" "$tmp/checkout")"
kids="$kids $relative_pid"
sleep 1

# THE CASE IS NOT VACUOUS, AND THAT IS CHECKED RATHER THAN ASSUMED: if the subject's command line
# carried the checkout's path, the arm below would pass on the arm that was never broken.
relative_cmd="$(ps -o command= -p "$relative_pid" 2>/dev/null)"
case "$relative_cmd" in
  *"$tmp/checkout"*) bad "the relative subject carries an absolute path — this arm proves nothing" ;;
  "") bad "the relative subject is not running — this arm proves nothing" ;;
  *) ok "the subject names its script relatively, as the Makefile does" ;;
esac

out="$(cd "$tmp/checkout" && python3 "$REAP" 2>&1)"
case "$out" in
  *pid\ $relative_pid*) ok "A BARE RUN FINDS A PROCESS STARTED BY A RELATIVE PATH" ;;
  *) bad "the blanket sweep missed a live process under this checkout — the reported gap"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# And the same subject, named by pid, was ALWAYS found — which is what makes the miss a property
# of the RESOLVER and not of the verdict. `port:` did this in the field; `pid:` poses it with no
# socket to bind.
out="$(cd "$tmp/checkout" && python3 "$REAP" --explain "pid:$relative_pid" 2>&1)"
case "$out" in
  *OURS*) ok "and naming it directly always did — the miss was the sweep, not the verdict" ;;
  *) bad "the verdict does not place it either, so the fix is in the wrong place"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# A WORD THAT LOOKS LIKE A PATH IS NOT A PATH, which is the other half of arm two and the half
# that decides whether the sweep stays narrow. Measured on the rig on 2026-09-12: matching a token
# that merely EXISTS under the root places the bare word `server` in `make server` and in the
# shell around it — the package DIRECTORY — and with it every process merely working in the tree.
# Requiring a FILE selects the script and nothing else.
#
# The subject here stands IN the checkout (its working directory) and runs code from OUTSIDE it,
# with a directory of the checkout named in its argv. Every one of those three clauses is needed:
# without the outside script, arm one places it; without the directory word, the mutation this
# case exists for changes nothing.
mkdir -p "$tmp/checkout/pkg"
sleeper "$tmp/elsewhere/$dirtoken_script"
dirtoken_pid="$(spawn_with_arg "$tmp/elsewhere/$dirtoken_script" "$tmp/checkout" "pkg")"
kids="$kids $dirtoken_pid"
sleep 1

out="$(cd "$tmp/checkout" && python3 "$REAP" 2>&1)"
case "$out" in
  *pid\ $dirtoken_pid*) bad "A DIRECTORY NAME IN ARGV PLACED A PROCESS RUNNING SOMEBODY ELSE'S CODE"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
  *) ok "A WORD NAMING A DIRECTORY IS NOT A PATH INTO THIS CHECKOUT" ;;
esac

# The same subject with a FILE in place of the directory IS placed, or the case above would pass
# on a sweep that had simply stopped reading argv at all.
dirtoken_file_pid="$(spawn_with_arg "$tmp/elsewhere/$dirtoken_script" "$tmp/checkout" "$mine_script")"
kids="$kids $dirtoken_file_pid"
sleep 1
out="$(cd "$tmp/checkout" && python3 "$REAP" 2>&1)"
case "$out" in
  *pid\ $dirtoken_file_pid*) ok "and the very same word, naming a FILE, still places it" ;;
  *) bad "arm two reads no argv at all, so the case above proved nothing"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# ------------------------------------------------- the bare run: the session running the sweep
echo
echo "  -- the bare run: it may not stop the session running it --"

# ONCE THE SWEEP PLACES A PROCESS BY A RELATIVE PATH, ITS OWN CALLER CAN QUALIFY. An agent's
# shell carries an absolute `cd` into the checkout in its own argv, so this is reachable from the
# main checkout even before the relative arm — a bare `--confirm` there would stop the shell the
# sweep was typed into, and with it the turn and the session.
#
# The caller here is a real ancestor placed under the checkout by the relative rule, so the arm
# is posed the way the hazard occurs rather than by faking a process tree.
cat > "$tmp/checkout/$chain_script" <<CHAIN
import os, subprocess, sys
print("CALLER", os.getpid())
print(subprocess.run([sys.executable, "$REAP"], capture_output=True, text=True).stdout)
CHAIN
out="$(cd "$tmp/checkout" && python3 "$chain_script" 2>&1)"
caller="$(printf '%s' "$out" | awk '/^CALLER /{print $2; exit}')"
if [ -z "$caller" ]; then
  bad "the chain fixture did not report its pid — this arm proves nothing"
else
case "$out" in
  *would\ stop*pid\ $caller*) bad "THE SWEEP OFFERED TO STOP THE PROCESS RUNNING IT"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
  *) ok "THE SWEEP PASSES OVER ITS OWN CALLER" ;;
esac
case "$out" in
  *skipped*own\ chain*) ok "and SAYS it did, rather than omitting it in silence" ;;
  *) bad "the caller was passed over with no word — indistinguishable from not seeing it"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
# The sweep still did its job in the same breath, or "skipped everything" would pass this block.
case "$out" in
  *pid\ $relative_pid*) ok "and still found the subject it was run for" ;;
  *) bad "the chain rule swallowed the sweep's real target as well" ;;
esac
fi

# ------------------------------------------------------ the bare run: a worktree nested inside
echo
echo "  -- the bare run: another checkout of this clone, nested inside this one --"

# A LINKED WORKTREE LIVES UNDER `.claude/worktrees/` INSIDE THE MAIN CHECKOUT, so by path it is
# under the root and by every rule this project has it is a different checkout — D43 gives it its
# own store and its own ports, and `checkout_root` inside one answers with the worktree.
# Measured from the owner's main checkout on 2026-09-12: a bare sweep proposed to stop FOUR
# processes and all four were other trees' — two capture servers and a supervisor, one of the
# trees holding a live session.
git -C "$tmp/checkout" -c user.email=t@t -c user.name=t commit -q --allow-empty -m base 2>/dev/null
if ! git -C "$tmp/checkout" worktree add -q "$tmp/checkout/.wt" -b nested 2>/dev/null; then
  bad "SKIPPED, and a skipped required case is a failure: worktree add failed, so the nesting arm cannot be posed"
else
sleeper "$tmp/checkout/.wt/$nested_script"
nested_pid="$(spawn "$tmp/checkout/.wt/$nested_script" "$tmp/checkout/.wt")"
kids="$kids $nested_pid"
sleep 1

out="$(cd "$tmp/checkout" && python3 "$REAP" 2>&1)"
case "$out" in
  *would\ stop*pid\ $nested_pid*) bad "A NESTED WORKTREE'S PROCESS WAS OFFERED UP BY THE PARENT TREE"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
  *) ok "A NESTED WORKTREE IS ANOTHER CHECKOUT AND ITS PROCESSES ARE NOT SWEPT" ;;
esac
case "$out" in
  *another\ checkout\ of\ this\ clone*) ok "and the sweep names the tree it belongs to" ;;
  *) bad "it was dropped silently, which reads the same as not having been seen"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# AND THE WORKTREE'S OWN SESSION CAN STILL REAP IT, or this rule has traded one leak for another.
out="$(cd "$tmp/checkout/.wt" && python3 "$REAP" 2>&1)"
case "$out" in
  *would\ stop*pid\ $nested_pid*) ok "THE WORKTREE ITSELF STILL SWEEPS IT — no new orphan class" ;;
  *) bad "the worktree cannot reap its own process, which is a worse leak than the one fixed"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac

# NAMING IT DOES NOT MAKE IT THIS CHECKOUT'S. From the main tree, `pid:` and `match:` with --confirm
# refuse a nested worktree's server. Each form gets its own process, because a wrong verdict kills it.
# The third runs a script of the MAIN tree with the worktree as its directory: any one of its paths
# inside a nested tree places it there.
named_script="$(fixture_script bypid "$tmp")"
matched_script="$(fixture_script bymatch "$tmp")"
borrowed_script="$(fixture_script borrowed "$tmp")"
sleeper "$tmp/checkout/.wt/$named_script"
sleeper "$tmp/checkout/.wt/$matched_script"
sleeper "$tmp/checkout/$borrowed_script"
named_pid="$(spawn "$tmp/checkout/.wt/$named_script" "$tmp/checkout/.wt")"
matched_pid="$(spawn "$tmp/checkout/.wt/$matched_script" "$tmp/checkout/.wt")"
borrowed_pid="$(spawn "$tmp/checkout/$borrowed_script" "$tmp/checkout/.wt")"
kids="$kids $named_pid $matched_pid $borrowed_pid"
sleep 1

refused_from_main() {   # refused_from_main <what> <target> <pid>
  local out
  out="$(cd "$tmp/checkout" && python3 "$REAP" "$2" --confirm 2>&1)"
  sleep 1
  alive "$3" && ok "$1: a nested worktree's process survives a named stop from the main tree" \
    || bad "$1: a named stop from the main tree STOPPED a nested worktree's process"
  case "$out" in
    *REFUSED*pid\ $3\ *) ok "$1: and it is refused out loud" ;;
    *) bad "$1: the named stop did not refuse it"
       printf '%s\n' "$out" | sed 's/^/         /' ;;
  esac
}
refused_from_main "pid:" "pid:$named_pid" "$named_pid"
refused_from_main "match:" "match:$matched_script" "$matched_pid"
refused_from_main "a main-tree script run inside the worktree" "pid:$borrowed_pid" "$borrowed_pid"

out="$(cd "$tmp/checkout/.wt" && python3 "$REAP" "pid:$nested_pid" --confirm 2>&1)"
sleep 1
alive "$nested_pid" \
  && bad "control: the worktree could not stop its own process by name" \
  || ok "control: the worktree stops its own process by name"
# The later sections run with none of these alive.
kill "$named_pid" "$matched_pid" "$borrowed_pid" 2>/dev/null
fi

# --------------------------------------------------------------- ownership: whose, not only where
echo
echo "  -- ownership: two sessions can stand in one checkout (D305) --"

# THE 2026-09-27 INCIDENT ITSELF: a wandering session's checkout is another session's, and a
# bare blanket sweep must not clear what it finds there merely because none of it is tagged yet.
# `mark_owner` writes exactly what `scripts/reap_mark.py` writes, by hand, because these fixture
# processes are `sleeper.py` under `spawn` rather than a real Makefile launcher — that mechanism
# is proved separately, below, on its own real child process.
mark_owner() {   # mark_owner <pid> <owner>
  # REUSES `write_mark`, so the recorded `startedAt` is the fixture pid's REAL process-start
  # time — the same reading `reap.py` will check it against — rather than a second, divergent
  # computation of the same fact by hand. A placeholder value here would read as a STALE mark
  # under the review's own fix and fail every case below for the wrong reason.
  python3 -c "
import json, sys
sys.path.insert(0, '$(dirname "$REAP_MARK")')
import reap_mark
reap_mark.write_mark('$tmp/checkout', $1, 'test')
marker = '$tmp/checkout/.serve/owners/$1.json'
record = json.load(open(marker))
record['owner'] = '$2'
json.dump(record, open(marker, 'w'))
"
}

a_mine_script="$(fixture_script amine "$tmp")"
a_other_script="$(fixture_script aother "$tmp")"
a_none_script="$(fixture_script anone "$tmp")"
sleeper "$tmp/checkout/$a_mine_script"
sleeper "$tmp/checkout/$a_other_script"
sleeper "$tmp/checkout/$a_none_script"
a_mine="$(spawn "$tmp/checkout/$a_mine_script" "$tmp/checkout")"
a_other="$(spawn "$tmp/checkout/$a_other_script" "$tmp/checkout")"
a_none="$(spawn "$tmp/checkout/$a_none_script" "$tmp/checkout")"
kids="$kids $a_mine $a_other $a_none"
mark_owner "$a_mine" "SESSION-MINE"
mark_owner "$a_other" "SESSION-OTHER"
# $a_none gets no mark at all — untagged, the state every pre-existing process is in.

# (a) A SUBAGENT'S BLANKET SWEEP STOPS ITS OWN TAG.
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-MINE \
       python3 "$REAP" --confirm 2>&1)"
alive "$a_mine" && bad "(a) a subagent's own-tagged process survived --confirm" \
                              || ok "(a) --confirm stopped the process tagged with the caller's own id"

# (b) THE SAME SWEEP LISTS, BUT NEVER STOPS, ANOTHER SESSION'S TAG.
alive "$a_other" && ok "(b) another session's tagged process survived the sweep" \
                               || bad "(b) a SUBAGENT'S SWEEP KILLED ANOTHER SESSION'S PROCESS"
case "$out" in
  *owned\ by\ another\ session*) ok "(b) and the refusal names it as owned by another session" ;;
  *) bad "(b) the refusal did not say why, which reads the same as not having been seen" ;;
esac

# (c) THE SAME SWEEP LISTS, BUT NEVER STOPS, AN UNTAGGED PROCESS.
alive "$a_none" && ok "(c) an untagged process survived a subagent's blanket sweep" \
                              || bad "(c) A SUBAGENT'S BLANKET SWEEP KILLED AN UNTAGGED PROCESS"
case "$out" in
  *untagged*) ok "(c) and the refusal says untagged, not merely REFUSED" ;;
  *) bad "(c) the untagged refusal gave no reason" ;;
esac

# THE COORDINATOR'S OWN CASE: THE ORCHESTRATOR'S BARE --confirm IS D127'S ORIGINAL SWEEP,
# UNNARROWED. Read with no CLAUDE_CODE_CHILD_SESSION and no CLAUDE_CODE_HOST_SESSION_ID, this
# is the top-level session a person drives, and it must still clear both survivors above —
# an untagged process AND one tagged to another session — exactly as it did before this file
# ever read a tag.
out="$(cd "$tmp/checkout" && env -u CLAUDE_CODE_CHILD_SESSION -u CLAUDE_CODE_HOST_SESSION_ID \
       CLAUDE_CODE_SESSION_ID=SESSION-MINE python3 "$REAP" --confirm 2>&1)"
alive "$a_none" \
  && bad "THE ORCHESTRATOR'S BLANKET SWEEP LEFT AN UNTAGGED PROCESS RUNNING" \
  || ok "the orchestrator's blanket sweep stops an untagged process — D127's sweep, unnarrowed"
alive "$a_other" \
  && bad "the orchestrator's blanket sweep left another session's process running" \
  || ok "and stops one tagged to another session too — no ownership check at all in this case"

# (d) THE CALLER'S OWN CHAIN IS NEVER STOPPED — proved already above under "the bare run: it
# may not stop the session running it", and unaffected by ownership: that skip fires before
# `_ownership_verdict` is ever asked. Re-asserted here so this section stands on its own.
cat > "$tmp/checkout/$chain_script" <<CHAINOWN
import os, subprocess, sys
print("CALLER", os.getpid())
env = dict(os.environ)
env["CLAUDE_CODE_CHILD_SESSION"] = "1"
env["CLAUDE_CODE_SESSION_ID"] = "SESSION-MINE"
print(subprocess.run([sys.executable, "$REAP", "--confirm"], capture_output=True, text=True,
                      env=env).stdout)
CHAINOWN
out="$(cd "$tmp/checkout" && python3 "$chain_script" 2>&1)"
caller="$(printf '%s' "$out" | awk '/^CALLER /{print $2; exit}')"
if [ -z "$caller" ]; then
  bad "(d) the chain fixture did not report its pid — this arm proves nothing"
else
case "$out" in
  *stopped*pid\ $caller*) bad "(d) A SUBAGENT'S OWN --confirm STOPPED THE SESSION RUNNING IT" ;;
  *) ok "(d) a subagent's own blanket --confirm never stops the caller's own chain" ;;
esac
fi

# EXPLICIT TARGETING STILL PROTECTS ANOTHER SESSION'S TAG, orchestrator or subagent alike —
# naming a pid on purpose does not un-own it.
c_other_script="$(fixture_script cother "$tmp")"
sleeper "$tmp/checkout/$c_other_script"
c_other="$(spawn "$tmp/checkout/$c_other_script" "$tmp/checkout")"
kids="$kids $c_other"
mark_owner "$c_other" "SESSION-OTHER"
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-MINE \
       python3 "$REAP" "pid:$c_other" --confirm 2>&1)"
alive "$c_other" \
  && ok "an EXPLICIT pid: naming another session's tagged process still refuses it" \
  || bad "EXPLICIT TARGETING KILLED ANOTHER SESSION'S PROCESS"

# EXPLICIT TARGETING OF AN UNTAGGED PROCESS IS STILL ALLOWED, even for a subagent — the same
# judgement `pid:`/`port:`/`match:` already stood for before ownership existed.
d_none_script="$(fixture_script dnone "$tmp")"
sleeper "$tmp/checkout/$d_none_script"
d_none="$(spawn "$tmp/checkout/$d_none_script" "$tmp/checkout")"
kids="$kids $d_none"
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-MINE \
       python3 "$REAP" "pid:$d_none" --confirm 2>&1)"
alive "$d_none" \
  && bad "a subagent could not explicitly stop its own untagged, explicitly named process" \
  || ok "explicit pid: still takes an untagged process, even for a subagent"

# --------------------------------------------------------- the mark itself: mark; exec, one pid
echo
echo "  -- the mark: one shell line, and the pid it records is the pid that answers after --"

# THIS IS THE MECHANISM EVERY LAUNCHER USES, PROVED DIRECTLY RATHER THAN ONLY THROUGH THEM.
# `reap_mark.py`'s own `os.getppid()` names the ONE shell running this whole recipe line, and
# `exec` replaces that shell with the real command WITHOUT CHANGING ITS PID — so the pid the
# mark records is the pid the real, long-running process answers to a moment later.
mark_line_script="$(fixture_script markline "$tmp")"
sleeper "$tmp/checkout/$mark_line_script"
# /dev/null on all three, the same reason `spawn` above gives: a real subprocess.Popen child
# with no explicit redirect INHERITS this python process's own stdout, which is the write end
# of the pipe `$(...)` is reading from — so a long-lived grandchild that never closes it holds
# this whole command substitution open long after `print(p.pid)` would otherwise have returned.
mark_line="$(cd "$tmp/checkout" && CLAUDE_CODE_SESSION_ID=SESSION-MARKLINE python3 -c "
import subprocess, sys
with open('/dev/null', 'wb') as null:
    p = subprocess.Popen(['sh', '-c', 'python3 \"$REAP_MARK\" test; exec \"$(command -v python3)\" \"$mark_line_script\"'],
                          stdin=null, stdout=null, stderr=null, start_new_session=True)
print(p.pid)
")"
kids="$kids $mark_line"
# A BOUNDED WAIT FOR THE MARK FILE, NOT A WAITER LOOP OVER A LONG-RUNNING COMMAND. `Popen`
# returns the moment `fork()` succeeds, before the shell it started has even reached
# `reap_mark.py`'s own write — so reading the mark on the very next line is a real race, and
# this is `cleanup()`'s own bounded-retry shape (a fixed, short deadline), not the open-ended
# poll `BANCHI_WAIT` refuses.
mark_json="$tmp/checkout/.serve/owners/$mark_line.json"
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  [ -s "$mark_json" ] && break
  sleep 0.1
done
recorded="$(cat "$mark_json" 2>/dev/null)"
case "$recorded" in
  *"\"pid\": $mark_line"*"\"owner\": \"SESSION-MARKLINE\""*) \
    ok "the mark names the SAME pid the real process now answers to, after exec" ;;
  *) bad "the mark did not record the post-exec pid, or the wrong owner"
     printf '%s\n' "${recorded:-<no mark file written>}" | sed 's/^/         /' ;;
esac
# THE SECOND CHECK MUST NOT PASS FOR THE WRONG REASON. An untagged pid can ALSO be stopped by an
# explicit `pid:`, so stopping it here proves nothing about the mark specifically unless the
# reason named is ownership, not "untagged, named explicitly" masking a mark that was never read.
explain="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-MARKLINE \
           python3 "$REAP" --explain "pid:$mark_line" 2>&1)"
case "$explain" in
  *"started by this session"*) ok "reap.py reads the mark back as this session's own" ;;
  *) bad "reap.py did not credit the mark to the marking session"
     printf '%s\n' "$explain" | sed 's/^/         /' ;;
esac
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-MARKLINE \
       python3 "$REAP" "pid:$mark_line" --confirm 2>&1)"
alive "$mark_line" \
  && bad "the marking session could not stop the process its own mark named" \
  || ok "and the marking session can stop the process its own mark named"

# --------------------------------------------------- the detach-then-exit shape (`make up`)
echo
echo "  -- the detach-then-exit shape: a mark on the wrapper is not a mark on the server --"

# THE 2026-09-27 REVIEW'S OWN FINDING, REPRODUCED. `scripts/serve.py:do_up` Popens a DETACHED
# supervisor (`start_new_session=True`) and returns within about a second — D138's own design.
# The shell `scripts/reap_mark.py up; exec ...` marks IS that short-lived wrapper, never the
# supervisor it orphans. `detach_wrapper.py` here plays `do_up`'s exact part: it starts a
# detached child and exits at once, which is the shape neither `spawn` nor `sleeper` above ever
# poses — every other fixture in this file marks or is marked as the same long-lived process.
cat > "$tmp/checkout/detach_wrapper.py" <<'PY'
import subprocess, sys
with open('/dev/null', 'wb') as null:
    p = subprocess.Popen([sys.executable, sys.argv[1]], stdin=null, stdout=null, stderr=null,
                          start_new_session=True)
print(p.pid)
PY
detach_target="$(fixture_script detach "$tmp")"
sleeper "$tmp/checkout/$detach_target"

# THE BUG, SHOWN RED ON THE SHAPE `make up` HAD BEFORE THIS REVIEW: mark the wrapper (the CLI's
# own `os.getppid()` path, exactly what the old Makefile line did), then `exec` into the
# detaching wrapper, which returns almost at once. By the time anything reads the mark, its pid
# is a corpse and the real server is unreachable from it.
detach_child="$(cd "$tmp/checkout" && sh -c "python3 '$REAP_MARK' up; exec python3 detach_wrapper.py '$detach_target'")"
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-DETACH \
       python3 "$REAP" --explain "pid:$detach_child" 2>&1)"
kids="$kids $detach_child"
case "$out" in
  *"started by this session"*) bad "MARKING THE WRAPPER CREDITED THE DETACHED CHILD — this arm proves nothing"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
  *) ok "RED, AS THE REVIEW FOUND IT: marking the wrapper does not reach the detached child" ;;
esac

# THE FIX: `serve.py:do_up` now calls `reap_mark.write_mark` DIRECTLY on the real `Popen`
# result, the moment it has that pid — never on `os.getppid()`. Posed here the same way, one
# level up: a fresh wrapper that marks the CHILD's pid before it returns.
detach_target2="$(fixture_script detach2 "$tmp")"
sleeper "$tmp/checkout/$detach_target2"
detach_child2="$(cd "$tmp/checkout" && CLAUDE_CODE_SESSION_ID=SESSION-DETACH python3 -c "
import subprocess, sys
sys.path.insert(0, '$(dirname "$REAP_MARK")')
import reap_mark
with open('/dev/null', 'wb') as null:
    p = subprocess.Popen([sys.executable, '$detach_target2'], stdin=null, stdout=null,
                          stderr=null, start_new_session=True)
reap_mark.write_mark('.', p.pid, 'up')
print(p.pid)
")"
kids="$kids $detach_child2"
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-DETACH \
       python3 "$REAP" --explain "pid:$detach_child2" 2>&1)"
case "$out" in
  *"started by this session"*) ok "THE FIX: marking the real Popen'd child survives the wrapper's own exit" ;;
  *) bad "marking the child directly still did not credit it — the fix itself is broken"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
esac
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-DETACH \
       python3 "$REAP" --confirm 2>&1)"
alive "$detach_child2" \
  && bad "a subagent's bare --confirm still could not stop the server it had just started" \
  || ok "and a subagent's bare --confirm can now stop the server make up just started"

# ------------------------------------------------------- a stale mark on a live, unrelated pid
echo
echo "  -- a stale mark: a reused pid must not inherit a dead process's tag --"

# THE SECOND FINDING: `os.kill(pid, 0)` alone cannot tell TODAY'S occupant of a pid from the one
# a mark was written about. A live fixture process here stands in for that reused pid, and the
# mark beside it carries a `startedAt` that cannot be its own — the shape a stale mark left
# over from an exited process would have the instant the OS hands its old number to something
# new and unrelated.
stale_script="$(fixture_script stale "$tmp")"
sleeper "$tmp/checkout/$stale_script"
stale_pid="$(spawn "$tmp/checkout/$stale_script" "$tmp/checkout")"
kids="$kids $stale_pid"
mkdir -p "$tmp/checkout/.serve/owners"
printf '{"pid": %s, "owner": "SESSION-STALE", "label": "stale", "startedAt": 1000000000}' \
  "$stale_pid" > "$tmp/checkout/.serve/owners/$stale_pid.json"
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-STALE \
       python3 "$REAP" --explain "pid:$stale_pid" 2>&1)"
case "$out" in
  *"started by this session"*) bad "A STALE MARK ON A LIVE, UNRELATED PID WAS TRUSTED"
     printf '%s\n' "$out" | sed 's/^/         /' ;;
  *) ok "a mark whose recorded start time does not match the live pid's own is not trusted" ;;
esac
[ -f "$tmp/checkout/.serve/owners/$stale_pid.json" ] \
  && bad "the stale mark file was left behind for the next read to trip over again" \
  || ok "and the stale mark is deleted on the read that finds it, not left to rot"
# The stale mark is gone now, so this pid reads exactly like any other untagged process —
# naming it explicitly is still allowed (the ordinary untagged-explicit rule), on no strength
# of the tag that was just refused.
out="$(cd "$tmp/checkout" && CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_CODE_SESSION_ID=SESSION-STALE \
       python3 "$REAP" "pid:$stale_pid" --confirm 2>&1)"
alive "$stale_pid" \
  && bad "an untagged process (its stale mark already gone) survived an explicit pid:" \
  || ok "and it is still reachable by naming it explicitly, as any untagged process is"

echo
echo "  an unknown flag exits 2"
(cd "$tmp/checkout" && python3 "$REAP" --bogus >/dev/null 2>&1 </dev/null)
[ $? -eq 2 ] && ok "an unknown flag exits 2" || bad "an unknown flag did not exit 2"

echo
if [ "$fail" -eq 0 ]; then
  echo "reap self-test: $pass passed"
  exit 0
fi
echo "reap self-test: $fail FAILED, $pass passed"
exit 1
