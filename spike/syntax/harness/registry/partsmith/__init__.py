"""Syntax `registry`: part() registers parts; assembly.add() places instances; assembly.join() declares joints."""

from __future__ import annotations

from typing import Any

from common import ApiError, Design, Instance, Joint, PartDef, as_shape, check_down, check_kind, clearance, param, to_location

__all__ = ["param", "clearance", "part", "assembly"]

_parts: list[PartDef] = []


def part(name: str, shape: Any, *, print_down: str = "-Z", material: str | None = None) -> PartDef:
    """Register a printed part. print_down: the part's local axis that faces the plate when printing."""
    if any(p.name == name for p in _parts):
        raise ApiError(f"part name {name!r} is used twice")
    p = PartDef(name, as_shape(shape, f"part({name!r})"), check_down(print_down, f"part({name!r})"), material)
    _parts.append(p)
    return p


class _Assembly:
    def __init__(self) -> None:
        self.instances: list[Instance] = []
        self.joints: list[Joint] = []

    def add(self, part: PartDef, at: Any = None, *, name: str | None = None) -> Instance:
        """Place one instance of a part. at: Pos(...) / Pos(...) * Rot(...) / (x, y, z). Returns the instance."""
        if not isinstance(part, PartDef):
            raise ApiError(f"assembly.add(): expected a part returned by part(...), got {type(part).__name__}")
        n = sum(1 for i in self.instances if i.part is part) + 1
        inst = Instance(part, to_location(at, f"assembly.add({part.name!r})"), name or f"{part.name} #{n}")
        if any(i.name == inst.name for i in self.instances):
            raise ApiError(f"instance name {inst.name!r} is used twice")
        self.instances.append(inst)
        return inst

    def join(self, a: Instance, b: Instance, kind: str) -> None:
        """Declare how two instances connect: press, snug, sliding, loose, glue or screw."""
        for x in (a, b):
            if not isinstance(x, Instance):
                raise ApiError("assembly.join(): pass the instances returned by assembly.add(...), not parts")
        self.joints.append(Joint(a, b, check_kind(kind)))


assembly = _Assembly()


def _collect() -> Design:
    from build123d import Location

    notes: list[str] = []
    instances = list(assembly.instances)
    if not instances:
        instances = [Instance(p, Location(), p.name) for p in _parts]
        if _parts:
            notes.append("No assembly.add() calls: every part counts once, where it was modeled.")
    else:
        unused = [p.name for p in _parts if not any(i.part is p for i in instances)]
        if unused:
            notes.append(f"Parts never added to the assembly (not printed): {', '.join(unused)}")
    # Fix up names: a part added once doesn't need "#1".
    for p in _parts:
        mine = [i for i in instances if i.part is p]
        if len(mine) == 1 and mine[0].name == f"{p.name} #1":
            mine[0].name = p.name
    return Design([p for p in _parts if any(i.part is p for i in instances)], instances, list(assembly.joints), notes)
