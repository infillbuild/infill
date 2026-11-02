import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { MATERIALS, PRINTERS, ProfileReplySchema, ProfileStateSchema, ProjectListItemSchema } from "@infill/schemas";
import { replies } from "./replies.ts";

const tags = ["user"];

/** What belongs to the caller as a whole: their projects, and the printer and material new ones start with. */
export const userRoutes: FastifyPluginAsyncZod = async (app) => {
    const { workspace } = app;
    app.addHook("onRequest", app.authenticate);

    app.get(
        "/api/projects",
        {
            schema: {
                tags: ["projects"],
                summary: "The caller's projects, last edited first",
                response: replies({ 200: z.array(ProjectListItemSchema) }),
            },
        },
        async (req) => workspace.listProjectItems(req.user),
    );

    app.get(
        "/api/profile",
        {
            schema: {
                tags,
                summary: "The printer and material the caller's new projects start with, and what can be picked",
                response: replies({ 200: ProfileStateSchema }),
            },
        },
        async (req) => ({ profile: await workspace.defaultProfile(req.user), printers: PRINTERS, materials: MATERIALS }),
    );

    app.put(
        "/api/profile",
        {
            schema: {
                tags,
                summary: "Pick the printer and material new projects start with (existing projects keep theirs)",
                body: z.object({ printerId: z.string(), materialId: z.string() }),
                response: replies({ 200: ProfileReplySchema }),
            },
        },
        async (req) => ({ profile: await workspace.setDefaultProfile(req.user, req.body.printerId, req.body.materialId) }),
    );
};
