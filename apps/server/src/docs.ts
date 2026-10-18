// Reference material served by the `docs` MCP tool. Code examples are executed by scripts/check-docs.ts.

export const DOC_TOPICS = ["build123d", "partsmith", "printing", "pitfalls", "inspection"] as const;
export type DocTopic = (typeof DOC_TOPICS)[number];

export const DOCS: Record<DocTopic, string> = {
  build123d: `# build123d cheat sheet (build123d 0.13)

Units are mm. Z is up; parts sit on z = 0. Start every model with:

\`\`\`python
from build123d import *
from partsmith import param, part, clearance
\`\`\`

## Algebra style (preferred: explicit, no hidden context)

\`\`\`python
on_plate = (Align.CENTER, Align.CENTER, Align.MIN)        # centered in XY, bottom at z = 0
body = Box(60, 40, 10, align=on_plate)
body -= Pos(0, 0, 2) * Box(56, 36, 10, align=on_plate)    # hollow it out, 2 mm floor
body += Pos(30, 0, 0) * Cylinder(5, 10, align=on_plate)   # boss on the right side
body = fillet(body.edges().filter_by(Axis.Z), radius=1)   # round vertical edges
part(body, name="Tray")
\`\`\`

- Primitives: Box(x, y, z), Cylinder(radius, height), Cone(bottom_r, top_r, height), Sphere(r), Torus(major, minor). All take align=.
- Placement: Pos(x, y, z) * shape, Rot(rx, ry, rz) * shape (degrees), Location((x, y, z), (rx, ry, rz)). Combine: Pos(...) * Rot(...) * shape.
- Booleans: a + b, a - b, a & b (intersection).
- 2D: Rectangle(w, h), Circle(r), Polygon(*points, align=None), RegularPolygon(r, sides), SlotOverall(length, width), Text("abc", font_size).
- 2D → 3D: extrude(face, amount=h, dir=(0, 0, 1)), extrude(face, amount=h, both=True), revolve(face, axis=Axis.Z, revolution_arc=360).
- Sketch on another plane: Plane.XZ * Rectangle(10, 5) puts local (x, y) on global (x, z). Plane.XZ's normal is −Y; Plane.YZ's normal is +X.
- Edges: fillet(edges, radius=r), chamfer(edges, length=l). They return a new shape: body = fillet(...).
- Mirror: mirror(shape, about=Plane.YZ). Patterns: [Pos(x, 0, 0) * shape for x in (...)] and sum them with +.

## Selectors

- shape.faces(), .edges(), .vertices(), .solids()
- .sort_by(Axis.Z)[-1] → topmost; .sort_by(Axis.Z)[0] → bottom
- .group_by(Axis.Z)[0] → all items at the lowest Z (e.g. bottom edges for a chamfer)
- .filter_by(Axis.Z) → edges parallel to Z, or planar faces whose normal is ±Z
- .filter_by(GeomType.CIRCLE) / GeomType.LINE / GeomType.PLANE / GeomType.CYLINDER
- .filter_by_position(Axis.Y, minimum, maximum) → items located in a slab

## Builder style (fine for simple, flat-on-XY parts)

\`\`\`python
with BuildPart() as bp:
    Box(40, 30, 10, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with Locations((10, 0, 10)):
        Hole(radius=1.7)                       # M3 clearance hole straight down from the top face
    with BuildSketch(bp.faces().sort_by(Axis.Z)[-1]):
        Text("PS", font_size=8)
    extrude(amount=-0.6, mode=Mode.SUBTRACT)  # engrave 0.6 mm
part(bp.part, name="Plate")
\`\`\`

- Hole(radius, depth=None), CounterBoreHole(radius, counter_bore_radius, counter_bore_depth), CounterSinkHole(radius, counter_sink_radius) drill along −Z of the current location/plane.
- A Plane(origin=(x, y, z), z_dir=(0, 1, 0)) location makes holes go along −Y, etc.
- Mode.SUBTRACT / Mode.INTERSECT on any builder object.
- Keep BuildSketch inline inside BuildPart (see pitfalls).
`,

  partsmith: `# partsmith helper library

\`\`\`python
from partsmith import param, part, clearance, profile, interference, distance
\`\`\`

- param(name, default, unit="mm", min=..., max=..., choices=[...], doc="...") → value. Declares a user-tunable parameter shown in the UI. Values are clamped to min/max.
- part(shape, name="Body", color="#4C8BF5") → registers an output part. Every printable output needs one. Names must be unique.
- clearance(fit) → gap per side (mm) for the active material. fit: "press", "snug", "sliding", "loose".
  Example: a hole for a 3 mm pin that should turn freely → radius = 1.5 + clearance("sliding").
- profile() → active printer: .name, .build_volume, .nozzle, .layer_height, .material, .clearances, .min_wall, .max_overhang_deg.
- interference(a, b) → overlap volume in mm³ (0.0 when the shapes don't intersect).
- distance(a, b) → smallest distance in mm (0.0 when touching or overlapping).

Face and edge ids used by render(highlight=...) are indices into part.faces() / part.edges() in their natural order.
`,

  printing: `# FDM design rules (0.4 mm nozzle unless the profile says otherwise)

Orientation
- Choose the orientation first: the biggest flat face on the plate, load paths along layers (layers are weakest in Z).
- Parts must sit on z = 0 in their print orientation. Several parts go side by side, at least 5 mm apart.

Walls and features
- Walls ≥ 1.2 mm (3 lines); 0.8 mm (2 lines) is the minimum. Make walls multiples of 0.4 mm.
- Minimum feature/pin diameter ≈ 2 mm; text strokes ≥ 0.6 mm wide, embossed/engraved ≥ 0.4 mm deep.
- Floors/roofs ≥ 0.8 mm (4 layers at 0.2 mm).

Overhangs and bridges
- Overhangs up to 45° from vertical print without support. Use 45° chamfers instead of flat undersides.
- Bridges (flat spans supported at both ends) up to ~10 mm print fine; longer ones sag.
- Horizontal holes: up to ~5 mm diameter print fine; bigger ones need a teardrop (45° pointed top) or flat top.
- Pointed (gothic) arches instead of round arches for openings in vertical walls.

Fits (per-side clearance, PLA; PETG/ABS about 0.05 mm more; get exact values with clearance())
- press 0.1 · snug 0.15 · sliding 0.2 · loose 0.3 mm. Print-in-place hinges: 0.3–0.4 mm.
- M3 screw clearance hole 3.4 mm; M3 heat-set insert hole ~4.0 mm (check insert datasheet); M3 nut trap 5.7 mm across flats + 0.2.
- Snap-fit clips: the mouth ≈ 85–90 % of the diameter it grips; walls 1.6–3 mm so they flex.

First layer
- Chamfer bottom edges 0.3–0.5 mm against elephant's foot (don't fillet edges on the plate).
- Avoid tiny contact areas on the plate; add a brim-friendly flat base for tall thin parts.

Assembly
- Leave tool access to screws (screwdriver shaft ≈ 5–6 mm).
- Split parts that don't fit the build volume; add pins/dowels with "snug" clearance for alignment.
`,

  pitfalls: `# build123d pitfalls that fail silently

1. Builder context + helper functions. A helper that builds BuildSketch(Plane.XZ), returns sk.sketch, and is add()/insert()-ed into a BuildPart: extrude() then uses the part's XY workplane and the cut has zero volume. Use the algebra style (body -= extrude(Plane.XZ * profile, ...)) or keep BuildSketch inline.
2. Mirrored polygons flip their normal. Polygon points in the opposite order face −Z and extrude(amount=…) goes down. Pass dir=(0, 0, 1).
3. Centered by default. Box/Cylinder are centered on the origin; use align=(Align.CENTER, Align.CENTER, Align.MIN) to sit on z = 0.
4. add() is deprecated; use insert().
5. fillet/chamfer return new shapes in algebra style: body = fillet(...), not fillet(...) alone.
6. A boolean that "works" can still be wrong. After every build check: 1 solid per part, lowest point z = 0, plausible volume. Use query and render(section=...) when unsure.
7. Fillet radius too large for the adjacent faces raises "Failed creating a fillet"; use a smaller radius or fillet fewer edges.
`,

  inspection: `# Checking your work

- build(summary) returns sizes, volumes, solid counts, overhang/thin-wall warnings and a 4-view render (iso + orthographic front/top/right with dimensions and an axis triad).
- render(views=["front"], section={"axis": "y", "offset": 0}) cuts the model to show the inside; the cut faces the matching standard view (x → right, y → front, z → top).
- render(overhangs=true) paints unsupported overhangs red. render(highlight=[{"part": "Body", "faces": [3, 7]}]) highlights faces (ids = indices into part.faces()).
- query(code) runs Python against the last build. Available: parts (dict name → shape), everything from build123d, interference, distance, clearance, profile. The last expression's value is returned.
- resolve_link(url) turns a link the user pasted into entity descriptions with a selector each, e.g. parts["Body"].faces().sort_by(Axis.Z)[-1]. Selectors run in query; in model.py, select the same entity from your own variables (body.faces().sort_by(Axis.Z)[-1]).

\`\`\`python
# Sliding-lid box: put the lid where it ends up when closed and check nothing collides.
box, lid = parts["Box"], parts["Lid"]
bb = lid.bounding_box()
closed = Pos(40 - bb.max.X, -bb.center().Y, 36.6) * lid   # front flush, centered, resting in the groove
print("interference:", interference(box, closed))           # 0.0 → it fits
box.faces().sort_by(Axis.Z)[-3:]                            # the three highest faces
\`\`\`
`,
};

export function docsIndex(): string {
  return [
    "Topics (call docs with one of these):",
    "- build123d: cheat sheet of the modeling API (algebra and builder style, selectors)",
    "- partsmith: param, part, clearance, profile, interference, distance",
    "- printing: FDM design rules (walls, overhangs, holes, fits, first layer)",
    "- pitfalls: build123d mistakes that fail silently",
    "- inspection: how to verify a model with build, render and query",
  ].join("\n");
}
