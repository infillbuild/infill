// Runs every Python example in the `docs` tool through the real geometry worker, so the agent never
// learns an API that doesn't work.   npx tsx apps/server/scripts/check-docs.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { DEFAULT_PROFILE, isPrintedPart } from "@infill/schemas";
import { DOCS, DOC_TOPICS } from "../src/docs.ts";
import { assess } from "../src/requirements.ts";
import { GeometryWorker } from "../src/geometry.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const TRIVIAL = "from build123d import *\nimport infill\n\ndef model():\n    return infill.Part('X', Box(1, 1, 1))\n";
// The worker logs through a Fastify logger, as in the server; only its warnings and errors matter here.
const worker = new GeometryWorker(Fastify({ logger: { level: "warn" } }).log);
let failures = 0;

for (const topic of DOC_TOPICS) {
    const blocks = [...DOCS[topic].matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1]);
    if (topic === "checks") {
        // Execute the documented files together. Independently change each physical dimension
        // to catch examples that always pass or that measure the wrong axis.
        try {
            if (blocks.length !== 2) throw new Error("Expected checks.py and checks/mounts.py examples");
            for (const [width, depth, spacing, failed] of [
                [100, 50, 60, ""],
                [130, 50, 60, "recess-width"],
                [100, 65, 60, "recess-depth"],
                [100, 50, 62, "mounts"],
            ] as const) {
                const files = {
                    "checks.py": blocks[0],
                    "checks/mounts.py": blocks[1],
                    "model.py": `from build123d import Box, Pos, Cylinder
import infill
def model():
    plate = Box(${width}, ${depth}, 5)
    for x in (-${spacing}/2, ${spacing}/2):
        plate -= Pos(x,0,0) * Cylinder(1.7, 10)
    return infill.Part("Base", plate)
`,
                };
                const build = await worker.build("docs", files, {}, DEFAULT_PROFILE);
                if (!build.ok || !build.geometryDigest) throw new Error(build.error?.message ?? "No geometry");
                const declarations = await worker.checks("docs", files, DEFAULT_PROFILE, build.geometryDigest, performance.now() + 30000);
                const report = assess(0, 1, build, undefined, declarations);
                const expected = ["recess-width", "recess-depth", "printer", "mounts"];
                if (
                    report.items.length !== expected.length ||
                    expected.some((id) => report.items.find((i) => i.id === id)?.result.status !== (id === failed ? "fail" : "pass"))
                )
                    throw new Error(JSON.stringify(report));
                console.log("✓ checks.py + checks/mounts.py · " + (failed ? failed + " failed as expected" : "all passed"));
            }
        } catch (err) {
            failures++;
            console.log("✗ checks examples", err);
        }
        continue;
    }
    for (const [i, code] of blocks.entries()) {
        const label = `${topic} #${i + 1}`;
        try {
            if (code.includes("def model(")) {
                // A complete model: needs the standard imports (the first block shows them on their own).
                const model = code.includes("from build123d import") ? code : `from build123d import *\nimport infill\n${code}`;
                const res = await worker.build("docs", { "model.py": model }, {}, DEFAULT_PROFILE);
                if (!res.ok) throw new Error(`${res.error?.type}: ${res.error?.message} (line ${res.error?.line})`);
                // Examples teach by example: they must come out clean.
                const bad = [...res.problems, ...res.joints.filter((j) => !j.ok).map((j) => `${j.a} ↔ ${j.b} (${j.kind}): ${j.state}`)];
                if (bad.length) throw new Error(bad.join("\n"));
                const parts = res.parts
                    .map((p) => `${p.name} ×${p.count} (${isPrintedPart(p) ? `${p.printDown}, supports ${p.supports ?? "?"}` : p.kind})`)
                    .join(", ");
                const joints = res.joints.map((j) => `${j.kind} ✓`).join(", ");
                console.log(`✓ ${label}: ${parts}${joints ? `; joints: ${joints}` : ""}${res.warnings.length ? `; ${res.warnings.length} warning(s)` : ""}`);
            } else if (code.includes("parts[") || code.includes("instances[")) {
                // An inspection snippet: run it against the sliding-lid box example.
                const model = fs.readFileSync(path.join(root, "examples/slide_box.py"), "utf8");
                const out = await worker.query("docs", { "model.py": model }, {}, DEFAULT_PROFILE, code);
                console.log(`✓ ${label}: ${(out.stdout + (out.result ?? "")).trim().replace(/\n/g, " | ")}`);
            } else {
                const out = await worker.query("docs", { "model.py": TRIVIAL }, {}, DEFAULT_PROFILE, code);
                console.log(`✓ ${label}: ran${out.result ? ` → ${out.result}` : ""}`);
            }
        } catch (err) {
            failures++;
            console.log(`✗ ${label}: ${err instanceof Error ? err.message : String(err)}\n${code}`);
        }
    }
}

// Claims in the prose that are easy to get wrong.
const claims = `
print("XZ normal", tuple(round(c, 3) for c in Plane.XZ.z_dir), "YZ normal", tuple(round(c, 3) for c in Plane.YZ.z_dir))
r = Plane.XZ * Rectangle(10, 5)
bb = r.bounding_box()
print("Plane.XZ * Rectangle(10, 5) spans x", round(bb.size.X, 2), "z", round(bb.size.Z, 2))
`;
try {
    const out = await worker.query("docs", { "model.py": TRIVIAL }, {}, DEFAULT_PROFILE, claims);
    console.log(`✓ claims: ${out.stdout.trim().replace(/\n/g, " | ")}`);
} catch (err) {
    failures++;
    console.log(`✗ claims: ${err instanceof Error ? err.message : String(err)}`);
}

// The joints topic: a lid hinged along its back edge opens upward with axis direction (-1, 0, 0).
const hinge = `from build123d import *
import infill
on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
def model():
    box = Box(40, 30, 20, align=on_plate) - Pos(0, 0, 2) * Box(36, 26, 20, align=on_plate)
    lid = infill.Part("Lid", Pos(0, 0, 20) * Box(40, 30, 2, align=on_plate))
    box = infill.Part("Box", box)
    return infill.Assembly("Hinged box", [box, lid], joints=[
        infill.Joint(lid, box, "hinge", axis=Axis((0, 15, 20), (-1, 0, 0)), range=(0, 110)),
        infill.Joint(lid, box, "rest"),
    ])
`;
try {
    const res = await worker.build("docs", { "model.py": hinge }, {}, DEFAULT_PROFILE);
    const state = res.joints.find((j) => j.kind === "hinge")?.state ?? res.error?.message ?? "no hinge";
    if (!state.includes("+Z (up)") || res.problems.length) throw new Error(state);
    console.log(`✓ lid hinge claim: ${state}`);
} catch (err) {
    failures++;
    console.log(`✗ lid hinge claim: ${err instanceof Error ? err.message : String(err)}`);
}

worker.stop();
console.log(failures ? `\n${failures} example(s) failed` : "\nAll docs examples work.");
process.exit(failures ? 1 : 0);
