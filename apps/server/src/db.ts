// The database: one Kysely instance over node:sqlite, shared by the store and Better Auth (one connection), and the
// schema migrations. Postgres may come later as another dialect behind the same instance, so the schema, migrations and
// queries stay database-agnostic (docs/architecture.md, under Store, has the rules).
import { DatabaseSync } from "node:sqlite";
import { NodeSqliteDialect } from "@better-auth/kysely-adapter/node-sqlite-dialect";
import { Kysely, sql, type Generated } from "kysely";
import { Migrator, type Migration } from "kysely/migration";
import type { BlobStore } from "./blobs.ts";

export type Author = "agent" | "user";
export type ChangeKind = "param" | "code" | "revert" | "takeover" | "profile" | "rename";

/** Our tables. Better Auth's (`user`, `session`, …) live in the same database and are Better Auth's to read and write. */
export interface Database {
    projects: {
        id: string;
        /** A Better Auth user id. */
        owner_id: string;
        name: string;
        created_at: string;
        updated_at: string;
        /** Who changed the files last, as which user and when: the edit lock. */
        revision: Generated<number>;
        build_status: string | null;
        last_edit_by: Author | null;
        last_edit_user_id: string | null;
        last_edit_at: string | null;
        /** The printer and material the project builds for, by id. */
        printer: string;
        material: string;
        /** How it prints, as JSON (PrintSettings). */
        print_settings: Generated<string>;
    };
    files: { project_id: string; path: string; content: string };
    /** A successful build: the file snapshot, the overrides and the build result as JSON. */
    versions: {
        project_id: string;
        seq: number;
        author: Author;
        /** The person who made it, or whose agent did; null on versions from before 0009. */
        author_id: string | null;
        summary: string;
        created_at: string;
        files: string;
        overrides: string;
        result: string;
        /** What the version stores: its mesh blob and its JSON columns. */
        bytes: Generated<number>;
    };
    /**
     * What a user's projects used on a day (UTC, "2026-12-15"), by kind: a worker job by its method ("build", "preview",
     * "export", …) with the time the worker took, or "sandbox" for the time a hosted sandbox ran for them.
     */
    usage_days: { user_id: string; day: string; kind: string; count: number; ms: number };
    /** Accounts the limits on what one user may use (config.limits) don't apply to, and since when. */
    limit_exemptions: { user_id: string; since: string };
    /** What a plate of a version takes to print with some settings (profileKey), as JSON (PrintEstimate). It never changes. */
    estimates: { project_id: string; seq: number; plate: number; settings: string; result: string };
    links: { id: string; project_id: string; seq: number; created_at: string; label: string; entities: string; camera: string | null };
    /**
     * What people and their agents changed in a project, for since_last. Ids sort by time. `author` says whether the
     * person (`user_id`) or their agent made it; a change with `to_user_id` is only for that person's agents.
     */
    changes: {
        id: string;
        project_id: string;
        user_id: string | null;
        at: string;
        kind: ChangeKind;
        text: string;
        author: Generated<Author>;
        to_user_id: string | null;
    };
    /** The user's default printer and material, which new projects start with. */
    user_settings: { user_id: string; printer: string; material: string };
    /** The last change an agent acting for the user was told about in the project. */
    agent_cursors: { user_id: string; project_id: string; change_id: string };
    /**
     * Who a project is shared with, by address. `email` is the address as the owner gave it; `email_key` is how it matches
     * an account's verified address (members.ts). The first account to match takes the invite (`user_id`) and keeps it.
     */
    project_members: { project_id: string; email: string; email_key: string; role: "viewer" | "editor"; user_id: string | null; invited_at: string };
    /** Every MCP tool call: what the agent sent and what came back, as JSON. Ids sort by time. No project: it worked on none. */
    tool_calls: {
        id: string;
        user_id: string;
        project_id: string | null;
        at: string;
        tool: string;
        payload_expires_at: string | null;
        arguments: string;
        result: string;
        outcome: "ok" | "error";
        duration_ms: number;
    };
}

export type Db = Kysely<Database>;

export async function openDatabase(path: string): Promise<Db> {
    const db = new Kysely<Database>({ dialect: new NodeSqliteDialect({ database: new DatabaseSync(path) }) });
    await sql`PRAGMA journal_mode = WAL`.execute(db);
    return db;
}

/** `needs`: only for one that removes or changes something. The migration that marks the code no longer using it. */
export type SchemaMigration = Migration & { needs?: string };

/** Changes nothing: it marks the version whose code stopped using something, for a later migration to need. */
export const stoppedUsing: SchemaMigration = { async up() {} };

/**
 * Brings our tables up to date. Runs after Better Auth's migrations: our tables reference its `user` table. The blob
 * store is for migrations that move data out of the database. After a rollback the database has migrations from a newer
 * version: they stay as they are, and this answers their names. Throws when one of them removed something this version
 * still uses. `known` is for tests.
 */
export async function migrate(db: Db, blobs: BlobStore, known: Record<string, SchemaMigration> = migrations(blobs)): Promise<string[]> {
    const unmet = (await names(db, "required_migrations")).filter((name) => !(name in known));
    if (unmet.length)
        throw new Error(
            `This version of Infill is too old for its database: a newer one removed something it still uses (it would have to know ${unmet.join(", ")}). ` +
                `Nothing is damaged: start a newer version, or see "Roll back" in deploy/README.md.`,
        );
    // Before they run, so that one cut short keeps older versions out too.
    await requireMigrations(db, known);

    // Kysely refuses a database with migrations it isn't given. Those after the last one known here are a newer version's,
    // and since they have run, it only checks their names and order. Any other unknown one is still an error.
    const last = Object.keys(known).toSorted().at(-1) ?? "";
    const newer = (await names(db, "kysely_migration")).filter((name) => name > last);
    const provided = { ...known, ...Object.fromEntries(newer.map((name) => [name, stoppedUsing])) };
    const { error } = await new Migrator({ db, provider: { getMigrations: async () => provided } }).migrateToLatest();
    if (error) throw error;
    return newer;
}

/** The `name` column of a table that may not exist yet. */
async function names(db: Kysely<any>, table: string): Promise<string[]> {
    const tables = await db.introspection.getTables({ withInternalKyselyTables: true });
    if (!tables.some((t) => t.name === table)) return [];
    const rows: { name: string }[] = await db.selectFrom(table).select("name").execute();
    return rows.map((r) => r.name).toSorted();
}

/**
 * Records which migrations a version has to know to use the database. Every version reads this table before anything
 * else, so its name and column can't change. It isn't made by a migration, since versions from before it would refuse one.
 */
async function requireMigrations(db: Kysely<any>, known: Record<string, SchemaMigration>): Promise<void> {
    const needs = new Set(Object.values(known).flatMap((m) => m.needs ?? []));
    if (!needs.size) return;
    await db.schema
        .createTable("required_migrations")
        .ifNotExists()
        .addColumn("name", "text", (c) => c.primaryKey())
        .execute();
    await db
        .insertInto("required_migrations")
        .values([...needs].map((name) => ({ name })))
        .onConflict((c) => c.column("name").doNothing())
        .execute();
}

/**
 * Append only: Kysely records each by name and runs the ones a database hasn't had, in order.
 *
 * The version before must still run on the database afterwards, so that a deploy can always be rolled back. It reads and
 * writes what it always did, and a migration doesn't run again for the rows it adds: a new column is nullable or has a
 * default, and code that reads one a migration filled in copes with rows where it isn't. JSON in a column follows the
 * same rule: the version before has to be able to read what this one writes.
 *
 * Replacing or removing something therefore takes a deploy per step:
 * 1. Add the new structure. The code uses it, and keeps the old one filled for the version before.
 * 2. The code stops using the old one, writes included. This needs a migration too, `"0012_x_unused": stoppedUsing`.
 * 3. Remove it, in a migration with `needs: "0012_x_unused"`. Versions that don't know that one refuse to start from then on.
 */
export const migrations = (blobs: BlobStore): Record<string, SchemaMigration> => ({
    "0001_initial": {
        async up(db: Kysely<any>) {
            await db.schema
                .createTable("projects")
                .addColumn("id", "text", (c) => c.primaryKey())
                .addColumn("owner_id", "text", (c) => c.notNull().references("user.id"))
                .addColumn("name", "text", (c) => c.notNull())
                .addColumn("created_at", "text", (c) => c.notNull())
                .addColumn("updated_at", "text", (c) => c.notNull())
                .addColumn("last_edit_by", "text", (c) => c.check(sql`last_edit_by IN ('agent', 'user')`))
                .addColumn("last_edit_user_id", "text", (c) => c.references("user.id").onDelete("set null"))
                .addColumn("last_edit_at", "text")
                .execute();
            await db.schema.createIndex("projects_owner").on("projects").columns(["owner_id", "updated_at"]).execute();
            await db.schema
                .createTable("files")
                .addColumn("project_id", "text", (c) => c.notNull())
                .addColumn("path", "text", (c) => c.notNull())
                .addColumn("content", "text", (c) => c.notNull())
                .addPrimaryKeyConstraint("files_pk", ["project_id", "path"])
                .execute();
            await db.schema
                .createTable("versions")
                .addColumn("project_id", "text", (c) => c.notNull())
                .addColumn("seq", "integer", (c) => c.notNull())
                .addColumn("author", "text", (c) => c.notNull())
                .addColumn("summary", "text", (c) => c.notNull())
                .addColumn("created_at", "text", (c) => c.notNull())
                .addColumn("files", "text", (c) => c.notNull())
                .addColumn("overrides", "text", (c) => c.notNull())
                .addColumn("result", "text", (c) => c.notNull())
                .addPrimaryKeyConstraint("versions_pk", ["project_id", "seq"])
                .execute();
            await db.schema
                .createTable("meshes")
                .addColumn("project_id", "text", (c) => c.notNull())
                .addColumn("seq", "integer", (c) => c.notNull())
                .addColumn("data", "text", (c) => c.notNull())
                .addPrimaryKeyConstraint("meshes_pk", ["project_id", "seq"])
                .execute();
            await db.schema
                .createTable("links")
                .addColumn("id", "text", (c) => c.primaryKey())
                .addColumn("project_id", "text", (c) => c.notNull())
                .addColumn("seq", "integer", (c) => c.notNull())
                .addColumn("created_at", "text", (c) => c.notNull())
                .addColumn("label", "text", (c) => c.notNull())
                .addColumn("entities", "text", (c) => c.notNull())
                .addColumn("camera", "text")
                .execute();
            await db.schema
                .createTable("changes")
                .addColumn("id", "text", (c) => c.primaryKey())
                .addColumn("project_id", "text")
                .addColumn("at", "text", (c) => c.notNull())
                .addColumn("kind", "text", (c) => c.notNull())
                .addColumn("text", "text", (c) => c.notNull())
                .addColumn("user_id", "text", (c) => c.references("user.id").onDelete("set null"))
                .execute();
            await db.schema
                .createTable("user_settings")
                .addColumn("user_id", "text", (c) => c.primaryKey().references("user.id").onDelete("cascade"))
                .addColumn("printer", "text", (c) => c.notNull())
                .addColumn("material", "text", (c) => c.notNull())
                .execute();
            await db.schema
                .createTable("agent_cursors")
                .addColumn("user_id", "text", (c) => c.notNull().references("user.id").onDelete("cascade"))
                .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
                .addColumn("change_id", "text", (c) => c.notNull())
                .addPrimaryKeyConstraint("agent_cursors_pk", ["user_id", "project_id"])
                .execute();
        },
    },
    // Each project builds for its own printer and material, and the user's pick becomes the default for new projects:
    // existing projects start with their owner's. Printer switches were the only changes without a project, so those go
    // and changes.project_id becomes required (SQLite can't add NOT NULL to a column, so the table is rebuilt).
    "0002_project_printer": {
        async up(db: Kysely<any>) {
            await db.transaction().execute(async (trx) => {
                await trx.schema
                    .alterTable("projects")
                    .addColumn("printer", "text", (c) => c.notNull().defaultTo("bambu-p1s"))
                    .execute();
                await trx.schema
                    .alterTable("projects")
                    .addColumn("material", "text", (c) => c.notNull().defaultTo("pla"))
                    .execute();
                const owners = trx.selectFrom("user_settings as s").whereRef("s.user_id", "=", "projects.owner_id");
                await trx
                    .updateTable("projects")
                    .set({ printer: owners.select("s.printer"), material: owners.select("s.material") })
                    .where((eb) => eb.exists(owners.select("s.user_id")))
                    .execute();

                await trx.schema
                    .createTable("changes_new")
                    .addColumn("id", "text", (c) => c.primaryKey())
                    .addColumn("project_id", "text", (c) => c.notNull())
                    .addColumn("at", "text", (c) => c.notNull())
                    .addColumn("kind", "text", (c) => c.notNull())
                    .addColumn("text", "text", (c) => c.notNull())
                    .addColumn("user_id", "text", (c) => c.references("user.id").onDelete("set null"))
                    .execute();
                const columns = ["id", "project_id", "at", "kind", "text", "user_id"] as const;
                await trx
                    .insertInto("changes_new")
                    .columns(columns)
                    .expression(trx.selectFrom("changes").select(columns).where("project_id", "is not", null))
                    .execute();
                await trx.schema.dropTable("changes").execute();
                await trx.schema.alterTable("changes_new").renameTo("changes").execute();
            });
        },
    },
    "0003_tool_calls": {
        async up(db: Kysely<any>) {
            await db.transaction().execute(async (trx) => {
                await trx.schema
                    .createTable("tool_calls")
                    .addColumn("id", "text", (c) => c.primaryKey())
                    .addColumn("user_id", "text", (c) => c.notNull().references("user.id").onDelete("cascade"))
                    .addColumn("project_id", "text")
                    .addColumn("at", "text", (c) => c.notNull())
                    .addColumn("tool", "text", (c) => c.notNull())
                    .addColumn("arguments", "text", (c) => c.notNull())
                    .addColumn("result", "text", (c) => c.notNull())
                    .addColumn("outcome", "text", (c) => c.notNull())
                    .addColumn("duration_ms", "integer", (c) => c.notNull())
                    .execute();
                await trx.schema.createIndex("tool_calls_project").on("tool_calls").column("project_id").execute();
                await trx.schema.createIndex("tool_calls_user").on("tool_calls").column("user_id").execute();
            });
        },
    },
    // Meshes move out of the database into blobs (meshes/<project>/<seq>.json, the key store.ts uses). One at a time, so
    // they never all sit in memory. Writing one again replaces it, so a migration cut short just runs again.
    "0004_mesh_blobs": {
        async up(db: Kysely<any>) {
            const keys: { project_id: string; seq: number }[] = await db.selectFrom("meshes").select(["project_id", "seq"]).execute();
            for (const { project_id, seq } of keys) {
                const row = await db.selectFrom("meshes").select("data").where("project_id", "=", project_id).where("seq", "=", seq).executeTakeFirstOrThrow();
                await blobs.put(`meshes/${project_id}/${seq}.json`, row.data as string);
            }
            await db.schema.dropTable("meshes").execute();
        },
    },
    "0005_working_state": {
        async up(db: Kysely<any>) {
            await db.transaction().execute(async (trx) => {
                await trx.schema
                    .alterTable("projects")
                    .addColumn("revision", "integer", (c) => c.notNull().defaultTo(0))
                    .execute();
                await trx.schema.alterTable("projects").addColumn("build_status", "text").execute();
                await trx.schema.createIndex("changes_project_id").on("changes").columns(["project_id", "id"]).execute();
                await trx.schema.alterTable("tool_calls").addColumn("payload_expires_at", "text").execute();
                await trx.schema.createIndex("tool_calls_expiry").on("tool_calls").column("payload_expires_at").execute();
            });
        },
    },
    // Usage per user and day, and each version's size. The sizes of the versions already there are counted one at a time;
    // counting one again gives the same number, so a migration cut short just runs again.
    "0006_usage": {
        async up(db: Kysely<any>) {
            await db.schema
                .createTable("usage_days")
                .addColumn("user_id", "text", (c) => c.notNull().references("user.id").onDelete("cascade"))
                .addColumn("day", "text", (c) => c.notNull())
                .addColumn("kind", "text", (c) => c.notNull())
                .addColumn("count", "integer", (c) => c.notNull())
                .addColumn("ms", "integer", (c) => c.notNull())
                .addPrimaryKeyConstraint("usage_days_pk", ["user_id", "day", "kind"])
                .execute();
            await db.schema
                .alterTable("versions")
                .addColumn("bytes", "integer", (c) => c.notNull().defaultTo(0))
                .execute();
            const keys: { project_id: string; seq: number }[] = await db.selectFrom("versions").select(["project_id", "seq"]).execute();
            for (const { project_id, seq } of keys) {
                const version = db.selectFrom("versions").where("project_id", "=", project_id).where("seq", "=", seq);
                const row = await version.select(["files", "overrides", "result"]).executeTakeFirstOrThrow();
                const mesh = await blobs.stat(`meshes/${project_id}/${seq}.json`);
                const bytes = (mesh?.bytes ?? 0) + versionJsonBytes(row.files, row.overrides, row.result);
                await db.updateTable("versions").set({ bytes }).where("project_id", "=", project_id).where("seq", "=", seq).execute();
            }
        },
    },
    "0007_limit_exemptions": {
        async up(db: Kysely<any>) {
            await db.schema
                .createTable("limit_exemptions")
                .addColumn("user_id", "text", (c) => c.primaryKey().references("user.id").onDelete("cascade"))
                .addColumn("since", "text", (c) => c.notNull())
                .execute();
        },
    },
    "0008_project_members": {
        async up(db: Kysely<any>) {
            await db.transaction().execute(async (trx) => {
                await trx.schema
                    .createTable("project_members")
                    .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
                    .addColumn("email", "text", (c) => c.notNull())
                    .addColumn("email_key", "text", (c) => c.notNull())
                    .addColumn("role", "text", (c) => c.notNull().check(sql`role IN ('viewer', 'editor')`))
                    .addColumn("user_id", "text", (c) => c.references("user.id").onDelete("cascade"))
                    .addColumn("invited_at", "text", (c) => c.notNull())
                    .addPrimaryKeyConstraint("project_members_pk", ["project_id", "email_key"])
                    .execute();
                await trx.schema.createIndex("project_members_key").on("project_members").column("email_key").execute();
                await trx.schema.createIndex("project_members_user").on("project_members").column("user_id").execute();
            });
        },
    },
    "0009_collaboration": {
        async up(db: Kysely<any>) {
            await db.transaction().execute(async (trx) => {
                await trx.schema.alterTable("versions").addColumn("author_id", "text").execute();
                await trx.schema
                    .alterTable("changes")
                    .addColumn("author", "text", (c) => c.notNull().defaultTo("user"))
                    .execute();
                await trx.schema.alterTable("changes").addColumn("to_user_id", "text").execute();
            });
        },
    },
    "0010_print_settings": {
        async up(db: Kysely<any>) {
            await db.schema
                .alterTable("projects")
                .addColumn("print_settings", "text", (c) => c.notNull().defaultTo('{"quality":"standard"}'))
                .execute();
        },
    },
    "0011_estimates": {
        async up(db: Kysely<any>) {
            await db.schema
                .createTable("estimates")
                .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
                .addColumn("seq", "integer", (c) => c.notNull())
                .addColumn("plate", "integer", (c) => c.notNull())
                .addColumn("settings", "text", (c) => c.notNull())
                .addColumn("result", "text", (c) => c.notNull())
                .addPrimaryKeyConstraint("estimates_pk", ["project_id", "seq", "plate", "settings"])
                .execute();
        },
    },
});

/** The size of a version's JSON columns. */
export function versionJsonBytes(...columns: string[]): number {
    return columns.reduce((sum, column) => sum + Buffer.byteLength(column), 0);
}
