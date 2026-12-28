"""Turn B-rep shapes into compact meshes for the viewport.

Each face gets its own vertices, so shading is smooth within a face and sharp
between faces. Face, edge and vertex order follows shape.faces() / .edges() / .vertices(),
so viewport picks map straight to entities (see entities.py).
"""

from __future__ import annotations

import base64
import math
from array import array
from typing import Any

from build123d import GeomType, Vector

from infill_worker.checks import FaceTess


def triangulate(shape: Any, tolerance: float, angular: float) -> tuple[list[Vector], list[tuple[int, int, int]]]:
    """What build123d's shape.tessellate returns, without its loop over poly.Triangles(): that costs milliseconds per face."""
    from OCP.BRep import BRep_Tool
    from OCP.TopAbs import TopAbs_REVERSED
    from OCP.TopLoc import TopLoc_Location

    shape.mesh(tolerance, angular)
    vertices: list[Vector] = []
    triangles: list[tuple[int, int, int]] = []
    for face in shape.faces():
        loc = TopLoc_Location()
        poly = BRep_Tool.Triangulation_s(face.wrapped, loc)
        trsf = loc.Transformation()
        base = len(vertices) - 1  # OCCT counts from 1
        for i in range(1, poly.NbNodes() + 1):
            v = poly.Node(i).Transformed(trsf)
            vertices.append(Vector(v.X(), v.Y(), v.Z()))
        reverse = face.wrapped.Orientation() == TopAbs_REVERSED
        for i in range(1, poly.NbTriangles() + 1):
            t = poly.Triangle(i)
            a, b, c = t.Value(1), t.Value(2), t.Value(3)
            triangles.append((base + a, base + c, base + b) if reverse else (base + a, base + b, base + c))
    return vertices, triangles


def viewport_precision(shape: Any) -> tuple[float, float]:
    """How far the viewport's mesh may stray from the shape (mm), and turn between two triangles (radians)."""
    bb = shape.bounding_box()
    diag = math.sqrt(bb.size.X**2 + bb.size.Y**2 + bb.size.Z**2) or 1.0
    return min(max(diag / 2000.0, 0.01), 0.2), 0.15


def tessellate_part(name: str, color: str | None, shape: Any) -> tuple[dict[str, Any], list[FaceTess]]:
    tolerance, angular = viewport_precision(shape)

    positions = array("f")
    indices = array("I")
    face_ranges: list[list[int]] = []
    triangle_count = 0
    face_tess: list[FaceTess] = []

    faces = shape.faces()
    for face_index, face in enumerate(faces):
        verts, tris = triangulate(face, tolerance, angular)
        face_tess.append(FaceTess(face_index, verts, tris, face))
        base = len(positions) // 3
        for v in verts:
            positions.extend((v.X, v.Y, v.Z))
        for a, b, c in tris:
            indices.extend((base + a, base + b, base + c))
        face_ranges.append([triangle_count, len(tris)])
        triangle_count += len(tris)

    edge_positions = array("f")
    edge_ranges: list[list[int]] = []
    seams = _seam_edges(shape)
    point_count = 0
    for edge in shape.edges():
        pts = [] if _is_seam(seams, edge) else _discretize(edge, tolerance)
        for p in pts:
            edge_positions.extend((p.X, p.Y, p.Z))
        edge_ranges.append([point_count, len(pts)])
        point_count += len(pts)

    vertex_positions = array("f")
    for vertex in shape.vertices():
        vertex_positions.extend((vertex.X, vertex.Y, vertex.Z))

    mesh = {
        "name": name,
        "color": color,
        "positions": _b64(positions),
        "indices": _b64(indices),
        "faceRanges": face_ranges,
        "edgePositions": _b64(edge_positions),
        "edgeRanges": edge_ranges,
        "vertexPositions": _b64(vertex_positions),
    }
    return mesh, face_tess


def _discretize(edge: Any, tolerance: float) -> list[Any]:
    try:
        length = float(edge.length)
    except Exception:  # noqa: BLE001
        return []
    if length < 1e-6:
        return []
    if edge.geom_type == GeomType.LINE:
        return [edge.position_at(0), edge.position_at(1)]
    # Chord error for a circle of radius r with n segments ~ r * (1 - cos(pi/n)).
    n = int(min(max(math.ceil(length / max(tolerance * 20, 0.25)), 12), 256))
    return edge.positions([i / (n - 1) for i in range(n)])


def _seam_edges(shape: Any) -> list[Any]:
    """Edges that only exist to close a periodic surface (e.g. the seam of a cylinder)."""
    try:
        from OCP.BRep import BRep_Tool

        seams: list[Any] = []
        for face in shape.faces():
            for edge in face.edges():
                # build123d's .wrapped is already the typed TopoDS_Edge / TopoDS_Face.
                if BRep_Tool.IsClosed_s(edge.wrapped, face.wrapped):
                    seams.append(edge.wrapped)
        return seams
    except Exception:  # noqa: BLE001 - seams are cosmetic; draw everything if this fails
        return []


def _is_seam(seams: list[Any], edge: Any) -> bool:
    # IsSame: same underlying edge regardless of orientation.
    return any(edge.wrapped.IsSame(s) for s in seams)


def _b64(a: array) -> str:
    return base64.b64encode(a.tobytes()).decode("ascii")
