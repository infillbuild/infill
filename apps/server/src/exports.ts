// Exported files, each behind a link that needs no session: the slicer downloads it ("Open in Bambu Studio"), and so
// can an agent. The link carries a random token, so only whoever was given it can fetch the file, and it expires after
// a day. The files are blobs (exports/<project>/<token>/<name>, blobs.ts).
import { randomBytes } from "node:crypto";
import { isKey, type BlobStore } from "./blobs.ts";
import { config } from "./config.ts";

const TTL_MS = 24 * 60 * 60 * 1000;
/** 16 random bytes, base64url. */
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const PROJECT_ID = /^[a-z0-9-]+$/;

export type ExportLink = { name: string; url: string };

export class Exports {
    private sweptAt = 0;

    constructor(private readonly blobs: BlobStore) {}

    /** Stores a new export of a project and returns its link. */
    async save(projectId: string, name: string, data: Uint8Array): Promise<ExportLink> {
        // Best effort: an export that fails to go now goes on a later sweep.
        this.sweep().catch(() => {});
        const token = randomBytes(16).toString("base64url");
        await this.blobs.put(key(projectId, token, name), data);
        return { name, url: `${config.publicUrl}/api/exports/${projectId}/${token}/${encodeURIComponent(name)}` };
    }

    /** The file behind a link, or null if there is none or it has expired. */
    async find(projectId: string, token: string, name: string): Promise<Buffer | null> {
        if (!PROJECT_ID.test(projectId) || !TOKEN.test(token) || !isKey(name) || name.includes("/")) return null;
        const k = key(projectId, token, name);
        const info = await this.blobs.stat(k);
        if (!info) return null;
        if (expired(info.modifiedAt)) {
            await this.blobs.delete(k);
            return null;
        }
        return this.blobs.get(k);
    }

    async removeProject(projectId: string): Promise<void> {
        if (PROJECT_ID.test(projectId)) await this.blobs.deletePrefix(`exports/${projectId}/`);
    }

    /** Removes expired exports, at most once an hour. */
    private async sweep(): Promise<void> {
        if (Date.now() - this.sweptAt < 60 * 60 * 1000) return;
        this.sweptAt = Date.now();
        for (const blob of await this.blobs.list("exports/")) if (expired(blob.modifiedAt)) await this.blobs.delete(blob.key);
    }
}

function key(projectId: string, token: string, name: string): string {
    return `exports/${projectId}/${token}/${name}`;
}

function expired(modifiedAt: number): boolean {
    return Date.now() - modifiedAt > TTL_MS;
}
