# Compliance scorecard

Rewritten in place on each run by compliance-check.

| Group | Score | Gold standard | Gap | Source |
| --- | --- | --- | --- | --- |
| Outcomes | partial | in shape | some working rules name no check | hand row local-rule-checks |
| Outcomes: supersede | pass | in shape | in shape, 10 files | compliance_probes.py supersede . |
| Outcomes: restates | pass | in shape | in shape, 10 files | compliance_probes.py restates . |
| Outcomes: lag | pass | in shape | in shape | compliance_probes.py lag . |
| Roles | partial | in shape | four product fixes landed before their test | hand row tests-first |
| Roles: model raise | pass | in shape | no raise | hand row model-raise |
| Parallelism | in shape | in shape | worktrees are ignored; the lanecap probe reads 1 file and finds no cap | compliance_probes.py lanecap . |
| Shared trees | partial | in shape | the screenshot config fixes the main checkout's port | hand row own-ports-data |
| Shared trees: hooks | pass | in shape | the live hooks equal the parent's | compliance_probes.py hooks |
| Shared trees: hook paths | pass | in shape | in shape | compliance_probes.py hookpaths . |
| Shared trees: guard lifts | pass | in shape | in shape | compliance_probes.py lifts . |
| Git | partial | in shape | main can still be deleted, old record slugs are long, and merges drop lines with no verdict | hand rows branch-protection, record-files, silent-undo |
| Git: record slugs | gap | in shape | 140 record slugs over 32 characters, names older than the rule, listed by the probe and none renamed | compliance_probes.py slugs . |
| Git: remote branch pile | partial | in shape | 250 throwaway tmp-run branches on origin | git ls-remote --heads origin |
| Verification | partial | in shape | screen, save, request, waiter, own-check, temp-file and pin rows are gaps | hand rows below |
| Verification: docs and map checks | pass | in shape | make docs-audit and make map-check pass | make docs-audit; make map-check |
| Verification: playwright apt | pass | in shape | no apt step | compliance_probes.py playwright . |
| Verification: test suites | n/a | in shape | no Python test file that python starts, and no flag that lets zero cases pass | compliance_probes.py suites . |
| Tokens | in shape | in shape | a rule that matters under one folder is path-scoped | hand row folder-rules |
| Building | partial | in shape | product modules with no test, design folders with no record | hand rows module-tests, design-records |
| Speak plainly | partial | in shape | older docs cite ids with no name | hand row cited-id-names |
| Output | in shape | in shape | 0 STE errors in the tracked docs, and the ui copy item passes | ste_lint.py --fail-on error --quiet |
| Reports | parent-covered | in shape | the hooks of claude-settings hold it | compliance_probes.py hooks |
| Style | n/a | in shape | session practice | probes.md |
| layout | in shape | in shape |  | none cited |
| design | in shape | in shape |  | none cited |
| design: screens named | pass | in shape | 14 route(s) in .claude/shoot.json | none cited |
| design: sizes named | pass | in shape | [1440, 820] in .claude/shoot.json | none cited |
| design: themes named | pass | in shape | ['light', 'dark'] in .claude/shoot.json | none cited |
| design: screenshot command | pass | in shape | the shared shoot reads .claude/shoot.json | none cited |
| design: token file | pass | in shape | app/src/tokens.css | none cited |
| design: ui copy | pass | in shape | 72 screen file(s) read, 0 errors. No reader covers text that .js or .ts code builds, text in braces, .astro front matter, strings in .tsx or .jsx variables | none cited |
| Copies | in shape | in shape | no copies of claude-settings things | find_copies.py . |
| ios | n/a | in shape | no iOS app | no project.yml for iOS, no .xcodeproj |
| excel | n/a | in shape | no Excel or VBA file | none cited |
| words | in shape | in shape |  | none cited |
| supersede | in shape | in shape | 10 file(s) read | none cited |
| ci | in shape | in shape |  | none cited |
| ci: scope-flag | pass | in shape | no scope flag turns a check off on a push, a daily run or a hand-started run; a scope script is not read for: run | .github/workflows/checks.yml |
| ci: pull-request | pass | in shape | runs on ready_for_review | .github/workflows/checks.yml |
| ci: draft-skip | pass | in shape | a draft runs no heavy needed job | .github/workflows/checks.yml |
| ci: queue-ready | pass | in shape | merge_group trigger, rollup and diff bases read well | .github/workflows/checks.yml |
| ci: rollup | pass | in shape | each job that runs on a ready pull request is in needs:, and this repo's CI checks that on each run | .github/workflows/checks.yml |
| ci: edited-tests | pass | in shape | job parts: runs on each draft push | .github/workflows/lane-touched-tests.yml |
| ci: shared-checks | pass | in shape | each shared check that this repo's files ask for is called with no narrowing input, in a job that all-jobs-passed needs | .github/workflows |
| ci: action-pins | pass | in shape | each uses: is a full commit SHA, this repo's own action, or a claude-settings action at @stable | none cited |
| ci: checkout-creds | pass | in shape | each actions/checkout sets persist-credentials: false | none cited |
| ci: pipe-exit | pass | in shape | no check loses its exit code to tail or head | none cited |
| ci: fetch-depth | pass | in shape | each full-history checkout has a comment about its reader; a person judges whether it is the true one | none cited |
| ci: group-clash | pass | in shape | no job's concurrency group is its workflow's group | none cited |
| ci: hang-stop | pass | in shape | each `run:` step runs under hang-shell, each checkout has a silence stop for git, and no job, step or command caps its time | none cited |
| test-pick | out | in shape | skip-any: 13 of 20 | pick_check.py |
| test-pick: no-rule | gap | in shape | scripts/kit-adoption-offenders-selftest.mjs; total: 1 | pick_check.py |
| test-pick: shared | partial | in shape | cli/__main__.py 51/72, cli/cmd_cards.py 51/72, cli/cmd_emit.py 51/72; showing 3 of 23 | pick_check.py |
| tool-versions | in shape | in shape |  | none cited |
| tool-versions: node | pass | in shape | 22 in .tool-versions, and each setup step matches it | none cited |
| tool-versions: python | pass | in shape | 3.12 is older than 3.15, with its reason | .tool-versions:3 |
| facts | in shape | in shape | 0 claim(s) checked in 0 record(s) | none cited |
| hand | in shape | in shape | child 47985b188e0cc698e28b7256fb69b3090cc01626, parent c1de89f1b51d925ba5592109f16e4406871b738b; child 2ebab04165d2b72c16d782457bc1c5e84be8a7d3, parent c1de89f1b51d925ba5592109f16e4406871b738b: readme-serves-person, local-rule-checks, tests-first, model-raise, lane-worktrees, main-by-pr, branch-protection, silent-undo, screen-checks, own-checks, test-temp-files, old-pins, ios-by-hand, folder-rules, design-records, cited-id-names, ci-rollup-needs, ci-required-checks, ci-done, ci-fetch-depth, ci-longest-job, ci-queue-narrowing, ci-self-hosted, record-files, records-page, child-prose-ste, ci-action-pins, ci-pipe-exit | none cited |
| hand: ci-rollup-job | pass | in shape | "all-jobs-passed:" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-rollup-needs | pass | in shape | "needs: [scope, ci-check, ci-static, revert-guard, records, checks" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-required-checks | pass | in shape | "all-jobs-passed" | ran gh api repos/swlshiv/banchi/rules/branches/main |
| hand: ci-pr-types | pass | in shape | "types: [opened, synchronize, reopened, ready_for_review]" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml .github/workflows/cancel-on-close.yml |
| hand: ci-heavy-on-draft | pass | in shape | "needs.scope.outputs.pr_full != 'false'" and "git config --global user.email "check@example.com"" and "git config --global user.name "check"" and "python3 -c "" and "import sqlite3" and "print('sqlite3 module version:', sqlite3.version)" and "print('SQLite library version:', sqlite3.sqlite_version)" and "conn = sqlite3.connect(':memory:')" and "try:" and "conn.execute(\"CREATE VIRTUAL TABLE t USING fts5(x)\")" and "except sqlite3.OperationalError as exc:" and "raise SystemExit(" and "f'FTS5 is not compiled into this Python\'s SQLite (sqlite3 {sqlite3.sqlite_version}): {exc}. '" and "'do_search (store/db.py:_add_search_index) cannot run without it.'" and ")" and "print('FTS5 is available.')" and """ and "set -eu" and "cached="$(dirname "$RUNNER_WORKSPACE")/_actions/swlshiv/claude-settings"" and "set -- "$cached"/*/" and "if [ "$#" -ne 1 ] \|\| [ ! -d "$1" ]; then" and "echo "expected exactly one claude-settings download under $cached, found: $*" >&2" and "exit 1" and "fi" and "root="${1%/}"" and "npm ci --prefix "$root" --ignore-scripts" and "echo "CLAUDE_SETTINGS_DIR=$root" >> "$GITHUB_ENV"" and "set -o pipefail" and "log="$RUNNER_TEMP/make-ci-check-static.log"" and "rc=0" and "make ci-check-static 2>&1 \| tee "$log" \|\| rc=$?" and "scripts/ci-skip-count.sh ci-check-static "$log"" and "exit "$rc"" and "python3 scripts/revert-audit.py branch --upstream "origin/$BASE_REF"" and "A draft runs `scope` and the lint jobs" | ran git grep -nF "<each quote>" -- .github/workflows/checks.yml |
| hand: ci-run-groups | pass | in shape | "cancel-in-progress: ${{ github.event_name == 'pull_request' }}" | ran git grep -nF "<the quote>" -- .github/workflows/demo.yml .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml .github/workflows/cancel-on-close.yml |
| hand: ci-action-pins | pass | in shape | "swlshiv/claude-settings/*: ref-pin" | ran git grep -nF "<the quote>" -- .github/zizmor.yml .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml |
| hand: ci-checkout-creds | pass | in shape | "persist-credentials: false" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/demo.yml .github/workflows/lane-touched-tests.yml .github/workflows/mac.yml .github/workflows/pages.yml .github/workflows/readme-links.yml .github/workflows/try.yml |
| hand: ci-token-scope | pass | in shape | "contents: read" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/cancel-on-close.yml .github/workflows/demo.yml .github/workflows/lane-touched-tests.yml .github/workflows/mac.yml .github/workflows/try.yml .github/workflows/readme-links.yml .github/workflows/pages.yml .github/workflows/dropped-start-alarm.yml .github/workflows/try-cleanup.yml |
| hand: ci-pr-target | pass | in shape | "no match, exit 1" | ran git grep -n pull_request_target HEAD -- .github/workflows |
| hand: ci-job-ifs | pass | in shape | "needs.scope.outputs.pr_full != 'false'" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-done | pass | in shape | "actions/ci-done-comment@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-pipe-exit | pass | in shape | "set -o pipefail" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/mac.yml |
| hand: ci-audit-step | pass | in shape | "swlshiv/claude-settings/actions/zizmor@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-fetch-depth | pass | in shape | "reads the merge base with `origin/main`" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-shard-guard | pass | in shape | "every spec runs: whole on one shard, or as all of its halves" | ran git grep -nF "<the quote>" -- scripts/browser-scope.py |
| hand: ci-longest-job | gap | in shape | a draft that edits tests/pricing.spec.ts runs it in three parts of 469 to 735 s (one job of 1169 to 1599 s before the split); the draft then waits on another job, 1258 to 1642 s: a `run (ubuntu)` third in two of three runs, a browser job of three specs in the other; merge queue runs wait on design-check shard 8, which is already one of 12 shards | runs 52300236496, 52278364653, 52279343866; before the split 52216751807, 52215767049, 52216760650, 52234502214, 52214472119, 52218150855, 52219722528 |
| hand: ci-hang-unread | pass | in shape | n/a: no job calls a remote reusable workflow (the one job-level call is $/.github/workflows/try.yml) and the tree tracks no action.yml or action.yaml | ran git ls-files '*action.yml' '*action.yaml' |
| hand: ci-coverage | pass | in shape | "target: [ci-check-product, ci-check-product-2" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-queue-narrowing | pass | in shape | n/a: no scope output narrows a queue run, design-check reads merge_group first and BANCHI_GUARD_SCOPE is all outside a pull request | ran git grep -nF "github.event_name == 'merge_group'" -- .github/workflows/checks.yml |
| hand: ci-self-hosted | pass | in shape | "runs-on: macos-26" | ran git grep -nF "<the quote>" -- .github/workflows/mac.yml |
| hand: tests-first | gap | in shape | product fixes landed before their test and name no Red-run: 29b985d0d (its test df4d52170 came after, red on the fix's parent), 6358beb6b (test 2bdc44fc5 after), 6bbbabb4c (test b0f3b3ede after), 131cbdfbf (test 8f5a26912 after) | commit 29b985d0d, 6358beb6b, 6bbbabb4c, 131cbdfbf |
| hand: model-raise | pass | in shape | n/a: no raise | none cited |
| hand: lane-worktrees | pass | in shape | ".claude/worktrees/" | ran git grep -nF ".claude/worktrees/" -- .gitignore |
| hand: own-ports-data | gap | in shape | the screenshot config fixes the main checkout's port 5173 and the shared shoot has no identity check, so a linked checkout shoots the main checkout's app; `make demo-preview` also fixes port 4173, strict | .claude/shoot.json, docs/debts/notes.md, Makefile |
| hand: main-by-pr | pass | in shape | "subprocess.run([str(MERGE), num, "--confirm"]" | ran git grep -nF 'subprocess.run([str(MERGE), num, "--confirm"]' -- scripts/demo-mirror-daily.py |
| hand: branch-protection | gap | in shape | main can be deleted: classic protection has allow_deletions true and the ruleset has no deletion rule; force-push is blocked, and requiredChecks matches GitHub's list | ran gh api repos/swlshiv/banchi/branches/main/protection; gh api repos/swlshiv/banchi/rules/branches/main |
| hand: record-files | gap | in shape | one debt file (DEBT8, recorded and correctly unfixed) holds 24 separate gaps, and the slugs probe reports 140 record slugs over 32 characters | ran compliance_probes.py slugs .; git grep -c '^- \*\*' 47985b188 -- docs/debts/008-recorded-and-correctly-unfixed.md |
| hand: records-page | pass | in shape | "uses: swlshiv/claude-settings/actions/pages@stable" | ran git grep -nF "uses: swlshiv/claude-settings/actions/pages@stable" -- .github/workflows/pages.yml |
| hand: silent-undo | gap | in shape | merges drop lines and no record holds a verdict for them, such as 91f23d3f7, 7fbaa0e2c, ad5569645, e58d6b1af, a0718f39a and 5ad53734e; the full-history scan ended unknown, so the count of hits is unknown | ran check_silent_undo.audit_item with window 0 over those four older merges and the newest 40 merges of 47985b188 |
| hand: label-runs | pass | in shape | n/a: no workflow under .github/workflows names labeled or unlabeled | none cited |
| hand: screen-checks | gap | in shape | no check draws each screen at each size in each theme: the contrast spec wears all four themes at 1440 only, the scaffold spec draws 820 in one theme, and shoot.json takes light and dark only; label_once.py was not run on any page | ran git grep -nF "await setViewport(page, { width: 1440, height: 900 })" -- app/tests/theme-contrast.spec.ts |
| hand: presses-never-wait | gap | in shape | Review drops an answer or a close while the last save is out, and Inventory refuses Mark sold on another copy while a sale is out; these are the two screens where the person repeats an act most, then the box, Codes and Orders presses that hold a `busy` flag; how many presses of how many wait with no reason was not counted | ran git grep -nF -e "if (busyRef.current \|\| loadingRef.current \|\| undoIsWaiting()) return" -e "a Mark sold on another copy stays refused while a sale is out" -- app/src/ReviewQueue.tsx app/tests/inventory.spec.ts |
| hand: save-tests | gap | in shape | the web app has no test found for ux-saved-means-saved (none seen that holds a save and asserts that no saved word shows; searched test titles and not-shown asserts), and the ux-act-shows-at-once test covers the order walk only, while an Inventory test expects the refusal; order, refused save and undo of an unsent sale have tests | ran git grep -nF -e "digits pressed in a burst all take effect at once" -e "Undo on a sale still queued cancels it with no server call" -e "the next queued sale still sends" -e "a Mark sold on another copy stays refused while a sale is out" -- app/tests |
| hand: route-trips | gap | in shape | the read budget lets these grow from S to 2S: GET /capture/sitting sql 185 to 341, GET /orders sql 186 to 336, GET /search sql 175 to 325, GET /pipeline/pricing sql 43 to 46 and read_export 3 to 6, GET /pipeline/value sql 218 to 371, POST /inventory/copies sql 46 to 70; it leaves out GET /tcg/sets, and the two POSTs that only read, for order picks and the crop preview; some routes are measured on their miss path only (DEBT85, read-budget miss paths) | ran git grep -nF -e "('/capture/sitting', 'sql'): (185, 341)" -e '"/tcg/sets": "opens a socket to TCGplayer"' -- harness/tests/t7/read_budget.py |
| hand: screen-requests | gap | in shape | the request budget's duplicate rule counts only a GET that starts while the same one is still open, so a later repeat passes, and it leaves out the screens #/fulfillment and #/gallery | ran git grep -nF -e "paths asked again while the same read was still open" -e "EXCLUDED_FROM_SWEEP = /^#\/(fulfillment\|gallery)$/" -- app/tests/request-budget.spec.ts app/tests/routeExclusions.ts |
| hand: waiter-loops | gap | in shape | loops sleep to wait on a condition in tool scripts (CI check, process exit, server up, lock) and in self-tests | scripts/demo-mirror-daily.py, scripts/demo-record.py, scripts/price-refresh-daily.py, scripts/serve.py, scripts/suite-lock.py, scripts/sweep-memory.py, scripts/sweep_scratch.py, scripts/serve-selftest.py, scripts/demo-mirror-daily-photos-selftest.py, scripts/reap-selftest.sh, scripts/worktree-create-selftest.sh, scripts/guard-shell-selftest.sh |
| hand: folder-rules | pass | in shape | "A rule that matters under one folder lives in" | ran git grep -nF "A rule that matters under one folder lives in" -- CLAUDE.md |
| hand: own-checks | gap | in shape | the `import layering` check passes a store file that it cannot parse: a probe file with `from pipeline import join` and a syntax error read as `21 store/ files scanned, 0 import pipeline/`, because the reader returns an empty list on a failed read; the same pattern is in the reader for `identity writers`; the other checks were not all read | ran git grep -nF "except (SyntaxError, UnicodeDecodeError, OSError):" -- scripts/docs_audit/code_invariants.py |
| hand: test-temp-files | gap | in shape | test calls dated 2026-10-23 or later write temp files outside the run-folder helper (`run_folder` in harness/tests/home.py), such as `mkdtemp` in harness/tests/t7/send_markdown.py and `TemporaryDirectory` in harness/tests/t7/common.py (2026-12-26), drift_homes.py and scripts/serve-selftest.py | ran git grep -nF 'path = Path(tempfile.mkdtemp()) / "live.csv"' -- harness/tests/t7/send_markdown.py |
| hand: old-pins | gap | in shape | pins that were a major version behind on the day written, with no reason: anthropic>=0.69, Pillow>=9, numpy>=1.21, typescript ^5.9.0, @vitejs/plugin-react ^5.0.0, vite (^7.1.0 when written, now ^7.3.8) and node 22; eslint ^9 and python 3.12 state their reason | ran git grep -nF -e 'anthropic>=0.69' -e 'Pillow>=9' -e 'numpy>=1.21' -e '"typescript": "^5.9.0"' -e '"@vitejs/plugin-react": "^5.0.0"' -e '"vite": "^7.3.8"' -e 'node 22' -- requirements.txt app/package.json .tool-versions |
| hand: ios-by-hand | pass | in shape | n/a: no iOS app, the tree tracks no project.yml, .xcodeproj or .swift file | none cited |
| hand: module-tests | gap | in shape | 28 of 255 product modules are named by no test file, such as cli/cmd_sku_name_contradictions.py, identify/pidalive.py and app/src/useRead.ts | ran git grep -nF "cmd_sku_name_contradictions" -- harness app/tests 'scripts/*selftest*', no match |
| hand: design-records | gap | in shape | 38 of the 43 design folders under docs/design are named by no decision, spec or docs/DESIGN.md, and none of the CLI commands scan, rescue, boxes, match, queue, prices, readings, holdings-roster, skus, archive and reprice is named by a `banchi <command>` line in the README or the Makefile | ran a git grep -qwF loop of each docs/design folder name over docs/decisions docs/specs docs/DESIGN.md; git grep -nE '(-m cli\|banchi) +(scan\|rescue\|boxes\|match\|queue\|prices\|readings\|holdings-roster\|skus\|archive\|reprice)\b' -- Makefile README.md |
| hand: cited-id-names | gap | in shape | 1598 Markdown lines in 354 files hold a D number followed straight by punctuation, with no name after it, and about 100 lines cite a record or artifact by path or link, such as the glossary's rows that cite D331 (glossary rulings) by path (ran git grep -cE '\bD[0-9]+\b[).,;]' -- '*.md'; git grep -nF "docs/decisions/D331-glossary-rulings.md" -- GLOSSARY.md) | none cited |
| hand: child-prose-ste | pass | in shape | "0 errors" | ran ste_lint.py --fail-on error --quiet <all tracked *.md> |
| hand: readme-serves-person | pass | in shape | "It is for one seller" | ran git grep -nF "<the quote>" -- README.md |
| hand: local-rule-checks | gap | in shape | working-agreement rules name no hook, test or reason (the `Done:` and `Next:` commit lines, where a design lands, the facts kept at a compaction), the audit's rule enforcement row parses only `## Hard rules`, and the shell-mistakes rule is explained in a long paragraph; the .claude/rules files and each hook's record were only sampled | ran git grep -nF -e "A builder commits and pushes its branch after every pass" -e "A design lands in" -e "Three shell mistakes are refused before they run" -e 'HARD_RULES_HEADING = "## Hard rules"' -- CLAUDE.md scripts/docs_audit/rules.py |
