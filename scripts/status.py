#!/usr/bin/env python3
"""`make status` — where the build is, derived from sources that are already audited.

Written for one case: you step away, forget where you were, come back and need to be
oriented without reading four files and running the harness.

NOTHING HERE IS A FACT ABOUT THE PROJECT. Every value is read at run time from a source
that something else already enforces — `docs/gates/` by `make gates-selftest`, the T1
score by the test that writes it, the branch by git. If the build order says step 6, this
says step 6.
There is no second place to update, which is the whole reason this file is worth having
rather than a paragraph in a README that someone has to remember to edit.

Two failure modes, handled differently, because they are not the same thing:

  the VALUES going stale     impossible; they are re-read every run
  the READER going stale     possible, and the real risk. If `harness/results/` moves or a
                             key is renamed, this script cannot repair itself.

The second is why `SOURCES` below is declarative. The audit's status-sources check walks it
and fails the commit that breaks it, so a rename is caught the day it happens rather than
deleting a block from this output. A status tool that silently prints less is worse than
no status tool, because you will believe it.

Same rule for anything missing at run time: print `MISSING`, exit non-zero. Never omit a
block and never guess a substitute.

Stdlib only, no venv, no network, no API key — it has to work on a cold clone, since that
is close to the situation it exists for.

    scripts/status.py            print the status block
    scripts/status.py --sources  print SOURCES as JSON (what the audit reads)
"""

from __future__ import annotations

import ast
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional, Sequence, Tuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

WIDTH = 76
LABEL = 15  # column where values start, so the left rail reads as a column


# Every file this script reads OR RUNS, declared in one place so the audit's status-sources
# check can verify it WITHOUT running it. Pure literals, because the audit parses with
# `ast.literal_eval` rather than importing, because a read-only check must
# not execute the code it is checking. A `Source` class here would be a Call node, unreadable
# to it.
#
# "or runs" is not padding. `scripts/docs-audit.py` is a subprocess, not a read, and it sat
# outside this list as a hardcoded path for exactly that reason — so a rename would have
# deleted the docs-audit line from this output with nothing failing anywhere. Declaring it
# costs one entry and buys the same tripwire every other path here gets.
#
# `kind` says what must be true of the target:
#   literals  a .py whose module-level literal assignments include every name in `requires`
#   defs      a .py whose module-level `def`s include every name in `requires`
#   json      a path or glob; every match must carry every key in `requires` (a list: every item must)
#   file/dir  presence only
#
# Resolve reads through `resolve()` below, so this list is not decoration — it is the only
# place a path is written down, and that check fails the commit that invalidates one.

SOURCES = (
    {
        "path": "scripts/gates_corpus.py",
        "kind": "defs",
        "requires": ("steps", "files"),
        "why": "which build-order steps shipped and which are open, in the order docs/gates/ keeps "
               "them. The step's own file gives its title and, through git, the date it last changed",
    },
    {
        "path": "docs/tracks.json",
        "kind": "json",
        "requires": ("name", "owns", "decisions", "rules"),
        "why": "the two tracks, a JSON list: `scripts/decision-context.py` routes an edit under a track's "
               "`owns` prefix to its `decisions` file and `rules` file, and prints the track banner",
    },
    {
        "path": "docs/gates/steps",
        "kind": "dir",
        "requires": (),
        "why": "one file per build-order step: its number and title, and the decisions its text names",
    },
    {
        "path": "scripts/decision-context.py",
        "kind": "defs",
        "requires": ("decision_gists",),
        "why": "the lift of bolded rulings out of docs/decisions/ — reused, never reimplemented",
    },
    {
        "path": "scripts/docs-audit.py",
        "kind": "defs",
        "requires": ("build_parser", "main"),
        "why": "the docs-audit health line, read from its `--json` and never from its render",
    },
    {
        "path": "harness/results/t1*.json",
        "kind": "json",
        "requires": (
            "gated_on",
            "accuracy_floor",
            "passed",
            "image_count",
            "model",
            "generated_at",
            "per_set",
            "splits",
            "set_hint_mode",
            "prompt_fingerprint",
            "finish_note",
        ),
        "why": "T1 scores, the gate criterion, and T1's own blind-spot note",
    },
    {
        "path": "docs/decisions/ORDER.json",
        "kind": "file",
        "requires": (),
        "why": "read by decision_gists()",
    },
    {
        "path": "scripts/guard-shell.py",
        "kind": "defs",
        "requires": ("recent_hatch_uses",),
        "why": "the hatch log's reader, loaded by hatch_uses() — the guard writes the log and "
               "owns its format",
    },
    {
        "path": "scripts/refusal_log.py",
        "kind": "defs",
        "requires": ("recent",),
        "why": "the refusal log's reader, loaded by refusals() — every guard writes the log "
               "through this file, which owns its format",
    },
    {
        "path": "scripts/serve.py",
        "kind": "defs",
        "requires": ("report", "live_pid"),
        "why": "whether the servers are actually up — `make up`'s supervisor, asked through "
               "its read-only report(). Declared here rather than reached by a hardcoded "
               "path so a rename fails the audit instead of silently deleting the SERVING "
               "block from this output",
    },
    {
        "path": "scripts/backup-daily.py",
        "kind": "defs",
        "requires": ("status_line",),
        "why": "the nightly backup's last-run line, from the job's own status_line(). Declared "
               "here so a rename fails the audit instead of silently deleting the backup line",
    },
    {
        "path": "server/ports.py",
        "kind": "file",
        "requires": (),
        "why": "which ports THIS checkout serves on — imported by ports_and_store() below. "
               "Imported rather than ast-parsed because the answer is a function of where "
               "the checkout is, not a literal; stdlib-only, so it cannot need `make venv`",
    },
    {
        "path": "scripts/launch-config.py",
        "kind": "file",
        "requires": (),
        "why": "what the Browser pane will open — run with `--check` by ports_and_store() "
               "below. Run rather than imported because it is a CLI with three appetites "
               "and this is the read-only one; a missing file costs the line, not the run",
    },
    {
        "path": "scripts/githooks/*",
        "kind": "file",
        "requires": (),
        "why": "the tracked hooks `make hooks` installs — read by hooks() below. A glob "
               "since D42: the opsec pre-commit gained two siblings guarding main, and an "
               "entry naming one of three would report an armed clone while two were gone",
    },
    {
        "path": "store/db.py",
        "kind": "defs",
        "requires": ("open_read_only",),
        "why": "the one read-only door onto store.sqlite — used by store() below so this "
               "report never migrates the store and always sees the last commit, WAL or not "
               "(PR #461). Stdlib-only, so this import needs no `make venv`.",
    },
    {
        "path": "inventory",
        "kind": "dir",
        "requires": (),
        "optional": True,
        "why": "the master store, once anything is captured",
    },
    {
        "path": "runs",
        "kind": "dir",
        "requires": (),
        "optional": True,
        "why": "per-run outputs, once identify has run",
    },
)


def resolve(pattern: str) -> List[Path]:
    """Paths for a declared source. Records a MISSING unless the entry is optional.

    Every read goes through here so `SOURCES` stays the single place a path is written.
    A hardcoded path elsewhere would be one the status-sources check does not know about —
    which is the drift this whole arrangement exists to prevent.
    """
    entry = next((s for s in SOURCES if s["path"] == pattern), None)
    if entry is None:  # a caller invented a path instead of declaring it
        miss(pattern, "not declared in SOURCES")
        return []
    if any(ch in pattern for ch in "*?["):
        parent, _, glob = pattern.rpartition("/")
        found = sorted((ROOT / parent).glob(glob)) if (ROOT / parent).is_dir() else []
    else:
        target = ROOT / pattern
        found = [target] if target.exists() else []
    if not found and not entry.get("optional"):
        miss(pattern, str(entry.get("why", "")))
    return found


# ------------------------------------------------------------------------ reading


class Missing(NamedTuple):
    what: str
    detail: str


MISSING: List[Missing] = []


def miss(what: str, detail: str = "") -> None:
    # Deduped: several sections read the same source, and one absent file is one problem,
    # not one problem per reader.
    if not any(item.what == what for item in MISSING):
        MISSING.append(Missing(what, detail))


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def literals(path: Path) -> Dict[str, object]:
    """Module-level literal assignments, without importing — same access docs-audit uses."""
    out: Dict[str, object] = {}
    try:
        tree = ast.parse(read(path))
    except (OSError, SyntaxError) as exc:
        miss(str(path.relative_to(ROOT)), str(exc))
        return out
    for node in tree.body:
        if not isinstance(node, ast.Assign):
            continue
        for target in node.targets:
            if isinstance(target, ast.Name):
                try:
                    out[target.id] = ast.literal_eval(node.value)
                except (ValueError, SyntaxError):
                    continue
    return out


def load_gists() -> Dict[str, Tuple[str, List[str]]]:
    """Reuse scripts/decision-context.py rather than re-parsing docs/decisions/.

    One lift, one place to break — and the PreToolUse hook already exercises it on every
    edit, so it is the best-tested parser in the repo. The filename has a hyphen, hence
    importlib instead of a plain import.
    """
    found = resolve("scripts/decision-context.py")
    if not found:
        return {}
    path = found[0]
    try:
        spec = importlib.util.spec_from_file_location("decision_context", path)
        module = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
        spec.loader.exec_module(module)  # type: ignore[union-attr]
        return module.decision_gists()
    except Exception as exc:  # noqa: BLE001 - a broken hook must not take status down
        miss("scripts/decision-context.py", f"decision_gists() failed: {exc}")
        return {}


def git(*args: str) -> Optional[str]:
    try:
        done = subprocess.run(
            ["git"] + list(args),
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return None
    return done.stdout.strip() if done.returncode == 0 else None


def wrap(text: str, indent: int, width: int = WIDTH) -> List[str]:
    words, lines, current = text.split(), [], ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if len(candidate) + indent > width and current:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines


def field(label: str, value: str) -> str:
    return f"  {label:<{LABEL}}{value}"


def cont(value: str) -> str:
    return f"  {'':<{LABEL}}{value}"


# ------------------------------------------------------------------------ sections


def load_gates():
    """`scripts/gates_corpus.py`, loaded by path: the fixture a self-test builds has no `scripts` package."""
    found = resolve("scripts/gates_corpus.py")
    if not found:
        return None
    try:
        spec = importlib.util.spec_from_file_location("gates_corpus", found[0])
        module = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
        spec.loader.exec_module(module)  # type: ignore[union-attr]
        return module
    except Exception as exc:  # noqa: BLE001 - a broken reader must not take status down
        miss("scripts/gates_corpus.py", f"could not be loaded: {exc}")
        return None


_STEP_LINE = re.compile(r"^(\d+)\.\s+(.*)$")


def step_record(step_id: str) -> Optional[Dict[str, object]]:
    """`{"n", "title", "text", "file"}` for one build-order step, read from its file in docs/gates/steps/.

    The title is the opening span of the step's numbered line, which wraps onto the next lines in
    some files: `~~Title~~`, `**Title**`, or the words before the first ` — `.
    """
    found = sorted((ROOT / "docs" / "gates" / "steps").glob(f"{step_id}-*.md"))
    if not found:
        miss(f"docs/gates/steps/{step_id}-*.md", "named by docs/gates/ORDER.json, and no such file")
        return None
    text = read(found[0])
    block: List[str] = []
    for line in text.splitlines():
        if not block:
            if _STEP_LINE.match(line):
                block.append(line)
        elif line.strip():
            block.append(line.strip())
        else:
            break
    head = _STEP_LINE.match(" ".join(block)) if block else None
    if head is None:
        miss(str(found[0].relative_to(ROOT)), "has no numbered line to take a title from")
        return None
    rest = head.group(2)
    for mark in ("~~", "**"):
        if rest.startswith(mark):
            end = rest.find(mark, len(mark))
            title = rest[len(mark):end if end > 0 else None]
            break
    else:
        title = rest.split(" — ")[0]
    title = " ".join(title.replace("**", "").replace("~~", "").split())
    return {"n": int(head.group(1)), "title": title, "text": text, "file": found[0]}


def steps_by_list() -> Tuple[List[Dict[str, object]], List[Dict[str, object]]]:
    """(shipped, open) build-order steps. Shipped is in the order the work landed, open is unranked."""
    gates = load_gates()
    if gates is None:
        return [], []
    try:
        lists = [[step_record(i) for i in gates.steps(name)] for name in ("shipped", "open")]
    except Exception as exc:  # noqa: BLE001 - a broken manifest must say so, not print less
        miss("docs/gates/ORDER.json", f"steps could not be read: {exc}")
        return [], []
    return tuple([r for r in rows if r] for rows in lists)  # type: ignore[return-value]


def last_changed(step: Dict[str, object]) -> str:
    """The date the step's file last changed in git, or `date unknown` with no git or no history for it."""
    stamp = git("log", "-1", "--format=%as", "--", str(Path(str(step["file"])).relative_to(ROOT)))
    return stamp or "date unknown"


def where_you_are(shipped: List[Dict[str, object]], open_steps: List[Dict[str, object]]) -> List[str]:
    """What has landed and what has not — never "step N of M".

    THAT HEADLINE WAS THE LIE THIS FUNCTION EXISTED TO TELL. It read `Build step 9 of 15`
    for a week while steps 13, 14 and 15 were done, step 9 had been deferred by choice, and
    six days of pricing, order and code-card work had landed under no step at all. The
    number was correct and the sentence was false, because `N of M` is a claim about a
    SEQUENCE and this was never one (D80). The build order is two lists and so is this.
    """
    if not shipped and not open_steps:
        return [field("Shipped", "MISSING: docs/gates/ steps, shipped and open")]

    out: List[str] = []
    if shipped:
        out.append(field("Shipped", f"{len(shipped)} steps, last on {last_changed(shipped[-1])}"))
        for step in shipped[-2:]:
            out.append(cont(f"{step.get('n')}. {step.get('title')}"))
    else:
        out.append(field("Shipped", "0 steps"))

    out.append(field("Open", f"{len(open_steps)} — unranked, and deliberately so"))
    for step in open_steps:
        out.extend(cont(line) for line in wrap(f"{step.get('n')}. {step.get('title')}", LABEL + 2))
    return out


def do_this_next(open_steps: List[Dict[str, object]], gists: Dict[str, Tuple[str, List[str]]]) -> List[str]:
    """Every open step, with what governs it. NOT one step, and not ranked.

    This used to read the single `next` the build order was required to carry and present it as
    the answer. Both halves were wrong: the one-`next` rule forced a step to hold the flag
    whether or not anyone was working on it, and printing one item under `DO THIS NEXT` made
    a scheduling claim `status.py` has no standing to make. It lists what is open; which one
    matters today is the owner's (D80).
    """
    if not open_steps:
        return [field("Nothing open", "every step in docs/gates/ has shipped.")]

    out: List[str] = []
    for i, step in enumerate(open_steps):
        if i:
            out.append("")
        out.append(field(f"{step.get('n')}.", str(step.get("title"))))
        named: List[str] = []
        for name in re.findall(r"\bD[1-9][0-9]{0,2}\b", str(step.get("text") or "")):
            if name not in named:
                named.append(name)
        for name in named[:3]:
            title, _ = gists.get(name, ("(no such entry in docs/decisions/)", []))
            out.extend(cont(line) for line in wrap(f"{name}  {title}", LABEL + 2))
    out.append(field("Read first", "docs/gates/steps `What is open` · `make map`"))
    return out


def t1_blocks() -> List[str]:
    files = resolve("harness/results/t1*.json")
    if not files:
        return [field("T1", "MISSING: harness/results/t1*.json — no committed score")]

    out: List[str] = []
    for path in files:
        rel = str(path.relative_to(ROOT))
        try:
            data = json.loads(read(path))
        except (OSError, ValueError) as exc:
            miss(rel, str(exc))
            out.append(field("T1", f"MISSING: {rel} unreadable — {exc}"))
            continue

        gated_on = data.get("gated_on")
        key = f"{gated_on}_accuracy"
        if gated_on is None or key not in data:
            miss(rel, f"no `gated_on`, or no `{key}` to read")
            out.append(field("T1", f"MISSING: {rel} does not say which number gates it"))
            continue

        mode = data.get("set_hint_mode") or "?"
        label = "default" if mode == "none" else str(mode)
        floor = data.get("accuracy_floor")
        verdict = "PASS" if data.get("passed") else "FAIL"
        out.append(
            field(
                f"T1  [{label}]",
                f"{gated_on} {data[key]}  ≥  floor {floor}   {verdict}     (gated_on: {gated_on})",
            )
        )

        splits = data.get("splits") or {}
        parts = [f"{name} {body.get('accuracy')}" for name, body in sorted(splits.items()) if name != gated_on]
        if "overall_accuracy" in data:
            parts.append(f"overall {data['overall_accuracy']}")
        counts = " / ".join(f"{body.get('images')} {name}" for name, body in sorted(splits.items()))
        if counts:
            parts.append(f"{counts} / {data.get('image_count')} total")
        out.append(cont(" · ".join(parts)))

        fingerprint = str(data.get("prompt_fingerprint") or "?")[:8]
        out.append(cont(f"set_hint {mode} · prompt {fingerprint} · {data.get('model')}"))

        stamp = str(data.get("generated_at", "?")).replace("T", " ")[:16]
        per_set = {k: v.get("accuracy") for k, v in (data.get("per_set") or {}).items()}
        line = f"measured {stamp}"
        if per_set:
            worst = min(per_set.values())
            named = ", ".join(sorted(k for k, v in per_set.items() if v == worst))
            line += f" · weakest {worst} ({named})"
        out.append(cont(line))
    return out


# The auditor's `--json` vocabulary, the one thing this file consumes that is not a file.
# Named here because classifying a row means knowing what a severity string means, and a
# reader that guesses is the failure this module is arranged against.
AUDIT_ROW_KEYS = ("label", "severity", "findings")
AUDIT_BLOCKING = "mechanical"  # D16 layer 1: provably wrong, exits 1
AUDIT_ASKING = "advisory"      # D16 layer 2: a question, exits 2


AUDIT_CACHE = ROOT / ".serve" / "status-audit.json"
AUDIT_MODE = "--commit"  # the quick rows; part of the cache key


def audit_run(script: Path) -> "subprocess.CompletedProcess[str]":
    """Run the audit, or replay its last answer when no file moved.

    MEASURED: the full audit is ~19 s cold, spread thin, so no one step is fixable. It runs
    with `--commit` (the quick rows, ~11 s). The key is the mode plus every non-ignored
    file's path, mtime and size, so a quick answer is never replayed as a full one. Only a
    run that printed something is cached, so a broken auditor still reports itself.
    """
    listing = git("ls-files", "-co", "--exclude-standard", "-z")
    key = None
    if listing:
        stats = []
        for name in listing.split("\0"):
            try:
                st = os.stat(ROOT / name)
            except OSError:
                continue  # tracked but deleted: its absence changes the key
            stats.append(f"{name}\t{st.st_mtime_ns}\t{st.st_size}")
        key = hashlib.sha1("\n".join([AUDIT_MODE, *stats]).encode()).hexdigest()
        try:
            cached = json.loads(AUDIT_CACHE.read_text())
            if cached.get("key") == key:
                return subprocess.CompletedProcess([], 0, cached["stdout"], "")
        except (OSError, ValueError, AttributeError):
            pass
    done = subprocess.run(
        [sys.executable, str(script), AUDIT_MODE, "--json"],
        cwd=str(ROOT), capture_output=True, text=True, check=False,
    )
    if key and done.stdout.strip():
        try:
            AUDIT_CACHE.parent.mkdir(exist_ok=True)
            AUDIT_CACHE.write_text(json.dumps({"key": key, "stdout": done.stdout}))
        except OSError:
            pass
    return done


def audit_line() -> List[str]:
    """Run the mechanical docs audit inline and read its `--json`, never its render.

    Stdlib, fast, and it never writes (D16). Nothing here gates: a red audit is health to
    report, not a source that could not be read, so `make status` still exits 0 on one.

    WHY THE MACHINE SURFACE. `b2d35ce` added `--json` for exactly this — "a machine
    surface, so nothing retires on a parsed render" — and `scripts/audit-history.py` has
    honoured it since, while this reader went on counting `  ok ` and `  FAIL ` prefixes
    out of a report written for a human. Both surfaces can drift. The difference is that
    renaming a key is a deliberate edit to something declared an interface, whereas
    rewording a heading is prose nobody thinks of as one — so the render breaks its
    consumers silently and by accident, which is the only kind of breakage that matters
    here. The alternative was tightening those two prefixes into stricter patterns; it
    keeps the coupling exactly as it was and only moves the day it bites.

    A payload this cannot read is a MISSING, loud and non-zero, never a confident count of
    zero — the module rule for a source that moved, applied to a surface that moved.
    """
    found = resolve("scripts/docs-audit.py")
    if not found:  # resolve() has already recorded why
        return [field("docs audit", "MISSING: scripts/docs-audit.py")]
    try:
        done = audit_run(found[0])
    except OSError as exc:
        return [field("docs audit", f"did not run — {exc}")]

    def unreadable(why: str) -> List[str]:
        miss("scripts/docs-audit.py", why)
        return [field("docs audit", f"MISSING: {why}")]

    # A dropped or renamed `--json` lands here: argparse writes usage to stderr, exits on
    # its usage code and leaves stdout empty. Its last stderr line names the flag it
    # rejected, which is the single fact needed to repair this call, so it is carried into
    # the message rather than thrown away.
    #
    # STDERR ONLY, never a fallback to stdout. A renamed payload key raises here with
    # stdout holding valid JSON, whose last line is `}` — measured, and it read as though
    # the auditor had said something. The exception already names the missing key; a tail
    # that adds nothing is worse than no tail, because it looks like evidence.
    try:
        payload = json.loads(done.stdout)
        rows, code = payload["rows"], payload["exit"]
    except (ValueError, KeyError, TypeError) as exc:
        tail = done.stderr.strip().splitlines()
        detail = f" — {tail[-1][:64]}" if tail else ""
        return unreadable(f"--json is not a rows/exit payload ({exc}){detail}")

    if not isinstance(rows, list) or not all(
        isinstance(row, dict) and all(key in row for key in AUDIT_ROW_KEYS) for row in rows
    ):
        return unreadable("--json rows are not " + "/".join(AUDIT_ROW_KEYS) + " records")

    # A severity this file has never heard of cannot be counted as either bucket, and
    # dropping it would under-report the audit — the exact silent shrinkage the module
    # docstring says is worse than no status tool. Adding a severity to the auditor is
    # therefore a change here too, announced by this line rather than discovered later.
    unknown = sorted({str(row["severity"]) for row in rows} - {AUDIT_BLOCKING, AUDIT_ASKING})
    if unknown:
        return unreadable(f"--json rows carry unclassifiable severity: {', '.join(unknown)}")

    clean = [row for row in rows if not row["findings"]]
    failing = [row for row in rows if row["findings"] and row["severity"] == AUDIT_BLOCKING]
    asking = [row for row in rows if row["findings"] and row["severity"] == AUDIT_ASKING]

    # `exit` and the rows come out of one run, so they cannot honestly disagree. If they
    # do, this reader is looking at a payload it does not understand and must say so —
    # picking whichever of the two it likes is how a wrong number gets printed confidently.
    if (not failing and not asking) != (code == 0):
        return unreadable(
            f"--json exit {code} disagrees with its own rows "
            f"({len(failing)} failing, {len(asking)} question)"
        )

    if not failing and not asking:
        return [field("docs audit", f"clean · {len(rows)} quick checks — `make docs-audit` runs the full set")]
    verdict = f"{len(failing)} FAILING" if failing else f"{len(asking)} question(s)"
    return [
        field("docs audit", f"{verdict} · {len(clean)} clean (quick checks) — run `make docs-audit` for the full set"),
    ]


def blind_spots() -> List[str]:
    """From a structured field, never from prose: the T1 caveat is written into the score file by the
    test itself, so rewording docs/gates/ cannot break it."""
    notes: List[str] = []
    for path in resolve("harness/results/t1*.json"):
        try:
            note = json.loads(read(path)).get("finish_note")
        except (OSError, ValueError):
            continue
        if note and note not in notes:
            notes.append(str(note))

    if not notes:
        return []
    out = []
    for i, note in enumerate(notes):
        lines = wrap(note, LABEL + 2)
        out.append(field("Blind spots" if i == 0 else "", lines[0]))
        out.extend(cont(line) for line in lines[1:])
    return out


def repo() -> List[str]:
    branch = git("branch", "--show-current")
    head = git("log", "-1", "--format=%h")
    subject = git("log", "-1", "--format=%s")
    if branch is None or head is None:
        miss("git", "not a git repository, or git is unavailable")
        return [field("Branch", "MISSING: git reported nothing")]

    porcelain = git("status", "--porcelain") or ""
    dirty = [line for line in porcelain.splitlines() if line.strip()]
    state = "(clean)" if not dirty else f"({len(dirty)} uncommitted)"
    out = [field("Branch", f"{branch} @ {head}  {state}")]
    out.append(cont(f'"{subject}"'))

    if dirty:
        # Porcelain's first two columns are staged/unstaged status, so the flag is padded
        # to a fixed width rather than indented on top of its own leading space.
        for line in dirty[:12]:
            flag, _, name = line.strip().partition(" ")
            out.append(cont(f"  {flag:<3}{name.strip()}"))
        if len(dirty) > 12:
            out.append(cont(f"  … and {len(dirty) - 12} more"))

    # `--left-right --count main...branch` prints "<only in main> <only in branch>".
    counts = git("rev-list", "--left-right", "--count", f"main...{branch}")
    if counts and branch != "main":
        only_main, only_branch = (counts.split() + ["?", "?"])[:2]
        if only_main == "0":
            out.append(field("main", f"{only_branch} behind — main has none of this branch's work"))
        else:
            out.append(field("main", f"{only_branch} ahead of main, {only_main} behind it"))
    return out


def hooks() -> List[str]:
    """Whether THIS clone's git hooks are actually armed, and whether they are current.

    `core.hooksPath` is local git config and is never pushed, so the hooks being present in
    the tree proves nothing — a fresh clone has the files with nothing pointing at them, and
    CLAUDE.md's bearer-instrument rule is unenforced on the first commit. Only the config
    proves it, and only this script is in a position to look.

    WHAT IT LOOKS FOR CHANGED ON 2026-08-29, AND THE OLD ANSWER IS NOW A FAILURE STATE.
    D42 first aimed core.hooksPath at the main worktree's `scripts/githooks`, and that made
    arming depend on which branch that one checkout happened to be on. It was falsified the
    hour it landed: the main checkout sat on another session's WIP branch that predated the
    guard, so git read a directory holding one hook of three and nothing said so. The hooks
    are installed into the git common dir now, which no branch can empty, and a config still
    pointing into a working tree is reported as NOT ARMED rather than accepted.

    Four ways to be unarmed and they are kept distinct, because they have four different
    fixes: no config at all, a config aimed somewhere else, a hook missing from the install,
    and a hook git will skip for being non-executable. The last is the one worth naming —
    git says nothing about it.

    STALENESS IS REPORTED AND NEVER TREATED AS AN ERROR. The install is a copy, so editing
    `scripts/githooks` does not change what git runs until `make hooks` is run again. It
    cannot be checked mechanically without lying: the tracked file legitimately differs
    between branches, so a difference is a fact to state rather than a fault to flag. This
    is the one place in the repo whose job is saying what state you are actually in, so it
    says it here and gates nothing.
    """
    tracked = resolve("scripts/githooks/*")  # records MISSING if the hooks themselves are gone
    configured = git("config", "--get", "core.hooksPath")

    if configured is None:
        return [
            field("Git hooks", "NOT ARMED — core.hooksPath is unset, commits are unchecked"),
            cont("Fix: make hooks"),
        ]

    common = git("rev-parse", "--path-format=absolute", "--git-common-dir") or git(
        "rev-parse", "--git-common-dir"
    )
    expected = (Path(common) / "hooks-armed") if common else None
    installed = Path(configured)

    if expected is None or installed.resolve() != expected.resolve():
        return [
            field("Git hooks", f"NOT ARMED — core.hooksPath points at {configured}"),
            cont("A working tree is not a home for this: what it holds follows whatever"),
            cont("branch that checkout is on, which armed the guard at zero once already."),
            cont("Fix: make hooks"),
        ]

    names = sorted(path.name for path in tracked)
    absent = [name for name in names if not (installed / name).exists()]
    if absent:
        return [
            field("Git hooks", f"NOT ARMED — {', '.join(absent)} missing from the install"),
            cont("Fix: make hooks"),
        ]

    unrunnable = [name for name in names if not os.access(installed / name, os.X_OK)]
    if unrunnable:
        return [
            field(
                "Git hooks",
                f"NOT ARMED — {', '.join(unrunnable)} not executable; git skips it silently",
            ),
            cont("Fix: make hooks"),
        ]

    out = [
        field("Git hooks", f"armed via {configured}"),
        cont(f"{len(names)} installed: {', '.join(names)}"),
    ]

    stale = []
    for name in names:
        try:
            if (installed / name).read_bytes() != (ROOT / "scripts" / "githooks" / name).read_bytes():
                stale.append(name)
        except OSError:  # unreadable is not a claim that it differs
            continue
    if stale:
        out += [
            cont(f"differs from this tree: {', '.join(stale)}"),
            cont("Expected on a branch that changed them. Otherwise the copy git runs is"),
            cont("behind scripts/githooks here — re-run `make hooks`."),
        ]
    return out


def hatch_uses(where: Path) -> List[str]:
    """Every `BANCHI_*=off` a command set in the last 24 hours, from the log the shell
    guard keeps in this clone's git common dir (D179). Nothing when there is none."""
    guard, why = sidecar("scripts/guard-shell.py", "guard_shell")
    if guard is None:
        return [field("hatch uses", why)]
    try:
        uses = guard.recent_hatch_uses(str(where))
    except OSError as exc:
        return [field("hatch uses", f"log unreadable — {exc}")]
    if not uses:
        return []
    out = [field("hatch uses", f"{len(uses)} in the last 24h")]
    out += [cont(f"{name}  {checkout}  {branch}") for name, checkout, branch in uses]
    return out


def refusals(where: Path) -> List[str]:
    """Refusals in the last 24 hours, per rule, on one line, from the log every guard appends to."""
    log, why = sidecar("scripts/refusal_log.py", "refusal_log")
    if log is None:
        return [field("refusals", why)]
    try:
        counts = log.recent(str(where))
    except OSError as exc:
        return [field("refusals", f"log unreadable — {exc}")]
    if not counts:
        return [field("refusals", "none in the last 24h")]
    return [field("refusals", f"{sum(counts.values())} in the last 24h: "
                  + ", ".join(f"{rule} {n}" for rule, n in sorted(counts.items())))]


def guards() -> List[str]:
    """Which guards are standing down right now.

    **A GUARD SWITCHED OFF IS INVISIBLE BY CONSTRUCTION.** Every hatch in this repo is
    printed by the refusal it lifts — which means that when it is SET, no refusal happens,
    nothing prints, and the guard is gone with no trace in any output a session reads.
    `BANCHI_DOCS=off` exported in a shell profile, a launchd plist or a wrapper kills one
    of the only two checks on the commit path in every session from then on.

    So the thing that cannot report itself is reported here, where a cold session
    starts. `env | grep BANCHI` is the one-line version of the first half and nobody runs
    it unprompted.

    GATES NOTHING. This script's job is saying what state you are actually in.
    """
    lines: List[str] = []
    names = sorted(
        name for name in os.environ
        if name.startswith("BANCHI_") and os.environ[name].strip().lower() == "off"
    )
    if names:
        lines.append(field("hatches", f"{len(names)} SET: " + ", ".join(names)))
        lines.append(cont("A guard standing down prints nothing while it stands down."))
        lines.append(cont("Typed for one command? fine. Inherited? that guard has been"))
        lines.append(cont("refusing nothing in every session since."))
    else:
        lines.append(field("hatches", "none set — every guard in this shell is armed"))

    redirect = os.environ.get("BANCHI_REFUSAL_LOG")
    if redirect:
        lines.append(field("hatches", f"BANCHI_REFUSAL_LOG={redirect} — every refusal is "
                                      "logged there, and not to this clone's log"))
    lines += hatch_uses(ROOT)
    lines += refusals(ROOT)

    return lines


def serving_branch() -> List[str]:
    """WHICH BRANCH THE LIVE SERVER IS SERVING, when that is not main (D158).

    `serving()` below answers whether anything is up and whose store it answers for.
    This answers the third question in that family and the one nothing asked: whose CODE.
    D138 keeps a supervisor alive at login out of the PRIMARY checkout over the owner's real
    store, and the supervisor rebuilds from whatever this directory holds — so the branch this
    one directory stands on silently decides which code photographs the owner's real cards.
    D43 made the PORT follow the store; this is the same hazard through the other door, the
    DIRECTORY pointing at the wrong code, and it was guarded nowhere.

    IT LEADS THE SECTION BECAUSE IT QUALIFIES THE REST OF IT. `capture :8000 answering` is the
    line a reader believes, and it is the same line whether the process was built from main or
    from a branch nobody is reading any more. Observed 2026-09-11: this checkout sat on
    `claude/env-key-rotation` with three live sessions in it, and `make status` printed every
    section it always prints without mentioning the branch anywhere near the server.

    `repo()` already names the branch, and that is not this claim: it says where YOU are, in a
    section about the tree, which is exactly how a reader reads past it. A LINKED WORKTREE SAYS
    NOTHING — it has its own store and its own ports to be wrong on its own (D43), which is the
    whole point of it, and warning there would teach the line to be ignored here.

    IT SITS BESIDE `app_build_lines()` RATHER THAN ARGUING WITH IT. That one answers whether the
    bundle matches the tree; this answers which tree. Since D138 the supervisor builds the app and
    the capture server serves it, so both questions are now about this one directory and the pair
    reads as one account: which branch, then whether what is being served is built from it.

    AND IT CLAIMS NOTHING ABOUT BEING CURRENT, which is a second question with a different answer:
    `main` is the local ref, and a clone that merges by pull request can leave it well behind
    origin — six commits on 2026-09-11. `repo()` prints the ahead/behind counts; this line says
    only that the branch is not main.
    """
    module, problem = sidecar("server/ports.py", "_banchi_ports")
    if problem:
        return []  # ports_and_store() reports this; one absent file is one problem
    if module.is_linked_worktree(module.REPO_ROOT):
        return []
    branch = git("branch", "--show-current")
    if branch is None:
        return []
    if not branch:  # a detached HEAD is off main as surely as a branch is
        branch = "a detached HEAD at " + (git("log", "-1", "--format=%h") or "?")
    elif branch == "main":
        return []
    return [
        field("the code", f"{branch} — NOT main"),
        cont("this is the PRIMARY checkout, the one `make launch-agent` serves the"),
        cont("owner's REAL store out of (D138, D158)."),
        # AND THE LINE THIS SECTION USED TO GET WRONG. Until D158 it said the live capture
        # server "is running THIS branch's code", which was the hazard stated as a fact. The
        # supervisor now REFUSES to adopt it: what is serving is whatever was serving before
        # the switch, and a cold start here serves nothing at all. Both are worth saying,
        # because "the rig is down" and "the rig is a branch behind" read very differently.
        cont("The supervisor REFUSES to serve it: what was running goes on running,"),
        cont("and nothing new starts here. `git switch main` brings it back."),
    ]


def sidecar(rel: str, name: str) -> Tuple[object, str]:
    """Load a module this repo already has, by path, without importing the package.

    THREE SECTIONS NEEDED THE SAME EIGHT LINES and two of them already had their own copy.
    `serving()` loads `scripts/serve.py`, `ports_and_store()` loads `server/ports.py`, and
    D158's branch line needs `server/ports.py:is_linked_worktree` — which is the one function
    in this file's reach whose job is to answer a question that must have exactly one answer.
    A third copy of the dance would have been a third place for the primary/linked test to be
    spelled differently, which is the defect, not the chore.

    Returns `(module, "")` or `(None, why)`. The caller owns the wording of its own failure
    because the field label differs; every message the two callers printed before this existed
    is reproduced verbatim.
    """
    found = resolve(rel)
    if not found:
        return None, f"MISSING: {rel}"
    spec = importlib.util.spec_from_file_location(name, found[0])
    if spec is None or spec.loader is None:
        return None, f"{rel} could not be loaded"
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
    except Exception as exc:  # a broken sidecar is not a reason to kill `make status`
        return None, f"{rel} raised: {exc}"
    return module, ""


def serving() -> List[str]:
    """Whether anything is actually up, and whose store it is answering for.

    THIS FILE HAD NO LIVENESS PROBE AT ALL UNTIL `make up` EXISTED. `ports_and_store()` below
    prints which ports this tree WOULD use and has never had any idea who actually holds them
    — which is fine while a server is a thing you start in a terminal you are looking at, and
    not fine once one starts at login and stays up for weeks.

    THE THIRD BRANCH IS WHY THIS EARNS ITS PLACE. A port that answers while no pidfile in THIS
    checkout claims it is D43's fault made visible for the first time: another tree's server,
    or a stray `make server`, holding the port this tree's UI addresses — over a DIFFERENT
    store. That was previously undetectable from inside the tree it was happening to.

    Read-only, like everything else here: `serve.report()` opens nothing for writing, signals
    nothing and starts nothing.
    """
    module, problem = sidecar("scripts/serve.py", "_banchi_serve")
    if problem:
        return [field("Serving", problem)]
    try:
        data = module.report()
    except Exception as exc:  # a broken probe is not a reason to kill `make status`
        return [field("Serving", f"scripts/serve.py raised: {exc}")]

    out: List[str] = serving_branch()
    sup = data.get("supervisor")
    if sup:
        out.append(field("supervisor", f"up (pid {sup}) — `make up`"))
    else:
        out.append(field("supervisor", "not running — `make up` starts it"))

    port = data.get("capture_port")
    answering = data.get("capture_answering")
    pid = data.get("capture_pid")
    if answering and pid:
        out.append(field("banchi", f":{port} answering (pid {pid})"))
    elif answering:
        # The D43 case. Named as the hazard it is rather than reported as "up".
        out.append(field("banchi", f":{port} is answering, but no pidfile in THIS checkout"))
        out.append(cont("claims it — another checkout, or a stray `make server`."))
        out.append(cont("D43: it is serving a DIFFERENT store."))
    else:
        out.append(field("banchi", f":{port} not answering"))

    # THE 2026-09-23 INCIDENT, READ RATHER THAN RELIVED: `serve.port_split()` groups every
    # LISTEN socket on this port by pid. More than one means `localhost` and `127.0.0.1`
    # can reach two different processes — this only ever WARNS (D127), it kills nothing.
    split = data.get("capture_port_split")
    if split == "split":
        out.append(field("banchi", "WARNING: this port is split across processes"))
        for line in data.get("capture_port_split_lines") or []:
            out.append(cont(line))
        out.append(cont("`localhost` may reach a different one than `127.0.0.1` does."))
    elif split == "unknown":
        out.append(field("port split check", "not known — `lsof` could not be asked"))

    # THE APP IS A BUILD NOW, NOT A SECOND PORT (D138), so what there is to report is whether
    # the bundle is current and what the last build said. This and the supervisor log are the
    # only two places a failed build is ever reported: the app cannot say anything about the
    # build that produced it, and CI typechecks every PR before main moves, so a failure here
    # is a dependency that shifted rather than a half-written screen.
    out.extend(app_build_lines(data))

    # A HELD AUTO-RESTART (D176): the code on disk is ahead of what runs, and the supervisor is
    # waiting for the owner to stop changing things. `make restart-now` ends the wait.
    waiting = data.get("restart_waiting_since")
    if isinstance(waiting, (int, float)):
        ago = data.get("last_change_age")
        seen = f" (last change {int(ago)}s ago)" if isinstance(ago, (int, float)) else ""
        out.append(field("restart", f"waiting since {time.strftime('%H:%M', time.localtime(waiting))}{seen}"))
        out.append(cont("`make restart-now` ends the wait; ask the owner first."))

    if data.get("agent_installed"):
        out.append(field("launch agent", f"plist installed — {data.get('agent_label')}"))
    for name in data.get("lan_names") or []:
        out.append(field("on the network", f"http://{name}:{data.get('capture_port')}"))
    return out


def app_build_lines(data: dict) -> List[str]:
    """One line for the app, and a second only when there is something to do about it."""
    verdict = data.get("app_build_verdict")
    detail = (data.get("app_build_detail") or "").strip()
    when = data.get("app_build_at")
    stamp = ""
    if isinstance(when, (int, float)) and when > 0:
        stamp = time.strftime(" %H:%M", time.localtime(when))
    if not data.get("app_built"):
        out = [field("app", "NOT BUILT — `make up` builds it")]
        if verdict in ("fail", "install-failed", "no-modules") and detail:
            out.append(cont(f"last build{stamp}: {detail}"))
        return out
    if verdict in ("fail", "install-failed"):
        # THE BUNDLE IS FINE AND BEHIND, which is the state worth a whole line: the screen
        # looks right, answers right, and is not what is in the tree.
        from store import records

        return [
            field("app", f"STALE — the build failed{stamp}, serving the last one that worked"),
            cont(detail or f"see .serve/{records.SUPERVISOR_LOG}"),
        ]
    if data.get("app_stale"):
        # WHO IS GOING TO REBUILD IT DECIDES THE WORDING. With the supervisor up this is a
        # second of catching up and says so; with nothing running, or a checkout off main, which
        # the supervisor refuses to build, "rebuilding" would be a claim about nothing.
        if data.get("off_main"):
            return [field("app", "stale — this checkout is off main, so no new bundle is built")]
        if data.get("supervisor"):
            return [field("app", "rebuilding — the previous bundle is served meanwhile")]
        return [field("app", "stale — `make up` rebuilds it")]
    return [field("app", f"built{stamp}")]


def ports_and_store() -> List[str]:
    """Which ports this checkout serves on, and whose inventory it is serving.

    THE THREE FACTS THAT DECIDE WHETHER YOU ARE ABOUT TO CORRUPT SOMETHING (D43). The store
    defaults to the checkout the code runs from, so every worktree has its own inventory —
    and until D43 the capture port was the constant 8000 in all of them, so whichever server
    won the bind answered every tree's UI. One direction drives the owner's real inventory
    from a branch; the other writes real capture photographs into a directory that is deleted
    with the worktree.

    Printed here rather than left derivable because none of it is visible at a glance: the
    paths differ by one segment in the middle of a long absolute path, and the ports are
    numbers nobody has memorised. `make status` is what CLAUDE.md tells a cold session to run
    first, which makes it the right place to say which tree it has landed in.
    """
    module, problem = sidecar("server/ports.py", "_banchi_ports")
    if problem:
        return [field("Ports", problem)]

    linked = module.is_linked_worktree(module.REPO_ROOT)
    out = [
        field("Ports", f"capture {module.capture_port()} · dev {module.dev_port()}"),
    ]
    if linked:
        out += [
            cont(f"THIS IS A WORKTREE — {module.REPO_ROOT.name}"),
            cont(f"the main checkout serves capture {module.CAPTURE_BASE_PORT} / "
                 f"dev {module.DEV_BASE_PORT}, over a DIFFERENT store"),
        ]

    # WHICH PORT THE BROWSER PANE WILL ACTUALLY OPEN, which is not the same question as the
    # line above and was the sixth reader D43 missed. `scripts/worktree-guard.sh` writes this
    # file at session start, so the ordinary answer is that they agree — and this line exists
    # for the case where they do not, because that hook FAILS OPEN by design and a silent
    # skip leaves a tab pointing at the main tree while everything else here reads correctly.
    #
    # Reported and never repaired, like every other line in this file: `--check` writes
    # nothing. The remedy is named in the output rather than performed, which is D18's split
    # between a thing that reports and a thing that acts.
    found = resolve("scripts/launch-config.py")
    if found:
        done = subprocess.run(
            [sys.executable, str(found[0]), "--check"],
            cwd=str(ROOT), capture_output=True, text=True, check=False,
        )
        said = ""
        for line in done.stdout.splitlines():
            if line.startswith("launch-config:"):
                said = line.split(":", 1)[1].strip()
        if said.startswith("current"):
            pass  # agreeing is the ordinary case and costs no line
        elif said:
            out += [cont(f"BROWSER PANE: {said}"), cont("fix with `make launch-config`")]
    return out


def leftovers() -> List[str]:
    """A pointer, never a count (claude-settings decision janitor-one-machine-wide-sweep, "The janitor is one machine-wide sweep"). The sweep that counts is claude-settings' and takes
    minutes on this machine, so `make status` does not run it."""
    return [field("Left behind", "`make janitor` lists what a finished session left")]


def backup() -> List[str]:
    """The nightly backup's last-run line (DEBT67), from the job's own `status_line`. An absent job is a MISSING
    source; one that raises on load prints its error here and leaves the exit at 0, like any other sidecar."""
    module, problem = sidecar("scripts/backup-daily.py", "_banchi_backup_daily")
    if module is None:
        return [field("backup", problem)]
    return [field("backup", module.status_line())]


SLOW_SHOWN = 5


def slow_requests() -> List[str]:
    """The last few slow-request lines the capture server logged, and what each one blames.

    The server writes them (`CaptureHandler._note_slow`) to the log this checkout's supervisor
    keeps and turns over, so a short live log is filled up from `.1`. The prefix and the line's form
    are `store/records.py`'s, the writer's own. Nothing here judges the cause; each line names it.
    """
    # No server has run here without this folder, and then nothing is imported: the audit runs a copy of
    # this script that has no `store` package beside it.
    if not (ROOT / ".serve").is_dir():
        return []
    from store import records

    log = ROOT / ".serve" / records.CAPTURE_LOG
    if not log.is_file():
        return []
    prefix = records.SLOW_PREFIX

    def slow(path: Path) -> List[str]:
        rests = (records.read_line(ln)[1].strip() for ln in read(path).splitlines())
        return [rest for rest in rests if rest.startswith(prefix)]

    try:
        found = slow(log)
        older = records.turned(log, 1)
        if len(found) < SLOW_SHOWN and older.is_file():
            found = slow(older) + found
    except OSError:
        return []
    if not found:
        return [field("slow requests", "none in the log")]
    out = [field("slow requests", f"last {min(len(found), SLOW_SHOWN)} of {len(found)}")]
    out += [cont(ln[len(prefix):].strip()) for ln in found[-SLOW_SHOWN:]]
    return out


def store() -> List[str]:
    """The store's two directories, and the shape of the store inside the first (D88).

    `store.sqlite` is the master since D88 and the six JSON files before it are moved to
    `legacy-json/` on the first open. Three states are worth telling apart here, because
    two of them look identical from a directory listing: a database, a legacy store nobody
    has opened on the new code yet (the next open migrates it), and a legacy file sitting
    BESIDE a database — which nothing reads, and which a person will otherwise trust.

    Opens through `store/db.py:open_read_only` (PR #461), not a bare `mode=ro`: a plain
    `mode=ro` open refuses "unable to open database file" on a store whose WAL has been
    checkpointed away and its side files removed — cold, correct data, the exact state this
    section exists to describe. `store.db` is stdlib-only, so the import costs nothing a
    cold clone does not already have, and it is declared in SOURCES below so a rename fails
    the audit instead of silently taking this block down.
    """
    out = []
    for name, absent in (("inventory", "nothing captured yet"), ("runs", "no identify run yet")):
        found = resolve(name)  # declared optional, so absence is reported, not a failure
        out.append(field(f"{name}/", "present" if found else f"absent — {absent}"))
        if name != "inventory" or not found:
            continue
        directory = found[0]
        database = directory / "store.sqlite"
        legacy = [n for n in ("inventory.json", "identifications.json", "review.json",
                              "parked.json", "orders.json", "history.jsonl")
                  if (directory / n).is_file()]
        if database.is_file():
            try:
                from store import db

                conn = db.open_read_only(database)
                cards = conn.execute("SELECT COUNT(*) FROM cards").fetchone()[0]
                boxes = conn.execute("SELECT COUNT(*) FROM boxes").fetchone()[0]
                conn.close()
                out.append(cont(f"store.sqlite: {cards} cards in {boxes} boxes (D88)"))
            except Exception as exc:  # noqa: BLE001 — status reports, never raises
                out.append(cont(f"store.sqlite: could not be read ({exc})"))
            if legacy:
                out.append(cont(f"AND {', '.join(legacy)} beside it — READ BY NOTHING. Move "
                                f"them into legacy-json/ or delete them; a legacy file is "
                                f"never a fallback (D86, D88)."))
        elif legacy:
            out.append(cont(f"legacy JSON store ({', '.join(legacy)}) — the next `Store()` "
                            f"open migrates it to store.sqlite and moves these to "
                            f"legacy-json/ (D88)"))
    return out


# --------------------------------------------------------------------------- main


def render() -> str:
    shipped, open_steps = steps_by_list()
    gists = load_gists()

    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    header = "BANCHI — status"
    lines = [f"{header}{stamp:>{WIDTH - len(header)}}", "=" * WIDTH, "", "WHERE YOU ARE"]
    lines += where_you_are(shipped, open_steps)
    nxt = do_this_next(open_steps, gists)
    if nxt:
        # NOT "DO THIS NEXT". The heading made the same scheduling claim the single-`next`
        # field did, one layer up: whatever is printed under it reads as the instruction.
        lines += ["", "WHAT IS OPEN"] + nxt
    lines += ["", "HEALTH"]
    lines += audit_line()
    lines.append(field("harness", "NOT RUN — status never runs it. Committed scores below."))
    lines += t1_blocks()
    lines += blind_spots()
    lines.append(field("the map", "`make map` prints docs/map/ — a file, an area or a folder/,"))
    lines.append(cont("or `--stale` for prose its file has outrun."))
    lines += ["", "REPO"] + repo() + hooks() + guards() + ports_and_store() + leftovers() + backup()
    lines += ["", "SERVING"] + serving() + slow_requests()
    lines += ["", "STORE"] + store()

    if MISSING:
        lines += ["", "=" * WIDTH, f"{len(MISSING)} source{'' if len(MISSING) == 1 else 's'} could not be read:"]
        for item in MISSING:
            lines.append(f"  MISSING: {item.what}" + (f" — {item.detail}" if item.detail else ""))
        lines.append("")
        lines.append("This output is incomplete. A status tool that quietly prints less is")
        lines.append("worse than none, so this exits non-zero. If a file moved, update")
        lines.append("SOURCES in scripts/status.py — the docs audit verifies the same list.")
    return "\n".join(lines)


def main(argv: Sequence[str]) -> int:
    if argv and argv[0] == "--sources":
        print(json.dumps([dict(s) for s in SOURCES], indent=2, default=list))
        return 0
    print(render())
    return 1 if MISSING else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
