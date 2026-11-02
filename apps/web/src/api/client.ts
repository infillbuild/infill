// The only place that talks HTTP to the Infill server. Features use the query options and mutations next to this file.

import type { Problem } from "@infill/schemas";

/** An API error: the HTTP status and its problem details (`code` says what went wrong, a 409 carries the current file). */
export class ApiError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly problem: Partial<Problem>,
    ) {
        super(message);
    }
}

/**
 * Where the API lives. Same origin in the browser; server-side loaders (public pages, later) need an absolute URL.
 * Requests carry cookies, so a session cookie works once there is sign-in. An empty setting counts as unset, as in the
 * server's config.
 */
const BASE = import.meta.env.SSR ? process.env.INFILL_API_URL || `http://localhost:${process.env.INFILL_PORT || 7777}` : "";

export function apiUrl(path: string): string {
    return `${BASE}${path}`;
}

export async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const res = await fetch(apiUrl(path), {
        method,
        credentials: "include",
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
    });
    if (!res.ok) {
        const problem = (await res.json().catch(() => ({}))) as Partial<Problem>;
        throw new ApiError(problem.detail ?? `${res.status} ${res.statusText}`, res.status, problem);
    }
    // 204 No Content (a delete, a takeover) has no body.
    return (res.status === 204 ? undefined : await res.json()) as T;
}

export function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
