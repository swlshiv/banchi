"""Self-test cases, records rows. Called by `selftest.self_test`."""

from __future__ import annotations

import ast
import importlib.util
import io
import json
import re
import tempfile
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

from . import records, strings
from . import reasons as reasons_mod
from .code_invariants import _PAYLOAD_ASSIGN_RE, _payload_keys, _ts_function_body
from .core import ROOT, _GATES_STEP_SLUG, Report, _sibling, top_level_names
from .harness_criteria import gates_pass_line, strip_presentation
from .paths_commands import path_candidates, resolve_candidate
from .reasons import _emitted_names, _roster
from .records import (
    _CODES_DECISION_RE,
    _DECISION_RE,
    _ID_SLUG,
    _prose_guard,
    decision_heading_lines,
    is_main,
    is_slug,
    long_decision_slugs,
    without_noqa,
)
from .screens import _pooled_absence_titles
from .selftest_data import NON_PATHS, REAL_PATHS


def run(ok) -> None:
    print("\ndecision slug length")
    over = "D" + "999-" + "a" * 33 + ".md"
    short = "D" + "999-" + "a" * 32 + ".md"
    ok(long_decision_slugs([over]) == [(over, 33)], "a 33-character slug is flagged")
    ok(long_decision_slugs([short, "README.md"]) == [], "a 32-character slug and a non-record pass")

    print("\nextractor rejects prose that only looks like a path")
    tops = top_level_names()
    for line in NON_PATHS:
        kept = [
            candidate
            for candidate in path_candidates(line)
            if resolve_candidate(candidate, ROOT / "docs" / "X.md", tops) is not None
        ]
        ok(not kept, line[:58], f"extracted: {kept}")

    # A RENUMBER IS A TITLE THAT KEPT ITS NAME AND CHANGED ITS ID, and this is the reader of
    # that. The git walk around it needs a repository; this does not, and it is where the
    # logic that could be wrong lives (D140).
    # WHICH TREE AM I, asked without a repository. The case that was
    # wrong is the third: a NAMED branch sitting at origin/main, which is every branch between
    # `git checkout -b` and its first commit.
    print("\nwhich checkout is main, over the four readings that can say so")
    for ref_name, named, head, origin_main, want, label in [
        ("", "main", "aaa", "aaa", True, "the branch is named main"),
        ("main", "HEAD", "aaa", "bbb", True, "GITHUB_REF_NAME says main, head detached"),
        ("", "HEAD", "aaa", "aaa", True, "detached AT origin/main — the CI runner this rule is for"),
        ("", "HEAD", "aaa", "bbb", False, "detached somewhere else"),
        ("", "", "aaa", "aaa", True, "no name at all, sitting at origin/main"),
        ("", "claude/a-branch", "aaa", "aaa", False,
         "A NAMED BRANCH AT origin/main IS NOT MAIN — every branch before its first commit"),
        ("", "claude/a-branch", "aaa", "bbb", False, "a named branch that has committed"),
    ]:
        got = is_main(ref_name, named, head, origin_main)
        ok(got == want, label, f"wanted {want}, got {got}")

    # THE EQUALITY THAT REPLACED TWO SUBSTRING TESTS. Both legs of check_pass_criteria used
    # to ask whether the criterion appeared SOMEWHERE in the section, which `0.9` satisfies
    # inside `0.95`. These cases are the arithmetic of that, with no filesystem in the way.
    print("\na published criterion is compared by equality, not by containment")
    bullet = "- **Pass**: `holdout_accuracy >= 0.95`\n- **The gate is the holdout**, not all."
    inline = "New 2026-08-30 with C9-C11. **Pass: every decode round-trips its own\ncode.**\n\nProse after."
    ok(gates_pass_line(bullet) == ["`holdout_accuracy >= 0.95`"],
       "the bullet form is lifted and stops at the next bullet",
       f"got: {gates_pass_line(bullet)}")
    ok(gates_pass_line(inline) == ["every decode round-trips its own code.**"],
       "the inline bold form is lifted and joined across its wrap",
       f"got: {gates_pass_line(inline)}")
    ok(gates_pass_line("no claim here at all") == [],
       "a section publishing nothing lifts nothing, which is itself the finding")
    ok(strip_presentation("`holdout_accuracy >= 0.95`") == "holdout_accuracy >= 0.95",
       "code ticks come off a machine string")
    ok(strip_presentation("every decode round-trips.**") == "every decode round-trips",
       "the inline terminator and the full stop come off")
    ok(strip_presentation("a >= 0.9") != strip_presentation("a >= 0.95"),
       "AND THE MEASURED DEFECT: 0.9 no longer satisfies 0.95")
    ok("0.9" in "0.95",
       "which the old containment test could not say, because this is true")

    # The two claim writers' decode tables, read the way check_claim_decode reads them.
    print("\na handler's decode table is read off its `\"key\" in payload` branches")
    tree = ast.parse(
        'def do_put_card(self, payload):\n'
        '    if "game" in payload:\n        pass\n'
        '    if "product" in payload:\n        pass\n'
        '    if "note" in other:\n        pass\n'
    )
    keys = _payload_keys(tree.body[0])
    ok(keys == {"game", "product"}, "every key branched on payload is found", f"got: {sorted(keys)}")
    ok("note" not in keys, "and a branch on a different dict is not one of them")

    # The cross-language half of D101's two doors, and the reader that pins a published
    # figure to the file a scanner wrote.
    print("\nthe client's wire keys are read out of its payload assignments")
    ts = (
        "export async function updateCard(a, fields) {\n"
        "  const payload = {}\n"
        "  if ('product' in fields) payload.product = fields.product ?? null\n"
        "  // payload.commented = 1\n"
        "}\n"
        "export async function other() { payload.elsewhere = 2 }\n"
    )
    body = _ts_function_body(ts, "updateCard")
    keys = set(_PAYLOAD_ASSIGN_RE.findall(body or ""))
    ok(keys == {"product"}, "one function's keys, and not the next function's",
       f"got: {sorted(keys)}")
    ok("commented" not in keys, "and a key that only appears in a comment is not sent")
    ok(_ts_function_body(ts, "noSuchFunction") is None, "a missing function reads as None")

    # The exemption `views exposure` grants, and the ones it used to grant for nothing.
    # EVERY TITLE HERE IS A REAL COMMITTED TITLE, the way moves_across's ids are real
    # history: the two that qualify are the assertions D24 asked for by name, and the two
    # that do not are specs that were suppressing the question while proving the opposite.
    print("\na pooled-free claim is read off a test TITLE, never the spec body")

    proves = ("test('a pooled card is never on his screen — not on the walk, not in a "
              "search, not in a count', async ({\n")
    photo = "test('a pooled card never draws a photograph here', async ({ page }) => {\n"
    presence = ("test('the pooled row is a second no-bar shell, and it has not left', "
                "async ({ page }) => {\n")
    drawn = ("test('a pooled copy is drawn as pooled rather than as a position (D24)', "
             "async ({ page }) => {\n")

    ok(len(_pooled_absence_titles(proves)) == 1,
       "the Fulfillment view's assertion earns the exemption",
       f"got: {_pooled_absence_titles(proves)}")
    ok(len(_pooled_absence_titles(photo)) == 1,
       "and so does the review queue's, which cites this row by name")
    ok(_pooled_absence_titles(presence) == [],
       "THE MEASURED DEFECT: the spec proving the pooled row IS drawn earns nothing",
       "app/tests/gallery.spec.ts held /gallery out of the exposure list on that title")
    ok(_pooled_absence_titles(drawn) == [],
       "nor does a title whose claim is that a pooled copy IS drawn")

    # The body match this replaced, in the three shapes that really bought the exemption:
    # a fixture field, a passing comment, and a substring inside an unrelated word.
    body = ("/* four copies that were all LOCATED and all carried a slot number. */\n"
            "const fixture = { located: true }\n"
            "/* RELOCATED HERE FROM `run-panel.spec.ts` on 2026-08-30 */\n")
    ok(_pooled_absence_titles(body) == [],
       "a fixture field, a comment and the tail of RELOCATED assert nothing")
    ok(re.search(r"pooled|located", body, re.I) is not None,
       "which the old body test could not say, because this is exactly what it matched",
       "it was not word-bounded, so `RELOCATED` alone exempted /pricing")

    # SELF-CLEANING, the property the docstring claims: soften the title off the claim and
    # the route rejoins the list. Same spec, same subject, one word gone.
    ok(_pooled_absence_titles("test('a pooled card is not on his screen', () => {})\n") == [],
       "a title hedged from `never` to `not` stops earning it",
       "the row asks whether ANY render can hold a bearer instrument")
    ok(_pooled_absence_titles("") == [], "and a spec with no tests at all earns nothing")

    # Fail-closed on the forms this repo does not write: a parked proof must not go on
    # holding a route out of the exposure list.
    ok(_pooled_absence_titles(
        "test.skip('a pooled card is never on his screen', () => {})\n") == [],
       "a SKIPPED proof earns nothing")
    ok(_pooled_absence_titles('test("a pooled card is never drawn", () => {})\n')
       == ["a pooled card is never drawn"], "the double-quoted title form is read")
    ok(_pooled_absence_titles("test(`a pooled card is never drawn`, () => {})\n")
       == ["a pooled card is never drawn"], "and the backticked one")

    # `detector standing` and its `_dotted` helper are CUT (test-audit plan Q2, 2026-09-28).

    # The roster reader, and the vacuity this row nearly shipped with.
    print("\na reason roster is resolved through the constants beside it")
    ok(sorted(_roster("pipeline/variant.py", "LADDER_REASONS") or []) == [
        "ambiguous_no_signal", "detected_finish_not_stocked", "duplicate_condition",
        "metadata_not_stocked", "no_catalog_row", "rarity_claim_mismatch"],
       "the ladder's six resolve to their string values",
       f"got: {sorted(_roster('pipeline/variant.py', 'LADDER_REASONS') or [])}")
    ok(_roster("pipeline/variant.py", "NO_SUCH_TUPLE") is None,
       "a module with no such tuple reads as None, which is its own finding")
    ok("normal" not in (_roster("pipeline/variant.py", "LADDER_REASONS") or []),
       "and a finish sharing the constants' exact shape is not swept in",
       "eight of that file's fourteen constants are not reasons")

    print("\nthe roster declaration is not evidence that a reason is emitted")
    # A SYNTHETIC TREE. Every reason the real rosters declare has a producer now, so no real name
    # can show the roster skip. GHOST is declared in the roster and loaded nowhere else; REAL is
    # the positive control, loaded inside a function. The real tree still counts a real producer.
    ok("SET_AMBIGUOUS" in _emitted_names(),
       "while a reason with a real producer still counts")
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "pipeline").mkdir()
        (Path(tmp) / "pipeline" / "routing.py").write_text(
            'GHOST = "ghost"\nREAL = "real"\nROUTING_REASONS = (GHOST, REAL)\n'
            "def produce():\n    return REAL\n", encoding="utf-8")
        with mock.patch.object(reasons_mod, "ROOT", Path(tmp)):
            emitted = _emitted_names()
    ok("GHOST" not in emitted,
       "a reason whose only load is the roster tuple counts as unemitted",
       "counting it made the row green for all thirteen the moment the rosters landed")
    ok("REAL" in emitted, "and the same tree's real producer does count")

    # THE FIXTURE'S SLUGS ARE COMPOSED, AND THIS BLOCK IS WHY THE RULE IS WRITTEN DOWN. They
    # were spelled out, borrowed from a real entry so the citations would resolve — and the
    # bootstrap claim substituted them, turning two of these into assertions about a NUMBER.
    # A claim is exhaustive text replacement; it cannot tell a fixture from prose. Composed
    # ids are out of its reach, and out of `decision ids in code`'s reach at the same time.
    print("\nan id is a slug until the merge claims it, and a slug is two segments")
    slug = "-" + "a-worked-example"
    step = "a-worked-example"
    ok(re.match(r"^" + _ID_SLUG + r"$", slug) is not None,
       "a two-segment slug is an id")
    ok(re.match(r"^" + _ID_SLUG + r"$", "-" + "pad") is None,
       "and a one-segment one is ordinary prose, not an entry")
    ok(_DECISION_RE.findall(f"see (D{slug}) and D" + "72") == [slug, "72"],
       "the citation scanner reads both forms out of one line",
       str(_DECISION_RE.findall(f"see (D{slug}) and D" + "72")))
    ok(_DECISION_RE.findall("the D" + "-pad on the controller") == [],
       "and reads neither out of a hyphenated English word")
    ok(is_slug(slug) and not is_slug("137"),
       "is_slug separates an unclaimed id from an allocated one")
    ok(_GATES_STEP_SLUG.findall(f"0. `step {step}` **T** — x") == [step],
       "a pending step is read out of its `0.` marker",
       str(_GATES_STEP_SLUG.findall(f"0. `step {step}` **T** — x")))
    ok(_GATES_STEP_SLUG.findall(f"7. `step {step}` **T** — x") == [],
       "and a marker that is not `0.` is a claimed step, read as its number")

    # EVERY PATTERN THAT READS A DECISION ID, AT THE DIGIT THAT USED TO END THEM (D16).
    # docs/debts/ recorded this as a TRIGGERED debt: seven patterns in this file and four
    # more across scripts/ capped at `[1-9][0-9]?`, so at the hundredth entry a heading stops
    # being a heading and a citation stops being a citation — and every row built on them
    # reports GREEN over a file it can no longer see. The debt named the discharge, and these
    # cases are its second half: a widen with nothing exercising the third digit is the same
    # silence one commit later.
    #
    # THE IDS ARE COMPOSED, NEVER WRITTEN, and that is not cuteness. `_DECISION_RE` scans
    # this file, so a literal three-digit id in a fixture is a citation of an entry that does
    # not exist and `decision ids in code` reports it. Composing is what lets a case name a
    # number the file has not reached yet — and it is the whole reason this section could not
    # simply be typed out.
    # Composing is how a case can name a number the file has not reached yet. It also keeps
    # the cases testing the BOUND rather than whatever is written today, which is the
    # opposite of `moves_across` above, where real history is what makes the data honest.
    print("\na decision id is three digits, and a ruff suppression is not one")

    past_end = f"D{100}"
    four_digits = f"D{1000}"
    leading_zero = f"D{0}"
    codes_past_end = f"C{100}"

    with tempfile.TemporaryDirectory() as tmp:
        entries = Path(tmp) / "DECISIONS.md"
        entries.write_text(
            "# D9 — One digit\n\n# D92 — Two digits\n\n"
            f"# {past_end} — Three digits\n\n"
            f"# {four_digits} — Four digits, which is not an id\n\n"
            f"# {leading_zero} — A leading zero, which is not an id\n",
            encoding="utf-8",
        )

        found = [ident for ident, _ in decision_heading_lines(entries, "D")]
        ok(found == ["D9", "D92", past_end], "the heading roster reads one, two and three digits", str(found))
        ok(four_digits not in found and leading_zero not in found,
           "and stops at three digits, and at a leading zero", str(found))

        slugged = Path(tmp) / "SLUGGED.md"
        unclaimed = "D" + "-an-unclaimed-entry"
        slugged.write_text(f"# D9 — One digit\n\n# {unclaimed} — An unclaimed entry\n",
                           encoding="utf-8")
        both = [ident for ident, _ in decision_heading_lines(slugged, "D")]
        ok(both == ["D9", unclaimed],
           "the heading roster reads a number and a slug out of one file", str(both))

    cited = _DECISION_RE.findall(f"this cites D70 and {past_end} in one line")
    ok(cited == ["70", "100"], "a two-digit citation still resolves, beside a three-digit one", str(cited))
    ok(not _DECISION_RE.findall(f"{four_digits} is not an id"), "four digits is not a citation")
    codes = _CODES_DECISION_RE.findall(f"the code track cites C7 and {codes_past_end}")
    ok(codes == ["7", "100"], "the C-track citation reads three digits too", str(codes))

    # THE COLLISION THAT KEPT THIS DEBT UNFIXED FOR THREE DAYS AFTER ITS TRIGGER FIRED. All
    # three suppressions below are real lines in server/, and they were harmless only because
    # the third digit was out of reach. Widening without `without_noqa` turns every one into
    # a citation of an entry that does not exist — measured, not predicted: with the strip
    # disabled and the cap at three, `decision ids in code` reported all three.
    #
    # These labels quote the directive on purpose. It means each label is itself a line
    # carrying a suppression, so the strip has to work for this section to survive its own
    # row — the case and its evidence are the same string.
    for line, label in (
        ("    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D102",
         "`# noqa: D102` is a pydocstyle code, not a citation"),
        ("def _run_owes(manifest: dict) -> List[str]:  # noqa: D401",
         "`# noqa: D401` is not a citation either"),
        ("    if complex_thing():  # noqa: C901",
         "`# noqa: C901` is not a C-track citation"),
        ("from server import ports  # noqa: E402, F401",
         "a multi-code suppression is not a citation"),
    ):
        stripped = without_noqa(line)
        ok(not _DECISION_RE.findall(stripped) and not _CODES_DECISION_RE.findall(stripped),
           label, repr(stripped))

    # The directive goes; the sentence after it does not. Blanking the whole line would trade
    # the false positive for a blind spot, which is the trade this file exists to refuse —
    # and this repo really does write prose after the codes.
    kept = without_noqa("    except Exception as exc:  # noqa: BLE001 — 500 is for bugs, see D70")
    ok(_DECISION_RE.findall(kept) == ["70"],
       "a citation in the prose AFTER a suppression survives", repr(kept))
    ok(without_noqa("no directive here, just D140") == "no directive here, just D140",
       "a line with no suppression is returned unchanged")

    # THE SIBLING READERS, which the rows above depend on and which cannot report for
    # themselves. `decision structure` IS scripts/prose-guard.py's regex, and the
    # decision-context hook is what a session reads before editing a governed file. Both
    # carried the same cap; a widen that stopped at this file would have left the audit
    # reporting a heading count over a file the guard could not read, which is precisely the
    # measured symptom above.
    guard = _prose_guard()
    ok(
        guard is not None
        and bool(guard.ANY_HEADING_RE.match(f"# {past_end} — Three digits"))
        and bool(guard.HEADING_RE.match(f"# {past_end} — Three digits")),
        "scripts/prose-guard.py reads a three-digit heading",
    )
    ok(
        guard is not None and not guard.ANY_HEADING_RE.match(f"# {four_digits} — Four digits"),
        "and stops at three, like every pattern above it",
    )

    with tempfile.TemporaryDirectory() as tmp:
        entries = Path(tmp) / "DECISIONS.md"
        entries.write_text(
            f"# {past_end} — Three digits\n\n**A ruling long enough to be picked up.**\n",
            encoding="utf-8",
        )
        context = _sibling("decision-context.py")
        gists = context.decision_gists(path=entries) if context else {}
        ok(past_end in gists, "the decision-context hook resolves a three-digit entry", str(list(gists)))

    # Once per session: the real hook script, its state file in a throwaway TMPDIR.
    import json
    import os
    import subprocess
    import sys

    hook = ROOT / "scripts" / "decision-context.py"
    with tempfile.TemporaryDirectory() as state:
        def fire(*flags: str, session: str | None = "sess-a", target: str = "scripts/guard-shell.py") -> str:
            payload: dict = {"tool_input": {"file_path": str(ROOT / target)}}
            if session:
                payload["session_id"] = session
            done = subprocess.run(
                [sys.executable, str(hook), *flags], input=json.dumps(payload),
                capture_output=True, text=True, env={**os.environ, "TMPDIR": state},
            )
            return done.stdout.strip()

        first, second = fire(), fire()
        ok(bool(first), "decision-context prints on a session's first edit of a file")
        ok(second == "", "…and prints nothing on its second edit of the same file", second[:80])
        ok(bool(fire(target="scripts/decision-context.py")), "…the memory is per file: another file still prints")
        ok(fire(session="sess-b") == first, "another session still gets the first print")
        fire("--reset")
        ok(fire() == first, "after --reset it prints again")
        ok(fire(session=None) == first and fire(session=None) == first,
           "with no session id it prints every time")

    decision_context_on_fixture(ok)

    print("\nextractor finds real references")
    for line, expected in REAL_PATHS:
        found = path_candidates(line)
        ok(expected in found, expected, f"extracted: {found}")

    # The two forms with their own resolution rule. A `@` import that silently resolved to
    # nothing, or a `../` that escaped the repo, would make the whole check quietly vacuous.
    print("\nthe @ import and ../ forms resolve to real files")
    resolved = resolve_candidate("@docs/DESIGN.md", ROOT / "CLAUDE.md", tops)
    ok(
        resolved is not None and resolved.exists(),
        "@docs/DESIGN.md from CLAUDE.md",
        str(resolved),
    )
    resolved = resolve_candidate("@../docs/specs/code-cards.md", ROOT / "code-card-fork" / "CLAUDE.md", tops)
    ok(
        resolved is not None and resolved.exists(),
        "@../docs/specs/code-cards.md from code-card-fork/CLAUDE.md",
        str(resolved),
    )
    ok(
        resolve_candidate("../../../etc/passwd", ROOT / "code-card-fork" / "CLAUDE.md", tops) is None,
        "a ../ path escaping the repo is not ours to check",
    )

    _no_owner_quotes(ok)


def _no_owner_quotes_row(docs: dict, listed: dict, base: dict | None = None, renames: list | None = None) -> list[str]:
    """The messages of `_no_owner_quotes_check`."""
    row = _no_owner_quotes_check(docs, listed, base, renames)
    return [f"{f.where} {f.message}" for f in row.findings]


def _no_owner_quotes_check(docs: dict, listed: dict, base: dict | None = None, renames: list | None = None):
    """The `no owner quotes` row over a throwaway repo: `docs` is path -> text, `listed` and
    `base` are the allow list's `files` block now and at the merge-base (`base` None is an
    unreadable base), `renames` is the rename pairs (old, new) the row reads. Returns the row."""
    allow_doc = lambda files: {"files": {f: {"lane": "cut pass", "marker": m} for f, m in files.items()}}  # noqa: E731
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for name, text in docs.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_text(text, encoding="utf-8")
        allow = root / "allow.json"
        allow.write_text(json.dumps(allow_doc(listed)), encoding="utf-8")
        base_doc = allow_doc(base) if base is not None else None
        report = Report()
        pairs = lambda: list(renames or [])  # noqa: E731
        with mock.patch.object(records, "ROOT", root), \
                mock.patch.object(records, "NO_OWNER_QUOTES_ALLOW", allow), \
                mock.patch.object(strings, "_offender_list_at_merge_base", lambda _rel: (base_doc, "base")), \
                mock.patch.object(strings, "_git_renames", pairs, create=True), \
                mock.patch.object(records, "_git_renames", pairs, create=True):
            records.check_no_owner_quotes(report)
    return [c for c in report.checks if c.check == "no owner quotes"][0]


def _prune_no_owner_quotes() -> tuple[str, dict]:
    """`offenders-prune.py --write` over a throwaway tree whose `no owner quotes` list holds one
    stale entry. Returns (its output, the list after)."""
    import contextlib
    import io
    import sys

    prune = _sibling("offenders-prune.py")
    audit = prune._audit()
    quote = "The owner's words"
    a = "docs/decisions/D001-a.md"
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / a).parent.mkdir(parents=True)
        (root / a).write_text("plain text\n", encoding="utf-8")
        allow = root / "allow.json"
        allow.write_text(json.dumps({"files": {a: {"lane": "cut pass", "marker": [quote]}}}), encoding="utf-8")
        spelling = root / "spelling.json"
        spelling.write_text(json.dumps({"files": {}}), encoding="utf-8")
        out = io.StringIO()
        with mock.patch.object(records, "ROOT", root), \
                mock.patch.object(records, "NO_OWNER_QUOTES_ALLOW", allow), \
                mock.patch.object(audit, "ROOT", root, create=True), \
                mock.patch.object(audit, "NO_OWNER_QUOTES_ALLOW", allow, create=True), \
                mock.patch.object(prune, "ROOT", root), \
                mock.patch.object(prune, "_audit", lambda: audit), \
                mock.patch.object(prune, "git_renames", lambda *_a, **_k: []), \
                mock.patch.object(prune, "interpunct_inputs", lambda _a: None), \
                mock.patch.object(prune, "markdown_spelling_inputs",
                                  lambda _a: (spelling, {}, lambda _k: True, lambda p: p, lambda e: e, {"STE006"})), \
                mock.patch.object(sys, "argv", ["offenders-prune.py", "--write"]), \
                contextlib.redirect_stdout(out):
            prune.main()
        return out.getvalue(), json.loads(allow.read_text(encoding="utf-8"))


def _no_owner_quotes(ok) -> None:
    print("\nno owner quotes: a new quote fails, a stale entry fails, the list only shrinks")
    quote = "The owner's words"
    a, b = "docs/decisions/D001-a.md", "docs/decisions/D002-b.md"
    ok(_no_owner_quotes_row({a: f"{quote}: x\n"}, {a: [quote]}, {a: [quote]}) == [],
       "control: a listed marker, list unchanged against the merge-base, is clean")
    got = _no_owner_quotes_row({a: f"{quote}: x\n", b: f"{quote}: y\n"}, {a: [quote]}, {a: [quote]})
    ok(len(got) == 1 and b in got[0] and "does not list it" in got[0],
       "1. a new marker in an unlisted file fails", str(got))
    got = _no_owner_quotes_row({a: "plain text\n"}, {a: [quote]}, {a: [quote]})
    ok(len(got) == 1 and "no longer holds it" in got[0],
       "2. a listed file whose marker is gone fails as a stale entry", str(got))
    got = _no_owner_quotes_row({a: f"{quote} {quote}\n"}, {a: [quote, quote]}, {a: [quote]})
    ok(len(got) == 1 and "gained" in got[0],
       "3. a list that grows against the merge-base fails", str(got))
    for text in ("the owner's words", "THE OWNER'S WORDS", "Verbatim: x", "VERBATIM: x"):
        got = _no_owner_quotes_row({a: f"{text}\n"}, {}, {})
        ok(len(got) == 1 and "does not list it" in got[0],
           f"4. a marker in other case fails: {text!r}", str(got))
    got = _no_owner_quotes_row(
        {"docs/decisions/" + "D" + "-no-owner-quotes.md": f"{quote}\nverbatim:\n",
         "docs/decisions/" + "D" + "999-no-owner-quotes.md": f"{quote}\n"}, {}, {})
    ok(got == [], "5. the record file itself is skipped, before and after its number is claimed", str(got))

    print("\nno owner quotes: the marker forms, the record's own name, the base, renames and the pruner")
    got = _no_owner_quotes_row({a: "The owner's\nwords: x\n"}, {}, {})
    ok(len(got) == 1 and "does not list it" in got[0], "6. a marker wrapped over a line break is found", str(got))
    for text in ('The owner\'s word: *"keep it"*', "The owner's request, verbatim, was to stop.",
                 "The owner’s request, verbatim, was to stop."):
        got = _no_owner_quotes_row({a: f"{text}\n"}, {}, {})
        ok(len(got) == 1 and "does not list it" in got[0], f"7. the singular and verbatim forms are found: {text!r}", str(got))
    for text in ("Merge only on the owner's word.", "It waits for the owner's word, then merges."):
        got = _no_owner_quotes_row({a: f"{text}\n"}, {}, {})
        ok(got == [], f"8. a permission phrase stays quiet: {text!r}", str(got))
    for name in ("docs/decisions/" + "D" + "321-ban-no-owner-quotes.md", "docs/decisions/zz-no-owner-quotes.md"):
        got = _no_owner_quotes_row({name: f"{quote}\n"}, {}, {})
        ok(len(got) == 1 and "does not list it" in got[0], f"9. only the record itself is skipped, not {name}", str(got))
    row = _no_owner_quotes_check({a: f"{quote}\n"}, {a: [quote]}, None)
    ok("Only-shrinks not compared" in row.summary and row.findings == [],
       "10. an unreadable merge-base prints a note that only-shrinks was not compared", row.summary)
    moved = {b: f"{quote}\n"}
    got = _no_owner_quotes_row(moved, {b: [quote]}, {a: [quote]}, renames=[(a, b)])
    ok(got == [], "11. a renamed listed file is re-keyed, not growth", str(got))
    got = _no_owner_quotes_row(moved, {b: [quote]}, {a: [quote]}, renames=[])
    ok(len(got) == 1 and "gained" in got[0], "11b. growth is counted per file: with no rename pair the same move is growth", str(got))
    for text in ("The owner's word, \"motion is better than none\"", "The owner's word.** \"The suite stays\"",
                 "Per the owner's word (\"Both\")", "The owner's word was \"keep both\"",
                 "The request (verbatim): \"New 'missing' state\""):
        got = _no_owner_quotes_row({a: f"{text}\n"}, {}, {})
        ok(len(got) >= 1 and all("does not list it" in g for g in got), f"13. a quote lead is found: {text!r}", str(got))
    for text in ("Merge on the owner's word, then ship.", "The owner's word was needed first.",
                 "Merge on the owner's word (see the list).", "The owner's word.** Then merge."):
        got = _no_owner_quotes_row({a: f"{text}\n"}, {}, {})
        ok(got == [], f"13b. no quote after it stays quiet: {text!r}", str(got))
    printed, after = _prune_no_owner_quotes()
    ok("no owner quotes" in printed and after.get("files") == {},
       "12. offenders-prune deletes a stale entry from the no-owner-quotes list", f"{printed!r} {after}")


def decision_context_on_fixture(ok) -> None:
    """scripts/decision-context.py reads a file's decisions from docs/map/ and its track from docs/tracks.json.

    The fixture holds no map module. The hook is copied in, so its ROOT is the fixture. Decisions come
    from the format-4 `  - Decisions:` line under the file's map line. The track comes from
    docs/tracks.json, a JSON list of the fields the retired module's TRACKS held. The first three
    asserts go red if the hook reads anything but those two. The last three are controls.
    """
    import json
    import os
    import shutil
    import subprocess
    import sys

    from .selftest_paths_commands_2 import _run_folder

    print("\ndecision-context reads the decisions line in docs/map/ and docs/tracks.json")
    with _run_folder() as run_dir:
        fx = run_dir / "decision-context"
        (fx / "scripts").mkdir(parents=True)
        shutil.copy(ROOT / "scripts" / "decision-context.py", fx / "scripts" / "decision-context.py")

        def put(rel: str, text: str) -> None:
            target = fx / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8")

        records = [
            ("D1", "D1-capture-toggle-is-trusted.md", "Capture toggle is trusted", "**The toggle is trusted here.**"),
            ("D2", "D2-variant-fills-gaps.md", "Variant fills gaps", "**Variant fills gaps and never overrides.**"),
            ("D3", "D3-unlisted.md", "Unlisted decision", "**No map line names this one.**"),
        ]
        for code, name, title, rule in records:
            put(f"docs/decisions/{name}", f"# {code} — {title}\n\n{rule}\n")
        put("docs/decisions/ORDER.json", json.dumps({"order": [name for _, name, _, _ in records]}))
        put(
            "docs/map/pipeline.md",
            "# Pipeline\n\n## Code files\n\n"
            "- `pipeline/variant.py` — Resolves variants.\n"
            "  - Decisions: `D1`, `D2`\n"
            "- `pipeline/empty.py` — Names no decision.\n"
            "- `codes/reader.py` — Reads code cards.\n"
            "  - Decisions: `D1`\n",
        )
        put("docs/tracks.json", json.dumps([
            {"name": "singles", "owns": "", "decisions": "docs/decisions/", "rules": "CLAUDE.md",
             "status": "current", "note": "fixture default track"},
            {"name": "codes", "owns": "codes/", "decisions": "docs/specs/code-cards.md",
             "rules": "code-card-fork/CLAUDE.md", "status": "shakedown", "note": "fixture codes track"},
        ]))

        tmp = run_dir / "tmp"
        tmp.mkdir()
        env = {**os.environ, "TMPDIR": str(tmp)}
        hook = fx / "scripts" / "decision-context.py"

        def run_hook(args, stdin_text: str = ""):
            return subprocess.run(
                [sys.executable, str(hook), *args], input=stdin_text, capture_output=True,
                text=True, env=env, timeout=60,
            )

        variant = fx / "pipeline" / "variant.py"
        shown = run_hook(["--check", str(variant)])
        ok(
            shown.returncode == 0 and "Capture toggle is trusted" in shown.stdout
            and "Variant fills gaps" in shown.stdout and "Unlisted decision" not in shown.stdout,
            "--check lists the two decisions the Decisions line of pipeline/variant.py names, and no others",
            f"rc {shown.returncode}: {shown.stdout.strip()[:240]} {shown.stderr.strip()[:200]}",
        )

        payload = json.dumps({"session_id": "fixture-a", "tool_input": {"file_path": str(variant)}})
        fired = run_hook([], payload)
        try:
            context = str(json.loads(fired.stdout)["hookSpecificOutput"]["additionalContext"])
        except (ValueError, KeyError, TypeError):
            context = ""
        ok(
            "Capture toggle is trusted" in context and "Variant fills gaps" in context,
            "the PreToolUse hook gives the session the decisions named on an edit of pipeline/variant.py",
            f"rc {fired.returncode}: {fired.stdout.strip()[:240]} {fired.stderr.strip()[:200]}",
        )

        tracked = run_hook(["--check", str(fx / "codes" / "reader.py")])
        ok(
            tracked.returncode == 0 and "TRACK: codes" in tracked.stdout,
            "--check on codes/reader.py names the codes track, read from docs/tracks.json",
            f"rc {tracked.returncode}: {tracked.stdout.strip()[:240]}",
        )

        empty = run_hook(["--check", str(fx / "pipeline" / "empty.py")])
        ok(
            empty.returncode == 0 and "Settled decisions" not in empty.stdout,
            "control: a map line with no Decisions line lists no decisions, and exits 0",
            f"rc {empty.returncode}: {empty.stdout.strip()[:240]}",
        )
        garbled = run_hook([], "{not json")
        ok(garbled.returncode == 0 and not garbled.stdout.strip(),
           "control: a hook payload that is not JSON exits 0 and prints nothing",
           f"rc {garbled.returncode}: {garbled.stderr.strip()[:200]}")
        outside = run_hook([], json.dumps({"tool_input": {"file_path": "/nowhere/x.py"}}))
        ok(outside.returncode == 0 and not outside.stdout.strip(),
           "control: an edit outside the repo exits 0 and prints nothing",
           f"rc {outside.returncode}: {outside.stdout.strip()[:200]}")

    _frontmatter_records(ok)


# ----------------------------------------------------- records past a frontmatter block

# A PENDING RECORD OPENS WITH A FRONTMATTER BLOCK, and its heading is the line after it:
#
#     ---
#     id:
#     title: <Title>
#     ---
#     # D-<slug> — <Title>
#
# Each reader below was written when line 1 WAS the heading. A reader that takes only the first
# line reads `---` and reports the record absent. A claimed record keeps its block with its
# number in `id:`, so the same reads fail on numbered files too.
#
# THE IDS ARE BUILT FROM PARTS, NEVER TYPED WHOLE. A literal `D-<slug>`, `DEBT-<slug>` or `D<n>`
# in this file is a citation, and the audit's own id rows scan this file for them.
SLUG = "frontmatter-check"
OTHER = "other-check"
PENDING = "_" + SLUG + ".md"
DSLUG = "D-" + SLUG
DEBT_SLUG = "DEBT-" + SLUG
CLAIMED = 300  # a number past the corpus, so no real entry is named
NUMBERED = f"D{CLAIMED}-{SLUG}.md"
NUMBERED_OTHER = f"D{CLAIMED}-{OTHER}.md"
NUMBERED_DEBT = f"{CLAIMED}-{SLUG}.md"
PLAIN = f"D{CLAIMED + 1}-plain-check.md"
FRONT = "---\nid:\ntitle: Frontmatter check\n---\n"
FRONT_CLAIMED = f"---\nid: D{CLAIMED}\ntitle: Frontmatter check\n---\n"
PENDING_HEAD = f"# {DSLUG} — Frontmatter check\n\n**A pending rule, read past its frontmatter.**\n"
CLAIMED_HEAD = f"# D{CLAIMED} — Frontmatter check\n\n**A claimed rule, read past its frontmatter.**\n"
PLAIN_HEAD = f"# D{CLAIMED + 1} — Plain check\n\n**A numbered rule with no frontmatter.**\n"


def _script(name: str, alias: str):
    """`scripts/<name>` loaded fresh and kept out of sys.modules, so a case can point its corpus
    at a fixture folder and the next reader still gets the repo's own. Not a copy of the script."""
    spec = importlib.util.spec_from_file_location(alias, ROOT / "scripts" / name)
    module = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module


def _folder(path: Path, files: dict, order=()) -> Path:
    """A fixture corpus folder: each file as written, and an ORDER.json that lists `order`."""
    path.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (path / name).write_text(text, encoding="utf-8")
    (path / "ORDER.json").write_text(json.dumps({"order": list(order)}), encoding="utf-8")
    return path


def _corpus(script: str, alias: str, folder: Path):
    """A corpus module (decisions_corpus or debts_corpus) read from `folder`, never from docs/."""
    module = _script(script, alias)
    module.DIRECTORY = folder
    module.MANIFEST = folder / "ORDER.json"
    return module


def _capture(fn):
    """Run a `selftest()` and return its exit code and the text it printed."""
    buf = io.StringIO()
    with redirect_stdout(buf):
        code = fn()
    return code, buf.getvalue()


def _row(report, check: str):
    return next(row for row in report.checks if row.check == check)


def _id_claims_row(decisions: Path, label: str, code: Path | None = None, debts: Path | None = None):
    """The `id claims` row over fixture folders. A folder not passed is held empty, so a finding
    can only come from the folders under test."""
    decisions_mod = _corpus("decisions_corpus.py", "fixture_" + label, decisions)
    debts_mod = _corpus("debts_corpus.py", "fixture_" + label + "_debts",
                        debts if debts is not None else _folder(decisions.parent / (label + "-debts"), {}))
    code_dir = code if code is not None else _folder(decisions.parent / (label + "-code"), {})
    report = Report()
    with mock.patch.object(records, "_corpus", lambda: decisions_mod), \
            mock.patch.object(records, "_debts_corpus", lambda: debts_mod), \
            mock.patch.object(records, "CODE_DIR", code_dir), \
            mock.patch.object(records, "on_main", lambda: False), \
            mock.patch.object(records, "gates_text", lambda: ""):
        records.check_id_claims(report)
    return _row(report, "id claims")


def _frontmatter_records(ok) -> None:
    from . import rules
    from .selftest_paths_commands_2 import _run_folder

    print("\na pending record past its frontmatter is read by every reader that reads records")
    with _run_folder() as run_dir:
        # decisions_corpus: the reader the others call, so its own answers come first.
        pending = _corpus("decisions_corpus.py", "fixture_dc_pending",
                          _folder(run_dir / "dc-pending", {PENDING: FRONT + PENDING_HEAD}))
        scope = [p.name for p in pending.files()]
        ok(PENDING in scope, "scope: the decision corpus lists the pending file (control)", str(scope))
        found = pending.path_for(DSLUG)
        ok(found is not None and found.name == PENDING,
           "decisions_corpus.path_for finds a pending record by its heading past the frontmatter",
           f"got: {found}")
        ok(DSLUG in pending.idents(),
           "decisions_corpus.idents lists a pending record's ident past the frontmatter",
           f"got: {pending.idents()}")

        superseded_slug = "superseded-check"
        superseded = _corpus("decisions_corpus.py", "fixture_dc_superseded", _folder(
            run_dir / "dc-superseded", {
                "_" + superseded_slug + ".md": FRONT + (
                    f"# D-{superseded_slug} — Superseded check\n\n"
                    f"**Superseded by D{12}** — a later ruling.\n"),
            }))
        ok(("_" + superseded_slug + ".md") in [p.name for p in superseded.files()],
           "scope: the decision corpus lists the superseded pending file (control)")
        ok(superseded.supersession(f"D-{superseded_slug}") == {"kind": "full", "by": f"D{12}"},
           "decisions_corpus.supersession reads a pending record's first body line past the frontmatter",
           f"got: {superseded.supersession(f'D-{superseded_slug}')}")

        claimed = _corpus("decisions_corpus.py", "fixture_dc_claimed",
                          _folder(run_dir / "dc-claimed", {NUMBERED: FRONT_CLAIMED + CLAIMED_HEAD}))
        found = claimed.path_for(f"D{CLAIMED}")
        ok(found is not None and found.name == NUMBERED,
           "decisions_corpus.path_for finds a claimed record whose block carries its number",
           f"got: {found}")
        ok(f"D{CLAIMED}" in claimed.idents(),
           "decisions_corpus.idents lists a claimed record past its frontmatter",
           f"got: {claimed.idents()}")

        # records: the decision and code folders, then the debt readers.
        mixed = _corpus("decisions_corpus.py", "fixture_dc_mixed",
                        _folder(run_dir / "dc-mixed", {PLAIN: PLAIN_HEAD, PENDING: FRONT + PENDING_HEAD}))
        with mock.patch.object(records, "_corpus", lambda: mixed):
            names = [p.name for p in records.decision_files()]
        ok(PLAIN in names, "scope: decision_files lists a numbered record with no frontmatter (control)",
           str(names))
        ok(PENDING in names, "records.decision_files lists a pending record past its frontmatter",
           str(names))

        with mock.patch.object(rules, "_corpus", lambda: claimed):
            heading = rules._entry_heading("D", CLAIMED)
        ok(heading == f"# D{CLAIMED} — Frontmatter check",
           "rules._entry_heading returns a claimed record's heading, not its frontmatter's first line",
           f"got: {heading!r}")

        cards = _folder(run_dir / "code-cards", {
            f"C{CLAIMED + 2}-plain-check.md": f"# C{CLAIMED + 2} — Plain check\n\n**A numbered card.**\n",
            PENDING: FRONT + f"# C-{SLUG} — Frontmatter check\n\n**A pending card.**\n",
        })
        with mock.patch.object(records, "CODE_DIR", cards):
            card_names = [p.name for p in records.code_files()]
        ok(f"C{CLAIMED + 2}-plain-check.md" in card_names,
           "scope: code_files lists a numbered card (control)", str(card_names))
        ok(PENDING in card_names, "code_files sees a pending card, _<slug>.md", str(card_names))

        debts_claimed = _corpus("debts_corpus.py", "fixture_db_claimed", _folder(
            run_dir / "db-claimed", {
                NUMBERED_DEBT: FRONT + f"## DEBT{CLAIMED} — Frontmatter check\n\n**A claimed debt.**\n",
            }))
        ok(str(CLAIMED) in debts_claimed.idents(),
           "debts_corpus.idents lists a claimed debt past its frontmatter",
           f"got: {debts_claimed.idents()}")
        found = debts_claimed.path_for(f"DEBT{CLAIMED}")
        ok(found is not None and found.name == NUMBERED_DEBT,
           "debts_corpus.path_for finds a claimed debt whose block carries its number",
           f"got: {found}")
        with mock.patch.object(records, "_debts_corpus", lambda: debts_claimed):
            heads = records.debt_heading_idents()
        ok(f"DEBT{CLAIMED}" in heads,
           "records.debt_heading_idents reads a claimed debt's heading past its frontmatter",
           f"got: {sorted(heads)}")

        debts_pending = _corpus("debts_corpus.py", "fixture_db_pending", _folder(
            run_dir / "db-pending", {PENDING: FRONT + f"## {DEBT_SLUG} — Frontmatter check\n\n**A pending debt.**\n"}))
        with mock.patch.object(records, "_debts_corpus", lambda: debts_pending):
            heads = records.debt_heading_idents()
        ok(DEBT_SLUG in heads, "records.debt_heading_idents reads a pending debt's ident past its frontmatter",
           f"got: {sorted(heads)}")

        # check_debt_index reads the stub too, so the fixture carries its own README.
        index_root = run_dir / "debt-index"
        index_mod = _corpus("debts_corpus.py", "fixture_debt_index", _folder(
            index_root / "docs" / "debts",
            {PENDING: FRONT + f"## {DEBT_SLUG} — Frontmatter check\n\n**A pending debt.**\n"}))
        (index_root / "docs" / "debts" / "README.md").write_text(
            "# Debts\n\n```\n" + f"{DEBT_SLUG} Frontmatter check\n" + "```\n", encoding="utf-8")
        # The fixture holds one entry, far under the real corpus's pinned floor, so the floor is held at
        # zero: this case tests what the index row reads, not how many entries there are.
        with mock.patch.object(records, "ROOT", index_root), \
                mock.patch.object(records, "_debts_corpus", lambda: index_mod), \
                mock.patch.object(records, "_DEBTS_FLOOR", 0):
            report = Report()
            records.check_debt_index(report)
        row = _row(report, "debt index")
        ok(not row.findings,
           "debt index: a pending debt listed under its ident and title is not an orphan",
           str([f.message for f in row.findings]))
        ok(row.scanned == 1, "debt index: the heading read counts the pending debt", f"scanned {row.scanned}")

        # index-decisions: the title and ident of each spec's pending record.
        index = _script("index-decisions.py", "fixture_index_decisions")
        dec_index = _corpus("decisions_corpus.py", "fixture_idx_dec", _folder(run_dir / "idx-dec", {PENDING: FRONT + PENDING_HEAD}))
        debt_index = _corpus("debts_corpus.py", "fixture_idx_debt", _folder(
            run_dir / "idx-debt", {PENDING: FRONT + f"## {DEBT_SLUG} — Frontmatter check\n"}))
        index.corpus = lambda root=None, spec=None: debt_index if spec is index.DEBT_SPEC else dec_index
        lines = index.wanted(ROOT, index.DECISION_SPEC)
        ok(f"{DSLUG} Frontmatter check" in lines,
           "index-decisions wanted() reads a pending decision's ident and title past its frontmatter",
           f"got: {lines}")
        lines = index.wanted(ROOT, index.DEBT_SPEC)
        ok(f"{DEBT_SLUG} Frontmatter check" in lines,
           "index-decisions wanted() reads a pending debt's ident and title past its frontmatter",
           f"got: {lines}")

        # decision-context: a listed record and an unlisted one, read by the default corpus.
        context = _script("decision-context.py", "fixture_decision_context")
        listed_root = run_dir / "ctx-listed"
        _folder(listed_root / "docs" / "decisions", {NUMBERED: FRONT_CLAIMED + CLAIMED_HEAD}, order=[NUMBERED])
        context.ROOT = listed_root
        gists = context.decision_gists()
        ok(f"D{CLAIMED}" in gists and gists[f"D{CLAIMED}"][0] == "Frontmatter check",
           "scope: decision_gists reads a listed claimed record's title past its frontmatter (control)",
           str(gists))
        unlisted_root = run_dir / "ctx-unlisted"
        _folder(unlisted_root / "docs" / "decisions", {PENDING: FRONT + PENDING_HEAD}, order=[])
        unlisted = _script("decision-context.py", "fixture_decision_context_unlisted")
        unlisted.ROOT = unlisted_root
        gists = unlisted.decision_gists()
        ok(DSLUG in gists and gists[DSLUG][0] == "Frontmatter check",
           "decision_gists reads an unlisted pending record's title past its frontmatter",
           str(gists))
        gists = context.decision_gists(path=unlisted_root / "docs" / "decisions" / PENDING)
        ok(DSLUG in gists and gists[DSLUG][0] == "Frontmatter check",
           "control: decision_gists(path=) reads a pending file's title past its frontmatter",
           str(gists))

        # ste_measure: a pending record keys to the same offender key as its claimed file.
        # ste_measure is loaded the audit's own way: it declares dataclasses, which need the module
        # registered before it runs, and `_sibling` does that.
        ste = _sibling("ste_measure.py")
        ok(ste is not None, "ste_measure.py loads from scripts/", "")
        claimed_key = ste.list_key(f"docs/decisions/{NUMBERED}")
        ok(claimed_key == f"docs/decisions/*-{SLUG}.md",
           "scope: list_key keys a claimed record by its tail (control)", claimed_key)
        pending_key = ste.list_key(f"docs/decisions/{PENDING}")
        ok(pending_key == claimed_key,
           "ste_measure list_key keys a pending record to the key its claimed file takes",
           f"got: {pending_key}")

        # split-decisions and split-debts: their --selftest, run on fixture folders.
        split_decisions = _script("split-decisions.py", "fixture_split_decisions")
        one = _folder(run_dir / "split-dec-one", {NUMBERED: FRONT_CLAIMED + CLAIMED_HEAD}, order=[NUMBERED])
        split_decisions.TARGET = one
        _, text = _capture(split_decisions.selftest)
        counted = re.search(r"entries\s+(\d+)", text)
        ok(counted is not None and counted.group(1) == "1",
           "split-decisions --selftest counts a claimed record past its frontmatter", text[:240])

        dup = _folder(run_dir / "split-dec-dup", {
            NUMBERED: FRONT_CLAIMED + CLAIMED_HEAD,
            NUMBERED_OTHER: FRONT_CLAIMED + CLAIMED_HEAD,
        }, order=[NUMBERED, NUMBERED_OTHER])
        split_decisions.TARGET = dup
        code, text = _capture(split_decisions.selftest)
        ok(code == 1 and "one id in two files" in text,
           "split-decisions --selftest refuses one number in two claimed records, past their frontmatter",
           text[-240:])

        pend_dup = _folder(run_dir / "split-dec-pend", {
            NUMBERED: FRONT_CLAIMED + CLAIMED_HEAD,
            PENDING: FRONT + PENDING_HEAD,
            f"_{OTHER}.md": FRONT + f"# {DSLUG} — Other check\n\n**Another pending rule.**\n",
        }, order=[NUMBERED])
        split_decisions.TARGET = pend_dup
        code, text = _capture(split_decisions.selftest)
        ok(code == 1 and "one id in two files" in text,
           "split-decisions --selftest refuses one slug in two pending records, past their frontmatter",
           text[-240:])

        split_debts = _script("split-debts.py", "fixture_split_debts")
        debt_one = _folder(run_dir / "split-deb-one", {
            NUMBERED_DEBT: FRONT + f"## {CLAIMED} — Frontmatter check\n\n**A claimed debt.**\n",
        }, order=[NUMBERED_DEBT])
        split_debts.TARGET = debt_one
        _, text = _capture(split_debts.selftest)
        counted = re.search(r"entries\s+(\d+)", text)
        ok(counted is not None and counted.group(1) == "1",
           "split-debts --selftest counts a claimed debt past its frontmatter", text[:240])

        debt_dup = _folder(run_dir / "split-deb-dup", {
            NUMBERED_DEBT: FRONT + f"## {CLAIMED} — Frontmatter check\n\n**A claimed debt.**\n",
            f"{CLAIMED}-{OTHER}.md": FRONT + f"## {CLAIMED} — Other check\n\n**Another claimed debt.**\n",
        }, order=[NUMBERED_DEBT, f"{CLAIMED}-{OTHER}.md"])
        split_debts.TARGET = debt_dup
        code, text = _capture(split_debts.selftest)
        ok(code == 1 and "one id in two files" in text,
           "split-debts --selftest refuses one number in two claimed debts, past their frontmatter",
           text[-240:])

        # check_id_claims: each arm on its own folder, and the scope read first.
        well_formed = _folder(run_dir / "m1", {PENDING: FRONT + PENDING_HEAD})
        row = _id_claims_row(well_formed, "m1")
        ok(row.scanned == 1, "id claims counts a pending record past its frontmatter as one unclaimed id",
           f"scanned {row.scanned}")
        ok(not [f for f in row.findings if PENDING in f.where],
           "control: id claims refuses a well-formed pending record", str([f.where for f in row.findings]))

        # The file names another slug, so arm B has no numbered twin to match it against. With
        # arm A off this case goes red; a file named for its own slug would be caught by arm B.
        bare = _folder(run_dir / "m2", {f"D-{OTHER}.md": PENDING_HEAD})
        row = _id_claims_row(bare, "m2")
        ok(any(f"D-{OTHER}.md" in f.where for f in row.findings),
           "id claims refuses a slug heading in a file not named _<slug>.md",
           str([f.where for f in row.findings]))

        repeat = _folder(run_dir / "m3", {NUMBERED: FRONT_CLAIMED + CLAIMED_HEAD, PENDING: FRONT + PENDING_HEAD})
        row = _id_claims_row(repeat, "m3")
        ok(any(PENDING in f.where for f in row.findings),
           "id claims refuses a pending record whose name repeats a numbered record's tail",
           str([f.where for f in row.findings]))
        ok(not any(NUMBERED in f.where for f in row.findings),
           "control: id claims does not refuse the numbered record it repeats",
           str([f.where for f in row.findings]))

        distinct = _folder(run_dir / "m4", {NUMBERED: FRONT_CLAIMED + CLAIMED_HEAD,
                                            f"_{OTHER}.md": FRONT + f"# D-{OTHER} — Other check\n"})
        row = _id_claims_row(distinct, "m4")
        ok(not any(f"_{OTHER}.md" in f.where for f in row.findings),
           "control: a pending record whose tail matches no numbered record is not refused",
           str([f.where for f in row.findings]))

        # F1, the pending form check. One case per malformed form, each over a `_*.md` in the
        # decision, code-card and debt folders at once. The control is the same three folders
        # with a well-formed heading in each.
        forms = (
            ("whose first heading is missing", {
                "dec": FRONT + "**A pending rule with no heading.**\n",
                "code": FRONT + "**A pending card with no heading.**\n",
                "debt": FRONT + "**A pending debt with no heading.**\n",
            }),
            ("whose first heading is a number", {
                "dec": FRONT + f"# D{CLAIMED} — Frontmatter check\n\n**A pending rule.**\n",
                "code": FRONT + f"# C{CLAIMED} — Frontmatter check\n\n**A pending card.**\n",
                "debt": FRONT + f"## {CLAIMED} — Frontmatter check\n\n**A pending debt.**\n",
            }),
            ("whose first heading carries another slug", {
                "dec": FRONT + f"# D-{OTHER} — Other check\n\n**A pending rule.**\n",
                "code": FRONT + f"# C-{OTHER} — Other check\n\n**A pending card.**\n",
                "debt": FRONT + f"## DEBT-{OTHER} — Other check\n\n**A pending debt.**\n",
            }),
            ("behind a frontmatter block that never closes", {
                "dec": "---\nid:\ntitle: Frontmatter check\n" + PENDING_HEAD,
                "code": "---\nid:\ntitle: Frontmatter check\n" + f"# C-{SLUG} — Frontmatter check\n",
                "debt": "---\nid:\ntitle: Frontmatter check\n" + f"## DEBT-{SLUG} — Frontmatter check\n",
            }),
        )
        for index, (form, texts) in enumerate(forms):
            folders = {kind: _folder(run_dir / f"f1-{index}-{kind}", {PENDING: text})
                       for kind, text in texts.items()}
            row = _id_claims_row(folders["dec"], f"f1-{index}", code=folders["code"], debts=folders["debt"])
            missing = [kind for kind, folder in folders.items()
                       if not any(f.where.endswith(f"{folder.name}/{PENDING}") for f in row.findings)]
            ok(not missing,
               f"id claims refuses a pending record {form}, in each of the three folders",
               f"not refused in: {missing}; findings: {[f.where for f in row.findings]}")

        clean = {
            "dec": FRONT + PENDING_HEAD,
            "code": FRONT + f"# C-{SLUG} — Frontmatter check\n\n**A pending card.**\n",
            "debt": FRONT + f"## DEBT-{SLUG} — Frontmatter check\n\n**A pending debt.**\n",
        }
        folders = {kind: _folder(run_dir / f"f1-ok-{kind}", {PENDING: text}) for kind, text in clean.items()}
        row = _id_claims_row(folders["dec"], "f1-ok", code=folders["code"], debts=folders["debt"])
        refused = [f.where for f in row.findings
                   if any(f.where.endswith(f"{folder.name}/{PENDING}") for folder in folders.values())]
        ok(not refused,
           "control: id claims passes a well-formed pending record in each of the three folders",
           f"refused: {refused}")

        # F2, arm A: a slug heading in a file whose name is not `_<slug>.md`. A numbered-looking
        # name is one no other check reads, so this case goes red when arm A is off alone.
        numbered_name = f"D{CLAIMED + 2}-{OTHER}.md"
        numbered_like = _folder(run_dir / "arm-a-numbered", {
            numbered_name: f"# {DSLUG} — Frontmatter check\n\n**A slug heading in a numbered name.**\n",
        })
        row = _id_claims_row(numbered_like, "arm-a-numbered")
        ok(any(f"{numbered_name}:" in f.where for f in row.findings),
           "arm A refuses a slug heading in a numbered-looking file that names another slug, which no other arm reads",
           str([f.where for f in row.findings]))

        # F2, debt side of arm A, and of arm B (a pending slug whose tail a numbered debt carries).
        # The debt file names another slug, for the same reason as the decision case above.
        debt_name = f"DEBT-{OTHER}.md"
        debt_bare = _folder(run_dir / "arm-a-debt", {
            debt_name: f"## {DEBT_SLUG} — Frontmatter check\n\n**A debt slug heading in a file named for another slug.**\n",
        })
        row = _id_claims_row(_folder(run_dir / "arm-a-debt-dec", {}), "arm-a-debt", debts=debt_bare)
        ok(any(f"{debt_name}:" in f.where for f in row.findings),
           "debt side, arm A: id claims refuses a debt slug heading in a file not named _<slug>.md",
           str([f.where for f in row.findings]))

        debt_twin = _folder(run_dir / "arm-b-debt", {
            PENDING: FRONT + f"## {DEBT_SLUG} — Frontmatter check\n\n**A pending debt.**\n",
            NUMBERED_DEBT: f"## {CLAIMED} — Frontmatter check\n\n**A numbered debt.**\n",
        })
        row = _id_claims_row(_folder(run_dir / "arm-b-debt-dec", {}), "arm-b-debt", debts=debt_twin)
        ok(any(f"{PENDING}:" in f.where for f in row.findings),
           "debt side, arm B: id claims refuses a pending debt whose name repeats a numbered debt's tail",
           str([f.where for f in row.findings]))

        # check_claim_vocabulary: the grammar is read from cite.pattern's slug group.
        stamp_new = run_dir / "stamp-new.json"
        stamp_new.write_text(json.dumps({"cite": {
            "pattern": "(DEBT|D|C)-([a-z][a-z0-9]*(?:-[a-z0-9]+)+)", "prefixGroup": 1, "slugGroup": 2,
        }}), encoding="utf-8")
        with mock.patch.object(records, "CLAIMER", stamp_new):
            report = Report()
            records.check_claim_vocabulary(report)
        ok(not _row(report, "claim vocabulary").findings,
           "claim vocabulary: the slug grammar is read from cite.pattern, with no slugRegex",
           str([f.message for f in _row(report, "claim vocabulary").findings]))

        stamp_bad = run_dir / "stamp-bad.json"
        stamp_bad.write_text(json.dumps({"slugRegex": "[a-z][a-z0-9]*(?:-[a-z0-9]+)+", "cite": {
            "pattern": "(DEBT|D|C)-([a-z][a-z0-9]*)", "prefixGroup": 1, "slugGroup": 2,
        }}), encoding="utf-8")
        with mock.patch.object(records, "CLAIMER", stamp_bad):
            report = Report()
            records.check_claim_vocabulary(report)
        ok(bool(_row(report, "claim vocabulary").findings),
           "claim vocabulary: a cite.pattern grammar that differs from the auditor's is refused")
