from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
peg_d = ps.param("peg_d", 6, unit="mm")

def model():
    board = Box(60, 30, 5, align=on_plate)
    for x in (-15, 15):
        board -= Pos(x, 0, 2) * Cylinder(peg_d / 2 + ps.clearance("press"), 3, align=on_plate)
    cover = Box(60, 30, 2, align=on_plate) - Pos(0, 0, -1) * Box(50, 20, 2, align=on_plate)   # a recess underneath

    plate = ps.Part("Plate", board)
    peg = ps.Part("Peg", Cylinder(peg_d / 2, 20, align=on_plate), spares=1)
    lid = ps.Part("Cover", cover, print_down="upside_down")      # recess faces up on the plate
    pegs = [peg.at(Pos(x, 0, 2)) for x in (-15, 15)]
    top = lid.at(Pos(0, 0, 21), name="Top cover")       # recess ceiling rests on the peg tops (z = 22)

    return ps.Assembly("Peg board", [plate, *pegs, top],
                       joints=[ps.Joint(plate, p, "press") for p in pegs] + [ps.Joint(top, pegs[0], "rest"), ps.Joint(top, pegs[1], "rest")])
