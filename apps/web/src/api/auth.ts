// Signing in and out, confirming an email address, resetting a password, and consent for MCP clients: Better Auth's
// endpoints under /api/auth (with sign-in required only).
import { queryOptions } from "@tanstack/react-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import type { SignInProvider } from "@infill/schemas";
import { apiUrl } from "@/api/client";

export type Session = { user: { id: string; name: string; email: string; image?: string | null } } | null;
export type OAuthClient = { client_name?: string; client_uri?: string; logo_uri?: string };

/** Who is signed in to this browser (null: nobody). */
export const sessionQuery = queryOptions({
    queryKey: ["session"],
    queryFn: () => call<Session>("GET", "/api/auth/get-session"),
    staleTime: 60_000,
});

/**
 * The authorization request Better Auth signed into this page's URL while an MCP client signs someone in. Sent back
 * with the sign-in (or the consent), it lets Better Auth carry on with the client's request.
 */
export function oauthQuery(): string | undefined {
    const query = window.location.search.slice(1);
    return new URLSearchParams(query).has("sig") ? query : undefined;
}

/**
 * The cookies of the browser a page is for. While the server renders the page, its own requests to the API carry none,
 * so it passes these on; in the browser, fetch sends them by itself.
 */
const browserCookies = createIsomorphicFn()
    .server(() => getRequestHeader("cookie"))
    .client(() => undefined);

/** Whether someone is signed in to the browser a page is for, also while the server renders it (the website's header). */
export async function isSignedIn(): Promise<boolean> {
    const cookie = browserCookies();
    if (import.meta.env.SSR && !cookie) return false;
    const res = await fetch(apiUrl("/api/auth/get-session"), { credentials: "include", headers: cookie ? { cookie } : undefined });
    return res.ok && (await res.json().catch(() => null)) !== null;
}

/**
 * The authorization request an MCP client started, as it first reached Better Auth: the signed query without its
 * signature. Opened again once someone is signed in, it carries on where the sign-in page took over.
 */
export function authorizeUrl(oauth: string): string {
    const query = new URLSearchParams(oauth);
    for (const signed of ["sig", "exp", "ba_iat", "ba_pl"]) query.delete(signed);
    return `/api/auth/oauth2/authorize?${query}`;
}

/** Where to go next: Better Auth's `url` (the OAuth flow, a social provider), if it gave one. */
type Next = { url?: string };

/** Better Auth's answer when an address isn't confirmed yet: signing in sent a new link, and nobody is signed in. */
export const EMAIL_NOT_VERIFIED = "EMAIL_NOT_VERIFIED";

/** `verifiedURL`: where the link in a new confirmation email leads, should signing in need one (sendOnSignIn). */
export const signIn = (email: string, password: string, verifiedURL: string) =>
    call<Next>("POST", "/api/auth/sign-in/email", { email, password, callbackURL: verifiedURL, oauth_query: oauthQuery() }).then((r) => r.url ?? null);

/**
 * Creates an account. It isn't signed in yet: the email sent to the address has the link that confirms it and signs the
 * person in, then goes on to `verifiedURL`.
 */
export const signUp = (name: string, email: string, password: string, verifiedURL: string) =>
    call<unknown>("POST", "/api/auth/sign-up/email", { name, email, password, callbackURL: verifiedURL });

/** Emails a link to choose a new password, if the address has an account (the answer is the same either way). */
export const requestPasswordReset = (email: string) => call<unknown>("POST", "/api/auth/request-password-reset", { email, redirectTo: "/reset-password" });

/** The ways the signed-in user can sign in: "credential" (email and password), "google", "github". */
export const signInMethodsQuery = queryOptions({
    queryKey: ["sign-in-methods"],
    queryFn: () => call<{ providerId: string }[]>("GET", "/api/auth/list-accounts").then((accounts) => accounts.map((a) => a.providerId)),
});

export const updateName = (name: string) => call<unknown>("POST", "/api/auth/update-user", { name });

/**
 * Starts moving the account to `newEmail`: the current address gets a link to approve it, which lands back on the account
 * page and sends the new address its confirmation link. Nothing changes until that one is opened.
 */
export const changeEmail = (newEmail: string) => call<unknown>("POST", "/api/auth/change-email", { newEmail, callbackURL: "/account?email=approved" });

/** Changes the password, and signs out every other session if `signOutOthers`. */
export const changePassword = (currentPassword: string, newPassword: string, signOutOthers: boolean) =>
    call<unknown>("POST", "/api/auth/change-password", { currentPassword, newPassword, revokeOtherSessions: signOutOthers });

/** Sets the new password with the token the emailed link brought (it works once). */
export const resetPassword = (token: string, newPassword: string) => call<unknown>("POST", "/api/auth/reset-password", { token, newPassword });

/** Starts sign-in with a social provider: the browser goes there and comes back to `callbackURL`. */
export const signInWith = (provider: SignInProvider, callbackURL: string) =>
    call<Next>("POST", "/api/auth/sign-in/social", { provider, callbackURL, oauth_query: oauthQuery() }).then((r) => r.url ?? null);

export const signOut = () => call<unknown>("POST", "/api/auth/sign-out", {});

/** Allows or denies the MCP client this page's authorization request is from; Better Auth answers where to go back to. */
export const consent = (accept: boolean) => call<Next>("POST", "/api/auth/oauth2/consent", { accept, oauth_query: oauthQuery() }).then((r) => r.url ?? null);

/** The name (and site) an MCP client gave itself, from its client ID metadata document. */
export const oauthClient = (clientId: string) =>
    call<OAuthClient>("POST", "/api/auth/oauth2/public-client-prelogin", { client_id: clientId, oauth_query: oauthQuery() });

/** An error Better Auth answered, with its code (EMAIL_NOT_VERIFIED, INVALID_TOKEN, …). */
export class AuthError extends Error {
    constructor(
        message: string,
        readonly code: string | undefined,
    ) {
        super(message);
    }
}

/** Better Auth answers errors as `{ code, message }` (its OAuth endpoints as `{ error, error_description }`). */
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(apiUrl(path), {
        method,
        credentials: "include",
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as (T & { code?: string; message?: string; error?: string; error_description?: string }) | null;
    if (!res.ok) throw new AuthError(data?.message ?? data?.error_description ?? `${res.status} ${res.statusText}`, data?.code ?? data?.error);
    return data as T;
}
