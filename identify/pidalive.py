"""Is the process with this pid running: the answer for the reader's watcher and for a holder `store` records.

A module of its own, standard library only: the reader's watcher imports it without the `store`
package, and `store` imports it without reaching the watcher's commands. So a lock file is opened here
too, for both.
"""

from __future__ import annotations

import os
import subprocess


def open_lock(path):
    """A lock file for `flock`, made where it is absent and never truncated."""
    return os.fdopen(os.open(path, os.O_RDWR | os.O_CREAT, 0o666), "r+")


def pid_alive(pid: int) -> bool:
    """Whether the process `pid` is running.
    An unreadable answer reads alive: a holder that cannot be read must keep blocking."""
    if pid == os.getpid():
        return True  # alive by definition, and no `ps` needed
    if pid <= 0:
        return False  # signal 0 to 0 or below probes a process group, not a process
    try:
        os.kill(pid, 0)
    except (OSError, OverflowError):
        return False
    # Signal 0 succeeds on a zombie too, so ask for the state: an exited child is not running.
    try:
        state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True, timeout=2).stdout
    except Exception:  # noqa: BLE001  any ps failure, however it shows, is a `ps` that did not answer
        return True
    return not state.strip().startswith("Z")
