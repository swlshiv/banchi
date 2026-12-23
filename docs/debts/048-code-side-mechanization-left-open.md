## DEBT48 — `scripts/reap-selftest.sh` has no arm for an UNKNOWN verdict

**What.** `scripts/reap-selftest.sh` has no arm for an UNKNOWN verdict, a real branch in the guard that decides whether to kill a process.

**Outcome at risk.** That branch drifts while the self-test stays green.

**Closes when.** The arm is written, or a decision covers it.
