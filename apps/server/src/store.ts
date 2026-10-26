import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
    profileKey,
    type BuildChecks,
    type CameraSpec,
    type EntityDescriptor,
    type LatestBuild,
    type Param,
    type PartSummary,
    type PrinterProfile,
    type ProjectSummary,
    type VersionSummary,
} from "@infill/schemas";

export type VersionRecord = VersionSummary & {
    files: Record<string, string>;
    overrides: Record<string, unknown>;
    /** The printer profile the version was built with (null for versions from before profiles existed). */
    profile: PrinterProfile | null;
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

/** Something the human did to a project (or globally, projectId null), reported to agents in since_last. */
export type ChangeRecord = {
    id: number;
    projectId: string | null;
    at: string;
    kind: "param" | "code" | "revert" | "takeover" | "profile" | "rename";
    text: string;
};

/** Who changed a project's files last: the agent or a person, as which user, and when. Drives the edit lock. */
export type LastEdit = { by: "agent" | "user"; userId: string | null; at: string };

/** A user's printer and material, by id. */
export type UserSettings = { printer: string; material: string };

type ProjectRow = { id: string; name: string; created_at: string; updated_at: string; latest: number | null };
type VersionRow = {
    project_id: string;
    seq: number;
    author: "agent" | "user";
    summary: string;
    created_at: string;
    files: string;
    overrides: string;
    result: string;
};

/**
 * SQLite-backed store. The interface is what matters: a hosted version swaps this for Postgres + object storage.
 * Users are Better Auth's (its `user` table, in the same database); every project has an owner among them.
 */
export class Store {
    private db: DatabaseSync;

    /** Opens the database and brings its schema up to date; data from before owners goes to `localUserId`. */
    constructor(dbPath: string, localUserId: string) {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        this.db = new DatabaseSync(dbPath);
        this.db.exec(`PRAGMA journal_mode = WAL`);
        const version = (this.db.prepare(`PRAGMA user_version`).get() as { user_version: number }).user_version;
        // The schema as it was before migrations existed (version 0). A new database starts here too, then migrates.
        if (version === 0) this.createVersion0();
        this.migrate(version, localUserId);
    }

    private createVersion0(): void {
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS files (
        project_id TEXT NOT NULL,
        path TEXT NOT NULL,
        content TEXT NOT NULL,
        PRIMARY KEY (project_id, path)
      );
      CREATE TABLE IF NOT EXISTS versions (
        project_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        author TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL,
        files TEXT NOT NULL,
        overrides TEXT NOT NULL,
        result TEXT NOT NULL,
        PRIMARY KEY (project_id, seq)
      );
      CREATE TABLE IF NOT EXISTS meshes (
        project_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (project_id, seq)
      );
      CREATE TABLE IF NOT EXISTS state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS links (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        label TEXT NOT NULL,
        entities TEXT NOT NULL,
        camera TEXT
      );
      CREATE TABLE IF NOT EXISTS changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT,
        at TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL
      );
    `);
    }

    /** Runs the migrations the database hasn't had yet (PRAGMA user_version counts them), each in a transaction. */
    private migrate(version: number, localUserId: string): void {
        if (version > MIGRATIONS.length) throw new Error(`The database is from a newer Infill (schema version ${version}). Update Infill to open it.`);
        for (const [i, step] of MIGRATIONS.entries()) {
            if (i < version) continue;
            this.db.exec("BEGIN");
            try {
                step(this.db, localUserId);
                this.db.exec(`PRAGMA user_version = ${i + 1}`);
                this.db.exec("COMMIT");
            } catch (err) {
                this.db.exec("ROLLBACK");
                throw err;
            }
        }
    }

    // -- projects -------------------------------------------------------------

    listProjects(ownerId: string): ProjectSummary[] {
        const rows = this.db
            .prepare(
                `SELECT p.id, p.name, p.created_at, p.updated_at, (SELECT MAX(seq) FROM versions v WHERE v.project_id = p.id) AS latest
         FROM projects p WHERE p.owner_id = ? ORDER BY p.updated_at DESC`,
            )
            .all(ownerId) as unknown as ProjectRow[];
        return rows.map(toProject);
    }

    /** The latest version of each of the owner's projects, summarized for the browser's project cards. */
    latestBuilds(ownerId: string): Map<string, LatestBuild> {
        const rows = this.db
            .prepare(
                `SELECT v.project_id, v.seq, v.author, v.summary, v.created_at, v.result FROM versions v JOIN projects p ON p.id = v.project_id
         WHERE p.owner_id = ? AND v.seq = (SELECT MAX(seq) FROM versions w WHERE w.project_id = v.project_id)`,
            )
            .all(ownerId) as unknown as Pick<VersionRow, "project_id" | "seq" | "author" | "summary" | "created_at" | "result">[];
        return new Map(
            rows.map((r) => {
                const result = JSON.parse(r.result) as { parts: PartSummary[]; warnings: string[]; problems?: string[] };
                return [
                    r.project_id,
                    {
                        seq: r.seq,
                        author: r.author,
                        summary: r.summary,
                        createdAt: r.created_at,
                        problems: result.problems?.length ?? 0,
                        warnings: result.warnings.length,
                        supports: result.parts.some((p) => p.supports === "needed"),
                    },
                ];
            }),
        );
    }

    getProject(id: string): ProjectSummary | null {
        const row = this.db
            .prepare(
                `SELECT p.id, p.name, p.created_at, p.updated_at, (SELECT MAX(seq) FROM versions v WHERE v.project_id = p.id) AS latest
         FROM projects p WHERE p.id = ?`,
            )
            .get(id) as unknown as ProjectRow | undefined;
        return row ? toProject(row) : null;
    }

    /** The user who owns the project, or null when there is no such project. */
    projectOwner(id: string): string | null {
        const row = this.db.prepare(`SELECT owner_id FROM projects WHERE id = ?`).get(id) as { owner_id: string } | undefined;
        return row?.owner_id ?? null;
    }

    createProject(id: string, ownerId: string, name: string): ProjectSummary {
        const now = new Date().toISOString();
        this.db.prepare(`INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(id, ownerId, name, now, now);
        return this.getProject(id)!;
    }

    renameProject(id: string, name: string): void {
        this.db.prepare(`UPDATE projects SET name = ?, updated_at = ? WHERE id = ?`).run(name, new Date().toISOString(), id);
    }

    touchProject(id: string): void {
        this.db.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), id);
    }

    /** Remove a project and everything that belongs to it, in one transaction. */
    deleteProject(id: string): void {
        this.db.exec("BEGIN");
        try {
            for (const table of ["files", "versions", "meshes", "links", "changes"]) {
                this.db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(id);
            }
            // Agent cursors go with it (they reference the project).
            this.db.prepare(`DELETE FROM projects WHERE id = ?`).run(id);
            this.db.exec("COMMIT");
        } catch (err) {
            this.db.exec("ROLLBACK");
            throw err;
        }
    }

    lastEdit(projectId: string): LastEdit | null {
        const row = this.db.prepare(`SELECT last_edit_by, last_edit_user_id, last_edit_at FROM projects WHERE id = ?`).get(projectId) as
            { last_edit_by: LastEdit["by"] | null; last_edit_user_id: string | null; last_edit_at: string | null } | undefined;
        if (!row?.last_edit_by || !row.last_edit_at) return null;
        return { by: row.last_edit_by, userId: row.last_edit_user_id, at: row.last_edit_at };
    }

    setLastEdit(projectId: string, by: LastEdit["by"], userId: string): void {
        this.db
            .prepare(`UPDATE projects SET last_edit_by = ?, last_edit_user_id = ?, last_edit_at = ? WHERE id = ?`)
            .run(by, userId, new Date().toISOString(), projectId);
    }

    // -- users ------------------------------------------------------------------

    getSettings(userId: string): UserSettings | null {
        const row = this.db.prepare(`SELECT printer, material FROM user_settings WHERE user_id = ?`).get(userId) as UserSettings | undefined;
        return row ? { printer: row.printer, material: row.material } : null;
    }

    setSettings(userId: string, settings: UserSettings): void {
        this.db
            .prepare(
                `INSERT INTO user_settings (user_id, printer, material) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET printer = excluded.printer, material = excluded.material`,
            )
            .run(userId, settings.printer, settings.material);
    }

    // -- files ----------------------------------------------------------------

    getFiles(projectId: string): Record<string, string> {
        const rows = this.db.prepare(`SELECT path, content FROM files WHERE project_id = ? ORDER BY path`).all(projectId) as unknown as {
            path: string;
            content: string;
        }[];
        return Object.fromEntries(rows.map((r) => [r.path, r.content]));
    }

    putFile(projectId: string, filePath: string, content: string): void {
        this.db
            .prepare(
                `INSERT INTO files (project_id, path, content) VALUES (?, ?, ?)
         ON CONFLICT(project_id, path) DO UPDATE SET content = excluded.content`,
            )
            .run(projectId, filePath, content);
        this.touchProject(projectId);
    }

    replaceFiles(projectId: string, files: Record<string, string>): void {
        this.db.exec("BEGIN");
        try {
            this.db.prepare(`DELETE FROM files WHERE project_id = ?`).run(projectId);
            for (const [p, c] of Object.entries(files)) this.putFile(projectId, p, c);
            this.db.exec("COMMIT");
        } catch (err) {
            this.db.exec("ROLLBACK");
            throw err;
        }
    }

    // -- versions -------------------------------------------------------------

    addVersion(v: Omit<VersionRecord, "seq" | "createdAt" | "profileKey"> & { mesh: unknown }): VersionRecord {
        const seq = this.latestSeq(v.projectId) + 1;
        const createdAt = new Date().toISOString();
        const result = JSON.stringify({
            parts: v.parts,
            params: v.params,
            warnings: v.warnings,
            profile: v.profile,
            problems: v.problems,
            notes: v.notes,
            assembly: v.assembly,
            instances: v.instances,
            joints: v.joints,
            plates: v.plates,
        });
        this.db.exec("BEGIN");
        try {
            this.db
                .prepare(`INSERT INTO versions (project_id, seq, author, summary, created_at, files, overrides, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
                .run(v.projectId, seq, v.author, v.summary, createdAt, JSON.stringify(v.files), JSON.stringify(v.overrides), result);
            this.db.prepare(`INSERT INTO meshes (project_id, seq, data) VALUES (?, ?, ?)`).run(v.projectId, seq, JSON.stringify(v.mesh));
            this.db.exec("COMMIT");
        } catch (err) {
            this.db.exec("ROLLBACK");
            throw err;
        }
        this.touchProject(v.projectId);
        return this.getVersion(v.projectId, seq)!;
    }

    latestSeq(projectId: string): number {
        const row = this.db.prepare(`SELECT MAX(seq) AS seq FROM versions WHERE project_id = ?`).get(projectId) as { seq: number | null };
        return row.seq ?? 0;
    }

    getVersion(projectId: string, seq: number): VersionRecord | null {
        const row = this.db.prepare(`SELECT * FROM versions WHERE project_id = ? AND seq = ?`).get(projectId, seq) as unknown as VersionRow | undefined;
        return row ? toVersion(row) : null;
    }

    listVersions(projectId: string): VersionRecord[] {
        const rows = this.db.prepare(`SELECT * FROM versions WHERE project_id = ? ORDER BY seq DESC`).all(projectId) as unknown as VersionRow[];
        return rows.map(toVersion);
    }

    getMesh(projectId: string, seq: number): string | null {
        const row = this.db.prepare(`SELECT data FROM meshes WHERE project_id = ? AND seq = ?`).get(projectId, seq) as { data: string } | undefined;
        return row?.data ?? null;
    }

    // -- links (immutable) ------------------------------------------------------

    addLink(link: StoredLink): void {
        this.db
            .prepare(`INSERT INTO links (id, project_id, seq, created_at, label, entities, camera) VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(
                link.id,
                link.projectId,
                link.seq,
                link.createdAt,
                link.label,
                JSON.stringify(link.entities),
                link.camera ? JSON.stringify(link.camera) : null,
            );
    }

    getLink(id: string): StoredLink | null {
        const row = this.db.prepare(`SELECT * FROM links WHERE id = ?`).get(id) as
            { id: string; project_id: string; seq: number; created_at: string; label: string; entities: string; camera: string | null } | undefined;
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

    // -- human changes (since_last) ---------------------------------------------

    /** A change the user made, in a project or (projectId null) for themselves, such as their printer. */
    addChange(projectId: string | null, userId: string, kind: ChangeRecord["kind"], text: string): ChangeRecord {
        const at = new Date().toISOString();
        const res = this.db.prepare(`INSERT INTO changes (project_id, user_id, at, kind, text) VALUES (?, ?, ?, ?, ?)`).run(projectId, userId, at, kind, text);
        return { id: Number(res.lastInsertRowid), projectId, at, kind, text };
    }

    /** Changes after `cursor` in one project, plus the user's own changes outside projects (their printer). */
    changesSince(cursor: number, projectId: string, userId: string): ChangeRecord[] {
        const rows = this.db
            .prepare(
                `SELECT id, project_id, at, kind, text FROM changes
         WHERE id > ? AND (project_id = ? OR (project_id IS NULL AND user_id = ?)) ORDER BY id`,
            )
            .all(cursor, projectId, userId) as unknown as { id: number; project_id: string | null; at: string; kind: ChangeRecord["kind"]; text: string }[];
        return rows.map((r) => ({ id: r.id, projectId: r.project_id, at: r.at, kind: r.kind, text: r.text }));
    }

    latestChangeId(): number {
        const row = this.db.prepare(`SELECT MAX(id) AS id FROM changes`).get() as { id: number | null };
        return row.id ?? 0;
    }

    /** The last change the user's agent was told about in the project; null before its first call there. */
    cursor(userId: string, projectId: string): number | null {
        const row = this.db.prepare(`SELECT change_id FROM agent_cursors WHERE user_id = ? AND project_id = ?`).get(userId, projectId) as
            { change_id: number } | undefined;
        return row?.change_id ?? null;
    }

    setCursor(userId: string, projectId: string, changeId: number): void {
        this.db
            .prepare(
                `INSERT INTO agent_cursors (user_id, project_id, change_id) VALUES (?, ?, ?)
         ON CONFLICT(user_id, project_id) DO UPDATE SET change_id = excluded.change_id`,
            )
            .run(userId, projectId, changeId);
    }
}

// ---------------------------------------------------------------------------
// Migrations: migration i brings the schema from version i to i + 1. Append only.
// ---------------------------------------------------------------------------

const MIGRATIONS: ((db: DatabaseSync, localUserId: string) => void)[] = [
    // 1. Owners. Every project belongs to a user, and the key/value `state` table is replaced by real tables: per-user
    //    settings, the edit lock as columns on projects, and the agent's since_last cursor per user and project.
    //    What was there before belongs to the local user.
    (db, localUserId) => {
        const state = new Map((db.prepare(`SELECT key, value FROM state`).all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
        db.exec(`
      CREATE TABLE user_settings (
        user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
        printer TEXT NOT NULL,
        material TEXT NOT NULL
      );
      -- SQLite can't add a required reference to an existing table: rebuild it.
      CREATE TABLE projects_v1 (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES "user"(id),
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_edit_by TEXT CHECK (last_edit_by IN ('agent', 'user')),
        last_edit_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
        last_edit_at TEXT
      );
    `);
        db.prepare(`INSERT INTO projects_v1 (id, owner_id, name, created_at, updated_at) SELECT id, ?, name, created_at, updated_at FROM projects`).run(
            localUserId,
        );
        db.exec(`
      DROP TABLE projects;
      ALTER TABLE projects_v1 RENAME TO projects;
      CREATE INDEX projects_owner ON projects (owner_id, updated_at);
      CREATE TABLE agent_cursors (
        user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        change_id INTEGER NOT NULL,
        PRIMARY KEY (user_id, project_id)
      );
      ALTER TABLE changes ADD COLUMN user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL;
    `);
        db.prepare(`UPDATE changes SET user_id = ?`).run(localUserId);

        const printer = state.get("printer");
        const material = state.get("material");
        if (printer || material) {
            db.prepare(`INSERT INTO user_settings (user_id, printer, material) VALUES (?, ?, ?)`).run(localUserId, printer ?? "bambu-p1s", material ?? "pla");
        }
        const known = new Set((db.prepare(`SELECT id FROM projects`).all() as { id: string }[]).map((r) => r.id));
        for (const [key, value] of state) {
            const projectId = key.slice(key.indexOf(":") + 1);
            if (!known.has(projectId)) continue;
            if (key.startsWith("edit:")) {
                const edit = JSON.parse(value) as { by: "agent" | "user"; at: string };
                db.prepare(`UPDATE projects SET last_edit_by = ?, last_edit_user_id = ?, last_edit_at = ? WHERE id = ?`).run(
                    edit.by,
                    localUserId,
                    edit.at,
                    projectId,
                );
            } else if (key.startsWith("seen:")) {
                db.prepare(`INSERT INTO agent_cursors (user_id, project_id, change_id) VALUES (?, ?, ?)`).run(localUserId, projectId, Number(value));
            }
        }
        db.exec(`DROP TABLE state`);
    },
];

function toProject(r: ProjectRow): ProjectSummary {
    return { id: r.id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at, latestVersion: r.latest ?? null };
}

function toVersion(r: VersionRow): VersionRecord {
    const result = JSON.parse(r.result) as {
        parts: PartSummary[];
        params: Param[];
        warnings: string[];
        profile?: PrinterProfile | null;
    } & Partial<BuildChecks>;
    const profile = result.profile ?? null;
    return {
        // Versions from before assemblies have no checks.
        problems: result.problems ?? [],
        notes: result.notes ?? [],
        assembly: result.assembly ?? null,
        instances: result.instances ?? [],
        joints: result.joints ?? [],
        plates: result.plates ?? [],
        projectId: r.project_id,
        seq: r.seq,
        author: r.author,
        summary: r.summary,
        createdAt: r.created_at,
        files: JSON.parse(r.files) as Record<string, string>,
        overrides: JSON.parse(r.overrides) as Record<string, unknown>,
        parts: result.parts,
        params: result.params,
        warnings: result.warnings,
        profile,
        profileKey: profile ? profileKey(profile) : null,
    };
}
