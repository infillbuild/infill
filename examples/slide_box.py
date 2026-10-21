"""Box with a sliding lid: two parts, modeled where they sit when assembled.

The lid slides in along +X through the open front, guided by a groove in the side walls
and the back wall. Both parts print flat, open side up (print_down="-Z"). The groove is
sized with infill.clearance("sliding"), and the joint checks that gap.
"""

from build123d import *
import infill

length = infill.param("length", 80.0, unit="mm", min=30, max=200, doc="Outer length (X, slide direction)")
width = infill.param("width", 60.0, unit="mm", min=30, max=200, doc="Outer width (Y)")
height = infill.param("height", 40.0, unit="mm", min=15, max=150, doc="Outer height (Z)")
wall = infill.param("wall", 2.4, unit="mm", min=1.6, max=5, doc="Wall thickness")
floor_t = infill.param("floor", 2.0, unit="mm", min=1.2, max=5, doc="Floor thickness")
lid_t = infill.param("lid_t", 2.0, unit="mm", min=1.2, max=4, doc="Lid thickness")

gap = infill.clearance("sliding")  # per side, for the active printer and material
groove_d = wall / 2  # groove depth into the walls
lip = 1.2  # material left above the groove
groove_h = lid_t + 2 * gap
groove_z0 = height - lip - groove_h
groove_x0 = -length / 2 + wall - groove_d  # back end of the groove
groove_w = width - 2 * wall + 2 * groove_d


def box_shape() -> Part:
    with BuildPart() as box:
        Box(length, width, height, align=(Align.CENTER, Align.CENTER, Align.MIN))
        # Hollow out the inside, open at the top.
        with Locations((0, 0, floor_t)):
            Box(length - 2 * wall, width - 2 * wall, height, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        # Groove in both side walls and the back wall, running out through the front.
        with Locations((groove_x0, 0, groove_z0)):
            Box(length / 2 - groove_x0 + 1, groove_w, groove_h, align=(Align.MIN, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        # Open the front wall above the groove so the lid can slide in.
        with Locations((length / 2 - wall - 0.01, 0, groove_z0)):
            Box(wall + 1, groove_w, height, align=(Align.MIN, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        chamfer(box.edges().group_by(Axis.Z)[0], length=0.4)
    return box.part


def lid_shape() -> Part:
    """In place: in the groove, one gap from the back and the sides, flush with the front face."""
    lid_len = length / 2 - groove_x0 - gap
    lid_w = groove_w - 2 * gap
    x_mid = length / 2 - lid_len / 2
    with BuildPart() as lid:
        with Locations((x_mid, 0, groove_z0 + gap)):
            Box(lid_len, lid_w, lid_t, align=(Align.CENTER, Align.CENTER, Align.MIN))
        # Finger grip: a shallow slot near the front edge.
        with Locations((length / 2 - 6, 0, groove_z0 + gap + lid_t)):
            Box(3, lid_w * 0.5, 0.8, align=(Align.CENTER, Align.CENTER, Align.MAX), mode=Mode.SUBTRACT)
    return lid.part


def model():
    box = infill.Part("Box", box_shape(), print_down="-Z", color="#4C8BF5")
    lid = infill.Part("Lid", lid_shape(), print_down="-Z", color="#F59E0B")  # flat, grip up
    return infill.Assembly("Sliding-lid box", [box, lid], joints=[infill.Joint(lid, box, "sliding")])
