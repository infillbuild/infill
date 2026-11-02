import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { MATERIALS, PRINTERS, ProfileReplySchema, ProfileStateSchema, ProjectListItemSchema, ServerConfigSchema, profileKey } from "@infill/schemas";
import { config } from "../config.ts";
import { replies } from "./replies.ts";

const tags = ["user"];

/** What belongs to the caller as a whole (their projects, their printer and material), and the server's setup. */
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
        "/api/config",
        { schema: { tags: ["server"], summary: "Where agents connect, and how exports reach the slicer", response: replies({ 200: ServerConfigSchema }) } },
        () => ({ mcpUrl: `${config.publicUrl}/mcp`, slicerApp: config.slicerApp, opensSlicer: config.opensSlicer }),
    );

    app.get(
        "/api/profile",
        { schema: { tags, summary: "The caller's printer and material, and what can be picked", response: replies({ 200: ProfileStateSchema }) } },
        async (req) => ({ profile: await workspace.profile(req.user), printers: PRINTERS, materials: MATERIALS }),
    );

    app.put(
        "/api/profile",
        {
            schema: {
                tags,
                summary: "Pick the printer and material; the open project (projectId) is rebuilt for them",
                body: z.object({ printerId: z.string(), materialId: z.string(), projectId: z.string().optional() }),
                response: replies({ 200: ProfileReplySchema }),
            },
        },
        async (req) => {
            const { printerId, materialId } = req.body;
            // Check the project before changing anything, so a refused request changes nothing.
            const projectId = req.body.projectId ? (await workspace.resolveProject(req.user, req.body.projectId)).id : null;
            const before = profileKey(await workspace.profile(req.user));
            const profile = await workspace.setProfile(req.user, printerId, materialId);
            // The open project follows the selection: its plates and clearances depend on it. The build reports through events.
            if (projectId && profileKey(profile) !== before) {
                workspace.rebuildForProfile(req.user, projectId).catch((err) => req.log.warn({ err }, "rebuild for the new printer failed"));
            }
            return { profile };
        },
    );
};
