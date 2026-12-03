## DEBT-ready-checks-skip-lint — the merge ready checks skip ruff and the shared code check, so a lint error reaches CI

**What.** The merge ready checks do not run ruff or the shared code check, so a lint error passes the ready step and turns the pull request red in CI.

- **Measured.** `.github/stamp.json` `merge.readyChecks` lists seven checks: Unit tests, Typecheck, Screen freshness, Screen freshness self-test, CSS variable check, Token literal check and Docs audit. None of them runs ruff. In `.github/workflows/checks.yml`, the shared code check (`actions/code-check`) is a step of the `checks` job beside those seven, and it is not one of them. PR 1171 (selection store scope) has two fix commits: `5cfc2b5bc` drops an unused assignment, the kind ruff reports as F841, and `383809ab4` removes an owner-ruling reference from a comment, the kind the comment check refuses. The red CI runs themselves are not read here.
- **Not fixed.** No lane has taken it.
- **Closes when.** The merge ready checks run the shared code check and the comment check, or the list says in writing why each one is left out.
- **Outcome at risk.** A lint error or an owner-ruling comment passes the ready step, reaches CI, and turns the pull request red after its push, so each one costs another push.
