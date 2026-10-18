// End-to-end smoke test: drives a running Partsmith server through MCP like an agent would.
//   npx tsx apps/server/scripts/smoke.ts [http://localhost:7777/mcp] [--images <dir>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const args = process.argv.slice(2);
const imagesFlag = args.indexOf("--images");
const imageDir = imagesFlag >= 0 ? args[imagesFlag + 1] : undefined;
const url = args.find((a) => a.startsWith("http")) ?? "http://localhost:7777/mcp";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
if (imageDir) fs.mkdirSync(imageDir, { recursive: true });

const client = new Client({ name: "partsmith-smoke", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));

const instructions = client.getInstructions() ?? "";
console.log(`instructions: ${instructions.length} chars`);
const { tools } = await client.listTools();
console.log(`tools: ${tools.map((t) => t.name).join(", ")}`);

let failures = 0;
let imageCount = 0;

type Expect = { error?: boolean; images?: number; includes?: string[] };

async function call(name: string, callArgs: Record<string, unknown>, expect: Expect = {}): Promise<string> {
  const res = await client.callTool({ name, arguments: callArgs });
  const content = res.content as ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  const text = content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
  const images = content.filter((c) => c.type === "image") as { data: string }[];
  for (const img of images) {
    imageCount++;
    if (imageDir) fs.writeFileSync(path.join(imageDir, `${String(imageCount).padStart(2, "0")}-${name}.png`), Buffer.from(img.data, "base64"));
  }
  const problems: string[] = [];
  if (Boolean(res.isError) !== Boolean(expect.error)) problems.push(expect.error ? "expected an error" : "unexpected error");
  if (expect.images !== undefined && images.length !== expect.images) problems.push(`expected ${expect.images} image(s), got ${images.length}`);
  for (const s of expect.includes ?? []) if (!text.includes(s)) problems.push(`missing "${s}"`);
  if (problems.length) failures++;
  const status = problems.length ? `✗ ${problems.join("; ")}` : "✓";
  const imageNote = images.length ? ` [${images.length} image${images.length > 1 ? "s" : ""}, ${Math.round(images[0]!.data.length * 0.75 / 1024)} KB]` : "";
  console.log(`\n── ${name} ${status}${imageNote} ${JSON.stringify(callArgs).slice(0, 80)}\n${text}`);
  return text;
}

const bracket = fs.readFileSync(path.join(root, "spike/m0/parts/bracket.py"), "utf8");
const box = fs.readFileSync(path.join(root, "spike/m0/parts/slide_box.py"), "utf8");

// Reference tools
await call("get_printer_profile", {}, { includes: ["Clearance per side"] });
await call("docs", {}, { includes: ["pitfalls"] });
await call("docs", { topic: "printing" }, { includes: ["Overhangs"] });

// M1 flow
await call("create_project", { name: "Smoke test bracket", model: bracket }, { images: 1, includes: ["Build OK → v1"] });
await call("view", { view_range: [1, 12] });
await call("str_replace", { old_str: 'height = param("height", 15.0', new_str: 'height = param("height", 18.0' });
await call("build", { summary: "Taller bracket (18 mm)" }, { images: 1, includes: ["v2", "thinnest wall"] });
await call("build", { summary: "Nothing changed", render: false }, { images: 0, includes: ["No changes since v2"] });
await call("str_replace", { old_str: "fillet(tips", new_str: "fillet(tipz" });
await call("build", { summary: "Broken on purpose" }, { images: 0, includes: ["NameError", "line 46"] });
await call("undo_edit", {});
await call("str_replace", { old_str: "does-not-exist", new_str: "x" }, { error: true });
await call("list_versions", {}, { includes: ["v2", "v1"] });
await call("export", { format: "3mf" }, { includes: [".3mf"] });

// M2: query and render
await call("query", { code: 'b = parts["Bracket"]\nprint(round(b.volume, 1))\nb.faces().filter_by(GeomType.CYLINDER)' }, { includes: ["Face"] });
await call("query", { code: 'parts["Nope"]' }, { error: true, includes: ["KeyError"] });
await call("render", { views: ["top"], overhangs: true }, { images: 1 });
await call("render", { views: ["front"], section: { axis: "y", offset: 2 } }, { images: 1, includes: ["section y = 2"] });

await call("create_project", { name: "Smoke test box", model: box }, { images: 1, includes: ["Box", "Lid"] });
await call(
  "query",
  {
    code: 'box, lid = parts["Box"], parts["Lid"]\nbb = lid.bounding_box()\nclosed = Pos(40 - bb.max.X, -bb.center().Y, 36.6) * lid\ninterference(box, closed)',
  },
  { includes: ["0.0"] },
);
// Face ids come from query; highlight the box's top rim (visible from above).
const rimText = await call("query", { code: 'b = parts["Box"]\n[i for i, f in enumerate(b.faces()) if f.center().Z > 39.9]' });
const rimIds = JSON.parse(rimText.match(/\[[\d, ]*\]/)?.[0] ?? "[]") as number[];
await call("render", { highlight: [{ part: "Box", faces: rimIds }], labels: true }, { images: 1 });
await call("render", { overhangs: true, views: ["iso"] }, { images: 1 });
await call("list_projects", {});

await client.close();
console.log(`\n${imageCount} image(s)${imageDir ? ` saved to ${imageDir}` : ""}`);
console.log(failures ? `${failures} unexpected result(s)` : "All calls behaved as expected.");
process.exit(failures ? 1 : 0);
