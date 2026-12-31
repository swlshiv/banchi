#!/usr/bin/env python3
"""One-time copy of what cannot be made again to iCloud Drive (DEBT67), and the restore from it: the photographs, a store
snapshot, the typed prices, the send receipts and the runs. Owner's Mac, main tree only.

The owner runs this by hand, once or when wanted. The launchd agent (`--agent`) is not installed. The card
photographs cannot be re-shot, so they exist in one place without this. One run copies, from the source root
(`store.files.home()`, D43):

  photos/ and captures/   every file, under its own path. A destination file is NEVER overwritten. One that
                          is missing is copied. One that has the source's size and mtime is skipped. One
                          that exists with another size or mtime is left untouched and counted as `differs`
                          (a re-shoot, D26, looks like this): the run ends `failed` and names the count.
                          Accepting a re-shoot is a manual act: delete its copy by hand, then run again.
                          The decision is made by `stat` alone: the default run never opens a destination
                          file (an evicted iCloud file would download). It never deletes in the destination,
                          so a sold card's photograph (D89) stays. A file is copied beside its place under
                          a `.tmp` name and renamed in, so a killed run leaves no half file to read as a
                          differing copy.
  inventory/store.sqlite  SQLite's online backup from a read-only connection (`store.db.open_read_only`):
                          no store lock, no write, so the capture server is never waited on. It is made
                          FIRST, in a local temp folder, and `PRAGMA integrity_check` must say `ok` before
                          anything is moved in: a damaged store replaces nothing and fails the run. Only
                          the finished file is moved in, so a failed or killed run leaves the last good
                          snapshot and no temp file.
  DATED_SNAPSHOT          `inventory/store-<YYYY-MM-DD>.sqlite`, the same snapshot under the day's name,
                          never replacing an existing file of that name. A second run the same day keeps
                          the day's first copy.
  WEEKLY_SNAPSHOT         a second snapshot, replaced from the same night's snapshot only when its file is
                          7 days old (by mtime) or more. A night whose snapshot fails replaces neither.
  inventory/*.json, inventory/codes.jsonl, inventory/sends/, inventory/markdowns/ and runs/
                          the typed prices and ticks, the code ledger, the receipts and the runs. These CHANGE,
                          so a file whose size or mtime differs replaces its copy, and the replaced copy is
                          moved to `earlier/<YYYY-MM-DD>/` under the same path, over nothing kept before.
                          Nothing is deleted. The line counts them as `answers=N`. A damaged `.json` or
                          `.jsonl` file, or a `prices.json` that the app refuses (`damaged`), replaces no
                          copy: it counts as a file that could not be copied.

One file that cannot be read does not stop the run: the rest are copied and the run ends `failed` with the
count. A source with no `photos/` tree fails. In a linked worktree the job refuses unless `DEST_ENV` is set.

The destination is `DEST_ENV` if set, else the default below. Its PARENT must exist; the folder itself is
made on the first run. A missing parent (iCloud Drive is off) is a failed run that creates nothing,
because a local folder made there never syncs and would read as a backup.

The sidecar `SIDECAR` holds the last good run's `cards` and `boxes` counts. On a night the weekly is due, a count
more than half below it replaces neither snapshot and fails the night; delete the sidecar to accept a real shrink.
A linked worktree with `DEST_ENV` set writes nothing to the machine folder but a lock.

The run leaves one line in `<machine dir>/backup-last-run`, which `make status` shows, and exits non-zero
on failure. FIRST COPY ONLY: the second copy on the Home Assistant drive is still on hold (DEBT67).

  backup-daily.py                     run once now
  backup-daily.py --verify            read-only: sha256 of every source file it copies (all but the store)
                                      against the destination, and the newest dated snapshot's integrity. Reads the
                                      destination on purpose (it downloads evicted iCloud files). Prints
                                      matches, mismatches and missing; exits non-zero on any mismatch or missing.
  backup-daily.py --agent [--remove]  install / remove the nightly launchd job (kept; not installed)
  backup-daily.py --restore <snapshot>  `make restore`: put a store snapshot back (below)

THE RESTORE is the owner's press and the app never runs it. It restores into `store.files.home()` and refuses,
moving nothing, while this checkout's app is listening, while a writer holds the store lock or any connection
has the store open, or when the named file is not a sound store. It copies the named snapshot first, then moves
`store.sqlite` with its `-wal` and `-shm` together into `inventory/before-restore-<time>/` and puts the copy in
their place. A snapshot copied over the store by hand is wrong: SQLite applies the old `-wal` to it. When the
snapshot sits in a folder named `inventory`, what else the backup holds beside it comes back too: a missing
file is copied, a `prices.json` that differs is replaced (the old one goes beside the old store), a damaged
`.json` or `.jsonl` file is replaced by a sound copy the same way, and every other file that differs is left
as it is. A damaged copy never replaces a sound file. Nothing is deleted.
"""
import argparse
import contextlib
import fcntl
import hashlib
import json
import os
import shutil
import socket
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

import launchagent  # scripts/launchagent.py, the shared installer; it puts the repo root on the path
from store import records

HERE = Path(__file__).resolve()
ROOT = HERE.parent.parent
LABEL = "com.banchi.backup"
DEST_ENV = "BANCHI_BACKUP_DEST"
DEFAULT_DEST = "~/Library/Mobile Documents/com~apple~CloudDocs/Banchi backup"
TREES = ("photos", "captures")
# What no run of the pipeline can make again, and what changes (`copy_answers`).
ANSWER_GLOBS = ("inventory/*.json", "inventory/codes.jsonl")
ANSWER_TREES = ("inventory/sends", "inventory/markdowns", "runs")
EARLIER = "earlier"  # a replaced copy is kept under `earlier/<the day it was replaced>/`
SNAPSHOT = Path("inventory") / "store.sqlite"
WEEKLY_SNAPSHOT = "inventory/store-weekly.sqlite"
DATED_SNAPSHOT = "inventory/store-%s.sqlite"  # % the local date, YYYY-MM-DD
WEEK_NS = 7 * 86400 * 10**9
SLACK_NS = 2 * 10**9  # a synced folder rounds mtimes
SIDECAR = "backup-last-counts.json"  # `cards` and `boxes` row counts of the last good run, beside the last-run file
COUNTED = ("cards", "boxes")
SIDE_SUFFIXES = ("", "-wal", "-shm")  # a store is its file and these two, moved together or not at all
RESTORE_TREES = TREES + ("runs", "inventory")  # what a backup folder may hold beside the snapshot
# SQLite's own lock bytes: PENDING, RESERVED and the 510-byte shared range. Every connection that has read a
# WAL store holds a shared lock there for as long as it is open.
SQLITE_LOCK_AT = 0x40000000
SQLITE_LOCK_LEN = 512


def last_run_file():
    return launchagent.machine_dir() / records.BACKUP_LAST_RUN


def sidecar_file():
    return last_run_file().with_name(SIDECAR)


def status_line():
    """The last-run line for `make status`, or a line saying none has run, with a stale mark past 36 hours.
    An absent file is not an error: the job never runs in a worktree or on CI."""
    try:
        line = last_run_file().read_text().strip()
    except OSError:
        line = ""
    try:
        old = time.time() - time.mktime(time.strptime(line[:19], "%Y-%m-%dT%H:%M:%S")) > 36 * 3600
    except ValueError:
        old = False
    if old:
        line += "  (stale: older than 36 hours)"
    return line or "no backup has run (`make backup` copies once; `make backup ARGS=--verify` checks the copy)"


def linked():
    """A linked worktree shares ~/.banchi with every checkout (D43), so it writes nothing there but a lock."""
    return (ROOT / ".git").is_file()


def agent(remove):
    # The launchd stdout file is the last-run file's sibling `.out`: a crash trace for the owner, no log.
    return launchagent.agent(LABEL, HERE, ROOT, 3, 30, last_run_file(), remove)


def require_photos(source_root):
    if not (source_root / "photos").is_dir():
        raise RuntimeError("the source has no photos/ folder (wrong BANCHI_HOME?): %s" % source_root)


def copy_tree(source_root, dest_root, trees=TREES, need_photos=True, leave=lambda rel: False):
    """(copied, skipped, differs, bad). `os.stat` on the destination only. A destination file is never
    replaced: one whose size or mtime differs from the source's is left as it is and its path goes in
    `differs`. A missing one is copied (`move_in` keeps the mtime and renames last, so a killed run leaves
    no half file for the next run to read as a differing copy). A file that cannot be read or written
    is counted in `bad` and the walk goes on. `leave(rel)` names a file that is not copied at all."""
    if need_photos:
        require_photos(source_root)
    copied = skipped = 0
    differs = []
    bad = []  # os.walk skips a folder it cannot list unless asked: each one counts as a bad file
    for top in trees:
        if not (source_root / top).is_dir():  # a missing captures/ is not bad
            continue
        for folder, _, names in os.walk(source_root / top, onerror=bad.append):
            for name in names:
                src = Path(folder) / name
                dst = dest_root / src.relative_to(source_root)
                if leave(src.relative_to(source_root)):
                    continue
                try:
                    s = src.stat()
                    try:
                        d = dst.stat()
                    except FileNotFoundError:
                        move_in(src, dst, replace=False)
                        copied += 1
                        continue
                    if d.st_size == s.st_size and abs(d.st_mtime_ns - s.st_mtime_ns) < SLACK_NS:
                        skipped += 1
                    else:
                        differs.append(src.relative_to(source_root))
                except OSError:
                    bad.append(src)
    return copied, skipped, differs, len(bad)


def answer_files(source_root, bad):
    """Every source file of `ANSWER_GLOBS` and `ANSWER_TREES`. A folder that cannot be listed goes in `bad`."""
    for pattern in ANSWER_GLOBS:
        yield from (path for path in sorted(source_root.glob(pattern)) if path.is_file())
    for top in ANSWER_TREES:
        if not (source_root / top).is_dir():
            continue
        for folder, _, names in os.walk(source_root / top, onerror=bad.append):
            for name in names:
                if not name.startswith(".") and not name.endswith((".tmp", ".lock")):
                    yield Path(folder) / name


def keep_earlier(dst, dest_root):
    """Move the copy at `dst` under `EARLIER/<today>/`, never over one kept before."""
    from store import clock

    kept = dest_root / EARLIER / str(clock.central_day(clock.now())) / dst.relative_to(dest_root)
    target, n = kept, 1
    while target.exists():
        n += 1
        target = kept.with_name("%s.%d%s" % (kept.stem, n, kept.suffix))
    target.parent.mkdir(parents=True, exist_ok=True)
    os.replace(dst, target)


def copy_answers(source_root, dest_root):
    """(copied, bad). Unlike a photograph these change, so a changed one replaces its copy and the replaced
    copy is kept (`move_in`'s `keep_under`). Judged by `stat` alone, as `copy_tree` judges. A `damaged` source
    file never replaces a copy, because a restore does not read `EARLIER`: the copy stays and the file counts
    in `bad`. The copy itself is not opened."""
    copied = 0
    bad = []
    for src in answer_files(source_root, bad):
        dst = dest_root / src.relative_to(source_root)
        try:
            s = src.stat()
            if dst.exists():
                d = dst.stat()
                if d.st_size == s.st_size and abs(d.st_mtime_ns - s.st_mtime_ns) < SLACK_NS:
                    continue
                if damaged(src):
                    bad.append(src)
                    continue
            move_in(src, dst, keep_under=dest_root)
            copied += 1
        except OSError:
            bad.append(src)
    return copied, len(bad)


def move_in(local, dst, replace=True, keep_under=None):
    """Copy a finished local file beside `dst` and rename it into place: a reader never sees half a file.
    `replace=False` never touches an existing `dst` (the check and the rename are not atomic together, which
    the run's lock covers). With `keep_under`, the old `dst` is moved by `keep_earlier` only after the new
    copy is whole, so a source that cannot be read or a full destination leaves it where it is. Returns
    whether `dst` was written."""
    if not replace and dst.exists():
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(dst.name + ".tmp")
    try:
        shutil.copy2(local, tmp)
        if keep_under is not None and dst.exists():
            keep_earlier(dst, keep_under)
        os.replace(tmp, dst)
    finally:
        tmp.unlink(missing_ok=True)
    return True


def read_counts(path):
    """The sidecar's counts, or None: no sidecar (a first night) or one that cannot be read."""
    try:
        counts = json.loads(path.read_text())
        return {t: int(counts[t]) for t in COUNTED}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def snapshot(source_root, dest_root, last_good=None):
    """Make the snapshots; return tonight's `cards` and `boxes` counts, read from the local copy. The local copy
    must pass `PRAGMA integrity_check` before anything is moved in: SQLite's online backup copies a damaged page
    without reading it. On a night the weekly is due, a count more than half below `last_good` (the shrink guard)
    replaces neither snapshot. The dated copy never replaces a file of its name."""
    from store import db

    with tempfile.TemporaryDirectory() as folder:
        local = Path(folder) / "store.sqlite"
        src = db.open_read_only(source_root / SNAPSHOT)
        try:
            out = sqlite3.connect(local)
            try:
                src.backup(out)
            finally:
                out.close()
        finally:
            src.close()
        conn = sqlite3.connect(local)
        try:
            try:
                verdict = conn.execute("PRAGMA integrity_check").fetchall()
            except sqlite3.DatabaseError as exc:  # a page too damaged to walk raises instead of reporting
                verdict = [(str(exc),)]
            if verdict != [("ok",)]:
                raise RuntimeError("the store copy failed its integrity check, nothing moved in: %s" % verdict[0][0][:120])
            counts = {t: conn.execute("SELECT COUNT(*) FROM %s" % t).fetchone()[0] for t in COUNTED}
        finally:
            conn.close()
        weekly = dest_root / WEEKLY_SNAPSHOT
        try:
            due = time.time_ns() - weekly.stat().st_mtime_ns >= WEEK_NS
        except FileNotFoundError:
            due = True
        if due and last_good:
            shrunk = ["%s %d to %d" % (t, last_good[t], counts[t]) for t in COUNTED if counts[t] * 2 < last_good[t]]
            if shrunk:
                raise RuntimeError("the store shrank by more than half (%s); neither snapshot replaced" % ", ".join(shrunk))
        move_in(local, dest_root / SNAPSHOT)
        move_in(local, dest_root / (DATED_SNAPSHOT % time.strftime("%Y-%m-%d")), replace=False)
        if due:
            move_in(local, weekly)
    return counts


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify(source_root, dest_root):
    """(matches, mismatches, missing, snapshot name, integrity) of the destination against the source. Read-only.
    Reads destination files on purpose, unlike the default run. A file that cannot be read, a folder that
    cannot be listed and a store copy that cannot be opened count as a mismatch, never as a match."""
    require_photos(source_root)
    if not any(f.is_file() for f in (source_root / "photos").rglob("*")):
        raise RuntimeError("the source holds no files under photos/ (wrong BANCHI_HOME?): %s" % source_root)
    matches, mismatches, missing = 0, [], []
    unlisted = []

    def sources():
        for top in TREES:
            if (source_root / top).is_dir():
                for folder, _, names in os.walk(source_root / top, onerror=unlisted.append):
                    yield from (Path(folder) / name for name in names)
        yield from answer_files(source_root, unlisted)

    for src in sources():
        dst = dest_root / src.relative_to(source_root)
        try:
            if not dst.is_file():
                missing.append(src.relative_to(source_root))
            elif dst.stat().st_size == src.stat().st_size and sha256(src) == sha256(dst):
                matches += 1
            else:
                mismatches.append(src.relative_to(source_root))
        except OSError:
            mismatches.append(src.relative_to(source_root))
    mismatches += [Path(exc.filename) for exc in unlisted]
    newest = sorted((dest_root / SNAPSHOT).parent.glob(Path(DATED_SNAPSHOT % "????-??-??").name))
    if not newest:
        return matches, mismatches, missing, "none", "none"
    try:
        # immutable: no lock and no -wal or -shm file beside a copy in a synced folder
        conn = sqlite3.connect("%s?immutable=1" % newest[-1].as_uri(), uri=True)
        try:
            integrity = "ok" if conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)] else "bad"
        finally:
            conn.close()
    except sqlite3.Error:
        integrity = "bad"
    return matches, mismatches, missing, newest[-1].name, integrity


def destination():
    return Path(os.environ.get(DEST_ENV) or DEFAULT_DEST).expanduser()


def run_verify():
    sys.path.insert(0, str(ROOT))
    from store import files

    try:
        matches, mismatches, missing, snap, integrity = verify(files.home(), destination())
    except RuntimeError as exc:
        print("verify: failed: %s" % exc)
        return 1
    print("verify: matches=%d mismatches=%d missing=%d snapshot=%s integrity=%s" % (matches, len(mismatches), len(missing), snap, integrity))
    for label, found in (("mismatch", mismatches), ("missing", missing)):
        for rel in found:
            print("%s %s" % (label, rel))
    return 0 if integrity == "ok" and not mismatches and not missing else 1


def run():
    sys.path.insert(0, str(ROOT))
    from store import files

    dest = destination()
    problems = []
    differs = []
    counts = None
    try:
        if not dest.parent.is_dir():
            raise RuntimeError("the destination's parent folder is not there (is iCloud Drive on?): %s" % dest.parent)
        dest.mkdir(exist_ok=True)
        source = files.home()
        try:
            counts = snapshot(source, dest, None if linked() else read_counts(sidecar_file()))
        except Exception as exc:  # noqa: BLE001 - the photographs are copied anyway; the night still fails
            problems.append("snapshot failed: %s: %s" % (type(exc).__name__, " ".join(str(exc).split())))
        copied, skipped, differs, bad = copy_tree(source, dest)
        if differs:
            problems.append(
                "%d files differ from their copies and were left untouched (a re-shoot looks like this; "
                "to accept one, delete its copy by hand and run again)" % len(differs)
            )
        answers, lost = copy_answers(source, dest)
        bad += lost
        if bad:
            problems.append("%d files could not be copied" % bad)
        verdict, ok = "ok copied=%d skipped=%d answers=%d" % (copied, skipped, answers), 0
        if problems:
            verdict, ok = "failed " + "; ".join(problems), 1
    except Exception as exc:  # noqa: BLE001 - every failure is a recorded line and a non-zero exit
        verdict, ok = "failed %s: %s" % (type(exc).__name__, " ".join(str(exc).split())), 1
        if problems:
            verdict += "; " + "; ".join(problems)
    line = records.clean("%s %s" % (time.strftime("%Y-%m-%dT%H:%M:%S"), verdict))
    if not linked():
        try:
            last_run_file().write_text(line + "\n")
        except OSError as exc:  # a log line never changes the run's own result
            records.say_unwritten(last_run_file(), exc)
        if not ok:
            sidecar_file().write_text(json.dumps(counts) + "\n")  # a good run only: the next night compares to it
    print(line)
    for rel in differs[:20]:
        print("differs %s" % rel)
    return ok


class Refused(RuntimeError):
    """The restore will not run. Nothing was moved."""


def app_is_listening(home):
    """True when `home` is this checkout's own store and something answers its capture port. An idle
    server holds no connection, so the store's locks alone do not show it."""
    from server import ports
    from store import files

    if home.resolve() != files.REPO_ROOT.resolve():
        return False
    with socket.socket() as probe:
        probe.settimeout(0.5)
        return probe.connect_ex(("127.0.0.1", ports.capture_port(ROOT))) == 0


@contextlib.contextmanager
def store_to_ourselves(inventory):
    """The store lock, and SQLite's own lock bytes on the live file. Neither wait: a restore runs with
    the app down or not at all. The probe takes file locks only and opens no database, so it changes
    nothing and works on a damaged store."""
    from store import files

    try:
        with files.exclusive(inventory, timeout=0):
            live = inventory / SNAPSHOT.name
            if not live.is_file():
                yield
                return
            with open(live, "rb+") as handle:
                try:
                    fcntl.lockf(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB, SQLITE_LOCK_LEN, SQLITE_LOCK_AT)
                except OSError:
                    raise Refused("the server or a job has the store open. Stop the app and every job first.") from None
                yield
    except files.LockTimeout:
        raise Refused("the server or a job is writing the store. Stop the app and every job first.") from None


def stage_snapshot(named, staged):
    """Copy the named snapshot to `staged`, check it, and return its row counts. SQLite's own backup
    and not a file copy, so a store kept aside with a `-wal` comes back whole."""
    from store import db

    try:
        src = db.open_read_only(named)
        try:
            out = sqlite3.connect(staged)
            try:
                src.backup(out)
            finally:
                out.close()
        finally:
            src.close()
        conn = sqlite3.connect(staged)
        try:
            verdict = conn.execute("PRAGMA integrity_check").fetchall()
            if verdict != [("ok",)]:
                raise Refused("%s fails its integrity check: %s" % (named, str(verdict[0][0])[:120]))
            counts = {t: conn.execute("SELECT COUNT(*) FROM %s" % t).fetchone()[0] for t in COUNTED}
        finally:
            conn.close()
    except sqlite3.Error as exc:
        raise Refused("%s could not be copied and checked: %s." % (named, exc)) from None
    with open(staged, "rb+") as handle:
        os.fsync(handle.fileno())
    return counts


def new_aside(inventory):
    """A new folder for what a restore replaces. Never one that exists."""
    stamp, n = time.strftime("before-restore-%Y-%m-%d-%H%M%S"), 1
    while True:
        aside = inventory / (stamp if n == 1 else "%s-%d" % (stamp, n))
        try:
            aside.mkdir()
            return aside
        except FileExistsError:
            n += 1


def swap_in(staged, live, aside):
    """Move the live store and its side files into `aside`, then rename `staged` into place. A failure
    moves them back."""
    moved = []
    try:
        for suffix in SIDE_SUFFIXES:
            old = live.with_name(live.name + suffix)
            if old.exists():
                os.replace(old, aside / old.name)
                moved.append(old)
        os.replace(staged, live)
    except BaseException:
        for old in moved:
            os.replace(aside / old.name, old)
        raise


def damaged(path):
    """Whether the app refuses this file. `prices.json` is judged by the app's own price reader, with every
    answer and every run's override: it can parse and still be refused. Any other `.json` or `.jsonl`
    file is judged by whether it parses. A file that cannot be opened raises `OSError`."""
    from pipeline import corpus
    from store import files

    def read_prices(target):
        book = corpus.Corpus.read(target)
        for run_name in (None, *book.overrides):
            book.for_run(run_name)

    read = {".json": files.read_json, ".jsonl": files.read_jsonl}.get(path.suffix)
    if path.name == corpus.FILENAME:
        read = read_prices
    try:
        if read:
            read(path)
    except OSError:
        raise
    except Exception:  # noqa: BLE001 - a wrong shape raises more than ValueError, and each one is a refusal
        return True
    return False


def replace_damaged(backup, home, differs, aside):
    """(replaced, bad). A file that differs is left as it is, but a damaged one holds nothing to keep
    over the backup's sound copy: it goes into `aside` and the copy takes its place."""
    replaced = bad = 0
    for rel in differs:
        held, here = backup / rel, home / rel
        try:
            if not damaged(here) or damaged(held):
                continue
            (aside / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(here, aside / rel)
            move_in(held, here)
            replaced += 1
        except OSError:
            bad += 1
    return replaced, bad


def left_out_of_a_restore(rel):
    """The store snapshots are not files to bring back, and `prices.json` has its own rule."""
    name = rel.name
    if name.startswith(".") or name.endswith(".tmp"):
        return True
    return rel.parts[0] == "inventory" and (
        (name.startswith("store") and ".sqlite" in name) or name == "prices.json"
    )


def restore(named, home):
    """Put `named` back as the store under `home`, then what else its backup folder holds. Returns the
    exit code. Raises `Refused` before anything is moved."""
    if not named.is_file():
        raise Refused("there is no file %s." % named)
    inventory = home / SNAPSHOT.parent
    live = home / SNAPSHOT
    if live.exists() and os.path.samefile(named, live):
        raise Refused("%s is the live store itself. Name a snapshot in the backup folder." % named)
    if app_is_listening(home):
        raise Refused("the app is running. Stop it with `make down`, then run the restore again.")
    inventory.mkdir(parents=True, exist_ok=True)
    with store_to_ourselves(inventory):
        with tempfile.TemporaryDirectory(dir=inventory, prefix=".restore-") as folder:
            staged = Path(folder) / SNAPSHOT.name
            counts = stage_snapshot(named, staged)
            aside = new_aside(inventory)
            swap_in(staged, live, aside)
        print("restored         %s from %s: %s" % (live, named, ", ".join("%d %s" % (counts[t], t) for t in COUNTED)))
        # SAID NOW, so where the old files went is on screen even if a later copy fails.
        if any(aside.iterdir()) or (inventory / "prices.json").is_file():
            print("kept             anything replaced is in %s" % aside)
        backup = named.parent.parent if named.parent.name == SNAPSHOT.parent.name else None
        bad = 0
        if backup is not None:
            held, prices = backup / SNAPSHOT.parent / "prices.json", inventory / "prices.json"
            if not held.is_file():
                print("prices           the backup holds no prices.json; %s" % (
                    "the one here is as it was" if prices.is_file() else
                    "none is here either, so join and emit refuse until it is restored or "
                    "`./banchi prices defaults --write` accepts defaults"))
            elif prices.is_file() and damaged(held) and not damaged(prices):
                print("prices           the backup's prices.json is damaged and was not brought back; "
                      "the one here is as it was")
            elif not prices.is_file() or prices.read_bytes() != held.read_bytes():
                if prices.is_file():
                    shutil.copy2(prices, aside / prices.name)
                move_in(held, prices)
                print("prices           prices.json is now the backup's")
            copied, _, differs, bad = copy_tree(
                backup, home, trees=RESTORE_TREES, need_photos=False, leave=left_out_of_a_restore
            )
            replaced, failed = replace_damaged(backup, home, differs, aside)
            bad += failed
            if replaced:
                print("damaged          %d damaged file(s) are now the backup's; the damaged ones are in %s, and newer "
                      "lines may be only there" % (replaced, aside))
            print("files            %d missing file(s) copied back, %d that differ left as they are"
                  % (copied, len(differs) - replaced))
            if bad:
                print("failed           %d file(s) in the backup could not be copied; run the restore again" % bad)
        if not any(aside.iterdir()):
            aside.rmdir()
    return 1 if bad else 0


def run_restore(named):
    sys.path.insert(0, str(ROOT))
    from store import files

    if not named:
        print('restore: name the snapshot: make restore ARGS="<a store snapshot file in %s>"'
              % (destination() / SNAPSHOT.parent))
        return 1
    try:
        return restore(Path(named).expanduser().resolve(), files.home())
    except Refused as exc:
        print("restore refused: %s Nothing was moved." % exc)
        return 1
    except Exception as exc:  # noqa: BLE001 - a sentence and a non-zero exit, never a traceback
        print("restore failed: %s: %s" % (type(exc).__name__, " ".join(str(exc).split())))
        return 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--agent", action="store_true")
    ap.add_argument("--remove", action="store_true")
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--restore", metavar="SNAPSHOT")
    a = ap.parse_args()
    if a.agent:
        sys.exit(agent(a.remove))
    if a.restore is not None:  # into this checkout's own store, so it needs no main tree and no backup lock
        sys.exit(run_restore(a.restore))
    if (ROOT / ".git").is_file() and not os.environ.get(DEST_ENV):
        # A linked worktree shares ~/.banchi, so even the last-run line stays unwritten.
        sys.exit("refused: this is a linked worktree; the backup runs from the main tree (or set %s)" % DEST_ENV)
    if a.verify:  # read-only: no machine folder, no lock, no last-run line
        sys.exit(run_verify())
    last_run_file().parent.mkdir(parents=True, exist_ok=True)
    lock = open(last_run_file().with_suffix(".lock"), "w")  # noqa: SIM115 held for the process life
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        print("skipped: another run holds the lock")
        sys.exit(0)
    sys.exit(run())
