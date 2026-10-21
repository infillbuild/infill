"""Wall bracket that clips onto a 32 mm pipe, mounted with two M3 screws.

The bracket profile is drawn in XY and extruded up, so printed as modeled (print_down="-Z")
the clip ring needs no supports. The screw holes run horizontally (along Y).
"""

import math

from build123d import *
import infill

pipe_d = infill.param("pipe_d", 32.0, unit="mm", min=10, max=80, doc="Pipe outer diameter")
pipe_gap = infill.param("pipe_gap", 0.3, unit="mm", min=0, max=1, doc="Radial gap around the pipe")
wall = infill.param("wall", 3.2, unit="mm", min=1.6, max=6, doc="Clip ring wall thickness")
height = infill.param("height", 15.0, unit="mm", min=6, max=40, doc="Bracket height along the pipe (print height)")
plate_t = infill.param("plate_t", 4.0, unit="mm", min=2.4, max=8, doc="Back plate thickness")
standoff = infill.param("standoff", 6.0, unit="mm", min=0, max=40, doc="Gap between wall and pipe")
opening = infill.param("opening", 120.0, unit="deg", min=60, max=150, doc="Opening angle of the clip (mouth ≈ 85–90 % of pipe diameter)")

screw_d = 3.4  # M3 clearance hole
head_d = 6.6  # M3 countersunk head

r_in = pipe_d / 2 + pipe_gap
r_out = r_in + wall
ring_y = plate_t + standoff + r_out  # ring center, measured from the wall (y = 0)
screw_x = r_out + 5  # keep screws outside the ring so a screwdriver can reach them
plate_w = 2 * (screw_x + 5)


def bracket_shape() -> Part:
    with BuildPart() as bracket:
        with BuildSketch():
            Rectangle(plate_w, plate_t, align=(Align.CENTER, Align.MIN))
            with Locations((0, plate_t)):
                Rectangle(2 * r_out * 0.6, ring_y - plate_t, align=(Align.CENTER, Align.MIN))
            with Locations((0, ring_y)):
                Circle(r_out)
                Circle(r_in, mode=Mode.SUBTRACT)
            # Cut the clip opening on the side facing away from the wall.
            reach = 3 * r_out
            dx = reach * math.tan(math.radians(opening / 2))
            Polygon((0, ring_y), (dx, ring_y + reach), (-dx, ring_y + reach), align=None, mode=Mode.SUBTRACT)
        extrude(amount=height)

        # Round the clip tips so they don't scratch the pipe.
        tips = bracket.edges().filter_by(Axis.Z).filter_by_position(Axis.Y, ring_y, ring_y + r_out + 1)
        fillet(tips, radius=min(1.0, wall / 3))

        # M3 countersunk screw holes through the back plate, heads on the pipe side.
        for x in (-screw_x, screw_x):
            hole_plane = Plane(origin=(x, plate_t, height / 2), x_dir=(1, 0, 0), z_dir=(0, 1, 0))
            with Locations(hole_plane):
                CounterSinkHole(radius=screw_d / 2, counter_sink_radius=head_d / 2, depth=plate_t)

        # Small bottom chamfer against elephant's foot.
        chamfer(bracket.edges().group_by(Axis.Z)[0], length=0.4)
    return bracket.part


def model():
    bracket = infill.Part("Bracket", bracket_shape(), print_down="-Z", color="#4C8BF5")
    return infill.Assembly("Pipe bracket", [bracket])
