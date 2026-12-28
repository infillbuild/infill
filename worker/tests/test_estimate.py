"""Print estimates: how the slicer is called, and what comes back when it can't say. With a stand-in for the slicer; the
real one runs in the worker images (npm run isolation)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from infill_worker import slicer
from infill_worker.export import estimate

A1 = {
    "printer": {"id": "bambu-a1", "name": "A1", "buildVolume": [256, 256, 256], "movingBed": True},
    "material": {"id": "pla", "name": "PLA"},
    "nozzle": 0.4,
    "process": {"preset": "0.20mm Standard @BBL A1"},
}
BOX = {"model.py": "from build123d import *\nimport infill\ndef model():\n    return infill.Part('Box', Box(20, 20, 20), spares=1)\n"}
REPORT = "import json, sys\na = sys.argv[1:]\nopen(a[a.index('--json') + 1], 'w').write(json.dumps({'totals': {'estimated_time_s': 1234.4}, 'statistics': {'total_weight_g': 5.67}}))\n"


class Estimate(unittest.TestCase):
    def slicer(self, body: str) -> Path:
        """A slicer that notes how it was called and then runs body."""
        root = Path(tempfile.mkdtemp())
        program = root / "nonplanar_slice_tool"
        note = f"import json, os, sys\nopen({str(root / 'called.json')!r}, 'w').write(json.dumps([sys.argv[1:], os.path.getsize(sys.argv[-1])]))\n"
        program.write_text(f"#!{sys.executable}\n{note}{body}")
        program.chmod(0o755)
        self.enterContext(mock.patch.dict(os.environ, {"INFILL_SLICER": str(root)}))
        return root

    def test_no_slicer(self):
        with mock.patch.dict(os.environ, {"INFILL_SLICER": "/nowhere"}):
            self.assertEqual(estimate(BOX, {}, A1, 1), {"none": "unavailable"})

    def test_slices_the_plate_with_the_settings(self):
        root = self.slicer(REPORT)
        other = {**A1, "process": {"preset": "0.20mm Strength @BBL A1", "walls": 4, "infill": 100, "brim": True}}
        self.assertEqual(estimate(BOX, {}, A1, 1, print_profile=other), {"seconds": 1234, "grams": 5.7})
        args, size = json.loads((root / "called.json").read_text())
        pairs = list(zip(args, args[1:]))
        for pair in (("--printer", "Bambu Lab A1 0.4 nozzle"), ("--process", "0.20mm Strength"), ("--filament", "Bambu PLA Basic"), ("--center", "128,128")):
            self.assertIn(pair, pairs)
        settings = {b for a, b in pairs if a == "--set"}
        self.assertEqual(settings, {"wall_loops=4", "sparse_infill_density=100%", "sparse_infill_pattern=zig-zag", "brim_type=outer_only"})
        self.assertEqual(size, 84 + 24 * 50)  # both copies: 12 triangles each

    def test_materials(self):
        for name, filament in (("PLA", "Bambu PLA Basic"), ("ABS / ASA", "Generic ABS"), ("PETG", "Generic PETG"), ("TPU", "Generic TPU")):
            self.assertEqual(slicer.presets(A1, name)["filament"], filament)
        self.assertIsNone(slicer.presets(A1, "Nylon"))

    def test_says_why_the_slicer_refused(self):
        self.slicer("print('noise')\nprint(json.dumps({'error': {'detail': 'plate.stl is too close to the edge.\\nMore.'}}), file=sys.stderr)\nsys.exit(1)\n")
        self.assertEqual(estimate(BOX, {}, A1, 1), {"none": "failed", "message": "The plate is too close to the edge."})

    def test_limits(self):
        self.slicer("import time\ntime.sleep(60)\n")
        with mock.patch.object(slicer, "TIME_LIMIT_S", 0.5):
            self.assertEqual(estimate(BOX, {}, A1, 1), {"none": "complex"})
        with mock.patch.object(slicer, "_memory_mb", lambda pid: 1e6):
            self.assertEqual(estimate(BOX, {}, A1, 1), {"none": "complex"})
        self.assertEqual(estimate(BOX, {}, A1, 1, cancelled=lambda: True), {"none": "interrupted"})

    def test_killed_for_memory(self):
        self.slicer("os.kill(os.getpid(), 9)\n")
        self.assertEqual(estimate(BOX, {}, A1, 1), {"none": "complex"})

    def test_the_worker_gives_way_and_goes_on(self):
        self.slicer("import time\ntime.sleep(60)\n")
        env = {**os.environ, "PYTHONPATH": str(Path(__file__).parents[1] / "src")}
        with subprocess.Popen([sys.executable, "-m", "infill_worker"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, text=True) as proc:
            say = lambda message: (proc.stdin.write(json.dumps(message) + "\n"), proc.stdin.flush())
            hear = lambda: json.loads(proc.stdout.readline())
            self.assertEqual(hear()["event"], "ready")
            say({"cancel": 6})  # for one that was over by then
            say({"id": 7, "method": "estimate", "params": {"files": BOX, "overrides": {}, "profile": A1, "plate": 1}})
            say({"cancel": 7})
            answer = hear()
            self.assertEqual((answer["id"], answer["result"]), (7, {"none": "interrupted"}))
            say({"id": 8, "method": "ping"})
            self.assertEqual(hear()["result"], {"pong": True})
            proc.stdin.close()


if __name__ == "__main__":
    unittest.main()
