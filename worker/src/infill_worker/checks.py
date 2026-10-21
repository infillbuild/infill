"""Printability checks on built parts: overhangs and thin walls.

Both work on the per-face tessellation the viewport uses, so warnings and the
overhang overlay agree with what the user sees. Overhangs are judged on the faces in
print orientation; their locations are kept in model coordinates for the report.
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
    # Bounds of the overhanging triangles in model coordinates: (xmin, ymin, zmin, xmax, ymax, zmax).
    box: tuple[float, float, float, float, float, float] | None = None
    face: Any = None  # the B-rep face as modeled


@dataclass
class PartChecks:
    overhang_faces: list[OverhangFace] = field(default_factory=list)
    thinnest: float | None = None
    thinnest_at: tuple[float, float, float] | None = None
    samples: int = 0


def check_part(shape: Any, faces: list[FaceTess], profile: Any, print_faces: list[FaceTess] | None = None) -> PartChecks:
    """shape and faces as modeled; print_faces: the same faces in print orientation (default: as modeled).

    Walls are measured as modeled, so their locations are in model coordinates already.
    """
    out = PartChecks()
    out.overhang_faces = _overhangs(print_faces or faces, profile.max_overhang_deg, faces)
    out.thinnest, out.thinnest_at, out.samples = _thinnest_wall(shape, faces)
    return out


# ---------------------------------------------------------------------------


def _overhangs(faces: list[FaceTess], max_deg: float, model_faces: list[FaceTess]) -> list[OverhangFace]:
    # 1° of tolerance so faces at exactly the limit (45° chamfers) don't count.
    limit = math.sin(math.radians(max_deg + 1.0))
    result: list[OverhangFace] = []
    for f, mf in zip(faces, model_faces):
        oh = OverhangFace(f.index, face=mf.face)
        xs: list[float] = []
        ys: list[float] = []
        box = [math.inf, math.inf, math.inf, -math.inf, -math.inf, -math.inf]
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
            for i in (a, b, c):
                m = mf.vertices[i]
                box[:3] = [min(box[0], m.X), min(box[1], m.Y), min(box[2], m.Z)]
                box[3:] = [max(box[3], m.X), max(box[4], m.Y), max(box[5], m.Z)]
        if oh.area > 0:
            oh.width = _overhang_width(f, oh, xs, ys)
            oh.box = tuple(box)  # type: ignore[assignment]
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


Vec = tuple[float, float, float]


def _thinnest_wall(shape: Any, faces: list[FaceTess], max_samples: int = 600) -> tuple[float | None, tuple[float, float, float] | None, int]:
    """Cast rays inward from sample points and measure the distance to the opposite surface.

    A coarse pass covers the whole surface evenly; two finer passes then search around the
    thinnest readings, since the thinnest spot is often a crease (an arch apex under a deck).
    """
    try:
        from OCP.gp import gp_Dir, gp_Lin, gp_Pnt
        from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
    except Exception:  # noqa: BLE001
        return None, None, 0

    tris = _triangles(faces)
    if not tris:
        return None, None, 0
    inter = IntCurvesFace_ShapeIntersector()
    inter.Load(shape.wrapped, 1e-6)

    def measure(p: Vec, n: Vec) -> float | None:
        inter.Perform(gp_Lin(gp_Pnt(p[0] - n[0] * 1e-4, p[1] - n[1] * 1e-4, p[2] - n[2] * 1e-4), gp_Dir(-n[0], -n[1], -n[2])), 0.0, 1e6)
        if not inter.IsDone():
            return None
        for i in sorted(range(1, inter.NbPnt() + 1), key=inter.WParameter):
            w = inter.WParameter(i)
            if w < 1e-3:
                continue
            # Only count surfaces facing back at us: the other side of the same wall.
            hit = inter.Pnt(i)
            try:
                hn = Face(inter.Face(i)).normal_at(Vector(hit.X(), hit.Y(), hit.Z()))
            except Exception:  # noqa: BLE001
                return None
            return w if hn.X * n[0] + hn.Y * n[1] + hn.Z * n[2] <= -0.7 else None
        return None

    per_sample = sum(t[4] for t in tris) / max_samples
    readings: list[tuple[float, Vec]] = []
    count = 0

    def run(samples: list[tuple[Vec, Vec]]) -> None:
        nonlocal count
        for p, n in samples:
            count += 1
            w = measure(p, n)
            if w is not None:
                readings.append((w, p))

    run(_wall_samples(tris, per_sample))
    if not readings:
        return None, None, count
    spacing = math.sqrt(per_sample)
    for radius, sites in ((spacing, 4), (spacing / 4, 1)):
        best: list[Vec] = []
        for _, site in sorted(readings):
            if all(_dist(site, b) > radius for b in best):
                best.append(site)
            if len(best) == sites:
                break
        for site in best:
            run(_samples_near(tris, site, radius, radius / 3))
    w, p = min(readings)
    return round(w, 3), (round(p[0], 2), round(p[1], 2), round(p[2], 2)), count


def _triangles(faces: list[FaceTess]) -> list[tuple[Vec, Vec, Vec, Vec, float]]:
    """(a, b, c, outward unit normal, area) for every non-degenerate triangle, as plain tuples."""
    out = []
    for f in faces:
        pts = [(v.X, v.Y, v.Z) for v in f.vertices]
        for a, b, c in f.triangles:
            pa, pb, pc = pts[a], pts[b], pts[c]
            n = _cross(_sub(pb, pa), _sub(pc, pa))
            length = math.sqrt(n[0] ** 2 + n[1] ** 2 + n[2] ** 2)
            if length >= 1e-9:
                out.append((pa, pb, pc, (n[0] / length, n[1] / length, n[2] / length), length / 2))
    return out


def _wall_samples(tris: list[tuple[Vec, Vec, Vec, Vec, float]], per_sample: float) -> list[tuple[Vec, Vec]]:
    """Points spread evenly by area (one per `per_sample` mm²), with outward normals.

    Large flat faces tessellate into a couple of triangles; sampling only their centroids
    missed whole walls (a bridge deck), so big triangles are subdivided and small ones thinned.
    """
    out: list[tuple[Vec, Vec]] = []
    carry = 0.0
    for pa, pb, pc, n, area in tris:
        if area < per_sample:
            carry += area
            if carry >= per_sample:
                carry -= per_sample
                out.append((_lerp(pa, pb, pc, 1 / 3, 1 / 3), n))
            continue
        # Split into m² similar sub-triangles and take each one's centroid.
        m = max(1, round(math.sqrt(area / per_sample)))
        for i in range(m):
            for j in range(m - i):
                out.append((_lerp(pa, pb, pc, (i + 1 / 3) / m, (j + 1 / 3) / m), n))
                if i + j < m - 1:
                    out.append((_lerp(pa, pb, pc, (i + 2 / 3) / m, (j + 2 / 3) / m), n))
    return out


def _samples_near(tris: list[tuple[Vec, Vec, Vec, Vec, float]], site: Vec, radius: float, step: float) -> list[tuple[Vec, Vec]]:
    """A grid of surface points within radius of site: on each nearby triangle, the grid points inside it."""
    out: list[tuple[Vec, Vec]] = []
    k = int(radius / step)
    for pa, pb, pc, n, _ in tris:
        if any(site[i] < min(pa[i], pb[i], pc[i]) - radius or site[i] > max(pa[i], pb[i], pc[i]) + radius for i in range(3)):
            continue
        # Project the site onto the triangle's plane; walk a grid in the plane around it.
        d = _dot(_sub(site, pa), n)
        if abs(d) > radius:
            continue
        center = (site[0] - n[0] * d, site[1] - n[1] * d, site[2] - n[2] * d)
        e1 = _sub(pb, pa)
        l1 = math.sqrt(_dot(e1, e1))
        e1 = (e1[0] / l1, e1[1] / l1, e1[2] / l1)
        e2 = _cross(n, e1)
        ab, ac = _sub(pb, pa), _sub(pc, pa)
        d00, d01, d11 = _dot(ab, ab), _dot(ab, ac), _dot(ac, ac)
        denom = d00 * d11 - d01 * d01
        if abs(denom) < 1e-12:
            continue
        for i in range(-k, k + 1):
            for j in range(-k, k + 1):
                if i * i + j * j > k * k:
                    continue
                p = tuple(center[c] + e1[c] * i * step + e2[c] * j * step for c in range(3))
                ap = _sub(p, pa)  # type: ignore[arg-type]
                d20, d21 = _dot(ap, ab), _dot(ap, ac)
                v = (d11 * d20 - d01 * d21) / denom
                w = (d00 * d21 - d01 * d20) / denom
                if v >= 0 and w >= 0 and v + w <= 1:
                    out.append((p, n))  # type: ignore[arg-type]
    return out


def _lerp(a: Vec, b: Vec, c: Vec, u: float, v: float) -> Vec:
    return (a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v, a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v)


def _sub(a: Vec, b: Vec) -> Vec:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _dot(a: Vec, b: Vec) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a: Vec, b: Vec) -> Vec:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _dist(a: Vec, b: Vec) -> float:
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


@dataclass
class Cylinder:
    """A cylindrical face: axis, radius, which side the material is on, and its extent along the axis."""

    origin: Any  # gp_Pnt on the axis
    direction: Any  # gp_Dir
    radius: float
    concave: bool  # a hole (material outside the cylinder) rather than a pin or boss
    v_min: float  # extent along the axis, measured from origin
    v_max: float
    span: float  # angular extent in radians (2π for a full round)


def cylinder_of(face: Any) -> Cylinder | None:
    """Cylinder data for a build123d Face, or None if it isn't cylindrical."""
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.GeomAbs import GeomAbs_Cylinder
    from OCP.gp import gp_Pnt, gp_Vec
    from OCP.TopAbs import TopAbs_REVERSED

    ad = BRepAdaptor_Surface(face.wrapped)
    if ad.GetType() != GeomAbs_Cylinder:
        return None
    cyl = ad.Cylinder()
    axis = cyl.Axis()
    u0, u1, v0, v1 = ad.FirstUParameter(), ad.LastUParameter(), ad.FirstVParameter(), ad.LastVParameter()
    # The material side: compare the face's outward normal with the direction away from the axis.
    # (Face orientation alone isn't enough: the surface may be parametrized left-handed.)
    point, du, dv = gp_Pnt(), gp_Vec(), gp_Vec()
    ad.D1((u0 + u1) / 2, (v0 + v1) / 2, point, du, dv)
    normal = du.Crossed(dv)
    if face.wrapped.Orientation() == TopAbs_REVERSED:
        normal.Reverse()
    radial = gp_Vec(axis.Location(), point)
    radial.Subtract(gp_Vec(axis.Direction()).Multiplied(radial.Dot(gp_Vec(axis.Direction()))))
    concave = normal.Dot(radial) < 0
    return Cylinder(axis.Location(), axis.Direction(), cyl.Radius(), concave, min(v0, v1), max(v0, v1), abs(u1 - u0))
