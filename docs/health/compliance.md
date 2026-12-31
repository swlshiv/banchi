# Compliance scorecard

Rewritten in place on each run by compliance-check.

| Group | Score | Gold standard | Gap | Source |
| --- | --- | --- | --- | --- |
| Outcomes | partial | in shape | two working rules name no check or are explained at length | hand row local-rule-checks |
| Outcomes: supersede | pass | in shape | in shape, 10 files | compliance_probes.py supersede . |
| Outcomes: restates | pass | in shape | in shape, 10 files | compliance_probes.py restates . |
| Outcomes: lag | pass | in shape | in shape | compliance_probes.py lag . |
| Roles | partial | in shape | one product change landed with no test commit and no Red-run line | hand row tests-first |
| Roles: model raise | pass | in shape | no raise | hand row model-raise |
| Parallelism | in shape | in shape | .claude/worktrees is ignored, and the lanecap probe reads 1 file and finds no cap | compliance_probes.py lanecap . |
| Shared trees | partial | in shape | the scripts probe flags 8 files | compliance_probes.py scripts . |
| Shared trees: hooks | pass | in shape | the live hooks equal the parent's | compliance_probes.py hooks |
| Shared trees: hook paths | pass | in shape | in shape | compliance_probes.py hookpaths . |
| Shared trees: guard lifts | pass | in shape | in shape | compliance_probes.py lifts . |
| Shared trees: start hooks | pass | in shape | in shape | compliance_probes.py start-hooks . |
| Shared trees: scripts | gap | in shape | 7 files launch a browser with no mock keychain: app/tests/review.spec.ts, app/tests/stability.spec.ts, two files under docs/design-refs/h-palettes/method, scripts/build-lockup.mjs, scripts/build-mark.mjs, scripts/screenshot.mjs. The 8th hit, a machine-wide kill in scripts/reap-selftest.sh, looks like a false alarm: its lsof call only counts holders | compliance_probes.py scripts . |
| Git | partial | in shape | main can still be deleted, merges drop lines with no verdict, 138 record names are long, and one debt file holds 22 gaps | hand rows branch-protection, silent-undo, record-files |
| Git: record slugs | gap | in shape | 138 names over 32 characters, all of numbered records. None is renamed: the records check, actions/stamp of claude-settings, refuses a rename on a branch, because a numbered record keeps its key | compliance_probes.py slugs . |
| Git: stale cites | pass | in shape | in shape | compliance_probes.py stale-cites . |
| Git: artifact links | pass | in shape | in shape | compliance_probes.py artifacts . |
| Git: conflict markers | pass | in shape | none | compliance_probes.py markers . |
| Git: secrets | pass | in shape | no secret file name and no private key | compliance_probes.py secrets . |
| Git: remote branch pile | pass | in shape | 4 tmp-run branches on origin, and 315 of 389 heads are archive branches | git ls-remote --heads origin |
| Verification | partial | in shape | screen, save, request, waiter, own-check, temp-file and pin rows are gaps | hand rows below |
| Verification: docs and map checks | partial | in shape | make map-check passes. make docs-audit fails one row, paths, in a linked worktree: it cannot find the refusal log that docs/map/scripts.md names | make docs-audit; make map-check |
| Verification: playwright apt | pass | in shape | no apt step | compliance_probes.py playwright . |
| Verification: test suites | n/a | in shape | no Python test file, and no flag that lets zero cases pass | compliance_probes.py suites . |
| Tokens | in shape | in shape | map-check passes, and a rule for one folder is path-scoped | compliance_probes.py map .; hand row folder-rules |
| Building | out | in shape | the lists probe finds values spelled in two files, product modules have no test and design folders have no record | compliance_probes.py lists . |
| Building: lists | gap | in shape | 198 items: 80 in vendor/, 35 in scripts/, 34 in demo-assets/, 18 in store/, 11 in pipeline/ and 20 elsewhere. The vendor and demo-data hits are likely false alarms | compliance_probes.py lists . |
| Speak plainly | partial | in shape | many Markdown lines cite an id with no name | hand row cited-id-names |
| Output | in shape | in shape | 0 STE errors in the tracked docs, and the ui copy item passes | ste_lint.py --fail-on error --quiet |
| Reports | parent-covered | in shape | the hooks of claude-settings hold it | compliance_probes.py hooks |
| Style | n/a | in shape | session practice | probes.md |
| layout | in shape | in shape |  | none cited |
| design | partial | in shape |  | none cited |
| design: screens named | pass | in shape | 14 route(s) in .claude/shoot.json | none cited |
| design: sizes named | pass | in shape | [1440, 820] in .claude/shoot.json | none cited |
| design: themes named | pass | in shape | ['light', 'dark'] in .claude/shoot.json | none cited |
| design: screenshot command | partial | in shape | own command beside .claude/shoot.json: scripts/screenshot.mjs | none cited |
| design: token file | pass | in shape | app/src/tokens.css | none cited |
| design: ui copy | pass | in shape | 73 screen file(s) read, 0 errors. No reader covers text that .js or .ts code builds, text in braces, .astro front matter, strings in .tsx or .jsx variables, one-word Swift strings | none cited |
| design: own shared tool | pass | in shape | no script takes the name of a tool in bin/ | none cited |
| Copies | in shape | in shape | no copies of claude-settings things | find_copies.py . |
| ios | n/a | in shape | no iOS app | no project.yml for iOS, no .xcodeproj |
| excel | n/a | in shape | no Excel or VBA file | none cited |
| words | in shape | in shape |  | none cited |
| supersede | in shape | in shape | 10 file(s) read | none cited |
| ci | out | in shape |  | none cited |
| ci: draft-skip | unknown | in shape | job scope may run on a draft and runs an action of unknown weight (step swlshiv/claude-settings/actions/full-run-once@stable) | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job ci-check: its `if:` or a job it needs cannot be read, or depends on an output | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job ci-static may run on a draft and has a `run:` step that is not shown to be heavy or light (step Identify git); add ci-static to merge.lintJobs in .github/stamp.json, a list that keeps `checks`, or commit a `ci-heavy-on-draft` reading `pass - "git config --global user.email "check@example.com"" and "git config --global user.name "check"" and "python3 -c "" and "import sqlite3" and "print('sqlite3 module version:', sqlite3.version)" and "print('SQLite library version:', sqlite3.sqlite_version)" and "conn = sqlite3.connect(':memory:')" and "try:" and "conn.execute(\"CREATE VIRTUAL TABLE t USING fts5(x)\")" and "except sqlite3.OperationalError as exc:" and "raise SystemExit(" and "f'FTS5 is not compiled into this Python\'s SQLite (sqlite3 {sqlite3.sqlite_version}): {exc}. '" and "'do_search (store/db.py:_add_search_index) cannot run without it.'" and ")" and "print('FTS5 is available.')" and """ and "set -eu" and "cached="$(dirname "$RUNNER_WORKSPACE")/_actions/swlshiv/claude-settings"" and "set -- "$cached"/*/" and "if [ "$#" -ne 1 ] \|\| [ ! -d "$1" ]; then" and "echo "expected exactly one claude-settings download under $cached, found: $*" >&2" and "exit 1" and "fi" and "root="${1%/}"" and "npm ci --prefix "$root" --ignore-scripts" and "echo "CLAUDE_SETTINGS_DIR=$root" >> "$GITHUB_ENV"" and "set -o pipefail" and "log="$RUNNER_TEMP/make-ci-check-static.log"" and "rc=0" and "make ci-check-static 2>&1 \| tee "$log" \|\| rc=$?" and "scripts/ci-skip-count.sh ci-check-static "$log"" and "exit "$rc"" (ran <the git grep that finds each quote>)`, or add these quotes to the one it has | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job revert-guard may run on a draft and has a `run:` step that is not shown to be heavy or light (step revert guard); add revert-guard to merge.lintJobs in .github/stamp.json, a list that keeps `checks`, or commit a `ci-heavy-on-draft` reading `pass - "python3 scripts/revert-audit.py branch --upstream "origin/$BASE_REF"" (ran <the git grep that finds each quote>)`, or add these quotes to the one it has | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job mutation-report: its `if:` or a job it needs cannot be read, or depends on an output | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job already-passed: its `if:` or a job it needs cannot be read, or depends on an output | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job browser-scope: its `if:` or a job it needs cannot be read, or depends on an output | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job design-check: its `if:` or a job it needs cannot be read, or depends on an output | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job design-check-passed: its `if:` or a job it needs cannot be read, or depends on an output | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job ci-check: whether it runs on merge_group cannot be read | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job mutation-report: whether it runs on merge_group cannot be read | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job already-passed: whether it runs on merge_group cannot be read | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job browser-scope: whether it runs on merge_group cannot be read | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job design-check: whether it runs on merge_group cannot be read | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job design-check-passed: whether it runs on merge_group cannot be read | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job design-check-passed: step Say when the shard times table is far of may not run on merge_group (if: steps.gate.outputs.record == 'true'); write this step's `if:` as `github.event_name == 'merge_group' \|\| (...)` | .github/workflows/checks.yml |
| ci: scope-flag | gap | in shape | job design-check-passed: step Say when the shard times table is far of skips on a push: `steps.gate.outputs.record` is 'false' there by default; write that test as `(steps.gate.outputs.record == 'true' \|\| github.event_name != 'pull_request')` | .github/workflows/checks.yml |
| ci: pull-request | pass | in shape | runs on ready_for_review | .github/workflows/checks.yml |
| ci: rollup | pass | in shape | each job that runs on a ready pull request is in needs:, and this repo's CI checks that on each run | .github/workflows/checks.yml |
| ci: edited-tests | pass | in shape | job parts: runs on each draft push | .github/workflows/lane-touched-tests.yml |
| ci: shared-checks | pass | in shape | each shared check that this repo's files ask for is called with no narrowing input, in a job that all-jobs-passed needs | .github/workflows |
| ci: action-pins | pass | in shape | each uses: is a full commit SHA, this repo's own action, or a claude-settings action at @stable | none cited |
| ci: checkout-creds | pass | in shape | each actions/checkout sets persist-credentials: false | none cited |
| ci: pipe-exit | pass | in shape | no check loses its exit code to tail or head | none cited |
| ci: fetch-depth | pass | in shape | each full-history checkout has a comment about its reader; a person judges whether it is the true one | none cited |
| ci: group-clash | pass | in shape | no job's concurrency group is its workflow's group | none cited |
| ci: hang-stop | pass | in shape | each `run:` step runs under hang-shell, each checkout has a silence stop for git, and no job, step or command caps its time | none cited |
| test-pick | out | in shape | skip-any: 18 of 20 | pick_check.py |
| test-pick: no-rule | gap | in shape | docs/debts/ORDER.json; total: 1 | pick_check.py |
| test-pick: shared | partial | in shape | cli/__main__.py 59/79, cli/cmd_identify.py 59/79, cli/cmd_reprice.py 59/79; showing 3 of 24 | pick_check.py |
| tool-versions | in shape | in shape |  | none cited |
| tool-versions: node | pass | in shape | 22 in .tool-versions, and each setup step matches it | none cited |
| tool-versions: python | pass | in shape | 3.12 is older than 3.15, with its reason | .tool-versions:3 |
| facts | in shape | in shape | 0 claim(s) checked in 0 record(s) | none cited |
| hand | in shape | in shape | child dd5cdc3bf2a9a006b7bf60898c15987ff098d1b4, parent 72c3cc79fd8b2b1ee663380ad470ea4aa255d46a | none cited |
| hand: ci-rollup-job | pass | in shape | "all-jobs-passed:" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-rollup-needs | pass | in shape | "needs: [scope, ci-check, ci-static, revert-guard, records, checks" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-required-checks | pass | in shape | "all-jobs-passed" | ran gh api repos/swlshiv/banchi/rules/branches/main |
| hand: ci-pr-types | pass | in shape | "types: [opened, synchronize, reopened, ready_for_review]" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-heavy-on-draft | pass | in shape | "git config --global user.email "check@example.com"" and "git config --global user.name "check"" and "python3 -c "" and "import sqlite3" and "print('sqlite3 module version:', sqlite3.version)" and "print('SQLite library version:', sqlite3.sqlite_version)" and "conn = sqlite3.connect(':memory:')" and "try:" and "conn.execute(\"CREATE VIRTUAL TABLE t USING fts5(x)\")" and "except sqlite3.OperationalError as exc:" and "raise SystemExit(" and "f'FTS5 is not compiled into this Python\'s SQLite (sqlite3 {sqlite3.sqlite_version}): {exc}. '" and "'do_search (store/db.py:_add_search_index) cannot run without it.'" and ")" and "print('FTS5 is available.')" and """ and "set -eu" and "cached="$(dirname "$RUNNER_WORKSPACE")/_actions/swlshiv/claude-settings"" and "set -- "$cached"/*/" and "if [ "$#" -ne 1 ] \|\| [ ! -d "$1" ]; then" and "echo "expected exactly one claude-settings download under $cached, found: $*" >&2" and "exit 1" and "fi" and "root="${1%/}"" and "npm ci --prefix "$root" --ignore-scripts" and "echo "CLAUDE_SETTINGS_DIR=$root" >> "$GITHUB_ENV"" and "set -o pipefail" and "log="$RUNNER_TEMP/make-ci-check-static.log"" and "rc=0" and "make ci-check-static 2>&1 \| tee "$log" \|\| rc=$?" and "scripts/ci-skip-count.sh ci-check-static "$log"" and "exit "$rc"" and "python3 scripts/revert-audit.py branch --upstream "origin/$BASE_REF"" | ran git grep -nF "<each quote>" -- .github/workflows/checks.yml |
| hand: ci-run-groups | pass | in shape | "cancel-in-progress: ${{ github.event_name == 'pull_request' }}" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-action-pins | pass | in shape | "swlshiv/claude-settings/*: ref-pin" | ran git grep -nF "<the quote>" -- .github/zizmor.yml |
| hand: ci-checkout-creds | pass | in shape | "persist-credentials: false" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-token-scope | pass | in shape | "contents: read" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-pr-target | pass | in shape | "no match, exit 1" | ran git grep -n pull_request_target HEAD -- .github/workflows |
| hand: ci-job-ifs | pass | in shape | "needs.scope.outputs.pr_full != 'false'" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-done | pass | in shape | "actions/ci-done-comment@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-pipe-exit | pass | in shape | "a lost measurement must not turn a green shard red" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-audit-step | pass | in shape | "swlshiv/claude-settings/actions/zizmor@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-fetch-depth | pass | in shape | "the stamp check, the STE lint and the slug-length step diff against the base" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-shard-guard | pass | in shape | "every spec runs: whole on one shard, or as all of its halves" | ran git grep -nF "<the quote>" -- scripts/browser-scope.py |
| hand: ci-longest-job | gap | in shape | a draft waits on one job per edited spec, and the slow ones have one run each: gallery.spec.ts 1158 s (run 52946380618), capture-section.spec.ts 861 s (run 52942647582). A file is cut only above the mean shard load (D328). Merge queue and daily runs are measured over several runs and end on one of 12 packed shards; the three daily runs ended on shard 8, 203 to 411 s late, and all predate the shard table re-time of 2026-12-31 | runs 52961032962, 52959572548, 52956745801, 52893502099, 52670596229, 52441398620, 52946380618, 52942647582 |
| hand: ci-hang-unread | pass | in shape | n/a: no job calls a remote reusable workflow, the one job-level call is $/.github/workflows/try.yml, and the tree tracks no action.yml or action.yaml | none cited |
| hand: ci-coverage | pass | in shape | "target: [ci-check-product, ci-check-product-2" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-queue-narrowing | pass | in shape | n/a: no scope output narrows a queue run: design-check reads merge_group first, the spec pick is all outside a pull request, and full-run-once skips only a hand-started run | none cited |
| hand: ci-self-hosted | pass | in shape | "runs-on: macos-26" | ran git grep -nF "<the quote>" -- .github/workflows/mac.yml |
| hand: tests-first | gap | in shape | in the newest 40 non-merge commits, 8e74ec7e5 (demo-preview takes this checkout's port) changed server/ports.py with no test commit and no Red-run line, and no test names preview_port | commit 8e74ec7e5 |
| hand: model-raise | pass | in shape | n/a: no raise, .claude/settings.json names no SUBAGENT_MODEL and no _agentCapUntil | none cited |
| hand: lane-worktrees | pass | in shape | ".claude/worktrees/" | ran git grep -nF "<the quote>" -- .gitignore |
| hand: own-ports-data | pass | in shape | "json.dump(c, open(".serve/shoot.json", "w"))" | ran git grep -nF "<the quote>" -- Makefile |
| hand: main-by-pr | pass | in shape | "subprocess.run([str(MERGE), num, "--confirm"]" | ran git grep -nF "<the quote>" -- scripts/demo-mirror-daily.py |
| hand: branch-protection | gap | in shape | main can be deleted: classic protection has allow_deletions true and the ruleset has no deletion rule. Force-push is blocked by the classic protection, and requiredChecks matches GitHub's list | ran gh api repos/swlshiv/banchi/branches/main/protection; gh api repos/swlshiv/banchi/rules/branches/main |
| hand: record-files | gap | in shape | 138 record names are over 32 characters, and the records check of claude-settings refuses to rename a numbered record on a branch. One debt file, DEBT8 (recorded and correctly unfixed), holds 22 gaps | ran compliance_probes.py slugs .; git grep -c "^- \*\*" -- docs/debts/008-recorded-and-correctly-unfixed.md |
| hand: records-page | pass | in shape | "uses: swlshiv/claude-settings/actions/pages@stable" | ran git grep -nF "<the quote>" -- .github/workflows/pages.yml |
| hand: silent-undo | gap | in shape | merges drop lines and no record holds a verdict for them: ad5569645, e58d6b1af, 91f23d3f7 and 7fbaa0e2c each still have hits. The newest 40 first-parent merges have none. The full-history scan did not finish, so the total is unknown | ran check_silent_undo.audit_item with window 0 on those four merges and the newest 40 first-parent merges |
| hand: label-runs | pass | in shape | n/a: no workflow under .github/workflows names labeled or unlabeled | none cited |
| hand: screen-checks | gap | in shape | no check draws each screen at each size in each theme: the contrast spec draws all four themes at 1440 only, and shoot.json takes light and dark only. label_once.py was not run on any page | ran grep -n "setViewport" app/tests/theme-contrast.spec.ts |
| hand: presses-never-wait | gap | in shape | Inventory refuses Mark sold on another copy while a sale is out (D57, and a test holds it). Box page presses in BoxBrowse.tsx return early while busy. Review answers no longer wait. How many presses of how many wait with no reason was not counted | ran git grep -nF "a Mark sold on another copy stays refused while a sale is out" -- app/tests/inventory.spec.ts; grep -n "if (busy) return" app/src/BoxBrowse.tsx |
| hand: save-tests | gap | in shape | only the Review receipt was found holding ux-saved-means-saved (searched test titles and not-shown asserts only). Burst order, undo of an unsent sale and a failed sale have tests on Orders | ran git grep -nF -e "digits pressed in a burst all take effect at once" -e "Undo on a sale still queued cancels it with no server call" -e "the next queued sale still sends" -- app/tests |
| hand: route-trips | gap | in shape | the read budget lets these grow from S to 2S: GET /capture/sitting sql 185 to 341, GET /orders sql 186 to 336, GET /search sql 175 to 325, GET /pipeline/pricing sql 44 to 47 and read_export 3 to 6, GET /pipeline/value sql 218 to 371, POST /inventory/copies sql 46 to 70. It leaves out GET /tcg/sets, POST /orders/picks and POST /pipeline/crop-preview | ran grep -n -A14 "^KNOWN_OVER = " harness/tests/t7/read_budget.py |
| hand: screen-requests | gap | in shape | the request budget counts a repeat only while the same read is still open, so a later repeat passes, and it leaves out #/fulfillment and #/gallery | ran git grep -nF -e "paths asked again while the same read was still open" -e "EXCLUDED_FROM_SWEEP = " -- app/tests |
| hand: waiter-loops | gap | in shape | loops sleep to wait on a condition in tool scripts and self-tests: scripts/demo-mirror-daily.py, scripts/serve.py, scripts/suite-lock.py, scripts/sweep-memory.py, scripts/worktree-create-selftest.sh and others | ran compliance_probes sleep_hits and read the loops |
| hand: own-checks | gap | in shape | the capability homes row reads a file that it cannot parse as no use of a primitive: its _uses function returns [] on SyntaxError, and a probe source read 0 uses against 1. The other checks were not all read | ran docs_audit.capability_homes._uses on a source with a syntax error; scripts/docs_audit/capability_homes.py |
| hand: test-temp-files | gap | in shape | test calls dated 2026-10-23 or later write temp files outside the run_folder helper of harness/tests/home.py, such as mkdtemp in harness/tests/t7/send_markdown.py and TemporaryDirectory in harness/tests/t7/common.py | ran git blame on those two files |
| hand: old-pins | gap | in shape | at least seven pins were a major version behind on the day written and give no reason: anthropic>=0.69, Pillow>=9, numpy>=1.21, typescript ^5.9.0, @vitejs/plugin-react ^5.0.0, vite ^7.1.0 and node 22. Each has a note that says no reason is recorded | ran a PyPI, npm and nodejs.org release-date read; the seven pin notes |
| hand: ios-by-hand | pass | in shape | n/a: no iOS app, the tree tracks no project.yml or .xcodeproj, and identify/printread.swift is a Mac script | none cited |
| hand: folder-rules | pass | in shape | "A rule that matters under one folder lives in" | ran git grep -nF "<the quote>" -- CLAUDE.md |
| hand: module-tests | gap | in shape | 33 of 259 product modules are named by no test or self-test file, such as cli/cmd_sku_name_contradictions.py, identify/pidalive.py and app/src/useRead.ts | ran a name search of each module stem over harness, app/tests and the self-tests |
| hand: design-records | gap | in shape | 42 of the 47 design folders under docs/design are named by no decision, spec or docs/DESIGN.md, and the CLI commands scan, rescue, boxes, match, queue, prices, readings, holdings-roster, skus, archive and reprice have no `banchi <command>` line in the README or the Makefile | ran git grep -qwF for each folder name and each command |
| hand: cited-id-names | gap | in shape | 1620 Markdown lines in 357 files hold a D number followed straight by punctuation, with no name after it, and 112 lines in 19 files hold a record path or an artifact link (some are Home lines, not cites) | ran git grep -cE over *.md |
| hand: writing-rule-shown | pass | in shape | n/a: the one model call, identify/batch.py, returns card fields in a schema and writes no prose | none cited |
| hand: child-prose-ste | pass | in shape | "0 errors" | ran git ls-files -z *.md into ste_lint.py --fail-on error --quiet |
| hand: readme-serves-person | pass | in shape | "It is for one seller" | ran git grep -nF "<the quote>" -- README.md |
| hand: local-rule-checks | gap | in shape | the shell-mistakes rule in CLAUDE.md is explained in a long paragraph, and the Working agreement line on screen work names no check and no reason. The .claude/rules files and each hook's record were not all read | ran git grep -nF -e "Three shell mistakes are refused before they run" -e "Screen work: experience is everything" -- CLAUDE.md |

## Notes

- glossary read at 72c3cc7 of claude-settings
- Parent rules with no mechanism in claude-settings (rule_mechanisms.json, kind unmechanized; a hand row above reads some of them in this repo): building-land-design-or-abandon, building-memory-is-short-term, building-one-home-per-capability, git-integration-branch-merge, git-main-only-by-pr, git-record-own-file-per-kind, output-answer-has-a-home, output-bring-decisions-as-question, output-never-echo-agent-report, output-never-hand-off-doable-step, output-never-paste-passing-output, output-start-with-point, parallelism-each-own-checkout, parallelism-keep-going, parallelism-no-guessed-lane-cap, parallelism-no-mid-task-talk, parallelism-own-lane-orchestrator, reports-batch-pace-numbers, reports-drop-unused-label, reports-no-report-when-nothing-landed, reports-offer-sweep-after-merge, roles-brief-contents, roles-each-layer-proves-once, roles-findings-are-debts-or-notes, roles-model-per-role-table, roles-one-role-per-agent, roles-orchestrator-never-builds, roles-pick-mode-from-request, roles-plan-gets-refuter, roles-resume-by-name, roles-review-cap-three, roles-solo-grows-switch-to-orchestrate, roles-solo-reviews-logic-diffs-only, shared-trees-confirm-before-write, shared-trees-own-ports-data, speak-rewrite-superseded-in-place, style-cut-narration, style-full-detail-on-request, style-hand-off-cleanup, style-hand-off-one-shell, style-hand-off-runs-as-is, style-keep-critical-full, style-offer-screen-takeover, style-plain-words, style-question-inside-box, style-table-gold-column, style-time-central-24h, tokens-never-load-whole-doc, tokens-point-brief-at-files, tokens-read-code-from-main, tokens-read-report-not-transcript, tokens-verdict-not-stream, verification-announce-own-screen, verification-checked-reader-for-numbers, verification-green-proves-only-its-fixtures, verification-never-dry-run-refusal-list, verification-newest-that-passes, verification-recovery-independent-of-state, verification-screens-verdict, verification-verify-against-repo
