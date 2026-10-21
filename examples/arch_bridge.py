"""Decorative stone bridge with pointed (equilateral) arches.

Pointed arches keep every overhang at or below ~60° from vertical near the crown and the
span is short, so the bridge prints standing up, as modeled, without supports.

Written in build123d's algebra style (shape = a + b - c).
"""

import math

from build123d import *
import infill

span = infill.param("span", 26.0, unit="mm", min=10, max=60, doc="Clear span of each arch")
n_arches = infill.param("arches", 3, min=1, max=7, doc="Number of arches")
pier = infill.param("pier", 10.0, unit="mm", min=4, max=30, doc="Pier width between arches")
width = infill.param("width", 24.0, unit="mm", min=10, max=80, doc="Bridge width (Y)")
spring = infill.param("spring", 6.0, unit="mm", min=0, max=30, doc="Height where the arch curve starts")
deck_above = infill.param("deck_above", 7.0, unit="mm", min=3, max=30, doc="Masonry above the arch crown")
parapet_h = infill.param("parapet_h", 6.0, unit="mm", min=0, max=20, doc="Parapet height above the deck")
parapet_t = infill.param("parapet_t", 2.4, unit="mm", min=1.2, max=6, doc="Parapet thickness")

n = int(n_arches)
length = n * span + (n + 1) * pier
rise = span * math.sin(math.radians(60))  # equilateral pointed arch
deck_z = spring + rise + deck_above


def arch_cutter(x_center: float) -> Part:
    """Solid that cuts one pointed arch opening through the bridge (along Y)."""
    # The profile lives in the XZ plane: local (x, y) maps to global (x, z).
    jambs = Plane.XZ * Pos(x_center, spring / 2) * Rectangle(span, spring + 0.02)
    right = Plane.XZ * Pos(x_center + span / 2, spring) * Circle(span)
    left = Plane.XZ * Pos(x_center - span / 2, spring) * Circle(span)
    upper = Plane.XZ * Pos(x_center, spring + span) * Rectangle(3 * span, 2 * span)
    profile = jambs + (right & left & upper)
    return extrude(profile, amount=width / 2 + 1, both=True)


def bridge_shape() -> Part:
    body = Box(length, width, deck_z, align=(Align.CENTER, Align.CENTER, Align.MIN))
    for i in range(n):
        body -= arch_cutter(-length / 2 + pier + span / 2 + i * (span + pier))

    # Cutwaters: pointed buttresses on both faces of each inner pier.
    for i in range(1, n):
        x = -length / 2 + i * (span + pier) + pier / 2
        for side in (-1, 1):
            tri = Polygon((x - pier / 2, side * width / 2), (x + pier / 2, side * width / 2), (x, side * (width / 2 + pier * 0.6)), align=None)
            body += extrude(tri, amount=spring + rise * 0.35, dir=(0, 0, 1))  # explicit: mirrored polygons flip the normal

    # Parapets along both sides of the deck.
    if parapet_h > 0:
        for side in (-1, 1):
            body += Pos(0, side * (width / 2 - parapet_t / 2), deck_z) * Box(
                length, parapet_t, parapet_h, align=(Align.CENTER, Align.CENTER, Align.MIN)
            )
    return chamfer(body.edges().group_by(Axis.Z)[0], length=0.4)


def model():
    bridge = infill.Part("Bridge", bridge_shape(), print_down="-Z", color="#C9B79C")
    print(f"length {length:.1f} mm, crown at z = {spring + rise:.1f} mm, deck at z = {deck_z:.1f} mm")
    return infill.Assembly("Arch bridge", [bridge])
