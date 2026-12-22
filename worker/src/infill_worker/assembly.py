"""Checks on the assembled pose: overlaps, contact without a joint, and each joint's verdict."""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cached_property
from typing import Any

from infill_worker.checks import Cylinder, cylinder_of
from infill_worker.design import BuiltInstance, BuiltJoint, Design
from infill_worker.printability import matrix
from infill_worker.reuse import Reuse, pose

FITS = ("press", "snug", "sliding", "loose")
FIXED = ("press", "snug", "glue", "screw")  # parts joined this way move together
FIT_TOLERANCE = 0.03  # mm: a measured gap within this of infill.clearance(kind) passes
CONTACT = 0.01  # mm: closer than this counts as touching
NEAR = 0.05  # mm: touching without a joint is reported below this (well under the 0.3 mm loose clearance)
MAX_FIT_GAP = 1.0  # mm: gaps up to this between facing surfaces are candidates for a fit
MIN_OVERLAP = 0.001  # mm³
DIGITS = 6  # measurements are rounded first: their last digits depend on where in the assembly the parts are
HINGE_STEP = 5  # degrees


@dataclass
class AssemblyReport:
    instances: list[dict[str, Any]] = field(default_factory=list)
    joints: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)


def check_assembly(design: Design, profile: Any, *, preview: bool, reuse: Reuse | None = None) -> AssemblyReport:
    report = AssemblyReport()
    reuse = reuse or Reuse()
    shapes = {id(i): i.shape for i in design.instances}
    boxes = {id(i): shapes[id(i)].bounding_box() for i in design.instances}
    for inst in design.instances:
        bb = boxes[id(inst)]
        report.instances.append(
            {
                "name": inst.name,
                "part": inst.part.name,
                "position": _vec(inst.location.position),
                "rotation": _rot(inst.location),
                "boundsMin": _vec(bb.min),
                "boundsMax": _vec(bb.max),
            }
        )
    if preview:
        report.joints = [{"a": j.a.name, "b": j.b.name, "kind": j.kind, "ok": False, "verdict": "skipped", "state": "not checked in a preview"} for j in design.joints]
        return report

    # Overlaps between any two instances. Two reference parts are the world as it is: only a declared joint has them checked.
    insts = design.instances
    joined = {frozenset((id(j.a), id(j.b))) for j in design.joints}
    uncertain: set[frozenset[int]] = set()
    overlap: dict[frozenset[int], float] = {}
    for x in range(len(insts)):
        for y in range(x + 1, len(insts)):
            a, b = insts[x], insts[y]
            if a.part.reference and b.part.reference and frozenset((id(a), id(b))) not in joined:
                continue
            if not _boxes_near(boxes[id(a)], boxes[id(b)], CONTACT):
                continue
            try:
                vol, where = _placed(reuse, "overlap", a, b, lambda: _common(shapes[id(a)], shapes[id(b)]), lambda r: r[0] <= MIN_OVERLAP)
            except Exception:
                uncertain.add(frozenset((id(a), id(b))))
                report.warnings.append(f"{a.name} and {b.name}: overlap check inconclusive (intersection failed)")
                continue
            if vol <= MIN_OVERLAP:
                continue
            overlap[frozenset((id(a), id(b)))] = vol
            if a.part.reference == b.part.reference:
                why = "Printed parts can't occupy the same space." if not a.part.reference else "Reference parts can't occupy the same space."
            else:
                ref, printed = (a, b) if a.part.reference else (b, a)
                why = f"{ref.name} is a reference part: {printed.name} has to make room for it."
            report.problems.append(f"{a.name} and {b.name} overlap by {vol:.3f} mm³ in the assembly ({where}). {why}")

    # Joints.
    surfaces = {k: _Surfaces(shape) for k, shape in shapes.items()}
    for j in design.joints:
        try:
            if frozenset((id(j.a), id(j.b))) in uncertain:
                raise ValueError("overlap check failed")
            def check() -> dict[str, Any]:
                return _joint(j, design, shapes, boxes, surfaces, overlap, profile)

            if j.kind == "hinge" or frozenset((id(j.a), id(j.b))) in overlap:
                info = check()  # a hinge's sweep goes past every other part
            else:
                kept = reuse.get(("joint", j.kind, profile.clearances.get(j.kind), pose(j.a, j.b)), check)
                info = {**kept, "a": j.a.name, "b": j.b.name}
        except Exception as exc:
            info = {"a": j.a.name, "b": j.b.name, "kind": j.kind, "ok": False,
                    "verdict": "inconclusive", "state": f"check inconclusive ({exc})"}
        info.setdefault("verdict", "pass" if info["ok"] else "fail")
        report.joints.append(info)
        label = f"Joint {j.a.name} ↔ {j.b.name} ({j.kind})"
        if info.pop("_problem", False):
            report.problems.append(f"{label}: {info['state']}")
        elif not info["ok"] and not info.get("overlap"):
            report.warnings.append(f"{label}: {info['state']}")
        elif info["ok"] and info.get("gap", 0) > 2.0 and j.kind != "hinge":
            report.warnings.append(f"{label}: the parts are {info['gap']} mm apart in the assembly. Are they placed where they connect?")

    # Touching without a joint.
    for x in range(len(insts)):
        for y in range(x + 1, len(insts)):
            a, b = insts[x], insts[y]
            pair = frozenset((id(a), id(b)))
            if a.part.reference and b.part.reference:
                continue
            if pair in uncertain or pair in joined or pair in overlap or not _boxes_near(boxes[id(a)], boxes[id(b)], NEAR):
                continue
            d, pa, pb = _placed(
                reuse, "distance", a, b, lambda: _closest(shapes[id(a)], shapes[id(b)]), lambda r: r[0] >= NEAR
            )
            if d < NEAR:
                at = (pa + pb) / 2
                report.warnings.append(
                    f"{a.name} and {b.name} touch ({'0.00' if d < CONTACT else f'{d:.2f}'} mm apart) near "
                    f"({_n(at.X)}, {_n(at.Y)}, {_n(at.Z)}) but have no joint. Declare how they connect, "
                    f'e.g. infill.Joint(a, b, "rest"), or move them apart.'
                )
    return report


def _placed(reuse: Reuse, what: str, a: BuiltInstance, b: BuiltInstance, measure: Callable[[], Any], fine: Callable[[Any], bool]) -> Any:
    """A measurement of two instances that also says where in the assembly. A fine one is so wherever the pair is;
    any other gets reported with its place, so it's only kept for a pair that is still there."""
    at = tuple(matrix(a.location))
    result, place = reuse.get((what, pose(a, b)), lambda: (measure(), at))
    return result if place == at or fine(result) else measure()


def _joint(j: BuiltJoint, design: Design, shapes: dict[int, Any], boxes: dict[int, Any], surfaces: dict[int, _Surfaces], overlap: dict[frozenset[int], float], profile: Any) -> dict[str, Any]:
    sa, sb = shapes[id(j.a)], shapes[id(j.b)]
    fa, fb = surfaces[id(j.a)], surfaces[id(j.b)]
    gap = round(round(float(sa.distance_to(sb)), DIGITS), 3)
    info: dict[str, Any] = {"a": j.a.name, "b": j.b.name, "kind": j.kind, "gap": gap, "ok": True}
    vol = overlap.get(frozenset((id(j.a), id(j.b))), 0.0)
    if vol > MIN_OVERLAP:
        info.update(ok=False, overlap=round(vol, 3), state=f"the parts overlap by {vol:.3f} mm³")
        return info

    if j.kind in FITS:
        expected = float(profile.clearances.get(j.kind, 0.0))
        radial = _radial_fit(fa, fb)
        if radial is not None:
            g, d = radial
            good = round(abs(g - expected), DIGITS) <= FIT_TOLERANCE
            info["radialGap"] = round(g, 3)
            info["ok"] = good
            info["state"] = (
                f"radial gap {g:.2f} mm at ⌀{d:.1f} ({j.kind} expects {expected:.2f} ✓)"
                if good
                else f'radial gap {g:.2f} mm at ⌀{d:.1f}, but {j.kind} expects {expected:.2f}. Size the hole with infill.clearance("{j.kind}").'
            )
            return info
        sides, contact = _flat_fit(fa, fb)
        if sides:
            g = min(sides)
            good = round(abs(g - expected), DIGITS) <= FIT_TOLERANCE
            shown = " / ".join(f"{s:.2f}" for s in sorted(set(round(s, 2) for s in sides))[:3])
            rest = f", resting contact {contact:.0f} mm²" if contact >= 1 else ""
            info["flatGap"] = round(g, 3)
            info["ok"] = good
            info["state"] = (
                f"flat gap {shown} mm ({j.kind} expects {expected:.2f} ✓){rest}"
                if good
                else f'flat gap {shown} mm{rest}, but {j.kind} expects {expected:.2f}. Size the slot with infill.clearance("{j.kind}").'
            )
            return info
        info.update(ok=False, verdict="inconclusive")
        info["state"] = ("touching" if gap < CONTACT else f"gap {gap} mm") + " (inconclusive: no round or flat fit found to judge)"
        return info

    if j.kind in ("rest", "glue"):
        if gap >= CONTACT:
            info.update(ok=False, state=f"gap {gap} mm, but {j.kind} expects contact")
            return info
        area = round(_contact_area(fa, fb), DIGITS)  # 5.5 mm² reads the same whichever way the last digit falls
        info["contactArea"] = round(area, 1)
        if j.kind == "rest":
            info["state"] = f"resting ✓ (contact {area:.0f} mm²)" if area >= 1 else "resting ✓"
        elif area < 1:
            info.update(ok=False, state="touches only along a line or point (contact area under 1 mm²); glue needs a shared surface")
        else:
            info["state"] = f"touching ✓, contact area {area:.0f} mm²"
        return info

    if j.kind == "hinge":
        info.update(_hinge(j, design, shapes, boxes))
        return info

    info["state"] = "touching" if gap < CONTACT else f"gap {gap} mm"
    return info


# ---------------------------------------------------------------------------
# Hinge sweep
# ---------------------------------------------------------------------------


def _hinge(j: BuiltJoint, design: Design, shapes: dict[int, Any], boxes: dict[int, Any]) -> dict[str, Any]:
    """Swing j.a (and everything fixed to it) about the axis through the range; look for collisions."""
    moving = _fixed_group(j.a, j.b, design)
    moving_ids = {id(i) for i in moving}
    others = [i for i in design.instances if id(i) not in moving_ids]
    joined = {frozenset((id(x.a), id(x.b))) for x in design.joints}
    placed_overlap: dict[frozenset[int], bool] = {}

    def as_modeled(m: BuiltInstance, o: BuiltInstance) -> bool:
        """Two reference parts no joint connects that overlap where they are placed: the world as it was modeled, which
        check_assembly leaves alone. The sweep leaves that pair alone too. A reference part the motion carries into
        another one is a collision like any other: the phone in a dock that swings up against the shelf above."""
        if not (m.part.reference and o.part.reference):
            return False
        pair = frozenset((id(m), id(o)))
        if pair in joined:
            return False
        if pair not in placed_overlap:
            near = _boxes_near(boxes[id(m)], boxes[id(o)], 0.0)
            placed_overlap[pair] = near and _common(shapes[id(m)], shapes[id(o)])[0] > MIN_OVERLAP
        return placed_overlap[pair]
    lo, hi = float(j.range[0]), float(j.range[1])  # type: ignore[index]
    step = HINGE_STEP if hi >= lo else -HINGE_STEP
    angles: list[float] = []
    a = lo
    while (a <= hi + 1e-9) if step > 0 else (a >= hi - 1e-9):
        angles.append(a)
        a += step
    if not angles or abs(angles[-1] - hi) > 1e-9:
        angles.append(hi)
    direction = _start_direction(j, shapes[id(j.a)], step)
    span = f"{_deg(lo)}° to {_deg(hi)}°"

    def collision(angle: float) -> tuple[BuiltInstance, BuiltInstance, float] | None:
        for m in moving:
            swung = shapes[id(m)].rotate(j.axis, angle)
            sbb = swung.bounding_box()
            for o in others:
                if not _boxes_near(sbb, boxes[id(o)], 0.0) or as_modeled(m, o):
                    continue
                vol, _ = _common(swung, shapes[id(o)])
                if vol > 0.01:
                    return m, o, vol
        return None

    free_to = None
    for i, angle in enumerate(angles):
        hit = collision(angle)
        if hit is None:
            free_to = angle
            continue
        mover, other, vol = hit
        # What hit may be something fixed to the hinged part, not the part itself.
        who = j.a.name if mover is j.a else f"{mover.name} (moving with {j.a.name})"
        hint = ""
        if i <= 1 and len(angles) > 1:
            # Blocked right away: suggest flipping only if the other direction is actually free.
            if collision(-(angles[1] - lo) + lo) is None:
                hint = (
                    " It collides right away but the other direction is free: angles follow the right-hand rule about "
                    f"the axis direction, so try range=({_deg(lo)}, {_deg(lo - (hi - lo))}) or reverse the axis direction."
                )
            else:
                hint = " It is blocked right at the start in both directions: check the clearance around the hinge axis."
        if free_to is None or free_to == lo:
            free = "no free motion"
        else:
            free = f"free from {_deg(lo)}° to {_deg(free_to)}°"
        return {
            "ok": False,
            "_problem": True,
            "freeTo": free_to,
            "state": f"{who} collides with {other.name} at {_deg(angle)}° ({vol:.1f} mm³ overlap); {free} of the declared {span}. "
            f"At the start {j.a.name} moves toward {direction}.{hint}",
        }
    return {"ok": True, "freeTo": hi, "state": f"swings freely from {span} ✓; at the start {j.a.name} moves toward {direction}"}


def _fixed_group(start: BuiltInstance, stop: BuiltInstance, design: Design) -> list[BuiltInstance]:
    """start plus everything fixed to it (press, snug, glue, screw), not crossing over to stop."""
    group = [start]
    seen = {id(start), id(stop)}
    i = 0
    while i < len(group):
        cur = group[i]
        for jt in design.joints:
            if jt.kind not in FIXED:
                continue
            other = jt.b if jt.a is cur else jt.a if jt.b is cur else None
            if other is not None and id(other) not in seen:
                seen.add(id(other))
                group.append(other)
        i += 1
    return group


def _start_direction(j: BuiltJoint, shape: Any, step: float) -> str:
    """Which way the moving part's far side heads at the first step, e.g. '+Z (up) and -Y'."""
    from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt, gp_Trsf

    bb = shape.bounding_box()
    o, d = j.axis.position, j.axis.direction
    corners = [(x, y, z) for x in (bb.min.X, bb.max.X) for y in (bb.min.Y, bb.max.Y) for z in (bb.min.Z, bb.max.Z)]
    c = bb.center()

    def off_axis(p: tuple[float, float, float]) -> float:
        v = (p[0] - o.X, p[1] - o.Y, p[2] - o.Z)
        along = v[0] * d.X + v[1] * d.Y + v[2] * d.Z
        return math.sqrt(max(0.0, v[0] ** 2 + v[1] ** 2 + v[2] ** 2 - along**2))

    p = (c.X, c.Y, c.Z)
    if off_axis(p) < 1.0:
        p = max(corners, key=off_axis)
    t = gp_Trsf()
    t.SetRotation(gp_Ax1(gp_Pnt(o.X, o.Y, o.Z), gp_Dir(d.X, d.Y, d.Z)), math.radians(step))
    q = gp_Pnt(*p).Transformed(t)
    mv = (q.X() - p[0], q.Y() - p[1], q.Z() - p[2])
    length = math.sqrt(sum(v * v for v in mv)) or 1.0
    parts = []
    for axis, v in zip("XYZ", mv):
        if abs(v / length) >= 0.4:
            label = f"{'+' if v > 0 else '-'}{axis}"
            if axis == "Z":
                label += " (up)" if v > 0 else " (down)"
            parts.append(label)
    return " and ".join(parts) or "nowhere (on the axis)"


# ---------------------------------------------------------------------------
# Fits and contact
# ---------------------------------------------------------------------------


@dataclass
class _Plane:
    face: Any
    normal: tuple[float, float, float]
    center: tuple[float, float, float]
    box: Any


class _Surfaces:
    """The flat and round faces of a placed shape, read once however many joints it has."""

    def __init__(self, shape: Any):
        self.shape = shape

    @cached_property
    def cylinders(self) -> list[Cylinder]:
        return [c for c in (cylinder_of(f) for f in self.shape.faces()) if c is not None]

    @cached_property
    def planes(self) -> list[_Plane]:
        from build123d import GeomType

        out = []
        for f in self.shape.faces():
            if f.geom_type != GeomType.PLANE:
                continue
            n, c = f.normal_at(), f.center()
            out.append(_Plane(f, (n.X, n.Y, n.Z), (c.X, c.Y, c.Z), f.bounding_box()))
        return out


def _coaxial_pairs(a: _Surfaces, b: _Surfaces):
    """Pairs of a pin (convex) and a hole (concave) on the same axis that overlap along it: (gap, radius, overlap length, span)."""
    from OCP.gp import gp_Vec

    for ca in a.cylinders:
        for cy in b.cylinders:
            if ca.concave == cy.concave:
                continue
            dot = ca.direction.Dot(cy.direction)
            if abs(abs(dot) - 1) > 1e-4:
                continue
            ab = gp_Vec(ca.origin, cy.origin)
            if ab.Crossed(gp_Vec(ca.direction)).Magnitude() > 0.02:
                continue
            # Axial extents, both measured along a's axis.
            off = ab.Dot(gp_Vec(ca.direction))
            b_ends = sorted((off + cy.v_min * dot, off + cy.v_max * dot))
            length = min(ca.v_max, b_ends[1]) - max(ca.v_min, b_ends[0])
            if length <= 0.1:
                continue
            pin, hole = (cy, ca) if ca.concave else (ca, cy)
            yield round(hole.radius - pin.radius, DIGITS), pin.radius, length, min(ca.span, cy.span)


def _radial_fit(a: _Surfaces, b: _Surfaces) -> tuple[float, float] | None:
    """Smallest clearance between a pin and a hole on the same axis: (gap, pin diameter), or None."""
    best = None
    for g, r, _, _ in _coaxial_pairs(a, b):
        if -1e-6 <= g < MAX_FIT_GAP and (best is None or g < best[0]):
            best = (max(g, 0.0), 2 * r)
    return best


def _facing_planes(a: _Surfaces, b: _Surfaces) -> list[tuple[float, float]]:
    """(gap, overlap area) for planar faces of a and b that face each other within MAX_FIT_GAP."""
    out: list[tuple[float, float]] = []
    for pa in a.planes:
        nx, ny, nz = pa.normal
        for pb in b.planes:
            if nx * pb.normal[0] + ny * pb.normal[1] + nz * pb.normal[2] > -0.9999:
                continue
            g = round((pb.center[0] - pa.center[0]) * nx + (pb.center[1] - pa.center[1]) * ny + (pb.center[2] - pa.center[2]) * nz, DIGITS)
            if g < -CONTACT or g > MAX_FIT_GAP or not _boxes_near(pa.box, pb.box, MAX_FIT_GAP):
                continue
            area = round(_common_area(pa.face, pb.face.translate((-g * nx, -g * ny, -g * nz))), DIGITS)
            if area > 0.5:
                out.append((max(g, 0.0), area))
    return out


def _common_area(fa: Any, fb: Any) -> float:
    """Area two coplanar faces share. Not fa & fb: build123d also measures distances between all their edges and vertices."""
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Common
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    common = BRepAlgoAPI_Common(fa.wrapped, fb.wrapped)
    if not common.IsDone():
        raise ValueError("face intersection failed")
    props = GProp_GProps()
    BRepGProp.SurfaceProperties_s(common.Shape(), props)
    return float(props.Mass())


def _flat_fit(a: _Surfaces, b: _Surfaces) -> tuple[list[float], float]:
    """Side gaps between facing flat faces, and the resting contact area, for slots and sleeves."""
    pairs = _facing_planes(a, b)
    return [g for g, _ in pairs if g >= CONTACT], sum(area for g, area in pairs if g < CONTACT)


def _contact_area(a: _Surfaces, b: _Surfaces) -> float:
    flat = sum(area for g, area in _facing_planes(a, b) if g < CONTACT)
    round_ = sum(r * span * length for g, r, length, span in _coaxial_pairs(a, b) if abs(g) < CONTACT)
    return flat + round_


# ---------------------------------------------------------------------------


def _closest(a: Any, b: Any) -> tuple[float, Any, Any]:
    d, pa, pb = a.distance_to_with_closest_points(b)
    return round(d, DIGITS), pa, pb


def _common(a: Any, b: Any) -> tuple[float, str]:
    c = a & b
    if c is None:
        return 0.0, ""
    vol = round(float(c.volume), DIGITS)
    if vol <= MIN_OVERLAP:
        return vol, ""
    bb = c.bounding_box()
    return vol, f"x {_n(bb.min.X)}..{_n(bb.max.X)}, y {_n(bb.min.Y)}..{_n(bb.max.Y)}, z {_n(bb.min.Z)}..{_n(bb.max.Z)}"


def _boxes_near(a: Any, b: Any, tol: float) -> bool:
    return not (
        a.max.X < b.min.X - tol
        or b.max.X < a.min.X - tol
        or a.max.Y < b.min.Y - tol
        or b.max.Y < a.min.Y - tol
        or a.max.Z < b.min.Z - tol
        or b.max.Z < a.min.Z - tol
    )


def _vec(v: Any) -> list[float]:
    return [_r(v.X), _r(v.Y), _r(v.Z)]


def _rot(loc: Any) -> list[float]:
    o = loc.orientation
    return [_r(o.X, 1), _r(o.Y, 1), _r(o.Z, 1)]


def _r(x: float, digits: int = 3) -> float:
    v = round(float(x), digits)
    return 0.0 if v == 0 else v


def _n(x: float) -> str:
    return f"{_r(x, 1):g}"


def _deg(x: float | None) -> str:
    return "?" if x is None else f"{_r(x, 1):g}"
