from build123d import *
from partsmith import param, part, assembly, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
peg_d = param("peg_d", 6, unit="mm")

plate_shape = Box(60, 30, 5, align=on_plate)
for x in (-15, 15):
    plate_shape -= Pos(x, 0, 2) * Cylinder(peg_d / 2 + clearance("press"), 3, align=on_plate)

plate = part("Plate", plate_shape)
peg = part("Peg", Cylinder(peg_d / 2, 20, align=on_plate), print_down="-Z")

base = assembly.add(plate)
for x in (-15, 15):
    p = assembly.add(peg, at=Pos(x, 0, 2))
    assembly.join(base, p, "press")
