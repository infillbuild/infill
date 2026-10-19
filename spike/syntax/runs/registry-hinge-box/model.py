from math import cos, sin, radians

from build123d import *
from partsmith import param, part, assembly, clearance

# --- parameters -------------------------------------------------------------
L = param("box_length", 60, unit="mm", doc="outside length (X), hinge side")
W = param("box_width", 40, unit="mm", doc="outside width (Y)")
H = param("box_height", 25, unit="mm", doc="outside height (Z), open top")
wall = param("wall", 2, unit="mm", min=1.2, doc="wall and floor thickness")
lid_t = param("lid_thickness", 3, unit="mm")
pin_d = param("pin_d", 3, unit="mm", doc="hinge pin diameter")
knuckle_r = param("knuckle_r", 3.5, unit="mm", doc="outer radius of the knuckles")
knuckle_gap = param("knuckle_gap", 0.3, unit="mm", doc="gap between neighbouring knuckles and to the box/lid")
lid_knuckle_len = param("lid_knuckle_len", 19.4, unit="mm", doc="length of the middle (lid) knuckle")

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Hinge axis: along X, just outside the back wall (+Y), with the top of the
# knuckles flush with the top of the closed lid.
R = knuckle_r
g = knuckle_gap
yb = W / 2                      # outer face of the back wall
yc = yb + g + R                 # axis Y
zc = H + lid_t - R              # axis Z
hole_r = pin_d / 2 + clearance("sliding")
phi = radians(40)               # support faces 40 deg from vertical (< 45)

# Knuckle X ranges: box knuckles at both ends, lid knuckle in the middle.
lid_k = (-lid_knuckle_len / 2, lid_knuckle_len / 2)
box_ks = [(-L / 2, lid_k[0] - g), (lid_k[1] + g, L / 2)]


def extrude_x(profile, x0, x1):
    """Extrude a profile drawn in (Y, Z) coordinates along X from x0 to x1."""
    return extrude(Plane.YZ.offset(x0) * profile, amount=x1 - x0)


def hinge_hole(x0, x1):
    return Pos(x0 - 1, yc, zc) * Rot(0, 90, 0) * Cylinder(hole_r, x1 - x0 + 2, align=on_plate)


# --- box ---------------------------------------------------------------------
box_shape = Box(L, W, H, align=on_plate)
box_shape -= Pos(0, 0, wall) * Box(L - 2 * wall, W - 2 * wall, H, align=on_plate)

# Box knuckle profile: circle + a gusset down to the back wall, whose lower face
# is tangent to the circle at 40 deg from vertical, so it prints without support.
tp = (yc + R * cos(phi), zc - R * sin(phi))          # tangent point
t = (tp[0] - yb) / sin(phi)
z_wall = tp[1] - cos(phi) * t
box_knuckle_profile = Pos(yc, zc) * Circle(R) + Polygon(
    (yb, z_wall), tp, (yc, zc), (yb, zc)
)
for x0, x1 in box_ks:
    box_shape += extrude_x(box_knuckle_profile, x0, x1)
    box_shape -= hinge_hole(x0, x1)

box = part("Box", box_shape, print_down="-Z")

# --- lid ---------------------------------------------------------------------
lid_shape = Pos(0, 0, H) * Box(L, W, lid_t, align=on_plate)

# Lid knuckle profile: circle + web to the lid's back edge. The lid prints
# upside down, so the (model-)upper outer face is chamfered at 40 deg too.
tp2 = (yc + R * cos(phi), zc + R * sin(phi))
y_top = yc + R * (1 - sin(phi)) / cos(phi)
z_top = H + lid_t
lid_knuckle_profile = Pos(yc, zc) * Circle(R) + Polygon(
    (yb, H), (yc, H), tp2, (y_top, z_top), (yb, z_top)  # counter-clockwise
)
lid_shape += extrude_x(lid_knuckle_profile, *lid_k)
lid_shape -= hinge_hole(*lid_k)

lid = part("Lid", lid_shape, print_down="+Z")  # upside down: top on the plate

# --- pin ---------------------------------------------------------------------
pin_shape = Pos(-L / 2, yc, zc) * Rot(0, 90, 0) * Cylinder(pin_d / 2, L, align=on_plate)
pin = part("Pin", pin_shape, print_down="-X")  # stands upright on its end

# --- assembly (closed) -------------------------------------------------------
b = assembly.add(box)
l = assembly.add(lid)
p = assembly.add(pin)
assembly.join(p, b, "sliding")
assembly.join(p, l, "sliding")
