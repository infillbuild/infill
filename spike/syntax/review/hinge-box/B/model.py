from math import cos, radians, sin

from build123d import *
from partsmith import param, Part, Assembly, Joint, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

box_l = param("box_l", 60, unit="mm", doc="outside length (hinge side)")
box_w = param("box_w", 40, unit="mm", doc="outside width")
box_h = param("box_h", 25, unit="mm", doc="outside height")
wall = param("wall", 2, unit="mm", doc="wall and floor thickness")
lid_t = param("lid_t", 3, unit="mm", doc="lid thickness")
pin_d = param("pin_d", 3, unit="mm", doc="hinge pin diameter")
knuckle_r = param("knuckle_r", 3, unit="mm", doc="outer radius of the hinge knuckles")
knuckle_gap = param("knuckle_gap", 0.3, unit="mm", doc="gap between neighboring knuckles")
lid_knuckle_l = param("lid_knuckle_l", 20, unit="mm", doc="length of the middle (lid) knuckle")
gusset_angle = param("gusset_angle", 40, unit="deg", min=0, max=45,
                     doc="slope of the support under the box knuckles, from vertical")


def model():
    back_y = box_w / 2                        # outer face of the hinge-side wall
    axis_y = back_y + knuckle_r + knuckle_gap  # knuckles clear the box wall / lid edge
    axis_z = box_h                             # hinge axis on the box/lid split plane
    hole_r = pin_d / 2 + clearance("sliding")

    def along_x(shape_2d, x0, length):
        """Extrude a profile drawn in (y, z) coordinates along +X starting at x0."""
        return Pos(x0, 0, 0) * extrude(Plane.YZ * shape_2d, amount=length)

    def pin_hole(x0, length):
        return along_x(Pos(axis_y, axis_z) * Circle(hole_r), x0 - 1, length + 2)

    # --- Box: open shell plus two end knuckles with a sloped support underneath ---
    box_shape = Box(box_l, box_w, box_h, align=on_plate)
    box_shape -= Pos(0, 0, wall) * Box(box_l - 2 * wall, box_w - 2 * wall, box_h, align=on_plate)

    a = radians(gusset_angle)
    tangent = (axis_y + knuckle_r * cos(a), axis_z - knuckle_r * sin(a))
    run = (tangent[0] - back_y) / sin(a)
    gusset_bottom_z = tangent[1] - run * cos(a)
    # counter-clockwise so the face normal matches the circle and they fuse into one profile
    box_knuckle_profile = Pos(axis_y, axis_z) * Circle(knuckle_r) + Polygon(
        (back_y, gusset_bottom_z), tangent, (axis_y, axis_z), (back_y, axis_z), align=None
    )
    box_knuckle_l = (box_l - lid_knuckle_l) / 2 - knuckle_gap
    for x0 in (-box_l / 2, lid_knuckle_l / 2 + knuckle_gap):
        box_shape += along_x(box_knuckle_profile, x0, box_knuckle_l)
        box_shape -= pin_hole(x0, box_knuckle_l)

    # --- Lid: plate plus middle knuckle; flat top so it prints upside down ---
    lid_shape = Pos(0, 0, box_h) * Box(box_l, box_w, lid_t, align=on_plate)
    lid_knuckle_profile = Pos(axis_y, axis_z) * Circle(knuckle_r) + Polygon(
        (back_y, axis_z), (axis_y + knuckle_r, axis_z),
        (axis_y + knuckle_r, axis_z + lid_t), (back_y, axis_z + lid_t), align=None
    )
    lid_shape += along_x(lid_knuckle_profile, -lid_knuckle_l / 2, lid_knuckle_l)
    lid_shape -= pin_hole(-lid_knuckle_l / 2, lid_knuckle_l)

    # --- Pin: modeled standing on the origin, printed upright (no overhangs) ---
    pin_shape = Cylinder(pin_d / 2, box_l, align=on_plate)

    box = Part("Box", box_shape)                     # open top up
    lid = Part("Lid", lid_shape, print_down="+Z")   # printed upside down, top face on the plate
    pin = Part("Pin", pin_shape, print_down="-Z")   # printed standing on its end
    pin_in_hinge = pin.at(Pos(-box_l / 2, axis_y, axis_z) * Rot(0, 90, 0))

    return Assembly(
        "Hinged box",
        [box, lid, pin_in_hinge],
        joints=[
            Joint(pin_in_hinge, box, "sliding"),
            Joint(pin_in_hinge, lid, "sliding"),
        ],
    )
