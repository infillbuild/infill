import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { pathToFileURL } from "node:url";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { NodeRequest, sendNodeResponse } from "srvx/node";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { config } from "./config.ts";
import { events } from "./events.ts";
import { GeometryWorker } from "./geometry.ts";
import { createMcpServer } from "./mcp.ts";
import { AgentRenderer } from "./renderer.ts";
import { EntityRefSchema, MATERIALS, PRINTERS, profileKey } from "@infill/schemas";
import { migrateLegacyData } from "./migrate.ts";
import { Store } from "./store.ts";
import { ConflictError, LockedError, UserFacingError, Workspace } from "./workspace.ts";

const migrated = migrateLegacyData();
if (migrated) console.log(`  ${migrated}`);
const store = new Store(config.dbPath);
const geometry = new GeometryWorker();
const workspace = new Workspace(store, geometry);
const renderer = new AgentRenderer();

const app = Fastify({ logger: { level: process.env.INFILL_LOG ?? "warn" }, bodyLimit: 20 * 1024 * 1024 });

// In development Vite serves the web app (and the agent's render page) from source on this port, with HMR.
// TanStack Start's request handler, installed into Vite's middleware stack, renders the pages.
// HMR's WebSocket gets a port of its own, derived from ours, so two dev servers don't share Vite's default one.
const vite = config.dev
    ? await (
          await import("vite")
      ).createServer({
          root: config.webRoot,
          configFile: path.join(config.webRoot, "vite.config.ts"),
          server: { middlewareMode: true, hmr: { port: config.port + 10000 } },
          appType: "custom",
      })
    : null;

// In production the built Start server renders the pages and the client build is served as static files.
const startServer =
    !vite && fs.existsSync(config.webServerEntry)
        ? ((await import(pathToFileURL(config.webServerEntry).href)) as { default: { fetch: (req: Request) => Promise<Response> } }).default
        : null;

/** Renders a page of the web app: through Vite in development, the Start build otherwise. */
async function servePage(req: FastifyRequest, reply: FastifyReply) {
    reply.hijack();
    if (vite) {
        vite.middlewares(req.raw, reply.raw, () => {
            reply.raw.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "Not found" }));
        });
        return;
    }
    const res = await startServer!.fetch(new NodeRequest({ req: req.raw, res: reply.raw }));
    await sendNodeResponse(reply.raw, res);
}

// ---------------------------------------------------------------------------
// Local-only guard: reject requests whose Host or Origin isn't this machine
// (protects the MCP endpoint and API against DNS rebinding).
// ---------------------------------------------------------------------------

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

app.addHook("onRequest", async (req, reply) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (!LOCAL_HOSTS.has(host)) return reply.code(403).send({ error: `Forbidden host "${host}"` });
    const origin = req.headers.origin;
    if (origin) {
        let ok = false;
        try {
            ok = LOCAL_HOSTS.has(new URL(origin).hostname);
        } catch {
            ok = false;
        }
        if (!ok) return reply.code(403).send({ error: `Forbidden origin "${origin}"` });
    }
});

app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ConflictError) return reply.code(409).send({ error: err.message, conflict: { path: err.path, current: err.current } });
    if (err instanceof LockedError) return reply.code(423).send({ error: err.message, locked: true });
    if (err instanceof UserFacingError) return reply.code(400).send({ error: err.message });
    if (err instanceof z.ZodError)
        return reply.code(400).send({ error: `Bad request: ${err.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` });
    app.log.error(err);
    return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
});

// ---------------------------------------------------------------------------
// MCP (Streamable HTTP, one McpServer per session)
// ---------------------------------------------------------------------------

const mcpSessions = new Map<string, StreamableHTTPServerTransport>();

app.post("/mcp", async (req, reply) => {
    const sid = req.headers["mcp-session-id"];
    let transport = typeof sid === "string" ? mcpSessions.get(sid) : undefined;
    if (!transport) {
        if (typeof sid === "string") {
            return reply.code(404).send({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found. Reinitialize." }, id: null });
        }
        if (!isInitializeRequest(req.body)) {
            return reply.code(400).send({ jsonrpc: "2.0", error: { code: -32000, message: "Bad request: expected initialize" }, id: null });
        }
        const t = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
                mcpSessions.set(id, t);
            },
        });
        t.onclose = () => {
            if (t.sessionId) mcpSessions.delete(t.sessionId);
        };
        await createMcpServer(workspace, renderer).connect(t);
        transport = t;
    }
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
});

async function mcpSessionRequest(req: FastifyRequest, reply: FastifyReply) {
    const sid = req.headers["mcp-session-id"];
    const transport = typeof sid === "string" ? mcpSessions.get(sid) : undefined;
    if (!transport) return reply.code(404).send({ error: "Session not found" });
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw);
}
app.get("/mcp", mcpSessionRequest);
app.delete("/mcp", mcpSessionRequest);

// ---------------------------------------------------------------------------
// Browser API
// ---------------------------------------------------------------------------

type ProjectParams = { Params: { id: string } };

app.get("/api/state", async () => {
    const projects = workspace.listProjectItems();
    // The project the agent works on, shown in the browser (which never follows it on its own).
    const focused = workspace.focusedProject();
    return {
        agentProjectId: focused && projects.some((p) => p.id === focused) ? focused : null,
        projects,
        mcpUrl: `${config.publicUrl}/mcp`,
        slicerApp: config.slicerApp,
    };
});

app.get<ProjectParams>("/api/projects/:id", async (req) => workspace.detail(req.params.id));

app.patch<ProjectParams>("/api/projects/:id", async (req) => {
    const body = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    return { ok: true, project: workspace.renameProject(workspace.resolveProject(req.params.id).id, body.name) };
});

app.delete<ProjectParams>("/api/projects/:id", async (req) => {
    const project = await workspace.deleteProject(req.params.id);
    return { ok: true, deleted: project.id };
});

app.get("/api/profile", async () => ({ profile: workspace.profile(), printers: PRINTERS, materials: MATERIALS }));

app.put<{ Body: { printerId: string; materialId: string; projectId?: string } }>("/api/profile", async (req) => {
    const before = profileKey(workspace.profile());
    const profile = workspace.setProfile(req.body.printerId, req.body.materialId);
    // The open project follows the selection: its plates and clearances depend on it. The build reports through events.
    if (req.body.projectId && profileKey(profile) !== before) {
        workspace.rebuildForProfile(req.body.projectId).catch((err) => console.warn("[profile] rebuild failed:", err instanceof Error ? err.message : err));
    }
    return { profile };
});

app.get<{ Params: { id: string; seq: string } }>("/api/projects/:id/versions/:seq/mesh", async (req, reply) => {
    const data = workspace.meshJson(req.params.id, Number(req.params.seq));
    if (!data) return reply.code(404).send({ error: "No mesh for that version" });
    return reply.header("content-type", "application/json").header("cache-control", "public, max-age=31536000, immutable").send(data);
});

app.get<ProjectParams & { Querystring: { format?: string; version?: string; plate?: string } }>("/api/projects/:id/download", async (req, reply) => {
    const format = (req.query.format ?? "3mf") as "3mf" | "stl" | "step";
    if (!["3mf", "stl", "step"].includes(format)) throw new UserFacingError(`Unsupported format ${format}`);
    const plate = req.query.plate ? Number(req.query.plate) : undefined;
    const out = await workspace.export(req.params.id, format, req.query.version ? Number(req.query.version) : undefined, undefined, plate);
    return reply
        .header("content-type", "application/octet-stream")
        .header("content-disposition", `attachment; filename="${path.basename(out.path)}"`)
        .send(fs.createReadStream(out.path));
});

app.post<ProjectParams & { Body: { version?: number; plate?: number } }>("/api/projects/:id/open-in-slicer", async (req) => {
    const plate = req.body?.plate;
    events.activity(req.params.id, "open_in_slicer", `${config.slicerApp}${plate ? `, plate ${plate}` : ""} (from browser)`);
    const out = await workspace.openInSlicer(req.params.id, req.body?.version, undefined, plate);
    return { ok: true, path: out.path, version: out.version, plate: out.plate, plates: out.plates };
});

// -- human edits: parameters, code, reverts ---------------------------------------

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
const CameraSchema = z.object({ position: Vec3, target: Vec3, up: Vec3, fov: z.number().min(1).max(170) });
const ParamValue = z.union([z.number(), z.string(), z.boolean()]);

/** Live slider preview: a temporary build with overrides. Returns the mesh; nothing is saved. */
app.post<ProjectParams>("/api/projects/:id/preview", async (req) => {
    const body = z.object({ overrides: z.record(z.string(), ParamValue) }).parse(req.body);
    const result = await workspace.preview(workspace.resolveProject(req.params.id).id, body.overrides);
    return { ok: result.ok, mesh: result.mesh, parts: result.parts, error: result.error, durationMs: result.durationMs };
});

/** Slider release: rewrite the param() default in the code and build a user version. */
app.post<ProjectParams>("/api/projects/:id/params", async (req) => {
    const body = z.object({ name: z.string().min(1), value: ParamValue }).parse(req.body);
    const projectId = workspace.resolveProject(req.params.id).id;
    const outcome = await workspace.setParam(projectId, body.name, body.value);
    return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
});

/** Code saved in the browser editor. 409 when a file changed underneath, 423 while the agent is mid-change. */
app.put<ProjectParams>("/api/projects/:id/files", async (req) => {
    const body = z
        .object({
            files: z.array(z.object({ path: z.string(), content: z.string(), base: z.string().nullable() })).min(1),
            force: z.boolean().optional(),
        })
        .parse(req.body);
    const projectId = workspace.resolveProject(req.params.id).id;
    const outcome = await workspace.saveFiles(projectId, body.files, body.force);
    return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
});

app.post<ProjectParams>("/api/projects/:id/takeover", async (req) => {
    workspace.takeOver(workspace.resolveProject(req.params.id).id);
    return { ok: true };
});

app.post<ProjectParams>("/api/projects/:id/revert", async (req) => {
    const body = z.object({ version: z.number().int().positive() }).parse(req.body);
    const outcome = await workspace.revert(workspace.resolveProject(req.params.id).id, body.version, "user");
    return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, error: outcome.result.error };
});

// -- picking and links ---------------------------------------------------------------

const EntitiesBody = z.object({ version: z.number().int().positive(), entities: z.array(EntityRefSchema).min(1).max(50) });

/** Descriptions of the current selection, for the selection panel. */
app.post<ProjectParams>("/api/projects/:id/describe", async (req) => {
    const body = EntitiesBody.parse(req.body);
    return { entities: await workspace.describe(workspace.resolveProject(req.params.id).id, body.version, body.entities) };
});

/** Copy link: store an immutable link record and return the text for the clipboard. */
app.post<ProjectParams>("/api/projects/:id/links", async (req) => {
    const body = EntitiesBody.extend({ camera: CameraSchema.nullable().optional() }).parse(req.body);
    const link = await workspace.createLink(workspace.resolveProject(req.params.id).id, body.version, body.entities, body.camera ?? null);
    return { link, text: `${link.label} ${link.url}` };
});

app.get<{ Params: { id: string } }>("/api/links/:id", async (req) => workspace.link(req.params.id));

/** The link URL itself: the app (which highlights the entities) for browsers, the record for JSON clients. */
app.get<{ Params: { id: string } }>("/l/:id", async (req, reply) => {
    // The app says itself when a link doesn't exist.
    const wantsHtml = (req.headers.accept ?? "").includes("text/html");
    if (wantsHtml && (vite || startServer)) return servePage(req, reply);
    return workspace.link(req.params.id);
});

// ---------------------------------------------------------------------------
// Live events
// ---------------------------------------------------------------------------

await app.register(websocket);
app.get("/ws", { websocket: true }, (socket) => {
    socket.send(JSON.stringify({ type: "hello", agentProjectId: workspace.focusedProject() }));
    const unsubscribe = events.subscribe((event) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    });
    socket.on("close", unsubscribe);
});

// ---------------------------------------------------------------------------
// Web app: from Vite in development, otherwise the build.
// ---------------------------------------------------------------------------

if (vite) {
    app.setNotFoundHandler((req, reply) => {
        if (req.url.startsWith("/api/") || req.url.startsWith("/mcp")) return reply.code(404).send({ error: "Not found" });
        return servePage(req, reply);
    });
} else if (startServer) {
    // Hashed build assets are immutable; the pages themselves come from the Start server.
    await app.register(fastifyStatic, {
        root: config.webClientDir,
        wildcard: false,
        setHeaders: (reply, file) => {
            if (file.includes(`${path.sep}assets${path.sep}`)) reply.header("cache-control", "public, max-age=31536000, immutable");
        },
    });
    app.setNotFoundHandler((req, reply) => {
        const pathname = req.url.split("?")[0] ?? "";
        const isPageRoute = !pathname.startsWith("/api/") && !pathname.startsWith("/mcp") && !/\.[a-z0-9]+$/i.test(pathname);
        if (req.method === "GET" && isPageRoute) return servePage(req, reply);
        return reply.code(404).send({ error: "Not found" });
    });
}

// ---------------------------------------------------------------------------

await app.listen({ port: config.port, host: config.host });
console.log(`
  Infill is running at ${config.publicUrl}

  Connect Claude Code:
    claude mcp add --transport http infill ${config.publicUrl}/mcp

  Data: ${config.dataDir}
`);

geometry
    .warmUp()
    .then(() => console.log("  Geometry worker ready."))
    .catch((err) => console.error("  Geometry worker failed to start:", err.message));

const shutdown = async () => {
    geometry.stop();
    await renderer.close();
    await vite?.close();
    await app.close();
    process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
