"""Run directories and `manifest.json`.

A run is an IMMUTABLE INPUT, not state. Everything that costs money or carries a decision —
the identification cache, the inventory, the standing queues — lives in the master store, so
deleting `runs/2026-08-03-box3-01/` costs nothing but the paperwork. That property is worth
defending: it is what makes it safe to re-run anything.

The manifest records what a run was, in enough detail to explain a result months later:
which capture directory, which export (path, mtime, sha256), which prompt, which flags,
which batch ids, what it cost. The batch ids are written BEFORE the first poll — see
`identify.batch.run_batch`'s `on_submit` — because an id you persist after the poll is an id
you do not have when the poll is the thing that died.
"""

from __future__ import annotations

import contextlib
import copy
import hashlib
import os
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Sequence, Tuple

from identify import batch
from identify.pidalive import pid_alive
from pipeline import games
from store import clock, files, photos, records

MANIFEST = records.MANIFEST
# What a run printed, as the Runs screen shows it. The app's child prints into it; a resume appends.
CONSOLE = records.CONSOLE
# The per-run flock a manifest write holds. Apart from any press's own lock (`match.lock`): this one guards one read-modify-write.
MANIFEST_LOCK = "manifest.lock"
IDENTIFICATIONS = "identifications.json"
# The marker a detached `identify` child leaves in its run directory; the child removes it when it ends.
PID_FILE = "running.pid"
DECISIONS = "decisions.json"
# A LEGACY ANSWER FILE, RETIRED (D86, amended 2026-09-02). `banchi prices adopt --write`
# folds a run's `decisions.json` into `inventory/prices.json` and then renames it to this, so
# the run keeps the bytes it was priced with and `join`/`emit` stop refusing on it. The
# suffix is what drops it out of `server/pipeline_routes.py:_DOWNLOADABLE`, whose pattern
# ends in `\.(csv|txt|json|log)$` — so it leaves the run panel's file list with no route
# change, which is the whole reason it is a suffix and not a directory.
DECISIONS_ADOPTED = DECISIONS + ".adopted"
REPORT = "report.txt"
# The per-SKU pricing table `join` writes beside the report (D86). Data rather than prose,
# because a screen reads it: `report.txt` is written for a person and cannot be parsed back
# without inventing a format nothing owns. `_DOWNLOADABLE` already matches `.json`, so it
# also appears in the run panel's file list with no route change.
PRICING = "pricing.json"
RECONCILE = "reconcile.txt"
# Printed once a compare that found mismatches is recorded. The pipeline route reads it to tell that run from
# one that did not happen, since both exit non-zero.
NOT_CLEAN = "NOT a clean round trip. Both directions are above; neither is ignorable —"
IMPORT_LISTED = "import-listed.csv"
IMPORT_SUBTHRESHOLD = "import-subthreshold.csv"
# ONE FILE OVER A WHOLE SEND (D86). The owner's ask, in their words: *"i frankly want one
# export csv from the emit no per run nonsense and/or multi csvs"*. Written into the NEWEST run
# of the send rather than into a directory of its own, because `GET /pipeline/runs/<n>/file`
# already serves a run's artefacts and a new home would need a new route to be reachable at
# all — which `CLAUDE.md`'s route-is-not-a-feature rule would then make a second job.
#
# `--split-games` PUTS THE PER-GAME NAMES BACK, and that flag exists because one question here
# was open: whether TCGplayer accepts a file spanning two `Product Line`s. A send's upload of one
# `import.csv` holding Pokemon and Riftbound price-only rows was accepted whole (765 of 765,
# measured on the owner's store). Rows that add copies across two lines are still unmeasured,
# and `fixtures/staged-import-accepted.csv` proves one line only. This is the one-flag way back.
IMPORT_MERGED = "import.csv"


def import_merged_name(game: Optional[str] = None) -> str:
    """The merged import file, for a whole send. Suffixed only when games are kept apart."""
    return IMPORT_MERGED if game is None else f"import-{game}.csv"


def import_listed_name(game: str) -> str:
    """The listed import file for one game. One import file per game, never mixed.

    A file spanning two `Product Line`s is proven only for price-only rows (see
    `IMPORT_MERGED`), and `fixtures/staged-import-accepted.csv` proves one line only — so
    each game gets its own file, which is correct under either answer. The default
    game keeps the un-suffixed name every earlier run wrote: its files stay byte-identical
    and stay found by anything that already knows the name.
    """
    return IMPORT_LISTED if game == games.DEFAULT_GAME else f"import-listed-{game}.csv"


def import_subthreshold_name(game: str) -> str:
    """The sub-threshold import file for one game. Same rule as `import_listed_name`."""
    return (
        IMPORT_SUBTHRESHOLD
        if game == games.DEFAULT_GAME
        else f"import-subthreshold-{game}.csv"
    )


def retire_decisions(directory: Path) -> Path:
    """Move a run's legacy `decisions.json` aside as `decisions.json.adopted`. Never overwrites.

    `os.replace`, so the bytes are the file's own and nothing is re-serialised. A run that has
    already been retired once — adopted, hand-restored, adopted again — gets `.adopted-2`,
    `-3` and so on rather than losing the earlier copy: the file is the record of what the run
    was priced with, and a migration that overwrote a record would be the data move nobody
    watched that `cli/cmd_prices.py` exists to avoid.
    """
    directory = Path(directory)
    source = directory / DECISIONS
    target = directory / DECISIONS_ADOPTED
    suffix = 1
    while target.exists():
        suffix += 1
        target = directory / f"{DECISIONS_ADOPTED}-{suffix}"
    os.replace(source, target)
    return target


class RunError(RuntimeError):
    """The run directory is missing or is not one."""


# What a screen says of a read that started and holds no answers. Its cards may be billed. No "yet":
# for a send with no reply, or answers no longer kept, waiting brings nothing.
ANSWERS_NOT_IN = "Its answers are not in. Its Identify step shows how far the read got."


class AnswersNotIn(RunError):
    """A read that started and holds no answers on disk, and that did not end having sent nothing."""


class NothingSent(RunError):
    """A run that ended having sent nothing, asked for answers or for cards it does not hold."""


def _stamp() -> str:
    return clock.central_day(clock.now()).isoformat()


def _slug(text: str) -> str:
    kept = [c.lower() if c.isalnum() else "-" for c in str(text).strip()]
    slug = "".join(kept).strip("-")
    while "--" in slug:
        slug = slug.replace("--", "-")
    return slug or "run"


def sha256_of(path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


# Each candidate export's digest, computed once per version of the file: the pricing reads ask on every call.
_DIGESTS = files.FileMemo()


def recorded_digest_file(run: "Run", missing: Path) -> Optional[Path]:
    """The file this run recorded, found by its DIGEST in the run's own folder or under `inventory/.exports/`.

    NEVER A GUESS AND NEVER A SUBSTITUTE (D166). It answers only with a file
    whose FULL sha256 equals the one the manifest recorded for this exact path, so it cannot
    quietly join a run against a newer reading — which is the whole hazard of exports moving
    into a directory several runs share. A run that finds nothing carrying its digest refuses
    exactly as before; this recovers the file, it does not choose one.

    WHAT IT IS FOR: the manifest's `path` is the only link from a run to its export now that
    the file is not inside the run, and a path is the half of that record which can go stale.
    The digest is the half that cannot.
    """
    recorded = run.manifest.get("exports")
    if not isinstance(recorded, dict):
        return None
    wanted = next(
        (
            str(source.get("sha256") or "")
            for source in recorded.values()
            if isinstance(source, dict) and Path(str(source.get("path") or "")) == missing
        ),
        "",
    )
    if len(wanted) != 64:
        return None
    root = files.inventory_dir() / files.EXPORTS_DIRNAME
    kept = sorted(root.glob(f"*/*-{wanted[:8]}.csv")) if root.is_dir() else []
    for candidate in [run.path(missing.name), *kept]:
        if candidate.is_file() and _DIGESTS.get(candidate, sha256_of) == wanted:
            return candidate
    return None


# A run whose export has no recoverable age. Any moment `clock.central_day` takes and `min()` orders.
UNDATED = datetime.fromtimestamp(0, timezone.utc)


def export_moment(run: "Run", game: str, path: Path) -> datetime:
    """When one recorded export was read. A live file is dated by its own mtime (D166). A file that
    moved is dated by the `mtime` the manifest recorded, then by the file its digest recovers,
    else it is `UNDATED`, which counts as stale: a price of unknown age is never read as fresh."""
    if path.is_file():
        return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)
    source = (run.manifest.get("exports") or {}).get(game)
    try:
        return datetime.fromisoformat(source["mtime"]).astimezone(timezone.utc)
    except (TypeError, KeyError, ValueError):
        pass
    found = recorded_digest_file(run, path)
    return datetime.fromtimestamp(found.stat().st_mtime, timezone.utc) if found else UNDATED


def export_moments(opened: List["Run"], overrides=None) -> Dict[str, datetime]:
    """`{run name: the moment its prices were read}`: the oldest export's moment (`export_moment`).

    THE PRICES A SEND USES ARE THE EXPORT'S: `overrides` when `emit` was handed files, otherwise the
    files the run's join recorded. A named override that is missing is left out: `emit` names it
    itself. A run that recorded no export is left out too, because `emit` refuses it.
    """
    out: Dict[str, datetime] = {}
    for run in opened:
        if overrides:
            stamps = [datetime.fromtimestamp(Path(p).stat().st_mtime, timezone.utc) for p in overrides if Path(p).is_file()]
        else:
            stamps = [export_moment(run, game, path) for game, path in run.exports_by_game.items()]
        if stamps:
            out[run.name] = min(stamps)
    return out


def stale_runs(opened: List["Run"], overrides=None, now: Optional[datetime] = None) -> Dict[str, datetime]:
    """The runs of `export_moments` whose moment is on an earlier US Central day than today."""
    return {name: moment for name, moment in export_moments(opened, overrides).items() if clock.before_today(moment, now)}


def describe_source(path) -> Dict[str, Any]:
    """Path, mtime, age and sha256 of an input file. WARN ONLY — never a refusal.

    A stale export is a judgment call the operator can make for themselves, and a hard stop
    on a snapshot's age blocks a legitimate run for a reason that is already on the screen.

    `mtime` IS TO THE MILLISECOND, for `store/master.py:now`'s reason one register over: it
    is the time an export's `Total Quantity` was read, and `Listing.live_reading` weighs it
    against `live_as_of`, which `now()` stamps to the millisecond. Truncated to the second it
    read as OLDER than a store stamp taken earlier in the same second, so a file written
    right after a sale lost to the sale — a coin flip inside every second, and in a fixture
    a certainty. `datetime.fromisoformat` reads both forms, so every manifest on disk still
    parses.
    """
    path = Path(path)
    stat = path.stat()
    modified = datetime.fromtimestamp(stat.st_mtime, timezone.utc)
    return {
        "path": str(path),
        "mtime": modified.isoformat(timespec="milliseconds"),
        "age_days": (datetime.now(timezone.utc) - modified).days,
        "sha256": sha256_of(path),
        "bytes": stat.st_size,
    }


OPEN_COUNTS = ("cards_read", "cards_out", "cards_unsent")  # the counts of a run whose read is not finished
# Of an open run, the cards whose read came back with no usable answer. None of `OPEN_COUNTS` holds them.
FAILED_COUNT = "cards_failed"

# How long the service keeps a batch's answers, in days.
ANSWERS_KEPT_DAYS = 29


def answers_expired(manifest: Dict[str, Any]) -> bool:
    """Counted from the latest batch. A run that recorded no batch time counts from when it was made, and
    that day dates its first send alone: the time of a later send with no batch time is unknown."""
    made = None if int(manifest.get("batches_before") or 0) else manifest.get("created_at")
    sent = clock.parse(manifest.get("sent_at") or made)
    if sent is None:
        return False  # no time on record: unknown is not expired
    return datetime.now(timezone.utc) - sent > timedelta(days=ANSWERS_KEPT_DAYS)

RESCUED_FROM = "rescued_from"  # a rescue run's source (`cli/cmd_rescue.py`)

# What a run's record holds of its OWN sends. A rescue sends nothing, so it takes none of these from its source.
SEND_FIELDS = (
    "sending", "in_flight", "unconfirmed", "may_be_billed", "not_sent", "submitted", "sent_cards", "sent_games",
    "retried", "batches_before", "batched", "resent", "left_waiting", "second_read_due", "written", "banked",
    "read_open", "paid_read_out", "failed_reason", "failed_sentence", "collect_started", "sent_at", "pressed",
    "answered_cards",
)


def without_source_sends(manifest):
    """`manifest` less the send fields a rescue copied from its source, as an older rescue did. A run
    that has sent for itself holds `in_flight` or a batch id, and so does every rescue written since:
    each keeps what it holds."""
    if not manifest or not manifest.get(RESCUED_FROM) or "in_flight" in manifest or manifest.get("batch_ids"):
        return manifest
    return {key: value for key, value in manifest.items() if key not in SEND_FIELDS}


def read_manifest(path: Path):
    """A run's `manifest.json` as every reader takes it, or None where there is none."""
    return without_source_sends(files.read_json(path))


def in_flight(manifest: Dict[str, Any]) -> List[str]:
    """The places of a create whose end the record does not hold, so the send may have gone. Empty once
    the run noted how it ended.

    A record with no `in_flight` key noted no create of its own, and its `sending` covers the wait for
    the answers too. A batch id taken for it shows that the create of THAT PART ended and that a resume
    can collect it. With no batch id, or with more places than the parts taken can hold, it names every
    place its send may have held."""
    if not manifest.get("sending"):
        return []
    places = manifest.get("in_flight")
    if places is None:
        places = set(manifest.get("submitted") or []) - set(manifest.get("not_sent") or [])
        taken = len(manifest.get("batch_ids") or []) - int(manifest.get("batches_before") or 0)
        going = len(places) - int(manifest.get("matched") or 0)  # a card the free read answered never went
        if taken > 0 and going <= taken * batch.MAX_REQUESTS_PER_BATCH:
            return []
    return sorted(places)


def read_was_started(manifest: Dict[str, Any]) -> bool:
    """An `identify` run: `started_by` (the app, before the child starts) or `submitted` (the command,
    before any send) marks it. Its batch may be out and billed with no answers on disk yet.
    """
    return "started_by" in manifest or "submitted" in manifest


def maybe_out(manifest: Dict[str, Any]) -> set:
    """The places the run's own record says a send may hold with no batch id: the ones whose send got no
    reply, and the ones of a create whose end it does not hold (`in_flight`)."""
    return set(manifest.get("unconfirmed") or []) | set(in_flight(manifest))


def died_unsent(manifest: Dict[str, Any]) -> bool:
    """For a run with no batch out and no child: whether it ended having sent nothing. Its own process
    recorded why, or the app started it and no send began. A send that may be out is never this."""
    if maybe_out(manifest):
        return False
    if manifest.get("failed_reason"):
        return True
    return manifest.get("started_by") == "app" and not manifest.get("sent_games")


def _child_alive(directory: Path) -> bool:
    """Whether the detached child that the run's marker names is still running."""
    try:
        pid = int((directory / PID_FILE).read_text().strip())
    except (OSError, ValueError):
        return False
    return pid > 0 and pid_alive(pid)


def ended_unsent(directory: Path, manifest: Dict[str, Any]) -> bool:
    """Whether the run is over, holds no answers and sent nothing. False for an answered run, one with a
    batch or a send that may be billed, and a read that is still going."""
    if (directory / IDENTIFICATIONS).exists() or manifest.get("batch_ids") or manifest.get("may_be_billed"):
        return False
    return died_unsent(manifest) and not _child_alive(directory)


def unsent_press(directory: Path, manifest: Dict[str, Any]) -> Optional[List[str]]:
    """The cards of a press that ended with nothing sent (`ended_unsent`). Nobody was billed for them, so
    they may be quoted again. None for every other run, and for one that recorded no cards."""
    if not ended_unsent(directory, manifest):
        return None
    # What the send was about to take; before the command recorded that, what the app's press named.
    keys = manifest.get("submitted") or manifest.get("pressed") or (manifest.get("selection") or {}).get("keys")
    return sorted(keys) if keys else None


def written_before(written: Sequence, record: Optional[Dict[str, Any]]) -> bool:
    """Whether a save of this run wrote an answer for the card a send record names (`sent_cards`).
    `written` is the manifest's list of `(cid, capture_id)`, one for each row saved with an answer."""
    if record is None:
        return False
    rows = {tuple(row) for row in written or []}
    if "cid" in record:
        return (record["cid"], record["capture_id"]) in rows
    return any(cid == record["digest"] for cid, _ in rows)


def _merge(base: Any, new: Any, disk: Any) -> Any:
    """Three-way merge of one manifest value: what this caller changed (`base` -> `new`) laid over
    what another process wrote since (`disk`). A dict merges key by key and a list of scalars by
    member, so a key a peer added survives, and a member leaves only when this caller removed it.
    A scalar this caller changed wins. Anything else (a list of dicts) this caller wrote wins."""
    if isinstance(new, dict) and isinstance(disk, dict):
        base = base if isinstance(base, dict) else {}
        out = dict(disk)
        for key in new:
            if key not in base or new[key] != base[key]:
                out[key] = _merge(base.get(key), new[key], disk.get(key)) if key in disk else new[key]
        for key in base:
            if key not in new:
                out.pop(key, None)
        return out
    if isinstance(new, list) and isinstance(disk, list):
        try:
            base = base if isinstance(base, list) else []
            gone = {x for x in base if x not in new}
            have = set(disk)
            return [x for x in disk if x not in gone] + [x for x in new if x not in base and x not in have]
        except TypeError:  # an unhashable member: this caller's list stands
            return new
    return new


@dataclass
class Run:
    directory: Path
    manifest: Dict[str, Any] = field(default_factory=dict)
    # What the manifest held when this object last read or wrote the disk: `save` writes only the
    # fields that differ from it, so a stale copy cannot overwrite a field a peer changed.
    _base: Dict[str, Any] = field(default_factory=dict, repr=False, compare=False)

    def __post_init__(self) -> None:
        self._base = copy.deepcopy(self.manifest)

    # ------------------------------------------------------------------------- paths

    def path(self, name: str) -> Path:
        return self.directory / name

    @property
    def name(self) -> str:
        return self.directory.name

    @property
    def manifest_path(self) -> Path:
        return self.path(MANIFEST)

    # ----------------------------------------------------------------------- manifest

    @contextlib.contextmanager
    def _locked(self):
        """A manifest write's exclusion: the store's bounded flock (`files.exclusive`) on
        `manifest.lock`, held only for one read-modify-write. A removed run directory is refused,
        never recreated to hold a partial manifest."""
        if not self.directory.is_dir():
            raise RunError(f"{self.directory} is gone. Nothing was written to it.")
        with files.exclusive(self.directory, name=MANIFEST_LOCK):
            yield

    def refresh(self) -> None:
        """Read the manifest again from the disk, dropping this object's unsaved edits."""
        disk = read_manifest(self.manifest_path) or {}
        self.manifest.clear()
        self.manifest.update(disk)
        self._base = copy.deepcopy(disk)

    def save(self, *explicit: str) -> None:
        """Write this object's changes over the manifest as it stands on disk, under the lock.

        THE CAUSE OF A LOST FIELD WAS A WHOLE-DICT WRITE: a press holding an older copy saved it over
        a field the sweep worker had just written (`joined`, a card key). Now the disk is read again,
        only the fields that differ from `_base` (or are named in `explicit`) are laid over it
        (`_merge`), and the result is written atomically. A key leaves only when this caller removed it."""
        with self._locked():
            self._write(explicit)

    def _write(self, explicit) -> None:
        """The read-modify-write itself. The caller holds `_locked`."""
        disk = read_manifest(self.manifest_path) or {}
        out = dict(disk)
        for key, value in self.manifest.items():
            if key in explicit or key not in self._base or value != self._base[key]:
                out[key] = _merge(self._base.get(key), value, disk[key]) if key in disk else value
        for key in self._base:
            if key not in self.manifest:
                out.pop(key, None)
        out["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        files.write_json(self.manifest_path, out)
        self.manifest.clear()
        self.manifest.update(out)
        self._base = copy.deepcopy(out)

    def set_if(self, refuse, **values):
        """Compare-and-set under the manifest lock: `refuse(disk)` reads the manifest on disk and
        answers why not, or nothing. A refusal writes nothing, re-reads the disk and is returned."""
        with self._locked():
            why = refuse(read_manifest(self.manifest_path) or {})
            if why:
                self.refresh()
                return why
            self.manifest.update(values)
            self._write(tuple(values))
        return None

    def set_unless_joined(self, **values) -> bool:
        """Write `values` with `joined=False` only if the disk's run is not `joined`. False, and
        nothing written, when a press joined it first."""
        return not self.set_if(lambda disk: disk.get("joined"), **values, joined=False)

    def set(self, **values) -> None:
        """Update manifest fields and flush immediately.

        Flushed on every set rather than at the end, because the two things most worth
        having after a crash — the batch ids and the capture directory — are exactly the
        things a deferred write loses. The fields named here are written even where they equal
        this object's copy (a deliberate `joined=False`); the rest of the disk is kept.
        """
        self.manifest.update(values)
        self.save(*values)

    # ------------------------------------------------------------------ the emit record

    @property
    def emitted(self) -> dict:
        """What this run has written into import files, tolerantly.

        One reader, because the shape has grown: `2026-08-22-box1-03` predates `pushed_skus`
        and every run before an emit has no key at all. Callers that ask "has this emitted"
        must go through `emitted_skus` rather than testing this dict for truthiness — a
        record naming nothing is not an emit, and `reconcile` refuses on exactly that.
        """
        return dict(self.manifest.get("emitted") or {})

    @property
    def emitted_skus(self) -> List[str]:
        """Every SKU this run has ever sent, across all its emits. Empty means never."""
        record = self.emitted
        return list(record.get("listed") or []) + list(record.get("sub_threshold") or [])

    def record_emit(self, *, listed, sub_threshold, pushed: int) -> None:
        """Merge one emit's output into the record. D54: a re-emit ADDS; it never subtracts.

        `Run.set` writes the fields it names over the disk's manifest (`_merge`), so this
        record's own union is named, and here: a scalar a caller sets replaces, a list unions.

        THE UNION IS NOT TIDINESS; `reconcile` IS WHY. It passes these SKUs to
        `join.reconcile_import`, which reports BOTH directions — so after
        emit → import → re-emit → import, a record holding only the last delta puts every
        SKU from the first import into `rows_without_cards`, and reconcile prints "something
        else wrote it" about rows it wrote itself. The union is what makes the round trip
        mean anything across more than one emit.

        A SKU WITHHELD AFTER BEING EMITTED STAYS IN THE UNION, deliberately: it was sent, its
        copies are at `pushed`, and the staged export will carry it.

        `pushed` accumulates because it is a quantity of copies and quantities sum.
        `pushed_skus` is DERIVED from the lists rather than accumulated beside them, so it
        cannot come to disagree with them — D86 Part One's rule applied to this record.
        """
        record = self.emitted
        merged_listed = list(record.get("listed") or [])
        merged_listed += [s for s in listed if s not in merged_listed]
        merged_sub = list(record.get("sub_threshold") or [])
        merged_sub += [s for s in sub_threshold if s not in merged_sub]
        self.set(
            emitted={
                "listed": merged_listed,
                "sub_threshold": merged_sub,
                "pushed": int(record.get("pushed") or 0) + pushed,
                "pushed_skus": len(set(merged_listed) | set(merged_sub)),
                "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "emits": int(record.get("emits") or 0) + 1,
            }
        )

    def add_batch_id(self, batch_id: str, **also) -> None:
        """Record a batch, and in the same write whatever `also` says of it."""
        ids = list(self.manifest.get("batch_ids") or [])
        if batch_id not in ids:
            ids.append(batch_id)
        # WHEN THE LATEST BATCH WAS TAKEN: its answers are kept from then, however old the run is.
        self.set(batch_ids=ids, sent_at=clock.now_iso(), **also)

    @property
    def batch_ids(self) -> List[str]:
        return list(self.manifest.get("batch_ids") or [])

    @property
    def collected(self) -> bool:
        return bool(self.manifest.get("collected"))

    @property
    def created_at(self) -> Optional[str]:
        """When this run directory was made — the manifest's own stamp: UTC, to the millisecond (older runs: to the second)."""
        return self.manifest.get("created_at")

    @property
    def exports_by_game(self) -> Dict[str, Path]:
        """The exports this run last joined against, keyed by game.

        `exports` is the recorded shape: {game: source-dict}, one file per game. A run
        written before it existed carries the old scalar `export`, and that is READ as the
        default game's file — the backfill happens here, at the read, and is never written
        back: an old manifest is a record of what an old run was, and rewriting it to the
        new shape would forge a claim (`exports` says the game mapping was VERIFIED off the
        files' own `Product Line` cells) that the old join never made.
        """
        recorded = self.manifest.get("exports")
        if isinstance(recorded, dict):
            return {
                game: Path(source["path"])
                for game, source in recorded.items()
                if isinstance(source, dict) and source.get("path")
            }
        legacy = self.manifest.get("export") or {}
        if legacy.get("path"):
            return {games.DEFAULT_GAME: Path(legacy["path"])}
        return {}

    @property
    def export_files(self) -> Dict[str, Path]:
        """`exports_by_game`, each as the file that holds it now. A recorded full path goes stale when the
        store moves (`recorded_digest_file`). Where no file holds it, the recorded path stands."""
        return {
            game: path if path.is_file() else recorded_digest_file(self, path) or path
            for game, path in self.exports_by_game.items()
        }

    @property
    def export_path(self) -> Optional[Path]:
        """The default game's export — the only game a scalar-era caller can mean.

        Kept alongside `exports_by_game` because the scalar question is still a real one
        ("which file did this run price Pokemon against?") and because the old manifests
        that only answer this question are still on disk.
        """
        source = self.manifest.get("export") or {}
        if source.get("path"):
            return Path(source["path"])
        return self.exports_by_game.get(games.DEFAULT_GAME)

    @property
    def capture_dir(self) -> Optional[Path]:
        value = self.manifest.get("capture_dir")
        return Path(value) if value else None

    # --------------------------------------------------------------- run-local files

    @property
    def read_was_started(self) -> bool:
        return read_was_started(self.manifest)

    @property
    def _names_store_cards(self) -> bool:
        """A sweep or `join --keys` run: its keys name cards already identified in the store.

        An `identify` press records `selection.keys` too, but its answers go to its own
        `identifications.json`. Until that file lands it holds no card (`read_was_started`).
        """
        if self.read_was_started:
            return False
        return bool((self.manifest.get("selection") or {}).get("keys"))

    @property
    def store_backed(self) -> bool:
        """No frozen `identifications.json`: the run's cards live in the store."""
        return self._names_store_cards and not self.path(IDENTIFICATIONS).exists()

    def read_identifications(self) -> Dict[str, Any]:
        payload = files.read_json(self.path(IDENTIFICATIONS))
        if payload is None and self._names_store_cards:
            # A store-backed run (sweep, `join --keys`) holds no frozen copy: read the store's
            # CURRENT cards for its keys (D65). Lazy import: `cli.resolve` imports this module.
            from cli import resolve
            from store.session import Store

            return resolve.store_backed_payload(self, Store().read().inventory)
        if payload is None and self.read_was_started:
            if ended_unsent(self.directory, self.manifest):
                raise NothingSent(f"{self.name}: nothing was sent for this run, so it has no answers")
            # NEVER "identify first" here: that asks for a second send of cards that may be billed.
            raise AnswersNotIn(f"{self.name}: {ANSWERS_NOT_IN[0].lower()}{ANSWERS_NOT_IN[1:]}")
        if payload is None:
            raise RunError(
                f"{self.path(IDENTIFICATIONS)} does not exist — run `banchi identify` first"
            )
        return payload

    def answered_keys(self) -> List[str]:
        """Every position key this run answered: what `--run <name>` selects, for the route that
        counts the cards and for the command that takes them. A run that sent nothing names the
        cards of its press (`unsent_press`), and one that recorded none raises `NothingSent`.

        NOT THE MANIFEST'S `submitted`: a card answered from the store is in the run and not in it.
        """
        unsent = unsent_press(self.directory, self.manifest)
        if unsent is not None:
            return unsent
        if self.read_was_started and ended_unsent(self.directory, self.manifest):
            raise NothingSent(f"{self.name}: nothing was sent for this run, and it did not record which cards it was over")
        cards = self.read_identifications().get("cards")
        return sorted(cards) if isinstance(cards, dict) else []

    def photograph_digests(self) -> Optional[set]:
        """The digest of every photograph this run's answers name, or None where one cannot be named.

        A DIGEST NAMES A PHOTOGRAPH IN EITHER LAYOUT, and an entry gives each it has: `photo_sha256`, the
        bytes when the answer was read, and the stem of a content-addressed `photo`, the frozen name (a
        card's name is its digest, D172). A re-shot card keeps its name while its bytes change, so the
        caller that holds the name matches the one and the caller that holds the bytes the other. An entry with neither,
        such as a legacy `photo` path from a run before the move to content names, has no identity
        here, so the answer is None and the caller reads the run by its keys. Only the frozen
        `identifications.json` and the manifest's `sent_cards` are read, so a store-backed run (which
        holds neither) answers None and this opens no store.
        """
        payload = files.read_json(self.path(IDENTIFICATIONS))
        cards = payload.get("cards") if isinstance(payload, dict) else None
        cards = cards if isinstance(cards, dict) else {}
        found = set()
        for entry in cards.values():
            entry = entry if isinstance(entry, dict) else {}
            digests = {entry.get("photo_sha256"), photos.digest_of(Path(str(entry.get("photo") or "")).stem)} - {None, ""}
            if not digests:
                return None
            found |= digests
        # AND WHAT WAS SENT: a card still out has no saved answer yet, and is the run's all the same.
        for record in (self.manifest.get("sent_cards") or {}).values():
            photo = photos.digest_of(Path(str(record.get("photo") or "")).stem)
            digests = {record.get("digest"), photo} - {None, ""}
            # With no saved answer at all, a sent card that cannot be named leaves the run read by keys.
            if not digests and not cards:
                return None
            found |= digests
        return found or None

    def write_identifications(self, payload: Dict[str, Any]) -> None:
        files.write_json(self.path(IDENTIFICATIONS), payload)

    def write_text(self, name: str, text: str) -> Path:
        target = self.path(name)
        files.write_atomic(target, text.encode("utf-8"))
        return target


def out_ids(batch_ids, manifest: dict) -> List[str]:
    """The batches of a run's latest send. A second send into a used run starts after the older ids,
    whose answers belong to the cards as they were then."""
    return list(batch_ids)[int(manifest.get("batches_before") or 0):]


def names_cards(manifest: dict) -> bool:
    """Whether the run recorded which cards it sent. A collect reads them from that record."""
    return bool(manifest.get("sent_cards") or manifest.get("submitted"))


def create(label: str, root: Optional[Path] = None) -> Run:
    """`runs/<YYYY-MM-DD>-<label>-<nn>`, with `nn` the next free ordinal for that day."""
    base = Path(root) if root else files.runs_dir()
    base.mkdir(parents=True, exist_ok=True)
    prefix = f"{_stamp()}-{_slug(label)}-"
    used = {
        entry.name[len(prefix) :]
        for entry in base.iterdir()
        if entry.is_dir() and entry.name.startswith(prefix)
    }
    ordinal = 1
    while f"{ordinal:02d}" in used:
        ordinal += 1
    directory = base / f"{prefix}{ordinal:02d}"
    directory.mkdir(parents=True)
    # Millisecond precision, as the box registry stamps (`store/master.now`): `newer_stamp`
    # orders a run against its box, and a seconds stamp reads older than a box made the same second.
    run = Run(directory=directory, manifest={"created_at": datetime.now(timezone.utc)
                                             .isoformat(timespec="milliseconds")})
    run._base = {}
    run.save()
    return run


def open_run(path) -> Run:
    directory = Path(path)
    if len(directory.parts) == 1 and not directory.is_dir():  # a bare run name
        directory = files.runs_dir() / directory
    if not directory.is_dir():
        raise RunError(f"not a run directory: {directory}")
    manifest = read_manifest(directory / MANIFEST)
    if manifest is None:
        raise RunError(f"{directory} has no {MANIFEST} — is it a run directory?")
    return Run(directory=directory, manifest=manifest)


def made_order(name: str, created_at: Optional[str]) -> Tuple[datetime, str]:
    """The key that sorts runs from made first to made last: the manifest's `created_at`, then the
    folder name. The name alone cannot answer this: it holds a calendar day and not a moment, and
    that day may be ahead of a later folder's. A run with no readable stamp counts as oldest."""
    return (clock.parse(created_at) or datetime.min.replace(tzinfo=timezone.utc), name)


def made_last_first(root: Optional[Path] = None, pattern: str = "*") -> Iterator[Run]:
    """The runs among the folders `pattern` names, from the one made last to the one made first
    (`made_order`). A folder with no readable manifest is passed over."""
    base = Path(root) if root else files.runs_dir()
    if not base.is_dir():
        return
    made = []
    for directory in base.glob(pattern):
        try:
            manifest = read_manifest(directory / MANIFEST)
        except (files.StoreError, OSError, ValueError):
            continue
        if manifest is not None:
            made.append((made_order(directory.name, manifest.get("created_at")), directory))
    for _, directory in sorted(made, reverse=True):
        yield open_run(directory)


def latest(root: Optional[Path] = None, pattern: str = "*") -> Optional[Run]:
    """The first of `made_last_first`: the run made last, or None."""
    return next(made_last_first(root, pattern), None)
