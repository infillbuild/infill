import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

function defaultDataDir(appName: string): string {
    if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", appName);
    return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), appName.toLowerCase());
}

/** How geometry workers start (sandbox.ts): macOS's sandbox where there is one, else directly; docker for hosting. */
function sandboxMode(): "off" | "macos" | "docker" {
    const mode = process.env.INFILL_SANDBOX ?? (process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec") ? "macos" : "off");
    if (mode !== "off" && mode !== "macos" && mode !== "docker") throw new Error(`INFILL_SANDBOX must be off, macos or docker, not "${mode}"`);
    return mode;
}

/** Names of this machine. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];
const hostList = (value: string | undefined) =>
    (value ?? "")
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);

const port = Number(process.env.INFILL_PORT ?? 7777);
const host = process.env.INFILL_HOST ?? "127.0.0.1";
const publicUrl = (process.env.INFILL_PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, "");
const publicHost = new URL(publicUrl).hostname;
const local = LOOPBACK_HOSTS.includes(publicHost);
const extraHosts = hostList(process.env.INFILL_ALLOWED_HOSTS);
const dataDir = process.env.INFILL_HOME ?? defaultDataDir("Infill");
const webDist = process.env.INFILL_WEB_DIST ?? path.join(repoRoot, "apps", "web", "dist");

export const config = {
    port,
    host,
    publicUrl,
    /**
     * Whether Infill is used on the machine it runs on (its public URL is localhost). Then it opens the slicer itself and
     * tells a local agent where an export is; otherwise exports are links.
     */
    local,
    /** Host names a request's Host header may carry: the public URL's, this machine's (the agent renderer), and INFILL_ALLOWED_HOSTS. */
    allowedHosts: new Set([publicHost, ...LOOPBACK_HOSTS, ...extraHosts]),
    /** The origin a request's Origin may name besides its own Host's (for a proxy that passes another Host). */
    publicOrigin: new URL(publicUrl).origin,
    dataDir,
    dbPath: path.join(dataDir, "infill.db"),
    /** A Postgres database for the store and Better Auth (postgres://…) instead of SQLite at dbPath. */
    databaseUrl: process.env.INFILL_DATABASE_URL || null,
    exportDir: path.join(dataDir, "exports"),
    repoRoot,
    workerDir: path.join(repoRoot, "worker"),
    /** Development (npm run dev): Vite runs inside the server and serves the web app from source with HMR. */
    dev: process.env.INFILL_DEV === "1",
    webRoot: path.join(repoRoot, "apps", "web"),
    /** The built web app. Override to test a build without touching the one a running server serves. */
    webDist,
    /** Static files of the build (scripts, styles, images). */
    webClientDir: path.join(webDist, "client"),
    /** The built TanStack Start server, which renders the pages. */
    webServerEntry: path.join(webDist, "server", "server.js"),
    uv: process.env.INFILL_UV ?? "uv",
    python: process.env.INFILL_PYTHON ?? "3.12",
    slicerApp: process.env.INFILL_SLICER ?? "BambuStudio",
    /** Whether "Open in slicer" opens the app itself (`open -a`, on a Mac Infill is used on); otherwise the browser opens a link. */
    opensSlicer: local && process.platform === "darwin",
    /** Optional Chrome/Chromium binary for agent renders (default: installed Google Chrome). */
    chromePath: process.env.INFILL_CHROME ?? null,
    buildTimeoutMs: Number(process.env.INFILL_BUILD_TIMEOUT_MS ?? 120_000),
    /** Geometry workers: how many run at once (one job each), how they are sandboxed, and each one's memory limit. */
    workers: Number(process.env.INFILL_WORKERS ?? 2),
    sandbox: sandboxMode(),
    workerMemoryMb: Number(process.env.INFILL_WORKER_MEMORY_MB ?? 2048),
    /** With INFILL_SANDBOX=docker: the worker image, CPUs per container and the container runtime (runsc for gVisor). */
    workerImage: process.env.INFILL_WORKER_IMAGE ?? "infill-worker:dev",
    workerCpus: Number(process.env.INFILL_WORKER_CPUS ?? 1),
    workerRuntime: process.env.INFILL_WORKER_RUNTIME ?? null,
    /** Sign-in required (INFILL_SIGN_IN=1): the browser API needs a session. Off, every request is the built-in local user. */
    signIn: process.env.INFILL_SIGN_IN === "1",
};
