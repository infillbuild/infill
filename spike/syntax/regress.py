"""Regression fixtures: build the round-2 runs through the real worker and compare joint verdicts with the spike.

    npm run regress      (PYTHONPATH=worker/src uv run --project worker python spike/syntax/regress.py)

Each run's eval.json holds the verdicts the spike evaluator gave. The shipped API takes axes only for print_down,
so the alias condition's words are replaced by their axes before building. The runs predate the rename to Infill,
so their `partsmith` imports are pointed at `infill`.
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

from infill_worker.build import run_build

RUNS = Path(__file__).resolve().parent / "runs"
WORDS = {"as_modeled": "-Z", "upside_down": "+Z", "on_front": "-Y", "on_back": "+Y", "on_left": "-X", "on_right": "+X"}


def main() -> int:
    bad = 0
    for run in sorted(RUNS.glob("v2*-*")):
        spike = json.loads((run / "eval.json").read_text())
        files = {str(p.relative_to(run)): p.read_text(encoding="utf-8") for p in run.rglob("*.py")}
        for word, axis in WORDS.items():
            files = {k: v.replace(f'"{word}"', f'"{axis}"') for k, v in files.items()}
        files = {k: re.sub(r"\bpartsmith\b", "infill", v) for k, v in files.items()}
        started = time.perf_counter()
        r = run_build(files, {}, None)
        secs = time.perf_counter() - started
        if not r["ok"]:
            print(f"✗ {run.name}: build failed: {r['error']['message']}")
            bad += 1
            continue
        mine = {(j["a"], j["b"], j["kind"]): j for j in r["joints"]}
        theirs = {(j["a"], j["b"], j["kind"]): j for j in spike.get("joints", [])}
        diffs = [k for k in sorted(set(mine) | set(theirs)) if k not in mine or k not in theirs or mine[k]["ok"] != theirs[k]["ok"]]
        mark = "✓" if not diffs and not r["problems"] else "✗"
        print(f"{mark} {run.name}: {len(mine)} joints, {len(r['problems'])} problems, {len(r['warnings'])} warnings, {len(r['plates'])} plate(s), {secs:.1f} s")
        for k in diffs:
            a, b = mine.get(k), theirs.get(k)
            print(f"    {' ↔ '.join(k[:2])} ({k[2]}): worker {a and a['state']!r}, spike {b and b['state']!r}")
        for p in r["problems"]:
            print(f"    problem: {p}")
        bad += bool(diffs or r["problems"])
    print("All fixtures match the spike's verdicts." if not bad else f"{bad} fixture(s) differ.")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
