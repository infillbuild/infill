"""A build that reuses the last one's results has to say what a build from scratch says, and check what changed."""
import json
import re
import unittest
from unittest.mock import patch

from infill_worker import assembly, build

# Copies in mirrored places, curved faces, joints of several kinds, an overlap, a contact without a joint, a reference part.
MODEL = """from build123d import *
import infill

GAP = infill.param("gap", infill.clearance("snug"), min=0.05, max=1)
PIN = {pin}
def model():
    base = infill.Part("Base", Box(80, 40, 6) - [Pos(x, 0, 0) * Cylinder(4 + GAP, 6) for x in (-25, 25)], color="{color}")
    pin = infill.Part("{pin_name}", Pos(0, 0, 4) * Cylinder(4, PIN){pin_options})
    knob = infill.Part("{knob}", Pos(0, 0, 5.5 + {lift}) * Cone(6, 5, 5))
    phone = infill.ReferencePart("Phone", Pos(0, 15, 8) * Box(10, 4, 10))
    at = {place}
    b, items, joints = base.at(at, name="Base"), [], []
    for x, turn in ((-25, 0), (25, 180)):
        p = pin.at(at * Pos(x, 0, 0) * Rot(0, 0, turn), name=f"Pin {{x}}")
        items.append(p)
        joints.append(infill.Joint(p, b, "snug"))
    items += [knob.at(at * Pos({knob_x}, 12, 0), name="{first}"), knob.at(at * Pos({knob_x}, -12, 0), name="K2"), phone.at(at, name="P")]
    joints.append(infill.Joint(items[2], b, "{joint}"))
    items += [pin.at(at * Pos(0, 60 + 20 * i, 0), name=f"Spare {{i}}") for i in range({loose_pins})]
    return infill.Assembly("Test", [b, *items], joints=joints)
"""
DEFAULTS = {"pin": 10, "pin_options": "", "color": "#112233", "knob": "Knob", "lift": 0, "knob_x": 0, "joint": "rest", "place": "Pos(0, 0, 0)",
            "pin_name": "Pin", "first": "K1", "loose_pins": 0}


def files(**changes):
    return {"model.py": MODEL.format(**{**DEFAULTS, **changes})}


def result(source, overrides=None, profile=None, preview=False):
    out = build.run_build(source, overrides or {}, profile, preview)
    assert out["ok"], out["error"]
    del out["durationMs"]
    return json.loads(json.dumps(out))


class ReuseResults(unittest.TestCase):
    def setUp(self):
        build._results = {}

    def scratch(self, *args, **kwargs):
        kept, build._results = build._results, {}
        try:
            return result(*args, **kwargs)
        finally:
            build._results = kept

    def test_same_as_from_scratch_after_each_edit(self):
        profile = {"minWall": 3.0, "material": {"name": "PETG", "clearances": {"snug": 0.4}}}
        lying = ', print_down="+Y"'
        moved = "Pos(3, 4, 5)"
        # What changed, the build before it if that isn't the default one, and the build.
        edits = [
            ("nothing", None, (files(),)),
            ("one part", None, (files(pin=11),)),
            ("a color", None, (files(color="#445566"),)),
            ("a part's name", None, (files(knob="Button"),)),
            ("the name of a part with a warning", (files(pin_options=lying),), (files(pin_options=lying, pin_name="Rod"),)),
            ("the name of an instance", None, (files(first="Left"),)),
            ("a place that still touches", None, (files(knob_x=8),)),
            ("an overlap", None, (files(lift=-1),)),
            ("one overlapping part moved", (files(lift=-1),), (files(lift=-1, knob_x=8),)),
            ("the overlap moved", (files(lift=-1),), (files(lift=-1, place=moved),)),
            ("everything moved", None, (files(place=moved),)),
            ("a gap under a rest joint", None, (files(lift=0.5),)),
            ("another kind of joint", None, (files(joint="glue"),)),
            ("a part upside down", None, (files(pin_options=', print_down="+Z"'),)),
            ("a part of another material", None, (files(pin_options=', material="TPU"'),)),
            ("spares", None, (files(pin_options=", spares=2"),)),
            ("one more of a part", None, (files(loose_pins=1),)),
            ("a param", None, (files(), {"gap": 0.5})),
            ("the printer", None, (files(), None, profile)),
            ("back", (files(), None, profile), (files(),)),
        ]
        for name, before, args in edits:
            with self.subTest(name):
                result(*(before or (files(),)))
                self.assertEqual(result(*args), self.scratch(*args))

    def test_a_fit_gets_one_verdict_wherever_it_is(self):
        # Right at the tolerance, the last digits of the gap used to decide, and those depend on the place.
        def verdicts(gap, kind):
            out = []
            for at in ("Pos(0, 0, 0)", "Pos(50.3, 35.21, 3) * Rot(0, 0, 17)", "Pos(12.7, 8.89, 3) * Rot(0, 0, 33)", "Pos(80.1, 56.07, 3) * Rot(0, 0, 45)"):
                source = {"model.py": f"""from build123d import *
import infill
def model():
    a, b = infill.Part("A", Box(10, 10, 10)), infill.Part("B", Box(10, 10, 10))
    x, y = a.at({at}), b.at({at} * Pos(10 + {gap}, 0, 0))
    return infill.Assembly("Fit", [x, y], joints=[infill.Joint(x, y, "{kind}")])
"""}
                kept, alone = result(source), self.scratch(source)
                self.assertEqual(kept, alone)
                # A failed fit names its direction in the assembly, which is the one thing that differs.
                out.append((alone["joints"][0]["verdict"], re.sub(r" along .*?, but", ", but", alone["joints"][0]["state"])))
            return set(out)

        for gap, kind, verdict in (
            (0.17, "sliding", "pass"),
            (0.23, "sliding", "pass"),
            (0.33, "loose", "pass"),
            (0.1699, "sliding", "fail"),
            (0.2301, "sliding", "fail"),
            (0.125, "sliding", "fail"),
        ):
            with self.subTest(gap):
                self.assertEqual([v for v, _ in verdicts(gap, kind)], [verdict])

    def test_a_fit_is_judged_by_the_clearance_of_now(self):
        source = {"model.py": """from build123d import *
import infill
def model():
    a, b = infill.Part("A", Box(10, 10, 10)).at(), infill.Part("B", Box(10, 10, 10)).at(Pos(10.2, 0, 0))
    return infill.Assembly("Fit", [a, b], joints=[infill.Joint(a, b, "sliding")])
"""}
        for clearance, verdict in ((0.2, "pass"), (0.4, "fail"), (0.2, "pass")):
            out = result(source, profile={"material": {"name": "PETG", "clearances": {"sliding": clearance}}})
            self.assertEqual(out["joints"][0]["verdict"], verdict)

    def test_a_hinge_is_swept_again(self):
        # It swings past every other part, not only the one it's joined to.
        def hinge(wall_x):
            return {"model.py": f"""from build123d import *
import infill
def model():
    base = infill.Part("Base", Box(20, 20, 4)).at(Pos(0, 0, -2))
    flap = infill.Part("Flap", Box(20, 10, 2)).at(Pos(0, 5, 2))
    wall = infill.Part("Wall", Box(20, 2, 30)).at(Pos({wall_x}, -4, 17))
    return infill.Assembly("Lid", [base, flap, wall], joints=[infill.Joint(flap, base, "hinge", axis=Axis((0, 0, 1), (1, 0, 0)), range=(0, 110))])
"""}

        verdicts = []
        for x in (100, 0, 100):
            kept = result(hinge(x))
            self.assertEqual(kept, self.scratch(hinge(x)))
            verdicts.append(kept["joints"][0]["ok"])
        self.assertEqual(verdicts, [True, False, True])

    def test_the_same_solid_in_another_class_is_measured_again(self):
        source = 'from build123d import *\nimport infill\ndef model():\n    return infill.Part("X", {}(Box(3, 3, 3).solids()[0].wrapped))\n'
        for kind in ("Solid", "Compound"):
            files = {"model.py": source.format(kind)}
            self.assertEqual(result(files), self.scratch(files))

    def test_a_part_without_a_digest_is_an_error(self):
        # Under one key, all parts would get the results of the first.
        def forgotten(design, profile):
            for part in design.parts:
                part.digest = None
            return "v"

        with patch.object(build, "geometry_digest", forgotten), self.assertRaises(RuntimeError):
            build.run_build(files(), {}, None)

    def test_only_what_changed_is_checked(self):
        result(files())
        with (
            patch.object(build, "tessellate_part", wraps=build.tessellate_part) as mesh,
            patch.object(build, "check_printing", wraps=build.check_printing) as printing,
            patch.object(assembly, "_joint", wraps=assembly._joint) as joint,
        ):
            result(files())
            self.assertEqual((mesh.call_count, printing.call_count, joint.call_count), (0, 0, 0))
            result(files(pin=11))
            self.assertEqual([c.args[0] for c in mesh.call_args_list], ["Pin"])
            self.assertEqual([c.args[0].name for c in printing.call_args_list], ["Pin"])
            self.assertTrue(joint.call_args_list)
            self.assertTrue(all(c.args[0].kind == "snug" for c in joint.call_args_list))

    def test_a_preview_leaves_the_results_of_the_last_build(self):
        result(files())
        kept = build._results
        preview = result(files(), {"gap": 0.5}, preview=True)
        self.assertIs(build._results, kept)
        self.assertEqual(preview, self.scratch(files(), {"gap": 0.5}, preview=True))
        self.assertEqual({j["verdict"] for j in preview["joints"]}, {"skipped"})

    def test_a_failed_build_leaves_them_too(self):
        result(files())
        kept = build._results
        self.assertFalse(build.run_build({"model.py": "def model(): return nope"}, {}, None)["ok"])
        self.assertIs(build._results, kept)

    def test_results_no_longer_needed_are_let_go(self):
        result(files())
        size = len(build._results)
        for pin in range(11, 16):
            result(files(pin=pin))
        self.assertEqual(len(build._results), size)


if __name__ == "__main__":
    unittest.main()
