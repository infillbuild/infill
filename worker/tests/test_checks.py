import unittest

from infill_worker import build, project_checks


class ProjectChecks(unittest.TestCase):
    def setUp(self):
        self.files = {"model.py": """from build123d import *
import infill
def model():
    return infill.Part("Body", Box(50,20,5) - Pos(-10,0,0)*Cylinder(2,10) - Pos(10,0,0)*Cylinder(2,10))
"""}
        self.design = build.execute(self.files, {}, None).design

    def test_helpers_and_callbacks(self):
        self.files["checks.py"] = """from infill import check
check.width("Body", max=50)  # keep comment
check.min_wall(1.6)
check.no_supports()
check.manual("Check actual fit")
"""
        self.files["checks/fit.py"] = """from infill import check
from build123d import Pos

@check("Mutation")
def mutation(design):
    design.parts["Body"].move(Pos(50,0,0))
    assert False, "bad fit"

@check("Hole spacing")
def spacing(design):
    holes = design.find_holes(design.parts["Body"], axis="Z", diameter=4)
    check.equal(len(holes), 2)
    check.close((holes[0] - holes[1]).length, expected)
    check.close(design.parts["Body"].center().X, 0)

expected = 20
"""
        result = project_checks.run(self.files, self.design)
        self.assertEqual(len(result), 6)
        self.assertEqual(result[0]["source"]["expression"], 'check.width("Body", max=50)')
        self.assertEqual(result[4]["execution"]["status"], "fail")
        self.assertEqual(result[4]["source"]["line"], 7)
        self.assertEqual(result[5]["execution"], {"status": "pass"})
        self.assertAlmostEqual(self.design.parts[0].shape.center().X, 0)

    def test_invalid_check_stays_visible(self):
        self.files["checks.py"] = "invalid syntax"
        self.files["checks/more.py"] = "from infill import check\ncheck.width(max=1)\n"
        results = project_checks.run(self.files, self.design)
        self.assertEqual(results[0]["execution"]["status"], "error")
        self.assertEqual(results[1]["source"]["file"], "checks/more.py")
