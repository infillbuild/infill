# Design: Parts, Assemblies and Plates

**Status:** proposed, October 2026.
**Evidence:**

- the review of the first real user session (a Golden Gate Bridge)
- a two-round syntax experiment: 15 agent runs and a blind review (since removed from the repository; it is in the git history)

## 1. Why

Today a model script registers output shapes with `part(shape, name=...)`, and every shape must sit on z = 0 in the pose it prints in. The first real session showed where that breaks:

- **No assembled view.** To check how the bridge fits together, the agent added a `layout` parameter, switched it to "assembled", built, and switched it back (versions v3 and v4). The user then did the same in the browser (v5, v6).
    - The assembled versions got nonsense warnings: parts floating at z = 16.75, a 1,772 mm² "overhang".
    - If the latest version had been the assembled layout, Open in Bambu Studio would have sent an unprintable plate.
- **No instances.** Two identical tower bases had to exist as two shapes. "How many get printed" was implicit.
- **Checks assume the modeled pose is the print pose,** so modeling something in its natural position and printing it differently was impossible.
- **One plate only.** Projects larger than one plate, and spares, had no place.
- **No vocabulary for how parts connect,** so nothing checked fits, resting contact or moving parts.

## 2. Concepts

| Concept               | Meaning                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Part**              | One physical printed object: build123d geometry, a print orientation, optional spares and material.                                   |
| **Reference part**    | Something the design fits around that isn't printed: the device a mount holds, a rail, a shelf. Added December 2026 (section 3).      |
| **Instance**          | One placement of a part in the finished object. The number of instances is how many get printed.                                      |
| **Assembly**          | The finished object: instances plus joints. Returned by the model script.                                                             |
| **Joint**             | How two instances connect: a fit, glue, screw, resting contact or a hinge. Joints are checked.                                        |
| **Print orientation** | Which of the part's own axes faces the build plate (`print_down`). All printability checks use it.                                    |
| **Spares**            | Extra copies of a part that go on the plates but not into the assembly.                                                               |
| **Plate**             | One print job, derived automatically from all instances and spares, each in its part's print orientation. A project can have several. |

The assembled view and the plates are two views of the same build. Switching between them never edits code or creates a version.

## 3. Model scripts

### Example

```python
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
```

### Reference

| API                                                                  | Meaning                                                                                                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `infill.param(name, default, unit, min, max, doc)`                   | A tunable value (slider in the UI). Returns a plain number. Unit values are documented (`mm`, `deg`, unitless).                           |
| `infill.clearance(fit)`                                              | Gap per side for `press`, `snug`, `sliding`, `loose`, from the project's printer and material. Applies to holes, slots and sleeves alike. |
| `infill.Part(name, shape, print_down="-Z", spares=0, material=None)` | One printed object.                                                                                                                       |
| `infill.ReferencePart(name, shape, color=None)`                      | A reference part: in the assembly and its checks, never printed.                                                                          |
| `part.at(placement=None, name=None)`                                 | One instance. Placement: `Pos(...)`, `Rot(...)`, `Pos(...) * Rot(...)`, `(x, y, z)` or nothing.                                           |
| `infill.Joint(a, b, kind, **options)`                                | A joint between two items of the assembly; see section 4.                                                                                 |
| `infill.Assembly(name, items, joints=[])`                            | The finished object. Items are `infill.Part` (one instance where modeled) or `part.at(...)` instances.                                    |
| `model()`                                                            | Defined by the script; returns a `infill.Assembly`, or a single `infill.Part` for one-part models.                                        |

### Rules

- **The namespace is `infill`.** `infill.Part` and `infill.Joint` don't shadow build123d's `Part` and `Joint`. The experiment's reviewer flagged that clash in the un-namespaced variant.
- **Model anywhere.** Parts no longer need to sit on z = 0. The print orientation is applied and the part is put on the plate automatically. Model a part in place (and use it directly), or model it once and place copies with `.at()`.
- **`print_down` is one of the part's own axes:** `-Z` (default, printed as modeled), `+Z` (upside down), `-Y`, `+Y`, `-X`, `+X` (on a side). Placement in the assembly never changes it.
    - Axes only. Word aliases were tested and rejected (section 9).
    - The docs say "`+Z` = upside down" and show an example; both helped agents.
- **Count = instances. Spares are print-only.** A part used three times prints three times, plus its spares.
- **Names default to `"<part> #1"`, `"#2"`, …** (just `"<part>"` when used once). `name=` overrides without needing a placement.
- **Every part and instance created must end up in the assembly.** Ones that are created and not added get a warning, because they won't be printed. This addresses the "silently dropped" hazard the reviewer found.

### Reference parts

Added December 2026, after a session that modeled a dummy device to check a wall mount against. As an `infill.Part` the dummy got print warnings that buried the mount's, a place on the plate and a place in every export. Hidden behind a parameter, it was no longer checked.

- **`infill.ReferencePart(name, shape)` is a part, and in the assembly like any other:** `.at()` places copies, an overlap with it is an error, joints to it get a verdict, hinges are swept against it, and `query` and custom checks measure it.
- **It is not printed.** It takes no `print_down`, spares or material and gets no print checks; it is on no plate and in no export. Built-in design checks (`check.width()` and the rest) are about the printed parts.
- **It is shown see-through,** in the viewport and in the agent's renders, and listed among the parts with a Reference tag.
- **Two reference parts aren't checked against each other as placed** unless a joint says so: a device against the wall it hangs on is the world as it is. A hinge sweep leaves a pair that already overlaps as placed alone too, but a reference part the motion carries into another one is a collision: the phone in a dock that swings up against the shelf above. The verdict names what hit ("Phone (moving with Dock) collides with Shelf").
- **A kind of part, not a flag.** `infill.ReferencePart` is a thin subclass of `infill.Part`, and every part in a build has a kind (`printed`, `reference`). `printed=False` was considered: it would also have to mean bought hardware (screws, magnets, bearings), which isn't printed either but is part of what gets made, so it counts toward the assembly's size, is drawn solid and belongs on a list of things to buy. That would be a third kind with its own rules, not the same flag.

## 4. Joints

| Kind                                | Meaning                                                                                            | Check                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `press`, `snug`, `sliding`, `loose` | A fit; holes and slots are enlarged by `infill.clearance(kind)`                                    | The measured gap compared with the expected clearance, ±0.03 mm. **Round fits:** the radial gap between coaxial cylinders (teardrop holes work). **Flat fits** (slots, sleeves): the gap between parallel facing faces. Resting contact (a plate standing on a slot floor) is reported separately from the side gaps.              |
| `glue`                              | Bonded contact                                                                                     | Contact expected; reports the contact area.                                                                                                                                                                                                                                                                                        |
| `screw`                             | Fastened with a screw                                                                              | Reports the gap; hole alignment is a later addition.                                                                                                                                                                                                                                                                               |
| `rest`                              | Sits on, nothing fastened (a lid on a box)                                                         | Contact expected, no overlap.                                                                                                                                                                                                                                                                                                      |
| `hinge`                             | `axis=Axis(origin, dir)` in assembly coordinates, `range=(from°, to°)`; `a` swings relative to `b` | `a` is swept through the range in 5° steps against everything not fixed to it. Reports the direction of motion at the start, and the maximum free angle when blocked. A collision inside the declared range is an error. When the first step collides but the other direction is free, a hint suggests flipping the range or axis. |

- **Joint ends are instances,** or a `infill.Part` that's used exactly once.
- **Order only matters for `hinge`.**
- **Several joints per pair are fine** (`hinge` + `rest` for a lid).

Both hinge-box agents in round 2 declared `rest` without being asked and got the hinge right; one called the wrong-direction hint "excellent".

## 5. Checks and build output

Two rounds of agent feedback agreed on one thing: say outcomes explicitly, and point at places the modeler recognizes.

### Headline

`OK`, `OK with N warnings`, or `PROBLEMS` (errors).

### Per part, in print orientation

- **Size:** `fits build volume ✓/✗` (explicit, not implied by the absence of a warning).
- **Solids:** must be 1. More is an error.
- **Overhangs:** the overhang area is always printed, including 0, plus a verdict:
    - `supports: none`
    - `supports: optional` (a mild slope under 60°)
    - `supports: needed under N mm²`

    Narrow overhangs that bridge are listed as information.

- **Thinnest wall:** reported with its threshold (2 extrusion lines) and its location. The sampling must be fixed: it missed a bridge deck in both rounds.
- **Slender features:** height-to-width above about 15 gets a warning. A 3 × 59 mm pin printed standing passed every check.
- **Locations are in model coordinates** with a short description, e.g. "Box: roof of a horizontal hole at x 10..20, z ≈ 25". Never bare face ids: all six round-2 agents asked for this.

### Assembly

- **Instances:** position, rotation and occupied space ("x −200..0, y −15..15, z 0..60"). In round 1, two halves rotated 180° both read "at [0, 0, 0]".
- **Overlaps between instances are errors.**
- **Joints:** each joint's verdict, as in section 4.
- **Near contact without a joint:** a warning, measured as touching under 0.05 mm, so it doesn't collide with the 0.3 mm `loose` clearance. Shown with the distance and the place.
- **Later:** dowel and pin insertion depth (half in each side, room at the end), and pin retention.

### Plates

The plate count, and what's on each plate (part names and copies).

## 6. Plates

- **Derived on every build** from instances plus spares, each part rotated to its print orientation and dropped to z = 0.
- **Packed onto as many plates as the project's printer's build volume needs,** with 5 mm spacing and grouped by material. A part that doesn't fit the build volume in its print orientation is an error that names the part.
- **Export:** one 3MF per plate to start (the "Open in Bambu Studio" and download actions take a plate). Bambu Studio's multi-plate project format is a later improvement.
- **Plate layout is not geometry.** A future UI print plan may let the user drag, rotate or flip parts and change spares. Those would be stored as visible overrides that the agent sees in `since_last`, never as a second source of truth. The separate plan file was tested and rejected (section 9).

## 7. Views and tools

- **UI:**
    - an **Assembled / Plates** toggle in the viewport (view-only: no build, no version), with plate tabs when there are several
    - the overhang overlay in the Plates view, where orientation is right
    - assembled positions in the Assembled view
- **MCP `build`:** returns the output in section 5. The render shows the assembled view by default, with the plates added when they differ meaningfully.
- **MCP `render`:** gains `layout="assembled" | "plates"` and `plate=n`.
- **MCP `query`:**
    - exposes `assembly`, `instances` and `parts` from the build
    - also exposes the model script's own helper functions; 5 of 6 round-2 agents wrote throwaway stand-in modules to call their helpers
- **Links and selection:** entities belong to a part instance, so `resolve_link` names "Left half · face …" and works in both views.
- **`docs`:** new topics for the model API, joints and orientation. Examples are executed by `npm run check-docs`.
- **Instructions:** "parts must sit on z = 0" goes away; instead: choose `print_down`, declare joints, read the joint verdicts.

### Helpers in the `infill` library

Agents kept hand-writing these:

- `infill.teardrop_hole(d, depth, part_print_down=...)`: knows which way "up" is when printing
- `infill.text_on(face, "…", cap_height=10, depth=0.8)`: font size vs. cap height, placing on a face. Both round-2 sign agents made the same text-plane mistake.
- `infill.split(shape, plane, dowels=...)`: two parts plus dowel holes and joints

## 8. Compatibility

Existing scripts (`from infill import param, part`, no `model()`) keep working:

- each `part(shape, name)` becomes a part with one instance where modeled, printed as modeled (`-Z`)
- the build output suggests the new syntax

Existing versions keep rendering unchanged. The examples are converted to the new syntax, and `docs` teaches only the new one.

## 9. Decided against, with evidence

| Option                                                              | Why not                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registry syntax (`part()` + `assembly.add()`)                       | Equally successful in the experiment, but: global mutable state filled at import, and an implicit rule ("no `add` means every part once") where one added line silently drops all other parts.                                                          |
| Separate print plan file (`plan.toml`)                              | Parts are linked by name strings: renaming orphans the entry silently. Geometry that depends on orientation is separated from the orientation that justifies it. It ranked last for readability.                                                        |
| Word aliases for `print_down`                                       | No accuracy gain over axes, and new ambiguity: "on_back: lying on its back?", "on_left reads oddly for a rod".                                                                                                                                          |
| First-class components (`@component`, `.add()/.cut()` inside parts) | A second modeling language on top of build123d, a forced add/cut/finish order, and the benefits are organizational. Reuse stays plain Python functions. A cross-project component library, if wanted later, builds on build123d's labels and compounds. |
| Decorators for parts                                                | Readability was the user's concern; plain objects returned from `model()` read better and keep the same isolation benefits.                                                                                                                             |

## 10. Implementation outline

1. **Worker:**
    - normalize scripts into parts, instances and joints
    - apply print orientation
    - per-part checks in print orientation
    - assembly checks: overlaps, fits (round and flat), rest, glue, hinge sweep
    - plate packing and per-plate export
    - legacy script support
2. **Schemas and server:** the build result and version records carry instances, joints and plates; the build output text as in section 5; export and "open in slicer" per plate.
3. **Scene and UI:** apply instance transforms client-side; the Assembled / Plates toggle; plate tabs.
4. **MCP:** `render` layouts, the additions to `query`, `docs` and the instructions.
5. **Tests:**
    - `check-docs` for every example
    - `smoke` extended to cover joints and plates
    - the spike's three round-2 tasks rerun through the real worker as regression fixtures

## 11. Open questions

- **Hinge sweep cost** on detailed parts: coarser steps, or a convex-hull pre-check?
- **Flat-fit detection:** which face pairs count as "the fit"?
- **Screw joints:** check hole alignment and thread clearance?
- **Plate packing:** our packing vs. leaving arrangement to Bambu Studio's auto-arrange; how to group by material and color.
- **Multi-body parts:** print-in-place and multi-material bodies within one part, allowed when declared.
