"""Split gothic arch bridge: two identical halves, two snug dowels, glued."""

from math import cos, radians, sin, tan

from build123d import *
from partsmith import assembly, clearance, param, part

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Overall bridge
length = param("length", 400, unit="mm", doc="Total bridge length (X)")
width = param("width", 30, unit="mm", doc="Bridge width (Y)")
height = param("height", 60, unit="mm", doc="Bridge height (Z)")

# Arches: four pointed openings through Y, evenly spaced along X
arch_count = 4
arch_span = param("arch_span", 50, unit="mm", min=20, max=80, doc="Clear width of each arch")
arch_spring = param("arch_spring", 2, unit="mm", doc="Height of the vertical jambs below the arcs")
arch_offset = param("arch_offset", 25, unit="mm", doc="Arc centre offset; = span/2 gives an equilateral arch")
roof_angle = param("roof_angle", 50, unit="deg", min=45, max=80,
                   doc="Steepest allowed ceiling slope from horizontal (>= 45 prints support-free)")

# Dowels
dowel_d = param("dowel_d", 4, unit="mm")
dowel_len = param("dowel_len", 16, unit="mm")
dowel_z = (15, 45)          # dowel heights in the joint face (y = 0)
hole_extra = 0.5            # extra hole depth so the dowel never bottoms out


def gothic_arch_face() -> Face:
    """Pointed arch in local XY (x across the span, y up, springing at y=0).

    Two arcs of radius R centred at +-c on the springing line. Where an arc
    gets flatter than `roof_angle`, it continues as a straight tangent line to
    the apex, so the ceiling is never shallower than roof_angle.
    """
    half = arch_span / 2
    c = arch_offset
    r = c + half
    a = radians(roof_angle)
    tx, ty = r * sin(a) - c, r * cos(a)          # tangent point (right arc mirrored)
    apex = ty + tx * tan(a)
    lens = (Pos(c, 0) * Circle(r)) & (Pos(-c, 0) * Circle(r))
    lens &= Rectangle(arch_span, 2 * r, align=(Align.CENTER, Align.MIN))
    roof = Polygon((-tx, ty), (tx, ty), (0, apex))
    jambs = Rectangle(arch_span, arch_spring + 1, align=(Align.CENTER, Align.MAX))
    return Pos(0, arch_spring) * (lens + roof) + Pos(0, arch_spring) * jambs


def teardrop_face(r: float) -> Face:
    """Circle with a pointed top so a horizontal hole prints without support."""
    a = radians(roof_angle)
    return Circle(r) + Polygon((-r * sin(a), r * cos(a)), (r * sin(a), r * cos(a)), (0, r / cos(a)))


# --- Bridge half: modelled in place as the right half (x = 0 .. length/2) ---
pitch = length / arch_count
half_len = length / 2

half_shape = Box(half_len, width, height, align=(Align.MIN, Align.CENTER, Align.MIN))

arch_cutter = extrude(Plane.XZ * gothic_arch_face(), amount=width / 2 + 1, both=True)
for i in range(arch_count // 2):
    x = pitch / 2 + i * pitch            # 50, 150
    half_shape -= Pos(x, 0, 0) * arch_cutter

hole_r = dowel_d / 2 + clearance("snug")
hole_depth = dowel_len / 2 + hole_extra
for z in dowel_z:
    hole = extrude(Plane.YZ * Pos(0, z) * teardrop_face(hole_r), amount=hole_depth)
    half_shape -= hole

bridge_half = part("Bridge half", half_shape, print_down="-Z")

# --- Dowel: modelled standing on Z (printed upright, no overhangs) ---
dowel = part("Dowel", Cylinder(dowel_d / 2, dowel_len), print_down="-Z")

# --- Assembly ---
# The half is symmetric under a 180 degree turn about Z, so the left half is
# the same part rotated: the part is printed twice.
right = assembly.add(bridge_half, name="Right half")
left = assembly.add(bridge_half, at=Rot(0, 0, 180), name="Left half")
assembly.join(left, right, "glue")

for z in dowel_z:
    d = assembly.add(dowel, at=Pos(0, 0, z) * Rot(0, 90, 0))
    assembly.join(left, d, "snug")
    assembly.join(right, d, "snug")
