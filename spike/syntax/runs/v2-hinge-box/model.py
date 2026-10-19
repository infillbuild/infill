import math

from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Box / lid (task-fixed)
L, W, H = 60, 40, 25          # box outside, X x Y x Z
WALL = 2
LID_T = 3

# Hinge parameters
pin_d = ps.param("pin_d", 3, unit="mm", doc="hinge pin diameter")
knuckle_r = ps.param("knuckle_r", 3.5, unit="mm", min=2.5, max=5, doc="outer radius of the knuckles")
knuckle_gap = ps.param("knuckle_gap", 0.3, unit="mm", doc="gap between neighbouring knuckles and to the box wall")
lid_knuckle_len = ps.param("lid_knuckle_len", 20, unit="mm", doc="length of the lid's middle knuckle")
open_angle = ps.param("open_angle", 110, unit="deg", doc="hinge range to check")

# Hinge axis: along X, behind the back (+Y) wall, knuckle tops flush with the lid top.
AX_Y = W / 2 + knuckle_gap + knuckle_r
AX_Z = H + LID_T - knuckle_r
HOLE_R = pin_d / 2 + ps.clearance("sliding")


def x_prism(pts, x0, x1):
    """Extrude a (y, z) profile along +X from x0 to x1."""
    face = Plane.YZ * Polygon(*pts)
    return Pos(x0, 0, 0) * extrude(face, amount=x1 - x0, dir=(1, 0, 0))


def x_cyl(r, x0, x1):
    return Pos((x0 + x1) / 2, AX_Y, AX_Z) * Rot(0, 90, 0) * Cylinder(r, x1 - x0)


def pin_hole(x0, x1, up):
    """Teardrop pin hole along X; the point faces `up` (+1/-1 in Z = away from the plate)."""
    r = HOLE_R
    c = r * math.cos(math.radians(45))
    tip = r * math.sqrt(2)
    point = [(AX_Y - c, AX_Z + up * c), (AX_Y, AX_Z + up * tip), (AX_Y + c, AX_Z + up * c), (AX_Y, AX_Z)]
    return x_cyl(r, x0, x1) + x_prism(point, x0, x1)


def make_box():
    body = Box(L, W, H, align=on_plate)
    body -= Pos(0, 0, WALL) * Box(L - 2 * WALL, W - 2 * WALL, H, align=on_plate)

    # Knuckle support: 40 deg from vertical gusset tangent to the knuckle, so it prints without supports.
    a = math.radians(-40)
    ty, tz = AX_Y + knuckle_r * math.cos(a), AX_Z + knuckle_r * math.sin(a)
    slope = math.tan(math.radians(50))
    y_in = W / 2 - WALL / 2                     # start inside the wall so it fuses
    z_in = tz - (ty - y_in) * slope
    gusset = [(y_in, z_in), (ty, tz), (AX_Y, AX_Z), (y_in, AX_Z)]

    xk = lid_knuckle_len / 2 + knuckle_gap      # inner end of the box knuckles
    for x0, x1 in ((-L / 2, -xk), (xk, L / 2)):
        body += x_cyl(knuckle_r, x0, x1)
        body += x_prism(gusset, x0, x1)
    body -= pin_hole(-L, L, up=+1)              # box prints as modeled
    return body


def make_lid():
    body = Pos(0, 0, H) * Box(L, W, LID_T, align=on_plate)
    x0, x1 = -lid_knuckle_len / 2, lid_knuckle_len / 2
    top = H + LID_T
    # Web from the lid's back edge to the knuckle; the corner facing the lid top is squared off
    # so the lid can print top-down with a flat knuckle base.
    web = [(W / 2 - 1, H), (AX_Y, H), (AX_Y, AX_Z), (AX_Y + knuckle_r, AX_Z),
           (AX_Y + knuckle_r, top), (W / 2 - 1, top)]
    body += x_cyl(knuckle_r, x0, x1)
    body += x_prism(web, x0, x1)
    body -= pin_hole(-L, L, up=-1)              # lid prints upside down
    return body


def make_pin():
    length = L - 1
    return x_cyl(pin_d / 2, -length / 2, length / 2)


def model():
    box = ps.Part("Box", make_box())                         # open top up
    lid = ps.Part("Lid", make_lid(), print_down="+Z")        # top face on the plate
    pin = ps.Part("Pin", make_pin(), print_down="-X", spares=1)  # standing on its end

    hinge_axis = Axis((0, AX_Y, AX_Z), (-1, 0, 0))           # positive = lid front goes up
    return ps.Assembly("Hinge box", [box, lid, pin], joints=[
        ps.Joint(pin, box, "sliding"),
        ps.Joint(pin, lid, "sliding"),
        ps.Joint(lid, box, "hinge", axis=hinge_axis, range=(0, open_angle)),
        ps.Joint(lid, box, "rest"),                          # closed lid sits on the rim
    ])
