"""Shared core of the three experimental syntaxes: the normalized design they all produce.

Every syntax ends up as the same Design: part definitions (shape + print orientation), placed
instances, and joints. The evaluator only ever looks at a Design, so the syntax is the only
difference between experiment conditions.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

DOWN_AXES = ("-Z", "+Z", "-X", "+X", "-Y", "+Y")
JOINT_KINDS = ("press", "snug", "sliding", "loose", "glue", "screw")
CLEARANCES = {"press": 0.1, "snug": 0.15, "sliding": 0.2, "loose": 0.3}


class ApiError(Exception):
    """Wrong use of the experimental API (reported to the agent with the model.py line)."""


@dataclass(eq=False)
class PartDef:
    name: str
    shape: Any
    down: str = "-Z"
    material: str | None = None
    spares: int = 0
    orientation_source: str = "code"


@dataclass(eq=False)
class Instance:
    part: PartDef
    location: Any
    name: str


@dataclass(eq=False)
class Joint:
    a: Instance
    b: Instance
    kind: str


@dataclass
class Design:
    parts: list[PartDef]
    instances: list[Instance]
    joints: list[Joint]
    notes: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Helpers every syntax exposes the same way
# ---------------------------------------------------------------------------

_params: list[dict[str, Any]] = []


def param(name: str, default: Any, *, unit: str | None = None, min: float | None = None, max: float | None = None, doc: str | None = None) -> Any:
    """Declare a user-tunable parameter (a slider in the UI). Returns its value."""
    _params.append({"name": name, "value": default, "unit": unit})
    return default


def clearance(fit: str = "sliding") -> float:
    """Gap per side (mm) between mating printed parts: press, snug, sliding or loose."""
    if fit not in CLEARANCES:
        raise ApiError(f"clearance({fit!r}): use one of {', '.join(CLEARANCES)}")
    return CLEARANCES[fit]


def as_shape(value: Any, what: str) -> Any:
    if hasattr(value, "part") and not hasattr(value, "wrapped"):
        value = value.part  # BuildPart builder
    if not hasattr(value, "wrapped"):
        raise ApiError(f"{what}: expected a build123d shape, got {type(value).__name__}")
    return value


def check_down(down: Any, what: str) -> str:
    if down not in DOWN_AXES:
        raise ApiError(f"{what}: print_down must be one of {', '.join(DOWN_AXES)} (the part's local axis that faces the plate), got {down!r}")
    return down


def check_kind(kind: Any) -> str:
    if kind not in JOINT_KINDS:
        raise ApiError(f"joint kind must be one of {', '.join(JOINT_KINDS)}, got {kind!r}")
    return kind


def to_location(at: Any, what: str) -> Any:
    from build123d import Location, Pos

    if at is None:
        return Location()
    if isinstance(at, Location):
        return at
    if isinstance(at, (tuple, list)) and len(at) == 3 and all(isinstance(v, (int, float)) for v in at):
        return Pos(*at)
    raise ApiError(f"{what}: placement must be a Location such as Pos(x, y, z) or Pos(...) * Rot(...), or an (x, y, z) tuple; got {at!r}")
