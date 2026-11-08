// Signing in and out, and consent for MCP clients: Better Auth's endpoints under /api/auth (with sign-in required only).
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

/** Where to go next: Better Auth's `url` (the OAuth flow, a social provider), if it gave one. */
type Next = { url?: string };

export const signIn = (email: string, password: string) =>
    call<Next>("POST", "/api/auth/sign-in/email", { email, password, oauth_query: oauthQuery() }).then((r) => r.url ?? null);

export const signUp = (name: string, email: string, password: string) =>
    call<Next>("POST", "/api/auth/sign-up/email", { name, email, password, oauth_query: oauthQuery() }).then((r) => r.url ?? null);

/** Starts sign-in with a social provider: the browser goes there and comes back to `callbackURL`. */
export const signInWith = (provider: SignInProvider, callbackURL: string) =>
    call<Next>("POST", "/api/auth/sign-in/social", { provider, callbackURL, oauth_query: oauthQuery() }).then((r) => r.url ?? null);

export const signOut = () => call<unknown>("POST", "/api/auth/sign-out", {});

/** Allows or denies the MCP client this page's authorization request is from; Better Auth answers where to go back to. */
export const consent = (accept: boolean) => call<Next>("POST", "/api/auth/oauth2/consent", { accept, oauth_query: oauthQuery() }).then((r) => r.url ?? null);

/** The name (and site) an MCP client gave itself, from its client ID metadata document. */
export const oauthClient = (clientId: string) =>
    call<OAuthClient>("POST", "/api/auth/oauth2/public-client-prelogin", { client_id: clientId, oauth_query: oauthQuery() });

/** Better Auth answers errors as `{ code, message }` (its OAuth endpoints as `{ error, error_description }`). */
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(apiUrl(path), {
        method,
        credentials: "include",
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as (T & { message?: string; error_description?: string }) | null;
    if (!res.ok) throw new Error(data?.message ?? data?.error_description ?? `${res.status} ${res.statusText}`);
    return data as T;
}
