#!/usr/bin/env python3
"""The printed code-card layout: the one pattern both opsec hooks use.

`scripts/githooks/pre-commit` reads it over the staged diff. `scripts/guard-opsec.sh` reads it
over a write, with `narrow=True`. `make hooks` copies this file beside the armed pre-commit, so
it imports nothing from the repo.

The layout is four alphanumeric groups of length three, four, three, three. It is described and
never spelled, so that this file cannot match its own rule.

  - Joined by hyphens, en dashes or em dashes: any case, with a digit in at least one group.
  - Joined by hyphens or dashes, in capitals: refused with no digit too, and also inside a
    longer chain.
  - Joined by spaces, in capitals: a letter somewhere, and a digit in a group that is not a
    record id (one letter and two digits), so a sentence in capitals that cites one passes.
  - Joined by spaces, in lowercase: at least three groups that mix letters and digits, because
    sizes in a sentence about CSS give two.

The `narrow` form is the write hook's: the match stands alone, mixes letters and digits, and
has no group of one repeated character, so prose about the layout stays writable.

LEFT OUT ON PURPOSE, because ordinary text in this repo has the same shape: no separator at
all (identifiers), and mixed case joined by spaces (SVG path data).
"""

import json
import re
import sys

SIZES = (3, 4, 3, 3)
# Escaped, because every use is inside a character class.
DASHES = "\\-\u2013\u2014"
DASH = "[%s]" % DASHES
SPACE = "[ \t\u00a0]+"


def _body(char, separator):
    return separator.join("(%s{%d})" % (char, size) for size in SIZES)


def _has_digit(group):
    return any(c.isdigit() for c in group)


def _has_letter(group):
    return any(c.isalpha() for c in group)


def _dashed(groups):
    return any(_has_digit(g) for g in groups)


def _spaced_capitals(groups):
    record_id = re.compile("[A-Z][0-9]{2}")
    return any(_has_letter(g) for g in groups) and any(
        _has_digit(g) and not record_id.fullmatch(g) for g in groups
    )


def _spaced_lowercase(groups):
    return sum(_has_digit(g) and _has_letter(g) for g in groups) >= 3


SHAPES = (
    ("[A-Za-z0-9]", DASH, _dashed),
    ("[A-Z0-9]", SPACE, _spaced_capitals),
    ("[a-z0-9]", SPACE, _spaced_lowercase),
)

CAPITALS = re.compile("(?=%s)" % _body("[A-Z0-9]", DASH))
CAPITALS_RUN = re.compile("[A-Z0-9%s]+" % DASHES)
PLACEHOLDER = re.compile("[X%s]+" % DASHES)


def _narrow_keeps(groups):
    joined = "".join(groups)
    return (
        _has_digit(joined)
        and _has_letter(joined)
        and not any(len(set(g)) == 1 for g in groups)
    )


def find(text, narrow=False):
    """The groups of the first match in one line or one write, or None."""
    edge = "A-Za-z0-9" + (DASHES if narrow else "")
    for char, separator, accepts in SHAPES:
        # The lookahead tries every start, so a rejected window cannot hide the next one.
        shape = re.compile("(?<![%s])(?=%s(?![%s]))" % (edge, _body(char, separator), edge))
        for match in shape.finditer(text):
            groups = match.groups()
            if accepts(groups) and (not narrow or _narrow_keeps(groups)):
                return groups
    return None if narrow else _find_capitals(text)


def _find_capitals(text):
    """Capitals joined by hyphens or dashes, anywhere in a longer chain.

    A run of only X and dashes is the placeholder. A window with no digit that cuts into a
    longer word is a phrase written in capitals, and not the layout.
    """
    for run in CAPITALS_RUN.finditer(text):
        if PLACEHOLDER.fullmatch(run.group()):
            continue
        for match in CAPITALS.finditer(run.group()):
            groups = match.groups()
            start = run.start() + match.start()
            end = start + sum(SIZES) + len(SIZES) - 1
            cut = text[max(start - 1, 0) : start].isalpha() or text[end : end + 1].isalpha()
            if _dashed(groups) or not cut:
                return groups


def added_lines(diff):
    """The added lines of a `git diff`, without their plus sign.

    A file header is told by where it stands, between `diff --git` and the first `@@`, and
    never by how it reads: an added line can read exactly like one.
    """
    header = False
    for line in diff.split("\n"):
        if line.startswith("diff --"):
            header = True
        elif line.startswith("@@"):
            header = False
        elif line.startswith("+") and not header:
            yield line[1:]


def main(argv):
    raw = sys.stdin.buffer.read().decode("utf-8", errors="replace")
    if argv == ["diff"]:
        # Exit 3 is a match. Any exit but 0 and 3 means the check did not run.
        return 3 if any(find(line) for line in added_lines(raw)) else 0
    if argv == ["write"]:
        # A Claude Code tool payload. Prints a masked echo of a match, never the whole string.
        tool_input = json.loads(raw).get("tool_input", {})
        text = tool_input.get("content", "") or tool_input.get("new_string", "")
        groups = find(text, narrow=True) if isinstance(text, str) else None
        if groups:
            print(groups[0] + "-****-***-***")
        return 0
    return 64


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
