"""Evaluate one experiment run: execute the model in the given syntax and report on the normalized design.

    uv run --project worker python spike/syntax/evaluate.py <registry|tree|plan|v2|v2alias> spike/syntax/runs/<run>

Prints a build-style report for the agent, writes eval.json, and appends one line per call to eval.log.
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import time
import traceback
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SYNTAXES = ("registry", "tree", "plan", "v2", "v2alias")
PLATE = (256.0, 256.0, 256.0)
SPACING = 5.0
PROFILE = SimpleNamespace(max_overhang_deg=45.0, min_wall=0.8, nozzle=0.4)


def main() -> None:
    if len(sys.argv) != 3 or sys.argv[1] not in SYNTAXES:
        print(__doc__)
        sys.exit(2)
    syntax, run_dir = sys.argv[1], Path(sys.argv[2]).resolve()
    # The condition's `partsmith` package must win over the worker's real one.
    sys.path[:0] = [str(HERE / "harness" / syntax), str(HERE / "harness"), str(ROOT / "worker" / "src")]

    started = time.perf_counter()
    report: dict = {"syntax": syntax, "run": run_dir.name, "ok": False}
    try:
        design, stdout = load_design(syntax, run_dir)
        report.update(evaluate(design))
        report["stdout"] = stdout
        report["ok"] = not report["errors"]
    except Failure as exc:
        report["errors"] = [exc.message]
        report["error_kind"] = exc.kind
        report["traceback"] = exc.tb
    report["seconds"] = round(time.perf_counter() - started, 2)

    print(render(report))
    (run_dir / "eval.json").write_text(json.dumps(report, indent=2, default=str))
    with (run_dir / "eval.log").open("a") as log:
        log.write(json.dumps({"t": time.strftime("%H:%M:%S"), "ok": report["ok"], "kind": report.get("error_kind"), "errors": report.get("errors", [])[:3]}) + "\n")


class Failure(Exception):
    def __init__(self, message: str, kind: str, tb: str = ""):
        super().__init__(message)
        self.message, self.kind, self.tb = message, kind, tb


def load_design(syntax: str, run_dir: Path):
    import common

    model = run_dir / "model.py"
    if not model.exists():
        raise Failure(f"No model.py in {run_dir}", "setup")
    ns = {"__name__": "__main__", "__file__": str(model)}
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            exec(compile(model.read_text(), str(model), "exec"), ns)
            import partsmith

            if syntax == "registry":
                design = partsmith._collect()
            else:
                if "model" not in ns or not callable(ns["model"]):
                    raise common.ApiError("model.py must define a function model() that returns an Assembly" + (" (ps.Assembly)" if syntax.startswith("v2") else ""))
                design = partsmith._to_design(ns["model"]())
                if syntax == "plan":
                    apply_plan(design, run_dir / "plan.toml")
    except common.ApiError as exc:
        raise Failure(f"API error: {exc}{where(exc, model)}", "api", short_tb(exc, model)) from None
    except SyntaxError as exc:
        raise Failure(f"SyntaxError: {exc.msg} (model.py line {exc.lineno})", "syntax") from None
    except Exception as exc:  # noqa: BLE001
        raise Failure(f"{type(exc).__name__}: {exc}{where(exc, model)}", "model", short_tb(exc, model)) from None
    return design, out.getvalue()


def apply_plan(design, plan_path: Path) -> None:
    import tomllib

    import common

    if not plan_path.exists():
        design.notes.append("No plan.toml: every part prints as modeled (down = -Z).")
        return
    try:
        plan = tomllib.loads(plan_path.read_text())
    except tomllib.TOMLDecodeError as exc:
        raise common.ApiError(f"plan.toml: {exc}") from None
    entries = plan.get("part", {})
    known = {p.name: p for p in design.parts}
    for name, entry in entries.items():
        if name not in known:
            raise common.ApiError(f"plan.toml: [part.{name!r}] doesn't match any part. Parts: {', '.join(known)}")
        unknown = set(entry) - {"down", "spares"}
        if unknown:
            raise common.ApiError(f"plan.toml: [part.{name!r}] has unknown key(s) {', '.join(sorted(unknown))}; use down and spares")
        if "down" in entry:
            known[name].down = common.check_down(entry["down"], f"plan.toml [part.{name!r}]")
        if "spares" in entry:
            if not isinstance(entry["spares"], int) or entry["spares"] < 0:
                raise common.ApiError(f"plan.toml: [part.{name!r}] spares must be a whole number ≥ 0")
            known[name].spares = entry["spares"]
    missing = [n for n in known if n not in entries]
    if missing:
        design.notes.append(f"No plan entry for {', '.join(missing)}: printed as modeled (down = -Z).")


def where(exc: BaseException, model: Path) -> str:
    frames = [f for f in traceback.extract_tb(exc.__traceback__) if f.filename == str(model)]
    return f" (model.py line {frames[-1].lineno}: {frames[-1].line})" if frames else ""


def short_tb(exc: BaseException, model: Path) -> str:
    tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    return tb.replace(str(model.parent) + "/", "")[-2500:]


# ---------------------------------------------------------------------------


ORIENT = {"-Z": (0, 0, 0), "+Z": (180, 0, 0), "+X": (0, 90, 0), "-X": (0, -90, 0), "+Y": (-90, 0, 0), "-Y": (90, 0, 0)}


def oriented(shape, down: str):
    from build123d import Pos, Rot

    s = Rot(*ORIENT[down]) * shape
    bb = s.bounding_box()
    return Pos(-bb.center().X, -bb.center().Y, -bb.min.Z) * s


FITS = {"press": 0.1, "snug": 0.15, "sliding": 0.2, "loose": 0.3}
FIXED = ("press", "snug", "glue", "screw")


def evaluate(design) -> dict:
    from partsmith_worker import checks as ck
    from partsmith_worker.tessellate import tessellate_part

    errors: list[str] = []
    warnings: list[str] = list(design.notes)
    parts = []
    for p in design.parts:
        count = sum(1 for i in design.instances if i.part is p)
        s = oriented(p.shape, p.down)
        bb = s.bounding_box()
        size = [round(bb.size.X, 2), round(bb.size.Y, 2), round(bb.size.Z, 2)]
        solids = len(s.solids())
        fits = all(d <= lim + 1e-6 for d, lim in zip(size, PLATE)) or all(d <= lim + 1e-6 for d, lim in zip([size[1], size[0], size[2]], PLATE))
        info = {"name": p.name, "count": count, "spares": p.spares, "down": p.down, "orientation_from": p.orientation_source,
                "size": size, "volume": round(float(s.volume), 1), "solids": solids, "fits": fits,
                "overhang_area": 0.0, "supports": "none", "narrow_overhangs": 0}
        if solids == 0:
            errors.append(f"{p.name}: no solid volume.")
        elif solids > 1:
            errors.append(f"{p.name}: consists of {solids} separate solids; a part must be one printed piece.")
        if not fits:
            errors.append(f"{p.name}: {size[0]} × {size[1]} × {size[2]} mm in print orientation doesn't fit the {PLATE[0]:.0f} × {PLATE[1]:.0f} × {PLATE[2]:.0f} mm build volume.")
        if solids:
            _, faces = tessellate_part(p.name, None, s)
            checks = ck.check_part(s, faces, PROFILE)
            major = [f for f in checks.overhang_faces if f.area >= ck.MIN_AREA and f.width > ck.NARROW]
            minor = [f for f in checks.overhang_faces if f not in major and f.area >= ck.MIN_AREA]
            info["overhang_area"] = round(sum(f.area for f in checks.overhang_faces), 1)
            info["thinnest_wall"] = checks.thinnest
            info["narrow_overhangs"] = len(minor)
            if major:
                steepest = max(f.steepest for f in major)
                info["supports"] = f"needed under {sum(f.area for f in major):.0f} mm² (steepest {steepest:.0f}°)" if steepest >= 60 else f"optional, mild overhang {sum(f.area for f in major):.0f} mm² (steepest {steepest:.0f}°)"
            warnings.extend(ck.warnings_for(p.name, checks, PROFILE))
        parts.append(info)

    # Assembled pose.
    placed = [(i, i.location * i.part.shape) for i in design.instances]
    shape_of = {id(i): sh for i, sh in placed}
    boxes = [sh.bounding_box() for _, sh in placed]
    overlaps = []
    for x in range(len(placed)):
        for y in range(x + 1, len(placed)):
            if not _boxes_touch(boxes[x], boxes[y]):
                continue
            vol = _common_volume(placed[x][1], placed[y][1])
            if vol > 0.001:
                overlaps.append({"a": placed[x][0].name, "b": placed[y][0].name, "volume": round(vol, 3)})
    for o in overlaps:
        errors.append(f"Assembled: {o['a']} and {o['b']} overlap by {o['volume']} mm³ (printed parts can't occupy the same space).")

    joints = []
    for j in design.joints:
        sa, sb = shape_of[id(j.a)], shape_of[id(j.b)]
        gap = round(float(sa.distance_to(sb)), 3)
        vol = _common_volume(sa, sb)
        info = {"a": j.a.name, "b": j.b.name, "kind": j.kind, "gap": gap, "ok": True}
        if vol > 0.001:
            info["state"], info["ok"] = f"overlap {vol:.3f} mm³", False
        elif j.kind in FITS:
            radial = _radial_gap(sa, sb)
            expected = FITS[j.kind]
            if radial is not None:
                good = abs(radial - expected) <= 0.03
                info["radial_gap"] = round(radial, 3)
                info["state"] = f"radial gap {radial:.2f} mm ({j.kind} expects {expected} ✓)" if good else f"radial gap {radial:.2f} mm, but {j.kind} expects {expected}"
                info["ok"] = good
            else:
                info["state"] = ("touching" if gap < 0.01 else f"gap {gap} mm") + " (no coaxial round fit found to judge)"
        elif j.kind in ("rest", "glue"):
            good = gap < 0.01
            info["state"] = ("resting ✓" if j.kind == "rest" else "touching ✓") if good else f"gap {gap} mm, but {j.kind} expects contact"
            info["ok"] = good
        elif j.kind == "hinge":
            info.update(_hinge(j, placed, design))
        else:
            info["state"] = "touching" if gap < 0.01 else f"gap {gap} mm"
        if not info["ok"]:
            warnings.append(f"Joint {j.a.name} ↔ {j.b.name} ({j.kind}): {info['state']}")
        elif gap > 2.0 and j.kind != "hinge":
            warnings.append(f"Joint {j.a.name} ↔ {j.b.name} ({j.kind}): the parts are {gap} mm apart in the assembly. Are they placed where they connect?")
        joints.append(info)

    joined = {frozenset((j.a.name, j.b.name)) for j in design.joints}
    touching_undeclared = []
    for x in range(len(placed)):
        for y in range(x + 1, len(placed)):
            pair = frozenset((placed[x][0].name, placed[y][0].name))
            if pair in joined or not _boxes_touch(boxes[x], boxes[y], 0.3):
                continue
            d = float(placed[x][1].distance_to(placed[y][1]))
            if d < 0.3:
                touching_undeclared.append(f"{placed[x][0].name} ↔ {placed[y][0].name} ({'touching' if d < 0.01 else f'{d:.2f} mm apart'})")

    plates = _pack([(p["size"], p["count"] + p["spares"]) for p in parts if p["fits"]])
    return {
        "errors": errors,
        "warnings": warnings,
        "parts": parts,
        "instances": [{"name": i.name, "part": i.part.name, "at": _loc(i.location), "rot": _rot(i.location),
                       "bounds": _bounds(shape_of[id(i)])} for i in design.instances],
        "joints": joints,
        "touching_without_joint": touching_undeclared,
        "plates": plates,
    }


def _hinge(j, placed, design) -> dict:
    """Swing j.a about the axis through the range and look for collisions with everything not fixed to it."""
    fixed_to_a = {id(x.b) if x.a is j.a else id(x.a) for x in design.joints if x.kind in FIXED and (x.a is j.a or x.b is j.a)}
    moving = next(sh for i, sh in placed if i is j.a)
    others = [(i, sh) for i, sh in placed if i is not j.a and id(i) not in fixed_to_a]
    lo, hi = j.range
    step = 5 if hi >= lo else -5
    angles = list(range(int(lo), int(hi) + (1 if step > 0 else -1), step))
    if angles[-1] != hi:
        angles.append(hi)
    for ang in angles:
        swung = moving.rotate(j.axis, ang)
        for i, sh in others:
            vol = _common_volume(swung, sh)
            if vol > 0.01:
                hint = ""
                if ang in angles[:2]:
                    # Blocked at the very start: suggest flipping only if the other direction is actually free.
                    flipped = moving.rotate(j.axis, -angles[1])
                    if all(_common_volume(flipped, sh2) <= 0.01 for _, sh2 in others):
                        hint = (" It collides right away but the other direction is free: angles follow the right-hand rule about the axis"
                                f" direction, so try range=({lo}, {-hi}) or reverse the axis direction.")
                    else:
                        hint = " It is blocked right at the start in both directions: check the clearance around the hinge axis."
                return {"state": f"collides with {i.name} at {ang}° ({vol:.1f} mm³ overlap), range {lo}° to {hi}°.{hint}", "ok": False, "swing_free_to": ang - step}
    return {"state": f"swings freely from {lo}° to {hi}° ✓", "ok": True, "swing_free_to": hi}


def _radial_gap(sa, sb) -> float | None:
    """Clearance between coaxial round surfaces of two parts (pin in hole), or None."""
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.GeomAbs import GeomAbs_Cylinder
    from OCP.gp import gp_Vec

    def cyls(shape):
        out = []
        for f in shape.faces():
            ad = BRepAdaptor_Surface(f.wrapped)
            if ad.GetType() == GeomAbs_Cylinder:
                c = ad.Cylinder()
                out.append((c.Axis().Location(), c.Axis().Direction(), c.Radius()))
        return out

    best = None
    cb = cyls(sb)
    for pa, da, ra in cyls(sa):
        for pb, db, rb in cb:
            if abs(abs(da.Dot(db)) - 1) > 1e-4:
                continue
            if gp_Vec(pa, pb).Crossed(gp_Vec(da)).Magnitude() > 0.02:
                continue
            g = abs(ra - rb)
            if 0.0 < g < 1.0 and (best is None or g < best):
                best = g
    return best


def _rot(loc) -> list[float]:
    o = loc.orientation
    return [round(o.X, 1) + 0.0, round(o.Y, 1) + 0.0, round(o.Z, 1) + 0.0]


def _bounds(shape) -> str:
    bb = shape.bounding_box()
    return f"x {bb.min.X:.1f}..{bb.max.X:.1f}, y {bb.min.Y:.1f}..{bb.max.Y:.1f}, z {bb.min.Z:.1f}..{bb.max.Z:.1f}"


def _boxes_touch(a, b, tol: float = 0.01) -> bool:
    return not (a.max.X < b.min.X - tol or b.max.X < a.min.X - tol or a.max.Y < b.min.Y - tol or b.max.Y < a.min.Y - tol or a.max.Z < b.min.Z - tol or b.max.Z < a.min.Z - tol)


def _common_volume(a, b) -> float:
    try:
        c = a & b
        return float(c.volume) if c is not None else 0.0
    except Exception:  # noqa: BLE001
        return 0.0


def _loc(loc) -> list[float]:
    p = loc.position
    return [round(p.X, 2), round(p.Y, 2), round(p.Z, 2)]


def _pack(items: list[tuple[list[float], int]]) -> int:
    """Shelf-pack footprints onto plates; returns the plate count."""
    rects = []
    for size, n in items:
        w, d = sorted(size[:2], reverse=True)
        rects += [(w, d)] * n
    rects.sort(key=lambda r: -r[1])
    plates, x, y, row = 1 if rects else 0, 0.0, 0.0, 0.0
    for w, d in rects:
        if x + w > PLATE[0]:
            x, y, row = 0.0, y + row + SPACING, 0.0
        if y + d > PLATE[1]:
            plates, x, y, row = plates + 1, 0.0, 0.0, 0.0
        x += w + SPACING
        row = max(row, d)
    return plates


def render(r: dict) -> str:
    lines = []
    if r.get("error_kind"):
        lines.append(f"FAILED ({r['error_kind']} error, {r['seconds']} s)")
        lines += r["errors"]
        if r.get("traceback") and r["error_kind"] == "model":
            lines += ["", r["traceback"].strip()]
        return "\n".join(lines)
    n_warn = len(r["warnings"])
    status = "PROBLEMS" if r["errors"] else (f"OK with {n_warn} warning{'s' if n_warn != 1 else ''}" if n_warn else "OK")
    lines.append(f"{status}: {len(r['parts'])} part(s), {len(r['instances'])} instance(s), {len(r['joints'])} joint(s), {r['plates']} plate(s) ({r['seconds']} s)")
    lines.append("Parts (in print orientation; supports judged for that orientation):")
    for p in r["parts"]:
        extra = f" + {p['spares']} spare(s)" if p["spares"] else ""
        wall = f", thinnest wall {p['thinnest_wall']} mm" if p.get("thinnest_wall") is not None else ""
        narrow = f", {p['narrow_overhangs']} narrow overhang(s) that bridge" if p.get("narrow_overhangs") else ""
        lines.append(f"- {p['name']} ×{p['count']}{extra}: down = {p['down']}, {p['size'][0]} × {p['size'][1]} × {p['size'][2]} mm, "
                     f"{p['volume'] / 1000:.2f} cm³, {p['solids']} solid(s){wall}, overhang {p['overhang_area']} mm², supports: {p['supports']}{narrow}")
    lines.append("Instances (assembled):")
    for i in r["instances"]:
        rot = f", rotated {i['rot']}" if any(i["rot"]) else ""
        lines.append(f"- {i['name']} at {i['at']}{rot}; occupies {i['bounds']}")
    if r["joints"]:
        lines.append("Joints:")
        for j in r["joints"]:
            lines.append(f"- {j['a']} ↔ {j['b']} ({j['kind']}): {j['state']}")
    if r["touching_without_joint"]:
        lines.append("Touching or within 0.3 mm without a joint: " + ", ".join(r["touching_without_joint"]))
    if r["errors"]:
        lines.append("Errors:")
        lines += [f"- {e}" for e in r["errors"]]
    lines.append("Warnings:" if r["warnings"] else "Warnings: none")
    lines += [f"- {w}" for w in r["warnings"]]
    if r.get("stdout", "").strip():
        lines.append("stdout:\n" + r["stdout"].strip()[:2000])
    return "\n".join(lines)


if __name__ == "__main__":
    main()
