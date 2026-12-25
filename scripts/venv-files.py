#!/usr/bin/env python3
"""The `venv` step of `.session-setup.json`: a checkout's `.venv`.

A worktree takes a copy-on-write copy of the main checkout's `.venv` when that one is current for
this tree's requirements.txt, so it costs seconds and next to no disk. The copy is made aside in
the tree's git dir and renamed into place, so `.venv` is whole or absent. Its scripts and
`pyvenv.cfg` are pointed at this tree before the rename: a `pip` that still named main's `.venv`
would install into the main checkout.

`.venv/.requirements-digest` holds the digest of the requirements.txt the `.venv` was installed
from, so a changed file is installed again whatever its time says. It is written after a full
success only. A `.venv` with no digest that make's own stamp calls current gets the digest and no
install. Every other case runs `make venv`: a tree with no `.venv` and no copy to take, another or
an outdated requirements.txt, or a file system that cannot clone. Main is only read.
"""
import ctypes
import filecmp
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile

TREE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
STAMP = os.path.join(".venv", ".deps-stamp")
# The step's `done` file in .session-setup.json.
RECORD = os.path.join(".venv", ".requirements-digest")
# The `.venv` of a script's interpreter, after `#!` or after pip's `'''exec' ` form for a long path.
INTERPRETER = re.compile(rb"""(?:^#!|^'''exec' "?)(/[^\n"]*/\.venv)/bin/python""", re.M)


def git_path(flag):
    done = subprocess.run(["git", "-C", TREE, "rev-parse", "--path-format=absolute", flag],
                          check=True, capture_output=True, text=True)
    return os.path.realpath(done.stdout.strip())


def current(main):
    """True when main's `.venv` was installed from this tree's requirements.txt: its stamp is
    there, main's file is this tree's byte for byte, and main's file is not newer than the stamp
    (the Makefile's `VENV_GUARD` rule)."""
    theirs = os.path.join(main, "requirements.txt")
    try:
        return (not os.path.islink(os.path.join(main, ".venv"))
                and os.stat(theirs).st_mtime_ns <= os.stat(os.path.join(main, STAMP)).st_mtime_ns
                and filecmp.cmp(theirs, os.path.join(TREE, "requirements.txt"), shallow=False))
    except OSError:
        return False


def digest():
    """claude-settings' form of a `done` file's content (`hooks/session_setup.py` `digest_of`)."""
    with open(os.path.join(TREE, "requirements.txt"), "rb") as handle:
        return hashlib.sha256(handle.read()).hexdigest() + "\n"


def recorded():
    """The digest the tree's `.venv` holds, or None with no digest file."""
    try:
        with open(os.path.join(TREE, RECORD), encoding="ascii", errors="replace") as handle:
            return handle.read()
    except FileNotFoundError:
        return None


def record(root, content):
    """Write the digest file under `root`, the folder that holds `.venv`."""
    if os.path.isdir(os.path.join(root, ".venv")):
        with open(os.path.join(root, RECORD), "w", encoding="ascii", newline="\n") as handle:
            handle.write(content)


def can_clone(source, probe):
    """macOS's `cp -c` copies the bytes in full where it cannot clone, so clonefile(2) is asked
    first. Elsewhere `cp --reflink=always` fails by itself."""
    if sys.platform != "darwin":
        return True
    if ctypes.CDLL(None).clonefile(os.fsencode(source), os.fsencode(probe), 0) != 0:
        return False
    os.remove(probe)
    return True


def point(venv, old, new):
    """Write `new` for `old` in pyvenv.cfg, the activate files and each `#!` script of bin. A script
    whose interpreter is in a `.venv` under another path (main's checkout was renamed) is pointed
    here too. A link and a compiled program are left as they are."""
    folder = os.path.join(venv, "bin")
    paths = [os.path.join(venv, "pyvenv.cfg")] + [os.path.join(folder, n) for n in os.listdir(folder)]
    for path in paths:
        if os.path.islink(path) or not os.path.isfile(path):
            continue
        with open(path, "rb") as handle:
            data = handle.read()
        name = os.path.basename(path)
        if not (data.startswith(b"#!") or name.startswith("activate") or name == "pyvenv.cfg"):
            continue
        moved = data.replace(old, new)
        other = INTERPRETER.search(b"\n".join(moved.split(b"\n", 2)[:2]))
        if other:
            moved = moved.replace(other.group(1) + b"/bin/", new + b"/bin/")
        if moved != data:
            with open(path, "wb") as handle:
                handle.write(moved)


def copy_from(main, aside, wanted):
    """True when this tree's `.venv` is now a copy of main's."""
    source = os.path.join(main, ".venv")
    target = os.path.join(TREE, ".venv")
    copy = os.path.join(aside, ".venv")
    if not can_clone(os.path.join(main, STAMP), os.path.join(aside, "probe")):
        return False
    flag = "-c" if sys.platform == "darwin" else "--reflink=always"
    subprocess.run(["cp", flag, "-R", source, copy], check=True)
    point(copy, os.fsencode(source), os.fsencode(target))
    # A clone keeps main's time, which the requirements.txt just checked out here is newer than.
    os.utime(os.path.join(copy, ".deps-stamp"))
    # Main's own digest file, where it has one, says nothing about this tree.
    if os.path.lexists(os.path.join(aside, RECORD)):
        os.remove(os.path.join(aside, RECORD))
    if not current(main):  # main was installed into while the copy was made
        return False
    record(aside, wanted)
    os.rename(copy, target)
    return True


def main():
    home = os.path.dirname(git_path("--git-common-dir"))
    venv = os.path.join(TREE, ".venv")
    wanted = digest()
    if home != TREE and not os.path.lexists(venv) and current(home):
        aside = tempfile.mkdtemp(prefix="banchi-venv.", dir=git_path("--git-dir"))
        try:
            if copy_from(home, aside, wanted):
                print("venv-files: copied .venv from %s" % home)
                return
        except (OSError, subprocess.CalledProcessError) as error:
            print("venv-files: could not copy .venv from %s: %s" % (home, error))
        finally:
            shutil.rmtree(aside, ignore_errors=True)
    if current(TREE) and recorded() in (None, wanted):
        record(TREE, wanted)
        print("venv-files: .venv is current")
        return
    # Both marks go first, so a failed or killed install is not read as current by the next run.
    if not os.path.islink(venv):
        for mark in (RECORD, STAMP):
            if os.path.lexists(os.path.join(TREE, mark)):
                os.remove(os.path.join(TREE, mark))
    print("venv-files: make venv", flush=True)
    # `close_fds=False`: `make` holds the shared command's lock as long as it lives.
    code = subprocess.run(["make", "venv"], cwd=TREE, close_fds=False).returncode
    if code:
        sys.exit(code if code > 0 else 1)
    record(TREE, wanted)


if __name__ == "__main__":
    main()
