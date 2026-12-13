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
        for failure in (False, True):
            move = 'parts["X"].move(Pos(30,0,0))'
            if failure:
                with self.assertRaises(build.QueryError):
                    build.run_query(*args, move + "\nraise ValueError()")
            else:
                build.run_query(*args, move)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "cube.step"
                path.write_bytes(base64.b64decode(export(*args, "step")["data"]))
                box = import_step(str(path)).bounding_box()
                self.assertAlmostEqual(box.min.X, -5)
                self.assertAlmostEqual(box.max.X, 5)
            self.assertEqual(build.cached_or_build(*args).digest, first["geometryDigest"])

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
