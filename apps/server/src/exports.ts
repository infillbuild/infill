// Exported files, each behind a link that needs no session: the slicer downloads it ("Open in Bambu Studio"), and so
// can an agent. The link carries a random token, so only whoever was given it can fetch the file, and it expires after
// a day. Hosted, object storage with signed URLs can take this over (docs/hosting.md).
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.ts";

const TTL_MS = 24 * 60 * 60 * 1000;
/** 16 random bytes, base64url. */
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const PROJECT_ID = /^[a-z0-9-]+$/;

export type ExportFile = { path: string; url: string };

export class Exports {
    private sweptAt = 0;

    constructor(private readonly dir: string) {}

    /** Where a new export of a project goes (exports/<project>/<token>/<name>), and its link. */
    create(projectId: string, name: string): ExportFile {
        this.sweep();
        const token = randomBytes(16).toString("base64url");
        const folder = path.join(this.dir, projectId, token);
        fs.mkdirSync(folder, { recursive: true });
        return { path: path.join(folder, name), url: `${config.publicUrl}/api/exports/${projectId}/${token}/${encodeURIComponent(name)}` };
    }

    /** The file behind a link, or null if there is none or it has expired. */
    find(projectId: string, token: string, name: string): string | null {
        if (!PROJECT_ID.test(projectId) || !TOKEN.test(token) || name !== path.basename(name) || name.startsWith(".")) return null;
        const folder = path.join(this.dir, projectId, token);
        try {
            if (expired(folder)) {
                fs.rmSync(folder, { recursive: true, force: true });
                return null;
            }
            const file = path.join(folder, name);
            return fs.statSync(file).isFile() ? file : null;
        } catch {
            return null;
        }
    }

    removeProject(projectId: string): void {
        if (PROJECT_ID.test(projectId)) fs.rmSync(path.join(this.dir, projectId), { recursive: true, force: true });
    }

    /** Removes expired exports, at most once an hour. */
    private sweep(): void {
        if (Date.now() - this.sweptAt < 60 * 60 * 1000) return;
        this.sweptAt = Date.now();
        for (const project of entries(this.dir)) {
            const projectDir = path.join(this.dir, project);
            for (const token of entries(projectDir)) {
                const folder = path.join(projectDir, token);
                if (TOKEN.test(token) && expired(folder)) fs.rmSync(folder, { recursive: true, force: true });
            }
            if (PROJECT_ID.test(project) && entries(projectDir).length === 0) fs.rmSync(projectDir, { recursive: true, force: true });
        }
    }
}

function expired(folder: string): boolean {
    return Date.now() - fs.statSync(folder).mtimeMs > TTL_MS;
}

/** The folders in a folder (none if it doesn't exist). */
function entries(dir: string): string[] {
    try {
        return fs
            .readdirSync(dir, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .map((e) => e.name);
    } catch {
        return [];
    }
}
