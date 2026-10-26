// What every HTTP route shares: who is calling, the local-only guard, how errors become responses, and turning a
// Fastify request into a web Request for the handlers that speak fetch.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import type { ProjectSummary } from "@infill/schemas";
import { sessionUser, type Auth } from "./auth.ts";
import { config } from "./config.ts";
import type { AgentRenderer } from "./renderer.ts";
import type { User } from "./users.ts";
import { ConflictError, LockedError, UserFacingError, type Workspace } from "./workspace.ts";

declare module "fastify" {
    interface FastifyRequest {
        /** Whom the request acts for; set by the `authenticate` hook on the routes that act for someone. */
        user: User;
        /** The project an /api/projects/:id route names, already checked against the caller. */
        project: ProjectSummary;
    }
}

/** What the route plugins work with. */
export type Deps = { workspace: Workspace; auth: Auth; localUser: User; renderer: AgentRenderer };

/** Sign-in is required and the request carries no session: answered with 401. */
export class SignInRequired extends Error {}

/**
 * Whom the request acts for: the local user while sign-in is off, else the user signed in to this browser.
 * Pages are never gated; the API behind them is.
 */
export async function callerOf({ auth, localUser }: Deps, req: FastifyRequest): Promise<User> {
    if (!config.signIn) return localUser;
    const user = await sessionUser(auth, webHeaders(req));
    if (!user) throw new SignInRequired("Sign in to use Infill.");
    return user;
}

/** A preHandler that sets `req.user` (or answers 401), for every route of the plugin that adds it. */
export const authenticate = (deps: Deps) => async (req: FastifyRequest) => {
    req.user = await callerOf(deps, req);
};

/** Rejects requests whose Host or Origin isn't this machine (protects the MCP endpoint and API against DNS rebinding). */
export function localOnly(app: FastifyInstance): void {
    const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
    app.addHook("onRequest", async (req, reply) => {
        const host = (req.headers.host ?? "").replace(/:\d+$/, "");
        if (!LOCAL_HOSTS.has(host)) return reply.code(403).send({ error: `Forbidden host "${host}"` });
        const origin = req.headers.origin;
        if (!origin) return;
        let ok = false;
        try {
            ok = LOCAL_HOSTS.has(new URL(origin).hostname);
        } catch {
            ok = false;
        }
        if (!ok) return reply.code(403).send({ error: `Forbidden origin "${origin}"` });
    });
}

/** Every error becomes `{ error }` with the matching status; the conflict and lock answers carry what the UI needs. */
export function handleErrors(app: FastifyInstance): void {
    app.setErrorHandler((err, _req, reply) => {
        if (err instanceof SignInRequired) return reply.code(401).send({ error: err.message });
        if (err instanceof ConflictError) return reply.code(409).send({ error: err.message, conflict: { path: err.path, current: err.current } });
        if (err instanceof LockedError) return reply.code(423).send({ error: err.message, locked: true });
        if (err instanceof UserFacingError) return reply.code(400).send({ error: err.message });
        if (hasZodFastifySchemaValidationErrors(err)) {
            const where = err.validationContext ?? "request";
            const issues = err.validation.map((v) => `${where}${v.instancePath.replaceAll("/", ".")} ${v.message ?? "is invalid"}`);
            return reply.code(400).send({ error: `Bad request: ${issues.join("; ")}` });
        }
        app.log.error(err);
        return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    });
}

export function webHeaders(req: FastifyRequest): Headers {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
        if (value === undefined || name === "content-length") continue;
        for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
    }
    return headers;
}

/** The request as a web Request, for the handlers that speak fetch (Better Auth). */
export function webRequest(req: FastifyRequest, body?: BodyInit): Request {
    return new Request(new URL(req.url, config.publicUrl), { method: req.method, headers: webHeaders(req), body });
}
