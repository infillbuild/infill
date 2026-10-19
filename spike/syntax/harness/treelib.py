"""Shared implementation of the `tree` and `plan` syntaxes: model() returns an Assembly tree."""

from __future__ import annotations

from typing import Any

from common import ApiError, Design, Instance, PartDef, as_shape, check_down, check_kind, to_location
from common import Joint as _JointRecord


def make_api(orientation_in_code: bool):
    class Part:
        """A printed part. Use it directly in an Assembly (one instance, where it was modeled) or via part.at(...)."""

        def __init__(self, name: str, shape: Any, *, material: str | None = None, **kwargs: Any) -> None:
            down = "-Z"
            if "print_down" in kwargs:
                if not orientation_in_code:
                    raise ApiError(f"Part({name!r}): print orientation lives in plan.toml, not in code")
                down = check_down(kwargs.pop("print_down"), f"Part({name!r})")
            if kwargs:
                raise ApiError(f"Part({name!r}): unknown argument(s) {', '.join(kwargs)}")
            self._def = PartDef(name, as_shape(shape, f"Part({name!r})"), down, material, 0, "code" if orientation_in_code else "plan")

        @property
        def name(self) -> str:
            return self._def.name

        def at(self, at: Any = None, *, name: str | None = None) -> "Placed":
            """An instance of this part at a placement: Pos(...), Pos(...) * Rot(...), or (x, y, z)."""
            return Placed(self, to_location(at, f"{self.name}.at()"), name)

        def __repr__(self) -> str:
            return f"Part({self.name!r})"

    class Placed:
        def __init__(self, part: Part, location: Any, name: str | None) -> None:
            self.part = part
            self.location = location
            self.name = name

        def __repr__(self) -> str:
            return f"{self.part.name}.at(...)"

    class Joint:
        """How two items of the assembly connect: press, snug, sliding, loose, glue or screw."""

        def __init__(self, a: Any, b: Any, kind: str) -> None:
            self.a, self.b, self.kind = a, b, check_kind(kind)

    class Assembly:
        """The finished object: a list of parts (placed where modeled) and part.at(...) instances, plus joints."""

        def __init__(self, name: str, items: list[Any], joints: list[Any] = ()) -> None:  # type: ignore[assignment]
            self.name = name
            self.items = list(items)
            self.joints = list(joints)

    def to_design(result: Any) -> Design:
        from build123d import Location

        if isinstance(result, Part):
            result = Assembly(result.name, [result])
        if not isinstance(result, Assembly):
            raise ApiError(f"model() must return an Assembly (or a single Part), got {type(result).__name__}")
        instances: list[Instance] = []
        by_item: dict[int, Instance] = {}
        counts: dict[int, int] = {}
        for item in result.items:
            if isinstance(item, Part):
                part, loc, name = item, Location(), None
            elif isinstance(item, Placed):
                part, loc, name = item.part, item.location, item.name
            else:
                raise ApiError(f"Assembly items must be Parts or part.at(...) instances, got {type(item).__name__}")
            counts[id(part)] = counts.get(id(part), 0) + 1
            inst = Instance(part._def, loc, name or f"{part.name} #{counts[id(part)]}")
            instances.append(inst)
            by_item[id(item)] = inst
        for inst in instances:
            same = [i for i in instances if i.part is inst.part]
            if len(same) == 1 and inst.name == f"{inst.part.name} #1":
                inst.name = inst.part.name
        names = [i.name for i in instances]
        dupes = {n for n in names if names.count(n) > 1}
        if dupes:
            raise ApiError(f"instance name(s) used twice: {', '.join(sorted(dupes))}")

        def resolve(x: Any) -> Instance:
            if id(x) in by_item:
                return by_item[id(x)]
            if isinstance(x, Part):
                mine = [i for i in instances if i.part is x._def]
                if len(mine) == 1:
                    return mine[0]
                raise ApiError(f"Joint refers to Part {x.name!r}, which has {len(mine)} instances; pass the specific part.at(...) instance")
            raise ApiError(f"Joint ends must be items of the Assembly (a Part or a part.at(...) instance), got {x!r}")

        joints = []
        for j in result.joints:
            if not isinstance(j, Joint):
                raise ApiError(f"Assembly joints must be Joint(a, b, kind), got {type(j).__name__}")
            joints.append(_JointRecord(resolve(j.a), resolve(j.b), j.kind))
        parts: list[PartDef] = []
        for inst in instances:
            if inst.part not in parts:
                parts.append(inst.part)
        return Design(parts, instances, joints)

    return Part, Placed, Joint, Assembly, to_design
