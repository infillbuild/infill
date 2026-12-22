"""Describe picked faces, edges and vertices, and find them again after a rebuild.

Entity ids (indices into part.faces() / .edges() / .vertices()) change whenever the
model changes, so links store descriptions instead: geometry type, position, size,
orientation, a readable label and a selector the agent can run in query. match()
scores the entities of a newer build against such a description.
"""

from __future__ import annotations

import json
import math
from typing import Any

from build123d import Axis, CenterOf, GeomType, Vector

from infill_worker.tessellate import triangulate

LISTS = {"face": "faces", "edge": "edges", "vertex": "vertices"}

SAME_TOL = 1e-3  # mm: closer than this counts as unchanged
MATCH_LIMIT = 1.0  # score above which a candidate is no longer a plausible match
MAX_ANGLE = 20.0  # degrees: faces or axes rotated further than this don't match


def items_of(shape: Any, kind: str) -> list[Any]:
    if kind not in LISTS:
        raise ValueError(f"unknown entity kind {kind!r}")
    return getattr(shape, LISTS[kind])()


def describe(parts: dict[str, Any], refs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for ref in refs:
        shape = parts.get(ref["part"])
        if shape is None:
            raise ValueError(f"no part {ref['part']!r} in this build (parts: {', '.join(parts)})")
        items = items_of(shape, ref["kind"])
        i = int(ref["id"])
        if not 0 <= i < len(items):
            raise ValueError(f"{ref['part']} has no {ref['kind']} {i} (it has {len(items)})")
        d = describe_entity(ref["part"], ref["kind"], i, items, shape)
        if ref.get("instance"):
            d["instance"] = ref["instance"]  # entities belong to the part; the instance says which copy was picked
        out.append(d)
    return out


def match(parts: dict[str, Any], descriptors: list[dict[str, Any]], copies: set[tuple[str, str]]) -> list[dict[str, Any]]:
    """For each descriptor, the best matching entity in this build (or a 'missing' result)."""
    results = []
    for d in descriptors:
        shape = parts.get(d["part"])
        if shape is None:
            results.append(_missing(f"part {d['part']!r} no longer exists (parts: {', '.join(parts) or 'none'})"))
            continue
        if d.get("instance") and (d["part"], d["instance"]) not in copies:
            results.append(_missing(f"copy {d['instance']!r} of {d['part']!r} no longer exists"))
            continue
        items = items_of(shape, d["kind"])
        frame = _frame(shape)
        scored: list[tuple[float, int]] = []
        for i, ent in enumerate(items):
            s = _score(d, _signature(d["kind"], ent), frame)
            if s is not None:
                scored.append((s, i))
        scored.sort()
        if not scored or scored[0][0] > MATCH_LIMIT:
            results.append(_missing(f"no {d['type']} {d['kind']} like it in {d['part']} any more"))
            continue
        best, index = scored[0]
        ambiguous = len(scored) > 1 and best > 0.01 and scored[1][0] - best < 0.03
        current = describe_entity(d["part"], d["kind"], index, items, shape)
        if d.get("instance"):
            current["instance"] = d["instance"]
        same, note = _compare(d, current)
        if ambiguous:
            note += f"; {d['kind']} {scored[1][1]} matches almost as well"
        results.append({"status": "same" if same else "changed", "current": current, "note": note, "ambiguous": ambiguous})
    return results


# ---------------------------------------------------------------------------
# Descriptions
# ---------------------------------------------------------------------------


def describe_entity(part: str, kind: str, index: int, items: list[Any], shape: Any) -> dict[str, Any]:
    ent = items[index]
    bb = ent.bounding_box()
    part_bb = shape.bounding_box()
    d: dict[str, Any] = {
        "part": part,
        "kind": kind,
        "id": index,
        "bboxMin": _vec(bb.min),
        "bboxMax": _vec(bb.max),
        "size": _vec(bb.size),
        "partMin": _vec(part_bb.min),
        "partMax": _vec(part_bb.max),
    }
    selector = _selector(part, kind, ent, items)
    d["selector"] = selector
    if kind == "face":
        _describe_face(d, ent, shape, selector, part)
    elif kind == "edge":
        _describe_edge(d, ent, shape)
    else:
        p = _vec(ent.center())
        d.update(type="point", center=p, point=p, label=f"vertex at ({_fmt(p[0])}, {_fmt(p[1])}, {_fmt(p[2])})")
        d["adjacent"] = _plural(len(_ancestors(shape, ent, "vertex", "edge")), "edge")
    return d


def _describe_face(d: dict[str, Any], face: Any, shape: Any, selector: str, part: str) -> None:
    kind = _type_name(face.geom_type)
    area = float(face.area)
    point = _point_on_face(face)
    d.update(type=kind, area=round(area, 3), center=_vec(face.center(CenterOf.MASS)), point=_vec(point))
    neighbours = _neighbour_faces(shape, face)
    if neighbours:
        counts: dict[str, int] = {}
        for n in neighbours:
            counts[_type_name(n.geom_type)] = counts.get(_type_name(n.geom_type), 0) + 1
        d["adjacent"] = f"{_plural(len(neighbours), 'face')} ({', '.join(f'{c} {t}' for t, c in counts.items())})"

    size = d["size"]
    if kind == "plane":
        normal = face.normal_at(point)
        d["normal"] = _vec(normal)
        axis = _aligned_axis(normal)
        if axis is not None:
            dims = [s for i, s in enumerate(size) if i != axis]
            extent = f"{_fmt(dims[0])} × {_fmt(dims[1])} mm"
            sign = "+" if _t(normal)[axis] > 0 else "-"
            if axis == 2:
                extreme = selector.endswith(".faces().sort_by(Axis.Z)[-1]" if sign == "+" else ".faces().sort_by(Axis.Z)[0]")
                name = ("top" if sign == "+" else "bottom") if extreme else ("upward" if sign == "+" else "downward")
            else:
                name = "side"
            d["label"] = f"{name} face (planar, {sign}{'XYZ'[axis]}, {extent})"
        else:
            d["label"] = f"sloped face (planar, normal {_dir(normal)}, {_fmt(area)} mm²)"
        return

    surf = _surface(face)
    if kind in ("cylinder", "cone") and surf is not None:
        geom = surf.Cylinder() if kind == "cylinder" else surf.Cone()
        ax = geom.Axis()
        axis_dir = Vector(ax.Direction().X(), ax.Direction().Y(), ax.Direction().Z())
        origin = Vector(ax.Location().X(), ax.Location().Y(), ax.Location().Z())
        d["axis"] = _vec(axis_dir)
        span = surf.LastUParameter() - surf.FirstUParameter()
        full = span > 2 * math.pi - 1e-6
        radial = point - origin
        radial = radial - axis_dir * radial.dot(axis_dir)
        concave = radial.length > 1e-9 and face.normal_at(point).dot(radial) < 0
        d["concave"] = bool(concave)
        if kind == "cylinder":
            r = float(geom.Radius())
            d["radius"] = round(r, 4)
            along = area / (span * r) if r > 0 and span > 0 else 0.0
            if full and concave:
                d["label"] = f"hole Ø{_fmt(2 * r)} mm (axis {_axis(axis_dir)}, {_fmt(along)} mm deep)"
            elif full:
                d["label"] = f"cylinder Ø{_fmt(2 * r)} mm (axis {_axis(axis_dir)}, {_fmt(along)} mm long)"
            else:
                shape_word = "concave" if concave else "rounded"
                d["label"] = f"{shape_word} face (cylindrical, r {_fmt(r)} mm, {_fmt(math.degrees(span))}°, axis {_axis(axis_dir)})"
        else:
            half = math.degrees(float(geom.SemiAngle()))
            d["label"] = f"conical face ({'countersink, ' if concave else ''}axis {_axis(axis_dir)}, {_fmt(abs(half))}° half-angle, {_fmt(area)} mm²)"
        return

    if kind == "sphere" and surf is not None:
        r = float(surf.Sphere().Radius())
        d["radius"] = round(r, 4)
        d["label"] = f"spherical face (r {_fmt(r)} mm, {_fmt(area)} mm²)"
        return
    if kind == "torus" and surf is not None:
        tor = surf.Torus()
        d["radius"] = round(float(tor.MinorRadius()), 4)
        d["label"] = f"toroidal face (r {_fmt(tor.MinorRadius())} mm around r {_fmt(tor.MajorRadius())} mm, {_fmt(area)} mm²)"
        return
    d["label"] = f"freeform face ({kind}, {_fmt(area)} mm²)"


def _describe_edge(d: dict[str, Any], edge: Any, shape: Any) -> None:
    kind = _type_name(edge.geom_type)
    length = float(edge.length)
    d.update(type=kind, length=round(length, 4), center=_vec(edge.center(CenterOf.MASS)), point=_vec(edge.position_at(0.5)))
    faces = _ancestors(shape, edge, "edge", "face")
    if faces:
        d["adjacent"] = f"between {_plural(len(faces), 'face')} ({', '.join(_type_name(f.geom_type) for f in faces)})"
    if kind == "line":
        direction = (edge.position_at(1) - edge.position_at(0)).normalized()
        d["axis"] = _vec(direction)
        d["label"] = f"straight edge ({_fmt(length)} mm, along {_axis(direction)})"
        return
    if kind == "circle":
        r = float(edge.radius)
        d["radius"] = round(r, 4)
        center = edge.arc_center
        d["center"] = _vec(center)
        try:
            from OCP.BRepAdaptor import BRepAdaptor_Curve

            dirn = BRepAdaptor_Curve(edge.wrapped).Circle().Axis().Direction()
            axis = Vector(dirn.X(), dirn.Y(), dirn.Z())
            d["axis"] = _vec(axis)
            where = f"axis {_axis(axis)}"
        except Exception:  # noqa: BLE001
            where = "circular"
        if r > 0 and length > 2 * math.pi * r * (1 - 1e-6):
            d["label"] = f"circle Ø{_fmt(2 * r)} mm ({where}, center ({_fmt(center.X)}, {_fmt(center.Y)}, {_fmt(center.Z)}))"
        else:
            d["label"] = f"arc r {_fmt(r)} mm ({_fmt(math.degrees(length / r)) if r else '?'}°, {where})"
        return
    d["label"] = f"{kind} edge ({_fmt(length)} mm)"


# ---------------------------------------------------------------------------
# Selector hints
# ---------------------------------------------------------------------------


def _selector(part: str, kind: str, ent: Any, items: list[Any]) -> str:
    """The simplest expression (for query) that selects exactly this entity."""
    base = f"parts[{json.dumps(part)}].{LISTS[kind]}()"
    filters: list[tuple[str, list[Any]]] = [("", items)]
    if kind != "vertex":
        gt = ent.geom_type
        same_type = [i for i in items if i.geom_type == gt]
        if len(same_type) < len(items):
            filters.append((f".filter_by(GeomType.{gt.name})", same_type))
    for expr, subset in filters:
        if len(subset) == 1 and expr:
            return f"{base}{expr}[0]"
        for axis_name in ("Z", "X", "Y"):
            ordered = sorted(subset, key=lambda o, a=axis_name: getattr(o.center(), a))
            for pos in (-1, 0):
                if not ordered[pos].wrapped.IsSame(ent.wrapped):
                    continue
                neighbour = None if len(ordered) == 1 else ordered[-2] if pos == -1 else ordered[1]
                if neighbour is None or abs(getattr(neighbour.center(), axis_name) - getattr(ent.center(), axis_name)) > 1e-4:
                    return f"{base}{expr}.sort_by(Axis.{axis_name})[{pos}]"
    c = ent.center()
    nearest = sorted(items, key=lambda o: (o.center() - c).length)
    if len(nearest) < 2 or (nearest[1].center() - c).length > 1e-4:
        return f"min({base}, key=lambda e: (e.center() - Vector({_fmt(c.X)}, {_fmt(c.Y)}, {_fmt(c.Z)})).length)"
    index = next(i for i, o in enumerate(items) if o.wrapped.IsSame(ent.wrapped))
    return f"{base}[{index}]"


# ---------------------------------------------------------------------------
# Matching
# ---------------------------------------------------------------------------


def _signature(kind: str, ent: Any) -> dict[str, Any]:
    """The cheap subset of a description that matching compares."""
    s: dict[str, Any] = {"type": "point" if kind == "vertex" else _type_name(ent.geom_type)}
    if kind == "vertex":
        s["center"] = ent.center()
        return s
    s["center"] = ent.center(CenterOf.MASS)
    if kind == "face":
        s["size"] = float(ent.area)
        if s["type"] == "plane":
            s["normal"] = ent.normal_at(ent.center())
        elif s["type"] in ("cylinder", "cone", "sphere", "torus"):
            surf = _surface(ent)
            if surf is not None and s["type"] in ("cylinder", "cone"):
                geom = surf.Cylinder() if s["type"] == "cylinder" else surf.Cone()
                dirn = geom.Axis().Direction()
                s["axis"] = Vector(dirn.X(), dirn.Y(), dirn.Z())
                if s["type"] == "cylinder":
                    s["radius"] = float(geom.Radius())
    else:
        s["size"] = float(ent.length)
        if s["type"] == "circle":
            s["radius"] = float(ent.radius)
            s["center"] = ent.arc_center
        elif s["type"] == "line":
            s["axis"] = (ent.position_at(1) - ent.position_at(0)).normalized()
    return s


def _frame(shape: Any) -> tuple[Vector, Vector, float]:
    """The part's bounding box (min corner, size) and diagonal, to compare positions in."""
    bb = shape.bounding_box()
    size = Vector(max(bb.size.X, 1e-6), max(bb.size.Y, 1e-6), max(bb.size.Z, 1e-6))
    return bb.min, size, max(_diag(shape), 1.0)


def _offset(center: Vector, old: dict[str, Any], frame: tuple[Vector, Vector, float]) -> float:
    """How far an entity moved, as a fraction of the part's size: in absolute terms, or relative to the
    part's bounding box, whichever is smaller. A parametric resize moves most faces in absolute terms but
    keeps them where they are relative to the part (the top face stays on top)."""
    lo, size, diag = frame
    absolute = (Vector(*old["center"]) - center).length / diag
    if "partMin" not in old:
        return absolute
    old_lo, old_hi = Vector(*old["partMin"]), Vector(*old["partMax"])
    old_size = old_hi - old_lo
    rel = 0.0
    for a in "XYZ":
        o = (getattr(Vector(*old["center"]), a) - getattr(old_lo, a)) / max(getattr(old_size, a), 1e-6)
        n = (getattr(center, a) - getattr(lo, a)) / getattr(size, a)
        # Thin axes (a flat plate's Z) say little about position; weigh them by how much of the part they span.
        weight = min(getattr(size, a), getattr(old_size, a)) / diag
        rel += (weight * (o - n)) ** 2
    return min(absolute, math.sqrt(rel))


def _score(d: dict[str, Any], s: dict[str, Any], frame: tuple[Vector, Vector, float]) -> float | None:
    if d["type"] != s["type"]:
        return None
    score = 0.0
    if "normal" in d and "normal" in s:
        angle = _angle(Vector(*d["normal"]), s["normal"])
        if angle > MAX_ANGLE:
            return None
        score += 0.5 * angle / MAX_ANGLE
    if "axis" in d and "axis" in s:
        angle = min(_angle(Vector(*d["axis"]), s["axis"]), _angle(Vector(*d["axis"]), -s["axis"]))
        if angle > MAX_ANGLE:
            return None
        score += 0.5 * angle / MAX_ANGLE
    score += 5.0 * _offset(s["center"], d, frame)
    old_size = d.get("area", d.get("length"))
    if old_size and s.get("size"):
        score += 0.5 * abs(math.log(max(s["size"], 1e-9) / max(old_size, 1e-9)))
    if d.get("radius") and s.get("radius"):
        score += 0.5 * abs(math.log(s["radius"] / d["radius"]))
    return score


def _compare(old: dict[str, Any], new: dict[str, Any]) -> tuple[bool, str]:
    notes: list[str] = []
    delta = Vector(*new["center"]) - Vector(*old["center"])
    if delta.length > SAME_TOL:
        parts = [f"{'+' if v > 0 else ''}{_fmt(v)} mm in {a}" for a, v in zip("XYZ", _t(delta)) if abs(v) > SAME_TOL]
        notes.append("moved " + ", ".join(parts))
    for key, unit in (("area", "mm²"), ("length", "mm")):
        a, b = old.get(key), new.get(key)
        if a is not None and b is not None and abs(a - b) > max(SAME_TOL, 1e-4 * abs(a)):
            notes.append(f"{key} {_fmt(a)} → {_fmt(b)} {unit}")
    a, b = old.get("radius"), new.get("radius")
    if a is not None and b is not None and abs(a - b) > SAME_TOL:
        notes.append(f"Ø {_fmt(2 * a)} → {_fmt(2 * b)} mm")
    for key in ("normal", "axis"):
        if old.get(key) and new.get(key):
            angle = min(_angle(Vector(*old[key]), Vector(*new[key])), _angle(Vector(*old[key]), -Vector(*new[key])))
            if angle > 0.05:
                notes.append(f"{key} turned {_fmt(angle)}°")
    if notes:
        return False, "; ".join(notes)
    return True, "unchanged" if old["id"] == new["id"] else f"unchanged (id {old['id']} → {new['id']})"


def _missing(note: str) -> dict[str, Any]:
    return {"status": "missing", "current": None, "note": note, "ambiguous": False}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _type_name(geom_type: Any) -> str:
    return geom_type.name.lower() if isinstance(geom_type, GeomType) else str(geom_type).lower()


def _surface(face: Any) -> Any:
    try:
        from OCP.BRepAdaptor import BRepAdaptor_Surface

        return BRepAdaptor_Surface(face.wrapped, True)
    except Exception:  # noqa: BLE001
        return None


def _point_on_face(face: Any) -> Vector:
    """Centroid of the face's largest triangle: always on the face, unlike the center of mass."""
    try:
        bb = face.bounding_box()
        tol = max(math.sqrt(bb.size.X**2 + bb.size.Y**2 + bb.size.Z**2) / 100, 0.01)
        verts, tris = triangulate(face, tol, 0.5)
        best, best_area = None, -1.0
        for a, b, c in tris:
            area = (verts[b] - verts[a]).cross(verts[c] - verts[a]).length
            if area > best_area:
                best, best_area = (verts[a] + verts[b] + verts[c]) / 3, area
        if best is not None:
            return best
    except Exception:  # noqa: BLE001
        pass
    return face.center()


_maps: dict[tuple[int, str, str], tuple[Any, Any]] = {}


def _ancestors(shape: Any, ent: Any, kind: str, parent: str) -> list[Any]:
    """Faces that contain an edge, or edges that meet at a vertex."""
    from build123d.topology.kernel import list_shapes

    m = _ancestor_map(shape, kind, parent)
    if not m.Contains(ent.wrapped):
        return []
    candidates = items_of(shape, parent)
    found: list[Any] = []
    for s in list_shapes(m.FindFromKey(ent.wrapped)):
        for c in candidates:
            if c.wrapped.IsSame(s) and not any(f.wrapped.IsSame(s) for f in found):
                found.append(c)
                break
    return found


def _ancestor_map(shape: Any, kind: str, parent: str) -> Any:
    from OCP.collections import IndexedDataMap_TopoDS_Shape_List_TopoDS_Shape_TopTools_ShapeMapHasher as AncestorMap
    from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_VERTEX
    from OCP.TopExp import TopExp

    key = (id(shape), kind, parent)
    cached = _maps.get(key)
    if cached is not None and cached[0] is shape:
        return cached[1]
    topo = {"vertex": TopAbs_VERTEX, "edge": TopAbs_EDGE, "face": TopAbs_FACE}
    m = AncestorMap()
    TopExp.MapShapesAndAncestors_s(shape.wrapped, topo[kind], topo[parent], m)
    if len(_maps) > 16:
        _maps.clear()
    _maps[key] = (shape, m)
    return m


def _neighbour_faces(shape: Any, face: Any) -> list[Any]:
    found: list[Any] = []
    for edge in face.edges():
        for f in _ancestors(shape, edge, "edge", "face"):
            if not f.wrapped.IsSame(face.wrapped) and not any(g.wrapped.IsSame(f.wrapped) for g in found):
                found.append(f)
    return found


def _aligned_axis(v: Vector) -> int | None:
    t = _t(v)
    for i in range(3):
        if abs(t[i]) > 0.9999:
            return i
    return None


def _axis(v: Vector) -> str:
    i = _aligned_axis(v)
    return "XYZ"[i] if i is not None else _dir(v)


def _dir(v: Vector) -> str:
    i = _aligned_axis(v)
    if i is not None:
        return ("+" if _t(v)[i] > 0 else "-") + "XYZ"[i]
    return "(" + ", ".join(_fmt(c) for c in _t(v)) + ")"


def _angle(a: Vector, b: Vector) -> float:
    la, lb = a.length, b.length
    if la < 1e-12 or lb < 1e-12:
        return 0.0
    return math.degrees(math.acos(max(-1.0, min(1.0, a.dot(b) / (la * lb)))))


def _diag(shape: Any) -> float:
    s = shape.bounding_box().size
    return math.sqrt(s.X**2 + s.Y**2 + s.Z**2)


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def _t(v: Any) -> tuple[float, float, float]:
    return (float(v.X), float(v.Y), float(v.Z))


def _vec(v: Any) -> list[float]:
    return [_round(c) for c in _t(v)]


def _round(x: float) -> float:
    r = round(float(x), 4)
    return 0.0 if abs(r) < 1e-9 else r


def _fmt(x: float) -> str:
    r = round(float(x), 2)
    if abs(r) < 1e-9:
        r = 0.0
    return str(int(r)) if r == int(r) else f"{r:.2f}".rstrip("0")
