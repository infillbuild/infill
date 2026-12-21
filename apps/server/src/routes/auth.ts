import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { sendNodeResponse } from "srvx/node";
import { mcpResource } from "../auth.ts";
import { webRequest } from "../fetch.ts";

/**
 * A request for a token that names no resource is one for the MCP endpoint: it is the only thing a token from here opens,
 * and one bound to nothing is refused there. MCP clients are required to name it (RFC 8707), and ChatGPT's plugin portal
 * doesn't. Both steps get it, the authorization request and the token request, since they have to agree.
 */
function forMcp(request: Request, form: string): Request {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/auth/oauth2/authorize" && !url.searchParams.has("resource")) {
        url.searchParams.set("resource", mcpResource);
        return new Request(url, request);
    }
    if (
        request.method === "POST" &&
        url.pathname === "/api/auth/oauth2/token" &&
        request.headers.get("content-type")?.includes("application/x-www-form-urlencoded")
    ) {
        const params = new URLSearchParams(form);
        const grant = params.get("grant_type");
        if ((grant === "authorization_code" || grant === "refresh_token") && !params.has("resource")) {
            params.set("resource", mcpResource);
            return new Request(url, { method: "POST", headers: request.headers, body: params.toString() });
        }
    }
    return request;
}

/** The JSON in one part of a JWT, or nothing if it isn't one. */
function jwtPart(part: string | undefined): Record<string, unknown> {
    try {
        return JSON.parse(Buffer.from(part ?? "", "base64url").toString()) as Record<string, unknown>;
    } catch {
        return {};
    }
}

/**
 * What a token request said about itself, for the log when it is refused: an agent that can't connect shows nothing
 * else of why. Only what identifies the client and how it signed; never the code, the verifier, a token or a signature.
 */
function tokenRequest(form: string) {
    const params = new URLSearchParams(form);
    const [head, claims] = (params.get("client_assertion") ?? "").split(".");
    const { alg, kid } = jwtPart(head);
    const { iss, sub, aud, iat, exp } = jwtPart(claims);
    return {
        grant: params.get("grant_type"),
        client: params.get("client_id"),
        resource: params.get("resource"),
        redirect: params.get("redirect_uri"),
        // A client that signs its requests (private_key_jwt): who it says it is, whom the signature is for, and with which key.
        ...(head && { assertion: { alg, kid, iss, sub, aud, iat, exp } }),
    };
}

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
        const response = await app.betterAuth.handler(forMcp(webRequest(req, body), Buffer.isBuffer(req.body) ? req.body.toString() : ""));
        if (!response.ok && req.method === "POST" && req.url.startsWith("/api/auth/oauth2/token")) {
            const refusal = await response.clone().text();
            req.log.warn(
                { request: tokenRequest(Buffer.isBuffer(req.body) ? req.body.toString() : ""), status: response.status, refusal },
                "[auth] token request refused",
            );
        }
        await sendNodeResponse(reply.raw, response);
    };
    app.all("/api/auth/*", { schema: { hide: true } }, forward);
    // Where an MCP client finds out how to sign in: the protected resource (/mcp) names Better Auth as its server.
    for (const doc of ["oauth-protected-resource", "oauth-authorization-server", "openid-configuration"]) {
        app.get(`/.well-known/${doc}`, { schema: { hide: true } }, forward);
        app.get(`/.well-known/${doc}/*`, { schema: { hide: true } }, forward);
    }
};
