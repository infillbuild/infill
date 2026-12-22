"""Export a build: one plate as 3MF or STL (in print orientation), or the assembly as STEP.

Only what gets printed leaves: a part of another kind (a reference part) is in no export.

A 3MF for a Bambu printer is a Bambu Studio project that opens with the printer, process and filament
preselected (see bambu.py), when this machine has Bambu Studio's profiles. Otherwise it is a plain 3MF.

The file is written in the worker's scratch folder and sent back in the reply (base64): the worker
doesn't share a folder with the server."""

from __future__ import annotations

import base64
import tempfile
from pathlib import Path
from typing import Any

from build123d import Compound, Mesher, export_step, export_stl

from infill_worker import bambu
from infill_worker.build import _profile, cached_or_build
from infill_worker.design import BuiltInstance, Design
from infill_worker.plates import layout
from infill_worker.printability import location_from_matrix


def export(
    files: dict[str, str],
    overrides: dict[str, Any],
    profile: dict[str, Any] | None,
    fmt: str,
    part_names: list[str] | None = None,
    plate: int | None = None,
    saved_plates: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """3MF and STL hold one plate (default: plate 1) laid out for printing. STEP holds the printed parts of the
    assembly as placed, or one plate when plate is given. part_names limits the export to one copy of each named part."""
    build = cached_or_build(files, overrides, profile)
    design = build.design
    fmt = fmt.lower()
    if fmt not in ("3mf", "stl", "step"):
        raise ValueError(f"unsupported format {fmt!r}; use 3mf, stl or step")
    if not design.printed:
        raise ValueError("nothing to export: the model has only reference parts, which aren't printed")
    if part_names:
        known = {p.name: p for p in design.printed}
        references = [n for n in part_names if any(p.name == n and not p.printed for p in design.parts)]
        if references:
            raise ValueError(f"{', '.join(references)}: reference parts aren't printed, so they aren't exported. Printed parts: {', '.join(known)}")
        missing = [n for n in part_names if n not in known]
        if missing:
            raise ValueError(f"unknown part(s): {', '.join(missing)}. Available: {', '.join(known)}")
        chosen = [known[n] for n in part_names]
        design = Design(design.name, chosen, [_first(design, p) for p in chosen], [])

    target = Path(tempfile.mkdtemp(prefix="infill-export-")) / f"export.{fmt}"
    # A filtered parts export intentionally packs a new subset. Full exports retain the saved plate identities.
    plates = saved_plates if saved_plates is not None and not part_names else layout(design, _profile(profile), spares=not part_names)
    chosen_plate: dict[str, Any] | None = None

    if fmt == "step" and plate is None:
        shapes = []
        for inst in design.instances:
            if not inst.part.printed:
                continue
            s = inst.shape
            s.label = inst.name
            shapes.append(s)
        names = [i.name for i in design.instances if i.part.printed]
        plate_info: dict[str, Any] = {"plate": None, "plates": len(plates)}
    else:
        if not plates:
            raise ValueError("nothing to export: no part fits the build volume")
        index = plate or 1
        if not 1 <= index <= len(plates):
            raise ValueError(f"there is no plate {index}; this build has {len(plates)} plate(s)")
        chosen_plate = plates[index - 1]
        by_name = {p.name: p for p in design.parts}
        shapes, names = [], []
        for item in chosen_plate["items"]:
            s = location_from_matrix(item["matrix"]) * by_name[item["part"]].shape
            s.label = item["name"]
            shapes.append(s)
            names.append(item["name"])
        plate_info = {"plate": index, "plates": len(plates)}

    presets = _bambu_presets(profile, chosen_plate) if fmt == "3mf" and chosen_plate else None
    if presets and chosen_plate:
        bambu.write_project(target, design.name, chosen_plate["items"], {p.name: p for p in design.parts}, presets)
        plate_info["slicer_presets"] = {"printer": presets.printer, "process": presets.process, "filament": presets.filament, "changed": presets.changed}
    elif fmt == "3mf":
        mesher = Mesher()
        for s, n in zip(shapes, names):
            mesher.add_shape(s, linear_deflection=0.01, angular_deflection=0.1, part_number=n)
        mesher.write(str(target))
    elif fmt == "stl":
        export_stl(shapes[0] if len(shapes) == 1 else Compound(children=shapes), str(target), tolerance=0.01, angular_tolerance=0.1)
    else:
        export_step(shapes[0] if len(shapes) == 1 else Compound(children=shapes), str(target))

    data = target.read_bytes()
    target.unlink()
    target.parent.rmdir()
    return {"data": base64.b64encode(data).decode("ascii"), "parts": names, **plate_info}


def _bambu_presets(profile: dict[str, Any] | None, plate: dict[str, Any]) -> bambu.Presets | None:
    profile = profile or {}
    printer_id = str((profile.get("printer") or {}).get("id", "bambu-p1s"))
    return bambu.resolve(printer_id, float(profile.get("nozzle", 0.4)), str(plate["material"]), profile.get("process"))


def _first(design: Design, part: Any) -> BuiltInstance:
    return next(i for i in design.instances if i.part is part)
