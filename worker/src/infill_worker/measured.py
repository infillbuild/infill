"""Compares a build with a saved one by its measurements, for shapes whose numbers differ in the last digits from run to run.

A hash can't allow for that: some number is always about to round the other way. So the digest carries the numbers
themselves, next to a hash of everything that has to be equal.
"""

from __future__ import annotations

import base64
import hashlib
import json
import math
import zlib
from typing import Any

from infill_worker import ordered

STEP = 1e-5  # mm
ALIKE = 100  # steps, so 0.001 mm (ordered.NEAR)


def shape(shape: Any) -> list[Any]:
    """Its solids, faces, edges and vertices, in the order they are numbered. Sizes are lengths, so one tolerance fits all."""
    from OCP.BRep import BRep_Tool
    from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface
    from OCP.BRepGProp import BRepGProp
    from OCP.GCPnts import GCPnts_AbscissaPoint
    from OCP.GeomAbs import GeomAbs_Circle, GeomAbs_Ellipse
    from OCP.GProp import GProp_GProps
    from OCP.Standard import Standard_Failure
    from OCP.collections import Map_TopoDS_Shape_TopTools_ShapeMapHasher as Shapes

    out: list[Any] = []
    for solid in shape.solids():
        props = GProp_GProps()
        BRepGProp.VolumeProperties_s(solid.wrapped, props)
        c = props.CentreOfMass()
        out.append(["solid", c.X(), c.Y(), c.Z(), math.cbrt(props.Mass())])
    for face in shape.faces():
        out.append(["face", int(BRepAdaptor_Surface(face.wrapped).GetType()), *ordered.face_place(face.wrapped)])
    fixed = Shapes()
    for edge in shape.edges():
        place = ordered.edge_place(edge.wrapped)
        if BRep_Tool.Degenerated_s(edge.wrapped):
            out.append(["pole", *place])
            continue
        curve = BRepAdaptor_Curve(edge.wrapped)
        ends = [v.wrapped for v in edge.vertices()]
        if len(ends) == 1 and curve.GetType() not in (GeomAbs_Circle, GeomAbs_Ellipse):  # it can start anywhere
            out.append(["loop", *place])
            continue
        for end in ends:
            fixed.Add(end)
        # Two points on the way tell curves apart that share a middle and a length, such as a left and a right turn. They're
        # measured along the curve, as its parameter can differ from run to run.
        points = []
        first, last = curve.FirstParameter(), curve.LastParameter()
        for part in (0.25, 0.75):
            try:
                at = GCPnts_AbscissaPoint(curve, place[3] * part, first).Parameter()
            except Standard_Failure:  # some curves of a loft
                at = first + (last - first) * part
            p = curve.Value(at)
            points.append((p.X(), p.Y(), p.Z()))
        if ordered.runs_backwards(edge.wrapped):
            points.reverse()
        out.append(["edge", int(curve.GetType()), *place, *points[0], *points[1]])
    for vertex in shape.vertices():
        out.append(["vertex", *ordered.vertex_place(vertex.wrapped)] if fixed.Contains(vertex.wrapped) else ["start of a loop"])
    return out


def _matrix(m: list[float]) -> list[float]:
    """A placement, with its turn a thousandfold: it moves a point that far out by about as much as the rest does."""
    return [float(v) if i % 4 == 3 else v * 1000.0 for i, v in enumerate(m[:12])]


def pack(value: Any) -> str:
    """A hash of the value without its fractional numbers, and those numbers."""
    numbers: list[int] = []

    def take(v: Any) -> Any:
        if isinstance(v, float):
            numbers.append(round(v / STEP))
            return None
        if isinstance(v, dict):
            return {k: take(_matrix(v[k]) if k == "matrix" else v[k]) for k in sorted(v)}
        if isinstance(v, (list, tuple)):
            return [take(x) for x in v]
        return v

    rest = hashlib.sha256(json.dumps(take(value)).encode()).hexdigest()
    return f"{rest}~{base64.b64encode(zlib.compress(json.dumps(numbers, separators=(',', ':')).encode(), 9)).decode()}"


def alike(a: str, b: str) -> bool:
    """Whether two packed values are the same but for the last digits. Plain hashes have to be equal."""
    if a == b:
        return True
    rest_a, _, packed_a = a.partition("~")
    rest_b, _, packed_b = b.partition("~")
    if rest_a != rest_b or not packed_a or not packed_b:
        return False
    x, y = (json.loads(zlib.decompress(base64.b64decode(p))) for p in (packed_a, packed_b))
    return len(x) == len(y) and all(abs(i - j) <= ALIKE for i, j in zip(x, y))
