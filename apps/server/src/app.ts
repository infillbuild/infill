import fs from "node:fs";
import Fastify, { LogController, type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { setupAuth, type Auth } from "./auth.ts";
import { FsBlobStore } from "./blobs.ts";
import { config } from "./config.ts";
import { migrate, openDatabase } from "./db.ts";
import { GeometryWorker } from "./geometry.ts";
import { serveOpenApi } from "./openapi.ts";
import { authentication } from "./plugins/authentication.ts";
import { errors } from "./plugins/errors.ts";
import { allowedHosts } from "./plugins/guard.ts";
import { services } from "./plugins/services.ts";
import { AgentRenderer } from "./renderer.ts";
import { authRoutes } from "./routes/auth.ts";
import { exportRoutes } from "./routes/exports.ts";
import { linkRoutes } from "./routes/links.ts";
import { liveRoutes } from "./routes/live.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { projectRoutes } from "./routes/projects.ts";
import { serverRoutes } from "./routes/server.ts";
import { userRoutes } from "./routes/user.ts";
import { Store } from "./store.ts";
import type { User } from "./users.ts";
import { serveWebApp } from "./web.ts";
import { Workspace } from "./workspace.ts";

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
    // Logs are readable lines in a terminal and JSON otherwise. Requests aren't logged one by one (INFILL_LOG=debug shows
    // Fastify's own detail).
    const app = Fastify({
        logger: {
            level: config.logLevel,
            transport: process.stdout.isTTY ? { target: "pino-pretty", options: { translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" } } : undefined,
        },
        logController: new LogController({ disableRequestLogging: true }),
        bodyLimit: 20 * 1024 * 1024,
    }).withTypeProvider<ZodTypeProvider>();
    // Routes declare their params, query and body as zod schemas: validated before the handler, typed inside it.
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);

    fs.mkdirSync(config.dataDir, { recursive: true });
    const db = await openDatabase(config.dbPath);
    // Better Auth first: our tables reference its `user` table.
    const { auth, localUser } = await setupAuth(db, app.log);
    // Below 2 GB of free disk, no new meshes or exports: they come from the worker, and the database needs room too.
    const blobs = new FsBlobStore(config.blobDir, 2 * 1024 ** 3);
    const newer = await migrate(db, blobs);
    if (newer.length) app.log.info(`The database is from a newer version, whose additions stay as they are: ${newer.join(", ")}`);
    const store = new Store(db, blobs);
    // Every worker job and every second a hosted sandbox runs counts towards its project's owner (`npm run usage`).
    const geometry = new GeometryWorker(app.log, {
        onUsage: (project, kind, ms) => void store.recordUsage(project, kind, ms).catch((err: unknown) => app.log.warn(err, "[usage] not recorded")),
        // An account the limits don't apply to has no owner to count its sandboxes under.
        ownerOf: async (project) => {
            const owner = await store.projectOwner(project);
            return owner && (await store.isExempt(owner)) ? null : owner;
        },
    });
    await store.recoverInterruptedBuilds();
    const workspace = new Workspace(store, geometry, blobs);
    const renderer = new AgentRenderer((projectId, seq) => workspace.meshJson(projectId, seq), app.log);

    await app.register(services, { workspace, betterAuth: auth, localUser, renderer });
    await app.register(allowedHosts);
    await app.register(errors);
    await app.register(authentication);
    await app.register(websocket);
    await serveOpenApi(app);

    await app.register(mcpRoutes);
    if (config.signIn) await app.register(authRoutes);
    await app.register(serverRoutes);
    await app.register(userRoutes);
    await app.register(projectRoutes, { prefix: "/api/projects/:id" });
    await app.register(exportRoutes);
    await app.register(liveRoutes);
    const servePage = await serveWebApp(app, options.web ?? true);
    await app.register(linkRoutes, { servePage });

    const close = async () => {
        geometry.stop();
        await renderer.close();
        await app.close();
        await db.destroy();
    };
    return { app, workspace, auth, localUser, geometry, close };
}
