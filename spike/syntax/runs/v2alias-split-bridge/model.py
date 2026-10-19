import math

from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Overall bridge
length = ps.param("length", 400, unit="mm", doc="Overall length (X)")
width = ps.param("width", 30, unit="mm", doc="Overall width (Y)")
height = ps.param("height", 60, unit="mm", doc="Overall height (Z)")

# Arches
arch_count = 4
arch_span = ps.param("arch_span", 50, unit="mm", min=20, max=80, doc="Clear width of each arch at the springing")
spring_z = ps.param("spring_z", 6, unit="mm", min=0, max=20, doc="Height where the arch curve starts")
apex_slope = ps.param("apex_slope", 50, unit="deg", min=46, max=80,
                      doc="Slope of the pointed arch sides near the apex, from horizontal (>45 prints without support)")

# Road channel on top (decorative parapets)
road_w = ps.param("road_w", 22, unit="mm", doc="Width of the road channel on top")
road_d = ps.param("road_d", 3, unit="mm", doc="Depth of the road channel")

# Dowels
dowel_d = ps.param("dowel_d", 4, unit="mm")
dowel_len = ps.param("dowel_len", 16, unit="mm")
dowel_zs = (15, 40)          # dowel heights in the split face (y = 0)
hole_extra = 0.5             # extra hole depth so the dowel never bottoms out


def arch_cutter(span, z0, slope_deg, depth):
    """Pointed arch opening in the XZ plane, centered on x = 0, extruded along Y.

    Vertical jambs up to z0, then a circular arc (radius span/2) until its
    tangent reaches `slope_deg`, then straight tangent lines meeting in a point.
    The ceiling is never flatter than `slope_deg`, so it prints without support.
    """
    r = span / 2
    a = math.radians(180 - (90 - slope_deg))          # angle of the arc end, from +X
    px, pz = r * math.cos(a), z0 + r * math.sin(a)      # left arc end (px < 0)
    apex = pz + (-px) * math.tan(math.radians(slope_deg))
    with BuildPart() as bp:
        with BuildSketch(Plane.XZ):
            with BuildLine():
                Line((-r, -1), (-r, z0))
                CenterArc((0, z0), r, 180, -(90 - slope_deg))
                Line((px, pz), (0, apex))
                Line((0, apex), (-px, pz))
                CenterArc((0, z0), r, 90 - slope_deg, -(90 - slope_deg))
                Line((r, z0), (r, -1))
                Line((r, -1), (-r, -1))
            make_face()
        extrude(amount=depth / 2, both=True)
    return bp.part


def teardrop_x(r, depth, x_align):
    """Horizontal hole along X with a 45° pointed top (+Z); x_align MIN/MAX picks the side of x = 0."""
    profile = Circle(r) + Pos(0, r / math.sqrt(2)) * Rot(0, 0, 45) * Rectangle(r, r)
    hole = extrude(Plane.YZ * profile, amount=depth)          # along +X from x = 0
    return hole if x_align == Align.MIN else Pos(-depth, 0, 0) * hole


def bridge_body():
    body = Box(length, width, height, align=on_plate)
    pitch = length / arch_count
    for i in range(arch_count):
        x = -length / 2 + pitch * (i + 0.5)
        body -= Pos(x, 0, 0) * arch_cutter(arch_span, spring_z, apex_slope, width + 10)
    body -= Pos(0, 0, height - road_d) * Box(length + 10, road_w, road_d + 1, align=on_plate)
    return body


def model():
    body = bridge_body()

    # Split in the middle (x = 0, the centre of the middle pier).
    left_body = body & Box(length / 2, width + 10, height + 10, align=(Align.MAX, Align.CENTER, Align.MIN))
    right_body = body & Box(length / 2, width + 10, height + 10, align=(Align.MIN, Align.CENTER, Align.MIN))

    # Snug dowel holes, half the dowel length (+ a little) deep into each half.
    # They run along X (horizontal in print), so give them a 45° teardrop top.
    hole_r = dowel_d / 2 + ps.clearance("snug")
    hole_depth = dowel_len / 2 + hole_extra
    for z in dowel_zs:
        left_body -= Pos(0, 0, z) * teardrop_x(hole_r, hole_depth, Align.MAX)
        right_body -= Pos(0, 0, z) * teardrop_x(hole_r, hole_depth, Align.MIN)

    left = ps.Part("Left half", left_body)      # arches stay upright: pointed tops need no support
    right = ps.Part("Right half", right_body)

    # Dowel modeled standing on its end (prints as a clean vertical cylinder),
    # rotated to lie along X in the assembly.
    dowel = ps.Part("Dowel", Cylinder(dowel_d / 2, dowel_len))
    dowels = [dowel.at(Pos(0, 0, z) * Rot(0, 90, 0)) for z in dowel_zs]

    joints = [ps.Joint(left, right, "glue")]
    for d in dowels:
        joints += [ps.Joint(left, d, "snug"), ps.Joint(right, d, "snug")]

    return ps.Assembly("Split arch bridge", [left, right, *dowels], joints=joints)
