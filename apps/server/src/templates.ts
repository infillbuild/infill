export const STARTER_MODEL = `from build123d import *
from partsmith import param, part

# Units are mm. Z is up; the build plate is the XY plane at z = 0.
width = param("width", 40, unit="mm", min=10, max=200, doc="Outer width (X)")
depth = param("depth", 30, unit="mm", min=10, max=200, doc="Outer depth (Y)")
height = param("height", 10, unit="mm", min=2, max=100, doc="Height (Z)")

with BuildPart() as body:
    Box(width, depth, height, align=(Align.CENTER, Align.CENTER, Align.MIN))
    fillet(body.edges().filter_by(Axis.Z), radius=3)
    # A small chamfer on the bottom edges counters elephant's foot.
    chamfer(body.edges().group_by(Axis.Z)[0], length=0.4)

part(body.part, name="Body", color="#4C8BF5")
`;
