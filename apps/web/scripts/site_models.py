"""The models in the public site's 3D scenes, and how they're packed for it.

A phone stand, twice: as the agent first builds it, and after the change the site's terminal band asks for
(lean back more, wider cable slot). Each version becomes one "part" of public/site/phone-stand.bin ("v1", "v2"), and so
does each of its modeling steps before the last ("v1:<label>", "v2:<label>"), which the hero and the band draw as
wireframes while the stand is being modeled.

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
OUT = Path(__file__).resolve().parent.parent / "public" / "site" / "phone-stand.bin"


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


def mesh(part: Part) -> tuple[list[float], list[int], list[float]]:
    positions: list[float] = []
    indices: list[int] = []
    for face in part.faces():
        verts, tris = face.tessellate(tolerance=0.05, angular_tolerance=0.2)
        start = len(positions) // 3
        for v in verts:
            positions += [v.X, v.Y, v.Z]
        for t in tris:
            indices += [start + t[0], start + t[1], start + t[2]]
    edges: list[float] = []
    for edge in part.edges():
        n = 2 if edge.geom_type == GeomType.LINE else max(8, int(edge.length / 1.2))
        pts = [edge.position_at(i / (n - 1)) for i in range(n)]
        for p, q in zip(pts, pts[1:]):
            edges += [p.X, p.Y, p.Z, q.X, q.Y, q.Z]
    return positions, indices, edges


def pack(parts: list[tuple[str, Part]]) -> bytes:
    headers, positions, indices, edges = [], [], [], []
    for name, part in parts:
        p, i, e = mesh(part)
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
    v1 = phone_stand(angle=70, slot=14)
    v2 = phone_stand(angle=64, slot=20)
    # The two finished versions, then each version's modeling steps before the last ("v1:<label>", "v2:<label>").
    parts = [("v1", v1[-1][1]), ("v2", v2[-1][1])]
    parts += [(f"v1:{label}", part) for label, part in v1[:-1]] + [(f"v2:{label}", part) for label, part in v2[:-1]]
    data = pack(parts)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(data)
    print(f"{OUT}: {len(data)} bytes; final step: {v2[-1][0]}")
