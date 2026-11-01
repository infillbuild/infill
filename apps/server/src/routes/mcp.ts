import type { FastifyPluginAsync } from "fastify";
import { requireMcpAuth } from "@better-auth/mcp";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { sendNodeResponse } from "srvx/node";
import { mcpResource } from "../auth.ts";
import { config } from "../config.ts";
import { webRequest } from "../fetch.ts";
import { createMcpServer } from "../mcp.ts";

/**
 * MCP (2026-07-28, stateless: a fresh McpServer per request). Nothing lives in the connection: tools take the project as
 * an argument, and since_last keeps its cursor per user and project in the store. 2025-era clients are answered the
 * same way, per request without a session (the SDK's "stateless" legacy mode), so GET and DELETE, their session
 * operations, get a 405 from the SDK.
 *
 * Each request's server acts for one user: the local user while sign-in is off; with sign-in required, the user of the
 * OAuth access token (a JWT that requireMcpAuth checks: signature, issuer, audience = this endpoint, expiry). Without a
 * valid token the answer is a 401 that tells the client where to sign in.
 */
export const mcpRoutes: FastifyPluginAsync = async (app) => {
    const mcp = createMcpHandler(
        (ctx) => createMcpServer(app.workspace, app.renderer, config.signIn ? { id: String(ctx.authInfo?.extra?.userId) } : app.localUser, app.log),
        { onerror: (err) => app.log.warn(`[mcp] ${err.message}`) },
    );
    app.addHook("onClose", () => mcp.close());

    if (!config.signIn) {
        const handle = toNodeHandler(mcp);
        app.all("/mcp", { schema: { hide: true } }, async (req, reply) => {
            reply.hijack();
            await handle(req.raw, reply.raw, req.body);
        });
        return;
    }

    app.all("/mcp", { schema: { hide: true } }, async (req, reply) => {
        reply.hijack();
        const handle = requireMcpAuth(
            app.betterAuth,
            (request, claims) => {
                if (typeof claims.sub !== "string") return Response.json({ error: "The access token names no user." }, { status: 401 });
                const authInfo: AuthInfo = {
                    token: request.headers.get("authorization")?.replace(/^(Bearer|DPoP)\s+/i, "") ?? "",
                    clientId: [claims.azp, claims.client_id].find((c): c is string => typeof c === "string") ?? "",
                    scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
                    expiresAt: claims.exp,
                    extra: { userId: claims.sub },
                };
                return mcp.fetch(request, { parsedBody: req.body, authInfo });
            },
            { resource: mcpResource },
        );
        await sendNodeResponse(reply.raw, await handle(webRequest(req)));
    });
};
