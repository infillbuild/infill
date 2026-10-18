"""Export built parts to 3MF, STL or STEP."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from build123d import Compound, Mesher, export_step, export_stl

from partsmith_worker.build import cached_or_build


def export(
    files: dict[str, str],
    overrides: dict[str, Any],
    profile: dict[str, Any] | None,
    fmt: str,
    path: str,
    part_names: list[str] | None = None,
) -> dict[str, Any]:
    build = cached_or_build(files, overrides, profile)
    parts = build.parts
    if part_names:
        missing = [n for n in part_names if n not in {p.name for p in parts}]
        if missing:
            raise ValueError(f"unknown part(s): {', '.join(missing)}. Available: {', '.join(p.name for p in parts)}")
        parts = [p for p in parts if p.name in part_names]

    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    fmt = fmt.lower()

    if fmt == "3mf":
        mesher = Mesher()
        for p in parts:
            shape = p.shape
            shape.label = p.name
            mesher.add_shape(shape, linear_deflection=0.01, angular_deflection=0.1, part_number=p.name)
        mesher.write(str(target))
    elif fmt == "stl":
        shape = parts[0].shape if len(parts) == 1 else Compound(children=[p.shape for p in parts])
        export_stl(shape, str(target), tolerance=0.01, angular_tolerance=0.1)
    elif fmt == "step":
        children = []
        for p in parts:
            p.shape.label = p.name
            children.append(p.shape)
        shape = children[0] if len(children) == 1 else Compound(children=children)
        export_step(shape, str(target))
    else:
        raise ValueError(f"unsupported format {fmt!r}; use 3mf, stl or step")

    return {"path": str(target), "parts": [p.name for p in parts], "bytes": target.stat().st_size}
