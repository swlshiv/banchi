#!/usr/bin/env python3
'''Split `harness/tests/t7/send_markdown.py` into seven files, by a fixed list of whole checks.

A branch that edited `send_markdown.py` before the split landed on main carries its edits into the
new files with this script. A plain git merge drops or doubles them.

THE OWNER'S STEPS, in a checkout of the branch, with a clean tree. Run them one at a time. When the script
refuses or prints PROOF FAILED, stop there: run `git merge --abort`, and commit nothing.

    git fetch origin split-send-markdown-tool
    git show FETCH_HEAD:harness/tests/split_send_markdown.py > /tmp/split_send_markdown.py
    git fetch origin main
    git merge --no-commit --no-ff origin/main     # a conflict in send_markdown.py is expected
    python3 /tmp/split_send_markdown.py           # writes the seven files, or refuses and writes nothing
    ruff check harness/tests/t7
    git add harness/tests/t7/send_markdown.py harness/tests/t7/take_off_mutants.py \
        harness/tests/t7/take_off.py harness/tests/t7/send_snapshot.py harness/tests/t7/send_review.py \
        harness/tests/t7/auto_hold.py harness/tests/t7/send_press.py
    git status                                    # resolve any other conflicted file by hand
    git commit

The input is the branch's own `send_markdown.py` (HEAD) three-way merged with main's version from just
before the split, on their merge base. Edits that main made to the seven files after the split are then
merged into each file. It refuses, and writes nothing, on any conflict.

OTHER FORMS:
    --verify   compare the seven files on disk with the same input; exit 1 on a lost, doubled or changed one
    --split    split HEAD's unsplit `send_markdown.py` (how the split commit on main was made)
    --main REF the main side, when no merge is in progress (default: MERGE_HEAD, else origin/main)

A check that a branch adds stays in `send_markdown.py`, unless PLACE names a file for it.
'''

from __future__ import annotations

import argparse
import ast
import builtins
import collections
import subprocess
import symtable
import sys
import tempfile
from pathlib import Path

T7 = "harness/tests/t7/"
SOURCE = "send_markdown"

#: A check that a branch adds, and the new file it goes to: {"check_name": "send_press"}.
PLACE: dict = {}

SUBJECTS = {
    "take_off_mutants": "the take-off checks, proved against mutants of the code they guard",
    "take_off": "taking sent copies off again: outstanding takes, what is owed, sales after a send",
    "send_snapshot": "the reading a send rests on: what live held, and what sold or rose since",
    "send_review": "the send's review: hazards, moved live rows, and the live reads after a send",
    "auto_hold": "the copies Banchi holds after a hand removal from live, and the unhold",
    "send_press": "the send press: store-backed runs, skipped cards, a file ahead and a refusal",
}

MOVES = {
    "take_off_mutants": ["check_master_take_off_mutants"],
    "take_off": [
        "check_send_take_outstanding",
        "check_master_take_off",
        "check_master_owed",
        "check_take_off_failure_words",
        "check_send_sold_since",
        "check_send_sold_after_check",
    ],
    "send_snapshot": [
        "check_send_snapshot_lagging_then_newer",
        "check_send_snapshot_open_order",
        "check_send_snapshot_reading_before_wait",
        "check_send_snapshot_rise_before_press",
        "check_send_snapshot_shared_sku",
        "check_send_snapshot_order_sync_older",
        "check_send_snapshot_short_rechecked",
        "check_send_one_rise",
        "check_send_snapshot_sold_before_send",
        "check_send_snapshot_unchanged_reading",
        "check_send_snapshot_take_off",
        "check_send_snapshot_empty_ledger",
        "check_send_snapshot_release_not_reading",
        "check_send_snapshot_adopted_reading",
        "check_send_snapshot_window_reading",
        "check_send_snapshot_take_back_take_off",
    ],
    "send_review": [
        "check_send_live_check_judges_outside_the_write",
        "check_send_live_check_keeps_a_sale_made_meanwhile",
        "check_send_sends_read_reads_orders_once",
        "check_send_cut_live_export_is_a_failed_download",
        "check_send_bad_live_export_keeps_nothing",
        "check_send_hazards",
        "check_send_review_r4",
        "check_send_review_r7",
        "check_send_live_moved_left_out",
        "check_send_live_moved_listing_left_out",
        "check_send_live_moved_listing_merged_runs",
        "check_send_review_r8",
        "check_markdown_says_what_it_sent",
    ],
    "auto_hold": [
        "check_send_auto_hold_removed_after_sales",
        "check_send_take_back_commit_fails",
        "check_send_auto_hold_partial",
        "check_send_auto_hold_later_read",
        "check_send_auto_hold_newer_receipt_reading",
        "check_send_auto_hold_order_sync_older",
        "check_send_auto_hold_open_order_covers",
        "check_send_auto_hold_unhold",
        "check_send_auto_hold_take_back_keeps_count",
        "check_send_auto_hold_never_resent",
        "check_send_auto_hold_worklist_row",
        "check_send_auto_hold_two_receipts_take_back",
        "check_send_auto_hold_rehold_restores",
        "check_send_auto_hold_unhold_not_held_again",
        "check_send_auto_hold_unhold_sends_once",
        "check_send_auto_hold_unhold_survives_press_rewrite",
        "check_send_auto_hold_unhold_commit_fails",
        "check_send_auto_hold_rehold_commit_fails",
        "check_send_auto_hold_put_back_keeps_dismissal",
    ],
    "send_press": [
        "check_send_store_backed_runs",
        "check_send_store_backed_follows_cards",
        "check_send_skips_gone_card",
        "check_send_skips_departed_copy",
        "check_send_skips_copy_departed_after_file",
        "check_send_refuses_file_ahead",
        "check_file_ahead_names_send_dir",
        "check_send_press",
        "check_refused_send_says_the_next_step",
    ],
}
FILES = [SOURCE, *MOVES]


class Refused(Exception):
    pass


def git(*args, ok=True):
    done = subprocess.run(["git", *args], capture_output=True, text=True, encoding="utf-8")
    if done.returncode and ok:
        raise Refused(f"git {' '.join(args)}: {done.stderr.strip()}")
    return done.stdout if done.returncode == 0 else None


def show(rev, name):
    return git("show", f"{rev}:{T7}{name}.py")


def merge3(ours, base, theirs, label):
    with tempfile.TemporaryDirectory() as folder:
        paths = []
        for stem, text in (("ours", ours), ("base", base), ("theirs", theirs)):
            path = Path(folder, stem)
            path.write_text(text, encoding="utf-8")
            paths.append(str(path))
        done = subprocess.run(
            ["git", "merge-file", "-p", "-L", "branch", "-L", "base", "-L", "main", *paths],
            capture_output=True, text=True, encoding="utf-8",
        )
    if done.returncode:
        raise Refused(f"the three-way merge of {label} conflicts ({done.returncode} places): nothing written")
    return done.stdout


def is_imports(node):
    return isinstance(node, (ast.Import, ast.ImportFrom))


def is_checks(node):
    return isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "CHECKS"


def name_of(node):
    if isinstance(node, (ast.FunctionDef, ast.ClassDef)):
        return node.name
    if isinstance(node, ast.Assign):
        return ", ".join(ast.unparse(t) for t in node.targets)
    if isinstance(node, ast.AnnAssign):
        return ast.unparse(node.target)
    return "statement: " + ast.unparse(node)[:60]


def checks_of(tree):
    return [e.id for n in tree.body if is_checks(n) for e in n.value.elts]


def bound(alias):
    return alias.asname or alias.name.split(".")[0]


def globals_read(source, tree):
    """{top-level node name: the module names that node reads}."""
    read = collections.defaultdict(set)

    def walk(table, into):
        for symbol in table.get_symbols():
            if symbol.is_global() and symbol.is_referenced():
                into.add(symbol.get_name())
        for child in table.get_children():
            walk(child, into)

    tables = collections.defaultdict(list)
    for table in symtable.symtable(source, "source", "exec").get_children():
        tables[table.get_name()].append(table)
    for node in tree.body:
        if is_imports(node) or is_checks(node):
            continue
        into = read[name_of(node)]
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)):
            for table in tables[node.name]:
                walk(table, into)
            outside = list(node.decorator_list)
            if isinstance(node, ast.FunctionDef):
                outside += [x for x in [*node.args.defaults, *node.args.kw_defaults] if x]
            # `from __future__ import annotations` keeps annotations out of the symbol table; ruff reads them.
            for part in ast.walk(node):
                if isinstance(part, ast.arg) and part.annotation:
                    outside.append(part.annotation)
                elif isinstance(part, ast.FunctionDef) and part.returns:
                    outside.append(part.returns)
                elif isinstance(part, ast.AnnAssign):
                    outside.append(part.annotation)
        else:
            outside = [node]
        for expression in outside:
            into |= {x.id for x in ast.walk(expression) if isinstance(x, ast.Name) and isinstance(x.ctx, ast.Load)}
    return read


def span(lines, node):
    first = min([node.lineno, *(d.lineno for d in getattr(node, "decorator_list", []))])
    while first > 1 and lines[first - 2].startswith("#"):
        first -= 1
    return first, node.end_lineno


def render_import(module, names):
    spelled = [a.name + (f" as {a.asname}" if a.asname else "") for a in names]
    if module is None:
        return "".join(f"import {s}\n" for s in spelled)
    line = f"from {module} import {', '.join(spelled)}\n"
    if len(line) <= 101:
        return line
    return f"from {module} import (\n" + "".join(f"    {s},\n" for s in spelled) + ")\n"


def split(source):
    """{file name: text} for the seven files, from one unsplit `send_markdown.py`."""
    tree = ast.parse(source)
    lines = source.splitlines(True)
    order = checks_of(tree)
    doubled = [n for n, c in collections.Counter(order).items() if c > 1]
    if doubled:
        raise Refused(f"CHECKS holds a name twice: {', '.join(doubled)}")
    nodes = {}
    for node in tree.body:
        if not (is_imports(node) or is_checks(node)):
            if name_of(node) in nodes:
                raise Refused(f"two top-level definitions of {name_of(node)}")
            nodes[name_of(node)] = node
    home = {c: f for f, names in MOVES.items() for c in names}
    home.update({c: f for c, f in PLACE.items() if f != SOURCE})
    home = {c: f for c, f in home.items() if c in nodes}
    read = globals_read(source, tree)
    imports = [n for n in tree.body if is_imports(n)]
    imported = {bound(a) for n in imports for a in n.names}

    for name in nodes:
        if name not in home and read[name] & set(home):
            raise Refused(f"{name} stays in send_markdown.py and reads the moved {sorted(read[name] & set(home))}")

    out, needs = {}, {}
    for file, subject in SUBJECTS.items():
        mine = sorted((c for c, f in home.items() if f == file), key=lambda c: nodes[c].lineno)
        listed = [c for c in order if home.get(c) == file]
        if sorted(mine) != sorted(listed):
            raise Refused(f"{file}: a moved check is not in CHECKS: {sorted(set(mine) ^ set(listed))}")
        used = set().union(*(read[c] for c in mine)) if mine else set()
        used.add("Checks")
        unknown = used - set(nodes) - imported - set(dir(builtins))
        if unknown:
            raise Refused(f"{file}: names with no source: {sorted(unknown)}")
        text = f'"""T7 group: {subject}.\n\nPart of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group\'s checks in\nthe order `CHECK_ORDER` runs them.\n"""\n\n'
        text += "from __future__ import annotations\n\n"
        for node in imports:
            if getattr(node, "module", None) == "__future__":
                continue
            wanted = [a for a in node.names if bound(a) in used and bound(a) not in nodes]
            if wanted:
                text += render_import(node.module if isinstance(node, ast.ImportFrom) else None, wanted)
        by_module = collections.defaultdict(list)
        for name in nodes:
            # An assignment may bind several names at once; a def or class binds its own.
            for bit in name.strip("()").split(", "):
                if bit in used and home.get(name) != file:
                    by_module[home.get(name, SOURCE)].append(ast.alias(bit))
        needs[file] = set(by_module) - {SOURCE}
        for module in sorted(by_module, key=lambda m: FILES.index(m)):
            names = sorted(by_module[module], key=lambda a: a.name)
            text += render_import(f"harness.tests.t7.{module}", names)
        for c in mine:
            first, last = span(lines, nodes[c])
            text += "\n\n" + "".join(lines[first - 1:last])
        text += "\n\nCHECKS = (\n" + "".join(f"    {c},\n" for c in listed) + ")\n"
        out[file] = text

    def reaches(start, seen):
        for after in needs[start]:
            if after in seen:
                raise Refused(f"an import cycle: {' -> '.join([*seen, after])}")
            reaches(after, [*seen, after])

    for file in SUBJECTS:
        reaches(file, [file])

    gone = set()
    for c in home:
        first, last = span(lines, nodes[c])
        gone |= set(range(first, last + 1))
        after = last + 1
        while after <= len(lines) and not lines[after - 1].strip():
            gone.add(after)
            after += 1
    for node in tree.body:
        if is_checks(node):
            for element in node.value.elts:
                if element.id in home:
                    if lines[element.lineno - 1].strip() != element.id + ",":
                        raise Refused(f"CHECKS line {element.lineno} holds more than one name")
                    gone.add(element.lineno)

    # An import goes only when the moves took its last reader.
    before = set().union(*read.values())
    after = set().union(*(read[n] for n in nodes if n not in home))
    after |= {x.id for n in tree.body if isinstance(n, ast.If) for x in ast.walk(n) if isinstance(x, ast.Name)}
    spent = (imported & before) - after
    replaced = {}
    for node in imports:
        keep = [a for a in node.names if bound(a) not in spent]
        if len(keep) == len(node.names):
            continue
        rows = range(node.lineno, node.end_lineno + 1)
        if not keep:
            gone |= set(rows)
            continue
        dropped = {a.name for a in node.names} - {a.name for a in keep}
        each = [i for i in rows if lines[i - 1].strip().rstrip(",") in dropped]
        if len(each) == len(dropped):
            gone |= set(each)
        else:
            replaced[node.lineno] = render_import(node.module, keep)
            gone |= set(rows) - {node.lineno}
    out[SOURCE] = "".join(replaced.get(i, row) for i, row in enumerate(lines, 1) if i not in gone)
    return out


def definitions(files):
    """[(name, syntax tree)] of every definition and statement in the files, imports, CHECKS and docstrings aside."""
    found = []
    for text in files.values():
        for number, node in enumerate(ast.parse(text).body):
            docstring = number == 0 and isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
            if not (is_imports(node) or is_checks(node) or docstring):
                found.append((name_of(node), ast.dump(node)))
    return found


def prove(output, merged, presplit, main):
    """Print the proof. True when every check and helper is there once, with the expected syntax tree."""
    def nodes(files):
        return dict(definitions(files))

    was, now, theirs = nodes(split(presplit)), nodes({SOURCE: merged}), nodes(main)
    expected = {}
    for name in {*now, *theirs}:
        if theirs.get(name) == was.get(name):
            value = now.get(name)
        elif now.get(name) in (was.get(name), theirs.get(name)):
            value = theirs.get(name)
        else:
            raise Refused(f"the branch and main after the split both changed {name}: nothing written")
        if value is not None:
            expected[name] = value

    def listed(files):
        return {c for t in files.values() for c in checks_of(ast.parse(t))}

    old, new = listed(split(presplit)), listed(main)
    checks = (set(checks_of(ast.parse(merged))) | (new - old)) - (old - new)

    got = definitions(output)
    count = collections.Counter(name for name, _ in got)
    placed = collections.Counter(c for t in output.values() for c in checks_of(ast.parse(t)))
    bad = []
    for name, tree in expected.items():
        if not count[name]:
            bad.append(f"LOST {name}")
        elif count[name] > 1:
            bad.append(f"DOUBLED {name}")
        elif dict(got)[name] != tree:
            bad.append(f"CHANGED {name}")
    bad += [f"EXTRA {name}" for name in count if name not in expected]
    bad += [f"NOT IN ANY CHECKS {c}" for c in sorted(checks) if not placed[c]]
    bad += [f"IN CHECKS TWICE {c}" for c, n in placed.items() if n > 1]
    bad += [f"EXTRA IN CHECKS {c}" for c in placed if c not in checks]
    for file, text in output.items():
        print(f"  {file}.py: {len(checks_of(ast.parse(text)))} checks")
    helpers = len(set(expected) - checks)
    print(f"checks before {len(checks)}, after {sum(placed.values())} ({len(placed)} names); "
          f"helpers and other statements {helpers}, after {sum(n for k, n in count.items() if k not in checks)}")
    for line in bad:
        print(line)
    print("PROOF FAILED" if bad else "PROOF: every check and helper once, syntax trees equal")
    return not bad


def inputs(args):
    """(merged source, presplit source, main's seven files)."""
    marker = f"{T7}take_off_mutants.py"
    if git("cat-file", "-e", f"HEAD:{marker}", ok=False) is not None:
        raise Refused("HEAD already holds the split: nothing to carry")
    head = show("HEAD", SOURCE)
    if args.split:
        return head, head, split(head)
    main = args.main or ("MERGE_HEAD" if git("rev-parse", "-q", "--verify", "MERGE_HEAD", ok=False) else "origin/main")
    added = git("log", "--format=%H", "--diff-filter=A", main, "--", marker).split()
    if not added:
        raise Refused(f"{main} does not hold the split yet")
    commit = added[-1]
    before = f"{commit}^"
    presplit = show(before, SOURCE)
    wrote = split(presplit)
    for file in FILES:
        if wrote[file] != show(commit, file):
            raise Refused(f"the split commit {commit[:9]} holds a {file}.py that this script does not write from its parent")
    base = git("merge-base", "HEAD", before).strip()
    merged = merge3(head, show(base, SOURCE), presplit, "send_markdown.py")
    return merged, presplit, {f: show(main, f) for f in FILES}


def main():
    parser = argparse.ArgumentParser(description="Split send_markdown.py and carry a branch's edits.")
    parser.add_argument("--main", help="the main side of the merge")
    parser.add_argument("--split", action="store_true", help="split HEAD's unsplit file")
    parser.add_argument("--verify", action="store_true", help="check the files on disk, write nothing")
    args = parser.parse_args()
    try:
        root = Path(git("rev-parse", "--show-toplevel").strip())
        merged, presplit, theirs = inputs(args)
        if args.verify:
            output = {f: (root / T7 / f"{f}.py").read_text(encoding="utf-8") for f in FILES}
        else:
            ours, was = split(merged), split(presplit)
            output = {f: merge3(ours[f], was[f], theirs[f], f"{f}.py") for f in FILES}
        if not prove(output, merged, presplit, theirs):
            return 1
    except (Refused, SyntaxError) as why:
        print(f"refused: {why}")
        return 1
    if not args.verify:
        for file, text in output.items():
            (root / T7 / f"{file}.py").write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
