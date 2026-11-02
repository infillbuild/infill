// The database: one Kysely instance over node:sqlite, shared by the store and Better Auth (one connection), and the
// schema migrations. Postgres may come later as another dialect behind the same instance, so the schema, migrations and
// queries stay database-agnostic (docs/architecture.md, under Store, has the rules).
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

/** Brings our tables up to date. Runs after Better Auth's migrations: our tables reference its `user` table. */
export async function migrate(db: Db): Promise<void> {
    const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
    const { error } = await migrator.migrateToLatest();
    if (error) throw error;
}

/** Append only: Kysely records each by name and runs the ones a database hasn't had, in order. */
const migrations: Record<string, Migration> = {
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
                // The one SQLite-only spelling: Postgres needs an identity column here (branch postgres).
                .addColumn("id", "integer", (c) => c.primaryKey().autoIncrement())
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
                .addColumn("change_id", "integer", (c) => c.notNull())
                .addPrimaryKeyConstraint("agent_cursors_pk", ["user_id", "project_id"])
                .execute();
        },
    },
};
