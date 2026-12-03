# Guard self-tests in `ci-check-guards-1` that no path gate covers

`scripts/guard-scope.py`'s `ROSTER` skips a guard self-test when the diff misses the files that test reads. Of the 32 targets that `scripts/checks.py` files in the `guards-1` shard, these 10 are not in `ROSTER`, so they run on every pull request:

- `mutate-anchors`
- `decisions-selftest`
- `debts-selftest`
- `gates-selftest`
- `readings-selftest`
- `skus-selftest`
- `identity-store-selftest`
- `identity-binding-selftest`
- `identity-readers-selftest`
- `identity-cli-selftest`

Measured: the `guards-1` job takes 56 to 251 s (median 170 s) over 20 green pull request runs, against an 840 s cap. Per-target time is not measured, because the CI log has one `make` step per shard. Measure each target before gating it. A gate is one `ROSTER` row per target. Main pushes and nightly runs keep every target, because `BANCHI_GUARD_SCOPE=all` runs every row there.
