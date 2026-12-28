import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
    ComparisonSchema,
    RequirementEditSchema,
    RequirementReportSchema,
    BuildReplySchema,
    CameraSpecSchema,
    DescribeReplySchema,
    EntityRefSchema,
    EstimateReplySchema,
    ExportReplySchema,
    LinkRecordSchema,
    MeshPayloadSchema,
    PreviewReplySchema,
    PrintSettingsSchema,
    ProfileReplySchema,
    ProjectDetailSchema,
    MemberRoleSchema,
    ProjectMemberSchema,
    TimelineEntrySchema,
    VersionSummarySchema,
    ProjectSummarySchema,
    type ProjectRole,
    type ProjectSummary,
} from "@infill/schemas";
import { config } from "../config.ts";
import { Mailer } from "../email.ts";
import { NotFoundError, UserFacingError, type Access } from "../workspace.ts";
import { replies } from "./replies.ts";

const ParamValue = z.union([z.number(), z.string(), z.boolean()]);
const Entities = z.object({ version: z.number().int().positive(), entities: z.array(EntityRefSchema).min(1).max(50) });
/** A version number in the URL or query string. */
const Seq = z.coerce.number().int().positive();
const tags = ["projects"];

declare module "fastify" {
    interface FastifyRequest {
        /** The project an /api/projects/:id route names, already checked against the caller. */
        project: ProjectSummary;
        /** What the caller is to it. */
        role: ProjectRole;
    }
    interface FastifyContextConfig {
        /** What a project route does with the project, and so who may call it (workspace.ts, `Access`); unset: it changes it. */
        access?: Access;
    }
}

/** A route that only reads the project: everyone it is shared with may call it. */
const viewing = { access: "view" } as const;

/**
 * One project's routes, registered under /api/projects/:id. Every request resolves the caller and the project first,
 * so a handler only sees `req.project` once the caller may do what the route does (its `access`; unset, it changes the
 * project). A project the caller can't see is a 404, like a missing one; one shared with them to view refuses a change
 * with 403.
 */
export const projectRoutes: FastifyPluginAsyncZod = async (app) => {
    const { workspace } = app;
    const mailer = new Mailer(app.log);
    app.decorateRequest("project", null as never);
    app.decorateRequest("role", null as never);
    app.addHook("onRequest", app.authenticate);
    app.addHook("onRequest", async (req) => {
        const access = req.routeOptions.config.access ?? "edit";
        ({ project: req.project, role: req.role } = await workspace.openProject(req.user, (req.params as { id: string }).id, access));
    });

    // "" rather than "/": the project itself is /api/projects/:id, without a trailing slash.
    app.get(
        "",
        {
            config: viewing,
            schema: { tags, summary: "Working files, revision, build status, latest version and edit lock", response: replies({ 200: ProjectDetailSchema }) },
        },
        async (req) => workspace.detail(req.project.id, req.role),
    );

    app.post(
        "/requirements",
        {
            schema: {
                tags,
                summary: "Edit a design check and build the updated files",
                body: RequirementEditSchema,
                response: replies({ 200: RequirementReportSchema }),
            },
        },
        async (req) => workspace.editRequirements(req.user, req.project.id, req.body.revision, req.body.version, req.body.change),
    );

    app.patch(
        "",
        {
            schema: {
                tags,
                summary: "Rename the project (its id, and so every URL, stays)",
                body: z.object({ name: z.string().trim().min(1).max(120) }),
                response: replies({ 200: ProjectSummarySchema }),
            },
        },
        async (req) => workspace.renameProject(req.user, req.project.id, req.body.name),
    );

    app.put(
        "/profile",
        {
            schema: {
                tags,
                summary: "Pick the printer, material and print settings the project builds for (without print it keeps its settings); it is rebuilt for them",
                body: z.object({ printerId: z.string(), materialId: z.string(), print: PrintSettingsSchema.optional() }),
                response: replies({ 200: ProfileReplySchema }),
            },
        },
        async (req) => {
            const { printerId, materialId, print } = req.body;
            const { profile, changed } = await workspace.setProjectProfile(req.user, req.project.id, printerId, materialId, print);
            // Its plates and clearances depend on the printer and material. The build reports through events.
            if (changed) workspace.rebuildForProfile(req.user, req.project.id).catch((err) => req.log.warn({ err }, "rebuild for the new printer failed"));
            return { profile };
        },
    );

    app.delete(
        "",
        {
            config: { access: "own" },
            schema: { tags, summary: "Delete the project with all its versions and links", response: replies({ 204: z.undefined() }) },
        },
        async (req, reply) => {
            await workspace.deleteProject(req.project.id);
            return reply.code(204).send();
        },
    );

    app.get(
        "/compare",
        {
            config: viewing,
            schema: {
                tags,
                summary: "Compare two saved assemblies",
                querystring: z.object({ from: Seq, to: Seq }),
                response: replies({ 200: ComparisonSchema }),
            },
        },
        async (req) => (await workspace.comparison(req.project.id, req.query.from, req.query.to)).delta,
    );
    app.get(
        "/versions",
        {
            config: viewing,
            schema: {
                tags,
                summary: "Up to 50 timeline entries, newest first",
                querystring: z.object({ before: Seq.optional() }),
                response: replies({ 200: z.array(TimelineEntrySchema) }),
            },
        },
        async (req) => workspace.versions(req.project.id, req.query.before),
    );
    app.get(
        "/versions/:seq",
        {
            config: viewing,
            schema: {
                tags,
                summary: "Checks and profile for a saved version",
                params: z.object({ id: z.string(), seq: Seq }),
                response: replies({ 200: VersionSummarySchema }),
            },
        },
        async (req) => workspace.versionSummary(req.project.id, req.params.seq),
    );

    // The mesh is stored as JSON and sent as that string, which the serializer leaves alone: the schema only describes it,
    // hence the cast.
    app.get(
        "/versions/:seq/mesh",
        {
            config: viewing,
            schema: {
                tags,
                summary: "A version's mesh",
                params: z.object({ id: z.string(), seq: Seq }),
                response: replies({ 200: MeshPayloadSchema }),
            },
        },
        async (req, reply) => {
            const data = await workspace.meshJson(req.project.id, req.params.seq);
            if (!data) throw new NotFoundError(`No mesh for v${req.params.seq}.`);
            // Versions never change, but they're the owner's: browsers may keep them, shared caches may not.
            return reply
                .header("content-type", "application/json")
                .header("cache-control", "private, max-age=31536000, immutable")
                .send(data as never);
        },
    );

    const Format = z.enum(["3mf", "stl", "step"]).default("3mf");

    app.get(
        "/download",
        {
            config: viewing,
            schema: {
                tags,
                summary: "Export a version as a file: 3MF or STL (one plate) or STEP (the assembly, or one plate)",
                querystring: z.object({ format: Format, version: Seq.optional(), plate: Seq.optional() }),
            },
        },
        async (req, reply) => {
            const { format, version, plate } = req.query;
            const out = await workspace.export(req.user, req.project.id, format, version, undefined, plate);
            return reply.header("content-type", "application/octet-stream").header("content-disposition", `attachment; filename="${out.name}"`).send(out.data);
        },
    );

    app.post(
        "/exports",
        {
            config: viewing,
            schema: {
                tags,
                summary: 'Export a version to a link that works without a session for a day ("Open in Bambu Studio" opens Bambu Studio\'s link to it)',
                body: z.object({ format: Format, version: Seq.optional(), plate: Seq.optional() }).default({ format: "3mf" }),
                response: replies({ 201: ExportReplySchema }),
            },
        },
        async (req, reply) => {
            const { format, version, plate } = req.body;
            const out = await workspace.export(req.user, req.project.id, format, version, undefined, plate);
            return reply.code(201).header("location", out.url).send({
                url: out.url,
                name: out.name,
                bytes: out.bytes,
                version: out.version,
                plate: out.plate,
                plates: out.plates,
                parts: out.parts,
                tooBig: out.tooBig,
            });
        },
    );

    app.get(
        "/estimates",
        {
            config: viewing,
            schema: {
                tags,
                summary: "What a plate of a version takes to print, if that has been worked out",
                querystring: z.object({ version: Seq, plate: Seq }),
                response: replies({ 200: EstimateReplySchema }),
            },
        },
        async (req) => workspace.estimateReply(req.project.id, req.query.version, req.query.plate),
    );

    app.post(
        "/estimates",
        {
            config: viewing,
            schema: {
                tags,
                summary: "Work out what a plate of a version takes to print. Still pending after 20 s: ask again",
                body: z.object({ version: Seq, plate: Seq }),
                response: replies({ 200: EstimateReplySchema }),
            },
        },
        async (req) => workspace.estimateReply(req.project.id, req.body.version, req.body.plate, 20_000),
    );

    // -- human edits: parameters, code, reverts -------------------------------------------

    app.post(
        "/preview",
        {
            schema: {
                tags,
                summary: "Build with parameter overrides and save nothing (a slider being dragged)",
                body: z.object({ overrides: z.record(z.string(), ParamValue) }),
                response: replies({ 200: PreviewReplySchema }),
            },
        },
        async (req) => {
            const result = await workspace.preview(req.user, req.project.id, req.body.overrides);
            return { ok: result.ok, mesh: result.mesh, parts: result.parts, error: result.error, durationMs: result.durationMs };
        },
    );

    app.post(
        "/params",
        {
            schema: {
                tags,
                summary: "Set a parameter: rewrites its default in the code and builds a version (a slider released)",
                body: z.object({ name: z.string().min(1), value: ParamValue }),
                response: replies({ 200: BuildReplySchema }),
            },
        },
        async (req) => {
            const outcome = await workspace.setParam(req.user, req.project.id, req.body.name, req.body.value);
            return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
        },
    );

    app.get(
        "/versions/:seq/files",
        {
            config: viewing,
            schema: {
                tags,
                summary: "Read a version's source files",
                params: z.object({ id: z.string(), seq: Seq }),
                response: replies({ 200: z.record(z.string(), z.string()) }),
            },
        },
        async (req) => (await workspace.version(req.project.id, req.params.seq)).files,
    );

    app.patch(
        "/files",
        {
            schema: {
                tags,
                summary: "Save working files without building",
                body: z.object({
                    revision: z.number().int().nonnegative(),
                    files: z.array(z.object({ path: z.string(), base: z.string().nullable(), content: z.string().nullable() })).min(1),
                }),
                response: replies({ 200: z.object({ revision: z.number() }) }),
            },
        },
        async (req) => workspace.saveDraft(req.user, req.project.id, req.body.revision, req.body.files),
    );

    app.post(
        "/build",
        {
            schema: {
                tags,
                summary: "Build a saved working revision",
                body: z.object({ revision: z.number().int().nonnegative() }),
                response: replies({ 200: BuildReplySchema }),
            },
        },
        async (req) => {
            const outcome = await workspace.build(req.user, req.project.id, "Built working files", "user", req.body.revision);
            return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, unchanged: outcome.unchanged, error: outcome.result.error };
        },
    );

    app.post(
        "/revert",
        {
            schema: {
                tags,
                summary: "Restore an earlier version's files and build them as a new version",
                body: z.object({ version: z.number().int().positive(), revision: z.number().int().nonnegative() }),
                response: replies({ 200: BuildReplySchema }),
            },
        },
        async (req) => {
            const outcome = await workspace.revert(req.user, req.project.id, req.body.version, "user", req.body.revision);
            return { ok: outcome.result.ok, version: outcome.version?.seq ?? null, error: outcome.result.error };
        },
    );

    // -- picking and links ------------------------------------------------------------------

    app.post(
        "/describe",
        {
            config: viewing,
            schema: { tags, summary: "Describe picked faces, edges and vertices", body: Entities, response: replies({ 200: DescribeReplySchema }) },
        },
        async (req) => ({ entities: await workspace.describe(req.user, req.project.id, req.body.version, req.body.entities) }),
    );

    app.post(
        "/links",
        {
            config: viewing,
            schema: {
                tags,
                summary: "Make an immutable link to picked entities",
                body: Entities.extend({ camera: CameraSpecSchema.nullable().optional() }),
                response: replies({ 201: LinkRecordSchema }),
            },
        },
        async (req, reply) => {
            const link = await workspace.createLink(req.user, req.project.id, req.body.version, req.body.entities, req.body.camera ?? null);
            return reply.code(201).header("location", `/api/links/${link.id}`).send(link);
        },
    );

    // -- sharing: who else sees the project ---------------------------------------------------

    const owning = { access: "own" } as const;
    const MemberParams = z.object({ id: z.string(), email: z.string() });

    app.get(
        "/members",
        { config: owning, schema: { tags, summary: "Who the project is shared with", response: replies({ 200: z.array(ProjectMemberSchema) }) } },
        async (req) => workspace.members(req.project.id),
    );

    app.post(
        "/members",
        {
            config: owning,
            schema: {
                tags,
                summary:
                    "Share the project with an address, to view (the default) or to edit; a new one gets an email with the project's link. One it's already shared with keeps its role (PATCH changes it)",
                body: z.object({ email: z.email().max(254), role: MemberRoleSchema.default("viewer") }),
                response: replies({ 200: ProjectMemberSchema, 201: ProjectMemberSchema }),
            },
        },
        async (req, reply) => {
            // Nobody else can sign in to a server without sign-in, so there's nobody to share with.
            if (!config.signIn) throw new UserFacingError("Nobody else can sign in to this copy of Infill, so there's nobody to share projects with.");
            const { member, invited } = await workspace.share(req.user, req.project.id, req.body.email, req.body.role);
            if (!invited) return member;
            const owner = await workspace.store.contact(req.user.id);
            mailer.later(
                mailer.projectInvite(member.email, {
                    from: owner?.name.trim() || "Someone",
                    project: req.project.name,
                    url: `${config.publicUrl}/p/${req.project.id}`,
                    canEdit: member.role === "editor",
                }),
            );
            return reply.code(201).send(member);
        },
    );

    app.patch(
        "/members/:email",
        {
            config: owning,
            schema: {
                tags,
                summary: "Change what someone the project is shared with may do",
                params: MemberParams,
                body: z.object({ role: MemberRoleSchema }),
                response: replies({ 200: ProjectMemberSchema }),
            },
        },
        async (req) => workspace.setRole(req.project.id, req.params.email, req.body.role),
    );

    app.delete(
        "/members/:email",
        {
            config: owning,
            schema: { tags, summary: "Stop sharing the project with an address", params: MemberParams, response: replies({ 204: z.undefined() }) },
        },
        async (req, reply) => {
            await workspace.unshare(req.project.id, req.params.email);
            return reply.code(204).send();
        },
    );

    app.delete(
        "/membership",
        { config: viewing, schema: { tags, summary: "Leave a project shared with the caller", response: replies({ 204: z.undefined() }) } },
        async (req, reply) => {
            await workspace.leave(req.user, req.project.id);
            return reply.code(204).send();
        },
    );
};
