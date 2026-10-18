"""Run a project's model script and turn the result into summaries and meshes."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import math
import re
import shutil
import sys
import tempfile
import time
import traceback
import warnings as pywarnings
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import partsmith
from partsmith_worker.checks import check_part, warnings_for
from partsmith_worker.entities import describe, match
from partsmith_worker.tessellate import tessellate_part

ENTRY = "model.py"


@dataclass
class BuiltPart:
    name: str
    color: str | None
    shape: Any


@dataclass
class Build:
    key: str
    parts: list[BuiltPart]
    params: list[dict[str, Any]]
    warnings: list[str]
    stdout: str


_last: Build | None = None


def build_key(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None = None) -> str:
    blob = json.dumps({"files": files, "overrides": overrides, "profile": profile}, sort_keys=True).encode()
    return hashlib.sha256(blob).hexdigest()


def run_build(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None, preview: bool = False) -> dict[str, Any]:
    """Execute the model and return the payload described by WorkerBuildResultSchema.

    Preview builds (slider drags) skip the overhang and thin-wall checks, which cost more than the build itself.
    """
    global _last
    started = time.perf_counter()
    try:
        build = execute(files, overrides, profile)
    except ModelError as exc:
        return {
            "ok": False,
            "parts": [],
            "params": exc.params,
            "warnings": [],
            "stdout": exc.stdout,
            "error": exc.info,
            "mesh": None,
            "durationMs": _ms(started),
        }
    _last = build

    prof = _profile(profile)
    summaries = [summarize(p) for p in build.parts]
    warnings = list(build.warnings) + printability_warnings(summaries, prof)
    meshes = []
    for p, summary in zip(build.parts, summaries):
        mesh, faces = tessellate_part(p.name, p.color, p.shape)
        meshes.append(mesh)
        if preview or summary["solids"] == 0:
            continue
        checks = check_part(p.shape, faces, prof)
        summary["overhangArea"] = round(sum(f.area for f in checks.overhang_faces), 1)
        summary["thinnestWall"] = checks.thinnest
        warnings.extend(warnings_for(p.name, checks, prof))
    return {
        "ok": True,
        "parts": summaries,
        "params": build.params,
        "warnings": warnings,
        "stdout": build.stdout,
        "error": None,
        "mesh": {"parts": meshes, "bbox": union_bbox(summaries)},
        "durationMs": _ms(started),
    }


def cached_or_build(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None) -> Build:
    global _last
    key = build_key(files, overrides, profile)
    if _last is not None and _last.key == key:
        return _last
    _last = execute(files, overrides, profile)
    return _last


class ModelError(Exception):
    def __init__(self, info: dict[str, Any], stdout: str = "", params: list[dict[str, Any]] | None = None):
        super().__init__(info["message"])
        self.info = info
        self.stdout = stdout
        self.params = params or []


def execute(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None) -> Build:
    if ENTRY not in files:
        raise ModelError(_error("FileNotFoundError", f"The project has no {ENTRY}. Create it with the create tool.", None, None, None, ""))

    workdir = Path(tempfile.mkdtemp(prefix="partsmith-build-"))
    for rel, content in files.items():
        target = workdir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)

    ctx = partsmith._reset(overrides, _profile(profile))
    entry_path = workdir / ENTRY
    module_globals: dict[str, Any] = {"__name__": "__main__", "__file__": str(entry_path)}
    captured = io.StringIO()
    modules_before = set(sys.modules)
    sys.path.insert(0, str(workdir))
    try:
        code = compile(files[ENTRY], str(entry_path), "exec")
        with contextlib.redirect_stdout(captured), pywarnings.catch_warnings(record=True) as caught:
            pywarnings.simplefilter("always")
            exec(code, module_globals)
    except BaseException as exc:  # noqa: BLE001 - every failure is reported to the agent
        if isinstance(exc, KeyboardInterrupt):
            raise
        raise ModelError(_error_from_exception(exc, workdir, files), captured.getvalue(), _params(ctx)) from None
    finally:
        sys.path.remove(str(workdir))
        for name in set(sys.modules) - modules_before:
            mod = sys.modules.get(name)
            if mod is not None and str(getattr(mod, "__file__", "") or "").startswith(str(workdir)):
                del sys.modules[name]
        shutil.rmtree(workdir, ignore_errors=True)

    warnings = _python_warnings(caught, workdir)
    parts = [BuiltPart(p.name, p.color, p.shape) for p in ctx.parts]
    if not parts:
        parts = _fallback_parts(module_globals)
        if parts:
            names = ", ".join(p.name for p in parts)
            warnings.append(f"No part() call found, so top-level shapes were used: {names}. Register outputs with part(shape, name=...).")
    if not parts:
        raise ModelError(
            _error("NoPartsError", "The model ran but registered no parts. Call part(shape, name='Body') for each output.", None, None, None, ""),
            captured.getvalue(),
            _params(ctx),
        )

    return Build(build_key(files, overrides, profile), parts, _params(ctx), warnings, captured.getvalue())


def summarize(p: BuiltPart) -> dict[str, Any]:
    shape = p.shape
    bb = shape.bounding_box()
    valid = shape.is_valid() if callable(getattr(shape, "is_valid", None)) else bool(getattr(shape, "is_valid", True))
    return {
        "name": p.name,
        "bboxMin": _vec(bb.min),
        "bboxMax": _vec(bb.max),
        "size": _vec(bb.size),
        "volume": round(float(shape.volume), 3),
        "area": round(float(shape.area), 3),
        "valid": bool(valid),
        "solids": len(shape.solids()),
        "faces": len(shape.faces()),
        "edges": len(shape.edges()),
    }


def printability_warnings(parts: list[dict[str, Any]], profile: partsmith.Profile) -> list[str]:
    volume = profile.build_volume
    out: list[str] = []
    for p in parts:
        name = p["name"]
        if not p["valid"]:
            out.append(f"{name}: the shape is not a valid solid. Slicers may fail or print it wrong.")
        if p["solids"] == 0:
            out.append(f"{name}: has no solid volume (a sketch, wire or surface can't be printed).")
        elif p["solids"] > 1:
            out.append(f"{name}: consists of {p['solids']} separate solids. Intended?")
        size = p["size"]
        if any(s > v + 1e-6 for s, v in zip(size, volume)):
            out.append(
                f"{name}: {size[0]:.1f} × {size[1]:.1f} × {size[2]:.1f} mm does not fit the build volume "
                f"{volume[0]:.0f} × {volume[1]:.0f} × {volume[2]:.0f} mm."
            )
        min_z = p["bboxMin"][2]
        if p["solids"] > 0 and abs(min_z) > 0.01:
            out.append(f"{name}: lowest point is at z = {min_z:.2f} mm. Parts sit on the build plate at z = 0.")
    return out


def union_bbox(parts: list[dict[str, Any]]) -> dict[str, list[float]] | None:
    if not parts:
        return None
    mins = [min(p["bboxMin"][i] for p in parts) for i in range(3)]
    maxs = [max(p["bboxMax"][i] for p in parts) for i in range(3)]
    return {"min": mins, "max": maxs}


# ---------------------------------------------------------------------------


def _fallback_parts(module_globals: dict[str, Any]) -> list[BuiltPart]:
    out: list[BuiltPart] = []
    for name, value in module_globals.items():
        if name.startswith("_"):
            continue
        shape = value.part if hasattr(value, "part") and not hasattr(value, "wrapped") else value
        if not hasattr(shape, "wrapped") or not hasattr(shape, "solids"):
            continue
        try:
            if len(shape.solids()) == 0:
                continue
        except Exception:  # noqa: BLE001
            continue
        if any(o.shape is shape for o in out):
            continue
        out.append(BuiltPart(name, None, shape))
    return out


def _python_warnings(caught: list[pywarnings.WarningMessage], workdir: Path) -> list[str]:
    """Deprecations and other Python warnings raised while the model ran, deduplicated."""
    out: list[str] = []
    for w in caught:
        where = ""
        if str(w.filename).startswith(str(workdir)):
            where = f" ({Path(w.filename).relative_to(workdir)} line {w.lineno})"
        msg = f"{w.category.__name__}: {w.message}{where}"
        if msg not in out:
            out.append(msg)
    return out[:10]


def _error_from_exception(exc: BaseException, workdir: Path, files: dict[str, str]) -> dict[str, Any]:
    frames = traceback.extract_tb(exc.__traceback__)
    if isinstance(exc, SyntaxError) and exc.filename and str(exc.filename).startswith(str(workdir)):
        rel = str(Path(exc.filename).relative_to(workdir))
        line = exc.lineno
        code = _line(files, rel, line)
        return _error("SyntaxError", str(exc.msg), line, rel, code, "".join(traceback.format_exception_only(exc)))

    project_frames = [f for f in frames if f.filename.startswith(str(workdir))]
    last = project_frames[-1] if project_frames else None
    rel = str(Path(last.filename).relative_to(workdir)) if last else None
    line = last.lineno if last else None
    code = _line(files, rel, line) if rel else None
    # Drop the worker's own frames: the traceback starts at the first project frame.
    tbe = traceback.TracebackException.from_exception(exc)
    first = next((i for i, fr in enumerate(tbe.stack) if fr.filename.startswith(str(workdir))), 0)
    tbe.stack = traceback.StackSummary.from_list(tbe.stack[first:])
    tb = "".join(tbe.format()).replace(str(workdir) + "/", "")
    tb = re.sub(r'File "[^"]*/site-packages/', 'File "', tb)
    # Keep the traceback short: the model frames plus the final error.
    tb_lines = tb.strip().splitlines()
    if len(tb_lines) > 30:
        tb = "\n".join(tb_lines[:4] + ["  ..."] + tb_lines[-22:])
    message = str(exc) or repr(exc)
    return _error(type(exc).__name__, message, line, rel, code, tb)


def _error(kind: str, message: str, line: int | None, file: str | None, code: str | None, tb: str) -> dict[str, Any]:
    return {"type": kind, "message": message, "line": line, "file": file, "code": code, "traceback": tb}


def _line(files: dict[str, str], rel: str | None, line: int | None) -> str | None:
    if rel is None or line is None or rel not in files:
        return None
    lines = files[rel].splitlines()
    return lines[line - 1].strip() if 0 < line <= len(lines) else None


def _params(ctx: Any) -> list[dict[str, Any]]:
    return [
        {
            "name": p.name,
            "value": _jsonable(p.value),
            "default": _jsonable(p.default),
            "unit": p.unit,
            "min": p.min,
            "max": p.max,
            "choices": p.choices,
            "doc": p.doc,
        }
        for p in ctx.params
    ]


def _profile(profile: dict[str, Any] | None) -> partsmith.Profile:
    """Translate the server's PrinterProfile JSON into the helper library's Profile."""
    if not profile:
        return partsmith.Profile()
    printer = profile.get("printer") or {}
    material = profile.get("material") or {}
    defaults = partsmith.Profile()
    return partsmith.Profile(
        name=str(printer.get("name", defaults.name)),
        build_volume=tuple(printer.get("buildVolume", defaults.build_volume)),  # type: ignore[arg-type]
        nozzle=float(profile.get("nozzle", defaults.nozzle)),
        layer_height=float(profile.get("layerHeight", defaults.layer_height)),
        material=str(material.get("name", defaults.material)),
        clearances={k: float(v) for k, v in (material.get("clearances") or defaults.clearances).items()},
        min_wall=float(profile.get("minWall", defaults.min_wall)),
        max_overhang_deg=float(profile.get("maxOverhangDeg", defaults.max_overhang_deg)),
    )


def _jsonable(value: Any) -> Any:
    if isinstance(value, (int, float, str, bool)) or value is None:
        return value
    return str(value)


def _vec(v: Any) -> list[float]:
    return [_round(v.X), _round(v.Y), _round(v.Z)]


def _round(x: float) -> float:
    r = round(float(x), 4)
    return 0.0 if r == 0 or math.isclose(r, 0.0, abs_tol=1e-9) else r


def _ms(started: float) -> float:
    return round((time.perf_counter() - started) * 1000, 1)


def run_describe(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None, entities: list[dict[str, Any]]) -> dict[str, Any]:
    """Stable descriptions of picked entities (for links and the selection panel)."""
    build = cached_or_build(files, overrides, profile)
    return {"entities": describe({p.name: p.shape for p in build.parts}, entities)}


def run_match(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None, descriptors: list[dict[str, Any]]) -> dict[str, Any]:
    """Find described entities again in this build."""
    build = cached_or_build(files, overrides, profile)
    return {"matches": match({p.name: p.shape for p in build.parts}, descriptors)}


# ---------------------------------------------------------------------------
# query: ad-hoc read-only inspection of the last build
# ---------------------------------------------------------------------------


class QueryError(Exception):
    def __init__(self, message: str, traceback_text: str, stdout: str):
        super().__init__(message)
        self.traceback_text = traceback_text
        self.stdout = stdout


def run_query(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None, code: str) -> dict[str, Any]:
    """Run code against the built parts, REPL style: prints plus the value of a trailing expression.

    Nothing the code does is saved; it works on in-memory shapes of the current build.
    """
    import ast

    started = time.perf_counter()
    build = cached_or_build(files, overrides, profile)
    partsmith._reset(overrides, _profile(profile))  # so clearance() / profile() reflect the active profile

    ns: dict[str, Any] = {"__name__": "__query__"}
    exec("from build123d import *", ns)
    ns.update(
        parts={p.name: p.shape for p in build.parts},
        interference=partsmith.interference,
        distance=partsmith.distance,
        clearance=partsmith.clearance,
        profile=partsmith.profile,
    )

    try:
        tree = ast.parse(code, "<query>", "exec")
    except SyntaxError as exc:
        raise QueryError(f"SyntaxError: {exc.msg} (line {exc.lineno})", "", "") from None
    trailing = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        trailing = ast.Expression(tree.body.pop().value)

    captured = io.StringIO()
    value: Any = None
    try:
        with contextlib.redirect_stdout(captured), pywarnings.catch_warnings():
            pywarnings.simplefilter("ignore")
            exec(compile(tree, "<query>", "exec"), ns)
            if trailing is not None:
                value = eval(compile(trailing, "<query>", "eval"), ns)
    except Exception as exc:  # noqa: BLE001
        tbe = traceback.TracebackException.from_exception(exc)
        first = next((i for i, fr in enumerate(tbe.stack) if fr.filename == "<query>"), 0)
        tbe.stack = traceback.StackSummary.from_list(tbe.stack[first:])
        tb = re.sub(r'File "[^"]*/site-packages/', 'File "', "".join(tbe.format()))
        raise QueryError(f"{type(exc).__name__}: {exc}", tb, captured.getvalue()) from None

    return {
        "stdout": _clip(captured.getvalue(), 20000),
        "result": None if value is None else _clip(_describe(value), 8000),
        "durationMs": _ms(started),
    }


def _describe(value: Any) -> str:
    if hasattr(value, "wrapped") and hasattr(value, "bounding_box"):
        bb = value.bounding_box()
        kind = type(value).__name__
        extra = f", volume {value.volume:.3f} mm³" if hasattr(value, "volume") and value.volume else ""
        return f"{kind}: bbox min {_vec(bb.min)} max {_vec(bb.max)}{extra}"
    if isinstance(value, list) and value and all(hasattr(v, "wrapped") for v in value):
        lines = [f"{len(value)} × {type(value[0]).__name__}"]
        for i, v in enumerate(value[:40]):
            bb = v.bounding_box()
            lines.append(f"  [{i}] center {_vec(bb.center())}, size {_vec(bb.size)}")
        if len(value) > 40:
            lines.append(f"  … {len(value) - 40} more")
        return "\n".join(lines)
    return repr(value)


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + f"\n… ({len(text) - limit} more characters)"
