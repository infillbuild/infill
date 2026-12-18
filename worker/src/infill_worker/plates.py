"""Lay out every printed copy onto build plates.

Each copy (one per instance, plus spares) is put in its part's print orientation, then
shelf-packed onto as many plates as the build volume needs, 5 mm apart, one material per
plate. Plate coordinates have the origin at the plate's center, like the viewport's plate.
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
    w: float  # footprint along X after the optional quarter turn
    d: float
    turned: bool


def layout(design: Design, profile: Any, *, spares: bool = True) -> list[dict[str, Any]]:
    """[{index, material, size, items: [{part, name, matrix}]}] with 1-based plate indexes."""
    width, depth, height = (float(v) for v in profile.build_volume)
    groups: dict[str, list[_Copy]] = {}
    for part in design.printed:
        if not part.shape.solids():
            continue
        loc = print_location(part.shape, part.print_down)
        bb = (loc * part.shape).bounding_box()
        sx, sy, sz = bb.size.X, bb.size.Y, bb.size.Z
        if sz > height + 1e-6:
            continue
        # Long side along X when that fits; turn a quarter if only the turned footprint fits.
        turned = sy > sx
        if turned and not (sy <= width and sx <= depth):
            turned = False
        if not turned and not (sx <= width and sy <= depth):
            turned = sy <= width and sx <= depth
            if not turned:
                continue  # reported as a problem by the per-part checks
        w, d = (sy, sx) if turned else (sx, sy)
        names = [i.name for i in design.instances if i.part is part]
        if spares:
            names += [f"{part.name} (spare {k + 1})" if part.spares > 1 else f"{part.name} (spare)" for k in range(part.spares)]
        material = part.material or profile.material
        groups.setdefault(material, []).extend(_Copy(part, n, loc, w, d, turned) for n in names)

    plates: list[dict[str, Any]] = []
    for material, copies in groups.items():
        for placed in _shelf_pack(copies, width, depth):
            plates.append({"index": len(plates) + 1, "material": material, "size": [width, depth, height], "items": placed})
    return plates


def _shelf_pack(copies: list[_Copy], width: float, depth: float) -> list[list[dict[str, Any]]]:
    """Rows along X, deepest first; a new plate when the rows run out of depth. Each plate's block is centered."""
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
            loc = Pos(cx + ox, cy + oy, 0) * (Rot(0, 0, 90) if c.turned else Location()) * c.loc
            placed.append({"part": c.part.name, "name": c.name, "matrix": matrix(loc)})
        out.append(placed)
    return out
