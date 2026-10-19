from math import sqrt

from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Box / lid
L = ps.param("length", 60, unit="mm", doc="outside length (X)")
W = ps.param("width", 40, unit="mm", doc="outside width (Y)")
H = ps.param("height", 25, unit="mm", doc="box outside height (Z)")
wall = ps.param("wall", 2, unit="mm", doc="box wall and floor thickness")
lid_t = ps.param("lid_t", 3, unit="mm", doc="lid thickness")

# Hinge
pin_d = ps.param("pin_d", 3, unit="mm", doc="pin diameter")
knuckle_r = ps.param("knuckle_r", 3.5, unit="mm", doc="knuckle outer radius")
knuckle_gap = ps.param("knuckle_gap", 0.3, unit="mm", doc="gap between neighbouring knuckles")
axis_gap = ps.param("axis_gap", 0.5, unit="mm", doc="gap between knuckles and the box back wall")

hole_r = pin_d / 2 + ps.clearance("sliding")

# Hinge axis runs along the back long side (+Y), at the box/lid seam.
axis_y = W / 2 + knuckle_r + axis_gap
axis_z = H
lid_knuckle_len = L / 3 - knuckle_gap
box_knuckle_len = (L - lid_knuckle_len) / 2 - knuckle_gap
box_knuckle_x = L / 2 - box_knuckle_len / 2


def along_x(shape, x=0.0):
    """Turn a Z-axis shape so it runs along X and put it on the hinge axis."""
    return Pos(x, axis_y, axis_z) * Rot(0, 90, 0) * shape


def teardrop_hole(length, point_up=True):
    """Horizontal hole along X on the hinge axis, pointed top for support-free printing."""
    r = hole_r
    c = r / sqrt(2)
    profile = Circle(r) + Polygon((-c, c), (0, r * sqrt(2)), (c, c))
    if not point_up:
        profile = Rot(0, 0, 180) * profile
    hole = extrude(Plane.YZ * profile, amount=length / 2, both=True)
    return Pos(0, axis_y, axis_z) * hole


def box_knuckle(x):
    """Knuckle on the box: cylinder + 45 degree gusset down into the back wall."""
    t = knuckle_r / sqrt(2)                   # tangent point of the 45 degree gusset
    dy_wall = W / 2 - wall / 2 - axis_y       # reach halfway into the wall
    dz_wall = -t - (t - dy_wall)
    gusset = extrude(Plane.YZ * Polygon((dy_wall, dz_wall), (t, -t), (0, 0), (dy_wall, 0)),
                     amount=box_knuckle_len / 2, both=True)
    gusset = Pos(x, axis_y, axis_z) * gusset
    return along_x(Cylinder(knuckle_r, box_knuckle_len), x) + gusset


def lid_knuckle():
    """Knuckle on the lid: cylinder + web to the lid, flat with the lid top."""
    cyl = along_x(Cylinder(knuckle_r, lid_knuckle_len))
    web_y0 = W / 2 - 0.5
    web_y1 = axis_y + knuckle_r
    web = Pos(0, (web_y0 + web_y1) / 2, axis_z) * Box(lid_knuckle_len, web_y1 - web_y0, lid_t,
                                                       align=on_plate)
    above = Pos(0, axis_y, H + lid_t) * Box(lid_knuckle_len + 1, 4 * knuckle_r, 2 * knuckle_r,
                                            align=on_plate)
    return cyl + web - above


def model():
    # Box: floor at z = 0, open top at z = H.
    body = Box(L, W, H, align=on_plate) - Pos(0, 0, wall) * Box(L - 2 * wall, W - 2 * wall, H,
                                                                align=on_plate)
    for x in (-box_knuckle_x, box_knuckle_x):
        body += box_knuckle(x)
    body -= teardrop_hole(L + 2, point_up=True)          # printed floor-down: point to +Z

    # Lid: modeled closed, resting on the box (z = H .. H + lid_t).
    lid_shape = Pos(0, 0, H) * Box(L, W, lid_t, align=on_plate) + lid_knuckle()
    lid_shape -= teardrop_hole(L + 2, point_up=False)    # printed top-down: point to -Z

    # Pin: modeled in place along the hinge axis.
    pin_shape = along_x(Cylinder(pin_d / 2, L))

    box = ps.Part("Box", body)
    lid = ps.Part("Lid", lid_shape, print_down="upside_down")
    pin = ps.Part("Pin", pin_shape, print_down="on_left", spares=1)

    hinge_axis = Axis((0, axis_y, axis_z), (-1, 0, 0))   # -X so positive angles lift the front

    return ps.Assembly(
        "Hinge box",
        [box, lid, pin],
        joints=[
            ps.Joint(lid, box, "hinge", axis=hinge_axis, range=(0, 110)),
            ps.Joint(lid, box, "rest"),
            ps.Joint(pin, box, "sliding"),
            ps.Joint(pin, lid, "sliding"),
        ],
    )
