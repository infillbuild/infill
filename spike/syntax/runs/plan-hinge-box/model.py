from math import radians, sin, cos, tan

from build123d import *
from partsmith import param, Part, Assembly, Joint, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Box / lid
L, W, H = 60, 40, 25  # outside length (X), depth (Y), height (Z)
wall = param("wall", 2, unit="mm", min=1.2, max=4, doc="Box wall and floor thickness")
lid_t = param("lid_t", 3, unit="mm", min=2, max=5, doc="Lid thickness")

# Hinge (along the back long side, +Y)
pin_d = param("pin_d", 3, unit="mm", doc="Hinge pin diameter")
knuckle_od = param("knuckle_od", 7, unit="mm", min=5.5, max=9, doc="Knuckle outer diameter")
knuckle_gap = param("knuckle_gap", 0.3, unit="mm", doc="Gap between neighbouring knuckles and to the box wall")
lid_knuckle_len = param("lid_knuckle_len", 20, unit="mm", doc="Length of the middle (lid) knuckle")
gusset_angle = 55  # degrees from horizontal for the support under the box knuckles


def along_x(face, x0, length):
    """Extrude a YZ-profile (u = Y, v = Z) along +X from x = x0."""
    return extrude(Plane.YZ.offset(x0) * face, amount=length)


def model():
    r = knuckle_od / 2
    back = W / 2                       # outer face of the back wall
    ay = back + knuckle_gap + r        # hinge axis Y (knuckles clear the wall by knuckle_gap)
    az = H + lid_t - r                 # hinge axis Z (knuckle tops flush with the lid top)
    hole_r = pin_d / 2 + clearance("sliding")
    hole = Pos(0, ay, az) * Rot(0, 90, 0) * Cylinder(hole_r, L + 2)

    # --- Box: open shell + two end knuckles with a 55deg gusset underneath (no supports)
    shell = Box(L, W, H, align=on_plate) - Pos(0, 0, wall) * Box(L - 2 * wall, W - 2 * wall, H, align=on_plate)
    a = radians(gusset_angle)
    tx, tz = ay + r * sin(a), az - r * cos(a)          # tangent point of the gusset line on the knuckle
    zb = tz - (tx - back) * tan(a)                      # where the gusset meets the wall
    gusset = Polygon((back, zb), (tx, tz), (ay, az), (back, az), align=None)
    box_profile = Pos(ay, az) * Circle(r) + gusset

    side_len = L / 2 - lid_knuckle_len / 2 - knuckle_gap
    box_shape = shell
    box_shape += along_x(box_profile, -L / 2, side_len)
    box_shape += along_x(box_profile, L / 2 - side_len, side_len)
    box_shape -= hole

    # --- Lid: plate + middle knuckle; knuckle top is squared off so the lid prints flat upside down
    lid_profile = (
        Pos(ay, az) * Circle(r)
        + Pos(ay - r, az) * Rectangle(2 * r, r, align=(Align.MIN, Align.MIN))
        + Pos(back, H) * Rectangle(ay + r - back, lid_t, align=(Align.MIN, Align.MIN))
    )
    lid_shape = Pos(0, 0, H) * Box(L, W, lid_t, align=on_plate)
    lid_shape += along_x(lid_profile, -lid_knuckle_len / 2, lid_knuckle_len)
    lid_shape -= hole

    # --- Pin: straight, slightly shorter than the hinge, chamfered ends
    pin_shape = Pos(0, ay, az) * Rot(0, 90, 0) * Cylinder(pin_d / 2, L - 1)
    pin_shape = chamfer(pin_shape.edges().filter_by(GeomType.CIRCLE), 0.3)

    box = Part("Box", box_shape)
    lid = Part("Lid", lid_shape)
    pin = Part("Pin", pin_shape)

    return Assembly(
        "Hinged box",
        [box, lid, pin],
        joints=[Joint(pin, box, "sliding"), Joint(pin, lid, "sliding")],
    )
