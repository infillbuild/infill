import type { FastifyPluginAsync } from "fastify";
import { sendNodeResponse } from "srvx/node";
import { webRequest, type Deps } from "../http.ts";

/** Better Auth's own endpoints (sign-up, sign-in, sessions), with sign-in required only. */
export const authRoutes: FastifyPluginAsync<Deps> = async (app, { auth }) => {
    // Better Auth parses bodies itself: hand them over untouched.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

    app.all("/api/auth/*", async (req, reply) => {
        reply.hijack();
        const body = Buffer.isBuffer(req.body) && req.body.length ? new Uint8Array(req.body) : undefined;
        await sendNodeResponse(reply.raw, await auth.handler(webRequest(req, body)));
    });
};
