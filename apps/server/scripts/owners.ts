// Owners test: a user sees only their own projects, through the browser API, MCP and live events, and a database from
// before owners migrates to the built-in local user. Runs the whole server in-process with sign-in required, against
// a temporary data folder (nothing on the network, no test-only routes).
//   npx tsx apps/server/scripts/owners.ts
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "infill-owners-"));
process.env.INFILL_HOME = home;
process.env.INFILL_SIGN_IN = "1";

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ""): void {
    if (!ok) failures++;
    console.log(`── ${label} ${ok ? "✓" : `✗ ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
}

// -- a database from before owners -----------------------------------------------------

const LEGACY = "legacy-bracket-ab12";
const legacyFiles = { "model.py": "from build123d import *\nimport infill\n\ndef model():\n    return infill.Part('Body', Box(10, 10, 10))\n" };
{
    const db = new DatabaseSync(path.join(home, "infill.db"));
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE files (project_id TEXT NOT NULL, path TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY (project_id, path));
      CREATE TABLE versions (project_id TEXT NOT NULL, seq INTEGER NOT NULL, author TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL,
        files TEXT NOT NULL, overrides TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY (project_id, seq));
      CREATE TABLE meshes (project_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (project_id, seq));
      CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE links (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, seq INTEGER NOT NULL, created_at TEXT NOT NULL, label TEXT NOT NULL,
        entities TEXT NOT NULL, camera TEXT);
      CREATE TABLE changes (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
    `);
    const at = "2026-10-01T12:00:00.000Z";
    db.prepare(`INSERT INTO projects VALUES (?, ?, ?, ?)`).run(LEGACY, "Legacy bracket", at, at);
    db.prepare(`INSERT INTO files VALUES (?, ?, ?)`).run(LEGACY, "model.py", legacyFiles["model.py"]);
    const result = JSON.stringify({ parts: [], params: [], warnings: [], profile: null });
    db.prepare(`INSERT INTO versions VALUES (?, 1, 'agent', 'Initial model', ?, ?, '{}', ?)`).run(LEGACY, at, JSON.stringify(legacyFiles), result);
    db.prepare(`INSERT INTO meshes VALUES (?, 1, '{}')`).run(LEGACY);
    db.prepare(`INSERT INTO links VALUES ('legacy1', ?, 1, ?, 'Body · top face', '[]', NULL)`).run(LEGACY, at);
    db.prepare(`INSERT INTO changes (project_id, at, kind, text) VALUES (?, ?, 'param', 'set param wall 2.0 → 2.4 mm')`).run(LEGACY, at);
    for (const [key, value] of [
        ["printer", "bambu-x1c"],
        ["material", "petg"],
        [`edit:${LEGACY}`, JSON.stringify({ by: "agent", at })],
        [`seen:${LEGACY}`, "1"],
        ["seen:gone-0000", "1"], // a project that no longer exists
        ["focusedProject", LEGACY],
    ]) {
        db.prepare(`INSERT INTO state VALUES (?, ?)`).run(key, value);
    }
    db.close();
}

const { createApp } = await import("../src/app.ts");
const { createMcpServer } = await import("../src/mcp.ts");
const { events } = await import("../src/events.ts");
const infill = await createApp({ web: false });
const { app, workspace, auth, localUser } = infill;

// -- the migration --------------------------------------------------------------------

{
    const db = new DatabaseSync(path.join(home, "infill.db"), { readOnly: true });
    const one = <T>(sql: string, ...args: (string | number)[]) => db.prepare(sql).get(...args) as T | undefined;
    const applied = (db.prepare(`SELECT name FROM kysely_migration ORDER BY name`).all() as { name: string }[]).map((r) => r.name);
    check("both migrations are recorded", applied.join() === "0001_initial,0002_owners", applied);
    check("the state table is gone", !one(`SELECT name FROM sqlite_master WHERE name = 'state'`));
    const project = one<{ owner_id: string; last_edit_by: string; last_edit_user_id: string }>(`SELECT * FROM projects WHERE id = ?`, LEGACY);
    check("the project belongs to the local user", project?.owner_id === localUser.id, project);
    check("the edit lock moved onto the project", project?.last_edit_by === "agent" && project.last_edit_user_id === localUser.id, project);
    const settings = one<{ printer: string; material: string }>(`SELECT * FROM user_settings WHERE user_id = ?`, localUser.id);
    check("the printer moved to the local user's settings", settings?.printer === "bambu-x1c" && settings.material === "petg", settings);
    const cursors = db.prepare(`SELECT * FROM agent_cursors`).all() as { user_id: string; project_id: string; change_id: number }[];
    check(
        "the since_last cursor moved, the orphan didn't",
        cursors.length === 1 && cursors[0]!.user_id === localUser.id && cursors[0]!.project_id === LEGACY && cursors[0]!.change_id === 1,
        cursors,
    );
    check("changes belong to the local user", one<{ n: number }>(`SELECT COUNT(*) AS n FROM changes WHERE user_id = ?`, localUser.id)?.n === 1);
    db.close();
    check(
        "the local user lists it",
        (await workspace.listProjects(localUser)).some((p) => p.id === LEGACY),
    );
    check("the local user's profile is the migrated one", (await workspace.profile(localUser)).printer.id === "bambu-x1c");
}

// -- two users -------------------------------------------------------------------------

async function signUp(name: string): Promise<{ id: string; cookie: string }> {
    const password = randomBytes(12).toString("base64url");
    const res = await auth.api.signUpEmail({ body: { email: `${name.toLowerCase()}@example.test`, password, name }, asResponse: true });
    const body = (await res.json()) as { user: { id: string } };
    const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
    return { id: body.user.id, cookie };
}

const alice = await signUp("Alice");
const bob = await signUp("Bob");
const aliceUser = { id: alice.id };
const bobUser = { id: bob.id };

const heard = { alice: 0, bob: 0 };
events.subscribe(alice.id, () => heard.alice++);
events.subscribe(bob.id, () => heard.bob++);

const project = await workspace.createProject(aliceUser, "Alice bracket");
const built = await workspace.build(aliceUser, project.id, "Starter model", "agent");
check("Alice's project builds", built.result.ok && built.version?.seq === 1, built.result.error);
check("new project ids can't be guessed", /-[a-z2-9]{10}$/.test(project.id), project.id);
const part = built.result.parts[0]?.name ?? "";
const link = await workspace.createLink(aliceUser, project.id, 1, [{ part, kind: "face", id: 0 }], null);

type Inject = { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; url: string; payload?: unknown };
const as = (cookie: string | null, r: Inject) =>
    app.inject({ method: r.method, url: r.url, payload: r.payload as never, headers: { ...(cookie ? { cookie } : {}), accept: "application/json" } });

const bobs = (await as(bob.cookie, { method: "GET", url: "/api/projects" })).json() as { id: string }[];
check("Bob's project list is empty", bobs.length === 0, bobs);
const alices = (await as(alice.cookie, { method: "GET", url: "/api/projects" })).json() as { id: string }[];
check(
    "Alice lists only hers (not the local user's)",
    alices.length === 1 && alices[0]!.id === project.id,
    alices.map((p) => p.id),
);
check("Alice can open hers", (await as(alice.cookie, { method: "GET", url: `/api/projects/${project.id}` })).statusCode === 200);
const mesh = await as(alice.cookie, { method: "GET", url: `/api/projects/${project.id}/versions/1/mesh` });
check("meshes are cached privately", mesh.statusCode === 200 && String(mesh.headers["cache-control"]).startsWith("private"), mesh.headers["cache-control"]);

const p = `/api/projects/${project.id}`;
const forBob: Inject[] = [
    { method: "GET", url: p },
    { method: "PATCH", url: p, payload: { name: "Mine now" } },
    { method: "DELETE", url: p },
    { method: "GET", url: `${p}/versions/1/mesh` },
    { method: "GET", url: `${p}/download?format=stl` },
    { method: "POST", url: `${p}/open-in-slicer`, payload: {} },
    { method: "POST", url: `${p}/preview`, payload: { overrides: {} } },
    { method: "POST", url: `${p}/params`, payload: { name: "wall", value: 3 } },
    { method: "PUT", url: `${p}/files`, payload: { files: [{ path: "model.py", content: "x", base: null }], force: true } },
    { method: "POST", url: `${p}/takeover`, payload: {} },
    { method: "POST", url: `${p}/revert`, payload: { version: 1 } },
    { method: "POST", url: `${p}/describe`, payload: { version: 1, entities: [{ part, kind: "face", id: 0 }] } },
    { method: "POST", url: `${p}/links`, payload: { version: 1, entities: [{ part, kind: "face", id: 0 }] } },
    { method: "PUT", url: "/api/profile", payload: { printerId: "bambu-a1", materialId: "pla", projectId: project.id } },
];
/** A 404 problem (RFC 9457) whose detail starts with `detail`. */
const isNotFound = (res: Awaited<ReturnType<typeof as>>, detail: string) => {
    const body = res.json() as { status?: number; code?: string; detail?: string };
    return (
        res.statusCode === 404 &&
        String(res.headers["content-type"]).startsWith("application/problem+json") &&
        body.status === 404 &&
        body.code === "not_found" &&
        String(body.detail).startsWith(detail)
    );
};
for (const r of forBob) {
    const res = await as(bob.cookie, r);
    check(`Bob: ${r.method} ${r.url.replace(project.id, ":alice")}`, isNotFound(res, "No project"), `${res.statusCode} ${res.body}`);
}
for (const url of [`/api/links/${link.id}`, `/l/${link.id}`]) {
    const res = await as(bob.cookie, { method: "GET", url });
    check(`Bob: GET ${url.replace(link.id, ":link")}`, isNotFound(res, "No link"), res.body);
}
check("Alice's project is untouched", (await workspace.detail(project.id)).name === "Alice bracket" && (await workspace.files(project.id))["model.py"] !== "x");
const bobPrinterNow = (await workspace.profile(bobUser)).printer.id;
check("a refused request changed nothing: Bob's printer stays", bobPrinterNow === "bambu-p1s", bobPrinterNow);

for (const url of ["/api/projects", `/api/projects/${project.id}`, "/api/profile"]) {
    const res = await as(null, { method: "GET", url });
    check(`no session: GET ${url.replace(project.id, ":alice")} is 401`, res.statusCode === 401 && res.json().code === "sign_in_required", res.body);
}

// -- API conventions: status codes, problem details, OpenAPI -------------------------------

const created = await as(alice.cookie, { method: "POST", url: `${p}/links`, payload: { version: 1, entities: [{ part, kind: "face", id: 0 }] } });
const createdId = (created.json() as { id?: string }).id;
check("a new link is 201 with its Location", created.statusCode === 201 && created.headers.location === `/api/links/${createdId}`, created.headers);
const takeover = await as(alice.cookie, { method: "POST", url: `${p}/takeover`, payload: {} });
check("takeover is 204 with no body", takeover.statusCode === 204 && takeover.body === "", takeover.statusCode);
const renamed = await as(alice.cookie, { method: "PATCH", url: p, payload: { name: "Alice bracket" } });
check("rename answers the project itself", renamed.statusCode === 200 && renamed.json().id === project.id && !("ok" in renamed.json()), renamed.body);
const invalid = await as(alice.cookie, { method: "PATCH", url: p, payload: { name: "" } });
check("a schema violation is a 400 invalid_request problem", invalid.statusCode === 400 && invalid.json().code === "invalid_request", invalid.body);
const nowhere = await as(alice.cookie, { method: "GET", url: "/api/nothing-here" });
check("an unknown API route is a 404 problem", nowhere.statusCode === 404 && nowhere.json().code === "not_found", nowhere.body);
const doc = (await app.inject({ method: "GET", url: "/api/openapi.json" })).json() as { openapi: string; paths: Record<string, object> };
const documented = Object.keys(doc.paths).toSorted();
const expected = [
    "/api/config",
    "/api/links/{id}",
    "/api/profile",
    "/api/projects",
    "/api/projects/{id}",
    "/api/projects/{id}/describe",
    "/api/projects/{id}/download",
    "/api/projects/{id}/files",
    "/api/projects/{id}/links",
    "/api/projects/{id}/open-in-slicer",
    "/api/projects/{id}/params",
    "/api/projects/{id}/preview",
    "/api/projects/{id}/revert",
    "/api/projects/{id}/takeover",
    "/api/projects/{id}/versions/{seq}/mesh",
];
check("OpenAPI 3.1 lists the browser API and nothing else", doc.openapi.startsWith("3.1") && documented.join() === expected.join(), documented);
const anonymousMcp = await app.inject({
    method: "POST",
    url: "/mcp",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
});
check("with sign-in required, /mcp is refused (MCP clients can't sign in yet)", anonymousMcp.statusCode === 401, anonymousMcp.statusCode);

// -- MCP as Bob and as Alice -------------------------------------------------------------

const noRenders = { render: () => Promise.reject(new Error("no renders in this test")) } as never;
async function mcpAs(user: { id: string }): Promise<Client> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(workspace, noRenders, user).connect(serverSide);
    const client = new Client({ name: "owners-test", version: "0.0.0" });
    await client.connect(clientSide);
    return client;
}
const text = (res: Awaited<ReturnType<Client["callTool"]>>) => (res.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");

const bobMcp = await mcpAs(bobUser);
check("MCP, Bob: list_projects is empty", text(await bobMcp.callTool({ name: "list_projects", arguments: {} })).includes("No projects yet"));
for (const [name, args] of [
    ["get_project", { project: project.id }],
    ["get_project", { project: "Alice bracket" }],
    ["view", { project: project.id }],
    ["build", { project: project.id, summary: "Mine now" }],
] as const) {
    const res = await bobMcp.callTool({ name, arguments: args });
    check(`MCP, Bob: ${name} ${JSON.stringify(args).replace(project.id, ":alice")}`, Boolean(res.isError) && text(res).includes("No project"), text(res));
}
const bobLink = await bobMcp.callTool({ name: "resolve_link", arguments: { url: link.url } });
check("MCP, Bob: resolve_link on Alice's link", Boolean(bobLink.isError) && text(bobLink).includes("No link"), text(bobLink));
await bobMcp.close();

const aliceMcp = await mcpAs(aliceUser);
check("MCP, Alice: list_projects has hers", text(await aliceMcp.callTool({ name: "list_projects", arguments: {} })).includes("Alice bracket"));

// -- events and printer changes -------------------------------------------------------------

check("Bob heard none of Alice's events", heard.bob === 0 && heard.alice > 0, heard);
// The first call starts Alice's since_last cursor on her project.
await aliceMcp.callTool({ name: "get_project", arguments: { project: project.id } });
const bobPrinter = await as(bob.cookie, { method: "PUT", url: "/api/profile", payload: { printerId: "bambu-h2d", materialId: "tpu" } });
check("Bob changes his printer", bobPrinter.statusCode === 200, bobPrinter.body);
const alicePrinterNow = (await workspace.profile(aliceUser)).printer.id;
check("Alice's printer stays", alicePrinterNow === "bambu-p1s", alicePrinterNow);
const quiet = text(await aliceMcp.callTool({ name: "get_project", arguments: { project: project.id } }));
check("Alice's agent doesn't hear about Bob's printer", !quiet.includes("since_last"), quiet.split("\n")[0]);
await as(alice.cookie, { method: "PUT", url: "/api/profile", payload: { printerId: "bambu-a1", materialId: "pla" } });
const told = text(await aliceMcp.callTool({ name: "get_project", arguments: { project: project.id } }));
check("…but does hear about her own", told.includes("since_last") && told.includes("Bambu Lab A1"), told.split("\n").slice(0, 2).join(" / "));
await aliceMcp.close();
check("Bob still heard nothing", heard.bob === 1, heard); // his own printer change: profile.changed, to him

await infill.close();

// -- a database the first owners code migrated (PRAGMA user_version 1) -------------------------

{
    const { openDatabase, migrate } = await import("../src/db.ts");
    const file = path.join(home, "first-owners.db");
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE "user" (id TEXT PRIMARY KEY);
      INSERT INTO "user" VALUES ('local-user');
      CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES "user"(id), name TEXT NOT NULL, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, last_edit_by TEXT, last_edit_user_id TEXT, last_edit_at TEXT);
      INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('kept-1', 'local-user', 'Kept', '2026-10-25', '2026-10-25');
      CREATE TABLE user_settings (user_id TEXT PRIMARY KEY, printer TEXT NOT NULL, material TEXT NOT NULL);
      INSERT INTO user_settings VALUES ('local-user', 'bambu-a1', 'pla');
      PRAGMA user_version = 1;
    `);
    raw.close();
    const db = await openDatabase(file);
    await migrate(db, "local-user");
    await db.destroy();
    const check1 = new DatabaseSync(file, { readOnly: true });
    const names = (check1.prepare(`SELECT name FROM kysely_migration ORDER BY name`).all() as { name: string }[]).map((r) => r.name);
    check("first-owners database: both migrations recorded, neither rerun", names.join() === "0001_initial,0002_owners", names);
    check("…no state table comes back", !check1.prepare(`SELECT name FROM sqlite_master WHERE name = 'state'`).get());
    check("…its data is untouched", (check1.prepare(`SELECT name FROM projects`).get() as { name: string }).name === "Kept");
    check1.close();
}

fs.rmSync(home, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nAll owner checks passed.");
process.exit(failures ? 1 : 0);
