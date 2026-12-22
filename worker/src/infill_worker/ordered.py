"""Makes build123d number faces and edges the same way every time: its offsets, and its selections of shapes.

OCCT builds an offset from maps ordered by memory address, so the same script gave the same solid with its faces, and the
edges in them, in another order from run to run. Saved links and highlights go by those numbers, and a saved version has
to build again as it was (build.geometry_digest). So every offset is put in order by where its faces and edges are.

Versions saved before this keep the numbers OCCT gave them: `enabled` is off while one of them is rebuilt.

Selections such as `edges() - edges()` went through a Python set, so a fillet got its edges in an order that changed too.
They keep the order of the list now. That goes for older versions as well: with more than one shape it was random before.
"""

from __future__ import annotations

import functools
import math
from collections.abc import Callable
from typing import Any

from build123d.build_common import Builder
from build123d.build_enums import Select
from build123d.topology import composite, shape_core, three_d
from build123d.topology.shape_core import ShapeList, downcast

NEAR = 1e-3  # mm: the same place. OCCT works offsets out to 0.0001 mm, so their numbers differ by a few of those from run to run

enabled = True
# Whether an offset was put in order. Its numbers still differ in the last digits from run to run, so the digest then goes by
# measurements (measured.py). build.execute clears it before each run.
used = False


def install() -> None:
    """Offsets are offset(), and the offset_3d and hollow methods of solids."""
    if hasattr(three_d.Mixin3D.hollow, "__wrapped__"):
        return
    for name in ("offset_3d", "hollow"):
        setattr(three_d.Mixin3D, name, _ordered(getattr(three_d.Mixin3D, name)))
    ShapeList.__sub__ = _without
    ShapeList.__and__ = _shared
    Builder.vertices = _in_edge_order(Builder.vertices)
    for module in (shape_core, three_d, composite):
        module.set = _set


def _set(items: Any = ()) -> Any:
    """What these modules use as set(): one of shapes keeps their order, as they mostly make a list of it again."""
    shapes = isinstance(items, list) and items and isinstance(items[0], shape_core.Shape)
    return dict.fromkeys(items) if shapes else set(items)


def _without(shapes: ShapeList, other: Any) -> ShapeList:
    left_out = set(other)
    return ShapeList(s for s in dict.fromkeys(shapes) if s not in left_out)


def _shared(shapes: ShapeList, other: Any) -> ShapeList:
    wanted = set(other)
    return ShapeList(s for s in dict.fromkeys(shapes) if s in wanted)


def _in_edge_order(original: Callable[..., Any]) -> Callable[..., Any]:
    @functools.wraps(original)
    def vertices(self: Builder, select: Select = Select.ALL) -> ShapeList:
        if select != Select.ALL or self._obj is None:
            return original(self, select)
        return ShapeList(dict.fromkeys(v for e in self._obj.edges() for v in e.vertices()))

    return vertices


def _ordered(original: Callable[..., Any]) -> Callable[..., Any]:
    @functools.wraps(original)
    def run(*args: Any, **kwargs: Any) -> Any:
        global used
        result = original(*args, **kwargs)
        if not enabled or result is None or result.wrapped is None:
            return result
        used = True
        # offset() repairs an invalid one. That goes by the order too, so it comes first.
        if not result.is_valid:
            repaired = result.fix()
            if not repaired.is_valid:
                return result
            result = repaired
        unordered = result.wrapped
        result.wrapped = in_order(_joined(unordered))
        if not result.is_valid:
            result.wrapped = unordered
        return result

    return run


def in_order(shape: Any) -> Any:
    """The same solid (or shell, or several), with its faces, their wires and edges, and the ends of each edge ordered by
    where they are."""
    from OCP.TopAbs import TopAbs_COMPOUND, TopAbs_COMPSOLID, TopAbs_FACE, TopAbs_SHELL, TopAbs_SOLID

    seen: dict[int, list[tuple[Any, Any]]] = {}  # an edge two faces share stays shared

    def visit(s: Any) -> Any:
        if s.ShapeType() == TopAbs_FACE:
            return _face_in_order(s, seen)
        if s.ShapeType() in (TopAbs_SHELL, TopAbs_SOLID, TopAbs_COMPSOLID, TopAbs_COMPOUND):
            return _filled(s, _sorted([visit(c) for c in _children(s)], face_place))
        return s

    return visit(shape)


def _face_in_order(face: Any, seen: dict[int, list[tuple[Any, Any]]]) -> Any:
    from OCP.BRepTools import BRepTools
    from OCP.TopAbs import TopAbs_WIRE

    outer = BRepTools.OuterWire_s(face)
    first, holes, rest = [], [], []
    for wire in _children(face):
        if wire.ShapeType() != TopAbs_WIRE:  # a vertex inside the face
            rest.append(wire)
            continue
        ordered = _filled(wire, [_edge_in_order(e, seen) for e in _around(wire, face)])
        (first if wire.IsPartner(outer) else holes).append(ordered)
    return _filled(face, first + _sorted(holes, _line_place) + rest)


def _around(wire: Any, face: Any) -> list[Any]:
    """The wire's edges one after the other, from the one that comes first by place."""
    from OCP.BRepTools import BRepTools_WireExplorer
    from OCP.TopAbs import TopAbs_REVERSED

    # A seam is there twice, once each way.
    def place(edge: Any) -> tuple[float, ...]:
        backwards = runs_backwards(_unplaced(edge))
        return (*edge_place(edge), float(backwards != (edge.Orientation() == TopAbs_REVERSED)))

    edges = _children(wire)
    around: list[Any] = []
    it = BRepTools_WireExplorer(_unplaced(wire), _unplaced(face))
    while it.More():
        around.append(downcast(it.Current()))
        it.Next()
    if len(around) != len(edges):  # not one closed loop
        return _sorted(edges, place)
    order = ranks([place(e) for e in around])
    start = min(range(len(around)), key=lambda i: order[i], default=0)
    return around[start:] + around[:start]


def _edge_in_order(edge: Any, seen: dict[int, list[tuple[Any, Any]]]) -> Any:
    bare = _unplaced(edge)
    same = seen.setdefault(hash(bare), [])
    ordered = next((new for old, new in same if old.IsPartner(bare)), None)
    if ordered is None:
        ordered = _turned(bare) if runs_backwards(bare) else bare
        ordered = _filled(ordered, _sorted(_children(ordered), vertex_place))
        same.append((bare, ordered))
    return downcast(ordered.Located(edge.Location()).Composed(edge.Orientation()))


# ---------------------------------------------------------------------------
# Where things are
# ---------------------------------------------------------------------------


def ranks(places: list[tuple[float, ...]]) -> list[tuple[int, ...]]:
    """Each place in whole numbers to sort by. Values NEAR each other get the same one, so noise can't swap two places."""
    columns = []
    for values in zip(*places):
        rank, steps, last = 0, {}, None
        for v in sorted(values):
            if last is not None and v - last > NEAR:
                rank += 1
            steps[v] = rank
            last = v
        columns.append([steps[v] for v in values])
    return list(zip(*columns)) if columns else [() for _ in places]


def _sorted(shapes: list[Any], place: Callable[[Any], tuple[float, ...]]) -> list[Any]:
    order = ranks([place(s) for s in shapes])
    return [shapes[i] for i in sorted(range(len(shapes)), key=lambda i: order[i])]


def before(p: tuple[float, ...], q: tuple[float, ...]) -> bool:
    return next((a < b for a, b in zip(p, q) if abs(a - b) > NEAR), False)


def face_place(shape: Any) -> tuple[float, ...]:
    """The middle of a face or shell, and its size: the side of a square with its area."""
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    props = GProp_GProps()
    BRepGProp.SurfaceProperties_s(shape, props)
    return (*_xyz(props.CentreOfMass()), math.sqrt(abs(props.Mass())))


def edge_place(edge: Any) -> tuple[float, ...]:
    """The middle of an edge and its length."""
    from OCP.BRep import BRep_Tool
    from OCP.TopExp import TopExp

    # A pole of a sphere has no curve, only its vertex.
    if BRep_Tool.Degenerated_s(edge):
        return (*vertex_place(TopExp.FirstVertex_s(edge)), 0.0)
    return _line_place(edge)


def _line_place(shape: Any) -> tuple[float, ...]:
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    props = GProp_GProps()
    BRepGProp.LinearProperties_s(shape, props)
    return (*_xyz(props.CentreOfMass()), props.Mass())


def vertex_place(vertex: Any) -> tuple[float, ...]:
    from OCP.BRep import BRep_Tool

    return _xyz(BRep_Tool.Pnt_s(vertex))


def _xyz(p: Any) -> tuple[float, ...]:
    return p.X(), p.Y(), p.Z()


# ---------------------------------------------------------------------------
# Edges: which way they run, and where they end
# ---------------------------------------------------------------------------


def runs_backwards(edge: Any) -> bool:
    """Which way an edge runs is up to OCCT too; here it's from its first end by place. A loop's way is always the same."""
    from OCP.BRep import BRep_Tool
    from OCP.BRepAdaptor import BRepAdaptor_Curve

    if BRep_Tool.Degenerated_s(edge):
        return False
    curve = BRepAdaptor_Curve(edge)
    return before(_xyz(curve.Value(curve.LastParameter())), _xyz(curve.Value(curve.FirstParameter())))


def _turned(edge: Any) -> Any:
    """The same edge with its curves running the other way, or as it was if they can't be turned together."""
    from OCP.BRep import BRep_Builder, BRep_Tool
    from OCP.TopAbs import TopAbs_REVERSED
    from OCP.TopoDS import TopoDS_Edge

    ends = _children(edge)
    curves = _listed(edge.TShape().Curves())
    solid = [c for c in curves if c.IsCurve3D() and c.Curve3D() is not None]
    flat = [c for c in curves if c.IsCurveOnSurface()]
    if len(ends) != 2 or len(solid) != 1 or not solid[0].Location().IsIdentity():
        return edge
    curve = solid[0].Curve3D()
    # A point at t is at turn - t on the turned curve, and the curves on the faces have to agree with it.
    first, last = BRep_Tool.Range_s(edge)
    turn = curve.ReversedParameter(0.0)
    if curve.IsPeriodic():  # booleans go wrong with an arc that doesn't start in the first round
        turn += last - turn + (turn - last) % curve.Period()
    turned = [[_turned_flat(p, turn) for p in ([c.PCurve2(), c.PCurve()] if c.IsCurveOnClosedSurface() else [c.PCurve()])] for c in flat]
    if any(p is None for sides in turned for p in sides):
        return edge
    build, out = BRep_Builder(), TopoDS_Edge()
    tolerance = BRep_Tool.Tolerance_s(edge)
    build.MakeEdge(out, curve.Reversed(), tolerance)
    for c, sides in zip(flat, turned):  # a seam has a curve for each side, and turning the edge swaps them
        build.UpdateEdge(out, *sides, c.Surface(), c.Location(), tolerance)
    for c in curves:
        if c.IsRegularity():  # how smoothly its two faces meet
            build.Continuity(out, c.Surface(), c.Surface2(), c.Location(), c.Location2(), c.Continuity())
    build.Range(out, turn - last, turn - first)
    build.SameRange(out, BRep_Tool.SameRange_s(edge))
    build.SameParameter(out, BRep_Tool.SameParameter_s(edge))
    for end in ends:
        build.Add(out, downcast(end.Reversed()))
    return downcast(out.Oriented(TopAbs_REVERSED))


def _turned_flat(curve: Any, turn: float) -> Any | None:
    from OCP.Geom2d import Geom2d_BSplineCurve, Geom2d_Line, Geom2d_TrimmedCurve
    from OCP.gp import gp_Vec2d

    if isinstance(curve, Geom2d_TrimmedCurve):  # the edge has the range
        return _turned_flat(curve.BasisCurve(), turn)
    out = curve.Reversed()
    off = turn - curve.ReversedParameter(0.0)
    if isinstance(curve, Geom2d_Line):
        out.Translate(gp_Vec2d(curve.Direction()).Multiplied(turn))
    elif isinstance(curve, Geom2d_BSplineCurve) and not curve.IsPeriodic():
        # Each knot has to stay between its neighbours, so the one in front moves first.
        for i in sorted(range(1, out.NbKnots() + 1), reverse=off > 0):
            out.SetKnot(i, out.Knot(i) + off)
    elif abs(off - (round(off / curve.Period()) * curve.Period() if curve.IsPeriodic() else 0.0)) > 1e-9:
        return None
    return out


def _joined(shape: Any) -> Any:
    """The shape with arcs in one piece that OCCT cut in two. Where two round faces meet, it starts the ellipse at either end
    of its long axis, whichever comes, and cuts an arc that passes there."""
    from OCP.BRepTools import BRepTools_ReShape
    from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_VERTEX
    from OCP.TopExp import TopExp
    from OCP.collections import IndexedDataMap_TopoDS_Shape_List_TopoDS_Shape_TopTools_ShapeMapHasher as Ancestors

    faces_at, edges_at = Ancestors(), Ancestors()
    TopExp.MapShapesAndUniqueAncestors_s(shape, TopAbs_EDGE, TopAbs_FACE, faces_at)
    TopExp.MapShapesAndUniqueAncestors_s(shape, TopAbs_VERTEX, TopAbs_EDGE, edges_at)
    change = BRepTools_ReShape()
    done: list[Any] = []
    for i in range(1, edges_at.Extent() + 1):
        edges = [downcast(e) for e in _listed(edges_at.FindFromIndex(i))]
        if len(edges) != 2 or any(e.IsSame(d) for e in edges for d in done):
            continue
        a, b = edges
        faces = [downcast(f) for f in _listed(faces_at.FindFromKey(a))]
        others = _listed(faces_at.FindFromKey(b))
        if len(faces) != 2 or len(others) != 2 or not all(any(f.IsSame(o) for o in others) for f in faces):
            continue
        joined = _join(a, b, edges_at.FindKey(i), faces)
        if joined is not None:
            change.Replace(_forward(a), joined)
            change.Remove(b)
            done += edges
    return downcast(change.Apply(shape)) if done else shape


def _join(a: Any, b: Any, middle: Any, faces: list[Any]) -> Any | None:
    """Two arcs of one ellipse or circle that meet in the middle as one edge of these faces."""
    from OCP.BRep import BRep_Builder, BRep_Tool
    from OCP.BRepAdaptor import BRepAdaptor_Curve
    from OCP.ElCLib import ElCLib
    from OCP.GeomAbs import GeomAbs_Circle, GeomAbs_Ellipse
    from OCP.ShapeFix import ShapeFix_Edge
    from OCP.TopAbs import TopAbs_FORWARD, TopAbs_REVERSED
    from OCP.TopoDS import TopoDS_Edge

    a, b = _forward(a), _forward(b)
    ends = [[v for v in _vertices(e) if not v.IsSame(middle)] for e in (a, b)]
    if any(len(far) != 1 for far in ends) or ends[0][0].IsSame(ends[1][0]):
        return None
    arcs = []
    for e in (a, b):
        curve = BRepAdaptor_Curve(e)
        if curve.GetType() == GeomAbs_Ellipse:
            arcs.append((curve.Ellipse(), curve.Ellipse().MajorRadius(), curve.Ellipse().MinorRadius()))
        elif curve.GetType() == GeomAbs_Circle:
            arcs.append((curve.Circle(), curve.Circle().Radius(), curve.Circle().Radius()))
        else:
            return None
    (one, *radii), (two, *others) = arcs

    def along(u: Any, v: Any) -> bool:
        return abs(abs(u.Direction().Dot(v.Direction())) - 1) < 1e-9

    if (
        any(abs(r - o) > NEAR for r, o in zip(radii, others))
        or one.Location().Distance(two.Location()) > NEAR
        or not along(one.Axis(), two.Axis())
        or (radii[0] - radii[1] > NEAR and not along(one.XAxis(), two.XAxis()))
    ):
        return None
    curve = BRepAdaptor_Curve(a)
    first, last = curve.FirstParameter(), curve.LastParameter()
    start, end = ends[0][0], ends[1][0]
    from_start = curve.Value(first).Distance(BRep_Tool.Pnt_s(start)) < curve.Value(last).Distance(BRep_Tool.Pnt_s(start))
    at = ElCLib.Parameter_s(one, BRep_Tool.Pnt_s(end))
    if from_start:
        last = first + (at - first) % math.tau
    else:
        first = last - (last - at) % math.tau
        start, end = end, start
    first, last = first % math.tau, last - first + first % math.tau  # as in _turned
    build, out = BRep_Builder(), TopoDS_Edge()
    tolerance = max(BRep_Tool.Tolerance_s(a), BRep_Tool.Tolerance_s(b))
    build.MakeEdge(out, BRep_Tool.Curve_s(a, 0.0, 0.0), tolerance)
    build.Add(out, downcast(start.Oriented(TopAbs_FORWARD)))
    build.Add(out, downcast(end.Oriented(TopAbs_REVERSED)))
    build.Range(out, first, last)
    fix = ShapeFix_Edge()
    for face in faces:
        fix.FixAddPCurve(out, face, False, tolerance)
    fix.FixSameParameter(out)
    return out


# ---------------------------------------------------------------------------
# What a shape holds
# ---------------------------------------------------------------------------


def _listed(items: Any) -> list[Any]:
    """What an OCCT list holds. Going through one the Python way takes OCP over a millisecond each time."""
    rest, out = type(items)(items), []
    while not rest.IsEmpty():
        out.append(rest.First())
        rest.RemoveFirst()
    return out


def _children(shape: Any) -> list[Any]:
    """As the shape holds them: turned and placed relative to it."""
    from OCP.TopoDS import TopoDS_Iterator

    out, it = [], TopoDS_Iterator(shape, False, False)
    while it.More():
        out.append(downcast(it.Value()))
        it.Next()
    return out


def _vertices(edge: Any) -> list[Any]:
    from OCP.TopoDS import TopoDS_Iterator

    out, it = [], TopoDS_Iterator(edge)
    while it.More():
        out.append(downcast(it.Value()))
        it.Next()
    return out


def _filled(like: Any, children: list[Any]) -> Any:
    """A copy of like that holds these children instead of its own."""
    from OCP.BRep import BRep_Builder

    out = downcast(like.EmptyCopied())
    bare = _unplaced(out)  # adding to a turned or placed shape would undo that on the child
    for child in children:
        BRep_Builder().Add(bare, child)
    out.Closed(like.Closed())
    return out


def _forward(shape: Any) -> Any:
    from OCP.TopAbs import TopAbs_FORWARD

    return downcast(shape.Oriented(TopAbs_FORWARD))


def _unplaced(shape: Any) -> Any:
    from OCP.TopLoc import TopLoc_Location

    return _forward(shape.Located(TopLoc_Location()))
