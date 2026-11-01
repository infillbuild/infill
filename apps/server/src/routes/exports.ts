import fs from "node:fs";
import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { NotFoundError } from "../workspace.ts";

const TYPES: Record<string, string> = { "3mf": "model/3mf", stl: "model/stl", step: "model/step" };

/** Export links (exports.ts): no session, since the slicer or an agent fetches them; the token in the path is the key. */
export const exportRoutes: FastifyPluginAsyncZod = async (app) => {
    app.get(
        "/api/exports/:projectId/:token/:name",
        {
            schema: {
                tags: ["projects"],
                summary: "An exported file, by the link the export returned (valid for a day, no session needed)",
                params: z.object({ projectId: z.string(), token: z.string(), name: z.string() }),
            },
        },
        async (req, reply) => {
            const { projectId, token, name } = req.params;
            const file = app.workspace.exports.find(projectId, token, name);
            if (!file) throw new NotFoundError("No such export: export links last a day. Export again for a new one.");
            return reply
                .header("content-type", TYPES[name.split(".").pop() ?? ""] ?? "application/octet-stream")
                .header("content-disposition", `attachment; filename="${name}"`)
                .header("cache-control", "private, no-store")
                .header("referrer-policy", "no-referrer")
                .send(fs.createReadStream(file));
        },
    );
};
