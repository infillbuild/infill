"""Rewrite the default of a param() call in the project's source, using Python's own parser.

Used when the user releases a slider: the script stays the single source of truth, so the
new value goes into the code rather than into a side table.
"""

from __future__ import annotations

import ast
import json
import math
from typing import Any


class ParamEditError(ValueError):
    pass


def set_param_default(files: dict[str, str], name: str, value: Any) -> dict[str, Any]:
    hits: list[tuple[str, ast.expr]] = []
    for path, source in files.items():
        if not path.endswith(".py"):
            continue
        try:
            tree = ast.parse(source)
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and _is_param_call(node) and _param_name(node) == name:
                default = _default_node(node)
                if default is None:
                    raise ParamEditError(f'param("{name}") in {path} line {node.lineno} has no default to change.')
                hits.append((path, default))
    if not hits:
        raise ParamEditError(f'No param("{name}", …) call found in the project files.')
    if len(hits) > 1:
        where = ", ".join(f"{p} line {n.lineno}" for p, n in hits)
        raise ParamEditError(f'param("{name}") appears {len(hits)} times ({where}); change it in the code instead.')

    path, node = hits[0]
    source = files[path]
    try:
        old = ast.literal_eval(node)
    except ValueError:
        raise ParamEditError(
            f'The default of param("{name}") ({path} line {node.lineno}) is an expression, not a plain value, so it can\'t be set from a slider.'
        ) from None
    start, end = _offsets(source, node)
    literal = _literal(value, old, source[start:end])
    updated = source[:start] + literal + source[end:]
    ast.parse(updated)  # never hand back a file that no longer parses
    return {
        "path": path,
        "content": updated,
        "old": old,
        "new": ast.literal_eval(literal),
        "oldText": source[start:end],
        "newText": literal,
        "line": node.lineno,
    }


def _is_param_call(node: ast.Call) -> bool:
    f = node.func
    return (isinstance(f, ast.Name) and f.id == "param") or (isinstance(f, ast.Attribute) and f.attr == "param")


def _param_name(node: ast.Call) -> str | None:
    arg: ast.expr | None = node.args[0] if node.args else next((k.value for k in node.keywords if k.arg == "name"), None)
    return arg.value if isinstance(arg, ast.Constant) and isinstance(arg.value, str) else None


def _default_node(node: ast.Call) -> ast.expr | None:
    if len(node.args) >= 2:
        return node.args[1]
    return next((k.value for k in node.keywords if k.arg == "default"), None)


def _offsets(source: str, node: ast.expr) -> tuple[int, int]:
    """Character offsets of a node. ast columns are UTF-8 byte offsets, so convert per line."""
    lines = source.splitlines(keepends=True)

    def to_index(lineno: int, col: int) -> int:
        line = lines[lineno - 1]
        return sum(len(l) for l in lines[: lineno - 1]) + len(line.encode("utf-8")[:col].decode("utf-8"))

    assert node.end_lineno is not None and node.end_col_offset is not None
    return to_index(node.lineno, node.col_offset), to_index(node.end_lineno, node.end_col_offset)


def _literal(value: Any, old: Any, old_text: str) -> str:
    if isinstance(old, bool) or isinstance(value, bool):
        if not isinstance(value, bool):
            raise ParamEditError(f"expected true or false, got {value!r}")
        return "True" if value else "False"
    if isinstance(old, str) or isinstance(value, str):
        if not isinstance(value, str):
            raise ParamEditError(f"expected text, got {value!r}")
        return json.dumps(value, ensure_ascii=False) if not old_text.startswith("'") else repr(value)
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        raise ParamEditError(f"expected a number, got {value!r}")
    if isinstance(old, int) and float(value).is_integer():
        return str(int(value))
    # Shortest text that round-trips, without float noise like 2.8000000000000003.
    return repr(round(float(value), 6))
