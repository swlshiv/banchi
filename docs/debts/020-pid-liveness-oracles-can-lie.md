## 20 — A recycled pid makes `reap` take another process for the recorded one

**What.** A liveness check that reads only a process id takes a recycled id for the process that was recorded.

- **A recycled pid in `.serve/*.pid`.** `scripts/reap.py` `protected_pids` takes signal 0 at face value, so a stale record whose pid now belongs to another process protects that process. This is the safe direction, since `reap` refuses a pid with no readable evidence, and a corpse has a designed verdict, `GONE`.

A run orphaned across a server restart is checked by its command line too (`server/pipeline_routes.py` `_live_pid`).

**Outcome at risk.** `reap` spares a process it should stop.

**Closes when.** `protected_pids` checks the command line the way `scripts/serve.py` `live_pid` does. Unmeasured: `_child_of`'s eviction guard, which needs sixty-four spawns, and the false-alive race its lock prevents.
