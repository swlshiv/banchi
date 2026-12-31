#!/usr/bin/env python3
"""`make explain` — what `make check` runs, and what each row of it is worth.

THE COMPOSITION OF `make check` WAS ARGUED AT LENGTH AND PUBLISHED NOWHERE READABLE. Eleven
targets, each with a paragraph in the Makefile saying why it is or is not on the commit path,
what toolchain it needs, and whether it writes — roughly 120 lines of comment spread through a
522-line file, none of it reachable without opening that file. `make help` carried the summary,
and the summary was WRONG: it said `harness + docs-audit + the self-tests + lint + typecheck`
while five more targets ran, and had said so since those five landed. CLAUDE.md caught up; the
front door never did, and nothing compared them.

So the composition is data. The `check registry` row in `scripts/docs-audit.py` reads the
entries' shape, and the `commit path` row reads them against the pre-commit hook.

**THIS FILE DRIVES `make check`, `make ci-check` AND THE CI SHARDS.** Each `shard` field
names the CI shard that runs the entry. `None` means that no shard runs it: a step of a job of
`checks.yml` does, and `SHARDLESS` in `scripts/docs_audit/registry_scopes.py` names the job.
`scripts/checks.py --targets [shard]` prints the targets in registry order; the Makefile runs
them as one `make` call each, so the suite runs in a known order and stops at the first
failure. Adding a check is one entry here and a Makefile rule. Registry order is the run
order: product first, guard self-tests last.

`CHECKS` is a tuple of pure literals for the reason `scripts/status.py`'s
`SOURCES` is: the audit parses it with `ast.literal_eval` rather than importing it, because a
read-only check must not execute the code it is checking.

Stdlib only, no venv, no network — `python3` and not `$(PYTHON)` in the Makefile, same as
`status` and `docs-audit`. A step-away tool that needs `make venv` first is not a step-away
tool.

    scripts/checks.py            the table
    scripts/checks.py <target>   one entry, in full
    scripts/checks.py --targets [shard]   the targets, in run order
"""

from __future__ import annotations

import sys
from typing import List, Sequence

WIDTH = 78


# The `needs` vocabulary, declared rather than spelled freehand per entry. A token nobody
# defined is a token nobody can reason about, and the `check registry` row refuses one — so
# this dict is a reader for itself as well as the renderer's legend.
NEEDS = {
    "python3": "a bare system python3. No venv, no packages.",
    "venv": "`make venv` — the harness needs the anthropic SDK, Pillow and numpy, and `banchi session` needs cryptography.",
    "node": "node on PATH.",
    "app deps": "`npm --prefix app install` — gitignored, so it does not travel to a worktree.",
    "git": "git, and a repository.",
    "bash": "bash, not merely a POSIX sh.",
    "lsof": "lsof, which macOS ships. It is how a pid's working directory and a port's "
            "holders are read; absent, reap-selftest's port cases cannot be posed at all.",
    "sh": "any POSIX sh.",
    "mypy": "mypy, installed by `make venv` from requirements.txt (DEBT61). MYPY_GUARD fails "
            "loudly rather than letting the target no-op.",
    "ruff": "ruff, installed by `make venv` from requirements.txt (D82). RUFF_GUARD fails "
            "loudly rather than letting the target no-op.",
    "claude-settings": "a claude-settings checkout with `npm ci` run in it: `$CLAUDE_SETTINGS_DIR`, "
                       "`~/claude-settings` or the `~/.claude` install link. `scripts/map-check.py` "
                       "fails, and never skips, when it finds none.",
}


# One entry per check, in run order. `shard` is the CI shard that runs it, or None.
#
# `writes` IS A SENTENCE AND NOT A FLAG, and that is deliberate: "it writes" is the start of
# the question D18 asks, never the end of it. An empty string means it writes nothing anywhere.
# The sentence carries the reason a reader needs for D18.
#
# `why_off_commit_path` is empty exactly where `commit_path` is true. The audit checks that
# pairing, because an entry claiming both would be describing nothing.
CHECKS = (
    {
        "target": "harness-1",
        "shard": "product",
        "runs": "$(PYTHON) harness/run.py --part 1",
        "asserts": "Slice 1 of harness/run.py's PARTS of the TESTS list (only part 1 writes the T1 result file; each part runs the T7 checks whose name hashes to it). RECOUNT FROM THERE "
                   "— this entry deliberately carries no number, because a count published "
                   "beside a list is the drift this whole file exists about.",
        "needs": ("venv",),
        "writes": "harness/results/t1*.json, but only when the measurement itself changed — a "
                  "timestamp bump alone is not a change and is not written.",
        "commit_path": False,
        "why_off_commit_path": "It writes, and it needs the venv. D18 keeps a writing thing off "
                               "the path that decides whether a commit proceeds; the Stop hook "
                               "runs it at turn end instead.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "harness-2",
        "shard": "product-2",
        "runs": "$(PYTHON) harness/run.py --part 2",
        "asserts": "Slice 2 of harness/run.py's PARTS of the TESTS list (only part 1 writes the T1 result file; each part runs the T7 checks whose name hashes to it). RECOUNT FROM THERE "
                   "— this entry deliberately carries no number, because a count published "
                   "beside a list is the drift this whole file exists about.",
        "needs": ("venv",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It needs the venv, and the commit hook runs a bare python3.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "harness-3",
        "shard": "product-3",
        "runs": "$(PYTHON) harness/run.py --part 3",
        "asserts": "Slice 3 of harness/run.py's PARTS of the TESTS list (only part 1 writes the T1 result file; each part runs the T7 checks whose name hashes to it). RECOUNT FROM THERE "
                   "— this entry deliberately carries no number, because a count published "
                   "beside a list is the drift this whole file exists about.",
        "needs": ("venv",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It needs the venv, and the commit hook runs a bare python3.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "unit",
        "shard": None,
        "runs": "npm --prefix app run unit",
        "asserts": "The unit tier: logic and data cases in app/tests/unit/*.unit.ts, run by "
                   "Playwright's runner with no browser and no dev server. Today: the tab "
                   "title function over every ROUTES entry.",
        "needs": ("node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It runs node, and the commit hook runs a bare python3.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "docs-audit",
        "shard": None,
        "runs": "python3 scripts/docs-audit.py",
        "asserts": "Every reference in the markdown resolves against the code it names. Exit 1 "
                   "is provably wrong and blocks; exit 2 is the coupling question, printed and "
                   "allowed (D16).",
        "needs": ("python3",),
        "writes": "",
        "commit_path": True,
        "why_off_commit_path": "",
        "gates": True,
        "governed_by": ("D16", "D18"),
    },
    {
        "target": "map-check",
        "shard": "static",
        "runs": "python3 scripts/map-check.py",
        "asserts": "docs/map/ against the code, by claude-settings' shared plain-english-map "
                   "check: every tracked code file under `map.config.json`'s `mapPaths` has a "
                   "map line, no line names an untracked file, every screen key has a Screens "
                   "line and a trace page, each trace step is reached from an earlier one, and "
                   "each fact line says what its cited symbol holds. A file with no map line "
                   "fails here.",
        "needs": ("python3", "node", "git", "claude-settings"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It needs node and a claude-settings checkout, and the commit "
                               "hook runs a bare python3 with nothing installed.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "map-check-selftest",
        "shard": "static",
        "runs": "python3 scripts/map-check-selftest.py",
        "asserts": "the map check never passes without checking, against stub skills built in a "
                   "run folder: no skill found exits non-zero, a named CLAUDE_SETTINGS_DIR "
                   "with no skill fails and never falls through to another copy, a named dir "
                   "with a skill folder but no map-check.mjs fails, node missing exits "
                   "non-zero, and the skill's own exit code is map-check.py's. Each mutant of "
                   "map-check.py must turn a check red.",
        "needs": ("python3", "node"),
        "writes": "a run folder it makes and removes.",
        "commit_path": False,
        "why_off_commit_path": "map-check's reason exactly: it needs node, and the commit hook "
                               "runs a bare python3 with nothing installed.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "revert-guard",
        "shard": None,
        "runs": "python3 scripts/revert-audit.py branch",
        "asserts": "What this branch would land on origin/main — the clean merge's tree, or "
                   "the branch's diff off the merge-base when the merge conflicts — puts no "
                   "file back the way main had it before a commit in main's last 60, unless a "
                   "commit on the branch names that file. A partial reversal beside real edits "
                   "is a note. On main itself, and in a clone with no origin/main, it allows "
                   "and says so.",
        "needs": ("python3", "git"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It is on the PUSH path, not the commit path: "
                               "scripts/githooks/pre-push runs it on every branch push. The "
                               "question it asks is about origin/main, which a commit never "
                               "consults and a fresh clone may not have, and a commit on a "
                               "branch is not yet a claim about main — the push is.",
        "gates": True,
        "governed_by": ("D42", "D133"),
    },
    {
        "target": "port-agreement",
        "shard": "static",
        "runs": "python3 scripts/port-agreement.py",
        "asserts": "server/ports.py and app/devPort.ts answer the same port for the same "
                   "checkout path. Two languages hold one algorithm and neither can import the "
                   "other; a disagreement is silent and total.",
        "needs": ("python3", "node"),
        "writes": "a temporary directory it makes and removes.",
        "commit_path": False,
        "why_off_commit_path": "It runs node, and the pre-commit hook runs a bare python3 with "
                               "nothing installed — a check needing a toolchain would fail on a "
                               "machine that has none rather than on a defect.",
        "gates": True,
        "governed_by": ("D18", "D43"),
    },
    {
        "target": "set-hint-agreement",
        "shard": "static",
        "runs": "python3 scripts/set-hint-agreement.py",
        "asserts": "The capture screen and the export fetch resolve a set hint alike. The same "
                   "shape as port-agreement one decision over, and worse when it drifts: a "
                   "verdict shown at the rig gets trusted.",
        "needs": ("python3", "node"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "node again, so it is off the commit path for port-agreement's "
                               "reason: the git hook runs a bare python3.",
        "gates": True,
        "governed_by": ("D18", "D65", "D76"),
    },
    {
        "target": "readiness-agreement",
        "shard": "static",
        "runs": "python3 scripts/readiness-agreement.py",
        "asserts": "`app/src/readiness.ts` against `pipeline/decisions.py:blocking`, which it "
                   "re-implements on purpose (D54 — the screen settles on the keystroke, so a "
                   "server-computed answer would lag it). An AST walk of the Python against "
                   "this file's own flat literals: the two refusal reasons, FLOOR_CHOICE, "
                   "FLAT_KEY, and every `decisions.py:<line>` citation in the header. A third "
                   "refusal reason in Python with no third here is a refusal the screen cannot "
                   "show, and until 2026-09-17 only a person reading both files would find it. "
                   "The file was SHAPED to be audited in 2026-09-02 and nothing read it until "
                   "now; its header claimed this target existed for five days before it did.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "Not the toolchain — this one needs a bare python3 and would "
                               "run in the hook. The commit path is two checks by choice, and "
                               "widening it is its own decision rather than a thing a new "
                               "reader does on the way in.",
        "gates": True,
        "governed_by": ("D18", "D54", "D149"),
    },
    {
        "target": "screen-freshness",
        "shard": None,
        "runs": "node scripts/screen-freshness.mjs",
        "asserts": "Every server write in app/src has a way back — a re-read, an invalidation "
                   "signal, or a reason in the code why none is owed. It finds NOTHING today: "
                   "it guards write number 39, not a bug that exists.",
        "needs": ("node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "port-agreement's reason exactly — it runs node, and the git "
                               "hook runs bare.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "screen-freshness-selftest",
        "shard": None,
        "runs": "node scripts/screen-freshness.mjs --self-test",
        "asserts": "The freshness guard's own classifier, against pinned cases in both "
                   "directions: a write with a re-read after it, the same write with nothing "
                   "after it, a write behind a module-level wrapper with evidence at the "
                   "caller, the same wrapper with no caller that re-reads — plus the one blind "
                   "spot it CANNOT catch, pinned so it cannot change silently.",
        "needs": ("node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "screen-freshness' reason exactly — it runs node, and the git "
                               "hook runs bare.",
        "gates": True,
        "why": "IT WAS ON NO TARGET AT ALL UNTIL 2026-09-12, and it was RED on main while the "
               "plain `screen-freshness` beside it passed and printed \"run --self-test\". So "
               "the check told the operator to run the check that was red, and nothing made "
               "them. That is the whole shape of a rule with no reader, and it is why this "
               "one is gated now rather than argued about: PR #307 filled the 17 exports its "
               "RECORDED table was missing, so the gate is safe and costs one node process.",
        "governed_by": ("D18", "D173"),
    },
    {
        "target": "sigil-check",
        "shard": "static",
        "runs": "python3 scripts/sigil-check.py --self-test && python3 scripts/sigil-check.py",
        "asserts": "A bare `#` on an owner-side screen draws D58's COUNT and never the store "
                   "key. Three renderers spelled both with one sigil — the sticky section "
                   "header in count space, the neighbour row and the departed key from the "
                   "index — and on box 3 those spaces are 76 apart, so `#27` named two "
                   "different cards on one screen. Text-matched and therefore narrow: it "
                   "refuses a `#` composed from an expression naming `index`, and a renamed "
                   "local walks past it (docs/debts/).",
        "needs": ("python3",),
        "writes": "",
        "commit_path": True,
        "why_off_commit_path": "",
        "gates": True,
        "governed_by": ("D58", "D68", "D92"),
    },
    {
        "target": "pytypes",
        "shard": "static",
        "runs": "mypy --strict --follow-imports=silent store/orders.py",
        "asserts": "store/orders.py type-checks under `mypy --strict`, alone: imports are followed "
                   "silently, so only that file's own errors count. The one Python module held to a "
                   "type checker so far (DEBT61). Kind: likely risk, a type slip in the ledger "
                   "that the harness does not exercise; the owner's ruling is try-one on this "
                   "module (waiting page, DEBT61 item 8).",
        "needs": ("venv", "mypy"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "The git hook runs a bare python3, and mypy lives in the venv.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "css-var-check",
        "shard": None,
        "runs": "python3 scripts/css-var-check.py",
        "asserts": "A `var(--x)` with no fallback, where `--x` is defined nowhere — the whole "
                   "declaration drops silently, with no console warning. Five of these "
                   "accumulated across four screens (2026-09-20 UX review, Tier 1 item 1): two "
                   "misspellings of a real token, three reaching for a token never defined. "
                   "References are read from BOTH `.css` and `.ts`/`.tsx` (a plain or "
                   "template-literal string such as `'var(--bn-ok)'` is not stripped, only "
                   "comments are) — the check shipped reading `.css` only, and a reviewer's "
                   "mutation of a real Gallery.tsx reference exited 0 the same day. A "
                   "definition is collected from a `.css` declaration or from a TS/TSX "
                   "`style={{...}}` span's own runtime set (`style={{ '--x': ... }}`, a "
                   "bracket computed key, `.setProperty('--x', ...)`), measured across the "
                   "tree before those three shapes were chosen — the first two are read only "
                   "inside that span, by brace-counting, so an unrelated object literal whose "
                   "key happens to be spelled like a token cannot mask a real finding. "
                   "`var(--x, fallback)` is never a finding — the fallback IS the definition.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "not armed in scripts/githooks/pre-commit — `make check` is "
                               "where it runs today. Nothing here stops it joining the hook "
                               "the way sigil-check.py did; it simply has not been asked.",
        "gates": True,
        "governed_by": ("D18", "D173"),
    },
    {
        "target": "css-var-check-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/css-var-check.py --self-test",
        "asserts": "the guard sees its own subject before it is trusted: a genuinely undefined "
                   "`var()` fails, one with a fallback passes, one defined only from TSX "
                   "passes, a reference or definition written only in a comment is ignored, "
                   "an `@media` block is scanned like anywhere else, the two real "
                   "misspellings this check was built to catch (`--bn-r-md`, "
                   "`--bn-radius-md`) are caught, an undefined `var()` inside a TSX inline "
                   "style STRING is caught (the Gallery.tsx gap a reviewer found), and a "
                   "quoted key outside any `style={{...}}` span does not count as a "
                   "definition (the latent gap the same review named).",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "css-var-check's reason exactly — not armed in "
                               "scripts/githooks/pre-commit, `make check` only.",
        "gates": True,
        "governed_by": ("D18", "D173"),
    },
    {
        "target": "full-run-proof-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/full-run-proof-selftest.py",
        "asserts": "scripts/full-run-proof.py skips the heavy jobs of a run by hand only on proven work: the same "
                   "commit, the same tree under another commit, and a commit that only joins a proven head with "
                   "main. It runs in full on a change of its own, a red or cancelled run, a run that is not a "
                   "full run by hand, `again`, a failed read and every other event. The wiring in checks.yml "
                   "holds too: the input `again`, and the three heavy jobs read the answer in their job-level if.",
        "needs": ("python3", "git"),
        "writes": "throwaway repositories in a run folder it makes and removes.",
        "commit_path": False,
        "why_off_commit_path": "It builds repositories and commits in them, and the commit hook writes nothing.",
        "gates": True,
        "governed_by": ("D18", "D136"),
    },
    {
        "target": "hand-search-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/hand-search-selftest.py",
        "asserts": "app/eslint.config.js's HAND_SEARCH_RULES sees every shape D271 names, "
                   "on the real `npx eslint --stdin`: each of `includes`/`startsWith`/"
                   "`endsWith`/`indexOf` is a finding when the receiver is folded "
                   "(`toLowerCase` or `toLocaleLowerCase`), and is not a finding bare — the "
                   "round-one rule caught only `.includes` over `.toLowerCase`, and let the "
                   "other three methods and `toLocaleLowerCase` through silently. Two cases "
                   "prove the fold on the ARGUMENT instead of the receiver "
                   "(`x.includes(y.toLowerCase())`) is caught too. An "
                   "eslint-disable-next-line exemption still silences a real hit, and the "
                   "same finding under `tests/` is not a finding (the tests/-exemption "
                   "block). SCREEN_KEY_RULES too: a `keydown` listener on `window` or "
                   "`document` is a finding in a screen, and not in `app/src/kit/` or a "
                   "file listed as a layer's own key.",
        "needs": ("python3", "node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "it shells out to the real `npx eslint`, so it needs node — "
                               "not armed in scripts/githooks/pre-commit, `make check` only.",
        "gates": True,
        "governed_by": ("D18", "D271"),
    },
    {
        "target": "token-literal-check",
        "shard": None,
        "runs": "python3 scripts/token-literal-check.py",
        "asserts": "No number is typed in a stylesheet where a token belongs (D256): any typed "
                   "weight, layer, ring (outline, its width and offset), line height and corner, also "
                   "inside `font`, and a font size, tracking, spacing or duration that equals a token, "
                   "or a spacing value on no rung. Legal: var(), calc(), a color function, a keyword, "
                   "0, a corner of 50%, a line height of 1 and everything inside @font-face. Sheets are "
                   "read through scripts/css-declarations.mjs (postcss). Each standing offense is one "
                   "entry of scripts/token-literal-check.json: an unnamed offense fails, an entry with "
                   "no offense fails, and the list may not hold more than at the merge-base "
                   "(scripts/only_shrinks.py). scripts/token-literal-allow.json excuses a named "
                   "one-off, refused if it matches no typed number.",
        "needs": ("python3", "node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "not armed in scripts/githooks/pre-commit — css-var-check's "
                               "reason exactly. `make check` is where it runs.",
        "gates": True,
        "governed_by": ("D18", "D173", "D256", "D275", "D280"),
    },
    {
        "target": "kit-adoption",
        "shard": "static",
        "runs": "node scripts/kit-adoption.mjs",
        "asserts": "Every screen inherits the page scaffold (D275). R1: every "
                   "`ROUTES` view in app/src/App.tsx renders `<Page>` from the kit, directly "
                   "or through a screen component it renders, at any depth. R2: outside "
                   "app/src/kit/, no dialog role or native `<dialog>`, no search input "
                   "outside SearchField.tsx, no raw `<select>`, no kit-reserved class name, "
                   "no hand-rolled date format outside dates.ts, no hand-rolled dollar "
                   "amount outside money.ts. R3: outside app/src/kit/ and the named "
                   "exceptions, no raw control or heading, no import of a part the kit "
                   "replaces, no card fact written by hand, and no paint in a screen sheet "
                   "or style prop. Read from the TypeScript AST and postcss, with each "
                   "heuristic's edge stated in the script's header. "
                   "scripts/kit-adoption-allow.json is a SHRINKING offender list, file -> "
                   "rule -> lane, and for R3 one entry for each offence: an unlisted "
                   "violation fails, a stale entry fails, and a key or offence the list "
                   "at the merge-base with origin/main does not hold fails, "
                   "unless its rule is not defined at the merge-base (a rule born on the "
                   "branch; printed with its reason) and no rule the merge-base defines is "
                   "missing at HEAD. Read-only git; fails open, printed, "
                   "with no merge-base or no list there. Never a pinned count.",
        "needs": ("node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It needs app/node_modules for typescript, which a fresh "
                               "clone does not have until `npm ci`. `make check` is where "
                               "it runs.",
        "gates": True,
        "governed_by": ("D18", "D173"),
    },
    {
        "target": "ignore-check",
        "shard": "static",
        "runs": "sh scripts/ignore-check.sh",
        "asserts": "Every path a worktree provisions is gitignored — as a file, as a directory "
                   "and as a symlink (D47).",
        "needs": ("sh", "git"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "D18, plus one of its own: it asks about local PROVISIONING, so "
                               "a fresh clone with none of these paths present would fail a "
                               "commit over nothing.",
        "gates": True,
        "governed_by": ("D18", "D47"),
    },
    {
        "target": "lint",
        "shard": "static",
        "runs": "npm --prefix app run lint; ruff check . (ruff.toml)",
        "asserts": "eslint over app/, one rule per bug this project caught itself, plus ruff "
                   "over the Python packages on a slice measured against this tree — pyflakes, "
                   "bugbear, flake8-simplify, never ruff's own ~900-rule default (D82). No "
                   "`--fix`, in either language, per D18.",
        "needs": ("node", "app deps", "venv", "ruff"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It runs node, and the git hook runs a bare python3.",
        "gates": True,
        "governed_by": ("D18", "D82"),
    },
    {
        "target": "typecheck",
        "shard": None,
        "runs": "npm --prefix app run typecheck",
        "asserts": "tsc --noEmit over app/.",
        "needs": ("node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "It runs node, and the git hook runs a bare python3.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "audit-self-test",
        "shard": "guards-1",
        "runs": "python3 scripts/docs-audit.py --self-test",
        "asserts": "The auditor's own extractors, against fixtures it builds and destroys. It "
                   "sat red and unnoticed until 2026-08-24 because nothing ran it at all.",
        "needs": ("python3",),
        "writes": "a temporary directory it makes and removes.",
        "commit_path": False,
        "why_off_commit_path": "D18: `--self-test` is the one mode of docs-audit.py that "
                               "writes, and nothing that writes may run on the path that "
                               "decides whether a commit proceeds. `make check` is invoked by a "
                               "person, so it is not that path.",
        "gates": True,
        "governed_by": ("D16", "D18"),
    },
    {
        "target": "mutate-anchors",
        "shard": "guards-1",
        "runs": "python3 scripts/mutate-guards.py --verify-anchors",
        "asserts": "Every mutation in `scripts/mutate-guards.py` still has its anchor text "
                   "present exactly once in the guard it targets. 35 arms over 6 guards, in "
                   "0.03s. THE ROT CHECK AND NOT THE PROOF: `make mutate-guards` is what runs "
                   "the mutations, at 190s, and is off every list for that reason. This is the "
                   "half that catches a guard reworded past its own mutation — the corpus goes "
                   "on reporting a count while proving nothing, which is precisely how the "
                   "PROSE arm counts rotted (the sentence at :378 in this file says its own "
                   "number was wrong once). A behaviour-preserving reword of one anchored line "
                   "takes this from 35 verified to `1 of 35 stale`, exit 1. It also fails when a "
                   "tracked product file holds a leftover `# MUTATED` comment.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "Not the toolchain and not the runtime — it needs a bare python3 "
                               "and costs 0.03s. The commit path is two checks by choice.",
        "gates": True,
        "governed_by": ("D18", "D173"),
    },
    {
        "target": "githooks-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/githooks-selftest.sh",
        "asserts": "D42's two hooks over main, exercised in a bare repo and a clone built for "
                   "the run. A refusal must carry the hooks' own `REFUSED:` marker, so git's "
                   "own refusals cannot score as the guard's.",
        "needs": ("bash", "git"),
        "writes": "a bare repo, a clone, commits and pushes, all under `mktemp -d`.",
        "commit_path": False,
        "why_off_commit_path": "D18, and a second reason of its own: it exercises the guard by "
                               "VIOLATING it, so a version on the commit path would be refusing "
                               "its own commits.",
        "gates": True,
        "governed_by": ("D18", "D42"),
    },
    {
        "target": "revert-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/revert-audit.py selftest",
        "asserts": "The revert guard, against a throwaway origin and clone that rebuild the "
                   "#218/#221 sequence: a deletion merged, a branch cut from before it that "
                   "merges main keeping `ours` and squashes onto main. Ten cases: the fixture's "
                   "own arming, the squash refused, the history walk naming the merge AND the "
                   "deleting commit inside it, a clean branch allowed, a partial reversal "
                   "noted and allowed, a declared restoration allowed, a silent one refused at "
                   "hunk level, the escape hatch honoured, and main itself landing nothing.",
        "needs": ("python3", "git"),
        "writes": "a bare repo and a clone, under `mktemp -d`.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes — and githooks-selftest's second reason: it "
                               "drives the guard by defeating it.",
        "gates": True,
        "governed_by": ("D18", "D42", "D133"),
    },
    {
        "target": "decisions-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/split-decisions.py --selftest",
        "asserts": "`docs/decisions/` is a complete, well-formed set: every file "
                   "`ORDER.json` names is present, every markdown file present is named, no "
                   "id appears in two files, and the reassembly still ends in a newline. The "
                   "duplicate arm is the one a directory newly needs — one entry copied "
                   "rather than moved puts `# D58` in two files, which a single document "
                   "could not express and nothing else would notice. It does NOT hash the "
                   "live corpus: editing an entry is the normal way this corpus changes, and "
                   "a digest over the whole thing would go red on the next decision entry "
                   "and blame a routine append for a loss that had not happened. The "
                   "historical claim — that the split itself lost nothing — is "
                   "`--verify-split REF`, which reads both sides out of git.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "Nothing here is urgent enough to pay for on every commit: a "
                               "corpus that has lost a file fails `decision ids` and "
                               "`decision index` in the same run, so the commit gate already "
                               "refuses the damage this names. It is in `check` and "
                               "`ci-check` for the earlier, clearer message.",
        "gates": True,
        "governed_by": ("D16", "D18", "D60", "D160"),
    },
    {
        "target": "debts-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/split-debts.py --selftest",
        "asserts": "`docs/debts/` is a complete, well-formed set — the debts twin of "
                   "`decisions-selftest`, same shape: every file `ORDER.json` names is "
                   "present, every markdown file present is named, no id appears in two "
                   "files, and the reassembly still ends in a newline. It does NOT hash the "
                   "live corpus for the same reason `decisions-selftest` does not: editing "
                   "a finding is the normal way this corpus changes. The historical claim "
                   "that the split itself lost nothing is `--verify-split REF`.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "Same argument as `decisions-selftest`: a corpus that has "
                               "lost a file fails `debt ids` and `debt index` in the same "
                               "run, so the commit gate already refuses the damage this "
                               "names. It is in `check` and `ci-check` for the earlier, "
                               "clearer message.",
        "gates": True,
        "governed_by": ("D16", "D18", "D149", "D160"),
    },
    {
        "target": "gates-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/split-gates.py --selftest",
        "asserts": "`docs/gates/` is a complete, well-formed set: every file `ORDER.json` "
                   "names is present, every markdown file present is named, no step id "
                   "appears in both the shipped and open lists, and the corpus meets its "
                   "pinned non-vacuity floor (>=9 contract entries T1..T9, >=5 run entries, "
                   ">=15 shipped steps) — a parser finding nothing over a renamed heading is "
                   "reported as BROKEN, never as a clean tree. It does NOT hash the live "
                   "corpus, for `decisions-selftest`'s own reason: editing an entry is the "
                   "normal way this corpus changes. The historical claim — that the split "
                   "itself lost nothing — is `--verify-split REF`, which reads both sides "
                   "out of git.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "Nothing here is urgent enough to pay for on every commit: a "
                               "corpus that has lost a file fails `gates structure` and "
                               "`build order mirror` in the same run, so the commit gate "
                               "already refuses the damage this names. It is in `check` and "
                               "`ci-check` for the earlier, clearer message.",
        "gates": True,
        "governed_by": ("D16", "D18", "D80", "D160"),
    },
    {
        "target": "submission-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/submission-selftest.py",
        "asserts": "store/submissions.py — the claim table that refuses a second `identify` "
                   "press over cards a live run is already paying to read — by violating it "
                   "against a throwaway store. The two concurrent cases are real separate "
                   "processes racing a real flock over one card, and the first of them "
                   "REPRODUCES the bug rather than asserting about it: the children run the "
                   "check-then-claim order anybody writes first and both buy the same card. "
                   "Then the disjoint selections in one drawer that the box form refuses, the "
                   "press spanning drawers that the box form cannot see at all, a holder "
                   "killed with -9 whose claim must keep blocking and become releasable, and "
                   "the FIGURES — rows live and CARDS locked — because a table that claimed "
                   "nothing would pass every outcome assertion here.",
        "needs": ("python3",),
        "writes": "one sqlite store per case and two short-lived processes, all under "
                  "`mktemp -d`. `BANCHI_HOME` is repointed for every case, so the "
                  "operator's own store is never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store and it signals processes. Same "
                               "standing as janitor-selftest and reap-selftest.",
        "gates": True,
        "governed_by": ("D7", "D18", "D180", "D88"),
    },
    {
        "target": "cid-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/cid-selftest.py",
        "asserts": "D172's stable card name and the photograph store filed under it, by "
                   "violating both against a throwaway store. The naming's SOURCE CENSUS, "
                   "because every row gets a value and a count of them cannot tell a correct "
                   "seeding from one nothing checked; a name stripped by an older build "
                   "re-issued BYTE-IDENTICALLY, which is the whole argument against an "
                   "allocator; the three value shapes that have never fired in production, "
                   "PROVOKED rather than asserted over; the forward-version guard; a `-9` "
                   "mid-transaction leaving the store unchanged; the relocation's per-card "
                   "link-verify-unlink, its resumption, and its refusal of a file whose bytes "
                   "are not the card's; and a re-shoot excused by a RECORDED digest, with the "
                   "audit going red when that digest is mutated. Two cases COUNT FILESYSTEM "
                   "CALLS — a renumber renames nothing where it was N-k renames and N-k "
                   "sidecar rewrites, and a move touches no file at all — because an outcome "
                   "assertion cannot see work that no longer happens.",
        "needs": ("python3",),
        "writes": "one sqlite store and one photograph tree per case, all under `mktemp -d`, "
                  "plus one short-lived process. `BANCHI_HOME` is repointed for every case, "
                  "so the operator's own store and their 4.45 GB of photographs are never "
                  "opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store, draws photographs and kills a "
                               "process. Same standing as submission-selftest.",
        "gates": True,
        "governed_by": ("D18", "D26", "D83", "D88", "D89", "D172"),
    },
    {
        "target": "pricearchive-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/pricearchive-selftest.py",
        "asserts": "D254's whole rebuild: resolve_by_sku's three "
                   "tiers (an archive-verified productId, the SKU's own row in a cached "
                   "Filtered Export, the card's own stored fields as the last resort), "
                   "merged_export_rows_by_sku against the store's own `skus` table "
                   "(identity-follows-sku.md lane 4) and against an empty one, "
                   "pipeline/productview.py:"
                   "row_for_sku preferring the skus-table row over a misread stored name, and "
                   "two end-to-end sweep() proofs — a misread card row still resolving "
                   "through its own export row, and an archive-verified id resolving "
                   "through a market that refuses every row it is actually asked to "
                   "resolve — each with its own mutation guard. Also D219's key argument "
                   "(range, not width_days), D231's ranking, D224's chunked resume and "
                   "D231's ledger-row retry, all proved offline against `FakeMarket`/"
                   "`RecordingMarket`, no network.",
        "needs": ("python3",),
        "writes": "one sqlite store, one cached-export CSV tree and one price-history "
                  "archive per case, all under `mktemp -d`. `BANCHI_HOME` is repointed "
                  "for every case, so the operator's own store and their real "
                  "`inventory/.exports/` are never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store and temp export files. Same "
                               "standing as cid-selftest right above it.",
        "gates": True,
        "governed_by": ("D18", "D166", "D219", "D222", "D231", "D224", "D234",
                        "D240", "D254"),
    },
    {
        "target": "archive-review-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/archive-review-selftest.py",
        "asserts": "cli/archive_review.py against a throwaway store, no network: an "
                   "identification refusal reaches the review queue with its photograph "
                   "(under pipeline/variant.py:NO_CATALOG_ROW), a re-run over the same "
                   "refusal adds nothing new and preserves first_seen, a card sharing the "
                   "refused SKU but carrying a DIFFERENT stored number is never queued (the "
                   "Exeggutor shape, D234), a card with no photograph is never queued, a "
                   "network-shaped refusal is never queued, and an already-answered "
                   "position is never re-queued (D167). Mutation-tested: an apply that "
                   "writes the queue mapping directly, skipping Queue.upsert's own "
                   "cleared-entry guard, is shown to silently reopen an answered entry and "
                   "lose its first_seen.",
        "needs": ("python3",),
        "writes": "one sqlite store and one review queue per case, all under `mktemp -d`. "
                  "`BANCHI_HOME` is repointed for every case, so the operator's own store "
                  "is never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store. Same standing as "
                               "pricearchive-selftest right above it.",
        "gates": True,
        "governed_by": ("D167", "D219", "D231", "D234", "D26", "D58", "D89", "D247"),
    },
    {
        "target": "holdings-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/holdings-selftest.py",
        "asserts": "pipeline/holdings.py against fixtures built in the file (D236) — no "
                   "store on disk, no network. On-hand quantity honors TERMINAL_STATES and "
                   "never counts a SOLD copy; a name with an archived reading produces a "
                   "correctly valued point; a name with no reading at all is counted in "
                   "unmarked, never a zero; a genuine calendar gap between two archived "
                   "buckets sets gap_before with no value interpolated into it; a "
                   "priced-None bucket carries no value but no gap either side; a sealed "
                   "ledger SKU absent from cards is counted rather than dropped. Two "
                   "mutation arms: forcing _adjacent to always answer True (the gap "
                   "interpolates) and forcing sealed_excluded_count to always answer 0 (the "
                   "exclusion is dropped), each proven to turn its own assertion red.",
        "needs": ("python3",),
        "writes": "nothing — every fixture (`Inventory`, `PriceArchive`, `Ledger`) is built "
                  "in memory, never a throwaway store on disk.",
        "commit_path": False,
        "why_off_commit_path": "Not D18 — this self-test writes nothing. Off the commit "
                               "path because it is not on the hook's own roster: it is "
                               "PATH GATED into `make check` alone (D247), the same "
                               "placement as pricearchive-selftest right above it, and "
                               "adding a new check to the hook is a separate decision this "
                               "entry does not make.",
        "gates": True,
        "governed_by": ("D278", "D277", "D189", "D212", "D219", "D225", "D236", "D247",
                        ),
    },
    {
        "target": "rosterholdings-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/rosterholdings-selftest.py",
        "asserts": "pipeline/rosterholdings.py against an in-memory roster CSV, SKU list and "
                   "archive (D324) — no store on disk, no network. Only TCG purchases that "
                   "are not canceled are kept, with excluded rows counted by reason; no "
                   "seller, account, order id or url reaches a line or the report text; set "
                   "and name join on the folded keys; two products under one key are "
                   "ambiguous and never valued; an unmatched line is listed by product id on "
                   "both sides; the price is the one Near Mint SKU of the right finish with a "
                   "month market, else unpriced as no_price or printing; every kept line is "
                   "in exactly one bucket; the report opens with the two unknown-units lines "
                   "and carries a priced X of N lines coverage line.",
        "needs": ("python3",),
        "writes": "nothing — the roster is a string, the SKUs a list and the PriceArchive "
                  "is built in memory, never a store on disk.",
        "commit_path": False,
        "why_off_commit_path": "Not D18 — this self-test writes nothing. Off the commit "
                               "path for the same reason as holdings-selftest beside it: "
                               "PATH GATED into `make check` alone (D247), never the hook.",
        "gates": True,
        "governed_by": ("D247", "D324"),
    },
    {
        "target": "identity-checks-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/identity-checks-selftest.py",
        "asserts": "pipeline/identity_checks.py's four stored-data checks against literal "
                   "CardRecord fixtures (D239), and cli/cmd_cards.py's `identity`, `photos` "
                   "and `checks` subcommands against a temp store, no network. One positive and one "
                   "negative arm per check, built from the exact subjects the cited "
                   "decision entry measured (`102/166` in a 298-card Origins, `0934` in a "
                   "132-card ME01, `Shadbow Temple` beside `Shadow Temple`, a "
                   "152-character rules-text name). A mutation arm: a denominator check "
                   "comparing against the first-seen value instead of the dominant one is "
                   "shown to blame the wrong card before the real function is shown to "
                   "survive the same fixture. CLI cases: `cards photos --limit N` moves at most N, "
                   "stamps nothing on a limited pass and `--limit 0` moves none; "
                   "`cards checks` is reached here and nowhere else.",
        "needs": ("python3",),
        "writes": "nothing — every fixture is a literal CardRecord, never a store on disk.",
        "commit_path": False,
        "why_off_commit_path": "Not D18 — this self-test writes nothing. Off the commit "
                               "path for the same reason as holdings-selftest beside it: "
                               "PATH GATED into `make check` alone (D247), never the hook.",
        "gates": True,
        "governed_by": ("D23", "D173", "D234", "D239", "D247"),
    },
    {
        "target": "price-postings-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/price-postings-selftest.py && "
               "python3 scripts/price-postings-selftest.py --mutate-to-upsert",
        "asserts": "store/postings.py's price_postings table against a throwaway store, no "
                   "network (D243). Posting the SAME SKU twice lands TWO rows, both keep "
                   "their own price. replaced is only set when the caller gives one. A "
                   "session that never calls .record() posts nothing. A fresh connection "
                   "reads back what an earlier session wrote. --mutate-to-upsert re-runs "
                   "the whole suite against a copy of store/db.py whose append_postings has "
                   "been rewritten into an upsert keyed on sku — the shape this table must "
                   "never take — and the mutated run MUST fail, or the append-only property "
                   "is not being tested at all. Both invocations are run here; the second "
                   "must itself exit 0 by CATCHING the mutation, never by passing under it.",
        "needs": ("python3",),
        "writes": "one sqlite store per case under `mktemp -d`, plus (for the mutation arm "
                  "only) one throwaway copy of the `store/` package tree with `db.py` "
                  "rewritten in it. `BANCHI_HOME` is repointed for every case, so the "
                  "operator's own store is never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store and, for the mutation arm, a "
                               "temp copy of store/. Same standing as archive-review-selftest "
                               "above it.",
        "gates": True,
        "governed_by": ("D243", "D88", "D212", "D219", "D189", "D247"),
    },
    {
        "target": "product-history-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/product-history-selftest.py",
        "asserts": "pipeline/productview.py and "
                   "server/pipeline_routes.py:do_product_history against a throwaway "
                   "store (D227). A SKU the store has never carried refuses sku_unknown. A "
                   "SKU the store carries but the archive has swept answers straight off "
                   "price_history, with source: archive and no live call — proved by "
                   "pointing the route at an ExplodingMarket that raises if it is ever "
                   "called at all. A SKU the archive has never swept falls through to the "
                   "live reader and answers source: live — proved the opposite way, by "
                   "confirming a FakeMarket was in fact reached. This is `#/product`'s own "
                   "route (D60), a real, screen-reachable caller.",
        "needs": ("python3",),
        "writes": "one sqlite store and one price-history archive per case, all under "
                  "`mktemp -d`. `BANCHI_HOME` is repointed for every case, so the "
                  "operator's own store is never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store. Same standing as "
                               "price-postings-selftest above it.",
        "gates": True,
        "governed_by": ("D278", "D219", "D227", "D247", "D254"),
    },
    {
        "target": "sku-number-contradictions-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/sku-number-contradictions-selftest.py",
        "asserts": "pipeline/sku_number_contradictions.py against literal NumberRecord "
                   "fixtures and duck-typed Market fakes, no store, no network (D242). "
                   "RaisingMarket fails the test if a denominator mismatch ever reaches it. "
                   "FakeMarket exercises MISREAD, SHARED_SKU and UNRESOLVED. A mutation "
                   "arm: a naive first-side-wins resolver picks a wrong, silent winner on "
                   "the SHARED_SKU fixture; the real function reports both sides and picks "
                   "none. This module's one caller "
                   "(`cli/cmd_sku_contradictions.py:run`, `./banchi cards "
                   "contradictions`) is exercised nowhere else.",
        "needs": ("python3",),
        "writes": "nothing — every fixture is a literal NumberRecord, never a store on "
                  "disk.",
        "commit_path": False,
        "why_off_commit_path": "Not D18 — this self-test writes nothing. Off the commit "
                               "path for the same reason as holdings-selftest and "
                               "identity-checks-selftest: PATH GATED into `make check` "
                               "alone (D247), never the hook.",
        "gates": True,
        "governed_by": ("D23", "D167", "D173", "D234", "D242", "D247"),
    },
    {
        "target": "readings-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/readings-selftest.py",
        "asserts": "the cached market-reading table (store/readings.py) and the two-source "
                   "walk that fills it (pipeline/readings.py), by comparing `collect()` "
                   "against an INDEPENDENT reimplementation of the same rule over a "
                   "throwaway store — an empty store, a store with only run tables, a store "
                   "with only a live export, a run and a live export disagreeing on one SKU "
                   "in both directions of which is newer, the newest-by-name live export "
                   "carrying an unparseable filename (must lose to everything and never fall "
                   "back to an older readable file), `readings adopt --write` followed by "
                   "the exact SELECT `_readings()` now performs, two adopts in a row over "
                   "unchanged files (idempotent, no duplicate rows), a new run landing "
                   "between two adopts, and a run directory deleted between two adopts (its "
                   "SKU drops out of the table — a cache refresh, never an accumulating "
                   "ledger), and `readings adopt --write` refusing (exit non-zero, table kept) "
                   "over no source, over a malformed pricing.json alone, and over one "
                   "malformed run among good ones.",
        "needs": ("python3",),
        "writes": "one sqlite store per case, under `mktemp -d`. `BANCHI_HOME` is "
                  "repointed for the whole run, so the operator's own store is never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store. Same standing as "
                               "submission-selftest and cid-selftest.",
        "gates": True,
        "governed_by": ("D189", "D18", "D86", "D88"),
    },
    {
        "target": "skus-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/skus-selftest.py",
        "asserts": "the store-owned SKU table (store/skus.py) and the walk that fills it "
                   "(pipeline/skus.py), docs/specs/identity-follows-sku.md §3.2 lane 0. "
                   "split_condition over every recognized grade plus the sealed exception; "
                   "an empty store; one export with a repeated SKU line folding to one row "
                   "(rows equal distinct ids); a second adopt over an unchanged file "
                   "(no-op); an older file arriving after a newer one already won (STALE, "
                   "never overwrites); a newer file disagreeing with the table (CHANGED, "
                   "exactly one sku_facts_changed event, durably recorded in the store's "
                   "history); a source file vanishing from disk (the row it carried "
                   "survives — no delete path, proved behaviourally and by inspecting "
                   "Skus's own write surface); a live export folding in the same way a "
                   "fetched export does; an unstamped filename skipped rather than "
                   "guessed at; the sku_products/sku_printings views; a genuine "
                   "schema-10-shaped file (table dropped, column dropped, re-stamped) "
                   "opening to 11 with every other table's row count unchanged; and a "
                   "timed fill of the real fixtures/riftbound_export_untouched.csv.",
        "needs": ("python3",),
        "writes": "one sqlite store per case, under `mktemp -d`. `BANCHI_HOME` is "
                  "repointed for the whole run, so the operator's own store is never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store. Same standing as "
                               "readings-selftest and pricearchive-selftest.",
        "gates": True,
        "governed_by": ("D88", "D166", "D189", "D219"),
    },
    {
        "target": "identity-store-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/identity-store-selftest.py",
        "asserts": "Inventory.bind_sku/unbind_sku, the one writer (store/master.py, "
                   "docs/specs/identity-follows-sku.md §4.1 lane 1), and "
                   "record_identification's narrowed write — over an in-memory Inventory "
                   "and a Skus table, no store, no disk. bind_sku stamps name/number/"
                   "printed_total/rarity/set_name/condition off a skus row for a Pokemon "
                   "card (the catalog Number cell split into numerator/denominator, DERIVED "
                   "BY bind_sku ITSELF through store/numbers.catalog_number_fields off the "
                   "caller's number_strategy and the row's own Number cell — a caller "
                   "cannot make it write a number the row does not own, case 11's own "
                   "regression proof), a Riftbound card (the cell kept "
                   "verbatim) and a Riftbound double-sided token cell (`T02 // T03`, no "
                   "`/`-split misfire); the name composer drops a trailing collector "
                   "number (`Stufful - 111/132` -> `Stufful`) through the new store/"
                   "numbers.strip_name_suffix. SkuUnknown and GameMismatch each refuse "
                   "before the card, the events list or the skus table are touched; a "
                   "falsy expected_product_line (the misc game) never refuses; "
                   "UnknownBoundBy refuses an act outside BOUND_BY_ACTS. unbind_sku "
                   "round-trips a rebind back to the first binding — every field but "
                   "bound_at restored exactly, bound_at a fresh stamp on purpose — and "
                   "clears to identity_source=read (identity falls back to read_*) when "
                   "handed no previous sku. record_identification writes only read_name/"
                   "read_number/read_printed_total on a card bind_sku has bound, and the "
                   "identity too on a card with no active binding.",
        "needs": ("python3",),
        "writes": "nothing — an in-memory Inventory and Skus table only, never a store on "
                  "disk.",
        "commit_path": False,
        "why_off_commit_path": "Not D18 — this self-test writes nothing. PATH GATED into "
                               "`make check` alone (D247's own precedent for a self-test "
                               "with nothing to write), never the hook.",
        "gates": True,
        "governed_by": ("D36", "D63", "D67", "D88", "D172", "D183", "D213", "D252"),
    },
    {
        "target": "identity-binding-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/identity-binding-selftest.py",
        "asserts": "pipeline/identity_binding.py, the migration's classifier and the merged "
                   "D242 report (docs/specs/identity-follows-sku.md §5.5, §7, lane 2), "
                   "over plain Card/SkuRow objects, no store. number_agrees's 'equal or "
                   "blank' fold for both number strategies; name_fold_matches's exact-fold "
                   "test; distinct_products_by_line/matching_products' D162 uniqueness "
                   "count, including two SKUs of one product collapsing to one; "
                   "newest_human_sku scoped by captured_at (the '6/53' finding — an act "
                   "before this card's own capture is never credited to it) and taking the "
                   "newest of two; backfill_read matching and falling back; classify_card "
                   "over EVERY class in §7.2's own order (T1, T2, T3, T4s, T4u, T5 — both "
                   "the disputed and the blank arm, T6, sku_unknown), including one arm "
                   "proving T3 is tested before T5 (a human-chosen SKU derives even when "
                   "the read disputes it); audit()'s three §4.3 failures, each proved to "
                   "fire AND to stay silent on a clean fixture; the §5.5 human-bound "
                   "exclusion over every member of APPROVED_BOUND_BY (named that rather "
                   "than HUMAN_BOUND_BY because it now includes migration itself, beside "
                   "the four human acts); held_review_candidates' "
                   "found_by tagging (listing/name/number) and held_review_entry's reason; "
                   "plan_migration/class_counts end to end.",
        "needs": ("python3",),
        "writes": "nothing — plain Card/SkuRow objects in memory only, never a store on "
                  "disk.",
        "commit_path": False,
        "why_off_commit_path": "Not D18 — this self-test writes nothing. `identity-store-"
                               "selftest`'s own precedent: PATH GATED into `make check` "
                               "alone, never the hook.",
        "gates": True,
        "governed_by": ("D63", "D162", "D172", "D242", "D253"),
    },
    {
        "target": "identity-readers-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/identity-readers-selftest.py && "
                "python3 scripts/identity-readers-selftest.py --mutate-identity-fields && "
                "python3 scripts/identity-readers-selftest.py --mutate-no-fallback && "
                "python3 scripts/identity-readers-selftest.py --mutate-no-refusal",
        "asserts": "the evidence readers (identity-follows-sku.md §5.1, lane 4), added on "
                   "a review finding, HIGH, 2026-09-24: reading read_name/read_number/"
                   "read_printed_total unconditionally left cli/requeue.py:identified "
                   "answering None for every open entry and cli/resolve.py:store_payload "
                   "filing a blank identification for a plainly-identified card, on every "
                   "real card measured on a copy of the owner's store. Both builders now "
                   "call cli/resolve.py:card_reading, proved over three in-memory "
                   "fixtures: an old, unbound card whose identity fields ARE its only "
                   "recorded reading; a bound card whose read name DISPUTES its own "
                   "catalog row (D253's own subject), both builders carrying the read, "
                   "never the catalog's; a bound card with no recorded evidence, both "
                   "builders refusing loudly (NoEvidenceRecorded; identification: None) "
                   "rather than echoing the catalog. Three .bak-protected mutations on "
                   "card_reading's own body, each red on exactly the case(s) it breaks: "
                   "reverted to the identity fields outright, the read_* fallback removed "
                   "(lane 4's own first, broken draft), and the refusal line alone "
                   "removed.",
        "needs": ("python3",),
        "writes": "cli/resolve.py itself, three times, mutated and restored through a "
                  "`.bak` copy each time (never `git checkout`) — an in-memory Inventory "
                  "otherwise, never a store on disk.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes (transiently, restored before it returns) "
                               "to a real tracked file rather than a throwaway one; a hook "
                               "context that could be interrupted mid-mutation is not "
                               "where that risk belongs. PATH GATED into `make check` "
                               "alone, identity-store-selftest's own precedent.",
        "gates": True,
        "governed_by": ("D63", "D172", "D213", "D253"),
    },
    {
        "target": "identity-cli-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/identity-cli-selftest.py",
        "asserts": "the CLI writers (cli/cmd_emit.py, cli/cmd_identify.py, cli/cmd_join.py, "
                   "cli/cmd_reconcile.py, docs/specs/identity-follows-sku.md §4.2 lane 3b), "
                   "over a real throwaway store and the real CLI dispatch "
                   "(cli.__main__.main) for the wiring, and a bare in-memory Inventory/Skus "
                   "pair for record_identification's narrowed write. `banchi join` then "
                   "`banchi emit` over a fresh store whose skus table starts empty: the "
                   "bind succeeds only because cmd_emit upserts the matched row before "
                   "calling bind_sku, in the same transaction bind_sku's own docstring "
                   "requires. The bound card's identity (name/number/printed_total/rarity/"
                   "set_name/condition) equals the skus table's row, bound_by is 'join', and "
                   "the row itself is now in the table. A re-identification of an "
                   "already-bound card (cli/cmd_identify.py:_read_disputes_for, exercised "
                   "directly) leaves the bound identity untouched and writes only read_name/"
                   "read_number/read_printed_total, with read_disputes computed against the "
                   "SKU row's own raw payload — True on a disputing read, False on an "
                   "agreeing one, None on an unbound card. `banchi join --export` and "
                   "`banchi reconcile --live` each fold EVERY row of the fixture export "
                   "into the skus table, including a SKU no card in the run matched — never "
                   "only pipeline/join.py:Catalog's D137-narrowed or matched rows. A "
                   "two-game merged emit (Pokemon plus Riftbound, no --split-games) resolves "
                   "each SKU's number_strategy and product_line off its OWN game and binds "
                   "every card of the send. REVIEW FINDING, HIGH, on commit 1b5c90e5: a card "
                   "re-identified between join and emit, disputing the row join already "
                   "matched, is withheld before anything is written for it — absent from "
                   "import.csv, no pushed count, no posting, no set_state, the card "
                   "byte-for-byte untouched — and routed to review under D253's "
                   "routing.NAME_DISPUTED, with JoinReport.ok's own closure invariant "
                   "(cards_in vs cards_out) kept rather than tripped.",
        "needs": ("python3",),
        "writes": "one sqlite store per case, under `mktemp -d`. `BANCHI_HOME` is "
                  "repointed for the whole run, so the operator's own store is never opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store. Same standing as "
                               "skus-selftest and identity-store-selftest.",
        "gates": True,
        "governed_by": ("D25", "D36", "D63", "D65", "D87", "D104", "D137", "D166", "D172",
                         "D213", "D253"),
    },
    {
        "target": "janitor-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/janitor-selftest.sh",
        "asserts": "scripts/janitor.py (--teardown), against a throwaway "
                   "clone with a fake liveness oracle and real processes in their own process "
                   "groups. The cases that matter: a leaving session must not count itself as "
                   "somebody else, and every unreadable liveness answer reads as live. The "
                   "machine sweep is claude-settings' and is proved there.",
        "needs": ("python3", "bash", "git"),
        "writes": "a clone, a linked worktree or two and a few short-lived processes, all "
                  "under `mktemp -d`.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes, and it signals processes. It drives a "
                               "tool that can delete a worktree.",
        "gates": True,
        "governed_by": ("D18", "D138"),
    },
    {
        "target": "worktree-create-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/worktree-create-selftest.sh",
        "asserts": "scripts/worktree-create.sh's fallback, with HOME an empty folder so that the "
                   "shared session-setup command is not reached, in a throwaway repo with an "
                   "origin: creations four at once, five rounds, one with a `cwd` in its payload "
                   "and one that waits for a held file lock all exit 0 and print their path "
                   "alone, 24 trees and 23 branches exist, and no .git/config.lock is left. Red "
                   "on the hook without --no-track, and without the flock call.",
        "needs": ("python3", "bash", "git"),
        "writes": "a bare origin, a clone and twenty-three linked worktrees, all in a run folder.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp repo and twenty-three worktrees.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "cloud-setup-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/cloud-setup-selftest.sh",
        "asserts": "scripts/worktree-guard.sh run in a throwaway primary clone, with npm, "
                   "python3.12 and claude-settings' session-setup stubbed: with "
                   "CLAUDE_CODE_REMOTE=true it starts the shared command on the clone, which "
                   "installs the Python and app packages and arms the git hooks, and a failed "
                   "command still exits 0. Without the command it says so. Without the mark, as "
                   "on the owner's Mac, it installs and arms nothing. scripts/venv-files.py "
                   "installs again when the digest of requirements.txt moves, leaves no digest "
                   "after a failed install, and installs nothing for a current .venv. "
                   "scripts/harness-files.sh says a missing source and exits 0, and on a failed "
                   "copy exits 1 and leaves no harness/.cache.",
        "needs": ("python3", "bash", "git"),
        "writes": "throwaway clones and worktrees of them, all under `mktemp -d`.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes temp repos.",
        "gates": True,
        "governed_by": ("D18", "D257"),
    },
    {
        "target": "session-teardown-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/session-teardown-selftest.sh",
        "asserts": "scripts/session-teardown.sh's branch-delete step in a throwaway repo: a "
                   "worktree-* branch already in the local origin/main is deleted, and an "
                   "unmerged one is kept.",
        "needs": ("python3", "bash", "git"),
        "writes": "a bare origin, a clone and linked worktrees, all under `mktemp -d`.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp repo and removes worktrees.",
        "gates": True,
        "governed_by": ("D18", "D138"),
    },
    {
        "target": "reap-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/reap-selftest.sh",
        "asserts": "scripts/reap.py, against a throwaway checkout, a throwaway sibling "
                   "directory standing in for everywhere-else, and real processes in their own "
                   "process groups. BOTH INCIDENTS ARE CASES rather than prose: `pkill -f "
                   "<name>` where a stranger also matches, and `for p in $(lsof -ti tcp:PORT); "
                   "do kill $p; done` where a CLIENT holds the port. The cases that matter "
                   "either way are the two edges — that a stranger's process is refused AND "
                   "survives, and that the session's own is still killable, because a guard "
                   "that breaks cleanup is one that gets switched off.",
        "needs": ("python3", "bash", "git", "lsof"),
        "writes": "a git repo, two scripts, a `.serve/` pidfile and four short-lived "
                  "processes, all under `mktemp -d`. It signals only what it spawned.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes, and it signals processes. It drives the one "
                               "guard here that can refuse a shell command outright.",
        "gates": True,
        "governed_by": ("D18", "D138", "D127"),
    },
    {
        "target": "silent-write-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/silent-write-selftest.sh",
        "asserts": "scripts/silent-write-guard.py, the PreToolUse hook that refuses a git "
                   "write whose own output is discarded. THE INCIDENT IS REPRODUCED rather "
                   "than asserted about: a throwaway repository with a pre-commit hook that "
                   "refuses, the 2026-09-12 command run verbatim, and the proof that "
                   "`git log --oneline -1` then answers with the PREVIOUS commit — the stale "
                   "read that was reported as `pushed`. The half that decides whether this "
                   "guard survives is the false positives, and each is RUN in the fixture "
                   "before it is scored: `git rev-parse … 2>/dev/null`, `git fetch origin -q "
                   "2>/dev/null`, `git merge --abort 2>/dev/null`, `git merge-tree`, "
                   "`make revert-selftest`, and a quoted `>/dev/null` inside a commit message. "
                   "The refusal's own text is scored too — a refusal that does not print "
                   "`BANCHI_SILENT=off` fails here.",
        "needs": ("python3", "bash", "git"),
        "writes": "a git repository, a pre-commit hook and two commits, all under `mktemp -d`. "
                  "It starts no long-lived process and signals nothing.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp repository and makes real commits in "
                               "it. Same standing as reap-selftest beside it, whose guard it "
                               "copies its fail-open asymmetry from.",
        "gates": True,
        "governed_by": ("D18", "D42", "D127"),
    },
    {
        "target": "guard-shell-selftest",
        "shard": "guards-1",
        "runs": "bash scripts/guard-shell-selftest.sh",
        "asserts": "scripts/guard-shell.py, the PreToolUse hook that refuses three shell "
                   "mistakes this repo has already paid for: a write outside this checkout, "
                   "a polling loop and a narrated wait. "
                   "ALL THREE INCIDENTS ARE "
                   "PERFORMED rather than asserted about — a real worktree whose root differs "
                   "from its main checkout's, "
                   "`pgrep -f` really matching a process that merely NAMES its pattern, and "
                   "the narrated wait below. The "
                   "half that decides whether the guard survives is the false positives, and "
                   "the git ones are RUN in the fixture before they are scored: "
                   "a pid wait, a bounded retry, and every `git`/`gh` line "
                   "swept out of "
                   "this repo's own tooling. Each hatch is scored in both of "
                   "its forms, and the clause table is READ rather than retyped, so a new "
                   "clause with no hatch fails here instead of shipping unescapable. "
                   "A NINTH CLAUSE LANDED 2026-09-20 and is the one that names its subjects "
                   "rather than resolving them: a command that waits for minutes while "
                   "narrating, piped into a truncating filter or redirected away. Its "
                   "incident is performed here too — a real narrator, a real pipe and a real "
                   "`tail`, measured at 0 bytes delivered mid-run and 2 of 5 lines kept — and "
                   "its named roster is RECONCILED against the heartbeat constant in the file "
                   "that runs each command it names. Thirteen must-never-refuse cases carry "
                   "that clause, because a general form of it would fire on honest work every "
                   "day.",
        "needs": ("python3", "bash", "git"),
        "writes": "a git repository, a linked worktree, two commits, a symlink and one "
                  "short-lived decoy process, all under `mktemp -d`. It signals only what it "
                  "spawned there.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp repository, adds a worktree to it and "
                               "makes real commits. Same standing as silent-write-selftest "
                               "beside it, whose parser its guard shares.",
        "gates": True,
        "governed_by": ("D18", "D43", "D127", "D171", "D173"),
    },
    {
        "target": "suite-lock-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/suite-lock.py selftest",
        "asserts": "scripts/suite-lock.py, by violating it: a holder, a second run refused, a "
                   "`--wait` that queues and announces itself, and a holder killed with -9 to "
                   "prove the OS releases what it took. That last case is the whole argument "
                   "for `flock` over a pidfile, and it is the one a reader would otherwise "
                   "have to take on trust.",
        "needs": ("python3",),
        "writes": "a lock directory and lock files under `mktemp -d`, reached through "
                  "BANCHI_LOCK_DIR so the real lock is never touched — a self-test that "
                  "took the real one would refuse a suite running in another checkout.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes, and it spawns processes and kills them. It "
                               "also holds a lock for a second or two, and the commit path is "
                               "not a place to queue behind anything.",
        "gates": True,
        "governed_by": ("D18", "D43", "D122"),
    },
    {
        "target": "browser-scope-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/browser-scope.py selftest",
        "asserts": "the browser-matrix classifier's spec map (D215), on "
                   "fixtures and on the real tree: `app/src/kit/` narrows nothing, a real "
                   "screen (`Inventory.tsx`) reaches its own spec and every `routesFromNav(` "
                   "spec but not an unrelated one, an unknown `app/` path and a path carrying "
                   "whitespace both select every spec rather than a guess, and "
                   "`BANCHI_BROWSER_SCOPE=all` does too.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "D16 — it is a self-test rather than a doc check, and it "
                               "belongs beside the other selftests at the end of `check`.",
        "gates": True,
        "governed_by": ("D141", "D18", "D173"),
    },
    {
        "target": "browser-scope-shard-selftest",
        "shard": "guards-1",
        "runs": "python3 scripts/browser-scope-shard-selftest.py",
        "asserts": "the browser shard plan (D136): a narrowed run is "
                   "never slower, and starts no more runners, than whole-file packing; a spec "
                   "that declares one test is never cut; the `shard` line ends in "
                   "`--shard=I/N` for a half and only for a half; and `shard-refresh` gives a "
                   "file listed whole in one run and as halves in another its whole-file time.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "D16 — it is a self-test rather than a doc check, and it "
                               "belongs beside the other selftests at the end of `check`.",
        "gates": True,
        "governed_by": ("D136", "D18", "D173"),
    },
    {
        "target": "serve-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/serve-selftest.py",
        "asserts": "the supervisor's build job (D138), against a throwaway checkout whose "
                   "`vite build` is a shell stub. What is under test is the supervisor and "
                   "never the compiler: that a cold tree builds BEFORE the port opens, that a "
                   "screen edit rebuilds and does not restart the capture child, that a "
                   "Python edit restarts it and does not rebuild, that a failed build leaves "
                   "the previous bundle byte-identical, that every request during a build "
                   "answers 200 — the swap is two renames — and that with no node on PATH the "
                   "API comes up anyway while `GET /` says 503. One gated arm, "
                   "`check_real_build` (BANCHI_SERVE_REAL_BUILD=1, SKIPPED without it), "
                   "swaps the stub for the real `vite build` over a copy of the real `app/`. "
                   "Five mutations were observed "
                   "failing it, including building straight into `dist/`.",
        "needs": ("python3",),
        "writes": "two throwaway checkouts, their `.serve/` directories and the supervisors "
                  "and capture servers running under them, all inside `mktemp -d`. The "
                  "capture port is PINNED with `BANCHI_PORT` to a free socket rather than "
                  "derived: a copy with no `.git` takes a slot from its path "
                  "(D261), and a slot can collide with another worktree's "
                  "where a free socket cannot.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes, and it starts and signals real processes.",
        "gates": True,
        "governed_by": ("D18", "D43", "D138"),
    },
    {
        "target": "sync-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/sync-selftest.py",
        "asserts": "the primary checkout's self-sync, proved by violating it in throwaway "
                   "clones with their own worktrees and a real bare origin. Both parts, from "
                   "one call: a tree parked on a feature branch goes back to main AND main "
                   "fast-forwards to origin/main. And the six refusals, each a real repository "
                   "state rather than a mock — uncommitted TRACKED work, named and never "
                   "discarded; untracked exhaust, which must NOT block a sync; a half-finished "
                   "merge and a stopped rebase, whose markers are a file and a directory; main "
                   "held by another worktree; a local main that is ahead or diverged, which is "
                   "no fast-forward; and a detached HEAD no ref contains. A LINKED WORKTREE IS "
                   "LEFT COMPLETELY ALONE, asked from inside one. One arm arms D42's own "
                   "`reference-transaction` hook and proves BOTH directions: the sync's "
                   "fast-forward is permitted by allow rule 3, and a move to a commit origin "
                   "does not carry is still refused. Its own bugs fail OPEN and silently; a "
                   "fact it cannot read fails CLOSED and loud.",
        "needs": ("python3", "git"),
        "writes": "bare origins, clones and linked worktrees under `mktemp -d`, with real "
                  "commits and real `refs/heads/main` moves in them. NEVER this checkout: the "
                  "subject of a sync is the PRIMARY tree, which on this machine is the owner's "
                  "live rig with a capture server kept alive at login over their real store.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes, and what it writes are branch switches and "
                               "ref moves. Same standing as revert-selftest beside it.",
        "gates": True,
        "governed_by": ("D18", "D42", "D43", "D138", "D158"),
    },
    {
        "target": "verdict-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/verdict-selftest.py",
        "asserts": "app/design-check-reporter.ts, run for real against one passing and one "
                   "failing spec: the verdict, the counts, the failing title and its "
                   "location — file AND line, the line asserted against the probe's own "
                   "source, because Playwright 1.55.1 miscounted it under Node 23+ and the "
                   "verdict named the wrong line (1.58.0 is the floor that counts it "
                   "right, and this arm is what would see a bump bring it back) — the in-flight `running` sentinel (observed by the passing test "
                   "from inside the run, which is the only way to see it that is not a race), "
                   "and that the error text carries no ANSI escapes and no NUL bytes. "
                   "`make docs-audit`'s `verdict file` row is the static half — it reconciles "
                   "the four files that NAME the verdict path and cannot say the reporter "
                   "still works. The regression neither name-checking nor the design suite "
                   "would catch is a @playwright/test bump moving the Reporter API under it: "
                   "every name stays in place and every count goes wrong, and a session reads "
                   "a green verdict off a reporter that stopped counting.",
        "needs": ("python3", "node", "app deps"),
        "writes": "a throwaway tree under `tempfile.TemporaryDirectory()` holding a COPY of the "
                  "reporter, the real app/package.json, a symlink to app/node_modules and two "
                  "generated specs. The copy is what keeps its verdict inside the temporary "
                  "directory: RESULT_FILE is derived from the reporter's own location, so "
                  "running the real file in place would overwrite `.serve/design-check.json` — "
                  "a file a session may be about to read, which would make this check cause "
                  "the false green it exists to prevent.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes, and it shells out to node.",
        "gates": True,
        "governed_by": ("D16", "D18"),
    },
    {
        "target": "js-breakpoints-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/js-breakpoints.py selftest",
        "asserts": "the pure extraction and comparison behind `make docs-audit`'s `js "
                   "breakpoints` row (D123): a JS media-query width is read out of a "
                   "matchMedia-shaped string with comments stripped (a block comment's own "
                   "width does not fool it, and the line number survives the strip), a CSS "
                   "width is read only out of an `@media` block and never an `@container` "
                   "one, `min-width: V` and `max-width: V-1` canonicalize to the same regime "
                   "boundary, a JS breakpoint with no CSS counterpart is reported (RED) and "
                   "the same breakpoint once a stylesheet declares it is clean (GREEN), a "
                   "clean file beside a broken one names only the broken one, and the real "
                   "`app/src` tree has at least one breakpoint on each side to compare.",
        "needs": ("python3",),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "D16 — it is a self-test rather than a doc check, and it "
                               "belongs beside the other selftests at the end of `check`.",
        "gates": True,
        "governed_by": ("D18", "D123", "D173"),
    },
    {
        "target": "subagent-override-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/subagent-override-selftest.py",
        "asserts": "`make docs-audit`'s `subagent override` row, by violating it in a real "
                   "throwaway git repository with a real nested worktree (the shape "
                   "`.claude/worktrees/<name>/` is, and the exact place a 2026-09-19 "
                   "forgotten subagent-model override sat): a clean tree is green; the "
                   "override in the checkout's own settings.local.json is red and named; "
                   "the same override in the NESTED WORKTREE's own settings.local.json is "
                   "red and named by its own path — the case a root-only reader would miss; "
                   "an expiry already past is red; an expiry inside the 24-hour lookahead "
                   "ceiling is GREEN, proving this is not a bare forbid; an expiry past the "
                   "ceiling is red again; and the override in the TRACKED settings.json is "
                   "red regardless of expiry, because no expiry excuses committing it.",
        "needs": ("python3", "git"),
        "writes": "a temporary git repository and a real nested worktree under "
                  "`mktemp -d`, removed at the end of the run — never the real repo's own "
                  "`.claude/` or `.claude/worktrees/`.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temporary git repository and worktree. "
                               "The row it proves runs on every commit regardless, in "
                               "`check_subagent_override`, a Tier 1 row in `ROWS` "
                               "(scripts/docs_audit/rows.py), never `--staged`-narrowed.",
        "gates": True,
        "governed_by": ("D18", "D135", "D173", "D178"),
    },
    {
        "target": "guard-scope-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/guard-scope.py selftest",
        "asserts": "the SECOND path gate: for each of the fifteen guard self-tests in "
                   "`guard-scope.py:ROSTER`, that a subject is derived from its own source "
                   "and every derived subject exists on disk, that the Makefile's wiring "
                   "and the roster name each other in both directions, that a fresh import "
                   "added to a fixture is picked up with no edit to this file, that a "
                   "sub-chain (`ROOT / \"scripts\"` alone) never surfaces as a false subject, "
                   "and the fail-open cases: an unscoped target, `BANCHI_GUARD_SCOPE=all`, "
                   "and a nonexistent head commit all RUN.",
        "needs": ("python3", "git"),
        "writes": "two throwaway fixture files under `tempfile.TemporaryDirectory()`, to "
                  "prove a subject is re-derived rather than cached.",
        "commit_path": False,
        "why_off_commit_path": "D18 — same standing as serve-scope-selftest's own row, "
                               "which this one is the sibling of.",
        "gates": True,
        "governed_by": ("D18", "D247"),
    },
    {
        "target": "tests-for-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/tests-for-selftest.py",
        "asserts": "the per-file suite selector (D247, amended), on the real tree and on fixture "
                   "trees: a TypeScript text read survives a regex literal, a multi-line "
                   "template and a lone quote; `import()` and `python -m` (a shell shim, an "
                   "argv pair) reach their module; a suite that does not parse is still "
                   "printed; a latin-1 module exits 0; the run writes no bytecode; and one "
                   "planted break per language turns the selected suite red and leaves an "
                   "unselected one green.",
        "needs": ("python3", "node", "app deps"),
        "writes": "a run folder under the temp root, which `harness/tests/home.py`'s "
                  "`run_folder` removes, holding fixture trees and one copy of `app/`.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a run folder, and it runs four Playwright "
                               "unit runs and about forty selector runs, about 95 seconds.",
        "gates": True,
        "governed_by": ("D18", "D247"),
    },
    {
        "target": "token-literal-check-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/token-literal-check-selftest.py",
        "asserts": "the guard sees its own subject before it is trusted, each case in a throwaway "
                   "repository with sheets of its own: every typed number of every family is red, a "
                   "token, a calc, a comment, a string and @font-face are green, a last declaration "
                   "with no semicolon is read, an entry with no offense is red copy by copy, a renamed "
                   "selector or a moved rule is no growth, and a list that grew is red.",
        "needs": ("python3", "node", "git", "app deps"),
        "writes": "a run folder under the temp root, which `harness/tests/home.py`'s "
                  "`run_folder` removes.",
        "commit_path": False,
        "why_off_commit_path": "token-literal-check's reason exactly — not armed in "
                               "scripts/githooks/pre-commit, `make check` only.",
        "gates": True,
        "governed_by": ("D18", "D173", "D280"),
    },
    {
        "target": "kit-adoption-selftest",
        "shard": "guards-2",
        "runs": "node scripts/kit-adoption.mjs --self-test && "
                "node scripts/kit-adoption-offenders-selftest.mjs",
        "asserts": "the guard sees its own subject before it is trusted: a route view "
                   "without `<Page>` fails, a component called Page that is not the kit's "
                   "fails, `<Page>` reached through a local or an imported screen component "
                   "passes, `role=\"dialog\"` in a screen fails and inside app/src/kit/ "
                   "passes, a stale allow entry fails, an unlisted violation fails, each R2 "
                   "shape fails and its home file passes, an unknown rule or an empty lane is "
                   "refused, and an unreadable or empty ROUTES table is a loud failure. R1's "
                   "answer does not depend on JSX order, follows any depth and ends a cycle, "
                   "and a default-import view resolves. A new allow key fails against the "
                   "base list for an existing rule, passes for a rule born on the branch, a "
                   "removed one passes, an unread rule definition excuses nothing, and the "
                   "git read sees the committed list and rules at HEAD. "
                   "kit-adoption-offenders-selftest.mjs then turns each R3 rule red and green, "
                   "and holds the offenders list to one entry for each copy. "
                   "The fixtures are in-memory maps, never files.",
        "needs": ("node", "app deps"),
        "writes": "",
        "commit_path": False,
        "why_off_commit_path": "kit-adoption's reason exactly: it needs app/node_modules.",
        "gates": True,
        "governed_by": ("D18", "D173"),
    },
    {
        "target": "port-slots-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/port-slots.py selftest",
        "asserts": "two throwaway trees forced into one port slot, each with a real Vite and a "
                   "real Playwright. With nothing claimed, a test run in one tree refuses the "
                   "other tree's server by name (red with the identity check removed: the run "
                   "passes against the wrong code). After both claim, each holds its own slot, "
                   "server/ports.py and app/devPort.ts answer it alike, a second claim does not "
                   "move it, and the run passes on its own server. A removed tree frees its "
                   "slot, and a damaged registry reads as nothing claimed on both sides.",
        "needs": ("python3", "node", "app deps"),
        "writes": "two throwaway trees and a slot registry under `mktemp -d`, reached through "
                  "BANCHI_SLOT_REGISTRY so the real registry is never touched.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes, starts a Vite and a Playwright run, binds "
                               "ports and stops the processes it started.",
        "gates": True,
        "governed_by": ("D18", "D43", "D261",
                        ),
    },
    {
        "target": "match-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/match-selftest.py",
        "asserts": "FLT-06/04's one forgiving matcher, server side (UX-173). "
                   "server/match.py against every row of app/src/kit/match.cases.json — the "
                   "filtering lane's own case table, so the server matcher is proved "
                   "against the same table the client one is, rather than a second table "
                   "that could drift. Then capture_server._match_rank directly, for the "
                   "number tier's canonical comparison (a bare `54` must never match the "
                   "longer `154/200`, rule 4's own 'never a substring') and its accent "
                   "fold. Then capture_server.do_search end to end against a throwaway "
                   "store, which is the only way to see the FTS5 CANDIDATE-step defect "
                   "UX-173 was filed over: a bare `54/132` or a hyphenated "
                   "`heimerdinger-inventor` never reaching `_match_rank` at all, because "
                   "no token the index holds starts with either spelling.",
        "needs": ("python3",),
        "writes": "one sqlite store per do_search case, under `mktemp -d`. `BANCHI_HOME` "
                  "is repointed for every case, so the operator's own store is never "
                  "opened.",
        "commit_path": False,
        "why_off_commit_path": "D18 — it writes a temp store. Same standing as "
                               "decisions-selftest's cluster, not cid-selftest's — no "
                               "process signalling, no photograph tree.",
        "gates": True,
        "governed_by": ("D166", "D213"),
    },
    {
        "target": "serve-scope-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/serve-scope.py selftest",
        "asserts": "serve-scope.py's own verdicts, its CARRY and SCOPE reconciliation both ways, a CARRY drift it must catch, and its fail-open arms (no merge-base, a failed diff) forced through a stub matcher so a flipped arm goes red. Also that the serve-selftest recipe skips on the skip exit code and nothing else.",
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18", "D247"),
    },
    {
        "target": "demo-record-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/demo-record-selftest.py",
        "asserts": "The demo recorder's child server never hangs on a full output pipe: its stdout is drained for the life of the sweep, against a fake child that floods it.",
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "demo-mirror-daily-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/demo-mirror-daily.py --selftest",
        "asserts": "The weekly mirror's fence refuses a diff that touches any path outside demo-assets/mirror/ (sibling prefix, traversal and a real diff included) and passes a mirror-only one.",
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18",),
    },    {
        "target": "demo-mirror-daily-photos-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/demo-mirror-daily-photos-selftest.py",
        "asserts": "The weekly mirror ships every photograph its bundle names: a new demo-assets/mirror/photos/ file is not ignored, the photo store's own photos/ stays ignored, and a run never merges a bundle whose photographs are not committed. A run also removes its throwaway worktree folder on every exit path, even with a background writer left in the tree. Buyers keep their full names and every address field is blank, and assert_scrubbed accepts that but refuses any filled address field. demo-hold.py publishes on a matching wire digest and holds, exit 0, on a mismatch or a missing one. The launchd job fires weekly.",
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18", "D172"),
    },
    {
        "target": "demo-record-resume-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/demo-record-resume-selftest.py",
        "asserts": 'An interrupted demo recording resumes from its cache of answered routes instead of starting again, against the real functions and a fake collector.',
        "needs": ("python3",),
        "writes": 'a cache directory under a temporary directory.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D193",),
    },
    {
        "target": "demo-record-walkplan-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/demo-record-walkplan-selftest.py",
        "asserts": "The recorder's walk-plan subject list stays small and never grows with the number of open orders.",
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D269",),
    },
    {
        "target": "pricehistory-cache-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/pricehistory-cache-selftest.py",
        "asserts": 'Catalog answers never expire from the price-history cache while current prices keep their own finite lifetime, against a fake clock and a counting fetcher.',
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "pricehistory-offline-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/pricehistory-offline-selftest.py",
        "asserts": 'The price-history fetch retries a retryable failure, gives a host that lost three calls in a row one attempt per call, never refuses a call unsent, and stops the later ranges of a product after one is lost, against a counting fetcher and a fake clock.',
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D278",),
    },
    {
        "target": "cardladder-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/cardladder-selftest.py",
        "asserts": 'The Card Ladder client calls only the six read callables, never `search.cardladder.com`, waits 8 seconds between calls, stops at a rate limit, refreshes its ID token in time and never prints a token, against a fake transport and a fake clock.',
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D320",),
    },
    {
        "target": "session-cookie-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/session-cookie-selftest.py",
        "asserts": 'The session command puts the TCGplayer cookie in .env from a signed-in Chrome profile or the clipboard, asks for --profile when two profiles are signed in, decrypts both shapes of a v10 value, replaces the one line in place and keeps every other byte, never writes the key twice, refuses a pasted header with no TCGAuthTicket_Production, writes nothing when a host refuses the session, and prints no cookie value or full header, against a synthetic Chrome cookie database and a throwaway settings file. The sign-in routes save, refuse and undo the same way over real HTTP: the Mac only, never falling back to the clipboard, and no cookie value in an answer or a log line.',
        "needs": ("venv",),
        "writes": 'a synthetic Chrome folder and a settings file under a temporary directory it creates and removes.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It writes a temp directory, and it needs the venv for `cryptography`.",
        "gates": True,
        "governed_by": ("D069", "D138"),
    },
    {
        "target": "slabs-store-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/slabs-store-selftest.py",
        "asserts": 'The My Slabs tables store a slab, its daily snapshot and its sales once each, write whole or not at all, keep a missing value empty, read back in order and reach an existing store on upgrade, against a throwaway store.',
        "needs": ("python3",),
        "writes": 'a throwaway store under a temporary directory it creates and removes.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It writes a temp store.",
        "gates": True,
        "governed_by": ("D320", "D88"),
    },
    {
        "target": "slabs-routes-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/slabs-routes-selftest.py",
        "asserts": 'The My Slabs routes add a slab by cert through the real Card Ladder client, write its slab, snapshot and sales once, refuse and write nothing on any failed or limited read, keep the pacing and the rate-limit stop across requests, show a slab with no sale as no sales, remove a slab and its sale links in one write while its snapshots and sales stay, refuse a remove while an add runs, need no Card Ladder call to remove and have no sweep, against a fake transport and a throwaway store.',
        "needs": ("python3",),
        "writes": 'a throwaway store under a temporary directory it creates and removes.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It writes a temp store.",
        "gates": True,
        "governed_by": ("D320", "D88", "D196"),
    },
    {
        "target": "repair-born-game-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/repair-born-game-selftest.py",
        "asserts": 'The born-game repair sets the game on cards with a bound SKU, leaves the rest alone, refuses an unmapped SKU by name and writes nothing on a preview.',
        "needs": ("python3",),
        "writes": 'a throwaway store under a temporary directory it creates and removes.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18",),
    },
    {
        "target": "stockimages-cache-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/stockimages-cache-selftest.py",
        "asserts": 'Stock images answer offline from a warmed disk cache and answer nothing, with no network call, when the cache is empty.',
        "needs": ("python3",),
        "writes": 'a cache directory under a temporary directory.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D301",),
    },
    {
        "target": "sku-name-contradictions-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/sku-name-contradictions-selftest.py",
        "asserts": 'The check for one SKU with disagreeing names flags a real contradiction and leaves a short title beside its full name alone.',
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D240", "D242"),
    },
    {
        "target": "pipeline-trends-archive-ids-selftest",
        "shard": "guards-2",
        "runs": "$(PYTHON) scripts/pipeline-trends-archive-ids-selftest.py",
        "asserts": "The trends route reuses the archive's verified product ids and never resolves a product it already covers.",
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D254",),
    },
    {
        "target": "catalog-index-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/catalog-index-selftest.py",
        "asserts": 'The catalog index builder and reader answer correctly over a small synthetic vendor tree.',
        "needs": ("python3",),
        "writes": 'a vendor tree and an index under a temporary directory.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D15", "D18"),
    },
    {
        "target": "offenders-prune-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/offenders-prune.py --selftest",
        "asserts": 'The pruner of the shrinking offender lists deletes only stale entries, re-keys a renamed file and never adds one.',
        "needs": ("python3", "git"),
        "writes": 'a throwaway repository under a temporary directory.',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18", "D280"),
    },
    {
        "target": "readiness-agreement-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/readiness-agreement.py --self-test",
        "asserts": 'The readiness reconciliation goes red on each mutated source and stays green on the clean tree.',
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18", "D54"),
    },
    {
        "target": "error-words-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/error-words.py --self-test",
        "asserts": 'The refusal-text scanner flags each planted machine word and exception text, and passes a first-party relay.',
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18", "D196"),
    },
    {
        "target": "d240-tolerance-selftest",
        "shard": "guards-2",
        "runs": "python3 scripts/d240-tolerance-fit.py",
        "asserts": 'At the fitted name tolerance every near-miss fixture is trusted and every misread is flagged.',
        "needs": ("python3",),
        "writes": '',
        "commit_path": False,
        "why_off_commit_path": "D18: a self-test that runs on demand in `make check`, never in the git hook. It is fast and path-gated nowhere.",
        "gates": True,
        "governed_by": ("D18", "D251"),
    },
)


# --------------------------------------------------------------------------- rendering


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
    return lines or [""]


def table() -> str:
    longest = max(len(entry["target"]) for entry in CHECKS)
    lines = [
        "BANCHI — what `make check` runs" + f"{len(CHECKS)} checks".rjust(
            WIDTH - len("BANCHI — what `make check` runs")
        ),
        "=" * WIDTH,
        "",
        f"  {'target':<{longest}}  gates  commit  writes  needs",
        f"  {'-' * (WIDTH - 2)}",
    ]
    for entry in CHECKS:
        lines.append(
            "  {target:<{w}}  {gates:^5}  {commit:^6}  {writes:^6}  {needs}".format(
                w=longest,
                target=entry["target"],
                gates="yes" if entry["gates"] else "NO",
                commit="YES" if entry["commit_path"] else "no",
                writes="yes" if entry["writes"] else "-",
                needs=", ".join(entry["needs"]),
            )
        )
    lines += [
        "",
        "  gates   a finding here fails `make check`.",
        "  commit  scripts/githooks/pre-commit runs it, so it decides whether a commit",
        "          proceeds. D18: nothing that WRITES may ever be in this column.",
        "",
        "  `make explain ARGS=<target>` for one entry in full.",
        "",
        "This file is the one list that `make check`, `make ci-check` and the",
        "CI shards run.",
    ]
    return "\n".join(lines)


def one(name: str) -> str:
    entry = next((e for e in CHECKS if e["target"] == name), None)
    if entry is None:
        known = ", ".join(e["target"] for e in CHECKS)
        return f"no check called `{name}` runs in `make check`.\n  These do: {known}"

    lines = [f"make {entry['target']}", "=" * WIDTH, ""]

    def block(label: str, text: str) -> None:
        for i, line in enumerate(wrap(text, 14)):
            lines.append(f"  {label if i == 0 else '':<12}{line}")

    block("runs", entry["runs"])
    block("asserts", entry["asserts"])
    block("needs", "; ".join(f"{n} — {NEEDS[n]}" for n in entry["needs"]))
    block("writes", entry["writes"] or "nothing, anywhere.")
    if entry["commit_path"]:
        block("commit path", "YES — scripts/githooks/pre-commit runs this, so it decides "
                             "whether a commit proceeds.")
    else:
        block("commit path", "no.")
        block("", entry["why_off_commit_path"])
    block("gates", "a finding fails `make check`." if entry["gates"]
          else "NO — it reports and `make check` carries on.")
    block("ci shard", entry["shard"] or "none: a step of a job in checks.yml runs it.")
    block("governed by", ", ".join(entry["governed_by"]) + "  — docs/decisions/")
    return "\n".join(lines)


def main(argv: Sequence[str]) -> int:
    if argv and argv[0] == "--targets":
        shard = argv[1] if len(argv) > 1 else None
        names = [e["target"] for e in CHECKS if shard is None or e["shard"] == shard]
        if not names:
            print(f"no check in shard `{shard}`", file=sys.stderr)
            return 1
        print(" ".join(names))
        return 0
    if argv:
        print(one(argv[0]))
        return 0 if any(e["target"] == argv[0] for e in CHECKS) else 1
    print(table())
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
