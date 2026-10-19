export const STARTER_MODEL = `from build123d import *
import partsmith as ps

# Units are mm, Z is up. Model parts anywhere; print_down says which of a part's own
# axes faces the build plate: "-Z" as modeled, "+Z" upside down, "-X" ... "+Y" on a side.
width = ps.param("width", 40, unit="mm", min=10, max=200, doc="Outer width (X)")
depth = ps.param("depth", 30, unit="mm", min=10, max=200, doc="Outer depth (Y)")
height = ps.param("height", 10, unit="mm", min=2, max=100, doc="Height (Z)")


def body_shape():
    with BuildPart() as body:
        Box(width, depth, height, align=(Align.CENTER, Align.CENTER, Align.MIN))
        fillet(body.edges().filter_by(Axis.Z), radius=3)
        # A small chamfer on the bottom edges counters elephant's foot.
        chamfer(body.edges().group_by(Axis.Z)[0], length=0.4)
    return body.part


def model():
    body = ps.Part("Body", body_shape(), print_down="-Z", color="#4C8BF5")
    return ps.Assembly("Starter", [body])
`;
