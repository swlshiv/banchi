# Compliance scorecard

Rewritten in place on each run by compliance-check.

| Group | Score | Gold standard | Gap | Source |
| --- | --- | --- | --- | --- |
| Outcomes | in shape | in shape | supersede and restates probes read 10 files each, no hit; the rule enforcement row of make docs-audit is ok | make docs-audit |
| Outcomes: supersede | pass | in shape | in shape, 10 files | compliance_probes.py supersede . |
| Outcomes: restates | pass | in shape | in shape, 10 files | compliance_probes.py restates . |
| Roles | partial | in shape | commit order was read for two fixes only | hand row tests-first |
| Roles: stale model raise | unknown | in shape | the local settings file is untracked and absent in this worktree | git check-ignore |
| Parallelism | in shape | in shape | worktrees are ignored and in use; the lanecap probe reads 1 file and finds no cap | compliance_probes.py lanecap . |
| Shared trees | in shape | in shape | each checkout has its own ports and data | hand row own-ports-data |
| Git | partial | in shape | main moves by pull request through a merge queue that needs all-jobs-passed; main can still be deleted | hand rows main-by-pr, branch-protection |
| Git: record slugs | pass | in shape | no added slug over 32 characters | compliance_probes.py slugs . |
| Git: silent undo history | gap | in shape | old merges with no verdict record | hand row silent-undo |
| Git: remote branch pile | partial | in shape | 237 throwaway tmp-run branches on origin | git ls-remote |
| Verification | partial | in shape | every shipped screen has a shared screenshot config; four loops wait on a sleep | hand rows screen-checks, waiter-loops |
| Verification: docs and map checks | pass | in shape | make docs-audit has no mechanical failure, make map-check passes | make docs-audit; make map-check |
| Verification: playwright apt | pass | in shape | no apt step | compliance_probes.py playwright . |
| Tokens | n/a | in shape | session practice | probes.md |
| Building | partial | in shape | two modules have no test, 30 designs have no record | hand rows module-tests, design-records |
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
| design: ui copy | pass | in shape | 70 screen file(s) read, 0 errors. No reader covers text that .js or .ts code builds, text in braces, .astro front matter, strings in .tsx or .jsx variables | none cited |
| Copies | in shape | in shape | no copies of claude-settings things | find_copies.py . --parent |
| ios | n/a | in shape | no iOS app | no project.yml for iOS, no .xcodeproj |
| excel | n/a | in shape | no Excel or VBA file | none cited |
| words | out | in shape |  | none cited |
| words: gate | finding | in shape | scripts/docs_audit/selftest_code_invariants_1.py name browser_gate_findings uses 'gate'; the glossary name is 'guard' | none cited |
| words: gate | finding | in shape | scripts/docs_audit/selftest_code_invariants_1.py name browser_gate_findings uses 'gate'; the glossary name is 'check' | none cited |
| words: gate | finding | in shape | scripts/docs_audit/selftest_code_invariants_1.py name browser_gate_findings uses 'gate'; the glossary name is 'Verified line' | none cited |
| supersede | in shape | in shape | 10 file(s) read | none cited |
| ci | out | in shape |  | none cited |
| ci: draft-skip | unknown | in shape | job ci-static may run on a draft and has a `run:` step that is not shown to be heavy or light (step make ci-check-static) | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job revert-guard may run on a draft and has a `run:` step that is not shown to be heavy or light (step revert guard) | .github/workflows/checks.yml |
| ci: draft-skip | unknown | in shape | job records may run on a draft and has a `run:` step that is not shown to be heavy or light (step Docs audit) | .github/workflows/checks.yml |
| ci: draft-skip | gap | in shape | job checks runs on a draft with a test or build step (step Unit tests) | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job already-passed: a step may not run on merge_group | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job design-check: a step may not run on merge_group | .github/workflows/checks.yml |
| ci: queue-ready | unknown | in shape | job design-check-passed: a step may not run on merge_group | .github/workflows/checks.yml |
| ci: pull-request | pass | in shape | runs on ready_for_review | .github/workflows/checks.yml |
| ci: edited-tests | pass | in shape | job touched: runs on each draft push | .github/workflows/lane-touched-tests.yml |
| ci: shared-checks | pass | in shape | each shared check that this repo's files ask for is called | .github/workflows |
| ci: hang-stop | pass | in shape | each `run:` step runs under hang-shell, each checkout has a silence stop for git, and no job or step caps its time | none cited |
| Test-pick | partial | in shape | counted with the shared profile, which has no browser spec and no self-test part yet | pick_check.py |
| Test-pick: no-rule | gap | in shape | 89 paths; 11 with the two parts added, 8 of them mockups | docs/notes/ci-test-pick-gaps.md |
| Test-pick: shared | partial | in shape | 34 paths pick more than half of 71 suites, wide by nature | docs/notes/ci-test-pick-gaps.md |
| Test-pick: stale-case | unknown | in shape | two stored cases whose catcher cannot be read | pick_check.py |
| facts | in shape | in shape | 0 claim(s) checked in 0 record(s) | none cited |
| hand | in shape | in shape | child 94f8ffd0633c3c458f6e94f4c05f18bdf4d01d1c, parent ecb798575633c68624ddb52c309eb560bc06ae62 | none cited |
| hand: ci-rollup-job | pass | in shape | "all-jobs-passed:" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-rollup-needs | pass | in shape | "needs: [scope, ci-check, ci-static, revert-guard, records, checks" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-required-checks | pass | in shape | "all-jobs-passed" | ran gh api repos/swlshiv/banchi/rules/branches/main |
| hand: ci-pr-types | pass | in shape | "types: [opened, synchronize, reopened, ready_for_review]" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml .github/workflows/cancel-on-close.yml |
| hand: ci-heavy-on-draft | pass | in shape | "needs.scope.outputs.pr_full != 'false'" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-run-groups | pass | in shape | "cancel-in-progress: ${{ github.event_name == 'pull_request' }}" | ran git grep -nF "<the quote>" -- .github/workflows/demo.yml .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml .github/workflows/cancel-on-close.yml |
| hand: ci-action-pins | pass | in shape | "swlshiv/claude-settings/*: ref-pin" | ran git grep -nF "<the quote>" -- .github/zizmor.yml .github/workflows/checks.yml .github/workflows/lane-touched-tests.yml |
| hand: ci-checkout-creds | pass | in shape | "persist-credentials: false" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/try.yml |
| hand: ci-token-scope | pass | in shape | "contents: read" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/cancel-on-close.yml .github/workflows/demo.yml .github/workflows/lane-touched-tests.yml .github/workflows/mac.yml .github/workflows/try.yml .github/workflows/readme-links.yml .github/workflows/pages.yml .github/workflows/dropped-start-alarm.yml |
| hand: ci-pr-target | pass | in shape | "no match, exit 1" | ran git grep -n pull_request_target HEAD -- .github/workflows |
| hand: ci-job-ifs | pass | in shape | "needs.scope.outputs.pr_full != 'false'" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-done | pass | in shape | "actions/ci-done-comment@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-pipe-exit | pass | in shape | "set -o pipefail" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml .github/workflows/try.yml |
| hand: ci-audit-step | pass | in shape | "swlshiv/claude-settings/actions/zizmor@stable" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-fetch-depth | pass | in shape | "reads the merge base with `origin/main`" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-shard-guard | pass | in shape | "every spec runs: whole on one shard, or as all of its halves" | ran git grep -nF "<the quote>" -- scripts/browser-scope.py |
| hand: ci-longest-job | pass | in shape | "ci-done ends last, after records in the first run and checks in the second" | runs 51770620497, 51772608338 |
| hand: ci-hang-unread | pass | in shape | n/a: no job calls a remote reusable workflow and the tree tracks no action.yml | none cited |
| hand: ci-coverage | pass | in shape | "target: [ci-check-product, ci-check-product-2" | ran git grep -nF "<the quote>" -- .github/workflows/checks.yml |
| hand: ci-queue-narrowing | pass | in shape | n/a: no scope output narrows a queue run, design-check reads merge_group first | none cited |
| hand: readme-serves-person | pass | in shape | "`make help` lists the targets, and" | ran git grep -nF "<the quote>" -- README.md |
| hand: local-rule-checks | gap | in shape | no hook checks the `Done:` and `Next:` lines of a commit | CLAUDE.md |
| hand: tests-first | gap | in shape | fix 132c2c4c7 has no Red-run, and its test 32d1b417e comes after it | commit 132c2c4c7, 32d1b417e |
| hand: model-raise | pass | in shape | n/a: no raise | none cited |
| hand: lane-worktrees | pass | in shape | ".claude/worktrees/" | ran git grep -nF "<the quote>" -- .gitignore |
| hand: own-ports-data | pass | in shape | "globalSetup: './checkoutIdentity.ts'" | ran git grep -nF "<the quote>" -- app/playwright.config.ts app/vite.config.ts |
| hand: main-by-pr | pass | in shape | "subprocess.run([str(MERGE), num, "--confirm"]" | ran git grep -nF "<the quote>" -- scripts/demo-mirror-daily.py |
| hand: branch-protection | gap | in shape | main can be deleted: allow_deletions is true and the ruleset has no deletion rule | ran gh api repos/swlshiv/banchi/branches/main/protection |
| hand: record-files | pass | in shape | "slugs: in shape" | ran python3 /root/claude-settings/lint/compliance_probes.py slugs . |
| hand: records-page | pass | in shape | "uses: swlshiv/claude-settings/actions/pages@stable" | ran git grep -nF "<the quote>" -- .github/workflows/pages.yml |
| hand: silent-undo | gap | in shape | merges with no verdict record, such as 91f23d3f7 and 7fbaa0e2c | ran check_silent_undo history functions over the newest 32 merges |
| hand: label-runs | pass | in shape | n/a: no workflow under .github/workflows names labeled or unlabeled | none cited |
| hand: screen-checks | pass | in shape | "for (const route of ROUTE_TABLE) {" | ran git grep -nF "<the quote>" -- app/tests/scaffold.spec.ts |
| hand: waiter-loops | gap | in shape | loops that sleep to wait on a condition | scripts/demo-mirror-daily.py, scripts/price-refresh-daily.py, scripts/suite-lock.py, scripts/serve.py |
| hand: folder-rules | pass | in shape | "A rule that matters under one folder lives in" | ran git grep -nF "<the quote>" -- CLAUDE.md |
| hand: module-tests | gap | in shape | no test names or imports cli/cmd_sku_name_contradictions.py or geometry/model/rebuild.py | docs/notes/compliance-hand-gaps.md |
| hand: design-records | gap | in shape | 30 of 33 designs under docs/design have a path that no decision or spec names | docs/notes/compliance-hand-gaps.md |
| hand: cited-id-names | gap | in shape | older docs cite ids with no name, each is named when its file is next rewritten | docs/notes/compliance-hand-gaps.md |
| hand: child-prose-ste | pass | in shape | "0 errors" | ran python3 /root/claude-settings/lint/ste_lint.py --fail-on error --quiet <tracked *.md> |
