import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { requireMcpAuth } from "@better-auth/mcp";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { NodeRequest, sendNodeResponse } from "srvx/node";
import { z } from "zod";
import { EntityRefSchema, MATERIALS, PRINTERS, profileKey } from "@infill/schemas";
import { consentPage, mcpResource, sessionUser, setupAuth, signInPage, type Auth } from "./auth.ts";
import { config } from "./config.ts";
import { events } from "./events.ts";
import { GeometryWorker } from "./geometry.ts";
import { createMcpServer } from "./mcp.ts";
import { migrateLegacyData } from "./migrate.ts";
import { AgentRenderer } from "./renderer.ts";
import { Store } from "./store.ts";
import type { User } from "./users.ts";
import { ConflictError, LockedError, UserFacingError, Workspace } from "./workspace.ts";

declare module "fastify" {
    interface FastifyRequest {
        /** Set by the routes that act for someone; see `caller`. */
        user?: User;
    }
}

/** Sign-in is required and the request carries no session: answered with 401. */
class SignInRequired extends Error {}

export type InfillApp = {
    app: FastifyInstance;
    workspace: Workspace;
    auth: Auth;
    /** The built-in user that owns everything while sign-in is off. */
    localUser: User;
    geometry: GeometryWorker;
    close: () => Promise<void>;
};

/**
 * The whole server, ready to listen: the store, the workspace, Better Auth, the MCP endpoint, the browser API, live
 * events and (unless `web` is false) the web app. main.ts listens; tests use `app.inject()`.
 */
export async function createApp(options: { web?: boolean } = {}): Promise<InfillApp> {
    const migrated = migrateLegacyData();
    if (migrated) console.log(`  ${migrated}`);
    // Better Auth first: the store's migrations give the local user what existed before owners.
    const { auth, localUser } = await setupAuth();
    const store = new Store(config.dbPath, localUser.id);
    const geometry = new GeometryWorker();
    const workspace = new Workspace(store, geometry);
    const renderer = new AgentRenderer((projectId, seq) => workspace.meshJson(projectId, seq));
    const web = options.web ?? true;

    const app = Fastify({ logger: { level: process.env.INFILL_LOG ?? "warn" }, bodyLimit: 20 * 1024 * 1024 });

    // In development Vite serves the web app (and the agent's render page) from source on this port, with HMR.
    // TanStack Start's request handler, installed into Vite's middleware stack, renders the pages.
    // HMR's WebSocket gets a port of its own, derived from ours, so two dev servers don't share Vite's default one.
    const vite =
        web && config.dev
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
        web && !vite && fs.existsSync(config.webServerEntry)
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

    /**
     * Whom the request acts for: the local user while sign-in is off, else the user signed in to this browser.
     * Pages are never gated; the API behind them is.
     */
    async function caller(req: FastifyRequest): Promise<User> {
        if (req.user) return req.user;
        if (!config.signIn) return (req.user = localUser);
        const user = await sessionUser(auth, webHeaders(req));
        if (!user) throw new SignInRequired("Sign in to use Infill.");
        return (req.user = user);
    }

    /** The caller and the project the route names, which the caller must be allowed to see. */
    async function scoped(req: FastifyRequest<{ Params: { id: string } }>): Promise<{ user: User; projectId: string }> {
        const user = await caller(req);
        return { user, projectId: workspace.resolveProject(user, req.params.id).id };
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
        if (err instanceof SignInRequired) return reply.code(401).send({ error: err.message });
        if (err instanceof ConflictError) return reply.code(409).send({ error: err.message, conflict: { path: err.path, current: err.current } });
        if (err instanceof LockedError) return reply.code(423).send({ error: err.message, locked: true });
        if (err instanceof UserFacingError) return reply.code(400).send({ error: err.message });
        if (err instanceof z.ZodError)
            return reply.code(400).send({ error: `Bad request: ${err.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` });
        app.log.error(err);
        return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    });

    // ---------------------------------------------------------------------------
    // MCP (2026-07-28, stateless: a fresh McpServer per request)
    // ---------------------------------------------------------------------------

    // Nothing lives in the connection: tools take the project as an argument, and since_last keeps its cursor per user
    // and project in the store. 2025-era clients are answered the same way, per request without a session (the SDK's
    // "stateless" legacy mode), so GET and DELETE, their session operations, get a 405 from the SDK. Each request's
    // server acts for the user the route put into its authInfo.
    const mcp = createMcpHandler((ctx) => createMcpServer(workspace, renderer, mcpUser(ctx.authInfo)), {
        onerror: (err) => app.log.warn(`[mcp] ${err.message}`),
    });
    const mcpNode = toNodeHandler(mcp);
    const localAuthInfo: AuthInfo = { token: "", clientId: "local", scopes: [], extra: { userId: localUser.id } };
    const signedIn = new Set<string>();

    app.all("/mcp", async (req, reply) => {
        reply.hijack();
        if (!config.signIn) return mcpNode(Object.assign(req.raw, { auth: localAuthInfo }), reply.raw, req.body);
        // With sign-in, Better Auth checks the bearer token (signature, issuer, audience = this endpoint, expiry) and
        // answers 401 with where to sign in; the MCP handler then gets the body Fastify already parsed.
        const handle = requireMcpAuth(
            auth,
            (request, claims) => {
                if (typeof claims.sub !== "string") return Response.json({ error: "The access token names no user." }, { status: 401 });
                const clientId = [claims.azp, claims.client_id].find((c): c is string => typeof c === "string") ?? "";
                if (!signedIn.has(claims.sub)) {
                    signedIn.add(claims.sub);
                    console.log(`  [auth] MCP client ${clientId} signed in as user ${claims.sub}`);
                }
                const token = request.headers.get("authorization")?.replace(/^(Bearer|DPoP)\s+/i, "") ?? "";
                const scopes = typeof claims.scope === "string" ? claims.scope.split(" ") : [];
                return mcp.fetch(request, {
                    parsedBody: req.body,
                    authInfo: { token, clientId, scopes, expiresAt: claims.exp, extra: { userId: claims.sub } },
                });
            },
            { resource: mcpResource },
        );
        await sendNodeResponse(reply.raw, await handle(webRequest(req)));
    });

    // ---------------------------------------------------------------------------
    // Sign-in (INFILL_SIGN_IN=1, see auth.ts): Better Auth's endpoints and the OAuth discovery documents
    // ---------------------------------------------------------------------------

    if (config.signIn) {
        await app.register(async (scope) => {
            // Better Auth parses bodies itself (JSON from the pages, form-encoded token requests): hand them over untouched.
            scope.removeAllContentTypeParsers();
            scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
            const forward = async (req: FastifyRequest, reply: FastifyReply) => {
                reply.hijack();
                const body = Buffer.isBuffer(req.body) && req.body.length ? new Uint8Array(req.body) : undefined;
                await sendNodeResponse(reply.raw, await auth.handler(webRequest(req, body)));
            };
            for (const doc of ["oauth-protected-resource", "oauth-authorization-server", "openid-configuration"]) {
                scope.all(`/.well-known/${doc}`, forward);
                scope.all(`/.well-known/${doc}/*`, forward);
            }
            scope.all("/api/auth/*", forward);
        });
        app.get("/auth/sign-in", (_req, reply) => reply.type("text/html").send(signInPage));
        app.get("/auth/consent", (_req, reply) => reply.type("text/html").send(consentPage));
    }

    // ---------------------------------------------------------------------------
    // Browser API
    // ---------------------------------------------------------------------------

    type ProjectParams = { Params: { id: string } };

    app.get("/api/state", async (req) => {
        return {
            projects: workspace.listProjectItems(await caller(req)),
            mcpUrl: `${config.publicUrl}/mcp`,
            slicerApp: config.slicerApp,
        };
    });

    app.get<ProjectParams>("/api/projects/:id", async (req) => workspace.detail((await scoped(req)).projectId));

    app.patch<ProjectParams>("/api/projects/:id", async (req) => {
        const { user, projectId } = await scoped(req);
        const body = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
        return { ok: true, project: workspace.renameProject(user, projectId, body.name) };
    });

    app.delete<ProjectParams>("/api/projects/:id", async (req) => {
        const project = await workspace.deleteProject((await scoped(req)).projectId);
        return { ok: true, deleted: project.id };
    });

    app.get("/api/profile", async (req) => ({ profile: workspace.profile(await caller(req)), printers: PRINTERS, materials: MATERIALS }));

    app.put<{ Body: { printerId: string; materialId: string; projectId?: string } }>("/api/profile", async (req) => {
        const user = await caller(req);
        // Check the project before changing anything, so a refused request changes nothing.
        const projectId = req.body.projectId ? workspace.resolveProject(user, req.body.projectId).id : null;
        const before = profileKey(workspace.profile(user));
        const profile = workspace.setProfile(user, req.body.printerId, req.body.materialId);
        // The open project follows the selection: its plates and clearances depend on it. The build reports through events.
        if (projectId && profileKey(profile) !== before) {
            workspace.rebuildForProfile(user, projectId).catch((err) => console.warn("[profile] rebuild failed:", err instanceof Error ? err.message : err));
        }
        return { profile };
    });

    app.get<{ Params: { id: string; seq: string } }>("/api/projects/:id/versions/:seq/mesh", async (req, reply) => {
        const data = workspace.meshJson((await scoped(req)).projectId, Number(req.params.seq));
        if (!data) return reply.code(404).send({ error: "No mesh for that version" });
        // Versions never change, but they're the owner's: browsers may keep them, shared caches may not.
        return reply.header("content-type", "application/json").header("cache-control", "private, max-age=31536000, immutable").send(data);
    });

    app.get<ProjectParams & { Querystring: { format?: string; version?: string; plate?: string } }>("/api/projects/:id/download", async (req, reply) => {
        const { user, projectId } = await scoped(req);
        const format = (req.query.format ?? "3mf") as "3mf" | "stl" | "step";
        if (!["3mf", "stl", "step"].includes(format)) throw new UserFacingError(`Unsupported format ${format}`);
        const plate = req.query.plate ? Number(req.query.plate) : undefined;
        const out = await workspace.export(user, projectId, format, req.query.version ? Number(req.query.version) : undefined, undefined, plate);
        return reply
            .header("content-type", "application/octet-stream")
            .header("content-disposition", `attachment; filename="${path.basename(out.path)}"`)
            .send(fs.createReadStream(out.path));
    });

    app.post<ProjectParams & { Body: { version?: number; plate?: number } }>("/api/projects/:id/open-in-slicer", async (req) => {
        const { user, projectId } = await scoped(req);
        const plate = req.body?.plate;
        workspace.activity(user, projectId, "open_in_slicer", `${config.slicerApp}${plate ? `, plate ${plate}` : ""} (from browser)`);
        const out = await workspace.openInSlicer(user, projectId, req.body?.version, undefined, plate);
        return { ok: true, path: out.path, version: out.version, plate: out.plate, plates: out.plates };
    });

    // -- human edits: parameters, code, reverts ---------------------------------------

    const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
    const CameraSchema = z.object({ position: Vec3, target: Vec3, up: Vec3, fov: z.number().min(1).max(170) });
    const ParamValue = z.union([z.number(), z.string(), z.boolean()]);

    /** Live slider preview: a temporary build with overrides. Returns the mesh; nothing is saved. */
    app.post<ProjectParams>("/api/projects/:id/preview", async (req) => {
        const { user, projectId } = await scoped(req);
        const body = z.object({ overrides: z.record(z.string(), ParamValue) }).parse(req.body);
        const result = await workspace.preview(user, projectId, body.overrides);
        return { ok: result.ok, mesh: result.mesh, parts: result.parts, error: result.error, durationMs: result.durationMs };
    });

    /** Slider release: rewrite the param() default in the code and build a user version. */
    app.post<ProjectParams>("/api/projects/:id/params", async (req) => {
        const { user, projectId } = await scoped(req);
        const body = z.object({ name: z.string().min(1), value: ParamValue }).parse(req.body);
        const outcome = await workspace.setParam(user, projectId, body.name, body.value);
        return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
    });

    /** Code saved in the browser editor. 409 when a file changed underneath, 423 while the agent is mid-change. */
    app.put<ProjectParams>("/api/projects/:id/files", async (req) => {
        const { user, projectId } = await scoped(req);
        const body = z
            .object({
                files: z.array(z.object({ path: z.string(), content: z.string(), base: z.string().nullable() })).min(1),
                force: z.boolean().optional(),
            })
            .parse(req.body);
        const outcome = await workspace.saveFiles(user, projectId, body.files, body.force);
        return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
    });

    app.post<ProjectParams>("/api/projects/:id/takeover", async (req) => {
        const { user, projectId } = await scoped(req);
        workspace.takeOver(user, projectId);
        return { ok: true };
    });

    app.post<ProjectParams>("/api/projects/:id/revert", async (req) => {
        const { user, projectId } = await scoped(req);
        const body = z.object({ version: z.number().int().positive() }).parse(req.body);
        const outcome = await workspace.revert(user, projectId, body.version, "user");
        return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, error: outcome.result.error };
    });

    // -- picking and links ---------------------------------------------------------------

    const EntitiesBody = z.object({ version: z.number().int().positive(), entities: z.array(EntityRefSchema).min(1).max(50) });

    /** Descriptions of the current selection, for the selection panel. */
    app.post<ProjectParams>("/api/projects/:id/describe", async (req) => {
        const { user, projectId } = await scoped(req);
        const body = EntitiesBody.parse(req.body);
        return { entities: await workspace.describe(user, projectId, body.version, body.entities) };
    });

    /** Copy link: store an immutable link record and return the text for the clipboard. */
    app.post<ProjectParams>("/api/projects/:id/links", async (req) => {
        const { user, projectId } = await scoped(req);
        const body = EntitiesBody.extend({ camera: CameraSchema.nullable().optional() }).parse(req.body);
        const link = await workspace.createLink(user, projectId, body.version, body.entities, body.camera ?? null);
        return { link, text: `${link.label} ${link.url}` };
    });

    app.get<{ Params: { id: string } }>("/api/links/:id", async (req) => workspace.link(await caller(req), req.params.id));

    /** The link URL itself: the app (which highlights the entities) for browsers, the record for JSON clients. */
    app.get<{ Params: { id: string } }>("/l/:id", async (req, reply) => {
        // The app says itself when a link doesn't exist.
        const wantsHtml = (req.headers.accept ?? "").includes("text/html");
        if (wantsHtml && (vite || startServer)) return servePage(req, reply);
        return workspace.link(await caller(req), req.params.id);
    });

    // ---------------------------------------------------------------------------
    // Live events: each socket hears what its user may see
    // ---------------------------------------------------------------------------

    await app.register(websocket);
    app.get("/ws", { websocket: true }, async (socket, req) => {
        let user: User;
        try {
            user = await caller(req);
        } catch {
            socket.close(4401, "Sign in to use Infill.");
            return;
        }
        const unsubscribe = events.subscribe(user.id, (event) => {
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

    const close = async () => {
        await mcp.close();
        geometry.stop();
        await renderer.close();
        await vite?.close();
        await app.close();
    };
    return { app, workspace, auth, localUser, geometry, close };
}

/** The user an MCP request acts for, which the /mcp route always puts into its authInfo. */
function mcpUser(authInfo: AuthInfo | undefined): User {
    const id = authInfo?.extra?.userId;
    if (typeof id !== "string") throw new Error("MCP request without a user");
    return { id };
}

function webHeaders(req: FastifyRequest): Headers {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
        if (value === undefined || name === "content-length") continue;
        for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
    }
    return headers;
}

/** The request as a web Request, for the handlers that speak fetch (Better Auth, and MCP behind sign-in). */
function webRequest(req: FastifyRequest, body?: BodyInit): Request {
    return new Request(new URL(req.url, config.publicUrl), { method: req.method, headers: webHeaders(req), body });
}
