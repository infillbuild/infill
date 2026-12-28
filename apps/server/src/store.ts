import {
    makeProfile,
    printedParts,
    profileKey,
    type BuildChecks,
    type BuildStatus,
    type MeshPayload,
    type TimelineEntry,
    type CameraSpec,
    type EntityDescriptor,
    type LatestBuild,
    type Param,
    type PartSummary,
    type PrinterProfile,
    type Person,
    type PrintEstimate,
    type PrintSettings,
    type ProjectMember,
    type ProjectSummary,
    type VersionSummary,
} from "@infill/schemas";
import { sql, type Kysely, type Selectable } from "kysely";
import type { BlobStore } from "./blobs.ts";
import { versionJsonBytes, type Author, type ChangeKind, type Database, type Db } from "./db.ts";
import { newId } from "./ids.ts";

export type VersionRecord = VersionSummary & {
    /** The person who made it, or whose agent did. */
    authorId: string | null;
    geometryDigest?: string;
    savedPlates?: MeshPayload["plates"];
    files: Record<string, string>;
    overrides: Record<string, unknown>;
};

/** A link as stored; the URL is derived from the server's public URL when served. */
export type StoredLink = {
    id: string;
    projectId: string;
    seq: number;
    createdAt: string;
    label: string;
    entities: EntityDescriptor[];
    camera: CameraSpec | null;
};

/**
 * A change to a project, for since_last: who made it (`userId`, or their agent when `author` is "agent"), and, for a
 * change meant for one person's agents only (`to`), whose.
 */
export type ChangeRecord = {
    id: string;
    projectId: string;
    at: string;
    kind: ChangeKind;
    text: string;
    userId: string | null;
    author: Author;
    to: string | null;
};

/** Our tables, and the part of Better Auth's `user` table the store reads: names, for who made a version. */
type WithUsers = Database & { user: { id: string; name: string } };

/** A version row with the name of the person who made it, or whose agent did. */
type VersionRow = Selectable<Database["versions"]> & { by_name: string | null };

const byOf = (r: { author_id: string | null; by_name: string | null }): Person | null => (r.author_id ? { id: r.author_id, name: r.by_name ?? "" } : null);

/** Who changed a project's files last: the agent or a person, as which user, and when. Drives the edit lock. */
export type LastEdit = { by: Author; userId: string | null; at: string };

/** What someone a project is shared with may do there. */
export type MemberRole = Database["project_members"]["role"];

/** A user's total of one kind of usage (db.ts, `usage_days`) over some days. */
export type UsageTotal = { userId: string; kind: string; count: number; ms: number };

/** What a user keeps here. */
export type StoredTotal = { projects: number; versions: number; bytes: number };

/** The day usage counts towards, in UTC. */
export function usageDay(at: Date): string {
    return at.toISOString().slice(0, 10);
}

/** A printer and material, by id: a project's, or a user's default for new projects. */
export type PrinterChoice = { printer: string; material: string };

/**
 * The store, on the shared Kysely database (db.ts). Users are Better Auth's, in the same database; every project has
 * an owner among them. Async throughout, so the dialect underneath can be swapped (Postgres for hosting). A version's
 * mesh is a blob (meshes/<project>/<seq>.json, blobs.ts), most of a project's data, kept out of the database.
 */
export class Store {
    constructor(
        private readonly db: Db,
        private readonly blobs: BlobStore,
    ) {}

    /** The database, with Better Auth's user names readable (for who made a version). */
    private get users(): Kysely<WithUsers> {
        return this.db;
    }

    // -- projects -------------------------------------------------------------

    /** Projects with their latest version number. */
    private projects() {
        return this.db
            .selectFrom("projects as p")
            .select(["p.id", "p.name", "p.created_at", "p.updated_at"])
            .select((eb) =>
                eb
                    .selectFrom("versions as v")
                    .select((v) => v.fn.max("v.seq").as("m"))
                    .whereRef("v.project_id", "=", "p.id")
                    .as("latest"),
            );
    }

    async listProjects(ownerId: string): Promise<ProjectSummary[]> {
        const rows = await this.projects().where("p.owner_id", "=", ownerId).orderBy("p.updated_at", "desc").execute();
        return rows.map(toProject);
    }

    /** The latest version of each of these projects, summarized for the browser's project cards. */
    async latestBuilds(projectIds: string[]): Promise<Map<string, LatestBuild>> {
        if (projectIds.length === 0) return new Map();
        const rows = await this.users
            .selectFrom("versions as v")
            .leftJoin("user as u", "u.id", "v.author_id")
            .select(["v.project_id", "v.seq", "v.author", "v.author_id", "u.name as by_name", "v.summary", "v.created_at", "v.result"])
            .where("v.project_id", "in", projectIds)
            .where((eb) =>
                eb(
                    "v.seq",
                    "=",
                    eb
                        .selectFrom("versions as w")
                        .select((w) => w.fn.max("w.seq").as("m"))
                        .whereRef("w.project_id", "=", "v.project_id"),
                ),
            )
            .execute();
        return new Map(
            rows.map((r) => {
                const result = JSON.parse(r.result) as { parts: StoredPart[]; warnings: string[]; problems?: string[] };
                return [
                    r.project_id,
                    {
                        seq: r.seq,
                        author: r.author,
                        by: byOf(r),
                        summary: r.summary,
                        createdAt: r.created_at,
                        problems: result.problems?.length ?? 0,
                        warnings: result.warnings.length,
                        supports: printedParts(withKinds(result.parts)).some((p) => p.supports === "needed"),
                    },
                ];
            }),
        );
    }

    async getProject(id: string): Promise<ProjectSummary | null> {
        const row = await this.projects().where("p.id", "=", id).executeTakeFirst();
        return row ? toProject(row) : null;
    }

    /** The user who owns the project, or null when there is no such project. */
    async projectOwner(id: string): Promise<string | null> {
        const row = await this.db.selectFrom("projects").select("owner_id").where("id", "=", id).executeTakeFirst();
        return row?.owner_id ?? null;
    }

    async createProject(id: string, ownerId: string, name: string, printer: PrinterChoice): Promise<ProjectSummary> {
        const now = new Date().toISOString();
        await this.db
            .insertInto("projects")
            .values({ id, owner_id: ownerId, name, created_at: now, updated_at: now, ...printer })
            .execute();
        return (await this.getProject(id))!;
    }

    async projectPrinter(id: string): Promise<(PrinterChoice & { print: PrintSettings }) | null> {
        const row = await this.db.selectFrom("projects").select(["printer", "material", "print_settings"]).where("id", "=", id).executeTakeFirst();
        return row ? { printer: row.printer, material: row.material, print: JSON.parse(row.print_settings) as PrintSettings } : null;
    }

    async setProjectPrinter(id: string, { printer, material, print }: PrinterChoice & { print: PrintSettings }): Promise<void> {
        await this.db
            .updateTable("projects")
            .set({ printer, material, print_settings: JSON.stringify(print) })
            .where("id", "=", id)
            .execute();
    }

    async renameProject(id: string, name: string): Promise<void> {
        await this.db.updateTable("projects").set({ name, updated_at: new Date().toISOString() }).where("id", "=", id).execute();
    }

    async touchProject(id: string, db: Db = this.db): Promise<void> {
        await db.updateTable("projects").set({ updated_at: new Date().toISOString() }).where("id", "=", id).execute();
    }

    /** Remove a project and everything that belongs to it: its rows in one transaction, then its meshes. */
    async deleteProject(id: string): Promise<void> {
        await this.db.transaction().execute(async (trx) => {
            for (const table of ["files", "versions", "links", "changes", "tool_calls", "project_members"] as const) {
                await trx.deleteFrom(table).where("project_id", "=", id).execute();
            }
            // Agent cursors go with it (they reference the project).
            await trx.deleteFrom("projects").where("id", "=", id).execute();
        });
        await this.blobs.deletePrefix(`meshes/${id}/`);
    }

    async lastEdit(projectId: string): Promise<LastEdit | null> {
        const row = await this.db
            .selectFrom("projects")
            .select(["last_edit_by", "last_edit_user_id", "last_edit_at"])
            .where("id", "=", projectId)
            .executeTakeFirst();
        if (!row?.last_edit_by || !row.last_edit_at) return null;
        return { by: row.last_edit_by, userId: row.last_edit_user_id, at: row.last_edit_at };
    }

    async workingState(projectId: string) {
        const r = await this.db.selectFrom("projects").select(["revision", "build_status"]).where("id", "=", projectId).executeTakeFirstOrThrow();
        const build: BuildStatus = r.build_status ? (JSON.parse(r.build_status) as BuildStatus) : { state: "idle" };
        return { revision: r.revision, build };
    }

    async setBuildStatus(projectId: string, status: BuildStatus, db: Db = this.db) {
        await db
            .updateTable("projects")
            .set({ build_status: status.state === "idle" ? null : JSON.stringify(status) })
            .where("id", "=", projectId)
            .execute();
    }

    async recoverInterruptedBuilds() {
        const rows = await this.db.selectFrom("projects").select(["id", "build_status"]).where("build_status", "is not", null).execute();
        for (const row of rows) {
            const build = JSON.parse(row.build_status!) as BuildStatus;
            if (build.state === "building")
                await this.setBuildStatus(row.id, {
                    state: "failed",
                    revision: build.revision,
                    at: new Date().toISOString(),
                    error: {
                        type: "Interrupted",
                        message: "Server restarted during the build. Build again.",
                        line: null,
                        file: null,
                        code: null,
                        traceback: "",
                    },
                });
        }
    }

    async setLastEdit(projectId: string, by: Author, userId: string, db: Db = this.db): Promise<void> {
        await db
            .updateTable("projects")
            .set({ last_edit_by: by, last_edit_user_id: userId, last_edit_at: new Date().toISOString() })
            .where("id", "=", projectId)
            .execute();
    }

    // -- sharing ----------------------------------------------------------------
    // A project is shared with addresses (project_members). The first account whose verified address matches one takes
    // that invite (user_id), and from then on the project is shared with that account.

    /** Who the project is shared with, in the order they were invited. */
    async members(projectId: string): Promise<ProjectMember[]> {
        const rows = await this.db
            .selectFrom("project_members")
            .select(["email", "role", "invited_at"])
            .where("project_id", "=", projectId)
            .orderBy("invited_at")
            .execute();
        return rows.map((r) => ({ email: r.email, role: r.role, invitedAt: r.invited_at }));
    }

    /**
     * Shares the project with an address: "added", or "shared" when it already is with one that matches it (the same
     * key), or "full" when it is shared with `max` addresses. In one transaction, so two at once can't both add the same
     * address or go past `max`.
     */
    addMember(projectId: string, email: string, key: string, role: MemberRole, max: number): Promise<"added" | "shared" | "full"> {
        return this.db.transaction().execute(async (trx) => {
            const keys = await trx.selectFrom("project_members").select("email_key").where("project_id", "=", projectId).execute();
            if (keys.some((r) => r.email_key === key)) return "shared";
            if (keys.length >= max) return "full";
            await trx
                .insertInto("project_members")
                .values({ project_id: projectId, email, email_key: key, role, user_id: null, invited_at: new Date().toISOString() })
                .execute();
            return "added";
        });
    }

    /** Changes what someone the project is shared with may do. Says who had taken the invite (null: nobody yet), or undefined if there was none. */
    async setMemberRole(projectId: string, key: string, role: MemberRole): Promise<string | null | undefined> {
        const row = await this.db
            .selectFrom("project_members")
            .select("user_id")
            .where("project_id", "=", projectId)
            .where("email_key", "=", key)
            .executeTakeFirst();
        if (!row) return undefined;
        await this.db.updateTable("project_members").set({ role }).where("project_id", "=", projectId).where("email_key", "=", key).execute();
        return row.user_id;
    }

    /** Stops sharing the project with an address. Says who had taken the invite (null: nobody yet), or undefined if there was none. */
    async removeMember(projectId: string, key: string): Promise<string | null | undefined> {
        const row = await this.db
            .selectFrom("project_members")
            .select("user_id")
            .where("project_id", "=", projectId)
            .where("email_key", "=", key)
            .executeTakeFirst();
        if (!row) return undefined;
        await this.db.deleteFrom("project_members").where("project_id", "=", projectId).where("email_key", "=", key).execute();
        return row.user_id;
    }

    /** The user leaves a project shared with them. False when it wasn't. */
    async leave(projectId: string, userId: string): Promise<boolean> {
        const result = await this.db.deleteFrom("project_members").where("project_id", "=", projectId).where("user_id", "=", userId).executeTakeFirst();
        return Number(result.numDeletedRows) > 0;
    }

    /** The user takes every invite to their address that no account has taken yet. Returns how many. */
    async claimInvites(userId: string, key: string): Promise<number> {
        const result = await this.db
            .updateTable("project_members")
            .set({ user_id: userId })
            .where("email_key", "=", key)
            .where("user_id", "is", null)
            // Not on their own projects: an owner who invited an address and then moved their account to it stays the owner.
            .where("project_id", "not in", (eb) => eb.selectFrom("projects").select("id").where("owner_id", "=", userId))
            .executeTakeFirst();
        return Number(result.numUpdatedRows);
    }

    /** The user's role in a project shared with them; null when it isn't shared with them. */
    async memberRole(projectId: string, userId: string): Promise<MemberRole | null> {
        const row = await this.db
            .selectFrom("project_members")
            .select("role")
            .where("project_id", "=", projectId)
            .where("user_id", "=", userId)
            .executeTakeFirst();
        return row?.role ?? null;
    }

    /** The accounts the project is shared with (the invites taken), or those with one of these roles. */
    async memberUsers(projectId: string, roles?: MemberRole[]): Promise<string[]> {
        const rows = await this.db
            .selectFrom("project_members")
            .select("user_id")
            .where("project_id", "=", projectId)
            .where("user_id", "is not", null)
            .$if(roles !== undefined, (q) => q.where("role", "in", roles!))
            .execute();
        return rows.map((r) => r.user_id!);
    }

    /** The projects shared with the user, with their role and the owner. */
    async sharedWith(userId: string): Promise<(ProjectSummary & { role: MemberRole; ownerId: string })[]> {
        const rows = await this.projects()
            .innerJoin("project_members as m", "m.project_id", "p.id")
            .select(["m.role", "p.owner_id"])
            .where("m.user_id", "=", userId)
            .orderBy("p.updated_at", "desc")
            .execute();
        return rows.map((r) => ({ ...toProject(r), role: r.role, ownerId: r.owner_id }));
    }

    // -- users ------------------------------------------------------------------

    /** The user's address, when it is verified (an address signing in with a password, or one Google or GitHub vouches for). */
    async verifiedEmail(userId: string): Promise<string | null> {
        const row: { email: string; emailVerified: number | boolean } | undefined = await (this.db as Kysely<any>)
            .selectFrom("user")
            .select(["email", "emailVerified"])
            .where("id", "=", userId)
            .executeTakeFirst();
        return row?.emailVerified ? row.email : null;
    }

    /** The account with this address, if it is verified. */
    async userWithEmail(email: string): Promise<string | null> {
        // The flag is checked here rather than in SQL: SQLite keeps it as a number, Postgres would as a boolean.
        const row: { id: string; emailVerified: number | boolean } | undefined = await (this.db as Kysely<any>)
            .selectFrom("user")
            .select(["id", "emailVerified"])
            .where((eb) => eb(eb.fn("lower", ["email"]), "=", email.toLowerCase()))
            .executeTakeFirst();
        return row?.emailVerified ? row.id : null;
    }

    /** The user's default printer and material, which new projects start with; null until they pick one. */
    async defaultPrinter(userId: string): Promise<PrinterChoice | null> {
        const row = await this.db.selectFrom("user_settings").select(["printer", "material"]).where("user_id", "=", userId).executeTakeFirst();
        return row ?? null;
    }

    async setDefaultPrinter(userId: string, printer: PrinterChoice): Promise<void> {
        await this.db
            .insertInto("user_settings")
            .values({ user_id: userId, ...printer })
            .onConflict((oc) => oc.column("user_id").doUpdateSet(printer))
            .execute();
    }

    // -- files ----------------------------------------------------------------

    async getFiles(projectId: string): Promise<Record<string, string>> {
        const rows = await this.db.selectFrom("files").select(["path", "content"]).where("project_id", "=", projectId).orderBy("path").execute();
        return Object.fromEntries(rows.map((r) => [r.path, r.content]));
    }

    async putFile(projectId: string, filePath: string, content: string, db: Db = this.db): Promise<void> {
        await db
            .insertInto("files")
            .values({ project_id: projectId, path: filePath, content })
            .onConflict((oc) => oc.columns(["project_id", "path"]).doUpdateSet({ content }))
            .execute();
        await this.touchProject(projectId, db);
    }

    async commitFiles(projectId: string, files: Record<string, string>, by: Author, userId: string, replace = false, note?: string): Promise<void> {
        await this.db.transaction().execute(async (trx) => {
            if (replace) await trx.deleteFrom("files").where("project_id", "=", projectId).execute();
            for (const [p, c] of Object.entries(files)) await this.putFile(projectId, p, c, trx);
            await this.setLastEdit(projectId, by, userId, trx);
            if (note) await this.addChange(projectId, userId, "code", note, trx);
            await trx
                .updateTable("projects")
                .set({ revision: sql<number>`revision + 1` })
                .where("id", "=", projectId)
                .execute();
        });
    }

    // -- versions -------------------------------------------------------------

    /**
     * The mesh goes first, then the version that points at it: if the version fails, the mesh is left for the next one
     * to replace. The caller makes the project's versions one at a time (Workspace's build lock), so the next number is
     * free.
     */
    async addVersion(v: Omit<VersionRecord, "seq" | "createdAt" | "profileKey" | "by"> & { mesh: unknown }): Promise<VersionRecord> {
        const result = JSON.stringify({
            geometryDigest: v.geometryDigest,
            requirements: v.requirements,
            parts: v.parts,
            params: v.params,
            warnings: v.warnings,
            profile: v.profile,
            problems: v.problems,
            assembly: v.assembly,
            instances: v.instances,
            joints: v.joints,
            plates: v.plates,
        });
        const seq = (await this.latestSeq(v.projectId)) + 1;
        const mesh = JSON.stringify(v.mesh);
        const files = JSON.stringify(v.files);
        const overrides = JSON.stringify(v.overrides);
        await this.blobs.put(meshKey(v.projectId, seq), mesh);
        await this.db.transaction().execute(async (trx) => {
            await trx
                .insertInto("versions")
                .values({
                    project_id: v.projectId,
                    seq,
                    author: v.author,
                    author_id: v.authorId,
                    summary: v.summary,
                    created_at: new Date().toISOString(),
                    files,
                    overrides,
                    result,
                    bytes: Buffer.byteLength(mesh) + versionJsonBytes(files, overrides, result),
                })
                .execute();
            await this.touchProject(v.projectId, trx);
            await this.setBuildStatus(v.projectId, { state: "idle" }, trx);
        });
        return (await this.getVersion(v.projectId, seq))!;
    }

    async latestSeq(projectId: string, db: Db = this.db): Promise<number> {
        const row = await db
            .selectFrom("versions")
            .select((eb) => eb.fn.max("seq").as("seq"))
            .where("project_id", "=", projectId)
            .executeTakeFirst();
        return row?.seq ?? 0;
    }

    async getVersion(projectId: string, seq: number): Promise<VersionRecord | null> {
        const row = await this.users
            .selectFrom("versions as v")
            .leftJoin("user as u", "u.id", "v.author_id")
            .selectAll("v")
            .select("u.name as by_name")
            .where("v.project_id", "=", projectId)
            .where("v.seq", "=", seq)
            .executeTakeFirst();
        return row ? toVersion(row) : null;
    }

    /** Only verification metadata changes. Keep the original checks and working snapshot. */
    async rememberGeometry(projectId: string, seq: number, geometryDigest: string, savedPlates?: MeshPayload["plates"]) {
        await this.db.transaction().execute(async (trx) => {
            const row = await trx.selectFrom("versions").select("result").where("project_id", "=", projectId).where("seq", "=", seq).executeTakeFirstOrThrow();
            const result = JSON.stringify({ ...JSON.parse(row.result), geometryDigest, savedPlates });
            await trx.updateTable("versions").set({ result }).where("project_id", "=", projectId).where("seq", "=", seq).execute();
        });
    }

    async getEstimate(projectId: string, seq: number, plate: number, settings: string): Promise<PrintEstimate | null> {
        const row = await this.db
            .selectFrom("estimates")
            .select("result")
            .where("project_id", "=", projectId)
            .where("seq", "=", seq)
            .where("plate", "=", plate)
            .where("settings", "=", settings)
            .executeTakeFirst();
        return row ? (JSON.parse(row.result) as PrintEstimate) : null;
    }

    async addEstimate(projectId: string, seq: number, plate: number, settings: string, estimate: PrintEstimate): Promise<void> {
        await this.db
            .insertInto("estimates")
            .values({ project_id: projectId, seq, plate, settings, result: JSON.stringify(estimate) })
            .onConflict((oc) => oc.columns(["project_id", "seq", "plate", "settings"]).doNothing())
            .execute();
    }

    async listVersions(projectId: string, before?: number): Promise<TimelineEntry[]> {
        let q = this.users
            .selectFrom("versions as v")
            .leftJoin("user as u", "u.id", "v.author_id")
            .select(["v.seq", "v.author", "v.author_id", "u.name as by_name", "v.summary", "v.created_at"])
            .where("v.project_id", "=", projectId);
        if (before !== undefined) q = q.where("v.seq", "<", before);
        const rows = await q.orderBy("v.seq", "desc").limit(50).execute();
        return rows.map((r) => ({ seq: r.seq, author: r.author, by: byOf(r), summary: r.summary, createdAt: r.created_at }));
    }

    /** A version's mesh as JSON, or null when there is no such version. */
    async getMesh(projectId: string, seq: number): Promise<string | null> {
        // A mesh whose version didn't make it isn't one.
        const version = await this.db.selectFrom("versions").select("seq").where("project_id", "=", projectId).where("seq", "=", seq).executeTakeFirst();
        if (!version) return null;
        return (await this.blobs.get(meshKey(projectId, seq)))?.toString("utf8") ?? null;
    }

    // -- links (immutable) ------------------------------------------------------

    async addLink(link: StoredLink): Promise<void> {
        await this.db
            .insertInto("links")
            .values({
                id: link.id,
                project_id: link.projectId,
                seq: link.seq,
                created_at: link.createdAt,
                label: link.label,
                entities: JSON.stringify(link.entities),
                camera: link.camera ? JSON.stringify(link.camera) : null,
            })
            .execute();
    }

    async getLink(id: string): Promise<StoredLink | null> {
        const row = await this.db.selectFrom("links").selectAll().where("id", "=", id).executeTakeFirst();
        if (!row) return null;
        return {
            id: row.id,
            projectId: row.project_id,
            seq: row.seq,
            createdAt: row.created_at,
            label: row.label,
            entities: JSON.parse(row.entities) as EntityDescriptor[],
            camera: row.camera ? (JSON.parse(row.camera) as CameraSpec) : null,
        };
    }

    // -- what agents do ----------------------------------------------------------

    private nextPayloadSweep = 0;

    /** Keep call metadata. Only new payloads have a retention deadline. */
    async expireToolPayloads(now: Date) {
        await this.db
            .updateTable("tool_calls")
            .set({ arguments: "{}", result: "[]", payload_expires_at: null })
            .where("payload_expires_at", "<=", now.toISOString())
            .execute();
    }

    /** An MCP tool call, kept with its project (or its user, if it worked on no project). */
    async addToolCall(call: {
        userId: string;
        projectId: string | null;
        tool: string;
        args: string;
        result: string;
        failed: boolean;
        durationMs: number;
    }): Promise<void> {
        const now = Date.now();
        if (now >= this.nextPayloadSweep) {
            this.nextPayloadSweep = now + 3600000;
            await this.expireToolPayloads(new Date(now));
        }
        await this.db
            .insertInto("tool_calls")
            .values({
                id: newId(),
                user_id: call.userId,
                project_id: call.projectId,
                at: new Date().toISOString(),
                tool: call.tool,
                payload_expires_at: new Date(now + 30 * 86400000).toISOString(),
                arguments: call.args,
                result: call.result,
                outcome: call.failed ? "error" : "ok",
                duration_ms: Math.round(call.durationMs),
            })
            .execute();
    }

    // -- usage ------------------------------------------------------------------

    /**
     * Adds to what the project's owner used today: one more of `kind`, and the time it took. The owner, whoever asked for
     * the work: it's their project's worker that ran. Nothing for a project that is gone.
     */
    async recordUsage(projectId: string, kind: string, ms: number, now = new Date()): Promise<void> {
        const owner = await this.projectOwner(projectId);
        if (!owner) return;
        const spent = Math.max(0, Math.round(ms));
        await this.db
            .insertInto("usage_days")
            .values({ user_id: owner, day: usageDay(now), kind, count: 1, ms: spent })
            .onConflict((oc) =>
                oc.columns(["user_id", "day", "kind"]).doUpdateSet((eb) => ({ count: eb("usage_days.count", "+", 1), ms: eb("usage_days.ms", "+", spent) })),
            )
            .execute();
    }

    /** What each user used from `fromDay` on ("2026-12-01"), by kind. */
    async usageSince(fromDay: string): Promise<UsageTotal[]> {
        const rows = await this.db
            .selectFrom("usage_days")
            .select(["user_id", "kind"])
            .select((eb) => [eb.fn.sum("count").as("count"), eb.fn.sum("ms").as("ms")])
            .where("day", ">=", fromDay)
            .groupBy(["user_id", "kind"])
            .execute();
        return rows.map((r) => ({ userId: r.user_id, kind: r.kind, count: Number(r.count), ms: Number(r.ms) }));
    }

    /** What each user keeps here: their projects, and the versions and bytes in them. With `only`, just that user. */
    async storageByUser(only?: string): Promise<Map<string, StoredTotal>> {
        const projects = await this.db
            .selectFrom("projects")
            .select("owner_id")
            .select((eb) => eb.fn.countAll().as("projects"))
            .$if(only !== undefined, (q) => q.where("owner_id", "=", only!))
            .groupBy("owner_id")
            .execute();
        const versions = await this.db
            .selectFrom("versions as v")
            .innerJoin("projects as p", "p.id", "v.project_id")
            .select("p.owner_id")
            .select((eb) => [eb.fn.countAll().as("versions"), eb.fn.sum("v.bytes").as("bytes")])
            .$if(only !== undefined, (q) => q.where("p.owner_id", "=", only!))
            .groupBy("p.owner_id")
            .execute();
        const totals = new Map<string, StoredTotal>(projects.map((r) => [r.owner_id, { projects: Number(r.projects), versions: 0, bytes: 0 }]));
        for (const r of versions) Object.assign(totals.get(r.owner_id)!, { versions: Number(r.versions), bytes: Number(r.bytes) });
        return totals;
    }

    /** What one user keeps here. */
    async storedBy(userId: string): Promise<StoredTotal> {
        return (await this.storageByUser(userId)).get(userId) ?? { projects: 0, versions: 0, bytes: 0 };
    }

    // -- accounts the limits don't apply to ---------------------------------------

    async isExempt(userId: string): Promise<boolean> {
        return Boolean(await this.db.selectFrom("limit_exemptions").select("user_id").where("user_id", "=", userId).executeTakeFirst());
    }

    /** Lifts the limits for a user, or puts them back. Lifting twice keeps the first date. */
    async setExempt(userId: string, exempt: boolean, now = new Date()): Promise<void> {
        if (!exempt) {
            await this.db.deleteFrom("limit_exemptions").where("user_id", "=", userId).execute();
            return;
        }
        await this.db
            .insertInto("limit_exemptions")
            .values({ user_id: userId, since: now.toISOString() })
            .onConflict((oc) => oc.column("user_id").doNothing())
            .execute();
    }

    async exemptions(): Promise<{ userId: string; since: string }[]> {
        const rows = await this.db.selectFrom("limit_exemptions").select(["user_id", "since"]).orderBy("since").execute();
        return rows.map((r) => ({ userId: r.user_id, since: r.since }));
    }

    /** A user's name and address, from Better Auth's table: only read here, to say who is asking. */
    async contact(userId: string): Promise<{ name: string; email: string } | null> {
        const row: { name: string; email: string } | undefined = await (this.db as Kysely<any>)
            .selectFrom("user")
            .select(["name", "email"])
            .where("id", "=", userId)
            .executeTakeFirst();
        return row ?? null;
    }

    // -- changes (since_last) ---------------------------------------------------

    /** Records a change by a person, or by their agent (`author`); with `to`, it is only for that person's agents. */
    async addChange(
        projectId: string,
        userId: string,
        kind: ChangeKind,
        text: string,
        db: Db = this.db,
        { author = "user", to = null }: { author?: Author; to?: string | null } = {},
    ): Promise<ChangeRecord> {
        const change: ChangeRecord = { id: newId(), projectId, at: new Date().toISOString(), kind, text, userId, author, to };
        await db
            .insertInto("changes")
            .values({ id: change.id, project_id: projectId, user_id: userId, at: change.at, kind, text, author, to_user_id: to })
            .execute();
        return change;
    }

    /** Changes after `cursor` in one project. */
    async changesSince(cursor: string, projectId: string, limit = 100): Promise<ChangeRecord[]> {
        const rows = await this.db
            .selectFrom("changes")
            .select(["id", "project_id", "at", "kind", "text", "user_id", "author", "to_user_id"])
            .where("id", ">", cursor)
            .where("project_id", "=", projectId)
            .limit(limit)
            .orderBy("id")
            .execute();
        return rows.map((r) => ({
            id: r.id,
            projectId: r.project_id,
            at: r.at,
            kind: r.kind,
            text: r.text,
            userId: r.user_id,
            author: r.author,
            to: r.to_user_id,
        }));
    }

    /** The newest change's id; "" (before every id) while there is none. */
    async latestChangeId(): Promise<string> {
        const row = await this.db
            .selectFrom("changes")
            .select((eb) => eb.fn.max("id").as("id"))
            .executeTakeFirst();
        return row?.id ?? "";
    }

    /** The last change the user's agent was told about in the project; null before its first call there. */
    async cursor(userId: string, projectId: string): Promise<string | null> {
        const row = await this.db
            .selectFrom("agent_cursors")
            .select("change_id")
            .where("user_id", "=", userId)
            .where("project_id", "=", projectId)
            .executeTakeFirst();
        return row?.change_id ?? null;
    }

    async setCursor(userId: string, projectId: string, changeId: string): Promise<void> {
        await this.db
            .insertInto("agent_cursors")
            .values({ user_id: userId, project_id: projectId, change_id: changeId })
            .onConflict((oc) => oc.columns(["user_id", "project_id"]).doUpdateSet({ change_id: changeId }).where("agent_cursors.change_id", "<", changeId))
            .execute();
    }
}

function toProject(r: { id: string; name: string; created_at: string; updated_at: string; latest: number | null }): ProjectSummary {
    return { id: r.id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at, latestVersion: r.latest ?? null };
}

function toVersion(r: VersionRow): VersionRecord {
    const result = JSON.parse(r.result) as {
        geometryDigest?: string;
        requirements?: VersionSummary["requirements"];
        savedPlates?: MeshPayload["plates"];
        parts: StoredPart[];
        params: Param[];
        warnings: string[];
        profile: PrinterProfile;
    } & BuildChecks;
    // Older workers marked an unmeasurable joint as passing.
    for (const j of result.joints)
        if (!j.verdict && j.state.includes("no round or flat fit found to judge")) {
            j.ok = false;
            j.verdict = "inconclusive";
            result.warnings.push(`Joint ${j.a} ↔ ${j.b} (${j.kind}): ${j.state}`);
        }
    // Versions from before print settings were all exported with the printer's standard preset.
    if (!result.profile.print) {
        const { print, process } = makeProfile(result.profile.printer.id, result.profile.material.id);
        result.profile = { ...result.profile, print, process };
    }
    return {
        geometryDigest: result.geometryDigest,
        requirements: result.requirements,
        savedPlates: result.savedPlates,
        problems: result.problems,
        assembly: result.assembly,
        instances: result.instances,
        joints: result.joints,
        plates: result.plates,
        projectId: r.project_id,
        seq: r.seq,
        author: r.author,
        authorId: r.author_id,
        by: byOf(r),
        summary: r.summary,
        createdAt: r.created_at,
        files: JSON.parse(r.files) as Record<string, string>,
        overrides: JSON.parse(r.overrides) as Record<string, unknown>,
        parts: withKinds(result.parts),
        params: result.params,
        warnings: result.warnings,
        profile: result.profile,
        profileKey: profileKey(result.profile),
    };
}

/** A part as a version holds it: one saved before part kinds has no kind, and was printed. */
type StoredPart = PartSummary | Omit<PartSummary & { kind: "printed" }, "kind">;

function withKinds(parts: StoredPart[]): PartSummary[] {
    return parts.map((p) => ("kind" in p ? p : { ...p, kind: "printed" }));
}

export function meshKey(projectId: string, seq: number): string {
    return `meshes/${projectId}/${seq}.json`;
}
