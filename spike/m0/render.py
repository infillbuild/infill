"""M0 spike harness: build a model script with the Partsmith worker code and render 4 views.

    uv run python render.py parts/bracket.py out/bracket.png

Prints the same summary the agent will get from build(), then writes a PNG
(iso, front, top, right) so the result can be checked visually.
"""

from __future__ import annotations

import base64
import sys
from array import array
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "worker" / "src"))

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from mpl_toolkits.mplot3d.art3d import Line3DCollection, Poly3DCollection  # noqa: E402

from partsmith_worker.build import run_build  # noqa: E402

VIEWS = [("iso", 25, -55), ("front", 0, -90), ("top", 90, -90), ("right", 0, 0)]
LIGHT = (0.4, -0.5, 0.75)


def main() -> None:
    model, out = Path(sys.argv[1]), Path(sys.argv[2])
    result = run_build({"model.py": model.read_text()}, {}, None)
    print(f"ok={result['ok']}  {result['durationMs']:.0f} ms")
    if result["stdout"]:
        print("stdout:", result["stdout"].strip())
    if not result["ok"]:
        err = result["error"]
        print(f"ERROR {err['type']}: {err['message']}  (line {err['line']}: {err['code']})")
        print(err["traceback"])
        sys.exit(1)
    for p in result["parts"]:
        s = p["size"]
        print(
            f"  {p['name']}: {s[0]:.2f} x {s[1]:.2f} x {s[2]:.2f} mm, min {p['bboxMin']}, "
            f"vol {p['volume'] / 1000:.2f} cm3, valid={p['valid']}, solids={p['solids']}, faces={p['faces']}"
        )
    for w in result["warnings"]:
        print("  warning:", w)
    for prm in result["params"]:
        print(f"  param {prm['name']} = {prm['value']} {prm['unit'] or ''}")
    render(result["mesh"], out)
    print("wrote", out)


def render(mesh: dict, out: Path) -> None:
    tris_all, colors_all, edges_all = [], [], []
    palette = ["#4C8BF5", "#F59E0B", "#10B981", "#EF4444", "#8B5CF6"]
    for i, part in enumerate(mesh["parts"]):
        pos = _f32(part["positions"])
        idx = _u32(part["indices"])
        verts = [(pos[j], pos[j + 1], pos[j + 2]) for j in range(0, len(pos), 3)]
        base = matplotlib.colors.to_rgb(part["color"] or palette[i % len(palette)])
        for t in range(0, len(idx), 3):
            a, b, c = verts[idx[t]], verts[idx[t + 1]], verts[idx[t + 2]]
            tris_all.append((a, b, c))
            n = _normal(a, b, c)
            shade = 0.45 + 0.55 * max(0.0, sum(n[k] * LIGHT[k] for k in range(3)) / _len(LIGHT))
            colors_all.append(tuple(min(1, ch * shade) for ch in base))
        ep = _f32(part["edgePositions"])
        for start, count in part["edgeRanges"]:
            pts = [(ep[3 * k], ep[3 * k + 1], ep[3 * k + 2]) for k in range(start, start + count)]
            edges_all.extend(zip(pts, pts[1:]))

    bb = mesh["bbox"]
    lo, hi = bb["min"], bb["max"]
    span = max(hi[k] - lo[k] for k in range(3)) or 1
    mid = [(lo[k] + hi[k]) / 2 for k in range(3)]

    fig = plt.figure(figsize=(10, 10), dpi=110)
    for n, (label, elev, azim) in enumerate(VIEWS):
        ax = fig.add_subplot(2, 2, n + 1, projection="3d")
        ax.add_collection3d(Poly3DCollection(tris_all, facecolors=colors_all, edgecolors="none", linewidths=0))
        ax.add_collection3d(Line3DCollection(edges_all, colors="#111827", linewidths=0.6))
        for k, setter in enumerate((ax.set_xlim, ax.set_ylim, ax.set_zlim)):
            setter(mid[k] - span / 2, mid[k] + span / 2)
        ax.set_box_aspect((1, 1, 1))
        ax.view_init(elev=elev, azim=azim)
        ax.set_proj_type("ortho")
        ax.set_title(f"{label}  ({hi[0]-lo[0]:.1f} x {hi[1]-lo[1]:.1f} x {hi[2]-lo[2]:.1f} mm)", fontsize=9)
        ax.set_xlabel("X"), ax.set_ylabel("Y"), ax.set_zlabel("Z")
        ax.tick_params(labelsize=6)
    fig.tight_layout()
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out)


def _f32(b64: str) -> array:
    a = array("f")
    a.frombytes(base64.b64decode(b64))
    return a


def _u32(b64: str) -> array:
    a = array("I")
    a.frombytes(base64.b64decode(b64))
    return a


def _normal(a, b, c):
    u = [b[k] - a[k] for k in range(3)]
    v = [c[k] - a[k] for k in range(3)]
    n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    length = _len(n) or 1
    return tuple(x / length for x in n)


def _len(v) -> float:
    return sum(x * x for x in v) ** 0.5


if __name__ == "__main__":
    main()
