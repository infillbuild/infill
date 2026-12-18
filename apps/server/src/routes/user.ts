import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { LimitStateSchema, MATERIALS, PRINTERS, ProfileReplySchema, ProfileStateSchema, ProjectListItemSchema } from "@infill/schemas";
import { Mailer } from "../email.ts";
import { replies } from "./replies.ts";

const tags = ["user"];

/** What belongs to the caller as a whole: their projects, and the printer and material new ones start with. */
export const userRoutes: FastifyPluginAsyncZod = async (app) => {
    const { workspace } = app;
    const mailer = new Mailer(app.log);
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

    app.get(
        "/api/limits",
        {
            schema: {
                tags,
                summary: "What the caller may use (projects, builds, storage, projects building at once) and what they keep now",
                response: replies({ 200: LimitStateSchema }),
            },
        },
        async (req) => workspace.limitState(req.user),
    );

    app.post(
        "/api/limits/request",
        {
            schema: {
                tags,
                summary: "Ask for higher limits: emails the people who run this server, who reply to the caller's address",
                body: z.object({ note: z.string().trim().max(2000) }),
                response: replies({ 204: z.undefined() }),
            },
        },
        async (req, reply) => {
            const { name, email, state } = await workspace.limitRequest(req.user);
            const { limits, used } = state;
            await mailer.limitRequest({ name, email }, req.body.note, [
                `Account: ${req.user.id}`,
                `Keeps: ${used.projects} projects, ${used.storageMb} MB of versions`,
                `Limits: ${limits?.projects} projects, ${limits?.builds} builds in ${limits?.buildMinutes} minutes, ${limits?.storageMb} MB, ${limits?.sandboxes} building at once (0: none)`,
                `To lift them: npm run limits -- lift ${email}`,
            ]);
            return reply.code(204).send();
        },
    );
};
