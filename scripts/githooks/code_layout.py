#!/usr/bin/env python3
"""The printed code-card layout: the one pattern both opsec hooks use.

`scripts/githooks/pre-commit` reads it over the staged diff. `scripts/guard-opsec.sh` reads it
over a write, with `narrow=True`. `make hooks` copies this file beside the armed pre-commit, so
it imports nothing from the repo.

The layout is four alphanumeric groups of length three, four, three, three. It is described and
never spelled, so that this file cannot match its own rule.

  - Joined by hyphens, en dashes or em dashes: any case, with a digit in at least one group.
  - Joined by hyphens or dashes, in capitals: refused with no digit too, and also inside a
    longer chain. With no digit, a match that an ASCII capital touches is part of a longer
    word and passes.
  - Joined by spaces, in capitals: at least one word that mixes letters and digits and is not
    a name (one or two letters and a number: a record id, a set code, a file format).
  - Joined by spaces, in lowercase or mixed case: at least two words that mix letters and
    digits, one of them not a name. A match whose letters are all SVG path commands passes.

In both spaced shapes a number with its unit or suffix, or a size written as two numbers
around an x, is not a word that mixes letters and digits, and a number on its own is not one.

The `narrow` form is the write hook's: the match stands alone, mixes letters and digits, and
has no group of one repeated character, so prose about the layout stays writable. To stand
alone is to touch no letter, digit or hyphen. An en or em dash may touch it.

LEFT OUT ON PURPOSE, because ordinary text has the same shape: no separator at all
(identifiers), lowercase or mixed case with no digit joined by hyphens or dashes, and, of the
codes joined by spaces, about 9% in capitals, 20% in lowercase and half in mixed case.
"""

import json
import re
import sys

SIZES = (3, 4, 3, 3)
# Escaped, because every use is inside a character class.
DASHES = "\\-\u2013\u2014"
DASH = "[%s]" % DASHES
SPACE = "[ \t\u00a0]+"
# A number with its unit or suffix, as CSS and prose write them, or a size around an x.
UNIT = re.compile(
    "[0-9]+(?:px|em|rem|ex|ch|lh|vw|vh|dvh|dvw|svh|svw|lvh|lvw|pt|pc|fr|deg"
    "|mm|cm|m|km|mp|in|ft|mg|g|kg|lb|oz|ml|l|bit|kb|mb|gb|tb|hz|khz|mhz|ghz|v|w|kw|fps"
    "|am|pm|ms|s|sec|min|h|hr|hrs|d|yr|st|nd|rd|th|xx|k|p|x[0-9]*)",
    re.IGNORECASE,
)
# One or two letters and a number: a record id, a set code, or a name such as a file format.
NAME = re.compile("[A-Za-z]{1,2}[0-9]+")
SVG_COMMANDS = frozenset("MmZzLlHhVvCcSsQqTtAa")


def _body(char, separator):
    return separator.join("(%s{%d})" % (char, size) for size in SIZES)


def _has_digit(group):
    return any(c.isdigit() for c in group)


def _has_letter(group):
    return any(c.isalpha() for c in group)


def _dashed(groups):
    return any(_has_digit(g) for g in groups)


def _mixed_words(groups):
    """The groups that mix letters and digits, less each number with its unit."""
    return [
        g for g in groups if _has_digit(g) and _has_letter(g) and not UNIT.fullmatch(g)
    ]


def _spaced_capitals(groups):
    return any(not NAME.fullmatch(g) for g in _mixed_words(groups))


def _spaced_any_case(groups):
    if all(c in SVG_COMMANDS for c in "".join(groups) if c.isalpha()):
        return False
    words = _mixed_words(groups)
    return len(words) >= 2 and not all(NAME.fullmatch(g) for g in words)


SHAPES = (
    ("[A-Za-z0-9]", DASH, _dashed),
    ("[A-Z0-9]", SPACE, _spaced_capitals),
    ("[A-Za-z0-9]", SPACE, _spaced_any_case),
)

CAPITALS = re.compile("(?=%s)" % _body("[A-Z0-9]", DASH))
CAPITALS_RUN = re.compile("[A-Z0-9%s]+" % DASHES)
CAPITAL = re.compile("[A-Z]")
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
    # A hyphen puts a match inside a longer chain. An en or em dash is punctuation beside it.
    edge = "A-Za-z0-9" + ("\\-" if narrow else "")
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

    A run of only X and dashes is the placeholder. A window with no digit that a capital
    touches is part of a phrase written in capitals, and not the layout. A lowercase letter
    beside it, such as a plural s, does not make the word longer.
    """
    for run in CAPITALS_RUN.finditer(text):
        if PLACEHOLDER.fullmatch(run.group()):
            continue
        for match in CAPITALS.finditer(run.group()):
            groups = match.groups()
            start = run.start() + match.start()
            end = start + sum(SIZES) + len(SIZES) - 1
            cut = CAPITAL.search(text[max(start - 1, 0) : start] + text[end : end + 1])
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
