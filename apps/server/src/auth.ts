// Users and sign-in, through Better Auth. Its `user` table, in the store's database, is Infill's user model.
// It always runs: locally a built-in user owns everything and nobody signs in. With sign-in required
// (INFILL_SIGN_IN=1) people sign in, and MCP clients such as Claude Code sign in through OAuth 2.1, with Better Auth
// as the authorization server.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { jwt } from "better-auth/plugins";
import { config } from "./config.ts";
import type { User } from "./users.ts";

/** The MCP endpoint as a protected resource: issued tokens are bound to it. */
export const mcpResource = `${config.publicUrl}/mcp`;

/**
 * The built-in user that owns everything while sign-in is off. It has no password or account, so nobody can sign in
 * as it; it is found again by this address (`.invalid` is reserved, so it's never a real one).
 */
const LOCAL_EMAIL = "local@infill.invalid";

function authOptions() {
    return {
        baseURL: config.publicUrl,
        secret: process.env.BETTER_AUTH_SECRET ?? storedSecret(),
        // The same database as the projects: users sit next to what they own.
        database: new DatabaseSync(config.dbPath),
        emailAndPassword: { enabled: true },
        plugins: [
            jwt(),
            mcp({ resource: mcpResource, loginPage: "/auth/sign-in", consentPage: "/auth/consent" }),
            // MCP 2026-07-28 clients identify themselves with a client ID metadata document instead of registering.
            cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
        ],
    } satisfies BetterAuthOptions;
}

const createAuth = (options: ReturnType<typeof authOptions>) => betterAuth(options);

export type Auth = ReturnType<typeof createAuth>;

/**
 * Creates or updates Better Auth's tables in the store's database and finds (or creates) the local user. Runs before
 * the store opens: the store's migrations give the local user what existed before owners.
 */
export async function setupAuth(): Promise<{ auth: Auth; localUser: User }> {
    fs.mkdirSync(config.dataDir, { recursive: true });
    const options = authOptions();
    // Migrate before the instance exists: it checks its tables when it starts.
    const { runMigrations } = await getMigrations(options);
    await runMigrations();
    const auth = createAuth(options);
    const { internalAdapter } = await auth.$context;
    const found = await internalAdapter.findUserByEmail(LOCAL_EMAIL);
    const user = found?.user ?? (await internalAdapter.createUser({ email: LOCAL_EMAIL, name: "Local user", emailVerified: true }, { method: "infill-local" }));
    return { auth, localUser: { id: user.id } };
}

/** The user signed in to the browser that sent these headers (Better Auth's session cookie), if any. */
export async function sessionUser(auth: Auth, headers: Headers): Promise<User | null> {
    const session = await auth.api.getSession({ headers });
    return session ? { id: session.user.id } : null;
}

function storedSecret(): string {
    const file = path.join(config.dataDir, "auth-secret");
    if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
    return fs.readFileSync(file, "utf8").trim();
}

// ---------------------------------------------------------------------------
// The two pages the authorization flow sends the browser to. Better Auth signs the authorize request into their query;
// posting that signed query back with the sign-in (or the consent) is what resumes the flow.
// ---------------------------------------------------------------------------

const SIGNED_QUERY = `function signedQuery() {
    const params = new URLSearchParams(location.search);
    const names = new Set(params.getAll("ba_param"));
    const out = new URLSearchParams();
    for (const [k, v] of params) if (k === "sig" || k === "ba_param" || names.has(k)) out.append(k, v);
    return out.toString();
}
async function post(url, body) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, oauth_query: signedQuery() }) });
    const data = await res.json().catch(() => ({}));
    if (data.url) location.href = data.url;
    else document.querySelector("#error").textContent = data.message || data.error_description || data.error || "Something went wrong (" + res.status + ")";
}`;

const page = (title: string, body: string, script: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Infill</title>
<style>body{font:15px system-ui,sans-serif;max-width:22rem;margin:4rem auto;padding:0 1rem}input,button{display:block;width:100%;box-sizing:border-box;margin:.5rem 0;padding:.6rem;font:inherit}button{cursor:pointer}#error{color:#c00}</style>
</head><body><h1>${title}</h1>${body}<p id="error"></p><script>${SIGNED_QUERY}\n${script}</script></body></html>`;

export const signInPage = page(
    "Sign in to Infill",
    `<form id="f"><input name="email" type="email" placeholder="Email" autocomplete="username" required><input name="password" type="password" placeholder="Password" autocomplete="current-password" required><button>Sign in</button></form>`,
    `document.querySelector("#f").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    post("/api/auth/sign-in/email", { email: f.get("email"), password: f.get("password") });
});`,
);

export const consentPage = page(
    "Allow access?",
    `<p><b id="client"></b> wants to use Infill as you (<span id="scope"></span>).</p><button id="allow">Allow</button><button id="deny">Deny</button>`,
    `const q = new URLSearchParams(location.search);
document.querySelector("#client").textContent = q.get("client_id");
document.querySelector("#scope").textContent = q.get("scope") || "no scopes";
document.querySelector("#allow").addEventListener("click", () => post("/api/auth/oauth2/consent", { accept: true }));
document.querySelector("#deny").addEventListener("click", () => post("/api/auth/oauth2/consent", { accept: false }));`,
);
