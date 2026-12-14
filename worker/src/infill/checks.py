"""Public checks API. Calls register against the current project's check run."""
from __future__ import annotations

import math
import sys


class Checks:
    _register = None

    def _add(self, title, key, definition, function=None):
        if self._register is None:
            raise RuntimeError("Declare checks in checks.py or checks/*.py")
        frame = sys._getframe(1)
        while frame.f_globals.get("__name__") == __name__:
            frame = frame.f_back
        self._register(title, key, definition, function, frame.f_code.co_filename, frame.f_lineno)

    def __call__(self, description, *, key=None):
        def decorate(fn):
            self._add(description, key, {"kind": "python"}, fn)
            return fn
        return decorate

    def manual(self, description, *, key=None):
        self._add(description, key, {"kind": "manual"})

    def _metric(self, metric, part=None, *, min=None, max=None, exactly=None, tolerance=0, description=None, key=None):
        values = [(op, value) for op, value in (("lte", max), ("gte", min), ("eq", exactly)) if value is not None]
        if len(values) != 1 or (tolerance and exactly is None):
            raise ValueError("Specify one of min, max, or exactly with optional tolerance")
        op, value = values[0]
        for number in (value, tolerance):
            if type(number) not in (int, float) or not math.isfinite(number) or number < 0:
                raise ValueError("Expected a finite nonnegative number")
            if metric in ("copies", "plates") and int(number) != number:
                raise ValueError("Counts must be whole numbers")
        target = {"op": op, "value": value}
        if op == "eq":
            target["tolerance"] = tolerance
        if metric == "plates":
            definition = {"kind": "plates", "target": target}
        else:
            definition = {"kind": "measure", "metric": metric, "target": target}
            if part is not None:
                definition["part"] = part
        self._add(description or {"wall": "Minimum wall", "plates": "Plate count"}.get(metric, metric.title()), key, definition)

    def width(self, part=None, **limits):
        self._metric("width", part, **limits)

    def depth(self, part=None, **limits):
        self._metric("depth", part, **limits)

    def height(self, part=None, **limits):
        self._metric("height", part, **limits)

    def copies(self, part=None, **limits):
        self._metric("copies", part, **limits)

    def min_wall(self, part=None, **limits):
        if type(part) in (int, float):
            part, limits["min"] = None, part
        self._metric("wall", part, **limits)

    def plate_count(self, **limits):
        self._metric("plates", **limits)

    def no_supports(self, part=None, *, description="Print without supports", key=None):
        self._add(description, key, {"kind": "rule", "rule": "supports", **({"part": part} if part is not None else {})})

    def fits_printer(self, part=None, *, description="Fits the printer", key=None):
        self._add(description, key, {"kind": "rule", "rule": "fits", **({"part": part} if part is not None else {})})

    def joints(self, *, description="All joints pass", key=None):
        self._add(description, key, {"kind": "joints"})

    @staticmethod
    def equal(actual, expected):
        if actual != expected:
            raise AssertionError(f"Expected {expected}, measured {actual}")

    @staticmethod
    def close(actual, expected, tolerance=0.001):
        if not math.isclose(actual, expected, rel_tol=0, abs_tol=tolerance):
            raise AssertionError(f"Expected {expected} ± {tolerance}, measured {actual}")

    @staticmethod
    def at_least(actual, minimum):
        if not actual >= minimum:
            raise AssertionError(f"Expected ≥ {minimum}, measured {actual}")

    @staticmethod
    def at_most(actual, maximum):
        if not actual <= maximum:
            raise AssertionError(f"Expected ≤ {maximum}, measured {actual}")


check = Checks()
