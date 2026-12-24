"""A keyed table of records that behaves as a dict and loads only what is asked for (D88).

`Inventory.cards`, `Cache.entries`, `Queue.entries` and the ledger's two maps were plain
dicts, parsed whole out of a JSON file on every read. That was the cost D88 measured: every
capture re-read and re-serialised every card in the store, and at ~48,000 cards the write
cycle crossed the feeder's own cadence. This class is what lets those fields stay dicts to
every caller — `.get`, `[]`, `in`, `del`, `.items()`, `.pop` — while a session bound to the
database touches only the rows it names.

TWO BACKINGS, ONE CONTRACT.

  memory   `Rows(spec, objects=...)`. A dict with a query vocabulary. What `Inventory()`
           and `Inventory.parse` build, what T7 drives directly, what the legacy JSON
           import produces. Always complete.
  bound    `Rows(spec, source=...)`. Rows arrive from a `Source` one at a time — a point
           lookup, a `where` over an indexed column, a `select` of columns with no object
           built at all — and are cached here so a caller that got an object back and
           mutated it is writing to the same object the flush will read. Iterating the
           whole mapping loads the whole table, which is what iterating a whole table
           should cost, and nothing less than that does.

WHAT A FLUSH WRITES IS A DIFF, NOT THE TABLE. `changes()` re-dumps every LOADED object and
compares it to the shape it had when it was read, so a session that read one card and
changed nothing writes nothing, and a session that read one card and changed it writes one
row. The baseline is `dump(parse(payload))` rather than the stored text, so a record
carrying a field its dataclass no longer declares is not rewritten on every session for
the crime of being old — `Inventory.parse`'s annotation filter drops such a field on
reload and the baseline agrees with what was reloaded.

NO SQL HERE, NO I/O, NO IMPORT FROM THE REST OF THE PACKAGE. `store/master.py` keeps its
isolation from disk — its own comment beside `BadPosition` explains why it will not import
`store/files.py` — and this module is the one thing it is allowed to import, because it is
a container. The database side is `store/db.py`, which implements `Source` over sqlite3
and is the only module that knows a table's name.

THE `Source` CONTRACT, duck-typed rather than declared, stated here once:

    get(key) -> Optional[str]               the stored payload text, or None
    has(key) -> bool
    count() -> int
    all() -> Iterable[(key, text)]          every row, ordered by key
    where(equals) -> Iterable[(key, text)]  rows whose indexed columns equal `equals`
    select(columns, equals) -> Iterable[(key, tuple)]
                                            column values only, same filter, no text
    distinct(column) -> Iterable[value]
    top(column, limit, columns) -> Iterable[(key, tuple)]
                                            the `limit` rows with the highest `column`,
                                            descending, NULLs excluded — column values only
    pluck(column, keys) -> Iterable[(key, value)]
                                            one column of just the named rows, no text
    payloads(keys) -> Iterable[(key, text)] the named rows that exist, whole

`equals` maps an INDEXED COLUMN NAME to a value, and `None` means the column is NULL —
which is how `Inventory.next_index` finds a record whose box will not coerce without
scanning the store for it (see `TableSpec.columns`).
"""

from __future__ import annotations

import json
from collections.abc import MutableMapping
from itertools import islice
from typing import Any, Callable, Dict, Iterable, Iterator, List, Optional, Sequence, Tuple


def payload_text(payload: dict) -> str:
    """The one serialisation the store writes and compares. Compact, key-sorted."""
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))


class TableSpec:
    """How one kind of record becomes a row, and back.

    `parse(key, payload)` builds the object, or returns None to skip a row that will not
    construct — `Cache.parse` and `Queue.parse` both skip such a record rather than raising,
    and that rule is theirs to keep. `dump(obj)` is the JSON-able dict that is stored whole
    as the row's payload. `columns(obj)` is the handful of INDEXED columns beside it: what
    `where` and `select` can filter on without building an object, and what a person queries
    with the `sqlite3` CLI. Every column value is derived from the object at write time, so
    the column and the payload cannot disagree.
    """

    def __init__(
        self,
        name: str,
        *,
        parse: Callable[[str, dict], Any],
        dump: Callable[[Any], dict],
        columns: Callable[[Any], Dict[str, Any]],
        column_names: Sequence[str],
    ):
        self.name = name
        self.parse = parse
        self.dump = dump
        self.columns = columns
        self.column_names = tuple(column_names)


class Rows(MutableMapping):
    """A mapping of key -> record, memory-backed or bound to a `Source`."""

    def __init__(
        self,
        spec: TableSpec,
        *,
        source: Any = None,
        objects: Optional[Dict[str, Any]] = None,
        track: bool = True,
    ):
        self.spec = spec
        self.source = source
        # Keys are strings on disk and strings in every caller. Coerced here so a lookup by
        # the int a caller happens to hold finds the row the str wrote.
        self._loaded: Dict[str, Any] = {}
        self._baseline: Dict[str, dict] = {}
        self._deleted: set = set()
        # Keys that came from the source, tracked or not: `_baseline` is empty on a read
        # snapshot, so `__len__` cannot tell a loaded stored row from a new one by it.
        self._stored: set = set()
        # Keys the source said it does not hold. A read snapshot is one transaction and a
        # write session holds the lock, so nothing but this mapping can add a row meanwhile;
        # `__setitem__` is the one way in here and it clears the key.
        self._absent: set = set()
        self._complete = source is None
        # Keys this SESSION has written via `__setitem__` — a brand-new record, or one
        # mutated after `_remember` loaded it from the source. Bounded by what this request
        # touched, never by the size of a prior full load: this is the set `where()`/
        # `select()` must re-check by hand after `_complete`, because the source's own index
        # cannot see an uncommitted change (D192, item 2's `__len__` fix).
        self._touched: set = set()
        # Keys the LAST `where()` found in the source and `parse` refused. A caller for whom a
        # missing row is a defect (a live claim) reads this and refuses; one that may skip reads nothing.
        self.dropped: List[str] = []
        self._track = track
        # THE SOURCE'S ANSWERS TO `select`, KEPT FOR THE SESSION. A session reads one database
        # transaction and writes only at its end (`flush_rows`), so the source cannot change
        # under it; what changes is the loaded objects, which `select` lays over the answer
        # live. A capture asks the same whole-box column read a dozen times, and each ask was a
        # fresh pass over the box.
        self._select_cache: Dict[Any, Any] = {}
        for key, obj in (objects or {}).items():
            self._loaded[str(key)] = obj

    # ------------------------------------------------------------------- the mapping

    def _remember(self, key: str, text: str) -> Optional[Any]:
        """Parse one row into the cache. None for a row `parse` refuses."""
        try:
            payload = json.loads(text)
        except ValueError:
            return None
        obj = self.spec.parse(key, payload)
        if obj is None:
            return None
        self._loaded[key] = obj
        self._stored.add(key)
        if self._track:
            self._baseline[key] = self.spec.dump(obj)
        return obj

    def __getitem__(self, key) -> Any:
        key = str(key)
        if key in self._loaded:
            return self._loaded[key]
        if self._complete or key in self._deleted or key in self._absent:
            raise KeyError(key)
        text = self.source.get(key)
        if text is None:
            self._absent.add(key)
            raise KeyError(key)
        obj = self._remember(key, text)
        if obj is None:
            raise KeyError(key)
        return obj

    def __contains__(self, key) -> bool:
        key = str(key)
        if key in self._loaded:
            return True
        if self._complete or key in self._deleted or key in self._absent:
            return False
        if self.source.has(key):
            return True
        self._absent.add(key)
        return False

    def __setitem__(self, key, obj) -> None:
        key = str(key)
        self._loaded[key] = obj
        self._deleted.discard(key)
        self._absent.discard(key)
        self._touched.add(key)

    def __delitem__(self, key) -> None:
        key = str(key)
        if key in self._loaded:
            del self._loaded[key]
            # A row the source holds is a delete to write; a row born and dropped inside
            # this session was never there.
            if self._complete or key in self._baseline or (
                self.source is not None and self.source.has(key)
            ):
                self._deleted.add(key)
            return
        if self._complete or key in self._deleted or not self.source.has(key):
            raise KeyError(key)
        self._deleted.add(key)

    def __iter__(self) -> Iterator[str]:
        self._load_all()
        return iter(list(self._loaded))

    def __len__(self) -> int:
        if self._complete:
            return len(self._loaded)
        fresh = sum(1 for key in self._loaded if key not in self._stored)
        return int(self.source.count()) - len(self._deleted) + fresh

    # ------------------------------------------------------------------ the queries

    def _load_all(self) -> None:
        if self._complete:
            return
        ordered: Dict[str, Any] = {}
        for key, text in self.source.all():
            key = str(key)
            if key in self._deleted:
                continue
            if key in self._loaded:
                ordered[key] = self._loaded[key]
                continue
            obj = self._remember(key, text)
            if obj is not None:
                ordered[key] = obj
        # Rows born in this session and not yet written sit after the stored ones, which
        # is exactly where a dict would have put them.
        for key, obj in self._loaded.items():
            if key not in ordered:
                ordered[key] = obj
        self._loaded = ordered
        self._complete = True

    def _matches(self, obj: Any, equals: Dict[str, Any]) -> bool:
        if not equals:
            return True
        columns = self.spec.columns(obj)
        return all(columns.get(name) == value for name, value in equals.items())

    def _picked(self, obj: Any, equals: Dict[str, Any], columns: Sequence[str]):
        """The `columns` values of `obj` when it matches `equals`, else None. One
        `spec.columns` call per row, where `_matches` then a second read took two.
        A name that is no column is a payload field (`store/db.py` `PAYLOAD_FIELDS`), read off `obj`."""
        derived = self.spec.columns(obj)
        if not all(derived.get(name) == value for name, value in equals.items()):
            return None
        return tuple(derived[name] if name in derived else getattr(obj, name, None) for name in columns)

    def where(self, **equals) -> List[Any]:
        """Every record whose indexed columns equal `equals`, in key order.

        A SCOPED CALL COSTS WHAT THE INDEX COSTS, WHATEVER RAN EARLIER IN THIS SESSION
        (D192) — bound-and-complete (a prior `.values()`/`.items()`/`to_payload()`
        loaded everything) now ALSO queries the source instead of scanning `self._loaded`,
        which is what degraded to an O(table) Python scan after any full load. Bound-and-
        incomplete is unchanged in substance (still one indexed query plus a pass over what
        it returned). Memory-backed (`self.source is None`) is unaffected: there is no index
        to defer to, so the old whole-`_loaded` scan is exactly right there and is kept.

        THIS DOES NOT TRUST `_touched` (a set of keys written via `__setitem__`) TO STAND IN
        FOR "MUTATED SINCE LOADED" — an earlier draft of this method did, and it was wrong.
        `Rows`'s own docstring states the actual convention: a caller that reads an object
        back and mutates its ATTRIBUTES directly — never reassigning through `__setitem__` —
        is a supported, and pervasively used, way to write (`store/master.py:set_state`,
        `record_identification`, `store/submissions.py:release`/`attach_run`, and others all
        do this). `_touched` alone would silently keep answering a stale verdict for such a
        row for the rest of the session — found for real in `submission-selftest`'s resume
        case, where `release()`'s in-place `claim.state = STATE_RELEASED` was invisible to a
        same-session `where(state=LIVE)` moments later. So every key the source returns AS A
        CANDIDATE is re-validated against the LIVE object when one is already loaded, which
        is what actually fixes that case, cheaply — bounded by what the source query itself
        returns, not by the table.

        IN A WRITE SESSION (`track`) EVERY LOADED KEY IS EVALUATED AGAINST ITS LIVE OBJECT, so a
        row mutated in place into a new match is found too, whoever mutated it and with no
        `__setitem__`. A read snapshot changes nothing, so it trusts the source's index and
        pays no per-row scan after a full load.
        """
        if self.source is None:
            found = {
                key: obj for key, obj in self._loaded.items() if self._matches(obj, equals)
            }
            return [found[key] for key in sorted(found)]
        keys: set = set()
        self.dropped = []
        for key, text in self.source.where(equals):
            key = str(key)
            if key in self._deleted:
                continue
            if key in self._loaded:
                if self._matches(self._loaded[key], equals):
                    keys.add(key)
                continue
            # A row `parse` refuses is skipped, as `_load_all` skips it: adding its key
            # anyway made the return below a KeyError (found on `price_history`'s bogus range).
            if self._remember(key, text) is not None:
                keys.add(key)
            else:
                self.dropped.append(key)
        # A WRITE SESSION EVALUATES EVERY LOADED KEY LIVE, not only `_touched` ones: a caller
        # may flip an attribute in place, and the source's index cannot see that. A read
        # snapshot cannot be mutated, so it keeps to `_touched` (empty) and trusts SQL.
        for key in list(self._loaded if self._track else self._touched):
            if key in self._deleted or key in keys:
                continue
            if self._matches(self._loaded[key], equals):
                keys.add(key)
        return [self._loaded[key] for key in sorted(keys)]

    def select(self, columns: Sequence[str], **equals) -> List[Tuple[str, Tuple[Any, ...]]]:
        """`(key, column values)` for matching rows, WITHOUT building objects for them.

        Same split as `where()` above, for the same reason (D192) and the same
        care: a loaded row the source offers as a candidate is re-validated against the LIVE
        object rather than trusted from the source's own (possibly stale) row, because this
        codebase's mutators routinely change an object's attributes in place without
        reassigning through `__setitem__`. See `where()`'s docstring for the one case this
        still cannot catch and why it does not matter to any call site today.
        """
        columns = tuple(columns)
        if self.source is None:
            out: Dict[str, Tuple[Any, ...]] = {}
            for key, obj in self._loaded.items():
                picked = self._picked(obj, equals, columns)
                if picked is not None:
                    out[key] = picked
            return [(key, out[key]) for key in sorted(out)]
        out = {}
        for key, values in self._source_select(columns, equals):
            key = str(key)
            if key in self._deleted:
                continue
            if key in self._loaded:
                picked = self._picked(self._loaded[key], equals, columns)
                if picked is not None:
                    out[key] = picked
                continue
            out[key] = tuple(values)
        for key in list(self._loaded if self._track else self._touched):
            if key in self._deleted or key in out:
                continue
            picked = self._picked(self._loaded[key], equals, columns)
            if picked is not None:
                out[key] = picked
            else:
                out.pop(key, None)
        return [(key, out[key]) for key in sorted(out)]

    def _source_select(self, columns: Tuple[str, ...], equals: Dict[str, Any]) -> List[Tuple[Any, Tuple[Any, ...]]]:
        """The source's `select`, read once per `equals` for the session and cut to `columns`.

        Whole-box reads that differ only in which columns they take (a capture makes five
        shapes of them) share one pass over the box's rows: the pass costs the rows, not the
        columns. A source with no column list answers each shape on its own.
        """
        every = getattr(self.source, "columns", None)
        # A whole-table pass also reads the payload fields, so every whole-table shape still shares one.
        if every and not equals:
            every = tuple(every) + tuple(getattr(self.source, "payload_fields", ()))
        if not every or not set(columns) <= set(every):
            return list(self.source.select(columns, equals))
        ask = tuple(sorted(equals.items(), key=lambda pair: pair[0]))
        held = self._select_cache.get(ask)
        if held is None:
            held = self._select_cache[ask] = list(self.source.select(tuple(every), equals))
        at = [every.index(name) for name in columns]
        return [(key, tuple(values[i] for i in at)) for key, values in held]

    def select_in(self, columns: Sequence[str], column: str, values: Iterable) -> List[Tuple[str, Tuple[Any, ...]]]:
        """`(key, column values)` for the rows whose `column` (or `key`) is one of `values`, with no object built.

        Cost follows `len(values)`, never the table, and the statement count is flat in it: the
        source answers them in one `IN` query per chunk. A loaded row is read live, as `select` does.
        """
        columns, wanted = tuple(columns), set(values)
        out: Dict[str, Tuple[Any, ...]] = {}
        if self.source is not None and wanted:
            for key, row in self.source.select_in(columns, column, list(wanted)):
                if str(key) not in self._deleted:
                    out[str(key)] = tuple(row)
        for key, obj in self._loaded.items():
            if key in self._deleted:
                continue
            derived = self.spec.columns(obj)
            if (key if column == "key" else derived.get(column)) in wanted:
                out[key] = tuple(derived.get(name) for name in columns)
            else:
                out.pop(key, None)
        return [(key, out[key]) for key in sorted(out)]

    def pluck(self, column: str, keys: Iterable) -> Dict[str, Any]:
        """`{key: column value}` for those of `keys` that exist, with no object built.

        Cost follows `len(keys)`, never the table: the source answers every key this mapping
        has not loaded in one indexed query. A loaded row is read live, so an attribute
        changed in place this session is seen, as `select` does.
        """
        out: Dict[str, Any] = {}
        pending: List[str] = []
        for key in dict.fromkeys(str(k) for k in keys):
            if key in self._deleted:
                continue
            if key in self._loaded:
                out[key] = self.spec.columns(self._loaded[key]).get(column)
            elif not (self._complete or key in self._absent):
                pending.append(key)
        if pending:
            out.update((str(key), value) for key, value in self.source.pluck(column, pending))
        return out

    def load(self, keys: Iterable) -> None:
        """Read every one of `keys` not yet known into this mapping, in one indexed query per
        chunk of the source's bound-variable limit (`SqliteSource.payloads`), so a caller about to `.get` each key pays for them once and not per key. A key
        the source does not hold is remembered as absent, as a `.get` miss would be."""
        if self._complete:
            return
        pending = [
            key for key in dict.fromkeys(str(k) for k in keys)
            if key not in self._loaded and key not in self._deleted and key not in self._absent
        ]
        if not pending:
            return
        found = set()
        for key, text in self.source.payloads(pending):
            found.add(str(key))
            self._remember(str(key), text)
        self._absent.update(key for key in pending if key not in found)

    def high_water(self, column: str, unreadable: Sequence[str], **equals) -> Optional[int]:
        """`MAX(column)` over matching rows (0 when none), straight off the source's index,
        or None when this mapping cannot answer that way and the caller must walk.

        None means: memory-backed; a WRITE session (`track`) that has loaded an object, which
        may be mutated in place beyond the source's sight; anything written or deleted this session; or a
        row anywhere with a NULL in `unreadable`, which the walk exists to refuse by name.
        A lock-free read snapshot changes nothing, so the source's answer is the answer.
        """
        # A write session may answer from the source while it has loaded nothing: an object it
        # has not loaded cannot have been mutated, and nothing is written until the commit.
        if self.source is None or self._touched or self._deleted:
            return None
        if self._track and self._loaded:
            return None
        top, bad = self.source.high_water(column, equals, tuple(unreadable))
        return None if bad else top

    def count_by(self, column: str) -> Dict[Any, int]:
        """`{value: rows}` for one indexed column. One GROUP BY in a read snapshot, which
        changes nothing; anywhere else (memory, a write session, anything written or
        deleted) it is `select`'s walk, so it always agrees with `select`."""
        if self.source is None or self._track or self._touched or self._deleted:
            counts: Dict[Any, int] = {}
            for _key, (value,) in self.select((column,)):
                counts[value] = counts.get(value, 0) + 1
            return counts
        return self.source.count_by(column)

    def distinct(self, column: str) -> set:
        """Every value one indexed column takes, across stored and loaded rows."""
        values: set = set()
        if not self._complete:
            for value in self.source.distinct(column):
                values.add(value)
        for obj in self._loaded.values():
            values.add(self.spec.columns(obj).get(column))
        return values

    def top(
        self, column: str, limit: int, columns: Sequence[str]
    ) -> List[Tuple[str, Tuple[Any, ...]]]:
        """`(key, column values)` for the `limit` rows with the highest `column`, descending
        (D192/item 2). Bound, this is the source's own indexed `ORDER BY ... DESC LIMIT`, no
        object built. Memory-backed, it is the first `limit` of `descending`."""
        columns = tuple(columns)
        if self.source is not None:
            return [
                (str(key), tuple(values))
                for key, values in self.source.top(column, limit, columns)
            ]
        return list(islice(self.descending(column, columns), limit))

    def descending(
        self, column: str, columns: Sequence[str]
    ) -> Iterator[Tuple[str, Tuple[Any, ...]]]:
        """`(key, column values)` of every row that has a `column`, highest first, one at a
        time, so a caller that stops early reads no further. No object built. Memory-backed
        (`self.source is None`, T7's fixtures, which never carry enough rows to make a Python
        sort a cost) sorts what is loaded instead."""
        columns = tuple(columns)
        if self.source is not None:
            for key, values in self.source.descending(column, columns):
                yield str(key), tuple(values)
            return
        ranked = []
        for key, obj in self._loaded.items():
            derived = self.spec.columns(obj)
            value = derived.get(column)
            if value is None:
                continue
            ranked.append((value, key, tuple(derived.get(name) for name in columns)))
        ranked.sort(key=lambda row: row[0], reverse=True)
        for _value, key, values in ranked:
            yield key, values

    # ------------------------------------------------------------------- the flush

    @property
    def loaded_count(self) -> int:
        """How many objects this session built. What T7 holds a capture session to."""
        return len(self._loaded)

    @property
    def complete(self) -> bool:
        return self._complete

    def changes(self) -> Tuple[List[str], List[Tuple[str, Dict[str, Any], dict]]]:
        """`(deleted keys, [(key, columns, payload)])` — what a flush has to write."""
        upserts = []
        for key, obj in self._loaded.items():
            current = self.spec.dump(obj)
            if key in self._baseline and self._baseline[key] == current:
                continue
            upserts.append((key, self.spec.columns(obj), current))
        return sorted(self._deleted), upserts

    def flushed(self, upserts: Iterable[Tuple[str, Dict[str, Any], dict]]) -> None:
        for key, _, payload in upserts:
            self._baseline[key] = payload
        self._deleted = set()
        self._touched = set()
        self._absent = set()
        # The source has changed under the cache: the next `select` reads it again.
        self._select_cache = {}

    def to_dict(self) -> Dict[str, Any]:
        """Every record, key-ordered, as a plain dict. Loads the whole table."""
        self._load_all()
        return dict(self._loaded)


def int_or_none(value) -> Optional[int]:
    """The coercion the indexed `box`/`idx` columns use: an int, or NULL for a value that
    will not coerce — which is what lets `where(box=None)` find the record `next_index`
    must refuse on, without reading every row to look for it."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return None
