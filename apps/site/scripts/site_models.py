"""The models in the public site's 3D scenes, and how they're packed for it.

Four small parts (a phone stand, a faceted planter, a desk organizer and an under-desk headphone hook), each packed into
src/assets/models/<name>.bin.gz as the finished model ("final:<label>") and the part after each of its modeling steps
before the last ("step:<label>"). The hero draws the steps as wireframes before printing the model; the terminal band
builds the first steps, then adds the rest when asked (src/models.ts says where the first version ends).

    worker/.venv/bin/python apps/site/scripts/site_models.py

The files are gzipped here, not by the server: Cloudflare doesn't compress this kind of file, so the browser unpacks them
itself. Layout of the .bin inside (read by src/scene/mesh-asset.ts): u32 header length, the header (JSON, padded to
4 bytes), then int16 positions (xyz, 0.01 mm), uint16 triangle indices (relative to each part's first vertex) and
int16 edge segment endpoints (xyz, 0.01 mm). Every face has its own vertices, so normals stay sharp between faces.
Each part's flat faces come first; "curvedFrom" is its first triangle on a curved face (where silhouettes can be).
"""

import gzip
import json
import math
import struct
from pathlib import Path

from build123d import *

SCALE = 100  # units per mm
OUT = Path(__file__).resolve().parent.parent / "src" / "assets" / "models"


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



def faceted_planter(wall: float = 2.4) -> list[tuple[str, Part]]:
    """Printed upright, open at the top: a faceted pot. A hexagonal foot, a wider waist turned 30°, and a hexagonal
    top, joined by bands of triangles (pointing up from the foot, down from the top), then a short straight rim."""
    rim_h = 6.0

    def ring(radius: float, z: float, turn: float) -> list[Vector]:
        return [Vector(radius * math.cos(math.radians(turn + 60 * i)), radius * math.sin(math.radians(turn + 60 * i)), z) for i in range(6)]

    foot, waist, top = ring(30, 0, 0), ring(46.5, 36, 30), ring(38, 78, 0)  # the steepest facet leans 29.7°
    tri = lambda *pts: Face(Wire.make_polygon(list(pts), close=True))  # noqa: E731
    faces = [Face(Wire.make_polygon(foot[::-1], close=True)), Face(Wire.make_polygon(top, close=True))]
    for i in range(6):
        j = (i + 1) % 6
        faces += [tri(foot[i], foot[j], waist[i]), tri(waist[i], foot[j], waist[j])]
        faces += [tri(waist[i], waist[j], top[j]), tri(top[i], waist[i], top[j])]
    body = Solid(Shell(faces))
    if body.volume < 0:
        raise ValueError("planter facets face inward")

    steps: list[tuple[str, Part]] = []
    with BuildPart() as planter:
        insert(body)
        steps.append(("Faceted body", planter.part))

        extrude(Face(Wire.make_polygon(top, close=True)), amount=rim_h)
        steps.append(("Rim", planter.part))

        offset(amount=-wall, openings=planter.faces().sort_by(Axis.Z)[-1])
        steps.append((f"Hollow, {wall:g} mm walls", planter.part))

        with Locations(*[(12 * math.cos(a), 12 * math.sin(a), 0) for a in (math.pi / 2, math.pi * 7 / 6, math.pi * 11 / 6)], (0, 0, 0)):
            Cylinder(2.6, 10, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        steps.append(("Drain holes", planter.part))

        # Three channels across the bottom, so water can get out from under it.
        for a in (30, 90, 150):
            with Locations(Location((0, 0, 0), (0, 0, a))):
                Box(80, 6, 1.6, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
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


def headphone_hook(desk: float = 26.0, width: float = 16.0, screw: float = 5.0) -> list[tuple[str, Part]]:
    """Printed on its side: the side profile (x out from the desk edge, y up as mounted) extruded across its width (Z).

    A slim clamp over the desk edge (a top plate tapering toward its tip, spine, lower jaw) with a J-shaped hook below.
    """
    plate_t, jaw_t, spine_t, reach = 5.5, 7.0, 5.0, 44.0
    hook_r, hook_t = 23.0, 5.0
    top = jaw_t + desk
    spine_low = -12.0
    steps: list[tuple[str, Part]] = []

    def slab(x0: float, y0: float, x1: float, y1: float) -> None:
        extrude(Face.make_rect(x1 - x0, y1 - y0, Plane(origin=((x0 + x1) / 2, (y0 + y1) / 2, 0))), amount=width)

    with BuildPart() as hook:
        # Flat underneath (on the desk), thinning from the spine to the tip.
        plate = [(0, top), (reach, top), (reach, top + 4), (0, top + plate_t)]
        extrude(Face(Wire.make_polygon([Vector(x, y, 0) for x, y in plate], close=True)), amount=width)
        steps.append(("Top plate", hook.part))
        slab(0, spine_low, spine_t, top + 1)  # up into the plate, under its sloped top
        steps.append(("Spine", hook.part))
        slab(0, 0, reach * 0.8, jaw_t)
        steps.append(("Lower jaw", hook.part))

        # The J: half a ring below the spine.
        with BuildSketch():
            with Locations((hook_r, spine_low)):
                Circle(hook_r)
                Circle(hook_r - hook_t, mode=Mode.SUBTRACT)
                Rectangle(2 * hook_r + 2, hook_r + 1, align=(Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        extrude(amount=width)
        steps.append(("Hook", hook.part))

        slab(2 * hook_r - hook_t, spine_low, 2 * hook_r, spine_low + 9)
        steps.append(("Lip", hook.part))

        with Locations((reach * 0.55, jaw_t / 2, width / 2)):
            Cylinder(screw / 2, jaw_t + 2, rotation=(90, 0, 0), mode=Mode.SUBTRACT)
        steps.append((f"Clamp screw, M{screw:g}", hook.part))

        try:
            # Not where the hook meets the spine and the lip: those run on tangentially, with no corner to round.
            corners = [e for e in hook.edges().filter_by(Axis.Z) if abs(e.center().Y - spine_low) > 0.01]
            fillet(corners, radius=1.8)
            steps.append(("Rounded edges, 1.8 mm", hook.part))
        except Exception as err:
            print("hook fillet skipped:", err)
    return steps


def mesh(part: Part, tolerance: float = 0.05) -> tuple[list[float], list[int], list[float], int]:
    """Positions, triangle indices, edge segments, and the first triangle on a curved face (flat faces come first)."""
    positions: list[float] = []
    indices: list[int] = []
    faces = sorted(part.faces(), key=lambda f: f.geom_type != GeomType.PLANE)
    curved_from = None
    for face in faces:
        if curved_from is None and face.geom_type != GeomType.PLANE:
            curved_from = len(indices) // 3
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
    return positions, indices, edges, len(indices) // 3 if curved_from is None else curved_from


def pack(parts: list[tuple[str, Part]], tolerance: float = 0.05) -> bytes:
    headers, positions, indices, edges = [], [], [], []
    for name, part in parts:
        p, i, e, curved_from = mesh(part, tolerance)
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
                "curvedFrom": curved_from,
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
        "planter": (faceted_planter(), 0.05),
        "desk-organizer": (desk_organizer(), 0.05),
        "headphone-hook": (headphone_hook(), 0.05),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (steps, tolerance) in models.items():
        # The finished model, labeled with its last modeling step ("final:<label>"), then the part after each step
        # before it ("step:<label>").
        parts = [(f"final:{steps[-1][0]}", steps[-1][1])] + [(f"step:{label}", part) for label, part in steps[:-1]]
        data = gzip.compress(pack(parts, tolerance), 9, mtime=0)
        (OUT / f"{name}.bin.gz").write_bytes(data)
        size = steps[-1][1].bounding_box().size
        print(f"{name}.bin.gz: {len(data)} bytes, {size.X:.0f} x {size.Y:.0f} x {size.Z:.0f} mm, steps: {[label for label, _ in steps]}")
