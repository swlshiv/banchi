"""The capture server's routes, read from its source with `ast`. Stdlib only.

One home for T7's read budget, T7's stale-aim table and `app/tests/unit/route-reach.unit.ts`.
Run as a script, `python3 server_routes.py <server dir>` prints the routes of all four verbs as JSON.
"""

from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

VERBS = ("GET", "POST", "PUT", "DELETE")
NOT_ROUTES = ("do_OPTIONS", "do_HEAD")  # one answers every path alike, one runs `do_GET`


def _tree(path: Path) -> ast.Module:
    return ast.parse(path.read_text(encoding="utf-8"))


def _constant(server_dir: Path, module: str, name: str) -> str:
    for node in _tree(server_dir / f"{module}.py").body:
        if (
            isinstance(node, ast.Assign)
            and isinstance(node.value, ast.Constant)
            and any(isinstance(t, ast.Name) and t.id == name for t in node.targets)
        ):
            return node.value.value
    raise ValueError(f"{module}.{name} is not a module-level string constant")


def _source_of(server_dir: Path, node: ast.expr) -> str:
    """A route pattern's text: a literal, or an f-string over module constants."""
    if isinstance(node, ast.Constant):
        return node.value
    parts = []
    for part in node.values:
        if isinstance(part, ast.Constant):
            parts.append(part.value)
        elif isinstance(part.value, ast.Attribute):
            parts.append(_constant(server_dir, part.value.value.id, part.value.attr))
        else:
            parts.append(_constant(server_dir, "capture_server", part.value.id))
    return "".join(parts)


class Server:
    def __init__(self, server_dir: Path) -> None:
        self.dir = Path(server_dir)
        self.tree = _tree(self.dir / "capture_server.py")
        self.handler = next(
            n for n in self.tree.body if isinstance(n, ast.ClassDef) and n.name == "CaptureHandler"
        )

    def method(self, verb: str) -> ast.FunctionDef:
        return next(n for n in self.handler.body if isinstance(n, ast.FunctionDef) and n.name == f"do_{verb}")

    def patterns(self) -> dict:
        """Each module-level `_X_RE = re.compile(...)`, as name to pattern text."""
        found = {}
        for node in self.tree.body:
            if (
                isinstance(node, ast.Assign)
                and isinstance(node.value, ast.Call)
                and getattr(node.value.func, "attr", "") == "compile"
                and node.value.args
                and isinstance(node.value.args[0], (ast.Constant, ast.JoinedStr))
            ):
                for target in node.targets:
                    if isinstance(target, ast.Name) and target.id.endswith("_RE"):
                        found[target.id] = _source_of(self.dir, node.value.args[0])
        return found

    def read(self, verb: str) -> tuple:
        """(keys, unread) for one verb, in source order. A key is a `path == "..."` literal or the
        name of a `_NAME_RE.match(path)`. `unread` is every other use of `path` that could route."""
        keys, known, unread = [], set(), []
        nodes = sorted(
            (n for n in ast.walk(self.method(verb)) if hasattr(n, "lineno")),
            key=lambda n: (n.lineno, n.col_offset),
        )
        for node in nodes:
            if (
                isinstance(node, ast.Compare)
                and isinstance(node.left, ast.Name) and node.left.id == "path"
                and len(node.ops) == 1 and isinstance(node.ops[0], ast.Eq)
                and isinstance(node.comparators[0], ast.Constant)
            ):
                keys.append(node.comparators[0].value)
                known.add(node.left)
            elif (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute) and node.func.attr == "match"
                and isinstance(node.func.value, ast.Name) and node.func.value.id.endswith("_RE")
            ):
                keys.append(node.func.value.id)
                known.update(node.args)
            elif isinstance(node, ast.Call) and getattr(node.func, "id", "") == "app_owns":
                known.update(node.args)
            elif isinstance(node, ast.FormattedValue):
                known.add(node.value)
        for node in nodes:
            # `parsed.path == "/x"` or `_X_RE.match(parsed.path)`: a route that the name `path` never shows.
            tested = [node.left, *node.comparators] if isinstance(node, ast.Compare) else []
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "match":
                tested = node.args
            elif not any(isinstance(one, ast.Constant) and str(one.value).startswith("/") for one in tested):
                continue
            if any(isinstance(one, ast.Attribute) and one.attr == "path" for one in tested):
                unread.append(f"do_{verb} line {node.lineno}")
        for node in nodes:
            if isinstance(node, ast.Name) and node.id == "path" and isinstance(node.ctx, ast.Load) and node not in known:
                unread.append(f"do_{verb} line {node.lineno}")
        return list(dict.fromkeys(keys)), unread


def main(server_dir: str) -> None:
    server = Server(Path(server_dir))
    patterns = server.patterns()
    routes = []
    unread = [
        f"{n.name}: a verb this reader does not read"
        for n in server.handler.body
        if isinstance(n, ast.FunctionDef) and n.name.startswith("do_") and n.name[3:].isupper()
        and n.name[3:] not in VERBS and n.name not in NOT_ROUTES
    ]
    for verb in VERBS:
        keys, missed = server.read(verb)
        unread.extend(missed)
        for key in keys:
            if key.startswith("/"):
                routes.append({"verb": verb, "literal": key})
            else:
                routes.append({"verb": verb, "name": key, "pattern": patterns[key]})
    print(json.dumps({"routes": routes, "unread": unread}))


if __name__ == "__main__":
    main(sys.argv[1])
