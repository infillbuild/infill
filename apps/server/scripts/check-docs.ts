// Runs every Python example in the `docs` tool through the real geometry worker, so the agent never
// learns an API that doesn't work.   npx tsx apps/server/scripts/check-docs.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PROFILE } from "@partsmith/schemas";
import { DOCS, DOC_TOPICS } from "../src/docs.ts";
import { GeometryWorker } from "../src/geometry.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const worker = new GeometryWorker();
let failures = 0;

for (const topic of DOC_TOPICS) {
  const blocks = [...DOCS[topic].matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1]!);
  for (const [i, code] of blocks.entries()) {
    const label = `${topic} #${i + 1}`;
    try {
      if (code.includes("part(")) {
        // A complete model: needs the standard imports (the first block shows them on their own).
        const model = code.includes("from build123d import") ? code : `from build123d import *\nfrom partsmith import *\n${code}`;
        const res = await worker.build({ "model.py": model }, {}, DEFAULT_PROFILE);
        if (!res.ok) throw new Error(`${res.error?.type}: ${res.error?.message} (line ${res.error?.line})`);
        const p = res.parts[0]!;
        console.log(`✓ ${label}: ${p.name} ${p.size.map((n) => n.toFixed(1)).join(" × ")} mm, ${p.solids} solid(s)`);
      } else if (code.includes("parts[")) {
        // An inspection snippet: run it against the sliding-lid box example.
        const model = fs.readFileSync(path.join(root, "spike/m0/parts/slide_box.py"), "utf8");
        const out = await worker.query({ "model.py": model }, {}, DEFAULT_PROFILE, code);
        console.log(`✓ ${label}: ${(out.stdout + (out.result ?? "")).trim().replace(/\n/g, " | ")}`);
      } else {
        const out = await worker.query({ "model.py": "from build123d import *\nfrom partsmith import part\npart(Box(1, 1, 1), name='X')\n" }, {}, DEFAULT_PROFILE, code);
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
  const out = await worker.query({ "model.py": "from build123d import *\nfrom partsmith import part\npart(Box(1, 1, 1), name='X')\n" }, {}, DEFAULT_PROFILE, claims);
  console.log(`✓ claims: ${out.stdout.trim().replace(/\n/g, " | ")}`);
} catch (err) {
  failures++;
  console.log(`✗ claims: ${err instanceof Error ? err.message : String(err)}`);
}

worker.stop();
console.log(failures ? `\n${failures} example(s) failed` : "\nAll docs examples work.");
process.exit(failures ? 1 : 0);
