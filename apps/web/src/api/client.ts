// The only place that talks HTTP to the Infill server. Features use the query options and mutations next to this file.

/** An API error with the HTTP status and body (409 conflicts carry the current file text, 423 the edit lock). */
export class ApiError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly body: { error?: string; conflict?: { path: string; current: string }; locked?: boolean },
    ) {
        super(message);
    }
}

/**
 * Where the API lives. Same origin in the browser; server-side loaders (public pages, later) need an absolute URL.
 * Requests carry cookies, so a session cookie works once there is sign-in.
 */
const BASE = import.meta.env.SSR ? (process.env.INFILL_API_URL ?? `http://localhost:${process.env.INFILL_PORT ?? 7777}`) : "";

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
        const data = (await res.json().catch(() => ({}))) as ApiError["body"];
        throw new ApiError(data.error ?? `${res.status} ${res.statusText}`, res.status, data);
    }
    return (await res.json()) as T;
}

export function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
