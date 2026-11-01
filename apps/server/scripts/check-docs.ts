// Runs every Python example in the `docs` tool through the real geometry worker, so the agent never
// learns an API that doesn't work.   npx tsx apps/server/scripts/check-docs.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { DEFAULT_PROFILE } from "@infill/schemas";
import { DOCS, DOC_TOPICS } from "../src/docs.ts";
import { GeometryWorker } from "../src/geometry.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const TRIVIAL = "from build123d import *\nimport infill\n\ndef model():\n    return infill.Part('X', Box(1, 1, 1))\n";
// The worker logs through a Fastify logger, as in the server; only its warnings and errors matter here.
const worker = new GeometryWorker(Fastify({ logger: { level: "warn" } }).log);
let failures = 0;

for (const topic of DOC_TOPICS) {
    const blocks = [...DOCS[topic].matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1]!);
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
                const parts = res.parts.map((p) => `${p.name} ×${p.count} (${p.printDown}, supports ${p.supports ?? "?"})`).join(", ");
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
