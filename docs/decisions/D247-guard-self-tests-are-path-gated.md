# D247 — Guard self-tests are path-gated

**THE MEASUREMENT THAT REOPENED THE CLOSE.** `scripts/serve-scope.py`'s header says a
second path-gated target needs the owner's word again. That word was asked for and given,
2026-09-20, on a fresh measurement. `make check` is 163.85s on a typical commit. That is
with `serve-selftest` already skipping. Fifteen guard self-tests cost 76.6s of that. That is
47%. The list, each with its wall clock:

| Self-test | Seconds |
|---|---:|
| reap-selftest | 15.04 |
| claim-selftest | 14.86 |
| guard-shell-selftest | 12.11 |
| sync-selftest | 7.42 |
| audit-self-test | 5.04 |
| janitor-selftest | 4.63 |
| merge-selftest | 4.46 |
| githooks-selftest | 3.48 |
| silent-write-selftest | 2.53 |
| verdict-selftest | 1.99 |
| revert-selftest | 1.43 |
| suite-lock-selftest | 1.32 |
| submission-selftest | 1.05 |
| screen-freshness-selftest | 0.78 |
| cid-selftest | 0.43 |

The ten-test product harness covers the actual product for 21.75s. This session measured
it again, on a different tree, at 24.4s. Both figures are real.
the verification-cost spec's table now carries the newer one. Four self-tests alone
cost more than double the whole harness.

**WHAT A GUARD SELF-TEST CAN CATCH, AND WHAT IT CANNOT.** Every one of these fifteen proves
a MECHANISM. Each does so against a THROWAWAY FIXTURE it builds for the purpose. That
fixture is a temp repository, a temp clone, or a process it starts and kills itself. None
of them opens the real store, the real capture server, or a real screen. So a guard
self-test cannot catch a product defect. That is `make harness`'s job, and
`make design-check`'s. A guard self-test has something new to say at three moments only.
The guard script it proves may have changed. Its own fixture or assertions may have
changed. The Makefile recipe wiring the two together may have changed. Between those
moments it answers a question nobody asked it again. That is not a flaw in any of the
fifteen. It is what "prove a mechanism" means. It is the same argument `serve-scope.py`'s
own header already made about `serve-selftest` alone.

**A SEPARATE AUDIT GRADED ALL 38, AND NOT ONE WAS DEAD WEIGHT.** Before writing this entry,
every target in `scripts/checks.py:CHECKS` was read against the incident or code path its
own comment cites. Every one of the thirty-eight names a real defect or a real regression.
Or it names a real code path it alone stands in front of. The fifteen here are no
exception. `revert-guard`'s own accounting in the verification-cost spec §4 makes
the point sharply. It has zero mentions in 200 commits. It stays anyway. The one thing it
guards against happened once, before the guard existed. A hand-walk found it, nothing else.
**This entry is a placement change, not a pruning.** Nothing here argues any of the fifteen
should stop running. They stop running on a commit that cannot reach them. They run in full
on a commit that can. On the evidence above, that is most commits. A guard script changes
far less often than the product beside it.

**THE MAPPING IS DERIVED, NEVER TYPED.** This is `serve-scope.py`'s own argument, turned
against a second kind of rot. `scripts/guard-scope.py:derive_subjects` reads each
self-test's own source. It reads every local-package import — `store`, `cli`, `pipeline`,
`identify`, `geometry`, `codes`, `server`. It reads every `Path`-style `A / "b" / "c.py"`
chain. For the four shell scripts it reads the same shapes with a regex. It resolves every
hit against the real filesystem. A hand-typed list beside each self-test would be the exact
rot this workstream exists to close. the verification-cost spec was itself opened
over one such case. `scripts/docs-audit.py`'s `governed_by` bookkeeping asks a human to
retype, by hand, a set. A regular expression already computes that same set. This entry
does not repeat that mistake next to fifteen new targets. `serve-scope.py`'s own `SCOPE` is
a hand-curated tuple. It is reconciled against `serve-selftest.py`'s separately
hand-curated `CARRY`. Here there are no two lists to drift apart. The subject set is
recomputed from the test's live source on every call. It cannot go stale between commits.
One thing stays a human decision, on `serve-scope.py`'s own precedent — it names its one
target by hand too. Which targets are worth gating at all is a product judgement.
`guard-scope.py:ROSTER` names these fifteen by hand for that reason. No source-reading can
make that call for us.

**RECONCILED BOTH WAYS.** `make docs-audit`'s `guard scope` row checks two directions.
Every roster target's Makefile recipe must call `guard-scope.py classify --target <name>`.
A roster entry nothing consults is a list, not a gate. That is `serve scope`'s own wiring
check, repeated. Every recipe calling this classifier must name a target on the roster.
That way a sixteenth target, copied from the pattern, cannot silently classify against
nothing. `scripts/guard-scope.py selftest` proves the same two directions on its own. A
broken roster then fails locally, not only in the audit.

**IT FAILS OPEN, IN EVERY DIRECTION**, mirroring `serve-scope.py` exactly. No merge-base
runs it. An unreadable diff runs it. An EMPTY diff runs it. An unscoped target name runs
it. Any exception raised while deriving a subject runs it. `BANCHI_GUARD_SCOPE=all` runs
every target at once. It adds checks, so it is not a hatch. Every skip prints that it exists.

**WHAT THIS DOES NOT COVER.** A guard script reached only through a path this reader
cannot see is invisible to `derive_subjects`. That includes a dynamic `getattr`. It also
includes a subprocess call built from a runtime string. Or a filename read from an
environment variable. A self-test would then skip on a change that should have run it.
`githooks-selftest.sh` is the one case found where this actually bites. It names one of its
three hooks as a literal string: `reference-transaction`. It names the rest
only in prose — "its pre-push sibling". The reader widens any hit under
`scripts/githooks/` to the whole directory for this reason. It does not trust the one name
it can see over the two it cannot. No other roster entry needed that widening. If a
future one does, the same rule applies with no new list. A new guard self-test is not
scoped until it is added to `ROSTER` by hand. That is the same rule `docs/map/` already
applies. A new file is not covered until a line names it.

**THE SAVING, MEASURED ON THIS BRANCH.** `make check` on this machine, in this worktree,
measured 93.3s with every guard self-test running. The same tree, one trivial follow-up
commit later, measured 66.4s with all fifteen and `serve-selftest` skipping. That is a
27-second cut on this hardware, on top of the 21.75s the ten-test harness already costs.
The 76.6-second figure at the top of this entry is the orchestrator's own measurement, on
a different Mac. Both are real. Neither restates the other. A commit touching one guard
script, such as `scripts/reap.py`, still runs that one self-test. It skips the other
fourteen.

**AMENDMENT, 2026-09-27.** This entry argued the gate for guard self-tests only. The owner ruled
(test-audit plan Q3, 2026-09-27): `match-selftest`, a product test, may join. It is
deterministic over what it imports. A docs or app-only branch cannot change its verdict. The
twenty-third entry is now on the roster.

**AMENDMENT, THE HARNESS AND PRECISION.** The owner's word. Four changes, one engine.
`make harness` is now a roster target (`harness`, derived by `guard-scope.py:harness_subjects`).
Its subjects are read out of every module under `harness/`. They are each package or module
imported there. They are each top-level directory a `ROOT / "x"` chain names. They are the TS
import closure of each `app/src/*.ts` such a chain names (`standing.ts`, `storeHistory.ts`). The `vendor/` tree, `requirements.txt`
and `app/package-lock.json` are declared beside that, because no harness source spells them.
The Makefile counts only through the `harness` recipe. A main push and the nightly run set
`BANCHI_GUARD_SCOPE=all` in `checks.yml`, so they never skip. A comment-only edit never skips
the harness: it reads docstrings as text.
Second, a non-spec file under `app/tests/` selects the specs whose import closure holds it
(`browser-scope.py:build_reverse_map`). One no spec imports still selects every spec.
Third, `guard-scope.py:NARROW` narrows a derived subject to what is read.
`exists` is for a subject where only `is_file` reads it. `header` (docstring and UPPERCASE names)
once served the old map file under `audit-self-test`, and no subject uses it now. A drop is for `silent-write-selftest`'s `docs-audit.py` command string.
`EXTRA_SUBJECTS` adds what `browser-scope-selftest` reads and the deriver cannot see.
Fourth, `serve-selftest` and `audit-self-test` skip a Python subject whose AST, docstrings
stripped, is equal on both sides (`browser-scope.py:ast_equal`). A parse error, a module that
reads `__doc__`, a file the self-test names (it may patch it by exact text: `serve.py`,
`sigil-check.py`) and anything under `harness/` for `audit-self-test` run. The harness subjects
also follow bare string constants (`banchi`) and the `scripts/*.py` files it names to the data
they read (`demo-assets/`, not its `mirror/`), plus `app/tsconfig.json`.
The measured saving is unmeasured until the first CI runs after merge.

**AMENDMENT, THE PER-FILE SUITE SELECTOR.** `scripts/tests-for.py` answers the same question one level
down: which suites reach one file. It names harness modules, unit tests, browser specs and script
self-tests. A T7 group module, `t7_box_map.py` among them, is reached only by itself, the aggregator and a
suite that names it: a group run imports the aggregator and then its group, so a break there turns both red. When every group is named, `t7_box_map.py` is named in place of the aggregator, so no check runs twice and none is left out. The browser specs come from `browser-scope.py`'s spec map and from what each spec reads as text.
The self-tests come from `guard-scope.py`'s `subjects_for` and `ROSTER`, plus their own literals and the files
the first paragraph of their docstring names. A `ROSTER` test under another name names itself. An
`app/` path the spec map does not hold names every spec, by `browser-scope.py`'s `classify_specs`. It reuses `guard-scope.py`'s import reader (now with an import-time
mode and a package list) and `browser-scope.py:import_closure`, so there is no second scanner. The new
surface is argued by one reason: a mutation run of one file ran every suite (50 harness suites, plus 6 unit
files) when, for a `tabTitle.ts`-shaped file, one could reach it. The elapsed time of that run is unmeasured and
no figure is given. Its self-test, `make tests-for-selftest`, is on `ROSTER` and in `make check`
(shard `guards-2`), path gated like the other guard self-tests: its subjects are derived from its own source, so
it skips on a branch that touches none of them, a docs-only branch among them. The same change gave
`guard-scope.py:_flatten_div` a `Subscript` arm. That widens the subjects derived for `t6_geometry`,
`t7/price_fresh` and `t7/price_moves`. It only adds paths, so a gated self-test runs more often, never less.
