// The database: one Kysely instance over node:sqlite, shared by the store and Better Auth (one connection), and the
// schema migrations. Postgres later is another dialect behind the same instance.
import { DatabaseSync } from "node:sqlite";
import { NodeSqliteDialect } from "@better-auth/kysely-adapter/node-sqlite-dialect";
import { Kysely, sql, type Generated } from "kysely";
import { Migrator, type Migration } from "kysely/migration";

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
        last_edit_by: Author | null;
        last_edit_user_id: string | null;
        last_edit_at: string | null;
    };
    files: { project_id: string; path: string; content: string };
    /** A successful build: the file snapshot, the overrides and the build result as JSON. */
    versions: { project_id: string; seq: number; author: Author; summary: string; created_at: string; files: string; overrides: string; result: string };
    meshes: { project_id: string; seq: number; data: string };
    links: { id: string; project_id: string; seq: number; created_at: string; label: string; entities: string; camera: string | null };
    /** What people changed, for since_last. Without a project, it's the user's own (their printer). */
    changes: { id: Generated<number>; project_id: string | null; user_id: string | null; at: string; kind: ChangeKind; text: string };
    user_settings: { user_id: string; printer: string; material: string };
    /** The last change an agent acting for the user was told about in the project. */
    agent_cursors: { user_id: string; project_id: string; change_id: number };
}

export type Db = Kysely<Database>;

export async function openDatabase(path: string): Promise<Db> {
    const db = new Kysely<Database>({ dialect: new NodeSqliteDialect({ database: new DatabaseSync(path) }) });
    await sql`PRAGMA journal_mode = WAL`.execute(db);
    return db;
}

/**
 * Brings our tables up to date. Runs after Better Auth's migrations, because owners reference its `user` table and
 * what existed before owners goes to the local user.
 */
export async function migrate(db: Db, localUserId: string): Promise<void> {
    // The first owners code counted migrations with PRAGMA user_version; 1 means the owners migration already ran.
    const { rows } = await sql<{ user_version: number }>`PRAGMA user_version`.execute(db);
    const migrator = new Migrator({
        db,
        provider: { getMigrations: async () => migrations(localUserId, rows[0]?.user_version ?? 0) },
    });
    const { error } = await migrator.migrateToLatest();
    if (error) throw error;
}

/** Append only: Kysely records each by name and runs the ones a database hasn't had, in order. */
function migrations(localUserId: string, legacyVersion: number): Record<string, Migration> {
    return {
        // The schema from before migrations existed. Databases that have it keep it (IF NOT EXISTS).
        "0001_initial": {
            async up(db: Kysely<any>) {
                if (legacyVersion >= 1) return; // past this already (it would bring back the dropped `state` table)
                await db.schema
                    .createTable("projects")
                    .ifNotExists()
                    .addColumn("id", "text", (c) => c.primaryKey())
                    .addColumn("name", "text", (c) => c.notNull())
                    .addColumn("created_at", "text", (c) => c.notNull())
                    .addColumn("updated_at", "text", (c) => c.notNull())
                    .execute();
                await db.schema
                    .createTable("files")
                    .ifNotExists()
                    .addColumn("project_id", "text", (c) => c.notNull())
                    .addColumn("path", "text", (c) => c.notNull())
                    .addColumn("content", "text", (c) => c.notNull())
                    .addPrimaryKeyConstraint("files_pk", ["project_id", "path"])
                    .execute();
                await db.schema
                    .createTable("versions")
                    .ifNotExists()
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
                    .ifNotExists()
                    .addColumn("project_id", "text", (c) => c.notNull())
                    .addColumn("seq", "integer", (c) => c.notNull())
                    .addColumn("data", "text", (c) => c.notNull())
                    .addPrimaryKeyConstraint("meshes_pk", ["project_id", "seq"])
                    .execute();
                await db.schema
                    .createTable("state")
                    .ifNotExists()
                    .addColumn("key", "text", (c) => c.primaryKey())
                    .addColumn("value", "text", (c) => c.notNull())
                    .execute();
                await db.schema
                    .createTable("links")
                    .ifNotExists()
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
                    .ifNotExists()
                    .addColumn("id", "integer", (c) => c.primaryKey().autoIncrement())
                    .addColumn("project_id", "text")
                    .addColumn("at", "text", (c) => c.notNull())
                    .addColumn("kind", "text", (c) => c.notNull())
                    .addColumn("text", "text", (c) => c.notNull())
                    .execute();
            },
        },

        // Owners. Every project belongs to a user, and the key/value `state` table is replaced by real tables: per-user
        // settings, the edit lock as columns on projects, and the since_last cursor per user and project. What was there
        // before belongs to the local user.
        "0002_owners": {
            async up(db: Kysely<any>) {
                if (legacyVersion >= 1) return; // already ran, under the first owners code
                await db.transaction().execute(async (trx) => {
                    const state = new Map(
                        (await trx.selectFrom("state").select(["key", "value"]).execute()).map((r: { key: string; value: string }) => [r.key, r.value]),
                    );
                    await trx.schema
                        .createTable("user_settings")
                        .addColumn("user_id", "text", (c) => c.primaryKey().references("user.id").onDelete("cascade"))
                        .addColumn("printer", "text", (c) => c.notNull())
                        .addColumn("material", "text", (c) => c.notNull())
                        .execute();
                    // SQLite can't add a required reference to an existing table: rebuild it.
                    await trx.schema
                        .createTable("projects_v1")
                        .addColumn("id", "text", (c) => c.primaryKey())
                        .addColumn("owner_id", "text", (c) => c.notNull().references("user.id"))
                        .addColumn("name", "text", (c) => c.notNull())
                        .addColumn("created_at", "text", (c) => c.notNull())
                        .addColumn("updated_at", "text", (c) => c.notNull())
                        .addColumn("last_edit_by", "text", (c) => c.check(sql`last_edit_by IN ('agent', 'user')`))
                        .addColumn("last_edit_user_id", "text", (c) => c.references("user.id").onDelete("set null"))
                        .addColumn("last_edit_at", "text")
                        .execute();
                    await trx
                        .insertInto("projects_v1")
                        .columns(["id", "owner_id", "name", "created_at", "updated_at"])
                        .expression(trx.selectFrom("projects").select(["id", sql.lit(localUserId).as("owner_id"), "name", "created_at", "updated_at"]))
                        .execute();
                    await trx.schema.dropTable("projects").execute();
                    await trx.schema.alterTable("projects_v1").renameTo("projects").execute();
                    await trx.schema.createIndex("projects_owner").on("projects").columns(["owner_id", "updated_at"]).execute();
                    await trx.schema
                        .createTable("agent_cursors")
                        .addColumn("user_id", "text", (c) => c.notNull().references("user.id").onDelete("cascade"))
                        .addColumn("project_id", "text", (c) => c.notNull().references("projects.id").onDelete("cascade"))
                        .addColumn("change_id", "integer", (c) => c.notNull())
                        .addPrimaryKeyConstraint("agent_cursors_pk", ["user_id", "project_id"])
                        .execute();
                    await trx.schema
                        .alterTable("changes")
                        .addColumn("user_id", "text", (c) => c.references("user.id").onDelete("set null"))
                        .execute();
                    await trx.updateTable("changes").set({ user_id: localUserId }).execute();

                    const printer = state.get("printer");
                    const material = state.get("material");
                    if (printer || material) {
                        await trx
                            .insertInto("user_settings")
                            .values({ user_id: localUserId, printer: printer ?? "bambu-p1s", material: material ?? "pla" })
                            .execute();
                    }
                    const known = new Set((await trx.selectFrom("projects").select("id").execute()).map((r: { id: string }) => r.id));
                    for (const [key, value] of state) {
                        const projectId = key.slice(key.indexOf(":") + 1);
                        if (!known.has(projectId)) continue;
                        if (key.startsWith("edit:")) {
                            const edit = JSON.parse(value) as { by: Author; at: string };
                            await trx
                                .updateTable("projects")
                                .set({ last_edit_by: edit.by, last_edit_user_id: localUserId, last_edit_at: edit.at })
                                .where("id", "=", projectId)
                                .execute();
                        } else if (key.startsWith("seen:")) {
                            await trx
                                .insertInto("agent_cursors")
                                .values({ user_id: localUserId, project_id: projectId, change_id: Number(value) })
                                .execute();
                        }
                    }
                    await trx.schema.dropTable("state").execute();
                });
            },
        },
    };
}
