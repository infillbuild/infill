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

/** SQLite-backed store. The interface is what matters: a hosted version swaps this for Postgres + object storage. */
export class Store {
    private db: DatabaseSync;

    constructor(dbPath: string) {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        this.db = new DatabaseSync(dbPath);
        this.db.exec(`
      PRAGMA journal_mode = WAL;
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
      -- The browser no longer tracks which project the agent opened.
      DELETE FROM state WHERE key = 'focusedProject';
    `);
    }

    // -- projects -------------------------------------------------------------

    listProjects(): ProjectSummary[] {
        const rows = this.db
            .prepare(
                `SELECT p.id, p.name, p.created_at, p.updated_at, (SELECT MAX(seq) FROM versions v WHERE v.project_id = p.id) AS latest
         FROM projects p ORDER BY p.updated_at DESC`,
            )
            .all() as unknown as ProjectRow[];
        return rows.map(toProject);
    }

    /** Each project's latest version, summarized for the browser's project cards. */
    latestBuilds(): Map<string, LatestBuild> {
        const rows = this.db
            .prepare(
                `SELECT v.project_id, v.seq, v.author, v.summary, v.created_at, v.result FROM versions v
         WHERE v.seq = (SELECT MAX(seq) FROM versions w WHERE w.project_id = v.project_id)`,
            )
            .all() as unknown as Pick<VersionRow, "project_id" | "seq" | "author" | "summary" | "created_at" | "result">[];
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

    createProject(id: string, name: string): ProjectSummary {
        const now = new Date().toISOString();
        this.db.prepare(`INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(id, name, now, now);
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
            this.db.prepare(`DELETE FROM projects WHERE id = ?`).run(id);
            for (const key of [`edit:${id}`, `seen:${id}`]) this.db.prepare(`DELETE FROM state WHERE key = ?`).run(key);
            this.db.exec("COMMIT");
        } catch (err) {
            this.db.exec("ROLLBACK");
            throw err;
        }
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

    addChange(projectId: string | null, kind: ChangeRecord["kind"], text: string): ChangeRecord {
        const at = new Date().toISOString();
        const res = this.db.prepare(`INSERT INTO changes (project_id, at, kind, text) VALUES (?, ?, ?, ?)`).run(projectId, at, kind, text);
        return { id: Number(res.lastInsertRowid), projectId, at, kind, text };
    }

    /** Changes after `cursor` for one project, plus global ones (projectId null). */
    changesSince(cursor: number, projectId: string | null): ChangeRecord[] {
        const rows = this.db
            .prepare(`SELECT id, project_id, at, kind, text FROM changes WHERE id > ? AND (project_id IS NULL OR project_id = ?) ORDER BY id`)
            .all(cursor, projectId) as unknown as { id: number; project_id: string | null; at: string; kind: ChangeRecord["kind"]; text: string }[];
        return rows.map((r) => ({ id: r.id, projectId: r.project_id, at: r.at, kind: r.kind, text: r.text }));
    }

    latestChangeId(): number {
        const row = this.db.prepare(`SELECT MAX(id) AS id FROM changes`).get() as { id: number | null };
        return row.id ?? 0;
    }

    // -- app state ------------------------------------------------------------

    getState(key: string): string | null {
        const row = this.db.prepare(`SELECT value FROM state WHERE key = ?`).get(key) as { value: string } | undefined;
        return row?.value ?? null;
    }

    setState(key: string, value: string): void {
        this.db.prepare(`INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
    }
}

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
