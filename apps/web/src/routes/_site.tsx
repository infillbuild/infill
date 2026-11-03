import { createFileRoute, Link, Outlet, redirect } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { load } from "@/api/load";

// The public site (infill.build): server-rendered, unlike the workbench. A stand-in until the hosted app launches; it shares
// nothing with the workbench but the root, so it can move into an app of its own once it outgrows a few pages.
// Only the hosted app shows it (INFILL_SITE=1); everywhere else its pages go to the projects.
export const Route = createFileRoute("/_site")({
    beforeLoad: async ({ context: { queryClient } }) => {
        const config = await load(() => queryClient.query(configQuery));
        if (!config.site) throw redirect({ to: "/projects", replace: true });
    },
    component: SiteLayout,
});

function SiteLayout() {
    return (
        <div className="flex min-h-full flex-col">
            <header className="flex items-center justify-between px-6 py-4">
                <Link to="/">Infill</Link>
                <Link to="/projects">Open Infill</Link>
            </header>
            <main className="flex-1 px-6">
                <Outlet />
            </main>
        </div>
    );
}
