import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.ts";

const LEGACY_IMPORT = /\bpartsmith\b/g;

/**
 * One-time move of data from before the rename (Partsmith -> Infill): renames the data folder and database, and points
 * stored model scripts at the renamed helper library (`import partsmith as ps` -> `import infill as ps`), including
 * every saved version so reverts keep building. Runs only when the old folder exists and the new one doesn't.
 */
export function migrateLegacyData(): string | null {
    const legacy = config.legacyDataDir;
    if (!legacy || !fs.existsSync(legacy) || fs.existsSync(config.dataDir)) return null;

    fs.mkdirSync(path.dirname(config.dataDir), { recursive: true });
    fs.renameSync(legacy, config.dataDir);
    for (const suffix of ["", "-wal", "-shm"]) {
        const from = path.join(config.dataDir, `partsmith.db${suffix}`);
        if (fs.existsSync(from)) fs.renameSync(from, `${config.dbPath}${suffix}`);
    }
    if (!fs.existsSync(config.dbPath)) return `Moved ${legacy} to ${config.dataDir}.`;

    const db = new DatabaseSync(config.dbPath);
    let files = 0;
    let versions = 0;
    db.exec("BEGIN");
    try {
        const fileRows = db.prepare(`SELECT project_id, path, content FROM files WHERE path LIKE '%.py'`).all() as unknown as {
            project_id: string;
            path: string;
            content: string;
        }[];
        const updateFile = db.prepare(`UPDATE files SET content = ? WHERE project_id = ? AND path = ?`);
        for (const row of fileRows) {
            const next = row.content.replace(LEGACY_IMPORT, "infill");
            if (next !== row.content) {
                updateFile.run(next, row.project_id, row.path);
                files++;
            }
        }

        const versionRows = db.prepare(`SELECT project_id, seq, files FROM versions`).all() as unknown as {
            project_id: string;
            seq: number;
            files: string;
        }[];
        const updateVersion = db.prepare(`UPDATE versions SET files = ? WHERE project_id = ? AND seq = ?`);
        for (const row of versionRows) {
            const stored = JSON.parse(row.files) as Record<string, string>;
            let changed = false;
            for (const [file, content] of Object.entries(stored)) {
                if (!file.endsWith(".py")) continue;
                const next = content.replace(LEGACY_IMPORT, "infill");
                if (next !== content) {
                    stored[file] = next;
                    changed = true;
                }
            }
            if (changed) {
                updateVersion.run(JSON.stringify(stored), row.project_id, row.seq);
                versions++;
            }
        }
        db.exec("COMMIT");
    } catch (err) {
        db.exec("ROLLBACK");
        throw err;
    } finally {
        db.close();
    }
    return `Moved ${legacy} to ${config.dataDir} and updated the imports in ${files} files and ${versions} versions.`;
}
