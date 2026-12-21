import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SignInProvider } from "@infill/schemas";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

/** A setting from the environment (or .env, see env.ts). An empty value counts as unset, as `KEY=` in a .env file means. */
function setting(name: string): string | undefined {
    const value = process.env[name]?.trim();
    return value ? value : undefined;
}

function numberSetting(name: string, fallback: number): number {
    const value = setting(name);
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${name} must be a number, not "${value}"`);
    return number;
}

/** A social provider's OAuth app (INFILL_GITHUB_CLIENT_ID and INFILL_GITHUB_CLIENT_SECRET, likewise Google), if configured. */
function oauthApp(provider: SignInProvider) {
    const prefix = `INFILL_${provider.toUpperCase()}`;
    const clientId = setting(`${prefix}_CLIENT_ID`);
    const clientSecret = setting(`${prefix}_CLIENT_SECRET`);
    return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}

function defaultDataDir(appName: string): string {
    if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", appName);
    return path.join(setting("XDG_DATA_HOME") ?? path.join(os.homedir(), ".local", "share"), appName.toLowerCase());
}

function analyticsSetup(): { scriptUrl: string; websiteId: string; scriptIntegrity: string | null } | null {
    const scriptUrl = setting("INFILL_UMAMI_SCRIPT_URL");
    const websiteId = setting("INFILL_UMAMI_WEBSITE_ID");
    return scriptUrl && websiteId ? { scriptUrl, websiteId, scriptIntegrity: setting("INFILL_UMAMI_SCRIPT_INTEGRITY") ?? null } : null;
}

/** How geometry workers start (sandbox.ts): macOS's sandbox where there is one, else directly; e2b for hosting. */
function sandboxMode(): "off" | "macos" | "docker" | "e2b" {
    const mode = setting("INFILL_SANDBOX") ?? (process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec") ? "macos" : "off");
    if (mode !== "off" && mode !== "macos" && mode !== "docker" && mode !== "e2b")
        throw new Error(`INFILL_SANDBOX must be off, macos, docker or e2b, not "${mode}"`);
    return mode;
}

/** Names of this machine. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];
const hostList = (value: string | undefined) =>
    (value ?? "")
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);

const port = numberSetting("INFILL_PORT", 7777);
const host = setting("INFILL_HOST") ?? "127.0.0.1";
const publicUrl = (setting("INFILL_PUBLIC_URL") ?? `http://localhost:${port}`).replace(/\/+$/, "");
const publicHost = new URL(publicUrl).hostname;
const hosted = !LOOPBACK_HOSTS.includes(publicHost);
const extraHosts = hostList(setting("INFILL_ALLOWED_HOSTS"));
const dataDir = setting("INFILL_HOME") ?? defaultDataDir("Infill");
const webDist = setting("INFILL_WEB_DIST") ?? path.join(repoRoot, "apps", "web", "dist");

export const config = {
    port,
    host,
    publicUrl,
    /** Reached from elsewhere than this machine, so whoever signs up runs code here (sandbox.ts refuses an unisolated sandbox). */
    hosted,
    /** Host names a request's Host header may carry: the public URL's, this machine's (the agent renderer), and INFILL_ALLOWED_HOSTS. */
    allowedHosts: new Set([publicHost, ...LOOPBACK_HOSTS, ...extraHosts]),
    /** The origin a request's Origin may name besides its own Host's (for a proxy that passes another Host). */
    publicOrigin: new URL(publicUrl).origin,
    dataDir,
    dbPath: path.join(dataDir, "infill.db"),
    /** Meshes and exports (blobs.ts): files the database points at, kept out of it. */
    blobDir: path.join(dataDir, "blobs"),
    repoRoot,
    workerDir: setting("INFILL_WORKER_DIR") ?? path.join(repoRoot, "worker"),
    /** Development (npm run dev): Vite runs inside the server and serves the web app from source with HMR. */
    dev: setting("INFILL_DEV") === "1",
    webRoot: path.join(repoRoot, "apps", "web"),
    /** The built web app. Override to test a build without touching the one a running server serves. */
    webDist,
    /** Static files of the build (scripts, styles, images). */
    webClientDir: path.join(webDist, "client"),
    /** The built TanStack Start server, which renders the pages. */
    webServerEntry: path.join(webDist, "server", "server.js"),
    uv: setting("INFILL_UV") ?? "uv",
    python: setting("INFILL_PYTHON") ?? "3.12",
    /** Optional Chrome/Chromium binary for agent renders (default: installed Google Chrome). */
    chromePath: setting("INFILL_CHROME") ?? null,
    buildTimeoutMs: numberSetting("INFILL_BUILD_TIMEOUT_MS", 120_000),
    /** Geometry workers, one per project: how they are sandboxed, and each one's memory limit. */
    sandbox: sandboxMode(),
    workerMemoryMb: numberSetting("INFILL_WORKER_MEMORY_MB", 2048),
    /** With INFILL_SANDBOX=docker: the worker image, CPUs per container and the container runtime (runsc for gVisor). */
    workerImage: setting("INFILL_WORKER_IMAGE") ?? "infill-worker:dev",
    workerCpus: numberSetting("INFILL_WORKER_CPUS", 1),
    workerRuntime: setting("INFILL_WORKER_RUNTIME") ?? null,
    /** With INFILL_SANDBOX=e2b: the template (npm run sandbox:template), and how long a sandbox stays on after its last job. */
    e2bTemplate: setting("INFILL_E2B_TEMPLATE") ?? "infill-worker",
    sandboxIdleMs: numberSetting("INFILL_SANDBOX_IDLE_MS", 30_000),
    /** With INFILL_SANDBOX=e2b: how many sandboxes run at once, under the plan's limit, so E2B never refuses someone's build. */
    maxSandboxes: numberSetting("INFILL_MAX_SANDBOXES", 16),
    /**
     * What one user may use, so that nobody's use crowds out everyone else's (limits.ts, workspace.ts, e2b.ts). Each is a
     * setting, and 0 means no limit. A server only its own machine reaches has none unless they're set.
     */
    limits: {
        /** With INFILL_SANDBOX=e2b: how many of a user's projects have a sandbox running at once. */
        sandboxes: numberSetting("INFILL_LIMIT_SANDBOXES", hosted ? 2 : 0),
        /** Builds that save a version, started in any 10 minutes. Previews don't count. */
        builds: numberSetting("INFILL_LIMIT_BUILDS", hosted ? 30 : 0),
        /**
         * Projects a user owns (shared with them don't count). Possibly to remove later: storage, builds and running
         * sandboxes already bound what an account costs, a paused E2B sandbox costs nothing per project, and accounts are free.
         */
        projects: numberSetting("INFILL_LIMIT_PROJECTS", hosted ? 25 : 0),
        /** What a user's versions store, in MB (versions.bytes). Past it, their projects build no new versions. */
        storageMb: numberSetting("INFILL_LIMIT_STORAGE_MB", hosted ? 1024 : 0),
    },
    /** Sign-in required (INFILL_SIGN_IN=1): the browser API needs a session. Off, every request is the built-in local user. */
    signIn: setting("INFILL_SIGN_IN") === "1",
    /** Email and password, sign-up included; INFILL_EMAIL_SIGN_IN=0 leaves only the OAuth apps. Needs no outside service, so it's on unless turned off. */
    emailSignIn: setting("INFILL_EMAIL_SIGN_IN") !== "0",
    /** The public site at / (INFILL_SITE=1), for the hosted app. Off, / opens the projects. */
    site: setting("INFILL_SITE") === "1",
    /** Umami on the public site, only where it's set up: any other copy of Infill loads nothing from anyone's analytics. */
    analytics: analyticsSetup(),
    /**
     * The token OpenAI's plugin portal asks this domain to serve, to prove whoever submits the plugin (plugin/) runs the
     * MCP server it names. Unset, the path doesn't exist.
     */
    openaiAppsChallenge: setting("INFILL_OPENAI_APPS_CHALLENGE") ?? null,
    /** Resend's API key: the account emails (verification, password reset, welcome) go out through it (email.ts). */
    resendApiKey: setting("RESEND_API_KEY") ?? null,
    /**
     * Who those emails are from: an address on a domain verified in Resend. A subdomain of its own keeps their sending
     * reputation apart from the root domain's own mail and from any newsletter later.
     */
    emailFrom: setting("INFILL_EMAIL_FROM") ?? "Infill <hello@mail.infill.build>",
    /** Where replies to them go: an inbox someone reads (the sending subdomain receives nothing). Unset, they have no Reply-To. */
    emailReplyTo: setting("INFILL_EMAIL_REPLY_TO") ?? null,
    /** Who hears that someone asked for higher limits: the inbox replies go to, unless another is named. Unset, nobody can ask. */
    limitRequestsTo: setting("INFILL_LIMIT_REQUESTS_TO") ?? setting("INFILL_EMAIL_REPLY_TO") ?? null,
    /** OAuth apps for "Continue with GitHub" and "with Google", where configured. */
    oauthApps: { github: oauthApp("github"), google: oauthApp("google") },
    /** Signs sessions and OAuth requests. Unset, auth.ts generates one into the data folder. */
    authSecret: setting("BETTER_AUTH_SECRET") ?? null,
    /** Log level (INFILL_LOG=debug shows Fastify's own detail). */
    logLevel: setting("INFILL_LOG") ?? "info",
    /** Bambu Studio's `BBL` system profiles folder, for the 3MF export (default: the installed Bambu Studio's). */
    bambuProfiles: setting("INFILL_BAMBU_PROFILES") ?? null,
    /** Print the workers' stderr after startup too. */
    debugWorker: setting("INFILL_DEBUG_WORKER") !== undefined,
};
