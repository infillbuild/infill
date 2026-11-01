import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { sendNodeResponse } from "srvx/node";
import { webRequest } from "../fetch.ts";

/**
 * Better Auth's own endpoints (sign-up, sign-in, sessions, and the OAuth authorization server for MCP clients) and the
 * OAuth discovery documents, with sign-in required only.
 */
export const authRoutes: FastifyPluginAsync = async (app) => {
    // Better Auth parses bodies itself (JSON from the pages, form-encoded token requests): hand them over untouched.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

    const forward = async (req: FastifyRequest, reply: FastifyReply) => {
        reply.hijack();
        const body = Buffer.isBuffer(req.body) && req.body.length ? new Uint8Array(req.body) : undefined;
        await sendNodeResponse(reply.raw, await app.betterAuth.handler(webRequest(req, body)));
    };
    app.all("/api/auth/*", { schema: { hide: true } }, forward);
    // Where an MCP client finds out how to sign in: the protected resource (/mcp) names Better Auth as its server.
    for (const doc of ["oauth-protected-resource", "oauth-authorization-server", "openid-configuration"]) {
        app.get(`/.well-known/${doc}`, { schema: { hide: true } }, forward);
        app.get(`/.well-known/${doc}/*`, { schema: { hide: true } }, forward);
    }
};
