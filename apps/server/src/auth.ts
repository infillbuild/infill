// Users and sessions, through Better Auth. Its `user` table, in the store's database, is Infill's user model.
// It always runs: locally a built-in user owns everything and nobody signs in. With sign-in required
// (INFILL_SIGN_IN=1) people sign in on the web app's /sign-in page (email and password, or GitHub and Google where
// configured), and MCP clients sign in as a person through OAuth 2.1, with Better Auth as the authorization server.
// An email and password account starts once its address is confirmed (the emailed link signs the person in); a password
// is reset through an emailed link too; and everyone gets a welcome email once they're in (email.ts sends them). On the
// account page people change their name, password and email; a new email is approved from the old address, then confirmed
// from the new one.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { sql } from "kysely";
import { getMigrations } from "better-auth/db/migration";
import { jwt } from "better-auth/plugins";
import type { FastifyBaseLogger } from "fastify";
import type { SignInProvider } from "@infill/schemas";
import { config } from "./config.ts";
import { newId } from "./ids.ts";
import type { Db } from "./db.ts";
import { emailDelivery, Mailer } from "./email.ts";
import { personName } from "./names.ts";
import type { User } from "./users.ts";

/**
 * The built-in user that owns everything while sign-in is off. It has no password or account, so nobody can sign in
 * as it; it is found again by this address (`.invalid` is reserved, so it's never a real one).
 */
const LOCAL_EMAIL = "local@infill.invalid";

/** The MCP endpoint as an OAuth protected resource: access tokens are bound to it. */
export const mcpResource = `${config.publicUrl}/mcp`;

const { github, google } = config.oauthApps;

/**
 * Fetches a client's metadata document (and its keys) as Better Auth's own transport does, and reads one field the way
 * the clients that set it mean it. A document may list the ways its client can prove itself at the token endpoint
 * (`token_endpoint_auth_methods_supported`, MCP SEP-3149) next to the single preferred one. Better Auth knows only the
 * single one and holds the client to it. ChatGPT prefers a signed request, lists none as well, and then sends none: it
 * was refused. A client that lists none is registered as a public client, like every other agent here: PKCE is what
 * protects the exchange either way.
 */
const fetchClientMetadata: typeof fetchClientMetadataResource = async (input, init) => {
    const response = await fetchClientMetadataResource(input, init);
    if (!response.ok) return response;
    const text = await response.text();
    const headers = new Headers(response.headers);
    // The body is passed on decoded, and may change length below.
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(asPublicClient(text), { status: response.status, statusText: response.statusText, headers });
};

function asPublicClient(text: string): string {
    let doc: unknown;
    try {
        doc = JSON.parse(text);
    } catch {
        return text;
    }
    if (typeof doc !== "object" || doc === null) return text;
    const { token_endpoint_auth_methods_supported: methods, token_endpoint_auth_method: preferred } = doc as Record<string, unknown>;
    if (!Array.isArray(methods) || !methods.includes("none") || preferred === "none") return text;
    return JSON.stringify({ ...doc, token_endpoint_auth_method: "none" });
}

/** The social providers people can sign in with, besides email and password. */
export const signInProviders: SignInProvider[] = [...(github ? ["github" as const] : []), ...(google ? ["google" as const] : [])];

if (config.signIn && config.emailSignIn && emailDelivery === "off") {
    throw new Error("Email sign-in sends a link to confirm each address, and resets passwords by email: set RESEND_API_KEY, or INFILL_EMAIL_SIGN_IN=0.");
}
if (config.signIn && !config.emailSignIn && signInProviders.length === 0) {
    throw new Error("With INFILL_EMAIL_SIGN_IN=0 nobody could sign in: set up a GitHub or Google OAuth app, or turn email sign-in back on.");
}

/** An emailed link, landing on another page of the web app than the one its request named. */
function landingAt(url: string, callbackURL: string): string {
    const link = new URL(url);
    link.searchParams.set("callbackURL", callbackURL);
    return link.href;
}

/** Whether the user has a password, or signs in only with Google or GitHub. */
async function hasPassword(db: Db, userId: string): Promise<boolean> {
    const { rows } = await sql`SELECT 1 FROM account WHERE "userId" = ${userId} AND "providerId" = 'credential'`.execute(db);
    return rows.length > 0;
}

/**
 * Users confirming their address for the first time, between Better Auth's hooks before and after it (one request). Only
 * they get the welcome: the hook after also runs when someone confirms a new address, and the one before doesn't.
 */
const confirmingFirst = new Set<string>();

function authOptions(db: Db, mailer: Mailer) {
    return {
        baseURL: config.publicUrl,
        secret: config.authSecret ?? storedSecret(),
        // The store's database and connection: users sit next to what they own.
        database: { db, type: "sqlite" as const },
        emailAndPassword: {
            enabled: config.emailSignIn,
            // Signing in waits for the address to be confirmed; trying before then sends the link again (sendOnSignIn).
            requireEmailVerification: true,
            // The link opens the web app's /reset-password page with the token (the request names it as redirectTo). For an
            // account without a password, it sets the first one: "Set a password" on the account page asks for this link.
            sendResetPassword: async ({ user, url }) => mailer.later(hasPassword(db, user.id).then((has) => mailer.resetPassword(user, url, has))),
            // Whoever had the old password is signed out everywhere.
            revokeSessionsOnPasswordReset: true,
        },
        emailVerification: {
            // A verified user gets one only for a new address, after approving the move from the old one (changeEmail below):
            // it says so, and lands on the account page.
            sendVerificationEmail: async ({ user, url }) =>
                mailer.later(user.emailVerified ? mailer.verifyEmail(user, landingAt(url, "/account?email=changed"), true) : mailer.verifyEmail(user, url)),
            sendOnSignUp: true,
            sendOnSignIn: true,
            // The link signs the person in, then goes on to the callback URL the sign-up gave.
            autoSignInAfterVerification: true,
            expiresIn: 24 * 60 * 60,
            // In: the welcome. People who sign in with GitHub or Google get it when their account is created (below).
            beforeEmailVerification: async (user) => {
                confirmingFirst.add(user.id);
            },
            afterEmailVerification: async (user) => {
                if (confirmingFirst.delete(user.id)) mailer.later(mailer.welcome(user));
            },
        },
        user: {
            // A new email is approved from the current address first (its link lands back on the account page and sends the
            // confirmation to the new address), so a signed-in browser alone can't move the account elsewhere.
            changeEmail: {
                enabled: true,
                sendChangeEmailConfirmation: async ({ user, newEmail, url }) => mailer.later(mailer.approveEmailChange(user, newEmail, url)),
            },
        },
        databaseHooks: {
            user: {
                // However a name gets here (signing up, the account page, GitHub or Google), it is stored on one line.
                update: { before: async (user) => ({ data: user.name === undefined ? {} : { name: personName(user.name) } }) },
                create: {
                    before: async (user) => ({ data: { name: personName(user.name) } }),
                    after: async (user) => {
                        if (user.emailVerified && user.email !== LOCAL_EMAIL) mailer.later(mailer.welcome(user));
                    },
                },
            },
        },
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
            cimd({ fetchClientMetadataResource: fetchClientMetadata, metadataProfile: "mcp-2026-07-28" }),
        ],
    } satisfies BetterAuthOptions;
}

const createAuth = (options: ReturnType<typeof authOptions>) => betterAuth(options);

export type Auth = ReturnType<typeof createAuth>;

/**
 * Creates or updates Better Auth's tables and finds (or creates) the local user. Runs before our own migrations: they
 * give the local user what existed before owners.
 */
export async function setupAuth(db: Db, log: FastifyBaseLogger): Promise<{ auth: Auth; localUser: User }> {
    const options = authOptions(db, new Mailer(log));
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
