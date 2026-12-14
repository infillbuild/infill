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

    def test_only_executable_changes_invalidate_custom_approval(self):
        code = """from infill import check
from limits import limit

@check("Within bounds")
def bounds(design):
    check.at_most(5, limit)
"""
        self.files.update({"checks/size.py": code, "limits.py": "limit = 6"})

        def fingerprint():
            results = project_checks.run(self.files, self.design)
            return next(r["fingerprint"] for r in results if r["title"] == "Within bounds")

        original = fingerprint()
        self.files["checks.py"] = "from infill import check\ncheck.width(max=20)\n"
        self.files["checks/size.py"] += "check.height(max=10)\n"
        self.assertEqual(original, fingerprint())
        self.files["checks/size.py"] = code.replace("at_most(5", "at_most(4")
        self.assertNotEqual(original, fingerprint())
        self.files["checks/size.py"] = code
        self.files["limits.py"] = "limit = 8"
        self.assertNotEqual(original, fingerprint())

    def test_partial_discovery_is_distinct_from_a_failed_check(self):
        for expression in ('check.width("", max=5)', 'check.no_supports(42)', 'raise RuntimeError("bad")'):
            with self.subTest(expression=expression):
                self.files["checks.py"] = f"""from infill import check
check.height(max=4)
{expression}
check.manual("Not reached")
"""
                self.files["checks/other.py"] = """from infill import check
@check("Error in body")
def broken(design):
    raise RuntimeError("oops")
"""
                first, error, other = project_checks.run(self.files, self.design)
                self.assertEqual(first["check"]["metric"], "height")
                self.assertTrue(error["discoveryError"])
                self.assertEqual(error["source"]["line"], 3)
                self.assertEqual(other["execution"]["status"], "error")
                self.assertNotIn("discoveryError", other)
