"""What the faster mesh and joint code has to keep: build123d's own results, and stages for a build that runs out of time."""
import unittest

from build123d import Box, Cylinder, Pos, Rot, mirror, Plane

from infill_worker import build
from infill_worker.assembly import _common_area, _facing_planes, _Surfaces
from infill_worker.tessellate import triangulate


class BuildSpeed(unittest.TestCase):
    def test_triangulate_matches_build123d(self):
        solid = Box(20, 10, 5) - Pos(4, 0, 0) * Cylinder(2, 10)
        for shape in (solid, Pos(3, 4, 5) * Rot(10, 20, 30) * solid, mirror(solid, about=Plane.YZ)):
            for part in (shape, *shape.faces()):
                vertices, triangles = triangulate(part, 0.01, 0.15)
                expected_vertices, expected_triangles = part.tessellate(0.01, 0.15)
                self.assertEqual([(v.X, v.Y, v.Z) for v in vertices], [(v.X, v.Y, v.Z) for v in expected_vertices])
                self.assertEqual(triangles, expected_triangles)

    def test_contact_area_leaves_out_holes(self):
        plate = Box(20, 20, 2) - Cylinder(3, 10)
        pairs = _facing_planes(_Surfaces(plate), _Surfaces(Pos(5, 0, 2) * Box(20, 20, 2)))
        self.assertEqual(len(pairs), 1)
        gap, area, _ = pairs[0]
        self.assertAlmostEqual(gap, 0)
        self.assertAlmostEqual(area, 15 * 20 - 3**2 * 3.14159265, places=3)

    def test_faces_that_only_share_an_edge_have_no_common_area(self):
        a, b = Box(10, 10, 2).faces().sort_by()[-1], (Pos(10, 0, 0) * Box(10, 10, 2)).faces().sort_by()[-1]
        self.assertAlmostEqual(_common_area(a, b), 0)

    def test_stages(self):
        ok, broken = [], []
        source = "from build123d import *\nimport infill\ndef model():\n    return infill.Part('X', Box(1,1,1){})\n"
        build.run_build({"model.py": source.format("")}, {}, None, stage=ok.append)
        build.run_build({"model.py": source.format(".nope")}, {}, None, stage=broken.append)
        self.assertEqual(ok, ["model", "parts", "assembly"])
        self.assertEqual(broken, ["model"])


if __name__ == "__main__":
    unittest.main()
