"""Press, snug, sliding and loose joints: every gap counts, and a press fit may squeeze."""
import unittest

from infill_worker import build


def joints(body, clearances=None):
    code = "from build123d import *\nimport infill\nC = infill.clearance\ndef model():\n" + body
    profile = {"material": {"name": "PLA", "clearances": clearances}} if clearances else None
    out = build.run_build({"model.py": code}, {}, profile)
    assert out["ok"], out["error"]
    return out


# A tab (10 long, 4 wide, 3 high) through a slot in a block, with its own gap in width and height.
def tab(kind, width, height, place="Pos(0, 0, 0)", extra=""):
    return f'''    slot = Box(10, 4 + 2 * ({width}), 3 + 2 * ({height}))
    block = infill.Part("Block", Box(8, 20, 20) - slot{extra})
    tab = infill.Part("Tab", Box(10, 4, 3))
    at = {place}
    return infill.Assembly("T", [b := block.at(at), t := tab.at(at)], joints=[infill.Joint(t, b, "{kind}")])'''


# A strip in a groove with room at both ends, held by ribs on its sides or by the groove itself.
def strip(gap, rib=0.0):
    return f'''    groove = Box(40.6, 2 + 2 * ({gap}), 3)
    ribs = [Pos(x, s * (1 + ({gap}) + {rib} - 0.5), 0) * Box(0.8, 1, 3) for x in (-15, 0, 15) for s in (-1, 1)] if {rib} else []
    block = infill.Part("Block", Box(60, 12, 3) - groove)
    s = infill.Part("Strip", Box(40, 2, 3) + ribs if ribs else Box(40, 2, 3))
    return infill.Assembly("T", [block, s], joints=[infill.Joint(s, block, "press")])'''


def pin(radius, hole, kind="press", shift=0.0):
    return f'''    block = infill.Part("Block", Box(20, 20, 6) - Cylinder({hole}, 6))
    p = infill.Part("Pin", Pos({shift}, 0, 0) * Cylinder({radius}, 6))
    return infill.Assembly("T", [block, p], joints=[infill.Joint(p, block, "{kind}")])'''


class FlatFits(unittest.TestCase):
    def setUp(self):
        build._results = {}

    def verdict(self, *args, **kwargs):
        out = joints(*args, **kwargs)
        return out["joints"][0], out

    def test_a_slot_too_wide_is_not_hidden_by_one_that_fits_in_height(self):
        j, out = self.verdict(tab("snug", 0.2, 0.15))
        self.assertFalse(j["ok"])
        self.assertIn("flat gap 0.20 mm per side along Y, but snug expects 0.15", j["state"])
        self.assertIn("at least 0.25 mm", j["state"])
        self.assertEqual(len(out["warnings"]), 1)

    def test_fits_in_both_directions(self):
        j, _ = self.verdict(tab("snug", 0.15, 0.15))
        self.assertTrue(j["ok"], j["state"])

    def test_clear_room_in_one_direction_is_fine_and_said(self):
        j, _ = self.verdict(tab("snug", 0.15, 0.4))
        self.assertTrue(j["ok"], j["state"])
        self.assertIn("0.40 mm room elsewhere", j["state"])

    def test_too_tight_in_one_direction(self):
        j, _ = self.verdict(tab("sliding", 0.2, 0.1))
        self.assertFalse(j["ok"])
        self.assertIn("0.10 mm per side along Z", j["state"])

    def test_room_everywhere_is_no_fit(self):
        self.assertFalse(self.verdict(tab("snug", 0.4, 0.5))[0]["ok"])

    def test_off_center_is_judged_by_the_play_in_total(self):
        body = tab("snug", 0.15, 0.15).replace("tab.at(at)", "tab.at(Pos(0, 0.08, 0))")
        j, _ = self.verdict(body)
        self.assertTrue(j["ok"], j["state"])

    def test_the_direction_is_right_for_a_copy_placed_another_way(self):
        body = '''    block = infill.Part("Block", Box(8, 20, 20) - Box(10, 4.4, 3.3))
    tab = infill.Part("Tab", Box(10, 4, 3))
    items, js = [], []
    for k, at in enumerate((Pos(0, 0, 0), Pos(60, 0, 0) * Rot(0, 0, 90))):
        items += [b := block.at(at, name=f"B{k}"), t := tab.at(at, name=f"T{k}")]
        js.append(infill.Joint(t, b, "snug"))
    return infill.Assembly("T", items, joints=js)'''
        states = [j["state"] for j in joints(body)["joints"]]
        self.assertIn("along Y", states[0])
        self.assertIn("along X", states[1])


class PressFits(unittest.TestCase):
    def setUp(self):
        build._results = {}

    def check(self, body, clearances=None):
        out = joints(body, clearances)
        return out["joints"][0], out["problems"]

    def test_line_to_line_is_a_press_fit(self):
        for body in (strip('C("press")'), pin(3, '3 + C("press")')):
            j, problems = self.check(body)
            self.assertTrue(j["ok"], j["state"])
            self.assertEqual(problems, [])

    def test_a_tenth_per_side_is_too_loose(self):
        for body in (strip(0.1), pin(3, 3.1)):
            j, _ = self.check(body)
            self.assertFalse(j["ok"], j["state"])

    def test_crush_ribs(self):
        j, problems = self.check(strip('C("snug")', rib=0.1))
        self.assertEqual(problems, [])
        self.assertTrue(j["ok"], j["state"])
        self.assertAlmostEqual(j["squeeze"], 0.1, places=2)
        self.assertNotIn("overlap", j)

    def test_oversized_pin_and_strip(self):
        for body in (pin(3.1, 3), strip(-0.1)):
            j, problems = self.check(body)
            self.assertEqual(problems, [])
            self.assertTrue(j["ok"], j["state"])
            self.assertAlmostEqual(j["squeeze"], 0.1, places=2)

    def test_too_much_squeeze_is_an_overlap(self):
        for body in (pin(3.5, 3), strip(-0.5), strip('C("snug")', rib=0.4)):
            j, problems = self.check(body)
            self.assertFalse(j["ok"], j["state"])
            self.assertEqual(len(problems), 1)

    def test_a_pin_beside_its_hole_is_an_overlap(self):
        j, problems = self.check(pin(3, 3, shift=1.0))
        self.assertFalse(j["ok"], j["state"])
        self.assertEqual(len(problems), 1)

    def test_only_press_joints_may_squeeze(self):
        j, problems = self.check(pin(3.1, 3, kind="snug"))
        self.assertFalse(j["ok"], j["state"])
        self.assertEqual(len(problems), 1)


if __name__ == "__main__":
    unittest.main()
