"""Normalize a model script's output into parts, instances and joints.

A script defines model() returning infill.Assembly (or one infill.Part). Everything
downstream (checks, plates, meshes) sees only the normalized Design.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import infill


@dataclass(eq=False)
class BuiltPart:
    name: str
    color: str | None
    shape: Any  # as modeled
    print_down: str = "-Z"
    spares: int = 0
    material: str | None = None
    where: tuple[str, int] | None = None
    kind: str = "printed"  # "reference" (infill.ReferencePart): in the assembly and its checks, never printed
    digest: str | None = None  # of its exact geometry (build.geometry_digest fills it in); read it through reuse.geometry

    @property
    def printed(self) -> bool:
        return self.kind == "printed"

    @property
    def reference(self) -> bool:
        return self.kind == "reference"


@dataclass(eq=False)
class BuiltInstance:
    name: str
    part: BuiltPart
    location: Any  # build123d Location in assembly coordinates

    @property
    def shape(self) -> Any:
        """The part moved to its place in the assembly."""
        return self.location * self.part.shape


@dataclass(eq=False)
class BuiltJoint:
    a: BuiltInstance
    b: BuiltInstance
    kind: str
    axis: Any = None
    range: tuple[float, float] | None = None


@dataclass
class Design:
    name: str
    parts: list[BuiltPart]
    instances: list[BuiltInstance]
    joints: list[BuiltJoint]
    notes: list[str] = field(default_factory=list)  # warnings about the script's use of the API
    assembly: Any = None  # what model() returned, for query

    @property
    def printed(self) -> list[BuiltPart]:
        """The parts that get printed."""
        return [p for p in self.parts if p.printed]


class DesignError(Exception):
    """Wrong use of the model API, reported like a model error at the line that caused it."""

    def __init__(self, message: str, where: tuple[str, int] | None = None):
        super().__init__(message)
        self.where = where


def from_model(result: Any, ctx: Any) -> Design:
    """Normalize what model() returned. A single infill.ReferencePart is a model too: the thing to design around, before its mount."""
    from build123d import Location

    if isinstance(result, infill.Part):
        result = infill.Assembly(result.name, [result])
    if not isinstance(result, infill.Assembly):
        hint = ' Wrap the items: return infill.Assembly("Name", [part_a, part_b.at(...)], joints=[...]).' if isinstance(result, (list, tuple)) else ""
        raise DesignError(f"model() must return an infill.Assembly (or a single infill.Part), got {type(result).__name__}.{hint}")

    parts: list[BuiltPart] = []
    part_of: dict[int, BuiltPart] = {}
    instances: list[BuiltInstance] = []
    by_item: dict[int, BuiltInstance] = {}
    counts: dict[int, int] = {}
    explicit: set[int] = set()
    for item in result.items:
        if isinstance(item, infill.Part):
            src, loc, name = item, Location(), None
        elif isinstance(item, infill.Placed):
            src, loc, name = item.part, item.location, item.name
        else:
            raise DesignError(
                f"Assembly items must be infill.Part or infill.ReferencePart objects, or part.at(...) instances, got {type(item).__name__}.",
                result._where,
            )
        if id(item) in by_item:
            raise DesignError(f"{item!r} is listed twice in the Assembly items. Use part.at(...) once per copy.", result._where)
        if id(src) not in part_of:
            if any(p.name == src.name for p in parts):
                raise DesignError(
                    f"Two different parts are both named {src.name!r}. Names must be unique across parts and reference parts.", src._where
                )
            built = BuiltPart(src.name, src.color, src.shape, src.print_down, src.spares, src.material, src._where, kind=src.kind)
            parts.append(built)
            part_of[id(src)] = built
        counts[id(src)] = counts.get(id(src), 0) + 1
        inst = BuiltInstance(name or f"{src.name} #{counts[id(src)]}", part_of[id(src)], loc)
        if name:
            explicit.add(id(inst))
        instances.append(inst)
        by_item[id(item)] = inst
    for inst in instances:
        if id(inst) not in explicit and sum(1 for i in instances if i.part is inst.part) == 1:
            inst.name = inst.part.name
    names = [i.name for i in instances]
    dupes = sorted({n for n in names if names.count(n) > 1})
    if dupes:
        raise DesignError(f"Instance name(s) used twice: {', '.join(dupes)}. Give each copy its own name=.", result._where)

    def resolve(end: Any, joint: Any) -> BuiltInstance:
        if id(end) in by_item:
            return by_item[id(end)]
        if isinstance(end, infill.Part):
            built = part_of.get(id(end))
            mine = [i for i in instances if i.part is built] if built else []
            if len(mine) == 1:
                return mine[0]
            if not mine:
                raise DesignError(f"A joint refers to {end!r}, which isn't in the Assembly items.", joint._where)
            raise DesignError(
                f"A joint refers to {end!r}, which has {len(mine)} instances. Pass the specific part.at(...) instance.",
                joint._where,
            )
        if isinstance(end, infill.Placed):
            raise DesignError(f"A joint refers to an instance of {end.part.name!r} that isn't in the Assembly items.", joint._where)
        raise DesignError(f"Joint ends must be items of the Assembly, got {end!r}.", joint._where)

    joints: list[BuiltJoint] = []
    for j in result.joints:
        if not isinstance(j, infill.Joint):
            raise DesignError(f"Assembly joints must be infill.Joint(...), got {type(j).__name__}.", result._where)
        a, b = resolve(j.a, j), resolve(j.b, j)
        if a is b:
            raise DesignError(f"A joint connects {a.name} to itself.", j._where)
        joints.append(BuiltJoint(a, b, j.kind, j.axis, j.range))

    notes: list[str] = []
    for p in ctx.created_parts:
        if id(p) not in part_of:
            lost = "so it won't be printed" if p.kind == "printed" else "so nothing is checked against it"
            notes.append(f"{p!r} was created{_at(p)} but never put in the Assembly, {lost}.")
    stray = [p for p in ctx.created_placed if id(p) not in by_item]
    if stray:
        names_ = ", ".join(sorted({p.name or p.part.name for p in stray}))
        lost = "they won't be printed" if any(p.part.kind == "printed" for p in stray) else "nothing is checked against them"
        notes.append(f"{len(stray)} instance(s) created with .at() but not put in the Assembly ({names_}); {lost}.")
    return Design(result.name, parts, instances, joints, notes, assembly=result)


def _at(obj: Any) -> str:
    where = getattr(obj, "_where", None)
    return f" (line {where[1]})" if where else ""
