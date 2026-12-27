#!/usr/bin/env python3
"""Write `scripts/token-literal-check.json`, the list of typed numbers the sheets hold today.

    python3 scripts/token-literal-check-pin.py --pin

The check only reads the list, since it runs on the path that decides whether work is done
(D18). This is the one writer, run by a person. `git diff` of the list is the receipt. It does
not make growth legal: `make token-literal-check` still compares the list with the merge base.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

CHECK_PATH = Path(__file__).resolve().parent / "token-literal-check.py"


def _load_checker():
    spec = importlib.util.spec_from_file_location("token_literal_check", CHECK_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def main() -> int:
    if "--pin" not in sys.argv[1:]:
        print("usage: python3 scripts/token-literal-check-pin.py --pin")
        return 2

    tlc = _load_checker()
    try:
        held = tlc.scan()
    except tlc.Unreadable as exc:
        print(f"token-literal-check-pin: nothing was written.\n{exc}")
        return 1
    if held.stale_allow:
        print("token-literal-check-pin: the allow-list has entries matching no typed number. "
              "Fix them first:")
        for entry in held.stale_allow:
            print(f"  {entry.file}  {entry.property}: {entry.value}  ({entry.reason})")
        return 1

    tlc.LIST_FILE.write_text(
        json.dumps(tlc.list_document(held.offences), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8")
    print(f"token-literal-check-pin: listed {len(held.offences)} offence(s) from "
          f"{held.sheets} stylesheet(s). `git diff {tlc.LIST}` shows what moved.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
