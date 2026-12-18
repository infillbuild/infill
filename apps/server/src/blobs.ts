// Blobs: the files the database points at but doesn't hold, by key: a version's mesh ("meshes/<project>/<seq>.json") and
// exports ("exports/<project>/<token>/<name>"). They are most of the data and only ever written whole, read whole and
// deleted, so they live outside the database, which stays small and quick to back up. Behind one interface, so where
// they live is a setting: a folder (FsBlobStore) for now, object storage once there's more than one app server
// (docs/architecture.md, under Planned).
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export type BlobInfo = { key: string; bytes: number; modifiedAt: number };

export interface BlobStore {
    /** Writes the blob whole, replacing any under that key. A reader sees the old one or the new one, never part of it. */
    put(key: string, data: string | Uint8Array): Promise<void>;
    /** The blob, or null if there is none. */
    get(key: string): Promise<Buffer | null>;
    stat(key: string): Promise<BlobInfo | null>;
    /** Every blob under a prefix ("exports/"), in no particular order. */
    list(prefix: string): Promise<BlobInfo[]>;
    delete(key: string): Promise<void>;
    /** Removes every blob under a prefix ("meshes/<project>/"). */
    deletePrefix(prefix: string): Promise<void>;
}

/** The disk is too full to take the blob. */
export class OutOfSpaceError extends Error {
    constructor() {
        super("The server is short of disk space. Try again later.");
    }
}

/**
 * A key's names: letters, digits, dots, dashes, underscores and "+", never starting with a dot (so never "." or "..",
 * and FsBlobStore's temporary files can't be keys), joined by "/".
 */
const NAME = /^[A-Za-z0-9_+-][A-Za-z0-9._+-]*$/;

export function isKey(key: string): boolean {
    return key.split("/").every((name) => NAME.test(name));
}

function names(key: string): string[] {
    if (!isKey(key)) throw new Error(`Not a blob key: ${JSON.stringify(key)}`);
    return key.split("/");
}

/** A prefix is a key followed by "/": deleting or listing one never reaches a sibling ("meshes/a/" isn't "meshes/ab/"). */
function prefixNames(prefix: string): string[] {
    if (!prefix.endsWith("/")) throw new Error(`A blob prefix ends with "/": ${JSON.stringify(prefix)}`);
    return names(prefix.slice(0, -1));
}

/**
 * Blobs as files in a folder, a key's names as its path. A blob is written to a temporary file next to it and renamed
 * into place. Below `minFreeBytes` of free disk it refuses new blobs: the blobs come from the geometry worker, so they
 * could be any size, and the database on the same disk needs room to work.
 */
export class FsBlobStore implements BlobStore {
    constructor(
        private readonly root: string,
        private readonly minFreeBytes = 0,
    ) {}

    private file(key: string): string {
        return path.join(this.root, ...names(key));
    }

    async put(key: string, data: string | Uint8Array): Promise<void> {
        const file = this.file(key);
        const dir = path.dirname(file);
        await fs.mkdir(dir, { recursive: true });
        if (this.minFreeBytes > 0) {
            const disk = await fs.statfs(dir);
            const bytes = typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
            if (disk.bavail * disk.bsize - bytes < this.minFreeBytes) throw new OutOfSpaceError();
        }
        const temp = path.join(dir, `.${path.basename(file)}.${randomBytes(6).toString("hex")}`);
        try {
            await fs.writeFile(temp, data);
            await fs.rename(temp, file);
        } catch (err) {
            await fs.rm(temp, { force: true });
            throw err;
        }
    }

    async get(key: string): Promise<Buffer | null> {
        try {
            return await fs.readFile(this.file(key));
        } catch (err) {
            if (missing(err)) return null;
            throw err;
        }
    }

    async stat(key: string): Promise<BlobInfo | null> {
        try {
            const s = await fs.stat(this.file(key));
            return s.isFile() ? { key, bytes: s.size, modifiedAt: s.mtimeMs } : null;
        } catch (err) {
            if (missing(err)) return null;
            throw err;
        }
    }

    async list(prefix: string): Promise<BlobInfo[]> {
        const dir = path.join(this.root, ...prefixNames(prefix));
        let entries;
        try {
            entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
        } catch (err) {
            if (missing(err)) return [];
            throw err;
        }
        const blobs: BlobInfo[] = [];
        for (const e of entries) {
            if (!e.isFile()) continue;
            const key = path.relative(this.root, path.join(e.parentPath, e.name)).split(path.sep).join("/");
            if (!isKey(key)) continue; // a temporary file
            const info = await this.stat(key);
            if (info) blobs.push(info);
        }
        return blobs;
    }

    async delete(key: string): Promise<void> {
        const file = this.file(key);
        await fs.rm(file, { force: true });
        await this.prune(path.dirname(file));
    }

    async deletePrefix(prefix: string): Promise<void> {
        const dir = path.join(this.root, ...prefixNames(prefix));
        await fs.rm(dir, { recursive: true, force: true });
        await this.prune(path.dirname(dir));
    }

    /** Removes the folders a delete left empty, up to the root. */
    private async prune(dir: string): Promise<void> {
        while (dir !== this.root && dir.startsWith(this.root + path.sep)) {
            try {
                await fs.rmdir(dir);
            } catch {
                return; // not empty, or already gone
            }
            dir = path.dirname(dir);
        }
    }
}

function missing(err: unknown): boolean {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR";
}
