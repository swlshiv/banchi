"""The one launchd install/remove helper for a scheduled job on the owner's Mac (main tree only).

Imported by `price-refresh-daily.py`, `backup-daily.py` and `demo-mirror-daily.py`.
"""
import os
import plistlib
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server import ports  # noqa: E402
from store import records  # noqa: E402


machine_dir = ports.machine_dir  # the job's log lives beside the other machine state
WEEKDAYS = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")


def agent(label, script, root, hour, minute, log, remove, weekday=None, run_at_load=True, python=None):
    """Install or remove the job `label`. It runs daily, or weekly on launchd's `weekday` (0 is Sunday).
    `python` is the interpreter; None takes the root's `.venv` one where it has one."""
    plist = Path.home() / "Library" / "LaunchAgents" / (label + ".plist")
    uid = "gui/%d" % os.getuid()
    if remove:
        subprocess.run(["launchctl", "bootout", "%s/%s" % (uid, label)], capture_output=True)
        plist.unlink(missing_ok=True)
        ports.remove_old_agent(label)
        print("removed", label)
        return 0
    if (Path(root) / ".git").is_file():
        print("refusing: linked worktree. Install from the main checkout.")
        return 1
    if python is None:
        venv = Path(root) / ".venv" / "bin" / "python"
        python = venv if venv.exists() else sys.executable
    calendar = {"Hour": hour, "Minute": minute}
    if weekday is not None:
        calendar["Weekday"] = weekday
    payload = {
        "Label": label,
        "ProgramArguments": [str(python), str(script)],
        "WorkingDirectory": str(root),
        "StartCalendarInterval": calendar,
        "StandardOutPath": str(records.out_path(log)),
        "StandardErrorPath": str(records.out_path(log)),
        "EnvironmentVariables": {"PATH": os.environ.get("PATH", "/usr/bin:/bin")},
    }
    if run_at_load:
        payload["RunAtLoad"] = True  # a Mac that was off at the hour runs the job when it is next on
    plist.parent.mkdir(parents=True, exist_ok=True)
    with open(plist, "wb") as f:
        plistlib.dump(payload, f)
    subprocess.run(["launchctl", "bootout", "%s/%s" % (uid, label)], capture_output=True)
    r = subprocess.run(["launchctl", "bootstrap", uid, str(plist)], capture_output=True, text=True)
    when = "daily" if weekday is None else "weekly " + WEEKDAYS[weekday]
    print("bootstrap failed: " + r.stderr.strip() if r.returncode else "installed %s, %s %02d:%02d" % (label, when, hour, minute))
    return r.returncode
