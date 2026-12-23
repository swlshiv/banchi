#!/usr/bin/env python3
"""The `venv` step of `.session-setup.json`: a checkout's `.venv`.

A worktree takes a copy-on-write copy of the main checkout's `.venv` when that one is current for
this tree's requirements.txt, so it costs seconds and next to no disk. The copy is made aside in
the tree's git dir and renamed into place, so `.venv` is whole or absent. Its scripts and
`pyvenv.cfg` are pointed at this tree before the rename: a `pip` that still named main's `.venv`
would install into the main checkout.

Every other case runs `make venv`: a main checkout (a cloud session's clone), a tree that holds a
`.venv` already, no current one in main, or a file system that cannot clone. Main is only read.
"""
import ctypes
import filecmp
import os
import re
import shutil
import subprocess
import sys
import tempfile

TREE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
STAMP = os.path.join(".venv", ".deps-stamp")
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


def copy_from(main, aside):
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
    if not current(main):  # main was installed into while the copy was made
        return False
    os.rename(copy, target)
    return True


def main():
    home = os.path.dirname(git_path("--git-common-dir"))
    if home != TREE and not os.path.lexists(os.path.join(TREE, ".venv")) and current(home):
        aside = tempfile.mkdtemp(prefix="banchi-venv.", dir=git_path("--git-dir"))
        try:
            if copy_from(home, aside):
                print("venv-files: copied .venv from %s" % home)
                return
        except (OSError, subprocess.CalledProcessError) as error:
            print("venv-files: could not copy .venv from %s: %s" % (home, error))
        finally:
            shutil.rmtree(aside, ignore_errors=True)
    print("venv-files: make venv", flush=True)
    os.chdir(TREE)
    # In place of this process, so `make` holds the shared command's lock as long as it lives.
    os.execvp("make", ["make", "venv"])


if __name__ == "__main__":
    main()
