#!/usr/bin/env python3
"""`make token-literal-check` — a number typed in a stylesheet where a token belongs (D256).

`app/src/tokens.css` names the scales. A sheet that types the number draws the same pixel today
and silently diverges when the scale moves. `css-var-check.py` is the sibling in the other
direction: a `var()` pointed at nothing.

TWO KINDS OF FAMILY.

  Equal to a token, or off the scale: `font-size`, `letter-spacing`, spacing (padding, margin,
  gap, inset) and durations. A literal is compared only with the tokens of its own property, so
  `4px` under `padding` is never a radius. A spacing literal on no rung is its own family. The
  token values are read from `tokens.css` on every run.

  Any typed number: a weight, a layer, a ring (`outline`, its width and offset), a line height
  and a corner, also inside the `font` shorthand. Legal: 0, a corner of 50%, a line height of 1,
  and any keyword.

Never read as typed: what stands in `var()`, `calc()` or a color function, a string, and
everything inside `@font-face`. `tokens.css` is the definition and is not judged.

THE LIST (`scripts/token-literal-check.json`) holds one entry for each offending declaration:
file, family, then `<at-rule> <selector> { property: value }`, once for each copy and with no
line number. The check fails on an offense the list does not name and on an entry that matches no
offense. `scripts/only_shrinks.py` compares the list with the merge base, counted by family and
`property: typed value` over all sheets, so a renamed selector, a moved rule or a declaration
with one number fewer is no growth. `scripts/token-literal-check-pin.py --pin` writes the list;
this file never writes (D18).

`scripts/token-literal-allow.json` excuses a number that only looks like a token's, by file,
property and value, with a reason. An entry that matches nothing fails.

Stylesheets are read by `scripts/css-declarations.mjs`, so this needs node and app/node_modules.
TSX inline styles are counted and printed, never gated.
"""

from __future__ import annotations

import ast
import json
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Dict, Iterable, List, NamedTuple, Optional, Sequence, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

import only_shrinks  # noqa: E402  the one home of the only-shrinks rules (D280)

CSS_DIR = "app/src"
TS_DIR = "app/src"
TOKENS_FILE = "app/src/tokens.css"
SELF = "scripts/token-literal-check.py"
LIST = "scripts/token-literal-check.json"
LIST_FILE = ROOT / LIST
ALLOW_FILE = ROOT / "scripts" / "token-literal-allow.json"
READER = ROOT / "scripts" / "css-declarations.mjs"
EXCLUDED_TS = {"app/src/kit/markPalettes.ts"}  # generated (D102)

HATCH = "BANCHI_TOKEN_LITERALS"

# Every family, and what to write instead of the number. A LITERAL: the check reads this name
# from its own source at the merge base, so a family born on a branch may list its first
# offenses and a removed or renamed one allows no growth.
FAMILIES = {
    "fs": "a --bn-fs-* token",
    "tracking": "a --bn-tracking-* token",
    "spacing": "a --bn-<n> spacing token",
    "spacing-off-scale": "a rung of the spacing scale (docs/DESIGN.md, Spacing relations)",
    "duration": "a --bn-t-* token",
    "weight": "a --bn-w-* token",
    "lh": "a --bn-lh-* token",
    "layer": "a --bn-z-* token",
    "ring": "--bn-ring-w or --bn-ring-gap",
    "radius": "a --bn-r* token",
}

# ------------------------------------------------------------------------- token families


class Family(NamedTuple):
    key: str
    name_re: "re.Pattern[str]"
    properties: Tuple[str, ...]
    unit: str  # "px", "em", "" (unitless), or "time"
    shorthand: bool  # up to 4 space-separated components (padding/margin/gap/inset/radius)


def _box_properties(base: str) -> Tuple[str, ...]:
    """`base` with every longhand CSS has for it: the four physical sides and the six logical
    ones."""
    sides = ("", "-top", "-right", "-bottom", "-left", "-inline", "-inline-start",
             "-inline-end", "-block", "-block-start", "-block-end")
    return tuple(base + side for side in sides)


SPACING_PROPERTIES: Tuple[str, ...] = (
    _box_properties("padding")
    + _box_properties("margin")
    + ("gap", "row-gap", "column-gap", "inset")
    + _box_properties("scroll-margin")
    + _box_properties("scroll-padding")
)

CORNER_PROPERTIES: Tuple[str, ...] = (
    "border-radius",
    "border-top-left-radius", "border-top-right-radius",
    "border-bottom-left-radius", "border-bottom-right-radius",
    "border-start-start-radius", "border-start-end-radius",
    "border-end-start-radius", "border-end-end-radius",
)

# `lh` and `radius` judge every number in a stylesheet (TYPED_PROPERTIES below). Their token
# patterns stay here for the TSX count alone.
PROPERTY_FAMILIES: Tuple[Family, ...] = (
    Family("fs", re.compile(r"^--bn-fs-[a-z0-9]+$"), ("font-size",), "px", False),
    Family("lh", re.compile(r"^--bn-lh-[a-z]+$"), ("line-height",), "", False),
    Family("tracking", re.compile(r"^--bn-tracking-[a-z]+$"), ("letter-spacing",), "em", False),
    Family(
        "spacing",
        re.compile(r"^--bn-(?:[1-9]|10|0-5|0-75|1-5)$"),
        SPACING_PROPERTIES,
        "px",
        True,
    ),
    Family("radius", re.compile(r"^--bn-r(?:-[a-z0-9-]+)?$"), CORNER_PROPERTIES, "px", True),
    Family(
        "duration",
        re.compile(r"^--bn-t(?:-[a-z]+)*$"),
        ("transition", "transition-duration", "transition-delay",
         "animation", "animation-duration", "animation-delay"),
        "time",
        False,
    ),
)

_FAMILY_BY_PROPERTY: Dict[str, Family] = {
    prop: family for family in PROPERTY_FAMILIES for prop in family.properties
}

# Property -> the family of a typed number there. `font` holds two, told apart by position.
TYPED_PROPERTIES: Dict[str, str] = {
    "font-weight": "weight",
    "font": "weight",
    "z-index": "layer",
    "outline": "ring",
    "outline-width": "ring",
    "outline-offset": "ring",
    "line-height": "lh",
    **{prop: "radius" for prop in CORNER_PROPERTIES},
}

OFF_SCALE = "spacing-off-scale"


class TokenDef(NamedTuple):
    name: str
    value: str


FamilyTokens = Dict[str, List[TokenDef]]


def build_family_tokens(tokens: Dict[str, str]) -> FamilyTokens:
    """{family key: [TokenDef, ...]} for every token whose name matches the family's pattern."""
    return {
        family.key: [TokenDef(n, v) for n, v in tokens.items() if family.name_re.match(n)]
        for family in PROPERTY_FAMILIES
    }


# ------------------------------------------------------------------------- values


_NUM = r"[-+]?(?:\d+\.\d+|\.\d+|\d+)"
_NUMBER_RE = re.compile(r"(" + _NUM + r"(?:e[-+]?\d+)?)([a-z]*|%)", re.IGNORECASE)
_CALL_RE = re.compile(r"-?-?[A-Za-z_][A-Za-z0-9_-]*\(")
_IMPORTANT_RE = re.compile(r"!\s*important\s*$", re.IGNORECASE)
_DURATION_TOKEN_RE = re.compile(r"(?<![\w.])(" + _NUM + r")(ms|s)\b", re.IGNORECASE)

# What a number inside is no typed value: a reference, an expression, an address or a color.
_EXPRESSIONS = ("var", "calc", "-webkit-calc", "-moz-calc")
_OPAQUE = _EXPRESSIONS + (
    "env", "url", "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch",
    "color", "color-mix", "light-dark",
)


def _number(word: str) -> Optional[Tuple[float, str]]:
    m = _NUMBER_RE.fullmatch(word)
    return (float(m.group(1)), m.group(2).lower()) if m else None


def _spelled(number: Tuple[float, str]) -> str:
    """One spelling of a number, so `.5px` and `0.50PX` are the same typed value."""
    return f"{number[0]:g}{number[1]}"


def _string_end(value: str, start: int) -> int:
    quote, i = value[start], start + 1
    while i < len(value):
        if value[i] == "\\":
            i += 2
            continue
        if value[i] == quote:
            return i + 1
        i += 1
    return len(value)


def _mask(value: str, functions: Sequence[str]) -> str:
    """`value` with each string and each whole call of `functions` replaced by one word. Any
    other call (`min()`, `clamp()`) stays, so its numbers are read."""
    out: List[str] = []
    i = 0
    while i < len(value):
        if value[i] in "\"'":
            i = _string_end(value, i)
            out.append("_STR_")
            continue
        call = _CALL_RE.match(value, i)
        if call and not (i and (value[i - 1].isalnum() or value[i - 1] in "-_")):
            if call.group(0)[:-1].lower() not in functions:
                out.append(call.group(0))
                i = call.end()
                continue
            depth, i = 1, call.end()
            while i < len(value) and depth:
                if value[i] in "\"'":
                    i = _string_end(value, i)
                    continue
                depth += {"(": 1, ")": -1}.get(value[i], 0)
                i += 1
            out.append("_CALL_")
            continue
        out.append(value[i])
        i += 1
    return "".join(out)


def _typed(family: str, number: Tuple[float, str]) -> bool:
    """Whether this number, in this family, is one a sheet may not type."""
    if number[0] == 0:
        return False
    if family == "radius" and number == (50, "%"):
        return False
    return not (family == "lh" and number == (1, ""))


def _typed_numbers(prop: str, value: str) -> List[Tuple[str, str]]:
    words = re.findall(r"[(),/]|[^\s(),/]+", _mask(value, _OPAQUE))
    found: List[Tuple[str, str]] = []
    depth, after_slash = 0, False
    for word in words:
        family = TYPED_PROPERTIES[prop]
        number = _number(word)
        if prop == "font":
            # `[weight] size[/line-height] family, ...`: a bare number is the weight, the number
            # after the slash is the line height, and the rest past a comma names families.
            if word == "," and depth == 0:
                break
            if after_slash:
                family = "lh"
            elif number is not None and number[1]:
                number = None
        depth += {"(": 1, ")": -1}.get(word, 0)
        after_slash = word == "/"
        if number is not None and _typed(family, number):
            found.append((family, _spelled(number)))
    return found


def _token_value(family: Family, text: str) -> Optional[float]:
    number = _number(text.strip())
    if number is None:
        return None
    if family.unit == "time":
        return {"ms": number[0], "s": number[0] * 1000.0}.get(number[1])
    return number[0] if number[1] == family.unit else None


def _match_token(family: Family, value: float, tokens: Sequence[TokenDef]) -> Optional[str]:
    for token in tokens:
        if _token_value(family, token.value) == value:
            return token.name
    return None


def literals(prop: str, value: str, family_tokens: FamilyTokens) -> List[Tuple[str, str]]:
    """`(family, typed value)` for each offending number of one declaration. The scan and the
    merge-base comparison both read a declaration through this."""
    prop = prop.lower()
    value = _IMPORTANT_RE.sub("", value).strip()
    if prop in TYPED_PROPERTIES:
        return _typed_numbers(prop, value)
    family = _FAMILY_BY_PROPERTY.get(prop)
    tokens = family_tokens.get(family.key, []) if family else []
    if family is None or not tokens:
        return []
    masked = _mask(value, _EXPRESSIONS)
    found: List[Tuple[str, str]] = []
    if family.unit == "time":
        for m in _DURATION_TOKEN_RE.finditer(masked):
            ms = float(m.group(1)) * (1 if m.group(2).lower() == "ms" else 1000.0)
            if _match_token(family, ms, tokens):
                found.append((family.key, _spelled((float(m.group(1)), m.group(2).lower()))))
        return found
    components = [part for half in masked.split("/") for part in half.split()] \
        if family.shorthand else [masked.strip()]
    for component in components:
        number = _number(component)
        if number is None or number[1] != family.unit:
            continue
        if _match_token(family, number[0], tokens):
            found.append((family.key, _spelled(number)))
        elif family.key == "spacing" and number[0] != 0 \
                and not _match_token(family, abs(number[0]), tokens):
            # A negative offset whose size is a rung (`-4px`) is on the scale.
            found.append((OFF_SCALE, _spelled(number)))
    return found


# ------------------------------------------------------------------------- allow-list


class AllowEntry(NamedTuple):
    file: str
    property: str
    value: str
    reason: str


def load_allow_list() -> List[AllowEntry]:
    if not ALLOW_FILE.exists():
        return []
    data = json.loads(ALLOW_FILE.read_text(encoding="utf-8"))
    return [AllowEntry(e["file"], e["property"], e["value"], e["reason"])
            for e in data.get("entries", [])]


def _allow_key(entry: AllowEntry) -> Tuple[str, str, str]:
    number = _number(entry.value)
    return (entry.file, entry.property, _spelled(number) if number else entry.value)


# ------------------------------------------------------------------------- the scan


class Offense(NamedTuple):
    path: str
    line: int
    family: str
    entry: str  # `<at-rule> <selector> { property: value }`
    typed: Tuple[str, ...]


class Scan(NamedTuple):
    offenses: List[Offense]
    family_tokens: FamilyTokens
    stale_allow: List[AllowEntry]
    allowed: Set[Tuple[str, str, str]]
    sheets: int
    tsx_count: int
    ts_files: int


class Unreadable(Exception):
    """A stylesheet could not be read, so nothing was checked."""


def files(base_dir: str, suffixes: Sequence[str]) -> Iterable[str]:
    base = ROOT / base_dir
    if not base.is_dir():
        return
    for path in sorted(base.rglob("*")):
        if path.suffix in suffixes and path.is_file():
            yield path.relative_to(ROOT).as_posix()


def read_declarations(paths: Sequence[str]) -> List[dict]:
    if not paths:
        return []
    try:
        done = subprocess.run(["node", str(READER), *paths], cwd=ROOT,
                              capture_output=True, text=True, check=False)
    except OSError as exc:
        raise Unreadable(f"node could not run ({exc})") from exc
    if done.returncode:
        said = [ln.strip() for ln in done.stderr.splitlines() if "css-declarations:" in ln]
        raise Unreadable("\n".join(said) or done.stderr.strip())
    return json.loads(done.stdout)


def _entry(decl: dict) -> str:
    where = " ".join([*decl["atRules"], decl["selector"]]).strip()
    value = " ".join(decl["value"].split()) + (" !important" if decl["important"] else "")
    return f"{where} {{ {decl['property'].lower()}: {value} }}"


def scan() -> Scan:
    sheets = list(files(CSS_DIR, (".css",)))
    declarations = read_declarations(sheets)

    # The light `:root` alone: the families compared by value are the same in every theme.
    tokens: Dict[str, str] = {}
    for decl in declarations:
        if decl["file"] == TOKENS_FILE and decl["selector"] == ":root" and not decl["atRules"] \
                and decl["property"].startswith("--"):
            tokens.setdefault(decl["property"], decl["value"].strip())
    family_tokens = build_family_tokens(tokens)

    allow = load_allow_list()
    allowed = {_allow_key(a) for a in allow}
    used: Set[Tuple[str, str, str]] = set()
    offenses: List[Offense] = []
    for decl in declarations:
        path = decl["file"]
        if path == TOKENS_FILE or any(a.lower() == "@font-face" for a in decl["atRules"]):
            continue
        prop = decl["property"].lower()
        by_family: Dict[str, List[str]] = {}
        for family, typed in literals(prop, decl["value"], family_tokens):
            if (path, prop, typed) in allowed:
                used.add((path, prop, typed))
                continue
            by_family.setdefault(family, []).append(typed)
        for family, found in by_family.items():
            offenses.append(Offense(path, decl["line"], family, _entry(decl), tuple(found)))

    tsx_count = 0
    ts_files = 0
    for rel in files(TS_DIR, (".ts", ".tsx")):
        if rel in EXCLUDED_TS:
            continue
        ts_files += 1
        cleaned = strip_ts_comments((ROOT / rel).read_text(encoding="utf-8"))
        tsx_count += tsx_measurement(cleaned, family_tokens)

    return Scan(offenses, family_tokens, [a for a in allow if _allow_key(a) not in used],
                allowed, len(sheets), tsx_count, ts_files)


# ------------------------------------------------------------------------- TSX measurement (info only)

_TSX_STYLE_PROP_RE = re.compile(
    r"\b(fontSize|lineHeight|letterSpacing|padding[A-Za-z]*|margin[A-Za-z]*|"
    r"rowGap|columnGap|gap|inset|borderRadius|border[A-Za-z]*Radius|"
    r"transitionDuration|transitionDelay|animationDuration|animationDelay)\s*:\s*"
    r"(['\"]?)(-?\d+(?:\.\d+)?)(px|ms|s|em)?\2"
)

_TSX_TO_CSS_PROP = {
    "fontSize": "font-size", "lineHeight": "line-height", "letterSpacing": "letter-spacing",
    "rowGap": "row-gap", "columnGap": "column-gap", "gap": "gap", "inset": "inset",
    "borderRadius": "border-radius",
    "transitionDuration": "transition-duration", "transitionDelay": "transition-delay",
    "animationDuration": "animation-duration", "animationDelay": "animation-delay",
}


def _camel_to_css_prop(name: str) -> Optional[str]:
    if name in _TSX_TO_CSS_PROP:
        return _TSX_TO_CSS_PROP[name]
    if name.startswith("padding"):
        return "padding"
    if name.startswith("margin"):
        return "margin"
    if name.endswith("Radius"):
        return "border-radius"
    return None


def tsx_measurement(cleaned: str, family_tokens: FamilyTokens) -> int:
    """A count of `style={{ fontSize: 22 }}` and the like that equal a token. A unitless number
    reads as px where the family is px. A computed value is not seen."""
    count = 0
    for m in _TSX_STYLE_PROP_RE.finditer(cleaned):
        prop = _camel_to_css_prop(m.group(1))
        family = _FAMILY_BY_PROPERTY.get(prop) if prop else None
        if family is None:
            continue
        num, unit = float(m.group(3)), m.group(4)
        if family.unit == "time":
            value: Optional[float] = num * (1000.0 if unit == "s" else 1) \
                if unit in (None, "ms", "s") else None
        elif family.unit == "px":
            value = num if unit in (None, "px") else None
        elif family.unit == "em":
            value = num if unit == "em" else None
        else:
            value = num if unit is None else None
        if value is not None and _match_token(family, value, family_tokens.get(family.key, [])):
            count += 1
    return count


def strip_ts_comments(source: str) -> str:
    """Line and block comments only, not string-aware: this feeds the count alone."""
    out = re.sub(r"//[^\n]*", "", source)
    return re.sub(r"/\*.*?\*/", "", out, flags=re.DOTALL)


# ------------------------------------------------------------------------- the list


Key = Tuple[str, str, str]  # (file, family, entry)

_ENTRY_RE = re.compile(r"^.*\{ ([^\s:{}]+): (.*) \}$", re.DOTALL)


def list_document(offenses: Sequence[Offense]) -> dict:
    by_file: Dict[str, Dict[str, List[str]]] = {}
    for offense in sorted(offenses, key=lambda o: (o.path, o.family, o.entry)):
        by_file.setdefault(offense.path, {}).setdefault(offense.family, []).append(offense.entry)
    return {"offenses": by_file}


def list_entries(document: object) -> Optional["Counter[Key]"]:
    """The entries of a list document, or None where it is not one."""
    if not isinstance(document, dict) or not isinstance(document.get("offenses"), dict):
        return None
    return Counter(
        (path, family, entry)
        for path, families in document["offenses"].items()
        for family, entries in families.items()
        for entry in entries
    )


def _identities(entries: "Counter[Key]", held: Scan) -> List[Tuple[str, str]]:
    """What growth counts: `(family, "property: typed value")`, over all sheets."""
    out: List[Tuple[str, str]] = []
    for (path, family, entry), copies in entries.items():
        m = _ENTRY_RE.match(entry)
        if not m:
            continue
        prop = m.group(1)
        out += [(family, f"{prop}: {typed}")
                for found, typed in literals(prop, m.group(2), held.family_tokens)
                if found == family and (path, prop, typed) not in held.allowed] * copies
    return out


def _families_in(source: Optional[str]) -> Optional[Set[str]]:
    """The keys of FAMILIES in this check's source at another commit, or None."""
    try:
        for node in ast.parse(source or "").body:
            if isinstance(node, ast.Assign) and any(
                    isinstance(t, ast.Name) and t.id == "FAMILIES" for t in node.targets):
                return set(ast.literal_eval(node.value))
    except (SyntaxError, ValueError):
        pass
    return None


def growth_against_base(listed: "Counter[Key]", held: Scan) -> Tuple[list, Optional[str]]:
    """`(refused growth, why nothing could be compared)`."""
    document, where, _base, at_base = only_shrinks.list_at_merge_base(LIST, ROOT, also=[SELF])
    if document is None:
        return [], where
    before = list_entries(document)
    if before is None:
        return [], f"{LIST} at the merge-base {where} holds no entries, so this branch gives the list its birth"
    refused, _allowed = only_shrinks.growth(
        _identities(before, held), _identities(listed, held),
        _families_in(at_base.get(SELF)), set(FAMILIES))
    return refused, None


# ------------------------------------------------------------------------- the check


def main(argv: Sequence[str]) -> int:
    if os.environ.get(HATCH) == "off":
        print(f"token-literal-check: skipped ({HATCH}=off).")
        return 0

    try:
        held = scan()
    except Unreadable as exc:
        print(f"token-literal-check: nothing was checked.\n{exc}")
        return 1

    try:
        document = json.loads(LIST_FILE.read_text(encoding="utf-8")) if LIST_FILE.exists() else {}
    except ValueError as exc:
        print(f"token-literal-check: {LIST} is not JSON ({exc}).")
        return 1
    listed = list_entries(document) or Counter()

    now: "Counter[Key]" = Counter((o.path, o.family, o.entry) for o in held.offenses)
    unnamed = now - listed
    gone = listed - now
    refused, not_compared = growth_against_base(listed, held)

    if not_compared:
        print(f"token-literal-check: growth not compared: {not_compared}.")

    if unnamed:
        print(f"token-literal-check: a typed number that {LIST} does not name. Write the token "
              "in the stylesheet.\n")
        left = Counter(unnamed)
        # The last copies in source order: an added one stands there more often than not.
        shown = []
        for offense in reversed(held.offenses):
            key = (offense.path, offense.family, offense.entry)
            if left[key]:
                left[key] -= 1
                shown.append(offense)
        for o in reversed(shown):
            print(f"  {o.path}:{o.line}  [{o.family}]  {o.entry}\n"
                  f"      typed {', '.join(o.typed)}: write {FAMILIES[o.family]}")
        print()

    if gone:
        print(f"token-literal-check: an entry of {LIST} matches no offense. A fixed offense "
              "leaves the list with it: `python3 scripts/token-literal-check-pin.py --pin`.\n")
        for (path, family, entry), copies in sorted(gone.items()):
            print(f"  {path}  [{family}]  {entry}" + (f"  (x{copies})" if copies > 1 else ""))
        print()

    if refused:
        print(f"token-literal-check: {LIST} holds more than it did at the merge-base. It only "
              "shrinks: write the token in the stylesheet, then take the entry out.\n")
        for g in refused:
            holders = sorted({o.path for o in held.offenses if o.family == g.rule
                              and any(f"{_ENTRY_RE.match(o.entry).group(1)}: {t}" == g.identity
                                      for t in o.typed)})
            print(f"  [{g.rule}]  {g.identity}  (+{g.extra})  in {', '.join(holders)}")
        print()

    if held.stale_allow:
        print("token-literal-check: the allow-list has an entry that matches no typed number. "
              "Fix it or remove it.\n")
        for a in held.stale_allow:
            print(f"  {a.file}  {a.property}: {a.value}  ({a.reason})")
        print()

    if unnamed or gone or refused or held.stale_allow:
        print("Bypass: owner-only: ask the owner to run this command.")
        return 1

    print(
        f"token-literal-check: {held.sheets} stylesheet(s), {len(held.offenses)} listed "
        f"offense(s), 0 unnamed. TSX inline-style literals measured (never gated): "
        f"{held.tsx_count} over {held.ts_files} TS/TSX file(s)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
