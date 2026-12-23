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


# A peg in a socket that is closed at the bottom, both given as shapes standing on Z = 0.
def peg(socket, shape, at="Pos(0, 0, 4)", kind="press"):
    return f'''    up = (Align.CENTER, Align.CENTER, Align.MIN)
    ribs = lambda r, angles: [Rot(0, 0, a) * Pos(r, 0, 0) * Cylinder(0.25, 15, align=up) for a in angles]
    block = infill.Part("Block", Box(40, 40, 10, align=up) - Pos(0, 0, 4) * ({socket}))
    p = infill.Part("Peg", {at} * ({shape}))
    return infill.Assembly("T", [block, p], joints=[infill.Joint(p, block, "{kind}")])'''


def box(x, y, z=15):
    return f"Box({x}, {y}, {z}, align=up)"


def cyl(r, z=15):
    return f"Cylinder({r}, {z}, align=up)"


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

    def passes(self, body, squeeze=None, clearances=None):
        j, problems = self.check(body, clearances)
        self.assertEqual(problems, [])
        self.assertTrue(j["ok"], j["state"])
        if squeeze is not None:
            self.assertAlmostEqual(j["squeeze"], squeeze, places=2)
        return j["state"]

    def fails(self, body, says, problems=0, clearances=None):
        j, found = self.check(body, clearances)
        self.assertFalse(j["ok"], j["state"])
        self.assertIn(says, j["state"])
        self.assertEqual(len(found), problems)
        return j["state"]

    def test_an_overlap_with_nothing_opposite_is_a_misplaced_part(self):
        nothing = "has nothing tight opposite it"
        self.fails(peg(cyl(5.5), cyl(5), "Pos(0, 0, 3.8)"), nothing, problems=1)  # a loose pin sunk into the floor
        self.fails(peg(box(0.1, 0.1), box(10, 10), "Pos(0, 0, 9.85)"), nothing, problems=1)  # a block sunk into a plate
        self.fails(peg(box(30.6, 2.3), box(30, 2) + " + Pos(0, 1.1, 0) * " + box(0.8, 0.3)), nothing, problems=1)  # one rib
        self.fails(peg(cyl(5.1), cyl(5), "Pos(0.2, 0, 4)"), nothing, problems=1)  # a loose pin pushed into the wall

    def test_a_rib_may_push_against_a_wall_the_part_rests_on(self):
        self.passes(peg(box(30.6, 2.1), f"Pos(0, -0.05, 0) * {box(30, 2)} + Pos(0, 1, 0) * {box(0.8, 0.3)}"), 0.1)

    def test_one_tight_direction_does_not_hide_a_loose_one(self):
        for width in (0.1, 0.2, 0.5):
            self.fails(tab("press", width, 0), f"flat gap {width:.2f} mm per side along Y")
            self.fails(tab("press", width, -0.05), f"flat gap {width:.2f} mm per side along Y")
        self.passes(tab("press", 0, 0))
        self.passes(tab("press", 0, -0.05), 0.05)

    def test_oversized_pegs_of_any_shape(self):
        for over in (0.01, 0.05, 0.2):
            self.passes(peg(box(10, 10), box(10 + 2 * over, 10 + 2 * over)), over)
        for hole, shape in (
            ("extrude(RegularPolygon(6, 6), 15)", "extrude(RegularPolygon(6.06, 6), 15)"),
            ("extrude(SlotOverall(20, 8), 15)", "extrude(SlotOverall(20.1, 8.1), 15)"),
            ("extrude(RectangleRounded(10, 10, 2), 15)", "extrude(RectangleRounded(10.1, 10.1, 2.05), 15)"),
            (box(30, 2), box(30.1, 2.1)),
            (cyl(5), "Cone(4.95, 5.15, 15, align=up)"),
        ):
            self.passes(peg(hole, shape))
        self.fails(peg(box(10, 10), box(10.8, 10.8)), "goes deeper than that", problems=1)

    def test_a_tilted_peg_reads_the_same(self):
        body = peg(box(10, 10), box(10.1, 10.1)).replace("[block, p]", "[b := block.at(T), q := p.at(T)]").replace("Joint(p, block", "Joint(q, b")
        self.passes("    T = Rot(20, 35, 50)\n" + body, 0.05)

    def test_ribs_grip_only_where_they_are(self):
        self.passes(peg(cyl(5.15), f"{cyl(5)} + ribs(5, (0, 120, 240))"), 0.1)
        self.passes(peg(box(10.3, 10.3), f"{box(10, 10)} + ribs(5, (0, 90, 180, 270))"), 0.1)
        self.fails(peg(box(10.3, 10.3), f"{box(10, 10)} + ribs(5, (0, 180))"), "per side along Y")
        two = " + ".join(f"Pos({x}, 0, 0) * ({{{i}}})" for i, x in enumerate((-10, 10)))
        ribbed = f"{cyl(3)} + ribs(3, (0, 90, 180, 270))"
        self.fails(peg(two.format(cyl(3.15), cyl(3.15)), two.format(ribbed, cyl(3)) + f" + Pos(0, 0, 10) * {box(30, 4, 3)}"), "radial gap 0.15 mm")
        self.passes(peg(two.format(cyl(3.15), cyl(3)), two.format(ribbed, cyl(3)) + f" + Pos(0, 0, 10) * {box(30, 4, 3)}"), 0.1)

    def test_a_press_fit_can_not_be_too_tight_until_it_squeezes_too_much(self):
        petg = {"press": 0.05, "snug": 0.2, "sliding": 0.25, "loose": 0.35}
        for gap in (0.05, 0.02, 0, -0.02, -0.1):
            self.passes(pin(3, 3 + gap), clearances=petg)
        self.passes(strip(0), clearances=petg)
        self.fails(pin(3, 3.1), "expects at most 0.05", clearances=petg)

    def test_advice_fits_the_problem(self):
        self.assertNotIn("leave at least", self.fails(strip(0.1), "add crush ribs"))
        j, _ = self.check(tab("snug", 0.4, 0.5))
        self.assertNotIn("leave at least", j["state"])  # it fits nowhere, so more room is no way out

    def test_only_press_joints_may_squeeze(self):
        j, problems = self.check(pin(3.1, 3, kind="snug"))
        self.assertFalse(j["ok"], j["state"])
        self.assertEqual(len(problems), 1)


if __name__ == "__main__":
    unittest.main()
