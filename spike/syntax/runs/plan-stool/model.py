from math import cos, sin, radians

from build123d import *
from partsmith import param, Part, Assembly, Joint, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

leg_d = param("leg_d", 6, unit="mm", min=3, max=12, doc="Leg diameter")
leg_len = param("leg_len", 45, unit="mm", min=10, max=200, doc="Leg length")

SEAT_D = 60
SEAT_T = 5
SEAT_CHAMFER = 1
SOCKET_DEPTH = 4
LEG_CIRCLE_D = 40
LEG_COUNT = 4


def leg_positions():
    r = LEG_CIRCLE_D / 2
    return [
        (r * cos(radians(a)), r * sin(radians(a)))
        for a in (45 + i * 360 / LEG_COUNT for i in range(LEG_COUNT))
    ]


def model():
    # Seat, modeled with its underside at z = 0.
    seat_shape = Cylinder(SEAT_D / 2, SEAT_T, align=on_plate)
    seat_shape = chamfer(seat_shape.edges().group_by(Axis.Z)[-1], length=SEAT_CHAMFER)
    socket_r = leg_d / 2 + clearance("press")
    for x, y in leg_positions():
        seat_shape -= Pos(x, y, 0) * Cylinder(socket_r, SOCKET_DEPTH, align=on_plate)

    # Leg, modeled standing at the origin with its bottom at z = 0.
    leg = Part("Leg", Cylinder(leg_d / 2, leg_len, align=on_plate))
    legs = [leg.at(Pos(x, y, 0)) for x, y in leg_positions()]

    # Legs fully inserted: leg tops touch the socket bottoms.
    seat = Part("Seat", seat_shape).at(Pos(0, 0, leg_len - SOCKET_DEPTH))

    return Assembly(
        "Miniature stool",
        [seat, *legs],
        joints=[Joint(seat, l, "press") for l in legs],
    )
