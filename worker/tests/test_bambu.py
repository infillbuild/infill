"""A project's print settings have to reach the Bambu Studio file: the preset it names, and what is set on top of it."""
import base64
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from build123d import Align, Box

from infill_worker import bambu
from infill_worker.export import export

MACHINE = "Bambu Lab A1 0.4 nozzle"
STANDARD, FINE, OTHER = "0.20mm Standard @BBL A1", "0.12mm High Quality @BBL A1", "0.12mm Fine @BBL H2D"
IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


def profiles(folder: Path) -> Path:
    """The few of Bambu Studio's system presets these tests need, laid out as it lays them out."""
    densities = {"sparse_infill_density": "15%", "skin_infill_density": "15%", "skeleton_infill_density": "15%"}
    process = {"instantiation": "true", "compatible_printers": [MACHINE], "wall_loops": "2", "wall_generator": "classic", **densities}
    presets = {
        "machine": {
            MACHINE: {"default_print_profile": STANDARD, "default_filament_profile": ["PLA @BBL A1"], "printable_area": ["0x0", "256x0", "256x256", "0x256"]},
        },
        "process": {
            STANDARD: {**process, "layer_height": "0.2", "sparse_infill_pattern": "grid"},
            FINE: {"inherits": STANDARD, "instantiation": "true", "layer_height": "0.12", "sparse_infill_pattern": "gyroid"},
            OTHER: {**process, "compatible_printers": ["Bambu Lab H2D 0.4 nozzle"], "layer_height": "0.12"},
        },
        "filament": {"PLA @BBL A1": {"instantiation": "true", "compatible_printers": [MACHINE], "filament_id": "GFA00"}},
    }
    root = folder / "BBL"
    index: dict = {"version": "02.08.00.05"}
    for kind, named in presets.items():
        (root / kind).mkdir(parents=True)
        index[f"{kind}_list"] = [{"name": name, "sub_path": f"{kind}/{name}.json"} for name in named]
        for name, preset in named.items():
            (root / kind / f"{name}.json").write_text(json.dumps({"name": name, **preset}))
    (root / "machine/Bambu Lab A1.json").write_text(json.dumps({"default_bed_type": "Textured PEI Plate"}))
    (folder / "BBL.json").write_text(json.dumps(index))
    return root


class PrintSettings(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.root = profiles(self.folder)

    def resolve(self, process=None):
        return bambu.resolve("bambu-a1", 0.4, "PLA", process, self.root)

    def test_the_preset_named_is_used_unchanged(self):
        presets = self.resolve({"preset": FINE})
        self.assertEqual(presets.process, FINE)
        self.assertEqual(presets.settings["print_settings_id"], FINE)
        self.assertEqual(presets.settings["layer_height"], "0.12")
        self.assertEqual(presets.settings["different_settings_to_system"], ["", "", ""])

    def test_without_one_it_is_the_printers_default(self):
        self.assertEqual(self.resolve().process, STANDARD)

    def test_a_preset_the_printer_does_not_have_gives_a_plain_file(self):
        self.assertIsNone(self.resolve({"preset": "0.12mm Nonesuch"}))
        self.assertIsNone(self.resolve({"preset": OTHER}))

    def test_overrides_are_set_and_listed(self):
        presets = self.resolve({"preset": FINE, "walls": 3, "wallType": "arachne", "infill": 40, "brim": True})
        expected = {
            "wall_loops": "3",
            "wall_generator": "arachne",
            "sparse_infill_density": "40%",
            "skin_infill_density": "40%",
            "skeleton_infill_density": "40%",
            "brim_type": "outer_only",
        }
        self.assertEqual({k: presets.settings[k] for k in expected}, expected)
        # Bambu Studio puts the preset's own value back for any it doesn't find in this list.
        self.assertEqual(presets.settings["different_settings_to_system"], [";".join(sorted(expected)), "", ""])

    def test_a_value_the_preset_has_anyway_is_not_an_override(self):
        self.assertEqual(self.resolve({"preset": FINE, "walls": 2, "wallType": "classic", "infill": 15}).changed, {})

    def test_zero_infill_and_no_brim_count_as_set(self):
        changed = self.resolve({"preset": FINE, "infill": 0, "brim": False}).changed
        self.assertEqual((changed["sparse_infill_density"], changed["brim_type"]), ("0%", "no_brim"))

    def test_solid_infill_gets_a_pattern_that_can_be_solid(self):
        self.assertEqual(self.resolve({"preset": FINE, "infill": 100}).changed["sparse_infill_pattern"], "zig-zag")
        self.assertEqual(self.resolve({"preset": FINE, "infill": 100, "infillPattern": "cubic"}).changed["sparse_infill_pattern"], "zig-zag")

    def test_an_infill_pattern_is_set_unless_the_preset_has_it(self):
        self.assertEqual(self.resolve({"preset": FINE, "infillPattern": "cubic"}).changed, {"sparse_infill_pattern": "cubic"})
        self.assertEqual(self.resolve({"preset": FINE, "infillPattern": "gyroid"}).changed, {})
        self.assertEqual(self.resolve({"preset": STANDARD, "infillPattern": "gyroid"}).changed, {"sparse_infill_pattern": "gyroid"})

    def test_the_file_carries_them(self):
        part = SimpleNamespace(shape=Box(10, 10, 5, align=(Align.CENTER, Align.CENTER, Align.MIN)), color=None)
        path = self.folder / "plate.3mf"
        items = [{"part": "Block", "name": "Block", "matrix": IDENTITY}]
        bambu.write_project(path, "Test", items, {"Block": part}, self.resolve({"preset": FINE, "walls": 4}))
        with zipfile.ZipFile(path) as z:
            settings = json.loads(z.read("Metadata/project_settings.config"))
        self.assertEqual((settings["print_settings_id"], settings["wall_loops"]), (FINE, "4"))
        self.assertEqual(settings["different_settings_to_system"][0], "wall_loops")

    def test_an_export_carries_the_profile_s_settings(self):
        """From the profile a build is sent, through to the file: nothing on the way may drop a setting."""
        code = "from build123d import *\nimport infill\ndef model():\n    return infill.Part('Block', Box(10, 10, 5))\n"
        profile = {
            "printer": {"id": "bambu-a1", "name": "A1", "buildVolume": [256, 256, 256]},
            "material": {"name": "PLA"},
            "nozzle": 0.4,
            "process": {"preset": FINE, "walls": 3, "wallType": "arachne", "infill": 40, "infillPattern": "honeycomb", "brim": False},
        }
        with mock.patch.dict("os.environ", {"INFILL_BAMBU_PROFILES": str(self.root)}):
            out = export({"model.py": code}, {}, profile, "3mf")
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(out["data"]))) as z:
            settings = json.loads(z.read("Metadata/project_settings.config"))
        expected = {
            "wall_loops": "3",
            "wall_generator": "arachne",
            "sparse_infill_density": "40%",
            "sparse_infill_pattern": "honeycomb",
            "brim_type": "no_brim",
            "print_settings_id": FINE,
        }
        self.assertEqual({k: settings[k] for k in expected}, expected)
        self.assertEqual(set(settings["different_settings_to_system"][0].split(";")), set(out["slicer_presets"]["changed"]))


if __name__ == "__main__":
    unittest.main()
