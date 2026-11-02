// Users and sessions, through Better Auth. Its `user` table, in the store's database, is Infill's user model.
// It always runs: locally a built-in user owns everything and nobody signs in. With sign-in required
// (INFILL_SIGN_IN=1) people sign in on the web app's /sign-in page (email and password, or GitHub and Google where
// configured), and MCP clients sign in as a person through OAuth 2.1, with Better Auth as the authorization server.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { jwt } from "better-auth/plugins";
import type { SignInProvider } from "@infill/schemas";
import { config } from "./config.ts";
import { newId } from "./ids.ts";
import type { Db } from "./db.ts";
import type { User } from "./users.ts";

/**
 * The built-in user that owns everything while sign-in is off. It has no password or account, so nobody can sign in
 * as it; it is found again by this address (`.invalid` is reserved, so it's never a real one).
 */
const LOCAL_EMAIL = "local@infill.invalid";

/** The MCP endpoint as an OAuth protected resource: access tokens are bound to it. */
export const mcpResource = `${config.publicUrl}/mcp`;

/** A social provider's OAuth app (INFILL_GITHUB_CLIENT_ID and INFILL_GITHUB_CLIENT_SECRET, likewise Google), if configured. */
function oauthApp(provider: SignInProvider) {
    const prefix = `INFILL_${provider.toUpperCase()}`;
    const clientId = process.env[`${prefix}_CLIENT_ID`];
    const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
    return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}
const github = oauthApp("github");
const google = oauthApp("google");

/** The social providers people can sign in with, besides email and password. */
export const signInProviders: SignInProvider[] = [...(github ? ["github" as const] : []), ...(google ? ["google" as const] : [])];

function authOptions(db: Db) {
    return {
        baseURL: config.publicUrl,
        secret: process.env.BETTER_AUTH_SECRET ?? storedSecret(),
        // The store's database and connection: users sit next to what they own.
        database: { db, type: "sqlite" as const },
        emailAndPassword: { enabled: true },
        // Users, sessions and OAuth records get our ids too (session tokens and secrets stay Better Auth's random ones).
        advanced: { database: { generateId: () => newId() } },
        socialProviders: { ...(github && { github }), ...(google && { google }) },
        plugins: [
            // Access tokens are JWTs, checked against Better Auth's keys (requireMcpAuth), so they aren't stored.
            jwt(),
            // The authorization server for MCP clients; its sign-in and consent pages are the web app's, and the sign-in page
            // may ask for the client's name before anyone has signed in.
            mcp({ resource: mcpResource, loginPage: "/sign-in", consentPage: "/consent", allowPublicClientPrelogin: true }),
            // MCP 2026-07-28 clients identify themselves by a client ID metadata document instead of registering.
            cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
        ],
    } satisfies BetterAuthOptions;
}

const createAuth = (options: ReturnType<typeof authOptions>) => betterAuth(options);

export type Auth = ReturnType<typeof createAuth>;

/**
 * Creates or updates Better Auth's tables and finds (or creates) the local user. Runs before our own migrations: they
 * give the local user what existed before owners.
 */
export async function setupAuth(db: Db): Promise<{ auth: Auth; localUser: User }> {
    const options = authOptions(db);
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
