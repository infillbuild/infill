"""Run with PYTHONPATH=src uv run --frozen python -m unittest discover -s tests in worker/."""
import base64
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from build123d import import_step
from infill_worker import assembly, build
from infill_worker.export import export


def model(body):
    code = "from build123d import *\nimport infill\ndef model():\n" + body
    return ({"model.py": code}, {}, None)


class Versions(unittest.TestCase):
    def test_query_cannot_change_export(self):
        args = model('    return infill.Part("X", Box(10,10,10))')
        first = build.run_build(*args)
        cached = build.cached_or_build(*args)
        for failure in (False, True):
            move = 'parts["X"].move(Pos(30,0,0))'
            if failure:
                with self.assertRaises(build.QueryError):
                    build.run_query(*args, move + "\nraise ValueError()")
            else:
                build.run_query(*args, move)
            self.assertIs(build.cached_or_build(*args), cached)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "cube.step"
                path.write_bytes(base64.b64decode(export(*args, "step")["data"]))
                box = import_step(str(path)).bounding_box()
                self.assertAlmostEqual(box.min.X, -5)
                self.assertAlmostEqual(box.max.X, 5)
            self.assertEqual(build.cached_or_build(*args).digest, first["geometryDigest"])

    def test_helper_alias_does_not_mutate_the_next_query(self):
        args = ({"model.py": """from build123d import *
import infill
box = Box(10,10,10)
def move():
    box.move(Pos(30,0,0))
def model():
    return infill.Part("X", box)
"""}, {}, None)
        build.run_query(*args, "move()")
        self.assertAlmostEqual(float(build.run_query(*args, 'parts["X"].center().X')["result"]), 0.0)

    def test_export_keeps_saved_plate_order(self):
        args = model('''    a = infill.Part("A", Box(160,160,5))
    b = infill.Part("B", Box(160,160,8))
    return infill.Assembly("Two", [a.at(Pos(0,0,0)), b.at(Pos(200,0,0))])''')
        saved = build.run_build(*args)["mesh"]["plates"]
        self.assertEqual(len(saved), 2)
        with patch("infill_worker.export.layout", return_value=saved[::-1]):
            result = export(*args, "stl", plate=2, saved_plates=saved)
        self.assertEqual(result["parts"], [saved[1]["items"][0]["name"]])

    def test_digest_compatibility(self):
        digest = "v2:ocp:build123d:solid:packing"
        self.assertTrue(build.needs_mesh_check("a" * 64, digest))
        self.assertTrue(build.needs_mesh_check("v2:older:build123d:other:packing", digest))
        self.assertTrue(build.needs_mesh_check("v2:ocp:build123d:solid:old", digest))
        self.assertFalse(build.needs_mesh_check("v2:ocp:build123d:other:packing", digest))

    def test_joint_verdicts(self):
        def gap(mm):
            return model(f'''    a = infill.Part("A", Box(10,10,10))
    b = infill.Part("B", Pos({10+mm},0,0)*Box(10,10,10))
    return infill.Assembly("AB",[a,b],joints=[infill.Joint(a,b,"sliding")])''')

        for distance, expected in [(0.2, "pass"), (0.4, "fail"), (1.5, "inconclusive")]:
            result = build.run_build(*gap(distance))
            self.assertEqual(result["joints"][0]["verdict"], expected)
            self.assertEqual(result["joints"][0]["ok"], expected == "pass")
            self.assertEqual(bool(result["warnings"]), expected != "pass")
        self.assertEqual(build.run_build(*gap(0.2), preview=True)["joints"][0]["verdict"], "skipped")
        with patch.object(assembly, "_common", side_effect=RuntimeError("kernel error")):
            result = build.run_build(*gap(0))
            self.assertEqual(result["joints"][0]["verdict"], "inconclusive")
            self.assertIn("overlap check inconclusive", result["warnings"][0])

    def test_link_tracks_named_copy(self):
        def legs(names):
            items = ",".join(f'p.at(Pos({i*20},0,0), name="{n}")' for i, n in enumerate(names))
            return model(f'''    p = infill.Part("Leg", Box(10,10,10))
    return infill.Assembly("Legs", [{items}])''')

        ref = [{"part": "Leg", "instance": "right", "kind": "face", "id": 0}]
        entities = build.run_describe(*legs(["left", "right"]), ref)["entities"]
        reordered = build.run_match(*legs(["right", "left"]), entities)["matches"][0]
        self.assertEqual(reordered["current"]["instance"], "right")
        missing = build.run_match(*legs(["left"]), entities)["matches"][0]
        self.assertEqual(missing["status"], "missing")
        with self.assertRaises(ValueError):
            build.run_describe(*legs(["left"]), ref)
