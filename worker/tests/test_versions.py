"""Run with PYTHONPATH=src uv run --frozen python -m unittest discover -s tests in worker/."""
import base64
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from build123d import Box, Cylinder, Pos, import_step
from build123d.topology import three_d
from infill_worker import assembly, build, ordered
from infill_worker.export import export


def model(body):
    code = "from build123d import *\nimport infill\ndef model():\n" + body
    return ({"model.py": code}, {}, None)


def part(shape):
    return build.execute(*model(f'    return infill.Part("X", {shape})'))


L = "(Box(40, 30, 20) - Pos(10, 10, 5) * Box(30, 30, 20))"
CROSS = "(Cylinder(4, 30) + Rot(90, 0, 0) * Cylinder(4, 30))"


class Versions(unittest.TestCase):
    def tearDown(self):
        build.number_as(None)

    def assertSame(self, builds):
        for b in builds[1:]:
            self.assertTrue(build.same_geometry(builds[0].digest, b.digest))
            self.assertEqual(len(builds[0].parts[0].shape.edges()), len(b.parts[0].shape.edges()))
        self.assertTrue(all(b.parts[0].shape.is_valid for b in builds))

    def test_same_geometry_has_the_same_digest(self):
        # Each lists its curves in another order from run to run, though the geometry is the same.
        for shape in (
            "extrude(Rectangle(9, 6), amount=5, taper=10)",
            "extrude(RectangleRounded(20, 12, 3), amount=5, taper=8)",
            "Box(30, 30, 5) - extrude(Circle(6), amount=5, taper=10)",
        ):
            with self.subTest(shape):
                self.assertEqual(len({part(shape).digest for _ in range(12)}), 1)

    def test_offsets_are_the_same_every_time(self):
        tray = "offset(b := {}, amount=-2, openings=b.faces().sort_by()[-1]{})"
        for shape in (
            "Box(60, 50, 30) - offset(Box(40, 30, 20), amount=0.3)",
            "Box(40, 30, 20) - offset(Box(40, 30, 20), amount=-2)",
            "offset(Cylinder(5, 9), amount=0.3)",
            "offset(b := Box(40, 30, 20), amount=2, openings=b.faces().sort_by()[-1])",
            tray.format(L, ""),
            tray.format("Box(40, 30, 20)", ", kind=Kind.INTERSECTION"),
            tray.format("fillet(Box(40, 30, 20).faces().sort_by()[0].edges(), 3)", ""),
            tray.format("fillet(Box(40, 30, 20).edges(), 5)", ""),
            f"Box(90, 80, 15) - offset({L}, amount=0.3)",
            "offset(extrude(RegularPolygon(6, 6), 10), amount=-1)",
            "(b := Box(40, 30, 20)).solids()[0].hollow([b.faces().sort_by()[-1]], 2)",
            "Box(40, 30, 20).offset_3d([], 2)",
            f"offset({CROSS}, amount=0.5)",
            "offset(Cylinder(5, 40) + Rot(0, 90, 0) * Cylinder(4, 40), amount=0.3)",
        ):
            with self.subTest(shape):
                self.assertSame([part(shape) for _ in range(6)])

    def test_selections_keep_their_order(self):
        # They went through a Python set, so a fillet got its edges in another order from run to run.
        sides = "b.edges() - b.faces().sort_by()[-1].edges()"
        for body in (
            f"    b = Box(40, 30, 20)\n    s = fillet({sides}, 4)",
            f"    b = Box(40, 30, 20)\n    b = fillet({sides}, 4)\n    s = offset(b, amount=-2, openings=b.faces().sort_by()[-1])",
            f"    b = Box(40, 30, 20)\n    b = chamfer({sides}, 2)\n    s = offset(b, amount=-1.5, openings=b.faces().sort_by()[-1])",
            "    b = Box(40, 30, 20)\n    s = fillet(b.edges() & (b.faces().sort_by()[-1].edges() + b.faces().sort_by()[0].edges()), 4)",
            "    with BuildPart() as p:\n        with BuildSketch():\n            Rectangle(40, 30)\n            fillet(vertices(), 5)\n        extrude(amount=5)\n    s = p.part",
            "    s = (Pos(0, 0, 0) * Box(60, 5, 5)) & (Pos(-20, 0, 0) * Sphere(6) + Pos(0, 0, 0) * Sphere(6) + Pos(20, 0, 0) * Sphere(6))",
        ):
            with self.subTest(body):
                self.assertSame([build.execute(*model(body + '\n    return infill.Part("X", s)')) for _ in range(6)])

    def test_ordering_keeps_the_solid(self):
        raw_offset = three_d.Mixin3D.offset_3d.__wrapped__
        for shape in (Box(40, 30, 20), Cylinder(5, 9), Box(40, 30, 20) - Pos(10, 10, 5) * Box(30, 30, 20)):
            for amount in (2, -2):
                solid = shape.solids()[0]
                raw, new = raw_offset(solid, [], amount), solid.offset_3d([], amount)
                self.assertAlmostEqual(raw.volume, new.volume, 9)
                self.assertAlmostEqual(raw.area, new.area, 9)
                self.assertEqual(len(raw.edges()), len(new.edges()))
                self.assertEqual(len(raw.vertices()), len(new.vertices()))

    def test_an_ordered_solid_can_be_worked_on(self):
        # Turning a circle used to break the chamfer, and an arc that didn't start in the first round the cut.
        chamfered = part("chamfer(offset(Cone(8, 14, 20), amount=-0.3).edges().filter_by(GeomType.CIRCLE), 0.5)")
        self.assertTrue(chamfered.parts[0].shape.is_valid)
        cut = """Box(70, 70, 20.9) - offset(b := Pos(1.33, -4.38, -0.96) * Rot(0, 0, 42.4) * Cylinder(4.07, 36.71)
            + Pos(-4.39, 0.38, 0.17) * Rot(21.34, 22.65, 0) * Cylinder(4, 21.27) + Pos(4.68, 5.21, -3.95) * Cylinder(5.05, 19.27),
            amount=-0.55, openings=b.faces().sort_by()[-1])"""
        new = part(cut).parts[0].shape
        build.number_as("v3:")
        self.assertAlmostEqual(new.volume, part(cut).parts[0].shape.volume, 1)

    def test_versions_from_before_keep_their_face_numbers(self):
        # Their links and highlights go by them.
        shape = "offset(b := Box(40, 30, 20), amount=-2, openings=b.faces().sort_by()[-1])"
        solid = Box(40, 30, 20).solids()[0]
        raw = three_d.Mixin3D.offset_3d.__wrapped__(solid, [solid.faces().sort_by()[-1]], -2)
        places = [tuple(f.center()) for f in raw.faces()]
        for saved in ("", "a" * 64, "v2:ocp:build123d:solid:packing", "v3:ocp:build123d:solid:packing"):
            build.number_as(saved)
            old = part(shape)
            self.assertTrue(old.digest.startswith("v3:"))
            self.assertEqual([tuple(f.center()) for f in old.parts[0].shape.faces()], places)
        for saved in (None, "v4:ocp:build123d:solid:packing"):
            build.number_as(saved)
            new = part(shape)
            self.assertTrue(new.digest.startswith("v4:"))
            self.assertNotEqual([tuple(f.center()) for f in new.parts[0].shape.faces()], places)
            self.assertTrue(ordered.used)

    def test_the_cache_keeps_both_ways_of_numbering_apart(self):
        args = model(f'    return infill.Part("X", offset({L}, amount=2))')
        digests = []
        for saved in (None, "v3:", None):
            build.number_as(saved)
            digests.append(build.cached_or_build(*args).digest[:3])
        self.assertEqual(digests, ["v4:", "v3:", "v4:"])

    def test_changed_geometry_has_another_digest(self):
        exact = [
            "extrude(Rectangle(9, 6), amount=5, taper=10)",
            "extrude(Rectangle(9, 6), amount=5, taper=10.000001)",
            "extrude(Rectangle(9, 6), amount=5.000001, taper=10)",
            "extrude(Rectangle(6, 9), amount=5, taper=10)",
            "Pos(0.000001, 0, 0) * extrude(Rectangle(9, 6), amount=5, taper=10)",
        ]
        offsets = [
            "offset(Box(9, 6, 4), amount=1)",
            "offset(Box(9, 6, 4), amount=1.003)",
            "offset(Box(9, 6, 4.003), amount=1)",
            "offset(Box(6, 9, 4), amount=1)",
            "Pos(0.003, 0, 0) * offset(Box(9, 6, 4), amount=1)",
            "Box(11, 8, 6)",
        ]
        turns = [
            f"offset(Box(9, 6, 4), amount=1) + sweep(Pos(20, 0, 0) * Rot(90, 0, 0) * Circle(1), path=Pos(10, 0, 0) * Helix(4, 20, 10{hand}), is_frenet=True)"
            for hand in ("", ", lefthand=True")
        ]
        for group in (exact, offsets, turns):
            digests = [part(s).digest for s in group]
            for i, a in enumerate(digests):
                for b in digests[i + 1 :]:
                    self.assertFalse(build.same_geometry(a, b))
                    self.assertFalse(build.needs_mesh_check(a, b))

    def test_parts_with_offsets_keep_their_own_results(self):
        args = model("""    a = infill.Part("A", offset(Box(40, 30, 20), amount=2))
    b = infill.Part("B", offset(Box(30, 20, 10), amount=2))
    return infill.Assembly("Two", [a.at(Pos(0, 0, 0)), b.at(Pos(100, 0, 0))])""")
        result = build.run_build(*args)
        self.assertEqual([[round(v) for v in p["size"]] for p in result["parts"]], [[44, 34, 24], [34, 24, 14]])

    def test_an_unchanged_build_gives_back_the_last_digest(self):
        args = model('    return infill.Part("X", offset(Cylinder(5, 40) + Rot(0, 90, 0) * Cylinder(4, 40), amount=0.3))')
        last = build.run_build(*args)["geometryDigest"]
        build._last = None
        self.assertEqual(build.run_build(*args, last=last)["geometryDigest"], last)
        other = model('    return infill.Part("X", offset(Cylinder(5, 40) + Rot(0, 90, 0) * Cylinder(4, 40), amount=0.4))')
        self.assertNotEqual(build.run_build(*other, last=last)["geometryDigest"], last)

    def test_digests_from_before_get_a_mesh_check(self):
        digest = part("Box(1, 1, 1)").digest
        self.assertTrue(build.needs_mesh_check("v2" + digest[2:], digest))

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
        digest = "v4:ocp:build123d:solid:packing"
        self.assertTrue(build.needs_mesh_check("a" * 64, digest))
        self.assertTrue(build.needs_mesh_check("v4:older:build123d:other:packing", digest))
        self.assertTrue(build.needs_mesh_check("v4:ocp:build123d:solid:old", digest))
        self.assertFalse(build.needs_mesh_check("v4:ocp:build123d:other:packing", digest))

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
