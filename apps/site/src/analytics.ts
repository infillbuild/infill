/**
 * Umami, on our own server, for the public pages only; the privacy policy says what it records. `data-domains` keeps a
 * copy of the site anywhere else from counting as a visit to ours.
 */
export const ANALYTICS_SCRIPT = {
    src: "https://analytics.augustfogstudios.com/script.js",
    defer: true,
    "data-website-id": "993d9908-4483-4ad1-a564-d1eda7e168ba",
    "data-domains": "infill.build",
};
