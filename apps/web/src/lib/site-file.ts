/** Only the hosted app is the public website (INFILL_SITE=1), so only it serves the site's files. Server-side only. */
export const showsSite = () => process.env.INFILL_SITE?.trim() === "1";

export const notOnThisServer = () => new Response(null, { status: 404 });

/** One of the public site's files, for a route's server handler; on any other copy of Infill, nothing. */
export function siteFile(body: BodyInit, type: string, cacheControl = "public, max-age=3600"): Response {
    if (!showsSite()) return notOnThisServer();
    return new Response(body, { headers: { "content-type": type, "cache-control": cacheControl } });
}
