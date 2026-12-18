// Load the example projects (examples/*.py), through MCP like an agent would.
//   npx tsx apps/server/scripts/examples.ts [http://localhost:7777/mcp]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const args = process.argv.slice(2);
const url = args.find((a) => a.startsWith("http")) ?? "http://localhost:7777/mcp";
const imageDir = args.includes("--images") ? args[args.indexOf("--images") + 1] : undefined;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const examples = [
    { name: "Example: pipe bracket", file: "examples/bracket.py" },
    { name: "Example: sliding-lid box", file: "examples/slide_box.py" },
    { name: "Example: arch bridge", file: "examples/arch_bridge.py" },
    { name: "Example: sensor cradle", file: "examples/sensor_cradle.py" },
];

const client = new Client({ name: "infill-examples", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));
for (const ex of examples) {
    const model = fs.readFileSync(path.join(root, ex.file), "utf8");
    const created = await client.callTool({ name: "create_project", arguments: { name: ex.name } });
    const project = ((created.content as { type: string; text?: string }[])[0]?.text ?? "").match(/\(id: ([^)]+)\)/)?.[1] ?? "";
    await client.callTool({ name: "create", arguments: { project, revision: 0, file_text: model } });
    const res = await client.callTool({ name: "build", arguments: { project, summary: "Initial model" } });
    const content = res.content as ({ type: "text"; text: string } | { type: "image"; data: string })[];
    const text = content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
    const image = content.find((c) => c.type === "image") as { data: string } | undefined;
    if (image && imageDir) {
        fs.mkdirSync(imageDir, { recursive: true });
        fs.writeFileSync(path.join(imageDir, `${ex.file.split("/").pop()!.replace(".py", "")}.png`), Buffer.from(image.data, "base64"));
    }
    console.log(`${res.isError ? "✗" : "✓"} ${ex.name}\n  ${text.split("\n").slice(0, 3).join("\n  ")}\n`);
}
await client.close();
