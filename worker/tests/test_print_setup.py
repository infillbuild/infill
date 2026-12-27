"""How parts go on the plate, and what the checks and queries say about printing them."""
import json
import unittest

from infill_worker import build

A1 = {"printer": {"id": "bambu-a1", "name": "A1", "buildVolume": [256, 256, 256], "movingBed": True}}
STILL = {"printer": {**A1["printer"], "movingBed": False}}
UNSAID = {"printer": {k: v for k, v in A1["printer"].items() if k != "movingBed"}}  # as versions from before the flag have it


def script(body):
    return {"model.py": "from build123d import *\nimport infill\nA = (Align.CENTER, Align.CENTER, Align.MIN)\ndef model():\n" + body}


def parts(*sizes):
    lines = [f'    p{i} = infill.Part("P{i}", Box({w}, {d}, {h}, align=A))\n' for i, (w, d, h) in enumerate(sizes)]
    placed = ", ".join(f"p{i}.at(Pos({i * 300}, 0, 0))" for i in range(len(sizes)))
    return script("".join(lines) + f'    return infill.Assembly("All", [{placed}])')


def boxes(files, profile):
    """Each plate's parts as (x min, x max, y min, y max), from what the viewport and the export get."""
    built = build.run_build(files, {}, profile)
    out = []
    for plate in built["mesh"]["plates"]:
        found = []
        for item in plate["items"]:
            m = item["matrix"]
            part = next(p for p in built["parts"] if p["name"] == item["part"])
            corners = [(x, y) for x in (part["bboxMin"][0], part["bboxMax"][0]) for y in (part["bboxMin"][1], part["bboxMax"][1])]
            xs = [m[0] * x + m[1] * y + m[3] for x, y in corners]
            ys = [m[4] * x + m[5] * y + m[7] for x, y in corners]
            found.append((min(xs), max(xs), min(ys), max(ys)))
        out.append(found)
    return out


class Plates(unittest.TestCase):
    def test_long_side_follows_the_moving_bed(self):
        for size in ((120, 16, 60), (16, 120, 60)):
            for profile, long_in_y in ((A1, True), (STILL, False), (UNSAID, False), (None, False)):
                x0, x1, y0, y1 = boxes(parts(size), profile)[0][0]
                self.assertEqual(y1 - y0 > x1 - x0, long_in_y, (size, profile))

    def test_a_moving_bed_takes_as_many_parts_to_a_plate(self):
        sizes = [(200, 20, 5), (50, 20, 5), (100, 60, 5), (30, 90, 5), (150, 40, 5), (240, 110, 5), (90, 90, 5)]
        still, moving = boxes(parts(*sizes), STILL), boxes(parts(*sizes), A1)
        self.assertEqual([len(p) for p in still], [len(p) for p in moving])
        for plate in moving:
            for i, (ax0, ax1, ay0, ay1) in enumerate(plate):
                self.assertTrue(min(ax0, ay0) >= -128.001 and max(ax1, ay1) <= 128.001)
                for bx0, bx1, by0, by1 in plate[i + 1 :]:
                    self.assertGreaterEqual(max(bx0 - ax1, ax0 - bx1, by0 - ay1, ay0 - by1), 4.999)

    def test_versions_from_before_the_flag_keep_their_plates(self):
        files = parts((120, 16, 60), (50, 70, 10))
        self.assertTrue(build.same_geometry(build.execute(files, {}, STILL).digest, build.execute(files, {}, UNSAID).digest))
        self.assertNotEqual(build.execute(files, {}, A1).digest, build.execute(files, {}, UNSAID).digest)


class TallParts(unittest.TestCase):
    def warnings(self, body, brim=None):
        profile = {**A1, "process": {} if brim is None else {"brim": brim}}
        return [w for w in build.run_build(script(body), {}, profile)["warnings"] if "mm tall" in w]

    def test_suggests_a_brim(self):
        tall = '    return infill.Part("Tower", Box(120, 16, 168, align=A))'
        self.assertEqual(len(self.warnings(tall)), 1)
        self.assertIn("168.0 mm tall but stands on a base only 16.0 mm wide", self.warnings(tall)[0])
        self.assertIn("brim=true", self.warnings(tall)[0])
        self.assertEqual(len(self.warnings(tall, brim=False)), 1)
        self.assertEqual(self.warnings(tall, brim=True), [])

    def test_goes_by_what_the_part_stands_on(self):
        stem = '    return infill.Part("T", Box(10, 10, 100, align=A) + Pos(0, 0, 90) * Box(60, 60, 10, align=A))'
        self.assertIn("stands on a base only 10.0 mm wide", self.warnings(stem)[0])
        for steady in ("Box(120, 30, 168, align=A)", "Box(16, 16, 45, align=A)", "Box(10, 10, 100, align=A) + Box(60, 60, 5, align=A)"):
            self.assertEqual(self.warnings(f'    return infill.Part("X", {steady})'), [], steady)

    def test_very_thin_parts_are_told_to_lie_down(self):
        found = self.warnings('    return infill.Part("Blade", Box(40, 4, 100, align=A))', brim=True)
        self.assertEqual(len(found), 1)
        self.assertIn("Print it lying down", found[0])


class CutOffOutput(unittest.TestCase):
    def test_says_so_before_the_output(self):
        files = parts((10, 10, 10))
        out = build.run_query(files, {}, None, 'print("x" * 30000)')["stdout"]
        self.assertTrue(out.startswith("[CUT OFF: the first 20,000 of 30,001 characters."), out[:80])
        self.assertTrue(out.endswith("in parts.]"))
        self.assertNotIn("CUT OFF", json.dumps(build.run_query(files, {}, None, 'print("x" * 19000)')))
        with self.assertRaises(build.QueryError) as failed:
            build.run_query(files, {}, None, 'print("x" * 30000)\n1 / 0')
        self.assertTrue(failed.exception.stdout.startswith("[CUT OFF"))


if __name__ == "__main__":
    unittest.main()
