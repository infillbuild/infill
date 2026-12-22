"""Results of the last full build, for the parts and pairs of parts the next one leaves as they were.

Meshing and checking cost far more than running the script, and most edits change one part. A result is kept under
everything it depends on: a part's exact geometry (BuiltPart.digest), how two parts sit relative to each other, and the
settings a check reads. Names and assembly positions aren't among them, so a kept result must not mention any.
"""

from __future__ import annotations

from collections.abc import Callable, Hashable
from typing import Any

from infill_worker.design import BuiltInstance, BuiltPart
from infill_worker.printability import matrix

_MISSING = object()


class Reuse:
    """One build's view of the kept results: `used` ends up with those of this build, so what it didn't need is let go."""

    def __init__(self, kept: dict[Hashable, Any] | None = None):
        self._kept = kept or {}
        self.used: dict[Hashable, Any] = {}

    def get(self, key: Hashable, compute: Callable[[], Any]) -> Any:
        """The result kept under key, from the last build or earlier in this one, or else compute()'s. Never change it: it's shared."""
        value = self.used.get(key, _MISSING)
        if value is _MISSING:
            value = self._kept.get(key, _MISSING)
        if value is _MISSING:
            value = compute()  # an exception keeps nothing
        self.used[key] = value
        return value


def geometry(p: BuiltPart) -> Hashable:
    """What a part is, whatever it's called. build123d measures the same solid by its class (a Compound adds up what's in it)."""
    if not p.digest:  # every part would get the results of the first
        raise RuntimeError(f"{p.name} has no digest")
    return type(p.shape).__name__, p.digest


def pose(a: BuiltInstance, b: BuiltInstance) -> Hashable:
    """Two instances' geometry and where b sits seen from a: the same for every pair that fits together the same way."""
    return geometry(a.part), geometry(b.part), tuple(matrix(a.location.inverse() * b.location))
