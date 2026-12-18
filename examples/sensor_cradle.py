"""Cradle for a round sensor puck: a printed part designed around something that already exists.

The puck is an infill.ReferencePart: a part that isn't printed. It sits in the assembly where the real
one goes, so every build checks the fit: the loose fit around it, and that it rests on the floor of the
cup. It gets no print checks and is left off the plate and out of exports. Change the puck's size and
the cradle follows.
"""

from build123d import *
import infill

puck_d = infill.param("puck_d", 60.0, unit="mm", min=30, max=120, doc="Diameter of the sensor")
puck_h = infill.param("puck_h", 22.0, unit="mm", min=10, max=60, doc="Height of the sensor")
wall = infill.param("wall", 2.4, unit="mm", min=1.2, max=5, doc="Wall thickness")
rim = infill.param("rim", 10.0, unit="mm", min=4, max=30, doc="How far the cup comes up the sensor")

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
floor = 3.0
cable_w = 12.0  # slot for the cable, at the back
gap = infill.clearance("loose")  # per side: the sensor drops in and lifts out
inner_r = puck_d / 2 + gap


def sensor_shape():
    """The sensor as measured: a puck with a rounded top edge, sitting on the floor of the cup."""
    puck = Cylinder(puck_d / 2, puck_h, align=on_plate)
    puck = fillet(puck.edges().sort_by(Axis.Z)[-1], radius=min(6, puck_h / 3))
    return Pos(0, 0, floor) * puck


def cradle_shape():
    cup = Cylinder(inner_r + wall, floor + rim, align=on_plate)
    cup -= Pos(0, 0, floor) * Cylinder(inner_r, rim, align=on_plate)
    # The cable leaves through a slot in the back wall, open at the top.
    cup -= Pos(0, inner_r + wall / 2, floor) * Box(cable_w, wall * 3, rim, align=on_plate)
    return chamfer(cup.edges().group_by(Axis.Z)[0], length=0.4)


def model():
    cradle = infill.Part("Cradle", cradle_shape(), print_down="-Z", color="#4C8BF5")
    sensor = infill.ReferencePart("Sensor", sensor_shape())
    return infill.Assembly(
        "Sensor cradle",
        [cradle, sensor],
        joints=[infill.Joint(sensor, cradle, "loose"), infill.Joint(sensor, cradle, "rest")],
    )
