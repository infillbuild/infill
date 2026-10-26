import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { ServePage } from "../web.ts";

const LinkParams = z.object({ id: z.string() });

/** Links: the record for the API, and the link URL itself. */
export const linkRoutes: FastifyPluginAsyncZod<{ servePage: ServePage | null }> = async (app, { servePage }) => {
    const { workspace } = app;

    app.get("/api/links/:id", { schema: { params: LinkParams }, onRequest: app.authenticate }, async (req) => workspace.link(req.user, req.params.id));

    /** The link URL: the app (which highlights the entities and says itself when a link doesn't exist) for browsers, the record for JSON clients. */
    app.get("/l/:id", { schema: { params: LinkParams } }, async (req, reply) => {
        if (servePage && (req.headers.accept ?? "").includes("text/html")) return servePage(req, reply);
        return workspace.link(await app.callerOf(req), req.params.id);
    });
};
