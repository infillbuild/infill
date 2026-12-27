"""Infill helper library, imported by model scripts.

A model script stays plain build123d. These helpers add what the app reads after a build:
parts with their print orientation, instances placed in an assembly, joints, and reference
parts (things the design fits around that aren't printed).

    from build123d import *
    import infill

    width = infill.param("width", 60, unit="mm", min=20, max=200, doc="Outer width")

    def model():
        body = infill.Part("Body", Box(width, 40, 20), print_down="-Z")
        return infill.Assembly("Box", [body])
"""

from __future__ import annotations

import sys
from dataclasses import dataclass, field
from typing import Any

from .checks import check

__all__ = ["check", "param", "profile", "clearance", "interference", "distance", "Profile", "Part", "ReferencePart", "Joint", "Assembly"]

PRINT_DOWN = ("-Z", "+Z", "-X", "+X", "-Y", "+Y")
# Words agents reach for; print_down takes axes only, but the error names the matching axis.
_WORDS = {"as_modeled": "-Z", "upside_down": "+Z", "on_front": "-Y", "on_back": "+Y", "on_left": "-X", "on_right": "+X"}
JOINT_KINDS = ("press", "snug", "sliding", "loose", "glue", "screw", "rest", "hinge")


@dataclass
class Param:
    name: str
    value: Any
    default: Any
    unit: str | None = None
    min: float | None = None
    max: float | None = None
    choices: list[Any] | None = None
    doc: str | None = None


@dataclass
class Profile:
    """Active printer profile, passed in by the app with each build."""

    name: str = "Bambu Lab P1S / P1P"
    build_volume: tuple[float, float, float] = (256.0, 256.0, 256.0)
    nozzle: float = 0.4
    layer_height: float = 0.2
    material: str = "PLA"
    clearances: dict[str, float] = field(
        default_factory=lambda: {"press": 0.0, "snug": 0.15, "sliding": 0.2, "loose": 0.3}
    )
    min_wall: float = 0.8
    max_overhang_deg: float = 45.0
    moving_bed: bool = False  # the bed carries the print front to back (Y)
    brim: bool | None = None  # always or never; None leaves it to the slicer


@dataclass
class _Context:
    overrides: dict[str, Any] = field(default_factory=dict)
    params: list[Param] = field(default_factory=list)
    profile: Profile = field(default_factory=Profile)
    # infill.Part objects and part.at(...) instances created during this build, to warn about ones never assembled.
    created_parts: list[Any] = field(default_factory=list)
    created_placed: list[Any] = field(default_factory=list)


_ctx = _Context()


def _reset(overrides: dict[str, Any] | None = None, profile: Profile | None = None) -> _Context:
    """Called by the worker before each build."""
    global _ctx
    _ctx = _Context(overrides=dict(overrides or {}), profile=profile or Profile())
    return _ctx


def param(
    name: str,
    default: Any,
    *,
    unit: str | None = None,
    min: float | None = None,
    max: float | None = None,
    choices: list[Any] | None = None,
    doc: str | None = None,
) -> Any:
    """Declare a named, user-adjustable parameter and return its current value."""
    if any(p.name == name for p in _ctx.params):
        raise ValueError(f"param({name!r}) is declared twice")
    value = _ctx.overrides.get(name, default)
    if isinstance(default, (int, float)) and not isinstance(default, bool) and isinstance(value, (int, float)):
        if min is not None and value < min:
            value = min
        if max is not None and value > max:
            value = max
    _ctx.params.append(Param(name, value, default, unit, min, max, list(choices) if choices else None, doc))
    return value


def profile() -> Profile:
    """The active printer profile (build volume, nozzle, material, clearances)."""
    return _ctx.profile


def clearance(fit: str = "sliding") -> float:
    """Gap per side, in mm, between mating printed parts for the active material.

    fit: "press" (line to line, pushed together by force), "snug" (assembles by hand, slight play),
    "sliding" (moves freely, e.g. lids, pins), "loose" (rattles, e.g. hinges, captive parts).
    A hole for a 3 mm pin with a sliding fit: radius = 1.5 + clearance("sliding").
    """
    fits = _ctx.profile.clearances
    if fit not in fits:
        raise ValueError(f"unknown fit {fit!r}; use one of: {', '.join(fits)}")
    return float(fits[fit])


def interference(a: Any, b: Any) -> float:
    """Volume (mm³) where two shapes overlap; 0.0 when they don't touch or only touch."""
    common = _shape(a) & _shape(b)
    try:
        return round(float(common.volume), 4) if common is not None else 0.0
    except Exception:  # noqa: BLE001 - empty results raise in some build123d versions
        return 0.0


def distance(a: Any, b: Any) -> float:
    """Smallest distance (mm) between two shapes; 0.0 when they touch or overlap."""
    return round(float(_shape(a).distance_to(_shape(b))), 4)


def _shape(value: Any) -> Any:
    if hasattr(value, "part") and not hasattr(value, "wrapped"):
        return value.part
    return value


# ---------------------------------------------------------------------------
# The model API: import infill; model() returns infill.Assembly(...)
# ---------------------------------------------------------------------------


class Part:
    """One printed object: build123d geometry, how it lies on the plate, and spare copies to print.

    print_down: the part's own axis (as modeled) that faces the build plate: "-Z" (default, printed as
    modeled), "+Z" (upside down), "-Y", "+Y", "-X", "+X" (on a side). Placement never changes it.
    spares: extra copies that go on the plates but not into the assembly.
    """

    kind = "printed"  # what the part is to the build; other kinds of part subclass this one
    _example = "Body"

    def __init__(
        self,
        name: str,
        shape: Any,
        *,
        print_down: str = "-Z",
        spares: int = 0,
        material: str | None = None,
        color: str | None = None,
    ) -> None:
        what = f"infill.{type(self).__name__}"
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"{what} needs a name, e.g. {what}(\"{self._example}\", shape)")
        shape = _shape(shape)
        if not hasattr(shape, "wrapped"):
            raise TypeError(f"{what}({name!r}): expected a build123d shape, got {type(shape).__name__}")
        if print_down in _WORDS:
            raise ValueError(
                f"infill.Part({name!r}): print_down takes an axis, not a word: use print_down=\"{_WORDS[print_down]}\" "
                f"for {print_down!r}. Axes: -Z (as modeled), +Z (upside down), -X, +X, -Y, +Y (on a side)."
            )
        if print_down not in PRINT_DOWN:
            raise ValueError(
                f"infill.Part({name!r}): print_down must be one of {', '.join(PRINT_DOWN)} "
                f"(the part's own axis that faces the plate; \"+Z\" = upside down), got {print_down!r}"
            )
        if not isinstance(spares, int) or isinstance(spares, bool) or spares < 0:
            raise ValueError(f"infill.Part({name!r}): spares must be a whole number ≥ 0, got {spares!r}")
        self.name = name
        self.shape = shape
        self.print_down = print_down
        self.spares = spares
        self.material = material
        self.color = color
        self._where = _caller()
        _ctx.created_parts.append(self)

    def at(self, placement: Any = None, *, name: str | None = None) -> "Placed":
        """One instance of this part in the assembly.

        placement: Pos(x, y, z), Rot(rx, ry, rz), Pos(...) * Rot(...), an (x, y, z) tuple, or nothing (as modeled).
        """
        placed = Placed(self, _location(placement, f"{self.name}.at()"), name)
        _ctx.created_placed.append(placed)
        return placed

    def __repr__(self) -> str:
        return f"infill.{type(self).__name__}({self.name!r})"


class ReferencePart(Part):
    """A part that isn't printed, there for the printed ones to fit around: the device a mount holds,
    the rail a clip grips, the shelf a bracket hangs from.

    It is placed, joined and measured like any part (.at(), infill.Joint, overlaps, hinge sweeps, query) and
    shown see-through. It gets no print checks and goes on no plate and into no export.
    """

    kind = "reference"
    _example = "Phone"

    def __init__(self, name: str, shape: Any, *, color: str | None = None, **other: Any) -> None:
        # Options of infill.Part get an answer that says why they don't apply; anything else is a slip of the keyboard.
        printing = [k for k in other if k in ("print_down", "spares", "material")]
        if printing:
            raise TypeError(
                f"infill.ReferencePart({name!r}) isn't printed, so it takes no {', '.join(printing)}. "
                "Use infill.Part for something that gets printed."
            )
        if other:
            raise TypeError(f"infill.ReferencePart({name!r}) got an unexpected option {next(iter(other))!r}; it takes name, shape and color.")
        super().__init__(name, shape, color=color)


class Placed:
    """An instance: a part at a placement in the assembly. Created with part.at(...)."""

    def __init__(self, part: Part, location: Any, name: str | None) -> None:
        self.part = part
        self.location = location
        self.name = name
        self._where = _caller()

    def __repr__(self) -> str:
        return f"{self.part.name}.at(...)" if self.name is None else f"{self.part.name}.at(name={self.name!r})"


class Joint:
    """How two items of the assembly connect.

    kind: "press", "snug", "sliding", "loose" (fits; size holes with clearance(kind)), "glue", "screw",
    "rest" (sits on, nothing fastened) or "hinge" (a swings relative to b about axis=Axis(origin, direction),
    in assembly coordinates, through range=(from°, to°), right-hand rule about the axis direction).
    """

    def __init__(self, a: Any, b: Any, kind: str, *, axis: Any = None, range: Any = None) -> None:  # noqa: A002
        if kind not in JOINT_KINDS:
            raise ValueError(f"infill.Joint kind must be one of {', '.join(JOINT_KINDS)}, got {kind!r}")
        if kind == "hinge":
            from build123d import Axis

            if not isinstance(axis, Axis):
                raise ValueError("infill.Joint(a, b, \"hinge\", ...) needs axis=Axis((x, y, z), (dx, dy, dz)) in assembly coordinates")
            if not (isinstance(range, (tuple, list)) and len(range) == 2 and all(isinstance(v, (int, float)) for v in range)):
                raise ValueError("infill.Joint(a, b, \"hinge\", ...) needs range=(from_degrees, to_degrees)")
        elif axis is not None or range is not None:
            raise ValueError(f"infill.Joint(..., {kind!r}): axis and range only apply to \"hinge\"")
        for end in (a, b):
            if not isinstance(end, (Part, Placed)):
                raise TypeError(
                    f"infill.Joint ends must be an infill.Part, an infill.ReferencePart or a part.at(...) instance, got {type(end).__name__}"
                )
        self.a, self.b, self.kind = a, b, kind
        self.axis = axis
        self.range = tuple(range) if range is not None else None
        self._where = _caller()


class Assembly:
    """The finished object: infill.Part items (one instance where modeled) and part.at(...) instances, plus joints.

    infill.ReferencePart items sit in it the same way, for what the printed parts fit around.
    """

    def __init__(self, name: str, items: Any, joints: Any = ()) -> None:
        self.name = name
        self.items = list(items)
        self.joints = list(joints)
        self._where = _caller()


def _caller() -> tuple[str, int] | None:
    """File and line in the model script that created an object, for error messages."""
    frame = sys._getframe(1)
    while frame is not None and frame.f_globals.get("__name__") == __name__:
        frame = frame.f_back
    return (frame.f_code.co_filename, frame.f_lineno) if frame is not None else None


def _location(placement: Any, what: str) -> Any:
    from build123d import Location, Pos

    if placement is None:
        return Location()
    if isinstance(placement, Location):
        return placement
    if isinstance(placement, (tuple, list)) and len(placement) == 3 and all(isinstance(v, (int, float)) for v in placement):
        return Pos(*placement)
    raise TypeError(f"{what}: placement must be Pos(...), Rot(...), Pos(...) * Rot(...), an (x, y, z) tuple or nothing; got {placement!r}")
