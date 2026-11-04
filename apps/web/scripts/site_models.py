"""The models in the public site's 3D scenes, and how they're packed for it.

A phone stand, packed into public/site/phone-stand.bin as the finished stand ("stand") and the part after each of its
modeling steps before the last ("step:<label>"). The hero draws the steps as wireframes before printing the stand; the
terminal band builds the stand up to its strut first, then adds the rest when asked.

    worker/.venv/bin/python apps/web/scripts/site_models.py

Layout of the .bin (read by src/features/site/scene/mesh-asset.ts): u32 header length, the header (JSON, padded to
4 bytes), then int16 positions (xyz, 0.01 mm), uint16 triangle indices (relative to each part's first vertex) and
int16 edge segment endpoints (xyz, 0.01 mm). Every face has its own vertices, so normals stay sharp between faces.
"""

import json
import math
import struct
from pathlib import Path

from build123d import *

SCALE = 100  # units per mm
OUT = Path(__file__).resolve().parent.parent / "public" / "site"


def phone_stand(angle: float, slot: float, width: float = 74.0, phone_t: float = 13.0, support_len: float = 100.0) -> list[tuple[str, Part]]:
    """Standing on the desk (Z up), lip at the front (low X), support leaning back toward +X.

    Returns the part after each modeling step, labeled; the last one is the finished stand.
    """
    base_t, lip_t, lip_h, wall, depth = 5.0, 5.0, 16.0, 6.0, 84.0
    a = math.radians(angle)
    along = Vector(math.cos(a), 0, math.sin(a))  # up the support's front face
    back = Vector(math.sin(a), 0, -math.cos(a))  # through the support, toward its back
    foot = Vector(lip_t + phone_t, 0, base_t)  # the support's front face meets the base here
    xz = lambda v: (v.X, v.Z)  # noqa: E731
    steps: list[tuple[str, Part]] = []

    def profile(*points: tuple[float, float]) -> None:
        """Extrude a side profile (x, z) across the width."""
        face = Face(Wire.make_polygon([Vector(x, 0, z) for x, z in points], close=True))
        extrude(face, amount=width / 2, both=True)

    with BuildPart() as stand:
        Box(depth, width, base_t, align=(Align.MIN, Align.CENTER, Align.MIN))
        steps.append(("Base", stand.part))

        with Locations((0, 0, base_t)):
            Box(lip_t, width, lip_h - base_t, align=(Align.MIN, Align.CENTER, Align.MIN))
        steps.append(("Lip", stand.part))

        top_front = foot + along * support_len
        down = Vector(0, 0, base_t)
        profile(xz(foot - down), xz(top_front), xz(top_front + back * wall), xz(foot + back * wall - down))
        # Keep everything above the desk.
        with Locations((0, 0, -50)):
            Box(400, 400, 50, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        steps.append((f"Support, {angle:g}°", stand.part))

        # A strut from the back of the base up to the middle of the support: an open A-frame.
        top = foot + along * 52 + back * wall
        low = Vector(depth - 3, 0, base_t)
        run = (top - low).normalized()
        side = Vector(-run.Z, 0, run.X) * 2.5  # half the strut's thickness, across its run
        profile(xz(low + side), xz(top + side), xz(top - side + run * 6), xz(low - side + run * -6))
        steps.append(("Strut", stand.part))

        # Cable slot through the lip, down to the base.
        with Locations((lip_t / 2, 0, base_t)):
            Box(lip_t + 2, slot, lip_h, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        steps.append((f"Cable slot, {slot:g} mm", stand.part))

        # Lightening window through the support.
        mid = foot + along * (support_len * 0.62) + back * (wall / 2)
        with BuildSketch(Plane(origin=mid, x_dir=(0, 1, 0), z_dir=back)):
            RectangleRounded(width * 0.46, support_len * 0.42, radius=8)
        extrude(amount=wall, both=True, mode=Mode.SUBTRACT)
        steps.append(("Window", stand.part))

        # Soften the outer edges that run across the width.
        try:
            fillet(stand.edges().filter_by(Axis.Y).filter_by_position(Axis.Z, base_t + 2, 1000), radius=1.0)
            steps.append(("Rounded edges, 1 mm", stand.part))
        except Exception as err:  # keep going without fillets rather than fail the asset
            print("fillet skipped:", err)
    return steps



def rounded_hex(radius: float, corner: float) -> None:
    """A hexagon (circumradius) with rounded corners, in the current sketch."""
    RegularPolygon(radius, 6)
    fillet(vertices(), radius=corner)


def hex_planter(wall: float = 2.4) -> list[tuple[str, Part]]:
    """Printed upright, open at the top: a tapered hexagon with a flared rim, drain holes and channels underneath."""
    height, rim_h = 84.0, 7.0
    steps: list[tuple[str, Part]] = []
    with BuildPart() as planter:
        with BuildSketch():
            rounded_hex(36, 5)
        with BuildSketch(Plane.XY.offset(height)):
            rounded_hex(46, 6)
        loft()
        steps.append(("Body", planter.part))

        chamfer(planter.edges().group_by(Axis.Z)[0], length=1.2)
        steps.append(("Chamfered base, 1.2 mm", planter.part))

        offset(amount=-wall, openings=planter.faces().sort_by(Axis.Z)[-1])
        steps.append((f"Hollow, {wall:g} mm walls", planter.part))

        # A rim that flares out at about 30° from vertical, so it prints without supports.
        with BuildPart() as rim:
            with BuildSketch(Plane.XY.offset(height)):
                rounded_hex(46, 6)
            with BuildSketch(Plane.XY.offset(height + rim_h)):
                rounded_hex(50, 6.5)
            loft()
            with BuildSketch(Plane.XY.offset(height)):
                rounded_hex(46 - wall / math.cos(math.pi / 6), 6 - wall)
            extrude(amount=rim_h, mode=Mode.SUBTRACT)
        insert(rim.part)
        steps.append(("Rim", planter.part))

        with Locations(*[(14 * math.cos(a), 14 * math.sin(a), 0) for a in (math.pi / 2, math.pi * 7 / 6, math.pi * 11 / 6)], (0, 0, 0)):
            Cylinder(3, 10, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        steps.append(("Drain holes", planter.part))

        # Three channels across the bottom, so water can get out from under it.
        for a in (0, 60, 120):
            with Locations(Location((0, 0, 0), (0, 0, a))):
                Box(100, 7, 1.6, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        steps.append(("Drain channels", planter.part))
    return steps


def desk_organizer(wall: float = 2.0) -> list[tuple[str, Part]]:
    """Printed upright, open at the top: a block with a top sloping down to the front (low X), then dividers."""
    depth, width, back_h, front_h = 92.0, 140.0, 96.0, 58.0
    slope = Plane(origin=(0, 0, front_h), x_dir=(0, 1, 0), z_dir=(-(back_h - front_h), 0, depth))
    steps: list[tuple[str, Part]] = []

    def trim() -> None:
        """Cut everything above the sloped top."""
        extrude(Face.make_rect(400, 400, slope), amount=200, mode=Mode.SUBTRACT)

    with BuildPart() as box:
        with BuildSketch():
            with Locations((depth / 2, 0)):
                RectangleRounded(depth, width, 8)
        extrude(amount=back_h)
        steps.append(("Block", box.part))

        trim()
        steps.append(("Sloped top", box.part))

        offset(amount=-wall, openings=box.faces().sort_by(Axis.Z)[-1])
        steps.append((f"Hollow, {wall:g} mm walls", box.part))

        # Pens at the back right; cards in slots at the front left.
        with Locations((depth / 2, width / 2 - 46, 0)):
            Box(depth - wall, wall, back_h, align=(Align.CENTER, Align.CENTER, Align.MIN))
        trim()
        steps.append(("Pen divider", box.part))

        with Locations(*[(x, -20, 0) for x in (24, 46, 68)]):
            Box(wall, width - 46 - 22, back_h, align=(Align.CENTER, Align.CENTER, Align.MIN))
        trim()
        steps.append(("Card slots", box.part))

        # A notch in the front wall, to reach the cards.
        with Locations((0, -20, front_h)):
            Cylinder(16, 12, rotation=(0, 90, 0), mode=Mode.SUBTRACT)
        steps.append(("Finger notch", box.part))
    return steps


def headphone_hook(desk: float = 26.0, width: float = 24.0, screw: float = 6.0) -> list[tuple[str, Part]]:
    """Printed on its side: the side profile (x out from the desk edge, y up as mounted) extruded across its width (Z).

    A clamp over the desk edge (top plate, spine, lower jaw) with a J-shaped hook below.
    """
    plate_t, jaw_t, spine_t, reach = 6.0, 9.0, 7.0, 50.0
    hook_r, hook_t = 24.0, 7.0
    top = jaw_t + desk
    steps: list[tuple[str, Part]] = []

    def slab(x0: float, y0: float, x1: float, y1: float) -> None:
        extrude(Face.make_rect(x1 - x0, y1 - y0, Plane(origin=((x0 + x1) / 2, (y0 + y1) / 2, 0))), amount=width)

    spine_low = -20.0
    with BuildPart() as hook:
        slab(0, top, reach, top + plate_t)
        steps.append(("Top plate", hook.part))
        slab(0, spine_low, spine_t, top + plate_t)
        steps.append(("Spine", hook.part))
        slab(0, 0, reach, jaw_t)
        steps.append(("Lower jaw", hook.part))

        # The J: half a ring below the spine.
        cx = hook_r
        with BuildSketch():
            with Locations((cx, spine_low)):
                Circle(hook_r)
                Circle(hook_r - hook_t, mode=Mode.SUBTRACT)
                Rectangle(2 * hook_r + 2, hook_r + 1, align=(Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        extrude(amount=width)
        steps.append(("Hook", hook.part))

        slab(2 * hook_r - hook_t, spine_low, 2 * hook_r, spine_low + 12)
        steps.append(("Lip", hook.part))

        with Locations((reach * 0.62, jaw_t / 2, width / 2)):
            Cylinder(screw / 2, jaw_t + 2, rotation=(90, 0, 0), mode=Mode.SUBTRACT)
        steps.append((f"Clamp screw, M{screw:g}", hook.part))

        try:
            fillet(hook.edges().filter_by(Axis.Z), radius=1.5)
            steps.append(("Rounded edges, 1.5 mm", hook.part))
        except Exception as err:
            print("hook fillet skipped:", err)
    return steps


def mesh(part: Part, tolerance: float = 0.05) -> tuple[list[float], list[int], list[float]]:
    positions: list[float] = []
    indices: list[int] = []
    for face in part.faces():
        verts, tris = face.tessellate(tolerance=tolerance, angular_tolerance=0.2)
        start = len(positions) // 3
        for v in verts:
            positions += [v.X, v.Y, v.Z]
        for t in tris:
            indices += [start + t[0], start + t[1], start + t[2]]
    edges: list[float] = []
    for edge in part.edges():
        # Curves are sampled about every 1.2 mm, coarser with a coarser tessellation.
        n = 2 if edge.geom_type == GeomType.LINE else max(8, int(edge.length / max(1.2, tolerance * 20)))
        pts = [edge.position_at(i / (n - 1)) for i in range(n)]
        for p, q in zip(pts, pts[1:]):
            edges += [p.X, p.Y, p.Z, q.X, q.Y, q.Z]
    return positions, indices, edges


def pack(parts: list[tuple[str, Part]], tolerance: float = 0.05) -> bytes:
    headers, positions, indices, edges = [], [], [], []
    for name, part in parts:
        p, i, e = mesh(part, tolerance)
        if len(p) // 3 > 65535:
            raise ValueError(f"{name}: too many vertices for 16-bit indices")
        headers.append(
            {
                "name": name,
                "vertStart": len(positions) // 3,
                "vertCount": len(p) // 3,
                "triStart": len(indices) // 3,
                "triCount": len(i) // 3,
                "edgeStart": len(edges) // 6,
                "edgeCount": len(e) // 6,
            }
        )
        positions += p
        indices += i
        edges += e
        print(f"{name}: {len(p) // 3} vertices, {len(i) // 3} triangles, {len(e) // 6} edge segments")

    q = lambda values: struct.pack(f"<{len(values)}h", *(round(v * SCALE) for v in values))  # noqa: E731
    pad = lambda b: b + b"\0" * (-len(b) % 4)  # noqa: E731
    header = json.dumps({"scale": SCALE, "parts": headers, "counts": {"positions": len(positions), "indices": len(indices), "edges": len(edges)}})
    header_bytes = header.encode().ljust(len(header.encode()) + (-len(header.encode()) % 4), b" ")
    return struct.pack("<I", len(header_bytes)) + header_bytes + pad(q(positions)) + pad(struct.pack(f"<{len(indices)}H", *indices)) + pad(q(edges))


if __name__ == "__main__":
    # Name: (modeling steps, tessellation tolerance in mm; coarser for the planter's big curved walls).
    models = {
        "phone-stand": (phone_stand(angle=64, slot=20), 0.05),
        "hex-planter": (hex_planter(), 0.15),
        "desk-organizer": (desk_organizer(), 0.05),
        "headphone-hook": (headphone_hook(), 0.05),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (steps, tolerance) in models.items():
        # The finished model, labeled with its last modeling step ("final:<label>"), then the part after each step
        # before it ("step:<label>").
        parts = [(f"final:{steps[-1][0]}", steps[-1][1])] + [(f"step:{label}", part) for label, part in steps[:-1]]
        data = pack(parts, tolerance)
        (OUT / f"{name}.bin").write_bytes(data)
        size = steps[-1][1].bounding_box().size
        print(f"{name}.bin: {len(data)} bytes, {size.X:.0f} x {size.Y:.0f} x {size.Z:.0f} mm, steps: {[label for label, _ in steps]}")
