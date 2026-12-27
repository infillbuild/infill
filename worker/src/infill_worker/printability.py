"""Per-part checks in print orientation.

Each part is rotated so its print_down axis faces the plate, centered and dropped to z = 0.
Overhangs, supports and the build-volume fit are judged in that orientation; every location
in the report is given in model coordinates, where the modeler can find it.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from build123d import GeomType, Location, Pos, Rot, Vector

from infill_worker.checks import MIN_AREA, NARROW, FaceTess, OverhangFace, check_part, cylinder_of
from infill_worker.design import BuiltPart

# The part's own axis that faces the plate → the rotation that puts it there.
ORIENT = {"-Z": (0, 0, 0), "+Z": (180, 0, 0), "+X": (0, 90, 0), "-X": (0, -90, 0), "+Y": (-90, 0, 0), "-Y": (90, 0, 0)}
SLENDER = 15.0  # height / width in print orientation above which tall thin prints get a warning
TALL = 8.0  # height / width of what it stands on above which a brim is worth it; Bambu Studio's own choice often leaves it off
TALL_FROM = 50.0  # mm: lower parts hold without one
SUPPORTS_NEEDED_DEG = 60.0  # steeper overhangs (from vertical) need supports; gentler ones usually print


def print_location(shape: Any, down: str) -> Location:
    """Rotate print_down onto the plate, center in XY and drop to z = 0."""
    rot = Rot(*ORIENT[down])
    bb = (rot * shape).bounding_box()
    return Pos(-bb.center().X, -bb.center().Y, -bb.min.Z) * rot


def matrix(loc: Location) -> list[float]:
    """Row-major 4×4 matrix of a Location (what the viewport applies)."""
    t = loc.wrapped.Transformation()
    rows = [[_clean(t.Value(r, c)) for c in (1, 2, 3, 4)] for r in (1, 2, 3)]
    return [*rows[0], *rows[1], *rows[2], 0.0, 0.0, 0.0, 1.0]


def location_from_matrix(m: list[float]) -> Location:
    from OCP.gp import gp_Trsf
    from OCP.TopLoc import TopLoc_Location

    t = gp_Trsf()
    t.SetValues(*m[:12])
    return Location(TopLoc_Location(t))


def transform_faces(faces: list[FaceTess], loc: Location) -> list[FaceTess]:
    m = matrix(loc)

    def tf(v: Vector) -> Vector:
        return Vector(
            m[0] * v.X + m[1] * v.Y + m[2] * v.Z + m[3],
            m[4] * v.X + m[5] * v.Y + m[6] * v.Z + m[7],
            m[8] * v.X + m[9] * v.Y + m[10] * v.Z + m[11],
        )

    return [FaceTess(f.index, [tf(v) for v in f.vertices], f.triangles, f.face) for f in faces]


def _base_width(faces: list[FaceTess], loc: Location) -> float | None:
    """The narrower side of the area the part touches the plate with, feet and the space between them included."""
    touching = [v for f in transform_faces(faces, loc) for v in f.vertices if v.Z < 0.05]
    if not touching:
        return None
    return min(max(v.X for v in touching) - min(v.X for v in touching), max(v.Y for v in touching) - min(v.Y for v in touching))


@dataclass
class PartReport:
    fields: dict[str, Any] = field(default_factory=dict)  # merged into the part summary
    warnings: list[str] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)


def check_printing(part: BuiltPart, faces: list[FaceTess], profile: Any, count: int, *, preview: bool) -> PartReport:
    """faces: the part's tessellation as modeled (shared with the viewport mesh)."""
    report = PartReport()
    name, down = part.name, part.print_down
    loc = print_location(part.shape, down)
    bb = (loc * part.shape).bounding_box()
    size = [round(bb.size.X, 2), round(bb.size.Y, 2), round(bb.size.Z, 2)]
    vol = profile.build_volume
    fits = size[2] <= vol[2] + 1e-6 and (
        (size[0] <= vol[0] + 1e-6 and size[1] <= vol[1] + 1e-6) or (size[1] <= vol[0] + 1e-6 and size[0] <= vol[1] + 1e-6)
    )
    solids = len(part.shape.solids())
    report.fields.update(
        printDown=down,
        count=count,
        spares=part.spares,
        material=part.material or profile.material,
        printSize=size,
        fitsBuildVolume=fits,
    )

    if solids == 0:
        report.problems.append(f"{name}: has no solid volume (a sketch, wire or surface can't be printed).")
    elif solids > 1:
        msg = f"{name}: consists of {solids} separate solids; a part must be one printed piece. Fuse them, or make each its own infill.Part."
        report.problems.append(msg)
    if not fits:
        report.problems.append(
            f"{name}: {size[0]} × {size[1]} × {size[2]} mm with print_down=\"{down}\" doesn't fit the "
            f"{vol[0]:.0f} × {vol[1]:.0f} × {vol[2]:.0f} mm build volume."
        )
    if solids and size[2] > 20 and size[2] > SLENDER * min(size[0], size[1]):
        width = min(size[0], size[1])
        lying = [a for a in ("-Z", "-Y", "-X") if a[1] != _up_axis(down)]
        report.warnings.append(
            f"{name}: {size[2]:.1f} mm tall but only {width:.1f} mm wide as printed (print_down=\"{down}\"): tall thin prints "
            f"wobble and snap along layer lines. Print it lying down, e.g. print_down=\"{lying[0]}\"."
        )
    elif solids and size[2] > TALL_FROM and not profile.brim and (base := _base_width(faces, loc)) is not None and size[2] > TALL * base:
        report.warnings.append(
            f"{name}: {size[2]:.1f} mm tall but stands on a base only {base:.1f} mm wide (print_down=\"{down}\"): it can come loose or wobble while "
            f"it prints. Turn on the brim in the print settings (set_print_settings with brim=true), or give it a wider base."
        )

    if preview or solids == 0:
        return report

    checks = check_part(part.shape, faces, profile, transform_faces(faces, loc))
    major = [f for f in checks.overhang_faces if f.area >= MIN_AREA and f.width > NARROW]
    minor = [f for f in checks.overhang_faces if f not in major and f.area >= MIN_AREA]
    report.fields["overhangArea"] = round(sum(f.area for f in checks.overhang_faces), 1)
    report.fields["supports"] = "none"
    report.fields["narrowOverhangs"] = len(minor)
    if minor:
        report.fields["narrowWidth"] = round(max(f.width for f in minor), 1)
    if major:
        area = sum(f.area for f in major)
        steepest = max(f.steepest for f in major)
        places = _places(major, loc)
        report.fields.update(supportArea=round(area, 1), steepest=round(steepest), supportsAt=places)
        if steepest >= SUPPORTS_NEEDED_DEG:
            report.fields["supports"] = "needed"
            report.warnings.append(
                f"{name}: supports needed under {area:.0f} mm² of overhang (steepest {steepest:.0f}° from vertical, "
                f"printed with print_down=\"{down}\"): {places}. Unless it bridges between two supported edges, "
                "chamfer it, use a teardrop or pointed shape, or choose another print_down."
            )
        else:
            report.fields["supports"] = "optional"

    report.fields["thinnestWall"] = checks.thinnest
    report.fields["thinnestAt"] = list(checks.thinnest_at) if checks.thinnest_at else None
    report.fields["minWall"] = profile.min_wall
    if checks.thinnest is not None and checks.thinnest < profile.min_wall:
        x, y, z = checks.thinnest_at or (0.0, 0.0, 0.0)
        severity = "too thin to print" if checks.thinnest < profile.nozzle else "weak, fewer than 2 extrusion lines"
        report.warnings.append(
            f"{name}: wall only {checks.thinnest:.2f} mm thick near ({x:.1f}, {y:.1f}, {z:.1f}), {severity} "
            f"(minimum {profile.min_wall:.2f} mm, 2 lines of a {profile.nozzle} mm nozzle)."
        )
    return report


def _up_axis(down: str) -> str:
    return down[1]


def _places(faces: list[OverhangFace], loc: Location) -> str:
    """'flat ceiling at x 10..20, y ≈ 0, z ≈ 25; roof of a horizontal hole ⌀6 at …' for the largest regions."""
    ranked = sorted(faces, key=lambda f: -f.area)
    shown = [f"{_describe(f, loc)} at {_box_text(f.box)}" for f in ranked[:3] if f.box]
    more = f"; and {len(ranked) - 3} more" if len(ranked) > 3 else ""
    ids = ", ".join(str(f.index) for f in ranked[:8]) + ("…" if len(ranked) > 8 else "")
    return "; ".join(shown) + more + f" (face{'s' if len(ranked) > 1 else ''} {ids})"


def _describe(oh: OverhangFace, loc: Location) -> str:
    """What the overhanging face is, in print orientation."""
    face = oh.face
    if face is None:
        return "underside"
    kind = face.geom_type
    if kind == GeomType.PLANE:
        return "flat ceiling" if oh.steepest >= 89 else f"underside sloped {oh.steepest:.0f}° from vertical"
    if kind == GeomType.CYLINDER:
        cyl = cylinder_of(face)
        if cyl is None:
            return "curved underside"
        m = matrix(loc)
        d = cyl.direction
        lying = abs(m[8] * d.X() + m[9] * d.Y() + m[10] * d.Z()) < 0.15
        where = "horizontal" if lying else "tilted"
        r = cyl.radius
        if cyl.concave and cyl.span > math.pi:
            return f"roof of a {where} hole ⌀{2 * r:.1f}"
        if cyl.concave:
            return f"concave rounded corner r {r:.1f}"
        if cyl.span > 1.9 * math.pi:
            return f"underside of a {where} cylinder ⌀{2 * r:.1f}"
        return f"underside of a rounded edge r {r:.1f}"
    if kind == GeomType.CONE:
        return "underside of a cone"
    if kind == GeomType.SPHERE:
        return "underside of a sphere"
    if kind == GeomType.TORUS:
        return "underside of a rounded corner"
    return "curved underside"


def _box_text(box: tuple[float, float, float, float, float, float] | None) -> str:
    if box is None:
        return "?"
    return ", ".join(f"{axis} {_span(box[i], box[i + 3])}" for i, axis in enumerate("xyz"))


def _span(lo: float, hi: float) -> str:
    if hi - lo < 0.5:
        return f"≈ {_num((lo + hi) / 2)}"
    return f"{_num(lo)}..{_num(hi)}"


def _num(x: float) -> str:
    r = round(x, 1)
    return f"{0.0 if r == 0 else r:g}"


def _clean(x: float) -> float:
    r = round(float(x), 9)
    return 0.0 if r == 0 else r
