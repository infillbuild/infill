from math import cos, radians, sin

from build123d import *
from partsmith import param, Part, Assembly, Joint, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

leg_d = param("leg_d", 6, unit="mm", min=3, max=12, doc="Leg diameter")
leg_len = param("leg_length", 45, unit="mm", min=15, max=150, doc="Leg length")

SEAT_D = 60
SEAT_T = 5
SEAT_CHAMFER = 1
LEG_CIRCLE_D = 40
SOCKET_DEPTH = 4
LEG_COUNT = 4


def model():
    # Seat, modeled with its underside at z = 0.
    seat_shape = Cylinder(SEAT_D / 2, SEAT_T, align=on_plate)
    seat_shape = chamfer(seat_shape.edges().sort_by(Axis.Z)[-1], length=SEAT_CHAMFER)

    leg_xy = [
        (LEG_CIRCLE_D / 2 * cos(radians(a)), LEG_CIRCLE_D / 2 * sin(radians(a)))
        for a in (i * 360 / LEG_COUNT for i in range(LEG_COUNT))
    ]
    socket_r = leg_d / 2 + clearance("press")
    for x, y in leg_xy:
        seat_shape -= Pos(x, y, 0) * Cylinder(socket_r, SOCKET_DEPTH, align=on_plate)

    # Printed upside down: flat top on the plate, sockets open upward (no bridged
    # socket ceilings); the 45 deg chamfer is the only downward-facing surface.
    seat = Part("Seat", seat_shape, print_down="+Z")

    # Legs printed standing up.
    leg = Part("Leg", Cylinder(leg_d / 2, leg_len, align=on_plate), print_down="-Z")

    # Assembled: leg bottoms at z = 0, leg tops bottomed out in the sockets.
    seat_z = leg_len - SOCKET_DEPTH
    seat_inst = seat.at(Pos(0, 0, seat_z))
    legs = [leg.at(Pos(x, y, 0)) for x, y in leg_xy]

    return Assembly(
        "Miniature stool",
        [seat_inst, *legs],
        joints=[Joint(seat_inst, l, "press") for l in legs],
    )
