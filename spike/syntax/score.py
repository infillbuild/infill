"""Score finished experiment runs against each task's hard criteria, plus effort from eval.log.

    uv run --project worker python spike/syntax/score.py            # all runs -> results.json + table
    uv run --project worker python spike/syntax/score.py <syntax> <run_dir>   # one run (used internally)
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TASKS = ("stool", "hinge-box", "split-bridge")
SYNTAXES = ("registry", "tree", "plan")
TASKS2 = ("hinge-box", "split-bridge", "sign-kit")
SYNTAXES2 = ("v2", "v2alias")


def _dims(shape) -> tuple[float, float, float]:
    s = shape.bounding_box().size
    return (s.X, s.Y, s.Z)


def score_one(syntax: str, run_dir: Path) -> dict:
    sys.path[:0] = [str(HERE / "harness" / syntax), str(HERE / "harness"), str(ROOT / "worker" / "src"), str(HERE)]
    import common
    import evaluate as ev
    from build123d import GeomType

    task = run_dir.name.split("-", 1)[1]
    out: dict = {"run": run_dir.name, "syntax": syntax, "task": task, "criteria": {}}
    c = out["criteria"]
    try:
        design, _ = ev.load_design(syntax, run_dir)
    except ev.Failure as exc:
        out["error"] = exc.message
        return out
    rep = ev.evaluate(design)
    out["eval_errors"] = rep["errors"]
    major_overhangs = [w for w in rep["warnings"] if "Needs supports" in w]
    c["evaluates without errors"] = not rep["errors"]
    c["no unsupported overhangs"] = not major_overhangs
    c["params declared"] = len(common._params)

    counts = {p["name"]: p["count"] for p in rep["parts"]}
    placed = {i.name: i.location * i.part.shape for i in design.instances}
    by_part: dict[str, list] = {}
    for i in design.instances:
        by_part.setdefault(i.part.name, []).append(i)
    kinds = {(frozenset((j.a.name, j.b.name))): j.kind for j in design.joints}

    def cyl_radii(shape) -> list[float]:
        # Read radii from the surface itself: partial cylinders (teardrop holes) have no build123d .radius.
        from OCP.BRepAdaptor import BRepAdaptor_Surface
        from OCP.GeomAbs import GeomAbs_Cylinder

        radii = set()
        for f in shape.faces():
            ad = BRepAdaptor_Surface(f.wrapped)
            if ad.GetType() == GeomAbs_Cylinder:
                radii.add(round(ad.Cylinder().Radius(), 3))
        return sorted(radii)

    def clearance_between(hole_shape, pin_shape, near: float) -> float | None:
        pins = [r for r in cyl_radii(pin_shape) if abs(r - near) < 0.6]
        holes = [r for r in cyl_radii(hole_shape) if abs(r - near) < 0.6]
        if not pins or not holes:
            return None
        p = max(pins)
        bigger = [h for h in holes if h >= p - 1e-6]
        return round(min(bigger) - p, 3) if bigger else None

    if task == "stool":
        legs = [i for i in design.instances if abs(i.part.shape.bounding_box().size.Z - 45) < 1 or abs(max(_dims(i.part.shape)) - 45) < 1]
        seat = [i for i in design.instances if abs(max(i.part.shape.bounding_box().size.X, i.part.shape.bounding_box().size.Y) - 60) < 1.5]
        c["2 part definitions"] = len(design.parts) == 2
        c["4 leg instances of one part"] = len(legs) == 4 and len({id(i.part) for i in legs}) == 1
        c["1 seat"] = len(seat) == 1
        if seat and legs:
            s = seat[0]
            c["every leg joined to seat"] = all(frozenset((s.name, l.name)) in kinds for l in legs)
            c["joints are press"] = all(kinds.get(frozenset((s.name, l.name))) == "press" for l in legs)
            c["leg bottoms at z = 0"] = all(abs(placed[l.name].bounding_box().min.Z) < 0.05 for l in legs)
            seat_bottom = placed[s.name].bounding_box().min.Z
            c["legs inserted ~4 mm"] = all(abs(placed[l.name].bounding_box().max.Z - seat_bottom - 4) < 0.6 for l in legs)
            clr = clearance_between(s.part.shape, legs[0].part.shape, 3.0)
            out["measured_clearance"] = clr
            c["press clearance 0.05–0.2 mm"] = clr is not None and 0.05 <= clr <= 0.2
    elif task == "hinge-box":
        c["3 part definitions"] = len(design.parts) == 3
        c["1 instance each"] = all(n == 1 for n in counts.values())
        pin = [i for i in design.instances if max(_dims(i.part.shape)) > 40 and min(_dims(i.part.shape)) < 4]
        lid = [i for i in design.instances if 2 < i.part.shape.bounding_box().size.Z < 9 and i not in pin and i.part.shape.bounding_box().size.X > 50]
        box = [i for i in design.instances if i not in pin and i not in lid]
        if pin and lid and box:
            p, l, b = pin[0], lid[0], box[0]
            c["pin joined to box"] = frozenset((p.name, b.name)) in kinds
            c["pin joined to lid"] = frozenset((p.name, l.name)) in kinds
            c["pin joints sliding"] = kinds.get(frozenset((p.name, b.name))) == "sliding" and kinds.get(frozenset((p.name, l.name))) == "sliding"
            # The lid plate's underside (a big downward face) rests on the box rim at z = 25; knuckles may hang lower.
            under = [f for f in placed[l.name].faces().filter_by(GeomType.PLANE) if f.normal_at().Z < -0.99 and f.area > 1000]
            c["lid closed on box"] = any(abs(f.center().Z - 25) < 0.6 for f in under)
            clr_b = clearance_between(b.part.shape, p.part.shape, 1.5)
            clr_l = clearance_between(l.part.shape, p.part.shape, 1.5)
            out["measured_clearance"] = [clr_b, clr_l]
            c["sliding clearance 0.15–0.3 mm"] = all(x is not None and 0.15 <= x <= 0.3 for x in (clr_b, clr_l))
            c["pin passes through all knuckles"] = float(placed[p.name].distance_to(placed[b.name])) < 0.35 and float(placed[p.name].distance_to(placed[l.name])) < 0.35
    elif task == "split-bridge":
        dowels = [i for i in design.instances if max(_dims(i.part.shape)) < 20]
        halves = [i for i in design.instances if i not in dowels]
        c["2 dowel instances of one part"] = len(dowels) == 2 and len({id(i.part) for i in dowels}) == 1
        c["2 halves"] = len(halves) == 2
        c["halves fit build volume"] = all(p["fits"] for p in rep["parts"])
        if len(halves) == 2:
            a, b = (placed[h.name].bounding_box() for h in halves)
            length = max(a.max.X, b.max.X) - min(a.min.X, b.min.X)
            c["assembled ~400 × 30 × 60"] = abs(length - 400) < 2 and abs(max(a.size.Y, b.size.Y) - 30) < 2 and abs(max(a.size.Z, b.size.Z) - 60) < 2
            c["halves glued"] = kinds.get(frozenset((halves[0].name, halves[1].name))) == "glue"
            c["each dowel joined to both halves"] = all(frozenset((d.name, h.name)) in kinds for d in dowels for h in halves)
            if dowels:
                clr = clearance_between(halves[0].part.shape, dowels[0].part.shape, 2.0)
                out["measured_clearance"] = clr
                c["snug clearance 0.1–0.2 mm"] = clr is not None and 0.1 <= clr <= 0.2
    if syntax.startswith("v2"):
        score_round2(task, design, rep, c, out, kinds, placed)
    return out


def score_round2(task, design, rep, c, out, kinds, placed) -> None:
    """Extra criteria for the round-2 tasks (spares, hinge, names, sign kit)."""
    from build123d import GeomType

    no_supports = all(p["supports"] == "none" or p["supports"].startswith("optional") for p in rep["parts"])
    c["no part needs supports"] = no_supports
    joints = {frozenset((j["a"], j["b"])): j for j in rep["joints"]}
    if task == "hinge-box":
        pin_parts = [p for p in design.parts if max(_dims(p.shape)) > 40 and min(_dims(p.shape)) < 4]
        c["spare pin"] = bool(pin_parts) and pin_parts[0].spares >= 1
        hinges = [j for j in rep["joints"] if j["kind"] == "hinge"]
        c["hinge declared"] = bool(hinges)
        c["lid opens ≥ 100° freely"] = bool(hinges) and hinges[0]["ok"] and abs(hinges[0].get("swing_free_to", 0)) >= 100
        pin_joints = [j for j in rep["joints"] if j["kind"] == "sliding"]
        c["pin fits confirmed by evaluator"] = len(pin_joints) >= 2 and all(j["ok"] and "radial_gap" in j for j in pin_joints)
        out["rest_joint_declared"] = any(j["kind"] == "rest" for j in rep["joints"])
        out["hinge"] = hinges[0]["state"] if hinges else None
    elif task == "split-bridge":
        names = {i.name for i in design.instances}
        c["halves named Left/Right"] = {"Left half", "Right half"} <= names
    elif task == "sign-kit":
        def dims(i):
            return sorted(_dims(i.part.shape))
        sign = [i for i in design.instances if abs(dims(i)[2] - 110) < 2 and abs(dims(i)[1] - 50) < 2]
        base = [i for i in design.instances if abs(dims(i)[2] - 120) < 3 and abs(dims(i)[1] - 40) < 3 and i not in sign]
        caps = [i for i in design.instances if i not in sign and i not in base]
        c["3 part definitions"] = len(design.parts) == 3
        c["1 sign, 1 base"] = len(sign) == 1 and len(base) == 1
        c["2 caps of one part"] = len(caps) == 2 and len({id(i.part) for i in caps}) == 1
        if sign and base:
            s_, b_ = sign[0], base[0]
            c["sign joined to base"] = frozenset((s_.name, b_.name)) in joints
            c["each cap joined to base"] = all(frozenset((cp.name, b_.name)) in joints for cp in caps)
            sp = next(p for p in rep["parts"] if p["name"] == s_.part.name)
            c["sign prints flat"] = sp["size"][2] <= 5
            # Text up: the full plate lies on the bed, so the biggest downward face at z = 0 is the plate's back.
            import evaluate as ev
            o = ev.oriented(s_.part.shape, s_.part.down)
            down = [f.area for f in o.faces().filter_by(GeomType.PLANE) if f.normal_at().Z < -0.99 and abs(f.center().Z) < 0.05]
            c["text faces up"] = bool(down) and max(down) > 4000
            out["sign_down"] = s_.part.down


def effort(run_dir: Path) -> dict:
    log = run_dir / "eval.log"
    lines = [json.loads(l) for l in log.read_text().splitlines()] if log.exists() else []
    kinds: dict[str, int] = {}
    for l in lines:
        k = "ok" if l["ok"] else (l.get("kind") or "problems")
        kinds[k] = kinds.get(k, 0) + 1
    model = run_dir / "model.py"
    code_lines = [ln for ln in model.read_text().splitlines() if ln.strip() and not ln.strip().startswith("#")] if model.exists() else []
    plan = run_dir / "plan.toml"
    plan_lines = [ln for ln in plan.read_text().splitlines() if ln.strip() and not ln.strip().startswith("#")] if plan.exists() else []
    return {"evals": len(lines), "outcomes": kinds, "first": lines[0]["t"] if lines else None, "last": lines[-1]["t"] if lines else None,
            "code_lines": len(code_lines), "plan_lines": len(plan_lines)}


def main() -> None:
    if len(sys.argv) == 3:
        print(json.dumps(score_one(sys.argv[1], Path(sys.argv[2]).resolve()), default=str))
        return
    results = []
    combos = [(t, s) for t in TASKS for s in SYNTAXES] + [(t, s) for t in TASKS2 for s in SYNTAXES2]
    for task, syntax in combos:
        if True:
            run_dir = HERE / "runs" / f"{syntax}-{task}"
            if not run_dir.exists():
                continue
            proc = subprocess.run([sys.executable, __file__, syntax, str(run_dir)], capture_output=True, text=True)
            try:
                r = json.loads(proc.stdout.strip().splitlines()[-1])
            except Exception:  # noqa: BLE001
                r = {"run": run_dir.name, "syntax": syntax, "task": task, "error": (proc.stderr or proc.stdout)[-800:]}
            r["effort"] = effort(run_dir)
            results.append(r)
    (HERE / "results.json").write_text(json.dumps(results, indent=2, default=str))
    for r in results:
        crit = r.get("criteria", {})
        passed = sum(1 for k, v in crit.items() if v is True)
        total = sum(1 for v in crit.values() if isinstance(v, bool))
        e = r["effort"]
        failed = [k for k, v in crit.items() if v is False]
        print(f"{r['run']:28s} {passed}/{total} criteria  evals={e['evals']:2d} {e['outcomes']}  code={e['code_lines']}+{e['plan_lines']} lines"
              + (f"\n    failed: {', '.join(failed)}" if failed else "") + (f"\n    ERROR: {r['error']}" if r.get("error") else ""))


if __name__ == "__main__":
    main()
