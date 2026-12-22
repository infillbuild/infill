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
FIT_ROOM = 0.1  # mm: a gap wider than the fit by at least this is room left on purpose (the end of a slot); in between, it's a mistake
MAX_SQUEEZE = 0.2  # mm per side: a press joint may overlap this deep (crush ribs, a pin over the size of its hole)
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
    pressed = {frozenset((id(j.a), id(j.b))) for j in design.joints if j.kind == "press"}
    uncertain: set[frozenset[int]] = set()
    overlap: dict[frozenset[int], float] = {}
    squeeze: dict[frozenset[int], float] = {}
    surfaces = {k: _Surfaces(shape) for k, shape in shapes.items()}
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
            pair = frozenset((id(a), id(b)))
            if pair in pressed:
                depth = reuse.get(("squeeze", pose(a, b)), lambda: _squeeze(shapes[id(a)], shapes[id(b)], surfaces[id(a)], surfaces[id(b)]))
                if depth is not None and depth <= MAX_SQUEEZE + FIT_TOLERANCE:
                    squeeze[pair] = depth
                    continue
            overlap[pair] = vol
            if a.part.reference == b.part.reference:
                why = "Printed parts can't occupy the same space." if not a.part.reference else "Reference parts can't occupy the same space."
            else:
                ref, printed = (a, b) if a.part.reference else (b, a)
                why = f"{ref.name} is a reference part: {printed.name} has to make room for it."
            report.problems.append(f"{a.name} and {b.name} overlap by {vol:.3f} mm³ in the assembly ({where}). {why}")

    # Joints.
    for j in design.joints:
        try:
            if frozenset((id(j.a), id(j.b))) in uncertain:
                raise ValueError("overlap check failed")
            def check() -> dict[str, Any]:
                return _joint(j, design, shapes, boxes, surfaces, overlap, squeeze, profile)

            if j.kind == "hinge" or frozenset((id(j.a), id(j.b))) in overlap:
                info = check()  # a hinge's sweep goes past every other part
            else:
                # A failed fit names the direction in the assembly, so it's measured again when the pair has moved.
                kept = _placed(reuse, ("joint", j.kind, profile.clearances.get(j.kind)), j.a, j.b, check, lambda r: r["ok"])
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


def _placed(reuse: Reuse, what: Any, a: BuiltInstance, b: BuiltInstance, measure: Callable[[], Any], fine: Callable[[Any], bool]) -> Any:
    """A measurement of two instances that also says where in the assembly. A fine one is so wherever the pair is;
    any other gets reported with its place, so it's only kept for a pair that is still there."""
    at = tuple(matrix(a.location))
    result, place = reuse.get((what, pose(a, b)), lambda: (measure(), at))
    return result if place == at or fine(result) else measure()


def _joint(j: BuiltJoint, design: Design, shapes: dict[int, Any], boxes: dict[int, Any], surfaces: dict[int, _Surfaces], overlap: dict[frozenset[int], float], squeeze: dict[frozenset[int], float], profile: Any) -> dict[str, Any]:
    sa, sb = shapes[id(j.a)], shapes[id(j.b)]
    fa, fb = surfaces[id(j.a)], surfaces[id(j.b)]
    gap = round(round(float(sa.distance_to(sb)), DIGITS), 3)
    info: dict[str, Any] = {"a": j.a.name, "b": j.b.name, "kind": j.kind, "gap": gap, "ok": True}
    vol = overlap.get(frozenset((id(j.a), id(j.b))), 0.0)
    if vol > MIN_OVERLAP:
        info.update(ok=False, overlap=round(vol, 3), state=f"the parts overlap by {vol:.3f} mm³")
        return info

    if j.kind == "press" and (depth := squeeze.get(frozenset((id(j.a), id(j.b))))) is not None:
        info.update(squeeze=round(depth, 3), state=f"pressed together, squeezed up to {depth:.2f} mm per side ✓ (at most {MAX_SQUEEZE:.2f})")
        return info

    if j.kind in FITS:
        expected = float(profile.clearances.get(j.kind, 0.0))
        advice = (
            f'Size it with infill.clearance("{j.kind}"), or leave at least {expected + FIT_ROOM:.2f} mm where the parts aren\'t meant to fit.'
        )
        radial = _radial_gaps(fa, fb)
        if radial:
            tightest, d = min(radial)
            off = [(g, d) for g, d in radial if _verdict(g, expected) == "off"]
            if not off and _verdict(tightest, expected) != "fit":
                off = [(tightest, d)]
            info["radialGap"] = round(tightest, 3)
            info["ok"] = not off
            info["state"] = (
                f"radial gap {off[0][0]:.2f} mm at ⌀{off[0][1]:.1f}, but {j.kind} expects {expected:.2f}. {advice}"
                if off
                else f"radial gap {tightest:.2f} mm at ⌀{d:.1f} ({j.kind} expects {expected:.2f} ✓)"
            )
            return info
        flat = _flat_fit(fa, fb, expected)
        if flat is not None:
            rest = f", resting contact {flat.contact:.0f} mm²" if flat.contact >= 1 else ""
            info["flatGap"] = round(flat.gap, 3)
            info["ok"] = flat.ok
            if flat.ok:
                room = f", {flat.room:.2f} mm room elsewhere" if flat.room is not None else ""
                info["state"] = f"flat gap {flat.gap:.2f} mm ({j.kind} expects {expected:.2f} ✓){room}{rest}"
            else:
                info["state"] = f"flat gap {flat.gap:.2f} mm per side {_along(flat.normal)}, but {j.kind} expects {expected:.2f}{rest}. {advice}"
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


def _verdict(gap: float, expected: float) -> str:
    """"fit", "room" (clearly wider, so on purpose) or "off" (too tight, or wider by too little to be on purpose)."""
    over = round(gap - expected, DIGITS)
    return "fit" if abs(over) <= FIT_TOLERANCE else "room" if over >= FIT_ROOM else "off"


def _radial_gaps(a: _Surfaces, b: _Surfaces) -> list[tuple[float, float]]:
    """(gap, pin diameter) of every pin in a hole on the same axis."""
    return [(max(g, 0.0), 2 * r) for g, r, _, _ in _coaxial_pairs(a, b) if -1e-6 <= g < MAX_FIT_GAP]


def _facing_planes(a: _Surfaces, b: _Surfaces) -> list[tuple[float, float, tuple[float, float, float]]]:
    """(gap, overlap area, a's normal) for planar faces of a and b that face each other within MAX_FIT_GAP."""
    out: list[tuple[float, float, tuple[float, float, float]]] = []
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
                out.append((max(g, 0.0), area, pa.normal))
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


@dataclass
class _FlatFit:
    ok: bool
    gap: float  # per side: the fit, or the gap that is off
    normal: tuple[float, float, float]
    contact: float  # mm² of resting contact
    room: float | None = None  # the smallest gap left wide on purpose


def _flat_fit(a: _Surfaces, b: _Surfaces, expected: float) -> _FlatFit | None:
    """Judge a slot or sleeve by all its gaps between facing flat faces, or None when there are none to judge.

    Where b has walls on both sides of a, the two gaps are one fit: half their sum, wherever a sits between them.
    Each of those directions has to fit or have clear room, so a tab that fits in height can't hide a slot that is too
    wide. A gap on one side only (the floor of a groove) can be the fit, but isn't held to it unless it's too tight.
    """
    axes: list[tuple[tuple[float, float, float], list[float], list[float]]] = []  # normal, gaps along it, gaps against it
    contact = 0.0
    for g, area, n in _facing_planes(a, b):
        if g < CONTACT:
            g, contact = 0.0, contact + area
        for axis, along, against in axes:
            dot = sum(p * q for p, q in zip(axis, n))
            if abs(dot) > 0.9999:
                (along if dot > 0 else against).append(g)
                break
        else:
            axes.append((n, [g], []))

    judged: list[tuple[str, float, tuple[float, float, float]]] = []
    for n, along, against in axes:
        if along and against and (min(along) > 0) == (min(against) > 0):
            shift = (min(along) - min(against)) / 2
            gaps = [g - shift for g in along] + [g + shift for g in against]
            judged += [(_verdict(g, expected), round(g, DIGITS), n) for g in gaps]
        else:
            for g in along + against:
                if g > 0:
                    verdict = _verdict(g, expected)
                    judged.append(("room" if verdict == "off" and g > expected else verdict, g, n))
    if not judged:
        return None
    by = {v: sorted((g, n) for w, g, n in judged if w == v) for v in ("off", "fit", "room")}
    bad = by["off"] or ([] if by["fit"] else by["room"])
    if bad:
        return _FlatFit(False, *bad[0], contact)
    return _FlatFit(True, *by["fit"][0], contact, by["room"][0][0] if by["room"] else None)


def _along(n: tuple[float, float, float]) -> str:
    """The direction of a gap in the assembly, in words."""
    for name, c in zip("XYZ", n):
        if abs(c) > 0.9999:
            return f"along {name}"
    return f"along ({', '.join(_n(c) for c in n)})"


def _squeeze(a: Any, b: Any, fa: _Surfaces, fb: _Surfaces) -> float | None:
    """How deep a press fit's parts sit in each other, per side, or None when they overlap in another way.

    Every piece of the overlap has to be thin: the tip of a crush rib, or the skin of a tab wider than its slot.
    A round pin over the size of its hole overlaps in a ring, which is as wide as the pin, so that is read off the radii.
    """
    from build123d import OrientedBoundBox

    common = a & b
    if common is None:
        return None
    deepest, rings = 0.0, 0.0
    for solid in common.solids():
        thin = min(OrientedBoundBox(solid).size)
        if thin <= MAX_SQUEEZE + FIT_TOLERANCE:
            deepest = max(deepest, thin)
        else:
            rings += solid.volume
    if rings:
        round_ = [(-g, r, length, span) for g, r, length, span in _coaxial_pairs(fa, fb) if g < 0]
        expected = sum(span / 2 * (r**2 - (r - g) ** 2) * length for g, r, length, span in round_)
        if not round_ or abs(rings - expected) > 0.1 * expected:
            return None
        deepest = max(deepest, *(g for g, _, _, _ in round_))
    return round(deepest, DIGITS)


def _contact_area(a: _Surfaces, b: _Surfaces) -> float:
    flat = sum(area for g, area, _ in _facing_planes(a, b) if g < CONTACT)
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
