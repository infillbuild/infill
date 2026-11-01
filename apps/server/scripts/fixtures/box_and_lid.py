"""Test part 2: box with a sliding lid (two parts, real clearances).

The lid slides in along +X through the open front, guided by grooves in the
side walls and the back wall. Both parts print flat, open side up.
"""

from build123d import *
from infill import Assembly, Part, param

length = param("length", 80.0, unit="mm", min=30, max=200, doc="Outer length (X, slide direction)")
width = param("width", 60.0, unit="mm", min=30, max=200, doc="Outer width (Y)")
height = param("height", 40.0, unit="mm", min=15, max=150, doc="Outer height (Z)")
wall = param("wall", 2.4, unit="mm", min=1.6, max=5, doc="Wall thickness")
floor_t = param("floor", 2.0, unit="mm", min=1.2, max=5, doc="Floor thickness")
lid_t = param("lid_t", 2.0, unit="mm", min=1.2, max=4, doc="Lid thickness")
clr = param("clearance", 0.2, unit="mm", min=0.05, max=0.6, doc="Sliding clearance per side")

groove_d = wall / 2  # groove depth into the walls
lip = 1.2  # material left above the groove
groove_h = lid_t + 2 * clr
groove_z0 = height - lip - groove_h

with BuildPart() as box:
    Box(length, width, height, align=(Align.CENTER, Align.CENTER, Align.MIN))
    # Hollow out the inside, open at the top.
    with Locations((0, 0, floor_t)):
        Box(length - 2 * wall, width - 2 * wall, height, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
    # Groove in both side walls and the back wall, running out through the front.
    groove_x0 = -length / 2 + wall - groove_d
    groove_len = length / 2 - groove_x0 + 1
    with Locations((groove_x0, 0, groove_z0)):
        Box(groove_len, width - 2 * wall + 2 * groove_d, groove_h, align=(Align.MIN, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
    # Open the front wall above the groove so the lid can slide in.
    with Locations((length / 2 - wall - 0.01, 0, groove_z0)):
        Box(wall + 1, width - 2 * wall + 2 * groove_d, height, align=(Align.MIN, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
    chamfer(box.edges().group_by(Axis.Z)[0], length=0.4)

# The lid: groove-to-groove width minus clearance, from the back groove to the front face.
lid_len = length / 2 - groove_x0 - clr
lid_w = width - 2 * wall + 2 * groove_d - 2 * clr
with BuildPart() as lid:
    with Locations((0, width / 2 + 8 + lid_w / 2, 0)):
        Box(lid_len, lid_w, lid_t, align=(Align.CENTER, Align.CENTER, Align.MIN))
    # Finger grip: a shallow slot near the front edge.
    with Locations((lid_len / 2 - 6, width / 2 + 8 + lid_w / 2, lid_t)):
        Box(3, lid_w * 0.5, 0.8, align=(Align.CENTER, Align.CENTER, Align.MAX), mode=Mode.SUBTRACT)


def model():
    return Assembly("Box with lid", [Part("Box", box.part, color="#4C8BF5"), Part("Lid", lid.part, color="#F59E0B")])


# Sanity checks a human would do with calipers.
print(f"groove width {width - 2 * wall + 2 * groove_d:.2f}, lid width {lid_w:.2f} -> side gap {clr:.2f}")
print(f"groove height {groove_h:.2f}, lid thickness {lid_t:.2f}")
