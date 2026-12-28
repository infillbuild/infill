// End-to-end smoke test: drives a running Infill server through MCP like an agent would,
// and through the browser API like a user would (sliders, code edits, links).
//   npx tsx apps/server/scripts/smoke.ts [http://localhost:7777/mcp] [--images <dir>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport, type VersionNegotiationMode } from "@modelcontextprotocol/client";

const args = process.argv.slice(2);
const imagesFlag = args.indexOf("--images");
const imageDir = imagesFlag >= 0 ? args[imagesFlag + 1] : undefined;
const url = args.find((a) => a.startsWith("http")) ?? "http://localhost:7777/mcp";
const base = new URL(url).origin;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
if (imageDir) fs.mkdirSync(imageDir, { recursive: true });

/** "legacy" is the 2025-era initialize handshake; { pin: "2026-07-28" } speaks only the current protocol. */
async function connect(mode: VersionNegotiationMode): Promise<Client> {
    const c = new Client({ name: "infill-smoke", version: "0.0.0" }, { versionNegotiation: { mode } });
    await c.connect(new StreamableHTTPClientTransport(new URL(url)));
    return c;
}

// Most of the run is a 2025-era client, which is what most MCP clients still speak; a 2026-07-28 pass is at the end.
const client = await connect("legacy");

const instructions = client.getInstructions() ?? "";
console.log(`instructions: ${instructions.length} chars`);
const { tools } = await client.listTools();
console.log(`tools: ${tools.map((t) => t.name).join(", ")}`);

let failures = 0;
let imageCount = 0;

// Connector directories require a title and both hints on every tool, and a tool can't both read only and destroy.
const unannotated = tools.filter((t) => {
    const a = t.annotations;
    return !t.title || !a?.title || typeof a.readOnlyHint !== "boolean" || typeof a.destructiveHint !== "boolean" || (a.readOnlyHint && a.destructiveHint);
});
check(
    "every tool has a title and both hints",
    unannotated.length === 0,
    unannotated.map((t) => t.name),
);

// The plugin package (plugin/) tells its reviewers which tools each of its test cases calls: a renamed tool has to be
// renamed there too.
const plugin = JSON.parse(fs.readFileSync(path.join(root, "plugin", "plugin.json"), "utf8"));
const reviewed: string[] = plugin.extensions["com.openai"].review.test_cases.positive.flatMap((c: { tools_triggered: string }) =>
    c.tools_triggered.split(", "),
);
const unknown = [...new Set(reviewed)].filter((name) => !tools.some((t) => t.name === name));
check("the plugin's review cases name tools that exist", unknown.length === 0, unknown);

type Expect = { error?: boolean; images?: number; includes?: string[]; excludes?: string[] };

// The server is stateless: tools that work on a project take it as an argument. Calls pass the one in `project`
// unless they name one themselves (`project: undefined` sends none).
const takesProject = new Set(tools.filter((t) => "project" in (t.inputSchema.properties ?? {})).map((t) => t.name));
let project = "";

async function call(name: string, callArgs: Record<string, unknown>, expect: Expect = {}, via = client): Promise<string> {
    const args = takesProject.has(name) && !("project" in callArgs) ? { project, ...callArgs } : callArgs;
    const res = await via.callTool({ name, arguments: args });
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
    for (const s of expect.excludes ?? []) if (text.includes(s)) problems.push(`unexpected "${s}"`);
    if (problems.length) failures++;
    const status = problems.length ? `✗ ${problems.join("; ")}` : "✓";
    const imageNote = images.length ? ` [${images.length} image${images.length > 1 ? "s" : ""}, ${Math.round((images[0]!.data.length * 0.75) / 1024)} KB]` : "";
    console.log(`\n── ${name} ${status}${imageNote} ${JSON.stringify(callArgs).slice(0, 80)}\n${text}`);
    return text;
}

/** The browser side: REST calls as the web app makes them. */
async function rest(method: string, route: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> {
    const res = await fetch(`${base}${route}`, {
        method,
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
}

/** Starts a project as an agent does: create it (nothing builds), write its files, build. Sets `project`; the build's text. */
async function start(name: string, files: Record<string, string>, expect: Expect = {}, summary = "First version"): Promise<string> {
    const created = await call("create_project", { name }, { images: 0, includes: ["Revision: 0", "Viewer:", "nothing is built yet"] });
    project = created.match(/\(id: ([^)]+)\)/)?.[1] ?? "";
    let revision = 0;
    for (const [path, file_text] of Object.entries(files)) await call("create", { path, file_text, revision: revision++ });
    return call("build", { summary }, expect);
}

function check(label: string, ok: boolean, detail: unknown = ""): void {
    if (!ok) failures++;
    console.log(`\n── ${label} ${ok ? "✓" : `✗ ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
}

// The fixtures (a bracket; a box with its lid beside it; a hinged box with joints, spares and print orientation) and the
// sliding-lid example.
const fixtures = path.join(root, "apps/server/scripts/fixtures");
const bracket = fs.readFileSync(path.join(fixtures, "bracket.py"), "utf8");
const box = fs.readFileSync(path.join(fixtures, "box_and_lid.py"), "utf8");
const hingeBox = fs.readFileSync(path.join(fixtures, "hinge_box.py"), "utf8");
const slideBox = fs.readFileSync(path.join(root, "examples/slide_box.py"), "utf8");
const sensorCradle = fs.readFileSync(path.join(root, "examples/sensor_cradle.py"), "utf8");

// Reference tools
await call("get_printer_profile", { project: undefined }, { includes: ["Clearance per side"] });
await call("docs", {}, { includes: ["pitfalls", "checks.py"] });
await call("docs", { topic: "checks" }, { includes: ["check.width", "@check", "list_checks", "unbuiltFiles"] });
await call("docs", { topic: "printing" }, { includes: ["Overhangs"] });
await call("docs", { topic: "joints" }, { includes: ["hinge", "right-hand rule"] });
check("2025-era handshake", client.getNegotiatedProtocolVersion()?.startsWith("2025-") ?? false, client.getNegotiatedProtocolVersion() ?? "none");
check("instructions reach a 2025-era client", instructions.length > 0);
check("instructions drop the z = 0 rule", !instructions.includes("sit on z = 0") && instructions.includes("print_down"));

// M1 flow
const created = await call("create_project", { name: "Smoke test bracket" }, { images: 0, includes: ["Revision: 0", "nothing is built yet"] });
const projectId = created.match(/\(id: ([^)]+)\)/)?.[1] ?? "";
project = projectId;
await call("get_project", {}, { includes: ["Smoke test bracket", "No successful build yet."] });
await call("list_projects", {}, { includes: ["Smoke test bracket (id: " + projectId + ") · no build yet"] });
await call("create", { revision: 0, file_text: bracket });
await call("build", { summary: "First version" }, { images: 1, includes: ["Build OK → v1", "Bracket ×1: print_down -Z"] });
await call("view", { view_range: [1, 12] }, { excludes: ["since_last"] });
await call("view", { project: undefined }, { error: true, includes: ["project"] });
await call("get_project", {}, { includes: ["Smoke test bracket", "Viewer:", "model.py", "v1"] });
await call("str_replace", { revision: 1, old_str: 'height = param("height", 15.0', new_str: 'height = param("height", 18.0' });
await call("build", { summary: "Taller bracket (18 mm)" }, { images: 1, includes: ["v2", "thinnest wall"] });
await call("build", { summary: "Nothing changed", render: false }, { images: 0, includes: ["No changes since v2"] });
await call("str_replace", { revision: 2, old_str: "fillet(tips", new_str: "fillet(tipz" });
await call("build", { summary: "Broken on purpose" }, { images: 0, includes: ["NameError", "line 46"] });
const brokenDetail = (await rest("GET", `/api/projects/${projectId}`)).json;
check(
    "failed build and last good version survive a fresh read",
    brokenDetail.build?.state === "failed" && brokenDetail.build.error?.type === "NameError" && brokenDetail.latestVersion === 2,
    brokenDetail.build,
);
await call("undo_edit", { revision: 3 });
await call("str_replace", { revision: 4, old_str: "does-not-exist", new_str: "x" }, { error: true });
await call("list_versions", {}, { includes: ["v2", "v1"] });
await call("list_versions", { before: 2 }, { includes: ["v1"], excludes: ["v2"] });
const timeline = (await rest("GET", `/api/projects/${projectId}/versions?before=2`)).json;
check("timeline pages omit source and build payloads", timeline.length === 1 && timeline[0].seq === 1 && !timeline[0].parts && !timeline[0].files, timeline);
await call("view", { view_range: [1, 1] }, { includes: ["Revision: 4"] });
{
    const exported = await call("export", { format: "3mf" }, { includes: [".3mf", "/api/exports/"] });
    // Fetched at the address this test reaches the server by: the link names the public URL, which may not resolve here.
    const link = /https?:\/\/\S+\/api\/exports\/\S+\.3mf/.exec(exported)?.[0];
    const res = link ? await fetch(new URL(new URL(link).pathname, base)) : null;
    const bytes = res?.ok ? (await res.arrayBuffer()).byteLength : 0;
    const ok = res?.headers.get("content-type") === "model/3mf" && bytes > 1000;
    if (!ok) failures++;
    console.log(`\n── the export link downloads without a session ${ok ? `✓ ${Math.round(bytes / 1024)} KB` : `✗ ${res?.status ?? "no link"}`}`);
    // open_in_slicer answers with Bambu Studio's links for the user to click.
    await call("open_in_slicer", {}, { includes: ["bambustudioopen://http", "bambustudio://open?file=http", "/api/exports/"] });
}

// M2: query and render
await call("query", { code: 'b = parts["Bracket"]\nprint(round(b.volume, 1))\nb.faces().filter_by(GeomType.CYLINDER)' }, { includes: ["Face"] });
await call("query", { code: 'parts["Nope"]' }, { error: true, includes: ["KeyError"] });
await call("render", { views: ["top"], overhangs: true }, { images: 1 });
await call("render", { views: ["front"], section: { axis: "y", offset: 2 } }, { images: 1, includes: ["section y = 2"] });

// M3: links. The user picks the top face and a screw hole's rim in the viewport and copies a link.
const idsText = await call("query", {
    code: 'b = parts["Bracket"]\ntop = b.faces().sort_by(Axis.Z)[-1]\nrim = b.edges().filter_by(GeomType.CIRCLE).sort_by(Axis.X)[-1]\n[[i for i, f in enumerate(b.faces()) if f.wrapped.IsSame(top.wrapped)][0], [i for i, e in enumerate(b.edges()) if e.wrapped.IsSame(rim.wrapped)][0]]',
});
const [topFace, rimEdge] = JSON.parse(idsText.match(/\[\d+, \d+\]/)?.[0] ?? "[0, 0]") as [number, number];
const camera = { position: [90, -120, 90], target: [0, 15, 9], up: [0, 0, 1], fov: 32 };
const linked = await rest("POST", `/api/projects/${projectId}/links`, {
    version: 2,
    entities: [
        { part: "Bracket", kind: "face", id: topFace },
        { part: "Bracket", kind: "edge", id: rimEdge },
    ],
    camera,
});
check("copy link (browser API)", linked.status === 201 && /\/l\/[0-9a-f-]{36}$/.test(linked.json?.url ?? ""), linked.json);
const linkUrl: string = linked.json?.url ?? "";
const described = await rest("POST", `/api/projects/${projectId}/describe`, { version: 2, entities: [{ part: "Bracket", kind: "vertex", id: 0 }] });
check("describe selection", described.status === 200 && described.json?.entities?.[0]?.label?.startsWith("vertex at"), described.json);
const record = await rest("GET", new URL(linkUrl || base).pathname, undefined, { accept: "application/json" });
check("link URL serves the record to JSON clients", record.status === 200 && record.json?.entities?.length === 2, record.json);
await call(
    "resolve_link",
    { url: `Bracket · top face ${linkUrl}` },
    { images: 1, includes: ["top face (planar, +Z", "(the latest version)", "sort_by(Axis.Z)[-1]", "circle Ø6.6 mm"] },
);
await call("resolve_link", { url: "http://localhost:7777/l/zzzzzz" }, { error: true, includes: ["No link"] });

// M3: the user drags the height slider (previews), then releases it: a user version, reported in since_last.
const preview = await rest("POST", `/api/projects/${projectId}/preview`, { overrides: { height: 24 } });
check("slider preview", preview.status === 200 && preview.json?.ok && preview.json?.parts?.[0]?.size?.[2] > 23.9, {
    status: preview.status,
    error: preview.json?.error,
});
const released = await rest("POST", `/api/projects/${projectId}/params`, { name: "height", value: 20 });
check("slider release saves a user version", released.status === 200 && released.json?.version === 3, released.json);
await call("view", { view_range: [12, 13] }, { includes: ["since_last", "set param height 18.0 → 20.0 mm", "→ v3", 'param("height", 20.0'] });
await call("view", { view_range: [12, 12] }, { excludes: ["since_last"] });
// The linked top face moved up with the new height; resolve_link re-matches it.
await call("resolve_link", { url: linkUrl }, { images: 1, includes: ["latest version is v3", "moved +2 mm in Z", "selector (v3)"] });
await call("render", { link: linkUrl }, { images: 1 });

// M3: a code edit in the browser. It must start from the current text, or it is refused.
const working = (await rest("GET", `/api/projects/${projectId}`)).json;
const source = working.files["model.py"] as string;
const edited = source.replace("screw_d = 3.4  # M3 clearance hole", "screw_d = 3.5  # M3 clearance hole, a bit looser");
const draft = await rest("PATCH", `/api/projects/${projectId}/files`, {
    revision: working.revision,
    files: [{ path: "model.py", content: edited, base: source }],
});
const saved = await rest("POST", `/api/projects/${projectId}/build`, { revision: draft.json.revision });
check("draft builds a user version", saved.status === 200 && saved.json?.version === 4, saved.json);
const stale = await rest("PATCH", `/api/projects/${projectId}/files`, {
    revision: draft.json.revision,
    files: [{ path: "model.py", content: source, base: source }],
});
check("stale save is refused (409)", stale.status === 409 && stale.json?.code === "conflict" && stale.json?.conflict?.path === "model.py", stale.json);
await call("list_versions", {}, { includes: ["since_last", "edited model.py line", "+ screw_d = 3.5", "built working revision 6 → v4", "v4 · user"] });

// M3: while the agent has unbuilt edits, the browser says so, and the user's next edit takes over.
await call("changes_since", {}, { includes: ["edited model.py"] });
await call("changes_since", {}, { includes: ["edited model.py"] });
await call("create", { revision: 5, file_text: "stale" }, { error: true, includes: ["Stale revision"] });
await call("undo_edit", { revision: 6 }, { error: true, includes: ["No edits"] });
await call("str_replace", { revision: 6, old_str: "head_d = 6.6", new_str: "head_d = 6.8" });
const midChange = (await rest("GET", `/api/projects/${projectId}`)).json;
check("agent edit shows as mid-change", midChange.agentEdits?.paths?.includes("model.py"), midChange.agentEdits);
const slider = await rest("POST", `/api/projects/${projectId}/params`, { name: "wall", value: 3.6 });
check("a slider mid-change takes over and builds the agent's edits too", slider.status === 200 && slider.json?.version === 5, slider.json);
const unlocked = (await rest("GET", `/api/projects/${projectId}`)).json;
check("taking over clears mid-change", unlocked.agentEdits === null, unlocked.agentEdits);
await call("view", { view_range: [1, 1] }, { includes: ["since_last", "took over editing", "set param wall"] });

// M3: the user reverts in the timeline.
const reverted = await rest("POST", `/api/projects/${projectId}/revert`, { version: 2, revision: unlocked.revision });
check("user revert", reverted.status === 200 && reverted.json?.version === 6, reverted.json);
await call("view", { view_range: [13, 13] }, { includes: ["since_last", "reverted the files to v2 → v6", 'param("height", 18.0'] });

const example = instructions.match(/from infill import check\ncheck\.width\(.*\)/)?.[0];
if (!example) throw new Error("Missing standalone check in MCP instructions");
await start(
    "Smoke test box",
    {
        "model.py": box,
        "checks.py": example + "\n@check('Solid lid')\ndef solid(design):\n    check.equal(len(design.parts['Lid'].solids()), 1)",
    },
    { images: 1, includes: ["Box", "Lid", "2/2 passed"] },
);
await call("compare_versions", {}, { error: true, includes: ["second version"] });
await call("list_checks", {}, { includes: ["Solid lid", "2/2 passed", "Fits shelf"] });
const initial = (await rest("GET", `/api/projects/${project}`)).json;
check("handshake example is visually editable", initial.requirements.items[0].source.expression === example.split("\n")[1]);
await call("str_replace", { revision: 2, old_str: 'param("length", 80.0', new_str: 'param("length", 130.0' });
await call("list_checks", {}, { includes: ["Unbuilt changes in model.py", "v1"] });
const pending = await client.callTool({ name: "list_checks", arguments: { project } });
check(
    "structured check results identify unbuilt files",
    JSON.stringify((pending.structuredContent?.checks as { unbuiltFiles?: string[] })?.unbuiltFiles) === '["model.py"]',
);
await call("get_project", {}, { includes: ["Unbuilt changes in model.py"] });
await call("build", { summary: "Wider box", render: false }, { includes: ["FAIL regression from v1", "1/2 passed", "Review changes:", "?from=1&to=2"] });
await call("compare_versions", { render: true, views: ["iso", "front"] }, { images: 2, includes: ["Regression", "Before · v1", "After · v2", "80 → 130"] });
const compared = await client.callTool({ name: "compare_versions", arguments: { project } });
const delta = compared.structuredContent?.comparison as import("@infill/schemas").Comparison;
check(
    "structured comparison identifies geometry and check regression",
    delta?.checks.some((c) => c.kind === "regression" && c.id === "shelf-width") && delta.parts.some((p) => p.geometry === "changed"),
    delta,
);
await call("compare_versions", { from_version: 2, to_version: 2 }, { error: true, includes: ["different versions"] });
await call("compare_versions", { to_version: 999 }, { error: true, includes: ["No version"] });
await call("list_checks", { version: 1 }, { includes: ["2/2 passed"], excludes: ["Unbuilt"] });
await call("str_replace", { revision: 3, old_str: 'param("length", 130.0', new_str: 'param("length", 80.0' });
await call("build", { summary: "Fits shelf", render: false }, { includes: ["2/2 passed"], excludes: ["regression from"] });
await call("compare_versions", { from_version: 1, to_version: 3 }, { images: 0, includes: ["No tracked changes"], excludes: ["Regression"] });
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

// Assemblies: parts, instances, joints and plates.
await start(
    "Smoke test hinged box",
    { "model.py": hingeBox },
    {
        images: 2,
        includes: [
            "OK with 1 warning",
            "Lid ×1: print_down +Z",
            "Pin ×1 + 1 spare",
            "fits build volume ✓",
            "supports: none",
            'Instances (assembled "',
            "Pin ↔ Box (sliding): radial gap 0.20 mm",
            "swings freely from 0° to 110° ✓; at the start Lid moves toward +Z (up)",
            "Lid ↔ Box (rest): resting ✓",
            "Plate 1 (PLA): ",
            "Pin ×2",
            "Plate 1, every copy in its print orientation",
            "tall but only 3.0 mm wide",
        ],
        excludes: ["PROBLEMS", "older part(shape"],
    },
);
const hingedId = project;
await call("render", { layout: "plates", overhangs: true }, { images: 1, includes: ["plate 1 of 1", "in print orientation", "overhangs in red"] });
await call("render", { layout: "assembled", views: ["iso"], labels: true }, { images: 1, includes: ["assembled"] });
await call("render", { layout: "plates", zoom: 2, views: ["top"] }, { images: 1, includes: ["zoom 2×"] });
await call("render", { plate: 2 }, { error: true, includes: ["no plate 2"] });
await call(
    "query",
    { code: 'print(sorted(instances), assembly.name)\nprint(round(printed["Lid"].bounding_box().min.Z, 3))\nmake_pin().bounding_box().size' },
    { includes: ["['Box', 'Lid', 'Pin']", "0.0", "Vector"] },
);
await call("export", { format: "3mf", plate: 1 }, { includes: ["plate 1", "Pin (spare)", ".3mf"] });
await call("export", { format: "step" }, { includes: ["assembled", ".step"] });
await call("export", { format: "3mf", plate: 3 }, { error: true, includes: ["no plate 3"] });
const hingedMesh = await fetch(`${base}/api/projects/${hingedId}/versions/1/mesh`).then((r) => r.json() as Promise<any>);
check(
    "mesh carries instances and plates",
    hingedMesh.instances?.length === 3 &&
        hingedMesh.plates?.length === 1 &&
        hingedMesh.plates[0].items.length === 4 &&
        hingedMesh.instances[0].matrix.length === 16,
    { instances: hingedMesh.instances?.length, plates: hingedMesh.plates?.map((p: any) => p.items.length) },
);
const hingedDetail = (await rest("GET", `/api/projects/${hingedId}`)).json;
check(
    "versions carry joints and plates",
    hingedDetail.versions?.[0]?.joints?.length === 4 && hingedDetail.versions[0].plates.length === 1,
    hingedDetail.versions?.[0]?.joints,
);
// Flip the hinge axis: the lid now swings into the box. A collision inside the range is a problem, with a hint.
await call("str_replace", { revision: 1, old_str: "Axis((0, AX_Y, AX_Z), (-1, 0, 0))", new_str: "Axis((0, AX_Y, AX_Z), (1, 0, 0))" });
await call(
    "build",
    { summary: "Hinge axis flipped (wrong)", render: false },
    {
        includes: ["PROBLEMS: 1 problem", "Lid collides with Box at 5°", "moves toward -Z (down)", "try range=(0, -110)"],
    },
);
await call("undo_edit", { revision: 2 });
await call("build", { summary: "Hinge axis restored", render: false }, { includes: ["swings freely from 0° to 110°"], excludes: ["PROBLEMS"] });
// Picking another printer for a project rebuilds it, so its plates follow the build volume.
const startProfile = (await rest("GET", `/api/projects/${hingedId}`)).json.profile;
const otherPrinter = startProfile.printer.id === "bambu-a1-mini" ? "bambu-p1s" : "bambu-a1-mini";
await rest("PUT", `/api/projects/${hingedId}/profile`, { printerId: otherPrinter, materialId: startProfile.material.id });
let rebuilt: any = null;
for (let i = 0; i < 60 && !rebuilt; i++) {
    await new Promise((r) => setTimeout(r, 500));
    rebuilt = (await rest("GET", `/api/projects/${hingedId}`)).json.versions.find((v: any) => v.summary.startsWith("Rebuilt for"));
}
const rebuiltMesh = rebuilt ? await fetch(`${base}/api/projects/${hingedId}/versions/${rebuilt.seq}/mesh`).then((r) => r.json() as Promise<any>) : null;
const expectedPlate = otherPrinter === "bambu-a1-mini" ? 180 : 256;
check(
    "the worker hears whether the printer's bed moves",
    rebuilt?.profile.printer.movingBed === (otherPrinter === "bambu-a1-mini" ? true : undefined),
    rebuilt?.profile.printer,
);
check("printer change rebuilds the project for its plate", rebuilt?.author === "user" && rebuiltMesh?.plates?.[0]?.size?.[0] === expectedPlate, {
    rebuilt: rebuilt?.summary,
    plate: rebuiltMesh?.plates?.[0]?.size,
});
await call("list_versions", {}, { includes: ["since_last", "changed the printer profile", "rebuilt the project for"] });
await call("get_printer_profile", {}, { includes: [otherPrinter === "bambu-a1-mini" ? "Bambu Lab A1 mini" : "Bambu Lab P1S"] });

// Print settings: the agent sets them, the project is rebuilt with them, and the export has them.
await start("Smoke test print settings", { "model.py": bracket });
await call("get_printer_profile", {}, { includes: ["Print settings: Standard", "- fine (0.12 mm", "- strong (0.20 mm"] });
await call(
    "set_print_settings",
    { quality: "fine", walls: 3, wall_type: "arachne" },
    { images: 0, includes: ["Fine · 3 walls · Arachne walls", "Rebuilt → v2"] },
);
await call("set_print_settings", { quality: "fine", walls: 3, wall_type: "arachne" }, { includes: ["already", "Nothing changed"] });
await call("export", { format: "3mf" }, { includes: ["Exported v2", "3 walls, Arachne walls"], excludes: ["The project is now set to"] });
await call("export", { format: "3mf", version: 1 }, { includes: ["Exported v1"], excludes: ["3 walls"] });
await call("compare_versions", { from_version: 1, to_version: 2 }, { includes: ["Print settings", "Standard", "Fine · 3 walls · Arachne walls"] });
await call("set_print_settings", { quality: "fine", walls: 0 }, { error: true });
await call("set_print_settings", { quality: "fine", infill_pattern: "spaghetti" }, { error: true });
// What isn't named goes back to the preset's own value; with unbuilt edits the next build uses the settings.
await call("str_replace", { revision: 1, old_str: 'height = param("height", 15.0', new_str: 'height = param("height", 15.5' });
await call("set_print_settings", { quality: "standard" }, { includes: ["Print settings: Standard →", "The next build uses them"], excludes: ["Rebuilt"] });
await call("export", { format: "3mf" }, { includes: ["Exported v2", "3 walls", "The project is now set to"] });
await call("undo_edit", { revision: 2 });
await call("build", { summary: "Back to standard", render: false }, { includes: ["v3", "prints Standard (0.20 mm Standard)"] });

// Print estimates: with numbers where the worker has a slicer (the x86-64 worker images), else saying it has none.
const comparison = { version: 3, compare: [{ quality: "strong" }, { walls: 4, infill_pattern: "gyroid" }] };
const estimated = await call("estimate_print", comparison, {
    includes: ["v3, plate 1, on the", "- Standard (as built): ", "- Strong: ", "- Standard · 4 walls · Gyroid infill: "],
});
const sliced = !estimated.includes("no slicer");
check(
    "the estimate has numbers, or says why not",
    !sliced || /as built\): about \d+ min, [\d.]+ g\n- Strong: about .* g \([+−]\d+ min, \+[\d.]+ g\)/.test(estimated),
    estimated,
);
await call("estimate_print", { plate: 9 }, { error: true });
await call("estimate_print", { compare: [{ quality: "strong", walls: 0 }] }, { error: true });

// An infill pattern goes into the file too, but not at 100%, where there is none to pick.
await call(
    "set_print_settings",
    { quality: "standard", infill: 30, infill_pattern: "gyroid" },
    { includes: ["Standard · 30% infill · Gyroid infill", "Rebuilt → v4"] },
);
await call("export", { format: "3mf" }, { includes: ["Exported v4", "30% infill, Gyroid infill"] });
await call(
    "set_print_settings",
    { quality: "standard", infill: 100, infill_pattern: "gyroid" },
    { includes: ["Standard · 100% infill →"], excludes: ["100% infill · Gyroid"] },
);

// A printer too small for a part: the rebuild flags it, the agent hears so, and exports say what they leave off.
const trayModel = `from build123d import *
import infill

def model():
    tray = infill.Part("Tray", Box(200, 120, 20, align=(Align.CENTER, Align.CENTER, Align.MIN)), print_down="-Z")
    peg = infill.Part("Peg", Box(20, 20, 20, align=(Align.CENTER, Align.CENTER, Align.MIN)).moved(Location((150, 0, 0))), print_down="-Z")
    return infill.Assembly("Tray and peg", [tray, peg])
`;
await start("Smoke test tray", { "model.py": trayModel }, { includes: ["Tray", "Peg"] });
const trayId = project;
/** Switches the project's printer and waits for the rebuild; the latest version. */
async function switchPrinter(id: string, printerId: string): Promise<any> {
    const before = (await rest("GET", `/api/projects/${id}`)).json;
    if (before.profile.printer.id === printerId) return before.versions[0];
    await rest("PUT", `/api/projects/${id}/profile`, { printerId, materialId: before.profile.material.id });
    for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const latest = (await rest("GET", `/api/projects/${id}`)).json.versions[0];
        if (latest.seq > before.versions[0].seq) return latest;
    }
    return null;
}
// It fits a 256 mm bed; whatever the default printer is, start from one.
await switchPrinter(trayId, "bambu-p1s");
await call("list_versions", {});
const small = await switchPrinter(trayId, "bambu-a1-mini");
check(
    "a part too big for the new printer is a problem of the rebuild",
    small?.problems?.some((p: string) => p.startsWith("Tray:") && p.includes("doesn't fit")) ?? false,
    small?.problems,
);
await call("list_versions", {}, { includes: ["rebuilt the project for Bambu Lab A1 mini", "PROBLEMS:", "Tray: 200.0 × 120.0 × 20.0 mm"] });
await call("export", { format: "3mf" }, { includes: ["(Peg)", "NOT on the plate: Tray, too big for the Bambu Lab A1 mini's build volume"] });
const leftOff = await rest("POST", `/api/projects/${trayId}/exports`, { format: "stl" });
check("the browser's export names the part it left off", leftOff.status === 201 && leftOff.json.tooBig?.join() === "Tray", leftOff.json);
const assembled = await rest("POST", `/api/projects/${trayId}/exports`, { format: "step" });
check("…and the assembled STEP leaves nothing off", assembled.status === 201 && assembled.json.tooBig?.length === 0, assembled.json);

// The converted sliding-lid example: a flat fit, judged against clearance("sliding").
await start(
    "Smoke test sliding lid",
    { "model.py": slideBox },
    {
        images: 1,
        includes: ["Lid ↔ Box (sliding): flat gap 0.20 mm (sliding expects 0.20 ✓)", "OK ·"],
    },
);

// A reference part: the sensor the cradle is for. It is in the assembly, its joints and the picture, and in nothing
// about printing: no print checks, no plate, no export, and the design checks measure the cradle alone.
{
    await start(
        "Smoke test sensor cradle",
        {
            "model.py": sensorCradle,
            // The sensor stands 25 mm tall in a 13 mm cradle.
            "checks.py": 'from infill import check\ncheck.height(max=15, description="Stays low", key="low")\ncheck.no_supports(key="supports")\n',
        },
        {
            images: 1,
            includes: [
                "OK · 1 part, 1 reference part, 2 instances, 2 joints, 1 plate",
                "Checks (v1) · 2/2 passed",
                "Reference parts (not printed",
                "- Sensor ×1: 60 × 60 × 22 mm as modeled",
                "- Sensor (reference) at",
                "Sensor ↔ Cradle (loose): radial gap 0.30 mm",
                "- Plate 1 (PLA): Cradle",
                "Warnings: none",
            ],
            excludes: ["Sensor ×1: print_down"],
        },
    );
    await call("get_project", {}, { includes: ["Cradle ×1: print_down -Z", "Reference parts (not printed", "- Sensor ×1"] });
    const detail = (await rest("GET", `/api/projects/${project}`)).json;
    const v1 = detail.versions?.[0];
    check(
        "the version's parts say their kind, and only the printed one has print facts",
        v1?.parts.map((p: { name: string; kind: string }) => p.name + ":" + p.kind).join() === "Cradle:printed,Sensor:reference" &&
            v1.parts[0].printDown === "-Z" &&
            v1.parts[1].printDown === undefined &&
            v1.parts[1].count === 1,
        v1?.parts,
    );
    const mesh = (await rest("GET", `/api/projects/${project}/versions/1/mesh`)).json;
    check(
        "its mesh is marked, and on no plate",
        mesh?.parts.find((p: { name: string }) => p.name === "Sensor")?.kind === "reference" &&
            mesh.parts.find((p: { name: string }) => p.name === "Cradle")?.kind === undefined &&
            mesh.plates.every((p: { items: { part: string }[] }) => p.items.every((it) => it.part === "Cradle")),
        mesh?.plates,
    );
    await call(
        "query",
        { code: "sorted(parts), sorted(instances), sorted(printed)" },
        { includes: ["(['Cradle', 'Sensor'], ['Cradle', 'Sensor'], ['Cradle'])"] },
    );
    await call("export", { format: "step" }, { includes: ["assembled (Cradle)", "Not exported (reference part): Sensor"] });
    await call("open_in_slicer", {}, { includes: ["Not exported (reference part): Sensor"] });
    await call("export", { format: "stl", parts: ["Sensor"] }, { error: true, includes: ["reference parts aren't printed"] });
    await call("render", { views: ["iso", "front"], section: { axis: "x", offset: 0 }, labels: true }, { images: 1 });
    // A cup too tight for the sensor: the overlap is a problem, as between two printed parts.
    await call("str_replace", { revision: 2, old_str: "inner_r = puck_d / 2 + gap", new_str: "inner_r = puck_d / 2 - 0.5" });
    await call(
        "build",
        { summary: "Cup too tight" },
        { images: 1, includes: ["PROBLEMS", "Sensor is a reference part: Cradle has to make room for it", "the parts overlap by"] },
    );
    // The sensor as a printed part instead: the comparison says it joined the print.
    await call("undo_edit", { revision: 3 });
    await call("str_replace", { revision: 4, old_str: 'infill.ReferencePart("Sensor", sensor_shape())', new_str: 'infill.Part("Sensor", sensor_shape())' });
    await call(
        "build",
        { summary: "Print the sensor too", render: false },
        { includes: ["2 parts, 2 instances", "Sensor · Modified · Kind reference → printed", "FAIL"] },
    );

    // Only the thing to design around, before anything is designed: it builds, a check that names it measures it, and
    // there is nothing to export.
    const onPlate = "on_plate = (Align.CENTER, Align.CENTER, Align.MIN)";
    const shelfOnly = `from build123d import *\nimport infill\n\ndef model():\n    return infill.ReferencePart("Shelf", Box(300, 200, 18))\n`;
    await start(
        "Smoke test shelf",
        { "model.py": shelfOnly, "checks.py": 'from infill import check\ncheck.height("Shelf", max=20, key="shelf")\n' },
        { images: 1, includes: ["OK · 0 parts, 1 reference part, 1 instance", "Parts: none", "Checks (v1) · 1/1 passed"] },
    );
    await call("export", { format: "step" }, { error: true, includes: ["only reference parts"] });
    // A tray on it, and a wall beside it that is turned. The added wall is named for what it is, and a turned reference
    // part is no reason to show the plate: the tray prints as modeled.
    const trayOnShelf = `from build123d import *
import infill
${onPlate}

def model():
    shelf = infill.ReferencePart("Shelf", Box(300, 200, 18))
    wall = infill.ReferencePart("Wall", Box(200, 10, 100, align=on_plate))
    tray = infill.Part("Tray", Pos(0, 0, 9) * Box(60, 40, 3, align=on_plate))
    return infill.Assembly("Tray on a shelf", [shelf, tray, wall.at(Pos(-155, 0, 9) * Rot(0, 0, 90))],
                           joints=[infill.Joint(tray, shelf, "rest")])
`;
    await call("create", { revision: 2, file_text: trayOnShelf });
    await call(
        "build",
        { summary: "A tray on the shelf" },
        {
            images: 1,
            includes: [
                "OK · 1 part, 2 reference parts",
                "- Wall (reference) at (-155, 0, 9), rotated (0, 0, 90)°",
                "Wall · Added · Copies 0 → 1 · Kind — → reference",
            ],
            excludes: ["Plate 1, every copy", "Tray · Added · Copies 0 → 1 · Kind"],
        },
    );
}

// Deleting is browser-only: the agent has no tool for it, and can't keep using a deleted project.
check(
    "no delete tool for the agent",
    !tools.some((t) => /delete|remove/i.test(t.name)),
    tools.map((t) => t.name),
);
// A script without model() is refused; the project exists anyway, to be deleted.
await start("Smoke test delete me", { "model.py": "from build123d import *\n\nbody = Box(10, 10, 10)\n" }, { includes: ["NoModelError", "Define model()"] });
const doomedId = project;
const deleted = await rest("DELETE", `/api/projects/${doomedId}`);
check("DELETE /api/projects/:id is 204", deleted.status === 204 && deleted.json === null, deleted);
const again = await rest("DELETE", `/api/projects/${doomedId}`);
check("deleting it again is a 404", again.status === 404 && again.json?.code === "not_found", again);
check("deleted project is gone from list_projects", !(await call("list_projects", {})).includes(doomedId));
await call("build", { project: doomedId, summary: "After delete" }, { error: true, includes: ["No project"] });
const gone = await rest("GET", `/api/projects/${doomedId}`);
check("its detail endpoint is gone (404)", gone.status === 404, gone);

// The same server for a 2026-07-28 client: no initialize handshake, a fresh server per request.
const modern = await connect({ pin: "2026-07-28" });
check("2026-07-28 negotiated", modern.getNegotiatedProtocolVersion() === "2026-07-28", modern.getNegotiatedProtocolVersion() ?? "none");
check("instructions reach a 2026-07-28 client", modern.getInstructions() === instructions);
const modernTools = (await modern.listTools()).tools.map((t) => t.name);
check("the same tools for a 2026-07-28 client", modernTools.join() === tools.map((t) => t.name).join(), modernTools);
await call("list_projects", {}, { includes: ["Smoke test bracket"] }, modern);
await call("get_project", { project: projectId }, { includes: ["Smoke test bracket", "Viewer:", "model.py"] }, modern);
await call("view", { project: projectId, view_range: [1, 3] }, {}, modern);
await call("render", { project: projectId, views: ["iso"] }, { images: 1 }, modern);
await modern.close();

await client.close();
console.log(`\n${imageCount} image(s)${imageDir ? ` saved to ${imageDir}` : ""}`);
console.log(failures ? `${failures} unexpected result(s)` : "All calls behaved as expected.");
process.exit(failures ? 1 : 0);
