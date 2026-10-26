import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { EntityRefSchema, type ProjectSummary } from "@infill/schemas";
import { config } from "../config.ts";

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
const Camera = z.object({ position: Vec3, target: Vec3, up: Vec3, fov: z.number().min(1).max(170) });
const ParamValue = z.union([z.number(), z.string(), z.boolean()]);
const Entities = z.object({ version: z.number().int().positive(), entities: z.array(EntityRefSchema).min(1).max(50) });
/** A version number in the URL or query string. */
const Seq = z.coerce.number().int().positive();

declare module "fastify" {
    interface FastifyRequest {
        /** The project an /api/projects/:id route names, already checked against the caller. */
        project: ProjectSummary;
    }
}

/**
 * One project's routes, registered under /api/projects/:id. Every request resolves the caller and the project first,
 * so a handler only sees `req.project` once the caller may see it; anyone else's project is answered "No project".
 */
export const projectRoutes: FastifyPluginAsyncZod = async (app) => {
    const { workspace } = app;
    app.decorateRequest("project", null as never);
    app.addHook("onRequest", app.authenticate);
    app.addHook("onRequest", async (req) => {
        req.project = await workspace.resolveProject(req.user, (req.params as { id: string }).id);
    });

    app.get("/", async (req) => workspace.detail(req.project.id));

    app.patch("/", { schema: { body: z.object({ name: z.string().trim().min(1).max(120) }) } }, async (req) => ({
        ok: true,
        project: await workspace.renameProject(req.user, req.project.id, req.body.name),
    }));

    app.delete("/", async (req) => {
        const project = await workspace.deleteProject(req.project.id);
        return { ok: true, deleted: project.id };
    });

    app.get("/versions/:seq/mesh", { schema: { params: z.object({ id: z.string(), seq: Seq }) } }, async (req, reply) => {
        const data = await workspace.meshJson(req.project.id, req.params.seq);
        if (!data) return reply.code(404).send({ error: "No mesh for that version" });
        // Versions never change, but they're the owner's: browsers may keep them, shared caches may not.
        return reply.header("content-type", "application/json").header("cache-control", "private, max-age=31536000, immutable").send(data);
    });

    app.get(
        "/download",
        { schema: { querystring: z.object({ format: z.enum(["3mf", "stl", "step"]).default("3mf"), version: Seq.optional(), plate: Seq.optional() }) } },
        async (req, reply) => {
            const { format, version, plate } = req.query;
            const out = await workspace.export(req.user, req.project.id, format, version, undefined, plate);
            return reply
                .header("content-type", "application/octet-stream")
                .header("content-disposition", `attachment; filename="${path.basename(out.path)}"`)
                .send(fs.createReadStream(out.path));
        },
    );

    app.post("/open-in-slicer", { schema: { body: z.object({ version: Seq.optional(), plate: Seq.optional() }).default({}) } }, async (req) => {
        const { version, plate } = req.body;
        await workspace.activity(req.user, req.project.id, "open_in_slicer", `${config.slicerApp}${plate ? `, plate ${plate}` : ""} (from browser)`);
        const out = await workspace.openInSlicer(req.user, req.project.id, version, undefined, plate);
        return { ok: true, path: out.path, version: out.version, plate: out.plate, plates: out.plates };
    });

    // -- human edits: parameters, code, reverts -------------------------------------------

    /** Live slider preview: a temporary build with overrides. Returns the mesh; nothing is saved. */
    app.post("/preview", { schema: { body: z.object({ overrides: z.record(z.string(), ParamValue) }) } }, async (req) => {
        const result = await workspace.preview(req.user, req.project.id, req.body.overrides);
        return { ok: result.ok, mesh: result.mesh, parts: result.parts, error: result.error, durationMs: result.durationMs };
    });

    /** Slider release: rewrite the param() default in the code and build a user version. */
    app.post("/params", { schema: { body: z.object({ name: z.string().min(1), value: ParamValue }) } }, async (req) => {
        const outcome = await workspace.setParam(req.user, req.project.id, req.body.name, req.body.value);
        return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
    });

    /** Code saved in the browser editor. 409 when a file changed underneath, 423 while the agent is mid-change. */
    app.put(
        "/files",
        {
            schema: {
                body: z.object({
                    files: z.array(z.object({ path: z.string(), content: z.string(), base: z.string().nullable() })).min(1),
                    force: z.boolean().optional(),
                }),
            },
        },
        async (req) => {
            const outcome = await workspace.saveFiles(req.user, req.project.id, req.body.files, req.body.force);
            return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
        },
    );

    app.post("/takeover", async (req) => {
        await workspace.takeOver(req.user, req.project.id);
        return { ok: true };
    });

    app.post("/revert", { schema: { body: z.object({ version: z.number().int().positive() }) } }, async (req) => {
        const outcome = await workspace.revert(req.user, req.project.id, req.body.version, "user");
        return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, error: outcome.result.error };
    });

    // -- picking and links ------------------------------------------------------------------

    /** Descriptions of the current selection, for the selection panel. */
    app.post("/describe", { schema: { body: Entities } }, async (req) => ({
        entities: await workspace.describe(req.user, req.project.id, req.body.version, req.body.entities),
    }));

    /** Copy link: store an immutable link record and return the text for the clipboard. */
    app.post("/links", { schema: { body: Entities.extend({ camera: Camera.nullable().optional() }) } }, async (req) => {
        const link = await workspace.createLink(req.user, req.project.id, req.body.version, req.body.entities, req.body.camera ?? null);
        return { link, text: `${link.label} ${link.url}` };
    });
};
