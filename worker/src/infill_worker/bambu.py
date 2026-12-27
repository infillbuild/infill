"""Write a plate as a Bambu Studio project 3MF, with the printer, process and filament preselected.

Bambu Studio opens a plain 3MF as geometry only (02.08.02 even warns that its config is invalid). A project
3MF carries the full settings in Metadata/project_settings.config, with the names of the system presets they
came from. On load Bambu Studio replaces every value not listed in different_settings_to_system with the named
preset's own value, so the project opens on exactly those presets. The values themselves are
written out the way Bambu Studio flattens presets, for tools that read them as they are (its CLI, OrcaSlicer).

The project's print settings pick the process preset and may set a few values on top of it (overrides). Those are
listed in different_settings_to_system, so Bambu Studio keeps them and shows them as changes to the preset.

The presets come from the Bambu Studio installed on this machine (its system profiles folder). Without one,
or for a printer or material it has no preset for, the caller falls back to a plain 3MF.
"""

from __future__ import annotations

import copy
import json
import os
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from xml.sax.saxutils import quoteattr

from infill_worker.printability import location_from_matrix
from infill_worker.tessellate import triangulate

# Infill printer id -> Bambu machine model.
PRINTER_MODELS = {
    "bambu-a1-mini": "Bambu Lab A1 mini",
    "bambu-a1": "Bambu Lab A1",
    "bambu-p1s": "Bambu Lab P1S",
    "bambu-x1c": "Bambu Lab X1 Carbon",
    "bambu-h2d": "Bambu Lab H2D",
}

# Keyword in the plate's material name -> Bambu filament family. PLA uses the printer's default filament;
# any other material gets a plain 3MF.
FILAMENT_FAMILIES = [("petg", "Generic PETG"), ("abs", "Generic ABS"), ("asa", "Generic ASA"), ("tpu", "Generic TPU")]

DEFAULT_COLOR = "#FFFFFF"


# Keys that describe a preset file rather than a setting; a project does not carry them.
PRESET_KEYS = {
    "type", "from", "name", "inherits", "include", "instantiation", "setting_id", "filament_id", "description",
    "renamed_from", "compatible_printers", "compatible_printers_condition", "compatible_prints", "compatible_prints_condition",
}


@dataclass
class Presets:
    version: str
    printer: str
    process: str
    filament: str
    bed_center: tuple[float, float]
    settings: dict[str, Any]  # project_settings.config without filament_colour
    changed: dict[str, str]  # the process settings that differ from the preset, by Bambu Studio's name


def profiles_dir() -> Path | None:
    """The BBL system profiles folder of the installed Bambu Studio: the one it keeps up to date, else the bundled one."""
    candidates: list[Path] = []
    if env := os.environ.get("INFILL_BAMBU_PROFILES"):
        candidates.append(Path(env))
    home = Path.home()
    if sys.platform == "darwin":
        candidates += [
            home / "Library/Application Support/BambuStudio/system/BBL",
            Path("/Applications/BambuStudio.app/Contents/Resources/profiles/BBL"),
        ]
    elif sys.platform == "win32":
        if appdata := os.environ.get("APPDATA"):
            candidates.append(Path(appdata) / "BambuStudio/system/BBL")
        candidates.append(Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Bambu Studio/resources/profiles/BBL")
    else:
        candidates += [
            home / ".config/BambuStudio/system/BBL",
            home / ".var/app/com.bambulab.BambuStudio/config/BambuStudio/system/BBL",
        ]
    return next((c for c in candidates if (c.parent / "BBL.json").is_file() and (c / "machine").is_dir()), None)


def overrides(chosen: dict[str, Any], preset: dict[str, Any]) -> dict[str, str]:
    """The values a project sets on top of its process preset, as Bambu Studio's settings; those the preset has anyway are left out."""
    out: dict[str, str] = {}
    if (walls := chosen.get("walls")) is not None:
        out["wall_loops"] = str(walls)
    if (wall_type := chosen.get("wallType")) is not None:
        out["wall_generator"] = str(wall_type)
    if (pattern := chosen.get("infillPattern")) is not None:
        out["sparse_infill_pattern"] = str(pattern)
    if (infill := chosen.get("infill")) is not None:
        # The densities of the skin and skeleton patterns go with it in Bambu Studio's own presets.
        out.update({k: f"{infill}%" for k in ("sparse_infill_density", "skin_infill_density", "skeleton_infill_density") if k in preset})
        # Only straight lines can fill a part completely; Bambu Studio refuses 100% with grid, gyroid and the like.
        if infill == 100:
            out["sparse_infill_pattern"] = "zig-zag"
    if (brim := chosen.get("brim")) is not None:
        out["brim_type"] = "outer_only" if brim else "no_brim"
    return {k: v for k, v in out.items() if preset.get(k) != v}


def resolve(printer_id: str, nozzle: float, material: str, process: dict[str, Any] | None = None, root: Path | None = None) -> Presets | None:
    """
    The Bambu system presets for this printer, nozzle and material, or None if they cannot be found. process names the
    process preset and what to set on top of it (the profile's process); without one it's the printer's default.
    """
    chosen = process or {}
    model = PRINTER_MODELS.get(printer_id)
    root = root or profiles_dir()
    if not model or not root:
        return None
    try:
        index = json.loads((root.parent / "BBL.json").read_text())
        machine_name = f"{model} {nozzle:g} nozzle"
        known = {kind: {e["name"]: e["sub_path"] for e in index.get(f"{kind}_list", [])} for kind in ("machine", "process", "filament")}
        if machine_name not in known["machine"]:
            return None
        machine = _load(root, known["machine"], machine_name)
        model_info = json.loads((root / f"machine/{model}.json").read_text())

        process_name = str(chosen.get("preset") or machine.get("default_print_profile", ""))
        if process_name not in known["process"]:
            return None
        preset = _load(root, known["process"], process_name)
        if not _fits(preset, machine_name):
            return None
        changed = overrides(chosen, preset)

        defaults = [str(n) for n in machine.get("default_filament_profile", [])]
        # The first one named wins: "ABS / ASA" prints as ABS.
        hits = sorted((material.lower().find(key), f) for key, f in FILAMENT_FAMILIES if key in material.lower())
        family = hits[0][1] if hits else None
        if family is None:
            if "pla" not in material.lower():
                return None  # no Bambu filament to match it with
            names = [n for n in defaults if n in known["filament"]]
        else:
            # "Generic PETG" (X1 / P1 series) or "Generic PETG @BBL A1"; the variant named like the default filament first.
            suffixes = {_suffix(n) for n in defaults}
            names = sorted(
                (n for n in known["filament"] if n == family or n.startswith(f"{family} @")),
                key=lambda n: (_suffix(n) not in suffixes, len(n), n),
            )
        filament_name, filament = next(((n, f) for n in names if _fits(f := _load(root, known["filament"], n), machine_name)), (None, None))
        if filament_name is None or filament is None:
            return None

        version = str(index.get("version", ""))
        # Flattened like Bambu Studio's PresetBundle::full_fff_config: process, then printer, then filament.
        settings: dict[str, Any] = {}
        for source in (preset, machine, filament):
            settings.update({k: v for k, v in source.items() if k not in PRESET_KEYS})
        settings.update(changed)
        settings.update(
            {
                "name": "project_settings",
                "from": "project",
                "version": version,
                "printer_technology": "FFF",
                "print_settings_id": process_name,
                "printer_settings_id": machine_name,
                "filament_settings_id": [filament_name],
                "filament_ids": [str(filament.get("filament_id", ""))],
                "print_compatible_printers": preset.get("compatible_printers") or [],
                "different_settings_to_system": [";".join(sorted(changed)), "", ""],
                "curr_bed_type": str(model_info.get("default_bed_type", "Textured PEI Plate")),
            }
        )
        if variants := filament.get("filament_extruder_variant"):
            settings["filament_self_index"] = ["1"] * len(variants)

        xs, ys = zip(*(tuple(float(v) for v in p.split("x")) for p in machine.get("printable_area", ["0x0", "256x256"])))
        return Presets(
            version=version,
            printer=machine_name,
            process=process_name,
            filament=filament_name,
            bed_center=((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2),
            settings=settings,
            changed=changed,
        )
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _load(root: Path, sub_paths: dict[str, str], name: str) -> dict[str, Any]:
    """A preset with its inherits chain and includes applied, like Bambu Studio loads it."""
    data = json.loads((root / sub_paths[name]).read_text())
    out = _load(root, sub_paths, data["inherits"]) if data.get("inherits") else {}
    for include in data.get("include") or []:
        out.update(_load(root, sub_paths, include))
    out.update(data)
    return out


def _fits(preset: dict[str, Any], machine_name: str) -> bool:
    printers = preset.get("compatible_printers") or []
    return str(preset.get("instantiation")) == "true" and (not printers or machine_name in printers)


def _suffix(name: str) -> str:
    return name.split(" @", 1)[-1]


def write_project(path: Path, title: str, items: list[dict[str, Any]], parts: dict[str, Any], presets: Presets) -> None:
    """Write one plate. items are the plate's {part, name, matrix} entries; parts maps part names to BuiltParts."""
    meshes: dict[tuple[str, tuple[float, ...]], tuple[int, str, tuple[float, float, float]]] = {}
    objects: list[tuple[int, int, str, str, list[float]]] = []  # (object id, mesh id, file, name, position)
    files: dict[str, str] = {}
    next_id = 1
    bx, by = presets.bed_center
    for item in items:
        m = item["matrix"]
        rot = tuple(round(v, 9) for v in (m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]))
        key = (item["part"], rot)
        if key not in meshes:
            # Copies of a part in the same orientation share one mesh, centered on its bounding box.
            oriented = location_from_matrix([*m[0:3], 0, *m[4:7], 0, *m[8:11], 0]) * parts[item["part"]].shape
            bb = oriented.bounding_box()
            center = (bb.center().X, bb.center().Y, bb.center().Z)
            mesh_id, next_id = next_id, next_id + 1
            name = f"3D/Objects/object_{mesh_id}.model"
            files[name] = _mesh_model(mesh_id, oriented, center)
            meshes[key] = (mesh_id, name, center)
        mesh_id, name, center = meshes[key]
        position = [center[0] + m[3] + bx, center[1] + m[7] + by, center[2] + m[11]]
        objects.append((next_id, mesh_id, name, item["name"], position))
        next_id += 1

    color = (parts[items[0]["part"]].color or DEFAULT_COLOR).upper() if items else DEFAULT_COLOR
    settings = {**presets.settings, "filament_colour": [color]}

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("_rels/.rels", ROOT_RELS)
        z.writestr("3D/3dmodel.model", _main_model(title, presets.version, objects))
        z.writestr("3D/_rels/3dmodel.model.rels", _model_rels(list(files)))
        for name, body in files.items():
            z.writestr(name, body)
        z.writestr("Metadata/model_settings.config", _model_settings(objects, title))
        z.writestr("Metadata/project_settings.config", json.dumps(settings, indent=4))
        z.writestr("Metadata/slice_info.config", _slice_info(presets.version))


def _mesh_model(mesh_id: int, shape: Any, center: tuple[float, float, float]) -> str:
    verts, tris = _weld(copy.deepcopy(shape))
    cx, cy, cz = center
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        f'<model unit="millimeter" xml:lang="en-US" {NAMESPACES} requiredextensions="p">',
        ' <metadata name="BambuStudio:3mfVersion">1</metadata>',
        " <resources>",
        f'  <object id="{mesh_id}" p:UUID="{_uuid(mesh_id, 1)}" type="model">',
        "   <mesh>",
        "    <vertices>",
    ]
    lines += [f'     <vertex x="{x - cx:.6f}" y="{y - cy:.6f}" z="{z - cz:.6f}"/>' for x, y, z in verts]
    lines += ["    </vertices>", "    <triangles>"]
    lines += [f'     <triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in tris]
    lines += ["    </triangles>", "   </mesh>", "  </object>", " </resources>", " <build/>", "</model>", ""]
    return "\n".join(lines)


def _weld(shape: Any) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    """Tessellate and merge the vertices that faces share, so the slicer gets a closed mesh."""
    raw, triangles = triangulate(shape, 0.01, 0.1)
    index: dict[tuple[float, float, float], int] = {}
    remap = [index.setdefault((round(v.X, 6), round(v.Y, 6), round(v.Z, 6)), len(index)) for v in raw]
    tris = [(remap[a], remap[b], remap[c]) for a, b, c in triangles]
    return list(index), [t for t in tris if t[0] != t[1] and t[1] != t[2] and t[0] != t[2]]


def _main_model(title: str, version: str, objects: list[tuple[int, int, str, str, list[float]]]) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        f'<model unit="millimeter" xml:lang="en-US" {NAMESPACES} requiredextensions="p">',
        # Marks the file as a Bambu Studio project. The profiles' version is never newer than the app that
        # installed them, so Bambu Studio does not warn about a newer file.
        f' <metadata name="Application">BambuStudio-{version}</metadata>',
        ' <metadata name="BambuStudio:3mfVersion">1</metadata>',
        f" <metadata name=\"Title\">{_text(title)}</metadata>",
        " <resources>",
    ]
    for obj_id, mesh_id, file, _, _ in objects:
        lines += [
            f'  <object id="{obj_id}" p:UUID="{_uuid(obj_id, 0)}" type="model">',
            "   <components>",
            f'    <component p:path="/{file}" objectid="{mesh_id}" p:UUID="{_uuid(obj_id, 2)}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>',
            "   </components>",
            "  </object>",
        ]
    lines += [" </resources>", f' <build p:UUID="{_uuid(0, 3)}">']
    for obj_id, _, _, _, (x, y, z) in objects:
        lines.append(f'  <item objectid="{obj_id}" p:UUID="{_uuid(obj_id, 4)}" transform="1 0 0 0 1 0 0 0 1 {x:.6f} {y:.6f} {z:.6f}" printable="1"/>')
    lines += [" </build>", "</model>", ""]
    return "\n".join(lines)


def _model_rels(files: list[str]) -> str:
    rels = "".join(
        f'\n <Relationship Target="/{f}" Id="rel-{i + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' for i, f in enumerate(files)
    )
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels}\n</Relationships>\n'


def _model_settings(objects: list[tuple[int, int, str, str, list[float]]], title: str) -> str:
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', "<config>"]
    for obj_id, mesh_id, _, name, _ in objects:
        lines += [
            f'  <object id="{obj_id}">',
            f'    <metadata key="name" value={quoteattr(name)}/>',
            '    <metadata key="extruder" value="1"/>',
            f'    <part id="{mesh_id}" subtype="normal_part">',
            f'      <metadata key="name" value={quoteattr(name)}/>',
            '      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>',
            "    </part>",
            "  </object>",
        ]
    lines += [
        "  <plate>",
        '    <metadata key="plater_id" value="1"/>',
        f'    <metadata key="plater_name" value={quoteattr(title)}/>',
        '    <metadata key="locked" value="false"/>',
    ]
    for obj_id, *_ in objects:
        lines += [
            "    <model_instance>",
            f'      <metadata key="object_id" value="{obj_id}"/>',
            '      <metadata key="instance_id" value="0"/>',
            "    </model_instance>",
        ]
    lines += ["  </plate>", "</config>", ""]
    return "\n".join(lines)


def _slice_info(version: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n  <header>\n'
        '    <header_item key="X-BBL-Client-Type" value="slicer"/>\n'
        f'    <header_item key="X-BBL-Client-Version" value={quoteattr(version)}/>\n'
        "  </header>\n</config>\n"
    )


def _uuid(n: int, kind: int) -> str:
    return f"{n:08x}-{kind:04x}-4000-8000-000000000000"


def _text(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


NAMESPACES = (
    'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" '
    'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" '
    'xmlns:BambuStudio="http://schemas.bambulab.com/package/2021"'
)

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="png" ContentType="image/png"/>
</Types>
"""

ROOT_RELS = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""
