# Compliance scorecard

Rewritten in place on each run by compliance-check.

| Group | Score | Gold standard | Gap | Source |
| --- | --- | --- | --- | --- |
| Outcomes | in shape | in shape | supersede and restates probes read 10 files each, no hit; the rule enforcement row of make docs-audit is ok | make docs-audit |
| Outcomes: supersede | pass | in shape | in shape, 10 files | compliance_probes.py supersede . |
| Outcomes: restates | pass | in shape | in shape, 10 files | compliance_probes.py restates . |
| Roles | partial | in shape | three of the newest fixes land before their test | hand row tests-first |
| Roles: stale model raise | unknown | in shape | the local settings file is untracked and absent in this worktree | git check-ignore |
| Parallelism | in shape | in shape | worktrees are ignored and in use; the lanecap probe reads 1 file and finds no cap | compliance_probes.py lanecap . |
| Shared trees | partial | in shape | each checkout has its own ports and data; the screenshot config names one fixed port | hand row own-ports-data |
| Git | partial | in shape | main moves by pull request through a merge queue that needs all-jobs-passed; main can still be deleted | hand rows main-by-pr, branch-protection |
| Git: record slugs | pass | in shape | no added slug over 32 characters | compliance_probes.py slugs . |
| Git: silent undo history | gap | in shape | merges with no verdict record | hand row silent-undo |
| Git: remote branch pile | partial | in shape | 708 throwaway tmp-run branches on origin | git ls-remote |
| Verification | partial | in shape | every shipped screen has a shared screenshot config; loops in seven scripts wait on a sleep | hand rows screen-checks, waiter-loops |
| Verification: docs and map checks | pass | in shape | make docs-audit has no mechanical failure, make map-check passes | make docs-audit; make map-check |
| Verification: playwright apt | pass | in shape | no apt step | compliance_probes.py playwright . |
| Tokens | n/a | in shape | session practice | probes.md |
| Building | partial | in shape | at least 52 modules have no test, 34 design folders have no record | hand rows module-tests, design-records |
| Speak plainly | partial | in shape | older docs cite ids with no name | hand row cited-id-names |
| Output | in shape | in shape | 0 STE errors in the tracked docs | ste_lint.py --fail-on error --quiet |
| Reports | parent-covered | in shape | the hooks of claude-settings hold it | compliance_probes.py hooks |
| Style | n/a | in shape | session practice | probes.md |
| layout | in shape | in shape |  | none cited |
| design | in shape | in shape |  | none cited |
| design: screens named | pass | in shape | 14 route(s) in .claude/shoot.json | none cited |
| design: sizes named | pass | in shape | [1440, 820] in .claude/shoot.json | none cited |
| design: themes named | pass | in shape | ['light', 'dark'] in .claude/shoot.json | none cited |
| design: screenshot command | pass | in shape | the shared shoot reads .claude/shoot.json | none cited |
| design: token file | pass | in shape | app/src/tokens.css | none cited |
| design: ui copy | pass | in shape | 71 screen file(s) read, 0 errors. No reader covers text that .js or .ts code builds, text in braces, .astro front matter, strings in .tsx or .jsx variables | none cited |
| Copies | in shape | in shape | no copies of claude-settings things | find_copies.py . --parent |
| ios | n/a | in shape | no iOS app | no project.yml for iOS, no .xcodeproj |
| excel | n/a | in shape | no Excel or VBA file | none cited |
| words | in shape | in shape |  | none cited |
| supersede | in shape | in shape | 10 file(s) read | none cited |
| ci | unknown | in shape |  | none cited |
| ci: draft-skip | unknown | in shape | job ci-static may run on a draft and has a `run:` step that is not shown to be heavy or light (step Identify git); add ci-static to merge.lintJobs in .github/stamp.json, a list that keeps `checks`, or commit a `ci-heavy-on-draft` reading `pass - "git config --global user.email "check@example.com"" and "git config --global user.name "check"" and "python3 -c "" and "import sqlite3" and "print('sqlite3 module version:', sqlite3.version)" and "print('SQLite library version:', sqlite3.sqlite_version)" and "conn = sqlite3.connect(':memory:')" and "try:" and "conn.execute(\"CREATE VIRTUAL TABLE t USING fts5(x)\")" and "except sqlite3.OperationalError as exc:" and "raise SystemExit(" and "f'FTS5 is not compiled into this Python\'s SQLite (sqlite3 {sqlite3.sqlite_version}): {exc}. '" and "'do_search (store/db.py:_add_search_index) cannot run without it.'" and ")" and "print('FTS5 is available.')" and """ and "set -eu" and "cached="$(dirname "$RUNNER_WORKSPACE")/_actions/swlshiv/claude-settings"" and "set -- "$cached"/*/" and "if [ "$#" -ne 1 ] \|\| [ ! -d "$1" ]; then" and "echo "expected exactly one claude-settings download under $cached, found: $*" >&2" and "exit 1" and "fi" and "root="${1%/}"" and "npm ci --prefix "$root" --ignore-scripts" and "echo "CLAUDE_SETTINGS_DIR=$root" >> "$GITHUB_ENV"" and "set -o pipefail" and "log="$RUNNER_TEMP/make-ci-check-static.log"" and "rc=0" and "make ci-check-static 2>&1 \| tee "$log" \|\| rc=$?" and "scripts/ci-skip-count.sh ci-check-static "$log"" and "exit "$rc"" (ran <the git grep that finds each quote>)`, or add these quotes to the one it has | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job revert-guard may run on a draft and has a `run:` step that is not shown to be heavy or light (step revert guard); add revert-guard to merge.lintJobs in .github/stamp.json, a list that keeps `checks`, or commit a `ci-heavy-on-draft` reading `pass - "python3 scripts/revert-audit.py branch --upstream "origin/$BASE_REF"" (ran <the git grep that finds each quote>)`, or add these quotes to the one it has | .github/workflows/checks.yml |
| ci: pull-request | pass | in shape | runs on ready_for_review | .github/workflows/checks.yml |
| ci: queue-ready | pass | in shape | merge_group trigger, rollup and diff bases read well | .github/workflows/checks.yml |
| ci: edited-tests | pass | in shape | job touched: runs on each draft push | .github/workflows/lane-touched-tests.yml |
| ci: shared-checks | pass | in shape | each shared check that this repo's files ask for is called with no narrowing input, in a job that all-jobs-passed needs | .github/workflows |
| ci: group-clash | pass | in shape | no job's concurrency group is its workflow's group | none cited |
| ci: hang-stop | pass | in shape | each `run:` step runs under hang-shell, each checkout has a silence stop for git, and no job or step caps its time | none cited |
| Test-pick | partial | in shape | 14 of 20 changes can skip a test, no missing test | pick_check.py |
| Test-pick: no-rule | gap | in shape | 5 paths, 3 of them scripts that hold their self-test in the same file | docs/notes/ci-test-pick-gaps.md |
| Test-pick: shared | partial | in shape | 14 paths pick more than half of 72 suites, wide by nature | docs/notes/ci-test-pick-gaps.md |
| facts | in shape | in shape | 0 claim(s) checked in 0 record(s) | none cited |
| hand | in shape | in shape | child 16a52a22a577dc4253bd11ca22466fe6c33dc82c, parent 945ea418e5fb9002c0a0b994dfff1ff76874e30f | none cited |
| hand: ci-rollup-job | pass | in shape | "all-jobs-passed:" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-rollup-needs | pass | in shape | "needs: [scope, ci-check, ci-static, revert-guard, records, checks" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-required-checks | pass | in shape | "all-jobs-passed" | ran gh api repos/swlshiv/banchi/rules/branches/main |
| hand: ci-pr-types | pass | in shape | "types: [opened, synchronize, reopened, ready_for_review]" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml .github/workflows/cancel-on-close.yml |
| hand: ci-heavy-on-draft | pass | in shape | "needs.scope.outputs.pr_full != 'false'" and "git config --global user.email "check@example.com"" and "git config --global user.name "check"" and "python3 -c "" and "import sqlite3" and "print('sqlite3 module version:', sqlite3.version)" and "print('SQLite library version:', sqlite3.sqlite_version)" and "conn = sqlite3.connect(':memory:')" and "try:" and "conn.execute(\"CREATE VIRTUAL TABLE t USING fts5(x)\")" and "except sqlite3.OperationalError as exc:" and "raise SystemExit(" and "f'FTS5 is not compiled into this Python\'s SQLite (sqlite3 {sqlite3.sqlite_version}): {exc}. '" and "'do_search (store/db.py:_add_search_index) cannot run without it.'" and ")" and "print('FTS5 is available.')" and """ and "set -eu" and "cached="$(dirname "$RUNNER_WORKSPACE")/_actions/swlshiv/claude-settings"" and "set -- "$cached"/*/" and "if [ "$#" -ne 1 ] \|\| [ ! -d "$1" ]; then" and "echo "expected exactly one claude-settings download under $cached, found: $*" >&2" and "exit 1" and "fi" and "root="${1%/}"" and "npm ci --prefix "$root" --ignore-scripts" and "echo "CLAUDE_SETTINGS_DIR=$root" >> "$GITHUB_ENV"" and "set -o pipefail" and "log="$RUNNER_TEMP/make-ci-check-static.log"" and "rc=0" and "make ci-check-static 2>&1 \| tee "$log" \|\| rc=$?" and "scripts/ci-skip-count.sh ci-check-static "$log"" and "exit "$rc"" and "python3 scripts/revert-audit.py branch --upstream "origin/$BASE_REF"" | ran git grep -nF "<each quote>" -- .github/workflows/checks.yml |
| hand: ci-run-groups | pass | in shape | "cancel-in-progress: ${{ github.event_name == 'pull_request' }}" | ran git grep -nF "<the quote>" -- .github/workflows/demo.yml .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml .github/workflows/cancel-on-close.yml |
| hand: ci-action-pins | pass | in shape | "swlshiv/claude-settings/*: ref-pin" | ran git grep -nF "<the quote>" -- .github/zizmor.yml .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml |
| hand: ci-checkout-creds | pass | in shape | "persist-credentials: false" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/demo.yml .github/workflows/lane-touched-tests.yml .github/workflows/mac.yml .github/workflows/pages.yml .github/workflows/readme-links.yml .github/workflows/try.yml |
| hand: ci-token-scope | pass | in shape | "contents: read" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/cancel-on-close.yml .github/workflows/demo.yml .github/workflows/lane-touched-tests.yml .github/workflows/mac.yml .github/workflows/try.yml .github/workflows/readme-links.yml .github/workflows/pages.yml .github/workflows/dropped-start-alarm.yml |
| hand: ci-pr-target | pass | in shape | "no match, exit 1" | ran git grep -n pull_request_target HEAD -- .github/workflows |
| hand: ci-job-ifs | pass | in shape | "needs.scope.outputs.pr_full != 'false'" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-done | pass | in shape | "actions/ci-done-comment@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-pipe-exit | pass | in shape | "set -o pipefail" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-audit-step | pass | in shape | "swlshiv/claude-settings/actions/zizmor@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-fetch-depth | pass | in shape | "reads the merge base with `origin/main`" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-shard-guard | pass | in shape | "every spec runs: whole on one shard, or as all of its halves" | ran git grep -nF "<the quote>" -- scripts/browser-scope.py |
| hand: ci-longest-job | gap | in shape | queue runs wait on a design-check shard, which is split 12 ways; a draft waits on the touched job of lane-touched-tests.yml, 1232 to 1738 s, which is not split | runs 52029872734, 52027837189, 52025804767, 52027561640, 52021462805, 52010152946 |
| hand: ci-hang-unread | pass | in shape | n/a: no job calls a remote reusable workflow and the tree tracks no action.yml | none cited |
| hand: ci-coverage | pass | in shape | "target: [ci-check-product, ci-check-product-2" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-queue-narrowing | pass | in shape | n/a: no scope output narrows a queue run, design-check reads merge_group first | none cited |
| hand: readme-serves-person | pass | in shape | "It is for one seller" | ran git grep -nF "<the quote>" -- README.md |
| hand: local-rule-checks | gap | in shape | three working rules name no check and no reason: the `Done:` and `Next:` lines, where a design lands, and the fixture facts kept at a compaction | CLAUDE.md |
| hand: tests-first | gap | in shape | of the newest fixes, d91393bc2, eea8d566f and fc20a81a0 have no Red-run, and each test comes after its fix | commit 6e314c355, e8dd45eae, 1e34bd6a5 |
| hand: model-raise | pass | in shape | n/a: no raise | none cited |
| hand: lane-worktrees | pass | in shape | ".claude/worktrees/" | ran git grep -nF "<the quote>" -- .gitignore |
| hand: own-ports-data | gap | in shape | the screenshot config fixes the main checkout's port 5173, so a linked checkout shoots the wrong tree | .claude/shoot.json, docs/debts/notes.md |
| hand: main-by-pr | pass | in shape | "subprocess.run([str(MERGE), num, "--confirm"]" | ran git grep -nF "<the quote>" -- scripts/demo-mirror-daily.py |
| hand: branch-protection | gap | in shape | main can be deleted: allow_deletions is true and the ruleset has no deletion rule | ran gh api repos/swlshiv/banchi/branches/main/protection |
| hand: record-files | gap | in shape | one debt file holds 24 separate gaps | docs/debts/008-recorded-and-correctly-unfixed.md |
| hand: records-page | pass | in shape | "uses: swlshiv/claude-settings/actions/pages@stable" | ran git grep -nF "<the quote>" -- .github/workflows/pages.yml |
| hand: silent-undo | gap | in shape | merges with no verdict record, such as 91f23d3f7, 7fbaa0e2c, ad5569645 and e58d6b1af | ran check_silent_undo history functions over the newest 92 merges |
| hand: label-runs | pass | in shape | n/a: no workflow under .github/workflows names labeled or unlabeled | none cited |
| hand: screen-checks | pass | in shape | "for (const route of ROUTE_TABLE) {" | ran git grep -nF "<the quote>" -- app/tests/scaffold.spec.ts |
| hand: waiter-loops | gap | in shape | loops that sleep to wait on a condition | scripts/demo-mirror-daily.py, scripts/demo-record.py, scripts/price-refresh-daily.py, scripts/serve.py, scripts/suite-lock.py, scripts/sweep-memory.py, scripts/sweep_scratch.py |
| hand: folder-rules | pass | in shape | "A rule that matters under one folder lives in" | ran git grep -nF "<the quote>" -- CLAUDE.md |
| hand: module-tests | gap | in shape | at least 52 tracked modules are named or imported by no test, such as cli/cmd_sku_name_contradictions.py and geometry/model/rebuild.py | docs/notes/compliance-hand-gaps.md |
| hand: design-records | gap | in shape | 34 of 37 design folders under docs/design have a path that no decision or spec names | docs/notes/compliance-hand-gaps.md |
| hand: cited-id-names | gap | in shape | older docs cite ids with no name, each is named when its file is next rewritten | docs/notes/compliance-hand-gaps.md |
| hand: child-prose-ste | pass | in shape | "0 errors" | ran python3 /root/claude-settings/lint/ste_lint.py --fail-on error --quiet <tracked *.md> |
