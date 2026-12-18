"""Reference parts: in the assembly and its checks, never printed."""
import unittest

from infill_worker import build
from infill_worker.export import export


def model(body):
    code = "from build123d import *\nimport infill\non_plate = (Align.CENTER, Align.CENTER, Align.MIN)\ndef model():\n" + body
    return ({"model.py": code}, {}, None)


# A ball over a ring: as a printed part the ball would need supports. The two don't touch.
BALL_IN_RING = '''    ball = infill.ReferencePart("Ball", Pos(0,0,20) * Sphere(20))
    ring = infill.Part("Ring", Cylinder(30, 6, align=on_plate) - Cylinder(22, 6, align=on_plate), spares=1)
    return infill.Assembly("Holder", [ring, ball])'''


class ReferenceParts(unittest.TestCase):
    def test_reference_is_shown_but_not_printed(self):
        args = model(BALL_IN_RING)
        result = build.run_build(*args)
        self.assertEqual([(p["name"], p["kind"], p["count"]) for p in result["parts"]], [("Ring", "printed", 1), ("Ball", "reference", 1)])
        ring, ball = result["parts"]
        # Print facts are for printed parts.
        self.assertEqual((ring["printDown"], ring["spares"], ring["supports"]), ("-Z", 1, "none"))
        self.assertFalse({"printDown", "spares", "material", "printSize", "fitsBuildVolume", "supports", "thinnestWall"} & set(ball))
        # No print checks on it: nothing about supports or walls, and no problem to solve.
        self.assertEqual(result["warnings"], [])
        self.assertEqual(result["problems"], [])
        # Not on a plate, spares or not.
        self.assertEqual(result["plates"], [{"index": 1, "material": "PLA", "items": [{"part": "Ring", "count": 2}]}])
        self.assertEqual({item["part"] for plate in result["mesh"]["plates"] for item in plate["items"]}, {"Ring"})
        # Still in the viewer and the assembly.
        self.assertEqual([(p["name"], p.get("kind")) for p in result["mesh"]["parts"]], [("Ring", None), ("Ball", "reference")])
        self.assertEqual([i["name"] for i in result["instances"]], ["Ring", "Ball"])
        self.assertEqual(result["mesh"]["bbox"]["max"][2], 40)

    def test_reference_takes_part_in_assembly_checks(self):
        overlapping = model('''    peg = infill.ReferencePart("Peg", Cylinder(5, 30, align=on_plate))
    plate = infill.Part("Plate", Box(40, 40, 4, align=on_plate) - Cylinder(4, 4, align=on_plate))
    return infill.Assembly("Plate on a peg", [plate, peg])''')
        problems = build.run_build(*overlapping)["problems"]
        self.assertEqual(len(problems), 1)
        self.assertIn("Peg is a reference part: Plate has to make room for it", problems[0])

        fitted = model('''    peg = infill.ReferencePart("Peg", Cylinder(5, 30, align=on_plate))
    plate = infill.Part("Plate", Box(40, 40, 4, align=on_plate) - Cylinder(5 + infill.clearance("sliding"), 4, align=on_plate))
    return infill.Assembly("Plate on a peg", [plate, peg], joints=[infill.Joint(plate, peg, "sliding")])''')
        result = build.run_build(*fitted)
        self.assertEqual(result["problems"], [])
        self.assertEqual(result["joints"][0]["verdict"], "pass")

        touching = model('''    shelf = infill.ReferencePart("Shelf", Pos(0,0,-18) * Box(300, 200, 18, align=on_plate))
    wall = infill.ReferencePart("Wall", Pos(0,105,-18) * Box(300, 10, 200, align=on_plate))
    tray = infill.Part("Tray", Box(60, 40, 3, align=on_plate))
    return infill.Assembly("Tray on a shelf", [tray, shelf, wall])''')
        warnings = build.run_build(*touching)["warnings"]
        # The tray resting on the shelf wants a joint; the shelf against the wall is none of the print's business.
        self.assertEqual(len(warnings), 1)
        self.assertIn("Tray and Shelf touch", warnings[0])

    def test_hinge_sweep_collides_with_a_reference(self):
        args = model('''    base = infill.Part("Base", Box(40, 40, 4, align=on_plate))
    lid = infill.Part("Lid", Pos(0, 0, 4) * Box(40, 40, 4, align=on_plate))
    stop = infill.ReferencePart("Shelf above", Pos(0, 0, 30) * Box(200, 200, 10, align=on_plate))
    return infill.Assembly("Box under a shelf", [base, lid, stop], joints=[
        infill.Joint(lid, base, "rest"),
        infill.Joint(lid, base, "hinge", axis=Axis((0, 20, 4), (-1, 0, 0)), range=(0, 90)),
    ])''')
        result = build.run_build(*args)
        hinge = next(j for j in result["joints"] if j["kind"] == "hinge")
        self.assertFalse(hinge["ok"])
        self.assertIn("Lid collides with Shelf above", hinge["state"])

    def test_hinge_sweep_leaves_reference_parts_as_modeled(self):
        def dock(more, items):
            return model(f'''    base = infill.Part("Base", Box(60, 60, 4, align=on_plate))
    dock = infill.Part("Dock", Pos(0, 0, 4) * Box(60, 60, 4, align=on_plate))
    phone = infill.ReferencePart("Phone", Pos(0, 0, 8) * Box(40, 40, 10, align=on_plate))
    plug = infill.ReferencePart("Plug", Pos(0, -15, 17) * Box(10, 10, 5, align=on_plate))
{more}    return infill.Assembly("Dock", [base, dock, phone, plug{items}], joints=[
        infill.Joint(dock, base, "rest"),
        infill.Joint(phone, dock, "glue"),
        infill.Joint(dock, base, "hinge", axis=Axis((0, 30, 4), (-1, 0, 0)), range=(0, 10)),
    ])''')

        def hinge(args):
            result = build.run_build(*args)
            return result, next(j for j in result["joints"] if j["kind"] == "hinge")

        # The plug reaches into the phone as modeled and no joint says how: not a problem as placed, nor for the hinge
        # that swings the phone away from it. (The dock itself stays below the plug.)
        result, swing = hinge(dock("", ""))
        self.assertEqual(result["problems"], [])
        self.assertTrue(swing["ok"], swing["state"])
        # The phone the dock carries does swing into the shelf above, and the verdict names the phone.
        shelf = '    shelf = infill.ReferencePart("Shelf", Pos(0, 0, 26) * Box(200, 200, 10, align=on_plate))\n'
        result, swing = hinge(dock(shelf, ", shelf"))
        self.assertFalse(swing["ok"])
        self.assertIn("Phone (moving with Dock) collides with Shelf at 10°", swing["state"])
        self.assertEqual(swing["freeTo"], 5)

    def test_exports_and_query(self):
        args = model(BALL_IN_RING)
        self.assertEqual(export(*args, "step")["parts"], ["Ring"])
        self.assertEqual(export(*args, "3mf")["parts"], ["Ring", "Ring (spare)"])
        with self.assertRaisesRegex(ValueError, "reference parts aren't printed"):
            export(*args, "stl", part_names=["Ball"])
        names = build.run_query(*args, "sorted(parts), sorted(instances), sorted(printed)")["result"]
        self.assertEqual(names, "(['Ball', 'Ring'], ['Ball', 'Ring'], ['Ring'])")
        self.assertEqual(build.run_query(*args, 'distance(instances["Ball"], instances["Ring"])')["result"], "6.0768")

    def test_only_a_reference_builds_with_nothing_to_print(self):
        args = model('    return infill.ReferencePart("Ball", Sphere(20))')
        result = build.run_build(*args)
        self.assertTrue(result["ok"])
        self.assertEqual(([p["kind"] for p in result["parts"]], result["plates"]), (["reference"], []))
        with self.assertRaisesRegex(ValueError, "only reference parts"):
            export(*args, "step")

    def test_api_misuse_is_explained(self):
        printed = build.run_build(*model('    return infill.ReferencePart("Ball", Sphere(20), print_down="+Z", spares=1)'))
        self.assertFalse(printed["ok"])
        self.assertIn("isn't printed, so it takes no print_down, spares", printed["error"]["message"])
        typo = build.run_build(*model('    return infill.ReferencePart("Ball", Sphere(20), colour="#333333")'))
        self.assertIn("unexpected option 'colour'; it takes name, shape and color", typo["error"]["message"])
        same_name = build.run_build(*model('''    a = infill.Part("Body", Box(10, 10, 10))
    b = infill.ReferencePart("Body", Pos(30, 0, 0) * Box(10, 10, 10))
    return infill.Assembly("Twins", [a, b])'''))
        self.assertIn("Names must be unique across parts and reference parts", same_name["error"]["message"])
        stray = build.run_build(*model('''    infill.ReferencePart("Ball", Sphere(20))
    return infill.Part("Body", Box(10, 10, 10))'''))
        self.assertIn("so nothing is checked against it", stray["warnings"][0])

    def test_digest_tells_a_reference_from_a_part(self):
        as_part = build.execute(*model('    return infill.Assembly("A", [infill.Part("Big", Box(400, 400, 400))])')).digest
        as_reference = build.execute(*model('    return infill.Assembly("A", [infill.ReferencePart("Big", Box(400, 400, 400))])')).digest
        self.assertNotEqual(as_part, as_reference)
