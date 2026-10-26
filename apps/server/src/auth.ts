// Users and sessions, through Better Auth. Its `user` table, in the store's database, is Infill's user model.
// It always runs: locally a built-in user owns everything and nobody signs in. With sign-in required
// (INFILL_SIGN_IN=1) the browser API needs a Better Auth session. Sign-in pages and MCP sign-in come later
// (docs/hosting.md, step 4).
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { config } from "./config.ts";
import type { User } from "./users.ts";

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
