"""Split gothic arch bridge.

The 400 mm bridge is split at x = 0 into two identical halves (one half
rotated 180 deg about Z is the other), aligned by two snug-fit dowels and glued.
Halves print upright: the pointed arches are steep enough (crown tangent
<= 42 deg from vertical) to print without support, and the horizontal dowel
holes are teardrop-shaped for the same reason. Dowels print standing up.
"""
import math

from build123d import *
from partsmith import param, Part, Assembly, Joint, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

length = param("length", 400, unit="mm", doc="overall bridge length (X)")
width = param("width", 30, unit="mm", doc="bridge width (Y)")
height = param("height", 60, unit="mm", doc="bridge height (Z)")
arch_span = param("arch_span", 36, unit="mm", min=10, max=40, doc="width of each arch opening")
spring_h = param("spring_h", 3, unit="mm", min=0, max=10, doc="height of the vertical arch jambs")
dowel_d = param("dowel_d", 4, unit="mm")
dowel_len = param("dowel_len", 16, unit="mm")

CROWN_ANGLE = 42  # deg from vertical at the arch crown; <= 45 prints without support
HOLE_EXTRA = 0.5  # extra hole depth so the dowel never bottoms out


def arch_opening(x_center: float) -> Part:
    """Pointed (two-arc) arch opening through the bridge along Y."""
    w = arch_span / 2
    a = math.radians(CROWN_ANGLE)
    r = w / (1 - math.cos(a))  # arc radius so the crown tangent is CROWN_ANGLE from vertical
    rise = r * math.sin(a)
    zs = spring_h
    apex = (x_center, 0, zs + rise)

    def side(sign: int) -> Edge:
        # arc centre sits on the springing line, on the opposite side of the opening
        cx = x_center + sign * (r - w)
        mid = (cx - sign * r * math.cos(a / 2), 0, zs + r * math.sin(a / 2))
        return ThreePointArc((x_center - sign * w, 0, zs), mid, apex)

    left_jamb = Line((x_center - w, 0, -1), (x_center - w, 0, zs))
    right_jamb = Line((x_center + w, 0, zs), (x_center + w, 0, -1))
    bottom = Line((x_center + w, 0, -1), (x_center - w, 0, -1))
    wire = Wire([left_jamb, side(+1), side(-1).reversed(), right_jamb, bottom])
    return extrude(Face(wire), amount=width, both=True)


def teardrop_hole(r: float, depth: float) -> Part:
    """Horizontal hole along X (from x = -depth to +depth), pointed on top (45 deg rule)."""
    a = math.radians(40)  # flank angle from vertical
    tip = r / math.sin(a)
    circle = Plane.YZ * Circle(r)
    roof = Plane.YZ * Polygon((0, tip), (-r * math.cos(a), r * math.sin(a)),
                              (r * math.cos(a), r * math.sin(a)), align=None)
    profile = circle + roof
    return extrude(profile, amount=depth, both=True)


def model():
    pitch = length / 4
    arch_xs = [(i - 1.5) * pitch for i in range(4)]  # -150, -50, 50, 150
    dowel_zs = [height * 0.25, height * 0.75]  # in the solid central pier at x = 0

    bridge = Box(length, width, height, align=on_plate)
    for x in arch_xs:
        bridge -= arch_opening(x)

    hole_r = dowel_d / 2 + clearance("snug")
    for z in dowel_zs:
        bridge -= Pos(0, 0, z) * teardrop_hole(hole_r, dowel_len / 2 + HOLE_EXTRA)

    # keep the +X half; the -X half is the same shape rotated 180 deg about Z
    half_shape = bridge & Pos(0, 0, -1) * Box(length / 2 + 1, width + 2, height + 2,
                                              align=(Align.MIN, Align.CENTER, Align.MIN))

    half = Part("Bridge half", half_shape)
    right = half.at(Pos(0, 0, 0), name="Right half")
    left = half.at(Pos(0, 0, 0) * Rot(0, 0, 180), name="Left half")

    dowel = Part("Dowel", Cylinder(dowel_d / 2, dowel_len))  # axis Z, prints standing
    dowels = [dowel.at(Pos(0, 0, z) * Rot(0, 90, 0)) for z in dowel_zs]

    joints = [Joint(left, right, "glue")]
    for d in dowels:
        joints += [Joint(right, d, "snug"), Joint(left, d, "snug")]

    return Assembly("Split arch bridge", [left, right, *dowels], joints=joints)
