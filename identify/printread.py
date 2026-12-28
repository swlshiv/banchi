"""The set code and collector number printed on a card, read on this Mac (D2). Free, no network.

`printread.swift` beside this file is the reader: macOS Vision's text recognition, compiled once
into `.serve/`. This module turns its text lines into one card's print, and answers None, "not
read", whenever it is not sure: another system, a game whose registry entry has no `print_read`, a
photograph it cannot read, no card outline, a sideways card, no line that holds a set code, or two
codes or two numbers. Only a line on the top card counts: under a card lies the next one's print.

What a print may decide is the join's (`pipeline/join.py` `Catalog.printed_rows`). This module knows
no catalog and names no card.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import geometry
from identify import images
from identify.matchconst import REPO_ROOT
from pipeline import games

SOURCE = Path(__file__).with_suffix(".swift")
COMPILE_TIMEOUT_SECONDS = 300
READ_TIMEOUT_SECONDS = 120.0
READ_SECONDS_PER_PHOTO = 2.0

# HOW FAR UNDER THE CARD'S OWN BOTTOM EDGE A LINE MAY SIT, as a share of the card's height. The edge
# is the outline's top plus its width over the card's shape, not the box's bottom: the box can run on
# into the card underneath. Measured over the owner's stock: the two lines of a card underneath sit
# 0.066 and 0.093 below, and about one top card's line in twenty sits below 0.05 and is not read.
BELOW_CARD = 0.05
# How far outside the outline's sides a line's middle may sit, in fractions of the frame.
BESIDE_CARD = 0.02

# A printed name is short. A longer line is rules text.
NAME_CHARS = 40
NAME_LINES = 40

# `192/219`, or a rune's `R02a`. The digits of a rune are read as letters now and then.
_NUMBER = re.compile(r"(?<![A-Za-z0-9])(?:(\d{1,3}[a-z*]?)\s?/\s?(\d{2,3})|R\s?([0-9OolI]{2}[a-c]?))")
_DIGITS = str.maketrans("OolI", "0011")
# Small print comes back with a Cyrillic letter in a Latin word.
_LATIN = str.maketrans("\u0430\u043e", "ao")

_helper_failed = False


def _unread(photo) -> dict:
    return {"path": str(photo), "failed": True, "roi": 0.0, "texts": []}


def _helper() -> Optional[Path]:
    """The compiled reader, built once for this source into `.serve/`. None where it cannot be."""
    global _helper_failed
    built = REPO_ROOT / ".serve" / f"printread-{hashlib.sha256(SOURCE.read_bytes()).hexdigest()[:12]}"
    if built.is_file():
        return built
    compiler = shutil.which("swiftc")
    if compiler is None or _helper_failed:
        return None
    built.parent.mkdir(parents=True, exist_ok=True)
    scratch = built.with_name(f"{built.name}.{os.getpid()}.tmp")
    try:
        subprocess.run(  # noqa: S603
            [compiler, "-O", str(SOURCE), "-o", str(scratch)],
            check=True, capture_output=True, timeout=COMPILE_TIMEOUT_SECONDS,
        )
        os.replace(scratch, built)
    except (OSError, subprocess.SubprocessError) as exc:
        _helper_failed = True
        print(f"printread: the reader did not compile ({exc}); no print is read", file=sys.stderr)
        return None
    return built


def recognize(photos: Sequence) -> List[dict]:
    """The reader's own row for each of `photos`, in order: `{path, failed, roi, texts}`. Several
    photographs go in one call, and the reader takes them side by side. Only macOS can read; anywhere
    else, and on any fault, each row says `failed`."""
    if sys.platform != "darwin" or not photos:
        return [_unread(p) for p in photos]
    said: Dict[str, dict] = {}
    try:
        helper = _helper()
        if helper is not None:
            done = subprocess.run(  # noqa: S603
                [str(helper)], input="".join(f"{p}\n" for p in photos), capture_output=True, text=True,
                timeout=READ_TIMEOUT_SECONDS + READ_SECONDS_PER_PHOTO * len(photos), check=True,
            )
            for line in done.stdout.splitlines():
                row = json.loads(line)
                said[row["path"]] = row
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
        print(f"printread: the reader stopped ({type(exc).__name__}); no print is read", file=sys.stderr)
    return [said.get(str(p)) or _unread(p) for p in photos]


def _code_pattern(codes) -> "re.Pattern":
    return re.compile(rf"(?<![A-Za-z])({'|'.join(map(re.escape, codes))})(?![A-Za-z])")


def _outline(photo, aspect: float):
    """`(on_card, runs_up)`: whether a line of the lower `roi` of the frame lies on the top card, and
    whether it runs up the frame and not across it. None where there is no outline to trust, or the
    outline lies sideways."""
    try:
        if images._exif_tagged(photo):
            return None  # the reader and the outline would not see one frame
        box = images.card_box_found(photo, aspect)  # the free reader's own box, where it read this photo
        if box is None:
            return None
        with images.Image.open(photo) as opened:
            width, height = opened.size
    except (geometry.GeometryError, images.ImageError, OSError, ValueError):
        return None
    across, down = (box.right - box.left) * width, (box.bottom - box.top) * height
    if across <= 0 or across > down:
        return None
    # The outline is in the frame turned by its angle: a line's middle is turned the same way.
    turn = math.radians(box.angle)
    cos, sin = math.cos(turn), math.sin(turn)
    canvas_w = width * abs(cos) + height * abs(sin)
    canvas_h = width * abs(sin) + height * abs(cos)
    card_height = across / aspect

    def on_card(line: dict, roi: float) -> bool:
        x = (line["x"] + line["w"] / 2) * width - width / 2
        y = (1 - roi * line["y"]) * height - height / 2
        turned_x = x * cos + y * sin + canvas_w / 2
        turned_y = -x * sin + y * cos + canvas_h / 2
        above_bottom = (box.top * canvas_h + card_height - turned_y) / card_height
        return (
            -BELOW_CARD <= above_bottom <= 1.0
            and box.left - BESIDE_CARD <= turned_x / canvas_w <= box.right + BESIDE_CARD
        )

    def runs_up(line: dict, roi: float) -> bool:
        return line["h"] * roi * height > line["w"] * width

    return on_card, runs_up


def _parse(photo, row: dict, game: str) -> Optional[dict]:
    """One photograph's print, `{"code", "number", "names"}`, or None."""
    entry = games.get(game)
    codes = _code_pattern(entry["set_aliases"])
    if row.get("failed"):
        return None
    lines = [dict(line, t=str(line["t"]).translate(_LATIN)) for line in row.get("texts") or ()]
    if not any(codes.search(line["t"]) for line in lines):
        return None  # no code anywhere: the card outline is not worth finding
    outline = _outline(photo, entry.get("card_aspect") or geometry.CARD_ASPECT)
    if outline is None:
        return None
    on_card, runs_up = outline
    seen_codes, numbers, others, bottom = set(), set(), [], 0.0
    for line in lines:
        if not on_card(line, row["roi"]):
            continue
        found = codes.search(line["t"])
        if found is None:
            if len(line["t"]) <= NAME_CHARS:
                others.append(line)
            continue
        if runs_up(line, row["roi"]):
            return None  # a sideways card, which the outline does not always show
        seen_codes.add(found[1])
        bottom = max(bottom, line["y"])
        number = _NUMBER.search(line["t"], found.end())
        if number:
            numbers.add(f"{number[1]}/{number[2]}" if number[1] else "R" + number[3].translate(_DIGITS))
    if len(seen_codes) != 1 or len(numbers) != 1:
        return None
    # The number is the lowest print on a card: a line below it is a card underneath, and no name.
    names = [line["t"] for line in others if line["y"] > bottom]
    return {"code": seen_codes.pop(), "number": numbers.pop(), "names": names[:NAME_LINES]}


def read(cards: Sequence[Tuple[object, str]]) -> List[Optional[dict]]:
    """The print of each `(photograph, game)`, in order, or None where it is not read. A game with no
    `print_read` line is never read. Run it outside any store lock."""
    out: List[Optional[dict]] = [None] * len(cards)
    wanted = [i for i, (_photo, game) in enumerate(cards) if game in games.keys() and games.get(game).get("print_read")]  # noqa: SIM118
    if not wanted:
        return out
    rows = recognize([cards[i][0] for i in wanted])
    with ThreadPoolExecutor(max_workers=4) as pool:
        parsed = pool.map(lambda pair: _parse(cards[pair[0]][0], pair[1], cards[pair[0]][1]), zip(wanted, rows))
        for i, said in zip(wanted, parsed):
            out[i] = said
    return out
