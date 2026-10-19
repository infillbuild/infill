# Partsmith API

You model printable multi-part objects in Python: build123d for geometry, plus a small `partsmith` layer imported as `ps`.

## Concepts

- **Part** (`ps.Part`): one physical printed object. Its geometry is plain build123d. It knows how it lies on the build plate (`print_down`) and how many spare copies to print (`spares`, extra copies that go on the plate but not into the assembly).
- **Instance** (`part.at(...)`): one placement of a part in the finished object. The number of instances is how many get printed (plus spares). Model a part wherever convenient and place it, or model it in place and use the part directly.
- **Joint** (`ps.Joint`): how two items connect. Fits: `press`, `snug`, `sliding`, `loose` (size holes with `ps.clearance(fit)`); `glue`; `screw`; `rest` (sits on, nothing fastened); `hinge` (swings about an axis; the range is checked for collisions).
- **Plates** are derived automatically from all instances and spares, each in its part's print orientation.
- Units are mm, Z is up.

## Syntax

```python
from build123d import *
import partsmith as ps
```

- `ps.Part(name, shape, print_down="as_modeled", spares=0, material=None)`
- `part.at(placement=None, name=None)`: one instance. `placement`: `Pos(x, y, z)`, `Rot(rx, ry, rz)`, `Pos(...) * Rot(...)`, `(x, y, z)`, or nothing (as modeled). `name` is optional (default `"<part> #1"`, `"#2"`, …, or just `"<part>"` when used once).
- `ps.Joint(a, b, kind)`: `a` and `b` are items of the assembly (a `ps.Part` used directly, or a `part.at(...)` instance). Order doesn't matter, except for `hinge`, where `a` swings relative to `b`: `ps.Joint(a, b, "hinge", axis=Axis((x, y, z), (dx, dy, dz)), range=(0, 110))`, with the axis in assembly coordinates and the range in degrees (right-hand rule about the axis direction).
- `ps.Assembly(name, items, joints=[])`: the finished object. `model.py` defines `model()`, which returns it (or a single `ps.Part`).
- `ps.param(name, default, unit=..., min=..., max=..., doc=...)` declares a tunable value and returns it as a plain number. `ps.clearance(fit)` returns the gap per side: press 0.1, snug 0.15, sliding 0.2, loose 0.3 mm. Enlarge holes by it; don't shrink pins.
- Parts or instances you create but don't put in the `ps.Assembly` are reported, because they wouldn't be printed.

## Print orientation

`print_down` says which side of the part (in its own coordinates, as modeled) lies on the plate:
`"as_modeled"` (default, its bottom), `"upside_down"` (its top), `"on_front"` (its front, the −Y side), `"on_back"` (its back, the +Y side), `"on_left"` (the −X side), `"on_right"` (the +X side). Axes like `"+Z"` are accepted too. Placement in the assembly doesn't change it.

## Example: a peg board with a cover

```python
from build123d import *
import partsmith as ps

on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
peg_d = ps.param("peg_d", 6, unit="mm")

def model():
    board = Box(60, 30, 5, align=on_plate)
    for x in (-15, 15):
        board -= Pos(x, 0, 2) * Cylinder(peg_d / 2 + ps.clearance("press"), 3, align=on_plate)
    cover = Box(60, 30, 2, align=on_plate) - Pos(0, 0, -1) * Box(50, 20, 2, align=on_plate)   # a recess underneath

    plate = ps.Part("Plate", board)
    peg = ps.Part("Peg", Cylinder(peg_d / 2, 20, align=on_plate), spares=1)
    lid = ps.Part("Cover", cover, print_down="upside_down")      # recess faces up on the plate
    pegs = [peg.at(Pos(x, 0, 2)) for x in (-15, 15)]
    top = lid.at(Pos(0, 0, 21), name="Top cover")       # recess ceiling rests on the peg tops (z = 22)

    return ps.Assembly("Peg board", [plate, *pegs, top],
                       joints=[ps.Joint(plate, p, "press") for p in pegs] + [ps.Joint(top, pegs[0], "rest"), ps.Joint(top, pegs[1], "rest")])
```

## Checking your work

Run the evaluator after each change (it is the "build" button):

```bash
uv run --project worker python spike/syntax/evaluate.py v2alias spike/syntax/runs/<your-run>
```

The headline is `OK`, `OK with N warnings` or `PROBLEMS`. Per part, in print orientation: size, solids (must be 1), thinnest wall, overhang area, `supports: none` or what needs support, narrow overhangs that bridge, and fit in the 256 × 256 × 256 mm build volume. Per instance: position, rotation and occupied space. Per joint: fits show the measured radial gap against the expected clearance; `rest` and `glue` expect contact; `hinge` reports how far it swings freely. Overlaps between instances are errors.

## build123d tips

- `from build123d import *`. Algebra style: `body = Box(...) - Pos(x, y, z) * Cylinder(r, h)`.
- Box/Cylinder are centered; `align=(Align.CENTER, Align.CENTER, Align.MIN)` puts the bottom at z = 0.
- `Pos(x, y, z)` moves, `Rot(rx, ry, rz)` rotates (degrees); combine as `Pos(...) * Rot(...) * shape`.
- `fillet(...)`/`chamfer(...)` return new shapes: `body = fillet(body.edges()..., radius=1)`.
- Polygon point order sets which way a face points; if an extrude goes the wrong way or a part splits into several solids, reverse the points or pass `dir=`.
- Overhangs over 45° from vertical need support; holes along Z print cleanly, horizontal holes print best with a pointed (teardrop) top.
