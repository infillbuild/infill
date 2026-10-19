"""Split gothic arch bridge: two identical halves joined by two snug dowels + glue.

The bridge is symmetric about the split plane (x = 0) and about y = 0, so the
right half is the left half turned 180 degrees about Z. One "Bridge half" part
is therefore printed twice.
"""
import math

from build123d import *
from partsmith import param, Part, Assembly, Joint, clearance

length = param("length", 400, unit="mm", doc="overall bridge length (X)")
width = param("width", 30, unit="mm", doc="bridge width (Y)")
height = param("height", 60, unit="mm", doc="bridge height (Z)")
arch_span = param("arch_span", 48, unit="mm", min=20, max=70, doc="clear width of each arch")
arch_radius = param("arch_radius", 40, unit="mm", doc="radius of the arch's curved flanks")
max_overhang = param("max_overhang", 40, unit="deg", min=0, max=45,
                     doc="steepest arch/hole ceiling, measured from vertical")
dowel_d = param("dowel_d", 4, unit="mm")
dowel_len = param("dowel_len", 16, unit="mm")
dowel_z = (15, 45)  # dowel heights on the split face (both in the solid centre pier)
hole_extra = 0.3  # extra hole depth so glue/burrs don't stop the halves closing


def arch_cutter(span, radius, max_deg, through):
    """Pointed arch profile in XZ (springing at z=0), extruded through Y.

    Each flank is a circular arc starting vertical at the jamb, continued by a
    straight tangent line once its slope reaches `max_deg` from vertical, so
    the whole ceiling stays printable without supports.
    """
    a = math.radians(max_deg)
    half = span / 2
    cx = -half + radius  # centre of the left flank's arc
    # end of the arc (tangent is `max_deg` from vertical here)
    px, pz = cx - radius * math.cos(a), radius * math.sin(a)
    assert px < 0, "arch radius too large for this span"
    apex = pz + (-px) / math.tan(a)
    mid = a / 2
    mx, mz = cx - radius * math.cos(mid), radius * math.sin(mid)

    below = -1.0  # extend below the bed so the cut is clean
    pts = lambda x, z: Vector(x, 0, z)
    edges = [
        Line(pts(-half, below), pts(-half, 0)),
        ThreePointArc(pts(-half, 0), pts(mx, mz), pts(px, pz)),
        Line(pts(px, pz), pts(0, apex)),
        Line(pts(0, apex), pts(-px, pz)),
        ThreePointArc(pts(-px, pz), pts(-mx, mz), pts(half, 0)),
        Line(pts(half, 0), pts(half, below)),
        Line(pts(half, below), pts(-half, below)),
    ]
    face = Face(Wire(edges))
    return Pos(0, -through / 2, 0) * extrude(face, amount=through, dir=(0, 1, 0)), apex


def teardrop_hole(r, depth, max_deg):
    """Horizontal hole along +X from x=0, teardrop-shaped so its top needs no support."""
    phi = math.radians(90 - max_deg)  # tangent point, measured from the top
    tx, tz = r * math.sin(phi), r * math.cos(phi)
    tip = r / math.cos(phi)
    # counter-clockwise, so the polygon's normal matches the circle's and they fuse
    profile = Circle(r) + Polygon((0, 0), (tx, tz), (0, tip), (-tx, tz))
    assert len(profile.faces()) == 1
    return extrude(Plane.YZ * profile, amount=depth)


def model():
    half_len = length / 2
    on_plate = (Align.MAX, Align.CENTER, Align.MIN)

    # Left half: x from -length/2 to 0, split face at x = 0.
    body = Box(half_len, width, height, align=on_plate)
    cutter, apex = arch_cutter(arch_span, arch_radius, max_overhang, width + 2)
    assert apex < height - 8, "arches leave too little deck"
    # four arches evenly spaced: centres at -150, -50 | 50, 150 for a 400 mm bridge
    pitch = length / 4
    for i in range(2):
        body -= Pos(-pitch / 2 - i * pitch, 0, 0) * cutter

    hole_r = dowel_d / 2 + clearance("snug")
    hole_depth = dowel_len / 2 + hole_extra
    for z in dowel_z:
        body -= Pos(-hole_depth, 0, z) * teardrop_hole(hole_r, hole_depth, max_overhang)

    bridge_half = Part("Bridge half", body, print_down="-Z")
    left = bridge_half.at(Pos(0, 0, 0), name="Left half")
    right = bridge_half.at(Rot(0, 0, 180), name="Right half")

    # Dowel modeled standing on Z (prints upright), placed lying along X across the split.
    dowel = Part("Dowel", Cylinder(dowel_d / 2, dowel_len), print_down="-Z")
    dowels = [dowel.at(Pos(0, 0, z) * Rot(0, 90, 0)) for z in dowel_z]

    joints = [Joint(left, right, "glue")]
    for d in dowels:
        joints += [Joint(left, d, "snug"), Joint(right, d, "snug")]

    return Assembly("Split arch bridge", [left, right, *dowels], joints=joints)
