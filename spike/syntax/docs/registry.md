# Partsmith: Registry syntax

You model printable multi-part objects in Python with build123d plus a small `partsmith` API.

## Concepts

- **Part**: one physical printed object. Its geometry is plain build123d. It has a **print orientation**: which of its local axes faces the build plate (`down`, one of `-Z +Z -X +X -Y +Y`; default `-Z`, printed as modeled). The system rotates the part accordingly and puts it on the plate; printability checks (overhangs, thin walls, build volume) use that orientation.
- **Instance**: one placement of a part in the assembled object. A part added twice is printed twice: the count is the number of instances. Model a part wherever convenient (often at the origin) and place it, or model it in place and add it without a placement.
- **Joint**: how two instances connect: `press`, `snug`, `sliding`, `loose` (fits, see `clearance()`), `glue` or `screw`.
- **Plates** are derived automatically from all instances in their print orientation.
- Units are mm, Z is up. `param(name, default, unit=..., min=..., max=..., doc=...)` declares a tunable value. `clearance(fit)` returns the gap per side for a fit: press 0.1, snug 0.15, sliding 0.2, loose 0.3 mm. Make holes/sockets larger by it; don't shrink pins.

## Syntax

```python
from build123d import *
from partsmith import param, part, assembly, clearance
```

- `part(name, shape, print_down="-Z", material=None)` registers a part and returns it.
- `assembly.add(part, at=None, name=None)` places one instance and returns it. `at` is a placement: `Pos(x, y, z)`, `Pos(...) * Rot(...)`, or an `(x, y, z)` tuple. Leave it out for a part modeled in place. Default instance names are `"<part> #1"`, `"#2"`, … (just `"<part>"` when added once).
- `assembly.join(a, b, kind)` declares a joint between two instances returned by `assembly.add`.
- If a script never calls `assembly.add`, every part counts once, where it was modeled.

## Example: a base plate with two press-fit pegs

```python
from build123d import *
from partsmith import param, part, assembly, clearance

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
peg_d = param("peg_d", 6, unit="mm")

plate_shape = Box(60, 30, 5, align=on_plate)
for x in (-15, 15):
    plate_shape -= Pos(x, 0, 2) * Cylinder(peg_d / 2 + clearance("press"), 3, align=on_plate)

plate = part("Plate", plate_shape)
peg = part("Peg", Cylinder(peg_d / 2, 20, align=on_plate), print_down="-Z")

base = assembly.add(plate)
for x in (-15, 15):
    p = assembly.add(peg, at=Pos(x, 0, 2))
    assembly.join(base, p, "press")
```

## Checking your work

Run the evaluator after each change (it is the "build" button):

```bash
uv run --project worker python spike/syntax/evaluate.py registry spike/syntax/runs/<your-run>
```

It reports every part in print orientation (size, solids, thinnest wall, overhang area, fit in the 256 × 256 × 256 mm build volume), all instances, every joint's state in the assembled pose (`touching`, `gap X mm`, or an overlap error), touching parts without a joint, and the number of plates. Overlaps between instances are errors.

## build123d tips

- `from build123d import *`. Algebra style: `body = Box(...) - Pos(x, y, z) * Cylinder(r, h)`.
- Box/Cylinder are centered; `align=(Align.CENTER, Align.CENTER, Align.MIN)` puts the bottom at z = 0.
- `Pos(x, y, z)` moves, `Rot(rx, ry, rz)` rotates (degrees); combine as `Pos(...) * Rot(...) * shape`.
- `fillet(...)`/`chamfer(...)` return new shapes: `body = fillet(body.edges()..., radius=1)`.
- Overhangs over 45° from vertical need support; holes along Z print cleanly.
