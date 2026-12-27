#!/usr/bin/env python3
"""The guard on `make token-literal-check`, run as a person runs it.

    python3 scripts/token-literal-check-selftest.py

Each case builds a throwaway repository that holds a copy of `scripts/`, the stylesheets the case
types as strings and a `tokens.css` of its own, then runs `token-literal-check-pin.py --pin` and
`token-literal-check.py` in it. It reads no stylesheet of this repository. `origin/main` in the
throwaway repository is its merge base, so a case can show what a list may and may not do there.
The check reads stylesheets with `postcss`, so `app/node_modules` must stand in this checkout.

Protects: A number typed where a token belongs is red in a stylesheet, and the list of those that stand only shrinks.
Governs: D256, D275, D280
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from harness.tests.home import run_folder  # noqa: E402  the one home of a run folder (test-temp-standard)

LIST = "scripts/token-literal-check.json"

TOKENS = """:root {
  --bn-fs-2xl: 22px;
  --bn-lh-tight: 1.1;
  --bn-tracking-caps: 0.06em;
  --bn-1: 4px;
  --bn-2: 8px;
  --bn-r-xs: 4px;
  --bn-t-draw: 480ms;
  --bn-w-strong: 600;
  --bn-ring-w: 2px;
  --bn-z-top: 90;
}
"""

SPACING = ["gap", "row-gap", "column-gap", "inset"] + [
    f"{base}{side}"
    for base in ("padding", "margin", "scroll-margin", "scroll-padding")
    for side in ("", "-top", "-right", "-bottom", "-left", "-inline", "-inline-start",
                 "-inline-end", "-block", "-block-start", "-block-end")
]

# The families the check had before: each keeps its own rule.
KEPT_OFFENSES = {
    **{f"sp-{p}": f"{p}: 4px;" for p in SPACING},
    **{f"du-{p}": f"{p}: opacity 480ms;" for p in ("transition", "animation")},
    **{f"du-{p}": f"{p}: 480ms;" for p in ("transition-duration", "transition-delay",
                                           "animation-duration", "animation-delay")},
    "fs": "font-size: 22px;",
    "fs-important": "font-size: 22px !important;",
    "fs-important-tight": "font-size: 22px!important;",
    "fs-upper": "font-size: 22PX;",
    "tracking": "letter-spacing: 0.06em;",
    "du-seconds": "transition: opacity 0.48s;",
    "du-dot": "transition: opacity .48s;",
    "du-upper": "transition: opacity 480MS;",
    "du-delay": "transition: opacity var(--bn-t-draw) ease 480ms;",
    "sp-second-slot": "padding: var(--bn-2) 8px;",
    "sp-off-scale": "padding: 5px;",
    "sp-off-scale-slot": "margin: var(--bn-2) 7px;",
}

KEPT_LEGAL = """
.a { font-size: var(--bn-fs-2xl); margin: 0; }
.b { font-size: var(--bn-nope, 22px); gap: var(--y, 5px); }
.c { padding: calc(4px + 1px); margin: -8px; }
.d { width: 4px; height: 5px; font-size: 15px; }
"""

NEW_OFFENSES = {
    "weight": "font-weight: 450;",
    "weight-as-token": "font-weight: 600;",
    "weight-important": "font-weight: 600 !important;",
    "font-weight": "font: 750 var(--bn-fs-2xl) var(--bn-font-ui);",
    "font-line-height": "font: var(--bn-w-strong) var(--bn-fs-2xl)/1.37 var(--bn-font-ui);",
    "layer": "z-index: 63;",
    "layer-below": "z-index: -1;",
    "outline": "outline: 3px solid var(--bn-accent);",
    "outline-width": "outline-width: 3px;",
    "outline-offset": "outline-offset: -3px;",
    "line-height": "line-height: 1.37;",
    "corner": "border-radius: 7px;",
    "corner-one-slot": "border-radius: var(--bn-r-xs) var(--bn-r-xs) 0 7px;",
    **{f"corner-{side}": f"border-{side}-radius: 7px;"
       for side in ("top-left", "top-right", "bottom-left", "bottom-right")},
}

NEW_LEGAL = """
/* don't type z-index: 9; or font-weight: 700; here */
@font-face { font-family: "Face 700"; font-weight: 100 900; line-height: 1.37; src: url("a//b.woff2"); }
.a { font-weight: var(--bn-w-strong); z-index: var(--bn-z-top); }
.b { font-weight: var(--bn-nope, 600); z-index: calc(var(--bn-z-top) + 1); }
.c { border-radius: 50%; line-height: 1; outline: none; }
.d { outline: 0; outline-offset: 0; z-index: 0; border-radius: 0; }
.e { font: inherit; line-height: inherit; font-weight: inherit; outline: transparent; }
.f { outline: var(--bn-ring-w) solid #123456; outline-offset: calc(-1 * var(--bn-ring-w)); }
.g { outline: var(--bn-ring-w) solid currentColor; outline-color: #222222; }
.h { font: var(--bn-w-strong) var(--bn-fs-2xl)/1 "Face 700", sans-serif; }
.i { border-radius: var(--bn-r-xs) var(--bn-r-xs) 0 0; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); }
.j { border: 1px solid; width: 7px; opacity: 0.5; flex: 1; order: 2; }
.k::after { content: "z-index: 9; font-weight: 700"; }
@keyframes spin { 0% { opacity: 0; } 50% { opacity: 1; } to { transform: rotate(360deg); } }
@supports (line-height: 1.37) { .l { color: red; } }
@media (max-width: 700px) { .m { .n { color: red } } }
"""


def one_per_file(declarations):
    return {f"app/src/{name}.css": f".x {{ {decl} }}\n" for name, decl in declarations.items()}


def strings(node, path=()):
    """Every string of the list, with the keys above it."""
    if isinstance(node, str):
        yield " ".join(path + (node,))
    elif isinstance(node, list):
        for item in node:
            yield from strings(item, path)
    elif isinstance(node, dict):
        for key, value in node.items():
            yield from strings(value, path + (key,))


class Repo:
    """One throwaway repository: this checkout's `scripts/`, the given sheets, and a merge base."""

    def __init__(self, folder: Path, sheets):
        self.root = folder
        # A git variable of the caller (a hook sets them) would point these commands elsewhere.
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith("GIT_") and k != "BANCHI_TOKEN_LITERALS"}
        self.env.update(GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.com",
                        GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.com",
                        GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        shutil.copytree(ROOT / "scripts", folder / "scripts", ignore=shutil.ignore_patterns(
            "__pycache__", "token-literal-check.json", "token-literal-allow.json"))
        (folder / "app/src").mkdir(parents=True)
        shutil.copy(ROOT / "app/package.json", folder / "app/package.json")
        if (ROOT / "app/node_modules").is_dir():
            (folder / "app/node_modules").symlink_to((ROOT / "app/node_modules").resolve())
        (folder / ".gitignore").write_text("app/node_modules\n__pycache__\n")
        self.write("app/src/tokens.css", TOKENS)
        for path, text in sheets.items():
            self.write(path, text)
        self.run("git", "init", "-q", check=True)
        self.commit_base()

    def write(self, path, text):
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(text, encoding="utf-8")

    def run(self, *cmd, check=False):
        done = subprocess.run(cmd, cwd=self.root, env=self.env, capture_output=True, text=True, timeout=120)
        if check and done.returncode:
            raise RuntimeError(f"{' '.join(cmd)}\n{done.stdout}{done.stderr}")
        return done.returncode, done.stdout + done.stderr

    def commit_base(self):
        """What stands now becomes `origin/main`."""
        self.run("git", "add", "-A", check=True)
        self.run("git", "commit", "-q", "--allow-empty", "-m", "base", check=True)
        self.run("git", "update-ref", "refs/remotes/origin/main", "HEAD", check=True)

    def pin(self):
        return self.run(sys.executable, "scripts/token-literal-check-pin.py", "--pin")

    def check(self):
        return self.run(sys.executable, "scripts/token-literal-check.py")

    def entries(self, needle):
        path = self.root / LIST
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        return [s for s in strings(data) if needle in s]


class CheckCase(unittest.TestCase):
    def repo(self, sheets=None) -> Repo:
        held = run_folder()
        folder = held.__enter__()
        self.addCleanup(held.__exit__, None, None, None)
        return Repo(folder, sheets or {})

    def assertGreen(self, repo, why):
        code, out = repo.check()
        self.assertEqual(code, 0, f"{why}\n{out[-3000:]}")

    def assertRed(self, repo, why, *named):
        code, out = repo.check()
        self.assertNotIn("Traceback", out, f"the check crashed: {why}")
        self.assertEqual(code, 1, f"{why}\n{out[-3000:]}")
        for text in named:
            self.assertIn(text, out, f"the refusal does not name {text}: {why}")

    def pinned(self, sheets) -> Repo:
        repo = self.repo(sheets)
        repo.pin()
        self.assertGreen(repo, "control: a list just written is not accepted")
        return repo

    def unnamed_offenses(self, sheets):
        repo = self.pinned({})
        for path, text in sheets.items():
            repo.write(path, text)
        code, out = repo.check()
        self.assertNotIn("Traceback", out, "the check crashed")
        return code, [path for path in sheets if path not in out]


class TheFamiliesItHad(CheckCase):
    def test_every_size_spacing_tracking_duration_and_off_scale_literal_is_red(self):
        code, missed = self.unnamed_offenses(one_per_file(KEPT_OFFENSES))
        self.assertEqual(missed, [], "a typed literal of a family the check had is not refused")
        self.assertEqual(code, 1)

    def test_a_token_a_fallback_a_calc_and_another_property_are_green(self):
        repo = self.pinned({})
        repo.write("app/src/legal.css", KEPT_LEGAL)
        self.assertGreen(repo, "a legal value of a family the check had is refused")


class TheTypedNumbers(CheckCase):
    def test_every_typed_weight_layer_ring_line_height_and_corner_is_red(self):
        code, missed = self.unnamed_offenses(one_per_file(NEW_OFFENSES))
        self.assertEqual(missed, [], "a typed number is not refused")
        self.assertEqual(code, 1)

    def test_a_new_layer_in_a_sheet_that_has_entries_is_red(self):
        repo = self.pinned({"app/src/Pricing.css": ".a { z-index: 5; }\n.b { font-size: 22px; }\n"})
        repo.write("app/src/Pricing.css",
                   ".a { z-index: 5; }\n.b { font-size: 22px; }\n.c { z-index: 63; }\n")
        self.assertRed(repo, "a z-index added beside listed ones is accepted", "app/src/Pricing.css", "63")

    def test_a_value_with_a_name_or_no_typed_number_is_green(self):
        repo = self.pinned({})
        repo.write("app/src/legal.css", NEW_LEGAL)
        repo.write("app/src/fonts.css", '@font-face { font-family: "F"; font-weight: 400 700; }\n')
        self.assertGreen(repo, "a legal value is refused")


class HowItReadsASheet(CheckCase):
    def test_a_last_declaration_with_no_semicolon_is_read(self):
        repo = self.pinned({})
        repo.write("app/src/Home.css", ".a { opacity: 0; font-size: 22px }\n")
        self.assertRed(repo, "a one-line rule's last declaration is not read", "app/src/Home.css")

    def test_a_declaration_inside_a_string_is_not_one(self):
        repo = self.pinned({})
        repo.write("app/src/a.css", '.a::after { content: "x; font-size: 22px; y"; }\n')
        self.assertGreen(repo, "text inside a string is read as a declaration")

    def test_a_comment_opener_inside_a_string_hides_nothing(self):
        repo = self.pinned({})
        repo.write("app/src/a.css",
                   '.a::after { content: "/*"; }\n.b { font-size: 22px; }\n.c::after { content: "*/"; }\n')
        self.assertRed(repo, "a comment opener in a string hides the next rule", "app/src/a.css")

    def test_postcss_is_a_named_dev_dependency_at_the_locked_version(self):
        package = json.loads((ROOT / "app/package.json").read_text(encoding="utf-8"))
        lock = json.loads((ROOT / "app/package-lock.json").read_text(encoding="utf-8"))
        named = package["devDependencies"].get("postcss", "")
        self.assertEqual(named.lstrip("^~"), lock["packages"]["node_modules/postcss"]["version"],
                         "app/package.json does not name postcss at the version the lock holds")


class TheList(CheckCase):
    def test_an_entry_names_file_at_rule_selector_and_declaration_and_no_line(self):
        sheet = "@media (max-width: 700px) {\n  .deep-one {\n    z-index: 63\n  }\n}\n"
        repo = self.pinned({"app/src/a.css": sheet})
        found = repo.entries(".deep-one")
        self.assertEqual(len(found), 1, f"the list holds no one entry for the offense: {found}")
        for part in ("app/src/a.css", "@media (max-width: 700px)", "z-index: 63"):
            self.assertIn(part, found[0], "the entry does not say where the offense stands")
        repo.write("app/src/a.css", "/* moved down */\n\n\n" + sheet)
        self.assertGreen(repo, "an offense that only moved down its file is refused")

    def test_an_entry_whose_offense_is_gone_is_red_copy_by_copy(self):
        two = ".a { font-size: 22px; }\n.a { font-size: 22px; }\n"
        repo = self.pinned({"app/src/a.css": two})
        repo.write("app/src/a.css", ".a { font-size: 22px; }\n")
        self.assertRed(repo, "an entry that matches no offense is kept", "app/src/a.css")
        repo.pin()
        self.assertGreen(repo, "an offense removed together with its entry is refused")

    def test_a_renamed_selector_or_a_moved_rule_is_no_growth(self):
        repo = self.pinned({"app/src/a.css": ".old-name { font-size: 22px; }\n.stays { z-index: 5; }\n"})
        repo.commit_base()
        repo.write("app/src/a.css", ".new-name { font-size: 22px; }\n")
        repo.write("app/src/b.css", ".stays { z-index: 5; }\n")
        self.assertRed(repo, "an offense the list does not name is accepted", "app/src/b.css")
        repo.pin()
        self.assertGreen(repo, "a renamed selector or a rule that moved is counted as growth")

        # Growth is counted per typed number: one of two slots tokened leaves no new number.
        repo = self.pinned({"app/src/a.css": ".a { padding: 8px 4px; }\n"})
        repo.commit_base()
        repo.write("app/src/a.css", ".a { padding: var(--bn-2) 4px; }\n")
        repo.pin()
        self.assertGreen(repo, "a declaration with one number fewer is counted as growth")

    def test_an_allow_entry_excuses_its_number_alone_and_is_red_once_it_matches_nothing(self):
        repo = self.pinned({})
        repo.write("scripts/token-literal-allow.json", json.dumps({"entries": [
            {"file": "app/src/a.css", "property": "z-index", "value": "63", "reason": "the case's one-off"}]}))
        repo.write("app/src/a.css", ".a { z-index: 63; }\n")
        self.assertGreen(repo, "a number the allow-list excuses is refused")
        repo.write("app/src/a.css", ".a { z-index: 63; }\n.b { z-index: 64; }\n")
        self.assertRed(repo, "an allow entry excuses a number it does not name", "app/src/a.css", "64")
        repo.write("app/src/a.css", ".a { z-index: var(--bn-z-top); }\n")
        self.assertRed(repo, "an allow entry that matches nothing is kept", "allow-list", "app/src/a.css")

    def test_a_list_that_grew_is_red(self):
        # A second copy of a listed declaration, and the first of a family the base list holds none of.
        for name, decl in (("another copy", "font-size: 22px"), ("first ring", "outline-width: 3px")):
            with self.subTest(name):
                repo = self.pinned({"app/src/a.css": ".a { font-size: 22px; }\n"})
                repo.commit_base()
                repo.write("app/src/b.css", f".b {{ {decl}; }}\n")
                repo.pin()
                self.assertRed(repo, "a list longer than at the merge base is accepted", decl.split(":")[0])

        # A family born on the branch: the check at the merge base has no `ring` key.
        repo = self.pinned({"app/src/a.css": ".a { font-size: 22px; }\n"})
        check = repo.root / "scripts/token-literal-check.py"
        source = check.read_text(encoding="utf-8")
        older, cut = re.subn(r'(?m)^    "ring": .*\n', "", source)
        self.assertEqual(cut, 1, "the fixture found no one `ring` family to take out of the base")
        check.write_text(older, encoding="utf-8")
        repo.commit_base()
        check.write_text(source, encoding="utf-8")
        repo.write("app/src/b.css", ".b { outline-width: 3px; }\n")
        repo.pin()
        self.assertGreen(repo, "a family born on the branch may not list its first offense")


if __name__ == "__main__":
    unittest.main()
