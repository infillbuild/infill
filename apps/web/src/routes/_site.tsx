import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { analyticsScript, SITE_FONT, SiteLayout } from "@infill/site";
import siteCss from "@infill/site/styles.css?url";
import { configQuery } from "@/api/app";
import { load } from "@/api/load";

// The public website (infill.build) lives in its own package, apps/site, with its own styles; these routes only mount
// it. Only the hosted app shows it (INFILL_SITE=1); everywhere else its pages go to the projects.
export const Route = createFileRoute("/_site")({
    beforeLoad: async ({ context: { queryClient } }) => {
        const config = await load(() => queryClient.query(configQuery));
        if (!config.site) throw redirect({ to: "/projects", replace: true });
        return { analytics: config.analytics };
    },
    head: ({ match: { context } }) => ({
        // Light only: the browser draws its own controls light, and the root route leaves dark mode off.
        meta: [{ name: "color-scheme", content: "light" }],
        links: [
            { rel: "preload", as: "font", type: "font/woff2", href: SITE_FONT, crossOrigin: "anonymous" },
            { rel: "stylesheet", href: siteCss },
        ],
        scripts: context.analytics ? [analyticsScript(context.analytics)] : [],
    }),
    component: () => (
        <SiteLayout>
            <Outlet />
        </SiteLayout>
    ),
});
