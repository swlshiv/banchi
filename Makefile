# BANCHI
#
# Empty targets exit 1. A target that exits 0 with nothing to run is a lie the rest of
# the project would be built on top of — `make check` green means every check ran.

.DEFAULT_GOAL := help
.PHONY: map-check map-check-selftest help status restart-now map explain harness harness-1 harness-2 harness-3 harness-part check cid-selftest pricearchive-selftest archive-review-selftest holdings-selftest rosterholdings-selftest identity-checks-selftest price-postings-selftest product-history-selftest sku-number-contradictions-selftest cid-audit ignore-check docs-audit map-fix tests-page orient serve-scope serve-scope-selftest guard-scope guard-scope-selftest tests-for tests-for-selftest audit-self-test verdict-selftest githooks-selftest merge revert-guard revert-selftest decisions-selftest debts-selftest gates-selftest port-agreement set-hint-agreement readiness-agreement mutate-anchors mutate-guards screen-freshness screen-freshness-selftest sigil-check suite-lock-selftest browser-scope-selftest browser-scope-shard-selftest js-breakpoints-selftest subagent-override-selftest janitor-agent audit-history dev server screenshot shoot design-check design-check-quiet long-sitting lint pytypes typecheck unit venv launch-config worktree-setup worktree-create-selftest session-teardown-selftest hooks up down launch-agent demo demo-photos demo-mirror demo-mirror-agent price-refresh price-refresh-agent backup backup-agent demo-mirror-daily-selftest demo-mirror-daily-photos-selftest demo-mirror-install demo-mirror-rebuild demo-histories demo-seed demo-record demo-static demo-preview catalog-refresh catalog-index catalog-index-selftest catalog-mirror css-var-check css-var-check-selftest hand-search-selftest token-literal-check token-literal-check-selftest kit-adoption kit-adoption-selftest text-density port-slots-selftest offenders-prune offenders-prune-selftest match-selftest readiness-agreement-selftest error-words-selftest d240-tolerance-selftest demo-record-selftest demo-record-resume-selftest demo-record-walkplan-selftest pricehistory-cache-selftest pricehistory-offline-selftest repair-born-game-selftest stockimages-cache-selftest sku-name-contradictions-selftest pipeline-trends-archive-ids-selftest session-cookie-selftest

# Prefer the venv if it exists, so `make harness` works without anyone remembering to
# activate anything. Falls back to system python3, which still runs T2-T5 — T1 needs the
# anthropic SDK and T6 needs Pillow + numpy, and each reports the missing dependency as a
# FAILURE rather than crashing or, worse, skipping. A skipped test must not read as a pass.
PYTHON := $(shell [ -x .venv/bin/python ] && echo .venv/bin/python || echo python3)

# A PATH GATE SKIPS ITS SELF-TEST ON EXACTLY THIS EXIT CODE AND ON NOTHING ELSE. The classifiers
# (`scripts/guard-scope.py`, `scripts/serve-scope.py`) answer 0 to run and 3 to skip. A crash, a
# missing interpreter or a traceback exits 1 or 2 or 127, and that must RUN the test: a gate
# that fails open cannot skip on an error. `guard-scope-selftest` reads every gated recipe
# against this line, and against the classifier's own skip code.
SKIP_CODE := 3

# Every app/ target needs its dependencies on disk first. Named as a fix rather than run
# automatically: an implicit install hides a slow, network-touching step inside a target
# that is supposed to serve, typecheck or assert — and the first time it matters is the
# first time someone clones this repo, which is exactly when a silent 80 MB download is
# least welcome.
NPM_GUARD = @[ -d app/node_modules ] || { \
	echo "app/ dependencies are not installed."; \
	echo "  Fix: npm --prefix app install"; \
	exit 1; }

# A LINKED CHECKOUT CLAIMS ITS OWN PORT SLOT BEFORE IT SERVES OR TESTS
# (D261). A hash into 300 slots put two live
# worktrees on one port. The claim records one slot per checkout in ~/.banchi/port-slots.json,
# and server/ports.py and app/devPort.ts read it. The primary checkout claims nothing. It fails
# open and says so: the ports then fall back to the hash, and app/checkoutIdentity.ts still
# refuses a test run against another checkout's server.
# `.claude/launch.json` names a port too, so `scripts/launch-config.py` claims BEFORE it writes
# that file. `make launch-config`, `make venv` and `make worktree-setup` reach the claim
# through it, and so does the SessionStart hook. A file written from the hash port before a
# claim moved the tree would open ANOTHER tree's server in the Browser pane.
PORT_CLAIM = @python3 scripts/port-slots.py claim --quiet

# `venv` is already idempotent — the venv module tolerates an existing dir and pip happily
# reinstalls — so the gap was never the install, it was that nothing said to re-run it.
# Measured 2026-08-31: this worktree's .venv was built 2026-08-30 13:39, zxing-cpp was
# pinned into requirements.txt at 17:32 the same day, and the first symptom was a bare
# `ModuleNotFoundError` three stack frames into T8 with no venv in the trace at all — the
# same shape T2-T5's fallback-to-system-python3 is deliberately allowed to hit (see PYTHON
# above), except this venv existed and was simply stale, which that design never covered.
# Passes when there is no venv at all (falls through to system python3, unchanged) or when
# the stamp `venv` writes on a successful install is not older than requirements.txt.
VENV_GUARD = @[ ! -x .venv/bin/python ] || [ -f .venv/.deps-stamp -a ! requirements.txt -nt .venv/.deps-stamp ] || { \
	echo "requirements.txt has changed since this .venv was last installed into."; \
	echo "  Fix: make venv"; \
	exit 1; }

# ruff (D82) is a requirements.txt entry, not a system binary — same reasoning as NPM_GUARD:
# a lint target that silently no-ops without it would let `make check` go green having
# checked nothing.
MYPY_GUARD = @$(PYTHON) -m mypy --version >/dev/null 2>&1 || { \
	echo "mypy is not installed in $(PYTHON)."; \
	echo "  Fix: make venv"; \
	exit 1; }

RUFF_GUARD = @$(PYTHON) -m ruff --version >/dev/null 2>&1 || { \
	echo "ruff is not installed in $(PYTHON)."; \
	echo "  Fix: make venv"; \
	exit 1; }

# ONE SOURCE: the comment directly above each target's rule (token-budget audit,
# 2026-09-27, Q1). This used to be a second, hand-typed ~22 KB copy of every target's
# purpose, and CLAUDE.md's Commands section carried a third; the three had already
# drifted. `scripts/make-help.py` renders this one, so there is one place to edit a
# target's description. `make help ARGS=<target>` prints one target's whole comment, so a
# fact that matters to a caller belongs in that comment. `make docs-audit`'s `commands roster`
# row fails a target with no comment, a `make check` member or an allow-list entry.
# python3, not $(PYTHON): a step-away tool that needs `make venv` first is not a
# step-away tool. Same rule as `status`, `map`, `explain` and `docs-audit`.
help:
	@python3 scripts/make-help.py $(ARGS)

# `.venv` + requirements.txt. Idempotent — safe to re-run whenever
# requirements.txt changes (VENV_GUARD is what notices and asks for the re-run).
# It drops `.venv/.requirements-digest`, so the next session start records it (`scripts/venv-files.py`) with no install.
# VENV_PYTHON is the interpreter a fresh .venv is built from (3.12, owner's ruling 2026-09-28).
VENV_PYTHON ?= python3.12
venv: launch-config
	@rm -f .venv/.requirements-digest
	@$(VENV_PYTHON) -m venv .venv
	@.venv/bin/python -m pip install --quiet --upgrade pip
	@.venv/bin/python -m pip install --quiet -r requirements.txt
	@touch .venv/.deps-stamp
	@echo "venv ready: $$(.venv/bin/python -V)"
	@echo "T1 also needs ANTHROPIC_API_KEY in the environment."

# `.claude/launch.json` NAMES A PORT, AND D43 MADE THE PORT PER CHECKOUT — so the file
# cannot be tracked and correct at the same time. It was tracked at a hardcoded 5173, which
# is right in the main tree and wrong in every linked worktree, and wrong in the exact shape
# D43 exists to prevent: the Browser pane would start THIS tree's dev server and then open a
# tab on 5173, which is either dead or is the MAIN TREE'S server. A worktree silently
# previewing main is the same fault `app/devPort.ts` was written to close, reached through
# the one file that change did not touch.
#
# So it is gitignored and written here, from `server/ports.py` — the same derivation Vite and
# Playwright read, so all three cannot disagree. Written by `venv`, which is already the
# documented first step in a fresh clone and is what `worktree-setup` calls; standalone as
# well, because the port follows the PATH and a renamed worktree needs it again.
#
# stdlib only, and it writes JSON through `json.dump` rather than a here-doc: a hand-built
# brace in a Makefile recipe is one escaping mistake away from a file the harness cannot
# parse, and the failure would present as "the preview does not work" rather than as a
# syntax error.
# FORCES, because somebody typed it. The conservative half — write an absent or stale file,
# never touch a hand-edited one — is `--if-needed`, and scripts/worktree-guard.sh is what
# calls it, on every session start, which is what makes a fresh worktree correct without
# anybody remembering this target exists.
launch-config:
	@$(PYTHON) scripts/launch-config.py

# A GIT WORKTREE GETS THE TRACKED FILES AND NOTHING ELSE, which is the whole of the problem
# this target exists for. Three things `make harness` needs are gitignored by deliberate
# decision and therefore do not travel: `.venv/` (D15's requirements are installed, not
# committed), `harness/.cache/` (T1's banked responses), and `.env` (the key). A fresh
# worktree fails T1, T6 and T7 on day one, and none of the three failures says "you are in
# a worktree" — T6 says `No module named 'numpy'` and T7 raises an AttributeError from
# deep inside a fixture. Measured 2026-08-29: that is exactly how it presented, and it cost
# a session to diagnose from those symptoms.
#
# THE CACHE IS THE ONE THAT MATTERS, and it is not a convenience. Without it T1's cache
# lookup misses, and a miss used to mean a fresh submission of ~150 images — under the Stop
# hook, at the end of every turn. `harness/tests/t1_id_eval.py` now refuses that outright,
# so the failure is loud and free rather than silent and billed; this target is what makes
# the refusal easy to answer instead of merely correct.
#
# THE CACHE IS COPIED AND THE IMAGES ARE SYMLINKED, and the split is not arbitrary. A
# shared cache would let a `BANCHI_RERUN_T1=1` in either tree rewrite what the other
# scores against, and the two trees are meant to be able to disagree — that is why one is
# a worktree. It is 90 KB, so copying costs nothing. The eval images are 133 MB and are
# immutable: `fixtures.load` only ever adds a missing file keyed by card id, so sharing
# them cannot make two trees score differently. Without them T1 still passes — by
# downloading 151 images from pokemontcg.io, which is slow, rate-limited without a key,
# and fails outright offline.
#
# `make worktree-setup` copies no secret. `.env` reaches each Claude Code worktree through
# `.worktreeinclude` instead, with `.claude/settings.local.json`.
# T1 does not need it once the cache is warm.
# The setup itself is the shared `session-setup` command of claude-settings, from the steps
# `.session-setup.json` names. `run --wait` returns with every step complete, and fails when one
# does not. `make venv` follows it, never beside its `venv` step, and installs a changed
# requirements.txt into a tree that had its `.venv` already. A step's text stays in its log, so
# the harness step runs once more and says on the terminal which source is missing.
worktree-setup:
	@[ -x "$$HOME/.claude/bin/session-setup" ] || { \
		echo "make worktree-setup needs ~/.claude/bin/session-setup, from claude-settings, and it is not on this machine."; \
		exit 1; }
	@common="$$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || git rev-parse --git-common-dir)"; \
	case "$$common" in /*) ;; *) common="$$(cd "$$common" && pwd)" ;; esac; \
	main="$$(dirname "$$common")"; \
	here="$$(pwd)"; \
	if [ "$$main" = "$$here" ]; then \
		echo "This IS the main working tree — nothing to copy into it."; \
		echo "  Fix: make venv"; \
		exit 1; \
	fi
	@"$$HOME/.claude/bin/session-setup" run --wait --tree "$(CURDIR)"
	@$(MAKE) --no-print-directory venv
	@bash scripts/harness-files.sh
	@echo "worktree ready. \`make harness\` should now be green without spending anything."

# Arms the hooks from scripts/githooks/. Once per clone. core.hooksPath is LOCAL config — it lives in .git/config, which is never pushed. So a fresh
# clone carries scripts/githooks/pre-commit as a tracked file with NOTHING POINTING AT IT, and
# CLAUDE.md's bearer-instrument rule is unenforced on the first commit. It fails silently,
# which is the only way an opsec rule can fail badly: nothing is printed, nothing exits 1, and
# the commit that leaks a live code looks exactly like every commit before it.
#
# This is the one setup step that cannot itself be committed. In a cloud session
# `scripts/worktree-guard.sh` runs it at start. On the owner's Mac a person runs it, and
# `make status` reports the unarmed state instead, which is why that target grew a Git hooks
# line. Idempotent: running it on an armed clone is free.
#
# The chmod is not padding. git skips a non-executable hook WITHOUT A WORD, so a correct
# hooksPath over a non-executable file is the same silent failure by another route.
# THE HOOKS ARE INSTALLED INTO THE GIT COMMON DIR, NOT POINTED AT IN A WORKING TREE.
#
# D42 first pointed core.hooksPath at the MAIN worktree's scripts/githooks, on the argument
# that one absolute path then governs every worktree of the clone whatever commit each sits
# on. That argument was right about worktrees and wrong about the main checkout, and it was
# falsified within the hour: the moment D42 landed on main, the main checkout was sitting on
# another session's WIP branch that predated it, so the directory git actually read held one
# hook out of three. THE GUARD WAS ARMED AT ZERO AND NOTHING SAID SO — which is the silent
# failure this repo refuses everywhere else, reproduced by the fix for it.
#
# A working tree is the wrong home for this because its contents are a function of somebody
# else's checkout. `.git` is not: it is per-clone, shared by every worktree, and no branch
# can empty it. So `make hooks` COPIES the tracked hooks there and aims the config at the
# copy — the install pattern husky and pre-commit both use, for this reason.
#
# WHAT IS GIVEN UP, NAMED RATHER THAN DESIGNED AWAY: the copy can go stale. Editing
# scripts/githooks does not change what git runs until this target is run again. There is no
# check that closes this without lying — the tracked file legitimately differs between
# branches, so "installed does not match this tree" is not an error and must never gate a
# commit. `make status` reports the difference instead, which is the one place in this repo
# whose whole job is telling you the state you are actually in.
#
# IT INSTALLS WHAT GIT TRACKS, NEVER WHAT THE DIRECTORY HOLDS, and that distinction was
# earned rather than anticipated. The first version copied `scripts/githooks/*` and this repo
# lived in iCloud Drive at the time, which had quietly made `pre-push 2` and `reference-transaction 2`
# beside the originals — so the first run installed five hooks from three files, two of them
# untracked and reviewed by nobody. Git would not have RUN those two (it dispatches on exact
# names), so the damage was cosmetic this time; the mechanism is not. A hook directory whose
# contents are decided by whatever is lying on disk has given up the reviewability that is
# the entire reason D42 keeps these files tracked instead of writing them into .git by hand.
# `git ls-files` is the only enumeration that means "the thing someone reviewed".
#
# Untracked files present are REPORTED, not silently skipped and not a failure: a new hook
# being written is a normal state, and the honest thing is to say it was not installed.
#
# AND IT CLEARS THE PER-WORKTREE OVERRIDE, BECAUSE THIS REPO HAS `extensions.worktreeConfig`
# ON AND SOMETHING WRITES ONE PER WORKTREE. D42 asserted that core.hooksPath "lives in the
# common .git dir, so ONE value governs every worktree of this clone". That is false here.
# Measured after an install that reported success: all four
# .claude/worktrees/*/config.worktree carried their own `core.hooksPath` — alongside a
# `core.longpaths`, so whatever creates those worktrees writes it — and a per-worktree value
# BEATS the common one. `git config --get core.hooksPath` in a worktree still answered the
# old path, and the guard was still armed at zero in exactly the checkouts it exists for.
# Caught by running the self-test against the installed directory rather than by reading the
# config, which is the argument for that override existing at all.
#
# Unsetting rather than overwriting: one value in the common config is the property D42
# wanted, and re-pointing four copies just recreates four things that can drift. A NEW
# worktree will be handed the override again by whatever creates it, so this is a repair and
# not a fix — `make status` is what reports the state, and it now reads NOT ARMED whenever
# the effective path is not the install.
#
# The unset runs only when `extensions.worktreeConfig` is true, and before the common write.
# With the extension off, `git config --worktree` acts like `--local` when the clone has one
# worktree, so the unset would delete the value `git config core.hooksPath` just wrote and
# leave the hooks off while the recipe printed "armed". With more worktrees git refuses it
# (exit 128), so the unset would do nothing there. The `if` guard stays: it makes the
# one-worktree case safe, and it keeps a refused call from running at all. The verify reads
# `core.hooksPath` back in every worktree: a file check cannot see a config that points
# elsewhere. A registered worktree whose directory is gone is skipped, with a note to
# `git worktree prune`; there is no config to read in it.
#
# The chmod is not padding. git skips a non-executable hook WITHOUT A WORD, so a correct
# hooksPath over a non-executable file is the same silent failure by another route. Neither
# is the verify at the end: an install that half-worked must not print "armed".
hooks:
	@set -e; \
	  common="$$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || git rev-parse --git-common-dir)"; \
	  case "$$common" in /*) ;; *) common="$$(cd "$$common" && pwd)" ;; esac; \
	  dest="$$common/hooks-armed"; \
	  src="$$(pwd)/scripts/githooks"; \
	  [ -d "$$src" ] || { echo "no scripts/githooks in this tree — run this from a checkout that has them"; exit 1; }; \
	  case "$$dest" in */hooks-armed) ;; *) echo "refusing to install into $$dest"; exit 1 ;; esac; \
	  tracked="$$(git ls-files scripts/githooks)"; \
	  [ -n "$$tracked" ] || { echo "git tracks no file under scripts/githooks — nothing to install"; exit 1; }; \
	  mkdir -p "$$dest"; \
	  find "$$dest" -mindepth 1 -maxdepth 1 -delete; \
	  echo "$$tracked" | while IFS= read -r f; do \
	    [ -n "$$f" ] || continue; \
	    install -m 755 "$$f" "$$dest/$$(basename "$$f")"; \
	  done; \
	  if [ "$$(git config --bool --get extensions.worktreeConfig 2>/dev/null)" = true ]; then \
	    git worktree list --porcelain | sed -n 's|^worktree ||p' | while IFS= read -r w; do \
	      [ -n "$$w" ] || continue; \
	      git -C "$$w" config --worktree --unset-all core.hooksPath 2>/dev/null || true; \
	    done; \
	  fi; \
	  git config core.hooksPath "$$dest"; \
	  echo "$$tracked" | while IFS= read -r f; do \
	    [ -n "$$f" ] || continue; \
	    n="$$(basename "$$f")"; \
	    [ -x "$$dest/$$n" ] || { echo "install failed: $$n is not executable"; exit 1; }; \
	    cmp -s "$$f" "$$dest/$$n" || { echo "install failed: $$n differs from its source"; exit 1; }; \
	  done; \
	  git worktree list --porcelain | sed -n 's|^worktree ||p' | while IFS= read -r w; do \
	    [ -n "$$w" ] || continue; \
	    [ -d "$$w" ] || { echo "  skipped $$w: registered but its directory is gone — \`git worktree prune\` removes it"; continue; }; \
	    got="$$(git -C "$$w" config --get core.hooksPath 2>/dev/null || true)"; \
	    [ "$$got" = "$$dest" ] || { echo "install failed: core.hooksPath in $$w is '$$got', not $$dest"; exit 1; }; \
	  done; \
	  printf '%s\n' "$$src" > "$$dest/.installed-from"; \
	  echo "hooks armed: core.hooksPath = $$dest"; \
	  echo "  installed from $$src"; \
	  echo "$$tracked" | sed 's|.*/|  |'; \
	  untracked="$$(git ls-files --others --exclude-standard scripts/githooks)"; \
	  if [ -n "$$untracked" ]; then \
	    echo "  NOT installed — untracked, so nobody has reviewed them:"; \
	    echo "$$untracked" | sed 's|.*/|    |'; \
	  fi; \
	  echo "  re-run \`make hooks\` after any change under scripts/githooks — the copy does not follow it"


# Where the build stands: the next step, T1's score and the branch. python3, not $(PYTHON): a
# step-away tool that needs `make venv` first is not a step-away
# tool. Exits non-zero if any declared source is missing — it prints MISSING rather than
# quietly printing less, because the shorter version is the one you would believe.
status:
	@python3 scripts/status.py

# The map, rendered, by claude-settings' `plain-english-map` skill (`scripts/map-tool.py` finds it through
# `scripts/map-check.py`'s finder). ARGS=<file path|area|folder/> prints that part of docs/map/ with its
# decisions line; ARGS=--stale lists the map lines whose file changed after the line was written. Reads
# only, and gates nothing, so D18 does not reach it. Needs node. A decision's text is docs/decisions/.
map:
	@python3 scripts/map-tool.py show $(ARGS)

# THE COMPOSITION OF `check` BELOW, AS DATA WITH A READER. The recipe is eleven lines of
# `$(MAKE)`, and everything a session needs to know about them — which are on the commit path,
# which write, which need node, which can never fail — was argued in ~120 lines of comment
# spread through this file and readable only by opening it. `make help`'s one-line summary was
# the compressed version and it WAS WRONG: it said `harness + docs-audit + the self-tests +
# lint + typecheck` while five more targets ran, and had said so since those five landed.
#
# scripts/checks.py is a PARALLEL DECLARATION and deliberately does not drive the recipe.
# A registry that drove the suite could silently stop running a check; this one can only lie,
# and `make docs-audit` has two rows that catch it lying — `check registry` against the
# recipe and the published prose. D18 (a generator may write, a gate may not) has no row
# yet that refuses a writing check on the commit path.
#
# python3, not $(PYTHON): a step-away tool that needs `make venv` first is not a step-away
# tool. Same rule as `status`, `map` and `docs-audit`.
explain:
	@python3 scripts/checks.py $(ARGS)


# T1-T9 and T11, the ten verification tests. No longer run automatically at turn
# end (D248) — a session runs this itself before saying something works.
# PATH GATED (owner's word, D247 amended): `scripts/guard-scope.py` derives what the harness reads
# from `harness/` itself and skips this when the branch touches none of it. A main push and the
# nightly run set BANCHI_GUARD_SCOPE=all in checks.yml, so they never skip.
harness:
	$(VENV_GUARD)
	@python3 scripts/guard-scope.py classify --target harness --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		BANCHI_HARNESS=1 $(PYTHON) harness/run.py; \
	else \
		echo "harness: SKIPPED — nothing in this branch reaches what harness/ reads. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# The harness in PARTS slices (harness/run.py), one rule per slice, for the CI shards. `make check`
# runs all of them, so it runs the whole harness. `make harness` stays the one-command whole.
# `harness-part` is their shared recipe; PART comes from the slice rule.
harness-part:
	$(VENV_GUARD)
	@python3 scripts/guard-scope.py classify --target harness --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		BANCHI_HARNESS=1 $(PYTHON) harness/run.py --part $(PART); \
	else \
		echo "harness-$(PART): SKIPPED — nothing in this branch reaches what harness/ reads. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

harness-1:
	@$(MAKE) --no-print-directory harness-part PART=1
harness-2:
	@$(MAKE) --no-print-directory harness-part PART=2
harness-3:
	@$(MAKE) --no-print-directory harness-part PART=3

# Exit 0 (clean) and 2 (the coupling question) pass. Every other end fails the target with the
# script's own status: 1 is a provably wrong reference, 64 a wrong invocation, 137 and 143 a
# killed run. The question passes here for the same reason the pre-commit hook lets it through:
# a question that can fail your build is a question you learn to route around. See D16.
# python3 also exits 2 on a script it cannot open, so the file is tested first.
# python3, not $(PYTHON): the script is stdlib-only so it must not need `make venv`.
docs-audit:
	@[ -f scripts/docs-audit.py ] || { echo "scripts/docs-audit.py is missing"; exit 127; }; \
	python3 scripts/docs-audit.py; \
	status=$$?; \
	[ $$status -eq 0 ] || [ $$status -eq 2 ] || exit $$status

# THE ONE GENERATOR INTO A DOC, AND IT GATES NOTHING (D18, amended 2026-09-17). It previews, and
# ARGS=--write applies. It adds the decision ids a file's comments cite to that file's decisions line in
# docs/map/ — the answer `make map-check`'s MAP10 already computes to decide the commit. The tool is
# claude-settings' `map-fix.mjs`, found through `scripts/map-check.py`, so the two cannot disagree.
#
# NOT A PREREQUISITE OF ANYTHING, and never wired to a hook. That is the whole of D18: a
# generator on the commit path regenerates, the check passes, and the doc now says whatever
# the code said. Run it when MAP10 refuses you. MAP10 is still what says you are right.
map-fix:
	@python3 scripts/map-tool.py fix $(ARGS)

# THE TEST PAGE, docs/TESTS.md. Writes, so it is never on the commit path (D18).
# `make docs-audit`'s `test purposes` row regenerates in memory and compares. ARGS=--write applies.
tests-page:
	@python3 scripts/tests_page.py $(ARGS)

# A DELETING GENERATOR, AND IT GATES NOTHING (D18; D280). It deletes
# the STALE entries from the two shrinking offender lists, scripts/typed-interpunct-allow.json
# and scripts/markdown-spelling-allow.json, and re-keys a
# file that git's rename detection says moved. It never adds an entry. It reads with the rows'
# own functions, imported, so the pruner and the gates cannot disagree about what is stale.
# Previews. ARGS=--write applies.
# The write-time STE hook lints new prose, so no `ste offenders` list exists (D60, D280).
# scripts/markdown-spelling-allow.json is a shrinking offender list over the `identifier
# spelling` row's markdown half (D280).
#
# NOT A PREREQUISITE OF ANYTHING and never wired to a hook, on `map-fix`'s precedent above: the
# rows that read these lists already run on every commit. `make check` runs its self-test.
offenders-prune:
	@python3 scripts/offenders-prune.py $(ARGS)

# That pruner, in memory and in a throwaway repo.
offenders-prune-selftest:
	@python3 scripts/offenders-prune.py --selftest

# THE THIRD PIECE OF THE OWNER'S 2026-09-23 RULING (D284): a
# REPEATABLE, ON-DEMAND density pass that prints a CUT TABLE, never a gate (D18: it writes one
# receipt, `.serve/text-density.json`, gitignored). NOT A PREREQUISITE OF ANYTHING and never
# wired to a hook, `map-fix`'s own standing. It runs `app/tests/text-checks.spec.ts` with
# `TEXT_DENSITY=1`, so it reads the SAME populated fixture and the same loaded screens as the
# two gates, at 1440 and 390, whatever this checkout's own store holds. Playwright starts or
# reuses this checkout's own Vite (D43); every read is stubbed, so no store is read. One
# worker, `line` reporter, so `.serve/design-check.json` is never touched. ARGS reaches the
# script raw, e.g. `ARGS="--route '#/pricing' --top 8"`.
text-density:
	$(NPM_GUARD)
	@node scripts/text-density/density.mjs $(ARGS)

# WHICH COMPONENT RENDERS THE THING, AND WHAT SELECTS IT. ARGS=<file.tsx> [--name <Component>];
# run it before briefing a screen. A RENDERER — it writes nothing and
# gates nothing, so D18 does not reach it, the same standing `make map` has.
#
# Written after a fix to `#/orders` was briefed against `CopyMapView` when the screen the
# owner looks at renders `WalkGroups`, because `hidePicks` suppresses the first. Three lines,
# 1,000 apart, in a 4,605-line file. The work was correct and invisible and it cost a round.
# A split would not have fixed it: which prop selects which component is a RELATIONSHIP, not
# a location.
orient:
	@python3 scripts/orient.py $(ARGS)

# Deliberately NOT a prerequisite of `check`, and never wired to a hook: every tree after
# the audit landed is clean because the hook blocked anything else, so a zero here cannot
# tell silent prevention from dead weight. It informs a retirement argument; it never makes
# one. Nonzero means the tool failed, never that a finding was found. See D18 and the
# script's own header.
audit-history:
	@python3 scripts/audit-history.py

# `make check` is `make ci-check`: scripts/checks.py is the one list (see RUN_CHECKS below).
# THE SELF-TEST RUNS HERE AND NOT IN THE GIT HOOK, and the split is D18's rather than a
# preference: `--self-test` is the one mode of docs-audit.py that WRITES (into a temporary
# directory it makes and destroys), and nothing that writes may run on the path that decides
# whether a commit proceeds. `make check` is invoked by a person on demand, so it is not that
# path — which makes it the right home for the one check that verifies the checker.
#
# It sat red and unnoticed until 2026-08-24 because nothing ran it at all: a stale fixture in
# a docs-audit case had stopped being false, and `make docs-audit` was green
# throughout. A checker whose own self-test nobody runs is a checker nobody has watched fail.
check: ci-check

# WHAT A MACHINE CAN PROVE ON A FRESH CLONE, WHICH IS NOT EVERYTHING `make check` PROVES.
# This exists because nothing ever re-ran the gate: `make check` failed in every fresh checkout
# for 121 commits — `tsc` needed `app/demo/bundle.json`, which `make demo-record` writes and
# nothing tracks — and no one noticed, because the only trees it was run in had made a recording.
# A gate with no re-checker is the same defect claude-settings decision janitor-one-machine-wide-sweep, "The janitor is one machine-wide sweep" records one register up.
#
# ONE ROW IS ABSENT AND IT IS NOT AN OVERSIGHT:
#   vale     needs a binary that is not on the runner, and it never gated a commit anyway.
#
# THE HARNESS IS HERE AS OF 2026-09-06 AND WAS NOT WHEN THIS TARGET WAS WRITTEN. It was
# excluded because T1 needed `harness/.cache` (96K) and `harness/images` (133M), both
# untracked, so a fresh runner could only fail it. D112 moved the LABELS out of the image
# mirror — 40K of ground truth that had been filed with the pixels for the pixels' reason —
# and gave the scorer a fingerprint, so an unmoved measurement is asserted rather than
# re-derived. All nine tests now pass on a clone with no images and no cache, measured.
#
# Everything below answers from the tree alone, which is exactly what a re-checker can own.
# IT RUNS THE SAME TARGETS AS `check`, NOT FEWER. Kept adjacent to it deliberately, so the two
# are read together; `make explain` describes the suite and this list adds no rows to it.
# Every recipe below runs registry targets as ONE `make` call, never as prerequisites: make may
# reorder prerequisites and runs them in parallel under -j, and a check suite has to run in a
# known order and stop at the first failure. An empty or failed registry read stops the recipe.
# `scripts/checks.py` is the one list (`--targets [shard]`); adding a check is one entry there.
RUN_CHECKS = t="$$(python3 scripts/checks.py --targets $(1))" && $(MAKE) --no-print-directory $$t

# The same list as `check`, from `scripts/checks.py`. CI runs it as six shards, and the targets with no shard as job steps.
ci-check:
	@$(call RUN_CHECKS)

# CI RUNS `ci-check` AS PARALLEL SHARDS (D161, amended): the serial job took 600s on run
# 36509895299. Each entry's `shard` field in scripts/checks.py names its shard, product first,
# the guards' self-tests last, balanced by the times that run measured. A target with no shard
# runs as a step of its own job in `checks.yml`, and `ci-check` runs it locally with the rest.
ci-check-product:
	@$(call RUN_CHECKS,product)

ci-check-product-2:
	@$(call RUN_CHECKS,product-2)

ci-check-product-3:
	@$(call RUN_CHECKS,product-3)

ci-check-static:
	@$(call RUN_CHECKS,static)

ci-check-guards-1:
	@$(call RUN_CHECKS,guards-1)

ci-check-guards-2:
	@$(call RUN_CHECKS,guards-2)

# The other half of D47: every path a worktree provisions is ignored whatever kind of thing is
# at it. In `check` and never in the git hook — D18 forbids a commit gate that depends on local
# state, and this asks about provisioning, so a fresh clone would fail a commit over nothing.
ignore-check:
	@sh scripts/ignore-check.sh

# THE VERDICT REPORTER, PROVED BY RUNNING IT. `make docs-audit`'s `verdict file` row
# reconciles the four files that NAME `.serve/design-check.json`; it is static and cannot
# say the reporter still WORKS. This runs the real reporter file — copied into a throwaway
# tree so it writes there and never over a verdict a session is about to read — against one
# passing and one failing spec, and asserts the verdict, the counts, the failing title and
# its location, and that the error text carries no ANSI and no NUL bytes.
#
# NO BROWSER AND NO DEV SERVER, which is why it is here and design-check is not: a test that
# never touches the `page` fixture launches nothing, and the throwaway config has no
# `webServer`. Measured at ~1s, and measured again with PLAYWRIGHT_BROWSERS_PATH pointed at
# an empty directory — so it holds on the runner, which installs no browser binaries.
#
# In `check` and `ci-check`, never in the git hook: D18, it writes.
verdict-selftest:
	$(NPM_GUARD)
	@python3 scripts/guard-scope.py classify --target verdict-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/verdict-selftest.py; \
	else \
		echo "verdict-selftest: SKIPPED — nothing in this branch reaches app/design-check-reporter.ts. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# python3, not $(PYTHON): the script is stdlib-only so it must not need `make venv`.
audit-self-test:
	@python3 scripts/guard-scope.py classify --target audit-self-test --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/docs-audit.py --self-test; \
	else \
		echo "audit-self-test: SKIPPED — this branch does not touch scripts/docs-audit.py or scripts/docs_audit/. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# D92 — a bare `#` on an owner-side screen is D58's COUNT, and three renderers spelled the
# store key the same way. ON THE COMMIT PATH, unlike its neighbours here: it writes nothing,
# needs no venv and no node, and reads only tracked source, so none of D18's reasons apply.
# Its own self-test runs with it — cheap enough (27 cases over strings) that splitting them
# into a second target would cost more to explain than to run.
sigil-check:
	@python3 scripts/sigil-check.py --self-test
	@python3 scripts/sigil-check.py

# A `var(--x)` WITH NO FALLBACK, WHERE `--x` IS DEFINED NOWHERE (2026-09-20 review, Tier 1
# item 1): the whole declaration drops silently, and five of these accumulated across four
# screens before anyone noticed. Split into a check and its own `-selftest`, split from
# `sigil-check`'s own precedent of bundling both: this checker's self-test is fixture trees
# (a whole synthetic stylesheet and TSX file per case), not single-line strings, and the
# split keeps `make css-var-check`'s own output to the real finding rather than twelve lines
# of fixture cases first. In `make check`, not the git hook: it writes nothing, needs no
# venv and no node, same as `sigil-check` — but it is not (yet) armed in
# scripts/githooks/pre-commit, so it is not claimed here as being on that path.
css-var-check:
	@python3 scripts/css-var-check.py

# THE GUARD IS NOT TRUSTED UNTIL IT HAS GONE RED ON THE DEFECT IT GUARDS: a fixture with a
# genuinely undefined `var()`, one with a fallback, and one defined only from TSX
# (`style={{ '--x': ... }}`, a bracket computed key, and `.setProperty(`), plus the two real
# misspellings this check was built to catch. In `check` and `ci-check`, beside
# `css-var-check` itself.
css-var-check-selftest:
	@python3 scripts/css-var-check.py --self-test

# THE HAND-ROLLED-SEARCH ESLINT RULE (D271, F11c), PROVED ON FIXTURES OVER THE REAL
# `npx eslint --stdin`, THE SAME METHOD css-var-check-selftest USES. Not on the
# guard-scope roster: its real subject is app/eslint.config.js, a JS file no Python
# import can name, so `derive_subjects` has nothing to read (scripts/hand-search-selftest.py's
# own header argues this in full). Ungated in `make check`, the same as
# css-var-check-selftest and kit-adoption-selftest.
hand-search-selftest:
	$(NPM_GUARD)
	@python3 scripts/hand-search-selftest.py

# A NUMBER TYPED IN A STYLESHEET WHERE A TOKEN BELONGS (D256): any typed weight, layer, ring,
# line height or corner, and a size, spacing, tracking or duration that equals a token. Reads
# every sheet through scripts/css-declarations.mjs, so it needs app/'s postcss. Each offense that
# stands is one entry of scripts/token-literal-check.json, and that list only shrinks. Writes
# nothing; `token-literal-check-pin.py --pin` is the one thing that may (D18). In `make check`,
# not the git hook: a fresh clone has no node_modules until `npm ci`.
token-literal-check:
	$(NPM_GUARD)
	@python3 scripts/token-literal-check.py

# THE GUARD IS NOT TRUSTED UNTIL IT HAS GONE RED ON THE DEFECT IT GUARDS: each case builds a
# throwaway repository, types its own sheets and runs the check there. Wired last among the guard
# self-tests, `make check`'s own D161 order, beside `guard-scope-selftest`.
token-literal-check-selftest:
	$(NPM_GUARD)
	@python3 scripts/token-literal-check-selftest.py

# EVERY SCREEN INHERITS THE PAGE SCAFFOLD (D275). The owner, 2026-09-23: a new page
# in the sidebar inherits the properties of the other pages. R1: every ROUTES view renders
# <Page> from the kit. R2: outside app/src/kit/, no screen hand-rolls a dialog, a search input,
# a <select>, a kit class, a date format or a money format. R3: no screen draws a raw control or
# heading, imports a part the kit replaces, writes a card fact by hand or paints in its sheet or
# style prop. Read from the TypeScript AST, like
# scripts/user-strings.mjs. The exceptions are scripts/kit-adoption-allow.json, a SHRINKING
# offender list (file -> rule -> lane, and one entry for each R3 offence): an unlisted violation fails, and so does a stale entry,
# and so does a key the list at the merge-base with origin/main does not hold, unless its rule
# is not defined at the merge-base: a rule born on the branch, printed with its reason
# (read-only git; fails open, printed, with no merge-base). Never a pinned count. Writes nothing. Needs app/node_modules for typescript, so it is in
# `make check` and not the git hook: a fresh clone has no node_modules until `npm ci`.
kit-adoption:
	$(NPM_GUARD)
	@node scripts/kit-adoption.mjs

# THE GUARD IS NOT TRUSTED UNTIL IT HAS GONE RED ON THE DEFECT IT GUARDS: a route view without
# <Page>, a component named Page that is not the kit's, role="dialog" in a screen (and green
# inside app/src/kit/), a stale allow entry, an unlisted violation, each R2 shape both ways,
# R1's order, depth and cycles, a default-import view, and a new allow key against the base.
# The fixtures are in-memory maps of path -> source, so it writes nothing (D18). Wired last among
# the guard self-tests, `make check`'s own D161 order.
kit-adoption-selftest:
	$(NPM_GUARD)
	@node scripts/kit-adoption.mjs --self-test
	@node scripts/kit-adoption-offenders-selftest.mjs

# TWO THROWAWAY TREES FORCED INTO ONE PORT SLOT, AND A REAL VITE AND A REAL PLAYWRIGHT IN EACH
# (D261). It goes red on the 2026-09-24
# incident: with the identity check removed, a run in one tree passes against the other's
# server. Then both claim, each gets its own slot on both sides, and the run passes on its own
# server. It starts processes, binds ports and writes a registry under `mktemp -d`, so it is
# here and never in the commit hook (D18). It picks a slot whose ports are free, so it never
# reaches a real checkout's server, and it stops only the processes it started.
port-slots-selftest:
	$(NPM_GUARD)
	@python3 scripts/guard-scope.py classify --target port-slots-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/port-slots.py selftest && python3 scripts/ports-machine-selftest.py; \
	else \
		echo "port-slots-selftest: SKIPPED — this branch does not touch the port-slot claim or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# FLT-06/04, UX-173: the one forgiving matcher, server side. `server/match.py` against every
# row of app/src/kit/match.cases.json (the filtering lane's own case table, so the server and
# the client are proved against one shared table rather than two that could drift), then
# `capture_server._match_rank` and `capture_server.do_search` end to end against a throwaway
# store — a real SQLite FTS5 index is what shows the candidate-step defect (a bare `54/132`
# or a hyphenated `heimerdinger-inventor` never reaching the rank step at all), which
# `_match_rank` alone cannot. `BANCHI_HOME` is repointed to a temp directory per case, so
# the operator's own store is never opened. Stdlib only, no subprocess, no network — same
# standing as `decisions-selftest` right above its own cluster, not `cid-selftest`'s (D18
# still applies to the temp store it writes, which is why it gates rather than runs in the
# commit hook).
match-selftest:
	@python3 scripts/guard-scope.py classify --target match-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/match-selftest.py; \
	else \
		echo "match-selftest: SKIPPED — this branch does not touch search, matching or their callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# HERE AND NOT IN THE GIT HOOK, for the reason stated above `check` and for a second one of
# its own. D18 is the first: this writes — a bare repo, a clone, commits, pushes — and nothing
# that writes may run on the path that decides whether a commit proceeds. The second is that
# it exercises the guard by VIOLATING it, so a version wired into the commit path would be
# refusing its own commits.
githooks-selftest:
	@python3 scripts/guard-scope.py classify --target githooks-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/githooks-selftest.sh; \
	else \
		echo "githooks-selftest: SKIPPED — nothing in this branch reaches scripts/githooks/. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# THE SHARED MERGE TOOL (D140, merge claims the record number). `~/.claude/bin/merge` lives in
# claude-settings and reads `.github/stamp.json`. A bare `make merge` refuses, `ARGS=<n>` is a free
# preview that presses nothing, and `ARGS="<n> --confirm"` merges (D42, the owner names the act).
# The tool claims in a temporary worktree, so this checkout need not stand on the PR's branch.
# It never rebases or force-pushes: a moved head stops it, so rebase by hand and run it again.
merge:
	@~/.claude/bin/merge $(ARGS)

# A MERGE CAN UNDO A RULING WITHOUT ANYBODY WRITING A LINE (D133). PR #221 landed on main from
# a tree that still held the pre-#218 copy of ten files, its message about `--cap` wording, and
# D119's deletion came back with every guard that had asserted it — because every guard lived
# in the files that came back. `make check` was green on both sides. This asks the one question
# nothing on the commit path asked: does what this branch would land on origin/main put a file
# back the way main had it BEFORE a commit main already carries, in a file no commit here names?
# The clean merge's tree against origin/main is the diff it reads, so a branch merged-with-
# keep-ours and squashed reads the same as the PR GitHub would show.
#
# ON THE COMMIT PATH TWICE: here, and in pre-push (scripts/githooks/pre-push runs the same
# script on the branch being pushed), and once more as its own job in .github/workflows/checks.yml
# so it shows as a check on the PR. It writes nothing and needs only python3 and git. Absent
# `origin/main` — a fixture clone, a throwaway — it allows and says so, which is the same
# fail-open rule the two D42 hooks state. `BANCHI_REVERT=off` runs nothing, printed in every
# refusal. `scripts/revert-audit.py history` is the same engine walked over main's whole
# first-parent line, which is how the 2026-09-11 audit was taken.
revert-guard:
	@python3 scripts/revert-audit.py branch

# The guard, proved by violating it: PR #218's deletion and PR #221's keep-ours squash rebuilt
# in a throwaway repository with its own origin, then a clean branch, a declared restoration,
# a partial one and the escape hatch. In `check` and `ci-check`, never in the git hook — D18,
# it writes a repository under `mktemp -d`; and githooks-selftest's second reason, it drives
# the guard by defeating it.
revert-selftest:
	@python3 scripts/guard-scope.py classify --target revert-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/revert-audit.py selftest; \
	else \
		echo "revert-selftest: SKIPPED — this branch does not touch scripts/revert-audit.py. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# THE CORPUS IS COMPLETE AND STILL ROUND-TRIPS. `docs/decisions/` is one file per entry and
# was one 1.4 MB document; this asserts the set is whole — every file the manifest names is
# present, every file present is named, no id is in two files, and the reassembly matches the
# digest recorded when the split was made. Stdlib only and it writes nothing, so it gates.
#
# WHAT IT DOES NOT ASSERT is that the entries are unedited: editing one is the normal way
# this corpus changes, and `--rehash` re-records the digest when that is deliberate. The
# one-time claim that the SPLIT itself lost nothing is `--verify` against the pre-split file.
decisions-selftest:
	@python3 scripts/split-decisions.py --selftest

# THE DEBTS TWIN OF decisions-selftest, same argument, same reason it gates rather than
# writes: `docs/debts/` is one file per finding and was one 174 KB document; this asserts
# the set is whole and the reassembly matches the digest recorded when the split was made.
debts-selftest:
	@python3 scripts/split-debts.py --selftest
# THE GATES CORPUS IS COMPLETE AND STILL ROUND-TRIPS — `decisions-selftest`'s own shape, over
# `docs/gates/` (Lane D, 2026-09-16). Three kind folders (contract/, runs/, steps/), one
# manifest, and this asserts the set is whole: every file the manifest names is present,
# every file present is named, no step id is in both the shipped and open lists, and the
# corpus meets its pinned non-vacuity floor (>=9 contract entries, >=5 run entries, >=15
# shipped steps) so a broken reader over a renamed heading fails loud rather than reporting a
# clean, empty corpus. Stdlib only and it writes nothing, so it gates.
gates-selftest:
	@python3 scripts/split-gates.py --selftest

# BUILD-ORDER STEP 9, PIECE 1 (D15): re-clone `PokemonTCG/pokemon-tcg-data` and refresh the
# committed snapshot at `vendor/pokemon-tcg-data/`, recording the upstream commit SHA in
# `SNAPSHOT.json`. WRITES, so it never gates a commit (D18) — run on the owner's word,
# monthly per D15's own cadence. `ARGS=--dry-run` clones and reports the diff without touching
# the tracked copy.
catalog-refresh:
	@python3 scripts/catalog-refresh.py $(ARGS)

# BUILD-ORDER STEP 9, PIECE 2: build `vendor/pokemon-tcg-data/catalog.sqlite` from the vendored
# snapshot — cards join to sets BY FILENAME, because `printedTotal` lives only in
# `sets/en.json`. A generator, gitignored output, never on the commit path (D18).
# `pipeline/catalog.py` is the read-only reader over what this writes.
catalog-index:
	@python3 scripts/catalog-index.py $(ARGS)

# THAT BUILDER AND `pipeline/catalog.py`, PROVED AGAINST A THROWAWAY TWO-SET FIXTURE — never
# the real 26 MB snapshot, so this is fast enough for `make check`. Every case failed before
# `scripts/catalog-index.py` and `pipeline/catalog.py` existed: no index to build, no reader
# to open one. Writes only a temp directory, so it gates like any other selftest.
catalog-index-selftest:
	@python3 scripts/catalog-index-selftest.py

# BUILD-ORDER STEP 9, PIECE 3: the manifest is derived from the vendored snapshot (no
# network) and the downloader is resumable and rate-limited. The fill is the owner's command,
# run by hand; nothing runs it by itself (D15, catalog vendored not fetched). `ARGS=--dry-run` HEAD-samples up to 200 images and prints the manifest's
# file count and the byte total extrapolated from the sample, writing nothing under the
# mirror destination (`BANCHI_IMAGE_MIRROR`, default `harness/images/`, D15). Bare
# `make catalog-mirror` fills it for real (about 16.7 GB).
catalog-mirror:
	@python3 scripts/catalog-image-mirror.py $(ARGS)

# THE FILE MAP'S COVERAGE CHECK IS claude-settings' `plain-english-map` skill, NOT THIS REPO'S.
# `docs/map/` and `map.config.json` are what it reads. `scripts/map-check.py` finds the skill
# (`$CLAUDE_SETTINGS_DIR`, `~/claude-settings`, the `~/.claude` link) and runs it; it fails, and
# never skips, when it finds none. node, so off the commit path for port-agreement's reason.
map-check:
	@python3 scripts/map-check.py

# THE MAP CHECK'S FAIL-CLOSED ARMS, PROVED AGAINST STUB SKILLS BUILT IN A RUN FOLDER. No skill found,
# a named dir with no skill, a named dir with no map-check.mjs, no node, and the skill's own
# exit code all fail the run; a mutant of map-check.py for each must turn a check red. It writes
# only that run folder, and removes it (D18). node, so off the commit path for map-check's reason.
map-check-selftest:
	@python3 scripts/map-check-selftest.py

# HERE BECAUSE TWO LANGUAGES HOLD ONE ALGORITHM AND NEITHER CAN IMPORT THE OTHER (D43).
# Python serves the capture port, TypeScript addresses it, and a disagreement is silent and
# total — the app asks for a port nothing is listening on, or one ANOTHER tree is listening
# on, which is the defect the whole decision exists to remove. It runs node, so it is not on
# the commit path: the git hook runs bare, and a check that needs a toolchain would fail
# on a machine that has none rather than on a defect.
port-agreement:
	@python3 scripts/port-agreement.py

# THE SAME SHAPE ONE DECISION OVER (D65): the hint matcher is in Python because the export
# fetch resolves it, and in TypeScript because the capture screen has to tell the operator,
# at the rig, whether what they are typing will resolve. A disagreement is worse than the
# silence it replaced — a verdict gets trusted. node again, so it is off the commit path for
# port-agreement's reason: the git hook runs a bare python3.
set-hint-agreement:
	@python3 scripts/set-hint-agreement.py

# app/src/readiness.ts against pipeline/decisions.py:blocking — the same blocking
# reasons on both sides of the wire.
readiness-agreement:
	@python3 scripts/readiness-agreement.py

# That reconciliation's own mutation arms, on mutated copies of both sources in memory.
readiness-agreement-selftest:
	@python3 scripts/readiness-agreement.py --self-test

# The `error words` scanner of `make docs-audit`, against planted refusals.
error-words-selftest:
	@python3 scripts/error-words.py --self-test

# The D240 name-tolerance fit's fixtures. No store and no network. `--store <path>` measures, by hand.
d240-tolerance-selftest:
	@python3 scripts/d240-tolerance-fit.py

# Every mutation anchor named in a guard's own test file still exists in the guard
# it targets. Fast (well under a second).
mutate-anchors:
	@python3 scripts/mutate-guards.py --verify-anchors

# THE SLOW HALF, AND DELIBERATELY OFF `check`: 190s against `mutate-anchors`'s 0.03s,
# because it runs five guards' whole selftests once per mutation. The anchor check is what
# gates, and it is the half that catches ROT — a guard reworded past its own mutation is a
# corpus that proves nothing while still reporting a count.
mutate-guards:
	@python3 scripts/mutate-guards.py

# Every server WRITE in app/src has a way back — a re-read, an invalidation signal, or a
# reason in the code why none is owed. IN `check` AND NEVER IN THE GIT HOOK, and the reason is
# port-agreement's exactly: it runs node, and the pre-commit hook runs a bare python3 with
# nothing installed, so a check that needs a toolchain would fail on a machine that has none
# rather than on a defect. The NPM_GUARD is here because it reads the TypeScript compiler out
# of app/node_modules rather than shipping a second parser.
#
# It finds NOTHING on the tree it was written against — all 38 call sites were already covered
# — so this is a regression guard and not a bug report. What it stops is write number 39
# skipping the idiom, which is a thing no test and no type would have caught.
screen-freshness:
	$(NPM_GUARD)
	@node scripts/screen-freshness.mjs

# THE GUARD'S OWN SELFTEST, AND IT SAT ON NO TARGET UNTIL NOW. `screen-freshness.mjs`
# carries a `--self-test` that exercises its classifier against pinned cases in both
# directions, and NOTHING RAN IT: `make check` called the plain form, which passed and then
# printed "classification has moved since it was recorded — run --self-test". So the check
# told the operator to run the check that was red, and nothing made them — a rule with no
# reader, which is the thing this repo has now made a hard rule about.
#
# IT WAS RED ON MAIN FOR AN UNKNOWN STRETCH — `2 FAILED`, from 17 exports missing from its
# RECORDED table — and gating it while it was red would have broken `make check` for every
# session, which is why it waited. PR #307 filled the table; it passes today, so the gate
# is safe now and it is the cheapest one outstanding.
#
# Needs node, so it is in `check` and never in the git hook — `screen-freshness`' own
# reason, one line up.
screen-freshness-selftest:
	$(NPM_GUARD)
	@python3 scripts/guard-scope.py classify --target screen-freshness-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		node scripts/screen-freshness.mjs --self-test; \
	else \
		echo "screen-freshness-selftest: SKIPPED — this branch touches nothing it reads (guard-scope.py list --target screen-freshness-selftest names what it reads). BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# NOT IN `check`, AND NOT IN THE GIT HOOK. This is a target that can delete a file, and D18 forbids a writer on the path that decides
# whether a commit proceeds. Nor is leftover exhaust a defect to fail a commit over — it is a
# condition the owner's own sessions create on their own schedule.
#
# THE MACHINE'S SWEEP IS claude-settings', NOT THIS REPO'S (owner's ruling: Banchi repoints the
# janitor at claude-settings, then deletes what claude-settings now owns). `make janitor` runs
# its `janitor/sweep.py`, a PREVIEW unless ARGS=--confirm: branches, worktrees, dead-rooted
# servers, loose processes, stale registrations and husks, across every checkout under
# ~/Developer. ARGS=<root> narrows it to one clone. CLAUDE_JANITOR_SWEEP names another copy.
# What stays in scripts/janitor.py is one tree's teardown: it keeps `--teardown`. `session-teardown.sh` runs it.
janitor:
	@python3 "$${CLAUDE_JANITOR_SWEEP:-$$HOME/.claude/janitor/sweep.py}" $(ARGS)

# THE DAILY SWEEP IS claude-settings' TOO: its own launch agent, com.claude-settings.janitor.
# daily-sweep, replaces this repo's com.pkmnscan.janitor.<hash>. This target no longer installs
# anything. It says what to retire, and it retires nothing: unloading a launch agent is the
# owner's act, not a make target's.
janitor-agent:
	@echo "claude-settings owns the daily sweep: com.claude-settings.janitor.daily-sweep."
	@echo "Banchi's own agent is retired. To drop the one an earlier install left, run:"
	@for p in $$HOME/Library/LaunchAgents/com.pkmnscan.janitor.*.plist; do \
		[ -e "$$p" ] && echo "  launchctl bootout gui/$$(id -u) $$p && rm $$p"; \
	done; true

# In `check`, never in the git hook: it writes a temp tree and signals the processes it spawned
# there, which is D18's line. Same standing as githooks-selftest.
janitor-selftest:
	@python3 scripts/guard-scope.py classify --target janitor-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/janitor-selftest.sh; \
	else \
		echo "janitor-selftest: SKIPPED — nothing in this branch reaches scripts/janitor.py. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# THE SUPERVISOR'S BUILD JOB (D138), against a throwaway tree with a stub `vite build`. Same
# standing and the same reason as the three self-tests around it: it starts and stops real
# supervisors and swaps real directories, so it is in `check` and never in the git hook.
# No node — the stub is a shell script — so it runs anywhere the rest of `check` does.
# PATH GATED SINCE 2026-09-17, AND IT IS THE ONLY TARGET IN THIS FILE THAT IS.
# It is 70.1s, 37% of `make check`'s 187.5, and it copies this checkout into a throwaway tree
# with a STUB `app/` — so no screen change can reach it. `scripts/serve-scope.py` derives what
# it reads from the self-test's own `CARRY` and answers 0 to run, 3 to skip. It fails OPEN:
# no merge-base, an unreadable diff and an EMPTY diff all run it.
#
# THE OWNER RULED THIS ONE IN AND PATH GATING IN GENERAL OUT (D247, guard self-test
# scope). Nine targets in `make check` cost under a tenth of a second each, so a scope list per
# target would cost more to maintain than it saves. A SECOND gated target needs the owner's
# word again — do not read this recipe as a pattern to copy.
#
# BANCHI_SERVE_SCOPE=all runs it regardless, and every skip prints that.
serve-selftest:
	@python3 scripts/serve-scope.py classify --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/serve-selftest.py; \
	else \
		echo "serve-selftest: SKIPPED — nothing in this branch reaches what it reads."; \
	fi

# THE FIRST PATH GATE. What `make serve-selftest` reads, and whether this branch
# touches it. ARGS=list, or ARGS="classify --base <rev>". Derived from the self-test's
# own CARRY, reconciled by `make docs-audit`'s `serve scope` row BOTH WAYS. Fails open:
# no merge-base, an unreadable diff and an EMPTY diff all run the test.
# `make serve-selftest` was the only path-gated target from 2026-09-17 to 2026-09-20 —
# 70.1s of `make check`'s own total, copying the checkout with a STUB app/ so no screen
# change can reach it. `BANCHI_SERVE_SCOPE=all` runs it regardless, printed in every
# skip.
serve-scope:
	@python3 scripts/serve-scope.py $(ARGS)

# That gate, including a CARRY drift it must catch.
serve-scope-selftest:
	@python3 scripts/serve-scope.py selftest

# WHICH TEST SUITES REACH ONE PRODUCT FILE (D247, amended). ARGS=<repo-relative path> [--root DIR].
# Prints the python harness modules (`harness/tests/tN_*.py`, `harness/tests/t7/<group>.py`) and the
# unit tests (`app/tests/unit/*.unit.ts`) that load the file by an import, a literal path, a
# subprocess argument or a text read, one per line; nothing and exit 0 when no suite reaches it.
# The consumer is claude-settings' mutation guard, which runs only the suites it prints. It reuses
# `scripts/guard-scope.py` and `scripts/browser-scope.py`, never a second scanner.
# COST: reads and parses the python files the suites reach, about 5 seconds; it starts no process,
# writes no file and leaves nothing running.
tests-for:
	@python3 scripts/tests-for.py $(ARGS)

# The selector proved on the real tree and on fixture trees, with one planted break per language:
# the selected suite goes red, an unselected one stays green. PATH GATED (D247, amended): what it
# reads is derived from its own source, so it skips on a branch that touches none of that, a
# docs-only branch among them. `BANCHI_GUARD_SCOPE=all` runs it anyway.
# Needs `npm ci --prefix app`. COST: reads the checkout, four Playwright unit runs and about forty
# selector runs, about 95 seconds when it runs; writes a run folder under the temp root that
# `harness/tests/home.py`'s `run_folder` removes; no process is left running.
tests-for-selftest:
	$(NPM_GUARD)
	@python3 scripts/guard-scope.py classify --target tests-for-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/tests-for-selftest.py; \
	else \
		echo "tests-for-selftest: SKIPPED — this branch does not touch the suite selector, the scope scripts it loads or the files its cases read. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# THE SECOND PATH GATE (D247, owner's word 2026-09-20 on a fresh measurement): what each
# guard and product self-test reads. ARGS=list [--target <name>], or
# ARGS="classify --target <name> --base <rev>". A guard self-test proves a MECHANISM,
# never the product, so it cannot go stale between two moments: the guard script it
# proves changing, or its own fixture changing. THE SUBJECT LIST IS DERIVED FROM EACH
# SELF-TEST'S OWN SOURCE, never typed beside it — `scripts/guard-scope.py:
# derive_subjects` reads local-package imports and `Path`-style chains straight out of
# the test file. Only WHICH targets are gated is a hand-typed roster, on
# `serve-scope.py`'s own precedent, grown from nineteen entries as each joining
# self-test proved a real caller (`archive sweep --write`, `#/revenue`'s unsold-stock
# panel, `cards checks`, `emit`/`reprice apply`, `#/product`, `cards contradictions`,
# and, 2026-09-27, `match-selftest`, `browser-scope-selftest` and
# `port-slots-selftest`). Fails open exactly like `serve-scope`: no merge-base, an
# unreadable diff, an EMPTY diff, an unscoped target, and any exception all run the
# test. `BANCHI_GUARD_SCOPE=all` runs every gated self-test regardless, printed in
# every skip. Reconciled BOTH WAYS by `make docs-audit`'s `guard scope` row: every
# roster target is wired into the Makefile and every wired recipe names a roster
# target. A THIRD GATE MECHANISM needs the owner's word again — a new roster entry
# under this same gate does not.
guard-scope:
	@python3 scripts/guard-scope.py $(ARGS)

# That gate, both-ways wiring included.
guard-scope-selftest:
	@python3 scripts/guard-scope.py selftest

# THE PRIMARY CHECKOUT'S SELF-SYNC, proved by violating it in throwaway clones. It switches
# branches and moves `refs/heads/main`, which is exactly why it may never be pointed at this
# clone: the subject of a sync is the PRIMARY tree, and on this machine that is the owner's live
# rig. In `check` and never in the git hook — D18, the same standing as githooks-selftest.
sync-selftest:
	@python3 scripts/guard-scope.py classify --target sync-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/sync-selftest.py; \
	else \
		echo "sync-selftest: SKIPPED — nothing in this branch reaches scripts/primary_sync.py. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# WHAT THIS SESSION STARTED, AND NOTHING ELSE. It previews; ARGS=--confirm stops, and
# ARGS="port:N --confirm", "match:X --confirm" or "pid:N --confirm" narrows it. An agent's bare
# --confirm stops only its own session's pids (D305, the reaper stops only its own). `pkill -f` and `lsof -ti tcp:PORT` are both
# machine-wide, and both were used to clean up a session's own dev servers on 2026-09-10: the
# first also matched the owner's live capture server over their real store, the second also
# matched the desktop app's network helper, which was merely a CLIENT of the port. This target
# is the right thing to reach for instead — it signals only what is running under this checkout
# and PRINTS what it refused, so the difference is visible rather than silent.
#
# IT PREVIEWS AND PRESSES NOTHING WITHOUT `--confirm`, and exit 1 there means work is waiting —
# `make janitor`'s bargain, swallowed for the same reason: a preview finding something is the
# ORDINARY answer, not a failure. A crash or a refusal above 1 still fails loudly.
#
# NOT IN `make check` and not in the git hook: it signals processes, which is D18's line. Its
# self-test is in `check`, and touches only what it spawned under `mktemp -d`. D127.
reap:
	@python3 scripts/reap.py $(ARGS); s=$$?; [ $$s -le 1 ] || exit $$s

# In `check`, never in the git hook: it writes a temp tree and signals the processes it started
# there. Same standing as janitor-selftest. It cannot be run against this repo — the process the
# guard exists to protect is the owner's live server, and "point it at that and see" is the
# incident rather than the test — so every case runs against a throwaway checkout and a
# throwaway sibling standing in for everywhere-else. Mutation-tested: twenty-two arms, all caught.
# THAT COUNT IS A HAND SWEEP AND STAYS. `make mutate-guards` now re-runs a MECHANIZED SUBSET of
# it — 3 anchored arms here, one per rule — and `make mutate-anchors` fails the moment one of
# those anchors stops matching. The hand count is the larger history; the anchored corpus is the
# part a machine can repeat.
# Its fixture spawned every subject by an ABSOLUTE path until 2026-09-12, which is why thirteen
# arms could not see the bare sweep's blind spot — `spawn_relative` is the subject it lacked.
reap-selftest:
	@python3 scripts/guard-scope.py classify --target reap-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/reap-selftest.sh; \
	else \
		echo "reap-selftest: SKIPPED — nothing in this branch reaches scripts/reap.py. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

.PHONY: reap reap-selftest

# THE ONE BINDING THAT PROTECTS A DOLLAR, PROVED BY VIOLATING IT (D174).
# `store/submissions.py` refuses a second `identify` press over cards a live run has already
# claimed, and that refusal cannot be exercised against the real thing: the press it stops
# costs money at Anthropic, so "run two presses at the operator's store and read the invoice"
# is the incident rather than the test. Every case runs against a throwaway store under
# `mktemp -d` and the concurrent ones are real separate processes racing a real flock.
#
# IT REPRODUCES THE BUG BEFORE IT PROVES THE FIX, which is reap-selftest's rule: one case runs
# the children in the check-then-claim order anybody writes first and watches BOTH presses buy
# the same card. Without that, the case beside it proves only that something happened.
#
# In `check`, never in the git hook: D18 — it writes a temp tree and it signals processes.
# Same standing as janitor-selftest and reap-selftest. Mutation-tested: sixteen arms, all caught — two of them over its OWN floor against
# examining nothing, which is the shape `Report.render` printing `ok` for an empty findings
# list has on this side of the fence.
submission-selftest:
	@python3 scripts/guard-scope.py classify --target submission-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/submission-selftest.py; \
	else \
		echo "submission-selftest: SKIPPED — this branch does not touch the claim table it proves. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# D172'S TWO TARGETS, AND ONLY ONE OF THEM IS IN `check`.
#
# `cid-selftest` answers from the tree alone: it builds its own store under a temp
# `BANCHI_HOME` and draws its own photographs, so it is `submission-selftest`'s
# standing exactly — in `check`, never in the git hook, because it writes a temp tree
# and kills a process (D18).
#
# `cid-audit` reads the operator's 4.45 GB of real photographs, and `make check` answers
# from the tree alone — which is `make lan-check`'s reason, not a weaker one. It is its
# own target and `make status` reports when it has never been run against this store.
cid-selftest:
	@python3 scripts/guard-scope.py classify --target cid-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/cid-selftest.py; \
	else \
		echo "cid-selftest: SKIPPED — this branch does not touch the card's stable name or the photograph store. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# THE SIXTEENTH GATED TARGET (D247, owner's word 2026-09-23 on the SKU-first price-history
# rebuild: "once it's done, it only needs to be tested when touched"). Answers from the
# tree alone, same standing as `cid-selftest` right above it: a throwaway store and real
# cached-export files under `mktemp`, never the operator's own store or their real
# `inventory/.exports/`. In `check`, never in the git hook, D18 — it writes a temp store.
pricearchive-selftest:
	@python3 scripts/guard-scope.py classify --target pricearchive-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/pricearchive-selftest.py; \
	else \
		echo "pricearchive-selftest: SKIPPED — this branch does not touch price-history resolution or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# SIX MORE GATED TARGETS, SEVENTEENTH THROUGH TWENTY-SECOND (D247, owner's word
# 2026-09-23): each self-test below cited "pricearchive-selftest.py's own precedent" as its
# reason to stay out of `make check`. That precedent went stale the moment the entry above
# was wired — its own header, and each of these six, say what real caller made the wait
# wrong. Same standing as `pricearchive-selftest` and `cid-selftest`: no network, no store on
# disk but a throwaway one, D18 — none of them gate on writing the operator's own store.
archive-review-selftest:
	@python3 scripts/guard-scope.py classify --target archive-review-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/archive-review-selftest.py; \
	else \
		echo "archive-review-selftest: SKIPPED — this branch does not touch the archive review queue or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# pipeline/holdings.py, proved against in-memory fixtures, no store, no network:
# on-hand quantity, the gap guard, sealed-product exclusion. PATH GATED (D247).
holdings-selftest:
	@python3 scripts/guard-scope.py classify --target holdings-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/holdings-selftest.py; \
	else \
		echo "holdings-selftest: SKIPPED — this branch does not touch unsold-stock holdings or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# pipeline/rosterholdings.py, proved against an in-memory roster CSV, SKU list and archive,
# no store, no network: the TCG-purchase filter, the privacy floor, the product id join, the Near Mint
# printing pick, one bucket per line. PATH GATED (D247).
rosterholdings-selftest:
	@python3 scripts/guard-scope.py classify --target rosterholdings-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/rosterholdings-selftest.py; \
	else \
		echo "rosterholdings-selftest: SKIPPED — this branch does not touch the roster value report or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# pipeline/identity_checks.py's four stored-data checks, proved against literal
# fixtures, no store, no network. PATH GATED (D247).
identity-checks-selftest:
	@python3 scripts/guard-scope.py classify --target identity-checks-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/identity-checks-selftest.py; \
	else \
		echo "identity-checks-selftest: SKIPPED — this branch does not touch the stored-data identification checks or their callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# TWO INVOCATIONS: the real run, then `--mutate-to-upsert`, which MUST itself go red inside
# store/postings.py's mutated copy for the append-only property to count as proved — see the
# self-test's own header.
price-postings-selftest:
	@python3 scripts/guard-scope.py classify --target price-postings-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/price-postings-selftest.py && \
		$(PYTHON) scripts/price-postings-selftest.py --mutate-to-upsert; \
	else \
		echo "price-postings-selftest: SKIPPED — this branch does not touch the price-postings ledger or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# pipeline/productview.py and server/pipeline_routes.py:do_product_history, proved
# against a throwaway store: archive-hit and live-fallback. PATH GATED (D247).
product-history-selftest:
	@python3 scripts/guard-scope.py classify --target product-history-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/product-history-selftest.py; \
	else \
		echo "product-history-selftest: SKIPPED — this branch does not touch the per-product history route or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# pipeline/sku_number_contradictions.py, proved against literal fixtures and
# duck-typed Market fakes, no store, no network. PATH GATED (D247).
sku-number-contradictions-selftest:
	@python3 scripts/guard-scope.py classify --target sku-number-contradictions-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		$(PYTHON) scripts/sku-number-contradictions-selftest.py; \
	else \
		echo "sku-number-contradictions-selftest: SKIPPED — this branch does not touch the SKU self-contradiction check or its callers. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# Wired into `check` and `ci-check` after a test-health audit found each in neither. Not
# path gated: each runs in under four seconds, below D247's line for what a scope list is worth.

# scripts/demo-record.py's Server, proved against the output-pipe hang. No network, no store.
demo-record-selftest:
	$(PYTHON) scripts/demo-record-selftest.py

# the weekly mirror's path fence, proved red on a path outside demo-assets/mirror/, then green. No network, no store.
demo-mirror-daily-selftest:
	@python3 scripts/demo-mirror-daily.py --selftest

# the weekly mirror: buyers keep full names and every address field is blank, the wire-digest hold, a weekly launchd job, every photograph its bundle names committed (not ignored, photo store still ignored, no merge without them), and its throwaway worktree removed on every exit path (D172).
demo-mirror-daily-photos-selftest:
	@python3 scripts/demo-mirror-daily-photos-selftest.py

# the demo recorder's resume cache of answered routes, proved with a fake collector.
demo-record-resume-selftest:
	$(PYTHON) scripts/demo-record-resume-selftest.py

# the demo recorder's walk-plan subject list, proved never to grow with open orders.
demo-record-walkplan-selftest:
	$(PYTHON) scripts/demo-record-walkplan-selftest.py

# the price-history cache lifetimes, proved against a fake clock and a counting fetcher.
pricehistory-cache-selftest:
	$(PYTHON) scripts/pricehistory-cache-selftest.py

# the price-history market, proved to fail fast once the network is unreachable.
pricehistory-offline-selftest:
	$(PYTHON) scripts/pricehistory-offline-selftest.py

# the Card Ladder client's bounds, proved against a fake transport and a fake clock.
.PHONY: cardladder-selftest
cardladder-selftest:
	$(PYTHON) scripts/cardladder-selftest.py

# `banchi session` and `envfile.set_value`, proved against a synthetic Chrome cookie database: both v10 shapes, two profiles, an in-place write and no cookie value in any output.
session-cookie-selftest:
	$(VENV_GUARD)
	$(PYTHON) scripts/session-cookie-selftest.py

# the My Slabs tables and their writes (store/slabs.py), proved against a throwaway store.
.PHONY: slabs-store-selftest
slabs-store-selftest:
	$(PYTHON) scripts/slabs-store-selftest.py

# the My Slabs routes (server/slabs_routes.py), proved against the real Card Ladder client on a fake transport and a throwaway store.
.PHONY: slabs-routes-selftest
slabs-routes-selftest:
	$(PYTHON) scripts/slabs-routes-selftest.py

# scripts/repair-born-game.py, proved against a throwaway store.
repair-born-game-selftest:
	$(PYTHON) scripts/repair-born-game-selftest.py

# stock images, proved to answer offline from a warmed cache and to answer None with none.
stockimages-cache-selftest:
	$(PYTHON) scripts/stockimages-cache-selftest.py

# pipeline/sku_name_contradictions.py, proved against literal fixtures.
sku-name-contradictions-selftest:
	$(PYTHON) scripts/sku-name-contradictions-selftest.py

# the trends route, proved to reuse the archive's verified product ids.
pipeline-trends-archive-ids-selftest:
	$(PYTHON) scripts/pipeline-trends-archive-ids-selftest.py

# Does every card's name still resolve to its photograph? Reads the whole corpus,
# so it is NOT in `make check`. Three verdicts, and the third is `not known`.
cid-audit:
	@./banchi cards audit

# THE MARKET-READING TABLE, PROVED AGAINST AN INDEPENDENT REIMPLEMENTATION OF ITS OWN WALK
# (D189). `pipeline/readings.py:collect()` is compared to `golden()` — a second,
# separately-written transcription of the same two-source rule — over nine fixture shapes:
# empty, run-only, live-only, a disagreement won each direction by the clock, an unparseable
# live filename (must lose to everything, never fall back to an older readable file), adopt
# --write followed by the exact SELECT `_readings()` now performs, two adopts unchanged
# (idempotent), a new run landing between two adopts, and a run directory deleted between two
# (its SKU drops out — a cache refresh, never an accumulating ledger).
#
# IN `check`, NEVER IN THE GIT HOOK: it writes a temp store under `mktemp -d` (D18). Answers
# from the tree alone, so it is in `ci-check` too.
readings-selftest:
	@$(PYTHON) scripts/readings-selftest.py

# THE STORE-OWNED SKU TABLE, PROVED AGAINST A THROWAWAY STORE (identity-follows-sku.md §3.2,
# lane 0). Rows equal distinct ids, a second adopt over unchanged files changes nothing, an
# older file never overwrites a newer one's facts, a changed fact writes one
# `sku_facts_changed` event and keeps the row, `store/skus.py` has no delete path anywhere,
# and a version-10 store upgrades to 11 with every other table's rows intact.
#
# IN `check`, NEVER IN THE GIT HOOK: it writes a temp store under `mktemp -d` (D18). Answers
# from the tree alone (its one real-fixture read is `fixtures/riftbound_export_untouched.csv`,
# committed), so it is in `ci-check` too.
skus-selftest:
	@$(PYTHON) scripts/skus-selftest.py

# THE ONE WRITER, PROVED IN MEMORY (identity-follows-sku.md §4.1, lane 1). `bind_sku` stamps
# name/number/printed_total/rarity/set_name/condition off a skus table row for a Pokemon
# card (the catalog Number split), a Riftbound card (kept verbatim) and a Riftbound
# double-sided token cell (`T02 // T03`); `unbind_sku` round-trips a rebind back to the
# first binding, every field but `bound_at` restored exactly; SkuUnknown and GameMismatch
# both refuse before touching the card, the events list or the skus table;
# `record_identification` writes only `read_*` on a bound card and the identity too on an
# unbound one.
#
# IN `check`, NEVER IN THE GIT HOOK. Writes nothing to disk at all — no store, no `mktemp`
# (D18 does not even apply) — so it is in `ci-check` too.
identity-store-selftest:
	@$(PYTHON) scripts/identity-store-selftest.py

# THE MIGRATION'S CLASSIFIER AND THE MERGED D242 REPORT, PROVED AGAINST LITERAL
# FIXTURES (identity-follows-sku.md §5.5, §7, lane 2). Every class T1-T6 and `sku_unknown`,
# in §7.2's own order; the human-bound exclusion §5.5 requires (`answer`/`group_answer`/
# `correction`/`confirm` never re-flagged); both report halves (§4.3's three audit failures,
# and §5.5's name half/number half). `./banchi cards identity` and `scripts/
# identity-replay.py` both import this module rather than re-deriving the classifier, so
# this is the one place its logic is proved.
#
# IN `check`, NEVER IN THE GIT HOOK. Writes nothing to disk at all — no store, no `mktemp`
# (D18 does not even apply) — so it is in `ci-check` too.
identity-binding-selftest:
	@$(PYTHON) scripts/identity-binding-selftest.py

# THE REPLAY, BEFORE ANY WRITE (identity-follows-sku.md §7.4, lane 2). Takes a COPY of a
# real store (`sqlite3 <store> ".backup <copy>"`, never the live file) and asserts the six
# checks §7.4 names, importing `pipeline/identity_binding.py`'s own classifier rather than
# re-deriving it. Never `check`-gated: it needs a store copy the owner supplies, and a
# fixture cannot stand in for "did the owner's own store move in six minutes". Read-only —
# never opens `Store().write()`, never touches the copy it is given.
identity-replay:
	@$(PYTHON) scripts/identity-replay.py $(ARGS)

# THE EVIDENCE READERS, PROVED IN MEMORY (identity-follows-sku.md §5.1, lane 4 — added on
# a review finding, HIGH, 2026-09-24). `cli/requeue.py:identified` and
# `cli/resolve.py:store_payload` both carry a bound card's DISPUTED read name, never its
# bound SKU's own catalog row (D253's own subject), and both refuse loudly — never a
# silent catalog echo — on a bound card whose evidence was never recorded. THREE SEPARATE
# PROCESSES, `price-postings-selftest`'s own two-process shape extended to three: each
# `--mutate-*` run mutates `cli/resolve.py:card_reading`'s own body through a `.bak` copy,
# restored in its own `finally` before that process exits either way, and must turn at
# least one assertion red or the run itself fails (a mutation that survives means the case
# it names is not actually being tested).
#
# IN `check`, NEVER IN THE GIT HOOK — a hook context that could be interrupted mid-mutation
# is not where writing (transiently) to a real tracked file belongs.
identity-readers-selftest:
	@$(PYTHON) scripts/identity-readers-selftest.py && \
		$(PYTHON) scripts/identity-readers-selftest.py --mutate-identity-fields && \
		$(PYTHON) scripts/identity-readers-selftest.py --mutate-no-fallback && \
		$(PYTHON) scripts/identity-readers-selftest.py --mutate-no-refusal

# THE CLI WRITERS, AGAINST A REAL THROWAWAY STORE AND THE REAL CLI DISPATCH
# (identity-follows-sku.md §4.2, lane 3b). `banchi emit` upserts the matched export row
# into `skus` and THEN binds through `Inventory.bind_sku` — proved by binding on a store
# whose `skus` table starts empty, so a successful bind is proof the upsert ran first. A
# re-identification of an already-bound card (`cli/cmd_identify.py:_read_disputes_for`)
# writes only `read_*`; the bound identity does not move. `banchi join --export` and
# `banchi reconcile --live` each fill the table from EVERY row of the file they read, not
# only the rows a card matched.
#
# IN `check`, NEVER IN THE GIT HOOK: it writes a temp store under `mktemp -d` (D18). Answers
# from the tree alone (its one real-fixture read is `fixtures/sv09_export_untouched.csv`,
# committed), so it is in `ci-check` too.
identity-cli-selftest:
	@$(PYTHON) scripts/identity-cli-selftest.py

.PHONY: submission-selftest readings-selftest skus-selftest identity-store-selftest identity-binding-selftest identity-replay identity-readers-selftest identity-cli-selftest

# A GIT WRITE MUST LEAVE A TRACE THE SESSION CAN READ. On 2026-09-12 a coordinator session
# reported work as landed that had not landed, twice, through `git commit -q -F - >/dev/null
# 2>&1 <<'EOF'`: the pre-commit hook refused, the refusal went to /dev/null, and a stale
# `git log --oneline -1` was read as the new commit. `scripts/silent-write-guard.py --hook` is
# a PreToolUse hook on Bash that refuses that command — it is not a target you run, and this
# self-test is what proves it.
#
# IN `check`, NEVER IN THE GIT HOOK: it writes a temp repository. Same standing as
# reap-selftest, and for the same D18 reason. It REPRODUCES the incident rather than asserting
# about it, and it pins every legitimate `2>/dev/null` as passing — `git rev-parse … 2>/dev/null`,
# `git fetch origin -q 2>/dev/null`, `git merge --abort 2>/dev/null` — because a guard that
# fires on those is worse than no guard. Mutation-tested: twenty-one arms, nineteen caught, and
# the two survivors are proved to be one requirement covered twice.
# `make mutate-guards` carries 7 anchored arms over this guard — a mechanized subset of the
# twenty-one, not a replacement for them.
silent-write-selftest:
	@python3 scripts/guard-scope.py classify --target silent-write-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/silent-write-selftest.sh; \
	else \
		echo "silent-write-selftest: SKIPPED — nothing in this branch reaches scripts/silent-write-guard.py. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

.PHONY: silent-write-selftest

# THREE SHELL MISTAKES THIS REPO HAS ALREADY PAID FOR, refused before they run. Every one was a
# rule somebody had written down and a later session broke anyway — which is D171's ruling
# about what a rule IS, applied to three more commands:
#
#   a write outside this checkout      2026-09-06, ~1,500 lines into the owner's MAIN tree, on
#                                      main, hot-reloaded into their live capture server
#   a polling loop                     2026-09-12 twice: a `pgrep` waiter whose pattern is not
#                                      the process, and a backgrounded driver that ran 119
#                                      rounds over 3h58m across a compaction
#   a narrated wait piped to `tail`    a working `make merge` read as a hang, because the pipe
#                                      buffered its heartbeat and kept only the end of it
#
# The shared layer's guard owns `git checkout <path>`, a bare `git stash` and `git reset --hard`.
# The shared push-stray-branch ask (`plain-push-asks`) asks on a bare or `HEAD` stray push; a `-u`
# push of the branch's own name is silent there.
# `scripts/guard-shell.py --hook` is a PreToolUse hook on Bash and on Write|Edit — not a target
# you run — and this self-test is what proves it. ALL THREE INCIDENTS ARE PERFORMED in a
# throwaway repository before the guard is asked about them, which is reap-selftest's standard;
# the false positives are RUN there too, because a case that is secretly a typo passes for the
# wrong reason. IN `check`, NEVER IN THE GIT HOOK: it writes a temp repository (D18).
guard-shell-selftest:
	@python3 scripts/guard-scope.py classify --target guard-shell-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/guard-shell-selftest.sh; \
	else \
		echo "guard-shell-selftest: SKIPPED — nothing in this branch reaches scripts/guard-shell.py. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

.PHONY: guard-shell-selftest

# RETIRED. `~/.claude/bin` is claude-settings' install.sh's, and its guard refuses a session's
# write there. Banchi's own hook runs `scripts/session-teardown.sh` from
# the repo, so nothing here needs a copy. This target copies nothing.
janitor-install:
	@echo "claude-settings' install.sh owns ~/.claude/bin. This target copies nothing."
	@echo "Banchi's hook runs scripts/session-teardown.sh from the repo."

.PHONY: janitor janitor-selftest janitor-install serve-selftest sync-selftest ci-check ci-check-product ci-check-product-2 ci-check-product-3 ci-check-static ci-check-guards-1 ci-check-guards-2

# IS THE LAN URL STILL GOOD? The owner reaches this product from a phone at
# `http://banchi.lan:8000`, and nothing in this repo knows that name — the DHCP reservation
# and the DNS record are theirs, on their UniFi (D43). What this checks is the four things on
# THIS side that have to agree with it, ending with a real write, because the failure worth
# catching is silent: reads are ungated and writes are origin-checked, so a missing
# `BANCHI_LAN_NAME` leaves every screen rendering and every write answering 403.
#
# A SEPARATE `.PHONY` LINE, and that is deliberate rather than sloppy: the single line at the
# top of this file is one line that every branch adding a target edits, which makes it the
# most conflict-prone line in the Makefile. `phony_gaps` unions every `.PHONY:` it finds, so
# a second one is read exactly the same and merges without a fight.
#
# NOT IN `check`, and not for D18's reason — nothing here writes. It is out because `check`
# answers from the tree alone, and a row that resolves DNS and expects a server to be up would
# go red on a train and in every worktree. A check that fails for reasons unrelated to the
# commit is one people learn to ignore.
.PHONY: lan-check
# Is the LAN URL still good? DNS, both servers, and a real write. Reaches the
# network, so it never gates a commit.
lan-check:
	@python3 scripts/lan-check.py

# Four worktree-create.sh creations at once must all make a tree (the shared config lock).
.PHONY: worktree-create-selftest
worktree-create-selftest:
	@python3 scripts/guard-scope.py classify --target worktree-create-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/worktree-create-selftest.sh; \
	else \
		echo "worktree-create-selftest: SKIPPED — nothing in this branch reaches scripts/worktree-create.sh. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# worktree-guard.sh sets up a cloud session's clone, and installs nothing in the owner's main checkout.
.PHONY: cloud-setup-selftest
cloud-setup-selftest:
	@python3 scripts/guard-scope.py classify --target cloud-setup-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/cloud-setup-selftest.sh; \
	else \
		echo "cloud-setup-selftest: SKIPPED — nothing in this branch reaches scripts/worktree-guard.sh. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# session-teardown.sh deletes a merged worktree branch (no upstream to compare with) and keeps an unmerged one.
.PHONY: session-teardown-selftest
session-teardown-selftest:
	@python3 scripts/guard-scope.py classify --target session-teardown-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		bash scripts/session-teardown-selftest.sh; \
	else \
		echo "session-teardown-selftest: SKIPPED — nothing in this branch reaches scripts/session-teardown.sh. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# THE SERVER, DETACHED. ONE PROCESS: the API and the built app on one port (D138), restarting
# itself when you edit Python and rebuilding the app when you edit a screen.
# `make dev` and `make server` below still work; `dev` is now the hot-reload loop that runs
# BESIDE this rather than instead of it.
#
# The restart is the point rather than the convenience. docs/GATES.md records a run whose
# whole-second timestamps came from a server started before the millisecond fix landed — "a
# long-running `make server` outlives the fix that was written for it", filed there as a
# discipline. A discipline nobody can keep is what this replaces.
#
# DO NOT RUN THESE ALONGSIDE `make server`. The second one loses, loudly (EADDRINUSE). That is
# deliberate — a server that quietly moved to another port would serve a DIFFERENT store (D43).
# `make dev` is FINE alongside, and is the point: the supervisor no longer holds :5173, so Vite
# can run there with hot reload while this serves the same store on :8000.
#
# None of these four goes near `make check` or the git hook. D18: nothing that writes may run
# on the path that decides whether a commit proceeds, and `launch-agent` writes to ~/Library,
# which is the strongest form of that rule this repo has had to apply.
# `$(ARGS)` ON BOTH, AND `down`'s REFUSAL IS WHY. In the main checkout, where a launch agent
# keeps the server alive over the real store, `down` and `up ARGS=--restart` refuse and print
# `make down ARGS=--confirm     do it anyway`. That line did not work: neither target forwarded
# ARGS, so the escape hatch the guard itself names was unrunnable, and the only ways past a
# refusal that was designed to be answerable were to call `scripts/serve.py` directly or to
# reach around the guard entirely. Found 2026-09-06 by following the printed instruction.
#
# `up` takes them too, for `--no-watch` and for `--restart`, which is the bounce now.
#
# WILL NOT SERVE A PRIMARY CHECKOUT OFF MAIN (D158, D138). `BANCHI_SERVE_MAIN=off` overrides,
# printed in every refusal.
up:
	$(PORT_CLAIM)
	@$(PYTHON) scripts/serve.py up $(ARGS)

# End a held auto-restart and app build now (D176). The supervisor waits for the owner to be idle
# for five minutes, up to two hours. RUN IT ONLY AFTER THE OWNER SAID YES. From a linked worktree it
# reaches the primary checkout's supervisor, and it does nothing while nothing waits.
restart-now:
	@$(PYTHON) scripts/serve.py restart-now

# Stop the one process `make up` started.
down:
	@$(PYTHON) scripts/serve.py down $(ARGS)

# Starts the server at login and keeps it alive over the real store (main tree only); ARGS=--remove
# removes it. Generated, never tracked, and written OUTSIDE the repo into ~/Library/LaunchAgents. A
# tracked plist would carry an absolute path baked on one Mac, which is D47's failure verbatim
# — and a worktree's plist would outlive the worktree, so this refuses in a linked checkout.
launch-agent:
	@$(PYTHON) scripts/serve.py launch-agent $(ARGS)

# Foreground and blocking, like `server` below — background it from an agent session, or
# the Stop hook's harness run never gets to happen.
#
# strictPort in app/vite.config.ts, so a busy 5173 fails here instead of quietly serving on
# 5174 — where CLAUDE.md, this target and scripts/views.txt would all three be wrong.
# NO `guard-foreground` HERE SINCE D138, and its removal is the feature. The supervisor used
# to hold :5173 and this would have collided with it; it holds only the capture port now, so
# Vite runs here with hot reload against the live server — which is what alternating between
# building and operating actually needs.
dev:
	$(NPM_GUARD)
	$(PORT_CLAIM)
	@python3 scripts/reap_mark.py dev; exec npm --prefix app run dev

# Foreground and blocking, like any server. An agent that runs this in the foreground hangs
# its own turn — the Stop hook runs the harness at turn end and never gets there — so
# background it from an agent session.
#
# $(PYTHON), WHICH IS THE VENV WHERE ONE EXISTS AND BARE python3 WHERE ONE DOES NOT — and
# that keeps the property this line used to protect by naming `python3` outright. The rule was
# never "the server must run on system python3"; it was "the server must not NEED `make venv`
# first", same as `status` and `docs-audit`. It still does not: every route it has ever served
# is stdlib, and `$(PYTHON)` falls back to `python3` when no venv is there.
#
# What changed is that ONE route can now do more when Pillow is present. `POST
# /pipeline/crop-preview` draws what a reading will send, which means decoding a photograph —
# so it imports Pillow, numpy and geometry INSIDE the handler and refuses by name
# (`imaging_unavailable`) when they are absent, rather than at module scope where a missing
# dependency would stop the server booting over a preview nobody asked for. Under bare python3
# every other route is unaffected and that one says what to do.
server:
	@$(PYTHON) scripts/serve.py guard-foreground
	$(PORT_CLAIM)
	@python3 scripts/reap_mark.py server; exec $(PYTHON) server/capture_server.py

# Renders scripts/views.txt to captures/ui/; it needs `make dev` running. The manifest is an INPUT and lives beside the script that reads it. It used to point at
# captures/views.txt, which .gitignore excludes wholesale — so the one file that says which
# views matter could never be committed, and would have died with the machine that wrote it.
screenshot:
	$(NPM_GUARD)
	@scripts/screenshot.sh --manifest scripts/views.txt

# The shared `shoot` (claude-settings) over `.claude/shoot.json`, on THIS checkout's dev port: that file names the
# primary checkout's :5173, so a bare `shoot` in a linked checkout draws the main tree's app. Needs `make dev` running
# here. ARGS go to shoot, such as `--out DIR`. Writes `.serve/shoot.json`, then one PNG per route, width and theme.
shoot:
	$(PORT_CLAIM)
	@mkdir -p .serve
	@python3 -c 'import json; from server import ports; c = json.load(open(".claude/shoot.json")); c["baseUrl"] = "http://localhost:%d" % ports.dev_port(); json.dump(c, open(".serve/shoot.json", "w"))'
	@$(HOME)/.claude/bin/shoot --config .serve/shoot.json $(ARGS)

# The Fulfillment constraints table in docs/DESIGN.md, run against a real browser. Step 6
# covers one component; step 7 extends the same spec to the views it names.
#
# Deliberately NOT part of `check`: it starts a browser and a dev server, which is a
# different weight of check from the rest. That reason stood on its own even while `lint`
# was a stub and `check` could not pass at all; it still stands now that lint runs.
# IT TAKES A MACHINE-WIDE LOCK FIRST, AND THAT IS THE ONE THING D43 COULD NOT MAKE
# PER-CHECKOUT. Every tree has its own dev port, its own capture port and its own store; the
# CPU is shared, and this is the target that spends all of it — `fullyParallel` at half the
# cores, seven Chromium workers on this Mac, each with a Vite dev server compiling for it.
# Two trees running this at once starve each other and BOTH report failures that are not in
# the code: 18 of them on 2026-09-07, every one green on a re-run. See scripts/suite-lock.py
# for the measurement and D122 for the argument.
#
# IT REFUSES RATHER THAN QUEUES, and exits 75 so the refusal cannot read as a failing suite.
# `ARGS=--wait` queues instead, out loud. The `--` is what separates the guard's flags from
# the command it guards, so `ARGS` can never reach npm. `BANCHI_SUITE_LOCK=off` overrides
# the lock outright, printed in every refusal (D122).
#
# AND IT LEAVES A VERDICT BEHIND, WHICH IS HOW A SESSION WAITS FOR IT. The suite is ~90-175s
# against the 120s tool timeout an agent session runs under, so every invocation from one is
# backgrounded mid-run. `.serve/design-check.json` is what to read when it lands: verdict,
# counts, failing titles, no ANSI and no NUL bytes. It says `"verdict": "running"` from the
# moment the suite starts, so a reader can tell "still going" from "died".
#
# NEVER PIPE THIS THROUGH `tail`. `... | tail -N > file` writes nothing at all until the
# process exits, because tail buffers its whole input, so the obvious "run it and read the
# tail" produces an empty file for the entire run and no way to tell it from a dead one.
# Redirect to a file if you want the stream; read the verdict either way.
#
# THE `rm` IS WHAT MAKES A MISSING FILE MEAN SOMETHING, and it runs BEFORE the lock, so
# "no file" now covers two cases rather than one: the run died before Playwright loaded its
# config, or the lock refused it. Both are loud — a refusal prints and exits 75 — and neither
# can be mistaken for a verdict. What the `rm` buys is that the PREVIOUS run's `pass` is
# never left sitting there for a reader to believe, which is the only silent failure of the
# three. app/design-check-reporter.ts carries the rest of the argument.
#
# `ARGS` REACHES THE LOCK AND `PW_ARGS` REACHES PLAYWRIGHT, and the two are kept apart by the
# `--` on each side (D136). `.github/workflows/checks.yml` runs this suite as twelve shards with
# `--workers=2`, each handed its spec files by `scripts/browser-scope.py shard`, which packs
# whole files by measured time rather than splitting the cases. More workers on one box is
# more suite around a test, and DEBT109 records an Escape red whose cause is unread (the same
# sequence passes outside the suite; 0 of 19 recent first-attempt main reds was Escape). On the rig `PW_ARGS` is for a session that
# wants one spec — `PW_ARGS=tests/brand.spec.ts` — and nothing else.
# Each shard leaves its own `.serve/design-check.json`; on a runner that is one file per job.
design-check:
	$(NPM_GUARD)
	$(PORT_CLAIM)
	@rm -f .serve/design-check.json
	@python3 scripts/reap_mark.py design-check; python3 scripts/suite-lock.py run $(ARGS) -- npm --prefix app run design-check -- $(PW_ARGS)

# THE 300-CAPTURE CASE, about 16 minutes (owner's word). `app/tests/capture-freeze.spec.ts` skips it
# unless BANCHI_LONG_SITTING=1; CI sets that monthly and on a dispatch that asks. Same lock and
# verdict file as `design-check`, one spec.
long-sitting:
	$(NPM_GUARD)
	$(PORT_CLAIM)
	@rm -f .serve/design-check.json
	@python3 scripts/reap_mark.py design-check; BANCHI_LONG_SITTING=1 python3 scripts/suite-lock.py run $(ARGS) -- npm --prefix app run design-check -- tests/capture-freeze.spec.ts

# The lock itself, exercised by violating it — a holder, a refusal, a wait, and a holder
# killed with -9 to prove the OS releases what it took. In `check`, never in the git hook: it
# spawns processes and writes a lock directory under `mktemp -d`, which is D18's line. Same
# standing as janitor-selftest and githooks-selftest.
suite-lock-selftest:
	@python3 scripts/guard-scope.py classify --target suite-lock-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/suite-lock.py selftest; \
	else \
		echo "suite-lock-selftest: SKIPPED — this branch does not touch scripts/suite-lock.py. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# The classifier's own matcher, recipe narrowing and spec map, proved on fixtures and on the
# real tree (D215). Reads only; nothing here writes, so it sits beside
# the other guard selftests rather than on the commit path (D18).
browser-scope-selftest:
	@python3 scripts/guard-scope.py classify --target browser-scope-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/browser-scope.py selftest; \
	else \
		echo "browser-scope-selftest: SKIPPED — this branch does not touch the browser-matrix classifier or its spec map. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# The browser shard plan (`scripts/browser-scope.py`'s `plan_shards`, `shard`, `shard-refresh`) on a
# narrowed run, on the CLI line and on the refreshed table (D136). Reads the
# spec files and the times table; nothing here writes and no process is left running. COST: about 2 seconds.
browser-scope-shard-selftest:
	@python3 scripts/guard-scope.py classify --target browser-scope-shard-selftest --base origin/main; rc=$$?; \
	if [ $$rc -ne $(SKIP_CODE) ]; then \
		python3 scripts/browser-scope-shard-selftest.py; \
	else \
		echo "browser-scope-shard-selftest: SKIPPED — this branch does not touch the shard plan, the spec times or the specs it reads. BANCHI_GUARD_SCOPE=all runs it anyway."; \
	fi

# A JS media query's viewport width against what a stylesheet under app/src declares
# (D123): the pure extraction and comparison `make docs-audit`'s `js breakpoints` row
# imports, proved on fixtures by violating it and then fixing it, plus a read of the real
# tree. Reads only; nothing here writes, so it sits beside the other guard selftests.
js-breakpoints-selftest:
	@python3 scripts/js-breakpoints.py selftest

# `make docs-audit`'s `subagent override` row, proved by violating it in a real throwaway git
# repository with a REAL nested worktree — the exact shape `.claude/worktrees/<name>/` is, and
# the exact place the 2026-09-19 forgotten-override incident sat. D18: it writes a temp
# repository, so it is not in the git hook; the row it proves runs on every commit regardless.
subagent-override-selftest:
	@python3 scripts/subagent-override-selftest.py

# The same run with the 450-line progress stream dropped — same tests, same assertions,
# same `.serve/design-check.json`. The progress is only useful to a human watching live,
# and it is what makes a captured log unreadable, so a session that is going to read the
# verdict file should ask for this one.
design-check-quiet:
	$(NPM_GUARD)
	$(PORT_CLAIM)
	@rm -f .serve/design-check.json
	@python3 scripts/reap_mark.py design-check; DESIGN_CHECK_QUIET=1 python3 scripts/suite-lock.py run $(ARGS) -- npm --prefix app run design-check -- $(PW_ARGS)

# eslint over app/, config and rules in app/eslint.config.js. It began 2026-08-13 as the two
# guards docs/decisions/'s v1 bug table promised — no `facingMode` (bug 3), no `split(",")`
# CSV parsing (bug 2) — and has since gained a rule per bug this project caught itself: the
# two-argument `.then` that swallows its own success handler's throw, and `localStorage`
# outside D27's carve-out. THE COUNT IS DELIBERATELY NOT STATED: this comment said "two" while
# the config held four, and the config file is the register. The pattern is the point — a bug
# becomes a guard, so the list only grows.
#
# RUFF JOINED THIS TARGET 2026-09-01 (D82), ON A SLICE MEASURED AGAINST THIS TREE, NOT ON
# WHAT IT ENABLES BY DEFAULT. Zero-config `ruff check .` found 2,131 things on this repo,
# 79% of them three pyupgrade rules rewriting `Dict`/`Optional[X]` to PEP 585/604 syntax —
# a runtime TypeError on the system Python 3.9.6 that runs `scripts/`, unless ruff is told the target
# version, which its own default does not do. `ruff.toml` sets it and selects only
# pyflakes + bugbear + flake8-simplify; the other ~890 default-enabled rules are unmeasured
# here and stay off. Three rules in even that narrower selection produced confirmed false
# positives on this tree, each now a per-line `# noqa` with its reason rather than a
# blanket exclusion: SIM115 over a lock's flock handle and a detached child's log handle,
# both deliberately outliving the function that opens them; B023 over a test closure that
# is started and joined before the loop variable it captures rebinds; and SIM118 in
# cli/resolve.py, where `games` is the `pipeline.games` MODULE and `.keys()` is a real
# function rather than dict.keys() — applying that one broke `make harness` (T3/T4/T7,
# `TypeError: 'module' object is not iterable`) before it was caught and reverted.
#
# No `--fix`, here or in the npm script, for either language. `check` below runs this
# target, and D18 keeps anything that writes off the path that decides whether work is done.

# eslint over app/, ruff over the Python packages (D82).
lint:
	$(NPM_GUARD)
	@npm --prefix app run lint
	$(VENV_GUARD)
	$(RUFF_GUARD)
	@$(PYTHON) -m ruff check .

# mypy --strict over store/orders.py, the one Python module held to a type checker (DEBT61, the
# owner's word: try one module). `--follow-imports=silent` reports only that file's own errors; the
# rest of the tree is untyped and stays unchecked. Nothing is added to the next module until this
# one has run clean for a while.
pytypes:
	$(VENV_GUARD)
	$(MYPY_GUARD)
	@$(PYTHON) -m mypy --strict --follow-imports=silent store/orders.py

# The unit tier (docs/TESTS.md): Playwright's runner, no browser, no shared dev server.
unit:
	$(NPM_GUARD)
	@npm --prefix app run unit

# `tsc --noEmit` over app/.
typecheck:
	$(NPM_GUARD)
	@npm --prefix app run typecheck

# ------------------------------------------------------------------------------- the demo
#
# A published, static copy of this product over a store that is safe to show strangers.
#
# WHY IT IS NOT A FORK. The app is 38,705 lines and the demo differs from it in exactly two
# functions — `request()` and `photoUrl()` in app/src/server.ts, which are the only places
# this front end touches its server. So a fork would duplicate all of the code to carry none
# of the difference, and would diverge the same week: this repo took 134 commits in the three
# days before the demo was built. What differs is DATA, and data belongs in a seed script.
#
# THREE STEPS, EACH RE-RUNNABLE AND EACH FREE.
#   demo-seed    writes a demo store — real catalogue rows out of fixtures/, invented
#                positions, drawn photographs. Deterministic, so an unchanged tree rebuilds
#                byte-identically and CI does not churn the repo.
#   demo-record  spawns its own capture server over that store on its own port, sweeps every
#                GET the client can build, and writes app/demo/bundle.json. It NEVER touches
#                `make up` — on the main checkout that is the owner's live server over their
#                real inventory, and CLAUDE.md is explicit that it is not a session's to bounce.
#   demo-static  the two above, then a production build with VITE_DEMO=1.
#
# DEMO_BASE is where it will be served from. GitHub Pages puts a project site under
# /<repo>/, and a bundle built for / 404s every asset there — a failure that shows up only
# once it is published. Override it for a user site or a custom domain:
#     make demo-static DEMO_BASE=/
#
# DERIVED FROM THE REMOTE, NOT WRITTEN DOWN, and it earned that on 2026-09-06: this line
# read `/pkmnscan/` and the repository was renamed to `banchi`, so a hand-run build pointed
# at a path that now 404s. `demo.yml` took the derived route from the start — "so a rename
# cannot leave it pointing at the old one" — and the published demo followed the rename by
# itself while this default did not. A name spelled in two places agrees until the day one
# moves, which is the same argument D43 makes about the port.
#
# The fallback is a literal because there is nowhere else to read one from: a tarball with
# no `.git`, or a clone with no `origin`. It is the current name, so it is right until the
# next rename and wrong in exactly the way this comment describes — override it there.
DEMO_HOME ?= demo
# Extra flags for `scripts/demo-record.py`, past what `demo-record` already passes. Empty by
# default — an ordinary `make demo` keeps its real network, the same "best effort" reads
# every other price-history route already makes (D216).
DEMO_RECORD_ARGS ?=
DEMO_REPO := $(shell n=$$(basename -s .git "$$(git config --get remote.origin.url 2>/dev/null)" 2>/dev/null); [ -n "$$n" ] && echo "$$n" || echo banchi)
DEMO_BASE ?= /$(DEMO_REPO)/

# Curate real card photographs, and their real identifications, into `demo-assets/`.
#
# SEPARATE FROM THE SEED AND RUN RARELY, because it is the only step here that reads a real
# store and the only one whose output is TRACKED. Everything else is derived and rebuilt on
# every push; this is a deliberate act of publishing somebody's photographs, so it happens
# when a person asks for it and never as a side effect of a build.
#
# It refuses any photograph a QR decodes out of — a live code card is a bearer instrument
# and its whole identity IS that QR (D70) — and checks at full resolution, before the
# downscale, because a 1 cm symbol at 360px is a smear no decoder can read.
DEMO_PHOTO_COUNT ?= 132
DEMO_PHOTO_JOINABLE ?= 92

# Curate real card photographs into the tracked set. Needs a store:
# SOURCE=<checkout>. Refuses any photo carrying a QR.
demo-photos:
	@[ -n "$(SOURCE)" ] || { \
		echo "SOURCE=<checkout> is required — the store whose photographs to curate."; \
		echo "  e.g. make demo-photos SOURCE=~/Developer/banchi"; \
		exit 1; }
	@$(PYTHON) scripts/demo-photos.py --source "$(SOURCE)" \
	  --count $(DEMO_PHOTO_COUNT) --joinable $(DEMO_PHOTO_JOINABLE)

# Owner's Mac only: SOURCE=<checkout> names the store to scrub and commit into `demo-assets/mirror/`.
# THE PUBLISHED DEMO IS THE OWNER'S REAL STORE, SCRUBBED (owner's ruling, 2026-09-26,
# docs/specs/demo.md §13 — supersedes `demo-seed`'s invented one below as
# what `demo-static` publishes). `scripts/demo-mirror.py` reads a store COPY into gitignored
# `demo-mirror/` and writes the scrubbed output to the tracked `demo-assets/mirror/`: every
# buyer's full name, every address field blank, a shipping export rebuilt from the
# ledger, and every photograph QR-cleared and cropped under a 512 MB cap. THE OWNER'S STORE
# NEVER LEAVES THIS MAC — only `demo-assets/mirror/` is committed, and CI never runs this
# target at all: it has no store to read, and installs that committed output instead
# (`demo-mirror-install`).
demo-mirror:
	@[ -n "$(SOURCE)" ] || { \
		echo "SOURCE=<checkout> is required — the real store to snapshot and scrub."; \
		echo "  e.g. make demo-mirror SOURCE=~/Developer/banchi"; \
		exit 1; }
	@$(PYTHON) scripts/demo-mirror.py --source "$(SOURCE)" --home $(DEMO_HOME)

# Re-scrub from the existing gitignored snapshot, no SOURCE and no re-read of the real store —
# for iterating on the scrub or the recorder without paying the snapshot cost again.
demo-mirror-rebuild:
	@$(PYTHON) scripts/demo-mirror.py --home $(DEMO_HOME)

# THE WEEKLY REFRESH (demo.md §13): a launchd job on the owner's Mac, main tree only. It runs
# `demo-mirror` in a throwaway worktree and auto-merges a mirror-only PR on green CI. ARGS=--remove
# takes the job out. ARGS=--dry-run is not this target's: run `python3 scripts/demo-mirror-daily.py --dry-run`.
# Frozen: the owner holds this job off; do not reinstall it (docs/notes/demo-mirror-frozen.md).
demo-mirror-agent:
	@python3 scripts/demo-mirror-daily.py --agent $(ARGS)

# THE DAILY MARKET READ (DEBT69): one free download of the owner's own live listings, once a day, with
# a note `#/pricing` shows, then the free daily TCGCSV read (D325). `price-refresh-agent` installs the launchd job (main tree only), ARGS=--remove
# removes it. The installed job passes no flag, runs at 05:15 and at login, and skips a refresh or a sweep
# that finished today (D224). `price-refresh` runs one read now over THIS checkout's store, changes
# no price and passes --now (refresh even if today's finished) and --no-sweep unless ARGS=--sweep asks.
price-refresh:
	@$(PYTHON) scripts/price-refresh-daily.py --now $(if $(findstring --sweep,$(ARGS)),,--no-sweep) $(ARGS)
# The daily launchd job for `price-refresh` (owner's Mac, main tree only); ARGS=--remove removes it. Once per US Central day it also runs the archive sweep (D224).
price-refresh-agent:
	@python3 scripts/price-refresh-daily.py --agent $(ARGS)

# THE ONE-TIME BACKUP (DEBT67): photos/, captures/, a SQLite snapshot of the store, and the typed prices,
# codes, send receipts, markdowns and runs copied to the iCloud Drive folder `Banchi backup`. A changed
# answer keeps its earlier copy under `earlier/<date>/`. `backup` runs one copy now over THIS checkout's
# store; ARGS=--verify checks the copy read-only. `backup-agent` installs the launchd job (owner's Mac,
# main tree only; the owner has not installed it), ARGS=--remove removes it.
# `BANCHI_BACKUP_DEST` overrides the folder; its parent must exist. Nothing is ever deleted there.
backup:
	@$(PYTHON) scripts/backup-daily.py $(ARGS)
# THE WAY BACK: `make restore ARGS="<a store snapshot file in the backup folder>"`, with the app down
# (`make down`). It refuses while the store is in use, moves store.sqlite with its -wal and -shm aside into
# inventory/before-restore-<time>/, copies the named snapshot in, then copies back what else the backup holds
# (a differing prices.json and a damaged .json or .jsonl are replaced, the old ones kept). Nothing is deleted.
# Never run by the app.
.PHONY: restore
restore:
	@$(PYTHON) scripts/backup-daily.py --restore "$(ARGS)"

# The nightly launchd job `com.banchi.backup` for `backup` (owner's Mac, main tree only; not installed); ARGS=--remove removes it.
backup-agent:
	@python3 scripts/backup-daily.py --agent $(ARGS)

# CI's own step: the committed scrub, installed into app/demo/ and app/public/demo/photos/.
# Reads no store and contacts no network. `demo-static` builds from this.
demo-mirror-install:
	@$(PYTHON) scripts/demo-mirror.py --install

# Record the demo's price histories into NEW committed fixtures, on the owner's Mac only.
#
# The history host refuses the honest User-Agent (D216), and the owner allows the browser
# signature from the owner's own machine, never from CI. So this runs by hand, when the owner
# chooses, with BANCHI_TCG_USER_AGENT set, and writes a new dated directory under
# fixtures/demo-price-history/. It refuses to overwrite one. The seed and the recorder read the
# newest. NO WORKFLOW CALLS THIS TARGET.
demo-histories:
	@$(PYTHON) scripts/demo-histories.py $(ARGS)

# The store alone, built on the curated photographs. It refuses with BANCHI_HOME unset.
demo-seed:
	@BANCHI_HOME=$(DEMO_HOME) $(PYTHON) scripts/demo-seed.py --force
# THE JOIN IS THE REAL ONE, and that is the point of doing it here rather than writing a
# pricing table by hand. `identify` is the one step that costs money, so the seed fakes ONLY
# that — it writes `identifications.json` in the shape a real run leaves behind, which
# `cli/resolve.py` explicitly supports ("a hand-made or recovered identifications file").
# Everything downstream then runs for real against the real fixture exports: the catalogue
# lookup, the variant ladder, the cap arithmetic and `pricing.json` are the pipeline's own
# output, not a fixture pretending to be one. Both are free and re-runnable.
	@BANCHI_HOME=$(DEMO_HOME) ./banchi join $(DEMO_HOME)/runs/demo-box1 	  --export fixtures/riftbound_export_untouched.csv > /dev/null
	@BANCHI_HOME=$(DEMO_HOME) ./banchi join $(DEMO_HOME)/runs/demo-box3 	  --export fixtures/riftbound_export_untouched.csv > /dev/null
	@echo "  joined 2 runs against the real fixture exports"

# The bundle alone, on a throwaway server and port. A SECOND, small, real box, opt-in only — never on `demo-seed` alone (D18: the flag reaches
# a generator, never a gate). Set as a TARGET-SPECIFIC variable, which GNU Make propagates
# into every prerequisite this target pulls in, direct and indirect — so `demo-static`'s own
# chain through `demo` to `demo-seed` carries it, and a bare `make demo-seed` never does.
demo-record: export BANCHI_DEMO_EXTRA_REAL := 1
demo-record:
	@BANCHI_HOME=$(DEMO_HOME) $(PYTHON) scripts/demo-record.py $(DEMO_RECORD_ARGS)

# Seeds a demo store and records the wire; read docs/specs/demo.md first. The bundle without the build — what to run after changing a wire shape, so `git status`
# shows the recording moving with the contract it was recorded against.
demo: demo-seed demo-record

# demo-mirror-install, then a static build to dist-demo/. DEMO_BASE=<path> is
# where it will be served from.
demo-static: demo-mirror-install
	$(NPM_GUARD)
	@cd app && VITE_DEMO=1 DEMO_BASE=$(DEMO_BASE) npx vite build --outDir ../dist-demo --emptyOutDir
	@echo ""
	@echo "  demo built -> dist-demo/  (base $(DEMO_BASE))"
	@echo "  preview it: make demo-preview"

# Serve the built demo exactly as a static host would, base path and all. `vite preview`
# honours the same `base`, so a link that works here works published — which is the only
# way to catch a base-path mistake before somebody else does.
# The port is this checkout's own (`server/ports.py` `preview_port`): 4173 in the primary
# checkout, 4200-4499 elsewhere. DEMO_PORT=<n> picks one by hand. A taken port fails.
demo-preview:
	$(NPM_GUARD)
	$(PORT_CLAIM)
	@port="$(DEMO_PORT)"; \
	[ -n "$$port" ] || port=$$(python3 -c 'from server import ports; print(ports.preview_port())') || exit 1; \
	cd app && DEMO_BASE=$(DEMO_BASE) npx vite preview --outDir ../dist-demo --port "$$port" --strictPort

# `demo-freshness`, which compared app/demo/bundle.json against the wire it was recorded
# against, and `demo-determinism`, which compared two `make demo` runs' recorded CONTENT
# byte for byte, are BOTH RETIRED (L5, 2026-09-27, the test-audit plan's Q5 —
# "cut the old seed guards"). Neither ever gated a commit or a publish. Both proved only the
# invented seed's own bundle, which the published demo has not built from since the mirror — the
# published mirror never goes near `app/demo/bundle.json`. `demo-determinism` found a real
# defect once — 97 `bound_at` values differed between two runs before `bind_sku` took an
# `at` parameter, invisible to `demo-freshness` — recorded here so the finding is not lost
# with the targets.
