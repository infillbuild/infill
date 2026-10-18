"""Partsmith helper library, imported by model scripts.

A model script stays plain, runnable build123d. These helpers add the metadata
layer the app reads after a build:

    from build123d import *
    from partsmith import param, part

    width = param("width", 60, unit="mm", min=20, max=200, doc="Outer width")

    with BuildPart() as body:
        Box(width, 40, 20)

    part(body.part, name="Body", color="#4C8BF5")
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

__all__ = ["param", "part", "profile", "clearance", "interference", "distance", "Profile"]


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
class RegisteredPart:
    shape: Any
    name: str
    color: str | None = None


@dataclass
class Profile:
    """Active printer profile, passed in by the app with each build."""

    name: str = "Bambu Lab P1S / P1P"
    build_volume: tuple[float, float, float] = (256.0, 256.0, 256.0)
    nozzle: float = 0.4
    layer_height: float = 0.2
    material: str = "PLA"
    clearances: dict[str, float] = field(
        default_factory=lambda: {"press": 0.1, "snug": 0.15, "sliding": 0.2, "loose": 0.3}
    )
    min_wall: float = 0.8
    max_overhang_deg: float = 45.0


@dataclass
class _Context:
    overrides: dict[str, Any] = field(default_factory=dict)
    params: list[Param] = field(default_factory=list)
    parts: list[RegisteredPart] = field(default_factory=list)
    profile: Profile = field(default_factory=Profile)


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


def part(shape: Any, name: str, *, color: str | None = None) -> Any:
    """Register a shape as a named output part. Returns the shape unchanged."""
    # Accept builder objects (BuildPart etc.) as a convenience.
    if hasattr(shape, "part") and not hasattr(shape, "wrapped"):
        shape = shape.part
    if not hasattr(shape, "wrapped"):
        raise TypeError(f"part({name!r}): expected a build123d shape, got {type(shape).__name__}")
    if any(p.name == name for p in _ctx.parts):
        raise ValueError(f"part name {name!r} is used twice")
    _ctx.parts.append(RegisteredPart(shape, name, color))
    return shape


def profile() -> Profile:
    """The active printer profile (build volume, nozzle, material, clearances)."""
    return _ctx.profile


def clearance(fit: str = "sliding") -> float:
    """Gap per side, in mm, between mating printed parts for the active material.

    fit: "press" (tight, pressed together), "snug" (assembles by hand, no play),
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
