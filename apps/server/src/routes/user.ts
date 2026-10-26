import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { MATERIALS, PRINTERS, profileKey } from "@infill/schemas";
import { config } from "../config.ts";

/** What belongs to the caller as a whole: their project list and their printer and material. */
export const userRoutes: FastifyPluginAsyncZod = async (app) => {
    const { workspace } = app;
    app.addHook("onRequest", app.authenticate);

    app.get("/api/state", async (req) => ({
        projects: await workspace.listProjectItems(req.user),
        mcpUrl: `${config.publicUrl}/mcp`,
        slicerApp: config.slicerApp,
    }));

    app.get("/api/profile", async (req) => ({ profile: await workspace.profile(req.user), printers: PRINTERS, materials: MATERIALS }));

    app.put(
        "/api/profile",
        { schema: { body: z.object({ printerId: z.string(), materialId: z.string(), projectId: z.string().optional() }) } },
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
