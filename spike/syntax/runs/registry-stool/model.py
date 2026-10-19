from math import cos, sin, radians

from build123d import *
from partsmith import param, part, assembly, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

# Tunables
leg_d = param("leg_d", 6, unit="mm", min=3, max=12, doc="Leg diameter")
leg_len = param("leg_len", 45, unit="mm", min=15, max=200, doc="Leg length")

# Fixed dimensions from the spec
seat_d = 60
seat_t = 5
seat_chamfer = 1
socket_depth = 4
leg_circle_d = 40
leg_count = 4

leg_xy = [
    (leg_circle_d / 2 * cos(radians(a)), leg_circle_d / 2 * sin(radians(a)))
    for a in range(0, 360, 360 // leg_count)
]

# Seat, modeled with its underside at z = 0
seat_shape = Cylinder(seat_d / 2, seat_t, align=on_plate)
seat_shape = chamfer(seat_shape.edges().group_by(Axis.Z)[-1], length=seat_chamfer)
socket_r = leg_d / 2 + clearance("press")
for x, y in leg_xy:
    seat_shape -= Pos(x, y, 0) * Cylinder(socket_r, socket_depth, align=on_plate)

# Sockets open on the underside, so print the seat upside down (top on the plate):
# sockets then point up and the 1 mm 45-degree chamfer is the only downward face.
seat = part("Seat", seat_shape, print_down="+Z")

# Leg, modeled standing at the origin, printed upright
leg = part("Leg", Cylinder(leg_d / 2, leg_len, align=on_plate), print_down="-Z")

# Assembly: leg bottoms at z = 0, legs fully inserted into the 4 mm sockets
seat_inst = assembly.add(seat, at=Pos(0, 0, leg_len - socket_depth))
for x, y in leg_xy:
    l = assembly.add(leg, at=Pos(x, y, 0))
    assembly.join(seat_inst, l, "press")
