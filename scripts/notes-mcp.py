#!/usr/bin/env python3
"""THIS CHECKOUT'S AGENTATION NOTES SERVER, FOR A CLAUDE SESSION (dev-only critique tools).

`.mcp.json` runs this as the `agentation` MCP server. Claude Code starts it over stdio; it
starts the pinned `agentation-mcp` (`scripts/notes-mcp/package.json`), which answers the
session's MCP tools on stdio and the browser toolbar's notes on HTTP at THIS checkout's
`server/ports.py` `notes_port`. The Vite dev server hands the page the same number
(`app/devPort.ts` `notesPort`), so a worktree's toolbar cannot post into another tree's
server.

WHY A LAUNCHER AND NOT `npx -y agentation-mcp`. `npx -y` fetches from npm on every launch and
takes whatever version is newest; this runs the version the lockfile pins, from this folder.

WHAT IT SETS, and why each one is not left to the caller's environment:
  - `AGENTATION_STORE=memory`. The default is SQLite at `~/.agentation/store.db`, one file
    for every checkout on the Mac, so one tree's `get_all_pending` would return another
    tree's notes. Memory keeps a tree's notes in its own server. They live as long as the
    session that first started that server (a second session in the same checkout finds the
    port taken and reads from the first's server).
  - `AGENTATION_API_KEY`, `AGENTATION_WEBHOOK_URL`, `AGENTATION_WEBHOOKS`, `AGENTATION_HOST`
    removed. The first switches the server into the vendor's cloud mode; the next two send
    every note to a URL; the last opens the port to the LAN. None is wanted.

`--print-port` prints the port and exits. `--install` runs `npm ci --ignore-scripts` in
`scripts/notes-mcp/` (it fetches from the npm registry only: install scripts are off, so
`better-sqlite3` does not fetch its prebuilt binary from GitHub, and the memory store never
loads it); a launch without the install refuses, so the fetch never happens by surprise.
The server binds 127.0.0.1 only (`--host`), never every interface.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import ports  # noqa: E402

PKG_DIR = ROOT / "scripts" / "notes-mcp"
CLI = PKG_DIR / "node_modules" / "agentation-mcp" / "dist" / "cli.js"
DROPPED_ENV = ("AGENTATION_API_KEY", "AGENTATION_WEBHOOK_URL", "AGENTATION_WEBHOOKS", "AGENTATION_HOST")


def main(argv: list[str]) -> int:
    port = ports.notes_port(ROOT)
    if "--print-port" in argv:
        print(port)
        return 0
    if "--install" in argv:
        return subprocess.run(["npm", "ci", "--ignore-scripts", "--prefix", str(PKG_DIR)], check=False).returncode
    if not CLI.is_file():
        print(
            "notes-mcp: agentation-mcp is not installed. Run: python3 scripts/notes-mcp.py --install",
            file=sys.stderr,
        )
        return 1
    env = {k: v for k, v in os.environ.items() if k not in DROPPED_ENV}
    env["AGENTATION_STORE"] = "memory"
    node = os.environ.get("NODE", "node")
    os.execvpe(node, [node, str(CLI), "server", "--port", str(port), "--host", "127.0.0.1"], env)
    return 1  # unreachable


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
