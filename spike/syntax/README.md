# Syntax Experiment: How Should a Project Describe Parts, Assemblies and Printing?

Question: which way of writing multi-part models works best for agents (AX) and humans (UX)?

## Conditions (only the syntax differs)

| Id | Syntax | Doc |
|---|---|---|
| `registry` | `part(name, shape, print_down=...)` registers a part; `assembly.add(part, at=...)` places instances; `assembly.join(a, b, kind)` | [docs/registry.md](docs/registry.md) |
| `tree` | `def model():` returns `Assembly([...])` built from `Part(...)` and `part.at(...)` instances; print orientation on `Part` | [docs/tree.md](docs/tree.md) |
| `plan` | Like `tree`, but print orientation (and spares) live in a separate `plan.toml` print plan | [docs/plan.md](docs/plan.md) |

Everything else is held constant:
- **The same concepts:** a part is one printed object, instances place it in the assembly, count = instances, joints have a kind.
- **The same orientation semantic:** `down` is the part's local axis that faces the plate.
- **The same `param()` and `clearance()` helpers.**
- **The same evaluator**, with text-only feedback and no renders.
- **Docs of similar length and the same example object.**

## Tasks

- [tasks/stool.md](tasks/stool.md): a seat plus 4 identical press-fit legs. Tests instances, press clearance and orientation.
- [tasks/hinge-box.md](tasks/hinge-box.md): box, lid and a separate hinge pin. Tests joints between three parts, a sliding fit, and a lid printed upside down.
- [tasks/split-bridge.md](tasks/split-bridge.md): a 400 mm bridge split into halves with 2 dowels. Tests splitting, reuse and the build volume.

## Runs

There are 9 runs (3 syntaxes × 3 tasks). Each is a fresh agent that sees only its syntax doc and the task. Agents check their work with:

```bash
uv run --project worker python spike/syntax/evaluate.py <syntax> spike/syntax/runs/<syntax>-<task>
```

The evaluator normalizes any syntax into the same design: parts (shape, print orientation), instances (placement) and joints. It then reports:
- **Per part, in print orientation:** solid count, volume, size, overhangs, thinnest wall, fit in the build volume
- **Instances and counts**
- **In the assembled pose:** interference between all instances, plus gap and contact for each declared joint
- **Plates:** an estimated plate count

Every evaluation is logged to `eval.log` in the run folder.

## Measures

- **Correctness:** task-specific expectations, scored after the runs. See `score.py` and the results below.
- **Effort:** evaluator runs until done. Errors are classified as API misuse or geometry mistakes, from the logs and agent reports.
- **Readability:** a blind side-by-side review of the final solutions by a separate reviewer agent.
- **Agent feedback:** what was confusing and what they would change.

n = 1 per cell, so this is a smoke test of the designs, not statistics.

## Results

### Correctness and effort: no difference

| Run | Criteria met | Evaluations | Lines (model + plan) | Measured fit clearance |
|---|---|---|---|---|
| registry · stool | 10/10 | 3 (1 deliberate test) | 27 | 0.10 mm (press) |
| tree · stool | 10/10 | 3 (1 deliberate test) | 32 | 0.10 mm |
| plan · stool | 10/10 | 3 (1 deliberate test) | 32 + 4 | 0.10 mm |
| registry · hinge box | 10/10 | 2 (polygon winding) | 56 | 0.20 / 0.20 mm (sliding) |
| tree · hinge box | 10/10 | 2 (polygon winding) | 58 | 0.20 / 0.20 mm |
| plan · hinge box | 10/10 | 1 | 51 + 7 | 0.20 / 0.20 mm |
| registry · split bridge | 9/9 | 1 | 60 | 0.15 mm (snug) |
| tree · split bridge | 9/9 | 2 (polygon winding) | 76 | 0.15 mm |
| plan · split bridge | 9/9 | 2 (cut box at wrong height) | 67 + 4 | 0.15 mm |

- **No syntax errors at all:** all 9 runs met every criterion, and none of the 27 evaluations failed because the partsmith syntax was misunderstood.
- **Extra evaluations came from geometry:** polygon winding (3 runs) and one cut box at the wrong height, all build123d mistakes. The rest were deliberate tests.
- **The concepts land in every syntax.** Part, instance (count = instances), joint kind and orientation as a local axis were all applied correctly first time.
  - All 3 bridge agents independently made the two halves one part placed twice (rotated 180°).
  - All stool and hinge agents found the right orientations: the seat and lid upside down, the pin on its end.

### Readability: tree first, registry close, plan last

Blind review: the reviewer identified the variants from the imports.
- **Tree reads best for both humans and agents.** One closing `return Assembly(name, items, joints)` lists everything, and `print_down` sits next to each part with its reason.
- **Registry is close behind.** It reads top to bottom like plain build123d, and adding and joining in one loop keeps counts and joints in sync.
- **Plan won only where its data model fit the edit** (spares, orientation as a data change). It loses on the two-file coupling.

Hazards the review found:

| Syntax | Hazard |
|---|---|
| registry | Global, mutable assembly filled at import. "If a script never calls `add`, every part counts once" means adding one `assembly.add(spare)` to such a script silently drops all the other parts. |
| tree | `Part` and `Joint` shadow build123d's own classes. An instance created but not put in `items` is silently not printed. Naming an instance needs `.at(Pos(0,0,0), name=…)`. No spares. |
| plan | The two files are linked only by part-name strings: rename a part and its plan entry is silently orphaned. Geometry that depends on orientation (a squared-off knuckle for printing face-down) is separated from the orientation that justifies it, so an edit to the TOML alone looks safe when it isn't. |

Bias: one change request (a spare pin) favored `plan`, the only syntax with spares.

### Feedback the agents gave regardless of syntax (the most useful product input)

1. **State outcomes explicitly.**
   - Print `overhang 0 mm²` / "supports: none" (7 of 9 agents were unsure and some broke their design on purpose to check).
   - Make the headline "OK with N warnings".
   - Treat several solids in one part as an error unless declared.
2. **Judge joints against their fit:** "gap 0.15 mm (= snug)", with radial and axial contact reported separately. "touching" was ambiguous.
3. **Missing joint kinds:** `rest`/`contact` (a lid on a box always triggered a notice), and `hinge` with an axis and range for a motion check (two agents wrote their own sweep checks).
4. **Show rotation per instance**, or assembled bounds. "Left half at [0,0,0]" and "Right half at [0,0,0]" looked identical.
5. **Locations in model coordinates**, not print coordinates. Face numbers mean nothing to the modeler.
6. **Document:** what `param()` returns, the accepted placement forms (`Rot(...)` alone worked), whether `join(a, b)` order matters, and "`+Z` = upside down".
7. **Helpers people kept hand-writing:** teardrop holes for horizontal bores (5 of 9 runs), split-at-plane, dowel joints, mirrored placement.
8. **A way to inspect geometry outside a build:** several agents wrote throwaway stand-in modules. In the product, `query` covers this.
9. **Thin-wall sampling missed a 10 mm deck** and reported the 12.85 mm wall instead. Sampling coverage needs a look.

### Recommendation

The syntax barely affects success, so choose for readability and safety: start from **tree**, with these fixes:
- spares on the part (`Part(..., spares=1)`)
- naming an instance without a placement
- no shadowing of build123d names (e.g. `import partsmith as ps` → `ps.Part`)
- a warning for parts or instances created but not added to the assembly

Keep orientation in code, next to the geometry it shapes. A UI print plan can still override orientation and spares later, as visible overrides the agent sees in `since_last`, rather than as a second source of truth.

Caveats: one run per cell, all trial agents and the reviewer were the same model, the docs and tasks were written by the experimenter, and the tasks were medium-sized.

## Round 2: the recommended syntax, with orientation as axes or words

**Setup:**
- **Syntax:** tree with the review's fixes (`import partsmith as ps`, `spares`, naming without a placement, warnings for parts that were never placed) plus the new `rest` and `hinge` joints.
- **Evaluator upgrades from round-1 feedback:**
  - explicit "supports: none"
  - headline "OK with N warnings"
  - several solids in one part is an error
  - fits judged by measured radial gap
  - rotations and occupied space per instance
  - hinge sweep with a wrong-direction hint
- **Two conditions, differing only in `print_down`:**
  - `v2`: axes (`"+Z"`, `"-X"`, …)
  - `v2alias`: words first (`"upside_down"`, `"on_back"`, `"on_left"`, …), with axes still accepted
- **Tasks:** the hinge box (now: open 100°, one spare pin), the split bridge (named halves) and a new sign kit (sign printed on its back, two identical end caps printed on their closed end).
- **Docs:** [docs/v2.md](docs/v2.md) and [docs/v2alias.md](docs/v2alias.md). They also gained two build123d tips: polygon winding and teardrop holes.

| Run | Criteria met | Evaluations | Lines | Notes |
|---|---|---|---|---|
| v2 · hinge box | 15/15 | 5 (2 deliberate tests) | 67 | hinge 0–110° free; rest joint and spare pin unprompted; one winding mistake |
| v2alias · hinge box | 15/15 | 5 (4 deliberate tests) | 73 | first real attempt clean; tested the wrong-direction hint on purpose |
| v2 · split bridge | 11/11 | 2 | 68 | round holes → teardrops after the narrow-overhang warning |
| v2alias · split bridge | 11/11 | 2 | 71 | same |
| v2 · sign kit | 10/10 | 4 | 58 | text-plane placement mistake (build123d), a sed typo |
| v2alias · sign kit | 10/10 | 2 | 58 | the same text-plane placement mistake |

### Findings

- **The syntax still caused zero errors.** All six used `spares`, named instances, `rest` and `hinge` correctly without examples beyond the doc. Both sign agents independently found the plate/cap collision the brief didn't mention and solved it the same way.
- **Words for orientation did not help.** Axes were understood confidently, helped by "`+Z` = upside down" and the example. The words added new ambiguity: "`on_back`" ("lying on its back?") and "`on_left`" for a rod ("reads oddly"); one word-condition agent suggested axes are clearer for long parts. The only real confusion in either condition was placement vs. print orientation for a rotated instance, and the doc line "placement doesn't change it" resolved it. **Decision: axes only.**
- **The new evaluator features worked:**
  - **Hinge:** both agents used it; the wrong-direction hint was called "excellent".
  - **Fits:** radial gap judging confirmed every pin and dowel fit, teardrop holes included.
  - **Supports:** nobody was unsure about supports any more.
- **Remaining evaluator and product gaps:**
  1. **Locations:** problem locations are face numbers, which every agent found useless. Use model coordinates or a feature description.
  2. **Inspection:** 5 of 6 agents wrote a stand-in module to inspect their helpers. In Partsmith, `query` covers built parts; consider letting it import the model's helper functions too.
  3. **Fits:** flat fits (slots, sleeves) get no verdict. Judge gaps between parallel faces, and report resting contact separately from side gaps.
  4. **Hinge:** report the direction of motion and the maximum free angle; treat a collision within the declared range as an error.
  5. **Near-contact notice:** its 0.3 mm threshold equals the `loose` clearance, it sits outside Warnings, and it was asymmetric for a rotated twin.
  6. **Thin walls:** the check still misses the bridge deck (reports 12.85 mm, the deck is about 10 mm), and its threshold isn't stated.
  7. **Missing checks:** dowel insertion depth, pin retention, tall slender parts (a 3 × 59 mm pin printed standing), an explicit "fits build volume ✓", and the plate contents.
  8. **Helpers for recurring build123d work:** a teardrop hole that knows the part's print orientation, and text placement (font size vs. cap height, placing on a face).

### Final recommendation

**Tree syntax, `import partsmith as ps`, `print_down` as axes**, with `spares`, `part.at(name=…)`, joints `press`, `snug`, `sliding`, `loose`, `glue`, `screw`, `rest` and `hinge(axis, range)`, and warnings for parts that were never placed. See [docs/v2.md](docs/v2.md). Put the evaluator lessons from both rounds into Partsmith's build output.
