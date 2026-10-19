from math import cos, radians, sin

from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

LENGTH = 400
WIDTH = 30
HEIGHT = 60

span = ps.param("span", 50, unit="mm", min=30, max=70, doc="clear width of each arch")
spring = ps.param("spring", 4, unit="mm", min=0, max=10, doc="height of the vertical arch walls")
dowel_d = ps.param("dowel_d", 4, unit="mm")
dowel_len = ps.param("dowel_len", 16, unit="mm")

ARCH_X = (-150, -50, 50, 150)       # arch centres, pitch 100 mm; split lands mid-pier at x = 0
DOWEL_Z = (15, 45)                  # dowel heights on the split face (y = 0)


def arch_cutter():
    """Pointed (equilateral-centred) arch, with the tip finished at 45 deg so no
    surface is flatter than 45 deg from vertical. Profile in XZ, cut through Y."""
    a = span / 2
    r = span                         # equilateral arch: each arc centred on the opposite springing
    k = radians(45)
    # left arc: centre (-a + r, spring), from 180 deg (springing) to 135 deg (45 deg tangent)
    cxl = -a + r
    p_spring_l = (-a, spring)
    p_mid_l = (cxl + r * cos(radians(157.5)), spring + r * sin(radians(157.5)))
    p_tan_l = (cxl + r * cos(radians(135)), spring + r * sin(radians(135)))
    apex = (0, p_tan_l[1] + (0 - p_tan_l[0]))        # 45 deg line up to the centreline
    p_tan_r = (-p_tan_l[0], p_tan_l[1])
    p_mid_r = (-p_mid_l[0], p_mid_l[1])
    p_spring_r = (a, spring)
    with BuildSketch(Plane.XZ) as sk:
        with BuildLine():
            Line((-a, -1), p_spring_l)
            ThreePointArc(p_spring_l, p_mid_l, p_tan_l)
            Line(p_tan_l, apex)
            Line(apex, p_tan_r)
            ThreePointArc(p_tan_r, p_mid_r, p_spring_r)
            Line(p_spring_r, (a, -1))
            Line((a, -1), (-a, -1))
        make_face()
    return extrude(sk.sketch, amount=WIDTH, both=True)


def teardrop_cutter(r, length):
    """Horizontal hole along +X from x = 0, with a 45 deg pointed top so it prints without bridging."""
    c = r * cos(radians(45))
    with BuildSketch(Plane.YZ) as sk:
        Circle(r)
        Polygon((-c, c), (0, r * 2 ** 0.5), (c, c), (0, 0), align=None)
    return extrude(sk.sketch, amount=length)


def half(side):
    """side = -1 for the left half (x in [-200, 0]), +1 for the right half."""
    body = Pos(side * LENGTH / 4, 0, 0) * Box(LENGTH / 2, WIDTH, HEIGHT, align=on_plate)
    cutter = arch_cutter()
    for x in ARCH_X:
        if x * side > 0:
            body -= Pos(x, 0, 0) * cutter
    hole_r = dowel_d / 2 + ps.clearance("snug")
    depth = dowel_len / 2 + 0.5                      # a little room at the bottom of each hole
    hole = teardrop_cutter(hole_r, depth + 1)
    for z in DOWEL_Z:
        # horizontal hole along X, from the split face (x = 0) into this half (1 mm overshoot past the face)
        x0 = -depth if side < 0 else -1
        body -= Pos(x0, 0, z) * hole
    return body


def model():
    left = ps.Part("Left half", half(-1))           # printed upright: arches stand as modeled
    right = ps.Part("Right half", half(+1))
    # dowel modeled along X (as it sits in the assembly), printed standing on an end face
    dowel = ps.Part("Dowel", Rot(0, 90, 0) * Cylinder(dowel_d / 2, dowel_len), print_down="-X")
    dowels = [dowel.at(Pos(0, 0, z)) for z in DOWEL_Z]

    joints = [ps.Joint(left, right, "glue")]
    for d in dowels:
        joints += [ps.Joint(d, left, "snug"), ps.Joint(d, right, "snug")]

    return ps.Assembly("Split arch bridge", [left, right, *dowels], joints=joints)
