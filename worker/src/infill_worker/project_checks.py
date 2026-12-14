"""Discover check declarations, isolate callbacks and locate visually editable calls."""
import ast
import contextlib
import copy
import hashlib
import io
import json
import math
from pathlib import Path
import sys
import tempfile

from infill import check
from . import guard


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


BUILTINS = {"width", "depth", "height", "copies", "min_wall", "plate_count",
            "no_supports", "fits_printer", "joints", "manual"}


def literal_helper(node):
    if not isinstance(node, ast.Expr) or not isinstance(node.value, ast.Call):
        return False
    call = node.value
    return (isinstance(call.func, ast.Attribute) and call.func.attr in BUILTINS
            and ast.unparse(call.func.value) in ("check", "infill.check")
            and all(isinstance(arg, ast.Constant) for arg in call.args)
            and all(kw.arg and isinstance(kw.value, ast.Constant) for kw in call.keywords))


def span(node, text):
    # Python AST offsets are UTF-8 byte columns. Return the original expression
    # so a browser edit can replace it without reformatting the file.
    if not literal_helper(node):
        return None
    call = node.value
    lines = text.splitlines(keepends=True)
    if node.col_offset or lines[node.end_lineno - 1].encode()[node.end_col_offset:].strip().startswith(b";"):
        return None
    segment = ast.get_source_segment(text, call)
    return segment if "#" not in segment else None


# Literal built-ins have their own fingerprints. Editing one in the inspector
# must not invalidate unrelated assertions in the same file.
def dependency_digest(files, paths):
    sources = {}
    for path, text in files.items():
        if path == "model.py":
            continue
        if path not in paths:
            sources[path] = text
            continue
        try:
            tree = ast.parse(text)
        except (SyntaxError, ValueError, RecursionError):
            sources[path] = text
            continue
        body = [node for node in tree.body if not literal_helper(node)]
        # The form also creates checks.py with this import on the first edit.
        if body and isinstance(body[-1], ast.ImportFrom) and ast.unparse(body[-1]) == "from infill import check":
            body.pop()
        if body:
            sources[path] = [ast.dump(node) for node in body]
    return digest(sources)


class CheckDesign:
    def __init__(self, design):
        self.parts = {p.name: p.shape for p in design.parts}
        self.instances = {i.name: i.shape for i in design.instances}
        self.assembly = design.assembly

    @staticmethod
    def find_holes(shape, diameter=None, axis=None, tolerance=0.001):
        """Centers of full cylindrical bores, in the input shape's coordinates."""
        from build123d import Vector
        from .checks import cylinder_of

        holes = []
        for face in shape.faces():
            c = cylinder_of(face)
            if not c or not c.concave or c.span < math.tau - 1e-5:
                continue
            direction = Vector(*c.direction.Coord())
            if axis and abs(c.direction.Coord()["XYZ".index(axis.upper())]) < 1 - 1e-6:
                continue
            if diameter is not None and abs(2 * c.radius - diameter) > tolerance:
                continue
            holes.append(Vector(*c.origin.Coord()) + direction * ((c.v_min + c.v_max) / 2))
        return sorted(holes, key=lambda p: (p.X, p.Y, p.Z))


def run_callback(fn, design, row, root):
    try:
        result = fn(CheckDesign(copy.deepcopy(design)))
        if result is False:
            raise AssertionError("Returned False")
        if result is not None and result is not True:
            raise TypeError("Use assertions or return a boolean")
        row["execution"] = {"status": "pass"}
    except BaseException as exc:
        row["execution"] = diagnostic(exc, row["source"], root)


def run(files, design):
    paths = sorted(f for f in files if f == "checks.py" or f.startswith("checks/") and f.endswith(".py") and not f.endswith("/__init__.py"))
    rows = []
    seen = set()
    # A custom check can depend on helper modules. Conservative fingerprinting
    # requires renewed approval if those dependencies change.
    dependencies = dependency_digest(files, set(paths))

    def register(title, key, definition, fn, filename, line):
        path = Path(filename).relative_to(root).as_posix()
        part = definition.get("part")
        if part is not None:
            if not isinstance(part, str) or not 1 <= len(part.strip()) <= 200:
                raise ValueError("Use a non-empty part name of at most 200 characters")
            definition["part"] = part.strip()
        title = str(title).strip()
        if not title or len(title) > 200 or "\n" in title or "\r" in title:
            raise ValueError("A check needs a short description")
        identity = key or digest([path, fn.__name__ if fn else title, definition.get("metric"), definition.get("rule"), definition.get("part"), definition.get("target", {}).get("op")])[:24]
        if not isinstance(identity, str) or len(identity) > 64 or identity.startswith("infill:") or identity in seen or identity in ("__proto__", "constructor", "prototype"):
            raise ValueError("Use a unique key= for repeated checks")
        seen.add(identity)
        source = {"file": path, "line": line}
        if fn is None and path == current and line in expressions:
            source["expression"] = expressions[line]
        fingerprint = digest([title, definition, dependencies if fn else None])
        row = dict(id=identity, title=title, check=definition, source=source, fingerprint=fingerprint)
        rows.append(row)
        if fn is not None:
            callbacks.append((fn, row))

    with tempfile.TemporaryDirectory(prefix="infill-checks-") as folder:
        root = Path(folder).resolve()
        for name, text in files.items():
            target = root / name
            if not target.resolve().is_relative_to(root):
                raise ValueError("Invalid project path")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8")
        before = set(sys.modules)
        sys.path.insert(0, folder)
        check._register = register
        try:
            for current in paths:
                try:
                    callbacks = []
                    text = files[current]
                    filename = str(root / current)
                    tree = ast.parse(text, filename)
                    expressions = {n.lineno: expr for n in tree.body if isinstance(n, ast.Expr) and (expr := span(n, text))}
                    with guard.user_code(), contextlib.redirect_stdout(io.StringIO()):
                        exec(compile(tree, filename, "exec"), {"__name__": "__checks__", "__file__": filename})
                        for fn, row in tuple(callbacks):
                            run_callback(fn, design, row, root)
                except BaseException as exc:
                    for _, row in callbacks:
                        row.setdefault("execution", {"status": "error", "detail": "File did not finish loading."})
                    source = {"file": current, "line": getattr(exc, "lineno", None) or 1}
                    rows.append(dict(id="infill:" + digest(current)[:48], discoveryError=True,
                                     title="Could not run checks", check={"kind": "python"},
                                     source=source, fingerprint=digest(files[current]), execution={**diagnostic(exc, source, root), "status": "error"}))
        finally:
            check._register = None
            sys.path.remove(folder)
            for name in set(sys.modules) - before:
                if str(getattr(sys.modules.get(name), "__file__", "") or "").startswith(folder):
                    del sys.modules[name]
    return rows


def diagnostic(exc, source, root):
    tb = exc.__traceback__
    while tb:
        path = Path(tb.tb_frame.f_code.co_filename)
        if path.is_relative_to(root):
            source.update(file=path.relative_to(root).as_posix(), line=tb.tb_lineno)
        tb = tb.tb_next
    return {"status": "fail" if isinstance(exc, AssertionError) else "error",
            "detail": (str(exc) or type(exc).__name__).replace(str(root) + "/", "")[:500]}
