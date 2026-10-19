"""The recommended syntax (round 2): `import partsmith as ps`; model() returns ps.Assembly.

Differences from round 1's `tree`: namespaced (no shadowing of build123d's Part/Joint), spares on Part,
instances can be named without a placement, `rest` and `hinge` joints, and warnings for parts or
instances that were created but never put in the assembly. `aliases=True` also accepts words for
print_down ("upside_down", "on_back", ...).
"""

from __future__ import annotations

from typing import Any

from common import ApiError, Design, Instance, PartDef, as_shape, to_location
from common import Joint as _JointRecord

AXES = ("-Z", "+Z", "-X", "+X", "-Y", "+Y")
WORDS = {"as_modeled": "-Z", "upside_down": "+Z", "on_front": "-Y", "on_back": "+Y", "on_left": "-X", "on_right": "+X"}
KINDS = ("press", "snug", "sliding", "loose", "glue", "screw", "rest", "hinge")


def make_api(aliases: bool):
    created_parts: list[Any] = []
    created_placed: list[Any] = []

    def check_down(value: Any, what: str) -> str:
        if value in AXES:
            return value
        if aliases and value in WORDS:
            return WORDS[value]
        allowed = ", ".join(f'"{w}"' for w in WORDS) + " (or an axis: " + ", ".join(AXES) + ")" if aliases else ", ".join(f'"{a}"' for a in AXES)
        raise ApiError(f"{what}: print_down must be one of {allowed}; got {value!r}")

    class Part:
        """One printed object: geometry, how it lies on the plate, and spares (extra printed copies)."""

        def __init__(self, name: str, shape: Any, *, print_down: str = "-Z", spares: int = 0, material: str | None = None) -> None:
            if not isinstance(spares, int) or spares < 0:
                raise ApiError(f"ps.Part({name!r}): spares must be a whole number ≥ 0")
            self._def = PartDef(name, as_shape(shape, f"ps.Part({name!r})"), check_down(print_down, f"ps.Part({name!r})"), material, spares)
            created_parts.append(self)

        @property
        def name(self) -> str:
            return self._def.name

        def at(self, placement: Any = None, *, name: str | None = None) -> "Placed":
            """One instance in the assembly. placement: Pos(...), Rot(...), Pos(...) * Rot(...), (x, y, z), or nothing."""
            p = Placed(self, to_location(placement, f"{self.name}.at()"), name)
            created_placed.append(p)
            return p

        def __repr__(self) -> str:
            return f"ps.Part({self.name!r})"

    class Placed:
        def __init__(self, part: Part, location: Any, name: str | None) -> None:
            self.part, self.location, self.name = part, location, name

        def __repr__(self) -> str:
            return f"{self.part.name}.at(...)"

    class Joint:
        """How two items connect. hinge: axis=Axis(origin, direction) in assembly coordinates, range=(from°, to°); a swings about it."""

        def __init__(self, a: Any, b: Any, kind: str, *, axis: Any = None, range: tuple[float, float] | None = None) -> None:  # noqa: A002
            if kind not in KINDS:
                raise ApiError(f"ps.Joint kind must be one of {', '.join(KINDS)}; got {kind!r}")
            if kind == "hinge":
                from build123d import Axis

                if not isinstance(axis, Axis):
                    raise ApiError("ps.Joint(..., 'hinge') needs axis=Axis((x, y, z), (dx, dy, dz)) in assembly coordinates")
                if not (isinstance(range, (tuple, list)) and len(range) == 2 and all(isinstance(v, (int, float)) for v in range)):
                    raise ApiError("ps.Joint(..., 'hinge') needs range=(from_degrees, to_degrees)")
            elif axis is not None or range is not None:
                raise ApiError(f"ps.Joint(..., {kind!r}): axis and range only apply to 'hinge'")
            self.a, self.b, self.kind, self.axis, self.range = a, b, kind, axis, range

    class Assembly:
        """The finished object: Parts (one instance where modeled) and part.at(...) instances, plus joints."""

        def __init__(self, name: str, items: list[Any], joints: list[Any] = ()) -> None:  # type: ignore[assignment]
            self.name, self.items, self.joints = name, list(items), list(joints)

    def to_design(result: Any) -> Design:
        from build123d import Location

        if isinstance(result, Part):
            result = Assembly(result.name, [result])
        if not isinstance(result, Assembly):
            raise ApiError(f"model() must return a ps.Assembly (or a single ps.Part), got {type(result).__name__}")
        instances: list[Instance] = []
        by_item: dict[int, Instance] = {}
        counts: dict[int, int] = {}
        for item in result.items:
            if isinstance(item, Part):
                part, loc, name = item, Location(), None
            elif isinstance(item, Placed):
                part, loc, name = item.part, item.location, item.name
            else:
                raise ApiError(f"Assembly items must be ps.Part or part.at(...) instances, got {type(item).__name__}")
            counts[id(part)] = counts.get(id(part), 0) + 1
            inst = Instance(part._def, loc, name or f"{part.name} #{counts[id(part)]}")
            instances.append(inst)
            by_item[id(item)] = inst
        for inst in instances:
            if sum(1 for i in instances if i.part is inst.part) == 1 and inst.name == f"{inst.part.name} #1":
                inst.name = inst.part.name
        names = [i.name for i in instances]
        dupes = sorted({n for n in names if names.count(n) > 1})
        if dupes:
            raise ApiError(f"instance name(s) used twice: {', '.join(dupes)}")

        def resolve(x: Any) -> Instance:
            if id(x) in by_item:
                return by_item[id(x)]
            if isinstance(x, Part):
                mine = [i for i in instances if i.part is x._def]
                if len(mine) == 1:
                    return mine[0]
                raise ApiError(f"Joint refers to ps.Part {x.name!r}, which has {len(mine)} instances in the assembly; pass the specific part.at(...) instance")
            if isinstance(x, Placed):
                raise ApiError(f"Joint refers to an instance of {x.part.name!r} that isn't in the Assembly items")
            raise ApiError(f"Joint ends must be items of the Assembly, got {x!r}")

        joints = []
        for j in result.joints:
            if not isinstance(j, Joint):
                raise ApiError(f"Assembly joints must be ps.Joint(...), got {type(j).__name__}")
            rec = _JointRecord(resolve(j.a), resolve(j.b), j.kind)
            rec.axis, rec.range = j.axis, j.range  # type: ignore[attr-defined]
            joints.append(rec)

        notes: list[str] = []
        used_parts = {id(i.part) for i in instances}
        for p in created_parts:
            if id(p._def) not in used_parts:
                notes.append(f"ps.Part {p.name!r} was created but never put in the Assembly, so it won't be printed.")
        listed = {id(item) for item in result.items}
        stray = [p for p in created_placed if id(p) not in listed]
        if stray:
            names_ = ", ".join(sorted({p.name or p.part.name for p in stray}))
            notes.append(f"{len(stray)} instance(s) created with .at() but not put in the Assembly ({names_}); they won't be printed.")
        parts: list[PartDef] = []
        for inst in instances:
            if inst.part not in parts:
                parts.append(inst.part)
        return Design(parts, instances, joints, notes)

    return Part, Joint, Assembly, to_design
