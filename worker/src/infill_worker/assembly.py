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
LENGTHWISE = 3  # a press fit may have room at the ends of a part this many times longer than it is where it grips
CONTACT = 0.01  # mm: closer than this counts as touching
NEAR = 0.05  # mm: touching without a joint is reported below this (well under the 0.3 mm loose clearance)
MAX_FIT_GAP = 1.0  # mm: gaps up to this between facing surfaces are candidates for a fit
MIN_OVERLAP = 0.001  # mm³
DIGITS = 6  # measurements are rounded first: their last digits depend on where in the assembly the parts are
HINGE_STEP = 5  # degrees
NO_FIT = " (inconclusive: no round or flat fit found to judge)"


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
    presses: dict[frozenset[int], dict[str, Any]] = {}
    surfaces = {k: _Surfaces(shape) for k, shape in shapes.items()}

    def press_of(a: BuiltInstance, b: BuiltInstance) -> dict[str, Any]:
        expected = float(profile.clearances.get("press", 0.0))
        return _placed(
            reuse, ("press", expected), a, b, lambda: _press(shapes[id(a)], shapes[id(b)], surfaces[id(a)], surfaces[id(b)], expected), lambda r: r["ok"]
        )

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
            why = None
            if pair in pressed:
                try:
                    press = press_of(a, b)
                except Exception:
                    uncertain.add(pair)
                    report.warnings.append(f"{a.name} and {b.name}: press fit check inconclusive (their overlap couldn't be measured)")
                    continue
                presses[pair] = press
                why = press.get("overlaps")
                if not why:
                    continue
            overlap[pair] = vol
            if why:
                pass
            elif a.part.reference == b.part.reference:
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
                return _joint(j, design, shapes, boxes, surfaces, overlap, presses, profile)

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


def _joint(j: BuiltJoint, design: Design, shapes: dict[int, Any], boxes: dict[int, Any], surfaces: dict[int, _Surfaces], overlap: dict[frozenset[int], float], presses: dict[frozenset[int], dict[str, Any]], profile: Any) -> dict[str, Any]:
    sa, sb = shapes[id(j.a)], shapes[id(j.b)]
    fa, fb = surfaces[id(j.a)], surfaces[id(j.b)]
    gap = round(round(float(sa.distance_to(sb)), DIGITS), 3)
    info: dict[str, Any] = {"a": j.a.name, "b": j.b.name, "kind": j.kind, "gap": gap, "ok": True}
    pair = frozenset((id(j.a), id(j.b)))
    press = presses.get(pair)
    vol = overlap.get(pair, 0.0)
    if vol > MIN_OVERLAP:
        why = f". {press['overlaps']}" if j.kind == "press" and press else ""
        info.update(ok=False, overlap=round(vol, 3), state=f"the parts overlap by {vol:.3f} mm³{why}")
        return info

    if j.kind == "press":
        press = press or _press(sa, sb, fa, fb, float(profile.clearances.get("press", 0.0)), apart=True)
        if press.get("verdict") == "inconclusive":
            press = {**press, "state": ("touching" if gap < CONTACT else f"gap {gap} mm") + press["state"]}
        info.update(press)
        return info

    if j.kind in FITS:
        expected = float(profile.clearances.get(j.kind, 0.0))

        def advice(fits_elsewhere: bool) -> str:
            room = f" or leave at least {expected + FIT_ROOM:.2f} mm where the parts aren't meant to fit" if fits_elsewhere else ""
            return f'Size it with infill.clearance("{j.kind}"){"," if room else ""}{room}.'

        radial = _radial_gaps(fa, fb)
        if radial:
            tightest, d = min(radial)
            off = [(g, d) for g, d in radial if _verdict(g, expected) == "off"]
            if not off and _verdict(tightest, expected) != "fit":
                off = [(tightest, d)]
            info["radialGap"] = round(tightest, 3)
            info["ok"] = not off
            info["state"] = (
                f"radial gap {off[0][0]:.2f} mm at ⌀{off[0][1]:.1f}, but {j.kind} expects {expected:.2f}. {advice(any(_verdict(g, expected) == 'fit' for g, _ in radial))}"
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
                info["state"] = f"flat gap {flat.gap:.2f} mm per side {_along(flat.normal)}, but {j.kind} expects {expected:.2f}{rest}. {advice(flat.fits)}"
            return info
        info.update(ok=False, verdict="inconclusive")
        info["state"] = ("touching" if gap < CONTACT else f"gap {gap} mm") + NO_FIT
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
    """Pairs of a pin (convex) and a hole (concave) on the same axis that overlap along it: (gap, pin, overlap length, span)."""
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
            yield round(hole.radius - pin.radius, DIGITS), pin, length, min(ca.span, cy.span)


def _verdict(gap: float, expected: float) -> str:
    """"fit", "room" (clearly wider, so on purpose) or "off" (too tight, or wider by too little to be on purpose)."""
    over = round(gap - expected, DIGITS)
    return "fit" if abs(over) <= FIT_TOLERANCE else "room" if over >= FIT_ROOM else "off"


def _radial_gaps(a: _Surfaces, b: _Surfaces) -> list[tuple[float, float]]:
    """(gap, pin diameter) of every pin in a hole on the same axis."""
    return [(max(g, 0.0), 2 * pin.radius) for g, pin, _, _ in _coaxial_pairs(a, b) if -1e-6 <= g < MAX_FIT_GAP]


def _facing_planes(a: _Surfaces, b: _Surfaces, deepest: float = 0.0) -> list[tuple[float, float, _Plane]]:
    """(gap, overlap area, a's face) for planar faces of a and b that face each other within MAX_FIT_GAP. With deepest,
    also those that far into each other, whose gap is below 0."""
    out: list[tuple[float, float, _Plane]] = []
    for pa in a.planes:
        nx, ny, nz = pa.normal
        for pb in b.planes:
            if nx * pb.normal[0] + ny * pb.normal[1] + nz * pb.normal[2] > -0.9999:
                continue
            g = round((pb.center[0] - pa.center[0]) * nx + (pb.center[1] - pa.center[1]) * ny + (pb.center[2] - pa.center[2]) * nz, DIGITS)
            if g < -max(CONTACT, deepest) or g > MAX_FIT_GAP or not _boxes_near(pa.box, pb.box, MAX_FIT_GAP):
                continue
            area = round(_common_area(pa.face, pb.face.translate((-g * nx, -g * ny, -g * nz))), DIGITS)
            if area > 0.5:
                out.append((g if deepest else max(g, 0.0), area, pa))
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
    fits: bool = True  # whether it fits in some direction


def _flat_fit(a: _Surfaces, b: _Surfaces, expected: float) -> _FlatFit | None:
    """Judge a slot or sleeve by all its gaps between facing flat faces, or None when there are none to judge.

    Where b has walls on both sides of a, the two gaps are one fit: half their sum, wherever a sits between them.
    Each of those directions has to fit or have clear room, so a tab that fits in height can't hide a slot that is too
    wide. A gap on one side only (the floor of a groove) can be the fit, but isn't held to it unless it's too tight.
    """
    axes: list[tuple[tuple[float, float, float], list[float], list[float]]] = []  # normal, gaps along it, gaps against it
    contact = 0.0
    for g, area, face in _facing_planes(a, b):
        n = face.normal
        if g < CONTACT:
            g, contact = 0.0, contact + area
        for axis, along, against in axes:
            dot = _dot(axis, n)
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
        return _FlatFit(False, *bad[0], contact, fits=bool(by["fit"]))
    return _FlatFit(True, *by["fit"][0], contact, by["room"][0][0] if by["room"] else None)


def _along(n: tuple[float, float, float]) -> str:
    """The direction of a gap in the assembly, in words."""
    for name, c in zip("XYZ", n):
        if abs(c) > 0.995:
            return f"along {name}"
    return f"along ({', '.join(_n(c) for c in n)})"


def _press(a: Any, b: Any, fa: _Surfaces, fb: _Surfaces, expected: float, apart: bool = False) -> dict[str, Any]:
    """Judge a press joint: ok and state, and "overlaps" with the reason when the parts overlap as a press fit may not.

    A press fit holds by pushing against both sides, so it has to be tight, line to line or squeezed a little, in every
    direction where one part has the other on both sides. Only the ends of a long part (a strip in a groove) may have
    room: the friction along its sides holds it. An overlap that nothing pushes back against is a part in the wrong place.
    """
    depth, squeezes = (0.0, []) if apart else _penetration(a, b)
    pushes = [d for d, _ in squeezes]
    if depth > MAX_SQUEEZE + FIT_TOLERANCE:
        why = f"A press fit may overlap by up to {MAX_SQUEEZE:.2f} mm per side. Here it goes deeper than that."
        return {"ok": False, "state": why, "overlaps": why}

    # Flat faces, per direction: where a has b on both sides, the play per side and how far apart the two sides are.
    flat: list[_Between] = []
    touching: list[_Vector] = []
    contact = 0.0
    for g, area, face in _facing_planes(fa, fb, deepest=MAX_SQUEEZE + FIT_TOLERANCE):
        if g < CONTACT:
            touching.append(face.normal)
            contact += area
        for axis in flat:
            dot = _dot(axis.normal, face.normal)
            if abs(dot) > 0.9999:
                (axis.along if dot > 0 else axis.against).append((g, _dot(axis.normal, face.center)))
                break
        else:
            flat.append(_Between(face.normal, [(g, _dot(face.normal, face.center))], []))
    flat = [axis for axis in flat if axis.along and axis.against]

    # Pins, per axis: how much of the way round the hole goes, and the tightest gap. A shoulder may have more.
    pins: list[_Pin] = []
    for g, pin, _, span in _coaxial_pairs(fa, fb):
        if not -(MAX_SQUEEZE + FIT_TOLERANCE) <= g < MAX_FIT_GAP:
            continue
        for known in pins:
            if known.on_axis_of(pin):
                known.span += span
                known.gap, known.radius = min((known.gap, known.radius), (g, pin.radius))
                break
        else:
            pins.append(_Pin(pin, g, pin.radius, span))

    def pushed_back(d: _Vector) -> bool:
        return (
            any(_dot(d, other) < -0.1 for other in (*pushes, *touching))
            or any(abs(_dot(d, axis.normal)) > 0.9 and axis.play <= 0.001 for axis in flat)
            or any(abs(pin.along(d)) < 0.5 and pin.gap < CONTACT for pin in pins)
        )

    if stray := next((d for d in pushes if not pushed_back(d)), None):
        why = (
            f"A press fit may overlap a little where both sides push, but the overlap {_along(stray)} has nothing tight opposite it. "
            "Move the part so they only touch there, or size the other side to press back."
        )
        return {"ok": False, "state": why, "overlaps": why}

    rest = f", resting contact {contact:.0f} mm²" if contact >= 1 else ""
    advice = 'Size it with infill.clearance("press"), or add crush ribs.'
    squeezed = {"squeeze": round(depth, 3)} if depth else {}
    pressed = f"pressed together, squeezed up to {depth:.2f} mm per side ✓ (at most {MAX_SQUEEZE:.2f})"

    # Round. An arc of half a turn or less (the rounded corner of a square peg) isn't a fit of its own.
    around = [pin for pin in pins if pin.span > 1.1 * math.pi]
    if not flat and not pushes:
        around = around or pins
    if around:

        def gripped(pin: _Pin) -> bool:
            # Ribs on a pin squeeze where the pin itself has room.
            return pin.gap <= expected + FIT_TOLERANCE or any(abs(pin.along(d)) < 0.5 and pin.reaches(at) for d, at in squeezes)

        worst = max(around, key=lambda pin: (not gripped(pin), pin.gap))
        info = {**squeezed, "radialGap": round(max(worst.gap, 0.0), 3)}
        size = f"radial gap {max(worst.gap, 0.0):.2f} mm at ⌀{2 * worst.radius:.1f}"
        if not gripped(worst):
            return {**info, "ok": False, "state": f"{size}, but press expects at most {expected:.2f}. {advice}"}
        return {**info, "ok": True, "state": pressed if depth else f"{size} (press expects at most {expected:.2f} ✓)"}

    # Flat.
    def tight(axis: _Between) -> bool:
        # Ribs can be too small, or too round, to show up as facing faces.
        both = all(any(_dot(d, axis.normal) * side > 0.9 for d in pushes) for side in (1, -1))
        return both or axis.play <= expected + FIT_TOLERANCE

    grips = [axis for axis in flat if tight(axis)]
    loose = sorted((axis for axis in flat if not tight(axis)), key=lambda axis: axis.play)
    grip = min((axis.width for axis in grips), default=math.inf)
    off = [axis for axis in loose if axis.play < expected + FIT_ROOM or axis.width < LENGTHWISE * grip]
    if off:
        play = off[0].play
        state = f"flat gap {play:.2f} mm per side {_along(off[0].normal)}, but press expects at most {expected:.2f}{rest}. {advice}"
        if grips:
            state += f" Only the ends of a part at least {LENGTHWISE} times longer than it is where it grips may have room."
        return {**squeezed, "ok": False, "flatGap": round(play, 3), "state": state}
    if not grips and not pushes:
        return {"ok": False, "verdict": "inconclusive", "state": NO_FIT}
    room = f", {loose[0].play:.2f} mm room {_along(loose[0].normal)}" if loose else ""
    if depth:
        return {**squeezed, "ok": True, "state": f"{pressed}{room}"}
    play = max(max(axis.play for axis in grips), 0.0)
    return {"ok": True, "flatGap": round(play, 3), "state": f"flat gap {play:.2f} mm (press expects at most {expected:.2f} ✓){room}{rest}"}


_Vector = tuple[float, float, float]


@dataclass
class _Between:
    """A direction in which one part has the other on both sides: (gap, position along it) of the faces on each."""

    normal: _Vector
    along: list[tuple[float, float]]
    against: list[tuple[float, float]]

    @property
    def play(self) -> float:
        """Per side, wherever between the two the part sits; below 0 when it's squeezed."""
        return round((min(self.along)[0] + min(self.against)[0]) / 2, DIGITS)

    @property
    def width(self) -> float:
        return abs(min(self.along)[1] - min(self.against)[1])


@dataclass
class _Pin:
    cylinder: Cylinder
    gap: float
    radius: float
    span: float

    def along(self, d: _Vector) -> float:
        c = self.cylinder.direction
        return _dot(d, (c.X(), c.Y(), c.Z()))

    def reaches(self, p: _Vector) -> bool:
        """Whether a point is at the wall of this pin's hole."""
        from OCP.gp import gp_Pnt, gp_Vec

        off = gp_Vec(self.cylinder.origin, gp_Pnt(*p)).Crossed(gp_Vec(self.cylinder.direction)).Magnitude()
        return abs(off - self.radius - self.gap) <= MAX_SQUEEZE + FIT_TOLERANCE

    def on_axis_of(self, other: Cylinder) -> bool:
        from OCP.gp import gp_Vec

        mine = gp_Vec(self.cylinder.direction)
        return abs(self.cylinder.direction.Dot(other.direction)) > 0.9999 and gp_Vec(self.cylinder.origin, other.origin).Crossed(mine).Magnitude() < 0.02


def _penetration(a: Any, b: Any) -> tuple[float, list[tuple[_Vector, _Vector]]]:
    """How deep two overlapping shapes sit in each other, and where a pushes into b: (direction, point).

    The overlap is bounded by a's surface where it is inside b, and by b's where it is inside a. From points on one, the
    way to the nearest point of the other is how far that spot would have to give, whatever the shape: a rib's tip, the
    skin all round a square peg, a tapered pin. Only a way that goes roughly where the surface faces is a push: near the
    rim of a hole, the nearest point is on the rim, sideways.
    """
    from build123d import GeomType
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCP.BRepExtrema import BRepExtrema_DistShapeShape
    from OCP.gp import gp_Pnt

    reach = MAX_SQUEEZE + 2 * FIT_TOLERANCE

    def boxed(faces: list[Any]) -> list[tuple[Any, _Vector, _Vector]]:
        out = []
        for f in faces:
            bb = f.bounding_box(optimal=False)  # only to skip faces out of reach
            out.append((f, (bb.min.X, bb.min.Y, bb.min.Z), (bb.max.X, bb.max.Y, bb.max.Z)))
        return out

    def nearest(p: _Vector, faces: list[tuple[Any, _Vector, _Vector]], within: float = reach) -> tuple[float, _Vector]:
        """The distance to the closest of the faces and the point on it, or infinity when none is within reach."""
        best, at = math.inf, p
        vertex = BRepBuilderAPI_MakeVertex(gp_Pnt(*p)).Vertex()
        for f, lo, hi in faces:
            if any(p[k] < lo[k] - within or p[k] > hi[k] + within for k in range(3)):
                continue
            found = BRepExtrema_DistShapeShape(vertex, f.wrapped)
            if not found.IsDone() or not found.NbSolution():
                raise ValueError("distance failed")
            if found.Value() < best:
                q = found.PointOnShape2(1)
                best, at = found.Value(), (q.X(), q.Y(), q.Z())
        return best, at

    skin_a, skin_b = boxed(a.faces()), boxed(b.faces())
    from_a: list[tuple[Any, list[_Vector]]] = []
    from_b: list[tuple[Any, list[_Vector]]] = []
    for itself in ([f] for f in boxed((a & b).faces())):
        face = itself[0][0]
        # The triangles of a curved face cut across its curve, so their points are moved onto it.
        points = _points_in(face)
        if face.geom_type != GeomType.PLANE:
            points = [nearest(p, itself)[1] for p in points]
        on_a, on_b = nearest(points[0], skin_a, 1e-3)[0] < 1e-4, nearest(points[0], skin_b, 1e-3)[0] < 1e-4
        if on_a and not on_b:
            from_a.append((face, points))  # its normal points into b
        elif on_b and not on_a:
            from_b.append((face, points))
    if not from_a or not from_b:
        return math.inf, []

    deepest = 0.0
    pushes: dict[Any, tuple[_Vector, _Vector]] = {}
    for own, other, sign in ((from_a, from_b, 1), (from_b, from_a, -1)):
        target = boxed([face for face, _ in other])
        for face, p in ((face, p) for face, points in own for p in points):
            d, q = nearest(p, target)
            deepest = max(deepest, d)
            if deepest > MAX_SQUEEZE + FIT_TOLERANCE:
                return math.inf, []
            if d <= 0.001:
                continue
            way = tuple((x - y) / d for x, y in zip(p, q))
            n = face.normal_at(p)
            if _dot(way, (n.X, n.Y, n.Z)) > 0.2:  # type: ignore[arg-type]
                push = tuple(sign * v for v in way)
                pushes.setdefault((tuple(round(v, 1) for v in push), tuple(round(v) for v in p)), (push, p))  # type: ignore[arg-type]
    if deepest > 0.001 and not pushes:
        return math.inf, []
    return round(deepest, DIGITS), list(pushes.values())


def _points_in(face: Any) -> list[_Vector]:
    """Points spread over a face, just inside its edges."""
    vertices, triangles = face.tessellate(0.05, 0.5)
    out: list[_Vector] = []
    for t in triangles:
        corners = [(vertices[i].X, vertices[i].Y, vertices[i].Z) for i in t]
        middle = tuple(sum(c[k] for c in corners) / 3 for k in range(3))
        out.append(middle)  # type: ignore[arg-type]
        out += [tuple(m + 0.9 * (c - m) for c, m in zip(corner, middle)) for corner in corners]  # type: ignore[misc]
    return out


def _dot(p: _Vector, q: _Vector) -> float:
    return p[0] * q[0] + p[1] * q[1] + p[2] * q[2]


def _contact_area(a: _Surfaces, b: _Surfaces) -> float:
    flat = sum(area for g, area, _ in _facing_planes(a, b) if g < CONTACT)
    round_ = sum(pin.radius * span * length for g, pin, length, span in _coaxial_pairs(a, b) if abs(g) < CONTACT)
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
