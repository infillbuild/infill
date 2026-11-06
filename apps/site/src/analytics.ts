export type Analytics = { scriptUrl: string; websiteId: string; scriptIntegrity: string | null };

/**
 * Umami on the public pages, where this deployment is set up for it; the privacy policy says what it records. The script
 * runs on the app's origin, so its hash pins it: if it ever changes, the browser doesn't run it.
 */
export function analyticsScript({ scriptUrl, websiteId, scriptIntegrity }: Analytics) {
    return {
        src: scriptUrl,
        defer: true,
        "data-website-id": websiteId,
        // A URL's query string could hold anything.
        "data-exclude-search": "true",
        ...(scriptIntegrity && { integrity: scriptIntegrity, crossOrigin: "anonymous" as const }),
    };
}
