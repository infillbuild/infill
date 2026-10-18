"""Printability checks on built parts: overhangs and thin walls.

Both work on the per-face tessellation the viewport uses, so warnings and the
overhang overlay agree with what the user sees.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from build123d import Face, Vector

PLATE_EPS = 0.05  # mm: triangles this close to z = 0 rest on the plate
NARROW = 3.0  # mm: overhang strips narrower than this (small holes, grooves, lips) usually print fine
MIN_AREA = 2.0  # mm²: ignore overhang specks smaller than this


@dataclass
class FaceTess:
    """Tessellation of one B-rep face: vertices (mm) and triangles (vertex indices)."""

    index: int
    vertices: list[Vector]
    triangles: list[tuple[int, int, int]]
    face: Any = None


@dataclass
class OverhangFace:
    index: int
    area: float = 0.0
    steepest: float = 0.0  # degrees from vertical
    z_min: float = math.inf
    z_max: float = -math.inf
    width: float = 0.0  # smallest XY extent of the overhanging region


@dataclass
class PartChecks:
    overhang_faces: list[OverhangFace] = field(default_factory=list)
    thinnest: float | None = None
    thinnest_at: tuple[float, float, float] | None = None
    samples: int = 0


def check_part(shape: Any, faces: list[FaceTess], profile: Any) -> PartChecks:
    out = PartChecks()
    out.overhang_faces = _overhangs(faces, profile.max_overhang_deg)
    out.thinnest, out.thinnest_at, out.samples = _thinnest_wall(shape, faces)
    return out


def warnings_for(name: str, checks: PartChecks, profile: Any) -> list[str]:
    warnings: list[str] = []

    major = [f for f in checks.overhang_faces if f.area >= MIN_AREA and f.width > NARROW]
    minor = [f for f in checks.overhang_faces if f not in major and f.area >= MIN_AREA]
    if major:
        area = sum(f.area for f in major)
        steepest = max(f.steepest for f in major)
        z_lo = min(f.z_min for f in major)
        z_hi = max(f.z_max for f in major)
        ids = ", ".join(str(f.index) for f in major[:8]) + ("…" if len(major) > 8 else "")
        if steepest < 60:
            advice = "Mild: usually prints with slight sagging; supports are optional."
        else:
            advice = "Needs supports unless it bridges between two supported edges; consider chamfers, teardrop/pointed shapes or another print orientation."
        warnings.append(
            f"{name}: overhang of {area:.0f} mm² steeper than {profile.max_overhang_deg:.0f}° from vertical "
            f"(steepest {steepest:.0f}°, z {z_lo:.1f}–{z_hi:.1f} mm, faces {ids}). {advice}"
        )
    if minor:
        widest = max(f.width for f in minor)
        warnings.append(
            f"{name}: {len(minor)} narrow overhang{'s' if len(minor) > 1 else ''} (at most {widest:.1f} mm wide, "
            f"faces {', '.join(str(f.index) for f in minor[:8])}). These usually bridge without supports."
        )

    if checks.thinnest is not None and checks.thinnest < profile.min_wall:
        x, y, z = checks.thinnest_at or (0.0, 0.0, 0.0)
        severity = "too thin to print" if checks.thinnest < profile.nozzle else "weak, fewer than 2 extrusion lines"
        warnings.append(
            f"{name}: wall only {checks.thinnest:.2f} mm thick near ({x:.1f}, {y:.1f}, {z:.1f}), {severity} "
            f"(minimum {profile.min_wall:.2f} mm for a {profile.nozzle} mm nozzle)."
        )
    return warnings


# ---------------------------------------------------------------------------


def _overhangs(faces: list[FaceTess], max_deg: float) -> list[OverhangFace]:
    # 1° of tolerance so faces at exactly the limit (45° chamfers) don't count.
    limit = math.sin(math.radians(max_deg + 1.0))
    result: list[OverhangFace] = []
    for f in faces:
        oh = OverhangFace(f.index)
        xs: list[float] = []
        ys: list[float] = []
        for a, b, c in f.triangles:
            pa, pb, pc = f.vertices[a], f.vertices[b], f.vertices[c]
            if max(pa.Z, pb.Z, pc.Z) <= PLATE_EPS:
                continue  # sits on the plate
            n = (pb - pa).cross(pc - pa)
            length = n.length
            if length < 1e-12:
                continue
            nz = n.Z / length
            if nz >= -limit:
                continue
            oh.area += length / 2
            oh.steepest = max(oh.steepest, math.degrees(math.asin(min(1.0, -nz))))
            for p in (pa, pb, pc):
                oh.z_min = min(oh.z_min, p.Z)
                oh.z_max = max(oh.z_max, p.Z)
                xs.append(p.X)
                ys.append(p.Y)
        if oh.area > 0:
            oh.width = _overhang_width(f, oh, xs, ys)
            result.append(oh)
    return result


def _overhang_width(f: FaceTess, oh: OverhangFace, xs: list[float], ys: list[float]) -> float:
    """How far the overhang reaches out, roughly: the width of the unsupported strip."""
    extent = min(max(xs) - min(xs), max(ys) - min(ys))
    if f.face is None:
        return extent
    try:
        face_area = float(f.face.area)
        if face_area > 0 and oh.area >= 0.95 * face_area:
            # The whole face overhangs. For strips (grooves, lips, rings) 2·area/perimeter is the strip width,
            # which beats the bounding box for U-shaped or annular faces.
            perimeter = sum(float(e.length) for e in f.face.edges())
            if perimeter > 0:
                return min(extent, 2 * face_area / perimeter)
    except Exception:  # noqa: BLE001
        pass
    return extent


def _thinnest_wall(shape: Any, faces: list[FaceTess], max_samples: int = 400) -> tuple[float | None, tuple[float, float, float] | None, int]:
    """Cast rays inward from sample points and measure the distance to the opposite surface."""
    try:
        from OCP.gp import gp_Dir, gp_Lin, gp_Pnt
        from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
    except Exception:  # noqa: BLE001
        return None, None, 0

    samples: list[tuple[Vector, Vector, float]] = []  # (point, outward normal, triangle area)
    for f in faces:
        for a, b, c in f.triangles:
            pa, pb, pc = f.vertices[a], f.vertices[b], f.vertices[c]
            n = (pb - pa).cross(pc - pa)
            length = n.length
            if length < 1e-9:
                continue
            samples.append(((pa + pb + pc) / 3, n / length, length / 2))
    if not samples:
        return None, None, 0
    # Prefer large triangles (real walls), then thin out evenly.
    samples.sort(key=lambda s: -s[2])
    samples = samples[: max_samples * 3][:: max(1, len(samples[: max_samples * 3]) // max_samples)]

    inter = IntCurvesFace_ShapeIntersector()
    inter.Load(shape.wrapped, 1e-6)
    thinnest: float | None = None
    at: tuple[float, float, float] | None = None
    for point, normal, _ in samples:
        start = point - normal * 1e-4
        inward = -normal
        inter.Perform(gp_Lin(gp_Pnt(start.X, start.Y, start.Z), gp_Dir(inward.X, inward.Y, inward.Z)), 0.0, 1e6)
        if not inter.IsDone():
            continue
        for i in sorted(range(1, inter.NbPnt() + 1), key=inter.WParameter):
            w = inter.WParameter(i)
            if w < 1e-3:
                continue
            # Only count surfaces facing back at us: the other side of the same wall.
            hit = inter.Pnt(i)
            try:
                hit_normal = Face(inter.Face(i)).normal_at(Vector(hit.X(), hit.Y(), hit.Z()))
            except Exception:  # noqa: BLE001
                continue
            if hit_normal.dot(normal) > -0.7:
                continue
            if thinnest is None or w < thinnest:
                thinnest = w
                at = (round(point.X, 2), round(point.Y, 2), round(point.Z, 2))
            break
    return (round(thinnest, 3) if thinnest is not None else None), at, len(samples)
