// Reference material served by the `docs` MCP tool. Code examples are executed by scripts/check-docs.ts.

export const DOC_TOPICS = ["model", "orientation", "joints", "build123d", "infill", "printing", "pitfalls", "checks", "inspection"] as const;
export type DocTopic = (typeof DOC_TOPICS)[number];

export const DOCS: Record<DocTopic, string> = {
    model: `# Model scripts: parts, instances, assembly

A model script is plain build123d plus a function model() that returns what gets printed and how it fits together.

\`\`\`python
from build123d import *
import infill

leg_d = infill.param("leg_d", 6.0, unit="mm", min=4, max=10, doc="Leg diameter")
leg_len = infill.param("leg_len", 45.0, unit="mm", min=20, max=120, doc="Leg length")
on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
leg_spots = PolarLocations(20, 4, start_angle=45)

def seat_shape():                                   # plain build123d
    seat = Cylinder(30, 5, align=on_plate)
    seat = chamfer(seat.edges().sort_by(Axis.Z)[-1], length=1)
    for spot in leg_spots:
        seat -= spot * Cylinder(leg_d / 2 + infill.clearance("press"), 4, align=on_plate)
    return seat

def model():
    seat = infill.Part("Seat", seat_shape(), print_down="+Z")   # upside down: the sockets open upward
    leg = infill.Part("Leg", Cylinder(leg_d / 2, leg_len, align=on_plate), spares=1)

    top = seat.at(Pos(0, 0, leg_len - 4))
    legs = [leg.at(spot) for spot in leg_spots]             # 4 instances → 4 printed, plus 1 spare

    return infill.Assembly("Stool", [top, *legs],
                           joints=[infill.Joint(top, l, "press") for l in legs])
\`\`\`

| API | Meaning |
|---|---|
| infill.Part(name, shape, print_down="-Z", spares=0, material=None, color=None) | One printed object. |
| infill.ReferencePart(name, shape, color=None) | Something the design fits around that isn't printed: a device, a rail, a shelf. See "Reference parts" below. |
| part.at(placement=None, name=None) | One instance in the assembly. Placement: Pos(...), Rot(...), Pos(...) * Rot(...), (x, y, z) or nothing. |
| infill.Assembly(name, items, joints=[]) | The finished object. Items: infill.Part or infill.ReferencePart (one instance where modeled) or part.at(...) instances. |
| infill.Joint(a, b, kind, ...) | How two items connect; see docs topic "joints". |
| model() | Returns an infill.Assembly, or one infill.Part for a one-part model. |

Rules
- Model anywhere. Model a part in place and use it directly, or model it once (e.g. at the origin) and place copies with .at(). Parts no longer need to sit on z = 0: the print orientation is applied and each copy is put on the plate automatically.
- print_down is one of the part's own axes (docs topic "orientation"). Placement in the assembly never changes it.
- Count = instances. A part used three times prints three times, plus its spares (print-only extras).
- Names default to "Leg #1", "Leg #2", … ("Leg" when used once). name= overrides, with or without a placement.
- Every infill.Part and .at() instance you create must end up in the assembly; the build warns about ones that won't be printed.
- One solid per part. Several solids in one part is a problem; make each its own infill.Part.
- Joint ends are instances, or an infill.Part used exactly once.

Reference parts: designing around something that exists
A mount, holder, case or adapter is for something. Model that thing as an infill.ReferencePart, a part that isn't printed, and put it in the assembly where it sits, so every build checks the fit.

\`\`\`python
from build123d import *
import infill

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
puck_d, puck_h = 40.0, 12.0                             # the sensor, as measured
floor, wall, rim = 3.0, 2.0, 6.0

def model():
    gap = infill.clearance("loose")
    cup = Cylinder(puck_d / 2 + gap + wall, floor + rim, align=on_plate)
    cup -= Pos(0, 0, floor) * Cylinder(puck_d / 2 + gap, rim, align=on_plate)
    cradle = infill.Part("Cradle", cup)
    sensor = infill.ReferencePart("Sensor", Pos(0, 0, floor) * Cylinder(puck_d / 2, puck_h, align=on_plate))
    return infill.Assembly("Sensor cradle", [cradle, sensor], joints=[
        infill.Joint(sensor, cradle, "loose"),              # drops in, lifts out
        infill.Joint(sensor, cradle, "rest"),               # sits on the floor of the cup
    ])
\`\`\`

- In the assembly it is like any part: .at() places copies, an overlap with it is a problem, joints to it get a verdict, hinges are swept against it, and query measures it (parts, instances).
- It is not printed: no print_down, spares or material; no print checks (supports, walls, build volume); on no plate and in no export. The build counts it as a reference part, not as a part to print. The viewer and renders show it see-through.
- Never model it as an infill.Part, and don't hide it behind a parameter: its print warnings bury the real ones, it lands on the plate, and a hidden one is no longer checked.
- Model what the fit depends on (the envelope, the buttons and ports that must stay reachable) from measurements or a datasheet, and say which dimensions you assumed.

The build output
- Headline: OK, OK with N warnings, or PROBLEMS (overlaps, parts that don't fit, several solids, blocked hinges). Versions are saved either way.
- Parts, checked in print orientation: size as printed, "fits build volume ✓/✗", overhang area with "supports: none / optional / needed", thinnest wall. Locations are in model coordinates.
- Reference parts: listed after the printed parts, with their size as modeled and no print facts.
- Instances: position, rotation and the space each occupies in the assembly.
- Joints: a verdict per joint. Plates: what goes on each print plate.
- Touching without a joint (under 0.05 mm) is a warning: declare the joint, or move the parts apart.
`,

    orientation: `# Print orientation: print_down

print_down names the part's own axis that faces the build plate when printing. All printability checks (overhangs, supports, build volume) use it, and the plates show every copy in it.

| print_down | Prints |
|---|---|
| "-Z" (default) | as modeled |
| "+Z" | upside down |
| "-Y", "+Y", "-X", "+X" | on a side: that side of the part faces the plate |

- Axes only; words like "upside_down" are rejected with the matching axis.
- It is the part's own axis, as modeled: placing an instance with Rot(...) in the assembly doesn't change how it prints.
- Choose it for: the largest flat face on the plate, overhangs under 45° (holes that run vertically print round; horizontal ones need a teardrop), and strength (layers are weakest across Z, so pins and clips print lying down).
- A lid modeled in place on a box prints best with print_down="+Z" when its top is flat and its rim points down.
- A pin modeled along X (lying) prints as modeled; modeled along Z (standing) it gets a "tall and thin" warning: use print_down="-X" or "-Y".

\`\`\`python
from build123d import *
import infill

def model():
    # A cap: open at the bottom as modeled. Upside down, its closed top sits flat on the plate.
    cap = Cylinder(15, 12, align=(Align.CENTER, Align.CENTER, Align.MIN))
    cap -= Cylinder(13, 10, align=(Align.CENTER, Align.CENTER, Align.MIN))
    pin = Rot(0, 90, 0) * Cylinder(2, 40)               # modeled lying along X
    return infill.Assembly("Cap and pin", [
        infill.Part("Cap", cap, print_down="+Z"),
        infill.Part("Pin", Pos(0, 30, 2) * pin),            # prints as modeled, lying down
    ])
\`\`\`
`,

    joints: `# Joints

infill.Joint(a, b, kind) says how two items of the assembly connect. Each joint is checked in the assembled pose.

| kind | Meaning | Check |
|---|---|---|
| "press" | Pushed in, holds by itself. Size the hole or slot with infill.clearance("press"). | Has to be tight, touching or squeezed up to 0.2 mm per side, in every direction with walls on both sides. Only the ends of a part at least 3 times longer than it is where it grips may have room (a strip in a groove). Any shape: pins, square pegs, tapers, crush ribs. |
| "snug", "sliding", "loose" | A fit. Size the hole or slot with infill.clearance(kind). | Round fits: the radial gap between a pin and a hole on the same axis (teardrop holes work). Flat fits (slots, sleeves): the gaps between facing flat faces, per direction; resting contact is reported separately. Must match infill.clearance(kind) within ±0.03 mm in every direction with walls on both sides, or leave clear room there: at least 0.1 mm more than the fit, e.g. at the ends of a groove. In a joint with a round fit, only the round fit is judged; sloped walls and a wall on one side only aren't held to the fit, so measure those with query. |
| "glue" | Bonded contact | Contact expected; reports the contact area. |
| "screw" | Fastened with a screw | Reports the gap. |
| "rest" | Sits on, nothing fastened (a lid on a box) | Contact expected, no overlap. |
| "hinge" | a swings relative to b: axis=Axis((x, y, z), (dx, dy, dz)) in assembly coordinates, range=(from°, to°), 0° = as placed | a (and everything pressed, glued or screwed to it) is swept through the range in 5° steps against everything else. Reports the direction of motion at the start and the last free angle; a collision inside the range is a problem. |

- Order only matters for hinge (a moves). Several joints per pair are fine: a lid gets "hinge" and "rest".
- An end can be a reference part (infill.ReferencePart): a holder gets "rest" or a fit against the thing it holds, checked the same way.
- What is fixed to a hinged part (press, snug, glue, screw) swings with it, a reference part included: the verdict names what hit, e.g. "Phone (moving with Dock) collides with Shelf". Two reference parts that overlap as modeled, with no joint between them, are left alone.
- Angles follow the right-hand rule about the axis direction. If the start collides and the other direction is free, the build says so: flip the range or the axis direction. A lid hinged along its back edge (y = max) opens upward with axis direction (-1, 0, 0) and range=(0, 110); "at the start Lid moves toward +Z (up)" confirms it.
- Overlapping instances are a problem, with one exception: the parts of a "press" joint may overlap up to 0.2 mm per side, which is what makes them grip. Something has to push back on the opposite side: a part sunk into a floor or plate is still a problem. Size every fit with clearance.
- "press" with infill.clearance("press") is line to line: how hard it grips depends on the printer. For a part that has to hold without glue, add crush ribs: size the slot or hole with infill.clearance("snug") and put 3 or more small ribs on the part, on opposite sides or all round, that reach 0.1 mm into the wall of the slot or hole: they stick out of the part by infill.clearance("snug") + 0.1. They squash as it goes in, so the fit still holds when the print is off by 0.05 mm.
- A verdict says the geometry is as intended, not how the print will feel. Don't tell the user a fit will be tight. When it matters, offer a small test piece first: the joint cut out of both parts, with 2 or 3 gaps 0.05 mm apart, each marked.

\`\`\`python
from build123d import *
import infill

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
pin_r = 3

def model():
    base = Box(60, 60, 4, align=on_plate) + Cylinder(pin_r, 12, align=on_plate)   # plate with a fixed pin
    arm = Box(50, 12, 4, align=(Align.MIN, Align.CENTER, Align.MIN)) + Cylinder(8, 4, align=on_plate)
    arm -= Cylinder(pin_r + infill.clearance("loose"), 4, align=on_plate)               # turns freely on the pin
    base_p = infill.Part("Base", base)
    arm_p = infill.Part("Arm", Pos(0, 0, 4) * arm)                                       # resting on the base
    return infill.Assembly("Swing arm", [base_p, arm_p], joints=[
        infill.Joint(arm_p, base_p, "loose"),
        infill.Joint(arm_p, base_p, "rest"),
        infill.Joint(arm_p, base_p, "hinge", axis=Axis((0, 0, 0), (0, 0, 1)), range=(0, 90)),
    ])
\`\`\`

A strip that joins two halves and holds by crush ribs:

\`\`\`python
from build123d import *
import infill

gap = infill.clearance("snug")
on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

def model():
    strip = Box(40, 2, 6, align=on_plate)
    for x in (-15, 0, 15):
        for side in (-1, 1):                                                              # ribs reach 0.1 mm into the slot's wall
            strip += Pos(x, side * (1 + (gap + 0.1) / 2), 0) * Box(0.8, gap + 0.1, 6, align=on_plate)
    half = Box(60, 12, 5, align=on_plate) - Pos(0, 0, 2) * Box(41, 2 + 2 * gap, 3, align=on_plate)   # room at the ends
    lower = infill.Part("Half", half)
    key = infill.Part("Strip", Pos(0, 0, 2) * strip)
    a, b = lower.at(name="Lower"), lower.at(Pos(0, 0, 10) * Rot(180, 0, 0), name="Upper")
    return infill.Assembly("Keyed halves", [a, b, key], joints=[
        infill.Joint(key, a, "press"), infill.Joint(key, b, "press"), infill.Joint(a, b, "rest"),
    ])
\`\`\`
`,

    build123d: `# build123d cheat sheet (build123d 0.13)

Units are mm. Z is up. Start every model with:

\`\`\`python
from build123d import *
import infill
\`\`\`

## Algebra style (preferred: explicit, no hidden context)

\`\`\`python
on_plate = (Align.CENTER, Align.CENTER, Align.MIN)        # centered in XY, bottom at z = 0

def model():
    body = Box(60, 40, 10, align=on_plate)
    body -= Pos(0, 0, 2) * Box(56, 36, 10, align=on_plate)    # hollow it out, 2 mm floor
    body += Pos(30, 0, 0) * Cylinder(5, 10, align=on_plate)   # boss on the right side
    body = fillet(body.edges().filter_by(Axis.Z), radius=1)   # round vertical edges
    return infill.Part("Tray", body)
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
def plate():
    with BuildPart() as bp:
        Box(40, 30, 10, align=(Align.CENTER, Align.CENTER, Align.MIN))
        with Locations((10, 0, 10)):
            Hole(radius=1.7)                       # M3 clearance hole straight down from the top face
        with BuildSketch(bp.faces().sort_by(Axis.Z)[-1]):
            Text("PS", font_size=8)
        extrude(amount=-0.6, mode=Mode.SUBTRACT)  # engrave 0.6 mm
    return bp.part

def model():
    return infill.Part("Plate", plate())
\`\`\`

- Hole(radius, depth=None), CounterBoreHole(radius, counter_bore_radius, counter_bore_depth), CounterSinkHole(radius, counter_sink_radius) drill along −Z of the current location/plane.
- A Plane(origin=(x, y, z), z_dir=(0, 1, 0)) location makes holes go along −Y, etc.
- Mode.SUBTRACT / Mode.INTERSECT on any builder object.
- Keep BuildSketch inline inside BuildPart (see pitfalls).
`,

    infill: `# infill helper library

\`\`\`python
import infill
\`\`\`

- infill.param(name, default, unit="mm", min=..., max=..., choices=[...], doc="...") → the value (a plain number or string). Declares a user-tunable parameter shown as a slider. Values are clamped to min/max. Units: "mm", "deg", or none.
- infill.clearance(fit) → gap per side (mm) for the project's printer and material. fit: "press", "snug", "sliding", "loose". Applies to holes, slots and sleeves alike.
  Example: a hole for a 3 mm pin that should turn freely → radius = 1.5 + infill.clearance("sliding").
- infill.Part, infill.ReferencePart, part.at, infill.Joint, infill.Assembly → docs topics "model", "orientation" and "joints".
- infill.profile() → the project's printer: .name, .build_volume, .nozzle, .layer_height, .material, .clearances, .min_wall, .max_overhang_deg.
- infill.interference(a, b) → overlap volume in mm³ (0.0 when the shapes don't intersect).
- infill.distance(a, b) → smallest distance in mm (0.0 when touching or overlapping).

Face and edge ids used by render(highlight=...) are indices into the part's faces() / edges() as modeled, in their natural order.
`,

    printing: `# FDM design rules (0.4 mm nozzle unless the profile says otherwise)

Orientation
- Choose the orientation first, with print_down (docs topic "orientation"): the biggest flat face on the plate, load paths along layers (layers are weakest in Z).
- The plates are laid out automatically, 5 mm apart, from every instance plus spares. Long sides go left to right, or front to back on a printer whose bed moves that way (Bambu Lab A1 and A1 mini), where a tall part is steadier.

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
- press 0 (line to line) · snug 0.15 · sliding 0.2 · loose 0.3 mm. "snug" locates a part and has slight play: glue it, or use "press", if it has to stay. Crush ribs and test pieces: docs topic "joints". Print-in-place hinges: 0.3–0.4 mm.
- M3 screw clearance hole 3.4 mm; M3 heat-set insert hole ~4.0 mm (check insert datasheet); M3 nut trap 5.7 mm across flats + 0.2.
- Snap-fit clips: the mouth ≈ 85–90 % of the diameter it grips; walls 1.6–3 mm so they flex.

First layer
- Chamfer bottom edges 0.3–0.5 mm against elephant's foot (don't fillet edges on the plate).
- Avoid tiny contact areas on the plate; add a brim-friendly flat base for tall thin parts.

Print settings (set_print_settings; they go into the Bambu Studio file)
- quality "standard" is right for most parts. "fine" (0.12 mm layers) for thin details, text, small round features and visible curved tops. "strong" (6 walls, 25% infill) for hooks, brackets and other load-carrying parts over 6 mm thick.
- Thin walls: a loop is about 0.45 mm on each side, so 3 loops fill a 3 mm wall and 6 fill one of 5.4 mm. For a load-carrying part with thinner walls than that, keep "standard" and set walls to what fills them (thickness ÷ 0.9): "strong" gives the same solid wall and takes longer.
- wall_type "arachne" for walls and details that aren't a multiple of 0.4 mm. brim for tall or narrow parts: Bambu Studio often leaves it off by itself. infill_pattern "gyroid" or "cubic" when the load comes from several directions; walls add more strength than infill.
- Leave everything else out, and apply what you'd recommend rather than only writing it in your answer.
- estimate_print says what a version takes to print, and with compare what other settings would: about how much longer "strong" or a fourth wall takes, and how much more filament. Use its numbers instead of guessing print times.

Assembly
- Leave tool access to screws (screwdriver shaft ≈ 5–6 mm).
- Split parts that don't fit the build volume; add pins/dowels with "snug" clearance for alignment, and declare the joints.
`,

    pitfalls: `# build123d pitfalls that fail silently

1. Builder context + helper functions. A helper that builds BuildSketch(Plane.XZ), returns sk.sketch, and is add()/insert()-ed into a BuildPart: extrude() then uses the part's XY workplane and the cut has zero volume. Use the algebra style (body -= extrude(Plane.XZ * profile, ...)) or keep BuildSketch inline.
2. Mirrored polygons flip their normal. Polygon points in the opposite order face −Z and extrude(amount=…) goes down. Pass dir=(0, 0, 1).
3. Centered by default. Box/Cylinder are centered on the origin; use align=(Align.CENTER, Align.CENTER, Align.MIN) to put the bottom at z = 0.
4. add() is deprecated; use insert().
5. fillet/chamfer return new shapes in algebra style: body = fillet(...), not fillet(...) alone.
6. A boolean that "works" can still be wrong. After every build check: 1 solid per part, plausible volume, joint verdicts. Use query and render(section=...) when unsure.
8. infill.Part and Joint are namespaced: build123d has its own Part and Joint classes. Always write infill.Part and infill.Joint.
7. Fillet radius too large for the adjacent faces raises "Failed creating a fillet"; use a smaller radius or fillet fewer edges.
`,

    checks: `# Design checks before printing

Capture lasting requirements without asking the user to write code. For a tray under a shelf with 45 mm of clearance, constrain its overall height. For a quick concept sketch, use the normal build report and skip persistent checks. For an existing project, read get_project, list_checks and the relevant source before editing. Keep existing limits and keys unless the user changes them. If a new request would violate a limit, explain the conflict and offer a fitting alternative. Never relax a limit just to get a pass.

## Authoring
Write checks.py with create, or use insert and str_replace with the current revision, then build. Infill discovers checks.py and Python files under checks/ except __init__.py. Every script imports what it uses. Keep shared modules outside checks/. Use one top-level literal helper per line for visual editing. Give each check a unique, stable key (1–64 characters, e.g. "shelf-height") and a short, single-line description. Avoid the reserved infill: prefix and __proto__, constructor and prototype. Keep a key stable across builds, including after a title edit. Each build runs all checks automatically.

For example, this plate must fit a 120 × 60 mm recess and needs two mounting holes 60 mm apart. The outer dimensions include the whole assembled design.

\`\`\`python
from infill import check

check.width(max=120, description="Fits the recess width", key="recess-width")
check.depth(max=60, description="Fits the recess depth", key="recess-depth")
check.fits_printer(key="printer")
\`\`\`

## Helpers
- width, depth and height use X, Y and Z in mm. With no part, they measure the placed assembly: its printed parts, without reference parts. Pass a part name first to measure its own axes before placement, e.g. check.height("Base", exactly=5, tolerance=0.2). The outside width of a holder cannot establish its usable opening.
- min_wall uses sampled thickness in mm, e.g. check.min_wall(1.6) for the whole design or check.min_wall("Base", min=1.6). This is an estimate.
- copies counts assembled instances excluding spares, e.g. check.copies("Leg", exactly=4). plate_count measures the whole layout, e.g. check.plate_count(max=1). Use whole numbers for counts.
- Each measurement takes one of min, max or exactly. Optional tolerance applies only to exactly, defaults to zero and allows that much deviation on either side.
- fits_printer() checks each part in print orientation. no_supports() requires no estimated supports, even optional ones. Both accept an optional part name. min_wall, plate_count and these two are about printed parts; a reference part named in width, depth, height or copies is measured as modeled. joints() requires every declared joint to pass. Missing parts, absent joints and incomplete evidence can be inconclusive.
- Every helper accepts description and key. For custom functions, give the description as the first decorator argument.

## Custom geometry
For spacing, openings or clearances, measure the built shapes against independent targets. Avoid assertions on the same parameters used to construct the model. Here the plate is called Base and the mounting holes run along Z. This can live in checks/mounts.py.

\`\`\`python
from infill import check

@check("Two mounting holes on 60 mm centers", key="mounts")
def mounts(design):
    holes = design.find_holes(design.parts["Base"], diameter=3.4, axis="Z")
    check.equal(len(holes), 2)
    check.close((holes[0] - holes[1]).length, 60, tolerance=0.2)
\`\`\`

Each callback receives its own copy of design.parts (names to modeled shapes), design.instances (names to placed shapes) and design.assembly. Both include reference parts, so a check can measure the room around the thing a holder is for. find_holes(shape, diameter=None, axis=None, tolerance=0.001) returns centers of full cylindrical bores in shape coordinates, ordered by X, Y, Z. Filter by X, Y or Z. Slots and partial bores need other measurements. Use assertions with a useful message, return a boolean or use check.equal(actual, expected), close(actual, expected, tolerance=0.001), at_least(actual, minimum) and at_most(actual, maximum).

## Interpreting results
Read the build summary and list_checks(project) before reporting success. A saved model can fail a check. If unbuiltFiles is present, read those files and build the intended revision first. list_checks(project, version=N) reads a saved snapshot. In structuredContent.checks, inspect items, result.status, actual, detail, regressionFrom, source and changes. Report changed or missing constraints. A discovery error can leave checks unverified. Repair the error and rebuild before inferring deletion.

On failure, adjust the design, rebuild and verify. If evidence is inconclusive, use query or a section render to investigate. Explain what geometry cannot prove, such as the feel of a printed snap fit. Keep that uncertainty in your response. All project checks must run automatically before printing.
`,

    inspection: `# Checking your work

See docs(topic="checks") for persistent design constraints, checks.py and custom geometry assertions.

- build(summary) returns the checks (per part in print orientation, instances, joints, plates) and a 4-view render of the assembly, plus plate 1 when it looks different.
- compare_versions(project, from_version=3, to_version=6) compares the saved assemblies directly. Without arguments beyond project it compares the latest build with its predecessor. Use the version you started from when reporting several iterations. Share structuredContent.comparison.url with the user.
- Inspect comparison.parts (geometry, moved, rotated, changed placements in mm and degrees), parameters, printing, checks and notes. A changed check definition can explain a new pass. A mesh difference alone cannot prove a particular feature changed. Use render=true, views=["top","front"] for matched cameras and query for precise measurements. A comparison is a delta, not a full validation report. Read list_checks for outstanding failures.
- render(layout="plates", plate=1, overhangs=true) shows a plate as it prints, with unsupported overhangs in red. render(layout="assembled") (the default) shows the assembly. zoom=2 renders twice as close around the middle (plates are packed around their center).
- render(views=["front"], section={"axis": "y", "offset": 0}) cuts the model to show the inside; the cut faces the matching standard view (x → right, y → front, z → top).
- render(highlight=[{"part": "Body", "faces": [3, 7]}]) highlights faces (ids = indices into the part's faces()).
- query(code) runs Python against the last build and returns the last expression's value. Available:
  - parts: name → shape as modeled · instances: name → shape placed in the assembly · printed: name → shape in print orientation
  - reference parts are in parts and instances, not in printed
  - assembly: what model() returned
  - your model's own functions, constants and imports (call your helpers directly)
  - everything from build123d, interference, distance, clearance, profile
- resolve_link(url) turns a link the user pasted into entity descriptions with a selector each, e.g. parts["Body"].faces().sort_by(Axis.Z)[-1]. Selectors run in query; in model.py, select the same entity from your own variables.

\`\`\`python
# Sliding-lid box: the lid is modeled in place. Check the fit and try it pushed 1 mm further in.
box, lid = instances["Box"], instances["Lid"]
print("gap:", distance(box, lid), "overlap:", interference(box, lid))
print("pushed in:", interference(box, Pos(-1, 0, 0) * lid))     # > 0: the back of the groove stops it
lid_shape().bounding_box().size                                   # a helper from model.py
\`\`\`
`,
};

export function docsIndex(): string {
    return [
        "Topics (call docs with one of these):",
        "- model: model(), infill.Part, part.at, infill.Assembly, counts and spares, reference parts (what a mount or case is for; not printed), the build output",
        "- orientation: print_down, which of the part's own axes faces the build plate",
        "- joints: fits, glue, screw, rest and hinge, and how each is checked",
        "- build123d: cheat sheet of the modeling API (algebra and builder style, selectors)",
        "- infill: param, clearance, profile, interference, distance",
        "- printing: FDM design rules (walls, overhangs, holes, fits, first layer)",
        "- pitfalls: build123d mistakes that fail silently",
        "- checks: design constraints, checks.py helpers, custom geometry and interpreting list_checks",
        "- inspection: how to verify a model with build, compare_versions, render and query",
    ].join("\n");
}
