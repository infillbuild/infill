"""Lay out every printed copy onto build plates.

Each copy (one per instance, plus spares) is put in its part's print orientation, then
shelf-packed onto as many plates as the build volume needs, 5 mm apart, one material per
plate. Rows run along X, or along Y on a printer whose bed moves that way, so that its jerks push
along a part's long side. Plate coordinates have the origin at the plate's center, like the viewport's plate.
Reference parts aren't printed, so they are on no plate.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from build123d import Location, Pos, Rot

from infill_worker.design import BuiltPart, Design
from infill_worker.printability import matrix, print_location

SPACING = 5.0  # mm between copies, and from the plate edge


@dataclass
class _Copy:
    part: BuiltPart
    name: str
    loc: Location  # print orientation, centered on the origin
    w: float  # footprint along the row after the optional quarter turn
    d: float  # and across it
    turned: bool


def layout(design: Design, profile: Any, *, spares: bool = True) -> list[dict[str, Any]]:
    """[{index, material, size, items: [{part, name, matrix}]}] with 1-based plate indexes."""
    width, depth, height = (float(v) for v in profile.build_volume)
    along_y = profile.moving_bed
    along, across = (depth, width) if along_y else (width, depth)
    groups: dict[str, list[_Copy]] = {}
    for part in design.printed:
        if not part.shape.solids():
            continue
        loc = print_location(part.shape, part.print_down)
        bb = (loc * part.shape).bounding_box()
        sx, sy, sz = bb.size.X, bb.size.Y, bb.size.Z
        if sz > height + 1e-6:
            continue
        # Long side along the row when that fits; turn a quarter if only the turned footprint fits.
        w, d = (sy, sx) if along_y else (sx, sy)
        turned = d > w
        if turned and not (d <= along and w <= across):
            turned = False
        if not turned and not (w <= along and d <= across):
            turned = d <= along and w <= across
            if not turned:
                continue  # reported as a problem by the per-part checks
        if turned:
            w, d = d, w
        names = [i.name for i in design.instances if i.part is part]
        if spares:
            names += [f"{part.name} (spare {k + 1})" if part.spares > 1 else f"{part.name} (spare)" for k in range(part.spares)]
        material = part.material or profile.material
        groups.setdefault(material, []).extend(_Copy(part, n, loc, w, d, turned) for n in names)

    plates: list[dict[str, Any]] = []
    for material, copies in groups.items():
        for placed in _shelf_pack(copies, along, across, along_y):
            plates.append({"index": len(plates) + 1, "material": material, "size": [width, depth, height], "items": placed})
    return plates


def _shelf_pack(copies: list[_Copy], width: float, depth: float, along_y: bool) -> list[list[dict[str, Any]]]:
    """Rows along X (or Y), deepest first; a new plate when the rows run out of depth. Each plate's block is centered."""
    order = sorted(copies, key=lambda c: (-c.d, -c.w))
    plates: list[list[tuple[_Copy, float, float]]] = []
    current: list[tuple[_Copy, float, float]] = []
    x = y = row = 0.0
    for c in order:
        if current and x + c.w > width:
            x, y, row = 0.0, y + row + SPACING, 0.0
        if current and y + c.d > depth:
            plates.append(current)
            current, x, y, row = [], 0.0, 0.0, 0.0
        current.append((c, x + c.w / 2, y + c.d / 2))
        x += c.w + SPACING
        row = max(row, c.d)
    if current:
        plates.append(current)

    out = []
    for items in plates:
        # Center the packed block on the plate (origin at the plate center).
        max_x = max(cx + c.w / 2 for c, cx, _ in items)
        max_y = max(cy + c.d / 2 for c, _, cy in items)
        ox, oy = -max_x / 2, -max_y / 2
        placed = []
        for c, cx, cy in items:
            x, y = (cy + oy, cx + ox) if along_y else (cx + ox, cy + oy)
            loc = Pos(x, y, 0) * (Rot(0, 0, 90) if c.turned else Location()) * c.loc
            placed.append({"part": c.part.name, "name": c.name, "matrix": matrix(loc)})
        out.append(placed)
    return out
