from build123d import *
from partsmith import param, Part, Assembly, Joint, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
peg_d = param("peg_d", 6, unit="mm")

def model():
    plate_shape = Box(60, 30, 5, align=on_plate)
    for x in (-15, 15):
        plate_shape -= Pos(x, 0, 2) * Cylinder(peg_d / 2 + clearance("press"), 3, align=on_plate)

    plate = Part("Plate", plate_shape)
    peg = Part("Peg", Cylinder(peg_d / 2, 20, align=on_plate), print_down="-Z")
    pegs = [peg.at(Pos(x, 0, 2)) for x in (-15, 15)]

    return Assembly("Peg board", [plate, *pegs], joints=[Joint(plate, p, "press") for p in pegs])
