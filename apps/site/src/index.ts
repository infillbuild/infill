// The public website, as a package of its own. apps/web mounts these on its routes for now (same server, same origin);
// the site shares no code with the app, so it can become an app of its own later.
export { ANALYTICS_SCRIPT } from "./analytics";
export { SiteLayout } from "./Layout";
export { Landing } from "./Landing";
export { Privacy } from "./legal/Privacy";
export { Terms } from "./legal/Terms";

/** Each page's title and description, for the route's head. */
export const PAGES = {
    landing: {
        title: "Infill: if you can describe it, you can print it",
        description: "Infill lets you design your own 3D prints. Describe what you want to make, and let your agent turn it into something you can print.",
    },
    privacy: { title: "Privacy policy · Infill", description: "What Infill collects when you use infill.build, why, and what you can do about it." },
    terms: { title: "Terms of service · Infill", description: "The terms for using Infill at infill.build." },
};
