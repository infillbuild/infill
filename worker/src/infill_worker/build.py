"""Run a project's model script and turn the result into summaries, checks, plates and meshes."""

from __future__ import annotations

import contextlib
import copy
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
import types
import warnings as pywarnings
from collections.abc import Callable, Hashable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import build123d
import OCP
import infill
from infill_worker import guard, measured, ordered
from infill_worker.assembly import check_assembly
from infill_worker.design import BuiltPart, Design, DesignError, from_model
from infill_worker.entities import describe, match
from infill_worker.plates import layout
from infill_worker.printability import PartReport, check_printing, matrix, print_location
from infill_worker.reuse import Reuse, geometry
from infill_worker.tessellate import tessellate_part

ENTRY = "model.py"
ordered.install()


@dataclass
class Build:
    key: str
    design: Design
    params: list[dict[str, Any]]
    warnings: list[str]
    stdout: str
    module_globals: dict[str, Any]
    digest: str

    @property
    def parts(self) -> list[BuiltPart]:
        return self.design.parts


def geometry_digest(design: Design, profile: Any) -> str:
    """Tells whether a saved build came out the same again: exact geometry, instance transforms and print placement. Fills in
    each part's own digest. A model with offsets goes by its measurements instead (see ordered.used).

    "v4" builds have their offsets in order (ordered.py), "v3" ones rebuild a version from before that. Older schemes are only
    in saved versions; what they wrote for a tapered extrude differed from run to run.
    """
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Copy
    from OCP.BRepTools import BRepTools
    from OCP.TopTools import TopTools_FormatVersion

    digest = hashlib.sha256()
    for part in design.parts:
        stream = io.BytesIO()
        # A tapered extrude lists an edge's curves in an order that changes from run to run, and that order is written. A copy
        # lists them face by face. Faces that change places still change the digest: saved links go by their numbers.
        shape = BRepBuilderAPI_Copy(part.shape.wrapped, True, False).Shape()
        BRepTools.Write_s(shape, stream, False, False, TopTools_FormatVersion.TopTools_FormatVersion_VERSION_3)
        digest.update(stream.getbuffer())
        part.digest = hashlib.sha256(stream.getbuffer()).hexdigest()
    placements = [(i.name, i.part.name, matrix(i.location)) for i in design.instances]
    kinds = {p.name: p.kind for p in design.parts if not p.printed}
    plates = layout(design, profile)
    if ordered.used:
        solids = measured.pack([[measured.shape(p.shape) for p in design.parts], [{"name": n, "part": p, "matrix": m} for n, p, m in placements], kinds])
        packing = measured.pack(plates)
    else:
        digest.update(json.dumps(placements, sort_keys=True).encode())
        if kinds:
            digest.update(json.dumps({"kinds": kinds}, sort_keys=True).encode())
        solids = digest.hexdigest()
        packing = hashlib.sha256(json.dumps(plates, sort_keys=True).encode()).hexdigest()
    return f"{'v4' if ordered.enabled else 'v3'}:{OCP.__version__}:{build123d.__version__}:{solids}:{packing}"


def number_as(saved: str | None) -> None:
    """From here on, number faces as the version with this digest did, or as new versions do (None)."""
    ordered.enabled = saved is None or saved.startswith("v4:")


def same_geometry(saved: str, current: str) -> bool:
    old, new = saved.split(":"), current.split(":")
    if len(old) != 5 or len(new) != 5 or old[0] != new[0]:
        return saved == current
    # Measurements say the same whichever library version took them.
    libraries = old[1:3] == new[1:3] or all("~" in part for part in (old[3], new[3]))
    return libraries and measured.alike(old[3], new[3]) and measured.alike(old[4], new[4])


def needs_mesh_check(saved: str, current: str) -> bool:
    """A different serializer or plate packer needs verification against the original mesh.
    Geometry drift under the same serializer is a hard failure.
    """
    if re.fullmatch(r"[0-9a-f]{64}", saved):  # original unversioned digest
        return True
    old, new = saved.split(":"), current.split(":")
    return len(old) == len(new) == 5 and (old[:3] != new[:3] or measured.alike(old[3], new[3]))


_last: Build | None = None
_results: dict[Hashable, Any] = {}  # what the last full build found out, for the next (reuse.py)


def build_key(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None = None) -> str:
    blob = json.dumps({"files": files, "overrides": overrides, "profile": profile, "ordered": ordered.enabled}, sort_keys=True).encode()
    return hashlib.sha256(blob).hexdigest()


def run_build(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None, preview: bool = False, stage: Callable[[str], None] = lambda _: None, last: str | None = None) -> dict[str, Any]:
    """Execute the model and return the payload described by WorkerBuildResultSchema.

    Preview builds (slider drags) skip the overhang and thin-wall checks, which cost more than the build itself.

    Parts and pairs of parts that are as they were in the last full build keep its results (reuse.py).

    stage hears which part of the build starts ("model", "parts", "assembly"), so one that runs out of time can say where.

    last is the digest of the version before. It's given back when nothing changed, so equal digests mean equal geometry.
    """
    global _last, _results
    started = time.perf_counter()
    try:
        stage("model")
        build = execute(files, overrides, profile)
    except ModelError as exc:
        return {
            "ok": False,
            "parts": [],
            "params": exc.params,
            "warnings": [],
            "problems": [],
            "assembly": None,
            "instances": [],
            "joints": [],
            "plates": [],
            "stdout": exc.stdout,
            "error": exc.info,
            "mesh": None,
            "durationMs": _ms(started),
        }
    _last = build

    prof = _profile(profile)
    design = build.design
    reuse = Reuse(_results)
    warnings = list(build.warnings)
    problems: list[str] = []
    summaries = []
    meshes = []
    prof_key = json.dumps(profile, sort_keys=True)
    stage("parts")
    for p in design.parts:
        summary = {"kind": p.kind, **reuse.get(("summary", geometry(p)), lambda: summarize(p)), "name": p.name}
        if p.where:
            file, line = p.where
            source = next((f for f in sorted(files, key=len, reverse=True) if file.endswith("/" + f)), None)
            if source:
                summary["source"] = {"file": source, "line": line}
        faces = None
        def tessellate() -> dict[str, Any]:
            nonlocal faces
            mesh, faces = tessellate_part(p.name, p.color, p.shape)
            return mesh

        mesh = {**reuse.get(("mesh", geometry(p)), tessellate), "name": p.name, "color": p.color}
        meshes.append(mesh)
        count = sum(1 for i in design.instances if i.part is p)
        if not p.printed:
            # Shown and checked in the assembly, never printed: its summary has no print facts. A mesh says its kind only
            # then, so the meshes of printed parts stay as saved versions have them.
            mesh["kind"] = p.kind
            summaries.append({**summary, "count": count})
            continue
        if not summary["valid"]:
            warnings.append(f"{p.name}: the shape is not a valid solid. Slicers may fail or print it wrong.")

        def printing() -> PartReport:
            if faces is None and not preview:
                tessellate()
            return check_printing(p, faces or [], prof, count, preview=preview)

        # Its messages name the part.
        report = reuse.get(("printing", geometry(p), p.name, p.print_down, p.material, p.spares, count, prof_key, preview), printing)
        summary.update(report.fields)
        warnings.extend(report.warnings)
        problems.extend(report.problems)
        summaries.append(summary)

    stage("assembly")
    assembled = check_assembly(design, prof, preview=preview, reuse=reuse)
    warnings.extend(assembled.warnings)
    problems.extend(assembled.problems)
    if not preview:  # a slider drag passes through many shapes, and the next full build is compared with the last one
        _results = reuse.used
    plates = layout(design, prof)
    instances = [{"name": i.name, "part": i.part.name, "matrix": matrix(i.location)} for i in design.instances]
    return {
        "ok": True,
        "geometryDigest": last if last and same_geometry(last, build.digest) else build.digest,
        "parts": summaries,
        "params": build.params,
        "warnings": warnings,
        "problems": problems,
        "assembly": {"name": design.name},
        "instances": assembled.instances,
        "joints": assembled.joints,
        "plates": [
            {"index": pl["index"], "material": pl["material"], "items": _plate_counts(pl["items"])} for pl in plates
        ],
        "stdout": build.stdout,
        "error": None,
        "mesh": {"parts": meshes, "instances": instances, "plates": plates, "bbox": _bounds(assembled.instances)},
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

    workdir = Path(tempfile.mkdtemp(prefix="infill-build-"))
    for rel, content in files.items():
        target = workdir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")  # not the locale: native exporters reset it to C

    ctx = infill._reset(overrides, _profile(profile))
    entry_path = workdir / ENTRY
    module_globals: dict[str, Any] = {"__name__": "__main__", "__file__": str(entry_path)}
    captured = io.StringIO()
    ordered.used = False
    modules_before = set(sys.modules)
    sys.path.insert(0, str(workdir))
    design: Design | None = None
    try:
        code = compile(files[ENTRY], str(entry_path), "exec")
        with contextlib.redirect_stdout(captured), pywarnings.catch_warnings(record=True) as caught:
            pywarnings.simplefilter("always")
            with guard.user_code():
                exec(code, module_globals)
            model_fn = module_globals.get("model")
            if isinstance(model_fn, types.FunctionType):
                try:
                    with guard.user_code():
                        returned = model_fn()
                    design = from_model(returned, ctx)
                except DesignError as exc:
                    exc.where = exc.where or (model_fn.__code__.co_filename, model_fn.__code__.co_firstlineno)
                    raise
    except DesignError as exc:
        raise ModelError(_design_error(exc, workdir, files), captured.getvalue(), _params(ctx)) from None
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
    if design is None:
        raise ModelError(
            _error(
                "NoModelError",
                'The script defines no model(). Define model() returning infill.Assembly("Name", [infill.Part("Body", shape)]).',
                None,
                None,
                None,
                "",
            ),
            captured.getvalue(),
            _params(ctx),
        )
    if not design.instances:
        raise ModelError(
            _error("NoPartsError", f"The assembly {design.name!r} has no items. Add infill.Part objects or part.at(...) instances.", None, None, None, ""),
            captured.getvalue(),
            _params(ctx),
        )
    warnings = design.notes + warnings
    return Build(build_key(files, overrides, profile), design, _params(ctx), warnings, captured.getvalue(), module_globals, geometry_digest(design, _profile(profile)))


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


def _bounds(instances: list[dict[str, Any]]) -> dict[str, list[float]] | None:
    """Assembled bounds: the union of every instance's occupied box."""
    if not instances:
        return None
    mins = [min(i["boundsMin"][k] for i in instances) for k in range(3)]
    maxs = [max(i["boundsMax"][k] for i in instances) for k in range(3)]
    return {"min": mins, "max": maxs}


def _plate_counts(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    counts: dict[str, int] = {}
    for it in items:
        counts[it["part"]] = counts.get(it["part"], 0) + 1
    return [{"part": k, "count": v} for k, v in counts.items()]


# ---------------------------------------------------------------------------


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


def _design_error(exc: DesignError, workdir: Path, files: dict[str, str]) -> dict[str, Any]:
    rel = line = None
    if exc.where and str(exc.where[0]).startswith(str(workdir)):
        rel, line = str(Path(exc.where[0]).relative_to(workdir)), exc.where[1]
    where = f"{rel} line {line}" if rel else ""
    return _error("InfillError", str(exc), line, rel, _line(files, rel, line), f"InfillError: {exc}" + (f" ({where})" if where else ""))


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


def _profile(profile: dict[str, Any] | None) -> infill.Profile:
    """Translate the server's PrinterProfile JSON into the helper library's Profile."""
    if not profile:
        return infill.Profile()
    printer = profile.get("printer") or {}
    material = profile.get("material") or {}
    defaults = infill.Profile()
    return infill.Profile(
        name=str(printer.get("name", defaults.name)),
        build_volume=tuple(printer.get("buildVolume", defaults.build_volume)),  # type: ignore[arg-type]
        nozzle=float(profile.get("nozzle", defaults.nozzle)),
        layer_height=float(profile.get("layerHeight", defaults.layer_height)),
        material=str(material.get("name", defaults.material)),
        clearances={k: float(v) for k, v in (material.get("clearances") or defaults.clearances).items()},
        min_wall=float(profile.get("minWall", defaults.min_wall)),
        max_overhang_deg=float(profile.get("maxOverhangDeg", defaults.max_overhang_deg)),
        moving_bed=bool(printer.get("movingBed", defaults.moving_bed)),
        brim=(profile.get("process") or {}).get("brim"),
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
    copies = _copies(build, profile)
    for ref in entities:
        if ref.get("instance") and (ref["part"], ref["instance"]) not in copies:
            raise ValueError(f"Unknown copy {ref['instance']!r} of {ref['part']!r}")
    return {"entities": describe({p.name: p.shape for p in build.parts}, entities)}


def run_match(files: dict[str, str], overrides: dict[str, Any], profile: dict[str, Any] | None, descriptors: list[dict[str, Any]]) -> dict[str, Any]:
    """Find described entities again in this build."""
    build = cached_or_build(files, overrides, profile)
    return {"matches": match({p.name: p.shape for p in build.parts}, descriptors, _copies(build, profile))}


def _copies(build: Build, profile: dict[str, Any] | None) -> set[tuple[str, str]]:
    copies = {(i.part.name, i.name) for i in build.design.instances}
    for plate in layout(build.design, _profile(profile)):
        copies.update((item["part"], item["name"]) for item in plate["items"])
    return copies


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
    try:
        tree = ast.parse(code, "<query>", "exec")
    except SyntaxError as exc:
        raise QueryError(f"SyntaxError: {exc.msg} (line {exc.lineno})", "", "") from None
    global _last
    build = cached_or_build(files, overrides, profile)
    infill._reset(overrides, _profile(profile))
    ns: dict[str, Any] = {"__name__": "__query__", "infill": infill}
    exec("from build123d import *", ns)

    # Most measurements only need the shapes. Give them a private copy, including
    # assembly aliases. A model helper can close over the original shapes, so use
    # the detached build for those queries and for objects that cannot be copied.
    names = {node.id for node in ast.walk(tree) if isinstance(node, ast.Name)}
    dynamic = bool(names & {"globals", "locals", "vars", "eval", "exec"})
    custom = {k: v for k, v in build.module_globals.items() if not k.startswith("__") and (k not in ns or ns[k] is not v)}
    detached = dynamic or any(k in names and type(v) not in (str, int, float, complex, bool, type(None)) for k, v in custom.items())
    if not detached:
        try:
            with guard.user_code():
                design = copy.deepcopy(build.design)
        except Exception:
            detached = True
    if detached:
        _last = None
        design = build.design
        ns.update(custom)
    else:
        ns.update({k: v for k, v in custom.items() if k in names})
    ns.update(
        parts={p.name: p.shape for p in design.parts},
        instances={i.name: i.shape for i in design.instances},
        printed={p.name: print_location(p.shape, p.print_down) * p.shape for p in design.printed},
        assembly=design.assembly,
        interference=infill.interference,
        distance=infill.distance,
        clearance=infill.clearance,
        profile=infill.profile,
    )

    trailing = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        trailing = ast.Expression(tree.body.pop().value)

    captured = io.StringIO()
    value: Any = None
    try:
        with contextlib.redirect_stdout(captured), pywarnings.catch_warnings():
            pywarnings.simplefilter("ignore")
            with guard.user_code():
                exec(compile(tree, "<query>", "exec"), ns)
                if trailing is not None:
                    value = eval(compile(trailing, "<query>", "eval"), ns)
    except Exception as exc:  # noqa: BLE001
        tbe = traceback.TracebackException.from_exception(exc)
        first = next((i for i, fr in enumerate(tbe.stack) if fr.filename == "<query>"), 0)
        tbe.stack = traceback.StackSummary.from_list(tbe.stack[first:])
        tb = re.sub(r'File "[^"]*/site-packages/', 'File "', "".join(tbe.format()))
        raise QueryError(f"{type(exc).__name__}: {exc}", tb, _clip(captured.getvalue(), 20000)) from None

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
    """Says so first when it cuts: a note after thousands of characters is easy to miss, and a client may cut it off too."""
    if len(text) <= limit:
        return text
    note = f"[CUT OFF: the first {limit:,} of {len(text):,} characters. Print less, or get the rest in parts.]"
    return f"{note}\n{text[:limit]}\n{note}"
