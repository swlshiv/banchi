#!/usr/bin/env python3
"""Names each staged new code file that has no `docs/map/` line. `scripts/githooks/pre-commit` prints it.

A NOTE, NEVER A REFUSAL. `make map-check` is the check, and it runs in `make check` and CI. A check that keeps two lists in
agreement does not stop a commit (the tiers of `scripts/docs_audit/rows.py`), so this exits 0 whatever it finds. It exists
because that check answers late, often after the push (D17).

It reads the map line with `scripts/decision-context.py` `lookup`, the reader a hook already uses, and which files the map
covers from `map.config.json`. An edit and a merge draw no note; a moved file does, at its new path. It writes nothing.
"""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout


def unmapped() -> list[str]:
    if git("rev-parse", "--verify", "--quiet", "MERGE_HEAD"):
        return []  # a merge stages the other side's files, which are not this commit's
    config = json.loads((ROOT / "map.config.json").read_text(encoding="utf-8"))
    ends = tuple("." + ext for ext in config["codeExtensions"])
    added = git("diff", "--cached", "--name-only", "--no-renames", "--diff-filter=A", "-z").split("\0")
    covered = [p for p in added if p.endswith(ends) and any(p == m or (m.endswith("/") and p.startswith(m))
                                                            for m in config["mapPaths"])]
    if not covered:
        return []
    spec = importlib.util.spec_from_file_location("decision_context", ROOT / "scripts" / "decision-context.py")
    assert spec is not None and spec.loader is not None
    reader = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    spec.loader.exec_module(reader)
    return [p for p in covered if reader.lookup(p) is None]


def main() -> int:
    missing = unmapped()
    if missing:
        print("NOTE: a new code file has no line in docs/map/, so `make map-check` will fail in CI:", file=sys.stderr)
        for path in missing:
            print(f"      {path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
