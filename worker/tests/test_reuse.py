"""A build that reuses the last one's results has to say what a build from scratch says, and check what changed."""
import json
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
    pin = infill.Part("Pin", Pos(0, 0, 4) * Cylinder(4, PIN))
    knob = infill.Part("{knob}", Pos(0, 0, 5.5 + {lift}) * Cone(6, 5, 5))
    phone = infill.ReferencePart("Phone", Pos(0, 15, 8) * Box(10, 4, 10))
    b, items, joints = base.at(name="Base"), [], []
    for x, turn in ((-25, 0), (25, 180)):
        p = pin.at(Pos(x, 0, 0) * Rot(0, 0, turn), name=f"Pin {{x}}")
        items.append(p)
        joints.append(infill.Joint(p, b, "snug"))
    items += [knob.at(Pos({knob_x}, 12, 0), name="K1"), knob.at(Pos({knob_x}, -12, 0), name="K2"), phone.at(name="P")]
    joints.append(infill.Joint(items[2], b, "rest"))
    return infill.Assembly("Test", [b, *items], joints=joints)
"""
DEFAULTS = {"pin": 10, "color": "#112233", "knob": "Knob", "lift": 0, "knob_x": 0}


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
        edits = [
            ("first", (files(),)),
            ("nothing", (files(),)),
            ("one part", (files(pin=11),)),
            ("a color", (files(color="#445566"),)),
            ("a name", (files(knob="Button"),)),
            ("a place that still touches", (files(knob_x=8),)),
            ("an overlap", (files(lift=-1),)),
            ("the overlap moved", (files(lift=-1, knob_x=8),)),
            ("a gap under a rest joint", (files(lift=0.5),)),
            ("a param", (files(), {"gap": 0.5})),
            ("the printer", (files(), None, profile)),
            ("back", (files(),)),
        ]
        for name, args in edits:
            with self.subTest(name):
                self.assertEqual(result(*args), self.scratch(*args))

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
