import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { setupAuth, type Auth } from "./auth.ts";
import { config } from "./config.ts";
import { GeometryWorker } from "./geometry.ts";
import { handleErrors, localOnly, type Deps } from "./http.ts";
import { migrateLegacyData } from "./migrate.ts";
import { AgentRenderer } from "./renderer.ts";
import { authRoutes } from "./routes/auth.ts";
import { linkRoutes } from "./routes/links.ts";
import { liveRoutes } from "./routes/live.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { projectRoutes } from "./routes/projects.ts";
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
    const migrated = migrateLegacyData();
    if (migrated) console.log(`  ${migrated}`);
    // Better Auth first: the store's migrations give the local user what existed before owners.
    const { auth, localUser } = await setupAuth();
    const geometry = new GeometryWorker();
    const workspace = new Workspace(new Store(config.dbPath, localUser.id), geometry);
    const renderer = new AgentRenderer((projectId, seq) => workspace.meshJson(projectId, seq));
    const deps: Deps = { workspace, auth, localUser, renderer };

    const app = Fastify({ logger: { level: process.env.INFILL_LOG ?? "warn" }, bodyLimit: 20 * 1024 * 1024 }).withTypeProvider<ZodTypeProvider>();
    // Routes declare their params, query and body as zod schemas: validated before the handler, typed inside it.
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    app.decorateRequest("user", null as never);
    app.decorateRequest("project", null as never);
    localOnly(app);
    handleErrors(app);
    await app.register(websocket);

    await app.register(mcpRoutes, deps);
    if (config.signIn) await app.register(authRoutes, deps);
    await app.register(userRoutes, deps);
    await app.register(projectRoutes, { ...deps, prefix: "/api/projects/:id" });
    await app.register(liveRoutes, deps);
    const servePage = await serveWebApp(app, options.web ?? true);
    await app.register(linkRoutes, { ...deps, servePage });

    const close = async () => {
        geometry.stop();
        await renderer.close();
        await app.close();
    };
    return { app, workspace, auth, localUser, geometry, close };
}
