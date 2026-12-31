#!/usr/bin/env python3
"""What happened at a time: one line of time from every record `store/records.py` lists.

  python3 scripts/what-happened.py [screen] <date | from..to> [HH:MM] [--span 15]

Dates and times are US Central. With HH:MM it shows everything within --span minutes either side of it. A
date or a range alone shows the worst presses, loads, slow inputs, freezes, slow requests and errors, and
says how many other records it left out. With a screen, the browser's lines for other screens are left out.

It reads the main checkout, from a worktree too, and the store read-only. A record that it could not read is
named as unknown, with the reason. It writes nothing, and prints at most 200 lines of the records, each
scrubbed of secrets.
"""

from __future__ import annotations

import argparse
import contextlib
import fnmatch
import json
import os
import re
import sqlite3
import stat
import subprocess
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Dict, Iterator, List, NamedTuple, Optional, Tuple

TREE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TREE))

from server import ports  # noqa: E402
from store import clock, db, files, numbers, queues, records  # noqa: E402

CAP = 200
#: How many files one entry names, for a record that is many files.
NAMED_FILES = 3
#: What a bare date or a range lists. `file` is a record with no line times.
WORST = ("file", "error", "slow", "press", "load", "slow-input", "freeze", "dropped")

_FIELD = re.compile(r'([\w-]+)=("(?:[^"\\]|\\.)*"|\S+)')
#: A line that says something broke: a traceback, an exception's name, or a 5xx answer. The name is Python's own
#: `Name: message`, or stands after what was being done, as `files.log_cause` and the price service print it. A
#: colon with no space after it, as in a URL, is part of what was being done. Behind any other colon the name has
#: to end as an exception's does.
_ERROR = re.compile(
    r'Traceback \(most recent|^Exception in thread|\bunhandled \w+|^[\w.]*(?:Error|Exception): |'
    r'^(?:[^:"]|:(?! ))+: _?[A-Z]\w*:(?: |$)|^[^"]*: _?[A-Z]\w*(?:Error|Exception): |HTTP/1\.\d" 5\d\d '
)
#: The words the jobs, the supervisor and the server use for a thing that did not happen. Not read in a
#: request line, which its status judges: its path and query hold the person's own words. A job that
#: succeeded uses some of them too ("a reason it could not", "did not mention").
_FAILED = re.compile(
    r"\bfailed\b|\bcould not \w|\bdid not\b(?! mention\b)|"
    r"\bnot (?:starting|restarting|building|finished|executable)\b|"
    r": not found\b|\bnothing published\b|\btimed out\b|\bexited \(",
    re.IGNORECASE,
)
#: What stands before a failure phrase that a count of 0 is in front of, so nothing failed: `0 could not be
#: read`, `0 group(s) failed`. A count opens the line or a clause, so the 0 of `step 0 failed` is not one.
_NO_COUNT = re.compile(r"(?:^|[,:;(]| {2}|\band ) *0 (?:(?:[\w-]+ )?[\w-]+(?:\(\w+\)|s) )?$")
_NAMED_TIME = re.compile(r"(\d{8}-\d{6})")


class Entry(NamedTuple):
    at: datetime
    record: str
    text: str
    kind: str = "line"
    screen: str = ""
    weight: float = 0.0


class Window(NamedTuple):
    start: datetime
    end: datetime

    def holds(self, at: datetime) -> bool:
        return self.start <= at <= self.end


def aware(moment: datetime) -> datetime:
    """A time with no zone is the Mac's own, which is the owner's."""
    return moment if moment.tzinfo else moment.replace(tzinfo=clock.CENTRAL)


def local(moment: datetime) -> str:
    return f"{moment.astimezone(clock.CENTRAL):%Y-%m-%d %H:%M:%S.%f}"[:-3]


class Unread(Dict[str, List[str]]):
    """Each record that could not be read, with its reasons. The answer names them, and only an answer with
    none of them says that there is nothing."""

    def add(self, record: str, reason: str) -> None:
        self.setdefault(record, []).append(reason)

    @contextlib.contextmanager
    def reading(self, record: str, why: str = "it could not be read") -> Iterator[None]:
        """Every read of a record stands inside this: a read that fails is unknown, never empty."""
        try:
            yield
        except (OSError, ValueError, sqlite3.Error, files.StoreError, db.TooManyRaces) as exc:
            self.add(record, f"{why} ({type(exc).__name__}: {exc})")

    def lines(self) -> List[str]:
        return [
            f"{record}: unknown, {reasons[0]}"
            + (f", and {len(reasons) - 1} more like it." if len(reasons) > 1 else ".")
            for record, reasons in self.items()
        ]


def main_checkout() -> Tuple[Path, str]:
    """`(the checkout that holds the live store, why git did not say)`: the parent of git's common folder,
    from a worktree too. Where git does not say, this checkout, and the reason."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    try:
        found = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=TREE, env=env,
            capture_output=True, text=True, check=True, timeout=30,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError) as exc:
        return TREE, f"{type(exc).__name__}: {str(getattr(exc, 'stderr', None) or exc).strip()}"
    return (Path(found).parent, "") if found else (TREE, "git printed no folder")


def roots(main: Path) -> Dict[str, Path]:
    home = os.environ.get(files.HOME_ENV, "").strip()
    return {
        "tree": main,
        "home": Path(home).expanduser().resolve() if home else main,
        "machine": ports.machine_dir(),
    }


def number(value: str) -> float:
    found = re.match(r"-?\d+(?:\.\d+)?", value.strip('"'))
    return float(found.group(0)) if found else 0.0


def says_failed(rest: str) -> bool:
    return any(not _NO_COUNT.search(rest, 0, found.start()) for found in _FAILED.finditer(rest))


def line_entry(record: records.Record, at: datetime, rest: str) -> Entry:
    """What kind of line this is, its screen, and how bad it is beside others of its kind."""
    kind, screen, weight = "line", "", 0.0
    word = rest.split(" ", 1)[0]
    if rest.startswith(records.SLOW_PREFIX):
        kind = "slow"
        found = re.search(r"\btotal=([\d.]+)s", rest)
        weight = float(found.group(1)) * 1000 if found else 0.0
    elif word in records.BROWSER_KINDS:
        fields = dict(_FIELD.findall(rest))
        kind, screen = word, fields.get("screen", "").strip('"')
        if kind == "load":
            weight = number(fields.get("net", "0")) + number(fields.get("draw", "0"))
        elif kind == "press":
            # A press sent while it still waited says `waiting` in place of `done`.
            weight = number(fields.get("done", fields.get("waiting", "0")))
        else:
            weight = number(fields.get("dropped" if kind == "dropped" else "ms", "0"))
    elif _ERROR.search(rest) or (" HTTP/1." not in rest and says_failed(rest)):
        kind = "error"
    return Entry(at, record.name, rest, kind, screen, weight)


# ------------------------------------------------------------------------------------ the records


def paths_of(record: records.Record, where: Dict[str, Path], unread: Unread) -> List[Path]:
    """The record's files, oldest turned one first. A folder or file not made yet is none."""
    found = [where[record.root]]
    for part in Path(record.path).parts:
        if "*" not in part:
            found = [folder / part for folder in found]
            continue
        listed: List[Path] = []
        for folder in found:
            # Not `glob`, which takes a folder that it cannot list for an empty one.
            with unread.reading(record.name), contextlib.suppress(FileNotFoundError, NotADirectoryError):
                listed += sorted(folder / name for name in os.listdir(folder) if fnmatch.fnmatch(name, part))
        found = listed
    if record.kind == records.LINES:
        found = [records.turned(path, n) for path in found for n in range(records.TURNED_KEPT, 0, -1)] + found
    present = []
    for path in found:
        with unread.reading(record.name), contextlib.suppress(FileNotFoundError, NotADirectoryError):
            if stat.S_ISREG(path.stat().st_mode):
                present.append(path)
    return present


def read_lines(
    record: records.Record, paths: List[Path], window: Window, unread: Unread
) -> Tuple[List[Entry], List[Path], Optional[datetime]]:
    """`(entries in the window, files with no line times, the record's first time)`. A line with no time
    of its own takes the time of the line before it."""
    entries: List[Entry] = []
    untimed: List[Path] = []
    first: Optional[datetime] = None
    for path in paths:
        at: Optional[datetime] = None
        with unread.reading(record.name):
            with open(path, encoding="utf-8", errors="replace") as handle:
                for raw in handle:
                    moment, rest = records.read_line(raw.rstrip("\n"))
                    if moment is not None:
                        at = aware(moment)
                        first = at if first is None else min(first, at)
                    if at is not None and rest.strip() and window.holds(at):
                        entries.append(line_entry(record, at, rest.strip()))
            if at is None and path.stat().st_size:
                untimed.append(path)
    return entries, untimed, first


def line_count(path: Path) -> int:
    with open(path, "rb") as handle:
        data = handle.read()
    return data.count(b"\n") + (1 if data and not data.endswith(b"\n") else 0)


def file_entry(
    record: records.Record, paths: List[Path], where: Path, window: Window, unread: Unread
) -> List[Entry]:
    """One entry for a record with no line times: each file's name, its time and its line count. A file
    holds nothing of the window if it was last written before it, and one named for its moment only if
    that moment is inside. A file written after the window may have run through it, so each one is named
    or counted."""
    dated: List[Tuple[datetime, Path]] = []
    for path in paths:
        if record.kind == records.NAMED:
            found = _NAMED_TIME.search(path.name)
            if not found:
                continue
            at = datetime.strptime(found.group(1), "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
            if not window.holds(at):
                continue
        else:
            written: Optional[datetime] = None
            with unread.reading(record.name):
                written = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)
            if written is None or written < window.start:
                continue
            at = written
        dated.append((at, path))
    if not dated:
        return []
    dated.sort()
    # The first file written after the window, else the last one inside it. The names end at it, so the
    # nearest to the window are the ones named, and it gives the entry its time.
    nearest = min(sum(at <= window.end for at, _ in dated), len(dated) - 1)
    first_named = max(0, nearest + 1 - NAMED_FILES)
    named = []
    for at, path in dated[first_named:first_named + NAMED_FILES]:
        with unread.reading(record.name):
            count = line_count(path)
            named.append(
                f"{os.path.relpath(path, where)}, written {local(at)[:16]}, {count} line{'' if count == 1 else 's'}")
    if not named:
        return []
    more = f", and {len(dated) - NAMED_FILES} more files" if len(dated) > NAMED_FILES else ""
    return [Entry(dated[nearest][0], record.name, f"no line times: {'; '.join(named)}{more}", "file")]


def from_epoch(seconds: Optional[int]) -> Optional[datetime]:
    return None if seconds is None else datetime.fromtimestamp(seconds, timezone.utc)


def select(conn: sqlite3.Connection, sql: str, params: tuple = ()) -> list:
    """The rows, or none where an older store holds no such table or column. A damaged store raises."""
    try:
        return conn.execute(sql, params).fetchall()
    except sqlite3.OperationalError as exc:
        if str(exc).startswith("no such "):
            return []
        raise


class Cards(NamedTuple):
    """What the store holds that names the card of an event."""

    by_position: Dict[str, Tuple[str, Optional[datetime]]]  # its name, and when it was captured
    by_cid: Dict[str, str]
    by_sku: Dict[str, str]
    removals: List[Tuple[datetime, dict]]  # each `removed` and `renumbered` line, oldest first

    def name(self, at: datetime, position: str, held: dict) -> str:
        """The event's own name, else its SKU's, else its card's by id. Only an event with none of
        those is named by position: the card that stood there, followed through later removals."""
        if held.get("name"):
            return str(held["name"])
        if str(held.get("sku")) in self.by_sku:
            return self.by_sku[str(held["sku"])]
        if held.get("cid"):
            return self.by_cid.get(str(held["cid"]), "")
        if not re.fullmatch(r"\d+/\d+", position):
            return ""
        # The line a shifted card gets at its new place is written after the shift.
        shifted = held.get("renumbered_from")
        since = [line for moved, line in self.removals if moved > at or (moved == at and not shifted)]
        name, captured = self.by_position.get(queues.place_now(since, position) or "", ("", None))
        # A card captured after the event took a place that had been freed.
        return "" if captured is not None and captured > at else name


def read_cards(conn: sqlite3.Connection) -> Cards:
    by_position: Dict[str, Tuple[str, Optional[datetime]]] = {}
    by_cid: Dict[str, str] = {}
    for key, name, cid, captured in select(conn, "SELECT key, name, cid, captured_at FROM cards WHERE name != ''"):
        by_position[key] = (name, clock.parse(captured))
        if cid:
            by_cid[cid] = name
    by_sku = {
        sku: numbers.strip_name_suffix(name)
        for sku, name in select(conn, "SELECT key, product_name FROM skus WHERE product_name != ''")
    }
    lines = db.events_named(conn, queues.REMOVED) + db.events_named(conn, queues.RENUMBERED)
    removals = [
        (moment, line) for line in queues.removals_in_order(lines)
        if (moment := clock.parse(line.get("at"))) is not None
    ]
    return Cards(by_position, by_cid, by_sku, removals)


def read_table(
    record: records.Record, conn: sqlite3.Connection, window: Window, cards: Cards
) -> Tuple[List[Entry], Optional[datetime]]:
    moment, *shown = record.columns
    table = record.path
    # SQLite matches no number against a text bound, so the bounds take the column's own form. Both are a
    # day wide of the window, and each row is judged as a time.
    wide = (window.start - timedelta(days=1), window.end + timedelta(days=1))
    if record.kind == records.EPOCH_TABLE:
        read, (low, high) = from_epoch, (int(bound.timestamp()) for bound in wide)
    else:
        read, (low, high) = clock.parse, (bound.astimezone(timezone.utc).isoformat() for bound in wide)
    card = ", payload" if table == "events" else ""
    oldest = select(conn, f"SELECT MIN({moment}) FROM {table}")  # noqa: S608
    first = read(oldest[0][0]) if oldest else None
    rows = select(
        conn,
        f"SELECT {moment}, {', '.join(shown)}{card} FROM {table} WHERE {moment} >= ? AND {moment} < ?",  # noqa: S608
        (low, high),
    )
    entries = []
    for row in rows:
        at = read(row[0])
        if at is None or not window.holds(at):
            continue
        if card:
            try:
                held = json.loads(row[-1])
            except ValueError:
                held = {}
            words = [str(value) for value in row[1:-1] if value] + [cards.name(at, str(row[2] or ""), held)]
        else:
            words = [f"{column}={value}" for column, value in zip(shown, row[1:]) if value is not None]
        entries.append(Entry(at, record.name, " ".join(word for word in words if word), "event"))
    return entries, first


def read_stamps(record: records.Record, paths: List[Path], window: Window, unread: Unread) -> List[Entry]:
    entries = []
    for path in paths:
        with unread.reading(record.name, f"{path.parent.name}/{path.name} could not be read"):
            if datetime.fromtimestamp(path.stat().st_mtime, timezone.utc) < window.start:
                continue  # written before the window: it holds no stamp of it
            held = json.loads(path.read_text("utf-8"))
            if not isinstance(held, dict):
                raise ValueError("it holds no JSON object")
            for key, value in held.items():
                if (key == "at" or key.endswith("_at")) and isinstance(value, str):
                    at = clock.parse(value.replace("Z", "+00:00"))
                    if at is not None and window.holds(at):
                        entries.append(Entry(at, record.name, f"{path.parent.name} {key}", "event"))
    return entries


def gather(main: Path, window: Window, lost: str) -> Tuple[List[Entry], List[str], bool]:
    """Every record's entries in the window, what a reader has to know about the records, and whether any
    of them is unknown. `lost` is why git did not name the main checkout."""
    where = roots(main)
    entries: List[Entry] = []
    notes: List[str] = []
    unread = Unread()
    if lost:
        moved = {"tree"} if os.environ.get(files.HOME_ENV, "").strip() else {"tree", "home", "store"}
        unread.add(", ".join(r.name for r in records.RECORDS if r.root in moved and r.kind != records.NEVER),
                   f"git did not name the main checkout, so only {main} was read ({lost})")
    store = where["home"] / files.INVENTORY_DIRNAME / db.DB_NAME
    conn, cards = None, Cards({}, {}, {}, [])  # no store, or cards that could not be read
    with unread.reading(", ".join(r.name for r in records.RECORDS if r.root == "store"),
                        "the store could not be read"):
        store.stat()  # no store is unknown, never empty, and the open must not make one
        conn = db.open_read_only(store)
    try:
        if conn is not None:
            with unread.reading("cards", "so an event may name no card"):
                cards = read_cards(conn)
        for record in records.RECORDS:
            first = None
            if record.kind == records.UNREAD:
                notes.append(f"{record.name}: this command cannot read one, because {record.apart}; "
                             f"use Save Trace and hand the file over.")
            elif record.kind == records.NEVER:
                continue
            elif record.kind in (records.TABLE, records.EPOCH_TABLE):
                if conn is not None:
                    with unread.reading(record.name, "the store could not be read"):
                        found, first = read_table(record, conn, window, cards)
                        entries += found
            else:
                paths = paths_of(record, where, unread)
                if record.kind == records.LINES:
                    found, untimed, first = read_lines(record, paths, window, unread)
                    entries += found + file_entry(record, untimed, where[record.root], window, unread)
                elif record.kind == records.STAMPS:
                    entries += read_stamps(record, paths, window, unread)
                else:
                    entries += file_entry(record, paths, where[record.root], window, unread)
            if first is not None and first > window.start:
                notes.append(f"{record.name} starts {local(first)[:16]}, later than asked.")
    finally:
        if conn is not None:
            conn.close()
    return entries, unread.lines() + notes, bool(unread)


# ------------------------------------------------------------------------------------ the answer


def worst(entries: List[Entry]) -> List[Entry]:
    """At most CAP of them, the worst of each kind in turn, so no kind crowds out another."""
    queues = [
        sorted((e for e in entries if e.kind == kind), key=lambda e: (e.weight, e.at), reverse=True)
        for kind in WORST
    ]
    chosen: List[Entry] = []
    for rank in range(max((len(queue) for queue in queues), default=0)):
        chosen += [queue[rank] for queue in queues if rank < len(queue)]
    return chosen[:CAP]


def asked(words: List[str], span: int) -> Tuple[str, Window, Optional[datetime]]:
    """`(screen, window, the asked moment)` from `[screen] <date | from..to> [HH:MM]`."""
    screen = "" if re.match(r"\d{4}-\d\d-\d\d", words[0]) else words[0]
    rest = words[1:] if screen else words
    if not 1 <= len(rest) <= 2:
        raise ValueError("give a date or a range, then at most a time")
    days, _, until = rest[0].partition("..")
    first, last = date.fromisoformat(days), date.fromisoformat(until or days)
    if last < first:
        raise ValueError("the range ends before it starts")
    if len(rest) == 1:
        start = datetime.combine(first, time(), clock.CENTRAL)
        end = datetime.combine(last + timedelta(days=1), time(), clock.CENTRAL) - timedelta(microseconds=1)
        return screen, Window(start, end), None
    if until:
        raise ValueError("a time goes with one date, not with a range")
    moment = datetime.combine(first, time.fromisoformat(rest[1]), clock.CENTRAL)
    return screen, Window(moment - timedelta(minutes=span), moment + timedelta(minutes=span)), moment


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("words", nargs="+", metavar="[screen] <date | from..to> [HH:MM]")
    parser.add_argument("--span", type=int, default=15, help="minutes either side of HH:MM (15)")
    args = parser.parse_args(argv)
    try:
        screen, window, moment = asked(args.words, args.span)
    except ValueError as exc:
        parser.error(str(exc))

    main_tree, lost = main_checkout()
    records.secrets(main_tree / ".env")  # the live checkout's settings, so its secrets are cut too
    entries, notes, unknown = gather(main_tree, window, lost)
    if screen:
        entries = [e for e in entries if e.screen in ("", screen)]
    left_out = 0
    if moment is None:
        held = len(entries)
        entries = [e for e in entries if e.kind in WORST]
        left_out = held - len(entries)
        shown, which = worst(entries), "the worst of each kind"
    else:
        shown = sorted(entries, key=lambda e: abs(e.at - moment))[:CAP]
        which = "the nearest to the time asked"

    for entry in sorted(shown, key=lambda e: e.at):
        print(records.clean(f"{local(entry.at)} {entry.record} {entry.text}"))
    others = f"{left_out} other record{'' if left_out == 1 else 's'}"
    see = "give one date and a time (HH:MM) to see them"
    if left_out and not shown:
        print(f"no errors or slow lines in {'what was read' if unknown else 'that time'}, and {others}: {see}")
    elif left_out:
        print(f"left out {others}: {see}")
    elif not shown:
        print("no line found in what was read, so this is not the whole answer" if unknown
              else "nothing in the records for that time")
    if len(entries) > len(shown):
        print(f"cut {len(entries) - len(shown)} lines: the {len(shown)} shown are {which}")
    for note in notes:
        print(records.clean(note))
    return 0


if __name__ == "__main__":
    sys.exit(main())
