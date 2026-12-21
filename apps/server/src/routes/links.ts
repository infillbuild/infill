import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { LinkRecordSchema } from "@infill/schemas";
import type { ServePage } from "../web.ts";
import { replies } from "./replies.ts";

const LinkParams = z.object({ id: z.string() });
const tags = ["links"];

/** Links: the record for the API, and the link URL itself. */
export const linkRoutes: FastifyPluginAsyncZod<{ servePage: ServePage | null }> = async (app, { servePage }) => {
    const { workspace } = app;

    app.get(
        "/api/links/:id",
        {
            schema: { tags, summary: "A link: its project, version, entities and camera", params: LinkParams, response: replies({ 200: LinkRecordSchema }) },
            onRequest: app.authenticate,
        },
        async (req) => workspace.link(req.user, req.params.id, "view"),
    );

    /** The link URL: the app (which highlights the entities and says itself when a link doesn't exist) for browsers, the record for JSON clients. */
    app.get("/l/:id", { schema: { hide: true, params: LinkParams, response: replies({ 200: LinkRecordSchema }) } }, async (req, reply) => {
        if (servePage && (req.headers.accept ?? "").includes("text/html")) {
            await servePage(req, reply);
            return reply;
        }
        return workspace.link(await app.callerOf(req), req.params.id, "view");
    });
};
