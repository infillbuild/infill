# M0 Findings: Can an Agent Write Good build123d?

**Verdict: go.** An agent (Claude, writing blind except for build summaries and a rough render) got all three test parts right. The failures were silent geometry mistakes, not API confusion, and the build summary's sanity checks caught every one of them. That's what M1 and M2 should be built around.

| Part | First build | Problems | Caught by |
|---|---|---|---|
| Pipe bracket ([parts/bracket.py](parts/bracket.py)) | ✓ correct geometry | Design judgment: a 100° clip opening gives a 25 mm mouth on a 32 mm pipe, likely to crack. Changed to 120° (88 % of diameter). | Reasoning, not tooling |
| Sliding-lid box ([parts/slide_box.py](parts/slide_box.py)) | ✓ correct, two parts | None. Fit verified: 0 mm³ interference when assembled, collision once moved more than 0.2 mm. | Boolean intersection check |
| Arch bridge ([parts/arch_bridge.py](parts/arch_bridge.py)) | ✗ | 1. Arch cuts did nothing, and the body was mostly destroyed. 2. Mirrored cutwaters were extruded downward. | "6 separate solids", tiny volume, "lowest point z = −13.9", render |

Builds take 170–350 ms in a warm process. A cold start is about 40 s the first time (Python compiling OpenCASCADE bindings), then about 3 s per process start, so the worker must stay warm.

## What went wrong, and why it matters

1. **Builder-mode context trap (silent).**
   - **What happened:** a helper function built a `BuildSketch(Plane.XZ)`, returned its sketch, and the part inserted it with `add()`. `extrude()` then used the part's XY workplane instead of the sketch's plane, so the cutter had zero volume and nothing was cut. There was no error.
   - **What works:** the same sketch written inline inside `BuildPart`, or the algebra style (`body -= extrude(profile, ...)`).
2. **Polygon winding flips extrude direction (silent).** Mirroring a polygon (`side * y`) reverses its point order, the face normal points down, and `extrude(amount=…)` goes below the plate. Passing `dir=(0, 0, 1)` fixes it.
3. **Deprecation warnings never reach the agent.** build123d 0.13 renamed `add()` to `insert()`, but the warning went to stderr.
4. **The gaps are design rules, not API knowledge.** Every API call (Box, Circle, Polygon, extrude, fillet, chamfer, CounterSinkHole, selectors such as `group_by` / `filter_by_position`) worked first time. The real risks were judgment calls:
   - snap-fit mouth size
   - screwdriver access past the clip ring (caught while planning)
   - pointed rather than round arches, so it prints without support

## Consequences for M1 and M2

- **Always include sanity numbers in `build()` (M1, done in the worker):**
  - solid count, bounding box min/max and volume per part
  - warnings for multiple solids, invalid shapes, parts not on z = 0, and parts larger than the build volume

  These caught both silent bridge bugs.
- **Return Python warnings in the build result (M1).** Deprecations and kernel warnings go to the agent, not to stderr.
- **Agent instructions (M1) and the `docs` tool (M2) should say:**
  - prefer the algebra style for anything built off the XY plane, or keep `BuildSketch` inline (never in a helper that returns a sketch into `BuildPart`)
  - pass an explicit `dir=` to `extrude` when geometry is mirrored
  - use `insert()`, not `add()`
  - follow printing design rules: snap-fit mouth about 85–90 % of diameter, tool access to screws, clearances per fit type, pointed arches and teardrop holes instead of flat overhangs, walls as multiples of the line width
- **`query` tool (M2):** the most useful checks were short ad-hoc scripts: interference volume of positioned parts, and which side a countersink faces. A `query(code)` tool that runs against the last build covers these. Add helpers such as `interference(a, b)` to the `partsmith` library.
- **Renders (M2):** matplotlib was enough to spot the bridge bugs. But it has no hidden-line removal and sorts depth poorly, which made the bracket's iso view misleading, and the countersink side needed a numeric check. That confirms the plan for proper three.js renders.

## Files
- [render.py](render.py) builds a model with the real worker code (`worker/src/partsmith_worker`) and writes a 4-view PNG.
- `out/` holds the renders (gitignored).
